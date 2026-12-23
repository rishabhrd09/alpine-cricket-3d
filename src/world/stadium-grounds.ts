// What stands about on the lawn and along the bank: benches on the crest, picnic tables, the coffee cart, bins, the
// welcome board and the two tall flagpoles in front of the pavilion.
import { DEG } from '../core/math.ts';
import { shade } from './geo.ts';
import { CUTTINGS, bankPoint, facePitch, fromPavilion, groundHeight } from './stadium-bank.ts';
import type { FlagSpot } from './stadium-cloth.ts';
import { bin, coffeeCart, menuBoard, picnicTable, slattedBench } from './stadium-furniture.ts';
import { PAINT, type Kit } from './stadium-kit.ts';
import type { Seat } from './stadium-seats.ts';
import { SITE, facing } from './site-plan.ts';
import type { Blocker, PointOfInterest } from './types.ts';

/** Benches along the level crest of the bank, degrees round the oval. */
const CREST_BENCHES = [44, 49, 70.5, 106, 109.5, 128, 133, 139, 150, 196, 200.5, 208, 213, 246, 250.5, 283, 288, 310] as const;
/** Pavilion lawn, in the pavilion's own frame (x out of the front door). */
const LAWN_BENCHES = [[20.6, 6.2], [20.4, 10.4], [20.7, -7.4], [20.3, -11.8], [19.6, -16]] as const;
const TABLES = [[14.6, 7.6, 0.2], [15.6, 12.2, -0.35], [12.2, 9.8, 1.2], [14.4, -7.8, -0.2], [15.4, -12.4, 0.5], [12.0, -10.4, 1.7], [12.4, -16.4, 0.1]] as const;

export interface Grounds { blockers: Blocker[]; places: PointOfInterest[]; seats: Seat[]; flags: FlagSpot[] }
export function furnishGrounds(kit: Kit): Grounds {
  const blockers: Blocker[] = [], places: PointOfInterest[] = [], seats: Seat[] = [], flags: FlagSpot[] = [], home = SITE.pavilion.yaw;
  const solid = (x: number, z: number, hx: number, hz: number, yaw: number, h: number): void => { const y = groundHeight(x, z); blockers.push({ x, z, hx, hz, yaw, y0: y - 1, y1: y + h }); };
  const bench = (x: number, z: number, L: number, yaw: number, col = PAINT.white): void => {
    const y = groundHeight(x, z);
    slattedBench(kit, x, y, z, L, yaw, col);
    solid(x, z, 0.3, L / 2, yaw, 0.9);
    const n = Math.floor(L / 0.58);
    for (let i = 0; i < n; i++) { const t = ((i + 0.5) / n - 0.5) * L; seats.push({ x: x + Math.sin(yaw) * t + Math.cos(yaw) * 0.03, y: y + 0.44, z: z + Math.cos(yaw) * t - Math.sin(yaw) * 0.03, yaw, kind: 'bench' }); }
  };
  CREST_BENCHES.forEach((deg, i) => { const [x, z] = bankPoint(deg * DEG, 8.35); bench(x, z, i % 4 === 2 ? 1.5 : 1.95, facePitch(x, z), i % 3 ? PAINT.white : shade(PAINT.green, 1.35)); });
  for (const [lx, lz] of LAWN_BENCHES) { const [x, z] = fromPavilion(lx, lz); bench(x, z, 1.95, facePitch(x, z)); }

  for (const [lx, lz, turn] of TABLES) { const [x, z] = fromPavilion(lx, lz), yaw = home + turn; picnicTable(kit, x, groundHeight(x, z) - 0.01, z, yaw); solid(x, z, 0.8, 0.95, yaw, 0.8); }

  // the cart, its board and a bin, on the lawn towards the lake end of the pavilion
  const cart = fromPavilion(10.2, 16.6), cy = groundHeight(...cart), cyaw = home - 0.35;
  coffeeCart(kit, cart[0], cy, cart[1], cyaw);
  solid(cart[0], cart[1], 0.95, 2.0, cyaw, 2.5);
  const near = (dx: number, dz: number): [number, number] => [cart[0] + dx * Math.cos(cyaw) + dz * Math.sin(cyaw), cart[1] - dx * Math.sin(cyaw) + dz * Math.cos(cyaw)];
  const [mx, mz] = near(2.2, 1.9);
  menuBoard(kit, mx, groundHeight(mx, mz), mz, cyaw - 0.3);
  solid(mx, mz, 0.3, 0.33, cyaw, 1);
  const [ox, oz] = near(1.9, -0.2);
  places.push({ x: ox, y: groundHeight(ox, oz), z: oz, r: 2.2, name: 'The Slip Cordon', note: 'Flat whites, hokey pokey ices and a ginger crunch that has ended several diets.' });

  const bins: [number, number][] = [near(1.2, -2.3), fromPavilion(9.6, -5.2), fromPavilion(18.4, 15)];
  for (const [deg, f] of [[70, 0.75], [103.4, 0.75], [126, 0.75], [229, 0.75], [256.6, 0.75], [280.4, 0.75], [306.5, 0.75], [38.5, 0.75]] as const) bins.push(bankPoint(deg * DEG, f));
  for (const [x, z] of bins) { bin(kit, x, groundHeight(x, z), z, facePitch(x, z)); solid(x, z, 0.3, 0.3, 0, 1); }

  // painted boards where the ways from the village and the lake come in
  for (const c of CUTTINGS.slice(0, 2)) {
    const along = 11.6, side = 1.95, x = c.x + c.nx * along - c.nz * side, z = c.z + c.nz * along + c.nx * side, yaw = facing(c.nx, c.nz), y = groundHeight(x, z);
    kit.push(x, y, z, yaw);
    const t = kit.of('trim');
    for (const s of [-1, 1]) { t.box(0, 0.75, s * 0.86, 0.1, 1.9, 0.1, { color: PAINT.white, bevel: 0.01 }); t.sphere(0, 1.74, s * 0.86, 0.065, 0.065, 0.065, 10, 7, PAINT.white); }
    t.box(0, 1.2, 0, 0.06, 0.76, 1.66, { color: PAINT.green, bevel: 0.012 });
    kit.sign('welcome', 0.035, 1.2, 0, 1.6, 0.64);
    kit.push(0, 0, 0, Math.PI); kit.sign('oval', 0.035, 1.2, 0, 1.6, 0.32); kit.pop();
    kit.pop();
    solid(x, z, 0.08, 0.95, yaw, 1.8);
  }

  // lawn poles: white, gilt ball, a cleat with the halyard made fast
  for (const s of [-1, 1]) {
    const [x, z] = fromPavilion(11.4, s * 14.4 + (s > 0 ? -1.2 : 0)), y = groundHeight(x, z), H = 13.4, t = kit.of('trim');
    kit.push(x, y, z, home);
    t.lathe(0, -0.1, 0, [[0.2, 0], [0.2, 0.18], [0.12, 0.26], [0.085, 0.3], [0.08, 5], [0.062, 9.5], [0.045, H]], 14, PAINT.white);
    t.sphere(0, H - 0.02, 0, 0.1, 0.09, 0.1, 14, 9, PAINT.gold);
    for (const d of [0.09, 0.13]) kit.of('metal').beam([d, 1.15, 0.02], [d * 0.7, H - 0.25, 0.02], 0.006, 4, PAINT.canvas);
    kit.of('metal').box(0.1, 1.15, 0, 0.05, 0.16, 0.03, { color: PAINT.brass });
    kit.pop();
    solid(x, z, 0.2, 0.2, 0, H);
    flags.push({ x, y: y + H - 0.28, z, fly: 3.4, hoist: 1.75, sign: s > 0 ? 'flagCrest' : 'flagPeak', phase: s * 2.1 });
  }
  return { blockers, places, seats, flags };
}
