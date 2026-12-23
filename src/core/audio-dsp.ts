// Building blocks for the synthesised sounds: filters, resonators, noise and voices over plain sample arrays. Nothing here
// touches Web Audio, so every sound can be rendered in a worker and measured in Node.
import { TAU, clamp, lerp } from './math.ts';
import type { Rng } from './math.ts';

export type Signal = Float32Array<ArrayBuffer>;

export const silence = (seconds: number, rate: number): Signal => new Float32Array(Math.ceil(seconds * rate));

export function peakOf(x: Signal): number {
  let p = 0;
  for (const v of x) p = Math.max(p, Math.abs(v));
  return p;
}

export function rmsOf(x: Signal): number {
  let s = 0;
  for (const v of x) s += v * v;
  return Math.sqrt(s / Math.max(1, x.length));
}

export function scale(x: Signal, k: number): Signal {
  for (let i = 0; i < x.length; i++) x[i] *= k;
  return x;
}

/** Brings the loudest sample to `peak`. */
export const toPeak = (x: Signal, peak = 1): Signal => scale(x, peak / Math.max(1e-9, peakOf(x)));
/** Brings the average power to `rms`: the right measure for beds, whose peaks are a matter of luck. */
export const toRms = (x: Signal, rms: number): Signal => scale(x, rms / Math.max(1e-9, rmsOf(x)));

/** Mixes `x` into `out` from sample `at` on. */
export function mix(out: Signal, x: Signal, at: number, gain = 1): void {
  const from = Math.max(0, -at), to = Math.min(x.length, out.length - at);
  for (let i = from; i < to; i++) out[at + i] += x[i] * gain;
}

export function fade(x: Signal, rate: number, into: number, away: number): Signal {
  const a = Math.min(x.length, Math.round(into * rate)), b = Math.min(x.length, Math.round(away * rate));
  for (let i = 0; i < a; i++) x[i] *= Math.sin((i / a) * (Math.PI / 2)) ** 2;
  for (let i = 0; i < b; i++) x[x.length - 1 - i] *= Math.sin((i / b) * (Math.PI / 2)) ** 2;
  return x;
}

/** Rounds off peaks the way a hard-driven microphone does; `drive` 0 leaves the signal alone. */
export function saturate(x: Signal, drive: number): Signal {
  if (drive <= 0) return x;
  const k = 1 / Math.tanh(drive);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * drive) * k;
  return x;
}

export type Shape = 'low' | 'high' | 'band' | 'bell' | 'lowshelf' | 'highshelf';

/** Second-order filter in place (the usual audio-cookbook forms); `dB` matters to the bell and the shelves. */
export function filter(x: Signal, rate: number, shape: Shape, freq: number, q = Math.SQRT1_2, dB = 0): Signal {
  const w = (TAU * clamp(freq, 1, rate * 0.49)) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q);
  const A = 10 ** (dB / 40), s = 2 * Math.sqrt(A) * al;
  let b0 = al, b1 = 0, b2 = -al, a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
  if (shape === 'low') { b1 = 1 - c; b0 = b2 = b1 / 2; }
  else if (shape === 'high') { b1 = -(1 + c); b0 = b2 = (1 + c) / 2; }
  else if (shape === 'bell') { b0 = 1 + al * A; b1 = a1; b2 = 1 - al * A; a0 = 1 + al / A; a2 = 1 - al / A; }
  else if (shape === 'lowshelf') {
    b0 = A * (A + 1 - (A - 1) * c + s); b1 = 2 * A * (A - 1 - (A + 1) * c); b2 = A * (A + 1 - (A - 1) * c - s);
    a0 = A + 1 + (A - 1) * c + s; a1 = -2 * (A - 1 + (A + 1) * c); a2 = A + 1 + (A - 1) * c - s;
  } else if (shape === 'highshelf') {
    b0 = A * (A + 1 + (A - 1) * c + s); b1 = -2 * A * (A - 1 + (A + 1) * c); b2 = A * (A + 1 + (A - 1) * c - s);
    a0 = A + 1 - (A - 1) * c + s; a1 = 2 * (A - 1 - (A + 1) * c); a2 = A + 1 - (A - 1) * c - s;
  }
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i], y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = y;
    x[i] = y;
  }
  return x;
}

/** One way a solid can ring: frequency, sharpness (how long it lasts, in cycles) and strength. */
export type Mode = readonly [freq: number, q: number, gain: number];

/**
 * Strikes a solid at sample `at`: every mode rings on its own after one shared, very short push. `soft` is the length of
 * the push in seconds, and what it does is what a softer hammer does: the modes much faster than it are not excited.
 */
export function strike(out: Signal, rate: number, at: number, gain: number, modes: readonly Mode[], soft = 0.0003): void {
  const push = Math.max(1, Math.round(soft * rate));
  for (const [f, q, g] of modes) {
    if (f > rate * 0.45) continue;
    const w = (TAU * f) / rate, r = Math.exp(-w / (2 * q)), a1 = 2 * r * Math.cos(w), a2 = -r * r;
    const b = (gain * g * Math.sin(w)) / push;
    // eleven time constants take a mode 96 dB down
    const end = Math.min(out.length, at + push + Math.ceil((22 * q) / w));
    let y1 = 0, y2 = 0;
    for (let i = Math.max(0, at), n = 0; i < end; i++, n++) {
      const force = n < push ? b * (1 - Math.cos((TAU * (n + 0.5)) / push)) : 0;
      const y = force + a1 * y1 + a2 * y2;
      out[i] += y;
      y2 = y1;
      y1 = y;
    }
  }
}

/** A puff of noise between `low` and `high` hertz that rises in `attack` seconds and dies with time constant `decay`. */
export function puff(out: Signal, rate: number, at: number, rng: Rng, gain: number, low: number, high: number, attack: number, decay: number): void {
  const x = silence(attack + decay * 8, rate), rise = Math.max(1, attack * rate), fall = decay * rate;
  for (let i = 0; i < x.length; i++) {
    const env = i < rise ? Math.sin((i / rise) * (Math.PI / 2)) ** 2 : Math.exp((rise - i) / fall);
    x[i] = (rng() * 2 - 1) * env;
  }
  filter(x, rate, 'high', low);
  if (high < rate * 0.45) filter(x, rate, 'low', high);
  mix(out, toPeak(x), at, gain);
}

/** The weight of a blow: a damped sine that sinks from `from` to `to` hertz as it dies. */
export function thump(out: Signal, rate: number, at: number, gain: number, from: number, to: number, decay: number): void {
  const n = Math.min(out.length - at, Math.ceil(decay * 8 * rate)), fall = decay * rate, rise = Math.max(1, 0.0006 * rate);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const env = Math.exp(-i / fall);
    phase += (TAU * (to + (from - to) * env)) / rate;
    out[at + i] += gain * env * Math.sin(phase) * Math.min(1, i / rise);
  }
}

/** Follows a list of points [time, value] with smooth joins. Time only ever moves forward, so it never searches. */
export class Track {
  private i = 0;
  private readonly points: readonly (readonly [number, number])[];
  constructor(points: readonly (readonly [number, number])[]) { this.points = points; }
  at(t: number): number {
    const p = this.points;
    while (this.i < p.length - 2 && t > p[this.i + 1][0]) this.i++;
    if (p.length === 1 || t <= p[this.i][0]) return p[this.i][1];
    const [t0, a] = p[this.i], [t1, b] = p[this.i + 1], k = clamp((t - t0) / Math.max(1e-6, t1 - t0), 0, 1);
    return lerp(a, b, k * k * (3 - 2 * k));
  }
}

/** Band of noise whose centre and strength move: moving air. */
export function whoosh(out: Signal, rate: number, at: number, rng: Rng, gain: number, seconds: number, centre: Track, loud: Track, q: number): void {
  const x = silence(seconds, rate);
  let low = 0, band = 0, g = 0, k = 1 / q, a = 0;
  for (let i = 0; i < x.length; i++) {
    if ((i & 31) === 0) {
      g = Math.tan((Math.PI * Math.min(centre.at(i / rate), rate * 0.45)) / rate);
      a = 1 / (1 + g * (g + k));
    }
    // trapezoidal state-variable filter: stays stable while its centre sweeps
    const v = rng() * 2 - 1 - low;
    const b = a * (band + g * v), l = low + g * b;
    band = 2 * b - band;
    low = 2 * l - low;
    x[i] = b * k * loud.at(i / rate);
  }
  mix(out, toPeak(x), at, gain);
}

/** Smears a signal over the many short paths between a spread-out source and one ear. Takes the hard edge off a crowd. */
export function scatter(x: Signal, rate: number, rng: Rng, paths: number, span: number): Signal {
  const out = new Float32Array(x.length);
  for (let p = 0; p < paths; p++) {
    const d = p === 0 ? 0 : Math.round(span * rate * ((p - rng() * 0.8) / paths));
    const g = Math.exp((-2.2 * p) / paths) * (p % 2 ? -1 : 1);
    for (let i = d; i < x.length; i++) out[i] += x[i - d] * g;
  }
  return out;
}

/** Turns the last `seam` seconds into a cross-fade back to the start, so that the result repeats without a join. */
export function toLoop(x: Signal, rate: number, seam: number): Signal {
  const f = Math.min(x.length >> 1, Math.round(seam * rate)), n = x.length - f, out = x.slice(0, n);
  for (let i = 0; i < f; i++) {
    const a = ((i + 0.5) / f) * (Math.PI / 2);
    out[i] = x[i] * Math.sin(a) + x[n + i] * Math.cos(a);
  }
  return out;
}

/** Mean frequency of the power spectrum in hertz: a fair stand-in for how bright a sound is. */
export function centroidOf(x: Signal, rate: number): number {
  let n = 256;
  while (n < x.length) n *= 2;
  const re = new Float64Array(n), im = new Float64Array(n);
  re.set(x);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; }
  }
  for (let len = 2; len <= n; len *= 2) {
    const w = -TAU / len, half = len / 2;
    for (let k = 0; k < half; k++) {
      const c = Math.cos(w * k), s = Math.sin(w * k);
      for (let i = k; i < n; i += len) {
        const j = i + half, r = re[j] * c - im[j] * s, m = re[j] * s + im[j] * c;
        re[j] = re[i] - r; im[j] = im[i] - m; re[i] += r; im[i] += m;
      }
    }
  }
  let sum = 0, weighted = 0;
  for (let i = 1; i < n / 2; i++) {
    const p = re[i] * re[i] + im[i] * im[i];
    sum += p;
    weighted += p * i;
  }
  return ((weighted / Math.max(1e-30, sum)) * rate) / n;
}
