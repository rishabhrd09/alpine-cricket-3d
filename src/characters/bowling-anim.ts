// The bowler: walk to the mark, run-up, gather and bound, delivery stride, release, follow-through.
//
// The run is a schedule of footfalls worked back from the crease, so feet never slide and the back foot, the front foot
// and the release all happen exactly when the plan in cricket-bowling.ts says. The straight arm comes over in a circle
// timed to put the hand at the planned release point. Written for a right-armer running towards -x; a left-armer is the
// mirror image.
import { DEG, clamp, clamp01, lerp, smooth } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { PITCH } from '../physics/cricket-ball.ts';
import { planRunUp } from '../physics/cricket-bowling.ts';
import type { BowlerProfile, RunUp, Side } from '../physics/cricket-bowling.ts';
import { ARM, B, FARM, FIST, HIP_H, PALM, UARM, aimArm, fistAt, jointAt, makeBodyPose, makeRig, orientHand, reachArm, setFoot, solveRig } from './skeleton.ts';
import type { ArmPose, BodyPose, Rig } from './skeleton.ts';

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
}

/** Distance along the run from the bowler's stumps, towards the striker. */
const toX = (a: number): number => PITCH.length - a;

/** Smooth body travel along the run: position and speed at a time. */
interface Travel { a: number; v: number }

export function planAction(profile: BowlerProfile, side: Side, wide = 0, over = 0): BowlingAction {
  const run = planRunUp(profile, side, wide), scale = clamp(0.97 + (profile.releaseZ - 2.05) * 0.33, 0.94, 1.08), pace = profile.style === 'pace';
  const act: BowlingAction = { run, profile, side, scale, over, falls: [], dx: 0, dy: 0, dz: 0, start: [0, 0, 0], end: [0, 0, 0] };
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
  // bring the solved hand to the planned release point
  const P = makeBodyPose(), r = makeRig(scale), h: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    bowlingPose(P, act, run.tRelease, 0);
    solveRig(P, r);
    fistAt(r, m > 0 ? 1 : 0, h);
    act.dx += run.release[0] - h[0]; act.dy += run.release[1] - h[1]; act.dz = clamp(act.dz + run.release[2] - h[2], -0.12, 0.12);
  }
  const s = travel(act, 0), e = travel(act, act.run.tEnd);
  act.start = [toX(s.a) + act.dx, m * lateral(act, 0), 0]; act.end = [toX(e.a) + act.dx, m * lateral(act, act.run.tEnd), 0];
  return act;
}

const _tr: Travel = { a: 0, v: 0 };
/** Body position: carried along between the footfalls, slowest over the braced front leg. */
function travel(act: BowlingAction, t: number): Travel {
  const f = act.falls, r = act.run, back = f.find((x) => x.kind === 'back') as Fall, front = f.find((x) => x.kind === 'front') as Fall;
  // key times: (t, a, v)
  const k: [number, number, number][] = [];
  for (const x of f) {
    if (x.kind === 'stand' && x.off < 0.05) continue;
    if (x.kind === 'stand') k.push([0, x.a, 0]);
    else if (x.kind === 'run' || x.kind === 'jump') k.push([(x.on + x.off) / 2, x.a + 0.02, x.v]);
  }
  k.push([r.tBackFoot, back.a - 0.12, r.speed * 0.74], [r.tFrontFoot, lerp(back.a, front.a, 0.5), r.speed * 0.6], [r.tRelease, lerp(back.a, front.a, 0.82), r.speed * 0.42]);
  for (const x of f) if (x.kind === 'follow') k.push([x.on + 0.06, x.a - 0.08, x.v]);
  k.sort((p, q) => p[0] - q[0]);
  k[k.length - 1][2] = 0;
  if (t <= k[0][0]) { _tr.a = k[0][1]; _tr.v = 0; return _tr; }
  let i = 0;
  while (i < k.length - 2 && k[i + 1][0] <= t) i++;
  const [t0, a0, v0] = k[i], [t1, a1, v1] = k[i + 1];
  if (t >= t1) { _tr.a = a1; _tr.v = 0; return _tr; }
  const h = t1 - t0, u = (t - t0) / h, d = Math.max(0, a1 - a0), m0 = Math.min(v0 * h, 3 * d), m1 = Math.min(v1 * h, 3 * d), u2 = u * u, u3 = u2 * u;
  _tr.a = (2 * u3 - 3 * u2 + 1) * a0 + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * a1 + (u3 - u2) * m1;
  _tr.v = ((6 * u2 - 6 * u) * a0 + (3 * u2 - 4 * u + 1) * m0 + (6 * u - 6 * u2) * a1 + (3 * u2 - 2 * u) * m1) / h;
  return _tr;
}

/** Sideways position of the body, right-armer's frame. */
function lateral(act: BowlingAction, t: number): number {
  const f = act.falls;
  let p = f[0], n = f[0];
  for (const x of f) { if (x.on <= t) p = x; else { n = x; break; } n = x; }
  const t0 = Math.max(p.on, -0.2), u = n.on > t0 ? clamp01((t - t0) / (n.on - t0)) : 1;
  return lerp(p.l, n.l, u * u * (3 - 2 * u)) + (act.dy * (act.profile.arm === 'left' ? -1 : 1));
}

/** Piecewise track [[t, value], ...] eased between keys. */
function track(k: readonly (readonly [number, number])[], t: number): number {
  if (t <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i++) if (t <= k[i][0]) return lerp(k[i - 1][1], k[i][1], smooth(k[i - 1][0], k[i][0], t));
  return k[k.length - 1][1];
}

/** Angle of the bowling arm: 0 straight up, growing as it comes over; released just past the vertical. */
function armAngle(act: BowlingAction, t: number): number {
  const r = act.run, slow = act.profile.style === 'pace' ? 1 : 0.7, from = 205, at = 368, t0 = r.tBackFoot + 0.02;
  if (t <= t0) return from;
  if (t <= r.tRelease) return from + (at - from) * Math.pow((t - t0) / (r.tRelease - t0), 1.75);
  const w = ((at - from) * 1.75) / (r.tRelease - t0), span = 165;
  return at + span * (1 - Math.exp((-(t - r.tRelease) * w * slow) / span));
}

/** The bowler at time t of the action (0 = first stride). `carry` 0..1: ball in both hands at the start of the run. */
export function bowlingPose(P: BodyPose, act: BowlingAction, t: number, carry = 1): BodyPose {
  const r = act.run, k = act.scale, m = act.profile.arm === 'left' ? -1 : 1, pace = act.profile.style === 'pace', tr = travel(act, t), a = tr.a, v = tr.v, hd = Math.PI;
  const lat = lateral(act, t), tB = r.tBackFoot, tF = r.tFrontFoot, tR = r.tRelease, tJ = r.tGather + (pace ? 0.05 : 0.1);
  const run = smooth(1.2, 3.6, v), open = act.profile.style === 'finger' ? 0.92 : act.profile.style === 'wrist' ? 0.85 : 1;
  P.yaw = hd; P.look = false; P.stretch = 0; P.blink = 0;
  // feet
  let air = true;
  for (let s = 0; s < 2; s++) {
    const isLeft = s === 0;
    let cur: Fall | null = null, next: Fall | null = null;
    for (const x of act.falls) { if (x.left !== isLeft) continue; if (x.on <= t) cur = x; else { next = x; break; } }
    const F = P.feet[m > 0 ? s : 1 - s], spread = (isLeft ? -1 : 1) * 0.075 * k, dy = act.dy * m;
    const lx = (x: Fall): number => x.l + (x.kind === 'back' || x.kind === 'front' ? 0 : spread) + dy, xx = (x: Fall): number => toX(x.a) + act.dx;
    const h = (x: Fall): number => (x.kind === 'back' ? hd - 1.2 * open * m : x.kind === 'front' ? hd - 0.18 * m : hd + (isLeft ? -0.07 : 0.07) * m);
    if (cur && (t <= cur.off || !next)) {
      air = false;
      const u = clamp01((t - cur.on) / Math.max(0.05, Math.min(cur.off, cur.on + 2) - cur.on)), still = cur.kind === 'stand' || cur.off > 1e8;
      const roll = still ? 0 : cur.kind === 'front' ? lerp(-0.28, 0, smooth(0, 0.35, u)) + 0.75 * smooth(0.7, 1, u) : lerp(-0.12, 0, smooth(0, 0.2, u)) + (cur.kind === 'back' ? 1.0 : 0.7) * smooth(0.45, 1, u);
      setFoot(F, xx(cur), m * lx(cur), h(cur), 0, roll, true);
    } else if (cur && next) {
      const t0 = Math.max(cur.off, 0), u = clamp01((t - t0) / (next.on - t0)), e = u * u * (3 - 2 * u), vv = Math.max(cur.v, next.v);
      const height = lerp(0.07, 0.34, smooth(1.2, 5.5, vv)) * (next.kind === 'front' ? 0.75 : next.kind === 'back' ? 0.8 : 1), tuck = Math.sin(Math.PI * Math.min(1, u * 1.35)) * 0.26 * smooth(2, 5, vv) * (next.kind === 'front' ? 0.2 : 1);
      setFoot(F, lerp(xx(cur), xx(next), e) + tuck, m * lerp(lx(cur), lx(next), e), lerp(h(cur), h(next), e), Math.sin(Math.PI * u) * height, lerp(0.75, next.kind === 'front' ? -0.35 : -0.1, u), false);
    } else { const x = (cur ?? next) as Fall; setFoot(F, xx(x), m * lx(x), h(x)); air = false; }
  }
  // hips: carried between the strides, up in the bound, sinking then braced through the delivery stride
  const bound = t > tJ && t < tB ? Math.sin((Math.PI * (t - tJ)) / (tB - tJ)) * (pace ? 0.17 : 0.06) : 0;
  P.px = toX(a) + act.dx; P.py = m * (lat + (t > tB - 0.1 && t < tR + 0.3 ? -0.06 : 0)); P.pz = (HIP_H - 0.035) * k - run * (air ? -0.015 : 0.045) + bound - 0.06 * k * smooth(tB - 0.02, tB + 0.1, t) * (1 - smooth(tR - 0.02, tR + 0.12, t)) + act.dz * smooth(tB, tR, t) * (1 - smooth(tR, tR + 0.4, t));
  // turning side-on in the bound, then hips and shoulders firing through one after the other
  const fo = open, stride = Math.sin((a / 1.55) * Math.PI) * run * (t < tJ ? 1 : 0);
  const hip = track([[tJ - 0.25, 0], [tJ, -18 * fo], [tB, -62 * fo], [tF, -34 * fo], [tR, 8], [tR + 0.16, 30], [tR + 0.6, 10], [tR + 1.2, 0]], t);
  const sho = track([[tJ - 0.25, 0], [tJ, -30 * fo], [tB, -92 * fo], [tF, -74 * fo], [tR, 12], [tR + 0.14, 58], [tR + 0.6, 22], [tR + 1.2, 0]], t);
  const lean = track([[0, 4], [0.5, pace ? 12 : 8], [tJ - 0.2, pace ? 10 : 6], [tJ, 2], [tB, -13], [tF, -7], [tR, 22], [tR + 0.17, 52], [tR + 0.6, 26], [tR + 1.3, 4]], t);
  const bend = track([[tB - 0.12, 0], [tB, 9], [tF, 2], [tR, -24], [tR + 0.2, -16], [tR + 0.7, 0]], t);
  P.hipYaw = m * (hip * DEG + stride * 0.12); P.chestYaw = m * ((sho - hip) * DEG - stride * 0.22);
  P.hipLean = lean * DEG * 0.42; P.chestLean = lean * DEG * 0.62; P.hipBend = m * bend * DEG * 0.35; P.chestBend = m * bend * DEG * 0.8;
  P.headYaw = clamp(-(P.hipYaw + P.chestYaw) * 0.92, -1.4, 1.4); P.headPitch = clamp(-(P.hipLean + P.chestLean) * 0.7 + 0.1, -0.7, 0.5);
  // arms, in the run frame: f towards the striker, l to a right-armer's right
  const bowl = P.arms[m > 0 ? 1 : 0], other = P.arms[m > 0 ? 0 : 1];
  const pump = (A: ArmPose, right: boolean, grip: number): void => {
    const sw = Math.sin((a / 1.55) * Math.PI + (right ? 0 : Math.PI)) * 0.72 * run, elbow = lerp(0.35, 1.5, run);
    const ff = Math.sin(sw) * UARM + Math.sin(sw + elbow) * (FARM + PALM), z = -Math.cos(sw) * UARM - Math.cos(sw + elbow) * (FARM + PALM), l = (right ? 1 : -1) * 0.09;
    aimArm(A, -ff, m * l, z, Math.hypot(ff, z, l) / ARM, 1, 0, -0.3, grip);
  };
  const both = 1 - smooth(0.05, 0.6, t);
  if (t < tJ - 0.2) {
    pump(bowl, true, 0.72); pump(other, false, 0.5);
    if (both > 0 && carry > 0) {
      for (const [A, l] of [[bowl, 0.05], [other, -0.05]] as const) reachArm(A, P.px - 0.3 * k, P.py + m * l, 1.04 * k - 0.05 * (1 - both), 0.5, m * Math.sign(l), -0.5, 0.7);
    }
  } else {
    // load: ball up by the chin, front arm climbing
    const g = smooth(tJ - 0.2, tJ + 0.02, t), chinX = P.px - 0.22 * k, chinZ = P.pz + 0.52 * k;
    if (t < tB + 0.02) {
      const down = smooth(tJ + 0.05, tB + 0.02, t), phi = armAngle(act, t) * DEG;
      // the hand falls from the chin past the hip to the bottom of its circle
      const sx = P.px + 0.1, sy = P.py + m * 0.2, sz = P.pz + 0.45 * k, R = ARM * k * 0.97;
      pump(bowl, true, 0.72);
      const cx = lerp(chinX, sx - Math.sin(phi) * R, down), cz = lerp(chinZ, sz + Math.cos(phi) * R, down), cy = lerp(P.py + m * 0.04, sy, down) + m * 0.1 * Math.sin(Math.PI * down);
      if (g < 1) { bowl.len = lerp(bowl.len, 0.62, g); bowl.x = lerp(bowl.x, -0.55, g); bowl.y = lerp(bowl.y, -0.25 * m, g); bowl.z = lerp(bowl.z, 0.05, g); }
      else reachArm(bowl, cx, cy, cz, 0.3, m, -0.5, 0.75);
    } else {
      const phi = armAngle(act, t), p = phi * DEG, across = phi > 400 ? -0.75 * smooth(400, 530, phi) : 0.06;
      aimArm(bowl, -Math.sin(p), m * across, Math.cos(p), t < tR + 0.12 ? 0.995 : lerp(0.995, 0.8, smooth(tR + 0.12, tR + 0.4, t)), -Math.cos(p) * 0.3, m, 0, t < tR - 0.004 ? 0.72 : 0.1);
      // wrist behind the ball, palm to the batter as it goes
      if (t < tR + 0.1) orientHand(bowl, bowl.x, bowl.y, bowl.z, -Math.cos(p), 0, -Math.sin(p));
      if (t > tR + 0.62) { const w = smooth(tR + 0.62, tR + 0.95, t); pump(bowl, true, 0.2); bowl.z = lerp(-0.75, bowl.z, w); }
    }
    // front arm: up at the target, then driven down into the ribs and swung behind
    const hi = smooth(tJ - 0.12, tB - 0.03, t), pull = smooth(tF - 0.03, tR + 0.03, t), back = smooth(tR + 0.05, tR + 0.32, t), rest = smooth(tR + 0.45, tR + 0.95, t);
    if (rest >= 1) pump(other, false, 0.3);
    else {
      const ff = lerp(lerp(0.35, 0.72, hi), -0.1, pull) - 0.75 * back * (1 - rest), z = lerp(lerp(-0.1, 0.8, hi), -0.55, pull) - 0.1 * back, l = lerp(-0.12, -0.3, pull);
      aimArm(other, -ff, m * l, z, lerp(lerp(0.6, 0.97, hi), 0.55, pull * (1 - back)), 0.5, -m, -0.25, 0.25);
    }
  }
  return P;
}

/** Centre of the ball in the bowling hand. */
export function ballInHand(r: Rig, arm: 'left' | 'right', out: Vec3): Vec3 {
  const s = arm === 'right' ? 1 : 0;
  return jointAt(r, s ? B.HAND_R : B.HAND_L, out, s ? -FIST - 0.012 : FIST + 0.012, -PALM - 0.035, -0.006);
}
