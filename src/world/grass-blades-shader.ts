// How one leaf of grass grows, bends and takes the light. See grass-blades.ts for where they stand.
import { ATMO_GLSL } from '../core/shading.ts';
import { FIELD } from './site-plan.ts';
import { SWARD_SURFACE } from './stadium-turf-shader.ts';

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : String(v));

export const BLADE_VERTEX_PARS = /* glsl */`
attribute vec4 aBlade;     // place in the tile, rank, a random number
attribute vec3 aTile;      // middle of the tile, a number of its own
uniform sampler2D uLook, uLay, uRise, uLive;
uniform vec4 uPlan;
uniform vec4 uMasts[ 2 ];
uniform vec4 uRing;        // from, to, edge of a tile, leaves per square metre
uniform vec2 uEnds;        // overlap with the ring before and after
uniform vec4 uLens;        // what a pixel covers a metre away, lens factor, least width in pixels, end of the last ring
varying vec3 vSkin;        // colour
varying vec4 vFace;        // normal of the leaf, how far up it
varying vec4 vLay;         // lean in plan, dew, light passed
varying vec4 vRest;        // whitewash, floodlight pool, a random number, nearness (1 a leaf fills pixels, 0 a pixel holds leaves)
${ATMO_GLSL}

// whitewash on the leaves: the parts of the creases that run past the strip, the ring and the line under the rope
float bladePaint( vec2 p ) {
  vec2 q = abs( p );
  float back = ${f(FIELD.pitchLength / 2)} - q.x, m = 0.0;
  if ( q.y < 2.0 && q.y > 1.5 ) m = step( abs( back - 1.2425 ), 0.0225 ) * step( q.y, 1.98 );
  float e = q.x - ${f(FIELD.pitchLength / 2)}, d = ( e > 0.0 ? length( vec2( e, q.y ) ) : q.y ) - ${f(FIELD.innerCircle)};
  if ( abs( d ) < 0.04 ) m = step( fract( ( e > 0.0 ? ${f(FIELD.pitchLength / 2)} + ${f(FIELD.innerCircle)} * atan( e, q.y ) : q.x ) / 2.5 + 0.18 ), 0.36 );
  vec2 o = p / vec2( ${f(FIELD.rx)}, ${f(FIELD.rz)} );
  float k = length( o ), rim = k * ( k - 1.0 ) / length( o / vec2( ${f(FIELD.rx)}, ${f(FIELD.rz)} ) );
  return max( m, step( abs( rim ), 0.05 ) );
}
`;

export const BLADE_VERTEX = /* glsl */`
  vec3 transformed = vec3( 0.0, -50.0, 0.0 );
  {
    // tiles are laid in four turns, so their pattern does not repeat
    vec2 c = aBlade.xy - 0.5;
    float own = aTile.z, turn = mod( own, 4.0 );
    c = turn < 1.0 ? c : turn < 2.0 ? vec2( - c.y, c.x ) : turn < 3.0 ? - c : vec2( c.y, - c.x );
    vec2 root = aTile.xy + c * uRing.z;
    float r1 = fract( aBlade.w + own * 0.1373 ), r2 = fract( aBlade.w * 61.7 + own * 0.0719 ), r3 = fract( aBlade.w * 397.3 + own * 0.0311 ), r4 = fract( aBlade.w * 1511.9 + own * 0.271 );
    vec2 at = ( root - uPlan.xy ) * uPlan.zw, p = root - vec2( ${f(FIELD.cx)}, ${f(FIELD.cz)} );
    vec4 look = texture2D( uLook, at );
    float ground = texture2D( uRise, at ).x;
    vec3 toEye = cameraPosition - vec3( root.x, ground, root.y );
    float dist = length( toEye ), d = dist / uLens.y;

    // how many of the leaves stand: fewer and fewer towards the end, the ring before and after taking their share
    float share = smoothstep( uRing.x * ( 1.0 - uEnds.x ) - 1e-4, uRing.x + 1e-4, d );
    share *= uEnds.y > 0.0 ? 1.0 - smoothstep( uRing.y * ( 1.0 - uEnds.y ), uRing.y, d ) : 1.0 - smoothstep( uRing.y * 0.45, uRing.y, d );
    // none on the strip, whose edge is cut with a knife
    float off = max( abs( p.x ) - ${f(FIELD.pitchLength / 2 + 2.75)}, abs( p.y ) - ${f(FIELD.stripWidth / 2)} );
    share *= look.a * step( 0.001, off );
    float grown = clamp( ( share * 1.12 - aBlade.z ) / 0.12, 0.0, 1.0 );
    if ( grown > 0.0 ) {
      vec4 lay = texture2D( uLay, at );
      vec3 live = texture2D( uLive, at ).rgb;
      float tall = texture2D( uRise, at ).y;
      vec2 lean = lay.xy * 2.0 - 1.0;
      float t = position.y, wild = smoothstep( 0.02, 0.09, tall );
      // clover and seedlings among the ryegrass; dry leaves where the ground is dry
      float dryLeaf = step( r4, 0.045 + 0.55 * lay.w * lay.w + 0.10 * wild ), weed = step( 0.955, r3 ) * ( 1.0 - wild );
      float size = tall * ( 0.62 + 0.62 * r1 + 0.5 * wild * r2 * r2 ) * mix( 1.0, 0.72, weed ) * ( 0.25 + 0.75 * grown );
      // trodden on, a leaf lies down; so does the one the ball has just rolled over, a little
      float press = clamp( live.g * ( 0.7 + 0.6 * r2 ), 0.0, 1.0 );
      size *= mix( 1.0, 0.8, press );

      // --- the way it leans -----------------------------------------------------------------------------------------
      float a = r2 * 6.2831853, firm = length( lean );
      vec2 dir = lean * 1.5 + vec2( cos( a ), sin( a ) ) * ( 0.62 + 0.3 * wild );
      dir = normalize( dir + 1e-4 );
      float bow = mix( mix( 0.40, 1.05, r3 ), mix( 0.35, 0.9, r3 ), wild ) + firm * 0.25 + press * 2.2;
      vec2 gust = acWind.xy * acWind.z * ( 0.10 + 0.55 * pow( acNoise( root * 0.09 - acWind.xy * acTime * 0.55 ), 3.0 ) );
      float shiver = sin( acTime * ( 5.0 + 4.0 * r1 ) + a * 3.0 + root.x * 2.1 ) * 0.06 * ( 0.3 + acWind.z );
      // short grass hardly moves, long grass goes with the wind
      vec2 blow = ( gust + shiver * vec2( - dir.y, dir.x ) ) * ( 0.35 + 1.5 * wild ) * ( 1.0 - press );
      float curl = t * ( 0.45 + 0.55 * t );
      vec2 run = dir * bow * curl + blow * t * t;
      float rise = t * ( 1.0 - 0.18 * t * bow ) / sqrt( 1.0 + 0.4 * dot( run, run ) ) * mix( 1.0, 0.22, press );

      // --- its width: never thinner than a pixel, so it cannot flicker ------------------------------------------------
      float px = uLens.x * dist, wide = mix( 0.00095, 0.0019, wild ) * ( 0.75 + 0.7 * r3 ) * mix( 1.0, 1.7, weed ), near = clamp( wide * 2.6 / px - 0.12, 0.0, 1.0 );
      float halfWide = max( wide, px * uLens.z * 0.5 ) * mix( 1.0, 0.72, t );
      vec2 e = normalize( toEye.xz + 1e-4 ), across = vec2( - dir.y, dir.x );
      // turned at random, but not edge on to the lens
      vec2 side = vec2( - e.y, e.x ); side *= dot( side, across ) < 0.0 ? -1.0 : 1.0;
      side = normalize( mix( across, side, 0.55 ) );
      transformed = vec3( root.x, ground - 0.0006, root.y ) + vec3( run.x, rise, run.y ) * size;
      transformed.xz += side * halfWide * position.x;

      // --- how it looks ---------------------------------------------------------------------------------------------
      vec3 mean = look.rgb * look.rgb;
      // dark at the root, pale at the tip; when a pixel holds many leaves, their mean
      float up = mix( 0.62, t, 0.55 + 0.45 * near ), deep = mix( 0.30, 1.50, smoothstep( 0.0, 0.95, up ) );
      vec3 skin = mean * deep * ( 1.0 + ( r1 - 0.5 ) * 0.66 * ( 0.55 + 0.45 * near ) );
      skin *= mix( vec3( 0.86, 0.98, 1.10 ), vec3( 1.16, 1.02, 0.78 ), mix( 0.5, r2, 0.3 + 0.7 * near ) );
      skin = mix( skin, vec3( 0.270, 0.245, 0.110 ) * ( 0.40 + 0.75 * up ), dryLeaf * ( 0.30 + 0.50 * near ) );
      skin = mix( skin, mean * vec3( 0.62, 0.92, 0.72 ) * ( 0.8 + 0.5 * up ), weed * 0.7 );
      // the cut end is bleached
      skin = mix( skin, vec3( 0.250, 0.285, 0.120 ), smoothstep( 0.80, 1.0, t ) * 0.22 * near * ( 1.0 - wild ) );
      skin *= ( 1.0 + 0.16 * press ) * ( 1.0 + 0.14 * near );
      skin = mix( skin, vec3( 0.186, 0.160, 0.106 ) * ( 0.6 + 0.5 * r1 ), live.b * 0.6 );
      vSkin = skin;
      vRest = vec4( bladePaint( p ) * step( 0.12, t ), 1.0, r1, near );
      float wetness = smoothstep( 0.25, 1.0, acWet );
      vLay = vec4( lean, lay.z * wetness * ( 1.0 - 0.94 * live.r ), ( 1.0 - 0.75 * dryLeaf ) * mix( 0.45, 1.25, t ) * mix( 1.0, 0.4 + 1.3 * t, near ) );
      // a leaf is seen from whichever side it is seen from; its face is what is square to its run and its width
      vec2 dRun = dir * bow * ( 0.45 + 1.1 * t ) + blow * 2.0 * t;
      vec3 along = normalize( vec3( dRun.x, max( 0.12, 1.0 - 0.36 * t * bow ), dRun.y ) ), face = normalize( cross( vec3( side.x, 0.0, side.y ), along ) );
      if ( face.y < 0.0 ) face = - face;
      face = normalize( face + vec3( side.x, 0.0, side.y ) * position.x * 0.5 );
      vFace = vec4( normalize( mix( vec3( 0.0, 1.0, 0.0 ), face, 0.30 + 0.45 * near ) ), t );
      if ( acFlood > 0.02 ) {
        vec2 g = root - uMasts[ 0 ].xy, h = root - uMasts[ 0 ].zw, i = root - uMasts[ 1 ].xy, j = root - uMasts[ 1 ].zw;
        const float K = 1.0 / ( 2.0 * 24.0 * 24.0 );
        vRest.y = mix( 1.0, 0.66 + 0.40 * min( exp( - dot( g, g ) * K ) + exp( - dot( h, h ) * K ) + exp( - dot( i, i ) * K ) + exp( - dot( j, j ) * K ), 1.5 ), acFlood );
      }
    }
  }
`;

export const BLADE_FRAGMENT_PARS = /* glsl */`
varying vec3 vSkin; varying vec4 vFace; varying vec4 vLay; varying vec4 vRest;
${ATMO_GLSL}
${SWARD_SURFACE}
`;

export const BLADE_FRAGMENT = /* glsl */`
  {
    vec3 eye = ( vec4( vViewPosition, 0.0 ) * viewMatrix ).xyz;
    gV = normalize( eye );
    vec2 Vh = - gV.xz / max( length( gV.xz ), 1e-3 );
    float graze = clamp( 1.0 - abs( gV.y ), 0.0, 1.0 ), t = vFace.w, near = vRest.w, dew = vLay.z;
    vec3 col = vSkin;
    gN = normalize( vFace.xyz );
    gLean = vLay.xy;
    gThrough = vLay.w;
    gGloss = mix( 1.0, 0.2 + 2.6 * gN.y * gN.y * t, near ) * ( 1.0 - 0.6 * dew );
    gRough = 0.72 - 0.14 * near;
    gPool = vRest.y;
    if ( acWet > 0.01 ) {
      col *= 1.0 - 0.13 * acWet;
      // drops hang along the leaf and sit on its tip
      float beads = mix( 0.6, smoothstep( 0.25, 0.9, t ) * ( 0.7 + 0.6 * vRest.z ), near );
      col = mix( col, vec3( 0.235, 0.300, 0.250 ) * 1.15, dew * beads * ( 0.12 + 0.30 * graze * graze ) );
      gRough = mix( gRough, 0.45, dew * 0.7 );
      gSheen += dew * 0.12;
      float a = fract( vRest.z * 97.3 ), h = fract( vRest.z * 31.7 );
      vec3 bead = normalize( vec3( a - 0.5, 0.62, h - 0.5 ) * vec3( 1.8, 1.0, 1.8 ) );
      float spark = pow( max( dot( bead, normalize( acSunDir + gV ) ), 0.0 ), 1100.0 ) * step( 0.72, fract( vRest.z * 211.7 ) );
      col += vec3( 1.0, 0.95, 0.85 ) * spark * dew * smoothstep( 0.82, 0.85, t ) * smoothstep( 0.90, 0.87, t ) * 13.0 * near;
    }
    col = mix( col, vec3( 0.80, 0.80, 0.77 ), vRest.x * 0.86 );
    float away = dot( gLean, Vh );
    col *= 1.0 + away * ( 0.12 + 0.16 * graze );
    col = mix( col, col * vec3( 1.05, 1.0, 1.06 ), max( away, 0.0 ) * graze );
    gN = normalize( gN - vec3( gLean.x, 0.0, gLean.y ) * 0.06 );
    diffuseColor.rgb = col;
  }
`;
