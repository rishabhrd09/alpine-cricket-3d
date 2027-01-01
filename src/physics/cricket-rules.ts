// The Laws as code: field geometry, naming strokes, lbw, scoring with every kind of extra and dismissal, overs, strike,
// innings, formats and results. No physics and no rendering.
import { DEG } from '../core/math.ts';
import { BALL, PITCH } from './cricket-ball.ts';
import type { BallKind } from './ball-condition.ts';
import type { WicketCall } from './cricket-ball.ts';

export type Hand = 'right' | 'left';

/** Direction of the off side in the pitch frame: a right-hander facing the bowler (+x) has it on -y. */
export const offSign = (hand: Hand): number => (hand === 'left' ? 1 : -1);

/**
 * Field angle of a direction: 0 straight back past the bowler, +90 square on the off side (point), -90 square on the leg
 * side, +-180 behind the wicket. Degrees.
 */
export function fieldAngle(vx: number, vy: number, hand: Hand): number { return Math.atan2(vy * offSign(hand), vx) / DEG; }
/** Unit direction in the pitch frame of a field angle in degrees. */
export function fieldDirection(angle: number, hand: Hand, out: [number, number] = [0, 0]): [number, number] {
  out[0] = Math.cos(angle * DEG); out[1] = Math.sin(angle * DEG) * offSign(hand);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Strokes

export interface ShotInfo {
  contact: boolean;
  swung?: boolean;
  /** 1 face, -1 back, 2 edge, 3 handle or glove */ face?: number;
  exit?: ArrayLike<number>;
  exitSpeed?: number;
  /** unit vector grip to toe at contact */ batAxis?: ArrayLike<number>;
  contactZ?: number;
  hand?: Hand;
  batSpeed?: number;
  lowStance?: boolean;
  /** the stroke the batter set out to play */ intent?: string;
}
export interface ShotName { id: string; name: string }

const CROSS_INTENT = new Set(['pull', 'hook', 'cut', 'latecut', 'sweep', 'reversesweep', 'slogsweep', 'uppercut', 'slog', 'paddle', 'frontpull', 'jab', 'swat', 'switchhit']);
const LOW_INTENT = new Set(['sweep', 'reversesweep', 'slogsweep', 'paddle']);

/** Names a stroke from what the ball did off the bat, not only from what was intended. */
export function classifyShot(info: ShotInfo): ShotName {
  const hand = info.hand ?? 'right', intent = info.intent ?? '';
  if (!info.contact || !info.exit) return info.swung ? { id: 'miss', name: 'Play and miss' } : { id: 'leave', name: 'Leave' };
  const vx = info.exit[0], vy = info.exit[1], vz = info.exit[2];
  const ang = fieldAngle(vx, vy, hand), a = Math.abs(ang), off = ang >= 0;
  if (info.face === 3) return { id: 'glove', name: 'Off the glove' };
  if (info.face === 2) return { id: 'edge', name: a > 110 ? (off ? 'Outside edge' : 'Inside edge') : off ? 'Thick outside edge' : 'Inside edge' };
  const h = Math.hypot(vx, vy), elev = Math.atan2(vz, Math.max(1e-6, h)) / DEG, speed = info.exitSpeed ?? Math.hypot(vx, vy, vz);
  // the blade more across than down, or a cross-batted stroke the batter chose (a sweep's blade slopes down)
  const cross = Math.abs(info.batAxis?.[2] ?? -1) < 0.55 || CROSS_INTENT.has(intent);
  const low = !!info.lowStance || LOW_INTENT.has(intent), z = info.contactZ ?? 0.5;
  const lofted = elev > 14 && speed > 15;
  const loft = (s: ShotName): ShotName => (lofted ? { id: `lofted-${s.id}`, name: `Lofted ${s.name.charAt(0).toLowerCase()}${s.name.slice(1)}` } : s);
  if (intent === 'scoop' && a > 120) return { id: 'scoop', name: 'Scoop over the keeper' };
  if (intent === 'reverseramp' && a > 120) return { id: 'reverse-ramp', name: 'Reverse ramp' };
  if (intent === 'switchhit' && off && a > 40) return { id: 'switch-hit', name: 'Switch hit' };
  if (intent === 'swat' && a < 40) return { id: 'flat-bat', name: 'Flat-batted down the ground' };
  if (intent === 'uppercut' && off && a > 90) return { id: 'upper-cut', name: 'Upper cut' };
  if (intent === 'steer' && off && a > 95) return { id: 'steer', name: 'Steered to third' };
  if (intent === 'paddle' && !off && a > 120) return { id: 'paddle', name: 'Paddle sweep' };
  if (lofted && a < 120 && (!off || a < 15)) {
    if (intent === 'slog') return { id: 'slog', name: a < 35 ? 'Slog over long-on' : 'Slog over mid-wicket' };
    if (intent === 'pickup' && a > 25) return { id: 'pick-up', name: a > 75 ? 'Pick-up over square leg' : 'Pick-up over mid-wicket' };
  }
  const defending = intent === 'defence' || intent === 'backdefence', gentle = speed < 11 && (info.batSpeed ?? 0) < 7 && !cross;
  // a stroke meant for runs and played softly is a push, not a block
  if (gentle && intent && !defending && intent !== 'glance' && speed > 3.5 && a > 14 && a < 125) return off ? { id: 'push', name: 'Pushed into the off side' } : { id: 'work', name: 'Worked to leg' };
  if ((defending && speed < 17) || (gentle && intent !== 'glance')) {
    return z > 0.75 || intent === 'backdefence' ? { id: 'back-defence', name: 'Back-foot defence' } : { id: 'forward-defence', name: 'Forward defence' };
  }
  if (cross) {
    if (intent === 'reversesweep' && off) return { id: 'reverse-sweep', name: 'Reverse sweep' };
    if (!off && low && a > 40) return lofted && a < 105 ? { id: 'slog-sweep', name: 'Slog sweep' } : { id: 'sweep', name: 'Sweep' };
    if (off && a > 55 && a < 140) return a > 112 || intent === 'latecut' ? { id: 'late-cut', name: 'Late cut' } : loft({ id: 'cut', name: 'Square cut' });
    if (off && a >= 140) return { id: 'late-cut', name: 'Late cut' };
    if (!off && a > 40 && a < 150) return z > 1.35 ? { id: 'hook', name: 'Hook' } : intent === 'jab' ? { id: 'short-arm-jab', name: 'Short-arm jab' } : loft({ id: 'pull', name: intent === 'frontpull' ? 'Front-foot pull' : 'Pull' });
    if (!off && a >= 150) return { id: 'glance', name: 'Fine glance' };
    if (off && a <= 55) return loft({ id: 'slash', name: 'Slash through cover' });
  }
  if (intent === 'punch' && !lofted && a <= 80) return { id: 'back-foot-punch', name: off || a <= 12 ? 'Back-foot punch' : 'Punched through mid-on' };
  if (a <= 12) return loft({ id: 'straight-drive', name: 'Straight drive' });
  if (off) {
    if (a <= 32) return loft({ id: 'off-drive', name: 'Off drive' });
    if (a <= 75) return lofted && intent === 'insideout' ? { id: 'inside-out', name: 'Inside-out over cover' } : loft({ id: 'cover-drive', name: 'Cover drive' });
    if (a <= 115) return loft({ id: 'square-drive', name: 'Square drive' });
    return { id: 'late-cut', name: 'Late cut' };
  }
  if (a <= 35) return loft({ id: 'on-drive', name: 'On drive' });
  if (a <= 120) return loft({ id: 'flick', name: a > 70 ? 'Flick off the pads' : 'Flick through mid-wicket' });
  return { id: 'glance', name: 'Leg glance' };
}

/** The rope: an ellipse about the middle of the ground. */
export interface Boundary { centreX: number; centreY: number; rx: number; ry: number; /** above 1 outside the rope */ k(x: number, y: number): number }
export function makeBoundary({ centreX = 10.06, centreY = 0, rx = 64, ry = 48 } = {}): Boundary {
  return {
    centreX, centreY, rx, ry,
    k(x, y) { const u = (x - centreX) / rx, v = (y - centreY) / ry; return Math.sqrt(u * u + v * v); },
  };
}

/** Runs two batters complete while a ball is fielded `tCollect` s after the stroke and thrown `throwDist` m to the stumps. */
export function runsFromFielding(tCollect: number, throwDist: number): number {
  if (!(tCollect >= 0)) return 0;
  const t = tCollect + 0.45 + throwDist / 27;
  return t < 3.4 ? 0 : Math.min(3, 1 + Math.floor((t - 3.4) / 3));
}

// ---------------------------------------------------------------------------------------------------------------------
// Leg before wicket

export type LineCall = 'in-line' | 'umpires-call' | 'outside-off' | 'outside-leg';
export interface LbwEvidence {
  pitching: LineCall | 'full-toss';
  impact: LineCall;
  wickets: WicketCall;
  /** false when the batter offered no stroke */ stroke: boolean;
  /** the ball touched bat or glove first */ bat: boolean;
}

/** Where a ball stands relative to the lines of the wicket, by the centre of the ball. */
export function lineCall(y: number, hand: Hand, impact = false): LineCall {
  const o = y * offSign(hand), w = PITCH.halfWicket, r = BALL.radius;
  if (Math.abs(o) <= w) return 'in-line';
  if (impact && Math.abs(o) <= w + r) return 'umpires-call';
  return o > 0 ? 'outside-off' : 'outside-leg';
}

export type LbwVerdict = 'out' | 'not-out' | 'umpires-call';
/** What ball tracking says. 'umpires-call' leaves the on-field decision standing. */
export function lbwVerdict(e: LbwEvidence): { verdict: LbwVerdict; reason: string } {
  if (e.bat) return { verdict: 'not-out', reason: 'Bat first' };
  if (e.pitching === 'outside-leg') return { verdict: 'not-out', reason: 'Pitched outside leg' };
  if (e.stroke && e.impact === 'outside-off') return { verdict: 'not-out', reason: 'Impact outside off' };
  if (e.impact === 'outside-leg') return { verdict: 'not-out', reason: 'Impact outside leg' };
  if (e.wickets === 'missing') return { verdict: 'not-out', reason: 'Missing the stumps' };
  if (e.wickets === 'umpires-call') return { verdict: 'umpires-call', reason: 'Clipping: umpire’s call' };
  if (e.stroke && e.impact === 'umpires-call') return { verdict: 'umpires-call', reason: 'Impact: umpire’s call' };
  return { verdict: 'out', reason: 'Hitting the stumps' };
}

// ---------------------------------------------------------------------------------------------------------------------
// Formats

export type FormatId = 'nets' | 'superover' | 't5' | 't10' | 't20' | 'odi' | 'test' | 'chase' | 'freeroam';

/** Overs [from, to) during which at most `out` fielders may stand outside the 30-yard circle. */
export interface FieldPhase { from: number; to: number; out: number; name: string }

export interface Format {
  id: FormatId;
  label: string;
  note: string;
  /** overs per innings; Infinity when unlimited */ overs: number;
  /** innings each side bats */ innings: 1 | 2;
  /** wickets that end an innings */ wickets: number;
  ball: BallKind;
  phases: readonly FieldPhase[];
  /** overs a bowler may bowl in an innings */ bowlerMax: number;
  freeHit: boolean;
  reviews: number;
  /** a new ball may be taken after this many overs */ newBall: number;
  /** total overs in the match when it can be drawn */ matchOvers: number;
  /** deliveries above shoulder height allowed in an over */ bouncers: number;
}

const NO_LIMIT: readonly FieldPhase[] = [{ from: 0, to: Infinity, out: 9, name: '' }];
const INF = Infinity;
export const FORMATS: Record<FormatId, Format> = {
  nets: { id: 'nets', label: 'Nets', note: 'Practice for as long as you like, any bowler, any pitch', overs: INF, innings: 1, wickets: INF, ball: 'red', phases: NO_LIMIT, bowlerMax: INF, freeHit: false, reviews: INF, newBall: INF, matchOvers: INF, bouncers: 9 },
  superover: { id: 'superover', label: 'Super Over', note: 'Six balls a side, two wickets', overs: 1, innings: 1, wickets: 2, ball: 'white', phases: [{ from: 0, to: 1, out: 5, name: '' }], bowlerMax: 1, freeHit: true, reviews: 1, newBall: INF, matchOvers: INF, bouncers: 2 },
  t5: { id: 't5', label: 'T5 Sprint', note: 'Five overs a side', overs: 5, innings: 1, wickets: 10, ball: 'white', phases: [{ from: 0, to: 2, out: 2, name: 'Powerplay' }, { from: 2, to: 5, out: 5, name: '' }], bowlerMax: 1, freeHit: true, reviews: 1, newBall: INF, matchOvers: INF, bouncers: 2 },
  t10: { id: 't10', label: 'T10', note: 'Ten overs a side', overs: 10, innings: 1, wickets: 10, ball: 'white', phases: [{ from: 0, to: 3, out: 2, name: 'Powerplay' }, { from: 3, to: 10, out: 5, name: '' }], bowlerMax: 2, freeHit: true, reviews: 1, newBall: INF, matchOvers: INF, bouncers: 2 },
  t20: { id: 't20', label: 'T20', note: 'Twenty overs a side', overs: 20, innings: 1, wickets: 10, ball: 'white', phases: [{ from: 0, to: 6, out: 2, name: 'Powerplay' }, { from: 6, to: 20, out: 5, name: '' }], bowlerMax: 4, freeHit: true, reviews: 2, newBall: INF, matchOvers: INF, bouncers: 2 },
  odi: { id: 'odi', label: 'One-Day', note: 'Fifty overs a side', overs: 50, innings: 1, wickets: 10, ball: 'white', phases: [{ from: 0, to: 10, out: 2, name: 'Powerplay 1' }, { from: 10, to: 40, out: 4, name: 'Powerplay 2' }, { from: 40, to: 50, out: 5, name: 'Powerplay 3' }], bowlerMax: 10, freeHit: true, reviews: 2, newBall: INF, matchOvers: INF, bouncers: 2 },
  test: { id: 'test', label: 'Test Match', note: 'Two innings each over five days', overs: INF, innings: 2, wickets: 10, ball: 'red', phases: NO_LIMIT, bowlerMax: INF, freeHit: false, reviews: 3, newBall: 80, matchOvers: 450, bouncers: 2 },
  chase: { id: 'chase', label: 'Target Chase', note: 'A total on the board and not many balls to get it', overs: 5, innings: 1, wickets: 5, ball: 'white', phases: [{ from: 0, to: INF, out: 5, name: '' }], bowlerMax: 2, freeHit: true, reviews: 1, newBall: INF, matchOvers: INF, bouncers: 2 },
  freeroam: { id: 'freeroam', label: 'Free Roam', note: 'Walk the ground, the village and the lake shore', overs: 0, innings: 1, wickets: INF, ball: 'red', phases: NO_LIMIT, bowlerMax: INF, freeHit: false, reviews: 0, newBall: INF, matchOvers: INF, bouncers: 0 },
};

/** The fielding restriction in force after `balls` legal balls. */
export function fieldPhase(f: Format, balls: number): FieldPhase {
  const over = Math.floor(balls / 6);
  for (const p of f.phases) if (over >= p.from && over < p.to) return p;
  return f.phases[f.phases.length - 1];
}

// ---------------------------------------------------------------------------------------------------------------------
// Match state

export type DismissalKind = 'bowled' | 'caught' | 'lbw' | 'runout' | 'stumped' | 'hitwicket' | 'retired';
/** Dismissals the bowler is credited with. */
const BOWLERS_WICKET: Record<DismissalKind, boolean> = { bowled: true, caught: true, lbw: true, stumped: true, hitwicket: true, runout: false, retired: false };

export interface Dismissal {
  kind: DismissalKind;
  bowler: number;
  /** fielder or keeper involved, -1 for none */ fielder: number;
}
export interface BatterLine { id: number; runs: number; balls: number; fours: number; sixes: number; out: Dismissal | null }
export interface BowlerLine { id: number; balls: number; runs: number; wickets: number; maidens: number; dots: number; wides: number; noballs: number }
export interface Extras { wides: number; noballs: number; byes: number; legbyes: number }
export interface FallOfWicket { runs: number; balls: number; batter: number; partnership: number }

export interface BallRecord {
  symbol: string;
  /** runs added to the total by this ball */ total: number;
  batRuns: number;
  legal: boolean;
  wicket: DismissalKind | null;
  boundary: 0 | 4 | 6;
  striker: number; bowler: number;
  over: number;
  /** where it went and where it landed, for the wagon wheel and the pitch map */
  angle: number; distance: number; shot: string;
  pitchX: number; pitchY: number; stumpY: number; stumpZ: number; kmh: number;
}

export interface Innings {
  /** index of the batting side */ side: 0 | 1;
  runs: number; wickets: number; balls: number;
  extras: Extras;
  batters: BatterLine[];
  /** indexes into `batters` */ striker: number; nonStriker: number;
  bowlers: BowlerLine[];
  /** index into `bowlers`; -1 before the over is given to someone */ bowler: number; lastBowler: number;
  over: BallRecord[];
  /** runs conceded by the bowler in this over, for maidens */ overRuns: number;
  log: BallRecord[];
  fow: FallOfWicket[];
  partnership: { runs: number; balls: number };
  freeHit: boolean;
  target: number | null;
  closed: boolean;
  declared: boolean;
  /** runs at the end of each over, for the worm */ worm: number[];
}

export interface Match {
  format: Format;
  teams: [string, string];
  innings: Innings[];
  /** order in which the sides bat */ order: (0 | 1)[];
  current: number;
  reviews: [number, number];
  oversBowled: number;
  done: boolean;
  winner: 0 | 1 | null;
  result: string;
}

export interface MatchOptions {
  teams?: [string, string];
  /** side that bats first */ first?: 0 | 1;
  /** a chase starts with this target already set */ target?: number;
  overs?: number; wickets?: number;
  /** a Test over one innings each */ innings?: 1 | 2;
}

/** An innings with nothing on the card yet. */
export function freshInnings(side: 0 | 1, target: number | null): Innings {
  return {
    side, runs: 0, wickets: 0, balls: 0, extras: { wides: 0, noballs: 0, byes: 0, legbyes: 0 },
    batters: [newBatter(0), newBatter(1)], striker: 0, nonStriker: 1, bowlers: [], bowler: -1, lastBowler: -1,
    over: [], overRuns: 0, log: [], fow: [], partnership: { runs: 0, balls: 0 }, freeHit: false, target, closed: false, declared: false, worm: [],
  };
}
const newBatter = (id: number): BatterLine => ({ id, runs: 0, balls: 0, fours: 0, sixes: 0, out: null });

export function createMatch(id: FormatId = 'nets', o: MatchOptions = {}): Match {
  const base = FORMATS[id], first = o.first ?? 0;
  const format: Format = { ...base, overs: o.overs ?? base.overs, wickets: o.wickets ?? base.wickets, innings: o.innings ?? base.innings };
  // twenty overs a side in whites: nobody bowls more than a fifth of them
  if (id === 'test' && o.overs) { format.label = `${o.overs} overs in whites`; format.bowlerMax = Math.ceil(o.overs / 5); format.matchOvers = INF; }
  const second = (1 - first) as 0 | 1;
  const single = id === 'nets' || id === 'chase' || id === 'freeroam';
  const order: (0 | 1)[] = single ? [first] : format.innings === 2 ? [first, second, first, second] : [first, second];
  return {
    format, teams: o.teams ?? ['Home', 'Visitors'], order, innings: [freshInnings(order[0], id === 'chase' ? (o.target ?? 52) : null)],
    current: 0, reviews: [format.reviews, format.reviews], oversBowled: 0, done: false, winner: null, result: '',
  };
}

export const innings = (m: Match): Innings => m.innings[m.current];
export const oversText = (balls: number): string => `${Math.floor(balls / 6)}.${balls % 6}`;
/** The same in a sentence: "one over", "20 overs", "3 balls", "4.2 overs". */
export const oversWords = (balls: number): string => (balls === 6 ? 'one over' : balls < 6 ? `${balls} ball${balls === 1 ? '' : 's'}` : `${balls % 6 ? oversText(balls) : balls / 6} overs`);
export const strikerLine = (i: Innings): BatterLine => i.batters[i.striker];
export const nonStrikerLine = (i: Innings): BatterLine => i.batters[i.nonStriker];
export const totalExtras = (i: Innings): number => i.extras.wides + i.extras.noballs + i.extras.byes + i.extras.legbyes;
export const runRate = (i: Innings): number => (i.balls ? (i.runs * 6) / i.balls : 0);

/** Gives the next over to a bowler (team index of the player). */
export function setBowler(m: Match, id: number): BowlerLine {
  const i = innings(m);
  let k = i.bowlers.findIndex((b) => b.id === id);
  if (k < 0) { i.bowlers.push({ id, balls: 0, runs: 0, wickets: 0, maidens: 0, dots: 0, wides: 0, noballs: 0 }); k = i.bowlers.length - 1; }
  i.bowler = k;
  return i.bowlers[k];
}

/** True if a bowler may start the coming over. */
export function mayBowl(m: Match, id: number): boolean {
  const i = innings(m), b = i.bowlers.find((l) => l.id === id);
  if (i.lastBowler >= 0 && i.bowlers[i.lastBowler].id === id) return false;
  return !b || Math.floor(b.balls / 6) < m.format.bowlerMax;
}

export interface BallOutcome {
  /** runs completed, by running or by the boundary, whoever they are credited to */ runs?: number;
  boundary?: 0 | 4 | 6;
  /** the delivery was illegal */ extra?: 'wide' | 'noball' | null;
  /** runs did not come off the bat */ byes?: 'bye' | 'legbye' | null;
  wicket?: DismissalKind | null;
  /** who is out; only a run out can be the non-striker */ who?: 'striker' | 'nonStriker';
  fielder?: number;
  /** run out: the new batter comes in at the striker's end */ atStrikersEnd?: boolean;
  angle?: number; distance?: number; shot?: string;
  pitchX?: number; pitchY?: number; stumpY?: number; stumpZ?: number; kmh?: number;
}

export interface BallResult {
  record: BallRecord;
  overDone: boolean;
  inningsDone: boolean;
  matchDone: boolean;
  milestone: 50 | 100 | 150 | 200 | null;
  /** the last six deliveries' tally if the bowler took a hat-trick or five wickets */ bowlingFeat: 'hattrick' | 'fivefor' | null;
}

/** Scores one delivery and moves the match on: strike, over, wicket, innings and result. */
export function recordBall(m: Match, o: BallOutcome): BallResult {
  const i = innings(m), f = m.format, ran = o.runs ?? 0;
  const noball = o.extra === 'noball', wide = o.extra === 'wide', legal = !o.extra;
  if (i.bowler < 0) setBowler(m, 10);
  const bat = strikerLine(i), bowl = i.bowlers[i.bowler];
  let wicket = o.wicket ?? null;
  // nobody can be bowled, caught, lbw or stumped off a no-ball or a free hit; a wide can only be stumped, run out or hit wicket
  if (wicket && wicket !== 'runout' && (noball || (i.freeHit && wicket !== 'retired'))) wicket = null;
  if (wicket && wide && (wicket === 'bowled' || wicket === 'caught' || wicket === 'lbw')) wicket = null;
  const penalty = legal ? 0 : 1, scored = wicket && wicket !== 'runout' && wicket !== 'retired' ? 0 : ran;
  const offBat = !wide && !o.byes ? scored : 0;
  const total = scored + penalty;

  i.runs += total;
  i.partnership.runs += total;
  if (wide) i.extras.wides += total;
  else {
    if (noball) i.extras.noballs += 1;
    if (o.byes === 'bye') i.extras.byes += scored; else if (o.byes === 'legbye') i.extras.legbyes += scored;
  }
  const before = bat.runs;
  bat.runs += offBat;
  if (!wide) { bat.balls++; i.partnership.balls++; }
  if (offBat && o.boundary === 4) bat.fours++;
  if (offBat && o.boundary === 6) bat.sixes++;

  const charged = wide ? total : offBat + penalty;
  bowl.runs += charged;
  i.overRuns += charged;
  if (wide) bowl.wides++;
  if (noball) bowl.noballs++;
  if (legal) { bowl.balls++; i.balls++; m.oversBowled += 1 / 6; if (total === 0) bowl.dots++; }

  let symbol = '';
  if (wide) symbol = ran ? `${ran + 1}wd` : 'wd';
  else if (noball) symbol = ran ? `${ran}nb` : 'nb';
  else if (o.byes && scored) symbol = `${scored}${o.byes === 'bye' ? 'b' : 'lb'}`;
  else symbol = scored === 0 ? '•' : String(scored);
  if (wicket) symbol = 'W';

  const record: BallRecord = {
    symbol, total, batRuns: offBat, legal, wicket, boundary: o.boundary ?? 0, striker: bat.id, bowler: bowl.id, over: Math.floor((i.balls - (legal ? 1 : 0)) / 6),
    angle: o.angle ?? 0, distance: o.distance ?? 0, shot: o.shot ?? '', pitchX: o.pitchX ?? NaN, pitchY: o.pitchY ?? NaN,
    stumpY: o.stumpY ?? NaN, stumpZ: o.stumpZ ?? NaN, kmh: o.kmh ?? 0,
  };
  i.over.push(record);
  i.log.push(record);

  // the batters cross on every odd run
  if (ran % 2 === 1 && !(wicket && wicket !== 'runout')) swapStrike(i);

  let feat: BallResult['bowlingFeat'] = null;
  if (wicket) {
    // after a run out the batters' ends decide who is on strike; `who` names the batter by where they started
    const outIndex = o.who === 'nonStriker' ? i.batters.indexOf(bat) === i.striker ? i.nonStriker : i.striker : i.batters.indexOf(bat);
    const line = i.batters[outIndex];
    line.out = { kind: wicket, bowler: bowl.id, fielder: o.fielder ?? -1 };
    if (wicket !== 'retired') i.wickets++;
    if (BOWLERS_WICKET[wicket]) {
      bowl.wickets++;
      if (bowl.wickets === 5) feat = 'fivefor';
      const mine = i.log.filter((r) => r.bowler === bowl.id && r.legal).slice(-3);
      if (mine.length === 3 && mine.every((r) => r.wicket && BOWLERS_WICKET[r.wicket])) feat = 'hattrick';
    }
    i.fow.push({ runs: i.runs, balls: i.balls, batter: line.id, partnership: i.partnership.runs });
    i.partnership = { runs: 0, balls: 0 };
    if (i.wickets < f.wickets && i.batters.length < 11) {
      i.batters.push(newBatter(i.batters.length));
      const fresh = i.batters.length - 1, other = outIndex === i.striker ? i.nonStriker : i.striker;
      const strikersEnd = wicket === 'runout' ? (o.atStrikersEnd ?? true) : true;
      if (strikersEnd) { i.striker = fresh; i.nonStriker = other; } else { i.striker = other; i.nonStriker = fresh; }
    }
  }

  // a no-ball in limited-overs cricket makes the next ball a free hit, and a free hit that is itself illegal is bowled again
  if (f.freeHit && noball) i.freeHit = true; else if (legal) i.freeHit = false;

  const overDone = legal && i.balls % 6 === 0;
  if (overDone) {
    if (i.overRuns === 0) bowl.maidens++;
    i.lastBowler = i.bowler;
    i.bowler = -1;
    i.overRuns = 0;
    i.worm.push(i.runs);
    swapStrike(i);
  }

  let milestone: BallResult['milestone'] = null;
  for (const ms of [50, 100, 150, 200] as const) if (before < ms && bat.runs >= ms) milestone = ms;

  const inningsDone = closeIfFinished(m, i);
  return { record, overDone, inningsDone, matchDone: m.done, milestone, bowlingFeat: feat };
}

/** The balls of the over in progress, or of the one just finished. */
export function thisOver(i: Innings): BallRecord[] {
  if (i.over.length && i.balls % 6 === 0 && i.over.filter((r) => r.legal).length >= 6) return i.over;
  return i.over;
}
/** Clears the over display when a new over starts. */
export function startOver(i: Innings): void { i.over = []; }

function swapStrike(i: Innings): void { const s = i.striker; i.striker = i.nonStriker; i.nonStriker = s; }

function closeIfFinished(m: Match, i: Innings): boolean {
  const f = m.format;
  const chased = i.target !== null && i.runs >= i.target;
  const allOut = i.wickets >= f.wickets, overs = i.balls >= f.overs * 6;
  const time = f.matchOvers !== INF && m.oversBowled >= f.matchOvers - 1e-6;
  if (!chased && !allOut && !overs && !time) return false;
  i.closed = true;
  settle(m, i, chased, time);
  return true;
}

/** The batting captain declares. */
export function declare(m: Match): void {
  const i = innings(m);
  i.closed = true; i.declared = true;
  settle(m, i, false, false);
}

const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;
/** Runs by which `side` leads across the match so far. */
export function lead(m: Match, side: 0 | 1): number { return m.innings.reduce((s, x) => s + (x.side === side ? x.runs : -x.runs), 0); }

function settle(m: Match, i: Innings, chased: boolean, time: boolean): void {
  const f = m.format, name = (s: number): string => m.teams[s];
  const finish = (winner: 0 | 1 | null, text: string): void => { m.done = true; m.winner = winner; m.result = text; };
  if (f.id === 'nets' || f.id === 'freeroam') return finish(null, '');
  if (f.id === 'chase') {
    if (chased) return finish(i.side, `Won by ${plural(f.wickets - i.wickets, 'wicket')} with ${plural(f.overs * 6 - i.balls, 'ball')} to spare`);
    if (i.runs === (i.target ?? 0) - 1) return finish(null, 'Scores level');
    return finish((1 - i.side) as 0 | 1, `Fell ${plural((i.target ?? 0) - 1 - i.runs, 'run')} short`);
  }
  if (chased) return finish(i.side, `${name(i.side)} won by ${plural(f.wickets - i.wickets, 'wicket')}`);
  const last = m.current === m.order.length - 1;
  if (last) {
    const need = (i.target ?? 0) - 1 - i.runs, other = (1 - i.side) as 0 | 1;
    if (time && i.wickets < f.wickets) return finish(null, 'Match drawn');
    return need === 0 ? finish(null, 'Match tied') : finish(other, `${name(other)} won by ${plural(need, 'run')}`);
  }
  if (time) return finish(null, 'Match drawn');
  // an innings victory: the side that has batted twice is still behind
  if (f.innings === 2 && m.innings.filter((x) => x.side === i.side).length === 2 && lead(m, i.side) < 0) {
    const w = (1 - i.side) as 0 | 1;
    return finish(w, `${name(w)} won by an innings and ${plural(-lead(m, i.side), 'run')}`);
  }
}

/** True when the side now due to bat again could be asked to follow on. */
export function canFollowOn(m: Match): boolean {
  return m.format.innings === 2 && m.current === 1 && m.innings[1].closed && !m.done && lead(m, m.innings[0].side) >= 200;
}

/** Opens the next innings, working out the target when it is the last one. */
export function nextInnings(m: Match, followOn = false): Innings {
  if (m.done) return innings(m);
  if (followOn && canFollowOn(m)) m.order = [m.order[0], m.order[1], m.order[1], m.order[0]];
  m.current++;
  const side = m.order[m.current], last = m.current === m.order.length - 1;
  const target = last ? 1 - lead(m, side) : null;
  m.innings.push(freshInnings(side, target));
  m.reviews = [m.format.reviews, m.format.reviews];
  return innings(m);
}

/** Runs needed and balls left in a chase, or null when nothing is being chased. */
export function chaseState(m: Match): { need: number; balls: number; rate: number } | null {
  const i = innings(m);
  if (i.target === null) return null;
  const need = Math.max(0, i.target - i.runs), balls = Math.max(0, m.format.overs * 6 - i.balls);
  return { need, balls, rate: Number.isFinite(balls) && balls > 0 ? (need * 6) / balls : 0 };
}

/** One-line scorecard entry for how a batter got out. */
export function dismissalText(d: Dismissal | null, name: (id: number) => string): string {
  if (!d) return 'not out';
  const b = name(d.bowler), f = d.fielder >= 0 ? name(d.fielder) : '';
  switch (d.kind) {
    case 'bowled': return `b ${b}`;
    case 'caught': return d.fielder === d.bowler ? `c & b ${b}` : `c ${f || 'sub'} b ${b}`;
    case 'lbw': return `lbw b ${b}`;
    case 'stumped': return `st ${f} b ${b}`;
    case 'hitwicket': return `hit wicket b ${b}`;
    case 'runout': return f ? `run out (${f})` : 'run out';
    default: return 'retired';
  }
}
