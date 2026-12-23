// The computer captain and bowler: who bowls, to what field, and the plan for each ball.
import { clamp, gauss, lerp, pickWeighted, smooth } from '../core/math.ts';
import type { Rng } from '../core/math.ts';
import { DELIVERIES } from '../physics/cricket-bowling.ts';
import type { BowlerProfile, DeliveryKind, DeliveryPlan, Fatigue, Rhythm, Side } from '../physics/cricket-bowling.ts';
import { REVERSE, conventionalStrength, contrast } from '../physics/ball-condition.ts';
import type { BallCondition } from '../physics/ball-condition.ts';
import type { Conditions } from '../physics/conditions.ts';
import type { PitchLook } from '../physics/pitch-surface.ts';
import { innings, mayBowl, offSign } from '../physics/cricket-rules.ts';
import type { Hand, Match } from '../physics/cricket-rules.ts';
import { FIELDS } from './fields.ts';
import type { Situation } from './situation.ts';
import type { Player, Team } from './teams.ts';

export interface CaptainContext { match: Match; team: Team; sit: Situation; ball: BallCondition; look: PitchLook; conditions: Conditions; fatigue: ReadonlyMap<number, Fatigue>; rng: Rng }

/** Best man to bowl the next over. */
export function chooseBowler(c: CaptainContext): Player {
  const { match, team, sit, ball, rng } = c, inn = innings(match), quota = match.format.bowlerMax;
  const able = team.players.filter((p) => p.bowl && mayBowl(match, p.id));
  const pool = able.length ? able : team.players.filter((p) => p.bowl);
  const swing = conventionalStrength(ball) * c.conditions.swing, turn = c.look.dry * 0.6 + c.look.wear * 0.5 + c.look.cracks * 0.3;
  let best = pool[0], top = -Infinity;
  for (const p of pool) {
    const b = p.bowl as BowlerProfile, line = inn.bowlers.find((l) => l.id === p.id), bowled = line ? line.balls / 6 : 0, f = c.fatigue.get(p.id);
    let v = b.accuracy * 2.4 + b.movement * 0.5;
    if (b.style === 'pace') v += swing * 0.8 + (b.pace - 135) * 0.03 + (sit.powerplay ? 0.35 : 0) + (sit.death ? 0.45 : 0) + (ball.overs >= REVERSE.minOvers ? contrast(ball) * 0.4 : 0) + c.look.grass * 0.4;
    else v += turn * 1.3 + smooth(6, 20, ball.overs) * 0.5 - (sit.powerplay ? 0.35 : 0) - (sit.death ? 0.3 : 0) + (sit.limited && !sit.powerplay && !sit.death ? 0.45 : 0);
    if (f) v -= (1 - f.energy) * 2.6 + Math.max(0, f.spell - (b.style === 'pace' ? 5 : 11)) * 0.35;
    // a bowler in the middle of a good spell stays on; the best are kept back for the end
    if (line && line.wickets && f && f.spell > 0 && f.spell < 5) v += 0.35;
    if (Number.isFinite(quota) && sit.limited) { const left = quota - bowled, togo = sit.ballsLeft / 6; if (b.accuracy > 0.83 && togo > 5 && left <= Math.ceil(quota / 2)) v -= 0.7; if (left <= 0) v -= 9; }
    if (b.accuracy < 0.7) v -= 1.2;
    v += gauss(rng) * 0.16;
    if (v > top) { top = v; best = p; }
  }
  return best;
}

/** Field setting for this bowler, batter and moment. */
export function chooseField(b: BowlerProfile, sit: Situation, ball: BallCondition, rng: Rng): string {
  const pace = b.style === 'pace';
  if (!sit.limited) {
    if (pace) return ball.overs < 14 || sit.wickets >= 7 ? 'attack-pace' : rng() < 0.2 ? 'bouncer' : 'standard-pace';
    return sit.wickets >= 7 || rng() < 0.3 ? 'attack-spin' : 'standard-spin';
  }
  if (sit.powerplay) return pace ? 'powerplay' : 'standard-spin';
  if (sit.death || sit.tempo > 0.85) return pace ? 'death' : 'middle-spin';
  return pace ? 'middle-pace' : sit.tempo > 0.5 ? 'middle-spin' : 'standard-spin';
}
export const fieldIndex = (id: string): number => Math.max(0, FIELDS.findIndex((f) => f.id === id));

export interface PlanContext { profile: BowlerProfile; hand: Hand; sit: Situation; ball: BallCondition; look: PitchLook; conditions: Conditions; fieldId: string; energy: number; bouncers: number; previous: DeliveryKind | null; rng: Rng }

/** Which side of the wicket: over by default, round to turn it across or cramp a left-hander. */
export function chooseSide(b: BowlerProfile, hand: Hand, rng: Rng): Side {
  const same = b.arm === hand;
  if (b.style === 'finger') return same ? 'over' : rng() < 0.7 ? 'round' : 'over';
  return !same && rng() < (b.style === 'pace' ? 0.3 : 0.15) ? 'round' : 'over';
}

export function planBall(c: PlanContext, side: Side): DeliveryPlan {
  const { profile: b, hand, sit, ball, look, rng } = c, os = offSign(hand), has = (k: DeliveryKind): boolean => b.repertoire.includes(k);
  const w = new Map<DeliveryKind, number>(), add = (k: DeliveryKind, v: number): void => { if (has(k) && v > 0) w.set(k, (w.get(k) ?? 0) + v); };
  const swing = conventionalStrength(ball) * c.conditions.swing;
  if (b.style === 'pace') {
    add('outswinger', 0.5 + 1.5 * swing); add('inswinger', 0.3 + 0.9 * swing); add('seam', 1 + 1.6 * look.grass + look.damp); add('offcutter', 0.25 + 0.8 * look.dry + 0.4 * sit.tempo); add('legcutter', 0.2 + 0.5 * look.dry);
    add('slower', sit.limited ? 0.25 + 1.1 * smooth(0.5, 1, sit.tempo) : 0.05); add('knuckle', sit.limited ? 0.05 + 0.4 * smooth(0.5, 1, sit.tempo) : 0); add('wobble', 0.3 + 0.5 * look.grass); add('yorker', sit.death ? 2.2 : 0.18 + 0.7 * smooth(0.6, 1, sit.tempo));
    add('bouncer', c.bouncers >= sit.format.bouncers ? 0 : c.fieldId === 'bouncer' ? 1.6 : 0.36);
    if (ball.overs >= REVERSE.minOvers && b.pace >= REVERSE.minKmh) add('reverse', 3 * contrast(ball));
  } else if (b.style === 'finger') { add('offbreak', 4); add('armball', 0.9 + 0.5 * swing); add('doosra', 0.5 * b.movement); add('topspinner', 0.5); add('carrom', 0.4 * b.movement); add('slider', 0.4); }
  else { add('legbreak', 4); add('googly', 0.95 * b.movement); add('topspinner', 0.6); add('slider', 0.6); add('flipper', 0.4); }
  if (c.previous && w.has(c.previous) && !(['outswinger', 'seam', 'offbreak', 'legbreak'] as DeliveryKind[]).includes(c.previous)) w.set(c.previous, (w.get(c.previous) as number) * 0.4);
  const kinds = [...w.keys()], kind = pickWeighted(rng, kinds, (k) => w.get(k) as number), spec = DELIVERIES[kind];

  let x = spec.length + gauss(rng) * 0.45, line = 0.2;
  const turnIn = spec.turn * (b.arm === 'right' ? 1 : -1) * os < 0;      // moves towards leg stump off the pitch
  if (b.style === 'pace') {
    line = kind === 'inswinger' ? 0.42 : kind === 'outswinger' ? 0.17 : kind === 'reverse' ? 0.4 : kind === 'yorker' ? (sit.death && rng() < 0.3 ? 0.62 : 0.04) : kind === 'bouncer' ? 0.02 : rng() < 0.3 ? 0.07 : sit.limited ? 0.25 : 0.3;
    if (sit.death && kind !== 'yorker' && kind !== 'bouncer' && kind !== 'slower' && kind !== 'knuckle') x = rng() < 0.6 ? lerp(8.4, 9.6, rng()) : x;
    line += gauss(rng) * 0.07;
  } else {
    // spinners pitch it so that it finishes at the stumps or takes the edge
    line = turnIn ? 0.4 : 0.04; line += (sit.tempo > 0.75 ? 0.1 : 0) + gauss(rng) * 0.08;
    if (sit.tempo > 0.75) x += rng() < 0.4 ? 0.9 : -0.2;
  }
  const effort = clamp(b.style === 'pace' ? lerp(0.93, 1.01, c.energy) + (kind === 'bouncer' || kind === 'yorker' ? 0.03 : 0) + (sit.death ? 0.02 : 0) : 0.97 + gauss(rng) * 0.03, 0.88, 1.06);
  return { kind, side, x: clamp(x, 0.6, 12), y: line * os, seam: 0, effort, wide: 0 };
}

/** The computer's run-up: usually grooved, now and then ragged, very occasionally over the line. */
export function aiRhythm(b: BowlerProfile, energy: number, rng: Rng): Rhythm {
  const s = lerp(0.2, 0.085, b.accuracy) * lerp(1.35, 1, energy);
  if (rng() < (b.style === 'pace' ? 0.0055 : 0.0015)) return { gather: gauss(rng) * s, release: 0.68 };
  return { gather: clamp(gauss(rng) * s, -0.6, 0.6), release: clamp(gauss(rng) * s, -0.55, 0.55) };
}
