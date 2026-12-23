// Construction kit for the village. Everything is modelled in local frames and sorted as it is made: by material, by
// part of the village, and by whether it matters from afar. At the end each material becomes one mesh for the large
// shapes of the whole village, plus one per neighbourhood for the small things, which is only drawn close by. Shadows
// come from a separate positions-only mesh per neighbourhood, so a dozen materials cost one draw in the shadow maps.
import * as THREE from 'three';
import { mulberry32 } from '../core/math.ts';
import { GeoBuilder } from './geo.ts';
import type { P3, RGB } from './geo.ts';
import type { Blocker, Floor, PointOfInterest } from './types.ts';

export type Mat = 'stone' | 'weatherboard' | 'boards' | 'slate' | 'iron' | 'trim' | 'plaster' | 'gravel' | 'flag' | 'canvas' | 'glass' | 'sign' | 'leaf' | 'lamp' | 'cast';

/** How a piece of trim is finished; the trim material reads it from the texture coordinate. */
export const BARE = 0, PAINT = 1, VARNISH = 2, METAL = 3, ROPE = 4;
export const FINISH_STEP = 64;

export interface BoardOpts { yaw?: number; pitch?: number; roll?: number; bevel?: number; color?: RGB; grain?: 'x' | 'y' | 'z' }

/** Whether sawn timber gets its edges eased: twice the triangles, for a glint the low tier would not show. */
let eased = true;

/** A GeoBuilder that also knows wood: grain runs along each piece in metres, and no two pieces share their figure. */
export class Sink extends GeoBuilder {
  stamp = -1;
  framed = false;
  rnd = mulberry32(77);
  /** which of several moving things the vertices from `at` on belong to; travels in the alpha of the vertex colour */
  readonly tags: { at: number; id: number }[] = [];
  private readonly runs: { at: number; f: number }[] = [];

  finish(f: number): this {
    const at = this.uv.length / 2, last = this.runs[this.runs.length - 1];
    if (!last || last.f !== f) this.runs.push({ at, f });
    return this;
  }
  /** Writes the finish of every run into the texture coordinates. Call once, at the end. */
  seal(): void {
    for (let i = 0; i < this.runs.length; i++) {
      const end = i + 1 < this.runs.length ? this.runs[i + 1].at : this.uv.length / 2;
      for (let v = this.runs[i].at; v < end; v++) this.uv[v * 2 + 1] += this.runs[i].f * FINISH_STEP;
    }
    this.runs.length = 0;
  }

  /** Sawn timber by centre and size, its long edges eased. The grain follows the longest side unless told otherwise. */
  board(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, o: BoardOpts = {}): this {
    const c = o.color ?? this.color, grain = o.grain ?? (sx >= sy && sx >= sz ? 'x' : sy >= sz ? 'y' : 'z');
    // stand the piece on its grain: length L along local x, then height and depth
    const L = grain === 'x' ? sx : grain === 'y' ? sy : sz;
    this.push(cx, cy, cz, o.yaw ?? 0, 1, o.pitch ?? 0, o.roll ?? 0);
    if (grain === 'x') this.stick([-L / 2, 0, 0], [L / 2, 0, 0], sz, sy, c, o.bevel, [0, 1, 0]);
    else if (grain === 'y') this.stick([0, -L / 2, 0], [0, L / 2, 0], sx, sz, c, o.bevel, [0, 0, 1]);
    else this.stick([0, 0, -L / 2], [0, 0, L / 2], sx, sy, c, o.bevel, [0, 1, 0]);
    return this.pop();
  }

  /** Sawn timber from a to b: `w` across, `h` along `up`. */
  stick(a: P3, b: P3, w: number, h: number, c: RGB = this.color, bevel = 0.006, up: P3 = [0, 1, 0]): this {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dx, dy, dz);
    if (L < 1e-5) return this;
    const t: P3 = [dx / L, dy / L, dz / L];
    let sx = t[1] * up[2] - t[2] * up[1], sy = t[2] * up[0] - t[0] * up[2], sz = t[0] * up[1] - t[1] * up[0], sl = Math.hypot(sx, sy, sz);
    if (sl < 1e-4) { sx = -t[2]; sy = 0; sz = t[0]; sl = Math.hypot(sx, sy, sz) || 1; if (sl === 1 && sx === 0) sx = 1; }
    const s: P3 = [sx / sl, sy / sl, sz / sl], u: P3 = [s[1] * t[2] - s[2] * t[1], s[2] * t[0] - s[0] * t[2], s[0] * t[1] - s[1] * t[0]];
    const hw = w / 2, hh = h / 2, k = eased ? Math.min(bevel, hw * 0.6, hh * 0.6) : 0, u0 = this.rnd() * 60, v0 = this.rnd() * 20 - 10;
    // outline of the section, counter-clockwise seen from b
    const sec: [number, number][] = k > 0.0005
      ? [[hw, -hh + k], [hw, hh - k], [hw - k, hh], [-hw + k, hh], [-hw, hh - k], [-hw, -hh + k], [-hw + k, -hh], [hw - k, -hh]]
      : [[hw, -hh], [hw, hh], [-hw, hh], [-hw, -hh]];
    const at = (p: P3, i: number, e = 1): P3 => { const q = sec[i % sec.length], X = q[0] * e, Y = q[1] * e; return [p[0] + s[0] * X + u[0] * Y, p[1] + s[1] * X + u[1] * Y, p[2] + s[2] * X + u[2] * Y]; };
    let v = v0;
    for (let i = 0; i < sec.length; i++) {
      const p = sec[i], q = sec[(i + 1) % sec.length], dv = Math.hypot(q[0] - p[0], q[1] - p[1]);
      this.quad(at(a, i), at(b, i), at(b, i + 1), at(a, i + 1), c, undefined, [u0, v, u0 + L, v, u0 + L, v + dv, u0, v + dv]);
      v += dv;
    }
    // end grain: the same figure read across a hand's width
    const cap = (p: P3, back: boolean): void => {
      for (let i = 1; i + 1 < sec.length; i++) {
        const A = at(p, 0), B = at(p, back ? i + 1 : i), C = at(p, back ? i : i + 1);
        const m = (j: number): [number, number] => [u0 + sec[j][1] * 0.3, v0 + sec[j][0]];
        const [x0, y0] = m(0), [x1, y1] = m(back ? i + 1 : i), [x2, y2] = m(back ? i : i + 1);
        this.tri(A, B, C, [c[0] * 0.8, c[1] * 0.8, c[2] * 0.8], [x0, y0, x1, y1, x2, y2]);
      }
    };
    cap(b, false); cap(a, true);
    return this;
  }

  /** Floorboard from a to b (centre line): top, eased edges, sides and ends, nothing underneath. */
  plank(a: P3, b: P3, w: number, h: number, c: RGB = this.color): this {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dx, dy, dz), l2 = Math.hypot(dx, dz) || 1;
    const s: P3 = [-dz / l2, 0, dx / l2], u: P3 = [-(dy / L) * (dx / l2), l2 / L, -(dy / L) * (dz / l2)], hw = w / 2, hh = h / 2, k = 0.005;
    const u0 = this.rnd() * 60, v0 = this.rnd() * 20 - 10, at = (p: P3, x: number, y: number): P3 => [p[0] + s[0] * x + u[0] * y, p[1] + u[1] * y, p[2] + s[2] * x + u[2] * y];
    const sec: [number, number][] = [[hw, -hh], [hw, hh - k], [hw - k, hh], [-hw + k, hh], [-hw, hh - k], [-hw, -hh]];
    let v = v0;
    for (let i = 0; i < 5; i++) {
      const p = sec[i], q = sec[i + 1], dv = Math.hypot(q[0] - p[0], q[1] - p[1]), n: P3 = [s[0] * (p[0] + q[0]) + u[0] * (p[1] + q[1] - (i % 4 ? 0 : 2 * hh - k)), u[1] * (i % 4 ? 1 : 0), s[2] * (p[0] + q[0]) + u[2] * (p[1] + q[1])];
      this.quad(at(a, p[0], p[1]), at(b, p[0], p[1]), at(b, q[0], q[1]), at(a, q[0], q[1]), c, n, [u0, v, u0 + L, v, u0 + L, v + dv, u0, v + dv]);
      v += dv;
    }
    const e: RGB = [c[0] * 0.75, c[1] * 0.75, c[2] * 0.75], t: P3 = [dx / L, dy / L, dz / L], uv = [u0, v0, u0 + 0.02, v0 + w, u0 + 0.02, v0 + w, u0, v0];
    this.quad(at(b, hw, -hh), at(b, -hw, -hh), at(b, -hw, hh), at(b, hw, hh), e, t, uv);
    this.quad(at(a, hw, -hh), at(a, -hw, -hh), at(a, -hw, hh), at(a, hw, hh), e, [-t[0], -t[1], -t[2]], uv);
    return this;
  }
  /** Plain round bar, for fittings. */
  cyl2(a: P3, b: P3, r: number, c: RGB, sides = 7): this { this.beam(a, b, r, sides, c); return this; }
  /** Works in a frame of its own. */
  frame3(x: number, y: number, z: number, fn: (s: Sink) => void, yaw = 0, pitch = 0, roll = 0): this { this.push(x, y, z, yaw, 1, pitch, roll); fn(this); return this.pop(); }

  /** Round timber or rope from a to b, tapering from r to r2, grain along it. */
  log(a: P3, b: P3, r: number, sides = 10, c: RGB = this.color, r2 = r): this {
    const from = this.uv.length, L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), u0 = this.rnd() * 60;
    this.beam(a, b, r, sides, c, r2);
    const T = Math.PI * 2 * r;
    for (let i = from; i < this.uv.length; i += 2) { const x = this.uv[i], y = this.uv[i + 1]; this.uv[i] = u0 + y * L; this.uv[i + 1] = x * T; }
    return this;
  }
}

export interface Occluder { (x: number, y: number, z: number, nx: number, ny: number, nz: number): number }
interface Zone { name: string; mirror: boolean; sinks: Map<string, Sink> }
/** Materials with so few triangles that near and far are not worth telling apart. */
const WHOLE: readonly Mat[] = ['sign', 'lamp', 'gravel', 'flag', 'canvas'];
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();

/** A shadow-only mesh: the main pass asks with the camera's frustum and is told no, shadow maps ask with theirs. */
class ShadowProxy extends THREE.Mesh {
  readonly frusta: Set<THREE.Frustum>;
  constructor(g: THREE.BufferGeometry, m: THREE.Material, frusta: Set<THREE.Frustum>) { super(g, m); this.frusta = frusta; }
  override intersectsFrustum(f: THREE.Frustum): boolean { return this.frusta.has(f) && super.intersectsFrustum(f); }
}

export class Kit {
  readonly blockers: Blocker[] = [];
  readonly floors: Floor[] = [];
  readonly places: PointOfInterest[] = [];
  /** 0 low .. 3 ultra */
  readonly level: number;
  readonly rnd = mulberry32(0x7711a9e);
  /** running number of rooms seen through windows */
  rooms = 0;
  /** chimney mouths, and lamps: position, reach of the pool of light on the ground (0 for none), brightness */
  readonly smokes: P3[] = [];
  readonly lamps: { at: P3; reach: number; power: number }[] = [];
  private zones: Zone[] = [];
  private zoneNow: Zone;
  private readonly frames: { m: THREE.Matrix4; id: number }[] = [{ m: new THREE.Matrix4(), id: 0 }];
  private ids = 0;

  constructor(level: number) { eased = level > 0;
    this.level = level;
    this.zoneNow = this.zone('village');
  }

  /** Everything made from here on belongs to this neighbourhood. One that stands in the water is kept apart, so that the lake can mirror it alone. */
  zone(name: string, mirror = false): Zone {
    let z = this.zones.find((v) => v.name === name);
    if (!z) { z = { name, mirror, sinks: new Map() }; this.zones.push(z); }
    return (this.zoneNow = z);
  }

  // ---- frames
  frame(x: number, y: number, z: number, yaw = 0, pitch = 0, roll = 0, scale = 1): this {
    const m = new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e.set(pitch, yaw, roll, 'YXZ')), _s.set(scale, scale, scale)).premultiply(this.frames[this.frames.length - 1].m);
    this.frames.push({ m, id: ++this.ids });
    return this;
  }
  pop(): this { this.frames.pop(); return this; }
  within(x: number, y: number, z: number, yaw: number, fn: () => void): void { this.frame(x, y, z, yaw); fn(); this.pop(); }
  /** Local to scene. */
  at(x: number, y: number, z: number): THREE.Vector3 { return new THREE.Vector3(x, y, z).applyMatrix4(this.frames[this.frames.length - 1].m); }
  get yaw(): number { const e = this.frames[this.frames.length - 1].m.elements; return Math.atan2(-e[2], e[0]); }

  // ---- builders
  private sink(level: string, mat: Mat): Sink {
    const key = `${level}|${mat}`;
    let s = this.zoneNow.sinks.get(key);
    if (!s) { s = new Sink(); this.zoneNow.sinks.set(key, s); }
    const f = this.frames[this.frames.length - 1];
    if (s.stamp !== f.id) {
      if (s.framed) s.pop();
      f.m.decompose(_p, _q, _s);
      _e.setFromQuaternion(_q, 'YXZ');
      s.push(_p.x, _p.y, _p.z, _e.y, _s.x, _e.x, _e.z);
      s.framed = true;
      s.stamp = f.id;
    }
    return s;
  }
  /** Large shapes: drawn at any distance. */
  on(mat: Mat): Sink { return this.sink('far', mat); }
  /** Small things: drawn within the neighbourhood's detail range. */
  near(mat: Mat): Sink { return this.sink(WHOLE.includes(mat) ? 'far' : 'near', mat); }
  /** Single worked stones, as against walls laid of many. */
  dressed(near = false): Sink { return this.sink(near ? 'near' : 'far', 'stone').finish(1); }
  /** Trim with a finish. */
  trim(f: number, near = false): Sink { return this.sink(near ? 'near' : 'far', 'trim').finish(f); }

  // ---- shading by hand
  mark(): Map<Sink, number> {
    const m = new Map<Sink, number>();
    for (const s of this.zoneNow.sinks.values()) m.set(s, s.pos.length);
    return m;
  }
  /** Multiplies the colour of everything made since the mark by fn(local position, local normal). */
  occlude(mark: Map<Sink, number>, fn: Occluder, skip: readonly Mat[] = []): void {
    const inv = _m.copy(this.frames[this.frames.length - 1].m).invert(), e = inv.elements;
    for (const [key, s] of this.zoneNow.sinks) {
      const mat = key.split('|')[1] as Mat;
      if (mat === 'glass' || mat === 'sign' || mat === 'lamp' || mat === 'cast' || skip.includes(mat)) continue;
      const p = s.pos, n = s.nor, c = s.col;
      for (let i = mark.get(s) ?? 0; i < p.length; i += 3) {
        const x = p[i], y = p[i + 1], z = p[i + 2], a = n[i], b = n[i + 1], d = n[i + 2];
        const k = fn(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14],
          e[0] * a + e[4] * b + e[8] * d, e[1] * a + e[5] * b + e[9] * d, e[2] * a + e[6] * b + e[10] * d);
        c[i] *= k; c[i + 1] *= k; c[i + 2] *= k;
      }
    }
  }

  // ---- free roam
  block(cx: number, cz: number, hx: number, hz: number, y0: number, y1: number): void {
    const a = this.at(cx, y0, cz), b = this.at(cx, y1, cz);
    this.blockers.push({ x: a.x, z: a.z, hx, hz, yaw: this.yaw, y0: a.y, y1: b.y });
  }
  floor(cx: number, cz: number, hx: number, hz: number, y: number, y2?: number): void {
    const a = this.at(cx, y, cz);
    // a finger's width over, so that nobody drops through the line where two floors meet
    this.floors.push({ x: a.x, z: a.z, hx: hx + 0.015, hz: hz + 0.015, yaw: this.yaw, y: a.y, ...(y2 === undefined ? {} : { y2: a.y + y2 - y }) });
  }
  /** A light: a halo, and a pool on the ground when it hangs low enough to make one. */
  light(x: number, y: number, z: number, reach: number, power = 1): void { this.lamps.push({ at: this.at(x, y, z).toArray(), reach, power }); }
  place(x: number, y: number, z: number, r: number, name: string, note: string): void {
    const a = this.at(x, y, z);
    this.places.push({ x: a.x, y: a.y, z: a.z, r, name, note });
  }

  /** Tags everything the current zone makes from here on with a number. */
  tag(id: number, mats: readonly Mat[] = ['trim']): void { for (const m of mats) for (const s of [this.on(m), this.near(m)]) s.tags.push({ at: s.pos.length / 3, id }); }
  /** Takes what the current zone made of one material out of the kit, near and far together. */
  take(mat: Mat): THREE.BufferGeometry {
    const list: Sink[] = [];
    for (const l of ['far', 'near']) { const s = this.zoneNow.sinks.get(`${l}|${mat}`); if (s) { s.seal(); list.push(s); this.zoneNow.sinks.delete(`${l}|${mat}`); } }
    return pack(list, WITH_UV[mat]);
  }

  // ---- meshes
  finish(group: THREE.Group, materials: Record<Mat, THREE.Material>, o: { range: number; lights: readonly THREE.DirectionalLight[]; mirror: number }): VillageMeshes {
    const far = new Map<string, Sink[]>(), out = new VillageMeshes(o.range, o.lights);
    const cast = new THREE.MeshBasicMaterial();
    out.owned.push(cast);
    for (const z of this.zones) {
      const shadows: Sink[] = [];
      for (const [key, s] of z.sinks) {
        const [level, mat] = key.split('|') as [string, Mat];
        s.seal();
        if (CASTS[mat]) shadows.push(s);
        if (mat === 'cast' || !s.pos.length) continue;
        if (level === 'far') { const at = z.mirror ? `${mat}|m` : mat, l = far.get(at); if (l) l.push(s); else far.set(at, [s]); continue; }
        const m = new THREE.Mesh(pack([s], WITH_UV[mat]), materials[mat]);
        m.name = `village-${z.name}-${mat}`;
        out.add(group, m, mat === 'leaf');
        out.near.push(m);
      }
      if (shadows.length) {
        const p = new ShadowProxy(pack(shadows, false, true), cast, out.frusta);
        p.name = `village-${z.name}-shadow`;
        out.add(group, p, true);
        p.receiveShadow = false;
      }
    }
    for (const [key, list] of far) {
      const [mat, mirror] = key.split('|') as [Mat, string?], m = new THREE.Mesh(pack(list, WITH_UV[mat]), materials[mat]);
      m.name = `village-${mat}${mirror ? '-water' : ''}`;
      if (mirror) m.layers.enable(o.mirror);
      out.add(group, m, mat === 'leaf');
    }
    this.zones = [];
    return out;
  }
}

const CASTS: Record<Mat, boolean> = { stone: true, weatherboard: true, boards: true, slate: true, iron: true, trim: true, plaster: true, gravel: false, flag: false, canvas: true, glass: false, sign: true, leaf: false, lamp: false, cast: true };
const WITH_UV: Record<Mat, boolean> = { stone: true, weatherboard: false, boards: false, slate: false, iron: false, trim: true, plaster: false, gravel: true, flag: false, canvas: false, glass: true, sign: true, leaf: true, lamp: false, cast: false };

/** Thinner than any shadow map can tell: eased edges, glazing bars, twine. Their shadows cost more than all the walls. */
function sliver(p: readonly number[], a: number): boolean {
  const ux = p[a + 3] - p[a], uy = p[a + 4] - p[a + 1], uz = p[a + 5] - p[a + 2], vx = p[a + 6] - p[a], vy = p[a + 7] - p[a + 1], vz = p[a + 8] - p[a + 2];
  const longest = Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz, (vx - ux) ** 2 + (vy - uy) ** 2 + (vz - uz) ** 2);
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 0.022 * Math.sqrt(longest);
}

/** Joins sinks into one indexed geometry, sharing corners between a face and its immediate neighbours. */
function pack(sinks: readonly Sink[], uv: boolean, bare = false): THREE.BufferGeometry {
  let n = 0;
  for (const s of sinks) n += s.pos.length / 3;
  const P = new Float32Array(n * 3), N = bare ? null : new Int16Array(n * 4), C = bare ? null : new Uint16Array(n * 4), U = uv ? new Float32Array(n * 2) : null, I = new Uint32Array(n);
  let v = 0, k = 0;
  const q = (x: number): number => Math.max(0, Math.min(65535, Math.round(x * 65535)));
  for (const s of sinks) {
    const p = s.pos, m = s.nor, c = s.col, t = s.uv;
    let first = v, tag = 0, next = 0;
    for (let i = 0; i < p.length / 3; i++) {
      const a = i * 3;
      if (bare && i % 3 === 0 && sliver(p, a)) { i += 2; continue; }
      while (next < s.tags.length && s.tags[next].at <= i) { tag = s.tags[next++].id; first = v; }
      let hit = -1;
      for (let j = v - 1; j >= first && j > v - 9; j--) {
        const b = j * 3;
        if (P[b] !== Math.fround(p[a]) || P[b + 1] !== Math.fround(p[a + 1]) || P[b + 2] !== Math.fround(p[a + 2])) continue;
        if (N && (N[j * 4] !== Math.round(m[a] * 32767) || N[j * 4 + 1] !== Math.round(m[a + 1] * 32767) || N[j * 4 + 2] !== Math.round(m[a + 2] * 32767))) continue;
        if (C && (C[j * 4] !== q(c[a]) || C[j * 4 + 1] !== q(c[a + 1]))) continue;
        if (U && (U[j * 2] !== Math.fround(t[i * 2]) || U[j * 2 + 1] !== Math.fround(t[i * 2 + 1]))) continue;
        hit = j;
        break;
      }
      if (hit < 0) {
        hit = v++;
        P[hit * 3] = p[a]; P[hit * 3 + 1] = p[a + 1]; P[hit * 3 + 2] = p[a + 2];
        if (N) { N[hit * 4] = Math.round(m[a] * 32767); N[hit * 4 + 1] = Math.round(m[a + 1] * 32767); N[hit * 4 + 2] = Math.round(m[a + 2] * 32767); }
        if (C) { C[hit * 4] = q(c[a]); C[hit * 4 + 1] = q(c[a + 1]); C[hit * 4 + 2] = q(c[a + 2]); C[hit * 4 + 3] = 65535 - tag; }
        if (U) { U[hit * 2] = t[i * 2]; U[hit * 2 + 1] = t[i * 2 + 1]; }
      }
      I[k++] = hit;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P.slice(0, v * 3), 3));
  if (N) g.setAttribute('normal', new THREE.BufferAttribute(N.slice(0, v * 4), 4, true));
  if (C) g.setAttribute('color', new THREE.BufferAttribute(C.slice(0, v * 4), 4, true));
  if (U) g.setAttribute('uv', new THREE.BufferAttribute(U.slice(0, v * 2), 2));
  g.setIndex(new THREE.BufferAttribute(v > 65535 ? I.slice(0, k) : Uint16Array.from(I.subarray(0, k)), 1));
  g.computeBoundingSphere();
  return g;
}

const _c = new THREE.Vector3();

/** What the kit made, and the per-frame choice of what is worth drawing. */
export class VillageMeshes {
  readonly near: THREE.Mesh[] = [];
  readonly owned: { dispose(): void }[] = [];
  readonly frusta = new Set<THREE.Frustum>();
  private readonly range: number;
  private readonly lights: readonly THREE.DirectionalLight[];

  constructor(range: number, lights: readonly THREE.DirectionalLight[]) { this.range = range; this.lights = lights; }

  add(group: THREE.Group, m: THREE.Mesh, casts: boolean): void {
    m.castShadow = casts;
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    this.owned.push(m.geometry);
    group.add(m);
  }

  update(camera: THREE.PerspectiveCamera): void {
    if (!this.frusta.size) for (const l of this.lights) this.frusta.add(l.shadow.getFrustum());
    // a long lens brings small things as close as walking up to them does
    const zoom = Math.tan((camera.fov * Math.PI) / 360) / 0.45, eye = _c.setFromMatrixPosition(camera.matrixWorld);
    for (const m of this.near) {
      const s = m.geometry.boundingSphere!, d = (Math.max(0, eye.distanceTo(s.center) - s.radius)) * zoom;
      m.visible = d < this.range * (m.visible ? 1.06 : 1);
    }
  }

  dispose(): void { for (const o of this.owned) o.dispose(); this.owned.length = 0; }
}
