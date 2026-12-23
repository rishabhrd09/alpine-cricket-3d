// The pavilion: a two-storey Edwardian clubhouse in weatherboard and schist under red corrugated iron. Two steep gabled
// wings hold a verandah and balcony between them, and a third gable over the players' steps carries the clock.
// Local frame: +x out of the front door towards the pitch, z along the front, y up from the outfield.
import * as THREE from 'three';
import { inject, patchMaterial } from '../core/shading.ts';
import { TAU } from '../core/math.ts';
import { GeoBuilder, shade, type P3, type RGB } from './geo.ts';
import { PAVILION, fromPavilion, groundHeight } from './stadium-bank.ts';
import { barge, bracket, downpipe, finial, gable, gutter, roofPlane, roofShape, wall, type Opening, type WallStyle } from './stadium-joinery.ts';
import { Kit, PAINT, balustrade, steps, turnedPost } from './stadium-kit.ts';
import { LAMPS } from './stadium-shelter.ts';
import { furnishLongRoom, slattedBench } from './stadium-furniture.ts';
import { SITE } from './site-plan.ts';
import type { Blocker, Floor, PointOfInterest } from './types.ts';
import type { SignName } from './stadium-signs.ts';
import type { Seat } from './stadium-seats.ts';

const P = PAVILION, PAV = SITE.pavilion;
const RIDGE_X = (P.back + P.front) / 2, MAIN = 0.7265, WING = 1.072, SKIN = 0.1;
/** The balcony roof, shallower than the main slope and tucked under it: eaves and head of its upper face. */
const LEAN = { ex: P.deck + 0.42, ey: 7.46, ax: P.front + 0.1, ay: P.plate + SKIN - 0.1 * MAIN - 0.14 };
const leanTo = (x: number): number => LEAN.ey + ((LEAN.ex - x) / (LEAN.ex - LEAN.ax)) * (LEAN.ay - LEAN.ey);
/** Opal glass: white by day, and the room material's own lamplight in the evening. */
const LAMP: RGB = [2.4, 2.25, 1.95];
const CREAM = PAINT.cream, WHITE = PAINT.white, GREEN = PAINT.green, IRON = PAINT.iron;

/** Works in the frame of a wall: outward is +x, at plan position (x, z). */
function on(kit: Kit, x: number, z: number, yaw: number, f: () => void): void { kit.push(x, 0, z, yaw); f(); kit.pop(); }
const EAST = -Math.PI / 2, WEST = Math.PI / 2, REAR = Math.PI;

function walls(kit: Kit): void {
  const board: WallStyle = { stuff: 'board', col: CREAM, frame: WHITE, sash: GREEN }, stone: WallStyle = { stuff: 'schist', col: PAINT.schist, frame: WHITE, sash: GREEN, reveal: 0.2 };
  const { floor: F0, balcony: F1, plate: PL } = P;
  const sash = (z: number, y: number, w = 1.05, h = 1.75): Opening => ({ z, y, w, h, kind: 'sash' });

  // long room and balcony wall
  on(kit, P.front, 0, 0, () => {
    const clear = (z: number, w: number): Opening => ({ z, y: F0 + 0.62, w, h: 2.0, kind: 'light', clear: true });
    wall(kit, -P.inner, P.inner, F0, F1, [
      { z: 0, y: F0, w: 2.1, h: 2.75, kind: 'french', clear: true }, clear(-2.55, 1.5), clear(2.55, 1.5), clear(-4.85, 1.5), clear(4.85, 1.5), clear(-7.15, 1.5),
      { z: -9.9, y: F0, w: 1.05, h: 2.15, kind: 'door' },
    ], board);
    wall(kit, -P.inner, P.inner, F1, PL, [0, -3.7, 3.7, -7.1, 7.1, -10.2].map((z): Opening => ({ z, y: F1, w: 1.5, h: 2.5, kind: 'french' })), board);
  });
  // wings: stone below, boards above
  for (const s of [-1, 1]) {
    const mid = (s * (P.inner + P.outer)) / 2, half = (P.outer - P.inner) / 2;
    on(kit, P.wingFront, mid, 0, () => {
      wall(kit, -half, half, F0, F1, [{ z: -2.35, y: F0 + 0.85, w: 0.7, h: 1.8, kind: 'sash' }, { z: 2.35, y: F0 + 0.85, w: 0.7, h: 1.8, kind: 'sash' }], stone);
      wall(kit, -half, half, F1, PL, [{ z: -1.12, y: F1 + 0.75, w: 0.9, h: 1.9, kind: 'sash' }, { z: 0, y: F1 + 0.75, w: 1.05, h: 1.9, kind: 'sash' }, { z: 1.12, y: F1 + 0.75, w: 0.9, h: 1.9, kind: 'sash' }], board);
    });
    // outer side; the frame's z runs along the depth of the building, one way or the other
    on(kit, 0, s * P.outer, s > 0 ? EAST : WEST, () => {
      const z = (x: number): number => (s > 0 ? -x : x), a = Math.min(z(P.back), z(P.wingFront)), b = Math.max(z(P.back), z(P.wingFront));
      wall(kit, a, b, F0, F1, [sash(z(3.4), F0 + 0.85), { z: z(0.2), y: F0, w: 1.05, h: 2.15, kind: 'door' }, sash(z(-3.4), F0 + 0.85)], stone);
      wall(kit, a, b, F1, PL, [sash(z(3.4), F1 + 0.75), sash(z(0.2), F1 + 0.75), sash(z(-3.4), F1 + 0.75)], board);
    });
    // the return behind the verandah: dressing-room door below, balcony door above
    on(kit, 0, s * P.inner, s > 0 ? WEST : EAST, () => {
      const z = (x: number): number => (s > 0 ? x : -x), a = Math.min(z(P.front), z(P.wingFront)), b = Math.max(z(P.front), z(P.wingFront));
      wall(kit, a, b, F0, F1, s < 0 ? [{ z: z(4.3), y: F0, w: 1.0, h: 2.15, kind: 'door' }] : [{ z: z(4.75), y: F0, w: 0.9, h: 2.15, kind: 'door' }], stone);
      wall(kit, a, b, F1, PL, [{ z: z(4.75), y: F1, w: 0.9, h: 2.1, kind: 'door' }], board);
    });
  }
  on(kit, P.back, 0, REAR, () => {
    wall(kit, -P.outer, P.outer, F0, F1, [-16, -13.4, -9.6, -6.2, -2.8, 6.2, 9.6, 13.4, 16].map((z) => sash(z, F0 + 0.85)).concat({ z: 1.6, y: F0, w: 1.5, h: 2.3, kind: 'door' }), board);
    wall(kit, -P.outer, P.outer, F1, PL, [-16, -13.4, -9.6, -6.2, -2.8, 1.6, 6.2, 9.6, 13.4, 16].map((z) => sash(z, F1 + 0.75)), board);
  });

  // plinth, string courses, frieze and corner boards
  const stoneB = kit.of('schist'), cap = kit.of('flag'), t = kit.of('trim');
  const plinth = (x0: number, x1: number, z0: number, z1: number, top: number): void => {
    stoneB.box((x0 + x1) / 2, (top - 0.6) / 2, (z0 + z1) / 2, x1 - x0 + 0.12, top + 0.6, z1 - z0 + 0.12, { color: PAINT.schist, skip: ['ny'] });
  };
  plinth(P.back, P.front, -P.inner, P.inner, F0 - 0.08);
  for (const s of [-1, 1]) plinth(P.back, P.wingFront, s > 0 ? P.inner : -P.outer, s > 0 ? P.outer : -P.inner, F0 - 0.08);
  plinth(P.front, P.deck - 0.16, -P.inner, P.inner, F0 - 0.14);
  for (const s of [-1, 1]) {
    const mid = (s * (P.inner + P.outer)) / 2, w = P.outer - P.inner, cx = (P.back + P.wingFront) / 2, L = P.wingFront - P.back;
    cap.box(cx, F0 - 0.04, mid, L + 0.24, 0.09, w + 0.24, { color: PAINT.flag, bevel: 0.015 });
    for (const [y, h, k] of [[F1 - 0.02, 0.26, 0.05], [PL - 0.17, 0.34, 0.03]] as const) {
      t.box(P.wingFront + k / 2, y, mid, k, h, w + k * 2, { color: WHITE });
      t.box(cx, y, s * (P.outer + k / 2), L, h, k, { color: WHITE });
      t.box(P.wingFront + k, y + h / 2 + 0.02, mid, k * 2 + 0.05, 0.05, w + 0.16, { color: WHITE, bevel: 0.01 });
    }
    for (const z of [P.inner + 0.07, P.outer - 0.07]) t.box(P.wingFront + 0.016, (F1 + PL) / 2, s * z, 0.034, PL - F1, 0.15, { color: WHITE });
    t.box(P.wingFront - 0.07, (F1 + PL) / 2, s * (P.outer + 0.016), 0.15, PL - F1, 0.034, { color: WHITE });
    t.box(P.back + 0.07, (F0 + PL) / 2, s * (P.outer + 0.016), 0.15, PL - F0, 0.034, { color: WHITE });
    t.box(P.back - 0.016, (F0 + PL) / 2, s * (P.outer - 0.07), 0.034, PL - F0, 0.15, { color: WHITE });
  }
  for (const [y, h] of [[F1 - 0.02, 0.22], [PL - 0.15, 0.3]] as const) t.box(P.back - 0.015, y, 0, 0.034, h, P.outer * 2, { color: WHITE });
  cap.box((P.back + P.front) / 2, F0 - 0.04, 0, P.front - P.back + 0.24, 0.09, P.inner * 2, { color: PAINT.flag, bevel: 0.015 });
}

/** Canted bay window with its own little iron roof, on the front of each wing. */
function bays(kit: Kit): void {
  const F0 = P.floor, y0 = F0 + 0.72, h = 2.05, out = 0.95, wide = 1.35, narrow = 0.8, t = kit.of('trim');
  for (const s of [-1, 1]) {
    const zc = (s * (P.inner + P.outer)) / 2, x0 = P.wingFront;
    const pts: [number, number][] = [[x0, zc + wide], [x0 + out, zc + narrow], [x0 + out, zc - narrow], [x0, zc - wide]];
    kit.of('schist').prism([...pts, [x0 - 0.05, zc]], -0.4, y0 - 0.04, PAINT.schist, null);
    t.prism(pts.map(([x, z]): [number, number] => [x0 + (x - x0) * 1.07, zc + (z - zc) * 1.04]), y0 - 0.06, y0, WHITE);
    t.prism(pts.map(([x, z]): [number, number] => [x0 + (x - x0) * 1.04, zc + (z - zc) * 1.02]), y0 + h, y0 + h + 0.3, WHITE);
    for (let i = 0; i < 3; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1], L = Math.hypot(bx - ax, bz - az);
      // outward normal of each face: turn its run a quarter
      const nx = -(bz - az) / L, nz = (bx - ax) / L;
      on(kit, (ax + bx) / 2, (az + bz) / 2, Math.atan2(-nz, nx), () => wall(kit, -L / 2, L / 2, y0, y0 + h, [{ z: 0, y: y0 + 0.05, w: L - 0.24, h: h - 0.14, kind: 'sash' }], { stuff: 'trim', col: WHITE, frame: WHITE, sash: GREEN, reveal: 0.06 }));
    }
    const top = y0 + h + 0.3, e = pts.map(([x, z]): P3 => [x0 + (x - x0) * 1.2, top - 0.02, zc + (z - zc) * 1.12]), r: P3[] = [[x0, top + 0.62, zc + wide * 0.62], [x0, top + 0.62, zc - wide * 0.62]];
    const roof = kit.of('roof');
    roof.quad(e[1], e[2], r[1], r[0], IRON, [1, 0.6, 0]);
    roof.tri(e[0], e[1], r[0], IRON); roof.tri(e[2], e[3], r[1], IRON);
  }
}

function roofs(kit: Kit): void {
  const PL = P.plate, y0 = PL + SKIN, main = (x: number): number => y0 + (Math.min(P.front - x, x - P.back)) * MAIN, cap = kit.of('metal');
  const ridge = y0 + (P.front - RIDGE_X) * MAIN, fx = P.front + 0.32, bx = P.back - 0.55;
  // the main slopes stop at the valleys where the steeper wing roofs come down to meet them
  const valley = (x: number): number => P.inner + (Math.min(P.front - x, x - P.back) * MAIN) / WING + 0.06, zEnd = valley(RIDGE_X), zf = valley(fx), zb = valley(bx);
  roofPlane(kit, [fx, main(fx), zf], [fx, main(fx), -zf], [RIDGE_X, ridge, -zEnd], [RIDGE_X, ridge, zEnd], IRON);
  roofPlane(kit, [bx, main(bx), -zb], [bx, main(bx), zb], [RIDGE_X, ridge, zEnd], [RIDGE_X, ridge, -zEnd], IRON);
  const ridgeCap = (a: P3, b: P3): void => { cap.beam(a, b, 0.085, 7, shade(IRON, 0.9)); };
  ridgeCap([RIDGE_X, ridge + 0.02, zEnd], [RIDGE_X, ridge + 0.02, -zEnd]);
  gutter(kit, [bx - 0.05, main(bx) - 0.08, 11.6], [bx - 0.05, main(bx) - 0.08, -11.6], GREEN);
  for (const z of [-11.2, -4.6, 4.6, 11.2]) downpipe(kit, P.back - 0.08, 0, PL - 0.1, z, GREEN);

  const bz = P.inner - 0.3, { ex, ey, ax, ay } = LEAN;
  roofPlane(kit, [ex, ey, bz], [ex, ey, -bz], [ax, ay, -bz], [ax, ay, bz], shade(IRON, 1.04));
  gutter(kit, [ex + 0.05, ey - 0.06, bz], [ex + 0.05, ey - 0.06, P.bay + 0.3], GREEN);
  gutter(kit, [ex + 0.05, ey - 0.06, -bz], [ex + 0.05, ey - 0.06, -P.bay - 0.3], GREEN);

  // wings, gabled front and rear
  const wr = y0 + (P.outer - P.inner) / 2 * WING, x1 = P.wingFront + 0.5, x0 = P.back - 0.5, drop = 0.42;
  for (const s of [-1, 1]) {
    const mid = (s * (P.inner + P.outer)) / 2, half = (P.outer - P.inner) / 2 + drop, low = y0 - drop * WING;
    roofPlane(kit, [x0, low, mid + half], [x1, low, mid + half], [x1, wr, mid], [x0, wr, mid], IRON);
    roofPlane(kit, [x1, low, mid - half], [x0, low, mid - half], [x0, wr, mid], [x1, wr, mid], IRON);
    ridgeCap([x0, wr + 0.02, mid], [x1, wr + 0.02, mid]);
    for (const e of [1, -1]) gutter(kit, [x0 + 0.1, low - 0.07, mid + e * (half + 0.04)], [x1 - 0.1, low - 0.07, mid + e * (half + 0.04)], GREEN);
    for (const [x, d] of [[x1, 1], [x0, -1]] as const) {
      for (const e of [1, -1]) barge(kit, [x, wr, mid], [x, low, mid + e * half], [d, 0, 0], WHITE, 0.3);
      finial(kit, x + d * 0.04, wr - 0.1, mid, 0.95, WHITE);
    }
    on(kit, P.wingFront, mid, 0, () => gableEnd(kit, half - drop, PL, wr - SKIN));
    on(kit, P.back, mid, REAR, () => gableEnd(kit, half - drop, PL, wr - SKIN));
    downpipe(kit, P.wingFront + 0.07, 0, PL - 0.3, s * (P.outer - 0.12), GREEN);
  }

  // the clock gable over the players' steps
  const gx = P.deck + 0.12, gb = P.bay, gy = 7.36, gr = gy + SKIN + gb * 0.98, gd = 0.42, gl = gy + SKIN - gd * 0.98, gf = gx + 0.42, gback = P.front - (gr - y0) / MAIN;
  // its slopes end in valleys on the balcony roof and then on the main roof; anything below those would hang through the ceiling
  for (const s of [-1, 1]) {
    const c: P3 = [ex, ey, (s * (gr - ey)) / 0.98], d: P3 = [ax, main(ax), (s * (gr - main(ax))) / 0.98], e: P3 = [gback, gr, 0];
    roofShape(kit, [[gf, gr, 0], [gf, gl, s * (gb + gd)], [ex, gl, s * (gb + gd)], c, d, e], IRON);
    cap.beam(c, d, 0.05, 5, shade(IRON, 0.55)); cap.beam(d, e, 0.05, 5, shade(IRON, 0.55));
  }
  ridgeCap([gback, gr + 0.02, 0], [gf, gr + 0.02, 0]);
  for (const e of [1, -1]) barge(kit, [gf, gr, 0], [gf, gl, e * (gb + gd)], [1, 0, 0], WHITE, 0.32);
  finial(kit, gf + 0.04, gr - 0.1, 0, 1.1, WHITE);
  on(kit, gx, 0, 0, () => {
    gable(kit, -gb, gb, gy, gr - SKIN, 'board', CREAM);
    kit.of('trim').box(0.03, gy + 0.09, 0, 0.09, 0.2, gb * 2, { color: WHITE, bevel: 0.012 });
    // turned drops along the foot of the gable
    for (let i = 0; i < 25; i++) kit.of('trim').lathe(0.03, gy - 0.16, -gb + 0.12 + (i * (gb * 2 - 0.24)) / 24, [[0, 0], [0.03, 0.035], [0.018, 0.075], [0.03, 0.1], [0.03, 0.15]], 6, WHITE);
  });
  // close the back of the gable so nothing shows daylight under its roof
  on(kit, gx - 0.12, 0, REAR, () => gable(kit, -gb, gb, gy, gr - SKIN, 'trim', shade(CREAM, 0.9)));
}
/** Dressing of a wing's gable: shingled look by a boarded panel, king post, brace and a round louvre. */
function gableEnd(kit: Kit, half: number, y: number, top: number): void {
  const t = kit.of('trim'), h = top - y;
  gable(kit, -half, half, y, top, 'board', shade(CREAM, 0.97));
  t.box(0.03, y + 0.04, 0, 0.07, 0.16, half * 2, { color: WHITE });
  // a pierced truss in the apex
  t.box(0.3, y + h * 0.58, 0, 0.07, 0.13, half * 2 * 0.42 + 0.1, { color: WHITE });
  t.box(0.3, y + h * 0.77, 0, 0.09, h * 0.5, 0.11, { color: WHITE });
  for (const s of [-1, 1]) { t.bar([0.3, y + h * 0.58, s * half * 0.2], [0.3, y + h * 0.84, 0], 0.05, 0.08, WHITE); t.sphere(0.3, y + h * 0.5, s * half * 0.41, 0.06, 0.06, 0.06, 8, 6, WHITE); }
  t.sphere(0.3, y + h * 0.5, 0, 0.07, 0.09, 0.07, 8, 6, WHITE);
  // louvred vent
  const r = 0.42, cy = y + h * 0.3, ringPts: P3[] = [];
  for (let i = 0; i < 24; i++) { const a = (i / 24) * TAU; ringPts.push([0.03, cy + Math.sin(a) * r, Math.cos(a) * r]); }
  t.tube(ringPts, 0.05, 6, WHITE, true);
  for (let i = 0; i < 6; i++) { const yy = cy - r + ((i + 0.5) / 6) * 2 * r, w = Math.sqrt(Math.max(0, r * r - (yy - cy) ** 2)) * 2; t.box(0.02, yy, 0, 0.07, 0.11, w, { color: shade(GREEN, 1.15), roll: 0.5 }); }
}

const POSTS = [3.3, 6.2, 9.1] as const;
function verandah(kit: Kit): void {
  const t = kit.of('trim'), wood = kit.of('timber'), px = P.deck - 0.17, { floor: F0, balcony: F1, inner: Z } = P, top = 7.2;
  // decks, laid along the building
  wood.box((P.front + P.deck) / 2, F0 - 0.05, 0, P.deck - P.front, 0.1, Z * 2, { color: PAINT.deck, bevel: 0 });
  t.box(P.deck - 0.03, F0 - 0.1, 0, 0.09, 0.22, Z * 2, { color: WHITE, bevel: 0.012 });
  // balcony floor in three pieces round the stair well
  const well = STAIR.well;
  const slab = (x0: number, x1: number, z0: number, z1: number): void => {
    wood.box((x0 + x1) / 2, F1 - 0.03, (z0 + z1) / 2, x1 - x0, 0.06, z1 - z0, { color: PAINT.deck, skip: ['ny'] });
    t.quad([x0, F1 - 0.24, z0], [x1, F1 - 0.24, z0], [x1, F1 - 0.24, z1], [x0, F1 - 0.24, z1], PAINT.soffit, [0, -1, 0]);
  };
  slab(P.front, well.x1, -Z, well.z0); slab(well.x1, P.deck, -Z, Z); slab(P.front, well.x1, well.z1, Z);
  for (const [a, b] of [[[well.x1, well.z0], [well.x1, well.z1]], [[P.front, well.z0], [well.x1, well.z0]], [[P.front, well.z1], [well.x1, well.z1]]] as const) t.bar([a[0], F1 - 0.13, a[1]], [b[0], F1 - 0.13, b[1]], 0.03, 0.24, WHITE);
  t.box(P.deck - 0.02, F1 - 0.13, 0, 0.1, 0.34, Z * 2, { color: WHITE, bevel: 0.012 });
  t.box(P.deck + 0.03, F1 + 0.03, 0, 0.12, 0.06, Z * 2, { color: GREEN, bevel: 0.01 });
  t.box(P.deck + 0.02, F0 + 0.02, 0, 0.08, 0.06, Z * 2, { color: GREEN, bevel: 0.01 });
  // joists showing under the balcony
  for (let i = 0; i <= 32; i++) { const z = -Z + 0.3 + (i * (Z * 2 - 0.6)) / 32; if (z < well.z0 - 0.1 || z > well.z1) t.box((P.front + P.deck) / 2, F1 - 0.3, z, P.deck - P.front - 0.2, 0.12, 0.06, { color: shade(WHITE, 0.62), skip: ['py'] }); }
  for (const s of [-1, 1]) {
    for (const z of POSTS) {
      turnedPost(t, px, F0, F1 - 0.34, s * z, 0.085, WHITE);
      turnedPost(t, px, F1, top - 0.02, s * z, 0.075, WHITE);
      for (const d of [-1, 1]) {
        if (z === P.bay && d === -s) continue;
        bracket(kit, px, F1 - 0.36, s * z + d * 0.09, 0, d, 0.5, WHITE);
        bracket(kit, px, top - 0.2, s * z + d * 0.08, 0, d, 0.42, WHITE);
      }
    }
    t.box(px, (F0 + F1 - 0.34) / 2, s * (Z - 0.06), 0.16, F1 - 0.34 - F0, 0.12, { color: WHITE });
    t.box(px, (F1 + top) / 2, s * (Z - 0.06), 0.15, top - F1, 0.12, { color: WHITE });
    // balustrades between the posts
    const stops = [...POSTS, Z];
    for (let i = 0; i + 1 < stops.length; i++) for (const y of [F0, F1]) balustrade(t, px, s * (stops[i] + 0.09), px, s * (stops[i + 1] - 0.09), y, 0.98, WHITE, 0.115, true);
  }
  balustrade(t, px, -P.bay + 0.09, px, P.bay - 0.09, F1, 0.98, WHITE, 0.115, true);
  // beams, and a sawn valance hanging between the upper posts
  t.box(px, F1 - 0.42, 0, 0.14, 0.2, Z * 2, { color: WHITE, bevel: 0.01 });
  t.box(px, top + 0.08, 0, 0.14, 0.24, Z * 2, { color: WHITE, bevel: 0.01 });
  const n = Math.round((Z * 2) / 0.1);
  for (let i = 0; i < n; i++) {
    const z = -Z + ((i + 0.5) / n) * Z * 2, h = 0.17;
    if (Math.abs(z) < P.bay) continue;
    t.quad([px + 0.03, top - h, z + 0.034], [px + 0.03, top - h, z - 0.034], [px + 0.03, top, z - 0.034], [px + 0.03, top, z + 0.034], GREEN, [1, 0, 0]);
    t.tri([px + 0.03, top - h - 0.055, z], [px + 0.03, top - h, z - 0.034], [px + 0.03, top - h, z + 0.034], GREEN);
  }
  // open rafters under the balcony roof
  for (let i = 0; i <= 26; i++) { const z = -Z + 0.45 + (i * (Z * 2 - 0.9)) / 26; t.bar([P.front, leanTo(P.front) - 0.13, z], [P.deck + 0.36, leanTo(P.deck + 0.36) - 0.13, z], 0.05, 0.1, shade(WHITE, 0.62)); }
}

/** Opal globes hung along both storeys; what they light is worked out in stadium-shelter. */
function verandahLamps(kit: Kit): void {
  const { gap, n, x, drop } = LAMPS.pavilion;
  for (let k = -n; k <= n; k++) for (const top of [P.balcony - 0.24, 7.71]) {
    kit.of('metal').cyl(x, top - drop + 0.14, top, k * gap, 0.012, 0.012, 6, PAINT.brass, 'none');
    kit.of('metal').lathe(x, top - drop + 0.1, k * gap, [[0.085, 0], [0.07, 0.04], [0.02, 0.07]], 12, PAINT.brass);
    kit.of('room').sphere(x, top - drop, k * gap, 0.12, 0.115, 0.12, 14, 9, LAMP);
  }
}

/** Stair from verandah to balcony, against the long-room wall, rising towards +z. */
const STAIR = { x0: P.front + 0.06, x1: P.front + 1.18, z0: 6.95, z1: 11.6, well: { x1: P.front + 1.26, z0: 8.35, z1: 11.6 } } as const;
function stair(kit: Kit): void {
  const n = 19, rise = (P.balcony - P.floor) / n, go = (STAIR.z1 - STAIR.z0) / n, wood = kit.of('timber'), t = kit.of('trim'), xm = (STAIR.x0 + STAIR.x1) / 2, w = STAIR.x1 - STAIR.x0;
  for (let i = 0; i < n; i++) {
    const z = STAIR.z0 + (i + 0.5) * go, y = P.floor + (i + 1) * rise;
    wood.box(xm, y - 0.02, z - 0.012, w - 0.06, 0.04, go + 0.03, { color: PAINT.deck, bevel: 0.008 });
    t.box(xm, y - rise / 2 - 0.02, z - go / 2 + 0.012, w - 0.08, rise, 0.02, { color: shade(WHITE, 0.95) });
  }
  const h = P.balcony - P.floor, slope = h / (STAIR.z1 - STAIR.z0);
  for (const x of [STAIR.x0 + 0.02, STAIR.x1 - 0.02]) t.bar([x, P.floor - 0.02, STAIR.z0 - 0.06], [x, P.balcony - 0.1, STAIR.z1 - 0.06], 0.045, 0.3, WHITE, [0, 1, 0]);
  const rail = (z: number): number => P.floor + (z - STAIR.z0) * slope + 1.0;
  t.bar([STAIR.x1 - 0.02, rail(STAIR.z0), STAIR.z0], [STAIR.x1 - 0.02, rail(STAIR.z1), STAIR.z1], 0.06, 0.055, GREEN);
  for (let i = 0; i < 26; i++) { const z = STAIR.z0 + ((i + 0.5) / 26) * (STAIR.z1 - STAIR.z0); t.box(STAIR.x1 - 0.02, rail(z) - 0.47, z, 0.028, 0.86, 0.028, { color: WHITE, skip: ['py', 'ny'] }); }
  turnedPost(t, STAIR.x1 - 0.02, P.floor, P.floor + 1.12, STAIR.z0 - 0.03, 0.05, WHITE, 10);
  balustrade(t, STAIR.well.x1, STAIR.well.z0, STAIR.well.x1, STAIR.well.z1 - 0.7, P.balcony, 0.98, WHITE, 0.115, true);
  balustrade(t, P.front + 0.05, STAIR.well.z0, STAIR.well.x1, STAIR.well.z0, P.balcony, 0.98, WHITE, 0.115, true);
}

function entrance(kit: Kit): void {
  const n = 5, rise = (P.floor - P.ground) / n, go = 0.33, x0 = P.deck + go * n, s = kit.of('flag');
  steps(s, x0, P.ground, 0, P.stepW, n, rise, go, PAINT.flag, 0.018);
  for (const e of [-1, 1]) {
    const z = e * (P.stepW / 2 + 0.24);
    kit.of('schist').box((P.deck + x0) / 2 + 0.05, (P.floor + 0.12 - 0.5) / 2 + 0.02, z, x0 - P.deck + 0.25, P.floor + 0.66, 0.46, { color: PAINT.schist, skip: ['ny'] });
    s.box((P.deck + x0) / 2 + 0.05, P.floor + 0.2, z, x0 - P.deck + 0.36, 0.08, 0.58, { color: PAINT.flag, bevel: 0.016 });
    // lamp standard on each cheek
    kit.of('metal').lathe(x0 - 0.05, P.floor + 0.24, z, [[0.13, 0], [0.13, 0.05], [0.06, 0.1], [0.045, 0.5], [0.035, 1.55], [0.09, 1.62], [0.1, 1.68]], 12, PAINT.dark);
    kit.of('room').sphere(x0 - 0.05, P.floor + 2.1, z, 0.17, 0.2, 0.17, 14, 10, LAMP);
    kit.of('metal').lathe(x0 - 0.05, P.floor + 2.27, z, [[0.12, 0], [0.05, 0.05], [0.015, 0.09], [0, 0.16]], 10, PAINT.dark);
  }
  kit.of('metal').beam([x0 + 0.1, P.ground + 0.95, 0], [P.deck, P.floor + 0.95, 0], 0.022, 8, PAINT.dark);
  for (const [x, y] of [[x0 + 0.02, P.ground], [P.deck + 0.08, P.floor]] as const) kit.of('metal').cyl(x, y, y + 0.95, 0, 0.02, 0.02, 8, PAINT.dark);
  // painted name over the steps, door boards beside their doors
  const name = (sign: SignName, x: number, y: number, z: number, w: number, h: number, yaw = 0): void => { kit.sign(sign, x, y, z, w, h, yaw); };
  kit.of('trim').box(P.deck + 0.02, P.balcony + 0.55, 0, 0.05, 0.66, 3.7, { color: GREEN, bevel: 0.012 });
  name('pavilion', P.deck + 0.055, P.balcony + 0.55, 0, 3.6, 0.6);
  name('longroom', P.front + 0.05, P.floor + 3.05, 0, 1.3, 0.26);
  name('home', P.front + 0.04, P.floor + 2.42, -9.9, 1.0, 0.2);
  on(kit, 4.75, P.inner - 0.03, WEST, () => name('visitors', 0.01, P.floor + 2.42, 0, 1.0, 0.2));
  on(kit, 4.3, -P.inner + 0.03, EAST, () => name('members', 0.01, P.floor + 2.42, 0, 1.0, 0.2));
  name('notice', P.front + 0.05, P.floor + 1.55, -8.65, 0.9, 0.62);
}

function crown(kit: Kit): void {
  const t = kit.of('trim'), stone = kit.of('schist'), ridge = P.plate + SKIN + (P.front - RIDGE_X) * MAIN, y = ridge - 0.75;
  // louvred lantern astride the ridge
  t.box(RIDGE_X, y + 0.5, 0, 1.75, 1.0, 1.75, { color: WHITE });
  t.box(RIDGE_X, y + 1.03, 0, 1.95, 0.08, 1.95, { color: WHITE, bevel: 0.015 });
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    on(kit, RIDGE_X + Math.cos(a) * 0.72, -Math.sin(a) * 0.72, a, () => {
      wall(kit, -0.72, 0.72, y + 1.07, y + 2.2, [{ z: 0, y: y + 1.2, w: 0.95, h: 0.85, kind: 'louvre', col: shade(GREEN, 1.2) }], { stuff: 'trim', col: WHITE, frame: WHITE, sash: GREEN, reveal: 0.12 });
      kit.of('trim').box(-0.02, y + 1.63, 0.7, 0.12, 1.14, 0.12, { color: WHITE });
    });
  }
  const e = 0.98, yy = y + 2.2;
  t.box(RIDGE_X, yy + 0.05, 0, e * 2, 0.12, e * 2, { color: WHITE, bevel: 0.02 });
  const prof: [number, number][] = [[e + 0.05, 0.1], [0.7, 0.34], [0.46, 0.66], [0.27, 1.05], [0.1, 1.5]], roof = kit.of('roof');
  for (let i = 0; i + 1 < prof.length; i++) for (let k = 0; k < 4; k++) {
    const [r0, h0] = prof[i], [r1, h1] = prof[i + 1];
    kit.push(RIDGE_X, yy, 0, (k * Math.PI) / 2);
    roof.quad([r0, h0, r0], [r0, h0, -r0], [r1, h1, -r1], [r1, h1, r1], IRON, [1, 0.5, 0]);
    kit.pop();
  }
  const m = kit.of('metal');
  m.lathe(RIDGE_X, yy + 1.46, 0, [[0.12, 0], [0.16, 0.06], [0.05, 0.14], [0.09, 0.24], [0.03, 0.34], [0.022, 1.5], [0, 1.55]], 10, PAINT.dark);
  // weathervane: an arrow with a kea on it
  kit.push(RIDGE_X, yy + 2.55, 0, 0.9);
  m.beam([-0.62, 0, 0], [0.6, 0, 0], 0.016, 6, PAINT.dark);
  m.tri([0.82, 0, 0], [0.56, 0.11, 0.004], [0.56, -0.11, 0.004], PAINT.dark); m.tri([0.82, 0, 0], [0.56, -0.11, -0.004], [0.56, 0.11, -0.004], PAINT.dark);
  const bird: [number, number][] = [[-0.42, 0.06], [-0.3, 0.12], [-0.1, 0.13], [0.06, 0.26], [0.02, 0.38], [0.1, 0.45], [0.2, 0.42], [0.25, 0.34], [0.17, 0.33], [0.16, 0.2], [0.04, 0.05], [-0.1, 0.02]];
  for (let i = 1; i + 1 < bird.length; i++) for (const s of [1, -1]) {
    const a: P3 = [bird[0][0], bird[0][1], s * 0.006], b: P3 = [bird[i][0], bird[i][1], s * 0.006], c: P3 = [bird[i + 1][0], bird[i + 1][1], s * 0.006];
    if (s > 0) m.tri(a, c, b, PAINT.dark); else m.tri(a, b, c, PAINT.dark);
  }
  kit.pop();
  for (const z of [-8.4, 8.4]) {
    const x = -3.6, base = P.plate + 1.2, top = ridge + 1.35;
    stone.box(x, (base + top) / 2, z, 0.95, top - base, 1.35, { color: PAINT.schist, skip: ['ny'] });
    kit.of('flag').box(x, top + 0.05, z, 1.16, 0.12, 1.56, { color: PAINT.flag, bevel: 0.02 });
    kit.of('flag').box(x, top - 0.42, z, 1.06, 0.09, 1.46, { color: PAINT.flag, bevel: 0.015 });
    for (const dz of [-0.36, 0.36]) kit.of('trim').lathe(x, top + 0.1, z + dz, [[0.15, 0], [0.13, 0.32], [0.16, 0.38], [0.16, 0.44], [0.12, 0.44], [0.12, 0.3]], 12, PAINT.rust);
    kit.of('metal').box(x, base + 0.62, z, 1.05, 0.05, 1.45, { color: PAINT.dark });
  }
}

/** Dial and bezel in the gable. The hands are a mesh of their own, turned in the vertex shader to the real local time. */
export const CLOCK = { x: P.deck + 0.17, y: 8.56, r: 0.8 } as const;
function clockFace(kit: Kit, uv: readonly number[]): void {
  const { x, y, r } = CLOCK, b = kit.of('print'), n = 40, [u0, v0, u1, v1] = uv, um = (u0 + u1) / 2, vm = (v0 + v1) / 2, k = 0.965;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU, c = ((i + 1) / n) * TAU, p = (t: number): P3 => [x, y + Math.sin(t) * r, -Math.cos(t) * r], q = (t: number): [number, number] => [um + (Math.cos(t) * (u1 - u0) * k) / 2, vm + (Math.sin(t) * (v1 - v0) * k) / 2];
    kit.picture(b, () => b.tri([x, y, 0], p(a), p(c), [1, 1, 1], [um, vm, ...q(a), ...q(c)]));
  }
  const ringPts = (q: number, d: number): P3[] => Array.from({ length: 36 }, (_, i): P3 => { const a = (i / 36) * TAU; return [x + d, y + Math.sin(a) * q, Math.cos(a) * q]; });
  kit.of('metal').tube(ringPts(r + 0.02, 0.03), 0.055, 8, PAINT.dark, true);
  kit.of('trim').tube(ringPts(r + 0.13, 0.0), 0.075, 8, PAINT.white, true);
}
function clockHands(): { mesh: THREE.Mesh; set(d: Date): void } {
  const b = new GeoBuilder(), hand: number[] = [], ink: RGB = [0.012, 0.013, 0.015];
  const pointer = (L: number, w: number, x: number, id: number): void => {
    b.box(x, L * 0.36, 0, 0.014, L * 0.92, w, { color: ink });
    b.tri([x + 0.007, L * 0.86, w * 1.3], [x + 0.007, L * 0.86, -w * 1.3], [x + 0.007, L * 1.02, 0], ink);
    while (hand.length < b.pos.length / 3) hand.push(id);
  };
  pointer(0.43, 0.05, 0.035, 0);
  pointer(0.66, 0.034, 0.055, 1);
  b.push(0.06, 0, 0, 0, 1, 0, -Math.PI / 2).cyl(0, -0.02, 0.02, 0, 0.05, 0.05, 14, ink).pop();
  while (hand.length < b.pos.length / 3) hand.push(1);
  const u = { value: new THREE.Vector2() }, m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4 });
  m.name = 'clock-hands';
  patchMaterial(m, 'clock-hands', (sh) => {
    sh.uniforms.uHands = u;
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', `attribute float aHand;\nuniform vec2 uHands;
vec3 turnHand( vec3 p ) { float a = aHand < 0.5 ? uHands.x : uHands.y, c = cos( a ), s = sin( a ); return vec3( p.x, p.y * c + p.z * s, - p.y * s + p.z * c ); }`);
    sh.vertexShader = inject(sh.vertexShader, '#include <beginnormal_vertex>', '  objectNormal = turnHand( objectNormal );');
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', '  transformed = turnHand( transformed );');
  });
  const g = b.build('clock-hands');
  g.setAttribute('aHand', new THREE.Float32BufferAttribute(hand, 1));
  const mesh = new THREE.Mesh(g, m), [x, z] = fromPavilion(CLOCK.x, 0);
  mesh.name = 'clock-hands';
  mesh.position.set(x, CLOCK.y, z);
  mesh.rotation.y = PAV.yaw;
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;
  return { mesh, set(d) { const s = d.getSeconds() + d.getMinutes() * 60; u.value.set(((d.getHours() % 12) + s / 3600) * (TAU / 12), (s / 3600) * TAU); } };
}

/** Flagstones from the steps to the players' gate. */
function walk(kit: Kit): void {
  const b = kit.of('flag'), w = 1.15, pts: [number, number, number][] = [], end = [24.9, -1.83], start = [P.deck + 1.62, 0];
  for (let i = 0; i <= 22; i++) {
    const t = i / 22, lx = start[0] + (end[0] - start[0]) * t, lz = start[1] + (end[1] - start[1]) * t * t * (3 - 2 * t), [x, z] = fromPavilion(lx, lz);
    pts.push([lx, groundHeight(x, z) + 0.03, lz]);
  }
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay, az] = pts[i], [bx, by, bz] = pts[i + 1], wa = i === 0 ? P.stepW / 2 + 0.4 : i === 1 ? 2.1 : w, wb = i === 0 ? 2.1 : w, c = PAINT.flag;
    b.quad([ax, ay, az + wa], [bx, by, bz + wb], [bx, by, bz - wb], [ax, ay, az - wa], c, [0, 1, 0]);
    for (const s of [1, -1]) b.quad([ax, ay, az + s * wa], [bx, by, bz + s * wb], [bx, by - 0.12, bz + s * wb], [ax, ay - 0.12, az + s * wa], shade(c, 0.8), [0, 0, s]);
  }
}

export interface Pavilion { hands: THREE.Mesh; tick(now: Date): void; blockers: Blocker[]; floors: Floor[]; places: PointOfInterest[]; seats: Seat[]; dispose(): void }

export function buildPavilion(kit: Kit, uv: (n: SignName) => readonly number[]): Pavilion {
  const blockers: Blocker[] = [], floors: Floor[] = [], places: PointOfInterest[] = [], seats: Seat[] = [];
  kit.push(PAV.x, 0, PAV.z, PAV.yaw);
  walls(kit); bays(kit); roofs(kit); verandah(kit); verandahLamps(kit); stair(kit); entrance(kit); crown(kit); walk(kit);
  clockFace(kit, uv('clock'));
  furnishLongRoom(kit, P);

  // benches along verandah and balcony
  const F0 = P.floor, F1 = P.balcony;
  const row = (x: number, y: number, z: number, L: number, share: number): void => {
    slattedBench(kit, x, y, z, L, 0, WHITE);
    const n = Math.floor(L / 0.56);
    for (let i = 0; i < n; i++) if (((i * 7 + Math.round(z * 3)) % 10) / 10 < share) {
      const [wx, wz] = fromPavilion(x, z - L / 2 + (i + 0.5) * (L / n));
      seats.push({ x: wx, y: y + 0.44, z: wz, yaw: PAV.yaw, kind: 'verandah' });
    }
  };
  for (const z of [-10.4, -7.6, -4.8, 4.8]) row(4.85, F0, z, 2.3, 0.7);
  row(5.0, F0, 7.7, 2.3, 0.6); row(5.0, F0, 10.4, 2.3, 0.6);
  for (const z of [-10.4, -7.6, -4.8, -1.35, 1.35, 4.8, 7.6, 10.2]) row(5.05, F1, z, 2.3, 0.72);
  kit.pop();

  // where feet can and cannot go
  const block = (lx: number, lz: number, hx: number, hz: number, y0: number, y1: number): void => { const [x, z] = fromPavilion(lx, lz); blockers.push({ x, z, hx, hz, yaw: PAV.yaw, y0, y1 }); };
  const floor = (lx: number, lz: number, hx: number, hz: number, y: number, y2?: number, turn = 0): void => { const [x, z] = fromPavilion(lx, lz); floors.push({ x, z, hx, hz, yaw: PAV.yaw + turn, y, ...(y2 === undefined ? {} : { y2 }) }); };
  block((P.back + P.front) / 2, 0, (P.front - P.back) / 2, P.inner, 0, 12);
  for (const s of [-1, 1]) {
    block((P.back + P.wingFront) / 2, (s * (P.inner + P.outer)) / 2, (P.wingFront - P.back) / 2, (P.outer - P.inner) / 2, 0, 12);
    block(P.wingFront + 0.5, (s * (P.inner + P.outer)) / 2, 0.5, 1.2, 0, 4.2);
    block(P.deck - 0.17, (s * (P.bay + P.inner)) / 2, 0.08, (P.inner - P.bay) / 2, 0, F0 + 1);
    block(P.deck + 0.9, s * (P.stepW / 2 + 0.24), 0.9, 0.24, 0, F0 + 1);
  }
  block(P.deck - 0.17, 0, 0.08, P.inner, F1 - 0.2, F1 + 1);
  block(STAIR.well.x1, (STAIR.well.z0 + STAIR.well.z1 - 0.7) / 2, 0.06, (STAIR.well.z1 - STAIR.well.z0 - 0.7) / 2, F1 - 0.2, F1 + 1);
  block((P.front + STAIR.well.x1) / 2, STAIR.well.z0, 0.63, 0.06, F1 - 0.2, F1 + 1);
  block(STAIR.x1, (STAIR.z0 + STAIR.z1) / 2 + 0.8, 0.05, (STAIR.z1 - STAIR.z0) / 2 - 0.8, F0, F1 - 0.3);
  floor((P.front + P.deck) / 2, 0, (P.deck - P.front) / 2, P.inner, F0);
  floor(P.deck + 0.82, 0, 0.83, P.stepW / 2, F0, P.ground);
  floor((P.front + STAIR.well.x1) / 2, (-P.inner + STAIR.well.z0) / 2, 0.63, (P.inner + STAIR.well.z0) / 2, F1);
  floor((STAIR.well.x1 + P.deck) / 2, 0, (P.deck - STAIR.well.x1) / 2, P.inner, F1);
  floor((P.front + STAIR.well.x1) / 2, (STAIR.well.z1 + P.inner) / 2, 0.63, (P.inner - STAIR.well.z1) / 2, F1);
  floor((STAIR.x0 + STAIR.x1) / 2, (STAIR.z0 + STAIR.z1) / 2, (STAIR.z1 - STAIR.z0) / 2, 0.56, F0, F1, -Math.PI / 2);
  const place = (lx: number, lz: number, y: number, r: number, name: string, note: string): void => { const [x, z] = fromPavilion(lx, lz); places.push({ x, y, z, r, name, note }); };
  place(P.front + 0.6, 0, F0, 2.4, 'The Long Room', 'Captains, centuries and five-wicket hauls in gold leaf, back to 1908. Boots off, please.');
  place(P.deck - 0.8, 0, F1, 2.4, 'Captain\'s balcony', 'The best view of the bowler\'s arm in the valley. The clock overhead keeps local time.');
  place(P.deck + 2.6, 0, P.ground, 2.2, 'Players\' walk', 'Twenty paces of schist from the dressing rooms to the gate.');

  const c = clockHands();
  c.set(new Date());
  return { hands: c.mesh, tick: c.set, blockers, floors, places, seats, dispose() { c.mesh.geometry.dispose(); (c.mesh.material as THREE.Material).dispose(); } };
}
