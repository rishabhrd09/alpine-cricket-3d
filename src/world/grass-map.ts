// Two maps of the whole ground seen from above, a texel every hand's breadth.
//
// The sward map is drawn once by the turf shader itself, so that real blades standing on the turf know the colour, the
// lay, the height and the dew of the exact spot they grow on and can never disagree with the surface underneath.
//   A  colour of the sward (square root), how densely it stands
//   B  lay of the leaves in plan (0.5 = none), dew left on it, how dry it is
//   C  height of the ground, height of the leaves, metres
//
// The live map remembers what the match has done to the grass: r dew wiped off, g leaves pressed flat, b soil showing.
// Marks are painted on the graphics card, one small draw in the frames that leave any.
import * as THREE from 'three';
import type { Engine } from '../core/engine.ts';
import type { QualityName } from '../core/quality.ts';
import { TAU } from '../core/math.ts';
import { bankPoint, turfReach } from './stadium-bank.ts';
import { TURF_MAIN, TURF_PARS } from './stadium-turf-shader.ts';

/** The rectangle both maps cover. */
export interface Plan { x0: number; z0: number; w: number; h: number }
let plan: Plan | null = null;
export function groundPlan(): Plan {
  if (plan) return plan;
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (let i = 0; i < 720; i++) {
    const a = (i / 720) * TAU, [x, z] = bankPoint(a, turfReach(a) + 0.6);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  return (plan = { x0, z0, w: x1 - x0, h: z1 - z0 });
}
/** Offset and scale from metres to map coordinates: `( xz - v.xy ) * v.zw`. */
export function planUniform(): THREE.Vector4 { const p = groundPlan(); return new THREE.Vector4(p.x0, p.z0, 1 / p.w, 1 / p.h); }
const EDGE: Record<QualityName, number> = { low: 1024, medium: 1536, high: 2048, ultra: 2048 };
const sizeOf = (q: QualityName): [number, number] => { const p = groundPlan(), w = EDGE[q]; return [w, Math.round((w * p.h) / p.w)]; };

// ---------------------------------------------------------------------------------------------------------- sward map

export interface SwardMap { a: THREE.Texture; b: THREE.Texture; c: THREE.Texture; /** draws it again, after the mowing pattern has changed */ draw(): void; dispose(): void }

export function swardMap(renderer: THREE.WebGLRenderer, quality: QualityName, turf: THREE.BufferGeometry, uniforms: Record<string, THREE.IUniform>, atmo: THREE.IUniform): SwardMap {
  const [w, h] = sizeOf(quality), rt = new THREE.WebGLRenderTarget(w, h, { count: 3, depthBuffer: true, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, colorSpace: THREE.NoColorSpace });
  const [a, b, c] = rt.textures;
  a.name = 'sward-look'; b.name = 'sward-lay'; c.name = 'sward-height';
  c.format = THREE.RGFormat; c.type = THREE.HalfFloatType;
  const material = new THREE.ShaderMaterial({
    name: 'sward-map', glslVersion: THREE.GLSL3, side: THREE.DoubleSide, toneMapped: false, fog: false, defines: { TURF_TIER: 0, TURF_MAP: '' },
    uniforms: { ...uniforms, uAtmo: atmo, uPlan: { value: planUniform() } },
    vertexShader: /* glsl */`
attribute vec4 aTurf;
uniform vec4 uPlan;
varying vec3 vTW; varying vec4 vTA; varying vec3 vNormal;
void main() {
  vTW = position; vTA = aTurf; vNormal = normal;
  gl_Position = vec4( ( position.xz - uPlan.xy ) * uPlan.zw * 2.0 - 1.0, - position.y * 0.05, 1.0 );
}`,
    fragmentShader: /* glsl */`
layout( location = 0 ) out vec4 outA;
layout( location = 1 ) out vec4 outB;
layout( location = 2 ) out vec4 outC;
varying vec3 vNormal;
${TURF_PARS}
void main() {
  vec4 diffuseColor = vec4( 1.0 );
${TURF_MAIN}
  outA = vec4( sqrt( diffuseColor.rgb ), gStand );
  outB = vec4( gLean * 0.5 + 0.5, gDewy, gDry );
  outC = vec4( vTW.y, gTall, 0.0, 0.0 );
}`,
  });
  const mesh = new THREE.Mesh(turf, material), scene = new THREE.Scene(), camera = new THREE.Camera(), was = new THREE.Color();
  mesh.frustumCulled = false;
  scene.add(mesh);
  return {
    a, b, c,
    draw() {
      const prev = renderer.getRenderTarget(), auto = renderer.autoClear, alpha = renderer.getClearAlpha();
      renderer.getClearColor(was);
      renderer.setClearColor(0x000000, 0);
      renderer.autoClear = true;
      renderer.setRenderTarget(rt);
      renderer.render(scene, camera);
      renderer.setRenderTarget(prev);
      renderer.autoClear = auto;
      renderer.setClearColor(was, alpha);
    },
    dispose() { rt.dispose(); material.dispose(); },
  };
}

// ----------------------------------------------------------------------------------------------------------- live map

/** Strokes between two pictures, at most. */
const MOST = 256;

export class LiveGround {
  readonly texture: THREE.Texture;
  readonly plan = planUniform();
  private readonly rt: THREE.WebGLRenderTarget;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private readonly ends = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  private readonly look = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  private readonly was = new THREE.Color();
  private count = 0;
  private fresh = true;
  private live = true;

  constructor(engine: Engine) {
    const [w, h] = sizeOf(engine.quality.name), p = groundPlan(), texel = p.w / w;
    this.renderer = engine.renderer;
    this.rt = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, colorSpace: THREE.NoColorSpace });
    this.texture = this.rt.texture;
    this.texture.name = 'ground-live';
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    for (const a of [this.ends, this.look]) a.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('aEnds', this.ends);
    this.geometry.setAttribute('aLook', this.look);
    // a mark is a capsule; the strongest mark on a spot wins, so a second pass over it does not add up
    this.material = new THREE.ShaderMaterial({
      name: 'ground-live-paint', toneMapped: false, fog: false, depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { uPlan: { value: this.plan }, uTexel: { value: texel } },
      vertexShader: /* glsl */`
attribute vec4 aEnds; attribute vec4 aLook;
uniform vec4 uPlan; uniform float uTexel;
varying vec2 vAt; varying vec4 vEnds; varying vec4 vLook;
void main() {
  vec2 d = aEnds.zw - aEnds.xy; float l = length( d ); d = l > 1e-4 ? d / l : vec2( 1.0, 0.0 );
  float r = aLook.w + uTexel * 1.5;
  vAt = ( aEnds.xy + aEnds.zw ) * 0.5 + d * position.x * ( l * 0.5 + r ) + vec2( - d.y, d.x ) * position.y * r;
  vEnds = aEnds; vLook = aLook;
  gl_Position = vec4( ( vAt - uPlan.xy ) * uPlan.zw * 2.0 - 1.0, 0.0, 1.0 );
}`,
      fragmentShader: /* glsl */`
uniform float uTexel;
varying vec2 vAt; varying vec4 vEnds; varying vec4 vLook;
void main() {
  vec2 e = vEnds.zw - vEnds.xy, q = vAt - vEnds.xy;
  float d = length( q - e * clamp( dot( q, e ) / max( dot( e, e ), 1e-6 ), 0.0, 1.0 ) );
  // narrower than a texel: keep the area, not the width
  float r = max( vLook.w, uTexel * 0.55 ), k = ( 1.0 - smoothstep( r - uTexel * 0.6, r + uTexel * 0.6, d ) ) * min( 1.0, vLook.w / r + 0.25 );
  gl_FragColor = vec4( vLook.rgb * k, 0.0 );
}`,
    });
    const mesh = new THREE.Mesh(this.geometry, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    engine.onBeforeRender(() => { if (this.live && (this.fresh || this.count)) this.flush(); });
  }
  /** A stroke from one point to another, `radius` metres either side, on each channel as strong as given. */
  stroke(x0: number, z0: number, x1: number, z1: number, radius: number, wiped: number, flat: number, soil: number): void {
    if (this.count >= MOST) return;
    const i = this.count++ * 4, e = this.ends.array, l = this.look.array;
    e[i] = x0; e[i + 1] = z0; e[i + 2] = x1; e[i + 3] = z1;
    l[i] = wiped; l[i + 1] = flat; l[i + 2] = soil; l[i + 3] = radius;
  }
  /** Overnight the grass stands up again and the dew comes back. */
  clear(): void { this.fresh = true; this.count = 0; }

  private flush(): void {
    const r = this.renderer, prev = r.getRenderTarget(), auto = r.autoClear, alpha = r.getClearAlpha();
    r.autoClear = false;
    r.setRenderTarget(this.rt);
    if (this.fresh) { r.getClearColor(this.was); r.setClearColor(0x000000, 0); r.clear(true, false, false); r.setClearColor(this.was, alpha); this.fresh = false; }
    if (this.count) {
      this.ends.needsUpdate = this.look.needsUpdate = true;
      this.geometry.instanceCount = this.count;
      r.render(this.scene, this.camera);
      this.count = 0;
    }
    r.setRenderTarget(prev);
    r.autoClear = auto;
  }
  dispose(): void { this.live = false; this.rt.dispose(); this.geometry.dispose(); this.material.dispose(); }
}

const live = new WeakMap<Engine, LiveGround>();
/** The one live map of an engine, shared by the turf, the blades and whatever happens on them. */
export function liveGround(engine: Engine): LiveGround {
  let g = live.get(engine);
  if (!g) live.set(engine, (g = new LiveGround(engine)));
  return g;
}
export function dropLiveGround(engine: Engine): void { live.get(engine)?.dispose(); live.delete(engine); }
