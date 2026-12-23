// The Members' Stand: five rows of slatted benches under an iron roof, built up in timber over the north-east bank.
// Local frame: origin on the fence line, +x in towards the pitch, z along the rows; `f` is metres outside the fence.
import { shade, type RGB } from './geo.ts';
import { STAND, standFrame } from './stadium-bank.ts';
import { barge, bracket, finial, gable, gutter, roofPlane, wall } from './stadium-joinery.ts';
import { PAINT, balustrade, steps, turnedPost, type Kit } from './stadium-kit.ts';
import { LAMPS } from './stadium-shelter.ts';
import type { FlagSpot } from './stadium-cloth.ts';
import type { Seat } from './stadium-seats.ts';
import type { Blocker, Floor, PointOfInterest } from './types.ts';

const S = STAND, F = standFrame(), BACK = S.front + S.depth, AISLE = 3.3, WAY = 0.62, WHITE = PAINT.white, GREEN = PAINT.green, BENCH: RGB = shade(PAINT.green, 1.35);
const floorAt = (k: number): number => S.y0 + k * S.rise;
/** Stretches of each row between the two climbing aisles. */
const SECTIONS: readonly (readonly [number, number])[] = [[-S.half + 0.3, -AISLE - WAY], [-AISLE + WAY, AISLE - WAY], [AISLE + WAY, S.half - 0.3]];

export const standToWorld = (lx: number, lz: number): [number, number] => [F.x + lx * Math.cos(F.yaw) + lz * Math.sin(F.yaw), F.z - lx * Math.sin(F.yaw) + lz * Math.cos(F.yaw)];

function rows(kit: Kit): void {
  const wood = kit.of('timber'), t = kit.of('trim'), m = kit.of('metal'), W = S.half * 2 - 0.1;
  for (let k = 0; k < S.tiers; k++) {
    const y = floorAt(k), fa = k ? S.f0 + k : S.front + 0.1, fb = k === S.tiers - 1 ? BACK - 0.08 : S.f0 + k + 1;
    wood.box(-(fa + fb) / 2, y - 0.02, 0, fb - fa + 0.03, 0.04, W, { color: shade(PAINT.deck, 0.94 + (k % 2) * 0.08) });
    if (k) t.box(-fa - 0.012, y - S.rise / 2 - 0.02, 0, 0.024, S.rise, W, { color: shade(PAINT.cream, 0.86), skip: ['nx', 'py', 'ny'] });
    if (k) for (const s of [-1, 1]) wood.box(-fa + 0.15, y - S.rise / 2 - 0.02, s * AISLE, 0.3, S.rise / 2, WAY * 1.8, { color: shade(PAINT.deck, 1.1), bevel: 0.01 });
    for (const [a, b] of SECTIONS) {
      const L = b - a, z = (a + b) / 2, x = -(S.f0 + k + 0.62), n = Math.max(2, Math.round(L / 1.35));
      for (const [dx, h] of [[0.12, 0.425], [-0.04, 0.425]] as const) t.box(x + dx, y + h, z, 0.145, 0.032, L, { color: BENCH, bevel: 0.007 });
      for (const [dx, h] of [[-0.185, 0.64], [-0.225, 0.8]] as const) t.box(x + dx, y + h, z, 0.026, 0.12, L, { color: BENCH, bevel: 0.006, roll: 0.22 });
      for (let i = 0; i <= n; i++) {
        const zz = a + 0.12 + (i * (L - 0.24)) / n;
        m.box(x + 0.02, y + 0.2, zz, 0.05, 0.4, 0.035, { color: PAINT.dark, skip: ['ny', 'py'] });
        m.box(x + 0.02, y + 0.4, zz, 0.34, 0.03, 0.035, { color: PAINT.dark });
        m.bar([x - 0.13, y + 0.4, zz], [x - 0.25, y + 0.86, zz], 0.035, 0.03, PAINT.dark, [0, 0, 1]);
      }
    }
  }
}

function shell(kit: Kit): void {
  const t = kit.of('trim'), board = kit.of('board'), stone = kit.of('schist'), H = S.half, front = -(S.front + 0.1), top = 5.02, yr = 7.05, ye = 4.95, mid = -4.85, posts = [-H + 0.12, -4.75, -1.75, 1.75, 4.75, H - 0.12];
  // stone front with steps up from the walk
  for (const [a, b] of [[-H - 0.1, -AISLE - 0.6], [-AISLE + 0.6, AISLE - 0.6], [AISLE + 0.6, H + 0.1]] as const) {
    stone.box(front - 0.02, (S.y0 - 0.38) / 2, (a + b) / 2, 0.3, S.y0 + 0.26, b - a, { color: PAINT.schist, skip: ['ny'] });
    kit.of('flag').box(front + 0.01, S.y0 - 0.02, (a + b) / 2, 0.42, 0.07, b - a + 0.06, { color: PAINT.flag, bevel: 0.014 });
  }
  for (const s of [-1, 1]) {
    steps(kit.of('flag'), front + 1.02, 0, s * AISLE, 1.2, 4, S.y0 / 4, 0.255, PAINT.flag, 0.014);
    kit.of('metal').beam([front + 1.0, 0.92, s * AISLE + 0.52], [front, S.y0 + 0.92, s * AISLE + 0.52], 0.02, 7, PAINT.dark);
    kit.of('metal').cyl(front + 0.98, 0, 0.93, s * AISLE + 0.52, 0.018, 0.018, 7, PAINT.dark);
  }
  // sides: boarded up to the elbow of each row, open above
  const slope = (f: number): number => S.y0 + S.rise * Math.max(0, f - S.f0) + 0.98;
  for (const s of [-1, 1]) {
    const z = s * H, a = S.front + 0.02, b = BACK;
    for (const [d, col] of [[0.02, PAINT.cream], [-0.05, shade(PAINT.cream, 0.9)]] as const) {
      const zz = z + s * d, hint = [0, 0, d > 0 ? s : -s] as const;
      board.quad([-a, -0.5, zz], [-S.f0, -0.5, zz], [-S.f0, slope(S.f0), zz], [-a, slope(a), zz], col, hint);
      board.quad([-S.f0, -0.5, zz], [-b, -0.5, zz], [-b, slope(b), zz], [-S.f0, slope(S.f0), zz], col, hint);
    }
    t.bar([-S.f0, slope(S.f0) + 0.02, z], [-b, slope(b) + 0.02, z], 0.13, 0.05, WHITE);
    t.box(-(a + S.f0) / 2, slope(a) + 0.02, z, S.f0 - a + 0.1, 0.05, 0.13, { color: WHITE });
    turnedPost(t, mid, slope(4.85), top, z, 0.07, WHITE);
    t.box(-BACK + 0.02, (0.5 + top) / 2, z, 0.16, top + 0.5, 0.14, { color: WHITE });
    t.box(mid, top + 0.14, z, S.depth + 0.1, 0.28, 0.13, { color: WHITE });
    for (const d of [-1, 1]) bracket(kit, mid + d * 0.08, top, z, d, 0, 0.42, WHITE);
    kit.push(mid, 0, z + s * 0.05, s > 0 ? -Math.PI / 2 : Math.PI / 2);
    gable(kit, -S.depth / 2 - 0.35, S.depth / 2 + 0.35, top + 0.24, yr - 0.1, 'board', PAINT.cream);
    kit.pop();
    // a round louvre in the gable
    kit.push(mid, top + 0.98, z + s * 0.08, s > 0 ? -Math.PI / 2 : Math.PI / 2);
    for (let i = -3; i <= 3; i++) kit.of('trim').box(0.01, i * 0.075, 0, 0.03, 0.05, 2 * Math.sqrt(0.29 * 0.29 - (i * 0.075) ** 2), { color: GREEN, roll: -0.5 });
    kit.of('trim').tube(Array.from({ length: 24 }, (_, i): [number, number, number] => { const a2 = (i / 24) * Math.PI * 2; return [0.01, Math.sin(a2) * 0.32, Math.cos(a2) * 0.32]; }), 0.035, 6, WHITE, true);
    kit.pop();
    for (const e of [-1.35, -8.35]) barge(kit, [mid, yr, s * (H + 0.6)], [e, ye, s * (H + 0.6)], [0, 0, s], WHITE, 0.28);
    finial(kit, mid, yr - 0.08, s * (H + 0.63), 0.85, WHITE);
  }
  // front posts, beam, valance and balustrade
  for (const z of posts) {
    turnedPost(t, front, S.y0, top, z, 0.08, WHITE);
    for (const d of [-1, 1]) if (Math.abs(z + d * 0.5) < H) bracket(kit, front, top - 0.02, z + d * 0.085, 0, d, 0.45, WHITE);
  }
  t.box(front, top + 0.14, 0, 0.17, 0.28, H * 2 + 0.2, { color: WHITE, bevel: 0.012 });
  const n = Math.round((H * 2) / 0.105);
  for (let i = 0; i < n; i++) { const z = -H + ((i + 0.5) / n) * H * 2; t.tri([front + 0.095, top - 0.15, z], [front + 0.095, top + 0.01, z - 0.05], [front + 0.095, top + 0.01, z + 0.05], GREEN); }
  for (const [a, b] of [[-H + 0.2, -4.84], [-4.66, -AISLE - 0.62], [-AISLE + 0.62, -1.84], [-1.66, 1.66], [1.84, AISLE - 0.62], [AISLE + 0.62, 4.66], [4.84, H - 0.2]] as const) balustrade(t, front, a, front, b, S.y0, 0.72, WHITE, 0.125, true);
  for (const z of [-AISLE - 0.62, -AISLE + 0.62, AISLE - 0.62, AISLE + 0.62]) t.box(front, S.y0 + 0.42, z, 0.09, 0.86, 0.09, { color: WHITE, bevel: 0.01 });
  // name board standing on the front slope of the roof
  t.box(-1.78, ye + 0.62, 0, 0.06, 0.66, 3.0, { color: GREEN, bevel: 0.012 });
  kit.sign('members', -1.745, ye + 0.62, 0, 2.8, 0.56);
  for (const z of [-1.2, 1.2]) t.bar([-1.8, ye + 0.8, z], [-2.5, ye + 0.72, z], 0.04, 0.05, GREEN);
  // back wall: boarded both ways, with a row of windows over the crest of the bank
  kit.push(-BACK, 0, 0, Math.PI);
  wall(kit, -H, H, -0.5, top + 0.3, [-7.2, -4.3, -1.45, 1.45, 4.3, 7.2].map((z) => ({ z, y: 3.55, w: 1.3, h: 1.05, kind: 'light' as const })), { stuff: 'board', col: PAINT.cream, frame: WHITE, sash: GREEN });
  for (const z of [-H + 0.06, H - 0.06]) kit.of('trim').box(0.016, (top - 0.5) / 2, z, 0.034, top + 0.5, 0.15, { color: WHITE });
  kit.pop();
  board.quad([-BACK + 0.07, floorAt(4) - 0.1, H], [-BACK + 0.07, floorAt(4) - 0.1, -H], [-BACK + 0.07, top + 0.34, -H], [-BACK + 0.07, top + 0.34, H], shade(PAINT.sage, 1.25), [1, 0, 0]);

  // roof, open to its trusses
  const Z = H + 0.6;
  roofPlane(kit, [-1.35, ye, Z], [-1.35, ye, -Z], [mid, yr, -Z], [mid, yr, Z], PAINT.iron);
  roofPlane(kit, [-8.35, ye, -Z], [-8.35, ye, Z], [mid, yr, Z], [mid, yr, -Z], PAINT.iron);
  kit.of('metal').beam([mid, yr + 0.02, Z], [mid, yr + 0.02, -Z], 0.08, 7, shade(PAINT.iron, 0.9));
  gutter(kit, [-1.3, ye - 0.06, Z - 0.05], [-1.3, ye - 0.06, -Z + 0.05], GREEN);
  gutter(kit, [-8.4, ye - 0.06, Z - 0.05], [-8.4, ye - 0.06, -Z + 0.05], GREEN);
  for (const z of posts) {
    t.box(mid, top + 0.14, z, S.depth, 0.2, 0.12, { color: WHITE });
    t.box(mid, (top + yr) / 2, z, 0.12, yr - top - 0.1, 0.12, { color: WHITE });
    for (const d of [-1, 1]) {
      t.bar([mid, top + 0.35, z], [mid + d * 1.6, yr - 1.1, z], 0.09, 0.1, WHITE, [0, 0, 1]);
      t.bar([mid, yr - 0.16, z], [mid + d * 3.3, yr - 0.16 - 3.3 * 0.6, z], 0.09, 0.13, WHITE, [0, 0, 1]);
    }
  }
  const lamp = LAMPS.stand;
  for (let k = -lamp.n; k <= lamp.n; k++) {
    kit.of('metal').cyl(-lamp.f, lamp.y + 0.1, 6.95, k * lamp.gap, 0.012, 0.012, 6, PAINT.dark, 'none');
    kit.of('metal').lathe(-lamp.f, lamp.y + 0.02, k * lamp.gap, [[0.24, 0], [0.22, 0.07], [0.07, 0.17], [0.03, 0.24]], 16, GREEN);
    kit.of('room').sphere(-lamp.f, lamp.y, k * lamp.gap, 0.1, 0.085, 0.1, 12, 8, [2.4, 2.25, 1.95]);
  }
}

export interface Stand { blockers: Blocker[]; floors: Floor[]; places: PointOfInterest[]; seats: Seat[]; flags: FlagSpot[] }
export function buildStand(kit: Kit): Stand {
  kit.push(F.x, 0, F.z, F.yaw);
  rows(kit); shell(kit);
  // slim poles above the front corners of the roof
  const flags: FlagSpot[] = [];
  for (const s of [-1, 1]) {
    const x = -4.85, z = s * 6.6, y1 = 10.3;
    kit.of('trim').lathe(x, 6.95, z, [[0.05, 0], [0.045, 1.4], [0.03, y1 - 6.95], [0.06, y1 - 6.9], [0.045, y1 - 6.82], [0, y1 - 6.8]], 8, WHITE);
    const [wx, wz] = standToWorld(x, z);
    flags.push({ x: wx, y: y1 - 0.12, z: wz, fly: 1.7, hoist: 0.9, sign: s > 0 ? 'flagQuarters' : 'flagChevron', phase: s * 1.3 });
  }
  kit.pop();

  const blockers: Blocker[] = [], floors: Floor[] = [], seats: Seat[] = [];
  const block = (lx: number, lz: number, hx: number, hz: number, y0: number, y1: number): void => { const [x, z] = standToWorld(lx, lz); blockers.push({ x, z, hx, hz, yaw: F.yaw, y0, y1 }); };
  const floor = (lx: number, lz: number, hx: number, hz: number, y: number, y2?: number): void => { const [x, z] = standToWorld(lx, lz); floors.push({ x, z, hx, hz, yaw: F.yaw, y, ...(y2 === undefined ? {} : { y2 }) }); };
  for (const [a, b] of SECTIONS) {
    block(-S.front - 0.1, (a + b) / 2, 0.15, (b - a) / 2 + 0.02, -0.5, S.y0 + 0.8);
    for (let k = 0; k < S.tiers; k++) block(-(S.f0 + k + 0.66), (a + b) / 2, 0.24, (b - a) / 2, floorAt(k), floorAt(k) + 0.9);
  }
  for (const s of [-1, 1]) {
    block(-(S.front + BACK) / 2, s * S.half, S.depth / 2, 0.1, -0.5, 5.2);
    // the aisle is walked as a ramp from the front edge to the back row
    floor(-S.front + 0.41, s * AISLE, 0.52, 0.6, S.y0, 0);
    floor(-(S.f0 + S.tiers - 1 + S.f0) / 2, s * AISLE, (S.tiers - 1) / 2, WAY, floorAt(S.tiers - 1), S.y0);
  }
  block(-BACK, 0, 0.1, S.half, -0.5, 5.2);
  for (let k = 0; k < S.tiers; k++) { const fa = k ? S.f0 + k : S.front, fb = k === S.tiers - 1 ? BACK : S.f0 + k + 1; floor(-(fa + fb) / 2, 0, (fb - fa) / 2, S.half, floorAt(k)); }

  for (let k = 0; k < S.tiers; k++) for (const [a, b] of SECTIONS) {
    const n = Math.floor((b - a - 0.2) / 0.56);
    for (let i = 0; i < n; i++) {
      const [x, z] = standToWorld(-(S.f0 + k + 0.6), a + 0.1 + ((i + 0.5) / n) * (b - a - 0.2));
      seats.push({ x, y: floorAt(k) + 0.44, z, yaw: F.yaw, kind: 'stand' });
    }
  }
  const [px, pz] = standToWorld(-(S.f0 + 4.35), 0);
  return { blockers, floors, seats, flags, places: [{ x: px, y: floorAt(4), z: pz, r: 3, name: "Members' Stand", note: 'Back row, dead centre: shade all afternoon and the lake over your shoulder.' }] };
}
