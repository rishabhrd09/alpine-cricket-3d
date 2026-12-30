// The bowler: walk to the mark, run-up, gather and bound, delivery stride, release, follow-through.
//
// The run and the strides that take it out of him afterwards are recordings of real runners (recorded.ts), played at the
// speed he has at that moment and tied to a schedule of footfalls worked back from the crease: a foot stays exactly where
// it came down until it leaves the ground, so feet never slide and the back foot, the front foot and the release all
// happen exactly when the plan in cricket-bowling.ts says. What nobody has recorded, the bound and the delivery stride,
// is built from joint angles: thigh and knee of a leg in the air, upper arm and elbow of an arm, hips and shoulders each
// on their own, and the height of the hips from how far the leg he stands on is bent. Hips, trunk, shoulder and arm fire
// one after the other; the arm is timed to put the hand at the planned release point. What one bowler does differently
// from the next is all in bowling-style.ts.
//
// Everything here is written for a right-armer in his own frame: `a` metres along the run from the bowler's stumps
// towards the striker, `l` to his right, z up; turns are positive to his left. A left-armer is the mirror image.
import { DEG, TAU, clamp, clamp01, lerp, smooth, wrapAngle } from '../core/math.ts';
import type { Quat, Vec3 } from '../core/math.ts';
import { PITCH } from '../physics/cricket-ball.ts';
import { planRunUp } from '../physics/cricket-bowling.ts';
import type { BowlerProfile, RunUp, Side } from '../physics/cricket-bowling.ts';
import { again, approachOf, styleOf } from './bowling-style.ts';
import type { ActionStyle } from './bowling-style.ts';
import { ease1 } from './motion-body.ts';
import { cadenceOf, contactOf, gaitAt, makeMoment } from './recorded.ts';
import type { Limb } from './recorded.ts';
import { ARM, B, SHIN, THIGH, UARM, aimArm, aimKnee, jointAt, makeBodyPose, makeRig, orientHand, rollOver, setFoot, shortfall, solveRig } from './skeleton.ts';
import type { ArmPose, BodyPose, Rig } from './skeleton.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Curves

/** time, value, slope, time, value, slope, ... */
type Curve = Float64Array;
/** time, value and, where it matters, slope; the other slopes are chosen so that the curve never overshoots its keys */
type Key = readonly [number, number, number?];
function curveOf(keys: readonly Key[]): Curve {
  const n = keys.length, c = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const k = keys[i], p = keys[Math.max(0, i - 1)], q = keys[Math.min(n - 1, i + 1)];
    let m = k[2] ?? 0;
    if (k[2] === undefined && i > 0 && i < n - 1) {
      const d0 = (k[1] - p[1]) / (k[0] - p[0]), d1 = (q[1] - k[1]) / (q[0] - k[0]);
      m = d0 * d1 <= 0 ? 0 : Math.sign(d0) * Math.min(Math.abs(q[1] - p[1]) / (q[0] - p[0]), 3 * Math.abs(d0), 3 * Math.abs(d1));
    }
    c[i * 3] = k[0]; c[i * 3 + 1] = k[1]; c[i * 3 + 2] = m;
  }
  return c;
}
/** rate of the curve last read */ let slope = 0;
function at(c: Curve, t: number): number {
  const n = c.length;
  slope = 0;
  if (t <= c[0]) return c[1];
  if (t >= c[n - 3]) return c[n - 2];
  let lo = 0, hi = n / 3 - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m * 3] <= t) lo = m; else hi = m; }
  const i = lo * 3, h = c[i + 3] - c[i], u = (t - c[i]) / h, u2 = u * u, u3 = u2 * u, y0 = c[i + 1], y1 = c[i + 4], m0 = c[i + 2], m1 = c[i + 5];
  slope = ((6 * u2 - 6 * u) * (y0 - y1)) / h + (3 * u2 - 4 * u + 1) * m0 + (3 * u2 - 2 * u) * m1;
  return (2 * u3 - 3 * u2 + 1) * y0 + (u3 - 2 * u2 + u) * h * m0 + (3 * u2 - 2 * u3) * y1 + (u3 - u2) * h * m1;
}

// ---------------------------------------------------------------------------------------------------------------------
// The plan

/** A leg on its way through the air, as angles in degrees: thigh forward from hanging, knee, the way the leg is facing (+ to his left), out to his right, heel up. */
interface Swing { thigh: Curve; knee: Curve; face: Curve; out: Curve; heel: Curve; /** how fast the foot still is as it comes down: forward, down */ fwd: number; down: number; /** and where its knee points then */ kf: number; kl: number; kz: number }
interface Fall {
  left: boolean; a: number; l: number; on: number; off: number; v: number; kind: 'run' | 'jump' | 'back' | 'front' | 'follow' | 'stand';
  /** way the foot points, + to his left, and how far it turns on its ball before it leaves the ground */ h: number; turn: number;
  /** how it gets here, when it is not the ordinary stride of the recordings */ swing?: Swing;
  /** heel up while it is on the ground, and which way the knee points, when they are not those of a runner */ heel?: Curve; face?: Curve;
  /** how far the toe is pulled along the grass once his weight is off it, until it comes away */ drag?: Curve;
  /** what lies between the recorded path and the ground it left and comes down on: along, across, up, heading, pitch, twice */ gap?: Float64Array;
}
export interface BowlingAction {
  run: RunUp;
  profile: BowlerProfile;
  side: Side;
  /** size of the figure */ scale: number;
  /** foot over the line, metres */ over: number;
  falls: Fall[];
  readonly style: ActionStyle;
  /** ground position where the run starts and ends, pitch frame */ start: Vec3; end: Vec3;
  /** what it takes for the hand to meet the release point: hips ahead of the front foot, the whole line moved across, lean of the trunk and slot of the arm (deg) as he lets go, hips lower */ ahead: number; aside: number; lean: number; slot: number; low: number; /** and how far past the vertical the arm is, deg */ past: number;
  curves: Curves;
  /** how far the hips come down for the length of the stride, sampled over the action */ give: Float32Array;
}
interface Curves {
  /** body: along, across, up, heading */ a: Curve; l: Curve; z: Curve; yaw: Curve;
  /** the run: speed, the speed he moves as if he had, cycles a second, phase of the cycle, how far his weight is ahead of his feet */ v: Curve; like: Curve; beat: Curve; phase: Curve; lead: Curve;
  /** hips, then shoulders, degrees: tipped forward, tipped to the right, turned to the left */ hf: Curve; hs: Curve; ht: Curve; cf: Curve; cs: Curve; ct: Curve;
  /** the bowling arm until it is on its way, and the other one: angle of the upper arm (0 up, 90 ahead, 180 down, 270 behind), how far out to his right, bend of the elbow, and where that folds the forearm (0 ahead and up, 90 inwards) */ ball: ArmCurves; other: ArmCurves;
}
interface ArmCurves { up: Curve; out: Curve; bend: Curve; fold: Curve; /** the hand at the end of it: turned palm down (+) or up (-), bent towards the palm (+) or laid back (-), and how far it is closed */ turn: Curve; flex: Curve; grip: Curve }

/** metres from the bowler's stumps, towards the striker, to the pitch frame */
const toX = (a: number): number => PITCH.length - a;
/** gravity decides how high a leap of a given length in time goes */ const G = 9.81;
/** Height of a bowler for whom this is the natural release point. */
const heightFor = (b: BowlerProfile): number => (b.releaseZ - (b.style === 'pace' ? 1.03 : 0.92)) / 0.62;

/** How far below and above the height in the book a bowler may let go, metres, so that he can do it his own way. */
const LOWER = 0.11, HIGHER = 0.14;

/** `ball` tells one delivery of his from the next; 0 is the one he has in mind. */
export function planAction(profile: BowlerProfile, side: Side, wide = 0, over = 0, scale = heightFor(profile) / 1.79, ball = 0): BowlingAction {
  const own = styleOf(profile), style = ball ? again(own, ball) : own, pace = profile.style === 'pace', way = approachOf(style), run = planRunUp(profile, side, wide, way), book = run.release[2];
  const act: BowlingAction = {
    run, profile, side, style, scale: clamp(scale, 0.9, 1.18), over, falls: [], start: [0, 0, 0], end: [0, 0, 0],
    ahead: pace ? -0.32 : -0.2, aside: 0, lean: style.over, slot: style.slot, low: 0, past: 13 + (style.reach - (pace ? -0.14 : 0)) * 95, curves: {} as Curves, give: new Float32Array(0),
  };
  const m = profile.arm === 'left' ? -1 : 1, P = makeBodyPose(), r = makeRig(act.scale), h: Vec3 = [0, 0, 0];
  // Bring the solved hand to the planned release point. Along and across, the body simply moves. Height comes from what a
  // real bowler has to give: a taller point needs a straighter back and a higher arm, a lower one more of both, and knee.
  let up = approach(act);
  for (let i = 0; i < 16; i++) {
    // where he passes the umpire depends on how far across he has to be
    if (i === 3) up = approach(act);
    shape(act, up);
    giveWay(act, P, run.tBackFoot - 0.05, run.tRelease + 0.1);
    bowlingPose(P, act, run.tRelease, 0);
    solveRig(P, r);
    ballInHand(r, profile.arm, h);
    // bowling exactly as he likes to, this is how high his hand is
    if (i < 3) run.release[2] = clamp(h[2], book - LOWER, book + HIGHER);
    const short = run.release[2] - h[2];
    if (i > 4 && Math.hypot(run.release[0] - h[0], run.release[1] - h[1], short) < 0.0004) break;
    act.ahead -= run.release[0] - h[0]; act.aside += (run.release[1] - h[1]) * m;
    if (act.low !== 0) act.low = act.low > 0 ? Math.max(0, act.low - short) : clamp(act.low - short, -0.08, 0);
    else {
      const lean = act.lean, slot = act.slot;
      act.lean = clamp(lean - short * 130, pace ? 16 : 5, style.over + 14);
      if (act.lean === lean || short < 0) act.slot = clamp(slot - short * 120, Math.min(0, style.slot), style.slot + 8);
      if (act.lean === lean && act.slot === slot) { if (act.past > 7 && short > 0) act.past = Math.max(7, act.past - short * 200); else act.low = clamp(-short, -0.08, 0.12); }
    }
  }
  shape(act, up);
  giveWay(act, P, 0, run.tEnd);
  const place = (t: number): Vec3 => [toX(at(act.curves.a, t)), m * (at(act.curves.l, t) + act.aside), 0];
  act.start = place(0); act.end = place(run.tEnd);
  return act;
}

/** The run-up before anything is known about the hand: how far he has come and how fast he is at any moment, and when each foot comes down and leaves. */
interface Approaching { times: { left: boolean; on: number; off: number }[]; along: (t: number) => number; speed: (t: number) => number; /** where the back foot comes down */ back: number }
/** Length of the last contact before the bound. */
const pushes = (v: number): number => lerp(0.23, 0.15, smooth(2.5, 5.5, v));
/** The speed he moves as if he had: whoever is getting faster already runs like it. */
const likeOf = (v: number, faster: number): number => v + clamp(faster, 0, 4) * 0.15;
/** Cycles a second at a speed: longer legs and longer strides take fewer, and a bowler, who has room and time, strides out more than other runners. */
const beatOf = (w: ActionStyle, k: number, like: number): number => (cadenceOf(like / k) * lerp(1, 0.94 - 0.5 * (w.step - 1), smooth(2.5, 5, like))) / Math.sqrt(k);
/** Metres he can go over a foot before it has to leave the ground: a leg reaches only so far back. */
const over = (v: number): number => lerp(1, 0.9, smooth(2, 4, v));
function approach(act: BowlingAction): Approaching {
  const { run, style: w, scale: k } = act, tJ = run.tLeap, share = (t: number): number => ease1(w.build, clamp01(t / tJ)), n = 400, sum = new Float64Array(n + 1);
  for (let i = 1; i <= n; i++) sum[i] = sum[i - 1] + (share((i / n) * tJ) + share(((i - 1) / n) * tJ)) * 0.5 * (tJ / n);
  const speed = (t: number): number => run.speed * share(t), gone = (t: number): number => { const u = clamp01(t / tJ) * n, i = Math.min(n - 1, Math.floor(u)); return run.speed * lerp(sum[i], sum[i + 1], u - i); };
  // the front foot lands with some of it behind the popping crease, the back foot a delivery stride behind that, and he
  // takes off as far from there as the leap carries him
  const back = PITCH.popping - (act.profile.style === 'pace' ? 0.04 : 0.15) - w.stride * k, hipJ = back - backOf(w) * k - run.speed * 0.9 * (run.tBackFoot - tJ), along = (t: number): number => hipJ - (gone(tJ) - gone(t));
  // backwards from the take-off: when each foot comes down
  const on = [tJ - pushes(run.speed)], pace = (t: number): number => likeOf(speed(t), (speed(t + 0.1) - speed(t - 0.1)) / 0.2);
  for (let t = on[0]; ;) {
    const early = 1 - 0.38 * w.patter * (1 - smooth(0.1, 0.42, t / tJ)), first = 0.5 / beatOf(w, k, pace(t)), d = (0.5 / beatOf(w, k, pace(t - first / 2))) * early;
    if (t - d < 0.47 - d * 0.45) break;
    t -= d; on.push(t);
  }
  // squeezed or stretched a little so that the first foot has the time it takes to set off
  const spare = (on[on.length - 1] - 0.47) / Math.max(1, on.length - 1), times: Approaching['times'] = [];
  for (let i = 0; i < on.length; i++) on[i] -= spare * i;
  // and no leg comes through faster than a leg can, when walking turns into running
  on.forEach((t, i) => times.push({ left: i % 2 === 0, on: t, off: i ? Math.min(t + (on[i - 1] - t) * 2 * contactOf(pace(t + 0.05) / k), t + (over(speed(t)) * k) / Math.max(1, speed(t + 0.1)), (i > 1 ? on[i - 2] : run.tBackFoot) - 0.33) : tJ }));
  // standing at the mark: one foot carries him while the other takes the first step
  const one = times[times.length - 1], two = times[times.length - 2];
  times.push({ left: two.left, on: -1e9, off: clamp(two.on - 0.4, one.on - 0.06, one.on + 0.14) }, { left: one.left, on: -1e9, off: Math.max(0.06, one.on - 0.4) });
  return { times: times.reverse(), along, speed, back };
}
/** How far the hips are behind the back foot as it lands. */
const backOf = (w: ActionStyle): number => 0.08 + 0.13 * smooth(0.9, 1.5, w.stride);
/** Where the umpire stands, from the bowler's stumps, and how near him anybody passes. */
const UMPIRE = [-1.75, 0.14] as const, CLEAR = 0.7;
/**
 * The line he runs in on, `aJ` being where he takes off: from a little wide, on the side of the stumps he bowls from and
 * round the umpire, whom he passes in the air and so on a straight line.
 */
function lineOf(act: BowlingAction, aJ: number): (a: number) => number {
  // the further he turns side-on the further out his back knee points: over the stumps, if he does not leave it room
  const room = 0.38 + 0.12 * smooth(50, 76, act.style.hips), m = act.profile.arm === 'left' ? -1 : 1, hand = act.run.release[1] * m, out = hand < 0 ? -1 : 1, y = out * Math.max(room - out * act.aside, Math.abs(hand)), L = Math.max(6, act.run.length), wide = act.style.wide;
  const past = 0.3 - UMPIRE[0], round = Math.max(0.03, CLEAR - out * (y + act.aside - UMPIRE[1] * m)), sJ = Math.max(past, 0.3 - aJ), top = (round * sJ) / past;
  const bow = curveOf([[0, 0, round / past], [sJ, top, round / past], [sJ + 2.2, top * 1.12], [sJ + 7, top * 0.3]]);
  return (a) => { const s = 0.3 - a, u = clamp01(s / L); return y + out * (at(bow, s) + wide * u * u * (3 - 2 * u)); };
}

/** seconds the hips take to catch up with the trunk after the release */ const CATCH = 0.34;
/** Hips past the foot of a runner as he pushes off, for a person of ordinary size. */
const PAST = 0.59;

/** Everything that depends on where the hand is wanted. */
function shape(act: BowlingAction, up: Approaching): void {
  const { run: r, style: w, scale: k } = act, tJ = r.tLeap, tB = r.tBackFoot, tF = r.tFrontFoot, tR = r.tRelease, T = tB - tJ, D = tF - tB, Q = tR - tF, v = r.speed, aJ = up.along(tJ), line = lineOf(act, aJ);
  const out = line(-99) < line(0) ? -1 : 1, aB = up.back, aF = aB + w.stride * k, lB = line(aB), lF = act.run.release[1] * (act.profile.arm === 'left' ? -1 : 1) + w.closed * k, tL = tR + w.land, tZ = tR + w.ease;
  // ---- the body along the ground. The braced front leg stops the hips and the trunk goes on over it; then they catch up again
  const vP = v * w.keep, dip = v * w.brace, vR = vP - dip, hipB = aB - backOf(w) * k, hipF = aF - 0.5 * w.stride * k, hipR = aF + act.ahead, a: Key[] = [];
  const gone = (s: number): number => { const u = clamp01(s / w.ease); const x = clamp01(s / CATCH); return vP * w.ease * (u - u * u * u + 0.5 * u ** 4) - dip * CATCH * (x - x * x * x + 0.5 * x ** 4); }, left = (s: number): number => vP * (1 - smooth(0, w.ease, s)) - dip * (1 - smooth(0, CATCH, s));
  for (let t = 0; t < tJ - 0.04; t += 0.1) a.push([t, up.along(t), up.speed(t)]);
  a.push([tJ, up.along(tJ), v * 0.94], [tB, hipB, v * 0.87], [tF, hipF, clamp(((hipR - hipF) / Q) * 1.15, vR, v)], [tR, hipR, vR]);
  for (let s = 0.1; s < w.ease + 0.09; s += 0.1) a.push([tR + Math.min(s, w.ease), hipR + gone(s), left(s)]);
  const A = curveOf(a), along = (t: number): number => at(A, t);
  // ---- the body across, and the way it faces. Afterwards he runs off the pitch, away from the middle of it
  const xZ = along(1e9), drift = (x: number): number => lF + out * 1.15 * w.veer * smooth(aF - 0.2, aF + 4.6, x), lZ = drift(xZ);
  const across: Key[] = [], yaw: Key[] = [], bearing = (f: (x: number) => number, x: number): number => (f(x + 0.05) - f(x - 0.05)) / 0.1, inward = (lB - line(aJ)) / (hipB - aJ);
  for (let t = 0; t < tJ - 0.05; t += 0.1) { const x = up.along(t), s = bearing(line, x); across.push([t, line(x), s * up.speed(t)]); yaw.push([t, -Math.atan(s)]); }
  across.push([tJ, line(aJ), (lB - line(aJ)) / T], [tB, lB, (lB - line(aJ)) / T], [tF, lerp(lB, lF, 0.6) - 0.03 * k], [tR, lF - 0.02 * k]); yaw.push([tJ, -Math.atan(inward)], [tB, -0.6 * Math.atan(inward)], [tF, 0], [tR + 0.2, 0]);
  for (let s = 0.3; s < w.ease; s += 0.1) { const x = along(tR + s), q = bearing(drift, x); across.push([tR + s, drift(x), q * left(s)]); yaw.push([tR + s, -Math.atan(q)]); }
  across.push([tZ, lZ, 0]); yaw.push([tZ + 0.3, 0]);

  // ---- when the feet come down from the gather on
  const falls: Fall[] = [], C = act.curves, fall = (left: boolean, on: number, off: number, kind: Fall['kind']): Fall => { const f: Fall = { left, a: 0, l: 0, on, off, v: 0, kind, h: 0, turn: 0 }; falls.push(f); return f; };
  for (const q of up.times) fall(q.left, q.on, q.off, q.on < 0 ? 'stand' : q.off >= tJ ? 'jump' : 'run');
  const jump = falls[falls.length - 1], prior = falls[falls.length - 2];
  // the front foot holds until the hips are as far past it as a leg on its toes can follow
  let leave = tR + 0.08;
  while (leave < tR + w.land * 0.92 && along(leave) < aF + 0.54 * k) leave += 0.01;
  // and his weight is off the back foot when he is as far in front of it as he can be without going down for it. Its toe is
  // pulled along behind him until the ball has gone
  let quit = tF - 0.03;
  while (quit > tB + 0.4 * D && along(quit) > aB + 0.68 * k) quit -= 0.004;
  const back = fall(false, tB, quit, 'back'), front = fall(true, tF, leave, 'front');
  // afterwards the back leg swings through and he runs himself to a stop
  const speed = (t: number): number => (t < tR ? up.speed(t) : left(t - tR));
  let on = tL, isLeft = false;
  for (let i = 0; i < 9; i++) {
    const beat = beatOf(w, k, Math.max(1.3, left(on + 0.15 - tR)));
    if (i > 0 && left(on + 0.1 - tR) < 0.7) break;
    fall(isLeft, on, on + contactOf(left(on + 0.05 - tR) / k) / beat, 'follow');
    on += 0.5 / beat; isLeft = !isLeft;
  }
  // the last two steps bring the feet together under him
  const u = falls[falls.length - 1];
  on = Math.max(on, u.on + 0.32); u.off = Math.max(u.off, on + 0.06);
  const lastButOne = fall(isLeft, on, 1e9, 'stand'), last = fall(!isLeft, u.off + 0.34, 1e9, 'stand');

  // ---- the recordings: speed, rhythm and phase of the cycle
  const ts: number[] = []; for (let t = 0; t < tZ; t += t < tJ || t > tR ? 0.1 : 0.05) ts.push(t); ts.push(tZ);
  const faster = (t: number): number => (speed(t + 0.1) - speed(Math.max(0, t - 0.1))) / (t < 0.1 ? 0.1 + t : 0.2), like = (t: number): number => (t < tR ? likeOf(speed(t), faster(t)) : Math.max(speed(t), 0.9));
  const phase: Key[] = [], one = falls.findIndex((f) => f.on > 0), first = falls[one], down = contactOf(like(first.on) / k), n0 = first.left ? 0 : 0.5;
  phase.push([0, n0 - (1 - down)], [falls.find((f) => f.left === first.left)?.off ?? 0.06, n0 - (1 - down)]);
  falls.slice(one).forEach((f, i) => { phase.push([f.on, n0 + i * 0.5]); if (f === jump) phase.push([tJ, n0 + i * 0.5 + contactOf(v / k)]); });
  C.a = A; C.l = curveOf(across); C.yaw = curveOf(yaw); C.phase = curveOf(phase);
  C.v = curveOf(ts.map((t): Key => [t, speed(t)])); C.like = curveOf(ts.map((t): Key => [t, like(t)])); C.beat = curveOf(ts.map((t): Key => [t, beatOf(w, k, Math.max(like(t), t > tR ? 1.3 : 0))]));
  // who gets faster has his weight ahead of his feet, who slows down has it behind
  C.lead = curveOf(ts.map((t): Key => [t, clamp(faster(t) * 0.075, -0.13, 0.15) * k * (t < tR ? 1 - smooth(tJ - 0.5, tJ - 0.2, t) : smooth(tL - 0.2, tL + 0.1, t))]));

  // ---- the trunk
  // the hips are already on their way round as the front foot lands, the shoulders catch up with them and are past square when he lets go, and only then is it the arm's turn
  const { hips, shoulders, round, pivot, tilt, away } = w, past = lerp(14, 24, smooth(1.5, 2.3, w.whip)) + 14 * (1 - smooth(50, 90, shoulders)), open = (12 + pivot * 0.12) * lerp(0.4, 1, smooth(36, 56, hips)), fold = clamp(w.fold, act.lean + 12, 98), q = w.land;
  // over the braced leg he folds right down, stays there until the back leg has come through and gets up over the next strides
  const up1 = getsUp(w, tR);
  C.cf = curveOf([[0, 3], [tJ - 0.45, 6], [tJ - 0.15, 0], [tJ, -away * 0.45], [tJ + 0.55 * T, -away * 0.9], [tB, -away], [tB + 0.55 * D, -away * 0.7], [tF, lerp(-away * 0.1, act.lean, 0.18)], [tR, act.lean, (fold - act.lean) * 8], [tR + 0.1, fold * 0.9], [tR + 0.18, fold], [up1(tR + 0.28), fold * 0.97], [up1(tL - 0.05), fold * 0.89], [up1(tL + 0.1), fold * 0.73], [up1(tL + 0.3), fold * 0.47], [up1(tL + 0.5), fold * 0.25], [up1(tL + 0.8), 8], [tZ, 5], [tZ + 0.5, 2]]);
  C.cs = curveOf([[tJ - 0.1, 0], [tB, -3], [tB + 0.6 * D, -tilt * 0.16], [tF, -tilt * 0.55], [tR, -tilt], [tR + 0.15, -tilt * 0.7 - w.lurch * 0.7], [Math.max(tR + 0.24, up1(tL - 0.08)), -tilt * 0.36 - w.lurch], [up1(tL + 0.16), -tilt * 0.12 - w.lurch * 0.72], [up1(tL + 0.5), -w.lurch * 0.2], [up1(tL + 0.8), 0]]);
  const tS = tR + armsFor(w);
  C.ct = curveOf([[tJ - 0.3, 0], [tJ, -shoulders * 0.36], [tJ + 0.5 * T, -shoulders * 0.8], [tB, -shoulders], [tB + 0.5 * D, -shoulders * 1.02], [tF, -shoulders * 0.66], [tR, past, Math.min((round - past) * 7, ((past + shoulders * 0.66) / Q) * 0.9)], [tR + 0.08, lerp(past, round, 0.43)], [tR + 0.15, lerp(past, round, 0.8)], [tR + 0.23, round * 1.05], [tR + 0.33, round * 0.95], [tS, round * 0.68], [tS + 0.25, round * 0.28], [tS + 0.6, 4], [tZ, 0]]);
  C.hf = curveOf([[0, 1], [tJ - 0.2, 4], [tJ, 1], [tB, -away * 0.4], [tF, 2], [tR, act.lean * 0.5], [tR + 0.17, fold * 0.6, 0], [Math.max(tR + 0.23, up1(tL - 0.08)), fold * 0.62], [up1(tL + 0.15), fold * 0.42], [up1(tL + 0.45), fold * 0.16], [up1(tL + 0.8), 4], [tZ, 1]]);
  C.hs = curveOf([[tJ - 0.1, 0], [tJ + 0.4 * T, 4], [tB, 3], [tB + 0.4 * D, -4], [tF, -tilt * 0.2], [tR, -tilt * 0.4], [tR + 0.15, -tilt * 0.28], [tL + 0.2, 0]]);
  C.ht = curveOf([[tJ - 0.24, 0], [tJ, -hips * 0.22], [tJ + 0.5 * T, -hips * 0.7], [tB, -hips], [tB + 0.42 * D, -hips * 0.88], [tF, -hips * 0.2], [tR, open, ((open + hips * 0.2) / Q) * 0.8], [tR + 0.08, 24 + pivot * 0.22], [tR + 0.17, 38 + pivot * 0.38], [tL - 0.05, 36 + pivot * 0.4], [tL + 0.25, 14], [tL + 0.6, 0]]);

  // ---- where the feet stand
  for (const f of falls) if (f.on > 0 && f !== back && f !== front && f !== last && f !== lastButOne) { recorded(act, f.on, f.left, _s1); f.a = _s1.a; f.l = _s1.l; f.h = _s1.h; f.v = at(C.v, f.on); }
  // a leg reaches only so far back: a runner is off again when his hips are that far past his foot
  for (const f of falls) if ((f.kind === 'run' || f.kind === 'follow') && f.v > 1.2) while (f.off > f.on + 0.1 && along(f.off) - f.a > PAST * k) f.off -= 0.004;
  for (const f of falls) if (f.on < 0) { f.a = along(0) + (f.left === first.left ? -0.1 : 0.08) * k; f.l = line(along(0)) + (f.left ? -0.1 : 0.1) * k; f.h = f.left ? 0.12 : -0.12; }
  for (const f of [lastButOne, last]) { f.a = xZ + (f === last ? -0.05 : 0.03); f.l = lZ + (f.left ? -0.13 : 0.13) * k; f.h = f.left ? 0.2 : -0.2; }
  back.a = aB; back.l = lB; back.h = -(hips + 8) * DEG; back.turn = -back.h * 0.6; back.v = v;
  front.a = aF; front.l = lF; front.h = -(8 + 14 * smooth(55, 80, hips)) * DEG; front.turn = pivot * DEG; front.v = vR;
  recorded(act, jump.on, true, _s1);
  jump.heel = curveOf([[jump.on, _s1.p], [jump.on + 0.035, 0], [lerp(jump.on, tJ, 0.45), 0.06], [tJ, 1.05]]);
  // he comes to rest over his last step, and so does not push off from it
  recorded(act, u.on, u.left, _s1);
  u.heel = curveOf([[u.on, _s1.p], [u.on + 0.12, 0], [u.off - 0.2, 0.02], [u.off, 0.5]]);
  jump.face = curveOf([[jump.on, 0], [tJ, -hips * 0.1]]);
  back.heel = curveOf([[tB, 0.3], [tB + 0.05, 0], [tB + 0.38 * D, 0.04], [quit, 0.95], [tR + 0.03, 1.2]]);
  back.face = curveOf([[tB, -hips * 0.85], [tB + 0.35 * D, -hips * 0.7], [quit, -hips * 0.3], [tR + 0.03, 0]]);
  front.heel = curveOf([[tF, HEEL_FIRST], [tF + 0.055, 0], [Math.max(tR + 0.05, leave - 0.13), 0.02], [leave, 1.05]]);
  front.face = curveOf([[tF, -8], [tR, 4], [leave, 10 + pivot * 0.5]]);

  // ---- up and down: how high the hips are follows from how far the leg he stands on is bent
  const z: Key[] = [], put = (t: number, f: Fall, knee: number, m?: number): void => { z.push([t, level(act, t, f, knee), m]); }, brace = 176 - w.give * 420;
  const zJ = level(act, tJ, jump, 168), zB = level(act, tB, back, 152), rise = (zB - zJ) / T + (G * T) / 2;
  z.push([0, 0.955 * k], [tJ - 0.4, 0.93 * k]); put(jump.on + 0.04, jump, 148); put(tJ - 0.045, jump, 154);
  z.push([tJ, zJ, rise], [tJ + T / 2, zJ + (rise * T) / 2 - (G * T * T) / 8, rise - (G * T) / 2], [tB, zB, rise - G * T]);
  put(tB + 0.42 * D, back, 136 - 40 * w.give); put(tF, front, 168); put(lerp(tF, tR, 0.45), front, 167 - 260 * w.give);
  z.push([tR, level(act, tR, front, brace) - act.low]);
  put(tR + 0.08, front, brace - 1); put(lerp(tR, leave, 0.62), front, 166);
  const step = falls[falls.indexOf(front) + 1];
  const flight = tL - leave;
  if (w.spring > 0 && flight > 0.06) z.push([lerp(leave, tL, 0.45), lerp(level(act, leave, front, 168), level(act, tL, step, 142), 0.45) + (w.spring * G * flight * flight) / 8]);
  put(tL, step, 142); z.push([tL + 0.3, 0.9 * k], [tL + 0.65, 0.93 * k], [tZ, 0.95 * k], [tZ + 0.4, 0.955 * k]);
  C.z = curveOf(z);

  // ---- legs in the air. The ends follow from where the foot was and is going to be
  const legs = (f: Fall, from: Fall, fwd: number, downward: number, keys: readonly (readonly [t: number, thigh: number, knee: number, face: number, out: number, heel: number])[]): void => {
    const t0 = leaves(from), t1 = f.on, [th0, kn0] = legTo(act, t0, from), h0 = _s2.p, [th1, kn1] = legTo(act, t1, f), { p: h1, kf, kl, kz } = _s2, f0 = from.face ? at(from.face, t0) : 0, f1 = f.face ? at(f.face, t1) : 0, c = (i: number, a: number, b: number): Curve => curveOf([[t0, a], ...keys.map((q): Key => [q[0], q[i]]), [t1, b]]);
    f.swing = { thigh: c(1, th0, th1), knee: c(2, kn0, kn1), face: c(3, f0, f1), out: c(4, 0, 0), heel: c(5, h0 / DEG, h1 / DEG), fwd, down: downward, kf, kl, kz };
  };
  const high = 50 + 100 * w.knee, lift = 62 + 90 * w.knee;
  legs(back, prior, 1.6, 1.6, [[lerp(prior.off, tJ, 0.4), -10, 86, 0, 0, 80], [lerp(prior.off, tJ, 0.75), 34, 108, 0, 1, 60], [tJ + 0.02, high, 100, -hips * 0.1, 3, 22], [tJ + 0.32 * T, high + 1, 82, -hips * 0.35, 5, 14], [tJ + 0.7 * T, high * 0.55, 50, -hips * 0.7, 4, 16]]);
  // the front knee comes up to its highest as he lands; then the leg is thrown out ahead of him, straight, toes up
  legs(front, jump, 1.4, 1.2, [[tJ + 0.16 * T, -23 - 4 * w.trail, 46 + 26 * w.trail, -hips * 0.12, -2, 64], [tJ + 0.36 * T, -12 - 12 * w.trail, 84 + 22 * w.trail, -hips * 0.22, -3, 54 + 14 * w.trail], [tJ + 0.62 * T, 14, 112, -hips * 0.32, -3, 36], [tB - 0.02, lift * 0.72, 112, -hips * 0.42, -3, 14], [tB + 0.22 * D, lift, 98, -hips * 0.42, -2, 0], [tB + 0.45 * D, lift * 0.96, 62, -hips * 0.34, -1, -10], [tB + 0.66 * D, lift * 0.82, 26, -hips * 0.2, 0, -16], [tB + 0.86 * D, lerp(lift * 0.6, 50, 0.5), 12, -12, 0, -20]]);
  // the back toe is pulled along by at least as much as the leg is too short to reach it, and still a little bent
  const toe = rollOver(1.2), joint = hipAt(act, tR + 0.03, true, at(C.z, tR + 0.03)), r1 = (THIGH + SHIN) * 0.885 * k, near = joint[0] - Math.sqrt(Math.max(0.04, r1 * r1 - (joint[2] - toe.up * k - 0.013) ** 2 - (joint[1] - lB) ** 2)) - toe.ahead * k;
  back.drag = curveOf([[quit, 0, 0], [tR + 0.03, Math.max(w.drag * k, near - aB), vR]]);
  // the back leg goes up behind him as the trunk goes down in front, folds and only then swings through
  const kick = w.kick * 2, q1 = tR + 0.03, qs = tL - q1, V = w.swirl;
  legs(step, back, 1.2, 1.3, [[q1 + 0.16 * qs, -(18 + 12 * kick), 30, 2, 4, 74], [q1 + 0.34 * qs, lerp(-(18 + 32 * kick), -6, V), lerp(42 + 24 * kick, 58, V), 8, 7 + 19 * V, 80], [q1 + 0.5 * qs, lerp(-(10 + 28 * kick), 26, V), lerp(62 + 38 * kick, 84, V), 13, 8 + 22 * V, 76 - 24 * V], [q1 + 0.66 * qs, lerp(8 - 16 * kick, 58, V), lerp(74 + 34 * kick, 98, V), 14, 7 + 15 * V, 58 - 24 * V], [q1 + 0.8 * qs, lerp(26 - 8 * kick, 66, V), lerp(70 + 22 * kick, 94, V), 11, 5 + 6 * V, 36 - 14 * V], [q1 + 0.92 * qs, lerp(31 - 2 * kick, 46, V), lerp(52 + 6 * kick, 62, V), 7, 3, 14]]);

  // from a walk into a run, or back, there is no recording: the step between them swings through like this
  for (let i = 0; i < falls.length; i++) {
    const f = falls[i], from = lastOf(falls, i);
    if (!from || f.swing) continue;
    const v0 = at(C.v, from.off), v1 = f.v, n = f.on - from.off, u = smooth(1.2, 3.2, Math.max(v0, v1));
    // the last two only bring the feet together
    if (f === last || f === lastButOne) legs(f, from, 0.1, 0.4, [[from.off + 0.3 * n, 0, 34, 0, 0, 40], [from.off + 0.6 * n, 12, 36, 0, 0, 16], [from.off + 0.85 * n, 12, 24, 0, 0, 2]]);
    else if (Math.min(v0, v1) < 2.65 && Math.max(v0, v1) > 2.05) legs(f, from, 0.6, 0.8, [[from.off + 0.28 * n, lerp(-10, -6, u), lerp(46, 74, u), 0, 0, lerp(50, 62, u)], [from.off + 0.55 * n, lerp(20, 26, u), lerp(58, 84, u), 0, 0, 30], [from.off + 0.8 * n, lerp(30, 36, u), lerp(34, 52, u), 0, 0, 2]]);
  }

  // ---- hands
  const c = w.load, b = Math.max(0, c - 1) * 2, g = Math.min(1, c), I = w.inside, F = w.front, soft = 1 - 0.92 * w.stiff, t0 = armFrom(act), join = armAngle(act, t0);
  const mix = (low: number, chin: number, head: number): number => lerp(lerp(low, chin, g), head, b);
  const mid = lerp(tJ, t0, 0.5), late = lerp(tJ, t0, 0.84), side = smooth(60, 110, shoulders), H = w.crown, W = w.wings, S = w.sail;
  // the hand that goes up first is that much earlier, and the other one waits a little for it
  const upB = goesUp(act, true), upO = goesUp(act, false), takes = risesIn(w), thereB = Math.min(tJ, upB + takes), thereO = Math.min(tJ, upO + takes), nearB = thereB - 0.12, nearO = thereO - 0.1, stay = (t: number, x: number): Key[] => (t < tJ - 0.05 ? [[t, x]] : []);
  // and with both of them up there: beside the ear, across the brow
  const O = w.brow, high1 = (x: number, up: number): number => lerp(lerp(x, up, H), 11, S), brow = (x: number, up: number): number => lerp(x, up, O);
  const tA = tR + armsFor(w), ribs = clamp01(w.wrap), short = clamp01(-w.wrap);
  // the ball comes up from the belt to the face while he is still on the ground, and drops past the hip as he lands
  C.ball = {
    up: curveOf([[upB, 172], [nearB, lerp(lerp(lerp(mix(172, 156, 142), 122, w.stiff), 104, H), 62, S)], ...stay(thereB, high1(lerp(mix(172, 136, 116), 116, w.stiff), 58)), [tJ, high1(lerp(mix(172, 136, 116), 116, w.stiff), 58)], [mid, lerp(lerp(lerp(mix(lerp(176, 158, w.stiff), 142, 94), w.drop, 0.1), 84, H), 30, S)], [late, lerp(lerp(lerp(lerp(mix(180, 162, 150), w.drop, 0.5), 150, H), w.drop - 6, w.holds), w.drop - 20, S)], [t0, join, armRate]]),
    // turned side-on, in front of his chest is out to his side
    out: curveOf([[upB, 0.14], [thereB - 0.02, mix(0.14, 0.24, 0.3) + 0.1 * side + 0.62 * W + 0.12 * H], [mid, mix(0.25, 0.42, 0.56) + 0.5 * side + 0.3 * W + 0.65 * H], [late, 0.42 + 0.4 * side], [t0, 0.36 + 0.1 * side + 0.2 * S]]),
    bend: curveOf([[upB, 88], [nearB, mix(44, 112, 122) * soft], ...stay(thereB, lerp(mix(40, 122, 134), 116, H) * soft), [tJ, lerp(mix(40, 122, 134), 116, H) * soft], [mid, lerp(mix(26, 126, 138), 118, H) * soft], [late, mix(16, 84, 112) * soft], [t0 + 0.07, Math.max(w.crook, (24 + 40 * w.holds) * soft)], [tB + 0.55 * D, Math.max(w.crook, (12 + 10 * w.holds) * soft)], [tR, w.crook + 6 * soft], [tR + 0.05, w.crook + 7], [tR + 0.11, w.crook + 15 - 4 * ribs], [tR + 0.18, w.crook + 28 - 12 * ribs - 12 * short], [tR + 0.28, w.crook + 38 - 14 * ribs - 20 * short], [tA - 0.02, w.crook + 34 - 4 * ribs - 14 * short], [tA + 0.4, 50 + 8 * ribs]]),
    // the shoulder stays turned in as the arm goes down and across him: the palm faces his legs and the elbow points outwards, never at the ground
    fold: curveOf([[upB, 24], [thereB, lerp(lerp(34, 10, side), 18, H)], [mid, lerp(20, -44, side)], [late, lerp(24, -58, side) - 24 * w.holds], [tB, lerp(18, -58, side) - 20 * w.holds], [tB + 0.5 * D, lerp(36, -30, side) - 10 * w.holds], [tF, 90 - 4.5 * w.crook], [tR + 0.06, 98], [tR + 0.16, 132], [tR + 0.28, 138], [tA, 96], [tA + 0.3, 30]]),
    turn: curveOf([[upB, RESTS], [thereB, 12], [mid, 0], [t0, 0], [tR + 0.06, 38], [tR + 0.12, 62], [tR + 0.3, 66], [tA + 0.3, RESTS]]),
    // what the wrist does about the release is worked out in hand()
    flex: curveOf([[upB, HANGS], [thereB, 12], [mid, 6], [t0, -6], [tR + 0.1, 16], [tR + 0.2, 8], [tA, -4], [tA + 0.3, HANGS]]),
    grip: curveOf([[tR - 0.024, HOLDS], [tR, -0.04], [tR + 0.02, -0.12], [tR + 0.05, -0.12], [tR + 0.18, 0], [tA, LOOSE]]),
  };
  // the other one reaches up, comes down like a lever into the ribs, and what is left of it flies on back and up behind him; one that does not fly up still swings, and swings back
  const top = lerp(95, 24, F), peak = lerp(238, 372, w.fling), loose = smooth(0.1, 0.45, w.fling), tame = 1 - loose, stiffly = lerp(1, 0.4, w.stiff), K = w.tuck, high0 = lerp(1, 0.16, w.long), shut = (open: number, tight: number): number => lerp(open, tight, K) * stiffly;
  C.other = {
    up: curveOf([[upO, 172], [nearO, brow(lerp(162, 132, F), 98)], ...stay(thereO, brow(lerp(146, 106, F), 54)), [tJ + 0.1 * T, brow(lerp(140, 98, F), 50)], [tJ + 0.6 * T, brow(lerp(116, 62, F), Math.min(48, lerp(116, 62, F)))], [tB, top + 6], [tB + 0.35 * D, top], [tB + 0.6 * D, lerp(top, 60, 0.5)], [tB + 0.85 * D, 96], [tF, 132], [tF + 0.45 * Q, 200], [tR, 234], [tR + 0.05, 242], [tR + 0.11, Math.min(252, peak)], [tR + 0.17, lerp(250, peak, 0.55) + 8 * tame], [tR + 0.23, lerp(250, peak, 0.92) + 10 * tame], [tR + 0.27, peak + 5 * tame], [lerp(tR + 0.27, tA, 0.5), lerp(240, peak, 0.9) - 8 * tame], [tA, lerp(232, peak, 0.62) - 12 * tame], [tA + 0.16, lerp(222, peak, 0.26)], [tA + 0.36, 208], [tA + 0.62, 190]]),
    out: curveOf([[upO, -0.14], [thereO, -0.1 + 0.34 * I + 0.12 * F - 0.62 * W], [tJ + 0.5 * T, -0.06 + 0.5 * I + 0.14 * F - 0.34 * W], [tB, -0.06 + 0.5 * I], [tB + 0.7 * D, -0.1 + 0.2 * I], [tF, lerp(-0.34, -0.17, K)], [tR, lerp(-0.6, -0.34, K)], [tR + 0.08, lerp(-0.62, -0.42, K)], [tR + 0.17, -0.46 - 0.55 * w.wing], [tR + 0.27, -0.36 - 1.15 * w.wing], [Math.max(tA, tR + 0.36), -0.33 - 0.95 * w.wing], [tA + 0.34, -0.24 - 0.2 * w.wing]]),
    bend: curveOf([[upO, 88], [thereO - 0.05, brow(112, 100) * soft], [tJ + 0.5 * T, brow(104, 96) * soft * lerp(1, 0.5, w.long)], [tB, 66 * soft * high0], [tB + 0.45 * D, 42 * soft * high0], [tB + 0.75 * D, shut(12, 38)], [tF, shut(10, 66)], [tR - 0.045, shut(16, 116)], [tR - 0.01, shut(22, 126)], [tR + 0.06, shut(32, 114)], [tR + 0.2, lerp(lerp(46, 82, K), 30, loose)], [tR + 0.28, lerp(lerp(48, 66, K), 18, loose)], [tA + 0.2, lerp(58, 22, loose)], [tA + 0.6, 60]]),
    // up there it folds inwards over the brow, on the way down the elbow leads and the hand stays by the chest
    fold: curveOf([[upO, 22], [thereO, 48], [tJ + 0.5 * T, 42], [tB, 34], [tB + 0.5 * D, 36], [tF, 24], [tR, 4], [tR + 0.05, -30], [tR + 0.12, -58], [tR + 0.22, -40 - 30 * w.wing], [tA + 0.3, 0]]),
    turn: curveOf([[upO, RESTS], [thereO, 14], [tB, 8], [tB + 0.7 * D, 18], [tR, 30], [tR + 0.2, 14], [tA + 0.3, RESTS]]),
    // an open hand at the top, the palm to the batter; it closes as he pulls it down, and hangs loose again behind him
    flex: curveOf([[upO, HANGS], [thereO, 8], [tJ + 0.6 * T, -8], [tB + 0.1 * D, -20], [tB + 0.6 * D, -4], [tF, 16], [tR, 26 * lerp(0.5, 1, K)], [tR + 0.12, 12], [tR + 0.26, 4], [tA + 0.3, 2]]),
    grip: curveOf([[upO, LOOSE], [thereO, 0], [tB, -0.1], [tB + 0.5 * D, -0.06], [tF, lerp(0.05, 0.3, K)], [tR - 0.02, lerp(0.1, 0.62, K)], [tR + 0.08, lerp(0.06, 0.4, K)], [tR + 0.2, -0.04], [tA + 0.3, LOOSE]]),
  };

  // ---- what lies between the recorded path of a foot and the places it really leaves and comes down on
  falls.forEach((f, i) => {
    const from = lastOf(falls, i);
    if (!from || f.swing) return;
    const g = (f.gap = new Float64Array(10));
    standing(act, from, from.off, _s2); recorded(act, from.off, f.left, _s1); differ(g, 0);
    standing(act, f, f.on, _s2); recorded(act, f.on, f.left, _s1); differ(g, 5);
  });
  act.falls = falls;
}
/** The last time the same foot was down before this. */
function lastOf(falls: readonly Fall[], i: number): Fall | null { for (let p = i - 1; p >= 0; p--) if (falls[p].left === falls[i].left) return falls[p]; return null; }
function differ(g: Float64Array, i: number): void { g[i] = _s2.a - _s1.a; g[i + 1] = _s2.l - _s1.l; g[i + 2] = _s2.z - _s1.z; g[i + 3] = _s2.h - _s1.h; g[i + 4] = _s2.p - _s1.p; }

/** Samples a second of how far the hips give, and how quickly they go down and come up again, m/s. */
const GIVE = 120, DOWN = 1.5, UP = 2.6, /** and how many samples either way the turn from one to the other takes */ ROUND = 3;
/**
 * Works out beforehand how low the hips must be at every moment of a stretch of the action for the legs to reach the
 * ground, and spreads it: they are on their way down before a long stride lands and take their time to come up.
 */
function giveWay(act: BowlingAction, P: BodyPose, from: number, to: number): void {
  const n = Math.ceil(act.run.tEnd * GIVE) + 2;
  if (act.give.length !== n) act.give = new Float32Array(n);
  const g = act.give, a = Math.max(0, Math.floor(from * GIVE)), b = Math.min(n - 1, Math.ceil(to * GIVE));
  g.fill(0, a, b + 1);
  for (let i = a; i <= b; i++) {
    // a runner's knee is never quite straight
    const t = i / GIVE, usual = t < act.run.tLeap || t > act.run.tRelease + act.style.land ? 0.014 : 0.004;
    let need = 0;
    bowlingPose(P, act, t, 0);
    for (const s of [0, 1] as const) if (P.feet[s].planted) need = Math.max(need, shortfall(P, s, act.scale) + usual * (1 - 0.85 * (P.feet[s].brace ?? 0)));
    g[i] = need;
  }
  for (let i = b - 1; i >= a; i--) g[i] = Math.max(g[i], g[i + 1] - DOWN / GIVE);
  for (let i = a + 1; i <= b; i++) g[i] = Math.max(g[i], g[i - 1] - UP / GIVE);
  // no corners: the lowest of the moments round about, and then the middle of those, which is never too high
  const span = (i: number): [number, number] => [Math.max(a, i - ROUND), Math.min(b, i + ROUND)], low = _low.length < n ? (_low = new Float32Array(n)) : _low;
  for (let i = a; i <= b; i++) { const [p, q] = span(i); let x = 0; for (let j = p; j <= q; j++) x = Math.max(x, g[j]); low[i] = x; }
  for (let i = a; i <= b; i++) { const [p, q] = span(i); let x = 0, sum = 0; for (let j = p; j <= q; j++) { const c = ROUND + 1 - Math.abs(j - i); x += low[j] * c; sum += c; } g[i] = x / sum; }
}
let _low = new Float32Array(0);

/** Seconds his arms take to swing out, whenever the next foot comes down. */
const armsFor = (w: ActionStyle): number => clamp(w.land, 0.42, 0.46);
/** The moments at which he gets up again after the follow-through, for one who stays down longer than others, or is up at once; and he is up before he stands still. */
const getsUp = (w: ActionStyle, tR: number): ((t: number) => number) => { const f = Math.min(w.stay, (w.ease - 0.28) / (w.land + 0.62)); return (t) => tR + 0.18 + (t - tR - 0.18) * f; };
/** When a hand leaves the run on its way up into the gather, and how long it takes to get there. Who starts early is slower about it, and waits at the top. */
const goesUp = (act: BowlingAction, right: boolean): number => act.run.tLeap - act.style.gather - Math.max(0, right ? act.style.first : -act.style.first);
const risesIn = (w: ActionStyle): number => 0.34 + 0.35 * (w.gather - 0.34);
/** When the bowling arm starts on its way round. */
const armFrom = (act: BowlingAction): number => act.run.tBackFoot - 0.03;
/** how fast it was turning when last asked, deg/s */ let armRate = 0;
/** and the most it turns as the ball goes, deg/s */ const FASTEST = 2070;
/** share of its drive that is gone by then */ const SPENT = 0.32;
/** Angle of the bowling arm once it is on its way: 0 straight up, growing as it comes over; released just past the vertical. */
function armAngle(act: BowlingAction, t: number): number {
  const r = act.run, w = act.style, t0 = armFrom(act) - 0.06, span = r.tRelease - t0, go = 360 + act.past, far = go - w.drop, E = 0.35 * w.sail, late = Math.min((1 + 1.3 * w.whip) / (1 - SPENT), ((FASTEST * span) / far - E) / ((1 - E) * (1 - SPENT)));
  if (t <= r.tRelease) {
    const u = Math.max(0, t - t0) / span, p = Math.pow(u, late - 1), q = p * u;
    // an arm that comes down in front of him is already on its way when anybody else's starts
    armRate = (far * (E + (1 - E) * late * p * (1 + SPENT - 2 * SPENT * q))) / span;
    return w.drop + far * (E * u + (1 - E) * q * (1 + SPENT - SPENT * q));
  }
  // it is at its fastest a moment before the ball goes, and nothing drives it any more
  const rest = 554 + 0.46 * w.fold + (w.wrap > 0 ? 12 : 34) * w.wrap - go, fast = (far * (E + (1 - E) * late * (1 - SPENT))) / span, x = ((t - r.tRelease) * fast) / rest, e = Math.exp(-x * (1 + 0.3 * x));
  armRate = fast * e * (1 + 0.6 * x);
  // down past the other knee and round behind it, and then it swings back and hangs
  return go + rest * (1 - e) - 58 * (1 - 0.45 * clamp01(w.wrap)) * smooth(r.tRelease + 0.19, r.tRelease + armsFor(w) + 0.1, t);
}

// ---------------------------------------------------------------------------------------------------------------------
// The run, from the recordings

const _g = makeMoment();
/** The recorded runner at a moment of the action, with this bowler's ways laid over him. */
function runner(act: BowlingAction, t: number): void {
  const C = act.curves, w = act.style, k = act.scale, v = at(C.v, t) / k, phase = at(C.phase, t);
  gaitAt(_g, v, phase, clamp01((w.knees - 0.8) / 0.4), at(C.beat, t), at(C.like, t) / k);
  // some come in on springs, others hardly leave the ground
  _g.pz += -Math.cos((phase * 2 - 0.17) * TAU) * (0.018 * (w.bounce - 1) * smooth(2, 4, v) + (t > act.run.tRelease ? 0.028 * w.skip * smooth(0.9, 1.7, v) : 0));
  // his heel comes up to his seat and his knee well out in front of him, more than with the runners of the recordings
  const far = smooth(2.6, 5, v), duty = contactOf(v);
  if (far > 0) for (let s = 0; s < 2; s++) {
    const u = phase + s * 0.5, q = (u - Math.floor(u) - duty) / (1 - duty);
    if (q > 0) higher(_g.feet[s], _g.pz, far * (30 * w.knees - 4) * DEG * smooth(0, 0.4, q) * (1 - smooth(0.44, 0.86, q)), far * (12 + 34 * (w.knees - 1)) * DEG * smooth(0.3, 0.72, q) * (1 - smooth(0.8, 1, q)));
  }
}
/** A foot in the air when the knee is bent and the thigh lifted by so much more. */
function higher(F: Limb, hip: number, knee: number, thigh: number): void {
  const { ahead, up } = rollOver(F.pitch), x = F.x + ahead, z = hip - Math.max(0, F.z) - up, d = clamp(Math.hypot(x, z), 0.2, (THIGH + SHIN) * 0.995);
  const bend = Math.PI - Math.acos(clamp((THIGH * THIGH + SHIN * SHIN - d * d) / (2 * THIGH * SHIN), -1, 1)), open = Math.acos(clamp((THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d), -1, 1)), a = Math.atan2(x, z) + open, b = Math.min(2.45, bend + knee), a1 = a + thigh, b1 = a1 - b;
  F.x += Math.sin(a1) * THIGH + Math.sin(b1) * SHIN - (Math.sin(a) * THIGH + Math.sin(a - bend) * SHIN);
  F.z += Math.cos(a) * THIGH + Math.cos(a - bend) * SHIN - (Math.cos(a1) * THIGH + Math.cos(b1) * SHIN);
}

/** A foot in his own frame: along, to his right, up, heading, heel up, and the way the knee points: ahead, right, up. */
interface Spot { a: number; l: number; z: number; h: number; p: number; kf: number; kl: number; kz: number }
const spot = (): Spot => ({ a: 0, l: 0, z: 0, h: 0, p: 0, kf: 1, kl: 0, kz: 0 });
const _s1 = spot(), _s2 = spot(), _s3 = spot();
/** Where the recorded runner, already asked for, has a foot. */
function footOf(act: BowlingAction, t: number, left: boolean, o: Spot): Spot {
  const C = act.curves, k = act.scale, F: Limb = _g.feet[left ? 0 : 1], h = at(C.yaw, t), c = Math.cos(h), s = Math.sin(h), x = F.x * k - at(C.lead, t), y = F.y * k;
  o.a = at(C.a, t) + x * c - y * s; o.l = at(C.l, t) - x * s - y * c; o.z = Math.max(0, F.z) * k; o.h = h + F.hd; o.p = F.pitch;
  // which way a knee points can hardly be told from a recording while the leg is straight: forward, then
  const kx = F.kx + 0.9, kz = F.kz + 0.15;
  o.kf = kx * c - F.ky * s; o.kl = -kx * s - F.ky * c; o.kz = kz;
  return o;
}
function recorded(act: BowlingAction, t: number, left: boolean, o: Spot): Spot { runner(act, t); return footOf(act, t, left, o); }

// ---------------------------------------------------------------------------------------------------------------------
// The pose

/** which way he faces, and the mirror: 1 for a right-armer, -1 for a left-armer */ let _c = -1, _s = 0, _m = 1;
/** An arm pointing somewhere in his own frame: forward, right, up; `len` of its reach; the same for the elbow. */
function point(A: ArmPose, f: number, l: number, z: number, len: number, ef: number, el: number, ez: number, grip: number): void {
  aimArm(A, f * _c + l * _m * _s, f * _s - l * _m * _c, z, len, ef * _c + el * _m * _s, ef * _s - el * _m * _c, ez, grip);
}

/** The bowler at time t of the action (0 = first stride). `carry` 0..1: ball in both hands at the start of the run. */
export function bowlingPose(P: BodyPose, act: BowlingAction, t: number, carry = 1): BodyPose {
  const r = act.run, k = act.scale, w = act.style, C = act.curves, m = _m = act.profile.arm === 'left' ? -1 : 1, tB = r.tBackFoot, tR = r.tRelease, tJ = r.tLeap, tL = tR + w.land, tZ = tR + w.ease;
  // how much of the recorded run there is in him: none from the gather until he has landed again
  const free = t < tJ ? smooth(0, 0.45, t) * (1 - smooth(tJ - 0.2, tJ, t)) : smooth(tL - 0.05, tL + 0.72, t) * (1 - smooth(tZ - 0.3, tZ + 0.3, t));
  const turn = at(C.yaw, t), yaw = Math.PI + m * turn, cy = Math.cos(turn), sy = Math.sin(turn);
  _c = Math.cos(yaw); _s = Math.sin(yaw);
  const up1 = getsUp(w, tR), own = t < tJ ? free : smooth(up1(tL - 0.05), up1(tL + 0.72), t) * (1 - smooth(tZ - 0.3, tZ + 0.3, t));
  if (free > 0 || own > 0) runner(act, t);
  P.yaw = yaw; P.stretch = 0; P.rush = false; P.blink = 0; P.time = t; P.own = false;
  // his head goes over with the shoulders as he heaves, more with some than with others, and then comes level again
  P.level = lerp(0.9, w.eyes, smooth(r.tFrontFoot - 0.03, tR, t) * (1 - smooth(tR + 0.14, tL + 0.1, t)));
  // ---- hips and trunk
  const a = at(C.a, t) + (_g.px * cy - _g.py * sy) * k * free, l = at(C.l, t) - (_g.px * sy + _g.py * cy) * k * free + act.aside;
  // his eyes are on the spot he is bowling at, all the way, and then on the man who has to play it
  const seen = smooth(tR + 0.1, tR + 0.4, t);
  P.look = P.gaze = true; P.lx = P.gx = lerp(3, 1.6, seen); P.ly = P.gy = m * l * 0.4 * (1 - seen); P.lz = P.gz = lerp(lerp(1.5, 0.5, smooth(tB, tR, t)), 1, seen);
  // folded over the front leg nobody holds his chin up: the face goes down with the trunk, and he looks out from under his brows
  P.lz -= (toX(at(C.a, t)) - P.lx) * Math.tan(BOWED * Math.max(w.nod, smooth(78, 94, w.fold)) * smooth(30, 88, w.fold) * smooth(tR + 0.02, tR + 0.13, t) * (1 - smooth(tR + 0.27, Math.max(tR + 0.34, up1(tL + 0.12)), t)));
  const u = clamp(t * GIVE, 0, act.give.length - 1.001), i = Math.floor(u), give = act.give.length > 1 ? lerp(act.give[i], act.give[i + 1], u - i) : 0;
  P.px = toX(a); P.py = m * l; P.pz = lerp(at(C.z, t), _g.pz * k, free) - give;
  trunk(at(C.hf, t) * DEG, at(C.hs, t) * DEG, at(C.ht, t) * DEG, at(C.cf, t) * DEG, at(C.cs, t) * DEG, at(C.ct, t) * DEG);
  if (own > 0) {
    // whoever is getting faster leans into it; by the time he gets to the crease he is upright
    const lean = (w.lean - 9 - (t < tJ ? 7 * smooth(tJ - 2.4, tJ - 0.9, t) + 5 * smooth(tJ - 0.9, tJ - 0.25, t) : 0)) * DEG * smooth(1.5, 4.5, at(C.v, t)) + at(C.lead, t) * 0.7, b = _bend;
    b[0] = lerp(b[0], _g.hipYaw, own); b[1] = lerp(b[1], _g.hipLean + lean * 0.4, own); b[2] = lerp(b[2], _g.hipBend, own);
    b[3] = lerp(b[3], _g.chestYaw, own); b[4] = lerp(b[4], _g.chestLean + lean * 0.4, own); b[5] = lerp(b[5], _g.chestBend, own);
    // hunched over the ball for the first few steps
    if (t < tJ) { const bow = w.stoop * DEG * smooth(0, 0.6, t) * (1 - smooth(0.3 * tJ, 0.62 * tJ, t)); b[1] += bow * 0.35; b[4] += bow * 0.65; }
  }
  P.hipYaw = m * _bend[0]; P.hipLean = _bend[1]; P.hipBend = m * _bend[2]; P.chestYaw = m * _bend[3]; P.chestLean = _bend[4]; P.chestBend = m * _bend[5];
  legs(P, act, t, free);
  arms(P, act, t, free, carry);
  return P;
}

// ---- legs ----------------------------------------------------------------------------------------------------------

/** how far the face goes down at the bottom of the follow-through, rad */ const BOWED = 0.42;
/** the ball of the foot, on which it turns */ const BALL = 0.125;
/** the front foot comes down heel first, toes up */ const HEEL_FIRST = -0.34;

/** A foot on the ground. The recorded runner of that moment must have been asked for if it is one of his. */
function stands(act: BowlingAction, f: Fall, t: number, o: Spot): Spot {
  const h = f.h + f.turn * (f.turn ? (f.kind === 'front' ? smooth(act.run.tRelease - 0.02, f.off, t) : smooth(f.on + 0.35 * (f.off - f.on), f.off, t)) : 0);
  if (!f.heel) {
    footOf(act, t, f.left, o);
    // a runner pushes off from his toes: the higher his heel comes the less his hips have to go down for the leg to reach
    if (f.on > 0 && f.off < 1e8) o.p = lerp(o.p, Math.max(o.p, 1.06), smooth(0.55, 1, (t - f.on) / (f.off - f.on)) * smooth(2, 3.2, f.v));
    if (f.kind === 'stand') { const own = f.on < 0 ? smooth(0, 0.3, t) : 1 - smooth(f.on, f.on + 0.15, t); o.p *= own; o.kf = lerp(1, o.kf, own); o.kl = lerp(f.left ? -0.15 : 0.15, o.kl, own); o.kz *= own; }
  } else {
    o.p = at(f.heel, t);
    const face = f.face ? at(f.face, t) * DEG : 0;
    o.kf = Math.cos(face); o.kl = -Math.sin(face); o.kz = 0.12;
  }
  // it turns about its ball, never about the heel
  o.a = f.a + (f.drag ? at(f.drag, t) : 0) + (Math.cos(f.h) - Math.cos(h)) * BALL * act.scale; o.l = f.l + (Math.sin(h) - Math.sin(f.h)) * BALL * act.scale; o.z = 0; o.h = h;
  return o;
}
function standing(act: BowlingAction, f: Fall, t: number, o: Spot): Spot { if (!f.heel) runner(act, t); return stands(act, f, t, o); }

/** A hip joint in his own frame, from the hips' turn and the place of the pelvis. */
function hipJoint(act: BowlingAction, right: boolean, a: number, l: number, z: number, turn: number, yaw: number, lean: number, bend: number, o: Vec3): Vec3 {
  const k = act.scale, x0 = right ? 0.10892 : -0.10892, y0 = -0.01, cz = Math.cos(-bend), sz = Math.sin(-bend), x1 = x0 * cz - y0 * sz, y1 = x0 * sz + y0 * cz, cx = Math.cos(-lean), sx = Math.sin(-lean), y2 = y1 * cx, z2 = y1 * sx, cy = Math.cos(yaw), sy = Math.sin(yaw), x3 = x1 * cy + z2 * sy, f = x1 * sy - z2 * cy;
  const c = Math.cos(turn), s = Math.sin(turn);
  o[0] = a + (f * c + x3 * s) * k; o[1] = l + (-f * s + x3 * c) * k; o[2] = z + y2 * k;
  return o;
}
const _j: Vec3 = [0, 0, 0];
/** The hip above a foot while the bound and the delivery are planned, the pelvis taken at height `z`. */
function hipAt(act: BowlingAction, t: number, right: boolean, z: number): Vec3 {
  const C = act.curves;
  trunk(at(C.hf, t) * DEG, at(C.hs, t) * DEG, at(C.ht, t) * DEG, 0, 0, 0);
  return hipJoint(act, right, at(C.a, t), at(C.l, t), z, at(C.yaw, t), _bend[0], _bend[1], _bend[2], _j);
}
const legLength = (knee: number): number => Math.sqrt(THIGH * THIGH + SHIN * SHIN - 2 * THIGH * SHIN * Math.cos(knee * DEG));
/** Height of the pelvis at which the leg that stands on a foot has this angle at the knee. */
function level(act: BowlingAction, t: number, f: Fall, knee: number): number {
  const k = act.scale, s = standing(act, f, t, _s2), { ahead, up } = rollOver(s.p), j = hipAt(act, t, !f.left, 0), da = s.a + Math.cos(s.h) * ahead * k - j[0], dl = s.l - Math.sin(s.h) * ahead * k - j[1], L = legLength(knee) * k;
  return up * k + Math.sqrt(Math.max(0.09, L * L - da * da - dl * dl)) - j[2];
}
/** Thigh and knee, degrees, of the leg that reaches from the hip to a foot. */
function legTo(act: BowlingAction, t: number, f: Fall): [number, number] {
  const k = act.scale, s = standing(act, f, t, _s2), { ahead, up } = rollOver(s.p), j = hipAt(act, t, !f.left, at(act.curves.z, t)), face = f.face ? at(f.face, t) * DEG : 0;
  const da = s.a + Math.cos(s.h) * ahead * k - j[0], dl = s.l - Math.sin(s.h) * ahead * k - j[1], dz = up * k - j[2], on = da * Math.cos(face) - dl * Math.sin(face), d = clamp(Math.hypot(da, dl, dz) / k, 0.3, 0.87);
  const bend = Math.PI - Math.acos(clamp((THIGH * THIGH + SHIN * SHIN - d * d) / (2 * THIGH * SHIN), -1, 1)), open = Math.acos(clamp((THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d), -1, 1));
  return [(Math.atan2(on, -dz) + open) / DEG, bend / DEG];
}

/** A foot at the end of a leg whose joints are told what to do. */
function hangs(act: BowlingAction, f: Fall, w: Swing, hip: Vec3, turn: number, t: number, o: Spot): Spot {
  const k = act.scale, th = at(w.thigh, t) * DEG, sh = th - at(w.knee, t) * DEG, face = turn + at(w.face, t) * DEG, side = at(w.out, t) * DEG, cf = Math.cos(face), sf = Math.sin(face), cs = Math.cos(side), ss = Math.sin(side) * (THIGH + SHIN) * k;
  const on = (Math.sin(th) * THIGH + Math.sin(sh) * SHIN) * cs * k, down = (Math.cos(th) * THIGH + Math.cos(sh) * SHIN) * cs * k;
  o.p = at(w.heel, t) * DEG;
  const { ahead, up } = rollOver(o.p);
  o.a = hip[0] + on * cf + ss * sf - Math.cos(o.h) * ahead * k; o.l = hip[1] - on * sf + ss * cf + Math.sin(o.h) * ahead * k; o.z = hip[2] - down - up * k;
  const kf = Math.cos(th), kz = Math.sin(th);
  o.kf = kf * cf; o.kl = -kf * sf; o.kz = kz;
  return o;
}
const _hip: Vec3 = [0, 0, 0];
/** The moment a foot comes away from the ground for good. */
const leaves = (f: Fall): number => (f.drag ? f.drag[f.drag.length - 3] : f.off);
/** Seconds a foot takes to come away from the ground, and those before it lands in which it makes for its place. */
const AWAY = 0.1, HOME = 0.1;

/** A foot in the air is off the grass from the first moment to the last. */
const clears = (t: number, from: Fall, to: Fall): number => (0.013 + 0.009 * smooth(2, 4, from.v) * smooth(0, 0.03, to.on - t)) * smooth(0, 0.014, t - from.off) * smooth(0, 0.004, to.on - t) + (to.swing ? 0.05 * smooth(0, 0.08, t - leaves(from)) * smooth(0, 0.07, to.on - t) : 0);

/** A leg in the air never locks: what would pull it straight brings the foot along instead. `g` is how much of that there is by now. */
function soft(act: BowlingAction, P: BodyPose, right: boolean, t: number, o: Spot, g: number): void {
  const k = act.scale, m = _m, { ahead, up } = rollOver(o.p), h = hipJoint(act, right, toX(P.px), m * P.py - act.aside, P.pz, at(act.curves.yaw, t), m * P.hipYaw, P.hipLean, m * P.hipBend, _hip);
  const x = o.a + Math.cos(o.h) * ahead * k - h[0], y = o.l - Math.sin(o.h) * ahead * k - h[1], z = o.z + up * k - h[2], d = Math.hypot(x, y, z), full = (THIGH + SHIN) * k, from = full * 0.93, room = full * 0.058;
  if (d <= from || g <= 0) return;
  const q = (g * (from + room * (1 - Math.exp((from - d) / room)) - d)) / d;
  o.a += x * q; o.l += y * q; o.z += z * q;
}

function legs(P: BodyPose, act: BowlingAction, t: number, free: number): void {
  const m = _m, o = _s1;
  let ran = free > 0;
  for (let s = 0; s < 2; s++) {
    const isLeft = s === 0, F = P.feet[m > 0 ? s : 1 - s];
    let cur: Fall | null = null, next: Fall | null = null;
    for (const x of act.falls) { if (x.left !== isLeft) continue; if (x.on <= t) cur = x; else { next = x; break; } }
    if (!cur) continue;
    const down = t <= cur.off || !next;
    if (down) { if (!cur.heel && !ran) { runner(act, t); ran = true; } stands(act, cur, t, o); }
    else if (next && next.swing) {
      const w = next.swing, gone = leaves(cur), u = clamp01((t - gone) / (next.on - gone)), from = stands(act, cur, clamp(t, cur.off, gone), _s2), go = smooth(0, AWAY, t - gone), home = smooth(-HOME, 0, t - next.on), turn = at(act.curves.yaw, t);
      o.h = lerp(from.h, next.h, smooth(0.1, 0.92, u));
      hipJoint(act, !isLeft, toX(P.px), m * P.py - act.aside, P.pz, turn, m * P.hipYaw, P.hipLean, m * P.hipBend, _hip);
      hangs(act, next, w, _hip, turn, t, o);
      o.a = lerp(from.a, o.a, go); o.l = lerp(from.l, o.l, go); o.z = lerp(from.z, o.z, go); o.p = lerp(from.p, o.p, go); o.kf = lerp(from.kf, o.kf, go); o.kl = lerp(from.kl, o.kl, go); o.kz = lerp(from.kz, o.kz, go);
      if (home > 0) { const left = next.on - t; o.a = lerp(o.a, next.a - w.fwd * left, home); o.l = lerp(o.l, next.l, home); o.z = lerp(o.z, w.down * left, home); o.kf = lerp(o.kf, w.kf, home); o.kl = lerp(o.kl, w.kl, home); o.kz = lerp(o.kz, w.kz, home); }
      o.z = Math.max(clears(t, cur, next), o.z);
    } else if (next) {
      if (!ran) { runner(act, t); ran = true; }
      footOf(act, t, isLeft, o);
      const g = next.gap as Float64Array, u = (t - cur.off) / (next.on - cur.off), b = 1 - smooth(0, 0.6, u), e = smooth(0.4, 1, u);
      o.a += g[0] * b + g[5] * e; o.l += g[1] * b + g[6] * e; o.z = Math.max(clears(t, cur, next), o.z + g[2] * (1 - smooth(0, 0.06, t - cur.off)) + g[7] * smooth(-0.05, 0, t - next.on)); o.h += g[3] * b + g[8] * e; o.p += g[4] * b + g[9] * e;
    }
    if (!down && next) soft(act, P, !isLeft, t, o, smooth(0, 0.05, t - cur.off) * smooth(0, 0.05, next.on - t));
    setFoot(F, toX(o.a), m * (o.l + act.aside), Math.PI + m * o.h, o.z, o.p, down);
    // the front leg takes all of him, and those who bowl against a straight one do lock it
    if (down && cur.kind === 'front') F.brace = clamp01(1.2 - act.style.give * 30) * smooth(cur.on, lerp(cur.on, act.run.tRelease, 0.7), t) * (1 - smooth(act.run.tRelease + 0.07, lerp(act.run.tRelease + 0.07, cur.off, 0.8), t));
    // his own frame is that of the pitch turned round
    aimKnee(F, -o.kf, m * o.kl, o.kz);
  }
}

// ---- trunk ---------------------------------------------------------------------------------------------------------

const _h: Quat = [0, 0, 0, 1], _q: Quat = [0, 0, 0, 1], _d: Quat = [0, 0, 0, 1], _e: Vec3 = [0, 0, 0];
/** Turn, lean and bend of the hips and of the chest on top of them, as the skeleton wants them, for a right-armer. */
const _bend = new Float64Array(6);
/** Turned `t` to the left about its own axis, then tipped forward by `f` and to the right by `s`. */
function tipped(f: number, s: number, t: number, o: Quat): void {
  const g = Math.hypot(f, s), n = g > 1e-6 ? Math.sin(g / 2) / g : 0.5, x = -f * n, z = -s * n, w = Math.cos(g / 2), y1 = Math.sin(t / 2), w1 = Math.cos(t / 2);
  o[0] = x * w1 - z * y1; o[1] = w * y1; o[2] = z * w1 + x * y1; o[3] = w * w1;
}
/** A rotation as turn, lean and bend, in the order the skeleton puts them together. */
function bends(q: Quat, o: Vec3): void {
  const [x, y, z, w] = q;
  o[0] = Math.atan2(2 * (x * z + y * w), 1 - 2 * (x * x + y * y)); o[1] = Math.asin(clamp(2 * (y * z - x * w), -1, 1)); o[2] = -Math.atan2(2 * (x * y + z * w), 1 - 2 * (x * x + z * z));
}
/**
 * Hips and shoulders are each given as people see them, tipped from the vertical and turned about their own long axis:
 * that is what lets the shoulders go right round while the trunk folds towards the batter. The skeleton wants the turns
 * and bends of one against the other.
 */
function trunk(hf: number, hs: number, ht: number, cf: number, cs: number, ct: number): void {
  tipped(hf, hs, ht, _h); tipped(cf, cs, ct, _q);
  bends(_h, _e); _bend[0] = _e[0]; _bend[1] = _e[1]; _bend[2] = _e[2];
  const [a, b, c, d] = _h, [x, y, z, w] = _q;
  _d[0] = d * x - a * w - b * z + c * y; _d[1] = d * y + a * z - b * w - c * x; _d[2] = d * z - a * y + b * x - c * w; _d[3] = d * w + a * x + b * y + c * z;
  bends(_d, _e); _bend[3] = _e[0]; _bend[4] = _e[1]; _bend[5] = _e[2];
}
/** Yaw, pitch and roll as the skeleton turns them. */
function turned(yaw: number, lean: number, bend: number, o: Quat): void {
  const c1 = Math.cos(lean / 2), s1 = -Math.sin(lean / 2), c2 = Math.cos(yaw / 2), s2 = Math.sin(yaw / 2), c3 = Math.cos(bend / 2), s3 = -Math.sin(bend / 2);
  o[0] = s1 * c2 * c3 + c1 * s2 * s3; o[1] = c1 * s2 * c3 - s1 * c2 * s3; o[2] = c1 * c2 * s3 - s1 * s2 * c3; o[3] = c1 * c2 * c3 + s1 * s2 * s3;
}
function spun(q: Quat, x: number, y: number, z: number, o: Vec3): void {
  const [a, b, c, w] = q, tx = 2 * (b * z - c * y), ty = 2 * (c * x - a * z), tz = 2 * (a * y - b * x);
  o[0] = x + w * tx + b * tz - c * ty; o[1] = y + w * ty + c * tx - a * tz; o[2] = z + w * tz + a * ty - b * tx;
}

// ---- arms ----------------------------------------------------------------------------------------------------------

/** An arm in his own frame, in arm's lengths: the fist from the shoulder, and which way the elbow points; ahead, right, up. */
interface Reach { f: number; l: number; z: number; ef: number; el: number; ez: number }
const reach = (): Reach => ({ f: 0, l: 0, z: -1, ef: 0, el: 0, ez: -1 });
const _a1 = reach(), _a2 = reach();
/** An arm from the angles of its joints: upper arm (0 up, 90 ahead, 180 down, 270 behind), out to his right, elbow, and where that folds the forearm. */
function jointed(o: Reach, up: number, out: number, bend: number, fold: number, side: number): Reach {
  const q = up * DEG, n = 1 / Math.hypot(1, out), uf = Math.sin(q) * n, ul = out * n, uz = Math.cos(q) * n, cb = Math.cos(fold * DEG), sb = Math.sin(fold * DEG);
  let bf = -Math.cos(q) * cb, bl = -side * sb, bz = Math.sin(q) * cb;
  const d = bf * uf + bl * ul + bz * uz; bf -= d * uf; bl -= d * ul; bz -= d * uz;
  const e = 1 / Math.max(0.05, Math.hypot(bf, bl, bz)); bf *= e; bl *= e; bz *= e;
  const c = Math.cos(bend * DEG), s = Math.sin(bend * DEG), U = UARM / ARM, L = 1 - U;
  o.f = uf * U + (uf * c + bf * s) * L; o.l = ul * U + (ul * c + bl * s) * L; o.z = uz * U + (uz * c + bz * s) * L;
  // the elbow is where the upper arm says, and on the outside of the fold when the arm is straight
  o.ef = uf * s - bf * (c + 0.2); o.el = ul * s - bl * (c + 0.2); o.ez = uz * s - bz * (c + 0.2);
  return o;
}
const _v: Vec3 = [0, 0, 0], _chest: Quat = [0, 0, 0, 1];
/** An arm of the recorded runner, from his chest into his own frame, swung and bent the way this bowler does it. `still` holds it against the body. */
function swung(o: Reach, right: boolean, w: ActionStyle, still: number, limp = 0): Reach {
  const A = _g.arms[right ? 1 : 0], M = _g.arms[right ? 0 : 1], amp = lerp(1, w.swing, 0.7) * (1 - 0.55 * still) * (1 - 0.3 * limp) * lerp(0.76, 1, smooth(-0.25, 0.25, A.x - M.x)), fwd = smooth(-0.3, 0.5, A.x - M.x);
  // the middle of the swing: what this arm does and what the other did half a cycle ago
  const cx = (A.x + M.x) / 2, cy = (A.y - M.y) / 2, cz = (A.z + M.z) / 2;
  let x = cx + (A.x - cx) * amp + 0.05 * still, y = cy + (A.y - cy) * amp + (right ? 1 : -1) * w.cross * (0.35 + 0.65 * fwd), z = cz + (A.z - cz) * amp + 0.03 * still + w.fists * (0.4 + 0.6 * fwd) * (1 - limp);
  // an arm never quite locks; the elbow as the recording has it, opened or closed by as much as his differs from other people's
  const U = UARM / ARM, L = 1 - U, far = Math.max(0.12, Math.hypot(x, y, z)), d = far > 0.86 ? 0.86 + 0.12 * (1 - Math.exp((0.86 - far) / 0.12)) : far, dx = x / far, dy = y / far, dz = z / far, p = A.kx * dx + A.ky * dy + A.kz * dz;
  let ex = A.kx - p * dx, ey = A.ky - p * dy, ez = A.kz - p * dz; const n = 1 / Math.max(1e-3, Math.hypot(ex, ey, ez)); ex *= n; ey *= n; ez *= n;
  const ca = clamp((U * U + d * d - L * L) / (2 * U * d), -1, 1), sa = Math.sqrt(1 - ca * ca);
  let ux = dx * ca + ex * sa, uy = dy * ca + ey * sa, uz = dz * ca + ez * sa;
  const bend = Math.PI - Math.acos(clamp((U * U + L * L - d * d) / (2 * U * L), -1, 1)), to = clamp(lerp(bend + (w.elbows - 1.85) * 0.8, 0.38, 0.85 * limp), 0.12, 2.3);
  // forearm: along the upper arm, folded towards the hand
  let bx = dx * sa - ex * ca, by = dy * sa - ey * ca, bz = dz * sa - ez * ca;
  // the elbows stay by the ribs and are not left so far behind: an upper arm that sticks out pulls the shirt up with it
  ux += 0.2; uy *= 0.6; const nu = 1 / Math.hypot(ux, uy, uz); ux *= nu; uy *= nu; uz *= nu;
  const q = bx * ux + by * uy + bz * uz; bx -= q * ux; by -= q * uy; bz -= q * uz; const nb = 1 / Math.hypot(bx, by, bz); bx *= nb; by *= nb; bz *= nb;
  const c = Math.cos(to), s = Math.sin(to);
  x = ux * U + (ux * c + bx * s) * L; y = uy * U + (uy * c + by * s) * L; z = uz * U + (uz * c + bz * s) * L;
  spun(_chest, -y, z, -x, _v); o.f = -_v[2]; o.l = _v[0]; o.z = _v[1];
  // the elbow is on the outside of the fold
  ex = ux * s - bx * c; ey = uy * s - by * c; ez = uz * s - bz * c;
  spun(_chest, -ey, ez, -ex, _v); o.ef = -_v[2]; o.el = _v[0]; o.ez = _v[1];
  return o;
}
function blend(o: Reach, b: Reach, g: number): void {
  o.f = lerp(o.f, b.f, g); o.l = lerp(o.l, b.l, g); o.z = lerp(o.z, b.z, g); o.ef = lerp(o.ef, b.ef, g); o.el = lerp(o.el, b.el, g); o.ez = lerp(o.ez, b.ez, g);
}

/** The arm of the action itself, from the curves: the bowling arm, or the other. */
function thrown(o: Reach, act: BowlingAction, t: number, right: boolean): Reach {
  const N = right ? act.curves.ball : act.curves.other, tR = act.run.tRelease;
  let up = at(N.up, t), out = at(N.out, t);
  if (right && t >= armFrom(act)) {
    // behind him it goes back along the line of the shoulders, over the top in its slot, and then across to the other hip
    up = armAngle(act, t);
    const top = 360 + act.past, slot = Math.sin(act.style.slot * DEG), behind = 0.18 - 0.14 * smooth(200, 260, up) + Math.cos(at(act.curves.ct, t) * DEG) * 0.42 * smooth(190, 250, up);
    out = lerp(out, t < tR ? lerp(behind, slot, smooth(285, top, up)) : lerp(slot, -0.54 - (act.style.wrap > 0 ? 0.5 : 0.2) * act.style.wrap, smooth(top, 585 + 90 * smooth(0.2, 0.5, slot), up)) - 0.16 * smooth(530, 610, up), smooth(0, 0.13, t - armFrom(act)));
  }
  return jointed(o, up, out, at(N.bend, t), at(N.fold, t), right ? 1 : -1);
}
function arms(P: BodyPose, act: BowlingAction, t: number, free: number, carry: number): void {
  const r = act.run, k = act.scale, w = act.style, C = act.curves, m = _m, tR = r.tRelease, tJ = r.tLeap, tL = tR + armsFor(w), ball = P.arms[m > 0 ? 1 : 0], other = P.arms[m > 0 ? 0 : 1];
  turned(_bend[0], _bend[1], _bend[2], _h); turned(_bend[3], _bend[4], _bend[5], _q);
  const [a, b, c, d] = _h, [x, y, z, q] = _q; _chest[0] = d * x + a * q + b * z - c * y; _chest[1] = d * y - a * z + b * q + c * x; _chest[2] = d * z + a * y - b * x + c * q; _chest[3] = d * q - a * x - b * y - c * z;
  // how much of the bowling there is in the arms, and how far they have come out of the stand at the mark
  const after = 1 - smooth(tL + 0.02, tL + 0.66, t), rest = t < tJ ? 1 - smooth(0, 0.45, t) : smooth(tR + w.ease - 0.3, tR + w.ease + 0.3, t), both = carry * (w.clasp >= 1 ? 1 - smooth(tJ, tJ + 0.1, t) : 1 - smooth(tJ * w.clasp * 0.6 + 0.12, tJ * w.clasp + 0.6, t));
  for (let i = 0; i < 2; i++) {
    const right = i === 0, o = _a1, A = right ? ball : other, side = right ? 1 : -1, N = right ? C.ball : C.other, up = goesUp(act, right), g = t < tJ ? smooth(up, up + risesIn(w) - 0.08, t) : after;
    if (g < 1) {
      if (free <= 0 && rest <= 0) runner(act, t);
      swung(o, right, w, right && t < tJ ? w.quiet : 0, t < tJ ? 0 : w.dangle);
      if (rest > 0) blend(o, jointed(_a2, 176, 0.13 * side, 24, 20, side), rest);
      if (both > 0) held(o, both, right, w, smooth(0, Math.max(0.01, w.hold[3] * tJ), t), P.pz, k);
    }
    if (g > 0) blend(o, thrown(_a2, act, t, right), g);
    hand(A, act, t, o, right, g, both, lerp(right && t < tR ? HOLDS : LOOSE, at(N.grip, t), right && t < tR ? 1 : g));
  }
}

// ---- hands ---------------------------------------------------------------------------------------------------------

/** How far a hand is closed that has nothing to do, and one with the ball in it: the first two fingers over the top, the thumb at its side, and light between the ball and the palm. */
const LOOSE = 0.05, HOLDS = 0.17;
/** a hand at the end of a swinging arm is laid back a little, and its thumb is turned in, deg */ const HANGS = -9, RESTS = 24, CUPS = -26;
/** What a wrist can do, deg: towards the palm, laid back, towards the thumb, towards the little finger, the forearm turned either way before the shoulder has to help, and by how much that can. */
const FLEX = 72, BACK = 66, THUMB = 18, LITTLE = 32, TURNS = 68, SHARE = 44;
/** Seconds by which a loose hand is behind its forearm. */ const TRAILS = 0.03;
/** Goes no further than `most`, and slows down before it gets there. */
const within = (x: number, most: number): number => { const s = most * 0.75, a = Math.abs(x); return a <= s ? x : Math.sign(x) * (s + (most - s) * (1 - Math.exp((s - a) / (most - s)))); };
/** Axes of a forearm in his own frame, as the skeleton will have them (right, up, back): x, y towards the elbow, z away from the fold; and how far the elbow is bent. */
const _f = new Float64Array(9); let elbowBend = 0;
function forearm(o: Reach): Float64Array {
  const n = Math.hypot(o.f, o.l, o.z) || 1, d = clamp(n, 0.2, 0.998), x = o.l / n, y = o.z / n, z = -o.f / n, dot = o.el * x + o.ez * y - o.ef * z;
  let ex = o.el - dot * x, ey = o.ez - dot * y, ez = -o.ef - dot * z; const e = 1 / Math.max(1e-6, Math.hypot(ex, ey, ez)); ex *= e; ey *= e; ez *= e;
  const U = UARM / ARM, L = 1 - U, ca = clamp((U * U + d * d - L * L) / (2 * U * d), -1, 1), sa = Math.sqrt(1 - ca * ca), ux = x * ca + ex * sa, uy = y * ca + ey * sa, uz = z * ca + ez * sa, fx = (x * d - ux * U) / L, fy = (y * d - uy * U) / L, fz = (z * d - uz * U) / L;
  const c = fx * ux + fy * uy + fz * uz; elbowBend = Math.acos(clamp(c, -1, 1));
  // z is away from the fold, square to the upper arm; x is the hinge, y x z
  let zx = c * ux - fx, zy = c * uy - fy, zz = c * uz - fz; const s = 1 / Math.max(1e-6, Math.hypot(zx, zy, zz)); zx *= s; zy *= s; zz *= s;
  const F = _f, hx = -uy * zz + uz * zy, hy = -uz * zx + ux * zz, hz = -ux * zy + uy * zx;
  F[0] = hx; F[1] = hy; F[2] = hz; F[3] = -fx; F[4] = -fy; F[5] = -fz; F[6] = hz * fy - hy * fz; F[7] = hx * fz - hz * fx; F[8] = hy * fx - hx * fy;
  return F;
}
/**
 * The hand on the end of an arm. Everything is said from its own forearm, as a doctor would: turned palm down, bent
 * towards the palm, bent towards the thumb. So it never does what a wrist cannot, whatever the arm is doing. The forearm
 * leads and a loose hand comes after it; about the release the wrist is laid back, comes through behind the ball and
 * goes over the top of it, while the palm faces the way his style wants it.
 */
function hand(A: ArmPose, act: BowlingAction, t: number, o: Reach, right: boolean, g: number, both: number, grip: number): void {
  const w = act.style, tR = act.run.tRelease, N = right ? act.curves.ball : act.curves.other, s = right ? 1 : -1, F = forearm(o);
  // with both hands on the ball the palms look at each other and a little up
  let turn = lerp(lerp(RESTS, CUPS, both), at(N.turn, t), g), flex = lerp(HANGS * (1 - both), at(N.flex, t), g), dev = 0;
  if (g > 0) {
    // where the forearm was a moment ago, seen from where it is now
    const hx = F[0], hy = F[1], hz = F[2], yx = F[3], yy = F[4], yz = F[5], zx = F[6], zy = F[7], zz = F[8], bend = elbowBend;
    forearm(thrown(_a2, act, t - TRAILS, right));
    const px = -(F[3] * hx + F[4] * hy + F[5] * hz), py = -(F[3] * yx + F[4] * yy + F[5] * yz), pz = -(F[3] * zx + F[4] * zy + F[5] * zz), loose = g * (right && t < tR ? 0.35 : 0.6), r = Math.hypot(px, pz), a = r > 1e-6 ? (within(Math.atan2(r, -py) / DEG, 60) * loose) / r : 0;
    F[0] = hx; F[1] = hy; F[2] = hz; F[3] = yx; F[4] = yy; F[5] = yz; F[6] = zx; F[7] = zy; F[8] = zz; elbowBend = bend;
    flex -= s * px * a; dev -= pz * a;
  }
  const on = right && t >= armFrom(act) && t < tR + 0.3 ? smooth(195, 290, armAngle(act, t)) * (1 - smooth(tR + 0.12, tR + 0.28, t)) : 0;
  if (on > 0) {
    const q = armAngle(act, t) * DEG, p = w.palm, faces = (t < tR ? lerp(p[0], p[1], smooth(tR - 0.09, tR, t)) : lerp(p[1], p[2], smooth(tR, tR + 0.09, t))) * DEG;
    // behind the ball, or turned to his head or away from it: how far is that from where the forearm has it
    const f = Math.cos(q) * Math.cos(faces), l = Math.sin(faces), u = -Math.sin(q) * Math.cos(faces), want = Math.atan2(l * F[6] + u * F[7] - f * F[8], -(l * F[0] + u * F[1] - f * F[2])) / DEG;
    // counted from the side it is turned to: a leg spinner's comes from so far round that it would otherwise flip over
    const mid = faces / DEG / 2;
    turn = lerp(turn, mid + wrapAngle((want - mid) * DEG) / DEG, on);
    flex = lerp(flex, lerp(-w.cock, w.flick, smooth(tR - 0.045, tR + 0.075, t)) / DEG, on * 0.8);
  }
  // what the forearm cannot turn, the shoulder does: the elbow goes round the line of the arm, which hardly shows while it is straight
  const most = within(turn, TURNS), spare = within(turn - most, SHARE) * (1 - smooth(0.35, 0.8, elbowBend));
  if (Math.abs(spare) > 0.1) {
    const n = 1 / (Math.hypot(o.f, o.l, o.z) || 1), a = s * spare * DEG, c = Math.cos(a), i = Math.sin(a), x = o.f * n, y = o.l * n, z = o.z * n, d = (o.ef * x + o.el * y + o.ez * z) * (1 - c), ef = o.ef, el = o.el, ez = o.ez;
    o.ef = ef * c + (y * ez - z * el) * i + x * d; o.el = el * c + (z * ef - x * ez) * i + y * d; o.ez = ez * c + (x * el - y * ef) * i + z * d;
    forearm(o);
  }
  point(A, o.f, o.l, o.z, clamp(Math.hypot(o.f, o.l, o.z), 0.2, 0.998), o.ef, o.el, o.ez, grip);
  // fingers and palm: bent at the wrist the shortest way, then turned with the forearm
  const fl = (flex > 0 ? within(flex, FLEX) : within(flex, BACK)) * DEG, dv = (dev > 0 ? within(dev, THUMB) : within(dev, LITTLE)) * DEG, th = s * most * DEG;
  const dx = -s * Math.sin(fl) * Math.cos(dv), dy = -Math.cos(fl) * Math.cos(dv), dz = -Math.sin(dv), kx = -dz, kz = dx, c = -dy, j = (-s * kx) / (1 + c), nx = -s * c + kx * j, ny = -s * kz, nz = kz * j, ct = Math.cos(th), st = Math.sin(th);
  const ax = dx * ct + dz * st, az = -dx * st + dz * ct, bx = nx * ct + nz * st, bz = -nx * st + nz * ct, m = _m;
  const fl1 = F[0] * ax + F[3] * dy + F[6] * az, fz1 = F[1] * ax + F[4] * dy + F[7] * az, ff1 = -(F[2] * ax + F[5] * dy + F[8] * az), nl1 = F[0] * bx + F[3] * ny + F[6] * bz, nz1 = F[1] * bx + F[4] * ny + F[7] * bz, nf1 = -(F[2] * bx + F[5] * ny + F[8] * bz);
  orientHand(A, ff1 * _c + fl1 * m * _s, ff1 * _s - fl1 * m * _c, fz1, nf1 * _c + nl1 * m * _s, nf1 * _s - nl1 * m * _c, nz1);
}
/** The ball in both hands in front of him: by the belt as he sets off, and from there (`u`) wherever he likes to carry it. */
function held(o: Reach, g: number, right: boolean, w: ActionStyle, u: number, hip: number, k: number): void {
  const n = ARM * k, d = right ? 1 : -1, [ahead, up, wide] = w.hold, f = lerp(0.3, ahead, u), z = lerp(1.08, up, u);
  // the shoulders turn as he runs, and the hands stay together: what the one gives the other takes
  spun(_chest, d * 0.2 * k, 0, 0, _v);
  _a2.f = (f * k + 0.02 + _v[2] * u) / n; _a2.l = (d * 0.066 - lerp(d * 0.2 * k, _v[0], u)) / n; _a2.z = (z * k - (lerp(hip, 0.94 * k, 0.75 * u) + 0.45 * k)) / n; _a2.ef = lerp(-0.5, -0.3, u); _a2.el = d * lerp(1, 0.55 + 0.55 * wide, u); _a2.ez = lerp(-0.5, -0.9 + 0.45 * wide, u);
  blend(o, _a2, g);
}

/** When he can best break off after `t`: with the next foot down, if that is about to happen, for a foot on its way to the ground cannot turn back. */
export function breaksOff(act: BowlingAction, t: number): number {
  const next = act.falls.find((f) => f.on > t);
  return next && next.on < t + 0.25 ? next.on + 0.02 : t;
}
/** Where a ball touches the first two fingers, from the wrist, by how far the hand is closed: out of the palm, along the fingers, towards the thumb. As they open it rolls up to their tips, and off. */
const HELD: readonly (readonly [number, number, number, number])[] = [[-0.08, 0.068, 0.111, 0.03], [0, 0.078, 0.104, 0.035], [0.17, 0.069, 0.082, 0.038], [0.26, 0.079, 0.075, 0.044], [0.5, 0.081, 0.107, 0.044], [0.75, 0.069, 0.103, 0.042]];
/** Centre of the ball in the bowling hand. */
export function ballInHand(r: Rig, arm: 'left' | 'right', out: Vec3): Vec3 {
  const s = arm === 'right' ? 1 : 0, q = (s ? B.MID_R : B.MID_L) * 4, g = clamp((2 * Math.atan2(Math.hypot(r.lq[q], r.lq[q + 1], r.lq[q + 2]), Math.abs(r.lq[q + 3])) - 0.2) / 1.15, HELD[0][0], 0.75);
  let i = 1; while (i < HELD.length - 1 && HELD[i][0] < g) i++;
  const a = HELD[i - 1], b = HELD[i], u = clamp01((g - a[0]) / (b[0] - a[0])), x = lerp(a[1], b[1], u);
  return jointAt(r, s ? B.HAND_R : B.HAND_L, out, s ? -x : x, -lerp(a[2], b[2], u), -lerp(a[3], b[3], u));
}
/** How the ball lies in it: the seam runs along the first two fingers of a seamer and across those of a spinner. Local x is the normal of the seam. */
export function seamInHand(r: Rig, arm: 'left' | 'right', spin: boolean, out: Quat): void {
  const b = arm === 'right' ? B.HAND_R : B.HAND_L, o = jointAt(r, b, _o, 0, 0, 0), f = jointAt(r, b, _x, 0, -1, 0), c = jointAt(r, b, _y, 0, 0, 1);
  for (let i = 0; i < 3; i++) { f[i] = (f[i] - o[i]) / r.scale; c[i] = (c[i] - o[i]) / r.scale; }
  const x = spin ? f : c, y = spin ? c : f, zx = x[1] * y[2] - x[2] * y[1], zy = x[2] * y[0] - x[0] * y[2], zz = x[0] * y[1] - x[1] * y[0];
  // from three axes to a quaternion
  const t = x[0] + y[1] + zz;
  if (t > 0) { out[0] = y[2] - zy; out[1] = zx - x[2]; out[2] = x[1] - y[0]; out[3] = 1 + t; }
  else if (x[0] > y[1] && x[0] > zz) { out[0] = 1 + x[0] - y[1] - zz; out[1] = x[1] + y[0]; out[2] = zx + x[2]; out[3] = y[2] - zy; }
  else if (y[1] > zz) { out[0] = x[1] + y[0]; out[1] = 1 + y[1] - x[0] - zz; out[2] = y[2] + zy; out[3] = zx - x[2]; }
  else { out[0] = zx + x[2]; out[1] = y[2] + zy; out[2] = 1 + zz - x[0] - y[1]; out[3] = x[1] - y[0]; }
  const l = Math.hypot(out[0], out[1], out[2], out[3]); for (let i = 0; i < 4; i++) out[i] /= l;
}
const _o: Vec3 = [0, 0, 0], _x: Vec3 = [0, 0, 0], _y: Vec3 = [0, 0, 0];
