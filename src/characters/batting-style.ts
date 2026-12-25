// How a batter's body plays each stroke, and how batters differ: the way each one stands, lifts the bat and moves first,
// and the ways a stroke can be finished.
//
// None of this touches the ball. The bat meets it where cricket-swing.ts planned it, with the face and the speed planned
// there; everything here happens before the bat comes down or after it has gone through. Places are given as seen from the
// chest (metres from the middle of the shoulders: ahead of the chest, towards the front shoulder, up), so a bat held or a
// finish stays with the body that is turning under it. Written for a right-hander; a left-hander is the mirror image.
import { clamp, lerp, smooth } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { PLAIN, isCross } from '../physics/cricket-swing.ts';
import type { Form, StrokeKind } from '../physics/cricket-swing.ts';
import { hash } from './motion-body.ts';

/** ahead of the chest, towards the front shoulder, up */
export type Local = readonly [number, number, number];

/**
 * How the trunk stands: the pelvis (x, y for a right-hander, height), the way it faces (0 the bowler, -PI/2 side-on), how
 * much further the chest is turned (+ towards the bowler), how far the line from hips to shoulders leans the way the
 * pelvis faces and towards the front foot, and how much of that comes from the hips: 1 a flat back, 0.4 a round one.
 */
export interface Stand { x: number; y: number; z: number; yaw: number; twist: number; lean: number; side: number; hinge: number }

/** A bat in the hands: the grip, the line from there to the toe, the way the face looks; and where the front and the back elbow point. */
export interface Hold { readonly g: Local; readonly a: Local; readonly f: Local; readonly ef: Local; readonly eb: Local }
const hold = (g: Local, a: Local, f: Local, ef: Local, eb: Local): Hold => ({ g, a, f, ef, eb });
export const makeHold = (): Hold => hold([0.2, 0, -0.3], [0, 0, 1], [1, 0, 0], [0.3, 0.7, -0.6], [-0.4, -0.7, -0.6]);
export function setHold(out: Hold, h: Hold): Hold {
  for (let i = 0; i < 3; i++) { (out.g as Vec3)[i] = h.g[i]; (out.a as Vec3)[i] = h.a[i]; (out.f as Vec3)[i] = h.f[i]; (out.ef as Vec3)[i] = h.ef[i]; (out.eb as Vec3)[i] = h.eb[i]; }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The strokes

/** The body wound up, bat at its highest: hips and chest, and the bat of a push and of a full hit. */
export interface Load { yaw: number; twist: number; lean: number; side: number; hinge: number; /** how much taller he stands than on the way to the ball */ up: number; low: Hold; high: Hold }
// front elbow out in front of the chest, back elbow behind him: the arms make a triangle, not a bundle
const LF: Local = [0.62, 0.3, -0.55], LB: Local = [-0.5, -0.78, -0.2];
export const LOADS = {
  // hips a third open already, chest still side-on, front shoulder dipped at the ball; hands by the back hip, blade up over the slips
  straight: { yaw: -1.0, twist: -0.2, lean: 0.68, side: 0.1, hinge: 0.72, up: 0, low: hold([0.25, -0.1, -0.3], [0.1, -0.75, 0.25], [0.8, 0.45, 0.4], LF, LB), high: hold([0.21, -0.25, -0.17], [0.12, -0.5, 0.86], [0.85, 0.5, 0.15], LF, LB) },
  // a ball outside off: the back is half turned on the bowler
  wide: { yaw: -1.22, twist: -0.26, lean: 0.68, side: 0.12, hinge: 0.72, up: 0, low: hold([0.25, -0.1, -0.3], [0.1, -0.75, 0.25], [0.8, 0.45, 0.4], LF, LB), high: hold([0.22, -0.24, -0.15], [0.14, -0.44, 0.89], [0.86, 0.45, 0.1], LF, LB) },
  // tall on the back foot, still side-on, hands higher
  back: { yaw: -1.2, twist: -0.16, lean: 0.42, side: 0.04, hinge: 0.66, up: 0.02, low: hold([0.25, -0.1, -0.24], [0.1, -0.72, 0.4], [0.8, 0.45, 0.4], LF, LB), high: hold([0.22, -0.23, -0.1], [0.12, -0.45, 0.88], [0.85, 0.5, 0.1], LF, LB) },
  // back shoulder turned away from the ball, hands above it, blade pointing up over the head of the keeper
  cut: { yaw: -1.74, twist: -0.46, lean: 0.42, side: 0.02, hinge: 0.66, up: 0.02, low: hold([0.27, -0.12, -0.08], [0.1, -0.6, 0.7], [0.8, 0.4, 0.4], LF, LB), high: hold([0.21, -0.24, 0.02], [0.05, -0.42, 0.9], [0.86, 0.45, 0.2], LF, LB) },
  // up on the back leg, hands at the height of the back shoulder, blade upright
  pull: { yaw: -1.04, twist: -0.18, lean: 0.4, side: -0.1, hinge: 0.6, up: 0.03, low: hold([0.25, -0.18, -0.05], [0.05, -0.4, 0.9], [0.85, 0.5, 0.1], LF, LB), high: hold([0.2, -0.27, 0.0], [0.1, -0.34, 0.93], [0.85, 0.5, 0.1], LF, LB) },
  // going down on one knee
  sweep: { yaw: -0.95, twist: -0.22, lean: 0.72, side: 0.08, hinge: 0.66, up: 0.02, low: hold([0.27, -0.14, -0.14], [0.1, -0.65, 0.6], [0.8, 0.45, 0.4], LF, LB), high: hold([0.24, -0.24, -0.05], [0.12, -0.5, 0.85], [0.85, 0.5, 0.1], LF, LB) },
  // hands over and the bat taken back past the front shoulder instead
  reverse: { yaw: -0.7, twist: 0.3, lean: 0.7, side: 0.05, hinge: 0.66, up: 0.02, low: hold([0.36, 0.08, -0.26], [0.1, 0.9, 0.2], [0.6, -0.3, 0.6], [0, 0.85, -0.5], [0.5, -0.6, -0.65]), high: hold([0.34, 0.12, -0.22], [0, 0.88, 0.42], [0.6, -0.4, 0.6], [-0.1, 0.9, -0.4], [0.5, -0.6, -0.65]) },
  // no backlift to speak of
  short: { yaw: -1.05, twist: -0.12, lean: 0.62, side: 0.08, hinge: 0.7, up: 0, low: hold([0.26, -0.08, -0.33], [0.1, -0.72, 0.1], [0.8, 0.45, 0.4], LF, LB), high: hold([0.24, -0.16, -0.24], [0.12, -0.7, 0.62], [0.82, 0.5, 0.2], LF, LB) },
  // squatting with the blade already laid flat
  scoop: { yaw: -0.5, twist: -0.1, lean: 0.62, side: 0.02, hinge: 0.6, up: 0, low: hold([0.34, -0.06, -0.28], [0.4, -0.85, 0.05], [0.5, 0.3, 0.8], LF, LB), high: hold([0.32, -0.1, -0.24], [0.3, -0.85, 0.3], [0.6, 0.3, 0.7], LF, LB) },
} as const satisfies Record<string, Load>;

/** What the feet do: a stride to the ball, a short one, a long one with the back knee on the ground, back and across, back and round, down on the back knee, a squat, the front leg out of the way. */
export type Footwork = 'stride' | 'press' | 'lunge' | 'back' | 'open' | 'cut' | 'kneel' | 'crouch' | 'clear';
/** The body as bat meets ball. */
export interface Shape {
  /** facing of the hips and turn of the chest on top (see Stand) */ yaw: number; twist: number; lean: number; side: number; hinge: number;
  /** hands seen from the chest: ahead, towards the front shoulder */ f: number; l: number;
  /** height he likes his shoulders at, and how far the hands may at least and at most be below them */ z: number; d0: number; d1: number;
  feet: Footwork; /** share of the way from back to front foot at which the hips are */ w: number;
  /** speeds through the ball at full power: hips towards it, m/s; chest coming round and coming up, rad/s */ on: number; open: number; rise: number;
  load: keyof typeof LOADS; elbows: { readonly ef: Local; readonly eb: Local };
}
/** Elbows while the bat comes down: the front one leads it, still below the shoulder, the back one drops in to the ribs under the hands. */
export const DOWN: { readonly ef: Local; readonly eb: Local } = { ef: [0.75, 0.42, -0.4], eb: [-0.7, -0.3, -0.55] };
// a high front elbow over a straight bat, the back one tucked in; long arms across the line
const HIGH = { ef: [0.6, 0.7, 0.08], eb: [-0.1, -0.5, -0.85] } as const, BLOCK = { ef: [0.55, 0.62, 0.35], eb: [-0.1, -0.5, -0.85] } as const, FORWARD = { ef: [0.66, 0.72, 0.1], eb: [-0.35, -0.6, -0.7] } as const, LONG = { ef: [0.15, 0.75, -0.6], eb: [-0.1, -0.7, -0.7] } as const, OFFSIDE = { ef: [0.45, 0.7, -0.25], eb: [-0.1, -0.7, -0.7] } as const;
const shape = (yaw: number, twist: number, lean: number, side: number, f: number, l: number, z: number, d0: number, d1: number, feet: Footwork, w: number, load: keyof typeof LOADS, elbows: Shape['elbows'], o: Partial<Shape> = {}): Shape => ({ yaw, twist, lean, side, hinge: 0.66, f, l, z, d0, d1, feet, w, on: 0.55, open: 4, rise: 0.9, load, elbows, ...o });
export const BODY: Readonly<Record<string, Shape>> = {
  // chest over the front knee, hips a good half open, hands ahead of the eyes
  drive: shape(-0.52, -0.1, 0.7, 0.02, 0.28, 0.03, 1.17, 0.22, 0.42, 'stride', 0.8, 'straight', HIGH, { hinge: 0.58 }),
  ondrive: shape(-0.42, -0.08, 0.68, 0, 0.29, 0.04, 1.18, 0.22, 0.42, 'stride', 0.8, 'straight', HIGH),
  coverdrive: shape(-0.76, -0.14, 0.72, 0.04, 0.27, 0.02, 1.16, 0.22, 0.42, 'stride', 0.8, 'wide', HIGH),
  squaredrive: shape(-1.05, -0.18, 0.6, 0.04, 0.33, 0, 1.2, 0.24, 0.46, 'stride', 0.8, 'wide', HIGH, { open: 2.6 }),
  defence: shape(-0.92, -0.14, 0.74, 0.06, 0.27, 0.02, 1.06, 0.1, 0.36, 'stride', 0.7, 'short', FORWARD, { on: 0.2, open: 0.3, rise: 0 }),
  backdefence: shape(-1.12, -0.12, 0.3, 0.04, 0.29, 0.02, 1.36, 0.14, 0.4, 'back', 0.5, 'back', BLOCK, { on: 0.1, open: 0.3, rise: 0 }),
  punch: shape(-0.95, -0.12, 0.24, 0.04, 0.34, 0.01, 1.4, 0.18, 0.42, 'back', 0.5, 'back', HIGH, { on: 0.35, open: 2.4, rise: 0.5 }),
  cut: shape(-1.46, -0.12, 0.6, 0.05, 0.6, 0, 1.2, -0.1, 0.5, 'cut', 0.16, 'cut', OFFSIDE, { on: 0.2, open: 5.2, rise: 1 }),
  latecut: shape(-1.7, -0.18, 0.56, 0, 0.47, -0.02, 1.17, 0, 0.5, 'cut', 0.24, 'cut', OFFSIDE, { on: 0, open: 0.4, rise: 0 }),
  uppercut: shape(-1.42, -0.18, 0.02, -0.12, 0.46, 0, 1.33, -0.2, 0.4, 'cut', 0.16, 'cut', OFFSIDE, { on: 0, open: 1.2, rise: 0.8 }),
  pull: shape(-0.14, 0.1, 0.2, -0.04, 0.56, 0, 1.33, -0.12, 0.5, 'open', 0.2, 'pull', LONG, { on: 0.1, open: 6.2, rise: 0.8, hinge: 0.56 }),
  hook: shape(-0.1, 0.14, -0.04, -0.12, 0.54, 0, 1.46, -0.1, 0.4, 'open', 0.36, 'pull', LONG, { on: 0, open: 5.5, rise: 0.6, hinge: 0.5 }),
  glance: shape(-0.55, 0.05, 0.46, 0.02, 0.33, 0.02, 1.28, 0.24, 0.42, 'press', 0.62, 'short', HIGH, { on: 0.2, open: 1.4, rise: 0.2 }),
  flick: shape(-0.68, 0.02, 0.42, 0.02, 0.32, 0.03, 1.31, 0.24, 0.42, 'press', 0.64, 'straight', HIGH, { on: 0.3, open: 4 }),
  pickup: shape(-0.62, 0.02, 0.32, 0, 0.32, 0.03, 1.35, 0.24, 0.48, 'press', 0.58, 'straight', HIGH, { on: 0.3, open: 4.6, rise: 1.6 }),
  steer: shape(-1.2, -0.14, 0.42, 0.02, 0.34, 0, 1.24, 0.24, 0.42, 'press', 0.55, 'back', HIGH, { on: 0, open: 0.3, rise: 0 }),
  loft: shape(-0.5, -0.06, 0.52, -0.02, 0.22, 0.02, 1.32, 0.3, 0.56, 'stride', 0.56, 'straight', HIGH, { rise: 2, open: 4.4 }),
  insideout: shape(-0.76, -0.08, 0.5, -0.02, 0.22, 0, 1.32, 0.3, 0.56, 'stride', 0.54, 'wide', HIGH, { rise: 1.8 }),
  slog: shape(-0.4, 0.04, 0.24, -0.03, 0.44, -0.2, 1.36, 0.24, 0.52, 'clear', 0.5, 'straight', LONG, { on: 0.3, open: 5.4, rise: 1.6 }),
  sweep: shape(-0.42, -0.02, 0.66, 0.06, 0.42, 0, 0.97, 0.14, 0.46, 'kneel', 0.66, 'sweep', LONG, { on: 0.3, open: 4.4, rise: 0.3 }),
  slogsweep: shape(-0.4, 0.02, 0.5, 0, 0.42, 0, 0.98, 0.14, 0.46, 'kneel', 0.6, 'sweep', LONG, { on: 0.3, open: 5.4, rise: 1.4 }),
  paddle: shape(-0.4, 0, 0.6, 0.06, 0.36, 0.04, 0.98, 0.14, 0.46, 'kneel', 0.5, 'sweep', LONG, { on: 0.1, open: 1.4, rise: 0 }),
  reversesweep: shape(-0.62, 0.02, 0.66, 0.06, 0.42, 0, 0.95, 0.14, 0.46, 'kneel', 0.66, 'reverse', LONG, { on: 0.2, open: -2.4, rise: 0.3 }),
  scoop: shape(-0.3, 0, 0.4, 0, 0.36, 0.02, 1.02, 0.18, 0.5, 'crouch', 0.36, 'scoop', LONG, { on: 0.1, open: 0.4, rise: 0.6 }),
  // weight still going forward, the head out over the front knee, arms long in front of the chest
  frontpull: shape(-0.2, 0.12, 0.26, 0.04, 0.56, 0, 1.4, 0.02, 0.5, 'press', 0.56, 'pull', LONG, { on: 0.35, open: 5.5, rise: 0.5, hinge: 0.54 }),
  jab: shape(-0.3, 0.08, 0.1, -0.03, 0.44, 0.02, 1.45, 0.02, 0.44, 'open', 0.44, 'pull', LONG, { on: 0.1, open: 3.6, rise: 0.2, hinge: 0.5 }),
  swat: shape(-0.36, 0.1, 0.1, -0.04, 0.5, 0, 1.44, 0, 0.5, 'open', 0.46, 'pull', LONG, { on: 0.1, open: 5, rise: 1.2, hinge: 0.5 }),
  switchhit: shape(-0.5, 0.06, 0.36, 0.02, 0.44, 0, 1.2, 0.14, 0.5, 'clear', 0.55, 'reverse', LONG, { on: 0.2, open: -3.4, rise: 1.4 }),
  reverseramp: shape(-0.36, 0, 0.42, 0.02, 0.36, 0, 1.03, 0.18, 0.5, 'crouch', 0.4, 'reverse', LONG, { on: 0.1, open: -0.8, rise: 0.6 }),
};

// ---------------------------------------------------------------------------------------------------------------------
// The bat when no stroke is on

const EB: Local = [-0.35, -0.62, -0.7], EF: Local = [0.45, 0.62, -0.62];
export const REST = {
  /** tapping the crease behind the toes of the back foot */ tap: hold([0.15, -0.05, -0.67], [-0.02, -0.33, -0.94], [0.62, 0.75, -0.2], EF, EB),
  /** elbows while the bat is held up */ wait: { ef: [0.55, 0.45, -0.6], eb: [-0.45, -0.75, -0.35] },
  /** hands high and tucked in, the ball let go under them */ inside: hold([0.24, -0.02, -0.02], [-0.05, -0.2, 0.97], [0.8, 0.5, 0.2], [0.6, 0.55, -0.4], [0.1, -0.85, -0.4]),
  /** the bat dropped under the line of it */ under: hold([0.25, 0.04, -0.4], [-0.2, 0.4, -0.88], [0.8, 0.4, -0.1], [0.5, 0.6, -0.55], [-0.2, -0.7, -0.65]),
  /** both arms lifted out of its way, blade upright beside the helmet, face to the bowler */ high: hold([0.27, 0.05, 0.13], [-0.02, -0.06, 1], [0.35, 0.92, 0], [0.5, 0.7, 0], [0.2, -0.85, -0.25]),
  /** the bat beside the front pad as if to play */ feint: hold([0.3, 0.06, -0.34], [0.12, 0.1, -0.98], [0.45, 0.85, 0.15], [0.5, 0.62, 0.3], [-0.1, -0.6, -0.8]),
  /** swung up over the shoulder */ shoulder: hold([0.2, 0.05, 0.04], [-0.3, 0.4, 0.86], [-0.8, 0.2, -0.3], [0.55, 0.6, -0.3], [0.35, -0.7, -0.5]),
  /** hands dropped as the head goes back from a short one */ sway: hold([0.3, -0.04, -0.42], [0.1, -0.6, -0.72], [0.7, 0.5, -0.3], [0.5, 0.6, -0.6], [-0.2, -0.75, -0.6]),
  /** and the showy one, round over the ball and pointed after it */ flourish: hold([0.36, -0.12, 0.02], [0.35, -0.84, 0.36], [0.3, 0.45, 0.85], [0.7, 0.4, 0], [-0.1, -0.8, -0.5]),
  /** under a bouncer, bat down out of its way */ duck: hold([0.36, -0.02, -0.3], [0.12, -0.86, -0.42], [0.6, 0.4, 0.5], [0.4, 0.7, -0.6], [0.1, -0.8, -0.6]),
  /** elbows, standing easy, and with a bat that is led by the player himself */ easy: { ef: [0.2, 0.72, -0.66], eb: [-0.1, -0.75, -0.66] }, play: { ef: [0.55, 0.6, 0.05], eb: [-0.2, -0.6, -0.75] },
} as const;

// ---------------------------------------------------------------------------------------------------------------------
// Standing at the crease

export type Trigger = 'back-and-across' | 'press' | 'still' | 'close' | 'deep';
export interface StanceStyle {
  id: string;
  /** between the ankles, and how much further to leg the front one stands: an open stance */ gap: number; open: number;
  /** facing of the hips, rad: -PI/2 is side-on; how much further round the chest is; heading of the front foot */ yaw: number; twist?: number; toe?: number;
  /** height of the hips: how far the knees give */ hip: number;
  /** hips behind the line of the feet, metres; trunk leaning over the toes from the hips, rad; how much of that is hips and not back; towards the front foot */ sit: number; lean: number; hinge?: number; side?: number;
  /** share of the way to the front foot at which the hips are */ weight?: number;
  /** a step to leg from the usual place */ inside: number;
  /** waiting for the bowler: how often he taps the crease, 0 for a bat already in the air */ taps: 0 | 1 | 2; rest?: Hold;
  /** bat raised as the ball is bowled: hands, the line from grip to toe, the face, the elbows */ grip: Local; axis: Local; face: Local; elbows?: { readonly ef: Local; readonly eb: Local };
  /** how the raised bat moves while he waits: size of the circle its hands make, metres, and its tempo, rad/s */ wave: number; tempo: number;
  /** first movement to pace; to spin nearly everyone presses forward */ trigger: Trigger; /** how far he walks across, 1 for most */ shuffle?: number;
}
/** Letting it go: hands high inside the line; the bat dropped under the ball; swung up over the shoulder; swept round and pointed after it. */
export type LeaveStyle = 'inside' | 'under' | 'shoulder' | 'flourish' | /** arms shouldered, bat upright beside the helmet */ 'high' | /** begins to play and takes the bat away inside the line */ 'withdraw';
/** What the free hand sees to while the bowler walks back. */
export type Touch = 'pad' | 'thigh' | 'helmet';
const stance = (id: string, o: Omit<StanceStyle, 'id'>): StanceStyle => ({ id, ...o });
export const STANCES: readonly StanceStyle[] = [
  // side-on, knees soft, flat back over the toes, bat tapping behind them and picked up towards second slip
  stance('classical', { gap: 0.46, open: 0, yaw: -1.3, hip: 0.905, sit: 0.05, lean: 0.374, inside: 0, taps: 1, grip: [0.24, -0.16, -0.33], axis: [0.12, -0.8, 0.5], face: [0.78, 0.45, 0.4], wave: 0.012, tempo: 8, trigger: 'back-and-across' }),
  // upright and narrow, bat already up, hardly moves
  stance('tall', { gap: 0.4, open: 0.02, yaw: -1.25, hip: 0.94, sit: 0.03, lean: 0.281, inside: 0, taps: 0, grip: [0.23, -0.2, -0.24], axis: [0.1, -0.56, 0.8], face: [0.8, 0.5, 0.25], wave: 0.02, tempo: 6, trigger: 'press' }),
  // low and wide, bat picked up level behind him
  stance('crouched', { gap: 0.5, open: 0.01, yaw: -1.32, hip: 0.87, sit: 0.065, lean: 0.446, inside: 0, taps: 2, grip: [0.25, -0.14, -0.34], axis: [0.12, -0.92, 0.28], face: [0.75, 0.4, 0.5], wave: 0.014, tempo: 9, trigger: 'back-and-across' }),
  // two eyes on the bowler, front foot to leg; it comes back into line as the ball is bowled
  stance('open', { gap: 0.48, open: 0.18, yaw: -1.0, hip: 0.91, sit: 0.035, lean: 0.338, inside: 0.03, taps: 0, grip: [0.23, -0.2, -0.24], axis: [0.1, -0.6, 0.78], face: [0.78, 0.55, 0.2], wave: 0.03, tempo: 7, trigger: 'close', toe: -0.95 }),
  // a hitter: wide base, hands high by the back shoulder, waiting
  stance('hitter', { gap: 0.6, open: 0.06, yaw: -1.2, hip: 0.885, sit: 0.05, lean: 0.317, inside: 0.02, taps: 0, grip: [0.2, -0.25, -0.12], axis: [0.1, -0.34, 0.93], face: [0.8, 0.55, 0], wave: 0.026, tempo: 5.5, trigger: 'still', weight: 0.46 }),
  // stands towards leg and walks across as the ball comes
  stance('shuffler', { gap: 0.42, open: 0.04, yaw: -1.26, hip: 0.91, sit: 0.045, lean: 0.36, inside: 0.07, taps: 2, grip: [0.25, -0.13, -0.33], axis: [0.16, -0.84, 0.45], face: [0.78, 0.45, 0.35], wave: 0.01, tempo: 10, trigger: 'back-and-across' }),
  // deep in the crease, weight on the back leg, bat high and loose
  stance('deep', { gap: 0.55, open: 0.03, yaw: -1.24, hip: 0.895, sit: 0.045, lean: 0.317, inside: 0, taps: 0, grip: [0.21, -0.23, -0.18], axis: [0.14, -0.46, 0.87], face: [0.8, 0.55, 0.05], wave: 0.034, tempo: 6.5, trigger: 'deep', weight: 0.42 }),
];

/** What a batter is like, 0..1 each, for choosing between the ways of playing a stroke. */
export interface Flair { /** straight elbows and a still finish */ correct: number; /** all the way round, over the shoulder */ power: number; /** wrists, one hand off */ wrist: number }
/** What his body does in every stroke, beside the textbook. */
export interface Manner {
  /** front foot further to the ball, m */ reach?: number; /** shoulders higher over it, m */ tall?: number;
  /** falling away to leg as he finishes, rad */ fall?: number; /** and how much further his chest comes round, rad */ turn?: number;
}
/**
 * Where the hands are on the handle. The origin of the bat lies in the textbook place between them and the blade begins
 * 17 cm below it; a glove is 9 cm wide, so the top hand can go up to -0.085 and the bottom one down to 0.115.
 */
export interface Hands {
  /** middle of the top and of the bottom fist along the handle, m, towards the toe */ top: number; bottom: number;
  /** how far each hand is turned about the handle, rad: + round behind it, the strong grip that closes the face; - on top of it */ topTurn: number; bottomTurn: number;
}
export const GRIPS = {
  /** hands together, high on the handle, the two V's in line down the back of the bat */ textbook: { top: -0.08, bottom: 0.018, topTurn: 0, bottomTurn: 0 },
  /** both hands right down by the shoulders of the bat: short lever, a heavy blade under control */ low: { top: -0.022, bottom: 0.082, topTurn: 0.12, bottomTurn: 0.22 },
  /** a finger's breadth of daylight between them, bottom hand firm */ firm: { top: -0.074, bottom: 0.046, topTurn: 0.05, bottomTurn: 0.26 },
  /** the top hand over the end of the handle: all the leverage there is */ end: { top: -0.09, bottom: 0.008, topTurn: -0.08, bottomTurn: 0.1 },
  /** hands well apart, to jab, ramp and turn the bat over */ apart: { top: -0.078, bottom: 0.074, topTurn: 0.1, bottomTurn: -0.12 },
  /** both hands round behind the handle: the face closes early and everything goes to leg */ closed: { top: -0.07, bottom: 0.036, topTurn: 0.34, bottomTurn: 0.42 },
  /** on top of it: an open face for the late cut and the dab */ open: { top: -0.076, bottom: 0.028, topTurn: -0.26, bottomTurn: -0.2 },
} as const satisfies Record<string, Hands>;

/** The backlift: how high, which way, and in what rhythm. */
export interface Lift {
  /** the blade at the top of a full stroke above level, rad: 0.6 a low pick-up, 1.1 the textbook, over 1.6 past the vertical */ rise: number;
  /** where the toe points from above, rad: 0 straight back over the stumps, 0.35 first slip, 0.9 gully; negative to leg */ line: number;
  /** the hands at the top against the usual place: ahead of the chest, towards the front shoulder, up, m */ hands: Local;
  /** the bat is at the top this much earlier than it need be, s: set and waiting; negative for a late, quick one */ early: number;
}
/** His own version of one stroke. */
export interface Way { form?: Partial<Form>; shape?: Partial<Shape>; lift?: Partial<Lift>; ends?: Partial<Record<FinishId, number>> }
/** Where he holds it, how he picks it up, how he brings it down, and the strokes he plays like nobody else. */
export interface Technique { hands?: Hands; lift?: Partial<Lift>; form?: Partial<Form>; ways?: Partial<Record<StrokeKind, Way>> }
export interface BattingStyle extends Technique { stance: StanceStyle; flair: Flair; manner?: Manner; /** rest between balls: 0 the bat across him in both hands, 1 leaning on it */ lean: boolean; seed: number; /** ways of finishing he is known for: extra weight in the choice */ ends?: Partial<Record<FinishId, number>>; leave?: LeaveStyle; touch?: readonly Touch[] }
const angle = (a: Local): number => Math.atan2(a[2], Math.hypot(a[0], a[1]));
/** How this batter lifts his bat for this stroke. Whoever has nothing of his own lifts it on from where his stance holds it. */
type Habits = Omit<BattingStyle, 'seed'>;
export function liftOf(s: Habits, kind: StrokeKind): Lift {
  const a = s.stance.axis, own: Lift = { rise: clamp(0.86 + 0.42 * angle(a), 0.7, 1.35), line: clamp(0.1 + 0.6 * Math.atan2(a[0], -a[1]), -0.1, 0.8), hands: ZERO, early: 0 };
  return { ...own, ...s.lift, ...s.ways?.[kind]?.lift };
}
/** How a man pulls shows when he pulls off the front foot too. */
const LIKE: Partial<Record<StrokeKind, StrokeKind>> = { frontpull: 'pull', jab: 'pull', swat: 'slog', switchhit: 'reversesweep', reverseramp: 'scoop' };
const wayOf = (s: Habits, kind: StrokeKind): Way | undefined => s.ways?.[kind] ?? s.ways?.[LIKE[kind] ?? kind];
export const formOf = (s: Habits, kind: StrokeKind): Form => ({ ...PLAIN, ...s.form, ...(isCross(kind) ? { late: 0, loop: 0 } : null), ...(kind === 'jab' ? null : wayOf(s, kind)?.form) });
export const shapeOf = (s: Habits, kind: StrokeKind): Shape => { const own = s.ways?.[kind]?.shape; return own ? { ...BODY[kind], ...own } : BODY[kind]; };
export const endsOf = (s: Habits, kind: StrokeKind): BattingStyle['ends'] => { const own = wayOf(s, kind)?.ends; return own ? { ...s.ends, ...own } : s.ends; };
const ZERO: Local = [0, 0, 0];

/** The style that goes with a player: hitters stand, hold it and swing like hitters, the rest is his own. */
export function styleOf(seed: number, attack = 0.5, power = 0.5): BattingStyle {
  const s = hash(seed * 7.31 + 2.3), r = hash(seed * 3.17 + 0.9), big = attack * 0.6 + power * 0.4;
  const pick = big > 0.7 ? [4, 6, 3, 1, 4][Math.floor(s * 5)] : big > 0.52 ? [0, 1, 3, 5, 6, 2][Math.floor(s * 6)] : [0, 2, 5, 0, 1][Math.floor(s * 5)];
  const wrist = 0.15 + 0.7 * hash(seed * 11.9 + 4.1);
  return { stance: STANCES[pick], flair: { correct: 0.35 + 0.65 * (1 - big) * (0.6 + 0.4 * r), power: 0.2 + 0.8 * big * big, wrist }, lean: hash(seed * 5.7) > 0.45, seed: r, ...techniqueOf(seed, big, wrist) };
}
/** Hands, lift and swing of somebody nobody has written about: `big` 0..1 how hard he hits, `wrist` how much of it is wrists. */
export function techniqueOf(seed: number, big: number, wrist: number): Technique {
  const h = (n: number): number => hash(seed * (13.7 + 2.9 * n) + 1.3 * n), one = <T>(list: readonly T[], u: number): T => list[Math.floor(u * list.length) % list.length], G = GRIPS;
  return {
    hands: one<Hands>(big > 0.66 ? [G.end, G.firm, G.apart, G.end] : big < 0.42 ? [G.textbook, G.textbook, G.open, G.low, G.firm] : [G.textbook, G.firm, G.low, G.closed, G.end, G.open], h(1)),
    lift: { rise: lerp(0.62, 1.3, h(2)) + 0.45 * smooth(0.5, 0.9, big), line: lerp(-0.05, 0.85, h(3) * h(3)), hands: [0.02 * h(4) - 0.01, -0.05 * big, lerp(-0.05, 0.04, h(5)) + 0.08 * smooth(0.5, 0.9, big)], early: lerp(-0.02, 0.07, h(6)) },
    form: { arms: lerp(0.9, 1.04, h(7)) + 0.06 * big, lag: lerp(0.68, 0.84, wrist), roll: lerp(0.42, 0.66, wrist), loop: lerp(-0.05, 0.32, h(3) * h(3)), late: lerp(-0.06, 0.12, h(8)), tempo: lerp(0.9, 1.12, h(9)), flat: lerp(0.35, 0.65, h(10)) },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// After the ball has gone

/** What the legs do as the bat goes through. */
export type Legs = 'stay' | 'drag' | 'through' | 'pivot' | 'swivel' | 'toes' | 'cross' | /** front leg up, bent, on one foot */ 'flamingo' | /** back knee sinks to the turf */ 'knee' | /** hips all the way round over a braced front leg, like a man with a baseball bat */ 'open' | /** off balance, away to leg */ 'fall';
export interface FinishKey { /** seconds after contact */ at: number; grip: Local; axis: Local; face: Local; /** share of the bottom hand's grip that has gone */ off: number }
export interface Finish {
  id: string;
  /** how far the bat would turn in the plane of the stroke, rad */ through: number;
  /** how far the hands chase the ball first, metres */ reach: number;
  /** how far the chest comes round, half of it with the hips; how far the trunk leans at the end and to the side; how much taller he stands */ turn: number; lean: number; side: number; rise: number;
  /** share of the weight that ends on the front foot */ over: number;
  legs: Legs;
  /** seconds it is held for */ hold: number;
  /** where the elbows end up */ ef: Local; eb: Local;
  keys: readonly FinishKey[];
}
const key = (at: number, grip: Local, axis: Local, face: Local, off = 0): FinishKey => ({ at, grip, axis, face, off });
// (the front elbow goes up after the hands, not before them: bent under the bat at the height of the shoulder, never over it)
const UP: readonly [Local, Local] = [[0.7, 0.5, -0.32], [0.35, -0.6, -0.65]], ROUND: readonly [Local, Local] = [[0.15, 0.85, -0.2], [0.75, 0.1, -0.35]], OUT: readonly [Local, Local] = [[0.25, 0.75, -0.55], [0.1, -0.6, -0.75]];
const finish = (id: string, through: number, reach: number, [turn, lean, side, rise, over]: readonly [number, number, number, number, number], legs: Legs, hold: number, [ef, eb]: readonly [Local, Local], ...keys: FinishKey[]): Finish => ({ id, through, reach, turn, lean, side, rise, over, legs, hold, ef, eb, keys });

export const FINISH = {
  // straight bats: a push that stops under the eyes, a punch checked with long arms, the full face held high, round the shoulder
  push: finish('push', 1.35, 0.06, [0.06, 0.5, 0.02, 0, 0.72], 'stay', 0.3, UP, key(0.2, [0.44, 0.06, -0.22], [0.84, 0.3, -0.42], [0.4, 0.1, 0.9])),
  check: finish('check', 2.1, 0.17, [0.16, 0.36, 0, 0.012, 0.78], 'stay', 0.34, UP, key(0.24, [0.47, 0.07, -0.18], [0.8, 0.4, 0.3], [-0.25, -0.15, 0.95])),
  high: finish('high', 2.95, 0.2, [0.34, 0.2, 0, 0.03, 0.82], 'drag', 0.42, UP, key(0.34, [0.36, 0.1, 0.15], [0.2, 0.2, 0.95], [-0.9, -0.3, 0.25])),
  // the wrists roll over the ball late and carry the bat round in front of the front shoulder; or it is checked high before the face, elbows bent, still showing its face to cover
  wrap: finish('wrap', 3.0, 0.17, [0.56, 0.24, 0, 0.0, 0.84], 'drag', 0.36, [[0.3, 0.8, -0.1], [0.5, -0.35, -0.55]], key(0.21, [0.45, 0.1, -0.06], [0.78, 0.24, 0.56], [-0.42, 0.62, 0.4]), key(0.41, [0.3, 0.2, 0.0], [0.05, 0.72, 0.68], [-0.8, 0.4, -0.4])),
  poised: finish('poised', 2.6, 0.12, [0.12, 0.16, 0, 0.035, 0.8], 'stay', 0.44, [[0.5, 0.75, -0.2], [0.35, -0.7, -0.55]], key(0.3, [0.36, 0.06, 0.06], [0.3, -0.04, 0.95], [-0.72, -0.62, 0.2])),
  shoulder: finish('shoulder', 3.7, 0.18, [0.5, 0.16, 0, 0.03, 0.82], 'drag', 0.34, UP, key(0.23, [0.4, 0.12, 0.08], [0.3, 0.3, 0.9], [-0.9, -0.25, 0.3]), key(0.42, [0.24, 0.17, 0.13], [-0.62, 0.42, 0.62], [-0.68, -0.2, -0.66])),
  over: finish('over', 4.4, 0.15, [0.72, 0.1, -0.04, 0.045, 0.8], 'drag', 0.36, ROUND, key(0.24, [0.33, 0.16, 0.18], [-0.05, 0.34, 0.93], [-0.95, -0.2, 0]), key(0.44, [0.15, 0.2, 0.12], [-0.88, 0.42, 0.05], [0.05, 0.2, -0.98])),
  onehand: finish('onehand', 3.3, 0.18, [0.6, 0.14, -0.06, 0.03, 0.8], 'drag', 0.32, [[0.45, 0.8, 0.1], [0.3, -0.7, -0.6]], key(0.24, [0.4, 0.2, 0.1], [0.3, 0.3, 0.9], [-0.95, 0.1, 0.3], 0.6), key(0.44, [0.28, 0.4, 0.2], [-0.2, 0.62, 0.76], [-0.88, 0.1, -0.3], 1)),
  helicopter: finish('helicopter', 3.4, 0.1, [0.75, 0.12, -0.04, 0.04, 0.8], 'through', 0.25, ROUND,
    key(0.13, [0.34, 0.12, 0.24], [0.2, 0.3, 0.93], [-0.97, 0, 0.2]), key(0.25, [0.16, 0.1, 0.38], [-0.6, 0.72, 0.34], [-0.4, 0.05, -0.9]), key(0.36, [0.1, -0.02, 0.42], [-0.76, -0.58, 0.28], [0, -0.2, -0.96]),
    key(0.48, [0.22, -0.08, 0.34], [0.05, -0.85, 0.52], [0.15, -0.4, -0.9]), key(0.62, [0.32, 0.02, 0.16], [0.3, -0.3, 0.9], [0.4, -0.85, -0.2])),
  // over the leg side with the wrists
  whip: finish('whip', 2.5, 0.08, [0.42, 0.28, 0, 0.02, 0.76], 'cross', 0.36, UP, key(0.26, [0.36, 0.2, 0.02], [0.08, 0.72, 0.68], [-0.95, 0, 0.1])),
  roll: finish('roll', 2.1, 0.1, [0.3, 0.34, 0, 0.01, 0.72], 'stay', 0.34, UP, key(0.2, [0.4, 0.2, -0.14], [0.3, 0.9, 0.3], [-0.75, 0.1, 0.5])),
  // across the line to leg
  pull: finish('pull', 2.9, 0.1, [0.5, 0.02, -0.02, 0.02, 0.45], 'pivot', 0.36, ROUND, key(0.17, [0.42, 0.24, 0.02], [0.1, 0.95, 0.28], [-0.95, 0.1, 0.1]), key(0.36, [0.24, 0.2, 0.12], [-0.68, 0.34, 0.64], [-0.4, -0.9, 0.1])),
  pulldown: finish('pulldown', 2.4, 0.12, [0.44, 0.1, 0, 0, 0.5], 'pivot', 0.34, ROUND, key(0.24, [0.34, 0.27, -0.08], [-0.2, 0.97, -0.05], [-0.72, -0.1, -0.68])),
  swivel: finish('swivel', 3.2, 0.08, [1.0, -0.02, -0.06, 0.02, 0.3], 'swivel', 0.32, ROUND, key(0.17, [0.4, 0.24, 0.05], [0, 0.95, 0.3], [-0.9, -0.1, 0.3]), key(0.38, [0.2, 0.2, 0.15], [-0.75, 0.3, 0.58], [-0.4, -0.9, 0.1])),
  // square on the off side: over the front shoulder, down across the pads, or thrown at with both feet off the ground
  cut: finish('cut', 2.3, 0.14, [0.5, 0.3, 0, 0.02, 0.45], 'stay', 0.34, UP, key(0.17, [0.45, 0.16, 0], [0.55, 0.8, 0.25], [-0.6, 0.3, 0.7]), key(0.36, [0.32, 0.18, 0.13], [-0.15, 0.62, 0.77], [-0.95, 0, -0.1])),
  cutdown: finish('cutdown', 1.8, 0.14, [0.34, 0.36, 0, 0, 0.45], 'stay', 0.34, OUT, key(0.22, [0.42, 0.18, -0.14], [0.35, 0.92, -0.12], [-0.62, 0.1, -0.7])),
  slash: finish('slash', 2.7, 0.12, [0.62, 0.1, -0.06, 0.06, 0.42], 'toes', 0.34, UP, key(0.2, [0.4, 0.17, 0.14], [0.2, 0.7, 0.68], [-0.9, 0, 0.2]), key(0.4, [0.22, 0.2, 0.16], [-0.6, 0.45, 0.66], [-0.72, -0.5, -0.2])),
  dab: finish('dab', 0.9, 0.05, [-0.04, 0.5, 0, 0, 0.42], 'stay', 0.3, OUT, key(0.22, [0.44, -0.03, -0.18], [0.86, 0.1, -0.5], [0.2, 0.6, 0.7])),
  upper: finish('upper', 1.9, 0.08, [0.1, -0.06, -0.12, 0.05, 0.34], 'toes', 0.36, UP, key(0.22, [0.34, 0.04, 0.3], [0.3, 0.2, 0.93], [-0.6, 0.3, 0.6])),
  // on one knee
  sweep: finish('sweep', 2.6, 0.1, [0.56, 0.4, 0, 0.02, 0.7], 'stay', 0.42, ROUND, key(0.14, [0.42, 0.24, -0.08], [0.1, 0.98, 0.1], [-0.9, 0.1, 0.2]), key(0.28, [0.26, 0.22, 0.06], [-0.55, 0.55, 0.62], [-0.6, -0.75, 0.1])),
  sweepdown: finish('sweepdown', 2.2, 0.12, [0.46, 0.5, 0, 0, 0.7], 'stay', 0.42, OUT, key(0.23, [0.36, 0.27, -0.14], [0.02, 0.98, -0.14], [-0.72, 0, -0.68])),
  /** only laid in the way of the ball: the blade stays out in front of the front leg */ paddle: finish('paddle', 0.25, 0.03, [0.1, 0.5, 0, 0, 0.62], 'stay', 0.42, OUT, key(0.26, [0.5, -0.06, -0.24], [0.86, -0.12, -0.42], [-0.1, 0.7, 0.4])),
  sweepover: finish('sweepover', 3.2, 0.1, [0.86, 0.22, -0.06, 0.05, 0.66], 'stay', 0.4, ROUND, key(0.17, [0.34, 0.24, 0.1], [-0.1, 0.7, 0.7], [-0.85, -0.2, 0.2]), key(0.34, [0.16, 0.2, 0.12], [-0.88, 0.32, 0.3], [-0.3, -0.9, -0.1])),
  // off the hip: hands stay close, the wrists turn the face after the ball
  turn: finish('turn', 0.85, 0.03, [0.16, 0.36, 0, 0, 0.66], 'stay', 0.3, [[0.5, 0.75, -0.15], [0.2, -0.6, -0.75]], key(0.24, [0.38, 0.08, -0.22], [0.38, 0.72, -0.58], [-0.8, 0.5, 0.1])),
  // lifted over the front shoulder after a scooped ball
  lift: finish('lift', 1.7, 0.03, [0.12, 0.3, -0.04, 0.05, 0.42], 'stay', 0.32, ROUND, key(0.26, [0.33, 0.08, 0.06], [0.02, 0.3, 0.95], [-0.95, -0.1, 0.1])),
  // the maker's name shown to the bowler: hands stopped at the eyes, front elbow at the sky, blade still hanging down the line of the ball
  maker: finish('maker', 1.5, 0.16, [0.08, 0.3, 0.01, 0.012, 0.8], 'stay', 0.5, [[0.6, 0.55, 0.2], [0.25, -0.62, -0.6]], key(0.22, [0.45, 0.06, 0.03], [0.82, 0.12, -0.5], [0.42, 0.0, 0.9])),
  // pushed back past the bowler and left there, the full face up, the toe not above the eyes
  present: finish('present', 2.25, 0.24, [0.1, 0.3, 0, 0.02, 0.84], 'stay', 0.6, [[0.72, 0.46, -0.1], [0.35, -0.6, -0.65]], key(0.25, [0.5, 0.03, -0.03], [0.7, 0.02, 0.72], [-0.72, 0, 0.7])),
  // the whole length of the swing, elbow first: up past the face, over the front shoulder, blade down his back
  flow: finish('flow', 4.1, 0.24, [0.42, 0.2, 0, 0.035, 0.86], 'drag', 0.5, [[0.66, 0.55, -0.12], [0.6, -0.3, -0.45]], key(0.25, [0.42, 0.1, 0.17], [0.28, 0.16, 0.95], [-0.94, -0.2, 0.3]), key(0.48, [0.22, 0.17, 0.26], [-0.78, 0.38, 0.42], [-0.4, 0.1, -0.9])),
  // down on the back knee, hands high beyond the front shoulder, blade upright over cover
  crane: finish('crane', 2.9, 0.22, [0.2, 0.34, 0.02, 0.02, 0.8], 'knee', 0.7, [[0.62, 0.6, -0.08], [0.45, -0.45, -0.6]], key(0.3, [0.36, 0.14, 0.24], [0.22, 0.2, 0.95], [-0.86, -0.42, 0.28])),
  // both arms flung up and round, hands above the helmet, blade behind his back
  flourish: finish('flourish', 4.3, 0.24, [0.66, 0.04, -0.04, 0.06, 0.8], 'drag', 0.42, [[0.45, 0.75, -0.05], [0.7, 0, -0.1]], key(0.19, [0.46, 0.1, 0.2], [0.42, 0.12, 0.9], [-0.9, -0.1, 0.42]), key(0.36, [0.26, 0.16, 0.42], [-0.5, 0.3, 0.8], [-0.85, 0, -0.5]), key(0.56, [0.12, 0.16, 0.38], [-0.88, 0.2, -0.42], [0.4, 0.1, -0.9])),
  // flat and level round a braced front leg, blade wrapped round his back at the height of the shoulders
  baseball: finish('baseball', 3.6, 0.18, [1.15, -0.06, -0.06, 0.05, 0.42], 'open', 0.42, ROUND, key(0.14, [0.48, 0.24, 0.06], [0.42, 0.86, 0.3], [-0.85, 0.3, 0.4]), key(0.29, [0.28, 0.27, 0.16], [-0.68, 0.62, 0.38], [-0.5, -0.8, 0.2]), key(0.46, [0.14, 0.22, 0.14], [-0.93, -0.2, -0.3], [0.1, -0.95, 0.3])),
  // rolled down off a swivelling back foot, blade ending low round the front hip
  rolled: finish('rolled', 2.7, 0.12, [0.95, 0.06, -0.03, 0, 0.32], 'swivel', 0.34, ROUND, key(0.15, [0.45, 0.24, -0.04], [0.14, 0.98, 0.04], [-0.88, 0.1, -0.35]), key(0.34, [0.27, 0.27, -0.03], [-0.76, 0.6, -0.12], [-0.35, -0.55, -0.75])),
  // helped on its way with all the time in the world: hands up by the ear, front leg in the air
  lazy: finish('lazy', 3.3, 0.1, [0.92, -0.05, -0.07, 0.04, 0.3], 'flamingo', 0.42, ROUND, key(0.17, [0.42, 0.22, 0.12], [0.06, 0.8, 0.6], [-0.92, 0, 0.2]), key(0.38, [0.2, 0.2, 0.27], [-0.78, 0.24, 0.55], [-0.45, -0.85, 0])),
  // arms thrown at a wide one from where he stands, hands finishing high over the front shoulder
  carve: finish('carve', 2.9, 0.2, [0.5, 0.06, -0.02, 0.03, 0.44], 'stay', 0.42, UP, key(0.15, [0.5, 0.12, 0.08], [0.58, 0.62, 0.52], [-0.6, 0.1, 0.78]), key(0.33, [0.32, 0.17, 0.27], [-0.18, 0.3, 0.94], [-0.95, -0.1, -0.15])),
  // back arched like a bow, the ball run up over the slips off an open face, blade pointing after it
  ramp: finish('ramp', 1.7, 0.08, [-0.06, -0.16, -0.18, 0.05, 0.28], 'toes', 0.5, UP, key(0.2, [0.3, -0.05, 0.36], [0.16, -0.3, 0.94], [0.1, 0.5, 0.85])),
  // chopped down on it at the last moment, the blade stopping on the way to third man
  chop: finish('chop', 0.6, 0.02, [-0.08, 0.52, 0.02, -0.01, 0.4], 'stay', 0.45, OUT, key(0.2, [0.42, -0.12, -0.2], [0.5, -0.62, -0.6], [0.3, 0.75, 0.2])),
  // the bottom hand turns the bat right over: blade across the chest, toe to mid-wicket, weight spinning on the front heel
  snap: finish('snap', 2.7, 0.06, [0.62, 0.22, -0.02, 0.01, 0.74], 'cross', 0.36, [[0.3, 0.85, -0.05], [0.6, -0.2, -0.45]], key(0.16, [0.4, 0.16, 0.0], [0.42, 0.72, 0.55], [-0.85, 0.35, 0.3]), key(0.34, [0.3, 0.22, 0.03], [-0.42, 0.85, 0.28], [-0.6, -0.4, -0.65])),
  // swung off his feet
  fallaway: finish('fallaway', 3.4, 0.16, [0.85, 0.02, -0.26, -0.04, 0.4], 'fall', 0.3, ROUND, key(0.18, [0.42, 0.2, 0.14], [0.2, 0.55, 0.8], [-0.92, 0, 0.25]), key(0.4, [0.24, 0.24, 0.22], [-0.7, 0.45, 0.5], [-0.5, -0.8, -0.1])),
  // and after a reversed bat, up over the back shoulder with all his weight round to the off side
  reverseover: finish('reverseover', 3.0, 0.1, [-0.62, 0.2, 0.04, 0.05, 0.62], 'stay', 0.42, [[0.75, 0.1, 0], [0.1, -0.85, 0.1]], key(0.18, [0.38, -0.18, 0.08], [-0.05, -0.75, 0.66], [-0.95, 0, 0.1]), key(0.38, [0.2, -0.2, 0.18], [-0.82, -0.4, 0.4], [-0.35, 0.85, 0])),
  reverse: finish('reverse', 2.0, 0.08, [-0.34, 0.46, 0.02, 0.02, 0.7], 'stay', 0.4, [[0.6, 0.4, -0.2], [0, -0.9, -0.3]], key(0.24, [0.36, -0.2, 0.0], [0.05, -0.86, 0.5], [-0.95, 0, 0.1])),
} as const satisfies Record<string, Finish>;
export type FinishId = keyof typeof FINISH;

/** A way of ending a stroke that hardly anybody uses unless it is his own. */
const RARE = (): number => 0.12;
type Choice = readonly [FinishId, (p: number, loft: number, f: Flair) => number];
const up = (a: number, b: number) => (p: number): number => smooth(a, b, p);
/** The straight-bat family: a push that stops, a punch checked at chest height, the full face held high, round the shoulder. */
const STRAIGHT: readonly Choice[] = [
  ['push', (p) => 3 * (1 - smooth(0.12, 0.4, p))], ['check', (p, _l, f) => smooth(0.14, 0.4, p) * (0.35 + 0.9 * f.correct) * (1 - 0.6 * smooth(0.75, 1, p))],
  ['high', (p, _l, f) => smooth(0.3, 0.6, p) * (0.35 + f.correct)], ['shoulder', (p) => 0.9 * smooth(0.45, 0.8, p)], ['onehand', (p, _l, f) => 0.45 * smooth(0.5, 0.85, p) * f.wrist], ['over', (p, _l, f) => 0.5 * smooth(0.8, 1, p) * f.power],
  ['maker', (p, _l, f) => smooth(0.16, 0.42, p) * (0.12 + 0.55 * f.correct * f.correct) * (1 - 0.7 * smooth(0.8, 1, p))], ['present', (p, _l, f) => smooth(0.2, 0.5, p) * (0.1 + 0.3 * f.correct)], ['flow', (p, _l, f) => smooth(0.45, 0.75, p) * (0.12 + 0.4 * f.correct)], ['flourish', (p, _l, f) => smooth(0.35, 0.65, p) * 0.12 + 0.3 * f.power * smooth(0.75, 1, p)],
];
const LOFTED: readonly Choice[] = [['high', (_p, _l, f) => 0.35 + 0.5 * f.correct], ['shoulder', () => 0.5], ['over', (p, _l, f) => (0.35 + 1.2 * f.power) * smooth(0.2, 0.7, p)], ['onehand', (_p, _l, f) => 0.25 + 0.6 * f.wrist], ['helicopter', (p, _l, f) => 0.5 * f.power * smooth(0.5, 0.9, p)],
  ['flourish', (p, _l, f) => (0.15 + 0.6 * f.power) * smooth(0.4, 0.8, p)], ['flow', (_p, _l, f) => 0.15 + 0.4 * f.correct], ['present', RARE], ['baseball', RARE], ['fallaway', RARE]];
const WAYS: Partial<Record<StrokeKind, readonly Choice[]>> = {
  drive: STRAIGHT, coverdrive: [...STRAIGHT, ['wrap', (p, _l, f) => 0.4 * f.wrist * smooth(0.35, 0.7, p)], ['poised', (p, _l, f) => 0.3 * f.correct * smooth(0.3, 0.6, p)], ['crane', RARE]], loft: LOFTED, insideout: LOFTED,
  ondrive: [...STRAIGHT, ['roll', (p, _l, f) => 0.5 * f.wrist * smooth(0.3, 0.6, p)], ['snap', (p, _l, f) => 0.25 * f.wrist * smooth(0.4, 0.7, p)]],
  squaredrive: [['push', (p) => 2 * (1 - smooth(0.12, 0.35, p))], ['check', () => 0.5], ['cut', up(0.3, 0.7)], ['slash', (p, _l, f) => 0.8 * f.power * smooth(0.6, 0.9, p)], ['carve', (p, _l, f) => (0.15 + 0.4 * f.power) * smooth(0.4, 0.8, p)], ['crane', RARE], ['high', (p, _l, f) => 0.4 * f.correct * smooth(0.4, 0.8, p)]],
  punch: [['push', (p) => 2 * (1 - smooth(0.15, 0.4, p))], ['check', () => 1.3], ['high', (p, _l, f) => 0.5 * f.correct * smooth(0.5, 0.9, p)], ['shoulder', (p) => 0.3 * smooth(0.7, 1, p)], ['maker', (p, _l, f) => (0.1 + 0.6 * f.correct) * smooth(0.2, 0.5, p)], ['present', (p, _l, f) => 0.15 + 0.3 * f.correct * smooth(0.3, 0.7, p)]],
  flick: [['roll', (p) => 1.6 - 1.1 * smooth(0.3, 0.7, p)], ['whip', up(0.2, 0.6)], ['shoulder', (p) => 0.4 * smooth(0.6, 0.9, p)], ['onehand', (p, _l, f) => 0.7 * f.wrist * smooth(0.45, 0.8, p)], ['snap', (p, _l, f) => (0.15 + 0.6 * f.wrist) * smooth(0.25, 0.6, p)]],
  pickup: [['whip', () => 0.5], ['flourish', (_p, _l, f) => 0.1 + 0.4 * f.power], ['lazy', RARE], ['fallaway', RARE], ['snap', RARE], ['shoulder', () => 0.6], ['onehand', (_p, _l, f) => 0.9 * f.wrist], ['over', (_p, _l, f) => 0.7 * f.power], ['helicopter', (_p, _l, f) => 0.6 * f.power]],
  slog: [['over', () => 0.8], ['sweepover', () => 0.5], ['helicopter', (_p, _l, f) => 0.9 * f.power], ['onehand', (_p, _l, f) => 0.4 * f.wrist], ['baseball', (_p, _l, f) => 0.15 + 0.7 * f.power], ['fallaway', (_p, _l, f) => 0.1 + 0.3 * f.power], ['flourish', RARE]],
  pull: [['pulldown', (p, l) => (l > 0.3 ? 0.1 : 0.8) * (1 - 0.4 * smooth(0.6, 1, p))], ['pull', () => 1], ['swivel', (p, _l, f) => (0.25 + 0.9 * f.power) * smooth(0.45, 0.9, p)], ['rolled', (p, l, f) => (l > 0.3 ? 0.05 : 0.15 + 0.35 * f.correct) * smooth(0.3, 0.6, p)], ['lazy', RARE], ['baseball', RARE]],
  hook: [['pull', () => 0.6], ['swivel', () => 1], ['lazy', RARE], ['rolled', (_p, l) => (l > 0.3 ? 0 : 0.2)], ['fallaway', RARE]],
  cut: [['cutdown', () => 0.8], ['cut', () => 1], ['slash', (p, l, f) => (l > 0.3 ? 1.5 : 0.7 * f.power) * smooth(0.5, 0.9, p)], ['carve', (p, _l, f) => (0.1 + 0.4 * f.power) * smooth(0.4, 0.8, p)]],
  latecut: [['dab', () => 1], ['chop', () => 0.6]], steer: [['dab', () => 1], ['chop', RARE]], uppercut: [['upper', () => 1], ['ramp', () => 0.5], ['carve', RARE], ['slash', (p) => 0.35 * smooth(0.7, 1, p)]],
  sweep: [['sweepdown', () => 0.9], ['sweep', () => 1]], paddle: [['paddle', () => 1]], slogsweep: [['sweepover', () => 1], ['sweep', () => 0.4]], reversesweep: [['reverse', (p, l) => 1 - 0.7 * smooth(0.2, 0.6, l)], ['reverseover', (p, l) => 0.12 + smooth(0.2, 0.6, l)]], scoop: [['lift', () => 1]], glance: [['turn', () => 1]],
  frontpull: [['pull', () => 0.8], ['pulldown', (_p, l) => (l > 0.3 ? 0.1 : 0.6)], ['swivel', (p, _l, f) => (0.2 + 0.7 * f.power) * smooth(0.45, 0.9, p)], ['rolled', (_p, l, f) => (l > 0.3 ? 0.05 : 0.2 + 0.3 * f.correct)], ['lazy', RARE], ['baseball', RARE]],
  jab: [['pulldown', () => 1], ['rolled', () => 0.6]], swat: [['shoulder', () => 0.5], ['over', () => 0.6], ['baseball', (_p, _l, f) => 0.2 + 0.7 * f.power], ['flourish', RARE], ['high', RARE]],
  switchhit: [['reverseover', () => 1], ['reverse', () => 0.2]], reverseramp: [['lift', () => 1]],
};
/** The way this batter finishes this stroke this time; `dice` 0..1. Null lets the bat stop where the stroke itself ends. */
export function chooseFinish(kind: StrokeKind, power: number, loft: number, flair: Flair, dice: number, ends?: BattingStyle['ends']): Finish | null {
  const ways = WAYS[kind];
  if (!ways) return null;
  let sum = 0;
  // a habit only counts where that way of ending the stroke is on at all
  const weigh = (id: FinishId, w: Choice[1]): number => { const v = Math.max(0, w(power, loft, flair)); return Math.max(0, v + (ends?.[id] ?? 0) * smooth(0.01, 0.12, v)); };
  for (const [id, w] of ways) sum += weigh(id, w);
  let x = dice * sum;
  for (const [id, w] of ways) { x -= weigh(id, w); if (x <= 0) return FINISH[id]; }
  return FINISH[ways[ways.length - 1][0]];
}
/** All the ways a stroke can be finished. */
export const waysOf = (kind: StrokeKind): readonly FinishId[] => (WAYS[kind] ?? []).map((w) => w[0]);
