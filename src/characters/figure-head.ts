// Builds one person's head from the shared mesh: shape, eyes, and a small texture of how each vertex moves with the face.
import * as THREE from 'three';
import type { Part } from './figure-assets.ts';
import { MOODS } from './figure-people.ts';
import type { Cast, Identity } from './figure-people.ts';

export interface Head {
  position: Float32Array; normal: Float32Array;
  /** how far each vertex is from the shared head: hair, lashes and teeth go with it */ move: Float32Array;
  /** centre and radius of the left, then the right eyeball */ eyes: [THREE.Vector4, THREE.Vector4];
}

/** Vertices that share a place; texture seams split them. */
const seams = new WeakMap<Part, { id: Uint32Array; count: number }>();
function welded(p: Part): { id: Uint32Array; count: number } {
  let w = seams.get(p);
  if (w) return w;
  const map = new Map<string, number>(), id = new Uint32Array(p.count), q = p.position;
  for (let i = 0; i < p.count; i++) { const k = `${Math.round(q[i * 3] * 3e4)},${Math.round(q[i * 3 + 1] * 3e4)},${Math.round(q[i * 3 + 2] * 3e4)}`; let v = map.get(k); if (v === undefined) map.set(k, (v = map.size)); id[i] = v; }
  seams.set(p, (w = { id, count: map.size }));
  return w;
}
function facets(p: Part, at: Float32Array, out: Float32Array): void {
  const { id } = welded(p), ix = p.lods[0];
  out.fill(0);
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3, ux = at[b] - at[a], uy = at[b + 1] - at[a + 1], uz = at[b + 2] - at[a + 2], vx = at[c] - at[a], vy = at[c + 1] - at[a + 1], vz = at[c + 2] - at[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) { const q = id[ix[t + k]] * 3; out[q] += x; out[q + 1] += y; out[q + 2] += z; }
  }
  for (let i = 0; i < out.length; i += 3) { const l = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1; out[i] /= l; out[i + 1] /= l; out[i + 2] /= l; }
}

export function shapeHead(cast: Cast, who: Identity, rnd: () => number): Head {
  const base = cast.head, n = base.count, a = cast.part(who.main.id), b = who.other ? cast.part(who.other.id) : null, k = b ? who.share : 0;
  const position = new Float32Array(n * 3), normal = new Float32Array(n * 3), move = new Float32Array(n * 3);
  // no face is symmetrical: a hair's breadth of difference between the sides
  const tilt = (rnd() - 0.5) * 0.0018, turn = (rnd() - 0.5) * 0.0016;
  for (let i = 0; i < n * 3; i += 3) {
    for (let c = 0; c < 3; c++) { position[i + c] = b ? a.position[i + c] * (1 - k) + b.position[i + c] * k : a.position[i + c]; normal[i + c] = b ? a.normal[i + c] * (1 - k) + b.normal[i + c] * k : a.normal[i + c]; }
    const w = Math.min(1, Math.max(0, (1.655 - position[i + 1]) / 0.04)) * Math.min(1, Math.max(0, (position[i + 1] - 1.52) / 0.03)) * Math.min(1, Math.max(0, (-0.06 - position[i + 2]) / 0.05));
    position[i] += turn * w; position[i + 1] += tilt * (position[i] / 0.04) * w;
    for (let c = 0; c < 3; c++) move[i + c] = position[i + c] - base.position[i + c];
  }
  const e = a.extra.eyes, f = b?.extra.eyes, eye = (o: number): THREE.Vector4 => { const q = [0, 1, 2, 3].map((c) => (f ? e[o + c] * (1 - k) + f[o + c] * k : e[o + c])); return new THREE.Vector4(q[0], q[1], q[2], q[3] * 0.93); };
  return { position, normal, move, eyes: [eye(0), eye(4)] };
}

export const MOVES_WIDTH = 256;
/** For every mood, how each vertex and its normal move at full strength: rows of half floats read by vertex number. */
export function faceMoves(cast: Cast, who: Identity, head: Head): THREE.DataTexture {
  const base = cast.head, n = base.count, a = cast.part(who.main.id), b = who.other ? cast.part(who.other.id) : null, { id, count } = welded(base);
  const rows = Math.ceil((n * MOODS.length * 2) / MOVES_WIDTH), data = new Uint16Array(MOVES_WIDTH * rows * 4), at = new Float32Array(n * 3), rest = new Float32Array(count * 3), now = new Float32Array(count * 3), half = THREE.DataUtils.toHalfFloat;
  facets(base, head.position, rest);
  MOODS.forEach((name, m) => {
    const p = a.morphs.get(name)!, q = b?.morphs.get(name), kp = p.scale * (q ? 1 - who.share : 1), kq = q ? q.scale * who.share : 0, o = m * 2 * n * 4;
    for (let i = 0; i < n * 3; i++) at[i] = p.delta[i] * kp + (q ? q.delta[i] * kq : 0);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const v = at[i * 3 + c]; if (v !== 0) data[o + i * 4 + c] = half(v); at[i * 3 + c] = v + head.position[i * 3 + c]; }
    facets(base, at, now);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const v = now[id[i] * 3 + c] - rest[id[i] * 3 + c]; if (Math.abs(v) > 0.004) data[o + (n + i) * 4 + c] = half(v); }
  });
  const t = new THREE.DataTexture(data, MOVES_WIDTH, rows, THREE.RGBAFormat, THREE.HalfFloatType);
  t.name = 'face-moves'; t.needsUpdate = true;
  return t;
}

/** Moves hair, lashes and teeth with the skin they belong to. */
export function follow(p: Part, h: Head): Float32Array {
  const o = new Float32Array(p.position), k = p.link!;
  for (let i = 0; i < p.count; i++) { const q = k[i] * 3; o[i * 3] += h.move[q]; o[i * 3 + 1] += h.move[q + 1]; o[i * 3 + 2] += h.move[q + 2]; }
  return o;
}
/** One of the two eyeballs, from the unit eye. */
export function placeEye(p: Part, at: THREE.Vector4): Float32Array {
  const o = new Float32Array(p.count * 3), c = [at.x, at.y, at.z];
  for (let i = 0; i < o.length; i++) o[i] = p.position[i] * at.w + c[i % 3];
  return o;
}
