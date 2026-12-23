// Film strips of fielding actions: ?s=fielding&a=dive&times=0,0.1,0.2&tz=0.5
import * as THREE from 'three';
import type { LabContext } from './lab.ts';
import { mannequin } from './mannequin.ts';
import { movingPose } from '../src/characters/fielding-anim.ts';
import type { Action, Mover, Signal } from '../src/characters/fielding-anim.ts';
import { makeBodyPose, makeRig, solveRig } from '../src/characters/skeleton.ts';

export default function (ctx: LabContext): void {
  const scene = ctx.engine.scene, P = makeBodyPose(), q = ctx.params, gap = Number(q.get('gap') ?? 1.9);
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(90, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#7d9a55', roughness: 1 })));
  const list = (q.get('a') ?? 'move').split(','), times = (q.get('times') ?? '0,0.1,0.2,0.3,0.4,0.6,0.9,1.4').split(',').map(Number), speeds = (q.get('v') ?? '0').split(',').map(Number), n = Math.max(list.length, times.length, speeds.length);
  for (let i = 0; i < n; i++) {
    const act = list[Math.min(i, list.length - 1)], [a, sig] = act.split(':'), v = speeds[Math.min(i, speeds.length - 1)], t = times[Math.min(i, times.length - 1)];
    const hd = Number(q.get('hd') ?? 0);
    const m: Mover = { x: 0, y: 0, hd, dir: hd + Number(q.get('dir') ?? 0), v, travelled: v * t + i * Number(q.get('step') ?? 0), act: a as Action, t, tx: Number(q.get('tx') ?? 0.5), ty: 0, tz: Number(q.get('tz') ?? 1), lx: 10, ly: 0, lz: 1, signal: (sig as Signal) ?? null, scale: 1, seed: Number(q.get('seed') ?? 0.2), side: 1 };
    const g = mannequin(solveRig(movingPose(P, m, 1 + t), makeRig(1)), {});
    g.position.x = (i - (n - 1) / 2) * gap;
    scene.add(g);
  }
}
