// The valley on its own, with plain stand-ins for the parts other files own: the oval, its bank, the pavilion, the
// sight screens and the lake.
//   ?s=valley&tod=golden&eye=-8,3,1.5&at=14,1.5,0&fov=48      add bare=1 to leave the stand-ins out,
//                                                             real=1 for the real stadium, village and lake
//   ?s=valley&part=sheet                                      the foliage sheet, flat to the lens (meadow=1: its plants)
//   ?s=valley&part=trees&kind=fir                             rows of trees on a lawn
//   ?s=valley&part=pictures                                   what the distant trees are cut from (normals=1)
import * as THREE from 'three';
import { buildAlpineValley, type AlpineValley } from '../src/world/alpine-valley.ts';
import { FIELD, LAKE, SITE } from '../src/world/site-plan.ts';
import { TREE_KINDS, createForest, type TreeKind } from '../src/world/trees.ts';
import { drawFoliage } from '../src/world/valley-foliage.ts';
import { drawMeadow } from '../src/world/valley-meadow-sheet.ts';
import { bakeTiles } from '../src/world/valley-tiles.ts';
import { takeTreePictures } from '../src/world/valley-tree-look.ts';
import { treeShape } from '../src/world/valley-tree-shapes.ts';
import type { WorldModule } from '../src/world/types.ts';
import type { LabContext } from './lab.ts';

function standIns(scene: THREE.Scene): void {
  const turf = new THREE.Mesh(new THREE.CircleGeometry(1, 96).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: new THREE.Color(0.066, 0.137, 0.028) }));
  turf.scale.set(FIELD.rx + FIELD.fence, 1, FIELD.rz + FIELD.fence);
  turf.position.set(FIELD.cx, 0, FIELD.cz);
  const pitch = new THREE.Mesh(new THREE.PlaneGeometry(22, 3).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: new THREE.Color(0.4, 0.33, 0.2) }));
  pitch.position.set(FIELD.cx, 0.01, 0);

  // the embankment: a ring swept round the oval
  const n = 160, prof: [number, number][] = [[0, 0], [1.2, 0.05], [7.5, 2.1], [9, 2.1], [13, 0]], pos: number[] = [], index: number[] = [];
  for (let i = 0; i <= n; i++) for (const [o, y] of prof) {
    const a = (i / n) * Math.PI * 2, r = FIELD.fence + o;
    pos.push(FIELD.cx + (FIELD.rx + r) * Math.cos(a), y, (FIELD.rz + r) * Math.sin(a));
  }
  for (let i = 0; i < n; i++) for (let k = 0; k < prof.length - 1; k++) { const a = i * prof.length + k, b = a + prof.length; index.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const bank = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: new THREE.Color(0.062, 0.13, 0.027), side: THREE.DoubleSide }));

  const white = new THREE.MeshStandardMaterial({ color: '#efece2', roughness: 0.8 }), roof = new THREE.MeshStandardMaterial({ color: '#7c2f27', roughness: 0.7 });
  const box = (p: { x: number; z: number; yaw: number }, w: number, h: number, d: number, m: THREE.Material, y = 0): void => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(d, h, w), m);
    b.position.set(p.x, y + h / 2, p.z);
    b.rotation.y = p.yaw;
    scene.add(b);
  };
  box(SITE.pavilion, 38, 5.2, 14, white);
  box(SITE.pavilion, 40, 3, 15, roof, 5.2);
  for (const s of SITE.sightScreens) box(s, 12, 6, 0.4, white, 0.4);
  for (const m of SITE.masts) box({ ...m, yaw: 0 }, 0.8, SITE.mastHeight, 0.8, white);
  scene.add(turf, pitch, bank);
}

function lake(scene: THREE.Scene): void {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#0d3440', roughness: 0.06, metalness: 0 }));
  m.position.y = LAKE.y;
  scene.add(m);
}

/** One row per species, walking away from the camera, on a plain lawn: near crowns first, then lighter ones, then cards. */
function arboretum({ engine, atmosphere, params }: LabContext): (dt: number, t: number) => void {
  const forest = createForest({ engine, scene: engine.scene, quality: engine.quality, atmosphere });
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(900, 900).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: new THREE.Color(0.066, 0.12, 0.03) }));
  lawn.receiveShadow = true;
  engine.scene.add(lawn, forest.group);
  const only = params.get('kind');
  TREE_KINDS.filter((k) => !only || k === only).forEach((k, i, all) => {
    const gap = only ? 15 : 17;
    for (let j = 0; j < (only ? 24 : 8); j++) forest.treeAt(k, only ? Math.floor(j / 4) * 24 : j * 26, ((only ? j % 4 : i) - ((only ? 4 : all.length) - 1) / 2) * gap, 1, { y: 0, tone: k === 'poplar' && j % 2 ? 1.6 : undefined });
  });
  engine.onBeforeRender(() => forest.aim(engine.camera));
  return () => undefined;
}

/** A texture flat to the lens, over sky blue, through the same alpha test the trees use. */
function flat({ engine }: LabContext, map: THREE.Texture, aspect = 1): void {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(aspect, 1), new THREE.MeshBasicMaterial({ map, alphaTest: 0.5, fog: false }));
  const uv = m.geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  m.position.set(0, 100, 0);
  engine.scene.add(m);
  engine.camera.position.set(0, 100, 1.22);
  engine.camera.lookAt(0, 100, 0);
}

/** The valley with the parts other files own, to judge the joins. */
async function neighbours({ engine, atmosphere }: LabContext, v: AlpineValley): Promise<(dt: number, t: number) => void> {
  const ctx = { engine, scene: engine.scene, quality: engine.quality, atmosphere };
  const [{ buildStadium }, { buildLakeVillage }, { createLake }] = await Promise.all([import('../src/world/stadium.ts'), import('../src/world/lake-village.ts'), import('../src/world/water.ts')]);
  const parts: WorldModule[] = [v, buildStadium(ctx), buildLakeVillage(ctx), createLake(ctx)];
  for (const p of parts) if (p !== v) engine.scene.add(p.group);
  return (dt, t) => { for (const p of parts) p.update?.(dt, t, engine.camera); };
}

export default function valley(lab: LabContext): ((dt: number, t: number) => void) | Promise<(dt: number, t: number) => void> {
  const { engine, atmosphere, params } = lab;
  if (params.get('part') === 'sheet') {
    const t = performance.now(), sheet = params.has('meadow') ? drawMeadow(2048, 4) : drawFoliage(params.has('small') ? 1024 : 2048, 4).sheet;
    console.warn(`sheet drawn in ${(performance.now() - t).toFixed(0)} ms`);
    flat(lab, sheet);
    return () => undefined;
  }
  if (params.get('part') === 'pictures') {
    const tiles = bakeTiles(4), shapes = Object.fromEntries(TREE_KINDS.map((k) => [k, treeShape(k, true)])) as Record<TreeKind, THREE.BufferGeometry>;
    const p = takeTreePictures(engine.renderer, shapes, drawFoliage(2048, 4).sheet, tiles, 256, 4);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(8 / 6, 1), new THREE.ShaderMaterial({
      uniforms: { t: { value: (params.has('normals') ? p.normal : p.colour).texture } },
      vertexShader: 'varying vec2 u; void main() { u = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
      fragmentShader: `uniform sampler2D t; varying vec2 u; void main() { vec4 c = texture2D( t, u ); ${params.has('normals') ? '' : 'if ( c.a < 0.5 ) discard; c.rgb *= c.rgb;'} gl_FragColor = vec4( c.rgb, 1.0 ); }`,
    }));
    m.position.set(0, 100, 0);
    engine.scene.add(m);
    engine.camera.position.set(0, 100, 1.22);
    engine.camera.lookAt(0, 100, 0);
    return () => undefined;
  }
  if (params.get('part') === 'trees') return arboretum(lab);
  const t0 = performance.now();
  const v = buildAlpineValley({ engine, scene: engine.scene, quality: engine.quality, atmosphere });
  console[params.has('time') ? 'warn' : 'info'](`valley built in ${(performance.now() - t0).toFixed(0)} ms: ${v.forest.count()} trees, ${v.blockers.length} blockers`);
  if (params.has('cycle')) {
    // what is built and thrown away must leave nothing behind on the graphics card
    const mem = engine.renderer.info.memory, seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      const w = buildAlpineValley({ engine, scene: engine.scene, quality: engine.quality, atmosphere });
      engine.scene.add(w.group); engine.render(1 / 30); seen.push(`up ${mem.geometries}/${mem.textures}`);
      engine.scene.remove(w.group); w.dispose(); engine.render(1 / 30); seen.push(`down ${mem.geometries}/${mem.textures}`);
    }
    console.warn(`geometries/textures: ${seen.join(', ')}`);
  }
  engine.scene.add(v.group);
  if (params.has('real')) return neighbours(lab, v);
  if (!params.has('bare')) standIns(engine.scene);
  lake(engine.scene);
  engine.scene.traverse((o) => { if (o instanceof THREE.Mesh && !v.group.getObjectById(o.id) && o.material instanceof THREE.MeshLambertMaterial) o.receiveShadow = true; });
  return (dt, t) => v.update?.(dt, t, engine.camera);
}
