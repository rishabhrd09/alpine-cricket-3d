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
/** the slant at which a handle lies across the palm, towards the tips of the fingers on the side of the thumb, rad */
export const SLANT = 0.85;
export const HIP_H = 0.98, ANKLE_H = 0.098, LEG = THIGH + SHIN, ARM = UARM + FARM + PALM;
/** from the ankle to the ball of the foot and to the heel, along the foot */
const BALL_OF_FOOT = 0.125, HEEL = 0.055;
/** the front of a shoe curves up: past the ball of the foot it rolls on an arc of this radius */
const TOE_ROLL = 0.07;

// ---------------------------------------------------------------------------------------------------------------------
// Poses

export interface FootPose {
  /** ground point under the ankle when the foot is flat */ x: number; y: number;
  /** height of the sole above the ground */ z: number;
  /** heading, rad, pitch frame */ hd: number;
  /** + heel up on the ball of the foot, - toes up on the heel */ pitch: number;
  planted: boolean;
  /** which way the knee bends: 0 over the toes, -1 down to the ground (kneeling), +1 up (feet off the ground) */ knee: number;
  /** or, if `aimed`, the direction it bends in, pitch frame */ aimed: boolean; kx: number; ky: number; kz: number;
  /** 0 a leg as anybody stands on it, never quite straight; 1 braced hard against the ground, all but locked */ brace?: number;
}

export interface ArmPose {
  /** 0 hangs at the side; 1 the fist goes to a point; 2 the arm points along a direction, `len` of its reach; 3 the same with the direction, and that of the elbow, seen from the chest: ahead, to the left, up */ mode: 0 | 1 | 2 | 3;
  x: number; y: number; z: number; len: number;
  /** where the elbow points */ px: number; py: number; pz: number;
  /** orientation of the hand: directions of the fingers and of the palm; unset, it follows the forearm */ held: boolean;
  fx: number; fy: number; fz: number; nx: number; ny: number; nz: number;
  /** how much of that orientation to take: 0 follows the forearm, 1 all of it */ set: number;
  /** the target is a thing in the world that must be met exactly (a bat handle), so it is never moved off the trunk */ fixed: boolean;
  /** -0.25 spread, 0 relaxed, 1 fist */ grip: number;
}

export interface BodyPose {
  /** heading of the body, rad; every angle below is relative to it */ yaw: number;
  /** pelvis */ px: number; py: number; pz: number;
  /** hips and shoulders: + turned left, + leaning forward, + bent to the right */
  hipYaw: number; hipLean: number; hipBend: number; chestYaw: number; chestLean: number; chestBend: number;
  /** used when there is nothing to look at */ headYaw: number; headPitch: number;
  /** a point the head follows */ look: boolean; lx: number; ly: number; lz: number;
  /** a point the eyes follow when they lead the head to it */ gaze: boolean; gx: number; gy: number; gz: number;
  /** 0 the head tilts with the trunk, 1 the eyes are kept level */ level: number;
  /** left, right */ feet: [FootPose, FootPose]; arms: [ArmPose, ArmPose];
  /** how far the body may lean to get both hands to their targets, metres */ stretch: number;
  /** the hands have to be where they are wanted this very moment, however fast the body must follow: bat on ball */ rush: boolean;
  /** 0 open eyes to 1 closed */ blink: number;
  /** clock of the pose, seconds: solving successive poses into one rig then also gives the speed of every joint; NaN stands alone */ time: number;
  /** the feet carry on from where they last stood on the ground: a blend leaves them alone instead of stepping them across */ own: boolean;
}

export const foot = (): FootPose => ({ x: 0, y: 0, z: 0, hd: 0, pitch: 0, planted: true, knee: 0, aimed: false, kx: 1, ky: 0, kz: 0 });
const arm = (): ArmPose => ({ mode: 0, x: 0, y: 0, z: 0, len: 1, px: 0, py: 0, pz: -1, held: false, fx: 0, fy: 0, fz: -1, nx: 1, ny: 0, nz: 0, set: 1, fixed: false, grip: 0.15 });
export function makeBodyPose(): BodyPose {
  return {
    yaw: 0, px: 0, py: 0, pz: 0.96, hipYaw: 0, hipLean: 0, hipBend: 0, chestYaw: 0, chestLean: 0, chestBend: 0, headYaw: 0, headPitch: 0,
    look: false, lx: 0, ly: 0, lz: 0, gaze: false, gx: 0, gy: 0, gz: 0, level: 0.8, feet: [foot(), foot()], arms: [arm(), arm()], stretch: 0, rush: false, blink: 0, time: NaN, own: false,
  };
}

export function aimArm(a: ArmPose, x: number, y: number, z: number, len: number, px: number, py: number, pz: number, grip = 0.3): ArmPose {
  const l = Math.hypot(x, y, z) || 1;
  a.mode = 2; a.x = x / l; a.y = y / l; a.z = z / l; a.len = len; a.px = px; a.py = py; a.pz = pz; a.held = false; a.set = 1; a.fixed = false; a.grip = grip;
  return a;
}
/** The arm as the chest carries it: direction to the fist and of the elbow seen from there. */
export function carryArm(a: ArmPose, x: number, y: number, z: number, len: number, px: number, py: number, pz: number, grip = 0.3): ArmPose {
  aimArm(a, x, y, z, len, px, py, pz, grip);
  a.mode = 3;
  return a;
}
export function reachArm(a: ArmPose, x: number, y: number, z: number, px: number, py: number, pz: number, grip = 0.3): ArmPose {
  a.mode = 1; a.x = x; a.y = y; a.z = z; a.px = px; a.py = py; a.pz = pz; a.held = false; a.set = 1; a.fixed = false; a.grip = grip;
  return a;
}
export function orientHand(a: ArmPose, fx: number, fy: number, fz: number, nx: number, ny: number, nz: number, set = 1): ArmPose {
  a.held = true; a.set = set; a.fx = fx; a.fy = fy; a.fz = fz; a.nx = nx; a.ny = ny; a.nz = nz;
  return a;
}
export function setFoot(f: FootPose, x: number, y: number, hd: number, z = 0, pitch = 0, planted = true, knee = 0): FootPose {
  f.x = x; f.y = y; f.hd = hd; f.z = z; f.pitch = pitch; f.planted = planted; f.knee = knee; f.aimed = false; f.brace = 0;
  return f;
}
/** Says outright which way a knee points, pitch frame. */
export function aimKnee(f: FootPose, x: number, y: number, z: number): FootPose { f.aimed = true; f.kx = x; f.ky = y; f.kz = z; return f; }

// ---------------------------------------------------------------------------------------------------------------------
// The solved rig

export interface Rig {
  /** ground position and heading of the figure's root, pitch frame */ x: number; y: number; yaw: number;
  /** overall size: 1 is 1.79 m tall */ scale: number;
  /** local rotations, 4 per bone */ lq: Float32Array;
  /** rotations and joint positions in the figure's frame, before scaling */ wq: Float32Array; wp: Float32Array;
  /** how each foot stands, relative to the root: forward, left, up, heading, pitch, knee, planted (metres on the ground) */ feet: Float32Array;
  /** which way each knee points, in the world, and each elbow, against the chest */ knees: Float32Array; elbows: Float32Array;
  /** clock of the pose, and how fast it was moving: a rotation vector per bone in its parent's frame, then the pelvis */ time: number; vel: Float32Array;
  /** the feet carry on by themselves (see BodyPose.own) */ own: boolean;
  /** where the root was when this pose was taken: a figure blended from it keeps its feet there while the body moves on */ ax: number; ay: number; ayaw: number;
  /** where the root was when a blend last started from this rig, to tell walking on from being put down elsewhere */ sx: number; sy: number;
  /** clock at which a blend from this pose began, NaN before, and how far it has got */ since: number; done: number;
  /** what is left of a jump the arms did not make at once, and how fast it is dying away */ slack: Float32Array; slackV: Float32Array; /** the last solution for them, and its speed */ raw: Float32Array; rawV: Float32Array;
  /** how quickly his elbows come round, 1 in full flow, less for a man with time on his hands */ quick: number; /** how far a collarbone slopes down under an arm that hangs free, rad: none for hands kept on a bat */ droop: number;
  /** height below which a foot may not pull the hips down in this frame */ floor: number;
  /** how far the trunk has been drawn after a reaching hand, in the rig's frame */ drawn: Float32Array;
  /** a bat in one hand: how far its toe is swung about the palm, how far down the handle the hand is, and when that was */ tilt: number; held: number; heldT: number;
}
/** Values per foot in `Rig.feet`. */
const FOOT = 7;
export function makeRig(scale = 1): Rig {
  const r: Rig = {
    x: 0, y: 0, yaw: 0, scale, lq: new Float32Array(BONE_COUNT * 4), wq: new Float32Array(BONE_COUNT * 4), wp: Float32Array.from(REST),
    feet: new Float32Array(FOOT * 2), knees: new Float32Array(6), elbows: new Float32Array(6), time: NaN, vel: new Float32Array(BONE_COUNT * 3 + 3), quick: 1, droop: 0.12, floor: -1e9, drawn: new Float32Array(3), own: false, ax: 0, ay: 0, ayaw: 0, sx: 0, sy: 0, since: NaN, done: 0, slack: new Float32Array(24), slackV: new Float32Array(24), raw: new Float32Array(32), rawV: new Float32Array(24), tilt: 0, held: 0, heldT: NaN,
  };
  for (let i = 0; i < BONE_COUNT; i++) { r.lq[i * 4 + 3] = 1; r.wq[i * 4 + 3] = 1; }
  for (let s = 0; s < 2; s++) { r.feet[s * FOOT + 1] = s ? -0.109 : 0.109; r.feet[s * FOOT + 6] = 1; }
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
export function rotate(q: Q, i: number, x: number, y: number, z: number, out: Vec3): Vec3 {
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
export const KNUCKLE: readonly [Vec3, Vec3] = [[0.0217, 0.1517, 0.9882], [0.0217, -0.1517, -0.9882]];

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
/** height of the knee joint when the knee is on the ground */
const KNEE_LOW = 0.06;

const _roll = { ahead: 0, up: 0 };
/** How far ahead of the ground point of a foot and how high above its sole the ankle is when it has rolled over its ball or its heel by `pitch`; unit size. */
export function rollOver(pitch: number): Readonly<typeof _roll> {
  const c = Math.cos(pitch), sn = Math.sin(pitch), h = ANKLE_H - 0.012;
  if (pitch > 0) {
    // heel up: the sole rolls over the ball and on to the toes without slipping
    const roll = Math.min(pitch, 1.1) * TOE_ROLL, hh = h - TOE_ROLL;
    _roll.ahead = BALL_OF_FOOT + roll - (BALL_OF_FOOT * c - hh * sn); _roll.up = TOE_ROLL + BALL_OF_FOOT * sn + hh * c + 0.012;
  } else {
    // toes up: it turns about the heel
    _roll.ahead = -HEEL + HEEL * c + h * sn; _roll.up = -HEEL * sn + h * c + 0.012;
  }
  return _roll;
}
/** Where the ankle has to be for a foot placed as asked. */
function anklePoint(r: Rig, f: FootPose, out: Vec3): Vec3 {
  const s = r.scale, { ahead, up } = rollOver(f.pitch);
  return toRig(r, f.x + Math.cos(f.hd) * ahead * s, f.y + Math.sin(f.hd) * ahead * s, f.z + up * s, out);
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

/** Seconds since the legs of the rig in hand were last solved, 0 if they start afresh, and how fast a knee swings about the line from hip to ankle, rad/s. */
let legDt = 0;
const KNEE_SWING = 13;
/** Turns v3 no further than `most` from where `from` points, about v2. */
function turnTo(from: Vec3, most: number): void {
  reject(from, v2);
  if (len(from) <= 0.15) return;
  unit(from); cross(v2, from, Y);
  const a = Math.atan2(dot(v3, Y), dot(v3, from));
  if (Math.abs(a) <= most) return;
  const t = Math.sign(a) * most, c = Math.cos(t), n = Math.sin(t);
  for (let k = 0; k < 3; k++) v3[k] = from[k] * c + Y[k] * n;
}
/** The knee (v3, about v2) comes round to where it should point instead of changing sides between two frames. The ankle does not notice. */
function swing(r: Rig, s: 0 | 1, bent: number): void {
  const c = Math.cos(r.yaw), n = Math.sin(r.yaw), g = r.knees, o = s * 3;
  if (legDt > 0 && g[o] * g[o] + g[o + 1] * g[o + 1] + g[o + 2] * g[o + 2] > 0.5) {
    X[0] = g[o] * n - g[o + 1] * c; X[1] = g[o + 2]; X[2] = -g[o] * c - g[o + 1] * n;
    turnTo(X, (KNEE_SWING / Math.max(bent, 0.25)) * legDt);
  }
  g[o] = -v3[2] * c + v3[0] * n; g[o + 1] = -v3[2] * n - v3[0] * c; g[o + 2] = v3[1];
}
function leg(r: Rig, s: 0 | 1, F: FootPose): void {
  const { lq, wq, wp } = r, th = s ? B.THIGH_R : B.THIGH_L, sh = th + 1, ft = th + 2;
  fk(r, th);
  const hx = wp[th * 3], hy = wp[th * 3 + 1], hz = wp[th * 3 + 2];
  anklePoint(r, F, ankle);
  v2[0] = ankle[0] - hx; v2[1] = ankle[1] - hy; v2[2] = ankle[2] - hz;
  const raw = len(v2), D = clamp(raw, 0.17, LEG * (0.9935 + 0.0062 * (F.brace ?? 0)));
  unit(v2);
  // the knee goes over the toes, and a little out
  const rel = F.hd - r.yaw, out = s ? 0.1 : -0.1;
  const flat = 1 - 0.72 * Math.abs(F.knee);
  if (F.aimed) dirToRig(r, F.kx, F.ky, F.kz, v3);
  else { v3[0] = (-Math.sin(rel) + out * Math.cos(rel)) * flat; v3[1] = 0.05 + F.knee; v3[2] = (-Math.cos(rel) - out * Math.sin(rel)) * flat; }
  reject(v3, v2);
  if (len(v3) < 1e-4) { v3[0] = 0; v3[1] = 0; v3[2] = -1; reject(v3, v2); }
  unit(v3);
  const cA = clamp((THIGH * THIGH + D * D - SHIN * SHIN) / (2 * THIGH * D), -1, 1), sA = Math.sqrt(1 - cA * cA);
  // a knee never goes into the ground: it swings out to its own side until it rests on it
  const low = KNEE_LOW - hy - v2[1] * THIGH * cA - v3[1] * THIGH * sA;
  if (low > 0 && sA > 0.02) {
    X[0] = -v2[1] * v2[0]; X[1] = 1 - v2[1] * v2[1]; X[2] = -v2[1] * v2[2];
    const e = len(X);
    if (e > 0.1) {
      unit(X); cross(v2, X, Y);
      const up = clamp((v3[1] + low / (THIGH * sA)) / X[1], -1, 1), side = Math.sqrt(1 - up * up) * (dot(v3, Y) + 0.45 * Y[0] * (s ? 1 : -1) < 0 ? -1 : 1);
      for (let k = 0; k < 3; k++) v3[k] = X[k] * up + Y[k] * side;
    }
  }
  swing(r, s, sA);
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
  // where it really came to stand, which is short of where it was sent if the leg does not reach
  const o = s * FOOT, c = Math.cos(r.yaw), n = Math.sin(r.yaw), dx = F.x - r.x, dy = F.y - r.y, k = r.scale;
  r.feet[o] = dx * c + dy * n - (wp[ft * 3 + 2] - ankle[2]) * k; r.feet[o + 1] = -dx * n + dy * c - (wp[ft * 3] - ankle[0]) * k; r.feet[o + 2] = Math.max(0, F.z + (wp[ft * 3 + 1] - ankle[1]) * k);
  r.feet[o + 3] = wrapAngle(rel); r.feet[o + 4] = F.pitch; r.feet[o + 5] = F.knee; r.feet[o + 6] = F.planted ? 1 : 0;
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

/** Half width and depth of the trunk with the thickness of an arm added, and where it begins and ends about the lower back. */
const TRUNK_X = 0.192, TRUNK_Z = 0.15, TRUNK_LO = -0.32, TRUNK_HI = 0.2;
const _k: Vec3 = [0, 0, 0], _m: Vec3 = [0, 0, 0];
/** How deep a point is inside the trunk: 0 at the surface, 1 on its axis, negative outside. */
function inTrunk(r: Rig, x: number, y: number, z: number, pad = 0): number {
  const b = B.SPINE1 * 3;
  _k[0] = x - r.wp[b]; _k[1] = y - r.wp[b + 1]; _k[2] = z - r.wp[b + 2];
  rotateInv(r.wq, B.SPINE1 * 4, _k, _m);
  // the ends are rounded off so that nothing switches on suddenly
  const end = Math.max(0, TRUNK_LO - _m[1], _m[1] - TRUNK_HI) / 0.08;
  return 1 - Math.hypot(_m[0] / (TRUNK_X + pad), (_m[2] + 0.02) / (TRUNK_Z + pad), end);
}
/** Moves a hand out of the trunk by the shortest way round it. */
function clearHand(r: Rig, p: Vec3): void {
  const d = inTrunk(r, p[0], p[1], p[2]);
  if (d <= 0) return;
  const e = Math.max(0.05, 1 - d), k = 1 / e;
  _m[0] *= k; _m[2] = (_m[2] + 0.02) * k - 0.02;
  rotate(r.wq, B.SPINE1 * 4, _m[0], _m[1], _m[2], p);
  p[0] += r.wp[B.SPINE1 * 3]; p[1] += r.wp[B.SPINE1 * 3 + 1]; p[2] += r.wp[B.SPINE1 * 3 + 2];
}

/** b becomes the part k of the way from a to b. */
function mixInto(a: Q, b: Q, k: number): void {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = d < 0 ? -1 : 1;
  let l = 0;
  for (let c = 0; c < 4; c++) { b[c] = a[c] * (1 - k) + b[c] * s * k; l += b[c] * b[c]; }
  l = 1 / Math.sqrt(l || 1);
  for (let c = 0; c < 4; c++) b[c] *= l;
}
/** Rig-space target of the wrist (or of the fist, for a hand that follows the forearm); returns the second bone's length. */
function handTarget(r: Rig, s: 0 | 1, A: ArmPose, sh: Vec3): number {
  let L2 = FARM + PALM;
  if (A.mode >= 2) {
    if (A.mode === 3) rotate(r.wq, B.SPINE2 * 4, -A.y, A.z, -A.x, target); else dirToRig(r, A.x, A.y, A.z, target);
    const l = (len(target) || 1) / ((UARM + L2) * A.len);
    target[0] = sh[0] + target[0] / l; target[1] = sh[1] + target[1] / l; target[2] = sh[2] + target[2] / l;
  } else {
    toRig(r, A.x, A.y, A.z, target);
    if (!A.fixed) clearHand(r, target);
  }
  if (A.held) {
    // hand axes: fingers -y, right palm -x, left palm +x
    dirToRig(r, -A.fx, -A.fy, -A.fz, Y); unit(Y);
    dirToRig(r, A.nx, A.ny, A.nz, X);
    if (s) { X[0] = -X[0]; X[1] = -X[1]; X[2] = -X[2]; }
    reject(X, Y); unit(X); cross(X, Y, Z);
    fromBasis(T2, 0, X, Y, Z);
    if (turned < 1) mixInto(free, T2, turned);
    if (A.mode === 1) {
      rotate(T2, 0, s ? -FIST : FIST, -PALM, -0.006, v4);
      target[0] -= v4[0]; target[1] -= v4[1]; target[2] -= v4[2];
      L2 = FARM;
    } else L2 = FARM + PALM;
  }
  return L2;
}

const _w: Vec3 = [0, 0, 0], _pole: Vec3 = [0, 0, 0];
/** Turns the pole to angle `a` and says how deep in the trunk that puts the elbow, or a point a third of the way down the forearm. */
function elbowDepth(r: Rig, a: number, along: Vec3, pol: Vec3, cA: number, sA: number, D: number): number {
  const c = Math.cos(a), n = Math.sin(a);
  for (let k = 0; k < 3; k++) pol[k] = _pole[k] * c + _w[k] * n;
  const ex = shoulder[0] + (along[0] * cA + pol[0] * sA) * UARM, ey = shoulder[1] + (along[1] * cA + pol[1] * sA) * UARM, ez = shoulder[2] + (along[2] * cA + pol[2] * sA) * UARM;
  return Math.max(inTrunk(r, ex, ey, ez), inTrunk(r, ex + (shoulder[0] + along[0] * D - ex) * 0.36, ey + (shoulder[1] + along[1] * D - ey) * 0.36, ez + (shoulder[2] + along[2] * D - ez) * 0.36, -0.012));
}
/** Swings the elbow away from the ribs, about the line from shoulder to hand, by no more than it has to. */
function clearElbow(r: Rig, side: number, along: Vec3, pol: Vec3, cA: number, sA: number, D: number): void {
  // (turned about itself a straight arm gets no further from them)
  const most = 1.75 * smooth(0.05, 0.24, sA);
  if (most < 0.01) return;
  cross(along, pol, _w);
  _pole[0] = pol[0]; _pole[1] = pol[1]; _pole[2] = pol[2];
  if (elbowDepth(r, 0, along, pol, cA, sA, D) <= 0) return;
  // outwards is the way that takes the elbow to its own side
  rotateInv(r.wq, B.SPINE1 * 4, _w, _m);
  const way = _m[0] * side >= 0 ? 1 : -1;
  let lo = 0, hi = 0;
  while (hi < most) { hi = Math.min(most, hi + 0.35); if (elbowDepth(r, way * hi, along, pol, cA, sA, D) <= 0) break; lo = hi; }
  for (let i = 0; i < 5; i++) { const mid = (lo + hi) / 2; if (elbowDepth(r, way * mid, along, pol, cA, sA, D) <= 0) hi = mid; else lo = mid; }
  elbowDepth(r, way * hi, along, pol, cA, sA, D);
}

function armIk(r: Rig, s: 0 | 1, A: ArmPose): void {
  if (A.held && A.set < 0.999 && A.mode !== 0) {
    // part of the way to an orientation: find where the forearm would leave the hand, then turn it from there
    const w = A.set;
    A.held = false; armIk(r, s, A); A.held = true;
    const hd = (s ? B.HAND_R : B.HAND_L) * 4;
    for (let c = 0; c < 4; c++) free[c] = r.wq[hd + c];
    turned = w;
    armIkHeld(r, s, A);
    turned = 1;
  } else armIkHeld(r, s, A);
}
/** share of the asked orientation, and the hand's own when it has none */ let turned = 1;
const free = new Float32Array(4);

const ELBOW_SWING = 14;
/** The same for an elbow, which keeps its place against the chest. */
function bring(r: Rig, s: 0 | 1, bent: number): void {
  const g = r.elbows, o = s * 3, b = B.SPINE2 * 4;
  if (legDt > 0 && g[o] * g[o] + g[o + 1] * g[o + 1] + g[o + 2] * g[o + 2] > 0.5) {
    rotate(r.wq, b, g[o], g[o + 1], g[o + 2], X);
    turnTo(X, (ELBOW_SWING / Math.max(bent, 0.45)) * r.quick * legDt);
  }
  rotateInv(r.wq, b, v3, X); g[o] = X[0]; g[o + 1] = X[1]; g[o + 2] = X[2];
}
/** The shoulder blade lifts with an arm that goes up and slides forward with one that reaches out. */
function girdle(r: Rig, s: 0 | 1, high: number, out: number): void {
  const cl = s ? B.CLAV_R : B.CLAV_L, side = s ? 1 : -1;
  euler(r.lq, cl * 4, 0, side * clamp(out, -0.6, 1) * 0.28, side * (smooth(-0.35, 1, high) * 0.42 - r.droop * smooth(0.1, -0.75, high)));
  fk(r, cl); fk(r, cl + 1);
}
/** Where the shoulder joint of a solved trunk goes for a wrist at `x y z`, pitch frame: what an arm solved by itself has to start from. */
export function shoulderFor(r: Rig, s: 0 | 1, x: number, y: number, z: number, out: Vec3): Vec3 {
  const ua = s ? B.UARM_R : B.UARM_L, k = ua * 3;
  toRig(r, x, y, z, v1);
  const o = ua - 1; r.lq[o * 4] = r.lq[o * 4 + 1] = r.lq[o * 4 + 2] = 0; r.lq[o * 4 + 3] = 1; fk(r, o); fk(r, ua);
  for (let i = 0; i < 3; i++) v1[i] -= r.wp[k + i];
  const reach = len(v1) / (UARM + FARM + PALM);
  unit(v1); rotateInv(r.wq, B.SPINE2 * 4, v1, v2);
  girdle(r, s, v2[1], -v2[2] * reach);
  return jointAt(r, ua, out);
}
function armIkHeld(r: Rig, s: 0 | 1, A: ArmPose): void {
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
  girdle(r, s, v2[1], -v2[2] * reach);
  shoulder[0] = wp[ua * 3]; shoulder[1] = wp[ua * 3 + 1]; shoulder[2] = wp[ua * 3 + 2];
  const L2 = handTarget(r, s, A, shoulder);
  v2[0] = target[0] - shoulder[0]; v2[1] = target[1] - shoulder[1]; v2[2] = target[2] - shoulder[2];
  const raw = len(v2), D = clamp(raw, Math.max(0.13, Math.abs(UARM - L2) + 0.02), (UARM + L2) * 0.9994);
  unit(v2);
  if (A.mode === 3) rotate(r.wq, B.SPINE2 * 4, -A.py, A.pz, -A.px, pole); else dirToRig(r, A.px, A.py, A.pz, pole);
  v3[0] = pole[0]; v3[1] = pole[1]; v3[2] = pole[2];
  reject(v3, v2);
  if (len(v3) < 1e-4) { v3[0] = 0; v3[1] = -1; v3[2] = 0.2; reject(v3, v2); }
  unit(v3);
  const cA = clamp((UARM * UARM + D * D - L2 * L2) / (2 * UARM * D), -1, 1), sA = Math.sqrt(1 - cA * cA);
  clearElbow(r, side, v2, v3, cA, sA, D);
  bring(r, s, sA);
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
    // some of the hand's roll belongs to the forearm: share it so the wrist does not wring; half a turn is the same either way round, so towards it the forearm takes less and never flips
    mulInv(wq, fa * 4, T2, 0, lq, hd * 4);
    const tw = wrapAngle(2 * Math.atan2(lq[hd * 4 + 1], lq[hd * 4 + 3])), far = Math.abs(tw), roll = clamp(tw, -2.2, 2.2) * 0.55 * (A.fixed ? 1 - smooth(1.6, 3.1, far) : 1);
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

/** Direction from between the eyes to a point, in the frame of the upper chest: out[0] to the left, out[1] down. */
function bearing(r: Rig, x: number, y: number, z: number, out: Vec3): void {
  const b = B.SPINE2;
  toRig(r, x, y, z, v1);
  rotate(r.wq, b * 4, 0, 0.337, -0.23, v2);
  v1[0] -= v2[0] + r.wp[b * 3]; v1[1] -= v2[1] + r.wp[b * 3 + 1]; v1[2] -= v2[2] + r.wp[b * 3 + 2];
  rotateInv(r.wq, b * 4, v1, v2);
  out[0] = Math.atan2(-v2[0], -v2[2]); out[1] = -Math.atan2(v2[1], Math.hypot(v2[0], v2[2]));
}

const _h: Vec3 = [0, 0, 0];
function head(r: Rig, P: BodyPose): void {
  const { lq, wq } = r;
  let yaw = P.headYaw, pitch = P.headPitch, ey = 0, ep = 0;
  if (P.look) {
    bearing(r, P.lx, P.ly, P.lz, _h);
    // nobody turns his head right round: past the shoulder he gives up and looks where he is going
    let y = _h[0] * (1 - smooth(2.15, 2.9, Math.abs(_h[0]))), p = _h[1];
    yaw = clamp(y, -1.35, 1.35); pitch = clamp(p, -0.95, 1.0);
    if (P.gaze) { bearing(r, P.gx, P.gy, P.gz, _h); y = _h[0] * (1 - smooth(2.15, 2.9, Math.abs(_h[0]))); p = _h[1]; }
    ey = clamp(y - yaw, -0.5, 0.5); ep = clamp(p - pitch, -0.35, 0.35);
  }
  euler(lq, B.NECK * 4, -pitch * 0.4, yaw * 0.42, 0); fk(r, B.NECK);
  euler(lq, B.HEAD * 4, -pitch * 0.6, yaw * 0.58, 0); fk(r, B.HEAD);
  if (P.level > 0) {
    // whatever the trunk does, the line of the eyes stays close to level
    rotate(wq, B.HEAD * 4, 1, 0, 0, v1); rotate(wq, B.HEAD * 4, 0, 1, 0, v2);
    const tilt = Math.atan2(v1[1], Math.max(0.15, v2[1])), a = clamp(tilt, -0.75, 0.75) * P.level * smooth(-0.1, 0.45, v2[1]);
    euler(lq, B.NECK * 4, -pitch * 0.4, yaw * 0.42, -a * 0.45); fk(r, B.NECK);
    euler(lq, B.HEAD * 4, -pitch * 0.6, yaw * 0.58, -a * 0.55); fk(r, B.HEAD);
  }
  for (const i of [B.EYE_L, B.EYE_R]) { euler(lq, i * 4, -ep, ey, 0); fk(r, i); }
  for (const i of [B.LID_L, B.LID_R]) { axisAngle(lq, i * 4, 1, 0, 0, -0.55 * P.blink + ep * 0.4); fk(r, i); }
}

/** How much of its length a leg that carries somebody may use. */
const stretch = (F: FootPose): number => 0.992 + 0.007 * (F.brace ?? 0);
/** The fastest a landing foot draws the hips down after it, m/s. */
const SINKS = 1.8;
/** the fastest legs push them up again from one action into the next, m/s: a good jump */
const RISES = 3.6;
/** and the fastest a hand reaching for the ball draws the trunk after it, m/s */
const DRAWS = 2.6;
/** and the fastest the body is pulled along by hands that have a ball to meet, m/s */
const RUSHES = 4.8;
/** Planted feet must stay within reach: the pelvis sinks if the stride is too long for it, though never faster than a body can. */
function sink(r: Rig, feet: readonly FootPose[], at: Vec3): void {
  for (let s = 0; s < 2; s++) {
    const F = feet[s];
    if (!F.planted) continue;
    const th = (s ? B.THIGH_R : B.THIGH_L) * 3;
    rotate(r.wq, 0, OFFSET[th], OFFSET[th + 1], OFFSET[th + 2], v3);
    anklePoint(r, F, ankle);
    const dx = ankle[0] - at[0] - v3[0], dz = ankle[2] - at[2] - v3[2], reach = LEG * stretch(F), h = Math.sqrt(Math.max(0.02, reach * reach - dx * dx - dz * dz));
    // eased in over the last centimetre so the hips do not hit a stop
    const over = at[1] + v3[1] - ankle[1] - h, soft = 0.012 - 0.009 * (F.brace ?? 0);
    if (over > -soft) at[1] = Math.max(at[1] - (over > soft ? over : ((over + soft) * (over + soft)) / (4 * soft)), Math.min(at[1], r.floor));
  }
}

const _low = makeRig(1), _at: Vec3 = [0, 0, 0];
/** How far the hips of a pose would have to come down for a leg to reach the ground where its foot is, m; negative if it reaches with something to spare. */
export function shortfall(P: BodyPose, side: 0 | 1, scale: number): number {
  const r = _low, th = (side ? B.THIGH_R : B.THIGH_L) * 3;
  r.scale = scale; r.x = P.px; r.y = P.py; r.yaw = P.yaw;
  toRig(r, P.px, P.py, P.pz, _at); euler(r.wq, 0, -P.hipLean, P.hipYaw, -P.hipBend);
  rotate(r.wq, 0, OFFSET[th], OFFSET[th + 1], OFFSET[th + 2], v3); anklePoint(r, P.feet[side], ankle);
  const dx = ankle[0] - _at[0] - v3[0], dz = ankle[2] - _at[2] - v3[2], reach = LEG * stretch(P.feet[side]);
  return (_at[1] + v3[1] - ankle[1] - Math.sqrt(Math.max(0.02, reach * reach - dx * dx - dz * dz))) * scale;
}

/** Trunk alone, from the pelvis to the shoulders: for placing hands on the body before the pose is complete. */
export function solveTrunk(P: BodyPose, r: Rig): Rig {
  r.x = P.px; r.y = P.py; r.yaw = P.yaw;
  toRig(r, P.px, P.py, P.pz, hip);
  euler(r.wq, 0, -P.hipLean, P.hipYaw, -P.hipBend);
  sink(r, P.feet, hip);
  trunk(r, P);
  return r;
}

const was = new Float32Array(BONE_COUNT * 4);
/** Solves a pose into a rig. */
export function solveRig(P: BodyPose, r: Rig): Rig {
  const dt = P.time - r.time, moving = dt > 1e-5 && dt < 0.12, x0 = r.wp[0], y0 = r.wp[1], z0 = r.wp[2], pace = moving ? Math.hypot(P.px - r.x, P.py - r.y) / dt : 0;
  if (moving) was.set(r.lq);
  // the same moment solved once more keeps the limit it had
  if (moving) r.floor = y0 - SINKS * dt; else if (!(Math.abs(dt) <= 1e-5)) r.floor = -1e9;
  r.x = P.px; r.y = P.py; r.yaw = P.yaw;
  toRig(r, P.px, P.py, P.pz, hip);
  euler(r.wq, 0, -P.hipLean, P.hipYaw, -P.hipBend);
  sink(r, P.feet, hip);
  trunk(r, P);
  // both hands on the bat, or a hand out for the ball: lean and step the body until they get there
  const still = Math.abs(dt) <= 1e-5, hx = hip[0], hy = hip[1], hz = hip[2];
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
        // (arms thought through beforehand have counted on their shoulder blades: those go first, the body after them)
        if (A.fixed) {
          const cl = ua / 3 - 1, X = v2[0], Y = v2[1], Z = v2[2], reach = len(v2) / (UARM + FARM + PALM);
          unit(v2); rotateInv(r.wq, B.SPINE2 * 4, v2, v3); girdle(r, s as 0 | 1, v3[1], -v3[2] * reach);
          v2[0] = X + shoulder[0] - r.wp[ua]; v2[1] = Y + shoulder[1] - r.wp[ua + 1]; v2[2] = Z + shoulder[2] - r.wp[ua + 2];
          r.lq[cl * 4] = r.lq[cl * 4 + 1] = r.lq[cl * 4 + 2] = 0; r.lq[cl * 4 + 3] = 1; fk(r, cl); fk(r, cl + 1);
        }
        const over = len(v2) - (UARM + L2) * (A.fixed ? 0.99 : 0.975);
        if (over <= 0) continue;
        unit(v2);
        sx += v2[0] * over * 0.62; sy += v2[1] * over * 0.62; sz += v2[2] * over * 0.62;
      }
      const m = Math.hypot(sx, sy, sz);
      if (m < 0.003) break;
      const f = Math.min(1, (P.stretch - moved) / m);
      hip[0] += sx * f; hip[1] += sy * f; hip[2] += sz * f; moved += m * f;
      // reaching down ends in a full squat, not on the ground
      hip[1] = Math.max(hip[1], Math.min(hy, 0.34));
      sink(r, P.feet, hip);
      trunk(r, P);
    }
  }
  // the body follows a reaching hand, and comes back from it, in its own time: slower for someone already running
  const d = r.drawn;
  if (moving) {
    const ex = hip[0] - hx - d[0], ey = hip[1] - hy - d[1], ez = hip[2] - hz - d[2], far = Math.hypot(ex, ey, ez), most = P.rush ? (RUSHES * dt) / r.scale : (((P.arms[0].fixed || P.arms[1].fixed ? 1.6 : 1) * DRAWS - 0.3 * clamp(pace - 2, 0, 4)) * dt) / r.scale;
    if (far > most) {
      const f = most / far;
      hip[0] = hx + d[0] + ex * f; hip[1] = hy + d[1] + ey * f; hip[2] = hz + d[2] + ez * f;
      sink(r, P.feet, hip); trunk(r, P);
    }
  }
  if (!still) { d[0] = hip[0] - hx; d[1] = hip[1] - hy; d[2] = hip[2] - hz; }
  head(r, P);
  // (asked again about the same moment, they stay where they were)
  legDt = moving ? dt : still ? 1e-6 : 0;
  leg(r, 0, P.feet[0]); leg(r, 1, P.feet[1]);
  armIk(r, 0, P.arms[0]); armIk(r, 1, P.arms[1]);
  if (moving) { soften(r, 0, dt, P.arms[0].fixed); soften(r, 1, dt, P.arms[1].fixed); } else if (!(Math.abs(dt) <= 1e-5)) { r.slack.fill(0); r.slackV.fill(0); r.rawV.fill(0); for (let k = 0; k < 32; k++) r.raw[k] = r.lq[B.CLAV_L * 4 + k]; }
  // what a later blend needs to know: how everything was moving
  if (moving) {
    for (let i = 0; i < B.EYE_L; i++) turnRate(r.lq, was, i, dt, r.vel);
    r.vel[SHIFT] = clamp((r.wp[0] - x0) / dt, -3, 3); r.vel[SHIFT + 1] = clamp((r.wp[1] - y0) / dt, -3, 3); r.vel[SHIFT + 2] = clamp((r.wp[2] - z0) / dt, -3, 3);
  } else if (!(Math.abs(dt) <= 1e-5)) r.vel.fill(0);
  r.time = P.time; r.own = P.own; r.ax = r.sx = r.x; r.ay = r.sy = r.y; r.ayaw = r.yaw; r.since = NaN;
  return r;
}
/** Turn beyond what its speed led to, rad, at which an arm is taken to have jumped, and how quickly the difference is made up, 1/s. */
const JUMP = 0.3, CATCH_UP = 30;
/**
 * Arms solved for a place alone can jump: the elbow flips to the other side, a hand is asked for somewhere else between
 * two frames. The arm then goes on as it was moving and catches up within a few frames, as a real one would. Only the
 * solutions are compared, never what was made of them. A hand on something that must be met exactly (`fixed`) is left alone.
 */
function soften(r: Rig, s: 0 | 1, dt: number, fixed: boolean): void {
  const first = s ? B.CLAV_R : B.CLAV_L, { lq, slack, slackV, raw, rawV } = r;
  let live = false;
  for (let n = 0; n < 4; n++) {
    const i = first + n, k = s * 4 + n, o = k * 3, elbow = n === 2;
    // what was still owed dies away
    const e = Math.exp(-CATCH_UP * dt);
    for (let c = 0; c < 3; c++) { const x = slack[o + c], v = slackV[o + c] + CATCH_UP * x; slack[o + c] = (x + v * dt) * e; slackV[o + c] = (slackV[o + c] - CATCH_UP * v * dt) * e; }
    // from the new solution back to where the last one was heading
    if (elbow) { hinge(raw, k * 4, _bend); hinge(lq, i * 4, _goal); _turn[0] = _bend[0] - _goal[0]; _turn[1] = wrapAngle(_bend[1] - _goal[1]); _turn[2] = 0; }
    else { for (let c = 0; c < 4; c++) { _qa[c] = raw[k * 4 + c]; _qb[c] = lq[i * 4 + c]; } turnRate(_qa, _qb, 0, 1, _turn, 40); }
    const gx = _turn[0] + rawV[o] * dt, gy = _turn[1] + rawV[o + 1] * dt, gz = _turn[2] + rawV[o + 2] * dt, jumped = Math.hypot(gx, gy, gz) > JUMP;
    for (let c = 0; c < 3; c++) rawV[o + c] = jumped ? 0 : -_turn[c] / dt;
    for (let c = 0; c < 4; c++) raw[k * 4 + c] = lq[i * 4 + c];
    if (fixed) { slack[o] = slack[o + 1] = slack[o + 2] = slackV[o] = slackV[o + 1] = slackV[o + 2] = 0; continue; }
    if (jumped) {
      if (elbow) { slack[o] += gx; slack[o + 1] += gy; }
      else {
        const u = Math.hypot(slack[o], slack[o + 1], slack[o + 2]), g = Math.hypot(gx, gy, gz);
        if (u > 1e-5) axisAngle(_qa, 0, slack[o] / u, slack[o + 1] / u, slack[o + 2] / u, u); else { _qa[0] = _qa[1] = _qa[2] = 0; _qa[3] = 1; }
        axisAngle(_qb, 0, gx / g, gy / g, gz / g, g); mul(_qa, 0, _qb, 0, _qa, 0);
        _qb[0] = _qb[1] = _qb[2] = 0; _qb[3] = 1; turnRate(_qa, _qb, 0, 1, _turn, 40);
        for (let c = 0; c < 3; c++) slack[o + c] = _turn[c];
      }
    }
    const w = Math.hypot(slack[o], slack[o + 1], slack[o + 2]);
    if (w < 1e-4) continue;
    live = true;
    if (elbow) { setHinge(lq, i * 4, clamp(_goal[0] + slack[o], 0, 2.65), _goal[1] + slack[o + 1]); continue; }
    axisAngle(T, 0, slack[o] / w, slack[o + 1] / w, slack[o + 2] / w, w);
    mul(T, 0, lq, i * 4, lq, i * 4);
  }
  if (!live) return;
  for (let n = 0; n < 4; n++) fk(r, first + n);
  for (let i = 0; i < 3; i++) fk(r, (s ? B.GRIP_R : B.GRIP_L) + i);
}
const _qa = new Float32Array(4), _qb = new Float32Array(4);
const _turn = new Float32Array(3);
/** where the pelvis' own speed is kept in `Rig.vel` */
const SHIFT = BONE_COUNT * 3;

/** Rotation vector per second that takes bone i of `b` to its place in `a`, limited to what a body can do. */
function turnRate(a: Q, b: Q, i: number, dt: number, out: Float32Array, most = 14): void {
  const o = i * 4, ax = a[o], ay = a[o + 1], az = a[o + 2], aw = a[o + 3], bx = -b[o], by = -b[o + 1], bz = -b[o + 2], bw = b[o + 3];
  let x = aw * bx + ax * bw + ay * bz - az * by, y = aw * by - ax * bz + ay * bw + az * bx, z = aw * bz + ax * by - ay * bx + az * bw, w = aw * bw - ax * bx - ay * by - az * bz;
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const s = Math.hypot(x, y, z), a2 = s > 1e-7 ? (2 * Math.atan2(s, w)) / s / dt : 0, rate = s * a2, k = rate > most ? (a2 * most) / rate : a2, p = out.length === 3 ? 0 : i * 3;
  out[p] = x * k; out[p + 1] = y * k; out[p + 2] = z * k;
}

/** An elbow only bends and rolls: those two angles from the rotation of a forearm, and back. */
function hinge(q: Q, i: number, out: Float32Array): void {
  let x = q[i], y = q[i + 1], z = q[i + 2], w = q[i + 3];
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const roll = Math.hypot(w, y) > 0.05 ? 2 * Math.atan2(y, w) : 2 * Math.atan2(z, x);
  out[0] = 2 * Math.atan2(Math.hypot(x, z), Math.hypot(w, y)); out[1] = wrapAngle(roll);
}
function setHinge(q: Q, i: number, bend: number, roll: number): void {
  const b = Math.sin(bend / 2), c = Math.cos(bend / 2), s = Math.sin(roll / 2), k = Math.cos(roll / 2);
  q[i] = b * k; q[i + 1] = c * s; q[i + 2] = b * s; q[i + 3] = c * k;
}
const _bend = new Float32Array(2), _goal = new Float32Array(2);

const _bf: [FootPose, FootPose] = [foot(), foot()];
/** Seconds over which the movement of the old pose dies away while the new one takes over. */
const CARRY = 0.085;
/** Metres between two poses beyond which they are not one movement. */
const APART = 0.9;
/** No blend is longer than this by the clock of the pose it leads to. */
const LONGEST = 0.42;

/**
 * Blends two solved rigs: the change from one action to the next. The old pose goes on moving as it was and slows down
 * while the new one takes over, so momentum carries through the change. Feet do not slide across: unless the new pose
 * carries on from where they stand (`own`), they step, one and then the other. A blend whose `k` nobody advances still
 * finishes by the clock of the new pose. With poses that have a clock, `a` keeps count of how far the blend has got.
 */
export function blendRig(a: Rig, b: Rig, k: number, out: Rig): Rig {
  // someone put down in another place starts afresh there: nobody is stretched across a gap
  if (Math.hypot(a.x - b.x, a.y - b.y) > APART) return copyRig(out, b);
  let gone = 0, part = k, before = 0;
  const timed = Number.isFinite(b.time);
  if (timed) {
    if (!Number.isFinite(a.since) || b.time < a.since) { a.since = b.time; a.done = 0; } else before = CARRY * (1 - Math.exp(-(a.time - a.since) / CARRY));
    gone = b.time - a.since;
    k = Math.max(k, smooth(0, LONGEST, gone));
    part = k >= 1 ? 1 : Math.max(0, (k - a.done) / (1 - a.done));
  }
  // Each call goes a share of the way that is left, by the shortest turn from where the last one got to: the goal may
  // move as it likes without a limb ever changing its mind about which way round to go.
  const drift = CARRY * (1 - Math.exp(-gone / CARRY)), more = drift - before;
  out.x = lerp(a.x, b.x, k); out.y = lerp(a.y, b.y, k); out.yaw = a.yaw + wrapAngle(b.yaw - a.yaw) * part; out.scale = lerp(a.scale, b.scale, k);
  for (let i = 0; i < BONE_COUNT; i++) {
    const j = i * 4;
    if (i === B.FARM_L || i === B.FARM_R) {
      hinge(a.lq, j, _bend); hinge(b.lq, j, _goal);
      setHinge(out.lq, j, lerp(Math.max(0, _bend[0] + a.vel[i * 3] * more), _goal[0], part), _bend[1] + wrapAngle(_goal[1] - _bend[1]) * part);
      continue;
    }
    let q0 = a.lq[j], q1 = a.lq[j + 1], q2 = a.lq[j + 2], q3 = a.lq[j + 3];
    const wx = a.vel[i * 3], wy = a.vel[i * 3 + 1], wz = a.vel[i * 3 + 2], w = Math.hypot(wx, wy, wz) * more;
    if (w > 1e-5) {
      const s = (Math.sin(w / 2) / w) * more, x = wx * s, y = wy * s, z = wz * s, c = Math.cos(w / 2);
      const n0 = c * q0 + x * q3 + y * q2 - z * q1, n1 = c * q1 - x * q2 + y * q3 + z * q0, n2 = c * q2 + x * q1 - y * q0 + z * q3, n3 = c * q3 - x * q0 - y * q1 - z * q2;
      q0 = n0; q1 = n1; q2 = n2; q3 = n3;
    }
    const d = q0 * b.lq[j] + q1 * b.lq[j + 1] + q2 * b.lq[j + 2] + q3 * b.lq[j + 3], near = Math.abs(d);
    let h = 1 - part, s = part;
    if (near < 0.95) { const th = Math.acos(Math.max(near, 0.001)), n = 1 / Math.sin(th); h = Math.sin(h * th) * n; s = Math.sin(part * th) * n; }
    if (d < 0) s = -s;
    q0 = q0 * h + b.lq[j] * s; q1 = q1 * h + b.lq[j + 1] * s; q2 = q2 * h + b.lq[j + 2] * s; q3 = q3 * h + b.lq[j + 3] * s;
    const l = 1 / (Math.hypot(q0, q1, q2, q3) || 1);
    out.lq[j] = q0 * l; out.lq[j + 1] = q1 * l; out.lq[j + 2] = q2 * l; out.lq[j + 3] = q3 * l;
  }
  for (let c = 0; c < 3; c++) hip[c] = lerp(a.wp[c] + a.vel[SHIFT + c] * drift, b.wp[c], k);
  for (let c = 0; c < 4; c++) out.wq[c] = out.lq[c];
  // the feet, on the ground: where they stood, unless the rig has been moved somewhere else since
  const mx = a.x - a.sx, my = a.y - a.sy;
  if (mx * mx + my * my > APART * APART / 4) { a.ax += mx; a.ay += my; }
  a.sx = a.x; a.sy = a.y;
  const sx = a.ax, sy = a.ay;
  for (let s = 0; s < 2; s++) {
    const F = _bf[s], o = s * FOOT, cb = Math.cos(b.yaw), sb = Math.sin(b.yaw), f = b.feet;
    const bx = b.x + f[o] * cb - f[o + 1] * sb, by = b.y + f[o] * sb + f[o + 1] * cb, bh = b.yaw + f[o + 3];
    if (b.own || k >= 1) { setFoot(F, bx, by, bh, f[o + 2], f[o + 4], f[o + 6] > 0, f[o + 5]); continue; }
    const ca = Math.cos(a.ayaw), sa = Math.sin(a.ayaw), g = a.feet, fx = sx + g[o] * ca - g[o + 1] * sa, fy = sy + g[o] * sa + g[o + 1] * ca, far = Math.hypot(bx - fx, by - fy);
    const u = s ? smooth(0.3, 1, k) : smooth(0, 0.7, k), lift = far > 0.015 ? Math.sin(Math.PI * u) * Math.min(0.11, 0.02 + far * 0.22) : 0;
    setFoot(F, lerp(fx, bx, u), lerp(fy, by, u), a.ayaw + g[o + 3] + wrapAngle(bh - a.ayaw - g[o + 3]) * u, lerp(g[o + 2], f[o + 2], u) + lift, lerp(g[o + 4], f[o + 4], u) + lift * 2, u > 0.93 ? f[o + 6] > 0 : lift < 0.012 && g[o + 6] > 0 && Math.hypot(fx - out.x, fy - out.y) < 0.5 * out.scale, lerp(g[o + 5], f[o + 5], u));
  }
  // the hips go down and come up no faster than legs can take them, wherever the feet have got to
  const dt = timed ? b.time - out.time : 0;
  if (dt > 1e-5 && dt < 0.12) { out.floor = out.wp[1] - SINKS * dt; hip[1] = Math.min(hip[1], out.wp[1] + RISES * dt); } else out.floor = -1e9;
  // the knees come round from where they pointed to where the new pose has them
  for (let s = 0; s < 2; s++) { const o = s * 3, g = a.knees, n = b.knees; if (n[o] * n[o] + n[o + 1] * n[o + 1] + n[o + 2] * n[o + 2] > 0.5) aimKnee(_bf[s], lerp(g[o], n[o], k), lerp(g[o + 1], n[o + 1], k), lerp(g[o + 2], n[o + 2], k)); }
  sink(out, _bf, hip);
  for (let c = 0; c < 3; c++) out.wp[c] = hip[c];
  for (let i = 1; i < BONE_COUNT; i++) fk(out, i);
  legDt = timed && b.time > out.time && b.time - out.time < 0.12 ? b.time - out.time : 0;
  leg(out, 0, _bf[0]); leg(out, 1, _bf[1]);
  const left = Math.exp(-gone / CARRY) * (1 - k);
  for (let i = 0; i < out.vel.length; i++) out.vel[i] = a.vel[i] * left + b.vel[i] * k;
  if (timed && a !== out) { a.lq.set(out.lq); a.yaw = out.yaw; a.done = k; a.time = b.time; }
  out.time = b.time; out.own = b.own; out.ax = out.sx = out.x; out.ay = out.sy = out.y; out.ayaw = out.yaw; out.since = NaN;
  return out;
}
export function copyRig(d: Rig, s: Rig): Rig {
  d.x = s.x; d.y = s.y; d.yaw = s.yaw; d.scale = s.scale;
  d.lq.set(s.lq); d.wq.set(s.wq); d.wp.set(s.wp);
  d.feet.set(s.feet); d.knees.set(s.knees); d.elbows.set(s.elbows); d.vel.set(s.vel); d.time = s.time; d.own = s.own; d.ax = s.x; d.ay = s.y; d.ayaw = s.yaw; d.sx = s.x; d.sy = s.y; d.since = NaN;
  if (Number.isFinite(s.heldT)) { d.tilt = s.tilt; d.held = s.held; d.heldT = s.heldT; }
  return d;
}

/** Where a solved foot stands on the ground, pitch frame: x, y, height of the sole, heading, pitch, knee, planted. */
export function footOn(r: Rig, side: 0 | 1, out: FootPose): FootPose {
  const o = side * FOOT, c = Math.cos(r.yaw), s = Math.sin(r.yaw), f = r.feet;
  return setFoot(out, r.x + f[o] * c - f[o + 1] * s, r.y + f[o] * s + f[o + 1] * c, r.yaw + f[o + 3], f[o + 2], f[o + 4], f[o + 6] > 0, f[o + 5]);
}

// ---- a solved figure put right afterwards (see momentum.ts) -----------------------------------------------------------

/** The middle of the pelvis, pitch frame. */
export const hipsAt = (r: Rig, out: Vec3): Vec3 => toPitch(r, r.wp[0], r.wp[1], r.wp[2], out);
/** How fast a bone has turned about its joint since `last` (its `n`th entry, which is brought up to date), rad/s. An elbow has two numbers, bend and roll. */
export function swingOf(r: Rig, bone: number, last: Float32Array, n: number, dt: number, out: Float32Array): void {
  const o = n * 4, j = bone * 4;
  if (bone === B.FARM_L || bone === B.FARM_R) {
    hinge(r.lq, j, _goal);
    if (dt > 0) { out[0] = (_goal[0] - last[o]) / dt; out[1] = wrapAngle(_goal[1] - last[o + 1]) / dt; out[2] = 0; }
    last[o] = _goal[0]; last[o + 1] = _goal[1]; return;
  }
  if (dt > 0) { for (let c = 0; c < 4; c++) { _qa[c] = r.lq[j + c]; _qb[c] = last[o + c]; } turnRate(_qa, _qb, 0, dt, out, 400); }
  for (let c = 0; c < 4; c++) last[o + c] = r.lq[j + c];
}
/** Turns a bone about its joint by a rotation vector; an elbow by bend and roll, and never past straight. */
export function turnBone(r: Rig, bone: number, x: number, y: number, z: number): void {
  const a = Math.hypot(x, y, z), j = bone * 4; if (a < 2e-4) return;
  if (bone === B.FARM_L || bone === B.FARM_R) { hinge(r.lq, j, _goal); setHinge(r.lq, j, clamp(_goal[0] + x, 0, 2.65), _goal[1] + y); return; }
  axisAngle(T, 0, x / a, y / a, z / a, a); mul(T, 0, r.lq, j, r.lq, j);
}
/** Puts the hips somewhere else, and the legs from there to where the feet are wanted, `dt` after the knees pointed along `knees`. Everything above keeps its bends. */
export function reseat(r: Rig, x: number, y: number, z: number, feet: readonly [FootPose, FootPose], knees: Float32Array, dt: number): Rig {
  toRig(r, x, y, z, hip);
  for (let c = 0; c < 3; c++) r.wp[c] = hip[c];
  for (let c = 0; c < 4; c++) r.wq[c] = r.lq[c];
  for (let i = 1; i < BONE_COUNT; i++) fk(r, i);
  legDt = dt;
  for (const s of [0, 1] as const) { const k = s * 3, g = r.knees; if (g[k] ** 2 + g[k + 1] ** 2 + g[k + 2] ** 2 > 0.5) aimKnee(feet[s], g[k], g[k + 1], g[k + 2]); for (let c = 0; c < 3; c++) g[k + c] = knees[k + c]; leg(r, s, feet[s]); }
  knees.set(r.knees);
  return r;
}

// Shares of body mass and the points that stand for them (Winter's segment tables, the hands and feet folded in).
const MASS: readonly (readonly [number, number, number])[] = [
  [B.HIPS, B.SPINE1, 0.23], [B.SPINE1, B.NECK, 0.267], [B.HEAD, B.HEAD, 0.081], [B.UARM_L, B.FARM_L, 0.028], [B.FARM_L, B.HAND_L, 0.022], [B.UARM_R, B.FARM_R, 0.028], [B.FARM_R, B.HAND_R, 0.022],
  [B.THIGH_L, B.SHIN_L, 0.1], [B.SHIN_L, B.FOOT_L, 0.061], [B.THIGH_R, B.SHIN_R, 0.1], [B.SHIN_R, B.FOOT_R, 0.061],
];
const _c1: Vec3 = [0, 0, 0], _c2: Vec3 = [0, 0, 0];
/** Centre of mass, pitch frame. */
export function balance(r: Rig, out: Vec3): Vec3 {
  let x = 0, y = 0, z = 0;
  for (const [i, j, m] of MASS) { jointAt(r, i, _c1); jointAt(r, j, _c2); x += m * (_c1[0] + _c2[0]) * 0.5; y += m * (_c1[1] + _c2[1]) * 0.5; z += m * (_c1[2] + _c2[2]) * 0.5; }
  out[0] = x; out[1] = y; out[2] = z;
  return out;
}
