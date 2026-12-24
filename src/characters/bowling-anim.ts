// The bowler: walk to the mark, run-up, gather and bound, delivery stride, release, follow-through.
//
// The run is a schedule of footfalls worked back from the crease, so feet never slide and the back foot, the front foot
// and the release all happen exactly when the plan in cricket-bowling.ts says. The body is carried over the feet: up
// ballistically in the bound, down on to the back leg, up again over the braced front one. Hips, shoulders and arm fire
// one after the other; the arm is timed to put the hand at the planned release point. What one bowler does differently
// from the next is all in bowling-style.ts.
//
// Everything here is written for a right-armer in his own frame: `a` metres along the run from the bowler's stumps
// towards the striker, `l` to his right, z up; turns are positive to his left. A left-armer is the mirror image.
import { DEG, TAU, clamp, clamp01, lerp, smooth } from '../core/math.ts';
import type { Quat, Vec3 } from '../core/math.ts';
import { PITCH } from '../physics/cricket-ball.ts';
import { planRunUp } from '../physics/cricket-bowling.ts';
import type { BowlerProfile, RunUp, Side } from '../physics/cricket-bowling.ts';
import { approachOf, styleOf } from './bowling-style.ts';
import type { ActionStyle } from './bowling-style.ts';
import { ease1 } from './motion-body.ts';
import { ARM, B, FARM, FIST, HIP_H, PALM, UARM, aimArm, jointAt, makeBodyPose, makeRig, orientHand, setFoot, shortfall, solveRig } from './skeleton.ts';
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
/** A place that moves: forward, right, up. */
type Way = readonly [Curve, Curve, Curve];
const wayOf = (keys: readonly (readonly [number, number, number, number])[]): Way => [curveOf(keys.map((k): Key => [k[0], k[1]])), curveOf(keys.map((k): Key => [k[0], k[2]])), curveOf(keys.map((k): Key => [k[0], k[3]]))];

// ---------------------------------------------------------------------------------------------------------------------
// The plan

interface Fall {
  left: boolean; a: number; l: number; on: number; off: number; v: number; kind: 'run' | 'jump' | 'back' | 'front' | 'follow' | 'stand';
  /** way the foot points, + to his left, and how far it turns on its ball before it leaves the ground */ h: number; turn: number;
  /** path of its own on the way here: place and height, how far the heel is up, and where it ends */ way?: { path: Way; heel: Curve; a: number };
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
  /** middle of every stance, for the rhythm of arms and hips: time, and half cycles completed */ beats: (readonly [number, number])[];
  /** how far the hips come down for the length of the stride, sampled over the action */ give: Float32Array;
}
interface Curves {
  /** body: along, across, up, heading */ a: Curve; l: Curve; z: Curve; yaw: Curve;
  /** hips, then shoulders, degrees: tipped forward, tipped to the right, turned to the left */ hf: Curve; hs: Curve; ht: Curve; cf: Curve; cs: Curve; ct: Curve;
  /** hands from the shoulders in arm's lengths: the ball in the gather, the other arm all through */ load: Way; lead: Way;
}

/** metres from the bowler's stumps, towards the striker, to the pitch frame */
const toX = (a: number): number => PITCH.length - a;
/** gravity decides how high a leap of a given length in time goes */ const G = 9.81;
/** Seconds from one foot to the next at a speed, and the share of that a foot is on the ground. */
const stepTime = (v: number): number => (v < 2.6 ? lerp(0.6, 0.35, smooth(0.5, 2.6, v)) : lerp(0.35, 0.255, clamp01((v - 2.6) / 4)));
const contact = (v: number): number => (v < 3 ? lerp(1.2, 0.72, smooth(1.4, 3, v)) : lerp(0.72, 0.44, smooth(3, 6.8, v)));
/** Share of a stance gone when the hips are over the foot: a runner lands with it nearly under him and leaves it far behind. */
const under = (v: number): number => lerp(0.5, 0.34, smooth(2.2, 5.5, v));
/** Height of a bowler for whom this is the natural release point. */
const heightFor = (b: BowlerProfile): number => (b.releaseZ - (b.style === 'pace' ? 1.03 : 0.92)) / 0.62;

export function planAction(profile: BowlerProfile, side: Side, wide = 0, over = 0, scale = heightFor(profile) / 1.79): BowlingAction {
  const style = styleOf(profile), run = planRunUp(profile, side, wide, approachOf(style)), pace = profile.style === 'pace';
  const act: BowlingAction = {
    run, profile, side, style, scale: clamp(scale, 0.9, 1.18), over, falls: [], start: [0, 0, 0], end: [0, 0, 0],
    ahead: 0, aside: 0, lean: style.over, slot: style.slot, low: 0, past: 14 + style.reach * 95, curves: {} as Curves, beats: [], give: new Float32Array(0),
  };
  const m = profile.arm === 'left' ? -1 : 1, P = makeBodyPose(), r = makeRig(act.scale), h: Vec3 = [0, 0, 0];
  // Bring the solved hand to the planned release point. Along and across, the body simply moves. Height comes from what a
  // real bowler has to give: a taller point needs a straighter back and a higher arm, a lower one more of both, and knee.
  let up = strides(act);
  for (let i = 0; i < 16; i++) {
    // where he passes the umpire depends on how far across he has to be
    if (i === 3) up = strides(act);
    shape(act, up);
    giveWay(act, P, run.tBackFoot - 0.05, run.tRelease + 0.1);
    bowlingPose(P, act, run.tRelease, 0);
    solveRig(P, r);
    ballInHand(r, profile.arm, h);
    const short = run.release[2] - h[2];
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

interface Approaching { falls: Fall[]; along: (t: number) => number; speed: (t: number) => number; /** where the back foot comes down */ back: number }
/** The footfalls of the run-up, up to the last push into the bound. */
function strides(act: BowlingAction): Approaching {
  const { run, style: w, scale: k } = act, tJ = run.tLeap, share = (t: number): number => ease1(w.build, clamp01(t / tJ)), n = 400, sum = new Float64Array(n + 1);
  for (let i = 1; i <= n; i++) sum[i] = sum[i - 1] + (share((i / n) * tJ) + share(((i - 1) / n) * tJ)) * 0.5 * (tJ / n);
  const speed = (t: number): number => run.speed * share(t), gone = (t: number): number => { const u = clamp01(t / tJ) * n, i = Math.min(n - 1, Math.floor(u)); return run.speed * lerp(sum[i], sum[i + 1], u - i); };
  // the front foot lands with some of it behind the popping crease, the back foot a delivery stride behind that, and he
  // takes off as far from there as the leap carries him
  const back = PITCH.popping - 0.07 - w.stride * k, hipJ = back - backOf(w) * k - run.speed * 0.95 * (run.tBackFoot - tJ), along = (t: number): number => hipJ - (gone(tJ) - gone(t));
  // backwards from the take-off: when each foot comes down
  const last = lerp(0.2, 0.14, smooth(3, 5, run.speed)), on = [tJ - last];
  for (let t = on[0]; ;) {
    const v = speed(t), early = 1 - 0.38 * w.patter * (1 - smooth(0.1, 0.42, t / tJ)), d = stepTime(v) * lerp(1, w.step, smooth(2.5, 5, v)) * early;
    if (t - d < 0.36) break;
    t -= d; on.push(t);
  }
  // squeezed a little so that the first foot has the time it takes to set off
  const spare = (on[on.length - 1] - 0.46) / Math.max(1, on.length - 1), falls: Fall[] = [], line = lineOf(act, hipJ);
  for (let i = 0; i < on.length; i++) on[i] -= spare * i;
  on.forEach((t, i) => {
    const v = speed(t), stay = i ? (on[i - 1] - t) * contact(v) : last, a = i ? along(t + stay * under(v)) + 0.02 : along(tJ - last * 0.46), left = i % 2 === 0, d = left ? -1 : 1;
    falls.push({ left, a, l: line(a) + d * lerp(0.075, 0.045, smooth(1.5, 5, v)) * k, on: t, off: t + stay, v, kind: i ? 'run' : 'jump', h: -0.05 * d, turn: 0 });
  });
  // standing at the mark: one foot carries him while the other takes the first step
  const [one, two] = [falls[falls.length - 1], falls[falls.length - 2]], a0 = along(0);
  for (const [f, a, away, v] of [[one, a0 - 0.1, Math.max(0.05, one.on - 0.4), 0], [two, a0 + 0.08, clamp(two.on - 0.3, one.on - 0.02, one.on + 0.12), 0.4]] as const) {
    // no foot is left behind further than a leg can trail
    let off = away; while (off > 0.05 && along(off) > a + 0.4 * k) off -= 0.01;
    falls.push({ left: f.left, a, l: line(a0) + (f.left ? -0.1 : 0.1) * k, on: -1e9, off, v, kind: 'stand', h: f.left ? 0.12 : -0.12, turn: 0 });
  }
  return { falls: falls.reverse(), along, speed, back };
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

/** Everything that depends on where the hand is wanted. */
function shape(act: BowlingAction, up: Approaching): void {
  const { run: r, style: w, scale: k } = act, tJ = r.tLeap, tB = r.tBackFoot, tF = r.tFrontFoot, tR = r.tRelease, T = tB - tJ, D = tF - tB, v = r.speed, aJ = up.along(tJ), line = lineOf(act, aJ);
  const out = line(-99) < line(0) ? -1 : 1, aB = up.back, aF = aB + w.stride * k, lB = line(aB), lF = act.run.release[1] * (act.profile.arm === 'left' ? -1 : 1) + w.closed * k, tL = tR + w.land, tZ = tR + w.ease;
  // ---- the body along the ground: slowest over the braced front leg, and then no faster again
  const vR = v * w.keep, hipB = aB - backOf(w) * k, hipR = aF + act.ahead - 0.03 * k, a: Key[] = [];
  const gone = (s: number): number => { const u = clamp01(s / w.ease); return vR * w.ease * (u - u * u * u + 0.5 * u ** 4); }, left = (s: number): number => { const u = clamp01(s / w.ease); return vR * (1 - 3 * u * u + 2 * u * u * u); };
  for (let t = 0; t < tJ - 0.04; t += 0.1) a.push([t, up.along(t), up.speed(t)]);
  a.push([tJ, up.along(tJ), v * 0.96], [tB, hipB, v * 0.95], [tF, lerp(aB, aF, 0.64), v * 0.8], [tR, hipR, vR]);
  for (let s = 0.1; s < w.ease + 0.09; s += 0.1) a.push([tR + Math.min(s, w.ease), hipR + gone(s), left(s)]);
  const A = curveOf(a), along = (t: number): number => at(A, t);
  // ---- the body across, and the way it faces. Afterwards he runs off the pitch, away from the middle of it
  const xZ = along(1e9), drift = (x: number): number => lF + out * 1.15 * w.veer * smooth(aF - 0.2, aF + 4.6, x), lZ = drift(xZ);
  const across: Key[] = [], yaw: Key[] = [], bearing = (f: (x: number) => number, x: number): number => (f(x + 0.05) - f(x - 0.05)) / 0.1, inward = (lB - line(aJ)) / (hipB - aJ);
  for (let t = 0; t < tJ - 0.05; t += 0.1) { const x = up.along(t), s = bearing(line, x); across.push([t, line(x), s * up.speed(t)]); yaw.push([t, -Math.atan(s)]); }
  across.push([tJ, line(aJ), (lB - line(aJ)) / T], [tB, lB, (lB - line(aJ)) / T], [tF, lerp(lB, lF, 0.6) - 0.03 * k], [tR, lF - 0.02 * k]); yaw.push([tJ, -Math.atan(inward)], [tB, -0.6 * Math.atan(inward)], [tF, 0], [tR + 0.2, 0]);
  for (let s = 0.3; s < w.ease; s += 0.1) { const x = along(tR + s), q = bearing(drift, x); across.push([tR + s, drift(x), q * left(s)]); yaw.push([tR + s, -Math.atan(q)]); }
  across.push([tZ, lZ, 0]); yaw.push([tZ + 0.3, 0]);
  const Y = curveOf(across), mid = (t: number): number => at(Y, t);
  // ---- feet from the gather on
  // the front foot holds until the hips are as far past it as a leg on its toes can follow
  let leave = tR + 0.08;
  while (leave < tR + w.land * 0.8 && along(leave) < aF + 0.54 * k) leave += 0.01;
  // and the back foot goes when he is as far in front of it as he can be without going down for it
  let quit = tF - 0.012;
  while (quit > tB + 0.4 * D && along(quit) > aB + 0.76 * k) quit -= 0.004;
  const falls = up.falls.slice(), jump = falls[falls.length - 1], prior = falls[falls.length - 2], kick = w.kick * k, side = 0.15 * k, tM = lerp(prior.off, tJ, 0.45);
  const turnB = -(w.hips * 0.95 + 8) * DEG, turnF = -(12 + 14 * smooth(55, 80, w.hips)) * DEG;
  falls.push({ left: false, a: aB, l: lB, on: tB, off: quit, v, kind: 'back', h: turnB, turn: -turnB * 0.62, way: { a: aB,
    path: wayOf([[prior.off, prior.a, prior.l, 0], [tM, along(tM) - 0.3 * k, mid(tM) + 0.05 * k, (0.24 + 0.3 * w.knee) * k], [tJ + 0.02, along(tJ) + 0.2 * k, mid(tJ) + 0.04 * k, (0.2 + 0.85 * w.knee) * k], [tJ + 0.55 * T, along(tJ + 0.55 * T) + 0.24 * k, mid(tJ + 0.55 * T) + 0.02 * k, (0.13 + 0.6 * w.knee) * k], [tB, aB, lB, 0]]),
    heel: curveOf([[prior.off, 1.1], [tM, 1.25], [tJ + 0.02, 0.45], [tB - 0.05, 0.35], [tB, 0.3]]) } });
  falls.push({ left: true, a: aF, l: lF, on: tF, off: leave, v: vR, kind: 'front', h: turnF, turn: w.pivot * DEG, way: { a: aF,
    path: wayOf([[jump.off, jump.a, jump.l, 0], [tJ + 0.42 * T, along(tJ + 0.42 * T) - 0.46 * k, mid(tJ + 0.42 * T) - 0.08 * k, (0.3 + 0.1 * w.bounce) * k], [tB, hipB + 0.04 * k, lB - side, (0.26 + 0.62 * w.knee) * k], [tB + 0.42 * D, lerp(hipB, aF, 0.6), lerp(lB, lF, 0.5) - side * 0.6, (0.2 + 0.72 * w.knee) * k], [tB + 0.8 * D, lerp(hipB, aF, 0.94), lF - 0.01, 0.1 * k], [tF, aF, lF, 0]]),
    heel: curveOf([[jump.off, 1.1], [tJ + 0.42 * T, 1.3], [tB, 0.5], [tB + 0.5 * D, 0], [tB + 0.8 * D, -0.3], [tF, HEEL_FIRST]]) } });
  // afterwards the back leg swings through and he runs himself to a stop
  let on = tL, isLeft = false;
  for (let i = 0; i < 9; i++) {
    const vv = left(on - tR);
    if (i > 0 && vv < 0.5) break;
    const d = stepTime(vv), c = Math.max(d * contact(vv), i ? 0 : 0.17), x = along(on + c * 0.5) + (0.03 + 0.03 * vv) * k, f: Fall = { left: isLeft, a: x, l: drift(x) + (isLeft ? -0.085 : 0.085) * k, on, off: on + c, v: vv, kind: 'follow', h: isLeft ? 0.1 : -0.1, turn: 0 };
    if (i === 0) {
      const bx = aB + 0.14 * k, q = w.land;
      f.way = { a: x, path: wayOf([[quit, aB, lB, 0], [tR - 0.01, Math.max(bx + 0.12 * k, along(tR - 0.01) - 0.7 * k), lB + 0.03, 0.03 * k + kick * 0.2], [tR + q * 0.3, lerp(bx, aF, 0.66), lerp(lB, lF, 0.5) + 0.1 * k, 0.06 * k + kick * 0.85], [tR + q * 0.62, lerp(aF, x, 0.42), lerp(lF, f.l, 0.3) + side, 0.12 * k + kick * 0.18], [tR + q * 0.86, lerp(aF, x, 0.87), f.l + 0.03, 0.07 * k], [on, x, f.l, 0]]),
        heel: curveOf([[quit, 1.15], [tR, 1.3], [tR + q * 0.3, 1.25 + 0.5 * w.kick], [tR + q * 0.62, 0.9], [on - 0.04, 0.05], [on, 0]]) };
    }
    falls.push(f);
    on += d; isLeft = !isLeft;
  }
  // the last two steps bring the feet together under him
  const u = falls[falls.length - 1], still = { v: 0, kind: 'stand', turn: 0, off: 1e9 } as const, foot = (left: boolean, by: number, when: number): Fall => ({ ...still, left, a: xZ + by, l: lZ + (left ? -0.13 : 0.13) * k, on: when, h: left ? 0.2 : -0.2 });
  on = Math.max(on, u.on + 0.3);
  falls.push(foot(isLeft, 0.03, on)); u.off = Math.max(u.off, on + 0.05);
  if (Math.abs(u.a - xZ) > 0.12) falls.push(foot(!isLeft, -0.05, u.off + 0.34)); else u.off = 1e9;
  act.falls = falls;
  // ---- up and down: a dip and a push, free flight, the landing taken by the back knee, up over the front leg
  const zB = -0.025 * k, rise = (G * T) / 2 + (zB - 0.012) / T, big = w.leap / 0.3;
  const z = curveOf([[tJ - 0.34, 0, 0], [tJ - 0.12, -0.035 - 0.05 * big, 0], [tJ, 0.012, rise], [tJ + T / 2, 0.012 + (rise * T) / 2 - (G * T * T) / 8, rise - (G * T) / 2], [tB, zB, rise - G * T], [tB + 0.4 * D, (-0.075 - 0.02 * big) * k, 0], [tF, -0.06 * k], [tR, (0.02 - w.give - act.low) * k], [tR + 0.12, 0.01 * k], [tL, -0.055 * k], [tL + 0.45, -0.02 * k], [tZ, 0, 0]]);
  // ---- the trunk
  const { hips, shoulders, round, pivot, tilt, away } = w, fold = Math.max(w.fold, act.lean + 8);
  const cf = curveOf([[0, 3], [0.35, w.lean + 4], [tJ * 0.5, w.lean], [tJ - 0.25, w.lean * 0.7], [tJ, 1], [tB, -away], [tB + 0.55 * D, -away * 0.7], [tF, -away * 0.1], [tR, act.lean, (fold - act.lean) * 5.2], [tR + 0.17, fold, 0], [tR + 0.3, fold * 0.9], [tL + 0.2, fold * 0.45], [tL + 0.6, 10], [tZ, 5], [tZ + 0.5, 2]]);
  const cs = curveOf([[tJ - 0.1, 0], [tB, -2], [tF, -tilt * 0.55], [tR, -tilt], [tR + 0.15, -tilt * 0.8], [tL, -tilt * 0.3], [tL + 0.4, 0]]);
  const ct = curveOf([[tJ - 0.32, 0], [tJ, -shoulders * 0.34], [tB - 0.02, -shoulders], [tB + 0.5 * D, -shoulders * 0.98], [tF, -shoulders * 0.78], [tR, 12], [tR + 0.15, round], [tL - 0.06, round * 0.94], [tL + 0.25, round * 0.36], [tL + 0.6, 4], [tZ, 0]]);
  const hf = curveOf([[0, 1], [0.35, w.lean * 0.5 + 2], [tJ - 0.25, w.lean * 0.4], [tJ, 0], [tB, -away * 0.45], [tF, -2], [tR, act.lean * 0.42], [tR + 0.17, fold * 0.56, 0], [tR + 0.3, fold * 0.52], [tL + 0.2, fold * 0.24], [tL + 0.6, 4], [tZ, 1]]);
  const hs = curveOf([[tJ - 0.1, 0], [tB, 0], [tF, -tilt * 0.2], [tR, -tilt * 0.4], [tR + 0.15, -tilt * 0.28], [tL + 0.2, 0]]);
  const ht = curveOf([[tJ - 0.32, 0], [tJ, -hips * 0.3], [tB, -hips], [tB + 0.4 * D, -hips * 0.86], [tF, -hips * 0.36], [tR, 16], [tR + 0.15, 32 + pivot * 0.4], [tL - 0.06, 28 + pivot * 0.42], [tL + 0.25, 12], [tL + 0.6, 0]]);
  // ---- hands
  const c = w.load, high = w.front, I = w.inside;
  // the ball: by the hip, beside the chin or behind the head, seen from his chest
  const put = (t: number, hip: Vec3, chin: Vec3, head: Vec3): readonly [number, number, number, number] => { const g = Math.min(1, c), b = Math.max(0, c - 1) * 2, of = (i: number): number => lerp(lerp(hip[i], chin[i], g), head[i], b); const f = of(0), l = of(1), z = of(2); return b > 0 ? [t, f, l > 0 ? Math.max(l, Math.sqrt(Math.max(0, 0.27 - f * f - z * z))) : l, z] : [t, Math.max(f, Math.sqrt(Math.max(0, 0.3 - l * l - z * z))), l, z]; };
  const load = wayOf([[tJ - 0.24, 0.42, -0.1, -0.32], put(tJ - 0.02, [0.42, -0.08, -0.5], [0.46, -0.22, -0.06], [0.4, -0.2, 0.05]), put(tJ + 0.42 * T, [0.12, 0.22, -0.8], [0.38, -0.3, 0.26], [-0.12, -0.12, 0.5]), put(tJ + 0.74 * T, [-0.06, 0.26, -0.86], [0.36, 0.06, -0.3], [-0.24, 0.42, 0.06]), [tB + 0.08, 0.05, 0.12, -0.84]]);
  const lead = wayOf([[tJ - 0.24, 0.42, 0.12, -0.32], [tJ - 0.02, 0.46, 0.06 + 0.1 * I, lerp(-0.6, 0.14, high)], [tJ + 0.45 * T, 0.5, -0.02 + 0.5 * I, lerp(-0.7, 0.76, high)], [tB, 0.62, -0.06 + 0.55 * I, lerp(-0.35, 0.74, high)], [tB + 0.5 * D, 0.84, -0.1 + 0.4 * I, lerp(-0.2, 0.46, high)], [tF - 0.005, 0.7, -0.26, -0.06],
    [lerp(tF, tR, 0.5), 0.2, -0.42, -0.42], [tR, -0.14, -0.36, -0.42], [tR + 0.08, -0.5, -0.34, -0.3], [tR + 0.17, -0.76, -0.3, 0.1], [tL - 0.04, -0.66, -0.36, 0.02], [tL + 0.3, -0.2, -0.3, -0.72]]);
  act.curves = { a: A, l: Y, z, yaw: curveOf(yaw), hf, hs, ht, cf, cs, ct, load, lead };
  // number the stances so that left ones are even: consecutive ones are half a cycle apart
  act.beats = [];
  let n = 0;
  for (const f of falls) if (f.on > 0 && f.off < 1e8) { const q = f.left ? 0 : 1; n = act.beats.length ? n + ((q + n) % 2 === 0 ? 2 : 1) : q; act.beats.push([(f.on + f.off) / 2, n]); }
}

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
    const t = i / GIVE, spare = t < act.run.tLeap || t > act.run.tRelease + act.style.land ? 0.04 : 0.006;
    let need = 0;
    bowlingPose(P, act, t, 0);
    for (const s of [0, 1] as const) if (P.feet[s].planted) need = Math.max(need, shortfall(P, s, act.scale) + spare);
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

/** Rhythm of the run: whole numbers at the middle of a left-foot stance, halves in the middle of a right-foot one. */
function rhythm(act: BowlingAction, t: number): number {
  const b = act.beats, n = b.length;
  if (n < 2) return 0;
  let i = 0;
  while (i < n - 2 && b[i + 1][0] <= t) i++;
  return lerp(b[i][1], b[i + 1][1], clamp((t - b[i][0]) / (b[i + 1][0] - b[i][0]), -1, 1.6)) / 2;
}

/** Angle of the bowling arm: 0 straight up, growing as it comes over; released just past the vertical. */
function armAngle(act: BowlingAction, t: number): number {
  const r = act.run, w = act.style, t0 = r.tBackFoot - 0.05, span = r.tRelease - t0, go = 360 + act.past, far = go - w.drop;
  if (t <= t0) return w.drop;
  if (t <= r.tRelease) return w.drop + far * Math.pow((t - t0) / span, w.whip);
  const rest = 158 + 0.6 * w.fold;
  return go + rest * (1 - Math.exp((-(t - r.tRelease) * far * w.whip) / (span * rest)));
}

// ---------------------------------------------------------------------------------------------------------------------
// The pose

/** which way he faces, and the mirror: 1 for a right-armer, -1 for a left-armer */ let _c = -1, _s = 0, _m = 1;
/** An arm pointing somewhere in his own frame: forward, right, up; `len` of its reach; the same for the elbow. */
function point(A: ArmPose, f: number, l: number, z: number, len: number, ef: number, el: number, ez: number, grip: number): void {
  aimArm(A, f * _c + l * _m * _s, f * _s - l * _m * _c, z, len, ef * _c + el * _m * _s, ef * _s - el * _m * _c, ez, grip);
}
/** Moves an arm the part `g` of the way to a hand place given from its shoulder in arm's lengths. */
function blend(A: ArmPose, f: number, l: number, z: number, g: number, ef: number, el: number, ez: number, grip: number): void {
  if (g <= 0) return;
  // aimArm keeps directions of the pitch: back into his own frame
  const x = A.x * A.len, y = A.y * A.len, F = lerp(x * _c + y * _s, f, g), L = lerp((x * _s - y * _c) * _m, l, g), Z = lerp(A.z * A.len, z, g);
  point(A, F, L, Z, clamp(Math.hypot(F, L, Z), 0.26, 0.996), lerp(A.px * _c + A.py * _s, ef, g), lerp((A.px * _s - A.py * _c) * _m, el, g), lerp(A.pz, ez, g), lerp(A.grip, grip, g));
}

/** The bowler at time t of the action (0 = first stride). `carry` 0..1: ball in both hands at the start of the run. */
export function bowlingPose(P: BodyPose, act: BowlingAction, t: number, carry = 1): BodyPose {
  const r = act.run, k = act.scale, w = act.style, C = act.curves, m = _m = act.profile.arm === 'left' ? -1 : 1, tB = r.tBackFoot, tF = r.tFrontFoot, tR = r.tRelease, tJ = r.tLeap, tL = tR + w.land;
  const a = at(C.a, t), v = slope, l = at(C.l, t) + act.aside, yaw = Math.PI + m * at(C.yaw, t);
  _c = Math.cos(yaw); _s = Math.sin(yaw);
  // how much of the ordinary run there is in him: none from the gather until he has landed again
  const free = t < tJ ? 1 - smooth(tJ - 0.26, tJ - 0.02, t) : smooth(tL - 0.05, tL + 0.4, t), run = smooth(1.6, 3.8, v) * free, go = smooth(0.2, 1.2, v) * free, fast = smooth(3.4, 7.2, v), beat = rhythm(act, t) * TAU;
  P.yaw = yaw; P.stretch = 0; P.rush = false; P.blink = 0; P.time = t; P.own = false; P.level = 0.9;
  // his eyes are on the spot he is bowling at, all the way, and then on the man who has to play it
  const seen = smooth(tR + 0.1, tR + 0.4, t);
  P.look = P.gaze = true; P.lx = P.gx = lerp(5, 2, seen); P.ly = P.gy = m * l * 0.4 * (1 - seen); P.lz = P.gz = lerp(lerp(0.6, 0.3, smooth(tB, tR, t)), 0.9, seen);
  legs(P, act, t);
  // hips: carried between the strides, up in the bound, sinking on to the back leg and then over the braced front one
  const u = clamp(t * GIVE, 0, act.give.length - 1.001), i = Math.floor(u), give = act.give.length > 1 ? lerp(act.give[i], act.give[i + 1], u - i) : 0;
  P.px = toX(a); P.py = m * (l - Math.cos(beat) * 0.012 * go);
  P.pz = (HIP_H - 0.03 - 0.022 * run) * k - Math.cos(beat * 2) * lerp(0.012, 0.028, run) * go * k * w.bounce + at(C.z, t) - give;
  // the trunk, with the counter-turn of hips and shoulders in the run
  const sin = Math.sin(beat) * go;
  trunk(P, at(C.hf, t) * DEG, at(C.hs, t) * DEG + Math.cos(beat - 0.25) * 0.05 * go, at(C.ht, t) * DEG - sin * lerp(0.08, 0.16, run),
    at(C.cf, t) * DEG + Math.cos(beat * 2 - 0.6) * 0.018 * run, at(C.cs, t) * DEG + Math.cos(beat - 0.4) * 0.012 * go, at(C.ct, t) * DEG + sin * lerp(0.1, 0.26, run) * w.swing);
  // ---- arms
  const bowl = P.arms[m > 0 ? 1 : 0], other = P.arms[m > 0 ? 0 : 1], both = carry * (1 - smooth(tJ * w.clasp * 0.6 + 0.12, tJ * w.clasp + 0.6, t));
  pump(bowl, true, 0.72, w, beat, run, go, fast, w.quiet); pump(other, false, 0.4, w, beat, run, go, fast, 0);
  if (both > 0) { hold(P, bowl, both, 1, k); hold(P, other, both, -1, k); }
  if (t > tJ - 0.26 && t < tL + 0.8) {
    // the ball: up in the gather, down past the hip, over straight from shoulder height, across the body
    const g = smooth(tJ - 0.26, tJ - 0.02, t) * (1 - smooth(tR + 0.3, tL + 0.5, t)), down = smooth(tJ + 0.5 * (tB - tJ) - 0.02, tB + 0.08, t), phi = armAngle(act, t), q = phi * DEG, top = 360 + act.past;
    // behind him it goes back along the line of the shoulders, over the top in its slot, and then across to the other hip
    // elbows go out to his own sides, down and behind him, whichever way his chest is turned
    const turned = at(C.ct, t) * DEG, fo = Math.sin(turned), lo = Math.cos(turned);
    const slot = Math.sin(act.slot * DEG), back = 0.04 + lo * 0.42 * smooth(190, 250, phi), across = t < tR ? lerp(back, slot, smooth(285, top, phi)) : lerp(slot, -0.82, smooth(top, 540, phi));
    const long = t < tR ? lerp(0.95, 0.995, smooth(w.drop, 262, phi)) : lerp(0.995, 0.84, smooth(tR + 0.05, tR + 0.3, t)), n = long / Math.hypot(1, across);
    // the elbow is behind him as the arm hangs, and has come right round by the time it is on its way up
    const done = smooth(tB - 0.12, tB + 0.07, t), round = Math.PI * done, lr = at(C.load[1], t), lz = at(C.load[2], t), raised = Math.max(0, w.load - 1) * 2, hang = lerp(0.4, 1.2, smooth(0, -0.5, lz));
    // never folded up against his own shoulder
    const near = Math.sqrt(Math.max(0, 0.2 - lr * lr - lz * lz)), ahead = at(C.load[0], t), lf = raised > 0 ? ahead : near + 0.5 * (ahead - near + Math.hypot(ahead - near, 0.16)), out = lerp(1, 0.985 / Math.max(0.3, Math.hypot(lf, lr, lz)), w.stiff * smooth(tJ - 0.02, tJ + 0.1, t));
    blend(bowl, lerp((lf * lo + lr * fo) * out, Math.sin(q) * n, down), lerp((lr * lo - lf * fo) * out, across * n, down), lerp(lz * out, Math.cos(q) * n, down), g, lerp(0.7 * fo - hang * lo, lerp(-Math.sin(round), Math.cos(q) * 0.3, done), down), lerp(0.7 * lo + hang * fo, -Math.cos(round), down), lerp(lerp(hang - 1.4, 0.4, raised), 0, down), lerp(0.75, 0.1, smooth(tR - 0.004, tR + 0.05, t)));
    // the wrist is laid back, goes through behind the ball and drops over the top of it; a spinner's palm turns as well
    const set = smooth(215, 285, phi) * (1 - smooth(tR + 0.14, tR + 0.28, t));
    if (set > 0) {
      const p = w.palm, turn = (t < tR ? lerp(p[0], p[1], smooth(tR - 0.09, tR, t)) : lerp(p[1], p[2], smooth(tR, tR + 0.09, t))) * DEG, e = q + lerp(-w.cock, w.flick, smooth(tR - 0.055, tR + 0.06, t)), h = Math.hypot(1, across);
      const nf = Math.cos(e) * Math.cos(turn), nl = Math.sin(turn), F = Math.sin(e) / h, L = across / h;
      orientHand(bowl, F * _c + L * m * _s, F * _s - L * m * _c, Math.cos(e) / h, nf * _c + nl * m * _s, nf * _s - nl * m * _c, -Math.sin(e) * Math.cos(turn), set);
    }
    // the other arm: up at the target, looked past, then driven down into the ribs and swung up behind
    const g2 = smooth(tJ - 0.26, tJ - 0.02, t) * (1 - smooth(tL - 0.02, tL + 0.55, t)), drive = smooth(tF - 0.06, tR, t);
    const af = at(C.lead[0], t), al = at(C.lead[1], t), az = at(C.lead[2], t), rail = lerp(1, 0.985 / Math.max(0.3, Math.hypot(af, al, az)), w.stiff * smooth(tJ - 0.06, tJ + 0.08, t) * (1 - drive));
    blend(other, af * rail, al * rail, az * rail, g2, lerp(-0.3 * fo, -1, drive), lerp(-0.3 * lo, -0.55, drive), lerp(-1, 0.1, drive), 0.25);
  }
  return P;
}

// ---- legs ----------------------------------------------------------------------------------------------------------

/** the ball of the foot, on which it turns */ const BALL = 0.125;
/** how much of its speed a running foot still has when it comes down */ const STRIKE = 0.4;
/** the front foot comes down heel first, toes up */ const HEEL_FIRST = -0.34;
/** how far the heel is up as a foot leaves the ground */
const leaves = (x: Fall): number => (x.kind === 'stand' ? lerp(0.3, 0.8, smooth(0, 0.4, x.v)) : x.kind === 'back' ? 1.15 : x.kind === 'front' ? 1.05 : lerp(0.75, 1.05, smooth(1.2, 4, x.v)));
/** and as it lands */
const lands = (x: Fall): number => (x.kind === 'front' ? HEEL_FIRST : x.kind === 'back' ? 0.3 : x.kind === 'stand' ? (x.on < 0 ? 0 : 0.1) : x.kind === 'follow' ? 0 : lerp(-0.12, 0.04, smooth(3, 6.5, x.v)));
/** which way it points goes with the line he is running on */
const heading = (act: BowlingAction, x: Fall): number => x.h + (x.kind === 'back' || x.kind === 'front' ? 0 : at(act.curves.yaw, clamp(x.on, 0, 1e6)));

/** The heel comes up slowly and is still on its way as the toe leaves. */
const rolls = (q: number): number => q * q * (2 - q);

function legs(P: BodyPose, act: BowlingAction, t: number): void {
  const w = act.style, k = act.scale, m = _m, ball = BALL * k;
  for (let s = 0; s < 2; s++) {
    const isLeft = s === 0, F = P.feet[m > 0 ? s : 1 - s];
    let cur: Fall | null = null, next: Fall | null = null;
    for (const x of act.falls) { if (x.left !== isLeft) continue; if (x.on <= t) cur = x; else { next = x; break; } }
    if (!cur) continue;
    const h0 = heading(act, cur);
    if (t <= cur.off || !next) {
      const u = clamp01((t - cur.on) / Math.max(0.05, Math.min(cur.off, cur.on + 2) - cur.on)), up = cur.kind === 'back' ? 0.42 : cur.kind === 'front' ? 0.5 : cur.kind === 'stand' ? lerp(0.2, 0.75, smooth(0, 0.4, cur.v)) : 0.36;
      const heel = lands(cur) * (1 - smooth(0, cur.kind === 'front' ? 0.16 : 0.24, u)) + (next && cur.off < 1e8 ? leaves(cur) * rolls(clamp01((u - up) / (1 - up))) : 0);
      // it turns about its ball, never about the heel
      const h = h0 + cur.turn * (cur.kind === 'front' ? smooth(act.run.tRelease - 0.02, cur.off, t) : smooth(up, 1, u));
      setFoot(F, toX(cur.a + (Math.cos(h0) - Math.cos(h)) * ball), m * (cur.l + (Math.sin(h) - Math.sin(h0)) * ball + act.aside), Math.PI + m * h, 0, heel, true);
      continue;
    }
    // it leaves from where it has turned to
    const t0 = Math.max(cur.off, 0), u = clamp01((t - t0) / (next.on - t0)), e = u * u * (3 - 2 * u), hs = h0 + cur.turn, da = (Math.cos(h0) - Math.cos(hs)) * ball, dl = (Math.sin(hs) - Math.sin(h0)) * ball, q = next.way;
    let x: number, l: number, z: number, heel: number;
    if (q) { const fix = 1 - smooth(0, 0.5, u); x = at(q.path[0], t) + da * fix + (next.a - q.a) * smooth(0.25, 0.9, u); l = at(q.path[1], t) + dl * fix; z = at(q.path[2], t); heel = at(q.heel, t); }
    else {
      // heel up towards the seat, knee through, and down under the body: it is still going forward as it strikes, or it would be out ahead of him on a stiff leg
      const vv = Math.max(cur.v, next.v), f = smooth(2.2, 6, vv), high = lerp(0.05, 0.36, smooth(1, 5.8, vv)) * w.knees;
      x = lerp(cur.a + da, next.a, e - STRIKE * f * u * u * (1 - u)) + Math.sin(Math.PI * Math.min(1, u * 1.3)) * 0.16 * f; l = lerp(cur.l + dl, next.l, e); z = Math.pow(u, 1.3) * Math.pow(1 - u, 1.15) * 5.4 * high * k;
      heel = lerp(leaves(cur), lands(next), smooth(0.1, 0.95, u)) + (0.2 + 0.55 * f) * Math.sin(Math.PI * Math.min(1, u / 0.62));
    }
    setFoot(F, toX(x), m * (l + act.aside), Math.PI + m * lerp(hs, heading(act, next), e), z, heel, false);
  }
}

// ---- trunk ---------------------------------------------------------------------------------------------------------

const _h: Quat = [0, 0, 0, 1], _q: Quat = [0, 0, 0, 1], _d: Quat = [0, 0, 0, 1], _e: Vec3 = [0, 0, 0];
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
function trunk(P: BodyPose, hf: number, hs: number, ht: number, cf: number, cs: number, ct: number): void {
  tipped(hf, _m * hs, _m * ht, _h); tipped(cf, _m * cs, _m * ct, _q);
  bends(_h, _e); P.hipYaw = _e[0]; P.hipLean = _e[1]; P.hipBend = _e[2];
  const [a, b, c, d] = _h, [x, y, z, w] = _q;
  _d[0] = d * x - a * w - b * z + c * y; _d[1] = d * y + a * z - b * w - c * x; _d[2] = d * z - a * y + b * x - c * w; _d[3] = d * w + a * x + b * y + c * z;
  bends(_d, _e); P.chestYaw = _e[0]; P.chestLean = _e[1]; P.chestBend = _e[2];
}

// ---- arms in the run -----------------------------------------------------------------------------------------------

/** An arm driving with the run: the one opposite the leading knee is in front, the elbow closing as it comes forward. `still` holds it against the body. */
function pump(A: ArmPose, right: boolean, grip: number, w: ActionStyle, beat: number, run: number, go: number, fast: number, still: number): void {
  const d = right ? 1 : -1, c = -d * Math.sin(beat - 0.18), amp = w.swing * (1 - 0.62 * still) * go, sw = lerp(0.06, lerp(-0.12, 0.1, still), run) + c * lerp(0.34, lerp(0.6, 0.86, fast), run) * amp, elbow = lerp(0.3, w.elbows + 0.35 * still, run) - d * Math.sin(beat - 0.75) * lerp(0.15, 0.32, run) * amp;
  const f = Math.sin(sw) * UARM + Math.sin(sw + elbow) * (FARM + PALM), z = -Math.cos(sw) * UARM - Math.cos(sw + elbow) * (FARM + PALM), l = d * (0.085 - (0.1 * Math.max(0, c) * go + 0.05 * still) * run);
  // the elbow is where the upper arm says, so it can never turn over
  point(A, f, l, z, Math.hypot(f, z, l) / ARM, Math.sin(sw), d * 0.25, -Math.cos(sw), grip);
}
/** The ball in both hands in front of the chest while he sets off. */
function hold(P: BodyPose, A: ArmPose, g: number, d: number, k: number): void {
  const n = ARM * k;
  blend(A, (0.3 * k + 0.02) / n, (d * (0.05 - 0.2 * k)) / n, (1.08 * k - (P.pz + 0.45 * k)) / n, g, -0.5, d, -0.5, 0.7);
}

/** When he can best break off after `t`: with the next foot down, if that is about to happen, for a foot on its way to the ground cannot turn back. */
export function breaksOff(act: BowlingAction, t: number): number {
  const next = act.falls.find((f) => f.on > t);
  return next && next.on < t + 0.16 ? next.on + 0.02 : t;
}
/** Centre of the ball in the bowling hand. */
export function ballInHand(r: Rig, arm: 'left' | 'right', out: Vec3): Vec3 {
  const s = arm === 'right' ? 1 : 0;
  return jointAt(r, s ? B.HAND_R : B.HAND_L, out, s ? -FIST - 0.012 : FIST + 0.012, -PALM - 0.035, -0.006);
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
