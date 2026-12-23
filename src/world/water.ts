// The lake: one camera-centred polar sheet at LAKE.y, displaced by four Gerstner waves close to the eye and shaded from
// a looping wave field everywhere else.
//
//   simple       moving slopes under a sky gradient, depth tint, sun highlight
//   gerstner     displacement, a panorama of the real sky and ranges as the reflection, soft shoreline
//   full         adds refraction and per-channel absorption over the drawn lake bed, caustics, lapping and foam, and a
//                small mirror pass for whatever stands on MIRROR_LAYER (boats, jetty, lamps)
//   reflection   replaces the panorama with a planar mirror of the whole scene
//
// The height of the surface is also a plain function (`waterHeight`), so boats ride exactly the waves that are drawn.
import * as THREE from 'three';
import { ATMO, ATMO_GLSL, FOG_GLSL, atmoUniform } from '../core/shading.ts';
import { TAU, smooth } from '../core/math.ts';
import { detailTexture } from './detail.ts';
import { LAKE, streamDistance } from './site-plan.ts';
import { landHeight, shoreDistance } from './terrain-height.ts';
import type { WorldContext, WorldModule } from './types.ts';
import { PANO_Y0, PANO_Y1, Panorama, PlanarMirror } from './village-mirror.ts';
import { RIPPLE_GLSL, bakeRipples } from './village-ripples.ts';

/** Things on this layer are drawn in the small mirror pass of the `full` tier as well as in the scene. */
export const MIRROR_LAYER = 11;

interface Wave { x: number; z: number; k: number; w: number; a: number; s: number; l: number }
// direction, wavelength m, amplitude m, steepness: a light wind sea on two kilometres of fetch
const WAVES: readonly Wave[] = [[0.42, 0.9, 9.4, 0.032, 0.6], [0.78, 0.62, 6.1, 0.022, 0.6], [-0.05, 1, 3.7, 0.013, 0.55], [0.93, 0.36, 2.35, 0.0075, 0.5]].map(([x, z, l, a, s]) => {
  const n = Math.hypot(x, z), k = TAU / l;
  return { x: x / n, z: z / n, k, w: Math.sqrt(9.81 * k), a, s, l };
});
/** Wave energy for the present wind: a still morning is near glass, an overcast afternoon is choppy. */
const chop = (): number => 0.16 + 1.05 * Math.pow(Math.max(ATMO[22], 0.02), 1.35);
/** The wind comes off the land, so water close to the village lies in its lee. `off` is metres offshore. */
const fetchFactor = (off: number): number => 0.46 + 0.54 * smooth(0, 70, off);

/** World height of the lake surface at (x, z), time t. Pass `offshore` when it is known: it saves a shoreline search. */
export function waterHeight(x: number, z: number, t: number, offshore = -shoreDistance(x, z)): number {
  const k = chop() * fetchFactor(offshore);
  let qx = x, qz = z, y = 0;
  // the waves also carry the water sideways: find the parcel that has moved to (x, z)
  for (let it = 0; it < 2; it++) {
    let dx = 0, dz = 0;
    y = 0;
    for (const w of WAVES) {
      const ph = w.k * (w.x * qx + w.z * qz) - w.w * t, c = Math.cos(ph) * w.a * w.s;
      y += Math.sin(ph) * w.a; dx += w.x * c; dz += w.z * c;
    }
    qx = x - dx * k; qz = z - dz * k;
  }
  return LAKE.y + y * k;
}

/** Unit normal of the swell at (x, z), time t. */
export function waterNormal(x: number, z: number, t: number, out: THREE.Vector3, offshore = -shoreDistance(x, z)): THREE.Vector3 {
  const k = chop() * fetchFactor(offshore);
  let sx = 0, sz = 0;
  for (const w of WAVES) {
    const g = w.k * w.a * k * Math.cos(w.k * (w.x * x + w.z * z) - w.w * t);
    sx += w.x * g; sz += w.z * g;
  }
  return out.set(-sx, 1, -sz).normalize();
}

interface ShoreField { tex: THREE.DataTexture; box: THREE.Vector4 }
/** Signed distance to dry land as a texture. With `mouth`, the burn's lower channel counts as lake. */
function bakeShore(x0: number, z0: number, w: number, h: number, step: number, mouth: boolean): ShoreField {
  const d = new Uint16Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const x = x0 + (i + 0.5) * step, z = z0 + (j + 0.5) * step;
    let s = shoreDistance(x, z);
    if (mouth && s > -6 && s < 26 && streamDistance(x, z) < 11) {
      const over = landHeight(x, z) - LAKE.y;
      s = Math.min(s, over > 0 ? 0.4 + over * 3 : 0.4 + over / 0.16);
    }
    d[j * w + i] = THREE.DataUtils.toHalfFloat(s);
  }
  const tex = new THREE.DataTexture(d, w, h, THREE.RedFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return { tex, box: new THREE.Vector4(x0, z0, 1 / (w * step), 1 / (h * step)) };
}

const SHORE_GLSL = /* glsl */`
uniform sampler2D uShoreNear, uShoreFar;
uniform vec4 uBoxNear, uBoxFar;
float shoreAt( vec2 p ) {
  vec2 a = ( p - uBoxNear.xy ) * uBoxNear.zw, e = min( a, 1.0 - a );
  float f = texture2D( uShoreFar, ( p - uBoxFar.xy ) * uBoxFar.zw ).r, m = smoothstep( 0.0, 0.04, min( e.x, e.y ) );
  return m > 0.0 ? mix( f, texture2D( uShoreNear, a ).r, m ) : f;
}
float fetchFactor( float off ) { return 0.46 + 0.54 * smoothstep( 0.0, 70.0, off ); }
uniform vec4 uWave[ 4 ];     // direction, wavenumber, angular frequency
uniform vec4 uWaveB[ 4 ];    // amplitude, steepness, wavelength
uniform float uChop, uTime;
`;
const LEVEL_Y = LAKE.y.toFixed(3);

const VERT = /* glsl */`
uniform vec2 uCenter;
varying vec3 vW;
varying vec2 vQ;
${SHORE_GLSL}
void main() {
  vec2 q = uCenter + position.xz;
  float cell = position.y;
  vec3 d = vec3( 0.0 );
  #if WATER_LEVEL > 0
    float off = - shoreAt( q );
    for ( int i = 0; i < 4; i ++ ) {
      // a wave the mesh can no longer resolve is left to the shading
      float a = uWaveB[ i ].x * ( 1.0 - smoothstep( 0.2, 0.42, cell / uWaveB[ i ].z ) );
      float ph = uWave[ i ].z * dot( uWave[ i ].xy, q ) - uWave[ i ].w * uTime;
      d.xz += uWave[ i ].xy * ( cos( ph ) * a * uWaveB[ i ].y );
      d.y += sin( ph ) * a;
    }
    d *= uChop * fetchFactor( off );
    // slow swash that walks the waterline up and down the shingle
    d.y += 0.017 * sin( uTime * 1.15 + dot( q, vec2( 0.21, 0.13 ) ) ) * smoothstep( 9.0, 0.0, off ) * smoothstep( 90.0, 40.0, length( position.xz ) );
  #endif
  vQ = q;
  vW = vec3( q.x + d.x, ${LEVEL_Y} + d.y, q.y + d.z );
  gl_Position = projectionMatrix * viewMatrix * vec4( vW, 1.0 );
}`;

const SKY_GLSL = /* glsl */`
uniform vec3 uZenith, uMid, uHorizon, uBand, uSunColor;
uniform vec4 uSkyA;
uniform sampler2D uCloudMap;
// the dome's own gradient and cloud deck (sky.ts), without the sun disc
vec3 skyAt( vec3 d, float lod ) {
  float y = max( d.y, 0.0 );
  vec3 c = mix( uHorizon, uMid, 1.0 - exp( - y * 7.0 ) );
  c = mix( c, uZenith, 1.0 - exp( - y * 1.9 ) );
  float side = pow( clamp( dot( normalize( acSunDir.xz + 1e-5 ), normalize( d.xz + 1e-5 ) ) * 0.5 + 0.5, 0.0, 1.0 ), 2.2 );
  c = mix( c, uBand, clamp( exp( - y * uSkyA.x ) * side, 0.0, 1.0 ) );
  float g = max( dot( d, acSunDir ), 0.0 );
  c += uSunColor * uSkyA.z * ( 0.055 * pow( g, 6.0 ) + 0.16 * pow( g, 42.0 ) );
  #if WATER_LEVEL > 0
    vec4 cl = textureLod( uCloudMap, d.xz / ( 1.0 + y ) * 0.5 + 0.5, lod );
    return c * ( 1.0 - cl.a ) + cl.rgb;
  #else
    // low tier: a plain blue range standing where the mountains are
    return mix( c, mix( uHorizon, uZenith, 0.55 ) * 0.42, smoothstep( 0.26, 0.1, y + 0.05 * sin( atan( d.z, d.x ) * 9.0 ) ) );
  #endif
}
`;

const FRAG = /* glsl */`
varying vec3 vW;
varying vec2 vQ;
uniform sampler2D uDetail, uPano, uGrab, uMirror;
uniform vec3 uSun;          // sun irradiance on a surface facing it
uniform vec3 uAmbient;      // mean sky radiance
uniform vec3 uDeep;         // what the depths scatter back, per unit of light
uniform vec3 uAbsorb;       // absorption, 1/m
uniform vec3 uPanoAt;
uniform mat4 uMirrorMatrix, uViewProj;
uniform vec2 uLens;         // half the projection scale: image widths and heights per unit of tangent
uniform vec3 uFlags;        // panorama, copy of the scene, mirror: ready or not
${ATMO_GLSL}
${FOG_GLSL}
${SHORE_GLSL}
${RIPPLE_GLSL}
${SKY_GLSL}
// the profile landHeight() gives the lake bed
float bedDepth( float off ) {
  float d = max( off + 0.5, 0.0 );
  return min( d * 0.16 - 0.02 + max( 0.0, d - 10.0 ) * 0.22 + max( 0.0, d - 60.0 ) * 0.2, 61.0 );
}
vec3 pano( vec3 r, float sigma, float lod ) {
  // the ranges stand a couple of kilometres off: allow for this water not being where the picture was taken
  vec3 d = normalize( r * 1900.0 + vW - uPanoAt );
  vec2 u = vec2( atan( d.z, d.x ) * 0.15915494 + 0.5, ( d.y - ${PANO_Y0.toFixed(3)} ) / ${(PANO_Y1 - PANO_Y0).toFixed(3)} );
  vec2 e = vec2( 0.0, sigma * 1.5 );
  lod = max( lod - 1.2, 0.0 );
  return textureLod( uPano, u, lod ).rgb * 0.4 + ( textureLod( uPano, u + e, lod ).rgb + textureLod( uPano, u - e, lod ).rgb ) * 0.2
    + ( textureLod( uPano, u + e * 2.1, lod + 0.6 ).rgb + textureLod( uPano, u - e * 2.1, lod + 0.6 ).rgb ) * 0.1;
}

void main() {
  float off = - shoreAt( vQ );
  if ( off < - 1.6 ) discard;
  vec3 V = cameraPosition - vW;
  float dist = length( V );
  V /= dist;
  float lee = fetchFactor( off );

  // wind: gust patches drifting down the lake, slicks between them
  vec2 wd = normalize( acWind.xy ), wp = vec2( - wd.y, wd.x ), g = vec2( dot( vQ, wd ), dot( vQ, wp ) );
  #if WATER_LEVEL > 0
    float gust = texture2D( uDetail, g * vec2( 0.0021, 0.0052 ) - vec2( uTime * 0.0052, 0.0 ) ).a * 0.66
      + texture2D( uDetail, g * vec2( 0.0075, 0.021 ) - vec2( uTime * 0.013, 0.31 ) ).a * 0.34;
    gust = smoothstep( 0.3, 0.72, gust );
  #else
    float gust = 0.55;
  #endif
  float ripple = uChop * lee * mix( 0.28, 1.55, gust );

  // slope of the surface at every scale, and the variance hidden inside this pixel
  vec2 e2 = normalize( wd + wp * 0.55 );
  vec4 b1 = rippleBand( vQ, wd, 5.7, 0.0, uTime ), b2 = rippleBand( vQ, e2, 23.0, 0.37, uTime );
  vec2 k = vec2( 0.04 * ripple, 0.03 * mix( ripple, uChop * lee, 0.4 ) );
  vec2 s = b1.xy * k.x + b2.xy * k.y;
  float var = b1.z * k.x * k.x + b2.z * k.y * k.y;
  #if WATER_LEVEL > 0
    vec4 b3 = rippleBand( vQ, normalize( wd - wp * 0.42 ), 1.63, 0.71, uTime );
    float k3 = 0.026 * ripple * ripple / ( 0.25 + ripple );
    s += b3.xy * k3; var += b3.z * k3 * k3;
    // The swell the mesh carries is known exactly. Four long-crested waves seen edge on would rule the far water with
    // parallel lines, so further out they turn into roughness.
    float near = smoothstep( 78.0, 16.0, dist );
    var += 0.00093 * uChop * uChop * lee * lee * ( 1.0 - near );
    if ( near > 0.0 ) for ( int i = 0; i < 4; i ++ )
      s += uWave[ i ].xy * ( cos( uWave[ i ].z * dot( uWave[ i ].xy, vQ ) - uWave[ i ].w * uTime ) * uWave[ i ].z * uWaveB[ i ].x * uChop * lee * near );
  #endif
  float crest = 0.0;
  #if WATER_LEVEL > 1
    // small waves turning in to the beach
    float inshore = smoothstep( 4.2, 0.4, off ) * smoothstep( - 0.6, 0.15, off ) * smoothstep( 70.0, 30.0, dist );
    if ( inshore > 0.001 ) {
      float ph = off * 2.5 + uTime * 1.55 + acNoise( vQ * 0.31 ) * 5.0 + acNoise( vQ * 1.1 ) * 1.1;
      vec2 x1 = vec2( 1.0, 0.0 ), up = vec2( shoreAt( vQ + x1 ) - shoreAt( vQ - x1 ), shoreAt( vQ + x1.yx ) - shoreAt( vQ - x1.yx ) ) * 0.5;
      crest = pow( 0.5 + 0.5 * sin( ph ), 7.0 ) * inshore;
      s += up * ( cos( ph ) * 0.07 * inshore * ( 0.4 + 0.6 * crest ) );
    }
  #endif
  float sig2 = var * 0.5 + 0.000035, sigma = sqrt( sig2 );
  vec3 N = normalize( vec3( - s.x, 1.0, - s.y ) );

  // Fresnel averaged over the hidden slopes: rough water never becomes a full mirror at the horizon
  float fres = 0.0204 + 0.9796 * pow( 1.0 - max( dot( N, V ), 0.0 ), 5.0 * exp( - 2.69 * sigma ) ) / ( 1.0 + 22.7 * pow( sigma, 1.5 ) );

  // light that went into the water and came back
  float sunUp = max( acSunDir.y, 0.0 );
  float cosV = sqrt( 1.0 - ( 1.0 - V.y * V.y ) * 0.5625 ), cosS = sqrt( 1.0 - ( 1.0 - sunUp * sunUp ) * 0.5625 );
  vec3 light = uSun * ( sunUp * 0.318 * ( 1.0 - pow( 1.0 - sunUp, 5.0 ) ) * acCloudShade( vW ) ) + uAmbient;
  float depth = max( bedDepth( off ) + vW.y - ( ${LEVEL_Y} ), 0.0 );
  vec3 clear = exp( - uAbsorb * ( depth / cosV + depth / cosS ) );
  // rock flour stirred up close in keeps the shallows milky before the blue takes over
  vec3 scatter = mix( uDeep * vec3( 1.9, 1.75, 1.35 ), uDeep, smoothstep( 1.5, 15.0, depth ) ) * light * ( 1.0 - clear ) * ( 1.0 + 0.05 * b2.w * uChop );
  vec3 bed = vec3( 0.23, 0.215, 0.18 ) * light * ( 0.8 + 0.4 * texture2D( uDetail, vQ * 0.23 ).b );
  #if WATER_LEVEL > 1
    if ( uFlags.y > 0.5 && depth < 6.0 ) {
      // Follow the bent ray to the bed and look that point up in what was drawn: water shows its bed steeply even
      // when the look across it is almost level. The bed falls away faster past ten metres, so from a low eye the
      // straight look never reaches that far: hold the lookup on the last of the bed that can be seen.
      vec3 T = refract( - V, N, 0.75 );
      vec3 hit = vec3( vQ.x, ${LEVEL_Y}, vQ.y ) + T * ( depth / max( - T.y, 0.3 ) );
      float hold = max( - shoreAt( hit.xz ) - 8.4, 0.0 );
      vec2 x2 = vec2( 1.5, 0.0 ), out2 = - normalize( vec2( shoreAt( vQ + x2 ) - shoreAt( vQ - x2 ), shoreAt( vQ + x2.yx ) - shoreAt( vQ - x2.yx ) ) + 1e-4 );
      vec3 seen = vec3( hit.xz - out2 * hold, 0.0 ).xzy;
      seen.y = ${LEVEL_Y} - bedDepth( - shoreAt( seen.xz ) );
      vec3 look = seen - cameraPosition;
      float steep = - look.y / length( look.xz ) - 0.16 * max( dot( normalize( look.xz ), out2 ), 0.0 );
      vec4 hp = uViewProj * vec4( seen, 1.0 );
      vec3 below = texture2D( uGrab, clamp( hp.xy / hp.w * 0.5 + 0.5, 0.001, 0.999 ) ).rgb;
      // A pile or a hull standing in front of that spot is not the bed. By day the two are much alike; under the lamps
      // they are not, and nothing down there can be brighter than pale gravel in this light.
      below = mix( below, bed, smoothstep( 0.34, 0.6, dot( below, vec3( 0.333 ) ) / max( dot( light, vec3( 0.333 ) ), 1e-4 ) ) );
      // sunlight gathered by the waves into a net on the bed
      float net = smoothstep( 0.04, 0.3, depth ) * smoothstep( 3.0, 0.6, depth ) * smoothstep( 45.0, 9.0, dist ) * clamp( dot( uSun, vec3( 0.14 ) ) * sunUp, 0.0, 1.0 );
      if ( net > 0.01 ) {
        float h1 = rippleBand( hit.xz, e2, 4.3, 0.13, uTime ).w, h2 = rippleBand( hit.xz, normalize( vec2( - e2.y, e2.x ) + e2 * 0.6 ), 3.1, 0.57, uTime ).w;
        float c = 1.0 - min( 1.0, abs( h1 + h2 ) * 0.62 );
        c *= c;
        below *= 1.0 + ( c * c * ( 0.6 + 0.5 * h1 ) * 0.95 - 0.14 ) * net;
      }
      bed = mix( bed, below, smoothstep( 0.0, 0.05, steep ) * smoothstep( 6.0, 2.6, depth ) );
    }
    vec3 body = bed * clear + scatter;
    float alpha = smoothstep( 0.0, 0.03, depth );
  #else
    // No copy of the bed on these tiers. The real one shows through in the first few centimetres, and further out only
    // when looked at from above: a level look would pass over it and hit the far side of the valley.
    float solid = smoothstep( 0.1, 0.55, depth * 0.35 / max( V.y, 0.05 ) );
    vec3 body = scatter + bed * clear * solid;
    float alpha = max( 1.0 - dot( clear, vec3( 0.25, 0.45, 0.3 ) ) * ( 1.0 - solid ), fres ) * smoothstep( 0.0, 0.05, depth );
  #endif

  // reflection. At a grazing look only the faces turned towards us are seen, so it comes from higher up
  vec3 R = reflect( - V, N );
  float lift = sigma * 1.5 * exp( - V.y / ( 3.0 * sigma + 0.012 ) );
  R = normalize( vec3( R.x, abs( R.y ) + lift, R.z ) );
  float lod = clamp( 2.2 + log2( sigma * 26.0 + 0.04 ), 0.0, 6.0 );
  #if WATER_LEVEL == 1 || WATER_LEVEL == 2
    float high = max( smoothstep( 0.5, 0.66, R.y ), 1.0 - uFlags.x );
    vec3 refl = high > 0.0 ? skyAt( R, lod ) : vec3( 0.0 );
    if ( high < 1.0 ) refl = mix( pano( R, sigma, lod ), refl, high );
  #else
    vec3 refl = skyAt( R, lod );
  #endif
  vec4 mirror = vec4( 0.0 );
  #if WATER_LEVEL > 1
    if ( uFlags.z > 0.5 ) {
      vec4 mp = uMirrorMatrix * vec4( vQ.x, ${LEVEL_Y}, vQ.y, 1.0 );
      // a slope turns the reflected ray by twice its angle; along the line of sight that is a shift up the picture
      vec2 fw = normalize( - V.xz + 1e-5 ), e = vec2( 0.0, uLens.y * ( sigma * 1.6 + 0.0015 ) );
      vec2 mu = mp.xy / mp.w * 0.5 + 0.5 + vec2( dot( s, vec2( - fw.y, fw.x ) ) * ( 0.35 + V.y ), dot( s, fw ) - lift ) * uLens * 0.8;
      float ml = clamp( lod - 1.0, 0.0, 4.0 );
      mirror = textureLod( uMirror, clamp( mu, 0.002, 0.998 ), ml ) * 0.34
        + ( textureLod( uMirror, clamp( mu + e, 0.002, 0.998 ), ml ) + textureLod( uMirror, clamp( mu - e, 0.002, 0.998 ), ml ) ) * 0.22
        + ( textureLod( uMirror, clamp( mu + e * 2.2, 0.002, 0.998 ), ml + 0.7 ) + textureLod( uMirror, clamp( mu - e * 2.2, 0.002, 0.998 ), ml + 0.7 ) ) * 0.11;
    }
  #endif

  // the sun on the facets
  vec3 H = normalize( V + acSunDir );
  vec2 hs = - H.xz / max( H.y, 0.05 ) - s;
  if ( dot( hs, hs ) < 0.03 ) {
    // the finest wavelets, too small to shade anything else, break the sun into sparks
    vec4 b4 = rippleBand( vQ, e2, 0.83, 0.21, uTime );
    float k4 = 0.02 * ( 0.45 + ripple );
    hs -= b4.xy * k4; sig2 += b4.z * k4 * k4 * 0.5;
  }
  float gs = sig2 + 0.00009, fh = 0.0204 + 0.9796 * pow( 1.0 - max( dot( H, V ), 0.0 ), 5.0 );
  float p = fh * exp( - dot( hs, hs ) / ( 2.0 * gs ) ) / ( 6.2832 * gs * 4.0 * max( V.y, 0.06 ) * pow( max( H.y, 0.3 ), 4.0 ) );
  vec3 glint = uSun * min( p, 18.0 ) * smoothstep( 0.0, 0.03, acSunDir.y );

  // foam: a lace at the waterline and on the little breakers
  #if WATER_LEVEL > 1
    float fd = smoothstep( 60.0, 25.0, dist ) * smoothstep( 5.0, 3.5, off );
    if ( fd > 0.0 ) {
      float lace = texture2D( uDetail, vQ * 0.9 + vec2( uTime * 0.02, 0.0 ) ).b * 0.55 + texture2D( uDetail, vQ * 2.3 - vec2( 0.0, uTime * 0.03 ) ).b * 0.45;
      float edge = smoothstep( 0.05, 0.008, depth ) * 0.6 + crest * smoothstep( 2.0, 0.3, off ) * 0.4;
      float foam = clamp( edge * ( 0.12 + smoothstep( 0.45, 0.74, lace ) ), 0.0, 0.8 ) * fd * smoothstep( 0.1, 0.9, uChop );
      body = mix( body, vec3( 0.72, 0.75, 0.75 ) * light, foam );
      fres *= 1.0 - foam * 0.8;
    }
  #endif

  // Air between here and the eye. The mirror was seen through its whole path already, so only the rest is veiled.
  float m = fres * mirror.a;
  vec3 col = body * ( 1.0 - fres ) + refl * ( fres - m ) + glint;
  col = acAerial( col / max( 1.0 - m, 0.02 ), cameraPosition, - V, dist ) * ( 1.0 - m ) + mirror.rgb * fres;
  gl_FragColor = vec4( col, alpha );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Polar sheet round the eye: x and z in metres from the centre, y carries the local cell size. */
function polarSheet(sectors: number, cell: number, fine: number): THREE.BufferGeometry {
  const radii = [cell * 0.5];
  while (radii[radii.length - 1] < 4300) {
    const r = radii[radii.length - 1];
    radii.push(r + (r < fine ? Math.max(cell, ((r * TAU) / sectors) * 1.5) : r * 0.3));
  }
  const n = radii.length, pos = new Float32Array((n * sectors + 1) * 3), idx: number[] = [];
  pos[1] = cell;
  for (let i = 0; i < n; i++) for (let j = 0; j < sectors; j++) {
    const a = ((j + (i % 2) * 0.5) / sectors) * TAU, o = (1 + i * sectors + j) * 3;
    pos[o] = Math.cos(a) * radii[i]; pos[o + 1] = Math.max(cell, (radii[i] * TAU) / sectors, i ? radii[i] - radii[i - 1] : 0); pos[o + 2] = Math.sin(a) * radii[i];
    const j1 = (j + 1) % sectors, A = 1 + i * sectors + j, B = 1 + i * sectors + j1;
    if (i === 0) { idx.push(0, B, A); continue; }
    const C = 1 + (i - 1) * sectors + j, D = 1 + (i - 1) * sectors + j1;
    if (i % 2) idx.push(C, D, A, D, B, A); else idx.push(C, B, A, C, D, B);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(n * sectors > 65000 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return g;
}

/** Boxes over the open water, for asking whether any of it can be seen. */
function waterBoxes(): THREE.Box3[] {
  const out: THREE.Box3[] = [], S = 220;
  for (let x = -2300; x < 1000; x += S) for (let z = -400; z < 1700; z += S) {
    if (shoreDistance(x + S / 2, z + S / 2) < S * 0.6) out.push(new THREE.Box3(new THREE.Vector3(x, LAKE.y - 0.1, z), new THREE.Vector3(x + S, LAKE.y + 0.1, z + S)));
  }
  return out;
}

export interface Lake extends WorldModule {
  heightAt(x: number, z: number, t: number): number;
  normalAt(x: number, z: number, t: number, out?: THREE.Vector3): THREE.Vector3;
  /** Retakes the panorama on the next frame. It happens by itself when the light or the scene's top level changes. */
  refreshReflection(): void;
}

export function createLake(ctx: WorldContext): Lake {
  const { engine, scene, quality, atmosphere } = ctx;
  const level = { simple: 0, gerstner: 1, full: 2, reflection: 3 }[quality.water];
  const group = new THREE.Group();
  group.name = 'lake';
  const near = bakeShore(-200, 20, 320, 160, 2, true), far = bakeShore(-2420, -520, 260, 166, 14, false);
  const ripples = bakeRipples(level > 1 ? 256 : 128);
  ripples.anisotropy = Math.min(8, quality.anisotropy);
  const pano = level === 1 ? new Panorama(2048, 512) : level === 2 ? new Panorama(4096, 1024) : null;
  pano?.at.set(45, LAKE.y + 1.6, 140);
  const mirror = level === 3 ? new PlanarMirror(0.6, 1280) : level === 2 ? new PlanarMirror(0.4, 768) : null;
  const sky = atmosphere.sky.material.uniforms;

  const uniforms: Record<string, THREE.IUniform> = {
    uAtmo: atmoUniform, uTime: { value: 0 }, uCenter: { value: new THREE.Vector2() }, uChop: { value: 1 },
    uWave: { value: WAVES.map((w) => new THREE.Vector4(w.x, w.z, w.k, w.w)) }, uWaveB: { value: WAVES.map((w) => new THREE.Vector4(w.a, w.s, w.l, 0)) },
    uShoreNear: { value: near.tex }, uShoreFar: { value: far.tex }, uBoxNear: { value: near.box }, uBoxFar: { value: far.box },
    uRipple: { value: ripples }, uDetail: { value: detailTexture() },
    uZenith: sky.uZenith, uMid: sky.uMid, uHorizon: sky.uHorizon, uBand: sky.uBand, uSunColor: sky.uSunColor, uSkyA: sky.uSkyA, uCloudMap: sky.uCloudMap,
    uSun: { value: new THREE.Color() }, uAmbient: { value: new THREE.Color() },
    uDeep: { value: new THREE.Color(0.0085, 0.052, 0.078) }, uAbsorb: { value: new THREE.Vector3(0.4, 0.068, 0.05) },
    uPano: { value: pano?.target.texture ?? null }, uPanoAt: { value: pano?.at ?? new THREE.Vector3() },
    uGrab: { value: null }, uMirror: { value: mirror?.target.texture ?? null }, uMirrorMatrix: { value: mirror?.matrix ?? new THREE.Matrix4() },
    uLens: { value: new THREE.Vector2(1, 1) }, uViewProj: { value: new THREE.Matrix4() }, uFlags: { value: new THREE.Vector3() },
  };
  const material = new THREE.ShaderMaterial({ name: 'lake', vertexShader: VERT, fragmentShader: FRAG, uniforms, transparent: true, depthWrite: true, defines: { WATER_LEVEL: level } });
  const sheet = level === 0 ? polarSheet(96, 1.6, 60) : level === 1 ? polarSheet(128, 0.9, 80) : level === 2 ? polarSheet(160, 0.62, 100) : polarSheet(192, 0.5, 120);
  const mesh = new THREE.Mesh(sheet, material);
  mesh.name = 'lake-surface';
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;          // first of the see-through things: smoke, spray and glow lie over it
  group.add(mesh);

  let grab: THREE.FramebufferTexture | null = null;
  const flags = uniforms.uFlags.value as THREE.Vector3, lens = uniforms.uLens.value as THREE.Vector2, viewProj = uniforms.uViewProj.value as THREE.Matrix4, size = new THREE.Vector2();
  mesh.onBeforeRender = (renderer, _scene, camera) => {
    const c = camera as THREE.PerspectiveCamera, rt = renderer.getRenderTarget();
    (uniforms.uCenter.value as THREE.Vector2).set(c.matrixWorld.elements[12], c.matrixWorld.elements[14]);
    lens.set(c.projectionMatrix.elements[0] * 0.5, c.projectionMatrix.elements[5] * 0.5);
    if (level > 1 && rt) {
      size.set(rt.width, rt.height);
      viewProj.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
      // everything solid is on the canvas by now: keep a copy, so the water can bend the view of its own bed
      if (!grab || grab.image.width !== size.x || grab.image.height !== size.y || grab.type !== rt.texture.type) {
        grab?.dispose();
        grab = new THREE.FramebufferTexture(size.x, size.y);
        grab.type = rt.texture.type;
        grab.minFilter = grab.magFilter = THREE.LinearFilter;
        uniforms.uGrab.value = grab;
      }
      renderer.copyFramebufferToTexture(grab);
      flags.y = 1;
    } else flags.y = 0;
    material.uniformsNeedUpdate = true;
  };

  const boxes = waterBoxes(), frustum = new THREE.Frustum(), vp = new THREE.Matrix4(), hide = [mesh];
  let dead = false, dirty = true, children = 0, frame = 0;
  const relight = (): void => {
    const sun = engine.shadows.lights[0];
    // under floodlights the first light is a mast, not the sun
    (uniforms.uSun.value as THREE.Color).copy(sun.color).multiplyScalar(atmosphere.flood > 0 ? 0 : sun.intensity);
    const a = uniforms.uAmbient.value as THREE.Color, z = sky.uZenith.value as THREE.Color, m = sky.uMid.value as THREE.Color, h = sky.uHorizon.value as THREE.Color;
    a.setRGB(z.r * 0.4 + m.r * 0.35 + h.r * 0.25, z.g * 0.4 + m.g * 0.35 + h.g * 0.25, z.b * 0.4 + m.b * 0.35 + h.b * 0.25);
    dirty = true;
  };
  atmosphere.onChange(() => { if (!dead) relight(); });
  relight();

  engine.onBeforeRender(() => {
    if (dead || !group.parent || !mesh.visible) return;
    uniforms.uChop.value = chop();
    const cam = engine.camera, r = engine.renderer;
    if (++frame % 60 === 1 && scene.children.length !== children) dirty = true;
    if (dirty) {
      dirty = false;
      children = scene.children.length;
      if (mirror) scene.traverse((o) => { if ((o as THREE.Light).isLight) o.layers.enable(MIRROR_LAYER); });
      if (pano) { pano.capture(r, scene, hide); flags.x = 1; }
    }
    flags.z = 0;
    if (!mirror || cam.matrixWorld.elements[13] < LAKE.y + 0.1) return;
    frustum.setFromProjectionMatrix(vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    if (!boxes.some((b) => frustum.intersectsBox(b))) return;
    mirror.render(r, scene, cam, LAKE.y, hide, level === 3 ? null : MIRROR_LAYER);
    flags.z = 1;
  });

  return {
    group,
    update(_dt, time) { uniforms.uTime.value = time; },
    heightAt: (x, z, t) => waterHeight(x, z, t),
    normalAt: (x, z, t, out = new THREE.Vector3()) => waterNormal(x, z, t, out),
    refreshReflection() { dirty = true; },
    dispose() {
      dead = true;
      sheet.dispose(); material.dispose(); ripples.dispose(); near.tex.dispose(); far.tex.dispose(); grab?.dispose(); pano?.dispose(); mirror?.dispose();
    },
  };
}
