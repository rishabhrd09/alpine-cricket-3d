// The cricket ground: turf, fence, screens, pavilion, stand, scoreboards, lights and everything that stands about,
// assembled into one module.
import * as THREE from 'three';
import { groundHeight } from './stadium-bank.ts';
import { buildBoundary } from './stadium-boundary.ts';
import { buildFlags } from './stadium-cloth.ts';
import { buildEquipment } from './stadium-equipment.ts';
import { buildFloodlights } from './stadium-floodlights.ts';
import { furnishGrounds } from './stadium-grounds.ts';
import { Kit, stadiumMaterials } from './stadium-kit.ts';
import { buildPavilion } from './stadium-pavilion.ts';
import { buildScoreboards, type ScoreboardState } from './stadium-scoreboards.ts';
import { findSeats, type Seat } from './stadium-seats.ts';
import { signAtlas } from './stadium-signs.ts';
import { buildStand } from './stadium-stand.ts';
import { growTufts } from './stadium-tufts.ts';
import { createTurf, type MowPattern, type Turf } from './turf.ts';
import type { Blocker, Floor, PointOfInterest, WorldContext, WorldModule } from './types.ts';

export type { BatterLine, ScoreboardState } from './stadium-scoreboards.ts';
export type { Seat, SeatKind } from './stadium-seats.ts';

export interface StadiumModule extends WorldModule {
  turf: Turf;
  /** Paints both boards. Call it when something has changed, not every frame. */
  scoreboard: { set(state: ScoreboardState): void };
  setPattern(p: MowPattern): void;
  /** White screens for the red ball, black ones for the white ball at night. */
  setSightScreens(dark: boolean): void;
  /** Some seven hundred spectator positions in random order by group: the first N are a fair sample of the ground. */
  seats: Seat[];
  /** Height of what one stands on anywhere at the ground (outfield, bank, terraces, lawn) or of the land beyond it. */
  groundHeight(x: number, z: number): number;
  update(dt: number, time: number, camera: THREE.PerspectiveCamera): void;
  blockers: Blocker[];
  floors: Floor[];
  places: PointOfInterest[];
}

export function buildStadium(ctx: WorldContext): StadiumModule {
  const q = ctx.quality, group = new THREE.Group();
  group.name = 'stadium';
  const atlas = signAtlas(q.name === 'low' ? 1024 : 2048, q.anisotropy), mats = stadiumMaterials(atlas);
  const turf = createTurf(ctx), grounds = new Kit('grounds', mats), house = new Kit('pavilion', mats);
  const boundary = buildBoundary(ctx, grounds, (n) => atlas.uv(n));
  const pavilion = buildPavilion(house, (n) => atlas.uv(n)), stand = buildStand(house);
  const lights = buildFloodlights(new Kit('masts', mats)), boards = buildScoreboards(grounds, mats, q.anisotropy);
  const yard = buildEquipment(grounds), about = furnishGrounds(grounds);
  const flags = buildFlags([...about.flags, ...stand.flags], atlas), tufts = growTufts(q.name);
  const merged = [...grounds.finish(group), ...house.finish(group)];
  group.add(turf.group, boundary.group, pavilion.hands, lights.group, boards.group, yard.nets, flags.mesh, tufts.group);
  // the smallest machines do without the shadows nobody would miss
  if (q.name === 'low') group.traverse((o) => { if (/^(pickets|rope|flags|(grounds|pavilion)-(metal|print|flag))$/.test(o.name)) o.castShadow = false; });

  const blockers = [...boundary.blockers, ...pavilion.blockers, ...stand.blockers, ...lights.blockers, ...boards.blockers, ...yard.blockers, ...about.blockers];
  const taken = (x: number, z: number): boolean => about.blockers.some((b) => Math.abs(x - b.x) < 2 && Math.abs(z - b.z) < 2 && Math.hypot(x - b.x, z - b.z) < Math.max(b.hx, b.hz) + 0.75);
  const seats = findSeats([pavilion.seats, stand.seats, about.seats], taken);

  // the light may have been set before the ground was built
  let live = true;
  const relight = (): void => { if (live) lights.show(ctx.atmosphere.flood); };
  relight();
  ctx.atmosphere.onChange(relight);

  let nextTick = 0;
  return {
    group, turf, blockers, seats, groundHeight, floors: [...pavilion.floors, ...stand.floors],
    places: [...pavilion.places, ...stand.places, ...boards.places, ...yard.places, ...about.places],
    scoreboard: { set: boards.set },
    setPattern: (p) => turf.setPattern(p),
    setSightScreens: boundary.setDark,
    update(_dt, time, camera) {
      tufts.update(camera);
      if (time < nextTick && nextTick - time < 2) return;
      nextTick = time + 1;
      pavilion.tick(new Date());
    },
    dispose() {
      live = false;
      for (const p of [turf, boundary, pavilion, lights, boards, yard, flags, tufts, mats, atlas]) p.dispose();
      for (const m of merged) m.geometry.dispose();
      group.removeFromParent();
    },
  };
}
