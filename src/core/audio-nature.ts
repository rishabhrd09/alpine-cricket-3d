// The valley: birds by day, crickets and an owl at dusk, the echo off the hills, and stand-ins for the recorded breeze,
// lake, falls, rain and bell for web views that cannot decode the recordings.
import { fade, filter, mix, puff, scale, scatter, silence, strike, toLoop, toPeak, toRms } from './audio-dsp.ts';
import type { Signal } from './audio-dsp.ts';
import { gauss, lerp, pick, smooth, TAU } from './math.ts';
import type { Rng } from './math.ts';

/** One pure note, gliding a little, struck like a bell or blown like a flute. */
function note(out: Signal, rate: number, at: number, seconds: number, from: number, to: number, gain: number, bell: number, overtones: readonly number[]): void {
  const n = Math.min(out.length - Math.round(at * rate), Math.round(seconds * rate)), start = Math.round(at * rate);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const k = i / n, t = i / rate;
    phase += (TAU * lerp(from, to, k * k * (3 - 2 * k))) / rate;
    const env = Math.min(1, t / 0.009) * lerp(Math.sin(Math.PI * Math.min(1, k * 1.02)) ** 0.7, Math.exp(-3.4 * k), bell) * smooth(1, 0.86, k);
    let v = Math.sin(phase);
    for (let h = 0; h < overtones.length; h++) v += overtones[h] * Math.sin((h + 2) * phase) * (1 - 0.5 * k);
    out[start + i] += gain * env * v;
  }
}

/** Leaves and distance: the bird is a hundred metres off and not facing this way. */
const away = (x: Signal, rate: number, rng: Rng): Signal => fade(toPeak(scatter(x, rate, rng, 6, 0.09)), rate, 0.002, 0.15);

/** Korimako, the bellbird: three to six unhurried notes, clear as struck glass. */
export function bellbird(rate: number, rng: Rng): Signal {
  const out = silence(2.9, rate), notes = [2050, 2310, 2590, 3080, 3460, 3880], count = 3 + Math.floor(rng() * 4), k = 0.95 + rng() * 0.1;
  let step = Math.floor(rng() * notes.length), t = 0.02;
  for (let i = 0; i < count; i++) {
    const f = notes[step] * k, long = 0.16 + rng() * 0.17;
    note(out, rate, t, long, f * (1 + rng() * 0.012), f * (0.985 + rng() * 0.01), 0.7 + rng() * 0.3, 0.75, [0.1, 0.035]);
    t += long * 0.85 + 0.09 + rng() * 0.13;
    step = Math.max(0, Math.min(notes.length - 1, step + pick(rng, [-3, -2, -1, -1, 1, 2, 2])));
  }
  return away(out, rate, rng);
}

/** The tui: bell notes too, but it cannot keep from clicking, wheezing and gurgling in between. */
export function tui(rate: number, rng: Rng): Signal {
  const out = silence(2.6, rate), k = 0.94 + rng() * 0.12;
  let t = 0.02;
  for (let i = 0; i < 5 + Math.floor(rng() * 3); i++) {
    const r = rng();
    if (r < 0.5) {
      const f = pick(rng, [1480, 1760, 1980, 2350, 2640]) * k, long = 0.13 + rng() * 0.2;
      note(out, rate, t, long, f * (0.97 + rng() * 0.03), f, 0.85, 0.35, [0.22, 0.1, 0.04]);
      t += long + 0.04;
    } else if (r < 0.72) {
      for (let c = 0; c < 2 + Math.floor(rng() * 3); c++, t += 0.045 + rng() * 0.03) puff(out, rate, Math.round(t * rate), rng, 0.4, 1900, 5200, 0.0006, 0.003);
      t += 0.03;
    } else if (r < 0.9) {
      for (let c = 0; c < 5; c++, t += 0.034) note(out, rate, t, 0.032, (1500 + c * 90) * k, (2700 - c * 120) * k, 0.55, 0.1, [0.25, 0.1]);
      t += 0.05;
    } else {
      puff(out, rate, Math.round(t * rate), rng, 0.2, 2300, 4600, 0.03, 0.03);
      t += 0.14;
    }
    if (t > 2.1) break;
  }
  return away(out, rate, rng);
}

/** The magpie of every cricket ground in the country, warbling to itself: short flute notes slurred into each other. */
export function magpie(rate: number, rng: Rng): Signal {
  const out = silence(2.4, rate), k = 0.95 + rng() * 0.1;
  let f = 950 * k, t = 0.02;
  while (t < 1.9) {
    const to = pick(rng, [720, 860, 980, 1130, 1290, 1480]) * k, long = 0.09 + rng() * 0.13;
    note(out, rate, t, long * 1.25, f, to, 0.6 + rng() * 0.4, 0, [0.34, 0.16, 0.07]);
    // it has two voices and uses them together
    if (rng() < 0.4) note(out, rate, t + 0.01, long, f * 1.51, to * 1.34, 0.3, 0, [0.2]);
    f = to * (0.98 + rng() * 0.05);
    t += long + (rng() < 0.2 ? 0.07 : 0);
  }
  return away(out, rate, rng);
}

/** Ruru, the little owl that says its name after sunset. */
export function ruru(rate: number, rng: Rng): Signal {
  const out = silence(1.5, rate), f = 880 * (0.95 + rng() * 0.1);
  note(out, rate, 0.03, 0.23, f * 0.95, f * 1.05, 0.8, 0.05, [0.12, 0.03]);
  note(out, rate, 0.46, 0.4, f * 1.02, f * 0.86, 1, 0.25, [0.12, 0.03]);
  return away(out, rate, rng);
}

/** Field crickets, each chirping at its own pitch and pace. Loops. */
export function crickets(rate: number, rng: Rng, seconds: number): Signal {
  const seam = 0.6, total = seconds + seam, out = silence(total, rate);
  for (let c = 0; c < 7; c++) {
    const f = 3650 + rng() * 1100, near = 0.16 + rng() ** 2 * 0.8, pulses = 3 + Math.floor(rng() * 3), every = 0.42 + rng() * 0.5, buzz = 0.024 + rng() * 0.008;
    for (let t = rng() * every; t < total - 0.25; t += every * (1 + gauss(rng) * 0.05)) {
      if (rng() < 0.12) t += 0.6 + rng() * 1.4;
      for (let p = 0; p < pulses && t + (p + 1) * buzz < total; p++) note(out, rate, t + p * buzz, buzz * 0.72, f * 1.01, f * 0.985, near * (0.6 + 0.4 * Math.min(1, p / 2)), 0, [0.03]);
    }
  }
  return toRms(toLoop(scatter(out, rate, rng, 5, 0.04), rate, seam), 0.1);
}

/** Noise that loses three decibels an octave, the colour of wind and water. */
function pink(seconds: number, rate: number, rng: Rng): Signal {
  const x = silence(seconds, rate);
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < x.length; i++) {
    const w = rng() * 2 - 1;
    a = 0.99765 * a + w * 0.099046;
    b = 0.963 * b + w * 0.2965164;
    c = 0.57 * c + w * 1.0526913;
    x[i] = (a + b + c + w * 0.1848) * 0.2;
  }
  return x;
}

/** Swells that repeat after `seconds`, between `least` and 1. */
function swell(rng: Rng, seconds: number, least: number): (t: number) => number {
  const parts = [1, 2, 3, 5].map((n) => [n, rng() * TAU, 1 / Math.sqrt(n)] as const), sum = parts.reduce((s, p) => s + p[2], 0);
  return (t) => lerp(least, 1, 0.5 + (0.5 * parts.reduce((s, [n, at, g]) => s + g * Math.sin((TAU * n * t) / seconds + at), 0)) / sum);
}

export type BedKind = 'breeze' | 'shore' | 'falls' | 'rain';

/** Six seconds of wind, lake, falling water or rain that loops. */
export function bed(rate: number, rng: Rng, kind: BedKind): Signal {
  const seconds = 6, seam = 0.8, x = pink(seconds + seam, rate, rng), slow = swell(rng, seconds, kind === 'breeze' ? 0.35 : 0.8);
  if (kind === 'breeze') {
    filter(x, rate, 'low', 900);
    const leaves = filter(filter(pink(seconds + seam, rate, rng), rate, 'high', 1800), rate, 'low', 6000);
    for (let i = 0; i < x.length; i++) { const s = slow(i / rate); x[i] = x[i] * s + leaves[i] * 0.35 * s * s; }
  } else if (kind === 'shore') {
    const wash = filter(filter(pink(seconds + seam, rate, rng), rate, 'high', 500), rate, 'low', 3800);
    filter(x, rate, 'low', 420);
    for (let i = 0; i < x.length; i++) {
      // small waves: up the stones quickly, back down slowly, three in six seconds
      const p = ((i / rate) * 0.5) % 1;
      x[i] = x[i] * 0.35 + wash[i] * (0.12 + smooth(0, 0.18, p) * smooth(1, 0.18, p) ** 1.6);
    }
  } else if (kind === 'falls') {
    filter(x, rate, 'high', 140);
    filter(x, rate, 'low', 4800);
    for (let i = 0; i < x.length; i++) x[i] *= slow(i / rate);
  } else {
    filter(x, rate, 'high', 900);
    toRms(x, 0.05);
    for (let d = 0; d < 420; d++) puff(x, rate, Math.floor(rng() * (x.length - 0.02 * rate)), rng, 0.04 + rng() ** 3 * 0.3, 1400 + rng() * 2600, 9000, 0.0002, 0.0016);
  }
  return toRms(toLoop(x, rate, seam), 0.15);
}

/** The village bell, a good way off. */
export function villageBell(rate: number, rng: Rng): Signal {
  const out = silence(4.2, rate), f = 392;
  // the partials founders tune a bell to: hum, prime, tierce, quint, nominal and three above
  strike(out, rate, 0, 1, [[f * 0.5, 900, 0.5], [f, 700, 0.6], [f * 1.003, 650, 0.3], [f * 1.19, 640, 0.55], [f * 1.5, 480, 0.25], [f * 2, 620, 0.7], [f * 2.52, 420, 0.25], [f * 3, 380, 0.3], [f * 4.02, 300, 0.2]], 0.0009);
  puff(out, rate, 0, rng, 0.12, 900, 3200, 0.0005, 0.004);
  filter(out, rate, 'low', 2600);
  return toPeak(fade(out, rate, 0.004, 1.2));
}

/**
 * Makes `x`, a patch of noise `width` hertz wide, return this many decibels of a sound that lies within its band. Dividing
 * by its energy alone would not do: the narrower the band, the more of that energy meets the sound.
 */
function returning(x: Signal, rate: number, width: number, dB: number): Signal {
  let sum = 0;
  for (const v of x) sum += v * v;
  return scale(x, Math.sqrt((10 ** (dB / 10) * (2 * width)) / rate / Math.max(1e-12, sum)));
}

/**
 * What the valley gives back, as an impulse response for one ear: a few early paths off the fence and the bank, a slap
 * off the pavilion front a fifth of a second later and one off the first hillside after nearly half a second, then a
 * faint, dark tail. There is no roof, so far less comes back than in any room.
 */
export function valleyEcho(rate: number, rng: Rng): Signal {
  const seconds = 1.5, out = silence(seconds, rate), early = silence(0.12, rate);
  for (let i = 0; i < 11; i++) early[Math.round(rate * (0.011 + 0.1 * rng() ** 1.4))] += (rng() < 0.5 ? -1 : 1) * (1 - i / 15);
  mix(out, returning(filter(early, rate, 'low', 3800), rate, 3800, -15), 0);
  for (const [at, width, bright, dB] of [[0.203, 0.007, 2300, -14], [0.447, 0.016, 1350, -19]] as const) {
    const slap = silence(width * 9, rate), centre = at + rng() * 0.005;
    for (let i = 0; i < slap.length; i++) {
      const t = i / rate / width;
      // a steep front, since the nearest wall answers first
      slap[i] = gauss(rng) * (t < 1 ? t * t : Math.exp(-(t - 1) * 0.75));
    }
    mix(out, returning(filter(slap, rate, 'low', bright), rate, bright, dB), Math.round(centre * rate));
  }
  // high notes are lost to the air first
  for (const [low, high, sixty, dB] of [[150, 800, 2.1, -18], [800, 2200, 1.3, -20], [2200, 5000, 0.7, -25]] as const) {
    const tail = silence(seconds, rate);
    for (let i = Math.round(0.03 * rate); i < tail.length; i++) tail[i] = gauss(rng) * 10 ** ((-3 * i) / rate / sixty);
    mix(out, returning(filter(filter(tail, rate, 'high', low), rate, 'low', high), rate, high - low, dB), 0);
  }
  return fade(out, rate, 0, 0.5);
}
