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
  kapadia: { opens: true, kinds: { inswinger: 2.8, outswinger: 0.7, yorker: 2.4, slower: 7, offcutter: 1.9, reverse: 1.5, legcutter: 0.4, knuckle: 0 }, length: -0.4, side: { right: 'over', left: 'round' }, field: 'test-new-ball' },
  qureshi: { opens: true, kinds: { wobble: 3, inswinger: 1.7, outswinger: 0.8, bouncer: 0.9 }, length: -0.2, line: -0.04, field: 'test-reverse' },
  ansari: { kinds: { seam: 2.4, wobble: 0.6, inswinger: 1.3, reverse: 1.4 }, length: -0.15, field: 'test-seven-two' },
  iyengar: { kinds: { carrom: 2.6, armball: 1.4, topspinner: 1.3 }, line: 0.03, side: { left: 'round' }, field: 'test-off-spin' },
  vora: { kinds: { armball: 2, slider: 2.2, topspinner: 0.4 }, length: 0.1, line: -0.04, field: 'test-left-arm' },
  // Australia
  keogh: { opens: true, kinds: { inswinger: 3, outswinger: 0.5, seam: 0.6, yorker: 3, bouncer: 1.5, wobble: 0.4, reverse: 1.6 }, length: -0.8, line: -0.05, side: { right: 'over' }, field: 'test-reverse' },
  lockhart: { opens: true, kinds: { seam: 2.2, wobble: 1.4, bouncer: 0.5, yorker: 0.3, slower: 0 }, line: 0.03, field: 'test-seven-two' },
  hargrave: { kinds: { seam: 1.8, wobble: 2.2, outswinger: 0.6, inswinger: 0.6, bouncer: 1.6 }, length: 0.25, field: 'test-new-ball' },
  cutler: { kinds: { topspinner: 3, armball: 0.5, slider: 0.4 }, length: 0.1, line: 0.08, side: { left: 'round' }, field: 'test-off-spin' },
  marlow: { kinds: { seam: 1.4, bouncer: 1.6 }, length: 0.35 },
  brannigan: { kinds: { seam: 1.4, offcutter: 1.4 } },
  // England
  copley: { opens: true, kinds: { outswinger: 2, wobble: 1.6, bouncer: 0.5 }, length: -0.1, line: 0.04, field: 'test-seven-two' },
  tarrant: { opens: true, kinds: { seam: 1.4, wobble: 1.4, yorker: 1.3 }, length: -0.3 },
  winter: { kinds: { bouncer: 2.2, seam: 1.5, offcutter: 1.3 }, length: 0.3, field: 'test-short-ball' },
  garrick: { kinds: { bouncer: 2.6, reverse: 1.5 }, length: 0.35, field: 'test-short-ball' },
  mirza: { kinds: { topspinner: 1.8 }, line: 0.05, side: { left: 'round' }, field: 'test-off-spin' },
  // South Africa
  molefe: { opens: true, kinds: { outswinger: 1.9, seam: 1.5, bouncer: 1.5, yorker: 1.3 }, field: 'test-new-ball' },
  botma: { opens: true, kinds: { inswinger: 1.9, bouncer: 1.6 }, length: 0.1, field: 'test-new-ball' },
  zondi: { kinds: { seam: 1.5, slower: 6, offcutter: 1.5 }, length: 0.2 },
  steenkamp: { kinds: { wobble: 2.4, bouncer: 0.5 }, field: 'test-seven-two' },
  naidoo: { kinds: { armball: 1.3, topspinner: 1.4 }, field: 'test-left-arm' },
  // New Zealand
  holt: { opens: true, kinds: { outswinger: 1.6, seam: 2, bouncer: 0.7 }, length: -0.1, field: 'test-new-ball' },
  drummond: { opens: true, kinds: { inswinger: 1.8, outswinger: 1.2, seam: 1.3 }, length: -0.4 },
  mccrae: { kinds: { seam: 1.7, bouncer: 2 }, length: 0.45, field: 'test-short-ball' },
  pryce: { kinds: { offcutter: 1.6, slower: 3 } },
  beckwith: { kinds: { slider: 1.8, armball: 1.5 }, field: 'test-left-arm' },
  // the greats
  sherwani: { opens: true, kinds: { inswinger: 2.2, outswinger: 1.8, yorker: 2.6, reverse: 3, seam: 0.6, wobble: 0.3 }, length: -0.5, side: { right: 'round', left: 'over' }, field: 'test-reverse' },
  hathaway: { opens: true, kinds: { seam: 3, offcutter: 1.3, wobble: 0.6, bouncer: 0.7, yorker: 0.3, slower: 0, knuckle: 0 }, line: 0.03, field: 'test-seven-two' },
  kandasamy: { kinds: { doosra: 4, topspinner: 1.8, armball: 0.3 }, line: 0.12, side: { left: 'round' }, field: 'test-off-spin' },
  maynard: { kinds: { slower: 5, offcutter: 2.2, yorker: 1.3 }, length: 0.2 },
  grewal: { kinds: { armball: 1.4 }, field: 'test-left-arm' },
  hollis: { kinds: { slider: 1.8, armball: 1.3 }, length: 0.15 },
};

/** By the batter's signature: where a side that has done its homework bowls to him. */
export const PLANS_AGAINST: Record<string, Tactic> = {
  khurana: { line: 0.1, kinds: { outswinger: 1.4, seam: 1.2 }, field: 'test-seven-two' },
  deshmukh: { length: -0.2, kinds: { inswinger: 1.4 } },
  mehra: { length: -0.2, kinds: { inswinger: 1.3 } },
  nambiar: { line: 0.04 },
  thakkar: { line: 0.12, side: { left: 'round' }, field: 'test-in-out' },
  tandon: { kinds: { bouncer: 1.4 }, field: 'test-in-out' },
  weir: { line: -0.16, kinds: { bouncer: 1.4 } },
  fenn: { line: 0.05, kinds: { outswinger: 1.3 } },
  tanner: { line: -0.12, length: 0.25, kinds: { bouncer: 2.2 }, field: 'test-short-ball' },
  kazmi: { side: { left: 'round' } },
  prescott: { line: 0.05, kinds: { inswinger: 1.2 } },
  radley: { kinds: { bouncer: 1.7 }, field: 'test-in-out' },
  dunmore: { line: -0.1, field: 'test-in-out' },
  wyndham: { length: -0.3, kinds: { inswinger: 1.4 } },
  garrick: { side: { left: 'round' } },
  lategan: { length: -0.2, kinds: { inswinger: 1.3 } },
  mabena: { kinds: { bouncer: 1.3 } },
  harrow: { line: 0.06 },
  maddox: { kinds: { yorker: 1.4 } },
  dhariwal: { line: -0.12, length: 0.3, kinds: { bouncer: 1.9 }, field: 'test-in-out' },
  gokhale: { line: 0.06, kinds: { inswinger: 1.3 } },
  shenoy: { line: 0.05, kinds: { outswinger: 1.3 } },
  kirwan: { length: -0.3, kinds: { inswinger: 1.5 } },
  wijeratne: { line: 0.05, side: { left: 'round' } },
  grewal: { kinds: { bouncer: 1.6 }, side: { left: 'round' } },
  hollis: { kinds: { bouncer: 1.7 }, field: 'test-in-out' },
  maynard: { length: -0.4, kinds: { yorker: 2, slower: 1.3 }, field: 'test-in-out' },
};
