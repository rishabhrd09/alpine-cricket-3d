// The village on the lake: nine cottages, a cafe, the boathouse and its jetty, boats that ride the waves of water.ts,
// the promenade, the lanes and the footbridge. This file only decides what is built and keeps it in step.
import * as THREE from 'three';
import { COTTAGES } from './site-plan.ts';
import type { WorldContext, WorldModule } from './types.ts';
import { MIRROR_LAYER } from './water.ts';
import { plantAtlas, signAtlas } from './village-atlas.ts';
import { bakery, beech, lakeView, schistHouse, tussock } from './village-burnside.ts';
import { cafe } from './village-cafe.ts';
import { Fleet, Gulls } from './village-fleet.ts';
import { LampField, LampGlow, Smoke } from './village-fx.ts';
import { gardens } from './village-gardens.ts';
import { Kit } from './village-kit.ts';
import { ferryman, kowhai, postOffice, rata } from './village-lakeside.ts';
import { trimMaterial, villageLight, villageMaterials } from './village-materials.ts';
import { footbridge, honestyBox, lanes, plankBridge, promenade, signpost } from './village-shore.ts';
import { streamWater } from './village-stream.ts';
import { boathouse, jetty } from './village-waterside.ts';

const LEVEL = { low: 0, medium: 1, high: 2, ultra: 3 } as const;

export function buildLakeVillage(ctx: WorldContext): WorldModule {
  const { engine, quality, atmosphere } = ctx, group = new THREE.Group(), level = LEVEL[quality.name];
  group.name = 'lake-village';
  const { light, update: relight } = villageLight(atmosphere, engine.shadows.lights[0]);
  const plants = plantAtlas(quality.anisotropy), signs = signAtlas(quality.anisotropy), mats = villageMaterials(light, plants, signs), field = new LampField(light);
  const k = new Kit(level);

  k.zone('quay', true); boathouse(k); jetty(k);
  k.zone('cafe'); cafe(k);
  k.zone('shore'); [rata, postOffice, kowhai, ferryman].forEach((f, i) => f(k, COTTAGES[i]));
  k.zone('hill'); [schistHouse, tussock, bakery, beech, lakeView].forEach((f, i) => f(k, COTTAGES[i + 4]));
  promenade(k); lanes(k); footbridge(k); plankBridge(k); signpost(k); honestyBox(k); gardens(k);

  field.fill(k.lamps);
  for (const m of new Set(Object.values(mats.set))) if (m !== mats.set.glass && m !== mats.set.lamp) field.light(m);
  const meshes = k.finish(group, mats.set, { range: [32, 48, 80, 130][level], lights: engine.shadows.lights, mirror: MIRROR_LAYER });

  const fleet = new Fleet(level, quality.waterLife, field.light(trimMaterial())), gulls = quality.waterLife ? new Gulls(9) : null;
  const glow = new LampGlow(field, k.lamps, level > 0), smoke = new Smoke(light, k.smokes, fleet.funnel, [6, 9, 14, 20][level]), burn = streamWater();
  fleet.mesh.layers.enable(MIRROR_LAYER);
  group.add(fleet.mesh, glow.group, smoke.mesh, burn);
  if (gulls) group.add(gulls.mesh);
  k.places.push({ x: fleet.launchAt.x, y: fleet.launchAt.y + 1.4, z: fleet.launchAt.z, r: 3.4, name: 'The launch Earnscleugh', note: 'Burns three sacks of larch a day and blows for the start of play. The captain umpires on Sundays.' });

  let dead = false;
  relight();
  atmosphere.onChange(() => { if (!dead) relight(); });
  return {
    group, blockers: k.blockers, floors: k.floors, places: k.places,
    update(dt, time, camera) { meshes.update(camera); fleet.update(dt, time); gulls?.update(time); glow.update(); },
    dispose() {
      dead = true;
      for (const o of [meshes, fleet, gulls, glow, smoke, field, plants, signs, ...mats.owned]) o?.dispose();
      burn.geometry.dispose(); (burn.material as THREE.Material).dispose();
      group.clear();
    },
  };
}
