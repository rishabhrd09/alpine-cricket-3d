// The burn: shallow clear water over its own bed, riffled where it runs thin, and the boulders it runs between.
import * as THREE from 'three';
import { TAU, noise2, smooth } from '../core/math.ts';
import { ATMO_GLSL, inject, patchMaterial } from '../core/shading.ts';
import { rgb, shade } from './geo.ts';
import type { P3 } from './geo.ts';
import { LAKE, SITE, streamDistance } from './site-plan.ts';
import { landHeight, shoreDistance } from './terrain-height.ts';
import type { Kit } from './village-kit.ts';
import { smoothPath } from './village-paths.ts';
import type { Step } from './village-paths.ts';

const DEEP = 0.24;
/** The course as drawn; the bed is cut round the straight legs of the plan, so the water may not stray far from them. */
export const BURN: readonly Step[] = smoothPath(SITE.stream.flatMap((p, i, a) => (i === 0 || i === a.length - 1 ? [p] : [[p[0] * 0.86 + a[i - 1][0] * 0.14, p[1] * 0.86 + a[i - 1][1] * 0.14] as const, [p[0] * 0.86 + a[i + 1][0] * 0.14, p[1] * 0.86 + a[i + 1][1] * 0.14] as const])), 1.4);
export const burnSurface = (x: number, z: number): number => Math.max(LAKE.y + 0.012, LAKE.y - 0.35 + Math.max(0, shoreDistance(x, z)) * 0.022 + DEEP);

export function streamWater(): THREE.Mesh {
  const cols = [-4.2, -2.9, -1.6, 0, 1.6, 2.9, 4.2], pos: number[] = [], uv: number[] = [], depth: number[] = [], idx: number[] = [];
  let n = 0;
  for (const p of BURN) {
    if (shoreDistance(p.x, p.z) < -1.5 || p.x > 318) continue;
    const y = burnSurface(p.x, p.z);
    for (const v of cols) { const x = p.x - p.tz * v, z = p.z + p.tx * v; pos.push(x, y, z); uv.push(v, p.s); depth.push(y - landHeight(x, z)); }
    n++;
  }
  const w = cols.length;
  for (let i = 0; i + 1 < n; i++) for (let j = 0; j + 1 < w; j++) { const a = i * w + j; if (depth[a] < -0.35 && depth[a + 1] < -0.35 && depth[a + w] < -0.35 && depth[a + w + 1] < -0.35) continue; idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aDepth', new THREE.Float32BufferAttribute(depth, 1));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_v, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  const m = patchMaterial(new THREE.MeshStandardMaterial({ color: '#2c3a2b', roughness: 0.07, metalness: 0, transparent: true, depthWrite: false }), 'village-burn', (sh) => {
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'attribute float aDepth; varying vec3 vB; varying vec3 vBP;');
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', '  vB = vec3( uv, aDepth ); vBP = position;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', /* glsl */`
varying vec3 vB; varying vec3 vBP;
${ATMO_GLSL}
vec2 burnHash( vec2 p ) { return fract( sin( vec2( dot( p, vec2( 127.1, 311.7 ) ), dot( p, vec2( 269.5, 183.3 ) ) ) ) * 43758.5453 ) * 2.0 - 1.0; }
// gradient noise with its exact slope: height (x), d/dx and d/dy (yz)
vec3 burnNoise( vec2 p ) {
  vec2 i = floor( p ), f = p - i, u = f * f * f * ( f * ( f * 6.0 - 15.0 ) + 10.0 ), du = 30.0 * f * f * ( f * ( f - 2.0 ) + 1.0 );
  vec2 ga = burnHash( i ), gb = burnHash( i + vec2( 1.0, 0.0 ) ), gc = burnHash( i + vec2( 0.0, 1.0 ) ), gd = burnHash( i + 1.0 );
  float a = dot( ga, f ), b = dot( gb, f - vec2( 1.0, 0.0 ) ), c = dot( gc, f - vec2( 0.0, 1.0 ) ), d = dot( gd, f - 1.0 ), k = a - b - c + d;
  return vec3( a + u.x * ( b - a ) + u.y * ( c - a ) + u.x * u.y * k, ga + u.x * ( gb - ga ) + u.y * ( gc - ga ) + u.x * u.y * ( ga - gb - gc + gd ) + du * ( u.yx * k + vec2( b, c ) - a ) );
}
// one size of ripple: q is across and along the stream, sc its frequency each way, turned so that no two sizes line up
vec2 burnRipple( vec2 q, vec2 sc, float turn, float run ) {
  mat2 r = mat2( cos( turn ), sin( turn ), - sin( turn ), cos( turn ) );
  return ( burnNoise( r * ( ( q + vec2( 0.0, run ) ) * sc ) ).yz * r ) * sc;
}`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <normal_fragment_maps>', /* glsl */`
  float deepK = clamp( vB.z / ${DEEP.toFixed(2)}, 0.0, 1.0 ), run = - acTime * mix( 0.45, 0.9, deepK );
  {
    float fp = length( fwidth( vBP.xz ) );
    vec2 s = burnRipple( vB.xy, vec2( 0.9, 0.42 ), 0.35, run ) * 0.085 + burnRipple( vB.xy, vec2( 1.7, 2.3 ), -0.6, run * 0.35 ) * ( 0.03 / ( 1.0 + fp * 6.0 ) )
      + burnRipple( vB.xy, vec2( 5.2, 3.6 ), 0.9, run * 1.2 ) * ( 0.012 / ( 1.0 + fp * 26.0 ) );
    s *= mix( 1.35, 0.75, deepK );
    vec3 T = normalize( dFdx( vBP ) * dFdx( vB.y ) + dFdy( vBP ) * dFdy( vB.y ) ), S = normalize( cross( vec3( 0.0, 1.0, 0.0 ), T ) );
    T.y = 0.0;
    normal = normalize( mat3( viewMatrix ) * normalize( vec3( 0.0, 1.0, 0.0 ) - S * s.x - T * s.y ) );
  }`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <opaque_fragment>', /* glsl */`
  {
    float cosV = clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 ), fres = 0.02 + 0.98 * pow( 1.0 - cosV, 5.0 );
    // white water where it breaks over the shallows
    vec2 fq = vec2( vB.x * 1.9, ( vB.y + run * 1.1 ) * 0.62 );
    float st = burnNoise( fq + 0.35 * burnNoise( fq * 2.7 ).yz ).x + 0.45 * burnNoise( fq * vec2( 3.1, 4.6 ) ).x;
    float foam = smoothstep( 0.2, 0.62, st ) * smoothstep( 0.8, 0.25, deepK ) * smoothstep( 0.0, 0.1, vB.z );
    vec3 white = irradiance * 0.24;
    outgoingLight = mix( outgoingLight, white, foam * 0.6 );
    float body = 1.0 - exp( - max( vB.z, 0.0 ) * 5.5 / max( cosV, 0.25 ) );
    diffuseColor.a = smoothstep( 0.0, 0.035, vB.z ) * clamp( max( max( body * 0.72, fres * 1.2 ), foam * 0.8 ) + 0.1, 0.0, 1.0 );
  }`, 'before');
    // irradiance is computed inside the light chunk: keep it for the foam
    sh.fragmentShader = sh.fragmentShader.replace('white = irradiance * 0.24', 'white = reflectedLight.directDiffuse * 9.0 + reflectedLight.indirectDiffuse * 7.0');
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.name = 'village-burn';
  mesh.receiveShadow = true;
  mesh.renderOrder = -8;
  return mesh;
}

/** Water-worn boulder, half sunk where it lies. */
export function boulder(k: Kit, x: number, y: number, z: number, r: number, near = true): void {
  const g = k.dressed(near), n = near ? 9 : 7, m = near ? 6 : 4, seed = k.rnd() * 90, a0 = k.rnd() * TAU, c = shade(rgb('#8f8a80'), 0.72 + 0.4 * k.rnd()), flat = 0.55 + 0.25 * k.rnd(), long = 1 + 0.5 * k.rnd();
  const p = (i: number, j: number): P3 => {
    const a = (i / n) * TAU, t = (j / m) * Math.PI * 0.62, nx = Math.cos(a) * Math.sin(t), nz = Math.sin(a) * Math.sin(t), ny = Math.cos(t), q = 0.76 + 0.5 * noise2(nx * 1.7 + seed, nz * 1.7 + ny * 1.3, 5), X = nx * q * long, Z = nz * q;
    return [x + (X * Math.cos(a0) - Z * Math.sin(a0)) * r, y + ny * q * r * flat, z + (X * Math.sin(a0) + Z * Math.cos(a0)) * r];
  };
  const nor = (i: number, j: number): P3 => { const A = p(i - 0.5, j), B = p(i + 0.5, j), D = p(i, Math.max(0, j - 0.5)), E = p(i, j + 0.5), u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [E[0] - D[0], E[1] - D[1], E[2] - D[2]], q: P3 = [v[1] * u[2] - v[2] * u[1], v[2] * u[0] - v[0] * u[2], v[0] * u[1] - v[1] * u[0]], l = Math.hypot(...q); return j === 0 || l < 1e-9 ? [0, 1, 0] : [q[0] / l, q[1] / l, q[2] / l]; };
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
    const [a, b, d, e] = [p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)], [na, nb, nd, ne] = [nor(i, j), nor(i + 1, j), nor(i + 1, j + 1), nor(i, j + 1)], w = shade(c, 1 - 0.34 * smooth(m * 0.4, m, j + 0.5));
    g.triN(a, d, e, na, nd, ne, w); if (j) g.triN(a, b, d, na, nb, nd, w);
  }
  if (r > 0.4) k.block(x, z, r * 0.7, r * 0.7, y - 1, y + r * flat * 0.8);
}
/** Boulders down the burn: many small, a few that turn the current. */
export function burnRocks(k: Kit, from: number, to: number): void {
  for (const p of BURN) {
    if (p.x < from || p.x > to || shoreDistance(p.x, p.z) < 0.5) continue;
    for (let i = 0; i < 2 + (k.level > 1 ? 1 : 0); i++) {
      const v = (k.rnd() + k.rnd() + k.rnd() - 1.5) * 5.2, r = 0.09 + 0.3 * k.rnd() ** 2.4 + (Math.abs(v) > 1.4 ? 0.1 : 0), u = (k.rnd() - 0.5) * 1.4, x = p.x - p.tz * v + p.tx * u, z = p.z + p.tx * v + p.tz * u;
      if (streamDistance(x, z) > 4.4) continue;
      boulder(k, x, landHeight(x, z) + r * 0.06, z, r);
    }
  }
}
