// A set of stumps: three stumps in the ground and two bails, as rigid bodies once something hits them.
//
// A stump struck low rocks on its hole and falls; struck hard it is torn out and cartwheels. Bails sit in the grooves
// until a stump under them moves, then fly. Everything is in the pitch frame (z up) and advances at the ball's step.
import { clamp, mulberry32 } from '../core/math.ts';
import type { Quat, Rng, Vec3 } from '../core/math.ts';
import { BALL, G, PITCH } from './cricket-ball.ts';

export interface Rod {
  /** centre, rotation (the rod's length is its local z), velocity, spin */ p: Vec3; q: Quat; v: Vec3; w: Vec3;
  half: number; r: number; m: number;
  /** transverse moment of inertia per unit mass, and about its own axis */ it: number; ia: number;
  /** still in its hole: turns about its foot */ rooted: boolean;
  awake: boolean;
}

const BAIL_LEN = 0.1095, BAIL_R = 0.0085, STUMP_M = 0.42, BAIL_M = 0.011;
const rod = (half: number, r: number, m: number): Rod => ({ p: [0, 0, 0], q: [0, 0, 0, 1], v: [0, 0, 0], w: [0, 0, 0], half, r, m, it: (half * half) / 3 + (r * r) / 4, ia: (r * r) / 2, rooted: false, awake: false });

/** The rod's axis in the world. */
function axisOf(b: Rod, out: Vec3): Vec3 {
  const [x, y, z, w] = b.q;
  out[0] = 2 * (x * z + w * y); out[1] = 2 * (y * z - w * x); out[2] = 1 - 2 * (x * x + y * y);
  return out;
}
function spin(b: Rod, h: number): void {
  const [x, y, z, w] = b.q, wx = b.w[0] * h * 0.5, wy = b.w[1] * h * 0.5, wz = b.w[2] * h * 0.5;
  b.q[0] = x + wx * w + wy * z - wz * y; b.q[1] = y + wy * w + wz * x - wx * z; b.q[2] = z + wz * w + wx * y - wy * x; b.q[3] = w - wx * x - wy * y - wz * z;
  const l = 1 / Math.hypot(b.q[0], b.q[1], b.q[2], b.q[3]);
  for (let i = 0; i < 4; i++) b.q[i] *= l;
}

const _a: Vec3 = [0, 0, 0], _r: Vec3 = [0, 0, 0];
/** Impulse j at offset r from the centre. */
function kick(b: Rod, rx: number, ry: number, rz: number, jx: number, jy: number, jz: number): void {
  b.v[0] += jx / b.m; b.v[1] += jy / b.m; b.v[2] += jz / b.m;
  const i = b.m * b.it;
  b.w[0] += (ry * jz - rz * jy) / i; b.w[1] += (rz * jx - rx * jz) / i; b.w[2] += (rx * jy - ry * jx) / i;
}

export class Wicket {
  readonly stumps: Rod[] = [rod(PITCH.stumpH / 2, PITCH.stumpR, STUMP_M), rod(PITCH.stumpH / 2, PITCH.stumpR, STUMP_M), rod(PITCH.stumpH / 2, PITCH.stumpR, STUMP_M)];
  readonly bails: Rod[] = [rod(BAIL_LEN / 2, BAIL_R, BAIL_M), rod(BAIL_LEN / 2, BAIL_R, BAIL_M)];
  /** a bail is off: the wicket is down */ broken = false;
  /** seconds since it was */ since = 0;
  readonly x: number;
  private readonly rng: Rng;

  /** `x` is the line of the stumps along the pitch. */
  constructor(x: number, seed = 1) { this.x = x; this.rng = mulberry32(seed); this.reset(); }

  reset(): void {
    this.broken = false; this.since = 0;
    this.stumps.forEach((b, i) => { b.p[0] = this.x; b.p[1] = (i - 1) * PITCH.stumpGap; b.p[2] = PITCH.stumpH / 2; b.q[0] = b.q[1] = b.q[2] = 0; b.q[3] = 1; b.v.fill(0); b.w.fill(0); b.rooted = true; b.awake = false; });
    this.bails.forEach((b, i) => { b.p[0] = this.x; b.p[1] = (i - 0.5) * PITCH.stumpGap; b.p[2] = PITCH.stumpH + BAIL_R * 0.6; b.q[0] = -Math.SQRT1_2; b.q[1] = b.q[2] = 0; b.q[3] = Math.SQRT1_2; b.v.fill(0); b.w.fill(0); b.rooted = false; b.awake = false; });
  }

  /** The ball hits stump `i` at height z with the given change of velocity (what the ball lost, the stump gains). */
  strike(i: number, z: number, dvx: number, dvy: number, dvz: number): void {
    const b = this.stumps[i], j = BALL.mass, jx = -dvx * j, jy = -dvy * j, mag = Math.hypot(jx, jy);
    b.awake = true;
    // hard and high tears it out of the ground, otherwise it rocks back about its foot
    if (mag > 2.6 || (mag > 1.5 && this.rng() < 0.5)) {
      b.rooted = false;
      kick(b, 0, 0, z - b.p[2], jx, jy, -dvz * j * 0.4 + mag * (0.12 + 0.2 * this.rng()));
      b.w[2] += (this.rng() - 0.5) * 8;
    } else { const I = b.m * PITCH.stumpH * PITCH.stumpH / 3; b.w[1] += (z * jx) / I; b.w[0] -= (z * jy) / I; }
    // a neighbour is often taken with it
    for (const n of [i - 1, i + 1]) if (n >= 0 && n < 3 && this.rng() < clamp(mag * 0.16, 0, 0.6)) { const s = this.stumps[n], I = s.m * PITCH.stumpH * PITCH.stumpH / 3, f = 0.25 + 0.3 * this.rng(); s.awake = true; s.w[1] += (z * jx * f) / I; s.w[0] -= ((z * jy * f) / I) + (n - i) * this.rng() * 0.6; }
    this.scatter(jx / BALL.mass, jy / BALL.mass, clamp(mag * 0.5, 0.35, 1.6));
  }

  /** Bails off: by the keeper's gloves, or as part of a strike. (dx, dy) is the direction of travel, m/s. */
  scatter(dx: number, dy: number, force = 1): void {
    if (!this.broken) { this.broken = true; this.since = 0; }
    for (const b of this.bails) {
      if (b.awake) continue;
      b.awake = true;
      const u = this.rng, l = Math.hypot(dx, dy) || 1, f = clamp(l * 0.22, 0.6, 5) * force;
      b.v[0] = (dx / l) * f * (0.6 + 0.7 * u()) + (u() - 0.5) * 0.8; b.v[1] = (dy / l) * f * (0.6 + 0.7 * u()) + (u() - 0.5) * 1.6 * force; b.v[2] = (1.5 + 2.2 * u()) * Math.min(1.25, 0.55 + force * 0.5);
      b.w[0] = (u() - 0.5) * 34; b.w[1] = (u() - 0.5) * 34; b.w[2] = (u() - 0.5) * 34;
    }
  }

  get resting(): boolean { return !this.stumps.some((b) => b.awake) && !this.bails.some((b) => b.awake); }

  step(h: number): void {
    if (this.broken) this.since += h;
    for (const b of this.stumps) if (b.awake) { if (b.rooted) this.rock(b, h); else tumble(b, h); }
    for (const b of this.bails) if (b.awake) tumble(b, h);
  }

  /** A stump still in its hole: a stiff, damped hinge that lets go once it has been pushed far enough. */
  private rock(b: Rod, h: number): void {
    axisOf(b, _a);
    const tilt = Math.acos(clamp(_a[2], -1, 1)), L = PITCH.stumpH;
    // gravity pulls it over, the soil resists; past about 12 degrees the hole has opened up
    const k = tilt < 0.21 ? 26 : 0, g = (1.5 * G) / L, damp = Math.exp(-(tilt < 0.21 ? 5 : 1.1) * h);
    const cx = -_a[1], cy = _a[0], s = Math.hypot(cx, cy) || 1, tq = (g * Math.sin(tilt) - k * tilt) * h;
    b.w[0] += (cx / s) * tq; b.w[1] += (cy / s) * tq; b.w[2] = 0;
    b.w[0] *= damp; b.w[1] *= damp;
    spin(b, h);
    axisOf(b, _a);
    const i = this.stumps.indexOf(b), fy = (i - 1) * PITCH.stumpGap, floor = Math.asin(clamp(b.r / L, 0, 1));
    if (Math.acos(clamp(_a[2], -1, 1)) > Math.PI / 2 - floor) { b.w[0] *= -0.2; b.w[1] *= -0.2; spin(b, h * 2); if (Math.hypot(b.w[0], b.w[1]) < 0.4) b.awake = false; }
    else if (tilt < 0.2 && Math.hypot(b.w[0], b.w[1]) < 0.02) b.awake = false;
    b.p[0] = this.x + _a[0] * L / 2; b.p[1] = fy + _a[1] * L / 2; b.p[2] = Math.max(b.r, _a[2] * L / 2);
  }
}

/** Free flight and bouncing on the turf. */
function tumble(b: Rod, h: number): void {
  b.v[2] -= G * h;
  const drag = Math.exp(-0.25 * h);
  for (let i = 0; i < 3; i++) { b.v[i] *= drag; b.w[i] *= drag; b.p[i] += b.v[i] * h; }
  spin(b, h);
  axisOf(b, _a);
  let down = 0;
  for (const s of [-1, 1]) {
    _r[0] = _a[0] * b.half * s; _r[1] = _a[1] * b.half * s; _r[2] = _a[2] * b.half * s - b.r;
    const z = b.p[2] + _r[2];
    if (z >= 0) continue;
    down++;
    b.p[2] -= z * 0.6;
    const vx = b.v[0] + b.w[1] * _r[2] - b.w[2] * _r[1], vy = b.v[1] + b.w[2] * _r[0] - b.w[0] * _r[2], vz = b.v[2] + b.w[0] * _r[1] - b.w[1] * _r[0];
    if (vz > 0) continue;
    // effective mass at the end of a thin rod
    const i = b.m * b.it, kz = 1 / b.m + (_r[0] * _r[0] + _r[1] * _r[1]) / i, kt = 1 / b.m + (_r[2] * _r[2] + b.half * b.half * 0.5) / i, jn = (-(vz < -0.5 ? 1.28 : 1) * vz) / kz, t = Math.hypot(vx, vy), jt = Math.min(0.55 * jn, t / kt) / (t || 1);
    kick(b, _r[0], _r[1], _r[2], -vx * jt, -vy * jt, jn);
  }
  if (down) { const f = Math.exp(-(down > 1 ? 9 : 3) * h); for (let i = 0; i < 3; i++) b.w[i] *= f; b.v[0] *= f; b.v[1] *= f; if (Math.hypot(b.v[0], b.v[1], b.v[2]) < 0.09 && Math.hypot(b.w[0], b.w[1], b.w[2]) < 0.5) { b.awake = false; b.v.fill(0); b.w.fill(0); } }
}
