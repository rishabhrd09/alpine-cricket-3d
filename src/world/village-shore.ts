// The public side of the village: lanes, the promenade with its lamps and seats, the arched footbridge over the burn,
// the plank bridge at its mouth, the signpost and the honesty box.
import { TAU } from '../core/math.ts';
import { rgb, shade } from './geo.ts';
import type { P3, RGB } from './geo.ts';
import { SITE, facing } from './site-plan.ts';
import { landHeight } from './terrain-height.ts';
import { BARE, METAL, PAINT } from './village-kit.ts';
import type { Kit } from './village-kit.ts';
import { C, railing, sign } from './village-house.ts';
import type { SignName } from './village-atlas.ts';
import { bed, tuft } from './village-plants.ts';
import { LANE_PATHS, PLANK_BRIDGE, PROMENADE, PROMENADE_HALF, TRACK, beside, gravel, paving } from './village-paths.ts';
import type { Step } from './village-paths.ts';
import { BUNTING } from './village-cafe.ts';
import { barrel, bench, crate, festoon, lampPost } from './village-props.ts';
import { gable } from './village-roof.ts';
import { burnRocks } from './village-stream.ts';

const OLD = rgb('#9c8f78'), DARK = rgb('#6a5b48');
/** The neighbourhood a place on the shore belongs to. */
export const zoneOf = (k: Kit, x: number): void => { k.zone(x < 6 ? 'quay' : x < 63 ? 'cafe' : x < 134 ? 'shore' : 'hill'); };
/** Yaw that turns a local +z front towards the plan direction (dx, dz). */
const fronting = (dx: number, dz: number): number => Math.atan2(dx, dz);

/** Edging stones along one side of a path, set a little proud. */
function kerb(k: Kit, path: readonly Step[], v: number, lift: number): void {
  let i = 0;
  while (i + 1 < path.length) {
    const p = path[i], q = path[i + 1], L = Math.hypot(q.x - p.x, q.z - p.z);
    zoneOf(k, p.x);
    // one or two stones to the metre, never the same length
    let f = 0;
    const cut = 0.38 + 0.24 * k.rnd();
    for (const e of [cut, 1]) {
      const m = (f + e) / 2, l = L * (e - f), at: Step = { x: p.x + (q.x - p.x) * m, z: p.z + (q.z - p.z) * m, tx: p.tx, tz: p.tz, s: 0 }, c = beside(at, v, lift + 0.01 * k.rnd());
      k.dressed(true).box(c[0], c[1] - 0.09, c[2], l - 0.012, 0.22, 0.2 + 0.02 * k.rnd(), { yaw: Math.atan2(-(q.z - p.z), q.x - p.x), color: shade(C.quoin, 0.78 + 0.34 * k.rnd()), bevel: 0.016, skip: ['ny'] });
      f = e;
    }
    // what remains of it from across the bay
    const a = beside(p, v, lift - 0.012), b = beside(q, v, lift - 0.012), n: P3 = [-p.tz * Math.sign(v), 0, p.tx * Math.sign(v)], w = 0.088;
    const o = (r: P3, s: number, y: number): P3 => [r[0] + n[0] * s, r[1] + y, r[2] + n[2] * s], g = k.dressed();
    g.quad(o(a, -w, 0), o(b, -w, 0), o(b, w, 0), o(a, w, 0), C.quoin, [0, 1, 0]); g.quad(o(a, w, -0.2), o(b, w, -0.2), o(b, w, 0), o(a, w, 0), shade(C.quoin, 0.85), n);
    i++;
  }
}

/** Distance along the promenade kept free of furniture: the jetty, the boathouse walk, the cafe steps. */
const DOORS = [[-31, 83], [-51, 76], [30, 87]] as const;
const busy = (p: Step, r: number): boolean => DOORS.some(([x, z]) => Math.hypot(p.x - x, p.z - z) < r);

export function promenade(k: Kit): void {
  const lift = 0.075, H = PROMENADE_HALF;
  paving(k, PROMENADE, H, lift);
  for (const e of [-1, 1]) kerb(k, PROMENADE, e * (H + 0.1), lift + 0.035);
  const L = PROMENADE[PROMENADE.length - 1].s;
  const posts: P3[] = [];
  let n = 0;
  for (let s = 7; s < L - 6; s += 8.2, n++) {
    let i = PROMENADE.findIndex((p) => p.s >= s);
    if (i < 0) break;
    // a lamp or a seat steps aside for a way through
    while (i + 1 < PROMENADE.length && busy(PROMENADE[i], n % 2 ? 2.9 : 2.2)) i++;
    const p = PROMENADE[i], lake = [p.tz, -p.tx] as const;
    zoneOf(k, p.x);
    if (n % 2 === 0) { const a = beside(p, -(H + 0.42), 0.02); k.within(a[0], a[1], a[2], fronting(lake[0], lake[1]), () => lampPost(k)); if (p.x > 6 && p.x < 58) posts.push([a[0], a[1] + 2.72, a[2]]); } else {
      const a = beside(p, -(H - 0.42), lift);
      k.within(a[0], a[1], a[2], fronting(lake[0], lake[1]), () => bench(k));
      if (n % 4 === 1) for (const e of [-1, 1]) { const b = beside({ ...p, x: p.x + p.tx * e * 1.35, z: p.z + p.tz * e * 1.35 }, -(H + 0.5), 0); tuft(k, e > 0 ? 'lavender' : 'tussock', b[0], b[1], b[2], 0.7, 0.62, 4); }
    }
  }
  // flags from lamp to lamp past the cafe
  for (let i = 0; i + 1 < posts.length; i++) { zoneOf(k, posts[i][0]); festoon(k, posts[i], posts[i + 1], 0.5, 'flags', BUNTING); }
  // grass grows up against the stones
  for (let i = 1; i + 1 < PROMENADE.length; i++) for (const e of [-1, 1]) for (let j = 0; j < (k.level > 1 ? 3 : 1); j++) {
    const p = PROMENADE[i], q = { ...p, x: p.x + p.tx * k.rnd(), z: p.z + p.tz * k.rnd() }, a = beside(q, e * (H + 0.25 + 0.16 * k.rnd()), 0);
    if (busy(p, 1.7)) continue;
    zoneOf(k, p.x);
    tuft(k, k.rnd() > 0.93 ? 'daisy' : 'grass2', a[0], a[1], a[2], 0.3, 0.13 + 0.15 * k.rnd(), 2, [0.74, 0.78, 0.62]);
  }
  // drifts of tussock and lupin above the shingle
  for (let i = 4; i + 1 < PROMENADE.length; i++) {
    const p = PROMENADE[i], drift = Math.sin(p.s * 0.21) + 0.6 * Math.sin(p.s * 0.083 + 2);
    if (drift < 0.35 || busy(p, 3.4)) continue;
    zoneOf(k, p.x);
    for (let j = 0; j < 3; j++) { const a = beside(p, -(H + 1.0 + 1.5 * k.rnd()), 0), t = k.rnd(); tuft(k, drift > 1 && t > 0.35 ? (['lupin', 'lupinPink', 'lupinBlue'] as const)[Math.floor(k.rnd() * 3)] : t > 0.8 ? 'flax' : 'tussock', a[0], a[1], a[2], 0.6 + 0.3 * k.rnd(), 0.5 + 0.35 * k.rnd(), 3); }
  }
}

export function lanes(k: Kit): void {
  k.zone('shore');
  gravel(k, LANE_PATHS[0], 1.5, { open: [false, true] }); gravel(k, LANE_PATHS[1], 1.5, { open: [true, false] });
  gravel(k, LANE_PATHS[2], 1.45, { open: [true, true], lift: 0.04 }); gravel(k, TRACK, 1.15, { open: [true, true], lift: 0.045 });
  for (const [path, h] of [[LANE_PATHS[0], 1.45], [LANE_PATHS[1], 1.45], [LANE_PATHS[2], 1.4], [TRACK, 1.1]] as [Step[], number][]) for (let i = 1; i + 1 < path.length; i++) for (const e of [-1, 1]) for (let j = 0; j < (k.level > 1 ? 3 : 1); j++) {
    const p = path[i], a = beside({ ...p, x: p.x + p.tx * k.rnd() * 1.2, z: p.z + p.tz * k.rnd() * 1.2 }, e * (h + 0.02 + 0.4 * k.rnd()), 0);
    zoneOf(k, a[0]);
    tuft(k, k.rnd() > 0.95 ? 'daisy' : 'grass2', a[0], a[1], a[2], 0.34, 0.12 + 0.18 * k.rnd(), 2, [0.72, 0.76, 0.58]);
  }
}

/** The arch, in the frame of SITE.footbridge: u along it, v across. */
const SPAN = 9, WIDE = 1.12;
export const archY = (u: number): number => -0.02 + (1.24 * (u + SPAN)) / (2 * SPAN) + 0.82 * (1 - (u / SPAN) ** 2);
export function footbridge(k: Kit): void {
  const s = SITE.footbridge, t = k.trim(BARE);
  k.zone('hill');
  k.frame(s.x, 0, s.z, s.yaw);
  const mark = k.mark(), n = Math.round((2 * SPAN) / 0.158), slope = (u: number): number => (archY(u + 0.05) - archY(u - 0.05)) / 0.1, g = (): RGB => shade(OLD, 0.8 + 0.36 * k.rnd());
  k.trim(BARE);
  for (let i = 0; i < n; i++) { const u = -SPAN + (2 * SPAN * (i + 0.5)) / n; t.finish(BARE).board(u, archY(u) - 0.024, (k.rnd() - 0.5) * 0.02, (2 * SPAN) / n - 0.01, 0.046, 2 * WIDE + 0.1, { color: g(), grain: 'z', roll: Math.atan(slope(u)), bevel: 0.007 }); }
  const M = 16, chain = (y: (u: number) => number, v: number, a: number, b: number, w: number, h: number, c: RGB, near = false): void => { const q = k.trim(BARE, near); for (let i = 0; i < M; i++) { const u0 = a + ((b - a) * i) / M, u1 = a + ((b - a) * (i + 1)) / M; q.stick([u0, y(u0), v], [u1, y(u1), v], w, h, shade(c, 0.94 + 0.12 * k.rnd()), 0.012); } };
  // laminated beams under the boards, and the arch they stand on, springing from the abutments
  const foot = 7.3, low = (u: number): number => archY(u) - 0.5 - 1.25 * Math.abs(u / foot) ** 2.1;
  for (const v of [-0.95, 0.95]) {
    chain((u) => archY(u) - 0.18, v, -SPAN + 0.1, SPAN - 0.1, 0.13, 0.26, DARK); chain(low, v, -foot, foot, 0.16, 0.26, DARK);
    for (let u = -6; u <= 6.01; u += 1.5) { t.finish(BARE).stick([u, low(u), v], [u, archY(u) - 0.2, v], 0.1, 0.1, DARK); if (Math.abs(u) > 0.1) { const w = u - Math.sign(u) * 1.5; t.stick([u, low(u) + 0.06, v], [w, archY(w) - 0.3, v], 0.07, 0.09, shade(DARK, 0.95)); } }
  }
  for (let u = -6.75; u <= 6.8; u += 1.5) t.finish(BARE).stick([u, archY(u) - 0.37, -1.02], [u, archY(u) - 0.37, 1.02], 0.12, 0.14, DARK);
  // rails that follow the curve
  for (const e of [-1, 1]) {
    const v = e * (WIDE - 0.02);
    chain((u) => archY(u) + 1.02, v, -SPAN + 0.25, SPAN - 0.25, 0.11, 0.055, OLD); chain((u) => archY(u) + 0.96, v, -SPAN + 0.25, SPAN - 0.25, 0.045, 0.09, DARK); chain((u) => archY(u) + 0.14, v, -SPAN + 0.25, SPAN - 0.25, 0.06, 0.07, DARK);
    const m = 12, U = (i: number): number => -SPAN + 0.3 + ((2 * SPAN - 0.6) * i) / m;
    for (let i = 0; i <= m; i++) {
      const u = U(i), end = i === 0 || i === m;
      t.finish(BARE).stick([u, archY(u) - 0.3, v], [u, archY(u) + (end ? 1.2 : 0.99), v], end ? 0.15 : 0.095, end ? 0.15 : 0.095, end ? OLD : DARK, 0.012, [0, 0, 1]);
      if (end) k.trim(BARE, true).lathe(u, archY(u) + 1.2, v, [[0.12, 0], [0.12, 0.03], [0.06, 0.07], [0.085, 0.14], [0.05, 0.21], [0, 0.23]], 10, OLD);
      if (i < m) { const w = U(i + 1), q = k.trim(BARE, true); q.stick([u, archY(u) + 0.17, v], [w, archY(w) + 0.92, v], 0.035, 0.055, OLD); q.stick([u, archY(u) + 0.92, v], [w, archY(w) + 0.17, v], 0.034, 0.055, OLD); k.within((u + w) / 2, 0, v, 0, () => k.block(0, 0, (w - u) / 2, 0.07, archY(u) - 0.5, archY(u) + 1.4)); }
    }
  }
  for (let i = 0; i < 10; i++) { const a = -SPAN + i * 1.8, b = a + 1.8, m = (a + b) / 2; k.floor(m, 0, 0.9, WIDE, archY(a), archY(b)); for (const e of [-1, 1]) k.block(m, e * (WIDE - 0.05), 0.9, 0.06, archY(m) - 0.4, archY(m) + 1); }
  // stone abutments with a slab to step on
  const c0 = Math.cos(s.yaw), s0 = Math.sin(s.yaw), ground = (u: number, v: number): number => landHeight(s.x + u * c0 + v * s0, s.z - u * s0 + v * c0);
  for (const e of [-1, 1]) {
    const u = e * 8.15, top = archY(e * 8.1) - 0.3, a = k.on('stone').finish(0), lo = Math.min(ground(e * 6.6, 0), ground(e * 7.3, 1.5), ground(e * 7.3, -1.5)) - 0.5;
    a.box(u, (top + lo) / 2, 0, 1.75, top - lo, 2 * WIDE + 0.5, { color: C.schist, skip: ['ny'] });
    for (let i = 0; i < 4; i++) k.dressed().box(u, top + 0.03, (i - 1.5) * 0.68, 1.85, 0.1, 0.67, { color: shade(C.quoin, 0.88 + 0.22 * k.rnd()), bevel: 0.014 });
    k.dressed().box(e * (SPAN + 0.22), archY(e * SPAN) - 0.09, 0, 0.62, 0.17, 2 * WIDE + 0.2, { color: C.quoin, bevel: 0.018 });
    k.within(e * (SPAN - 0.1), ground(e * (SPAN - 0.1), -1.75), -1.75, 0, () => lampPost(k, 3.1, 6));
  }
  k.occlude(mark, (_x, y, _z, _a, ny) => (ny < -0.5 ? 0.55 : y < -0.4 ? 0.8 : 1));
  k.place(0, archY(0) + 1, 0, 3, 'The footbridge', 'One laminated arch, raised in 1908 by the men who made the jetty. It rings a little under spikes.');
  k.pop();
}

/** Two planks more than a ford: the shore path over the mouth of the burn. */
export function plankBridge(k: Kit): void {
  const [a, b] = PLANK_BRIDGE, L = Math.hypot(b[0] - a[0], b[1] - a[1]) + 0.8, y = Math.max(landHeight(a[0], a[1]), landHeight(b[0], b[1])) + 0.13;
  k.zone('shore');
  k.frame((a[0] + b[0]) / 2, y, (a[1] + b[1]) / 2, facing(b[0] - a[0], b[1] - a[1]));
  const n = Math.round(L / 0.17), t = k.trim(BARE), h = 0.95;
  for (let i = 0; i < n; i++) { const u = -L / 2 + (L * (i + 0.5)) / n; t.finish(BARE).plank([u, -0.025, -h - 0.03 + 0.03 * k.rnd()], [u, -0.025, h + 0.03 * k.rnd()], L / n - 0.011, 0.05, shade(OLD, 0.78 + 0.4 * k.rnd())); }
  for (const v of [-0.7, 0.7]) t.stick([-L / 2, -0.2, v], [L / 2, -0.2, v], 0.2, 0.3, DARK);
  for (const u of [-1.7, 1.7]) { t.stick([u, -0.42, -1.05], [u, -0.42, 1.05], 0.18, 0.18, DARK); for (const v of [-0.85, 0.85]) t.log([u, -2.6, v], [u, -0.3, v], 0.11, 8, DARK); }
  for (const v of [-h + 0.02, h - 0.02]) railing(k, [-L / 2 + 0.1, 0, v], [L / 2 - 0.1, 0, v], OLD, { h: 0.95, style: 'cross', finish: BARE, posts: 1.9 });
  k.floor(0, 0, L / 2 + 0.3, h, 0);
  for (const e of [-1, 1]) k.dressed().box(e * (L / 2 + 0.15), -0.12, 0, 0.5, 0.2, 2 * h + 0.3, { color: C.quoin, bevel: 0.016 });
  k.pop();
  burnRocks(k, 118, 134);
}

const SIGNPOST = { x: 88.2, z: 66.9 };
export function signpost(k: Kit): void {
  const { x, z } = SIGNPOST, y = landHeight(x, z);
  k.zone('shore');
  k.frame(x, y, z);
  k.trim(PAINT).stick([0, -0.3, 0], [0, 3.0, 0], 0.13, 0.13, C.white, 0.02); k.trim(PAINT).lathe(0, 3.0, 0, [[0.09, 0], [0.09, 0.04], [0.04, 0.08], [0.07, 0.15], [0.05, 0.22], [0, 0.25]], 12, C.navy); k.trim(PAINT).box(0, 0.2, 0, 0.2, 0.5, 0.2, { color: C.navy, bevel: 0.02 });
  const way = (name: SignName, tx: number, tz: number, h: number): void => {
    k.frame(0, h, 0, facing(tx - x, tz - z));
    const w = 0.98, H = w * (48 / 256) + 0.02, g = k.trim(PAINT, true);
    sign(k, name, 0.1 + w / 2, 0, -0.012, w, { frame: C.white, both: true });
    // the point of the finger
    for (const s of [1, -1]) g.finish(PAINT).tri(...((s > 0 ? [[0.11 + w, -H / 2, 0.016], [0.26 + w, 0, 0.016], [0.11 + w, H / 2, 0.016]] : [[0.11 + w, -H / 2, -0.012], [0.11 + w, H / 2, -0.012], [0.26 + w, 0, -0.012]]) as [P3, P3, P3]), C.white);
    g.stick([0.11 + w, -H / 2, 0.002], [0.26 + w, 0, 0.002], 0.028, 0.012, C.white, 0); g.stick([0.11 + w, H / 2, 0.002], [0.26 + w, 0, 0.002], 0.028, 0.012, C.white, 0);
    k.trim(METAL, true).box(0.14, 0, 0.02, 0.2, 0.05, 0.012, { color: C.black });
    k.pop();
  };
  way('oval', 41.6, 45.3, 2.74); way('cafeWay', 30, 79, 2.5); way('jettyWay', -30, 92, 2.26); way('bridgeWay', 146, 74, 2.62); way('bakeryWay', 204, 121, 2.38);
  k.block(0, 0, 0.12, 0.12, -0.3, 3);
  k.pop();
  for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU, q = 0.42 + 0.2 * k.rnd(); tuft(k, i % 3 ? 'daisy' : 'lavender', x + Math.cos(a) * q, landHeight(x, z), z + Math.sin(a) * q, 0.42, 0.42, 3); }
  k.place(x, y + 1.4, z, 2, 'The signpost', 'All distances are for someone carrying a cricket bag.');
}

/** Roadside stall: take what you like, pay what it says. */
export function honestyBox(k: Kit): void {
  const x = 98.6, z = 72.3, y = landHeight(x, z);
  k.zone('shore');
  k.frame(x, y, z, fronting(0.55, -0.83));
  const g = k.trim(PAINT), n = k.trim(BARE, true), green = C.green;
  for (const [a, b] of [[-0.8, 0.32], [0.8, 0.32], [-0.8, -0.32], [0.8, -0.32]]) g.board(a, b > 0 ? 0.95 : 1.02, b, 0.08, b > 0 ? 1.9 : 2.04, 0.08, { color: green });
  for (const [h, d] of [[0.5, 0.62], [0.98, 0.66]]) for (let i = 0; i < 4; i++) n.board(0, h, -d / 2 + 0.08 + (i * (d - 0.16)) / 3, 1.62, 0.028, 0.15, { color: shade(C.pale, 0.85 + 0.25 * k.rnd()) });
  for (let i = 0; i < 8; i++) g.board(0, 0.12 + i * 0.235, -0.34, 1.62, 0.225, 0.02, { color: shade(green, 0.94 + 0.12 * k.rnd()) });
  gable(k, { len: 1.6, run: 0.36, y: 1.86, rise: 0.75, eave: 0.16, rake: 0.14, mat: 'slate', color: C.shingle, trim: green, deep: 0.07, gutter: null, rafters: false });
  sign(k, 'honesty', 0.42, 1.44, -0.32, 0.56, { frame: C.white });
  k.within(-0.5, 1.0, 0, 0.1, () => crate(k, 0.44, 0.14, 0.34)); k.within(0.1, 1.0, 0.02, -0.06, () => crate(k, 0.44, 0.14, 0.34)); k.within(-0.35, 0.52, 0, 0, () => crate(k, 0.5, 0.22, 0.38));
  const p = k.trim(PAINT, true);
  for (let i = 0; i < 12; i++) p.sphere(-0.64 + (i % 4) * 0.095, 1.07, -0.1 + Math.floor(i / 4) * 0.1, 0.03, 0.037, 0.03, 7, 5, shade(rgb('#c9a27e'), 0.85 + 0.3 * k.rnd()));
  for (let i = 0; i < 6; i++) { const jx = -0.03 + (i % 3) * 0.12, jz = -0.05 + Math.floor(i / 3) * 0.13; p.lathe(jx, 1.03, jz, [[0.036, 0], [0.04, 0.01], [0.04, 0.085], [0.034, 0.1], [0, 0.1]], 9, rgb('#8c2c1c')); p.lathe(jx, 1.13, jz, [[0.037, 0], [0.037, 0.018], [0, 0.02]], 9, C.white); }
  for (let i = 0; i < 4; i++) p.sphere(-0.5 + i * 0.13, 0.66, 0.02 + (i % 2) * 0.08, 0.1, 0.075, 0.1, 10, 6, shade(rgb('#c4762c'), 0.85 + 0.25 * k.rnd()));
  k.trim(METAL, true).box(0.62, 1.08, 0.16, 0.2, 0.18, 0.14, { color: C.crimson, bevel: 0.01 }).box(0.62, 1.174, 0.16, 0.09, 0.006, 0.014, { color: C.black });
  k.within(1.18, 0, 0.02, 0, () => barrel(k, OLD));
  k.block(0, 0, 0.86, 0.4, 0, 2);
  k.place(0, 1, 0.8, 1.9, 'The honesty box', 'Eggs, rhubarb and quince jelly. In forty years the tin has come up short once, and over by more than that.');
  k.pop();
  bed(k, 'cottage', x - 1.9, z + 0.6, x + 0.9, z + 2.3, 0.7, landHeight, 0.8);
}
