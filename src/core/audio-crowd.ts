// People: a few hundred of them on a grass bank, clapping, talking and now and then on their feet. Voices are made the way
// a throat makes them, a buzz of falling harmonics shaped by the resonances of the mouth, and are only ever heard in
// crowds. Claps are puffs of air through cupped hands.
import { fade, filter, mix, puff, saturate, scatter, silence, toLoop, toPeak, toRms, Track } from './audio-dsp.ts';
import type { Signal } from './audio-dsp.ts';
import { gauss, lerp, pick, TAU } from './math.ts';
import type { Rng } from './math.ts';

/** Mouth resonances in hertz, for a grown man; smaller people have proportionally higher ones. */
type Vowel = readonly [f1: number, f2: number, f3: number];
const V = {
  a: [740, 1120, 2450], ae: [690, 1660, 2430], e: [540, 1820, 2480], i: [290, 2220, 2950], o: [500, 880, 2400], u: [330, 900, 2240], uh: [620, 1190, 2400], er: [490, 1350, 1700],
} as const satisfies Record<string, Vowel>;
const TALK: readonly Vowel[] = [V.a, V.ae, V.e, V.e, V.i, V.i, V.o, V.u, V.uh, V.uh, V.er];

/** One instant of an utterance. The voice glides from each to the next. */
interface Moment { t: number; pitch: number; vowel: Vowel; loud: number; /** 0 sung, 1 whispered */ breath: number }

/**
 * Speaks `moments` into `out`. `size` scales the mouth (1 a man, about 1.17 a woman, 1.35 a child); `press` is effort.
 * Every utterance is brought to the same power before `gain`: where a harmonic happens to meet a resonance a voice can
 * be ten times stronger, and one such person would drown the rest.
 */
function utter(out: Signal, rate: number, at: number, moments: readonly Moment[], size: number, press: number, gain: number, rng: Rng): void {
  const track = (f: (m: Moment) => number): Track => new Track(moments.map((m) => [m.t, f(m)] as const));
  const pitch = track((m) => m.pitch), loud = track((m) => m.loud), breath = track((m) => m.breath);
  const f1 = track((m) => m.vowel[0]), f2 = track((m) => m.vowel[1]), f3 = track((m) => m.vowel[2]);
  const said = silence(moments[moments.length - 1].t, rate);
  const a = [0, 0, 0, 0], b = [0, 0, 0, 0], c = [0, 0, 0, 0], y1 = [0, 0, 0, 0], y2 = [0, 0, 0, 0];
  const width = [90, 110, 170, 260];
  const wobble = 4.6 + rng() * 1.6, start = rng() * TAU, tilt = 1 - Math.exp((-TAU * lerp(380, 1500, press)) / rate);
  let phase = rng(), step = 0, drift = 0, g = 0, air = 0, soft = 0;
  for (let i = 0; i < said.length; i++) {
    if ((i & 63) === 0) {
      const t = i / rate;
      drift = drift * 0.96 + gauss(rng) * 0.0035;
      step = (pitch.at(t) * (1 + drift + 0.012 * Math.sin(start + TAU * wobble * t))) / rate;
      g = loud.at(t);
      air = breath.at(t);
      const f = [f1.at(t) * size, f2.at(t) * size, f3.at(t) * size, 3500 * size];
      for (let k = 0; k < 4; k++) {
        const r = Math.exp((-Math.PI * width[k] * (1 + air * 0.8)) / rate);
        c[k] = -r * r;
        b[k] = f[k] < rate * 0.46 ? 2 * r * Math.cos((TAU * f[k]) / rate) : 0;
        a[k] = f[k] < rate * 0.46 ? 1 - b[k] - c[k] : 1 - c[k];
      }
    }
    phase += step;
    if (phase >= 1) phase -= 1;
    // sawtooth with its corner rounded off (polyBLEP), so that shrill voices do not alias into whistles
    let buzz = 2 * phase - 1;
    if (phase < step) { const u = phase / step; buzz -= u + u - u * u - 1; } else if (phase > 1 - step) { const u = (phase - 1) / step; buzz -= u * u + u + u + 1; }
    soft += tilt * (buzz - soft);
    let v = (soft * (1 - air) + (rng() - 0.5) * (0.06 + air * 0.9)) * g;
    for (let k = 0; k < 4; k++) {
      const y = a[k] * v + b[k] * y1[k] + c[k] * y2[k];
      y2[k] = y1[k];
      y1[k] = y;
      v = y;
    }
    said[i] = v;
  }
  mix(out, toRms(said, 0.1), at, gain);
}

/** Somebody in the crowd: a mouth size and the pitch they speak at. */
function person(rng: Rng): { size: number; pitch: number } {
  const r = rng();
  if (r < 0.48) return { size: 0.97 + rng() * 0.08, pitch: 98 + rng() * 48 };
  if (r < 0.86) return { size: 1.12 + rng() * 0.1, pitch: 178 + rng() * 62 };
  return { size: 1.28 + rng() * 0.14, pitch: 255 + rng() * 80 };
}

/** Lakeside chatter: people talking in turns, none of it intelligible, and a laugh here and there. Loops. */
export function chatter(rate: number, rng: Rng, people: number, seconds: number): Signal {
  const seam = 1.2, total = seconds + seam, out = silence(total, rate);
  for (let p = 0; p < people; p++) {
    const { size, pitch } = person(rng), near = 0.35 + rng() ** 2 * 0.9;
    for (let t = rng() * 2.4 - 1.2; t < total - 0.4; t += 0.5 + rng() * 2.6) {
      const said: Moment[] = [], laugh = rng() < 0.07;
      let at = 0;
      if (laugh) {
        // "ha ha ha": five to the second, falling
        const count = 4 + Math.floor(rng() * 5), top = pitch * (1.5 + rng() * 0.5);
        for (let i = 0; i < count; i++, at += 0.19) {
          const f = top * (1 - (0.35 * i) / count);
          said.push({ t: at, pitch: f * 1.05, vowel: V.uh, loud: 0, breath: 0.9 }, { t: at + 0.05, pitch: f * 1.08, vowel: V.a, loud: 1.1 - (0.5 * i) / count, breath: 0.3 }, { t: at + 0.13, pitch: f, vowel: V.uh, loud: 0.15, breath: 0.7 });
        }
      } else {
        const count = 4 + Math.floor(rng() * 12), lively = 0.75 + rng() * 0.6;
        for (let i = 0; i < count; i++) {
          const long = (0.12 + rng() * 0.13) * (i === count - 1 ? 1.6 : 1), stress = rng() < 0.35 ? 1 : 0.45 + rng() * 0.3;
          const f = pitch * (1.16 - (0.3 * i) / count + (stress === 1 ? 0.16 * lively : 0) + gauss(rng) * 0.04), vowel = pick(rng, TALK);
          said.push({ t: at, pitch: f, vowel, loud: rng() < 0.3 ? 0 : 0.12, breath: rng() < 0.3 ? 0.85 : 0.25 }, { t: at + long * 0.4, pitch: f * 1.03, vowel, loud: stress, breath: 0.12 });
          at += long;
        }
      }
      said.push({ t: at + 0.08, pitch: said[said.length - 1].pitch * 0.92, vowel: V.uh, loud: 0, breath: 0.4 });
      const from = Math.max(0, Math.round(t * rate));
      utter(out, rate, from, said, size, laugh ? 0.55 : 0.3, near, rng);
      t += at;
    }
  }
  const far = scatter(out, rate, rng, 5, 0.045);
  filter(far, rate, 'high', 210);
  filter(far, rate, 'low', 3300);
  return toRms(toLoop(far, rate, seam), 0.12);
}

/** How a call goes: where the pitch and the mouth are at the start, the middle and the end. */
const CALLS: readonly { vowels: readonly Vowel[]; pitch: readonly number[]; long: readonly [number, number]; breath: number }[] = [
  { vowels: [V.i, V.ae, V.ae, V.uh], pitch: [1, 1.42, 1.34, 0.86], long: [0.8, 1.7], breath: 0.18 }, // yeah
  { vowels: [V.u, V.u, V.u, V.u], pitch: [1.05, 1.95, 1.85, 1.15], long: [0.7, 1.5], breath: 0.14 }, // woo
  { vowels: [V.uh, V.a, V.a, V.a], pitch: [0.95, 1.36, 1.36, 0.9], long: [1, 2.1], breath: 0.26 }, // aah
  { vowels: [V.ae, V.e, V.i, V.i], pitch: [1.1, 1.5, 1.4, 1.05], long: [0.6, 1.1], breath: 0.16 }, // hey
];

/** A boundary: the bank rises as one, a ragged roar with whoops in it that swells for half a second and then breaks up. */
export function roar(rate: number, rng: Rng, people: number): Signal {
  const out = silence(3.6, rate);
  for (let p = 0; p < people; p++) {
    const { size, pitch } = person(rng);
    // most react at once; the rest join in, and some go again
    let t = 0.03 + Math.min(1.5, -Math.log(1 - rng() * 0.98) * 0.3), again = 0;
    do {
      const call = pick(rng, CALLS), long = lerp(call.long[0], call.long[1], rng()), f = pitch * (1.35 + rng() * 0.5), loud = (0.4 + rng() * 0.6) * 0.72 ** again * lerp(1, 0.35, t / 2.3);
      // nobody on this bank shrieks
      utter(out, rate, Math.round(t * rate), call.vowels.map((vowel, i): Moment => ({ t: long * [0, 0.22, 0.62, 1][i], pitch: Math.min(620, f * call.pitch[i]), vowel, loud: loud * [0, 1, 0.85, 0][i], breath: call.breath })), size, 0.75, 1, rng);
      t += long + 0.15 + rng() * 0.6;
      again++;
    } while (t < 2.3 && rng() < 0.62);
  }
  const far = scatter(out, rate, rng, 6, 0.055);
  filter(far, rate, 'high', 190);
  filter(far, rate, 'low', 4200);
  filter(far, rate, 'bell', 2600, 0.8, -3);
  return fade(toPeak(saturate(toPeak(far), 0.9)), rate, 0.02, 0.9);
}

/** "Oooh": the ball went past the edge. A quick breath in, then everybody lets it out on one falling note. */
export function ooh(rate: number, rng: Rng, people: number): Signal {
  const out = silence(2.1, rate);
  for (let p = 0; p < people; p++) {
    const { size, pitch } = person(rng), f = pitch * (1.28 + rng() * 0.3), t = 0.02 + Math.abs(gauss(rng)) * 0.09, long = 0.75 + rng() * 0.75, loud = 0.4 + rng() * 0.6;
    const opens = rng() < 0.7 ? V.u : V.o;
    utter(out, rate, Math.round(t * rate), [
      { t: 0, pitch: f * 0.95, vowel: V.uh, loud: 0, breath: 1 }, { t: 0.09, pitch: f, vowel: opens, loud: loud * 0.5, breath: 0.8 },
      { t: 0.24, pitch: f * 1.14, vowel: opens, loud, breath: 0.22 }, { t: 0.24 + long * 0.45, pitch: f * 0.98, vowel: V.o, loud: loud * 0.7, breath: 0.26 },
      { t: 0.24 + long, pitch: f * 0.68, vowel: V.u, loud: 0, breath: 0.45 },
    ], size, 0.4, 1, rng);
  }
  const far = scatter(out, rate, rng, 5, 0.05);
  filter(far, rate, 'high', 170);
  filter(far, rate, 'low', 3000);
  return fade(toPeak(far), rate, 0.01, 0.4);
}

/** "Howzat!": the bowler, the keeper and the close fielders all at once, the last vowel climbing. */
export function howzat(rate: number, rng: Rng): Signal {
  const out = silence(1.5, rate), hiss = silence(1.5, rate);
  for (let p = 0; p < 7; p++) {
    const size = 0.95 + rng() * 0.12, f = 142 + rng() * 62, t = 0.01 + (p === 0 ? 0 : rng() * 0.15), long = 0.34 + rng() * 0.34, top = 1.55 + rng() * 0.5, loud = p === 0 ? 1.2 : 0.45 + rng() * 0.5;
    utter(out, rate, Math.round(t * rate), [
      { t: 0, pitch: f, vowel: V.a, loud: 0, breath: 1 }, { t: 0.05, pitch: f * 1.05, vowel: V.a, loud: 0.35 * loud, breath: 0.9 },
      { t: 0.1, pitch: f * 1.2, vowel: V.a, loud: 0.95 * loud, breath: 0.1 }, { t: 0.2, pitch: f * 1.18, vowel: V.o, loud: 0.7 * loud, breath: 0.1 },
      { t: 0.245, pitch: f * 1.2, vowel: V.i, loud: 0.22 * loud, breath: 0.5 }, { t: 0.29, pitch: f * 1.3, vowel: V.ae, loud: 0.95 * loud, breath: 0.1 },
      { t: 0.29 + long * 0.55, pitch: f * top, vowel: V.ae, loud, breath: 0.12 }, { t: 0.29 + long, pitch: f * top * 0.93, vowel: V.ae, loud: 0.5 * loud, breath: 0.2 },
      { t: 0.33 + long, pitch: f * top * 0.85, vowel: V.e, loud: 0, breath: 0.6 },
    ], size, 0.85, 1, rng);
    // the "z", and for about half of them a "t" that can be heard
    puff(hiss, rate, Math.round((t + 0.2) * rate), rng, 0.05 * loud, 3800, 7600, 0.035, 0.02);
    if (rng() < 0.5) puff(hiss, rate, Math.round((t + 0.36 + long) * rate), rng, 0.05 * loud, 2600, 6800, 0.001, 0.008);
  }
  toPeak(out);
  mix(out, hiss, 0);
  filter(out, rate, 'high', 180);
  filter(out, rate, 'highshelf', 2400, 0.7, -3);
  return fade(toPeak(saturate(toPeak(scatter(out, rate, rng, 3, 0.02)), 0.8)), rate, 0, 0.35);
}

/** A pair of hands: palm on palm booms, fingers on palm crack, and everybody has a way of their own. */
function hands(rate: number, rng: Rng): Signal {
  const out = silence(0.05, rate), cupped = rng(), f = lerp(1500, 620, cupped) * (0.85 + rng() * 0.3);
  puff(out, rate, 0, rng, 1, f * 0.55, f * 2.1, 0.0006, lerp(0.0028, 0.0055, cupped));
  puff(out, rate, 0, rng, lerp(0.45, 0.12, cupped), 1900, 5200, 0.0003, 0.0016);
  return fade(out, rate, 0, 0.01);
}

/**
 * `people` clapping, each at a steady pace of their own. Unlike a hiss it keeps its grain, which is what makes a small
 * crowd sound small. Loops.
 */
export function clapping(rate: number, rng: Rng, people: number, seconds: number): Signal {
  const seam = 0.5, total = seconds + seam, out = silence(total, rate);
  for (let p = 0; p < people; p++) {
    const takes = [hands(rate, rng), hands(rate, rng)], every = 1 / (2.7 + rng() * 1.9), far = 0.3 + rng() ** 2 * 0.9;
    for (let t = rng() * every; t < total - 0.06; t += every * (1 + gauss(rng) * 0.045)) mix(out, pick(rng, takes), Math.round(t * rate), far * (0.7 + rng() * 0.5));
  }
  const wide = scatter(out, rate, rng, 4, 0.024);
  filter(wide, rate, 'high', 260);
  filter(wide, rate, 'low', 5200);
  return toRms(toLoop(wide, rate, seam), 0.12);
}

/** Two fingers in the mouth: up, over and down. */
export function whistle(rate: number, rng: Rng): Signal {
  const low = 1450 + rng() * 350, top = low * (1.45 + rng() * 0.3), twice = rng() < 0.5, end = twice ? 0.95 : 0.7;
  const pitch = new Track(twice ? [[0, low], [0.16, top], [0.3, low * 1.1], [0.42, low], [0.62, top * 0.98], [end, low * 0.9]] : [[0, low], [0.2, top], [0.42, top * 0.94], [end, low * 0.85]]);
  const loud = new Track(twice ? [[0, 0], [0.06, 1], [0.27, 0.8], [0.33, 0], [0.41, 0], [0.47, 1], [0.8, 0.7], [end, 0]] : [[0, 0], [0.06, 1], [0.45, 0.9], [end, 0]]);
  const out = silence(end, rate);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    phase += (TAU * pitch.at(t) * (1 + 0.006 * Math.sin(TAU * 7 * t))) / rate;
    out[i] = loud.at(t) * (Math.sin(phase) + 0.05 * Math.sin(2 * phase) + (rng() - 0.5) * 0.12);
  }
  filter(out, rate, 'band', low * 1.25, 1.1);
  return fade(toPeak(scatter(out, rate, rng, 4, 0.05)), rate, 0.01, 0.08);
}
