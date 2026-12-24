// How named batters of the Test elevens stand, move and play. Each is a way of batting described in numbers: feet, hands,
// the lift of the bat, the first movement, the strokes he looks for and how he ends them. Faces and kit are the game's own.
// The keys are the `signature` of a player in gameplay/nations.ts; whoever has none gets a style from styleOf().
import { STANCES } from './batting-style.ts';
import type { BattingStyle, FinishId, Flair, LeaveStyle, Manner, StanceStyle, Touch } from './batting-style.ts';
import type { StrokeKind } from '../physics/cricket-swing.ts';

export interface SignatureBatting extends Omit<BattingStyle, 'seed'> {
  /** what a stroke is worth to him beyond the runs it brings, about -0.5..0.5 of a run */ likes?: Partial<Record<StrokeKind, number>>;
  /** the same for letting the ball go */ leaves?: number;
  /** how readily he turns a straight ball to leg, 0..1 */ toLeg?: number;
  /** how often he comes down the pitch to spin, 1 for most; and to pace */ charge?: number; chargePace?: number;
}

const like = (id: string, o: Partial<StanceStyle> = {}): StanceStyle => { const s = STANCES.find((q) => q.id === id); if (!s) throw new Error(`no stance ${id}`); return { ...s, ...o }; };
interface Extra { manner?: Manner; likes?: SignatureBatting['likes']; ends?: Partial<Record<FinishId, number>>; leaves?: number; leave?: LeaveStyle; toLeg?: number; charge?: number; chargePace?: number; touch?: readonly Touch[] }
const flair = (correct: number, power: number, wrist: number): Flair => ({ correct, power, wrist });
const batter = (stance: StanceStyle, f: Flair, lean: boolean, x: Extra = {}): SignatureBatting => ({ stance, flair: f, lean, ...x });

export const SIGNATURE_BATTING: Readonly<Record<string, SignatureBatting>> = {
  // ---- India
  // a touch open with a wide base, head dead still, hands cocked by the back hip; a press and a long stride right to the ball,
  // front knee well bent, wrists rolling over the ball at the last and the bat round in front of his left shoulder
  kohli: batter(like('classical', { gap: 0.52, open: 0.05, yaw: -1.16, twist: 0.04, toe: -1.05, hip: 0.892, sit: 0.055, lean: 0.396, weight: 0.53, taps: 2, grip: [0.24, -0.21, -0.23], axis: [0.11, -0.62, 0.78], wave: 0.018, tempo: 9.5, trigger: 'press' }), flair(0.75, 0.45, 0.6), false,
    { manner: { reach: 0.14, tall: -0.09, turn: 0.08 }, likes: { coverdrive: 0.3, flick: 0.14, ondrive: 0.1, punch: 0.1, defence: 0.08, sweep: -0.35, reversesweep: -0.6, scoop: -0.6, latecut: -0.1 }, ends: { wrap: 3, high: 0.4, whip: 1.1 }, leave: 'shoulder', touch: ['helmet'] }),
  // upright, feet close, nothing moves but the hands; lets it come and plays under his eyes
  rahul: batter(like('tall', { gap: 0.36, yaw: -1.38, hip: 0.94, sit: 0.022, lean: 0.245, taps: 1, grip: [0.24, -0.15, -0.30], axis: [0.07, -0.6, 0.79], wave: 0.006, trigger: 'back-and-across', shuffle: 0.7 }), flair(1, 0.2, 0.35), true,
    { manner: { tall: 0.06, reach: -0.12, turn: -0.12 }, likes: { cut: 0.16, latecut: 0.16, steer: 0.12, coverdrive: 0.1, defence: 0.05, backdefence: 0.06, slog: -0.3, reversesweep: -0.3 }, ends: { poised: 3, check: 0.6, high: 0.5 }, leaves: 0.22, leave: 'under' }),
  // low and wide with the bat up, ready to go down the pitch, across his stumps or on to one knee
  pant: batter(like('hitter', { gap: 0.62, open: 0.1, yaw: -1.12, hip: 0.831, sit: 0.065, lean: 0.403, grip: [0.23, -0.23, -0.2], axis: [0.13, -0.58, 0.78], wave: 0.045, tempo: 8, trigger: 'still' }), flair(0.3, 1, 1), false,
    { manner: { tall: -0.03, fall: 0.2, turn: 0.14 }, likes: { scoop: 0.42, paddle: 0.3, slogsweep: 0.32, reversesweep: 0.18, pickup: 0.22, slog: 0.2, pull: 0.16, loft: 0.14, cut: 0.1 }, ends: { onehand: 2.2, helicopter: 0.6, sweepover: 0.8 }, leaves: -0.12, charge: 2.6, chargePace: 0.16, touch: ['helmet', 'thigh'] }),
  // all the time in the world: relaxed, bat hanging loose, swivels into the pull
  rohit: batter(like('tall', { gap: 0.44, open: 0.06, yaw: -1.24, hip: 0.919, sit: 0.04, taps: 1, grip: [0.23, -0.20, -0.24], axis: [0.14, -0.50, 0.81], wave: 0.03, tempo: 5, trigger: 'still' }), flair(0.6, 0.7, 0.45), true,
    { likes: { pull: 0.36, hook: 0.3, loft: 0.1, coverdrive: 0.12, ondrive: 0.08, sweep: 0.05 }, ends: { swivel: 0.9, high: 0.4 }, charge: 1.4 }),
  // tall and still, drives on the up; the pull is a jab with short arms
  gill: batter(like('tall', { gap: 0.38, open: 0.03, hip: 0.937, lean: 0.31, grip: [0.24, -0.19, -0.24], axis: [0.07, -0.44, 0.84], wave: 0.012, trigger: 'press' }), flair(0.95, 0.35, 0.3), true,
    { likes: { drive: 0.16, punch: 0.24, coverdrive: 0.14, pull: 0.2, ondrive: 0.12 }, ends: { check: 0.7, high: 0.8, pulldown: 1.2 }, leaves: 0.03 }),
  jaiswal: batter(like('open', { gap: 0.52, open: 0.1, yaw: -1.16, hip: 0.891, sit: 0.055, grip: [0.23, -0.25, -0.18], axis: [0.10, -0.42, 0.84], trigger: 'back-and-across' }), flair(0.5, 0.85, 0.5), false,
    { likes: { coverdrive: 0.18, squaredrive: 0.2, cut: 0.16, uppercut: 0.2, slogsweep: 0.16, loft: 0.12, reversesweep: 0.1 }, ends: { slash: 0.7, over: 0.5 }, charge: 1.6 }),
  jadeja: batter(like('classical', { gap: 0.44, hip: 0.896, taps: 2, axis: [0.14, -0.64, 0.75], trigger: 'press' }), flair(0.7, 0.55, 0.5), true, { likes: { defence: 0.06, flick: 0.1, cut: 0.1, loft: 0.06 }, ends: { onehand: 0.4 }, leaves: 0.06, charge: 1.3 }),
  ashwin: batter(like('tall', { hip: 0.94, axis: [0.13, -0.70, 0.73], taps: 1 }), flair(0.9, 0.3, 0.4), true, { likes: { drive: 0.1, flick: 0.1, backdefence: 0.05 }, ends: { high: 0.5 }, leaves: 0.06 }),
  shami: batter(like('hitter'), flair(0.2, 0.9, 0.3), true, { likes: { loft: 0.2, slog: 0.3, pull: 0.1 }, charge: 1.3 }),
  siraj: batter(like('crouched', { trigger: 'still' }), flair(0.3, 0.5, 0.4), true, { likes: { slog: 0.15 } }),
  bumrah: batter(like('open', { open: 0.12, trigger: 'still' }), flair(0.3, 0.6, 0.5), true, { likes: { slog: 0.12, pull: 0.12 }, ends: { helicopter: 0.4 } }),

  // ---- Australia
  // bat towards gully, a walk right across the stumps, and the straight ball goes to leg; never stands still between balls
  smith: batter(like('shuffler', { gap: 0.38, open: 0, yaw: -1.2, hip: 0.868, sit: 0.055, lean: 0.432, inside: 0.12, taps: 2, grip: [0.27, -0.16, -0.17], axis: [0.42, -0.72, 0.62], face: [0.72, 0.3, 0.6], wave: 0.03, tempo: 11, trigger: 'back-and-across', shuffle: 2.2 }), flair(0.65, 0.35, 0.8), false,
    { manner: { turn: 0.24, tall: -0.01 }, likes: { flick: 0.2, ondrive: 0.2, glance: 0.16, pull: 0.08, punch: 0.1, coverdrive: 0.06, defence: 0.12, backdefence: 0.1, scoop: -0.3 }, ends: { roll: 1.1, whip: 0.6, check: 0.5 }, leaves: 0.05, leave: 'flourish', toLeg: 0.7, touch: ['pad', 'thigh', 'helmet'] }),
  // stays beside the ball with a wide, open base and the bat up: anything with width is thrown at
  head: batter(like('open', { gap: 0.6, open: 0.16, yaw: -1.04, hip: 0.892, sit: 0.045, lean: 0.302, weight: 0.45, grip: [0.22, -0.28, -0.12], axis: [0.08, -0.46, 0.85], wave: 0.024, tempo: 6, trigger: 'deep' }), flair(0.25, 1, 0.45), false,
    { manner: { reach: -0.08, tall: 0.02, turn: 0.16, fall: 0.06 }, likes: { cut: 0.36, squaredrive: 0.34, uppercut: 0.3, pull: 0.2, slog: 0.12, pickup: 0.14, loft: 0.1, defence: -0.05 }, ends: { slash: 1.6, over: 0.6, sweepover: 0.5 }, leaves: -0.1, charge: 1.5 }),
  labuschagne: batter(like('crouched', { gap: 0.4, hip: 0.891, lean: 0.432, inside: 0.05, taps: 2, axis: [0.18, -0.90, 0.54], tempo: 10, trigger: 'back-and-across', shuffle: 1.45 }), flair(0.85, 0.25, 0.5), false,
    { likes: { flick: 0.2, latecut: 0.16, drive: 0.1, cut: 0.1, steer: 0.1 }, ends: { check: 0.6, roll: 0.4 }, leaves: 0.16, leave: 'flourish', toLeg: 0.35, touch: ['pad', 'helmet'] }),
  khawaja: batter(like('deep', { gap: 0.42, hip: 0.914, sit: 0.04, taps: 1, grip: [0.23, -0.18, -0.27], axis: [0.17, -0.66, 0.73], wave: 0.018, tempo: 5 }), flair(0.8, 0.3, 0.6), true,
    { likes: { pull: 0.18, flick: 0.2, cut: 0.12, reversesweep: 0.24, sweep: 0.14, latecut: 0.1 }, ends: { swivel: 0.4, roll: 0.4 }, leaves: 0.12, leave: 'under' }),
  green: batter(like('tall', { gap: 0.44, hip: 0.941, sit: 0.028, axis: [0.08, -0.40, 0.85] }), flair(0.8, 0.6, 0.2), true, { likes: { drive: 0.18, punch: 0.18, pull: 0.12, coverdrive: 0.1 }, ends: { high: 0.7 }, leaves: 0.04 }),
  marsh: batter(like('hitter', { gap: 0.56, hip: 0.901 }), flair(0.45, 1, 0.15), true, { likes: { drive: 0.14, loft: 0.22, pull: 0.26, punch: 0.1 }, ends: { over: 0.8, high: 0.5 }, charge: 1.4 }),
  carey: batter(like('open', { open: 0.1, yaw: -1.18 }), flair(0.6, 0.5, 0.6), false, { likes: { sweep: 0.26, reversesweep: 0.26, squaredrive: 0.12, cut: 0.12 } }),
  cummins: batter(like('classical', { hip: 0.922 }), flair(0.7, 0.6, 0.2), true, { likes: { drive: 0.12, pull: 0.12, loft: 0.08 }, ends: { high: 0.4 } }),
  starc: batter(like('hitter', { gap: 0.52, hip: 0.909 }), flair(0.35, 0.95, 0.25), true, { likes: { loft: 0.18, slog: 0.2, drive: 0.12 }, ends: { over: 0.7 } }),
  lyon: batter(like('crouched'), flair(0.4, 0.5, 0.4), true, { likes: { sweep: 0.2, slog: 0.1 } }),
  hazlewood: batter(like('tall', { taps: 1 }), flair(0.7, 0.3, 0.2), true, { likes: { defence: 0.1 } }),

  // ---- England
  crawley: batter(like('tall', { gap: 0.4, hip: 0.941, axis: [0.10, -0.46, 0.83] }), flair(0.85, 0.6, 0.25), true, { likes: { coverdrive: 0.3, drive: 0.2, flick: 0.1 }, ends: { high: 0.9, shoulder: 0.4 }, leaves: -0.04 }),
  duckett: batter(like('crouched', { gap: 0.46, taps: 1, trigger: 'still' }), flair(0.35, 0.6, 0.6), false, { likes: { cut: 0.36, sweep: 0.34, reversesweep: 0.3, squaredrive: 0.18, pull: 0.12 }, ends: { cutdown: 0.6 }, leaves: -0.55 }),
  pope: batter(like('crouched', { gap: 0.42, taps: 2, tempo: 11, wave: 0.02 }), flair(0.7, 0.4, 0.55), false, { likes: { punch: 0.2, cut: 0.18, latecut: 0.14, reversesweep: 0.12 }, leaves: -0.06, touch: ['thigh'] }),
  // hands high and late; opens the face to third, sweeps whatever spins
  root: batter(like('classical', { gap: 0.42, hip: 0.919, sit: 0.04, lean: 0.331, taps: 2, grip: [0.24, -0.2, -0.2], axis: [0.13, -0.56, 0.81], wave: 0.016, trigger: 'back-and-across' }), flair(0.9, 0.25, 0.65), false,
    { manner: { tall: 0.015, turn: -0.04 }, likes: { latecut: 0.24, steer: 0.14, sweep: 0.26, punch: 0.2, flick: 0.18, reversesweep: 0.12, scoop: 0.12, loft: -0.1 }, ends: { dab: 0.3, check: 0.7, roll: 0.4 }, toLeg: 0.15 }),
  brook: batter(like('hitter', { gap: 0.5, open: 0.04, hip: 0.901, axis: [0.08, -0.48, 0.83], wave: 0.01 }), flair(0.55, 0.95, 0.3), false, { likes: { insideout: 0.26, loft: 0.2, punch: 0.18, pull: 0.2, coverdrive: 0.12, scoop: 0.12 }, ends: { over: 0.7, high: 0.3 }, leaves: -0.12, charge: 1.6, chargePace: 0.06 }),
  // upright and broad, bat high, then everything into it
  stokes: batter(like('hitter', { gap: 0.52, open: 0.02, yaw: -1.24, hip: 0.914, sit: 0.035, lean: 0.288, grip: [0.22, -0.23, -0.16], axis: [0.1, -0.46, 0.86], wave: 0.02, trigger: 'press' }), flair(0.6, 1, 0.4), false, { manner: { tall: 0.03, reach: 0.03, turn: 0.12 }, likes: { slogsweep: 0.34, reversesweep: 0.24, pull: 0.2, coverdrive: 0.14, loft: 0.1 }, ends: { over: 0.8, sweepover: 0.6 }, charge: 1.4 }),
  jsmith: batter(like('hitter', { gap: 0.5 }), flair(0.45, 0.95, 0.3), true, { likes: { pull: 0.28, loft: 0.22, slogsweep: 0.16 }, ends: { over: 0.6, swivel: 0.4 }, charge: 1.5 }),
  woakes: batter(like('classical'), flair(0.95, 0.35, 0.2), true, { likes: { drive: 0.18, coverdrive: 0.18 }, ends: { high: 0.7 }, leaves: 0.05 }),
  atkinson: batter(like('tall'), flair(0.5, 0.7, 0.2), true, { likes: { drive: 0.14, loft: 0.12 } }),
  archer: batter(like('hitter', { hip: 0.922 }), flair(0.35, 0.9, 0.5), true, { likes: { loft: 0.18, pull: 0.12 }, ends: { onehand: 0.4 } }),
  bashir: batter(like('tall', { taps: 1 }), flair(0.5, 0.3, 0.2), true, { likes: { defence: 0.08 } }),

  // ---- South Africa
  markram: batter(like('tall', { gap: 0.4, hip: 0.932, axis: [0.08, -0.48, 0.83], taps: 1 }), flair(1, 0.55, 0.25), true, { likes: { coverdrive: 0.26, drive: 0.22, pull: 0.14, punch: 0.1 }, ends: { high: 1.1 } }),
  rickelton: batter(like('deep', { gap: 0.5 }), flair(0.55, 0.75, 0.3), true, { likes: { pull: 0.26, cut: 0.22, pickup: 0.12 }, ends: { pull: 0.4 } }),
  mulder: batter(like('classical', { taps: 2 }), flair(0.85, 0.4, 0.3), true, { likes: { defence: 0.06, drive: 0.1, cut: 0.08 }, leaves: 0.1 }),
  bavuma: batter(like('crouched', { gap: 0.44, hip: 0.891, axis: [0.15, -0.76, 0.68], taps: 2 }), flair(0.8, 0.3, 0.45), false, { likes: { cut: 0.2, pull: 0.18, latecut: 0.14, flick: 0.12 }, leaves: 0.12, leave: 'under' }),
  stubbs: batter(like('hitter', { gap: 0.5, hip: 0.914 }), flair(0.6, 0.9, 0.3), true, { likes: { drive: 0.16, loft: 0.18, sweep: 0.1 }, ends: { high: 0.5, over: 0.4 } }),
  bedingham: batter(like('open'), flair(0.6, 0.45, 0.65), true, { likes: { squaredrive: 0.22, cut: 0.18, flick: 0.2, punch: 0.1 }, ends: { whip: 0.5 } }),
  verreynne: batter(like('crouched', { gap: 0.44, taps: 1 }), flair(0.55, 0.4, 0.6), false, { likes: { sweep: 0.36, slogsweep: 0.12, reversesweep: 0.14, cut: 0.12 } }),
  jansen: batter(like('hitter', { hip: 0.935 }), flair(0.35, 0.95, 0.3), true, { likes: { loft: 0.2, pull: 0.18 }, ends: { over: 0.6 } }),
  maharaj: batter(like('hitter', { gap: 0.5 }), flair(0.4, 0.8, 0.4), true, { likes: { slog: 0.22, cut: 0.14, loft: 0.14 } }),
  rabada: batter(like('classical'), flair(0.4, 0.7, 0.3), true, { likes: { drive: 0.12, loft: 0.12 } }),
  ngidi: batter(like('tall'), flair(0.3, 0.5, 0.2), true, { likes: { slog: 0.12 } }),

  // ---- New Zealand
  latham: batter(like('crouched', { gap: 0.44, hip: 0.896, axis: [0.17, -0.80, 0.64] }), flair(0.85, 0.25, 0.5), true, { likes: { flick: 0.24, sweep: 0.3, cut: 0.1 }, leaves: 0.14, leave: 'under' }),
  conway: batter(like('tall', { hip: 0.935, taps: 1, wave: 0.006 }), flair(0.9, 0.3, 0.45), true, { likes: { drive: 0.16, sweep: 0.16, reversesweep: 0.16, flick: 0.14 }, ends: { check: 0.7 }, leaves: 0.08 }),
  // hands low and close, meets it under his nose, the bat hardly goes past the ball
  williamson: batter(like('classical', { gap: 0.38, yaw: -1.32, hip: 0.897, sit: 0.045, lean: 0.403, taps: 2, grip: [0.26, -0.11, -0.33], axis: [0.08, -0.68, 0.73], wave: 0.006, trigger: 'press' }), flair(1, 0.1, 0.5), true,
    { manner: { tall: -0.025, reach: -0.05, turn: -0.1 }, likes: { steer: 0.16, latecut: 0.24, punch: 0.26, glance: 0.18, flick: 0.12, backdefence: 0.08, loft: -0.15, slog: -0.4 }, ends: { check: 1.3, push: 0.6, dab: 0.3 }, leaves: 0.12, leave: 'under' }),
  ravindra: batter(like('tall', { gap: 0.42, open: 0.05, axis: [0.10, -0.48, 0.83] }), flair(0.8, 0.55, 0.6), false, { likes: { coverdrive: 0.24, punch: 0.18, flick: 0.18, pull: 0.12 }, ends: { high: 0.5, whip: 0.3 }, charge: 1.3 }),
  mitchell: batter(like('hitter', { gap: 0.44, hip: 0.923, axis: [0.10, -0.42, 0.84] }), flair(0.65, 0.8, 0.25), true, { likes: { loft: 0.24, drive: 0.18, pull: 0.1 }, ends: { high: 0.6 }, charge: 2.4, chargePace: 0.1 }),
  blundell: batter(like('classical', { gap: 0.44, hip: 0.896 }), flair(0.65, 0.5, 0.35), true, { likes: { cut: 0.24, pull: 0.24, sweep: 0.1 } }),
  phillips: batter(like('hitter', { gap: 0.58, hip: 0.878 }), flair(0.3, 1, 0.5), false, { likes: { cut: 0.34, squaredrive: 0.18, slog: 0.16, pull: 0.14 }, ends: { slash: 1.0, helicopter: 0.5 }, charge: 1.3 }),
  santner: batter(like('classical', { taps: 1 }), flair(0.7, 0.5, 0.4), true, { likes: { ondrive: 0.12, slogsweep: 0.14, flick: 0.1 } }),
  henry: batter(like('hitter'), flair(0.35, 0.9, 0.2), true, { likes: { loft: 0.24, slog: 0.2 } }),
  jamieson: batter(like('tall', { hip: 0.949 }), flair(0.5, 0.8, 0.2), true, { likes: { drive: 0.16, loft: 0.12 } }),
  orourke: batter(like('tall', { taps: 1 }), flair(0.4, 0.3, 0.2), true, { likes: { defence: 0.08 } }),
};
