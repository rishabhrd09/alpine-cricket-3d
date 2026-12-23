// Small numeric helpers shared by the simulation and the renderer. No three.js here: the physics and the match logic
// run headless in Node.

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export type Rng = () => number;

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const invLerp = (a: number, b: number, v: number): number => (a === b ? 0 : clamp01((v - a) / (b - a)));
/** Hermite step; also works with a > b (falling edge). */
export const smooth = (a: number, b: number, v: number): number => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent exponential approach. */
export const damp = (cur: number, target: number, rate: number, dt: number): number =>
  cur + (target - cur) * (1 - Math.exp(-rate * dt));
export const wrapAngle = (a: number): number => {
  a = (a + Math.PI) % TAU;
  return (a < 0 ? a + TAU : a) - Math.PI;
};
export const hypot2 = (x: number, y: number): number => Math.sqrt(x * x + y * y);
export const sign = (v: number): number => (v < 0 ? -1 : 1);

/** Seeded generator (mulberry32): every stochastic part of the game draws from one of these. */
export function mulberry32(seed: number): Rng {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string, salt = 0): number {
  let h = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h;
}

/** Standard normal draw (Box-Muller). */
export function gauss(rng: Rng): number {
  const u = Math.max(1e-9, rng());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * rng());
}

export function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))];
}

/** Weighted choice: weights need not sum to one; negative weights count as zero. */
export function pickWeighted<T>(rng: Rng, items: readonly T[], weight: (t: T, i: number) => number): T {
  let total = 0;
  for (let i = 0; i < items.length; i++) total += Math.max(0, weight(items[i], i));
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= Math.max(0, weight(items[i], i));
    if (r <= 0) return items[i];
  }
  return items[items.length - 1];
}

/** Hash-lattice value noise in [0, 1], C1 continuous, identical on every machine. */
export function hash2(ix: number, iy: number, seed = 0): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function noise2(x: number, y: number, seed = 0): number {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed), c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm2(x: number, y: number, octaves = 4, seed = 0): number {
  let a = 0.5, s = 0, n = 0;
  for (let i = 0; i < octaves; i++) {
    s += a * noise2(x, y, seed + i);
    n += a;
    a *= 0.5;
    const t = x * 1.6 + y * 1.2;
    y = -x * 1.2 + y * 1.6;
    x = t;
  }
  return s / n;
}
