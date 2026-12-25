// Nobody bowls quite like anybody else. This file says how each kind of action differs from the next: how he comes in,
// where his hands go in the gather, how far he turns away, how hard he comes down on the front leg, the slot his arm
// comes over in and what is left of him afterwards. bowling-anim.ts turns these numbers into movement.
//
// Angles in degrees, lengths in metres for a person of ordinary size, times in seconds. All of it is for a right-armer.
import { clamp01, lerp, mulberry32, smooth } from '../core/math.ts';
import type { Approach, BowlerProfile } from '../physics/cricket-bowling.ts';
import { ease1 } from './motion-body.ts';

/** Speed over the run-up: share of its time, share of the speed at the crease. */
type Build = readonly (readonly [number, number])[];

export interface ActionStyle {
  // ---- running in
  /** metres of run, and speed at the crease, m/s */ run: number; top: number; build: Build;
  /** length of a stride against anybody else's, and how much quicker and shorter the first few are */ step: number; patter: number;
  /** how high the knees come, how much the body bounces, how far it leans into the run */ knees: number; bounce: number; lean: number;
  /** bend of the elbows, how far the arms swing, how quietly the ball is carried, how long both hands stay on it (share of the run) */ elbows: number; swing: number; quiet: number; clasp: number;
  /** how wide of his line he starts */ wide: number;
  // ---- gather and bound
  /** seconds in the air, and how high the front knee comes up on the way to landing */ leap: number; knee: number;
  /** where the ball goes in the gather: 0 by the hip, 1 beside the chin, 1.5 behind the head */ load: number;
  /** hips and shoulders turned away as the back foot lands: 90 is side-on */ hips: number; shoulders: number;
  /** trunk leaning back, away from the batter, as he lands */ away: number;
  /** height the front arm reaches, 1 is straight up beside the head, and how far it goes across */ front: number; inside: number;
  /** how straight the front arm is up there: 0 bent, with the hand over the brow, 1 a flagpole; and how it comes down: 1 folded hard into the ribs, 0 as one long lever past the hip */ long: number; tuck: number;
  /** 1: both arms stay straight in the gather, 0: they fold as anybody's do */ stiff: number;
  // ---- delivery stride
  /** back foot to front foot: metres and seconds; front foot to release */ stride: number; time: number; plant: number;
  /** front foot across the line of the back one: + closed, - open */ closed: number;
  /** how much the front knee gives */ give: number;
  /** how late the arm comes: 1 an even wheel, 2.4 a whip */ whip: number; /** angle of the arm as the back foot lands: 180 hangs down, 230 is already behind him */ drop: number;
  /** an elbow that does not straighten, and stays bent by this much all the way over */ crook: number;
  /** the arm's angle from upright at release, seen by the batter; how far the trunk falls away under it, and forward */ slot: number; tilt: number; over: number;
  /** the head as he lets go: 1 stays upright whatever the trunk does, 0 falls away with it */ eyes: number;
  /** hand at release higher (or lower), further in front and wider on the crease than the book has it, metres */ rise: number; reach: number; crease: number;
  // ---- afterwards
  /** shoulders round past square, trunk folded over the front leg, the back foot kicked up behind (metres) */ round: number; fold: number; kick: number;
  /** how far the back toe is pulled along the grass before it comes up, metres */ drag: number;
  /** how high the front arm flies up behind him: 0 level, 1 straight up */ fling: number;
  /** how far he runs off to the side afterwards, against anybody else */ veer: number;
  /** turn of the front foot on its ball as the body comes round it */ pivot: number;
  /** seconds until the next foot comes down, share of the speed he keeps, and seconds he takes to lose it */ land: number; keep: number; ease: number;
  /** share of his speed the front leg takes out of the hips as he lets go */ brace: number;
  // ---- the hand
  /** which way the palm is turned before, at and after release: 0 behind the ball, - towards his head, + away from it */ palm: readonly [number, number, number];
  /** how far the wrist is laid back, and how far it goes through */ cock: number; flick: number;
}

const EVEN: Build = [[0, 0], [0.12, 0.3], [0.35, 0.62], [0.65, 0.9], [0.88, 1], [1, 0.97]];
const WALKS_IN: Build = [[0, 0], [0.08, 0.27], [0.26, 0.36], [0.42, 0.54], [0.68, 0.88], [0.88, 1], [1, 0.97]];
const JERKY: Build = [[0, 0], [0.07, 0.26], [0.18, 0.27], [0.26, 0.5], [0.38, 0.55], [0.58, 0.88], [0.82, 1], [1, 0.95]];
const BURST: Build = [[0, 0], [0.05, 0.13], [0.13, 0.42], [0.32, 0.76], [0.58, 0.96], [0.85, 1], [1, 0.98]];
const TROT: Build = [[0, 0], [0.12, 0.36], [0.4, 0.66], [0.78, 0.96], [0.92, 1], [1, 0.97]];
/** an easy jog that hardly seems to get quicker */ const EASY: Build = [[0, 0], [0.12, 0.42], [0.45, 0.7], [0.78, 0.9], [0.93, 1], [1, 1]];
/** a few walking hops, then all at once */ const STUTTER: Build = [[0, 0], [0.07, 0.2], [0.3, 0.25], [0.4, 0.48], [0.58, 0.86], [0.8, 1], [1, 0.98]];
/** comes in, holds himself back to see what the batter does, and goes on */ const STALL: Build = [[0, 0], [0.13, 0.55], [0.34, 0.86], [0.5, 0.62], [0.64, 0.34], [0.78, 0.6], [0.92, 1], [1, 1]];
const STROLL: Build = [[0, 0], [0.13, 0.34], [0.45, 0.5], [0.75, 0.84], [0.92, 1], [1, 1]];

const QUICK: ActionStyle = {
  run: 18, top: 6.2, build: EVEN, step: 1, patter: 0, knees: 1, bounce: 1, lean: 10, elbows: 1.45, swing: 1, quiet: 0.35, clasp: 0.1, wide: 0.7,
  leap: 0.27, knee: 0.2, load: 0.9, hips: 58, shoulders: 84, away: 13, front: 0.9, inside: 0.12, long: 0.15, tuck: 0.6, stiff: 0,
  stride: 1.38, time: 0.21, plant: 0.11, closed: 0, give: 0.015, whip: 2, drop: 172, crook: 0, slot: 10, tilt: 27, over: 36, eyes: 0.6, rise: 0, reach: -0.14, crease: 0,
  round: 96, fold: 78, kick: 0.38, drag: 0.4, fling: 0.5, veer: 1, pivot: 14, land: 0.42, keep: 0.56, ease: 2.1, brace: 0.17, palm: [6, 0, -14], cock: 0.4, flick: 0.75,
};
const SPINNER: ActionStyle = {
  run: 6.2, top: 2.7, build: STROLL, step: 1, patter: 0, knees: 0.9, bounce: 0.8, lean: 5, elbows: 1.25, swing: 0.8, quiet: 0.6, clasp: 0.2, wide: 0.5,
  leap: 0.24, knee: 0.1, load: 0.8, hips: 74, shoulders: 98, away: 8, front: 0.85, inside: 0.1, long: 0.1, tuck: 0.6, stiff: 0,
  stride: 0.98, time: 0.28, plant: 0.13, closed: 0.05, give: 0.02, whip: 1.6, drop: 172, crook: 0, slot: 12, tilt: 16, over: 18, eyes: 0.7, rise: 0, reach: 0, crease: 0,
  round: 100, fold: 40, kick: 0.14, drag: 0.22, fling: 0.12, veer: 1, pivot: 60, land: 0.44, keep: 0.64, ease: 1.3, brace: 0.2, palm: [30, 0, -80], cock: 0.25, flick: 0.45,
};
const LEGGIE: ActionStyle = { ...SPINNER, run: 7.4, top: 3, step: 1.02, knees: 1, load: 0.55, hips: 78, shoulders: 108, away: 10, tilt: 24, slot: 17, over: 16, whip: 1.8, round: 112, fold: 38, pivot: 74, palm: [-150, -62, 24], cock: 0.55, flick: 0.7 };

/**
 * Bowlers of the Test sides and the greats, by the signature of their profile: the rhythm of the run, the outline of the action and the
 * way it finishes, as anybody would describe them from the boundary.
 */
export const SIGNATURE_ACTIONS: Record<string, ActionStyle> = {
  // ---- India
  // a few hops, a burst, both arms straight as rails, the ball let go well in front of him, and away he falls
  kapadia: { ...QUICK, run: 12, top: 6.1, build: STUTTER, step: 0.92, patter: 0.9, knees: 0.8, bounce: 1.15, lean: 7, elbows: 0.4, swing: 0.55, quiet: 0.5, clasp: 0.36, wide: 0.3, leap: 0.22, knee: 0.06, load: 0, hips: 40, shoulders: 74, away: 8, front: 1, inside: 0.05, stiff: 1, stride: 1.28, time: 0.19, plant: 0.105, whip: 2.5, drop: 214, slot: 13, tilt: 35, over: 41, rise: -0.1, reach: 0.03, round: 104, fold: 72, kick: 0.36, brace: 0.21, drag: 0.3, fling: 0.34, veer: 1.7, pivot: 22, palm: [2, 0, -10], cock: 0.8, flick: 1.15, give: 0, long: 1, tuck: 0.15, eyes: 0.3 },
  qureshi: { ...QUICK, run: 17, top: 6.6, build: BURST, step: 0.95, knees: 1.1, bounce: 1.15, lean: 14, elbows: 1.7, swing: 1.3, quiet: 0.05, clasp: 0, wide: 0.4, leap: 0.25, knee: 0.2, load: 0.6, hips: 30, shoulders: 58, away: 7, front: 0.68, inside: -0.15, stride: 1.34, time: 0.18, plant: 0.095, closed: -0.05, give: 0.035, whip: 2.2, slot: 15, tilt: 27, over: 41, rise: -0.05, round: 104, fold: 90, kick: 0.5, land: 0.43, fling: 0.62, veer: 1.25, palm: [16, 9, -4], cock: 0.55, flick: 0.85, reach: -0.08, long: 0.8, tuck: 0.05, eyes: 0.35 },
  ansari: { ...QUICK, run: 17, top: 6.3, build: WALKS_IN, step: 1.04, knees: 0.9, bounce: 0.7, lean: 9, elbows: 1.5, swing: 0.85, quiet: 0.5, clasp: 0.18, wide: 0.8, leap: 0.26, knee: 0.18, load: 0.85, hips: 72, shoulders: 98, away: 12, front: 0.92, inside: 0.2, stride: 1.32, time: 0.19, closed: 0.04, give: 0.02, whip: 2.1, slot: 8, tilt: 22, over: 35, rise: -0.04, round: 102, fold: 68, kick: 0.42, drag: 0.46, fling: 0.42, pivot: 18, palm: [0, 0, -8], cock: 0.75, flick: 1, long: 0.4, tuck: 0.8, eyes: 0.6 },
  // the measured walk in, everything stopped at the top with the ball behind his head, and round a braced leg
  iyengar: { ...SPINNER, run: 6, top: 2.5, build: WALKS_IN, clasp: 0.36, wide: 0.6, leap: 0.31, knee: 0.22, load: 1.5, hips: 76, shoulders: 108, away: 12, front: 1, inside: 0.15, time: 0.3, plant: 0.14, give: 0, whip: 1.9, slot: 5, tilt: 17, over: 17, round: 116, fold: 34, kick: 0.16, drag: 0.16, fling: 0.1, pivot: 88, land: 0.48, palm: [36, 4, -95], cock: 0.3, flick: 0.55, long: 0.35, tuck: 0.9, eyes: 0.85 },
  vora: { ...SPINNER, run: 5, top: 3.4, build: TROT, step: 0.92, patter: 0.25, knees: 0.85, bounce: 0.55, lean: 8, elbows: 1.4, quiet: 0.3, clasp: 0.1, wide: 0.3, leap: 0.18, knee: 0.05, load: 0.4, hips: 62, shoulders: 88, away: 5, front: 0.6, inside: 0.05, stride: 1.05, time: 0.22, plant: 0.11, whip: 1.9, drop: 188, slot: 30, tilt: 12, over: 22, rise: -0.12, round: 90, fold: 45, kick: 0.16, drag: 0.12, fling: 0.26, pivot: 40, land: 0.38, palm: [28, 4, -70], cock: 0.2, flick: 0.4, give: 0.01, long: 0.2, tuck: 0.5, eyes: 0.8 },
  solanki: { ...SPINNER, run: 5.4, top: 3.3, build: TROT, leap: 0.2, load: 0.75, hips: 46, shoulders: 70, away: 5, front: 0.85, inside: -0.1, stride: 1.02, time: 0.23, plant: 0.115, whip: 1.8, slot: 6, tilt: 20, over: 19, round: 84, fold: 40, pivot: 34, land: 0.4, palm: [22, 4, -60], fling: 0.16, long: 0.4, tuck: 0.6, eyes: 0.6 },
  pillai: { ...SPINNER, run: 6.6, top: 3, build: EASY, bounce: 0.6, lean: 3, leap: 0.21, load: 0.9, hips: 62, shoulders: 86, away: 6, front: 0.9, stride: 0.98, time: 0.25, slot: 4, tilt: 19, over: 15, round: 92, fold: 30, pivot: 48, fling: 0.08, long: 0.3, tuck: 0.8, eyes: 0.8 },
  rathi: { ...LEGGIE, run: 7, top: 3.2, build: TROT, bounce: 1.1, elbows: 1.4, leap: 0.25, knee: 0.18, load: 0.6, hips: 72, shoulders: 104, front: 1, stride: 1.05, time: 0.26, slot: 15, fold: 52, pivot: 70, fling: 0.36, drag: 0.2, long: 0.3, tuck: 0.4, eyes: 0.55 },
  // ---- Australia
  // from wide out, longer and longer strides, a high leap, and an arm that comes from behind him
  keogh: { ...QUICK, run: 22, top: 6.9, build: EVEN, step: 1.1, knees: 1.05, bounce: 0.85, lean: 9, elbows: 1.5, swing: 0.95, quiet: 0.3, clasp: 0.12, wide: 1.1, leap: 0.35, knee: 0.32, load: 0.85, hips: 64, shoulders: 94, away: 17, front: 0.98, inside: 0.15, stride: 1.42, time: 0.187, plant: 0.092, whip: 2.3, drop: 194, slot: 11, tilt: 24, over: 38, round: 110, fold: 88, kick: 0.7, land: 0.45, brace: 0.15, drag: 0.5, fling: 0.62, ease: 2.4, palm: [4, 0, -12], cock: 0.5, flick: 0.85, give: 0, reach: -0.12, long: 0.85, tuck: 0.3, eyes: 0.6 },
  hargrave: { ...QUICK, run: 19, top: 6.7, build: EVEN, step: 1.06, knees: 0.95, bounce: 0.9, lean: 8, elbows: 1.5, swing: 0.9, quiet: 0.45, clasp: 0.16, wide: 0.5, leap: 0.29, knee: 0.24, load: 1, hips: 50, shoulders: 78, away: 12, front: 1, inside: 0.05, stride: 1.36, time: 0.187, plant: 0.098, give: 0, slot: 4, tilt: 29, over: 36, round: 100, fold: 85, kick: 0.55, land: 0.43, brace: 0.21, drag: 0.42, fling: 0.4, pivot: 8, palm: [0, 0, -8], cock: 0.55, flick: 0.9, reach: -0.15, long: 0.25, tuck: 0.8, eyes: 0.35 },
  lockhart: { ...QUICK, run: 17, top: 6, build: EVEN, step: 1.08, knees: 0.85, bounce: 0.65, lean: 6, elbows: 1.4, swing: 0.7, quiet: 0.6, clasp: 0.2, wide: 0.3, leap: 0.26, knee: 0.18, load: 1, hips: 56, shoulders: 80, away: 9, front: 1, inside: 0.1, stride: 1.24, time: 0.19, give: 0, whip: 1.9, slot: 1, tilt: 26, over: 29, round: 86, fold: 58, kick: 0.32, brace: 0.2, fling: 0.3, pivot: 10, ease: 1.9, palm: [0, 0, -6], reach: -0.17, long: 0.1, tuck: 0.95, eyes: 0.75 },
  burnett: { ...QUICK, run: 15, top: 5.8, build: EVEN, step: 0.98, knees: 0.8, bounce: 0.7, lean: 9, elbows: 1.55, swing: 0.85, quiet: 0.35, clasp: 0.06, wide: 0.2, leap: 0.22, knee: 0.12, load: 0.8, hips: 42, shoulders: 68, away: 7, front: 0.8, stride: 1.26, time: 0.19, give: 0.02, slot: 7, tilt: 24, over: 33, round: 88, fold: 65, kick: 0.28, drag: 0.32, fling: 0.28, palm: [12, 8, -4], long: 0, tuck: 0.85, eyes: 0.6 },
  marlow: { ...QUICK, run: 19, top: 6.4, build: EVEN, step: 1.1, knees: 0.9, bounce: 0.85, lean: 7, clasp: 0.14, leap: 0.3, knee: 0.26, load: 1, hips: 54, shoulders: 82, front: 1, stride: 1.3, time: 0.193, slot: 5, tilt: 28, over: 31, round: 92, fold: 72, kick: 0.5, land: 0.43, fling: 0.5, long: 0.4, tuck: 0.7, eyes: 0.55 },
  brannigan: { ...QUICK, run: 15, top: 6, build: BURST, knees: 0.95, bounce: 1.1, lean: 12, elbows: 1.6, swing: 1.15, quiet: 0.15, clasp: 0, leap: 0.25, load: 0.7, hips: 46, shoulders: 74, away: 10, front: 0.8, stride: 1.26, time: 0.195, give: 0.03, slot: 12, over: 37, round: 94, fold: 75, kick: 0.36, fling: 0.56, long: 0.3, tuck: 0.5, eyes: 0.5 },
  // skips in, hops high, gives it air and follows it down the pitch
  cutler: { ...SPINNER, run: 7.2, top: 3, build: TROT, step: 0.97, knees: 1.15, bounce: 1.5, lean: 6, elbows: 1.4, swing: 0.95, quiet: 0.4, clasp: 0.2, wide: 0.7, leap: 0.33, knee: 0.28, load: 1, hips: 78, shoulders: 104, away: 10, front: 1, stride: 1.05, time: 0.26, plant: 0.125, give: 0.01, whip: 1.8, slot: 6, tilt: 18, over: 22, round: 118, fold: 52, kick: 0.3, drag: 0.24, fling: 0.3, veer: 0.7, pivot: 92, land: 0.42, keep: 0.72, ease: 1.5, palm: [20, -6, -70], cock: 0.42, flick: 0.8, long: 0.3, tuck: 0.6, eyes: 0.65 },
  tanner: { ...SPINNER, run: 5.4, top: 2.8, build: TROT, step: 0.95, leap: 0.2, load: 0.55, hips: 54, shoulders: 78, away: 5, front: 0.7, stride: 0.96, time: 0.25, slot: 18, tilt: 14, round: 86, fold: 35, pivot: 44, land: 0.42, fling: 0.2, long: 0.1, tuck: 0.5, eyes: 0.75 },
  fenn: { ...LEGGIE, run: 8.5, top: 3.7, build: BURST, step: 1.02, knees: 1.15, bounce: 1.25, elbows: 1.45, swing: 1.05, quiet: 0.2, clasp: 0.04, leap: 0.28, knee: 0.2, load: 0.5, hips: 70, shoulders: 104, front: 0.95, stride: 1.12, time: 0.25, plant: 0.115, whip: 2, slot: 15, fold: 58, kick: 0.28, fling: 0.4, round: 116, land: 0.4, keep: 0.68, long: 0.3, tuck: 0.5, eyes: 0.6 },
  weir: { ...LEGGIE, run: 5.6, top: 2.7, build: TROT, patter: 0.3, bounce: 1.05, leap: 0.21, load: 0.4, hips: 60, shoulders: 92, away: 7, front: 0.7, inside: 0.2, stride: 0.95, time: 0.27, slot: 24, tilt: 18, over: 18, round: 98, fold: 40, pivot: 56, fling: 0.22, long: 0.1, tuck: 0.4, eyes: 0.7 },
  // ---- England
  // strolls in, hardly leaves the ground, and then the arm is not there any more
  winter: { ...QUICK, run: 16, top: 5.7, build: EASY, step: 1.04, knees: 0.8, bounce: 0.6, lean: 5, elbows: 1.35, swing: 0.75, quiet: 0.5, clasp: 0.3, wide: 0.5, leap: 0.2, knee: 0.1, load: 0.9, hips: 47, shoulders: 78, away: 6, front: 0.76, inside: 0.1, stride: 1.3, time: 0.185, plant: 0.09, give: 0, whip: 2.6, slot: 2, tilt: 27, over: 30, round: 108, fold: 60, kick: 0.42, brace: 0.15, drag: 0.48, fling: 0.44, keep: 0.63, ease: 2, palm: [2, 0, -8], cock: 0.75, flick: 1.1, reach: -0.12, long: 0.75, tuck: 0.55, eyes: 0.7 },
  tarrant: { ...QUICK, run: 16, top: 6.3, build: EVEN, step: 0.98, knees: 0.9, bounce: 0.75, lean: 11, elbows: 1.55, quiet: 0.25, clasp: 0.05, leap: 0.24, knee: 0.16, load: 0.8, hips: 44, shoulders: 74, away: 9, front: 0.8, stride: 1.34, time: 0.183, plant: 0.095, give: 0.025, whip: 2.2, slot: 13, over: 38, round: 100, fold: 82, kick: 0.44, fling: 0.5, long: 0.5, tuck: 0.5, eyes: 0.5 },
  copley: { ...QUICK, run: 18, top: 6.1, build: WALKS_IN, step: 1.03, bounce: 0.75, lean: 8, clasp: 0.22, wide: 0.6, hips: 76, shoulders: 102, away: 15, front: 1, inside: 0.22, load: 1, closed: 0.06, stride: 1.31, slot: 7, tilt: 22, over: 31, round: 104, fold: 70, kick: 0.48, drag: 0.44, fling: 0.46, pivot: 22, palm: [8, 3, -20], long: 0.2, tuck: 0.9, eyes: 0.7 },
  // everything he has: a big front arm, a big heave over the front leg, and he nearly goes down after it
  garrick: { ...QUICK, run: 17, top: 6.3, build: BURST, knees: 1.1, bounce: 1.1, lean: 13, elbows: 1.6, swing: 1.2, quiet: 0.1, clasp: 0.05, leap: 0.28, knee: 0.28, load: 0.8, hips: 62, shoulders: 92, away: 17, front: 1, inside: 0.3, stride: 1.36, time: 0.195, give: 0.04, slot: 9, tilt: 31, over: 41, round: 112, fold: 94, kick: 0.6, land: 0.44, brace: 0.13, fling: 0.82, veer: 1.2, pivot: 22, reach: -0.08, long: 0.3, tuck: 0.15, eyes: 0.3 },
  prescott: { ...SPINNER, run: 5, top: 2.6, build: TROT, leap: 0.19, load: 0.5, hips: 60, shoulders: 84, away: 5, front: 0.65, stride: 0.92, time: 0.26, slot: 25, tilt: 13, rise: -0.07, round: 84, fold: 30, pivot: 42, fling: 0.12, long: 0.1, tuck: 0.6, eyes: 0.8 },
  mirza: { ...SPINNER, run: 6.6, top: 2.7, step: 1.04, bounce: 0.95, leap: 0.27, knee: 0.16, load: 1, hips: 72, front: 1, stride: 1.02, slot: 3, tilt: 19, over: 17, round: 104, pivot: 70, land: 0.46, fling: 0.16, long: 0.5, tuck: 0.7, eyes: 0.75 },
  whittle: { ...QUICK, rise: -0.03, run: 15, top: 7, build: BURST, step: 0.98, knees: 1.2, bounce: 1.05, lean: 15, elbows: 1.65, swing: 1.3, quiet: 0, clasp: 0, leap: 0.27, knee: 0.26, load: 0.6, hips: 44, shoulders: 80, away: 14, front: 0.85, stride: 1.42, time: 0.178, plant: 0.09, give: 0.03, whip: 2.3, drop: 184, slot: 16, tilt: 25, over: 42, round: 112, fold: 94, kick: 0.72, land: 0.45, brace: 0.12, drag: 0.34, fling: 0.95, veer: 1.4, long: 0.6, tuck: 0.1, eyes: 0.35 },
  // ---- South Africa
  molefe: { ...QUICK, run: 19, top: 6.8, build: EVEN, step: 1.05, knees: 1.1, bounce: 0.9, lean: 11, elbows: 1.55, swing: 1.1, quiet: 0.2, clasp: 0.06, leap: 0.29, knee: 0.26, load: 0.95, hips: 50, shoulders: 94, away: 15, front: 1, inside: 0.15, stride: 1.39, time: 0.185, plant: 0.093, whip: 2.3, slot: 8, tilt: 25, over: 38, round: 108, fold: 85, kick: 0.62, land: 0.44, drag: 0.36, fling: 0.76, palm: [2, 0, -10], cock: 0.7, flick: 1.05, give: 0.005, reach: -0.1, long: 0.7, tuck: 0.3, eyes: 0.55 },
  // all elbows and knees, from a long way out
  botma: { ...QUICK, run: 17, top: 6.3, build: EVEN, step: 1.14, knees: 1.1, bounce: 1.1, lean: 7, elbows: 1.15, swing: 1.15, quiet: 0.2, clasp: 0.05, wide: 1.5, leap: 0.3, knee: 0.3, load: 0.7, hips: 44, shoulders: 76, away: 12, front: 0.9, inside: -0.1, stride: 1.3, closed: -0.08, slot: 10, tilt: 27, over: 33, round: 98, fold: 75, kick: 0.64, land: 0.44, fling: 0.72, long: 0.6, tuck: 0.4, eyes: 0.45 },
  zondi: { ...QUICK, run: 16, top: 6, build: EASY, step: 1.02, knees: 0.85, bounce: 0.8, lean: 8, hips: 62, shoulders: 88, front: 0.95, stride: 1.26, give: 0.02, slot: 6, over: 32, fold: 65, kick: 0.34, fling: 0.4, round: 92, long: 0.2, tuck: 0.8, eyes: 0.6 },
  steenkamp: { ...QUICK, run: 14, top: 5.6, build: TROT, knees: 0.9, bounce: 0.8, leap: 0.24, load: 0.85, hips: 66, shoulders: 92, stride: 1.24, slot: 8, over: 31, fold: 60, kick: 0.32, fling: 0.36, round: 92, palm: [10, 6, -6], long: 0.1, tuck: 0.7, eyes: 0.65 },
  naidoo: { ...SPINNER, run: 6, top: 2.6, clasp: 0.3, wide: 0.9, load: 0.85, hips: 80, shoulders: 106, away: 10, front: 0.98, inside: 0.2, stride: 1, slot: 10, tilt: 17, round: 112, fold: 40, pivot: 82, land: 0.47, palm: [34, 2, -88], fling: 0.08, long: 0.3, tuck: 0.85, eyes: 0.8 },
  lategan: { ...SPINNER, run: 5.4, top: 2.7, build: EASY, leap: 0.2, load: 0.5, hips: 58, shoulders: 80, away: 5, front: 0.75, stride: 0.94, slot: 14, tilt: 15, round: 84, fold: 30, pivot: 40, long: 0.1, tuck: 0.6, eyes: 0.8 },
  // ---- New Zealand
  holt: { ...QUICK, run: 17, top: 6.4, build: BURST, knees: 1.05, lean: 12, elbows: 1.6, swing: 1.1, quiet: 0.25, leap: 0.27, load: 0.9, hips: 68, shoulders: 96, closed: 0.04, stride: 1.34, time: 0.19, whip: 2.1, slot: 9, over: 37, round: 104, fold: 80, kick: 0.5, land: 0.43, fling: 0.54, palm: [2, 0, -10], cock: 0.6, flick: 0.95, long: 0.3, tuck: 0.75, eyes: 0.55 },
  drummond: { ...QUICK, run: 17, top: 5.9, build: EVEN, step: 1.12, knees: 0.85, bounce: 0.8, lean: 5, quiet: 0.5, clasp: 0.2, leap: 0.28, knee: 0.2, load: 1, hips: 48, shoulders: 74, away: 9, front: 1, inside: 0, stride: 1.22, give: 0, slot: 2, tilt: 28, over: 28, round: 88, fold: 60, kick: 0.4, fling: 0.32, long: 0.2, tuck: 0.9, eyes: 0.6 },
  // from out wide, slanting in
  mccrae: { ...QUICK, run: 18, top: 6.5, build: EVEN, step: 1.08, wide: 1.7, leap: 0.28, knee: 0.24, load: 0.85, hips: 46, shoulders: 78, front: 0.9, inside: -0.1, closed: 0.05, stride: 1.32, time: 0.188, slot: 6, tilt: 22, over: 35, round: 100, fold: 75, kick: 0.55, land: 0.43, fling: 0.52, crease: 0.26, long: 0.5, tuck: 0.5, eyes: 0.55 },
  beckwith: { ...SPINNER, run: 6.4, top: 3, build: STALL, clasp: 0.5, bounce: 0.7, leap: 0.22, load: 0.9, hips: 80, shoulders: 104, front: 0.95, inside: 0.2, slot: 8, round: 104, fold: 35, pivot: 70, palm: [32, 2, -86], fling: 0.1, long: 0.1, tuck: 0.8, eyes: 0.8 },
  bhandari: { ...SPINNER, run: 5.8, top: 2.9, build: TROT, leap: 0.21, load: 0.65, hips: 70, shoulders: 92, front: 0.8, slot: 16, round: 96, fold: 35, pivot: 56, long: 0.2, tuck: 0.6, eyes: 0.75 },
  maddox: { ...SPINNER, run: 5.6, top: 3.4, build: BURST, lean: 8, elbows: 1.45, quiet: 0.25, clasp: 0.05, leap: 0.2, knee: 0.08, load: 0.45, hips: 50, shoulders: 76, away: 5, front: 0.62, inside: -0.1, stride: 1.08, time: 0.235, plant: 0.112, whip: 1.9, drop: 184, slot: 28, tilt: 12, over: 22, rise: -0.1, round: 94, fold: 50, kick: 0.22, fling: 0.34, pivot: 36, land: 0.38, long: 0.2, tuck: 0.4, eyes: 0.75 },
  pryce: { ...QUICK, run: 13, top: 5.4, build: TROT, knees: 0.85, bounce: 0.8, lean: 8, leap: 0.23, knee: 0.14, load: 0.8, hips: 54, shoulders: 80, away: 9, stride: 1.2, slot: 9, over: 31, fold: 62, kick: 0.3, fling: 0.34, round: 88, long: 0.1, tuck: 0.6, eyes: 0.65 },
  // ---- the greats
  // half the run anybody else needs, quick feet, and a left arm that is there and gone
  sherwani: { ...QUICK, run: 12.5, top: 6.4, build: BURST, step: 0.94, patter: 0.2, knees: 0.95, bounce: 0.9, lean: 12, elbows: 1.6, swing: 1.1, quiet: 0.15, clasp: 0.03, wide: 0.5, leap: 0.22, knee: 0.16, load: 0.55, hips: 56, shoulders: 94, away: 10, front: 0.78, inside: 0.2, stride: 1.3, time: 0.182, plant: 0.092, give: 0.02, whip: 2.5, drop: 194, slot: 15, tilt: 22, over: 37, round: 110, fold: 72, kick: 0.46, brace: 0.14, drag: 0.26, fling: 0.46, veer: 1.1, palm: [6, 3, -12], cock: 0.75, flick: 1.1, reach: -0.12, long: 0.35, tuck: 0.75, eyes: 0.6 },
  // tall and quiet: the same steps to the same spot, an arm that brushes his ear, and hardly anything afterwards
  hathaway: { ...QUICK, run: 15.5, top: 5.7, build: EVEN, step: 1.06, knees: 0.8, bounce: 0.55, lean: 5, elbows: 1.35, swing: 0.65, quiet: 0.7, clasp: 0.26, wide: 0.2, leap: 0.25, knee: 0.18, load: 1, hips: 50, shoulders: 76, away: 6, front: 1, inside: 0.05, stride: 1.2, time: 0.193, plant: 0.1, give: 0, whip: 1.9, slot: 2, tilt: 26, over: 27, round: 82, fold: 50, kick: 0.26, brace: 0.2, drag: 0.3, fling: 0.2, veer: 0.9, pivot: 9, ease: 1.8, palm: [0, 0, -4], cock: 0.5, flick: 0.85, reach: -0.17, long: 0.05, tuck: 1, eyes: 0.95 },
  // chest to the batter all the way, an elbow that never was straight, the hand turned right over, and round he goes after it
  kandasamy: { ...SPINNER, run: 7, top: 3.1, build: TROT, step: 0.98, knees: 1.1, bounce: 1.25, lean: 6, elbows: 1.4, swing: 0.95, quiet: 0.25, clasp: 0.08, wide: 0.6, leap: 0.27, knee: 0.2, load: 0.7, hips: 38, shoulders: 60, away: 5, front: 0.86, inside: -0.2, stride: 0.98, time: 0.26, plant: 0.122, closed: -0.06, give: 0.015, whip: 1.9, drop: 188, crook: 24, slot: 21, tilt: 11, over: 21, round: 118, fold: 45, kick: 0.2, drag: 0.14, fling: 0.42, pivot: 80, land: 0.44, keep: 0.68, palm: [66, -8, -128], cock: 0.6, flick: 1, long: 0.5, tuck: 0.3, eyes: 0.92 },
  // the rest of them bowl a little
  dhariwal: { ...SPINNER, run: 4.6, top: 2.3, build: STROLL, leap: 0.19, load: 0.6, hips: 60, shoulders: 84, away: 5, front: 0.7, stride: 0.9, slot: 11, tilt: 15, round: 86, fold: 30, pivot: 44, long: 0, tuck: 0.6, eyes: 0.8 },
  gokhale: { ...LEGGIE, run: 6.2, top: 2.9, build: TROT, bounce: 1.1, leap: 0.24, knee: 0.16, load: 0.6, hips: 72, shoulders: 102, front: 0.9, stride: 0.98, time: 0.27, slot: 13, round: 106, fold: 45, pivot: 68, long: 0.15, tuck: 0.6, eyes: 0.8 },
  grewal: { ...SPINNER, run: 5.2, top: 2.6, build: EASY, clasp: 0.3, leap: 0.2, load: 0.8, hips: 66, shoulders: 90, away: 6, front: 0.85, stride: 0.98, slot: 13, tilt: 16, round: 94, fold: 32, pivot: 54, long: 0.4, tuck: 0.7, eyes: 0.75 },
  hollis: { ...SPINNER, run: 5.2, top: 3, build: TROT, lean: 7, elbows: 1.4, quiet: 0.3, clasp: 0.08, leap: 0.2, load: 0.5, hips: 52, shoulders: 76, away: 5, front: 0.68, stride: 1.02, time: 0.245, plant: 0.118, slot: 17, tilt: 14, over: 20, round: 88, fold: 38, pivot: 42, land: 0.41, long: 0.1, tuck: 0.5, eyes: 0.8 },
  maynard: { ...QUICK, run: 10.5, top: 5, build: TROT, knees: 0.8, bounce: 0.75, lean: 8, elbows: 1.4, leap: 0.22, knee: 0.12, load: 0.7, hips: 48, shoulders: 74, away: 8, front: 0.82, stride: 1.16, time: 0.205, plant: 0.108, give: 0.03, whip: 1.9, slot: 8, tilt: 23, over: 31, round: 86, fold: 60, kick: 0.26, drag: 0.3, fling: 0.28, long: 0.1, tuck: 0.6, eyes: 0.65 },
};
/** The ways of bowling of the invented sides. */
const WAYS = {
  // fast
  leaper: { ...QUICK, run: 21, top: 6.8, build: EVEN, step: 1.06, knees: 1.15, bounce: 1.25, lean: 12, leap: 0.35, knee: 0.34, load: 1, hips: 72, shoulders: 98, away: 18, front: 1, stride: 1.44, time: 0.19, plant: 0.092, whip: 2.1, tilt: 27, over: 38, round: 108, fold: 90, kick: 0.72, land: 0.45, fling: 0.8, wide: 0.5, long: 0.8, tuck: 0.25, eyes: 0.45 },
  slinger: { ...QUICK, run: 18, top: 6.6, build: BURST, step: 0.98, knees: 0.95, bounce: 0.8, lean: 14, elbows: 1.15, swing: 1.1, quiet: 0.1, clasp: 0.02, leap: 0.27, knee: 0.16, load: 0.1, hips: 66, shoulders: 104, away: 20, front: 0.72, inside: 0.3, stride: 1.46, time: 0.2, plant: 0.1, give: 0.045, whip: 2.5, drop: 214, slot: 38, tilt: 22, over: 34, rise: -0.16, round: 116, fold: 82, kick: 0.5, land: 0.43, fling: 0.68, wide: 1.6, palm: [24, 10, -10], cock: 0.6, flick: 0.9, long: 0.9, tuck: 0.1, eyes: 0.4 },
  glider: { ...QUICK, run: 23, top: 6.9, build: WALKS_IN, step: 1.1, knees: 1, bounce: 0.75, lean: 9, elbows: 1.5, swing: 0.85, quiet: 0.5, clasp: 0.24, leap: 0.29, knee: 0.24, load: 0.95, hips: 52, shoulders: 80, away: 12, stride: 1.42, time: 0.19, plant: 0.095, slot: 6, tilt: 24, over: 36, round: 100, fold: 80, kick: 0.62, land: 0.44, fling: 0.48, wide: 1.4, ease: 2.4, long: 0.5, tuck: 0.5, eyes: 0.6 },
  charger: { ...QUICK, run: 17, top: 6.9, build: BURST, step: 0.94, knees: 1.15, bounce: 1.05, lean: 15, elbows: 1.7, swing: 1.25, quiet: 0, clasp: 0, leap: 0.25, knee: 0.18, load: 0.75, hips: 30, shoulders: 52, away: 8, front: 0.62, inside: -0.25, stride: 1.36, time: 0.18, plant: 0.092, closed: -0.1, give: 0.02, whip: 2.1, slot: 12, tilt: 30, over: 40, round: 98, fold: 94, kick: 0.6, land: 0.44, fling: 0.64, pivot: 8, wide: 0.3, long: 0.7, tuck: 0.1, eyes: 0.3 },
  tower: { ...QUICK, run: 16, top: 5.9, build: EVEN, step: 1.04, knees: 0.85, bounce: 0.9, lean: 6, elbows: 1.3, swing: 0.8, quiet: 0.5, leap: 0.3, knee: 0.22, load: 1, hips: 46, shoulders: 72, away: 9, front: 1, inside: 0, stride: 1.26, time: 0.19, plant: 0.1, give: 0, whip: 1.9, slot: 2, tilt: 27, over: 28, round: 88, fold: 62, kick: 0.42, fling: 0.36, pivot: 10, palm: [0, 0, -8], long: 0.2, tuck: 0.9, eyes: 0.7 },
  // as tall, but he comes in at an angle, folds his arms in the gather and sways away from it
  mast: { ...QUICK, run: 18.5, top: 6.4, build: WALKS_IN, step: 1.1, knees: 1.05, bounce: 1, lean: 9, elbows: 1.5, swing: 1, quiet: 0.25, clasp: 0.08, leap: 0.32, knee: 0.32, load: 0.6, hips: 60, shoulders: 92, away: 15, front: 0.92, inside: 0.2, stride: 1.34, time: 0.193, plant: 0.098, give: 0.01, whip: 2.1, drop: 182, slot: 7, tilt: 28, over: 33, round: 102, fold: 78, kick: 0.58, land: 0.44, fling: 0.58, wide: 1.3, palm: [4, 0, -12], long: 0.4, tuck: 0.5, eyes: 0.5 },
  whippy: { ...QUICK, run: 15, top: 6.3, build: JERKY, step: 0.96, patter: 0.35, knees: 1.05, bounce: 1.1, lean: 11, elbows: 1.6, swing: 1.05, quiet: 0.2, clasp: 0.05, leap: 0.28, knee: 0.26, load: 0.6, hips: 62, shoulders: 96, away: 14, front: 0.8, inside: 0.25, stride: 1.38, whip: 2.4, drop: 186, slot: 20, tilt: 20, over: 32, round: 112, fold: 72, kick: 0.55, land: 0.43, fling: 0.7, wide: 1.2, cock: 0.7, flick: 1.05, long: 0.5, tuck: 0.3, eyes: 0.5 },
  // seam and swing
  classic: { ...QUICK, run: 18, top: 6.1, build: WALKS_IN, clasp: 0.2, hips: 74, shoulders: 98, away: 15, front: 1, inside: 0.2, load: 1, closed: 0.06, round: 104, fling: 0.44, long: 0.3, tuck: 0.9, eyes: 0.75 },
  skidder: { ...QUICK, run: 9.5, top: 5.9, build: BURST, step: 0.9, patter: 0.15, knees: 0.85, bounce: 0.6, lean: 13, elbows: 1.65, quiet: 0.2, clasp: 0, leap: 0.21, knee: 0.1, load: 0.7, hips: 44, shoulders: 74, away: 8, front: 0.7, stride: 1.36, time: 0.18, plant: 0.095, give: 0.05, whip: 2.2, slot: 17, tilt: 20, over: 38, round: 102, fold: 82, kick: 0.42, drag: 0.28, fling: 0.4, wide: 0.2, long: 0.2, tuck: 0.6, eyes: 0.6 },
  metronome: { ...QUICK, run: 15, top: 5.6, build: EVEN, step: 1, knees: 0.85, bounce: 0.7, lean: 7, elbows: 1.4, swing: 0.75, quiet: 0.55, clasp: 0.14, leap: 0.24, knee: 0.16, load: 0.9, hips: 60, shoulders: 84, stride: 1.28, slot: 5, tilt: 22, over: 30, fold: 60, kick: 0.36, fling: 0.24, round: 90, long: 0.1, tuck: 0.95, eyes: 0.85 },
  swinger: { ...QUICK, run: 17, top: 5.8, build: EVEN, step: 1.05, knees: 0.95, bounce: 0.9, quiet: 0.45, leap: 0.29, knee: 0.24, load: 0.85, hips: 70, shoulders: 100, away: 14, front: 0.95, inside: 0.3, closed: 0.08, stride: 1.35, slot: 13, tilt: 20, over: 32, round: 110, fold: 68, kick: 0.5, land: 0.43, fling: 0.42, pivot: 26, wide: 1, palm: [12, 6, -26], long: 0.4, tuck: 0.7, eyes: 0.65 },
  bustler: { ...QUICK, run: 14, top: 5.6, build: TROT, step: 0.93, knees: 0.95, bounce: 1.15, lean: 11, elbows: 1.55, swing: 1.15, quiet: 0.1, clasp: 0, leap: 0.22, knee: 0.14, load: 0.55, hips: 40, shoulders: 66, away: 7, front: 0.6, inside: -0.1, stride: 1.26, time: 0.2, give: 0.035, whip: 1.8, slot: 14, tilt: 24, over: 36, round: 90, fold: 72, kick: 0.32, fling: 0.55, long: 0.1, tuck: 0.4, eyes: 0.4 },
  scurrier: { ...QUICK, run: 11.5, top: 5.4, build: BURST, step: 0.88, patter: 0.3, knees: 0.8, bounce: 0.75, lean: 13, elbows: 1.7, swing: 0.9, quiet: 0.3, clasp: 0.15, leap: 0.2, knee: 0.1, load: 0.85, hips: 60, shoulders: 86, away: 9, front: 0.85, inside: 0.15, stride: 1.2, time: 0.195, give: 0.02, whip: 2, slot: 9, tilt: 23, over: 33, round: 98, fold: 62, kick: 0.26, drag: 0.24, fling: 0.38, veer: 0.8, pivot: 20, palm: [8, 5, -10], long: 0.2, tuck: 0.7, eyes: 0.6 },
  trundler: { ...QUICK, run: 10.5, top: 4.7, build: TROT, step: 0.95, patter: 0.2, knees: 0.75, bounce: 0.8, lean: 7, elbows: 1.3, swing: 0.8, quiet: 0.5, clasp: 0.25, leap: 0.22, knee: 0.1, load: 0.7, hips: 52, shoulders: 78, away: 7, front: 0.75, stride: 1.12, time: 0.21, plant: 0.11, give: 0.03, whip: 1.7, slot: 8, tilt: 18, over: 28, round: 82, fold: 50, kick: 0.22, drag: 0.2, fling: 0.18, ease: 1.8, long: 0, tuck: 0.8, eyes: 0.8 },
  hopper: { ...QUICK, run: 12.5, top: 5.1, build: JERKY, step: 1.02, patter: 0.5, knees: 1.1, bounce: 1.35, lean: 8, elbows: 1.25, quiet: 0.35, clasp: 0.3, leap: 0.32, knee: 0.3, load: 0.95, hips: 64, shoulders: 90, away: 12, front: 0.95, stride: 1.18, time: 0.21, plant: 0.105, slot: 6, tilt: 22, over: 28, fold: 58, kick: 0.34, fling: 0.5, ease: 1.9, long: 0.5, tuck: 0.6, eyes: 0.6 },
  skipper: { ...QUICK, run: 14.5, top: 5.4, build: TROT, step: 1.04, knees: 1.2, bounce: 1.55, lean: 5, elbows: 1.45, swing: 1.05, quiet: 0.15, clasp: 0, leap: 0.27, knee: 0.18, load: 0.5, hips: 46, shoulders: 72, away: 8, front: 0.75, inside: -0.05, stride: 1.24, time: 0.2, plant: 0.1, give: 0.03, whip: 1.9, slot: 15, tilt: 21, over: 32, round: 94, fold: 70, kick: 0.42, fling: 0.34, wide: 0.9, ease: 1.9, palm: [10, 4, -16], long: 0.4, tuck: 0.3, eyes: 0.55 },
  // off the fingers
  highpivot: { ...SPINNER, run: 6.4, leap: 0.3, knee: 0.22, bounce: 1.2, hips: 80, shoulders: 106, front: 1, load: 0.95, slot: 5, tilt: 17, pivot: 84, round: 112, land: 0.48, fling: 0.2, long: 0.5, tuck: 0.8, eyes: 0.8 },
  winder: { ...SPINNER, run: 5.6, top: 2.6, build: WALKS_IN, clasp: 0.42, wide: 0.9, leap: 0.23, knee: 0.1, bounce: 0.7, hips: 72, shoulders: 112, away: 13, front: 0.85, inside: 0.3, load: 1.5, time: 0.31, plant: 0.14, whip: 1.9, slot: 14, tilt: 16, over: 17, round: 108, fold: 32, pivot: 66, kick: 0.1, fling: 0.1, land: 0.46, palm: [34, 4, -90], long: 0.2, tuck: 0.9, eyes: 0.75 },
  flat: { ...SPINNER, run: 5.2, top: 3.3, build: TROT, step: 0.95, bounce: 0.6, lean: 7, leap: 0.19, knee: 0.05, load: 0.55, hips: 58, shoulders: 82, away: 5, front: 0.6, stride: 1.08, time: 0.24, plant: 0.115, whip: 1.8, slot: 20, tilt: 14, over: 21, round: 86, fold: 42, pivot: 36, kick: 0.16, fling: 0.22, land: 0.4, long: 0.1, tuck: 0.5, eyes: 0.75 },
  looper: { ...SPINNER, run: 4.8, top: 2.2, build: STROLL, clasp: 0.4, step: 0.95, leap: 0.2, knee: 0.06, hips: 70, shoulders: 94, away: 10, front: 0.9, stride: 0.84, time: 0.31, plant: 0.14, slot: 6, tilt: 13, over: 13, round: 84, fold: 28, pivot: 52, keep: 0.55, long: 0.1, tuck: 0.8, eyes: 0.9 },
  flowing: { ...SPINNER, run: 6.8, top: 2.9, build: STROLL, wide: 1.1, clasp: 0.3, leap: 0.27, knee: 0.16, hips: 84, shoulders: 112, away: 11, front: 1, inside: 0.2, load: 0.9, stride: 1.02, slot: 9, tilt: 18, over: 19, round: 118, fold: 42, pivot: 92, land: 0.48, palm: [36, 4, -90], fling: 0.16, long: 0.4, tuck: 0.7, eyes: 0.7 },
  darter: { ...SPINNER, run: 7.5, top: 3.6, build: TROT, step: 1, knees: 1, bounce: 0.9, lean: 9, elbows: 1.45, swing: 1, quiet: 0.2, clasp: 0, leap: 0.22, knee: 0.1, load: 0.35, hips: 48, shoulders: 76, away: 6, front: 0.7, inside: -0.1, stride: 1.16, time: 0.23, plant: 0.11, whip: 2, drop: 186, slot: 30, tilt: 12, over: 22, rise: -0.1, round: 92, fold: 50, pivot: 30, kick: 0.22, fling: 0.3, land: 0.38, long: 0.2, tuck: 0.3, eyes: 0.7 },
  tidy: { ...SPINNER, run: 5.4, top: 2.5, build: STROLL, step: 0.96, front: 0.8, load: 0.75, slot: 10, tilt: 14, pivot: 44, round: 90, fold: 32 },
  // off the wrist
  rocker: { ...LEGGIE, run: 5.6, top: 2.5, build: WALKS_IN, clasp: 0.35, load: 0.7, hips: 84, shoulders: 120, away: 15, front: 0.95, stride: 0.95, time: 0.31, leap: 0.24, pivot: 86, fold: 42, drop: 160, long: 0.3, tuck: 0.7, eyes: 0.65 },
  bounder: { ...LEGGIE, run: 9, top: 3.8, build: TROT, step: 1.05, knees: 1.2, bounce: 1.4, elbows: 1.45, swing: 1, quiet: 0.2, clasp: 0.05, leap: 0.3, knee: 0.26, load: 0.5, hips: 66, shoulders: 100, front: 1, stride: 1.14, time: 0.25, plant: 0.115, whip: 2, slot: 14, fold: 58, kick: 0.3, fling: 0.44, pivot: 60, land: 0.4, keep: 0.66, long: 0.4, tuck: 0.4, eyes: 0.5 },
  roller: { ...LEGGIE, run: 7, top: 3.2, build: STROLL, slot: 26, tilt: 20, front: 0.8, inside: 0.2, load: 0.35, drop: 182, stride: 1.05, time: 0.27, pivot: 70, wide: 1, long: 0.2, tuck: 0.5, eyes: 0.6 },
  legcutter: { ...LEGGIE, run: 8, top: 3.5, build: TROT, clasp: 0.05, load: 0.45, hips: 62, shoulders: 94, away: 7, front: 0.75, stride: 1.12, time: 0.24, plant: 0.115, whip: 1.9, slot: 12, tilt: 20, over: 24, pivot: 48, round: 100, fold: 55, kick: 0.22, fling: 0.34, land: 0.4, long: 0.2, tuck: 0.5, eyes: 0.6 },
} satisfies Record<string, ActionStyle>;

/** How this bowler bowls. */
export function styleOf(b: BowlerProfile): ActionStyle {
  const own = b.signature ? SIGNATURE_ACTIONS[b.signature] ?? (WAYS as Record<string, ActionStyle>)[b.signature] : undefined;
  if (own) return own;
  if (b.style !== 'pace') return b.style === 'wrist' ? LEGGIE : SPINNER;
  // with nothing said, faster means more of everything
  const q = smooth(120, 146, b.pace);
  return { ...QUICK, run: lerp(13, 21, q), top: lerp(5.2, 6.9, q), stride: lerp(1.22, 1.44, q), fold: lerp(64, 84, q), kick: lerp(0.25, 0.48, q), whip: lerp(1.8, 2.1, q) };
}
/**
 * The same bowler once more. Nobody bowls two balls quite alike: the differences are small, mostly near the
 * middle, and those that belong together go together. One ball he puts more into it, another he falls away from.
 */
export function again(w: ActionStyle, seed: number): ActionStyle {
  const r = mulberry32((seed * 7919 + 13) >>> 0), d = (): number => r() + r() - 1, effort = d(), balance = d(), more = (x: number, by: number): number => x * (1 + by);
  return {
    ...w, step: more(w.step, 0.018 * d()), patter: clamp01(w.patter * (1 + 0.15 * d())), knees: more(w.knees, 0.04 * d() + 0.03 * effort), bounce: more(w.bounce, 0.08 * d()), lean: w.lean + 1.2 * d(), elbows: w.elbows + 0.07 * d(), swing: more(w.swing, 0.08 * d()), quiet: clamp01(w.quiet + 0.06 * d()), wide: w.wide + 0.08 * d(),
    leap: more(w.leap, 0.05 * effort + 0.03 * d()), knee: Math.max(0, w.knee + 0.04 * d() + 0.02 * effort), load: Math.max(0, more(w.load, 0.07 * d())), hips: w.hips + 2.5 * d(), shoulders: w.shoulders + 3 * d(), away: w.away + 1.5 * d(), front: w.front + 0.05 * d(), inside: w.inside + 0.04 * d(), long: clamp01(w.long + 0.05 * d()), tuck: clamp01(w.tuck + 0.06 * d()), eyes: clamp01(w.eyes - 0.05 * balance),
    stride: w.stride + 0.025 * effort + 0.02 * d(), closed: w.closed + 0.015 * d(), give: Math.max(0, w.give + 0.008 * d()), drop: w.drop + 4 * d(), slot: w.slot + d(), tilt: w.tilt + 1.5 * balance, over: w.over + 1.5 * d(),
    round: w.round + 3 * effort + 4 * d(), fold: w.fold + 5 * effort + 4 * d(), kick: more(w.kick, 0.14 * effort + 0.1 * d()), drag: more(w.drag, 0.15 * d()), fling: clamp01(w.fling + 0.1 * effort + 0.08 * d()), veer: more(w.veer, 0.3 * balance), pivot: w.pivot + 6 * d(), land: w.land + 0.02 * d(), keep: w.keep + 0.02 * effort, ease: w.ease + 0.12 * effort, brace: w.brace + 0.015 * d(),
  };
}
/** The times and distances that follow from it. */
export function approachOf(w: ActionStyle): Approach {
  let sum = 0;
  for (let i = 0; i < 200; i++) sum += ease1(w.build, (i + 0.5) / 200);
  return { length: w.run, speed: w.top, ease: sum / 200, leap: 0.06 + 0.66 * w.leap, delivery: w.time, plant: w.plant, rise: w.rise, reach: w.reach, wide: w.crease };
}
