// Ball flight, and the collisions of the ball with bat, pads, body and stumps. Pure maths: no DOM, no renderer, so whole
// matches can be simulated in Node. The air is in aero.ts and wind.ts, the ground in ground-contact.ts, the bat's inner life in
// bat-impact.ts; this file joins them and hands on their names.
//
// Frame ("pitch frame", metres): origin on the turf at the striker's middle stump, +x down the pitch towards the bowler,
// +y across, +z up. A right-hander's off side is -y. Everything runs on a fixed 960 Hz step and allocates nothing per
// step. A 160 km/h ball moves 4.6 cm in a step, and every contact is resolved by an exact time-of-impact test on the
// swept segment, so nothing tunnels at any speed or step.
//
// Forces: gravity; drag; Magnus lift from spin; swing as a side force across the line of flight, set by the seam angle, the
// speed, the age of the ball and which side has been polished. All but gravity act on the speed through the air, wind included.
import { smooth, sign } from '../core/math.ts';
import type { Quat, Vec3 } from '../core/math.ts';
import { K_AIR, dragCoefficient, liftSlope, reverseCoefficient, swingCoefficient } from './aero.ts';
import type { Wind } from './aero.ts';
import { BODY, ballRestitution, batEffectiveMass, batFeel, bladeRestitution, compression, contactTime, peakForce } from './bat-impact.ts';
import type { Feel } from './bat-impact.ts';
import { AIR, BALL, G, INERTIA, PITCH, STEP } from './constants.ts';
import { createGroundHit, groundContact, onStrip, rollBall } from './ground-contact.ts';
import type { GroundHit } from './ground-contact.ts';

export { AIR, BALL, G, KMH, PITCH, STEP } from './constants.ts';
export { SURFACE, onStrip } from './ground-contact.ts';
export type { GroundHit } from './ground-contact.ts';
export { reverseCoefficient, swingCoefficient } from './aero.ts';
export { batEffectiveMass, bladeRestitution, peakForce } from './bat-impact.ts';
export type { Wind } from './aero.ts';

const R = BALL.radius;
const GRIP = 1 / (1 + 1 / INERTIA);

/** What a landing spot does to the ball. Filled in place by `SurfaceEnv.sample`; the last three start at 0 and may be left alone. */
export interface SurfaceSample {
  /** multiplier on restitution */ e: number;
  /** multiplier on friction */ mu: number;
  /** multiplier on movement off the seam */ seam: number;
  /** lateral velocity added by a crack or a footmark, m/s */ kick: number;
  /** firmer (+) or looser (-) than the rest of the strip */ firm?: number;
  /** loose dry soil and standing moisture there, 0..1: for what flies up */ dust?: number; damp?: number;
}

/** The playing surface and the air as the ball meets them. Every field has a neutral default. */
export interface SurfaceEnv {
  bounceScale?: number;
  gripScale?: number;
  seamScale?: number;
  /** multiplier on rolling resistance: above 1 is a slow outfield */
  outfieldScale?: number;
  rho?: number;
  /** firmness of the strip, 0..1; judged from bounceScale when absent */
  firm?: number;
  /** water on the outfield, 0..1: skids the first bounce, holds the roll up; judged from outfieldScale when absent */
  dew?: number;
  /** moving air in the caller's frame */
  wind?: Wind;
  sample?(x: number, y: number, out: SurfaceSample): void;
  /** ground height away from the level field (the grass bank) */
  ground?(x: number, y: number): number;
}

export interface Contact {
  /** 0 none, 1 blade, 2 handle or glove */ kind: number;
  t: number; x: number; y: number; z: number;
  nx: number; ny: number; nz: number;
  /** distance down the bat from the grip, and across the face, metres */ along: number; across: number;
  /** 1 face, -1 back, 2 edge, 3 handle/glove */ face: number;
  /** restitution of the spot struck, as it would be at a standard 30 m/s: 0.5 is the middle of the bat */ e: number;
  batSpeed: number; inSpeed: number; outSpeed: number;
  /** speed of ball onto bat along the face normal, m/s */ closing: number;
  /** time on the bat, s; how far the ball was squashed, m; greatest force, N */ duration: number; squash: number; force: number;
  /** 0 out of the middle to 1 numbing; energy left ringing in the bat, J; twist of the blade in the grip, rad/s */ sting: number; vibration: number; twist: number;
  /** spin the ball left with, rad/s */ spin: number;
}

export interface BallState {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  /** spin, rad/s */ wx: number; wy: number; wz: number;
  /** seam angle to the line of flight, rad: positive moves a conventional ball towards +y */ seam: number;
  /** lateral speed taken off the seam at the first bounce, m/s */ seamDev: number;
  /** strength of conventional swing for this delivery */ conv: number;
  /** share of the side force that is reverse swing, 0..1 */ rev: number;
  /** side of the ball that is polished: +1 faces +y, -1 faces -y */ shiny: number;
  /** 0 swings from the hand, 1 swings only at the end */ late: number;
  /** wear of the leather, 0 new and lacquered to 1 ragged */ rough: number;
  /** how far the seam rocks about its line, rad, how fast, rad/s, and where it was in the swing of it at release */ wobble: number; wobbleRate: number; wobblePhase: number;
  /** what meets the turf when it pitches: 0 plain leather to 1 the seam. Only felt with a seamDev: a batter expects neither */ seamHit: number;
  bounces: number; rolling: boolean; hitBat: boolean; hitPad: boolean;
  /** has touched the ground since it was bowled (unlike `bounces`, never set back) */ pitched: boolean;
  /** time since release, s */ t: number;
  bounceX: number; bounceY: number; bounceT: number;
  contact: Contact;
  /** the last meeting with the ground */ ground: GroundHit;
}

export function createContact(): Contact {
  return {
    kind: 0, t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, along: 0, across: 0, face: 0, e: 0, batSpeed: 0, inSpeed: 0, outSpeed: 0,
    closing: 0, duration: 0, squash: 0, force: 0, sting: 0, vibration: 0, twist: 0, spin: 0,
  };
}

export function createBall(): BallState {
  return {
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0,
    seam: 0, seamDev: 0, conv: 1, rev: 0, shiny: 1, late: 0, rough: 0, wobble: 0, wobbleRate: 0, wobblePhase: 0, seamHit: 0.5,
    bounces: 0, rolling: false, hitBat: false, hitPad: false, pitched: false, t: 0,
    bounceX: NaN, bounceY: NaN, bounceT: NaN,
    contact: createContact(), ground: createGroundHit(),
  };
}

/** Copies everything but the records of what it last struck. */
export function copyBall(d: BallState, s: BallState): BallState {
  d.x = s.x; d.y = s.y; d.z = s.z; d.vx = s.vx; d.vy = s.vy; d.vz = s.vz; d.wx = s.wx; d.wy = s.wy; d.wz = s.wz;
  d.seam = s.seam; d.seamDev = s.seamDev; d.conv = s.conv; d.rev = s.rev; d.shiny = s.shiny; d.late = s.late; d.rough = s.rough;
  d.wobble = s.wobble; d.wobbleRate = s.wobbleRate; d.wobblePhase = s.wobblePhase; d.seamHit = s.seamHit;
  d.bounces = s.bounces; d.rolling = s.rolling; d.hitBat = s.hitBat; d.hitPad = s.hitPad; d.pitched = s.pitched; d.t = s.t;
  d.bounceX = s.bounceX; d.bounceY = s.bounceY; d.bounceT = s.bounceT;
  return d;
}

/** Puts a ball at the hand with a velocity and spin, everything else reset to a fresh delivery. */
export function launchBall(s: BallState, p: ArrayLike<number>, v: ArrayLike<number>, w: ArrayLike<number> = ZERO, seam = 0): BallState {
  s.x = p[0]; s.y = p[1]; s.z = p[2]; s.vx = v[0]; s.vy = v[1]; s.vz = v[2]; s.wx = w[0]; s.wy = w[1]; s.wz = w[2];
  s.seam = seam; s.seamDev = 0; s.conv = 1; s.rev = 0; s.shiny = seam > 0 ? -1 : 1; s.late = 0; s.rough = 0;
  s.wobble = 0; s.wobbleRate = 0; s.wobblePhase = 0; s.seamHit = 0.5;
  s.bounces = 0; s.rolling = false; s.hitBat = false; s.hitPad = false; s.pitched = false; s.t = 0;
  s.bounceX = NaN; s.bounceY = NaN; s.bounceT = NaN;
  s.contact.kind = 0; s.contact.face = 0;
  return s;
}
const ZERO = [0, 0, 0] as const;

export function speedOf(s: { vx: number; vy: number; vz: number }): number { return Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz); }

/** metres through the air in which spin falls to a third, as measured on baseballs */
const SPIN_FADES = 1200;
const _a = new Float64Array(3), _w = new Float64Array(3);

/** Acceleration from gravity, drag, Magnus lift and swing at the current state, into _a. */
function airAccel(s: BallState, rho: number, wind: Wind | undefined): void {
  let ux = s.vx, uy = s.vy, uz = s.vz;
  if (wind) { wind.at(s, _w); ux -= _w[0]; uy -= _w[1]; uz -= _w[2]; }
  const v = Math.sqrt(ux * ux + uy * uy + uz * uz), kd = K_AIR * rho * dragCoefficient(v, s.rough) * v;
  let ax = -kd * ux, ay = -kd * uy, az = -kd * uz - G;
  const mx = s.wy * uz - s.wz * uy, my = s.wz * ux - s.wx * uz, mz = s.wx * uy - s.wy * ux, m = Math.sqrt(mx * mx + my * my + mz * mz);
  if (m > 1e-3) { const k = K_AIR * rho * R * liftSlope((R * m) / (v * v + 1)); ax += k * mx; ay += k * my; az += k * mz; }
  if (!s.pitched && !s.hitBat && !s.hitPad && (s.seam !== 0 || s.wobble !== 0) && v > 1) {
    const h = Math.sqrt(ux * ux + uy * uy);
    if (h > 1e-3) {
      const seam = s.wobble !== 0 ? s.seam + s.wobble * Math.sin(s.wobbleRate * s.t + s.wobblePhase) : s.seam;
      let cs = swingCoefficient(seam, v, s.rough) * s.conv * (1 - s.rev);
      if (s.rev > 0) cs += reverseCoefficient(seam, v, s.shiny) * s.rev;
      if (s.late > 0) cs *= 1 - s.late + s.late * 3.6 * smooth(0.06, 0.4, s.t);
      // across the line of flight in the horizontal plane; positive is +y for a ball travelling towards the striker
      const k = (K_AIR * rho * cs * v * v) / h;
      ax += k * uy;
      ay -= k * ux;
    }
  }
  _a[0] = ax; _a[1] = ay; _a[2] = az;
}

/** One fixed step of h seconds. Returns true if the ball struck the ground during it. */
export function stepBall(s: BallState, h: number, env: SurfaceEnv | null = null): boolean {
  const rho = env?.rho ?? AIR.rho, wind = env?.wind;
  if (s.rolling) { rollBall(s, h, env, rho); return false; }
  // midpoint step: second order in the dominant terms
  const ox = s.vx, oy = s.vy, oz = s.vz;
  airAccel(s, rho, wind);
  s.vx = ox + _a[0] * h * 0.5; s.vy = oy + _a[1] * h * 0.5; s.vz = oz + _a[2] * h * 0.5;
  airAccel(s, rho, wind);
  s.vx = ox + _a[0] * h; s.vy = oy + _a[1] * h; s.vz = oz + _a[2] * h;
  const z0 = s.z, nz = z0 + (oz + s.vz) * 0.5 * h, base = env?.ground ? env.ground(s.x, s.y) : 0, floor = R + base;
  if (nz <= floor && (s.vz < 0 || base !== 0)) {
    // time of impact inside the step
    const f = z0 > floor ? Math.max(0, Math.min(1, (z0 - floor) / Math.max(1e-9, z0 - nz))) : 0;
    s.x += (ox + s.vx) * 0.5 * h * f; s.y += (oy + s.vy) * 0.5 * h * f; s.z = floor;
    s.t += h * f;
    let gx = 0, gy = 0;
    if (base !== 0 && env?.ground) { gx = (env.ground(s.x + 0.15, s.y) - env.ground(s.x - 0.15, s.y)) / 0.3; gy = (env.ground(s.x, s.y + 0.15) - env.ground(s.x, s.y - 0.15)) / 0.3; }
    // skimming away from a bank it has just climbed: nothing to strike
    if (base !== 0 && s.vz - gx * s.vx - gy * s.vy >= 0) { const rest = h * (1 - f); s.x += s.vx * rest; s.y += s.vy * rest; s.z = floor + Math.max(0, s.vz * rest); s.t += rest; return false; }
    groundContact(s, env, gx, gy);
    const rest = h * (1 - f);
    s.x += s.vx * rest; s.y += s.vy * rest; s.z = floor + Math.max(0, s.vz * rest);
    s.t += rest;
    return true;
  }
  s.x += (ox + s.vx) * 0.5 * h; s.y += (oy + s.vy) * 0.5 * h; s.z = nz;
  // the air rubs a little of the spin away: next to nothing on its way to the bat, a tenth of it in a ball hit into the clouds
  const keep = 1 - (h * Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz)) / SPIN_FADES;
  s.wx *= keep; s.wy *= keep; s.wz *= keep;
  s.t += h;
  return false;
}

// ---------------------------------------------------------------------------------------------------------------------
// Release solver: the launch velocity of a given speed that pitches the ball on a chosen spot under the full model.

/** Everything about a release except where it is aimed. */
export interface Release {
  /** ball in the hand, pitch frame */ p: ArrayLike<number>;
  /** m/s */ speed: number;
  /** rad/s */ spin: ArrayLike<number>;
  seam: number; conv: number; rev: number; shiny: number; late: number;
  rho: number;
  /** wear of the leather, and the rocking of the seam: as in BallState */ rough?: number; wobble?: number; wobbleRate?: number; wobblePhase?: number;
  /** the bowler allows for the breeze he can feel */ wind?: Wind;
}
export function makeRelease(p: ArrayLike<number>, speed: number, spin: ArrayLike<number> = ZERO, seam = 0): Release {
  return { p, speed, spin, seam, conv: 1, rev: 0, shiny: seam > 0 ? -1 : 1, late: 0, rho: AIR.rho };
}

export interface Landing { x: number; y: number; t: number; v: number; hit: boolean }
const _sim = createBall();
const _env: SurfaceEnv = {};

/** Flies a release with velocity `vel` to its first bounce. */
export function flyToBounce(rel: Release, vel: ArrayLike<number>, out: Landing, maxT = 3, h = STEP): Landing {
  const s = launchBall(_sim, rel.p, vel, rel.spin, rel.seam);
  s.conv = rel.conv; s.rev = rel.rev; s.shiny = rel.shiny; s.late = rel.late;
  s.rough = rel.rough ?? 0; s.wobble = rel.wobble ?? 0; s.wobbleRate = rel.wobbleRate ?? 0; s.wobblePhase = rel.wobblePhase ?? 0;
  _env.rho = rel.rho; _env.wind = rel.wind;
  out.hit = false;
  while (s.t < maxT) {
    if (stepBall(s, h, _env)) { out.hit = true; break; }
    if (s.x < -4) break;
  }
  if (out.hit) { out.x = s.bounceX; out.y = s.bounceY; out.t = s.bounceT; } else { out.x = s.x; out.y = s.y; out.t = s.t; }
  out.v = speedOf(s);
  return out;
}

const _r0: Landing = { x: 0, y: 0, t: 0, v: 0, hit: false }, _r1: Landing = { x: 0, y: 0, t: 0, v: 0, hit: false };

/**
 * Launch velocity from `rel.p` of magnitude `rel.speed` that pitches at (tx, ty). Newton iteration on elevation and
 * azimuth with the flight model itself as the function. Writes `out` and returns the time to the bounce, NaN if it fails.
 */
export function solveRelease(rel: Release, tx: number, ty: number, out: Vec3): number {
  const dx = tx - rel.p[0], dy = ty - rel.p[1], dist = Math.hypot(dx, dy), speed = rel.speed;
  const az0 = Math.atan2(dy, dx), ca = Math.cos(az0), sa = Math.sin(az0);
  let az = az0, el = Math.atan2(-rel.p[2] + 0.5 * G * (dist / speed) ** 2, dist);
  const aim = (e: number, a: number): void => {
    const c = Math.cos(e);
    out[0] = speed * c * Math.cos(a); out[1] = speed * c * Math.sin(a); out[2] = speed * Math.sin(e);
  };
  let t = NaN;
  for (let it = 0; it < 14; it++) {
    aim(el, az); flyToBounce(rel, out, _r0);
    t = _r0.t;
    const ex = _r0.x - tx, ey = _r0.y - ty, along = ex * ca + ey * sa, across = -ex * sa + ey * ca;
    if (Math.abs(along) < 0.006 && Math.abs(across) < 0.006) break;
    const d = 2e-4;
    aim(el + d, az); flyToBounce(rel, out, _r1);
    const dAl = ((_r1.x - _r0.x) * ca + (_r1.y - _r0.y) * sa) / d;
    aim(el, az + d); flyToBounce(rel, out, _r1);
    const dAz = (-(_r1.x - _r0.x) * sa + (_r1.y - _r0.y) * ca) / d;
    if (Math.abs(dAl) > 1e-6) el -= Math.max(-0.08, Math.min(0.08, along / dAl));
    if (Math.abs(dAz) > 1e-6) az -= Math.max(-0.08, Math.min(0.08, across / dAz));
  }
  aim(el, az);
  return t;
}

// ---------------------------------------------------------------------------------------------------------------------
// Bat. Local frame: origin at the grip between the hands, +y down the bat towards the toe, +z out of the face, +x across
// it. The blade is a box with rounded edges, the handle (and the gloves on it) a thin box.

export const BAT = {
  length: 0.86, handleTop: -0.13, bladeTop: 0.17, toe: 0.73,
  halfWidth: 0.054, face: 0.016, back: -0.034, handleR: 0.017,
  /** grip to the middle of the sweet spot */ sweet: 0.56,
  mass: BODY.mass,
} as const;

/** Position of the grip and orientation of the bat (or of anything rigid) in the pitch frame. */
export interface Pose { p: Vec3; q: Quat }
export function makePose(): Pose { return { p: [0, 0, 0], q: [0, 0, 0, 1] }; }
export function copyPose(d: Pose, s: Pose): Pose {
  d.p[0] = s.p[0]; d.p[1] = s.p[1]; d.p[2] = s.p[2];
  d.q[0] = s.q[0]; d.q[1] = s.q[1]; d.q[2] = s.q[2]; d.q[3] = s.q[3];
  return d;
}

export function qRotate(q: Quat, x: number, y: number, z: number, out: Vec3): Vec3 {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + qy * tz - qz * ty;
  out[1] = y + qw * ty + qz * tx - qx * tz;
  out[2] = z + qw * tz + qx * ty - qy * tx;
  return out;
}
export function qUnrotate(q: Quat, x: number, y: number, z: number, out: Vec3): Vec3 {
  _qc[0] = -q[0]; _qc[1] = -q[1]; _qc[2] = -q[2]; _qc[3] = q[3];
  return qRotate(_qc, x, y, z, out);
}
const _qc: Quat = [0, 0, 0, 1];

export function qSlerp(a: Quat, b: Quat, t: number, out: Quat): Quat {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let k0 = 1 - t, k1 = t;
  if (cos < 0.9995) {
    const th = Math.acos(cos), sn = Math.sin(th);
    k0 = Math.sin((1 - t) * th) / sn; k1 = Math.sin(t * th) / sn;
  }
  const x = a[0] * k0 + bx * k1, y = a[1] * k0 + by * k1, z = a[2] * k0 + bz * k1, w = a[3] * k0 + bw * k1;
  const l = Math.sqrt(x * x + y * y + z * z + w * w) || 1;
  out[0] = x / l; out[1] = y / l; out[2] = z / l; out[3] = w / l;
  return out;
}

export function lerpPose(a: Pose, b: Pose, t: number, out: Pose): Pose {
  out.p[0] = a.p[0] + (b.p[0] - a.p[0]) * t; out.p[1] = a.p[1] + (b.p[1] - a.p[1]) * t; out.p[2] = a.p[2] + (b.p[2] - a.p[2]) * t;
  qSlerp(a.q, b.q, t, out.q);
  return out;
}

/** Bat-local point into the pitch frame. */
export function batToWorld(pose: Pose, x: number, y: number, z: number, out: Vec3): Vec3 {
  qRotate(pose.q, x, y, z, out);
  out[0] += pose.p[0]; out[1] += pose.p[1]; out[2] += pose.p[2];
  return out;
}

const _l0: Vec3 = [0, 0, 0], _l1: Vec3 = [0, 0, 0], _w0: Vec3 = [0, 0, 0], _w1: Vec3 = [0, 0, 0], _n: Vec3 = [0, 0, 0];

/**
 * The ball's centre, moving _l0 -> _l1 in the bat's frame, against a bar of rectangular section [-hw, hw] x [zb, zf]
 * between y0 and y1. The section is grown by the ball's radius with rounded corners, which is exact: a ball that
 * brushes a corner leaves along the line from that corner, so edges come off at the angles real edges do. Returns the
 * entry fraction or -1 and leaves the normal in _n.
 */
function sweepBar(hw: number, zb: number, zf: number, y0: number, y1: number): number {
  const x = _l0[0], z = _l0[2], dx = _l1[0] - x, dz = _l1[2] - z, y = _l0[1], dy = _l1[1] - y;
  // already touching at the start of the step
  const qx = x < -hw ? -hw : x > hw ? hw : x, qz = z < zb ? zb : z > zf ? zf : z, ex = x - qx, ez = z - qz, d2 = ex * ex + ez * ez;
  if (d2 < R * R && y >= y0 && y <= y1) {
    if (d2 > 1e-10) { const l = Math.sqrt(d2); _n[0] = ex / l; _n[1] = 0; _n[2] = ez / l; return 0; }
    const front = zf - z, rear = z - zb, side = hw - Math.abs(x);
    _n[0] = 0; _n[1] = 0; _n[2] = 0;
    if (side < front && side < rear) _n[0] = sign(x); else _n[2] = front <= rear ? 1 : -1;
    return 0;
  }
  let best = 2, nx = 0, nz = 0;
  const take = (t: number, ax: number, az: number): void => {
    if (t >= 0 && t <= 1 && t < best) { const h = y + dy * t; if (h >= y0 && h <= y1) { best = t; nx = ax; nz = az; } }
  };
  if (dz < 0) { const t = (zf + R - z) / dz; if (Math.abs(x + dx * t) <= hw) take(t, 0, 1); }
  if (dz > 0) { const t = (zb - R - z) / dz; if (Math.abs(x + dx * t) <= hw) take(t, 0, -1); }
  if (dx < 0) { const t = (hw + R - x) / dx, c = z + dz * t; if (c >= zb && c <= zf) take(t, 1, 0); }
  if (dx > 0) { const t = (-hw - R - x) / dx, c = z + dz * t; if (c >= zb && c <= zf) take(t, -1, 0); }
  const a = dx * dx + dz * dz;
  if (a > 1e-14) {
    for (let i = 0; i < 4; i++) {
      const cx = i & 1 ? hw : -hw, cz = i & 2 ? zf : zb, fx = x - cx, fz = z - cz, bq = fx * dx + fz * dz, disc = bq * bq - a * (fx * fx + fz * fz - R * R);
      if (disc < 0) continue;
      const t = (-bq - Math.sqrt(disc)) / a, hx = (fx + dx * t) / R, hz = (fz + dz * t) / R;
      // only the outside quarter of the circle belongs to the section
      if (hx * (i & 1 ? 1 : -1) >= -1e-9 && hz * (i & 2 ? 1 : -1) >= -1e-9) take(t, hx, hz);
    }
  }
  if (best > 1) return -1;
  _n[0] = nx; _n[1] = 0; _n[2] = nz;
  return best;
}

/** leather on willow */
const BAT_MU = 0.35;
const _pc = makePose(), _feel: Feel = { sting: 0, vibration: 0, twist: 0 };

/**
 * Exit velocity of a ball of velocity v met in the middle of a bat moving at `speed` along its face normal n. `roll` is the
 * overspin it brings off the pitch, as a share of a full roll: it climbs the face, which a batter allows for by closing it a little.
 */
export function offTheMiddle(v: ArrayLike<number>, n: ArrayLike<number>, speed: number, soft: number, out: Vec3, roll = 0): Vec3 {
  const rx = v[0] - n[0] * speed, ry = v[1] - n[1] * speed, rz = v[2] - n[2] * speed, un = Math.min(-1e-6, rx * n[0] + ry * n[1] + rz * n[2]);
  const r = BALL.mass / batEffectiveMass(BAT.sweet), jn = Math.max((-(1 + soft * ballRestitution(-un)) * un) / (1 + r), -1.02 * un);
  // w = roll (-vy, vx, 0) / R, and the point of contact is at -R n
  const wx = -roll * v[1], wy = roll * v[0];
  const tx = rx - un * n[0] - wy * n[2], ty = ry - un * n[1] + wx * n[2], tz = rz - un * n[2] - wx * n[1] + wy * n[0], tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
  const jt = tl > 1e-6 ? Math.min(BAT_MU * jn, (tl * GRIP) / (1 + r)) / tl : 0;
  out[0] = v[0] + jn * n[0] - jt * tx; out[1] = v[1] + jn * n[1] - jt * ty; out[2] = v[2] + jn * n[2] - jt * tz;
  return out;
}

/**
 * Swept ball against bat over one step: the bat moves from pose a to pose b while the ball moved from (x0, y0, z0) to
 * its current state. On contact the ball is put at the contact point, its velocity and spin resolved by the impulse
 * model, and s.contact filled.
 */
export function collideBat(s: BallState, x0: number, y0: number, z0: number, a: Pose, b: Pose, h: number, eScale = 1): boolean {
  // the ball in the bat's own frame at each end of the step
  qUnrotate(a.q, x0 - a.p[0], y0 - a.p[1], z0 - a.p[2], _l0);
  qUnrotate(b.q, s.x - b.p[0], s.y - b.p[1], s.z - b.p[2], _l1);
  let t = sweepBar(BAT.halfWidth, BAT.back, BAT.face, BAT.bladeTop - R, BAT.toe + R * 0.8), part = 1;
  if (t < 0) {
    t = sweepBar(BAT.handleR, -BAT.handleR, BAT.handleR, BAT.handleTop, BAT.bladeTop);
    part = 2;
    if (t < 0) return false;
  }
  const lx = _l0[0] + (_l1[0] - _l0[0]) * t, ly = _l0[1] + (_l1[1] - _l0[1]) * t, lz = _l0[2] + (_l1[2] - _l0[2]) * t;
  // a thick edge still comes off the face; past about forty degrees round the corner it is an edge proper
  const face = part === 2 ? 3 : _n[2] > 0.76 ? 1 : _n[2] < -0.76 ? -1 : 2;
  // bat pose and surface velocity at the moment of contact
  lerpPose(a, b, t, _pc);
  const n0 = _n[0], n2 = _n[2];
  batToWorld(a, lx, ly, lz, _w0);
  batToWorld(b, lx, ly, lz, _w1);
  const bvx = (_w1[0] - _w0[0]) / h, bvy = (_w1[1] - _w0[1]) / h, bvz = (_w1[2] - _w0[2]) / h;
  qRotate(_pc.q, n0, 0, n2, _w0);
  const nx = _w0[0], ny = _w0[1], nz = _w0[2];
  const cx = x0 + (s.x - x0) * t, cy = y0 + (s.y - y0) * t, cz = z0 + (s.z - z0) * t;
  const rvx = s.vx - bvx, rvy = s.vy - bvy, rvz = s.vz - bvz, un = rvx * nx + rvy * ny + rvz * nz;
  const inSpeed = speedOf(s);
  if (un >= 0) {
    // already separating (the bat is chasing the ball): keep it clear of the blade
    s.x = cx + nx * 0.002; s.y = cy + ny * 0.002; s.z = Math.max(R, cz + nz * 0.002);
    return false;
  }
  const along = Math.max(BAT.handleTop, Math.min(BAT.toe, ly));
  // a ball caught on the rounded corner bears on the willow just inside the edge
  const across = Math.max(-BAT.halfWidth, Math.min(BAT.halfWidth, lx - _n[0] * R)), closing = -un, back = face === -1 ? 0.7 : 1;
  const soft = back * eScale, r = BALL.mass / (part === 1 ? batEffectiveMass(along, across) : 0.5);
  const e = soft * (part === 1 ? bladeRestitution(along, across, closing, s.rough) : 0.18);
  // a bat held in two hands is never simply knocked aside, so a ball always stops on its face. A brush of the corner only
  // twists it, and the ball goes on past, hardly slower and hardly turned: that is the edge that carries to slip
  const jn = Math.max(((1 + e) * closing) / (1 + r), (part === 1 ? 1.02 * smooth(0.42, 0.76, Math.abs(n2)) : 1.02) * closing);
  let vx = s.vx + jn * nx, vy = s.vy + jn * ny, vz = s.vz + jn * nz;
  // friction on the slip of the leather across the willow, the ball's own spin included: back-spin on a lofted drive, side-spin
  // on a cut, and a top edge that goes up spinning like a coin
  const px = -R * nx, py = -R * ny, pz = -R * nz;
  let tx = rvx - un * nx + s.wy * pz - s.wz * py, ty = rvy - un * ny + s.wz * px - s.wx * pz, tz = rvz - un * nz + s.wx * py - s.wy * px;
  const tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
  if (tl > 1e-6) {
    const jt = Math.min(BAT_MU * jn, (tl * GRIP) / (1 + r)), k = jt / (INERTIA * R);
    tx /= tl; ty /= tl; tz /= tl;
    vx -= jt * tx; vy -= jt * ty; vz -= jt * tz;
    s.wx += k * (ny * tz - nz * ty); s.wy += k * (nz * tx - nx * tz); s.wz += k * (nx * ty - ny * tx);
  }
  s.vx = vx; s.vy = vy; s.vz = vz;
  s.x = cx + nx * 0.002; s.y = cy + ny * 0.002; s.z = Math.max(R, cz + nz * 0.002);
  s.hitBat = true; s.rolling = false;
  const c = s.contact;
  c.kind = part; c.t = s.t - h * (1 - t); c.x = cx; c.y = cy; c.z = cz; c.nx = nx; c.ny = ny; c.nz = nz;
  c.along = along; c.across = lx; c.face = face; c.e = part === 1 ? soft * bladeRestitution(along, across) : e;
  c.closing = closing; c.duration = contactTime(closing); c.squash = compression(closing); c.force = peakForce(BALL.mass * jn, c.duration);
  if (part === 1) { batFeel(along, across, BALL.mass * jn, _feel); c.sting = _feel.sting; c.vibration = _feel.vibration; c.twist = _feel.twist; } else { c.sting = Math.min(1, closing / 25); c.vibration = 0; c.twist = 0; }
  c.spin = Math.sqrt(s.wx * s.wx + s.wy * s.wy + s.wz * s.wz);
  c.batSpeed = Math.sqrt(bvx * bvx + bvy * bvy + bvz * bvz); c.inSpeed = inSpeed; c.outSpeed = Math.sqrt(vx * vx + vy * vy + vz * vz);
  return true;
}

// ---------------------------------------------------------------------------------------------------------------------
// Pads, body, helmet: capsules.

export interface Capsule { ax: number; ay: number; az: number; bx: number; by: number; bz: number; r: number; vx: number; vy: number; vz: number }
export function makeCapsule(r = 0.08): Capsule { return { ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0, r, vx: 0, vy: 0, vz: 0 }; }

/** First fraction of the segment p -> p + d at which a point enters the capsule grown by `grow`; -1 for a miss. */
export function capsuleToi(px: number, py: number, pz: number, dx: number, dy: number, dz: number, c: Capsule, grow: number): number {
  const r = c.r + grow, bax = c.bx - c.ax, bay = c.by - c.ay, baz = c.bz - c.az;
  const oax = px - c.ax, oay = py - c.ay, oaz = pz - c.az;
  const baba = bax * bax + bay * bay + baz * baz, bard = bax * dx + bay * dy + baz * dz, baoa = bax * oax + bay * oay + baz * oaz;
  const dd = dx * dx + dy * dy + dz * dz, rdoa = dx * oax + dy * oay + dz * oaz, oaoa = oax * oax + oay * oay + oaz * oaz;
  // already inside?
  const u = baba > 1e-12 ? Math.max(0, Math.min(1, baoa / baba)) : 0;
  const qx = oax - bax * u, qy = oay - bay * u, qz = oaz - baz * u;
  if (qx * qx + qy * qy + qz * qz <= r * r) return 0;
  if (dd < 1e-14) return -1;
  const A = baba * dd - bard * bard, B = baba * rdoa - baoa * bard, C = baba * oaoa - baoa * baoa - r * r * baba;
  let y = baoa;
  if (A > 1e-12) {
    const h = B * B - A * C;
    if (h < 0) return -1;
    const t = (-B - Math.sqrt(h)) / A;
    y = baoa + t * bard;
    if (y > 0 && y < baba) return t >= 0 && t <= 1 ? t : -1;
  }
  // an end cap
  const ex = y <= 0 ? oax : px - c.bx, ey = y <= 0 ? oay : py - c.by, ez = y <= 0 ? oaz : pz - c.bz;
  const b2 = dx * ex + dy * ey + dz * ez, h2 = b2 * b2 - dd * (ex * ex + ey * ey + ez * ez - r * r);
  if (h2 < 0) return -1;
  const t = (-b2 - Math.sqrt(h2)) / dd;
  return t >= 0 && t <= 1 ? t : -1;
}

/**
 * Swept ball against a capsule. Soft things (pads, thighs, chest) kill most of the pace, and the harder they are hit the larger
 * the share they keep. The ball leaves with the spin the canvas gives it. Returns the entry fraction or -1.
 */
export function collideCapsule(s: BallState, x0: number, y0: number, z0: number, c: Capsule, e = 0.22, mu = 0.35): number {
  const dx = s.x - x0, dy = s.y - y0, dz = s.z - z0;
  const t = capsuleToi(x0, y0, z0, dx, dy, dz, c, R);
  if (t < 0) return -1;
  const px = x0 + dx * t, py = y0 + dy * t, pz = z0 + dz * t;
  const bax = c.bx - c.ax, bay = c.by - c.ay, baz = c.bz - c.az, baba = bax * bax + bay * bay + baz * baz;
  const u = baba > 1e-12 ? Math.max(0, Math.min(1, ((px - c.ax) * bax + (py - c.ay) * bay + (pz - c.az) * baz) / baba)) : 0;
  let nx = px - c.ax - bax * u, ny = py - c.ay - bay * u, nz = pz - c.az - baz * u;
  const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (l < 1e-6) { nx = 1; ny = 0; nz = 0; } else { nx /= l; ny /= l; nz /= l; }
  const rvx = s.vx - c.vx, rvy = s.vy - c.vy, rvz = s.vz - c.vz, un = rvx * nx + rvy * ny + rvz * nz;
  const keep = c.r + R + 0.001;
  s.x = c.ax + bax * u + nx * keep; s.y = c.ay + bay * u + ny * keep; s.z = Math.max(R, c.az + baz * u + nz * keep);
  if (un >= 0) return -1;
  const give = e * Math.max(0.7, Math.min(1.2, 1.32 + 0.0128 * un)), jn = -(1 + give) * un, qx = -R * nx, qy = -R * ny, qz = -R * nz;
  const tx = rvx - un * nx + s.wy * qz - s.wz * qy, ty = rvy - un * ny + s.wz * qx - s.wx * qz, tz = rvz - un * nz + s.wx * qy - s.wy * qx, tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
  const jt = tl > 1e-6 ? Math.min(mu * jn, tl * GRIP) / tl : 0, k = jt / (INERTIA * R);
  s.vx += jn * nx - jt * tx; s.vy += jn * ny - jt * ty; s.vz += jn * nz - jt * tz;
  s.wx = 0.8 * (s.wx + k * (ny * tz - nz * ty)); s.wy = 0.8 * (s.wy + k * (nz * tx - nx * tz)); s.wz = 0.8 * (s.wz + k * (nx * ty - ny * tx));
  s.rolling = false;
  return t;
}

// ---------------------------------------------------------------------------------------------------------------------
// Stumps: three vertical cylinders at x = sx, y = -gap, 0, +gap, with the bails across the top.

/** Index of the stump struck (0..2), or -1. On a hit the ball is moved to the point of contact. */
export function collideStumps(s: BallState, x0: number, y0: number, z0: number, sx = 0): number {
  const rr = PITCH.stumpR + R, dx = s.x - x0, dy = s.y - y0, a = dx * dx + dy * dy;
  let best = 2, bi = -1;
  for (let i = 0; i < 3; i++) {
    const fx = x0 - sx, fy = y0 - (i - 1) * PITCH.stumpGap, c = fx * fx + fy * fy - rr * rr;
    let t = 0;
    if (c > 0) {
      if (a < 1e-12) continue;
      const bq = 2 * (fx * dx + fy * dy), disc = bq * bq - 4 * a * c;
      if (disc < 0) continue;
      t = (-bq - Math.sqrt(disc)) / (2 * a);
      if (t < 0 || t > 1) continue;
    }
    const z = z0 + (s.z - z0) * t;
    if (z - R * 0.6 > PITCH.bailZ) continue;      // a ball that only just kisses the bails still takes them off
    if (t < best) { best = t; bi = i; }
  }
  if (bi < 0) return -1;
  s.x = x0 + dx * best; s.y = y0 + dy * best; s.z = z0 + (s.z - z0) * best;
  return bi;
}

/**
 * Deflection of the ball off a stump it has just struck: it loses pace and glances around the cylinder. A stump hinged in the
 * ground feels light at the top and like a post at the bottom, so a ball low on it is stopped or comes back and one near the
 * bails carries on.
 */
export function deflectOffStump(s: BallState, stump: number, sx = 0): void {
  let nx = s.x - sx, ny = s.y - (stump - 1) * PITCH.stumpGap;
  const l = Math.sqrt(nx * nx + ny * ny) || 1;
  nx /= l; ny /= l;
  const un = s.vx * nx + s.vy * ny;
  if (un < 0) {
    const z = Math.max(0.12, Math.min(PITCH.stumpH, s.z)), r = (BALL.mass * z * z) / STUMP_INERTIA, j = (-(1 + 0.3) * un) / (1 + r), slip = s.vy * nx - s.vx * ny - s.wz * R;
    s.vx += j * nx; s.vy += j * ny;
    // rubs round the wood
    const f = Math.max(-0.3 * j, Math.min(0.3 * j, slip * GRIP));
    s.vx += f * ny; s.vy -= f * nx; s.wz += f / (INERTIA * R);
  }
  s.vz += Math.abs(un) * 0.06;
  s.x += nx * 0.004; s.y += ny * 0.004;
}
/** kg m2 of a stump about its foot */
const STUMP_INERTIA = (0.42 * PITCH.stumpH * PITCH.stumpH) / 3;

// ---------------------------------------------------------------------------------------------------------------------
// Ball tracking: the path the ball would have taken, for lbw and for the replay graphics.

export type WicketCall = 'hitting' | 'umpires-call' | 'missing';
export interface Projection {
  /** true when the ball reaches the line of the stumps */ reached: boolean;
  /** crossing point at the stumps */ y: number; z: number;
  bounced: boolean;
  call: WicketCall;
}
const _proj = createBall();

/**
 * Projects a ball on from the moment of impact to the line of the stumps at the full 960 Hz rate. `trail`, if given,
 * receives [x, y, z] about every 1/120 s for the graphics, and the very place it pitches if it still has to.
 */
export function projectToStumps(from: BallState, env: SurfaceEnv | null, out: Projection, trail?: number[], sx = 0): Projection {
  const s = copyBall(_proj, from);
  s.hitPad = false; s.hitBat = false; s.rolling = false;
  out.reached = false; out.bounced = from.bounces > 0; out.call = 'missing'; out.y = NaN; out.z = NaN;
  for (let i = 0; i < 960 * 2; i++) {
    const x0 = s.x, y0 = s.y, z0 = s.z;
    if (stepBall(s, STEP, env)) { out.bounced = true; if (trail && s.x > sx) trail.push(s.ground.x, s.ground.y, s.ground.z); }
    if (trail && i % 8 === 0 && s.x > sx) trail.push(s.x, s.y, s.z);
    if (s.x <= sx && x0 > sx) {
      const f = (x0 - sx) / (x0 - s.x);
      out.y = y0 + (s.y - y0) * f; out.z = z0 + (s.z - z0) * f;
      out.reached = true;
      if (trail) trail.push(sx, out.y, out.z);
      break;
    }
    if (Math.abs(s.vx) < 0.5) break;
  }
  if (out.reached) out.call = wicketCall(out.y, out.z);
  return out;
}

/** Hitting when at least half the ball meets the wicket, umpire's call when it only clips it. */
export function wicketCall(y: number, z: number): WicketCall {
  const ay = Math.abs(y);
  if (ay <= PITCH.halfWicket && z <= PITCH.stumpH) return 'hitting';
  if (ay <= PITCH.halfWicket + R && z - R <= PITCH.bailZ) return 'umpires-call';
  return 'missing';
}
