// The skeleton of a spectator and the solver that poses it: twenty-five joints plus ten helpers that turn half-way with a
// bending joint and keep shoulders, elbows, hips and knees from collapsing. Every body shape has its own proportions, so a
// child, a tall man and an old woman each reach their own knees and sit on their own seat.
//
// Frame: y up, facing +z, the person's left side +x, feet on y = 0. All rotations are measured from the shape's rest pose.
import type { Vec3 } from '../core/math.ts';

export const C = {
  HIPS: 0, SPINE: 1, CHEST: 2, NECK: 3, HEAD: 4, CLAV: 5, UARM: 6, FARM: 7, HAND: 8, FING: 9, TIP: 10, THUMB: 11,
  /** the right arm's bones follow the left arm's */ ARM: 7,
  THIGH: 19, SHIN: 20, FOOT: 21, /** and the right leg's the left leg's */ LEG: 3,
  XSHO: 25, XELB: 26, XWRI: 27, XHIP: 31, XKNE: 32,
} as const;
export const JOINTS = 25, BONES = 35;

export interface BodyShape {
  name: string; height: number; joints: Float32Array;
  /** left, right: wrist, direction of the fingers, direction of the thumb, direction of the palm */ hand: [Float32Array, Float32Array];
  eye: Vec3;
  /** centre of the skull and its depth front to back */ crown: [number, number, number, number];
}

export interface Leg { /** ankle */ x: number; y: number; z: number; /** + toes down */ pitch: number; /** + toes out to the left */ yaw: number; /** where the knee points */ kx: number; ky: number; kz: number }
export interface Arm {
  /** wrist */ x: number; y: number; z: number; /** where the elbow points */ ex: number; ey: number; ez: number;
  /** directions of the fingers and of the palm; unset, the hand follows the forearm */ held: boolean; fx: number; fy: number; fz: number; nx: number; ny: number; nz: number;
  /** 0 open, 1 fist */ grip: number;
}
export interface Stance {
  /** hip joint centre */ x: number; y: number; z: number;
  /** + turned left, + leaning forward, + bent to the right */ yaw: number; lean: number; bend: number;
  /** chest relative to the hips */ cyaw: number; clean: number; cbend: number;
  /** head relative to the body's front, not to the chest */ hyaw: number; hpitch: number; hroll: number;
  legs: [Leg, Leg]; arms: [Arm, Arm];
}
const leg = (): Leg => ({ x: 0, y: 0, z: 0, pitch: 0, yaw: 0, kx: 0, ky: 0, kz: 1 });
const arm = (): Arm => ({ x: 0, y: 0, z: 0, ex: 0, ey: -1, ez: -0.4, held: false, fx: 0, fy: 0, fz: 1, nx: 0, ny: -1, nz: 0, grip: 0.25 });
export const makeStance = (): Stance => ({ x: 0, y: 0.9, z: 0, yaw: 0, lean: 0, bend: 0, cyaw: 0, clean: 0, cbend: 0, hyaw: 0, hpitch: 0, hroll: 0, legs: [leg(), leg()], arms: [arm(), arm()] });
export function setLeg(l: Leg, x: number, y: number, z: number, kx = 0, ky = 0, kz = 1, pitch = 0, yaw = 0): void { l.x = x; l.y = y; l.z = z; l.kx = kx; l.ky = ky; l.kz = kz; l.pitch = pitch; l.yaw = yaw; }
export function setArm(a: Arm, x: number, y: number, z: number, ex: number, ey: number, ez: number, grip = 0.25): Arm { a.x = x; a.y = y; a.z = z; a.ex = ex; a.ey = ey; a.ez = ez; a.grip = grip; a.held = false; return a; }
export function setHand(a: Arm, fx: number, fy: number, fz: number, nx: number, ny: number, nz: number): void { a.held = true; a.fx = fx; a.fy = fy; a.fz = fz; a.nx = nx; a.ny = ny; a.nz = nz; }

type Q = Float32Array;
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function unit(v: Vec3): Vec3 { const l = Math.hypot(v[0], v[1], v[2]) || 1; v[0] /= l; v[1] /= l; v[2] /= l; return v; }
function cross(a: Vec3, b: Vec3, o: Vec3): Vec3 { const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0]; o[0] = x; o[1] = y; o[2] = z; return o; }
function mul(a: Q, i: number, b: Q, j: number, out: Q, o: number): void {
  const ax = a[i], ay = a[i + 1], az = a[i + 2], aw = a[i + 3], bx = b[j], by = b[j + 1], bz = b[j + 2], bw = b[j + 3];
  out[o] = aw * bx + ax * bw + ay * bz - az * by; out[o + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[o + 2] = aw * bz + ax * by - ay * bx + az * bw; out[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
}
/** Yaw about y, then lean about x (+ forward), then bend about z (+ to the right). */
function euler(q: Q, o: number, lean: number, yaw: number, bend: number): void {
  const c1 = Math.cos(lean / 2), s1 = Math.sin(lean / 2), c2 = Math.cos(yaw / 2), s2 = Math.sin(yaw / 2), c3 = Math.cos(bend / 2), s3 = Math.sin(bend / 2);
  q[o] = s1 * c2 * c3 + c1 * s2 * s3; q[o + 1] = c1 * s2 * c3 - s1 * c2 * s3; q[o + 2] = c1 * c2 * s3 - s1 * s2 * c3; q[o + 3] = c1 * c2 * c3 + s1 * s2 * s3;
}
function axis(q: Q, o: number, v: Vec3, a: number): void { const s = Math.sin(a / 2); q[o] = v[0] * s; q[o + 1] = v[1] * s; q[o + 2] = v[2] * s; q[o + 3] = Math.cos(a / 2); }
export function turn(q: Q, i: number, x: number, y: number, z: number, o: Vec3): Vec3 {
  const qx = q[i], qy = q[i + 1], qz = q[i + 2], qw = q[i + 3], tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  o[0] = x + qw * tx + qy * tz - qz * ty; o[1] = y + qw * ty + qz * tx - qx * tz; o[2] = z + qw * tz + qx * ty - qy * tx;
  return o;
}
function half(a: Q, i: number, b: Q, j: number, out: Q, o: number): void {
  const s = a[i] * b[j] + a[i + 1] * b[j + 1] + a[i + 2] * b[j + 2] + a[i + 3] * b[j + 3] < 0 ? -1 : 1;
  let l = 0;
  for (let k = 0; k < 4; k++) { const v = a[i + k] + b[j + k] * s; out[o + k] = v; l += v * v; }
  l = 1 / Math.sqrt(l || 1);
  for (let k = 0; k < 4; k++) out[o + k] *= l;
}
const X: Vec3 = [0, 0, 0], Y: Vec3 = [0, 0, 0], Z: Vec3 = [0, 0, 0], X0: Vec3 = [0, 0, 0], Y0: Vec3 = [0, 0, 0], Z0: Vec3 = [0, 0, 0];
/** The rotation that carries direction a0 to a and, as nearly as it can, h0 to h. */
function align(q: Q, o: number, a0: Vec3, h0: Vec3, a: Vec3, h: Vec3): void {
  X0[0] = a0[0]; X0[1] = a0[1]; X0[2] = a0[2]; unit(X0); cross(X0, h0, Z0); unit(Z0); cross(Z0, X0, Y0);
  X[0] = a[0]; X[1] = a[1]; X[2] = a[2]; unit(X); cross(X, h, Z);
  if (Math.hypot(Z[0], Z[1], Z[2]) < 1e-4) { cross(X, [0.3, 0.2, 0.93], Z); }
  unit(Z); cross(Z, X, Y);
  const m = (r: number, c: number): number => X[r] * X0[c] + Y[r] * Y0[c] + Z[r] * Z0[c];
  const a00 = m(0, 0), a11 = m(1, 1), a22 = m(2, 2), tr = a00 + a11 + a22;
  if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); q[o + 3] = 0.25 / s; q[o] = (m(2, 1) - m(1, 2)) * s; q[o + 1] = (m(0, 2) - m(2, 0)) * s; q[o + 2] = (m(1, 0) - m(0, 1)) * s; }
  else if (a00 > a11 && a00 > a22) { const s = 2 * Math.sqrt(1 + a00 - a11 - a22); q[o + 3] = (m(2, 1) - m(1, 2)) / s; q[o] = 0.25 * s; q[o + 1] = (m(0, 1) + m(1, 0)) / s; q[o + 2] = (m(0, 2) + m(2, 0)) / s; }
  else if (a11 > a22) { const s = 2 * Math.sqrt(1 + a11 - a00 - a22); q[o + 3] = (m(0, 2) - m(2, 0)) / s; q[o] = (m(0, 1) + m(1, 0)) / s; q[o + 1] = 0.25 * s; q[o + 2] = (m(1, 2) + m(2, 1)) / s; }
  else { const s = 2 * Math.sqrt(1 + a22 - a00 - a11); q[o + 3] = (m(1, 0) - m(0, 1)) / s; q[o] = (m(0, 2) + m(2, 0)) / s; q[o + 1] = (m(1, 2) + m(2, 1)) / s; q[o + 2] = 0.25 * s; }
}

const T = new Float32Array(4), U = new Float32Array(4), v: Vec3 = [0, 0, 0], d1: Vec3 = [0, 0, 0], d2: Vec3 = [0, 0, 0], h: Vec3 = [0, 0, 0], p0: Vec3 = [0, 0, 0];

/** One person's bones, posed. */
export class CrowdRig {
  readonly shape: BodyShape;
  /** rotations and joint positions of all bones, figure frame */ readonly q = new Float32Array(BONES * 4);
  readonly p = new Float32Array(BONES * 3);
  readonly thigh: number; readonly shin: number; readonly uarm: number; readonly farm: number;
  /** ankle above the sole */ readonly ankle: number;
  /** body size against an average adult */ readonly k: number;
  private readonly rest: Float32Array;
  private readonly d0: Vec3[][] = [];

  constructor(shape: BodyShape) {
    this.shape = shape; this.rest = shape.joints;
    const J = shape.joints, len = (a: number, b: number): number => Math.hypot(J[a * 3] - J[b * 3], J[a * 3 + 1] - J[b * 3 + 1], J[a * 3 + 2] - J[b * 3 + 2]);
    this.thigh = len(C.THIGH, C.SHIN); this.shin = len(C.SHIN, C.FOOT); this.uarm = len(C.UARM, C.FARM); this.farm = len(C.FARM, C.HAND);
    this.k = (this.thigh + this.shin) / 0.865; this.ankle = J[C.FOOT * 3 + 1] + 0.016;
    const dir = (a: number, b: number): Vec3 => unit([J[b * 3] - J[a * 3], J[b * 3 + 1] - J[a * 3 + 1], J[b * 3 + 2] - J[a * 3 + 2]]);
    for (let s = 0; s < 2; s++) {
      const L = s * C.LEG, A = s * C.ARM, t = dir(C.THIGH + L, C.SHIN + L), g = dir(C.SHIN + L, C.FOOT + L), u = dir(C.UARM + A, C.FARM + A), f = dir(C.FARM + A, C.HAND + A), e = unit(cross(u, f, [0, 0, 0]));
      this.d0.push([t, unit(cross(t, [0, 0, 1], [0, 0, 0])), g, unit(cross(g, [0, 0, 1], [0, 0, 0])), u, e, f]);
    }
  }
  joint(b: number, o: Vec3): Vec3 { o[0] = this.p[b * 3]; o[1] = this.p[b * 3 + 1]; o[2] = this.p[b * 3 + 2]; return o; }
  /** Hangs a joint on its parent. */
  private hang(b: number, parent: number): void {
    const J = this.rest, p = this.p;
    turn(this.q, parent * 4, J[b * 3] - J[parent * 3], J[b * 3 + 1] - J[parent * 3 + 1], J[b * 3 + 2] - J[parent * 3 + 2], v);
    p[b * 3] = p[parent * 3] + v[0]; p[b * 3 + 1] = p[parent * 3 + 1] + v[1]; p[b * 3 + 2] = p[parent * 3 + 2] + v[2];
  }
  private copyQ(to: number, from: number): void { for (let k = 0; k < 4; k++) this.q[to * 4 + k] = this.q[from * 4 + k]; }

  trunk(P: Stance): void {
    const { q, p } = this;
    euler(q, 0, P.lean, P.yaw, P.bend); p[0] = P.x; p[1] = P.y; p[2] = P.z;
    this.hang(C.SPINE, C.HIPS);
    euler(T, 0, P.clean * 0.5, P.cyaw * 0.35, P.cbend * 0.5); mul(q, 0, T, 0, q, C.SPINE * 4); this.hang(C.CHEST, C.SPINE);
    mul(q, C.SPINE * 4, T, 0, U, 0); euler(T, 0, P.clean * 0.5, P.cyaw * 0.65, P.cbend * 0.5); mul(q, C.SPINE * 4, T, 0, q, C.CHEST * 4);
    this.hang(C.NECK, C.CHEST);
    // the head is told where to face in the body's frame; the neck goes half of the way there
    euler(q, C.HEAD * 4, P.hpitch, P.hyaw, P.hroll);
    half(q, C.CHEST * 4, q, C.HEAD * 4, q, C.NECK * 4); this.hang(C.HEAD, C.NECK);
    for (let s = 0; s < 2; s++) { const c = C.CLAV + s * C.ARM; this.hang(c, C.CHEST); this.copyQ(c, C.CHEST); this.hang(c + 1, c); }
  }

  legs(P: Stance): void {
    const { q, p } = this;
    for (let s = 0; s < 2; s++) {
      const L = P.legs[s], th = C.THIGH + s * C.LEG, sh = th + 1, ft = th + 2, D0 = this.d0[s];
      this.hang(th, C.HIPS);
      d1[0] = L.x - p[th * 3]; d1[1] = L.y - p[th * 3 + 1]; d1[2] = L.z - p[th * 3 + 2];
      const D = Math.min(Math.max(Math.hypot(d1[0], d1[1], d1[2]), 0.12), (this.thigh + this.shin) * 0.9985); unit(d1);
      const cA = Math.max(-1, Math.min(1, (this.thigh * this.thigh + D * D - this.shin * this.shin) / (2 * this.thigh * D))), sA = Math.sqrt(1 - cA * cA);
      p0[0] = L.kx; p0[1] = L.ky; p0[2] = L.kz; const k = dot(p0, d1); p0[0] -= d1[0] * k; p0[1] -= d1[1] * k; p0[2] -= d1[2] * k; unit(p0);
      for (let c = 0; c < 3; c++) { v[c] = d1[c] * cA * this.thigh + p0[c] * sA * this.thigh; d2[c] = d1[c] * D - v[c]; }
      cross(d1, p0, h); unit(h);
      align(q, th * 4, D0[0], D0[1], v, h); align(q, sh * 4, D0[2], D0[3], d2, h);
      this.hang(sh, th); this.hang(ft, sh);
      euler(q, ft * 4, L.pitch, L.yaw, 0);
      this.assist(C.XHIP + s * 2, C.HIPS, th); this.assist(C.XKNE + s * 2, th, sh);
    }
  }

  arms(P: Stance): void {
    const { q, p } = this;
    for (let s = 0; s < 2; s++) {
      const A = P.arms[s], o = s * C.ARM, cl = C.CLAV + o, ua = cl + 1, fa = cl + 2, hd = cl + 3, D0 = this.d0[s], H = this.shape.hand[s], side = s ? -1 : 1;
      // the shoulder rises and swings with the arm
      d1[0] = A.x - p[ua * 3]; d1[1] = A.y - p[ua * 3 + 1]; d1[2] = A.z - p[ua * 3 + 2]; const far = Math.min(1, Math.hypot(d1[0], d1[1], d1[2]) / (this.uarm + this.farm)); unit(d1);
      const up = Math.max(0, Math.min(1, (d1[1] + 0.35) / 1.35)) * 0.5 * far, fwd = Math.max(-0.4, Math.min(1, d1[2])) * 0.3 * far;
      euler(T, 0, 0, -side * fwd, side * up); mul(q, C.CHEST * 4, T, 0, q, cl * 4); this.hang(ua, cl);
      d1[0] = A.x - p[ua * 3]; d1[1] = A.y - p[ua * 3 + 1]; d1[2] = A.z - p[ua * 3 + 2];
      const D = Math.min(Math.max(Math.hypot(d1[0], d1[1], d1[2]), 0.09), (this.uarm + this.farm) * 0.998); unit(d1);
      const cA = Math.max(-1, Math.min(1, (this.uarm * this.uarm + D * D - this.farm * this.farm) / (2 * this.uarm * D))), sA = Math.sqrt(1 - cA * cA);
      p0[0] = A.ex; p0[1] = A.ey; p0[2] = A.ez; const k = dot(p0, d1); p0[0] -= d1[0] * k; p0[1] -= d1[1] * k; p0[2] -= d1[2] * k; unit(p0);
      for (let c = 0; c < 3; c++) { v[c] = d1[c] * cA * this.uarm + p0[c] * sA * this.uarm; d2[c] = d1[c] * D - v[c]; }
      cross(p0, d1, h); unit(h);
      align(q, ua * 4, D0[4], D0[5], v, h); align(q, fa * 4, D0[6], D0[5], d2, h);
      this.hang(fa, ua); this.hang(hd, fa);
      if (A.held) {
        align(q, hd * 4, [H[3], H[4], H[5]], [H[9], H[10], H[11]], [A.fx, A.fy, A.fz], [A.nx, A.ny, A.nz]);
        // half of the hand's roll happens along the forearm
        unit(d2);
        const w = q[fa * 4 + 3] * q[hd * 4 + 3] + q[fa * 4] * q[hd * 4] + q[fa * 4 + 1] * q[hd * 4 + 1] + q[fa * 4 + 2] * q[hd * 4 + 2];
        T[0] = -q[fa * 4]; T[1] = -q[fa * 4 + 1]; T[2] = -q[fa * 4 + 2]; T[3] = q[fa * 4 + 3]; mul(q, hd * 4, T, 0, U, 0);
        let roll = 2 * Math.atan2(U[0] * d2[0] + U[1] * d2[1] + U[2] * d2[2], w); if (roll > Math.PI) roll -= 2 * Math.PI; if (roll < -Math.PI) roll += 2 * Math.PI;
        axis(T, 0, d2, Math.max(-1.9, Math.min(1.9, roll)) * 0.5); mul(T, 0, q, fa * 4, U, 0); for (let c = 0; c < 4; c++) q[fa * 4 + c] = U[c];
      } else this.copyQ(hd, fa);
      // fingers fold towards the palm
      cross([H[3], H[4], H[5]], [H[9], H[10], H[11]], h); unit(h);
      axis(T, 0, h, A.grip * 1.25); mul(q, hd * 4, T, 0, q, (hd + 1) * 4); this.hang(hd + 1, hd);
      axis(T, 0, h, 0.12 + A.grip * 1.4); mul(q, (hd + 1) * 4, T, 0, q, (hd + 2) * 4); this.hang(hd + 2, hd + 1);
      // and the thumb comes round over them
      axis(T, 0, [H[3], H[4], H[5]], (s ? 1 : -1) * A.grip * 1.0); mul(q, hd * 4, T, 0, U, 0);
      cross([H[6], H[7], H[8]], [H[3], H[4], H[5]], h); unit(h); axis(T, 0, h, A.grip * 0.75); mul(U, 0, T, 0, q, (hd + 3) * 4); this.hang(hd + 3, hd);
      this.assist(C.XSHO + s * 3, C.CHEST, ua); this.assist(C.XELB + s * 3, ua, fa); this.assist(C.XWRI + s * 3, fa, hd);
    }
  }
  private assist(b: number, from: number, to: number): void { half(this.q, from * 4, this.q, to * 4, this.q, b * 4); for (let c = 0; c < 3; c++) this.p[b * 3 + c] = this.p[to * 3 + c]; }
}
