// Height of the land near the ground, as a pure function: the terrain mesh, the buildings, the trees, the crowd and
// free-roam feet all stand on the same numbers. Scene coordinates (x north, z east), metres; the outfield is y = 0.
// Beyond about 450 m the mountain relief (alpine-valley.ts) takes over from this and blends onto it.
import { clamp, fbm2, smooth } from '../core/math.ts';
import { FIELD, LAKE, SHORE, ovalDistance, streamDistance } from './site-plan.ts';

/** Far shore of the lake, closing the near shoreline into a basin. */
export const FAR_SHORE: readonly (readonly [number, number])[] = [
  [-480, -300], [-820, -390], [-1300, -330], [-1850, -60], [-2250, 480], [-2200, 1080], [-1750, 1500], [-1050, 1680], [-350, 1600],
  [260, 1420], [760, 1130], [980, 800], [880, 560], [640, 430], [420, 330],
];
const BASIN: (readonly [number, number])[] = [...SHORE, ...FAR_SHORE.slice(1, -1)];

/** Signed distance to the shoreline: positive on land, negative over the lake. */
export function shoreDistance(x: number, z: number): number {
  let best = Infinity, inside = false;
  const n = BASIN.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = BASIN[j][0], az = BASIN[j][1], bx = BASIN[i][0], bz = BASIN[i][1];
    const ex = bx - ax, ez = bz - az, px = x - ax, pz = z - az;
    const t = clamp((px * ex + pz * ez) / (ex * ex + ez * ez), 0, 1);
    const dx = px - ex * t, dz = pz - ez * t, d = dx * dx + dz * dz;
    if (d < best) best = d;
    if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
  }
  const d = Math.sqrt(best);
  return inside ? -d : d;
}

/** Ground height at (x, z). Below LAKE.y it is the lake bed. */
export function landHeight(x: number, z: number): number {
  const out = ovalDistance(x, z);
  // the ground itself: dead level to the back of the embankment
  const flat = 1 - smooth(FIELD.fence + FIELD.bankWidth - 1, FIELD.fence + FIELD.bankWidth + 16, out);
  const shore = shoreDistance(x, z);

  // valley floor: broad soft undulation, tilting up to the hills on the west and north
  const roll = (fbm2(x * 0.011 + 3.7, z * 0.011 - 1.9, 3, 11) - 0.5) * 3.4 + (fbm2(x * 0.045, z * 0.045, 2, 23) - 0.5) * 0.7;
  const west = Math.max(0, -z - 78), north = Math.max(0, x - 128);
  const rise = Math.pow(west, 1.32) * 0.036 + Math.pow(north, 1.3) * 0.03;
  const hill = rise * (0.8 + 0.5 * fbm2(x * 0.006 - 8, z * 0.006 + 4, 3, 37));
  let h = 0.1 + roll * smooth(6, 60, out) + hill;

  // the burn cuts a small channel down to the lake
  const sd = streamDistance(x, z);
  if (sd < 16) {
    const bed = Math.min(h, LAKE.y - 0.35 + Math.max(0, shore) * 0.022);
    h += (bed - h) * (1 - smooth(1.6, 9, sd));
  }

  // foreshore: promenade terrace, then the shingle beach shelving into the water
  if (shore < 60) {
    const terrace = LAKE.y + 1.75;
    h += (terrace - h) * (1 - smooth(9, 60, shore)) * (1 - smooth(16, 5, sd) * 0.9);
    if (shore < 9) {
      const s = smooth(9, 0.5, shore);
      h += (LAKE.y + 0.02 - h) * s * (shore > 0 ? 1 : 1);
    }
    if (shore <= 0.5) {
      const d = 0.5 - shore;
      h = LAKE.y + 0.02 - d * 0.16 - Math.max(0, d - 10) * 0.22 - Math.max(0, d - 60) * 0.2;
      h = Math.max(h, -64);
    }
  }
  return h * (1 - flat) + -0.06 * flat;
}

/** Unit surface normal by central differences. */
export function landNormal(x: number, z: number, e = 0.6): [number, number, number] {
  const dx = landHeight(x + e, z) - landHeight(x - e, z), dz = landHeight(x, z + e) - landHeight(x, z - e);
  const l = Math.hypot(dx, 2 * e, dz);
  return [-dx / l, (2 * e) / l, -dz / l];
}
