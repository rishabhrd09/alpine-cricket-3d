// The life of a cricket ball: a hard, lacquered, evenly glossy new ball swings conventionally and seams; as one side is
// kept polished and the other scuffs, conventional swing fades, and once the ball is old enough and bowled fast enough it
// reverses, dipping towards the polished side.
import { clamp01, lerp, smooth } from '../core/math.ts';

export type BallKind = 'red' | 'white' | 'pink';

export interface BallCondition {
  kind: BallKind;
  /** age in overs (fractional) */
  overs: number;
  /** polish on the side the fielders look after, 1 new to 0 dull */
  gloss: number;
  /** scuffing of the other side, 0 to 1 */
  rough: number;
}

/** Reverse swing needs an old ball and real pace. */
export const REVERSE = { minOvers: 25, minKmh: 132 } as const;

export function newBall(kind: BallKind = 'red'): BallCondition { return { kind, overs: 0, gloss: 1, rough: 0 }; }

/**
 * Ages the ball by one delivery. `impact` is how hard it was treated: 1 for an ordinary ball, more after it has been
 * driven into the boards or along an abrasive square. `abrasive` is the dryness of the pitch and square, 0..1.
 */
export function wearBall(c: BallCondition, impact = 1, abrasive = 0.4): void {
  c.overs += 1 / 6;
  const k = c.kind === 'white' ? 1.25 : c.kind === 'pink' ? 0.85 : 1;
  c.rough = clamp01(c.rough + (1 - c.rough) * 0.0062 * impact * k * (0.6 + abrasive));
  // the shine goes too, but slower: it is polished on the trousers after every ball
  c.gloss = clamp01(c.gloss - (c.gloss - 0.38) * 0.0042 * impact * k);
}

/** A ball already `overs` old, as at the start of a practice scenario. */
export function agedBall(kind: BallKind, overs: number, abrasive = 0.4): BallCondition {
  const c = newBall(kind);
  for (let i = 0; i < Math.round(overs * 6); i++) wearBall(c, 1, abrasive);
  return c;
}

/** How different the two sides are, 0..1. */
export function contrast(c: BallCondition): number { return clamp01(c.rough * c.gloss * 2.9); }

/** Multiplier on conventional swing. */
export function conventionalStrength(c: BallCondition): number {
  if (c.kind === 'white') return lerp(1.08, 0.26, smooth(2, 12, c.overs));
  if (c.kind === 'pink') return lerp(1.16, 0.45, smooth(8, 42, c.overs));
  return lerp(1.02, 0.3, smooth(8, 34, c.overs));
}

/** Share of the side force that goes in reverse for a ball released at `kmh`: nothing below 25 overs or 132 km/h. */
export function reverseStrength(c: BallCondition, kmh: number): number {
  if (c.overs < REVERSE.minOvers || kmh < REVERSE.minKmh) return 0;
  return clamp01(contrast(c) * (0.72 + 0.28 * smooth(REVERSE.minKmh, 146, kmh)) * (0.8 + 0.2 * smooth(25, 45, c.overs)));
}

/** A hard new seam bites; a flattened old one does not. */
export function seamStrength(c: BallCondition): number { return lerp(1.12, 0.42, smooth(4, 45, c.overs)); }

/** A hard new ball bounces higher and comes off the bat a little faster. */
export function hardness(c: BallCondition): number { return lerp(1.035, 0.93, smooth(0, 60, c.overs)); }

export function describeBall(c: BallCondition): string {
  const o = Math.floor(c.overs + 1e-6);
  if (o < 1) return 'New ball';
  if (c.overs >= REVERSE.minOvers && contrast(c) > 0.55) return `${o} overs old, one side shining: it may reverse`;
  if (conventionalStrength(c) > 0.7) return `${o} ${o === 1 ? 'over' : 'overs'} old, still swinging`;
  return `${o} overs old and softening`;
}
