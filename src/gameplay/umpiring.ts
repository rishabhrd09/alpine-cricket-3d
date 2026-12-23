// The umpires: what really happened (ball tracking and the snickometer), what the man in the middle thinks he saw, and
// the review that settles it.
import { clamp, gauss, lerp, smooth } from '../core/math.ts';
import type { Rng, Vec3 } from '../core/math.ts';
import { BALL, PITCH, projectToStumps } from '../physics/cricket-ball.ts';
import type { BallState, Projection, SurfaceEnv, WicketCall } from '../physics/cricket-ball.ts';
import { lbwVerdict, lineCall } from '../physics/cricket-rules.ts';
import type { Hand, LbwVerdict, LineCall } from '../physics/cricket-rules.ts';

export interface LbwFacts {
  pitching: LineCall | 'full-toss'; impact: LineCall; wickets: WicketCall;
  verdict: LbwVerdict; reason: string;
  /** where it pitched, where it struck the pad, where it would have crossed the stumps */ pitch: Vec3 | null; pad: Vec3; stumps: Vec3 | null;
  /** predicted path from the pad to the stumps, x y z triples */ trail: number[];
  /** the bat got there first */ bat: boolean; stroke: boolean;
}

const _pr: Projection = { reached: false, y: 0, z: 0, bounced: false, call: 'missing' };

/** Ball tracking on a pad impact. `before` is the ball the instant before it struck. */
export function trackLbw(before: BallState, env: SurfaceEnv | null, hand: Hand, stroke: boolean, bat: boolean): LbwFacts {
  const trail: number[] = [], p = projectToStumps(before, env, _pr, trail), bounced = before.bounces > 0;
  const pitching = bounced ? lineCall(before.bounceY, hand) : 'full-toss', impact = lineCall(before.y, hand, true), wickets = p.reached ? p.call : 'missing';
  const v = lbwVerdict({ pitching, impact, wickets, stroke, bat });
  return { pitching, impact, wickets, verdict: v.verdict, reason: v.reason, pitch: bounced ? [before.bounceX, before.bounceY, BALL.radius] : null, pad: [before.x, before.y, before.z], stumps: p.reached ? [0, p.y, p.z] : null, trail, bat, stroke };
}

/** Would anybody appeal? Anything near enough that eleven hopeful people could believe it. */
export function worthAppealing(f: LbwFacts, height: number): boolean {
  if (!f.stumps || height > 1.0) return false;
  return Math.abs(f.stumps[1]) < PITCH.halfWicket + 0.13 && f.stumps[2] < PITCH.stumpH + 0.14 && f.pitching !== 'outside-leg';
}

/** The on-field decision: the same facts seen once, at full speed, from twenty yards. */
export function umpireLbw(f: LbwFacts, rng: Rng): boolean {
  if (!f.stumps) return false;
  if (f.bat) return rng() < 0.08;                       // a thin inside edge is easy to miss
  const y = Math.abs(f.stumps[1]) + gauss(rng) * 0.03, z = f.stumps[2] + gauss(rng) * 0.045;
  if (f.pitching === 'outside-leg') return rng() < 0.06;
  if (f.impact === 'outside-off' && f.stroke) return rng() < 0.12 && y < PITCH.halfWicket;
  // the benefit of the doubt goes to the batter
  return y < PITCH.halfWicket + 0.004 && z < PITCH.stumpH - 0.03;
}

/** Did he hear it? `thin` 0 a thick edge to 1 the faintest feather. */
export const umpireHears = (thin: number, rng: Rng): boolean => rng() > 0.02 + 0.3 * smooth(0.45, 1, thin);

/** Snickometer trace: `n` samples across 0.2 s centred on the ball passing the bat. */
export function edgeTrace(n: number, touched: number, others: readonly { at: number; size: number }[], rng: Rng): Float32Array {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = gauss(rng) * 0.022;
  const hit = (at: number, size: number, sharp: number): void => {
    const c = (at / 0.2 + 0.5) * n;
    for (let i = Math.max(0, Math.floor(c)); i < n; i++) { const d = i - c, a = size * Math.exp(-d / sharp); if (a < 0.004) break; w[i] += a * Math.sin(d * 2.1) * (0.8 + 0.4 * rng()); }
  };
  if (touched > 0) hit(0, lerp(0.35, 1, touched), 5);
  for (const o of others) hit(o.at, o.size, 11);
  return w;
}

export type ReviewKind = 'lbw' | 'caught' | 'runout';
export interface Review {
  kind: ReviewKind;
  /** side that asked, -1 for an umpires' own referral */ by: 0 | 1 | -1;
  given: boolean;
  final: boolean;
  /** the asking side keeps its review */ kept: boolean;
  reason: string;
  lbw: LbwFacts | null;
  edge: { trace: Float32Array; touched: boolean } | null;
  /** release to pad, x y z triples */ flight: number[];
  /** seconds since it began, and the stage on screen */ t: number; stage: 'edge' | 'track' | 'line' | 'verdict'; stages: { id: Review['stage']; until: number }[];
}

/** Sets out the replay: snickometer first when there may be bat in it, then tracking, then the decision. */
export function openReview(o: { kind: ReviewKind; by: 0 | 1 | -1; given: boolean; lbw: LbwFacts | null; touched: boolean; edge: Float32Array | null; flight: number[]; out?: boolean; reason?: string }): Review {
  let final = o.given, kept = false, reason = o.reason ?? '';
  if (o.kind === 'lbw' && o.lbw) {
    const v = o.lbw.verdict;
    final = v === 'umpires-call' ? o.given : v === 'out'; reason = o.lbw.reason;
    kept = final !== o.given || v === 'umpires-call';
  } else if (o.kind === 'caught') { final = o.touched; kept = final !== o.given; reason = o.touched ? 'Spike as it passes the bat' : 'No contact with the bat'; }
  else { final = o.out ?? o.given; kept = true; }
  const stages: Review['stages'] = [];
  let t = 0;
  const add = (id: Review['stage'], s: number): void => { t += s; stages.push({ id, until: t }); };
  if (o.edge) add('edge', 3.4);
  if (o.kind === 'lbw' && !(o.lbw?.bat)) add('track', 6.4);
  if (o.kind === 'runout') add('line', 3.6);
  add('verdict', 2.8);
  return { kind: o.kind, by: o.by, given: o.given, final, kept, reason, lbw: o.lbw, edge: o.edge ? { trace: o.edge, touched: o.touched } : null, flight: o.flight, t: 0, stage: stages[0].id, stages };
}
/** Moves the replay on; true when it has finished. */
export function stepReview(r: Review, dt: number): boolean {
  r.t += dt;
  const s = r.stages.find((x) => r.t < x.until);
  if (!s) return true;
  r.stage = s.id;
  return false;
}

/** Would a side ask? Batters know whether they hit it; bowlers and keepers only hope. */
export function wantsReview(o: { given: boolean; lbw: LbwFacts | null; touched: boolean; caught: boolean; batting: boolean; left: number; wicketsLeft: number; rng: Rng }): boolean {
  if (o.left <= 0) return false;
  const u = o.rng();
  if (o.batting) {
    if (o.caught) return !o.touched ? u < 0.95 : u < 0.03;
    if (!o.lbw) return false;
    if (o.lbw.bat) return u < 0.93;
    const y = o.lbw.stumps ? Math.abs(o.lbw.stumps[1]) + gauss(o.rng) * 0.05 : 9, z = o.lbw.stumps ? o.lbw.stumps[2] + gauss(o.rng) * 0.07 : 9;
    return y > PITCH.halfWicket + 0.02 || z > PITCH.stumpH + 0.01 ? u < 0.8 : u < 0.06 + 0.1 * clamp(o.left - 1, 0, 1);
  }
  if (o.caught) return o.touched ? u < 0.5 : u < 0.08;
  if (!o.lbw || o.lbw.bat || !o.lbw.stumps) return u < 0.05;
  const y = Math.abs(o.lbw.stumps[1]) + gauss(o.rng) * 0.045, z = o.lbw.stumps[2] + gauss(o.rng) * 0.06;
  return y < PITCH.halfWicket - 0.02 && z < PITCH.stumpH - 0.04 && o.lbw.pitching !== 'outside-leg' ? u < 0.65 : u < 0.03;
}
