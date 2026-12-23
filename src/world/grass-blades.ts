// Real leaves of grass round the eye. They stand on square tiles that are laid out afresh every frame where the lens can
// see them, in up to five rings: dense and bent near by, thinner, wider and simpler farther out. A leaf keeps its place for
// as long as it is in sight; towards the end of its ring it sinks back into the turf one leaf at a time, so there is no
// line where the real sward ends and the drawn one begins.
//
// Everything a leaf needs to know about its spot (colour, lay, height, dew) is read from the sward map, which the turf
// shader itself has drawn, and it is lit by the turf's own light. Leaves lean the way the mower went: that, and nothing
// painted, is what makes the bands.
import * as THREE from 'three';
import type { QualityName } from '../core/quality.ts';
import { atmoUniform, inject, patchMaterial } from '../core/shading.ts';
import { clamp, mulberry32 } from '../core/math.ts';
import { groundPlan, swardMap } from './grass-map.ts';
import { groundHeight } from './stadium-bank.ts';
import { BLADE_FRAGMENT, BLADE_FRAGMENT_PARS, BLADE_VERTEX, BLADE_VERTEX_PARS } from './grass-blades-shader.ts';
import { lightAsSward } from './stadium-turf-shader.ts';
import type { WorldContext } from './types.ts';

/** One ring: where it begins and ends (metres, for a normal lens), edge of its tiles, leaves per square metre, bends in a leaf. */
interface Ring { from: number; to: number; tile: number; leaves: number; bends: number }
interface Plot { rings: Ring[]; /** width of a leaf in pixels, at the least */ px: number }
const PLOTS: Record<QualityName, Plot | null> = {
  low: null,
  medium: { px: 1.2, rings: [{ from: 0, to: 2, tile: 0.5, leaves: 9000, bends: 0 }, { from: 2, to: 4.5, tile: 1, leaves: 4200, bends: 0 }, { from: 4.5, to: 9, tile: 1, leaves: 1500, bends: 0 }] },
  high: { px: 1.1, rings: [
    { from: 0, to: 1.5, tile: 0.5, leaves: 15000, bends: 1 }, { from: 1.5, to: 3.4, tile: 0.5, leaves: 10000, bends: 0 }, { from: 3.4, to: 7.2, tile: 1, leaves: 4700, bends: 0 },
    { from: 7.2, to: 12, tile: 1, leaves: 2000, bends: 0 }, { from: 12, to: 19, tile: 1, leaves: 740, bends: 0 },
  ] },
  ultra: { px: 1, rings: [
    { from: 0, to: 1.7, tile: 0.5, leaves: 30000, bends: 2 }, { from: 1.7, to: 4, tile: 0.5, leaves: 14000, bends: 1 }, { from: 4, to: 9, tile: 1, leaves: 9000, bends: 0 },
    { from: 9, to: 15, tile: 1, leaves: 4200, bends: 0 }, { from: 15, to: 25, tile: 2, leaves: 1500, bends: 0 },
  ] },
};
/** Rings overlap by this share of their radius while one hands over to the next. */
const LAP = 0.22;
/** A long lens brings distant grass close, up to this factor. */
const LENS = 1.9;
/** Tiles per ring and frame, at most. */
const MOST = 1400;

/** One tile of leaves, sorted by rank: a point in the tile, the rank at which the leaf appears, a random number. */
function tileGeometry(r: Ring, seed: number): THREE.InstancedBufferGeometry {
  const rnd = mulberry32(seed), n = Math.round(r.tile * r.tile * r.leaves), side = Math.ceil(Math.sqrt(n)), per = r.bends * 2 + 3;
  const blade = new Uint16Array(n * per * 4), shape = new Int8Array(n * per * 2), idx = r.bends ? new Uint32Array(n * (r.bends * 2 + 1) * 3) : null;
  // one leaf in every cell of a grid, the cells taken in random order, so every share of them is spread evenly
  const cells = Array.from({ length: side * side }, (_, i) => i);
  for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)), c = cells[i]; cells[i] = cells[j]; cells[j] = c; }
  let k = 0;
  for (let i = 0; i < n; i++) {
    const c = cells[i], x = ((c % side) + rnd()) / side, z = (Math.floor(c / side) + rnd()) / side, q = Math.floor(rnd() * 65535), rank = Math.floor((i / n) * 65535);
    for (let v = 0; v < per; v++) {
      const o = i * per + v, tip = v === per - 1, row = Math.floor(v / 2);
      blade.set([Math.floor(x * 65535), Math.floor(z * 65535), rank, q], o * 4);
      shape[o * 2] = tip ? 0 : v % 2 ? 127 : -127;
      shape[o * 2 + 1] = tip ? 127 : Math.round((127 * row * 0.86) / (r.bends + 0.9));
    }
    if (!idx) continue;
    const b = i * per;
    for (let s = 0; s < r.bends; s++) { idx[k++] = b + s * 2; idx[k++] = b + s * 2 + 1; idx[k++] = b + s * 2 + 3; idx[k++] = b + s * 2; idx[k++] = b + s * 2 + 3; idx[k++] = b + s * 2 + 2; }
    idx[k++] = b + r.bends * 2; idx[k++] = b + r.bends * 2 + 1; idx[k++] = b + r.bends * 2 + 2;
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(shape, 2, true));
  g.setAttribute('aBlade', new THREE.BufferAttribute(blade, 4, true));
  if (idx) g.setIndex(new THREE.BufferAttribute(idx, 1));
  // it is everywhere the eye is; measuring it would tell nothing
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  return g;
}

/** Heights of the ground a metre apart, worked out when first asked for. */
class Relief {
  private readonly p = groundPlan();
  private readonly w = Math.ceil(this.p.w) + 1;
  private readonly h = Math.ceil(this.p.h) + 1;
  private readonly y = new Float32Array(this.w * this.h).fill(NaN);
  /** NaN outside the ground. */
  at(x: number, z: number): number {
    const i = Math.round(x - this.p.x0), j = Math.round(z - this.p.z0);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return NaN;
    const k = j * this.w + i, y = this.y[k];
    return y === y ? y : (this.y[k] = groundHeight(this.p.x0 + i, this.p.z0 + j));
  }
}

export interface Blades { group: THREE.Group; /** after the mowing pattern has changed */ redraw(): void; dispose(): void }

export function growBlades(ctx: WorldContext, turf: THREE.BufferGeometry, uniforms: Record<string, THREE.IUniform>): Blades | null {
  const plot = PLOTS[ctx.quality.name];
  if (!plot) return null;
  const { engine } = ctx, group = new THREE.Group(), relief = new Relief(), last = plot.rings[plot.rings.length - 1];
  group.name = 'grass';
  const map = swardMap(engine.renderer, ctx.quality.name, turf, uniforms, atmoUniform);
  map.draw();
  const shared = {
    uLive: uniforms.uLive, uPlan: uniforms.uPlan, uMasts: uniforms.uMasts,
    uLook: { value: map.a }, uLay: { value: map.b }, uRise: { value: map.c },
    /** what a pixel covers a metre away, lens factor, least width in pixels, end of the last ring */
    uLens: { value: new THREE.Vector4() },
  };
  const parts = plot.rings.map((ring, i) => {
    const geometry = tileGeometry(ring, 0x3b1d + i * 977), at = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 3), 3);
    at.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aTile', at);
    geometry.instanceCount = 0;
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0, side: THREE.DoubleSide });
    material.name = 'grass-blades';
    const own = { uRing: { value: new THREE.Vector4(ring.from, ring.to, ring.tile, ring.leaves) }, uEnds: { value: new THREE.Vector2(i ? LAP : 0, i < plot.rings.length - 1 ? LAP : 0) } };
    patchMaterial(material, 'grass-blades', (sh) => {
      Object.assign(sh.uniforms, shared, own);
      sh.vertexShader = inject(sh.vertexShader, '#include <common>', BLADE_VERTEX_PARS);
      sh.vertexShader = inject(sh.vertexShader, '#include <beginnormal_vertex>', '  objectNormal = vec3( 0.0, 1.0, 0.0 );');
      sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', BLADE_VERTEX, 'replace');
      sh.fragmentShader = lightAsSward(sh.fragmentShader, BLADE_FRAGMENT_PARS, BLADE_FRAGMENT);
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'grass-blades';
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.visible = false;
    group.add(mesh);
    return { ring, geometry, at, material, mesh };
  });

  const frustum = new THREE.Frustum(), m4 = new THREE.Matrix4(), eye = new THREE.Vector3(), ball = new THREE.Sphere(), size = new THREE.Vector2();
  let live = true;
  /** Lays out the tiles the lens can see. */
  const aim = (): void => {
    if (!live) return;
    const cam = engine.camera, tan = Math.tan((cam.fov * Math.PI) / 360) / cam.zoom, lens = clamp(0.364 / tan, 0.8, LENS), far = last.to * lens;
    eye.setFromMatrixPosition(cam.matrixWorld);
    engine.renderer.getDrawingBufferSize(size);
    shared.uLens.value.set((2 * tan) / Math.max(1, size.y), lens, plot.px, last.to);
    const under = relief.at(eye.x, eye.z), up = eye.y - (under === under ? under : 0), on = group.visible && up < far && up > -3;
    (uniforms.uBlades.value as THREE.Vector4).set(last.to, on ? 1 : 0, lens, 0);
    frustum.setFromProjectionMatrix(m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    for (const p of parts) {
      const { tile, from, to } = p.ring, a = p.at.array as Float32Array, half = tile / 2, r = tile * 0.7072;
      let n = 0;
      if (on) {
        const out = to * lens, near = Math.max(0, from * (1 - LAP) * lens - r), x0 = Math.floor((eye.x - out) / tile), x1 = Math.floor((eye.x + out) / tile), z0 = Math.floor((eye.z - out) / tile), z1 = Math.floor((eye.z + out) / tile);
        for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
          const x = i * tile + half, z = j * tile + half, y = relief.at(x, z);
          if (y !== y || n >= MOST) continue;
          const d = Math.hypot(x - eye.x, z - eye.z, y - eye.y);
          if (d > out + r || d < near) continue;
          ball.center.set(x, y, z);
          // on a slope the corners of a tile lie well above or below its middle
          ball.radius = y > 0.02 ? r + tile * 0.4 : r;
          if (!frustum.intersectsSphere(ball)) continue;
          a[n * 3] = x; a[n * 3 + 1] = z; a[n * 3 + 2] = (((i * 73856093) ^ (j * 19349663)) >>> 0) % 1024;
          n++;
        }
      }
      p.mesh.visible = n > 0;
      p.geometry.instanceCount = n;
      if (!n) continue;
      p.at.clearUpdateRanges();
      p.at.addUpdateRange(0, n * 3);
      p.at.needsUpdate = true;
    }
  };
  engine.onBeforeRender(aim);
  return {
    group,
    redraw() { map.draw(); },
    dispose() { live = false; for (const p of parts) { p.geometry.dispose(); p.material.dispose(); } map.dispose(); group.removeFromParent(); },
  };
}
