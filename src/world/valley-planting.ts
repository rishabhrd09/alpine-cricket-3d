// Where the trees stand. The valley is planted like a real ground is: a shelter belt on the weather side, poplars and
// willows along the water, beech and scrub up the burn, and the bush coming down off the hills to meet it. Three rules
// override everything: the batter keeps the great peak, the cameras behind the arm keep the lake, and the middle keeps
// its sun when the sun is low.
import { DEG, clamp01, fbm2, lerp, mulberry32, noise2, smooth, type Rng } from '../core/math.ts';
import type { QualityName, QualityPreset } from '../core/quality.ts';
import { FIELD, LAKE, SITE, clearOfSite, ovalDistance, streamDistance } from './site-plan.ts';
import { landHeight, shoreDistance } from './terrain-height.ts';
import { farmland, reliefHeight, reliefMask, type Relief } from './relief.ts';
import { TREE_SIZE, type Forest, type TreeKind } from './trees.ts';
import { inGarden, wayDistance } from './valley-ways.ts';

/** Trees up to here are real ones a walker can reach; beyond, the relief carries cards. */
const REACHABLE = 462;
/** Low sun at either end of the day: bearing from north towards east, and height, degrees. */
const LOW_SUN: readonly (readonly [number, number])[] = [[-108, 11], [68, 13]];

/** Height above the outfield that a treetop at (x, z) may reach without shading the middle of the ground. */
export function sunRoof(x: number, z: number): number {
  let top = 999;
  for (const [bearing, height] of LOW_SUN) {
    const c = Math.cos(bearing * DEG), s = Math.sin(bearing * DEG), dx = x - FIELD.cx, dz = z - FIELD.cz, along = dx * c + dz * s;
    if (along <= 0) continue;
    top = Math.min(top, lerp(Math.max(0, along - 40) * Math.tan(height * DEG) * 0.95, 999, smooth(38, 70, Math.abs(dx * s - dz * c)) ** 3));
  }
  return top;
}

/** Tallest thing the views allow at (x, z), metres above its foot. */
export function viewLimit(x: number, z: number): number {
  // from the crease to the peak, a little west of north
  if (x > 70 && x < 300 && (Math.abs(z) < 27 || Math.abs(z + 0.07 * x) < 26 + 0.05 * x)) return 2.8;
  // from the northern camera over the southern bank to the water
  if (x < -56 && Math.abs(z) < 26) return 1.6;
  // from the grass bank and the cafe to the lake
  if (z > 0 && x > -46 && x < 46) return 2.0;
  return 99;
}

/** How far below the land around it a point in the burn's gully lies; a tree down there may grow by that much without anybody seeing more of it. */
export function sunken(x: number, z: number): number {
  if (streamDistance(x, z) > 15) return 0;
  let sum = 0, n = 0;
  for (let i = 0; i < 12; i++) {
    const px = x + 21 * Math.cos((i * Math.PI) / 6), pz = z + 21 * Math.sin((i * Math.PI) / 6);
    if (streamDistance(px, pz) > 15) { sum += landHeight(px, pz); n++; }
  }
  return n ? Math.max(0, sum / n - landHeight(x, z)) : 0;
}

/** Trees planted so far, hashed by place, so that crowns touch but trunks never crowd. */
class Spacing {
  private readonly cells = new Map<number, number[]>();
  private key(x: number, z: number): number { return Math.floor(x / 16) * 4096 + Math.floor(z / 16); }
  free(x: number, z: number, r: number, closeness: number): boolean {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const c = this.cells.get(this.key(x + i * 16, z + j * 16));
      if (c) for (let k = 0; k < c.length; k += 3) if (Math.hypot(c[k] - x, c[k + 1] - z) < (c[k + 2] + r) * closeness) return false;
    }
    return true;
  }
  add(x: number, z: number, r: number): void {
    const k = this.key(x, z), c = this.cells.get(k);
    if (c) c.push(x, z, r); else this.cells.set(k, [x, z, r]);
  }
}

/** How a species is coloured: mostly its own green, some individuals turning. */
function tone(kind: TreeKind, rng: Rng): number {
  const a = rng(), b = rng();
  if (kind === 'poplar') return a < 0.4 ? 1.25 + 0.6 * b : 0.35 + 0.6 * b;
  if (kind === 'willow') return a < 0.25 ? 1.1 + 0.4 * b : 0.35 + 0.6 * b;
  if (kind === 'beech') return a < 0.07 ? 1.1 + 0.35 * b : 0.15 + 0.75 * b;
  if (kind === 'scrub') return a < 0.12 ? 1.0 + 0.35 * b : 0.30 + 0.65 * b;
  return 0.05 + 0.75 * b;
}

function plantNear(forest: Forest, relief: Relief, q: QualityPreset): void {
  const rng = mulberry32(4127), taken = new Spacing(), thin = lerp(0.42, 1, clamp01((q.vegetation - 0.25) / 0.55));

  /** Plants if every rule agrees; a tree that would be too tall is grown smaller, down to `least` of full size. */
  const plant = (kind: TreeKind, x: number, z: number, scale: number, stand = 0, closeness = 0.72, least = 0.5, hue = tone(kind, rng), gully = 0): boolean => {
    const { h, r } = TREE_SIZE[kind];
    const out = Math.hypot(x - FIELD.cx, z), y = landHeight(x, z), roof = sunRoof(x, z) - y;
    let s = scale, shade = true;
    // far up the hill a tree may stand in the sun's way as long as it keeps its shadow to itself
    if (out > 165 || kind === 'scrub') shade = roof > h * s; else s = Math.min(s, roof / h);
    s = Math.min(s, (viewLimit(x, z) + gully) / h);
    if (s < Math.min(scale, least) || (kind !== 'scrub' && s < 0.36)) return false;
    if (!clearOfSite(x, z, gully > 0 ? 0.5 : Math.min(r * s, 4.5)) || inGarden(x, z, 0.8)) return false;
    // boughs may reach over a path, not trunks; a willow's curtain is there to be walked through
    if (wayDistance(x, z) < 1.9 + Math.min(r * s * (kind === 'willow' ? 0.15 : 0.6), 3.5) || shoreDistance(x, z) < (kind === 'willow' ? 3.6 : 4.5)) return false;
    if (!taken.free(x, z, r * s, closeness)) return false;
    taken.add(x, z, r * s);
    forest.treeAt(kind, x, z, s, { y, tone: hue, stand, seed: rng(), shade });
    return true;
  };

  // --- trees somebody planted -----------------------------------------------------------------------------------------
  // the poplar row between the ground and the village, and a second one beyond the burn
  for (let i = 0; i < 9; i++) plant('poplar', 101 + i * 5.6 + rng(), 57 + i * 0.35 + rng() * 0.8, 0.84 + 0.2 * rng(), 0, 0.6, 0.4, i % 3 === 1 ? 1.35 + 0.5 * rng() : 0.4 + 0.5 * rng());
  for (let i = 0; i < 7; i++) plant('poplar', 212 + i * 6.2, 74 + i * 3.1 + rng(), 0.8 + 0.25 * rng(), 0, 0.6);
  // willows with their feet nearly in the water, either side of the open view
  for (const [x, z] of [[-70, 70], [-79, 60.5], [-91, 48], [-97, 35], [-52, 78], [122, 101], [133, 107], [152, 116], [176, 128], [214, 150], [246, 170], [290, 201], [336, 234], [-121, -44], [-139, -72], [-176, -124]] as const) {
    // each finds its own way to the top of the beach
    let wx = x + rng() * 2, wz = z + rng() * 2;
    for (let i = 0; i < 4; i++) {
      const d = shoreDistance(wx, wz), gx = shoreDistance(wx + 0.5, wz) - d, gz = shoreDistance(wx, wz + 0.5) - d, l = Math.hypot(gx, gz) || 1;
      wx += (gx / l) * (4.7 - d); wz += (gz / l) * (4.7 - d);
    }
    plant('willow', wx, wz, 0.78 + 0.3 * rng(), 0, 0.7, 0.5);
  }
  // specimens by the pavilion, the nets and the gates
  for (const [k, x, z, s] of [
    ['beech', 101, -76, 0.95], ['beech', 80, -78, 0.82], ['pine', 118, -60, 1.0], ['fir', 122, -74, 1.08], ['fir', 113, -88, 0.98], ['beech', 128, -46, 0.72],
    ['beech', 50, -84, 0.8], ['pine', -14, -86, 0.8], ['beech', -34, -80, 0.8], ['pine', -78, -70, 0.95], ['pine', -90, -62, 0.85], ['fir', -92, -82, 0.95],
    ['beech', 118, 40, 0.75], ['beech', 134, 36, 0.62], ['beech', -84, 36, 0.62],
  ] as const) plant(k, x, z, s, 0, 0.8, 0.4);
  // gardens: small trees and shrubs between the cottages
  for (let i = 0; i < 420; i++) {
    const x = 46 + 190 * rng(), z = 62 + 78 * rng(), a = rng();
    if (shoreDistance(x, z) < 6 || ovalDistance(x, z) < 22) continue;
    if (i % 5 === 0) plant(a < 0.62 ? 'beech' : a < 0.8 ? 'poplar' : 'pine', x, z, 0.42 + 0.34 * rng(), 0, 1.15, 0.36);
    else if (i < 420 * thin) plant('scrub', x, z, 0.5 + 0.5 * rng(), 0, 1.3);
  }

  // --- the burn: bush fills its gully up to the brim, thorn straggles along the edges ---------------------------------
  const burn = SITE.stream;
  for (let i = 1; i < burn.length; i++) {
    const [ax, az] = burn[i - 1], [bx, bz] = burn[i], l = Math.hypot(bx - ax, bz - az), nx = -(bz - az) / l, nz = (bx - ax) / l;
    const at = (d: number, off: number): [number, number] => [ax + ((bx - ax) * d) / l + nx * off, az + ((bz - az) * d) / l + nz * off];
    for (let d = 0; d < l; d += 1.5) {
      const [x, z] = at(d + rng(), (rng() < 0.5 ? -1 : 1) * (2.8 + 6.4 * rng())), deep = sunken(x, z);
      if (deep > 2.4) plant('beech', x, z, 0.62 + 0.42 * rng(), 0.3, 0.46, 0.3, tone('beech', rng), deep);
      else if (rng() < 0.10) plant('beech', ...at(d, (rng() < 0.5 ? -1 : 1) * (8 + 3 * rng())), 0.5 + 0.4 * rng(), 0.1, 0.8, 0.4);
    }
    for (let d = 0; d < l; d += 1.1 / thin) for (const side of [-1, 1]) {
      const [x, z] = at(d + rng(), side * (3.4 + 15 * rng() * rng()));
      if (noise2(x / 11, z / 11, 263) + 0.25 * rng() > 0.62) plant('scrub', x, z, 0.35 + 0.85 * rng() * rng() + 0.2 * rng(), 0, 0.7, 0.3);
    }
  }

  // --- belts and bush -------------------------------------------------------------------------------------------------
  /** Wanted cover, 0..1, from what each side of the valley is for. */
  const cover = (x: number, z: number, out: number): number => {
    const a = Math.atan2(z, x - FIELD.cx) / DEG, far = Math.hypot(x, z);
    const mid = fbm2(x / 52 + 3.1, z / 52 - 8.2, 2, 211), wide = fbm2(x / 140 - 5.3, z / 140 + 1.7, 3, 223);
    // shelter belt behind the western bank, thickest at the corners
    const belt = smooth(-158, -146, a) * smooth(-34, -46, a) * smooth(20, 31, out) * smooth(112, 78, out) * smooth(0.33, 0.47, mid + 0.10 * Math.cos((a + 92) * 2 * DEG + Math.PI));
    // the hill: bush with glades, thinning onto the open sheep country in the middle of it
    const hill = smooth(-128, -178, z) * smooth(0.41, 0.52, wide * 0.8 + mid * 0.2 + 0.05 * smooth(-200, -380, z));
    // its eastern edge wanders: a wood that stopped along the line of sight would look ruled from the air
    const edge = -44 - 0.05 * Math.max(0, x - 100) - 46 * Math.max(0, noise2(x / 27, z / 41, 229) - 0.3);
    const northWest = smooth(98, 128, x) * smooth(edge, edge - 16, z) * smooth(0.36, 0.48, mid * 0.6 + wide * 0.4 + 0.04);
    // across the head of the valley: bands that leave the pasture showing between them
    const head = smooth(292, 335, x) * smooth(0.45, 0.55, wide * 0.7 + mid * 0.3 + 0.07 * smooth(330, 460, far));
    const northEast = smooth(205, 245, x) * smooth(16, 44, z) * smooth(0.50, 0.60, mid * 0.7 + wide * 0.3);
    const southWest = smooth(-80, -98, x) * smooth(-32, -50, z) * smooth(0.40, 0.52, mid * 0.75 + wide * 0.25);
    return Math.max(belt, hill, northWest, head, northEast, southWest, reliefMask(relief, x, z, 2) * smooth(250, 420, far));
  };
  const step = 5.4, spots: number[] = [];
  for (let x = -REACHABLE; x < REACHABLE; x += step) for (let z = -REACHABLE; z < 260; z += step) {
    const px = x + step * rng(), pz = z + step * rng();
    if (Math.hypot(px, pz) < REACHABLE) spots.push(px, pz);
  }
  // in no particular order, or the first row planted would push all others into ranks
  for (let i = spots.length / 2 - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1)), x = spots[i * 2], z = spots[i * 2 + 1];
    spots[i * 2] = spots[j * 2]; spots[i * 2 + 1] = spots[j * 2 + 1]; spots[j * 2] = x; spots[j * 2 + 1] = z;
  }
  for (let i = 0; i < spots.length; i += 2) {
    const x = spots[i], z = spots[i + 1], out = ovalDistance(x, z);
    if (out < 19 || (z > 70 && x < 200)) continue;
    const c = cover(x, z, out), a = rng(), b = rng(), g = rng();
    if (c < 0.02) {
      // lone trees and thorn on the open pasture
      if (out > 40 && a < 0.004) plant(b < 0.6 ? 'beech' : 'pine', x, z, 0.55 + 0.4 * g, 0, 1.6);
      else if (out > 30 && a < 0.016 * thin + 0.03 * smooth(0.6, 0.75, noise2(x / 34, z / 34, 241))) plant('scrub', x, z, 0.4 + 0.7 * g, 0, 1.2);
      continue;
    }
    if (a > 0.25 + 0.9 * c) continue;
    const far = Math.hypot(x, z);
    if (far > 170 && b > thin + 0.1) continue;
    // stands of one kind rather than a salad: slow noise picks who rules here
    const who = noise2(x / 78 + 9, z / 78, 231) * 0.7 + rng() * 0.3, front = smooth(46, 26, out);
    const kind: TreeKind = who < 0.34 + 0.22 * front ? 'beech' : who < 0.62 + 0.05 * front ? 'fir' : 'pine';
    // a wood's edge steps down to its margin
    const s = lerp(0.50, 1.1, Math.pow(g, 0.8)) * (0.78 + 0.42 * noise2(x / 38, z / 38, 233)) * lerp(0.62, 1, smooth(0.15, 0.85, c)) * lerp(1.1, 1, thin);
    if (plant(kind, x, z, s, 0.75 * smooth(0.35, 0.95, c), far > 170 ? 0.62 : 0.70, 0.42)) continue;
    if (c < 0.8 && rng() < 0.4 * thin) plant('scrub', x, z, 0.5 + 0.7 * rng(), 0.2, 0.7);
  }
}

/** Angular spacing of cards on the relief, radians. */
const CARDS: Record<QualityName, number> = { low: 0.022, medium: 0.0142, high: 0.0092, ultra: 0.0072 };

/** Cards over the mapped bush of the relief: evenly spread as seen from the ground, so detail goes where the eye is. */
function plantFar(forest: Forest, relief: Relief, q: QualityPreset): void {
  const rng = mulberry32(977), eye = 48;
  // the camera behind the bowler's arm looks due south through a long lens: that slice of far shore gets three times as many
  for (const [from, to, step] of [[-166, 166, CARDS[q.name]], [166, 194, CARDS[q.name] * 0.56]] as const) {
    const n = Math.round(((to - from) * DEG) / step), horizon = new Float32Array(n).fill(-1);
    for (let r = REACHABLE; r < 4200; r *= 1 + step) for (let i = 0; i < n; i++) {
      const a = from * DEG + (i + rng()) * step, d = r * (1 + step * rng()), x = Math.cos(a) * d, z = Math.sin(a) * d, y = reliefHeight(relief, x, z);
      const seen = horizon[i], dry = y - LAKE.y;
      horizon[i] = Math.max(seen, (y - eye) / d);
      if (dry < 0.7 || y > 820 || (y + 26 - eye) / d < seen) continue;
      let want = smooth(0.30, 0.62, reliefMask(relief, x, z, 2) + 0.22 * (rng() - 0.5));
      // the water's edge is fringed almost all the way round, and here and there a line of trees crosses the open ground
      const wet = smooth(15, 4, dry);
      if (dry < 34) want = Math.max(want, smooth(34, 9, dry) * smooth(0.33, 0.45, fbm2(x / 120, z / 120, 2, 251) - 0.13 * farmland(x, z, y)));
      if (y < 110) want = Math.max(want, 0.6 * smooth(0.66, 0.74, noise2(x / 74 + 4, z / 74, 257)));
      if (rng() > want) continue;
      const who = noise2(x / 210 + 9, z / 210, 231) * 0.78 + rng() * 0.22;
      const kind: TreeKind = rng() < wet * 0.55 ? (who < 0.45 ? 'willow' : who < 0.60 ? 'poplar' : 'beech') : who < 0.40 ? 'beech' : who < 0.68 ? 'fir' : 'pine';
      // stunted towards the treeline
      const s = lerp(0.58, 1.12, Math.pow(rng(), 0.8)) * lerp(0.55, 1, smooth(560, 260, y)) * lerp(1, 1.2, smooth(900, 2600, d));
      // stands differ in age and kind, spurs catch the light and gullies keep their dark: a hillside is never one green
      const own = tone(kind, rng), hue = own > 1 ? own : clamp01(own * 0.7 + 1.6 * (reliefMask(relief, x, z, 3) - 0.5) + 0.9 * (noise2(x / 170 - 3, z / 170, 271) - 0.36));
      forest.farTree(kind, x, y - 0.4, z, s, hue, 0.7 * want);
    }
  }
}

export function plantValley(forest: Forest, relief: Relief, q: QualityPreset): void {
  plantNear(forest, relief, q);
  plantFar(forest, relief, q);
}

/** Every planted tree against every rule; returns a line for each that breaks one. For tests. */
export function plantingFaults(trees: readonly (readonly [TreeKind, number, number, number])[]): string[] {
  const bad: string[] = [];
  for (const [kind, x, z, s] of trees) {
    const h = TREE_SIZE[kind].h * s, at = `${kind} at ${x.toFixed(0)},${z.toFixed(0)}`;
    if (!clearOfSite(x, z, 0.5)) bad.push(`${at} stands on something`);
    if (shoreDistance(x, z) < 3) bad.push(`${at} is in the water`);
    if (h > viewLimit(x, z) + sunken(x, z) + 0.01) bad.push(`${at} blocks a view (${h.toFixed(1)} m)`);
    if (streamDistance(x, z) < 2.4) bad.push(`${at} is in the burn`);
    if (wayDistance(x, z) < 1.9 || inGarden(x, z)) bad.push(`${at} stands in somebody's way`);
  }
  return bad;
}
