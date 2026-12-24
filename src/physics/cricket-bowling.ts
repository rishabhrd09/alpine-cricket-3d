// Bowling: every delivery in the repertoire, how a plan becomes a ball in the air, and what rhythm, effort, fatigue and
// skill do to it on the way.
import { DEG, clamp, clamp01, gauss, lerp, smooth } from '../core/math.ts';
import type { Rng, Vec3 } from '../core/math.ts';
import { KMH, PITCH, STEP, copyBall, createBall, launchBall, solveRelease, stepBall } from './cricket-ball.ts';
import type { BallState, Release, SurfaceEnv, Wind } from './cricket-ball.ts';
import { conventionalStrength, hardness, reverseStrength, seamStrength } from './ball-condition.ts';
import type { BallCondition } from './ball-condition.ts';
import type { Conditions } from './conditions.ts';
import { offSign } from './cricket-rules.ts';
import type { Hand } from './cricket-rules.ts';
import type { BallPath } from './cricket-swing.ts';

export type DeliveryKind =
  | 'outswinger' | 'inswinger' | 'seam' | 'reverse' | 'offcutter' | 'legcutter' | 'bouncer' | 'yorker' | 'slower' | 'wobble' | 'knuckle'
  | 'offbreak' | 'armball' | 'doosra' | 'carrom' | 'legbreak' | 'googly' | 'topspinner' | 'slider' | 'flipper';

export type BowlingStyle = 'pace' | 'finger' | 'wrist';
export type Arm = 'right' | 'left';
export type Side = 'over' | 'round';

interface DeliverySpec {
  label: string;
  note: string;
  styles: readonly BowlingStyle[];
  /** multiplier on the bowler's stock speed */ pace: number;
  /** swing: +1 away from the batter, -1 in to the batter, 0 none */ swing: number;
  /** spin about the line of flight: +1 turns to leg for a right-hander off a right-arm bowler */ turn: number;
  /** top-spin (+) or back-spin (-), share of the revolutions */ top: number;
  /** revolutions per second at full skill */ revs: number;
  /** lateral movement off the seam, m/s, and whether its direction is chosen or left to the pitch */ seam: number; seamDir: number;
  /** how far from upright the seam comes down, degrees, one standard deviation: small lands on the seam, large on the leather as often as not */ cant: number;
  /** rocking of the seam in flight: how far, rad, and how often, turns a second */ rock: number; rockRate: number;
  /** suggested length, metres from the stumps, for the reticle */ length: number;
  /** extra scatter: harder balls to land */ risk: number;
}
const D = (label: string, note: string, styles: readonly BowlingStyle[], o: Partial<DeliverySpec>): DeliverySpec => ({ label, note, styles, pace: 1, swing: 0, turn: 0, top: 0, revs: 0, seam: 0.12, seamDir: 0, cant: 8, rock: 0, rockRate: 0, length: 6.4, risk: 1, ...o });
const PACE = ['pace'] as const, FINGER = ['finger'] as const, WRIST = ['wrist'] as const, SPIN = ['finger', 'wrist'] as const;

export const DELIVERIES: Record<DeliveryKind, DeliverySpec> = {
  outswinger: D('Outswinger', 'Seam towards slip: leaves the batter in the air', PACE, { swing: 1, top: -1, revs: 20, length: 5.6 }),
  inswinger: D('Inswinger', 'Seam towards fine leg: ducks in at the stumps', PACE, { swing: -1, top: -1, revs: 20, length: 5.4 }),
  seam: D('Seam-up', 'Upright seam: hits the deck and moves either way', PACE, { top: -1, revs: 24, seam: 0.95, cant: 5.5, length: 6.8 }),
  reverse: D('Reverse swing', 'Old ball, high pace: late, towards the shiny side', PACE, { swing: -1, top: -1, revs: 20, pace: 1.02, length: 3.6, risk: 1.1 }),
  offcutter: D('Off-cutter', 'Fingers down the off side of the ball: cuts in', PACE, { pace: 0.94, turn: 0.8, top: 0.1, revs: 17, seam: 0.75, seamDir: 1, cant: 14, length: 6.6 }),
  legcutter: D('Leg-cutter', 'Fingers across the seam: cuts away', PACE, { pace: 0.94, turn: -0.8, top: 0.1, revs: 17, seam: 0.75, seamDir: -1, cant: 14, length: 6.6 }),
  bouncer: D('Bouncer', 'Banged in short to climb at the ribs or the head', PACE, { pace: 1.02, top: -1, revs: 20, seam: 0.35, cant: 12, length: 10.3, risk: 1.15 }),
  yorker: D('Yorker', 'Right in the blockhole', PACE, { pace: 1.01, top: -1, revs: 18, swing: 0, length: 1.35, risk: 1.35 }),
  slower: D('Slower ball', 'Same arm, a fifth less pace: it dips and stops', PACE, { pace: 0.77, turn: 0.35, top: 0.7, revs: 24, cant: 35, length: 5.4, risk: 1.15 }),
  wobble: D('Wobble seam', 'Seam rocking either side of upright: nobody knows which way it goes off the pitch, the bowler included', PACE, { pace: 0.99, top: -1, revs: 16, seam: 1.3, cant: 10, rock: 0.16, rockRate: 11, length: 6.6, risk: 1.05 }),
  knuckle: D('Knuckle ball', 'Pushed out with no spin: dips, and drifts one way and then the other', PACE, { pace: 0.79, top: -1, revs: 0.9, cant: 60, rock: 0.3, rockRate: 1.5, length: 5.0, risk: 1.4 }),
  offbreak: D('Off-break', 'Turns in to the right-hander', FINGER, { turn: 1, top: 0.35, revs: 33, length: 4.2, cant: 20 }),
  armball: D('Arm ball', 'Goes straight on with the arm, a touch quicker', FINGER, { pace: 1.08, swing: 1, top: -0.6, revs: 18, length: 4.0 }),
  doosra: D('Doosra', 'From the off-break action, turns the other way', FINGER, { pace: 0.98, turn: -0.75, top: 0.45, revs: 30, length: 4.2, risk: 1.3, cant: 20 }),
  carrom: D('Carrom ball', 'Flicked off the middle finger: skids away', FINGER, { pace: 1.03, turn: -0.85, top: -0.1, revs: 27, length: 4.3, risk: 1.35, cant: 20 }),
  legbreak: D('Leg-break', 'Drifts in, turns away', WRIST, { turn: -1, top: 0.45, revs: 40, length: 4.0, risk: 1.15, cant: 20 }),
  googly: D('Googly', 'Out of the back of the hand: turns in', WRIST, { pace: 0.98, turn: 0.85, top: 0.55, revs: 37, length: 4.0, risk: 1.35, cant: 20 }),
  topspinner: D('Top-spinner', 'Dips late and kicks', SPIN, { pace: 0.98, turn: -0.12, top: 1, revs: 38, length: 4.3, risk: 1.15, cant: 20 }),
  slider: D('Slider', 'Looks like it will turn and does not', SPIN, { pace: 1.05, turn: -0.15, top: -0.35, revs: 24, length: 3.9, risk: 1.1, cant: 60 }),
  flipper: D('Flipper', 'Squeezed out with back-spin: quick, flat and low', WRIST, { pace: 1.16, turn: 0, top: -1, revs: 34, length: 4.7, risk: 1.4 }),
};

export interface BowlerProfile {
  arm: Arm;
  style: BowlingStyle;
  /** stock speed, km/h */ pace: number;
  /** all 0..1 */ accuracy: number; movement: number; stamina: number;
  /** height of the hand at release, metres */ releaseZ: number;
  /** his own way of running in and bowling, by name: see bowling-style.ts. Without one he bowls like the book */ signature?: string;
  /** what he can bowl, in the order of the number keys */ repertoire: readonly DeliveryKind[];
}

export const REPERTOIRE: Record<BowlingStyle, readonly DeliveryKind[]> = {
  pace: ['outswinger', 'inswinger', 'seam', 'offcutter', 'legcutter', 'slower', 'bouncer', 'yorker', 'reverse', 'wobble', 'knuckle'],
  finger: ['offbreak', 'armball', 'doosra', 'topspinner', 'carrom', 'slider'],
  wrist: ['legbreak', 'googly', 'topspinner', 'slider', 'flipper'],
};

export const paceBowler = (o: Partial<BowlerProfile> = {}): BowlerProfile => ({ arm: 'right', style: 'pace', pace: 138, accuracy: 0.8, movement: 0.75, stamina: 0.75, releaseZ: 2.2, repertoire: REPERTOIRE.pace, ...o });
export const spinBowler = (style: 'finger' | 'wrist', o: Partial<BowlerProfile> = {}): BowlerProfile => ({ arm: 'right', style, pace: style === 'finger' ? 86 : 82, accuracy: 0.8, movement: 0.8, stamina: 0.9, releaseZ: 2.05, repertoire: REPERTOIRE[style], ...o });

/** How a bowler is described on the card. */
export function bowlerLabel(b: BowlerProfile): string {
  if (b.style === 'pace') return `${b.arm === 'left' ? 'Left' : 'Right'}-arm ${b.pace >= 140 ? 'fast' : b.pace >= 128 ? 'fast-medium' : 'medium'}`;
  if (b.style === 'finger') return b.arm === 'left' ? 'Slow left-arm orthodox' : 'Right-arm off-spin';
  return b.arm === 'left' ? 'Left-arm wrist-spin' : 'Right-arm leg-spin';
}

// ---------------------------------------------------------------------------------------------------------------------
// Run-up and release geometry

/** How a bowler comes in, as far as the clock and the release point have to know. */
export interface Approach {
  /** metres of run, and speed at the crease, m/s */ length: number; speed: number;
  /** mean speed over the run as a share of that */ ease: number;
  /** seconds from take-off to the back foot, from there to the front foot, and on to the release */ leap: number; delivery: number; plant: number;
  /** hand at release against the book: higher, further in front, wider on the crease (metres) */ rise?: number; reach?: number; wide?: number;
}
export interface RunUp {
  /** seconds from the start of the run */ tGather: number; /** last push into the bound */ tLeap: number; tBackFoot: number; tFrontFoot: number; tRelease: number; tEnd: number;
  /** metres of run, speed at the crease */ length: number; speed: number;
  /** hand at release, pitch frame */ release: Vec3;
  /** line of the run-up */ y: number;
}

/** Lateral position of the hand at release. A right-armer over the wicket delivers from the -y side of the stumps. */
export function releaseY(arm: Arm, side: Side, wide = 0): number {
  const over = arm === 'right' ? -1 : 1;
  return (side === 'over' ? over * (0.38 + 0.42 * wide) : -over * (0.86 + 0.3 * wide));
}

/** The book's way of coming in. */
function plainApproach(b: BowlerProfile): Approach {
  if (b.style === 'pace') { const q = smooth(115, 150, b.pace); return { length: lerp(14, 22, q), speed: lerp(5.2, 7, q), ease: 0.7, leap: 0.27, delivery: 0.2, plant: 0.1 }; }
  return { length: b.style === 'wrist' ? 7.2 : 6.2, speed: 2.7, ease: 0.66, leap: 0.26, delivery: 0.3, plant: 0.13 };
}

export function planRunUp(b: BowlerProfile, side: Side, wide = 0, by: Approach = plainApproach(b)): RunUp {
  const pace = b.style === 'pace', { length, speed, ease, leap, delivery, plant } = by;
  // the beat of the gather is the last foot going down, a moment before it pushes off
  const tGather = length / (speed * ease), tLeap = tGather + 0.06, tBackFoot = tLeap + leap, tFrontFoot = tBackFoot + delivery, tRelease = tFrontFoot + plant;
  const mid = releaseY(b.arm, side, wide), y = mid + Math.sign(mid) * (by.wide ?? 0), x = PITCH.length - PITCH.popping - (pace ? 0.32 : 0.1) - (by.reach ?? 0);
  return { tGather, tLeap, tBackFoot, tFrontFoot, tRelease, tEnd: tRelease + (pace ? 2.3 : 1.7), length, speed, release: [x, y, b.releaseZ + (by.rise ?? 0)], y: y - (b.arm === 'right' ? 1 : -1) * (pace ? 0.42 : 0.36) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Rhythm, effort, stamina

/** The two beats of the run-up. Errors are fractions of the timing bar: 0 is on the beat, negative early, positive late. */
export interface Rhythm { gather: number; release: number }
export type ReleaseGrade = 'perfect' | 'good' | 'fair' | 'loose' | 'noball';
/** Beyond this on the release beat the front foot is over the line. */
export const OVERSTEP = 0.62;

export function gradeRelease(r: Rhythm): ReleaseGrade {
  if (r.release > OVERSTEP) return 'noball';
  const e = Math.abs(r.release) * 0.75 + Math.abs(r.gather) * 0.35;
  return e < 0.09 ? 'perfect' : e < 0.24 ? 'good' : e < 0.5 ? 'fair' : 'loose';
}

export interface Fatigue { /** 1 fresh, 0 spent */ energy: number; /** overs in the current spell */ spell: number }
export const fresh = (): Fatigue => ({ energy: 1, spell: 0 });
/** One ball bowled. Effort above 1 costs a great deal more. */
export function tire(f: Fatigue, b: BowlerProfile, effort: number): void {
  const cost = (b.style === 'pace' ? 0.0118 : 0.0032) * Math.pow(effort, 3.2) * (1.5 - b.stamina);
  f.energy = clamp01(f.energy - cost);
  f.spell += 1 / 6;
}
/** Overs spent in the field between spells. */
export function rest(f: Fatigue, b: BowlerProfile, overs: number): void { f.energy = clamp01(f.energy + 0.045 * overs * (0.6 + b.stamina)); f.spell = 0; }
export const tiredness = (f: Fatigue): number => 1 - smooth(0.05, 0.75, f.energy);

// ---------------------------------------------------------------------------------------------------------------------
// Lengths and lines

export type LengthZone = 'full-toss' | 'yorker' | 'half-volley' | 'good' | 'back-of-a-length' | 'short' | 'bouncer';
export const LENGTH_LABEL: Record<LengthZone, string> = { 'full-toss': 'Full toss', yorker: 'Yorker', 'half-volley': 'Half volley', good: 'Good length', 'back-of-a-length': 'Back of a length', short: 'Short', bouncer: 'Bouncer' };
export function lengthZone(x: number, style: BowlingStyle): LengthZone {
  const z = style === 'pace' ? PACE_ZONES : SPIN_ZONES;
  for (const [id, to] of z) if (x < to) return id;
  return style === 'pace' ? 'bouncer' : 'short';
}
export const PACE_ZONES: readonly (readonly [LengthZone, number])[] = [['full-toss', 0.35], ['yorker', 2.0], ['half-volley', 5.0], ['good', 7.6], ['back-of-a-length', 9.2], ['short', 10.4], ['bouncer', 14]];
export const SPIN_ZONES: readonly (readonly [LengthZone, number])[] = [['full-toss', 0.35], ['yorker', 1.4], ['half-volley', 3.0], ['good', 5.4], ['back-of-a-length', 6.8], ['short', 14]];

export type LineZone = 'wide-off' | 'outside-off' | 'off-stump' | 'middle' | 'leg-stump' | 'down-leg';
export const LINE_LABEL: Record<LineZone, string> = { 'wide-off': 'Wide of off', 'outside-off': 'Outside off', 'off-stump': 'Off stump', middle: 'Middle', 'leg-stump': 'Leg stump', 'down-leg': 'Down leg' };
export function lineZone(y: number, hand: Hand): LineZone {
  const o = y * offSign(hand);
  return o > 0.6 ? 'wide-off' : o > 0.17 ? 'outside-off' : o > 0.05 ? 'off-stump' : o > -0.05 ? 'middle' : o > -0.17 ? 'leg-stump' : 'down-leg';
}

/** Wide, judged where the ball passes the popping crease. Limited-overs umpires are strict down the leg side. */
export function isWide(y: number, z: number, hand: Hand, strict: boolean, batterY = 0): boolean {
  const o = y * offSign(hand), moved = batterY * offSign(hand);
  if (z > 2.05) return true;
  return o > (strict ? 0.89 : 1.2) + Math.max(0, moved) || o < (strict ? -0.36 : -0.75) + Math.min(0, moved);
}

// ---------------------------------------------------------------------------------------------------------------------
// From plan to ball

export interface DeliveryPlan {
  kind: DeliveryKind;
  side: Side;
  /** aimed pitching point in the pitch frame */ x: number; y: number;
  /** extra seam angle from the player, -1..1 (negative moves the ball further towards -y) */ seam: number;
  /** 0.85 within himself to 1.1 flat out */ effort: number;
  wide?: number;
}

export interface Delivery {
  kind: DeliveryKind;
  side: Side;
  label: string;
  release: Release;
  velocity: Vec3;
  seamDev: number;
  /** 1 lands on the seam, 0 on the leather */ seamHit: number;
  /** where it was meant to pitch, and where it will */ aimX: number; aimY: number; x: number; y: number;
  kmh: number;
  noBall: boolean;
  grade: ReleaseGrade;
  spin: boolean;
}

export interface BowlingContext {
  ball: BallCondition;
  conditions: Conditions;
  batter: Hand;
  fatigue?: Fatigue;
  rng: Rng;
  /** 1 real scatter, 0 lands exactly where it is aimed */ scatter?: number;
  /** the breeze in the frame of the pitch: he aims off for it */ wind?: Wind;
}

/** Seam angle in radians for full swing: Mehta's 20 degrees. */
const SEAM_ANGLE = 0.35;

/**
 * The seam stands about a millimetre proud and is 20 mm wide, so it is under the ball when it lands only if it is within
 * about 16 degrees of upright. Dead upright it bites and goes straight on; a little to one side, the ball lands on the
 * slope of the ridge and is thrown the other way. Greatest at 8 degrees, nothing once the leather gets there first.
 */
export function seamRidge(cantDeg: number): number { const u = cantDeg / 8; return u * Math.exp(0.5 * (1 - u * u)); }
export const seamContact = (cantDeg: number): number => 1 - smooth(12, 21, Math.abs(cantDeg));

export function buildDelivery(b: BowlerProfile, plan: DeliveryPlan, rhythm: Rhythm, c: BowlingContext, run = planRunUp(b, plan.side, plan.wide ?? 0)): Delivery {
  const spec = DELIVERIES[plan.kind], rng = c.rng, spin = b.style !== 'pace';
  const grade = gradeRelease(rhythm), tired = c.fatigue ? tiredness(c.fatigue) : 0;
  const slack = clamp(Math.abs(rhythm.release) * 0.8 + Math.abs(rhythm.gather) * 0.4, 0, 1.2);
  const effort = clamp(plan.effort, 0.8, 1.12);

  // a clean gather is worth pace; a mistimed one, tired legs and holding back all cost it
  const rhythmPace = 1.012 - 0.05 * Math.min(1, Math.abs(rhythm.gather)) - 0.03 * Math.min(1, slack);
  const kmh = b.pace * spec.pace * lerp(1, effort, spin ? 0.6 : 0.85) * rhythmPace * (1 - 0.085 * tired) * (1 + (rng() - 0.5) * 0.018);

  // scatter grows with a loose release, tiredness, effort beyond comfort and the difficulty of the ball
  const loose = (1.35 - b.accuracy) * spec.risk * (0.55 + 2.4 * slack) * (1 + 0.7 * tired) * (1 + 3 * Math.max(0, effort - 1)) * (c.scatter ?? 1);
  let x = plan.x + gauss(rng) * 0.5 * loose - rhythm.release * (spin ? -0.9 : -1.7) * (c.scatter ?? 1);
  let y = plan.y + gauss(rng) * 0.085 * loose;
  x = clamp(x, -1.4, 13.5); y = clamp(y, -1.35, 1.35);

  const arm = b.arm === 'right' ? 1 : -1, away = offSign(c.batter), skill = 0.55 + 0.45 * b.movement, clean = 1 - 0.55 * Math.min(1, slack);
  // swing is named for what it does to this batter; turn belongs to the bowler's arm
  let seam = spec.swing * away * SEAM_ANGLE * skill * clean + plan.seam * 0.22;
  seam = clamp(seam, -0.5, 0.5);
  const rad = spec.revs * 2 * Math.PI * skill * (0.75 + 0.25 * clean), turn = spec.turn * arm, top = spec.top, l = Math.hypot(turn, top) || 1;
  // spin about the line of flight, about the axis across it, and a little about the vertical from the tilt of the wrist
  const roll = (turn / Math.max(1, l)) * rad, over = (top / Math.max(1, l)) * rad, line = Math.hypot(x - run.release[0], y - run.release[1]), ux = (run.release[0] - x) / line, uy = (run.release[1] - y) / line;

  const rev = spec.swing && !spin ? reverseStrength(c.ball, kmh) : 0;
  const wantsReverse = plan.kind === 'reverse';
  // conventional balls are held with the shine opposite the seam; for reverse the bowler turns the shine to the side he wants
  let shiny = seam > 0 ? -1 : 1;
  if (wantsReverse) { shiny = spec.swing * away; seam = -shiny * SEAM_ANGLE * 0.85 * skill * clean; }
  // the ball turns in the plane of its seam, so the axis across the pitch comes round with it: that is what keeps a swinging seam pointing where it was aimed
  const cs = Math.cos(seam), sn = Math.sin(seam), w: Vec3 = [-roll * ux + over * (uy * cs - ux * sn), -roll * uy - over * (ux * cs + uy * sn), roll * 0.24];
  // a seam that wobbles as it goes loses part of the push: holding it steady is most of what makes a swing bowler
  const steady = (0.36 + 0.5 * b.movement) * (0.7 + 0.3 * clean);
  const conv = c.conditions.swing * conventionalStrength(c.ball) * (spin ? 0.6 : steady) * (wantsReverse && rev === 0 ? 0.35 : 1);

  const p: Vec3 = [run.release[0], run.release[1] + gauss(rng) * 0.02, run.release[2] + gauss(rng) * 0.015];
  const release: Release = { p, speed: kmh / KMH, spin: w, seam, conv, rev: wantsReverse ? rev : rev * 0.15, shiny, late: wantsReverse ? 0.8 : 0.35 * b.movement, rho: c.conditions.rho,
    rough: c.ball.rough, wobble: spec.rock, wobbleRate: spec.rockRate * 2 * Math.PI, wobblePhase: spec.rock ? rng() * 2 * Math.PI : 0, wind: c.wind };
  const velocity: Vec3 = [0, 0, 0];
  if (!Number.isFinite(solveRelease(release, x, y, velocity))) solveRelease(release, 6, 0, velocity);

  // how the seam stands as it comes down decides the rest: a cutter knows which way, the others find out
  const cant = gauss(rng) * spec.cant * (1.5 - 0.6 * b.movement) / clean, bite = spec.seamDir ? spec.seamDir * arm * (0.7 + 0.5 * rng()) : seamRidge(cant);
  const seamDev = bite * spec.seam * seamStrength(c.ball) * clean * (0.6 + 0.6 * b.movement);
  return { kind: plan.kind, side: plan.side, label: spec.label, release, velocity, seamDev, seamHit: seamContact(cant), aimX: plan.x, aimY: plan.y, x, y, kmh, noBall: grade === 'noball', grade, spin };
}

/** Lets go of the ball. */
export function launchDelivery(s: BallState, d: Delivery): BallState {
  launchBall(s, d.release.p, d.velocity, d.release.spin, d.release.seam);
  const r = d.release;
  s.seamDev = d.seamDev; s.seamHit = d.seamHit; s.conv = r.conv; s.rev = r.rev; s.shiny = r.shiny; s.late = r.late;
  s.rough = r.rough ?? 0; s.wobble = r.wobble ?? 0; s.wobbleRate = r.wobbleRate ?? 0; s.wobblePhase = r.wobblePhase ?? 0;
  return s;
}

/** Bounce multiplier a ball of this age adds to the pitch's own. */
export const ballBounce = (c: BallCondition): number => hardness(c);

// ---------------------------------------------------------------------------------------------------------------------
// The flight ahead


/**
 * The path a ball will take if nobody touches it, stored at 240 Hz (or as asked). The batter reads it to plan the stroke,
 * the keeper and the fielders to move to it, the umpire to judge a wide. Reused from ball to ball without allocating.
 */
export class BallTrack implements BallPath {
  readonly t: Float64Array;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
  n = 0;
  bounceX = NaN; bounceY = NaN; bounceT = NaN;
  /** the ball came to rest at the last sample */ stopped = false;
  private readonly s = createBall();
  private hint = 0;
  private readonly every: number;

  /** `every` is the number of physics steps per stored sample, `max` the number of samples. */
  constructor(every = 4, max = 1440) {
    this.every = every;
    this.t = new Float64Array(max); this.x = new Float64Array(max); this.y = new Float64Array(max); this.z = new Float64Array(max);
  }

  /** Runs a copy of the ball on until it is past `endX`, has stopped, or `maxT` is reached. */
  trace(from: BallState, env: SurfaceEnv | null, endX = -14, maxT = 4): this {
    const s = copyBall(this.s, from), t1 = from.t + maxT;
    this.n = 0; this.hint = 0; this.stopped = false;
    this.push(s);
    while (this.n < this.t.length && s.t < t1) {
      for (let i = 0; i < this.every; i++) stepBall(s, STEP, env);
      this.push(s);
      if (s.rolling && s.vx * s.vx + s.vy * s.vy < 0.01) { this.stopped = true; break; }
      if (s.x < endX) break;
    }
    this.bounceX = s.bounceX; this.bounceY = s.bounceY; this.bounceT = s.bounceT;
    return this;
  }
  private push(s: BallState): void { const n = this.n++; this.t[n] = s.t; this.x[n] = s.x; this.y[n] = s.y; this.z[n] = s.z; }

  private index(t: number): number {
    const T = this.t, n = this.n;
    if (n < 2 || t <= T[0]) return 0;
    if (t >= T[n - 1]) return n - 2;
    const i = clamp(Math.floor(((t - T[0]) / (T[n - 1] - T[0])) * (n - 1)), 0, n - 2);
    this.hint = i;
    while (this.hint > 0 && T[this.hint] > t) this.hint--;
    while (this.hint < n - 2 && T[this.hint + 1] < t) this.hint++;
    return this.hint;
  }
  at(t: number, out: Vec3): Vec3 {
    const i = this.index(t), T = this.t, f = this.n < 2 ? 0 : clamp01((t - T[i]) / (T[i + 1] - T[i]));
    out[0] = lerp(this.x[i], this.x[i + 1], f); out[1] = lerp(this.y[i], this.y[i + 1], f); out[2] = lerp(this.z[i], this.z[i + 1], f);
    return out;
  }
  velocityAt(t: number, out: Vec3): Vec3 {
    const i = this.index(t), d = this.t[i + 1] - this.t[i] || 1;
    out[0] = (this.x[i + 1] - this.x[i]) / d; out[1] = (this.y[i + 1] - this.y[i]) / d; out[2] = (this.z[i + 1] - this.z[i]) / d;
    return out;
  }
  timeAtX(x: number): number {
    const X = this.x;
    for (let i = 1; i < this.n; i++) if (X[i] <= x && X[i - 1] > x) return lerp(this.t[i - 1], this.t[i], (X[i - 1] - x) / (X[i - 1] - X[i]));
    return NaN;
  }
  /** Position as the ball passes a distance in front of (or behind) the stumps; false if it never gets there. */
  crossing(x: number, out: Vec3): boolean {
    const t = this.timeAtX(x);
    if (!Number.isFinite(t)) return false;
    this.at(t, out);
    return true;
  }
}

/** Degrees the ball turned or seamed at the first bounce, positive towards +y. */
export function deviation(before: ArrayLike<number>, after: ArrayLike<number>): number {
  return (Math.atan2(after[1], -after[0]) - Math.atan2(before[1], -before[0])) / DEG;
}
