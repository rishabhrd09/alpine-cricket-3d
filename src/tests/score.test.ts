import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCORE_RATE, hertz, pianoNote, stringNote } from '../core/audio-score.ts';
import { peakOf, rmsOf } from '../core/audio-dsp.ts';
import type { Signal } from '../core/audio-dsp.ts';
import { Film } from '../gameplay/film.ts';

/** How much of a frequency is in the first second. */
function share(x: Signal, f: number): number {
  let a = 0, b = 0; const n = SCORE_RATE, w = (2 * Math.PI * f) / SCORE_RATE;
  for (let i = 0; i < n; i++) { const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); a += x[i] * h * Math.cos(w * i); b += x[i] * h * Math.sin(w * i); }
  return Math.hypot(a, b) / n;
}

test('a piano note sounds at its pitch, dies away, and stays inside the scale', () => {
  for (const pitch of [26, 45, 62, 86]) for (const strength of [0.3, 0.75]) {
    const [l, r] = pianoNote(pitch, strength), f = hertz(pitch);
    assert.ok(l.every(Number.isFinite) && peakOf(l) < 1 && peakOf(r) < 1, `${pitch}: peak ${peakOf(l)}`);
    assert.ok(share(l, f) > 5 * share(l, f * 1.19), `${pitch} is not in tune`);
    assert.ok(rmsOf(l.slice(-SCORE_RATE / 5)) < 0.12 * rmsOf(l.slice(0, SCORE_RATE / 5)), `${pitch} does not die away`);
  }
});

test('strings make a loop without a click', () => {
  for (const pitch of [38, 57, 69]) {
    const [l] = stringNote(pitch); let step = 0;
    for (let i = 1; i < l.length; i++) step = Math.max(step, Math.abs(l[i] - l[i - 1]));
    assert.ok(peakOf(l) < 1);
    assert.ok(Math.abs(l[0] - l[l.length - 1]) <= step * 1.01, `${pitch}: a jump of ${Math.abs(l[0] - l[l.length - 1])}`);
  }
});

test('every note of the film falls inside its shot, and the loudest chord on the stroke', () => {
  for (const s of new Film().shots) for (const [at, pitch, v] of s.music?.piano ?? []) assert.ok(at < s.s && pitch >= 24 && pitch <= 96 && v > 0 && v <= 1, `${s.id} at ${at}`);
  const drive = new Film().shots.find((s) => s.id === 'drive')!, loudest = drive.music!.piano!.reduce((a, b) => (b[2] > a[2] ? b : a));
  // the shot starts 0.3 s before the stroke and runs at 0.115 of its speed
  assert.ok(Math.abs(loudest[0] - 0.3 / drive.speed!) < 0.05);
});
