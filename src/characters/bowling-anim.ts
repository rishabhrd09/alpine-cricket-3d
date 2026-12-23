// The bowler: walk to the mark, run-up, gather and bound, delivery stride, release, follow-through.
//
// The run is a schedule of footfalls worked back from the crease, so feet never slide and the back foot, the front foot
// and the release all happen exactly when the plan in cricket-bowling.ts says. Hips, shoulders and arm fire one after
// the other over the front leg; the arm is timed to put the hand at the planned release point. How far a bowler turns
// away, how he uses the front leg and what he does afterwards depend on whether he bowls fast, seam-up, off the fingers
// or off the wrist (`Manner`). Written for a right-armer running towards -x; a left-armer is the mirror image.
import { DEG, TAU, clamp, clamp01, lerp, smooth } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { PITCH } from '../physics/cricket-ball.ts';
import { planRunUp } from '../physics/cricket-bowling.ts';
import type { BowlerProfile, RunUp, Side } from '../physics/cricket-bowling.ts';
import { ease1 } from './motion-body.ts';
import { ARM, B, FARM, FIST, HIP_H, PALM, UARM, aimArm, jointAt, makeBodyPose, makeRig, orientHand, reachArm, setFoot, shortfall, solveRig } from './skeleton.ts';
import type { ArmPose, BodyPose, Rig } from './skeleton.ts';

type Track = readonly (readonly [number, number])[];
/** What makes one kind of bowler look different from another. Angles in degrees, lengths in metres. */
interface Manner {
  /** hips and shoulders turned away as the back foot lands: 90 is side-on */ hips: number; shoulders: number;
  /** rise of the hips in the last stride, and of the front knee */ bound: number; knee: number;
  /** trunk past upright at release, and how far it folds afterwards */ lean: number; fold: number;
  /** trunk falling away to the front-arm side at release */ tilt: number;
  /** turn of the front foot on its ball in the follow-through */ pivot: number;
  /** how much further the shoulders come round after release */ round: number;
  /** cock of the wrist before release, and its roll through it */ cock: number;
}
const MANNER: Record<'express' | 'seam' | 'finger' | 'wrist', Manner> = {
  express: { hips: 46, shoulders: 72, bound: 0.2, knee: 0.3, lean: 26, fold: 62, tilt: 27, pivot: 12, round: 62, cock: 0.5 },
  seam: { hips: 60, shoulders: 88, bound: 0.13, knee: 0.18, lean: 21, fold: 50, tilt: 21, pivot: 16, round: 55, cock: 0.35 },
  finger: { hips: 72, shoulders: 96, bound: 0.05, knee: 0.1, lean: 13, fold: 30, tilt: 14, pivot: 62, round: 72, cock: 0.2 },
  wrist: { hips: 78, shoulders: 108, bound: 0.07, knee: 0.12, lean: 15, fold: 36, tilt: 24, pivot: 80, round: 88, cock: -0.7 },
};

interface Fall { left: boolean; a: number; l: number; on: number; off: number; v: number; kind: 'run' | 'jump' | 'back' | 'front' | 'follow' | 'stand' }

export interface BowlingAction {
  run: RunUp;
  profile: BowlerProfile;
  side: Side;
  /** size of the figure: tall bowlers let it go from higher */ scale: number;
  /** foot over the line, metres */ over: number;
  readonly falls: Fall[];
  /** shifts the whole action so the hand meets the release point */ dx: number; dy: number; dz: number;
  /** ground position where the run starts and ends, pitch frame */ start: Vec3; end: Vec3;
  readonly manner: Manner;
  /** body travel: time, place and speed at each stance */ readonly path: (readonly [number, number, number])[];
  /** middle of every running stance, for the rhythm of arms and hips: time, and half cycles completed */ readonly beats: (readonly [number, number])[];
  /** how far the hips come down for the length of the stride, sampled over the action */ give: Float32Array;
  /** angles of the delivery over time */ readonly hipTurn: Track; readonly shoulderTurn: Track; readonly leanBy: [number, number][]; readonly bendBy: Track; readonly sinkBy: Track;
}

/** Distance along the run from the bowler's stumps, towards the striker. */
const toX = (a: number): number => PITCH.length - a;

/** Smooth body travel along the run: position and speed at a time. */
interface Travel { a: number; v: number }

export function planAction(profile: BowlerProfile, side: Side, wide = 0, over = 0): BowlingAction {
  const run = planRunUp(profile, side, wide), scale = clamp(0.97 + (profile.releaseZ - 2.05) * 0.33, 0.94, 1.08), pace = profile.style === 'pace';
  const w = MANNER[pace ? (profile.pace >= 138 ? 'express' : 'seam') : profile.style === 'wrist' ? 'wrist' : 'finger'], tJ = run.tGather + (pace ? 0.05 : 0.1), tB = run.tBackFoot, tF = run.tFrontFoot, tR = run.tRelease;
  const act: BowlingAction = {
    run, profile, side, scale, over, falls: [], dx: 0, dy: 0, dz: 0, start: [0, 0, 0], end: [0, 0, 0], manner: w, path: [], beats: [], give: new Float32Array(0),
    // hips lead: they are half way round when the front foot lands, with the shoulders still held back
    hipTurn: [[tJ - 0.26, 0], [tJ, -w.hips * 0.3], [tB, -w.hips], [tB + (tF - tB) * 0.45, -w.hips * 0.92], [tF, -w.hips * 0.36], [tR, 16], [tR + 0.15, 34 + w.pivot * 0.3], [tR + 0.42, 26 + w.pivot * 0.25], [tR + 0.8, 6], [tR + 1.1, 0]],
    shoulderTurn: [[tJ - 0.26, 0], [tJ, -w.shoulders * 0.34], [tB, -w.shoulders], [tB + (tF - tB) * 0.6, -w.shoulders * 0.99], [tF, -w.shoulders * 0.8], [tR, 10], [tR + 0.14, w.round], [tR + 0.36, w.round * 0.9], [tR + 0.8, 12], [tR + 1.2, 0]],
    leanBy: [[0, 5], [0.5, pace ? 15 : 8], [tJ * 0.6, pace ? 12 : 7], [tJ - 0.2, pace ? 8 : 5], [tJ, 0], [tB, pace ? -14 : -8], [tF, pace ? -6 : -4], [tR, w.lean], [tR + 0.17, w.fold], [tR + 0.34, w.fold * 0.86], [tR + 0.75, w.fold * 0.35], [tR + 1.3, 5]],
    bendBy: [[tB - 0.14, 0], [tB, 10], [tF, 3], [tR, -w.tilt], [tR + 0.2, -w.tilt * 0.6], [tR + 0.7, 0]],
    // down over the back leg, up over the braced front one, and a knee that gives in the strides afterwards
    sinkBy: [[tJ - 0.18, 0], [tJ - 0.05, 0.05], [tJ, 0], [tB, 0.015], [tB + 0.07, 0.085], [tF, 0.05], [tR, 0.0], [tR + 0.2, 0.045], [tR + 0.45, 0.05], [tR + 1.0, 0.01], [tR + 1.4, 0]],
  };
  const m = profile.arm === 'left' ? -1 : 1, f = act.falls;
  // the front foot lands with some of it behind the popping crease, the back foot a delivery stride behind that
  const aF = PITCH.popping - 0.1 + over, stride = pace ? 1.02 * scale : 0.8 * scale, aB = aF - stride;
  // lateral: the hand passes over a line outside the front foot
  const lane = run.release[1] * m, lB = lane + 0.36, lF = lane + 0.3;
  const jump = pace ? 1.75 : 0.95, tJump = run.tGather + (pace ? 0.05 : 0.1);
  f.push({ left: false, a: aB, l: lB, on: run.tBackFoot, off: run.tFrontFoot + 0.035, v: run.speed * 0.6, kind: 'back' });
  f.push({ left: true, a: aF, l: lF, on: run.tFrontFoot, off: run.tRelease + 0.2, v: 1.5, kind: 'front' });
  // backwards through the run-up from the take-off, strides shortening to a walk at the start
  let a = aB - jump, t = tJump, left = true, v = run.speed;
  f.push({ left, a, l: lB + 0.02, on: t - 0.13, off: t, v, kind: 'jump' });
  t -= 0.13;
  const total = run.length;
  while (t > 0.05) {
    const u = clamp01((aB - jump - a) / total);
    v = run.speed * Math.max(0.3, 1 - Math.pow(u, 1.6) * 0.75);
    const dur = lerp(0.24, 0.4, 1 - v / run.speed);
    left = !left; a -= v * dur; t -= dur;
    const lat = lB + (profile.style === 'pace' ? 0.5 : 0.35) * smooth(1, 9, aB - a);
    f.push({ left, a, l: lat, on: t, off: t + clamp(0.62 / (v + 1.2), 0.1, 0.4), v, kind: 'run' });
  }
  const first = f[f.length - 1];
  first.on = -1e9; first.off = Math.max(0.06, first.off); first.kind = 'stand';
  // he starts from a standstill: only as far behind the first stride as he can push off in the time it takes
  const lead = f[f.length - 2]; first.a = Math.max(first.a, lead.a - 0.5 * lead.v * Math.max(0.05, (lead.on + lead.off) / 2));
  f.push({ left: !first.left, a: first.a - 0.05, l: first.l, on: -1e9, off: 0.03, v: 0, kind: 'stand' });
  // follow-through: long decelerating strides, running off the danger area
  let fa = aF, ft = run.tRelease + 0.16, fv = run.speed * 0.72, fl = lF, side2 = false;
  const n = pace ? 5 : 3, away = side === 'over' ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const u = (i + 1) / n, len = lerp(pace ? 1.55 : 1.0, 0.35, u) * scale;
    fa += len; fl += away * 0.28 * smooth(0, 1, u); ft += lerp(0.26, 0.42, u); fv *= 0.66;
    f.push({ left: side2, a: fa, l: fl, on: ft, off: i === n - 1 ? 1e9 : ft + lerp(0.16, 0.36, u), v: fv, kind: 'follow' });
    side2 = !side2;
  }
  f.push({ left: side2, a: fa + 0.02, l: fl, on: ft + 0.36, off: 1e9, v: 0, kind: 'follow' });
  f.sort((p, q) => p.on - q.on);
  act.run.tEnd = ft + 0.7;
  layPath(act);
  // Bring the solved hand to the planned release point. What a braced leg cannot give in height the back has to: the
  // taller the point, the more upright he is as he lets go.
  const P = makeBodyPose(), r = makeRig(scale), h: Vec3 = [0, 0, 0], upright = act.leanBy.findIndex((x) => x[0] === run.tRelease);
  for (let i = 0; i < 7; i++) {
    if (i % 2 === 0) giveWay(act, P, run.tBackFoot, run.tRelease + 0.3);
    bowlingPose(P, act, run.tRelease, 0);
    solveRig(P, r);
    ballInHand(r, profile.arm, h);
    const short = run.release[2] - h[2];
    act.dx += run.release[0] - h[0]; act.dy += run.release[1] - h[1]; act.dz = clamp(act.dz + short, -0.12, 0.03);
    if (short > 0.012 && act.dz > 0.029 && i < 5) act.leanBy[upright][1] = Math.max(pace ? 14 : 10, act.leanBy[upright][1] - short * 110);
  }
  giveWay(act, P, 0, run.tEnd);
  // one at a time: travel() hands back the same object every call
  act.start = [toX(travel(act, 0).a) + act.dx, m * lateral(act, 0), 0]; act.end = [toX(travel(act, act.run.tEnd).a) + act.dx, m * lateral(act, act.run.tEnd), 0];
  return act;
}

/** Samples a second of how far the hips give, and how quickly they go down and come up again, m/s. */
const GIVE = 60, DOWN = 1.3, UP = 0.8;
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
    let need = 0;
    bowlingPose(P, act, i / GIVE, 0);
    for (const s of [0, 1] as const) if (P.feet[s].planted) need = Math.max(need, shortfall(P, s, act.scale) + 0.006);
    g[i] = need;
  }
  for (let i = b - 1; i >= a; i--) g[i] = Math.max(g[i], g[i + 1] - DOWN / GIVE);
  for (let i = a + 1; i <= b; i++) g[i] = Math.max(g[i], g[i - 1] - UP / GIVE);
  // no corners
  for (let k = 0; k < 2; k++) { let was = g[a]; for (let i = a + 1; i < b; i++) { const x = g[i]; g[i] = Math.max(x, (was + 2 * x + g[i + 1]) / 4); was = x; } }
}
const _tr: Travel = { a: 0, v: 0 };
/** Where the body is at each stance: carried along between the footfalls, slowest over the braced front leg. */
function layPath(act: BowlingAction): void {
  const f = act.falls, r = act.run, k: [number, number, number][] = [], back = f.find((x) => x.kind === 'back') as Fall, front = f.find((x) => x.kind === 'front') as Fall, beats: [number, number][] = [];
  for (const x of f) {
    if (x.kind === 'stand' && x.off < 0.05) continue;
    if (x.kind === 'stand') k.push([0, x.a, 0]);
    else if (x.kind === 'run' || x.kind === 'jump') { const mid = (x.on + x.off) / 2; k.push([mid, x.a + 0.02, x.v]); beats.push([mid, x.left ? 0 : 1]); }
  }
  k.push([r.tBackFoot, back.a - 0.12, r.speed * 0.74], [r.tFrontFoot, lerp(back.a, front.a, 0.5), r.speed * 0.6], [r.tRelease, lerp(back.a, front.a, 0.96), r.speed * 0.42]);
  for (const x of f) if (x.kind === 'follow') { k.push([x.on + 0.06, x.a - 0.08, x.v]); if (x.off < 1e8) beats.push([(x.on + x.off) / 2, x.left ? 0 : 1]); }
  k.sort((p, q) => p[0] - q[0]);
  k[k.length - 1][2] = 0;
  act.path.push(...k);
  // number the stances so that left ones are even: consecutive ones are half a cycle apart
  let n = beats.length ? beats[0][1] : 0;
  for (let i = 0; i < beats.length; i++) { if (i > 0) n += (beats[i][1] + n) % 2 === 0 ? 2 : 1; act.beats.push([beats[i][0], n]); }
}
function travel(act: BowlingAction, t: number): Travel {
  const k = act.path;
  if (t <= k[0][0]) { _tr.a = k[0][1]; _tr.v = 0; return _tr; }
  let i = 0;
  while (i < k.length - 2 && k[i + 1][0] <= t) i++;
  const p = k[i], q = k[i + 1], t0 = p[0], a0 = p[1], t1 = q[0], a1 = q[1];
  if (t >= t1) { _tr.a = a1; _tr.v = 0; return _tr; }
  const h = t1 - t0, u = (t - t0) / h, d = Math.max(0, a1 - a0), m0 = Math.min(p[2] * h, 3 * d), m1 = Math.min(q[2] * h, 3 * d), u2 = u * u, u3 = u2 * u;
  _tr.a = (2 * u3 - 3 * u2 + 1) * a0 + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * a1 + (u3 - u2) * m1;
  _tr.v = ((6 * u2 - 6 * u) * a0 + (3 * u2 - 4 * u + 1) * m0 + (6 * u - 6 * u2) * a1 + (3 * u2 - 2 * u) * m1) / h;
  return _tr;
}
/** Rhythm of the run: whole numbers at the middle of a left-foot stance, halves in the middle of a right-foot one. */
function rhythm(act: BowlingAction, t: number): number {
  const b = act.beats, n = b.length;
  if (n < 2) return 0;
  let i = 0;
  while (i < n - 2 && b[i + 1][0] <= t) i++;
  return lerp(b[i][1], b[i + 1][1], clamp((t - b[i][0]) / (b[i + 1][0] - b[i][0]), -1, 1.6)) / 2;
}

/** Sideways position of the body, right-armer's frame. */
function lateral(act: BowlingAction, t: number): number {
  const f = act.falls;
  let p = f[0], n = f[0];
  for (const x of f) { if (x.on <= t) p = x; else { n = x; break; } n = x; }
  const t0 = Math.max(p.on, -0.2), u = n.on > t0 ? clamp01((t - t0) / (n.on - t0)) : 1;
  return lerp(p.l, n.l, u * u * (3 - 2 * u)) + (act.dy * (act.profile.arm === 'left' ? -1 : 1));
}

/** Angle of the bowling arm: 0 straight up, growing as it comes over; released just past the vertical. */
function armAngle(act: BowlingAction, t: number): number {
  const r = act.run, slow = act.profile.style === 'pace' ? 1 : 0.7, from = 200, at = act.profile.style === 'pace' ? 375 : 367, t0 = r.tBackFoot + 0.02;
  if (t <= t0) return from;
  if (t <= r.tRelease) return from + (at - from) * Math.pow((t - t0) / (r.tRelease - t0), 1.75);
  const w = ((at - from) * 1.75) / (r.tRelease - t0), span = 165;
  return at + span * (1 - Math.exp((-(t - r.tRelease) * w * slow) / span));
}

/** The bowler at time t of the action (0 = first stride). `carry` 0..1: ball in both hands at the start of the run. */
export function bowlingPose(P: BodyPose, act: BowlingAction, t: number, carry = 1): BodyPose {
  const r = act.run, k = act.scale, m = act.profile.arm === 'left' ? -1 : 1, pace = act.profile.style === 'pace', tr = travel(act, t), a = tr.a, v = tr.v, hd = Math.PI, w = act.manner;
  const lat = lateral(act, t), tB = r.tBackFoot, tF = r.tFrontFoot, tR = r.tRelease, tJ = r.tGather + (pace ? 0.05 : 0.1);
  const run = smooth(1.6, 3.8, v) * (t < tJ ? 1 : smooth(tR + 0.3, tR + 0.6, t)), go = smooth(0.2, 1.2, v) * (t < tJ ? 1 : smooth(tR + 0.3, tR + 0.6, t)), fast = smooth(3.4, 7.2, v), beat = rhythm(act, t) * TAU;
  P.yaw = hd; P.stretch = 0; P.blink = 0; P.time = t; P.own = false; P.level = 0.9;
  // his eyes are on the spot he is bowling at, all the way
  P.look = P.gaze = true; P.lx = P.gx = 5; P.ly = P.gy = m * lat * 0.4; P.lz = P.gz = lerp(0.6, 0.3, smooth(tB, tR, t));
  if (t > tR + 0.25) { P.lx = P.gx = 2; P.lz = P.gz = 0.9; }
  // feet
  let air = true;
  for (let s = 0; s < 2; s++) {
    const isLeft = s === 0;
    let cur: Fall | null = null, next: Fall | null = null;
    for (const x of act.falls) { if (x.left !== isLeft) continue; if (x.on <= t) cur = x; else { next = x; break; } }
    const F = P.feet[m > 0 ? s : 1 - s], spread = (isLeft ? -1 : 1) * 0.05 * k, dy = act.dy * m;
    if (cur && (t <= cur.off || !next)) {
      air = false;
      const span = Math.max(0.05, Math.min(cur.off, cur.on + 2) - cur.on), u = clamp01((t - cur.on) / span), still = cur.kind === 'stand' || cur.off > 1e8;
      // the heel leads into the ground in front of the braced leg; the running foot lands under him and leaves off the toes
      const roll = still ? 0.25 * (1 - smooth(0, 0.12, u)) : cur.kind === 'front' ? lerp(-0.3, 0, smooth(0, 0.22, u)) + lerp(0.75, 0.6, pace ? 0 : 1) * smooth(0.55, 1, u) : lerp(cur.kind === 'back' ? 0.25 : -0.08, 0, smooth(0, 0.22, u)) + (cur.kind === 'back' ? 1.05 : 0.95) * smooth(cur.kind === 'back' ? 0.5 : 0.36, 1, u);
      let h = heading(cur, hd, m, w), x = place(cur, act), y = m * across(cur, spread, dy);
      if (cur.kind === 'front') {
        // the front foot turns on its ball as the hips come round past it
        const turn = w.pivot * DEG * smooth(tR - 0.02, cur.off, t) * m, ball = 0.125 * k, h1 = h + turn;
        x += (Math.cos(h) - Math.cos(h1)) * ball; y += (Math.sin(h) - Math.sin(h1)) * ball; h = h1;
      }
      setFoot(F, x, y, h, 0, roll, true);
    } else if (cur && next) {
      const t0 = Math.max(cur.off, 0), u = clamp01((t - t0) / (next.on - t0)), e = u * u * (3 - 2 * u), vv = Math.max(cur.v, next.v), f = smooth(2.2, 6, vv), into = next.kind === 'front' ? 1 : 0;
      const high = lerp(0.06, 0.34, smooth(1.2, 5.8, vv)) * (next.kind === 'front' ? 0.95 : next.kind === 'back' ? 0.75 : 1) + (next.kind === 'back' && isLeft ? w.knee : 0);
      const h0 = heading(cur, hd, m, w) + (cur.kind === 'front' ? w.pivot * DEG * m : 0), p0 = cur.kind === 'stand' ? 0.3 : 1.0;
      // the front foot leaves from where it has turned to, on its ball
      const h1 = h0 - (cur.kind === 'front' ? w.pivot * DEG * m : 0), ball = 0.125 * k, x0 = place(cur, act) + (Math.cos(h1) - Math.cos(h0)) * ball, y0 = m * across(cur, spread, dy) + (Math.sin(h1) - Math.sin(h0)) * ball;
      // heel up towards the seat, knee through, and down under the body
      setFoot(F, lerp(x0, place(next, act), e) + Math.sin(Math.PI * Math.min(1, u * 1.3)) * 0.2 * f * (1 - into), lerp(y0, m * across(next, spread, dy), e), h0 + (heading(next, hd, m, w) - h0) * e,
        Math.sin(Math.PI * Math.pow(u, lerp(0.85, 0.72, f))) * high * k, lerp(p0, into ? -0.3 : next.kind === 'back' ? 0.25 : -0.08, smooth(0.1, 0.95, u)) + (0.25 + 0.55 * f) * Math.sin(Math.PI * Math.min(1, u / 0.62)) * (1 - 0.6 * into), false);
    } else { const x = (cur ?? next) as Fall; setFoot(F, place(x, act), m * across(x, spread, dy), heading(x, hd, m, w)); air = false; }
  }
  // hips: carried between the strides, up in the bound, sinking on to the back leg and then over the braced front one
  const bound = t > tJ && t < tB ? Math.sin((Math.PI * (t - tJ)) / (tB - tJ)) * w.bound : 0, bob = -Math.cos(beat * 2);
  P.px = toX(a) + act.dx; P.py = m * (lat + (t > tB - 0.1 && t < tR + 0.3 ? -0.06 : 0) + Math.cos(beat) * 0.012 * go);
  P.pz = (HIP_H - 0.03 - 0.022 * run) * k + bob * lerp(0.012, 0.03, run) * go * k * (t < tJ - 0.12 || t > tR + 0.4 ? 1 : 0) + bound - ease1(act.sinkBy, t) * k + act.dz * smooth(tB, tR, t) * (1 - smooth(tR, tR + 0.4, t));
  void air;
  { const u = clamp(t * GIVE, 0, act.give.length - 1.001), i = Math.floor(u); if (act.give.length > 1) P.pz -= lerp(act.give[i], act.give[i + 1], u - i); }
  // turning away in the bound, then hips and shoulders firing through one after the other
  const sin = Math.sin(beat) * go, hip = ease1(act.hipTurn, t), sho = ease1(act.shoulderTurn, t), lean = ease1(act.leanBy, t), bend = ease1(act.bendBy, t);
  P.hipYaw = m * (hip * DEG - sin * lerp(0.08, 0.16, run)); P.chestYaw = m * ((sho - hip) * DEG + sin * lerp(0.16, 0.42, run));
  P.hipLean = lean * DEG * 0.42; P.chestLean = lean * DEG * 0.6; P.hipBend = m * (bend * DEG * 0.35 + Math.cos(beat - 0.25) * 0.055 * go); P.chestBend = m * (bend * DEG * 0.8 - Math.cos(beat - 0.5) * 0.05 * go);
  // arms, in the run frame: f towards the striker, l to a right-armer's right
  const bowl = P.arms[m > 0 ? 1 : 0], other = P.arms[m > 0 ? 0 : 1];
  const both = carry * (1 - smooth(0.1, 0.75, t));
  if (t < tJ - 0.24) {
    pump(bowl, true, 0.72, m, beat, run, go, fast); pump(other, false, 0.45, m, beat, run, go, fast);
    if (both > 0) { hold(P, bowl, both, 0.05, m, k); hold(P, other, both, -0.05, m, k); }
  } else {
    // load: the ball comes up by the chin, the front arm climbs past it
    const g = smooth(tJ - 0.24, tJ + 0.04, t);
    if (t < tB + 0.02) {
      const down = smooth(tJ + 0.06, tB + 0.02, t), phi = armAngle(act, t) * DEG, R = ARM * k * 0.97;
      // the hand falls from the chin past the hip to the bottom of its circle
      const sx = P.px + 0.1, sy = P.py + m * 0.2, sz = P.pz + 0.45 * k, cx = lerp(P.px - 0.2 * k, sx - Math.sin(phi) * R, down), cz = lerp(P.pz + 0.54 * k, sz + Math.cos(phi) * R, down), cy = lerp(P.py + m * 0.05, sy, down) + m * 0.1 * Math.sin(Math.PI * down);
      pump(bowl, true, 0.72, m, beat, run, go, fast);
      _p[0] = bowl.x; _p[1] = bowl.y; _p[2] = bowl.z; const l0 = bowl.len;
      // from pumping to the place by the chin, as directions from the shoulder
      const dx = cx - P.px, dy = cy - (P.py + m * 0.19 * k), dz = cz - (P.pz + 0.46 * k), d = Math.hypot(dx, dy, dz) || 1;
      aimArm(bowl, lerp(_p[0] / (Math.hypot(_p[0], _p[1], _p[2]) || 1), dx / d, g), lerp(_p[1] / (Math.hypot(_p[0], _p[1], _p[2]) || 1), dy / d, g), lerp(_p[2] / (Math.hypot(_p[0], _p[1], _p[2]) || 1), dz / d, g), lerp(l0, clamp(d / (ARM * k), 0.35, 0.985), g), 0.35, m, lerp(-0.4, 0.05, down), 0.75);
    } else {
      const phi = armAngle(act, t), p = phi * DEG, across_ = lerp(0.07, -0.78, smooth(395, 530, phi)), long = t < tR + 0.1 ? 0.995 : lerp(0.995, 0.86, smooth(tR + 0.1, tR + 0.34, t));
      aimArm(bowl, -Math.sin(p), m * across_, Math.cos(p), long, -Math.cos(p) * 0.3, m, 0, t < tR - 0.004 ? 0.72 : 0.08);
      // the wrist is cocked back, goes through behind the ball, and drops over the top of it
      const flip = lerp(-w.cock, 0.75, smooth(tR - 0.05, tR + 0.06, t)), q = p + flip * 0.8 * smooth(230, 300, phi), side = w.cock < 0 ? 0.7 * (1 - smooth(tR - 0.05, tR + 0.04, t)) : 0;
      if (t < tR + 0.2) orientHand(bowl, -Math.sin(q), m * (across_ + 0.05), Math.cos(q), -Math.cos(q), m * side, -Math.sin(q), smooth(230, 290, phi) * (1 - smooth(tR + 0.1, tR + 0.2, t)));
      if (t > tR + 0.4) back(bowl, true, smooth(tR + 0.4, tR + 0.85, t), m, beat, run, go, fast);
    }
    // front arm: up at the target, then driven down into the ribs and swung behind
    const hi = smooth(tJ - 0.16, tB - 0.02, t), pull = smooth(tF - 0.05, tR + 0.02, t), behind = smooth(tR + 0.02, tR + 0.26, t), ease = smooth(tR + 0.42, tR + 0.95, t);
    const ff = lerp(lerp(0.3, 0.66, hi), 0.02, pull) - 0.72 * behind, z = lerp(lerp(-0.2, 0.86, hi), -0.72, pull) + 0.3 * behind, l = lerp(-0.1 - 0.04 * hi, -0.36, pull);
    pump(other, false, 0.35, m, beat, run, go, fast);
    const W = g * (1 - ease), n = Math.hypot(other.x, other.y, other.z) || 1, len = lerp(lerp(0.62, 0.97, hi), 0.56, pull) + 0.34 * behind;
    aimArm(other, lerp(other.x / n, -ff, W), lerp(other.y / n, m * l, W), lerp(other.z / n, z, W), lerp(other.len, len, W), lerp(1, 0.55, W), -m * lerp(0.3, 1, W), -0.25, 0.25);
  }
  return P;
}
const _p: Vec3 = [0, 0, 0];
const place = (x: Fall, act: BowlingAction): number => toX(x.a) + act.dx;
const across = (x: Fall, spread: number, dy: number): number => x.l + (x.kind === 'back' || x.kind === 'front' ? 0 : spread) + dy;
/** Way a foot points when it lands: the back one along the crease for a bowler who turns side-on. */
const heading = (x: Fall, hd: number, m: number, w: Manner): number => (x.kind === 'back' ? hd - (w.hips * 0.95 + 8) * DEG * m : x.kind === 'front' ? hd - (w.hips > 65 ? 26 : 12) * DEG * m : hd + (x.left ? -0.05 : 0.05) * m);

/** An arm driving with the run: the one opposite the leading knee is in front, the elbow closing as it comes forward. */
function pump(A: ArmPose, right: boolean, grip: number, m: number, beat: number, run: number, go: number, fast: number): void {
  const c = (right ? -1 : 1) * Math.sin(beat - 0.18), sw = lerp(0.06, -0.12, run) + c * lerp(0.36, lerp(0.62, 0.9, fast), run) * go, c2 = (right ? -1 : 1) * Math.sin(beat - 0.75), elbow = lerp(0.3, lerp(1.3, 1.5, fast), run) + c2 * lerp(0.15, 0.32, run) * go;
  const f = Math.sin(sw) * UARM + Math.sin(sw + elbow) * (FARM + PALM), z = -Math.cos(sw) * UARM - Math.cos(sw + elbow) * (FARM + PALM), l = (right ? 1 : -1) * (0.085 - 0.1 * Math.max(0, c) * go * run);
  aimArm(A, -f, m * l, z, Math.hypot(f, z, l) / ARM, 1, m * (right ? 0.3 : -0.3), -0.15, grip);
}
/** The arm goes back to swinging with the strides. */
function back(A: ArmPose, right: boolean, w: number, m: number, beat: number, run: number, go: number, fast: number): void {
  const n = Math.hypot(A.x, A.y, A.z) || 1, x = A.x / n, y = A.y / n, z = A.z / n, l = A.len;
  pump(A, right, 0.2, m, beat, run, go, fast);
  const q = Math.hypot(A.x, A.y, A.z) || 1;
  A.x = lerp(x, A.x / q, w); A.y = lerp(y, A.y / q, w); A.z = lerp(z, A.z / q, w); A.len = lerp(l, A.len, w);
}
/** The ball in both hands in front of the chest while he sets off. */
function hold(P: BodyPose, A: ArmPose, w: number, l: number, m: number, k: number): void {
  const s = Math.sign(l), dx = -0.3 * k - 0.02, dy = m * (l - s * 0.2 * k), dz = 1.08 * k - (P.pz + 0.45 * k), d = Math.hypot(dx, dy, dz), n = Math.hypot(A.x, A.y, A.z) || 1;
  aimArm(A, lerp(A.x / n, dx / d, w), lerp(A.y / n, dy / d, w), lerp(A.z / n, dz / d, w), lerp(A.len, d / (ARM * k), w), 0.5, m * s, -0.5, 0.7);
}

/** Centre of the ball in the bowling hand. */
export function ballInHand(r: Rig, arm: 'left' | 'right', out: Vec3): Vec3 {
  const s = arm === 'right' ? 1 : 0;
  return jointAt(r, s ? B.HAND_R : B.HAND_L, out, s ? -FIST - 0.012 : FIST + 0.012, -PALM - 0.035, -0.006);
}
