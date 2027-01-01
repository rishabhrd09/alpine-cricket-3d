// The inside of a mouth: two rows of single teeth in their gums, and the dark behind them, made once in code and set
// behind everybody's lips. The upper row is fixed to the skull, so a lifted lip bares it; the lower one goes with the jaw.
import type { Part } from './figure-assets.ts';
import { B } from './skeleton.ts';

/** What a vertex of the mouth is, kept in its mask (see kind 19 in figure-material.ts). */
export const MOUTH = { TOOTH: 0, TONGUE: 1, GUM: 2, DEEP: 3 } as const;
/** where the lips meet on the shared head, and the back of them (m, rest frame) */
const LINE = 1.6093, INNER = -0.1548;
interface Row { /** half width and depth of the arch, mm */ a: number; b: number; /** width and height of each tooth from the middle outwards, and how far its edge stops short of the row's */ teeth: readonly (readonly [number, number, number])[]; /** height of the cutting edge over the line of the lips, mm */ edge: number; /** up for the upper row, down for the lower */ way: 1 | -1; /** how far the row stands behind the lips, mm */ back: number }
const UPPER: Row = { a: 27, b: 38, edge: -1.9, way: 1, back: 0, teeth: [[8.5, 10.4, 0], [6.5, 9.2, 0.7], [7.5, 10.2, 0.1], [7.0, 8.6, 0.6], [6.8, 8.0, 0.9], [9.8, 7.4, 1.1], [9.2, 7.0, 1.3]] };
const LOWER: Row = { a: 24.5, b: 35, edge: -3.9, way: -1, back: 3.8, teeth: [[5.3, 8.8, 0], [5.8, 9.0, 0.1], [6.8, 10.0, -0.3], [7.0, 8.6, 0.4], [7.1, 8.2, 0.6], [10.8, 7.5, 0.8], [10.2, 7.0, 0.9]] };
const smooth = (a: number, b: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

interface Soup { p: number[]; n: number[]; ao: number[]; mask: number[]; ix: number[] }
/** A sheet of points `at(u, v)` (mm: across, up, forward) with the normals of its own shape, all of them turned towards `to`. */
function sheet(o: Soup, nu: number, nv: number, mask: number, at: (u: number, v: number) => [number, number, number], ao: (u: number, v: number, p: readonly number[]) => number, to: (p: readonly number[]) => readonly [number, number]): void {
  const from = o.p.length / 3, e = 1e-3;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const u = i / (nu - 1), v = j / (nv - 1), p = at(u, v), a = at(Math.max(0, u - e), v), b = at(Math.min(1, u + e), v), c = at(u, Math.max(0, v - e)), d = at(u, Math.min(1, v + e));
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - c[0], vy = d[1] - c[1], vz = d[2] - c[2], hint = to(p), nx = uy * vz - uz * vy, nz = ux * vy - uy * vx, s = nx * hint[0] + nz * hint[1] < 0 ? -1 : 1, x = nx * s, y = (uz * vx - ux * vz) * s, z = nz * s, l = Math.hypot(x, y, z) || 1;
    // forward in the mouth is -z in the rest frame
    o.p.push(p[0] / 1000, LINE + p[1] / 1000, INNER - p[2] / 1000); o.n.push(x / l, y / l, -z / l); o.ao.push(Math.round(255 * Math.min(1, Math.max(0, ao(u, v, p))))); o.mask.push(mask);
  }
  // each triangle is wound the way its corners face
  const face = (a: number, b: number, c: number): void => {
    const P = o.p, e = (k: number, q: number): number => P[k * 3 + q] - P[a * 3 + q], x = e(b, 1) * e(c, 2) - e(b, 2) * e(c, 1), y = e(b, 2) * e(c, 0) - e(b, 0) * e(c, 2), z = e(b, 0) * e(c, 1) - e(b, 1) * e(c, 0);
    if (x * o.n[a * 3] + y * o.n[a * 3 + 1] + z * o.n[a * 3 + 2] < 0) o.ix.push(a, c, b); else o.ix.push(a, b, c);
  };
  for (let j = 0; j + 1 < nv; j++) for (let i = 0; i + 1 < nu; i++) { const q = from + j * nu + i; face(q, q + 1, q + nu); face(q + 1, q + nu + 1, q + nu); }
}
/** Light fades towards the back of the mouth. */
const depth = (z: number): number => 1 - 0.80 * smooth(-3, -24, z);

function row(r: Row): Soup {
  const o: Soup = { p: [], n: [], ao: [], mask: [], ix: [] };
  for (const side of [1, -1]) {
    let phi = 0;
    r.teeth.forEach(([w, h, short], k) => {
      // along the arch: half a tooth on, and half a tooth to go
      const step = (q: number): void => { for (let i = 0; i < 8; i++) phi += q / 8 / Math.hypot(r.a * Math.cos(phi), r.b * Math.sin(phi)); };
      step(w / 2);
      const f = phi, cx = side * r.a * Math.sin(f), cz = -r.b * (1 - Math.cos(f)) - r.back, tx = r.a * Math.cos(f) * side, tz = -r.b * Math.sin(f), tl = Math.hypot(tx, tz), ax = tx / tl, az = tz / tl, nx = -az * side, nz = ax * side;
      step(w / 2);
      const canine = k === 2, cheek = k > 2, tilt = 0.04 * Math.sin(k * 5.1 + side * 1.7 + r.way), lie = 0.25 * Math.sin(k * 3.7 + side * 2.3 + r.way * 1.1);
      sheet(o, 7, 6, MOUTH.TOOTH, (u, v) => {
        // v: 0 at the gum, 1 at the edge. Crowns are narrow at the neck, widest near the edge, and round off at their corners
        const c = u * 2 - 1, wide = (w / 2) * (0.86 + 0.15 * smooth(0, 0.55, v) - 0.03 * smooth(0.85, 1, v)), round = (canine ? 1.5 * Math.abs(c) ** 1.4 : cheek ? 0.9 * (1 - Math.abs(c)) * 0.4 + 0.7 * Math.abs(c) ** 3 : 0.55 * Math.abs(c) ** 4) * smooth(0.55, 1, v);
        const out = (cheek ? 1.7 : 0.85) * (1 - Math.abs(c) ** 2.6) - 0.7 * Math.abs(c) ** 9 + (cheek ? 1.0 : 0.55) * Math.sin(Math.PI * Math.min(1, 0.15 + v * 0.85)) - 0.9 * smooth(0.86, 1, v) + lie;
        const along = c * wide + tilt * (v - 0.5) * h, up = r.edge + r.way * (short + round + (1 - v) * h);
        return [cx + ax * along + nx * out, up, cz + az * along + nz * out];
      }, (u, v, p) => depth(p[2]) * (1 - 0.34 * Math.abs(u * 2 - 1) ** 6) * (0.62 + 0.38 * smooth(0, 0.22, v)), () => [nx, nz]);
    });
  }
  // gums: scalloped round the necks, rising into the lip
  const h = r.teeth[0][1];
  sheet(o, 33, 4, MOUTH.GUM, (u, v) => {
    const f = (u * 2 - 1) * 1.28, x = r.a * 1.005 * Math.sin(f), z = -r.b * (1 - Math.cos(f)) - r.back, neck = h - 1.1 - 1.6 * Math.abs(f) + 0.8 * Math.cos(f * (r.way > 0 ? 21 : 27));
    return [x, r.edge + r.way * (neck + v * 11), z + 0.9 + 1.1 * Math.sin(Math.PI * Math.min(1, v * 1.6 + 0.1)) - 2.0 * v * v];
  }, (_u, v, p) => depth(p[2]) * (1 - 0.45 * v), (p) => [p[0] / r.a ** 2, (p[2] + r.b + r.back) / r.b ** 2]);
  return o;
}
/** The palate, the cheeks and the throat as one dark bowl. */
function deep(): Soup {
  const o: Soup = { p: [], n: [], ao: [], mask: [], ix: [] };
  sheet(o, 13, 11, MOUTH.DEEP, (u, v) => { const x = (u * 2 - 1) * 33, y = -36 + 65 * v, q = Math.abs(u * 2 - 1), w = Math.abs(v * 2 - 1); return [x, y, -15 - 12 * q * q - 34 * (1 - q ** 4) * (1 - w ** 4)]; }, (_u, _v, p) => 0.5 * smooth(-52, -14, p[2]) + 0.05, () => [0, 1]);
  return o;
}
function part(name: string, s: Soup): Part {
  const n = s.p.length / 3, skinIndex = new Uint8Array(n * 4), skinWeight = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) { skinIndex[i * 4] = B.HEAD; skinWeight[i * 4] = 255; }
  return { name, count: n, position: Float32Array.from(s.p), normal: Float32Array.from(s.n), uv: null, ao: Uint8Array.from(s.ao), mask: Uint8Array.from(s.mask), maskSize: 1, skinIndex, skinWeight, lods: [Uint16Array.from(s.ix), new Uint16Array(0), new Uint16Array(0)], morphs: new Map(), link: null, extra: {} };
}
let made: { upper: Part; lower: Part; deep: Part } | null = null;
export const mouthParts = (): { upper: Part; lower: Part; deep: Part } => (made ??= { upper: part('teeth-upper', row(UPPER)), lower: part('teeth-lower', row(LOWER)), deep: part('mouth', deep()) });
