// A set of stumps: three stumps in the ground and two bails, as rigid bodies once something hits them.
//
// A stump stands on a spike in watered, rolled soil. Struck, it turns about its foot against the grip of the ground: a light
// blow is taken up and leaves it leaning, a hard one opens the hole, and once the spike has levered itself clear the stump
// is a free stick with whatever spin it had, which is a cartwheel. Nothing is scripted: the same blow in a dry, crumbling
// pitch and in a damp one ends differently. Bails sit in the grooves until a stump under them moves, then are flicked up
// by it. Everything is in the pitch frame (z up) and advances at the ball's step.
import { clamp, mulberry32 } from '../core/math.ts';
import type { Quat, Rng, Vec3 } from '../core/math.ts';
import { BALL, G, PITCH } from './cricket-ball.ts';

export interface Rod {
  /** centre, rotation (the rod's length is its local z), velocity, spin */ p: Vec3; q: Quat; v: Vec3; w: Vec3;
  half: number; r: number; m: number;
  /** transverse moment of inertia per unit mass, and about its own axis */ it: number; ia: number;
  /** still in its hole: turns about its foot */ rooted: boolean;
  awake: boolean;
  /** how far the hole has been forced open, rad, and how hard the soil held on, N m */ slack: number; hold: number;
}

const BAIL_LEN = 0.1095, BAIL_R = 0.0085, STUMP_M = 0.42, BAIL_M = 0.011;
const rod = (half: number, r: number, m: number): Rod => ({ p: [0, 0, 0], q: [0, 0, 0, 1], v: [0, 0, 0], w: [0, 0, 0], half, r, m, it: (half * half) / 3 + (r * r) / 4, ia: (r * r) / 2, rooted: false, awake: false, slack: 0, hold: 0 });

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
  /** firmness of the soil round the spikes, 0 loose to 1 set hard */ soil = 0.6;
  readonly x: number;
  private readonly rng: Rng;

  /** `x` is the line of the stumps along the pitch. */
  constructor(x: number, seed = 1) { this.x = x; this.rng = mulberry32(seed); this.reset(); }

  reset(): void {
    this.broken = false; this.since = 0;
    this.stumps.forEach((b, i) => { b.p[0] = this.x; b.p[1] = (i - 1) * PITCH.stumpGap; b.p[2] = PITCH.stumpH / 2; b.q[0] = b.q[1] = b.q[2] = 0; b.q[3] = 1; b.v.fill(0); b.w.fill(0); b.rooted = true; b.awake = false; b.slack = 0; b.hold = 0; });
    this.bails.forEach((b, i) => { b.p[0] = this.x; b.p[1] = (i - 0.5) * PITCH.stumpGap; b.p[2] = PITCH.stumpH + BAIL_R * 0.6; b.q[0] = -Math.SQRT1_2; b.q[1] = b.q[2] = 0; b.q[3] = Math.SQRT1_2; b.v.fill(0); b.w.fill(0); b.rooted = false; b.awake = false; });
  }

  /** The ball hits stump `i` at height z with the given change of velocity (what the ball lost, the stump gains). */
  strike(i: number, z: number, dvx: number, dvy: number, _dvz: number): void {
    const jx = -dvx * BALL.mass, jy = -dvy * BALL.mass, mag = Math.hypot(jx, jy), u = this.rng;
    this.push(i, z, jx, jy);
    // the ball often goes on to the next one, or the stump leans on it
    const dy = jy / (mag || 1);
    for (const n of [i - 1, i + 1]) if (n >= 0 && n < 3 && u() < clamp(0.12 + mag * 0.09 + 0.5 * dy * (n - i), 0, 0.7)) this.push(n, z, jx * (0.2 + 0.3 * u()), jy * 0.3 + (n - i) * 0.25 * u());
    // each bail rests on two stumps, and goes with whichever moves
    for (let k = 0; k < 2; k++) {
      const a = this.stumps[k], b = this.stumps[k + 1], sa = Math.hypot(a.w[0], a.w[1]), sb = Math.hypot(b.w[0], b.w[1]), m = sa > sb ? a : b, top = PITCH.stumpH;
      this.flick(k, m.w[1] * top, -m.w[0] * top, Math.max(sa, sb) > 0.05 ? 1 : 0.8, a === m ? 1 : -1);
    }
  }
  /** An impulse on a stump in its hole. */
  private push(i: number, z: number, jx: number, jy: number): void {
    const b = this.stumps[i], I = (b.m * PITCH.stumpH * PITCH.stumpH) / 3;
    if (!b.rooted) return;
    if (!b.hold) b.hold = (17 + 38 * this.soil) * (0.75 + 0.5 * this.rng());
    b.awake = true;
    b.w[1] += (z * jx) / I; b.w[0] -= (z * jy) / I;
  }

  /** One bail off. (vx, vy) is how fast the stump under it is moving there; `side` is the end that is lifted. */
  private flick(k: number, vx: number, vy: number, lift: number, side: number): void {
    if (!this.broken) { this.broken = true; this.since = 0; }
    const b = this.bails[k], u = this.rng;
    if (b.awake) return;
    b.awake = true;
    // the groove is shallow: the bail is dragged along for a moment, thrown up off its lip and left spinning
    const l = Math.min(26, Math.hypot(vx, vy)), n = Math.hypot(vx, vy) || 1, f = l * (0.14 + 0.16 * u());
    b.v[0] = (vx / n) * f + (u() - 0.5) * 0.7; b.v[1] = (vy / n) * f + (u() - 0.5) * 1.1; b.v[2] = lift * (1.15 + l * (0.05 + 0.09 * u()) + 0.7 * u());
    const spinUp = 5 + l * 1.5;
    b.w[0] = side * spinUp * (0.5 + u()); b.w[1] = (u() - 0.5) * spinUp * 0.8; b.w[2] = -side * Math.sign(vx || 1) * spinUp * (0.4 + 0.8 * u());
  }

  /** Bails off: by the keeper's gloves. (dx, dy) is the direction of travel, m/s. */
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

  /**
   * A stump still in its hole. The soil springs back over the first degree or so and then slides, holding with a steady
   * moment that fades as the hole opens. Past about 20 degrees the spike has levered itself out and the stump is free.
   */
  private rock(b: Rod, h: number): void {
    axisOf(b, _a);
    const L = PITCH.stumpH, I = (b.m * L * L) / 3, tilt = Math.acos(clamp(_a[2], -1, 1)), i = this.stumps.indexOf(b), fy = (i - 1) * PITCH.stumpGap;
    // direction of the lean, as an axis to turn about
    const s = Math.hypot(_a[0], _a[1]), cx = s > 1e-6 ? -_a[1] / s : 0, cy = s > 1e-6 ? _a[0] / s : 0;
    const hold = b.hold * clamp(1 - b.slack / FREE, 0, 1), beyond = tilt - b.slack;
    // gravity pulls it over; the soil pushes it back towards where the hole now stands
    let tq = 0.5 * b.m * G * L * Math.sin(tilt);
    tq -= clamp(beyond / YIELD, -1, 1) * hold;
    if (beyond > YIELD) b.slack = tilt - YIELD;
    b.w[0] += (cx * tq * h) / I; b.w[1] += (cy * tq * h) / I; b.w[2] = 0;
    const damp = Math.exp(-(hold > 0 ? 9 : 0.4) * h);
    b.w[0] *= damp; b.w[1] *= damp;
    spin(b, h);
    axisOf(b, _a);
    const speed = Math.hypot(b.w[0], b.w[1]);
    b.p[0] = this.x + _a[0] * L / 2; b.p[1] = fy + _a[1] * L / 2; b.p[2] = Math.max(b.r, _a[2] * L / 2);
    if (b.slack >= FREE * 0.98) {
      // out it comes, turning about its middle from now on, with a kick from the lip of the hole
      b.rooted = false;
      b.v[0] = b.w[1] * _a[2] * L / 2 - b.w[2] * _a[1] * L / 2; b.v[1] = b.w[2] * _a[0] * L / 2 - b.w[0] * _a[2] * L / 2;
      b.v[2] = (b.w[0] * _a[1] - b.w[1] * _a[0]) * L / 2 + speed * (0.06 + 0.1 * this.rng());
      b.w[2] += (this.rng() - 0.5) * Math.min(8, speed);
    } else if (speed < 0.03 && Math.abs(beyond) <= YIELD * 1.02) { b.awake = false; b.w.fill(0); }
  }
}
/** Lean at which the soil stops springing back and starts to slide, and at which the spike is out, rad. */
const YIELD = 0.02, FREE = 0.36;

/** Free flight and bouncing on the turf. */
function tumble(b: Rod, h: number): void {
  b.v[2] -= G * h;
  // side on, more or less, to the air: it hardly slows a stump and soon stops a bail
  const drag = 1 / (1 + ((0.55 * 1.17 * 4 * b.half * b.r) / b.m) * Math.hypot(b.v[0], b.v[1], b.v[2]) * h);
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
