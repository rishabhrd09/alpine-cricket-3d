// How a person moves: the part of an animation that has a memory.
//
// A pose says where the limbs should be; this decides how they get there. Each foot is either standing on the ground,
// where it stays until it lifts, or on its way to the next place. The stride comes from the speed and from how hard the
// person is pushing off or pulling up; the trunk follows its targets on springs, leans into acceleration and turns,
// drops the free hip and counter-turns the shoulders; arms that hold nothing swing like pendulums. All of it advances
// with the clock of the poses, so the same calls always give the same movement.
import { TAU, clamp, clamp01, lerp, smooth, wrapAngle } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { B, FARM, HIP_H, LEG, OFFSET, PALM, SHIN, THIGH, UARM, aimKnee, carryArm, footOn, makeRig, orientHand, reachArm, rollOver, rotate, setFoot, solveTrunk } from './skeleton.ts';
import type { BodyPose, FootPose, Rig } from './skeleton.ts';
import { cadenceOf, clipAt, clipLength, contactOf, gaitAt, makeMoment } from './recorded.ts';
import type { ClipName, Limb, Moment } from './recorded.ts';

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
  /** a foot that only rests on its toes, 0 or 1, and how far its heel is up */ free?: number; lift?: number;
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
  /** goes through its step as recorded, and how far from that it was when it left the ground: over the ground, up, turned and rolled */ rec: boolean; ox: number; oy: number; oz: number; oh: number; op: number; /** where the recorded foot is, and was in the picture before: from the body, height, heading, roll, and when */ now: Float64Array; then: Float64Array;
  /** which playing of a recording it belongs to, since when in it, and which of its footfalls it is on its way to */ clip: number; c0: number; goal: number;
  /** a step an action has asked for, whether it has landed, and how much of it can be done in a second */ tag: number; done: boolean; quick: number;
}
/** Share of a step after which the foot no longer travels over the ground. */
const ARRIVED = 0.91;
const mkFoot = (): Foot => ({ x: 0, y: 0, hd: 0, z: 0, pitch: 0, knee: 0, down: true, u: 0, from: 0, rx: 0, ry: 0, z0: 0, h0: 0, p0: 0, k0: 0, gx: 0, gy: 0, u0: -1, set: false, over: 0, legs: false, hip: 0, kn: 0.3, hipV: 0, knV: 0, hip0: 0, kn0: 0, hipV0: 0, knV0: 0, dur: 0.3, since: 9, heel: 0, bend: 0.99, land: 0, rec: false, ox: 0, oy: 0, oz: 0, oh: 0, op: 0, now: new Float64Array(6).fill(-1), then: new Float64Array(6).fill(-1), clip: -1, c0: 0, goal: -1, tag: -1, done: false, quick: 8 });
/** where the thigh joins the pelvis: below its middle and to the side */
/** the height at which a recorded foot has left the ground, m */
const LEAVES = 0.014;
const HIP_DROP = -OFFSET[B.THIGH_L * 3 + 1], HIP_OUT = Math.abs(OFFSET[B.THIGH_L * 3]);
const _v: Vec3 = [0, 0, 0], _e: Vec3 = [0, 0, 0];
const _hips: [Vec3, Vec3] = [[0, 0, 0], [0, 0, 0]], _end: [number, number] = [0, 0];
/** Swing of the thigh and bend of the knee that take the ankle `f` metres forward of the hip and `z` above it. */
function bendTo(f: number, z: number, out: [number, number]): void {
  const d = clamp(Math.hypot(f, z), 0.3, LEG * 0.9935), bend = Math.acos(clamp((d * d - THIGH * THIGH - SHIN * SHIN) / (2 * THIGH * SHIN), -1, 1));
  out[0] = Math.atan2(f, -z) + Math.asin(clamp((SHIN * Math.sin(bend)) / d, -1, 1)); out[1] = bend;
}
/** Rises from nothing to 1 at `at` and falls to nothing again, level at both ends. */
const hump = (u: number, at: number): number => { if (u <= 0 || u >= 1) return 0; const a = 2 * Math.max(1, at / (1 - at)), b = (a * (1 - at)) / at; return Math.pow(u / at, a) * Math.pow((1 - u) / (1 - at), b); };
const frac = (x: number): number => x - Math.floor(x);
const fp: FootPose = { x: 0, y: 0, z: 0, hd: 0, pitch: 0, planted: true, knee: 0, aimed: false, kx: 1, ky: 0, kz: 0 };

/** Metres covered by a full cycle at a steady speed. */
export const strideLength = (v: number): number => (v < 0.05 ? 0.7 : v / cadenceOf(v));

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

// ---- recorded movements on a person ----------------------------------------------------------------------------------

/** When each foot of a recording stands on the ground, and the even path the body takes through it. */
interface Track { n: number; down: readonly [Uint8Array, Uint8Array]; x: Float32Array; y: Float32Array }
const TRACK_FPS = 60, tracks = new Map<ClipName, Track>(), _look: Moment = makeMoment();
export function trackOf(name: ClipName): Track {
  let T = tracks.get(name);
  if (T) return T;
  const n = Math.round(clipLength(name) * TRACK_FPS) + 1, down = [new Uint8Array(n), new Uint8Array(n)] as const, px = new Float32Array(n), py = new Float32Array(n), x = new Float32Array(n), y = new Float32Array(n), b = [new Float32Array(n * 3), new Float32Array(n * 3)];
  for (let i = 0; i < n; i++) {
    clipAt(_look, name, i / TRACK_FPS); px[i] = _look.px; py[i] = _look.py;
    // the ball of the foot, which stays where it is while the heel comes up or the foot turns on it
    for (let s = 0; s < 2; s++) { const F = _look.feet[s]; b[s][i * 3] = F.x + Math.cos(F.hd) * 0.125; b[s][i * 3 + 1] = F.y + Math.sin(F.hd) * 0.125; b[s][i * 3 + 2] = F.z; }
  }
  for (let s = 0; s < 2; s++) {
    const d = down[s], q = b[s];
    let low = Infinity; for (let i = 0; i < n; i++) low = Math.min(low, q[i * 3 + 2]);
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 2), c = Math.min(n - 1, i + 2); const go = (Math.hypot(q[c * 3] - q[a * 3], q[c * 3 + 1] - q[a * 3 + 1]) / (c - a)) * TRACK_FPS, z = q[i * 3 + 2] - low; d[i] = (z < 0.05 && go < 0.75) || (z < 0.1 && go < 0.45) ? 1 : 0; }
    // neither a step nor a stand of a few hundredths of a second is one
    for (const v of [0, 1]) for (let i = 1; i < n; i++) if (d[i] === v && d[i - 1] !== v) { let e = i; while (e < n && d[e] === v) e++; if (e < n && e - i < 5) d.fill(1 - v, i, e); i = e; }
  }
  // (beyond both ends the body is taken to go on as it did there)
  const W = 14, end = (a: Float32Array, i: number): number => (i < 0 ? a[0] + (a[0] - a[Math.min(n - 1, -i)]) : i > n - 1 ? a[n - 1] + (a[n - 1] - a[Math.max(0, 2 * (n - 1) - i)]) : a[i]);
  for (let i = 0; i < n; i++) { let w = 0, sx = 0, sy = 0; for (let k = -2 * W; k <= 2 * W; k++) { const g = Math.exp((-0.5 * k * k) / (W * W)); w += g; sx += g * end(px, i + k); sy += g * end(py, i + k); } x[i] = sx / w; y[i] = sy / w; }
  T = { n, down, x, y }; tracks.set(name, T);
  return T;
}
function along(a: Float32Array, t: number): number { const x = clamp(t * TRACK_FPS, 0, a.length - 1), i = Math.min(a.length - 2, Math.floor(x)); return lerp(a[i], a[i + 1], x - i); }
/** How far the body has come in a recording by `t`, ahead and to the left, evened out: the way a person is moved who plays it. */
export function pathOf(name: ClipName, t: number, mirror: boolean, out: [number, number]): [number, number] { const T = trackOf(name); out[0] = along(T.x, t); out[1] = (mirror ? -1 : 1) * along(T.y, t); return out; }

/** Trunk and arms of `o` go `k` of the way to those of `b`; the feet stay as they are. */
export function overlay(o: Moment, b: Moment, k: number, trunk = 1): Moment {
  if (k <= 0) return o;
  const q = k * trunk;
  o.pz += (b.pz - o.pz) * q; o.hipYaw += wrapAngle(b.hipYaw - o.hipYaw) * q; o.hipLean += (b.hipLean - o.hipLean) * q; o.hipBend += (b.hipBend - o.hipBend) * q; o.chestYaw += (b.chestYaw - o.chestYaw) * q; o.chestLean += (b.chestLean - o.chestLean) * q; o.chestBend += (b.chestBend - o.chestBend) * q;
  for (let i = 0; i < 2; i++) { const p = o.arms[i], r = b.arms[i]; p.x += (r.x - p.x) * k; p.y += (r.y - p.y) * k; p.z += (r.z - p.z) * k; p.kx += (r.kx - p.kx) * k; p.ky += (r.ky - p.ky) * k; p.kz += (r.kz - p.kz) * k; }
  return o;
}

/** How a recording is put on a person. */
export interface Playing {
  name: ClipName; /** seconds into it */ t: number; /** with the other hand */ mirror: boolean;
  /** he covers the ground the recording does; otherwise he stays where he is and only sways about it */ goes: boolean;
  /** the way the recording faces, against his heading */ turn: number;
  /** feet that belong to somebody else: 1 left, 2 right */ but: number;
  /** the heading he will have when it is done, if he is still turning into it: that is where his feet go. NaN: the one he has */ aim: number;
}
const _path: [number, number] = [0, 0], _next = makeMoment(), _add = new Float64Array(9);

export class Motion {
  time = NaN; dt = 0;
  x = 0; y = 0;
  /** direction the body really faces, following the heading */ yaw = 0; private yawV = 0;
  /** velocity, and acceleration with the jolts taken out */ vx = 0; vy = 0; ax = 0; ay = 0;
  /** how far that has tipped the body over, which takes longer still */ private bx = 0; private by = 0; private bxv = 0; private byv = 0;
  /** 0 fresh .. 1 blowing hard */ puff = 0;
  /** where he is in a breath, 0..1 in and out */ breath = 0;
  /** velocity as the legs know it: a leg in the air cannot change its mind at once */ private lx = 0; private ly = 0;
  phase = 0; walking = false; /** cycles a second at the moment, and how many more an action asks for, to meet the ball on the right foot */ pace = 1.4; catchUp = 0; private hurry = 0;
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
  /** 1 while he waits close to the bat with his hands together, and going down to 0 once he does something else */ hands = 0;
  /** seconds for which what he looks at has stayed where it is */ settled = 0; private seenX = 0; private seenY = 0;
  /** keeps account of that */ sees(x: number, y: number): void { this.settled = Math.hypot(x - this.seenX, y - this.seenY) < 0.03 ? this.settled + this.dt : 0; this.seenX = x; this.seenY = y; }
  /** cycles a second as the recording is asked for them: they change gradually, or a foot in the air hops */ private beat = 0;
  /** how far off their usual places, over the ground, his feet come down for the way he speeds up, brakes or turns */ private sx = 0; private sy = 0;
  /** free use of the action being played */ memo = 0; /** where the ball was, from the body, when it came into the hands */ readonly mark: Vec3 = [0, 0, 0]; /** the same for the whole body, which cannot follow a change of mind as a hand can */ readonly lag: Vec3 = [0, 0, 0];
  /** the walk or run of this moment as recorded, and how much of it there is: none in a shuffle to the side */ private readonly g: Moment = makeMoment(); private rec = 0; /** which way he went a moment ago */ private course = 0; /** the speed whose way of moving he has, m/s */ private like = 0;
  /** the trunk as it was last shown, in the terms of `Trunk`, how fast that was changing, and whether a recording had it */ readonly shown = new Float64Array(KEYS.length); private readonly shownV = new Float64Array(KEYS.length); private taped = false;
  /** the recording being played: its name, where it is, how fast it runs, where it began, a number for this playing */ private clip = ''; private clipAct = -1; private clipT = 0; private clipRate = 1; private clipX = 0; private clipY = 0; private clipN = 0;
  /** what the trunk still differs from it since it took over, and how fast that is going */ private readonly gap = new Float64Array(KEYS.length); private readonly gapV = new Float64Array(KEYS.length);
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
    this.x = length - this.x; this.y = -this.y; this.yaw += Math.PI; this.course += Math.PI; this.sx = -this.sx; this.sy = -this.sy;
    this.vx = -this.vx; this.vy = -this.vy; this.lx = -this.lx; this.ly = -this.ly; this.ax = -this.ax; this.ay = -this.ay;
    this.bx = -this.bx; this.by = -this.by; this.bxv = -this.bxv; this.byv = -this.byv;
    for (const f of this.feet) { f.x = length - f.x; f.y = -f.y; f.hd += Math.PI; f.h0 += Math.PI; f.rx = -f.rx; f.ry = -f.ry; f.gx = -f.gx; f.gy = -f.gy; f.ox = -f.ox; f.oy = -f.oy; f.now[0] = -f.now[0]; f.now[1] = -f.now[1]; f.now[3] += Math.PI; }
  }

  /** The picture cuts to him standing there: nothing he was doing before is carried on, not even where his feet were. */
  cut(): void { this.time = NaN; this.anew = true; }
  private anew = false;
  /** He goes on from a pose that was made elsewhere: his feet are where that has them. */
  carryOn(): void { this.anew = false; }
  /** Starts again from the pose on screen if there is one here, otherwise from a natural stand or stride. */
  private restart(m: Walker, vx: number, vy: number): void {
    this.dt = 0; this.x = m.x; this.y = m.y; this.dip = this.dipV = 0; this.yaw = m.hd; this.yawV = 0; this.ax = this.ay = this.bx = this.by = this.bxv = this.byv = 0; this.vx = this.lx = vx; this.vy = this.ly = vy; this.fresh = true; this.puff = 0; this.breath = m.seed; this.still = m.v < 0.3 ? 1 : 0;
    this.swayF = this.swayFv = this.swayL = this.swayLv = 0; this.act = ''; this.like = m.v / m.scale; this.walking = m.v > 0.3; this.phase = frac(m.travelled / strideLength(m.v) + m.seed);
    const r = m.rig, near = !this.anew && r !== undefined && Number.isFinite(r.time) && Math.hypot(r.x - m.x, r.y - m.y) < 0.4, c = Math.cos(m.hd), s = Math.sin(m.hd), D = (contactOf(m.v) / cadenceOf(m.v)) * m.v;
    this.anew = false;
    // the rhythm of a walk already under way is taken from its feet, by setting off with them
    if (near) this.walking = false;
    for (let i = 0; i < 2; i++) {
      const F = this.feet[i], side = i === 0 ? 1 : -1, w = side * EASY.width * m.scale;
      F.u = 0; F.tag = -1; F.done = false; F.since = 9; F.down = true;
      if (near) { footOn(r as Rig, i as 0 | 1, fp); F.x = fp.x; F.y = fp.y; F.hd = fp.hd; F.z = fp.z; F.pitch = fp.pitch; F.knee = fp.knee; if (Math.hypot(F.x - m.x, F.y - m.y) < 1.1) { if (!fp.planted || F.z > 0.01) { F.down = false; F.u = 0; F.from = -1; F.dur = 0.22; this.lift(F); } continue; } }
      F.hd = m.hd + side * EASY.out; F.z = F.pitch = F.knee = 0;
      if (this.walking && Math.cos(m.dir - m.hd) > 0.7) {
        const T = gaitAt(this.g, m.v / m.scale, this.phase, hash(m.seed * 53 + 7)).feet[i], cd = Math.cos(m.dir), sd = Math.sin(m.dir), p = frac(this.phase + i * 0.5);
        F.x = m.x + (cd * T.x - sd * T.y) * m.scale; F.y = m.y + (sd * T.x + cd * T.y) * m.scale; F.hd = m.dir + T.hd; F.pitch = F.heel = T.pitch;
        if (p >= contactOf(m.v)) { F.z = T.z * m.scale; F.from = Math.min(0.9, p); this.lift(F); F.rec = true; F.ox = F.oy = F.oz = F.oh = F.op = 0; }
        continue;
      }
      let along = 0;
      if (this.walking) {
        const p = frac(this.phase + i * 0.5), duty = contactOf(m.v), ahead = Math.min(0.33, 0.45 * D);
        if (p < duty) { along = ahead - (p / duty) * D; F.pitch = 0.95 * smooth(0.5, 1, p / duty); } else { const q = smooth(0, 1, (p - duty) / (1 - duty)); along = lerp(ahead - D, ahead, q); F.pitch = 0.95 * (1 - q); }
      }
      F.x = m.x - s * w + Math.cos(m.dir) * along; F.y = m.y + c * w + Math.sin(m.dir) * along;
      if (this.walking && frac(this.phase + i * 0.5) >= contactOf(m.v)) { F.down = false; F.from = Math.min(0.9, frac(this.phase + i * 0.5)); this.lift(F); }
    }
  }

  private lift(F: Foot): void { F.rec = false; F.hip0 = F.hip; F.kn0 = F.kn; F.hipV0 = F.hipV; F.knV0 = F.knV; F.legs = false; F.rx = F.x - this.x; F.ry = F.y - this.y; F.h0 = F.hd; F.p0 = F.pitch; F.k0 = F.knee; F.z0 = F.z; F.u = 0; F.u0 = -1; F.set = false; F.down = false; F.since = 0; }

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
    if (held === 3) { this.walking = false; this.beat = 0; for (const F of this.feet) F.legs = false; return; }
    const duty = clamp(contactOf(v) + 0.012 * clamp(-push - 1, 0, 6), 0.2, 0.66);
    if (!this.walking && v > 0.13 && held === 0) {
      // set off with whichever foot is further behind, or carry on the step already begun
      this.walking = true; L.heel = L.pitch; R.heel = R.pitch; L.bend = R.bend = 0.991;
      const la = (L.x - this.x) * cd + (L.y - this.y) * sd, ra = (R.x - this.x) * cd + (R.y - this.y) * sd, i = !L.down ? 0 : !R.down ? 1 : la < ra - 0.02 ? 0 : ra < la - 0.02 ? 1 : m.seed > 0.5 ? 1 : 0, F = this.feet[i];
      this.phase = frac(duty + (F.down ? 0.001 : F.u * (1 - duty)) - i * 0.5);
      if (!F.down) F.from = duty;
      // and the other one, if that is off the ground as well, comes down in the time it takes
      const O = this.feet[1 - i]; if (!O.down && O.tag !== -2) { O.tag = -3; this.lift(O); }
    }
    if (this.walking && v < 0.1 && L.down && R.down) { this.walking = false; this.like = this.beat = this.sx = this.sy = 0; }
    if (this.walking) {
      const on = smooth(0.5, 0.86, fwd), who = hash(m.seed * 53 + 7);
      this.rec += (on - this.rec) * q;
      let f = cadenceOf(v) * lerp(1.06, 0.95, clamp01((k - 0.92) * 6)) * (0.985 + 0.03 * m.seed);
      // short quick steps to get going, and to pull up; sideways they are shorter still
      if (push > 0.8 && v < 5.2) f = Math.max(f, 1.12 + 0.15 * Math.min(push, 5));
      if (push < -1.5) f += 0.07 * Math.min(-push - 1.5, 6);
      f *= 1 + (0.6 * lat + 0.75 * Math.max(0, -fwd)) * (1 - 0.7 * fast);
      if (v < 0.8 && !(L.down && R.down)) f = Math.max(f, 1.05);
      // (the pace by itself is what an action reckons with; what it asks for on top comes and goes within a few frames)
      this.pace = f; this.hurry += (this.catchUp - this.hurry) * (1 - Math.exp(-dt / 0.05)); f += this.hurry; this.catchUp = 0;
      this.phase = frac(this.phase + f * dt);
      this.beat = this.fresh || !this.beat ? f : this.beat + (f - this.beat) * (1 - Math.exp(-dt / 0.06));
      const D = (duty / f) * v, ahead = Math.min(0.39, Math.min(lerp(0.33, 0.3, run), 0.45 * D) + 0.026 * clamp(-push - 1, 0, 8)), width = lerp(lerp(s.width * 0.8, 0.045, run), Math.max(s.width, 0.1 + 0.42 * D), lat);
      // the recorded walk or run at this moment. Setting off, a runner's feet come down behind him; pulling up, in front; in a curve, on the outside
      this.like += (v / k + 0.4 * clamp(push, 0, 5) * smooth(0, 0.6, v) - this.like) * (1 - Math.exp(-dt / 0.13));
      const like = this.like, G = gaitAt(this.g, v / k, this.phase, who, this.beat, like), curve = -this.ax * sd + this.ay * cd;
      const shift = push > 0 ? -0.03 * Math.min(push, 6) : 0.032 * clamp(-push - 0.6, 0, 8), sideways = -0.034 * clamp(curve, -8, 8), ease = this.fresh ? 1 : 1 - Math.exp(-dt / 0.07), lifted = smooth(-0.15, 0.95, v) * (1 - 0.4 * smooth(0, 2, like - v / k)), course = m.dir - 0.5 * rel, swerve = Math.abs(wrapAngle(course - this.course)) > 0.3;
      this.course = course; this.sx += (cd * shift - sd * sideways - this.sx) * ease; this.sy += (sd * shift + cd * sideways - this.sy) * ease;
      const flat = smooth(0.25, 1.1, v), land = fwd > 0 ? lerp(-0.3, lerp(-0.12, 0.06, fast), run) * flat * fwd : 0.35 * -fwd * flat, off = lerp(0.98, 1.08, run) * flat * Math.max(0.15, fwd);
      for (let i = 0; i < 2; i++) {
        if (held & (i + 1)) continue;
        const F = this.feet[i], side = i === 0 ? 1 : -1, p = frac(this.phase + i * 0.5), far = Math.hypot(F.x - this.x, F.y - this.y), W = G.feet[i], rx = (cd * W.x - sd * W.y + this.sx) * k, ry = (sd * W.x + cd * W.y + this.sy) * k;
        { const o = F.then; F.then = F.now; F.now = o; o[0] = rx; o[1] = ry; o[2] = W.z * k * lifted; o[3] = course + W.hd; o[4] = W.pitch * flat; o[5] = this.time; }
        // (a runner's toes are off the ground a little before the end of what counts as his stance: they leave it when the recorded ones do)
        if (F.down && ((p >= duty && p < 0.95) || (on > 0.5 && p > 0.5 * duty && p < 0.95 && G.feet[i].z > LEAVES) || ((F.over > lerp(0.055, 0.02, run) * k || far > 0.82 * k) && p > 0.1 && (F.x - this.x) * this.lx + (F.y - this.y) * this.ly < 0))) {
          F.from = Math.max(0, p - f * dt); this.lift(F);
        }
        if (F.down) {
          const u = p / duty;
          this.pivot(F, k);
          F.heel += (lerp(land * (1 - smooth(0, 0.2, u)) + off * smooth(lerp(0.5, 0.3, run), 1.05, u), G.feet[i].pitch * flat, on) - F.heel) * (1 - Math.exp(-lerp(45, 110, on) * dt)); F.bend = lerp(0.991, 0.965, smooth(0.62, 1, u) * flat * Math.max(0, fwd)); F.z = 0; F.knee = 0;
          continue;
        }
        // a foot the body has been carrying takes its step from where it is
        if (F.tag === -2) { F.tag = -3; this.lift(F); }
        // it goes over into the recorded step from where that was a moment ago, so that it leaves with the speed the recorded one has
        if (F.u0 < 0 && F.tag !== -3 && on > 0.5 && !F.rec) {
          F.rec = true; const o = F.then, known = dt > 0 && Math.abs(o[5] - this.time + dt) < 1e-4;
          F.ox = known ? F.rx + this.vx * dt - o[0] : F.rx - rx; F.oy = known ? F.ry + this.vy * dt - o[1] : F.ry - ry; F.oz = F.z0 - (known ? o[2] : W.z * k * lifted); F.oh = wrapAngle(F.h0 - (known ? o[3] : course + W.hd)); F.op = F.p0 - (known ? o[4] : W.pitch * flat);
        }
        if (F.rec) {
          const begun = F.from < 0 ? duty : F.from;
          F.u = p > begun - 1e-4 ? Math.max(F.u, clamp01((p - begun) / (1 - begun))) : p < duty || F.u > 0.5 ? 1 : F.u; F.u0 = F.u; F.legs = false;
          const u = F.u, e = 1 - smooth(0, 0.92, u), quick = 1 - smooth(0, 0.42, u);
          // he goes another way all at once: the foot carries on from where it is
          if (swerve && !this.fresh && e > 0.06) { F.ox = clamp((F.x - this.x - rx) / e, -0.9, 0.9); F.oy = clamp((F.y - this.y - ry) / e, -0.9, 0.9); F.oh = wrapAngle(F.hd - course - W.hd) / e; F.op = quick > 0.06 ? (F.pitch - W.pitch * flat) / quick : 0; }
          F.knee = F.k0 * e;
          F.x = this.x + rx + F.ox * e; F.y = this.y + ry + F.oy * e; F.hd = course + W.hd + F.oh * e; F.pitch = W.pitch * flat + F.op * quick;
          // it never brushes along the grass; the recorded foot comes to the ground hardly moving over it any more, and the ground does the rest (see momentum.ts)
          F.z = Math.max(W.z * k * lifted + F.oz * quick, 0.013 * k * smooth(0, 0.1, u) * smooth(0, 0.07, 1 - u));
          if (F.u >= 1) { F.down = true; F.rec = false; F.z = 0; F.since = 0; F.heel = F.pitch; F.bend = 0.991; }
          continue;
        }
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
    this.rec *= 1 - q;
    // standing: a foot steps when it is not where it is needed, one at a time
    let busy = false;
    for (let i = 0; i < 2; i++) if (!(held & (i + 1)) && !this.feet[i].down) busy = true;
    let worst = -1, most = 0.055;
    for (let i = 0; i < 2; i++) {
      if (held & (i + 1)) continue;
      const F = this.feet[i], side = i === 0 ? 1 : -1, f = side * s.stagger * k, w = side * s.width * k, gx = c * f - n * w, gy = n * f + c * w, hd = this.yaw + side * s.out, heel = s.free === i ? s.lift ?? 0 : s.heel;
      const dist = Math.hypot(this.x + gx - F.x, this.y + gy - F.y), err = dist + 0.15 * Math.abs(wrapAngle(hd - F.hd));
      if (F.down) {
        this.pivot(F, k);
        F.pitch += (heel - F.pitch) * (1 - Math.exp(-(heel > s.heel ? 5 : 14) * dt)); F.z *= Math.exp(-20 * dt); F.knee *= Math.exp(-12 * dt);
        if (!busy && err > most && Math.min(L.since, R.since) > 0.05) { most = err; worst = i; }
        continue;
      }
      if (F.tag === -2) { F.tag = -1; F.dur = 0.26; this.lift(F); }
      F.u = Math.min(1, F.u + dt / F.dur);
      const u = F.u, d0 = Math.hypot(gx - F.rx, gy - F.ry);
      this.swing(F, u, gx, gy, 0, 0, cd, sd);
      F.z = F.z0 * (1 - smooth(0, 0.6, u)) + smooth(-0.03, 0.35, u) * smooth(0, 0.3, 1 - u) * Math.min(0.085, 0.024 + 0.1 * d0) * k; F.hd = F.h0 + wrapAngle(hd - F.h0) * smooth(0, 0.9, u);
      F.pitch = lerp(F.p0, heel, smooth(0.2, 1, u)) + 0.35 * Math.sin(Math.PI * Math.min(1, u * 1.3)) * Math.min(1, d0 * 5); F.knee *= 1 - u;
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
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), f = this.bx * c + this.by * s, l = -this.bx * s + this.by * c;
    // the stride itself: rise and fall, weight from foot to foot, the free hip dropping, shoulders against hips
    const duty = contactOf(m.v), ph = this.phase * TAU, mid = (duty / 2) * TAU, over = Math.cos(ph - mid), reach = Math.cos(ph), fast = smooth(3.4, 7.2, m.v), fwd = this.ahead;
    const bobAt = (p: number): number => (run > 0.5 ? -Math.cos(2 * (p - mid)) : -Math.cos(2 * p - TAU * 0.13)), bob = bobAt(ph), swell = go * lerp(0.017, lerp(0.038, 0.03, fast), run) * Math.abs(run - 0.5) * 2, rise = bob * swell, G = this.g, R = this.rec * go, own = 1 - this.rec;
    const leanF = clamp(f / 9.8 * 0.5, -0.26, 0.42) + this.go * lerp(0.035, lerp(0.09, 0.15, fast), run) * fwd * own, leanL = clamp(l / 9.8 * 0.6, -0.3, 0.3);
    // turning on the spot, the hips stay with the feet a little
    // (by sines, because a body that turns past a planted foot must not flip from one side to the other)
    const feetYaw = (1 - go) * 0.22 * Math.tanh(Math.sin(this.feet[0].hd - this.yaw) + Math.sin(this.feet[1].hd - this.yaw)), A = _add;
    // (low, back, side; hips turned, leaning, bent; the same for the chest)
    A[0] = HIP_H - 0.008 - lerp(HIP_H - 0.008 - go * lerp(0.026, 0.05, run) + rise, G.pz, R) + 0.011 * R * clamp(-this.push - 1.5, 0, 7);
    A[1] = go * 0.012 * own + G.px * R; A[2] = go * over * lerp(0.02, 0.01, run) * own + G.py * R;
    A[3] = -go * fwd * reach * lerp(0.085, 0.15, run) * own + feetYaw + G.hipYaw * R; A[4] = leanF * 0.62 + G.hipLean * R; A[5] = go * Math.cos(ph - mid - 0.25) * lerp(0.075, 0.06, run) * own - leanL * 0.6 + G.hipBend * R;
    A[6] = go * fwd * Math.cos(ph - 0.22) * lerp(0.17, lerp(0.34, 0.42, fast), run) * own - feetYaw * 0.8 + this.swayL * 0.12 + G.chestYaw * R; A[7] = leanF * 0.38 + this.swayF * 0.1 + G.chestLean * R; A[8] = -go * Math.cos(ph - mid - 0.5) * lerp(0.07, 0.05, run) * own - leanL * 0.3 + G.chestBend * R;
    // a recording has had the trunk until now: it goes on from there
    if (this.taped && !this.fresh) { for (let i = 0; i < KEYS.length; i++) { at[i] = this.shown[i] - A[i]; sp[i] = this.shownV[i]; } this.dip = this.dipV = 0; }
    this.taped = false; this.clip = '';
    if (this.fresh) { for (let i = 0; i < KEYS.length; i++) { at[i] = want[KEYS[i]]; sp[i] = 0; } }
    else if (dt > 0) {
      const e = Math.exp(-z * w * dt), wd = w * Math.sqrt(Math.max(1e-4, 1 - z * z)), cs = Math.cos(wd * dt), sn = Math.sin(wd * dt) / wd;
      for (let i = 0; i < KEYS.length; i++) { const t = want[KEYS[i]], x = at[i] - t, v = sp[i], a = v + z * w * x; at[i] = t + e * (x * cs + a * sn); sp[i] = e * (v * cs - (z * w * a + wd * wd * x) * sn); }
    }
    for (let i = 0; i < KEYS.length; i++) A[i] += at[i];
    this.trunk(P, m, A);
    this.legs(P, m, (bobAt(0) - bob) * swell, run);
    // the knees point where the recorded ones do; over hips much lower than those, square to the leg, so that they cannot turn over
    const deep = smooth(0.05, 0.2, G.pz - P.pz / k);
    if (R > 0.02) for (const i of [0, 1] as const) {
      const F = this.feet[i], W = G.feet[i], cd = Math.cos(m.dir), sd = Math.sin(m.dir), t = this.yaw + 0.5 * wrapAngle(F.hd - this.yaw), n = Math.hypot(W.kx, W.ky, W.kz) || 1, w = R * smooth(1, 0, Math.abs(F.knee));
      const x = lerp(Math.cos(t), (cd * W.kx - sd * W.ky) / n, w), y = lerp(Math.sin(t), (sd * W.kx + cd * W.ky) / n, w), z = lerp(0.05 + F.knee, W.kz / n, w);
      this.knee(P, i, k, x, y, z, deep);
    }
    this.measure(P, k);
  }
  /**
   * Points a knee along (x, y, z), or `square` to the leg in the plane between where he and his foot face. That also goes for
   * a leg that is all but straight: markers cannot tell which way such a knee points, so a recording has it anywhere.
   */
  private knee(P: BodyPose, i: 0 | 1, k: number, x: number, y: number, z: number, square = 0): void {
    const F = this.feet[i], t = this.yaw + 0.5 * wrapAngle(F.hd - this.yaw), h = _hips[i], q = rollOver(F.pitch), ct = Math.cos(t), st = Math.sin(t), dx = F.x + q.ahead * k * Math.cos(F.hd) - h[0], dy = F.y + q.ahead * k * Math.sin(F.hd) - h[1], b = F.z + q.up * k - h[2];
    square = Math.max(square, smooth(0.9, 0.975, Math.hypot(dx, dy, b) / (LEG * k)));
    if (square > 0) { const a = dx * ct + dy * st, l = Math.hypot(a, b) || 1, n = Math.hypot(x, y, z) || 1; x = lerp(x / n, (-b / l) * ct, square); y = lerp(y / n, (-b / l) * st, square); z = lerp(z / n, a / l, square); }
    aimKnee(P.feet[i], x, y, z);
  }
  /** Trunk into the pose: low, back, side; hips turned, leaning, bent; the same for the chest. */
  private trunk(P: BodyPose, m: Walker, A: Float64Array): void {
    const k = m.scale, c = Math.cos(this.yaw), s = Math.sin(this.yaw), { shown, shownV, dt } = this;
    for (let i = 0; i < KEYS.length; i++) { shownV[i] = dt > 0 && !this.fresh ? (A[i] - shown[i]) / dt : 0; shown[i] = A[i]; }
    P.yaw = this.yaw; P.stretch = 0; P.blink = this.blink(m.seed); P.time = this.time; P.own = true; P.level = 0.85;
    P.px = this.x + (c * A[1] - s * A[2]) * k; P.py = this.y + (s * A[1] + c * A[2]) * k; P.pz = (HIP_H - 0.008 - A[0]) * k;
    P.hipYaw = A[3]; P.hipLean = A[4]; P.hipBend = A[5]; P.chestYaw = A[6]; P.chestLean = A[7]; P.chestBend = A[8];
  }
  /** Feet into the pose, heels raised and hips lowered as far as the legs need it. */
  private legs(P: BodyPose, m: Walker, later: number, run: number, loose = false, hung = false): void {
    const k = m.scale, dt = this.dt, c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    // the hips come down quickly when a leg is at full stretch, and rise again in their own time
    const ch = Math.cos(P.hipYaw), sh = Math.sin(P.hipYaw), tilt = Math.sin(P.hipBend) * HIP_OUT, J = _hips;
    let need = 0;
    for (let i = 0; i < 2; i++) {
      const F = this.feet[i], side = i === 0 ? HIP_OUT : -HIP_OUT, h = J[i];
      h[0] = P.px - (s * ch + c * sh) * side * k; h[1] = P.py + (c * ch - s * sh) * side * k; h[2] = P.pz - (HIP_DROP + (i ? -tilt : tilt)) * k;
      // (a heel comes up in its own time, also when he sets off with that leg already far behind him)
      if (F.down && (this.walking || this.taped)) { const up = this.roll(F, h, k); F.pitch = this.fresh ? up : Math.min(up, F.pitch + lerp(8, 22, run) * dt); }
      const real = F.down || (F.rec && !hung), soon = real ? 1 : loose ? 0 : smooth(this.taped ? 0.8 : 0.4, 1, F.u);
      if (soon <= 0) { F.over = 0; continue; }
      // a foot in the air counts by where it will come down
      const { ahead, up } = rollOver(real ? F.pitch : Math.min(0, F.pitch)), fx = real || F.u0 < 0 ? F.x : this.x + F.gx, fy = real || F.u0 < 0 ? F.y : this.y + F.gy, d = Math.hypot(fx + Math.cos(F.hd) * ahead * k - h[0], fy + Math.sin(F.hd) * ahead * k - h[1]), L = LEG * 0.99 * k;
      F.over = soon * (h[2] - up * k - (F.rec ? F.z : 0) - Math.sqrt(Math.max(0.05, L * L - d * d)));
      need = Math.max(need, F.over);
    }
    if (dt > 0) {
      const want = need > this.dip ? Math.min(1.9, (need - this.dip) / dt) : Math.max(-11 * this.dip, (need - this.dip) / dt);
      this.dipV += clamp(want - this.dipV, -55 * dt, 110 * dt); this.dip = Math.max(0, this.dip + this.dipV * dt);
    } else if (this.fresh) { this.dip = need; this.dipV = 0; }
    P.pz -= this.dip;
    for (let i = 0; i < 2; i++) { J[i][2] -= this.dip; this.limb(this.feet[i], J[i], m, k, later); }
    // over low hips a leg cannot fold as it does in a run: the foot swings through nearer to the ground
    for (let i = 0; i < 2; i++) {
      const F = this.feet[i], h = J[i]; if (F.down || loose) continue;
      const { ahead, up } = rollOver(F.pitch), d = Math.hypot(F.x + Math.cos(F.hd) * ahead * k - h[0], F.y + Math.sin(F.hd) * ahead * k - h[1]) / k, e = h[2] / k - up - F.z / k, D = Math.hypot(d, e), least = 0.36, over = least - D;
      if (over > -0.08) { const to = D + (over > 0.08 ? over : (over + 0.08) ** 2 / 0.32), z = h[2] / k - up - Math.sqrt(Math.max(0, to * to - d * d)); if (z * k < F.z) F.z = Math.max(Math.min(F.z, 0.02 * k), z * k); }
    }
    for (let i = 0; i < 2; i++) { const F = this.feet[i]; setFoot(P.feet[i], F.x, F.y, F.hd, F.z, F.pitch, F.down && F.over - this.dip < 0.02, F.knee); }
  }

  /** The trunk of a moment, which it goes over into with the swing it has when that is the `first` of its kind. */
  private over(P: BodyPose, m: Walker, o: Moment, bx: number, by: number, turn: number, first: boolean, w = 12.5): void {
    const { gap, gapV, shown, shownV, dt } = this, ct = Math.cos(turn), st = Math.sin(turn), A = _add;
    A[0] = HIP_H - 0.008 - o.pz; A[1] = ct * (o.px - bx) - st * (o.py - by); A[2] = st * (o.px - bx) + ct * (o.py - by); A[3] = o.hipYaw + turn; A[4] = o.hipLean; A[5] = o.hipBend; A[6] = o.chestYaw; A[7] = o.chestLean; A[8] = o.chestBend;
    if (first) { for (let i = 0; i < KEYS.length; i++) { gap[i] = this.fresh ? 0 : shown[i] - A[i]; gapV[i] = this.fresh ? 0 : shownV[i]; } gap[0] += this.dip; this.dip = this.dipV = 0; }
    else if (dt > 0) { const e = Math.exp(-w * dt); for (let i = 0; i < KEYS.length; i++) { const j = gapV[i] + w * gap[i]; gap[i] = (gap[i] + j * dt) * e; gapV[i] = (gapV[i] - w * j * dt) * e; } }
    for (let i = 0; i < KEYS.length; i++) A[i] += gap[i];
    this.taped = true; this.walking = false; this.rec = 0;
    this.trunk(P, m, A);
  }
  /** A body off its feet: the trunk is given moment by moment in `o`, as is each ankle and the way its knee points unless that foot still stands. Heading frame, from where the person is. (`hung`: with both feet in the air nothing draws the hips down.) */
  thrown(P: BodyPose, m: Walker, o: Moment, w = 14, hung = false): void {
    const first = this.clip !== 'thrown' || this.clipAct !== this.serial, c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    if (first) { this.clip = 'thrown'; this.clipAct = this.serial; this.clipN++; }
    this.over(P, m, o, 0, 0, 0, first, w);
    for (const i of [0, 1] as const) { const F = this.feet[i], W = o.feet[i]; F.since += this.dt; if (F.down && W.pitch < -8) continue; const p = Math.max(W.pitch, -0.5), r = rollOver(p), a = W.hd; this.carry(m, i, W.x - Math.cos(a) * r.ahead, W.y - Math.sin(a) * r.ahead, Math.max(0.005, W.z - r.up), a, p, 0, 0.15); }
    this.legs(P, m, 0, 1, true, hung);
    for (const i of [0, 1] as const) { const W = o.feet[i]; if (!this.feet[i].down) this.knee(P, i, m.scale, c * W.kx - s * W.ky, s * W.kx + c * W.ky, W.kz); }
    this.measure(P, m.scale);
  }

  /**
   * A moment `o` of a recording on this person, whole body. The feet stand where they come down, whatever the body does,
   * and take the recording's steps from wherever they are; the trunk goes over into it with the swing it has.
   */
  play(P: BodyPose, m: Walker, o: Moment, q: Playing, grip = 0.3): void {
    const k = m.scale, dt = this.dt, T = trackOf(q.name), yaw = this.yaw + q.turn, c = Math.cos(yaw), s = Math.sin(yaw);
    const first = this.clip !== q.name || this.clipAct !== this.serial || q.t < this.clipT - 0.05;
    if (first) { this.clip = q.name; this.clipAct = this.serial; this.clipX = o.px; this.clipY = o.py; this.clipN++; this.clipRate = 1.1; } else if (dt > 0) this.clipRate = clamp(Math.abs(q.t - this.clipT) / dt, 0.25, 3);
    this.clipT = q.t;
    if (q.goes) pathOf(q.name, q.t, q.mirror, _path); else { _path[0] = this.clipX; _path[1] = this.clipY; }
    const bx = _path[0], by = _path[1];
    this.over(P, m, o, bx, by, q.turn, first);
    // where the feet are in their steps
    const feet = Number.isNaN(q.aim) ? yaw : yaw + wrapAngle(q.aim + q.turn - yaw), cf = Math.cos(feet), sf = Math.sin(feet);
    const at = clamp(Math.round(q.t * TRACK_FPS), 0, T.n - 1);
    for (let i = 0; i < 2; i++) {
      if (q.but & (i + 1)) continue;
      const F = this.feet[i], W = o.feet[i], D = T.down[q.mirror ? 1 - i : i], stands = D[at] === 1, fx = W.x - bx, fy = W.y - by, rx = (cf * fx - sf * fy) * k, ry = (sf * fx + cf * fy) * k, hd = feet + W.hd;
      let land = at; while (land < T.n - 1 && !D[land]) land++;
      const left = Math.max(0, land / TRACK_FPS - q.t) / this.clipRate;
      let goal = land; while (goal > 0 && D[goal - 1]) goal--;
      F.since += dt; F.rec = F.legs = false; F.knee *= Math.exp(-14 * dt); F.bend = 0.991; F.u0 = -1;
      if (this.fresh) { F.x = this.x + rx; F.y = this.y + ry; F.hd = hd; F.z = stands ? 0 : W.z * k; F.pitch = F.heel = W.pitch; F.down = stands; F.oh = F.op = F.ox = F.oy = F.oz = 0; F.clip = this.clipN; F.c0 = q.t; F.u = 0; F.tag = -2; continue; }
      const off = Math.hypot(F.x - this.x - rx, F.y - this.y - ry);
      if (F.down) {
        if (F.clip !== this.clipN) { F.clip = this.clipN; F.oh = wrapAngle(F.hd - hd); F.op = F.pitch - W.pitch; }
        // it lifts when the recorded one does, or when it stands where it is of no use
        let stay = at; while (stay < T.n - 1 && D[stay]) stay++;
        // (or when the body would have to go down to it)
        const far = F.over > 0.1 * k && off > 0.12 * k;
        if (stands ? (far || off > (stay - at > TRACK_FPS * 0.9 ? 0.07 : stay - at > 0.3 * TRACK_FPS * this.clipRate ? 0.3 : 0.75) * k) && this.feet[1 - i].down && F.since > 0.12 : left > 0.06) { this.lift(F); F.clip = -1; }
        else {
          if (Math.abs(F.oh) > 0.45) F.oh -= Math.sign(F.oh) * Math.min(5 * dt, Math.abs(F.oh) - 0.45);
          F.op *= Math.exp(-15 * dt);
          const h = hd + F.oh; F.x += (Math.cos(F.hd) - Math.cos(h)) * 0.125 * k; F.y += (Math.sin(F.hd) - Math.sin(h)) * 0.125 * k; F.hd = h; F.pitch = F.heel = W.pitch + F.op; F.z = 0;
          continue;
        }
      }
      // a new step, or the recorded foot was up and away again before he could put his down: he goes on from where it is to the next one
      if (F.clip !== this.clipN || F.goal !== goal) { F.goal = goal; F.clip = this.clipN; F.c0 = q.t; F.u = 0; F.from = -1; F.tag = -2; F.dur = this.clipRate < 0.8 ? clamp(0.2 + 0.4 * off / k, 0.22, 0.4) : clamp(0.09 + 0.28 * off / k, 0.1, 0.3); F.ox = F.x - this.x - rx; F.oy = F.y - this.y - ry; F.oz = F.z - W.z * k; F.oh = wrapAngle(F.hd - hd); F.op = F.pitch - W.pitch; F.over = 0; }
      // on its way: what it was off by dies away, and it comes down where the recorded one does
      F.u = stands ? Math.min(1, F.u + dt / F.dur) : Math.max(F.u, clamp01((q.t - F.c0) / Math.max(0.05, land / TRACK_FPS - F.c0)));
      const u = F.u, e = 1 - smooth(0, 0.92, u), quick = 1 - smooth(0, 0.42, u);
      F.x = this.x + rx + F.ox * e; F.y = this.y + ry + F.oy * e; F.hd = hd + F.oh * e; F.pitch = W.pitch + F.op * e;
      F.z = Math.max(0, W.z * k * (stands ? 0 : 1) + F.oz * (1 - smooth(0, 0.6, u)), 0.03 * k * smooth(0, 0.15, u) * smooth(0, 0.2, 1 - u));
      const set = stands ? 0 : smooth(0.78, 0.97, u);
      if (set > 0) {
        clipAt(_next, q.name, land / TRACK_FPS, q.mirror);
        if (q.goes) pathOf(q.name, land / TRACK_FPS, q.mirror, _path);
        const lx = _next.feet[i].x - _path[0], ly = _next.feet[i].y - _path[1];
        F.x = lerp(F.x, this.x + this.vx * left + (cf * lx - sf * ly) * k, set); F.y = lerp(F.y, this.y + this.vy * left + (sf * lx + cf * ly) * k, set);
      }
      if (u >= 1) { F.down = true; F.z = 0; F.since = 0; F.oh = wrapAngle(F.hd - hd); F.op = F.pitch - W.pitch; F.heel = F.pitch; F.tag = -1; }
    }
    this.legs(P, m, 0, 1);
    const half = (yaw + feet) / 2, ck = Math.cos(half), sk = Math.sin(half);
    for (const i of [0, 1] as const) {
      const W = o.feet[i], F = this.feet[i];
      if (!(q.but & (i + 1)) && Math.abs(F.knee) < 0.3) this.knee(P, i, k, ck * W.kx - sk * W.ky, sk * W.kx + ck * W.ky, W.kz);
      const H = o.arms[i]; carryArm(P.arms[i], H.x, H.y, H.z, clamp(Math.hypot(H.x, H.y, H.z), 0.2, 0.998), H.kx, H.ky, H.kz, grip);
    }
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
    // as recorded: the arm goes with the chest. One that is not free is carried half-way through its swing
    const R = this.rec * go, q = this.scratch.wq, o = B.SPINE2 * 4, H = this.g.arms, reach = UARM + F2;
    if (R > 0.002) for (let i = 0; i < 2; i++) {
      const A = H[i], O = H[1 - i], w = (i === 0 ? freeL : freeR) * 0.5 + 0.5, u = 1 - w, S = i === 0 ? J.shL : J.shR, j = i as 0 | 1;
      rotate(q, o, -(A.y * w - O.y * u), A.z * w + O.z * u, -(A.x * w + O.x * u), _v); rotate(q, o, -(A.ky * w - O.ky * u), A.kz * w + O.kz * u, -(A.kx * w + O.kx * u), _e);
      this.armTo(P, m, j, R, S[0] - _v[2] * reach + this.swayF * 0.12, S[1] - _v[0] * reach + this.swayL * 0.1, S[2] + _v[1] * reach, -_e[2], -_e[0], _e[1], lerp(0.28, 0.62, run));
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
    if (A.mode === 3 && w < 1) this.place(P, m, i);
    const x0 = A.x, y0 = A.y, z0 = A.z, px = A.px, py = A.py, pz = A.pz, g = A.grip;
    this.arm(P, m, i, f, l, z, ef, el, ez, grip);
    if (w >= 1) return;
    A.x = lerp(x0, A.x, w); A.y = lerp(y0, A.y, w); A.z = lerp(z0, A.z, w); A.px = lerp(px, A.px, w); A.py = lerp(py, A.py, w); A.pz = lerp(pz, A.pz, w); A.grip = lerp(g, grip, w);
  }
  /** The same, but the fist swings there round the shoulder, by way of the front: for reaches that go past the body. */
  armRound(P: BodyPose, m: Walker, i: 0 | 1, w: number, f: number, l: number, z: number, ef: number, el: number, ez: number, grip = 0.3): void {
    const A = P.arms[i];
    if (w <= 0) return;
    if (A.mode === 3 && w < 1) this.place(P, m, i);
    const S = i === 0 ? this.joint.shL : this.joint.shR, c = Math.cos(this.yaw), s = Math.sin(this.yaw), k = m.scale, sx = this.x + (c * S[0] - s * S[1]) * k, sy = this.y + (s * S[0] + c * S[1]) * k, sz = S[2] * k;
    const ax = A.x - sx, ay = A.y - sy, az = A.z - sz, la = Math.hypot(ax, ay, az) || 1, px = A.px, py = A.py, pz = A.pz, g = A.grip;
    this.arm(P, m, i, f, l, z, ef, el, ez, grip);
    if (w >= 1) return;
    const bx = A.x - sx, by = A.y - sy, bz = A.z - sz, lb = Math.hypot(bx, by, bz) || 1, u = (1 - w) / la, v = w / lb, q = 0.55 * Math.sin(Math.PI * w) * Math.max(0, 1 - (ax * bx + ay * by + az * bz) / (la * lb)) * 0.5, dx = ax * u + bx * v + c * q, dy = ay * u + by * v + s * q, dz = az * u + bz * v, r = lerp(la, lb, w) / (Math.hypot(dx, dy, dz) || 1);
    A.x = sx + dx * r; A.y = sy + dy * r; A.z = sz + dz * r; A.px = lerp(px, A.px, w); A.py = lerp(py, A.py, w); A.pz = lerp(pz, A.pz, w); A.grip = lerp(g, grip, w);
  }
  /** An arm given as the chest carries it, as the place its fist comes to. */
  place(P: BodyPose, m: Walker, i: 0 | 1): void {
    const A = P.arms[i], q = this.scratch.wq, o = B.SPINE2 * 4, S = i === 0 ? this.joint.shL : this.joint.shR, side = i ? 1 : -1, reach = (UARM + FARM + PALM) * A.len, n = Math.hypot(A.x, A.y, A.z) || 1;
    // (the shoulder comes up and forward with the arm, as the solver has it)
    const x = -A.y / n, y = A.z / n, z = -A.x / n, up = smooth(-0.35, 1, y) * 0.42, fwd = clamp(-z * A.len, -0.6, 1) * 0.28, a = 0.18372, h = -0.02341;
    const sx = side * (a * Math.cos(up) * Math.cos(fwd) - a) - side * h * Math.sin(up), sy = a * Math.sin(up) + h * Math.cos(up) - h, sz = -a * Math.cos(up) * Math.sin(fwd);
    rotate(q, o, x * reach + sx, y * reach + sy, z * reach + sz, _v); rotate(q, o, -A.py, A.pz, -A.px, _e);
    this.arm(P, m, i, S[0] - _v[2], S[1] - _v[0], S[2] + _v[1], -_e[2], -_e[0], _e[1], A.grip);
  }
  /** Arm `i` goes `w` of the way to where a recording has it, seen from the chest. */
  carried(P: BodyPose, m: Walker, i: 0 | 1, w: number, H: Limb, grip = 0.3): void {
    const A = P.arms[i];
    if (w <= 0) return;
    if (A.mode === 3) this.place(P, m, i);
    const x0 = A.x, y0 = A.y, z0 = A.z, px = A.px, py = A.py, pz = A.pz, g = A.grip;
    carryArm(A, H.x, H.y, H.z, clamp(Math.hypot(H.x, H.y, H.z), 0.2, 0.998), H.kx, H.ky, H.kz, grip);
    if (w >= 1) return;
    this.place(P, m, i);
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
