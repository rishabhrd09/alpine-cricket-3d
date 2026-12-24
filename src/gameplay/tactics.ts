// How named players bowl, and how they are bowled to. Data only: the captain and the bowler in ai-bowler.ts read it, and a
// player without a signature is bowled by the book. Every number is a nudge to the ordinary plan, never a new rule.
import type { DeliveryKind, Side } from '../physics/cricket-bowling.ts';
import type { Hand } from '../physics/cricket-rules.ts';

export interface Tactic {
  /** how much more (or less) often he bowls each ball than anybody would in the same place */ kinds?: Partial<Record<DeliveryKind, number>>;
  /** metres shorter (+) or fuller (-); metres towards off (+) or leg (-) */ length?: number; line?: number;
  /** the side of the wicket he prefers to a right- and to a left-hander */ side?: Partial<Record<Hand, Side>>;
  /** takes the new ball */ opens?: boolean;
  /** the field he likes when nothing presses */ field?: string;
}

/** By the bowler's signature. */
export const BOWLING_PLANS: Record<string, Tactic> = {
  // India
  bumrah: { opens: true, kinds: { inswinger: 2.8, outswinger: 0.7, yorker: 2.4, slower: 7, offcutter: 1.9, reverse: 1.5, legcutter: 0.4, knuckle: 0 }, length: -0.4, side: { right: 'over', left: 'round' }, field: 'test-new-ball' },
  siraj: { opens: true, kinds: { wobble: 3, inswinger: 1.7, outswinger: 0.8, bouncer: 0.9 }, length: -0.2, line: -0.04, field: 'test-reverse' },
  shami: { kinds: { seam: 2.4, wobble: 0.6, inswinger: 1.3, reverse: 1.4 }, length: -0.15, field: 'test-seven-two' },
  ashwin: { kinds: { carrom: 2.6, armball: 1.4, topspinner: 1.3 }, line: 0.03, side: { left: 'round' }, field: 'test-off-spin' },
  jadeja: { kinds: { armball: 2, slider: 2.2, topspinner: 0.4 }, length: 0.1, line: -0.04, field: 'test-left-arm' },
  // Australia
  starc: { opens: true, kinds: { inswinger: 3, outswinger: 0.5, seam: 0.6, yorker: 3, bouncer: 1.5, wobble: 0.4, reverse: 1.6 }, length: -0.8, line: -0.05, side: { right: 'over' }, field: 'test-reverse' },
  hazlewood: { opens: true, kinds: { seam: 2.2, wobble: 1.4, bouncer: 0.5, yorker: 0.3, slower: 0 }, line: 0.03, field: 'test-seven-two' },
  cummins: { kinds: { seam: 1.8, wobble: 2.2, outswinger: 0.6, inswinger: 0.6, bouncer: 1.6 }, length: 0.25, field: 'test-new-ball' },
  lyon: { kinds: { topspinner: 3, armball: 0.5, slider: 0.4 }, length: 0.1, line: 0.08, side: { left: 'round' }, field: 'test-off-spin' },
  green: { kinds: { seam: 1.4, bouncer: 1.6 }, length: 0.35 },
  marsh: { kinds: { seam: 1.4, offcutter: 1.4 } },
  // England
  woakes: { opens: true, kinds: { outswinger: 2, wobble: 1.6, bouncer: 0.5 }, length: -0.1, line: 0.04, field: 'test-seven-two' },
  atkinson: { opens: true, kinds: { seam: 1.4, wobble: 1.4, yorker: 1.3 }, length: -0.3 },
  archer: { kinds: { bouncer: 2.2, seam: 1.5, offcutter: 1.3 }, length: 0.3, field: 'test-short-ball' },
  stokes: { kinds: { bouncer: 2.6, reverse: 1.5 }, length: 0.35, field: 'test-short-ball' },
  bashir: { kinds: { topspinner: 1.8 }, line: 0.05, side: { left: 'round' }, field: 'test-off-spin' },
  // South Africa
  rabada: { opens: true, kinds: { outswinger: 1.9, seam: 1.5, bouncer: 1.5, yorker: 1.3 }, field: 'test-new-ball' },
  jansen: { opens: true, kinds: { inswinger: 1.9, bouncer: 1.6 }, length: 0.1, field: 'test-new-ball' },
  ngidi: { kinds: { seam: 1.5, slower: 6, offcutter: 1.5 }, length: 0.2 },
  mulder: { kinds: { wobble: 2.4, bouncer: 0.5 }, field: 'test-seven-two' },
  maharaj: { kinds: { armball: 1.3, topspinner: 1.4 }, field: 'test-left-arm' },
  // New Zealand
  henry: { opens: true, kinds: { outswinger: 1.6, seam: 2, bouncer: 0.7 }, length: -0.1, field: 'test-new-ball' },
  jamieson: { opens: true, kinds: { inswinger: 1.8, outswinger: 1.2, seam: 1.3 }, length: -0.4 },
  orourke: { kinds: { seam: 1.7, bouncer: 2 }, length: 0.45, field: 'test-short-ball' },
  mitchell: { kinds: { offcutter: 1.6, slower: 3 } },
  santner: { kinds: { slider: 1.8, armball: 1.5 }, field: 'test-left-arm' },
  // the greats
  akram: { opens: true, kinds: { inswinger: 2.2, outswinger: 1.8, yorker: 2.6, reverse: 3, seam: 0.6, wobble: 0.3 }, length: -0.5, side: { right: 'round', left: 'over' }, field: 'test-reverse' },
  mcgrath: { opens: true, kinds: { seam: 3, offcutter: 1.3, wobble: 0.6, bouncer: 0.7, yorker: 0.3, slower: 0, knuckle: 0 }, line: 0.03, field: 'test-seven-two' },
  muralitharan: { kinds: { doosra: 4, topspinner: 1.8, armball: 0.3 }, line: 0.12, side: { left: 'round' }, field: 'test-off-spin' },
  pollard: { kinds: { slower: 5, offcutter: 2.2, yorker: 1.3 }, length: 0.2 },
  yuvraj: { kinds: { armball: 1.4 }, field: 'test-left-arm' },
  maxwell: { kinds: { slider: 1.8, armball: 1.3 }, length: 0.15 },
};

/** By the batter's signature: where a side that has done its homework bowls to him. */
export const PLANS_AGAINST: Record<string, Tactic> = {
  kohli: { line: 0.1, kinds: { outswinger: 1.4, seam: 1.2 }, field: 'test-seven-two' },
  rohit: { length: -0.2, kinds: { inswinger: 1.4 } },
  gill: { length: -0.2, kinds: { inswinger: 1.3 } },
  rahul: { line: 0.04 },
  pant: { line: 0.12, side: { left: 'round' }, field: 'test-in-out' },
  jaiswal: { kinds: { bouncer: 1.4 }, field: 'test-in-out' },
  smith: { line: -0.16, kinds: { bouncer: 1.4 } },
  labuschagne: { line: 0.05, kinds: { outswinger: 1.3 } },
  head: { line: -0.12, length: 0.25, kinds: { bouncer: 2.2 }, field: 'test-short-ball' },
  khawaja: { side: { left: 'round' } },
  root: { line: 0.05, kinds: { inswinger: 1.2 } },
  brook: { kinds: { bouncer: 1.7 }, field: 'test-in-out' },
  duckett: { line: -0.1, field: 'test-in-out' },
  crawley: { length: -0.3, kinds: { inswinger: 1.4 } },
  stokes: { side: { left: 'round' } },
  markram: { length: -0.2, kinds: { inswinger: 1.3 } },
  bavuma: { kinds: { bouncer: 1.3 } },
  williamson: { line: 0.06 },
  phillips: { kinds: { yorker: 1.4 } },
  sehwag: { line: -0.12, length: 0.3, kinds: { bouncer: 1.9 }, field: 'test-in-out' },
  tendulkar: { line: 0.06, kinds: { inswinger: 1.3 } },
  dravid: { line: 0.05, kinds: { outswinger: 1.3 } },
  ponting: { length: -0.3, kinds: { inswinger: 1.5 } },
  sangakkara: { line: 0.05, side: { left: 'round' } },
  yuvraj: { kinds: { bouncer: 1.6 }, side: { left: 'round' } },
  maxwell: { kinds: { bouncer: 1.7 }, field: 'test-in-out' },
  pollard: { length: -0.4, kinds: { yorker: 2, slower: 1.3 }, field: 'test-in-out' },
};
