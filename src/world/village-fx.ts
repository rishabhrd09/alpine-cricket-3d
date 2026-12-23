// Evening and smoke. No real lights: every surface of the village looks up the lamp nearest to it in a small map and
// lights itself; pools on the grass multiply what is already in the picture, so the ground keeps its own colour; a soft
// halo hangs round each flame. Chimneys and the launch give a thin smoke that leans with the wind.
import * as THREE from 'three';
import { mulberry32 } from '../core/math.ts';
import { ATMO_GLSL, FOG_GLSL, atmoUniform, fogUniforms, inject, patchMaterial } from '../core/shading.ts';
import type { P3 } from './geo.ts';
import { landHeight } from './terrain-height.ts';
import type { VillageLight } from './village-materials.ts';

export interface Lamp { at: P3; reach: number; power: number }
const BOX = { x0: -90, z0: 50, x1: 230, z1: 150 }, STEP = 0.5, W = (BOX.x1 - BOX.x0) / STEP, H = (BOX.z1 - BOX.z0) / STEP, FAR = 8.5;

/** The map in use. Shared for the same reason as the light in village-materials.ts. */
const MAP: { value: THREE.DataTexture | null } = { value: null };

/** The lamp that matters most for every half metre of the village: its place, and its strength in w. */
export class LampField {
  private readonly map: THREE.DataTexture;
  readonly uniforms: { uLampMap: { value: THREE.DataTexture | null }; uLamps: { value: number }; uFlooded: { value: number } };
  private readonly data = new Float32Array(W * H * 4);

  constructor(light: VillageLight) {
    const t = new THREE.DataTexture(this.data, W, H, THREE.RGBAFormat, THREE.FloatType);
    t.name = 'village-lamps';
    t.minFilter = t.magFilter = THREE.NearestFilter;
    t.needsUpdate = true;
    MAP.value = this.map = t;
    this.uniforms = { uLampMap: MAP, uLamps: light.lamps, uFlooded: light.flood };
  }

  /** Called once the village stands and its lamps are known. */
  fill(lamps: readonly Lamp[]): void {
    const best = new Float32Array(W * H);
    for (const l of lamps) {
      const [x, y, z] = l.at, h = Math.max(0.4, y - landHeight(x, z)), i0 = Math.max(0, Math.floor((x - FAR - BOX.x0) / STEP)), i1 = Math.min(W - 1, Math.ceil((x + FAR - BOX.x0) / STEP)), j0 = Math.max(0, Math.floor((z - FAR - BOX.z0) / STEP)), j1 = Math.min(H - 1, Math.ceil((z + FAR - BOX.z0) / STEP));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const dx = BOX.x0 + (i + 0.5) * STEP - x, dz = BOX.z0 + (j + 0.5) * STEP - z, d2 = dx * dx + dz * dz + h * h, w = Math.max(0, 1 - d2 / (FAR * FAR)), o = j * W + i;
        // judged by the light it throws on the ground there, so that where one lamp hands over to the next both agree
        const k = (l.power * (h / Math.sqrt(d2) + 0.2) * w * w) / (d2 + 0.35);
        if (k <= best[o]) continue;
        best[o] = k;
        this.data[o * 4] = x; this.data[o * 4 + 1] = y; this.data[o * 4 + 2] = z; this.data[o * 4 + 3] = l.power;
      }
    }
    this.map.needsUpdate = true;
  }

  /** Lets a material be lit by the lamps. */
  light<T extends THREE.Material>(m: T): T {
    if (m.userData.villageLamps) return m;
    m.userData.villageLamps = true;
    return patchMaterial(m, 'village-lamplight', (sh) => {
      Object.assign(sh.uniforms, this.uniforms);
      sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'varying vec3 vLampP;');
      sh.vertexShader = inject(sh.vertexShader, '#include <project_vertex>', '  vLampP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
      sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', `varying vec3 vLampP;\n${LAMP_GLSL}`);
      // At night the key light is the ground's floodlights. They are hooded and aimed at the pitch: the village gets the spill.
      sh.fragmentShader = inject(sh.fragmentShader, '#include <lights_fragment_end>', '  if ( uFlooded > 0.5 ) { float spill = 0.05 + 0.95 * smoothstep( 92.0, 58.0, length( vLampP.xz ) ); reflectedLight.directDiffuse *= spill; reflectedLight.directSpecular *= spill; }');
      sh.fragmentShader = inject(sh.fragmentShader, '#include <lights_physical_fragment>', '  if ( uLamps > 0.01 ) totalEmissiveRadiance += diffuseColor.rgb * lampLight( vLampP, normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz ), 0.2 );');
    });
  }
  dispose(): void { this.map.dispose(); }
}

const LAMP_GLSL = /* glsl */`
#ifndef VILLAGE_LAMPS
#define VILLAGE_LAMPS
uniform sampler2D uLampMap;
uniform float uLamps, uFlooded;
vec3 lampLight( vec3 P, vec3 N, float wrap ) {
  vec2 q = ( P.xz - vec2( ${BOX.x0.toFixed(1)}, ${BOX.z0.toFixed(1)} ) ) / vec2( ${(BOX.x1 - BOX.x0).toFixed(1)}, ${(BOX.z1 - BOX.z0).toFixed(1)} );
  if ( q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0 ) return vec3( 0.0 );
  vec4 l = texture2D( uLampMap, q );
  vec3 L = l.xyz - P;
  float d2 = dot( L, L ), nl = clamp( ( dot( N, L ) / sqrt( d2 + 1e-4 ) + wrap ) / ( 1.0 + wrap ), 0.0, 1.0 ), w = clamp( 1.0 - d2 / ${(FAR * FAR).toFixed(2)}, 0.0, 1.0 );
  return vec3( 1.0, 0.6, 0.27 ) * ( uLamps * l.w * nl * w * w * 2.6 / ( d2 + 0.35 ) );
}
#endif
`;

const QUAD = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]);
function billboards(name: string, n: number, attrs: Record<string, [Float32Array, number]>): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.name = name;
  g.setAttribute('position', new THREE.BufferAttribute(QUAD, 3));
  for (const [k, [a, size]] of Object.entries(attrs)) g.setAttribute(k, new THREE.InstancedBufferAttribute(a, size));
  g.instanceCount = n;
  return g;
}

/** Halos and pools: visible only while the lamps burn. */
export class LampGlow {
  readonly group = new THREE.Group();
  private readonly owned: { dispose(): void }[] = [];
  private readonly lamps: { value: number };

  constructor(field: LampField, lamps: readonly Lamp[], composer: boolean) {
    this.lamps = field.uniforms.uLamps;
    const at = new Float32Array(lamps.length * 4);
    lamps.forEach((l, i) => at.set([l.at[0], l.at[1], l.at[2], l.power], i * 4));
    const halo = new THREE.ShaderMaterial({
      name: 'village-halo', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uAtmo: atmoUniform, uLamps: this.lamps },
      vertexShader: /* glsl */`
        attribute vec4 aLamp;
        varying vec2 vQ; varying float vK;
        void main() {
          vQ = position.xy;
          vec4 v = viewMatrix * vec4( aLamp.xyz, 1.0 );
          float d = - v.z, size = mix( 0.34, 0.95, clamp( aLamp.w, 0.0, 1.0 ) ) * ( 1.0 + d * 0.006 );
          // towards the eye, so that the lantern does not cut the halo in two
          v.xyz *= 1.0 - min( 0.3 / max( d, 0.6 ), 0.4 );
          v.xy += position.xy * size;
          vK = ( 0.35 + 0.65 * aLamp.w ) * smoothstep( 0.4, 2.5, d ) / ( 1.0 + d * 0.012 );
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */`
        ${ATMO_GLSL}
        uniform float uLamps;
        varying vec2 vQ; varying float vK;
        void main() {
          float r = length( vQ ), a = max( 0.0, 1.0 - r );
          float g = 0.012 / ( r * r + 0.012 ) * a + 0.16 * a * a * a;
          gl_FragColor = vec4( vec3( 1.0, 0.56, 0.24 ) * g * vK * uLamps * 0.85, 1.0 );
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const hm = new THREE.Mesh(billboards('village-halos', lamps.length, { aLamp: [at, 4] }), halo);
    hm.name = 'village-halos'; hm.frustumCulled = false; hm.renderOrder = 6;
    this.group.add(hm);
    this.owned.push(halo, hm.geometry);

    // pools: a disc of ground under each lamp, brightened in proportion to its own colour
    const pos: number[] = [], idx: number[] = [], N = 9;
    for (const l of lamps) {
      if (l.reach <= 0) continue;
      const b = pos.length / 3, R = Math.min(l.reach * 1.25, FAR);
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) { const x = l.at[0] + ((i / N) * 2 - 1) * R, z = l.at[2] + ((j / N) * 2 - 1) * R; pos.push(x, landHeight(x, z) + 0.05, z); }
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = b + j * (N + 1) + i; idx.push(a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2); }
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    pg.setIndex(idx);
    pg.computeBoundingSphere();
    const pool = new THREE.ShaderMaterial({
      name: 'village-pool', transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
      // a stencil would keep two pools from adding up where they meet; the lamp map does it for nothing
      uniforms: { ...field.uniforms },
      vertexShader: 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * viewMatrix * vec4( position, 1.0 ); }',
      fragmentShader: `${LAMP_GLSL}\nvarying vec3 vP; void main() { gl_FragColor = vec4( lampLight( vP, vec3( 0.0, 1.0, 0.0 ), 0.1 ) * ${composer ? '9.0' : '2.2'}, 0.0 ); }`,
    });
    const pm = new THREE.Mesh(pg, pool);
    pm.name = 'village-pools'; pm.renderOrder = -4;
    this.group.add(pm);
    this.owned.push(pool, pg);
    this.group.name = 'village-glow';
  }
  update(): void { this.group.visible = this.lamps.value > 0.01; }
  dispose(): void { for (const o of this.owned) o.dispose(); }
}

/** Smoke from the chimneys, and one plume that follows the launch. */
export class Smoke {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;

  constructor(light: VillageLight, chimneys: readonly P3[], funnel: THREE.Vector3, puffs: number) {
    const n = (chimneys.length + 1) * puffs, at = new Float32Array(n * 4), k = new Float32Array(n * 2), r = mulberry32(5150);
    for (let c = 0; c <= chimneys.length; c++) for (let i = 0; i < puffs; i++) {
      const o = c * puffs + i, p = c < chimneys.length ? chimneys[c] : [0, 0, 0];
      at.set([p[0], p[1], p[2], c < chimneys.length ? 0 : 1], o * 4);
      k.set([(i + 0.6 * r()) / puffs, r() * 100 + c], o * 2);
    }
    this.material = new THREE.ShaderMaterial({
      name: 'village-smoke', transparent: true, depthWrite: false,
      uniforms: { ...fogUniforms(), uSunCol: light.sun, uSkyCol: light.sky, uFunnel: { value: funnel } },
      vertexShader: /* glsl */`
        ${ATMO_GLSL}
        attribute vec4 aFrom; attribute vec2 aPuff;
        uniform vec3 uFunnel;
        varying vec2 vQ; varying vec3 vP; varying float vA, vSeed, vAge;
        void main() {
          float speed = 0.075 + 0.02 * fract( aPuff.y * 7.3 ), age = fract( aPuff.x + acTime * speed ), turn = floor( aPuff.x + acTime * speed );
          vec3 p = mix( aFrom.xyz, uFunnel, aFrom.w );
          float big = 1.0 - 0.45 * aFrom.w, up = ( 1.0 - exp( - age * 2.1 ) ) * 5.6 * big;
          p.y += up;
          p.xz += acWind.xy * ( 1.2 + 7.0 * acWind.z ) * age * ( 0.35 + age ) * big;
          float s1 = acNoise( vec2( age * 3.0 + aPuff.y, turn ) ) - 0.5, s2 = acNoise( vec2( age * 3.0, aPuff.y + turn + 9.0 ) ) - 0.5;
          p.xz += vec2( s1, s2 ) * age * 2.2; p.y += s1 * age;
          float size = mix( 0.16, 1.55, pow( age, 0.72 ) ) * big * ( 0.8 + 0.5 * fract( aPuff.y * 3.1 ) ), a = aPuff.y * 6.0 + age * ( s1 > 0.0 ? 1.4 : -1.4 );
          vec4 v = viewMatrix * vec4( p, 1.0 );
          v.xy += mat2( cos( a ), sin( a ), - sin( a ), cos( a ) ) * position.xy * size;
          vQ = position.xy; vSeed = aPuff.y + turn; vAge = age;
          vA = smoothstep( 0.0, 0.05, age ) * pow( 1.0 - age, 1.7 ) * 0.42 / ( 1.0 + acWind.z * 0.7 );
          vP = ( vec4( v.xyz - viewMatrix[ 3 ].xyz, 0.0 ) * viewMatrix ).xyz;
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */`
        ${ATMO_GLSL}
        ${FOG_GLSL}
        uniform vec3 uSunCol, uSkyCol;
        varying vec2 vQ; varying vec3 vP; varying float vA, vSeed, vAge;
        void main() {
          float r = length( vQ );
          if ( r > 1.0 ) discard;
          vec2 q = vQ * 1.6 + vSeed * 3.7;
          float n = acNoise( q ) * 0.55 + acNoise( q * 2.3 + vAge * 2.0 ) * 0.3 + acNoise( q * 5.1 ) * 0.15;
          float a = smoothstep( 1.0, 0.15, r + ( n - 0.5 ) * 1.1 ) * vA * ( 0.55 + 0.9 * n );
          vec3 ray = vP - cameraPosition; float d = length( ray );
          ray /= d;
          float mu = max( dot( ray, acSunDir ), 0.0 );
          vec3 c = uSkyCol * 0.42 + uSunCol * ( 0.10 + 0.05 * vQ.y + 0.3 * pow( mu, 5.0 ) ) * smoothstep( -0.02, 0.1, acSunDir.y );
          gl_FragColor = vec4( acAerial( c, cameraPosition, ray, d ), a );
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(billboards('village-smoke', n, { aFrom: [at, 4], aPuff: [k, 2] }), this.material);
    this.mesh.name = 'village-smoke';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }
  dispose(): void { this.mesh.geometry.dispose(); this.material.dispose(); }
}
