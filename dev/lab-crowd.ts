// The crowd at the ground, or a line-up of it.
//   ?s=crowd&tod=golden&q=high&ball=30,1,10&act=cheer&level=1&at_t=3
//   ?s=crowd&line=knees     every body shape in one posture
import * as THREE from 'three';
import { buildStadium } from '../src/world/stadium.ts';
import { landHeight } from '../src/world/terrain-height.ts';
import { buildCrowd } from '../src/world/crowd.ts';
import type { LabContext } from './lab.ts';

export default async function crowd({ engine, atmosphere, params }: LabContext): Promise<(dt: number, t: number) => void> {
  const ctx = { engine, scene: engine.scene, quality: engine.quality, atmosphere };
  let seats, blockers, step: ((dt: number, t: number) => void) | undefined;
  if (params.has('bare')) {
    const g = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#55753a', roughness: 0.95 })); g.receiveShadow = true; engine.scene.add(g);
    const s = [];
    for (let i = 0; i < Number(params.get('bare') || 24); i++) s.push({ x: Math.floor(i / 6) * 1.5, y: 0.44, z: (i % 6) * 0.95, yaw: Math.PI, kind: 'bench' as const });
    seats = s; blockers = [];
  } else {
    const land = new THREE.PlaneGeometry(900, 900, 300, 300).rotateX(-Math.PI / 2), p = land.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, landHeight(p.getX(i), p.getZ(i)));
    land.computeVertexNormals();
    const m = new THREE.Mesh(land, new THREE.MeshStandardMaterial({ color: '#4c7030', roughness: 0.95 })); m.receiveShadow = true; engine.scene.add(m);
    const ground = buildStadium(ctx); engine.scene.add(ground.group); seats = ground.seats; blockers = ground.blockers;
    step = (dt, t) => ground.update?.(dt, t, engine.camera);
  }
  const t0 = performance.now(), c = await buildCrowd(ctx, { seats, blockers }, params.has('n') ? { people: Number(params.get('n')) } : {});
  console.info(`crowd of ${c.count} in ${Math.round(performance.now() - t0)} ms`);
  engine.scene.add(c.group);
  const ball = (params.get('ball') || '10,1,0').split(',').map(Number), act = params.get('act') as 'clap' | 'cheer' | 'gasp' | null, warm = Number(params.get('warm') || 6), lead = Number(params.get('lead') || 2.2);
  Object.assign(window, { __crowd: c, __engine: engine });
  c.watch(ball[0], ball[1], ball[2]);
  // a head start, so that a still shows people settled into what they are doing, or in the middle of a reaction
  for (let t = 0; t < warm; t += 0.1) { if (act && t + 0.1 >= warm - lead && t < warm - lead) { c.react(act, Number(params.get('level') || 1)); } c.update!(0.1, t, engine.camera); }
  let now = warm;
  const go = (dt: number): void => { now += dt; step?.(dt, now); c.watch(ball[0], ball[1], ball[2]); c.update!(dt, now, engine.camera); };
  // for a script that moves the camera about: ball[] can be changed too
  Object.assign(window, { __step: go, __ball: ball });
  return go;
}
