// Parts of a house, each made in the frame of the wall it belongs to: +x along the wall (to the right for someone
// looking at it), +y up, +z out of the wall, the face of the wall at z = 0. Openings are real: the wall is cut, the
// sides of the cut are lined, and the joinery sits back in it.
import { rgb, shade } from './geo.ts';
import type { P3, RGB } from './geo.ts';
import { BARE, METAL, PAINT, VARNISH } from './village-kit.ts';
import { landHeight } from './terrain-height.ts';
import type { Kit, Mat } from './village-kit.ts';
import { signUv } from './village-atlas.ts';
import type { SignName } from './village-atlas.ts';
import { paneUv } from './village-materials.ts';

export const C = {
  cream: rgb('#dcd5c2'), white: rgb('#ebe8dd'), schist: rgb('#a19a8e'), schistDark: rgb('#8a8377'), quoin: rgb('#a8a094'), slate: rgb('#565c63'), shingle: rgb('#857a6a'),
  crimson: rgb('#6f2a29'), navy: rgb('#1d3350'), green: rgb('#1d3b30'), sage: rgb('#7f8f78'), ochre: rgb('#b98a45'), mustard: rgb('#c9962f'), duck: rgb('#a9c4bf'), oxblood: rgb('#6b2420'),
  grey: rgb('#8b8a84'), charcoal: rgb('#2f3336'), ironRed: rgb('#74433a'), ironGrey: rgb('#7c8386'), timber: rgb('#9b7b56'), darkTimber: rgb('#5b4230'), pale: rgb('#b8a27e'), black: rgb('#15181a'),
  galv: rgb('#9aa0a2'), terracotta: rgb('#a5583a'), brass: rgb('#b08a3c'), lead: rgb('#6c7278'), rope: rgb('#b7a27a'),
} as const;

export interface Hole { x: number; y: number; w: number; h: number }
export interface WallOpts { mat: Mat; color: RGB; holes?: readonly Hole[]; reveal?: number; /** lining of the cut; the wall's own material when absent */ lining?: RGB; ys?: readonly number[] }

/** A wall over a convex outline (counter-clockwise as seen from outside) with rectangular holes. */
export function wall(k: Kit, outline: readonly (readonly [number, number])[], o: WallOpts): void {
  const g = k.on(o.mat).finish(0), holes = o.holes ?? [], r = o.reveal ?? 0.12;
  const uniq = (v: number[]): number[] => v.sort((a, b) => a - b).filter((x, i) => i === 0 || x - v[i - 1] > 1e-4);
  const X = outline.map((p) => p[0]), Y = outline.map((p) => p[1]), x0 = Math.min(...X), x1 = Math.max(...X), y0 = Math.min(...Y), y1 = Math.max(...Y);
  const inside = (v: number, a: number, b: number): boolean => v >= a - 1e-6 && v <= b + 1e-6;
  const xs = uniq([...X, ...holes.flatMap((h) => [h.x - h.w / 2, h.x + h.w / 2])].filter((v) => inside(v, x0, x1)));
  const ys = uniq([...Y, ...holes.flatMap((h) => [h.y, h.y + h.h]), ...(o.ys ?? [])].filter((v) => inside(v, y0, y1)));
  const N: P3 = [0, 0, 1];
  for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < ys.length; j++) {
    const cx = (xs[i] + xs[i + 1]) / 2, cy = (ys[j] + ys[j + 1]) / 2;
    if (holes.some((h) => Math.abs(cx - h.x) < h.w / 2 && cy > h.y && cy < h.y + h.h)) continue;
    let poly: [number, number][] = [[xs[i], ys[j]], [xs[i + 1], ys[j]], [xs[i + 1], ys[j + 1]], [xs[i], ys[j + 1]]];
    for (let e = 0; e < outline.length && poly.length; e++) {
      const a = outline[e], b = outline[(e + 1) % outline.length], nx = -(b[1] - a[1]), ny = b[0] - a[0], out: [number, number][] = [];
      const side = (p: readonly [number, number]): number => (p[0] - a[0]) * nx + (p[1] - a[1]) * ny;
      poly.forEach((p, n) => {
        const q = poly[(n + 1) % poly.length], sp = side(p), sq = side(q);
        if (sp >= -1e-7) out.push(p);
        if ((sp > 1e-7 && sq < -1e-7) || (sp < -1e-7 && sq > 1e-7)) { const t = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
      });
      poly = out;
    }
    for (let n = 1; n + 1 < poly.length; n++) g.triN([poly[0][0], poly[0][1], 0], [poly[n][0], poly[n][1], 0], [poly[n + 1][0], poly[n + 1][1], 0], N, N, N, o.color);
  }
  const l = o.lining ? k.trim(PAINT) : g, c = o.lining ?? shade(o.color, 0.82);
  for (const h of holes) {
    // a hole may run on into a wall of another material above or below: line only the part that is ours
    const a = h.x - h.w / 2, b = h.x + h.w / 2, u = Math.max(h.y, y0), t = Math.min(h.y + h.h, y1);
    if (t - u < 1e-3) continue;
    l.quad([a, u, 0], [a, u, -r], [a, t, -r], [a, t, 0], c, [1, 0, 0]);
    l.quad([b, u, 0], [b, u, -r], [b, t, -r], [b, t, 0], c, [-1, 0, 0]);
    if (h.y + h.h < y1 - 1e-4) l.quad([a, t, 0], [b, t, 0], [b, t, -r], [a, t, -r], shade(c, 0.8), [0, -1, 0]);
    if (h.y > y0 + 1e-4) l.quad([a, u, 0], [b, u, 0], [b, u, -r], [a, u, -r], c, [0, 1, 0]);
  }
}

/** One pane, never quite in plane with its neighbours, so each catches a different piece of sky. */
function pane(k: Kit, x0: number, y0: number, x1: number, y1: number, z: number, win: { cx: number; y: number; hw: number; room: number }): void {
  const g = k.on('glass'), tx = (k.rnd() - 0.5) * 0.016, ty = (k.rnd() - 0.5) * 0.016, l = Math.hypot(tx, ty, 1), n: P3 = [tx / l, ty / l, 1 / l];
  const uv = (x: number, y: number): [number, number] => paneUv(x - win.cx, y - win.y, win.hw, win.room);
  const a = uv(x0, y0), b = uv(x1, y0), c = uv(x1, y1), d = uv(x0, y1);
  g.triN([x0, y0, z], [x1, y0, z], [x1, y1, z], n, n, n, WHITE, [...a, ...b, ...c]);
  g.triN([x0, y0, z], [x1, y1, z], [x0, y1, z], n, n, n, WHITE, [...a, ...c, ...d]);
}
const WHITE: RGB = [1, 1, 1];

/** Glazed frame (a sash, a casement, a door light): stiles, rails and bars in front of its panes. */
function light(k: Kit, x0: number, y0: number, x1: number, y1: number, z: number, cols: number, rows: number, c: RGB, win: { cx: number; y: number; hw: number; room: number }, o: { stile?: number; bottom?: number; top?: number; bar?: number; t?: number } = {}): void {
  const g = k.trim(PAINT), s = o.stile ?? 0.045, bt = o.bottom ?? s, tp = o.top ?? s, b = o.bar ?? 0.019, t = o.t ?? 0.038, near = k.trim(PAINT, k.level < 1);
  g.board((x0 + x1) / 2, y0 + bt / 2, z, x1 - x0, bt, t, { color: c, bevel: 0 });
  g.board((x0 + x1) / 2, y1 - tp / 2, z, x1 - x0, tp, t, { color: c, bevel: 0 });
  g.board(x0 + s / 2, (y0 + y1) / 2, z, s, y1 - y0 - bt - tp, t, { color: c, bevel: 0 });
  g.board(x1 - s / 2, (y0 + y1) / 2, z, s, y1 - y0 - bt - tp, t, { color: c, bevel: 0 });
  const ax = x0 + s, bx = x1 - s, ay = y0 + bt, by = y1 - tp;
  for (let i = 1; i < cols; i++) near.board(ax + ((bx - ax) * i) / cols, (ay + by) / 2, z + 0.004, b, by - ay, t * 0.7, { color: c, bevel: 0.004, grain: 'y' });
  for (let j = 1; j < rows; j++) near.board((ax + bx) / 2, ay + ((by - ay) * j) / rows, z + 0.004, bx - ax, b, t * 0.7, { color: c, bevel: 0.004, grain: 'x' });
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) pane(k, ax + ((bx - ax) * i) / cols, ay + ((by - ay) * j) / rows, ax + ((bx - ax) * (i + 1)) / cols, ay + ((by - ay) * (j + 1)) / rows, z - 0.004, win);
}

export interface WindowOpts {
  trim: RGB; sash: RGB; reveal?: number; cols?: number; rows?: number; kind?: 'sash' | 'casement' | 'fixed';
  /** how the opening is dressed: boards round it, or stone sill and lintel */
  dress?: 'casing' | 'stone' | 'beam' | 'none';
  shutters?: RGB; stone?: RGB;
}
/** Window in a hole of the wall. */
export function windowIn(k: Kit, h: Hole, o: WindowOpts): void {
  const r = o.reveal ?? 0.12, x0 = h.x - h.w / 2, x1 = h.x + h.w / 2, y0 = h.y, y1 = h.y + h.h, kind = o.kind ?? 'sash', cols = o.cols ?? 2, rows = o.rows ?? 1;
  const win = { cx: h.x, y: h.y, hw: h.w / 2, room: ++k.rooms }, g = k.trim(PAINT), f = 0.05, zf = -r + 0.045, fine = k.trim(PAINT, true);
  // box frame, standing at the back of the reveal
  g.board(x0 + f / 2, (y0 + y1) / 2, zf, f, h.h, 0.1, { color: o.trim, bevel: 0.004 });
  g.board(x1 - f / 2, (y0 + y1) / 2, zf, f, h.h, 0.1, { color: o.trim, bevel: 0.004 });
  g.board(h.x, y1 - f / 2, zf, h.w - 2 * f, f, 0.1, { color: o.trim, bevel: 0.004 });
  const ax = x0 + f, bx = x1 - f, ay = y0 + 0.03, by = y1 - f;
  if (kind === 'sash') {
    const mid = ay + (by - ay) * 0.5;
    light(k, ax, mid - 0.018, bx, by, zf + 0.012, cols, rows, o.sash, win, { bottom: 0.034 });
    light(k, ax, ay, bx, mid + 0.018, zf - 0.028, cols, rows, o.sash, win, { bottom: 0.075, top: 0.034 });
    fine.finish(METAL).box(h.x, mid + 0.03, zf + 0.0, 0.05, 0.018, 0.03, { color: C.brass, bevel: 0.004 });
  } else if (kind === 'casement') {
    const n = h.w > 1.5 ? 3 : 2;
    for (let i = 0; i < n; i++) light(k, ax + ((bx - ax) * i) / n + 0.002, ay, ax + ((bx - ax) * (i + 1)) / n - 0.002, by, zf, cols, rows, o.sash, win, { bottom: 0.06 });
  } else light(k, ax, ay, bx, by, zf, cols, rows, o.sash, win, { stile: 0.035 });
  const dress = o.dress ?? 'casing';
  if (dress === 'casing') {
    const w = 0.105, t = 0.024;
    g.finish(PAINT).board(x0 - w / 2 + 0.008, (y0 + y1) / 2, t / 2, w, h.h + 0.01, t, { color: o.trim });
    g.board(x1 + w / 2 - 0.008, (y0 + y1) / 2, t / 2, w, h.h + 0.01, t, { color: o.trim });
    g.board(h.x, y1 + w / 2 - 0.008, t / 2 + 0.003, h.w + 2 * w - 0.01, w + 0.01, t + 0.006, { color: o.trim });
    fine.finish(PAINT).board(h.x, y1 + w + 0.008, 0.032, h.w + 2 * w + 0.06, 0.026, 0.064, { color: o.trim });
    sill(k, h, r, o.trim, 0.1);
  } else if (dress === 'stone' || dress === 'beam') {
    const c = o.stone ?? C.quoin, s = k.dressed();
    if (dress === 'stone') s.box(h.x, y1 + 0.11, -0.1, h.w + 0.42, 0.22, 0.25, { color: c, bevel: 0.014 });
    else k.trim(BARE).board(h.x, y1 + 0.1, -0.09, h.w + 0.5, 0.2, 0.22, { color: C.darkTimber, bevel: 0.016 });
    s.box(h.x, y0 - 0.045, -r / 2 + 0.03, h.w + 0.2, 0.09, r + 0.12, { color: shade(c, 1.05), bevel: 0.012 });
  }
  if (o.shutters) for (const s of [-1, 1]) shutter(k, h.x + s * (h.w / 2 + 0.11 + h.w * 0.24), y0 - 0.01, h.w * 0.47, h.h + 0.03, o.shutters);
}
function sill(k: Kit, h: Hole, r: number, c: RGB, ear: number): void {
  k.trim(PAINT).frame3(h.x, h.y - 0.016, 0.03 - r / 2 + 0.012, (s) => s.board(0, 0, 0, h.w + 2 * ear + 0.05, 0.042, r + 0.085, { color: c, grain: 'x', pitch: 0.09, bevel: 0.008 }));
  k.trim(PAINT, true).board(h.x, h.y - 0.06, 0.014, h.w + 2 * ear - 0.02, 0.05, 0.028, { color: shade(c, 0.95) });
}
function shutter(k: Kit, x: number, y: number, w: number, h: number, c: RGB): void {
  const g = k.trim(PAINT), n = Math.max(3, Math.round(w / 0.1)), z = 0.03;
  for (let i = 0; i < n; i++) g.board(x - w / 2 + (w * (i + 0.5)) / n, y + h / 2, z, w / n - 0.004, h, 0.02, { color: shade(c, 0.95 + 0.1 * k.rnd()), bevel: 0.004 });
  for (const f of [0.16, 0.84]) g.board(x, y + h * f, z + 0.018, w, 0.085, 0.018, { color: c });
  const m = k.trim(METAL, true);
  m.box(x, y - 0.03, 0.05, 0.02, 0.09, 0.012, { color: C.black, bevel: 0.003 });
}

export interface DoorOpts { color: RGB; trim: RGB; reveal?: number; style?: 'four' | 'half' | 'plank' | 'glazed' | 'stable' | 'double'; fanlight?: boolean; dress?: 'casing' | 'stone' | 'beam' | 'none'; stone?: RGB; hand?: 1 | -1 }
/** Panelled door in a hole that starts at the threshold. */
export function doorIn(k: Kit, h: Hole, o: DoorOpts): void {
  const r = o.reveal ?? 0.14, g = k.trim(PAINT), fine = k.trim(PAINT, true), f = 0.06, zf = -r + 0.05, x0 = h.x - h.w / 2, x1 = h.x + h.w / 2, y0 = h.y, y1 = h.y + h.h, hand = o.hand ?? 1;
  g.board(x0 + f / 2, (y0 + y1) / 2, zf, f, h.h, 0.11, { color: o.trim });
  g.board(x1 - f / 2, (y0 + y1) / 2, zf, f, h.h, 0.11, { color: o.trim });
  g.board(h.x, y1 - f / 2, zf, h.w - 2 * f, f, 0.11, { color: o.trim });
  let top = y1 - f;
  const ax = x0 + f + 0.003, bx = x1 - f - 0.003, win = { cx: h.x, y: y0 + 0.9, hw: h.w / 2, room: ++k.rooms };
  if (o.fanlight) {
    const y = top - 0.34;
    g.board(h.x, y, zf, h.w - 2 * f, 0.06, 0.11, { color: o.trim });
    light(k, ax, y + 0.03, bx, top, zf - 0.01, 3, 1, o.trim, win, { stile: 0.03 });
    top = y - 0.03;
  }
  const z = zf - 0.02, W = bx - ax, H = top - y0 - 0.012, by = y0 + 0.012, c = o.color, st = Math.min(0.115, W * 0.14), t = 0.044;
  const style = o.style ?? 'four';
  if (style === 'double') {
    // a pair of garden doors: tall lights over a solid foot
    for (const [a, b] of [[ax, h.x - 0.002], [h.x + 0.002, bx]]) {
      light(k, a, by + 0.4, b, by + H, z, 2, 4, c, win, { stile: 0.075, bottom: 0.08, t });
      g.board((a + b) / 2, by + 0.2, z, b - a, 0.4, t, { color: c, grain: 'x' });
      g.board((a + b) / 2, by + 0.22, z + t / 2 + 0.004, b - a - 0.22, 0.22, 0.012, { color: shade(c, 1.08), grain: 'x' });
    }
  } else if (style === 'plank' || style === 'stable') {
    const n = Math.round(W / 0.13);
    for (let i = 0; i < n; i++) g.board(ax + (W * (i + 0.5)) / n, by + H / 2, z, W / n - 0.005, H, t, { color: shade(c, 0.93 + 0.14 * k.rnd()), bevel: 0.006 });
    for (const q of [0.14, style === 'stable' ? 0.47 : 0.5, 0.86]) {
      const m = k.trim(METAL, true);
      m.box(ax + W * 0.42 * (hand > 0 ? 1 : 1.38), by + H * q, z + t / 2 + 0.005, W * 0.8, 0.04, 0.01, { color: C.black, bevel: 0.003 });
    }
    if (style === 'stable') g.board(h.x, by + H * 0.53, z + t / 2 + 0.012, W, 0.035, 0.03, { color: shade(c, 0.9) });
  } else {
    const rails: number[] = style === 'glazed' ? [0, 0.32] : style === 'half' ? [0, 0.45] : [0, 0.42];
    g.board(ax + st / 2, by + H / 2, z, st, H, t, { color: c }); g.board(bx - st / 2, by + H / 2, z, st, H, t, { color: c });
    g.board(h.x, by + 0.1, z, W - 2 * st, 0.2, t, { color: c }); g.board(h.x, by + H - st / 2, z, W - 2 * st, st, t, { color: c });
    const my = by + H * rails[1];
    g.board(h.x, my, z, W - 2 * st, 0.13, t, { color: c });
    const panel = (px0: number, py0: number, px1: number, py1: number): void => {
      const e = 0.035, zp = z - 0.008, zr = z + 0.006;
      // the field stands proud of its margins, with a splayed edge all round
      g.quad([px0 + e, py0 + e, zr], [px1 - e, py0 + e, zr], [px1 - e, py1 - e, zr], [px0 + e, py1 - e, zr], c);
      const q = (a: P3, b: P3, cc: P3, d: P3, n: P3): void => g.quad(a, b, cc, d, c, n);
      q([px0, py0, zp], [px1, py0, zp], [px1 - e, py0 + e, zr], [px0 + e, py0 + e, zr], [0, -0.3, 1]); q([px0, py1, zp], [px1, py1, zp], [px1 - e, py1 - e, zr], [px0 + e, py1 - e, zr], [0, 0.3, 1]);
      q([px0, py0, zp], [px0, py1, zp], [px0 + e, py1 - e, zr], [px0 + e, py0 + e, zr], [-0.3, 0, 1]); q([px1, py0, zp], [px1, py1, zp], [px1 - e, py1 - e, zr], [px1 - e, py0 + e, zr], [0.3, 0, 1]);
    };
    const m = 0.09;
    g.board(h.x, (by + 0.2 + my - 0.065) / 2, z, m, my - 0.065 - by - 0.2, t, { color: c });
    panel(ax + st, by + 0.2, h.x - m / 2, my - 0.065); panel(h.x + m / 2, by + 0.2, bx - st, my - 0.065);
    if (style === 'four') {
      g.board(h.x, (my + 0.065 + by + H - st) / 2, z, m, by + H - st - my - 0.065, t, { color: c });
      panel(ax + st, my + 0.065, h.x - m / 2, by + H - st); panel(h.x + m / 2, my + 0.065, bx - st, by + H - st);
    } else light(k, ax + st - 0.01, my + 0.055, bx - st + 0.01, by + H - st + 0.01, z, 2, style === 'glazed' ? 3 : 2, c, win, { stile: 0.02 });
    fine.finish(METAL).box(h.x, my, z + t / 2 + 0.004, 0.2, 0.05, 0.008, { color: C.brass, bevel: 0.003 });
  }
  const kx = style === 'double' ? h.x + 0.045 : hand > 0 ? bx - 0.06 : ax + 0.06, m = k.trim(METAL, true);
  m.sphere(kx, y0 + 1.02, z + t / 2 + 0.045, 0.027, 0.027, 0.02, 10, 6, C.brass);
  m.cyl2([kx, y0 + 1.02, z + t / 2], [kx, y0 + 1.02, z + t / 2 + 0.04], 0.011, C.brass);
  m.box(kx, y0 + 1.0, z + t / 2 + 0.003, 0.05, 0.2, 0.006, { color: C.brass, bevel: 0.002 });
  // threshold
  k.dressed().box(h.x, y0 - 0.03, -r / 2 + 0.06, h.w + 0.1, 0.085, r + 0.16, { color: C.quoin, bevel: 0.012 });
  const dress = o.dress ?? 'casing';
  if (dress === 'casing') {
    const w = 0.12;
    g.finish(PAINT).board(x0 - w / 2 + 0.01, (y0 + y1) / 2, 0.014, w, h.h, 0.028, { color: o.trim }); g.board(x1 + w / 2 - 0.01, (y0 + y1) / 2, 0.014, w, h.h, 0.028, { color: o.trim });
    g.board(h.x, y1 + w / 2, 0.017, h.w + 2 * w, w + 0.02, 0.034, { color: o.trim });
    fine.finish(PAINT).board(h.x, y1 + w + 0.025, 0.042, h.w + 2 * w + 0.08, 0.034, 0.085, { color: o.trim });
  } else if (dress === 'stone') k.dressed().box(h.x, y1 + 0.13, -0.1, h.w + 0.56, 0.26, 0.25, { color: o.stone ?? C.quoin, bevel: 0.014 });
  else if (dress === 'beam') k.trim(BARE).board(h.x, y1 + 0.11, -0.09, h.w + 0.5, 0.22, 0.22, { color: C.darkTimber, bevel: 0.016 });
}

/** Dressed corner stones, long and short by turns. The corner is at (x, z) of the building frame; sx, sz point out of it. */
export function quoins(k: Kit, x: number, z: number, sx: 1 | -1, sz: 1 | -1, y0: number, y1: number, c: RGB = C.quoin): void {
  const g = k.dressed();
  let y = y0, i = Math.floor(k.rnd() * 2);
  while (y < y1 - 0.08) {
    const h = Math.min(y1 - y, 0.2 + k.rnd() * 0.12), a = i % 2 ? 0.44 + k.rnd() * 0.12 : 0.26 + k.rnd() * 0.06, b = i % 2 ? 0.25 + k.rnd() * 0.06 : 0.42 + k.rnd() * 0.12, p = 0.018 + k.rnd() * 0.014;
    g.box(x + sx * (p - a / 2), y + h / 2, z + sz * (p - b / 2), a, h - 0.012, b, { color: shade(c, 0.86 + 0.26 * k.rnd()), bevel: 0.014, skip: ['ny'] });
    y += h; i++;
  }
}

/** Corner board of a timber house: two boards meeting at the corner. */
export function cornerBoard(k: Kit, x: number, z: number, sx: 1 | -1, sz: 1 | -1, y0: number, y1: number, c: RGB): void {
  const g = k.trim(PAINT), w = 0.11, t = 0.03, h = y1 - y0, m = (y0 + y1) / 2;
  g.board(x + sx * t / 2, m, z + sz * (t - w / 2), t, h, w, { color: c, grain: 'y' });
  g.board(x - sx * (w / 2 + 0.001), m, z + sz * t / 2, w, h, t, { color: c, grain: 'y' });
}

/** Upright battens over the joints of a boarded wall. The joints are set by the board pattern, which is fixed in the scene. */
export function battens(k: Kit, x0: number, x1: number, y0: number, top: (x: number) => number, holes: readonly Hole[], c: RGB, finish = PAINT): void {
  // the pattern measures along the wall's own +x from the scene origin
  const o = k.at(0, 0, 0), u = k.at(1, 0, 0).sub(o), q0 = o.x * u.x + o.z * u.z, P = 0.28, g = k.trim(finish);
  for (let n = Math.ceil((q0 + x0 + 0.05) / P); n * P - q0 < x1 - 0.05; n++) {
    const x = n * P - q0;
    let from = y0;
    const cut = holes.filter((h) => Math.abs(x - h.x) < h.w / 2 + 0.12).sort((a, b) => a.y - b.y);
    const run = (a: number, b: number): void => { if (b - a > 0.05) g.board(x, (a + b) / 2, 0.011, 0.045, b - a, 0.022, { color: shade(c, 0.96 + 0.08 * k.rnd()), bevel: 0.006, grain: 'y' }); };
    for (const h of cut) { run(from, h.y - 0.05); from = h.y + h.h + 0.1; }
    run(from, top(x));
  }
}

/** Squared stone stack with a corbelled head and clay pots, standing at (x, z) of the current frame. */
export function chimney(k: Kit, x: number, z: number, y0: number, y1: number, w: number, d: number, pots: number, o: { color?: RGB; roofY?: (dx: number, dz: number) => number; smoke?: boolean } = {}): P3[] {
  const c = o.color ?? C.schist, tops: P3[] = [];
  k.frame(x, 0, z);
  for (let i = 0; i < 4; i++) {
    const L = i % 2 ? d : w, out = i % 2 ? w / 2 : d / 2;
    k.frame(0, 0, 0, (i * Math.PI) / 2).frame(0, 0, out);
    wall(k, [[-L / 2, y0], [L / 2, y0], [L / 2, y1], [-L / 2, y1]], { mat: 'stone', color: c, ys: [y1 - 0.5, y0 + 0.6] });
    k.pop().pop();
  }
  const g = k.dressed();
  g.box(0, y1 - 0.36, 0, w + 0.09, 0.1, d + 0.09, { color: shade(c, 1.08), bevel: 0.012 });
  g.box(0, y1 + 0.02, 0, w + 0.13, 0.12, d + 0.13, { color: shade(c, 1.12), bevel: 0.016 });
  g.box(0, y1 + 0.105, 0, w + 0.02, 0.07, d + 0.02, { color: shade(c, 0.85), bevel: 0.02 });
  const t = k.trim(METAL), n = Math.max(1, pots);
  for (let i = 0; i < pots; i++) {
    const px = pots > 1 ? (i - (n - 1) / 2) * Math.min(0.34, (w - 0.2) / (n - 1)) : 0, h = 0.36 + (i % 2) * 0.07;
    k.trim(PAINT).lathe(px, y1 + 0.12, 0, [[0.12, 0], [0.125, 0.05], [0.1, 0.09], [0.088, h * 0.8], [0.105, h * 0.86], [0.11, h], [0.075, h], [0.07, h - 0.12]], k.level > 1 ? 14 : 9, shade(C.terracotta, 0.85 + 0.25 * k.rnd()));
    tops.push(k.at(px, y1 + 0.12 + h, 0).toArray());
  }
  // lead dressed over the slates where the stack comes through
  if (o.roofY) {
    const f = 0.13, r = o.roofY, e = 0.012, hw = w / 2 + e, hd = d / 2 + e;
    const p = (dx: number, dz: number, up: number): P3 => [dx, r(dx, dz) + up, dz];
    for (const [ax, az, bx, bz] of [[-hw, hd, hw, hd], [hw, hd, hw, -hd], [hw, -hd, -hw, -hd], [-hw, -hd, -hw, hd]]) {
      const nx = az === bz ? 0 : Math.sign(ax), nz = az === bz ? Math.sign(az) : 0;
      t.finish(METAL).quad(p(ax, az, -0.02), p(bx, bz, -0.02), p(bx, bz, f), p(ax, az, f), C.lead, [nx, 0, nz]);
      t.quad([ax + nx * 0.1, r(ax + nx * 0.1, az + nz * 0.1) + 0.014, az + nz * 0.1], [bx + nx * 0.1, r(bx + nx * 0.1, bz + nz * 0.1) + 0.014, bz + nz * 0.1], p(bx, bz, 0.03), p(ax, az, 0.03), C.lead, [0, 1, 0]);
    }
  }
  if (o.smoke !== false) k.smokes.push(tops[0] ?? k.at(0, y1 + 0.2, 0).toArray());
  k.pop();
  return tops;
}

/** Stone steps going down along +z from the edge at z = 0: `n` risers from y1 to y0, `w` wide. */
export function steps(k: Kit, x: number, y1: number, y0: number, w: number, o: { tread?: number; n?: number; mat?: 'stone' | 'timber'; color?: RGB; z?: number } = {}): void {
  const H = y1 - y0, n0 = o.n ?? Math.max(1, Math.round(H / 0.17)), t = o.tread ?? 0.31, h = H / n0, z0 = o.z ?? 0;
  const ground = (z: number): number => { const p = k.at(x, 0, z); return landHeight(p.x, p.z) - p.y; };
  // on a slope the foot of a long flight lies lower than where the drop was measured: carry on until it meets the land
  let n = n0;
  if (n0 > 3) while (n < n0 + 8 && y1 - h * (n - 1) - ground(z0 + t * n) > h * 1.2) n++;
  for (let i = 0; i < n; i++) {
    const y = y1 - h * i, z = z0 + t * i;
    if (o.mat === 'timber') {
      const g = k.trim(BARE);
      for (const q of [0.25, 0.75]) g.board(x, y - 0.022, z + t * q, w, 0.044, t / 2 - 0.006, { color: shade(o.color ?? C.timber, 0.9 + 0.2 * k.rnd()), grain: 'x' });
      g.board(x, y - h / 2 - 0.02, z + 0.02, w - 0.06, h - 0.03, 0.022, { color: shade(o.color ?? C.timber, 0.8), grain: 'x' });
    } else {
      const m = Math.max(1, Math.round(w / 0.75)), c = o.color ?? C.quoin;
      if (n > 3) {
        // a long flight: slab treads on a built-up stair
        for (let j = 0; j < m; j++) k.dressed().box(x - w / 2 + (w * (j + 0.5)) / m, y - 0.04, z + t / 2 + 0.01 + (k.rnd() - 0.5) * 0.012, w / m - 0.008, 0.08, t + 0.05, { color: shade(c, 0.9 + 0.18 * k.rnd()), bevel: 0.014 });
        const s = k.on('stone').finish(0), a = x - w / 2 + 0.03, b = x + w / 2 - 0.03, lo = Math.min(y0, ground(z + t)) - 0.35, zf = z + t;
        s.quad([a, y - h - 0.05, zf], [b, y - h - 0.05, zf], [b, y - 0.07, zf], [a, y - 0.07, zf], C.schist, [0, 0, 1], NO_UV);
        s.quad([b, lo, z], [b, lo, zf], [b, y - 0.07, zf], [b, y - 0.07, z], C.schist, [1, 0, 0], NO_UV);
        s.quad([a, lo, z], [a, lo, zf], [a, y - 0.07, zf], [a, y - 0.07, z], C.schist, [-1, 0, 0], NO_UV);
        k.floor(x, z + t / 2, w / 2, t / 2 + 0.02, y);
        continue;
      }
      for (let j = 0; j < m; j++) k.dressed().box(x - w / 2 + (w * (j + 0.5)) / m, (y + y0) / 2 - 0.15, z + t / 2 + (k.rnd() - 0.5) * 0.012, w / m - 0.008, y - y0 + 0.3, t + 0.03, { color: shade(c, 0.9 + 0.18 * k.rnd()), bevel: 0.016, skip: ['ny'] });
    }
    k.floor(x, z + t / 2, w / 2, t / 2 + 0.02, y);
  }
  if (o.mat === 'timber') for (const s of [-1, 1]) k.trim(BARE).stick([x + s * (w / 2 - 0.03), y1 - h * 0.5 - 0.1, z0], [x + s * (w / 2 - 0.03), y1 - h * n - 0.02, z0 + t * n], 0.045, 0.24, shade(o.color ?? C.timber, 0.8));
}

const NO_UV = [0, 0, 0, 0, 0, 0, 0, 0] as const;

/** Planked floor over [x0, x1] x [z0, z1] with its top at y, boards running along `along`. */
export function deck(k: Kit, x0: number, x1: number, z0: number, z1: number, y: number, along: 'x' | 'z', c: RGB = C.timber, w = 0.14, near = false): void {
  const g = k.trim(BARE, near), A = along === 'x' ? z0 : x0, B = along === 'x' ? z1 : x1, n = Math.max(1, Math.round((B - A) / w)), p = (B - A) / n;
  const e0 = along === 'x' ? x0 : z0, e1 = along === 'x' ? x1 : z1;
  for (let i = 0; i < n; i++) {
    const m = A + p * (i + 0.5), a = e0 + k.rnd() * 0.012, b = e1 - k.rnd() * 0.012, col = shade(c, 0.82 + 0.34 * k.rnd()), yy = y - 0.018 + (k.rnd() - 0.5) * 0.003;
    if (along === 'x') g.plank([a, yy, m], [b, yy, m], p - 0.007, 0.036, col); else g.plank([m, yy, a], [m, yy, b], p - 0.007, 0.036, col);
  }
}

/** Balustrade from a to b (deck level): posts, two rails and square balusters. */
export function railing(k: Kit, a: P3, b: P3, c: RGB, o: { h?: number; gap?: number; posts?: number; style?: 'square' | 'cross' | 'slat'; finish?: number } = {}): void {
  const h = o.h ?? 1, L = Math.hypot(b[0] - a[0], b[2] - a[2]), n = Math.max(1, Math.round(L / (o.posts ?? 1.8))), fin = o.finish ?? PAINT, g = k.trim(fin), s = k.trim(fin, true);
  const at = (t: number, y: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + y, a[2] + (b[2] - a[2]) * t];
  for (let i = 0; i <= n; i++) {
    const p = at(i / n, 0);
    g.finish(fin).stick(p, [p[0], p[1] + h + 0.06, p[2]], 0.09, 0.09, c, 0.01);
    s.finish(fin).box(p[0], p[1] + h + 0.075, p[2], 0.12, 0.03, 0.12, { color: c, bevel: 0.01 });
  }
  g.stick(at(0, h), at(1, h), 0.085, 0.045, c, 0.012);
  g.stick(at(0, 0.12), at(1, 0.12), 0.05, 0.05, c);
  if (o.style === 'cross') for (let i = 0; i < n; i++) { g.stick(at(i / n, 0.14), at((i + 1) / n, h - 0.03), 0.035, 0.05, c); g.stick(at(i / n, h - 0.03), at((i + 1) / n, 0.14), 0.034, 0.05, c); }
  else {
    const gap = o.gap ?? 0.115, m = Math.floor(L / gap);
    for (let i = 1; i < m; i++) { const p = at(i / m, 0.13); s.finish(fin).stick(p, [p[0], p[1] + h - 0.14, p[2]], o.style === 'slat' ? 0.07 : 0.032, o.style === 'slat' ? 0.018 : 0.032, c, 0.004); }
  }
  // people stop at the rail
  const mx = (a[0] + b[0]) / 2, mz = (a[2] + b[2]) / 2, yaw = Math.atan2(-(b[2] - a[2]), b[0] - a[0]);
  k.frame(mx, a[1], mz, yaw).block(0, 0, L / 2, 0.06, -0.2, h);
  k.pop();
}

/** Lettering on a board of its own: centre (x, y), width w, the board's back at z. */
export function sign(k: Kit, name: SignName, x: number, y: number, z: number, w: number, o: { frame?: RGB; bare?: boolean; both?: boolean } = {}): void {
  const { uv, aspect } = signUv(name), h = w * aspect, t = o.bare ? 0 : 0.028;
  if (!o.bare) k.trim(PAINT).board(x, y, z + t / 2, w + 0.03, h + 0.03, t, { color: o.frame ?? C.charcoal, bevel: 0.006, grain: 'x' });
  const g = k.near('sign'), q = z + t + 0.0025, q2 = z - 0.0025;
  g.quad([x - w / 2, y - h / 2, q], [x + w / 2, y - h / 2, q], [x + w / 2, y + h / 2, q], [x - w / 2, y + h / 2, q], WHITE, undefined, [uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]]);
  if (o.both) g.quad([x + w / 2, y - h / 2, q2], [x - w / 2, y - h / 2, q2], [x - w / 2, y + h / 2, q2], [x + w / 2, y + h / 2, q2], WHITE, undefined, [uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]]);
}
