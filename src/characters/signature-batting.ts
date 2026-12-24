// How named batters of the Test elevens stand, move and play. Each is a way of batting described in numbers: feet, hands,
// the lift of the bat, the first movement, the strokes he looks for and how he ends them. Faces and kit are the game's own.
// The keys are the `signature` of a player in gameplay/nations.ts; whoever has none gets a style from styleOf().
import { STANCES } from './batting-style.ts';
import type { BattingStyle, FinishId, Flair, LeaveStyle, StanceStyle, Touch } from './batting-style.ts';
import type { StrokeKind } from '../physics/cricket-swing.ts';

export interface SignatureBatting extends Omit<BattingStyle, 'seed'> {
  /** what a stroke is worth to him beyond the runs it brings, about -0.5..0.5 of a run */ likes?: Partial<Record<StrokeKind, number>>;
  /** the same for letting the ball go */ leaves?: number;
  /** how readily he turns a straight ball to leg, 0..1 */ toLeg?: number;
  /** how often he comes down the pitch to spin, 1 for most; and to pace */ charge?: number; chargePace?: number;
}

const like = (id: string, o: Partial<StanceStyle> = {}): StanceStyle => { const s = STANCES.find((q) => q.id === id); if (!s) throw new Error(`no stance ${id}`); return { ...s, ...o }; };
interface Extra { likes?: SignatureBatting['likes']; ends?: Partial<Record<FinishId, number>>; leaves?: number; leave?: LeaveStyle; toLeg?: number; charge?: number; chargePace?: number; touch?: readonly Touch[] }
const flair = (correct: number, power: number, wrist: number): Flair => ({ correct, power, wrist });
const batter = (stance: StanceStyle, f: Flair, lean: boolean, x: Extra = {}): SignatureBatting => ({ stance, flair: f, lean, ...x });

export const SIGNATURE_BATTING: Readonly<Record<string, SignatureBatting>> = {
  // ---- India
  // side-on, soft knees, hands cocked by the back hip, a press on to the front foot and a long stride; bottom hand through the ball
  kohli: batter(like('classical', { gap: 0.46, yaw: -1.44, z: 1.265, lean: 0.23, taps: 2, grip: [0.23, -0.16, -0.15], axis: [0.16, -0.5, 0.85], wave: 0.02, tempo: 9.5, trigger: 'press' }), flair(0.75, 0.45, 0.6), false,
    { likes: { coverdrive: 0.22, flick: 0.14, ondrive: 0.1, punch: 0.1, defence: 0.08, sweep: -0.35, reversesweep: -0.6, scoop: -0.6, latecut: -0.1 }, ends: { shoulder: 0.9, high: 0.5, whip: 0.9 }, leave: 'shoulder', touch: ['helmet'] }),
  // upright, feet close, nothing moves but the hands; lets it come and plays under his eyes
  rahul: batter(like('tall', { gap: 0.34, yaw: -1.53, z: 1.335, sit: 0.1, lean: 0.15, taps: 1, grip: [0.23, -0.1, -0.2], axis: [0.1, -0.42, 0.9], wave: 0.008, trigger: 'back-and-across' }), flair(1, 0.2, 0.35), true,
    { likes: { cut: 0.16, latecut: 0.16, steer: 0.12, coverdrive: 0.1, defence: 0.05, backdefence: 0.06, slog: -0.3, reversesweep: -0.3 }, ends: { check: 0.9, high: 0.7 }, leaves: 0.22, leave: 'under' }),
  // low and wide with the bat up, ready to go down the pitch, across his stumps or on to one knee
  pant: batter(like('hitter', { gap: 0.55, open: 0.09, z: 1.2, sit: 0.18, lean: 0.2, grip: [0.22, -0.19, -0.08], axis: [0.16, -0.34, 0.93], wave: 0.04, tempo: 8, trigger: 'still' }), flair(0.3, 1, 1), false,
    { likes: { scoop: 0.42, paddle: 0.3, slogsweep: 0.32, reversesweep: 0.18, pickup: 0.22, slog: 0.2, pull: 0.16, loft: 0.14, cut: 0.1 }, ends: { onehand: 1.6, helicopter: 0.7, sweepover: 0.6 }, leaves: -0.12, charge: 2.6, chargePace: 0.16, touch: ['helmet', 'thigh'] }),
  // all the time in the world: relaxed, bat hanging loose, swivels into the pull
  rohit: batter(like('tall', { gap: 0.44, open: 0.06, yaw: -1.42, z: 1.3, sit: 0.13, taps: 1, grip: [0.22, -0.15, -0.14], axis: [0.2, -0.3, 0.93], wave: 0.03, tempo: 5, trigger: 'still' }), flair(0.6, 0.7, 0.45), true,
    { likes: { pull: 0.36, hook: 0.3, loft: 0.1, coverdrive: 0.12, ondrive: 0.08, sweep: 0.05 }, ends: { swivel: 0.9, high: 0.4 }, charge: 1.4 }),
  // tall and still, drives on the up; the pull is a jab with short arms
  gill: batter(like('tall', { gap: 0.38, open: 0.03, z: 1.34, lean: 0.16, grip: [0.23, -0.14, -0.14], axis: [0.1, -0.24, 0.96], wave: 0.012, trigger: 'press' }), flair(0.95, 0.35, 0.3), true,
    { likes: { drive: 0.16, punch: 0.24, coverdrive: 0.14, pull: 0.2, ondrive: 0.12 }, ends: { check: 0.7, high: 0.8, pulldown: 1.2 }, leaves: 0.03 }),
  jaiswal: batter(like('open', { gap: 0.52, open: 0.1, yaw: -1.34, z: 1.24, sit: 0.16, grip: [0.22, -0.2, -0.08], axis: [0.14, -0.22, 0.96], trigger: 'back-and-across' }), flair(0.5, 0.85, 0.5), false,
    { likes: { coverdrive: 0.18, squaredrive: 0.2, cut: 0.16, uppercut: 0.2, slogsweep: 0.16, loft: 0.12, reversesweep: 0.1 }, ends: { slash: 0.7, over: 0.5 }, charge: 1.6 }),
  jadeja: batter(like('classical', { gap: 0.44, z: 1.25, taps: 2, axis: [0.2, -0.44, 0.87], trigger: 'press' }), flair(0.7, 0.55, 0.5), true, { likes: { defence: 0.06, flick: 0.1, cut: 0.1, loft: 0.06 }, ends: { onehand: 0.4 }, leaves: 0.06, charge: 1.3 }),
  ashwin: batter(like('tall', { z: 1.33, axis: [0.18, -0.5, 0.85], taps: 1 }), flair(0.9, 0.3, 0.4), true, { likes: { drive: 0.1, flick: 0.1, backdefence: 0.05 }, ends: { high: 0.5 }, leaves: 0.06 }),
  shami: batter(like('hitter'), flair(0.2, 0.9, 0.3), true, { likes: { loft: 0.2, slog: 0.3, pull: 0.1 }, charge: 1.3 }),
  siraj: batter(like('crouched', { trigger: 'still' }), flair(0.3, 0.5, 0.4), true, { likes: { slog: 0.15 } }),
  bumrah: batter(like('open', { open: 0.12, trigger: 'still' }), flair(0.3, 0.6, 0.5), true, { likes: { slog: 0.12, pull: 0.12 }, ends: { helicopter: 0.4 } }),

  // ---- Australia
  // bat towards gully, a walk right across the stumps, and the straight ball goes to leg; never stands still between balls
  smith: batter(like('shuffler', { gap: 0.36, open: 0, yaw: -1.4, z: 1.25, sit: 0.17, lean: 0.25, inside: 0.12, taps: 2, grip: [0.24, -0.08, -0.17], axis: [0.42, -0.78, 0.46], face: [0.7, 0.3, 0.62], wave: 0.026, tempo: 11, trigger: 'back-and-across', shuffle: 2.1 }), flair(0.65, 0.35, 0.8), false,
    { likes: { flick: 0.2, ondrive: 0.2, glance: 0.16, pull: 0.08, punch: 0.1, coverdrive: 0.06, defence: 0.12, backdefence: 0.1, scoop: -0.3 }, ends: { roll: 1.1, whip: 0.6, check: 0.5 }, leaves: 0.05, leave: 'flourish', toLeg: 0.7, touch: ['pad', 'thigh', 'helmet'] }),
  // stays beside the ball with a wide, open base and the bat up: anything with width is thrown at
  head: batter(like('open', { gap: 0.58, open: 0.14, yaw: -1.28, z: 1.235, sit: 0.16, lean: 0.18, grip: [0.21, -0.23, -0.04], axis: [0.12, -0.3, 0.94], wave: 0.022, tempo: 6, trigger: 'deep' }), flair(0.25, 1, 0.45), false,
    { likes: { cut: 0.36, squaredrive: 0.34, uppercut: 0.3, pull: 0.2, slog: 0.12, pickup: 0.14, loft: 0.1, defence: -0.05 }, ends: { slash: 1.6, over: 0.6, sweepover: 0.5 }, leaves: -0.1, charge: 1.5 }),
  labuschagne: batter(like('crouched', { gap: 0.4, z: 1.24, lean: 0.25, inside: 0.05, taps: 2, axis: [0.26, -0.7, 0.66], tempo: 10, trigger: 'back-and-across', shuffle: 1.45 }), flair(0.85, 0.25, 0.5), false,
    { likes: { flick: 0.2, latecut: 0.16, drive: 0.1, cut: 0.1, steer: 0.1 }, ends: { check: 0.6, roll: 0.4 }, leaves: 0.16, leave: 'flourish', toLeg: 0.35, touch: ['pad', 'helmet'] }),
  khawaja: batter(like('deep', { gap: 0.42, z: 1.29, sit: 0.13, taps: 1, grip: [0.22, -0.13, -0.17], axis: [0.24, -0.46, 0.85], wave: 0.018, tempo: 5 }), flair(0.8, 0.3, 0.6), true,
    { likes: { pull: 0.18, flick: 0.2, cut: 0.12, reversesweep: 0.24, sweep: 0.14, latecut: 0.1 }, ends: { swivel: 0.4, roll: 0.4 }, leaves: 0.12, leave: 'under' }),
  green: batter(like('tall', { gap: 0.44, z: 1.35, sit: 0.1, axis: [0.12, -0.2, 0.97] }), flair(0.8, 0.6, 0.2), true, { likes: { drive: 0.18, punch: 0.18, pull: 0.12, coverdrive: 0.1 }, ends: { high: 0.7 }, leaves: 0.04 }),
  marsh: batter(like('hitter', { gap: 0.56, z: 1.26 }), flair(0.45, 1, 0.15), true, { likes: { drive: 0.14, loft: 0.22, pull: 0.26, punch: 0.1 }, ends: { over: 0.8, high: 0.5 }, charge: 1.4 }),
  carey: batter(like('open', { open: 0.1, yaw: -1.36 }), flair(0.6, 0.5, 0.6), false, { likes: { sweep: 0.26, reversesweep: 0.26, squaredrive: 0.12, cut: 0.12 } }),
  cummins: batter(like('classical', { z: 1.29 }), flair(0.7, 0.6, 0.2), true, { likes: { drive: 0.12, pull: 0.12, loft: 0.08 }, ends: { high: 0.4 } }),
  starc: batter(like('hitter', { gap: 0.52, z: 1.28 }), flair(0.35, 0.95, 0.25), true, { likes: { loft: 0.18, slog: 0.2, drive: 0.12 }, ends: { over: 0.7 } }),
  lyon: batter(like('crouched'), flair(0.4, 0.5, 0.4), true, { likes: { sweep: 0.2, slog: 0.1 } }),
  hazlewood: batter(like('tall', { taps: 1 }), flair(0.7, 0.3, 0.2), true, { likes: { defence: 0.1 } }),

  // ---- England
  crawley: batter(like('tall', { gap: 0.4, z: 1.35, axis: [0.14, -0.26, 0.95] }), flair(0.85, 0.6, 0.25), true, { likes: { coverdrive: 0.3, drive: 0.2, flick: 0.1 }, ends: { high: 0.9, shoulder: 0.4 }, leaves: -0.04 }),
  duckett: batter(like('crouched', { gap: 0.46, taps: 1, trigger: 'still' }), flair(0.35, 0.6, 0.6), false, { likes: { cut: 0.36, sweep: 0.34, reversesweep: 0.3, squaredrive: 0.18, pull: 0.12 }, ends: { cutdown: 0.6 }, leaves: -0.55 }),
  pope: batter(like('crouched', { gap: 0.42, taps: 2, tempo: 11, wave: 0.02 }), flair(0.7, 0.4, 0.55), false, { likes: { punch: 0.2, cut: 0.18, latecut: 0.14, reversesweep: 0.12 }, leaves: -0.06, touch: ['thigh'] }),
  // hands high and late; opens the face to third, sweeps whatever spins
  root: batter(like('classical', { gap: 0.4, z: 1.3, taps: 2, grip: [0.23, -0.14, -0.15], axis: [0.18, -0.4, 0.9], wave: 0.016, trigger: 'back-and-across' }), flair(0.9, 0.25, 0.65), false,
    { likes: { latecut: 0.24, steer: 0.14, sweep: 0.26, punch: 0.2, flick: 0.18, reversesweep: 0.12, scoop: 0.12, loft: -0.1 }, ends: { dab: 0.3, check: 0.7, roll: 0.4 }, toLeg: 0.15 }),
  brook: batter(like('hitter', { gap: 0.5, open: 0.04, z: 1.26, axis: [0.12, -0.28, 0.95], wave: 0.01 }), flair(0.55, 0.95, 0.3), false, { likes: { insideout: 0.26, loft: 0.2, punch: 0.18, pull: 0.2, coverdrive: 0.12, scoop: 0.12 }, ends: { over: 0.7, high: 0.3 }, leaves: -0.12, charge: 1.6, chargePace: 0.06 }),
  stokes: batter(like('classical', { gap: 0.48, z: 1.27, axis: [0.16, -0.36, 0.92], wave: 0.02 }), flair(0.6, 1, 0.4), false, { likes: { slogsweep: 0.34, reversesweep: 0.24, pull: 0.2, coverdrive: 0.14, loft: 0.1 }, ends: { over: 0.8, sweepover: 0.6 }, charge: 1.4 }),
  jsmith: batter(like('hitter', { gap: 0.5 }), flair(0.45, 0.95, 0.3), true, { likes: { pull: 0.28, loft: 0.22, slogsweep: 0.16 }, ends: { over: 0.6, swivel: 0.4 }, charge: 1.5 }),
  woakes: batter(like('classical'), flair(0.95, 0.35, 0.2), true, { likes: { drive: 0.18, coverdrive: 0.18 }, ends: { high: 0.7 }, leaves: 0.05 }),
  atkinson: batter(like('tall'), flair(0.5, 0.7, 0.2), true, { likes: { drive: 0.14, loft: 0.12 } }),
  archer: batter(like('hitter', { z: 1.29 }), flair(0.35, 0.9, 0.5), true, { likes: { loft: 0.18, pull: 0.12 }, ends: { onehand: 0.4 } }),
  bashir: batter(like('tall', { taps: 1 }), flair(0.5, 0.3, 0.2), true, { likes: { defence: 0.08 } }),

  // ---- South Africa
  markram: batter(like('tall', { gap: 0.4, z: 1.33, axis: [0.12, -0.28, 0.95], taps: 1 }), flair(1, 0.55, 0.25), true, { likes: { coverdrive: 0.26, drive: 0.22, pull: 0.14, punch: 0.1 }, ends: { high: 1.1 } }),
  rickelton: batter(like('deep', { gap: 0.5 }), flair(0.55, 0.75, 0.3), true, { likes: { pull: 0.26, cut: 0.22, pickup: 0.12 }, ends: { pull: 0.4 } }),
  mulder: batter(like('classical', { taps: 2 }), flair(0.85, 0.4, 0.3), true, { likes: { defence: 0.06, drive: 0.1, cut: 0.08 }, leaves: 0.1 }),
  bavuma: batter(like('crouched', { gap: 0.44, z: 1.24, axis: [0.22, -0.56, 0.8], taps: 2 }), flair(0.8, 0.3, 0.45), false, { likes: { cut: 0.2, pull: 0.18, latecut: 0.14, flick: 0.12 }, leaves: 0.12, leave: 'under' }),
  stubbs: batter(like('hitter', { gap: 0.5, z: 1.29 }), flair(0.6, 0.9, 0.3), true, { likes: { drive: 0.16, loft: 0.18, sweep: 0.1 }, ends: { high: 0.5, over: 0.4 } }),
  bedingham: batter(like('open'), flair(0.6, 0.45, 0.65), true, { likes: { squaredrive: 0.22, cut: 0.18, flick: 0.2, punch: 0.1 }, ends: { whip: 0.5 } }),
  verreynne: batter(like('crouched', { gap: 0.44, taps: 1 }), flair(0.55, 0.4, 0.6), false, { likes: { sweep: 0.36, slogsweep: 0.12, reversesweep: 0.14, cut: 0.12 } }),
  jansen: batter(like('hitter', { z: 1.32 }), flair(0.35, 0.95, 0.3), true, { likes: { loft: 0.2, pull: 0.18 }, ends: { over: 0.6 } }),
  maharaj: batter(like('hitter', { gap: 0.5 }), flair(0.4, 0.8, 0.4), true, { likes: { slog: 0.22, cut: 0.14, loft: 0.14 } }),
  rabada: batter(like('classical'), flair(0.4, 0.7, 0.3), true, { likes: { drive: 0.12, loft: 0.12 } }),
  ngidi: batter(like('tall'), flair(0.3, 0.5, 0.2), true, { likes: { slog: 0.12 } }),

  // ---- New Zealand
  latham: batter(like('crouched', { gap: 0.44, z: 1.25, axis: [0.24, -0.6, 0.76] }), flair(0.85, 0.25, 0.5), true, { likes: { flick: 0.24, sweep: 0.3, cut: 0.1 }, leaves: 0.14, leave: 'under' }),
  conway: batter(like('tall', { z: 1.32, taps: 1, wave: 0.006 }), flair(0.9, 0.3, 0.45), true, { likes: { drive: 0.16, sweep: 0.16, reversesweep: 0.16, flick: 0.14 }, ends: { check: 0.7 }, leaves: 0.08 }),
  // hands low and close, meets it under his nose, the bat hardly goes past the ball
  williamson: batter(like('classical', { gap: 0.36, yaw: -1.5, z: 1.3, sit: 0.13, lean: 0.19, taps: 2, grip: [0.24, -0.08, -0.2], axis: [0.12, -0.42, 0.9], wave: 0.006, trigger: 'press' }), flair(1, 0.1, 0.5), true,
    { likes: { steer: 0.16, latecut: 0.24, punch: 0.26, glance: 0.18, flick: 0.12, backdefence: 0.08, loft: -0.15, slog: -0.4 }, ends: { check: 1.3, push: 0.6, dab: 0.3 }, leaves: 0.12, leave: 'under' }),
  ravindra: batter(like('tall', { gap: 0.42, open: 0.05, axis: [0.14, -0.28, 0.95] }), flair(0.8, 0.55, 0.6), false, { likes: { coverdrive: 0.24, punch: 0.18, flick: 0.18, pull: 0.12 }, ends: { high: 0.5, whip: 0.3 }, charge: 1.3 }),
  mitchell: batter(like('hitter', { gap: 0.44, z: 1.31, axis: [0.14, -0.22, 0.96] }), flair(0.65, 0.8, 0.25), true, { likes: { loft: 0.24, drive: 0.18, pull: 0.1 }, ends: { high: 0.6 }, charge: 2.4, chargePace: 0.1 }),
  blundell: batter(like('classical', { gap: 0.44, z: 1.25 }), flair(0.65, 0.5, 0.35), true, { likes: { cut: 0.24, pull: 0.24, sweep: 0.1 } }),
  phillips: batter(like('hitter', { gap: 0.58, z: 1.21 }), flair(0.3, 1, 0.5), false, { likes: { cut: 0.34, squaredrive: 0.18, slog: 0.16, pull: 0.14 }, ends: { slash: 1.0, helicopter: 0.5 }, charge: 1.3 }),
  santner: batter(like('classical', { taps: 1 }), flair(0.7, 0.5, 0.4), true, { likes: { ondrive: 0.12, slogsweep: 0.14, flick: 0.1 } }),
  henry: batter(like('hitter'), flair(0.35, 0.9, 0.2), true, { likes: { loft: 0.24, slog: 0.2 } }),
  jamieson: batter(like('tall', { z: 1.35 }), flair(0.5, 0.8, 0.2), true, { likes: { drive: 0.16, loft: 0.12 } }),
  orourke: batter(like('tall', { taps: 1 }), flair(0.4, 0.3, 0.2), true, { likes: { defence: 0.08 } }),
};
