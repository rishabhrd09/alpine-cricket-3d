// Movement taken from recordings: a stride that covers the ground it says it does, the same on both sides, at every speed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cadenceOf, clipAt, clipLength, contactOf, gaitAt, landingAt, makeMoment, wear } from '../characters/recorded.ts';
import type { ClipName } from '../characters/recorded.ts';
import { CLIP_DATA } from '../characters/recorded-data.ts';
import { B, jointAt, makeBodyPose, makeRig, solveRig } from '../characters/skeleton.ts';

test('a foot on the ground goes back under the body as fast as the body goes forward', () => {
  const a = makeMoment(), b = makeMoment();
  for (const who of [0, 0.4, 1]) for (const v of [0.9, 1.3, 2, 2.9, 4.2, 5.5, 6.6, 7.4]) {
    const f = cadenceOf(v), duty = contactOf(v);
    gaitAt(a, v, 0.12 * duty, who); gaitAt(b, v, 0.75 * duty, who);
    const back = ((a.feet[0].x - b.feet[0].x) / (0.63 * duty)) * f;
    assert.ok(Math.abs(back / v - 1) < 0.3, `${v} m/s, ${who}: the foot goes back at ${back.toFixed(2)}`);
    assert.ok(a.feet[0].z < 0.05 && b.feet[0].z < 0.05, `${v} m/s: the standing foot is ${a.feet[0].z}, ${b.feet[0].z} up`);
    const land = landingAt([0, 0], v, who); gaitAt(a, v, 0, who);
    assert.ok(Math.hypot(land[0] - a.feet[0].x, land[1] - a.feet[0].y) < 1e-3, 'where he lands');
  }
});

test('left and right do the same half a cycle apart, and nothing leaps between two moments', () => {
  const a = makeMoment(), b = makeMoment(), P = makeBodyPose(), r = makeRig(1);
  for (const v of [1.3, 2.9, 4.4, 6.6]) {
    for (let i = 0; i < 24; i++) {
      gaitAt(a, v, i / 24, 0.3); gaitAt(b, v, i / 24 + 0.5, 0.3);
      assert.ok(Math.hypot(a.feet[0].x - b.feet[1].x, a.feet[0].y + b.feet[1].y, a.feet[0].z - b.feet[1].z) < 1e-6);
      assert.ok(Math.hypot(a.arms[0].x - b.arms[1].x, a.arms[0].y + b.arms[1].y, a.arms[0].z - b.arms[1].z) < 1e-6);
    }
    let old = [0, 0, 0];
    for (let i = 0; i <= 120; i++) {
      wear(P, gaitAt(a, v, i / 60, 0.3), 0, 0, 0, 1); P.time = i / 60 / cadenceOf(v); solveRig(P, r);
      const h = jointAt(r, B.HEAD, [0, 0, 0]);
      if (i) assert.ok(Math.hypot(h[0] - old[0], h[1] - old[1], h[2] - old[2]) < 0.02, `${v} m/s: the head leaps`);
      old = h;
    }
  }
});

test('every recorded movement can be played to its end, with either hand', () => {
  const o = makeMoment();
  for (const name of Object.keys(CLIP_DATA) as ClipName[]) for (const mirror of [false, true]) {
    const T = clipLength(name);
    assert.ok(T > 0.3 && T < 12, `${name} lasts ${T}`);
    for (let t = -0.1; t <= T + 0.1; t += 0.05) {
      clipAt(o, name, t, mirror);
      const all = [o.px, o.py, o.pz, o.hipYaw, o.hipLean, o.chestLean, ...o.feet.flatMap((f) => [f.x, f.y, f.z, f.pitch]), ...o.arms.flatMap((f) => [f.x, f.y, f.z])];
      assert.ok(all.every(Number.isFinite), `${name} at ${t}`); assert.ok(o.pz > 0 && o.pz < 1.7, `${name} at ${t}: hips at ${o.pz}`);
    }
  }
});
