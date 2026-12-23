// Film strip of a bowling action: ?s=bowling&b=pace|finger|wrist&arm=left&side=round
import * as THREE from 'three';
import type { LabContext } from './lab.ts';
import { mannequin } from './mannequin.ts';
import { ballInHand, bowlingPose, planAction } from '../src/characters/bowling-anim.ts';
import { makeBodyPose, makeRig, solveRig } from '../src/characters/skeleton.ts';
import { paceBowler, spinBowler } from '../src/physics/cricket-bowling.ts';
import type { Side } from '../src/physics/cricket-bowling.ts';
import type { Vec3 } from '../src/core/math.ts';

export default function (ctx: LabContext): void {
  const b = ctx.params.get('b') ?? 'pace', arm = ctx.params.get('arm') === 'left' ? 'left' : 'right';
  const p = b === 'pace' ? paceBowler({ pace: 142, arm }) : spinBowler(b as 'finger', { arm }), act = planAction(p, (ctx.params.get('side') ?? 'over') as Side), r = act.run;
  const scene = ctx.engine.scene, P = makeBodyPose(), out: Vec3 = [0, 0, 0], gap = Number(ctx.params.get('gap') ?? 1.9);
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(90, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#7d9a55', roughness: 1 })));
  const times = ctx.params.get('run') ? [0, 0.3, 0.6, 1, 1.4, 1.8, 2.2, 2.6] : [r.tGather - 0.3, r.tGather, r.tGather + 0.17, r.tBackFoot, r.tFrontFoot, r.tRelease - 0.04, r.tRelease, r.tRelease + 0.08, r.tRelease + 0.18, r.tRelease + 0.45];
  // one bowler all the way through: how loose arms hang depends on what came before
  const rig = makeRig(act.scale);
  let now = Math.max(0, times[0] - 0.4);
  times.forEach((t, i) => {
    for (; now < t; now += 1 / 120) solveRig(bowlingPose(P, act, now), rig);
    solveRig(bowlingPose(P, act, t), rig);
    ballInHand(rig, arm, out);
    const g = mannequin(rig, { ball: t <= r.tRelease ? [...out] : undefined }), crease = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.004, 1.6), new THREE.MeshStandardMaterial({ color: '#fff' })), box = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.71, 0.23), new THREE.MeshStandardMaterial({ color: '#c9a15a' }));
    crease.position.x = 18.9; box.position.set(20.12, 0.355, 0);
    g.add(crease, box);
    if (i === 6) { const s = new THREE.Mesh(new THREE.SphereGeometry(0.045), new THREE.MeshStandardMaterial({ color: '#2ad' })); s.position.set(r.release[0], r.release[2], -r.release[1]); g.add(s); }
    if (ctx.params.get('v') === 'front') g.position.z = (i - (times.length - 1) / 2) * gap; else g.position.x = -19 - (i - (times.length - 1) / 2) * gap;
    scene.add(g);
  });
}
