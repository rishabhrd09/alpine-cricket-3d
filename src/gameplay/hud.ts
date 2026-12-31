// What is on the screen during a match: the score bar, the ball just bowled, timing, the bowler's controls, the radar,
// the big moments and the review. It reads the match and never changes it, except through the callbacks it is given.
import { h, put, toggle } from '../core/dom.ts';
import { clamp, clamp01, invLerp } from '../core/math.ts';
import { DELIVERIES, OVERSTEP, lengthZone, lineZone, LENGTH_LABEL, LINE_LABEL } from '../physics/cricket-bowling.ts';
import type { DeliveryKind } from '../physics/cricket-bowling.ts';
import { timingWindows } from '../physics/cricket-swing.ts';
import { chaseState, fieldPhase, innings, mayBowl, nonStrikerLine, oversText, runRate, strikerLine } from '../physics/cricket-rules.ts';
import type { BatterLine, Hand } from '../physics/cricket-rules.ts';
import { drawTrace } from './charts.ts';
import type { MatchEvent } from './events.ts';
import type { StoryLine } from './narrator.ts';
import { drawField } from './field-map.ts';
import { HELP } from './match-controller.ts';
import type { LastBall, MatchController } from './match-controller.ts';
import { strokePad } from './guide.ts';
import { crossingTone } from './running.ts';
import type { CrossingTone } from './running.ts';
import { STROKE_KEYS } from './stroke-keys.ts';
import type { StrokeKey } from './stroke-keys.ts';
import type { Stage } from './stage.ts';
import type { Review } from './umpiring.ts';

export type Hint = readonly [keys: string, action: string];
export interface HudFrame { flip: boolean; aim: number | null; time: number; radar: boolean }

/** Seconds either side of the ball that the timing scale shows. */
const SCALE = 0.17;
const ORDINAL = ['1st', '2nd', '3rd', '4th'];

const CROSSING: Record<CrossingTone, string> = { go: 'There is a run', maybe: 'A quick one', stay: 'Stay', safe: 'Safe', tight: 'Tight', danger: 'Danger' };

export class Hud {
  readonly root: HTMLElement;
  private readonly bug = h('div.bug');
  private readonly team = h('span.short'); private readonly score = h('b.score'); private readonly overs = h('span.overs');
  private readonly bats = [0, 1].map(() => ({ row: h('div.bat'), name: h('span.name'), runs: h('b'), balls: h('span.balls') }));
  private readonly bowler = { name: h('span.name'), figures: h('b'), overs: h('span.balls') };
  private readonly chips = h('div.chips', { 'aria-label': 'This over' });
  private readonly state = h('b'); private readonly stateNote = h('span');
  private readonly card = h('div.ball-card'); private readonly speed = h('b.speed'); private readonly unit = h('span.unit', {}, 'km/h'); private readonly kind = h('span.kind'); private readonly where = h('span.where');
  private readonly timing = h('div.timing', { role: 'status' }); private readonly mark = h('i.mark'); private readonly grade = h('b'); private readonly shot = h('span');
  private readonly zones = h('div.zones', {}, h('i.fair'), h('i.good'), h('i.perfect'));
  private readonly radar = h('canvas.radar', { width: 264, height: 344, 'aria-label': 'Field from above' });
  private readonly banner = h('div.banner', { role: 'status', 'aria-live': 'polite' }); private readonly bannerTitle = h('b'); private readonly bannerNote = h('span');
  private readonly bowl = h('section.bowl', { 'aria-label': 'Bowling' });
  private readonly list = h('ol.deliveries'); private readonly seam = h('i.needle'); private readonly effort = h('i.fill'); private readonly energy = h('i.fill'); private readonly side = h('button.side', { type: 'button', onclick: () => this.onSide() }); private readonly target = h('p.target');
  private readonly meter = h('div.meter'); private readonly cursor = h('i.cursor'); private readonly ticks = [h('i.tick'), h('i.tick')]; private readonly beats = [h('i.beat.gather', {}, h('span', {}, 'Gather')), h('i.beat.release', {}, h('span', {}, 'Release'))]; private readonly over = h('i.line-over');
  private readonly review = h('section.review', { 'aria-label': 'Decision review' }); private readonly rows = h('dl'); private readonly trace = h('canvas.trace', { width: 560, height: 120 }); private readonly verdict = h('p.verdict'); private readonly asked = h('p.asked');
  /** the run being taken, while the camera is with the ball: where the two of them are, and whether they will make it */ private readonly run = h('div.crossing', { role: 'status', hidden: true }); private readonly runWord = h('b'); private readonly runHand = h('span'); private readonly men2 = [h('i.striker'), h('i.other')]; private runTone = ''; private runHeld = 0;
  private readonly hints = h('ul.hints'); private readonly prompt = h('p.prompt', { role: 'status' }); private readonly toast = h('p.toast', { role: 'status' });
  private readonly picker = h('section.sheet.bowlers', { hidden: true, 'aria-label': 'Next bowler' });
  /** the goal of a challenge, with how far along it is */ private readonly goalName = h('em'); private readonly goalMain = h('b'); private readonly goalSide = h('span'); private readonly goalBar = h('i'); private readonly goal = h('div.goal', { hidden: true }, this.goalName, this.goalMain, this.goalSide, this.goalBar);
  /** the stroke in mind, and the nine keys under it */ private readonly mind = h('p.mind', { role: 'status' }); private readonly keysShown = strokePad(); private readonly strokes = h('div.strokes', {}, this.mind, this.keysShown, h('p.more', {}, h('kbd', {}, 'A'), h('kbd', {}, 'D'), ' aim ', h('kbd', {}, 'K'), ' with another, in the air ', h('kbd', {}, 'H'), ' hide'));
  private readonly stop = h('button.stop', { type: 'button', title: 'Pause and read the controls', onclick: () => this.onPause() }, h('i'), 'Pause', h('kbd', {}, 'P'));
  /** three, two, one, before a ball in the air goes on */ private readonly count = h('b.count', { hidden: true, role: 'status' });
  /** the timing of this ball has been told */ private timed = false;
  private readonly told = h('p.told', { role: 'log', 'aria-live': 'polite' }); private toldLeft = 0; private toldFor = 0; private next: StoryLine | null = null;
  private bannerLeft = 0; private timingLeft = 0; private cardLeft = 0; private toastLeft = 0;
  private seen = ''; private hinted = ''; private listed = ''; private tick = 0;
  private stageShown = '';
  /** which way round the batter stood who faced the last ball */ private hand: Hand = 'right';
  onSide: () => void = () => undefined; onKind: (k: DeliveryKind) => void = () => undefined; onReview: () => void = () => undefined; onPause: () => void = () => undefined;

  constructor() {
    const b = this.bats.map((x) => { x.row.append(x.name, x.runs, x.balls); return x.row; });
    this.bug.append(h('div.side-team', {}, this.team, this.score, this.overs), h('div.batters', {}, ...b), h('div.bowling', {}, h('div.bat', {}, this.bowler.name, this.bowler.figures, this.bowler.overs), this.chips), h('div.state', {}, this.state, this.stateNote));
    this.card.append(h('div.pace', {}, this.speed, this.unit), this.kind, this.where);
    this.timing.append(h('div.words', {}, this.grade, this.shot), h('div.scale', {}, this.zones, this.mark), h('div.ends', {}, h('span', {}, 'Early'), h('span', {}, 'Late')));
    this.banner.append(this.bannerTitle, this.bannerNote);
    this.bowl.append(this.list, h('div.dials', {}, h('label', {}, h('span', {}, 'Seam', h('kbd', {}, 'Q'), h('kbd', {}, 'E')), h('div.dial', {}, h('i.mid'), this.seam)), h('label', {}, h('span', {}, 'Effort', h('kbd', {}, 'Z'), h('kbd', {}, 'X')), h('div.dial', {}, this.effort)), h('label', {}, h('span', {}, 'Energy'), h('div.dial.energy', {}, this.energy))), this.side, this.target);
    this.meter.append(h('div.track', {}, ...this.beats, this.over, ...this.ticks, this.cursor));
    this.review.append(h('h2', {}, 'Decision review'), this.asked, this.trace, this.rows, this.verdict);
    this.run.append(h('div.words', {}, this.runWord, this.runHand), h('div.strip', {}, ...this.men2));
    this.root = h('div.hud', { hidden: true }, this.run, this.card, this.radar, this.banner, this.bowl, this.meter, this.timing, this.review, this.prompt, this.hints, this.strokes, this.toast, this.told, this.bug, this.stop, this.count, this.picker);
  }

  get shown(): boolean { return !this.root.hidden; }
  show(on: boolean): void { this.root.hidden = !on; }
  /** The match graphics step aside for a full-screen picture, a replay for instance. */
  quiet(on: boolean): void { toggle(this.root, 'quiet', on); }
  reset(): void { this.bannerLeft = this.timingLeft = this.cardLeft = this.toastLeft = 0; this.toldLeft = 0; this.next = null; this.seen = this.listed = '?'; this.timed = false; this.closeReview(); this.picker.hidden = true; }

  // ---- every frame ---------------------------------------------------------------------------------------------------

  update(m: MatchController, s: Stage, dt: number, f: HudFrame): void {
    if (this.root.hidden) return;
    this.scoreBar(m);
    this.toldLeft -= dt; this.toldFor += dt;
    if (this.next && (this.toldFor > 2.6 || this.toldLeft <= 0)) { const n = this.next; this.next = null; this.write(n); }
    toggle(this.told, 'on', this.toldLeft > 0); toggle(this.root, 'telling', this.toldLeft > 0);
    this.bannerLeft -= dt; this.timingLeft -= dt; this.cardLeft -= dt; this.toastLeft -= dt;
    toggle(this.banner, 'on', this.bannerLeft > 0); toggle(this.timing, 'on', this.timingLeft > 0); toggle(this.card, 'on', this.cardLeft > 0); toggle(this.toast, 'on', this.toastLeft > 0);
    this.bowling(m);
    toggle(this.radar, 'on', f.radar);
    if (f.radar && ++this.tick % 2 === 0) drawField(this.radar, m, s.ballOn && s.live ? [s.ball[0], s.ball[1]] : null, { flip: f.flip, aim: f.aim, names: false, drag: -1 });
    this.running(m, dt);
    if (m.review) this.stepReview(m.review, m); else if (this.stageShown) this.closeReview();
    const offer = m.offer && m.now < m.offer.until ? Math.ceil(m.offer.until - m.now) : 0;
    toggle(this.prompt, 'on', offer > 0);
    if (offer) { const t = `${m.offer?.side === m.batting ? 'Given out.' : 'Not out.'} Review it?`; if (this.prompt.dataset.for !== t) { this.prompt.dataset.for = t; this.prompt.replaceChildren(h('span', {}, t), h('button', { type: 'button', onclick: () => this.onReview() }, h('kbd', {}, 'R'), 'Review'), h('span.count')); } put(this.prompt.lastElementChild as Element, String(offer)); }
  }

  private aimFor(m: MatchController): void {
    const c = m.challenge;
    if (!this.goal.parentElement) this.root.append(this.goal);
    const on = c !== null && m.phase !== 'result' && m.phase !== 'innings';
    if (this.goal.hidden === on) { this.goal.hidden = !on; toggle(this.root, 'aiming', on); }
    if (!on) return;
    const p = c.progress(m.match);
    put(this.goalName, c.scenario.label); put(this.goalMain, p.main); put(this.goalSide, p.side); this.goalBar.style.transform = `scaleX(${p.done.toFixed(3)})`;
  }
  private scoreBar(m: MatchController): void {
    this.aimFor(m);
    const i = innings(m.match), t = m.teams[i.side], bowl = i.bowlers[i.bowler], fo = m.match.format, chase = chaseState(m.match), nets = fo.id === 'nets';
    put(this.team, t.short); put(this.score, `${i.runs}/${nets ? m.outs : i.wickets}`); put(this.overs, oversText(i.balls));
    this.bug.style.setProperty('--team', t.colours.shirt); this.bug.style.setProperty('--accent', t.colours.accent);
    const lines: [BatterLine, number, boolean][] = [[strikerLine(i), i.striker, true], [nonStrikerLine(i), i.nonStriker, false]];
    // the two keep their places on the bar when they change ends
    lines.sort((a, b) => a[1] - b[1]);
    lines.forEach(([l, , on], k) => { const x = this.bats[k]; if (!l) return; put(x.name, t.players[l.id].short); put(x.runs, String(l.runs)); put(x.balls, String(l.balls)); toggle(x.row, 'on', on); });
    if (bowl) { put(this.bowler.name, m.teams[m.fielding].players[bowl.id].short); put(this.bowler.figures, `${bowl.wickets}-${bowl.runs}`); put(this.bowler.overs, oversText(bowl.balls)); }
    const now = i.over.length ? i.over : [], key = now.map((b) => b.symbol).join(' ') + (i.freeHit ? 'F' : '');
    if (key !== this.seen) {
      this.seen = key;
      const legal = now.filter((b) => b.legal).length;
      this.chips.replaceChildren(...now.slice(-9).map((b) => h('i', { class: b.wicket ? 'w' : b.boundary === 6 ? 'six' : b.boundary ? 'four' : b.total ? '' : 'dot' }, b.symbol === '0' ? '' : b.symbol)), ...Array.from({ length: Math.max(0, Math.min(6 - legal, 9 - now.length)) }, (_, q) => h('i.to-come', { class: q === 0 && i.freeHit ? 'to-come free' : 'to-come' })));
    }
    let big = '', small = '';
    if (chase && Number.isFinite(chase.balls)) { big = chase.need > 0 ? `${chase.need} from ${chase.balls}` : 'Won'; small = `Target ${i.target}, ${chase.rate.toFixed(1)} an over`; }
    else if (i.target !== null) { big = `Need ${Math.max(0, i.target - i.runs)}`; small = `Target ${i.target}`; }
    else if (nets) { big = `${m.outs} out`; small = 'Nets'; }
    else {
      const ph = fieldPhase(fo, i.balls), r = runRate(i);
      big = r.toFixed(2); small = ph.name || (Number.isFinite(fo.overs) && i.balls >= 12 ? `On course for ${Math.round(i.runs + (r * (fo.overs * 6 - i.balls)) / 6)}` : fo.innings === 2 ? `${ORDINAL[m.match.current] ?? ''} innings` : 'Runs an over');
    }
    if (i.freeHit) small = 'Free hit';
    put(this.state, big); put(this.stateNote, small);
  }

  /** Not with the raw bat: there the player judges for himself. */
  private running(m: MatchController, dt: number): void {
    const c = m.humanBats && m.settings.assist !== 'raw' && m.phase === 'play' && m.play ? m.play.crossing : null, tone = c ? crossingTone(c) : null, was = !this.run.hidden;
    // nobody needs to be told to stay for a ball he has just blocked
    if (!c || !tone || (tone === 'stay' && !was)) { if (was) { this.run.hidden = true; this.runTone = ''; } return; }
    this.runHeld -= dt;
    // a word stands long enough to be read, unless it is a warning
    if (tone !== this.runTone && (this.runHeld <= 0 || tone === 'danger')) { this.runTone = tone; this.runHeld = 0.3; this.run.dataset.tone = tone; put(this.runWord, CROSSING[tone]); }
    put(this.runHand, Number.isFinite(c.hand) && c.hand > 0 && c.hand < 6 ? `${c.hand.toFixed(1)} s in hand` : this.runTone === 'danger' ? 'Dive' : '');
    [c.a, c.b].forEach((k, i) => { this.men2[i].style.left = `${(k * 100).toFixed(1)}%`; });
    this.run.hidden = false;
  }

  private bowling(m: MatchController): void {
    const on = m.humanBowls && !m.choosing && (m.phase === 'setup' || m.phase === 'runup');
    toggle(this.bowl, 'on', on && m.phase === 'setup');
    toggle(this.meter, 'on', on && m.phase === 'runup');
    if (!on) return;
    const p = m.profile, key = `${m.bowler.player?.id}/${p.repertoire.length}`;
    if (key !== this.listed) { this.listed = key; this.list.replaceChildren(...p.repertoire.map((k, n) => h('li', {}, h('button', { type: 'button', 'data-kind': k, title: DELIVERIES[k].note, onclick: () => this.onKind(k) }, h('kbd', {}, '1234567890-'[n] ?? ''), DELIVERIES[k].label)))); }
    for (const li of this.list.children) {
      const b = li.firstElementChild as HTMLElement, chosen = b.dataset.kind === m.plan.kind;
      // where the list runs sideways the chosen one is brought to the middle
      if (chosen && !b.classList.contains('on') && this.list.scrollWidth > this.list.clientWidth) this.list.scrollTo({ left: b.offsetLeft + b.offsetWidth / 2 - this.list.clientWidth / 2, behavior: 'smooth' });
      toggle(b, 'on', chosen);
    }
    this.seam.style.transform = `translateX(${m.plan.seam * 50}cqw)`;
    this.effort.style.transform = `scaleX(${clamp01(invLerp(0.8, 1.1, m.plan.effort)).toFixed(3)})`;
    const e = m.fatigue.get(m.bowler.player?.id ?? -1)?.energy ?? 1;
    this.energy.style.transform = `scaleX(${e.toFixed(3)})`; toggle(this.energy, 'low', e < 0.35);
    put(this.side, m.plan.side === 'over' ? 'Over the wicket' : 'Round the wicket');
    const z = lengthZone(m.plan.x, p.style), l = lineZone(m.plan.y, m.hand);
    put(this.target, `${LENGTH_LABEL[z]}, ${LINE_LABEL[l].toLowerCase()}`);
    if (m.phase !== 'runup' || !m.action) return;
    // time runs along the track: a second before the gather to a moment after the last chance to let go
    const at = m.beatTimes(), from = at.gather - 0.95, to = at.release + 0.36, X = (t: number): number => clamp(((t - from) / (to - from)) * 100, 0, 100), beat = m.meter();
    this.cursor.style.left = `${X(m.runT)}%`; this.cursor.style.opacity = m.runT > from ? '1' : '0';
    this.beats[0].style.left = `${X(at.gather)}%`; this.beats[1].style.left = `${X(at.release)}%`; this.over.style.left = `${X(at.release + 0.25 * OVERSTEP)}%`;
    this.ticks.forEach((t, n) => { const v = n ? beat?.release : beat?.gather, w = n ? 0.25 : 0.34, set = v !== undefined && Number.isFinite(v); t.style.opacity = set ? '1' : '0'; if (set) { t.style.left = `${X((n ? at.release : at.gather) + (v as number) * w)}%`; t.className = `tick ${Math.abs(v as number) < 0.2 ? 'perfect' : Math.abs(v as number) < 0.5 ? 'good' : 'poor'}`; } });
    toggle(this.beats[0], 'now', beat?.beat === 0); toggle(this.beats[1], 'now', beat?.beat === 1);
  }

  // ---- what happens --------------------------------------------------------------------------------------------------

  on(e: MatchEvent, m: MatchController): void {
    const human = m.humanBats;
    switch (e.type) {
      case 'setup': this.timingLeft = 0; this.cardLeft = Math.min(this.cardLeft, 0.8); break;
      case 'runup': if (!human) { this.toldLeft = 0; this.next = null; } break;
      case 'release': this.toldLeft = 0; this.next = null; this.timed = false; this.hand = m.hand; this.showBall(m.last, this.hand, m, !human); this.cardLeft = 6; if (e.noBall) this.say('No-ball', '', 1.4); break;
      case 'scored': {
        this.showBall(m.last, this.hand, m, true); this.cardLeft = 4.2;
        if (human && !this.timed && m.last?.grade && m.settings.assist !== 'raw') this.showTiming(m.last, HELP[m.settings.assist].assist);
        break;
      }
      case 'bat': if (human && m.last?.grade && m.settings.assist !== 'raw') this.showTiming(m.last, HELP[m.settings.assist].assist); break;
      case 'beaten': if (human && m.last && m.settings.assist !== 'raw') this.showTiming(m.last, HELP[m.settings.assist].assist); break;
      case 'boundary': this.say(e.runs === 6 ? 'Six' : 'Four', m.last?.shot?.name ?? '', 2.8, e.runs === 6 ? 'six' : 'four'); break;
      case 'wicket': { const p = m.teams[m.batting].players[e.batter]; this.say(p?.name ?? 'Out', m.match.format.id === 'nets' ? `Out: ${e.text}` : `${e.text}, ${e.runs} from ${e.balls}`, 5, 'wicket'); break; }
      case 'milestone': this.say(`${e.runs} for ${m.teams[m.batting].players[e.batter]?.name ?? ''}`, '', 4, 'gold'); break;
      case 'feat': this.say(e.feat, m.teams[m.fielding].players[e.bowler]?.name ?? '', 4, 'gold'); break;
      case 'newball': this.say('New ball', `${m.teams[m.fielding].name} take it after ${m.match.format.newBall} overs`, 2.8); break;
      case 'freehit': this.say('Free hit', 'Only a run-out can dismiss the batter', 2.2, 'gold'); break;
      case 'over': { const i = innings(m.match), b = i.bowlers[i.bowler]; this.say(`End of over ${e.number}`, `${m.teams[m.batting].short} ${e.runs}/${e.wickets}${b ? `, ${m.teams[m.fielding].players[b.id].short} ${b.wickets}-${b.runs}` : ''}`, 2.6); break; }
      case 'call': break;
      default: break;
    }
  }

  private showBall(b: LastBall | null, hand: Hand, m: MatchController, named: boolean): void {
    if (!b) return;
    put(this.speed, String(Math.round(b.kmh))); put(this.kind, named ? b.label : m.profile.style === 'pace' ? 'Pace' : 'Spin');
    const at = named && b.bounce ? `${LENGTH_LABEL[lengthZone(b.bounce[0], m.profile.style)]}, ${LINE_LABEL[lineZone(b.bounce[1], hand)].toLowerCase()}` : '';
    put(this.where, b.wide ? 'Wide' : at);
  }
  private showTiming(b: LastBall, assist: number): void {
    const [p, g, w] = timingWindows(assist), t = clamp(b.timing / 1000 / SCALE, -1, 1);
    [w, g, p].forEach((q, n) => { (this.zones.children[n] as HTMLElement).style.width = `${Math.min(100, (q / SCALE) * 100)}%`; });
    this.mark.style.left = `${50 + t * 50}%`;
    put(this.grade, { perfect: 'Perfect', good: 'Good', early: 'Early', late: 'Late', beaten: 'Beaten' }[b.grade as string] ?? ''); this.timing.dataset.grade = b.grade ?? '';
    put(this.shot, b.shot?.name ?? ''); this.timingLeft = 1.7; this.timed = true;
  }
  /** A line across the picture for the moments that deserve one. */
  say(title: string, note = '', seconds = 2.4, kind = ''): void {
    put(this.bannerTitle, title); put(this.bannerNote, note); this.banner.dataset.kind = kind; this.bannerLeft = seconds;
    this.banner.style.animation = 'none'; void this.banner.offsetWidth; this.banner.style.animation = '';
  }
  /** What the commentator makes of it, over the score bar. A second line waits until the first can have been read. */
  tell(l: StoryLine): void { if (this.toldLeft > 0 && this.toldFor < 2.6 && l.tone === 'over') this.next = l; else this.write(l); }
  private write(l: StoryLine): void { put(this.told, l.text); this.told.dataset.tone = l.tone; this.toldFor = 0; this.toldLeft = clamp(1.6 + l.text.length * 0.055, 3, 7); }
  note(text: string, seconds = 1.6): void { put(this.toast, text); this.toastLeft = seconds; }
  /** `row`: along the foot of the picture, where a list down the side would be in the way. */
  hint(list: readonly Hint[], row = false): void {
    const key = `${row} ${list.map((x) => x.join()).join()}`;
    if (key === this.hinted) return;
    this.hinted = key;
    toggle(this.hints, 'row', row);
    this.hints.replaceChildren(...list.map(([k, a]) => h('li', {}, ...k.split(' ').map((q) => h('kbd', {}, q)), h('span', {}, a))));
  }

  /** The nine keys and the stroke they would bring. `keys` are down now, `sure` when it is more than the ordinary drive. */
  strokesFor(on: boolean, pad: boolean, keys: ReadonlySet<StrokeKey>, name: string, sure: boolean, instead = ''): void {
    toggle(this.strokes, 'on', on); toggle(this.strokes, 'bare', !pad);
    if (!on) return;
    const text = instead ? `${instead}: ${name.charAt(0).toLowerCase()}${name.slice(1)}` : name;
    put(this.mind, text); toggle(this.mind, 'sure', sure); toggle(this.mind, 'instead', instead !== '');
    if (pad) for (const e of this.keysShown.querySelectorAll<HTMLElement>('[data-code]')) toggle(e, 'on', keys.has(STROKE_KEYS[e.dataset.code as string]));
  }
  counting(n: number): void { const t = n > 0 ? String(Math.ceil(n)) : ''; this.count.hidden = !t; if (t && this.count.textContent !== t) { this.count.textContent = t; this.count.style.animation = 'none'; void this.count.offsetWidth; this.count.style.animation = ''; } }

  // ---- the review ----------------------------------------------------------------------------------------------------

  private stepReview(r: Review, m: MatchController): void {
    toggle(this.review, 'on', true);
    const t = r.t, from = (id: Review['stage']): number => { const k = r.stages.findIndex((x) => x.id === id); return k < 0 ? Infinity : (r.stages.at(k - 1)?.until ?? 0) * (k ? 1 : 0); }, f = r.lbw, show: [string, string, string][] = [];
    if (this.stageShown === '') { put(this.asked, r.by < 0 ? 'Umpires refer it upstairs' : `${m.teams[r.by as 0 | 1].name} ask. On-field: ${r.given ? 'out' : 'not out'}`); this.verdict.textContent = ''; }
    const edge = from('edge'), track = from('track'), end = from('verdict');
    this.trace.hidden = r.stage !== 'edge';
    if (r.edge && r.stage === 'edge') drawTrace(this.trace, r.edge.trace, clamp01((t - edge) / 2.2), r.edge.touched);
    if (r.edge && t > edge + 2.4) show.push(['Snicko', r.edge.touched ? 'Contact' : 'No contact', r.edge.touched === (r.kind === 'lbw') ? 'no' : 'yes']);
    if (f && t > track) {
      const L = { 'in-line': ['In line', 'yes'], 'umpires-call': ['Umpire\'s call', 'call'], 'outside-off': ['Outside off', f.stroke ? 'no' : 'yes'], 'outside-leg': ['Outside leg', 'no'], 'full-toss': ['Full toss', 'yes'] } as const, W = { hitting: ['Hitting', 'yes'], 'umpires-call': ['Umpire\'s call', 'call'], missing: ['Missing', 'no'] } as const;
      if (t > track + 2.6) show.push(['Pitching', f.pitching === 'outside-off' ? 'Outside off' : L[f.pitching][0], f.pitching === 'outside-leg' ? 'no' : 'yes']);
      if (t > track + 3.8) show.push(['Impact', L[f.impact][0], L[f.impact][1]]);
      if (t > track + 5.2) show.push(['Wickets', W[f.wickets][0], W[f.wickets][1]]);
    }
    const key = `${r.stage}/${show.length}`;
    if (key !== this.stageShown) {
      this.stageShown = key;
      this.rows.replaceChildren(...show.map(([k, v, c]) => h('div', { class: c }, h('dt', {}, k), h('dd', {}, v))));
      if (t >= end) { put(this.verdict, r.final ? 'Out' : 'Not out'); this.verdict.dataset.out = String(r.final); this.verdict.append(h('span', {}, `${r.reason}${r.by >= 0 ? (r.kept ? '. Review kept' : '. Review lost') : ''}`)); }
    }
  }
  private closeReview(): void { toggle(this.review, 'on', false); this.stageShown = ''; this.rows.replaceChildren(); this.verdict.textContent = ''; }

  // ---- choosing a bowler ---------------------------------------------------------------------------------------------

  /** Who has the next over: everyone who may, with figures, overs left and how tired they are. */
  pickBowler(m: MatchController, done: (id: number) => void): void {
    const t = m.teams[m.fielding], i = innings(m.match), best = m.suggest().id, max = m.match.format.bowlerMax;
    const options = t.players.filter((p) => p.bowl && mayBowl(m.match, p.id));
    const choose = (id: number): void => { this.picker.hidden = true; done(id); };
    this.picker.replaceChildren(h('header', {}, h('div', {}, h('h2', {}, i.balls ? 'Who bowls next?' : 'Who has the new ball?'), h('p.headline', {}, `Ball ${Math.floor(m.cond.overs)} overs old. ${m.pitch.type.charAt(0).toUpperCase()}${m.pitch.type.slice(1)} pitch.`))),
      h('div.choices', {}, ...options.map((p, n) => {
        const l = i.bowlers.find((b) => b.id === p.id), b = p.bowl as NonNullable<typeof p.bowl>, left = Number.isFinite(max) ? max - Math.ceil((l?.balls ?? 0) / 6) : null, e = m.fatigue.get(p.id)?.energy ?? 1;
        const how = b.style === 'pace' ? `${b.arm === 'left' ? 'Left' : 'Right'}-arm ${b.pace > 138 ? 'fast' : b.pace > 128 ? 'fast-medium' : 'medium'}, ${Math.round(b.pace)} km/h` : b.style === 'finger' ? (b.arm === 'left' ? 'Left-arm orthodox' : 'Off-spin') : b.arm === 'left' ? 'Left-arm wrist spin' : 'Leg-spin';
        return h('button', { type: 'button', class: p.id === best ? 'best' : undefined, 'data-key': n + 1, onclick: () => choose(p.id) }, h('kbd', {}, n + 1), h('b', {}, p.name), h('span', {}, how), h('span.figs', {}, l ? `${l.wickets}-${l.runs} (${oversText(l.balls)})` : 'Yet to bowl', left === null ? '' : `, ${left} left`), h('i.energy', {}, h('i', { style: { transform: `scaleX(${e.toFixed(2)})` } })), p.id === best ? h('em', {}, 'Captain\'s pick') : null);
      })));
    this.picker.hidden = false;
    this.picker.querySelector<HTMLElement>('.best')?.focus({ preventScroll: true });
  }
  get picking(): boolean { return !this.picker.hidden; }
  /** A number key while choosing. */
  pickKey(n: number): void { this.picker.querySelector<HTMLElement>(`[data-key="${n}"]`)?.click(); }
  /** The one the keys have moved to, or the captain's own choice. */
  pickBest(): void { const a = document.activeElement; (a instanceof HTMLElement && this.picker.contains(a) ? a : this.picker.querySelector<HTMLElement>('.best, [data-key="1"]'))?.click(); }
}
