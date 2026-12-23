// Stumps and bails as rigid bodies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PITCH, STEP, collideStumps, deflectOffStump } from '../physics/cricket-ball.ts';
import { Wicket } from '../physics/wicket.ts';
import { launch } from './helpers.ts';

const settle = (w: Wicket, s = 6): void => { for (let i = 0; i < s * 960 && !w.resting; i++) w.step(STEP); };

test('untouched stumps stay put', () => {
  const w = new Wicket(0);
  for (let i = 0; i < 960; i++) w.step(STEP);
  assert.ok(!w.broken && w.resting && w.stumps[1].p[2] === PITCH.stumpH / 2);
});

test('a fast ball knocks a stump back, the bails fly, and everything comes to rest on the ground', () => {
  for (const [kmh, y] of [[90, 0], [140, 0.11], [150, -0.11]] as const) for (let seed = 1; seed < 6; seed++) {
    const w = new Wicket(0, seed), s = launch([1, y, 0.4], [-kmh / 3.6, 0, -0.5]);
    let i = -1;
    while (i < 0 && s.x > -1) { const [x, yy, z] = [s.x, s.y, s.z]; s.x += s.vx * STEP; i = collideStumps(s, x, yy, z, 0); }
    const [vx, vy, vz] = [s.vx, s.vy, s.vz];
    deflectOffStump(s, i);
    w.strike(i, s.z, s.vx - vx, s.vy - vy, s.vz - vz);
    assert.ok(w.broken);
    let top = 0;
    for (let k = 0; k < 960; k++) { w.step(STEP); top = Math.max(top, w.bails[0].p[2]); }
    assert.ok(top > 0.75, 'bails go up');
    settle(w);
    for (const b of [...w.stumps, ...w.bails]) { assert.ok(b.p.every(Number.isFinite) && b.p[2] > -0.01 && b.p[2] < 0.5 && Math.hypot(b.p[0], b.p[1]) < 14, `${b.p}`); assert.ok(!b.awake, 'at rest'); }
    assert.ok(w.stumps[i].p[0] < -0.05, `struck stump falls back: ${w.stumps[i].p[0]}`);
    w.reset();
    assert.ok(!w.broken && w.bails[0].p[2] > PITCH.stumpH);
  }
});

test('the keeper can whip the bails off without uprooting anything', () => {
  const w = new Wicket(0, 3);
  w.scatter(2, 0.5, 0.6);
  settle(w);
  assert.ok(w.broken && w.stumps.every((b) => b.rooted && b.p[2] === PITCH.stumpH / 2));
  assert.ok(w.bails.every((b) => b.p[2] < 0.05));
});
