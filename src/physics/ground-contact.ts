// The ball and the ground: how it pitches on the strip, how it lands on the outfield and how it runs over the grass.
//
// Pitching. The ball digs a shallow crater and is still moving forward while it does, so the ground pushes back along a
// line tilted a degree or two towards the bowler (James, Carre and Haake 2006 fit oblique bounces on real pitches the
// same way). That is why a fast ball climbs more steeply than a dropped one of the same downward speed, and why a soft pitch
// costs pace. Friction then acts on the slipping leather. It either rubs all the way through, which is what a
// quick bowler's ball does and what gives a leg-break its turn, or it brings the contact point to rest and the ball
// grips, leaving with the spin it needs to roll (Cross 2002). Turn, kick, skid and check all follow from which it is.
//
// Running. A ball that comes down spinning the wrong way skids until the grass has turned it into a roll. Rolling, it loses
// speed to the blades it bends, to the air and to small hops off the uneven ground.
import { clamp, clamp01, lerp, smooth } from '../core/math.ts';
import { BALL, INERTIA, PITCH } from './constants.ts';
import { AIR, G } from './constants.ts';
import { K_AIR, dragCoefficient } from './aero.ts';
import type { BallState, SurfaceEnv, SurfaceSample } from './cricket-ball.ts';

const R = BALL.radius;
/** share of the slip that friction has to remove before a solid sphere rolls */
const GRIP = 1 / (1 + 1 / INERTIA);

/** Restitution, friction, and the rolling resistance once a ball runs along the ground. */
export const SURFACE = {
  /** a firm, dry strip: restitution of a ball dropped at 8 m/s, and sliding friction of leather on it */
  pitch: { e: 0.38, mu: 0.26 },
  /** short grass on soil: restitution at 6 m/s */
  outfield: { e: 0.3, mu: 0.32 },
  /** m/s^2 of grass resistance on a slowly rolling ball, and how much it grows for every m/s: on top of drag */
  rollDecel: 1.2,
  rollDrag: 0.03,
} as const;

/** What the ground did to the ball, and how much of the ground went up with it: for the sound and the picture. */
export interface GroundHit {
  /** time and place */ t: number; x: number; y: number; z: number;
  strip: boolean;
  /** speed into the ground, along it, and how fast the leather was slipping over it, m/s */ vn: number; vh: number; slip: number;
  /** friction stopped the slip before the ball left */ gripped: boolean;
  /** 0 the ball landed on plain leather, 1 square on the seam */ seam: number;
  /** crater, metres deep */ depth: number;
  /** dry soil and wet spray thrown up, 0..1 */ dust: number; spray: number;
  /** duration, s, and greatest force, N */ contact: number; force: number;
}
export const createGroundHit = (): GroundHit => ({ t: 0, x: 0, y: 0, z: 0, strip: false, vn: 0, vh: 0, slip: 0, gripped: false, seam: 0.5, depth: 0, dust: 0, spray: 0, contact: 0, force: 0 });

export function onStrip(x: number, y: number): boolean {
  return x > -2.6 && x < PITCH.length + 2.6 && y < PITCH.halfWidth && y > -PITCH.halfWidth;
}

/** Wetness of the outfield: given outright, or judged from how slow it is. */
export const dewOf = (env: SurfaceEnv | null): number => (env ? env.dew ?? clamp01(((env.outfieldScale ?? 1) - 1.02) * 3) : 0);
/** Firmness of the strip, 0 pudding to 1 concrete: given outright, or judged from how well it bounces. */
export const firmnessOf = (env: SurfaceEnv | null): number => (env ? env.firm ?? clamp(0.8 + 2.2 * ((env.bounceScale ?? 1) - 1.04), 0.15, 1) : 0.8);

/** Tilt of the ground's push, rad, for a crater of the given depth in metres: soil heaps up ahead of the ball, turf parts for it. */
const craterTilt = (depth: number, strip: boolean): number => (strip ? 0.128 : 0.097) * Math.sqrt((2 * depth) / R);

const _smp: Required<SurfaceSample> = { e: 1, mu: 1, seam: 1, kick: 0, firm: 0, dust: 0, damp: 0 };

/** Contact with the ground, ball centre at R above it and moving down. (gx, gy) is the slope of the ground there. */
export function groundContact(s: BallState, env: SurfaceEnv | null, gx = 0, gy = 0): void {
  const strip = onStrip(s.x, s.y), first = !s.pitched && strip && !s.hitBat && !s.hitPad, hit = s.ground;
  let scale = env?.bounceScale ?? 1, mu: number, e: number, firm: number, seam = 1, kick = 0, dusty = 0, wet = 0;
  if (gx !== 0 || gy !== 0) tip(s, gx, gy, 1);
  const vn = -s.vz;
  if (strip) {
    firm = firmnessOf(env); mu = SURFACE.pitch.mu * (env?.gripScale ?? 1); seam = env?.seamScale ?? 1;
    if (env?.sample) {
      _smp.e = 1; _smp.mu = 1; _smp.seam = 1; _smp.kick = 0; _smp.firm = 0; _smp.dust = 0; _smp.damp = 0;
      env.sample(s.x, s.y, _smp);
      scale *= _smp.e; mu *= _smp.mu; seam *= _smp.seam; kick = _smp.kick; dusty = _smp.dust; wet = _smp.damp; firm = clamp(firm + _smp.firm, 0.1, 1);
    }
    // the lacquer of a new ball skids; scuffed leather and a proud seam bite
    mu *= 0.96 + 0.1 * s.rough;
    e = SURFACE.pitch.e * (0.76 + 0.3 * firm) * Math.pow(Math.max(1.5, vn) / 8, -0.08);
    if (first && s.seamDev !== 0) { mu *= 1 + 0.16 * (s.seamHit - 0.5); e *= 1 + 0.07 * (s.seamHit - 0.5); }
  } else {
    wet = dewOf(env); firm = 0.35 - 0.2 * wet;
    mu = SURFACE.outfield.mu * (1 - 0.35 * wet);
    e = SURFACE.outfield.e * (1 - 0.12 * wet) * Math.pow(Math.max(1.5, vn) / 6, -0.2);
  }
  e = Math.min(0.9, e * scale);

  const soft = 1 - firm, vh = Math.sqrt(s.vx * s.vx + s.vy * s.vy), depth = Math.min(0.016, vn * (0.00012 + 0.0007 * soft * Math.sqrt(soft)));
  const tilt = vh > 1e-6 ? craterTilt(depth, strip) : 0, sn = Math.sin(tilt), cs = Math.cos(tilt), un = vn * cs + vh * sn, jn = (1 + e) * un;      // normal impulse per unit mass
  if (vh > 1e-6) { const k = (jn * sn) / vh; s.vx -= s.vx * k; s.vy -= s.vy * k; }
  s.vz = jn * cs - vn;

  // velocity of the contact point: v + w x r with r = (0, 0, -R)
  const cx = s.vx - s.wy * R, cy = s.vy + s.wx * R, slip = Math.sqrt(cx * cx + cy * cy);
  let jt = 0, gripped = false;
  if (slip > 1e-6) {
    // rubbing to the end, or gripping and springing back a little; parts of the patch stick before the whole of it does
    const rub = mu * jn, stop = slip * GRIP * (1 + (strip ? 0.1 * firm : 0)), r = rub / stop, r2 = r * r;
    jt = rub / Math.pow(1 + r2 * r2 * r2, 1 / 6); gripped = r > 1;
    const ux = -cx / slip, uy = -cy / slip, k = jt / (INERTIA * R);
    s.vx += jt * ux; s.vy += jt * uy;
    s.wx += k * uy; s.wy -= k * ux;
  }
  if (first) {
    const side = (s.seamDev * seam + kick) * Math.min(1, Math.abs(s.vx) / 30);
    if (side !== 0) {
      // the seam turns the ball, it does not add to its speed
      const h0 = Math.sqrt(s.vx * s.vx + s.vy * s.vy); s.vy += side;
      const k = h0 / Math.max(1e-6, Math.sqrt(s.vx * s.vx + s.vy * s.vy)); s.vx *= k; s.vy *= k;
    }
  }
  s.wx *= 0.93; s.wy *= 0.93; s.wz *= 0.75;      // the patch of contact rubs off some of the spin about the vertical too
  if (gx !== 0 || gy !== 0) tip(s, gx, gy, -1);

  hit.t = s.t; hit.x = s.x; hit.y = s.y; hit.z = s.z; hit.strip = strip; hit.vn = vn; hit.vh = vh; hit.slip = slip; hit.gripped = gripped; hit.seam = first && s.seamDev !== 0 ? s.seamHit : 0.5;
  hit.depth = depth;
  const work = (jt * slip) / 110 + vn / 28;      // about 1 for a fast ball banged in
  hit.dust = clamp01(dusty * work * 1.1); hit.spray = clamp01(wet * (strip ? 0.6 : 1) * (vn / 12 + vh / 45));
  hit.contact = (0.0016 + 0.0034 * soft) * Math.pow(Math.max(1, vn) / 8, -0.2); hit.force = (BALL.mass * jn * Math.PI) / (2 * hit.contact);

  if (s.bounces === 0) { s.bounceX = s.x; s.bounceY = s.y; s.bounceT = s.t; }
  s.bounces++; s.pitched = true;
  if (s.vz < 0.55 && gx === 0 && gy === 0) { s.vz = 0; s.rolling = true; }
  else if (s.vz * s.vz < 0.3 && (gx !== 0 || gy !== 0)) s.rolling = true;
}

/** Turns velocity and spin into the frame of a sloping piece of ground (dir 1) or back (dir -1). */
function tip(s: BallState, gx: number, gy: number, dir: number): void {
  const g = Math.sqrt(gx * gx + gy * gy), a = Math.atan(g) * dir, c = Math.cos(a), n = Math.sin(a), ux = gx / g, uy = gy / g;
  // along the slope and up, for the velocity and then the spin
  let u = s.vx * ux + s.vy * uy, v = u * c + s.vz * n;
  s.vz = s.vz * c - u * n; s.vx += (v - u) * ux; s.vy += (v - u) * uy;
  u = s.wx * ux + s.wy * uy; v = u * c + s.wz * n;
  s.wz = s.wz * c - u * n; s.wx += (v - u) * ux; s.wy += (v - u) * uy;
}

/** Height of the small hops a ball makes over mown turf, 0..1 at a place: smooth, and the same every time. */
export const bobble = (x: number, y: number): number => 0.5 + 0.5 * Math.sin(5.3 * x + 1.7 * Math.sin(2.3 * y)) * Math.sin(4.1 * y + 1.3 * Math.sin(3.1 * x));

/** One step of a ball running along the ground. */
export function rollBall(s: BallState, h: number, env: SurfaceEnv | null, rho: number = AIR.rho): void {
  s.t += h;
  const v = Math.sqrt(s.vx * s.vx + s.vy * s.vy), base = env?.ground ? env.ground(s.x, s.y) : 0;
  let gx = 0, gy = 0;
  if (base !== 0 && env?.ground) { gx = (env.ground(s.x + 0.1, s.y) - base) * 10; gy = (env.ground(s.x, s.y + 0.1) - base) * 10; }
  const steep = gx * gx + gy * gy > 0.02;
  if (v < 1e-3 && !steep) { s.vx = 0; s.vy = 0; s.vz = 0; s.wx = 0; s.wy = 0; return; }
  // the grass, wet or dry, then the air
  const scale = env?.outfieldScale ?? 1, slow = (scale * (SURFACE.rollDecel + SURFACE.rollDrag * v) + K_AIR * dragCoefficient(v, s.rough) * rho * v * v) * h;
  const k = v > slow ? 1 - slow / v : 0;
  s.vx *= k; s.vy *= k;
  if (gx !== 0 || gy !== 0) { const g = (G * h) / 1.4 / (1 + gx * gx + gy * gy); s.vx -= g * gx; s.vy -= g * gy; }
  // still spinning the wrong way: it skids until the grass has turned it into a roll
  const cx = s.vx - s.wy * R, cy = s.vy + s.wx * R, slip = Math.sqrt(cx * cx + cy * cy);
  if (slip > 0.12) {
    const j = Math.min(lerp(0.38, 0.26, dewOf(env)) * G * h, slip * GRIP) / slip, w = j / (INERTIA * R);
    s.vx -= cx * j; s.vy -= cy * j; s.wx -= cy * w; s.wy += cx * w;
  } else { s.wx = -s.vy / R; s.wy = s.vx / R; }
  s.wz *= 1 - 1.6 * h;
  // uneven ground: it hops, and wanders a finger's breadth either way
  const on = smooth(1, 9, v), b = bobble(s.x, s.y), wander = (b - 0.5) * 0.24 * on * h;
  s.vx -= s.vy * wander; s.vy += s.vx * wander;
  s.vz = 0;
  s.x += s.vx * h; s.y += s.vy * h;
  s.z = R + (base !== 0 && env?.ground ? env.ground(s.x, s.y) : 0) + 0.013 * on * b;
}
