// The game: one match, one world, one screen. It keeps them in step, decides whether the player is in a menu, at a match
// or out walking, and passes each piece of news to whoever draws it, plays it or writes it down.
import * as THREE from 'three';
import type { AudioEngine } from '../core/audio.ts';
import { h, nextFrame, toggle } from '../core/dom.ts';
import type { Engine } from '../core/engine.ts';
import type { Input, PadButton } from '../core/input.ts';
import { clamp } from '../core/math.ts';
import { betterFigures, onDesktop, saveProfile, toggleFullscreen } from '../core/profile.ts';
import type { Profile, Settings } from '../core/profile.ts';
import type { FigureFactory } from '../characters/figure.ts';
import { chaseState, innings, oversText, oversWords, strikerLine } from '../physics/cricket-rules.ts';
import type { TimeOfDay } from '../physics/conditions.ts';
import { SKIES } from '../physics/weather-play.ts';
import type { Sky } from '../physics/weather-play.ts';
import { TIMES, timeLabel } from '../world/atmosphere.ts';
import type { World } from '../world/world.ts';
import { hush, speak } from '../core/voice.ts';
import { FreeRoam } from '../world/free-roam.ts';
import type { CrowdModule } from '../world/types.ts';
import { CAMERAS, CameraRig, VIEWS } from './cameras.ts';
import { CameraBar } from './camera-bar.ts';
import type { CameraId } from './cameras.ts';
import { Controls } from './controls.ts';
import { Touch } from './touch.ts';
import type { TouchButton } from './touch.ts';
import { DRIFTS, Director, Drone } from './director.ts';
import type { MatchEvent } from './events.ts';
import { Film } from './film.ts';
import { LOOKS, Masterclass, SPEEDS, standpoint } from './masterclass.ts';
import type { Choice } from './masterclass.ts';
import { Desk } from './masterclass-desk.ts';
import { TurfPlay } from './turf-play.ts';
import { FieldEditor } from './field-map.ts';
import { Hud } from './hud.ts';
import { Marks } from './marks.ts';
import { MatchController } from './match-controller.ts';
import type { MatchSettings } from './match-controller.ts';
import { Menus } from './menus.ts';
import { headlines, playerOfTheMatch } from './awards.ts';
import { Narrator } from './narrator.ts';
import type { StoryLine } from './narrator.ts';
import { forget, putAway, takeOut } from './saved.ts';
import type { SavedMatch } from './saved.ts';
import type { Part, Plan } from './menus.ts';
import { Scorecard } from './scorecard.ts';
import type { Scenario, Verdict } from './scenarios.ts';
import { MatchSound } from './sounds.ts';
import { Recorder, capture, letGo, makeStage, turnBall } from './stage.ts';
import { TEAMS, teamById } from './teams.ts';
import { stars } from './challenge-menu.ts';
import { canFollowOn } from '../physics/cricket-rules.ts';
import { MatchView, toScene } from './view.ts';
import type { Webcam } from './webcam.ts';

export type Mode = 'menu' | 'match' | 'roam' | 'film' | 'masterclass';
const DIGIT = /^Digit([1-9])$/;
/** the gamepad in the Masterclass, as the keys it stands for */
const LESSON_PAD: Partial<Record<PadButton, string>> = { Left: 'ArrowLeft', Right: 'ArrowRight', Up: 'ArrowUp', Down: 'ArrowDown', A: 'Space', X: 'KeyS', Y: 'KeyV', B: 'Escape', Start: 'Escape' };

export interface GameParts { engine: Engine; world: World; figures: FigureFactory; audio: AudioEngine; input: Input; profile: Profile; ui: HTMLElement; crowd: CrowdModule | null }

export class Game {
  readonly engine: Engine; readonly world: World; readonly audio: AudioEngine; readonly input: Input; readonly profile: Profile;
  readonly view: MatchView; readonly rig: CameraRig; readonly marks = new Marks(); readonly director: Director; readonly drone = new Drone(); readonly controls: Controls;
  readonly hud = new Hud(); readonly card = new Scorecard(); readonly editor = new FieldEditor(); readonly menus: Menus; readonly roam: FreeRoam; readonly sound: MatchSound; readonly narrator = new Narrator();
  readonly crowd: CrowdModule | null; readonly film = new Film(); readonly turf: TurfPlay; readonly lesson = new Masterclass(); readonly desk: Desk;
  m: MatchController;
  mode: Mode = 'menu';
  /** the match stands still under a menu or a sheet */ paused = false;
  /** nobody is playing: the match in the background of the menu */ demo = true;
  part: Part = 'watch';
  webcam: Webcam | null = null;
  /** seconds of game time since the page was opened */ time = 0;
  /** false runs the game without painting it: tests and simulations wind forward this way */ drawing = true;
  private readonly live = makeStage();
  private readonly tape = new Recorder();
  private readonly fade = h('div.fade');
  private readonly bars = h('div.bars', { hidden: true }, h('h1', {}, 'Alpine Cricket'));
  private readonly caption = h('div.caption', {}, h('b'), h('span'), h('i'), h('small'));
  private readonly sign = h('div.place', {}, h('b'), h('p'));
  private readonly walk = h('div.roam', { hidden: true }, this.sign, h('ul.hints'));
  private readonly focus = new THREE.Vector3(10, 0, 0);
  private readonly ui: HTMLElement;
  private readonly fingers: Touch;
  private read = false;
  private saved = false;
  private wasMode: Mode = 'menu';
  private simulating = false;
  private plan: Plan | null = null;
  private readonly cams: CameraBar;
  private batCamera: CameraId = 'chase'; private bowlCamera: CameraId = 'bowler'; private watchCamera: CameraId = 'broadcast';

  constructor(p: GameParts) {
    this.engine = p.engine; this.world = p.world; this.audio = p.audio; this.input = p.input; this.profile = p.profile; this.ui = p.ui; this.crowd = p.crowd;
    this.view = new MatchView(p.engine, p.figures);
    this.view.root.add(this.marks.group); this.turf = new TurfPlay(p.world.fx);
    this.rig = new CameraRig({ ground: (x, z) => this.world.ground(x, z) });
    this.director = new Director(this.rig, this.tape);
    this.controls = new Controls(p.input, p.engine.camera);
    this.roam = new FreeRoam(p.world);
    this.sound = new MatchSound(p.audio); this.sound.crowd = p.crowd;
    this.menus = new Menus(p.profile, p.engine.quality.name, {
      start: (plan) => void this.start(plan), roam: () => void this.enterRoam(), film: () => void this.playFilm(), masterclass: () => void this.openMasterclass(), resume: () => this.resume(), quit: () => void this.quit(), scorecard: () => this.openCard(), webcam: () => void this.toggleWebcam(true),
      simulate: (n) => void this.simulate(n), declare: () => { this.resume(); this.m.declare(); }, again: () => { if (this.plan) void this.start(this.plan); }, carryOn: () => void this.carryOn(), restart: () => { saveProfile(p.profile); setTimeout(() => location.reload(), 450); },
      better: () => p.engine.next, changed: (s) => this.apply(s), fullscreen: () => void toggleFullscreen(), time: (t, sky) => { if (this.demo) void this.changeTime(t, sky); }, sound: (k) => p.audio.ui(k),
    });
    this.hud.onSide = () => this.m.setSide(this.m.plan.side === 'over' ? 'round' : 'over');
    this.hud.onKind = (k) => this.m.setDelivery(k);
    this.hud.onReview = () => this.m.requestReview();
    this.hud.onPause = () => this.pause();
    this.editor.onClose = () => { this.paused = false; };
    this.desk = new Desk(this.lesson, { pick: (c) => { p.audio.ui('select'); void this.openMasterclass(c); }, pause: () => { this.lesson.paused = !this.lesson.paused; }, leave: () => { p.audio.ui('back'); void this.quit(); } });
    this.lesson.onCue = (e, m) => this.sound.on(e, m);
    this.fingers = new Touch(p.input); this.cams = new CameraBar((id) => this.camera(id)); this.hud.root.append(this.cams.root);
    this.ui.append(this.bars, this.walk, this.hud.root, this.fingers.root, this.caption, this.desk.root, this.card.root, this.editor.root, this.menus.root, this.fade);
    p.input.onGesture = () => p.audio.unlock();
    p.input.handler = { key: (c, e) => this.key(c, e), mouse: (b) => this.mouse(b), wheel: (n) => { if (this.mode === 'match' && !this.paused) this.controls.wheel(n, this.m); }, pad: (b) => this.pad(b) };
    this.roam.onStep = (on, at, hard) => p.audio.shoes(on, at, hard);
    this.apply(p.profile.settings);
    this.m = this.background();
  }

  // ---- matches -------------------------------------------------------------------------------------------------------

  /** Two sides playing for nobody in particular while the menu is open. */
  private background(): MatchController {
    const seed = Math.floor(Math.random() * 1e6), a = seed % TEAMS.length, m = new MatchController({ format: 't20', teams: [TEAMS[a].id, TEAMS[(a + 1 + (seed % 3)) % TEAMS.length].id], humans: [false, false], tod: this.world.atmosphere.current, seed });
    this.ready(m, 'watch', true);
    return m;
  }
  private ready(m: MatchController, part: Part, demo: boolean, fresh = true, standing = false): void {
    this.m = m; m.television = this.profile.settings.television; this.part = part; this.demo = demo; this.saved = false; this.paused = false;
    this.view.clear(); this.view.root.visible = true; if (fresh) this.turf.clear();
    this.hud.reset(); this.card.close(); this.editor.close(); this.marks.hide(); this.marks.tracking.close();
    this.director.reset(); this.narrator.reset(); this.card.story = this.narrator.story; hush();
    const t = this.world.stadium;
    t.turf.setPitch(m.pitch.look); t.turf.clearMarks(); t.setSightScreens(m.match.format.ball !== 'red');
    this.view.setBall(m); this.tellBoards();
    this.assign();
    if (fresh && !standing) m.start();
    m.pose(); capture(m, this.live);
  }
  /** Which side of the game the player has right now, when he wants only one of them. */
  private assign(): void {
    const h = this.m.settings.humans, bats = this.m.batting === 0;
    if (this.demo || this.part === 'watch') h[0] = h[1] = false; else if (this.part === 'two') h[0] = h[1] = true;
    else { h[0] = this.part === 'both' || (this.part === 'bat') === bats; h[1] = false; }
  }

  async start(plan: Plan, from: SavedMatch | null = null): Promise<void> {
    this.plan = plan;
    await this.dip(true);
    this.menus.close(); this.leaveRoam(); this.menus.landing = plan.settings.scenario && plan.settings.format === 'test' ? 'challenge' : null;
    const s = plan.settings, humans: [boolean, boolean] = plan.part === 'watch' ? [false, false] : [true, plan.part === 'two'];
    if (plan.part === 'bat' && s.format !== 'nets' && !from) s.first = 0;
    const m = new MatchController({ ...(s as MatchSettings), humans, autoRun: this.profile.settings.autoRun, attack: this.profile.settings.attack, assist: this.profile.settings.assist, ballSpeed: this.profile.settings.ballSpeed, difficulty: this.profile.settings.difficulty, seed: s.seed && (this.fixedSeed || from) ? s.seed : Math.floor(Math.random() * 1e9) });
    this.world.setTime(m.settings.tod, m.settings.sky);
    // a side that only bowls bowls first; anything else is up to the toss
    if (from) m.resume(from.state);
    this.simulating = false;
    this.ready(m, plan.part, false, true, from !== null);
    if (from) { this.narrator.story.push(...from.story); this.mode = 'match'; }
    this.mode = 'match'; this.controls.newBall();
    this.view.streaks = this.profile.settings.trail;
    this.point();
    this.hud.show(true);
    while (this.view.dress(m, 2) > 0) await nextFrame();
    saveProfile(this.profile);
    this.askBowler();
    await this.dip(false);
  }
  /** for tests: the seed in the plan is used as given */ fixedSeed = false;

  // ---- a match put away ----------------------------------------------------------------------------------------------

  private waiting: SavedMatch | null = null;
  /** Between two balls the match is written down, so that closing the window loses nothing. */
  private writeDown(): void {
    const m = this.m;
    if (this.mode !== 'match' || this.demo || this.part === 'watch' || m.match.format.id === 'nets') return;
    const state = m.state();
    // nothing to come back to before the first ball
    if (!state || (m.match.current === 0 && innings(m.match).balls === 0 && !m.challenge)) return;
    this.waiting = { version: 1, at: new Date().toISOString().slice(0, 10), part: this.part, state, story: this.narrator.story.slice(-400) };
    putAway(this.waiting); this.menus.waiting = this.inWords(this.waiting);
  }
  private inWords(s: SavedMatch): string {
    const x = s.state.match, i = x.innings[x.current], t = s.state.settings.teams.map(teamById);
    return `${t[i.side].name} ${i.runs}/${i.wickets}, ${oversWords(i.balls)}, against ${t[1 - i.side].name}`;
  }
  /** What the last visit left behind. */
  async recall(): Promise<void> {
    this.waiting = await takeOut();
    if (!this.waiting) return;
    this.menus.waiting = this.inWords(this.waiting);
    if (this.menus.screen === 'home') this.menus.open('home');
  }
  async carryOn(): Promise<void> {
    const s = this.waiting;
    if (!s) return;
    const part = s.part as Part, w = s.state.settings;
    await this.start({ part, settings: { ...w } }, s);
  }
  private letGo(): void { this.waiting = null; this.menus.waiting = ''; forget(); }

  /** A human captain has to name his bowler. */
  private askBowler(): void {
    if (!this.m.choosing || this.hud.picking || this.demo) return;
    const m = this.m;
    this.hud.pickBowler(m, (id) => { const standing = m.phase === 'setup'; this.audio.ui('confirm'); m.pickBowler(id); if (standing) m.start(); this.view.dress(m, 9); this.point(); });
  }
  /** The camera for what the player is about to do. */
  private point(): void {
    const m = this.m;
    this.director.view = this.webcam?.batting && m.humanBats ? 'helmet' : m.humanBats ? this.batCamera : m.humanBowls ? this.bowlCamera : this.watchCamera;
    if (!this.director.busy) this.rig.choose(this.director.view);
  }

  private apply(s: Settings): void {
    for (const [k, v] of Object.entries(s.volume)) this.audio.setVolume(k as keyof Settings['volume'], v);
    document.documentElement.style.setProperty('--scale', String(s.scale));
    this.director.television = s.television; if (this.m as MatchController | undefined) this.m.television = s.television; this.director.replays = s.replays; this.controls.hints = s.hints;
    this.batCamera = s.batCamera; this.bowlCamera = s.bowlCamera; this.director.follow = s.follow;
    this.view.streaks = s.trail;
    if (this.m && !this.demo) { const t = this.m.settings; t.assist = s.assist; t.ballSpeed = s.ballSpeed; t.autoRun = s.autoRun; t.difficulty = s.difficulty; this.m.setAttack(s.attack); this.point(); }
    this.webcam?.setAssist(s.assist);
    saveProfile(this.profile);
  }

  // ---- getting about -------------------------------------------------------------------------------------------------

  /** Black for a moment, so that nothing is seen to jump. */
  async dip(on: boolean): Promise<void> { this.dark = on; toggle(this.fade, 'on', on); if (on) await new Promise((r) => setTimeout(r, 230)); else await nextFrame(); }

  async enterRoam(): Promise<void> {
    if (this.mode === 'roam') return;
    await this.dip(true);
    this.menus.close(); this.wasMode = this.demo ? 'menu' : 'match'; this.mode = 'roam'; this.paused = false;
    this.m.hold = !this.demo; this.hud.show(false); this.card.close(); this.editor.close(); this.marks.hide(); this.director.skip();
    if (!this.walked) { this.walked = true; this.roam.enter(60, 92, 110, 70); }
    this.engine.shadows.spread = 1.7; this.engine.shadows.dirty = true;
    this.walk.hidden = false; this.roamHints();
    if (this.input.last !== 'touch') this.input.lock();
    await this.dip(false);
  }
  private walked = false;
  private leaveRoam(): void { if (this.mode !== 'roam') return; this.input.unlock(); this.walk.hidden = true; this.engine.shadows.spread = 1; this.engine.shadows.dirty = true; this.m.hold = false; this.read = false; }
  /** Back from the walk: to the match that is waiting, or to the menu. */
  async toMatch(): Promise<void> {
    if (this.mode !== 'roam') return;
    await this.dip(true);
    this.leaveRoam(); this.mode = this.wasMode;
    if (this.mode === 'match') { this.hud.show(true); this.point(); this.rig.cut(); this.askBowler(); } else { this.menus.open('home', { inMatch: false }); this.drone.start(); }
    await this.dip(false);
  }
  /** What a touch screen offers at this moment. */
  private touch(playing: boolean, rest: boolean): void {
    const m = this.m, on = this.input.last === 'touch' && !this.menus.screen && !this.card.shown && !this.editor.shown && !this.paused;
    toggle(this.ui, 'fingers', this.input.last === 'touch');
    if (on && this.mode === 'roam') { this.fingers.show(true, [['KeyT', 'Time'], ['KeyY', 'Weather'], ['KeyE', 'Read', 'main']], [['KeyM', this.wasMode === 'match' ? 'Back to the match' : 'Menu']], true); return; }
    if (!on || !playing) { this.fingers.show(false); return; }
    const tape = this.director.onAir; if (tape.studio) { this.fingers.show(true, [['ArrowLeft', 'Wind back'], ['ArrowRight', 'Wind on'], ['NextAngle', 'Angle'], ['Space', tape.paused ? 'Play' : 'Stop', 'main']], [['Enter', 'Back to the match']]); return; }
    const air = this.director.busy || rest, tools: TouchButton[] = [['Escape', 'Menu'], ['KeyB', 'Scores']];
    if (!air) tools.push(['Camera', 'Camera']);
    if (air || m.phase === 'dead') tools.push(['Enter', 'Skip']);
    const play = !air && !m.review;
    this.fingers.show(true, play ? this.controls.touch(m) : [], tools, false, play ? this.controls.feet(m) : []);
  }
  private roamHints(): void {
    const pad = this.input.last === 'pad', list: [string, string][] = this.input.last === 'touch' ? [] : pad ? [['LS', 'Walk'], ['X', 'Read'], ['B', 'Leave']] : [['W A S D', 'Walk, Shift to jog'], ['E', 'Read'], ['T', 'Time of day'], ['Y', 'Weather'], ['M', this.wasMode === 'match' ? 'Back to the match' : 'Menu']];
    this.walk.lastElementChild?.replaceChildren(...(this.profile.settings.hints ? list : []).map(([k, a]) => h('li', {}, ...k.split(' ').map((q) => h('kbd', {}, q)), h('span', {}, a))));
  }
  async changeTime(t: TimeOfDay, sky: Sky = this.world.weather.kind): Promise<void> { if (t === this.world.atmosphere.current && sky === this.world.weather.kind) return; await this.dip(true); await nextFrame(); this.world.setTime(t, sky); this.engine.shadows.dirty = true; await this.dip(false); }

  pause(): void {
    if (this.mode !== 'match' || this.paused) return;
    this.paused = true; this.counting = 0; this.audio.ui('back');
    const m = this.m, c = m.challenge, doing = this.webcam?.batting && m.humanBats ? 'webcam' : this.input.last === 'pad' ? 'pad' : (m.humanBowls && !m.batsNow) || (!m.humanBats && this.part === 'bowl') ? 'bowl' : 'bat';
    this.menus.open('pause', { guide: { doing, balls: m.humanBowls ? m.profile.repertoire : undefined, bowler: m.humanBowls ? m.bowler.player?.short : undefined }, inMatch: true, canDeclare: this.m.canDeclare && this.m.humanBats, again: !!c, simulate: !c || c.scenario.goal.kind === 'match' });
  }
  /** seconds left of the count before a ball in the air, or a bowler on his way in, goes on */ private counting = 0;
  resume(): void {
    // whoever stopped it with the ball on its way gets his eye back in first
    if (this.paused && this.mode === 'match' && (this.m.live || (this.m.phase === 'runup' && this.m.humanBats)) && !this.director.busy) this.counting = 3;
    this.webcam?.waited();
    this.menus.close(); this.card.close(); this.paused = false; this.hud.show(this.mode === 'match'); if (this.mode === 'match') this.breaks(true); }
  async quit(): Promise<void> {
    await this.dip(true);
    this.leaveRoam(); this.leaveMasterclass(); this.mode = 'menu'; hush(); this.hud.show(false); this.card.close(); this.marks.hide();
    this.background(); this.drone.start(); this.menus.open('home', { inMatch: false });
    while (this.view.dress(this.m, 2) > 0) await nextFrame();
    await this.dip(false);
  }

  openCard(tab?: 'card' | 'wheel' | 'pitch' | 'worm'): void {
    const m = this.m, i = innings(m.match);
    this.paused = true; this.menus.close();
    this.card.open(m, { title: `${m.teams[0].name} and ${m.teams[1].name}`, headline: `${m.match.format.label}. ${m.teams[i.side].name} ${m.scoreText()}`, tab, actions: [{ label: 'Back to the match', primary: true, run: () => this.resume() }] });
  }

  // ---- the film ------------------------------------------------------------------------------------------------------

  /** "A day at the ground", played live; any key ends it. `from` starts at a later shot. */
  async playFilm(from = 0): Promise<void> {
    await this.dip(true);
    this.menus.close(); this.leaveRoam(); this.hud.show(false); this.demo = true; this.before = this.world.atmosphere.current;
    const m = await this.film.prepare({ seed: this.fixedSeed ? 7 : Math.floor(Math.random() * 1e6) }, nextFrame, (e, x) => this.turf.note(e, x));
    this.ready(m, 'watch', true, false); this.mode = 'film'; m.hold = true;
    while (this.view.dress(m, 2) > 0) await nextFrame();
    this.view.streaks = false;
    this.film.crowd = this.crowd; this.film.onCue = (e) => this.sound.on(e, m); this.film.onMusic = (p) => this.sound.music(p);
    for (const x of this.film.shots) if (x.music) { this.audio.rehearse(x.music); await nextFrame(); }
    this.film.onScene = (tod, sky, wet) => { this.world.setTime(tod, sky, wet); this.engine.shadows.dirty = true; };
    this.bars.hidden = false; this.fade.style.transition = 'none'; this.fade.style.background = '#000'; this.film.start(from); this.dark = false; toggle(this.fade, 'on', false);
  }
  private before: TimeOfDay = 'golden';
  private endFilm(): void {
    if (this.mode !== 'film') return;
    this.film.stop(); this.bars.hidden = true; this.fade.style.opacity = this.fade.style.transition = this.fade.style.background = ''; this.audio.silence(1.2); this.engine.post.setShot({ focus: null, aperture: 5.6, shutter: 90, cinema: 0 });
    this.view.streaks = this.profile.settings.trail;
    void this.dip(true).then(() => { this.world.setTime(this.before); return this.quit(); });
    this.mode = 'menu';
  }

  // ---- the Masterclass -----------------------------------------------------------------------------------------------

  /** Any batter and stroke, from any side, at any speed, for as long as one likes to look: `{ batter: 'gokhale', stroke: 'drive', view: 'side', speed: 0.25, at: 0 }`, every part of it optional. Done when it is on the screen. */
  async openMasterclass(c: Choice = {}): Promise<void> {
    const k = this.lesson, mine = ++this.asked, first = this.mode !== 'masterclass';
    if (k.choose(c) || first || this.bowling) {
      this.bowling = true;
      await this.dip(true);
      // (the demonstration behind the menu makes way: nothing of this is a match, so nothing of it is ever written down)
      if (first && this.mode !== 'masterclass') { this.menus.close(); this.leaveRoam(); this.hud.show(false); this.mode = 'masterclass'; this.demo = true; this.m.hold = true; }
      if (mine !== this.asked) return;
      this.desk.show(); this.turf.clear();
      if (!(await k.bowl(this.world.atmosphere.current, nextFrame, (e, m) => this.turf.note(e, m))) || mine !== this.asked || !k.m) return;
      const m = k.m; m.hold = true;
      // the people of the last lesson who are in this one as well keep their clothes on
      if (this.demoed) this.ready(m, 'watch', true, false); else { this.m = m; m.pose(); capture(m, this.live); this.world.stadium.turf.clearMarks(); this.view.setBall(m); this.tellBoards(); }
      this.demoed = false;
      while (this.view.dress(m, 2) > 0) { await nextFrame(); if (mine !== this.asked) return; }
      this.view.tidy(m); this.bowling = false;
    } else if (c.speed !== undefined) k.setSpeed(k.speed);
    if (c.at !== undefined && Number.isFinite(c.at)) k.seek(c.at);
    this.desk.show(); this.desk.update();
    await this.dip(false);
  }
  /** calls so far: only the last one counts */ private asked = 0; private bowling = false; /** the people on the ground are still those of the menu */ private demoed = true;
  private leaveMasterclass(): void { this.asked++; if (this.mode !== 'masterclass') return; this.desk.close(); this.lesson.close(); this.bowling = false; this.demoed = true; }
  private lessonKey(code: string): boolean {
    const k = this.lesson, ask = (c: Choice): void => { this.audio.ui('move'); void this.openMasterclass(c); }, n = /^Digit([1-4])$/.exec(code);
    if (n) { ask({ view: LOOKS[Number(n[1]) - 1] }); return true; }
    switch (code) {
      case 'Escape': if (this.desk.listed) this.desk.list(false); else { this.audio.ui('back'); void this.quit(); } return true;
      case 'ArrowLeft': case 'ArrowRight': ask(k.nextBatter(code === 'ArrowRight' ? 1 : -1)); return true;
      case 'ArrowUp': case 'ArrowDown': ask(k.nextStroke(code === 'ArrowDown' ? 1 : -1)); return true;
      case 'KeyS': ask({ speed: SPEEDS[(SPEEDS.indexOf(k.speed) + 1) % SPEEDS.length] }); return true;
      case 'KeyV': ask({ view: LOOKS[(LOOKS.indexOf(k.look) + 1) % LOOKS.length] }); return true;
      case 'Space': k.paused = !k.paused; return true;
      case 'Comma': case 'Period': k.seek(k.t + (code === 'Period' ? 1 : -1) / 50); return true;
      case 'KeyH': this.desk.bare(); return true;
      default: return false;
    }
  }
  /** The camera of the Masterclass: four places, none of them the match's. */
  private stand(stage: ReturnType<typeof makeStage>, dt: number, portrait: number): void {
    const k = this.lesson, cam = this.engine.camera, hands = k.batter?.bat?.p, os = k.pupil.player.hand === 'left' ? 1 : -1;
    // the hands are followed a little softly, by the clock of the tape
    if (hands) { const f = Math.abs(stage.now - this.drawn) > 0.2 || this.grip[2] === 0 ? 1 : 1 - Math.exp(-Math.max(dt * k.rate, Math.abs(stage.now - this.drawn)) / 0.05); for (let i = 0; i < 3; i++) this.grip[i] += (hands[i] - this.grip[i]) * f; }
    const p = standpoint(k.look, os, this.grip, k.note.advance), fov = Math.min(70, p.fov * portrait);
    cam.up.set(0, 1, 0); toScene(p.eye, stage.end, cam.position); toScene(p.at, stage.end, _v);
    const far = cam.position.distanceTo(_v), low = Math.max(0, this.desk.share - 0.19) * far * Math.tan(fov * Math.PI / 360);
    _v.y -= low; cam.lookAt(_v);
    if (cam.fov !== fov || cam.near !== 0.1) { cam.fov = fov; cam.near = 0.1; cam.updateProjectionMatrix(); }
    this.engine.post.setShot({ focus: far, aperture: k.look === 'hands' ? 5.6 : 4, shutter: 180, cinema: 0.6 });
  }
  private readonly grip: [number, number, number] = [0, 0, 0];

  // ---- the breaks ----------------------------------------------------------------------------------------------------

  private shown = '';
  /** Between innings and at the end the card comes up by itself. */
  private breaks(again = false): void {
    const m = this.m, key = m.phase === 'innings' || m.phase === 'result' ? `${m.phase}/${m.match.current}` : '';
    if (key === this.shown && !again) return;
    this.shown = key;
    if (!key || this.demo || this.mode !== 'match') return;
    if (m.phase === 'result' && m.challenge && m.verdict) { this.judged(m.challenge.scenario, m.verdict); return; }
    const i = innings(m.match), t = m.teams;
    if (m.phase === 'innings') {
      const side = m.match.order[m.match.current + 1], next = t[side], limited = Number.isFinite(m.match.format.overs), chase = m.match.current === m.match.order.length - 2, need = 1 + m.match.innings.reduce((n, x) => n + (x.side === side ? -x.runs : x.runs), 0);
      const ahead = (this.part === 'bat' || this.part === 'bowl') && (this.part === 'bat') !== (side === 0), go = (): void => { this.card.close(); m.continue(); this.assign(); this.view.tidy(m); this.view.dress(m, 9); this.director.reset(); this.point(); this.tellBoards(); this.askBowler(); };
      this.card.open(m, { title: `${t[i.side].name} ${i.runs}/${i.wickets}${i.declared ? ' declared' : ''}`, headline: chase ? `${next.name} need ${need} to win${limited ? ` from ${oversWords(m.match.format.overs * 6)}` : ''}` : `${next.name} to bat`, awards: headlines(m, i), actions: [...(ahead ? [{ label: 'Simulate it', run: () => { go(); void this.simulate('innings'); } }] : []), { label: `${next.name} innings`, primary: true, run: go }] });
    } else {
      this.keep();
      // level after the last ball of a one-day or T20 match: a Super Over settles it, and another if that is level too. Who batted last bats first
      const p = this.plan, level = /tied/.test(m.match.result) && Number.isFinite(m.match.format.overs) && m.match.order.length === 2 && p && !m.challenge, whole = p?.decides ?? p;
      const decider = (): void => { if (!whole) return; const { overs, wickets, target, sitting, scenario, ballOvers, ...same } = whole.settings; void this.start({ part: whole.part, decides: whole, settings: { ...same, format: 'superover', first: m.match.order[1] } }); };
      this.card.open(m, { title: m.match.result || 'Stumps', headline: `${t[0].name} and ${t[1].name}, ${m.match.format.label}${level ? '. A Super Over decides it' : ''}`, awards: [playerOfTheMatch(m), ...headlines(m, i)].filter((a) => a !== null), actions: [{ label: 'Menu', run: () => void this.quit() }, { label: 'Play again', primary: !level, run: () => { if (whole) void this.start(whole); } }, ...(level ? [{ label: 'Super Over', primary: true, run: decider }] : [])] });
    }
    // two hundred ahead on first innings, the player's side may ask the other to bat again
    if (m.phase === 'innings' && canFollowOn(m.match) && m.settings.humans[m.match.innings[0].side]) this.card.offer('Enforce the follow-on', () => { m.followOn = true; });
  }

  /** The end of a challenge: how it came out, the stars it earned, and what next. */
  private judged(s: Scenario, v: Verdict): void {
    const m = this.m, book = this.profile.challenge, before = book.stars[s.id] ?? 0, next = this.menus.challenge.after(s.id), again = (): void => { if (this.plan) void this.start(this.plan); };
    // the runs of a scenario were partly made before the player came in: only a whole match goes into the career
    if (s.goal.kind === 'match') this.keep();
    if (v.stars > before) { book.stars[s.id] = v.stars; saveProfile(this.profile); }
    const on = { label: `Next: ${next.label}`, primary: v.outcome === 'won', run: (): void => { this.menus.challenge.choose(next.id); void this.start(this.menus.challenge.plan()); } };
    this.card.open(m, { title: { won: 'Challenge won', drawn: 'Drawn', lost: 'Not this time' }[v.outcome], headline: '', awards: [s.goal.kind === 'match' ? playerOfTheMatch(m) : null, ...headlines(m, innings(m.match))].filter((a) => a !== null), actions: [{ label: 'Challenges', run: () => void this.quit() }, { label: 'Try again', primary: v.outcome !== 'won', run: again }, on] });
    this.card.crown(stars(v.stars), `${s.label}. ${v.text}${/[.!?]$/.test(v.text) ? '' : '.'}`, v.stars > before && before ? 'Your best yet' : '');
  }

  /** Writes the player's own figures into the career book. */
  private keep(): void {
    const m = this.m, c = this.profile.career;
    if (this.saved || this.demo || this.part === 'watch' || this.part === 'two' || m.match.format.id === 'nets') return;
    this.saved = true;
    // a Super Over is the end of the match before it, not another one
    if (this.plan?.decides) { const w = m.match.winner, h = c.history[0]; if (w !== null && h) { c.tied--; if (w === 0) c.won++; else c.lost++; h.result = `Tied, then ${m.match.result} in the Super Over`; saveProfile(this.profile); } return; }
    c.matches++;
    if (m.match.winner === 0) c.won++; else if (m.match.winner === 1) c.lost++; else c.tied++;
    for (const i of m.match.innings) {
      if (i.side === 0 && this.part !== 'bowl') for (const b of i.batters) { c.runs += b.runs; c.balls += b.balls; c.fours += b.fours; c.sixes += b.sixes; if (b.out) c.outs++; c.best = Math.max(c.best, b.runs); if (b.runs >= 100) c.hundreds++; else if (b.runs >= 50) c.fifties++; }
      if (i.side === 1 && this.part !== 'bat') for (const b of i.bowlers) { c.overs += b.balls; c.conceded += b.runs; c.wickets += b.wickets; const f: [number, number] = [b.wickets, b.runs]; if (betterFigures(f, c.bestBowling)) c.bestBowling = f; }
    }
    c.history.unshift({ at: new Date().toISOString().slice(0, 10), format: m.match.format.label, us: m.teams[0].name, them: m.teams[1].name, result: m.match.result });
    c.history.length = Math.min(30, c.history.length);
    saveProfile(this.profile);
  }

  /** The computer plays on for both sides, as fast as it can, to a point the player names. */
  async simulate(until: number | 'innings' | 'wicket'): Promise<void> {
    const m = this.m, i = innings(m.match), from = { balls: i.balls, wickets: i.wickets, current: m.match.current };
    if (this.simulating || m.phase === 'innings' || m.phase === 'result') { this.resume(); return; }
    this.simulating = true; m.hold = false; this.menus.open('simulate'); this.paused = true; this.director.skip();
    m.autopilot = m.quick = true; if (m.choosing) m.pickBowler(m.suggest().id);
    const there = (): boolean => { const now = innings(m.match); return m.match.done || m.match.current !== from.current || now.closed || (typeof until === 'number' ? now.balls >= from.balls + until : until === 'wicket' ? now.wickets > from.wickets : false); };
    let last = performance.now();
    while (!there()) { m.step(1 / 30); m.events.length = 0; if (performance.now() - last > 24) { this.menus.report(`${m.teams[m.batting].name} ${m.scoreText()}`); await nextFrame(); last = performance.now(); if (this.m !== m) return; } }
    // let the ball in hand finish, so that play starts again between two balls
    const between = (): boolean => m.phase === 'setup' || m.phase === 'innings' || m.phase === 'result' || m.phase === 'over';
    while (!between()) m.step(1 / 30);
    m.events.length = 0; m.autopilot = m.quick = false; this.simulating = false;
    this.assign();
    if ((m.phase as string) === 'setup' || (m.phase as string) === 'over') { m.phase = 'setup'; m.start(); }
    this.view.tidy(m); this.view.dress(m, 9); this.view.setBall(m); this.world.stadium.turf.setPitch(m.pitch.look); this.hud.reset(); this.director.reset(); this.point(); this.tellBoards();
    this.resume();
  }

  // ---- the webcam ----------------------------------------------------------------------------------------------------

  /** `C`: the bat in the player's own hands, or back to the keys. */
  async toggleWebcam(open = false): Promise<void> {
    if (!this.webcam) {
      const { Webcam: Make } = await import('./webcam.ts');
      this.webcam = new Make(this.ui, this.audio, {
        match: () => (this.mode === 'match' ? this.m : null),
        assist: (a) => { this.profile.settings.assist = a; if (!this.demo) this.m.settings.assist = a; saveProfile(this.profile); },
        busy: (b) => { this.m.hold = b || this.mode === 'roam'; this.controls.camera1to1 = this.webcam?.batting ?? false; this.point(); },
        ready: () => { if (this.mode === 'menu') void this.start({ part: 'bat', settings: { ...(this.plan?.settings ?? this.profile.setup), format: 'nets' } }); else { this.resume(); this.point(); } },
      });
      this.webcam.setAssist(this.profile.settings.assist);
    }
    if (open) { this.webcam.open(); return; }
    const on = await this.webcam.toggle(this.m.hand);
    this.controls.camera1to1 = on; this.point();
    this.hud.note(on ? 'Webcam batting on' : 'Webcam batting off');
  }

  // ---- input ---------------------------------------------------------------------------------------------------------

  private key(code: string, e: KeyboardEvent): boolean {
    if (code === 'F11') { if (!onDesktop()) void toggleFullscreen(); return true; }
    if (this.menus.screen === 'simulate') return true;
    if (this.card.shown || this.editor.shown) {
      if (code === 'Escape' || (code === 'KeyB' && this.card.shown) || (code === 'KeyF' && this.editor.shown)) { if (this.editor.shown) this.editor.close(); else if (this.m.phase !== 'innings' && this.m.phase !== 'result') this.resume(); return true; }
      return false;
    }
    if (this.menus.screen) {
      if (code === 'Escape' || (code === 'KeyP' && this.menus.screen === 'pause')) { if (!this.menus.up() && this.mode === 'match') this.resume(); return true; }
      if (code === 'ArrowDown' || code === 'ArrowUp') { if (!(document.activeElement instanceof HTMLInputElement)) { this.menus.step(code === 'ArrowDown' ? 1 : -1); return true; } }
      if (code === 'KeyV' && this.menus.screen === 'home') { void this.enterRoam(); return true; }
      return false;
    }
    if (this.mode === 'film') { this.endFilm(); return true; }
    if (this.mode === 'masterclass') return this.lessonKey(code);
    if (this.mode === 'roam') switch (code) {
      case 'KeyM': case 'Escape': void this.toMatch(); return true;
      case 'KeyE': this.read = !this.read; return true;
      case 'KeyY': { const all = Object.keys(SKIES) as Sky[]; void this.changeTime(this.world.atmosphere.current, all[(all.indexOf(this.world.weather.kind) + 1) % all.length]).then(() => this.say(SKIES[this.world.weather.kind].label)); return true; }
      case 'KeyT': void this.changeTime(TIMES[(TIMES.indexOf(this.world.atmosphere.current) + 1) % TIMES.length]).then(() => this.say(timeLabel(this.world.atmosphere.current))); return true;
      case 'KeyH': this.profile.settings.hints = !this.profile.settings.hints; this.roamHints(); return true;
      default: return /^(Key[WASD]|Arrow|Shift|Space)/.test(code);
    }
    return this.mode === 'match' && this.matchKey(code, e);
  }

  private matchKey(code: string, e: KeyboardEvent): boolean {
    const m = this.m;
    if (this.director.studioKey(code)) return true;
    if (this.hud.picking) { const n = /^Digit([1-9])$/.exec(code); if (n) { this.hud.pickKey(Number(n[1])); return true; } if (code === 'Space' || code === 'Enter' || code === 'NumpadEnter') { this.hud.pickBest(); return true; } }
    switch (code) {
      case 'Escape': case 'KeyP': this.pause(); return true;
      case 'KeyC': void this.toggleWebcam(); return true;
      case 'KeyV': void this.enterRoam(); return true;
      case 'KeyM': if (!m.humanBats || this.director.busy) return true; break;
      case 'KeyB': this.openCard(); return true;
      case 'KeyH': this.profile.settings.hints = this.controls.hints = this.controls.always = !this.profile.settings.hints; saveProfile(this.profile); return true;
      case 'KeyG': {
        if (!m.humanBats) return true;
        if (!m.mayAttack) { this.hud.say('Not in a Test', 'The attacking mode is for the shorter games', 2); return true; }
        const on = m.setAttack(!m.settings.attack); this.profile.settings.attack = on; saveProfile(this.profile); this.audio.ui('select');
        this.hud.say(on ? 'Attacking' : 'By the book', on ? 'He moves about his crease with your aim, and any stroke is on' : 'Textbook stance and strokes', 2); return true;
      }
      case 'KeyR': if (m.requestReview()) this.audio.ui('confirm'); return true;
      case 'KeyF': if (m.humanBowls && (m.phase === 'setup' || m.phase === 'over')) { this.paused = true; this.editor.open(m, this.controls.flipped(m)); this.audio.ui('select'); } return true;
      case 'Enter': case 'NumpadEnter': this.skip(); return true;
      case 'Camera': this.cams.open(); return true;
      default: break;
    }
    const bowling = m.humanBowls && (m.phase === 'setup' || m.phase === 'runup') && !m.choosing, n = DIGIT.exec(code);
    if (n && (!bowling || e.shiftKey)) { this.camera(CAMERAS[Number(n[1]) - 1].id); return true; }
    if ((code === 'Space' && (this.director.busy || !m.live)) && !(m.humanBowls && (m.phase === 'setup' || m.phase === 'runup')) && !(m.humanBats && m.phase === 'runup')) { this.skip(); return true; }
    return this.controls.key(code, m);
  }
  /** On to the next thing worth seeing. */
  private skip(): void { if (this.director.skip()) { this.m.cutShort(); return; } this.m.skip(); }
  /** 1 to 9, or the list on the screen, whatever the ball is doing. Slow motion is a tape, the others are places to stand. */
  camera(id: CameraId): void {
    const m = this.m;
    if (id === 'replay') { if (!this.director.openStudio(m)) this.hud.note('Nothing to replay yet'); return; }
    // picked with the ball on its way from the bat it is for this ball; before that it is where he means to play from
    const away = m.play !== null && m.phase !== 'setup', label = CAMERAS.find((c) => c.id === id)?.label ?? '';
    this.director.choose(id, away && (m.humanBats || m.humanBowls)); this.controls.recut();
    if (away && (m.humanBats || m.humanBowls)) { this.hud.note(`${label}, for this ball`); return; }
    const s = this.profile.settings;
    if (m.humanBats) { this.batCamera = id; if (!this.webcam?.batting) s.batCamera = id; } else if (m.humanBowls) s.bowlCamera = this.bowlCamera = id; else this.watchCamera = id;
    saveProfile(this.profile); this.hud.note(label);
  }

  private mouse(button: number): boolean {
    if (this.mode === 'film') { this.endFilm(); return true; }
    if (this.mode === 'masterclass') { if (this.desk.listed) this.desk.list(false); else if (button === 0) this.lesson.paused = !this.lesson.paused; return true; }
    if (this.mode === 'roam') { if (button === 0 && !this.input.locked && this.input.last !== 'touch') this.input.lock(); return true; }
    if (this.mode !== 'match' || this.paused || this.card.shown || this.editor.shown || this.menus.screen) return false;
    if (this.director.onAir.studio) { this.director.studioKey('Space'); return true; }
    if (this.director.busy || this.m.phase === 'dead' || this.m.phase === 'over') { this.skip(); return true; }
    return this.controls.mouse(button, this.m);
  }
  private pad(b: PadButton): void {
    const m = this.m, sheet = this.card.shown || this.editor.shown;
    if (this.mode === 'film') { this.endFilm(); return; }
    if (this.mode === 'masterclass') { const c = LESSON_PAD[b]; if (c) this.lessonKey(c); return; }
    if (this.menus.screen === 'simulate') return;
    if (this.webcam?.full) { if (b === 'B' || b === 'Start' || b === 'Back') this.webcam.close(); else if (b === 'A') this.press(); else if (b === 'Down' || b === 'Right') this.tab(1); else if (b === 'Up' || b === 'Left') this.tab(-1); return; }
    if (this.menus.screen || sheet) {
      if (b === 'B' || (b === 'Start' && this.menus.screen === 'pause')) { if (this.editor.shown) this.editor.close(); else if (this.card.shown) { if (m.phase !== 'innings' && m.phase !== 'result') this.resume(); } else if (!this.menus.up() && this.mode === 'match') this.resume(); }
      else if (b === 'A') { if (sheet) this.press(); else this.menus.press(); } else if (b === 'Down') { if (sheet) this.tab(1); else this.menus.step(1); } else if (b === 'Up') { if (sheet) this.tab(-1); else this.menus.step(-1); }
      else if (b === 'Right') { if (sheet) this.tab(1); else this.menus.nudge(1); } else if (b === 'Left') { if (sheet) this.tab(-1); else this.menus.nudge(-1); }
      return;
    }
    if (this.mode === 'roam') { if (b === 'B' || b === 'Start') void this.toMatch(); else if (b === 'X' || b === 'A') this.read = !this.read; else if (b === 'Y') this.key('KeyT', new KeyboardEvent('keydown')); return; }
    if (this.hud.picking) { if (b === 'A') { if (this.hud.root.contains(document.activeElement)) this.press(); else this.hud.pickBest(); } else if (b === 'Right' || b === 'Down') this.tab(1); else if (b === 'Left' || b === 'Up') this.tab(-1); return; }
    if (b === 'Start') { this.pause(); return; }
    if (this.director.onAir.studio) { this.director.studioKey(b === 'A' ? 'Space' : b === 'B' || b === 'Left' || b === 'Back' ? 'Enter' : 'NextAngle'); return; }
    if (b === 'Back') { if (!m.requestReview()) this.openCard(); return; }
    if ((b === 'Up' || b === 'Down') && !this.director.busy && this.controls.pickFoot(b === 'Up' ? 'front' : 'back', m)) return;
    if (b === 'Up' || b === 'Down' || b === 'RS') { this.camera(VIEWS[(VIEWS.indexOf(this.director.showing) + (b === 'Down' ? VIEWS.length - 1 : 1)) % VIEWS.length]); return; }
    if (b === 'Left') { this.camera('replay'); return; }
    if (b === 'Y' && m.humanBowls && m.phase === 'setup') { this.matchKey('KeyF', new KeyboardEvent('keydown')); return; }
    if (b === 'A' && (this.director.busy || m.phase === 'dead' || m.phase === 'over')) { this.skip(); return; }
    this.controls.pad(b, m);
  }
  private press(): void { (document.activeElement as HTMLElement | null)?.click(); }
  private tab(by: number): void { const root = this.webcam?.full ? this.webcam.panel.root : this.hud.picking ? this.hud.root : this.card.shown ? this.card.root : this.editor.root, all = [...root.querySelectorAll<HTMLElement>('button')].filter((e) => e.offsetParent), i = all.indexOf(document.activeElement as HTMLElement); all[(i + by + all.length) % all.length]?.focus(); }

  /** Hands above the head, or nobody in front of the camera: the match waits, and goes on again. */
  private signalled(s: 'pause' | 'resume' | null): void {
    if (s === 'pause' && !this.paused && !this.menus.screen) { this.pause(); this.hud.note('Paused from the webcam'); }
    else if (s === 'resume' && this.menus.screen === 'pause') this.resume();
  }

  // ---- news ----------------------------------------------------------------------------------------------------------

  private tell(l: StoryLine): void {
    const how = this.profile.settings.commentary, v = this.profile.settings.volume;
    if (how === 'off') return;
    this.hud.tell(l);
    if (how === 'spoken') speak(l.text, v.master * 0.9, l.tone === 'six' || l.tone === 'wicket' || l.tone === 'four');
  }
  /** His last six balls: 1 where he swung far too late; and whether he has been told what to do about it. */
  private lately: number[] = []; private hinted = false;
  private happen(e: MatchEvent): void {
    const m = this.m, t = this.world.stadium.turf;
    this.sound.on(e, m); this.director.on(e, m); this.turf.note(e, m);
    // four of the last six swings far too late: the ball is quicker than he is, and there is something to be done about it
    if (e.type === 'release') this.lately = [...this.lately, 0].slice(-6);
    else if (e.type === 'scored' && m.humanBats && m.body.swing && m.last && m.last.timing > 85 && this.lately.length) this.lately[this.lately.length - 1] = 1;
    if (e.type === 'setup' && !this.hinted && this.lately.reduce((a, b) => a + b, 0) >= 4 && m.humanBats && m.settings.ballSpeed === 'real' && m.settings.assist !== 'raw') { this.hinted = true; this.hud.note('Too quick? Settings has a slower ball speed', 7); }
    if (e.type === 'setup' || (e.type === 'innings' && e.ended)) this.unwritten = true; else if (e.type === 'result' && this.mode === 'match' && !this.demo && this.part !== 'watch' && m.match.format.id !== 'nets') this.letGo();
    if (this.mode === 'match') { this.hud.on(e, m); const told = this.narrator.on(e, m); if (told) this.tell(told); }
    switch (e.type) {
      case 'setup': this.controls.newBall(); this.point(); if (this.live.end !== m.end) this.rig.cut(); break;
      case 'release': { letGo(m, this.live.spin); this.controls.bowled(m); this.webcam?.released(m); break; }
      case 'bounce': if (e.first && e.strip) t.addMark(e.gx, -e.gy, 0.008 + Math.min(0.012, e.speed * 0.001), clamp(0.35 + e.speed * 0.05, 0.3, 1)); break;
      case 'footfall': if (e.heavy) { const [gx, gy] = m.spotOnGround(e.who.x, e.who.y); t.addFootmark(gx, -gy, m.end ? 0 : Math.PI, 0.3); } break;
      case 'bat': if (m.humanBats) this.input.rumble(Math.min(1, e.speed / 40), 0.4, e.quality > 0.7 ? 60 : 130); break;
      case 'scored': this.view.setBall(m); this.tellBoards(); break;
      case 'over': t.setPitch(m.pitch.look); break;
      case 'newball': this.view.setBall(m); break;
      default: break;
    }
  }

  /** The two scoreboards on the bank. */
  private tellBoards(): void {
    const m = this.m, i = innings(m.match), t = m.teams, bat = t[i.side].players, bowl = i.bowlers[i.bowler], c = chaseState(m.match), last = i.fow.at(-1), wants = strikerLine(i);
    this.world.stadium.scoreboard.set({
      home: t[0].name, away: t[1].name, batting: i.side === 0 ? 'home' : 'away', runs: i.runs, wickets: i.wickets, overs: oversText(i.balls), target: i.target,
      lastWicket: last ? `${bat[last.batter]?.short} ${i.batters.find((b) => b.id === last.batter)?.runs ?? ''}` : undefined, lastWicketRuns: last?.runs ?? null,
      batters: [i.striker, i.nonStriker].sort((a, b) => a - b).map((k) => i.batters[k]).filter(Boolean).map((b) => ({ name: bat[b.id].short, runs: b.runs, balls: b.balls, onStrike: b === wants })),
      bowler: bowl ? t[1 - i.side].players[bowl.id].short : undefined, figures: bowl ? `${bowl.wickets}-${bowl.runs}` : undefined,
      headline: m.match.result || (c && c.need > 0 && Number.isFinite(c.balls) ? `Need ${c.need} from ${c.balls} balls` : `${t[0].name} and ${t[1].name}`),
    });
  }
  private say(text: string): void { this.sign.firstElementChild!.textContent = text; this.sign.lastElementChild!.textContent = ''; this.said = 2; }
  private said = 0;

  // ---- one frame -----------------------------------------------------------------------------------------------------

  frame(dt: number): void {
    const e = this.engine, cam = e.camera, m = this.m, playing = this.mode === 'match', portrait = clamp(1.25 / Math.max(0.4, cam.aspect), 1, 1.9);
    this.time += dt;
    this.input.poll();
    const frozen = this.simulating || this.mode === 'film' || this.mode === 'masterclass' || (playing && (this.paused || this.counting > 0 || this.director.holding));
    if (playing && !this.paused && !(this.counting > 0) && !this.card.shown) { this.controls.update(dt, m); if (this.director.onAir.studio) this.director.scrub(clamp(this.input.axis(['ArrowLeft'], ['ArrowRight']) + this.input.lx, -1, 1) * 0.35 * dt); }
    if (this.counting > 0 && playing && !this.paused) { const was = Math.ceil(this.counting); this.counting -= dt / 0.7; if (this.counting > 0 && Math.ceil(this.counting) < was) this.audio.ui('move'); }
    this.hud.counting(playing && !this.paused ? this.counting : 0);
    if (!frozen) {
      const before = m.now;
      m.step(dt);
      for (const x of m.take()) this.happen(x);
      m.pose(); capture(m, this.live); turnBall(this.live.spin, ...this.live.turn, m.now - before); m.seam(this.live.spin);
      if (!m.review && (m.live || m.phase === 'dead' || m.phase === 'runup')) this.tape.push(this.live);
      if (this.demo && m.phase === 'result') this.background();
    }
    this.view.dress(m, 1);

    // whose picture
    this.rig.portrait = portrait;
    let stage = this.live;
    const rest = playing && (m.phase === 'innings' || m.phase === 'result' || (m.phase === 'over' && this.profile.settings.television && m.phaseT > 0.25 && !(this.rig.shot === 'middle' && m.phaseT < 3.1)));
    if (this.mode === 'roam') this.roam.update(dt, this.input, cam);
    else if (this.mode === 'film') {
      const shot = this.film.frame(dt, e, portrait);
      if (shot) { stage = shot; const k = this.film.dark; this.fade.style.opacity = String(k); (this.bars.firstElementChild as HTMLElement).style.opacity = String(this.film.title); } else this.endFilm();
    }
    else if (this.mode === 'masterclass') { const seen = this.bowling ? null : this.lesson.frame(dt); if (seen) { stage = seen; this.stand(stage, dt, portrait); this.desk.update(); } }
    else if (this.mode === 'menu' || rest) { if (rest && !this.resting) this.drone.start(Math.floor(innings(m.match).balls / 6) % DRIFTS.length); toggle(this.fade, 'on', this.drone.update(dt, cam, portrait) || this.dark); }
    else stage = this.director.direct(this.paused ? 0 : dt, m, this.live, cam);
    this.resting = rest;
    const tracking = playing && m.review?.stage === 'track';
    if (tracking && !this.tracked) this.marks.tracking.open(m.review as NonNullable<typeof m.review>);
    if (tracking) { const r = m.review as NonNullable<typeof m.review>, k = r.stages.findIndex((x) => x.id === 'track'), from = k > 0 ? r.stages[k - 1].until : 0; this.marks.tracking.progress(clamp((r.t - from - 0.4) / 4.8, 0, 1)); } else if (this.tracked) this.marks.tracking.close();
    this.tracked = tracking;

    const air = this.director.onAir, first = playing && !rest && this.rig.shot === 'helmet' && !air.replay;
    this.controls.paint(m, this.marks, playing && !rest && !air.replay && !this.director.busy && !this.paused);
    this.view.draw(stage, { eyes: first ? m.striker : null, people: !tracking, ballSize: playing && !air.replay && !rest ? this.profile.settings.ball : 'true', facing: m.phase === 'flight' && m.humanBats, ballPixels: playing ? 1.4 : this.mode === 'film' || this.mode === 'masterclass' ? 0 : 1.2, slow: air.replay || this.mode === 'film' || (this.mode === 'masterclass' && (this.lesson.slow || this.lesson.paused)) });
    this.light(stage, rest);
    // in slow motion the whole world is slow: the dust, the wind in the grass, the hands in the crowd
    const away = air.replay || (this.mode === 'film' && this.film.taped) || this.mode === 'masterclass', pace = away ? clamp((stage.now - this.drawn) / Math.max(1e-4, dt), 0, 1) : 1;
    this.drawn = stage.now; this.turf.frame(stage);
    this.world.update(dt * pace);
    if (this.crowd) { toScene(stage.ballOn ? stage.ball : [10, 0, 1], stage.end, _v); this.crowd.watch(_v.x, _v.y, _v.z); }
    this.sound.update(dt, cam, m, this.world.atmosphere.current, this.crowd ? 1 : 0.7, this.world.weather.kind === 'drizzle' ? 0.6 : 0);
    if (this.webcam?.batting) { if (!frozen) this.webcam.frame(m, dt); if (playing && !this.card.shown && !this.editor.shown) this.signalled(this.webcam.signal(dt, this.paused)); }
    if (this.mode !== 'film' && this.mode !== 'masterclass') {
      const show = playing && !rest && this.director.busy, away = this.mode === 'menu' || rest;
      e.post.setShot({ focus: show ? this.rig.focus : null, aperture: 2.8, shutter: show || away ? 180 : 90, cinema: show ? 1 : away ? 0.6 : 0 });
    }

    // and what is written over it
    if (playing) {
      const quiet = air.replay || rest || !!m.review;
      this.hud.quiet(quiet); this.cams.show(this.director.showing, this.director.canReplay(m));
      this.hud.update(m, this.live, this.paused ? 0 : dt, { flip: this.controls.flipped(m), aim: this.controls.aiming(m), time: this.time, radar: !quiet && (m.humanBats || m.humanBowls || m.live) });
      this.hud.hint(this.paused || quiet ? [] : this.controls.help(m), m.humanBowls);
      const still = this.paused || quiet || !m.batsNow || (m.phase !== 'setup' && m.phase !== 'runup' && m.phase !== 'flight') || this.director.busy, cam1 = this.webcam?.batting ?? false, mind = this.controls.calling(m), guess = cam1 ? this.webcam?.guess ?? '' : '', foot = this.controls.footing, named = mind.called?.name ?? '';
      this.hud.strokesFor(!still && this.input.last !== 'touch', !cam1 && this.profile.settings.hints && this.input.last === 'keys', mind.keys, cam1 ? guess : !foot || /foot/i.test(named) ? named : named ? `${foot}: ${named.charAt(0).toLowerCase()}${named.slice(1)}` : foot, cam1 ? guess !== '' : mind.sure, mind.called?.instead);
      if (m.choosing && !this.paused && m.phase !== 'innings') this.askBowler();
      if (this.unwritten && (m.phase === 'setup' || m.phase === 'innings')) { this.unwritten = false; this.writeDown(); }
      this.breaks();
    }
    toggle(this.caption, 'on', playing && air.replay && !m.review);
    if (air.replay) { const [b, s, i, sm] = this.caption.children as unknown as HTMLElement[]; b.textContent = air.studio ? 'Slow motion' : 'Replay'; s.textContent = air.label; i.style.setProperty('--k', String(clamp(air.k, 0, 1))); sm.textContent = air.studio && this.input.last !== 'touch' ? (this.input.last === 'pad' ? 'X changes the angle, the left stick winds the tape, A stops it, B goes back' : '1 to 6 change the angle, arrows wind the tape, Space stops it, Enter goes back') : ''; }
    if (this.mode === 'roam') this.tellPlace(dt);
    this.touch(playing, rest);
    e.steady = playing && !rest && (m.phase === 'runup' || m.phase === 'flight' || m.phase === 'play');
    if (this.drawing) e.render(dt);
    this.input.endFrame();
  }
  /** a ball has been finished since the match was last written down */ private unwritten = false;
  private drawn = 0; private tracked = false; private resting = false; private dark = false;

  /** Shadows are sharpest where the picture is. */
  private light(s: ReturnType<typeof makeStage>, rest: boolean): void {
    const c = this.engine.camera, f = this.focus;
    if (this.mode === 'film') f.copy(this.film.heart).setY(0);
    else if (this.mode === 'roam') { c.getWorldDirection(_v); f.copy(c.position).addScaledVector(_v.setY(0).normalize(), 9); f.y = this.roam.position.y; }
    else if (this.mode === 'masterclass') f.set(1.4, 0, 0);
    else if (this.mode === 'menu' || rest) f.set(10, 0, 0);
    else {
      // between the near end of the picture and the ball
      toScene(s.ballOn && s.live ? s.ball : [8, 0, 0], s.end, _v); _v.y = 0; c.getWorldDirection(_w);
      const d = clamp(_v.distanceTo(c.position) * 0.55, 3, 26);
      f.copy(c.position).addScaledVector(_w.setY(0).normalize(), d).lerp(_v, 0.45); f.y = 0;
    }
    this.engine.shadows.setFocus(f);
  }
  private tellPlace(dt: number): void {
    this.said -= dt;
    if (this.said > 0) { toggle(this.sign, 'on', true); return; }
    const p = this.roam.place;
    toggle(this.sign, 'on', p !== null);
    if (!p) { this.read = false; return; }
    const [b, t] = this.sign.children as unknown as HTMLElement[];
    if (b.dataset.of !== p.name || b.dataset.read !== String(this.read)) { b.dataset.of = p.name; b.dataset.read = String(this.read); b.replaceChildren(p.name, ...(this.read || !p.note ? [] : [h('kbd', {}, 'E')])); t.textContent = this.read ? p.note : ''; }
  }

}
const _v = new THREE.Vector3(), _w = new THREE.Vector3();
