// The alpine valley: the land from the back of the embankment to the snow, with its bush, its meadow and its shore.
// This file only puts the parts together and keeps them in step with the light.
import * as THREE from 'three';
import type { QualityName } from '../core/quality.ts';
import { ovalDistance } from './site-plan.ts';
import { landHeight, shoreDistance } from './terrain-height.ts';
import type { Blocker, PointOfInterest, WorldContext, WorldModule } from './types.ts';
import { wayDistance } from './valley-ways.ts';
import { bakeRelief, bakeSun } from './relief.ts';
import { ArcView, doubledIndex } from './valley-arc.ts';
import { createMeadow } from './meadow.ts';
import { createForest, type Forest } from './trees.ts';
import { bakeNearMaps, litterUnderTrees, nearMaterial, reliefMaps, reliefMaterial } from './valley-ground.ts';
import { buildNearMesh, buildReliefMesh, sampleNear, type LandMesh } from './valley-mesh.ts';
import { plantValley } from './valley-planting.ts';
import { bakeTiles } from './valley-tiles.ts';

/** Mesh budgets: near tolerance (m), compass columns, relief tolerance (radians). */
const DETAIL: Record<QualityName, readonly [number, number, number]> = {
  low: [0.1, 1024, 0.0036], medium: [0.06, 1024, 0.002], high: [0.045, 2048, 0.0013], ultra: [0.03, 2048, 0.0008],
};
const SECTORS = 48;

function nearMesh(land: LandMesh, material: THREE.Material): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(land.position, 3));
  g.setIndex(new THREE.BufferAttribute(land.parts[0], 1));
  const m = new THREE.Mesh(g, material);
  m.name = 'valley-near';
  m.receiveShadow = true;
  return m;
}

function farMesh(land: LandMesh, material: THREE.Material): THREE.Mesh {
  const g = new THREE.BufferGeometry(), view = new ArcView(land.parts.length), p = land.position;
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  land.parts.forEach((index, i) => { for (const q of index) view.grow(i, p[q * 3], p[q * 3 + 1], p[q * 3 + 1], p[q * 3 + 2]); });
  view.close();
  g.setIndex(doubledIndex(land.parts, view));
  const m = new THREE.Mesh(g, material);
  m.name = 'valley-relief';
  view.attach(m);
  return m;
}

export interface AlpineValley extends WorldModule {
  /** Other parts of the world may plant a few trees of their own: `valley.forest.treeAt('beech', x, z, 0.8)`. */
  forest: Forest;
  blockers: Blocker[];
  places: PointOfInterest[];
}

/** Where people stroll: along the lanes, round the back of the bank and by the water. Deeper in the bush nobody minds walking through a trunk. */
const strolled = (x: number, z: number): boolean => Math.hypot(x, z) < 260 && (wayDistance(x, z) < 12 || ovalDistance(x, z) < 48 || shoreDistance(x, z) < 12);

const PLACES: readonly (readonly [number, number, number, string, string])[] = [
  [-28, 86, 7, 'Lupin Drift', 'Russell lupins. The seed came in one biscuit tin in 1949; the lake has done the rest.'],
  [-84, 55, 7, 'The Old Willows', 'Best shade on the south side, and the best place to lose a ball.'],
  [122, 55, 7, 'Poplar Row', 'Planted by the 1931 eleven, one each. Most of them took.'],
];

export function buildAlpineValley(ctx: WorldContext): AlpineValley {
  const { engine, quality: q, atmosphere } = ctx;
  const group = new THREE.Group();
  group.name = 'alpine-valley';
  const [nearTol, columns, farTol] = DETAIL[q.name];

  const relief = bakeRelief(q.reliefSize), grid = sampleNear();
  const sun = bakeSun(relief, atmosphere.sunDir);
  const tiles = bakeTiles(q.anisotropy), maps = reliefMaps(relief, sun, q.anisotropy), near = bakeNearMaps(grid, q.anisotropy);
  const ground = nearMaterial(q, tiles, near, maps), mountain = reliefMaterial(q, tiles, relief, maps);

  const here = nearMesh(buildNearMesh(grid, nearTol), ground);
  const yonder = farMesh(buildReliefMesh(relief, columns, farTol, SECTORS), mountain);
  group.add(here, yonder);

  const forest = createForest(ctx, { tiles, sun: maps.sun });
  plantValley(forest, relief, q);
  litterUnderTrees(near, forest.near());
  const meadow = createMeadow(ctx, tiles, near, maps);
  group.add(forest.group, meadow.group);

  let gone = false;
  engine.onBeforeRender(() => {
    if (gone) return;
    forest.aim(engine.camera);
    meadow.aim(engine.camera);
  });

  atmosphere.onChange(() => {
    if (gone || atmosphere.flood > 0) return;         // no sun to cast a shadow with
    bakeSun(relief, atmosphere.sunDir, sun);
    maps.sun.needsUpdate = true;
  });

  return {
    group,
    forest,
    blockers: [...forest.trunks(strolled), ...meadow.blockers],
    places: PLACES.map(([x, z, r, name, note]) => ({ x, y: landHeight(x, z), z, r, name, note })),
    dispose(): void {
      gone = true;
      forest.dispose(); meadow.dispose();
      here.geometry.dispose(); yonder.geometry.dispose();
      ground.dispose(); mountain.dispose();
      tiles.dispose(); maps.dispose(); near.dispose();
      group.clear();
    },
  };
}
