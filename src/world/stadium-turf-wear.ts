// What a match does to the strip: the crack network of the drying clay, and a live map of ball marks and boot marks.
//
// Cracks are grown the way clay really breaks. A few long ones open first, mostly along the pitch; each later one starts
// at right angles from an older crack and runs until it meets another. The texture stores how early a point lets go
// (1 on the first cracks, falling away from their centre lines), so a single threshold in the shader opens them in the
// right order and to the right width at any stage of the match.
import * as THREE from 'three';
import { FIELD } from './site-plan.ts';
import { clamp, gauss, mulberry32, smooth, type Rng } from '../core/math.ts';

/** Live wear map: plan rectangle over the match strip. */
export const WEAR_MAP = { x0: -3.6, z0: -2.0, w: 27.32, h: 4.0 } as const;
/** One repeat of the crack network, metres along and across the pitch. */
export const CRACKS = { w: 6.1, h: FIELD.stripWidth, reach: 0.035 } as const;

interface Step { x0: number; z0: number; x1: number; z1: number; s0: number; s1: number; heading: number; level: number }

function growCracks(rnd: Rng): Step[] {
  const { w: W, h: H } = CRACKS, G = 0.06, gw = Math.ceil(W / G), gh = Math.ceil(H / G);
  const steps: Step[] = [], owner: number[] = [], grid: number[][] = Array.from({ length: gw * gh }, () => []);
  const wrap = (v: number, m: number): number => ((v % m) + m) % m;
  const cellOf = (x: number, z: number): [number, number] => [Math.min(gw - 1, Math.floor(wrap(x, W) / G)), Math.min(gh - 1, Math.floor(wrap(z, H) / G))];
  const near = (a: number, b: number, m: number): number => { const d = wrap(a - b, m); return d > m / 2 ? d - m : d; };
  const meets = (x: number, z: number, own: number): boolean => {
    const [cx, cz] = cellOf(x, z);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      for (const k of grid[((cz + j + gh) % gh) * gw + ((cx + i + gw) % gw)]) {
        if (owner[k] !== own && Math.hypot(near(x, steps[k].x1, W), near(z, steps[k].z1, H)) < 0.02) return true;
      }
    }
    return false;
  };
  let cracks = 0;
  const grow = (x: number, z: number, along: number, length: number, strength: number, level: number): void => {
    const own = cracks++;
    let dir = along, h = along, run = 0, s = strength;
    while (run < length) {
      dir += gauss(rnd) * 0.035;
      h = dir + (h - dir) * 0.8 + gauss(rnd) * 0.24;
      const d = 0.016 + rnd() * 0.014, nx = x + Math.cos(h) * d, nz = z + Math.sin(h) * d;
      run += d;
      // the open end of a crack closes to nothing
      const s1 = strength * (0.965 + 0.035 * rnd()) - 0.16 * smooth(0.6, 1, run / length);
      const [cx, cz] = cellOf(nx, nz);
      steps.push({ x0: x, z0: z, x1: nx, z1: nz, s0: s, s1, heading: h, level });
      owner.push(own);
      grid[cz * gw + cx].push(steps.length - 1);
      if (run > 0.07 && meets(nx, nz, own)) return;
      x = nx; z = nz; s = s1;
    }
  };
  for (let i = 0; i < 5; i++) {
    const x = rnd() * W, z = ((i + 0.2 + rnd() * 0.6) / 5) * H, a = gauss(rnd) * 0.22;
    grow(x, z, a, 1.4 + rnd() * 2.2, 1, 0);
    grow(x, z, a + Math.PI, 1.0 + rnd() * 1.8, 1, 0);
  }
  const later: [count: number, length: number, strength: number][] = [[24, 1.1, 0.93], [66, 0.6, 0.86], [120, 0.34, 0.8]];
  later.forEach(([count, length, strength], level) => {
    const from = steps.length;
    for (let i = 0; i < count; i++) {
      const p = steps[Math.floor(rnd() * from)];
      grow(p.x1, p.z1, p.heading + (rnd() < 0.5 ? 1 : -1) * (Math.PI / 2 + gauss(rnd) * 0.22), length * (0.45 + rnd() * 0.9), strength - 0.02 * p.level, level + 1);
    }
  });
  return steps;
}

/** Crack field as a one-channel texture. `width` is its size in texels along the pitch. */
export function crackTexture(width: number, anisotropy: number): THREE.DataTexture {
  const { w: W, h: H, reach: R } = CRACKS, N = width, M = width / 2, data = new Uint8Array(N * M), px = W / N, pz = H / M, soft = 0.0035;
  for (const c of growCracks(mulberry32(0x5c1a7))) {
    const ex = c.x1 - c.x0, ez = c.z1 - c.z0, l2 = ex * ex + ez * ez || 1e-9;
    const i0 = Math.floor((Math.min(c.x0, c.x1) - R) / px), i1 = Math.ceil((Math.max(c.x0, c.x1) + R) / px);
    const j0 = Math.floor((Math.min(c.z0, c.z1) - R) / pz), j1 = Math.ceil((Math.max(c.z0, c.z1) + R) / pz);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const qx = (i + 0.5) * px - c.x0, qz = (j + 0.5) * pz - c.z0, t = clamp((qx * ex + qz * ez) / l2, 0, 1);
      const d = Math.hypot(qx - ex * t, qz - ez * t);
      // rounded over the centre line, or the bilinear filter would chop a hairline into beads
      const v = (c.s0 + (c.s1 - c.s0) * t - (Math.sqrt(d * d + soft * soft) - soft) / R) * 255;
      const k = (((j % M) + M) % M) * N + (((i % N) + N) % N);
      if (v > data[k]) data[k] = v;
    }
  }
  const t = new THREE.DataTexture(data, N, M, THREE.RedFormat, THREE.UnsignedByteType);
  t.name = 'pitch-cracks';
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

const W = 1024, H = 160, BALL = 0, BOOT = 1;

/** Live wear over the strip: r ball marks, g boot marks. Earlier use of the pitch lies underneath what this match adds. */
export class PitchWear {
  readonly texture: THREE.DataTexture;
  private readonly before = new Uint8Array(W * H * 2);
  private readonly match = new Uint8Array(W * H * 2);
  private readonly shown = new Uint8Array(W * H * 2);
  private level = -1;

  constructor(anisotropy: number) {
    const t = new THREE.DataTexture(this.shown, W, H, THREE.RGFormat, THREE.UnsignedByteType);
    t.name = 'pitch-wear';
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(4, anisotropy);
    this.texture = t;
    this.setLevel(0);
  }

  ball(x: number, z: number, radius: number, strength: number): void {
    // a ball skids on as it bites: the bruise is longer than it is wide
    this.stamp(this.match, x, z, radius * 1.5, radius, 0, strength, BALL);
    this.compose();
  }
  boot(x: number, z: number, yaw: number, strength: number): void {
    this.stamp(this.match, x, z, 0.155, 0.055, yaw, strength, BOOT);
    this.compose();
  }
  clear(): void { this.match.fill(0); this.compose(); }

  /** Wear the pitch started with, 0..1: always the same marks in the same order, so more wear only ever adds to them. */
  setLevel(wear: number): void {
    wear = clamp(wear, 0, 1);
    if (Math.abs(wear - this.level) < 0.004) return;
    this.level = wear;
    this.before.fill(0);
    const rnd = mulberry32(0x3b00f), t = this.before;
    const boots = Math.round(620 * Math.pow(wear, 1.15)), balls = Math.round(90 * wear);
    for (let i = 0; i < boots; i++) {
      // `down` runs down the pitch from the popping crease; each end is worn by bowlers and batters alike
      const end = rnd() < 0.5 ? 1 : -1, side = rnd() < 0.62 ? end : -end, what = rnd(), g = gauss(rnd), h = gauss(rnd), k = rnd();
      let down: number, z: number, turn = gauss(rnd) * 0.18, long = 0.15, wide = 0.055, s = 0.16 + rnd() * 0.24;
      if (what < 0.52) {              // follow-through: off the line of the stumps, veering off the pitch
        down = 0.35 + Math.abs(g) * 1.35; z = side * (0.46 + down * 0.17 + h * 0.13); turn += -side * end * 0.12; long = 0.15 + k * 0.12;
      } else if (what < 0.72) {       // front foot comes down hard about the popping crease
        down = -0.12 + g * 0.16; z = side * (0.52 + h * 0.15); long = 0.17; s *= 1.15;
      } else if (what < 0.84) {       // back foot beside the return crease
        down = -1.35 + g * 0.2; z = side * (0.86 + h * 0.15); turn += 0.6 * side;
      } else {                        // batters taking guard, mostly side on
        down = -0.2 + g * 0.17; z = h * 0.15; turn += Math.PI / 2 + gauss(rnd) * 0.3; wide = 0.05;
      }
      const x = end > 0 ? FIELD.pitchLength - 1.22 - down : 1.22 + down;
      this.stamp(t, x, z, long, wide, turn, s, BOOT);
    }
    for (let i = 0; i < balls; i++) {
      const end = rnd() < 0.5 ? 1 : -1, down = 2.4 + Math.abs(gauss(rnd)) * 2.6, x = end > 0 ? FIELD.pitchLength - 1.22 - down : 1.22 + down;
      this.stamp(t, x, gauss(rnd) * 0.3, 0.05 + rnd() * 0.03, 0.032 + rnd() * 0.012, gauss(rnd) * 0.1, 0.3 + rnd() * 0.45, BALL);
    }
    this.compose();
  }

  private stamp(to: Uint8Array, x: number, z: number, along: number, across: number, yaw: number, strength: number, channel: number): void {
    const px = WEAR_MAP.w / W, pz = WEAR_MAP.h / H, cx = (x - WEAR_MAP.x0) / px, cz = (z - WEAR_MAP.z0) / pz;
    const c = Math.cos(yaw), s = Math.sin(yaw), a = along + 0.02, b = across + 0.02, r = Math.max(a, b);
    for (let j = Math.max(0, Math.floor(cz - r / pz)); j <= Math.min(H - 1, Math.ceil(cz + r / pz)); j++) {
      for (let i = Math.max(0, Math.floor(cx - r / px)); i <= Math.min(W - 1, Math.ceil(cx + r / px)); i++) {
        const dx = (i + 0.5 - cx) * px, dz = (j + 0.5 - cz) * pz, u = (dx * c - dz * s) / a, v = (dx * s + dz * c) / b, e = u * u + v * v;
        if (e >= 1) continue;
        const k = (j * W + i) * 2 + channel;
        to[k] = Math.min(255, to[k] + (1 - e) * strength * 255);
      }
    }
  }
  private compose(): void {
    const { before: a, match: b, shown: o } = this;
    for (let i = 0; i < o.length; i++) o[i] = Math.min(255, a[i] + b[i]);
    this.texture.needsUpdate = true;
  }
  dispose(): void { this.texture.dispose(); }
}
