// The whole place: light, valley, ground, lake, village and the people watching, built piece by piece behind the
// loading screen and then kept in step by one call a frame.
import * as THREE from 'three';
import { nextFrame } from '../core/dom.ts';
import type { Engine } from '../core/engine.ts';
import type { TimeOfDay } from '../physics/conditions.ts';
import { buildAlpineValley } from './alpine-valley.ts';
import { Atmosphere } from './atmosphere.ts';
import { buildLakeVillage } from './lake-village.ts';
import { FIELD, laneDistance, ovalK } from './site-plan.ts';
import { buildStadium } from './stadium.ts';
import type { StadiumModule } from './stadium.ts';
import type { Blocker, CrowdModule, Floor, PointOfInterest, WorldContext, WorldModule } from './types.ts';
import { createAir } from './air.ts';
import { createBirds } from './birds.ts';
import { buildCrowd } from './crowd.ts';
import { createGroundFx } from './ground-fx.ts';
import type { GroundFx } from './ground-fx.ts';
import { createLake } from './water.ts';
import { createWeather } from './weather.ts';
import type { Weather, WeatherKind } from './weather.ts';

export type Underfoot = 'grass' | 'gravel' | 'stone' | 'wood' | 'pitch';
type Report = (share: number, doing: string) => void;

export class World {
  readonly engine: Engine;
  readonly atmosphere: Atmosphere;
  stadium!: StadiumModule; fx!: GroundFx; weather!: Weather; crowd: CrowdModule | null = null;
  readonly modules: WorldModule[] = [];
  readonly blockers: Blocker[] = [];
  readonly floors: Floor[] = [];
  readonly places: PointOfInterest[] = [];
  time = 0;

  constructor(engine: Engine, draft: boolean) { this.engine = engine; this.atmosphere = new Atmosphere(engine, draft); }

  /** Builds everything, handing the browser a frame between the pieces so the page never seems stuck. */
  async build(tod: TimeOfDay, report: Report, without: ReadonlySet<string> = new Set()): Promise<void> {
    const e = this.engine, ctx: WorldContext = { engine: e, scene: e.scene, quality: e.quality, atmosphere: this.atmosphere };
    const step = async (share: number, doing: string, make: () => WorldModule | null): Promise<void> => {
      report(share, doing);
      await nextFrame();
      const m = make();
      if (m) this.add(m);
    };
    await step(0.02, 'Waiting for the light', () => { this.atmosphere.set(tod); return null; });
    let valley: ReturnType<typeof buildAlpineValley> | null = null;
    if (!without.has('valley')) await step(0.14, 'Raising the mountains', () => (valley = buildAlpineValley(ctx)));
    await step(0.36, 'Rolling the pitch', () => (this.stadium = buildStadium(ctx)));
    if (!without.has('lake')) await step(0.52, 'Filling the lake', () => createLake(ctx));
    if (!without.has('village')) await step(0.58, 'Opening the village', () => buildLakeVillage(ctx));
    if (!without.has('crowd')) { report(0.66, 'Letting the people in'); await nextFrame(); this.add((this.crowd = await buildCrowd(ctx, this.stadium))); }
    await step(0.7, 'Looking at the sky', () => (this.fx = createGroundFx(ctx)));
    if (!without.has('birds')) this.add(createBirds(ctx));
    if (!without.has('air')) this.add(createAir(ctx, (valley as ReturnType<typeof buildAlpineValley> | null)?.forest));
    this.add((this.weather = createWeather(ctx)));
    report(0.72, 'Finding the players');
    await nextFrame();
  }
  add(m: WorldModule): void {
    this.modules.push(m);
    if (!m.group.parent) this.engine.scene.add(m.group);
    if (m.blockers) this.blockers.push(...m.blockers);
    if (m.floors) this.floors.push(...m.floors);
    if (m.places) this.places.push(...m.places);
  }

  setTime(t: TimeOfDay, sky: WeatherKind = 'fair', amount = 0.7): void { if (t !== this.atmosphere.current) this.atmosphere.set(t); this.weather.jump(sky, amount); }

  update(dt: number): void { this.time += dt; for (const m of this.modules) m.update?.(dt, this.time, this.engine.camera); }

  /** Height of the ground, or of what the ground staff have built up on it. */
  ground(x: number, z: number): number { return this.stadium.groundHeight(x, z); }

  /** What a pair of feet at height `y` stands on: the highest floor within a step of them, or the ground. */
  footing(x: number, z: number, y: number, out: Footing): Footing {
    out.y = this.ground(x, z); out.on = this.surface(x, z); out.floor = null;
    for (const f of this.floors) {
      const dx = x - f.x, dz = z - f.z;
      if (Math.abs(dx) > f.hx + f.hz || Math.abs(dz) > f.hx + f.hz) continue;
      const c = Math.cos(f.yaw), s = Math.sin(f.yaw), u = dx * c - dz * s, v = dx * s + dz * c;
      if (Math.abs(u) > f.hx || Math.abs(v) > f.hz) continue;
      const h = f.y2 === undefined ? f.y : f.y + ((f.y2 - f.y) * (u + f.hx)) / (2 * f.hx);
      if (h > out.y - 0.02 && h < y + STEP_UP) { out.y = h; out.on = 'wood'; out.floor = f; }
    }
    return out;
  }
  private surface(x: number, z: number): Underfoot {
    if (Math.abs(z) < 1.6 && x > -2 && x < FIELD.pitchLength + 2) return 'pitch';
    return ovalK(x, z, FIELD.fence) > 1 && laneDistance(x, z) < 1.5 ? 'gravel' : 'grass';
  }

  dispose(): void { for (const m of this.modules) m.dispose(); this.modules.length = 0; }
}

export interface Footing { y: number; on: Underfoot; floor: Floor | null }
/** How high a step one takes without noticing. */
export const STEP_UP = 0.46;

/** Pushes a round walker out of every wall. Returns true when something was in the way. */
export function keepOut(blockers: readonly Blocker[], p: THREE.Vector3, radius: number, height: number): boolean {
  let hit = false;
  for (const b of blockers) {
    if (p.y + height < b.y0 || p.y + STEP_UP > b.y1) continue;
    const dx = p.x - b.x, dz = p.z - b.z, R = b.hx + b.hz + radius;
    if (Math.abs(dx) > R || Math.abs(dz) > R) continue;
    const c = Math.cos(b.yaw), s = Math.sin(b.yaw), u = dx * c - dz * s, v = dx * s + dz * c;
    const nu = Math.max(-b.hx, Math.min(b.hx, u)), nv = Math.max(-b.hz, Math.min(b.hz, v)), ox = u - nu, oz = v - nv, d = Math.hypot(ox, oz);
    if (d >= radius) continue;
    let mu = u, mv = v;
    if (d > 1e-5) { mu = nu + (ox / d) * radius; mv = nv + (oz / d) * radius; }
    // right inside: out by the nearest side
    else if (b.hx - Math.abs(u) < b.hz - Math.abs(v)) mu = Math.sign(u || 1) * (b.hx + radius); else mv = Math.sign(v || 1) * (b.hz + radius);
    p.x = b.x + mu * c + mv * s; p.z = b.z - mu * s + mv * c;
    hit = true;
  }
  return hit;
}
