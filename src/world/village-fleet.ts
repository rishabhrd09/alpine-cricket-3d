// Everything that floats, in one draw call: each vertex carries the number of its hull, and each hull a matrix that the
// waves set anew every frame. Gulls are the same idea in the air, one instance each, beating their wings in the shader.
import * as THREE from 'three';
import { TAU, damp, mulberry32 } from '../core/math.ts';
import { atmoUniform, ATMO, ATMO_GLSL, inject, patchMaterial } from '../core/shading.ts';
import { GeoBuilder, rgb } from './geo.ts';
import type { P3 } from './geo.ts';
import { LAKE, SITE } from './site-plan.ts';
import { shoreDistance } from './terrain-height.ts';
import { waterHeight } from './water.ts';
import { C } from './village-house.ts';
import { Kit } from './village-kit.ts';
import { buoy, duck, launch, rowingBoat, yacht } from './village-boats.ts';
import type { BoatLook } from './village-boats.ts';

interface Floater {
  x: number; z: number; yaw: number;
  /** keel below the water; length and breadth over which it averages the waves; how far it answers them */
  draft: number; len: number; wide: number; give: number;
  /** lies to a buoy and swings with the wind */
  swing: number;
  /** ducks: radius and speed of an idle round, metres */
  roam: number; speed: number;
  offshore: number; phase: number; pitch: number; roll: number; y: number;
}
const LIMIT = 32;

export class Fleet {
  readonly mesh: THREE.Mesh;
  readonly launchAt = new THREE.Vector3();
  /** outlet of the launch's funnel */
  readonly funnel = new THREE.Vector3();
  private readonly list: Floater[] = [];
  private readonly matrices = new Float32Array(LIMIT * 16);
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly depth: THREE.Material;
  private wind = 0;
  private boat = 0;

  constructor(level: number, life: boolean, trim: THREE.Material) {
    const k = new Kit(level), j = SITE.jetty, c = Math.cos(j.yaw), s = Math.sin(j.yaw), at = (u: number, v: number): [number, number] => [j.x + u * c + v * s, j.z - u * s + v * c];
    const add = (x: number, z: number, yaw: number, o: Partial<Floater>, make: (k: Kit) => void): void => {
      k.tag(this.list.length);
      make(k);
      this.list.push({ x, z, yaw, draft: 0.13, len: 3.4, wide: 1.1, give: 1, swing: 0, roam: 0, speed: 0, offshore: -shoreDistance(x, z), phase: this.list.length * 1.7, pitch: 0, roll: 0, y: LAKE.y, ...o });
    };
    const boats = (l: BoatLook) => (q: Kit): void => rowingBoat(q, l), white = rgb('#dcd8cb');
    // alongside: two at the lower stage, one ahead of the launch
    let p = at(11.7, 3.42); add(p[0], p[1], j.yaw + 0.03, {}, boats({ hull: white, line: C.navy }));
    p = at(16.9, 3.5); add(p[0], p[1], j.yaw + Math.PI - 0.06, {}, boats({ hull: rgb('#41604f'), line: C.white }));
    p = at(4.6, -2.18); add(p[0], p[1], j.yaw - 0.05, {}, boats({ hull: rgb('#b9a06d'), line: C.oxblood }));
    this.boat = this.list.length;
    p = at(13.6, -2.62); add(p[0], p[1], j.yaw, { draft: 0.42, len: 6, wide: 1.8, give: 0.6 }, launch);
    // on moorings off the promenade; each buoy keeps its own time
    const moor = (x: number, z: number, look: BoatLook, col: string): void => { add(x, z, 0, { swing: 1 }, boats(look)); const b = this.list.length; add(x, z, 0, { draft: 0, len: 0.4, wide: 0.4, give: 1.4 }, (q) => buoy(q, rgb(col))); this.list[b].swing = -1; };
    moor(14, 121, { hull: white, line: C.crimson, mast: true, oars: false }, '#a8492c');
    moor(52, 128, { hull: rgb('#2f4a63'), line: C.white }, '#d8d4c6');
    if (life) {
      moor(79, 137, { hull: white, line: C.green, mast: true, oars: false }, '#a8492c');
      moor(-14, 131, { hull: rgb('#a9b8a6'), line: C.navy }, '#d8d4c6');
      add(-150, 330, 2.5, { draft: 0.5, len: 7, wide: 2, give: 0.7, roam: 150, speed: 1.5 }, (q) => yacht(q, white));
      add(330, 420, 0.4, { draft: 0.5, len: 7, wide: 2, give: 0.7, roam: 190, speed: -1.7 }, (q) => yacht(q, rgb('#23384d')));
      const r = mulberry32(91);
      for (let i = 0; i < 7; i++) { const g = i < 4; add((g ? 22 : 88) + r() * 9, (g ? 106 : 117) + r() * 6, 0, { draft: 0.012, len: 0.35, wide: 0.2, give: 0.8, roam: 1.4 + 2.6 * r(), speed: (0.16 + 0.12 * r()) * (i % 2 ? 1 : -1) }, (q) => duck(q, i % 3 === 0)); }
    }
    const uniforms = { value: this.matrices }, place = (v: string, normal: boolean): string => {
      let o = inject(v, '#include <common>', `${normal ? '' : 'attribute vec4 color;\n'}uniform mat4 uFleet[ ${LIMIT} ];\n#define FLEET uFleet[ int( ( 1.0 - color.a ) * 65535.0 + 0.5 ) ]`);
      if (normal) o = inject(o, '#include <beginnormal_vertex>', '  objectNormal = mat3( FLEET ) * objectNormal;');
      return inject(o, '#include <begin_vertex>', '  transformed = ( FLEET * vec4( transformed, 1.0 ) ).xyz;');
    };
    patchMaterial(trim, 'village-fleet', (sh) => { sh.uniforms.uFleet = uniforms; sh.vertexShader = place(sh.vertexShader, true); });
    this.depth = patchMaterial(new THREE.MeshDepthMaterial(), 'village-fleet-depth', (sh) => { sh.uniforms.uFleet = uniforms; sh.vertexShader = place(sh.vertexShader, false); });
    this.mesh = new THREE.Mesh(k.take('trim'), trim);
    this.mesh.name = 'village-fleet';
    this.mesh.customDepthMaterial = this.depth;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.matrixAutoUpdate = false;
    // spread over the bay rather than where the geometry says; the yachts are far beyond, but never nearer to the edge
    this.mesh.geometry.boundingSphere = new THREE.Sphere(life ? new THREE.Vector3(60, LAKE.y, 250) : new THREE.Vector3(12, LAKE.y, 112), life ? 470 : 62);
    this.update(0, 0);
  }

  update(dt: number, t: number): void {
    const target = Math.atan2(-ATMO[21], ATMO[20]);
    // the shortest way round, slowly: moored boats come about over a minute
    this.wind += Math.atan2(Math.sin(target - this.wind), Math.cos(target - this.wind)) * (dt > 0 ? 1 - Math.exp(-dt * 0.05) : 1);
    for (let i = 0; i < this.list.length; i++) {
      const f = this.list[i];
      let { x, z, yaw } = f;
      if (f.swing > 0) {
        // lying downwind of its buoy, head to wind, sheering from side to side
        yaw = this.wind + Math.PI + 0.3 * Math.sin(t * 0.11 + f.phase) + 0.12 * Math.sin(t * 0.29 + f.phase * 2);
        x -= Math.cos(yaw) * 3.4; z += Math.sin(yaw) * 3.4;
      } else if (f.swing === 0 && f.roam > 0) {
        const a = (t * f.speed) / f.roam + f.phase, w = 1 + 0.25 * Math.sin(a * 2 + f.phase), d = f.speed > 0 ? 1 : -1;
        x += Math.cos(a) * f.roam * w; z += Math.sin(a) * f.roam * w;
        yaw = Math.atan2(-Math.cos(a) * d, -Math.sin(a) * d);
      } else if (f.len > 1) { const g = 0.035 * Math.sin(t * 0.42 + f.phase); x += Math.cos(yaw) * g; z -= Math.sin(yaw) * g; yaw += 0.012 * Math.sin(t * 0.31 + f.phase * 3); }
      const cx = Math.cos(yaw), sx = Math.sin(yaw), a = f.len * 0.42, b = f.wide * 0.42, o = f.offshore;
      const bow = waterHeight(x + cx * a, z - sx * a, t, o), stern = waterHeight(x - cx * a, z + sx * a, t, o), port = waterHeight(x - sx * b, z - cx * b, t, o), star = waterHeight(x + sx * b, z + cx * b, t, o);
      const y = (bow + stern + port + star) / 4, pitch = Math.atan2(bow - stern, a * 2) * f.give, roll = Math.atan2(port - star, b * 2) * f.give * 0.7 + 0.014 * Math.sin(t * 1.9 + f.phase) * f.give;
      // a hull has weight: it follows the water a moment late
      f.y = dt > 0 ? damp(f.y, y, 5, dt) : y; f.pitch = dt > 0 ? damp(f.pitch, pitch, 4, dt) : pitch; f.roll = dt > 0 ? damp(f.roll, roll, 3.2, dt) : roll;
      this.m.compose(this.p.set(x, f.y - f.draft, z), this.q.setFromEuler(this.e.set(f.roll, yaw, f.pitch, 'YZX')), this.one);
      this.m.toArray(this.matrices, i * 16);
      if (i === this.boat) { this.launchAt.copy(this.p); this.funnel.set(0.16, 3.05, 0).applyMatrix4(this.m); }
    }
  }
  dispose(): void { this.mesh.geometry.dispose(); this.depth.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

/** Black-billed gulls wheeling over the water, and the odd one on its way somewhere. */
export class Gulls {
  readonly mesh: THREE.InstancedMesh;
  private readonly rounds: { x: number; z: number; r: number; y: number; w: number; phase: number }[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly material: THREE.MeshStandardMaterial;

  constructor(n: number) {
    const g = new GeoBuilder(), white = rgb('#e9e9e6'), grey = rgb('#a9b0b5'), black = rgb('#1c1d1f'), both = (a: P3, b: P3, c: P3, d: P3, top: typeof white, under: typeof white): void => { g.quad(a, b, c, d, top, [0, 1, 0]); g.quad(a, b, c, d, under, [0, -1, 0]); };
    g.sphere(0, 0, 0, 0.19, 0.055, 0.06, 9, 6, white); g.sphere(0.19, 0.015, 0, 0.055, 0.04, 0.038, 8, 5, white); g.tube([[0.23, 0.01, 0], [0.29, -0.002, 0]], (t) => 0.012 - 0.008 * t, 5, black);
    both([-0.15, 0.01, 0.04], [-0.3, 0.012, 0.075], [-0.3, 0.012, -0.075], [-0.15, 0.01, -0.04], white, white);
    // wings: the shader folds them by their distance from the body
    for (const z of [1, -1]) {
      both([0.1, 0.02, 0.03 * z], [0.13, 0.02, 0.2 * z], [-0.04, 0.02, 0.2 * z], [-0.09, 0.02, 0.03 * z], grey, white);
      both([0.13, 0.02, 0.2 * z], [0.06, 0.02, 0.4 * z], [-0.07, 0.02, 0.38 * z], [-0.04, 0.02, 0.2 * z], grey, white);
      both([0.06, 0.02, 0.4 * z], [-0.07, 0.02, 0.5 * z], [-0.1, 0.02, 0.49 * z], [-0.07, 0.02, 0.38 * z], black, black);
    }
    this.material = patchMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), 'village-gull', (sh) => {
      sh.uniforms.uAtmo = atmoUniform;
      sh.vertexShader = inject(sh.vertexShader, '#include <common>', ATMO_GLSL);
      sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', /* glsl */`
  {
    float id = float( gl_InstanceID ), reach = abs( transformed.z ), beat = acTime * ( 9.0 + mod( id * 1.7, 3.0 ) ) + id * 2.1;
    // a few strokes, then a glide with the wings held up in a shallow arch
    float power = smoothstep( -0.2, 0.5, sin( acTime * 0.55 + id * 1.3 ) );
    float lift = mix( 0.12, 0.42 * sin( beat - reach * 2.6 ), power );
    transformed.y += lift * reach * 1.5 - reach * reach * 0.5 * ( 1.0 - power * 0.5 );
    transformed.z *= 1.0 - 0.18 * abs( lift );
  }`);
    });
    this.mesh = new THREE.InstancedMesh(g.build('village-gulls'), this.material, n);
    this.mesh.name = 'village-gulls';
    this.mesh.frustumCulled = false;
    const r = mulberry32(1213);
    for (let i = 0; i < n; i++) this.rounds.push({ x: -40 + 110 * r(), z: 112 + 26 * r(), r: 9 + 20 * r(), y: 5 + 11 * r(), w: (0.22 + 0.14 * r()) * (i % 3 ? 1 : -1), phase: r() * TAU });
    this.update(0);
  }
  update(t: number): void {
    for (let i = 0; i < this.rounds.length; i++) {
      const o = this.rounds[i], a = t * o.w + o.phase, w = 1 + 0.3 * Math.sin(a * 0.7 + o.phase), d = Math.sign(o.w), x = o.x + Math.cos(a) * o.r * w + 6 * Math.sin(t * 0.05 + o.phase), z = o.z + Math.sin(a) * o.r * 0.7 * w;
      this.p.set(x, LAKE.y + o.y + 1.4 * Math.sin(a * 1.3 + o.phase), z);
      this.m.compose(this.p, this.q.setFromEuler(this.e.set(-0.42 * d, Math.atan2(-Math.cos(a) * d * 0.7, -Math.sin(a) * d), 0.05 * Math.cos(a * 1.3), 'YZX')), this.one);
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  dispose(): void { this.mesh.geometry.dispose(); this.material.dispose(); this.mesh.dispose(); }
}
