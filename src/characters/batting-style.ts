// How batters differ: the way each one stands, lifts the bat and moves first, and the ways a stroke can be finished.
//
// None of this touches the ball. The bat meets it where cricket-swing.ts planned it, with the face and the speed planned
// there; everything here happens before the bat comes down or after it has gone through. Places are given in the frame of
// the trunk (metres from the middle of the shoulders: ahead of the chest, towards the front shoulder, up), so a finish
// stays with the body that is turning under it. Written for a right-hander; a left-hander is the mirror image.
import { smooth } from '../core/math.ts';
import type { StrokeKind } from '../physics/cricket-swing.ts';
import { hash } from './motion-body.ts';

/** ahead of the chest, towards the front shoulder, up */
export type Local = readonly [number, number, number];

// ---------------------------------------------------------------------------------------------------------------------
// Standing at the crease

export type Trigger = 'back-and-across' | 'press' | 'still' | 'close' | 'deep';
export interface StanceStyle {
  id: string;
  /** between the feet, and how much further to leg the front one stands: an open stance */ gap: number; open: number;
  /** facing, rad: -PI/2 is side-on */ yaw: number;
  /** height of the shoulders; hips behind the feet and shoulders ahead of the hips: how far he sits and leans into it */ z: number; sit: number; lean: number;
  /** a step to leg from the usual place */ inside: number;
  /** waiting for the bowler: how often he taps the crease, 0 for a bat already in the air */ taps: 0 | 1 | 2;
  /** bat raised as the ball is bowled: hands, the line from grip to toe, the face */ grip: Local; axis: Local; face: Local;
  /** how the raised bat moves while he waits: size of the circle its hands make, metres, and its tempo, rad/s */ wave: number; tempo: number;
  /** first movement to pace; to spin nearly everyone presses forward */ trigger: Trigger; /** how far he walks across, 1 for most */ shuffle?: number;
}
/** Letting it go: hands high inside the line; the bat dropped under the ball; swung up over the shoulder; swept round and pointed after it. */
export type LeaveStyle = 'inside' | 'under' | 'shoulder' | 'flourish';
/** What the free hand sees to while the bowler walks back. */
export type Touch = 'pad' | 'thigh' | 'helmet';
const stance = (id: string, o: Omit<StanceStyle, 'id'>): StanceStyle => ({ id, ...o });
export const STANCES: readonly StanceStyle[] = [
  // side-on, knees soft, bat tapping behind the toes and picked up towards second slip
  stance('classical', { gap: 0.42, open: 0, yaw: -1.5, z: 1.27, sit: 0.15, lean: 0.21, inside: 0, taps: 1, grip: [0.23, -0.12, -0.2], axis: [0.24, -0.56, 0.79], face: [0.8, 0.5, 0.1], wave: 0.012, tempo: 8, trigger: 'back-and-across' }),
  // upright and narrow, bat already up, hardly moves
  stance('tall', { gap: 0.36, open: 0.02, yaw: -1.47, z: 1.345, sit: 0.09, lean: 0.14, inside: 0, taps: 0, grip: [0.22, -0.13, -0.17], axis: [0.12, -0.36, 0.92], face: [0.8, 0.55, 0.1], wave: 0.02, tempo: 6, trigger: 'press' }),
  // low and wide, bat picked up level behind him
  stance('crouched', { gap: 0.5, open: 0.01, yaw: -1.52, z: 1.2, sit: 0.2, lean: 0.26, inside: 0, taps: 2, grip: [0.24, -0.1, -0.19], axis: [0.24, -0.86, 0.45], face: [0.75, 0.42, 0.5], wave: 0.014, tempo: 9, trigger: 'back-and-across' }),
  // two eyes on the bowler, front foot to leg; it comes back into line as the ball is bowled
  stance('open', { gap: 0.45, open: 0.2, yaw: -1.2, z: 1.29, sit: 0.13, lean: 0.19, inside: 0.03, taps: 0, grip: [0.24, -0.15, -0.14], axis: [0.1, -0.5, 0.86], face: [0.78, 0.55, 0.2], wave: 0.03, tempo: 7, trigger: 'close' }),
  // a hitter: wide base, hands high by the back shoulder, waiting
  stance('hitter', { gap: 0.6, open: 0.07, yaw: -1.4, z: 1.22, sit: 0.17, lean: 0.17, inside: 0.02, taps: 0, grip: [0.2, -0.24, -0.05], axis: [0.1, -0.16, 0.98], face: [0.8, 0.55, 0], wave: 0.026, tempo: 5.5, trigger: 'still' }),
  // stands towards leg and walks across as the ball comes
  stance('shuffler', { gap: 0.38, open: 0.04, yaw: -1.46, z: 1.29, sit: 0.13, lean: 0.19, inside: 0.07, taps: 2, grip: [0.24, -0.09, -0.21], axis: [0.3, -0.66, 0.69], face: [0.78, 0.5, 0.2], wave: 0.01, tempo: 10, trigger: 'back-and-across' }),
  // deep in the crease, weight on the back leg, bat high and loose
  stance('deep', { gap: 0.52, open: 0.03, yaw: -1.44, z: 1.25, sit: 0.16, lean: 0.17, inside: 0, taps: 0, grip: [0.21, -0.19, -0.11], axis: [0.22, -0.3, 0.93], face: [0.8, 0.55, 0.05], wave: 0.034, tempo: 6.5, trigger: 'deep' }),
];

/** What a batter is like, 0..1 each, for choosing between the ways of playing a stroke. */
export interface Flair { /** straight elbows and a still finish */ correct: number; /** all the way round, over the shoulder */ power: number; /** wrists, one hand off */ wrist: number }
export interface BattingStyle { stance: StanceStyle; flair: Flair; /** rest between balls: 0 the bat across him in both hands, 1 leaning on it */ lean: boolean; seed: number; /** ways of finishing he is known for: extra weight in the choice */ ends?: Partial<Record<FinishId, number>>; leave?: LeaveStyle; touch?: readonly Touch[] }
/** The style that goes with a player: hitters stand like hitters, the rest is his own. */
export function styleOf(seed: number, attack = 0.5, power = 0.5): BattingStyle {
  const s = hash(seed * 7.31 + 2.3), r = hash(seed * 3.17 + 0.9), big = attack * 0.6 + power * 0.4;
  const pick = big > 0.7 ? [4, 6, 3, 1, 4][Math.floor(s * 5)] : big > 0.52 ? [0, 1, 3, 5, 6, 2][Math.floor(s * 6)] : [0, 2, 5, 0, 1][Math.floor(s * 5)];
  return { stance: STANCES[pick], flair: { correct: 0.35 + 0.65 * (1 - big) * (0.6 + 0.4 * r), power: 0.2 + 0.8 * big * big, wrist: 0.15 + 0.7 * hash(seed * 11.9 + 4.1) }, lean: hash(seed * 5.7) > 0.45, seed: r };
}

// ---------------------------------------------------------------------------------------------------------------------
// After the ball has gone

/** What the legs do as the bat goes through. */
export type Legs = 'stay' | 'drag' | 'through' | 'pivot' | 'swivel' | 'toes' | 'cross';
export interface FinishKey { /** seconds after contact */ at: number; grip: Local; axis: Local; face: Local; /** share of the bottom hand's grip that has gone */ off: number }
export interface Finish {
  id: string;
  /** how far the bat would turn in the plane of the stroke, rad */ through: number;
  /** how far the hands chase the ball first, metres */ reach: number;
  /** how far the shoulders come round, and rise */ turn: number; rise: number;
  legs: Legs;
  /** seconds it is held for */ hold: number;
  keys: readonly FinishKey[];
}
const key = (at: number, grip: Local, axis: Local, face: Local, off = 0): FinishKey => ({ at, grip, axis, face, off });
const finish = (id: string, through: number, reach: number, turn: number, rise: number, legs: Legs, hold: number, ...keys: FinishKey[]): Finish => ({ id, through, reach, turn, rise, legs, hold, keys });

export const FINISH = {
  // straight bats
  push: finish('push', 1.35, 0.06, 0.16, 0, 'stay', 0.45, key(0.2, [0.45, 0.12, -0.17], [0.95, 0.12, -0.28], [0.27, 0, 0.95])),
  check: finish('check', 2.1, 0.13, 0.3, 0.02, 'stay', 0.62, key(0.2, [0.44, 0.12, -0.03], [0.76, 0.14, 0.62], [-0.6, 0, 0.8])),
  high: finish('high', 2.95, 0.15, 0.52, 0.05, 'drag', 0.7, key(0.27, [0.36, 0.14, 0.19], [0.16, 0.14, 0.97], [-0.97, 0, 0.2])),
  shoulder: finish('shoulder', 3.7, 0.12, 0.74, 0.05, 'drag', 0.55, key(0.3, [0.22, 0.21, 0.13], [-0.5, 0.3, 0.81], [-0.84, 0, -0.5])),
  over: finish('over', 4.4, 0.1, 1.0, 0.07, 'drag', 0.5, key(0.18, [0.3, 0.2, 0.2], [-0.25, 0.3, 0.92], [-0.95, 0, -0.25]), key(0.36, [0.12, 0.25, 0.1], [-0.93, 0.3, -0.12], [0.1, 0.1, -0.98])),
  onehand: finish('onehand', 3.3, 0.14, 0.82, 0.05, 'drag', 0.42, key(0.17, [0.4, 0.22, 0.12], [0.3, 0.25, 0.92], [-0.95, 0.1, 0.3], 0.6), key(0.36, [0.27, 0.42, 0.24], [-0.25, 0.62, 0.74], [-0.85, 0.1, -0.35], 1)),
  helicopter: finish('helicopter', 3.4, 0.1, 0.95, 0.07, 'through', 0.35,
    key(0.13, [0.34, 0.12, 0.24], [0.2, 0.3, 0.93], [-0.97, 0, 0.2]), key(0.25, [0.16, 0.1, 0.38], [-0.6, 0.72, 0.34], [-0.4, 0.05, -0.9]), key(0.36, [0.1, -0.02, 0.42], [-0.76, -0.58, 0.28], [0, -0.2, -0.96]),
    key(0.48, [0.22, -0.08, 0.34], [0.05, -0.85, 0.52], [0.15, -0.4, -0.9]), key(0.62, [0.32, 0.02, 0.16], [0.3, -0.3, 0.9], [0.4, -0.85, -0.2])),
  // over the leg side with the wrists
  whip: finish('whip', 2.5, 0.08, 0.6, 0.03, 'cross', 0.5, key(0.22, [0.3, 0.3, 0.02], [0.02, 0.74, 0.67], [-0.95, 0, 0.1])),
  roll: finish('roll', 2.1, 0.1, 0.45, 0.02, 'stay', 0.5, key(0.2, [0.36, 0.28, -0.12], [0.3, 0.9, 0.3], [-0.75, 0.1, 0.5])),
  // across the line to leg
  pull: finish('pull', 2.9, 0.1, 0.85, 0.03, 'pivot', 0.5, key(0.26, [0.22, 0.25, 0.06], [-0.5, 0.55, 0.67], [-0.6, -0.72, 0.1])),
  pulldown: finish('pulldown', 2.4, 0.12, 0.78, 0, 'pivot', 0.5, key(0.22, [0.32, 0.32, -0.1], [-0.12, 0.97, -0.12], [-0.72, -0.1, -0.68])),
  swivel: finish('swivel', 3.2, 0.08, 1.12, 0.04, 'swivel', 0.45, key(0.17, [0.3, 0.26, 0.08], [-0.2, 0.85, 0.48], [-0.75, -0.3, 0.3]), key(0.34, [0.12, 0.27, 0.13], [-0.85, 0.35, 0.38], [-0.3, -0.92, 0.1])),
  // square on the off side
  cut: finish('cut', 2.3, 0.14, 0.5, 0.03, 'stay', 0.5, key(0.24, [0.35, 0.24, 0.06], [0.08, 0.78, 0.62], [-0.9, 0, 0.12])),
  cutdown: finish('cutdown', 1.8, 0.14, 0.32, 0, 'stay', 0.5, key(0.2, [0.44, 0.18, -0.16], [0.42, 0.88, -0.2], [-0.62, 0.1, -0.7])),
  slash: finish('slash', 2.7, 0.12, 0.7, 0.07, 'toes', 0.45, key(0.17, [0.36, 0.22, 0.14], [0.15, 0.7, 0.7], [-0.9, 0, 0.2]), key(0.34, [0.18, 0.27, 0.15], [-0.6, 0.45, 0.66], [-0.72, -0.5, -0.2])),
  dab: finish('dab', 0.9, 0.05, -0.05, 0, 'stay', 0.45, key(0.22, [0.44, -0.02, -0.15], [0.86, 0.1, -0.5], [0.2, 0.6, 0.7])),
  upper: finish('upper', 1.9, 0.08, 0.1, 0.1, 'toes', 0.5, key(0.22, [0.34, 0.06, 0.34], [0.3, 0.2, 0.93], [-0.6, 0.3, 0.6])),
  // on one knee
  sweep: finish('sweep', 2.6, 0.1, 0.62, 0.02, 'stay', 0.6, key(0.25, [0.24, 0.27, 0.04], [-0.42, 0.68, 0.6], [-0.65, -0.65, 0.2])),
  sweepdown: finish('sweepdown', 2.2, 0.12, 0.5, 0, 'stay', 0.6, key(0.22, [0.36, 0.3, -0.12], [0.08, 0.97, -0.18], [-0.72, 0, -0.68])),
  sweepover: finish('sweepover', 3.2, 0.1, 0.98, 0.05, 'stay', 0.55, key(0.17, [0.3, 0.27, 0.12], [-0.1, 0.7, 0.7], [-0.85, -0.2, 0.2]), key(0.34, [0.14, 0.26, 0.12], [-0.88, 0.32, 0.3], [-0.3, -0.9, -0.1])),
  reverse: finish('reverse', 2.0, 0.08, -0.3, 0.02, 'stay', 0.55, key(0.24, [0.34, -0.24, 0.02], [0.05, -0.86, 0.5], [-0.95, 0, 0.1])),
} as const satisfies Record<string, Finish>;
export type FinishId = keyof typeof FINISH;

type Choice = readonly [FinishId, (p: number, loft: number, f: Flair) => number];
const up = (a: number, b: number) => (p: number): number => smooth(a, b, p);
/** The straight-bat family: a push that stops, a punch checked at chest height, the full face held high, round the shoulder. */
const STRAIGHT: readonly Choice[] = [
  ['push', (p) => 3 * (1 - smooth(0.12, 0.4, p))], ['check', (p, _l, f) => smooth(0.14, 0.4, p) * (0.35 + 0.9 * f.correct) * (1 - 0.6 * smooth(0.75, 1, p))],
  ['high', (p, _l, f) => smooth(0.3, 0.6, p) * (0.35 + f.correct)], ['shoulder', (p) => 0.9 * smooth(0.45, 0.8, p)], ['onehand', (p, _l, f) => 0.45 * smooth(0.5, 0.85, p) * f.wrist], ['over', (p, _l, f) => 0.5 * smooth(0.8, 1, p) * f.power],
];
const LOFTED: readonly Choice[] = [['high', (_p, _l, f) => 0.35 + 0.5 * f.correct], ['shoulder', () => 0.5], ['over', (p, _l, f) => (0.35 + 1.2 * f.power) * smooth(0.2, 0.7, p)], ['onehand', (_p, _l, f) => 0.25 + 0.6 * f.wrist], ['helicopter', (p, _l, f) => 0.5 * f.power * smooth(0.5, 0.9, p)]];
const WAYS: Partial<Record<StrokeKind, readonly Choice[]>> = {
  drive: STRAIGHT, coverdrive: STRAIGHT, loft: LOFTED, insideout: LOFTED,
  ondrive: [...STRAIGHT, ['roll', (p, _l, f) => 0.5 * f.wrist * smooth(0.3, 0.6, p)]],
  squaredrive: [['push', (p) => 2 * (1 - smooth(0.12, 0.35, p))], ['check', () => 0.5], ['cut', up(0.3, 0.7)], ['slash', (p, _l, f) => 0.8 * f.power * smooth(0.6, 0.9, p)]],
  punch: [['push', (p) => 2 * (1 - smooth(0.15, 0.4, p))], ['check', () => 1.3], ['high', (p, _l, f) => 0.5 * f.correct * smooth(0.5, 0.9, p)], ['shoulder', (p) => 0.3 * smooth(0.7, 1, p)]],
  flick: [['roll', (p) => 1.6 - 1.1 * smooth(0.3, 0.7, p)], ['whip', up(0.2, 0.6)], ['shoulder', (p) => 0.4 * smooth(0.6, 0.9, p)], ['onehand', (p, _l, f) => 0.7 * f.wrist * smooth(0.45, 0.8, p)]],
  pickup: [['whip', () => 0.5], ['shoulder', () => 0.6], ['onehand', (_p, _l, f) => 0.9 * f.wrist], ['over', (_p, _l, f) => 0.7 * f.power], ['helicopter', (_p, _l, f) => 0.6 * f.power]],
  slog: [['over', () => 0.8], ['sweepover', () => 0.5], ['helicopter', (_p, _l, f) => 0.9 * f.power], ['onehand', (_p, _l, f) => 0.4 * f.wrist]],
  pull: [['pulldown', (p, l) => (l > 0.3 ? 0.1 : 0.8) * (1 - 0.4 * smooth(0.6, 1, p))], ['pull', () => 1], ['swivel', (p, _l, f) => (0.25 + 0.9 * f.power) * smooth(0.45, 0.9, p)]],
  hook: [['pull', () => 0.6], ['swivel', () => 1]],
  cut: [['cutdown', () => 0.8], ['cut', () => 1], ['slash', (p, l, f) => (l > 0.3 ? 1.5 : 0.7 * f.power) * smooth(0.5, 0.9, p)]],
  latecut: [['dab', () => 1]], steer: [['dab', () => 1]], uppercut: [['upper', () => 1], ['slash', (p) => 0.35 * smooth(0.7, 1, p)]],
  sweep: [['sweepdown', () => 0.9], ['sweep', () => 1]], paddle: [['sweepdown', () => 1]], slogsweep: [['sweepover', () => 1], ['sweep', () => 0.4]], reversesweep: [['reverse', () => 1]],
};
/** The way this batter finishes this stroke this time; `dice` 0..1. Null lets the bat stop where the stroke itself ends. */
export function chooseFinish(kind: StrokeKind, power: number, loft: number, flair: Flair, dice: number, ends?: BattingStyle['ends']): Finish | null {
  const ways = WAYS[kind];
  if (!ways) return null;
  let sum = 0;
  // a habit only counts where that way of ending the stroke is on at all
  const weigh = (id: FinishId, w: Choice[1]): number => { const v = Math.max(0, w(power, loft, flair)); return v + (ends?.[id] ?? 0) * smooth(0.02, 0.25, v); };
  for (const [id, w] of ways) sum += weigh(id, w);
  let x = dice * sum;
  for (const [id, w] of ways) { x -= weigh(id, w); if (x <= 0) return FINISH[id]; }
  return FINISH[ways[ways.length - 1][0]];
}
