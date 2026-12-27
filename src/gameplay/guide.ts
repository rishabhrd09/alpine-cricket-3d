// The page a pause opens on: what the hands can do right now, in pictures of keys. Batting, bowling, the webcam and the
// gamepad have a side each; whoever is batting finds batting, and so on.
import { h } from '../core/dom.ts';
import type { Child } from '../core/dom.ts';
import { DELIVERIES } from '../physics/cricket-bowling.ts';
import type { DeliveryKind } from '../physics/cricket-bowling.ts';
import { KEY_ROWS, PAIRS } from './stroke-keys.ts';

export type Doing = 'bat' | 'bowl' | 'webcam' | 'pad';
export interface GuideFor { doing: Doing; /** the bowler's own balls, in the order of their keys */ balls?: readonly DeliveryKind[]; bowler?: string }

const NUMBERS = '1234567890-';
const cap = (k: string): HTMLElement => h('kbd', {}, k), caps = (k: string): HTMLElement[] => k.split(' ').map((x) => (x === 'to' ? h('em', {}, x) : cap(x)));
const list = (rows: readonly (readonly [string, string])[], close = false): HTMLElement => h(close ? 'ul.pairs.close' : 'ul.pairs', {}, ...rows.map(([k, what]) => h('li', {}, h('span.keys', {}, ...caps(k)), h('span', {}, what))));
const moves = (rows: readonly (readonly [string, string])[]): HTMLElement => h('dl.moves', {}, ...rows.map(([you, he]) => h('div', {}, h('dt', {}, you), h('dd', {}, he))));

/** Nine keys as they lie on the keyboard. The screen has the same picture while he bats. */
export const strokePad = (): HTMLElement => h('div.strokepad', { 'aria-label': 'Stroke keys' }, ...KEY_ROWS.map((r) => h('div', {}, ...r.map(([k, code, what]) => h('span', { 'data-code': code }, cap(k), what)))));

/** What to do in front of the camera, and what he plays for it. */
const WEBCAM: readonly (readonly [string, string])[] = [
  ['Step forward, swing straight', 'Drive. Swing towards cover or mid-on and it goes there'], ['Finish with your hands high', 'The same stroke over the top; towards cover, inside-out'], ['Step back, swing straight', 'Back-foot punch. With a high finish, flat-batted down the ground'],
  ['Swing flat across your chest', 'Pull. Finish high for six; step into it for a front-foot pull; keep it short for a jab'], ['Swing flat to the off side', 'Cut, off the foot you step on to. Gently for a late cut, high for an upper cut'], ['Roll the wrists to leg', 'Flick. Gently for a glance, high to pick it up'],
  ['Down on one knee, swing across', 'Sweep. High for a slog sweep, gently for a paddle'], ['Down on one knee, swing flat to the off side', 'Reverse sweep. High for a switch hit'], ['Down on one knee, lift it gently straight up', 'Scoop over the keeper'], ['Hold the bat still in front of you', 'Defend, forward or back with your feet'], ['Crouch with quiet hands', 'Duck'],
];
const PAGES: Record<Doing, readonly [string, (o: GuideFor) => Child[]]> = {
  bat: ['Batting', () => [
    h('div.two', {},
      h('div', {}, h('h3', {}, 'One key, one stroke'), strokePad(),
        list([['A D', 'Aim, or use the mouse. A tap moves to the next gap'], ['W S', 'Hold for front foot or back foot, for any stroke but the ones on one knee'], ['Z X', 'Across the crease before the ball'], ['Shift', 'Down the pitch to it'], ['Q', 'Leave it, or duck'], ['G', 'Attacking mode, in anything but a Test'], ['Space', 'After the stroke: run. S sends him back']])),
      h('div', {}, h('h3', {}, 'Two together'), list(PAIRS, true))),
    h('p.note', {}, 'Press as the ball reaches the batter. Or press early and hold: he shapes up for it, you can still add a second key, and he plays it when you let go.'),
    h('p.note', {}, 'In attacking mode he moves with your aim as the ball is bowled: across his stumps when you aim to leg, away to leg when you aim to the off side, back in his crease if you hold S. Then no stroke is out of the book: K goes over square leg from outside off, down on one knee, or over the keeper if you aim behind you.'),
  ]],
  bowl: ['Bowling', (o) => [
    h('div.two', {},
      h('div', {}, h('h3', {}, 'Before you run in'), list([['1 to -', 'Choose the ball'], ['W A S D', 'Move the target, or use the mouse'], ['Q E', 'Tilt the seam: which way it swings'], ['Z X', 'Less effort, more effort'], ['Tab', 'Over or round the wicket'], ['F', 'Set the field']]),
        h('h3', {}, 'The run-up'), list([['Space', 'Start running in'], ['Space', 'As the marker reaches Gather'], ['Space', 'As it reaches Release. Past the red line is a no-ball']])),
      h('div', {}, h('h3', {}, o.bowler ? `What ${o.bowler} can bowl` : 'The balls'), o.balls ? h('ul.pairs.close', {}, ...o.balls.map((k, i) => h('li', {}, h('span.keys', {}, cap(NUMBERS[i] ?? '')), h('span', {}, h('b', {}, DELIVERIES[k].label), ` ${DELIVERIES[k].note}`)))) : list([['1 to -', 'Each bowler has his own list, shown at the side of the picture']]))),
    h('p.note', {}, 'Nothing hurries you before the run-up: the match waits until you press Space.'),
  ]],
  webcam: ['Webcam', () => [
    h('h3', {}, 'Your body is the control'), moves(WEBCAM),
    h('p.note', {}, 'Raise both hands above your head to pause, and again to go on. Walk out of the picture and the match waits for you.'),
  ]],
  pad: ['Gamepad', () => [
    h('div.two', {},
      h('div', {}, h('h3', {}, 'Batting'), list([['LS', 'Aim'], ['Up Down', 'On the D-pad: front foot or back foot for this ball. Press again to leave it to him'], ['RS', 'Flick it where you want the ball: he plays that stroke'], ['RT', 'Held with a flick: over the top'], ['LT', 'Held with a flick: soft hands'], ['A', 'Along the ground'], ['B', 'Over the top'], ['A B', 'Together: everything'], ['X', 'Defend'], ['LB', 'Leave'], ['RB', 'Down the pitch'], ['Y', 'Run'], ['RS', 'Pressed in: next camera']])),
      h('div', {}, h('h3', {}, 'Bowling'), list([['LS', 'Move the target'], ['RS', 'Tilt the seam'], ['LT RT', 'Less effort, more effort'], ['LB RB', 'Change the ball'], ['X', 'Over or round the wicket'], ['Y', 'Set the field'], ['A', 'Run in, gather, release']]))),
  ]],
};

export function guide(o: GuideFor): HTMLElement {
  const page = h('div.page'), tabs = (Object.keys(PAGES) as Doing[]).map((id) => h('button', { type: 'button', role: 'tab', 'data-id': id, onclick: () => show(id) }, PAGES[id][0]));
  const show = (id: Doing): void => { for (const t of tabs) { const on = t.dataset.id === id; t.classList.toggle('on', on); t.setAttribute('aria-selected', String(on)); } page.replaceChildren(...PAGES[id][1](o).filter((c): c is Node => c instanceof Node)); page.scrollTop = 0; };
  show(o.doing);
  return h('section.guide', { 'aria-label': 'How to play' }, h('div.tabs', { role: 'tablist' }, ...tabs), page);
}
