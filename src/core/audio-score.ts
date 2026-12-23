// A little music for the film: a felt piano and a body of strings, both made from sums of partials when they are first
// asked for. A part is a list of notes with their moments, so whoever plays it can tie them to the pictures.
import { clamp01, mulberry32 } from './math.ts';
import type { Signal } from './audio-dsp.ts';
import type { Mixer } from './audio-mixer.ts';

/** Seconds from the start of the part, pitch as a MIDI number (69 is the A of 440 Hz), strength 0..1. */
export type Note = readonly [at: number, pitch: number, strength: number];
/** Strings: seconds from the start, pitches, strength, and the seconds of swell, hold and fall. */
export type Chord = readonly [at: number, pitches: readonly number[], strength: number, rise: number, hold: number, fall: number];
export interface Part { piano?: readonly Note[]; strings?: readonly Chord[] }

/** Enough for partials up to 10 kHz, and half the work of the full rate. */
export const SCORE_RATE = 24000;
export const hertz = (pitch: number): number => 440 * 2 ** ((pitch - 69) / 12);

/** Adds a sine that dies away with time constant `tau` seconds. */
function ring(out: Signal, freq: number, level: number, phase: number, tau: number): void {
  const w = (2 * Math.PI * freq) / SCORE_RATE, k = Math.exp(-1 / (tau * SCORE_RATE)), c = Math.cos(w) * k, s = Math.sin(w) * k;
  let x = Math.cos(phase) * level, y = Math.sin(phase) * level;
  for (let i = 0; i < out.length; i++) { out[i] += y; const t = c * x - s * y; y = s * x + c * y; x = t; }
}

/** One string choir of a piano with a strip of felt between hammer and strings: round, dark, close. Left and right. */
export function pianoNote(pitch: number, strength: number): [Signal, Signal] {
  const f = hertz(pitch), long = 4.2 * 2 ** (-(pitch - 45) / 20), seconds = Math.min(7, long * 2.2 + 0.5), n = Math.ceil(seconds * SCORE_RATE), both: [Signal, Signal] = [new Float32Array(n), new Float32Array(n)], rng = mulberry32(pitch * 977 + 5);
  // stiff strings sing a little sharp in their upper partials, the more the shorter they are
  const stiff = 0.00012 * 2 ** ((pitch - 45) / 9), dull = 0.62 - 0.26 * strength + Math.max(0, pitch - 60) * 0.012;
  for (let k = 1; k <= 18; k++) {
    const fk = k * f * Math.sqrt(1 + stiff * k * k);
    if (fk > 9000) break;
    const a = Math.exp(-dull * (k - 1)) * (0.25 + 0.75 * Math.abs(Math.sin((Math.PI * k) / 7.6))) / Math.sqrt(k), tau = long / (1 + 0.32 * (k - 1));
    // two strings a hair apart: the first fall is quick, what is left hangs and beats slowly
    both.forEach((out, side) => { const off = 1 + (side ? 1 : -1) * 0.00022 * (1 + rng()); ring(out, fk * off, a * 0.62, rng() * 6.3, tau * 0.34); ring(out, fk / off, a * 0.38, rng() * 6.3, tau); });
  }
  let soft = 0;
  for (let i = 0; i < 0.06 * SCORE_RATE && i < n; i++) { soft += (rng() * 2 - 1 - soft) * 0.06; const v = soft * 0.5 * Math.exp(-i / (0.012 * SCORE_RATE)); both[0][i] += v; both[1][i] += v; }
  const rise = (0.007 - 0.004 * strength) * SCORE_RATE, away = 0.3 * SCORE_RATE;
  for (const out of both) for (let i = 0; i < n; i++) out[i] *= 0.3 * Math.min(1, i / rise) ** 2 * Math.min(1, (n - i) / away);
  return both;
}

/** Eight seconds of many players on one note, as a loop without a seam: every partial is a small cloud of near neighbours. */
export function stringNote(pitch: number): [Signal, Signal] {
  const seconds = 8, n = seconds * SCORE_RATE, f = hertz(pitch), rng = mulberry32(pitch * 331 + 9), both: [Signal, Signal] = [new Float32Array(n), new Float32Array(n)];
  for (let k = 1; k <= 12; k++) {
    const a = (k === 1 ? 0.8 : 1) / k / (1 + (k * f / 1500) ** 2);
    if (k * f > 5000 || a < 0.004) break;
    for (const out of both) for (let j = 0; j < 5; j++) {
      // only whole numbers of turns in the loop, so that its end meets its beginning
      const cents = (rng() + rng() + rng() - 1.5) * 11, turns = Math.round(k * f * 2 ** (cents / 1200) * seconds);
      ring(out, turns / seconds, a * 0.45, rng() * 6.3, 1e9);
    }
  }
  for (const out of both) for (let i = 0; i < n; i++) out[i] *= 0.16;
  return both;
}

export class Score {
  private readonly mixer: Mixer;
  private readonly made = new Map<string, AudioBuffer>();
  private readonly out: GainNode; private readonly wet: GainNode;
  private readonly sounding = new Set<AudioScheduledSourceNode>();

  constructor(mixer: Mixer) {
    this.mixer = mixer; this.out = mixer.gain(1); this.wet = mixer.gain(0.55);
    this.out.connect(mixer.output('ambience')); this.out.connect(this.wet); this.wet.connect(mixer.echoOf('ambience'));
  }

  private buffer(kind: 'piano' | 'strings', pitch: number, strength: number): AudioBuffer {
    // two hammers, soft and firm, are enough
    const firm = strength > 0.5, key = `${kind}${pitch}${kind === 'piano' && firm ? '+' : ''}`, had = this.made.get(key);
    if (had) return had;
    const [l, r] = kind === 'piano' ? pianoNote(pitch, firm ? 0.75 : 0.3) : stringNote(pitch), b = this.mixer.ctx.createBuffer(2, l.length, SCORE_RATE);
    b.copyToChannel(l, 0); b.copyToChannel(r, 1); this.made.set(key, b);
    return b;
  }
  /** Makes the notes of a part ready, so that playing it later takes no time. */
  learn(p: Part): void { for (const [, n, v] of p.piano ?? []) this.buffer('piano', n, v); for (const [, chord] of p.strings ?? []) for (const n of chord) this.buffer('strings', n, 0); }

  play(p: Part): void {
    const { ctx } = this.mixer, t0 = ctx.currentTime + 0.03;
    this.out.gain.cancelScheduledValues(t0); this.out.gain.setValueAtTime(1, t0);
    const start = (b: AudioBuffer, at: number, level: number): { s: AudioBufferSourceNode; g: GainNode } => {
      const s = ctx.createBufferSource(), g = this.mixer.gain(level);
      s.buffer = b; s.connect(g); g.connect(this.out); this.sounding.add(s);
      s.onended = () => { this.sounding.delete(s); s.disconnect(); g.disconnect(); };
      s.start(at);
      return { s, g };
    };
    for (const [at, pitch, v] of p.piano ?? []) start(this.buffer('piano', pitch, v), t0 + at, 0.85 * clamp01(v) ** 1.3);
    for (const [at, chord, v, rise, hold, fall] of p.strings ?? []) for (const pitch of chord) {
      const { s, g } = start(this.buffer('strings', pitch, 0), t0 + at, 0), a = t0 + at, top = 0.5 * v;
      s.loop = true;
      g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(top, a + rise); g.gain.setValueAtTime(top, a + rise + hold); g.gain.linearRampToValueAtTime(0, a + rise + hold + fall);
      s.stop(a + rise + hold + fall + 0.05);
    }
  }
  /** Lets everything go within `seconds`. */
  stop(seconds = 0.8): void {
    const t = this.mixer.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t); this.out.gain.setTargetAtTime(0, t, seconds / 4);
    for (const s of this.sounding) s.stop(t + seconds * 1.5);
  }
}
