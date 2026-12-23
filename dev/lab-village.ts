// The lake and the village on a stand-in valley: a plain ground from landHeight(), a ring of ranges to reflect.
//   ?s=village&part=water   lake only          &valley=1   the real terrain and mountains instead of the stand-in
//   &list=1 what it costs   &walk=1 can one get about   &dispose=1 does it give everything back (compare part=land)
import * as THREE from 'three';
import { fbm2, smooth } from '../src/core/math.ts';
import { surface } from '../src/world/materials.ts';
import { buildLakeVillage } from '../src/world/lake-village.ts';
import { COTTAGES, LAKE } from '../src/world/site-plan.ts';
import { landHeight, shoreDistance } from '../src/world/terrain-height.ts';
import { PROMENADE, TRACK, LANE_PATHS, nearest } from '../src/world/village-paths.ts';
import type { WorldContext, WorldModule } from '../src/world/types.ts';
import { createLake } from '../src/world/water.ts';
import type { LabContext } from './lab.ts';

const NEAR = { x0: -220, x1: 420, z0: -110, z1: 300 };

function grid(xs: number[], zs: number[], keep: (x: number, z: number) => boolean, height: (x: number, z: number) => number, colour: (x: number, z: number, h: number, up: number) => THREE.Color): THREE.BufferGeometry {
  const w = xs.length, pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (const z of zs) for (const x of xs) pos.push(x, height(x, z), z);
  for (let j = 0; j + 1 < zs.length; j++) for (let i = 0; i + 1 < w; i++) {
    if (!keep((xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2)) continue;
    const a = j * w + i;
    idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const n = g.getAttribute('normal');
  for (let k = 0; k < pos.length; k += 3) { const c = colour(pos[k], pos[k + 2], pos[k + 1], n.getY(k / 3)); col.push(c.r, c.g, c.b); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
const line = (a: number, b: number, s: number): number[] => { const o: number[] = []; for (let v = a; v <= b + 1e-6; v += s) o.push(v); return o; };

function standIn(scene: THREE.Scene): void {
  const c = new THREE.Color(), grass = new THREE.Color('#5c7d35'), dry = new THREE.Color('#7d8547'), stone = new THREE.Color('#8f897c'), rock = new THREE.Color('#6d6a66'), snow = new THREE.Color('#eef2f7'), pine = new THREE.Color('#2c4227');
  const add = (g: THREE.BufferGeometry, m: THREE.Material, name: string): void => { const k = new THREE.Mesh(g, m); k.name = name; k.receiveShadow = true; scene.add(k); };
  add(grid(line(NEAR.x0, NEAR.x1, 2), line(NEAR.z0, NEAR.z1, 2), (x, z) => shoreDistance(x, z) > 7.4, landHeight, (x, z) => c.copy(grass).lerp(dry, fbm2(x * 0.05, z * 0.05, 3, 5) * 0.9)), surface('plain'), 'lab-ground');
  add(grid(line(NEAR.x0, NEAR.x1, 1), line(20, NEAR.z1, 1), (x, z) => { const s = shoreDistance(x, z); return s <= 8.4 && s > -60; }, landHeight,
    (x, z) => { const s = shoreDistance(x, z); return c.copy(stone).multiplyScalar(0.85 + 0.3 * fbm2(x * 0.2, z * 0.2, 2, 9)).multiplyScalar(s < 0.7 ? 0.62 : 1).lerp(grass, smooth(6.4, 8, s)); }), surface('gravel', { scale: 1.8 }), 'lab-beach');
  // the ranges
  const N = 260, M = 90, xs = [], pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (let i = 0; i <= M; i++) xs.push(230 * Math.pow(8200 / 230, i / M));
  const H = (x: number, z: number): number => {
    const s = shoreDistance(x, z);
    if (x > NEAR.x0 - 40 && x < NEAR.x1 + 40 && z > NEAR.z0 - 40 && z < NEAR.z1 + 40) return Math.min(landHeight(x, z), LAKE.y - 1) - 6;
    if (s < 0) return LAKE.y - Math.min(60, -s * 0.3);
    const r = 1 - Math.abs(fbm2(x * 0.00042 + 9, z * 0.00042 - 4, 5, 3) * 2 - 1), q = 1 - Math.abs(fbm2(x * 0.0016, z * 0.0016, 4, 8) * 2 - 1);
    return LAKE.y + s * 0.012 + smooth(60, 2600, s) * (Math.pow(r, 2.2) * 1700 + 160) * (0.62 + 0.5 * q);
  };
  for (let i = 0; i <= M; i++) for (let j = 0; j < N; j++) { const a = (j / N) * Math.PI * 2; pos.push(Math.cos(a) * xs[i], H(Math.cos(a) * xs[i], Math.sin(a) * xs[i]), Math.sin(a) * xs[i]); }
  for (let i = 0; i < M; i++) for (let j = 0; j < N; j++) { const k = (j + 1) % N, A = i * N + j, B = i * N + k, C = A + N, D = B + N; idx.push(A, B, C, B, D, C); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const n = g.getAttribute('normal');
  for (let k = 0; k < pos.length / 3; k++) {
    const h = pos[k * 3 + 1], up = n.getY(k), w = fbm2(pos[k * 3] * 0.004, pos[k * 3 + 2] * 0.004, 3, 2);
    c.copy(pine).lerp(grass, smooth(0.45, 0.6, w) * smooth(500, 100, h)).lerp(rock, smooth(420, 640, h + w * 200)).lerp(snow, smooth(700, 900, h + w * 260) * smooth(0.5, 0.75, up));
    col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
  m.name = 'lab-ranges';
  m.frustumCulled = false;
  scene.add(m);
}

/** ?list=1: what the village costs, mesh by mesh, and trees standing where people walk. */
function report(v: WorldModule, ms: number, trees: readonly [number, number, number, number][]): void {
  const rows: string[] = [];
  let sum = 0;
  v.group.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; const g = m.geometry, n = Math.round((g.index ? g.index.count : g.getAttribute('position').count) / 3 * ((g as THREE.InstancedBufferGeometry).isInstancedBufferGeometry ? (g as THREE.InstancedBufferGeometry).instanceCount : 1)); if (!m.name.endsWith('shadow')) sum += n; rows.push(`${m.name.replace('village-', '')}:${n}`); });
  console.info(`village built in ${ms} ms, ${sum} tris, blockers ${v.blockers!.length} floors ${v.floors!.length} places ${v.places!.length}: ${rows.join(' ')}`);
  const hit = trees.filter(([x, z]) => Math.min(nearest(PROMENADE, x, z).d - 0.6, nearest(TRACK, x, z).d - 0.3, ...LANE_PATHS.map((p) => nearest(p, x, z).d - 0.4)) < 1.5);
  if (hit.length) console.info(`village trees on paths: ${hit.map((t) => t.map((n) => n.toFixed(1)).join(',')).join(' ')}`);
}

/** ?walk=1: strolls along lines the way free roam does, over the land and the floors, up steps of 45 cm at most. */
function walk(v: WorldModule, name: string, line: readonly (readonly [number, number])[], quiet = false): number {
  let y = landHeight(line[0][0], line[0][1]), worst = 0, gone = 0, where = '';
  const local = (o: { x: number; z: number; yaw: number }, x: number, z: number): [number, number] => { const c = Math.cos(o.yaw), s = Math.sin(o.yaw), dx = x - o.x, dz = z - o.z; return [dx * c - dz * s, dx * s + dz * c]; };
  for (let m = 0; m + 1 < line.length; m++) {
    const [ax, az] = line[m], [bx, bz] = line[m + 1], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / 0.1));
    for (let i = 0; i <= n; i++) {
      const x = ax + ((bx - ax) * i) / n, z = az + ((bz - az) * i) / n;
      let top = landHeight(x, z);
      for (const f of v.floors!) { const [a, b] = local(f, x, z); if (Math.abs(a) > f.hx || Math.abs(b) > f.hz) continue; const h = f.y2 === undefined ? f.y : f.y + (f.y2 - f.y) * ((a / f.hx) * 0.5 + 0.5); if (h < y + 0.45 && h > top) top = h; }
      const b = v.blockers!.find((q) => { const [a, c] = local(q, x, z); return Math.abs(a) < q.hx + 0.25 && Math.abs(c) < q.hz + 0.25 && q.y1 > top + 0.35 && q.y0 < top + 1.6; });
      if (b) { if (!quiet) console.info(`village walk ${name}: BLOCKED ${gone.toFixed(1)} m along at ${x.toFixed(1)},${z.toFixed(1)} y ${top.toFixed(2)} by ${b.hx.toFixed(2)}x${b.hz.toFixed(2)} from ${b.y0.toFixed(1)} to ${b.y1.toFixed(1)}`); return -99; }
      if (Math.abs(top - y) > worst) { worst = Math.abs(top - y); where = `${x.toFixed(1)},${z.toFixed(1)} from ${y.toFixed(2)} to ${top.toFixed(2)}`; }
      y = top; gone += L / n;
    }
  }
  if (!quiet) console.info(`village walk ${name}: ok, ends at ${y.toFixed(2)}, biggest step ${worst.toFixed(2)}${worst > 0.3 ? ` at ${where}` : ''}`);
  return y;
}
function walks(v: WorldModule): void {
  for (const [n, p] of [['promenade', PROMENADE], ['track', TRACK], ['lane a', LANE_PATHS[0]], ['lane b', LANE_PATHS[1]], ['lane c', LANE_PATHS[2]]] as const) walk(v, n, p.map((s) => [s.x, s.z] as const));
  walk(v, 'jetty', [[-31, 82.4], [-30, 92], [-27.4, 113.5]]);
  walk(v, 'footbridge', [[137.7, 68.4], [154.3, 79.6]]);
  walk(v, 'plank bridge', [[120, 100.8], [136, 106]]);
  walk(v, 'cafe', [[30, 90], [30, 82.6]]);
  // straight up to the front wall every quarter metre along it: where does one arrive on the porch?
  for (const [i, c] of COTTAGES.entries()) {
    const at = (u: number, w: number): [number, number] => [c.x + u * Math.cos(c.yaw) + w * Math.sin(c.yaw), c.z - u * Math.sin(c.yaw) + w * Math.cos(c.yaw)], got: string[] = [];
    for (let w = -c.w / 2 + 0.5; w < c.w / 2 - 0.4; w += 0.25) { const y = walk(v, '', [at(c.d / 2 + (i < 4 ? 6.2 : i === 8 ? 8 : 11), w), at(c.d / 2 + (i === 2 ? -0.9 : 0.6), w)], true); if (y > -50) got.push(`${w.toFixed(2)}:${y.toFixed(2)}`); }
    console.info(`village walk ${c.name} (ground ${landHeight(...at(c.d / 2 + 0.6, 0)).toFixed(2)}): ${got.join(' ')}`);
  }
  for (const q of v.places!) { const near = [PROMENADE, TRACK, ...LANE_PATHS].map((p) => ({ p, ...nearest(p, q.x, q.z) })).sort((a, b) => a.d - b.d)[0], s = near.p[near.i]; walk(v, `to "${q.name}"`, [[s.x, s.z], [q.x, q.z]]); }
}

export default async function village({ engine, atmosphere, params, tod }: LabContext): Promise<(dt: number, t: number) => void> {
  const ctx: WorldContext = { engine, scene: engine.scene, quality: engine.quality, atmosphere };
  const parts: WorldModule[] = [];
  const add = (m: WorldModule): void => { engine.scene.add(m.group); parts.push(m); };
  let trees: [number, number, number, number][] = [];
  if (params.has('valley')) {
    const file = import.meta.glob('../src/world/alpine-valley.ts')['../src/world/alpine-valley.ts'];
    const mod = (await file()) as { buildAlpineValley: (c: WorldContext) => WorldModule & { forest: { near(): [number, number, number, number][] } } }, v = mod.buildAlpineValley(ctx);
    trees = v.forest.near();
    add(v);
  } else standIn(engine.scene);
  if (params.get('part') !== 'land') add(createLake(ctx));
  if (params.get('part') !== 'water' && params.get('part') !== 'land') {
    const t0 = performance.now(), v = buildLakeVillage(ctx);
    add(v);
    if (params.has('walk')) walks(v);
    if (params.has('list')) report(v, Math.round(performance.now() - t0), trees);
  }
  // parts have to find out by themselves which light they are built in; &reset=1 tells them again, for comparison
  if (params.has('reset')) atmosphere.set(tod);
  let frame = 0;
  return (dt, t) => {
    for (const p of parts) p.update?.(dt, t, engine.camera);
    if (!params.has('dispose') || ++frame > 12 || frame % 3) return;
    const m = engine.renderer.info.memory;
    console.info(`village memory, frame ${frame}: ${m.geometries} geometries, ${m.textures} textures`);
    // up, down, up and down again: whatever is left over must not grow
    if (frame === 6) { if (params.get('part') !== 'land') { add(createLake(ctx)); add(buildLakeVillage(ctx)); } atmosphere.set(tod); } else for (const p of parts.splice(0)) { engine.scene.remove(p.group); p.dispose(); }
  };
}
