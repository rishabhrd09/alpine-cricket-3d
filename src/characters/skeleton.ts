// The human skeleton: thirty bones, a compact description of a pose, and the solver that turns one into bone rotations.
//
// Poses are written in the pitch frame (x towards the bowler, y across, z up) in terms an animator would use: where the
// feet are, how the hips and shoulders are turned, what each hand is holding. The solver works in the figure's own frame
// (y up, facing -z, its right side +x), keeps planted feet on the ground, bends knees and elbows by two-bone IK, and
// leaves the result both as local rotations for the skinned mesh and as joint positions for the physics, so the pad the
// ball hits is the pad you see. No three.js here: whole matches run in Node.
import { clamp, lerp, smooth, wrapAngle } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';

export const B = {
  HIPS: 0, SPINE: 1, SPINE1: 2, SPINE2: 3, NECK: 4, HEAD: 5, CLAV_L: 6, UARM_L: 7, FARM_L: 8, HAND_L: 9, CLAV_R: 10, UARM_R: 11, FARM_R: 12, HAND_R: 13,
  THIGH_L: 14, SHIN_L: 15, FOOT_L: 16, THIGH_R: 17, SHIN_R: 18, FOOT_R: 19, EYE_L: 20, EYE_R: 21, LID_L: 22, LID_R: 23,
  GRIP_L: 24, MID_L: 25, THUMB_L: 26, GRIP_R: 27, MID_R: 28, THUMB_R: 29,
} as const;
export const BONE_COUNT = 30;
export const BONE_NAMES = ['hips', 'spine', 'spine1', 'spine2', 'neck', 'head', 'clavL', 'uarmL', 'farmL', 'handL', 'clavR', 'uarmR', 'farmR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR', 'eyeL', 'eyeR', 'lidL', 'lidR', 'gripL', 'midL', 'thumbL', 'gripR', 'midR', 'thumbR'] as const;
export const PARENT = Int8Array.from([-1, 0, 1, 2, 3, 4, 3, 6, 7, 8, 3, 10, 11, 12, 0, 14, 15, 0, 17, 18, 5, 5, 5, 5, 9, 24, 9, 13, 27, 13]);
/** Joint positions at rest: standing, arms hanging, y up, facing -z. MakeHuman default rig (CC0). */
export const REST = Float32Array.from([
  0, 0.98001, 0, 0, 1.0613, 0.02149, 0, 1.1908, 0.01927, 0, 1.33013, 0.04345, 0, 1.53265, -0.01749, 0, 1.62677, -0.05099,
  -0.02301, 1.45994, -0.03065, -0.20673, 1.43653, -0.02643, -0.20673, 1.18284, -0.02643, -0.20673, 0.92215, -0.02643,
  0.02301, 1.45994, -0.03065, 0.20673, 1.43653, -0.02643, 0.20673, 1.18284, -0.02643, 0.20673, 0.92215, -0.02643,
  -0.10892, 0.97001, 0, -0.10892, 0.53485, 0, -0.10892, 0.09803, 0, 0.10892, 0.97001, 0, 0.10892, 0.53485, 0, 0.10892, 0.09803, 0,
  -0.02912, 1.66726, -0.13502, 0.02912, 1.66726, -0.13502, -0.02912, 1.66726, -0.13502, 0.02912, 1.66726, -0.13502,
  -0.20329, 0.81569, -0.02819, -0.18431, 0.79265, -0.02687, -0.20363, 0.88371, -0.05695, 0.20329, 0.81569, -0.02819, 0.18431, 0.79265, -0.02687, 0.20363, 0.88371, -0.05695,
]);
/** Each joint relative to its parent. */
export const OFFSET = Float32Array.from(REST, (v, i) => (PARENT[(i / 3) | 0] < 0 ? v : v - REST[PARENT[(i / 3) | 0] * 3 + (i % 3)]));

export const THIGH = 0.43516, SHIN = 0.43682, UARM = 0.2537, FARM = 0.26069;
/** wrist to the middle of the closed fist, and how far that is in front of the palm's bones */
export const PALM = 0.066, FIST = 0.022;
export const HIP_H = 0.98, ANKLE_H = 0.098, LEG = THIGH + SHIN, ARM = UARM + FARM + PALM;
/** from the ankle to the ball of the foot and to the heel, along the foot */
const BALL_OF_FOOT = 0.125, HEEL = 0.055;

// ---------------------------------------------------------------------------------------------------------------------
// Poses

export interface FootPose {
  /** ground point under the ankle when the foot is flat */ x: number; y: number;
  /** height of the sole above the ground */ z: number;
  /** heading, rad, pitch frame */ hd: number;
  /** + heel up on the ball of the foot, - toes up on the heel */ pitch: number;
  planted: boolean;
  /** which way the knee bends: 0 over the toes, -1 down to the ground (kneeling), +1 up (feet off the ground) */ knee: number;
}

export interface ArmPose {
  /** 0 hangs at the side; 1 the fist goes to a point; 2 the arm points along a direction, `len` of its reach */ mode: 0 | 1 | 2;
  x: number; y: number; z: number; len: number;
  /** where the elbow points */ px: number; py: number; pz: number;
  /** orientation of the hand: directions of the fingers and of the palm; unset, it follows the forearm */ held: boolean;
  fx: number; fy: number; fz: number; nx: number; ny: number; nz: number;
  /** -0.25 spread, 0 relaxed, 1 fist */ grip: number;
}

export interface BodyPose {
  /** heading of the body, rad; every angle below is relative to it */ yaw: number;
  /** pelvis */ px: number; py: number; pz: number;
  /** hips and shoulders: + turned left, + leaning forward, + bent to the right */
  hipYaw: number; hipLean: number; hipBend: number; chestYaw: number; chestLean: number; chestBend: number;
  /** used when there is nothing to look at */ headYaw: number; headPitch: number;
  /** a point the eyes follow */ look: boolean; lx: number; ly: number; lz: number;
  /** left, right */ feet: [FootPose, FootPose]; arms: [ArmPose, ArmPose];
  /** how far the body may lean to get both hands to their targets, metres */ stretch: number;
  /** 0 open eyes to 1 closed */ blink: number;
}

const foot = (): FootPose => ({ x: 0, y: 0, z: 0, hd: 0, pitch: 0, planted: true, knee: 0 });
const arm = (): ArmPose => ({ mode: 0, x: 0, y: 0, z: 0, len: 1, px: 0, py: 0, pz: -1, held: false, fx: 0, fy: 0, fz: -1, nx: 1, ny: 0, nz: 0, grip: 0.15 });
export function makeBodyPose(): BodyPose {
  return {
    yaw: 0, px: 0, py: 0, pz: 0.96, hipYaw: 0, hipLean: 0, hipBend: 0, chestYaw: 0, chestLean: 0, chestBend: 0, headYaw: 0, headPitch: 0,
    look: false, lx: 0, ly: 0, lz: 0, feet: [foot(), foot()], arms: [arm(), arm()], stretch: 0, blink: 0,
  };
}

export function aimArm(a: ArmPose, x: number, y: number, z: number, len: number, px: number, py: number, pz: number, grip = 0.3): ArmPose {
  const l = Math.hypot(x, y, z) || 1;
  a.mode = 2; a.x = x / l; a.y = y / l; a.z = z / l; a.len = len; a.px = px; a.py = py; a.pz = pz; a.held = false; a.grip = grip;
  return a;
}
export function reachArm(a: ArmPose, x: number, y: number, z: number, px: number, py: number, pz: number, grip = 0.3): ArmPose {
  a.mode = 1; a.x = x; a.y = y; a.z = z; a.px = px; a.py = py; a.pz = pz; a.held = false; a.grip = grip;
  return a;
}
export function orientHand(a: ArmPose, fx: number, fy: number, fz: number, nx: number, ny: number, nz: number): ArmPose {
  a.held = true; a.fx = fx; a.fy = fy; a.fz = fz; a.nx = nx; a.ny = ny; a.nz = nz;
  return a;
}
export function setFoot(f: FootPose, x: number, y: number, hd: number, z = 0, pitch = 0, planted = true, knee = 0): FootPose {
  f.x = x; f.y = y; f.hd = hd; f.z = z; f.pitch = pitch; f.planted = planted; f.knee = knee;
  return f;
}

// ---------------------------------------------------------------------------------------------------------------------
// The solved rig

export interface Rig {
  /** ground position and heading of the figure's root, pitch frame */ x: number; y: number; yaw: number;
  /** overall size: 1 is 1.79 m tall */ scale: number;
  /** local rotations, 4 per bone */ lq: Float32Array;
  /** rotations and joint positions in the figure's frame, before scaling */ wq: Float32Array; wp: Float32Array;
}
export function makeRig(scale = 1): Rig {
  const r: Rig = { x: 0, y: 0, yaw: 0, scale, lq: new Float32Array(BONE_COUNT * 4), wq: new Float32Array(BONE_COUNT * 4), wp: Float32Array.from(REST) };
  for (let i = 0; i < BONE_COUNT; i++) { r.lq[i * 4 + 3] = 1; r.wq[i * 4 + 3] = 1; }
  return r;
}

type Q = Float32Array;
const T = new Float32Array(4), T2 = new Float32Array(4);

/** out[o] = a[i] * b[j] */
function mul(a: Q, i: number, b: Q, j: number, out: Q, o: number): void {
  const ax = a[i], ay = a[i + 1], az = a[i + 2], aw = a[i + 3], bx = b[j], by = b[j + 1], bz = b[j + 2], bw = b[j + 3];
  out[o] = aw * bx + ax * bw + ay * bz - az * by;
  out[o + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[o + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
}
/** out[o] = conj(a[i]) * b[j] */
function mulInv(a: Q, i: number, b: Q, j: number, out: Q, o: number): void {
  const ax = -a[i], ay = -a[i + 1], az = -a[i + 2], aw = a[i + 3], bx = b[j], by = b[j + 1], bz = b[j + 2], bw = b[j + 3];
  out[o] = aw * bx + ax * bw + ay * bz - az * by;
  out[o + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[o + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
}
/** Yaw about y, then pitch about x, then roll about z. */
function euler(q: Q, o: number, x: number, y: number, z: number): void {
  const c1 = Math.cos(x / 2), s1 = Math.sin(x / 2), c2 = Math.cos(y / 2), s2 = Math.sin(y / 2), c3 = Math.cos(z / 2), s3 = Math.sin(z / 2);
  q[o] = s1 * c2 * c3 + c1 * s2 * s3; q[o + 1] = c1 * s2 * c3 - s1 * c2 * s3; q[o + 2] = c1 * c2 * s3 - s1 * s2 * c3; q[o + 3] = c1 * c2 * c3 + s1 * s2 * s3;
}
function axisAngle(q: Q, o: number, x: number, y: number, z: number, a: number): void {
  const s = Math.sin(a / 2);
  q[o] = x * s; q[o + 1] = y * s; q[o + 2] = z * s; q[o + 3] = Math.cos(a / 2);
}
/** Rotation whose columns are the given orthonormal axes. */
function fromBasis(q: Q, o: number, X: Vec3, Y: Vec3, Z: Vec3): void {
  const tr = X[0] + Y[1] + Z[2];
  let x: number, y: number, z: number, w: number;
  if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); w = 0.25 / s; x = (Y[2] - Z[1]) * s; y = (Z[0] - X[2]) * s; z = (X[1] - Y[0]) * s; }
  else if (X[0] > Y[1] && X[0] > Z[2]) { const s = 2 * Math.sqrt(1 + X[0] - Y[1] - Z[2]); w = (Y[2] - Z[1]) / s; x = 0.25 * s; y = (Y[0] + X[1]) / s; z = (Z[0] + X[2]) / s; }
  else if (Y[1] > Z[2]) { const s = 2 * Math.sqrt(1 + Y[1] - X[0] - Z[2]); w = (Z[0] - X[2]) / s; x = (Y[0] + X[1]) / s; y = 0.25 * s; z = (Z[1] + Y[2]) / s; }
  else { const s = 2 * Math.sqrt(1 + Z[2] - X[0] - Y[1]); w = (X[1] - Y[0]) / s; x = (Z[0] + X[2]) / s; y = (Z[1] + Y[2]) / s; z = 0.25 * s; }
  q[o] = x; q[o + 1] = y; q[o + 2] = z; q[o + 3] = w;
}
function rotate(q: Q, i: number, x: number, y: number, z: number, out: Vec3): Vec3 {
  const qx = q[i], qy = q[i + 1], qz = q[i + 2], qw = q[i + 3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + qy * tz - qz * ty; out[1] = y + qw * ty + qz * tx - qx * tz; out[2] = z + qw * tz + qx * ty - qy * tx;
  return out;
}
const len = (v: Vec3): number => Math.hypot(v[0], v[1], v[2]);
function unit(v: Vec3): Vec3 { const l = len(v) || 1; v[0] /= l; v[1] /= l; v[2] /= l; return v; }
function cross(a: Vec3, b: Vec3, out: Vec3): Vec3 {
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  out[0] = x; out[1] = y; out[2] = z;
  return out;
}
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Removes the part of a along the unit vector n. */
function reject(a: Vec3, n: Vec3): Vec3 { const d = dot(a, n); a[0] -= n[0] * d; a[1] -= n[1] * d; a[2] -= n[2] * d; return a; }

const v1: Vec3 = [0, 0, 0], v2: Vec3 = [0, 0, 0], v3: Vec3 = [0, 0, 0], v4: Vec3 = [0, 0, 0], v5: Vec3 = [0, 0, 0], X: Vec3 = [0, 0, 0], Y: Vec3 = [0, 0, 0], Z: Vec3 = [0, 0, 0];

// Knuckle hinges from the index finger to the little finger.
const KNUCKLE: readonly [Vec3, Vec3] = [[0.0217, 0.1517, 0.9882], [0.0217, -0.1517, -0.9882]];

/** Pitch-frame point to the figure's frame. */
function toRig(r: Rig, x: number, y: number, z: number, out: Vec3): Vec3 {
  const dx = x - r.x, dy = y - r.y, c = Math.cos(r.yaw), s = Math.sin(r.yaw);
  out[0] = (dx * s - dy * c) / r.scale; out[1] = z / r.scale; out[2] = -(dx * c + dy * s) / r.scale;
  return out;
}
function dirToRig(r: Rig, x: number, y: number, z: number, out: Vec3): Vec3 {
  const c = Math.cos(r.yaw), s = Math.sin(r.yaw);
  out[0] = x * s - y * c; out[1] = z; out[2] = -(x * c + y * s);
  return out;
}
function toPitch(r: Rig, x: number, y: number, z: number, out: Vec3): Vec3 {
  const c = Math.cos(r.yaw), s = Math.sin(r.yaw), f = -z * r.scale, l = -x * r.scale;
  out[0] = r.x + f * c - l * s; out[1] = r.y + f * s + l * c; out[2] = y * r.scale;
  return out;
}

/** Position of a joint, or of a point fixed to a bone (offset in the bone's own axes), in the pitch frame. */
export function jointAt(r: Rig, bone: number, out: Vec3, ox = 0, oy = 0, oz = 0): Vec3 {
  rotate(r.wq, bone * 4, ox, oy, oz, v5);
  return toPitch(r, v5[0] + r.wp[bone * 3], v5[1] + r.wp[bone * 3 + 1], v5[2] + r.wp[bone * 3 + 2], out);
}
/** A bone-local direction in the pitch frame. */
export function boneDir(r: Rig, bone: number, x: number, y: number, z: number, out: Vec3): Vec3 {
  rotate(r.wq, bone * 4, x, y, z, v5);
  const c = Math.cos(r.yaw), s = Math.sin(r.yaw), f = -v5[2], l = -v5[0];
  out[0] = f * c - l * s; out[1] = f * s + l * c; out[2] = v5[1];
  return out;
}
/** Middle of the closed fist. */
export function fistAt(r: Rig, side: 0 | 1, out: Vec3, further = 0): Vec3 { return jointAt(r, side ? B.HAND_R : B.HAND_L, out, side ? -FIST : FIST, -PALM - further, -0.006); }
export function eyesAt(r: Rig, out: Vec3): Vec3 { return jointAt(r, B.HEAD, out, 0, 0.0405, -0.098); }

/** Carries a bone's rotation and position down from its parent. */
function fk(r: Rig, i: number): void {
  const p = PARENT[i];
  mul(r.wq, p * 4, r.lq, i * 4, r.wq, i * 4);
  rotate(r.wq, p * 4, OFFSET[i * 3], OFFSET[i * 3 + 1], OFFSET[i * 3 + 2], v5);
  r.wp[i * 3] = v5[0] + r.wp[p * 3]; r.wp[i * 3 + 1] = v5[1] + r.wp[p * 3 + 1]; r.wp[i * 3 + 2] = v5[2] + r.wp[p * 3 + 2];
}

const hip: Vec3 = [0, 0, 0], ankle: Vec3 = [0, 0, 0];

/** Where the ankle has to be for a foot placed as asked, rolled over its ball or its heel. */
function anklePoint(r: Rig, f: FootPose, out: Vec3): Vec3 {
  const s = r.scale, piv = f.pitch > 0 ? BALL_OF_FOOT : -HEEL, c = Math.cos(f.pitch), sn = Math.sin(f.pitch), h = ANKLE_H - 0.012;
  // the ankle is `piv` behind the pivot and h above it; rolling lifts it
  const back = piv * c - h * sn, up = piv * sn + h * c, ahead = (piv - back) * s;
  return toRig(r, f.x + Math.cos(f.hd) * ahead, f.y + Math.sin(f.hd) * ahead, f.z + (up + 0.012) * s, out);
}

function trunk(r: Rig, P: BodyPose): void {
  const { lq, wq, wp } = r;
  euler(lq, 0, -P.hipLean, P.hipYaw, -P.hipBend);
  for (let k = 0; k < 4; k++) wq[k] = lq[k];
  wp[0] = hip[0]; wp[1] = hip[1]; wp[2] = hip[2];
  // most of the twist is in the upper back, most of the bend in the lower
  euler(lq, B.SPINE * 4, -P.chestLean * 0.36, P.chestYaw * 0.22, -P.chestBend * 0.36); fk(r, B.SPINE);
  euler(lq, B.SPINE1 * 4, -P.chestLean * 0.34, P.chestYaw * 0.33, -P.chestBend * 0.34); fk(r, B.SPINE1);
  euler(lq, B.SPINE2 * 4, -P.chestLean * 0.3, P.chestYaw * 0.45, -P.chestBend * 0.3); fk(r, B.SPINE2);
  for (const c of [B.CLAV_L, B.CLAV_R]) { lq[c * 4] = lq[c * 4 + 1] = lq[c * 4 + 2] = 0; lq[c * 4 + 3] = 1; fk(r, c); fk(r, c + 1); }
}

function leg(r: Rig, s: 0 | 1, F: FootPose): void {
  const { lq, wq, wp } = r, th = s ? B.THIGH_R : B.THIGH_L, sh = th + 1, ft = th + 2;
  fk(r, th);
  const hx = wp[th * 3], hy = wp[th * 3 + 1], hz = wp[th * 3 + 2];
  anklePoint(r, F, ankle);
  v2[0] = ankle[0] - hx; v2[1] = ankle[1] - hy; v2[2] = ankle[2] - hz;
  const raw = len(v2), D = clamp(raw, 0.15, LEG * 0.9994);
  unit(v2);
  // the knee goes over the toes, and a little out
  const rel = F.hd - r.yaw, out = s ? 0.1 : -0.1;
  const flat = 1 - 0.72 * Math.abs(F.knee);
  v3[0] = (-Math.sin(rel) + out * Math.cos(rel)) * flat; v3[1] = 0.05 + F.knee; v3[2] = (-Math.cos(rel) - out * Math.sin(rel)) * flat;
  reject(v3, v2);
  if (len(v3) < 1e-4) { v3[0] = 0; v3[1] = 0; v3[2] = -1; reject(v3, v2); }
  unit(v3);
  const cA = clamp((THIGH * THIGH + D * D - SHIN * SHIN) / (2 * THIGH * D), -1, 1), sA = Math.sqrt(1 - cA * cA);
  for (let k = 0; k < 3; k++) v4[k] = v2[k] * THIGH * cA + v3[k] * THIGH * sA;          // hip to knee
  for (let k = 0; k < 3; k++) { Y[k] = -v4[k] / THIGH; Z[k] = v2[k] * D - v4[k]; }        // Z: the shin folds back
  unit(Y); unit(Z); reject(Z, Y);
  if (len(Z) < 1e-4) { Z[0] = -v3[0]; Z[1] = -v3[1]; Z[2] = -v3[2]; reject(Z, Y); }
  unit(Z); cross(Y, Z, X); unit(X); cross(X, Y, Z);
  fromBasis(T, 0, X, Y, Z);
  mulInv(wq, 0, T, 0, lq, th * 4);
  for (let k = 0; k < 4; k++) wq[th * 4 + k] = T[k];
  const cB = clamp((THIGH * THIGH + SHIN * SHIN - D * D) / (2 * THIGH * SHIN), -1, 1);
  axisAngle(lq, sh * 4, 1, 0, 0, Math.acos(cB) - Math.PI);
  fk(r, sh);
  // the foot turns with its heading as far as the ankle lets it
  euler(T, 0, -F.pitch, rel, 0);
  mulInv(wq, sh * 4, T, 0, lq, ft * 4);
  fk(r, ft);
}

/** Closes the hand by `g`. */
function fingers(r: Rig, s: 0 | 1, g: number): void {
  const { lq } = r, k = KNUCKLE[s], grip = s ? B.GRIP_R : B.GRIP_L, mid = grip + 1, th = grip + 2, side = s ? 1 : -1, c = clamp(g, -0.25, 1), p = Math.max(0, c);
  axisAngle(lq, grip * 4, k[0], k[1], k[2], c * 1.1);
  axisAngle(lq, mid * 4, k[0], k[1], k[2], 0.2 + c * 1.15);
  euler(lq, th * 4, -0.12 + 0.3 * p, side * (-0.3 + p * 0.85), side * (0.12 - p * 0.4));
  fk(r, grip); fk(r, mid); fk(r, th);
}

const target: Vec3 = [0, 0, 0], shoulder: Vec3 = [0, 0, 0], pole: Vec3 = [0, 0, 0];

/** Rig-space target of the wrist (or of the fist, for a hand that follows the forearm); returns the second bone's length. */
function handTarget(r: Rig, s: 0 | 1, A: ArmPose, sh: Vec3): number {
  let L2 = FARM + PALM;
  if (A.mode === 2) {
    dirToRig(r, A.x, A.y, A.z, target);
    const l = (len(target) || 1) / ((UARM + L2) * A.len);
    target[0] = sh[0] + target[0] / l; target[1] = sh[1] + target[1] / l; target[2] = sh[2] + target[2] / l;
  } else toRig(r, A.x, A.y, A.z, target);
  if (A.held) {
    // hand axes: fingers -y, right palm -x, left palm +x
    dirToRig(r, -A.fx, -A.fy, -A.fz, Y); unit(Y);
    dirToRig(r, A.nx, A.ny, A.nz, X);
    if (s) { X[0] = -X[0]; X[1] = -X[1]; X[2] = -X[2]; }
    reject(X, Y); unit(X); cross(X, Y, Z);
    fromBasis(T2, 0, X, Y, Z);
    if (A.mode === 1) {
      rotate(T2, 0, s ? -FIST : FIST, -PALM, -0.006, v4);
      target[0] -= v4[0]; target[1] -= v4[1]; target[2] -= v4[2];
      L2 = FARM;
    } else L2 = FARM + PALM;
  }
  return L2;
}

function armIk(r: Rig, s: 0 | 1, A: ArmPose): void {
  const { lq, wq, wp } = r, cl = s ? B.CLAV_R : B.CLAV_L, ua = cl + 1, fa = cl + 2, hd = cl + 3, side = s ? 1 : -1;
  if (A.mode === 0) {
    // hanging loosely, a touch forward and out
    euler(lq, ua * 4, 0.1, 0, side * 0.075); fk(r, ua);
    axisAngle(lq, fa * 4, 1, 0, 0, 0.22); fk(r, fa);
    lq[hd * 4] = lq[hd * 4 + 1] = lq[hd * 4 + 2] = 0; lq[hd * 4 + 3] = 1; fk(r, hd);
    fingers(r, s, A.grip);
    return;
  }
  // the shoulder girdle rises and swings with the arm
  shoulder[0] = wp[ua * 3]; shoulder[1] = wp[ua * 3 + 1]; shoulder[2] = wp[ua * 3 + 2];
  handTarget(r, s, A, shoulder);
  v1[0] = target[0] - shoulder[0]; v1[1] = target[1] - shoulder[1]; v1[2] = target[2] - shoulder[2];
  const reach = len(v1) / (UARM + FARM + PALM);
  unit(v1);
  rotateInv(wq, B.SPINE2 * 4, v1, v2);
  const up = smooth(-0.35, 1, v2[1]) * 0.42, fwd = clamp(-v2[2] * reach, -0.6, 1) * 0.28;
  euler(lq, cl * 4, 0, side * fwd, side * up);
  fk(r, cl); fk(r, ua);
  shoulder[0] = wp[ua * 3]; shoulder[1] = wp[ua * 3 + 1]; shoulder[2] = wp[ua * 3 + 2];
  const L2 = handTarget(r, s, A, shoulder);
  v2[0] = target[0] - shoulder[0]; v2[1] = target[1] - shoulder[1]; v2[2] = target[2] - shoulder[2];
  const raw = len(v2), D = clamp(raw, Math.abs(UARM - L2) + 0.02, (UARM + L2) * 0.9994);
  unit(v2);
  dirToRig(r, A.px, A.py, A.pz, pole);
  v3[0] = pole[0]; v3[1] = pole[1]; v3[2] = pole[2];
  reject(v3, v2);
  if (len(v3) < 1e-4) { v3[0] = 0; v3[1] = -1; v3[2] = 0.2; reject(v3, v2); }
  unit(v3);
  const cA = clamp((UARM * UARM + D * D - L2 * L2) / (2 * UARM * D), -1, 1), sA = Math.sqrt(1 - cA * cA);
  for (let k = 0; k < 3; k++) v4[k] = v2[k] * UARM * cA + v3[k] * UARM * sA;               // shoulder to elbow
  // the elbow folds the forearm towards -z
  for (let k = 0; k < 3; k++) { Y[k] = -v4[k] / UARM; Z[k] = -(v2[k] * D - v4[k]); }
  unit(Y); unit(Z); reject(Z, Y);
  if (len(Z) < 1e-3) { Z[0] = v3[0]; Z[1] = v3[1]; Z[2] = v3[2]; reject(Z, Y); }
  unit(Z); cross(Y, Z, X); unit(X); cross(X, Y, Z);
  fromBasis(T, 0, X, Y, Z);
  mulInv(wq, cl * 4, T, 0, lq, ua * 4);
  for (let k = 0; k < 4; k++) wq[ua * 4 + k] = T[k];
  const cB = clamp((UARM * UARM + L2 * L2 - D * D) / (2 * UARM * L2), -1, 1);
  axisAngle(lq, fa * 4, 1, 0, 0, Math.PI - Math.acos(cB));
  fk(r, fa);
  if (A.held) {
    // some of the hand's roll belongs to the forearm: share it so the wrist does not wring
    mulInv(wq, fa * 4, T2, 0, lq, hd * 4);
    const tw = 2 * Math.atan2(lq[hd * 4 + 1], lq[hd * 4 + 3]), roll = clamp(wrapAngle(tw), -2.2, 2.2) * 0.55;
    axisAngle(T, 0, 0, 1, 0, roll);
    mul(lq, fa * 4, T, 0, lq, fa * 4);
    fk(r, fa);
    mulInv(wq, fa * 4, T2, 0, lq, hd * 4);
  } else { lq[hd * 4] = lq[hd * 4 + 1] = lq[hd * 4 + 2] = 0; lq[hd * 4 + 3] = 1; }
  fk(r, hd);
  fingers(r, s, A.grip);
}
function rotateInv(q: Q, i: number, v: Vec3, out: Vec3): Vec3 {
  T[0] = -q[i]; T[1] = -q[i + 1]; T[2] = -q[i + 2]; T[3] = q[i + 3];
  return rotate(T, 0, v[0], v[1], v[2], out);
}

function head(r: Rig, P: BodyPose): void {
  const { lq, wq, wp } = r;
  let yaw = P.headYaw, pitch = P.headPitch, ey = 0, ep = 0;
  if (P.look) {
    // aim from between the eyes, in the frame of the upper chest
    toRig(r, P.lx, P.ly, P.lz, v1);
    rotate(wq, B.SPINE2 * 4, 0, 0.337, -0.23, v2);
    v1[0] -= v2[0] + wp[B.SPINE2 * 3]; v1[1] -= v2[1] + wp[B.SPINE2 * 3 + 1]; v1[2] -= v2[2] + wp[B.SPINE2 * 3 + 2];
    rotateInv(wq, B.SPINE2 * 4, v1, v2);
    const y = Math.atan2(-v2[0], -v2[2]), p = -Math.atan2(v2[1], Math.hypot(v2[0], v2[2]));
    yaw = clamp(y, -1.45, 1.45); pitch = clamp(p, -0.95, 1.0);
    ey = clamp(y - yaw, -0.5, 0.5); ep = clamp(p - pitch, -0.35, 0.35);
  }
  euler(lq, B.NECK * 4, -pitch * 0.4, yaw * 0.42, 0); fk(r, B.NECK);
  euler(lq, B.HEAD * 4, -pitch * 0.6, yaw * 0.58, 0); fk(r, B.HEAD);
  for (const i of [B.EYE_L, B.EYE_R]) { euler(lq, i * 4, -ep, ey, 0); fk(r, i); }
  for (const i of [B.LID_L, B.LID_R]) { axisAngle(lq, i * 4, 1, 0, 0, -0.55 * P.blink + ep * 0.4); fk(r, i); }
}

/** Solves a pose into a rig. */
export function solveRig(P: BodyPose, r: Rig): Rig {
  r.x = P.px; r.y = P.py; r.yaw = P.yaw;
  toRig(r, P.px, P.py, P.pz, hip);
  const lo: Vec3 = hip;
  // planted feet must stay within reach: the pelvis sinks if the stride is too long for it
  euler(r.wq, 0, -P.hipLean, P.hipYaw, -P.hipBend);
  const settle = (): void => {
    for (let s = 0; s < 2; s++) {
      const F = P.feet[s];
      if (!F.planted) continue;
      const th = (s ? B.THIGH_R : B.THIGH_L) * 3;
      rotate(r.wq, 0, OFFSET[th], OFFSET[th + 1], OFFSET[th + 2], v3);
      anklePoint(r, F, ankle);
      const dx = ankle[0] - lo[0] - v3[0], dz = ankle[2] - lo[2] - v3[2], reach = LEG * 0.992, h = Math.sqrt(Math.max(0.02, reach * reach - dx * dx - dz * dz));
      if (lo[1] + v3[1] > ankle[1] + h) lo[1] = ankle[1] + h - v3[1];
    }
  };
  settle();
  trunk(r, P);
  // both hands on the bat, or a hand out for the ball: lean and step the body until they get there
  if (P.stretch > 0) {
    let moved = 0;
    for (let k = 0; k < 4 && moved < P.stretch; k++) {
      let sx = 0, sy = 0, sz = 0;
      for (let s = 0; s < 2; s++) {
        const A = P.arms[s];
        if (A.mode !== 1) continue;
        const ua = (s ? B.UARM_R : B.UARM_L) * 3;
        shoulder[0] = r.wp[ua]; shoulder[1] = r.wp[ua + 1]; shoulder[2] = r.wp[ua + 2];
        const L2 = handTarget(r, s as 0 | 1, A, shoulder);
        v2[0] = target[0] - shoulder[0]; v2[1] = target[1] - shoulder[1]; v2[2] = target[2] - shoulder[2];
        const over = len(v2) - (UARM + L2) * 0.975;
        if (over <= 0) continue;
        unit(v2);
        sx += v2[0] * over * 0.62; sy += v2[1] * over * 0.62; sz += v2[2] * over * 0.62;
      }
      const m = Math.hypot(sx, sy, sz);
      if (m < 0.003) break;
      const f = Math.min(1, (P.stretch - moved) / m);
      hip[0] += sx * f; hip[1] += sy * f; hip[2] += sz * f; moved += m * f;
      settle();
      trunk(r, P);
    }
  }
  head(r, P);
  leg(r, 0, P.feet[0]); leg(r, 1, P.feet[1]);
  armIk(r, 0, P.arms[0]); armIk(r, 1, P.arms[1]);
  return r;
}

/** Blends two solved rigs: the change from one action to the next. */
export function blendRig(a: Rig, b: Rig, k: number, out: Rig): Rig {
  out.x = lerp(a.x, b.x, k); out.y = lerp(a.y, b.y, k); out.yaw = a.yaw + wrapAngle(b.yaw - a.yaw) * k;
  for (let i = 0; i < BONE_COUNT; i++) {
    const j = i * 4;
    let d = 0;
    for (let c = 0; c < 4; c++) d += a.lq[j + c] * b.lq[j + c];
    const s = d < 0 ? -1 : 1;
    let l = 0;
    for (let c = 0; c < 4; c++) { const q = a.lq[j + c] * (1 - k) + b.lq[j + c] * s * k; out.lq[j + c] = q; l += q * q; }
    l = 1 / Math.sqrt(l);
    for (let c = 0; c < 4; c++) out.lq[j + c] *= l;
  }
  for (let c = 0; c < 3; c++) out.wp[c] = lerp(a.wp[c], b.wp[c], k);
  for (let c = 0; c < 4; c++) out.wq[c] = out.lq[c];
  for (let i = 1; i < BONE_COUNT; i++) fk(out, i);
  return out;
}
export function copyRig(d: Rig, s: Rig): Rig {
  d.x = s.x; d.y = s.y; d.yaw = s.yaw; d.scale = s.scale;
  d.lq.set(s.lq); d.wq.set(s.wq); d.wp.set(s.wp);
  return d;
}
