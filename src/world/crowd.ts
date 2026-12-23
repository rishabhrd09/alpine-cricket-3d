// The people watching: a few hundred spectators round the ground, each with a body, clothes and habits of their own, who
// follow the ball with their heads, chat and drink their tea between deliveries, and get up for a six.
//
// The processor's share is small: it notes where the ball is and what has happened, sorts people by distance into two
// levels of detail and sets a few uniforms. Bones, clothes and moods live in textures and shaders (crowd-material.ts).
import * as THREE from 'three';
import type { QualityName } from '../core/quality.ts';
import { bakeClips } from './crowd-clips.ts';
import { EVENTS, PosePass, crowdDrawing } from './crowd-material.ts';
import { loadCrowdPack } from './crowd-pack.ts';
import { Wardrobe, gather } from './crowd-people.ts';
import { crowdProps } from './crowd-props.ts';
import { FIELD } from './site-plan.ts';
import type { Seat } from './stadium-seats.ts';
import type { Blocker, CrowdModule, WorldContext } from './types.ts';

interface Budget {
  people: number; /** how many may be drawn in full at once */ near: number;
  /** within how many metres, through a 45 degree lens; and up to where the light mesh is used before the lightest */ reach: number; middle: number;
  picture: 512 | 1024;
}
const BUDGET: Record<QualityName, Budget> = {
  low: { people: 120, near: 3, reach: 6.5, middle: 17, picture: 512 }, medium: { people: 220, near: 6, reach: 9, middle: 24, picture: 512 },
  high: { people: 320, near: 18, reach: 14, middle: 40, picture: 1024 }, ultra: { people: 440, near: 36, reach: 22, middle: 65, picture: 1024 },
};
/** Spare places in the full lists, for the moment before the reach has settled. */
const SPARE = 6;
/** Everything of a stadium the crowd needs to know. */
export interface CrowdGround { seats: readonly Seat[]; blockers?: Blocker[] }
export interface CrowdOptions { /** instead of the number for the quality tier */ people?: number }

export async function buildCrowd(ctx: WorldContext, stadium: CrowdGround, opts: CrowdOptions = {}): Promise<CrowdModule> {
  const { engine, quality, atmosphere } = ctx, budget = BUDGET[quality.name], group = new THREE.Group();
  group.name = 'crowd'; group.matrixAutoUpdate = false;
  const { pack, pictures } = await loadCrowdPack(budget.picture, quality.anisotropy);
  const clips = await bakeClips(pack, () => new Promise((r) => setTimeout(r, 0)));
  const people = gather(stadium.seats, stadium.blockers ?? [], opts.people ?? budget.people), N = people.length;
  group.userData.people = people;   // for the lab, which wants to walk up to somebody
  const wardrobe = new Wardrobe(people, pack, clips);
  wardrobe.dress(atmosphere.current);
  const poses = new PosePass(pack, clips, wardrobe.texture, N);
  const drawing = crowdDrawing(pack, pictures, poses, wardrobe.texture, { near: Math.min(N, budget.near + SPARE), all: N });
  const lists = [drawing.near, drawing.far, drawing.mini, drawing.farShade, drawing.miniShade].flat();
  for (const l of lists) group.add(l.mesh);
  const props = crowdProps(people, quality.picnicProps, quality.name === 'low' ? 0.5 : quality.name === 'medium' ? 0.8 : 1);
  group.add(props.group);
  props.dress(atmosphere.current);
  let alive = true;
  atmosphere.onChange((t) => { if (alive) { wardrobe.dress(t); props.dress(t); } });

  // plain arrays, so that sorting people by distance allocates nothing
  const px = new Float32Array(N), py = new Float32Array(N), pz = new Float32Array(N), level = new Uint8Array(N), bucket = new Uint8Array(N);
  people.forEach((p, i) => { px[i] = p.x; py[i] = p.y + 0.7; pz[i] = p.z; });
  const planes = Array.from({ length: 6 }, () => new THREE.Plane()), frustum = new THREE.Frustum(...planes), mvp = new THREE.Matrix4(), ball = new THREE.Vector3(0, 1, 0), quick = new THREE.Vector3(0, 1, 0), usual = new THREE.Vector3(0, 1, 0), slow = new THREE.Vector3(0, 1, 0);
  let reach = budget.reach, now = 0, next = 0, lastKind = '', lastAt = -10, lastLevel = 0, gaze = 1, still = 0;
  const { uEvents, uBall, uTime } = poses.uniforms;

  // Shadow maps are nested squares round the action. People are listed by the smallest map they fall into, so that each map
  // draws only the head of the list; the finest map gets the better mesh, the wide ones the lightest.
  const lights = engine.shadows.lights, maps = lights.length, upTo = Array.from({ length: 2 }, () => new Uint16Array(maps + 1)), close = new Uint16Array(pack.outfits.length);
  let nested = true;
  const shadeCount = (camera: THREE.Camera, sex: number, light: boolean): number => {
    let k = 0; while (k < maps - 1 && lights[k].shadow.camera !== camera) k++;
    const fine = maps > 1 && nested && k === 0;
    return light ? (fine ? 0 : nested ? upTo[sex][k] : upTo[sex][maps - 1]) : fine ? 1 : 0;
  };
  drawing.miniShade.forEach((l, sex) => { l.mesh.onBeforeShadow = (_r, _o, _c, shadowCamera) => { (l.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = shadeCount(shadowCamera, sex, true); }; });
  drawing.farShade.forEach((l, o) => { l.mesh.onBeforeShadow = (_r, _o, _c, shadowCamera) => { (l.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = shadeCount(shadowCamera, 0, false) ? close[o] : 0; }; });
  props.matters = (camera) => maps < 2 || !nested || camera !== lights[0].shadow.camera || drawing.miniShade[0].count + drawing.miniShade[1].count > 0 && upTo[0][0] + upTo[1][0] > 0;
  const inMap = (k: number, i: number): boolean => {
    const c = lights[k].shadow.camera, e = c.matrixWorldInverse.elements, x = px[i], y = py[i], z = pz[i];
    return Math.abs(e[0] * x + e[4] * y + e[8] * z + e[12]) < c.right + 2 && Math.abs(e[1] * x + e[5] * y + e[9] * z + e[13]) < c.top + 3;
  };

  const sort = (camera: THREE.PerspectiveCamera): void => {
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(mvp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const lens = Math.tan((camera.fov * Math.PI) / 360) / 0.4142, e = camera.position;
    for (const l of lists) l.count = 0;
    let full = 0;
    nested = maps < 2 || lights[maps - 1].shadow.camera.right > lights[0].shadow.camera.right * 1.5;
    for (let i = 0; i < N; i++) {
      const p = people[i], dx = px[i] - e.x, dy = py[i] - e.y, dz = pz[i] - e.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) * lens;
      let inside = 1e9;
      for (let k = 0; k < 6; k++) { const q = frustum.planes[k], s = q.normal.x * px[i] + q.normal.y * py[i] + q.normal.z * pz[i] + q.constant; if (s < inside) inside = s; }
      // somebody just out of the picture may still throw a shadow into it
      bucket[i] = 255;
      if (inside > -26) for (let k = 0; k < maps; k++) if (inMap(k, i)) { bucket[i] = k; break; }
      if (inside < -1.5) { level[i] = 2; continue; }
      const was = level[i], v = d < reach * (was === 0 ? 1.12 : 1) && full < budget.near + SPARE ? 0 : d < budget.middle * (was < 2 ? 1.08 : 1) ? 1 : 2, l = v === 0 ? drawing.near[p.outfit] : v === 1 ? drawing.far[p.outfit] : drawing.mini[p.woman ? 1 : 0];
      level[i] = v; l.list[l.count++] = i; if (v === 0) full++;
    }
    for (let k = 0; k < maps; k++) {
      for (let i = 0; i < N; i++) if (bucket[i] === k) {
        const l = drawing.miniShade[people[i].woman ? 1 : 0]; l.list[l.count++] = i;
        if (k === 0) { const f = drawing.farShade[people[i].outfit]; f.list[f.count++] = i; }
      }
      for (let s = 0; s < 2; s++) upTo[s][k] = drawing.miniShade[s].count;
    }
    for (let o = 0; o < close.length; o++) close[o] = drawing.farShade[o].count;
    // the reach settles where the budget is used but not overrun
    if (full > budget.near) reach *= 0.94; else if (reach < budget.reach) reach = Math.min(budget.reach, reach * 1.01);
    for (const l of lists) { l.mesh.visible = l.count > 0; l.who.needsUpdate = l.count > 0; if (!l.mesh.castShadow) (l.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = l.count; }
  };
  poses.run(engine.renderer);

  return {
    group, count: N,
    react(kind, level) {
      // hands already together go on clapping; only something bigger breaks in
      if (now - lastAt < 1.2 && kind === lastKind && level <= lastLevel + 0.15) return;
      if (kind === 'clap' && lastKind === 'cheer' && now - lastAt < 3) return;
      uEvents.value[next].set(now, kind === 'clap' ? 0 : kind === 'cheer' ? 1 : 2, Math.min(1, Math.max(0.05, level)), Math.atan2(ball.z - FIELD.cz, ball.x - FIELD.cx));
      next = (next + 1) % EVENTS; lastKind = kind; lastAt = now; lastLevel = level;
    },
    watch(x, y, z) { if (Math.abs(x - ball.x) + Math.abs(z - ball.z) > 0.02) still = 0; ball.set(x, y, z); },
    update(dt, time, camera) {
      now = time; still += dt;
      const a = 1 - Math.exp(-dt * 11), b = 1 - Math.exp(-dt * 6.5), c = 1 - Math.exp(-dt * 3.8);
      quick.lerp(ball, a); usual.lerp(ball, b); slow.lerp(ball, c);
      // with nothing moving out there, eyes wander
      gaze += ((still > 4 ? 0.72 : 1) - gaze) * (1 - Math.exp(-dt * 1.5));
      uBall.value[0].set(quick.x, quick.y, quick.z, gaze); uBall.value[1].set(usual.x, usual.y, usual.z, gaze); uBall.value[2].set(slow.x, slow.y, slow.z, gaze);
      uTime.value = time;
      poses.run(engine.renderer);
      sort(camera);
    },
    dispose() {
      alive = false;
      drawing.dispose(); poses.dispose(); wardrobe.texture.dispose(); clips.frames.dispose(); clips.table.dispose(); pictures.dispose(); props.dispose(); group.removeFromParent();
    },
  };
}
