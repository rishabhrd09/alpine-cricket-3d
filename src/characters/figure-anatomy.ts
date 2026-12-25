// What lies under the skin of an arm: the muscles of the forearm, the point of the elbow, the ends of the two bones at
// the wrist. The arm that comes in the pack is a smooth tube with few corners; here it is given more of them, once, and
// raised or sunk where a sportsman's arm is. The finer things (veins, tendons, creases) are drawn by the skin itself.
import type { Part } from './figure-assets.ts';

/** Where the arm hangs in the rest pose, metres: its axis runs straight down, thumb to the front, palm to the thigh. */
export const ARM_X = 0.2067, ARM_Z = -0.030;
const DEG = Math.PI / 180;
const bell = (x: number, w: number): number => Math.exp(-((x / w) ** 2));
const ease = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Degrees round the arm from one direction to another, the short way. */
const turn = (a: number, b: number): number => { const d = (a - b) % 360; return d > 180 ? d - 360 : d < -180 ? d + 360 : d; };
/** A long muscle: from height `y0` at angle `a0` down to `y1` at `a1`, thickest at `yb`. */
const belly = (y: number, a: number, y0: number, a0: number, y1: number, a1: number, yb: number, wide: number): number => {
  const t = (y0 - y) / (y0 - y1); if (t < -0.25 || t > 1.25) return 0;
  const len = y0 - y1, along = y > yb ? bell(y - yb, (y0 - yb) * 0.62 + 0.004) : bell(y - yb, (yb - y1) * 0.58), k = Math.min(1, Math.max(0, t));
  return along * bell(turn(a, a0 + (a1 - a0) * k), wide * (1 - 0.35 * k)) * ease(len * 1.25, len, y0 - y) * ease(-len * 0.25, 0, y0 - y);
};

/**
 * How far the skin stands out from the plain tube, metres, at a height and an angle round the arm: 0 in front (the thumb's
 * side), 90 on the outside (the back of the hand), 180 behind (the elbow), -90 on the inside.
 */
export function muscles(y: number, a: number): number {
  const mm = 0.001;
  return mm * (
    // the muscle that stands out from the elbow to the thumb when a bat is gripped, and those that lift the fingers beside it
    5.2 * belly(y, a, 1.232, 62, 1.000, 18, 1.142, 30) + 4.4 * belly(y, a, 1.178, 112, 0.985, 92, 1.108, 32)
    // the thick bundle on the inside that closes the hand
    + 5.0 * belly(y, a, 1.180, -128, 0.985, -62, 1.104, 46)
    // the hollow between them that runs down from the crook of the elbow, and the furrow along the edge of the bone
    - 3.4 * bell(turn(a, -8 + (1.16 - y) * 90), 20) * ease(1.030, 1.090, y) * ease(1.200, 1.150, y) - 2.2 * bell(turn(a, 168), 15) * ease(0.965, 1.010, y) * ease(1.160, 1.110, y)
    - 1.6 * bell(turn(a, 86 - (1.12 - y) * 60), 9) * ease(0.990, 1.030, y) * ease(1.170, 1.120, y)
    // the point of the elbow, the knob on its inner side and the dimple on its outer one
    + 5.4 * bell(y - 1.171, 0.017) * bell(turn(a, 180), 30) + 2.6 * bell(y - 1.182, 0.015) * bell(turn(a, -132), 24) - 2.4 * bell(y - 1.168, 0.014) * bell(turn(a, 134), 17)
    - 2.0 * bell(y - 1.198, 0.010) * bell(turn(a, 180), 44) - 2.0 * bell(y - 1.180, 0.012) * bell(turn(a, -6), 40)
    // above it, the end of the biceps in front and the flat tendon behind
    + 3.6 * bell(turn(a, -14), 46) * ease(1.196, 1.250, y) + 2.6 * bell(turn(a, 142), 34) * ease(1.200, 1.262, y) - 1.8 * bell(turn(a, 92), 18) * ease(1.196, 1.240, y)
    // the wrist: flat, with the end of the ulna standing out on the little finger's side
    + 3.4 * bell(y - 0.957, 0.0115) * bell(turn(a, 138), 25) - 1.5 * bell(y - 0.965, 0.022) * bell(turn(a, 78), 26) - 1.7 * bell(y - 0.972, 0.030) * bell(turn(a, -90), 40) + 1.3 * bell(y - 0.950, 0.013) * bell(turn(a, 12), 24)
  );
}

export interface Sculpted { part: Part; /** metres each corner is raised by */ rise: Float32Array; /** its normal once it has been */ normal: Float32Array }

/** The arm with four times the triangles close to, and where each corner of it has to go. */
export function sculpt(p: Part, finer = true): Sculpted {
  const part = finer ? split(p) : p, n = part.count, rise = new Float32Array(n), normal = new Float32Array(part.normal), P = part.position, N = part.normal, side = P[0] < 0 ? -1 : 1;
  for (let i = 0; i < n; i++) {
    const y = P[i * 3 + 1], dx = side * P[i * 3] - ARM_X, dz = P[i * 3 + 2] - ARM_Z, r = Math.max(0.016, Math.hypot(dx, dz)), a = Math.atan2(dx, -dz) / DEG;
    // the hand has a shape of its own: all this ends at the wrist
    const f = ease(0.905, 0.940, y); if (f === 0) continue;
    const h = (yy: number, aa: number): number => f * muscles(yy, aa), up = (h(y + 0.002, a) - h(y - 0.002, a)) / 0.004, round = (h(y, a + 2) - h(y, a - 2)) / (4 * DEG * r);
    rise[i] = h(y, a);
    // round the arm from the front to the outside
    const c = Math.cos(a * DEG), s = Math.sin(a * DEG), nx = N[i * 3] - round * c * side, ny = N[i * 3 + 1] - up, nz = N[i * 3 + 2] - round * s, l = Math.hypot(nx, ny, nz) || 1;
    normal[i * 3] = nx / l; normal[i * 3 + 1] = ny / l; normal[i * 3 + 2] = nz / l;
  }
  return { part, rise, normal };
}

/** Every triangle of the finest level becomes four; a new corner lies on the curve its neighbours' normals ask for. */
function split(p: Part): Part {
  const ix = p.lods[0], seen = new Map<number, number>(), uses = new Map<number, number>(), key = (a: number, b: number): number => Math.min(a, b) * p.count + Math.max(a, b);
  for (let t = 0; t < ix.length; t += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const k = key(ix[t + a], ix[t + b]); uses.set(k, (uses.get(k) ?? 0) + 1); }
  const n = p.count + uses.size, grow = <T extends Float32Array | Uint8Array | Uint16Array>(a: T | null, s: number): T | null => { if (!a) return null; const o = new (a.constructor as new (n: number) => T)(n * s); o.set(a); return o; };
  const q: Part = { ...p, position: grow(p.position, 3)!, normal: grow(p.normal, 3)!, uv: grow(p.uv, 2), ao: grow(p.ao, 1), mask: grow(p.mask, p.maskSize), skinIndex: grow(p.skinIndex, 4), skinWeight: grow(p.skinWeight, 4) };
  let count = p.count;
  const mid = (a: number, b: number): number => {
    const k = key(a, b), had = seen.get(k); if (had !== undefined) return had;
    const i = count++, P = q.position, N = q.normal; seen.set(k, i);
    let wa = 0, wb = 0; for (let c = 0; c < 3; c++) { const d = P[b * 3 + c] - P[a * 3 + c]; wa += d * N[a * 3 + c]; wb -= d * N[b * 3 + c]; }
    // an edge that something else is joined to stays straight, or it would gape
    const curve = uses.get(k) === 1 ? 0 : 0.125; let l = 0;
    for (let c = 0; c < 3; c++) { P[i * 3 + c] = (P[a * 3 + c] + P[b * 3 + c]) / 2 - curve * (wa * N[a * 3 + c] + wb * N[b * 3 + c]); N[i * 3 + c] = N[a * 3 + c] + N[b * 3 + c]; l += N[i * 3 + c] ** 2; }
    l = Math.sqrt(l) || 1; for (let c = 0; c < 3; c++) N[i * 3 + c] /= l;
    for (const [v, s] of [[q.uv, 2], [q.ao, 1], [q.mask, q.maskSize]] as const) if (v) for (let c = 0; c < s; c++) v[i * s + c] = (v[a * s + c] + v[b * s + c]) / 2;
    if (q.skinIndex && q.skinWeight) {
      const w = new Map<number, number>();
      for (const v of [a, b]) for (let c = 0; c < 4; c++) { const x = q.skinWeight[v * 4 + c]; if (x) w.set(q.skinIndex[v * 4 + c], (w.get(q.skinIndex[v * 4 + c]) ?? 0) + x); }
      const top = [...w].sort((u, v) => v[1] - u[1]).slice(0, 4), sum = top.reduce((s, [, x]) => s + x, 0) || 1; let left = 255;
      top.forEach(([bone, x], c) => { const y = c === top.length - 1 ? left : Math.round((x / sum) * 255); left -= y; q.skinIndex![i * 4 + c] = bone; q.skinWeight![i * 4 + c] = y; });
    }
    return i;
  };
  const out: number[] = [];
  for (let t = 0; t < ix.length; t += 3) { const [a, b, c] = [ix[t], ix[t + 1], ix[t + 2]], ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca); }
  q.count = count; q.lods = [new (n > 65535 ? Uint32Array : Uint16Array)(out) as (typeof ix), ...p.lods.slice(1)];
  return q;
}
