import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONDITIONS } from '../physics/conditions.ts';
import type { TimeOfDay } from '../physics/conditions.ts';
import { SKIES, under } from '../physics/weather-play.ts';
import type { Sky } from '../physics/weather-play.ts';
import { MatchController } from '../gameplay/match-controller.ts';
import { TurfPlay } from '../gameplay/turf-play.ts';
import { Recorder, capture, makeStage } from '../gameplay/stage.ts';
import { B, jointAt } from '../characters/skeleton.ts';
import type { Vec3 } from '../core/math.ts';

test('a clear sky leaves the hour as it is, and no weather leaves the believable range', () => {
  for (const t of Object.keys(CONDITIONS) as TimeOfDay[]) {
    assert.equal(under(CONDITIONS[t], 'fair'), CONDITIONS[t]);
    for (const s of Object.keys(SKIES) as Sky[]) {
      const c = under(CONDITIONS[t], s);
      assert.ok(c.rho > 1.1 && c.rho < 1.35, `${t}/${s}: ${c.rho} kg/m3`);
      assert.ok(c.swing < 1.6 && c.seam < 1.7 && c.bounce > 0.9 && c.grip > 0.65 && c.outfield < 1.9, `${t}/${s}`);
      assert.ok(c.humidity <= 1);
    }
  }
});

test('rain takes the spinner\'s grip and the pace out of the outfield; snow is cold and its air heavy', () => {
  const fair = CONDITIONS.golden, rain = under(fair, 'drizzle'), snow = under(fair, 'snow');
  assert.ok(rain.grip < fair.grip * 0.85 && rain.outfield > fair.outfield * 1.25);
  assert.ok(snow.tempC <= 1 && snow.rho > fair.rho * 1.04);
});

/** Counts what a match throws up, watched at a given speed. */
function watch(from: MatchController, rate: number): { dust: number; clippings: number; trail: number; run: (seconds: number) => void } {
  const seen = { dust: 0, clippings: 0, trail: 0, run: (_: number): void => {} }, none = (): void => {};
  const play = new TurfPlay({ dust: () => seen.dust++, clippings: () => seen.clippings++, trail: () => seen.trail++, spray: none, clear: none, group: null as never, update: none, dispose: none } as never), stage = makeStage();
  seen.run = (seconds) => { for (let t = 0; t < seconds; t += 1 / 60) { from.step(rate / 60); for (const e of from.take()) play.note(e, from); from.pose(); capture(from, stage); play.frame(stage); } };
  return seen;
}

test('the ball and the bowler\'s boots lift dust off a dry pitch, and a rolling ball draws a line in the grass', () => {
  const m = new MatchController({ format: 't5', humans: [false, false], pitch: 'dry', tod: 'golden', seed: 11 }), seen = watch(m, 1);
  m.start(); seen.run(90);
  assert.ok(seen.dust >= 6, `${seen.dust} puffs in a minute and a half`);
  assert.ok(seen.trail > 40, `${seen.trail} steps of the ball along the grass`);
});

test('a figure read back from the tape has its hands and eyes where they were', () => {
  const m = new MatchController({ format: 't5', humans: [false, false], seed: 5 }), tape = new Recorder(4), live = makeStage(), back = makeStage(), a: Vec3 = [0, 0, 0], b: Vec3 = [0, 0, 0];
  m.start();
  for (let i = 0; i < 60 * 9 && !(m.phase === 'flight' && m.clock > 0.1); i++) { m.step(1 / 60); m.take(); m.pose(); tape.push(capture(m, live)); }
  assert.equal(m.phase, 'flight');
  tape.sample(live.now, back);
  for (let i = 0; i < live.count; i++) for (const bone of [B.HEAD, B.HAND_L, B.HAND_R, B.FOOT_L, B.FOOT_R]) {
    jointAt(live.actors[i].rig, bone, a, 0, 0.04, -0.1); jointAt(back.actors[i].rig, bone, b, 0, 0.04, -0.1);
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 2e-3, `actor ${i}, bone ${bone}: ${a} and ${b}`);
  }
});
