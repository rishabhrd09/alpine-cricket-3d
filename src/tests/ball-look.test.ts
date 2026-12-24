// The ball as it is seen: its size on the screen, its seam, how the tape plays its flight back, its shadow, and the line the ball tracking draws.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { mulberry32 } from '../core/math.ts';
import type { Quat, Vec3 } from '../core/math.ts';
import { BALL, STEP, copyBall, createBall, qRotate, stepBall } from '../physics/cricket-ball.ts';
import type { BallState } from '../physics/cricket-ball.ts';
import { DELIVERIES, buildDelivery, launchDelivery, paceBowler, spinBowler } from '../physics/cricket-bowling.ts';
import type { BowlingStyle, Delivery, DeliveryKind } from '../physics/cricket-bowling.ts';
import { agedBall, newBall } from '../physics/ball-condition.ts';
import { CONDITIONS } from '../physics/conditions.ts';
import { PitchSurface } from '../physics/pitch-surface.ts';
import { eclipse, heldUp } from '../gameplay/ball-look.ts';
import { FlightLine } from '../gameplay/marks.ts';
import type { MatchController } from '../gameplay/match-controller.ts';
import { Recorder, letGo, makeStage, turnBall } from '../gameplay/stage.ts';
import { trackLbw } from '../gameplay/umpiring.ts';

const bowl = (style: BowlingStyle, kind: DeliveryKind, seed = 4): Delivery => buildDelivery(style === 'pace' ? paceBowler() : spinBowler(style), { kind, side: 'over', x: DELIVERIES[kind].length, y: -0.1, seam: 0, effort: 1 }, { gather: 0, release: 0 }, { ball: kind === 'reverse' ? agedBall('red', 45) : newBall(), conditions: CONDITIONS.overcast, batter: 'right', rng: mulberry32(seed), scatter: 0 });
const strip = (): PitchSurface => new PitchSurface('true', CONDITIONS.overcast, 3);
const seamOf = (ball: BallState, delivery: Delivery): { q: Quat; n: Vec3 } => { const q: Quat = [0, 0, 0, 1], n: Vec3 = [0, 0, 0]; letGo({ ball, delivery } as unknown as MatchController, q); qRotate(q, 1, 0, 0, n); return { q, n }; };

test('the ball is life-size near to, never less than about three pixels across, and changes size without a step', () => {
  for (const r of [3, 5, 20, 200]) assert.ok(heldUp(r, 1.4) < 1.02, `${r} px: ${heldUp(r, 1.4)}`);
  for (const r of [0.6, 0.9, 1.2, 1.4, 2]) { const px = 2 * r * heldUp(r, 1.4); assert.ok(px > 2.79 && px < 4.3, `${2 * r} px drawn ${px}`); }
  assert.equal(heldUp(0.5, 0), 1, 'a film camera helps nobody');
  for (let r = 0.5, k = heldUp(r, 1.4) * r; r < 6; r += 0.01) { const n = heldUp(r + 0.01, 1.4) * (r + 0.01); assert.ok(n >= k - 1e-9 && n - k < 0.0105, `grows smoothly at ${r}`); k = n; }
});

test('a shadow is black where the ball meets the ground and fades as the sun shows round it', () => {
  assert.ok(eclipse(0, BALL.radius, 0.0047) === 1 && eclipse(0.035, BALL.radius, 0.0047) > 0.9 && eclipse(0.0375, BALL.radius, 0.0047) < 0.01, 'sharp at rest');
  assert.ok(eclipse(0, 4, 0.0047) === 1 && eclipse(0.03, 4, 0.0047) < 0.9 && eclipse(0.045, 4, 0.0047) > 0.05, 'soft from four metres');
  assert.ok(eclipse(0, 20, 0.0047) < 0.2 && eclipse(0, 20, 0.0047) > 0.1, 'all but gone from twenty');
  assert.equal(eclipse(0, -1, 0.0047), 0, 'nothing on the lamp side');
});

test('the seam points the way the ball swings, and stays there', () => {
  for (const [kind, sign] of [['outswinger', -1], ['inswinger', 1]] as const) {
    const d = bowl('pace', kind), s = launchDelivery(createBall(), d), { q, n } = seamOf(s, d), v = Math.hypot(s.vx, s.vy);
    // which way the seam runs, seen from above, against the way the ball is going
    const way = (m: Vec3): number => { const h = Math.hypot(m[0], m[1]), a = [m[1] / h, -m[0] / h], f = a[0] * s.vx + a[1] * s.vy < 0 ? -1 : 1; return Math.asin(((s.vx * a[1] - s.vy * a[0]) * f) / v) * -1; };
    const first = way(n) * 57.3;
    assert.ok(first * sign > 13 && first * sign < 22, `${kind}: seam ${first.toFixed(1)} deg`);
    const y0 = s.y, slope = s.vy / -s.vx, x0 = s.x;
    while (!stepBall(s, STEP)) { turnBall(q, s.wx, s.wy, s.wz, STEP); qRotate(q, 1, 0, 0, n); assert.ok(Math.abs(way(n) * 57.3 - first) < 8, `${kind} holds its seam: ${(way(n) * 57.3).toFixed(1)}`); }
    assert.ok((s.y - y0 - slope * (x0 - s.x)) * sign > 0.05, `${kind} goes with it`);
  }
  const lean = (style: BowlingStyle, kind: DeliveryKind): number => { const d = bowl(style, kind), s = launchDelivery(createBall(), d), { n } = seamOf(s, d); return Math.acos(Math.min(1, Math.abs(n[0] * s.wx + n[1] * s.wy + n[2] * s.wz) / Math.hypot(s.wx, s.wy, s.wz))) * 57.3; };
  assert.ok(lean('pace', 'outswinger') < 5 && lean('pace', 'wobble') > 10 && lean('pace', 'wobble') < 20 && lean('wrist', 'legbreak') > 8 && lean('wrist', 'legbreak') < 16, 'held up, wobbling, and spun hard');
});

test('a replay shows the ball where it was: off the ground, onto a bat, and turning at its own rate', () => {
  for (const rps of [10, 25, 36, 60]) {
    const s = createBall(), tape = new Recorder(4), live = makeStage(), back = makeStage(), q: Quat = [0, 0, 0, 1], truth: number[][] = [];
    s.x = 8; s.y = 0; s.z = 0.9; s.vx = -36; s.vy = 0.4; s.vz = -4; s.wx = 0; s.wy = rps * 2 * Math.PI; s.wz = 0;
    live.ballOn = true;
    for (let i = 0; i <= 16 * 24; i++) {
      truth.push([i / 960, s.x, s.y, s.z, ...q]);
      if (i % 16 === 0) { live.now = live.clock = i / 960; live.ball = [s.x, s.y, s.z]; live.way = [s.vx, s.vy, s.vz]; live.turn = [s.wx, s.wy, s.wz]; live.spin = [...q]; tape.push(live); }
      stepBall(s, STEP); turnBall(q, s.wx, s.wy, s.wz, STEP);
      // and a bat in the way, between two pictures
      if (i === 200) { s.vx = 30; s.vy = 14; s.vz = 9; }
    }
    let worst = 0, turned = 0, low = 9;
    for (const [t, x, y, z, ...o] of truth) {
      tape.sample(t, back); low = Math.min(low, back.ball[2]);
      worst = Math.max(worst, Math.hypot(back.ball[0] - x, back.ball[1] - y, back.ball[2] - z));
      if (Math.abs(t - 200 / 960) > 0.02 && !(s.bounceT > 0 && Math.abs(t - s.bounceT) < 0.02)) turned = Math.max(turned, 2 * Math.acos(Math.min(1, Math.abs(o.reduce((a, v, i) => a + v * back.spin[i], 0)))) * 57.3);
    }
    assert.ok(worst < 0.012, `${rps} rps: ${(worst * 100).toFixed(1)} cm out`); assert.ok(low < BALL.radius + 0.004, `comes down to the ground: ${low}`); assert.ok(turned < 6, `${rps} rps: ${turned.toFixed(1)} deg out`);
  }
});

test('the tracking line runs through the flight itself, and its forecast is where the ball would have gone', () => {
  for (const [style, kind, pad] of [['pace', 'outswinger', 1.3], ['pace', 'reverse', 1.2], ['pace', 'yorker', 1.6], ['wrist', 'legbreak', 1.8], ['finger', 'offbreak', 1.8]] as const) {
    const s = launchDelivery(createBall(), bowl(style, kind)), pitch = strip(), before = createBall(), real: Vec3[] = [];
    let held = false, y = NaN, z = NaN;
    while (s.x > -0.4) {
      if (!held && s.x <= pad) { copyBall(before, s); held = true; }
      const [x0, y0, z0] = [s.x, s.y, s.z];
      if (stepBall(s, STEP, pitch)) real.push([s.ground.x, s.ground.y, s.ground.z]);
      real.push([s.x, s.y, s.z]);
      if (x0 > 0 && s.x <= 0) { const f = x0 / (x0 - s.x); y = y0 + (s.y - y0) * f; z = z0 + (s.z - z0) * f; }
    }
    const f = trackLbw(before, pitch, 'right', true, false), p = f.stumps as Vec3;
    assert.ok(Math.hypot(p[1] - y, p[2] - z) < 1e-6, `${kind}: forecast ${p} real ${y} ${z}`);
    const pts = [new THREE.Vector3(f.pad[0], f.pad[2], -f.pad[1])];
    for (let i = 0; i < f.trail.length; i += 3) { assert.ok(f.trail[i] >= 0, 'stops at the stumps'); if (f.trail[i] < pts[pts.length - 1].x - 0.002) pts.push(new THREE.Vector3(f.trail[i], f.trail[i + 2], -f.trail[i + 1])); }
    const line = new FlightLine(pts), at = new THREE.Vector3();
    for (let i = 0; i <= line.rings; i++) {
      line.getPointAt(i / line.rings, at);
      let near = 9;
      for (let k = 1; k < real.length; k++) { const a = real[k - 1], b = real[k], d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e = [at.x - a[0], -at.z - a[1], at.y - a[2]], u = Math.min(1, Math.max(0, (d[0] * e[0] + d[1] * e[1] + d[2] * e[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1))); near = Math.min(near, Math.hypot(e[0] - d[0] * u, e[1] - d[1] * u, e[2] - d[2] * u)); }
      assert.ok(near < 0.001, `${kind}: line ${(near * 1000).toFixed(1)} mm off the flight at x ${at.x.toFixed(2)}`);
    }
  }
});
