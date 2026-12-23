// What stands in the water: the boathouse on its piles with one door open and a boat on the slip, and the jetty.
import { rgb, shade } from './geo.ts';
import type { P3, RGB } from './geo.ts';
import { LAKE, SITE } from './site-plan.ts';
import type { Placement } from './site-plan.ts';
import { landHeight } from './terrain-height.ts';
import { BARE, METAL, PAINT, ROPE, VARNISH } from './village-kit.ts';
import type { Kit } from './village-kit.ts';
import { C, deck, sign } from './village-house.ts';
import type { WindowOpts } from './village-house.ts';
import { barrel, bench, crate, lampPost, lifebuoy } from './village-props.ts';
import { gable } from './village-roof.ts';
import type { GableOpts } from './village-roof.ts';
import { closeLot, door, onSide, openLot, shell, wallLamp, win } from './village-shell.ts';
import { rowingBoat } from './village-boats.ts';

const WET = rgb('#6d6251'), PILE = rgb('#7d6f5b'), GREY = rgb('#a2967f'), BARN = rgb('#6d2f28');

/** Driven pile: bleached at the head, dark and green where the lake keeps it wet. */
function pile(k: Kit, x: number, z: number, top: number, foot: number, r = 0.12, cap = true): void {
  const g = k.trim(BARE), w = LAKE.y - k.at(0, 0, 0).y, lean = (k.rnd() - 0.5) * 0.05, at = (y: number): P3 => [x + lean * (y - top) * 0.3, y, z + lean * (y - top) * 0.2], c = shade(PILE, 0.9 + 0.2 * k.rnd());
  const wet = w + 0.16, green = rgb('#3d4433');
  g.log(at(wet), at(top), r, 9, c, r * 0.96);
  g.log(at(Math.max(foot, w - 0.5)), at(wet), r * 1.01, 9, green, r);
  if (foot < w - 0.5) g.log(at(foot), at(w - 0.5), r * 1.02, 7, shade(green, 0.7), r * 1.01);
  if (cap) { g.lathe(x, top, z, [[r * 0.98, 0], [r * 0.93, 0.022], [0, 0.03]], 9, shade(c, 1.05)); k.trim(METAL, true).cyl(x, top - 0.1, top - 0.05, z, r * 1.03, r * 1.03, 9, rgb('#3b332c'), 'none'); }
}
/** Lashing of rope round a post. */
function lashing(k: Kit, x: number, y: number, z: number, r: number, turns = 4): void {
  const p: P3[] = [], n = turns * 9;
  for (let i = 0; i <= n; i++) { const a = (i / 9) * Math.PI * 2; p.push([x + Math.cos(a) * (r + 0.012), y + (i / n) * turns * 0.027, z + Math.sin(a) * (r + 0.012)]); }
  k.trim(ROPE, true).tube(p, 0.013, 5, C.rope);
}

export function jetty(k: Kit): void {
  const s: Placement = SITE.jetty, y = -1.45, L = 24, hw = 1.2, c = Math.cos(s.yaw), n = Math.sin(s.yaw);
  const bed = (u: number, v: number): number => landHeight(s.x + u * c + v * n, s.z - u * n + v * c);
  k.frame(s.x, 0, s.z, s.yaw);
  const mark = k.mark();
  const ramp0 = -9.7, ramp1 = -3.4, y0 = -0.8, rampY = (u: number): number => y0 + ((y - y0) * (u - ramp0)) / (ramp1 - ramp0), t = k.trim(BARE), wood = (): RGB => shade(GREY, 0.78 + 0.4 * k.rnd());
  // planks across, laid with a finger's gap; no two weathered alike
  const lay = (a: number, b: number, v0: number, v1: number, at: (u: number) => number): void => {
    const m = Math.round((b - a) / 0.165), p = (b - a) / m;
    for (let i = 0; i < m; i++) { const u = a + p * (i + 0.5), e = (): number => (k.rnd() - 0.5) * 0.05, yy = at(u) - 0.024 + (k.rnd() - 0.5) * 0.006; t.finish(BARE).plank([u, yy, v0 + e()], [u, yy + (k.rnd() - 0.5) * 0.004, v1 + e()], p - 0.012, 0.048, wood()); }
  };
  lay(ramp0, ramp1, -hw - 0.05, hw + 0.05, rampY);
  lay(ramp1, L - 4.6, -hw - 0.05, hw + 0.05, () => y);
  lay(L - 4.6, L, -3.3, 3.3, () => y);
  k.within((ramp0 + ramp1) / 2, 0, 0, 0, () => k.floor(0, 0, (ramp1 - ramp0) / 2, hw, y0, y));
  k.floor((ramp1 + L - 4.6) / 2, 0, (L - 4.6 - ramp1) / 2, hw + 0.05, y); k.floor(L - 2.3, 0, 2.3, 3.3, y);
  // stringers, cross heads, piles and their bracing
  for (const v of [-0.95, 0, 0.95]) { t.stick([ramp0 + 0.1, y0 - 0.16, v], [ramp1, y - 0.16, v], 0.1, 0.2, shade(PILE, 0.75)); t.stick([ramp1, y - 0.16, v], [L - 0.05, y - 0.16, v], 0.1, 0.2, shade(PILE, 0.75)); }
  for (const v of [-3.1, -2.05, 2.05, 3.1]) t.stick([L - 4.55, y - 0.16, v], [L - 0.05, y - 0.16, v], 0.1, 0.2, shade(PILE, 0.75));
  for (let u = -1.6, i = 0; u < L; u += 3.02, i++) {
    const wide = u > L - 4.7, vs = wide ? [-3.18, -hw + 0.1, hw - 0.1, 3.18] : [-hw - 0.04, hw + 0.04];
    t.finish(BARE).stick([u, y - 0.35, vs[0] - 0.12], [u, y - 0.35, vs[vs.length - 1] + 0.12], 0.16, 0.2, shade(PILE, 0.7));
    for (const v of vs) {
      const end = Math.abs(v) > 1, tall = !wide && i % 2 === 0 && i > 0;
      pile(k, u + 0.18, v * (end ? 1.03 : 1), end && tall ? y + 0.82 : end ? y + 0.03 : y - 0.26, bed(u, v) - 0.3, 0.125, end);
      if (end && tall) lashing(k, u + 0.18, y + 0.5, v * 1.03, 0.125);
    }
    if (bed(u, 0) < LAKE.y - 0.7) { const w = LAKE.y - 0.35; t.finish(BARE).stick([u + 0.05, y - 0.45, vs[0]], [u + 0.05, w, vs[vs.length - 1]], 0.05, 0.16, WET); t.stick([u - 0.02, w, vs[0]], [u - 0.02, y - 0.45, vs[vs.length - 1]], 0.05, 0.16, WET); }
  }
  // kerb timbers on blocks, so that rain and boots go under and boats do not
  const kerb = (a: P3, b: P3): void => { const d = Math.hypot(b[0] - a[0], b[2] - a[2]), m = Math.max(2, Math.round(d / 1.5)); t.finish(BARE).stick([a[0], a[1] + 0.115, a[2]], [b[0], b[1] + 0.115, b[2]], 0.11, 0.11, shade(PILE, 0.95), 0.014); for (let i = 0; i <= m; i++) { const q = i / m; k.trim(BARE, true).box(a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q + 0.03, a[2] + (b[2] - a[2]) * q, 0.12, 0.06, 0.12, { color: shade(PILE, 0.8) }); } };
  for (const e of [-1, 1]) {
    kerb([ramp1 + 0.3, y, e * (hw - 0.05)], [L - 4.7, y, e * (hw - 0.05)]);
    kerb([L - 4.5, y, e * 1.4], [L - 4.5, y, e * 3.2]); kerb([L - 4.4, y, e * 3.2], [L - 0.15, y, e * 3.2]);
  }
  kerb([L - 0.1, y, -3.2], [L - 0.1, y, 0.9]); kerb([L - 0.1, y, 1.7], [L - 0.1, y, 3.2]);
  // rope between the tall piles, hanging a little
  for (const e of [-1, 1]) for (let i = 2; i < 6; i += 2) {
    const a = -1.6 + 3.02 * i + 0.18, b = a + 6.04, q: P3[] = [];
    if (b > L - 4.7) break;
    for (let j = 0; j <= 10; j++) { const f = j / 10; q.push([a + (b - a) * f, y + 0.6 - 0.34 * 4 * f * (1 - f) * 0.8, e * (hw + 0.04) * 1.03]); }
    k.trim(ROPE, true).tube(q, 0.016, 6, C.rope);
    k.block((a + b) / 2, e * (hw + 0.04), (b - a) / 2, 0.08, y - 0.3, y + 0.7);
  }
  // iron ladder where the kerb stops, two rails and rungs going down into the water
  const m = k.trim(METAL), x = L + 0.06;
  for (const v of [1.06, 1.54]) m.finish(METAL).tube([[x - 0.35, y + 0.02, v], [x - 0.34, y + 0.75, v], [x - 0.1, y + 0.9, v], [x + 0.03, y + 0.7, v], [x + 0.04, LAKE.y - 1.3, v]], 0.02, 7, rgb('#5a6165'));
  for (let i = 0; i < 9; i++) m.cyl2([x + 0.04, y - 0.12 - i * 0.28, 1.06], [x + 0.04, y - 0.12 - i * 0.28, 1.54], 0.014, rgb('#5a6165'), 6);
  // lower stage for the rowing boats, four steps down on the south side
  const v0 = hw + 0.12, v1 = v0 + 1.25, low = LAKE.y + 0.42, a = 8.6, b = 14.6;
  lay(a, b, v0, v1, () => low);
  k.floor((a + b) / 2, (v0 + v1) / 2, (b - a) / 2, (v1 - v0) / 2, low);
  for (const v of [v0 + 0.1, v1 - 0.12]) t.finish(BARE).stick([a, low - 0.13, v], [b, low - 0.13, v], 0.08, 0.16, shade(PILE, 0.7));
  for (const u of [a + 0.2, (a + b) / 2, b - 0.2]) pile(k, u, v1 - 0.02, low + (u > a + 1 && u < b - 1 ? 0.04 : 0.62), bed(u, v1) - 0.3, 0.1);
  const st = 4, rise = (y - low) / (st + 1);
  for (let i = 0; i < st; i++) { const u = a - 1.25 + i * 0.32, h = y - rise * (i + 1); t.finish(BARE).board(u, h - 0.025, (v0 + v1) / 2, 0.3, 0.05, v1 - v0 - 0.06, { color: wood(), grain: 'z' }); k.floor(u, (v0 + v1) / 2, 0.17, (v1 - v0) / 2, h); }
  for (const v of [v0 + 0.06, v1 - 0.06]) t.stick([a - 1.5, y - rise - 0.06, v], [a + 0.05, low - 0.1, v], 0.05, 0.2, shade(PILE, 0.8));
  pile(k, a - 1.42, v1 - 0.02, y + 0.03, bed(a - 1.4, v1) - 0.3, 0.1);
  // things people need at the end of a jetty
  k.within(L - 2.6, y, -2.72, 0, () => bench(k, C.timber));
  k.within(L - 0.6, y, -2.6, 0, () => lampPost(k, 2.7, 4.6));
  k.within(6.6, y, -hw + 0.16, 0, () => lampPost(k, 2.5, 4.2));
  k.within(L - 4.25, y, 2.75, Math.PI / 2, () => { k.trim(PAINT).board(0, 0.65, -0.03, 0.09, 1.3, 0.09, { color: C.white }); lifebuoy(k, 0.98); sign(k, 'lifebuoy', 0, 1.42, 0, 0.62); k.block(0, 0, 0.3, 0.12, 0, 1.4); });
  k.within(L - 1.2, y, 2.5, 0.4, () => barrel(k, GREY)); k.within(L - 1.85, y, 2.72, -0.2, () => crate(k)); k.within(L - 1.82, y + 0.28, 2.74, 0.15, () => crate(k, 0.44, 0.24, 0.32));
  // depth board on the outermost pile
  k.within(L - 0.12, LAKE.y - 0.25, 3.36, 0, () => sign(k, 'depth', 0, 0.55, 0.02, 0.17, { frame: C.white }));
  k.trim(ROPE, true).frame3(L - 3.6, y + 0.02, 1.9, (q) => { for (let i = 0; i < 5; i++) q.tube(Array.from({ length: 14 }, (_v, j): P3 => { const r = 0.2 - i * 0.03, f = (j / 14) * Math.PI * 2; return [Math.cos(f) * r, i * 0.006, Math.sin(f) * r]; }), 0.014, 5, C.rope, true); });
  k.occlude(mark, (_x, py, _z, _nx, ny) => (ny < -0.4 ? 0.5 : py < y - 0.06 && py > LAKE.y - 1 ? 0.55 + 0.35 * Math.min(1, Math.max(0, (y - 0.06 - py) / 1.1)) : 1));
  k.place(L - 2, y + 0.9, 0, 3, 'The jetty', 'Twenty-four metres of larch on driven piles. Sixes off the southern gate have been fished out here, twice.');
  k.place((a + b) / 2, low + 0.9, (v0 + v1) / 2, 2.2, 'The lower stage', 'For getting into a rowing boat with dignity. The step is wet by noon.');
  k.pop();
}

export function boathouse(k: Kit): void {
  const s = SITE.boathouse, w = 6.4, d = 8.6, l = openLot(k, s, w, d, -1.92), head = 2.75, rise = 0.78, trim = C.white, wo: WindowOpts = { trim, sash: trim, cols: 2, rows: 2 };
  const water = LAKE.y + 1.92, bay = 3.5, bayH = 2.55, wood = (): RGB => shade(GREY, 0.75 + 0.4 * k.rnd());
  shell(k, {
    w, d, y0: -0.32, head, rise, ridge: 'x', mat: 'boards', color: BARN, trim, battens: shade(BARN, 1.12),
    open: {
      F: [{ hole: { x: 0, y: 0, w: bay, h: bayH }, fill: () => 0 }, win(0, 3.35, 1.0, 1.1, wo)],
      B: [door(-1.5, 1.05, 2.1, { color: BARN, trim, style: 'plank' }), win(1.3, 0.95, 1.1, 1.15, wo), win(0, 3.2, 0.95, 1.05, wo)],
      L: [win(-2.3, 0.95, 1.05, 1.1, wo), win(1.6, 0.95, 1.05, 1.1, wo)], R: [win(-1.7, 0.95, 1.05, 1.1, wo), win(2.2, 0.95, 1.05, 1.1, wo)],
    },
  });
  // inside: boarded walls and roof, dark towards the back
  const t = k.trim(BARE), dim = rgb('#7f6c55'), hw = w / 2 - 0.1, hd = d / 2 - 0.1, peak = head + (w / 2) * rise - 0.1, m2 = k.mark();
  const strip = (a: P3, b: P3, h0: number, h1: number, nn: P3): void => { const L = Math.hypot(b[0] - a[0], b[2] - a[2]), n = Math.round(L / 0.22); for (let i = 0; i < n; i++) { const p = (f: number, y: number): P3 => [a[0] + (b[0] - a[0]) * f, y, a[2] + (b[2] - a[2]) * f], f0 = i / n, f1 = (i + 1) / n - 0.012 / L, u = k.rnd() * 40; t.finish(BARE).quad(p(f0, h0), p(f1, h0), p(f1, h1), p(f0, h1), shade(dim, 0.8 + 0.35 * k.rnd()), nn, [u, 0, u, 0.2, u + h1 - h0, 0.2, u + h1 - h0, 0]); } };
  strip([-hd, 0, -hw], [hd, 0, -hw], 0, head, [0, 0, 1]); strip([-hd, 0, hw], [hd, 0, hw], 0, head, [0, 0, -1]); strip([-hd, 0, -hw], [-hd, 0, hw], 0, peak, [1, 0, 0]);
  strip([hd, 0, -hw], [hd, 0, -bay / 2], 0, head, [-1, 0, 0]); strip([hd, 0, bay / 2], [hd, 0, hw], 0, head, [-1, 0, 0]);
  for (const e of [-1, 1]) t.finish(BARE).quad([-hd, head - 0.05, e * hw], [hd, head - 0.05, e * hw], [hd, peak, 0], [-hd, peak, 0], shade(dim, 0.7), [0, -1, -e * 0.7], [0, 0, 8, 0, 8, 4, 0, 4]);
  for (let u = -hd + 0.9; u < hd; u += 1.75) { t.stick([u, head - 0.08, -hw], [u, head - 0.08, hw], 0.1, 0.18, shade(dim, 0.8)); for (const e of [-1, 1]) t.stick([u, head - 0.05, e * hw], [u, peak - 0.06, 0], 0.09, 0.14, shade(dim, 0.75)); t.stick([u, head, 0], [u, peak - 0.1, 0], 0.09, 0.1, shade(dim, 0.75)); }
  deck(k, -d / 2 + 0.05, d / 2 - 0.05, -w / 2 + 0.1, w / 2 - 0.1, 0, 'x', GREY, 0.16);
  k.floor(0, 0, d / 2, w / 2, 0);
  // oars on their pegs, a bench with a vice, coils of rope, a lamp over it all
  onSide(k, 'L', w, d, () => {
    k.frame(0, 0, -0.14, Math.PI);
    for (let i = 0; i < 6; i++) { const y = 1.25 + i * 0.17, o = k.trim(VARNISH, true), x = -0.6 + (k.rnd() - 0.5) * 0.4, c = shade(C.pale, 0.9 + 0.2 * k.rnd()); o.log([x - 1.35, y, 0.06], [x + 0.75, y, 0.06], 0.024, 7, c, 0.02); o.board(x + 1.02, y, 0.06, 0.62, 0.13, 0.018, { color: i % 2 ? BARN : c }); }
    for (const x of [-1.7, 0.1]) k.trim(BARE, true).board(x, 1.7, 0.03, 0.06, 1.2, 0.05, { color: C.darkTimber });
    k.pop();
  });
  onSide(k, 'R', w, d, () => {
    k.frame(0, 0, -0.14, Math.PI);
    k.trim(BARE).board(-1.2, 0.86, 0.32, 2.2, 0.06, 0.6, { color: C.timber }); for (const x of [-2.2, -0.2]) for (const z of [0.08, 0.56]) k.trim(BARE).board(x, 0.42, z, 0.08, 0.84, 0.08, { color: C.darkTimber });
    for (let i = 0; i < 5; i++) k.trim(PAINT, true).lathe(-2.0 + i * 0.21, 0.89, 0.24, [[0.055, 0], [0.055, 0.12], [0.05, 0.125], [0, 0.125]], 10, [BARN, C.white, C.navy, C.green, C.mustard][i]);
    for (let i = 0; i < 3; i++) k.trim(ROPE, true).frame3(1.2 + i * 0.5, 1.55, 0.08, (q) => { for (let j = 0; j < 4; j++) q.tube(Array.from({ length: 12 }, (_v, n): P3 => { const f = (n / 12) * Math.PI * 2, r = 0.16 + (j % 2) * 0.02; return [Math.cos(f) * r, Math.sin(f) * r * 1.25, j * 0.02]; }), 0.013, 5, C.rope, true); });
    k.pop();
  });
  k.trim(METAL, true).cyl2([1.6, head - 0.1, 0], [1.6, head - 0.42, 0], 0.006, C.black).lathe(1.6, head - 0.58, 0, [[0.19, 0], [0.09, 0.09], [0.04, 0.15], [0, 0.17]], 14, C.green);
  k.near('lamp').sphere(1.6, head - 0.57, 0, 0.05, 0.05, 0.05, 9, 6, rgb('#ffe6b4')); k.light(1.6, head - 0.58, 0, 3.6, 0.9);
  k.occlude(m2, (x) => 0.34 + 0.66 * Math.min(1, Math.max(0, (x + d / 2) / d)) ** 1.5);
  // the boat on the slip, and the rails it runs down on
  const slope = 0.22, foot = d / 2 + 5.4;
  for (const v of [-0.55, 0.55]) k.trim(BARE).stick([d / 2 - 0.1, -0.02, v], [foot, -0.02 - slope * (foot - d / 2), v], 0.15, 0.15, WET, 0.012);
  for (let u = d / 2 + 0.3; u < foot; u += 0.62) k.trim(BARE).stick([u, -0.13 - slope * (u - d / 2), -0.85], [u, -0.13 - slope * (u - d / 2), 0.85], 0.14, 0.1, shade(WET, 0.9), 0.01);
  k.frame(0.9, 0.36, 0.15, 0.02); rowingBoat(k, { hull: C.white, line: BARN, name: 'weka', oars: false }); k.pop();
  for (const u of [-0.5, 2.2]) { k.trim(BARE).board(u, 0.16, 0.15, 0.12, 0.32, 1.1, { color: C.timber, grain: 'z' }); k.block(0.9, 0.15, 2.1, 0.7, 0, 0.9); }
  const roof: GableOpts = { len: d, run: w / 2, y: head, rise, eave: 0.45, rake: 0.55, mat: 'iron', color: rgb('#8d8a84'), trim, soffit: GREY, pipes: [[-4, l.ground(-4, 3.3)]], pipesBack: [[4, l.ground(-4, -3.3)]] };
  gable(k, roof);
  onSide(k, 'F', w, d, () => {
    const g = k.trim(PAINT), f = k.trim(METAL, true);
    for (const e of [-1, 1]) g.board(e * (bay / 2 + 0.06), bayH / 2, 0.014, 0.13, bayH, 0.03, { color: trim });
    g.board(0, bayH + 0.07, 0.016, bay + 0.36, 0.15, 0.034, { color: trim, grain: 'x' });
    // two leaves on strap hinges: one folded right back, the other half open
    const leaf = (W: number): void => {
      const p = k.trim(PAINT), n = 9;
      for (let i = 0; i < n; i++) p.board((W * (i + 0.5)) / n, bayH / 2 + 0.02, 0, W / n - 0.005, bayH - 0.06, 0.03, { color: shade(BARN, 0.95 + 0.12 * k.rnd()), bevel: 0.005 });
      for (const y of [0.22, bayH / 2, bayH - 0.2]) p.board(W / 2, y, 0.026, W - 0.04, 0.14, 0.024, { color: trim, grain: 'x' });
      p.stick([0.06, 0.3, 0.026], [W - 0.06, bayH / 2 - 0.08, 0.026], 0.024, 0.12, trim); p.stick([0.06, bayH / 2 + 0.08, 0.026], [W - 0.06, bayH - 0.28, 0.026], 0.024, 0.12, trim);
      for (const y of [0.22, bayH - 0.2]) k.trim(METAL, true).box(W * 0.3, y, 0.042, W * 0.6, 0.045, 0.008, { color: C.black });
    };
    k.frame(-bay / 2 - 0.02, 0, 0.05, 0); k.frame(0, 0, 0, -2.75); leaf(bay / 2); k.pop().pop();
    k.frame(bay / 2 + 0.02, 0, 0.05, Math.PI); k.frame(0, 0, 0, 1.05); leaf(bay / 2); k.pop().pop();
    // hoist beam over the doors, block and hook
    k.trim(BARE).stick([0, 4.72, -0.2], [0, 4.72, 1.05], 0.13, 0.17, C.darkTimber, 0.014); f.sphere(0, 4.5, 0.9, 0.05, 0.08, 0.05, 8, 6, C.black).cyl2([0, 4.44, 0.9], [0, 3.1, 0.9], 0.008, C.rope).tube([[0, 3.1, 0.9], [0.05, 3.02, 0.9], [0.02, 2.95, 0.9], [-0.04, 2.98, 0.9]], 0.01, 5, C.black);
    sign(k, 'boats', 0, 2.98, 0.03, 2.5, { frame: trim });
    wallLamp(k, -2.25, 2.15); wallLamp(k, 2.25, 2.15);
  });
  // piles and braces under the lake end
  for (const u of [-3.9, -1.3, 1.3, 3.9]) {
    t.finish(BARE).stick([u, -0.28, -w / 2 - 0.05], [u, -0.28, w / 2 + 0.05], 0.2, 0.22, shade(PILE, 0.7));
    for (const v of [-w / 2 + 0.05, 0, w / 2 - 0.05]) pile(k, u, v, -0.38, l.ground(u, v) - 0.4, 0.14, false);
    if (u > 0) t.finish(BARE).stick([u + 0.12, -0.45, -w / 2], [u + 0.12, water - 0.25, 0], 0.06, 0.16, WET).stick([u + 0.12, water - 0.25, 0], [u + 0.12, -0.45, w / 2], 0.06, 0.16, WET);
  }
  for (const v of [-w / 2 + 0.05, w / 2 - 0.05]) t.stick([-d / 2, -0.12, v], [d / 2, -0.12, v], 0.18, 0.2, shade(PILE, 0.75));
  // deck along the side that faces the jetty, and the walkway up to the promenade
  const D = 1.7, x0 = -d / 2 - 0.05, x1 = d / 2 + 1.5;
  onSide(k, 'R', w, d, () => {
    deck(k, -x1, -x0, 0.02, D, -0.03, 'z', GREY, 0.16);
    k.floor((-x1 - x0) / 2, D / 2, (x1 - x0) / 2, D / 2, -0.03);
    for (const z of [0.12, D - 0.12]) k.trim(BARE).stick([-x1, -0.15, z], [-x0, -0.15, z], 0.1, 0.18, shade(PILE, 0.75));
    for (const x of [-x1 + 0.2, -3.2, -0.4, 2.2]) pile(k, x, D - 0.02, x < -3 ? 0.72 : 0.02, l.ground(-x, -w / 2 - D) - 0.3, 0.11);
    for (const [x, z, a] of [[1.2, 0.36, 0.1], [1.75, 0.34, -0.12]]) k.within(x, -0.03, z, a, () => crate(k));
    k.within(-0.3, -0.03, 0.42, 0, () => barrel(k, GREY));
    // oars left standing against the boards
    for (const [x, a] of [[2.7, 0.11], [2.86, 0.07], [3.05, 0.13]]) { const o = k.trim(VARNISH, true); o.log([x, 0, 0.5], [x + a, 1.75, 0.09], 0.022, 7, C.pale); o.stick([x + a, 1.72, 0.095], [x + a * 1.4, 2.35, 0.05], 0.13, 0.018, C.pale, 0.004, [0, 0, 1]); }
    lifebuoy(k, 1.7);
  });
  const top = -10.8, bot = x0, yTop = l.ground(top - 0.6, -2.4) + 0.05, V0 = -w / 2 - D + 0.05, V1 = -w / 2 + 1.0, rm = (top + bot) / 2, rl = (bot - top) / 2;
  const n = Math.round((bot - top) / 0.165);
  for (let i = 0; i < n; i++) { const u = top + ((bot - top) * (i + 0.5)) / n, q = Math.min(1, (u - top) / (bot - top - 0.2)), y = yTop + (-0.03 - yTop) * q - 0.024; k.trim(BARE).plank([u, y, V0], [u, y, V1], (bot - top) / n - 0.012, 0.048, wood()); }
  for (const v of [V0 + 0.15, (V0 + V1) / 2, V1 - 0.15]) k.trim(BARE).stick([top, yTop - 0.14, v], [bot + 0.2, -0.17, v], 0.09, 0.17, shade(PILE, 0.75));
  k.within(rm, 0, (V0 + V1) / 2, 0, () => k.floor(0, 0, rl + 0.05, (V1 - V0) / 2, yTop, -0.03));
  // walls block all the way round except the open bay and the back door
  for (const e of [-1, 1]) { k.block(0, e * (w / 2 - 0.06), d / 2, 0.1, -1, 5); k.block(d / 2 - 0.05, e * (bay / 4 + w / 4), 0.1, (w - bay) / 4, -1, 5); }
  k.block(-d / 2 + 0.05, 0, 0.1, w / 2, -1, 5); k.block(-0.2, w / 2 - 0.35, 1.2, 0.35, 0, 1);
  k.place(d / 2 + 0.6, 0.9, -w / 2 - 0.9, 2.6, 'The boathouse', 'Clinker dinghies by the hour. Weka is on the slip having her garboards looked at.');
  closeLot(l, head, 0.45);
}
