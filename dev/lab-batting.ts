// Film strips of the batter's strokes: ?s=batting&k=coverdrive&v=side|front|off
import * as THREE from 'three';
import type { LabContext } from './lab.ts';
import { mannequin } from './mannequin.ts';
import { BatterBody } from '../src/characters/batting-anim.ts';
import { STROKES, planSwing } from '../src/physics/cricket-swing.ts';
import type { StrokeKind } from '../src/physics/cricket-swing.ts';
import { BallTrack } from '../src/physics/cricket-bowling.ts';
import { createBall, launchBall, makeRelease, solveRelease } from '../src/physics/cricket-ball.ts';
import type { Vec3 } from '../src/core/math.ts';

export const BALLS: Record<string, [number, number, number]> = {
  defence: [6, -0.1, 37], backdefence: [8.6, -0.1, 37], drive: [4.6, -0.1, 37], ondrive: [4.4, 0, 37], coverdrive: [4.4, -0.38, 37], squaredrive: [4.6, -0.5, 36], latecut: [8.2, -0.55, 36], cut: [9.2, -0.6, 36], pull: [10, -0.05, 36], hook: [10.8, 0.05, 39],
  glance: [6, 0.2, 37], flick: [4.8, 0.12, 37], sweep: [3.6, 0, 23], reversesweep: [3.6, -0.1, 23], scoop: [3.2, 0, 36], loft: [3.8, -0.1, 35], slogsweep: [3.6, 0, 23], insideout: [3.8, 0, 23], leave: [7, -0.7, 37], duck: [11, 0, 39],
};

export default function (ctx: LabContext): void {
  const kind = (ctx.params.get('k') ?? 'coverdrive') as StrokeKind, hand = ctx.params.get('h') === 'left' ? 'left' : 'right', m = hand === 'left' ? -1 : 1;
  const [tx, ty, v] = BALLS[kind], p: Vec3 = [18.6, -0.25 * m, 2.1], vel: Vec3 = [0, 0, 0];
  solveRelease(makeRelease(p, v), tx, ty * m, vel);
  const track = new BallTrack().trace(launchBall(createBall(), p, vel), null), scene = ctx.engine.scene;
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(60, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#7d9a55', roughness: 1 })));
  const body = new BatterBody(1), tc = track.timeAtX(1.5), out: Vec3 = [0, 0, 0];
  body.reset(hand, -1);
  const spec = kind === 'leave' || kind === 'duck' ? null : STROKES[kind];
  const times = (ctx.params.get('times') ?? '-0.9,-0.05,-0.18,-0.06,0,0.07,0.2,0.5').split(',').map(Number), gap = Number(ctx.params.get('gap') ?? 1.9);
  // the computer's batters decide 0.46 s before the ball arrives; a player at the controls may leave it later
  const early = Number(ctx.params.get('early') ?? 0.46);
  let i = 0, played = false;
  for (let t = -1; i < times.length; t += 1 / 240) {
    if (t > -0.28 && body.mode === 'guard') body.ready(t);
    track.at(Math.max(0, t), out);
    body.watch[0] = out[0]; body.watch[1] = out[1]; body.watch[2] = out[2];
    if (!played && t >= tc - early) {
      played = true;
      if (kind === 'leave') body.leave(t, ty * m, 0.6); else if (kind === 'duck') body.duck(t);
      else body.play(planSwing({ kind, aim: spec!.aim, power: 0.85, loft: spec!.e0 > 10 ? 0.7 : 0 }, hand, track.timeAtX(spec!.full + (track.bounceX > 6 ? spec!.short - spec!.full : 0)), track, { assist: 1 })!, t);
    }
    body.update(t, 1 / 240);
    const mark = i === 0 ? times[0] : i === 1 ? times[1] : (body.swing?.tContact ?? tc) + times[i];
    if (t >= mark) {
      const g = mannequin(body.rig, { pads: true, bat: body.bat, ball: t > 0 ? [out[0], out[1], out[2]] : undefined }), box = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.71, 0.23), new THREE.MeshStandardMaterial({ color: '#c9a15a' })), crease = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.004, 1.6), new THREE.MeshStandardMaterial({ color: '#fff' }));
      box.position.y = 0.355; crease.position.x = 1.22;
      g.add(box, crease);
      if (ctx.params.get('v') === 'front') g.position.z = (i - (times.length - 1) / 2) * gap; else g.position.x = (i - (times.length - 1) / 2) * gap * 1.5;
      scene.add(g);
      i++;
    }
  }
}
