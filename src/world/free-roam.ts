// On foot in the valley: walk or jog anywhere there is ground or a floor, look about, and read what is worth reading.
import * as THREE from 'three';
import { clamp, damp, wrapAngle } from '../core/math.ts';
import type { Input } from '../core/input.ts';
import { LAKE } from './site-plan.ts';
import { shoreDistance } from './terrain-height.ts';
import { STEP_UP, keepOut } from './world.ts';
import type { Footing, Underfoot, World } from './world.ts';
import type { PointOfInterest } from './types.ts';

const EYES = 1.68, GIRTH = 0.3, WALK = 1.75, JOG = 4.3, LIMIT = { x0: -210, x1: 300, z0: -190, z1: 260 };

export class FreeRoam {
  readonly position = new THREE.Vector3();
  yaw = 0; pitch = 0;
  /** what is in front of the walker, if it has a name */ place: PointOfInterest | null = null;
  onStep: ((on: Underfoot, at: THREE.Vector3, hard: number) => void) | null = null;
  private readonly world: World;
  private readonly vel = new THREE.Vector2();
  private readonly foot: Footing = { y: 0, on: 'grass', floor: null };
  private readonly was = new THREE.Vector3();
  private stride = 0; private bob = 0; private fall = 0; private eyes = 0; private looked = 0;
  private spots: PointOfInterest[] = [];

  constructor(world: World) { this.world = world; }

  /** Puts the walker down somewhere, looking at a point. */
  enter(x: number, z: number, lookX: number, lookZ: number): void {
    this.position.set(x, this.world.footing(x, z, 50, this.foot).y, z);
    this.eyes = this.position.y + EYES; this.vel.set(0, 0); this.fall = 0; this.pitch = -0.02;
    this.yaw = Math.atan2(-(lookX - x), -(lookZ - z));
    this.spots = this.world.places;
  }

  update(dt: number, input: Input, camera: THREE.PerspectiveCamera): void {
    // looking: the held pointer, a drag, or the right stick
    if (input.locked || input.buttons) { const k = input.locked ? 0.0022 : 0.0042, s = input.locked ? 1 : -1; this.yaw -= input.dx * k * s; this.pitch -= input.dy * k * s; }
    this.yaw -= input.rx * Math.abs(input.rx) * 2.7 * dt; this.pitch += input.ry * Math.abs(input.ry) * 1.7 * dt;
    this.yaw = wrapAngle(this.yaw + input.axis(['ArrowRight'], ['ArrowLeft']) * 1.6 * dt); this.pitch = clamp(this.pitch, -1.35, 1.35);
    // walking
    let f = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']) + input.ly, r = input.axis(['KeyA'], ['KeyD']) + input.lx;
    const l = Math.hypot(f, r); if (l > 1) { f /= l; r /= l; }
    const pace = input.is('ShiftLeft', 'ShiftRight') || input.lt > 0.4 || input.padHeld('LS') ? JOG : WALK, sy = Math.sin(this.yaw), cy = Math.cos(this.yaw), P = this.position;
    const wx = (-sy * f + cy * r) * pace, wz = (-cy * f - sy * r) * pace;
    this.vel.set(damp(this.vel.x, wx, 9, dt), damp(this.vel.y, wz, 9, dt));
    this.was.copy(P);
    const steps = Math.max(1, Math.ceil((this.vel.length() * dt) / 0.12));
    for (let i = 0; i < steps; i++) {
      const x0 = P.x, z0 = P.z;
      P.x = clamp(P.x + (this.vel.x * dt) / steps, LIMIT.x0, LIMIT.x1); P.z = clamp(P.z + (this.vel.y * dt) / steps, LIMIT.z0, LIMIT.z1);
      keepOut(this.world.blockers, P, GIRTH, EYES);
      const g = this.world.footing(P.x, P.z, P.y, this.foot), wet = !g.floor && g.y < LAKE.y - 0.32 && shoreDistance(P.x, P.z) < 4, dx = P.x - x0, dz = P.z - z0;
      // too steep to walk up, or too deep to wade
      if (wet || (g.y - P.y > STEP_UP && !g.floor) || (!g.floor && g.y - P.y > 1.1 * Math.hypot(dx, dz) + 0.05)) { P.x = x0; P.z = z0; this.vel.multiplyScalar(0.5); this.world.footing(x0, z0, P.y, this.foot); }
      // down: off a step at once, off an edge with a drop
      if (this.foot.y >= P.y - 0.3) { P.y = this.foot.y; this.fall = 0; } else { this.fall += (9.81 * dt) / steps; P.y = Math.max(this.foot.y, P.y - (this.fall * dt) / steps); }
    }
    const went = Math.hypot(P.x - this.was.x, P.z - this.was.z), speed = went / Math.max(1e-4, dt), jog = speed > 2.7;
    this.bob = damp(this.bob, clamp(speed / 2.4, 0, 1.25), 7, dt);
    const before = this.stride;
    this.stride += went / (jog ? 1.28 : 0.76);
    if (Math.floor(this.stride) !== Math.floor(before) && speed > 0.4) this.onStep?.(this.foot.on, P, jog ? 1.35 : 0.8);
    // eyes ride smoothly over steps and kerbs
    this.eyes = Math.abs(P.y + EYES - this.eyes) > 1.2 ? P.y + EYES : damp(this.eyes, P.y + EYES, 14, dt);
    const s = this.stride * Math.PI, a = this.bob * (jog ? 1.5 : 1);
    camera.position.set(P.x + cy * Math.sin(s) * 0.012 * a, this.eyes - Math.abs(Math.sin(s)) * 0.026 * a + 0.013 * a, P.z - sy * Math.sin(s) * 0.012 * a);
    camera.rotation.set(this.pitch, this.yaw, Math.sin(s) * 0.0022 * a, 'YXZ');
    if (camera.fov !== 62 || camera.near !== 0.08) { camera.fov = 62; camera.near = 0.08; camera.updateProjectionMatrix(); }
    if ((this.looked -= dt) <= 0) { this.looked = 0.15; this.place = this.look(); }
  }

  /** The nearest named thing within reach and more or less in view. */
  private look(): PointOfInterest | null {
    const P = this.position, fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    let best: PointOfInterest | null = null, score = Infinity;
    for (const p of this.spots) {
      const dx = p.x - P.x, dz = p.z - P.z, d = Math.hypot(dx, dz);
      if (d > p.r || Math.abs(p.y - P.y - 1) > 4.5) continue;
      const facing = d < 0.8 ? 1 : (dx * fx + dz * fz) / d;
      if (facing < 0.25 && d > 1.6) continue;
      const v = d * (1.6 - facing); if (v < score) { score = v; best = p; }
    }
    return best;
  }
  get surface(): Underfoot { return this.foot.on; }
}
