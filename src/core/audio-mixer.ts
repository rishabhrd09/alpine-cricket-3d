// The Web Audio side: buses, the echo of the valley, the limiter at the end, and the voices that play through them. It works
// on any BaseAudioContext, so a whole scene can be rendered offline and measured.
//
//   voice > filter > gain > panner > bus ------------------+
//                      |                                   +> limiter > soft clip > master volume > output
//                      +> share of echo > bus > valley ----+
import { SoundBank } from './audio-bank.ts';
import type { SoundName } from './audio-recipes.ts';
import { clamp01 } from './math.ts';
import type { Rng } from './math.ts';

/** A point in the scene: a three.js vector, any object with x, y and z, or three numbers. */
export type Place = { readonly x: number; readonly y: number; readonly z: number } | readonly [x: number, y: number, z: number];
export type BusName = 'sfx' | 'crowd' | 'ambience' | 'ui';

export interface Shot {
  /** Peak level at close range, 1 being full scale. */
  gain: number;
  bus?: BusName;
  /** Where it happens. Without a place it is heard close by and straight ahead. */
  at?: Place;
  /** Metres within which it keeps its full level: sixty for what the match is about, a few for a shoe. */
  near?: number;
  /** Plays through this node instead of a place of its own. */
  into?: AudioNode;
  rate?: number;
  /** Hertz above which it is dulled. */
  cut?: number;
  /** How much of it the valley returns. */
  echo?: number;
  /** Seconds from now. */
  delay?: number;
  /** Uses head-related filtering when the quality allows it: for things that move about the listener. */
  roam?: boolean;
  /** Repeats the sound under this envelope, in seconds, starting anywhere in it. */
  sustain?: { rise: number; hold: number; fall: number };
  /** Who has to stop when there are too many: the lowest first. */
  rank?: number;
}

/** `release` is how quickly it can be taken away without anybody noticing, as a time constant in seconds. */
interface Voice { source: AudioBufferSourceNode; gain: GainNode; nodes: AudioNode[]; name: SoundName; rank: number; release: number }

const LIMIT = { threshold: -6, knee: 6, ratio: 12, attack: 0.002, release: 0.14 } as const;
/** A compressor lifts everything by a fixed amount that follows from its settings. Measured for those above, to undo it. */
const MAKEUP = 1.278;
/** It also starts out closed and takes this many seconds to open, which would swallow the very click that turned the sound on. */
const OPEN = 0.1;
/** The soft clipper's curve reaches this far past full scale. */
const CLIP = 2;

/** Straight up to 0.7, then bending towards 0.97, which it never passes. */
function softClip(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(2049);
  for (let i = 0; i < curve.length; i++) {
    const v = ((i / (curve.length - 1)) * 2 - 1) * CLIP, a = Math.abs(v);
    curve[i] = a < 0.7 ? v : Math.sign(v) * (0.7 + 0.27 * Math.tanh((a - 0.7) / 0.27));
  }
  return curve;
}

/** The amplitude for a slider at `v`. The ear judges level by ratios, so an even slider would do all its work at one end. */
export const loudness = (v: number): number => clamp01(v) ** 2;

export class Mixer {
  readonly ctx: BaseAudioContext;
  readonly bank: SoundBank;
  readonly rng: Rng;
  /** Where the listener is, kept here because not every browser lets it be read back. */
  x = 0; y = 1.7; z = 0;
  hrtf = false;
  maxVoices = 48;
  private readonly buses: Record<BusName, { dry: GainNode; wet: GainNode }>;
  private readonly background: GainNode;
  private readonly master: GainNode;
  private readonly echo: ConvolverNode;
  private readonly nodes: AudioNode[] = [];
  private readonly voices: Voice[] = [];
  private readonly offline: boolean;
  /** When the browser was last asked to let it play. */
  private asked = 0;
  private fx = 0; private fy = 0; private fz = 0;

  constructor(ctx: BaseAudioContext, folder: string, rng: Rng) {
    this.ctx = ctx;
    this.rng = rng;
    this.offline = 'startRendering' in ctx;
    this.master = this.gain(1);
    this.master.connect(ctx.destination);
    const clip = ctx.createWaveShaper(), trim = this.gain(1 / CLIP / MAKEUP), limiter = ctx.createDynamicsCompressor();
    clip.curve = softClip();
    clip.connect(this.master);
    trim.connect(clip);
    for (const key of ['threshold', 'knee', 'ratio', 'attack', 'release'] as const) limiter[key].value = LIMIT[key];
    limiter.connect(trim);
    this.background = this.gain(1);
    this.background.connect(limiter);
    this.echo = ctx.createConvolver();
    this.echo.normalize = false;
    this.echo.connect(limiter);
    this.nodes.push(this.master, clip, trim, limiter, this.background, this.echo);
    const bus = (into: AudioNode): { dry: GainNode; wet: GainNode } => {
      const dry = this.gain(1), wet = this.gain(1);
      dry.connect(into);
      wet.connect(this.echo);
      this.nodes.push(dry, wet);
      return { dry, wet };
    };
    this.buses = { sfx: bus(limiter), crowd: bus(this.background), ambience: bus(this.background), ui: bus(limiter) };
    // the echo is rendered like any other sound and joins in when it is ready
    this.bank = new SoundBank(ctx, folder, (name, buffer) => { if (name === 'echo') this.echo.buffer = buffer; });
  }

  /** Asks the browser to let it play, which it only grants from within a click or a key press. */
  wake(): void {
    if (this.offline || this.ctx.state === 'running') return;
    this.asked = performance.now();
    (this.ctx as AudioContext).resume().catch(() => {});
  }
  sleep(): void { if (!this.offline) (this.ctx as AudioContext).suspend().catch(() => {}); }

  /**
   * Not playing, and not just about to. Its clock stands still then, so whatever happened in the meantime would pile up and
   * go off all at once on waking. Starting takes a moment, and the click that asked for it should still be heard.
   */
  private get asleep(): boolean { return !this.offline && this.ctx.state !== 'running' && performance.now() - this.asked > 500; }

  get now(): number { return this.ctx.currentTime; }
  /** Voices sounding or about to. */
  get playing(): number { return this.voices.length; }

  gain(value: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.value = value;
    return g;
  }

  /** `level` is an amplitude. The short glide keeps a dragged slider from crackling. */
  setLevel(bus: BusName | 'master', level: number, glide: number): void {
    for (const g of bus === 'master' ? [this.master] : [this.buses[bus].dry, this.buses[bus].wet]) {
      if (glide > 0) g.gain.setTargetAtTime(level, this.now, glide);
      else g.gain.value = level;
    }
  }

  output(bus: BusName): AudioNode { return this.buses[bus].dry; }
  echoOf(bus: BusName): AudioNode { return this.buses[bus].wet; }

  /** Draws the crowd and the valley back for a moment, so that a good shot cuts through without being any louder. */
  duck(depth: number): void {
    const g = this.background.gain, t = this.now;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(1 - depth, t, 0.006);
    g.setTargetAtTime(1, t + 0.16, 0.22);
  }

  /** Called every frame, so it allocates nothing and leaves the browser alone unless something moved. */
  listen(px: number, py: number, pz: number, fx: number, fy: number, fz: number): void {
    const moved = Math.abs(px - this.x) + Math.abs(py - this.y) + Math.abs(pz - this.z) > 0.005;
    const turned = Math.abs(fx - this.fx) + Math.abs(fy - this.fy) + Math.abs(fz - this.fz) > 0.0005;
    if (!(moved || turned) || !Number.isFinite(px + py + pz + fx + fy + fz)) return;
    this.x = px; this.y = py; this.z = pz;
    this.fx = fx; this.fy = fy; this.fz = fz;
    const l = this.ctx.listener;
    if (l.positionX) {
      l.positionX.value = px; l.positionY.value = py; l.positionZ.value = pz;
      l.forwardX.value = fx; l.forwardY.value = fy; l.forwardZ.value = fz;
    } else {
      // Firefox has only these
      l.setPosition(px, py, pz);
      l.setOrientation(fx, fy, fz, 0, 1, 0);
    }
  }

  play(name: SoundName, shot: Shot): void {
    if (!(shot.gain > 0.0001) || this.asleep) return;
    const buffer = this.bank.next(name, this.rng), { rank = 1, bus = 'sfx' } = shot, brief = bus === 'sfx' || bus === 'ui';
    if (!buffer || !this.makeRoom(name, rank, brief ? 6 : 8)) return;
    const { ctx } = this, { at, into, sustain, echo = 0.3, near = 60 } = shot, { dry, wet } = this.buses[bus];
    let x = NaN, y = 0, z = 0, reach = 1, cut = shot.cut ?? 20000;
    if (at) { if ('x' in at) { x = at.x; y = at.y; z = at.z; } else { x = at[0]; y = at[1]; z = at[2]; } }
    const placed = Number.isFinite(x + y + z);
    if (placed) {
      const d = Math.hypot(x - this.x, y - this.y, z - this.z);
      // Gentler than nature: a camera far back has microphones at the pitch. The air still takes the top off.
      reach = near / (near + 0.5 * Math.max(0, d - near));
      cut = Math.min(cut, 20000 * Math.exp(-d / 130));
    }
    // a panner takes three decibels off whatever is straight ahead
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = this.gain(shot.gain * reach * (placed ? Math.SQRT2 : 1)), nodes: AudioNode[] = [source, filter, gain];
    source.buffer = buffer;
    source.playbackRate.value = shot.rate ?? 1;
    // for these filters Q is in decibels, and this is the value without a bump at the corner
    filter.type = 'lowpass';
    filter.Q.value = -3;
    filter.frequency.value = Math.min(cut, ctx.sampleRate * 0.48);
    source.connect(filter);
    const t = Math.max(OPEN, this.now + (shot.delay ?? 0));
    if (sustain) {
      const { rise, hold, fall } = sustain, swell = this.gain(1), end = t + rise + hold, g = swell.gain;
      g.setValueAtTime(0, t);
      g.linearRampToValueAtTime(0.75, t + rise);
      g.linearRampToValueAtTime(1, t + rise + hold * 0.45);
      g.setTargetAtTime(0, end, fall);
      filter.connect(swell);
      swell.connect(gain);
      nodes.push(swell);
      source.loop = true;
      source.start(t, this.rng() * buffer.duration);
      source.stop(end + fall * 7);
    } else {
      filter.connect(gain);
      source.start(t);
    }
    if (into) gain.connect(into);
    else if (placed) {
      const panner = ctx.createPanner();
      panner.panningModel = this.hrtf && shot.roam ? 'HRTF' : 'equalpower';
      // distance is dealt with above, once, instead of all the time
      panner.distanceModel = 'linear';
      panner.rolloffFactor = 0;
      panner.positionX.value = x; panner.positionY.value = y; panner.positionZ.value = z;
      gain.connect(panner);
      panner.connect(dry);
      nodes.push(panner);
    } else gain.connect(dry);
    if (echo > 0) {
      // the hills are as far from the camera as they are from the bat, so what they return fades less than the sound itself
      const send = this.gain(echo / Math.sqrt(reach));
      gain.connect(send);
      send.connect(wet);
      nodes.push(send);
    }
    const voice: Voice = { source, gain, nodes, name, rank, release: brief ? 0.002 : 0.1 };
    source.onended = () => this.retire(voice);
    this.voices.push(voice);
  }

  dispose(): void {
    for (const v of [...this.voices]) { v.source.onended = null; v.source.stop(); this.retire(v); }
    for (const n of this.nodes) n.disconnect();
    this.bank.dispose();
  }

  private retire(voice: Voice): void {
    for (const n of voice.nodes) n.disconnect();
    const i = this.voices.indexOf(voice);
    if (i >= 0) this.voices.splice(i, 1);
  }

  /**
   * Says whether a newcomer may play, and stops another voice for it if need be: the oldest of the same sound once there
   * are `same` of those, so that running feet cannot crowd out the bat, or else the least important of all.
   */
  private makeRoom(name: SoundName, rank: number, same: number): boolean {
    let count = 0, oldest: Voice | null = null, least: Voice | null = null;
    for (const v of this.voices) {
      if (v.name === name) { count++; oldest ??= v; }
      if (!least || v.rank < least.rank) least = v;
    }
    const full = this.voices.length >= this.maxVoices, out = count >= same ? oldest : full ? least : null;
    if (!out) return true;
    if (out.rank > rank) return false;
    const t = this.now;
    out.gain.gain.setTargetAtTime(0, t, out.release);
    out.source.stop(t + out.release * 6);
    this.voices.splice(this.voices.indexOf(out), 1);
    return true;
  }
}

const IN = new Float32Array(33), OUT = new Float32Array(33);
for (let i = 0; i < 33; i++) { IN[i] = Math.sin((i / 32) * (Math.PI / 2)); OUT[i] = Math.cos((i / 32) * (Math.PI / 2)); }

/**
 * Plays a few seconds of recording for as long as it is wanted without ever looping it: pieces taken from anywhere in it
 * overlap and cross-fade, so the ear never finds the place where it starts again.
 */
export class Texture {
  private readonly mixer: Mixer;
  private readonly name: SoundName;
  private readonly into: AudioNode;
  private readonly rate: number;
  private from = 0;

  constructor(mixer: Mixer, name: SoundName, into: AudioNode, rate: number) {
    this.mixer = mixer;
    this.name = name;
    this.into = into;
    this.rate = rate;
  }

  /** Lays pieces down until `until` on the context's clock. */
  extend(until: number): void {
    const { ctx, bank, rng } = this.mixer;
    this.from = Math.max(this.from, ctx.currentTime);
    while (this.from < until) {
      const buffer = bank.next(this.name, rng);
      if (!buffer) return;
      const rate = this.rate * (0.96 + rng() * 0.08), whole = buffer.duration / rate, long = whole * (0.55 + rng() * 0.25), seam = Math.min(1.1, long * 0.35);
      const source = ctx.createBufferSource(), gain = ctx.createGain(), t = this.from;
      source.buffer = buffer;
      source.playbackRate.value = rate;
      gain.gain.setValueCurveAtTime(IN, t, seam);
      gain.gain.setValueCurveAtTime(OUT, t + long - seam, seam);
      source.connect(gain);
      gain.connect(this.into);
      source.start(t, rng() * (whole - long) * rate, long * rate);
      source.onended = () => { source.disconnect(); gain.disconnect(); };
      this.from = t + long - seam;
    }
  }
}
