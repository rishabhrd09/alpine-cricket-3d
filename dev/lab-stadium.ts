// The cricket ground on its own: turf, bank, buildings and lights over a stand-in for the valley floor.
//   ?s=stadium&tod=golden&part=turf&pattern=linear&pitch=worn&marks=1&valley=1
import * as THREE from 'three';
import { landHeight } from '../src/world/terrain-height.ts';
import { LAKE } from '../src/world/site-plan.ts';
import { buildStadium } from '../src/world/stadium.ts';
import { createGroundFx, type GroundFx } from '../src/world/ground-fx.ts';
import { PITCH_LOOKS, type MowPattern, type PitchKind } from '../src/world/turf.ts';
import type { LabContext } from './lab.ts';

function standInValley(scene: THREE.Scene): void {
  const g = new THREE.PlaneGeometry(900, 900, 300, 300).rotateX(-Math.PI / 2), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, landHeight(p.getX(i), p.getZ(i)));
  g.computeVertexNormals();
  const land = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#4c7030', roughness: 0.95 }));
  land.receiveShadow = true;
  const lake = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#174a58', roughness: 0.12 }));
  lake.position.y = LAKE.y;
  scene.add(land, lake);
}

export default async function stadium({ engine, atmosphere, params, tod }: LabContext): Promise<(dt: number, t: number) => void> {
  const ctx = { engine, scene: engine.scene, quality: engine.quality, atmosphere };
  if (params.has('tile')) {
    // the baked sward (left) and straw (right) tiles, flat to the lens
    const { bakeTurfTiles } = await import('../src/world/stadium-turf-tile.ts');
    const t = bakeTurfTiles(engine.renderer, 1024, 8), k = Number(params.get('tile') || 0);
    [t.sward, t.straw].forEach((map, i) => {
      const m = new THREE.ShaderMaterial({
        uniforms: { t: { value: map } }, vertexShader: 'varying vec2 v; void main() { v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
        fragmentShader: `uniform sampler2D t; varying vec2 v; void main() { vec4 s = texture2D( t, v ); gl_FragColor = vec4( ${k === 1 ? 's.bab' : k === 2 ? 'vec3( s.g )' : 'vec3( s.r )'}, 1.0 ); }`,
      });
      const q = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
      q.position.set(i * 1.05 - 0.525, 0, 0);
      engine.scene.add(q);
    });
    engine.camera.position.set(0, 0, 1.55);
    engine.camera.lookAt(0, 0, 0);
    return () => undefined;
  }
  if (params.has('valley')) engine.scene.add((await import('../src/world/alpine-valley.ts')).buildAlpineValley(ctx).group);
  else standInValley(engine.scene);
  const t0 = performance.now(), ground = buildStadium(ctx), turf = ground.turf;
  console.info(`stadium built in ${Math.round(performance.now() - t0)} ms`);
  engine.scene.add(ground.group);
  // for probing from the console or a script
  Object.assign(window, { __ground: ground, __engine: engine, __atmosphere: atmosphere, __looks: PITCH_LOOKS });
  if (!params.has('empty')) ground.scoreboard.set({
    home: 'Alpine XI', away: 'Lakeside XI', batting: 'home', runs: 187, wickets: 4, overs: '31.2', target: 243, lastWicket: 'R. Kereru 41', lastWicketRuns: 152,
    batters: [{ name: 'T. Ashworth', runs: 63, balls: 71, onStrike: true }, { name: 'S. Oakden', runs: 18, balls: 26 }], bowler: 'P. Lindqvist', figures: '2-31', headline: 'Need 56 from 52 balls',
  });
  if (params.has('dark')) ground.setSightScreens(true);
  turf.setPattern((params.get('pattern') || 'linear') as MowPattern);
  turf.setPitch(PITCH_LOOKS[(params.get('pitch') || 'true') as PitchKind]);
  if (params.has('marks')) {
    let s = 7;
    const r = (): number => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < 60; i++) turf.addMark(3 + r() * 9, (r() - 0.45) * 1.1, 0.035 + r() * 0.03, 0.5 + r() * 0.5);
    for (let i = 0; i < 40; i++) turf.addFootmark(18.9 - r() * 3.4, 0.35 + r() * 0.7, r() * 0.5 - 0.25, 0.4 + r() * 0.5);
  }
  if (params.has('figure')) {
    // a plain 1.8 m figure for scale, shadows and contact
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 1.36, 8, 20).translate(0, 0.9, 0), new THREE.MeshStandardMaterial({ color: '#e9e6dd', roughness: 0.8 }));
    m.castShadow = m.receiveShadow = true;
    for (const [x, z] of [[1, 0.4], [18, -1.2], [21, 0.6], [12, 14], [-10, 0.5]]) { const c = m.clone(); c.position.set(x, 0, z); engine.scene.add(c); }
  }
  if (params.has('seats')) {
    // a plain sitter in every seat (or the first N), coloured by kind: checks contact, spacing, sight lines and gaps
    const list = ground.seats.slice(0, Number(params.get('seats')) > 1 ? Number(params.get('seats')) : undefined), tint = { bank: '#b8523a', chair: '#3f6fa3', bench: '#d8b04a', terrace: '#5a8f5b', verandah: '#8c5aa0', stand: '#d9d2c2' };
    const parts = [new THREE.CapsuleGeometry(0.16, 0.34, 4, 10).translate(0, 0.34, 0), new THREE.SphereGeometry(0.115, 12, 8).translate(0, 0.76, 0), new THREE.CapsuleGeometry(0.09, 0.4, 3, 8).rotateZ(Math.PI / 2).translate(0.26, 0.1, 0)];
    const at = new THREE.Matrix4(), c = new THREE.Color(), count: Record<string, number> = {};
    for (const g of parts) {
      const m = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ roughness: 0.8 }), list.length);
      list.forEach((q, i) => { m.setMatrixAt(i, at.makeRotationY(q.yaw).setPosition(q.x, q.y + (q.kind === 'chair' ? 0.44 : 0), q.z)); m.setColorAt(i, c.set(tint[q.kind])); });
      m.castShadow = m.receiveShadow = true;
      engine.scene.add(m);
    }
    for (const q of list) count[q.kind] = (count[q.kind] ?? 0) + 1;
    console.info(`seats ${list.length}: ${JSON.stringify(count)}; behind the arm: ${list.filter((q) => Math.abs(q.z) < 7).length}`);
  }
  // ?fx=dust,ball,dive&fxat=x,z,vx,vz&fxt=0.35: the ground's answers, shown so many seconds after they began
  let fx: GroundFx | null = null;
  if (params.has('fx')) {
    fx = createGroundFx(ctx);
    engine.scene.add(fx.group);
    const kinds = params.get('fx')!.split(','), [x, z, vx, vz] = (params.get('fxat') || '4,0,3,0').split(',').map(Number), T = Number(params.get('fxt') || 0.35), s = Number(params.get('fxs') || 1), h = 1 / 60;
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.036, 32, 20), new THREE.MeshStandardMaterial({ color: '#8c1f1a', roughness: 0.35 }));
    ball.castShadow = ball.receiveShadow = true;
    for (let t = 0; t < T; t += h) {
      if (t === 0 && kinds.includes('dust')) fx.dust(x, z, s);
      if (kinds.includes('dive') && t < 0.3) fx.clippings(x + vx * t, z + vz * t, vx, vz, t === 0 ? s : 0.35 * s);
      if (kinds.includes('ball')) { fx.spray(x + vx * t, z + vz * t, vx, vz, s); fx.trail(x + vx * t, z + vz * t); ball.position.set(x + vx * t, 0.036, z + vz * t); }
      fx.update!(h, t, engine.camera);
    }
    if (kinds.includes('ball')) engine.scene.add(ball);
  }
  void tod;
  return (dt, t) => { ground.update?.(dt, t, engine.camera); fx?.update!(params.has('still') ? 0 : dt, t, engine.camera); };
}
