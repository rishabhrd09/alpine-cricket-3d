// Movement taken from recordings of real people: how a body walks, runs, throws, stoops, catches, falls and gets up.
//
// The recordings come from the Carnegie Mellon Graphics Lab Motion Capture Database (mocap.cs.cmu.edu), which is free for
// any use; the database was created with funding from NSF EIA-0196217. Each was put on this game's skeleton and written
// down in the terms of a BodyPose, seen from a heading: x ahead, y to the left, z up, angles in radians, for a person of
// ordinary size. Walks and runs are one cycle each, from the left foot landing, with both sides made alike.
import { TAU, clamp, clamp01, lerp, smooth } from '../core/math.ts';
import { CLIP_DATA, GAIT_DATA } from './recorded-data.ts';
import type { Vec3 } from '../core/math.ts';
import { B, LEG as WHOLE_LEG, OFFSET, aimKnee, carryArm, rollOver, setFoot } from './skeleton.ts';
import type { BodyPose } from './skeleton.ts';

export interface Limb { x: number; y: number; z: number; /** foot: heading, pitch. Arm: unused */ hd: number; pitch: number; /** where the knee or elbow points */ kx: number; ky: number; kz: number }
/** One moment of a recording. */
export interface Moment {
  /** pelvis from the root, metres */ px: number; py: number; pz: number;
  hipYaw: number; hipLean: number; hipBend: number; chestYaw: number; chestLean: number; chestBend: number;
  /** the head against the heading */ headYaw: number; headPitch: number; headBend: number;
  /** ground points of the feet from the root, left and right */ feet: [Limb, Limb];
  /** fists from the shoulders in arm's lengths, seen from the chest */ arms: [Limb, Limb];
}
const limb = (): Limb => ({ x: 0, y: 0, z: 0, hd: 0, pitch: 0, kx: 1, ky: 0, kz: 0 });
export const makeMoment = (): Moment => ({ px: 0, py: 0, pz: 0.96, hipYaw: 0, hipLean: 0, hipBend: 0, chestYaw: 0, chestLean: 0, chestBend: 0, headYaw: 0, headPitch: 0, headBend: 0, feet: [limb(), limb()], arms: [limb(), limb()] });

/** Numbers packed as 16 bits each: channel after channel, every one with its own offset and step. */
function unpack(data: string, channels: number): Float32Array[] {
  const raw = atob(data), n = raw.length, bytes = new Uint8Array(n);
  for (let i = 0; i < n; i++) bytes[i] = raw.charCodeAt(i);
  const view = new DataView(bytes.buffer), count = (n / channels - 8) / 2, out: Float32Array[] = [];
  for (let c = 0, at = 0; c < channels; c++) {
    const lo = view.getFloat32(at, true), step = view.getFloat32(at + 4, true), a = new Float32Array(count);
    at += 8;
    for (let i = 0; i < count; i++, at += 2) a[i] = lo + step * view.getUint16(at, true);
    out.push(a);
  }
  return out;
}
const TRUNK = 12, LEG = 8, ARM = 6;
const HIP_DROP = -OFFSET[B.THIGH_L * 3 + 1], HIP_OUT = Math.abs(OFFSET[B.THIGH_L * 3]);
/**
 * Which way a knee points, put right as a recording is opened. A knee is a hinge: it looks where its toes do, give or take
 * thirty degrees. Markers cannot tell that of a leg that is all but straight, and there the recorded direction spins right
 * round within a few pictures. (Someone curled up on the ground is another matter.)
 */
function kneesOverToes(c: Float32Array[], at: number, side: 1 | -1): void {
  const e: Vec3 = [0, 0, 0], K: Vec3 = [0, 0, 0], T: Vec3 = [0, 0, 0], U: Vec3 = [0, 0, 0];
  const square = (v: Vec3, x: number, y: number, z: number): void => { const d = x * e[0] + y * e[1] + z * e[2]; v[0] = x - d * e[0]; v[1] = y - d * e[1]; v[2] = z - d * e[2]; const l = Math.hypot(v[0], v[1], v[2]) || 1; v[0] /= l; v[1] /= l; v[2] /= l; };
  for (let i = 0; i < c[0].length; i++) {
    const f = (n: number): number => c[at + n][i], hd = f(3), { ahead, up } = rollOver(f(4));
    e[0] = f(0) + Math.cos(hd) * ahead - c[0][i] + Math.sin(c[3][i]) * side * HIP_OUT; e[1] = f(1) + Math.sin(hd) * ahead - c[1][i] - Math.cos(c[3][i]) * side * HIP_OUT; e[2] = f(2) + up - c[2][i] + HIP_DROP + side * Math.sin(c[5][i]) * HIP_OUT;
    const D = Math.hypot(e[0], e[1], e[2]), long = D / WHOLE_LEG, w = smooth(0.45, 0.65, long);
    if (w <= 0) continue;
    for (let n = 0; n < 3; n++) e[n] /= D;
    square(K, f(5), f(6), f(7)); { const half = (hd - TAU * Math.round(hd / TAU)) / 2; square(T, Math.cos(half), Math.sin(half), 0); }
    U[0] = e[1] * T[2] - e[2] * T[1]; U[1] = e[2] * T[0] - e[0] * T[2]; U[2] = e[0] * T[1] - e[1] * T[0];
    const off = Math.atan2(K[0] * U[0] + K[1] * U[1] + K[2] * U[2], K[0] * T[0] + K[1] * T[1] + K[2] * T[2]), a = 0.6 * Math.tanh(Math.sin(off) / 0.6) * (1 - smooth(0.95, 0.985, long));
    for (let n = 0; n < 3; n++) c[at + 5 + n][i] = lerp(K[n], T[n] * Math.cos(a) + U[n] * Math.sin(a), w);
  }
}

// ---- walking and running -------------------------------------------------------------------------------------------

interface Gait { v: number; /** metres in one cycle */ stride: number; /** share of it a foot is down */ duty: number; c: Float32Array[] }
const gaits = new Map<string, Gait>();
function gait(name: keyof typeof GAIT_DATA): Gait {
  let g = gaits.get(name);
  if (!g) { const d = GAIT_DATA[name]; gaits.set(name, (g = { v: d.v, stride: d.v * d.t, duty: d.d, c: unpack(d.data, TRUNK + LEG + ARM) })); kneesOverToes(g.c, TRUNK, 1); }
  return g;
}
/** From a stroll to a sprint, in two people's ways of doing it. */
const LADDER: readonly { v: number; of: readonly [keyof typeof GAIT_DATA, keyof typeof GAIT_DATA] }[] = [
  { v: 1.2, of: ['walkA', 'walkB'] }, { v: 1.95, of: ['strideA', 'strideB'] }, { v: 2.75, of: ['jogA', 'jogB'] }, { v: 4.2, of: ['runA', 'runB'] }, { v: 6.6, of: ['fastA', 'fastA'] },
];
/** Cycles (two steps) a second at a speed, for someone 1.79 m tall. */
const PACE: readonly (readonly [number, number])[] = [[0, 0.62], [0.6, 0.72], [1.2, 0.89], [1.95, 1.09], [2.75, 1.26], [3.6, 1.38], [4.3, 1.5], [5.5, 1.83], [6.5, 2.08], [7.6, 2.36]];
export function cadenceOf(v: number): number {
  let i = 1;
  while (i < PACE.length - 1 && PACE[i][0] < v) i++;
  const [a, b] = [PACE[i - 1], PACE[i]];
  return lerp(a[1], b[1], clamp((v - a[0]) / (b[0] - a[0]), 0, 1.3));
}
/** Share of the cycle a foot is on the ground. */
export const contactOf = (v: number): number => lerp(lerp(0.64, 0.58, smooth(0.8, 2, v)), lerp(0.335, 0.275, smooth(2.8, 6.8, v)), smooth(2.05, 2.65, v));
/** below this the feet are never both off the ground: a walk */ export const WALKS = 2.35;

/** Smooth curve through the samples of a cycle. */
function cyclic(a: Float32Array, u: number): number {
  const n = a.length, x = (u - Math.floor(u)) * n, i = Math.floor(x) % n, k = x - Math.floor(x), p = a[(i + n - 1) % n], q = a[i], r = a[(i + 1) % n], s = a[(i + 2) % n];
  return q + 0.5 * k * (r - p + k * (2 * p - 5 * q + 4 * r - s + k * (3 * (q - r) + s - p)));
}
/** The moment of a recorded step for a moment of one whose foot is down for `duty` of the cycle instead of `own`. */
function warp(u: number, duty: number, own: number): number {
  u -= Math.floor(u);
  const s = own / duty;
  if (u < duty) return u * s;
  const L = 1 - duty, k = (u - duty) / L, k2 = k * k, k3 = k2 * k;
  return own + (3 * k2 - 2 * k3) * (1 - own) + (k3 - 2 * k2 + k + k3 - k2) * L * s;
}
/**
 * Adds a share of one gait at a phase. Over a longer stride a runner does not stretch his legs further, he flies longer:
 * the feet are down for `duty` of the cycle, and only what that leaves over is made up by a longer or shorter `reach`.
 */
function addGait(o: Moment, g: Gait, u: number, w: number, reach: number, duty: number): void {
  const { c } = g, half = u + 0.5;
  o.px += w * cyclic(c[0], u); o.py += w * cyclic(c[1], u); o.pz += w * cyclic(c[2], u);
  o.hipYaw += w * cyclic(c[3], u); o.hipLean += w * cyclic(c[4], u); o.hipBend += w * cyclic(c[5], u);
  o.chestYaw += w * cyclic(c[6], u); o.chestLean += w * cyclic(c[7], u); o.chestBend += w * cyclic(c[8], u);
  o.headYaw += w * cyclic(c[9], u); o.headPitch += w * cyclic(c[10], u); o.headBend += w * cyclic(c[11], u);
  for (let s = 0; s < 2; s++) {
    const F = o.feet[s], A = o.arms[s], p = s ? half : u, t = warp(p, duty, g.duty), m = s ? -w : w;
    F.x += w * cyclic(c[12], t) * reach; F.y += m * cyclic(c[13], t); F.z += w * cyclic(c[14], t); F.hd += m * cyclic(c[15], t); F.pitch += w * cyclic(c[16], t); F.kx += w * cyclic(c[17], t); F.ky += m * cyclic(c[18], t); F.kz += w * cyclic(c[19], t);
    A.x += w * cyclic(c[20], p); A.y += m * cyclic(c[21], p); A.z += w * cyclic(c[22], p); A.kx += w * cyclic(c[23], p); A.ky += m * cyclic(c[24], p); A.kz += w * cyclic(c[25], p);
  }
}
function clear(o: Moment): void {
  o.px = o.py = o.pz = o.hipYaw = o.hipLean = o.hipBend = o.chestYaw = o.chestLean = o.chestBend = o.headYaw = o.headPitch = o.headBend = 0;
  for (const l of [o.feet[0], o.feet[1], o.arms[0], o.arms[1]]) l.x = l.y = l.z = l.hd = l.pitch = l.kx = l.ky = l.kz = 0;
}
/**
 * Someone walking or running at `v` m/s: 0 is the moment the left foot lands, 0.5 the right. `who` 0..1 is whose way of
 * running it is. The feet move back under him exactly as fast as he goes forward while they are on the ground, for steps
 * taken `cadence` times a second. `like` is the speed he moves as if he had: someone setting off runs, however slow he still is.
 */
export function gaitAt(o: Moment, v: number, phase: number, who = 0, cadence = cadenceOf(v), like = v): Moment {
  clear(o);
  let i = 0;
  while (i < LADDER.length - 2 && LADDER[i + 1].v < like) i++;
  const a = LADDER[i], b = LADDER[i + 1], k = clamp01((like - a.v) / (b.v - a.v)), stride = v / cadence, duty = contactOf(v);
  for (const [l, w] of [[a, 1 - k], [b, k]] as const) for (let s = 0; s < 2; s++) {
    const q = w * (s ? who : 1 - who);
    if (q > 0.001) { const g = gait(l.of[s]); addGait(o, g, phase, q, (stride * duty) / (g.stride * g.duty), duty); }
  }
  // markers cannot tell which way the elbow of a nearly straight arm points: back and a little out, so that the palms face the thighs
  for (let s = 0; s < 2; s++) { const A = o.arms[s], side = s ? -1 : 1, w = smooth(0.72, 0.95, Math.hypot(A.x, A.y, A.z)); if (A.ky * side < 0.42) A.ky = lerp(A.ky, 0.42 * side, w); }
  return o;
}

/** Where the left foot comes down from the body, ahead and to the left; the right one does the same on its side. */
export function landingAt(out: [number, number], v: number, who = 0, cadence = cadenceOf(v), like = v): [number, number] {
  let i = 0;
  while (i < LADDER.length - 2 && LADDER[i + 1].v < like) i++;
  const a = LADDER[i], b = LADDER[i + 1], k = clamp01((like - a.v) / (b.v - a.v)), stride = v / cadence, duty = contactOf(v);
  out[0] = out[1] = 0;
  for (let l = 0; l < 2; l++) for (let s = 0; s < 2; s++) {
    const w = (l ? k : 1 - k) * (s ? who : 1 - who);
    if (w > 0.001) { const g = gait((l ? b : a).of[s]); out[0] += (w * g.c[12][0] * stride * duty) / (g.stride * g.duty); out[1] += w * g.c[13][0]; }
  }
  return out;
}

// ---- single movements ----------------------------------------------------------------------------------------------

export type ClipName = keyof typeof CLIP_DATA;
interface Clip { fps: number; length: number; c: Float32Array[] }
const clips = new Map<ClipName, Clip>();
function clip(name: ClipName): Clip {
  let g = clips.get(name);
  if (!g) { const d = CLIP_DATA[name], c = unpack(d.data, TRUNK + 2 * LEG + 2 * ARM); kneesOverToes(c, TRUNK, 1); kneesOverToes(c, TRUNK + LEG, -1); clips.set(name, (g = { fps: d.fps, length: (c[0].length - 1) / d.fps, c })); }
  return g;
}
export const clipLength = (name: ClipName): number => clip(name).length;
function open(a: Float32Array, x: number): number {
  const n = a.length, u = clamp(x, 0, n - 1), i = Math.min(n - 2, Math.floor(u)), k = u - i, q = a[i], r = a[i + 1], p = i > 0 ? a[i - 1] : 2 * q - r, s = i + 2 < n ? a[i + 2] : 2 * r - q;
  return q + 0.5 * k * (r - p + k * (2 * p - 5 * q + 4 * r - s + k * (3 * (q - r) + s - p)));
}
/** A recorded movement `t` seconds in; `mirror` does it with the other hand. Its root stays where the clip began, so px, py and the feet carry the way he goes. */
export function clipAt(o: Moment, name: ClipName, t: number, mirror = false): Moment {
  const { fps, c } = clip(name), x = t * fps, m = mirror ? -1 : 1, f = (i: number): number => open(c[i], x);
  o.px = f(0); o.py = m * f(1); o.pz = f(2); o.hipYaw = m * f(3); o.hipLean = f(4); o.hipBend = m * f(5); o.chestYaw = m * f(6); o.chestLean = f(7); o.chestBend = m * f(8); o.headYaw = m * f(9); o.headPitch = f(10); o.headBend = m * f(11);
  for (let s = 0; s < 2; s++) {
    const F = o.feet[mirror ? 1 - s : s], A = o.arms[mirror ? 1 - s : s], i = TRUNK + s * LEG, j = TRUNK + 2 * LEG + s * ARM;
    F.x = f(i); F.y = m * f(i + 1); F.z = f(i + 2); F.hd = m * f(i + 3); F.pitch = f(i + 4); F.kx = f(i + 5); F.ky = m * f(i + 6); F.kz = f(i + 7);
    A.x = f(j); A.y = m * f(j + 1); A.z = f(j + 2); A.hd = A.pitch = 0; A.kx = f(j + 3); A.ky = m * f(j + 4); A.kz = f(j + 5);
  }
  return o;
}

const TURN = (a: number): number => a - TAU * Math.round(a / TAU);
/** o goes `k` of the way to b. */
export function mixMoment(o: Moment, b: Moment, k: number): Moment {
  if (k <= 0) return o;
  o.px += (b.px - o.px) * k; o.py += (b.py - o.py) * k; o.pz += (b.pz - o.pz) * k; o.hipYaw += TURN(b.hipYaw - o.hipYaw) * k; o.hipLean += (b.hipLean - o.hipLean) * k; o.hipBend += (b.hipBend - o.hipBend) * k;
  o.chestYaw += (b.chestYaw - o.chestYaw) * k; o.chestLean += (b.chestLean - o.chestLean) * k; o.chestBend += (b.chestBend - o.chestBend) * k; o.headYaw += TURN(b.headYaw - o.headYaw) * k; o.headPitch += (b.headPitch - o.headPitch) * k; o.headBend += (b.headBend - o.headBend) * k;
  for (let s = 0; s < 2; s++) for (const [p, q] of [[o.feet[s], b.feet[s]], [o.arms[s], b.arms[s]]] as const) {
    p.x += (q.x - p.x) * k; p.y += (q.y - p.y) * k; p.z += (q.z - p.z) * k; p.hd += TURN(q.hd - p.hd) * k; p.pitch += (q.pitch - p.pitch) * k; p.kx += (q.kx - p.kx) * k; p.ky += (q.ky - p.ky) * k; p.kz += (q.kz - p.kz) * k;
  }
  return o;
}
/** An arm of a pose from a moment. */
export function wearArm(P: BodyPose, o: Moment, s: 0 | 1, grip = 0.25): void {
  const A = o.arms[s];
  carryArm(P.arms[s], A.x, A.y, A.z, clamp(Math.hypot(A.x, A.y, A.z), 0.2, 0.998), A.kx, A.ky, A.kz, grip);
}
/** The whole pose from a moment, its root at (x, y) and heading `hd`, for someone `scale` tall. Feet no higher than `flat` stand on the ground. */
export function wear(P: BodyPose, o: Moment, x: number, y: number, hd: number, scale: number, grip = 0.25, flat = 0.012): BodyPose {
  const c = Math.cos(hd), s = Math.sin(hd), k = scale;
  P.yaw = hd; P.px = x + (o.px * c - o.py * s) * k; P.py = y + (o.px * s + o.py * c) * k; P.pz = o.pz * k;
  P.hipYaw = o.hipYaw; P.hipLean = o.hipLean; P.hipBend = o.hipBend; P.chestYaw = o.chestYaw; P.chestLean = o.chestLean; P.chestBend = o.chestBend;
  for (const i of [0, 1] as const) {
    const F = o.feet[i];
    setFoot(P.feet[i], x + (F.x * c - F.y * s) * k, y + (F.x * s + F.y * c) * k, hd + F.hd, Math.max(0, F.z) * k, F.pitch, F.z <= flat);
    aimKnee(P.feet[i], F.kx * c - F.ky * s, F.kx * s + F.ky * c, F.kz);
    wearArm(P, o, i, grip);
  }
  return P;
}
