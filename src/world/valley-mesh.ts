// Triangles for the land, spent where they show. Both meshes come from one idea: start with a pair of right triangles
// per root square and keep halving them while leaving a grid point out would be noticed. Split decisions live on the
// grid points themselves and are handed up to their parents, so neighbours always agree and there are no cracks.
//
//   near    a square grid on `landHeight`, tight along the shore and the burn where buildings and feet meet it
//   relief  a grid in azimuth and log distance, judged by the angle an error covers from the ground, with vertices
//           slid on to the crests so skylines stay sharp, and the backs of the ranges left out altogether
//
// No three.js in here: it runs in Node.
import { smooth } from '../core/math.ts';
import { LAKE, streamDistance, ovalDistance } from './site-plan.ts';
import { landHeight, shoreDistance } from './terrain-height.ts';
import { NEAR_R, RELIEF_HALF, reliefHeight, type Relief } from './relief.ts';

export interface LandMesh {
  position: Float32Array;
  /** one index list per culling sector, all into the same vertices */
  parts: Uint32Array[];
}

/** What a grid point costs if it is left out of the edge a-b that passes over it. */
type Cost = (m: number, a: number, b: number) => number;

/** Smallest tolerance at which every grid point can be dropped, children included. `wrap` joins column nx to column 0. */
function splitCosts(nx: number, ny: number, root: number, wrap: boolean, own: Cost): Float32Array {
  const w = wrap ? nx : nx + 1, err = new Float32Array(w * (ny + 1));
  const id = (x: number, y: number): number => y * w + (wrap && x >= nx ? x - nx : wrap && x < 0 ? x + nx : x);
  for (let L = 2; L <= root; L *= 2) {
    const H = L >> 1, Q = L >> 2;
    for (let y = 0; y <= ny; y += L) for (let x = H; x < nx; x += L) {
      const m = id(x, y);
      let e = own(m, id(x - H, y), id(x + H, y));
      if (Q > 0) {
        if (y > 0) e = Math.max(e, err[id(x - Q, y - Q)], err[id(x + Q, y - Q)]);
        if (y < ny) e = Math.max(e, err[id(x - Q, y + Q)], err[id(x + Q, y + Q)]);
      }
      err[m] = e;
    }
    for (let y = H; y < ny; y += L) for (let x = 0; x <= (wrap ? nx - L : nx); x += L) {
      const m = id(x, y);
      let e = own(m, id(x, y - H), id(x, y + H));
      if (Q > 0) {
        if (x > 0 || wrap) e = Math.max(e, err[id(x - Q, y - Q)], err[id(x - Q, y + Q)]);
        if (x < nx) e = Math.max(e, err[id(x + Q, y - Q)], err[id(x + Q, y + Q)]);
      }
      err[m] = e;
    }
    for (let y = H; y < ny; y += L) for (let x = H; x < nx; x += L) {
      const m = id(x, y), rising = L === root || ((((x - H) / L) ^ ((y - H) / L)) & 1) === 0;
      const e = rising ? own(m, id(x - H, y - H), id(x + H, y + H)) : own(m, id(x + H, y - H), id(x - H, y + H));
      err[m] = Math.max(e, err[id(x - H, y)], err[id(x + H, y)], err[id(x, y - H)], err[id(x, y + H)]);
    }
  }
  return err;
}

/** Walks the hierarchy and hands every triangle that is good enough to `put`, as grid coordinates. */
function walk(nx: number, ny: number, root: number, wrap: boolean, err: Float32Array, limit: number, put: (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => void): void {
  const w = wrap ? nx : nx + 1;
  const split = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): void => {
    const mx = (ax + bx) >> 1, my = (ay + by) >> 1;
    if (Math.abs(ax - cx) + Math.abs(ay - cy) > 1 && err[my * w + (wrap && mx >= nx ? mx - nx : mx)] > limit) {
      split(cx, cy, ax, ay, mx, my);
      split(bx, by, cx, cy, mx, my);
    } else put(ax, ay, bx, by, cx, cy);
  };
  for (let y = 0; y < ny; y += root) for (let x = 0; x < nx; x += root) {
    split(x, y, x + root, y + root, x + root, y);
    split(x + root, y + root, x, y, x, y + root);
  }
}

/** Square samples round the ground, shared by the near mesh, the ground shader and the meadow. */
export interface NearGrid {
  /** cells along an edge, metres per cell; samples sit on cell corners, (n + 1) squared of them */
  n: number;
  cell: number;
  half: number;
  height: Float32Array;
  /** distance to the shoreline (negative over water) and to the burn, on every second grid point: (n / 2 + 1) squared */
  shore: Float32Array;
  stream: Float32Array;
}

/** The near ground runs a little way under the relief so the join never opens. */
const NEAR_EDGE = NEAR_R + 12;

export function sampleNear(half = 480): NearGrid {
  const n = 1024, w = n + 1, cell = (2 * half) / n, height = new Float32Array(w * w);
  const m = n / 2, v = m + 1, shore = new Float32Array(v * v).fill(999), stream = new Float32Array(v * v).fill(999);
  const far = (NEAR_EDGE + 8 * cell) ** 2;
  for (let j = 0; j <= m; j++) for (let i = 0; i <= m; i++) {
    const x = -half + i * 2 * cell, z = -half + j * 2 * cell, q = j * v + i;
    const inside = x * x + z * z < far;
    height[j * 2 * w + i * 2] = inside ? landHeight(x, z) : NaN;
    shore[q] = shoreDistance(x, z);
    if (inside && x > 90) stream[q] = streamDistance(x, z);
  }
  // corners outside the circle are never drawn, but the shader's filter still touches them: carry the rim outwards
  for (let j = 0; j <= m; j++) for (let i = 0; i <= m; i++) {
    const q = j * 2 * w + i * 2;
    if (height[q] === height[q]) continue;
    const x = -half + i * 2 * cell, z = -half + j * 2 * cell, k = (NEAR_EDGE + 4 * cell) / Math.hypot(x, z);
    height[q] = height[Math.round((z * k + half) / (2 * cell)) * 2 * w + Math.round((x * k + half) / (2 * cell)) * 2];
  }
  // the points between: measured along the water's edge and in the burn's gully, averaged where the land is smooth
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    if (((i | j) & 1) === 0) continue;
    const q = j * w + i, c = Math.min(m, (j + 1) >> 1) * v + Math.min(m, (i + 1) >> 1), s = shore[c];
    if ((stream[c] < 13 || (s > -9 && s < 11)) && height[q - (i & 1) - (j & 1) * w] === height[q - (i & 1) - (j & 1) * w]) height[q] = landHeight(-half + i * cell, -half + j * cell);
    else if ((j & 1) === 0) height[q] = 0.5 * (height[q - 1] + height[q + 1]);
    else if ((i & 1) === 0) height[q] = 0.5 * (height[q - w] + height[q + w]);
    else height[q] = 0.25 * (height[q - w - 1] + height[q - w + 1] + height[q + w - 1] + height[q + w + 1]);
  }
  return { n, cell, half, height, shore, stream };
}

/** Height of the near grid at (x, z), bilinear: what the meadow shader sees. */
export function nearHeight(G: NearGrid, x: number, z: number): number {
  const w = G.n + 1, u = Math.min(G.n - 0.001, Math.max(0, (x + G.half) / G.cell)), v = Math.min(G.n - 0.001, Math.max(0, (z + G.half) / G.cell));
  const i = u | 0, j = v | 0, fx = u - i, fz = v - j, q = j * w + i, h = G.height;
  return (h[q] * (1 - fx) + h[q + 1] * fx) * (1 - fz) + (h[q + w] * (1 - fx) + h[q + w + 1] * fx) * fz;
}

/** `tolerance`: metres the drawn ground may stray from `landHeight` close to the oval. */
export function buildNearMesh(G: NearGrid, tolerance: number): LandMesh {
  const { n, cell, half, height } = G, w = n + 1;
  const err = splitCosts(n, n, n, false, (m, a, b) => {
    const x = -half + (m % w) * cell, z = -half + ((m / w) | 0) * cell, r = Math.sqrt(x * x + z * z);
    // where the bank of the ground runs out the land may not rise through it, however coarse the rest is
    const rim = r < 110 && Math.abs(ovalDistance(x, z) - 16) < 8 ? 4 : 1;
    if (r > NEAR_EDGE + 8 * cell) return 0;
    const e = Math.abs(height[m] - 0.5 * (height[a] + height[b]));
    // the beach is so flat where it meets the lake that a height error shows as a sideways one twenty times its size
    const dry = Math.abs(height[m] - LAKE.y), wet = dry < 0.14 ? 14 : dry < 0.4 ? 4 : 1;
    return e * rim * wet * (1 - 0.6 * smooth(220, NEAR_R, r));
  });
  const remap = new Int32Array(w * w).fill(-1), pos: number[] = [], index: number[] = [];
  const vertex = (x: number, y: number): number => {
    const q = y * w + x;
    if (remap[q] < 0) { remap[q] = pos.length / 3; pos.push(-half + x * cell, height[q], -half + y * cell); }
    return remap[q];
  };
  const outside = (x: number, y: number): boolean => (-half + x * cell) ** 2 + (-half + y * cell) ** 2 > NEAR_EDGE * NEAR_EDGE;
  walk(n, n, n, false, err, tolerance, (ax, ay, bx, by, cx, cy) => {
    if (outside(ax, ay) && outside(bx, by) && outside(cx, cy)) return;
    index.push(vertex(ax, ay), vertex(bx, by), vertex(cx, cy));
  });
  return { position: Float32Array.from(pos), parts: [Uint32Array.from(index)] };
}

/** Rings run from just inside the near ground to just short of the relief's edge. */
const R0 = NEAR_R + 2, R1 = RELIEF_HALF - 40;
const RINGS = 512;

/**
 * @param columns   samples round the compass: 1024 or 2048
 * @param tolerance error allowed, radians as seen from the middle of the ground
 * @param sectors   culling sectors
 */
export function buildReliefMesh(R: Relief, columns: number, tolerance: number, sectors: number): LandMesh {
  const nx = columns, ny = RINGS, grow = Math.log(R1 / R0) / ny, over = 2;
  const count = nx * (ny + 1), height = new Float32Array(count), radius = new Float32Array(count), cost = new Float32Array(count);
  const fine = new Float32Array(ny * over + 1), lift = new Float32Array(count);
  const cosA = new Float32Array(nx), sinA = new Float32Array(nx);
  for (let i = 0; i < nx; i++) {
    const a = (i / nx) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    cosA[i] = c; sinA[i] = s;
    const heightAt = (r: number): number => {
      const x = c * r, z = s * r;
      if (r >= NEAR_R + 70) return reliefHeight(R, x, z);
      const k = smooth(NEAR_R + 12, NEAR_R + 68, r);
      // the join: exactly the near ground's own heights, tucked slightly under it
      return landHeight(x, z) * (1 - k) + reliefHeight(R, x, z) * k - 0.3 * (1 - smooth(NEAR_R + 10, NEAR_R + 30, r));
    };
    for (let k = 0; k <= ny * over; k++) fine[k] = heightAt(R0 * Math.exp((grow * k) / over));
    let best = -1;
    for (let j = 0; j <= ny; j++) {
      const q = j * nx + i, k = j * over;
      let r = R0 * Math.exp(grow * j), h = fine[k];
      if (j > 6 && j < ny) {
        // slide on to a crest that lies between this ring and its neighbours
        let top = k;
        if (fine[k - 1] > fine[top]) top = k - 1;
        if (fine[k + 1] > fine[top]) top = k + 1;
        const l = fine[Math.max(0, top - 1)], m = fine[top], n = fine[Math.min(ny * over, top + 1)];
        if (m > l && m > n) {
          const shift = (0.5 * (l - n)) / (l - 2 * m + n), t = Math.min(k + 0.95, Math.max(k - 0.95, top + shift));
          r = R0 * Math.exp((grow * t) / over);
          h = heightAt(r);
        }
      }
      radius[q] = r; height[q] = h;
      // hidden from everywhere a camera goes: judged from well behind and well above the middle of the ground
      const e = (h - 190) / (r + 260);
      if (e > best) best = e;
      lift[q] = e - best;
      cost[q] = (Math.abs(h - LAKE.y) < 5 && r < 3200 ? 3 : 1) / r;
    }
  }
  // a crest a little to one side may still leave a gap: only trust what a band of neighbouring directions agrees on
  const hidden = new Uint8Array(count), side = Math.max(2, Math.round((nx * 1.6) / 360));
  for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) {
    let far = true;
    for (let k = -side; k <= side && far; k++) if (lift[j * nx + ((i + k + nx) % nx)] > -0.012) far = false;
    if (far) hidden[j * nx + i] = 1;
  }
  const err = splitCosts(nx, ny, ny, true, (m, a, b) => (hidden[m] ? 0 : Math.abs(height[m] - 0.5 * (height[a] + height[b])) * cost[m]));

  const remap = new Int32Array(count).fill(-1), pos: number[] = [], parts: number[][] = Array.from({ length: sectors }, () => []);
  const vertex = (x: number, y: number): number => {
    const i = x >= nx ? x - nx : x, q = y * nx + i;
    if (remap[q] < 0) { remap[q] = pos.length / 3; pos.push(cosA[i] * radius[q], height[q], sinA[i] * radius[q]); }
    return remap[q];
  };
  const gone = (x: number, y: number): boolean => hidden[y * nx + (x >= nx ? x - nx : x)] === 1;
  walk(nx, ny, ny, true, err, tolerance, (ax, ay, bx, by, cx, cy) => {
    if (gone(ax, ay) && gone(bx, by) && gone(cx, cy)) return;
    const s = Math.floor((((ax + bx + cx) / 3 / nx) * sectors) % sectors);
    // azimuth against distance is a mirror image of x against z, hence the other winding
    parts[s].push(vertex(ax, ay), vertex(cx, cy), vertex(bx, by));
  });
  return { position: Float32Array.from(pos), parts: parts.map((p) => Uint32Array.from(p)) };
}
