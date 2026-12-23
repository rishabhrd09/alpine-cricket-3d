// Where people walk in the village: the smoothed lanes, the promenade that keeps its distance from the water, and the
// ribbons of gravel or flagstone laid along them.
import { LANES, SHORE } from './site-plan.ts';
import { landHeight } from './terrain-height.ts';
import { shade } from './geo.ts';
import type { P3, RGB } from './geo.ts';
import type { Kit } from './village-kit.ts';
import { C } from './village-house.ts';

/** A point of a path: place, unit direction, distance walked. */
export interface Step { x: number; z: number; tx: number; tz: number; s: number }

/** Resamples a polyline as a smooth curve with a point about every `step` metres. */
export function smoothPath(pts: readonly (readonly [number, number])[], step: number): Step[] {
  const fine: [number, number][] = [], n = pts.length, at = (i: number): readonly [number, number] => pts[Math.max(0, Math.min(n - 1, i))];
  for (let i = 0; i + 1 < n; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)], m = Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / 0.25);
    // centripetal tangents: no loops where a short leg meets a long one
    const l0 = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, l1 = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1, l2 = Math.hypot(d[0] - c[0], d[1] - c[1]) || 1;
    const t = (p: readonly [number, number], q: readonly [number, number], r: readonly [number, number], u: number, v: number, k: 0 | 1): number => ((q[k] - p[k]) / u - (r[k] - p[k]) / (u + v) + (r[k] - q[k]) / v) * l1;
    const m0 = [i ? t(a, b, c, l0, l1, 0) : c[0] - b[0], i ? t(a, b, c, l0, l1, 1) : c[1] - b[1]], m1 = [i + 2 < n ? t(b, c, d, l1, l2, 0) : c[0] - b[0], i + 2 < n ? t(b, c, d, l1, l2, 1) : c[1] - b[1]];
    for (let j = 0; j < m; j++) { const u = j / m, u2 = u * u, u3 = u2 * u, h0 = 2 * u3 - 3 * u2 + 1, h1 = u3 - 2 * u2 + u, h2 = 3 * u2 - 2 * u3, h3 = u3 - u2; fine.push([h0 * b[0] + h1 * m0[0] + h2 * c[0] + h3 * m1[0], h0 * b[1] + h1 * m0[1] + h2 * c[1] + h3 * m1[1]]); }
  }
  fine.push([at(n - 1)[0], at(n - 1)[1]]);
  const cum = [0];
  for (let i = 1; i < fine.length; i++) cum.push(cum[i - 1] + Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]));
  const L = cum[cum.length - 1], count = Math.max(1, Math.round(L / step)), out: Step[] = [];
  for (let i = 0, k = 0; i <= count; i++) {
    const s = (L * i) / count;
    while (k + 2 < cum.length && cum[k + 1] < s) k++;
    const f = (s - cum[k]) / Math.max(1e-6, cum[k + 1] - cum[k]), dx = fine[k + 1][0] - fine[k][0], dz = fine[k + 1][1] - fine[k][1], l = Math.hypot(dx, dz) || 1;
    out.push({ x: fine[k][0] + dx * f, z: fine[k][1] + dz * f, tx: dx / l, tz: dz / l, s });
  }
  // directions averaged with the neighbours, so that a ribbon turns without a kink
  return out.map((p, i) => { const a = out[Math.max(0, i - 1)], b = out[Math.min(out.length - 1, i + 1)], x = a.tx + p.tx * 2 + b.tx, z = a.tz + p.tz * 2 + b.tz, l = Math.hypot(x, z) || 1; return { ...p, tx: x / l, tz: z / l }; });
}

/** The shoreline moved inland by d metres, from corner a to corner b of SHORE. */
function inland(a: number, b: number, d: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = a; i <= b; i++) {
    const p = SHORE[i - 1], q = SHORE[i], r = SHORE[i + 1], n = (u: readonly [number, number], v: readonly [number, number]): [number, number] => { const x = v[0] - u[0], z = v[1] - u[1], l = Math.hypot(x, z); return [-z / l, x / l]; };
    const m = n(p, q), o = n(q, r), bx = m[0] + o[0], bz = m[1] + o[1], k = d / (1 + m[0] * o[0] + m[1] * o[1]);
    out.push([q[0] + bx * k, q[1] + bz * k]);
  }
  return out;
}
export const PROMENADE_IN = 10.9, PROMENADE_HALF = 1.5;
const shoreWalk = inland(2, 11, PROMENADE_IN);
/** Corners of SHORE run north to south; the paved walk covers the southern part, a gravel track the rest. */
const mouth: [number, number] = [122.6, 101.6], beyond: [number, number] = [132.6, 104.9];
export const PLANK_BRIDGE = [mouth, beyond] as const;
export const PROMENADE = smoothPath([mouth, ...shoreWalk.filter((p) => p[0] < 112 && p[0] > -62), [-68.5, 63.5], [-74.6, 57.6], [-75.2, 53.2]], 1.0);
export const TRACK = smoothPath([beyond, ...shoreWalk.filter((p) => p[0] > 136 && p[0] < 200).reverse(), [208, 141.5], [217, 134], [222, 125.5], [222, 120]], 1.2);

/** Lanes as walked. The first bends to meet the footbridge square on and takes up again behind it. */
export const BRIDGE_ENDS = { west: [138.2, 68.75], east: [153.8, 79.25] } as const;
const L1 = LANES[0], L2 = LANES[1];
export const LANE_PATHS: readonly Step[][] = [
  smoothPath([...L1.slice(0, 5), [118, 73.2], [128, 71.6], [134, 69.2], [BRIDGE_ENDS.west[0] + 0.6, BRIDGE_ENDS.west[1] + 0.4]].map((p) => [p[0], p[1]] as const), 1.2),
  smoothPath([[BRIDGE_ENDS.east[0] - 0.6, BRIDGE_ENDS.east[1] - 0.4], ...L1.slice(7)].map((p) => [p[0], p[1]] as const), 1.2),
  smoothPath([...L2, [-75.2, 53.2]].map((p) => [p[0], p[1]] as const), 1.2),
];

/** Point `v` metres to one side of a path, lifted off the land. On the promenade, walked north to south, the lake is at negative v. */
export const beside = (p: Step, v: number, lift: number): P3 => { const x = p.x - p.tz * v, z = p.z + p.tx * v; return [x, landHeight(x, z) + lift, z]; };

/** Gravel along a path: a low crown, edges sinking into the turf; texture coordinates tell the shader where the edge is. */
export function gravel(k: Kit, path: readonly Step[], half: number, o: { lift?: number; near?: boolean; open?: readonly [boolean, boolean]; color?: RGB } = {}): void {
  const g = o.near ? k.near('gravel') : k.on('gravel'), lift = o.lift ?? 0.055, cols = [-1, -0.62, 0, 0.62, 1], c = o.color ?? C.schist, L = path[path.length - 1].s;
  const point = (p: Step, f: number): P3 => beside(p, f * half, f * f > 0.9 ? -0.012 : lift + 0.02 * (1 - f * f));
  for (let i = 0; i + 1 < path.length; i++) for (let j = 0; j + 1 < cols.length; j++) {
    const a = path[i], b = path[i + 1], f0 = cols[j], f1 = cols[j + 1];
    // distance in from the edge; the ends of a path are edges too unless something solid takes over there
    const e = (p: Step, f: number): number => Math.min((1 - Math.abs(f)) * half, o.open?.[0] ? 9 : p.s, o.open?.[1] ? 9 : L - p.s);
    g.quad(point(a, f0), point(b, f0), point(b, f1), point(a, f1), c, [0, 1, 0], [e(a, f0), f0 * half, e(b, f0), f0 * half, e(b, f1), f1 * half, e(a, f1), f1 * half]);
  }
}
/** Flagstones along a path. */
export function paving(k: Kit, path: readonly Step[], half: number, lift = 0.07, c: RGB = C.schist): void {
  const g = k.on('flag'), n = 3;
  for (let i = 0; i + 1 < path.length; i++) for (let j = 0; j < n; j++) { const v0 = half * ((j / n) * 2 - 1), v1 = half * (((j + 1) / n) * 2 - 1); g.quad(beside(path[i], v0, lift), beside(path[i + 1], v0, lift), beside(path[i + 1], v1, lift), beside(path[i], v1, lift), shade(c, 1.02), [0, 1, 0]); }
}
/** The step of a path nearest to a point, and how far away it is. */
export function nearest(path: readonly Step[], x: number, z: number): { i: number; d: number } {
  let i = 0, d = Infinity;
  path.forEach((p, n) => { const q = Math.hypot(p.x - x, p.z - z); if (q < d) { d = q; i = n; } });
  return { i, d };
}
