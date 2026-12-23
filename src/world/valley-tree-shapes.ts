// The trees as geometry. One shape per species and level of detail, built from bark tubes and leafy cards cut from the
// foliage sheet. Every vertex knows which branch it belongs to and where that branch leaves the trunk, so the vertex
// shader can deal the branches out afresh for each tree in the valley: turned, stretched or missing. One shape on the
// graphics card, no two trees alike.
//
// Attributes: position (m), normal (points out of the crown, not off the card: a crown is lit as one mass), uv (sheet;
// u >= 10 means bark, tens digit = kind of bark), aBranch = (height the branch leaves the trunk, branch id with 0 for
// the trunk and more than 1 for a leader that must not go missing, light reaching it 0..1, how far out along the branch 0..1).
import * as THREE from 'three';
import { TAU, clamp01, lerp, mulberry32, smooth, type Rng } from '../core/math.ts';
import { SPRAY, type Cell } from './valley-foliage.ts';

export type TreeKind = 'fir' | 'pine' | 'beech' | 'poplar' | 'willow' | 'scrub';
export const TREE_KINDS: readonly TreeKind[] = ['fir', 'pine', 'beech', 'poplar', 'willow', 'scrub'];

/** Reference size of each species, metres: total height, crown radius, and radius of the trunk at the ground. */
export const TREE_SIZE: Record<TreeKind, { h: number; r: number; trunk: number }> = {
  fir: { h: 28, r: 5.4, trunk: 0.46 }, pine: { h: 21, r: 6.2, trunk: 0.42 }, beech: { h: 16, r: 5.4, trunk: 0.36 },
  poplar: { h: 26, r: 2.5, trunk: 0.4 }, willow: { h: 11.5, r: 7.0, trunk: 0.55 }, scrub: { h: 2.3, r: 1.5, trunk: 0.05 },
};

type V3 = [number, number, number];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const unit = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

class Shape {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly br: number[] = [];
  readonly idx: number[] = [];

  /** Branch the next vertices belong to. */
  root = 0;
  id = 0;

  put(p: V3, n: V3, u: number, v: number, light: number, out: number): number {
    const m = unit(n);
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(m[0], m[1], m[2]);
    this.uv.push(u, v);
    this.br.push(this.root, this.id, clamp01(light), out);
    return this.pos.length / 3 - 1;
  }

  /** Bark tube through points with a radius at each. `bark`: tens digit of u. */
  tube(path: readonly V3[], radius: readonly number[], sides: number, bark: number, light: number, out0 = 0, out1 = 0): void {
    const base = this.pos.length / 3;
    let along = 0;
    path.forEach((p, i) => {
      const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)], t = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      const ref: V3 = Math.abs(t[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0], s = unit(cross(t, ref)), q = cross(t, s);
      if (i > 0) along += Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1], p[2] - path[i - 1][2]);
      for (let k = 0; k <= sides; k++) {
        const ang = (k / sides) * TAU, n = add([s[0] * Math.cos(ang), s[1] * Math.cos(ang), s[2] * Math.cos(ang)], q, Math.sin(ang));
        this.put(add(p, n, radius[i]), n, bark * 10 + (k / sides) * Math.max(1, Math.round(radius[0] * 6)), along, light, lerp(out0, out1, i / (path.length - 1)));
      }
    });
    const w = sides + 1;
    for (let i = 0; i < path.length - 1; i++) for (let k = 0; k < sides; k++) { const a = base + i * w + k, b = a + w; this.idx.push(a, b, a + 1, b, b + 1, a + 1); }
  }

  /** A bough: the sheet's long spray, folded down along its stem like a tent so it has body from every side. */
  bough(path: readonly V3[], side: V3, half: number, fold: number, c: Cell, crown: (p: V3) => V3, light: (s: number) => number, from = 0): void {
    const base = this.pos.length / 3, n = path.length, cf = Math.cos(fold), sf = Math.sin(fold);
    path.forEach((p, i) => {
      const s = i / (n - 1), u = lerp(c[0] + (c[2] - c[0]) * from, c[2], s), out = crown(p), l = light(s);
      for (const q of [-1, 0, 1]) {
        const e = add(add(p, side, q * half * cf), [0, -1, 0], Math.abs(q) * half * sf);
        this.put(e, add([out[0], out[1] + 0.35, out[2]], side, q * 0.75), u, lerp(c[1], c[3], (q + 1) / 2), l * (q === 0 ? 1 : 0.86), 0.25 + 0.75 * s);
      }
    });
    for (let i = 0; i < n - 1; i++) for (let k = 0; k < 2; k++) { const a = base + i * 3 + k, b = a + 3; this.idx.push(a, b, a + 1, b, b + 1, a + 1); }
  }

  /** An upright spray: butt at `p`, growing along `up`, spread along `side`, cupped by `bend` metres. */
  card(p: V3, up: V3, side: V3, tall: number, wide: number, c: Cell, normal: V3, light0: number, light1: number, bend = 0, flip = false): void {
    const f = unit(cross(up, side)), base = this.pos.length / 3, [u0, v0, u1, v1] = flip ? [c[2], c[1], c[0], c[3]] : c;
    const rows = bend !== 0 ? 2 : 1;
    for (let i = 0; i <= rows; i++) {
      const t = i / rows, mid = add(add(p, up, tall * t), f, bend * t * t);
      for (const q of [-1, 1]) this.put(add(mid, side, (q * wide) / 2), add(normal, side, q * 0.35), q < 0 ? u0 : u1, lerp(v1, v0, t), lerp(light0, light1, t), 0.35 + 0.65 * t);
    }
    for (let i = 0; i < rows; i++) { const a = base + i * 2; this.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }

  /** A hanging curtain that first arches out along a path, then falls. Width along `side`. */
  curtain(path: readonly V3[], side: V3, wide: number, c: Cell, crown: (p: V3) => V3, light: (s: number) => number): void {
    const base = this.pos.length / 3, n = path.length;
    path.forEach((p, i) => {
      const s = i / (n - 1), out = crown(p);
      for (const q of [-1, 1]) this.put(add(p, side, (q * wide) / 2), add(out, side, q * 0.3), q < 0 ? c[0] : c[2], lerp(c[1], c[3], s), light(s), 0.2 + 0.8 * s);
    });
    for (let i = 0; i < n - 1; i++) { const a = base + i * 2; this.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }

  build(name: string): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.name = name;
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aBranch', new THREE.Float32BufferAttribute(this.br, 4));
    g.setIndex(this.idx);
    return g;
  }
}

const BARK = { fir: 1, pine: 2, beech: 3, poplar: 4, willow: 5, scrub: 6 } as const;
const polar = (a: number, r: number, y: number): V3 => [Math.cos(a) * r, y, Math.sin(a) * r];

/** Straight trunk with a flared foot. */
function trunk(S: Shape, kind: TreeKind, top: number, near: boolean, wander = 0.12, tip = 0.03): void {
  const R = TREE_SIZE[kind].trunk, n = near ? 9 : 4, path: V3[] = [], radius: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = Math.pow(i / n, 1.35), y = lerp(-0.7, top, t);
    path.push([Math.sin(t * 5.1) * wander * t, y, Math.cos(t * 3.7) * wander * t - wander * t]);
    radius.push(lerp(R, tip, Math.pow(t, 0.86)) * (1 + 0.75 * Math.pow(Math.max(0, 1 - Math.max(0, y) / 1.1), 2.2)));
  }
  S.root = 0; S.id = 0;
  S.tube(path, radius, near ? 9 : 5, BARK[kind], 0.72);
}

/** Tall fir: boughs in a rising spiral, lifting at the top, sweeping down and out below, twigs hanging from each. */
function fir(rng: Rng, near: boolean): Shape {
  const S = new Shape(), { h, r } = TREE_SIZE.fir, y0 = 1.5;
  trunk(S, 'fir', h - 0.9, near, 0.08);
  const crown = (p: V3): V3 => { const l = Math.hypot(p[0], p[2]) || 1; return [(p[0] / l) * 0.95, 0.40, (p[2] / l) * 0.95]; };
  let y = y0;
  for (let k = 0; y < h - 0.7; k++) {
    const t = (y - y0) / (h - y0), a = k * 2.399963 + (rng() - 0.5) * 0.7, by = y + (rng() - 0.5) * 0.35;
    const L = r * Math.pow(1 - t, 0.84) * (0.66 + 0.34 * smooth(0, 0.16, t)) * (0.72 + 0.42 * rng()) + 0.4;
    const rise = lerp(-0.10, 0.70, smooth(0.2, 1, t)) + (rng() - 0.5) * 0.16, sag = lerp(0.46, 0.22, t), lift = 0.2;
    const n = near ? 4 : 3, path: V3[] = [];
    for (let j = 0; j < n; j++) { const s = j / (n - 1); path.push(polar(a, L * s * (1 - 0.08 * s) + 0.05, by + L * (rise * s - sag * s * s + lift * s * s * s))); }
    S.root = by; S.id = 0.001 + ((k * 0.61803) % 1) * 0.998;
    const deep = lerp(0.58, 1, smooth(0, 0.65, t));
    S.bough(path, [-Math.sin(a), 0, Math.cos(a)], (L * 0.25 + 0.34) * (near ? 1 : 1.35), 0.55 + 0.5 * rng(), rng() < 0.5 ? SPRAY.fir : SPRAY.firB, crown, (s) => deep * lerp(0.12, 1, Math.pow(s, 0.8)));
    y += lerp(near ? 0.086 : 0.21, near ? 0.062 : 0.15, t);
  }
  // the leader: two thin upright sprays crossed
  S.root = h - 2.6; S.id = 0;
  for (const a of [0.4, 1.97]) S.bough([[0, h - 2.6, 0], [0.02, h - 1.3, 0], [0, h, 0.02]], [Math.cos(a), 0, Math.sin(a)], 0.5, 0.05, SPRAY.fir, () => [0, 1, 0], () => 1, 0.45);
  return S;
}

/** Broad pine: bare bole, limbs in loose tiers, needles in flat pads that catch the light on top and are dark beneath. */
function pine(rng: Rng, near: boolean): Shape {
  const S = new Shape(), { h, r } = TREE_SIZE.pine;
  trunk(S, 'pine', h - 1.9, near, 0.5, 0.07);
  const limbs = near ? 38 : 30, tier = 4;
  for (let k = 0; k < limbs; k++) {
    // four or so limbs leave the trunk close together, then comes a gap one can see through
    const t = (Math.floor(k / tier) * tier + (k % tier) * 0.35 + 0.6 * rng()) / limbs, y = lerp(h * 0.29, h * 0.95, Math.pow(t, 0.92)), a = k * 2.399963 + (rng() - 0.5) * 0.7;
    const L = r * (0.98 - 0.16 * smooth(0.2, 0, t)) * Math.pow(1 - Math.pow(t, 2.1), 0.66) * (0.58 + 0.5 * rng()) + 0.6;
    const rise = lerp(-0.02, 0.85, t * t) + (rng() - 0.5) * 0.2;
    const at = (s: number): V3 => polar(a + 0.2 * Math.sin(k) * s, L * s, y + L * (rise * s * 0.62 + 0.20 * s * s));
    S.root = y; S.id = 0.001 + ((k * 0.61803) % 1) * 0.998;
    if (near) S.tube([at(0), at(0.45), at(0.95)], [0.05 + 0.018 * L, 0.028 + 0.012 * L, 0.02], 4, BARK.pine, 0.5, 0, 0.8);
    const pads = L > 2.6 ? 3 : L > 1.4 ? 2 : 1, height = lerp(0.62, 1, smooth(0.05, 0.7, t));
    for (let q = 0; q < pads; q++) {
      const s = 1 - q * 0.29, c = at(s), wide = (0.42 + 0.16 * L) * (0.8 + 0.4 * rng()) * (q === 1 ? 1.15 : 1), out = lerp(0.62, 1, smooth(0.35, 0.95, s)) * height;
      const brushes = near ? 6 : 3;
      for (let j = 0; j < brushes; j++) {
        const b = j * 2.4 + rng(), e = j === 0 ? 0 : wide * Math.sqrt((j + 0.3) / brushes), side = Math.cos(b - a) * 0.5 + 0.5;
        const p: V3 = [c[0] + Math.cos(b) * e, c[1] - 0.10 * e + 0.18 * (rng() - 0.5), c[2] + Math.sin(b) * e];
        const dir = unit([Math.cos(b) * 0.9 + Math.cos(a) * 0.7, 0.42 + 0.7 * rng() + 0.5 * t, Math.sin(b) * 0.9 + Math.sin(a) * 0.7]), size = (near ? 1.35 : 2.05) * (0.8 + 0.4 * rng()) * lerp(1.05, 0.85, t);
        const roll = rng() * Math.PI, sideA = unit(cross(dir, [Math.sin(roll) * 0.5, 1, Math.cos(roll) * 0.5])), n = unit([dir[0] * 0.75 + Math.cos(a) * 0.35, 0.95, dir[2] * 0.75 + Math.sin(a) * 0.35]);
        for (const sd of [sideA, unit(cross(dir, sideA))]) S.card(add(p, dir, -size * 0.3), dir, sd, size, size * 1.1, (j + q) & 1 ? SPRAY.pine : SPRAY.pineB, n, out * 0.24, out * lerp(0.74, 1, side), (rng() - 0.5) * size * 0.4, rng() < 0.5);
      }
    }
  }
  return S;
}

/** Mountain beech: several leaders carrying flat, stepped shelves of small leaves. */
function beech(rng: Rng, near: boolean): Shape {
  const S = new Shape(), { h, r } = TREE_SIZE.beech;
  const forkY = h * 0.2;
  trunk(S, 'beech', forkY + 0.6, near, 0.2, 0.22);
  const leaders: { a: number; lean: number; top: number }[] = [];
  for (let i = 0; i < 4; i++) leaders.push({ a: (i / 4) * TAU + rng() * 0.8, lean: i === 0 ? 0.3 : 1.6 + rng() * 1.1, top: h * (i === 0 ? 0.90 : 0.70 + 0.14 * rng()) });
  const stem = (l: { a: number; lean: number; top: number }, t: number): V3 => polar(l.a, l.lean * Math.pow(t, 0.7), lerp(forkY, l.top, t));
  const leaderId = (i: number): number => 1.13 + i * 0.21;
  leaders.forEach((l, i) => { S.root = forkY; S.id = i === 0 ? 0 : leaderId(i); S.tube([stem(l, 0), stem(l, 0.4), stem(l, 0.86)], [0.24, 0.14, 0.03], near ? 6 : 4, BARK.beech, 0.5); });
  const mid: V3 = [0, h * 0.5, 0], shelves = near ? 96 : 52;
  for (let k = 0; k < shelves; k++) {
    const t = (k + 0.5) / shelves, l = leaders[k % 4], st = lerp(0.04, 1, Math.pow(t, 0.82)), p0 = stem(l, st), a = k * 2.399963 + rng() * 0.8;
    const yf = clamp01((p0[1] - h * 0.18) / (h * 0.8)), girth = r * Math.sqrt(clamp01(1 - Math.pow(yf * 1.9 - 0.82, 2) * 0.74));
    const L = Math.max(0.9, (girth - Math.hypot(p0[0], p0[2]) * Math.max(0, Math.cos(a - l.a)) * 0.6) * (0.62 + 0.42 * rng())), rise = lerp(0.1, 0.55, yf) + (rng() - 0.5) * 0.2;
    const at = (s: number): V3 => [p0[0] + Math.cos(a) * L * s, p0[1] + L * (rise * s - 0.16 * s * s), p0[2] + Math.sin(a) * L * s];
    S.root = forkY; S.id = k % 4 === 0 ? 0 : leaderId(k % 4);
    if (near) S.tube([p0, at(0.8)], [0.05, 0.015], 3, BARK.beech, 0.45, 0, 0.7);
    const sprays = near ? 6 : 4;
    for (let j = 0; j < sprays; j++) {
      const s = 0.3 + (0.62 * (j + 0.4)) / sprays, p = at(s), off = (j & 1 ? 1 : -1) * (0.35 + 0.65 * rng()) * (1 - 0.35 * s), d = a + off;
      const pitch = 0.1 + (rng() - 0.4) * 0.6, up: V3 = unit([Math.cos(d), pitch, Math.sin(d)]);
      const roll = (rng() - 0.5) * 1.5, flat: V3 = [-Math.sin(d), 0, Math.cos(d)], side = unit(add([flat[0] * Math.cos(roll), 0, flat[2] * Math.cos(roll)], [0, 1, 0], Math.sin(roll)));
      const size = (near ? 1.9 : 2.7) * (0.8 + 0.4 * rng()), out = unit([p[0] - mid[0], (p[1] - mid[1]) * 0.9 + 1.6, p[2] - mid[2]]);
      const bright = lerp(0.4, 1, smooth(0.2, 0.95, s)) * lerp(0.62, 1, smooth(0.1, 0.7, yf));
      S.card(p, up, side, size, size, (j + k) & 1 ? SPRAY.beech : SPRAY.beechB, out, bright * 0.6, bright, -size * (0.05 + 0.2 * rng()), rng() < 0.5);
    }
  }
  // each leader ends in a tuft of upright sprays, so the top of the crown is leaves and not a pole
  leaders.forEach((l, i) => {
    S.root = forkY; S.id = i === 0 ? 0 : leaderId(i);
    for (let k = 0; k < (near ? 9 : 5); k++) {
      const a = k * 2.4 + rng(), lean = 0.25 + 0.6 * rng(), up = unit([Math.cos(a) * lean, 1, Math.sin(a) * lean]), p = stem(l, 0.80 + 0.12 * rng()), size = (near ? 1.8 : 2.5) * (0.8 + 0.4 * rng());
      S.card(p, up, unit(cross(up, [Math.cos(a + 0.8), 0, Math.sin(a + 0.8)])), size, size, k & 1 ? SPRAY.beech : SPRAY.beechB, unit([up[0] * 1.4, 1, up[2] * 1.4]), 0.7, 1, 0.2 * size * (rng() - 0.5), rng() < 0.5);
    }
  });
  return S;
}

/** Lombardy poplar: a tall flame of upright shoots. */
function poplar(rng: Rng, near: boolean): Shape {
  const S = new Shape(), { h, r } = TREE_SIZE.poplar;
  trunk(S, 'poplar', h - 2, near, 0.15);
  const n = near ? 400 : 190, girth = (t: number): number => r * Math.pow(Math.sin(Math.PI * Math.pow(clamp01(0.06 + 0.94 * t), 0.62)), 0.72);
  for (let k = 0; k < n; k++) {
    const t = (k + rng() * 0.6) / n, y = lerp(1.1, h - 2.7, t), a = k * 2.399963 + rng() * 0.6;
    // every third shoot stands close in and hides the trunk
    const R = girth(t) * (k % 3 === 0 ? 0.24 + 0.2 * rng() : 0.5 + 0.38 * rng());
    const size = (near ? 2.2 : 2.9) * (0.8 + 0.4 * rng()) * lerp(1, 0.86, t), lean = 0.10 + 0.14 * rng();
    const up = unit([Math.cos(a) * lean, 1, Math.sin(a) * lean]), roll = a + Math.PI / 2 + (rng() - 0.5) * 2.2, side = unit(cross(up, unit(cross([Math.cos(roll), 0, Math.sin(roll)], up))));
    const out: V3 = [Math.cos(a), 0.32 + 0.5 * smooth(0.75, 1, t), Math.sin(a)], bright = lerp(0.42, 1, smooth(0.4, 0.86, R / girth(t))) * lerp(0.7, 1, smooth(0, 0.35, t));
    S.root = y; S.id = 0.001 + ((k * 0.61803) % 1) * 0.998;
    S.card(polar(a, R, y), up, side, size, size * 0.98, k & 1 ? SPRAY.poplar : SPRAY.poplarB, out, bright * 0.7, bright, (rng() - 0.3) * 0.5, rng() < 0.5);
  }
  return S;
}

/** Weeping willow: stout bole, arching limbs, curtains that fall almost to the ground. */
function willow(rng: Rng, near: boolean): Shape {
  const S = new Shape(), { h, r } = TREE_SIZE.willow, forkY = 2.3;
  trunk(S, 'willow', forkY + 0.4, near, 0.25, 0.4);
  S.root = 0; S.id = 0;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + rng() * 0.6, R = r * (0.42 + 0.22 * rng()), top = h * (0.72 + 0.14 * rng());
    S.tube([[0, forkY, 0], polar(a, R * 0.45, lerp(forkY, top, 0.62)), polar(a, R, top)], [0.28, 0.15, 0.05], near ? 6 : 4, BARK.willow, 0.45);
  }
  const mid: V3 = [0, h * 0.42, 0], crown = (p: V3): V3 => unit([p[0] - mid[0], (p[1] - mid[1]) * 0.8 + 1.4, p[2] - mid[2]]);
  const n = near ? 170 : 74;
  for (let k = 0; k < n; k++) {
    const t = (k + 0.5) / n, a = k * 2.399963 + rng() * 0.5, R0 = r * 0.72 * Math.sqrt(t) * (0.8 + 0.3 * rng()), R1 = Math.min(r, R0 + 0.9 + 1.2 * rng());
    const lobe = 0.80 + 0.20 * Math.pow(0.5 + 0.5 * Math.cos(a * 3 + 0.9), 1.5);
    const top = h * (1 - 0.34 * Math.pow(R0 / r, 1.7)) * lerp(1, lobe, smooth(0.15, 0.6, R0 / r)) - 0.9 * rng(), fall = lerp(2.4, h * 0.80, smooth(0.1, 0.72, R0 / r)) * (0.66 + 0.42 * rng()), end = Math.max(0.35, top - fall);
    const n2 = near ? 5 : 4, path: V3[] = [];
    for (let j = 0; j < n2; j++) { const s = j / (n2 - 1); path.push(polar(a, lerp(R0, R1, 1 - Math.pow(1 - s, 2.6)), lerp(top, end, Math.pow(s, 1.5)) + 0.35 * Math.sin(Math.PI * Math.min(1, s * 2.4)) * (1 - s))); }
    const tw = a + Math.PI / 2 + (rng() - 0.5) * 1.1, wide = (near ? 2.0 : 3.0) * (0.75 + 0.45 * rng()), edge = R1 / r;
    S.root = top; S.id = 0.001 + ((k * 0.61803) % 1) * 0.998;
    S.curtain(path, [Math.cos(tw), 0, Math.sin(tw)], wide, SPRAY.willow, crown, (s) => lerp(0.5, 1, smooth(0.45, 0.95, edge)) * lerp(1, 0.66, s));
  }
  // young shoots lie along the dome before they too bend over; without them the crown looks shorn
  const shoots = near ? 54 : 26;
  for (let k = 0; k < shoots; k++) {
    const a = k * 2.399963 + rng(), R = r * 0.66 * Math.sqrt((k + 0.5) / shoots), lobe = 0.80 + 0.20 * Math.pow(0.5 + 0.5 * Math.cos(a * 3 + 0.9), 1.5);
    const y = h * (1 - 0.34 * Math.pow(R / r, 1.7)) * lerp(1, lobe, smooth(0.15, 0.6, R / r)) - 0.95, lean = 0.95 + 1.1 * (R / r) + 0.5 * rng(), up = unit([Math.cos(a) * lean, 1, Math.sin(a) * lean]), size = (near ? 1.35 : 1.9) * (0.75 + 0.45 * rng());
    S.root = y; S.id = 0.001 + ((k * 0.61803) % 1) * 0.998;
    S.card(polar(a, R, y), up, unit(cross(up, [Math.cos(a + 1 + rng()), 0, Math.sin(a + 1 + rng())])), size, size * 1.5, k & 1 ? SPRAY.poplar : SPRAY.poplarB, unit([up[0], 1.2, up[2]]), 0.6, 1, -0.3 * size * rng(), rng() < 0.5);
  }
  return S;
}

/** Matagouri and broom: a loose mound of springy stems. */
function scrub(rng: Rng, near: boolean): Shape {
  const S = new Shape(), { h, r } = TREE_SIZE.scrub, n = near ? 18 : 6;
  for (let k = 0; k < n; k++) {
    const t = (k + 0.5) / n, a = k * 2.399963 + rng(), lean = Math.sqrt(t) * 1.25, up = unit([Math.cos(a) * lean, 1, Math.sin(a) * lean]);
    const side = unit(cross(up, unit(cross([Math.cos(a + 1.3 + rng()), 0, Math.sin(a + 1.3 + rng())], up)))), size = (near ? 1.35 : 2.0) * (0.75 + 0.45 * rng());
    S.root = 0; S.id = 0.001 + ((k * 0.61803) % 1) * 0.998;
    const p = polar(a, r * 0.42 * Math.sqrt(t), h * 0.16 * (1 - t) - 0.05);
    S.card(p, up, side, Math.min(size, h), size, SPRAY.scrub, unit([up[0], up[1] + 0.5, up[2]]), 0.4, 1, (rng() - 0.5) * 0.3, rng() < 0.5);
  }
  return S;
}

const MAKE: Record<TreeKind, (rng: Rng, near: boolean) => Shape> = { fir, pine, beech, poplar, willow, scrub };
/** Geometry of one species: `near` for trees you stand beside, otherwise the lighter one for the middle distance. */
export function treeShape(kind: TreeKind, near: boolean): THREE.BufferGeometry {
  return MAKE[kind](mulberry32(1000 + TREE_KINDS.indexOf(kind) * 77), near).build(`tree-${kind}-${near ? 'near' : 'mid'}`);
}
