// Everything that can be heard. The engine is made with the page and stays silent and free of cost until the first click
// or key, when `unlock()` builds the audio graph; whatever was set before then is remembered and applied. Every method may
// be called at any time, with or without a sound card, in Node too.
//
// Positions are scene coordinates (site-plan.ts): a three.js vector, any { x, y, z }, or three numbers.
import { BAT } from '../physics/cricket-ball.ts';
import type { Contact } from '../physics/cricket-ball.ts';
import type { UiKind } from './audio-match.ts';
import { loudness, Mixer } from './audio-mixer.ts';
import type { BusName, Place, Shot } from './audio-mixer.ts';
import { Places } from './audio-places.ts';
import type { Ambience } from './audio-places.ts';
import { Score } from './audio-score.ts';
import type { Part } from './audio-score.ts';
import type { SoundName } from './audio-recipes.ts';
import { clamp, clamp01, invLerp, lerp, mulberry32, smooth } from './math.ts';
import type { Rng } from './math.ts';
import type { QualityName } from './quality.ts';

export type { Ambience, Place, UiKind };
export { contactTrace } from './audio-match.ts';

export type Bus = 'master' | BusName;
export type Surface = 'grass' | 'gravel' | 'stone' | 'wood' | 'pitch';
/** Where on the blade a poor one was hit: down by the toe, or up where the handle goes in. */
export type BatZone = 'toe' | 'splice';

export interface AudioOptions {
  quality?: QualityName;
  /** Folder of the recordings, with a trailing slash. By default `audio/` beside the page. */
  assets?: string;
  /** Plays into this context instead of one of its own; an OfflineAudioContext renders a scene for inspection. */
  context?: BaseAudioContext;
  seed?: number;
}

const BUSES: readonly Bus[] = ['master', 'sfx', 'crowd', 'ambience', 'ui'];
interface Budget { voices: number; /** sides of the ground with a crowd of their own */ banks: number; /** head-related filtering */ hrtf: boolean }
const BUDGET: Record<QualityName, Budget> = {
  low: { voices: 24, banks: 2, hrtf: false }, medium: { voices: 32, banks: 3, hrtf: false }, high: { voices: 48, banks: 4, hrtf: true }, ultra: { voices: 64, banks: 4, hrtf: true },
};
/** Seconds between looks at the ambience, and how far ahead it is laid out: far enough to ride over a long frame. */
const TICK = 0.25, AHEAD = 3;
/** Levels at which steps on different ground sound equally heavy. */
const STEP: Record<Surface, number> = { grass: 0.06, gravel: 0.15, stone: 0.085, wood: 0.08, pitch: 0.085 };
/** Where things happen when nobody says: at the striker's end, and on a good length. */
const CREASE: Place = [0.6, 0.6, 0], LENGTH: Place = [7, 0, 0], KEEPER: Place = [-9, 1, 0];

const folder = (): string => `${(import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './'}audio/`;

export class AudioEngine {
  /** Resolves once every sound is rendered and every recording decoded. Nothing has to wait for it. */
  readonly ready: Promise<void>;
  private readonly options: AudioOptions;
  private readonly rng: Rng;
  private readonly levels: Record<Bus, number> = { master: 0.9, sfx: 1, crowd: 0.85, ambience: 0.8, ui: 0.7 };
  private readonly air: Ambience = { timeOfDay: 'midday', nearLake: 0, village: 0, crowd: 0, rain: 0 };
  private quality: QualityName;
  private mood = 0.15;
  private silent = false;
  private over = false;
  private mixer: Mixer | null = null;
  private score: Score | null = null;
  private places: Places | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private loaded: () => void = () => {};

  constructor(options: AudioOptions = {}) {
    this.options = options;
    this.quality = options.quality ?? 'high';
    this.rng = mulberry32(options.seed ?? 0x5ca1ab1e);
    this.ready = new Promise((resolve) => { this.loaded = resolve; });
  }

  /** True while sound is coming out, or would be if anything made some. */
  get running(): boolean { return this.mixer?.ctx.state === 'running'; }
  get muted(): boolean { return this.silent; }
  /** Sounds playing or about to, not counting the ambience. */
  get voices(): number { return this.mixer?.playing ?? 0; }

  /**
   * Turns the sound on. Browsers only allow that from inside a click, a tap or a key press, and some take it away again
   * when a call comes in or a headset is pulled out, so call it on every such event: while it runs, this does nothing.
   */
  unlock(): void {
    if (this.over) return;
    if (!this.mixer) this.build();
    if (!this.hidden) this.mixer?.wake();
  }

  // The ball

  /**
   * Ball on bat. `quality` is how well it was middled, `speed` how fast the ball left, in metres per second: 4 is a block
   * dropped at the feet, 35 a drive for six. `zone` says where a poor one was hit; without it that is left to chance.
   */
  bat(quality: number, speed: number, pos: Place = CREASE, zone?: BatZone): void {
    if (!this.mixer) return;
    const q = clamp01(quality), hard = lerp(0.24, 1, smooth(2, 32, speed)), poor = (zone ?? (this.rng() < 0.6 ? 'toe' : 'splice')) === 'toe' ? 'batToe' : 'batSplice';
    const middle = smooth(0.52, 0.9, q), dull = smooth(0.5, 0.14, q), good = 1 - middle - dull;
    // a soft touch does not squash the ball, and it is the crack that goes missing
    const shot = { at: pos, rate: this.vary(0.025) * lerp(0.985, 1.015, hard), cut: lerp(3600, 20000, hard ** 1.4), rank: 9 };
    if (middle > 0.02) this.shoot('batMiddle', { ...shot, gain: 1.3 * hard * middle ** 0.75, echo: 0.5 });
    if (good > 0.02) this.shoot('batGood', { ...shot, gain: hard * good ** 0.75, echo: 0.42 });
    if (dull > 0.02) this.shoot(poor, { ...shot, gain: (poor === 'batToe' ? 1 : 0.6) * hard * dull ** 0.75, echo: 0.28 });
    if (hard >= 0) this.mixer.duck(0.45 * hard * lerp(0.4, 1, q));
  }

  /** Whatever the physics made of ball on bat: off the middle or away from it, off the edge, or into the hands. */
  contact(c: Contact, pos: Place = CREASE): void {
    // the spring left in the blade where the ball met it says how well it was middled, and a fine edge hardly slows the ball
    if (c.face === 1 || c.face === -1) this.bat(invLerp(0.22, 0.5, c.e), c.outSpeed, pos, c.along > BAT.sweet ? 'toe' : 'splice');
    else if (c.face === 2) this.edge(pos, smooth(0.97, 0.6, c.outSpeed / Math.max(1, c.inSpeed)));
    else if (c.face === 3) this.shoot('gloves', { at: pos, gain: 0.42 * lerp(0.3, 1, smooth(4, 34, c.inSpeed)), rate: this.vary(0.05) * 0.86, cut: 2600, echo: 0.2, rank: 8 });
  }

  /** The faintest snick. `thickness` 0..1 lets some of the blade be heard as well. */
  edge(pos: Place = CREASE, thickness = 0): void {
    this.shoot('edge', { at: pos, gain: 0.36, rate: this.vary(0.05), echo: 0.12, rank: 9 });
    this.shoot('batSplice', { at: pos, gain: 0.36 * clamp01(thickness), rate: this.vary(0.03) * 1.06, echo: 0.2, rank: 8 });
  }

  /** Ball on pad at `speed` metres per second. */
  pad(speed = 28, pos: Place = CREASE): void {
    const hard = lerp(0.3, 1, smooth(4, 34, speed));
    this.shoot('pad', { at: pos, gain: 0.83 * hard, rate: this.vary(0.05), cut: lerp(1800, 9000, hard), echo: 0.24, rank: 8 });
  }

  /**
   * The ball pitching. `speed` is how fast it came down, in metres per second: not its pace, but the vertical part, some 8
   * for a fast bowler's good length. `pos` tells the pitch from the outfield.
   */
  bounce(speed: number, pos: Place = LENGTH): void {
    const hard = smooth(0.3, 9, speed), x = 'x' in pos ? pos.x : pos[0], z = 'x' in pos ? pos.z : pos[2], pitch = x > -2.6 && x < 22.7 && Math.abs(z) < 1.53;
    this.shoot(pitch ? 'bouncePitch' : 'bounceGrass', { at: pos, gain: (pitch ? 0.33 : 0.29) * hard, rate: this.vary(0.06) * lerp(0.94, 1.05, hard), cut: lerp(1400, 9000, hard), echo: pitch ? 0.2 : 0.08, rank: 5 });
  }

  /** Bowled, stumped or run out: the whole clatter, from the first knock to the last bail lying still. */
  stumps(speed = 30, pos: Place = CREASE): void {
    const hard = lerp(0.45, 1, smooth(5, 34, speed));
    this.shoot('stumps', { at: pos, gain: 1.2 * hard, rate: this.vary(0.03), cut: lerp(5000, 20000, hard), echo: 0.45, rank: 9 });
    if (hard >= 0) this.mixer?.duck(0.4 * hard);
  }

  /** One contact of a stump or a bail, for a wicket that is simulated piece by piece. */
  clack(part: 'stump' | 'bail', strength: number, pos: Place = CREASE): void {
    const v = clamp01(strength);
    this.shoot(part === 'stump' ? 'clackStump' : 'clackBail', { at: pos, gain: (part === 'stump' ? 0.46 : 0.33) * v, rate: this.vary(0.06), cut: lerp(2500, 16000, v), echo: 0.35, rank: 6 });
  }

  /** Into the gloves, at `speed` metres per second. */
  keeperTake(speed: number, pos: Place = KEEPER): void {
    const hard = lerp(0.2, 1, smooth(3, 34, speed));
    this.shoot('gloves', { at: pos, gain: 0.6 * hard, rate: this.vary(0.05), cut: lerp(1500, 12000, hard), echo: 0.3, rank: 7 });
  }

  /** An arm coming over: a throw from the field, or the bowler letting go. */
  throwIn(pos?: Place): void {
    this.shoot('throwing', { at: pos, near: 6, gain: 0.035, rate: this.vary(0.08), echo: 0, rank: 3 });
  }

  /** The ball going past close by, at `speed` metres per second. */
  ballWhiz(pos: Place, speed: number): void {
    const fast = smooth(14, 42, speed);
    this.shoot('whiz', { at: pos, near: 6, gain: 0.045 * fast, rate: lerp(0.8, 1.2, fast) * this.vary(0.04), echo: 0, roam: true, rank: 3 });
  }

  /** The ball into the picket fence. */
  fence(speed: number, pos?: Place): void {
    this.shoot('fence', { at: pos, gain: 0.65 * lerp(0.2, 1, smooth(2, 24, speed)), rate: this.vary(0.06), echo: 0.2, rank: 5 });
  }

  /** The ground's siren for a front-foot no-ball, from the roof of the pavilion. */
  siren(): void {
    this.shoot('siren', { at: [88, 9, -34], gain: 0.065, echo: 0.5, rank: 7 });
  }

  // Feet

  /** One step. `gain` 1 is a walk; a fast bowler's last strides are nearer 2. */
  shoes(surface: Surface, pos: Place, gain = 1): void {
    // clay under grass is firm but not stone: the same step, slower and with its top taken off
    const clay = surface === 'pitch', name: SoundName = clay ? 'foot_stone' : `foot_${surface}`;
    this.shoot(name, { at: pos, near: 4, gain: STEP[surface] * clamp(gain, 0, 3) * (0.8 + this.rng() * 0.4), rate: this.vary(0.07) * (clay ? 0.84 : 1), cut: clay ? 2600 : 14000, echo: 0, roam: true, rank: 1 });
  }

  /** Spikes biting into the pitch: the bowler's delivery stride, a batter digging in. */
  spikes(pos?: Place, gain = 1): void {
    this.shoot('spikes', { at: pos, near: 7, gain: 0.13 * clamp(gain, 0, 3), rate: this.vary(0.08), echo: 0.05, rank: 2 });
  }

  // The crowd

  /** 0 a sleepy session, 1 the last over of a final: how loud and how lively the talk on the banks is. */
  setExcitement(level: number): void {
    const v = clamp01(level);
    if (!(Math.abs(v - this.mood) > 0.004)) return;
    this.mood = v;
    this.places?.set(this.air, v);
  }

  /** 0.2 for a tidy single, 0.6 for a good stroke, 1 for a boundary. */
  applause(level: number): void {
    const v = clamp01(level);
    if (!this.places || !(v > 0)) return;
    this.places.clap(v, lerp(0.9, 3.4, v));
    this.places.stir(v * 0.45);
  }

  /** People on their feet: 0.6 for a four, 1 for a six or a wicket. */
  cheer(level: number): void {
    const v = clamp01(level);
    if (!this.places || !(v > 0)) return;
    this.places.chorus('roar', 0.24 * v, 0.12);
    this.places.clap(v * 0.95, lerp(2, 4.5, v), 0.35);
    this.places.whistles(Math.round(v * v * (2 + this.rng() * 3)), 0.5, 2.4);
    this.places.stir(v);
  }

  /** "Oooh": past the edge, just short of the fielder, just over the bar. */
  gasp(): void {
    this.places?.chorus('ooh', 0.25, 0.07);
    this.places?.stir(0.55);
  }

  /** "Howzat!" from the bowler and the close fielders, and the banks joining in. */
  appeal(pos: Place = CREASE): void {
    this.shoot('howzat', { at: pos, near: 40, gain: 0.17, rate: this.vary(0.04), echo: 0.6, rank: 8 });
    this.places?.chorus('ooh', 0.11, 0.2, { delay: 0.5 });
    this.places?.stir(0.6);
  }

  /** A fifty, a hundred, the winning run: everybody stands, and goes on clapping. */
  milestone(): void {
    if (!this.places) return;
    this.places.clap(1, 6.5);
    this.places.chorus('roar', 0.18, 0.2, { delay: 0.25 });
    this.places.chorus('roar', 0.14, 0.5, { delay: 2.6 });
    this.places.whistles(3, 0.8, 4);
    this.places.stir(1);
  }

  // Surroundings

  /** Where the camera, or the player on foot, is and looks. Cheap enough to call every frame. */
  setListener(position: Place, forward: Place): void {
    if (!this.mixer) return;
    if ('x' in position && 'x' in forward) this.mixer.listen(position.x, position.y, position.z, forward.x, forward.y, forward.z);
    else {
      const p = 'x' in position ? [position.x, position.y, position.z] : position, f = 'x' in forward ? [forward.x, forward.y, forward.z] : forward;
      this.mixer.listen(p[0], p[1], p[2], f[0], f[1], f[2]);
    }
  }

  /** Changes what is given and leaves the rest. It fades over a second or two, so there is no need to ease it. */
  setAmbience(change: Partial<Ambience>): void {
    let news = false;
    if (change.timeOfDay && change.timeOfDay !== this.air.timeOfDay) { this.air.timeOfDay = change.timeOfDay; news = true; }
    for (const key of ['nearLake', 'village', 'crowd', 'rain'] as const) {
      const v = clamp01(change[key] ?? this.air[key]), by = Math.abs(v - this.air[key]);
      // most callers do this every frame with a value that has hardly moved
      if (!(by > 0.004 || (by > 0 && (v === 0 || v === 1)))) continue;
      this.air[key] = v;
      news = true;
    }
    if (news) this.places?.set(this.air, this.mood);
  }

  /**
   * Lays out wind, water, birds and talk for the next `seconds`. A timer does this while the game runs; an offline render
   * has to ask for its whole length once, after `ready`.
   */
  extendAmbience(seconds: number): void {
    if (this.mixer) this.places?.extend(this.mixer.now + seconds);
  }

  // Menus

  /** Plays a part of the film's music from this moment on; see audio-score.ts. */
  music(part: Part): void { if (this.mixer && (this.options.context || this.running)) (this.score ??= new Score(this.mixer)).play(part); }
  /** Works out the notes beforehand. */
  rehearse(part: Part): void { if (this.mixer) (this.score ??= new Score(this.mixer)).learn(part); }
  silence(seconds = 0.8): void { this.score?.stop(seconds); }

  ui(kind: UiKind): void {
    const name: SoundName = kind === 'move' ? 'uiMove' : kind === 'select' ? 'uiSelect' : kind === 'back' ? 'uiBack' : 'uiConfirm';
    this.shoot(name, { bus: 'ui', gain: kind === 'move' ? 0.16 : kind === 'confirm' ? 0.2 : 0.25, echo: kind === 'confirm' ? 0.12 : 0, rank: 4 });
  }

  // Volume, quality, end

  /** 0..1, as a slider would have it. */
  setVolume(bus: Bus, v: number): void {
    if (!Number.isFinite(v)) return;
    this.levels[bus] = clamp01(v);
    this.applyLevels(0.03);
  }
  volume(bus: Bus): number { return this.levels[bus]; }

  mute(on: boolean): void {
    this.silent = on;
    this.applyLevels(0.03);
  }

  setQuality(quality: QualityName): void {
    if (quality === this.quality) return;
    this.quality = quality;
    if (!this.mixer) return;
    this.places?.dispose();
    this.furnish(this.mixer);
  }

  dispose(): void {
    this.over = true;
    clearInterval(this.timer);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    const ctx = this.mixer?.ctx;
    this.places?.dispose();
    this.mixer?.dispose();
    this.places = null;
    this.mixer = null;
    if (ctx && !this.options.context) (ctx as AudioContext).close().catch(() => {});
    this.loaded();
  }

  private build(): void {
    let ctx = this.options.context;
    if (!ctx) {
      if (typeof AudioContext === 'undefined') return this.loaded();
      try { ctx = new AudioContext({ latencyHint: 'interactive' }); } catch { return; }
    }
    this.mixer = new Mixer(ctx, this.options.assets ?? folder(), this.rng);
    void this.mixer.bank.ready.then(this.loaded);
    this.applyLevels(0);
    this.furnish(this.mixer);
    // an offline context has no clock on the wall to follow and nobody to hide from
    if ('startRendering' in ctx) return;
    this.timer = setInterval(() => { if (this.running) this.extendAmbience(AHEAD); }, TICK * 1000);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  private furnish(mixer: Mixer): void {
    const { voices, banks, hrtf } = BUDGET[this.quality];
    mixer.maxVoices = voices;
    mixer.hrtf = hrtf;
    // the browser fetches its measured ears when they are first asked for, and until then such a sound would be silent
    if (hrtf) mixer.ctx.createPanner().panningModel = 'HRTF';
    this.places = new Places(mixer, banks, this.air, this.mood);
  }

  private shoot(name: SoundName, shot: Shot): void { this.mixer?.play(name, shot); }
  private vary(by: number): number { return 1 + (this.rng() * 2 - 1) * by; }

  private applyLevels(glide: number): void {
    for (const bus of BUSES) this.mixer?.setLevel(bus, bus === 'master' && this.silent ? 0 : loudness(this.levels[bus]), glide);
  }

  private get hidden(): boolean { return typeof document !== 'undefined' && document.hidden; }

  /** A game nobody can see should not be heard either. */
  private readonly onVisibility = (): void => {
    if (this.hidden) this.mixer?.sleep();
    else this.mixer?.wake();
  };
}
