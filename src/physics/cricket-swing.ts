// Batting strokes: what each one is, how the player's input becomes one, and the path of the bat through it.
//
// A stroke is an arc. The sweet spot swings about a pivot near the batter's shoulders, in the plane of the bat's axis at
// contact (r) and its direction of travel there (t, which is also the normal of the face). The plan puts the sweet spot
// where the ball is expected to be, at the moment the batter means to hit it, with the face turned so that a ball met in
// the middle leaves in the chosen direction. The ball-flight physics then decides what really happens: a swing that comes
// early meets the ball further round the arc with the face turned up, a late one meets it before the face has come
// through, and a bad misjudgement finds the edge, the splice, or nothing.
import { DEG, clamp, clamp01, lerp, smooth } from '../core/math.ts';
import type { Quat, Vec3 } from '../core/math.ts';
import { BALL, BAT, offTheMiddle } from './cricket-ball.ts';
import type { Pose } from './cricket-ball.ts';
import { offSign } from './cricket-rules.ts';
import type { Hand } from './cricket-rules.ts';

export type StrokeKind =
  | 'leave' | 'duck' | 'defence' | 'backdefence' | 'drive' | 'ondrive' | 'coverdrive' | 'squaredrive' | 'latecut' | 'cut' | 'pull' | 'hook'
  | 'glance' | 'flick' | 'sweep' | 'reversesweep' | 'scoop' | 'loft' | 'slogsweep' | 'insideout'
  | 'punch' | 'steer' | 'uppercut' | 'pickup' | 'slog' | 'paddle' | 'frontpull' | 'jab' | 'swat' | 'switchhit' | 'reverseramp';

export interface Stroke {
  kind: StrokeKind;
  /** field angle to send the ball, degrees: 0 straight, positive to the off side, +-180 behind */ aim: number;
  power: number;
  /** 0 along the ground to 1 as high as the stroke goes */ loft: number;
  foot?: 'front' | 'back' | 'none';
}

type Plane = 'vertical' | 'cross' | 'under';
interface StrokeSpec {
  label: string;
  plane: Plane;
  foot: 'front' | 'back';
  /** contact point in front of the stumps, metres, to a full ball and to a short one */ full: number; short: number;
  aim: number;
  /** range of aims the stroke can be steered through */ aimMin: number; aimMax: number;
  /** bat speed at the sweet spot, m/s, at no power and at full */ v0: number; v1: number;
  /** swing radius */ r: number;
  /** elevation of the ball off the bat, degrees, along the ground and fully lofted */ e0: number; e1: number;
  /** start and end of the arc relative to contact, rad */ back: number; through: number;
  /** multiplier on restitution: soft hands */ soft: number;
  /** lowest and highest contact */ zMin: number; zMax: number;
  /** body: 0 upright to 1 down on one knee */ crouch: number;
  /** cross bat: how far the blade slopes down from level, degrees; unset, it depends on the height of the ball. Straight bat: how far the toe hangs out to the off */ slope: number;
  /** a back-foot stroke that can be played with the weight going forward as well: how much sooner the ball is then met, metres; 0 if it cannot */ fore: number;
}

const S = (label: string, plane: Plane, foot: 'front' | 'back', full: number, short: number, aim: number, aimMin: number, aimMax: number, v0: number, v1: number, o: Partial<StrokeSpec> = {}): StrokeSpec => ({
  label, plane, foot, full, short, aim, aimMin, aimMax, v0, v1, r: plane === 'vertical' ? 1 : 0.92, e0: -4, e1: 40, back: plane === 'vertical' ? -2.5 : -2.05, through: 2.1, soft: 1,
  zMin: 0.19, zMax: plane === 'vertical' ? 1.35 : 1.9, crouch: 0.12, slope: NaN, fore: 0, ...o,
});

export const STROKES: Record<Exclude<StrokeKind, 'leave' | 'duck'>, StrokeSpec> = {
  defence: S('Forward defence', 'vertical', 'front', 1.9, 1.5, 0, -35, 40, 1.4, 3.2, { r: 0.86, back: -0.8, through: 0.07, soft: 0.42, e0: -14, e1: -6, crouch: 0.3, slope: 5 }),
  backdefence: S('Back-foot defence', 'vertical', 'back', 1.05, 0.82, 5, -40, 45, 1.2, 2.8, { r: 0.84, back: -0.7, through: 0.07, soft: 0.42, e0: -14, e1: -6, crouch: 0.02, slope: 12 }),
  drive: S('Straight drive', 'vertical', 'front', 1.86, 1.3, 0, -14, 26, 4.5, 26, { crouch: 0.26, slope: 8 }),
  ondrive: S('On drive', 'vertical', 'front', 1.86, 1.28, -24, -50, -8, 4.2, 24, { crouch: 0.26, slope: 11 }),
  coverdrive: S('Cover drive', 'vertical', 'front', 1.86, 1.3, 48, 18, 72, 4.5, 26, { crouch: 0.3, slope: 7 }),
  squaredrive: S('Square drive', 'vertical', 'front', 1.45, 1.0, 80, 60, 105, 4.5, 23, { crouch: 0.3 }),
  latecut: S('Late cut', 'cross', 'back', 0.5, 0.42, 142, 112, 168, 3, 8, { back: -1.4, through: 0.9, soft: 0.85, r: 0.86, slope: 34, fore: 0.4 }),
  cut: S('Square cut', 'cross', 'back', 0.72, 0.62, 88, 48, 118, 5, 25, { back: -2.1, through: 1.9, fore: 0.46 }),
  pull: S('Pull', 'cross', 'back', 1.74, 1.64, -84, -122, -38, 6, 26, { back: -2.0, through: 2.5 }),
  hook: S('Hook', 'cross', 'back', 1.66, 1.58, -122, -158, -92, 7, 24, { back: -1.9, through: 2.5, e0: 2 }),
  glance: S('Leg glance', 'vertical', 'front', 1.35, 0.95, -142, -170, -112, 2.5, 7, { r: 0.86, back: -1.0, through: 0.8, soft: 0.85, crouch: 0.16, slope: 24 }),
  flick: S('Flick off the pads', 'vertical', 'front', 1.5, 1.05, -66, -115, -34, 4, 21, { r: 0.92, back: -1.9, through: 2.0, crouch: 0.2 }),
  sweep: S('Sweep', 'cross', 'front', 1.85, 1.6, -98, -140, -58, 6, 18, { back: -1.8, through: 2.1, zMin: 0.16, zMax: 1.1, crouch: 0.92, slope: 26 }),
  reversesweep: S('Reverse sweep', 'cross', 'front', 1.8, 1.55, 106, 72, 150, 6, 17, { back: -1.6, through: 1.9, zMin: 0.16, zMax: 1.1, crouch: 0.92, slope: 26 }),
  scoop: S('Scoop', 'under', 'front', 1.62, 1.4, -172, -215, -130, 4, 8, { r: 0.8, back: -0.8, through: 1.1, soft: 0.95, e0: 40, e1: 54, zMin: 0.2, zMax: 1.3, crouch: 0.7 }),
  loft: S('Lofted drive', 'vertical', 'front', 1.75, 1.2, 0, -45, 45, 15.2, 30, { e0: 24, e1: 40, through: 2.6, crouch: 0.18, slope: 12 }),
  slogsweep: S('Slog sweep', 'cross', 'front', 1.9, 1.6, -62, -92, -36, 14.7, 27, { e0: 22, e1: 40, back: -2.0, through: 2.6, zMin: 0.2, zMax: 1.2, crouch: 0.86, slope: 26 }),
  insideout: S('Inside-out drive', 'vertical', 'front', 1.72, 1.2, 52, 28, 76, 14.7, 28, { e0: 20, e1: 38, through: 2.5, crouch: 0.22, slope: 10 }),
  punch: S('Back-foot punch', 'vertical', 'back', 1.1, 0.95, 22, -16, 64, 4.5, 22, { r: 0.94, back: -1.9, through: 1.7, crouch: 0.04, slope: 10 }),
  steer: S('Steer to third', 'vertical', 'front', 1.15, 0.86, 138, 114, 164, 2, 6, { r: 0.86, back: -0.9, through: 0.5, soft: 0.8, crouch: 0.16 }),
  uppercut: S('Upper cut', 'cross', 'back', 0.72, 0.6, 130, 104, 168, 6, 14, { back: -1.7, through: 1.7, e0: 16, e1: 36, zMin: 0.8, zMax: 2.1, crouch: 0, fore: 0.44 }),
  pickup: S('Pick-up over mid-wicket', 'vertical', 'front', 1.5, 1.1, -64, -112, -30, 14.2, 27, { r: 0.95, e0: 22, e1: 38, back: -2.1, through: 2.6, crouch: 0.16 }),
  slog: S('Slog over mid-wicket', 'cross', 'front', 1.62, 1.2, -50, -82, -22, 15, 29, { e0: 22, e1: 40, back: -2.2, through: 2.7, zMin: 0.2, zMax: 1.4, crouch: 0.24, slope: 60 }),
  paddle: S('Paddle sweep', 'cross', 'front', 1.5, 1.35, -152, -164, -134, 1.5, 3, { r: 0.86, back: -1.0, through: 1.0, soft: 0.85, zMin: 0.16, zMax: 1.0, crouch: 0.88, slope: 30 }),
  // off the front foot, on the rise, to a ball that is hardly short: the head stays forward and the arms go through in front of it
  frontpull: S('Front-foot pull', 'cross', 'front', 1.94, 1.86, -78, -112, -38, 7, 27, { back: -2.0, through: 2.5 }),
  // elbows in, all wrists and forearms, and no more follow-through than it needs
  jab: S('Short-arm jab', 'cross', 'back', 1.62, 1.52, -62, -95, -32, 6, 21, { r: 0.76, back: -1.45, through: 1.5, fore: 0.24 }),
  // a tennis player's forehand back over the bowler's head, off a ball too short to drive
  swat: S('Flat-bat down the ground', 'cross', 'back', 1.62, 1.54, -10, -34, 24, 12, 28, { back: -2.0, through: 2.4, e0: 6, e1: 30, zMin: 0.45, slope: 24, fore: 0.26 }),
  // hands and feet changed over, and a slog sweep played as if he batted the other way round
  switchhit: S('Switch hit', 'cross', 'front', 1.8, 1.6, 98, 62, 138, 13, 27, { back: -2.0, through: 2.4, e0: 16, e1: 38, zMin: 0.18, zMax: 1.3, crouch: 0.36, slope: 34 }),
  // the scoop with the bat turned over: fine of slip instead of over the keeper's other shoulder
  reverseramp: S('Reverse ramp', 'under', 'front', 1.6, 1.38, 166, 140, 200, 4, 8, { r: 0.8, back: -0.8, through: 1.1, soft: 0.95, e0: 34, e1: 50, zMin: 0.2, zMax: 1.3, crouch: 0.66 }),
};
/** Played with the hands changed over: the blade points at the bowler, not to the off side. */
export const isReverse = (k: StrokeKind): boolean => k === 'reversesweep' || k === 'switchhit' || k === 'reverseramp';

export const strokeLabel = (k: StrokeKind): string => (k === 'leave' ? 'Leave' : k === 'duck' ? 'Duck' : STROKES[k].label);
export const isCross = (k: StrokeKind): boolean => k !== 'leave' && k !== 'duck' && STROKES[k].plane === 'cross';
/** A stroke that belongs on the back foot, and can be played off the front one if he wants it that way: the cuts, the jab, the flat bat. */
export const comesForward = (k: StrokeKind): boolean => k !== 'leave' && k !== 'duck' && STROKES[k].fore > 0;
/** Whether his weight is on the front foot when he hits it. */
export const offFront = (s: Stroke): boolean => s.kind !== 'leave' && s.kind !== 'duck' && (STROKES[s.kind].foot === 'front' ? s.foot !== 'back' : s.foot === 'front' && STROKES[s.kind].fore > 0);

// ---------------------------------------------------------------------------------------------------------------------
// From input to stroke

export interface ShotIntent {
  /** field angle in degrees the player is pointing at */ aim: number;
  mode: 'ground' | 'loft' | 'defend';
  foot: 'front' | 'back' | 'auto';
  power: number;
}
export interface BallRead {
  /** where it pitches, metres from the stumps; below 0.5 or NaN is a full toss */ bounceX: number;
  /** line as it reaches the batter, metres, positive to the off side */ line: number;
  /** height as it reaches the batter */ height: number;
  spin: boolean;
}

/**
 * Chooses the stroke for where the player points, the length and the line: the textbook one, or, where `own` says that this
 * batter likes it, the one he is known for.
 */
export function chooseStroke(i: ShotIntent, b: BallRead, own?: Partial<Record<StrokeKind, number>>, bold = false): Stroke {
  // a spinner's ball is short, and played off the back foot, from much nearer the bat
  const full = !(b.bounceX > (b.spin ? 4.9 : 6.4)), short = b.bounceX > (b.spin ? 5.5 : 8), high = b.height > 1.25;
  let foot: 'front' | 'back' = i.foot === 'auto' ? (short || (!full && b.height > 0.95) ? 'back' : 'front') : i.foot;
  const a = Math.abs(i.aim), off = i.aim >= 0, loft = i.mode === 'loft' ? clamp(0.55 + 0.45 * i.power, 0, 1) : 0;
  let kind: StrokeKind;
  if (i.mode === 'defend') kind = foot === 'front' ? 'defence' : 'backdefence';
  else if (a > 150 && i.mode === 'loft' && !(off && high)) { kind = 'scoop'; foot = 'front'; }
  else if (off) {
    if (a <= 20) kind = loft ? 'loft' : foot === 'back' ? 'punch' : 'drive';
    else if (a <= 66) kind = loft ? 'insideout' : foot === 'back' ? (a > 42 && b.line > 0.18 && b.height > 0.55 ? 'cut' : 'punch') : 'coverdrive';
    else if (a <= 112) {
      kind = foot === 'back' || b.height > 0.6 ? 'cut' : b.spin && b.line < 0.25 ? 'reversesweep' : 'squaredrive';
    } else if (loft && b.height > 0.85) kind = 'uppercut';
    // behind square: run down off the face to a good length, cut late to a short one
    else kind = b.spin && foot === 'front' ? 'reversesweep' : !loft && !b.spin && !short ? 'steer' : 'latecut';
  } else if (a <= 20) kind = loft ? 'loft' : foot === 'back' ? 'punch' : 'drive';
  else if (a <= 42) kind = loft ? (b.spin && full ? 'slogsweep' : a > 30 ? 'slog' : 'loft') : 'ondrive';
  else if (a <= 112) {
    if (foot === 'back' || high) kind = b.height > 0.7 || short ? 'pull' : 'flick';
    else if (b.spin) kind = loft ? 'slogsweep' : a > 72 ? 'sweep' : 'flick';
    // off the pads it is lifted with the wrists; from outside off it has to be dragged across
    else kind = loft ? (b.line < 0.06 || (a > 82 && b.line < 0.35) ? 'pickup' : 'slog') : 'flick';
  } else kind = high ? 'hook' : b.spin && foot === 'front' ? (a > 140 ? 'paddle' : 'sweep') : 'glance';
  // Out to hit, he does not ask whether it is in the book: nothing he can reach is out of bounds, and down on one knee a
  // good length on or outside off goes over square leg, whoever bowled it.
  if (bold && !high && foot === 'front' && b.height < 0.95 && b.bounceX < 7.4) {
    if (!off && loft && a > 36 && a <= 128) kind = b.line > -0.1 ? 'slogsweep' : 'pickup';
    else if (!off && loft && a > 128) kind = 'scoop';
    else if (off && a > 112) kind = loft && a <= 140 ? 'switchhit' : loft ? 'reverseramp' : 'reversesweep';
    else if (off && loft && a > 66) kind = 'switchhit';
  }
  const fond = (k: StrokeKind): boolean => bold || (own?.[k] ?? 0) > 0.05, hip = b.height > 0.62 && b.height < 1.22;
  if (kind === 'pull' && !b.spin && hip) {
    // on the rise off the front foot: asked for, or his habit, to a ball that is not really short
    if (i.foot === 'front' || (i.foot === 'auto' && b.bounceX > 6 && b.bounceX < 8.8 && fond('frontpull'))) { kind = 'frontpull'; foot = 'front'; }
    else if (!loft && a < 96 && fond('jab')) kind = 'jab';
  } else if (loft && a <= 34 && foot === 'back' && b.height > 0.78) kind = 'swat';
  else if (loft && off && a > 62 && a <= 150 && foot === 'front' && b.height < 0.95 && fond('switchhit')) kind = 'switchhit';
  else if (kind === 'scoop' && off && fond('reverseramp')) kind = 'reverseramp';
  const spec = STROKES[kind as Exclude<StrokeKind, 'leave' | 'duck'>];
  const aim = clamp(kind === 'scoop' && i.aim > 0 ? i.aim - 360 : i.aim, spec.aimMin, spec.aimMax);
  return { kind, aim, power: clamp01(i.power), loft, foot: spec.foot === 'front' ? foot : i.foot === 'front' && spec.fore ? 'front' : 'back' };
}

// ---------------------------------------------------------------------------------------------------------------------
// Timing

export type TimingGrade = 'perfect' | 'good' | 'early' | 'late' | 'beaten';
/** Half-widths in seconds of the perfect, good and playable windows, widened by the assistance level (0..1). */
export function timingWindows(assist: number, slack = 1): [number, number, number] {
  return [lerp(0.012, 0.026, assist) * slack, lerp(0.03, 0.055, assist) * slack, lerp(0.065, 0.12, assist) * slack];
}
/** `error` is the swing's intended contact minus the ball's arrival: negative is early. */
export function gradeTiming(error: number, assist: number, slack = 1): TimingGrade {
  const [p, g, w] = timingWindows(assist, slack), e = Math.abs(error);
  return e <= p ? 'perfect' : e <= g ? 'good' : e > w ? 'beaten' : error < 0 ? 'early' : 'late';
}

// ---------------------------------------------------------------------------------------------------------------------
// The plan

/** The ball's expected flight, as the batter reads it. */
export interface BallPath {
  bounceX: number; bounceT: number;
  at(t: number, out: Vec3): Vec3;
  velocityAt(t: number, out: Vec3): Vec3;
  /** time the ball passes a distance in front of the stumps, NaN if it never does */ timeAtX(x: number): number;
}

/**
 * How a batter brings the bat to the ball and takes it on: the same stroke through the same ball, swung his own way. Around
 * contact, |alpha| < 0.35 rad, nothing of this shows, so that it is never the ball that has to pay for a flourish.
 */
export interface Form {
  /** length of the lever, 1 the usual: long arms and stiff wrists above it, a short whip of the wrists below */ arms: number;
  /** how far the wrists stay cocked on the way down, 0..1: how far the hands are ahead of the blade */ lag: number;
  /** and how far they roll over after the ball */ roll: number;
  /** where the blade comes down from: 0 straight over the stumps, + from the slips, rad about the batter */ loop: number;
  /** meets the ball this much nearer to him than others do, m; negative further in front */ late: number;
  /** length of the downswing against the usual */ tempo: number;
  /** how flat the hands come down: 0 steep, over the shoulder; 1 level, past the hip */ flat: number;
}
export const PLAIN: Form = { arms: 1, lag: 0.78, roll: 0.55, loop: 0, late: 0, tempo: 1, flat: 0.5 };

export interface SwingOptions {
  /** 0 the bat goes exactly where and when it was sent, 1 it is drawn to the ball */ assist?: number;
  /** misjudgement of the line, metres in the pitch frame */ lateralError?: number;
  /** misjudgement of the height, metres */ heightError?: number;
  /** how much wider the timing windows are */ slack?: number;
  /** which edge a badly timed stroke finds, -1..1 */ edgeBias?: number;
  /** forward movement from advancing down the pitch, metres */ advance?: number;
  /** the batter's own way of swinging */ form?: Form;
}

export interface Swing {
  stroke: Stroke;
  kind: StrokeKind;
  spec: StrokeSpec;
  hand: Hand;
  aim: number; loft: number; power: number;
  /** seconds: intended contact minus arrival */ early: number;
  grade: TimingGrade;
  reachable: boolean;
  /** when the ball arrives, and when the bat comes through */ tArr: number; tContact: number;
  /** intended contact point, and the ball's velocity as it gets there */ C: Vec3; vin: Vec3;
  pivot: Vec3; r: number;
  /** unit vectors at contact: grip to toe, and direction of travel */ rv: Vec3; tv: Vec3;
  w: number; alphaB: number; Td: number; k: number; alphaF: number; tau: number; t0: number;
  soft: number; /** how much of the blade's turning the hands have at contact */ share: number;
  frontFoot: boolean;
  form: Form;
}

function norm(v: Vec3): Vec3 { const l = Math.hypot(v[0], v[1], v[2]) || 1; v[0] /= l; v[1] /= l; v[2] /= l; return v; }
const dot = (a: ArrayLike<number>, b: ArrayLike<number>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const _o: Vec3 = [0, 0, 0];
/** Overspin a ball usually has once it has pitched, as a share of a full roll: a quick one skids on, a slow one bites. */
const overspin = (pace: number): number => clamp(1.05 - 0.027 * pace, 0.15, 0.7);
/** Face normal that sends a ball of velocity v in the unit direction d. */
function faceFor(v: ArrayLike<number>, d: ArrayLike<number>, speed: number, soft: number, roll: number, out: Vec3): Vec3 {
  const s = Math.hypot(v[0], v[1], v[2]) || 1, ux = -v[0] / s, uy = -v[1] / s, uz = -v[2] / s;
  // start from the mirror half way between where it came from and where it is going
  out[0] = ux + d[0]; out[1] = uy + d[1]; out[2] = uz + d[2];
  if (Math.hypot(out[0], out[1], out[2]) < 0.05) { out[0] = ux; out[1] = uy; out[2] = uz + 0.6; }
  norm(out);
  for (let i = 0; i < 24; i++) {
    offTheMiddle(v, out, speed, soft, _o, roll);
    // off a dead bat the ball leaves slowly, and a degree on the face swings it several: turn the face by less, or it never settles
    const k = 0.45 * Math.min(1, (2 * Math.hypot(_o[0], _o[1], _o[2])) / s);
    norm(_o);
    out[0] += (d[0] - _o[0]) * k; out[1] += (d[1] - _o[1]) * k; out[2] += (d[2] - _o[2]) * k;
    norm(out);
    // the face must look at the ball: no batter hits it with the back of the bat on purpose
    const c = out[0] * ux + out[1] * uy + out[2] * uz, min = 0.22;
    if (c < min) { out[0] += ux * (min - c + 0.02); out[1] += uy * (min - c + 0.02); out[2] += uz * (min - c + 0.02); norm(out); }
  }
  return out;
}

const _v: Vec3 = [0, 0, 0], _d: Vec3 = [0, 0, 0];

/**
 * Plans a stroke. `tContact` is when the batter means to hit the ball, on the clock of `path`.
 * Returns null for a leave: the bat stays out of the way.
 */
export function planSwing(stroke: Stroke, hand: Hand, tContact: number, path: BallPath, o: SwingOptions = {}): Swing | null {
  if (stroke.kind === 'leave' || stroke.kind === 'duck') return null;
  const spec = STROKES[stroke.kind], os = offSign(hand), adv = o.advance ?? 0, form = o.form ?? PLAIN;
  const full = !(path.bounceX > 6.2), front = offFront(stroke);
  const xh = (stroke.foot === 'back' && spec.foot === 'front' ? spec.short : full ? spec.full : lerp(spec.full, spec.short, smooth(6.2, 9, path.bounceX))) + (front && spec.foot === 'back' ? spec.fore : 0) + adv - form.late;
  let tArr = path.timeAtX(xh);
  if (!Number.isFinite(tArr)) tArr = tContact;
  const assist = clamp01(o.assist ?? 0.6), early = tContact - tArr, grade = gradeTiming(early, assist, o.slack);
  // Assistance brings the bat through when the ball is there and leaves only a share of the mistiming in the swing
  // itself; the rest is felt as direction, height and a poorer part of the bat. An early swing meets it further in front.
  const left = early * (1 - assist), xc = clamp(xh - clamp(early * 6, -0.4, 0.32) * assist, 0.3 + adv, xh + 0.45);
  const tHere = path.timeAtX(xc), tMeet = Number.isFinite(tHere) ? tHere : tArr,
    // called when the ball is all but past him, no help gets the bat there: it comes down behind the ball, as fast as arms can bring it
    tHit = early > 0 && grade === 'beaten' ? Math.max(tMeet + left, tContact - 0.06) : tMeet + left;
  const C = path.at(tMeet + clamp(left, -0.03, 0.03) * assist, [0, 0, 0]);
  C[0] = clamp(C[0], 0.25 + adv, xh + 0.36);
  // a batter reaches a metre outside off, not far down leg
  const yRel = C[1] * os, reachY = clamp(yRel, -0.6, 1.08);
  C[1] = reachY * os + (o.lateralError ?? 0);
  C[2] = clamp(C[2] + (o.heightError ?? 0), spec.zMin, spec.zMax);

  // mistimed: early drags it round to leg and up in the air, late leaves the face open and the ball squirts to the off
  const late = Math.max(0, early), hurried = Math.max(0, -early);
  let aim = stroke.aim;
  // a short ball at the body is helped round the corner: to drag it in front of square he would have to run round to the far side of it
  if (stroke.kind === 'pull' || stroke.kind === 'hook' || stroke.kind === 'frontpull' || stroke.kind === 'jab') { const fine = lerp(-44, -128, smooth(-0.2, 0.62, -yRel)); if (aim > fine) aim = lerp(aim, fine, 0.8); }
  if (spec.plane !== 'under') aim += clamp(early * 420, -38, 38) * (spec.soft < 0.6 ? 0.5 : 1);
  const loft = clamp(stroke.loft, 0, 1.4);
  const elev = lerp(spec.e0, spec.e1, loft) + clamp(hurried * 260, 0, 16) - clamp(late * 120, 0, 6);
  const power = clamp01(stroke.power), speed = lerp(spec.v0, spec.v1, power);
  const ce = Math.cos(elev * DEG);
  _d[0] = Math.cos(aim * DEG) * ce; _d[1] = os * Math.sin(aim * DEG) * ce; _d[2] = Math.sin(elev * DEG);
  path.velocityAt(tMeet, _v);
  const tv = faceFor(_v, _d, speed, spec.soft, path.bounceT < tMeet ? overspin(Math.hypot(_v[0], _v[1])) : 0, [0, 0, 0]);

  // Defending, the hands stay in front of the blade, so that whatever it hits goes down: a good way for a spinner, less for pace,
  // hardly at all when he is up on his toes on the back foot.
  if (spec.soft < 0.6) {
    const s = Math.hypot(_v[0], _v[1], _v[2]), lean = (front ? lerp(24, 12, smooth(13, 32, s)) : 7) * DEG, h = Math.hypot(tv[0], tv[1]) || 1;
    if (Math.atan2(-tv[2], h) < lean) { const c = Math.cos(lean) / h; tv[0] *= c; tv[1] *= c; tv[2] = -Math.sin(lean); }
  }

  // the bat's axis at contact
  let rv: Vec3, choke = 0;
  const r = spec.r * (spec.soft < 0.6 ? 1 : form.arms);
  if (spec.plane === 'vertical') {
    // hands a little ahead of the blade, less so when lifting it; a high ball is met further up the blade, then flattens
    // the bat, since the pivot stays near the shoulders
    let beta = lerp(12, 2, loft) * DEG;
    const top = stroke.kind === 'defence' ? 1.1 : spec.soft < 0.7 ? 1.46 : spec.foot === 'back' ? 1.55 : 1.62;
    choke = clamp(C[2] + spec.r * Math.cos(beta) - top, 0, stroke.kind === 'defence' ? 0.17 : spec.soft < 0.7 ? 0.24 : spec.foot === 'back' ? 0.045 : 0.12);
    const cosMax = (top - C[2]) / (spec.r - choke);
    if (Math.cos(beta) > cosMax) beta = Math.acos(clamp(cosMax, 0.15, 1));
    const l = Math.hypot(tv[0], tv[1]) || 1;
    // seen from in front the bat does not hang plumb: his hands are nearer to him than the ball is, the toe out to the off
    const aside = (Number.isFinite(spec.slope) ? spec.slope : 0) * DEG, sa = Math.sin(aside), ca = Math.cos(aside), out = -tv[0] * os > 0 ? 1 : -1;
    rv = [(-tv[0] / l) * Math.sin(beta) * ca + (tv[1] / l) * out * sa, (-tv[1] / l) * Math.sin(beta) * ca - (tv[0] / l) * out * sa, -Math.cos(beta) * ca];
  } else if (spec.plane === 'cross') {
    // across the line: the blade reaches away from the body, which stands to the leg side of the ball
    // (level at the chest; to a ball at his face the hands stay under it and the toe goes up)
    const tilt = (Number.isFinite(spec.slope) ? spec.slope : clamp(38 - 22 * C[2], 6, 34) - 30 * smooth(1.42, 1.85, C[2])) * DEG;
    let hx = tv[1], hy = -tv[0];
    const reverse = isReverse(stroke.kind);
    // toward the off side for cuts and pulls; the reversed grip of a reverse sweep points it at the bowler
    if (reverse ? hx < 0 : hy * os < 0) { hx = -hx; hy = -hy; }
    const l = Math.hypot(hx, hy) || 1;
    rv = [(hx / l) * Math.cos(tilt), (hy / l) * Math.cos(tilt), -Math.sin(tilt)];
  } else rv = [Math.cos(28 * DEG), 0, -Math.sin(28 * DEG)];
  const d = dot(rv, tv);
  rv[0] -= tv[0] * d; rv[1] -= tv[1] * d; rv[2] -= tv[2] * d;
  norm(rv);
  // C is where the centre of the ball will be, so the face has to be a ball's radius behind it: on a glance that is the
  // difference between the middle of the bat and the edge
  const g = BAT.face + BALL.radius;
  // out of the good window the ball finds the toe, the splice or an edge; past the playable one it beats the bat
  const [, good, playable] = timingWindows(assist, o.slack), miss = Math.max(0, (Math.abs(early) - good) / (playable - good)) * assist;
  const across = miss > 0 ? clamp((o.edgeBias ?? 0.6) * (0.03 + 0.045 * miss) * Math.min(1, miss * 3), -0.2, 0.2) + (miss > 1 ? 0.13 * Math.sign(o.edgeBias ?? 1) : 0) : 0;
  const along = (miss > 0 ? (early < 0 ? 0.13 : -0.2) * Math.min(1, miss) : 0) - choke;
  const ax = rv[1] * tv[2] - rv[2] * tv[1], ay = rv[2] * tv[0] - rv[0] * tv[2], az = rv[0] * tv[1] - rv[1] * tv[0];
  const pivot: Vec3 = [
    C[0] - tv[0] * g - rv[0] * (r + along) - ax * across,
    C[1] - tv[1] * g - rv[1] * (r + along) - ay * across,
    C[2] - tv[2] * g - rv[2] * (r + along) - az * across,
  ];
  // a push needs little backlift, a big hit all of it
  const share = handShare(spec, form), w = speed / (share * (r - BAT.sweet) + BAT.sweet), alphaB = spec.back * (spec.soft < 0.6 ? 1 : lerp(0.42, 1, Math.pow(power, 0.7))), Td = clamp((1.35 * -alphaB) / w, 0.16, 0.34) * form.tempo;
  return {
    stroke, kind: stroke.kind, spec, hand, aim, loft, power, early, grade, reachable: Math.abs(yRel - reachY) < 0.02,
    tArr, tContact: tHit, C, vin: [_v[0], _v[1], _v[2]], pivot, r, rv, tv, w, alphaB, Td, k: Math.max(1, (w * Td) / -alphaB), alphaF: spec.through, tau: Math.max(0.04, spec.through / w), t0: tHit - Td,
    soft: spec.soft, share, frontFoot: front, form,
  };
}

/** Swing angle at time t: 0 at contact, negative on the way down. The bat accelerates smoothly into the ball. */
export function swingAngle(sw: Swing, t: number): number {
  if (t <= sw.t0) return sw.alphaB;
  if (t <= sw.tContact) return sw.alphaB * (1 - Math.pow((t - sw.t0) / sw.Td, sw.k));
  return sw.alphaF * (1 - Math.exp(-(t - sw.tContact) / sw.tau));
}

const _sy: Vec3 = [0, 0, 0], _sz: Vec3 = [0, 0, 0];
/**
 * How much of the blade's turning the hands have as it meets the ball. Arms and bat are two rods with a hinge in the wrists:
 * the hands lead on the way down and are fastest a moment before the ball, then they all but wait while the blade comes past
 * them. Only a dead bat goes through in one piece with the arms.
 */
function handShare(spec: StrokeSpec, f: Form): number { return lerp(1, lerp(0.6, 0.34, f.lag), smooth(0.5, 0.85, spec.soft)); }
/** How far the hands have gone round when the bat is at `alpha`: low past the back hip and not over the shoulder on the way down, and rolling over in the follow-through. */
function handAngle(alpha: number, f: Form, h: number): number {
  const a = Math.abs(alpha), k = a < 0.35 ? 0 : a < 0.85 ? (a - 0.35) * (a - 0.35) : a - 0.6;
  if (h > 0.99) return alpha < 0 ? -(a - f.lag * k) : a - f.roll * k;
  return alpha < 0 ? -(h * a + 0.3 * smooth(0.25, 1.9, a)) : h * a + (1 - f.roll - h) * k;
}
/** Bat pose at a swing angle: +y along the bat away from the hands, +z (the face) along the direction of travel. */
export function swingPoseAt(sw: Swing, alpha: number, pose: Pose): Pose {
  const c = Math.cos(alpha), s = Math.sin(alpha), beta = handAngle(alpha, sw.form, sw.share), ch = Math.cos(beta), sh = Math.sin(beta), g = sw.r - BAT.sweet;
  // the hands rise and the arc opens after contact: a high front elbow rather than a compass needle
  // and on the way down they travel flatter than the blade: the arms are already long as the hands pass the back hip
  const lift = alpha > 0 ? (sw.spec.crouch > 0.6 ? 0.34 : 0.16) * smooth(0.3, 2.2, alpha) : 0, flat = alpha < 0 ? ch + (1 - ch) * sw.form.flat * smooth(0.35, 1.1, -alpha) : ch;
  for (let i = 0; i < 3; i++) {
    _sy[i] = sw.rv[i] * c + sw.tv[i] * s; _sz[i] = -sw.rv[i] * s + sw.tv[i] * c;
    pose.p[i] = sw.pivot[i] + (sw.rv[i] * flat + sw.tv[i] * sh) * g;
  }
  pose.p[2] += lift;
  // An upright bat comes down nearly straight whatever the direction: only the last of the arc swings out to the off or in
  // to leg. Otherwise the blade of a square drive would have to pass through his back leg.
  // Steered to third man, the blade still comes from behind him and not out of his hip: it is laid open at the last.
  const a = Math.atan2(sw.tv[1], sw.tv[0]), late = sw.kind === 'steer' && alpha < -0.05 ? a * smooth(0.05, 0.36, -alpha) : 0;
  if ((alpha < -0.35 || late !== 0) && sw.spec.plane === 'vertical') {
    const os = offSign(sw.hand), off = a * os > 0, u = -clamp(a, -1.3, 1.3) * (late ? 0 : off ? 0.9 : 0.3) * smooth(0.35, 1.05, -alpha) - late - (late ? 0 : os * sw.form.loop * smooth(0.35, 1.3, -alpha)), cu = Math.cos(u), su = Math.sin(u), x = pose.p[0] - sw.pivot[0], y = pose.p[1] - sw.pivot[1];
    pose.p[0] = sw.pivot[0] + x * cu - y * su; pose.p[1] = sw.pivot[1] + x * su + y * cu;
    const yx = _sy[0], zx = _sz[0]; _sy[0] = yx * cu - _sy[1] * su; _sy[1] = yx * su + _sy[1] * cu; _sz[0] = zx * cu - _sz[1] * su; _sz[1] = zx * su + _sz[1] * cu;
  }
  basisToQuat(_sy, _sz, pose.q);
  return pose;
}
export function swingPose(sw: Swing, t: number, pose: Pose): Pose { return swingPoseAt(sw, swingAngle(sw, t), pose); }

/** Rotation whose local +y and +z are the given unit vectors. */
export function basisToQuat(y: ArrayLike<number>, z: ArrayLike<number>, q: Quat): Quat {
  const x0 = y[1] * z[2] - y[2] * z[1], x1 = y[2] * z[0] - y[0] * z[2], x2 = y[0] * z[1] - y[1] * z[0];
  const m00 = x0, m01 = y[0], m02 = z[0], m10 = x1, m11 = y[1], m12 = z[1], m20 = x2, m21 = y[2], m22 = z[2], tr = m00 + m11 + m22;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    q[3] = 0.25 / s; q[0] = (m21 - m12) * s; q[1] = (m02 - m20) * s; q[2] = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    q[3] = (m21 - m12) / s; q[0] = 0.25 * s; q[1] = (m01 + m10) / s; q[2] = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    q[3] = (m02 - m20) / s; q[0] = (m01 + m10) / s; q[1] = 0.25 * s; q[2] = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    q[3] = (m10 - m01) / s; q[0] = (m02 + m20) / s; q[1] = (m12 + m21) / s; q[2] = 0.25 * s;
  }
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  q[0] /= l; q[1] /= l; q[2] /= l; q[3] /= l;
  return q;
}

const _ya: Vec3 = [0, 0, 0], _za: Vec3 = [0, 0, 0];
/** Bat pose from a grip point, the axis from grip to toe and a rough direction for the face. */
export function batFromAxis(grip: ArrayLike<number>, axis: ArrayLike<number>, faceHint: ArrayLike<number>, pose: Pose): Pose {
  _ya[0] = axis[0]; _ya[1] = axis[1]; _ya[2] = axis[2];
  norm(_ya);
  const d = dot(faceHint, _ya);
  _za[0] = faceHint[0] - _ya[0] * d; _za[1] = faceHint[1] - _ya[1] * d; _za[2] = faceHint[2] - _ya[2] * d;
  if (Math.hypot(_za[0], _za[1], _za[2]) < 1e-4) { _za[0] = 1; _za[1] = 0; _za[2] = 0; }
  norm(_za);
  pose.p[0] = grip[0]; pose.p[1] = grip[1]; pose.p[2] = grip[2];
  basisToQuat(_ya, _za, pose.q);
  return pose;
}
