// What is written over a Masterclass: the name of the stroke with the one thing to look at, and a desk of buttons for the
// batter, the stroke, the speed and the place to watch from. It only asks; game.ts has the next ball bowled.
import { h, put, toggle } from '../core/dom.ts';
import { LOOKS, LOOK_LABEL, PUPILS, SPEEDS, SPEED_LABEL, labelOf } from './masterclass.ts';
import type { Choice, Masterclass } from './masterclass.ts';
import { DISCLAIMER } from './nations.ts';

export interface DeskActions { pick(c: Choice): void; pause(): void; leave(): void }

export class Desk {
  readonly root: HTMLElement;
  private readonly name = h('b'); private readonly stroke = h('span'); private readonly bar = h('i'); private readonly look = h('small'); private readonly ball = h('small.ball');
  private readonly who = h('button.name', { type: 'button', 'aria-expanded': 'false', title: 'All batters', onclick: () => this.list(!this.listed) });
  private readonly strokes = h('div.choice.strokes', { role: 'group', 'aria-label': 'Stroke' });
  private readonly speeds = h('div.choice', { role: 'group', 'aria-label': 'Speed' }); private readonly looks = h('div.choice', { role: 'group', 'aria-label': 'Seen from' });
  private readonly stop = h('button.quiet', { type: 'button', onclick: () => this.act.pause() });
  private readonly cast = h('div.cast', { hidden: true });
  private readonly act: DeskActions;
  private readonly k: Masterclass;

  constructor(k: Masterclass, act: DeskActions) {
    this.k = k; this.act = act;
    const turn = (label: string, mark: string, by: number): HTMLElement => h('button.turn', { type: 'button', 'aria-label': label, title: label, onclick: () => act.pick(k.nextBatter(by)) }, mark);
    this.root = h('section.masterclass', { hidden: true, 'aria-label': 'Masterclass' },
      h('div.caption.lesson.on', { role: 'status' }, this.name, this.stroke, this.bar, this.look, this.ball),
      h('div.desk', {}, this.cast,
        h('div.row', {}, h('div.batter', {}, turn('Batter before', '‹', -1), this.who, turn('Next batter', '›', 1)), this.strokes),
        h('div.row', {}, this.speeds, this.looks, h('div.choice', {}, this.stop, h('button.quiet', { type: 'button', onclick: () => act.leave() }, 'Menu', h('kbd', {}, 'Esc')))),
        h('p.small-print', {}, DISCLAIMER)));
    // the keys go on working after a click: nothing keeps hold of the space bar
    this.root.addEventListener('click', (e) => { if (e.detail) ((e.target as HTMLElement).closest('button') as HTMLElement | null)?.blur(); });
  }
  get listed(): boolean { return !this.cast.hidden; }
  /** how much of the picture the desk stands in front of, 0..1: the camera looks that much lower on a telephone */ share = 0; private seen = '';

  /** Everybody, side by side. */
  list(on: boolean): void {
    if (on) {
      const teams = [...new Set(PUPILS.map((p) => p.team))];
      this.cast.replaceChildren(...teams.map((t) => h('div', { style: { '--shirt': t.colours.shirt, '--trim': t.colours.trim } }, h('h3', {}, h('i'), t.name), h('div.choice', {}, ...PUPILS.filter((p) => p.team === t).map((p) => h('button', { type: 'button', class: p === this.k.pupil ? 'on' : undefined, onclick: () => { this.list(false); this.act.pick({ batter: p.player.signature }); } }, p.player.name))))));
    }
    this.cast.hidden = !on; this.who.setAttribute('aria-expanded', String(on));
    if (on) this.cast.querySelector<HTMLElement>('.on')?.focus({ preventScroll: true });
  }
  /** After any choice. */
  show(): void {
    const k = this.k, { player, team } = k.pupil, pressed = (on: boolean): Record<string, unknown> => ({ type: 'button', class: on ? 'on' : undefined, 'aria-pressed': String(on) });
    this.root.hidden = false;
    put(this.name, k.title); put(this.stroke, player.name); put(this.look, k.note.look); put(this.ball, k.bowled);
    this.who.replaceChildren(h('b', {}, player.name), h('span', {}, team.name));
    this.strokes.replaceChildren(...k.notes.map((n) => h('button', { ...pressed(n === k.note), onclick: () => this.act.pick({ stroke: n.stroke }) }, labelOf(n))));
    this.speeds.replaceChildren(...SPEEDS.map((s) => h('button', { ...pressed(s === k.speed), onclick: () => this.act.pick({ speed: s }) }, SPEED_LABEL[s])));
    this.looks.replaceChildren(...LOOKS.map((l) => h('button', { ...pressed(l === k.look), onclick: () => this.act.pick({ view: l }) }, LOOK_LABEL[l])));
    this.strokes.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  /** Every frame. */
  update(): void {
    const size = `${innerWidth}x${innerHeight}`;
    if (size !== this.seen && !this.listed) { this.seen = size; this.share = (this.root.lastElementChild as HTMLElement).offsetHeight / Math.max(1, innerHeight); }
    this.bar.style.setProperty('--k', this.k.k.toFixed(3));
    const word = this.k.paused ? 'Go on' : 'Stop';
    if (this.stop.firstChild?.textContent !== word) this.stop.replaceChildren(word, h('kbd', {}, 'Space'));
  }
  /** `H`: the picture alone. */
  bare(): void { this.list(false); toggle(this.root, 'bare', !this.root.classList.contains('bare')); }
  close(): void { this.list(false); this.root.hidden = true; toggle(this.root, 'bare', false); }
}
