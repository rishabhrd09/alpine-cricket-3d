import type * as THREE from 'three';
import type { Engine } from '../core/engine.ts';
import type { QualityPreset } from '../core/quality.ts';
import type { Atmosphere } from './atmosphere.ts';

/** What a part of the world is given to build itself. */
export interface WorldContext {
  engine: Engine;
  scene: THREE.Scene;
  quality: QualityPreset;
  atmosphere: Atmosphere;
}

/** A solid the free-roam walker cannot enter: an oriented box in plan with a height range. */
export interface Blocker { x: number; z: number; hx: number; hz: number; yaw: number; y0: number; y1: number }
/** A floor above the terrain (decks, bridges, verandahs, steps): an oriented rectangle, optionally sloping along local x. */
export interface Floor { x: number; z: number; hx: number; hz: number; yaw: number; y: number; /** height at local +x end when sloping */ y2?: number }
/** Something with a name and a note for free-roam (press E). */
export interface PointOfInterest { x: number; y: number; z: number; r: number; name: string; note: string }

/** A part of the world: added to the scene by its builder, advanced once per frame. */
export interface WorldModule {
  group: THREE.Group;
  update?(dt: number, time: number, camera: THREE.PerspectiveCamera): void;
  blockers?: Blocker[];
  floors?: Floor[];
  places?: PointOfInterest[];
  dispose(): void;
}

/** The people watching. */
export interface CrowdModule extends WorldModule {
  /** how many there are */ count: number;
  /** A mood that passes by itself: hands together, up on their feet, or hands to the head. `level` is the share who join in. */
  react(kind: 'clap' | 'cheer' | 'gasp', level: number): void;
  /** The point heads turn to, in the scene. Cheap: call it every frame. */
  watch(x: number, y: number, z: number): void;
}
