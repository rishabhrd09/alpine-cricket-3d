// Bat, ball and wicket on a table of turf.
//   ?s=equipment&show=all|bat|ball|wicket|helmet    further: glow, kind=red|white|pink, overs=n, rough=0..1, gloss=0..1
import * as THREE from 'three';
import type { LabContext } from './lab.ts';
import { createBallMesh, createBat, createHelmetView, createStumpSet } from '../src/characters/equipment.ts';
import type { BallKind } from '../src/physics/ball-condition.ts';

export default async function (ctx: LabContext): Promise<void> {
  const q = ctx.params, scene = ctx.engine.scene, set = q.get('show') ?? 'all', num = (k: string, d: number): number => (q.has(k) ? Number(q.get(k)) : d);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#8a8a52', roughness: 1 }));
  ground.receiveShadow = true;
  scene.add(ground);
  if (set === 'all' || set === 'bat') for (let i = 0; i < 4; i++) {
    const b = createBat({ seed: i + 1, sticker: ['#c8202c', '#1c5fb0', '#e08a10', '#1d7a4a'][i], grip: ['#16202c', '#b3122a', '#e9e4d6', '#1d2430'][i] });
    // handle up, leaning back; two show the face and two the spine
    b.rotation.set(Math.PI - 0.12, i % 2 ? Math.PI / 2 : -Math.PI / 2, 0, 'YXZ'); b.position.set(0, 0.73, (i - 1.5) * 0.19);
    scene.add(b);
  }
  if (set === 'all' || set === 'ball') {
    const row: [BallKind, number, number, number][] = q.has('kind') ? [[q.get('kind') as BallKind, num('overs', 0), num('rough', 0), num('gloss', 1)]] : [['red', 0, 0, 1], ['red', 45, 0.8, 0.6], ['white', 2, 0.1, 1], ['white', 30, 0.8, 0.4], ['pink', 5, 0.1, 0.9]];
    row.forEach(([kind, overs, rough, gloss], i) => { const b = createBallMesh(); b.setCondition(kind, overs, rough, gloss); b.object.position.set(-0.45, 0.036, (i - (row.length - 1) / 2) * 0.095); b.object.rotation.set(0.5 * i, 0.9 - 0.5 * i, 0.25); scene.add(b.object); });
  }
  if (set === 'all' || set === 'wicket') { const w = createStumpSet(); w.setGlow(q.has('glow')); w.group.position.set(0.2, 0, set === 'all' ? 0.75 : 0); if (q.has('glow')) { w.bails[0].position.y += 0.12; w.bails[0].rotation.set(0.6, 0.4, 0.2); w.stumps[0].rotation.z = -0.3; } scene.add(w.group); }
  if (set === 'helmet') { ctx.engine.camera.add(createHelmetView()); scene.add(ctx.engine.camera); const w = createStumpSet(); w.group.position.x = 20; scene.add(w.group); }
}
