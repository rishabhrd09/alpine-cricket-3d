// Clinker rowing boats, a sailing dinghy and the steam launch. Each hull is a surface over (station, girth), planked in
// strakes that lap over one another; everything stands on its keel at y = 0 with the bow towards +x.
import { TAU, lerp, smooth } from '../core/math.ts';
import { cross, norm, rgb, shade } from './geo.ts';
import type { P3, RGB } from './geo.ts';
import { BARE, METAL, PAINT, ROPE, VARNISH } from './village-kit.ts';
import type { Kit, Sink } from './village-kit.ts';
import { C, sign } from './village-house.ts';
import type { SignName } from './village-atlas.ts';

export interface Hull {
  L: number; /** half breadth */ hb: number; /** depth amidships, and how far bow and stern rise above it */ mid: number; bow: number; stern: number;
  rocker: number; /** breadth of the transom */ transom: number; /** higher is bluffer */ entry: number; rake: number; strakes: number; lap: number; /** where it is widest */ widest: number;
}
export const DINGHY: Hull = { L: 4.2, hb: 0.71, mid: 0.5, bow: 0.2, stern: 0.07, rocker: 0.07, transom: 0.66, entry: 2.1, rake: 0.42, strakes: 7, lap: 0.013, widest: 0.44 };
export const LAUNCH: Hull = { L: 7.6, hb: 1.02, mid: 0.92, bow: 0.34, stern: 0.1, rocker: 0.1, transom: 0.7, entry: 2.4, rake: 0.55, strakes: 8, lap: 0.004, widest: 0.46 };

const sheer = (h: Hull, s: number): number => h.mid + h.bow * Math.max(0, (s - 0.45) / 0.55) ** 2 + h.stern * Math.max(0, (0.45 - s) / 0.45) ** 2;
const keel = (h: Hull, s: number): number => h.rocker * (s < 0.5 ? 0.6 * (1 - s * 2) ** 2 : (s * 2 - 1) ** 2);
const beam = (h: Hull, s: number): number => h.hb * (s < h.widest ? 1 - (1 - h.transom) * ((h.widest - s) / h.widest) ** 2 : Math.max(0, 1 - ((s - h.widest) / (1 - h.widest)) ** h.entry));
/** Point of the starboard (+z) skin at station s, girth g (0 keel, 1 sheer). */
function skin(h: Hull, s: number, g: number): P3 {
  const v = smooth(0.35, 1, s), a = (g * Math.PI) / 2, up = 1 - Math.cos(a) ** lerp(1.35, 1, v), k = keel(h, s);
  return [-h.L / 2 + h.L * s - (1 - up) ** 2 * h.rake * smooth(0.7, 1, s) - up * 0.07 * (1 - smooth(0, 0.2, s)), k + (sheer(h, s) - k) * up, beam(h, s) * Math.sin(a) ** lerp(0.72, 1.35, v)];
}
function skinNormal(h: Hull, s: number, g: number): P3 {
  const e = 0.012, s0 = Math.min(s, 0.985), g0 = Math.min(1 - e, Math.max(e * 2, g)), a = skin(h, s0 - e, g0), b = skin(h, s0 + e, g0), c = skin(h, s0, g0 - e), d = skin(h, s0, g0 + e);
  const n = norm(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [d[0] - c[0], d[1] - c[1], d[2] - c[2]]));
  return n[2] < 0 ? [-n[0], -n[1], -n[2]] : n;
}
/** Half breadth inside the planking at height y. */
function room(h: Hull, s: number, y: number): number {
  const k = keel(h, s), up = Math.min(1, Math.max(0, (y - k) / (sheer(h, s) - k))), v = smooth(0.35, 1, s), a = Math.acos((1 - up) ** (1 / lerp(1.35, 1, v)));
  return Math.max(0, beam(h, s) * Math.sin(a) ** lerp(0.72, 1.35, v) - 0.016);
}
const mir = (p: P3, z: number): P3 => [p[0], p[1], p[2] * z];
const off = (p: P3, n: P3, d: number): P3 => [p[0] + n[0] * d, p[1] + n[1] * d, p[2] + n[2] * d];

/** Planking outside and in, ribs, keel, stem, transom, gunwales. */
function shellOf(k: Kit, h: Hull, colour: (strake: number) => readonly [RGB, number], inside: RGB, inFinish: number, transomC: RGB, ribs: number): void {
  const M = k.level > 1 ? 18 : 11, N = h.strakes, S: number[] = [];
  for (let i = 0; i <= M; i++) S.push(1 - (1 - i / M) ** 1.25);
  const g = k.trim(PAINT), fan = (a: P3, b: P3, c: P3, d: P3, na: P3, nb: P3, nc: P3, nd: P3, col: RGB, u0: number, u1: number, v: number, flip: boolean): void => {
    if (flip) { g.triN(a, c, b, na, nc, nb, col, [u0, v, u1, v + 0.1, u1, v]); g.triN(a, d, c, na, nd, nc, col, [u0, v, u0, v + 0.1, u1, v + 0.1]); } else { g.triN(a, b, c, na, nb, nc, col, [u0, v, u1, v, u1, v + 0.1]); g.triN(a, c, d, na, nc, nd, col, [u0, v, u1, v + 0.1, u0, v + 0.1]); }
  };
  for (const z of [1, -1]) {
    for (let j = 0; j < N; j++) {
      const [c, f] = colour(j), col = shade(c, 0.95 + 0.1 * k.rnd()), g0 = j / N, g1 = (j + 1) / N, u = k.rnd() * 40, v = k.rnd() * 9;
      g.finish(f);
      for (let i = 0; i < M; i++) {
        const s0 = S[i], s1 = S[i + 1], lap = (s: number): number => h.lap * (1 - smooth(0.88, 1, s)), n0 = mir(skinNormal(h, s0, (g0 + g1) / 2), z), n1 = mir(skinNormal(h, s1, (g0 + g1) / 2), z);
        const a = off(mir(skin(h, s0, g0), z), n0, lap(s0)), b = off(mir(skin(h, s1, g0), z), n1, lap(s1)), cc = mir(skin(h, s1, g1), z), d = mir(skin(h, s0, g1), z);
        fan(a, b, cc, d, n0, n1, n1, n0, col, u + s0 * h.L, u + s1 * h.L, v, z > 0);
        if (h.lap > 0.006 && j) { const e: P3 = [0, -1, 0.2 * z]; fan(a, b, mir(skin(h, s1, g0), z), mir(skin(h, s0, g0), z), e, e, e, e, shade(col, 0.45), u, u + 0.2, v, z < 0); }
      }
    }
    // inside, dark towards the keel
    g.finish(inFinish);
    for (let j = 1; j < N; j++) for (let i = 0; i < M; i++) {
      const s0 = S[i], s1 = S[i + 1], g0 = j / N, g1 = (j + 1) / N, n0 = mir(skinNormal(h, s0, (g0 + g1) / 2), z), n1 = mir(skinNormal(h, s1, (g0 + g1) / 2), z), t = -0.014, m0: P3 = [-n0[0], -n0[1], -n0[2]], m1: P3 = [-n1[0], -n1[1], -n1[2]];
      fan(off(mir(skin(h, s0, g0), z), n0, t), off(mir(skin(h, s1, g0), z), n1, t), off(mir(skin(h, s1, g1), z), n1, t), off(mir(skin(h, s0, g1), z), n0, t), m0, m1, m1, m0, shade(inside, (0.42 + 0.5 * g1) * (0.92 + 0.16 * ((j * 37) % 7) / 7)), s0 * h.L, s1 * h.L, j * 0.4, z < 0);
    }
    for (let r = 1; r < ribs; r++) {
      const s = 0.04 + (0.84 * r) / ribs, q: P3[] = [];
      for (let j = 2; j <= 6; j++) { const gg = j / 6; q.push(off(mir(skin(h, s, gg), z), mir(skinNormal(h, s, gg), z), -0.022)); }
      for (let j = 0; j + 1 < q.length; j++) k.trim(inFinish, true).stick(q[j], q[j + 1], 0.024, 0.014, shade(inside, 0.62 + 0.09 * j), 0, [0, 0.2, z]);
    }
    // gunwale: a rail outside and one inside, over the plank edge
    for (let i = 0; i < M; i++) { const a = mir(skin(h, S[i], 1), z), b = mir(skin(h, S[i + 1], 1), z), lift = (p: P3, o: number): P3 => [p[0], p[1] - 0.002, p[2] + o * z]; k.trim(VARNISH).stick(lift(a, 0.008), lift(b, S[i + 1] > 0.99 ? 0 : 0.008), 0.056 * Math.min(1.4, h.L / 4.2), 0.034, C.timber, 0.006); }
  }
  // transom, stem and keel
  const e: P3[] = [], NT = 8, tn: P3 = norm([-1, -0.14, 0]);
  for (let j = -NT; j <= NT; j++) e.push(mir(skin(h, 0, Math.abs(j) / NT), j < 0 ? -1 : 1));
  const mid: P3 = [e[0][0], e[0][1] * 0.75, 0], w = k.trim(VARNISH);
  for (let j = 0; j + 1 < e.length; j++) { w.quad(mid, e[j], e[j + 1], mid, transomC, tn, [0, 0, 0, e[j][2], 0.3, e[j + 1][2], 0, 0]); const i = (p: P3): P3 => [p[0] + 0.03, p[1], p[2]]; w.quad(i(mid), i(e[j]), i(e[j + 1]), i(mid), shade(transomC, 0.7), [1, 0, 0], [0, 0, 0, e[j][2], 0.3, e[j + 1][2], 0, 0]); }
  w.quad(e[0], e[e.length - 1], mid, mid, transomC, tn); w.stick([e[0][0] + 0.012, e[0][1] + 0.004, -beam(h, 0) - 0.01], [e[0][0] + 0.012, e[0][1] + 0.004, beam(h, 0) + 0.01], 0.05, 0.03, C.timber);
  const b = k.trim(PAINT), kc = colour(0)[0];
  for (let j = 0; j < 7; j++) { const a = skin(h, 1, j / 7), c = skin(h, 1, (j + 1) / 7), o = 0.02; b.finish(j > 4 ? VARNISH : PAINT).stick([a[0] + o, a[1], 0], [c[0] + o, c[1] + (j === 6 ? 0.05 : 0), 0], 0.05, 0.075, j > 4 ? C.timber : kc, 0.01, [1, 0.3, 0]); }
  for (let j = 0; j < 8; j++) { const s0 = j / 8, s1 = (j + 1) / 8, p = skin(h, s0 * 0.97, 0), q = skin(h, s1 * 0.97, 0); b.finish(PAINT).stick([p[0], p[1] - 0.03 - 0.05 * (1 - s0), 0], [q[0], q[1] - 0.03 - 0.05 * (1 - s1), 0], 0.045, 0.09, kc, 0.006); }
}
/** Bottom boards from station a to b at height y, wide enough that no water ever shows inside. */
function sole(k: Kit, h: Hull, a: number, b: number, y: number, c: RGB): void {
  const g = k.trim(BARE), M = 9;
  for (let i = 0; i < M; i++) {
    const s0 = a + ((b - a) * i) / M, s1 = a + ((b - a) * (i + 1)) / M, x0 = -h.L / 2 + h.L * s0, x1 = -h.L / 2 + h.L * s1, w0 = room(h, s0, y), w1 = room(h, s1, y), n = 6;
    for (let j = 0; j < n; j++) { const f0 = (j / n) * 2 - 1, f1 = ((j + 1) / n) * 2 - 1, col = shade(c, 0.6 + 0.14 * ((j * 5) % 3) - 0.12 * Math.abs(f0 + f1) / 2); g.quad([x0, y, w0 * f1], [x1, y, w1 * f1], [x1, y, w1 * f0], [x0, y, w0 * f0], col, [0, 1, 0], [x0, f1 * 0.4 + j, x1, f1 * 0.4 + j, x1, f0 * 0.4 + j, x0, f0 * 0.4 + j]); }
  }
}
function thwart(k: Kit, h: Hull, s: number, y: number, w: number, c: RGB): void {
  const x = -h.L / 2 + h.L * s, b = room(h, s, y) + 0.004, g = k.trim(VARNISH);
  g.board(x - w * 0.255, y, 0, w * 0.48, 0.026, 2 * b, { color: c, grain: 'z' }); g.board(x + w * 0.255, y, 0, w * 0.48, 0.026, 2 * b, { color: shade(c, 0.93), grain: 'z' });
}
function oar(g: Sink, a: P3, b: P3, c: RGB, tip: RGB): void {
  const d = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), m: P3 = [b[0] - d[0] * 0.62, b[1] - d[1] * 0.62, b[2] - d[2] * 0.62];
  g.finish(VARNISH).log(a, m, 0.022, 7, c, 0.019).stick(m, b, 0.125, 0.016, tip, 0.005);
}

export interface BoatLook { hull: RGB; line: RGB; name?: SignName; oars?: boolean; mast?: boolean }
export function rowingBoat(k: Kit, o: BoatLook): void {
  const h = DINGHY, inside = C.pale, wood = C.timber;
  shellOf(k, h, (i) => (i === h.strakes - 1 ? [o.line, PAINT] : [i < 2 ? shade(o.hull, 0.72) : o.hull, PAINT]), inside, VARNISH, wood, k.level > 1 ? 11 : 7);
  sole(k, h, 0.01, 0.9, 0.2, inside);
  thwart(k, h, 0.36, 0.385, 0.24, wood); thwart(k, h, 0.61, 0.4, 0.22, wood);
  // stern sheets and a small bow seat
  thwart(k, h, 0.085, 0.38, 0.5, wood); thwart(k, h, 0.83, 0.47, 0.26, wood);
  const f = k.trim(METAL, true);
  for (const s of [0.45, 0.7]) for (const z of [1, -1]) { const p = skin(h, s, 1), x = p[0], q = p[2] * z; k.trim(VARNISH, true).box(x, p[1] + 0.025, q, 0.2, 0.026, 0.05, { color: wood, bevel: 0.006 }); f.finish(METAL).tube([[x - 0.045, p[1] + 0.12, q], [x - 0.04, p[1] + 0.06, q], [x, p[1] + 0.04, q], [x + 0.04, p[1] + 0.06, q], [x + 0.045, p[1] + 0.12, q]], 0.007, 5, C.brass); }
  if (o.oars !== false) { const g = k.trim(VARNISH, true); oar(g, [-1.35, 0.425, 0.24], [1.28, 0.5, 0.2], shade(C.pale, 1.05), o.line); oar(g, [-1.4, 0.425, -0.18], [1.25, 0.5, -0.24], C.pale, o.line); }
  // painter coiled in the bow, and a bailer
  k.trim(ROPE, true).frame3(1.33, 0.215, 0.02, (g) => { for (let i = 0; i < 4; i++) g.tube(Array.from({ length: 12 }, (_v, j): P3 => { const a = (j / 12) * TAU, r = 0.1 - i * 0.018; return [Math.cos(a) * r, i * 0.012, Math.sin(a) * r]; }), 0.011, 5, C.rope, true); });
  k.trim(METAL, true).lathe(-0.55, 0.2, -0.22, [[0.07, 0], [0.085, 0.13], [0.08, 0.13], [0.066, 0.01], [0, 0.01]], 10, C.galv);
  if (o.mast) {
    const g = k.trim(VARNISH), y1 = 5.0, m = C.pale;
    g.log([0.52, 0.2, 0], [0.5, y1, 0], 0.036, 8, m, 0.022); g.log([0.46, 1.02, 0], [-1.72, 1.12, 0.03], 0.026, 7, m); k.trim(PAINT).log([0.36, 1.1, 0], [-1.6, 1.2, 0.03], 0.075, 8, rgb('#8c3a2c'), 0.05);
    for (let i = 0; i < 6; i++) { const x = 0.2 - i * 0.32; k.trim(ROPE, true).cyl2([x, 1.02, -0.09 + 0.01 * i], [x, 1.2, 0.09 - 0.01 * i], 0.006, C.rope, 4); }
    for (const [x, z] of [[2.02, 0], [0.25, 0.66], [0.25, -0.66], [-1.95, 0]]) k.trim(METAL).cyl2([x, 0.6, z], [0.5, y1 - 0.12, 0], 0.0045, rgb('#7d8284'), 4);
  }
  if (o.name) for (const z of [1, -1] as const) { const p = skin(h, 0.84, 0.93); k.within(p[0], p[1] - 0.045, z * (p[2] + 0.02), z > 0 ? 0.42 : Math.PI - 0.42, () => sign(k, o.name!, 0, 0, 0, 0.32, { bare: true })); }
}

/** Seven-metre steam launch: white topsides, brass-bound funnel amidships, awning on turned posts. */
export function launch(k: Kit): void {
  const h = LAUNCH, red = rgb('#5e2b25'), white = rgb('#dfdccf'), wood = rgb('#74533a'), y = 0.55, X = (s: number): number => -h.L / 2 + h.L * s;
  shellOf(k, h, (i) => (i < 4 ? [red, PAINT] : i === 7 ? [wood, VARNISH] : [white, PAINT]), wood, VARNISH, wood, 9);
  sole(k, h, 0.01, 0.8, y, C.timber);
  // decks fore and aft, side decks and the coaming round the well
  const g = k.trim(VARNISH), top = (s: number): number => sheer(h, s) - 0.012, plate = (a: number, b: number, w: (s: number) => number): void => {
    const M = 7, n = 8;
    for (let i = 0; i < M; i++) for (let j = 0; j < n; j++) { const s0 = a + ((b - a) * i) / M, s1 = a + ((b - a) * (i + 1)) / M, f0 = (j / n) * 2 - 1, f1 = ((j + 1) / n) * 2 - 1, cr = (s: number, f: number): number => top(s) + 0.05 * (1 - f * f) * Math.min(1, beam(h, s)); const x = (s: number): number => X(s) - 0.07 * (1 - smooth(0, 0.2, s)); g.finish(VARNISH).quad([x(s0), cr(s0, f1), w(s0) * f1], [x(s1), cr(s1, f1), w(s1) * f1], [x(s1), cr(s1, f0), w(s1) * f0], [x(s0), cr(s0, f0), w(s0) * f0], shade(C.pale, 0.86 + 0.1 * (j % 2)), [0, 1, 0], [s0 * h.L, j + f1 * 0.2, s1 * h.L, j + f1 * 0.2, s1 * h.L, j + f0 * 0.2, s0 * h.L, j + f0 * 0.2]); }
  };
  plate(0.72, 0.995, (s) => beam(h, s)); plate(0, 0.1, (s) => beam(h, s));
  const M = 10;
  for (const z of [1, -1]) for (let i = 0; i < M; i++) {
    const s0 = 0.1 + (0.62 * i) / M, s1 = 0.1 + (0.62 * (i + 1)) / M, w = 0.2, b0 = beam(h, s0), b1 = beam(h, s1), y0 = top(s0), y1 = top(s1);
    g.quad([X(s0), y0, b0 * z], [X(s1), y1, b1 * z], [X(s1), y1 + 0.02, (b1 - w) * z], [X(s0), y0 + 0.02, (b0 - w) * z], shade(C.pale, 0.9), [0, 1, 0], [s0 * 8, 0, s1 * 8, 0, s1 * 8, 0.2, s0 * 8, 0.2]);
    g.stick([X(s0), y0 + 0.06, (b0 - w) * z], [X(s1), y1 + 0.06, (b1 - w) * z], 0.03, 0.2, wood, 0.008);
    // benches along both sides, with squabs
    if (s0 > 0.12 && s1 < 0.68) { const q0 = b0 - w - 0.02, q1 = b1 - w - 0.02, by = y + 0.36; g.quad([X(s0), by, q0 * z], [X(s1), by, q1 * z], [X(s1), by, (q1 - 0.38) * z], [X(s0), by, (q0 - 0.38) * z], wood, [0, 1, 0]); g.quad([X(s0), by, (q0 - 0.38) * z], [X(s1), by, (q1 - 0.38) * z], [X(s1), y, (q1 - 0.38) * z], [X(s0), y, (q0 - 0.38) * z], shade(wood, 0.7), [0, 0, -z]); k.trim(PAINT).stick([X(s0) + 0.02, by + 0.035, (q0 - 0.19) * z], [X(s1) - 0.02, by + 0.035, (q1 - 0.19) * z], 0.35, 0.07, rgb('#6b2a28'), 0.02); }
  }
  for (const s of [0.1, 0.72]) g.board(X(s), top(s) + 0.05, 0, 0.03, 0.2, 2 * (beam(h, s) - 0.2), { color: wood, grain: 'z' });
  // boiler casing, funnel, whistle
  const m = k.trim(METAL), xb = X(0.5), black = C.black, buff = rgb('#c59a5a');
  k.trim(VARNISH).box(xb, y + 0.33, 0, 0.95, 0.66, 0.56, { color: wood, bevel: 0.03 }); m.finish(METAL).box(xb, y + 0.68, 0, 1.0, 0.04, 0.6, { color: C.brass, bevel: 0.012 });
  k.trim(PAINT).lathe(xb + 0.16, y + 0.7, 0, [[0.15, 0], [0.15, 0.05], [0.115, 0.08], [0.112, 1.55]], 16, buff).lathe(xb + 0.16, y + 2.25, 0, [[0.116, 0], [0.116, 0.24], [0.13, 0.26], [0.13, 0.29], [0.09, 0.29], [0.09, 0.1]], 16, black);
  for (const q of [0.12, 1.5]) m.finish(METAL).lathe(xb + 0.16, y + 0.7 + q, 0, [[0.118, 0], [0.124, 0.015], [0.118, 0.03]], 16, C.brass);
  m.cyl2([xb - 0.2, y + 0.7, 0.08], [xb - 0.2, y + 1.12, 0.08], 0.018, C.brass).sphere(xb - 0.2, y + 1.15, 0.08, 0.03, 0.045, 0.03, 8, 6, C.brass); m.lathe(xb - 0.3, y + 0.7, -0.12, [[0.05, 0], [0.05, 0.03], [0.02, 0.04], [0, 0.04]], 10, C.brass);
  // wheel, awning, flag
  const xw = X(0.67); m.finish(METAL).cyl2([xw, y, 0.28], [xw, y + 0.62, 0.28], 0.025, C.brass);
  k.trim(VARNISH, true).frame3(xw - 0.05, y + 0.72, 0.28, (q) => { q.tube(Array.from({ length: 16 }, (_v, i): P3 => { const a = (i / 16) * TAU; return [0, Math.sin(a) * 0.2, Math.cos(a) * 0.2]; }), 0.013, 6, wood, true); for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; q.cyl2([0, 0, 0], [0, Math.sin(a) * 0.27, Math.cos(a) * 0.27], 0.009, wood, 5); } });
  const s0 = 0.13, s1 = 0.7, ay = y + 1.72, cream = rgb('#ddd3b8');
  for (const s of [s0 + 0.01, 0.32, s1 - 0.01]) for (const z of [1, -1]) k.trim(VARNISH).log([X(s), top(s), (beam(h, s) - 0.17) * z], [X(s), ay, (Math.min(beam(h, s), 0.9) - 0.12) * z], 0.02, 7, wood);
  const P = (s: number, f: number, d = 0): P3 => [X(s) , ay + 0.17 * (1 - f * f) - d, (Math.min(beam(h, s), 0.92) - 0.02) * f], K = 8, R = 5, cl = k.trim(PAINT);
  for (let i = 0; i < R; i++) for (let j = 0; j < K; j++) {
    const a = s0 + ((s1 - s0) * i) / R, b = s0 + ((s1 - s0) * (i + 1)) / R, f0 = (j / K) * 2 - 1, f1 = ((j + 1) / K) * 2 - 1;
    // the funnel comes up through a gap in the cloth
    const skip = i === 3 && (j === 3 || j === 4);
    if (skip) continue;
    cl.finish(PAINT).quad(P(a, f1), P(b, f1), P(b, f0), P(a, f0), cream, [0, 1, 0]); cl.quad(P(a, f0, 0.012), P(b, f0, 0.012), P(b, f1, 0.012), P(a, f1, 0.012), shade(cream, 0.55), [0, -1, 0]);
  }
  for (const z of [1, -1]) for (let i = 0; i < 20; i++) { const a = s0 + ((s1 - s0) * i) / 20, b = s0 + ((s1 - s0) * (i + 1)) / 20, p = P(a, z), q = P(b, z), c = i % 2 ? cream : rgb('#7a2f2b'), dn = (v: P3, d: number): P3 => [v[0], v[1] - d, v[2] * 1.004], mm: P3 = [(p[0] + q[0]) / 2, p[1] - 0.17, p[2]]; for (const n of [z, -z]) cl.quad(dn(p, 0.1), n === z ? mm : mm, dn(q, 0.1), dn(q, 0.1), c, [0, 0, n]); for (const n of [1, -1]) cl.quad(dn(p, 0.1), dn(q, 0.1), q, p, c, [0, 0, n * z]); }
  const xf = X(0.01); k.trim(VARNISH).log([xf, top(0), 0], [xf - 0.32, top(0) + 1.15, 0], 0.014, 6, C.pale);
  for (let i = 0; i < 5; i++) { const fl = (t: number): P3 => [xf - 0.3 - t * 0.62, top(0) + 1.06 - t * 0.24, Math.sin(t * 7) * 0.05 * (0.4 + t)], a = fl(i / 5), b = fl((i + 1) / 5), c = rgb('#22365a'); for (const n of [1, -1]) cl.finish(PAINT).quad([a[0], a[1] - 0.36, a[2]], [b[0], b[1] - 0.36, b[2]], b, a, c, [0, 0, n]); }
  // fenders over the side, cleats, a lamp at the stem head
  for (const s of [0.26, 0.5, 0.66]) for (const z of [1, -1]) { const w = beam(h, s) + 0.07, t = top(s); k.trim(ROPE, true).sphere(X(s), t - 0.28, w * z, 0.065, 0.16, 0.065, 9, 7, C.rope).cyl2([X(s), t - 0.14, w * z], [X(s), t + 0.03, (w - 0.09) * z], 0.008, C.rope, 5); }
  for (const s of [0.05, 0.9]) m.finish(METAL).box(X(s), top(s) + 0.09, 0, 0.2, 0.02, 0.025, { color: C.brass, bevel: 0.006 }).box(X(s), top(s) + 0.06, 0, 0.06, 0.05, 0.025, { color: C.brass });
  m.lathe(X(0.96), top(0.96) + 0.02, 0, [[0.05, 0], [0.05, 0.02], [0.035, 0.03], [0.035, 0.14], [0.055, 0.15], [0.02, 0.2], [0, 0.21]], 10, C.brass);
}

/** Moored sailing yacht seen from the shore, sails up: a hull and two sails that belly out to leeward. */
export function yacht(k: Kit, hull: RGB): void {
  const h: Hull = { ...LAUNCH, L: 8.4, hb: 1.15, mid: 1.0, transom: 0.5 }, white = rgb('#e8e5da'), g = k.trim(PAINT);
  shellOf(k, h, (i) => (i < 4 ? [rgb('#4b2a26'), PAINT] : [hull, PAINT]), C.timber, VARNISH, C.timber, 0);
  for (let i = 0; i < 9; i++) { const s0 = i / 9, s1 = (i + 1) / 9, x = (s: number): number => -h.L / 2 + h.L * s; for (const z of [1, -1]) k.trim(VARNISH).quad([x(s0), sheer(h, s0), beam(h, s0) * z], [x(s1), sheer(h, s1), beam(h, s1) * z], [x(s1), sheer(h, s1) + 0.05, 0], [x(s0), sheer(h, s0) + 0.05, 0], C.pale, [0, 1, 0]); }
  g.box(-0.3, 1.22, 0, 2.6, 0.4, 1.15, { color: white, bevel: 0.06 }); k.trim(VARNISH).log([0.9, 1, 0], [0.85, 9.4, 0], 0.06, 7, C.pale, 0.035).log([0.8, 1.75, 0], [-3.3, 1.85, 0.7], 0.045, 6, C.pale);
  const sail = (a: P3, b: P3, c: P3, belly: number): void => {
    const n = 7, p = (u: number, v: number): P3 => { const w = 1 - v; return [a[0] * w * (1 - u) + b[0] * w * u + c[0] * v, a[1] * w * (1 - u) + b[1] * w * u + c[1] * v, a[2] * w * (1 - u) + b[2] * w * u + c[2] * v + belly * Math.sin(Math.PI * Math.min(1, u * 1.0)) * w * Math.sin(Math.PI * Math.min(1, v + 0.25))]; };
    for (let j = 0; j < n; j++) for (let i = 0; i < 5; i++) { const q = [p(i / 5, j / n), p((i + 1) / 5, j / n), p((i + 1) / 5, (j + 1) / n), p(i / 5, (j + 1) / n)] as const, m = cross([q[1][0] - q[0][0], q[1][1] - q[0][1], q[1][2] - q[0][2]], [q[3][0] - q[0][0], q[3][1] - q[0][1], q[3][2] - q[0][2]]), u: P3 = norm(m); g.finish(PAINT).quad(q[0], q[1], q[2], q[3], white, u); g.quad(q[3], q[2], q[1], q[0], shade(white, 0.9), [-u[0], -u[1], -u[2]]); }
  };
  sail([0.78, 1.95, 0], [-3.2, 2.0, 0.68], [0.8, 9.1, 0], 0.55); sail([4.0, 1.35, 0], [0.95, 1.5, 0.75], [0.88, 8.2, 0], 0.5);
}

/** Mallard, 45 cm of it. */
export function duck(k: Kit, drake: boolean): void {
  const g = k.trim(PAINT), body = drake ? rgb('#a8a59c') : rgb('#7b6247'), dark = drake ? rgb('#3c2c25') : rgb('#5b4632'), head = drake ? rgb('#17402f') : rgb('#6a543c'), n = k.level > 1 ? 10 : 7;
  g.frame3(0, 0.05, 0, (s) => { s.sphere(-0.02, 0, 0, 0.2, 0.085, 0.105, n, 6, body); s.sphere(0.1, 0.012, 0, 0.1, 0.078, 0.088, n, 6, dark); s.sphere(-0.03, 0.03, 0, 0.17, 0.066, 0.1, n, 5, shade(body, 0.8)); }, 0, 0, 0.06);
  g.tube([[0.13, 0.08, 0], [0.165, 0.14, 0], [0.175, 0.2, 0]], (t) => 0.042 - 0.012 * t, 8, head); if (drake) g.lathe(0.158, 0.118, 0, [[0.038, 0], [0.04, 0.01], [0.038, 0.018]], 8, rgb('#e6e3da'));
  g.sphere(0.19, 0.215, 0, 0.05, 0.04, 0.036, 9, 6, head); g.stick([0.225, 0.205, 0], [0.295, 0.192, 0], 0.036, 0.014, rgb('#b79a35'), 0.004);
  g.stick([-0.17, 0.075, 0], [-0.275, 0.115, 0], 0.07, 0.02, drake ? rgb('#d8d5cb') : body, 0.004); if (drake) g.tube([[-0.2, 0.1, 0], [-0.235, 0.135, 0], [-0.21, 0.155, 0]], 0.008, 5, rgb('#1b1b1b'));
}
/** Mooring buoy. */
export function buoy(k: Kit, c: RGB): void {
  k.trim(PAINT).sphere(0, 0.06, 0, 0.24, 0.24, 0.24, 14, 9, c); k.trim(METAL).tube(Array.from({ length: 10 }, (_v, i): P3 => { const a = (i / 10) * TAU; return [Math.cos(a) * 0.06, 0.35 + Math.sin(a) * 0.06, 0]; }), 0.012, 5, C.galv, true);
}
