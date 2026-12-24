// The Test challenge in the menu: two sides, the moments on offer with the stars already won, and the two elevens with a
// line on how each of them plays. It fills in a plan; the game does the rest.
import { h } from '../core/dom.ts';
import type { Child } from '../core/dom.ts';
import type { ChallengeBook, Profile } from '../core/profile.ts';
import { PITCHES } from '../physics/pitch-surface.ts';
import type { Plan } from './menus.ts';
import { DISCLAIMER, NATIONS } from './nations.ts';
import { SCENARIOS, goalText, scenariosFor, settingsFor, starText, stateOfPlay, tell } from './scenarios.ts';
import type { Scenario } from './scenarios.ts';
import { teamById } from './teams.ts';
import type { Player, Team } from './teams.ts';

/** What the menu lends to its pages. */
export interface MenuTools {
  profile: Profile;
  head(title: string, ...extra: Child[]): HTMLElement;
  choice<T extends string>(options: readonly (readonly [T, string])[], value: T, pick: (v: T) => void): HTMLElement;
  /** how good the opposition is */ opponents(): HTMLElement;
  elevens(): void; redraw(): void; start(p: Plan): void; sound(kind: 'select' | 'confirm'): void;
}

/** Three stars, the first `won` of them gold. */
export const stars = (won: number): HTMLElement => h('span.stars', { role: 'img', 'aria-label': won ? `${won} of 3 stars` : 'No stars yet' }, ...[1, 2, 3].map((n) => h('i', { class: n <= won ? 'on' : undefined })));

const HAND = { right: 'Right-hand bat', left: 'Left-hand bat' } as const;
/** What he does, in the words of a team sheet. */
export function roleOf(p: Player): string {
  const b = p.bowl;
  const bowls = !b ? '' : b.style === 'pace' ? `${b.arm}-arm ${b.pace >= 138 ? 'fast' : b.pace >= 130 ? 'fast-medium' : 'medium'}` : b.style === 'finger' ? (b.arm === 'left' ? 'left-arm spin' : 'off-spin') : b.arm === 'left' ? 'left-arm wrist spin' : 'leg-spin';
  return [HAND[p.hand], p.keeper ? 'keeper' : '', bowls].filter(Boolean).join(', ');
}

export class ChallengeMenu {
  private readonly t: MenuTools;
  private readonly book: ChallengeBook;
  private chosen: string;
  /** who bats first where that is open, and what the coin said */ private first: 0 | 1 = 0; private toss = '';

  constructor(tools: MenuTools) {
    this.t = tools; this.book = tools.profile.challenge;
    const known = (id: string): boolean => NATIONS.some((n) => n.id === id);
    if (!known(this.book.us) || !known(this.book.them) || this.book.us === this.book.them) { this.book.us = 'ind'; this.book.them = 'aus'; }
    this.chosen = this.list()[0].id;
  }
  private get us(): Team { return teamById(this.book.us); }
  private get them(): Team { return teamById(this.book.them); }
  private list(): Scenario[] { return scenariosFor(this.book.us, this.book.them); }
  private get scenario(): Scenario { const all = this.list(); return all.find((s) => s.id === this.chosen) ?? all[0]; }

  /** What it says on the front page. */
  note(): string { const n = SCENARIOS.reduce((sum, s) => sum + (this.book.stars[s.id] ?? 0), 0); return n ? `${n} of ${SCENARIOS.length * 3} stars` : 'Five nations and the greats, in whites'; }
  plan(): Plan { return { part: 'both', settings: settingsFor(this.scenario, this.book.us, this.book.them, this.first) }; }
  /** The one after this in the list, for whoever wants to go on. */
  after(id: string): Scenario { const all = this.list(); return all[(all.findIndex((s) => s.id === id) + 1) % all.length]; }
  choose(id: string): void { this.chosen = id; this.first = 0; this.toss = ''; }

  private pick(change: () => void): void { this.t.sound('select'); change(); this.t.redraw(); }
  private side(n: 0 | 1): HTMLElement {
    const mine = n ? 'them' : 'us', other = n ? 'us' : 'them';
    return h('div.team-list', { role: 'group', 'aria-label': n ? 'Opponents' : 'Your side' }, ...NATIONS.map((t) => h('button', {
      type: 'button', class: this.book[mine] === t.id ? 'on' : undefined, 'data-key': `${mine}-${t.id}`, 'aria-pressed': String(this.book[mine] === t.id), style: { '--shirt': t.colours.shirt, '--trim': t.colours.trim },
      onclick: () => this.pick(() => { if (this.book[other] === t.id) this.book[other] = this.book[mine]; this.book[mine] = t.id; this.choose(this.scenario.id); }),
    }, h('i'), h('span', {}, t.name))));
  }

  page(): HTMLElement {
    const s = this.scenario, all = this.list(), us = this.us, them = this.them, group = (title: string, list: Scenario[]): HTMLElement | null => (list.length ? h('div', {}, h('h3', {}, title), h('div.moments', {}, ...list.map((x) => this.card(x)))) : null);
    return h('section.sheet.challenge', { 'aria-label': 'Test challenge' },
      this.t.head('Test challenge', h('button.primary', { type: 'button', onclick: () => { this.t.sound('confirm'); this.t.start(this.plan()); } }, 'Start')),
      h('div.columns', {},
        h('div', {},
          h('div.sides-pick', {}, h('div', {}, h('h3', {}, 'Your side'), this.side(0)), h('div', {}, h('h3', {}, 'Opponents'), this.side(1))),
          h('button.quiet', { type: 'button', 'data-key': 'elevens', onclick: () => { this.t.sound('select'); this.t.elevens(); } }, 'See both elevens'),
          this.about(s, us, them), h('p.small-print', {}, DISCLAIMER)),
        h('div', {},
          group(`${us.name} against ${them.name}`, all.filter((x) => x.theme)), group(all.some((x) => x.theme) ? 'Any two sides' : 'Moments of a Test', all.filter((x) => !x.theme && x.goal.kind !== 'match')), group('Whole matches', all.filter((x) => x.goal.kind === 'match')))));
  }
  private card(s: Scenario): HTMLElement {
    const on = s.id === this.scenario.id;
    return h('button', { type: 'button', class: on ? 'on' : undefined, 'data-key': s.id, 'aria-pressed': String(on), onclick: (e: Event) => { const sheet = (e.currentTarget as HTMLElement).closest('.sheet')?.parentElement; this.pick(() => this.choose(s.id)); this.show(sheet); } }, h('b', {}, s.label), stars(this.book.stars[s.id] ?? 0), h('span', {}, h('em', {}, s.you === 'bat' ? 'Bat' : s.you === 'bowl' ? 'Bowl' : 'Play'), goalText(s)));
  }

  /** On a narrow screen the list is under the story of the chosen moment: go up and read it. */
  private show(root: HTMLElement | null | undefined): void { if (matchMedia('(max-width: 900px)').matches) root?.querySelector('.about')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }

  /** The chosen moment: how things stand, what is wanted, and what the stars cost. */
  private about(s: Scenario, us: Team, them: Team): HTMLElement {
    const won = this.book.stars[s.id] ?? 0, [two, three] = starText(s), row = (n: number, text: string): HTMLElement => h('li', { class: won >= n ? 'on' : undefined }, stars(n), h('span', {}, text));
    return h('div.about', {}, h('h3', {}, s.when), h('h2', {}, s.label), h('p', {}, tell(s.line, us.name, them.name)),
      h('ul.state', {}, ...[...stateOfPlay(s, us, them), PITCHES[s.pitch].label + ' pitch'].map((x) => h('li', {}, x))),
      s.you === 'both' ? h('div.toss', {}, this.t.choice<'0' | '1' | 'toss'>([['0', 'Bat first'], ['1', 'Bowl first'], ['toss', 'Toss a coin']], String(this.first) as '0' | '1', (v) => this.pick(() => { if (v === 'toss') this.flip(us, them, s); else { this.first = Number(v) as 0 | 1; this.toss = ''; } })), h('p.note', { role: 'status' }, this.toss)) : null,
      h('ul.prizes', {}, row(1, s.goal.kind === 'match' ? (s.limit ? 'Win the match' : 'Draw the match') : goalText(s)), row(2, two.charAt(0).toUpperCase() + two.slice(1)), row(3, three.charAt(0).toUpperCase() + three.slice(1))),
      this.t.opponents());
  }
  /** Win it and the choice is yours; lose it and their captain takes first use of a good pitch. */
  private flip(us: Team, them: Team, s: Scenario): void {
    if (Math.random() < 0.5) { this.toss = `${us.name} won the toss. Your choice.`; return; }
    this.first = s.pitch === 'green' ? 0 : 1; this.toss = `${them.name} won the toss and will ${this.first ? 'bat' : 'bowl'}.`;
  }

  elevens(): HTMLElement {
    const eleven = (t: Team): HTMLElement => h('div', { style: { '--shirt': t.colours.shirt, '--trim': t.colours.trim } }, h('h3', {}, h('i'), t.name), h('ol', {}, ...t.players.map((p) => h('li', {}, h('b', {}, p.name, t.captain?.id === p.id ? h('small', {}, 'captain') : null), h('span', {}, roleOf(p)), h('p', {}, p.note ?? '')))));
    return h('section.sheet.elevens', { 'aria-label': 'Both elevens' }, this.t.head('Both elevens'), h('div.columns', {}, eleven(this.us), eleven(this.them)), h('p.small-print', {}, DISCLAIMER));
  }
}
