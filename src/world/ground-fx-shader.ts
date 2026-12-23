// Flight and light of the particles of ground-fx.ts. Position is a closed formula of age: thrown up, slowed by the air,
// carried off by the wind, at rest once it is back on the ground.
import { ATMO_GLSL, inject } from '../core/shading.ts';

export const FX_VERTEX_PARS = /* glsl */`
attribute vec4 aFrom;      // birthplace, time of birth
attribute vec4 aMove;      // velocity, drag
attribute vec4 aForm;      // life, age at landing, size, a random number
attribute vec4 aTint;      // colour, kind (bits) or thickness (puffs)
uniform float uNow, uPixel;
varying vec2 vQuad;
varying vec4 vTint;
varying vec4 vState;       // age 0..1, a random number, height above the ground, share of a pixel it covers
varying vec3 vTurn;        // normal of a leaf
${ATMO_GLSL}
vec3 fxAt( float t ) {
  float k = aMove.w, e = ( 1.0 - exp( - k * t ) ) / k;
  #ifdef FX_PUFF
  // dust hangs: the air takes its speed, then its own weight brings it down slowly
  vec3 wind = vec3( acWind.x, 0.0, acWind.y ) * acWind.z * 0.55;
  return aFrom.xyz + aMove.xyz * e + wind * ( t - e ) - vec3( 0.0, 0.05 * t * t, 0.0 );
  #else
  vec3 wind = vec3( acWind.x, 0.0, acWind.y ) * acWind.z * ( aTint.w > 0.5 && aTint.w < 1.5 ? 0.9 : 0.25 );
  return aFrom.xyz + vec3( aMove.xz * e, 0.0 ).xzy + wind * ( t - e ) + vec3( 0.0, ( aMove.y + 9.81 / k ) * e - 9.81 * t / k, 0.0 );
  #endif
}
`;

export const FX_VERTEX = /* glsl */`
  vec3 transformed = vec3( 0.0, -50.0, 0.0 );
  {
    float age = uNow - aFrom.w, life = aForm.x;
    vQuad = position.xy; vTint = aTint; vTurn = vec3( 0.0, 1.0, 0.0 ); vState = vec4( 1.0, aForm.w, 0.0, 0.0 );
    if ( age >= 0.0 && age < life ) {
      float seed = aForm.w, u = age / life, t = min( age, aForm.y );
      vec3 at = fxAt( t ), eye = cameraPosition - at;
      float dist = length( eye );
      eye /= dist;
      vec3 right = normalize( vec3( eye.z, 0.0, - eye.x ) + 1e-5 ), up = cross( eye, right );
      right = normalize( right );
      vState = vec4( u, seed, 0.0, 1.0 );
      #ifdef FX_PUFF
      float r = aForm.z * ( 0.35 + 1.9 * sqrt( u ) ), spin = ( seed - 0.5 ) * 5.0 + u * ( seed - 0.5 ) * 2.4;
      vec2 q = mat2( cos( spin ), sin( spin ), - sin( spin ), cos( spin ) ) * position.xy;
      transformed = at + ( right * position.x + up * position.y ) * r;
      vQuad = q;
      vTurn = right * position.x + up * position.y;
      vState.z = transformed.y - aFrom.y;
      #else
      float s = aForm.z, least = uPixel * dist * 0.55;
      if ( aTint.w < 0.5 ) {
        // a drop, drawn out along its path as a shutter would see it
        vec3 v = ( fxAt( t + 0.004 ) - fxAt( max( t - 0.004, 0.0 ) ) ) * ( t > 0.004 ? 1.0 : 2.0 );
        v -= eye * dot( v, eye );
        float l = length( v );
        vec3 on = l > 1e-5 ? v / l : up, across = cross( eye, on );
        float w = max( s, least );
        float streak = l * 0.22;
        // what is drawn out is also thinned out
        vState.w = min( 1.0, s / w ) * ( 0.35 + 0.65 * w / ( w + streak ) );
        transformed = at + on * position.y * ( w + streak ) + across * position.x * w;
      } else if ( aTint.w < 1.5 ) {
        // a cut leaf tumbles until it lands, then lies where it fell
        float a = seed * 40.0 + t * ( 9.0 + 16.0 * seed ), b = seed * 91.0 + t * 7.0, rest = smoothstep( 0.0, 0.05, age - aForm.y );
        vec3 on = normalize( mix( vec3( cos( b ) * cos( a ), sin( a ), sin( b ) * cos( a ) ), vec3( cos( b ), 0.12, sin( b ) ), rest ) );
        vec3 n = normalize( mix( vec3( - sin( b ), 0.4 * cos( a ), cos( b ) ), vec3( 0.0, 1.0, 0.0 ), rest ) ), across = normalize( cross( on, n ) );
        // never quite edge on
        across = normalize( across + cross( eye, on ) * 0.5 * sign( dot( across, cross( eye, on ) ) + 1e-4 ) );
        float w = max( s * 0.19, least ), gone = 1.0 - smoothstep( 0.86, 1.0, u );
        vState.w = min( 1.0, s * 0.2 / w + 0.35 );
        transformed = at + ( on * position.y * max( s, least ) + across * position.x * w * ( 1.0 - 0.55 * position.y * position.y ) ) * gone;
        transformed.y = max( transformed.y, aFrom.y );
        vTurn = n;
      } else {
        float w = max( s, least ), gone = 1.0 - smoothstep( 0.8, 1.0, u );
        vState.w = min( 1.0, s / w );
        transformed = at + ( right * position.x + up * position.y ) * w * gone;
        vTurn = right * position.x + up * position.y;
      }
      #endif
    }
  }
`;

const PARS = /* glsl */`
varying vec2 vQuad; varying vec4 vTint; varying vec4 vState; varying vec3 vTurn;
uniform sampler2D uDetail;
${ATMO_GLSL}
vec3 gTurn = vec3( 0.0, 1.0, 0.0 ), gEye = vec3( 0.0, 1.0, 0.0 );
`;
const lit = (fragment: string, main: string, light: string): string => {
  let f = inject(fragment, '#include <common>', PARS);
  f = inject(f, '#include <color_fragment>', main);
  f = inject(f, '#include <lights_lambert_pars_fragment>', /* glsl */`
void RE_Direct_Fx( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
  vec3 l = ( vec4( directLight.direction, 0.0 ) * viewMatrix ).xyz;
  float ahead = 0.5 - 0.5 * dot( gEye, l ), d = 0.0;
${light}
  // the eye takes part of a low sun's orange for white, as on the turf
  vec3 sun = mix( directLight.color, vec3( dot( directLight.color, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.45 );
  reflectedLight.directDiffuse += d * sun * RECIPROCAL_PI * material.diffuseColor;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Fx`);
  return f;
};
const EYE = '  gEye = normalize( ( vec4( vViewPosition, 0.0 ) * viewMatrix ).xyz );\n';

/** Soft puffs: torn by two reads of noise that drift apart, thinner where they meet the ground. */
export const puffShader = (fragment: string): string => lit(fragment, `${EYE}
  {
    float r2 = dot( vQuad, vQuad ), u = vState.x;
    if ( r2 >= 1.0 ) discard;
    vec2 at = vQuad * 0.16 + vState.y * vec2( 7.3, 3.1 );
    float n = texture2D( uDetail, at + u * 0.05 ).a * 0.62 + texture2D( uDetail, at * 2.3 - u * 0.09 ).b * 0.38;
    float body = smoothstep( 0.0, 0.85, ( 1.0 - sqrt( r2 ) ) * 1.3 - ( n - 0.22 ) * ( 1.1 + 1.1 * u ) );
    float fade = smoothstep( 0.0, 0.05, u ) * pow( 1.0 - u, 1.7 ), foot = smoothstep( 0.0, 0.05, vState.z );
    diffuseColor = vec4( vTint.rgb, vTint.w * body * fade * mix( 0.35, 1.0, foot ) );
    gTurn = normalize( vTurn + gEye * sqrt( 1.0 - r2 ) + ( n - 0.5 ) * 0.6 );
  }
`, '  d = 0.50 + 0.50 * max( 0.0, 0.3 + 0.7 * dot( gTurn, l ) ) + 1.7 * pow( ahead, 6.0 );');

/** Drops, leaves and crumbs. */
export const bitShader = (fragment: string): string => lit(fragment, `${EYE}
  {
    float r2 = dot( vQuad, vQuad ), kind = vTint.w, a = 1.0;
    if ( vState.x >= 1.0 ) discard;
    if ( kind < 0.5 ) a = ( 1.0 - smoothstep( 0.35, 1.0, r2 ) ) * vState.w;
    else if ( kind > 1.5 ) a = ( 1.0 - smoothstep( 0.6, 1.0, r2 ) ) * vState.w;
    else a = vState.w;
    diffuseColor = vec4( vTint.rgb * ( kind > 0.5 && kind < 1.5 ? 0.75 + 0.5 * abs( vQuad.x ) : 1.0 ), a );
    gTurn = kind > 1.5 ? normalize( vTurn + gEye * sqrt( max( 1.0 - r2, 0.0 ) ) ) : normalize( vTurn );
  }
`, `  // water passes the light on, straight ahead above all; leaves let it through; soil does neither
  if ( vTint.w < 0.5 ) d = 0.22 + 26.0 * pow( ahead, 14.0 ) + 1.5 * pow( max( dot( gEye, l ), 0.0 ), 8.0 );
  else if ( vTint.w < 1.5 ) d = 0.25 + 0.75 * abs( dot( gTurn, l ) ) + 1.6 * ahead * ahead * ahead;
  else d = 0.18 + 0.82 * max( 0.0, 0.3 + 0.7 * dot( gTurn, l ) );`);
