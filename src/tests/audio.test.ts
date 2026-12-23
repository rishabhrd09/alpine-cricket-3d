// The synthesised sounds as plain numbers, and the engine where there is nothing to play on. What comes out of the
// loudspeakers is measured in a browser: /dev/lab-audio.html?check=1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { centroidOf, peakOf, rmsOf } from '../core/audio-dsp.ts';
import type { Signal } from '../core/audio-dsp.ts';
import { RECIPES, render, SOUND_NAMES } from '../core/audio-recipes.ts';
import type { SoundName } from '../core/audio-recipes.ts';
import { AudioEngine, contactTrace } from '../core/audio.ts';
import type { Place } from '../core/audio.ts';
import { mulberry32 } from '../core/math.ts';
import { createContact } from '../physics/cricket-ball.ts';

const RATE = 48000;
const LOOPS: readonly SoundName[] = ['chatter', 'clapDense', 'clapSparse', 'crickets', 'breeze', 'shore_lap', 'waterfall', 'rain_bed'];
const sounds = new Map(SOUND_NAMES.map((name) => [name, render(name, 0, RATE)] as const));
const sound = (name: SoundName): Signal => sounds.get(name)![0];
const rateOf = (name: SoundName): number => RECIPES[name].rate || RATE;
/** Seconds until it has fallen for good to `share` of its peak. */
function lasts(name: SoundName, share = 0.01): number {
  const x = sound(name), floor = peakOf(x) * share;
  let i = x.length - 1;
  while (i > 0 && Math.abs(x[i]) < floor) i--;
  return i / rateOf(name);
}
const bright = (name: SoundName): number => centroidOf(sound(name), rateOf(name));

test('every sound is made of numbers, fills its range and stops without a click', () => {
  for (const [name, channels] of sounds) for (const x of channels) {
    assert.ok(x.length > 0 && x.every(Number.isFinite), name);
    if (name === 'echo') continue;
    if (LOOPS.includes(name)) { assert.ok(rmsOf(x) > 0.09 && rmsOf(x) < 0.16, `${name}: average ${rmsOf(x)}`); continue; }
    assert.ok(Math.abs(peakOf(x) - 1) < 0.02, `${name}: peak ${peakOf(x)}`);
    assert.ok(Math.abs(x[x.length - 1]) < 1e-3, `${name}: ends at ${x[x.length - 1]}`);
  }
});

test('loops join up: the step back to the start is no larger than the steps within', () => {
  for (const name of LOOPS) {
    const x = sound(name), steps = x.map((v, i) => (i ? v - x[i - 1] : 0));
    assert.ok(Math.abs(x[0] - x[x.length - 1]) < 5 * rmsOf(steps), name);
    // and the seam is as loud as the rest: half a second either side of it against the whole
    const half = Math.round(rateOf(name) / 2), seam = new Float32Array([...x.slice(-half), ...x.slice(0, half)]);
    assert.ok(rmsOf(seam) > 0.4 * rmsOf(x) && rmsOf(seam) < 2.2 * rmsOf(x), `${name}: ${rmsOf(seam) / rmsOf(x)}`);
  }
});

test('the same take is always the same, and no two takes are', () => {
  for (const name of ['batMiddle', 'edge', 'howzat', 'bellbird'] as const) {
    assert.deepEqual(render(name, 0, RATE)[0], sound(name), name);
    assert.notDeepEqual(render(name, 1, RATE)[0], sound(name), name);
  }
});

test('an edge is thin and bright, the middle rings, the toe is dull', () => {
  assert.ok(bright('edge') > 2.5 * bright('batMiddle'), 'edge against middle');
  assert.ok(bright('batMiddle') > 1.2 * bright('batGood') && bright('batGood') > 1.5 * bright('batToe'), 'middle, good, toe');
  assert.ok(bright('pad') < bright('batMiddle') && bright('bounceGrass') < bright('bouncePitch'), 'pad and turf');
  assert.ok(lasts('edge') < 0.02 && lasts('batMiddle') > 0.04 && lasts('batMiddle') < 0.15, `edge ${lasts('edge')} s, middle ${lasts('batMiddle')} s`);
  assert.ok(lasts('stumps') > 0.5, 'stumps and bails take their time');
});

test('the valley answers after a fifth of a second and again before half a second', () => {
  const x = sounds.get('echo')![0], level = (from: number, to: number): number => rmsOf(x.slice(from * RATE, to * RATE));
  assert.ok(level(0.205, 0.235) > 4 * level(0.13, 0.19) && level(0.455, 0.49) > 4 * level(0.36, 0.43));
  assert.ok(level(1.3, 1.5) < 0.03 * level(0.205, 0.235), 'and then falls silent');
  assert.notDeepEqual(sounds.get('echo')![1], x, 'each ear hears it differently');
});

test('an edge detector shows a spike for an edge, a broad one for a pad and nothing for a miss', () => {
  const trace = (kind: Parameters<typeof contactTrace>[0]): number[] => contactTrace(kind, 120, mulberry32(3)), wide = (t: number[]): number => t.filter((v) => v > 0.25).length;
  for (const kind of ['edge', 'bat', 'pad', 'nothing'] as const) assert.ok(trace(kind).length === 120 && trace(kind).every((v) => v >= 0 && v <= 1), kind);
  const edge = trace('edge');
  assert.ok(Math.abs(edge.indexOf(Math.max(...edge)) - 40) <= 2 && Math.max(...edge) > 0.9 && wide(edge) < 8);
  assert.ok(wide(trace('pad')) > 1.5 * wide(edge) && Math.max(...trace('nothing')) < 0.1);
});

/** Calls everything the engine can do, sensibly and not. */
function callAll(e: AudioEngine, at: Place, n: number): void {
  const zone = n > 0.5 ? 'toe' : 'splice', hit = createContact();
  e.bat(n, n * 40, at, zone); e.bat(n, n * 40); e.edge(at, n); e.edge(); e.pad(n * 30, at); e.pad(); e.bounce(n * 9, at); e.stumps(n * 30, at); e.stumps(); e.keeperTake(n * 30, at);
  for (const face of [0, 1, -1, 2, 3]) e.contact({ ...hit, face, e: n / 2, along: n, inSpeed: n * 40, outSpeed: n * 30 }, at);
  e.clack('stump', n, at); e.clack('bail', n); e.throwIn(at); e.ballWhiz(at, n * 40); e.fence(n * 20, at); e.siren();
  for (const s of ['grass', 'gravel', 'stone', 'wood', 'pitch'] as const) e.shoes(s, at, n);
  e.spikes(at, n); e.setExcitement(n); e.applause(n); e.cheer(n); e.gasp(); e.appeal(at); e.milestone();
  e.setListener(at, [1, 0, 0]); e.setAmbience({ timeOfDay: 'dusk', nearLake: n, village: n, crowd: n, rain: n }); e.extendAmbience(1);
  for (const k of ['move', 'select', 'back', 'confirm'] as const) e.ui(k);
  for (const b of ['master', 'sfx', 'crowd', 'ambience', 'ui'] as const) e.setVolume(b, n);
  e.mute(true); e.mute(false); e.setQuality('low'); e.setQuality('ultra');
}

test('without a sound card everything may be called and nothing happens', async () => {
  const e = new AudioEngine();
  callAll(e, { x: 1, y: 0, z: 2 }, 0.7);
  e.unlock();
  await e.ready;
  callAll(e, [NaN, 0, 0], NaN);
  assert.equal(e.running, false);
  assert.equal(e.voices, 0);
  assert.equal(e.volume('crowd'), 0.7, 'what is not a number changes nothing');
  e.dispose();
  e.unlock();
  callAll(e, [0, 0, 0], 1);
});
