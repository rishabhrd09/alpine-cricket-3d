// The Twelfth Man: one long room between the oval and the lake. Its back serves teas to the grass bank through a hatch;
// its front opens through three pairs of doors onto a deck, with the promenade and the water beyond.
import { rgb, shade } from './geo.ts';
import type { RGB } from './geo.ts';
import { SITE } from './site-plan.ts';
import { BARE, METAL, PAINT } from './village-kit.ts';
import type { Kit } from './village-kit.ts';
import { C, deck, railing, sign, steps, wall } from './village-house.ts';
import type { WindowOpts } from './village-house.ts';
import { climber, pot, shrub, tuft, windowBox } from './village-plants.ts';
import type { Plant } from './village-atlas.ts';
import { awning, breast } from './village-porch.ts';
import { bicycle, crate, festoon, setting, umbrella } from './village-props.ts';
import { dormer, gable } from './village-roof.ts';
import type { GableOpts } from './village-roof.ts';
import { closeLot, door, onSide, openLot, plinth, shell, solid, verandah, wallLamp, win } from './village-shell.ts';

const LEAF_GREEN = rgb('#6d7f6b'), JOINERY = rgb('#1f3b33'), CREAM = rgb('#e6dfca');
const IRON = rgb('#4d5553');
export const BUNTING: readonly RGB[] = [rgb('#8f2d2a'), rgb('#e3dcc8'), rgb('#28475f'), rgb('#c79a3c'), rgb('#e3dcc8'), rgb('#3d6351')];

/** Raised planter: a boarded box with a mixed planting, `L` long, its middle at the origin. */
function planter(k: Kit, L: number, plants: readonly Plant[], c: RGB): void {
  const g = k.trim(PAINT), H = 0.46, D = 0.42;
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) {
    const y = 0.09 + i * 0.148;
    g.board(0, y, (s * D) / 2, L, 0.142, 0.026, { color: shade(c, 0.94 + 0.1 * k.rnd()) });
    g.board((s * L) / 2, y, 0, 0.026, 0.142, D - 0.03, { color: shade(c, 0.94 + 0.1 * k.rnd()) });
  }
  for (const s of [-1, 1]) g.board(0, H + 0.004, s * (D / 2 + 0.004), L + 0.07, 0.03, 0.075, { color: shade(c, 1.1) });
  for (const s of [-1, 1]) g.board(s * (L / 2 + 0.004), H + 0.004, 0, 0.075, 0.03, D - 0.066, { color: shade(c, 1.1) });
  k.trim(BARE).quad([-L / 2, H - 0.05, D / 2], [L / 2, H - 0.05, D / 2], [L / 2, H - 0.05, -D / 2], [-L / 2, H - 0.05, -D / 2], rgb('#43352a'), [0, 1, 0]);
  const n = Math.round(L * 5);
  for (let i = 0; i < n; i++) {
    const p = plants[i % plants.length], x = -L / 2 + (L * (i + 0.5)) / n;
    if (p === 'box' || p === 'box2') shrub(k, p, x, H + 0.16, 0, 0.2, 0.2, 11, 0.3); else tuft(k, p, x, H - 0.05, (k.rnd() - 0.5) * 0.16, 0.42, p === 'petunia' ? 0.28 : 0.5, 3);
  }
  k.block(0, 0, L / 2 + 0.02, D / 2 + 0.02, -0.1, H + 0.1);
}

export function cafe(k: Kit): void {
  const w = 12, d = 7, s = SITE.cafe, l = openLot(k, { x: s.x - Math.cos(s.yaw) * 2.5, z: s.z + Math.sin(s.yaw) * 2.5, yaw: s.yaw }, w, d, -0.36);
  const trim = CREAM, wo: WindowOpts = { trim, sash: JOINERY, cols: 2, rows: 2 }, garden = { color: JOINERY, trim, style: 'double' } as const, head = 3.05, rise = 0.62;
  plinth(l, w, d, 0);
  shell(k, {
    w, d, y0: 0, head, rise, ridge: 'z', mat: 'weatherboard', color: LEAF_GREEN, trim,
    open: {
      F: [win(-5.2, 0.62, 0.86, 1.7, wo), door(-3.45, 1.7, 2.34, garden), win(-1.72, 0.62, 0.86, 1.7, wo), door(0, 1.7, 2.34, garden), win(1.72, 0.62, 0.86, 1.7, wo), door(3.45, 1.7, 2.34, garden), win(5.2, 0.62, 0.86, 1.7, wo)],
      B: [win(3.1, 1.0, 2.9, 1.2, { ...wo, kind: 'casement', cols: 1, rows: 1 }), door(0.2, 0.98, 2.12, { color: JOINERY, trim, style: 'stable' }), win(-2.0, 1.15, 0.95, 1.05, wo), win(-4.4, 1.0, 1.3, 1.25, { ...wo, kind: 'casement', cols: 1 })],
      L: [win(-2.2, 0.75, 1.05, 1.6, wo), win(2.2, 0.75, 1.05, 1.6, wo)], R: [win(-1.9, 0.75, 1.05, 1.6, wo), win(1.9, 0.75, 1.05, 1.6, wo), win(0, 3.5, 0.9, 0.95, { ...wo, rows: 1 })],
    },
  });
  const roof: GableOpts = { len: w, run: d / 2, y: head, rise, eave: 0.42, rake: 0.42, mat: 'iron', color: IRON, trim, soffit: CREAM, finial: true, pipesBack: [[5.75, l.ground(-3.6, 5.75)], [-5.75, l.ground(-3.6, -5.75)]] };
  k.frame(0, 0, 0, Math.PI / 2);
  gable(k, roof);
  dormer(k, roof, { x: 0, z: d / 2 - 0.35, w: 3.3, h: 0.72, rise: 0.62, mat: 'weatherboard', color: LEAF_GREEN, win: wo, cols: 2 });
  k.pop();
  onSide(k, 'L', w, d, () => { breast(k, 0, l.lowest - 0.4, 2.55, 6.7, 2.5, 1.15, 0.85, 2, C.schist); climber(k, 'ivy', -2.6, l.ground(-2.6, 6.1), 1.5, 2.6, 22, (x, y) => Math.abs(x + 2.2) < 0.65 && y > 0.6 && y < 2.5); });

  // --- the deck: a sheltered strip along the house, then open boards to the promenade
  const dv = 2.3, D = 5.35, y = -0.02;
  verandah(l, { side: 'F', x0: -w / 2, x1: w / 2, depth: dv, head: 2.5, rise: 0.15, posts: [-5.88, -2.6, -0.9, 0.9, 2.6, 5.88], trim, roof: { mat: 'iron', color: IRON }, rail: null });
  onSide(k, 'F', w, d, () => {
    deck(k, -w / 2, w / 2, dv + 0.03, D, y, 'z', C.timber, 0.13);
    k.floor(0, (dv + D) / 2, w / 2, (D - dv) / 2 + 0.05, y);
    const base = l.lowest - 0.35;
    for (const [cx, cz, len, yaw] of [[0, D - 0.04, w - 0.06, 0], [w / 2 - 0.03, (dv + D) / 2, D - dv, Math.PI / 2], [-w / 2 + 0.03, (dv + D) / 2, D - dv, -Math.PI / 2]]) {
      k.frame(cx, 0, cz, yaw);
      wall(k, [[-len / 2, base], [len / 2, base], [len / 2, y - 0.16], [-len / 2, y - 0.16]], { mat: 'stone', color: C.schist });
      k.trim(PAINT).board(0, y - 0.098, 0.012, len + 0.03, 0.125, 0.03, { color: trim, grain: 'x' });
      k.pop();
    }
    const low = l.ground(d / 2 + D + 0.5, 0) + 0.03;
    steps(k, 0, y, low, 3.3, { z: D, tread: 0.36, n: 3 });
    for (const e of [-1, 1]) railing(k, [e * (w / 2 - 0.07), y, dv - 0.1], [e * (w / 2 - 0.07), y, D - 0.1], trim, { h: 0.92, finish: PAINT, posts: 3.4 });
    for (const [x, L, p] of [[-4.75, 2.1, ['lavender', 'petunia']], [-2.72, 1.6, ['box', 'petunia']], [2.72, 1.6, ['box', 'petunia']], [4.75, 2.1, ['lavender', 'petunia']]] as [number, number, Plant[]][]) { k.frame(x, y, D - 0.32); planter(k, L, p, JOINERY); k.pop(); }
    // tables: pairs along the wall, larger ones out under the umbrellas
    for (const [x, z, n, t] of [[-4.9, 1.05, 2, 1.4], [-1.75, 1.0, 2, 1.6], [1.75, 1.05, 2, 1.5], [4.95, 1.0, 2, 1.7]]) k.within(x, y, z, 0, () => setting(k, n, t));
    for (const [x, z, n, a, b] of [[-4.3, 3.45, 4, JOINERY, CREAM], [-1.95, 3.6, 3, CREAM, CREAM], [1.95, 3.5, 3, CREAM, CREAM], [4.3, 3.55, 4, JOINERY, CREAM]] as [number, number, number, RGB, RGB][]) k.within(x, y, z, 0.3 * x, () => {
      setting(k, n, k.rnd() * 6);
      k.within(0.0, 0, -0.62, 0, () => umbrella(k, a, b, 1.4, 2.3));
    });
    // the name stands over the verandah, with a lamp at either end of it
    sign(k, 'cafe', 0, 2.93, dv + 0.18, 3.5, { frame: JOINERY });
    for (const e of [-1, 1]) {
      k.trim(METAL, true).stick([e * 1.2, 2.95, dv + 0.17], [e * 1.2, 2.86, dv - 0.9], 0.02, 0.02, C.black, 0).tube([[e * 1.35, 3.27, dv + 0.17], [e * 1.35, 3.5, dv + 0.3], [e * 1.35, 3.46, dv + 0.52], [e * 1.35, 3.38, dv + 0.55]], 0.011, 6, C.black);
      k.trim(METAL, true).lathe(e * 1.35, 3.3, dv + 0.55, [[0.11, 0], [0.05, 0.07], [0.02, 0.1], [0, 0.1]], 12, JOINERY);
      k.near('lamp').sphere(e * 1.35, 3.305, dv + 0.55, 0.035, 0.03, 0.035, 8, 5, rgb('#fff0d0'));
      k.light(e * 1.35, 3.3, dv + 0.56, 0, 0.6);
    }
    for (const x of [-2.6, 2.6]) wallLamp(k, x, 1.95, 0, 0);
    // chalk board on its easel at the head of the steps
    k.frame(1.98, y, D + 0.72, -0.25, -0.16);
    const e = k.trim(BARE, true);
    for (const q of [-0.3, 0.3]) { e.stick([q, low - y, 0.02], [q, low - y + 1.18, 0.02], 0.045, 0.03, C.timber); e.stick([q, low - y + 0.02, -0.42], [q, low - y + 1.12, 0], 0.035, 0.03, C.timber); }
    e.board(0, low - y + 0.66, 0.012, 0.6, 0.9, 0.018, { color: C.black });
    sign(k, 'menu', 0, low - y + 0.68, 0.02, 0.56, { frame: C.timber });
    k.block(0, -0.1, 0.34, 0.25, low - y, low - y + 1.1);
    k.pop();
    // light strung over the open part of the deck, on two slim poles
    for (const e2 of [-1, 1]) { k.trim(PAINT).log([e2 * (w / 2 - 0.08), y, D - 0.1], [e2 * (w / 2 - 0.08), 3.05, D - 0.1], 0.035, 8, JOINERY, 0.028); }
    const A = (e2: number): [number, number, number] => [e2 * (w / 2 - 0.08), 3.0, D - 0.1];
    festoon(k, A(-1), [-2.6, 2.52, dv], 0.26, 'bulbs'); festoon(k, [-2.6, 2.52, dv], [0, 2.95, D - 0.1], 0.2, 'bulbs'); festoon(k, [0, 2.95, D - 0.1], [2.6, 2.52, dv], 0.2, 'bulbs'); festoon(k, [2.6, 2.52, dv], A(1), 0.26, 'bulbs');
    k.trim(PAINT).log([0, y, D - 0.1], [0, 3.0, D - 0.1], 0.03, 8, JOINERY, 0.026);
  });

  // --- the oval side: tea hatch under a striped blind, kitchen door, bottles and crates waiting to go back
  onSide(k, 'B', w, d, () => {
    awning(k, 1.45, 4.75, 2.55, 1.1, 0.42, CREAM, JOINERY);
    k.trim(BARE).board(3.1, 0.98, 0.2, 3.1, 0.05, 0.4, { color: C.pale, grain: 'x' });
    for (const x of [1.8, 3.1, 4.4]) k.trim(PAINT, true).stick([x, 0.62, 0.02], [x, 0.94, 0.34], 0.05, 0.05, trim);
    sign(k, 'menu', 5.25, 1.55, 0.02, 0.5, { frame: C.timber });
    const g = l.ground(-d / 2 - 0.6, -0.2);
    steps(k, 0.2, -0.03, g, 1.25, { z: 0.03, n: 2 });
    wallLamp(k, 1.0, 1.95); wallLamp(k, -3.1, 1.95);
    windowBox(k, -4.4, 0.94, 1.25, 'geranium', JOINERY);
    for (const [x, z, a, h] of [[-1.0, 0.4, 0.05, 0], [-1.05, 0.42, -0.08, 0.29], [-1.62, 0.38, 0.12, 0]]) { k.frame(x, l.ground(-d / 2 - z, -x) + h, z, a); crate(k); k.pop(); }
  });
  onSide(k, 'R', w, d, () => { k.frame(-1.0, l.ground(-1, -6.5) + 0.0, 0.42, 0.06, 0, 0); bicycle(k, rgb('#7a2f2b')); k.pop(); k.frame(0.75, l.ground(0.8, -6.5), 0.5, 0.1); bicycle(k, rgb('#31505f'), false); k.pop(); });
  for (const e of [-1, 1]) pot(k, 'box', d / 2 + 0.35, 0, e * 0.98, 1.25, true);
  solid(k, w, d, -1, 6);
  k.place(d / 2 + 3.2, 0.8, 0, 3.4, 'The Twelfth Man', 'Named for the player who carries the drinks. The scones are out by two, and gone by the tea interval.');
  k.place(-d / 2 - 0.9, 1.0, -3.1, 1.8, 'The tea hatch', 'Serves the grass bank on match days. Cups come back to the crate by the kitchen door, most of them.');
  closeLot(l, head, 0.42);
}
