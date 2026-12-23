// Flags. All of them are one mesh: every vertex knows its pole and its place on the cloth, and the vertex shader hangs it
// from the wind that also moves the grass and the trees. In light air a flag droops and stirs; in a breeze it flies.
import * as THREE from 'three';
import { ATMO_GLSL, inject, patchMaterial } from '../core/shading.ts';
import type { SignAtlas, SignName } from './stadium-signs.ts';

/** Where a flag is bent on: the top of its hoist. */
export interface FlagSpot { x: number; y: number; z: number; /** length away from the pole */ fly: number; /** height along the pole */ hoist: number; sign: SignName; phase: number }

const CLOTH = /* glsl */`
attribute vec4 aFlag;   // place along the fly and down the hoist (0..1), then their lengths
attribute vec4 aPole;   // top of the hoist, phase
varying float vFold;
vec3 clothAt( vec2 q ) {
  float ph = aPole.w, t = acTime, blow = clamp( acWind.z * ( 0.82 + 0.26 * sin( t * 0.41 + ph ) + 0.14 * sin( t * 1.13 + ph * 2.3 ) ), 0.05, 1.4 );
  float veer = 0.26 * sin( t * 0.23 + ph ) + 0.1 * sin( t * 0.9 + ph * 3.0 );
  vec2 w = normalize( acWind.xy + 1e-4 );
  w = vec2( w.x * cos( veer ) - w.y * sin( veer ), w.x * sin( veer ) + w.y * cos( veer ) );
  float u = q.x, L = aFlag.z, up = smoothstep( 0.0, 0.85, blow ), sag = mix( 1.32, 0.09, up ) * ( 0.62 + 0.38 * u );
  float beat = u * 8.0 - t * ( 2.2 + 4.6 * blow ) + ph * 5.0 + q.y * 1.1;
  float wave = sin( beat ) + 0.36 * sin( beat * 1.9 + q.y * 2.0 + ph );
  float amp = L * ( 0.045 + 0.05 * up ) * u * ( 1.35 - 0.5 * u );
  // folds take up some of the length, and slack cloth falls in on the pole
  float out1 = L * u * cos( sag ) * ( 0.95 - 0.10 * ( 1.0 - up ) * q.y );
  return aPole.xyz + vec3( w.x * out1 - w.y * amp * wave, - q.y * aFlag.w - L * u * sin( sag ) + 0.02 * L * u * sin( beat * 0.7 ), w.y * out1 + w.x * amp * wave );
}`;

export function buildFlags(spots: readonly FlagSpot[], atlas: SignAtlas): { mesh: THREE.Mesh; dispose(): void } {
  const flag: number[] = [], pole: number[] = [], uv: number[] = [], pos: number[] = [], idx: number[] = [];
  for (const s of spots) {
    const [u0, v0, u1, v1] = atlas.uv(s.sign), nu = s.fly > 2 ? 26 : 16, nv = s.fly > 2 ? 10 : 6, base = pos.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const a = i / nu, b = j / nv;
      flag.push(a, b, s.fly, s.hoist); pole.push(s.x, s.y, s.z, s.phase); uv.push(u0 + (u1 - u0) * a, v1 - (v1 - v0) * b);
      pos.push(s.x + a * s.fly, s.y - b * s.hoist, s.z);
      if (i < nu && j < nv) { const k = base + j * (nu + 1) + i; idx.push(k, k + nu + 1, k + 1, k + 1, k + nu + 1, k + nu + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).fill(1), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aFlag', new THREE.Float32BufferAttribute(flag, 4));
  g.setAttribute('aPole', new THREE.Float32BufferAttribute(pole, 4));
  g.setIndex(idx);

  const m = new THREE.MeshStandardMaterial({ map: atlas.texture, roughness: 0.82, side: THREE.DoubleSide });
  m.name = 'flags';
  const place = (src: string): string => inject(inject(src, '#include <common>', `${ATMO_GLSL}${CLOTH}`), '#include <begin_vertex>', '  transformed = clothAt( aFlag.xy );\n  vFold = aFlag.x;');
  patchMaterial(m, 'flags', (sh) => {
    sh.vertexShader = inject(place(sh.vertexShader), '#include <beginnormal_vertex>', `  {
    vec2 q = aFlag.xy, e = vec2( 0.02, 0.0 );
    objectNormal = normalize( cross( clothAt( q + e.yx ) - clothAt( q - e.yx ), clothAt( q + e ) - clothAt( q - e ) ) );
  }`);
    // thin bunting: the sun shows through from behind
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', 'varying float vFold;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <lights_fragment_maps>', /* glsl */`
  #if NUM_DIR_LIGHTS > 0
    reflectedLight.directDiffuse += diffuseColor.rgb * diffuseColor.rgb * directionalLights[ 0 ].color * ( max( dot( - normal, directionalLights[ 0 ].direction ), 0.0 ) * 0.2 );
  #endif
  // the bunting is double where it is sewn round the halyard
  reflectedLight.directDiffuse *= mix( 0.8, 1.0, step( 0.03, vFold ) );`);
  });
  const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  patchMaterial(depth, 'flags-depth', (sh) => { sh.vertexShader = place(sh.vertexShader); });
  const mesh = new THREE.Mesh(g, m);
  mesh.name = 'flags';
  mesh.customDepthMaterial = depth;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return { mesh, dispose() { g.dispose(); m.dispose(); depth.dispose(); } };
}
