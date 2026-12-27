// Strokes asked for by name. Nine keys lie under the right hand the way the field lies in front of a right-hander: leg side
// on the left, off side on the right. One key is a stroke, a second one held with it makes it another: over the top, with
// soft hands, or something altogether cheekier. Where the ball does not allow what was asked for, he plays what a
// batter's hands would do instead, and says so.
import { clamp } from '../core/math.ts';
import type { StrokeKind } from '../physics/cricket-swing.ts';
import { STROKES, chooseStroke, comesForward } from '../physics/cricket-swing.ts';
import type { BallRead, Stroke } from '../physics/cricket-swing.ts';

export type StrokeKey = 'pull' | 'push' | 'cover' | 'ground' | 'loft' | 'soft' | 'sweep' | 'flick' | 'cut';

/** The keys by their place on the keyboard, in rows of three. */
export const STROKE_KEYS: Readonly<Record<string, StrokeKey>> = { KeyU: 'pull', KeyI: 'push', KeyO: 'cover', KeyJ: 'ground', KeyK: 'loft', KeyL: 'soft', KeyN: 'sweep', KeyM: 'flick', Comma: 'cut' };
export const KEY_ROWS: readonly (readonly (readonly [key: string, code: string, what: string])[])[] = [
  [['U', 'KeyU', 'Pull'], ['I', 'KeyI', 'Push'], ['O', 'KeyO', 'Cover drive']],
  [['J', 'KeyJ', 'Drive'], ['K', 'KeyK', 'Loft'], ['L', 'KeyL', 'Defend']],
  [['N', 'KeyN', 'Sweep'], ['M', 'KeyM', 'Flick'], [',', 'Comma', 'Cut']],
];
/** The pairs worth learning, for the page of controls. */
export const PAIRS: readonly (readonly [keys: string, what: string])[] = [
  ['U K', 'Pull for six'], ['O K', 'Inside-out over cover'], ['J K', 'Everything, back over his head'], ['M K', 'Picked up over mid-wicket'], ['N K', 'Slog sweep'], [', K', 'Upper cut, over the slips'], ['I K', 'Chip over the infield'],
  ['U L', 'Short-arm jab'], ['O L', 'Push into the covers'], ['M L', 'Leg glance'], ['N L', 'Paddle, very fine'], [', L', 'Late cut, or a steer to third'],
  ['U J', 'Flat-batted down the ground'], ['O ,', 'Square drive'], ['N ,', 'Reverse sweep'], ['N O', 'Switch hit'], ['N M', 'Scoop over the keeper'], ['M ,', 'Reverse ramp'],
];

export interface Called {
  stroke: Stroke;
  /** what to call it before it is played */ name: string;
  /** why it is not what was asked for */ instead: string;
}
export interface Wish { /** where he is pointing, field angle in degrees */ aim: number; foot: 'front' | 'back' | 'auto' }

const FULL = 0.92, SOFT = 0.16;
/** Below this a ball is too full to hit across the line of, and above that it is too high to drive or sweep. */
const LOW = 0.48, HIGH = 1.12;

/** The stroke for the keys that are down, or null when none of them is a stroke. */
export function callStroke(keys: ReadonlySet<StrokeKey>, w: Wish, b: BallRead, own?: Partial<Record<StrokeKind, number>>, bold = false): Called | null {
  const on = (...k: StrokeKey[]): boolean => k.every((x) => keys.has(x)), loft = on('loft'), soft = on('soft') && !loft;
  const short = b.bounceX > (b.spin ? 5.2 : 7.6), back = w.foot === 'back' || (w.foot === 'auto' && short);
  let instead = '';
  /** Points it where he is pointing if the stroke can go there, and where it naturally goes if not. */
  const named = (kind: Exclude<StrokeKind, 'leave' | 'duck'>, name: string, power = soft ? SOFT : FULL, up = loft ? 0.96 : 0, natural?: number): Called => {
    const s = STROKES[kind], a = kind === 'scoop' && w.aim > 0 ? w.aim - 360 : w.aim, inside = a >= s.aimMin - 8 && a <= s.aimMax + 8;
    return { stroke: { kind, aim: clamp(inside ? a : natural ?? s.aim, s.aimMin, s.aimMax), power, loft: up, foot: s.foot === 'back' ? (w.foot === 'front' && s.fore ? 'front' : 'back') : back && s.plane === 'vertical' ? 'back' : 'front' }, name, instead };
  };
  /** One that belongs on the back foot, and is played off the front one when he asks for that. */
  const either = (kind: Exclude<StrokeKind, 'leave' | 'duck'>, name: string, power?: number, up?: number): Called => named(kind, w.foot === 'front' ? forward(name) : name, power, up);
  const plain = (mode: 'ground' | 'loft' | 'defend', power: number, name?: (k: StrokeKind) => string): Called => { const s = chooseStroke({ aim: w.aim, mode, foot: w.foot, power }, b, own, bold); return { stroke: s, name: name ? name(s.kind) : nameOf(s), instead }; };

  // across the line, on one knee
  if (on('sweep')) {
    if (on('flick')) return named('scoop', 'Scoop over the keeper', FULL, 0.9);
    if (b.height > HIGH && !on('cut') && !on('cover')) { instead = 'Too high to sweep'; return named(b.height > 1.35 ? 'hook' : 'pull', 'Pull'); }
    if (on('cover')) return named('switchhit', 'Switch hit', FULL, 0.9);
    if (on('cut')) return named('reversesweep', 'Reverse sweep', FULL, 0);
    if (loft) return named('slogsweep', 'Slog sweep');
    return soft ? named('paddle', 'Paddle sweep', SOFT, 0) : named('sweep', 'Sweep', FULL, 0);
  }
  if (on('flick', 'cut')) return named('reverseramp', 'Reverse ramp', FULL, 0.9);
  if (on('pull')) {
    if (on('ground') && b.height > LOW) return either('swat', 'Flat-batted down the ground', FULL, 0.45);
    if (b.height < LOW) {
      instead = 'Too full to pull';
      if (b.spin) return loft ? named('slogsweep', 'Slog sweep') : named('sweep', 'Sweep', FULL, 0);
      if (loft) return b.line < 0.08 ? named('pickup', 'Picked up over mid-wicket') : named('slog', 'Slog over mid-wicket');
      return b.line < 0.16 ? named('flick', 'Flick') : named('ondrive', 'On drive');
    }
    if (b.height > 1.36 && w.foot !== 'front') return named('hook', loft ? 'Hook for six' : 'Hook');
    if (soft) return either('jab', 'Short-arm jab', 0.5, 0);
    if (w.foot === 'front' || (w.foot === 'auto' && !short && (own?.frontpull ?? 0) > 0.05)) return named('frontpull', loft ? 'Front-foot pull for six' : 'Front-foot pull');
    return named('pull', loft ? 'Pull for six' : 'Pull');
  }
  if (on('cut')) {
    // no room for a cut to a ball at the body: it is worked away where it can be
    if (b.line < 0.02 && !on('cover')) { instead = 'No room to cut'; return b.height > LOW + 0.2 ? named('punch', 'Back-foot punch', soft ? SOFT : 0.7, 0) : named('drive', 'Straight drive', soft ? SOFT : 0.7, 0); }
    if (on('cover') || (b.height < LOW && !soft)) { if (!on('cover')) instead = 'Too full to cut'; return b.height > 0.95 ? either('cut', loft ? 'Cut over point' : 'Square cut') : named('squaredrive', loft ? 'Square drive in the air' : 'Square drive'); }
    if (soft) return short || b.spin ? either('latecut', 'Late cut', 0.6, 0) : named('steer', 'Steer to third', 0.6, 0);
    if (loft && b.height > 0.8) return either('uppercut', 'Upper cut');
    return either('cut', loft ? 'Cut over point' : 'Square cut');
  }
  if (on('cover')) {
    if (loft && b.height < HIGH) return named('insideout', 'Inside-out over cover');
    // on the back foot, or to one that gets up, the same stroke is played standing tall
    if (back || b.height > HIGH) return named('punch', soft ? 'Pushed into the covers' : 'Punched through cover', soft ? SOFT : FULL, 0, 44);
    return named('coverdrive', soft ? 'Pushed into the covers' : 'Cover drive', soft ? SOFT : FULL, 0);
  }
  if (on('flick')) {
    if (b.height > HIGH) { instead = 'Too high to flick'; return named('pull', loft ? 'Pull for six' : 'Pull'); }
    if (loft) return named('pickup', 'Picked up over mid-wicket');
    return soft ? named('glance', 'Leg glance', 0.6, 0) : named('flick', 'Flick');
  }
  if (on('push')) return loft ? plain('loft', 0.12, () => 'Chipped over the infield') : plain('ground', 0.1, () => 'Pushed for one');
  if (on('ground')) return loft ? plain('loft', 1) : soft ? plain('ground', 0.1, () => 'Pushed for one') : plain('ground', FULL);
  if (loft) return plain('loft', FULL);
  return on('soft') ? plain('defend', FULL) : null;
}

/** The same stroke with the weight going forward. */
const forward = (name: string): string => `Front-foot ${name.replace(/^Square /, '').replace(/^Flat-bat(ted)? down the ground$/, 'hit down the ground').toLowerCase()}`;
const UP: Partial<Record<StrokeKind, string>> = { loft: 'Lofted drive', insideout: 'Inside-out over cover', pull: 'Pull for six', frontpull: 'Front-foot pull for six', hook: 'Hook for six', cut: 'Cut over point' };
/** What a stroke is called while it is still only an idea. */
export function nameOf(s: Stroke): string {
  if (s.kind === 'leave') return 'Leave'; if (s.kind === 'duck') return 'Duck';
  const name = (s.loft > 0.4 ? UP[s.kind] : undefined) ?? STROKES[s.kind].label;
  return s.foot === 'front' && comesForward(s.kind) ? forward(name) : name;
}
