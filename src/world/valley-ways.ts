// Where people walk and garden, as grass, trees and stones need to know it. The plan gives the lanes; the village bends
// them to its bridge, lays a promenade along the water and fences its gardens, and nothing wild may grow through that.
import { COTTAGES, SITE, clearOfSite, laneDistance } from './site-plan.ts';
import { LANE_PATHS, PROMENADE, TRACK } from './village-paths.ts';

const CELL = 12, cells = new Map<number, number[]>();
const key = (x: number, z: number): number => Math.floor(x / CELL) * 4096 + Math.floor(z / CELL);
for (const path of [PROMENADE, TRACK, ...LANE_PATHS]) for (const p of path) {
  const k = key(p.x, p.z), c = cells.get(k);
  if (c) c.push(p.x, p.z); else cells.set(k, [p.x, p.z]);
}

/** Metres to the middle of the nearest path. Exact up to 12 m, which is as far as anyone asks. */
export function wayDistance(x: number, z: number): number {
  let best = laneDistance(x, z);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const c = cells.get(key(x + i * CELL, z + j * CELL));
    if (c) for (let n = 0; n < c.length; n += 2) best = Math.min(best, Math.hypot(c[n] - x, c[n + 1] - z));
  }
  return best;
}

/** The ground each cottage keeps: from its woodpile at the back to the path in front of the gate. */
const PLOTS = COTTAGES.map((p) => {
  const c = Math.cos(p.yaw), s = Math.sin(p.yaw), porch = p.d / 2 + 2;
  let front = porch;
  while (front < 24 && wayDistance(p.x + front * c, p.z - front * s) > 2.2) front += 0.5;
  return { x: p.x, z: p.z, c, s, back: p.d / 2 + 6, front: front < 24 ? front : porch + 7, half: p.w / 2 + 3.2 };
});
// the ramp of the jetty comes ashore through the lupins; it is kept clear like a garden
PLOTS.push({ x: SITE.jetty.x, z: SITE.jetty.z, c: Math.cos(SITE.jetty.yaw), s: Math.sin(SITE.jetty.yaw), back: 10.8, front: 24.6, half: 1.8 });
export function inGarden(x: number, z: number, m = 0): boolean {
  for (const p of PLOTS) {
    const dx = x - p.x, dz = z - p.z, u = dx * p.c - dz * p.s, v = dx * p.s + dz * p.c;
    if (u > -p.back - m && u < p.front + m && Math.abs(v) < p.half + m) return true;
  }
  return false;
}

/** True where nothing is built, trodden or gardened within `m` metres. */
export const isWild = (x: number, z: number, m = 0): boolean => clearOfSite(x, z, m) && wayDistance(x, z) > 1.9 + m && !inGarden(x, z, m * 0.5);
