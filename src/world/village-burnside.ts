// The five houses beyond the burn, on rising ground. Their floors sit well above the lane in front, so each one meets
// the slope differently: a stone porch, a high verandah, the baker's terrace, a chalet on a plinth, a deck with stairs.
import { shade } from './geo.ts';
import type { CottagePlot } from './site-plan.ts';
import { BARE, METAL } from './village-kit.ts';
import type { Kit } from './village-kit.ts';
import { C, chimney, sign, steps } from './village-house.ts';
import type { WindowOpts } from './village-house.ts';
import { climber, pot, windowBox } from './village-plants.ts';
import { awning, balcony, breast, copedGable, flue, terrace } from './village-porch.ts';
import { dormer, gable, post, roofTop } from './village-roof.ts';
import type { GableOpts } from './village-roof.ts';
import { closeLot, door, onSide, plinth, plotLot, shell, solid, verandah, wallLamp, win } from './village-shell.ts';

/** Stone from the ground to the gable tops, a chimney at either end, dormers rising straight off the front wall. */
export function schistHouse(k: Kit, p: CottagePlot): void {
  const l = plotLot(k, p, 0.62), { w, d } = l, head = 3, rise = 0.96, r = 0.27, trim = C.charcoal, wo: WindowOpts = { trim, sash: C.cream, cols: 2, rows: 2, reveal: r, dress: 'beam' };
  shell(k, {
    w, d, y0: l.lowest - 0.5, head, rise, ridge: 'z', mat: 'stone', color: C.schistDark, trim, reveal: r,
    open: { F: [win(-2.85, 0.72, 1.25, 1.62, wo), win(2.85, 0.72, 1.25, 1.62, wo)], B: [win(-2.8, 1.05, 1.1, 1.35, wo), win(0, 1.3, 0.75, 1.05, wo), win(2.8, 1.05, 1.1, 1.35, wo)], L: [win(2, 0.85, 1, 1.5, wo), win(-1.5, 3.55, 0.7, 1, wo), win(1.5, 3.55, 0.7, 1, wo)], R: [win(-2, 0.85, 1, 1.5, wo), win(-1.5, 3.55, 0.7, 1, wo), win(1.5, 3.55, 0.7, 1, wo)] },
  });
  const roof: GableOpts = { len: w - 0.6, run: d / 2, y: head, rise, eave: 0.3, rake: 0, mat: 'slate', color: C.slate, trim, ends: [false, false], gutter: C.black, soffit: C.timber, pipes: [[-4, l.ground(3.6, 4)], [4, l.ground(3.6, -4)]], pipesBack: [[-4, l.ground(-3.6, -4)], [4, l.ground(-3.6, 4)]] };
  k.frame(0, 0, 0, Math.PI / 2);
  gable(k, roof);
  for (const x of [-2.85, 2.85]) dormer(k, roof, { x, z: d / 2 - 0.03, w: 1.75, h: 1.32, rise: 0.96, mat: 'stone', color: C.schistDark, win: { ...wo, dress: 'none' } });
  k.pop();
  for (const s of ['L', 'R'] as const) onSide(k, s, w, d, () => copedGable(k, d, head, rise, C.schistDark));
  for (const s of [1, -1]) chimney(k, 0, s * (w / 2 - 0.62), 5.7, 8.0, 1.05, 0.72, 3, { color: C.schistDark, roofY: (x) => roofTop(roof, x), smoke: s > 0 });
  // stone porch
  const px = d / 2 + 0.75, pw = 2.3, pd = 1.5;
  shell(k, { w: pw, d: pd, cx: px, y0: l.lowest - 0.6, head: 2.42, rise: 0.98, ridge: 'x', mat: 'stone', color: C.schistDark, trim, reveal: 0.2, sides: 'FLR', open: { F: [door(0, 1.08, 2.16, { color: C.sage, trim, style: 'plank', reveal: 0.2, dress: 'beam' })], L: [win(0, 1.05, 0.55, 0.85, { ...wo, cols: 1 })], R: [win(0, 1.05, 0.55, 0.85, { ...wo, cols: 1 })] } });
  const pr: GableOpts = { len: pd + 0.1, run: pw / 2, y: 2.42, rise: 0.98, eave: 0.2, rake: 0, mat: 'slate', color: C.slate, trim, ends: [false, false], gutter: null, soffit: C.timber };
  k.frame(px - 0.22, 0, 0); gable(k, pr); k.pop();
  onSide(k, 'F', pw, pd, () => { copedGable(k, pw, 2.42, 0.98, C.schistDark); steps(k, 0, -0.03, l.ground(px + pd / 2 + 1.2, 0), 1.7, { z: 0.02, tread: 0.34 }); wallLamp(k, 0.82, 1.75); sign(k, 'schist', 0, 2.72, 0.012, 0.8); }, 0, px, 0);
  onSide(k, 'F', w, d, () => climber(k, 'ivy', 3.9, l.ground(3.6, -3.9), 2.2, 4.0, 26, (x, y) => Math.abs(x - 2.85) < 0.85 && y > 0.5 && y < 2.5));
  solid(k, w, d, -1.5, 6); k.block(px, 0, pd / 2, pw / 2, -1.5, 4);
  closeLot(l, head, 0.32);
}

/** Bare larch gone silver, a galvanised roof, a high plain verandah for watching weather from. */
export function tussock(k: Kit, p: CottagePlot): void {
  const l = plotLot(k, p, 1.62), { w, d } = l, trim = C.sage, wood = shade(C.grey, 1.05), wo: WindowOpts = { trim, sash: C.white, cols: 1, rows: 2, kind: 'casement' };
  plinth(l, w, d, 0);
  shell(k, {
    w, d, y0: 0, head: 2.58, rise: 0.84, ridge: 'z', mat: 'boards', color: wood, trim, battens: shade(wood, 1.08), battenFinish: BARE,
    open: { F: [win(-2.35, 0.75, 1.5, 1.45, wo), door(0.15, 1, 2.08, { color: C.sage, trim: C.white, style: 'half' }), win(2.4, 0.75, 1.5, 1.45, wo)], B: [win(-2.2, 1.1, 1.2, 1.15, wo), win(0.6, 1.25, 0.8, 0.95, wo), win(2.5, 1.1, 1.2, 1.15, wo)], L: [win(0, 0.95, 1.4, 1.3, wo), win(0, 3.05, 0.9, 1.05, wo)], R: [win(-1.9, 0.95, 1, 1.3, wo), win(0.6, 3.05, 0.9, 1.05, wo)] },
  });
  const roof: GableOpts = { len: w, run: d / 2, y: 2.58, rise: 0.84, eave: 0.4, rake: 0.42, mat: 'iron', color: C.galv, trim, soffit: C.timber, gutter: C.galv, pipesBack: [[3.75, l.ground(-3.6, 3.7)], [-3.75, l.ground(-3.6, -3.7)]] };
  k.frame(0, 0, 0, Math.PI / 2); gable(k, roof); k.pop();
  verandah(l, { side: 'F', x0: -w / 2, x1: w / 2, depth: 1.95, head: 2.3, rise: 0.2, posts: [-3.88, -1.3, 1.3, 3.88], trim: shade(C.pale, 0.9), finish: BARE, roof: { mat: 'iron', color: C.galv }, gate: [-0.55, 0.9], rail: 'cross', deckColor: C.pale });
  onSide(k, 'R', w, d, () => breast(k, 1.4, l.lowest - 0.4, 2.2, 6.1, 1.7, 0.8, 0.6, 1, C.schist));
  flue(k, -1.6, 1.8, 3.9, 6.35);
  onSide(k, 'F', w, d, () => {
    wallLamp(k, 0.95, 1.85); sign(k, 'tussock', -0.95, 1.85, 0.03, 0.7);
    // a swing seat hung from the verandah beams
    const g = k.trim(BARE, true), c = shade(C.pale, 0.95), z = 0.85, x = 2.4;
    for (let i = 0; i < 4; i++) g.board(x, 0.42, z - 0.18 + i * 0.12, 1.4, 0.026, 0.105, { color: shade(c, 0.9 + 0.2 * k.rnd()) });
    for (let i = 0; i < 4; i++) g.board(x, 0.55 + i * 0.12, z - 0.27 - i * 0.03, 1.4, 0.1, 0.024, { color: shade(c, 0.9 + 0.2 * k.rnd()) });
    for (const s of [-1, 1]) { g.board(x + s * 0.68, 0.6, z - 0.02, 0.05, 0.05, 0.5, { color: c }); g.stick([x + s * 0.68, 0.4, z + 0.2], [x + s * 0.68, 0.6, z + 0.2], 0.04, 0.04, c); k.trim(4, true).log([x + s * 0.68, 0.6, z + 0.2], [x + s * 0.68, 2.2, z], 0.011, 5, C.rope).log([x + s * 0.68, 0.6, z - 0.26], [x + s * 0.68, 2.2, z], 0.011, 5, C.rope); }
  });
  pot(k, 'lavender', 3.5 + 0.45, -0.02, 3.4, 0.9, true);
  solid(k, w, d, -2, 5);
  closeLot(l, 2.58, 0.4);
}

/** Duck-egg boards, a shop window under a striped blind, and the biggest chimney in the village. */
export function bakery(k: Kit, p: CottagePlot): void {
  const l = plotLot(k, p, 1.98), { w, d } = l, head = 3.35, rise = 0.82, trim = C.white, wo: WindowOpts = { trim, sash: trim, cols: 2, rows: 1 };
  plinth(l, w, d, 0);
  shell(k, {
    w, d, y0: 0, head, rise, ridge: 'z', mat: 'weatherboard', color: C.duck, trim,
    open: {
      F: [win(-2.35, 0.48, 3.5, 1.98, { ...wo, kind: 'fixed', cols: 5, rows: 3 }), door(0.95, 1.08, 2.5, { color: rgbDoor, trim, style: 'glazed', fanlight: true }), win(3.35, 0.72, 1.35, 1.72, wo)],
      B: [win(-3.2, 1.35, 1.2, 1.3, wo), win(-0.4, 1.35, 1.2, 1.3, wo), win(2.9, 1.35, 1.2, 1.3, wo)], L: [win(-1.8, 0.9, 1.1, 1.55, wo), win(1.8, 0.9, 1.1, 1.55, wo), win(0, 3.6, 1.05, 1.4, wo)], R: [win(-2.6, 0.9, 0.95, 1.5, wo), win(2.6, 0.9, 0.95, 1.5, wo)],
    },
  });
  const roof: GableOpts = { len: w, run: d / 2, y: head, rise, eave: 0.4, rake: 0.36, mat: 'slate', color: C.slate, trim, pipes: [[-4.7, l.ground(4, 4.6)], [4.7, l.ground(4, -4.6)]], pipesBack: [[4.7, l.ground(-4, 4.6)], [-4.7, l.ground(-4, -4.6)]] };
  k.frame(0, 0, 0, Math.PI / 2);
  gable(k, roof);
  for (const x of [-2.4, 2.4]) dormer(k, roof, { x, z: d / 2 - 0.7, w: 1.5, h: 1.05, rise: 0.92, mat: 'weatherboard', color: C.duck, win: wo });
  k.pop();
  onSide(k, 'R', w, d, () => breast(k, 0, l.lowest - 0.4, 3.0, 8.3, 3.1, 1.5, 1.05, 3, C.schist));
  terrace(l, d / 2, d / 2 + 2.7, -w / 2 + 0.1, w / 2 - 0.1, -0.04, { gap: [-0.2, 2.1], parapet: 0.42 });
  onSide(k, 'F', w, d, () => {
    awning(k, -4.2, -0.5, 2.68, 1.35, 0.55, C.white, C.navy);
    // the name stands out in front of the gutter, on two irons
    sign(k, 'bakery', -0.2, 3.28, 0.62, 2.9, { frame: C.white });
    for (const x of [-1.4, 1]) k.trim(METAL, true).box(x, 3.3, 0.33, 0.03, 0.03, 0.62, { color: C.black });
    sign(k, 'gilt', -2.35, 1.95, -0.035, 1.9, { bare: true });
    sign(k, 'open', 0.95, 1.55, -0.055, 0.3);
    wallLamp(k, 1.95, 1.95); wallLamp(k, 0.0, 1.95);
    steps(k, 0.95, -0.04, l.ground(d / 2 + 2.7 + 1.6, -0.95), 2.25, { z: 2.7, tread: 0.32 });
    windowBox(k, 3.35, 0.66, 1.4, 'geranium', C.white);
  });
  solid(k, w, d, -2, 6);
  closeLot(l, head, 0.4);
}
const rgbDoor = C.navy;

/** Dark-stained boards on a high stone base, broad eaves, a balcony full of geraniums. */
export function beech(k: Kit, p: CottagePlot): void {
  const l = plotLot(k, p, 5.6), { w, d } = l, head = 2.95, rise = 0.6, wood = shade(C.darkTimber, 0.95), trim = shade(C.timber, 0.85), wo: WindowOpts = { trim, sash: C.white, kind: 'casement', cols: 1, rows: 3, shutters: C.oxblood };
  plinth(l, w, d, 0, { color: C.schistDark });
  shell(k, {
    w, d, y0: 0, head, rise, ridge: 'x', mat: 'boards', color: wood, trim, battens: shade(wood, 1.15), battenFinish: BARE,
    open: { F: [win(-2.35, 0.8, 1.2, 1.4, wo), door(0, 1.02, 2.1, { color: C.oxblood, trim, style: 'plank' }), win(2.35, 0.8, 1.2, 1.4, wo), door(0, 1.5, 1.72, { color: C.white, trim, style: 'glazed' }, 3.12)], B: [win(-2.2, 1, 1.1, 1.3, { ...wo, shutters: undefined }), win(2.2, 1, 1.1, 1.3, { ...wo, shutters: undefined }), win(0, 3.35, 1.1, 1.1, { ...wo, shutters: undefined })], L: [win(-1.5, 0.95, 1.1, 1.3, wo), win(1.7, 0.95, 1.1, 1.3, wo)], R: [win(-1.7, 0.95, 1.1, 1.3, wo), win(1.5, 0.95, 1.1, 1.3, wo)] },
  });
  const roof: GableOpts = { len: d, run: w / 2, y: head, rise, eave: 0.8, rake: 1.15, deep: 0.2, mat: 'slate', color: shade(C.shingle, 0.8), trim, soffit: C.timber, gutter: C.black, pipes: [[-3.2, l.ground(-3.2, 4.4)]], pipesBack: [[3.2, l.ground(-3.2, -4.4)]] };
  gable(k, roof);
  onSide(k, 'F', w, d, () => {
    // purlins carry the deep overhang on struts from the wall
    for (const x of [-w / 2, -2.1, 0, 2.1, w / 2]) { const y = head + (w / 2 - Math.abs(x)) * rise - 0.1; k.trim(BARE).stick([x, y, -0.1], [x, y, 1.1], 0.13, 0.17, trim, 0.014).stick([x, y - 0.75, 0.05], [x, y - 0.06, 0.8], 0.09, 0.11, trim, 0.012, [0, 1, 0.3]); }
    balcony(k, -1.75, 1.75, 3.08, 1.0, trim, { finish: BARE, style: 'slat' });
    windowBox(k, 0, 3.08 + 0.66, 3.2, 'geranium', trim);
    for (const x of [-2.35, 2.35]) windowBox(k, x, 0.74, 1.15, 'geranium', trim);
    wallLamp(k, 0.98, 1.85); sign(k, 'beech', -1.02, 1.75, 0.03, 0.62);
  });
  verandah(l, { side: 'F', x0: -w / 2, x1: w / 2, depth: 1.7, head: 2.6, posts: [], trim, finish: BARE, roof: { mat: 'slate', color: C.shingle }, gate: [-0.85, 0.85], rail: 'slat', open: true });
  for (const x of [-1.75, 1.75]) onSide(k, 'F', w, d, () => post(k, x, 0.95, -0.02, 2.88, trim, { finish: BARE, w: 0.14, brackets: [x > 0 ? -1 : 1] }));
  chimney(k, -1.1, 1.3, 3.9, 6.5, 0.8, 0.7, 1, { color: C.schistDark, roofY: (_x, z) => roofTop(roof, 1.3 + z) });
  solid(k, w, d, -2, 5);
  closeLot(l, head, 0.8);
}

/** White boards over a tall stone base and a glazed gable that takes in the whole length of the lake. */
export function lakeView(k: Kit, p: CottagePlot): void {
  const l = plotLot(k, p, 8.62), { w, d } = l, head = 2.72, trim = C.white, blue = C.navy, wo: WindowOpts = { trim: blue, sash: trim, cols: 2, rows: 1 };
  const wing = { w: 4.0, d: 2.2, cx: d / 2 + 0.35, cz: 0 }, front = wing.cx + wing.d / 2, glassO: WindowOpts = { trim: blue, sash: blue, kind: 'fixed', cols: 1, rows: 1, dress: 'none' };
  plinth(l, w, d, 0); plinth(l, wing.w, wing.d, 0, { cx: wing.cx, sides: 'FLR' });
  shell(k, { w, d, y0: 0, head, rise: 0.94, ridge: 'z', mat: 'weatherboard', color: C.white, trim, open: { F: [win(-3.25, 0.7, 1.15, 1.6, wo), win(3.25, 0.7, 1.15, 1.6, wo)], B: [win(-2.9, 1.05, 1, 1.35, wo), win(-0.8, 1.05, 1, 1.35, wo), win(1.2, 1.25, 0.75, 1.05, wo), win(3, 1.05, 1, 1.35, wo)], L: [win(1.4, 0.85, 1, 1.45, wo), win(0, 3.4, 0.95, 1.25, wo)], R: [win(0, 0.85, 1.3, 1.45, { ...wo, kind: 'casement', cols: 1, rows: 2 }), win(0, 3.4, 0.95, 1.25, wo)] } });
  shell(k, { ...wing, y0: 0, head: 2.9, rise: 1.02, ridge: 'x', mat: 'weatherboard', color: C.white, trim, sides: 'FLR', open: { F: [win(-1.28, 0.1, 1.02, 2.3, glassO), door(0, 1.42, 2.4, { color: blue, trim: blue, style: 'glazed', dress: 'none' }), win(1.28, 0.1, 1.02, 2.3, glassO), win(-1.22, 2.58, 0.9, 0.62, glassO), win(-0.36, 2.58, 0.64, 1.35, glassO), win(0.36, 2.58, 0.64, 1.35, glassO), win(1.22, 2.58, 0.9, 0.62, glassO)], L: [win(0.2, 0.7, 0.9, 1.6, wo)], R: [win(-0.2, 0.7, 0.9, 1.6, wo)] } });
  const roof: GableOpts = { len: w, run: d / 2, y: head, rise: 0.94, eave: 0.4, rake: 0.36, mat: 'slate', color: shade(C.slate, 1.08), trim, finial: true, pipes: [[4.2, l.ground(3.7, -4.2)], [-4.2, l.ground(3.7, 4.2)]], pipesBack: [[4.2, l.ground(-3.7, 4.2)], [-4.2, l.ground(-3.7, -4.2)]] };
  k.frame(0, 0, 0, Math.PI / 2); gable(k, roof); k.pop();
  const run = 3.6;
  k.frame(front - run / 2, 0, 0); gable(k, { ...roof, len: run, run: wing.w / 2, y: 2.9, rise: 1.02, ends: [false, true], rake: 0.5, pipes: [], pipesBack: [] }); k.pop();
  onSide(k, 'L', w, d, () => breast(k, -1.2, l.lowest - 0.4, 2.3, 7.1, 1.9, 0.9, 0.7, 2, C.schist));
  terrace(l, d / 2 - 0.02, front + 1.75, -w / 2 + 0.2, w / 2 - 0.2, -0.05, { gap: [-0.95, 0.95], parapet: 0.45 });
  onSide(k, 'F', w, d, () => { const z = front + 1.75 - d / 2; steps(k, 0, -0.05, l.ground(front + 4.2, 0), 1.85, { z, tread: 0.31 }); sign(k, 'lakeview', 2.35, 1.5, 0.03, 0.6); windowBox(k, -3.25, 0.64, 1.2, 'petunia', C.white); windowBox(k, 3.25, 0.64, 1.2, 'petunia', C.white); });
  onSide(k, 'F', wing.w, wing.d, () => { wallLamp(k, -1.88, 1.9); wallLamp(k, 1.88, 1.9); }, 0, wing.cx, 0);
  solid(k, w, d, -2, 6); k.block(wing.cx, 0, wing.d / 2, wing.w / 2, -2, 5);
  closeLot(l, head, 0.4);
}
