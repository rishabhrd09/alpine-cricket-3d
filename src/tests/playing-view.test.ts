// What the man playing can see: the ball from the hand to the bat past his own batter, and large enough to follow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { Vec3 } from '../core/math.ts';
import { readProfile } from '../core/profile.ts';
import { B, jointAt } from '../characters/skeleton.ts';
import { LEAST, easyToSee } from '../gameplay/ball-look.ts';
import { CameraRig } from '../gameplay/cameras.ts';
import { MatchController } from '../gameplay/match-controller.ts';
import { crossingTone } from '../gameplay/running.ts';
import { capture, makeStage } from '../gameplay/stage.ts';
import { BAT, PITCH, qRotate } from '../physics/cricket-ball.ts';

const LIMBS: readonly (readonly [number, number, number])[] = [
  [B.HIPS, B.NECK, 0.17], [B.UARM_L, B.UARM_R, 0.09], [B.UARM_L, B.FARM_L, 0.06], [B.FARM_L, B.HAND_L, 0.06], [B.UARM_R, B.FARM_R, 0.06], [B.FARM_R, B.HAND_R, 0.06],
  [B.THIGH_L, B.SHIN_L, 0.1], [B.THIGH_R, B.SHIN_R, 0.1], [B.SHIN_L, B.FOOT_L, 0.11], [B.SHIN_R, B.FOOT_R, 0.11],
];
/** Does the line from `e` to `t` pass within `r` of the piece from `a` to `b`? */
function meets(e: Vec3, t: Vec3, a: Vec3, b: Vec3, r: number): boolean {
  const clip = (x: number): number => Math.min(1, Math.max(0, x)), dot = (u: number[], v: number[]): number => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const u = t.map((x, i) => x - e[i]), v = b.map((x, i) => x - a[i]), w = e.map((x, i) => x - a[i]), A = dot(u, u), C = dot(v, v), f = dot(v, w), c = dot(u, w), d = dot(u, v), den = A * C - d * d;
  let s = den > 1e-9 ? clip((d * f - c * C) / den) : 0, k = C > 1e-9 ? (d * s + f) / C : 0;
  if (k < 0 || k > 1) { k = clip(k); s = clip((d * k - c) / A); }
  return s < 0.985 && Math.hypot(...e.map((x, i) => x + u[i] * s - (a[i] + v[i] * k))) < r;
}

// what little his bat and pads still hide in the last moment, the player sees through them (Glimpse in ball-look.ts)
test('from behind the batter the ball is in sight from the hand to the bat, and so is the place where it pitches', () => {
  const seen = { left: [0, 0, 0, 0], right: [0, 0, 0, 0] }, all = { left: [0, 0, 0, 0], right: [0, 0, 0, 0] };
  for (const [seed, teams] of [[5, ['ind', 'aus']], [6, ['aus', 'ind']], [7, ['nzl', 'eng']]] as [number, [string, string]][]) {
    const m = new MatchController({ format: 't5', humans: [true, false], seed, teams }), rig = new CameraRig({ ground: () => 0 }), camera = new THREE.PerspectiveCamera(), stage = makeStage();
    m.start();
    for (let balls = 0, played = false, was = ''; balls < 10 && m.humanBats && m.phase !== 'result' && m.phase !== 'innings';) {
      if (m.phase !== was) { was = m.phase; if (was === 'flight') { balls++; played = false; } }
      if (m.phase === 'flight' && !played && m.path.timeAtX(1.5) - m.now < 0.2) { played = true; m.aim = [-60, -20, 10, 40, 80][balls % 5]; m.swing((['ground', 'loft', 'defend'] as const)[balls % 3], 0.9); }
      m.step(1 / 60); m.take();
      if (m.phase !== 'flight' && m.phase !== 'runup') continue;
      m.pose(); capture(m, stage); rig.update(1 / 60, stage, m, camera);
      if (m.phase !== 'flight' || m.ball.x < 1.2) continue;
      const c = camera.position, e: Vec3 = stage.end ? [PITCH.length - c.x, c.z, c.y] : [c.x, -c.z, c.y], r = m.striker.rig, j = (k: number, up = 0): Vec3 => jointAt(r, k, [0, 0, 0], 0, up, 0), bat = m.batOf(m.striker, { p: [0, 0, 0], q: [0, 0, 0, 1] });
      const along = (d: number): Vec3 => { const o: Vec3 = [0, 0, 0]; qRotate(bat.q, 0, d, 0, o); return [o[0] + bat.p[0], o[1] + bat.p[1], o[2] + bat.p[2]]; };
      const pieces: [Vec3, Vec3, number][] = [...LIMBS.map(([a, b, w]): [Vec3, Vec3, number] => [j(a), j(b), w]), [j(B.HEAD, 0.08), j(B.HEAD, 0.1), 0.15], [along(BAT.bladeTop), along(BAT.toe), 0.05]];
      const count = (k: number, p: Vec3): void => { all[m.hand][k]++; if (!pieces.some(([a, b, w]) => meets(e, p, a, b, w))) seen[m.hand][k]++; };
      count(Math.min(2, Math.max(0, Math.floor(((17.6 - m.ball.x) / 16.4) * 3))), [m.ball.x, m.ball.y, m.ball.z]);
      if (m.path.bounceT > m.now && m.path.bounceX > 1) { const p: Vec3 = [0, 0, 0]; m.path.at(m.path.bounceT, p); count(3, [p[0], p[1], 0.02]); }
    }
  }
  for (const hand of ['left', 'right'] as const) {
    const share = seen[hand].map((n, k) => n / all[hand][k]), said = `${hand}-handers: ${share.map((x) => `${Math.round(x * 100)}%`).join(', ')}`;
    assert.ok(all[hand][2] > 40, `too few pictures of ${hand}-handers`);
    assert.ok(share[0] > 0.98 && share[1] > 0.9 && share[2] > 0.6 && share[3] > 0.8, said);
  }
});

test('the ball is large enough to follow on any screen, and still grows all the way in', () => {
  for (const H of [390, 720, 1080, 2160]) {
    // from behind the batter: 23 metres off at release, 7.5 at the bat
    const px = H / (2 * Math.tan((38 * Math.PI) / 360)), at = (d: number, size: 'clear' | 'large'): number => { const r = (0.036 * px) / d; return (2 * r * easyToSee(r, LEAST[size] * H)) / H; };
    assert.ok(at(23, 'clear') > 0.01 && at(23, 'clear') < 0.016, `${H}: ${(at(23, 'clear') * 100).toFixed(2)}% of the height at release`);
    assert.ok(at(23, 'large') > at(23, 'clear') * 1.4 && at(23, 'large') < 0.024, 'larger for those who ask');
    for (let d = 23; d > 7.5; d -= 0.25) assert.ok(at(d - 0.25, 'clear') > at(d, 'clear'), `does not grow at ${d} m`);
    assert.ok(at(7.5, 'clear') / ((2 * 0.036 * px) / 7.5 / H) < 1.3, 'near its real size at the bat');
  }
  assert.equal(easyToSee(2, LEAST.true * 720), 1);
});

test('how large the ball is drawn is remembered, and easy to see until somebody says otherwise', () => {
  assert.equal(readProfile(null).settings.ball, 'clear');
  assert.equal(readProfile('{"settings":{"ball":"true"}}').settings.ball, 'true');
  assert.equal(readProfile('{"settings":{"ball":"football"}}').settings.ball, 'clear');
});

test('the word on a run is true: nobody is run out who was told he was safe, and a mad one is called a danger', () => {
  const home: Record<string, number> = {}, out: Record<string, number> = {};
  for (const seed of [31, 38, 45]) {
    const m = new MatchController({ format: 't5', humans: [true, false], seed, teams: ['ind', 'aus'], autoRun: false }); m.start();
    for (let balls = 0, played = false, called = false, was = '', last = ''; m.humanBats && m.phase !== 'result' && m.phase !== 'innings' && balls < 24;) {
      if (m.phase !== was) { was = m.phase; if (was === 'flight') { balls++; played = called = false; last = ''; } }
      if (m.phase === 'flight' && !played && m.path.timeAtX(1.5) - m.now < 0.2) { played = true; m.aim = [-60, -20, 10, 40, 80][balls % 5]; m.swing('ground', balls % 3 ? 0.4 : 0.9); }
      const c = m.phase === 'play' && m.play ? m.play.crossing : null;
      if (c) {
        assert.ok(c.a >= 0 && c.a <= 1 && c.b >= 0 && c.b <= 1 && !Number.isNaN(c.hand), JSON.stringify(c));
        if (c.running) last = crossingTone(c); else if (!called && m.play && m.clock > 0.9) { called = true; m.play.call('yes'); }
      }
      m.step(1 / 60);
      for (const e of m.take()) if (last && (e.type === 'scored' || e.type === 'wicket')) { const to = e.type === 'wicket' ? out : home; to[last] = (to[last] ?? 0) + 1; if (e.type === 'wicket') last = ''; }
    }
  }
  assert.ok((home.safe ?? 0) > 8, `runs taken in safety: ${JSON.stringify(home)}`);
  assert.ok((out.danger ?? 0) + (out.tight ?? 0) > 0 && !out.safe, `run out after: ${JSON.stringify(out)}`);
});
