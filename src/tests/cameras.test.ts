// The cameras: any of them at any moment of a ball, and whichever it is, the ball is in the picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CAMERAS, CameraRig, VIEWS } from '../gameplay/cameras.ts';
import type { CameraId } from '../gameplay/cameras.ts';
import { Director } from '../gameplay/director.ts';
import { MatchController } from '../gameplay/match-controller.ts';
import { Recorder, capture, makeStage } from '../gameplay/stage.ts';
import { readProfile } from '../core/profile.ts';
import { PITCH } from '../physics/cricket-ball.ts';

const FRAME = 1 / 60, AIMS = [-95, -60, -20, 5, 40, 80, 130];

/** A match with a camera on it, a ball at a time. `frame` runs after every picture. */
function watch(view: CameraId, o: { seed: number; balls: number; follow?: boolean; aspect?: number; television?: boolean }, frame: (c: { m: MatchController; d: Director; rig: CameraRig; camera: THREE.PerspectiveCamera; at: THREE.Vector3 | null; cut: boolean; balls: number }) => void): void {
  const m = new MatchController({ format: 't20', humans: [true, false], seed: o.seed, teams: ['ind', 'aus'] }), rig = new CameraRig({ ground: () => 0 }), d = new Director(rig, new Recorder()), camera = new THREE.PerspectiveCamera(40, o.aspect ?? 16 / 9), stage = makeStage(), at = new THREE.Vector3();
  d.television = o.television ?? false; d.follow = o.follow ?? false; d.view = view; rig.portrait = (o.aspect ?? 2) < 1 ? 1.5 : 1;
  m.start(); rig.choose(view);
  let balls = 0, was = '', played = false, end = m.end;
  while (balls <= o.balls) {
    if (m.phase !== was) { was = m.phase; if (was === 'flight') { balls++; played = false; } }
    if (m.phase === 'flight' && !played && m.arrival < 0.2) { played = true; m.aim = AIMS[balls % 7]; m.swing(balls % 3 === 0 ? 'loft' : 'ground', 0.95); }
    m.step(FRAME); m.pose(); capture(m, stage);
    for (const e of m.take()) d.on(e, m);
    const shot = rig.shot; d.direct(FRAME, m, stage, camera); camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    const [x, y, z] = stage.ball, on = stage.ballOn && (m.phase === 'flight' || m.phase === 'play');
    frame({ m, d, rig, camera, at: on ? at.set(stage.end ? PITCH.length - x : x, z, stage.end ? y : -y) : null, cut: rig.shot !== shot || end !== m.end, balls }); end = m.end;
  }
}

for (const view of ['broadcast', 'chase', 'bowler', 'spider', 'ball', 'square'] as const) test(`the ball never leaves the picture of the ${view} camera, from the bat to the fielder or the rope`, () => {
  const p = new THREE.Vector3();
  for (const aspect of [16 / 9, 0.46]) {
    let seen = 0, all = 0, low = 9;
    watch(view, { seed: 3, balls: 9, aspect }, ({ m, camera, at }) => {
      low = Math.min(low, camera.position.y);
      if (!at || (view === 'spider' && !m.play)) return;
      p.copy(at).project(camera); all++; if (Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && p.z < 1) seen++;
    });
    assert.ok(all > 500 && seen / all > 0.995, `${seen} of ${all} pictures, ${aspect.toFixed(2)}`); assert.ok(low > 0.3);
  }
});

test('the camera goes after the ball without a jerk, and the ball is larger for it', () => {
  const size = (follow: boolean): number => {
    const a = new THREE.Vector3(), b = new THREE.Vector3(), o = new THREE.Vector3(), px: number[] = []; let had = false, worst = 0;
    watch('chase', { seed: 5, balls: 12, follow }, ({ m, camera, at, cut }) => {
      camera.getWorldDirection(a);
      if (had && !cut && (m.phase === 'flight' || m.phase === 'play')) worst = Math.max(worst, a.angleTo(b) / FRAME, (camera.position.distanceTo(o) / FRAME) / 3.5);
      b.copy(a); o.copy(camera.position); had = true;
      if (m.play && at) px.push(77.8 / (2 * at.distanceTo(camera.position) * Math.tan((camera.fov * Math.PI) / 360)));
    });
    assert.ok(worst < 16, `turns or flies at ${worst.toFixed(1)}`);
    return px.sort((x, y) => x - y)[px.length >> 1];
  };
  const stay = size(false), go = size(true);
  assert.ok(go > stay * 1.5, `${stay.toFixed(1)} to ${go.toFixed(1)} pixels at 1080 lines`);
});

test('any camera at any moment: before the ball for good, after the hit for that ball, in slow motion for the side it is seen from', () => {
  let k = 0, picked = -1;
  watch('chase', { seed: 9, balls: 8, follow: true, television: true }, ({ m, d, rig, balls }) => {
    if (m.phase === 'flight' && picked !== balls) { picked = balls; const id = VIEWS[k++ % VIEWS.length]; d.choose(id); assert.equal(rig.shot, id); assert.equal(d.showing, id); assert.equal(d.view, id); }
    if (m.phase === 'play' && rig.hit > 0.3 && rig.hit < 0.32) { const kept = d.view, id = VIEWS[(k + 3) % VIEWS.length]; d.choose(id, true); assert.equal(rig.shot, id); assert.equal(d.view, kept); }
    if (d.onAir.replay && d.holding) { d.choose('square'); assert.equal(rig.shot, 'square'); assert.ok(d.holding, 'the tape runs on'); }
    if (m.phase === 'runup') assert.equal(d.showing, d.view);
  });
  assert.ok(k >= 8);
});

test('the camera a player picks is his the next time he comes', () => {
  assert.equal(CAMERAS.length, 9);
  for (const id of VIEWS) assert.equal(readProfile(JSON.stringify({ settings: { batCamera: id, bowlCamera: id, follow: false } })).settings.batCamera, id);
  const s = readProfile('{"settings":{"batCamera":"replay","bowlCamera":"moon"}}').settings;
  assert.deepEqual([s.batCamera, s.bowlCamera, s.follow], ['chase', 'bowler', true]);
});
