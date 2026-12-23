// The four cottages along the promenade. Each has one idea you can recognise it by across the water: Rata's crimson
// roof and full verandah, the Post Office's stone gable, Kowhai's ochre wings, the Ferryman's low stone and oars.
import { shade } from './geo.ts';
import type { CottagePlot } from './site-plan.ts';
import { BARE } from './village-kit.ts';
import type { Kit } from './village-kit.ts';
import { C, chimney, sign, steps } from './village-house.ts';
import type { WindowOpts } from './village-house.ts';
import { climber, windowBox } from './village-plants.ts';
import { balcony, breast, copedGable, hood } from './village-porch.ts';
import { dormer, gable, roofTop } from './village-roof.ts';
import type { GableOpts } from './village-roof.ts';
import { closeLot, door, onSide, plinth, plotLot, shell, solid, verandah, wallLamp, win } from './village-shell.ts';

/** Cream weatherboards, crimson joinery, a red iron roof and a verandah right across the front. */
export function rata(k: Kit, p: CottagePlot): void {
  const l = plotLot(k, p, -0.42), { w, d } = l, wo: WindowOpts = { trim: C.crimson, sash: C.white, cols: 2, rows: 1 };
  plinth(l, w, d, 0);
  const roof: GableOpts = { len: w, run: d / 2, y: 2.72, rise: 0.92, eave: 0.42, rake: 0.36, mat: 'iron', color: C.ironRed, trim: C.crimson, soffit: C.cream, barge: 'drops', finial: true, gutter: C.crimson, pipesBack: [[4.4, l.ground(-3.6, 4.4)], [-4.4, l.ground(-3.6, -4.4)]] };
  shell(k, {
    w, d, y0: 0, head: 2.72, rise: 0.92, ridge: 'z', mat: 'weatherboard', color: C.cream, trim: C.crimson,
    open: {
      F: [win(-3, 0.62, 1.2, 1.72, wo), door(0, 1.02, 2.42, { color: C.crimson, trim: C.white, fanlight: true, style: 'half' }), win(3, 0.62, 1.2, 1.72, wo)],
      B: [win(-3.1, 0.85, 0.95, 1.4, wo), door(-0.9, 0.92, 2.06, { color: C.crimson, trim: C.white, style: 'four' }), win(1.1, 1.15, 0.7, 1.05, wo), win(3.2, 0.85, 0.95, 1.4, wo)],
      L: [win(-1.7, 0.85, 0.95, 1.4, wo), win(0, 3.35, 0.95, 1.3, wo)],
      R: [win(1.6, 0.85, 0.95, 1.4, wo), win(0, 3.35, 0.95, 1.3, wo)],
    },
  });
  k.frame(0, 0, 0, Math.PI / 2);
  gable(k, roof);
  dormer(k, roof, { x: 0, z: d / 2 - 0.35, w: 1.7, h: 1.1, rise: 0.95, mat: 'weatherboard', color: C.cream, win: { ...wo, dress: 'casing' } });
  k.pop();
  verandah(l, { side: 'F', x0: -w / 2, x1: w / 2, depth: 1.85, head: 2.42, rise: 0.2, posts: [-4.62, -2.3, -0.85, 0.85, 2.3, 4.62], trim: C.white, roof: { mat: 'iron', color: C.ironRed }, gate: [-0.78, 0.78], rail: 'square' });
  const top = (dx: number): number => roofTop(roof, dx);
  chimney(k, -0.7, 2.7, 2.6, 7.0, 0.62, 0.82, 2, { roofY: (dx) => top(-0.7 + dx) });
  onSide(k, 'B', w, d, () => { steps(k, -0.9, -0.02, l.ground(-d / 2 - 0.5, -0.9), 1.15, { z: 0.06 }); wallLamp(k, -0.05, 1.95); });
  onSide(k, 'F', w, d, () => { wallLamp(k, 0.92, 1.9); sign(k, 'rata', -1.45, 1.9, 0.02, 0.74); });
  onSide(k, 'L', w, d, () => climber(k, 'roseCream', 1.9, l.ground(1.9, 4.9), 2.6, 3.1, 24));
  solid(k, w, d, -1, 6);
  closeLot(l, 2.72, 0.42);
}

/** Schist and slate under coped gables: the most formal front in the village, with its sign and its lamps. */
export function postOffice(k: Kit, p: CottagePlot): void {
  const l = plotLot(k, p, -0.48), { w, d } = l, head = 2.95, rise = 0.94, r = 0.24, wo: WindowOpts = { trim: C.navy, sash: C.white, cols: 2, rows: 2, reveal: r, dress: 'stone' }, stone = C.schist;
  shell(k, {
    w, d, y0: l.lowest - 0.4, head, rise, ridge: 'x', mat: 'stone', color: stone, trim: C.navy, reveal: r,
    open: {
      F: [win(-2.45, 0.7, 1.15, 1.85, wo), door(0, 1.12, 2.55, { color: C.navy, trim: C.white, fanlight: true, style: 'four', reveal: r, dress: 'stone' }), win(2.45, 0.7, 1.15, 1.85, wo), win(-0.92, 3.78, 0.52, 1.1, { ...wo, cols: 1 }), win(0, 3.78, 0.82, 1.5, wo), win(0.92, 3.78, 0.52, 1.1, { ...wo, cols: 1 })],
      B: [win(-2.3, 0.8, 1.05, 1.6, wo), door(0.2, 0.98, 2.1, { color: C.navy, trim: C.white, style: 'half', reveal: r, dress: 'stone' }), win(2.4, 0.8, 1.05, 1.6, wo), win(0, 3.7, 0.9, 1.35, wo)],
      L: [win(-1.9, 0.75, 1.05, 1.7, wo), win(1.7, 0.75, 1.05, 1.7, wo)], R: [win(-1.7, 0.75, 1.05, 1.7, wo), win(1.9, 0.75, 1.05, 1.7, wo)],
    },
  });
  const roof: GableOpts = { len: d - 0.5, run: w / 2, y: head, rise, eave: 0.3, rake: 0, mat: 'slate', color: C.slate, trim: C.navy, soffit: C.white, ends: [false, false], gutter: C.black, pipes: [[3.1, l.ground(3.1, 4.2)], [-3.1, l.ground(-3.1, 4.2)]], pipesBack: [[-3.1, l.ground(3.1, -4.2)], [3.1, l.ground(-3.1, -4.2)]] };
  gable(k, roof);
  onSide(k, 'F', w, d, () => {
    copedGable(k, w, head, rise, stone);
    sign(k, 'post', 0, 3.2, 0.012, 2.7, { frame: C.navy });
    wallLamp(k, -1.02, 2.0); wallLamp(k, 1.02, 2.0);
    // a string course ties the front together
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) k.dressed().box(s * (1.75 + i * 0.62), 2.98, 0.0, 0.61, 0.13, 0.12, { color: shade(C.quoin, 0.92 + 0.18 * k.rnd()), bevel: 0.012 });
    steps(k, 0, -0.04, l.ground(d / 2 + 0.8, 0), 2.1, { z: 0.02, tread: 0.42 });
  });
  onSide(k, 'B', w, d, () => { copedGable(k, w, head, rise, stone); steps(k, 0.2, -0.04, l.ground(-d / 2 - 0.5, 0), 1.3, { z: 0.02 }); wallLamp(k, 1.0, 1.95); });
  chimney(k, -2.3, 0, 5.6, 8.05, 0.66, 1.05, 3, { color: stone, roofY: (_x, z) => roofTop(roof, z) });
  solid(k, w, d, -1, 6);
  closeLot(l, head, 0.32);
}

/** Ochre boards on a schist base, a tall wing with a balcony, a mustard door in the angle. */
export function kowhai(k: Kit, p: CottagePlot): void {
  const l = plotLot(k, p, -0.45), { w, d } = l, trim = C.white, wo: WindowOpts = { trim, sash: trim, cols: 2, rows: 1, reveal: 0.13 }, sill = 0.98, bat = shade(C.ochre, 1.06);
  const wing = { w: 4.2, d, cx: 0, cz: w / 2 - 2.1 }, main = { w: w - 4.2 + 0.1, d: 5, cx: -1, cz: -2.05 };
  const wingOpen = {
    F: [win(0, 0.72, 2.3, 1.55, { ...wo, kind: 'casement', cols: 1, rows: 2 }), door(0, 1.24, 2.02, { color: trim, trim, style: 'glazed' }, 2.98)],
    L: [win(-1.7, 0.85, 1, 1.5, wo), win(1.5, 0.85, 1, 1.5, wo)], B: [win(0, 0.9, 1.6, 1.4, { ...wo, kind: 'casement', cols: 1, rows: 2 }), win(0, 3.45, 0.95, 1.3, wo)], R: [],
  };
  const mainOpen = { F: [door(-2.3, 1, 2.36, { color: C.mustard, trim, fanlight: true, style: 'half' }), win(-0.1, 0.72, 1.1, 1.62, wo), win(1.95, 0.72, 1.1, 1.62, wo)], B: [win(-2, 0.9, 1, 1.45, wo), win(0.2, 1.2, 0.7, 1, wo), win(2, 0.9, 1, 1.45, wo)], R: [win(0, 0.85, 1.1, 1.5, wo), win(0, 3.2, 0.85, 1.05, wo)] };
  // stone to the sills, boards above, standing out a little to throw the rain clear
  for (const [v, open, ridge, sides, out] of [[main, mainOpen, 'z', 'FBR', 0], [wing, wingOpen, 'x', 'FBLR', 0.004]] as const) shell(k, { ...v, y0: l.lowest - 0.4, head: sill, rise: 0, ridge, mat: 'stone', color: C.schist, trim, open, sides, flat: true, bare: true, reveal: 0.17, out });
  shell(k, { ...main, y0: sill - 0.03, head: 2.75, rise: 0.96, ridge: 'z', mat: 'boards', color: C.ochre, trim, open: mainOpen, sides: 'FBR', battens: bat, out: 0.04 });
  shell(k, { ...wing, y0: sill - 0.03, head: 3.3, rise: 1.24, ridge: 'x', mat: 'boards', color: C.ochre, trim, open: wingOpen, sides: 'FBLR', battens: bat, out: 0.044 });
  for (const [v, sides] of [[main, 'FBR'], [wing, 'FBLR']] as const) for (const s of sides.split('') as ('F' | 'B' | 'L' | 'R')[]) onSide(k, s, v.w, v.d, () => {
    const L = (s === 'F' || s === 'B' ? v.w : v.d) + 0.12;
    if (v === wing && s === 'R') return;
    k.trim(1).board(0, sill - 0.05, 0.06, L, 0.1, 0.05, { color: trim, grain: 'x', pitch: 0.12 });
  }, 0, v.cx, v.cz);
  const shingle = C.shingle, a: GableOpts = { len: main.w, run: main.d / 2 + 0.04, y: 2.75, rise: 0.96, eave: 0.4, rake: 0.34, mat: 'slate', color: shingle, trim, ends: [false, true], pipes: [[2.9, l.ground(1.6, -4.9)]], pipesBack: [[-2.9, l.ground(-3.6, -4.9)]] };
  const b: GableOpts = { len: wing.d + 0.09, run: wing.w / 2 + 0.044, y: 3.3, rise: 1.24, eave: 0.36, rake: 0.42, mat: 'slate', color: shingle, trim, barge: 'plain', finial: true, pipes: [[-3.1, l.ground(-3.1, 5.4)], [3.1, l.ground(3.1, 5.4)]] };
  k.frame(main.cx, 0, main.cz, Math.PI / 2); gable(k, a); k.pop();
  k.frame(0, 0, wing.cz); gable(k, b); k.pop();
  chimney(k, main.cx - 0.5, main.cz - 1.5, 3.8, 6.75, 0.62, 0.8, 2, { roofY: (x) => roofTop(a, x - 0.5) });
  verandah(l, { side: 'F', box: main, x0: -3.1, x1: 3.15, depth: 1.85, head: 2.36, rise: 0.17, posts: [-2.98, -1.5, 0.9, 3.03], trim, roof: { mat: 'iron', color: C.galv }, gate: [-2.85, -1.6], rail: 'square' });
  onSide(k, 'F', wing.w, wing.d, () => {
    balcony(k, -1.3, 1.3, 2.93, 0.95, trim, { boards: C.timber });
    windowBox(k, 0, 0.66, 2.2, 'petunia', C.mustard);
    sign(k, 'kowhai', -1.55, 1.95, 0.055, 0.66);
  }, 0.044, wing.cx, wing.cz);
  onSide(k, 'F', main.w, main.d, () => wallLamp(k, -1.5, 1.9, 0.04), 0, main.cx, main.cz);
  solid(k, main.w, main.d, -1, 6, main.cx, main.cz); solid(k, wing.w, wing.d, -1, 7, wing.cx, wing.cz);
  closeLot(l, 3.0, 0.4);
}

/** The oldest of them: low, all stone, a great chimney at one end and a boat never far from the door. */
export function ferryman(k: Kit, p: CottagePlot): void {
  const l = plotLot(k, p, -0.62), { w, d } = l, head = 2.22, rise = 1.02, r = 0.26, trim = C.green, wo: WindowOpts = { trim, sash: C.white, kind: 'casement', cols: 1, rows: 2, reveal: r, dress: 'beam', shutters: C.green };
  shell(k, {
    w, d, y0: l.lowest - 0.4, head, rise, ridge: 'z', mat: 'stone', color: C.schist, trim, reveal: r,
    open: {
      F: [win(-2.1, 0.78, 1.15, 1.08, wo), door(0.55, 1, 2.02, { color: C.green, trim: C.green, style: 'stable', reveal: r, dress: 'beam', hand: -1 }), win(2.55, 0.85, 0.72, 0.98, { ...wo, shutters: undefined })],
      B: [win(-1.9, 0.85, 1, 1, { ...wo, shutters: undefined }), win(1.6, 0.85, 1, 1, { ...wo, shutters: undefined })], R: [win(1.3, 0.85, 0.85, 1, { ...wo, shutters: undefined }), win(0, 3.05, 0.8, 0.95, { ...wo, shutters: undefined })],
      L: [win(-2.2, 0.85, 0.8, 1, { ...wo, shutters: undefined }), win(0, 3.3, 0.01, 0.01, { ...wo, shutters: undefined })].slice(0, 1),
    },
  });
  const roof: GableOpts = { len: w, run: d / 2, y: head, rise, eave: 0.36, rake: 0.2, mat: 'slate', color: shade(C.shingle, 0.88), trim, soffit: C.timber, gutter: C.black, pipes: [[3.2, l.ground(3.4, -3.2)]], pipesBack: [[-3.2, l.ground(-3.4, -3.2)]] };
  k.frame(0, 0, 0, Math.PI / 2);
  gable(k, roof);
  for (const x of [-1.75, 1.75]) dormer(k, roof, { x, z: d / 2 - 0.62, w: 1.24, h: 0.86, rise: 0.9, mat: 'boards', color: C.green, win: { trim: C.green, sash: C.white, dress: 'none' } });
  k.frame(0, 0, 0, Math.PI);
  dormer(k, roof, { x: 0.2, z: d / 2 - 0.62, w: 1.24, h: 0.86, rise: 0.9, mat: 'boards', color: C.green, win: { trim: C.green, sash: C.white, dress: 'none' } });
  k.pop().pop();
  onSide(k, 'L', w, d, () => breast(k, 0.35, l.lowest - 0.4, 2.35, 6.65, 2.1, 0.95, 0.72, 1, C.schist));
  onSide(k, 'F', w, d, () => {
    hood(k, { x: 0.55, y: 2.36, w: 1.6, d: 0.95, rise: 0.75, mat: 'slate', color: shade(C.shingle, 0.88), trim: C.darkTimber, finish: BARE });
    steps(k, 0.55, -0.04, l.ground(d / 2 + 0.5, -0.55), 1.35, { z: 0.02 });
    wallLamp(k, 1.42, 1.72); sign(k, 'ferry', -0.72, 1.72, 0.012, 0.72, { frame: C.green });
    windowBox(k, -2.1, 0.72, 1.1, 'geranium', C.green);
    climber(k, 'roseRed', 3.45, -0.3, 1.1, 2.4, 26);
  });
  solid(k, w, d, -1, 5);
  closeLot(l, head, 0.36);
}
