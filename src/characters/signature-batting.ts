// How named batters of the Test elevens stand, move and play. Each is a way of batting described in numbers: feet, hands,
// the lift of the bat, the first movement, the strokes he looks for and how he ends them. Faces and kit are the game's own.
// The keys are the `signature` of a player in gameplay/nations.ts; whoever has none gets a style from styleOf().
import { DEG, hashString } from '../core/math.ts';
import { GRIPS, STANCES, WAITS, techniqueOf } from './batting-style.ts';
import type { BattingStyle, FinishId, Flair, Hands, LeaveStyle, Lift, Manner, Shape, StanceStyle, Technique, Touch, Wait, Way } from './batting-style.ts';
import type { Form, StrokeKind } from '../physics/cricket-swing.ts';

export interface SignatureBatting extends Omit<BattingStyle, 'seed'> {
  /** what a stroke is worth to him beyond the runs it brings, about -0.5..0.5 of a run */ likes?: Partial<Record<StrokeKind, number>>;
  /** the same for letting the ball go */ leaves?: number;
  /** how readily he turns a straight ball to leg, 0..1 */ toLeg?: number;
  /** how often he comes down the pitch to spin, 1 for most; and to pace */ charge?: number; chargePace?: number;
  /** how ready he is, in a short game with runs wanted, to throw the book away and go walking about his crease, 0..1 */ bold?: number;
}

const like = (id: string, o: Partial<StanceStyle> = {}): StanceStyle => { const s = STANCES.find((q) => q.id === id); if (!s) throw new Error(`no stance ${id}`); return { ...s, ...o }; };
/** How he waits once the bowler is on his way: one of the usual ways, with what is his own about it. */
const waits = (id: keyof typeof WAITS, o: Partial<Wait> = {}): Wait => ({ ...WAITS[id], ...o });
interface Extra { manner?: Manner; likes?: SignatureBatting['likes']; ends?: Partial<Record<FinishId, number>>; leaves?: number; leave?: LeaveStyle; toLeg?: number; charge?: number; chargePace?: number; bold?: number; touch?: readonly Touch[] }
const flair = (correct: number, power: number, wrist: number): Flair => ({ correct, power, wrist });
const batter = (stance: StanceStyle, f: Flair, lean: boolean, x: Extra = {}): SignatureBatting => ({ stance, flair: f, lean, ...x });

const PLAYERS: Readonly<Record<string, SignatureBatting>> = {
  // ---- India
  // a touch open with a wide base, head dead still, hands cocked by the back hip; a press and a long stride right to the ball,
  // front knee well bent, wrists rolling over the ball at the last and the bat round in front of his left shoulder
  khurana: batter(like('classical', { gap: 0.52, open: 0.05, yaw: -1.16, twist: 0.04, toe: -1.05, hip: 0.892, sit: 0.055, lean: 0.396, weight: 0.53, taps: 2, grip: [0.24, -0.21, -0.23], axis: [0.11, -0.62, 0.78], wave: 0.018, tempo: 9.5, trigger: 'press', wait: waits('half', { up: 1.55, grip: [0.24, -0.16, -0.4], axis: [0.13, -0.76, 0.62], rise: 0.62, pump: [0.13, 0.95], bob: 0.012 }) }), flair(0.75, 0.45, 0.6), false,
    { manner: { reach: 0.1, tall: -0.09, turn: 0.08 }, likes: { jab: 0.14, coverdrive: 0.3, flick: 0.2, ondrive: 0.1, punch: 0.1, defence: 0.08, sweep: -0.35, reversesweep: -0.6, scoop: -0.6, latecut: -0.1 }, ends: { wrap: 3, high: 0.4, whip: 1.1 }, leave: 'shoulder', touch: ['helmet'] }),
  // upright, feet close, nothing moves but the hands; lets it come and plays under his eyes
  nambiar: batter(like('tall', { gap: 0.36, yaw: -1.38, hip: 0.94, sit: 0.022, lean: 0.245, taps: 1, grip: [0.24, -0.15, -0.30], axis: [0.07, -0.6, 0.79], wave: 0.006, trigger: 'back-and-across', shuffle: 0.7, wait: waits('half', { up: 1.75, axis: [0.1, -0.6, 0.8], rise: 0.9, pump: [0.02, 1.4], bob: 0.001 }) }), flair(1, 0.2, 0.35), true,
    { manner: { tall: 0.06, reach: -0.03, turn: -0.12 }, likes: { jab: 0.1, cut: 0.16, latecut: 0.16, steer: 0.12, coverdrive: 0.1, defence: 0.05, backdefence: 0.06, slog: -0.3, reversesweep: -0.3 }, ends: { poised: 3, check: 0.6, high: 0.5 }, leaves: 0.22, leave: 'under' }),
  // low and wide with the bat up, ready to go down the pitch, across his stumps or on to one knee
  thakkar: batter(like('hitter', { gap: 0.62, open: 0.1, yaw: -1.12, hip: 0.831, sit: 0.065, lean: 0.403, grip: [0.23, -0.23, -0.2], axis: [0.13, -0.58, 0.78], wave: 0.045, tempo: 8, trigger: 'still', taps: 1, wait: waits('loose', { up: 1.9, rise: 0.3, pump: [0.3, 0.7], bob: 0.022, rock: 0.03 }), early: 0.04 }), flair(0.3, 1, 1), false,
    { manner: { tall: -0.03, fall: 0.2, turn: 0.14 }, likes: { reverseramp: 0.2, switchhit: 0.12, scoop: 0.42, paddle: 0.3, slogsweep: 0.32, reversesweep: 0.18, pickup: 0.22, slog: 0.2, pull: 0.16, loft: 0.14, cut: 0.1 }, ends: { onehand: 2.2, helicopter: 0.6, sweepover: 0.8 }, leaves: -0.12, charge: 2.6, chargePace: 0.16, bold: 0.5, touch: ['helmet', 'thigh'] }),
  // all the time in the world: relaxed, bat hanging loose, swivels into the pull
  deshmukh: batter(like('tall', { gap: 0.44, open: 0.06, yaw: -1.24, hip: 0.919, sit: 0.04, taps: 1, grip: [0.23, -0.20, -0.24], axis: [0.14, -0.50, 0.81], wave: 0.03, tempo: 5, trigger: 'still', wait: waits('level', { up: 1.6, axis: [0.17, -0.97, 0.06], rise: 1, pump: [0.06, 0.8], bob: 0.007 }) }), flair(0.6, 0.7, 0.45), true,
    { bold: 0.12, likes: { frontpull: 0.34, pull: 0.36, hook: 0.3, loft: 0.1, coverdrive: 0.12, ondrive: 0.08, sweep: 0.05 }, ends: { swivel: 0.9, high: 0.4 }, charge: 1.4 }),
  // tall and still, drives on the up; the pull is a jab with short arms
  mehra: batter(like('tall', { gap: 0.38, open: 0.03, hip: 0.937, lean: 0.31, grip: [0.24, -0.19, -0.24], axis: [0.07, -0.44, 0.84], wave: 0.012, trigger: 'press', taps: 1, wait: waits('half', { up: 2.35, grip: [0.24, -0.15, -0.4], axis: [0.1, -0.64, 0.84], rise: 0.95, pump: [0.012, 1.6], bob: 0.001 }) }), flair(0.95, 0.35, 0.3), true,
    { likes: { jab: 0.4, drive: 0.16, punch: 0.24, coverdrive: 0.14, pull: 0.2, ondrive: 0.12 }, ends: { check: 0.7, high: 0.8, pulldown: 1.2 }, leaves: 0.03 }),
  tandon: batter(like('open', { gap: 0.52, open: 0.1, yaw: -1.16, hip: 0.891, sit: 0.055, grip: [0.23, -0.25, -0.18], axis: [0.10, -0.42, 0.84], trigger: 'back-and-across', taps: 1, wait: waits('high', { up: 2.1, axis: [0.12, -0.6, 0.78], rise: 0.5, pump: [0.16, 0.7], bob: 0.014 }) }), flair(0.5, 0.85, 0.5), false,
    { likes: { switchhit: 0.1, frontpull: 0.14, coverdrive: 0.18, squaredrive: 0.2, cut: 0.16, uppercut: 0.2, slogsweep: 0.16, loft: 0.12, reversesweep: 0.1 }, ends: { slash: 0.7, over: 0.5 }, charge: 1.6 }),
  vora: batter(like('classical', { gap: 0.44, hip: 0.896, taps: 2, axis: [0.14, -0.64, 0.75], trigger: 'press' }), flair(0.7, 0.55, 0.5), true, { likes: { defence: 0.06, flick: 0.1, cut: 0.1, loft: 0.06 }, ends: { onehand: 0.4 }, leaves: 0.06, charge: 1.3 }),
  iyengar: batter(like('tall', { hip: 0.94, axis: [0.13, -0.70, 0.73], taps: 1 }), flair(0.9, 0.3, 0.4), true, { likes: { drive: 0.1, flick: 0.1, backdefence: 0.05 }, ends: { high: 0.5 }, leaves: 0.06 }),
  ansari: batter(like('hitter'), flair(0.2, 0.9, 0.3), true, { likes: { loft: 0.2, slog: 0.3, pull: 0.1 }, charge: 1.3 }),
  qureshi: batter(like('crouched', { trigger: 'still' }), flair(0.3, 0.5, 0.4), true, { likes: { slog: 0.15 } }),
  kapadia: batter(like('open', { open: 0.12, trigger: 'still' }), flair(0.3, 0.6, 0.5), true, { likes: { slog: 0.12, pull: 0.12 }, ends: { helicopter: 0.4 } }),

  // ---- Australia
  // bat towards gully, a walk right across the stumps, and the straight ball goes to leg; never stands still between balls
  weir: batter(like('shuffler', { gap: 0.38, open: 0, yaw: -1.2, hip: 0.868, sit: 0.055, lean: 0.432, inside: 0.12, taps: 2, grip: [0.27, -0.16, -0.17], axis: [0.42, -0.72, 0.62], face: [0.72, 0.3, 0.6], wave: 0.03, tempo: 11, trigger: 'back-and-across', shuffle: 2.2, wait: waits('pump', { up: 1.2, grip: [0.27, -0.14, -0.38], axis: [0.4, -0.84, 0.36], rise: 0.45, pump: [0.3, 0.42], bob: 0.016, rock: 0.012 }), early: 0.2 }), flair(0.65, 0.35, 0.8), false,
    { manner: { turn: 0.24, tall: -0.01 }, likes: { flick: 0.2, ondrive: 0.2, glance: 0.16, pull: 0.08, punch: 0.1, coverdrive: 0.06, defence: 0.12, backdefence: 0.1, scoop: -0.3 }, ends: { roll: 1.1, whip: 0.6, check: 0.5 }, leaves: 0.05, leave: 'flourish', toLeg: 0.7, touch: ['pad', 'thigh', 'helmet'] }),
  // stays beside the ball with a wide, open base and the bat up: anything with width is thrown at
  tanner: batter(like('open', { gap: 0.6, open: 0.16, yaw: -1.04, hip: 0.892, sit: 0.045, lean: 0.302, weight: 0.45, grip: [0.22, -0.28, -0.12], axis: [0.08, -0.46, 0.85], wave: 0.024, tempo: 6, trigger: 'deep', taps: 1, wait: waits('loose', { up: 1.9, grip: [0.22, -0.24, -0.26], axis: [0.09, -0.6, 0.78], rise: 0.7, pump: [0.17, 0.75], rock: 0.026 }) }), flair(0.25, 1, 0.45), false,
    { manner: { reach: -0.05, tall: 0.02, turn: 0.16, fall: 0.06 }, bold: 0.35, likes: { swat: 0.16, frontpull: 0.16, cut: 0.36, squaredrive: 0.34, uppercut: 0.3, pull: 0.2, slog: 0.12, pickup: 0.14, loft: 0.1, defence: -0.05 }, ends: { slash: 1.6, over: 0.6, sweepover: 0.5 }, leaves: -0.1, charge: 1.5 }),
  fenn: batter(like('crouched', { gap: 0.4, hip: 0.891, lean: 0.432, inside: 0.05, taps: 2, axis: [0.18, -0.90, 0.54], tempo: 10, trigger: 'back-and-across', shuffle: 1.45, wait: waits('low', { up: 0.95, axis: [0.2, -0.95, -0.06], rise: 0.25, pump: [0.26, 0.45], bob: 0.014 }), early: 0.12 }), flair(0.85, 0.25, 0.5), false,
    { likes: { flick: 0.2, latecut: 0.16, drive: 0.1, cut: 0.1, steer: 0.1 }, ends: { check: 0.6, roll: 0.4 }, leaves: 0.16, leave: 'flourish', toLeg: 0.35, touch: ['pad', 'helmet'] }),
  kazmi: batter(like('deep', { gap: 0.42, hip: 0.914, sit: 0.04, taps: 1, grip: [0.23, -0.18, -0.27], axis: [0.17, -0.66, 0.73], wave: 0.018, tempo: 5, wait: waits('level', { up: 1.05, axis: [0.18, -0.9, 0.3], rise: 0.6, pump: [0.1, 1.2], bob: 0.005 }) }), flair(0.8, 0.3, 0.6), true,
    { likes: { pull: 0.18, flick: 0.2, cut: 0.12, reversesweep: 0.24, sweep: 0.14, latecut: 0.1 }, ends: { swivel: 0.4, roll: 0.4 }, leaves: 0.12, leave: 'under' }),
  marlow: batter(like('tall', { gap: 0.44, hip: 0.941, sit: 0.028, axis: [0.08, -0.40, 0.85] }), flair(0.8, 0.6, 0.2), true, { likes: { drive: 0.18, punch: 0.18, pull: 0.12, coverdrive: 0.1 }, ends: { high: 0.7 }, leaves: 0.04 }),
  brannigan: batter(like('hitter', { gap: 0.56, hip: 0.901 }), flair(0.45, 1, 0.15), true, { likes: { swat: 0.24, frontpull: 0.2, drive: 0.14, loft: 0.22, pull: 0.26, punch: 0.1 }, ends: { over: 0.8, high: 0.5 }, charge: 1.4 }),
  // holds the very end of it, picks it up high and swings through the line from the first ball; width goes square, length goes straight
  fairley: batter(like('hitter', { gap: 0.48, open: 0.04, yaw: -1.22, hip: 0.926, sit: 0.034, lean: 0.29, weight: 0.48, taps: 2, grip: [0.22, -0.2, -0.24], axis: [0.12, -0.52, 0.82], wave: 0.02, tempo: 7, trigger: 'press', wait: waits('half', { up: 0.95, axis: [0.14, -0.78, 0.55], rise: 0.8, pump: [0.16, 0.6], bob: 0.01 }) }), flair(0.6, 1, 0.4), false,
    { manner: { tall: 0.04, reach: 0.04, turn: 0.08 }, bold: 0.35, likes: { cut: 0.36, squaredrive: 0.34, loft: 0.34, drive: 0.24, pull: 0.3, frontpull: 0.2, coverdrive: 0.14, uppercut: 0.24, slogsweep: 0.26, sweep: 0.14, insideout: 0.18, swat: 0.12, defence: -0.1 }, leaves: -0.16, charge: 2, touch: ['helmet', 'pad'] }),
  hargrave: batter(like('classical', { hip: 0.922 }), flair(0.7, 0.6, 0.2), true, { likes: { drive: 0.12, pull: 0.12, loft: 0.08 }, ends: { high: 0.4 } }),
  keogh: batter(like('hitter', { gap: 0.52, hip: 0.909 }), flair(0.35, 0.95, 0.25), true, { likes: { loft: 0.18, slog: 0.2, drive: 0.12 }, ends: { over: 0.7 } }),
  cutler: batter(like('crouched'), flair(0.4, 0.5, 0.4), true, { likes: { sweep: 0.2, slog: 0.1 } }),
  lockhart: batter(like('tall', { taps: 1 }), flair(0.7, 0.3, 0.2), true, { likes: { defence: 0.1 } }),

  // ---- England
  // knees hardly bent, bat waiting off the ground; three strokes and no hurry: the cut, the pull and the clip off his hip, the rest he leaves
  wyndham: batter(like('tall', { gap: 0.4, open: 0.03, yaw: -1.28, hip: 0.945, sit: 0.02, lean: 0.33, weight: 0.46, taps: 1, grip: [0.24, -0.16, -0.24], axis: [0.2, -0.62, 0.72], wave: 0.01, tempo: 6, trigger: 'back-and-across', shuffle: 0.9, wait: waits('level', { up: 1.25, axis: [0.22, -0.9, -0.2], rise: 0.95, pump: [0.18, 0.6], bob: 0.003 }) }), flair(0.85, 0.3, 0.4), true,
    { manner: { reach: -0.06, tall: 0.02 }, likes: { cut: 0.42, pull: 0.42, glance: 0.3, flick: 0.32, backdefence: 0.12, defence: 0.08, steer: 0.08, punch: 0.06, ondrive: 0.06, coverdrive: -0.14, loft: -0.5, slog: -0.8, scoop: -1, reversesweep: -0.6, uppercut: -0.3 }, leaves: 0.34, leave: 'high', touch: ['pad'] }),
  dunmore: batter(like('crouched', { gap: 0.46, taps: 1, trigger: 'still', wait: waits('level', { up: 1.2, axis: [0.16, -0.9, 0.26], rise: 0.2, pump: [0.12, 0.6], bob: 0.012 }) }), flair(0.35, 0.6, 0.6), false, { bold: 0.3, likes: { cut: 0.36, sweep: 0.34, reversesweep: 0.3, squaredrive: 0.18, pull: 0.12 }, ends: { cutdown: 0.6 }, leaves: -0.55 }),
  ashdown: batter(like('crouched', { gap: 0.42, taps: 2, tempo: 11, wave: 0.02, wait: waits('pump', { up: 1.35, rise: 0.4, pump: [0.24, 0.44], bob: 0.014 }) }), flair(0.7, 0.4, 0.55), false, { likes: { punch: 0.2, cut: 0.18, latecut: 0.14, reversesweep: 0.12 }, leaves: -0.06, touch: ['thigh'] }),
  // hands high and late; opens the face to third, sweeps whatever spins
  prescott: batter(like('classical', { gap: 0.42, hip: 0.919, sit: 0.04, lean: 0.331, taps: 2, grip: [0.24, -0.2, -0.2], axis: [0.13, -0.56, 0.81], wave: 0.016, trigger: 'back-and-across', wait: waits('pump', { up: 2, grip: [0.24, -0.16, -0.38], axis: [0.13, -0.88, 0.44], rise: 1, pump: [0.46, 0.56], bob: 0.007 }) }), flair(0.9, 0.25, 0.65), false,
    { manner: { tall: 0.015, turn: -0.04 }, likes: { reverseramp: 0.34, latecut: 0.24, steer: 0.14, sweep: 0.26, punch: 0.2, flick: 0.18, reversesweep: 0.12, scoop: 0.12, loft: -0.1 }, ends: { dab: 0.3, check: 0.7, roll: 0.4 }, toLeg: 0.15 }),
  radley: batter(like('hitter', { gap: 0.5, open: 0.04, hip: 0.901, axis: [0.08, -0.48, 0.83], wave: 0.01, taps: 1, wait: waits('high', { up: 1.9, axis: [0.1, -0.62, 0.78], rise: 0.75, pump: [0.14, 1.05], bob: 0.01 }) }), flair(0.55, 0.95, 0.3), false, { bold: 0.35, likes: { swat: 0.22, reverseramp: 0.12, insideout: 0.26, loft: 0.2, punch: 0.18, pull: 0.2, coverdrive: 0.12, scoop: 0.12 }, ends: { over: 0.7, high: 0.3 }, leaves: -0.12, charge: 1.6, chargePace: 0.06 }),
  // upright and broad, bat high, then everything into it
  garrick: batter(like('hitter', { gap: 0.52, open: 0.02, yaw: -1.24, hip: 0.914, sit: 0.035, lean: 0.288, grip: [0.22, -0.23, -0.16], axis: [0.1, -0.46, 0.86], wave: 0.02, trigger: 'press', taps: 1, wait: waits('high', { up: 2, axis: [0.1, -0.48, 0.87], rise: 0.8, pump: [0.05, 1.2], bob: 0.006 }) }), flair(0.6, 1, 0.4), false, { manner: { tall: 0.03, reach: 0.03, turn: 0.12 }, bold: 0.2, likes: { switchhit: 0.24, slogsweep: 0.34, reversesweep: 0.24, pull: 0.2, coverdrive: 0.14, loft: 0.1 }, ends: { over: 0.8, sweepover: 0.6 }, charge: 1.4 }),
  fenwick: batter(like('hitter', { gap: 0.5 }), flair(0.45, 0.95, 0.3), true, { likes: { swat: 0.16, pull: 0.28, loft: 0.22, slogsweep: 0.16 }, ends: { over: 0.6, swivel: 0.4 }, charge: 1.5 }),
  copley: batter(like('classical'), flair(0.95, 0.35, 0.2), true, { likes: { drive: 0.18, coverdrive: 0.18 }, ends: { high: 0.7 }, leaves: 0.05 }),
  tarrant: batter(like('tall'), flair(0.5, 0.7, 0.2), true, { likes: { drive: 0.14, loft: 0.12 } }),
  winter: batter(like('hitter', { hip: 0.922 }), flair(0.35, 0.9, 0.5), true, { likes: { loft: 0.18, pull: 0.12 }, ends: { onehand: 0.4 } }),
  mirza: batter(like('tall', { taps: 1 }), flair(0.5, 0.3, 0.2), true, { likes: { defence: 0.08 } }),

  // ---- South Africa
  lategan: batter(like('tall', { gap: 0.4, hip: 0.932, axis: [0.08, -0.48, 0.83], taps: 1 }), flair(1, 0.55, 0.25), true, { likes: { coverdrive: 0.26, drive: 0.22, pull: 0.14, punch: 0.1 }, ends: { high: 1.1 } }),
  holloway: batter(like('deep', { gap: 0.5 }), flair(0.55, 0.75, 0.3), true, { likes: { pull: 0.26, cut: 0.22, pickup: 0.12 }, ends: { pull: 0.4 } }),
  // upright and square-shouldered, everything in line and nothing wasted: the head goes to the ball, the elbow stays up, the bat comes straight
  steenkamp: batter(like('classical', { gap: 0.43, open: 0.01, yaw: -1.34, hip: 0.914, sit: 0.038, lean: 0.35, weight: 0.5, taps: 2, grip: [0.25, -0.16, -0.29], axis: [0.13, -0.66, 0.72], wave: 0.008, tempo: 6, trigger: 'back-and-across', shuffle: 0.8, wait: waits('level', { up: 0.75, axis: [0.13, -0.92, -0.22], rise: 0.55, pump: [0.04, 1.2] }) }), flair(1, 0.45, 0.3), false,
    { manner: { reach: 0.06, tall: 0.02, turn: -0.06 }, likes: { coverdrive: 0.36, drive: 0.26, ondrive: 0.1, cut: 0.14, pull: 0.2, punch: 0.14, defence: 0.1, backdefence: 0.1, sweep: 0.08, slog: -0.4, scoop: -0.9, reversesweep: -0.7 }, leaves: 0.2, leave: 'high', touch: ['helmet', 'pad'] }),
  mabena: batter(like('crouched', { gap: 0.44, hip: 0.891, axis: [0.15, -0.76, 0.68], taps: 2 }), flair(0.8, 0.3, 0.45), false, { likes: { cut: 0.2, pull: 0.18, latecut: 0.14, flick: 0.12 }, leaves: 0.12, leave: 'under' }),
  // quiet until the bowler jumps, then he is somewhere else: outside off on one knee, or a yard to leg with the off side open. The head
  // is still again before the ball is there, and the hands are the fastest in the game
  cilliers: batter(like('hitter', { gap: 0.5, open: 0.05, yaw: -1.2, twist: 0.02, hip: 0.908, sit: 0.045, lean: 0.33, weight: 0.5, taps: 2, grip: [0.23, -0.21, -0.2], axis: [0.12, -0.5, 0.84], wave: 0.022, tempo: 8, trigger: 'press', wait: waits('half', { up: 1, axis: [0.13, -0.8, 0.5], rise: 0.6, pump: [0.24, 0.5], bob: 0.015, rock: 0.012 }) }), flair(0.7, 1, 0.8), false,
    { manner: { reach: 0.03, turn: 0.1, fall: 0.04 }, bold: 1, likes: { scoop: 0.5, reverseramp: 0.36, reversesweep: 0.34, slogsweep: 0.5, pickup: 0.46, paddle: 0.24, sweep: 0.2, insideout: 0.42, loft: 0.34, swat: 0.26, frontpull: 0.3, pull: 0.32, hook: 0.16, coverdrive: 0.2, drive: 0.16, squaredrive: 0.18, cut: 0.16, flick: 0.18, switchhit: 0.1 }, leaves: -0.06, charge: 1.8, chargePace: 0.14, touch: ['helmet', 'thigh'] }),
  croft: batter(like('open'), flair(0.6, 0.45, 0.65), true, { likes: { squaredrive: 0.22, cut: 0.18, flick: 0.2, punch: 0.1 }, ends: { whip: 0.5 } }),
  marais: batter(like('crouched', { gap: 0.44, taps: 1 }), flair(0.55, 0.4, 0.6), false, { likes: { sweep: 0.36, slogsweep: 0.12, reversesweep: 0.14, cut: 0.12 } }),
  botma: batter(like('hitter', { hip: 0.935 }), flair(0.35, 0.95, 0.3), true, { likes: { loft: 0.2, pull: 0.18 }, ends: { over: 0.6 } }),
  naidoo: batter(like('hitter', { gap: 0.5 }), flair(0.4, 0.8, 0.4), true, { likes: { slog: 0.22, cut: 0.14, loft: 0.14 } }),
  molefe: batter(like('classical'), flair(0.4, 0.7, 0.3), true, { likes: { drive: 0.12, loft: 0.12 } }),
  zondi: batter(like('tall'), flair(0.3, 0.5, 0.2), true, { likes: { slog: 0.12 } }),

  // ---- New Zealand
  calder: batter(like('crouched', { gap: 0.44, hip: 0.896, axis: [0.17, -0.80, 0.64] }), flair(0.85, 0.25, 0.5), true, { likes: { flick: 0.24, sweep: 0.3, cut: 0.1 }, leaves: 0.14, leave: 'under' }),
  loxley: batter(like('tall', { hip: 0.935, taps: 1, wave: 0.006 }), flair(0.9, 0.3, 0.45), true, { likes: { drive: 0.16, sweep: 0.16, reversesweep: 0.16, flick: 0.14 }, ends: { check: 0.7 }, leaves: 0.08 }),
  // hands low and close, meets it under his nose, the bat hardly goes past the ball
  harrow: batter(like('classical', { gap: 0.38, yaw: -1.32, hip: 0.897, sit: 0.045, lean: 0.403, taps: 2, grip: [0.26, -0.11, -0.33], axis: [0.08, -0.68, 0.73], wave: 0.006, trigger: 'press', wait: waits('low', { up: 0.58, grip: [0.26, -0.08, -0.47], axis: [0.1, -0.8, -0.5], rise: 0.2, pump: [0.05, 0.6, 0.3], bob: 0.002 }) }), flair(1, 0.1, 0.5), true,
    { manner: { tall: -0.025, reach: 0.01, turn: -0.1 }, likes: { jab: 0.12, steer: 0.16, latecut: 0.24, punch: 0.26, glance: 0.18, flick: 0.12, backdefence: 0.08, loft: -0.15, slog: -0.4 }, ends: { check: 1.3, push: 0.6, dab: 0.3 }, leaves: 0.12, leave: 'under' }),
  bhandari: batter(like('tall', { gap: 0.42, open: 0.05, axis: [0.10, -0.48, 0.83] }), flair(0.8, 0.55, 0.6), false, { likes: { coverdrive: 0.24, punch: 0.18, flick: 0.18, pull: 0.12 }, ends: { high: 0.5, whip: 0.3 }, charge: 1.3 }),
  pryce: batter(like('hitter', { gap: 0.44, hip: 0.923, axis: [0.10, -0.42, 0.84] }), flair(0.65, 0.8, 0.25), true, { likes: { loft: 0.24, drive: 0.18, pull: 0.1 }, ends: { high: 0.6 }, charge: 2.4, chargePace: 0.1 }),
  tully: batter(like('classical', { gap: 0.44, hip: 0.896 }), flair(0.65, 0.5, 0.35), true, { likes: { cut: 0.24, pull: 0.24, sweep: 0.1 } }),
  maddox: batter(like('hitter', { gap: 0.58, hip: 0.878 }), flair(0.3, 1, 0.5), false, { likes: { switchhit: 0.14, swat: 0.2, cut: 0.34, squaredrive: 0.18, slog: 0.16, pull: 0.14 }, ends: { slash: 1.0, helicopter: 0.5 }, charge: 1.3 }),
  beckwith: batter(like('classical', { taps: 1 }), flair(0.7, 0.5, 0.4), true, { likes: { ondrive: 0.12, slogsweep: 0.14, flick: 0.1 } }),
  holt: batter(like('hitter'), flair(0.35, 0.9, 0.2), true, { likes: { loft: 0.24, slog: 0.2 } }),
  drummond: batter(like('tall', { hip: 0.949 }), flair(0.5, 0.8, 0.2), true, { likes: { drive: 0.16, loft: 0.12 } }),
  mccrae: batter(like('tall', { taps: 1 }), flair(0.4, 0.3, 0.2), true, { likes: { defence: 0.08 } }),

  // ---- All-time greats
  // small, still and side-on, both hands low on a heavy bat, head over the ball: it comes down straight and stops straight
  gokhale: batter(like('classical', { gap: 0.42, open: 0.01, yaw: -1.36, hip: 0.893, sit: 0.052, lean: 0.425, weight: 0.5, taps: 2, grip: [0.25, -0.1, -0.36], axis: [0.07, -0.86, 0.36], wave: 0.006, tempo: 7, trigger: 'back-and-across', shuffle: 0.8, wait: waits('low', { up: 0.62, grip: [0.26, -0.08, -0.45], axis: [0.09, -0.86, -0.4], rise: 0.22, pump: [0.06, 0.6, 0.3], bob: 0.003 }) }), flair(1, 0.35, 0.5), false,
    { manner: { tall: -0.02, reach: 0.02, turn: -0.12 }, likes: { frontpull: 0.12, drive: 0.34, coverdrive: 0.2, ondrive: 0.16, flick: 0.18, punch: 0.2, uppercut: 0.26, paddle: 0.26, latecut: 0.12, cut: 0.08, sweep: 0.06, slog: -0.3, scoop: -0.8, reversesweep: -0.5 }, leaves: 0.06, leave: 'high', charge: 1.4, touch: ['pad', 'thigh'] }),
  // hardly a step to anything: head still, eyes on it, and hands that go after whatever is wide
  dhariwal: batter(like('classical', { gap: 0.44, open: 0.05, yaw: -1.2, hip: 0.918, sit: 0.035, lean: 0.31, weight: 0.47, taps: 1, grip: [0.24, -0.17, -0.26], axis: [0.24, -0.66, 0.68], wave: 0.014, tempo: 6, trigger: 'still', wait: waits('level', { up: 1.1, axis: [0.24, -0.94, 0.02], rise: 0.7, pump: [0.05, 1.3], bob: 0.003 }) }), flair(0.45, 0.95, 0.6), true,
    { manner: { reach: -0.12, tall: 0.03, fall: 0.03 }, bold: 0.25, likes: { swat: 0.1, cut: 0.4, squaredrive: 0.42, uppercut: 0.42, coverdrive: 0.14, loft: 0.28, insideout: 0.3, slogsweep: 0.16, drive: 0.08, defence: -0.12, backdefence: -0.12, sweep: -0.2 }, leaves: -0.4, charge: 2.2 }),
  // low over the ball and in no hurry: the bat comes round from gully and the whole length of it follows the ball
  shenoy: batter(like('classical', { gap: 0.44, yaw: -1.36, hip: 0.887, sit: 0.055, lean: 0.42, taps: 2, grip: [0.25, -0.14, -0.31], axis: [0.24, -0.74, 0.58], wave: 0.008, tempo: 7, trigger: 'back-and-across', wait: waits('level', { up: 0.85, axis: [0.24, -0.92, 0.06], rise: 0.35, pump: [0.08, 0.7], bob: 0.005 }) }), flair(1, 0.15, 0.6), false,
    { manner: { tall: -0.05, reach: 0.08, turn: -0.04 }, likes: { defence: 0.16, backdefence: 0.12, coverdrive: 0.24, ondrive: 0.18, flick: 0.24, cut: 0.08, pull: 0.1, latecut: 0.06, loft: -0.35, slog: -0.8, scoop: -1, reversesweep: -0.8, uppercut: -0.3 }, leaves: 0.28, leave: 'high', touch: ['helmet', 'pad'] }),
  // on the front foot before it is bowled, and still back in time to roll the short one along the ground through mid-wicket
  kirwan: batter(like('crouched', { gap: 0.5, open: 0.02, yaw: -1.26, hip: 0.882, sit: 0.06, lean: 0.42, weight: 0.53, taps: 2, grip: [0.24, -0.18, -0.27], axis: [0.26, -0.7, 0.68], wave: 0.016, tempo: 9, trigger: 'press', wait: waits('pump', { up: 1.15, axis: [0.26, -0.92, 0.12], rise: 0.4, pump: [0.28, 0.6], bob: 0.012 }), early: 0.08 }), flair(0.8, 0.6, 0.45), false,
    { manner: { reach: 0.06, tall: -0.02, turn: 0.06 }, likes: { frontpull: 0.36, pull: 0.55, hook: 0.42, drive: 0.24, coverdrive: 0.14, ondrive: 0.1, cut: 0.08, flick: 0.08, sweep: -0.1 }, leaves: 0.02, charge: 1.6, touch: ['pad', 'helmet'] }),
  // a tall elbow over a bent knee
  wijeratne: batter(like('classical', { gap: 0.46, open: 0.02, yaw: -1.3, hip: 0.91, sit: 0.042, lean: 0.35, taps: 1, grip: [0.24, -0.17, -0.27], axis: [0.18, -0.66, 0.7], wave: 0.012, tempo: 6, trigger: 'back-and-across', wait: waits('level', { up: 1, axis: [0.18, -0.86, 0.34], rise: 0.65, pump: [0.07, 1], bob: 0.004 }) }), flair(1, 0.4, 0.45), true,
    { manner: { reach: 0.12 }, likes: { coverdrive: 0.45, squaredrive: 0.2, cut: 0.26, flick: 0.18, sweep: 0.2, pull: 0.14, latecut: 0.1, slog: -0.3 }, leaves: 0.14, leave: 'high' }),
  // upright, loose, the bat higher than anybody's and all of it used
  grewal: batter(like('hitter', { gap: 0.5, open: 0.05, yaw: -1.18, hip: 0.925, sit: 0.03, lean: 0.27, weight: 0.47, grip: [0.21, -0.24, -0.12], axis: [0.1, -0.4, 0.9], wave: 0.036, tempo: 6, trigger: 'still', taps: 1, wait: waits('high', { up: 2, axis: [0.12, -0.52, 0.85], rise: 0.95, pump: [0.28, 0.9], bob: 0.01, rock: 0.02 }) }), flair(0.55, 1, 0.5), true,
    { manner: { tall: 0.05, reach: -0.04, turn: 0.12 }, bold: 0.3, likes: { swat: 0.14, frontpull: 0.24, loft: 0.4, pickup: 0.4, slog: 0.2, coverdrive: 0.2, pull: 0.26, punch: 0.14, insideout: 0.16, flick: 0.12, sweep: -0.1 }, leaves: -0.08, charge: 1.8 }),
  // never the same twice: low, busy, hands apart, the bat turned over as the mood takes him
  hollis: batter(like('hitter', { gap: 0.58, open: 0.12, yaw: -1.08, hip: 0.862, sit: 0.06, lean: 0.36, grip: [0.23, -0.22, -0.18], axis: [0.2, -0.54, 0.8], wave: 0.05, tempo: 10, trigger: 'still', taps: 1, wait: waits('loose', { up: 1.9, rise: 0.25, pump: [0.42, 0.52], bob: 0.02, rock: 0.028 }) }), flair(0.2, 1, 1), false,
    { manner: { fall: 0.16, turn: 0.2, reach: -0.06 }, bold: 0.75, likes: { switchhit: 0.5, reverseramp: 0.24, swat: 0.2, reversesweep: 0.62, scoop: 0.46, slog: 0.36, slogsweep: 0.3, insideout: 0.24, cut: 0.16, uppercut: 0.2, pull: 0.12, defence: -0.2 }, leaves: -0.25, charge: 2.4, chargePace: 0.12, touch: ['helmet', 'thigh'] }),
  // deep in his crease with the bat already up, waiting; then the hips go and everything with them
  maynard: batter(like('deep', { gap: 0.62, open: 0.08, yaw: -1.14, hip: 0.91, sit: 0.045, lean: 0.28, weight: 0.4, grip: [0.2, -0.26, -0.04], axis: [0.1, -0.3, 0.95], wave: 0.022, tempo: 5, trigger: 'deep', taps: 1, wait: waits('high', { up: 1.8, rise: 0.7, pump: [0.1, 1], rock: 0.024 }) }), flair(0.3, 1, 0.1), true,
    { manner: { reach: -0.05, tall: 0.05, turn: 0.22 }, bold: 0.3, likes: { swat: 0.4, slog: 0.6, loft: 0.5, pull: 0.4, drive: 0.16, pickup: 0.16, slogsweep: 0.2, latecut: -0.4, sweep: -0.4, reversesweep: -0.8, flick: -0.05 }, leaves: -0.2 }),
  sherwani: batter(like('hitter', { gap: 0.52, hip: 0.918 }), flair(0.35, 0.9, 0.5), true, { likes: { loft: 0.26, slog: 0.24, pull: 0.14, drive: 0.1 }, ends: { over: 0.6, onehand: 0.3 }, charge: 1.5 }),
  hathaway: batter(like('tall', { taps: 1 }), flair(0.55, 0.2, 0.15), true, { likes: { defence: 0.12, slog: 0.06 } }),
  kandasamy: batter(like('open', { open: 0.16, trigger: 'still' }), flair(0.05, 1, 0.8), true, { likes: { slog: 0.5, cut: 0.2, loft: 0.2 }, ends: { fallaway: 2, helicopter: 0.6 }, leaves: -0.4 }),
};

// ---------------------------------------------------------------------------------------------------------------------
// Hands, lift and swing

/** Height of the blade at the top above level and where it points (0 back over the stumps, 20 first slip, 45 gully), degrees; hands higher and further back than the textbook, cm; ready so much earlier, s. */
const lift = (rise: number, line: number, up = 0, back = 0, early = 0): Partial<Lift> => ({ rise: rise * DEG, line: line * DEG, hands: [0, -back / 100, up / 100], early });
/** Length of the lever, wrists cocked, wrists rolled over, loop from the slips, met later (+) or further in front (-), tempo. */
const swing = (arms: number, lag: number, roll: number, loop = 0, late = 0, tempo = 1): Partial<Form> => ({ arms, lag, roll, loop, late, tempo });
const ends = (e: NonNullable<Way['ends']>, form?: Partial<Form>, shape?: Partial<Shape>, top?: Partial<Lift>): Way => ({ ends: e, ...(form && { form }), ...(shape && { shape }), ...(top && { lift: top }) });
const t = (hands: Hands, l: Partial<Lift>, f: Partial<Form>, ways: Technique['ways'] = {}): Technique => ({ hands, lift: l, form: f, ways });
const G = GRIPS;
/**
 * The same for the batters whose way of doing it is well known. Bats go up towards the slips for most of them, as for most
 * good batters (Noorbhai & Noakes 2019: more than seven in ten of the best there have been), and straight back for a few.
 */
const TECHNIQUE: Readonly<Record<string, Technique>> = {
  // bottom hand in charge: met well in front, the wrists over it at the last, blade round in front of him
  khurana: t(G.firm, lift(66, 26, -1, 0, 0.01), swing(0.94, 0.88, 0.7, 0.24, -0.07, 0.94), {
    coverdrive: ends({ wrap: 6, high: 0.2 }, { roll: 0.78 }, { lean: -0.08, z: 0.04, w: -0.01, on: 0.15 }), flick: ends({ snap: 5, whip: 1.4 }, { arms: 0.84, lag: 0.92, roll: 0.84 }), ondrive: ends({ snap: 2.4, roll: 1 }), punch: ends({ check: 1.6, present: 1 }, { arms: 0.88 }), pull: ends({ rolled: 2, pulldown: 1.5 }, { arms: 0.84 }), loft: ends({ high: 1.6, flow: 1 }) }),
  // straight up, straight down, under his nose; the bat is checked with its face still looking at cover
  nambiar: t(G.textbook, lift(78, 8, 4, 0, 0.05), swing(1.02, 0.74, 0.42, 0.02, 0.09, 1.08), {
    coverdrive: ends({ poised: 5, maker: 1.6, wrap: -0.1 }, undefined, { twist: -0.12 }), drive: ends({ maker: 4 }), punch: ends({ maker: 2.4, check: 1 }), latecut: ends({ chop: 3 }), cut: ends({ cutdown: 2 }), uppercut: ends({ ramp: 3 }), flick: ends({ whip: 2 }, { roll: 0.6 }), pull: ends({ lazy: 1.2, pull: 1 }), loft: ends({ high: 2, flow: 1.4 }) }),
  thakkar: t(G.apart, lift(74, 18, 5, 2, 0.02), swing(0.98, 0.88, 0.74, 0.14, -0.04, 0.92), {
    slog: ends({ fallaway: 6, onehand: 2 }), pickup: ends({ onehand: 3, fallaway: 3 }), pull: ends({ swivel: 2, lazy: 1 }), hook: ends({ fallaway: 4 }), coverdrive: ends({ onehand: 1.6, over: 1 }), loft: ends({ onehand: 2.4, fallaway: 1.6 }), slogsweep: ends({ sweepover: 3 }) }),
  // nothing is hurried: a high, loose lift, hands by the ear, one leg in the air for the short ball
  deshmukh: t({ ...G.textbook, bottomTurn: 0.32 }, lift(74, 16, 6, 0, -0.01), swing(1.04, 0.82, 0.56, 0.12, 0.03, 1.12), {
    pull: ends({ lazy: 9 }, { arms: 1.02 }, { lean: 0.22, z: -0.04, w: -0.11 }), hook: ends({ lazy: 9 }), coverdrive: ends({ flow: 2.2, high: 1 }), loft: ends({ flow: 2.4, high: 2 }), drive: ends({ high: 1.6, present: 1 }), pickup: ends({ lazy: 2.4, whip: 1 }), punch: ends({ check: 1.4, high: 1 }) }),
  mehra: t(G.textbook, lift(76, 10, 5, 0, 0.04), swing(1.06, 0.76, 0.42, 0.04, 0, 1), {
    pull: ends({ pulldown: 5, rolled: 1 }, { arms: 0.78, tempo: 0.86 }, { open: -1.2 }), drive: ends({ present: 2.4, maker: 1.6 }, undefined, { z: 0.05, lean: 0.01, w: -0.01 }), punch: ends({ present: 3, maker: 1.4 }), coverdrive: ends({ high: 1.8, present: 1.6, onehand: -0.4 }, undefined, { z: 0.06, lean: -0.1, w: -0.01 }), ondrive: ends({ present: 1.6 }) }),
  tandon: t(G.firm, lift(80, 14, 7, 1, 0.03), swing(1.05, 0.84, 0.6, 0.12, -0.02, 0.94), { squaredrive: ends({ carve: 2.4 }), coverdrive: ends({ flourish: 1.2, high: 1 }), loft: ends({ flourish: 2.4 }), slogsweep: ends({ sweepover: 3 }), uppercut: ends({ ramp: 1.4 }) }),
  vora: t(G.firm, lift(62, 12, 0, 0), swing(0.96, 0.82, 0.6, 0.06, 0.02), { drive: ends({ high: 1, onehand: 1 }), loft: ends({ onehand: 1.4, high: 1 }) }),
  iyengar: t(G.textbook, lift(60, 6, 2), swing(1.02, 0.74, 0.46, 0, 0.05, 1.08), { drive: ends({ maker: 1.4, high: 1 }), coverdrive: ends({ maker: 1.2 }) }),

  // both hands round the back of the handle, bat out towards gully, and round it comes
  weir: t(G.closed, lift(54, 56, 4, 0, 0.03), swing(0.96, 0.86, 0.68, 0.46, 0.09, 1), {
    flick: ends({ snap: 2.4, whip: 1.4 }), ondrive: ends({ snap: 2, roll: 1.6 }), pull: ends({ rolled: 2.4 }), punch: ends({ check: 2 }), coverdrive: ends({ wrap: 1.4, check: 1 }), drive: ends({ check: 1.6, maker: 1 }) }),
  tanner: t(G.end, lift(76, 22, 8, 2, 0.02), swing(1.1, 0.82, 0.56, 0.2, -0.02, 0.92), {
    cut: ends({ slash: 3, carve: 2 }), squaredrive: ends({ carve: 4, slash: 1.6 }), pull: ends({ baseball: 1.6, swivel: 1 }), loft: ends({ flourish: 1.6, over: 1 }), uppercut: ends({ carve: 2, slash: 1 }), slog: ends({ baseball: 2 }) }),
  fenn: t({ ...G.closed, top: -0.06, bottom: 0.05 }, lift(40, 48, -2), swing(0.88, 0.84, 0.6, 0.38, 0.07, 1), { flick: ends({ roll: 2, snap: 1 }), drive: ends({ maker: 1.6, check: 1 }), latecut: ends({ chop: 2 }) }),
  kazmi: t(G.open, lift(58, 26, 2, 0, 0.02), swing(0.98, 0.82, 0.58, 0.18, 0.08, 1.12), { pull: ends({ lazy: 3 }), hook: ends({ lazy: 3 }), flick: ends({ whip: 1.6 }), latecut: ends({ chop: 1.6 }), coverdrive: ends({ flow: 1 }) }),
  marlow: t(G.end, lift(80, 10, 6, 0, 0.05), swing(1.1, 0.72, 0.42, 0.02, 0), { drive: ends({ present: 2.4, high: 1 }), punch: ends({ present: 2 }), coverdrive: ends({ flow: 1.4 }), pull: ends({ pull: 1.6 }) }),
  brannigan: t(G.end, lift(84, 14, 12, 1, 0.09), swing(1.14, 0.68, 0.42, 0.06, -0.05, 0.94), { loft: ends({ high: 1.8, flourish: 1.4 }), pull: ends({ baseball: 3 }), slog: ends({ baseball: 4 }), drive: ends({ present: 1.4, high: 1 }) }),
  // a loose bottom hand high on the handle, the whole arc of the bat, and it all goes over the shoulder
  fairley: t({ ...G.end, bottom: 0.0 }, lift(86, 14, 10, 1, 0.04), swing(1.14, 0.8, 0.5, 0.08, -0.05, 0.95), {
    drive: ends({ flow: 2, high: 2 }), coverdrive: ends({ flow: 3, over: 1.4 }), loft: ends({ flourish: 3, high: 2 }), cut: ends({ carve: 3, slash: 1.4 }), squaredrive: ends({ carve: 3 }), pull: ends({ swivel: 1.6, pull: 1.4 }), slogsweep: ends({ sweepover: 3 }), slog: ends({ flourish: 1.4, baseball: 1.4 }), uppercut: ends({ carve: 2 }), punch: ends({ high: 1.4, present: 1 }) }),
  keogh: t(G.end, lift(78, 10, 8, 0, 0.05), swing(1.1, 0.74, 0.48), { loft: ends({ over: 1.4, flourish: 1.2 }), slog: ends({ baseball: 2 }) }),

  // a short, stiff lift and short arms; the bat goes round with the hips and is put away early
  wyndham: t(G.textbook, lift(48, 26, -1, 0, 0.05), swing(0.9, 0.76, 0.5, 0.14, 0.07, 1.05), {
    pull: ends({ pulldown: 3, rolled: 2 }, { arms: 0.86 }), cut: ends({ cutdown: 4 }), flick: ends({ roll: 4, whip: 0.6 }, { arms: 0.86 }), glance: ends({ turn: 1.4 }), coverdrive: ends({ maker: 2.4, check: 1.4 }), drive: ends({ check: 2, maker: 1.6 }), punch: ends({ check: 2, maker: 1 }), ondrive: ends({ roll: 1.6, present: 1 }) }),
  dunmore: t(G.low, lift(42, 24, -3), swing(0.86, 0.84, 0.6, 0.14, 0.05, 0.92), { cut: ends({ cutdown: 3 }), squaredrive: ends({ cut: 1 }), pull: ends({ pulldown: 2 }), sweep: ends({ sweepdown: 1.4 }) }),
  ashdown: t(G.firm, lift(50, 46, 1), swing(0.94, 0.84, 0.56, 0.32, 0.02, 0.94), { cut: ends({ cut: 1 }), punch: ends({ check: 1.6 }), latecut: ends({ chop: 1.4 }) }),
  // late, soft, side-on: everything under the eyes, the face opened with the fingers
  prescott: t({ ...G.open, top: -0.074, bottom: 0.024 }, lift(56, 20, 2, 0, 0.01), swing(0.92, 0.82, 0.48, 0.16, 0.13, 1.02), {
    latecut: ends({ chop: 4 }), steer: ends({ chop: 1.6 }), coverdrive: ends({ maker: 2.6, check: 1.4, poised: 1 }, undefined, { twist: -0.12 }), punch: ends({ check: 2.4, maker: 1.4 }), flick: ends({ roll: 2, whip: 1 }), drive: ends({ maker: 2.4, check: 1 }), pull: ends({ pulldown: 1.6 }), reversesweep: ends({ reverse: 1 }) }),
  radley: t(G.firm, lift(80, 12, 9, 1, 0.07), swing(1.06, 0.78, 0.5, 0.08, -0.04, 0.94), { insideout: ends({ flow: 2.4, flourish: 1 }), loft: ends({ flow: 1.6, high: 1 }), punch: ends({ present: 2 }), pull: ends({ baseball: 1.6 }), coverdrive: ends({ high: 1.4 }) }),
  // broad shoulders, a big high lift, and all the way through
  garrick: t(G.end, lift(82, 12, 9, 1, 0.05), swing(1.12, 0.78, 0.54, 0.08, 0, 0.98), { coverdrive: ends({ flow: 3, over: 1 }), slogsweep: ends({ sweepover: 4 }), loft: ends({ flourish: 2, over: 1.4 }), pull: ends({ baseball: 1.4, swivel: 1 }), slog: ends({ baseball: 2, over: 1 }), drive: ends({ flow: 1.4, high: 1 }) }),
  fenwick: t(G.end, lift(82, 10, 11, 1, 0.08), swing(1.08, 0.72, 0.5, 0.04, -0.04, 0.92), { pull: ends({ baseball: 3 }), loft: ends({ flourish: 1.6, over: 1 }), slogsweep: ends({ sweepover: 2 }) }),
  copley: t(G.textbook, lift(64, 12, 1), swing(1.02, 0.74, 0.42, 0.04, 0.02, 1.04), { drive: ends({ maker: 2, high: 1 }), coverdrive: ends({ maker: 1.6, flow: 1 }) }),

  lategan: t(G.textbook, lift(74, 14, 4, 0, 0.02), swing(1.06, 0.78, 0.46, 0.08, -0.02, 1.02), { coverdrive: ends({ flow: 2, high: 1.2 }), drive: ends({ present: 1.6, high: 1 }), pull: ends({ lazy: 1 }) }),
  holloway: t(G.firm, lift(72, 16, 5, 0, 0.03), swing(1.02, 0.8, 0.54, 0.1), { pull: ends({ swivel: 1, baseball: 1 }), cut: ends({ carve: 1.4 }) }),
  // the straightest of bats and the highest of elbows; held there, face to cover, until the ball is back
  steenkamp: t(G.textbook, lift(66, 16, 2, 0, 0.03), swing(1.05, 0.76, 0.4, 0.08, 0, 1.06), {
    coverdrive: ends({ high: 2.4, poised: 2.4, maker: 1.6 }, undefined, { lean: -0.08, z: 0.02, on: 0.08 }), drive: ends({ maker: 2.4, present: 2, high: 1 }, undefined, { lean: 0.02 }), ondrive: ends({ present: 2, maker: 1 }), punch: ends({ maker: 2, present: 1.4 }), pull: ends({ pulldown: 1.6, pull: 1.4 }), cut: ends({ cut: 2 }), loft: ends({ high: 2.4, present: 1.4 }), defence: { shape: { lean: 0.05, z: -0.03 } } }),
  mabena: t(G.low, lift(50, 18, -2), swing(0.88, 0.8, 0.52, 0.1, 0.05), { pull: ends({ rolled: 2 }), cut: ends({ cutdown: 1.6 }), latecut: ends({ chop: 1.4 }) }),
  // up high and early, late down, wrists doing the last of it; from one knee the bat goes right round him
  cilliers: t({ ...G.firm, top: -0.082 }, lift(80, 20, 8, 1, 0.05), swing(1.06, 0.88, 0.62, 0.12, -0.04, 0.88), {
    slogsweep: ends({ sweepover: 6 }), slog: ends({ baseball: 2.4, over: 2, helicopter: 0.6 }), pickup: ends({ whip: 2.4, over: 1.6, flourish: 1 }), pull: ends({ pull: 2.4, swivel: 1.6 }), loft: ends({ over: 1.6, flow: 1.6, flourish: 1.4 }), insideout: ends({ flow: 3, flourish: 2 }), coverdrive: ends({ flow: 1.6, high: 1.4, onehand: 0.6 }), drive: ends({ high: 1.6, present: 1 }), flick: ends({ whip: 2, snap: 1.6 }), cut: ends({ carve: 1.4, cut: 1 }) }),
  croft: t(G.closed, lift(60, 28, 1), swing(0.94, 0.86, 0.66, 0.2, 0.02), { flick: ends({ snap: 2 }), squaredrive: ends({ carve: 1 }) }),
  botma: t(G.end, lift(84, 10, 10, 1, 0.07), swing(1.14, 0.72, 0.48), { loft: ends({ flourish: 2 }), slog: ends({ baseball: 2 }) }),

  calder: t(G.textbook, lift(50, 18, -1), swing(0.94, 0.8, 0.54, 0.1, 0.09, 1.06), { flick: ends({ roll: 2 }), drive: ends({ check: 1.4 }), coverdrive: ends({ maker: 1 }) }),
  loxley: t(G.textbook, lift(62, 8, 2, 0, 0.03), swing(0.98, 0.76, 0.44, 0.02, 0.05), { drive: ends({ maker: 2, check: 1 }), coverdrive: ends({ maker: 1.4, poised: 1 }) }),
  // the shortest lift of them all, as late as can be: the ball is patted from under his nose and the bat stops there
  harrow: t({ ...G.open, top: -0.056, bottom: 0.044 }, lift(38, 8, -4), swing(0.84, 0.8, 0.42, 0.02, 0.17, 0.98), {
    punch: ends({ maker: 3, check: 1.4 }), latecut: ends({ chop: 5 }), steer: ends({ chop: 3 }), coverdrive: ends({ maker: 3, check: 1 }), drive: ends({ maker: 3 }), flick: ends({ roll: 2 }), pull: ends({ rolled: 3 }) }),
  bhandari: t(G.firm, lift(74, 18, 5, 0, 0.02), swing(1.04, 0.84, 0.56, 0.14, -0.03, 1.02), { coverdrive: ends({ flow: 1.6, high: 1 }), flick: ends({ whip: 1.4, snap: 1 }), punch: ends({ present: 1.4 }) }),
  pryce: t(G.end, lift(78, 6, 8, 0, 0.08), swing(1.1, 0.7, 0.42, 0, -0.06, 0.98), { loft: ends({ present: 1.6, high: 1.6 }), drive: ends({ present: 2 }), pull: ends({ baseball: 1.4 }) }),
  maddox: t(G.apart, lift(76, 24, 8, 1, 0.04), swing(1.04, 0.86, 0.66, 0.18, -0.03, 0.9), { cut: ends({ slash: 2, carve: 1.6 }), slog: ends({ baseball: 2, fallaway: 1.4 }), pull: ends({ baseball: 1.6 }) }),

  // ---- the greats
  gokhale: t(G.low, lift(56, 5, -3), swing(0.88, 0.72, 0.4, 0.05, 0.02, 1.02), {
    drive: ends({ present: 9, maker: 0.6 }, { arms: 0.86, roll: 0.34 }, { z: 0.05, on: 0.09 }), ondrive: ends({ present: 4, maker: 1 }), coverdrive: ends({ high: 1.4, maker: 1.6, present: 1.4 }), punch: ends({ present: 5 }, { arms: 0.86 }), uppercut: ends({ ramp: 9 }, undefined, { lean: -0.1, z: 0.07 }),
    flick: ends({ whip: 2, roll: 1.6 }, { roll: 0.66, lag: 0.86 }), pull: ends({ pulldown: 1.6, pull: 1 }), latecut: ends({ chop: 1.6 }), loft: ends({ present: 3, high: 1.4 }) }),
  dhariwal: t(G.firm, lift(70, 38, 5, 0, -0.02), swing(1.1, 0.86, 0.54, 0.3, 0, 0.88), {
    squaredrive: ends({ carve: 9 }), cut: ends({ carve: 6, slash: 2 }), uppercut: ends({ carve: 3, ramp: 1.6 }), coverdrive: ends({ high: 3, shoulder: 1 }), loft: ends({ high: 2.4, flow: 1.4 }), insideout: ends({ high: 2, flow: 2 }), slogsweep: ends({ sweepover: 2 }), drive: ends({ high: 1.6, present: 1 }) }),
  shenoy: t(G.textbook, lift(68, 44, 2), swing(1.05, 0.82, 0.42, 0.36, 0.06, 1.08), {
    coverdrive: ends({ flow: 5, crane: 1.6, maker: 1.4 }, undefined, { lean: -0.08, z: 0.03, on: 0.09 }), drive: ends({ maker: 3, flow: 1 }), ondrive: ends({ maker: 3, present: 1 }), defence: { shape: { lean: 0.12, z: -0.07, w: -0.02 } }, backdefence: { shape: { z: -0.05, lean: 0.17 } },
    flick: ends({ whip: 3, roll: 1 }, { roll: 0.62, lag: 0.88 }), pull: ends({ rolled: 4 }), cut: ends({ cut: 1.4, cutdown: 1 }), squaredrive: ends({ high: 2, crane: 2 }) }),
  // a big high loop from wide of gully, the elbow, then the hips: rolled down in front of square
  kirwan: t(G.firm, lift(74, 42, 6, 1, 0.01), swing(1.04, 0.86, 0.52, 0.36, -0.04, 0.95), {
    pull: ends({ rolled: 10 }, { arms: 1.06 }, { z: -0.05, lean: 0.25, w: -0.02, open: 0.4 }), hook: ends({ rolled: 3, swivel: 3 }), drive: ends({ maker: 2, present: 2, flow: 1 }, undefined, { lean: 0.02, z: 0.03 }), coverdrive: ends({ maker: 1.4, high: 1.4 }, undefined, { lean: -0.1, z: 0.04 }), ondrive: ends({ present: 2 }), cut: ends({ cut: 2 }) }),
  wijeratne: t(G.textbook, lift(66, 28, 2), swing(1.04, 0.8, 0.42, 0.22, -0.01, 1.06), {
    coverdrive: ends({ crane: 14, flow: 0.6 }, undefined, { feet: 'lunge', lean: -0.18, z: -0.05, w: -0.12, rise: -0.24 }), squaredrive: ends({ crane: 9 }, undefined, { feet: 'lunge', lean: 0.1, z: -0.08, w: -0.1 }), drive: ends({ maker: 2, high: 1 }), flick: ends({ whip: 2.4 }), cut: ends({ cut: 2.4 }), pull: ends({ swivel: 1.6, lazy: 1 }), punch: ends({ maker: 2 }) }),
  // past the vertical, arms at full stretch, and the bat ends behind his back
  grewal: t(G.end, lift(102, 8, 15, 2, 0.03), swing(1.16, 0.84, 0.56, 0.04, -0.06, 1.06), {
    loft: ends({ flourish: 9 }), pickup: ends({ flourish: 7, whip: 1 }), slog: ends({ flourish: 6, baseball: 1.4 }), insideout: ends({ flourish: 6 }), coverdrive: ends({ flourish: 5, flow: 2 }), drive: ends({ flourish: 2, high: 1.6 }), pull: ends({ pull: 1.6, lazy: 2 }), punch: ends({ high: 1.6, present: 1 }), flick: ends({ whip: 2, shoulder: 1.6 }) }),
  hollis: t(G.apart, lift(74, 32, 6, 1, 0.04), swing(0.94, 0.92, 0.76, 0.24, -0.04, 0.9), {
    slog: ends({ fallaway: 6, helicopter: 1.4 }), reversesweep: ends({ reverseover: 6 }), loft: ends({ fallaway: 2, flourish: 1.6, helicopter: 1 }), pickup: ends({ fallaway: 3, snap: 3 }), insideout: ends({ flourish: 1.6, fallaway: 1.6 }), pull: ends({ baseball: 2, lazy: 1 }), flick: ends({ snap: 4 }), cut: ends({ slash: 2, carve: 2 }), slogsweep: ends({ sweepover: 3 }) }),
  // stiff wrists, long levers and the hips: a man hitting a baseball
  maynard: t(G.end, lift(94, 12, 17, 2, 0.16), swing(1.18, 0.66, 0.4, 0.04, -0.03, 0.9), {
    slog: ends({ baseball: 14 }, undefined, { open: 1, z: -0.01 }), loft: ends({ baseball: 4, high: 2, flourish: 1 }, undefined, { open: 0.7 }), pull: ends({ baseball: 10 }, undefined, { open: 0.2 }), drive: ends({ present: 3, high: 1.6 }), pickup: ends({ baseball: 0, flourish: 2, over: 1 }), punch: ends({ present: 2 }), slogsweep: ends({ sweepover: 3 }) }),
};
/** Everything about them. Those who are here for their bowling hold it and swing it as it comes. */
export const SIGNATURE_BATTING: Readonly<Record<string, SignatureBatting>> = Object.fromEntries(Object.entries(PLAYERS).map(([id, b]) => [id, { ...b, ...(TECHNIQUE[id] ?? techniqueOf((hashString(id) % 997) / 997, b.flair.power, b.flair.wrist)) }]));
