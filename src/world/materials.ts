// Surface library for buildings and props. Every kind is drawn procedurally in world space from the surface's own
// tangent frame (u along the wall or eaves, v up it), so geometry needs no UVs and boards, stones and slates keep their
// real size everywhere. Vertex colour is the paint or stone colour. Patterns are band limited against the pixel
// footprint: they fade to their mean tone instead of shimmering.
import * as THREE from 'three';
import { ATMO_GLSL, inject, patchMaterial } from '../core/shading.ts';
import { DETAIL_GLSL, detailTexture } from './detail.ts';

export type SurfaceKind =
  | 'weatherboard' | 'boards' | 'timber' | 'schist' | 'slate' | 'corrugated' | 'plaster' | 'concrete' | 'gravel' | 'brick' | 'canvas' | 'metal' | 'flagstone' | 'plain';

export interface SurfaceOpts {
  roughness?: number;
  metalness?: number;
  /** board or stone size multiplier */
  scale?: number;
  /** 0..1 dirt, lichen and fading */
  wear?: number;
  /** relief multiplier */
  relief?: number;
  side?: THREE.Side;
  envMapIntensity?: number;
}

const KIND: Record<SurfaceKind, number> = { plain: 0, weatherboard: 1, boards: 2, timber: 3, schist: 4, slate: 5, corrugated: 6, plaster: 7, concrete: 8, gravel: 9, brick: 10, canvas: 11, metal: 12, flagstone: 13 };
const ROUGH: Record<SurfaceKind, number> = { plain: 0.75, weatherboard: 0.62, boards: 0.68, timber: 0.7, schist: 0.9, slate: 0.72, corrugated: 0.5, plaster: 0.92, concrete: 0.88, gravel: 0.96, brick: 0.9, canvas: 0.94, metal: 0.42, flagstone: 0.86 };

const SURF_GLSL = /* glsl */`
varying vec3 vSurfP;
varying vec3 vSurfN;
uniform vec4 uSurf;    // scale, wear, relief, -
${ATMO_GLSL}
${DETAIL_GLSL}
float sfLine( float d, float w, float fp ) { return 1.0 - smoothstep( w - fp * 0.7, w + fp * 0.7 + 1e-5, abs( d ) ); }
// nearest and second nearest cell of a jittered grid; id of the nearest
vec3 sfCell( vec2 p, float jit, out vec2 id ) {
  vec2 i = floor( p ), f = fract( p );
  float d1 = 9.0, d2 = 9.0; vec2 c1 = vec2( 0.0 );
  for ( int y = - 1; y <= 1; y ++ ) for ( int x = - 1; x <= 1; x ++ ) {
    vec2 g = vec2( float( x ), float( y ) ), q = i + g;
    vec2 o = vec2( acHash( q ), acHash( q + 71.7 ) ) * jit + ( 1.0 - jit ) * 0.5;
    vec2 r = g + o - f;
    float d = dot( r, r );
    if ( d < d1 ) { d2 = d1; d1 = d; c1 = q; } else if ( d < d2 ) d2 = d;
  }
  id = c1;
  return vec3( sqrt( d1 ), sqrt( d2 ), 0.0 );
}
struct Surf { float h; vec3 a; float r; };   // height (m), albedo multiplier, roughness offset
Surf surfAt( vec2 q, float fp ) {
  Surf s; s.h = 0.0; s.a = vec3( 1.0 ); s.r = 0.0;
  float S = uSurf.x, wear = uSurf.y;
  #if SURF_KIND == 1
    float W = 0.165 * S, r = q.y / W, row = floor( r ), f = r - row;
    float xj = q.x / ( 4.3 * S ) + acHash( vec2( row, 3.1 ) ) * 9.0, bay = floor( xj ), k = acHash( vec2( row, bay ) );
    float near = clamp( 1.2 - fp / ( W * 0.45 ), 0.0, 1.0 );
    s.h = 0.017 * ( 1.0 - f ) * smoothstep( 0.0, 0.05, f );
    float gap = smoothstep( 0.1, 0.0, f );
    float joint = sfLine( ( fract( xj ) - 0.5 ) * 4.3 * S, 0.0016, fp ) * near;
    float grain = acNoise( vec2( q.x * 5.0 + k * 31.0, q.y * 90.0 ) );
    s.a *= mix( 1.0, 0.95 + 0.07 * k, near ) * mix( 1.0, 0.42, gap * near ) * ( 1.0 - 0.45 * joint );
    s.a *= mix( 1.0, 0.94 + 0.1 * grain, near * ( 0.4 + wear ) );
    s.a *= mix( vec3( 1.0 ), vec3( 0.83, 0.82, 0.76 ), wear * smoothstep( 0.45, 0.9, acNoise( vec2( q.x * 1.3, q.y * 0.35 ) ) ) * 0.7 );
    s.r = 0.12 * grain * wear;
    s.h += grain * 0.0006;
  #elif SURF_KIND == 2 || SURF_KIND == 3
    #if SURF_KIND == 3
      vec2 g = q.yx;           // grain runs along u
    #else
      vec2 g = q;              // vertical boards, grain runs along v
    #endif
    float W = 0.14 * S, c = g.x / W, i = floor( c ), f = c - i;
    float k = acHash( vec2( i, floor( g.y / 3.4 + acHash( vec2( i, 9.0 ) ) * 5.0 ) ) );
    float near = clamp( 1.2 - fp / ( W * 0.4 ), 0.0, 1.0 );
    float e = min( f, 1.0 - f ) * W;
    float gap = 1.0 - smoothstep( 0.0015, 0.0055 + fp, e );
    float wob = acNoise( vec2( g.x * 9.0, g.y * 0.7 + k * 40.0 ) );
    float ring = sin( ( g.x / W + wob * 0.9 + k * 7.0 ) * 21.0 + acNoise( vec2( g.x * 30.0, g.y * 1.7 ) ) * 3.0 ) * 0.5 + 0.5;
    float fine = acNoise( vec2( g.x * 320.0, g.y * 7.0 + k * 13.0 ) );
    float kn = smoothstep( 0.93, 0.985, acNoise( vec2( g.x * 11.0 + k * 9.0, g.y * 2.1 ) ) );
    float n1 = clamp( 1.0 - fp * 60.0, 0.0, 1.0 );
    s.a *= mix( vec3( 1.0 ), vec3( 0.8, 0.77, 0.73 ), ring * 0.55 * near ) * mix( 1.0, 0.86 + 0.24 * fine, n1 ) * ( 0.88 + 0.2 * k );
    s.a *= mix( vec3( 1.0 ), vec3( 0.45, 0.36, 0.28 ), kn * 0.7 * near );
    s.a = mix( s.a, vec3( dot( s.a, vec3( 0.33 ) ) ) * vec3( 0.96, 0.97, 0.98 ), wear * 0.5 * ( 0.5 + 0.5 * wob ) );
    s.a *= 1.0 - 0.72 * gap * near;
    s.h = - gap * 0.006 + ring * 0.0004 + fine * 0.0004;
    s.r = 0.1 * ( fine - 0.4 );
  #elif SURF_KIND == 4
    vec2 p = q / ( vec2( 0.36, 0.125 ) * S );
    p.x += acNoise( vec2( floor( p.y ) * 3.7, 1.0 ) ) * 3.0; p.y += ( acNoise( p * vec2( 0.6, 0.3 ) ) - 0.5 ) * 0.9;
    vec2 id; vec3 v = sfCell( p, 0.78, id );
    float edge = v.y - v.x, near = clamp( 1.3 - fp / ( 0.07 * S ), 0.0, 1.0 );
    float k = acHash( id ), k2 = acHash( id + 17.0 );
    float stone = smoothstep( 0.02, 0.17, edge );
    vec3 tone = mix( vec3( 0.72, 0.74, 0.76 ), vec3( 1.02, 0.96, 0.86 ), k );
    tone = mix( tone, vec3( 0.98, 0.72, 0.5 ), step( 0.84, k2 ) * 0.7 );
    tone = mix( tone, vec3( 0.5, 0.53, 0.56 ), step( k2, 0.16 ) * 0.7 );
    float layer = acNoise( vec2( q.x * 9.0 + k * 20.0, q.y * 120.0 ) ), gr = acNoise( q * 55.0 );
    tone *= 0.84 + 0.26 * layer * clamp( 1.0 - fp * 40.0, 0.0, 1.0 ) + 0.1 * gr;
    float lich = smoothstep( 0.62, 0.8, acNoise( q * 3.3 + 7.0 ) ) * smoothstep( 0.4, 0.75, acNoise( q * 21.0 ) );
    tone = mix( tone, vec3( 0.95, 0.98, 0.8 ), lich * wear * 0.6 );
    s.a = mix( vec3( 0.9, 0.89, 0.86 ) * 0.86, tone * mix( 0.32, 1.0, stone ), near );
    s.h = stone * ( 0.022 + 0.014 * k ) + layer * 0.004 + gr * 0.002;
    s.r = - 0.05 * k;
  #elif SURF_KIND == 5
    float H = 0.21 * S, r = q.y / H, row = floor( r ), f = r - row;
    float w = 0.24 * S, c = q.x / w + row * 0.5 + acHash( vec2( row, 5.0 ) ) * 0.35, i = floor( c ), g = c - i;
    float k = acHash( vec2( i, row ) ), k2 = acHash( vec2( i, row ) + 31.0 ), near = clamp( 1.3 - fp / ( H * 0.4 ), 0.0, 1.0 );
    float butt = smoothstep( 0.0, 0.07, f - k2 * 0.05 ), side = smoothstep( 0.0, 0.0035 + fp, min( g, 1.0 - g ) * w - 0.001 );
    s.h = ( 1.0 - f ) * 0.016 * butt * side + k * 0.004 + acNoise( q * 45.0 ) * 0.0016;
    vec3 tone = mix( vec3( 0.7, 0.74, 0.8 ), vec3( 1.14, 1.08, 1.04 ), k );
    tone *= 0.9 + 0.2 * acNoise( q * vec2( 11.0, 40.0 ) + k * 8.0 );
    s.a = mix( vec3( 0.9 ), tone * mix( 0.36, 1.0, butt * side ), near );
    float m = smoothstep( 0.55, 0.85, acNoise( q * 0.9 + 2.0 ) * 0.7 + acNoise( q * 6.0 ) * 0.35 );
    s.a = mix( s.a, vec3( 0.75, 0.92, 0.5 ) * s.a * 1.05, m * wear * 0.65 );
    s.r = - 0.1 * k + 0.15 * m * wear;
  #elif SURF_KIND == 6
    float P = 0.0762 * S, near = clamp( 1.3 - fp / ( P * 0.45 ), 0.0, 1.0 );
    float a = q.x / P * 6.2831853;
    s.h = sin( a ) * 0.0085 * near;
    float sheet = q.x / ( P * 10.0 ), k = acHash( vec2( floor( sheet ), 2.0 ) );
    float lap = sfLine( ( fract( sheet ) - 0.5 ) * P * 10.0, 0.003, fp );
    s.a *= ( 0.95 + 0.07 * k ) * ( 1.0 - 0.35 * lap * near ) * mix( 1.0, 0.88 + 0.16 * ( sin( a ) * 0.5 + 0.5 ), near );
    float sc = q.y / ( 0.9 * S );
    float screw = smoothstep( 0.0075 + fp, 0.005, length( vec2( ( fract( q.x / ( P * 2.0 ) + 0.375 ) - 0.5 ) * P * 2.0, ( fract( sc ) - 0.5 ) * 0.9 * S ) ) ) * clamp( 1.0 - fp * 90.0, 0.0, 1.0 );
    s.a = mix( s.a, vec3( 0.55 ), screw ); s.h += screw * 0.003;
    float fade = acNoise( vec2( q.x * 0.9, q.y * 0.22 ) );
    s.a *= mix( vec3( 1.0 ), vec3( 0.86, 0.8, 0.72 ), wear * smoothstep( 0.5, 0.95, fade ) );
    s.r = 0.2 * wear * fade;
  #elif SURF_KIND == 7
    float n = acNoise( q * 1.3 ), m = acNoise( q * 7.0 + 3.0 ), f = acNoise( q * 60.0 );
    s.a *= 0.93 + 0.1 * n + 0.04 * m;
    s.a *= mix( vec3( 1.0 ), vec3( 0.84, 0.82, 0.76 ), wear * smoothstep( 0.55, 0.95, acNoise( vec2( q.x * 2.1, q.y * 0.4 ) ) ) );
    s.h = m * 0.004 + f * 0.0012;
  #elif SURF_KIND == 8
    float n = acNoise( q * 0.8 ), m = acNoise( q * 9.0 ), pit = smoothstep( 0.86, 0.95, acNoise( q * 42.0 ) );
    vec2 j = abs( fract( q / vec2( 2.4, 1.2 ) + 0.5 ) - 0.5 ) * vec2( 2.4, 1.2 );
    float joint = max( sfLine( j.x, 0.004, fp ), sfLine( j.y, 0.004, fp ) ) * clamp( 1.0 - fp * 20.0, 0.0, 1.0 );
    s.a *= ( 0.88 + 0.14 * n + 0.06 * m ) * ( 1.0 - 0.3 * joint ) * ( 1.0 - 0.35 * pit * clamp( 1.0 - fp * 60.0, 0.0, 1.0 ) );
    s.a *= mix( vec3( 1.0 ), vec3( 0.75, 0.74, 0.7 ), wear * smoothstep( 0.5, 0.9, acNoise( vec2( q.x * 1.7, q.y * 0.25 ) ) ) );
    s.h = - pit * 0.003 - joint * 0.004 + m * 0.001;
  #elif SURF_KIND == 9
    vec2 id; vec3 v = sfCell( q / ( 0.031 * S ), 0.9, id );
    float near = clamp( 1.2 - fp / ( 0.016 * S ), 0.0, 1.0 ), k = acHash( id );
    float peb = smoothstep( 0.62, 0.2, v.x );
    float n = acNoise( q * 0.7 ) * 0.6 + acNoise( q * 4.1 ) * 0.4;
    vec3 t = mix( vec3( 0.68, 0.7, 0.72 ), vec3( 1.12, 1.05, 0.94 ), k );
    s.a = mix( vec3( 0.9 ), t * mix( 0.5, 1.08, peb ), near ) * ( 0.84 + 0.3 * n );
    s.h = peb * 0.0085 * S * near + n * 0.004;
  #elif SURF_KIND == 10
    vec2 B = vec2( 0.225, 0.075 ) * S; float row = floor( q.y / B.y );
    vec2 c = vec2( q.x / B.x + mod( row, 2.0 ) * 0.5, q.y / B.y ), i = floor( c ), f = c - i;
    vec2 e = min( f, 1.0 - f ) * B; float k = acHash( i ), near = clamp( 1.3 - fp / ( B.y * 0.4 ), 0.0, 1.0 );
    float br = smoothstep( 0.0035, 0.0085 + fp, min( e.x, e.y ) );
    vec3 t = mix( vec3( 0.74, 0.7, 0.68 ), vec3( 1.16, 1.02, 0.95 ), k ) * ( 0.88 + 0.2 * acNoise( q * 60.0 ) );
    s.a = mix( vec3( 0.93 ), mix( vec3( 1.25, 1.3, 1.35 ) * 0.8, t, br ), near );
    s.h = br * 0.006 + acNoise( q * 80.0 ) * 0.001;
  #elif SURF_KIND == 11
    float near = clamp( 1.0 - fp * 420.0, 0.0, 1.0 );
    float w = sin( q.x * 2600.0 ) * sin( q.y * 2600.0 );
    float fold = acNoise( vec2( q.x * 2.2, q.y * 0.7 ) );
    s.a *= ( 0.94 + 0.1 * fold ) * ( 1.0 + 0.07 * w * near );
    s.a *= mix( vec3( 1.0 ), vec3( 0.86, 0.84, 0.78 ), wear * smoothstep( 0.5, 1.0, acNoise( q * 1.1 + 4.0 ) ) );
    s.h = fold * 0.02 + w * 0.0002 * near;
  #elif SURF_KIND == 12
    float n = acNoise( q * 3.0 );
    s.a *= 0.95 + 0.08 * n;
    float chip = smoothstep( 0.8, 0.9, acNoise( q * 26.0 ) ) * smoothstep( 0.5, 0.8, acNoise( q * 2.0 + 9.0 ) ) * wear;
    s.a = mix( s.a, vec3( 0.5, 0.36, 0.26 ), chip * 0.6 );
    s.h = - chip * 0.001 + n * 0.0004; s.r = chip * 0.4;
  #elif SURF_KIND == 13
    vec2 id; vec3 v = sfCell( q / ( 0.62 * S ), 0.72, id );
    float edge = v.y - v.x, k = acHash( id ), k2 = acHash( id + 9.0 );
    float st = smoothstep( 0.025, 0.07 + fp, edge ), n = acNoise( q * 14.0 ), m = acNoise( q * 2.0 );
    vec3 t = mix( vec3( 0.78, 0.8, 0.82 ), vec3( 1.06, 1.0, 0.92 ), k ) * ( 0.86 + 0.16 * n + 0.1 * m );
    t = mix( t, t * vec3( 1.02, 0.86, 0.72 ), step( 0.8, k2 ) * 0.6 );
    s.a = mix( vec3( 0.62, 0.62, 0.55 ) * ( 0.8 + 0.3 * n ), t, st );
    s.a = mix( s.a, s.a * vec3( 0.7, 0.85, 0.5 ), ( 1.0 - st ) * wear * 0.7 );
    s.h = st * 0.012 + n * 0.002; s.r = ( 1.0 - st ) * 0.1;
  #else
    s.a *= 0.96 + 0.06 * acNoise( q * 5.0 );
  #endif
  return s;
}
vec3 gSurfNormal; float gSurfRough;
`;

const cache = new Map<string, THREE.MeshStandardMaterial>();

/** Shared material for a surface kind. The same options always return the same material. */
export function surface(kind: SurfaceKind, o: SurfaceOpts = {}): THREE.MeshStandardMaterial {
  const key = `${kind}|${o.roughness ?? ''}|${o.metalness ?? ''}|${o.scale ?? ''}|${o.wear ?? ''}|${o.relief ?? ''}|${o.side ?? ''}|${o.envMapIntensity ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: o.roughness ?? ROUGH[kind], metalness: o.metalness ?? (kind === 'corrugated' ? 0.12 : 0), side: o.side ?? THREE.FrontSide,
    envMapIntensity: o.envMapIntensity ?? 1,
  });
  m.name = `surface-${kind}`;
  m.defines = { ...(m.defines || {}), SURF_KIND: KIND[kind] };
  const uSurf = { value: new THREE.Vector4(o.scale ?? 1, o.wear ?? 0.4, o.relief ?? 1, 0) };
  patchMaterial(m, `surface-${KIND[kind]}`, (sh) => {
    sh.uniforms.uSurf = uSurf;
    sh.uniforms.uDetail = { value: detailTexture() };
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'varying vec3 vSurfP;\nvarying vec3 vSurfN;');
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', `  vSurfP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
  vSurfN = normalize( mat3( modelMatrix ) * objectNormal );`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', SURF_GLSL);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <color_fragment>', /* glsl */`
  {
    vec3 N = normalize( vSurfN ) * ( gl_FrontFacing ? 1.0 : - 1.0 );
    vec3 T = abs( N.y ) > 0.985 ? vec3( 1.0, 0.0, 0.0 ) : normalize( cross( vec3( 0.0, 1.0, 0.0 ), N ) );
    vec3 B = normalize( cross( N, T ) );
    vec2 q = vec2( dot( vSurfP, T ), dot( vSurfP, B ) );
    float fp = max( length( dFdx( vSurfP ) ), length( dFdy( vSurfP ) ) );
    Surf s0 = surfAt( q, fp );
    float e = max( 0.0025, fp * 0.8 );
    float hu = surfAt( q + vec2( e, 0.0 ), fp ).h, hv = surfAt( q + vec2( 0.0, e ), fp ).h;
    vec2 g = clamp( vec2( hu - s0.h, hv - s0.h ) / e * uSurf.z, - 1.6, 1.6 );
    gSurfNormal = normalize( N - T * g.x - B * g.y );
    gSurfNormal = dtNormal( vSurfP, gSurfNormal, 2.3, 0.16 * clamp( 1.0 - fp * 30.0, 0.0, 1.0 ) );
    vec4 dt = dtTri( vSurfP, N, 0.31 );
    diffuseColor.rgb *= s0.a * ( 0.93 + 0.14 * dt.a );
    gSurfRough = s0.r + ( dt.b - 0.5 ) * 0.12;
    float up = clamp( gSurfNormal.y, 0.0, 1.0 );
    // dew and drizzle: flat faces darken and shine
    float wet = acWet * up * up;
    diffuseColor.rgb *= 1.0 - 0.22 * wet;
    gSurfRough -= 0.3 * wet;
  }`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <roughnessmap_fragment>', '  roughnessFactor = clamp( roughnessFactor + gSurfRough, 0.08, 1.0 );');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <normal_fragment_maps>', '  normal = normalize( mat3( viewMatrix ) * gSurfNormal );');
  });
  cache.set(key, m);
  return m;
}

/** Window glass: dark, sharply reflective, lit from inside as evening comes on. One warm tone per pane. */
export function glass(o: { warmth?: number; tint?: string } = {}): THREE.MeshStandardMaterial {
  const key = `glass|${o.warmth ?? 1}|${o.tint ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const m = new THREE.MeshStandardMaterial({ color: o.tint ?? '#10181c', roughness: 0.07, metalness: 0, envMapIntensity: 1.7 });
  m.name = 'glass';
  patchMaterial(m, `glass-${o.warmth ?? 1}`, (sh) => {
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'varying vec3 vSurfP;');
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', '  vSurfP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', `varying vec3 vSurfP;\n${ATMO_GLSL}`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <emissivemap_fragment>', /* glsl */`
  {
    vec3 c = floor( vSurfP / vec3( 1.9, 2.6, 1.9 ) + 0.31 );
    float k = acHash( c.xz + c.y * 13.7 );
    float on = step( 0.28, k ), falloff = 0.62 + 0.5 * acNoise( vSurfP.xy * 2.3 + vSurfP.z );
    totalEmissiveRadiance += mix( vec3( 1.0, 0.62, 0.3 ), vec3( 1.0, 0.8, 0.55 ), fract( k * 7.0 ) ) * acWindows * on * falloff * ${(1.5 * (o.warmth ?? 1)).toFixed(2)};
  }`);
    // old panes are never quite flat
    sh.fragmentShader = inject(sh.fragmentShader, '#include <normal_fragment_maps>', '  normal = normalize( normal + 0.018 * vec3( acNoise( vSurfP.xy * 3.1 + vSurfP.z ) - 0.5, acNoise( vSurfP.yz * 2.7 + 4.0 ) - 0.5, 0.0 ) );');
  });
  cache.set(key, m);
  return m;
}

export function disposeMaterials(): void {
  for (const m of cache.values()) m.dispose();
  cache.clear();
}
