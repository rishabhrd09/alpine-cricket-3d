// Light under a roof. The environment map only knows open sky above and lawn below, so a verandah three metres deep would
// come out as bright and as green as the front lawn. Here every point under the pavilion's verandah and balcony, or among
// the seats of the stand, works out how much of the outside it can see, and in the evening is lit by the lamps that hang
// there. Added to the ground's own building materials only.
import type * as THREE from 'three';
import { inject, patchMaterial } from '../core/shading.ts';
import { SITE } from './site-plan.ts';
import { PAVILION, STAND, standFrame } from './stadium-bank.ts';

/** Lamps hang this far apart along the pavilion's front and along the stand. */
export const LAMPS = { pavilion: { gap: 3.3, n: 3, x: 4.55, drop: 0.5 }, stand: { gap: 3.7, n: 2, f: 4.7, y: 4.75 } } as const;

const n = (v: number): string => v.toFixed(4);
const P = PAVILION, L = LAMPS;

function shelterGlsl(): string {
  const p = SITE.pavilion, s = standFrame(), rot = (yaw: number): string => `mat2( ${n(Math.cos(yaw))}, ${n(Math.sin(yaw))}, ${n(-Math.sin(yaw))}, ${n(Math.cos(yaw))} )`;
  return /* glsl */`
vec3 shGlow;
// share of the outside seen from d metres in, with \`up\` metres to the ceiling and \`dn\` to the floor
float shSee( float d, float up, float dn ) { return ( atan( max( up, 0.03 ), d ) + atan( max( dn, 0.03 ), d ) ) * 0.31831; }
// lamps in a row along z, \`count\` each side of the middle one
float shLamps( vec3 q, vec3 nq, vec3 at, float gap, float count ) {
  float c = clamp( floor( q.z / gap + 0.5 ), - count, count ), g = 0.0;
  for ( int i = - 1; i <= 1; i ++ ) {
    float k = c + float( i );
    vec3 l = vec3( at.xy, k * gap ) - q;
    float d2 = dot( l, l );
    g += step( abs( k ), count + 0.5 ) * ( 0.22 + 0.78 * max( dot( nq, l ) / sqrt( d2 ), 0.0 ) ) / ( 0.3 + d2 );
  }
  return g;
}
// x: light from the surroundings, y: light from the masts, which cast no shadows this far from the play
vec2 shelterAt( vec3 p, vec3 nw ) {
  shGlow = vec3( 0.0 );
  vec2 light = vec2( mix( 1.0, 0.6, smoothstep( 0.35, 0.95, - nw.y ) ), 1.0 );
  vec2 r = ${rot(p.yaw)} * ( p.xz - vec2( ${n(p.x)}, ${n(p.z)} ) );
  if ( abs( r.y ) < ${n(P.inner + 0.4)} && r.x > ${n(P.front - 0.4)} && r.x < ${n(P.deck + 2.6)} && p.y > 0.4 && p.y < 9.0 ) {
    float upper = step( ${n(P.balcony - 0.12)}, p.y ), d = ${n(P.deck)} - r.x;
    float lo = mix( ${n(P.floor)}, ${n(P.balcony)}, upper ), hi = mix( ${n(P.balcony - 0.24)}, 7.93 - max( 0.0, r.x - 3.1 ) * 0.1625, upper );
    float in0 = smoothstep( - 0.12, 0.16, d ) * smoothstep( ${n(P.inner + 0.12)}, ${n(P.inner - 0.04)}, abs( r.y ) ) * step( ${n(P.floor - 0.2)}, p.y ) * step( p.y, hi + mix( 0.3, 0.05, upper ) );
    d = max( d, 0.05 );
    light.x *= mix( 1.0, 0.09 + 0.91 * shSee( d, hi - p.y, p.y - lo ), in0 );
    light.y = mix( 1.0, smoothstep( - 0.35, 0.45, hi - p.y - 0.34 * d ), in0 );
    vec3 q = vec3( r.x, p.y, r.y ), nq = vec3( ${rot(p.yaw)} * nw.xz, 0.0 ).xzy + vec3( 0.0, nw.y, 0.0 );
    shGlow = vec3( shLamps( q, nq, vec3( ${n(L.pavilion.x)}, hi - ${n(L.pavilion.drop)}, 0.0 ), ${n(L.pavilion.gap)}, ${n(L.pavilion.n)} ) * smoothstep( ${n(P.deck + 1.8)}, ${n(P.deck - 0.2)}, r.x ) );
  }
  r = ${rot(s.yaw)} * ( p.xz - vec2( ${n(s.x)}, ${n(s.z)} ) );
  float f = - r.x;
  if ( abs( r.y ) < ${n(STAND.half + 0.6)} && f > ${n(STAND.front - 1.2)} && f < ${n(STAND.front + STAND.depth + 0.6)} && p.y > 0.2 && p.y < 7.2 ) {
    float d = max( f - ${n(STAND.front)}, 0.05 ), lo = ${n(STAND.y0)} + ${n(STAND.rise)} * max( 0.0, f - ${n(STAND.f0)} );
    // the lining follows the roof up to the ridge; what is above it is out in the weather
    float roof = 4.86 + 0.6 * ( 3.5 - abs( f - 4.85 ) );
    float in0 = step( p.y, roof + 0.05 ) * smoothstep( - 0.1, 0.4, f - ${n(STAND.front)} ) * smoothstep( ${n(STAND.half + 0.1)}, ${n(STAND.half - 0.2)}, abs( r.y ) );
    float side = max( ${n(STAND.half)} - abs( r.y ), 0.05 ), up = roof - p.y;
    light.x *= mix( 1.0, 0.12 + 0.88 * max( shSee( d, up, p.y - lo + 0.3 ), 0.75 * shSee( side, up, 1.0 ) ), in0 );
    light.y = mix( light.y, smoothstep( - 0.4, 0.5, up - 0.34 * d ), in0 );
    vec3 q = vec3( r.x, p.y, r.y ), nq = vec3( ${rot(s.yaw)} * nw.xz, 0.0 ).xzy + vec3( 0.0, nw.y, 0.0 );
    shGlow += vec3( shLamps( q, nq, vec3( ${n(-L.stand.f)}, ${n(L.stand.y)}, 0.0 ), ${n(L.stand.gap)}, ${n(L.stand.n)} ) * smoothstep( ${n(STAND.front - 1.0)}, ${n(STAND.front + 0.6)}, f ) );
  }
  return light;
}`;
}

/** Adds shelter and lamplight to a `surface()` material that belongs to the ground alone. Safe to call again on the same material. */
export function sheltered(m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  if (m.userData.sheltered) return m;
  m.userData.sheltered = true;
  const glsl = shelterGlsl();
  return patchMaterial(m, 'sheltered', (sh) => {
    sh.fragmentShader = inject(sh.fragmentShader, '#include <lights_pars_begin>', glsl);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <lights_fragment_maps>', /* glsl */`
  {
    vec2 shL = shelterAt( vSurfP, gSurfNormal );
    // paving, steps and paintwork lie between these walls and the lawn: they see less of its green than the map says
    vec3 shW = vec3( 0.2126, 0.7152, 0.0722 );
    iblIrradiance = mix( dot( iblIrradiance, shW ) * vec3( 1.05, 1.0, 0.94 ), iblIrradiance, 0.4 ) * shL.x;
    irradiance *= shL.x;
    radiance *= shL.x;
    float shM = mix( 1.0, shL.y, acFlood );
    reflectedLight.directDiffuse *= shM;
    reflectedLight.directSpecular *= shM;
    totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.60, 0.27 ) * shGlow * acWindows * 2.1;
  }`);
  });
}
