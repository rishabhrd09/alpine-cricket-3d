// Roofs with a thickness: covering, boarded soffit, fascia, bargeboards, ridge, half-round gutters and downpipes.
// A roof is made one slope at a time, in a frame with the ridge along x at z = 0 and the slope falling towards +z.
import { shade } from './geo.ts';
import type { P3, RGB } from './geo.ts';
import { BARE, METAL, PAINT } from './village-kit.ts';
import type { Kit } from './village-kit.ts';
import { C, wall, windowIn } from './village-house.ts';
import type { WindowOpts } from './village-house.ts';

export interface SlopeOpts {
  /** wall to wall along the ridge; ridge to wall */
  len: number; run: number;
  /** height of the wall head the rafters sit on, rise over run */
  y: number; rise: number;
  eave: number; rake: number;
  mat: 'slate' | 'iron'; color: RGB; trim: RGB;
  /** depth of the roof build-up, measured plumb */
  deep?: number;
  /** bargeboards at -x and +x: absent where the end dies into another roof */
  ends?: readonly [boolean, boolean];
  barge?: 'plain' | 'drops';
  gutter?: RGB | null;
  /** x of each downpipe and the ground there */
  pipes?: readonly (readonly [number, number])[];
  rafters?: boolean;
  /** boards under the eaves, when not painted to match the trim */
  soffit?: RGB;
}
const COVER = 0.032;

/** Height of the finished roof surface above the frame at distance z from the ridge. */
export const roofTop = (o: SlopeOpts, z: number): number => o.y + (o.run - Math.abs(z)) * o.rise + (o.deep ?? 0.16);

export function slope(k: Kit, o: SlopeOpts): void {
  const T = o.deep ?? 0.16, tp = o.rise, X = o.len / 2 + o.rake, ends = o.ends ?? [true, true], ze = o.run + o.eave, cosp = 1 / Math.hypot(1, tp);
  const xa = ends[0] ? -X : -o.len / 2, xb = ends[1] ? X : o.len / 2, ga = ends[0] ? xa - 0.03 : xa, gb = ends[1] ? xb + 0.03 : xb;
  const under = (z: number): number => o.y + (o.run - z) * tp, top = (z: number): number => under(z) + T, zc = ze + 0.045;
  const g = k.on(o.mat), paint = k.trim(PAINT), sof = o.soffit ?? shade(o.trim, 0.92);
  g.quad([ga, top(zc), zc], [gb, top(zc), zc], [gb, top(0), 0], [ga, top(0), 0], o.color);
  const edge = shade(o.color, 0.62);
  g.quad([ga, top(zc) - COVER, zc], [gb, top(zc) - COVER, zc], [gb, top(zc), zc], [ga, top(zc), zc], edge, [0, 0, 1]);
  g.quad([ga, top(zc) - COVER, zc], [gb, top(zc) - COVER, zc], [gb, top(ze - 0.03) - COVER, ze - 0.03], [ga, top(ze - 0.03) - COVER, ze - 0.03], edge, [0, -1, 0]);
  for (const [on, x, s] of [[ends[0], ga, -1], [ends[1], gb, 1]] as [boolean, number, number][]) {
    if (!on) continue;
    g.quad([x, top(zc) - COVER, zc], [x, top(zc), zc], [x, top(0), 0], [x, top(0) - COVER, 0], edge, [s, 0, 0]);
    g.quad([x, top(zc) - COVER, zc], [x - s * 0.05, top(zc) - COVER, zc], [x - s * 0.05, top(0) - COVER, 0], [x, top(0) - COVER, 0], edge, [0, -1, 0]);
    // bargeboard, its head just under the covering
    const h = 0.2, xm = x - s * 0.047, c = (z: number): number => top(z) - COVER - h / 2 / cosp;
    paint.stick([xm, c(-0.02), -0.02], [xm, c(ze + 0.012), ze + 0.012], 0.03, h, o.trim, 0.007, [0, 1, 0]);
    k.trim(PAINT, true).stick([xm + s * 0.021, c(0) + 0.07 / cosp, 0], [xm + s * 0.021, c(ze + 0.01) + 0.07 / cosp, ze + 0.01], 0.016, 0.045, shade(o.trim, 1.04), 0.005);
    if (o.barge === 'drops') {
      const n = Math.round((ze / cosp) / 0.17), f = k.trim(PAINT, true);
      for (let i = 0; i < n; i++) { const z = ((i + 0.5) / n) * ze; f.box(xm, c(z) - h / 2 / cosp - 0.012, z, 0.024, 0.085, 0.085, { color: o.trim, bevel: 0.004, pitch: Math.PI / 4 + Math.atan(tp) }); }
    }
    // boards under the rake
    const inner = s > 0 ? o.len / 2 - 0.01 : -o.len / 2 + 0.01;
    paint.finish(PAINT).quad([inner, under(o.run), o.run], [x - s * 0.06, under(o.run), o.run], [x - s * 0.06, under(0), 0], [inner, under(0), 0], shade(sof, 0.62), [0, -1, 0]);
  }
  // eaves: soffit, fascia, rafter feet
  paint.finish(PAINT).quad([xa, under(o.run - 0.02), o.run - 0.02], [xb, under(o.run - 0.02), o.run - 0.02], [xb, under(ze), ze], [xa, under(ze), ze], shade(sof, 0.6), [0, -1, 0]);
  const fh = T - COVER + 0.035;
  paint.board((xa + xb) / 2, under(ze) - 0.035 + fh / 2, ze - 0.012, xb - xa - 0.02, fh, 0.026, { color: o.trim, grain: 'x' });
  if (o.rafters ?? true) {
    const f = k.trim(PAINT, true), n = Math.round((xb - xa) / 0.62), c = shade(sof, 0.72);
    for (let i = 0; i <= n; i++) { const x = xa + 0.08 + ((xb - xa - 0.16) * i) / n; f.stick([x, under(o.run - 0.06) - 0.045, o.run - 0.06], [x, under(ze - 0.03) - 0.045, ze - 0.03], 0.048, 0.085, c, 0.004); }
  }
  if (o.mat === 'slate' && k.level > 0) {
    // the lowest course as separate slates: the eaves line of a real roof is never ruled
    const f = k.near('slate'), n = Math.round((gb - ga) / 0.235), w = (gb - ga) / n;
    for (let i = 0; i < n; i++) {
      const x = ga + w * (i + 0.5), out = 0.014 + k.rnd() * 0.022, z = zc + out - 0.11, tilt = Math.atan(tp) - 0.03 + (k.rnd() - 0.5) * 0.02;
      f.box(x, top(z) + 0.016, z, w - 0.006, 0.013, 0.235, { color: shade(o.color, 0.72 + 0.5 * k.rnd()), pitch: tilt, roll: (k.rnd() - 0.5) * 0.014, skip: ['nz'] });
    }
  }
  if (o.gutter !== null) gutter(k, xa - 0.02, xb + 0.02, top(ze) - COVER - 0.055, ze + 0.062, o.gutter ?? shade(o.trim, 0.9), o.run, o.pipes ?? []);
}

/** Half-round gutter on brackets, with swan-necked downpipes back to the wall at z = zw. */
function gutter(k: Kit, x0: number, x1: number, y: number, z: number, c: RGB, zw: number, pipes: readonly (readonly [number, number])[]): void {
  const g = k.trim(METAL), r = 0.06, n = k.level > 1 ? 7 : 4, dark = shade(c, 0.55);
  for (let i = 0; i < n; i++) {
    const a = Math.PI * (i / n), b = Math.PI * ((i + 1) / n), ca = Math.cos(a), sa = -Math.sin(a), cb = Math.cos(b), sb = -Math.sin(b);
    const A: P3 = [x0, y + sa * r, z + ca * r], B: P3 = [x1, y + sa * r, z + ca * r], D: P3 = [x0, y + sb * r, z + cb * r], E: P3 = [x1, y + sb * r, z + cb * r];
    const na: P3 = [0, sa, ca], nb: P3 = [0, sb, cb], ma: P3 = [0, -sa, -ca], mb: P3 = [0, -sb, -cb];
    g.triN(D, E, B, nb, nb, na, c); g.triN(D, B, A, nb, na, na, c);
    g.triN(A, B, E, ma, ma, mb, dark); g.triN(A, E, D, ma, mb, mb, dark);
    for (const [x, s] of [[x0, -1], [x1, 1]]) { const p: P3 = [x, y, z], u: P3 = [x, y + sa * r, z + ca * r], v: P3 = [x, y + sb * r, z + cb * r]; if (s > 0) g.tri(p, u, v, c); else g.tri(p, v, u, c); }
  }
  g.stick([x0, y + 0.002, z + r], [x1, y + 0.002, z + r], 0.014, 0.014, c, 0);
  const f = k.trim(METAL, true);
  for (let x = x0 + 0.25; x < x1 - 0.1; x += 0.95) f.tube([[x, y + 0.02, z - r - 0.012], [x, y - r * 0.72, z - r * 0.72], [x, y - r - 0.006, z], [x, y - r * 0.72, z + r * 0.72], [x, y + 0.012, z + r + 0.008]], 0.007, 4, shade(c, 0.8));
  for (const [x, y0] of pipes) {
    const w = zw + 0.075, d = k.trim(METAL);
    d.tube([[x, y - r + 0.01, z], [x, y - 0.13, z], [x, y - 0.13 - (z - w) * 0.75, w], [x, y - 0.3 - (z - w) * 0.75, w], [x, y0 + 0.24, w], [x, y0 + 0.13, w + 0.012], [x, y0 + 0.05, w + 0.11]], 0.034, k.level > 1 ? 9 : 6, c);
    for (let h = y0 + 0.6; h < y - 0.5; h += 1.35) f.box(x, h, w - 0.03, 0.12, 0.032, 0.05, { color: c, bevel: 0.004 });
  }
}

export interface GableOpts extends SlopeOpts { ridge?: RGB; finial?: boolean; /** which slopes to make: +z, -z */ sides?: readonly [boolean, boolean]; pipesBack?: readonly (readonly [number, number])[] }
/** Both slopes, the ridge, and what decorates the gable ends. */
export function gable(k: Kit, o: GableOpts): void {
  const sides = o.sides ?? [true, true], ends = o.ends ?? [true, true];
  if (sides[0]) slope(k, o);
  if (sides[1]) { k.frame(0, 0, 0, Math.PI); slope(k, { ...o, ends: [ends[1], ends[0]], pipes: o.pipesBack ?? [] }); k.pop(); }
  const T = o.deep ?? 0.16, y = o.y + o.run * o.rise + T, xa = ends[0] ? -o.len / 2 - o.rake - 0.045 : -o.len / 2, xb = ends[1] ? o.len / 2 + o.rake + 0.045 : o.len / 2, c = o.ridge ?? (o.mat === 'iron' ? o.color : C.lead);
  const g = k.trim(METAL), cosp = 1 / Math.hypot(1, o.rise), sinp = o.rise * cosp, wing = 0.155, h = 0.024;
  const n = o.mat === 'iron' ? 1 : Math.round((xb - xa) / 0.42), p = (xb - xa) / n;
  for (let i = 0; i < n; i++) {
    const a = xa + p * i + (n > 1 ? 0.004 : 0), b = xa + p * (i + 1) - (n > 1 ? 0.004 : 0), lift = n > 1 ? h + k.rnd() * 0.007 : 0.014, col = n > 1 ? shade(c, 0.8 + 0.36 * k.rnd()) : c;
    for (const s of [1, -1]) {
      const zo = wing * cosp * s, yo = y - wing * sinp + lift, e: P3 = [0, cosp, sinp * s];
      g.quad([a, y + lift, 0], [b, y + lift, 0], [b, yo, zo], [a, yo, zo], col, e);
      g.quad([a, yo, zo], [b, yo, zo], [b, yo - lift, zo], [a, yo - lift, zo], shade(col, 0.7), [0, 0, s]);
      g.quad([a, y + lift, 0], [a, yo, zo], [a, yo - lift, zo], [a, y - 0.01, 0], shade(col, 0.6), [-1, 0, 0]);
      g.quad([b, y + lift, 0], [b, yo, zo], [b, yo - lift, zo], [b, y - 0.01, 0], shade(col, 0.6), [1, 0, 0]);
    }
  }
  if (n === 1) g.beam([xa, y + 0.028, 0], [xb, y + 0.028, 0], 0.03, 8, c);
  if (o.finial) for (const [on, x, s] of [[ends[0], xa, 1], [ends[1], xb, -1]] as [boolean, number, number][]) {
    if (!on) continue;
    const xf = x + s * 0.07, f = k.trim(PAINT);
    f.stick([xf, y - 0.75, 0], [xf, y + 0.3, 0], 0.06, 0.06, o.trim, 0.01);
    f.finish(PAINT).lathe(xf, y + 0.3, 0, [[0.03, 0], [0.045, 0.02], [0.022, 0.05], [0.05, 0.11], [0.03, 0.17], [0, 0.3]], 8, o.trim);
    const yc = y - 0.52, half = 0.52 / o.rise - 0.02;
    f.stick([xf, yc, -half], [xf, yc, half], 0.04, 0.075, o.trim);
  }
}

export interface DormerOpts { w: number; h: number; x: number; /** distance of its face from the main ridge */ z: number; rise: number; mat: 'weatherboard' | 'boards' | 'stone'; color: RGB; win: WindowOpts; cols?: number }
/** Gabled dormer standing on a slope; call in the frame of that slope. */
export function dormer(k: Kit, main: SlopeOpts, d: DormerOpts): void {
  const y0 = roofTop(main, d.z) - 0.05, y1 = y0 + d.h, hw = d.w / 2, yt = y1 + hw * d.rise, back = (d.h + 0.05) / main.rise;
  k.frame(d.x, 0, d.z);
  const hole = { x: 0, y: y0 + 0.2, w: d.w - 0.42, h: d.h - 0.27 };
  wall(k, [[-hw, y0], [hw, y0], [hw, y1], [0, yt], [-hw, y1]], { mat: d.mat, color: d.color, holes: [hole], reveal: 0.08, lining: d.win.trim });
  windowIn(k, hole, { ...d.win, reveal: 0.08, kind: 'casement', cols: d.cols ?? 1, rows: 2 });
  for (const s of [-1, 1]) {
    k.on(d.mat).tri(...(s > 0 ? [[hw, y0, 0], [hw, y1, -back], [hw, y1, 0]] : [[-hw, y0, 0], [-hw, y1, 0], [-hw, y1, -back]]) as [P3, P3, P3], d.color);
    k.trim(PAINT).board(s * (hw - 0.03), (y0 + y1) / 2, 0.012, 0.1, d.h, 0.03, { color: d.win.trim, grain: 'y' });
  }
  // lead apron where it meets the main slope
  k.trim(METAL).quad([-hw - 0.06, y0 + 0.13, 0.016], [hw + 0.06, y0 + 0.13, 0.016], [hw + 0.06, y0 - 0.16 * main.rise + 0.07, 0.16], [-hw - 0.06, y0 - 0.16 * main.rise + 0.07, 0.16], C.lead, [0, 0.5, 1]);
  const depth = (yt - y0) / main.rise + 0.25;
  k.frame(0, 0, 0.22 - depth / 2, -Math.PI / 2);
  gable(k, { len: depth, run: hw, y: y1, rise: d.rise, eave: 0.13, rake: 0, mat: main.mat, color: main.color, trim: d.win.trim, deep: 0.09, ends: [false, true], gutter: null, rafters: false });
  k.pop().pop();
}

/** Chamfered post with a base block and two curved brackets under a beam running along x. */
export function post(k: Kit, x: number, z: number, y0: number, y1: number, c: RGB, o: { w?: number; finish?: number; brackets?: readonly (-1 | 1)[]; base?: boolean } = {}): void {
  const w = o.w ?? 0.12, f = o.finish ?? PAINT, g = k.trim(f), n = k.trim(f, true);
  g.board(x, (y0 + y1) / 2, z, w, y1 - y0, w, { color: c, bevel: 0.016, grain: 'y' });
  if (o.base ?? true) { n.finish(f).box(x, y0 + 0.09, z, w + 0.045, 0.18, w + 0.045, { color: c, bevel: 0.012 }); n.box(x, y1 - 0.03, z, w + 0.04, 0.05, w + 0.04, { color: c, bevel: 0.01 }); }
  for (const s of o.brackets ?? []) {
    const m = 5, R = 0.34;
    for (let i = 0; i < m; i++) {
      const a = (i / m) * Math.PI / 2, b = ((i + 1) / m) * Math.PI / 2;
      n.finish(f).stick([x + s * (w / 2 + R * (1 - Math.cos(a))), y1 - R + R * Math.sin(a) - 0.03, z], [x + s * (w / 2 + R * (1 - Math.cos(b))), y1 - R + R * Math.sin(b) - 0.03, z], 0.032, 0.055, c, 0.006, [0, 1, 0.001]);
    }
  }
}
