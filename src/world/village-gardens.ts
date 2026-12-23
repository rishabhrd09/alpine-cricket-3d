// The ground each house keeps: fence or wall, path to the door, flower beds, and what its people leave outside. Laid
// out in the frame of the plot (u out of the front door, v to the left of someone facing it) but standing on the land.
import { rgb, shade } from './geo.ts';
import type { P3, RGB } from './geo.ts';
import { COTTAGES } from './site-plan.ts';
import type { CottagePlot } from './site-plan.ts';
import { landHeight } from './terrain-height.ts';
import { BARE, PAINT, ROPE } from './village-kit.ts';
import type { Kit } from './village-kit.ts';
import { C } from './village-house.ts';
import type { Plant } from './village-atlas.ts';
import { plantUv } from './village-atlas.ts';
import { rowingBoat } from './village-boats.ts';
import { PROMENADE, PROMENADE_HALF, TRACK, nearest, paving, smoothPath } from './village-paths.ts';
import type { Step } from './village-paths.ts';
import { bed, climber, hedge, pot, shrub, tree, tuft } from './village-plants.ts';
import type { Bed } from './village-plants.ts';
import { barrel, bench, bicycle, crate, firewood, letterbox, pickets, pillarBox, setting, stoneWall } from './village-props.ts';

const FRONT = Math.PI / 2, ROSE_LEAF: RGB = [0.95, 0.93, 0.88];

/** Drawing board of one plot. */
class Garden {
  readonly k: Kit;
  readonly p: CottagePlot;
  readonly half: number;
  private readonly c: number;
  private readonly s: number;
  constructor(k: Kit, p: CottagePlot) { this.k = k; this.p = p; this.half = p.w / 2; this.c = Math.cos(p.yaw); this.s = Math.sin(p.yaw); }
  at(u: number, v: number): [number, number] { return [this.p.x + u * this.c + v * this.s, this.p.z - u * this.s + v * this.c]; }
  /** Stands something on the ground there; `turn` 0 leaves its +z towards v, FRONT turns it out of the front. */
  put(u: number, v: number, turn: number, fn: () => void, lift = 0): void { const [x, z] = this.at(u, v); this.k.within(x, landHeight(x, z) + lift, z, this.p.yaw + turn, fn); }
  /** Low plants on the side of +u when v falls from start to end. */
  bed(kind: Bed, u0: number, v0: number, u1: number, v1: number, w: number, dense = 1): void { const a = this.at(u0, v0), b = this.at(u1, v1); bed(this.k, kind, a[0], a[1], b[0], b[1], w, landHeight, dense); }
  pickets(u0: number, v0: number, u1: number, v1: number, c: RGB = C.white, h = 0.95): void { const a = this.at(u0, v0), b = this.at(u1, v1); pickets(this.k, a[0], a[1], b[0], b[1], c, landHeight, h); }
  hedge(u0: number, v0: number, u1: number, v1: number, h: number, w = 0.55, plant: Plant = 'box'): void { const a = this.at(u0, v0), b = this.at(u1, v1); hedge(this.k, a[0], a[1], b[0], b[1], h, w, landHeight, plant); }
  wall(u0: number, v0: number, u1: number, v1: number, h: number): void { const a = this.at(u0, v0), b = this.at(u1, v1); stoneWall(this.k, a[0], a[1], b[0], b[1], h, landHeight); }
  path(pts: readonly (readonly [number, number])[], half = 0.58): void { paving(this.k, smoothPath(pts.map(([u, v]) => this.at(u, v)), 0.7), half, 0.05, shade(C.schist, 0.95)); }
  tuft(plant: Plant, u: number, v: number, w: number, h: number, n = 3): void { const [x, z] = this.at(u, v); tuft(this.k, plant, x, landHeight(x, z), z, w, h, n); }
  bush(plant: Plant, u: number, v: number, r: number, h: number, size = 0.45, tint?: RGB): void { const [x, z] = this.at(u, v); shrub(this.k, plant, x, landHeight(x, z) + h * 0.45, z, r, h * 0.55, Math.round(16 + 60 * r * h), size, tint); }
  tree(plant: Plant, u: number, v: number, h: number, r: number): void { const [x, z] = this.at(u, v); tree(this.k, plant, x, landHeight(x, z), z, h, r); }
  /** How far out the garden goes at v before it meets a path. */
  reach(path: readonly Step[], half: number, v: number): number { let u = this.p.d / 2; while (u < 26) { const [x, z] = this.at(u, v); if (nearest(path, x, z).d < half + 0.62) break; u += 0.1; } return u; }
  /** Gate in a gap 1.2 m wide, standing open. */
  gate(u: number, v: number, c: RGB): void {
    for (const e of [-1, 1]) this.put(u, v + e * 0.68, 0, () => { this.k.trim(PAINT).board(0, 0.5, 0, 0.12, 1.3, 0.12, { color: c, bevel: 0.014 }); this.k.trim(PAINT, true).lathe(0, 1.15, 0, [[0.09, 0], [0.09, 0.03], [0.04, 0.06], [0.065, 0.12], [0, 0.19]], 10, c); });
    this.put(u, v - 0.62, 0.35, () => { const g = this.k.trim(PAINT, true); for (const h of [0.3, 0.8]) g.board(-0.55, h, 0, 1.06, 0.075, 0.03, { color: c }); g.stick([-1.04, 0.32, 0.02], [-0.06, 0.78, 0.02], 0.028, 0.06, c); for (let i = 0; i < 9; i++) g.board(-0.08 - i * 0.118, 0.56, -0.024, 0.066, 0.94 - 0.12 * Math.sin((i / 8) * Math.PI), 0.018, { color: c, grain: 'y' }); });
  }
  /** Rough grass where the mower does not reach: round the foot of the walls. */
  skirt(u0: number, u1: number, v0: number, v1: number, skip: (u: number, v: number) => boolean = () => false): void {
    const run = (a: [number, number], b: [number, number]): void => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.round(L / (this.k.level > 1 ? 0.27 : 0.55)); for (let i = 0; i < n; i++) { const f = (i + this.k.rnd()) / n, u = a[0] + (b[0] - a[0]) * f, v = a[1] + (b[1] - a[1]) * f; if (skip(u, v)) continue; const [x, z] = this.at(u, v); tuft(this.k, this.k.rnd() > 0.94 ? 'fern' : 'grass2', x, landHeight(x, z), z, 0.36, 0.15 + 0.2 * this.k.rnd() ** 2, 2, [0.74, 0.78, 0.62]); } };
    run([u0, v0], [u0, v1]); run([u1, v0], [u1, v1]); run([u0, v0], [u1, v0]); run([u0, v1], [u1, v1]);
  }
}

/** Fence along the promenade with a gate at `g`, and the path from the door to it. */
function lakeFront(q: Garden, side: number, g: number, door: number, c: RGB | null): number {
  const W = q.half + side, r = (v: number): number => q.reach(PROMENADE, PROMENADE_HALF, v), ug = r(g);
  if (c) { q.pickets(r(W), W, r(g + 0.68), g + 0.68, c); q.pickets(r(g - 0.68), g - 0.68, r(-W), -W, c); q.gate(ug, g, c); }
  q.path([[door, g * 0.4], [(door + ug) / 2, g * 0.7], [ug + 0.8, g]]);
  return ug;
}
/** Sheets and shirts on a line, for the wind to work at. */
function washing(k: Kit, L: number): void {
  const g = k.trim(PAINT, true), l = k.near('leaf'), [u0, v0, u1, v1] = plantUv('cloth'), white: RGB = [0.92, 0.91, 0.87], colours: RGB[] = [white, rgb('#b8c8cc'), white, rgb('#c9b48c'), white, rgb('#a7564a')];
  for (const e of [-1, 1]) g.board((e * L) / 2, 1.0, 0, 0.08, 2.1, 0.08, { color: C.timber }).board((e * L) / 2, 1.96, 0, 0.06, 0.06, 0.9, { color: C.timber });
  for (const z of [-0.36, 0.36]) k.trim(ROPE, true).tube(Array.from({ length: 9 }, (_v, i): P3 => { const f = i / 8; return [-L / 2 + L * f, 1.99 - 0.36 * f * (1 - f), z]; }), 0.004, 4, C.rope);
  let x = -L / 2 + 0.5, i = 0;
  while (x < L / 2 - 0.9) {
    const w = 0.5 + 0.75 * k.rnd(), h = 0.6 + 0.6 * k.rnd(), z = i % 2 ? 0.36 : -0.36, f = (t: number): number => { const s = (t + L / 2) / L; return 1.985 - 0.36 * s * (1 - s); };
    // hung upside down: the free edge is the one the leaf shader lets fly
    l.quad([x + w, f(x + w), z], [x, f(x), z], [x, f(x) - h, z], [x + w, f(x + w) - h, z], colours[i % colours.length], [0, 0.2, 1], [u0, v0, u1, v0, u1, v1, u0, v1]);
    x += w + 0.16; i++;
  }
}

function lakeside(k: Kit): void {
  const [rata, post, kowhai, ferry] = COTTAGES.slice(0, 4).map((p) => new Garden(k, p));
  // Rata Cottage: roses, white pickets, washing out at the back
  let q = rata, u = lakeFront(q, 1.4, 0, 6.2, C.white), W = q.half + 1.4;
  q.bed('rose', 5.85, 4.7, 5.85, 0.95, 0.85); q.bed('rose', 5.85, -0.95, 5.85, -4.7, 0.85);
  q.bed('cottage', u - 0.55, 0.95, u - 0.55, W - 0.3, 0.8); q.bed('cottage', u - 0.55, -W + 0.3, u - 0.55, -0.95, 0.8);
  q.put(u + 0.05, 1.05, FRONT, () => letterbox(k, C.crimson));
  for (const e of [-1, 1]) { q.hedge(5.6, e * W, u - 0.4, e * W, 0.85, 0.5); q.bush('roseRed', 7.4, e * 3.1, 0.5, 0.95, 0.5, ROSE_LEAF); }
  q.hedge(-6.7, -W, -6.7, -1.5, 1.0); q.hedge(-6.7, -0.1, -6.7, W, 1.0); q.path([[-4.1, 0.9], [-5.4, 0.3], [-7.2, -0.8]]);
  q.bed('veg', -5.2, -4.4, -5.2, -1.6, 0.75); q.bed('veg', -5.9, -1.7, -5.9, -4.4, 0.6);
  q.put(-5.3, 3.4, FRONT, () => washing(k, 4.6)); q.put(-3.86, 2.85, -FRONT, () => firewood(k, 1.7, 1.15)); q.skirt(-3.7, 3.7, -4.95, 4.95, (a) => a > 3.5);
  // The Old Post Office: a flagged forecourt instead of a garden
  q = post; u = q.reach(PROMENADE, PROMENADE_HALF, 0);
  paving(k, smoothPath([q.at(4.1, 0), q.at(u + 0.9, 0)], 0.9), 3.3, 0.05); q.put(5.0, 3.05, FRONT, () => pillarBox(k)); q.put(4.45, -2.5, FRONT, () => bench(k, C.timber, C.navy));
  for (const e of [-1, 1]) { q.put(4.6, e * 1.32, 0, () => pot(k, 'box', 0, 0.03, 0, 1.2, true)); q.hedge(4.1, e * 4.6, u - 0.3, e * 4.6, 0.75); q.bed('blue', u - 0.2, e * 3.9 - 0.35, u - 0.2, e * 3.9 + 0.35, 0.7); }
  q.put(4.3, 2.35, 0.06, () => bicycle(k, C.navy)); q.wall(-6.5, -5.4, -6.5, -0.9, 0.85); q.wall(-6.5, 0.7, -6.5, 5.4, 0.85); q.path([[-4.3, -0.2], [-7.4, -0.1]]);
  q.bed('shade', -4.35, -1.0, -4.35, -3.9, 0.8); q.bed('cottage', -5.85, 5.2, -5.85, 1.2, 0.8); q.skirt(-3.95, 3.95, -4.15, 4.15, (a, b) => a > 3.8 && Math.abs(b) < 3.3);
  k.within(...groundAt(q, 5.2, 0), 0, () => k.place(0, 1.2, 0, 2.6, 'The Old Post Office', 'Telegrams of the 1932 tour came through this door, a wicket at a time.'));
  // Kowhai House: the tree it is named for, and a border that thinks it is a meadow
  q = kowhai; W = q.half + 1.2; u = lakeFront(q, 1.2, 0.12, 6.4, C.white);
  q.tree('kowhai', 6.7, 4.1, 4.6, 1.75); q.bed('lupins', 4.35, 5.0, 4.35, 1.5, 0.95, 1.2); q.bed('lupins', u - 0.6, 0.95, u - 0.6, W - 0.3, 1.0, 1.2); q.bed('cottage', u - 0.55, -W + 0.3, u - 0.55, -0.72, 0.8); q.bed('blue', 4.9, -3.1, 4.9, -5.2, 0.7);
  q.put(u + 0.05, 1.17, FRONT, () => letterbox(k, C.mustard)); q.put(7.2, -4.0, FRONT + 0.5, () => bench(k));
  q.pickets(-6.3, -W, -6.3, -0.4, C.white); q.pickets(-6.3, 1.0, -6.3, W, C.white); q.bed('cottage', -5.8, -0.6, -5.8, -W + 0.3, 0.75); q.bed('rose', -4.05, 1.0, -4.05, 4.9, 0.8); q.put(-3.9, -3.3, -FRONT, () => firewood(k, 1.5, 1.0)); q.skirt(-3.75, 3.75, -5.4, 5.4, (a, b) => a > 3.6 && b < 1.2);
  k.within(...groundAt(q, 6.7, 4.1), 0, () => k.place(0, 1.4, 0, 2.6, 'The kowhai', 'Flowers in the last week of September, which the village takes as the opening of the season.'));
  // Ferryman's: more boat than garden
  q = ferry; W = q.half + 1.0; u = q.reach(PROMENADE, PROMENADE_HALF, -0.5);
  q.wall(q.reach(PROMENADE, PROMENADE_HALF, W) - 0.1, W, q.reach(PROMENADE, PROMENADE_HALF, 0.5) - 0.1, 0.5, 0.6); q.wall(q.reach(PROMENADE, PROMENADE_HALF, -1.6) - 0.1, -1.6, q.reach(PROMENADE, PROMENADE_HALF, -W) - 0.1, -W, 0.6); q.path([[4.2, -0.55], [u + 0.8, -0.55]]);
  q.put(4.75, 2.55, 0.12, () => { k.frame(0, 0.78, 0, FRONT, Math.PI); rowingBoat(k, { hull: rgb('#8fa3a0'), line: C.green, oars: false }); k.pop(); for (const e of [-1, 1]) k.trim(BARE).board(0, 0.1, e * 1.1, 1.3, 0.2, 0.2, { color: C.timber }); k.block(0, 0, 0.7, 2.0, 0, 0.8); });
  q.put(3.75, -2.35, 0.1, () => barrel(k)); q.put(3.8, -3.0, 0.3, () => crate(k)); q.put(3.8, -3.0, 0.1, () => crate(k, 0.44, 0.24, 0.32), 0.28); q.bed('native', 3.95, 3.6, 3.95, 0.5, 0.5, 0.6);
  for (const [a, b] of [[4.9, -3.9], [5.3, 4.1], [-4.6, 4.0]]) q.tuft('flax', a, b, 1.1, 1.3, 4); q.put(-3.55, 0, -FRONT, () => firewood(k, 1.9, 1.05)); q.hedge(-5.8, -W, -5.8, W, 0.9); q.skirt(-3.45, 3.45, -3.95, 3.95, (a, b) => a > 3.3 && Math.abs(b + 0.55) < 0.9);
  k.within(...groundAt(q, 5.0, -0.5), 0, () => k.place(0, 1.2, 0, 2.2, "Ferryman's Cottage", 'The first house on the lake. A lamp in the left-hand window meant the ferryman was home and the crossing was off.'));
}
const groundAt = (q: Garden, u: number, v: number): [number, number, number] => { const [x, z] = q.at(u, v); return [x, landHeight(x, z), z]; };

function hillside(k: Kit): void {
  const [schist, tussock, bakery, beech, view] = COTTAGES.slice(4).map((p) => new Garden(k, p));
  const down = (q: Garden, from: number, v = 0): number => { const u = q.reach(TRACK, 1.1, v); q.path([[from, v], [(from + u) / 2, v + 0.35], [u + 0.7, v]], 0.62); return u; };
  // Schist House: lavender up both sides of the path, walls that keep nothing in
  let q = schist, u = down(q, 7.3), W = q.half + 1.6;
  q.wall(u - 0.2, W, u - 0.2, 0.85, 0.75); q.wall(u - 0.2, -0.85, u - 0.2, -W, 0.75); q.wall(u - 0.3, W, 4.6, W, 0.7); q.wall(4.6, -W, u - 0.3, -W, 0.7);
  for (const e of [-1, 1]) { q.bed('blue', 7.6, e * 1.15 - 0.001, u - 0.8, e * 1.15 + 0.001, 0.7, 1.2); q.bed('shade', 4.05, e > 0 ? 4.4 : -1.4, 4.05, e > 0 ? 1.4 : -4.4, 0.8); }
  q.put(4.15, 2.85, FRONT, () => bench(k)); q.bed('cottage', -4.0, -4.3, -4.0, 4.3, 0.8); q.skirt(-3.7, 3.7, -4.7, 4.7, (a, b) => a > 3.5 && Math.abs(b) < 1.3);
  // Tussock Cottage: what grew here before anyone came, let back in
  q = tussock; u = down(q, 7.9); W = q.half + 1.2;
  for (const e of [-1, 1]) q.bed('native', 5.95, e > 0 ? 4 : -1.1, 5.95, e > 0 ? 1.1 : -4, 1.0, 1.1);
  for (let i = 0; i < 16; i++) { const a = 7 + k.rnd() * (u - 7.6), b = (k.rnd() > 0.5 ? 1 : -1) * (1.3 + k.rnd() * 3.6); q.tuft(k.rnd() > 0.8 ? 'flax' : 'tussock', a, b, 0.8 + 0.4 * k.rnd(), 0.6 + 0.45 * k.rnd(), 4); }
  q.put(u + 0.1, 0.95, FRONT, () => letterbox(k, C.sage)); q.put(2.4, 4.45, 0, () => firewood(k, 1.9, 1.2)); q.put(-1.2, 4.42, 0.2, () => barrel(k)); q.skirt(-3.7, 3.7, -4.2, 4.2, (a) => a > 3.5);
  // The Bakery: wood for the oven, crates for the café, a table for whoever is early
  q = bakery; u = down(q, 11.6, -0.95); W = q.half;
  k.frame(q.p.x, 1.94, q.p.z, q.p.yaw);
  for (const [a, b] of [[5.2, 3.6], [5.35, 1.35]]) k.within(a, 0, b, 0.4, () => setting(k, 2, 1.2)); k.within(4.25, 0, -3.4, 0.2, () => crate(k)); k.within(4.25, 0.28, -3.4, 0.05, () => crate(k)); k.within(4.2, 0, 0.25, 0, () => pot(k, 'box', 0, 0, 0, 1.1, true));
  k.place(5.2, 1, -0.95, 2.4, 'The Bakery', 'The oven has been alight since before the ground was levelled. Lamingtons on match days, by order of the visitors.');
  k.pop();
  for (const [a, b] of [[4.8, 0.55], [-2.45, -4.9]]) q.bed('cottage', 7.0, a, 7.0, b, 0.9, 1.1);
  q.put(6.47, 3.1, FRONT, () => climber(k, 'roseCream', 0, 0, 2.4, 2.0, 24)); q.put(6.47, -4.0, FRONT, () => climber(k, 'ivy', 0, 0, 1.7, 1.9, 24));
  q.put(0.2, -6.75, Math.PI, () => firewood(k, 3.0, 1.5)); q.put(-3.4, -5.8, Math.PI, () => firewood(k, 1.6, 1.3)); q.put(9.6, 1.0, 0.3, () => bicycle(k, C.oxblood)); q.skirt(-4.0, 6.55, -5.3, 5.3);
  // Beech Cottage: ferns under the deck, hydrangeas by the steps, a wall to the lane
  q = beech;
  for (const e of [-1, 1]) { q.bed('shade', 5.8, e > 0 ? 4.2 : -1.1, 5.8, e > 0 ? 1.1 : -4.2, 1.0, 1.2); q.bush('hydrangea', 7.0, e * 2.0, 0.55, 0.9, 0.36, [1, 1, 1]); q.bush('broad2', 6.4, e * 4.9, 0.8, 1.3, 0.6); }
  q.tree('rata', 1.6, 6.3, 4.2, 1.6); q.put(-1.4, -4.7, Math.PI, () => firewood(k, 2.4, 1.3)); q.skirt(-3.75, 5.3, -4.4, 4.4);
  // Lake View: lupins down the bank on both sides of the stair
  q = view;
  for (let i = 0; i < (k.level > 1 ? 150 : 70); i++) { const a = 7.4 + 5.2 * k.rnd(), e = k.rnd() > 0.5 ? 1 : -1, b = e * (1.35 + 3.8 * k.rnd()), n = Math.sin(a * 1.3 + b) + Math.sin(b * 1.9); q.tuft(k.rnd() > 0.82 ? 'grass2' : n > 0.4 ? 'lupin' : n > -0.5 ? 'lupinPink' : 'lupinBlue', a, b, 0.7, 0.75 + 0.35 * k.rnd(), 3); }
  k.frame(q.p.x, 8.57, q.p.z, q.p.yaw);
  k.within(5.35, 0, 3.2, 0.5, () => setting(k, 2, 0.8)); for (const e of [-1, 1]) k.within(6.05, 0, e * 1.35, 0, () => pot(k, 'hydrangea', 0, 0, 0, 1.1));
  k.place(5.6, 1, 0, 2.6, 'Lake View', 'On a still morning the far range is in the water twice: once for the lake and once for the front windows.');
  k.pop();
  for (const [b, w] of [[3.2, 2.4], [-3.4, 2.0]]) q.put(6.62, b, FRONT, () => climber(k, 'ivy', 0, 0, w, 1.9, 22)); q.skirt(-3.7, 6.7, -4.7, 4.7);
  k.within(...groundAt(q, 9.4, 2.6), 0, () => k.place(0, 1, 0, 2.6, 'The lupins', 'Not native, not planted, not leaving. At their best for the December Test.'));
}

export function gardens(k: Kit): void { k.zone('shore'); lakeside(k); k.zone('hill'); hillside(k); }
