// Menus: the front page over the valley, setting up a match, settings, controls, the career book, and the pause.
import { h, put, toggle } from '../core/dom.ts';
import type { Child } from '../core/dom.ts';
import type { Career, Profile, Settings, Stand } from '../core/profile.ts';
import { onDesktop } from '../core/profile.ts';
import { QUALITY, QUALITY_ORDER } from '../core/quality.ts';
import type { QualityName } from '../core/quality.ts';
import { canSpeak } from '../core/voice.ts';
import { CONDITIONS } from '../physics/conditions.ts';
import { SKIES } from '../physics/weather-play.ts';
import type { Sky } from '../physics/weather-play.ts';
import type { TimeOfDay } from '../physics/conditions.ts';
import { PITCHES } from '../physics/pitch-surface.ts';
import type { PitchType } from '../physics/pitch-surface.ts';
import { FORMATS, oversText } from '../physics/cricket-rules.ts';
import type { FormatId } from '../physics/cricket-rules.ts';
import { CAMERAS } from './cameras.ts';
import { DEFAULT_SETTINGS } from './match-controller.ts';
import type { AssistLevel, BallSpeed, MatchSettings } from './match-controller.ts';
import { DISCLAIMER, NATIONS } from './nations.ts';
import { EVERYBODY, teamById } from './teams.ts';
import type { Team } from './teams.ts';
import { ChallengeMenu } from './challenge-menu.ts';
import { guide } from './guide.ts';
import type { GuideFor } from './guide.ts';

export type Screen = 'home' | 'setup' | 'challenge' | 'elevens' | 'settings' | 'controls' | 'career' | 'pause' | 'simulate';
/** What the person does: everything for their side, one discipline, both sides on one keyboard, or nothing but watch. */
export type Part = 'both' | 'bat' | 'bowl' | 'two' | 'watch';
const PART_NOTE: Record<Part, string> = {
  both: 'You bat and bowl for your side.', bat: 'You bat for your side; the computer does the bowling.', bowl: 'You bowl for your side; the computer does the batting.',
  two: 'You play both teams. The keys bowl until the ball is let go, and then they bat: alone, or two of you at one keyboard.', watch: 'The computer plays both sides.',
};
export interface Plan { settings: Partial<MatchSettings>; part: Part; /** the tied match this Super Over decides */ decides?: Plan }
export interface MenuActions {
  start(p: Plan): void; roam(): void; film(): void; masterclass(): void; resume(): void; quit(): void; scorecard(): void; webcam(): void; simulate(balls: number | 'innings' | 'wicket'): void; declare(): void; again(): void; carryOn(): void; restart(): void;
  /** the quality this machine was measured to manage, once it is known */ better(): QualityName | null;
  changed(s: Settings): void; fullscreen(): void; time(t: TimeOfDay, sky: Sky): void; sound(kind: 'move' | 'select' | 'back' | 'confirm'): void;
}

const PLAYABLE: readonly FormatId[] = ['superover', 't5', 't10', 't20', 'odi', 'test', 'chase', 'nets'];
/** The same menu in whites: the whole Test match, or one innings each of so many overs. */
const IN_WHITES: readonly { sitting?: number; label: string; note: string }[] = [
  { label: 'Test match', note: 'Two innings each over five days, with new balls, declarations and the follow-on' }, { sitting: 50, label: 'A day in whites', note: 'One innings each of 50 overs' }, { sitting: 20, label: 'Twenty overs in whites', note: 'One innings each, done in a sitting' },
];
export const TIME_LABEL: Record<TimeOfDay, string> = { morning: 'Morning dew', midday: 'Midday', golden: 'Golden hour', dusk: 'Floodlit dusk', overcast: 'Overcast' };
const HELP_NOTE: Record<AssistLevel, string> = {
  arcade: 'A ring shows where the ball will pitch and when to press, and the bat finds it.', authentic: 'You read the length and pick the moment.', raw: 'Nothing is corrected. With the webcam, your bat is the bat.',
};
const SPEED_NOTE: Record<BallSpeed, string> = {
  real: 'As in the middle: a fast ball takes half a second to reach you, a spinner eight tenths.', easy: 'Everything a fifth slower until you hit it.', slow: 'A third slower until you hit it, to learn on.',
};
/** The cameras most people play from, and his own if it is another. */
function standing(main: Stand, now: Stand): [Stand, string][] {
  const usual: Stand[] = main === 'chase' ? ['chase', 'helmet', 'broadcast', 'square'] : ['bowler', 'broadcast', 'stump', 'square'], name = (id: Stand): string => (id === 'chase' ? 'Behind the batter' : id === 'bowler' ? 'With the bowler' : CAMERAS.find((c) => c.id === id)?.label ?? id);
  return (usual.includes(now) ? usual : [...usual, now]).map((id) => [id, name(id)]);
}
const SPEEDS: [BallSpeed, string][] = [['real', 'Real'], ['easy', 'Easier'], ['slow', 'Slow']];
const CONTROLS: readonly (readonly [string, readonly (readonly [string, string])[]])[] = [
  ['Batting', [['A D or mouse', 'Aim the stroke'], ['J or left click', 'Along the ground'], ['K or right click', 'Over the top'], ['L', 'Defend'], ['U I O', 'Pull, push for one, cover drive'], ['N M ,', 'Sweep, flick, cut'], ['K with another', 'The same stroke in the air'], ['L with another', 'The same stroke with soft hands'], ['Hold', 'Shapes up early; let go to play it'], ['W S', 'Front foot, back foot'], ['Z X', 'Across the crease before the ball'], ['Shift', 'Down the pitch'], ['Q', 'Leave, or duck'], ['G', 'Attacking mode on or off, not in Tests']]],
  ['Running', [['W or Space', 'Run'], ['S', 'Wait, or go back'], ['E', 'Dive for the line']]],
  ['Bowling', [['W A S D or mouse', 'Move the target'], ['1 to 9, 0 and -', 'Choose the delivery'], ['Q E', 'Tilt the seam'], ['Z X or wheel', 'Effort'], ['Tab', 'Over or round the wicket'], ['Space or click', 'Run in, gather, release'], ['F', 'Set the field']]],
  ['At any time', [['C', 'Webcam batting on or off'], ['1 to 9', 'Cameras, at any moment; 8 the ball, 9 side on. Shift and a number while bowling'], ['R', 'Ask for a review'], ['B', 'Scorecard and charts'], ['Enter', 'Skip what is on the screen'], ['H', 'Show or hide the hints'], ['V', 'Walk about'], ['M', 'Back to the match'], ['F11', 'Fullscreen'], ['P or Esc', 'Pause, with the controls beside it']]],
  ['Masterclass', [['Left and right', 'Another batter'], ['Up and down', 'Another stroke'], ['1 to 4', 'Side on, front, behind, hands'], ['S', 'Full, half or quarter speed'], ['Space', 'Stop and go on'], [', and .', 'Wind the tape back and forward'], ['H', 'Show or hide the desk'], ['Esc', 'Menu']]],
  ['On foot', [['W A S D', 'Walk'], ['Shift', 'Jog'], ['Mouse', 'Look; click to hold the pointer'], ['E', 'Read what is in front of you'], ['T', 'Change the time of day'], ['M', 'Play a match']]],
  ['Gamepad', [['Left stick', 'Aim, or move the target'], ['A B X Y', 'Ground, loft, defend, run'], ['Right stick', 'Flick for a stroke; with the right trigger over the top, with the left one softly'], ['Bumpers', 'Leave and advance; change the delivery'], ['Right stick, bowling', 'Seam; triggers for effort'], ['D-pad left', 'The last ball in slow motion'], ['Back', 'Review'], ['Start', 'Pause']]],
];

export class Menus {
  readonly root = h('div.menus');
  screen: Screen | null = null;
  private readonly profile: Profile;
  private readonly act: MenuActions;
  private readonly quality: QualityName;
  private back: Screen | null = 'home';
  private plan: Plan;
  private inMatch = false;
  /** what the page beside the pause explains */ private how: GuideFor = { doing: 'bat' };
  private canDeclare = false;
  /** where the front page is passed over for once: back to the challenges after one of them */ landing: Screen | null = null;
  readonly challenge: ChallengeMenu;
  /** a challenge can be started again from the pause; one with a goal is not played by the computer */ private again = false; private canSimulate = true;

  constructor(profile: Profile, quality: QualityName, act: MenuActions) {
    this.profile = profile; this.act = act; this.quality = quality;
    const s = profile.setup;
    this.plan = { settings: { ...DEFAULT_SETTINGS, ...(s.format && PLAYABLE.includes(s.format) ? s : {}), assist: profile.settings.assist, difficulty: profile.settings.difficulty }, part: 'both' };
    // whites are for the nations and the greats, colours for anybody, whatever an older version of the game wrote down
    const book = profile.challenge;
    if (!this.plan.settings.teams?.every((id) => this.sides.some((t) => t.id === id))) this.plan.settings.teams = this.whites ? [book.us, book.them] : [...DEFAULT_SETTINGS.teams];
    this.challenge = new ChallengeMenu({
      profile, head: (title, ...extra) => this.head(title, ...extra), choice: (options, value, pick) => this.choice(options, value, pick), opponents: () => this.opponents(this.plan.settings as MatchSettings),
      elevens: () => this.open('elevens'), redraw: () => this.redraw(), start: (p) => act.start(p), sound: act.sound,
    });
    this.root.addEventListener('pointerover', (e) => { const b = (e.target as HTMLElement).closest('button'); if (b && b !== this.over) act.sound('move'); this.over = b; });
  }
  private over: Element | null = null;
  /** a match put away unfinished, in a few words */ waiting = '';

  open(screen: Screen, o: { inMatch?: boolean; canDeclare?: boolean; again?: boolean; simulate?: boolean; guide?: GuideFor } = {}): void {
    if (o.guide) this.how = o.guide;
    if (screen === 'home' && this.landing) { screen = this.landing; this.landing = null; }
    if (o.again !== undefined) this.again = o.again;
    if (o.simulate !== undefined) this.canSimulate = o.simulate;
    if (o.inMatch !== undefined) this.inMatch = o.inMatch;
    if (o.canDeclare !== undefined) this.canDeclare = o.canDeclare;
    if (screen === 'home' || screen === 'pause') this.back = null; else if (this.screen === 'home' || this.screen === 'pause') this.back = this.screen;
    if (screen === 'challenge') this.back = 'home'; else if (screen === 'elevens') this.back = 'challenge';
    this.screen = screen;
    this.root.dataset.screen = screen;
    this.root.replaceChildren(this.draw(screen));
    this.take();
  }
  /** The keys go to the button most wanted. */
  take(): void { this.root.querySelector<HTMLElement>('.primary, .nav button')?.focus({ preventScroll: true }); }
  /** Draws the page again after a choice, with the same scroll and the same button under the keys. */
  private redraw(): void {
    if (!this.screen) return;
    const top = this.root.querySelector('.sheet')?.scrollTop ?? 0, key = (document.activeElement as HTMLElement | null)?.dataset.key;
    this.root.replaceChildren(this.draw(this.screen));
    const sheet = this.root.querySelector('.sheet');
    if (sheet) sheet.scrollTop = top;
    if (key) this.root.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus({ preventScroll: true });
  }
  close(): void { this.screen = null; this.root.replaceChildren(); delete this.root.dataset.screen; }
  /** One step back; false when there is nowhere to go back to. */
  up(): boolean { if (!this.screen || !this.back) return false; this.act.sound('back'); this.open(this.back); return true; }
  /** The gamepad's way about: through whatever can be pressed. */
  step(by: number): void { const all = [...this.root.querySelectorAll<HTMLElement>('button, input')].filter((e) => e.offsetParent), i = all.indexOf(document.activeElement as HTMLElement); all[(i + by + all.length) % all.length]?.focus(); this.act.sound('move'); }
  nudge(by: number): void { const e = document.activeElement; if (e instanceof HTMLInputElement && e.type === 'range') { if (by > 0) e.stepUp(4); else e.stepDown(4); e.dispatchEvent(new Event('input', { bubbles: true })); } else this.step(by); }
  press(): void { (document.activeElement as HTMLElement | null)?.click(); }

  private draw(s: Screen): HTMLElement {
    switch (s) {
      case 'home': return this.home(); case 'setup': return this.setup(); case 'settings': return this.settings(); case 'controls': return this.controls(); case 'career': return this.career(); case 'challenge': return this.challenge.page(); case 'elevens': return this.challenge.elevens(); case 'pause': return this.pause(); case 'simulate': return this.busy();
    }
  }
  private go(label: string, run: () => void, note = '', cls = ''): HTMLElement { return h('button', { type: 'button', class: cls || undefined, onclick: () => { this.act.sound('select'); run(); } }, h('b', {}, label), note ? h('span', {}, note) : null); }

  private home(): HTMLElement {
    const f = FORMATS[this.plan.settings.format ?? 't5'], t = (id: string | undefined): string => (id ? teamById(id).name : '');
    return h('section.home', {}, h('h1', {}, 'Alpine Cricket'), h('nav.nav', { 'aria-label': 'Main menu' },
      this.waiting ? this.go('Continue', () => this.act.carryOn(), this.waiting, 'primary-nav') : null,
      this.go('Play', () => this.act.start(this.plan), `${this.whites ? IN_WHITES.find((w) => w.sitting === this.plan.settings.sitting)?.label ?? f.label : f.label}: ${t(this.plan.settings.teams?.[0])} and ${t(this.plan.settings.teams?.[1])}`, this.waiting ? '' : 'primary-nav'),
      this.go('Test challenge', () => this.open('challenge'), this.challenge.note()),
      this.go('Set up a match', () => this.open('setup'), 'White ball or red, five pitches, all weathers'),
      this.go('Nets', () => this.act.start({ part: 'bat', settings: { ...this.plan.settings, format: 'nets' } }), 'Bat for as long as you like'),
      this.go('Masterclass', () => this.act.masterclass(), 'Watch how each batter plays each stroke'),
      this.go('Walk the valley', () => this.act.roam(), 'The ground, the village and the lake'),
      this.go('Webcam batting', () => this.act.webcam(), 'Stand up and play the shots yourself'),
      this.go('Watch the film', () => this.act.film(), 'A day at the ground, played live'),
      h('div.minor', {}, this.go('Career', () => this.open('career')), this.go('Controls', () => this.open('controls')), this.go('Settings', () => this.open('settings')), this.go('Fullscreen', () => this.act.fullscreen()))));
  }

  // ---- setting up ----------------------------------------------------------------------------------------------------

  /** A red ball and white clothes: any of the ways to play a Test. */
  private get whites(): boolean { return this.plan.settings.format === 'test'; }
  private formats(p: MatchSettings, set: (c: Partial<MatchSettings>) => void): HTMLElement {
    const row = (on: boolean, label: string, note: string, change: Partial<MatchSettings>): HTMLElement => h('button', { type: 'button', class: on ? 'on' : undefined, onclick: () => set(change) }, h('b', {}, label), h('span', {}, note));
    return h('div', {}, h('h3', {}, 'Ball and dress'), this.choice<'white' | 'red'>([['white', 'White ball'], ['red', 'Red ball, whites']], this.whites ? 'red' : 'white', (v) => this.dress(v === 'red', set)), h('h3', {}, 'Format'),
      h('div.formats', { role: 'group' }, ...(this.whites ? IN_WHITES.map((w) => row(p.sitting === w.sitting, w.label, w.note, { format: 'test', sitting: w.sitting })) : PLAYABLE.filter((id) => id !== 'test').map((id) => row(p.format === id, FORMATS[id].label, FORMATS[id].note, { format: id })))),
      h('p.small-print', {}, DISCLAIMER));
  }
  /** Who can play: the nations and the greats with either ball, the valley's own sides in colours only. */
  private get sides(): readonly Team[] { return this.whites ? NATIONS : EVERYBODY; }
  /** the sides last chosen in colours */ private coloured: [string, string] = [...DEFAULT_SETTINGS.teams];
  /** Changing the ball changes who is playing: those of the challenge in whites, those of the last match in colours. */
  private dress(red: boolean, set: (c: Partial<MatchSettings>) => void): void {
    if (red === this.whites) return;
    const c = this.profile.challenge;
    if (red) this.coloured = [...(this.plan.settings.teams ?? this.coloured)];
    set(red ? { format: 'test', teams: [c.us, c.them] } : { format: 't5', sitting: undefined, teams: [...this.coloured] });
  }
  private opponents(p: MatchSettings): HTMLElement {
    return this.slider('Opponents', p.difficulty, (v) => { p.difficulty = this.profile.settings.difficulty = v; this.act.changed(this.profile.settings); }, (v) => (v < 0.25 ? 'Club side' : v < 0.6 ? 'First class' : v < 0.85 ? 'International' : 'World beaters'));
  }
  private setup(): HTMLElement {
    const p = this.plan.settings as MatchSettings, redraw = (): void => { const y = this.root.querySelector('.sheet')?.scrollTop ?? 0; this.root.replaceChildren(this.setup()); const n = this.root.querySelector('.sheet'); if (n) n.scrollTop = y; };
    const set = (change: Partial<MatchSettings>): void => { this.act.sound('select'); Object.assign(this.plan.settings, change); this.profile.setup = { ...this.profile.setup, ...change }; redraw(); };
    const team = (side: 0 | 1): HTMLElement => h('div.team-list', { role: 'group', 'aria-label': side ? 'Opponents' : 'Your side' }, ...this.sides.map((t) => h('button', { type: 'button', class: p.teams[side] === t.id ? 'on' : undefined, style: { '--shirt': t.colours.shirt, '--trim': t.colours.accent }, onclick: () => { const q: [string, string] = [...p.teams]; if (q[1 - side] === t.id) q[1 - side] = q[side]; q[side] = t.id; set({ teams: q }); } }, h('i'), h('span', {}, t.name))));
    const single = p.format === 'nets' || p.format === 'chase';
    return h('section.sheet.setup', { 'aria-label': 'Set up a match' },
      this.head('Set up a match', h('button.primary', { type: 'button', onclick: () => { this.act.sound('confirm'); this.act.start(this.plan); } }, 'Start')),
      h('div.columns', {},
        this.formats(p, set),
        h('div', {},
          h('div.sides-pick', {}, h('div', {}, h('h3', {}, 'Your side'), team(0)), h('div', {}, h('h3', {}, 'Opponents'), team(1))),
          h('h3', {}, 'You play'), this.choice<Part>([['both', 'Everything'], ['bat', 'Batting'], ['bowl', 'Bowling'], ['two', 'Both sides'], ['watch', 'Just watch']], this.plan.part, (v) => { this.act.sound('select'); this.plan.part = v; redraw(); }), h('p.note', {}, PART_NOTE[this.plan.part]),
          single ? null : h('div', {}, h('h3', {}, 'First innings'), this.choice<string>([['0', 'Your side bats'], ['1', 'They bat']], String(p.first), (v) => set({ first: Number(v) as 0 | 1 })))),
        h('div', {},
          h('h3', {}, 'Time and weather'), this.choice<TimeOfDay>((Object.keys(TIME_LABEL) as TimeOfDay[]).map((t) => [t, TIME_LABEL[t]]), p.tod, (v) => { this.act.time(v, p.sky ?? 'fair'); set({ tod: v }); }), h('div.gap'), this.choice<Sky>((Object.keys(SKIES) as Sky[]).map((k) => [k, SKIES[k].label]), p.sky ?? 'fair', (v) => { this.act.time(p.tod, v); set({ sky: v }); }), h('p.note', {}, SKIES[p.sky ?? 'fair'].note || CONDITIONS[p.tod].note),
          h('h3', {}, 'Pitch'), this.choice<PitchType>((Object.keys(PITCHES) as PitchType[]).map((t) => [t, PITCHES[t].label]), p.pitch, (v) => set({ pitch: v })), h('p.note', {}, PITCHES[p.pitch].note),
          h('h3', {}, 'Help'), this.choice<AssistLevel>([['arcade', 'Arcade'], ['authentic', 'Authentic'], ['raw', 'Raw 1:1']], p.assist, (v) => { this.profile.settings.assist = v; this.act.changed(this.profile.settings); set({ assist: v }); }), h('p.note', {}, HELP_NOTE[p.assist]),
          h('h3', {}, 'Ball speed'), this.choice<BallSpeed>(SPEEDS, this.profile.settings.ballSpeed, (v) => { this.profile.settings.ballSpeed = v; this.act.changed(this.profile.settings); set({ ballSpeed: v }); }), h('p.note', {}, SPEED_NOTE[this.profile.settings.ballSpeed]),
          this.whites ? null : h('div', {}, h('h3', {}, 'Your batting'), this.choice<'book' | 'attack'>([['book', 'By the book'], ['attack', 'Attacking']], this.profile.settings.attack ? 'attack' : 'book', (v) => { this.profile.settings.attack = v === 'attack'; this.act.changed(this.profile.settings); this.act.sound('select'); redraw(); }), h('p.note', {}, this.profile.settings.attack ? 'Open stance, on the move as the ball is bowled, every stroke allowed. G switches it while you bat.' : 'Textbook stance and strokes. G switches to attacking while you bat.')),
          this.opponents(p))));
  }

  // ---- settings ------------------------------------------------------------------------------------------------------

  private settings(): HTMLElement {
    const s = this.profile.settings, changed = (): void => this.act.changed(s), note = h('p.note'), redraw = (): void => { this.act.sound('select'); changed(); this.root.replaceChildren(this.settings()); };
    const tier = s.quality === 'auto' ? this.quality : s.quality;
    const found = s.quality === 'auto' ? this.act.better() : null, name = (q: QualityName): string => QUALITY[q].label.toLowerCase();
    put(note, found && found !== this.quality ? `Drawing at ${name(this.quality)} quality. Measured here while you played: ${name(found)} suits this machine ${QUALITY_ORDER.indexOf(found) > QUALITY_ORDER.indexOf(this.quality) ? 'and looks better' : 'better'}. It starts with that next time.` : tier === this.quality ? `Drawing at ${name(this.quality)} quality.` : 'Takes effect when the game starts again.');
    const flag = (label: string, k: 'autoRun' | 'attack' | 'television' | 'replays' | 'trail' | 'hints' | 'follow', about: string): HTMLElement => h('label.switch', {}, h('input', { type: 'checkbox', checked: s[k], onchange: (e: Event) => { s[k] = (e.target as HTMLInputElement).checked; this.act.sound('select'); changed(); } }), h('i'), h('span', {}, h('b', {}, label), h('span', {}, about)));
    const vol = (label: string, k: keyof Settings['volume']): HTMLElement => this.slider(label, s.volume[k], (v) => { s.volume[k] = v; changed(); }, (v) => `${Math.round(v * 100)}%`);
    return h('section.sheet.settings', { 'aria-label': 'Settings' }, this.head('Settings', tier === this.quality && !(found && found !== this.quality) ? null : h('button.primary', { type: 'button', onclick: () => this.act.restart() }, 'Restart now')),
      h('div.columns', {},
        h('div', {}, h('h3', {}, 'Picture'), this.choice<QualityName | 'auto'>([['auto', 'Automatic'], ...QUALITY_ORDER.map((q): [QualityName, string] => [q, QUALITY[q].label])], s.quality, (v) => { s.quality = v; redraw(); }), note,
          this.slider('Size of the display', (s.scale - 0.75) / 0.65, (v) => { s.scale = 0.75 + v * 0.65; changed(); }, (v) => `${Math.round((0.75 + v * 0.65) * 100)}%`),
          h('h3', {}, 'Batting camera'), this.choice<Settings['batCamera']>(standing('chase', s.batCamera), s.batCamera, (v) => { s.batCamera = v; redraw(); }),
          h('h3', {}, 'Bowling camera'), this.choice<Settings['bowlCamera']>(standing('bowler', s.bowlCamera), s.bowlCamera, (v) => { s.bowlCamera = v; redraw(); }),
          h('h3', {}, 'Ball speed'), this.choice<BallSpeed>(SPEEDS, s.ballSpeed, (v) => { s.ballSpeed = v; redraw(); }), h('p.note', {}, SPEED_NOTE[s.ballSpeed]),
          h('h3', {}, 'Ball'), this.choice<Settings['ball']>([['true', 'True size'], ['clear', 'Easy to see'], ['large', 'Large']], s.ball, (v) => { s.ball = v; redraw(); }), h('p.note', {}, 'Only while you play. Replays always show its true size.')),
        h('div', {}, h('h3', {}, 'Sound'), vol('Everything', 'master'), vol('Bat and ball', 'sfx'), vol('Crowd', 'crowd'), vol('Valley', 'ambience'), vol('Menus', 'ui'),
          h('h3', {}, 'Commentary'), this.choice<Settings['commentary']>([['written', 'Written'], ...(canSpeak() ? [['spoken', 'Read aloud'] as [Settings['commentary'], string]] : []), ['off', 'Off']], s.commentary, (v) => { s.commentary = v; redraw(); })),
        h('div', {}, h('h3', {}, 'Play'), flag('Batters judge their own runs', 'autoRun', 'You can still call'), flag('Attacking mode', 'attack', 'Batters move about the crease and any stroke is on. Not in Tests. G while batting'), flag('Camera goes with the ball', 'follow', 'Once it is hit, all the way to the fielder or the rope'), flag('Television pictures', 'television', 'Close-ups, umpires and huddles between balls. Space skips them'), flag('Replays', 'replays', 'Boundaries and wickets again in slow motion'), flag('Ball streak', 'trail', 'A faint trail behind a fast ball'), flag('Key hints', 'hints', 'Keys on the screen while you play'))),
      h('p.note', {}, onDesktop() ? 'Settings and career are saved on this computer.' : 'Settings and career are saved in this browser.'));
  }

  private controls(): HTMLElement {
    return h('section.sheet.controls', { 'aria-label': 'Controls' }, this.head('Controls'), h('div.columns', {}, ...CONTROLS.map(([title, rows]) => h('div', {}, h('h3', {}, title), h('dl', {}, ...rows.map(([k, a]) => h('div', {}, h('dt', {}, k), h('dd', {}, a))))))));
  }

  private career(): HTMLElement {
    const c: Career = this.profile.career, avg = c.outs ? (c.runs / c.outs).toFixed(1) : c.runs ? String(c.runs) : '0', fig = (v: string, k: string): HTMLElement => h('div.figure', {}, h('b', {}, v), h('span', {}, k));
    return h('section.sheet.career', { 'aria-label': 'Career' }, this.head('Career'),
      c.matches === 0 ? h('p.note', {}, 'Nothing in the book yet. Finish a match and it starts here.') : h('div', {},
        h('div.figures', {}, fig(String(c.matches), 'Matches'), fig(`${c.won} / ${c.lost}`, 'Won and lost'), fig(String(c.runs), 'Runs'), fig(avg, 'Average'), fig(c.balls ? ((c.runs / c.balls) * 100).toFixed(1) : '0', 'Strike rate'), fig(String(c.best), 'Highest score'), fig(`${c.fifties} / ${c.hundreds}`, 'Fifties and hundreds'), fig(`${c.fours} / ${c.sixes}`, 'Fours and sixes'), fig(String(c.wickets), 'Wickets'), fig(c.bestBowling[0] ? `${c.bestBowling[0]}-${c.bestBowling[1]}` : 'None yet', 'Best bowling'), fig(c.overs ? ((c.conceded * 6) / c.overs).toFixed(2) : '0', 'Economy'), fig(oversText(c.overs), 'Overs bowled')),
        h('h3', {}, 'Recent matches'), h('ul.history', {}, ...c.history.slice(0, 8).map((x) => h('li', {}, h('span', {}, x.format), h('span', {}, `${x.us} and ${x.them}`), h('b', {}, x.result))))));
  }

  // ---- pause ---------------------------------------------------------------------------------------------------------

  private pause(): HTMLElement {
    const side = guide(this.how);
    return h('div.paused', {}, h('section.home.pause', {}, h('h1', {}, 'Paused'), h('nav.nav', { 'aria-label': 'Pause' },
      this.go('Carry on', () => this.act.resume(), 'P or Esc. The ball waits for a count of three', 'primary-nav'), this.go('Scorecard', () => this.act.scorecard()), this.go('Webcam batting', () => this.act.webcam()),
      ...(this.canSimulate ? [this.go('Simulate five overs', () => this.act.simulate(30), 'The computer plays both sides'), this.go('Simulate to the next wicket', () => this.act.simulate('wicket')), this.go('Simulate the innings', () => this.act.simulate('innings'))] : []),
      this.canDeclare ? this.go('Declare', () => this.act.declare()) : null,
      this.again ? this.go('Start again', () => this.act.again()) : null,
      h('div.minor', {}, this.go('All controls', () => this.open('controls')), this.go('Settings', () => this.open('settings')), this.go('Leave the match', () => this.act.quit())))), side);
  }
  private readonly progress = h('p.headline');
  private busy(): HTMLElement { return h('section.home.pause', {}, h('h1', {}, 'Playing on'), this.progress); }
  report(text: string): void { put(this.progress, text); }

  // ---- pieces --------------------------------------------------------------------------------------------------------

  private head(title: string, ...extra: Child[]): HTMLElement { return h('header', {}, h('h2', {}, title), h('div.actions', {}, h('button.quiet', { type: 'button', onclick: () => { if (!this.up()) this.open(this.inMatch ? 'pause' : 'home'); } }, 'Back'), ...extra)); }
  private choice<T extends string>(options: readonly (readonly [T, string])[], value: T, pick: (v: T) => void): HTMLElement {
    return h('div.choice', { role: 'group' }, ...options.map(([v, label]) => h('button', { type: 'button', class: v === value ? 'on' : undefined, 'aria-pressed': String(v === value), onclick: () => pick(v) }, label)));
  }
  private slider(label: string, value: number, change: (v: number) => void, text: (v: number) => string): HTMLElement {
    const out = h('output', {}, text(value)), input = h('input', { type: 'range', min: 0, max: 100, step: 1, value: Math.round(value * 100), oninput: () => { const v = Number(input.value) / 100; put(out, text(v)); input.style.setProperty('--at', `${v * 100}%`); change(v); }, style: { '--at': `${value * 100}%` } });
    return h('label.slider', {}, h('span', {}, label), out, input);
  }
}

/** The page while the valley is being built. */
export class Loading {
  readonly root = h('div.loading', { role: 'progressbar', 'aria-label': 'Loading' });
  private readonly bar = h('i'); private readonly text = h('p', {}, 'Rolling the pitch');
  constructor() { this.root.append(h('div', {}, h('h1', {}, 'Alpine Cricket'), h('div.track', {}, this.bar), this.text)); }
  set(k: number, text: string): void { this.bar.style.transform = `scaleX(${k.toFixed(3)})`; put(this.text, text); this.root.setAttribute('aria-valuenow', String(Math.round(k * 100))); }
  fail(title: string, detail: string): void { this.root.classList.add('failed'); this.root.replaceChildren(h('div', {}, h('h1', {}, title), h('p', {}, detail), h('button.primary', { type: 'button', onclick: () => location.reload() }, 'Try again'))); }
  done(): void { toggle(this.root, 'gone', true); setTimeout(() => this.root.remove(), 900); }
}
