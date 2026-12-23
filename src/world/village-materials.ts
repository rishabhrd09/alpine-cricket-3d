// Materials the village adds to the shared surface library. The largest is the trim shader: every piece of joinery,
// decking, furniture, boat and ironwork uses it, with the finish (bare timber, paint, varnish, metal, rope) carried in
// the texture coordinate, so all of that is one draw call. Window glass shows a room behind it, traced per pixel.
import * as THREE from 'three';
import { ATMO_GLSL, inject, patchMaterial } from '../core/shading.ts';
import type { Atmosphere } from './atmosphere.ts';
import { DETAIL_GLSL, detailTexture } from './detail.ts';
import { glass, surface } from './materials.ts';
import { PLANT_ROWS } from './village-atlas.ts';
import type { Mat } from './village-kit.ts';

/** Light levels the hand-written parts need, kept in step with the atmosphere. */
export interface VillageLight { sun: { value: THREE.Color }; sky: { value: THREE.Color }; ground: { value: THREE.Color }; lamps: { value: number }; flood: { value: number } }

/** One set for every village ever built: the shared library's materials outlive a village and keep what they were patched with. */
const LIGHT: VillageLight = { sun: { value: new THREE.Color() }, sky: { value: new THREE.Color() }, ground: { value: new THREE.Color() }, lamps: { value: 0 }, flood: { value: 0 } };

export function villageLight(atmosphere: Atmosphere, sun: THREE.DirectionalLight): { light: VillageLight; update(): void } {
  const light = LIGHT;
  const u = atmosphere.sky.material.uniforms;
  const update = (): void => {
    light.sun.value.copy(sun.color).multiplyScalar(atmosphere.flood > 0 ? 0 : sun.intensity);
    light.flood.value = atmosphere.flood > 0 ? 1 : 0;
    const z = u.uZenith.value as THREE.Color, m = u.uMid.value as THREE.Color, h = u.uHorizon.value as THREE.Color;
    light.sky.value.setRGB(z.r * 0.4 + m.r * 0.35 + h.r * 0.25, z.g * 0.4 + m.g * 0.35 + h.g * 0.25, z.b * 0.4 + m.b * 0.35 + h.b * 0.25);
    const up = Math.max(0, atmosphere.sunDir.y) * 0.32, s = light.sun.value, k = light.sky.value;
    light.ground.value.setRGB((s.r * up + k.r) * 0.16, (s.g * up + k.g) * 0.17, (s.b * up + k.b) * 0.1);
    // lamps come on as the windows do, a touch later
    const w = Math.max(0, Math.min(1, (atmosphere.windows - 0.42) / 0.5));
    light.lamps.value = w * w * (3 - 2 * w);
  };
  update();
  return { light, update };
}

const TRIM_GLSL = /* glsl */`
varying vec3 vSurfP; varying vec3 vSurfN; varying vec2 vTrim;
${ATMO_GLSL}
${DETAIL_GLSL}
vec3 gTrimNormal; float gTrimRough, gTrimMetal;
// height in metres (x), growth ring 0..1 (y), fibre 0..1 (z); grain runs along g.x
vec3 trWood( vec2 g ) {
  float wob = acNoise( vec2( g.x * 0.55, g.y * 7.0 ) );
  float ring = sin( ( g.y * 34.0 + wob * 5.0 + acNoise( vec2( g.x * 0.16, g.y * 2.0 + 9.0 ) ) * 6.0 ) * 6.2832 ) * 0.5 + 0.5;
  float fib = acNoise( vec2( g.x * 5.5, g.y * 420.0 ) );
  return vec3( ring * 0.00035 + fib * 0.0005, ring, fib );
}
`;

export function trimMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 1 });
  m.name = 'village-trim';
  return patchMaterial(m, 'village-trim', (sh) => {
    sh.uniforms.uDetail = { value: detailTexture() };
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'varying vec3 vSurfP; varying vec3 vSurfN; varying vec2 vTrim;\n#ifdef USE_INSTANCING\n#define TR_INST instanceMatrix *\n#else\n#define TR_INST\n#endif');
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', `  vSurfP = ( modelMatrix * TR_INST vec4( transformed, 1.0 ) ).xyz;
  vSurfN = normalize( ( modelMatrix * TR_INST vec4( objectNormal, 0.0 ) ).xyz );
  vTrim = uv;`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', TRIM_GLSL);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <color_fragment>', /* glsl */`
  {
    float fin = floor( vTrim.y / 64.0 + 0.5 );
    vec2 g = vec2( vTrim.x, vTrim.y - fin * 64.0 );
    vec3 N = normalize( vSurfN ), px = dFdx( vSurfP ), py = dFdy( vSurfP );
    float fp = max( length( px ), length( py ) );
    vec2 gx = dFdx( g ), gy = dFdy( g );
    float det = gx.x * gy.y - gx.y * gy.x;
    vec3 T = ( px * gy.y - py * gx.y ) * sign( det ), B = ( py * gx.x - px * gy.x ) * sign( det );
    T /= max( length( T ), 1e-8 ); B /= max( length( B ), 1e-8 );
    vec4 blot = dtTri( vSurfP, N, 0.37 );
    float n1 = clamp( 1.15 - fp * 130.0, 0.0, 1.0 ), n2 = clamp( 1.1 - fp * 28.0, 0.0, 1.0 );
    gTrimNormal = N; gTrimMetal = 0.0;
    if ( fin < 0.5 || ( fin > 1.5 && fin < 2.5 ) ) {
      // timber: rings, fibre, knots; out of doors the exposed faces turn silver
      vec3 w = trWood( g );
      float knot = smoothstep( 0.9, 0.97, acNoise( vec2( g.x * 1.9, g.y * 9.0 ) ) );
      vec3 a = mix( vec3( 1.06 ), vec3( 0.7, 0.62, 0.54 ), mix( 0.35, w.y, n2 ) * 0.75 );
      a *= mix( 0.94, 0.72 + 0.42 * w.z, n1 );
      a = mix( a, a * vec3( 0.42, 0.33, 0.26 ), knot * n2 * 0.8 );
      float bare = fin < 0.5 ? 1.0 : 0.0;
      float grey = bare * ( 0.35 + 0.4 * clamp( N.y, 0.0, 1.0 ) ) * ( 0.5 + 0.7 * blot.a );
      vec3 c = diffuseColor.rgb * a;
      diffuseColor.rgb = mix( c, dot( c, vec3( 0.34 ) ) * vec3( 1.06, 1.05, 1.02 ), clamp( grey, 0.0, 0.8 ) );
      gTrimRough = mix( 0.3, 0.76 + 0.12 * ( w.z - 0.5 ), bare );
      if ( n1 > 0.0 ) {
        float e = max( 0.0007, fp * 0.7 );
        vec2 d = vec2( trWood( g + vec2( e * 6.0, 0.0 ) ).x - w.x, ( trWood( g + vec2( 0.0, e ) ).x - w.x ) * 6.0 ) / ( e * 6.0 );
        d = clamp( d * n1 * mix( 0.35, 1.0, bare ), - 0.7, 0.7 );
        gTrimNormal = normalize( N - T * d.x - B * d.y );
      }
    } else if ( fin < 1.5 ) {
      // brushed paint: faint strokes along the piece, sun fade, a little grime where water sits
      float stroke = acNoise( vec2( g.x * 3.0, g.y * 260.0 ) );
      diffuseColor.rgb *= ( 0.93 + 0.1 * blot.a ) * mix( 1.0, 0.97 + 0.05 * stroke, n1 );
      diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.86, 0.84, 0.78 ), smoothstep( 0.5, 0.85, blot.b * 0.5 + blot.a * 0.6 ) * 0.5 );
      gTrimRough = 0.46 + 0.16 * ( blot.b - 0.5 ) + 0.06 * ( stroke - 0.5 );
      gTrimNormal = normalize( N - B * ( stroke - 0.5 ) * 0.09 * n1 );
    } else if ( fin < 3.5 ) {
      // painted or galvanised metal
      diffuseColor.rgb *= 0.92 + 0.14 * blot.a;
      gTrimRough = 0.4 + 0.22 * ( blot.b - 0.5 ); gTrimMetal = 0.45;
      gTrimNormal = dtNormal( vSurfP, N, 1.7, 0.07 * n2 );
    } else {
      // laid rope: strands winding round it
      float tw = sin( g.x * 260.0 + g.y * 190.0 );
      diffuseColor.rgb *= mix( 0.86, 0.72 + 0.34 * ( tw * 0.5 + 0.5 ), n1 );
      gTrimRough = 0.92;
      gTrimNormal = normalize( N + T * cos( g.x * 260.0 + g.y * 190.0 ) * 0.45 * n1 );
    }
    float up = clamp( gTrimNormal.y, 0.0, 1.0 ), wet = acWet * up * up;
    diffuseColor.rgb *= 1.0 - 0.28 * wet;
    gTrimRough -= 0.32 * wet;
  }`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <roughnessmap_fragment>', '  roughnessFactor = clamp( gTrimRough, 0.06, 1.0 );');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <metalnessmap_fragment>', '  metalnessFactor = gTrimMetal;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <normal_fragment_maps>', '  normal = normalize( mat3( viewMatrix ) * gTrimNormal );');
  });
}

const STONE_GLSL = /* glsl */`
varying vec3 vSurfP; varying vec3 vSurfN; varying vec2 vTrim;
${ATMO_GLSL}
${DETAIL_GLSL}
vec3 gTrimNormal; float gTrimRough;
struct Stone { float h, face; vec2 tilt; vec3 tone; };
float stEdge( float b, float row ) { return b + ( acHash( vec2( b, row + 0.5 ) ) - 0.5 ) * 0.6; }
// Schist splits flat, so it is laid flat: uneven beds a foot deep, each length of bed filled by one deep stone or by
// two or three thin ones.
Stone stoneAt( vec2 q, float fp ) {
  vec2 w = q + ( vec2( acNoise( q * 6.0 ), acNoise( q * 6.0 + 31.0 ) ) - 0.5 ) * vec2( 0.05, 0.03 ) + ( acNoise( q * 24.0 ) - 0.5 ) * 0.011;
  w.y += ( acNoise( vec2( q.x * 0.8, q.y * 0.4 ) ) - 0.5 ) * 0.12;
  float R = 0.29, r = w.y / R, row = floor( r ), fy = ( r - row ) * R, B = 0.56;
  float x = w.x / B + acHash( vec2( row, 1.0 ) ) * 17.0, b = floor( x ), s0 = stEdge( b, row ), s1 = stEdge( b + 1.0, row );
  if ( x < s0 ) { s1 = s0; b -= 1.0; s0 = stEdge( b, row ); } else if ( x > s1 ) { s0 = s1; b += 1.0; s1 = stEdge( b + 1.0, row ); }
  float k = acHash( vec2( b * 3.1, row * 7.7 ) ), k1 = acHash( vec2( b, row * 5.3 + 2.0 ) ), sub = 0.0, y0 = 0.0, y1 = R;
  if ( k > 0.22 ) {
    float c1 = R * ( k > 0.62 ? 0.22 + 0.16 * k1 : 0.34 + 0.32 * k1 ), c2 = k > 0.62 ? R * ( 0.58 + 0.18 * fract( k1 * 7.0 ) ) : R;
    if ( fy < c1 ) y1 = c1; else if ( fy < c2 ) { y0 = c1; y1 = c2; sub = 1.0; } else { y0 = c2; sub = 2.0; }
  }
  float dx = min( x - s0, s1 - x ) * B, m = mix( s0, s1, 0.3 + 0.4 * acHash( vec2( b + sub * 9.0, row ) ) );
  if ( k > 0.22 && acHash( vec2( b + sub * 3.0, row + 40.0 ) ) > 0.45 ) { dx = min( dx, abs( x - m ) * B ); sub += step( m, x ) * 0.5; }
  vec2 id = vec2( b * 7.0 + sub * 2.0, row * 3.0 + sub ), d = vec2( dx, min( fy - y0, y1 - fy ) );
  float e = 0.02 - length( max( 0.02 - d, 0.0 ) ), a1 = acHash( id ), a2 = acHash( id + 17.0 ), near = clamp( 1.3 - fp * 16.0, 0.0, 1.0 ), n1 = clamp( 1.1 - fp * 60.0, 0.0, 1.0 );
  Stone s;
  s.face = smoothstep( 0.003, 0.01 + fp, e );
  float layer = acNoise( vec2( q.x * 7.0 + a1 * 20.0, q.y * 150.0 ) ), gr = acNoise( q * 62.0 );
  s.h = s.face * ( 0.006 + 0.012 * smoothstep( 0.0, 0.02, e ) + 0.01 * a1 ) + ( layer * 0.0028 + gr * 0.0016 ) * n1;
  s.tilt = ( vec2( a2, fract( a2 * 13.0 ) ) - 0.5 ) * vec2( 0.16, 0.2 ) * s.face * near;
  vec3 t = mix( vec3( 0.74, 0.77, 0.8 ), vec3( 1.04, 0.99, 0.9 ), a1 );
  t = mix( t, vec3( 0.98, 0.76, 0.56 ), smoothstep( 0.82, 0.9, a2 ) * 0.75 );
  t = mix( t, vec3( 0.52, 0.55, 0.58 ), smoothstep( 0.18, 0.1, a2 ) * 0.8 );
  t *= 0.82 + ( 0.26 * layer + 0.12 * gr ) * n1 + 0.17 * ( 1.0 - n1 );
  s.tone = mix( vec3( 0.86, 0.84, 0.8 ), mix( vec3( 0.5, 0.48, 0.44 ), t, s.face ), near );
  return s;
}
`;

/** Walls of bedded schist, and (finish 1) single dressed stones: quoins, lintels, sills, steps, copings. */
export function stoneMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  m.name = 'village-stone';
  return patchMaterial(m, 'village-stone', (sh) => {
    sh.uniforms.uDetail = { value: detailTexture() };
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'varying vec3 vSurfP; varying vec3 vSurfN; varying vec2 vTrim;');
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', '  vSurfP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz; vSurfN = normalize( mat3( modelMatrix ) * objectNormal ); vTrim = uv;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', STONE_GLSL);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <color_fragment>', /* glsl */`
  {
    vec3 N = normalize( vSurfN );
    vec3 T = abs( N.y ) > 0.985 ? vec3( 1.0, 0.0, 0.0 ) : normalize( cross( vec3( 0.0, 1.0, 0.0 ), N ) ), B = normalize( cross( N, T ) );
    vec2 q = vec2( dot( vSurfP, T ), dot( vSurfP, B ) ), g;
    float fp = max( length( dFdx( vSurfP ) ), length( dFdy( vSurfP ) ) );
    vec4 blot = dtTri( vSurfP, N, 0.43 );
    vec3 tone;
    if ( vTrim.y < 32.0 ) {
      Stone s = stoneAt( q, fp );
      float e = max( 0.0022, fp * 0.8 );
      g = clamp( vec2( stoneAt( q + vec2( e, 0.0 ), fp ).h - s.h, stoneAt( q + vec2( 0.0, e ), fp ).h - s.h ) / e, - 1.3, 1.3 ) + s.tilt;
      tone = s.tone;
      gTrimRough = 0.86 - 0.08 * s.face;
    } else {
      // sawn and rubbed, the bedding still showing on its edges
      float n1 = clamp( 1.1 - fp * 70.0, 0.0, 1.0 ), side = 1.0 - abs( N.y );
      float lay = acNoise( vec2( q.x * 3.0, q.y * 120.0 * side + q.y * 4.0 ) ), gr = acNoise( q * 70.0 );
      tone = vec3( 0.9 + ( 0.12 * lay + 0.1 * gr - 0.11 ) * n1 );
      g = ( vec2( acNoise( q * 34.0 ), acNoise( q * 34.0 + 9.0 ) ) - 0.5 ) * 0.22 * n1;
      gTrimRough = 0.8;
    }
    // lichen: pale rosettes, and a little of the orange kind
    float li = smoothstep( 0.58, 0.72, acNoise( q * 2.3 + 7.0 ) * 0.6 + acNoise( q * 17.0 ) * 0.42 );
    tone = mix( tone, mix( vec3( 1.02, 1.06, 0.9 ), vec3( 1.2, 0.84, 0.4 ), step( 0.72, acNoise( q * 1.1 + 40.0 ) ) ), li * 0.42 );
    diffuseColor.rgb *= tone * ( 0.9 + 0.2 * blot.a );
    gTrimNormal = dtNormal( vSurfP, normalize( N - T * g.x - B * g.y ), 2.3, 0.14 * clamp( 1.0 - fp * 30.0, 0.0, 1.0 ) );
    float up = clamp( gTrimNormal.y, 0.0, 1.0 ), wet = acWet * up * up;
    diffuseColor.rgb *= 1.0 - 0.26 * wet;
    gTrimRough -= 0.34 * wet;
  }`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <roughnessmap_fragment>', '  roughnessFactor = clamp( gTrimRough, 0.1, 1.0 );');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <normal_fragment_maps>', '  normal = normalize( mat3( viewMatrix ) * gTrimNormal );');
  });
}

/** Texture coordinates of a window pane: metres from the window's centre and above its sill, with its size and a room number folded in. */
export const paneUv = (x: number, y: number, halfWidth: number, room: number): [number, number] => [x + 32 * room, y + 16 * Math.round(halfWidth * 20)];

/** Old glass with a room behind it: walls, floor, ceiling, a lamp, curtains. Dim by day, lit as the evening comes on. */
export function windowGlass(light: VillageLight): THREE.MeshStandardMaterial {
  const m = glass({ tint: '#0b1114', warmth: 1.02 });
  if (m.userData.villageRooms) return m;
  m.userData.villageRooms = true;
  return patchMaterial(m, 'village-rooms', (sh) => {
    sh.uniforms.uRoomDay = light.sky;
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'varying vec2 vPane;');
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', '  vPane = uv;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', 'varying vec2 vPane;\nuniform vec3 uRoomDay;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <lights_physical_fragment>', /* glsl */`
  {
    float hw = floor( vPane.y / 16.0 + 0.5 ), room = floor( vPane.x / 32.0 + 0.5 );
    vec3 o = vec3( vPane.x - room * 32.0, vPane.y - hw * 16.0, 0.0 );
    hw *= 0.05;
    float r1 = acHash( vec2( room, 3.0 ) ), r2 = acHash( vec2( room, 11.0 ) ), r3 = acHash( vec2( room, 23.0 ) );
    vec3 N = normalize( cross( dFdx( vSurfP ), dFdy( vSurfP ) ) ), D = normalize( vSurfP - cameraPosition );
    if ( dot( N, D ) > 0.0 ) N = - N;
    vec3 T = normalize( cross( vec3( 0.0, 1.0, 0.0 ), N ) );
    vec3 d = vec3( dot( D, T ), D.y, max( - dot( D, N ), 0.02 ) );
    // the room: floor below the sill, ceiling above the head, a back wall
    vec3 lo = vec3( - 1.5 - r1 * 1.6, - 0.85, 0.0 ), hi = vec3( 1.5 + r2 * 1.6, 1.85, 2.7 + r3 * 1.4 );
    vec3 t3 = mix( ( lo - o ) / d, ( hi - o ) / d, step( 0.0, d ) );
    float t = min( t3.x, min( t3.y, t3.z ) );
    vec3 p = o + d * t;
    vec3 wall = mix( vec3( 0.62, 0.55, 0.42 ), mix( vec3( 0.42, 0.5, 0.46 ), vec3( 0.6, 0.42, 0.36 ), r3 ), step( 0.45, r1 ) );
    vec3 c = wall;
    if ( t == t3.y ) c = d.y > 0.0 ? vec3( 0.66, 0.63, 0.56 ) : vec3( 0.3, 0.19, 0.11 ) * ( 0.8 + 0.3 * step( 0.5, fract( p.x * 3.3 ) ) );
    else if ( t == t3.z ) {
      // a dresser with crockery, a framed picture
      float dx = p.x - mix( - 0.8, 0.8, r2 );
      vec2 sh2 = vec2( fract( dx * 5.0 ), fract( p.y * 3.1 + 0.2 ) );
      if ( abs( dx ) < 0.7 && p.y < 1.05 ) c = mix( vec3( 0.2, 0.12, 0.07 ), vec3( 0.7, 0.68, 0.6 ) * ( 0.5 + 0.5 * acHash( floor( vec2( dx * 5.0, p.y * 3.1 + 0.2 ) ) + room ) ), step( 0.3, sh2.x ) * step( 0.16, sh2.y ) * step( sh2.y, 0.75 ) * step( 0.1, p.y ) );
      vec2 q = abs( p.xy - vec2( dx > 0.0 ? p.x - dx - 1.25 : p.x - dx + 1.3, 0.75 ) );
      if ( q.x < 0.3 && q.y < 0.22 ) c = q.x < 0.25 && q.y < 0.17 ? mix( vec3( 0.2, 0.32, 0.36 ), vec3( 0.55, 0.5, 0.34 ), smoothstep( 0.1, - 0.1, p.y - 0.75 ) ) : vec3( 0.32, 0.22, 0.1 );
    }
    // a shaded lamp somewhere in the room lights it all
    vec3 lamp = vec3( mix( - 0.75, 0.75, r3 ), 0.62 + 0.5 * r1, 1.5 + 0.8 * r2 );
    vec3 tl = lamp - p;
    float lit = 0.34 + 0.95 / ( 0.7 + dot( tl, tl ) );
    float tc = dot( lamp - o, d );
    vec3 miss = o + d * tc - lamp;
    float shade = step( abs( miss.y ), 0.11 ) * smoothstep( 0.012, 0.0, abs( miss.x ) - 0.12 + miss.y * 0.35 ) * step( tc, t );
    float halo = 0.05 / ( 0.05 + dot( miss, miss ) );
    vec3 night = mix( c * lit * vec3( 1.0, 0.72, 0.42 ), vec3( 1.9, 1.2, 0.58 ), shade ) + vec3( 1.0, 0.6, 0.28 ) * halo * 0.22;
    vec3 dayL = c * ( 0.05 + 0.3 * exp( - p.z * 1.1 ) );
    // curtains hang just inside, tied back
    vec3 pc = o + d * ( 0.09 / d.z );
    float gather = mix( 0.5, 0.86, smoothstep( 0.35, 0.0, abs( pc.y - 0.42 ) ) - 0.25 * smoothstep( 0.5, 1.3, pc.y ) );
    float cur = smoothstep( hw * gather, hw * gather + 0.012, abs( pc.x ) );
    float fold = 0.62 + 0.38 * sin( pc.x * 62.0 + sin( pc.y * 3.0 + room ) * 1.4 );
    vec3 cloth = mix( vec3( 0.7, 0.66, 0.56 ), mix( vec3( 0.52, 0.2, 0.15 ), vec3( 0.24, 0.36, 0.42 ), step( 0.5, r1 ) ), step( 0.5, r2 ) );
    night = mix( night, cloth * fold * vec3( 0.95, 0.66, 0.36 ) * 0.62, cur );
    dayL = mix( dayL, cloth * fold * 0.34, cur );
    // some have a half-height net across the lower sash
    if ( r3 > 0.55 ) {
      float net = step( pc.y, 0.52 ) * ( 0.6 + 0.2 * sin( pc.x * 90.0 ) );
      night = mix( night, vec3( 0.75, 0.58, 0.38 ) * 0.75, net * 0.75 );
      dayL = mix( dayL, vec3( 0.4 ), net * 0.8 );
    }
    totalEmissiveRadiance = totalEmissiveRadiance * night * 1.25 + dayL * uRoomDay * 0.55;
    // both faces of the pane reflect
    material.specularColor = material.specularColorBlended = vec3( 0.09 );
  }`);
  });
}

/** Gravel for the lanes: the ribbon's edge breaks up into scattered stones, its wheel tracks are packed and pale. */
export function laneMaterial(): THREE.MeshStandardMaterial {
  const m = surface('gravel', { scale: 0.46, wear: 0.5, roughness: 0.955 });
  if (m.userData.villageLane) return m;
  m.userData.villageLane = true;
  return patchMaterial(m, 'village-lane', (sh) => {
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'varying vec2 vLane;');
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', '  vLane = uv;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', 'varying vec2 vLane;');
    // uv.x: metres in from the nearer edge, uv.y: metres from the middle
    sh.fragmentShader = inject(sh.fragmentShader, '#include <clipping_planes_fragment>', /* glsl */`
  {
    vec2 q = vSurfP.xz;
    // turned off the axes of the noise, or its lattice shows as saw teeth; crumbs only where they can be made out
    vec2 t = vec2( q.x * 0.8 - q.y * 0.6, q.x * 0.6 + q.y * 0.8 ) + 0.09 * acNoise( q * 3.7 );
    float rag = acNoise( q * 1.7 ) * 0.42 + acNoise( t * 7.0 ) * 0.14 + mix( acNoise( t * 38.0 ), 0.5, smoothstep( 0.006, 0.02, length( fwidth( q ) ) ) ) * 0.3;
    if ( vLane.x < rag * 0.62 ) discard;
  }`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <roughnessmap_fragment>', /* glsl */`
  {
    float w = abs( abs( vLane.y ) - 0.62 ), track = smoothstep( 0.34, 0.08, w ) * ( 0.6 + 0.5 * acNoise( vSurfP.xz * 0.6 ) );
    float verge = smoothstep( 0.75, 0.2, vLane.x );
    diffuseColor.rgb *= 1.0 + 0.16 * track - 0.3 * verge * acNoise( vSurfP.xz * 3.0 );
    // earth and trodden grass before the stones give out
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.075, 0.07, 0.036 ), 0.6 * smoothstep( 0.42, 0.1, vLane.x ) );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.07, 0.095, 0.03 ), ( verge * 0.45 + 0.3 * smoothstep( 0.32, 0.1, abs( vLane.y ) ) * step( 1.0, abs( vLane.x ) ) ) * smoothstep( 0.45, 0.8, acNoise( vSurfP.xz * 5.0 ) ) );
  }`);
  });
}

/** Leaves, flowers, grasses and bunting: cut-out cards that move in the wind and let the light through. */
export function leafMaterial(map: THREE.Texture, light: VillageLight): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.72, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.4 });
  m.name = 'village-leaf';
  m.shadowSide = THREE.DoubleSide;
  return patchMaterial(m, 'village-leaf', (sh) => {
    sh.uniforms.uLeafSun = light.sun;
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', `varying vec3 vSurfP; varying float vFlat;\n${ATMO_GLSL}`);
    // roots stay put, tips move: height up the card comes from its place in the atlas row
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', /* glsl */`
  {
    vec3 w = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
    float tip = fract( uv.y * ${PLANT_ROWS.toFixed(1)} ), amp = ( 0.012 + 0.05 * acWind.z ) * tip;
    float ph = acTime * ( 1.6 + acHash( floor( w.xz * 3.0 ) ) ) + dot( w.xz, vec2( 1.7, 2.3 ) );
    transformed.xz += ( acWind.xy * ( 0.4 + sin( ph ) ) + vec2( - acWind.y, acWind.x ) * sin( ph * 1.7 + 1.0 ) * 0.5 ) * amp;
    vSurfP = w;
    vFlat = tip;
  }`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', `varying vec3 vSurfP; varying float vFlat;\nuniform vec3 uLeafSun;\n${ATMO_GLSL}`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <map_fragment>', /* glsl */`
  {
    // mipmaps thin out cut-outs with distance: give them their cover back
    vec2 tp = vMapUv * vec2( textureSize( map, 0 ) );
    float lod = max( 0.0, 0.5 * log2( max( dot( dFdx( tp ), dFdx( tp ) ), dot( dFdy( tp ), dFdy( tp ) ) ) ) );
    diffuseColor.a = min( diffuseColor.a * ( 1.0 + lod * 0.28 ), 1.0 );
  }`);
    // cards carry the normal of the plant they belong to, whichever side is seen
    sh.fragmentShader = inject(sh.fragmentShader, '#include <normal_fragment_begin>', '  normal = normalize( vNormal );');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <lights_physical_fragment>', /* glsl */`
  {
    vec3 D = normalize( vSurfP - cameraPosition );
    float through = pow( max( dot( D, acSunDir ), 0.0 ), 3.0 ) * 0.5 + 0.1;
    totalEmissiveRadiance += diffuseColor.rgb * diffuseColor.rgb * vec3( 1.3, 1.5, 0.5 ) * uLeafSun * through * 0.22 * smoothstep( 0.0, 0.1, acSunDir.y );
  }`);
  });
}

export function signMaterial(map: THREE.Texture): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.55, metalness: 0, transparent: false, alphaTest: 0.3 });
  m.name = 'village-sign';
  return m;
}

/** Lamp glass and bulbs: pale by day, burning in the evening. Vertex colour is the light. */
export function lampMaterial(light: VillageLight): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.25, metalness: 0 });
  m.name = 'village-lamp';
  return patchMaterial(m, 'village-lamp', (sh) => {
    sh.uniforms.uLamps = light.lamps;
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', 'uniform float uLamps;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <emissivemap_fragment>', '  totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.72, 0.4 ) * uLamps * 5.5; diffuseColor.rgb *= 0.75;');
  });
}

export function villageMaterials(light: VillageLight, leaf: THREE.Texture, sign: THREE.Texture): { set: Record<Mat, THREE.Material>; owned: THREE.Material[] } {
  const trim = trimMaterial(), lf = leafMaterial(leaf, light), sg = signMaterial(sign), lamp = lampMaterial(light), stone = stoneMaterial();
  return {
    set: {
      stone, weatherboard: surface('weatherboard', { wear: 0.301 }), boards: surface('boards', { scale: 2, wear: 0.301 }),
      slate: surface('slate', { wear: 0.601 }), iron: surface('corrugated', { wear: 0.351, roughness: 0.84, metalness: 0 }), trim, plaster: surface('plaster', { wear: 0.401 }), gravel: laneMaterial(),
      flag: surface('flagstone', { wear: 0.601, scale: 0.62 }), canvas: surface('canvas', { side: THREE.DoubleSide, wear: 0.301 }), glass: windowGlass(light), sign: sg, leaf: lf, lamp, cast: trim,
    },
    // surface() and glass() materials belong to the shared library; the odd wear values make these the village's own,
    // because its lamplight is patched into them
    owned: [trim, lf, sg, lamp, stone],
  };
}
