// Fielding positions by name, field settings, and what the playing conditions allow.
//
// Positions are metres in the pitch frame for a right-hander (off side at -y); a left-hander's field is the mirror image.
import { clamp } from '../core/math.ts';
import { PITCH } from '../physics/cricket-ball.ts';
import type { BallKind } from '../physics/ball-condition.ts';
import { makeBoundary } from '../physics/cricket-rules.ts';
import type { Hand } from '../physics/cricket-rules.ts';

export const ROPE = makeBoundary();
export type Spot = readonly [number, number];

export const POSITIONS = {
  'First slip': [-15, -2.3], 'Second slip': [-14.4, -4.1], 'Third slip': [-13.7, -5.9], 'Fourth slip': [-12.6, -7.7], Gully: [-9.2, -10.6], 'Leg slip': [-11.5, 3.6], 'Leg gully': [-7, 8],
  'Slip (to spin)': [-3.4, -1.9], 'Silly point': [1.9, -3.4], 'Short leg': [2.1, 3.4], 'Silly mid-off': [7.5, -4], 'Silly mid-on': [7.5, 4],
  'Gully (to spin)': [-3.1, -6.4], 'Leg slip (to spin)': [-3.6, 2.8], 'Short extra cover': [13.5, -10], 'Straight mid-off': [31.5, -5.8], 'Straight mid-on': [31.5, 5.8],
  'Backward point': [-6.5, -23], Point: [1.5, -25], 'Cover point': [8.5, -25], Cover: [15, -23.5], 'Extra cover': [21, -18.5], 'Mid-off': [29, -10], 'Short cover': [10, -12.5], 'Short mid-off': [16, -7],
  'Mid-on': [29, 10], 'Mid-wicket': [15.5, 22.5], 'Short mid-wicket': [10, 12.5], 'Square leg': [-1.5, 24], 'Backward square': [-10.5, 21], 'Short fine leg': [-15.5, 13.5], 'Short third': [-16, -14.5],
  'Third man': [-33.5, -30], 'Fly slip': [-37, -13], 'Deep backward point': [-15, -40.5], 'Deep point': [2.5, -43.5], 'Deep cover': [22, -43], 'Deep extra cover': [39, -37.5], 'Long-off': [64, -19], 'Straight hit': [70, 0],
  'Long-on': [64, 19], 'Cow corner': [48, 32.5], 'Deep mid-wicket': [31, 41], 'Deep square leg': [1, 43.5], 'Deep backward square': [-15.5, 40.5], 'Fine leg': [-35, 28], 'Long leg': [-27, 34.5], 'Long stop': [-49, 1],
} as const satisfies Record<string, Spot>;
export type PositionName = keyof typeof POSITIONS;

export interface FieldSetting { id: string; label: string; note: string; for: 'pace' | 'spin' | 'any'; /** which ball it goes with; without one, either */ ball?: BallKind; spots: readonly PositionName[] }
const F = (id: string, label: string, note: string, kind: 'pace' | 'spin' | 'any', spots: PositionName[], ball?: BallKind): FieldSetting => ({ id, label, note, for: kind, spots, ball });
/** A field for the long game: red ball, whites, no circle. */
const T = (id: string, label: string, note: string, kind: 'pace' | 'spin', ...spots: PositionName[]): FieldSetting => F(id, label, note, kind, spots, 'red');

export const FIELDS: readonly FieldSetting[] = [
  F('attack-pace', 'Attacking', 'Three slips and a gully for the new ball', 'pace', ['First slip', 'Second slip', 'Third slip', 'Gully', 'Cover point', 'Mid-off', 'Mid-on', 'Mid-wicket', 'Fine leg']),
  F('standard-pace', 'Standard', 'Two slips, singles saved', 'pace', ['First slip', 'Second slip', 'Backward point', 'Cover', 'Mid-off', 'Mid-on', 'Mid-wicket', 'Square leg', 'Fine leg']),
  F('powerplay', 'Powerplay', 'Two men out, one slip', 'pace', ['First slip', 'Backward point', 'Cover', 'Mid-off', 'Mid-on', 'Mid-wicket', 'Square leg', 'Third man', 'Fine leg'], 'white'),
  F('middle-pace', 'Middle overs', 'Four in the deep square', 'pace', ['Third man', 'Backward point', 'Cover', 'Mid-off', 'Mid-on', 'Mid-wicket', 'Deep square leg', 'Fine leg', 'Deep cover'], 'white'),
  F('death', 'Death', 'Everyone back for the yorker', 'pace', ['Short third', 'Point', 'Deep cover', 'Long-off', 'Long-on', 'Deep mid-wicket', 'Deep square leg', 'Short fine leg', 'Extra cover'], 'white'),
  F('bouncer', 'Leg-side trap', 'Men back for the hook', 'pace', ['First slip', 'Gully', 'Cover', 'Mid-off', 'Mid-on', 'Short leg', 'Deep backward square', 'Deep mid-wicket', 'Fine leg']),
  F('attack-spin', 'Around the bat', 'Slip, silly point and short leg', 'spin', ['Slip (to spin)', 'Silly point', 'Short leg', 'Cover', 'Extra cover', 'Mid-off', 'Mid-on', 'Mid-wicket', 'Backward square']),
  F('standard-spin', 'Standard spin', 'Slip in, two out', 'spin', ['Slip (to spin)', 'Backward point', 'Cover', 'Extra cover', 'Mid-off', 'Mid-on', 'Mid-wicket', 'Deep mid-wicket', 'Backward square']),
  F('middle-spin', 'Boundary riders', 'Five on the rope for the slog', 'spin', ['Short third', 'Point', 'Deep cover', 'Extra cover', 'Long-off', 'Long-on', 'Deep mid-wicket', 'Deep square leg', 'Short fine leg'], 'white'),
  // Test cricket: catchers first
  T('test-four-slips', 'Four slips', 'Four slips and a gully: everything for the edge', 'pace', 'First slip', 'Second slip', 'Third slip', 'Fourth slip', 'Gully', 'Point', 'Mid-off', 'Mid-on', 'Square leg'),
  T('test-new-ball', 'New ball', 'Three slips and a gully, square leg up', 'pace', 'First slip', 'Second slip', 'Third slip', 'Gully', 'Cover point', 'Mid-off', 'Mid-on', 'Square leg', 'Fine leg'),
  T('test-seven-two', 'Seven-two', 'Seven on the off side: bowl outside off and wait', 'pace', 'First slip', 'Second slip', 'Third slip', 'Gully', 'Backward point', 'Cover', 'Mid-off', 'Mid-on', 'Mid-wicket'),
  T('test-umbrella', 'Umbrella', 'A ring of catchers round both edges, one at short leg', 'pace', 'First slip', 'Second slip', 'Third slip', 'Gully', 'Leg slip', 'Short leg', 'Cover', 'Mid-off', 'Mid-on'),
  T('test-short-ball', 'Short-ball trap', 'Two back for the hook, two in for the fend', 'pace', 'First slip', 'Gully', 'Leg gully', 'Short leg', 'Deep backward square', 'Deep mid-wicket', 'Point', 'Mid-off', 'Mid-on'),
  T('test-reverse', 'Reverse swing', 'Straight men and a short mid-wicket for the full, late ball', 'pace', 'First slip', 'Backward point', 'Cover', 'Straight mid-off', 'Straight mid-on', 'Short mid-wicket', 'Mid-wicket', 'Square leg', 'Fine leg'),
  T('test-in-out', 'In-out', 'Catchers in, sweepers out, the ones on offer', 'pace', 'First slip', 'Second slip', 'Gully', 'Deep point', 'Cover', 'Mid-off', 'Mid-on', 'Deep square leg', 'Fine leg'),
  T('test-sweepers', 'Sweepers', 'Boundaries shut: make them run every one', 'pace', 'First slip', 'Third man', 'Deep point', 'Cover', 'Mid-off', 'Mid-on', 'Mid-wicket', 'Deep square leg', 'Fine leg'),
  T('test-off-spin', 'Off-spin', 'Slip, silly point, short leg, and men for the drive', 'spin', 'Slip (to spin)', 'Silly point', 'Short leg', 'Cover', 'Extra cover', 'Mid-off', 'Mid-on', 'Mid-wicket', 'Backward square'),
  T('test-left-arm', 'Left-arm spin', 'Slip, gully and silly point for the one that turns away', 'spin', 'Slip (to spin)', 'Gully (to spin)', 'Silly point', 'Short leg', 'Cover', 'Extra cover', 'Mid-off', 'Mid-on', 'Mid-wicket'),
  T('test-leg-spin', 'Leg-spin', 'A slip and a short cover; the sweep is guarded', 'spin', 'Slip (to spin)', 'Backward point', 'Cover', 'Short extra cover', 'Mid-off', 'Mid-on', 'Mid-wicket', 'Short leg', 'Deep backward square'),
  T('test-web', 'Spin web', 'Six men round the bat', 'spin', 'Slip (to spin)', 'Leg slip (to spin)', 'Silly point', 'Short leg', 'Silly mid-off', 'Short mid-wicket', 'Cover', 'Mid-off', 'Mid-on'),
  T('test-spin-spread', 'Spin, spread', 'One slip, and riders for the big shot', 'spin', 'Slip (to spin)', 'Backward point', 'Deep cover', 'Extra cover', 'Mid-off', 'Mid-on', 'Mid-wicket', 'Deep mid-wicket', 'Deep backward square'),
];
/** The settings a captain is offered with this ball in the bowler's hand, those made for it first. */
export function fieldsFor(kind: 'pace' | 'spin', ball: BallKind): FieldSetting[] {
  return FIELDS.filter((f) => (f.for === kind || f.for === 'any') && (!f.ball || f.ball === ball)).sort((a, b) => Number(!!b.ball) - Number(!!a.ball));
}
export const fieldById = (id: string): FieldSetting => FIELDS.find((f) => f.id === id) ?? FIELDS[1];

/** Inside the thirty-yard circle: 27.43 m from the line between the two middle stumps. */
export function insideCircle(x: number, y: number): boolean { return Math.hypot(x - clamp(x, 0, PITCH.length), y) <= 27.43 + 1.2; }
export function inPlay(x: number, y: number): boolean { return ROPE.k(x, y) < 0.985; }

/** Moves a point just inside the rope if it is over it. */
export function keepInside(x: number, y: number, limit = 0.93): [number, number] {
  const k = ROPE.k(x, y);
  if (k <= limit) return [x, y];
  const f = limit / k;
  return [ROPE.centreX + (x - ROPE.centreX) * f, ROPE.centreY + (y - ROPE.centreY) * f];
}

export function spotOf(name: PositionName, hand: Hand): [number, number] { const [x, y] = POSITIONS[name]; return keepInside(x, hand === 'left' ? -y : y, 0.955); }

/** Closest named position to a point, for labels while a fielder is dragged about. */
export function nameOf(x: number, y: number, hand: Hand): PositionName {
  const yy = hand === 'left' ? -y : y;
  let best: PositionName = 'Point', d = Infinity;
  for (const [n, p] of Object.entries(POSITIONS) as [PositionName, Spot][]) { const e = Math.hypot(p[0] - x, p[1] - yy); if (e < d) { d = e; best = n; } }
  return best;
}

/** So close to the bat that he wears a helmet: in front of it, or hard by it on the leg side. */
export const underHelmet = (x: number, y: number): boolean => x > -1 && x < 9 && Math.hypot(x, y) < 9;

export interface FieldCheck { ok: boolean; out: number; behindSquare: number; legSide: number; message: string }
/** Checks a field against the restrictions in force: men outside the circle, behind square on the leg side, on the leg side. */
export function checkField(spots: readonly Spot[], hand: Hand, maxOut: number, limited: boolean): FieldCheck {
  const s = hand === 'left' ? -1 : 1;
  let out = 0, behind = 0, leg = 0;
  for (const [x, y] of spots) { if (!insideCircle(x, y)) out++; if (y * s > 0.8) { leg++; if (x < 0.8) behind++; } }
  const message = out > maxOut ? `${out} men outside the circle: ${maxOut} allowed` : behind > 2 ? 'Only two fielders behind square on the leg side' : limited && leg > 5 ? 'No more than five on the leg side' : '';
  return { ok: !message, out, behindSquare: behind, legSide: leg, message };
}

/** Brings a field inside the law by pulling in whoever is furthest out. */
export function legalise(spots: [number, number][], hand: Hand, maxOut: number, limited: boolean): [number, number][] {
  const s = hand === 'left' ? -1 : 1;
  for (let guard = 0; guard < 12; guard++) {
    const c = checkField(spots, hand, maxOut, limited);
    if (c.ok) break;
    let worst = -1, score = -Infinity;
    spots.forEach(([x, y], i) => {
      const deep = !insideCircle(x, y), square = y * s > 0.8 && x < 0.8;
      const v = c.out > maxOut ? (deep ? Math.hypot(x - ROPE.centreX, y) : -1) : c.behindSquare > 2 ? (square ? 60 - Math.hypot(x, y) : -1) : y * s > 0.8 ? 60 - Math.abs(y) : -1;
      if (v > score) { score = v; worst = i; }
    });
    if (worst < 0) break;
    const [x, y] = spots[worst];
    if (c.out > maxOut) { const cx = clamp(x, 0, PITCH.length), d = Math.hypot(x - cx, y), f = 26 / d; spots[worst] = [cx + (x - cx) * f, y * f]; }
    else if (c.behindSquare > 2) spots[worst] = [Math.max(2.5, -x * 0.6 + 6), y];
    else spots[worst] = [x, -y];
  }
  return spots;
}

/** Eight compass-like sectors for commentary and wagon wheels. */
export function sectorOf(angle: number): string {
  const a = ((angle % 360) + 360) % 360;
  if (a < 20 || a >= 340) return 'straight'; if (a < 48) return 'extra cover'; if (a < 78) return 'cover'; if (a < 105) return 'point'; if (a < 160) return 'third man';
  if (a < 200) return 'behind the keeper'; if (a < 238) return 'fine leg'; if (a < 275) return 'square leg'; if (a < 315) return 'mid-wicket'; return 'mid-on';
}
