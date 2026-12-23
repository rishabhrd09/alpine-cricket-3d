// Putting a cottage together: the plot it stands on, its shell of four walls with everything set into them, the stone
// base that takes up the slope of the ground, verandahs, and the shading that settles it all into its place.
import { rgb, shade } from './geo.ts';
import type { RGB } from './geo.ts';
import type { CottagePlot } from './site-plan.ts';
import { landHeight } from './terrain-height.ts';
import { METAL, PAINT } from './village-kit.ts';
import type { Kit, Mat, Sink } from './village-kit.ts';
import { C, battens, cornerBoard, deck, doorIn, quoins, railing, steps, wall, windowIn } from './village-house.ts';
import type { DoorOpts, Hole, WindowOpts } from './village-house.ts';
import { post, slope } from './village-roof.ts';

/** A building plot. Heights are measured from the ground floor; `u` is out of the front, `v` to the left of someone facing it. */
export interface Lot { k: Kit; w: number; d: number; floor: number; ground(u: number, v: number): number; lowest: number; mark: Map<Sink, number> }

export function openLot(k: Kit, p: { x: number; z: number; yaw: number }, w: number, d: number, floor: number): Lot {
  const c = Math.cos(p.yaw), s = Math.sin(p.yaw), ground = (u: number, v: number): number => landHeight(p.x + u * c + v * s, p.z - u * s + v * c) - floor;
  let lowest = Infinity;
  for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) lowest = Math.min(lowest, ground((a * d) / 2, (b * w) / 2));
  k.frame(p.x, floor, p.z, p.yaw);
  return { k, w, d, floor, ground, lowest, mark: k.mark() };
}
export const plotLot = (k: Kit, p: CottagePlot, floor: number): Lot => openLot(k, p, p.w, p.d, floor);

/** Shades what was built on the plot: darker towards the ground, under the eaves and under anything that looks down. */
export function closeLot(l: Lot, eaves: number, overhang: number): void {
  l.k.occlude(l.mark, (x, y, z, _nx, ny, _nz) => {
    let a = 1;
    if (ny < -0.45) a *= 0.72;
    else if (ny < 0.75) {
      const h = y - l.ground(x, z);
      a *= 0.66 + 0.34 * Math.min(1, Math.max(0, h / 0.7));
      const drop = eaves - y, inside = Math.abs(x) < l.d / 2 + 0.2 && Math.abs(z) < l.w / 2 + 0.2;
      if (inside && drop > -0.02 && drop < 2.5) a *= 0.62 + 0.38 * Math.min(1, (drop + 0.05) / (overhang * 1.7));
    }
    return a;
  }, ['leaf']);
  l.k.pop();
}

export type SideName = 'F' | 'B' | 'L' | 'R';
/** Enters the frame of one wall: front, back, left or right of a w x d box, moved out by `out`. */
export function onSide(k: Kit, s: SideName, w: number, d: number, fn: () => void, out = 0, cx = 0, cz = 0): void {
  if (s === 'F') k.frame(cx + d / 2 + out, 0, cz, Math.PI / 2);
  else if (s === 'B') k.frame(cx - d / 2 - out, 0, cz, -Math.PI / 2);
  else if (s === 'L') k.frame(cx, 0, cz + w / 2 + out, 0);
  else k.frame(cx, 0, cz - w / 2 - out, Math.PI);
  fn();
  k.pop();
}

/** Something set into a wall: the hole it needs and how to fill it. */
export interface Opening { hole: Hole; fill(k: Kit): void }
export const win = (x: number, y: number, w: number, h: number, o: WindowOpts): Opening => ({ hole: { x, y, w, h }, fill: (k) => windowIn(k, { x, y, w, h }, o) });
export const door = (x: number, w: number, h: number, o: DoorOpts, y = 0): Opening => ({ hole: { x, y, w, h }, fill: (k) => doorIn(k, { x, y, w, h }, o) });

export interface ShellOpts {
  w: number; d: number; y0: number; head: number; rise: number; ridge: 'x' | 'z';
  mat: Mat; color: RGB; trim: RGB; reveal?: number;
  open?: Partial<Record<SideName, readonly Opening[]>>;
  corner?: 'quoin' | 'board' | 'none';
  battens?: RGB; battenFinish?: number;
  sides?: string; cx?: number; cz?: number; out?: number;
  /** flat-topped walls: the lower storey of a house whose upper walls are another shell */
  flat?: boolean;
  /** the openings are filled by another shell */
  bare?: boolean;
}
export function shell(k: Kit, o: ShellOpts): void {
  const cx = o.cx ?? 0, cz = o.cz ?? 0, out = o.out ?? 0, W = o.w + 2 * out, D = o.d + 2 * out;
  for (const s of (o.sides ?? 'FBLR').split('') as SideName[]) {
    const L = s === 'F' || s === 'B' ? W : D, end = !o.flat && (o.ridge === 'z' ? s === 'L' || s === 'R' : s === 'F' || s === 'B'), peak = o.head + (L / 2) * o.rise;
    const list = o.open?.[s] ?? [], holes = list.map((v) => v.hole);
    onSide(k, s, o.w, o.d, () => {
      const outline: [number, number][] = end ? [[-L / 2, o.y0], [L / 2, o.y0], [L / 2, o.head], [0, peak], [-L / 2, o.head]] : [[-L / 2, o.y0], [L / 2, o.y0], [L / 2, o.head], [-L / 2, o.head]];
      wall(k, outline, { mat: o.mat, color: o.color, holes, reveal: o.reveal, lining: o.mat === 'stone' ? undefined : o.trim, ys: [o.y0 + 0.35, o.y0 + 0.8, o.head - 0.75, o.head - 0.35, o.head - 0.12] });
      if (o.battens) battens(k, -L / 2 + 0.06, L / 2 - 0.06, o.y0, (x) => (end ? peak - Math.abs(x) * o.rise : o.head) - 0.02, holes, o.battens, o.battenFinish ?? PAINT);
      if (!o.bare) for (const v of list) v.fill(k);
    }, out, cx, cz);
  }
  const corner = o.corner ?? (o.mat === 'stone' ? 'quoin' : 'board');
  if (corner !== 'none' && !o.sides) for (const sx of [1, -1] as const) for (const sz of [1, -1] as const) {
    if (corner === 'quoin') quoins(k, cx + (sx * D) / 2, cz + (sz * W) / 2, sx, sz, o.y0, o.head + 0.02, shade(o.color, 1.1));
    else cornerBoard(k, cx + (sx * D) / 2, cz + (sz * W) / 2, sx, sz, o.y0, o.head + 0.02, o.trim);
  }
  // something solid inside, so the sun does not shine in at one window and out at another
  k.on('cast').box(cx, (o.y0 + o.head) / 2, cz, D - 0.7, o.head - o.y0, W - 0.7);
}

/** Schist base under a timber house, from below the ground up to `y`, with a dressed top course. */
export function plinth(l: Lot, w: number, d: number, y: number, o: { out?: number; color?: RGB; cx?: number; cz?: number; sides?: string } = {}): void {
  const { k } = l, out = o.out ?? 0.055, c = o.color ?? C.schist, y0 = l.lowest - 0.35;
  for (const s of (o.sides ?? 'FBLR').split('') as SideName[]) onSide(k, s, w, d, () => {
    const L = (s === 'F' || s === 'B' ? w : d) + 2 * out;
    wall(k, [[-L / 2, y0], [L / 2, y0], [L / 2, y - 0.07], [-L / 2, y - 0.07]], { mat: 'stone', color: c, ys: [y - 0.3, y0 + 0.5] });
    k.dressed().box(0, y - 0.035, -0.05, L + 0.03, 0.07, 0.17, { color: shade(c, 1.12), bevel: 0.01 });
  }, out, o.cx, o.cz);
}

/** Walls block, and so does everything a step beyond them. */
export function solid(k: Kit, w: number, d: number, y0: number, y1: number, cx = 0, cz = 0): void { k.block(cx, cz, d / 2 + 0.02, w / 2 + 0.02, y0, y1); }

export interface VerandahOpts {
  side: SideName; x0: number; x1: number; depth: number; /** top of the deck */ y?: number; head: number; rise?: number;
  posts: readonly number[]; trim: RGB; roof: { mat: 'slate' | 'iron'; color: RGB }; deckColor?: RGB; finish?: number;
  /** gap in the railing for the steps, [x0, x1]; none when the rail is missing altogether */
  gate?: readonly [number, number]; rail?: 'square' | 'cross' | 'slat' | null; brackets?: boolean;
  /** the part of the house it is built against, when that is not the whole */
  box?: { w: number; d: number; cx: number; cz: number };
  /** open to the sky, or sheltered by the main roof */
  open?: boolean;
}
/** Verandah along one side of the house: stone base, boards, posts with brackets, rail, lean-to roof, steps. */
export function verandah(l: Lot, o: VerandahOpts): void {
  const { k } = l, y = o.y ?? -0.02, D = o.depth, xm = (o.x0 + o.x1) / 2, L = o.x1 - o.x0, zp = D - 0.12, f = o.finish ?? PAINT, base = l.lowest - 0.4;
  const bx = o.box ?? { w: l.w, d: l.d, cx: 0, cz: 0 };
  onSide(k, o.side, bx.w, bx.d, () => {
    deck(k, o.x0, o.x1, 0, D + 0.03, y, 'z', o.deckColor ?? C.timber, 0.13);
    k.floor(xm, D / 2, L / 2, D / 2 + 0.03, y);
    // nobody walks about underneath a raised one
    k.block(xm, D / 2, L / 2 - 0.3, D / 2 - 0.3, y - 3, y - 0.45);
    for (const [cx, cz, len, yaw] of [[xm, D - 0.04, L - 0.06, 0], [o.x1 - 0.03, D / 2, D - 0.04, Math.PI / 2], [o.x0 + 0.03, D / 2, D - 0.04, -Math.PI / 2]]) {
      k.frame(cx, 0, cz, yaw);
      wall(k, [[-len / 2, base], [len / 2, base], [len / 2, y - 0.16], [-len / 2, y - 0.16]], { mat: 'stone', color: C.schist });
      k.trim(f).board(0, y - 0.098, 0.012, len + 0.03, 0.125, 0.03, { color: o.trim, grain: 'x' });
      k.pop();
    }
    if (!o.open) {
      const inner = o.posts.slice(1, -1).length > 0;
      o.posts.forEach((x, i) => post(k, x, zp, y, o.head - 0.16, o.trim, { finish: f, brackets: o.brackets === false ? [] : i === 0 ? [1] : i === o.posts.length - 1 ? [-1] : inner ? [-1, 1] : [] }));
      k.trim(f).board(xm, o.head - 0.08, zp, L - 0.02, 0.16, 0.09, { color: o.trim, grain: 'x' });
      slope(k, { len: L, run: D - 0.08, y: o.head, rise: o.rise ?? 0.26, eave: 0.24, rake: 0.1, mat: o.roof.mat, color: o.roof.color, trim: o.trim, deep: 0.1, soffit: C.white, rafters: true });
      // flashing against the wall
      k.trim(METAL).board(xm, o.head + (D - 0.08) * (o.rise ?? 0.26) + 0.14, 0.02, L + 0.2, 0.12, 0.03, { color: C.lead, bevel: 0, pitch: -0.3 });
    }
    if (o.rail !== null) {
      const g = o.gate, ends = [o.x0 + 0.06, o.x1 - 0.06], r = { h: 0.92, style: o.rail ?? 'square', finish: f, posts: 9 } as const;
      if (g) { if (g[0] - ends[0] > 0.2) railing(k, [ends[0], y, zp], [g[0], y, zp], o.trim, r); if (ends[1] - g[1] > 0.2) railing(k, [g[1], y, zp], [ends[1], y, zp], o.trim, r); }
      for (const x of ends) railing(k, [x, y, zp], [x, y, 0.05], o.trim, r);
    }
    if (o.gate) { const m = (o.gate[0] + o.gate[1]) / 2, out = o.side === 'F' ? l.ground(bx.cx + bx.d / 2 + D + 0.4, bx.cz - m) : l.ground(bx.cx - bx.d / 2 - D - 0.4, bx.cz + m); steps(k, m, y, out + 0.01, o.gate[1] - o.gate[0] - 0.05, { z: D + 0.03, n: Math.max(1, Math.round((y - out) / 0.17)) }); }
  }, 0, bx.cx, bx.cz);
}

/** Carriage lamp on a bracket, on the wall at (x, y). */
export function wallLamp(k: Kit, x: number, y: number, z = 0, reach = 3.2): void {
  const m = k.trim(METAL, true), c = C.black, zc = z + 0.17;
  m.box(x, y + 0.03, z + 0.012, 0.08, 0.2, 0.024, { color: c, bevel: 0.006 });
  m.tube([[x, y - 0.04, z + 0.02], [x, y - 0.1, z + 0.08], [x, y - 0.07, zc], [x, y - 0.02, zc]], 0.009, 6, c);
  m.box(x, y - 0.01, zc, 0.1, 0.018, 0.1, { color: c });
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) m.stick([x + a * 0.045, y, zc + b * 0.045], [x + a * 0.062, y + 0.19, zc + b * 0.062], 0.009, 0.009, c, 0);
  m.lathe(x, y + 0.19, zc, [[0.1, 0], [0.085, 0.02], [0.03, 0.085], [0.034, 0.1], [0.012, 0.11], [0, 0.14]], 8, c);
  k.near('lamp').lathe(x, y + 0.005, zc, [[0.054, 0], [0.076, 0.18]], 4, rgb('#fff0d0'));
  k.light(x, y + 0.1, zc, reach, 0.75);
}
