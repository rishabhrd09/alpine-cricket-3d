// Sun cascades by day, floodlight shadows by night: up to four orthographic shadow maps centred on the action rather
// than on the camera frustum. A broadcast lens 70 m away with a 15 degree field of view would waste a depth-split
// cascade on empty air; a cricket ground always knows where its action is.
import * as THREE from 'three';
import type { QualityPreset } from './quality.ts';

const RADII: Record<number, number[]> = { 1: [34], 2: [15, 95], 3: [12, 46, 190], 4: [10, 34, 120, 460] };
const FLOOD_RADIUS = 30;

export interface FloodSource { pos: THREE.Vector3; color: THREE.Color; intensity: number }

export class ShadowRig {
  readonly lights: THREE.DirectionalLight[] = [];
  readonly group = new THREE.Group();
  private readonly radii: number[];
  private readonly size: number;
  private readonly dir = new THREE.Vector3(0.4, 0.7, 0.5).normalize();
  private readonly focus = new THREE.Vector3();
  private readonly drawnFocus: THREE.Vector3[] = [];
  private flood: FloodSource[] | null = null;
  private frame = 0;
  /** Forces every cascade to redraw on the next frame (after a time-of-day change or a teleport). */
  dirty = true;
  /** Multiplies the shadow map radii: free roam wants a wider near cascade than the pitch does. */
  spread = 1;

  constructor(q: QualityPreset) {
    this.group.name = 'shadow-rig';
    this.radii = RADII[q.cascades];
    this.size = q.shadowSize;
    for (let i = 0; i < q.cascades; i++) {
      const l = new THREE.DirectionalLight(0xffffff, i === 0 ? 1 : 0);
      l.name = `sun-cascade-${i}`;
      l.castShadow = true;
      const s = l.shadow;
      s.mapSize.set(this.size, this.size);
      s.camera.near = 1;
      s.autoUpdate = false;
      s.needsUpdate = true;
      this.lights.push(l);
      this.drawnFocus.push(new THREE.Vector3(1e9, 0, 0));
      this.group.add(l, l.target);
    }
  }

  setSun(dir: THREE.Vector3, color: THREE.Color, intensity: number): void {
    this.flood = null;
    this.dir.copy(dir).normalize();
    this.lights.forEach((l, i) => {
      l.color.copy(color);
      l.intensity = i === 0 ? intensity : 0;
      l.shadow.intensity = 1;
      const texel = (2 * this.radii[i]) / this.size;
      l.shadow.normalBias = Math.min(0.32, texel * 1.7);
      l.shadow.bias = -0.00006 - texel * 0.0012;
      l.shadow.radius = i === 0 ? 1.7 : 1.3;
    });
    this.dirty = true;
  }

  /** Night: each mast is its own light with its own shadow; fewer shadow maps means fewer, brighter masts. */
  setFlood(sources: FloodSource[]): void {
    this.flood = sources;
    const n = this.lights.length;
    const total = sources.reduce((a, s) => a + s.intensity, 0);
    this.lights.forEach((l, i) => {
      const s = sources[i % sources.length];
      l.color.copy(s.color);
      l.intensity = total / n;
      l.shadow.intensity = 0.92;
      const texel = (2 * FLOOD_RADIUS) / this.size;
      l.shadow.normalBias = texel * 1.8;
      l.shadow.bias = -0.0002;
      l.shadow.radius = 1.8;
    });
    this.dirty = true;
  }

  setFocus(p: THREE.Vector3): void { this.focus.copy(p); }

  update(): void {
    this.frame++;
    for (let i = 0; i < this.lights.length; i++) {
      const night = this.flood !== null;
      const radius = (night ? FLOOD_RADIUS : this.radii[i]) * (i === 0 && !night ? this.spread : 1);
      // far cascades hold mostly still things: redraw them every few frames, or when the action has moved on
      const every = night ? 1 : i <= 1 ? 1 : i === 2 ? 4 : 12;
      const moved = this.drawnFocus[i].distanceToSquared(this.focus) > (radius * 0.12) ** 2;
      if (!this.dirty && every > 1 && !moved && (this.frame + i) % every !== 0) continue;
      const l = this.lights[i];
      if (night) {
        const s = this.flood![i % this.flood!.length];
        this.dir.copy(s.pos).sub(this.focus).normalize();
      }
      this.place(l, radius);
      this.drawnFocus[i].copy(this.focus);
      l.shadow.needsUpdate = true;
    }
    this.dirty = false;
  }

  private place(l: THREE.DirectionalLight, radius: number): void {
    const cam = l.shadow.camera;
    const depth = Math.max(140, radius * 2.6);
    if (cam.right !== radius || cam.far !== depth * 2) {
      cam.left = -radius; cam.right = radius; cam.top = radius; cam.bottom = -radius;
      cam.far = depth * 2;
      cam.updateProjectionMatrix();
    }
    // snap the centre to whole shadow texels so edges do not crawl as the focus follows the ball
    const texel = (2 * radius) / this.size;
    _up.set(0, 1, 0);
    if (Math.abs(this.dir.y) > 0.97) _up.set(1, 0, 0);
    _right.crossVectors(_up, this.dir).normalize();
    _real.crossVectors(this.dir, _right);
    const x = Math.round(this.focus.dot(_right) / texel) * texel;
    const y = Math.round(this.focus.dot(_real) / texel) * texel;
    const z = this.focus.dot(this.dir);
    l.target.position.copy(_right).multiplyScalar(x).addScaledVector(_real, y).addScaledVector(this.dir, z);
    l.position.copy(l.target.position).addScaledVector(this.dir, depth);
    l.updateMatrixWorld();
    l.target.updateMatrixWorld();
  }

  dispose(): void {
    for (const l of this.lights) l.dispose();
  }
}
const _up = new THREE.Vector3(), _right = new THREE.Vector3(), _real = new THREE.Vector3();
