// One match, ball by ball, without a renderer: people, ball, stumps, umpires and scorebook advance together under
// `step(dt)`. A view draws it, a player or a computer captain steers either side, and the tests play whole games in Node.
//
// Everything runs in the pitch frame of the end being bowled to: the striker's middle stump is the origin and the bowler
// comes from +x. When an over ends the frame turns half a circle about the middle of the pitch (`end` flips) and every
// person's coordinates turn with it, so on the ground nobody has moved.
import { clamp, clamp01, gauss, lerp, mulberry32, smooth } from '../core/math.ts';
import type { Quat, Rng, Vec3 } from '../core/math.ts';
import { BALL, KMH, PITCH, STEP, capsuleToi, collideBat, collideCapsule, collideStumps, copyBall, copyPose, createBall, deflectOffStump, lerpPose, makePose, speedOf, stepBall } from '../physics/cricket-ball.ts';
import type { BallState, Pose, SurfaceEnv } from '../physics/cricket-ball.ts';
import { agedBall, conventionalStrength, hardness, newBall, wearBall } from '../physics/ball-condition.ts';
import type { BallCondition } from '../physics/ball-condition.ts';
import { CONDITIONS } from '../physics/conditions.ts';
import { under } from '../physics/weather-play.ts';
import type { Sky } from '../physics/weather-play.ts';
import type { Conditions, TimeOfDay } from '../physics/conditions.ts';
import { PitchSurface } from '../physics/pitch-surface.ts';
import type { PitchType } from '../physics/pitch-surface.ts';
import { collideFence, collideRope, cushioned } from '../physics/boundary.ts';
import { BallTrack, DELIVERIES, OVERSTEP, buildDelivery, fresh, isWide, launchDelivery, rest, tire } from '../physics/cricket-bowling.ts';
import type { BowlerProfile, Delivery, DeliveryKind, DeliveryPlan, Fatigue, Rhythm, Side } from '../physics/cricket-bowling.ts';
import { chooseStroke, gradeTiming, planSwing } from '../physics/cricket-swing.ts';
import type { BallPath, BallRead, ShotIntent, Stroke, Swing, TimingGrade } from '../physics/cricket-swing.ts';
import { Wicket } from '../physics/wicket.ts';
import { canFollowOn, classifyShot, createMatch, declare, dismissalText, fieldAngle, innings, nextInnings, offSign, oversText, recordBall, setBowler, startOver, strikerLine } from '../physics/cricket-rules.ts';
import type { BallOutcome, BallResult, DismissalKind, FormatId, Hand, Match, ShotName } from '../physics/cricket-rules.ts';
import { ballInHand, bowlingPose, breaksOff, planAction, seamInHand } from '../characters/bowling-anim.ts';
import type { BowlingAction } from '../characters/bowling-anim.ts';
import { BatterBody, batFromHand } from '../characters/batting-anim.ts';
import { formOf, styleOf } from '../characters/batting-style.ts';
import { SIGNATURE_BATTING } from '../characters/signature-batting.ts';
import type { BattingStyle, Move } from '../characters/batting-style.ts';
import type { Signal } from '../characters/fielding-anim.ts';
import { makeBodyPose, makeRig, solveRig } from '../characters/skeleton.ts';
import type { Rig } from '../characters/skeleton.ts';
import { landHeight } from '../world/terrain-height.ts';
import { LAKE } from '../world/site-plan.ts';
import { decideBat, readBall } from './ai-batter.ts';
import type { BatDecision } from './ai-batter.ts';
import { aiRhythm, chooseBowler, chooseField, chooseSide, planBall } from './ai-bowler.ts';
import type { MatchEvent } from './events.ts';
import { ROPE, checkField, fieldById, legalise, spotOf, underHelmet } from './fields.ts';
import type { FieldCheck } from './fields.ts';
import { LivePlay, comesDown, lob } from './live-play.ts';
import type { PlayHost } from './live-play.ts';
import { Company } from './company.ts';
import { Person } from './people.ts';
import { CREASE } from './running.ts';
import { Challenge, scenarioById } from './scenarios.ts';
import type { Verdict } from './scenarios.ts';
import { situation, worthDeclaring } from './situation.ts';
import type { MatchState } from './saved.ts';
import type { Situation } from './situation.ts';
import { keeperOf, teamById } from './teams.ts';
import type { Player, Team } from './teams.ts';
import { edgeTrace, openReview, stepReview, trackLbw, umpireHears, umpireLbw, wantsReview, worthAppealing } from './umpiring.ts';
import type { LbwFacts, Review } from './umpiring.ts';

export type Phase = 'setup' | 'runup' | 'flight' | 'play' | 'dead' | 'review' | 'over' | 'innings' | 'result';
export type AssistLevel = 'arcade' | 'authentic' | 'raw';

export interface MatchSettings {
  format: FormatId;
  /** ids of the two sides, home first */ teams: [string, string];
  /** side batting first */ first: 0 | 1;
  /** which sides a person plays */ humans: [boolean, boolean];
  assist: AssistLevel; /** how fast the ball comes while a person bats */ ballSpeed: BallSpeed;
  /** batters run for themselves on a safe single */ autoRun: boolean;
  /** the player's batters are out to hit everything, by any means; never in a Test */ attack: boolean;
  /** 0 gentle to 1 merciless, for the computer's side */ difficulty: number;
  pitch: PitchType; tod: TimeOfDay; /** weather over the light of the hour */ sky: Sky;
  /** age of the ball at the start, overs */ ballOvers: number;
  overs?: number; wickets?: number; target?: number;
  /** a moment of the Test challenge to start from (scenarios.ts): the player is always the home side */ scenario?: string; /** a Test of one innings each, of so many overs */ sitting?: number;
  /** a wicket in the nets costs nothing */ seed: number;
}
export const DEFAULT_SETTINGS: MatchSettings = { format: 't5', teams: ['kea', 'falcons'], first: 0, humans: [true, false], assist: 'arcade', ballSpeed: 'real', autoRun: true, attack: false, difficulty: 0.5, pitch: 'true', tod: 'golden', sky: 'fair', ballOvers: 0, seed: 7 };

/** What each level of help does: how much the bat is drawn to the ball, how much more it forgives at full pace, how much late movement gets through. */
export const HELP: Record<AssistLevel, { assist: number; slack: number; movement: number }> = {
  arcade: { assist: 0.94, slack: 0.4, movement: 0.05 }, authentic: { assist: 0.78, slack: 0.2, movement: 0.3 }, raw: { assist: 0, slack: 0, movement: 0 },
};
/** Ball time per second while a person bats: as it is in the middle, half a second from hand to bat for a fast one, or slower to learn on. */
export type BallSpeed = 'real' | 'easy' | 'slow';
export const BALL_SPEED: Record<BallSpeed, number> = { real: 1, easy: 0.8, slow: 0.62 };
/** Seconds of ball time from pressing the button to the bat meeting the ball. */
export const LEAD = 0.21;

/** The two beats of a player's run-up: the gather, then the release as the back foot lands. Seconds either side that still count. */
const GATHER_WINDOW = 0.34, RELEASE_WINDOW = 0.25;

interface Appeal { kind: 'lbw' | 'caught' | 'stumped'; at: number; decideAt: number; asked: boolean; out: boolean; given: boolean | null; touched: boolean; thin: number; facts: LbwFacts | null; by: Person | null }
/** One ball arranged beforehand, with nothing left to chance, and the stroke that meets it (masterclass.ts). */
export interface SetPiece { /** places in the two orders */ batter: number; bowler: number; plan: DeliveryPlan; stroke: Stroke; /** metres down the pitch to it */ advance?: number; /** the field it is played to */ field?: string; /** where he goes as the ball is let go */ move?: Move }
export interface LastBall {
  kind: DeliveryKind; label: string; kmh: number; noBall: boolean; wide: boolean;
  shot: ShotName | null; grade: TimingGrade | null; /** ms, + late */ timing: number;
  bounce: [number, number] | null; stumps: [number, number] | null; deviation: number;
  runs: number; symbol: string; text: string;
}

/** A flight re-timed onto the match clock. */
class Shifted implements BallPath {
  base: BallTrack; t0 = 0;
  constructor(base: BallTrack) { this.base = base; }
  get bounceX(): number { return this.base.bounceX; }
  get bounceT(): number { return this.base.bounceT + this.t0; }
  at(t: number, out: Vec3): Vec3 { return this.base.at(t - this.t0, out); }
  velocityAt(t: number, out: Vec3): Vec3 { return this.base.velocityAt(t - this.t0, out); }
  timeAtX(x: number): number { return this.base.timeAtX(x) + this.t0; }
}

const BP = makeBodyPose();
const L = PITCH.length;

export class MatchController implements PlayHost {
  readonly settings: MatchSettings;
  readonly match: Match;
  readonly teams: [Team, Team];
  readonly conditions: Conditions;
  readonly pitch: PitchSurface;
  readonly rng: Rng;
  readonly ball: BallState = createBall();
  cond: BallCondition;
  readonly wickets: readonly [Wicket, Wicket];
  /** which end is being bowled to: the frame everything is in */ end: 0 | 1 = 0;
  now = 0;
  phase: Phase = 'setup';
  phaseT = 0;
  /** ball time per real second */ timeScale = 1;
  /** eleven fielders; two batters; umpires at the bowler's end and square leg */
  men: Person[] = []; bowler: Person; keeper: Person;
  readonly bats: Person[] = [];
  readonly umpires: [Person, Person];
  readonly events: MatchEvent[] = [];
  play: LivePlay | null = null;
  review: Review | null = null;
  /** a side may ask for a review until this time on the match clock */ offer: { side: 0 | 1; until: number } | null = null;
  last: LastBall | null = null;
  delivery: Delivery | null = null;
  plan: DeliveryPlan = { kind: 'outswinger', side: 'over', x: 6, y: -0.2, seam: 0, effort: 1, wide: 0 };
  rhythm: Rhythm = { gather: 0, release: 0 };
  action: BowlingAction | null = null;
  /** seconds into the run-up */ runT = 0;
  fieldId = 'standard-pace';
  spots: [number, number][] = [];
  /** the fielding captain has moved men by hand */ custom = false;
  /** everything on autopilot, no waiting: used to simulate ahead */ quick = false;
  autopilot = false;
  /** nothing new starts while this is set (menus, calibration) */ hold = false;
  /** waiting for a person to choose the next bowler */ choosing = false;
  readonly fatigue = new Map<number, Fatigue>();
  /** path of the ball since release: x y z, 120 a second; and where it was struck */ readonly trail: number[] = []; struck = -1;
  /** the Test challenge this match is, and how it came out */ readonly challenge: Challenge | null = null; verdict: Verdict | null = null;
  /** the fielding captain's answer when the other side could be made to bat again; null leaves it to the computer */ followOn: boolean | null = null;
  /** dismissals in the nets */ outs = 0;
  /** the next ball and the answer to it, when they are arranged beforehand */ set: SetPiece | null = null;
  bouncers = 0;
  readonly env: SurfaceEnv;
  readonly path: Shifted; readonly ghost: Shifted;
  private readonly bodies = new Map<Person, BatterBody>();
  body: BatterBody;
  /** the striker is still at the crease under the stroke model */ atCrease = true;
  /** whose body the stroke model moves: whoever faced the ball, even when the strike has changed since */ facing: Person | null = null;
  /** ball held by, or being tossed between */ carrier: Person | null = null;
  toss: { by: Person; from: Vec3; to: Person; /** when it leaves the hand */ t0: number; time: number } | null = null;
  // the player's bat
  aim = 0; foot: 'front' | 'back' | 'auto' = 'auto';
  private swung = false;
  private pending: { swing: Swing; at: number } | null = null;
  /** what the computer batter chose this ball */ decision: BatDecision | null = null;
  private decideAt = Infinity;
  /** when a player's batter shapes up for the stroke he is pointing at */ private shapeAt = Infinity;
  private advanced = 0;
  /** each batter's last four strokes */ private readonly lately = new Map<string, Stroke['kind'][]>();
  /** what he has made up his mind to do and does not show yet */ private later: { at: number; run: () => void } | null = null;
  private rel = 0;
  private acc = 0;
  private bodyAcc = 0;
  private readonly batA: Pose = makePose(); private readonly batB: Pose = makePose();
  private readonly rawA: Pose = makePose(); private readonly rawB: Pose = makePose(); private rawT0 = 0; private rawT1 = 0; private raw: { stride: number; sway: number } | null = null;
  private readonly pre: BallState = createBall();
  private appeal: Appeal | null = null;
  private wide = false;
  private bowled = false;
  private stumpedAt = Infinity;
  private keeperTake: { t: number; y: number; z: number } | null = null;
  private pitchedAt: [number, number] | null = null;
  private byes: 'bye' | 'legbye' | null = null;
  /** off the pad with no stroke offered: no runs come of it */ private padded = false;
  private shot: ShotName | null = null;
  private contactAngle = 0;
  private closest = Infinity;
  private readonly rigB: Rig = makeRig(1);
  private deadFor = 1;
  private result: BallResult | null = null;
  private side: Side = 'over';
  private previous: DeliveryKind | null = null;
  private beats = 0;
  private refer: { out: boolean; reason: string } | null = null;
  private wicketPending: { kind: DismissalKind; who: 'striker' | 'nonStriker'; fielder: Person | null; atStrikersEnd: boolean } | null = null;

  constructor(settings: Partial<MatchSettings> = {}) {
    const s = this.settings = { ...DEFAULT_SETTINGS, ...settings };
    this.rng = mulberry32(s.seed);
    this.teams = [teamById(s.teams[0]), teamById(s.teams[1])];
    const moment = s.format === 'test' ? scenarioById(s.scenario) : null, sitting = s.format === 'test' ? (moment ? moment.limit : s.sitting) : undefined;
    this.match = createMatch(s.format, { teams: [this.teams[0].name, this.teams[1].name], first: s.first, overs: s.overs ?? sitting, wickets: s.wickets, target: s.target, innings: sitting ? 1 : undefined });
    if (moment) this.challenge = new Challenge(this.match, moment, this.teams, s.seed);
    this.conditions = under(CONDITIONS[s.tod], s.sky ?? 'fair');
    this.pitch = new PitchSurface(s.pitch, this.conditions, s.seed);
    this.cond = s.ballOvers > 0 ? agedBall(this.match.format.ball, s.ballOvers) : newBall(this.match.format.ball);
    this.wickets = [new Wicket(0, s.seed + 1), new Wicket(L, s.seed + 2)];
    const pitch = this.pitch, self = this;
    this.env = {
      bounceScale: 1, gripScale: 1, seamScale: 1, outfieldScale: 1, rho: this.conditions.rho,
      sample: (x, y, o) => pitch.sample(x, y, o),
      ground: (x, y) => (ROPE.k(x, y) < 1.06 ? 0 : self.landAt(x, y)),
    };
    this.path = new Shifted(new BallTrack()); this.ghost = new Shifted(new BallTrack());
    this.umpires = [new Person('umpire', null, -1, 3), new Person('umpire', null, -1, 8)];
    this.bowler = this.keeper = this.umpires[0];
    this.body = new BatterBody(1);
    this.openInnings();
  }

  // ---- who is who ----------------------------------------------------------------------------------------------------

  get batting(): 0 | 1 { return innings(this.match).side; }
  get fielding(): 0 | 1 { return (1 - this.batting) as 0 | 1; }
  get humanBats(): boolean { return this.settings.humans[this.batting] && !this.autopilot; }
  get humanBowls(): boolean { return this.settings.humans[this.fielding] && !this.autopilot; }
  /** Whether the keys are the batter's. With a person on both sides they are the bowler's until he lets the ball go. */
  get batsNow(): boolean { return this.humanBats && !(this.humanBowls && (this.phase === 'setup' || this.phase === 'runup')); }
  /** (after a wicket the next batter is on the card before he is on the ground: until then it is still the last one) */
  get striker(): Person { return this.bats[innings(this.match).striker] ?? this.bats[this.bats.length - 1]; }
  get nonStriker(): Person { return this.bats[innings(this.match).nonStriker] ?? this.bats[this.bats.length - 1]; }
  get hand(): Hand { return this.striker.player?.hand ?? 'right'; }
  get profile(): BowlerProfile { return this.bowler.player?.bowl as BowlerProfile; }
  get clock(): number { return this.now - this.rel; }
  get sit(): Situation { return situation(this.match, this.challenge?.brief(this.match), this.profile?.style); }
  get live(): boolean { return this.phase === 'flight' || this.phase === 'play'; }
  get everyone(): Person[] { return [...this.men, ...this.bats.filter((_, i) => i === innings(this.match).striker || i === innings(this.match).nonStriker), ...this.umpires]; }
  emit(e: MatchEvent): void { this.events.push(e); }
  /** Hands over everything that has happened since the last call. */
  take(): MatchEvent[] { return this.events.splice(0); }

  /** Scene height of the land at a pitch-frame point. */
  landAt(x: number, y: number): number { const gx = this.end ? L - x : x, gy = this.end ? -y : y; return Math.max(LAKE.y, landHeight(gx, -gy)); }
  /** A fixed place on the ground in the frame of the moment. */
  spotOnGround(gx: number, gy: number): [number, number] { return this.end ? [L - gx, -gy] : [gx, gy]; }

  private openInnings(): void {
    const f = this.teams[this.fielding];
    this.men = f.players.map((p) => new Person(p.keeper ? 'keeper' : 'fielder', p, this.fielding));
    this.keeper = this.men[keeperOf(f).id];
    this.bats.length = 0; this.bodies.clear(); this.fatigue.clear();
    if (this.phase === 'innings') this.cond = newBall(this.match.format.ball);
    for (const p of f.players) if (p.bowl) this.fatigue.set(p.id, fresh());
    this.lineUp();
    this.men.forEach((m, i) => { const [x, y] = this.spotOnGround(60 - i * 2, 28 - i); m.place(x, y, Math.PI); });
    this.umpires[0].place(L + 1.75, 0.12, Math.PI); this.umpires[1].place(0.7, 22, -Math.PI / 2);
    startOver(innings(this.match));
    if (this.humanBowls && !this.quick) { this.choosing = true; this.giveBall(this.suggest()); } else this.giveBall(this.suggest());
    this.newOver(true);
  }
  /** Makes sure both batters named on the card have a person. */
  private lineUp(): void {
    const i = innings(this.match), t = this.teams[i.side];
    for (let k = this.bats.length; k < i.batters.length; k++) { const p = new Person('batter', t.players[i.batters[k].id] ?? t.players[10], i.side); p.side = 1; const [x, y] = this.spotOnGround(74, 27); p.place(x, y, Math.PI); this.bats.push(p); this.bodies.set(p, new BatterBody(p.scale)); }
  }
  /** The computer's choice of bowler, or advice to a person. */
  suggest(): Player { return chooseBowler({ match: this.match, team: this.teams[this.fielding], sit: this.sit, ball: this.cond, look: this.pitch.look, conditions: this.conditions, fatigue: this.fatigue, rng: this.rng }); }
  private giveBall(p: Player): void {
    setBowler(this.match, p.id);
    for (const m of this.men) if (m.role === 'bowler') m.role = 'fielder';
    this.bowler = this.men[p.id]; this.bowler.role = 'bowler';
    for (const [id, f] of this.fatigue) if (id !== p.id) { const b = this.teams[this.fielding].players[id].bowl; if (b) rest(f, b, 0.5); }
  }
  /** A person names the bowler. */
  pickBowler(id: number): void { if (!this.choosing && this.phase !== 'setup') return; const p = this.teams[this.fielding].players[id]; if (!p?.bowl) return; this.giveBall(p); this.choosing = false; this.newOver(true); if (this.phase === 'over') this.prepare(true); }

  /** Field, side of the wicket and stock ball for a new bowler or a new batter. */
  private newOver(first: boolean): void {
    if (first) { this.side = this.humanBowls ? this.side : chooseSide(this.profile, this.hand, this.rng, this.striker.player ?? undefined); this.bouncers = 0; this.previous = null; }
    if (!this.custom || first) this.setField(this.humanBowls && fieldById(this.fieldId).for === (this.profile.style === 'pace' ? 'pace' : 'spin') && !first ? this.fieldId : this.captainsField());
    if (first) { const k = this.profile.repertoire[0]; this.plan = { kind: k, side: this.side, x: DELIVERIES[k].length, y: offSign(this.hand) * 0.2, seam: 0, effort: 1, wide: 0 }; }
  }

  // ---- the field -----------------------------------------------------------------------------------------------------

  /** What the computer captain would set for this bowler and batter now. */
  private captainsField(): string {
    const p = this.striker.player, own = this.humanBowls && this.challenge?.scenario.field;
    if (own && fieldById(own).for === (this.profile.style === 'pace' ? 'pace' : 'spin')) return own;
    return chooseField(this.profile, this.sit, this.cond, this.rng, { batter: p ?? undefined, hand: this.hand, look: this.pitch.look, faced: strikerLine(innings(this.match)).balls, bold: this.teams[this.fielding].captain?.bold });
  }
  /** How far back the keeper stands. */
  private keeperBack(): number { const b = this.profile; return b.style !== 'pace' || b.pace < 118 ? 1.22 : lerp(9.6, 14.8, smooth(118, 148, b.pace)); }
  setField(id: string): void {
    this.fieldId = id; this.custom = false;
    const back = this.keeperBack(), k = back / 15.6;
    this.placeField(fieldById(id).spots.map((n) => { const [x, y] = spotOf(n, this.hand); return /slip$|^Gully|^Leg gully/.test(n) && back > 3 ? [x * k, y * Math.sqrt(k)] : [x, y]; }));
  }
  /** Nine positions; brings them inside the law and sends the nearest man to each. */
  placeField(spots: [number, number][], custom = false): FieldCheck {
    const s = this.sit;
    this.spots = legalise(spots, this.hand, s.out, s.limited); this.custom = custom;
    const free = this.men.filter((m) => m !== this.bowler && m !== this.keeper), order = this.spots.map((p, i) => ({ p, i, close: Math.hypot(p[0], p[1]) < 19 && p[0] < 3 ? 0 : 1 })).sort((a, b) => a.close - b.close);
    this.posts.clear();
    for (const o of order) {
      let best = free[0], v = Infinity;
      // the safest hands go in close; otherwise the nearest man
      for (const m of free) { const c = o.close ? m.distance(o.p[0], o.p[1]) : -(m.player?.field ?? 0) * 40 + m.distance(o.p[0], o.p[1]) * 0.2; if (c < v) { v = c; best = m; } }
      free.splice(free.indexOf(best), 1); this.posts.set(best, o.p);
    }
    for (const m of this.men) { const p = this.posts.get(m); m.lid = p !== undefined && this.match.format.ball === 'red' && underHelmet(p[0], p[1]); }
    return this.fieldCheck();
  }
  readonly posts = new Map<Person, [number, number]>();
  fieldCheck(): FieldCheck { const s = this.sit; return checkField(this.spots, this.hand, s.out, s.limited); }

  // ---- between balls -------------------------------------------------------------------------------------------------

  /** This batter on strike to that bowler, and everybody in place for the ball that has been arranged. */
  arrange(p: SetPiece): void {
    const i = innings(this.match), bowling = this.teams[this.fielding];
    i.batters[i.striker].id = p.batter; i.batters[i.nonStriker].id = p.batter ? 0 : 1; this.bats.length = 0; this.lineUp();
    this.set = p; this.giveBall(bowling.players[p.bowler]); this.newOver(true); this.side = p.plan.side; if (p.field) this.setField(p.field);
    this.mirrored = this.hand; this.prepare(true, true);
  }

  /** First ball: everyone out and in position. */
  start(): void { this.choosing = false; this.prepare(true); }

  /** The match as it stands between two balls or two innings, to be carried on with later (saved.ts); null in the middle of something. */
  state(): MatchState | null {
    if (this.phase !== 'setup' && this.phase !== 'innings') return null;
    return {
      settings: this.settings, match: this.match, ball: this.cond, pitch: this.pitch.state(), end: this.end as 0 | 1, over: this.phase === 'innings', bowler: this.bowler.player?.id ?? 0, choosing: this.choosing,
      field: { id: this.fieldId, custom: this.custom, spots: this.spots }, fatigue: [...this.fatigue],
    };
  }
  /** Carries on from there: the same score, ball, pitch, field and tired legs, whoever plays which side now. */
  resume(s: MatchState): void {
    // a copy: opening the innings sets things up that the saved figures then put right again
    Object.assign(this.match, structuredClone(s.match));
    this.end = s.end; this.pitch.restore(s.pitch); this.pitch.end = s.end;
    this.openInnings();
    Object.assign(this.match, structuredClone(s.match));
    this.cond = { ...s.ball };
    for (const [id, f] of s.fatigue) this.fatigue.set(id, { ...f });
    for (const m of this.men) if (m.role === 'bowler') m.role = 'fielder';
    this.bowler = this.men[s.bowler]; this.bowler.role = 'bowler';
    this.newOver(true);
    this.setField(s.field.id); if (s.field.custom) this.placeField(s.field.spots, true);
    this.choosing = s.choosing && this.humanBowls;
    // the field that was put away already stands for whoever is on strike
    this.mirrored = this.hand;
    this.prepare(true, true);
    if (s.over) { this.events.length = 0; this.phase = 'innings'; this.phaseT = 0; }
  }

  /** Television is on: now and then the pictures stay with one of them between two balls, and the game waits that long. */ television = false;
  /** Whom they are with before this ball: the bowler going back to his mark, or the batter seeing to himself. */ interlude: { shot: 'mark' | 'kit' | 'words'; who: Person; mate?: Person; seconds: number } | null = null;
  /** whom they were with the last time: the next time it is the other man's turn */ private shown: 'mark' | 'kit' = 'kit';
  private between(): 'mark' | 'kit' | null {
    const r = this.result;
    if (!this.television || !r || this.quick || this.set || this.humanBowls || this.match.format.id === 'nets') return null;
    const b = r.record, turn = this.shown === 'mark' ? 'kit' : 'mark';
    // a new man in, a new man on; never after anything that has had pictures of its own
    if (b.wicket) return strikerLine(innings(this.match)).balls === 0 ? 'kit' : null;
    if (r.overDone) return 'mark';
    if (b.boundary || r.milestone) return null;
    return this.nth % 3 === 0 ? turn : null;
  }
  /** Seen enough of him. */
  cutShort(): void {
    if (this.phase !== 'setup' || !this.interlude) return;
    this.interlude = null; this.phaseT = Math.min(this.phaseT, 1.1);
    const [x, y] = (this.action as BowlingAction).start, b = this.bowler, d = b.distance(x, y);
    if (d > 1.5) { b.place(x + ((b.x - x) / d) * 1.5, y + ((b.y - y) / d) * 1.5, Math.atan2(y - b.y, x - b.x)); b.go(x, y, 1.7); b.stroll(); }
  }

  /** Everyone to their marks for the next ball. `cut` lets the pictures jump instead of waiting for people to walk; `asSet` leaves the field as it stands. */
  private prepare(cut: boolean, asSet = false): void {
    const inn = innings(this.match), pictures = cut && !asSet ? this.between() : null, routine = this.result !== null && !this.result.overDone && !this.result.record.wicket;
    this.lineUp();
    this.phase = 'setup'; this.phaseT = 0; this.runT = 0; this.meeting = Infinity; this.timeScale = 1; this.beats = 0;
    this.play = null; this.review = null; this.offer = null; this.appeal = null; this.delivery = null; this.result = null;
    this.pending = null; this.decision = null; this.decideAt = this.shapeAt = Infinity; this.swung = false; this.advanced = 0; this.later = null; this.wish = null; this.turning = -Infinity; this.wide = false; this.bowled = false; this.stumpedAt = Infinity; this.keeperTake = null;
    this.pitchedAt = null; this.byes = null; this.padded = false; this.shot = null; this.closest = Infinity; this.refer = null; this.wicketPending = null; this.caughtSeen = false; this.feather = false; this.wet = false; this.thin = 0; this.contactAngle = 0;
    for (const w of this.wickets) w.reset();
    const st = this.striker, ns = this.nonStriker, lastHand = this.hand, os = offSign(this.hand);
    if (!asSet && !inn.over.length && inn.balls === 0) this.setField(this.fieldId);
    else if (this.mirrored !== lastHand) { if (this.custom) this.placeField(this.spots.map(([x, y]) => [x, -y]), true); else this.setField(this.fieldId); if (!this.humanBowls) this.side = chooseSide(this.profile, this.hand, this.rng, this.striker.player ?? undefined); this.plan.y *= -1; }
    this.mirrored = lastHand;
    const s = this.sit;
    if (!asSet && !this.custom && !this.humanBowls && (this.spots.length === 0 || inn.over.length === 0 || !this.fieldCheck().ok || this.rng() < 0.08)) this.setField(this.captainsField());
    // bowler and plan
    if (!this.humanBowls) {
      const f = this.fatigue.get(this.bowler.player?.id ?? 0) ?? fresh();
      this.plan = planBall({ profile: this.profile, hand: this.hand, sit: s, ball: this.cond, look: this.pitch.look, conditions: this.conditions, fieldId: this.fieldId, energy: f.energy, bouncers: this.bouncers, previous: this.previous, rng: this.rng, batter: st.player ?? undefined }, this.side);
      this.rhythm = aiRhythm(this.profile, f.energy, this.rng);
    } else { this.plan.side = this.side; this.rhythm = { gather: NaN, release: NaN }; }
    if (this.set) { this.plan = { ...this.set.plan }; this.rhythm = { gather: 0, release: 0 }; }
    this.nth++; this.setAction();
    const a = this.action as BowlingAction;
    // men at their posts, still settling
    const near = cut ? (p: Person, x: number, y: number, slack: number): void => { const d = p.distance(x, y), k = d > slack ? slack / d : 1; p.place(x + (p.x - x) * k, y + (p.y - y) * k, Math.atan2(-y, -x)); } : (): void => undefined;
    for (const [m, [x, y]] of this.posts) { m.do('idle', 0.3); near(m, x, y, 1 + 2.2 * m.seed); m.hold = 0; m.strafe = false; m.go(x, y, 1.6); m.watch(8, 0, 1.2); }
    const back = this.keeperBack();
    this.keeper.do('idle', 0.3); near(this.keeper, -back, os * 0.3, 1); this.keeper.go(-back, os * (back > 3 ? 0.55 : 0.12), 1.6); this.keeper.watch(10, 0, 1.2); this.keeper.strafe = false; this.keeper.hold = 0;
    this.bowler.do('idle', 0.3); near(this.bowler, a.start[0], a.start[1], pictures === 'mark' ? 5.4 : this.humanBats || this.humanBowls ? 2.6 : 2); this.bowler.go(a.start[0], a.start[1], 1.7); this.bowler.watch(0, 0, 1); this.bowler.strafe = false; this.bowler.hold = 0;
    if (!this.quick && !asSet && !this.set) this.company.ready(this.nth + ((this.settings.seed ?? 0) % 89) * 17, [...this.posts], this.keeper, cut); else this.company.clear();
    if (cut) for (const m of this.men) m.stroll();
    this.carrier = this.bowler; this.toss = null;
    // batters
    const lane = this.lane();
    st.place(1.2, 0.4 * -os, 0); ns.place(CREASE[1] + 0.35, lane, Math.PI); ns.do('lean', 0.3); ns.watch(8, 0, 1);
    st.do('idle', 0.01);
    this.body = this.bodies.get(st) as BatterBody; this.atCrease = true; this.facing = st;
    this.body.guardX = 0; this.body.guardY = 0; this.body.style = this.styles(this.striker.player); this.daring = false; this.body.bold = this.attacking; this.body.reset(this.hand, this.now); if (!this.quick) this.body.arrive(this.now);
    this.umpires[0].place(L + 1.75, 0.14, Math.PI); this.umpires[0].do('idle', 0.3); this.umpires[0].watch(0, 0, 0.6);
    this.umpires[1].place(0.9, -os * 21.5, os > 0 ? Math.PI / 2 : -Math.PI / 2); this.umpires[1].do('idle', 0.3); this.umpires[1].watch(1, 0, 0.6);
    // the ball
    const e = this.env, p = this.pitch;
    p.end = this.end;
    e.bounceScale = p.bounceScale * hardness(this.cond); e.gripScale = p.gripScale; e.seamScale = p.seamScale; e.outfieldScale = p.outfieldScale; e.rho = p.rho; e.wind = p.wind;
    this.trail.length = 0; this.struck = -1;
    if (pictures) this.shown = pictures;
    this.interlude = pictures ? { shot: pictures, who: pictures === 'mark' ? this.bowler : st, seconds: pictures === 'mark' ? 2.2 : 2 } : null;
    // (or two of the men in the field, when they have something to say to each other)
    const words = this.interlude && routine && this.nth % 2 === 0 ? this.company.scene : null;
    if (words) this.interlude = { shot: 'words', ...words, seconds: 2.5 };
    if (pictures === 'mark') this.bowler.watch(a.start[0] + (a.start[0] - this.bowler.x) * 4, a.start[1] + (a.start[1] - this.bowler.y) * 4, 0.9);
    // a new picture: everybody is already standing as he stands
    if (cut) for (const p of [...this.men, ...this.everyoneBatting(), ...this.umpires]) p.settle();
    this.emit({ type: 'setup', cut });
    if (inn.freeHit) this.emit({ type: 'freehit' });
  }
  private mirrored: Hand = 'right';
  /** The non-striker keeps out of the bowler's way; the batters pass on opposite sides. */
  private lane(): number { return this.action && this.action.run.release[1] < 0 ? 1.35 : -1.35; }
  private setAction(): void { this.action = planAction(this.profile, this.plan.side, this.plan.wide ?? 0, 0, this.bowler.scale, this.nth); }
  /** balls set up so far: he bowls no two of them alike */ nth = 0;
  readonly company = new Company(); /** seconds into the dead time at which the batters set off to meet */ private meeting = Infinity;

  /** A person bowling changes over or round the wicket. */
  setSide(side: Side): void { if (this.phase !== 'setup' || !this.humanBowls) return; this.side = side; this.plan.side = side; this.setAction(); const a = this.action as BowlingAction; this.bowler.go(a.start[0], a.start[1], 3); this.nonStriker.go(CREASE[1] + 0.35, this.lane(), 2); }
  setDelivery(kind: DeliveryKind, keepLength = false): void { if (this.phase !== 'setup' || !this.profile.repertoire.includes(kind)) return; this.plan.kind = kind; if (!keepLength) this.plan.x = DELIVERIES[kind].length; }
  aimBall(x: number, y: number): void { this.plan.x = clamp(x, -0.6, 13); this.plan.y = clamp(y, -1.3, 1.3); }

  /** The bowler sets off. */
  startRunUp(): void {
    if (this.phase !== 'setup' || this.choosing || this.hold) return;
    this.company.clear(); this.setAction();
    const a = this.action as BowlingAction;
    this.bowler.place(a.start[0], a.start[1], Math.PI); this.bowler.ease(0.35);
    // his limbs carry on from where they are by the clock of the action, which starts now
    this.bowler.rig.time = -1 / 60;
    this.body.takeGuard(this.now);
    this.phase = 'runup'; this.phaseT = 0; this.runT = 0; this.wasBowling = false; this.carrier = this.bowler; this.toss = null;
    this.umpires[0].do('watch', 0.5); this.umpires[1].do('watch', 0.5); this.keeper.do('crouch', 0.5);
    const close = (x: number, y: number): boolean => Math.hypot(x, y) < 19;
    for (const [m, [x, y]] of this.posts) if (close(x, y)) { m.do('ready', 0.4); m.watch(0.8, 0, 0.8); }
    this.nonStriker.do('watch', 0.5);
    this.emit({ type: 'runup' });
  }
  /** A person presses on the beat: the gather first, then the release. */
  beat(): void {
    if (this.phase === 'setup') { this.startRunUp(); return; }
    if (this.phase !== 'runup' || !this.humanBowls) return;
    const at = this.beatTimes();
    if (this.beats === 0 && this.runT < Math.min(at.gather + GATHER_WINDOW, at.release - 0.12)) { this.rhythm.gather = clamp((this.runT - at.gather) / GATHER_WINDOW, -1, 1); this.beats = 1; this.emit({ type: 'gather', error: this.rhythm.gather }); return; }
    if (this.beats < 2) {
      if (this.beats === 0) this.rhythm.gather = 0.8;
      this.rhythm.release = clamp((this.runT - at.release) / RELEASE_WINDOW, -1, 1); this.beats = 2;
      if (this.rhythm.release > OVERSTEP) this.overstep();
    }
  }
  /** When the two beats fall, seconds into the run-up. */
  beatTimes(): { gather: number; release: number } { const r = (this.action as BowlingAction).run; return { gather: r.tGather, release: r.tRelease - (this.profile.style === 'pace' ? 0.3 : 0.38) }; }
  /** The front foot comes down over the line. */
  private overstep(): void { const a = this.action as BowlingAction, f = a.falls.find((x) => x.kind === 'front'); if (f && f.on > this.runT && !a.over) { f.a += 0.17; a.over = 0.17; } }
  /** Where the run-up is on the two-beat meter: which beat, and how far before (-) or after (+) it. */
  meter(): { beat: 0 | 1 | 2; u: number; gather: number; release: number } | null {
    if (this.phase !== 'runup' || !this.action) return null;
    const at = this.beatTimes(), b = this.beats as 0 | 1 | 2;
    return { beat: b, u: b === 0 ? (this.runT - at.gather) / GATHER_WINDOW : (this.runT - at.release) / RELEASE_WINDOW, gather: this.rhythm.gather, release: this.rhythm.release };
  }

  // ---- the player's bat ----------------------------------------------------------------------------------------------

  /** Whether it can be switched on at all: not in whites. */
  get mayAttack(): boolean { return this.match.format.id !== 'test'; }
  /** The player's batter is out to hit. */
  get attacking(): boolean { return this.settings.attack && this.mayAttack && this.humanBats; }
  setAttack(on: boolean): boolean { this.settings.attack = on && this.mayAttack; if (this.humanBats && this.phase === 'setup' && this.body.bold !== this.attacking) { this.body.bold = this.attacking; this.body.reset(this.hand, this.now); } return this.settings.attack; }
  /** a computer's batter who has made up his mind to take this one on */ private daring = false;
  /** Out to hit, where he goes depends on where he means to hit it: across his stumps to swing it to leg, away to leg to have room for the off side, and otherwise he plants his feet. */
  private wander(): Move {
    if (this.set) return this.set.move ?? 'no';
    if (this.attacking) return this.advanced > 0 ? 'no' : this.foot === 'back' ? 'back' : this.aim < -22 || Math.abs(this.aim) > 150 ? 'across' : this.aim > 22 ? 'away' : 'set';
    if (this.humanBats || !this.sit.limited || !this.mayAttack) return 'no';
    const own = SIGNATURE_BATTING[this.striker.player?.signature ?? '']?.bold ?? 0;
    this.daring = own > 0 && this.rng() < own * smooth(0.35, 0.95, this.sit.tempo);
    if (!this.daring) return 'no';
    const u = this.rng(); return u < 0.48 ? 'across' : u < 0.74 ? 'away' : u < 0.88 ? 'back' : 'set';
  }
  /** The line of a ball as it is to him, wherever he has gone to meet it. */
  private toHim(b: BallRead): BallRead { return this.body.bold ? { ...b, line: b.line + this.body.guardY } : b; }
  /** Shuffles across the crease before the ball. */
  guard(dx: number, dy: number): void { if (this.humanBats && (this.phase === 'setup' || this.phase === 'runup')) this.body.moveGuard(dx, dy); }
  /** The strokes the man on strike is known for: the player who bats as him has them too. */
  private likes(): Partial<Record<Stroke['kind'], number>> | undefined { const id = this.striker.player?.signature; return id ? SIGNATURE_BATTING[id]?.likes : undefined; }
  /** The stroke a player would get if he pressed now: for the HUD. */
  preview(mode: ShotIntent['mode'], power = 0.92): Stroke | null {
    if (this.phase !== 'flight') return null;
    return chooseStroke({ aim: this.aim, mode, foot: this.foot, power }, this.toHim(readBall(this.path, this.hand, this.delivery?.spin ?? false)), this.likes(), this.attacking);
  }
  /** The ball on its way as the batter reads it, or null when there is none. */
  reads(): BallRead | null { return this.phase === 'flight' ? this.toHim(readBall(this.path, this.hand, this.delivery?.spin ?? false)) : null; }
  /** Seconds of ball time until it is where bat and ball usually meet. */
  get arrival(): number { return this.phase === 'flight' ? this.path.timeAtX(1.5 + this.advanced) - this.now : NaN; }
  /** A stroke he has in mind and has not started yet: feet and shoulders already go with it. */
  lookFor(s: Stroke | null): void {
    const was = this.wish; this.wish = s;
    if (s && !this.swung && this.phase === 'flight' && this.shapeAt === Infinity && was?.kind !== s.kind) this.shapeUp();
  }
  private wish: Stroke | null = null;
  /** he has offered a stroke at this ball, or let it go */ get committed(): boolean { return this.swung; }
  fondness(): ReturnType<MatchController['likes']> { return this.likes(); }
  /** Plays what was asked for, to meet the ball LEAD from now. */
  playNow(s: Stroke): boolean {
    if (!this.humanBats || !this.playStroke(s, LEAD)) return false;
    this.turning = this.now + LEAD; return true;
  }
  /** Another stroke after all, while the bat is still on its way up: it meets the ball when the first one would have. */
  turnInto(s: Stroke): boolean {
    const left = this.turning - this.now;
    if (this.phase !== 'flight' || !(left > 0.09) || s.kind === 'leave' || s.kind === 'duck') return false;
    this.swung = false;
    return this.playStroke(s, left);
  }
  /** when the stroke under way will meet the ball, for as long as it can still be turned into another */ private turning = -Infinity;
  /** Swings: contact comes LEAD seconds of ball time after the press. */
  swing(mode: ShotIntent['mode'], power = 0.92): boolean {
    if (!this.humanBats || this.phase !== 'flight' || this.swung) return false;
    const s = this.preview(mode, power);
    return s ? this.playStroke(s, LEAD) : false;
  }
  /** How much wider than at the slowest the windows are for his timing: the ball comes faster and his fingers do not. */
  get slack(): number { return 1 + HELP[this.settings.assist].slack * ((BALL_SPEED[this.settings.ballSpeed] - BALL_SPEED.slow) / (1 - BALL_SPEED.slow)); }
  /** Plays a stroke that will meet the ball `lead` seconds of ball time from now (a tracked swing already under way). */
  playStroke(stroke: Stroke, lead: number): boolean {
    if (this.phase !== 'flight' || this.swung) return false;
    this.swung = true;
    if (stroke.kind === 'leave') { this.leaveIt(); return true; }
    const h = HELP[this.settings.assist], adv = this.advanced, dev = this.lateMovement(1.4 + adv), all = this.attacking && stroke.loft > 0.4 && stroke.power > 0.6;
    // (everything he has goes into it, and it forgives him a little less)
    if (all) stroke = { ...stroke, power: Math.min(1, stroke.power * 1.09) };
    const sw = planSwing(stroke, this.hand, this.now + lead, this.path, { assist: h.assist * (all ? 0.93 : 1), slack: this.slack, form: formOf(this.body.style, stroke.kind), advance: adv, lateralError: -dev[0] * h.movement, heightError: -dev[1] * h.movement, edgeBias: this.rng() < 0.62 ? 0.8 : -0.8 });
    if (!sw) return false;
    this.commit(sw, this.now);
    return true;
  }
  /** Lets it through, or gets under it. */
  leaveIt(): void {
    if (this.phase !== 'flight') return;
    this.swung = true;
    const r = readBall(this.path, this.hand, false);
    if (r.height > 1.25 && Math.abs(r.line) < 0.45) this.body.duck(this.now); else this.body.leave(this.now, r.line, r.height);
  }
  /** As far down the pitch as legs can take him before the ball is there; nothing when it is too late to go. */
  private within(d: number): number { const far = (this.path.timeAtX(1.7 + d) - this.now) * 2.3 - 0.3; return far < 0.35 ? 0 : Math.min(d, far); }
  /** Down the pitch to it. */
  stepOut(distance = 1.1): void {
    if (!this.humanBats || this.swung || this.advanced > 0 || (this.phase !== 'flight' && !(this.phase === 'runup' && this.runT > (this.action as BowlingAction).run.tRelease - 0.25))) return;
    const d = this.phase === 'flight' ? this.within(distance) : distance;
    if (d > 0.2) { this.advanced = d; this.body.advance(this.now, d); }
  }
  /** One-to-one bat from the camera: the pose in the pitch frame, hips forward 0..1 and sideways. */
  track(pose: Pose, stride: number, sway: number): void {
    if (!this.humanBats || !this.atCrease) return;
    copyPose(this.rawA, this.rawB); copyPose(this.rawB, pose);
    this.rawT0 = this.now; this.rawT1 = this.now + 1 / 45; this.raw = { stride, sway };
  }
  run(): void { this.play?.call('yes'); }
  wait(): void { this.play?.call('wait'); }
  dive(): void { this.play?.dive(); }

  private lateMovement(x: number): [number, number] {
    const t = this.path.timeAtX(x), g = this.ghost.timeAtX(x);
    if (!Number.isFinite(t) || !Number.isFinite(g)) return [0, 0];
    this.path.at(t, _a); this.ghost.at(g, _b);
    return [_a[1] - _b[1], _a[2] - _b[2]];
  }
  private styles(p: Player | null): BattingStyle { const k = p?.look.seed ?? 0; let s = this.styled.get(k); if (!s) this.styled.set(k, (s = p?.signature && SIGNATURE_BATTING[p.signature] ? { ...SIGNATURE_BATTING[p.signature], seed: (k % 997) / 997 } : styleOf((k % 997) / 997, p?.attack, p?.power))); return s; }
  private readonly styled = new Map<number, BattingStyle>();
  private commit(sw: Swing, t: number): void { this.pending = null; this.body.play(sw, t); }

  // ---- release -------------------------------------------------------------------------------------------------------

  private release(): void {
    const a = this.action as BowlingAction, id = this.bowler.player?.id ?? 0, f = this.fatigue.get(id) ?? fresh();
    if (!Number.isFinite(this.rhythm.gather)) this.rhythm.gather = 0.8;
    if (!Number.isFinite(this.rhythm.release)) this.rhythm.release = 0.58;
    if (this.rhythm.release > OVERSTEP) this.overstep();
    // the ball's own clock starts now, somewhere in the day's wind
    this.pitch.wind.offset = this.now;
    const d = this.delivery = buildDelivery(this.profile, this.plan, this.rhythm, { ball: this.cond, conditions: this.conditions, batter: this.hand, fatigue: f, rng: this.rng, wind: this.pitch.wind, scatter: this.set ? 0 : undefined }, a.run);
    this.rel = this.now; this.acc = 0;
    launchDelivery(this.ball, d);
    this.phase = 'flight'; this.phaseT = 0; this.carrier = null;
    if (this.plan.kind === 'bouncer') this.bouncers++;
    this.previous = this.plan.kind;
    const s = this.ball;
    this.path.t0 = this.ghost.t0 = this.rel;
    this.path.base.trace(s, this.env, -30, 3.4);
    this.traceGhost(d);
    if (this.path.base.crossing(PITCH.popping, _a)) this.wide = isWide(_a[1], _a[2], this.hand, this.sit.limited, this.body.guardY * (this.hand === 'left' ? -1 : 1));
    const g = this.path.base;
    this.last = { kind: d.kind, label: d.label, kmh: d.kmh, noBall: d.noBall, wide: false, shot: null, grade: null, timing: 0, bounce: Number.isFinite(g.bounceX) ? [g.bounceX, g.bounceY] : null, stumps: g.crossing(0, _b) ? [_b[1], _b[2]] : null, deviation: 0, runs: 0, symbol: '', text: '' };
    // the keeper moves to where it will arrive
    if (g.crossing(this.keeper.gx + 0.3, _a)) this.keeperTake = { t: g.timeAtX(this.keeper.gx + 0.3), y: _a[1], z: _a[2] };
    this.timeScale = this.humanBats && !this.quick ? BALL_SPEED[this.settings.ballSpeed] : 1;
    // whoever comes down the pitch is on his way as the ball leaves the hand; anything else shows later
    if (!this.humanBats) this.decideAt = this.now + (d.spin ? 0.04 : SIGNATURE_BATTING[this.striker.player?.signature ?? '']?.chargePace ? 0.02 : 0.13);
    else if (!this.raw) this.shapeAt = Math.max(this.now + (d.spin ? 0.24 : 0.12), this.path.timeAtX(1.5) - 0.44);
    this.body.batAt(this.now, this.batA);
    this.pitch.recordFootmark(a.run.release[1], 1);
    this.emit({ type: 'release', kind: d.kind, label: d.label, kmh: d.kmh, grade: d.grade, noBall: d.noBall, x: s.x, y: s.y, z: s.z });
    if (d.noBall) this.umpires[0].signal = 'noball';
  }

  /** The flight a batter would expect: even bounce, no movement off the seam, and the variation he thinks he picked. */
  private traceGhost(d: Delivery): void {
    const g = copyBall(this.pre, this.ball), skill = this.striker.player?.bat ?? 0.6, sure = this.rng() > (1 - skill) * 0.85;
    g.seamDev = 0;
    if (!d.spin) { g.conv *= lerp(0.6, 0.94, skill); g.rev *= lerp(0.35, 0.85, skill); }
    else if (!sure) { const arm = this.profile.arm === 'right' ? 1 : -1, stock = DELIVERIES[this.profile.repertoire[0]].turn * arm; if (DELIVERIES[d.kind].turn * arm * stock < 0.3) { g.wx = -Math.sign(stock) * Math.max(120, Math.abs(g.wx)); } }
    const e = this.env;
    this.ghost.base.trace(g, { bounceScale: e.bounceScale, gripScale: e.gripScale, seamScale: e.seamScale, outfieldScale: e.outfieldScale, rho: e.rho, wind: e.wind }, -2, 2.4);
  }

  /** A red ball never quite stops moving: the push that is only mistimed in a short game finds the edge in whites, the outside one more often than not, and most of all while the ball is new. */
  private edgy(lateral: number): number {
    if (this.match.format.id !== 'test') return lateral;
    // (against spin it is the pitch that does it: nothing much on the first morning, everything out of the dust of the last day)
    const inside = lateral * offSign(this.hand) > 0, k = this.delivery?.spin ? lerp(1.1, 2.7, smooth(1.05, 1.75, this.env.gripScale ?? 1)) : lerp(2, 3.1, clamp01(conventionalStrength(this.cond) * this.conditions.swing));
    // one that comes back at him is mostly met by the inner half of the bat or the pad behind it: a clean gate is the rare one
    const past = inside && this.rng() >= 0.5, e = !inside ? lateral * k : past ? lateral * k * 0.6 : -lateral * k * 1.2, t = this.path.timeAtX(0);
    if (Number.isFinite(t)) this.path.at(t, _a); else _a[2] = 9;
    // and he may play down the wrong line, but hardly ever by a whole bat's width; least of all to one that is hitting the stumps
    const most = past ? 0.15 : Math.abs(_a[1]) < 0.19 && _a[2] < 0.8 && this.rng() < 0.82 ? 0.088 : lerp(0.087, 0.12, this.rng());
    return most * Math.tanh(e / most);
  }
  /** Before he presses, the batter already moves towards the ball: forward or back, on the side he is aiming at. */
  private shapeUp(): void {
    this.shapeAt = Infinity;
    if (this.swung || this.body.mode !== 'ready') return;
    const s = this.wish ?? this.preview('ground', 0.7), sw = s && s.kind !== 'leave' ? planSwing(s, this.hand, this.now + 0.42, this.path, { assist: 1, advance: this.advanced, form: formOf(this.body.style, s.kind) }) : null;
    if (sw) this.body.prime(sw, this.now);
  }

  /** The computer batter makes up its mind. */
  private decide(): void {
    this.decideAt = Infinity;
    if (this.set) { this.perform(this.set); return; }
    const p = this.striker.player as Player, line = innings(this.match).batters[innings(this.match).striker], d = this.delivery as Delivery, hard = this.settings.humans[0] === this.settings.humans[1] ? 0.5 : this.settings.difficulty;
    const skill = clamp(p.bat + (hard - 0.5) * 0.22, 0.08, 0.99);
    const c = this.decision = decideBat({ bold: this.daring, moved: this.body.guardY, player: skill === p.bat ? p : { ...p, bat: skill }, hand: this.hand, faced: line.balls, sit: this.sit, delivery: d, path: this.path, ghost: this.ghost, field: [...this.posts.values(), [this.keeper.x, this.keeper.y], [16.2, this.bowler.y * 0.5]], keeperUp: this.keeper.x > -3, freeHit: innings(this.match).freeHit, lately: this.lately.get(p.name), rng: this.rng });
    if (c.stroke) { const l = this.lately.get(p.name) ?? []; l.push(c.stroke.kind); if (l.length > 4) l.shift(); this.lately.set(p.name, l); }
    const seen = Math.max(this.now, this.rel + (d.spin ? 0.26 : 0.13));
    if (c.kind === 'leave') { const r = readBall(this.path, this.hand, d.spin); this.later = { at: seen, run: () => this.body.leave(this.now, r.line, r.height) }; return; }
    if (c.kind === 'duck') { this.later = { at: seen, run: () => this.body.duck(this.now) }; return; }
    const advance = c.advance > 0 ? this.within(c.advance) : 0;
    if (advance > 0) { this.advanced = advance; this.body.advance(this.now, advance); }
    const s = c.stroke as Stroke, o = { assist: c.assist, advance, lateralError: this.edgy(c.lateral), heightError: c.height, edgeBias: c.edge, form: formOf(this.body.style, s.kind) }, probe = planSwing(s, this.hand, this.now + 0.4, this.path, { ...o, assist: 1 });
    if (!probe) return;
    const sw = planSwing(s, this.hand, probe.tArr + c.timing, this.path, o);
    if (sw) { this.swung = true; this.pending = { swing: sw, at: Math.max(this.now, sw.tContact - 0.46) }; }
  }

  /** The stroke that was arranged, met in the middle as far as the ball allows. */
  private perform(p: SetPiece): void {
    const s = p.stroke, seen = Math.max(this.now, this.rel + (this.delivery?.spin ? 0.26 : 0.13));
    if (s.kind === 'leave' || s.kind === 'duck') { const r = readBall(this.path, this.hand, false); this.later = { at: seen, run: () => (s.kind === 'duck' ? this.body.duck(this.now) : this.body.leave(this.now, r.line, r.height)) }; return; }
    const advance = p.advance ? this.within(p.advance) : 0;
    if (advance > 0) { this.advanced = advance; this.body.advance(this.now, advance); }
    const o = { assist: 1, advance, form: formOf(this.body.style, s.kind) }, probe = planSwing(s, this.hand, this.now + 0.4, this.path, o), sw = probe && planSwing(s, this.hand, probe.tArr, this.path, o);
    if (sw) { this.swung = true; this.pending = { swing: sw, at: Math.max(this.now, sw.tContact - 0.46) }; }
  }

  // ---- one physics step ----------------------------------------------------------------------------------------------

  private tick(): void {
    const s = this.ball, flight = this.phase === 'flight', pl = this.play;
    if (pl?.holder) return;
    const x0 = s.x, y0 = s.y, z0 = s.z, near = this.atCrease && x0 < 4.6 && x0 > -1.4 && (flight || this.clock - this.hitAt < 0.35);
    if (near && flight) copyBall(this.pre, s);
    const vz = s.vz, bounced = stepBall(s, STEP, this.env);
    if (bounced) this.onBounce(vz);
    this.sampleTrail();
    if (near) {
      this.batPose(this.now, this.batB);
      if (flight && !s.hitBat && collideBat(s, x0, y0, z0, this.batA, this.batB, STEP, this.body.mode === 'stroke' ? (this.body.swing?.soft ?? 1) : this.body.mode === 'raw' ? 1 : 0.5)) { copyPose(this.batA, this.batB); this.onBat(); return; }
      copyPose(this.batA, this.batB);
      if (flight) this.closest = Math.min(this.closest, this.batGap(s));
      if (this.hitBody(x0, y0, z0)) return;
    }
    if (flight || (pl && !pl.dead && this.clock - this.hitAt < 0.9)) {
      const i = Math.abs(s.x) < 0.6 && !this.wickets[0].broken ? collideStumps(s, x0, y0, z0, 0) : -1;
      if (i >= 0) { this.onStumps(i); return; }
    }
    if (this.phase === 'flight') { if (s.x < -0.35) this.onPassed(); return; }
    if (!pl) return;
    if (!pl.dead) {
      if (ROPE.k(s.x, s.y) >= 1) this.onRope(pl.airborne && s.bounces === 0);
      else pl.tick(x0, y0, z0);
    } else if (this.phase === 'play' || pl.boundary) this.beyond(x0, y0);
  }
  private hitAt = 0;
  private batGap(s: BallState): number { const p = this.batB.p; return Math.hypot(s.x - p[0], s.y - p[1], s.z - p[2]) < 1.1 ? Math.abs(s.x - p[0]) : Infinity; }
  private sampleTrail(): void { if (++this.trailTick >= 8) { this.trailTick = 0; if (this.trail.length < 5400) this.trail.push(this.ball.x, this.ball.y, this.ball.z); } }
  private trailTick = 0;

  /** The bat now: the stroke model, or the camera's bat interpolated between its frames so that its speed is right. */
  private batPose(t: number, out: Pose): Pose {
    if (this.body.mode === 'raw' && this.raw) return lerpPose(this.rawA, this.rawB, clamp01((t - this.rawT0) / Math.max(1e-3, this.rawT1 - this.rawT0)), out);
    return this.body.batAt(t, out);
  }

  private onBounce(vz: number): void {
    const s = this.ball, strip = s.x > -1.6 && s.x < L + 1.6 && Math.abs(s.y) < PITCH.halfWidth, first = this.phase === 'flight' && this.pitchedAt === null, sp = Math.hypot(s.vx, s.vy, vz);
    const [gx, gy] = strip && first ? this.pitch.recordBounce(s.x, s.y, sp) : this.spotOnGround(s.x, s.y);
    if (first) this.pitchedAt = [s.x, s.y];
    if (Math.abs(vz) > 0.9) this.emit({ type: 'bounce', x: s.x, y: s.y, z: s.z, speed: Math.abs(vz) + sp * 0.12, strip, first, gx, gy });
    if (ROPE.k(s.x, s.y) > 1.2) { const h = this.landAt(s.x, s.y); if (h <= LAKE.y + 0.02 && !this.wet) { this.wet = true; s.vx = s.vy = s.vz = 0; s.rolling = true; this.emit({ type: 'splash', x: s.x, y: s.y, z: h, speed: sp }); } }
  }
  private wet = false;

  private startPlay(airborne: boolean): LivePlay {
    const human = this.humanBats, sit = this.sit, p = this.striker.player as Player;
    this.phase = 'play'; this.phaseT = 0; this.hitAt = this.clock;
    const pl = this.play = new LivePlay(this, this.striker, this.nonStriker, { control: human ? 'human' : 'auto', auto: !human || this.settings.autoRun || this.settings.assist === 'raw', tempo: sit.tempo, judgement: human ? 0.8 : clamp01(p.bat * 0.75 + 0.2), lane: this.lane() });
    this.bowlerFree(true);
    // nobody runs in a lesson: the finish of the stroke is part of it
    if (this.set) pl.still = true;
    pl.react(airborne);
    if (!pl.fields(this.bowler)) this.bowlerFree(false);
    return pl;
  }
  /** The bowler can break off his follow-through once he is balanced; and when the ball is another man's he comes to the end of it first, one who stays down long later than the rest. */
  private bowlerFree(needed: boolean): void { const a = this.action as BowlingAction, t = this.runT, free = breaksOff(a, Math.max(t, a.run.tRelease + (this.profile.style === 'pace' ? 0.62 : 0.42) + (needed ? 0 : 0.18 + 0.35 * Math.max(0, a.style.stay - 1)))); this.bowler.hold = Math.max(0, free - t); this.bowler.x = this.bowler.rig.x; this.bowler.y = this.bowler.rig.y; }

  private onBat(): void {
    const s = this.ball, c = s.contact, sw = this.body.swing, h = this.hand, d = this.pre;
    const exit: Vec3 = [s.vx, s.vy, s.vz], speed = speedOf(s), stroke = this.body.mode === 'stroke' && sw ? sw : null;
    this.shot = classifyShot({ contact: true, swung: !!stroke, face: c.face, exit, exitSpeed: speed, batAxis: stroke?.rv, contactZ: c.z, hand: h, batSpeed: c.batSpeed, intent: stroke?.kind });
    // how thin: a feather hardly changes the ball's direction
    const cosA = (d.vx * s.vx + d.vy * s.vy + d.vz * s.vz) / Math.max(1e-6, speedOf(d) * speed);
    this.thin = c.face === 2 || c.face === 3 ? 1 - smooth(0.02, 0.24, 1 - cosA) : 0;
    this.contactAngle = fieldAngle(s.vx, s.vy, h);
    const elev = Math.atan2(s.vz, Math.hypot(s.vx, s.vy));
    const grade = stroke ? stroke.grade : this.body.mode === 'raw' ? gradeTiming(0, 0) : null;
    if (this.last) { this.last.shot = this.shot; this.last.grade = grade; this.last.timing = stroke ? stroke.early * 1000 : 0; }
    this.struck = this.trail.length / 3; this.trail.push(s.x, s.y, s.z);
    this.byes = null; this.wide = false;
    this.emit({ type: 'bat', quality: clamp01(c.e / 0.5) * (c.face === 1 ? 1 : 0.25), speed, face: c.face, shot: this.shot, grade, lofted: elev > 0.25 && speed > 12, x: s.x, y: s.y, z: s.z });
    this.startPlay(true);
  }
  private thin = 0;

  /** Pads, gloves, body, helmet: whichever the ball meets first in this step. */
  private hitBody(x0: number, y0: number, z0: number): boolean {
    const s = this.ball, dx = s.x - x0, dy = s.y - y0, dz = s.z - z0;
    let best = 2, k = -1;
    this.body.parts.forEach((p, i) => { const t = capsuleToi(x0, y0, z0, dx, dy, dz, p.shape, BALL.radius); if (t >= 0 && t < best) { best = t; k = i; } });
    if (k < 0) return false;
    const part = this.body.parts[k], sp = speedOf(s), soft = part.part === 'helmet' ? 0.45 : part.part === 'glove' ? 0.3 : part.part === 'pad' ? 0.24 : 0.14;
    if (collideCapsule(s, x0, y0, z0, part.shape, soft) < 0) return false;
    this.emit({ type: 'body', part: part.part, speed: sp, x: s.x, y: s.y, z: s.z });
    if (part.part === 'glove' && !s.hitBat) {
      s.hitBat = true; this.thin = 0.75; this.shot = { id: 'glove', name: 'Off the glove' }; if (this.last) this.last.shot = this.shot;
      this.contactAngle = fieldAngle(s.vx, s.vy, this.hand); this.wide = false; this.struck = this.trail.length / 3;
      if (this.play) this.play.react(true); else this.startPlay(true);
      return true;
    }
    if (!s.hitPad && !s.hitBat) {
      s.hitPad = true; this.wide = false;
      const stroke = this.body.mode === 'stroke' || this.body.mode === 'raw', facts = trackLbw(this.pre, this.env, this.hand, stroke, false);
      this.padded = !stroke && this.body.mode !== 'duck'; this.byes = this.padded ? null : 'legbye';
      this.contactAngle = fieldAngle(s.vx, s.vy, this.hand); this.struck = this.trail.length / 3;
      if (part.part !== 'helmet' && part.part !== 'arm' && worthAppealing(facts, this.pre.z)) this.ask({ kind: 'lbw', facts, touched: false, thin: 0, out: facts.verdict === 'out', by: null });
      if (this.last) this.last.shot ??= { id: 'pad', name: 'Struck on the pad' };
      this.startPlay(false).barred = this.padded;
      return true;
    }
    s.hitPad = true;
    if (this.play) this.play.react(this.play.airborne && s.bounces === 0);
    return true;
  }

  private onStumps(i: number): void {
    const s = this.ball, [vx, vy, vz] = [s.vx, s.vy, s.vz], sp = speedOf(s);
    deflectOffStump(s, i, 0);
    this.wickets[0].strike(i, s.z, s.vx - vx, s.vy - vy, s.vz - vz);
    this.emit({ type: 'stumps', end: 0, speed: sp, bowled: true, x: s.x, y: s.y, z: s.z });
    const safe = this.delivery?.noBall || innings(this.match).freeHit;
    if (!this.play) { this.wide = false; this.startPlay(false); }
    const pl = this.play as LivePlay;
    if (safe) { pl.react(false); return; }
    this.bowled = true; pl.still = true; this.appeal = null;
    this.wicketPending = { kind: 'bowled', who: 'striker', fielder: null, atStrikersEnd: true };
    pl.react(false); pl.finish(0.9);
  }

  /** Past the bat and the stumps. */
  private onPassed(): void {
    const s = this.ball;
    const stroke = this.body.mode === 'stroke' || (this.body.mode === 'raw' && this.closest < 0.4), gap = this.missDistance();
    if (stroke) { this.emit({ type: 'beaten', gap, x: s.x, y: s.y, z: s.z }); if (this.last && !this.last.shot) this.last.shot = { id: 'miss', name: gap < 0.06 ? 'Beaten' : 'Play and miss' }; const sw = this.body.swing; if (this.last && sw) { this.last.grade = Math.abs(sw.early) > 0.1 ? 'beaten' : sw.grade; this.last.timing = sw.early * 1000; } }
    else if (this.last && !this.last.shot) this.last.shot = { id: 'leave', name: this.body.mode === 'duck' ? 'Ducks under it' : 'Leaves it' };
    this.byes = this.wide ? null : 'bye';
    this.keeper.reads = true; this.startPlay(false); this.keeper.reads = false;
    const k = this.keeperTake;
    // a keen keeper goes up for anything that passes close
    if (stroke && gap < 0.05 && !this.wide && this.rng() < 0.3) this.feather = true;
    if (k && this.keeper.x > -3 && this.advanced + this.reachOut() > 0.02) this.stumpedAt = this.rel + k.t + 0.34;
  }
  private feather = false;
  private caughtSeen = false;
  /** Metres the back foot is out of the ground. */
  private reachOut(): number { return this.body.rig ? Math.max(0, this.advanced - 0.12) : 0; }
  /** How far the ball missed the bat by, near the moment of the stroke. */
  private missDistance(): number { const sw = this.body.swing; if (!sw) return 1; this.path.at(sw.tContact, _a); return Math.max(0.005, Math.hypot(_a[1] - sw.C[1], _a[2] - sw.C[2]) * 0.6 + Math.abs(sw.early) * 0.9); }

  private onRope(full: boolean): void {
    const s = this.ball, pl = this.play as LivePlay, d = Math.hypot(s.x, s.y);
    pl.cross(full);
    this.emit({ type: 'boundary', runs: full ? 6 : 4, angle: this.contactAngle, distance: d });
    const [ox, oy] = this.outward(s.x, s.y), a = Math.atan2((this.end ? s.y : -s.y) / ROPE.ry, ((this.end ? PITCH.length - s.x : s.x) - ROPE.centreX) / ROPE.rx), sp = collideRope(s, ox, oy, cushioned(a, ROPE.rx, ROPE.ry));
    if (sp > 0) this.emit({ type: 'rope', x: s.x, y: s.y, z: s.z, speed: sp });
  }
  /** Outside the rope: into the pickets, or up on the bank. */
  private beyond(x0: number, y0: number): void {
    const s = this.ball, k = (x: number, y: number): number => Math.hypot((x - ROPE.centreX) / (ROPE.rx + 3.3), (y - ROPE.centreY) / (ROPE.ry + 3.3));
    if (k(x0, y0) < 1 && k(s.x, s.y) >= 1) {
      const [ox, oy] = this.outward(s.x, s.y), sp = collideFence(s, ox, oy, 1.08);
      if (sp > 0) { this.emit({ type: 'fence', x: s.x, y: s.y, z: s.z, speed: sp }); s.x = x0; s.y = y0; }
    }
  }
  /** The way out of the ground at a place on its edge. */
  private outward(x: number, y: number): [number, number] { const nx = (x - ROPE.centreX) / ROPE.rx ** 2, ny = (y - ROPE.centreY) / ROPE.ry ** 2, l = Math.hypot(nx, ny) || 1; return [nx / l, ny / l]; }

  leaveCrease(): void {
    if (!this.atCrease) return;
    this.atCrease = false;
    const p = this.facing ?? this.striker;
    p.adopt(this.body.rig, 0.28);
    p.hd = 0; p.dir = 0;
  }

  // ---- appeals and decisions -----------------------------------------------------------------------------------------

  private ask(o: Omit<Appeal, 'at' | 'decideAt' | 'asked' | 'given'>): void {
    if (this.appeal || this.delivery?.noBall || innings(this.match).freeHit) return;
    const at = this.clock + (o.kind === 'lbw' ? 0.18 : 0.12);
    this.appeal = { ...o, at, decideAt: at + (this.quick ? 0.05 : o.kind === 'lbw' ? 1.35 : 0.95), asked: false, given: null };
  }
  private stepAppeal(): void {
    const a = this.appeal, pl = this.play;
    if (!a || a.given !== null) return;
    if (!a.asked && this.clock >= a.at) {
      a.asked = true;
      this.emit({ type: 'appeal', kind: a.kind });
      const u = this.umpires[a.kind === 'stumped' ? 1 : 0];
      for (const m of this.men) { if (m === pl?.holder && a.kind !== 'caught') { continue; } if (m.distance(u.x, u.y) < 40 && !m.busy && (m.role !== 'fielder' || m.distance(0, 0) < 24)) { m.watch(u.x, u.y, 1.7); m.do('appeal', 0.14); } }
    }
    if (this.clock < a.decideAt) return;
    a.given = a.kind === 'lbw' ? umpireLbw(a.facts as LbwFacts, this.rng) : a.kind === 'caught' ? (a.touched ? umpireHears(a.thin, this.rng) : this.rng() < 0.16) : a.out;
    this.emit({ type: 'decision', out: a.given, kind: a.kind });
    const u = this.umpires[a.kind === 'stumped' ? 1 : 0];
    this.signal(u, a.given ? 'out' : 'notout');
    if (a.given && pl && !pl.dead) { pl.still = true; pl.finish(0.3); }
    this.offerReview(a);
  }
  private signal(u: Person, s: Signal): void { u.signal = s; u.do('signal', 0.2); u.watch(20, 20, 2); this.emit({ type: 'signal', signal: s }); }

  /** Whoever the decision went against may ask for it to be looked at again. */
  private offerReview(a: Appeal): void {
    const side = a.given ? this.batting : this.fielding, left = this.match.reviews[side];
    if (left <= 0 || a.kind === 'stumped') return;
    if (this.settings.humans[side] && !this.autopilot) { this.offer = { side, until: this.now + 6 }; this.emit({ type: 'review', state: 'offer' }); return; }
    const w = wantsReview({ given: a.given as boolean, lbw: a.facts, touched: a.touched, caught: a.kind === 'caught', batting: !!a.given, left, wicketsLeft: this.sit.wicketsLeft, rng: this.rng });
    if (w) this.openReview(side);
  }
  /** `R`: a person asks. */
  requestReview(): boolean { if (!this.offer || this.now > this.offer.until) return false; this.openReview(this.offer.side); return true; }
  private openReview(side: 0 | 1): void {
    const a = this.appeal as Appeal, touched = a.touched;
    this.offer = null;
    const flight = this.trail.slice(0, Math.max(3, this.struck * 3)), others = a.kind === 'lbw' ? [{ at: 0.024, size: 0.8 }] : [];
    this.review = openReview({ kind: a.kind === 'lbw' ? 'lbw' : 'caught', by: side, given: a.given as boolean, lbw: a.facts, touched, edge: edgeTrace(240, touched ? 1 - a.thin * 0.7 : 0, others, this.rng), flight });
    if (!this.review.kept) this.match.reviews[side]--;
    if (this.quick) this.review.t = 99;
    const p = side === this.batting ? this.striker : this.bowler;
    if (!this.atBat(p)) { p.signal = 'review'; p.do('signal', 0.2); }
    this.phase = 'review'; this.phaseT = 0; this.timeScale = 1;
    this.emit({ type: 'review', state: 'open' });
  }
  private closeReview(): void {
    const r = this.review as Review, a = this.appeal;
    this.emit({ type: 'review', state: 'done', overturned: r.final !== r.given, kept: r.kept });
    if (a) a.given = r.final;
    if (this.refer) this.refer.out = r.final;
    if (this.quick) this.signal(this.umpires[0], r.final ? 'out' : 'notout');
    if (r.given && !r.final && this.play) this.play.runs = 0;
    this.phase = 'play'; this.review = null;
    // once the finger is up the ball is dead, whatever the pictures say afterwards
    if (r.given && r.kind !== 'runout' && this.play && !this.play.holder && !this.play.dead) { this.play.dead = true; this.play.deadAt = this.clock; }
  }

  // ---- settling the ball ---------------------------------------------------------------------------------------------

  /** Everything has stopped: score it. */
  private settle(): void {
    const pl = this.play as LivePlay, a = this.appeal, d = this.delivery as Delivery, inn = innings(this.match), nets = this.match.format.id === 'nets', st = this.striker;
    if (a?.given) this.wicketPending = { kind: a.kind === 'lbw' ? 'lbw' : a.kind === 'stumped' ? 'stumped' : 'caught', who: 'striker', fielder: a.by, atStrikersEnd: true };
    else if (pl.runOut && (!this.refer || this.refer.out)) this.wicketPending = { kind: 'runout', who: pl.runOut.runner === pl.a ? 'striker' : 'nonStriker', fielder: pl.runOut.fielder, atStrikersEnd: pl.runOut.end === 0 };
    let w = this.wicketPending;
    if (w && w.kind !== 'runout' && (d.noBall || inn.freeHit)) w = null;
    const wide = this.wide && !this.ball.hitBat && !this.ball.hitPad, none = this.padded && !this.ball.hitBat, runs = none ? 0 : pl.boundary || pl.runs, i = this.last as LastBall, line = inn.batters[inn.striker];
    let reach = 0;
    for (let k = this.struck * 3; k >= 0 && k + 2 < this.trail.length; k += 3) reach = Math.max(reach, Math.hypot(this.trail[k], this.trail[k + 1]));
    const o: BallOutcome = {
      runs, boundary: none ? 0 : pl.boundary, extra: d.noBall ? 'noball' : wide ? 'wide' : null, byes: !this.ball.hitBat && !wide && runs ? (this.byes ?? 'bye') : null,
      wicket: nets ? null : (w?.kind ?? null), who: w?.who, fielder: w?.fielder?.player?.id ?? -1, atStrikersEnd: w?.atStrikersEnd,
      angle: this.contactAngle, distance: this.shot ? reach : 0, shot: this.shot?.id ?? i.shot?.id ?? '', pitchX: this.pitchedAt?.[0], pitchY: this.pitchedAt?.[1], stumpY: i.stumps?.[0], stumpZ: i.stumps?.[1], kmh: d.kmh,
    };
    const bat = { runs: line.runs, balls: line.balls }, out = w?.who === 'nonStriker' ? this.nonStriker : st, name = (id: number): string => this.teams[this.fielding].players[id]?.short ?? '';
    const r = this.result = recordBall(this.match, o), rec = r.record;
    i.wide = wide; i.runs = rec.total; i.symbol = w && nets ? 'W' : rec.symbol;
    tire(this.fatigue.get(this.bowler.player?.id ?? 0) ?? fresh(), this.profile, this.plan.effort);
    wearBall(this.cond, 1 + (pl.boundary ? 0.8 : 0) + (this.ball.hitBat ? 0.15 : 0), clamp01(this.pitch.look.dry * 0.8 + 0.15));
    this.pitch.advance(rec.legal ? 1 / 6 : 0.08);
    this.emit({ type: 'scored', symbol: i.symbol, total: rec.total, runs, legal: rec.legal });
    let time = 1.25;
    if (w) {
      if (nets) this.outs++;
      const text = nets ? w.kind : dismissalText({ kind: w.kind, bowler: this.bowler.player?.id ?? 0, fielder: w.fielder?.player?.id ?? -1 }, name);
      i.text = text;
      this.emit({ type: 'wicket', kind: w.kind, batter: out.player?.id ?? 0, runs: bat.runs, balls: bat.balls + (rec.legal ? 1 : 0), text });
      this.celebrate(); time = nets ? 2.6 : 5.6;
      if (!nets) this.dismiss(out);
      if (w.kind === 'bowled' || w.kind === 'runout') this.signal(this.umpires[w.kind === 'runout' && w.atStrikersEnd ? 1 : 0], 'out');
    } else if (pl.boundary) { this.signal(this.umpires[0], pl.boundary === 6 ? 'six' : 'four'); time = pl.boundary === 6 ? 3.3 + comesDown(this.ball) : 3.4; this.react(pl.boundary); }
    else if (wide) { this.signal(this.umpires[0], 'wide'); time = 1.9; }
    else if (d.noBall) { this.signal(this.umpires[0], 'noball'); time = 2; }
    else if (o.byes) { this.signal(this.umpires[0], o.byes); time = 1.9; }
    else if (runs) time = 1.6;
    else if (this.last?.shot?.id === 'miss' && !this.quick && !nets) { this.groan(); time = 2.3; }
    if (r.milestone) { this.emit({ type: 'milestone', batter: rec.striker, runs: r.milestone }); time = Math.max(time, 4.2); if (!this.atBat(st)) st.do('raise', 0.3); else { this.atCrease = false; st.adopt(this.body.rig, 0.35); st.do('raise', 0.4); } }
    if (r.bowlingFeat) this.emit({ type: 'feat', bowler: rec.bowler, feat: r.bowlingFeat });
    if (this.challenge && !this.verdict) this.conclude(this.challenge.judge(this.match));
    if (r.overDone) this.emit({ type: 'over', number: Math.floor(inn.balls / 6), runs: inn.runs, wickets: inn.wickets });
    if (r.inningsDone) this.emit({ type: 'innings', ended: true });
    if (this.match.done) this.emit({ type: 'result', text: this.verdict?.text ?? this.match.result });
    this.phase = 'dead'; this.phaseT = 0; this.deadFor = this.quick ? 0 : time; this.timeScale = 1;
    if (this.atCrease && !w) this.body.hold(this.now);
    // the ball makes its way back to the bowler
    this.returnBall();
    this.company.clear();
    if (this.quick || nets || w || this.match.done || r.inningsDone) return;
    if (r.overDone && !r.milestone && !this.set) { this.deadFor = Math.max(time, 2); this.meeting = 0.6; }
    else if (!runs && this.ball.hitBat && pl.holder && pl.holder !== this.bowler && pl.holder !== this.keeper) this.company.wellFielded(this.nth, pl.holder, this.men);
  }

  /** The challenge is decided: whatever the scoreboard says, nothing more is bowled. */
  private conclude(v: Verdict | null): void {
    this.verdict = v;
    if (!v || this.match.done) return;
    this.match.done = true; this.match.result = v.text; this.match.winner = v.outcome === 'won' ? 0 : v.outcome === 'lost' ? 1 : null;
  }

  private returnBall(): void {
    const h = this.play?.holder;
    if (this.quick || !h || h === this.bowler) { this.carrier = h ?? null; return; }
    this.carrier = h;
  }
  private celebrate(): void {
    const b = this.play?.caught?.by ?? this.play?.runOut?.fielder ?? this.bowler, [cx, cy] = [b.x * 0.6 + this.bowler.x * 0.4, b.y * 0.6 + this.bowler.y * 0.4];
    // each comes in from his own side, so that nobody has to go through anybody: the first few close in, the others behind them
    const near = this.men.filter((m) => m !== b && !m.busy && m.distance(cx, cy) <= 52).sort((p, q) => Math.atan2(p.y - cy, p.x - cx) - Math.atan2(q.y - cy, q.x - cx)), turn = near.length ? Math.atan2(near[0].y - cy, near[0].x - cx) : 0;
    this.men.forEach((m) => {
      if (m.busy && m.act !== 'appeal') return;
      const k = near.indexOf(m), a = turn + (k / Math.max(1, near.length)) * 6.2832, r = k % 2 ? 1.95 : 1.15;
      m.strafe = false; m.do(m !== b && k < 0 && m.act !== 'appeal' ? 'clap' : 'celebrate', 0.25); m.watch(cx, cy, 1.6);
      if (m === b) m.go(cx, cy, 2.2); else if (k >= 0) m.go(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 4 + 1.2 * m.seed); else m.go(m.x + (cx - m.x) * 0.2, m.y + (cy - m.y) * 0.2, 2);
    });
  }
  /** Past the bat and past everything: hands go up behind the wicket, and the bowler wants to know how. */
  private groan(): void {
    this.men.forEach((m, k) => {
      const own = (this.nth * 0.382 + m.seed * 7 + k * 0.17) % 1, far = m.distance(0, 0);
      if (m.busy || (m !== this.bowler && far > 24)) return;
      m.stop();
      if (m === this.bowler) m.do('despair', 0.4); else if (own < 0.35) m.do('despair', 0.35); else if (own < 0.8) m.do('clap', 0.4);
    });
  }
  /** The field after a boundary: a clap for a good shot, hands on hips, the bowler not pleased. */
  private react(runs: number): void {
    for (const m of this.men) { if (m.busy) continue; m.stop(); if (m === this.bowler) m.do(runs === 6 || this.rng() < 0.4 ? 'despair' : 'idle', 0.4); else if (this.rng() < 0.2) m.do('clap', 0.4); }
  }
  private dismiss(p: Person): void {
    if (this.atBat(p)) { this.atCrease = false; p.adopt(this.body.rig, 0.5); }
    this.leaving = p; p.do('idle', 0.5);
  }
  leaving: Person | null = null;

  /** After the dead time: next ball, next over, next innings, or the end. */
  private next(): void {
    const r = this.result as BallResult;
    this.leaving = null;
    if (this.match.done) { this.phase = 'result'; this.phaseT = 0; return; }
    if (r.inningsDone) { this.phase = 'innings'; this.phaseT = 0; return; }
    if (r.overDone && !this.humanBats && worthDeclaring(this.match)) { this.enough(); return; }
    if (r.overDone && this.cond.overs >= this.match.format.newBall - 1e-6) { this.cond = newBall(this.match.format.ball); this.emit({ type: 'newball' }); }
    if (r.overDone) { this.phase = 'over'; this.phaseT = 0; this.turnEnds(); startOver(innings(this.match)); if (this.humanBowls) { this.choosing = true; this.giveBall(this.suggest()); } else { this.giveBall(this.suggest()); } this.lineUp(); this.newOver(true); this.meeting = Infinity; this.emit({ type: 'ends', number: Math.floor(innings(this.match).balls / 6) }); return; }
    this.prepare(true);
  }
  /** Moves on from an over or innings break when nothing is waiting for a person. */
  continue(): void {
    if (this.phase === 'over') { this.choosing = false; this.prepare(true); }
    else if (this.phase === 'innings') { nextInnings(this.match, this.makeThemBatAgain()); this.followOn = null; this.end = 0; this.emit({ type: 'innings', ended: false }); this.openInnings(); this.prepare(true); }
  }
  /** The follow-on: a person is asked at the break, the computer wants it unless its bowlers have been out there for too long. */
  private makeThemBatAgain(): boolean { return canFollowOn(this.match) && (this.followOn ?? (this.settings.humans[this.match.innings[0].side] && !this.autopilot ? false : this.match.innings[1].balls < 660)); }
  /** Only a whole Test leaves the captain that choice; a challenge has its own end. */
  get canDeclare(): boolean { const f = this.match.format; return this.phase === 'setup' && f.id === 'test' && !Number.isFinite(f.overs) && (!this.challenge || this.challenge.scenario.goal.kind === 'match'); }
  /** The batting captain has enough. */
  declare(): boolean { if (!this.canDeclare) return false; this.enough(); return true; }
  private enough(): void {
    declare(this.match);
    if (this.challenge) this.conclude(this.challenge.judge(this.match));
    this.emit({ type: 'innings', ended: true }); this.phase = this.match.done ? 'result' : 'innings'; this.phaseT = 0;
    if (this.match.done) this.emit({ type: 'result', text: this.match.result });
  }

  /** Bowling from the other end: the frame turns, the people stay where they are. */
  private turnEnds(): void {
    if (this.atCrease && this.facing) { this.atCrease = false; this.facing.adopt(this.body.rig); }
    this.end = (1 - this.end) as 0 | 1; this.pitch.end = this.end;
    for (const p of [...this.men, ...this.bats, ...this.umpires]) p.turn(L);
    this.ball.x = L - this.ball.x; this.ball.y = -this.ball.y;
    // (a ball on its way back to the bowler turns with the rest)
    if (this.toss) { this.toss.from[0] = L - this.toss.from[0]; this.toss.from[1] = -this.toss.from[1]; }
    this.umpires.reverse();
    for (const w of this.wickets) w.reset();
  }

  // ---- time ----------------------------------------------------------------------------------------------------------

  /** Cuts short the wait between balls. */
  skip(): void {
    if (this.phase === 'dead') this.deadFor = 0;
    else if (this.phase === 'review' && this.review) this.review.t = Math.max(this.review.t, (this.review.stages.at(-1)?.until ?? 0) - 1.6);
    else if ((this.phase === 'over' || this.phase === 'innings') && this.phaseT > 0.4) this.continue();
    else if (this.phase === 'setup' && !this.humanBowls) this.startRunUp();
    if (this.offer) this.offer.until = this.now;
  }

  /** Advances the match by `dt` real seconds. */
  step(dt: number): void {
    const s = dt * this.timeScale;
    this.phaseT += dt;
    switch (this.phase) {
      case 'setup':
        this.now += s;
        if (this.quick) { this.startRunUp(); const r = (this.action as BowlingAction).run; this.runT = r.tRelease - 0.02; this.body.ready(this.now, 'still'); this.beats = 2; break; }
        { const more = this.interlude?.seconds ?? 0;
          if (this.phaseT > Math.max(1.25, more - 0.1)) this.body.takeGuard(this.now);
          if (more > 0 && this.phaseT > more) this.bowler.watch(0, 0, 1);
          if (!this.humanBowls && !this.hold && this.phaseT > (more ? more + (this.humanBats ? 1.7 : 0.9) : this.humanBats ? 2.4 : 1.9) && this.bowler.there) this.startRunUp(); }
        break;
      case 'runup': this.runUp(s); break;
      case 'flight': case 'play': this.liveStep(s); break;
      // (the ball waits for the umpires, and so does its clock)
      case 'review': { const r = this.review as Review, was = r.stage; this.now += s; this.rel += s; const over = stepReview(r, dt); if (r.stage === 'verdict' && was !== 'verdict') this.signal(this.umpires[0], r.final ? 'out' : 'notout'); if (over) this.closeReview(); break; }
      case 'dead': this.now += s; this.afterStep(s); if (this.phaseT >= this.deadFor && !this.set) this.next(); break;
      case 'over': this.now += s; if (!this.choosing && this.phaseT > (this.quick ? 0 : 3.1)) this.continue(); else if (this.quick) this.continue(); break;
      case 'innings': this.now += s; if (this.quick || (this.autopilotAll && this.phaseT > 6)) this.continue(); break;
      case 'result': this.now += s; break;
    }
    if (this.phase !== 'flight' && this.phase !== 'play') { if (this.atCrease && this.phase !== 'runup') this.body.update(this.now, Math.max(s, 1e-4)); for (const w of this.wickets) if (!w.resting) for (let i = 0; i < Math.min(40, Math.round(s / STEP)); i++) w.step(STEP); }
    this.movePeople(s);
  }
  private get autopilotAll(): boolean { return this.autopilot || (!this.settings.humans[0] && !this.settings.humans[1]); }

  private runUp(s: number): void {
    const a = this.action as BowlingAction, r = a.run, before = this.runT;
    // a person bowling gets the last strides a little slower, to feel the beat
    const slow = this.humanBowls ? lerp(1, 0.72, smooth(r.tGather - 0.6, r.tGather, this.runT)) : 1;
    s *= slow; this.timeScale = 1;
    this.now += s; this.runT += s;
    for (const f of a.falls) if (f.on > before && f.on <= this.runT && f.on > 0) this.emit({ type: 'footfall', who: this.bowler, heavy: f.kind !== 'run' });
    const pace = this.profile.style === 'pace', trigger = r.tRelease - (pace ? 0.26 : 0.34) - this.body.early, early = Math.min(trigger, r.tRelease - 0.36);
    if (this.runT >= r.tRelease - this.body.wakes) this.body.lift(this.now);
    // nobody let go in time and the stride is too long: only the arcade setting forgives that
    if (this.humanBowls && this.beats < 2 && this.settings.assist !== 'arcade' && this.runT > this.beatTimes().release + OVERSTEP * RELEASE_WINDOW) { this.rhythm.release = OVERSTEP + 0.08; this.beats = 2; this.overstep(); }
    if (before < early && this.runT >= early && this.body.mode === 'guard') { const go = this.wander(); if (go !== 'no') { this.body.bold = true; this.body.ready(this.now, go); } }
    if (before < trigger && this.runT >= trigger && this.body.mode === 'guard') this.body.ready(this.now, pace ? 'back-and-across' : 'press');
    // the ring walks in with the bowler
    if (before < r.tRelease - 2.2 && this.runT >= r.tRelease - 2.2) for (const [m, [x, y]] of this.posts) { const d = Math.hypot(x, y); if (d >= 19) { const k = Math.min(3, d * 0.09) / d; m.do('ready', 0.5); m.go(x * (1 - k), y * (1 - k), 2); m.watch(1, 0, 0.8); } }
    if (this.raw && this.humanBats) this.body.raw(this.rawB, this.raw.stride, this.raw.sway, this.now);
    this.body.watch[0] = a.run.release[0]; this.body.watch[1] = a.run.release[1]; this.body.watch[2] = 1.9;
    this.body.update(this.now, Math.max(s, 1e-4));
    if (this.runT >= r.tRelease) this.release();
  }

  /** The ball is live: physics at 960 steps a second, people and body between. */
  private liveStep(s: number): void {
    if (this.humanBats && this.phase === 'play' && this.timeScale < 1) this.timeScale = Math.min(1, this.timeScale + s * 1.6);
    this.acc += s;
    const n = Math.floor(this.acc / STEP);
    this.acc -= n * STEP;
    for (let i = 0; i < n; i++) {
      this.now += STEP; this.bodyAcc += STEP;
      if (this.now >= this.decideAt) this.decide();
      if (this.now >= this.shapeAt) this.shapeUp();
      if (this.later && this.now >= this.later.at) { const l = this.later; this.later = null; l.run(); }
      if (this.pending && this.now >= this.pending.at) this.commit(this.pending.swing, this.now);
      if (this.atCrease && this.bodyAcc >= 1 / 120) this.moveBody();
      if (this.phase === 'flight' || this.play) this.tick();
      for (const w of this.wickets) if (!w.resting) w.step(STEP);
      if (this.phase !== 'flight' && this.phase !== 'play') return;
    }
    this.runT += s;
    const pl = this.play;
    if (this.phase === 'flight') { this.readyKeeper(); return; }
    if (!pl) return;
    this.stepAppeal();
    if (this.phase !== 'play') return;
    if (this.stumpedAt <= this.now) this.tryStumping();
    const had = pl.dead;
    pl.step(s);
    if (pl.caught && !this.appeal && !had) this.onCaught();
    if (this.feather && pl.holder === this.keeper && !this.appeal) { this.feather = false; this.ask({ kind: 'caught', facts: null, touched: false, thin: 1, out: false, by: this.keeper }); }
    if (pl.runOut && !this.refer) this.onRunOut();
    if (!pl.dead || this.clock < pl.deadAt) return;
    if (this.appeal && this.appeal.given === null) { if (this.clock > this.appeal.decideAt + 0.5) this.stepAppeal(); return; }
    if (this.offer) { if (this.now < this.offer.until) return; this.offer = null; }
    this.settle();
  }
  private moveBody(): void {
    const b = this.body, s = this.ball;
    if (this.raw && this.humanBats && b.mode !== 'stroke') b.raw(this.rawB, this.raw.stride, this.raw.sway, this.now);
    if (this.phase === 'flight') { b.watch[0] = s.x; b.watch[1] = s.y; b.watch[2] = s.z; } else { b.watch[0] = clamp(s.x, -60, 70); b.watch[1] = s.y; b.watch[2] = Math.min(30, s.z + 0.3); }
    b.update(this.now, this.bodyAcc); this.bodyAcc = 0;
  }
  private readyKeeper(): void {
    const k = this.keeperTake, m = this.keeper;
    if (!k) return;
    const left = k.t - this.clock;
    // (a fifth of a second to read the line, and then he goes)
    if (left < (Math.abs(k.y - m.y) > 0.9 ? 0.95 : 0.75) && this.clock > 0.2 && m.act === 'crouch') { m.do('take', 0.3); m.t = -left; m.strafe = true; m.aim(m.gx + 0.34, k.y, clamp(k.z, 0.1, 2.4)); m.go(m.gx, clamp(k.y, m.y - 3, m.y + 3), 5); }
    if (m.act === 'take') m.t = Math.min(m.t, -left);
  }

  private onCaught(): void {
    const c = (this.play as LivePlay).caught;
    if (!c || this.caughtSeen) return;
    this.caughtSeen = true;
    if (this.delivery?.noBall || innings(this.match).freeHit) return;
    const behind = c.by.role === 'keeper' || c.by.distance(0, 0) < 18;
    if (behind && this.thin > 0.35) { this.ask({ kind: 'caught', facts: null, touched: true, thin: this.thin, out: true, by: c.by }); return; }
    this.wicketPending = { kind: 'caught', who: 'striker', fielder: c.by, atStrikersEnd: true };
    this.emit({ type: 'decision', out: true, kind: 'caught' });
  }
  private tryStumping(): void {
    this.stumpedAt = Infinity;
    const pl = this.play, k = this.keeper;
    if (!pl || pl.holder !== k || pl.running || this.delivery?.noBall) return;
    k.do('stump', 0.08); k.aim(0, 0, 0.72);
    this.wickets[0].scatter(1, 0.1, 0.6); this.emit({ type: 'stumps', end: 0, speed: 5, bowled: false, x: 0, y: 0, z: 0.72 });
    // a batter down the pitch rarely gets back; one who only leaned out usually has
    const out = this.advanced > 0.35 ? this.rng() < 0.9 : this.rng() < 0.3;
    this.appeal = null; this.ask({ kind: 'stumped', facts: null, touched: false, thin: 0, out, by: k });
  }
  private onRunOut(): void {
    const r = (this.play as LivePlay).runOut;
    if (!r) return;
    this.refer = { out: true, reason: `${Math.round(r.short * 100) / 100} s short` };
    this.emit({ type: 'appeal', kind: 'runout' });
    for (const m of this.men) if (m.distance(r.runner.person.x, r.runner.person.y) < 26 && !m.busy) m.do('appeal', 0.15);
    if (this.quick || r.short > 0.22) { this.emit({ type: 'decision', out: true, kind: 'runout' }); return; }
    this.review = openReview({ kind: 'runout', by: -1, given: true, lbw: null, touched: false, edge: null, flight: [], out: true, reason: 'Short of the crease' });
    this.phase = 'review'; this.phaseT = 0; this.emit({ type: 'review', state: 'open' });
  }

  private afterStep(s: number): void {
    const pl = this.play;
    if (!pl) return;
    // a ball that has gone for four or hit the stumps runs on until it stops
    if (!pl.holder && !this.quick) { this.acc += s; const n = Math.floor(this.acc / STEP); this.acc -= n * STEP; for (let i = 0; i < n; i++) { const x0 = this.ball.x, y0 = this.ball.y, vz = this.ball.vz; if (stepBall(this.ball, STEP, this.env)) this.onBounce(vz); this.beyond(x0, y0); } }
    pl.a.step(s, false); pl.b.step(s, false); pl.settle(this.phaseT, s);
    if (this.leaving && this.phaseT > 1.6) { const [x, y] = this.spotOnGround(74, 27); this.leaving.go(x, y, 1.6); this.leaving.watch(x, y, 1); }
    // (once, and not before the hugs are over)
    if (this.phaseT > (pl.caught || pl.runOut ? 4.3 : 1.1) && this.deadFor > 1.2 && pl.holder && !this.toss && this.carrier === pl.holder && pl.holder !== this.bowler && !this.quick && (this.bowler.act !== 'despair' || this.bowler.t > 1.65)) {
      const h = pl.holder, d = h.distance(this.bowler.x, this.bowler.y);
      if (d < 45 && !h.busy) { h.do('flick', 0.2); h.t = -0.3; h.watch(this.bowler.x, this.bowler.y, 1); h.solve(this.now); h.hand(_a); this.toss = { by: h, from: [..._a], to: this.bowler, t0: this.now + 0.46, time: clamp(0.5 + d / 17, 0.6, 2.2) }; this.receive(this.bowler, h, this.toss.time + 0.46); }
    }
  }

  /** Turns to a man with the ball and has his hands ready when it comes. */
  private receive(p: Person, from: Person, seconds: number): void {
    if (p.busy) return;
    const d = p.distance(from.x, from.y) || 1;
    p.stop(); p.strafe = false; p.watch(from.x, from.y, 1.4); p.do('catch', 0.35); p.t = -seconds; p.aim(p.gx + ((from.x - p.x) / d) * 0.36, p.gy + ((from.y - p.y) / d) * 0.36, 1.25);
  }

  private movePeople(s: number): void {
    if (this.phase === 'dead' && this.phaseT > this.meeting) {
      this.meeting = Infinity;
      if (this.atCrease && this.facing) { this.atCrease = false; this.facing.adopt(this.body.rig, 0.45); }
      this.company.between(this.striker, this.nonStriker);
    }
    if (this.phase === 'setup' || this.phase === 'dead' || this.phase === 'over') this.company.step(s);
    const b = this.ball, pl = this.play, moving = this.live && !pl?.holder, bowling = this.phase === 'runup' || (this.live && this.runT < (this.action as BowlingAction).run.tEnd && !(this.bowler.v > 0 && this.bowler.hold <= 0 && pl));
    // (and once he has broken off his follow-through it is over, whatever holds him up afterwards)
    this.bowling = bowling && (this.phase === 'runup' || this.runT > 0) && (this.wasBowling || !pl) && !(pl && this.bowler.hold <= 0 && this.runT > (this.action as BowlingAction).run.tRelease + 0.42);
    this.bowler.led = this.bowling;
    if (this.bowling) { this.bowler.blend(s); const a = this.action as BowlingAction; solveRig(bowlingPose(BP, a, this.runT), this.rigFor(this.bowler)); if (s > 0) this.going = this.wasBowling ? Math.hypot(this.rigB.x - this.bowler.x, this.rigB.y - this.bowler.y) / s : 0; this.bowler.x = this.rigB.x; this.bowler.y = this.rigB.y; this.bowler.hd = this.bowler.dir = this.rigB.yaw; this.bowler.hold = Math.max(0, this.bowler.hold - s); this.wasBowling = true; }
    else if (this.wasBowling) { this.wasBowling = false; const p = this.bowler, gx = p.gx, gy = p.gy, had = pl && p.pace; this.rigB.time = this.now - s; p.adopt(this.rigB, 0.3); p.act = 'move'; p.t = 0; p.v = Math.min(4.5, this.going); if (had) { p.gx = gx; p.gy = gy; } else p.stop(); }
    // the man it is tossed to follows it through the air
    const to = this.toss && this.now >= this.toss.t0 && this.now < this.toss.t0 + this.toss.time ? this.toss.to : null;
    if (to?.act === 'catch' && this.spotOf(_b)) to.watch(_b[0], _b[1], _b[2]);
    for (const m of this.men) { if (moving && !m.busy && m.act !== 'take' && m.act !== 'catch') m.watch(b.x, b.y, clamp(b.z, 0.3, 40)); if (m !== this.bowler || !this.bowling) m.step(s); }
    for (const p of this.bats) { if (this.atBat(p)) continue; if (this.live && !pl?.running) p.watch(b.x, b.y, 1); p.step(s); }
    for (const u of this.umpires) { if (this.live && u.act !== 'signal') u.watch(b.x, b.y, Math.min(20, b.z)); u.step(s); }
    if (this.phase === 'flight' && this.clock > 0.02 && this.nonStriker.act === 'watch' && !this.nonStriker.strafe) { this.nonStriker.do('move', 0.3); this.nonStriker.go(CREASE[1] - 1.0, this.lane(), 2.4); }
  }
  /** the bowler is under the control of his action */ bowling = false;
  private wasBowling = false; /** speed his action carries him at, m/s */ private going = 0;
  private rigFor(p: Person): Rig { this.rigB.scale = p.scale === 0 ? 1 : (this.action as BowlingAction).scale; return this.rigB; }

  // ---- for the view --------------------------------------------------------------------------------------------------

  /** Solves every pose for drawing. */
  pose(): void {
    const t = this.now;
    for (const m of this.men) { if (m === this.bowler && this.bowling) m.show(this.rigB, t, false); else m.solve(t); }
    for (const p of this.everyoneBatting()) { if (this.atBat(p)) { p.show(this.body.rig, t, true); p.x = this.body.rig.x; p.y = this.body.rig.y; p.hd = this.body.rig.yaw; } else p.solve(t); }
    for (const u of this.umpires) u.solve(t);
    this.handOver();
  }
  everyoneBatting(): Person[] { const i = innings(this.match), out = [this.bats[i.striker], this.bats[i.nonStriker]]; if (this.leaving && !out.includes(this.leaving)) out.push(this.leaving); return out.filter(Boolean); }
  /** Still in his stance or stroke, moved by the stroke model. */
  atBat(p: Person): boolean { return this.atCrease && p === this.facing; }
  /** The bat a batter is holding. */
  batOf(p: Person, out: Pose): Pose { if (this.atBat(p)) return copyPose(out, this.batPose(this.now, _pose)); return batFromHand(p.rig, 1, out, p.act === 'lean' || p.act === 'idle' ? 0.35 : 0); }
  /** What the ball was with in the last picture, where it was and how it was moving; and how far it still is from the hand it has just come to. */
  private readonly seen = { with: null as unknown, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, now: -1, end: 0 as 0 | 1 };
  private readonly gap: Vec3 = [0, 0, 0]; private gapAt = -1; private gapFor = 0.06;
  /** A hand closes on the ball where the ball is: what is left between the two goes in a few hundredths of a second, never from one picture to the next. */
  private handOver(): void {
    const k = this.seen, now = this.now, dt = now - k.now, on = this.spotOf(_b), who = !on ? null : this.toss ? (now < this.toss.t0 ? this.toss.by : this.toss) : (this.carrier ?? this.play?.holder ?? this.ball), fresh = dt > 0.07 || dt < 0 || k.end !== this.end || this.phase === 'setup';
    if (who !== k.with && who && k.with && !fresh && !(this.phase === 'flight' && who === this.ball)) {
      const dx = k.x + k.vx * dt - _b[0], dy = k.y + k.vy * dt - _b[1], dz = k.z + k.vz * dt - _b[2], d = Math.hypot(dx, dy, dz);
      this.gapAt = d < 1.8 ? now : -1; this.gapFor = clamp(d / 14, 0.04, 0.12); this.gap[0] = dx; this.gap[1] = dy; this.gap[2] = dz;
    } else if (fresh) this.gapAt = -1;
    k.with = who; if (!on) return;
    this.close(_b);
    if (!fresh && dt > 0) { k.vx = (_b[0] - k.x) / dt; k.vy = (_b[1] - k.y) / dt; k.vz = (_b[2] - k.z) / dt; } else if (fresh) k.vx = k.vy = k.vz = 0;
    k.x = _b[0]; k.y = _b[1]; k.z = _b[2]; k.now = now; k.end = this.end;
  }
  private close(out: Vec3): void {
    if (this.gapAt < 0) return;
    const u = (this.now - this.gapAt) / this.gapFor;
    if (u >= 1) { this.gapAt = -1; return; }
    const q = 1 - smooth(0, 1, u); for (let c = 0; c < 3; c++) out[c] += this.gap[c] * q;
    out[2] = Math.max(out[2], BALL.radius);
  }
  /** Where the ball is, whoever has it; false when it is out of sight. */
  ballAt(out: Vec3): boolean { const on = this.spotOf(out); if (on) this.close(out); return on; }
  private spotOf(out: Vec3): boolean {
    const s = this.ball;
    // it stays in the hand until the arm comes through
    if (this.toss && this.now < this.toss.t0) { this.toss.by.hand(this.toss.from); out[0] = this.toss.from[0]; out[1] = this.toss.from[1]; out[2] = this.toss.from[2]; return true; }
    if (this.toss) { const u = clamp01((this.now - this.toss.t0) / this.toss.time); this.toss.to.hand(_b); lob(this.toss.from, _b, u, this.toss.time, out); if (u >= 1) { this.carrier = this.toss.to; this.toss = null; } return true; }
    const h = this.carrier ?? this.play?.holder;
    if (h) { if (h === this.bowler && (this.bowling || this.phase === 'setup')) ballInHand(h.rig, this.profile.arm, out); else h.hand(out); out[2] = Math.max(out[2], BALL.radius); return true; }
    out[0] = s.x; out[1] = s.y; out[2] = s.z;
    return !this.wet;
  }
  /** How the ball lies in the bowler's hand; anywhere else it keeps the way it was turning. */
  seam(out: Quat): void { if (!this.play && !this.toss && this.carrier === this.bowler && (this.bowling || this.phase === 'setup')) seamInHand(this.bowler.rig, this.profile.arm, this.profile.style !== 'pace', out); }
  /** Score line as text: 47/2 (5.3). */
  scoreText(): string { const i = innings(this.match); return `${i.runs}/${i.wickets} (${oversText(i.balls)})`; }
  /** Gauss from the match's own dice, for the view's harmless variety. */
  jitter(): number { return gauss(this.rng); }
  readonly speedKmh = KMH;
}
const _a: Vec3 = [0, 0, 0], _b: Vec3 = [0, 0, 0], _pose: Pose = makePose();
