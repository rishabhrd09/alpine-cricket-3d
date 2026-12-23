// What the ground gives up when it is struck: a puff of dry clay where the ball pitches or a boot lands, dew thrown off a
// ball running over wet grass, leaves and crumbs kicked up by a dive, and the marks all of that leaves behind.
//
// A particle is written once, when it is born; its whole flight is worked out from its age on the graphics card. Nothing
// is moved, sorted or allocated per frame, and nothing is drawn while the air is clear. Two draw calls at the most: soft
// puffs, and solid bits (drops, leaves, crumbs). Both are lit by the scene's own lights, so a puff in the shade of the
// stand stays dark and drops flare up against a low sun.
import * as THREE from 'three';
import type { QualityName } from '../core/quality.ts';
import { TAU, clamp, mulberry32 } from '../core/math.ts';
import { ATMO, inject, patchMaterial } from '../core/shading.ts';
import { detailTexture } from './detail.ts';
import { liveGround, type LiveGround } from './grass-map.ts';
import { FX_VERTEX, FX_VERTEX_PARS, bitShader, puffShader } from './ground-fx-shader.ts';
import { groundHeight } from './stadium-bank.ts';
import type { WorldContext, WorldModule } from './types.ts';

/** Everything takes scene x and z in metres and a strength of 0..1, and may be called as often as wanted. */
export interface GroundFx extends WorldModule {
  /** Dry clay: the ball pitching, a front foot landing, a stump knocked out. */
  dust(x: number, z: number, strength: number): void;
  /** Dew off a ball or a boot moving at (vx, vz) m/s. Call it every frame while the ball runs: it spaces the drops itself. */
  spray(x: number, z: number, vx: number, vz: number, strength: number): void;
  /** Leaves and soil torn up by something sliding or landing at (vx, vz) m/s; presses the grass flat behind it. */
  clippings(x: number, z: number, vx: number, vz: number, strength: number): void;
  /** The dark line a rolling ball draws through the dew. Call it every frame while the ball runs. */
  trail(x: number, z: number): void;
  /** Dew back on the grass and all marks gone: a new day, a new match. */
  clear(): void;
}

const PUFFS: Record<QualityName, number> = { low: 48, medium: 96, high: 192, ultra: 320 };
const BITS: Record<QualityName, number> = { low: 160, medium: 480, high: 1200, ultra: 2400 };
const G = 9.81;
const KIND = { drop: 0, leaf: 1, crumb: 2 } as const;

/** A ring of particles drawn as one instanced quad. */
class Pool {
  readonly mesh: THREE.Mesh;
  private readonly from: THREE.InstancedBufferAttribute;
  private readonly move: THREE.InstancedBufferAttribute;
  private readonly form: THREE.InstancedBufferAttribute;
  private readonly tint: THREE.InstancedBufferAttribute;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private next = 0;
  private lo = 0;
  private fresh = 0;
  private until = -1;
  private readonly size: number;

  constructor(size: number, material: THREE.Material) {
    this.size = size;
    const attribute = (name: string): THREE.InstancedBufferAttribute => { const a = new THREE.InstancedBufferAttribute(new Float32Array(size * 4), 4); a.setUsage(THREE.DynamicDrawUsage); this.geometry.setAttribute(name, a); return a; };
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    this.geometry.instanceCount = size;
    this.from = attribute('aFrom'); this.move = attribute('aMove'); this.form = attribute('aForm'); this.tint = attribute('aTint');
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
  }
  /** `land` is the age at which it comes to rest, `kind` what it is. */
  add(now: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, drag: number, life: number, land: number, size: number, seed: number, r: number, g: number, b: number, kind: number): void {
    const i = this.next, o = i * 4, a = this.from.array, m = this.move.array, f = this.form.array, t = this.tint.array;
    a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = now;
    m[o] = vx; m[o + 1] = vy; m[o + 2] = vz; m[o + 3] = drag;
    f[o] = life; f[o + 1] = land; f[o + 2] = size; f[o + 3] = seed;
    t[o] = r; t[o + 1] = g; t[o + 2] = b; t[o + 3] = kind;
    if (!this.fresh) this.lo = i;
    this.next = (i + 1) % this.size;
    this.fresh = Math.min(this.size, this.fresh + 1);
    this.until = Math.max(this.until, now + life);
  }
  update(now: number): void {
    this.mesh.visible = now < this.until;
    if (!this.fresh) return;
    const end = this.lo + this.fresh;
    // ranges pile up until the renderer has sent them, so several steps between two pictures lose nothing
    for (const a of [this.from, this.move, this.form, this.tint]) {
      a.addUpdateRange(this.lo * 4, (Math.min(end, this.size) - this.lo) * 4);
      if (end > this.size) a.addUpdateRange(0, (end - this.size) * 4);
      a.needsUpdate = true;
    }
    this.fresh = 0;
  }
  clear(): void { this.until = -1; }
  dispose(): void { this.geometry.dispose(); }
}

/** Age at which something thrown up at vy from height y, slowed by drag k, is back on the ground. */
function landing(y: number, vy: number, k: number): number {
  let t = (vy + Math.sqrt(vy * vy + 2 * G * y)) / G;
  for (let i = 0; i < 3; i++) {
    const e = Math.exp(-k * t), h = y + ((vy + G / k) * (1 - e)) / k - (G * t) / k, v = (vy + G / k) * e - G / k;
    if (v > -1e-3) break;
    t = Math.max(0.01, t - h / v);
  }
  return t;
}

export function createGroundFx(ctx: WorldContext): GroundFx {
  const q = ctx.quality.name, group = new THREE.Group(), live = (): LiveGround => liveGround(ctx.engine), rnd = mulberry32(0xd057);
  group.name = 'ground-fx';
  const share = q === 'low' ? 0.35 : q === 'medium' ? 0.65 : q === 'high' ? 1 : 1.6;
  const uniforms = { uNow: { value: 0 }, uPixel: { value: 0.001 }, uDetail: { value: detailTexture() } };
  const make = (name: string, vertexKind: string, shade: (f: string) => string): THREE.MeshLambertMaterial => {
    const m = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    m.name = name;
    m.defines = { ...m.defines, [vertexKind]: '' };
    patchMaterial(m, name, (sh) => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = inject(sh.vertexShader, '#include <common>', FX_VERTEX_PARS);
      sh.vertexShader = inject(sh.vertexShader, '#include <beginnormal_vertex>', '  objectNormal = vec3( 0.0, 1.0, 0.0 );');
      sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', FX_VERTEX, 'replace');
      sh.fragmentShader = shade(sh.fragmentShader);
    });
    return m;
  };
  const puffs = new Pool(PUFFS[q], make('ground-puffs', 'FX_PUFF', puffShader)), bits = new Pool(BITS[q], make('ground-bits', 'FX_BIT', bitShader));
  puffs.mesh.name = 'ground-puffs'; bits.mesh.name = 'ground-bits';
  puffs.mesh.renderOrder = 3; bits.mesh.renderOrder = 4;
  group.add(puffs.mesh, bits.mesh);
  let now = 0;
  const size = new THREE.Vector2(), spread = (): number => rnd() + rnd() - 1;
  const how = (n: number): number => { const k = n * share; return Math.floor(k) + (rnd() < k % 1 ? 1 : 0); };
  const bit = (x: number, y: number, z: number, vx: number, vy: number, vz: number, drag: number, rest: number, s: number, r: number, g: number, b: number, kind: number): void => {
    const land = landing(0.004, vy, drag);
    bits.add(now, x, y + 0.004, z, vx, vy, vz, drag, land + rest, land, s, rnd(), r, g, b, kind);
  };
  // where the ball was when it last threw up drops and when it last drew its line; far away means it is another ball
  let sx = 1e6, sz = 1e6, tx = 1e6, tz = 1e6, owed = 0;

  return {
    group,
    dust(x, z, strength) {
      const s = clamp(strength, 0, 1), y = groundHeight(x, z);
      if (s < 0.02) return;
      const n = Math.max(2, how(7 + 11 * s));
      for (let i = 0; i < n; i++) {
        const a = rnd() * TAU, out = (0.25 + rnd() * 0.75) * (0.35 + 0.6 * s), up = (0.25 + rnd() * rnd() * 1.5) * (0.5 + 0.8 * s), pale = 0.85 + rnd() * 0.3;
        puffs.add(now + rnd() * 0.03, x + Math.cos(a) * 0.03, y + 0.02, z + Math.sin(a) * 0.03, Math.cos(a) * out, up, Math.sin(a) * out, 3.4 + rnd() * 2, 0.7 + rnd() * 0.9 * (0.5 + s), 1e3, (0.035 + rnd() * rnd() * 0.11) * (0.6 + 0.6 * s), rnd(), 0.44 * pale, 0.385 * pale, 0.30 * pale, 0.10 + 0.20 * s);
      }
      for (let i = how(4 + 14 * s); i > 0; i--) {
        const a = rnd() * TAU, out = rnd() * (0.5 + 1.1 * s), c = 0.7 + rnd() * 0.5;
        bit(x, y, z, Math.cos(a) * out, 0.4 + rnd() * 1.7 * s, Math.sin(a) * out, 0.9, 0.8 + rnd() * 1.6, 0.0012 + rnd() * rnd() * 0.0035, 0.44 * c, 0.37 * c, 0.26 * c, KIND.crumb);
      }
    },
    spray(x, z, vx, vz, strength) {
      const v = Math.hypot(vx, vz), s = clamp(strength, 0, 1), went = Math.hypot(x - sx, z - sz);
      // so many drops for every metre run, more the faster; the first touch throws up a splash of its own
      owed = went < 2.5 ? owed + went * (10 + 7 * Math.min(v, 14)) * s : (6 + 2.5 * Math.min(v, 14)) * s;
      const px = went < 2.5 ? sx : x, pz = went < 2.5 ? sz : z, y = groundHeight(x, z);
      sx = x; sz = z;
      if (v < 0.4 || s < 0.02) { owed = 0; return; }
      const n = Math.min(90, how(owed)), ux = vx / v, uz = vz / v, k = Math.min(v, 16);
      if (n < 1) return;
      owed = 0;
      for (let i = 0; i < n; i++) {
        // peeled off the back of the ball and thrown forward and up, a little to both sides
        const t = rnd(), side = spread() * (0.10 + 0.05 * k), on = k * (0.05 + 0.30 * rnd()), up = (0.25 + 0.115 * k) * (0.35 + rnd());
        bit(px + (x - px) * t - uz * side * 0.1, y + 0.01, pz + (z - pz) * t + ux * side * 0.1, ux * on - uz * side, up, uz * on + ux * side, 1.3, 0.02, 0.0008 + rnd() * rnd() * 0.0016, 0.85, 0.90, 0.95, KIND.drop);
      }
      if (v > 5 && rnd() < 0.5 * s) puffs.add(now, x, y + 0.03, z, ux * k * 0.16, 0.25 + 0.03 * k, uz * k * 0.16, 4, 0.35 + rnd() * 0.3, 1e3, 0.05 + rnd() * 0.06, rnd(), 0.72, 0.78, 0.82, 0.10 * s);
    },
    clippings(x, z, vx, vz, strength) {
      const s = clamp(strength, 0, 1), v = Math.min(Math.hypot(vx, vz), 9), y = groundHeight(x, z), dx = v > 0.1 ? vx / Math.hypot(vx, vz) : 0, dz = v > 0.1 ? vz / Math.hypot(vx, vz) : 0, wet = ATMO[29];
      if (s < 0.02) return;
      for (let i = how(12 + 84 * s); i > 0; i--) {
        const a = rnd() * TAU, out = rnd() * (0.5 + 0.9 * s), on = v * (0.1 + 0.42 * rnd()), dry = rnd() < 0.16, c = 0.75 + rnd() * 0.5, ox = spread() * 0.12, oz = spread() * 0.12;
        bit(x + ox, y + 0.008, z + oz, dx * on + Math.cos(a) * out, 0.6 + rnd() * (0.9 + 2.0 * s), dz * on + Math.sin(a) * out, 2.6 + rnd() * 2.2, 2.2 + rnd() * 3.5, 0.006 + rnd() * 0.007, (dry ? 0.31 : 0.125) * c, (dry ? 0.275 : 0.240) * c, (dry ? 0.13 : 0.046) * c, KIND.leaf);
      }
      for (let i = how(14 * s * s); i > 0; i--) {
        const a = rnd() * TAU, out = rnd() * 0.7, on = v * (0.1 + 0.35 * rnd()), c = 0.6 + rnd() * 0.5;
        bit(x, y + 0.004, z, dx * on + Math.cos(a) * out, 0.5 + rnd() * 1.6 * s, dz * on + Math.sin(a) * out, 0.8, 1.5 + rnd() * 2, 0.0015 + rnd() * rnd() * 0.004, 0.24 * c, 0.19 * c, 0.12 * c, KIND.crumb);
      }
      if (wet > 0.25) for (let i = how(26 * s * wet); i > 0; i--) {
        const a = rnd() * TAU, out = rnd() * 1.1, on = v * (0.15 + 0.45 * rnd());
        bit(x + spread() * 0.15, y + 0.01, z + spread() * 0.15, dx * on + Math.cos(a) * out, 0.6 + rnd() * 1.6, dz * on + Math.sin(a) * out, 1.2, 0.02, 0.0009 + rnd() * rnd() * 0.0018, 0.85, 0.90, 0.95, KIND.drop);
      }
      const l = Math.min(0.9, v * 0.11);
      live().stroke(x - dx * l, z - dz * l, x, z, 0.09 + 0.10 * s, s, 0.25 + 0.6 * s, Math.max(0, s - 0.5) * 0.8);
    },
    trail(x, z) {
      const went = Math.hypot(x - tx, z - tz);
      if (went < 0.09) return;
      if (went < 2.5) live().stroke(tx, tz, x, z, 0.036, 1, 0.3, 0);
      tx = x; tz = z;
    },
    clear() { live().clear(); puffs.clear(); bits.clear(); sx = tx = 1e6; },
    update(dt, _time, camera) {
      now += dt;
      uniforms.uNow.value = now;
      ctx.engine.renderer.getDrawingBufferSize(size);
      uniforms.uPixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, size.y);
      puffs.update(now); bits.update(now);
    },
    dispose() { for (const p of [puffs, bits]) { p.dispose(); (p.mesh.material as THREE.Material).dispose(); } group.removeFromParent(); },
  };
}
