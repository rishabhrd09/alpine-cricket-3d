// The scorecard and what the analysts make of it: shown between innings, at the end, and whenever it is asked for.
import { h, toggle } from '../core/dom.ts';
import { dismissalText, innings, oversText, oversWords, runRate, totalExtras } from '../physics/cricket-rules.ts';
import type { BowlerLine, Hand, Innings } from '../physics/cricket-rules.ts';
import type { MatchController } from './match-controller.ts';
import type { Award } from './awards.ts';
import type { StoryLine } from './narrator.ts';
import { beehive, hideTip, overBars, pickBalls, pitchMap, wagonWheel, worm } from './charts.ts';

type Tab = 'card' | 'story' | 'wheel' | 'pitch' | 'worm';
const TABS: readonly (readonly [Tab, string])[] = [['card', 'Scorecard'], ['story', 'Ball by ball'], ['wheel', 'Wagon wheel'], ['pitch', 'Pitch map'], ['worm', 'Run rate']];
const rate = (runs: number, balls: number): string => (balls ? ((runs / balls) * 100).toFixed(1) : '');
const economy = (b: BowlerLine): string => (b.balls ? ((b.runs * 6) / b.balls).toFixed(2) : '');

export class Scorecard {
  readonly root: HTMLElement;
  private readonly body = h('div.card-body');
  private readonly tabs = h('div.tabs', { role: 'tablist' });
  private readonly sides = h('div.sides', { role: 'group', 'aria-label': 'Innings' });
  private readonly headline = h('p.headline');
  private readonly title = h('h2');
  private readonly actions = h('div.actions');
  private m: MatchController | null = null;
  private tab: Tab = 'card';
  private which = 0;
  private who = -1;
  /** everything the commentator has said */ story: readonly StoryLine[] = [];
  private awards: readonly Award[] = [];

  constructor() {
    this.root = h('section.sheet.scorecard', { hidden: true, 'aria-label': 'Scorecard' }, h('header', {}, h('div', {}, this.title, this.headline), this.actions), h('div.bar', {}, this.tabs, this.sides), this.body);
    this.tabs.append(...TABS.map(([id, label]) => h('button', { type: 'button', role: 'tab', 'data-id': id, onclick: () => { this.tab = id; this.who = -1; this.draw(); } }, label)));
  }
  get shown(): boolean { return !this.root.hidden; }

  open(m: MatchController, o: { title: string; headline: string; actions: { label: string; primary?: boolean; run: () => void }[]; tab?: Tab; /** set above the figures */ awards?: readonly Award[] }): void {
    this.m = m; this.which = m.match.current; this.tab = o.tab ?? 'card'; this.who = -1; this.awards = o.awards ?? [];
    this.title.textContent = o.title; this.headline.textContent = o.headline;
    this.actions.replaceChildren(...o.actions.map((a) => h(a.primary ? 'button.primary' : 'button.quiet', { type: 'button', onclick: a.run }, a.label)));
    this.root.hidden = false; this.draw();
    this.actions.querySelector<HTMLElement>('.primary')?.focus({ preventScroll: true });
  }
  close(): void { this.root.hidden = true; this.m = null; hideTip(); }
  /** One more thing the captain may choose, beside the way on. */
  offer(label: string, before: () => void): void {
    const on = this.actions.querySelector<HTMLElement>('.primary');
    on?.before(h('button.quiet', { type: 'button', onclick: () => { before(); on.click(); } }, label));
  }
  /** Stars and a line about them under the title; the next card wipes them. */
  crown(stars: HTMLElement, text: string, note: string): void { this.headline.replaceChildren(stars, h('span', {}, text), ...(note ? [h('b', {}, note)] : [])); }

  private draw(): void {
    const m = this.m;
    if (!m) return;
    hideTip();
    const all = m.match.innings, i = all[this.which] ?? innings(m.match), many = new Set(all.map((x) => x.side)).size < all.length;
    this.sides.replaceChildren(...all.map((x, n) => h('button', { type: 'button', class: n === this.which ? 'on' : undefined, onclick: () => { this.which = n; this.who = -1; this.draw(); } }, `${m.teams[x.side].name}${many ? (all.slice(0, n).some((q) => q.side === x.side) ? ' 2nd' : ' 1st') : ''}`)));
    this.sides.hidden = all.length < 2 || this.tab === 'worm';
    for (const b of this.tabs.children) { const on = (b as HTMLElement).dataset.id === this.tab; toggle(b, 'on', on); b.setAttribute('aria-selected', String(on)); }
    this.body.replaceChildren(...(this.tab === 'card' ? this.card(m, i) : this.tab === 'story' ? this.told() : this.tab === 'wheel' ? this.wheel(m, i) : this.tab === 'pitch' ? this.pitch(m, i) : [worm(m.match, m.teams.map((t) => t.short)), overBars(i, m.match.format.overs)]));
  }

  private card(m: MatchController, i: Innings): Node[] {
    const bat = m.teams[i.side].players, bowl = m.teams[1 - i.side].players, name = (id: number): string => bowl[id]?.short ?? '', e = i.extras, live = i === innings(m.match) && !i.closed;
    const rows = i.batters.map((b, n) => {
      const here = live && (n === i.striker || n === i.nonStriker);
      return h(here ? 'tr.in' : 'tr', {}, h('th', { scope: 'row' }, bat[b.id].name, here ? h('span.star', { title: 'Not out' }, n === i.striker ? ' *' : '') : null), h('td.how', {}, b.out ? dismissalText(b.out, name) : live ? 'batting' : 'not out'), h('td.big', {}, b.runs), h('td', {}, b.balls), h('td', {}, b.fours), h('td', {}, b.sixes), h('td', {}, rate(b.runs, b.balls)));
    });
    const waiting = bat.filter((p) => !i.batters.some((b) => b.id === p.id)).map((p) => p.name);
    const extras = [[e.byes, 'b'], [e.legbyes, 'lb'], [e.wides, 'w'], [e.noballs, 'nb']].filter(([n]) => n).map(([n, k]) => `${k} ${n}`).join(', ');
    const table = (head: readonly string[], body: Node[], cls: string): HTMLElement => h('table', { class: cls }, h('thead', {}, h('tr', {}, ...head.map((t, n) => h('th', { scope: 'col', class: n < (cls === 'bat' ? 2 : 1) ? (n ? 'left how' : 'left') : undefined }, t)))), h('tbody', {}, ...body));
    const lead = this.which === m.match.current && this.awards.length ? [h('div.awards', {}, ...this.awards.map((a) => h('div', {}, h('span', {}, a.label), h('b', {}, a.name), h('span', {}, a.note))))] : [];
    return [...lead, h('div.columns', {},
      h('div', {}, table([m.teams[i.side].name, '', 'R', 'B', '4s', '6s', 'SR'], rows, 'bat'),
        h('p.total', {}, h('span', {}, `Extras ${totalExtras(i)}${extras ? ` (${extras})` : ''}`), h('b', {}, `${i.runs}/${i.wickets}${i.declared ? ' dec' : ''}`), h('span', {}, `${oversWords(i.balls)}, ${runRate(i).toFixed(2)} an over`)),
        waiting.length ? h('p.note', {}, `${i.closed ? 'Did not bat' : 'Still to bat'}: ${waiting.join(', ')}`) : null),
      h('div', {}, table(['Bowling', 'O', 'M', 'R', 'W', 'Econ', 'Dots'], i.bowlers.map((b) => h('tr', {}, h('th', { scope: 'row' }, bowl[b.id].name), h('td', {}, oversText(b.balls)), h('td', {}, b.maidens), h('td', {}, b.runs), h('td.big', {}, b.wickets), h('td', {}, economy(b)), h('td', {}, b.dots))), 'attack'),
        i.fow.length ? h('div.fow', {}, h('h3', {}, 'Fall of wickets'), h('p', {}, i.fow.map((f, n) => `${n + 1}-${f.runs} (${bat[f.batter]?.short ?? ''}, ${oversText(f.balls)})`).join(', '))) : null))];
  }

  /** Ball by ball, the latest first. */
  private told(): Node[] {
    const list = this.story.filter((l) => l.innings === this.which);
    if (!list.length) return [h('p.note', {}, 'Nothing told yet. Balls that were simulated are only in the figures.')];
    return [h('ol.story', { tabindex: '0' }, ...[...list].reverse().map((l) => h('li', { 'data-tone': l.tone || undefined }, h('b', {}, l.at), h('span', {}, l.text), h('i', {}, l.score))))];
  }
  /** A row of names to narrow a chart to one person. */
  private people(list: readonly { id: number; label: string }[], all: string): HTMLElement {
    const b = (id: number, label: string): HTMLElement => h('button', { type: 'button', class: id === this.who ? 'on' : undefined, onclick: () => { this.who = id; this.draw(); } }, label);
    return h('div.people', { role: 'group' }, b(-1, all), ...list.map((x) => b(x.id, x.label)));
  }
  private handOf(m: MatchController, i: Innings): (id: number) => Hand { const p = m.teams[i.side].players; return (id) => p[id]?.hand ?? 'right'; }
  private wheel(m: MatchController, i: Innings): Node[] {
    const p = m.teams[i.side].players, balls = pickBalls(i, this.who < 0 ? {} : { batter: this.who }), line = i.batters.find((b) => b.id === this.who);
    return [this.people(i.batters.filter((b) => b.balls).map((b) => ({ id: b.id, label: `${p[b.id].short} ${b.runs}` })), 'Everyone'), h('div.columns.centre', {}, wagonWheel(balls, this.handOf(m, i)), h('div.figures', {}, ...this.numbers(line ? [['Runs', String(line.runs)], ['Balls', String(line.balls)], ['Strike rate', rate(line.runs, line.balls) || '0'], ['Fours and sixes', `${line.fours} / ${line.sixes}`]] : [['Total', `${i.runs}/${i.wickets}`], ['From boundaries', `${balls.reduce((a, b) => a + (b.boundary || 0), 0)}`], ['Scoring strokes', `${balls.filter((b) => b.batRuns > 0).length} of ${balls.filter((b) => b.legal).length}`]])))];
  }
  private pitch(m: MatchController, i: Innings): Node[] {
    const p = m.teams[1 - i.side].players, balls = pickBalls(i, this.who < 0 ? {} : { bowler: this.who }), hand = this.handOf(m, i), style = p[this.who >= 0 ? this.who : (i.bowlers[0]?.id ?? 0)]?.bowl?.style ?? 'pace';
    return [this.people(i.bowlers.map((b) => ({ id: b.id, label: `${p[b.id].short} ${b.wickets}-${b.runs}` })), 'All bowlers'), h('div.columns.centre', {}, pitchMap(balls, hand, style), h('div', {}, h('h3', {}, 'As they passed the stumps'), beehive(balls, hand)))];
  }
  private numbers(list: [string, string][]): Node[] { return list.map(([k, v]) => h('div.figure', {}, h('b', {}, v), h('span', {}, k))); }
}
