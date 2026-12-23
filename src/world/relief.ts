// The mountains as numbers: a height field 13 km across, sculpted once at start-up. No three.js in here, so it runs (and
// can be tested) in Node.
//
// The big shapes are drawn by hand as crest lines, because the skyline behind the bowler's arm is a composition, not an
// accident. Everything below the crests is then carved by running water: rain is routed downhill, streams cut in
// proportion to what they drain, slopes slide back to the angle their rock can hold. Doing that from a coarse grid
// to a fine one gives branching gullies, knife-edged spurs and scree aprons at every scale for well under a second.
//
// Grid layout: row = z (east), column = x (north), texel centres at -HALF + (i + 0.5) * cell.
import { clamp, clamp01, fbm2, hash2, noise2, smooth } from '../core/math.ts';
import { LAKE } from './site-plan.ts';
import { landHeight, shoreDistance } from './terrain-height.ts';

/** Half the edge of the square the relief covers, metres. */
export const RELIEF_HALF = 6500;
/** Inside this distance from the pitch the ground is `landHeight` alone; the relief takes over by the outer one. */
export const NEAR_R = 450, FAR_R = 640;

export interface Relief {
  /** texels along an edge, metres per texel */
  size: number;
  cell: number;
  height: Float32Array;
  /** height gradient d/dx, d/dz, interleaved */
  grad: Float32Array;
  /** 0..255 per texel: sky visibility, drainage (gullies bright), forest cover, convexity (128 = flat, ridges bright) */
  masks: Uint8Array;
}

type Point = readonly [number, number, number];
/** A crest line through [x, z, height above the valley]; flank length per metre of height; how sharply it steepens near the top. */
interface Crest { p: readonly Point[]; k: number; e: number }

/**
 * The skyline, drawn in plan (x north, z east). The great peak shows the ground its south-west face, because that is
 * the side the camera, the midday sun and the evening sun can all see: spurs run off to the south-east, so their
 * broad flanks take the light and their backs keep the shade.
 */
const CRESTS: readonly Crest[] = [
  // west wing: down from the great peak to its western companion and on round the head of the valley
  { p: [[4159, -585, 1790], [4235, -900, 1440], [4330, -1180, 1345], [4290, -1500, 1085], [4060, -1740, 1190], [3620, -1925, 1420], [3560, -2350, 1120], [3480, -2600, 1250], [3300, -3000, 1000], [3000, -3400, 1110], [2500, -3700, 890], [2050, -3950, 780]], k: 2.1, e: 2.35 },
  // east wing
  { p: [[4159, -585, 1790], [4370, -330, 1390], [4620, -60, 1150], [4780, 260, 1300], [4700, 640, 1140], [4570, 930, 1300], [4415, 1100, 1510], [4550, 1450, 1180], [4640, 1900, 1070], [4720, 2400, 1270], [4700, 3080, 1010], [4500, 3800, 1130], [4230, 4530, 900]], k: 2.1, e: 2.35 },
  // spurs of the great peak
  { p: [[4159, -585, 1790], [3900, -350, 1300], [3580, -150, 940], [3180, 20, 640], [2720, 110, 410], [2250, 170, 250]], k: 1.7, e: 1.35 },
  { p: [[3960, -700, 1330], [3700, -800, 1050], [3420, -880, 800]], k: 1.2, e: 1.2 },
  { p: [[4330, -1180, 1345], [3900, -1130, 900], [3450, -1080, 610], [2900, -980, 390], [2300, -820, 250]], k: 1.7, e: 1.35 },
  // spurs of the companions
  { p: [[3620, -1925, 1420], [3350, -1690, 1000], [3000, -1520, 650], [2600, -1380, 400], [2100, -1180, 270]], k: 1.75, e: 1.35 },
  { p: [[3620, -1925, 1420], [3250, -2080, 1000], [2850, -2180, 660], [2400, -2150, 450]], k: 1.75, e: 1.35 },
  { p: [[4415, 1100, 1510], [4150, 1330, 1080], [3800, 1480, 720], [3400, 1560, 450], [2900, 1500, 250]], k: 1.75, e: 1.35 },
  { p: [[4415, 1100, 1510], [4050, 980, 1010], [3650, 930, 660], [3200, 880, 420], [2700, 800, 240]], k: 1.7, e: 1.35 },
  { p: [[4780, 260, 1300], [4350, 260, 850], [3900, 350, 560], [3400, 440, 330]], k: 1.8, e: 1.35 },
  { p: [[4720, 2400, 1270], [4350, 2550, 880], [3950, 2650, 560], [3500, 2600, 300]], k: 1.8, e: 1.35 },
  { p: [[4500, 3800, 1130], [4000, 3700, 700], [3500, 3500, 380]], k: 1.9, e: 1.35 },
  { p: [[3480, -2600, 1250], [3000, -2750, 780], [2500, -2700, 560]], k: 1.9, e: 1.35 },
  // western foothills: bush to the shoulders, bare rock on top; low where the evening sun goes down
  { p: [[2400, -2150, 450], [1950, -1560, 330], [1475, -1420, 480], [1120, -1435, 585], [845, -1464, 515], [625, -1473, 610], [404, -1507, 470], [188, -1529, 390], [-28, -1600, 250], [-244, -1733, 150]], k: 2.3, e: 1.25 },
  { p: [[1120, -1435, 585], [968, -1040, 300], [815, -709, 170]], k: 2.2, e: 1.2 },
  { p: [[625, -1473, 610], [507, -1088, 330], [417, -752, 170]], k: 2.2, e: 1.2 },
  { p: [[188, -1529, 390], [120, -1144, 230], [57, -818, 130]], k: 2.2, e: 1.2 },
  { p: [[2050, -3950, 780], [1500, -3500, 690], [1100, -2700, 560], [625, -1473, 610]], k: 2.1, e: 1.3 },
  { p: [[1500, -3500, 690], [640, -3640, 730], [-73, -4200, 780], [-935, -4810, 640], [-1971, -5135, 620], [-2884, -4800, 760], [-3608, -4151, 930]], k: 2.2, e: 1.35 },
  // the jagged range across the lake: a wall close to its shore, broken off short to let the morning sun in
  { p: [[1320, 3830, 520], [890, 3447, 850], [635, 3269, 1050], [443, 3149, 930], [213, 3053, 1240], [0, 2990, 1090], [-232, 2951, 1270], [-468, 2953, 1100], [-740, 2969, 1330], [-1055, 2979, 1130], [-1407, 3018, 1290], [-1834, 3051, 1090], [-2323, 3083, 1190], [-2987, 3093, 960], [-3769, 3052, 1060], [-4445, 2887, 930]], k: 1.45, e: 1.3 },
  { p: [[213, 3053, 1240], [330, 2560, 660], [340, 2040, 300]], k: 1.25, e: 1.25 },
  { p: [[-232, 2951, 1270], [-120, 2480, 680], [-90, 2080, 330]], k: 1.25, e: 1.25 },
  { p: [[-740, 2969, 1330], [-600, 2520, 720], [-560, 2130, 340]], k: 1.25, e: 1.25 },
  { p: [[-1407, 3018, 1290], [-1240, 2560, 700], [-1120, 2190, 320]], k: 1.25, e: 1.25 },
  { p: [[-2323, 3083, 1190], [-2010, 2650, 640], [-1700, 2230, 280]], k: 1.3, e: 1.25 },
  { p: [[635, 3269, 1050], [760, 2700, 520], [800, 2150, 240]], k: 1.3, e: 1.25 },
  // north-eastern valley head
  { p: [[4230, 4530, 900], [3728, 5325, 980], [3042, 5970, 700], [2149, 6240, 620]], k: 2.2, e: 1.4 },
  // far side of the lake: a low bush-clad range, then the hazy divide behind it
  { p: [[-2566, 2231, 330], [-2726, 1770, 470], [-3011, 1469, 590], [-3043, 989, 520], [-2994, 582, 640], [-3146, 165, 560], [-2993, -209, 690], [-2788, -593, 560], [-2537, -923, 640], [-2230, -1236, 480], [-1865, -1510, 360], [-1446, -1724, 240]], k: 2.2, e: 1.3 },
  { p: [[-4445, 2887, 930], [-4943, 2411, 1240], [-5342, 1839, 1080], [-5359, 1237, 1420], [-5658, 695, 1200], [-5499, 96, 1540], [-5619, -591, 1260], [-5359, -1237, 1430], [-5321, -2043, 1130], [-4854, -2691, 1300], [-4413, -3448, 1010], [-3608, -4151, 930]], k: 2.0, e: 1.45 },
];

/** Cirques: ice-worn bowls bitten into the high faces, well clear of the summits. [x, z, floor height, radius] */
const BOWLS: readonly (readonly [number, number, number, number])[] = [
  [3440, -640, 940, 250], [3780, -1000, 960, 230], [4180, 110, 860, 260], [3930, 640, 780, 270], [4120, 1290, 930, 190], [3330, -1480, 740, 230], [3080, -2320, 780, 230],
  [4180, 2080, 760, 260], [470, 2790, 640, 170], [-400, 2560, 700, 170], [-1010, 2560, 680, 180], [-1790, 2560, 650, 210], [-4900, 860, 860, 280], [-5030, -260, 940, 280], [-4830, -1650, 800, 280],
];

/**
 * Horns: summits that ice has cut from three or four sides, so they stand as pyramids with a clean arete between each
 * pair of faces. [x, z, height], then [bearing the face looks towards, slope] for each face.
 */
const HORNS: readonly { at: Point; faces: readonly (readonly [number, number])[] }[] = [
  { at: [4159, -585, 1830], faces: [[211, 1.12], [97, 1.5], [150, 1.32], [325, 1.1]] },
  { at: [3620, -1925, 1440], faces: [[196, 1.05], [110, 1.35], [290, 1.1]] },
  { at: [4415, 1100, 1540], faces: [[222, 1.1], [120, 1.35], [340, 1.1], [172, 1.3]] },
  { at: [4330, -1180, 1390], faces: [[205, 1.2], [110, 1.2], [320, 1.0]] },
  { at: [4780, 260, 1330], faces: [[215, 1.1], [120, 1.2], [340, 1.0]] },
  { at: [4720, 2400, 1300], faces: [[225, 1.05], [140, 1.25], [340, 1.0]] },
  { at: [213, 3053, 1275], faces: [[255, 1.35], [330, 1.2], [90, 1.2], [195, 1.35]] },
  { at: [-232, 2951, 1300], faces: [[285, 1.3], [215, 1.35], [90, 1.2]] },
  { at: [-740, 2969, 1365], faces: [[262, 1.3], [325, 1.25], [90, 1.2], [200, 1.3]] },
  { at: [-1407, 3018, 1320], faces: [[290, 1.25], [220, 1.35], [90, 1.2]] },
  { at: [-2323, 3083, 1220], faces: [[275, 1.25], [340, 1.2], [90, 1.2], [205, 1.3]] },
  { at: [-5499, 96, 1580], faces: [[20, 1.05], [300, 1.2], [100, 1.2], [180, 1.0]] },
  { at: [-5359, 1237, 1460], faces: [[335, 1.05], [60, 1.2], [200, 1.0]] },
  { at: [-5359, -1237, 1470], faces: [[30, 1.05], [310, 1.15], [170, 1.0]] },
];

const D = Math.PI / 180;
/** Horn faces as x, z, h, then four (gx, gz) pairs; a missing face is all zeros. */
function hornFaces(): Float64Array {
  const out = new Float64Array(HORNS.length * 11);
  HORNS.forEach((h, i) => {
    out.set(h.at, i * 11);
    h.faces.forEach(([a, s], k) => { out[i * 11 + 3 + k * 2] = Math.cos(a * D) * s; out[i * 11 + 4 + k * 2] = Math.sin(a * D) * s; });
  });
  return out;
}
/** Crest polylines flattened to segments: ax, az, ah, bx, bz, bh, k, e. */
function crestSegments(): Float64Array {
  const out: number[] = [];
  for (const c of CRESTS) for (let i = 1; i < c.p.length; i++) out.push(...c.p[i - 1], ...c.p[i], c.k, c.e);
  return Float64Array.from(out);
}

/** How far the far shore creeps inside the surveyed basin: headlands and bays, never outside the water's edge. */
function shoreCreep(x: number, z: number, r: number): number {
  const w = smooth(620, 1050, r);
  if (w === 0) return 0;
  return w * (12 + 210 * smooth(0.36, 0.72, fbm2(x / 480 + 5.1, z / 480 - 2.3, 3, 71)) + 34 * noise2(x / 105, z / 105, 77));
}

/** Rolling floor of the valley and the lower benches: what the land would be if nobody had put mountains on it. */
function piedmont(x: number, z: number, shore: number): number {
  const west = Math.max(0, -z - 78), north = Math.max(0, x - 128);
  const rise = Math.pow(west, 1.32) * 0.036 + Math.pow(north, 1.3) * 0.03;
  const az = Math.atan2(z, x);
  // the big valley running out to the north-east, and the low saddle where the sun sets
  const ne = smooth(17 * D, 34 * D, az) * smooth(96 * D, 74 * D, az), sw = smooth(-88 * D, -104 * D, az);
  const cap = 172 - 128 * ne - 92 * sw;
  const bench = cap * (1 - Math.exp(-rise / cap));
  const lakeside = 0.6 + 0.045 * Math.max(0, shore) * smooth(0, 160, shore) * smooth(5200, 1500, shore);
  return Math.max(bench * smooth(0, 260, shore), Math.min(lakeside, 74));
}

interface Level { n: number; cell: number; h: Float32Array; /** 0 free, 1 held (lake, near field, or out of anyone's sight) */ held: Uint8Array; shore: Float32Array; floor: Float32Array }

const at = (i: number, cell: number): number => -RELIEF_HALF + (i + 0.5) * cell;

/** Doubles a cell-centred grid; the 9:3:3:1 weights are the quadratic spline subdivision, so no facets build up. */
function double(src: Float32Array, n: number): Float32Array {
  const m = n * 2, out = new Float32Array(m * m);
  for (let j = 0; j < m; j++) {
    const jn = j >> 1, jf = j & 1 ? Math.min(n - 1, jn + 1) : Math.max(0, jn - 1), a = jn * n, b = jf * n;
    for (let i = 0; i < m; i++) {
      const im = i >> 1, ig = i & 1 ? (im + 1 < n ? im + 1 : im) : im > 0 ? im - 1 : 0;
      out[j * m + i] = (9 * src[a + im] + 3 * src[a + ig] + 3 * src[b + im] + src[b + ig]) * 0.0625;
    }
  }
  return out;
}

/** Hand-drawn surface before any water has touched it. */
function sculpt(n: number, segs: Float64Array, horns: Float64Array, shore: Float32Array, floor: Float32Array): Float32Array {
  const h = new Float32Array(n * n), cell = (2 * RELIEF_HALF) / n, row = new Int32Array(segs.length / 8);
  let inRow = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x0 = at(i, cell), z0 = at(j, cell), q = j * n + i;
    if (i === 0) {
      // most crests are out of reach of any one row, even after the wandering below
      inRow = 0;
      for (let s = 0; s < segs.length; s += 8) {
        const reach = Math.max(segs[s + 2], segs[s + 5]) * segs[s + 6] + 150;
        if (z0 > Math.min(segs[s + 1], segs[s + 4]) - reach && z0 < Math.max(segs[s + 1], segs[s + 4]) + reach) row[inRow++] = s;
      }
    }
    if (shore[q] < 0) { h[q] = LAKE.y; continue; }
    // wander the crests so nothing runs straight, but leave the named summits near where they were put
    const x = x0 + (fbm2(x0 / 700, z0 / 700, 3, 5) - 0.5) * 300, z = z0 + (fbm2(x0 / 700 + 9, z0 / 700 - 4, 3, 9) - 0.5) * 300;
    let top = 0;
    for (let k = 0; k < inRow; k++) {
      const s = row[k], ax = segs[s], az = segs[s + 1], ex = segs[s + 3] - ax, ez = segs[s + 4] - az;
      let t = ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const hc = segs[s + 2] + (segs[s + 5] - segs[s + 2]) * t, reach = hc * segs[s + 6];
      const dx = x - ax - ex * t, dz = z - az - ez * t, d2 = dx * dx + dz * dz;
      if (d2 >= reach * reach) continue;
      const u = 1 - Math.sqrt(d2) / reach;
      if (hc * u <= top) continue;
      const v = hc * Math.pow(u, segs[s + 7]);
      if (v > top) top = v;
    }
    // knolls and hollows on the flanks: buttresses and bays start here, and the streams find them
    const lump = (fbm2(x0 / 620 - 3, z0 / 620 + 8, 4, 41) - 0.5) * (0.42 * top + 16);
    const r = Math.sqrt(x0 * x0 + z0 * z0), foot = smooth(0, 480, shore[q]) * smooth(NEAR_R - 40, 1250, r);
    let v = (top + lump) * foot + floor[q] * (1 - foot * 0.6);
    for (const b of BOWLS) {
      const d2 = (x0 - b[0]) * (x0 - b[0]) + (z0 - b[1]) * (z0 - b[1]);
      if (d2 > 9 * b[3] * b[3]) continue;
      const d = Math.sqrt(d2), bowl = b[2] + (d < b[3] ? (0.3 * d2) / b[3] : 0.3 * b[3] + (d - b[3]) * 1.25);
      if (bowl < v) v = v + (bowl - v) * 0.9;
    }
    for (let k = 0; k < horns.length; k += 11) {
      const dx = x0 - horns[k], dz = z0 - horns[k + 1];
      if (dx * dx + dz * dz > 810000) continue;
      let d = 0;
      for (let f = k + 3; f < k + 11; f += 2) { const e = dx * horns[f] + dz * horns[f + 1]; if (e > d) d = e; }
      // ribs down the faces, and an easing towards the foot
      d *= 0.86 + 0.28 * noise2(x0 / 130 + k, z0 / 130, 61);
      const horn = horns[k + 2] - (d - (d * d) / 3400);
      if (horn > v) v = horn;
    }
    h[q] = v > floor[q] ? v : floor[q];
  }
  return h;
}

/**
 * Rain, streams and rock fall on one grid. Each pass routes every cell to its steepest neighbour, adds up what drains
 * through it, then walks the network from the outlets upwards solving the stream-power law implicitly. The land is
 * pulled back towards the drawn surface as it wears, so ridges stay where they were drawn while valleys cut down to
 * their outlets. `area` keeps the last drainage totals.
 */
class Carver {
  readonly n: number;
  readonly area: Float32Array;
  private readonly rcv: Int32Array;
  private readonly len: Float32Array;
  private readonly deg: Uint8Array;
  private readonly order: Int32Array;
  constructor(n: number) {
    this.n = n;
    const m = n * n;
    this.area = new Float32Array(m); this.rcv = new Int32Array(m); this.len = new Float32Array(m); this.deg = new Uint8Array(m); this.order = new Int32Array(m);
  }

  run(h: Float32Array, held: Uint8Array, cell: number, passes: number, power: number, pull: number, talus: Float32Array, seed: number): void {
    const { n, area, rcv, len, deg, order } = this, m = n * n, diag = Math.SQRT2 * cell;
    const o4 = n + 1, o5 = n - 1, o6 = 1 - n, o7 = -n - 1;
    const drawn = pull > 0 ? h.slice() : h;
    // a little randomness in the choice of neighbour stops the grid's eight directions showing as combed gullies
    const jit = new Float32Array(2048);
    for (let i = 0; i < 2048; i++) jit[i] = (0.6 + 0.8 * hash2(i, seed, 3)) * (i & 1 ? Math.SQRT1_2 : 1);
    for (let pass = 0; pass < passes; pass++) {
      deg.fill(0);
      area.fill(1);
      const salt = ((pass * 398 + seed * 130) & 2047) & ~1;
      for (let j = 1; j < n - 1; j++) for (let i = 1, q = j * n + 1; i < n - 1; i++, q++) {
        if (held[q] === 1) { rcv[q] = q; continue; }
        const y = h[q], w = (q * 22 + salt) & 2047;
        let best = 0, to = q, l = cell, s: number;
        s = (y - h[q + 1]) * jit[w]; if (s > best) { best = s; to = q + 1; }
        s = (y - h[q - 1]) * jit[(w + 38) & 2047]; if (s > best) { best = s; to = q - 1; }
        s = (y - h[q + n]) * jit[(w + 74) & 2047]; if (s > best) { best = s; to = q + n; }
        s = (y - h[q - n]) * jit[(w + 118) & 2047]; if (s > best) { best = s; to = q - n; }
        s = (y - h[q + o4]) * jit[(w + 151) & 2047]; if (s > best) { best = s; to = q + o4; l = diag; }
        s = (y - h[q + o5]) * jit[(w + 193) & 2047]; if (s > best) { best = s; to = q + o5; l = diag; }
        s = (y - h[q + o6]) * jit[(w + 229) & 2047]; if (s > best) { best = s; to = q + o6; l = diag; }
        s = (y - h[q + o7]) * jit[(w + 277) & 2047]; if (s > best) { best = s; to = q + o7; l = diag; }
        rcv[q] = to;
        if (to !== q) { len[q] = l; deg[to]++; }
      }
      for (let i = 0; i < n; i++) { rcv[i] = i; rcv[m - 1 - i] = m - 1 - i; rcv[i * n] = i * n; rcv[i * n + n - 1] = i * n + n - 1; }
      let head = 0, tail = 0;
      for (let q = 0; q < m; q++) if (deg[q] === 0 && rcv[q] !== q) order[tail++] = q;
      while (head < tail) {
        const q = order[head++], r = rcv[q];
        area[r] += area[q];
        if (--deg[r] === 0 && rcv[r] !== r) order[tail++] = r;
      }
      const cut = power * cell;                       // sqrt(area in m2) = cell * sqrt(area in cells)
      for (let k = tail - 1; k >= 0; k--) {
        const q = order[k], r = rcv[q], y = h[q], hr = h[r];
        // the high faces are sound rock and mostly frozen: water wears them far more slowly
        const f = ((cut * Math.sqrt(area[q])) / len[q]) * (y < 850 ? 1 : y > 1350 ? 0.35 : 1 - 0.0013 * (y - 850));
        const v = (y + pull * (drawn[q] - y) + f * hr) / (1 + f), lim = hr + talus[q] * len[q];
        h[q] = v > lim ? lim : v;
      }
    }
  }
}

/** Tilted beds of the schist, as a height that is constant along a bed; the shader draws its layers with the same dip. */
export const DIP = { x: 0.2, z: -0.13 } as const;

/**
 * Steepest slope each cell can hold: soft rounded hills low down, sound rock high up and across the lake. Hard beds
 * stand as cliffs and soft ones lie back as ledges, which is where the snow will settle.
 */
function talusField(L: Level, seed: number): Float32Array {
  const { n, cell, h } = L, t = new Float32Array(n * n);
  const bed = new Float32Array(513);
  for (let i = 0; i < 513; i++) bed[i] = noise2(i * 0.31, 3.3, 17) * 0.62 + noise2(i * 0.83, 8.1, 18) * 0.38;
  for (let j = 0; j < n; j++) {
    const z = at(j, cell), east = z > 1500 ? 1 : 0;
    for (let i = 0; i < n; i++) {
      const q = j * n + i, y = h[q], rock = smooth(240 - 110 * east, 900 - 220 * east, y);
      const rough = hash2(i >> 2, j >> 2, seed + 1), u = (y + DIP.x * at(i, cell) + DIP.z * z + 36 * rough) * 0.043 + 256, k = u & 511;
      const hard = (bed[k] + (bed[k + 1] - bed[k]) * (u - Math.floor(u))) * 0.62 + rough * 0.2 + hash2(i >> 1, j >> 1, seed) * 0.18;
      t[q] = 0.52 + rock * (0.4 + 0.2 * east) + 0.42 * smooth(950, 1450, y) + (hard - 0.5) * (0.16 + 1.7 * rock);
    }
  }
  return t;
}

/**
 * Cells nobody can ever see (the backs of the ranges) need no fine carving. Looks out from a point high above the
 * ground in every direction and marks what rises above the skyline so far, with room to spare.
 */
function sightLines(h: Float32Array, n: number, cell: number): Uint8Array {
  const seen = new Uint8Array(n * n), rays = 1440, reach = Math.ceil(170 / cell);
  for (let a = 0; a < rays; a++) {
    const c = Math.cos((a / rays) * Math.PI * 2), s = Math.sin((a / rays) * Math.PI * 2);
    let best = -1;
    for (let r = 200; r < RELIEF_HALF * 1.42; r += cell * 0.7) {
      const x = c * r, z = s * r, i = ((x + RELIEF_HALF) / cell) | 0, j = ((z + RELIEF_HALF) / cell) | 0;
      if (x < -RELIEF_HALF || z < -RELIEF_HALF || i >= n || j >= n) break;
      const e = (h[j * n + i] - 260) / (r + 300);
      if (e > best) best = e;
      if (e < best - 0.05) continue;
      for (let b = Math.max(0, j - reach); b <= Math.min(n - 1, j + reach); b++) for (let k = Math.max(0, i - reach); k <= Math.min(n - 1, i + reach); k++) seen[b * n + k] = 1;
    }
  }
  return seen;
}

/** grid edge, passes, stream power, pull back to the drawing, roughness added before carving (metres) */
type Stage = readonly [number, number, number, number, number];
const STAGES: readonly Stage[] = [[128, 26, 0.05, 0.34, 34], [256, 12, 0.045, 0.4, 20], [512, 5, 0.05, 0.45, 7], [1024, 2, 0.06, 0, 2.6], [2048, 1, 0.06, 0, 1.1]];

/** Bakes the whole relief. `size` is 512, 1024 or 2048. */
export function bakeRelief(size: number): Relief {
  const segs = crestSegments(), horns = hornFaces();
  let L: Level | null = null, carver: Carver | null = null, seen: Uint8Array | null = null, seenN = 1, sketch: Float32Array | null = null;
  for (const [n, passes, power, pull, rough] of STAGES) {
    if (n > size) break;
    const cell = (2 * RELIEF_HALF) / n;
    let shore: Float32Array, floor: Float32Array, h: Float32Array;
    if (n <= 256) {
      shore = new Float32Array(n * n); floor = new Float32Array(n * n);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = at(i, cell), z = at(j, cell), s = shoreDistance(x, z) + shoreCreep(x, z, Math.sqrt(x * x + z * z));
        shore[j * n + i] = s;
        floor[j * n + i] = LAKE.y + piedmont(x, z, s);
      }
    } else { shore = double(L!.shore, L!.n); floor = double(L!.floor, L!.n); }
    if (!L) { h = sculpt(n, segs, horns, shore, floor); sketch = h.slice(); }
    else {
      h = double(L.h, L.n);
      if (n === 256) {
        // the coarse grid rounds the crests off: put back what the finer drawing of them knows
        const fine = sculpt(n, segs, horns, shore, floor), soft = double(sketch!, L.n);
        for (let q = 0; q < h.length; q++) h[q] += (fine[q] - soft[q]) * 0.8;
      }
    }
    const held = new Uint8Array(n * n), shift = seen ? Math.round(Math.log2(n / seenN)) : 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const q = j * n + i, x = at(i, cell), z = at(j, cell);
      if (shore[q] < 0) { held[q] = 1; h[q] = LAKE.y; continue; }
      if (x * x + z * z < NEAR_R * NEAR_R) { held[q] = 1; h[q] = n > 512 ? h[q] : landHeight(x, z); continue; }
      if (seen && seen[(j >> shift) * seenN + (i >> shift)] === 0) { held[q] = 1; continue; }
      h[q] += (hash2(i, j, n) - 0.5) * rough * smooth(20, 420, h[q]);
    }
    L = { n, cell, h, held, shore, floor };
    carver = new Carver(n);
    carver.run(h, held, cell, passes, power, pull, talusField(L, n), n);
    if (n === 256) { seen = sightLines(h, n, cell); seenN = n; }
  }
  return finish(L!, carver!);
}

function finish(L: Level, carver: Carver): Relief {
  const { n, cell, h, shore, floor } = L, m = n * n;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const q = j * n + i;
    if (shore[q] < 0) {
      const d = -shore[q];
      h[q] = Math.max(-64, LAKE.y - 0.1 - d * 0.2 - Math.max(0, d - 12) * 0.25);
      continue;
    }
    const x = at(i, cell), z = at(j, cell), r2 = x * x + z * z;
    // gravel fans and river flats bury whatever was cut below the valley floor
    const f = floor[q], k = 9, t = clamp01(0.5 + (0.5 * (h[q] - f)) / k);
    let v = f + (h[q] - f) * t + k * t * (1 - t);
    v = LAKE.y + 0.05 + (v - LAKE.y) * smooth(0, 34, shore[q]);
    if (r2 < FAR_R * FAR_R) {
      const w = smooth(NEAR_R, FAR_R, Math.sqrt(r2));
      v = w <= 0 ? landHeight(x, z) : landHeight(x, z) * (1 - w) + v * w;
    }
    h[q] = v;
  }
  const grad = new Float32Array(m * 2);
  const inv = 0.5 / cell;
  for (let j = 0; j < n; j++) {
    const up = (j < n - 1 ? j + 1 : j) * n, dn = (j > 0 ? j - 1 : j) * n, row = j * n;
    for (let i = 0; i < n; i++) {
      const q = row + i;
      grad[q * 2] = (h[row + (i < n - 1 ? i + 1 : i)] - h[row + (i > 0 ? i - 1 : i)]) * inv;
      grad[q * 2 + 1] = (h[up + i] - h[dn + i]) * inv;
    }
  }
  const R: Relief = { size: n, cell, height: h, grad, masks: new Uint8Array(m * 4) };
  bakeMasks(R, carver.area, shore);
  return R;
}

function bakeMasks(R: Relief, area: Float32Array, shore: Float32Array): void {
  const { size: n, cell, height: h, grad, masks } = R;
  const sky = skyVisibility(h, n, cell);
  const reach = Math.max(1, Math.round(26 / cell));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const q = j * n + i, o = q * 4, y = h[q];
    masks[o] = sky[q];
    const a = area[q] * cell * cell;
    masks[o + 1] = clamp(Math.round(255 * clamp01((Math.log2(a + 1) - 8.4) / 10.5)), 0, 255);
    masks[o + 2] = Math.round(255 * forestCover(at(i, cell), at(j, cell), y, Math.hypot(grad[q * 2], grad[q * 2 + 1]), grad[q * 2], shore[q]));
    const i0 = i >= reach ? i - reach : 0, i1 = i + reach < n ? i + reach : n - 1, j0 = j >= reach ? j - reach : 0, j1 = j + reach < n ? j + reach : n - 1;
    const c = (y - 0.25 * (h[j * n + i0] + h[j * n + i1] + h[j0 * n + i] + h[j1 * n + i])) / (reach * cell);
    masks[o + 3] = clamp(Math.round(128 + c * 420), 0, 255);
  }
}

/** Cleared land across the water, 0..1: paddocks that run up from the beach between tongues of bush. */
export function farmland(x: number, z: number, y: number): number {
  if (x > -900 || y > 230) return 0;
  const edge = noise2(x / 74, z / 74, 137) - 0.5;
  return smooth(-900, -1300, x) * smooth(150, 80, y + 130 * edge) * smooth(0.47, 0.53, noise2(x / 520 + 1.7, z / 250 - 3.1, 139) + 0.14 * edge);
}

/** Beech and pine on the lower slopes: 0..1 cover from height, steepness, aspect and stand-sized noise. */
export function forestCover(x: number, z: number, y: number, slope: number, gx: number, shore: number): number {
  if (y > 760 || y < LAKE.y + 1.2 || shore < 8) return 0;
  const az = Math.atan2(z, x), r = Math.hypot(x, z);
  const east = smooth(66 * D, 84 * D, az) * smooth(152 * D, 132 * D, az);
  const stand = fbm2(x / 330 + 2.2, z / 330 - 7.4, 3, 131), fine = noise2(x / 74, z / 74, 137);
  // the treeline: about 520 m above the valley, lower across the lake, ragged everywhere
  const line = 520 - 300 * east + (stand - 0.5) * 420 + (fine - 0.5) * 120 - gx * 40;
  let c = smooth(line + 26, line - 34, y);
  c *= smooth(1.25, 0.86, slope);
  // flats are pasture with belts and copses; the steeper it gets the less anybody has cleared it
  const flat = smooth(0.24, 0.07, slope) * smooth(150, 40, y) + smooth(560, 380, r) * 0.25;
  c *= smooth(0.38 + 0.24 * flat, 0.5 + 0.22 * flat, stand * 0.75 + fine * 0.25 + 0.1 * smooth(0.1, 0.4, slope));
  return clamp01(c * (1 - farmland(x, z, y)));
}

/** Share of the sky each texel sees, from the horizon in eight directions, on a coarse grid. */
function skyVisibility(h: Float32Array, n: number, cell: number): Uint8Array {
  const m = Math.min(256, n), f = n / m, c = cell * f, lo = new Float32Array(m * m), vis = new Float32Array(m * m);
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
    let s = 0;
    for (let b = 0; b < f; b++) for (let a = 0; a < f; a++) s += h[(j * f + b) * n + i * f + a];
    lo[j * m + i] = s / (f * f);
  }
  const dx = [1, 1, 0, -1, -1, -1, 0, 1], dz = [0, 1, 1, 1, 0, -1, -1, -1], steps = [1, 2, 4, 7, 13, 24];
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
    const y = lo[j * m + i];
    let sum = 0;
    for (let d = 0; d < 8; d++) {
      const l = d & 1 ? c * Math.SQRT2 : c;
      let t = 0;
      for (let k = 0; k < 6; k++) {
        const a = i + dx[d] * steps[k], b = j + dz[d] * steps[k];
        if (a < 0 || b < 0 || a >= m || b >= m) break;
        const s = (lo[b * m + a] - y) / (l * steps[k]);
        if (s > t) t = s;
      }
      sum += 1 / (1 + t * t);                         // cos2 of the horizon angle
    }
    vis[j * m + i] = sum * 0.125;
  }
  const out = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) {
    const v = clamp((j + 0.5) / f - 0.5, 0, m - 1.001), b = v | 0, fz = v - b;
    for (let i = 0; i < n; i++) {
      const u = clamp((i + 0.5) / f - 0.5, 0, m - 1.001), a = u | 0, fx = u - a, q = b * m + a;
      out[j * n + i] = 255 * ((vis[q] * (1 - fx) + vis[q + 1] * fx) * (1 - fz) + (vis[q + m] * (1 - fx) + vis[q + m + 1] * fx) * fz) + 0.5;
    }
  }
  return out;
}

/** Height at (x, z), smoothed with a quadratic B-spline so the texels never show as facets. */
export function reliefHeight(R: Relief, x: number, z: number): number {
  const n = R.size, u = clamp((x + RELIEF_HALF) / R.cell - 0.5, 1, n - 2.001), v = clamp((z + RELIEF_HALF) / R.cell - 0.5, 1, n - 2.001);
  const i = Math.round(u), j = Math.round(v), fx = u - i, fz = v - j, h = R.height;
  const a0 = 0.5 * (0.5 - fx) * (0.5 - fx), a2 = 0.5 * (0.5 + fx) * (0.5 + fx), a1 = 1 - a0 - a2;
  const b0 = 0.5 * (0.5 - fz) * (0.5 - fz), b2 = 0.5 * (0.5 + fz) * (0.5 + fz), b1 = 1 - b0 - b2;
  const q = j * n + i;
  return b0 * (a0 * h[q - n - 1] + a1 * h[q - n] + a2 * h[q - n + 1]) + b1 * (a0 * h[q - 1] + a1 * h[q] + a2 * h[q + 1]) + b2 * (a0 * h[q + n - 1] + a1 * h[q + n] + a2 * h[q + n + 1]);
}

/** Bilinear read of one mask channel, 0..1. */
export function reliefMask(R: Relief, x: number, z: number, channel: 0 | 1 | 2 | 3): number {
  const n = R.size, u = clamp((x + RELIEF_HALF) / R.cell - 0.5, 0, n - 1.001), v = clamp((z + RELIEF_HALF) / R.cell - 0.5, 0, n - 1.001);
  const i = u | 0, j = v | 0, fx = u - i, fz = v - j, q = (j * n + i) * 4 + channel, m = R.masks, w = n * 4;
  return ((m[q] * (1 - fx) + m[q + 4] * fx) * (1 - fz) + (m[q + w] * (1 - fx) + m[q + w + 4] * fx) * fz) / 255;
}

/**
 * Sunlight on the relief, 0..255: the shadow each ridge throws is carried across the grid away from the sun, one row at
 * a time, sinking at the sun's angle. `dir` points at the sun; below the horizon it is treated as grazing.
 */
export function bakeSun(R: Relief, dir: { x: number; y: number; z: number }, out: Uint8Array<ArrayBuffer> = new Uint8Array(R.size * R.size)): Uint8Array<ArrayBuffer> {
  const { size: n, cell, height: h } = R;
  const l = Math.hypot(dir.x, dir.z) || 1e-6, ux = dir.x / l, uz = dir.z / l, tan = Math.max(dir.y, 0.05) / l;
  const alongX = Math.abs(ux) >= Math.abs(uz);
  // one step along the major axis towards the sun moves `skew` texels across it
  const major = alongX ? ux : uz, minor = alongX ? uz : ux, skew = minor / Math.abs(major), drop = (tan * cell) / Math.abs(major);
  const step = major > 0 ? -1 : 1, first = major > 0 ? n - 1 : 0;
  let prev = new Float32Array(n).fill(-1e4), next = new Float32Array(n);
  let prevFar = new Float32Array(n), nextFar = new Float32Array(n);
  const stride = Math.hypot(1, skew) * cell;
  for (let a = 0, row = first; a < n; a++, row += step) {
    for (let b = 0; b < n; b++) {
      const q = alongX ? b * n + row : row * n + b, y = h[q];
      let s = -1e4, far = 0;
      if (a > 0) {
        const c = b + skew;
        if (c >= 0 && c <= n - 1) {
          const i = Math.min(n - 2, c | 0), f = c - i;
          s = prev[i] * (1 - f) + prev[i + 1] * f - drop;
          far = prevFar[i] * (1 - f) + prevFar[i + 1] * f + stride;
        }
      }
      // the sun is a disc: the further off the ridge, the softer its edge
      const soft = drop * 0.9 + far * 0.012;
      out[q] = Math.round(255 * clamp01(0.5 - (s - y) / soft));
      if (y > s) { s = y; far = 0; }
      next[b] = s; nextFar[b] = far;
    }
    let t = prev; prev = next; next = t;
    t = prevFar; prevFar = nextFar; nextFar = t;
  }
  return out;
}
