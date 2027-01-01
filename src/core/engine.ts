// Renderer, camera, light rig and post chain behind one small interface. The rest of the game talks to `Engine`; only
// this file knows it is drawing with WebGL2, which keeps the door open for three's WebGPURenderer.
import * as THREE from 'three';
import { atmo, installShading } from './shading.ts';
import { PostChain, type Grade } from './post.ts';
import { ShadowRig } from './shadows.ts';
import { Governor, detectQuality, learn, pixelRatioFor, readMeasured, type MachineInfo, type Measured, type QualityName, type QualityPreset } from './quality.ts';

installShading();

/** What a drawing backend must provide. WebGL2 today. */
export interface RendererBackend {
  readonly kind: 'webgl2' | 'webgpu';
  readonly canvas: HTMLCanvasElement;
  setSize(width: number, height: number, pixelRatio: number): void;
  render(dt: number): void;
  dispose(): void;
}

export interface FrameStats { calls: number; triangles: number; textures: number; geometries: number; fps: number; scale: number }

export function readMachine(gl: WebGL2RenderingContext | null): MachineInfo {
  let gpu = '';
  try {
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    }
  } catch { /* the string is optional */ }
  const nav = navigator as Navigator & { deviceMemory?: number };
  return { gpu, cores: nav.hardwareConcurrency || 4, memory: nav.deviceMemory, mobile: /android|iphone|ipad|mobile/i.test(nav.userAgent) };
}

/** Tier for this machine, from a throwaway context. */
const MEASURED = 'alpine-cricket/measured';
const remembered = (): string | null => { try { return localStorage.getItem(MEASURED); } catch { return null; } };
const remember = (m: Measured): void => { try { localStorage.setItem(MEASURED, JSON.stringify(m)); } catch { /* a private window: it will be measured again */ } };
let machine = '';

export function autoQuality(): ReturnType<typeof detectQuality> {
  const cv = document.createElement('canvas');
  const gl = cv.getContext('webgl2');
  const m = readMachine(gl), found = detectQuality(m), q = (/swiftshader|llvmpipe|software/i.test(m.gpu) ? null : readMeasured(remembered(), m.gpu)?.tier) ?? found;
  machine = m.gpu;
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return q;
}

export class Engine implements RendererBackend {
  readonly kind = 'webgl2' as const;
  readonly canvas: HTMLCanvasElement;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.25, 9000);
  readonly quality: QualityPreset;
  readonly shadows: ShadowRig;
  readonly post: PostChain;
  /** Adaptive resolution: a little fewer pixels when frames run long, all of them and more when there is time. */
  get scale(): number { return this.governor.scale; }
  private readonly governor: Governor;
  /** off while a script takes pictures: it sets the pace itself, and would look like a slow machine */ adaptive = true;
  private width = 1;
  private height = 1;
  private frameAvg = 16;
  private readonly before: ((dt: number) => void)[] = [];

  constructor(canvas: HTMLCanvasElement, quality: QualityPreset) {
    this.canvas = canvas;
    this.quality = quality; this.governor = new Governor(quality.name === 'ultra' ? 1 : 1.24);
    const r = new THREE.WebGLRenderer({ canvas, antialias: !quality.film, powerPreference: 'high-performance', stencil: false, alpha: false });
    this.renderer = r;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.info.autoReset = false;
    r.setClearColor(0x9fb8cf, 1);
    this.scene.name = 'alpine-cricket';
    this.scene.fog = new THREE.Fog(0x9fb8cf, 1, 9000);
    this.shadows = new ShadowRig(quality);
    this.scene.add(this.shadows.group);
    this.camera.position.set(-9, 3, 0);
    this.post = new PostChain(r, this.scene, this.camera, quality);
    this.resize();
  }

  /** Runs just before each draw (water reflections, grass rings, anything that follows the camera). */
  onBeforeRender(fn: (dt: number) => void): void { this.before.push(fn); }

  setGrade(g: Grade): void { this.post.setGrade(g); }

  resize(): void {
    const w = Math.max(2, this.canvas.clientWidth || window.innerWidth), h = Math.max(2, this.canvas.clientHeight || window.innerHeight);
    this.setSize(w, h, pixelRatioFor(this.quality, window.devicePixelRatio, w, h));
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.width = width; this.height = height;
    this.renderer.setPixelRatio(pixelRatio * this.scale);
    this.renderer.setSize(width, height, false);
    this.post.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  get size(): { width: number; height: number } { return { width: this.width, height: this.height }; }

  render(dt: number): void {
    // first of all: a canvas that changes size loses what is drawn on it
    this.govern(dt);
    this.renderer.info.reset();
    atmo.setTime(atmo.time + dt);
    this.shadows.update();
    this.camera.updateMatrixWorld();
    for (const fn of this.before) fn(dt);
    this.post.render(dt);
  }

  private govern(dt: number): void {
    if (dt < 0.25) this.frameAvg += (dt * 1000 - this.frameAvg) * 0.04;
    if (!this.adaptive) return;
    const g = this.governor;
    if (g.frame(dt) !== null) this.due = true;
    // not while a ball is being bowled or chased, unless it cannot be played like this
    if (this.due && (!this.steady || this.frameAvg > 36)) { this.due = false; this.resize(); }
    // what it found out is for the next start: the things a tier is made of are built once
    if (g.verdict && !this.told) { this.told = true; const next = learn(this.quality.name, machine, g.verdict, readMeasured(remembered(), machine)); this.next = next.tier; remember(next); }
  }
  /** nothing about the picture may change now */ steady = false;
  private due = false;
  private told = false;
  /** the tier the next start will have, where it is left to the machine */ next: QualityName | null = null;

  stats(): FrameStats {
    const i = this.renderer.info;
    return { calls: i.render.calls, triangles: i.render.triangles, textures: i.memory.textures, geometries: i.memory.geometries, fps: 1000 / Math.max(1, this.frameAvg), scale: this.scale };
  }

  dispose(): void {
    this.post.dispose();
    this.shadows.dispose();
    this.renderer.dispose();
  }
}
