// The ground and valley in plan: one set of numbers shared by the terrain, the buildings, the crowd, the fielding and
// the cameras. Scene axes: +x north (from the striker towards the bowler, the pavilion and the high peaks), +z east
// (towards the lake), +y up. The striker's middle stump is the origin.
//
// The physics uses the same origin with z up: scene (X, Y, Z) = pitch (x, z, -y).

export const FIELD = {
  /** centre of the oval, halfway down the pitch */
  cx: 10.06,
  cz: 0,
  /** boundary rope semi-axes, metres: 128 x 96 m oval */
  rx: 64,
  rz: 48,
  /** picket fence stands this far outside the rope */
  fence: 3.3,
  /** grass embankment behind the fence */
  bankWidth: 13,
  bankHeight: 2.1,
  pitchLength: 20.12,
  /** the square: seven strips of 3.05 m */
  strips: 7,
  stripWidth: 3.05,
  squareHalfLength: 15,
  innerCircle: 27.43,
} as const;

export const LAKE = {
  /** water level */
  y: -2.6,
} as const;

/** Shoreline in plan (scene x, z), walked from the north-east round to the south-west; the lake is on its far side. */
export const SHORE: readonly (readonly [number, number])[] = [
  [420, 330], [330, 236], [250, 178], [186, 140], [140, 118], [104, 107], [66, 101], [28, 98], [-8, 95], [-38, 91],
  [-64, 81], [-86, 64], [-101, 42], [-110, 16], [-117, -14], [-128, -46], [-150, -84], [-186, -128], [-250, -180], [-350, -240], [-480, -300],
];

export interface Placement { x: number; z: number; /** radians about +y; the front of a building is its local +x */ yaw: number }

/** Yaw that turns a local +x front towards the plan direction (dx, dz). */
export const facing = (dx: number, dz: number): number => Math.atan2(-dz, dx);
const looksAt = (x: number, z: number, tx: number, tz: number): Placement => ({ x, z, yaw: facing(tx - x, tz - z) });

/** Buildings and fixed things, all clear of the oval and each other. */
export const SITE = {
  pavilion: looksAt(91, -37, 10, 0),
  /** heritage manual scoreboard on the south-east bank */
  scoreboard: looksAt(-61, 41, 10, 0),
  /** LED screen on the south-west bank */
  ledScreen: looksAt(-58, -47, 10, 0),
  sightScreens: [looksAt(10.06 + 64 + 5.6, 0, 10, 0), looksAt(10.06 - 64 - 5.6, 0, 10, 0)],
  masts: [{ x: 76, z: 60 }, { x: 74, z: -66 }, { x: -58, z: -63 }, { x: -58, z: 61 }],
  mastHeight: 38,
  nets: { x: 14, z: -80, yaw: 0 } as Placement,
  /** entry gates through the picket fence, degrees round the oval from north (+x) towards east (+z) */
  gates: [-29, 62, 118, 180, 236, 300],
  jetty: { x: -30, z: 92, yaw: facing(0.12, 1) } as Placement,
  boathouse: { x: -56, z: 86, yaw: facing(-0.45, 1) } as Placement,
  cafe: { x: 30, z: 79, yaw: facing(0, 1) } as Placement,
  /** burn (stream) from the northern hills to the lake, crossed by the footbridge */
  stream: [[330, -40], [262, -6], [212, 28], [172, 52], [146, 74], [130, 96], [122, 122]] as readonly (readonly [number, number])[],
  footbridge: { x: 146, z: 74, yaw: facing(0.83, 0.56) } as Placement,
} as const;

/** Stone-and-timber cottages: footprint `w` across the front, `d` deep. */
export interface CottagePlot extends Placement { w: number; d: number; style: 0 | 1 | 2 | 3; name: string }
export const COTTAGES: readonly CottagePlot[] = [
  { x: 54, z: 77, yaw: facing(0.08, 1), w: 9.5, d: 7, style: 0, name: 'Rata Cottage' },
  { x: 74, z: 80, yaw: facing(-0.05, 1), w: 8, d: 7.5, style: 1, name: 'The Old Post Office' },
  { x: 93, z: 83, yaw: facing(-0.18, 1), w: 10.5, d: 7, style: 2, name: 'Kowhai House' },
  { x: 111, z: 90, yaw: facing(-0.3, 1), w: 7.5, d: 6.5, style: 3, name: "Ferryman's Cottage" },
  { x: 165, z: 101, yaw: facing(-0.5, 1), w: 9, d: 7, style: 1, name: 'Schist House' },
  { x: 184, z: 110, yaw: facing(-0.55, 1), w: 8, d: 7, style: 0, name: 'Tussock Cottage' },
  { x: 204, z: 121, yaw: facing(-0.55, 1), w: 10, d: 7.5, style: 2, name: 'The Bakery' },
  { x: 178, z: 78, yaw: facing(-0.62, 0.78), w: 8.5, d: 7, style: 3, name: 'Beech Cottage' },
  { x: 201, z: 89, yaw: facing(-0.62, 0.78), w: 9, d: 7, style: 1, name: 'Lake View' },
];

/** Gravel lanes: from the pavilion gate round to the village, over the burn, and down to the jetty. */
export const LANES: readonly (readonly (readonly [number, number])[])[] = [
  [[96, -14], [101, 10], [96, 40], [88, 62], [104, 73], [128, 73], [146, 74], [160, 84], [178, 92], [198, 103], [222, 120]],
  [[88, 62], [66, 68], [40, 69], [10, 71], [-22, 73], [-48, 68], [-72, 52]],
];

function segmentsDistance(line: readonly (readonly [number, number])[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const ax = line[i - 1][0], az = line[i - 1][1], ex = line[i][0] - ax, ez = line[i][1] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez)));
    best = Math.min(best, Math.hypot(x - ax - ex * t, z - az - ez * t));
  }
  return best;
}
export function laneDistance(x: number, z: number): number { return Math.min(...LANES.map((l) => segmentsDistance(l, x, z))); }
export function streamDistance(x: number, z: number): number { return segmentsDistance(SITE.stream, x, z); }

function insideFootprint(p: Placement, hx: number, hz: number, x: number, z: number, m: number): boolean {
  const dx = x - p.x, dz = z - p.z, c = Math.cos(p.yaw), s = Math.sin(p.yaw);
  return Math.abs(dx * c - dz * s) < hx + m && Math.abs(dx * s + dz * c) < hz + m;
}

/** True where nothing is built and nobody walks: trees, rocks and tall grass may stand here with `m` metres to spare. */
export function clearOfSite(x: number, z: number, m = 0): boolean {
  if (ovalDistance(x, z) < FIELD.fence + FIELD.bankWidth + 1 + m) return false;
  if (insideFootprint(SITE.pavilion, 15, 24, x, z, m)) return false;
  if (insideFootprint(SITE.cafe, 9, 9, x, z, m) || insideFootprint(SITE.boathouse, 7, 5, x, z, m)) return false;
  if (insideFootprint(SITE.nets, 17, 9, x, z, m)) return false;
  if (insideFootprint(SITE.scoreboard, 6, 9, x, z, m) || insideFootprint(SITE.ledScreen, 6, 10, x, z, m)) return false;
  for (const c of COTTAGES) if (insideFootprint(c, c.d / 2 + 5, c.w / 2 + 2.5, x, z, m)) return false;
  for (const k of SITE.masts) if (Math.hypot(x - k.x, z - k.z) < 3.5 + m) return false;
  if (laneDistance(x, z) < 1.7 + m || streamDistance(x, z) < 2.4 + m) return false;
  return true;
}

/** Radial coordinate on the oval: 1 on an ellipse of semi-axes rx + out, rz + out. */
export function ovalK(x: number, z: number, out = 0): number {
  return Math.hypot((x - FIELD.cx) / (FIELD.rx + out), (z - FIELD.cz) / (FIELD.rz + out));
}
/** Point `out` metres outside the rope at angle a (0 = north, positive towards east). */
export function ovalPoint(a: number, out = 0): [number, number] {
  return [FIELD.cx + (FIELD.rx + out) * Math.cos(a), FIELD.cz + (FIELD.rz + out) * Math.sin(a)];
}
/** Approximate signed distance outside the rope, metres (negative inside). */
export function ovalDistance(x: number, z: number): number {
  const dx = x - FIELD.cx, dz = z - FIELD.cz;
  const l = Math.hypot(dx, dz);
  if (l < 1e-6) return -FIELD.rz;
  const k = ovalK(x, z);
  return l * (1 - 1 / k);
}
