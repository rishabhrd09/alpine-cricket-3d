// How a person moves: the part of an animation that has a memory.
//
// A pose says where the limbs should be; this decides how they get there. Each foot is either standing on the ground,
// where it stays until it lifts, or on its way to the next place. The stride comes from the speed and from how hard the
// person is pushing off or pulling up; the trunk follows its targets on springs, leans into acceleration and turns,
// drops the free hip and counter-turns the shoulders; arms that hold nothing swing like pendulums. All of it advances
// with the clock of the poses, so the same calls always give the same movement.
import { TAU, clamp, clamp01, lerp, smooth, wrapAngle } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { B, FARM, HIP_H, LEG, OFFSET, PALM, SHIN, THIGH, UARM, footOn, makeRig, orientHand, reachArm, rollOver, setFoot, solveTrunk } from './skeleton.ts';
import type { BodyPose, FootPose, Rig } from './skeleton.ts';

/** What movement needs to know about a person. */
export interface Walker {
  x: number; y: number; hd: number; dir: number; v: number; travelled: number; scale: number; seed: number;
  /** pose last shown: the feet carry on from there */ rig?: Rig;
}

/** How the feet stand when nobody is going anywhere, in metres and radians. */
export interface Stance {
  /** half the distance between the feet */ width: number;
  /** left foot forward (+), right foot back by as much */ stagger: number;
  /** toes turned out */ out: number;
  /** heels off the ground */ heel: number;
}
export const EASY: Stance = { width: 0.105, stagger: 0.015, out: 0.2, heel: 0 };

/** Wanted shape of the trunk: how far the hips sink, move back and to the left, then turns and leans. It gets there on springs. */
export interface Trunk { low: number; back: number; side: number; hipYaw: number; hipLean: number; hipBend: number; chestYaw: number; chestLean: number; chestBend: number }
const KEYS = ['low', 'back', 'side', 'hipYaw', 'hipLean', 'hipBend', 'chestYaw', 'chestLean', 'chestBend'] as const;

interface Foot {
  x: number; y: number; hd: number; z: number; pitch: number; knee: number; down: boolean;
  /** progress of a step 0..1, and where in the cycle it began */ u: number; from: number;
  /** start of the step relative to the body, and its height, heading and roll there */ rx: number; ry: number; z0: number; h0: number; p0: number; k0: number;
  /** where it is going, relative to the body, and its progress last time */ gx: number; gy: number; u0: number; /** already over its place, only coming down */ set: boolean;
  /** how much too far away it is for the leg */ over: number;
  dur: number; since: number;
  /** walking and running: how far the heel is up by the rhythm alone, how straight the leg may be, and the roll it lands with */ heel: number; bend: number; land: number;
  /** swings through on its joints: hip and knee, how fast they turn, and the same as the foot left the ground; without it only the foot is led */ legs: boolean; hip: number; kn: number; hipV: number; knV: number; hip0: number; kn0: number; hipV0: number; knV0: number;
  /** a step an action has asked for, whether it has landed, and how much of it can be done in a second */ tag: number; done: boolean; quick: number;
}
/** Share of a step after which the foot no longer travels over the ground. */
const ARRIVED = 0.91;
const mkFoot = (): Foot => ({ x: 0, y: 0, hd: 0, z: 0, pitch: 0, knee: 0, down: true, u: 0, from: 0, rx: 0, ry: 0, z0: 0, h0: 0, p0: 0, k0: 0, gx: 0, gy: 0, u0: -1, set: false, over: 0, legs: false, hip: 0, kn: 0.3, hipV: 0, knV: 0, hip0: 0, kn0: 0, hipV0: 0, knV0: 0, dur: 0.3, since: 9, heel: 0, bend: 0.99, land: 0, tag: -1, done: false, quick: 8 });
/** where the thigh joins the pelvis: below its middle and to the side */
const HIP_DROP = -OFFSET[B.THIGH_L * 3 + 1], HIP_OUT = Math.abs(OFFSET[B.THIGH_L * 3]);
const _hips: [Vec3, Vec3] = [[0, 0, 0], [0, 0, 0]], _end: [number, number] = [0, 0];
/** Swing of the thigh and bend of the knee that take the ankle `f` metres forward of the hip and `z` above it. */
function bendTo(f: number, z: number, out: [number, number]): void {
  const d = clamp(Math.hypot(f, z), 0.3, LEG * 0.9935), bend = Math.acos(clamp((d * d - THIGH * THIGH - SHIN * SHIN) / (2 * THIGH * SHIN), -1, 1));
  out[0] = Math.atan2(f, -z) + Math.asin(clamp((SHIN * Math.sin(bend)) / d, -1, 1)); out[1] = bend;
}
/** Rises from nothing to 1 at `at` and falls to nothing again, level at both ends. */
const hump = (u: number, at: number): number => { if (u <= 0 || u >= 1) return 0; const a = 2 * Math.max(1, at / (1 - at)), b = (a * (1 - at)) / at; return Math.pow(u / at, a) * Math.pow((1 - u) / (1 - at), b); };
const frac = (x: number): number => x - Math.floor(x);
const fp: FootPose = { x: 0, y: 0, z: 0, hd: 0, pitch: 0, planted: true, knee: 0 };

/** Cycles a second (two steps each) at a speed, for a person of ordinary height. */
export const cadence = (v: number): number => lerp(0.7 + 0.22 * v, 0.98 + 0.115 * v, smooth(1.9, 2.7, v));
/** Share of the cycle a foot is on the ground. */
export const dutyAt = (v: number): number => lerp(lerp(0.63, 0.345, smooth(1.9, 2.8, v)), 0.22, smooth(2.8, 7.6, v));
/** Metres covered by a full cycle at a steady speed. */
export const strideLength = (v: number): number => (v < 0.05 ? 0.7 : v / cadence(v));

/** How far the hips must move back for the weight to stay over the middle of the feet when the trunk leans and the knees bend. */
export function poise(hipLean: number, chestLean: number, low: number): number {
  const reach = 0.19 * Math.sin(hipLean) + 0.3 * Math.sin(hipLean + chestLean);
  return (0.02 - 0.42 * reach - 0.1 * (0.1 + 0.5 * low)) / 0.78;
}

/** Slowly wandering value in -1..1, different for every person and channel. */
export function wander(t: number, seed: number, channel: number): number {
  const a = seed * 61.7 + channel * 17.3;
  return Math.sin(t * 0.91 + a) * 0.5 + Math.sin(t * 0.57 + a * 1.7) * 0.3 + Math.sin(t * 1.63 + a * 2.3) * 0.2;
}
export const hash = (n: number): number => frac(Math.sin(n * 127.1 + 11.7) * 43758.5453);

export class Motion {
  time = NaN; dt = 0;
  x = 0; y = 0;
  /** direction the body really faces, following the heading */ yaw = 0; private yawV = 0;
  /** velocity, and acceleration with the jolts taken out */ vx = 0; vy = 0; ax = 0; ay = 0;
  /** how far that has tipped the body over, which takes longer still */ private bx = 0; private by = 0; private bxv = 0; private byv = 0;
  /** 0 fresh .. 1 blowing hard */ puff = 0;
  /** where he is in a breath, 0..1 in and out */ breath = 0;
  /** velocity as the legs know it: a leg in the air cannot change its mind at once */ private lx = 0; private ly = 0;
  phase = 0; walking = false;
  /** how far the hips have come down because a leg would not reach */ private dip = 0; private dipV = 0;
  readonly feet: [Foot, Foot] = [mkFoot(), mkFoot()];
  /** counts actions, so that each one's steps are its own */ serial = 0;
  act = ''; private actT = 0;
  readonly want: Trunk = { low: 0, back: 0, side: 0, hipYaw: 0, hipLean: 0, hipBend: 0, chestYaw: 0, chestLean: 0, chestBend: 0 };
  private readonly at = new Float64Array(KEYS.length); private readonly sp = new Float64Array(KEYS.length);
  /** arms and shoulders left behind by the body and swinging back: forward and left */ swayF = 0; swayL = 0; private swayFv = 0; private swayLv = 0;
  private lookYaw = 0; private lookPitch = 0; private lookYv = 0; private lookPv = 0;
  /** freshly placed: springs start where they are wanted */ fresh = true;
  /** shoulders, hips, neck and head in the heading frame: forward, left, up, unit size */ readonly joint: Record<'shL' | 'shR' | 'hipL' | 'hipR' | 'neck' | 'head' | 'chest' | 'pelvis', Vec3> = { shL: [0, 0, 0], shR: [0, 0, 0], hipL: [0, 0, 0], hipR: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0], chest: [0, 0, 0], pelvis: [0, 0, 0] };
  private readonly scratch: Rig = makeRig(1);
  /** seconds since the person came to rest */ still = 0;
  /** the same as a weight that comes and goes smoothly, for idle hands */ calm = 0; private calmV = 0;
  /** free use of the action being played */ memo = 0;
  /** weight of the running part of the gait, for the arms */ run = 0; go = 0; push = 0; /** how much of the movement is forwards */ private ahead = 1;

  /** Moves the clock on. */
  begin(m: Walker, time: number, act: string, t: number): void {
    const d = time - this.time, vx = Math.cos(m.dir) * m.v, vy = Math.sin(m.dir) * m.v;
    const jumped = Math.hypot(m.x - this.x, m.y - this.y) > 0.35 + Math.max(m.v, Math.hypot(this.vx, this.vy)) * Math.max(0, d) * 2.5;
    if (!(d >= 0 && d < 0.26) || jumped) this.restart(m, vx, vy);
    else {
      this.dt = d;
      if (d > 0) {
        const k = 1 - Math.exp(-d / 0.07);
        this.ax += (clamp((vx - this.vx) / d, -14, 14) - this.ax) * k; this.ay += (clamp((vy - this.vy) / d, -14, 14) - this.ay) * k;
        const q = 1 - Math.exp(-d / 0.06); this.lx += (vx - this.lx) * q; this.ly += (vy - this.ly) * q;
        const w = 15, eb = Math.exp(-w * d), qx = this.bx - this.ax, wx = this.bxv + qx * w, qy = this.by - this.ay, wy = this.byv + qy * w;
        this.bx = this.ax + eb * (qx + wx * d); this.bxv = eb * (this.bxv - wx * w * d); this.by = this.ay + eb * (qy + wy * d); this.byv = eb * (this.byv - wy * w * d);
        // the body turns after the heading, without a jerk
        const y = 21, e = Math.exp(-y * d), j0 = wrapAngle(this.yaw - m.hd), j1 = this.yawV + j0 * y;
        this.yaw = m.hd + e * (j0 + j1 * d); this.yawV = e * (this.yawV - j1 * y * d);
      }
    }
    this.vx = vx; this.vy = vy; this.x = m.x; this.y = m.y; this.time = time;
    this.puff = clamp01(this.puff + this.dt * (0.2 * (m.v / 7) ** 2 - 0.045));
    this.breath = frac(this.breath + this.dt * lerp(0.23 + 0.05 * m.seed, 0.72, this.puff));
    this.still = m.v < 0.3 ? this.still + this.dt : 0;
    { const w = 11, to = 1 - smooth(0.12, 0.6, m.v), e = Math.exp(-w * this.dt), q = this.calm - to, r = this.calmV + q * w; this.calm = this.fresh ? to : to + e * (q + r * this.dt); this.calmV = this.fresh ? 0 : e * (this.calmV - r * w * this.dt); }
    if (act !== this.act || t < this.actT - 1e-6) { this.serial++; this.memo = 0; }
    this.act = act; this.actT = t;
    // what hangs from the body is left behind when it speeds up, and swings on when it stops
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), w = 7.2, z = 0.3, h = Math.min(this.dt, 0.05), f = this.ax * c + this.ay * s, l = -this.ax * s + this.ay * c;
    this.swayFv += (-w * w * this.swayF - 2 * z * w * this.swayFv - f * 2.6) * h; this.swayF = clamp(this.swayF + this.swayFv * h, -0.6, 0.6);
    this.swayLv += (-w * w * this.swayL - 2 * z * w * this.swayLv - l * 2.6 - this.yawV * 1.5) * h; this.swayL = clamp(this.swayL + this.swayLv * h, -0.45, 0.45);
  }

  /** The frame everything is measured in turns half a circle about the middle of a pitch `length` long. Nobody moves. */
  turn(length: number): void {
    this.x = length - this.x; this.y = -this.y; this.yaw += Math.PI;
    this.vx = -this.vx; this.vy = -this.vy; this.lx = -this.lx; this.ly = -this.ly; this.ax = -this.ax; this.ay = -this.ay;
    this.bx = -this.bx; this.by = -this.by; this.bxv = -this.bxv; this.byv = -this.byv;
    for (const f of this.feet) { f.x = length - f.x; f.y = -f.y; f.hd += Math.PI; f.h0 += Math.PI; f.rx = -f.rx; f.ry = -f.ry; f.gx = -f.gx; f.gy = -f.gy; }
  }

  /** Starts again from the pose on screen if there is one here, otherwise from a natural stand or stride. */
  private restart(m: Walker, vx: number, vy: number): void {
    this.dt = 0; this.x = m.x; this.y = m.y; this.dip = this.dipV = 0; this.yaw = m.hd; this.yawV = 0; this.ax = this.ay = this.bx = this.by = this.bxv = this.byv = 0; this.vx = this.lx = vx; this.vy = this.ly = vy; this.fresh = true; this.puff = 0; this.breath = m.seed; this.still = m.v < 0.3 ? 1 : 0;
    this.swayF = this.swayFv = this.swayL = this.swayLv = 0; this.act = ''; this.walking = m.v > 0.3; this.phase = frac(m.travelled / strideLength(m.v) + m.seed);
    const r = m.rig, near = r !== undefined && Number.isFinite(r.time) && Math.hypot(r.x - m.x, r.y - m.y) < 0.4, c = Math.cos(m.hd), s = Math.sin(m.hd), D = (dutyAt(m.v) / cadence(m.v)) * m.v;
    // the rhythm of a walk already under way is taken from its feet, by setting off with them
    if (near) this.walking = false;
    for (let i = 0; i < 2; i++) {
      const F = this.feet[i], side = i === 0 ? 1 : -1, w = side * EASY.width * m.scale;
      F.u = 0; F.tag = -1; F.done = false; F.since = 9; F.down = true;
      if (near) { footOn(r as Rig, i as 0 | 1, fp); F.x = fp.x; F.y = fp.y; F.hd = fp.hd; F.z = fp.z; F.pitch = fp.pitch; F.knee = fp.knee; if (Math.hypot(F.x - m.x, F.y - m.y) < 1.1) { if (!fp.planted || F.z > 0.01) { F.down = false; F.u = 0; F.from = -1; F.dur = 0.22; this.lift(F); } continue; } }
      F.hd = m.hd + side * EASY.out; F.z = F.pitch = F.knee = 0;
      let along = 0;
      if (this.walking) {
        const p = frac(this.phase + i * 0.5), duty = dutyAt(m.v), ahead = Math.min(0.33, 0.45 * D);
        if (p < duty) { along = ahead - (p / duty) * D; F.pitch = 0.95 * smooth(0.5, 1, p / duty); } else { const q = smooth(0, 1, (p - duty) / (1 - duty)); along = lerp(ahead - D, ahead, q); F.pitch = 0.95 * (1 - q); }
      }
      F.x = m.x - s * w + Math.cos(m.dir) * along; F.y = m.y + c * w + Math.sin(m.dir) * along;
      if (this.walking && frac(this.phase + i * 0.5) >= dutyAt(m.v)) { F.down = false; F.from = Math.min(0.9, frac(this.phase + i * 0.5)); this.lift(F); }
    }
  }

  private lift(F: Foot): void { F.hip0 = F.hip; F.kn0 = F.kn; F.hipV0 = F.hipV; F.knV0 = F.knV; F.legs = false; F.rx = F.x - this.x; F.ry = F.y - this.y; F.h0 = F.hd; F.p0 = F.pitch; F.k0 = F.knee; F.z0 = F.z; F.u = 0; F.u0 = -1; F.set = false; F.down = false; F.since = 0; }

  /** Carries a foot through a step that ends at (gx, gy) from the body; `m0` and `m1` are how fast it leaves and arrives, along (cd, sd). */
  private swing(F: Foot, u: number, gx: number, gy: number, m0: number, m1: number, cd: number, sd: number): void {
    // where a step will end is settled as it comes down, and until then changes only gradually
    if (F.u0 < 0 || this.fresh) { F.gx = gx; F.gy = gy; } else { const q = 1 - Math.exp(-20 * (1 - u) * this.dt); gx = F.gx += (gx - F.gx) * q; gy = F.gy += (gy - F.gy) * q; }
    F.u0 = u;
    // over the ground it has arrived a moment before it is down, and it stays put for the last of the way
    u /= ARRIVED; m0 *= ARRIVED; m1 *= ARRIVED;
    if (u > 1) { if (F.set && !this.fresh) return; F.set = true; u = 1; } else F.set = false;
    const u2 = u * u, u3 = u2 * u, h0 = 2 * u3 - 3 * u2 + 1, h1 = 1 - h0, t = (u3 - 2 * u2 + u) * m0 + (u3 - u2) * m1;
    F.x = this.x + F.rx * h0 + gx * h1 + cd * t; F.y = this.y + F.ry * h0 + gy * h1 + sd * t;
  }

  /** Walking, running, shuffling, stopping and turning on the spot. Feet only; call once per pose. `held` feet belong to the action. */
  stride(m: Walker, s: Stance, held = 0): void {
    const k = m.scale, v = m.v, dt = this.dt, c = Math.cos(this.yaw), n = Math.sin(this.yaw), cd = Math.cos(m.dir), sd = Math.sin(m.dir), rel = wrapAngle(m.dir - this.yaw), fwd = Math.cos(rel), lat = Math.abs(Math.sin(rel));
    const run = smooth(1.9, 2.8, v), fast = smooth(3.4, 7.2, v), push = this.ax * cd + this.ay * sd, [L, R] = this.feet;
    this.push = push; this.ahead = clamp((this.lx * c + this.ly * n) / Math.max(0.35, Math.hypot(this.lx, this.ly)), -1, 1);
    const q = this.fresh ? 1 : 1 - Math.exp(-dt / 0.06); this.run += (run - this.run) * q; this.go += ((held === 3 ? 0 : smooth(0.1, 0.9, v)) - this.go) * q;
    for (const F of this.feet) F.since += dt;
    if (held === 3) { this.walking = false; for (const F of this.feet) F.legs = false; return; }
    const duty = clamp(dutyAt(v) + 0.012 * clamp(-push - 1, 0, 6), 0.2, 0.66);
    if (!this.walking && v > 0.13 && held === 0) {
      // set off with whichever foot is further behind, or carry on the step already begun
      this.walking = true; L.heel = L.pitch; R.heel = R.pitch; L.bend = R.bend = 0.991;
      const la = (L.x - this.x) * cd + (L.y - this.y) * sd, ra = (R.x - this.x) * cd + (R.y - this.y) * sd, i = !L.down ? 0 : !R.down ? 1 : la < ra - 0.02 ? 0 : ra < la - 0.02 ? 1 : m.seed > 0.5 ? 1 : 0, F = this.feet[i];
      this.phase = frac(duty + (F.down ? 0.001 : F.u * (1 - duty)) - i * 0.5);
      if (!F.down) F.from = duty;
      // and the other one, if that is off the ground as well, comes down in the time it takes
      const O = this.feet[1 - i]; if (!O.down && O.tag !== -2) { O.tag = -3; this.lift(O); }
    }
    if (this.walking && v < 0.1 && L.down && R.down) this.walking = false;
    if (this.walking) {
      let f = cadence(v) * lerp(1.06, 0.95, clamp01((k - 0.92) * 6)) * (0.985 + 0.03 * m.seed);
      // short quick steps to get going, and to pull up; sideways they are shorter still
      if (push > 0.8 && v < 5.2) f = Math.max(f, 1.12 + 0.15 * Math.min(push, 5));
      if (push < -1.5) f += 0.07 * Math.min(-push - 1.5, 6);
      f *= 1 + (0.6 * lat + 0.75 * Math.max(0, -fwd)) * (1 - 0.7 * fast);
      if (v < 0.8 && !(L.down && R.down)) f = Math.max(f, 1.05);
      this.phase = frac(this.phase + f * dt);
      const D = (duty / f) * v, ahead = Math.min(0.39, Math.min(lerp(0.33, 0.3, run), 0.45 * D) + 0.026 * clamp(-push - 1, 0, 8)), width = lerp(lerp(s.width * 0.8, 0.045, run), Math.max(s.width, 0.1 + 0.42 * D), lat);
      const flat = smooth(0.25, 1.1, v), land = fwd > 0 ? lerp(-0.3, lerp(-0.12, 0.06, fast), run) * flat * fwd : 0.35 * -fwd * flat, off = lerp(0.98, 1.08, run) * flat * Math.max(0.15, fwd);
      for (let i = 0; i < 2; i++) {
        if (held & (i + 1)) continue;
        const F = this.feet[i], side = i === 0 ? 1 : -1, p = frac(this.phase + i * 0.5), far = Math.hypot(F.x - this.x, F.y - this.y);
        if (F.down && ((p >= duty && p < 0.95) || ((F.over > lerp(0.055, 0.02, run) * k || far > 0.82 * k) && p > 0.1 && (F.x - this.x) * this.lx + (F.y - this.y) * this.ly < 0))) {
          F.from = Math.max(0, p - f * dt); this.lift(F);
        }
        if (F.down) {
          const u = p / duty;
          this.pivot(F, k);
          F.heel += (land * (1 - smooth(0, 0.2, u)) + off * smooth(lerp(0.5, 0.3, run), 1.05, u) - F.heel) * (1 - Math.exp(-45 * dt)); F.bend = lerp(0.991, 0.965, smooth(0.62, 1, u) * flat * Math.max(0, fwd)); F.z = 0; F.knee = 0;
          continue;
        }
        // a foot the body has been carrying takes its step from where it is
        if (F.tag === -2) { F.tag = -3; this.lift(F); }
        const T = (1 - Math.min(F.from < 0 ? duty : F.from, 0.94)) / f, begun = F.from < 0 ? duty : F.from;
        // the step is over when the cycle comes round, not before; and no leg swings through in a moment
        const most = F.u + dt / (0.14 + 0.02 * v);
        F.u = F.tag === -3 ? F.u + dt / Math.max(T, 0.16 + 0.3 * Math.hypot(F.rx, F.ry)) : p >= begun ? Math.max(F.u, clamp01((p - begun) / (1 - begun))) : p < duty || F.u > 0.6 ? 1 : F.u + dt / T;
        F.u = Math.min(F.u, most, 1);
        const u = F.u, w = side * width * k, gx = cd * ahead * k - n * w, gy = sd * ahead * k + c * w;
        if (F.u0 < 0) F.legs = fwd > 0.72;
        this.swing(F, u, gx, gy, -(0.25 + 0.35 * run) * T, -lerp(0.95, 0.8 - 0.15 * fast, run) * T, this.lx, this.ly);
        F.dur = T; F.land = land;
        // a walker's foot clears the ground at once and comes down late, so it never brushes along it; a runner's heel swings high
        const low = 1 - 1.3 * Math.min(0.5, this.at[0]), up = run * Math.sin(Math.PI * Math.pow(u, 0.716)) * smooth(-0.04, 0.2, u) * lerp(0.13, 0.33, fast) + (1 - run) * (0.036 + 0.02 * lat) * smooth(-0.03, 0.3, u) * smooth(0, 0.24, 1 - u);
        F.z = F.z0 * (1 - smooth(0, 0.5, u)) + up * k * low * smooth(0, 0.3, v + 0.15);
        F.hd = F.h0 + wrapAngle(this.yaw + side * lerp(0.1, 0.02, run) - F.h0) * smooth(0.05, 0.85, u);
        F.pitch = lerp(F.p0, land, smooth(0.12, 0.93, u)) + run * (0.3 + 0.4 * fast) * Math.sin(Math.PI * Math.min(1, u / 0.62)); F.knee = F.k0 * (1 - smooth(0, 0.6, u));
        if (u >= 1) { F.down = true; F.z = 0; F.since = 0; F.heel = land; F.bend = 0.991; if (F.tag === -3) F.tag = -1; }
      }
      return;
    }
    // standing: a foot steps when it is not where it is needed, one at a time
    let busy = false;
    for (let i = 0; i < 2; i++) if (!(held & (i + 1)) && !this.feet[i].down) busy = true;
    let worst = -1, most = 0.055;
    for (let i = 0; i < 2; i++) {
      if (held & (i + 1)) continue;
      const F = this.feet[i], side = i === 0 ? 1 : -1, f = side * s.stagger * k, w = side * s.width * k, gx = c * f - n * w, gy = n * f + c * w, hd = this.yaw + side * s.out;
      const dist = Math.hypot(this.x + gx - F.x, this.y + gy - F.y), err = dist + 0.15 * Math.abs(wrapAngle(hd - F.hd));
      if (F.down) {
        this.pivot(F, k);
        F.pitch += (s.heel - F.pitch) * (1 - Math.exp(-14 * dt)); F.z *= Math.exp(-20 * dt); F.knee *= Math.exp(-12 * dt);
        if (!busy && err > most && Math.min(L.since, R.since) > 0.05) { most = err; worst = i; }
        continue;
      }
      if (F.tag === -2) { F.tag = -1; F.dur = 0.26; this.lift(F); }
      F.u = Math.min(1, F.u + dt / F.dur);
      const u = F.u, d0 = Math.hypot(gx - F.rx, gy - F.ry);
      this.swing(F, u, gx, gy, 0, 0, cd, sd);
      F.z = F.z0 * (1 - smooth(0, 0.6, u)) + smooth(-0.03, 0.35, u) * smooth(0, 0.3, 1 - u) * Math.min(0.085, 0.024 + 0.1 * d0) * k; F.hd = F.h0 + wrapAngle(hd - F.h0) * smooth(0, 0.9, u);
      F.pitch = lerp(F.p0, s.heel, smooth(0.2, 1, u)) + 0.35 * Math.sin(Math.PI * Math.min(1, u * 1.3)) * Math.min(1, d0 * 5); F.knee *= 1 - u;
      if (u >= 1) { F.down = true; F.z = 0; F.since = 0; }
    }
    if (worst >= 0) { const F = this.feet[worst]; F.dur = clamp(0.2 + most * 0.35, 0.22, 0.4); this.lift(F); }
  }

  /** A planted foot turns on its ball when the body has turned further than the leg can twist. */
  private pivot(F: Foot, k: number): void {
    const off = wrapAngle(F.hd - this.yaw), most = 0.85;
    if (Math.abs(off) <= most) return;
    const h = this.yaw + (off > 0 ? most : -most), r = 0.125 * k;
    F.x += (Math.cos(F.hd) - Math.cos(h)) * r; F.y += (Math.sin(F.hd) - Math.sin(h)) * r; F.hd = h; F.pitch = Math.max(F.pitch, 0.16);
  }

  /** A step an action wants: foot `i` goes to a place given from the body (forward, left), and stays there. `u` is its progress. */
  step(m: Walker, i: 0 | 1, n: number, u: number, f: number, l: number, out: number, lift: number, pitch = 0, knee = 0): void {
    const F = this.feet[i], tag = this.serial * 8 + n, k = m.scale, c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    if (u <= 0) { if (F.down) { F.pitch *= Math.exp(-12 * this.dt); } return; }
    if (F.tag !== tag) { F.tag = tag; F.done = false; this.lift(F); F.quick = 1 / (0.06 + 0.13 * Math.hypot((c * f - s * l) * k - F.rx, (s * f + c * l) * k - F.ry)); if (this.fresh) { F.z0 = 0; F.p0 = 0; } }
    if (F.done) { F.pitch += (pitch - F.pitch) * (1 - Math.exp(-26 * this.dt)); F.knee += (knee - F.knee) * (1 - Math.exp(-18 * this.dt)); return; }
    // a long step takes longer than a short one, and one that is called for late still takes its time
    if (!this.fresh) u = Math.min(u, F.u + this.dt * F.quick);
    F.u = u;
    const e = clamp01(u), w = e * e * (3 - 2 * e);
    this.swing(F, e, (c * f - s * l) * k, (s * f + c * l) * k, 0, 0, c, s);
    F.z = F.z0 * (1 - w) + Math.sin(Math.PI * Math.pow(e, 0.85)) * lift * k; F.hd = F.h0 + wrapAngle(this.yaw + out - F.h0) * w; F.pitch = lerp(F.p0, pitch, w) + 0.4 * Math.sin(Math.PI * e) * Math.min(1, lift * 8) * (1 - Math.abs(knee)); F.knee = lerp(F.k0, knee, w);
    F.down = false;
    if (e >= 1) { F.down = true; F.done = true; F.z = 0; F.since = 0; }
  }
  /** A foot carried by the body: in flight, on the ground beside it, or tucked under. Returns to the ground through a step. */
  carry(m: Walker, i: 0 | 1, f: number, l: number, z: number, out: number, pitch: number, knee: number, w: number, blend = 1): void {
    const F = this.feet[i], k = m.scale, c = Math.cos(this.yaw), s = Math.sin(this.yaw), e = this.fresh ? 1 : blend;
    F.legs = false;
    if (F.down || F.tag !== -2) { F.tag = -2; F.rx = F.x - this.x; F.ry = F.y - this.y; F.h0 = F.hd; F.p0 = F.pitch; F.k0 = F.knee; F.z0 = F.z; F.u = 0; F.down = false; F.dur = w; }
    F.u = Math.min(1, F.u + this.dt / Math.max(0.01, w));
    const u = this.fresh ? 1 : smooth(0, 1, F.u) * e;
    F.x = this.x + lerp(F.rx, (c * f - s * l) * k, u); F.y = this.y + lerp(F.ry, (s * f + c * l) * k, u); F.z = lerp(F.z0, z * k, u); F.hd = F.h0 + wrapAngle(this.yaw + out - F.h0) * u; F.pitch = lerp(F.p0, pitch, u); F.knee = lerp(F.k0, knee, u);
    F.from = -1;
  }

  /** Trunk and feet into the pose: springs of natural frequency `w` rad/s and damping `z` take the trunk to `want`. */
  body(P: BodyPose, m: Walker, w = 13, z = 0.8): void {
    const k = m.scale, dt = this.dt, { at, sp, want } = this, run = this.run, go = this.go;
    if (this.fresh) { for (let i = 0; i < KEYS.length; i++) { at[i] = want[KEYS[i]]; sp[i] = 0; } }
    else if (dt > 0) {
      const e = Math.exp(-z * w * dt), wd = w * Math.sqrt(Math.max(1e-4, 1 - z * z)), cs = Math.cos(wd * dt), sn = Math.sin(wd * dt) / wd;
      for (let i = 0; i < KEYS.length; i++) { const t = want[KEYS[i]], x = at[i] - t, v = sp[i], a = v + z * w * x; at[i] = t + e * (x * cs + a * sn); sp[i] = e * (v * cs - (z * w * a + wd * wd * x) * sn); }
    }
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), f = this.bx * c + this.by * s, l = -this.bx * s + this.by * c;
    // the stride itself: rise and fall, weight from foot to foot, the free hip dropping, shoulders against hips
    const duty = dutyAt(m.v), ph = this.phase * TAU, mid = (duty / 2) * TAU, over = Math.cos(ph - mid), reach = Math.cos(ph), fast = smooth(3.4, 7.2, m.v), fwd = this.ahead;
    const bobAt = (p: number): number => (run > 0.5 ? -Math.cos(2 * (p - mid)) : -Math.cos(2 * p - TAU * 0.13)), bob = bobAt(ph), swell = go * lerp(0.017, lerp(0.038, 0.03, fast), run) * Math.abs(run - 0.5) * 2, rise = bob * swell;
    const leanF = clamp(f / 9.8 * 0.5, -0.26, 0.42) + this.go * lerp(0.035, lerp(0.09, 0.15, fast), run) * fwd, leanL = clamp(l / 9.8 * 0.6, -0.3, 0.3);
    const back = at[1], side = at[2] + go * over * lerp(0.02, 0.01, run);
    P.yaw = this.yaw; P.stretch = 0; P.blink = this.blink(m.seed); P.time = this.time; P.own = true; P.level = 0.85;
    const pf = back * k + go * 0.012 * k, pl = side * k;
    P.px = this.x + c * pf - s * pl; P.py = this.y + s * pf + c * pl;
    P.pz = (HIP_H - 0.008 - this.go * lerp(0.026, 0.05, run) - at[0] + rise) * k;
    // turning on the spot, the hips stay with the feet a little
    // (by sines, because a body that turns past a planted foot must not flip from one side to the other)
    const feetYaw = (1 - go) * 0.22 * Math.tanh(Math.sin(this.feet[0].hd - this.yaw) + Math.sin(this.feet[1].hd - this.yaw));
    P.hipYaw = at[3] - go * fwd * reach * lerp(0.085, 0.15, run) + feetYaw; P.hipLean = at[4] + leanF * 0.62; P.hipBend = at[5] + go * Math.cos(ph - mid - 0.25) * lerp(0.075, 0.06, run) - leanL * 0.6;
    P.chestYaw = at[6] + go * fwd * Math.cos(ph - 0.22) * lerp(0.17, lerp(0.34, 0.42, fast), run) - feetYaw * 0.8 + this.swayL * 0.12; P.chestLean = at[7] + leanF * 0.38 + this.swayF * 0.1; P.chestBend = at[8] - go * Math.cos(ph - mid - 0.5) * lerp(0.07, 0.05, run) - leanL * 0.3;
    // the hips come down quickly when a leg is at full stretch, and rise again in their own time
    const ch = Math.cos(P.hipYaw), sh = Math.sin(P.hipYaw), tilt = Math.sin(P.hipBend) * HIP_OUT, J = _hips;
    let need = 0;
    for (let i = 0; i < 2; i++) {
      const F = this.feet[i], side = i === 0 ? HIP_OUT : -HIP_OUT, h = J[i];
      h[0] = P.px - (s * ch + c * sh) * side * k; h[1] = P.py + (c * ch - s * sh) * side * k; h[2] = P.pz - (HIP_DROP + (i ? -tilt : tilt)) * k;
      // (a heel comes up in its own time, also when he sets off with that leg already far behind him)
      if (F.down && this.walking) { const up = this.roll(F, h, k); F.pitch = this.fresh ? up : Math.min(up, F.pitch + lerp(8, 22, run) * dt); }
      const soon = F.down ? 1 : smooth(0.4, 1, F.u);
      if (soon <= 0) { F.over = 0; continue; }
      // a foot in the air counts by where it will come down
      const { ahead, up } = rollOver(F.down ? F.pitch : Math.min(0, F.pitch)), fx = F.down || F.u0 < 0 ? F.x : this.x + F.gx, fy = F.down || F.u0 < 0 ? F.y : this.y + F.gy, d = Math.hypot(fx + Math.cos(F.hd) * ahead * k - h[0], fy + Math.sin(F.hd) * ahead * k - h[1]), L = LEG * 0.99 * k;
      F.over = soon * (h[2] - up * k - Math.sqrt(Math.max(0.05, L * L - d * d)));
      need = Math.max(need, F.over);
    }
    if (dt > 0) {
      const want = need > this.dip ? Math.min(1.9, (need - this.dip) / dt) : Math.max(-11 * this.dip, (need - this.dip) / dt);
      this.dipV += clamp(want - this.dipV, -55 * dt, 110 * dt); this.dip = Math.max(0, this.dip + this.dipV * dt);
    } else if (this.fresh) { this.dip = need; this.dipV = 0; }
    P.pz -= this.dip;
    for (let i = 0; i < 2; i++) { J[i][2] -= this.dip; this.limb(this.feet[i], J[i], m, k, (bobAt(0) - bob) * swell); }
    for (let i = 0; i < 2; i++) { const F = this.feet[i]; setFoot(P.feet[i], F.x, F.y, F.hd, F.z, F.pitch, F.down && F.over - this.dip < 0.02, F.knee); }
    this.measure(P, k);
  }

  /** The heel comes up with the rhythm of the stride, and as much sooner as the leg needs to stay a little bent behind the body. */
  private roll(F: Foot, h: Vec3, k: number): number {
    const c = Math.cos(F.hd), s = Math.sin(F.hd), far = (p: number): number => { const { ahead, up } = rollOver(p); return Math.hypot(F.x + c * ahead * k - h[0], F.y + s * ahead * k - h[1], h[2] - up * k) / k; };
    const soft = 0.025, d0 = far(Math.max(0, F.heel)), over = d0 - LEG * F.bend + soft * 0.5;
    // only a foot that is behind the hip gets nearer to it by rolling forward
    if (over <= -soft || (h[0] - F.x) * c + (h[1] - F.y) * s < 0.02) return F.heel;
    const goal = d0 - (over > soft ? over : ((over + soft) * (over + soft)) / (4 * soft));
    let a = Math.max(0, F.heel), b = 1.25;
    for (let n = 0; n < 11; n++) { const p = (a + b) / 2; if (far(p) > goal) a = p; else b = p; }
    return b;
  }
  /** Keeps account of the angles of a leg, and takes one that swings through a step on its joints: the knee folds, the thigh comes past and up, the shin reaches out and the foot is already going back when it lands. */
  private limb(F: Foot, h: Vec3, m: Walker, k: number, later: number): void {
    // (in the plane he faces, which turns smoothly even when he changes direction)
    const cd = Math.cos(this.yaw), sd = Math.sin(this.yaw), on = Math.max(0, m.v * Math.cos(m.dir - this.yaw)), dt = this.dt, u = F.u;
    if (!F.down && F.legs && this.walking && !this.fresh) {
      const T = Math.max(0.12, F.dur), run = this.run, fast = smooth(3.4, 7.2, m.v), w = 1 - u, S = smooth(0, 1, u), r = rollOver(F.land), co = Math.cos(F.hd), si = Math.sin(F.hd);
      // the leg it lands with, and what that was a moment before: over the ground the foot is all but at rest
      const ex = this.x + F.gx + co * r.ahead * k - h[0], ey = this.y + F.gy + si * r.ahead * k - h[1], es = (ex * cd + ey * sd) / k, ez = r.up - h[2] / k - later * smooth(0, 0.3, w), ago = 0.01;
      bendTo(es, ez, _end); const hip1 = _end[0], kn1 = _end[1];
      bendTo(es + (on * lerp(0.97, 0.93, fast) * ago) / k, ez + lerp(0.4, lerp(1.1, 1.8, fast), run) * ago, _end); const hipV1 = clamp((hip1 - _end[0]) / ago, -10, 10), knV1 = clamp((kn1 - _end[1]) / ago, -9, 9);
      // how much of a step it is: a shuffle hardly lifts the knee
      const size = smooth(0.05, 0.62, Math.hypot(F.gx - F.rx, F.gy - F.ry) / k + 0.25 * on * T) * (1 - Math.min(0.6, 1.3 * this.at[0]));
      const early = u < 0.42 ? u * (1 - u / 0.42) ** 2 * T : 0, late = w < 0.5 ? -w * (1 - w / 0.5) ** 2 * T : 0;
      const hip = lerp(F.hip0, hip1, S) + F.hipV0 * early + hipV1 * late + size * lerp(0.13, lerp(0.36, 0.62, fast), run) * hump(u, 0.66);
      const bent = lerp(F.kn0, kn1, S) + F.knV0 * early + knV1 * late + size * lerp(0.5, lerp(1, 1.62, fast), run) * hump(u, lerp(0.36, lerp(0.42, 0.45, fast), run)), kn = 0.16 + (bent - 0.16 + Math.hypot(bent - 0.16, 0.06)) / 2;
      const shin = hip - kn, as = (THIGH * Math.sin(hip) + SHIN * Math.sin(shin)) * k, az = h[2] - (THIGH * Math.cos(hip) + SHIN * Math.cos(shin)) * k;
      // the ankle opens for the push, closes for the swing and is set for the landing
      const p = -shin + lerp(F.p0 + F.hip0 - F.kn0, F.land + hip1 - kn1, S), q = rollOver(p), a0 = F.rx * -sd + F.ry * cd, a1 = F.gx * -sd + F.gy * cd, hs = h[0] * cd + h[1] * sd, side = lerp(a0, a1, S) + this.x * -sd + this.y * cd, along = hs + as - (co * cd + si * sd) * q.ahead * k;
      F.pitch = p; F.knee = 0; 
      // the toe clears the grass by a finger
      const clear = 0.024 * smooth(0, 0.2, u) * smooth(0, 0.22, w), over = az / k - q.up - clear; F.z = (clear + (over + Math.hypot(over, 0.012 * smooth(0, 0.25, u) * smooth(0, 0.25, w))) / 2) * k;
      F.x = along * cd - side * sd; F.y = along * sd + side * cd;
    }
    const { ahead, up } = rollOver(F.pitch), dx = F.x + Math.cos(F.hd) * ahead * k - h[0], dy = F.y + Math.sin(F.hd) * ahead * k - h[1], l = -dx * sd + dy * cd, dz = F.z + up * k - h[2];
    bendTo((dx * cd + dy * sd) / k, -Math.sqrt(dz * dz + l * l) / k, _end);
    if (dt > 0 && !this.fresh) { F.hipV = clamp((_end[0] - F.hip) / dt, -10, 10); F.knV = clamp((_end[1] - F.kn) / dt, -12, 12); } else F.hipV = F.knV = 0;
    F.hip = _end[0]; F.kn = _end[1];
    // taken over from another pose in the middle of a step
    if (this.fresh) { F.hip0 = F.hip; F.kn0 = F.kn; F.hipV0 = F.knV0 = 0; }
  }

  /** Reads back where the trunk has put the shoulders, hips and head. */
  measure(P: BodyPose, k: number): void {
    const r = this.scratch, J = this.joint;
    r.scale = k; solveTrunk(P, r);
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), dx = (P.px - this.x) / k, dy = (P.py - this.y) / k, of = dx * c + dy * s, ol = -dx * s + dy * c, w = r.wp;
    const get = (b: number, o: Vec3): void => { o[0] = of - w[b * 3 + 2]; o[1] = ol - w[b * 3]; o[2] = w[b * 3 + 1]; };
    get(B.UARM_L, J.shL); get(B.UARM_R, J.shR); get(B.HIPS, J.pelvis); get(B.SPINE2, J.chest);
    for (let i = 0; i < 3; i++) { const m = (J.shL[i] + J.shR[i]) / 2, up = m - J.pelvis[i]; J.neck[i] = m + up * 0.13; J.head[i] = m + up * 0.52; }
    const ys = P.hipYaw, hl = Math.cos(ys) * 0.11, hf = -Math.sin(ys) * 0.11;
    J.hipL[0] = J.pelvis[0] + hf; J.hipL[1] = J.pelvis[1] + hl; J.hipL[2] = J.pelvis[2]; J.hipR[0] = J.pelvis[0] - hf; J.hipR[1] = J.pelvis[1] - hl; J.hipR[2] = J.pelvis[2];
  }

  private blink(seed: number): number {
    const t = this.time * 0.27 + seed * 31, n = Math.floor(t), a = frac(t) * 3.7 - hash(n + seed * 97) * 2.6;
    return a > 0 && a < 0.17 ? Math.sin((a / 0.17) * Math.PI) : 0;
  }

  /** Head and eyes to a point: the eyes are there first, the head follows. */
  watch(P: BodyPose, m: Walker, x: number, y: number, z: number, w = 12): void {
    const dx = x - this.x, dy = y - this.y, h = z - 1.62 * m.scale, d = Math.max(0.3, Math.hypot(dx, dy));
    let yaw = Math.atan2(dy, dx), pitch = Math.atan2(h, d);
    // nobody sees out of the back of his head: what is behind him is left alone and he looks where he is going
    const off = wrapAngle(yaw - this.yaw), lost = smooth(1.75, 2.45, Math.abs(off));
    if (Math.abs(off) > 1.35) { yaw = this.yaw + Math.sign(off) * lerp(1.35, 0.2, lost); pitch = lerp(pitch, -0.08, Math.max(lost, 0.5 * smooth(1.35, 1.75, Math.abs(off)))); }
    P.look = true; P.gaze = lost < 0.5; P.gx = x; P.gy = y; P.gz = z;
    if (this.fresh) { this.lookYaw = yaw; this.lookPitch = pitch; this.lookYv = this.lookPv = 0; }
    else if (this.dt > 0) {
      const e = Math.exp(-w * this.dt), j0 = wrapAngle(this.lookYaw - yaw), j1 = this.lookYv + j0 * w, q0 = this.lookPitch - pitch, q1 = this.lookPv + q0 * w;
      this.lookYaw = yaw + e * (j0 + j1 * this.dt); this.lookYv = e * (this.lookYv - j1 * w * this.dt); this.lookPitch = pitch + e * (q0 + q1 * this.dt); this.lookPv = e * (this.lookPv - q1 * w * this.dt);
    }
    const r = 12, ch = Math.cos(this.lookPitch) * r;
    P.lx = this.x + Math.cos(this.lookYaw) * ch; P.ly = this.y + Math.sin(this.lookYaw) * ch; P.lz = 1.62 * m.scale + Math.sin(this.lookPitch) * r;
  }

  // ---- arms ----------------------------------------------------------------------------------------------------------

  /** Both arms swinging with the stride, or hanging. `free` scales the swing of each. */
  swingArms(P: BodyPose, m: Walker, freeL = 1, freeR = 1): void {
    const run = this.run, go = this.go, fast = smooth(3.4, 7.2, m.v), J = this.joint, fwd = this.ahead, F2 = FARM + PALM;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1, free = i === 0 ? freeL : freeR, a = this.phase * TAU + (i === 0 ? Math.PI : 0) - 0.18, S = i === 0 ? J.shL : J.shR;
      const sw = lerp(0.07, -0.12, run) + Math.cos(a) * lerp(0.36, lerp(0.62, 0.86, fast), run) * go * free * (0.35 + 0.65 * Math.max(0, fwd)) + this.swayF * 0.55 + Math.max(0, this.push) * 0.02;
      // the forearm trails the upper arm, closes in front and opens behind
      const el = lerp(0.26, lerp(1.3, 1.52, fast), run) + Math.cos(a - 0.75) * lerp(0.17, 0.3, run) * go * free + this.swayF * 0.35;
      const front = Math.max(0, Math.cos(a)) * go, lat = side * (0.055 + 0.03 * run - 0.13 * front * run) + this.swayL * 0.22;
      this.arm(P, m, i as 0 | 1, S[0] + Math.sin(sw) * UARM + Math.sin(sw + el) * F2, S[1] + lat, S[2] - Math.cos(sw) * UARM - Math.cos(sw + el) * F2, -1, side * 0.3, -0.12, lerp(0.2, 0.55, run));
    }
  }

  /** Fist of arm `i` to a place in the heading frame (forward, left, up; unit size) with the elbow pointing (ef, el, ez). */
  arm(P: BodyPose, m: Walker, i: 0 | 1, f: number, l: number, z: number, ef: number, el: number, ez: number, grip = 0.3): void {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), k = m.scale;
    reachArm(P.arms[i], this.x + (c * f - s * l) * k, this.y + (s * f + c * l) * k, z * k, c * ef - s * el, s * ef + c * el, ez, grip);
  }
  /** The same, but only part of the way from where the arm already is. */
  armTo(P: BodyPose, m: Walker, i: 0 | 1, w: number, f: number, l: number, z: number, ef: number, el: number, ez: number, grip = 0.3): void {
    const A = P.arms[i];
    if (w <= 0) return;
    const x0 = A.x, y0 = A.y, z0 = A.z, px = A.px, py = A.py, pz = A.pz, g = A.grip;
    this.arm(P, m, i, f, l, z, ef, el, ez, grip);
    if (w >= 1) return;
    A.x = lerp(x0, A.x, w); A.y = lerp(y0, A.y, w); A.z = lerp(z0, A.z, w); A.px = lerp(px, A.px, w); A.py = lerp(py, A.py, w); A.pz = lerp(pz, A.pz, w); A.grip = lerp(g, grip, w);
  }
  /** Points arm `i` along a direction, `len` of its reach. */
  aim(P: BodyPose, m: Walker, i: 0 | 1, w: number, f: number, l: number, z: number, len: number, ef: number, el: number, ez: number, grip = 0.3): void {
    const S = i === 0 ? this.joint.shL : this.joint.shR, r = ((UARM + FARM + PALM) * len) / (Math.hypot(f, l, z) || 1);
    this.armTo(P, m, i, w, S[0] + f * r, S[1] + l * r, S[2] + z * r, ef, el, ez, grip);
  }
  /** Turns a hand: directions of the fingers and of the palm in the heading frame. */
  hand(P: BodyPose, i: 0 | 1, w: number, ff: number, fl: number, fz: number, nf: number, nl: number, nz: number): void {
    if (w <= 0.001) return;
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    orientHand(P.arms[i], c * ff - s * fl, s * ff + c * fl, fz, c * nf - s * nl, s * nf + c * nl, nz, Math.min(1, w));
  }
}

const known = new WeakMap<Walker, Motion>();
/** The memory of a person's movement. */
export function motionOf(m: Walker): Motion { let s = known.get(m); if (!s) known.set(m, (s = new Motion())); return s; }

/** Smooth curve through keys [time, forward, left, up]: position at `t` into `out`. */
export function curve(keys: readonly (readonly [number, number, number, number])[], t: number, out: Vec3): Vec3 {
  const n = keys.length;
  if (t <= keys[0][0]) { out[0] = keys[0][1]; out[1] = keys[0][2]; out[2] = keys[0][3]; return out; }
  if (t >= keys[n - 1][0]) { const e = keys[n - 1]; out[0] = e[1]; out[1] = e[2]; out[2] = e[3]; return out; }
  let i = 0;
  while (keys[i + 1][0] < t) i++;
  const a = keys[i], b = keys[i + 1], p = keys[Math.max(0, i - 1)], q = keys[Math.min(n - 1, i + 2)], h = b[0] - a[0], u = (t - a[0]) / h, u2 = u * u, u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = 1 - h00, h11 = u3 - u2;
  for (let c = 1; c < 4; c++) {
    // still at both ends, passing through the keys between
    const ma = i === 0 ? 0 : (b[c] - p[c]) / (b[0] - p[0]), mb = i + 2 > n - 1 ? 0 : (q[c] - a[c]) / (q[0] - a[0]);
    out[c - 1] = h00 * a[c] + h10 * h * ma + h01 * b[c] + h11 * h * mb;
  }
  return out;
}
/** The same for a single value: keys [time, value]. */
export function ease1(keys: readonly (readonly [number, number])[], t: number): number {
  const n = keys.length;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[n - 1][0]) return keys[n - 1][1];
  let i = 0;
  while (keys[i + 1][0] < t) i++;
  const a = keys[i], b = keys[i + 1], p = keys[Math.max(0, i - 1)], q = keys[Math.min(n - 1, i + 2)], h = b[0] - a[0], u = (t - a[0]) / h, u2 = u * u, u3 = u2 * u, d = (b[1] - a[1]) / h;
  // tangents limited so that the curve never overshoots its keys
  let ma = i === 0 ? 0 : (b[1] - p[1]) / (b[0] - p[0]), mb = i + 2 > n - 1 ? 0 : (q[1] - a[1]) / (q[0] - a[0]);
  if (d === 0) ma = mb = 0; else { ma = Math.sign(d) * clamp(ma * Math.sign(d), 0, 3 * Math.abs(d)); mb = Math.sign(d) * clamp(mb * Math.sign(d), 0, 3 * Math.abs(d)); }
  return (2 * u3 - 3 * u2 + 1) * a[1] + (u3 - 2 * u2 + u) * h * ma + (3 * u2 - 2 * u3) * b[1] + (u3 - u2) * h * mb;
}
