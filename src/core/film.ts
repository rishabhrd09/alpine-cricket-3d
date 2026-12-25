// The film chain for Medium and up: scene light in linear HDR, ambient occlusion, frames averaged along their motion,
// then the lens, the shutter and the print. Every stage is skipped when a shot does not ask for it.
import * as THREE from 'three';
import { EffectPass, SMAAEffect, SMAAPreset } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { ATMO } from './shading.ts';
import type { QualityPreset } from './quality.ts';
import type { Grade } from './post.ts';
import { Pass, makeTarget } from './film-kit.ts';
import { Focus, Glow, Shafts } from './film-lens.ts';
import { MistLayer, type Mist } from './film-mist.ts';
import { MotionMap, Resolve, Shutter, type Travel } from './film-motion.ts';
import { Finish, Print } from './film-print.ts';
import { Wet } from './film-wet.ts';

/** How a shot is filmed. */
export interface Shot {
  /** distance to what must be sharp, metres; null keeps everything sharp */
  focus: number | null;
  /** f-number of a full-frame lens: 1.4 is very shallow, 8 is deep */
  aperture: number;
  /** degrees the shutter is open: 180 is what films use, 0 freezes everything */
  shutter: number;
  /** 0 for play, when the picture must stay clear, 1 for replays, close-ups and the menu */
  cinema: number;
}
export const PLAY_SHOT: Shot = { focus: null, aperture: 5.6, shutter: 90, cinema: 0 };

interface Tier { settle: number; temporal: boolean; bokeh: number; most: number; blur: number; movers: number; glow: 1 | 2; levels: number; rounds: number; rays: number; sharp: number }
const TIERS: Record<'medium' | 'high' | 'ultra', Tier> = {
  medium: { settle: 0, temporal: false, bokeh: 20, most: 0.022, blur: 11, movers: 0.09, glow: 2, levels: 4, rounds: 1, rays: 12, sharp: 0.25 },
  high: { settle: 2, temporal: true, bokeh: 36, most: 0.028, blur: 11, movers: 0.05, glow: 1, levels: 6, rounds: 2, rays: 8, sharp: 0.55 },
  ultra: { settle: 2, temporal: true, bokeh: 72, most: 0.034, blur: 17, movers: 0.03, glow: 1, levels: 7, rounds: 2, rays: 12, sharp: 0.6 },
};

export class Film {
  /** Drawn after frames have been averaged, against the finished depth: rain, snow, birds, motes, all unlit. */
  readonly late: THREE.Scene;
  /** What moves by itself; found by name when nobody sets it. */
  movers: THREE.Object3D | null = null;
  /** Extra looks at every frame, for a still that has no neighbours to average with. */
  settle = 0;
  /** Mist on the hills; the weather sets it. */
  readonly mist: Mist = { amount: 0, base: 20, top: 200, cover: 0.5 };
  /** Rain on level ground, 0..1, and the level of open water, which mirrors by itself. */
  readonly wet = { amount: 0, lake: -2.6 };
  /** Where the lens is focused now, metres, and the spot it makes at infinity as a share of the picture's height: for things that blur themselves. */
  readonly lens = { at: 20, spot: 0 };
  readonly ao: N8AOPostPass | null = null;
  private readonly r: THREE.WebGLRenderer; private readonly scene: THREE.Scene; private readonly camera: THREE.PerspectiveCamera;
  private readonly tier: Tier;
  private readonly light = makeTarget('film-light', { depth: true });
  private readonly spare = makeTarget('film-spare');
  private third: THREE.WebGLRenderTarget | null = null;
  private readonly flat = makeTarget('film-flat', { type: THREE.UnsignedByteType });
  private readonly flat2: THREE.WebGLRenderTarget | null = null;
  private readonly copy: Pass;
  private readonly motion: MotionMap; private readonly resolve: Resolve | null; private readonly shutter: Shutter;
  private readonly focus: Focus; private readonly glow: Glow; private readonly shafts: Shafts; private readonly hang: MistLayer; private readonly puddles: Wet; private readonly print: Print; private readonly finish = new Finish();
  private readonly smooth: EffectPass | null = null;
  private readonly travel: Travel = { back: new THREE.Matrix4(), jitter: new THREE.Vector2(), clip: new THREE.Vector2(0.25, 9000), now: new THREE.Matrix4(), was: new THREE.Matrix4(), shifted: new THREE.Matrix4() };
  private w = 2; private h = 2; private larger = false;
  private readonly shot: Shot = { ...PLAY_SHOT };
  private grade: Grade | null = null;
  // what the lens is doing now, on its way to what the shot asks for
  private at = 20; private spot = 0; private cinema = 0; private open = 0;
  private frame = 0; private started = false;
  private readonly lastEye = new THREE.Vector3(); private readonly lastWay = new THREE.Vector3(); private lastFov = 0;

  constructor(r: THREE.WebGLRenderer, scene: THREE.Scene, late: THREE.Scene, camera: THREE.PerspectiveCamera, q: QualityPreset) {
    this.r = r; this.scene = scene; this.late = late; this.camera = camera;
    const t = this.tier = TIERS[q.name === 'low' ? 'medium' : q.name], depth = this.light.depthTexture!, v = this.travel;
    r.autoClear = false;
    this.copy = new Pass('film-copy', 'in vec2 v; uniform sampler2D tColor; out highp vec4 o; void main() { o = textureLod( tColor, v, 0.0 ); }', { tColor: { value: null } });
    if (q.ao !== 'off') {
      // it only looks at this scene for its fog, which it fades with: far away the gap between two crowns is thinner than
      // a pixel, and occlusion would draw a dark line round every tree
      const reach = new THREE.Scene(); reach.fog = new THREE.Fog(0, 24, 70);
      const ao = this.ao = new N8AOPostPass(reach, camera, 2, 2);
      ao.setQualityMode(q.ao === 'full' ? 'High' : 'Medium');
      Object.assign(ao.configuration, { aoRadius: 0.9, distanceFalloff: 0.6, intensity: 2.4, halfRes: q.ao === 'half', depthAwareUpsampling: true, gammaCorrection: false, transparencyAware: false });
      ao.configuration.color.setRGB(0.02, 0.025, 0.035);
      ao.renderToScreen = false;
      ao.setDepthTexture(depth);
    }
    this.motion = new MotionMap(v, depth, t.movers);
    this.resolve = t.temporal ? new Resolve(v, depth, this.motion.target.texture) : null;
    this.shutter = new Shutter(this.motion.target.texture, depth, v.clip, t.blur, t.temporal ? 1 : 0.55);
    this.focus = new Focus(depth, v.clip, t.bokeh, t.most);
    this.glow = new Glow(t.glow, t.levels);
    this.shafts = new Shafts(depth, t.rounds, t.rays);
    this.hang = new MistLayer(depth, v.clip, q.name === 'ultra' ? 16 : q.name === 'high' ? 12 : 9);
    this.puddles = new Wet(depth, this.glow.texture, v.clip, q.name === 'ultra' ? 30 : q.name === 'high' ? 22 : 14);
    this.print = new Print(depth, v.clip, { mist: this.hang.target.texture, glow: this.glow.texture, wide: this.glow.wide, rays: true });
    if (!t.temporal) {
      this.flat2 = makeTarget('film-flat-2', { type: THREE.UnsignedByteType });
      this.smooth = new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.MEDIUM }));
      this.smooth.initialize(r, false, THREE.UnsignedByteType);
    }
  }

  /** Last frame's light, widely blurred: what a drop of rain in front of it glows with. */
  get haze(): THREE.Texture { return this.glow.broad; }

  setShot(s: Partial<Shot>): void { Object.assign(this.shot, s); }
  setGrade(g: Grade): void {
    this.grade = g;
    const u = this.print.pass.u;
    (u.uTint.value as THREE.Vector3).fromArray(g.tint); (u.uLift.value as THREE.Vector3).fromArray(g.lift);
    u.uExposure.value = g.exposure;
  }
  /** Forgets the frames before: call after moving the camera somewhere else. Jumps are also noticed without it. */
  cut(): void { this.started = false; }

  /** `scale` below 1 draws a smaller picture and enlarges it at the end, without touching the canvas. */
  setSize(scale: number): void {
    const full = this.r.getDrawingBufferSize(_size), w = this.w = Math.max(2, Math.round(full.x * scale)), h = this.h = Math.max(2, Math.round(full.y * scale));
    this.larger = w !== full.x || h !== full.y;
    for (const t of [this.light, this.spare, this.flat, this.flat2]) t?.setSize(w, h);
    this.motion.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    for (const x of [this.resolve, this.shutter, this.focus, this.shafts, this.hang, this.puddles]) x?.setSize(w, h);
    this.glow.setSize(w, h); this.ao?.setSize(w, h); this.smooth?.setSize(w, h);
    (this.print.pass.u.uSize.value as THREE.Vector2).set(w, h);
    this.started = false;
  }

  render(dt: number): void {
    const { r, camera, tier, travel } = this, s = this.shot;
    this.frame = (this.frame + 1) % 4096;
    const cut = this.look();
    // a focus puller, not a switch
    const ease = cut ? 1 : 1 - Math.exp(-dt / 0.14), slow = cut ? 1 : 1 - Math.exp(-dt / 0.3);
    if (s.focus !== null) this.at = 1 / (1 / this.at + (1 / Math.max(0.2, s.focus) - 1 / this.at) * (this.spot < 1e-5 ? 1 : ease));
    this.spot += ((s.focus === null ? 0 : Focus.spot(camera.fov, this.at, s.aperture)) - this.spot) * ease;
    this.cinema += (s.cinema - this.cinema) * slow;
    this.open += (Math.min(360, Math.max(0, s.shutter)) / 360 - this.open) * slow;
    const pan = 0.3 + 0.7 * this.cinema, root = this.movers ??= this.scene.getObjectByName('match') ?? null;

    let color: THREE.Texture = this.light.texture;
    const looks = this.resolve ? 1 + Math.max(this.settle, cut ? tier.settle : 0) : 1;
    travel.clip.set(camera.near, camera.far);
    for (let i = 0; i < looks; i++) {
      this.shift(i, cut && i === 0);
      r.setRenderTarget(this.light);
      r.clear();
      r.render(this.scene, camera);
      color = this.light.texture;
      if (this.ao) { this.ao.render(r, this.light, this.spare); color = this.spare.texture; }
      // before the frames are averaged, so that the glitter on wet stone settles into streaks
      if (this.wet.amount > 0.02) { const out = this.over(color); this.puddles.render(r, color, out, camera, this.wet.amount, this.wet.lake); color = out.texture; }
      if (i === 0) this.motion.render(r, root, camera, pan, cut);
      this.unshift();
      if (this.resolve) { if (cut && i === 0) this.resolve.forget(); color = this.resolve.render(r, color, i > 0).texture; }
    }
    travel.was.copy(travel.now);

    this.lens.at = this.at; this.lens.spot = this.spot;
    if (seen(this.late)) {
      if (color !== this.light.texture) { this.copy.u.tColor.value = color; this.copy.draw(r, this.light); }
      r.setRenderTarget(this.light);
      r.render(this.late, camera);
      color = this.light.texture;
    }
    // with the focus far away it is the near things that blur: what stands two metres off decides whether the pass is needed
    if (this.spot * Math.max(1, this.at / 2 - 1) > 0.0012) { const out = this.over(color); this.focus.render(r, color, out, this.at, this.spot); color = out.texture; }
    if (this.open > 0.02 && !cut) {
      const out = this.over(color);
      this.shutter.render(r, color, out, this.open, (this.frame % 64) / 64);
      color = out.texture;
    }
    this.finishPicture(color, dt);
  }

  private finishPicture(color: THREE.Texture, dt: number): void {
    const { r, w, h, cinema } = this, u = this.print.pass.u, g = this.grade;
    this.glow.render(r, color, w, h);
    const air = u.uAir.value as THREE.Vector4, sun = u.uSun.value as THREE.Vector4, near = this.findSun(sun);
    if (near > 0) { this.shafts.sun.set(sun.x, sun.y, sun.z); this.shafts.render(r, color); }
    if (this.mist.amount > 0.004) this.hang.render(r, this.camera, this.mist, 0);
    u.uMistOn.value = this.mist.amount > 0.004 ? 1 : 0;
    const haze = Math.min(1, ATMO[15] * (0.35 + Math.min(1, ATMO[4] * 1100)));
    air.set((g?.bloom ?? 0.5) * (0.05 + 0.055 * cinema), 0.03 + 0.09 * cinema, near * haze * (0.55 + 0.4 * cinema), 0.25 + 0.75 * cinema);
    (u.uGrade.value as THREE.Vector4).set((g?.contrast ?? 1), (g?.saturation ?? 1), (g?.vignette ?? 0.1) * (1 + 0.9 * cinema), 0.004 + 0.007 * cinema);
    (u.uSunColor.value as THREE.Color).setRGB(ATMO[12], ATMO[13], ATMO[14]);
    u.uSeed.value = (this.frame % 97) / 97;
    u.tColor.value = color; u.tRays.value = this.shafts.texture;
    this.print.pass.draw(r, this.flat);
    let flat = this.flat;
    if (this.smooth && this.flat2) { this.smooth.render(r, this.flat, this.flat2, dt); flat = this.flat2; }
    this.finish.render(r, flat.texture, w, h, Math.min(1, this.tier.sharp * (1 - 0.25 * cinema) + (this.larger ? 0.25 : 0)), this.larger);
  }

  /** Place of the sun in the picture; returns 0 when it is behind the camera, set, or far outside the frame. */
  private findSun(out: THREE.Vector4): number {
    const c = this.camera;
    out.set(0, 0, c.aspect, 0);
    if (ATMO[1] <= 0.01 || ATMO[28] > 0.02) return 0;
    _v.set(ATMO[0], ATMO[1], ATMO[2]).transformDirection(_view.copy(c.matrixWorld).invert());
    if (_v.z > -0.1) return 0;
    const f = 1 / Math.tan((c.fov * Math.PI) / 360), x = (_v.x / -_v.z) * f / c.aspect, y = (_v.y / -_v.z) * f;
    out.x = x * 0.5 + 0.5; out.y = y * 0.5 + 0.5;
    const away = Math.max(Math.abs(x), Math.abs(y)), k = 1 - THREE.MathUtils.smoothstep(away, 1, 1.7);
    out.w = away < 1.02 ? 1 : 0;
    return k;
  }

  /** Somewhere to draw what is made from `color` and the depth, which hangs on the first target: never that one. */
  private over(color: THREE.Texture): THREE.WebGLRenderTarget {
    if (color !== this.spare.texture) return this.spare;
    const t = this.third ??= makeTarget('film-third');
    if (t.width !== this.w || t.height !== this.h) t.setSize(this.w, this.h);
    return t;
  }

  /** Notices a cut: the camera is somewhere else, or looks elsewhere, or has another lens on. */
  private look(): boolean {
    const c = this.camera;
    _v.setFromMatrixPosition(c.matrixWorld); _w.set(0, 0, -1).transformDirection(c.matrixWorld);
    const far = _v.distanceTo(this.lastEye), turn = _w.angleTo(this.lastWay), zoom = Math.abs(c.fov / Math.max(1, this.lastFov) - 1);
    const cut = !this.started || far > 2.4 || turn > 0.3 || zoom > 0.16;
    this.lastEye.copy(_v); this.lastWay.copy(_w); this.lastFov = c.fov; this.started = true;
    return cut;
  }

  /** Moves the pixel grid by a part of a pixel, a different part every frame, and works out the way back in time. */
  private shift(i: number, cut: boolean): void {
    const c = this.camera, t = this.travel, P = c.projectionMatrix;
    _view.copy(c.matrixWorld).invert();
    t.now.multiplyMatrices(P, _view);
    if (cut || i > 0) t.was.copy(t.now);
    const n = this.resolve ? ((this.frame + i * 5) % 16) + 1 : 0, x = n ? halton(n, 2) - 0.5 : 0, y = n ? halton(n, 3) - 0.5 : 0;
    t.jitter.set(x / this.w, y / this.h);
    this.old8 = P.elements[8]; this.old9 = P.elements[9];
    P.elements[8] -= t.jitter.x * 2; P.elements[9] -= t.jitter.y * 2;
    c.projectionMatrixInverse.copy(P).invert();
    t.shifted.multiplyMatrices(P, _view);
    t.back.copy(t.shifted).invert().premultiply(t.was);
  }
  private unshift(): void { const c = this.camera; c.projectionMatrix.elements[8] = this.old8; c.projectionMatrix.elements[9] = this.old9; c.projectionMatrixInverse.copy(c.projectionMatrix).invert(); }
  private old8 = 0; private old9 = 0;

  dispose(): void {
    for (const x of [this.light, this.spare, this.third, this.flat, this.flat2, this.copy, this.motion, this.resolve, this.shutter, this.focus, this.glow, this.shafts, this.hang, this.puddles, this.print, this.finish, this.smooth, this.ao]) x?.dispose();
    this.light.depthTexture?.dispose();
  }
}

export function seen(s: THREE.Scene): boolean { for (const o of s.children) if (o.visible) return true; return false; }
function halton(i: number, base: number): number { let f = 1, r = 0; while (i > 0) { f /= base; r += f * (i % base); i = Math.floor(i / base); } return r; }
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _view = new THREE.Matrix4(), _size = new THREE.Vector2();
