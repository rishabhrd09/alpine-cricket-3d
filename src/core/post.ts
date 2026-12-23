// The way from scene to screen. Low draws straight to the canvas with the renderer's own curve and MSAA and pays for
// nothing else; every other tier goes through the film chain in film.ts.
import * as THREE from 'three';
import type { QualityPreset } from './quality.ts';
import { Film, seen, type Shot } from './film.ts';

export type { Shot } from './film.ts';

export interface Grade {
  exposure: number;
  contrast: number;
  saturation: number;
  /** Multiplier on the display-referred image: a gentle white balance. */
  tint: [number, number, number];
  /** Colour pushed into the shadows, additive. */
  lift: [number, number, number];
  vignette: number;
  bloom: number;
}

export const NEUTRAL_GRADE: Grade = { exposure: 1, contrast: 1.04, saturation: 1.06, tint: [1, 1, 1], lift: [0, 0, 0], vignette: 0.22, bloom: 0.5 };

export class PostChain {
  /** null on Low */
  readonly film: Film | null;
  /** Unlit things in the air (rain, snow, birds, motes): drawn after everything else, against its depth. */
  readonly late = new THREE.Scene();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, q: QualityPreset) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.late.name = 'late';
    this.film = q.smaa ? new Film(renderer, scene, this.late, camera, q) : null;
    renderer.toneMapping = this.film ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
  }

  setGrade(g: Grade): void { this.renderer.toneMappingExposure = g.exposure; this.film?.setGrade(g); }

  /** How the next frames are filmed. Values are eased in, except across a cut. */
  setShot(s: Partial<Shot>): void { this.film?.setShot(s); }
  /** Only the focus of the current shot; null keeps everything sharp. */
  setFocus(distance: number | null): void { this.film?.setShot({ focus: distance }); }
  setAoRadius(r: number): void { if (this.film?.ao) this.film.ao.configuration.aoRadius = r; }
  /** Jumps are noticed by themselves; this is for a small one, or for a match that was replaced. */
  cut(): void { this.film?.cut(); }

  /** The size comes from the renderer; `scale` below 1 draws a smaller picture and enlarges it well at the end. */
  setSize(_w: number, _h: number, scale = 1): void { this.film?.setSize(scale); }

  render(dt: number): void {
    if (this.film) { this.film.render(dt); return; }
    const r = this.renderer;
    r.render(this.scene, this.camera);
    if (seen(this.late)) { r.autoClear = false; r.render(this.late, this.camera); r.autoClear = true; }
  }

  dispose(): void { this.film?.dispose(); }
}
