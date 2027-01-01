// Fielding judgement: who can get to the ball and when, whether a chance is a catch, which end to throw to, and the throw.
//
// The flight ahead is known exactly once the ball has been hit (nothing touches it until a fielder does), so an
// interception is a search along that flight for the first point a man can reach in time under the limits in people.ts.
import { clamp, lerp, smooth } from '../core/math.ts';
import type { Rng, Vec3 } from '../core/math.ts';
import { AIR, BALL, G } from '../physics/cricket-ball.ts';
import { K_AIR, liftSlope } from '../physics/aero.ts';
import type { BallTrack } from '../physics/cricket-bowling.ts';
import { ROPE } from './fields.ts';
import { runTime } from './people.ts';
import type { Person } from './people.ts';

export interface Cut {
  /** ball clock, position and pace of the ball there */ t: number; x: number; y: number; z: number; speed: number;
  /** metres to make up, seconds to spare */ need: number; margin: number;
  dive: boolean;
}

/** Reach without leaving his feet, and at full stretch. */
export const REACH = 0.55, DIVE = 1.75;
/** Seconds from the ball being hit to the first step. */
export const reactionOf = (p: Person, close: number): number => p.reads ? 0 : lerp(0.42, 0.27, p.player?.field ?? 0.5) * lerp(0.62, 1, close);

/** First sample index at which the ball is over the rope, or -1. */
export function ropeIndex(tr: BallTrack): number { for (let i = 0; i < tr.n; i++) if (ROPE.k(tr.x[i], tr.y[i]) >= 1) return i; return -1; }

const paceAt = (tr: BallTrack, i: number): number => { const j = Math.min(tr.n - 1, i + 1), k = Math.max(0, j - 1), d = tr.t[j] - tr.t[k] || 1; return Math.hypot(tr.x[j] - tr.x[k], tr.y[j] - tr.y[k], tr.z[j] - tr.z[k]) / d; };

/** Seconds over `d` metres, for somebody who may be on his way there already. */
const cover = (p: Person, d: number): number => { const v = p.reads ? Math.min(p.v, p.top) : 0; return runTime(d + (v * v) / (2 * p.acc), p.top, p.acc) - v / p.acc; };

/** The first place a man can meet the ball. `t0` is when it was hit, on the ball's clock. */
export function intercept(p: Person, tr: BallTrack, t0: number, reach: number, zMax: number, extra = 0): Cut | null {
  // (big gloves, and he can lean out on one leg)
  if (p.reads) { if (reach === REACH) reach = 0.85; else zMax = 1.7; }
  const close = smooth(4, 22, Math.hypot(p.x - tr.x[0], p.y - tr.y[0])), react = reactionOf(p, close) + p.hold + extra, n = tr.n - 1, stays = tr.stopped && ROPE.k(tr.x[n], tr.y[n]) < 1;
  for (let i = 1; i < tr.n; i++) {
    const x = tr.x[i], y = tr.y[i], z = tr.z[i];
    if (z > zMax) continue;
    if (!stays && ROPE.k(x, y) > 0.992) return null;
    const d = Math.hypot(x - p.x, y - p.y) - reach, avail = tr.t[i] - t0 - react;
    if (d <= 0 ? tr.t[i] - t0 > 0.1 + 0.5 * p.hold : cover(p, d) <= avail) return { t: tr.t[i], x, y, z, speed: paceAt(tr, i), need: Math.max(0, d), margin: avail - cover(p, d), dive: reach > 1 };
  }
  // it stops before he gets there: he picks it up where it lies
  if (stays) { const d = Math.hypot(tr.x[n] - p.x, tr.y[n] - p.y) - reach; return { t: t0 + react + runTime(d, p.top, p.acc), x: tr.x[n], y: tr.y[n], z: BALL.radius, speed: 0, need: d, margin: 0, dive: false }; }
  return null;
}

/** The best place to catch the ball before it lands, if there is one. */
export function catchPoint(p: Person, tr: BallTrack, t0: number, tBounce: number): Cut | null {
  const close = smooth(4, 22, Math.hypot(p.x - tr.x[0], p.y - tr.y[0])), react = reactionOf(p, close) + p.hold;
  let best: Cut | null = null, score = -Infinity;
  for (let i = 1; i < tr.n; i++) {
    const t = tr.t[i], z = tr.z[i];
    if (t >= tBounce) break;
    if (z > 2.62 * p.scale || t - t0 < 0.1) continue;
    const x = tr.x[i], y = tr.y[i];
    if (ROPE.k(x, y) > 0.988) break;
    const d = Math.hypot(x - p.x, y - p.y), avail = t - t0 - react;
    for (const [reach, dive] of [[REACH, false], [DIVE, true]] as const) {
      if (dive && z > 1.9) continue;
      const need = Math.max(0, d - reach), rt = cover(p, need);
      if (need > 0 ? rt > avail : d > 0.35 && avail < -0.12) continue;
      const margin = avail - rt;
      // comfortable: on his feet, time in hand, ball between knee and eyes
      const s = Math.min(margin, 0.9) - (dive ? 1.2 : 0) - Math.max(0, z - 1.7) * 0.5 - Math.max(0, 0.6 - z) * 0.5;
      if (s > score) { score = s; best = { t, x, y, z, speed: paceAt(tr, i), need, margin, dive }; }
      break;
    }
  }
  return best;
}

/** Chance that he holds it. */
export function catchChance(p: Person, c: Cut, t0: number): number {
  const skill = p.player?.field ?? 0.6, T = c.t - t0, keeper = p.role === 'keeper';
  let q = 0.975;
  q -= 0.3 * smooth(21, 40, c.speed);
  // (the cordon stands where an edge gives it half a second, crouched and waiting for nothing else)
  const cordon = p.x < 1 && p.distance(0, 0) < 22;
  q -= (keeper ? 0.12 : cordon ? 0.2 : 0.4) * (1 - smooth(0.2, 0.55, T));
  q -= c.dive ? 0.3 : 0;
  // taken at full stretch at the end of a run, it goes down one time in three (nobody in the cordon has run anywhere)
  q -= (cordon ? 0.08 : 0.3) * (1 - smooth(0, 0.7, c.margin));
  q -= 0.1 * (1 - smooth(0.1, 0.45, c.z)) + 0.1 * smooth(1.9, 2.5, c.z);
  return clamp(q, 0.02, 0.99) * lerp(0.84, 1, skill) + (keeper ? 0.03 : 0);
}
/** Chance of a clean stop. */
export function stopChance(p: Person, c: Cut): number {
  const skill = p.player?.field ?? 0.6;
  if (c.speed < 5) return 0.9995;
  return clamp(0.998 - 0.1 * smooth(18, 38, c.speed) - (c.dive ? 0.12 : 0) - 0.03 * (1 - smooth(0, 0.3, c.margin)), 0.4, 0.998) * lerp(0.965, 1, skill);
}

export interface FieldPlan {
  t0: number;
  catcher: Person | null; catchAt: Cut | null; chance: number;
  chaser: Person | null; chaseAt: Cut | null;
  backup: Person | null;
  /** when the ball crosses the rope if nobody stops it, NaN if it will not; and whether it does so on the full */ ropeT: number; full: boolean;
}

/** Works out who does what. `airborne` is false when the ball cannot be caught (it has bounced, or came off the pad). */
export function planField(men: readonly Person[], tr: BallTrack, t0: number, airborne: boolean, skip: Person | null = null): FieldPlan {
  const rope = ropeIndex(tr), ropeT = rope >= 0 ? tr.t[rope] : NaN, tb = Number.isFinite(tr.bounceT) ? tr.bounceT : Infinity;
  const plan: FieldPlan = { t0, catcher: null, catchAt: null, chance: 0, chaser: null, chaseAt: null, backup: null, ropeT, full: rope >= 0 && ropeT < tb };
  if (airborne) for (const p of men) {
    if (p === skip) continue;
    const c = catchPoint(p, tr, t0, tb);
    if (!c) continue;
    // the keeper and the man with time call for it
    const q = catchChance(p, c, t0), w = q + (p.role === 'keeper' ? 0.04 : 0) + Math.min(0.1, c.margin * 0.05);
    // past him before he can move a hand: nobody goes for that, and nobody has dropped it
    if (q < 0.2) continue;
    if (w > plan.chance) { plan.chance = w; plan.catcher = p; plan.catchAt = c; }
  }
  if (plan.catcher && plan.catchAt) plan.chance = catchChance(plan.catcher, plan.catchAt, t0);
  let best = Infinity, second = Infinity;
  for (const p of men) {
    if (p === skip) continue;
    const zMax = p.role === 'keeper' ? 2.85 : 1.35;
    let c = intercept(p, tr, t0, REACH, zMax);
    const d = intercept(p, tr, t0, DIVE, 1.1, 0.05);
    // goes down for it only when staying up would let it past
    if (d && (!c || c.t - d.t > 0.75) && d.speed > 6) c = d;
    if (!c) continue;
    const cost = c.t + (c.dive ? 0.9 : 0) - (p.role === 'keeper' || p.role === 'bowler' ? 0 : 0.02);
    if (cost < best) { second = best; plan.backup = plan.chaser; best = cost; plan.chaser = p; plan.chaseAt = c; }
    else if (cost < second) { second = cost; plan.backup = p; }
  }
  // it is going for four: the nearest man chases it anyway
  if (!plan.chaser && rope >= 0) {
    const j = Math.max(0, rope - 3);
    let d = Infinity;
    for (const p of men) { const e = Math.hypot(p.x - tr.x[j], p.y - tr.y[j]); if (e < d && p !== skip) { d = e; plan.chaser = p; } }
    plan.chaseAt = null;
  }
  if (plan.backup === plan.catcher) plan.backup = null;
  return plan;
}

// ---------------------------------------------------------------------------------------------------------------------
// Throwing

const DRAG = (0.5 * AIR.cd * BALL.area * AIR.rho) / BALL.mass;

/** Backspin the fingers leave on a throw, rad/s: it hums, and holds its height a little longer for it. */
export const throwSpin = (speed: number): number => 2 * Math.PI * (4 + 0.45 * speed);

/** Height of a throw launched at `v` and elevation `a` with backspin `w` when it has gone `d` metres, and the time it took. */
function arc(v: number, a: number, w: number, d: number, z0: number, out: { z: number; t: number }): void {
  let x = 0, z = z0, vx = Math.cos(a) * v, vz = Math.sin(a) * v, t = 0;
  const h = 1 / 120;
  while (x < d && t < 6 && vx > 0.5) {
    const s = Math.hypot(vx, vz), k = DRAG * s, up = K_AIR * AIR.rho * BALL.radius * liftSlope((BALL.radius * w) / Math.max(1, s)) * w;
    const nx = vx - (k * vx + up * vz) * h, nz = vz - (k * vz - up * vx + G) * h, step = (vx + nx) * 0.5 * h;
    if (x + step >= d) { const f = (d - x) / step; z += (vz + nz) * 0.5 * h * f; t += h * f; out.z = z; out.t = t; return; }
    x += step; z += (vz + nz) * 0.5 * h; vx = nx; vz = nz; t += h;
  }
  out.z = -99; out.t = t;
}
const _arc = { z: 0, t: 0 };

/** Launch velocity that takes a throw with its spin from p to q at about `speed` m/s; returns the time of flight. */
export function solveThrow(p: ArrayLike<number>, q: ArrayLike<number>, speed: number, out: Vec3): number {
  const dx = q[0] - p[0], dy = q[1] - p[1], d = Math.max(0.3, Math.hypot(dx, dy));
  let v = speed;
  const w = throwSpin(speed);
  for (let tries = 0; tries < 5; tries++) {
    let lo = -0.6, hi = 0.74;
    arc(v, hi, w, d, p[2], _arc);
    if (_arc.z < q[2]) { v *= 1.12; continue; }
    for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; arc(v, m, w, d, p[2], _arc); if (_arc.z < q[2]) lo = m; else hi = m; }
    out[0] = (dx / d) * Math.cos(hi) * v; out[1] = (dy / d) * Math.cos(hi) * v; out[2] = Math.sin(hi) * v;
    arc(v, hi, w, d, p[2], _arc);
    return _arc.t;
  }
  out[0] = (dx / d) * 0.74 * v; out[1] = (dy / d) * 0.74 * v; out[2] = 0.67 * v;
  return 3;
}

export const throwSpeed = (p: Person, distance: number, hurry: boolean): number => {
  const max = lerp(25.5, 34.5, p.player?.arm ?? 0.5);
  return hurry ? lerp(17, max, smooth(5, 24, distance)) : clamp(8 + distance * 0.42, 9, max * 0.85);
};
/** A long throw wants a step or two to get his weight behind it, seconds. */
export const steadies = (d: number): number => 0.5 * smooth(26, 46, d);
/** Seconds from the ball reaching his hands to its reaching the far stumps. */
export function returnTime(p: Person, x: number, y: number, tx: number, dive: boolean): number {
  const d = Math.hypot(x - tx, y);
  // (a flick from close in is away sooner than a throw from the ring, and that sooner than one from the deep)
  return (dive ? 1.24 : 0.39) + 0.11 * smooth(6, 11, d) + 0.3 * smooth(7, 26, d) + steadies(d) + d / (throwSpeed(p, d, true) * 0.86) + 0.16;
}
/** Error of a throw, radians across and up. */
export const throwError = (p: Person, rng: Rng, hurry: boolean): number => (rng() + rng() + rng() - 1.5) * lerp(0.05, 0.016, p.player?.arm ?? 0.5) * (hurry ? 1.25 : 0.8);
