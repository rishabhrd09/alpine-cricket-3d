// The sounds of the game itself, built from how the things are made: a blade of willow, bars of ash, leather, clay, turf.
// Each function returns one take at full scale; the engine decides how loud it is played. Mode tables hold frequency,
// sharpness and strength, and a different random generator gives another take of the same event.
import { puff, fade, filter, mix, saturate, silence, strike, thump, toPeak, Track, whoosh } from './audio-dsp.ts';
import type { Mode, Signal } from './audio-dsp.ts';
import { lerp, TAU } from './math.ts';
import type { Rng } from './math.ts';

/** Where on the blade the ball landed. `good` is the ordinary shot: near the middle, not out of it. */
export type BatKind = 'middle' | 'good' | 'toe' | 'splice';

interface Blade { modes: readonly Mode[]; crack: number; snap: number; body: number; open: readonly [number, number]; drive: number }

// The two lowest modes bend the whole bat and are felt in the hands; the ones from 900 to 1700 Hz are the blade cupping
// round the ball, which is the "ping" of a good one. The middle sits where the bending modes stand still, so it sings and
// barely shudders. The toe does the reverse, and high up only the thin top of the blade answers.
const BLADES: Record<BatKind, Blade> = {
  middle: {
    modes: [[168, 12, 0.16], [396, 24, 0.5], [642, 30, 0.62], [912, 38, 0.66], [1242, 46, 1], [1615, 38, 0.55], [2090, 32, 0.42], [2660, 26, 0.26], [3420, 22, 0.16], [4480, 18, 0.09]],
    crack: 1.3, snap: 0.65, body: 0.3, open: [70, 12000], drive: 1.5,
  },
  good: {
    modes: [[160, 12, 0.24], [388, 19, 0.58], [628, 22, 0.62], [890, 24, 0.55], [1210, 26, 0.6], [1580, 22, 0.34], [2060, 20, 0.24], [2620, 17, 0.14], [3380, 15, 0.07]],
    crack: 0.95, snap: 0.55, body: 0.34, open: [70, 8500], drive: 1.3,
  },
  toe: {
    modes: [[122, 9, 0.4], [246, 12, 0.6], [398, 14, 0.75], [566, 13, 0.6], [770, 11, 0.4], [1180, 10, 0.18]],
    crack: 0.2, snap: 0.5, body: 0.45, open: [55, 2900], drive: 1.1,
  },
  splice: {
    modes: [[338, 12, 0.16], [705, 18, 0.5], [968, 22, 0.7], [1420, 18, 0.5], [2280, 15, 0.22], [3050, 13, 0.1]],
    crack: 0.4, snap: 0.3, body: 0, open: [320, 6000], drive: 0.8,
  },
};

/** Ball on bat. */
export function bat(rate: number, rng: Rng, kind: BatKind): Signal {
  const blade = BLADES[kind], out = silence(0.42, rate);
  // The grain never makes two blades, or two spots on one blade, ring quite alike. Each mode is really a close pair.
  const modes: Mode[] = [];
  for (const [f, q, g] of blade.modes) {
    const at = f * (1 + (rng() - 0.5) * 0.045), strength = g * (0.8 + rng() * 0.4);
    modes.push([at, q, strength], [at * (1.012 + rng() * 0.02), q * 0.8, strength * 0.45]);
  }
  strike(out, rate, 0, 1, modes, 0.00034);
  thump(out, rate, 0, blade.body, 132, 92, 0.015);
  // leather meeting wood: the hard edge first, then the seam and the cover flattening against the face
  puff(out, rate, 0, rng, blade.crack, 1500, 9500, 0.00012, 0.001);
  puff(out, rate, 0, rng, blade.snap, 650, 2600, 0.0003, 0.0032);
  // the same hit off the ground a couple of milliseconds later, as every microphone near a pitch hears it
  const bounce = filter(out.slice(), rate, 'low', 2600);
  mix(out, bounce, Math.round(rate * (0.0021 + rng() * 0.0006)), 0.26);
  filter(out, rate, 'high', blade.open[0]);
  filter(out, rate, 'low', blade.open[1]);
  return fade(toPeak(saturate(toPeak(out), blade.drive)), rate, 0, 0.06);
}

/** The thinnest touch: leather brushing the edge of the blade, dry and over at once. */
export function edge(rate: number, rng: Rng): Signal {
  const out = silence(0.09, rate);
  puff(out, rate, 0, rng, 1, 2900, 9000, 0.0001, 0.0011);
  puff(out, rate, Math.round(rate * (0.0012 + rng() * 0.0012)), rng, 0.5, 3400, 8200, 0.0002, 0.0016);
  const k = 0.94 + rng() * 0.12;
  strike(out, rate, 0, 0.42, [[1980 * k, 13, 0.34], [3120 * k, 17, 0.6], [4430 * k, 18, 0.5], [6050 * k, 18, 0.3]], 0.00012);
  filter(out, rate, 'high', 1300);
  return fade(toPeak(out), rate, 0, 0.02);
}

/** Ball on pad: cloth and foam over cane, so plenty of slap and no ring. */
export function pad(rate: number, rng: Rng): Signal {
  const out = silence(0.3, rate), k = 0.93 + rng() * 0.14;
  thump(out, rate, 0, 0.6, 205 * k, 118 * k, 0.018);
  puff(out, rate, 0, rng, 0.9, 320, 1250, 0.0008, 0.011);
  puff(out, rate, 0, rng, 0.2, 1500, 3600, 0.0006, 0.004);
  puff(out, rate, Math.round(rate * 0.006), rng, 0.12, 500, 2200, 0.006, 0.026);
  strike(out, rate, 0, 1, [[176 * k, 3.4, 0.3], [470 * k, 4.6, 0.42], [815 * k, 5, 0.24]], 0.0011);
  filter(out, rate, 'low', 3400);
  return fade(toPeak(saturate(toPeak(out), 1.1)), rate, 0, 0.05);
}

/** Ball on the rolled clay of the pitch: short and firm. */
export function bouncePitch(rate: number, rng: Rng): Signal {
  const out = silence(0.16, rate), k = 0.92 + rng() * 0.16;
  thump(out, rate, 0, 0.6, 310 * k, 165 * k, 0.0085);
  puff(out, rate, 0, rng, 0.55, 700, 3000, 0.0002, 0.002);
  puff(out, rate, 0, rng, 0.6, 260, 1000, 0.0004, 0.007);
  filter(out, rate, 'low', 5000);
  return fade(toPeak(out), rate, 0, 0.03);
}

/** Ball on the outfield: turf takes the edge off it and the blades brush the leather. */
export function bounceGrass(rate: number, rng: Rng): Signal {
  const out = silence(0.24, rate), k = 0.9 + rng() * 0.2;
  thump(out, rate, 0, 0.75, 172 * k, 96 * k, 0.014);
  puff(out, rate, 0, rng, 0.5, 190, 760, 0.001, 0.011);
  puff(out, rate, 0, rng, 0.12, 2000, 5600, 0.004, 0.02);
  return fade(toPeak(out), rate, 0, 0.05);
}

// A stump is a bar of ash 71 cm long and 3.5 cm thick. Free of the ground it rings at the frequencies of any such bar,
// 1 : 2.76 : 5.4 : 8.9. A bail is the same shape at a sixth of the length, hence far higher.
const ASH: readonly Mode[] = [[270, 22, 0.42], [745, 44, 0.9], [1460, 52, 0.85], [2420, 46, 0.5], [3560, 36, 0.24]];
const BAIL: readonly Mode[] = [[1720, 16, 0.3], [2950, 26, 0.55], [5250, 34, 0.8], [7600, 26, 0.3]];

function knock(out: Signal, rate: number, at: number, rng: Rng, gain: number, bar: readonly Mode[], soft: number): void {
  const k = 0.95 + rng() * 0.1;
  // which modes answer depends on where along the bar it was hit
  strike(out, rate, at, gain, bar.map(([f, q, g]): Mode => [f * k * (0.99 + rng() * 0.02), q, g * (0.35 + rng() * 0.85)]), soft);
}

/** One stump knocked against another, or against the ground. */
export function clackStump(rate: number, rng: Rng): Signal {
  const out = silence(0.34, rate);
  knock(out, rate, 0, rng, 1, ASH, 0.0004);
  puff(out, rate, 0, rng, 0.3, 900, 5200, 0.0002, 0.0014);
  return fade(toPeak(out), rate, 0, 0.06);
}

/** A bail landing or skipping off the stumps. */
export function clackBail(rate: number, rng: Rng): Signal {
  const out = silence(0.12, rate);
  knock(out, rate, 0, rng, 1, BAIL, 0.00015);
  if (rng() < 0.6) knock(out, rate, Math.round(rate * (0.014 + rng() * 0.02)), rng, 0.4, BAIL, 0.00015);
  return fade(toPeak(out), rate, 0, 0.02);
}

/** Bowled: the ball into the stumps, the bails jumping, stumps against each other, and all of it coming to rest. */
export function stumps(rate: number, rng: Rng): Signal {
  const out = silence(1.35, rate);
  const s = (t: number): number => Math.round(t * rate);
  puff(out, rate, 0, rng, 0.9, 1100, 8000, 0.00015, 0.0013);
  puff(out, rate, 0, rng, 0.5, 400, 1900, 0.0003, 0.004);
  thump(out, rate, 0, 0.4, 210, 130, 0.012);
  knock(out, rate, 0, rng, 1.15, ASH, 0.0004);
  knock(out, rate, s(0.004 + rng() * 0.006), rng, 0.65, ASH, 0.0004);
  for (let t = 0.008 + rng() * 0.006, g = 0.5; t < 0.14; t += 0.009 + rng() * 0.024, g *= 0.84) knock(out, rate, s(t), rng, g, BAIL, 0.00015);
  for (let t = 0.036 + rng() * 0.02, g = 0.7; t < 0.36; t += 0.03 + t * 0.25 + rng() * 0.05, g *= 0.68) knock(out, rate, s(t), rng, g, ASH, 0.0005);
  // bails and an uprooted stump come down on the turf, bounce once and lie still
  let land = 0.4 + rng() * 0.12;
  for (let g = 0.3; g > 0.05; g *= 0.45, land += 0.13 + rng() * 0.07) {
    thump(out, rate, s(land), g * 0.8, 170, 95, 0.012);
    knock(out, rate, s(land), rng, g, ASH, 0.0012);
  }
  for (let i = 0, t = 0.5 + rng() * 0.12; i < 4; i++, t += 0.05 + rng() * 0.12) knock(out, rate, s(t), rng, 0.13 * 0.75 ** i, BAIL, 0.0003);
  filter(out, rate, 'low', 9500);
  return fade(toPeak(saturate(toPeak(out), 0.9)), rate, 0, 0.2);
}

/** Ball into the keeper's gloves: the pop of a cupped palm. */
export function gloves(rate: number, rng: Rng): Signal {
  const out = silence(0.26, rate), k = 0.93 + rng() * 0.14;
  puff(out, rate, 0, rng, 0.95, 260, 1500, 0.0004, 0.0055);
  puff(out, rate, 0, rng, 0.24, 2000, 5800, 0.0002, 0.0018);
  strike(out, rate, 0, 1, [[358 * k, 7, 0.7], [640 * k, 7, 0.45], [1110 * k, 7, 0.28]], 0.0007);
  thump(out, rate, 0, 0.32, 175, 108, 0.012);
  puff(out, rate, Math.round(rate * 0.012), rng, 0.07, 900, 3200, 0.008, 0.024);
  return fade(toPeak(saturate(toPeak(out), 1.2)), rate, 0, 0.05);
}

/** Pickets of the boundary fence: thin boards, each rattling its neighbours. */
export function fence(rate: number, rng: Rng): Signal {
  const out = silence(0.5, rate);
  thump(out, rate, 0, 0.5, 150, 90, 0.016);
  puff(out, rate, 0, rng, 0.45, 500, 3000, 0.0004, 0.003);
  for (let i = 0, t = 0, g = 1; i < 5; i++, t += 0.013 + rng() * 0.03, g *= 0.6) {
    knock(out, rate, Math.round(t * rate), rng, g, [[212, 9, 0.7], [468, 12, 0.85], [905, 13, 0.5], [1560, 13, 0.3], [2480, 12, 0.14]], 0.0006);
  }
  return fade(toPeak(out), rate, 0, 0.1);
}

/** An arm coming over, and the shirt with it. */
export function throwing(rate: number, rng: Rng): Signal {
  const out = silence(0.42, rate), k = 0.9 + rng() * 0.2;
  whoosh(out, rate, 0, rng, 1, 0.36, new Track([[0, 340 * k], [0.17, 1150 * k], [0.36, 420 * k]]), new Track([[0, 0], [0.16, 1], [0.24, 0.45], [0.36, 0]]), 1.3);
  puff(out, rate, Math.round(rate * 0.17), rng, 0.4, 260, 1500, 0.012, 0.02);
  filter(out, rate, 'low', 2400);
  return fade(toPeak(saturate(toPeak(out), 1.6)), rate, 0.01, 0.05);
}

/** A ball going past the ear: hiss, a falling pitch, and the seam beating the air some thirty times a second. */
export function whiz(rate: number, rng: Rng): Signal {
  const out = silence(0.55, rate), spin = 27 + rng() * 12;
  whoosh(out, rate, 0, rng, 1, 0.55, new Track([[0, 1250], [0.2, 1120], [0.32, 720], [0.55, 640]]), new Track([[0, 0], [0.2, 0.55], [0.26, 1], [0.34, 0.5], [0.55, 0]]), 2.6);
  for (let i = 0; i < out.length; i++) out[i] *= 0.72 + 0.28 * Math.sin((TAU * spin * i) / rate);
  whoosh(out, rate, 0, rng, 0.3, 0.55, new Track([[0, 5200], [0.26, 4400], [0.55, 3000]]), new Track([[0, 0], [0.25, 1], [0.36, 0.25], [0.55, 0]]), 1.1);
  filter(out, rate, 'low', 6500);
  return fade(toPeak(saturate(toPeak(out), 1.8)), rate, 0.02, 0.08);
}

/** A boot with spikes set down on hard clay. */
export function spikes(rate: number, rng: Rng): Signal {
  const out = silence(0.14, rate);
  thump(out, rate, 0, 0.5, 130, 82, 0.011);
  puff(out, rate, 0, rng, 0.22, 300, 1500, 0.002, 0.01);
  for (let i = 0, t = 0; i < 6; i++, t += 0.0015 + rng() * 0.006) puff(out, rate, Math.round(t * rate), rng, 0.35 + rng() * 0.5, 1900, 6800, 0.0001, 0.0009);
  return fade(toPeak(out), rate, 0, 0.03);
}

export type FootKind = 'grass' | 'gravel' | 'stone' | 'wood';

/** Footsteps for web views that cannot decode the recorded ones. */
export function footstep(rate: number, rng: Rng, kind: FootKind): Signal {
  const out = silence(0.26, rate), heel = Math.round(rate * (0.05 + rng() * 0.02));
  if (kind === 'grass') {
    thump(out, rate, 0, 0.45, 105, 62, 0.018);
    puff(out, rate, 0, rng, 0.6, 350, 3600, 0.018, 0.03);
    puff(out, rate, heel, rng, 0.3, 700, 4800, 0.014, 0.024);
  } else if (kind === 'gravel') {
    thump(out, rate, 0, 0.4, 120, 70, 0.016);
    for (let i = 0; i < 26; i++) puff(out, rate, Math.round(rate * 0.15 * rng() ** 1.4), rng, 0.15 + rng() * 0.6, 900, 3500 + rng() * 4000, 0.0003, 0.002 + rng() * 0.003);
  } else if (kind === 'stone') {
    thump(out, rate, 0, 0.6, 190, 110, 0.009);
    puff(out, rate, 0, rng, 0.6, 420, 2600, 0.0008, 0.007);
    puff(out, rate, heel, rng, 0.25, 700, 3400, 0.004, 0.012);
  } else {
    strike(out, rate, 0, 1, [[118, 7, 0.8], [236, 9, 0.6], [410, 9, 0.35], [760, 8, 0.14]], 0.0016);
    puff(out, rate, 0, rng, 0.25, 300, 1900, 0.001, 0.008);
    strike(out, rate, heel, 0.35, [[132, 7, 0.8], [262, 8, 0.5]], 0.002);
  }
  return fade(toPeak(out), rate, 0, 0.05);
}

/** The ground's no-ball siren: an old motor siren winding up and down, heard through a tannoy. */
export function siren(rate: number, rng: Rng): Signal {
  const out = silence(1.9, rate), pitch = new Track([[0, 240], [0.55, 610], [1.15, 640], [1.9, 330]]), loud = new Track([[0, 0], [0.4, 1], [1.2, 1], [1.88, 0]]);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate, f = pitch.at(t) * (1 + 0.004 * Math.sin(TAU * 6.3 * t));
    phase += (TAU * f) / rate;
    // the ports of the rotor chop the air: strong odd partials, softened by the horn
    out[i] = loud.at(t) * (Math.sin(phase) + 0.36 * Math.sin(3 * phase) + 0.2 * Math.sin(2 * phase + 0.6) + 0.13 * Math.sin(5 * phase) + (rng() - 0.5) * 0.05);
  }
  filter(out, rate, 'band', 1050, 0.6);
  return fade(toPeak(saturate(toPeak(out), 1.2)), rate, 0.02, 0.1);
}

export type UiKind = 'move' | 'select' | 'back' | 'confirm';

/** Menu sounds, tapped out on wood so that they belong to the same game. */
export function tap(rate: number, rng: Rng, kind: UiKind): Signal {
  const out = silence(kind === 'confirm' ? 0.55 : 0.2, rate);
  // the partials of a small tuned bar, struck with felt
  const bar = (at: number, f: number, gain: number, q: number): void => {
    strike(out, rate, Math.round(at * rate), gain, [[f, q, 1], [f * 3.93, q * 0.7, 0.26], [f * 9.2, q * 0.4, 0.05]], 0.0007);
    puff(out, rate, Math.round(at * rate), rng, gain * 0.1, 900, 3800, 0.0004, 0.002);
  };
  if (kind === 'move') bar(0, 740, 1, 14);
  else if (kind === 'select') { bar(0, 587, 1, 20); bar(0.045, 880, 0.7, 24); }
  else if (kind === 'back') { bar(0, 587, 0.9, 18); bar(0.055, 440, 0.8, 18); }
  else { bar(0, 587, 0.9, 34); bar(0.075, 740, 0.8, 40); bar(0.15, 880, 0.9, 52); }
  return fade(toPeak(out), rate, 0, 0.05);
}

/**
 * The trace an edge detector would draw for a contact: `columns` values from 0 to 1, with the contact at the first third.
 * It is measured from the very sound that is played, so what the review screen shows is what was heard.
 */
export function contactTrace(kind: 'edge' | 'bat' | 'pad' | 'nothing', columns: number, rng: Rng): number[] {
  const rate = 24000, seconds = 0.12, per = (seconds * rate) / columns, out: number[] = [];
  const sound = kind === 'edge' ? edge(rate, rng) : kind === 'bat' ? bat(rate, rng, 'good') : kind === 'pad' ? pad(rate, rng) : silence(0.01, rate);
  for (let c = 0; c < columns; c++) {
    const from = Math.round(c * per - (seconds * rate) / 3);
    let top = 0;
    for (let i = Math.max(0, from); i < Math.min(sound.length, from + per); i++) top = Math.max(top, Math.abs(sound[i]));
    out.push(lerp(0.02 + rng() * 0.05, 1, top * (kind === 'pad' ? 0.55 : 1)));
  }
  return out;
}
