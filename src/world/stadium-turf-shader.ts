// The turf shader. Everything drawn on the ground (mowing, wear, the square, the strip, its cracks and creases, the ring,
// the rope line, gravel ways through the bank) is a function of position, integrated over the pixel's footprint rather
// than sampled at its centre, so it stays crisp under the helmet and never shimmers from the gantry 100 m away.
//
// Light: cut grass is not a flat matt sheet. It is a canopy of glossy, translucent, near-vertical leaves that all lean
// the way the mower went. `RE_Direct_Turf` lights it as one: leaves leaning away from the eye or the light show their
// broad faces and read pale, leaves leaning towards it show their shadowed tips, light comes through them when the sun is
// ahead, and a sun on the horizon still lights them side on.
import { FIELD } from './site-plan.ts';
import { ATMO_GLSL, inject } from '../core/shading.ts';
import { CRACKS, WEAR_MAP } from './stadium-turf-wear.ts';

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : String(v));
export const SQUARE_HALF = (FIELD.strips * FIELD.stripWidth) / 2;
/** Mowing width of a light or dark band: five to the width of the square, so the bands meet its edges. */
export const MOW = (SQUARE_HALF * 2) / 5;

/** What a surface that is lit as grass hands to the lighting. */
export const SWARD_SURFACE = /* glsl */`
vec3 gN = vec3( 0.0, 1.0, 0.0 );     // world normal of the leaves
vec3 gGround = vec3( 0.0, 1.0, 0.0 ); // world normal of the ground they stand on
vec3 gV = vec3( 0.0, 1.0, 0.0 );     // towards the eye
vec2 gLean = vec2( 0.0 );            // which way the leaves lean, plan, length 0..1
float gFibre = 1.0;                  // 1 standing grass, 0 bare ground
float gRough = 0.8;
float gSheen = 0.4;
float gThrough = 1.0;                // how much light the leaves pass
float gGloss = 1.0;                  // how squarely this leaf turns its polished face up, mean 1
float gPool = 1.0;
`;

export const TURF_PARS = /* glsl */`
varying vec3 vTW;
varying vec4 vTA;          // 0 field / 1 bank, metres outside the rope, offset from a gravel way, metres in from the mesh's outer edge
uniform sampler2D uSward;
uniform sampler2D uStraw;
uniform sampler2D uDetail;
uniform sampler2D uWearMap;
uniform sampler2D uCracks;
uniform vec4 uMow;         // pattern (0 linear, 1 concentric, 2 checkerboard), sward tile, straw tile, seconds
uniform vec4 uPitchA;      // grass, dry, cracks, damp
uniform vec4 uPitchB;      // wear, -, -, -
uniform vec4 uMasts[ 2 ];  // floodlight aim points on the ground, plan
uniform sampler2D uLive;   // what the match has done to the grass: dew wiped, leaves flat, soil showing
uniform vec4 uPlan;        // corner and scale of the maps of the whole ground
uniform vec4 uBlades;      // real blades stand on it from the eye out to x metres, y as thickly as they come, z lens factor
${ATMO_GLSL}

const vec2 T_MID = vec2( ${f(FIELD.cx)}, ${f(FIELD.cz)} );
const vec2 T_OVAL = vec2( ${f(FIELD.rx)}, ${f(FIELD.rz)} );
const float T_HALF = ${f(FIELD.pitchLength / 2)};      // stumps to middle
const float T_STRIP = ${f(FIELD.stripWidth)};
const float T_SQ = ${f(SQUARE_HALF)};
const float T_SQL = ${f(FIELD.squareHalfLength)};
const float T_MOW = ${f(MOW)};
const float T_RING = ${f(FIELD.innerCircle)};

${SWARD_SURFACE}
// what the maps for the blades want to know: how densely leaves stand here, how tall (metres), dew they hold, how dry they are
float gStand = 1.0, gTall = 0.0, gDewy = 0.0, gDry = 0.0;

// share of the footprint fp, centred on d, that lies in [ a, b ]
float tfBox( float d, float a, float b, float fp ) { return clamp( ( min( d + fp * 0.5, b ) - max( d - fp * 0.5, a ) ) / fp, 0.0, 1.0 ); }
// alternating bands one unit wide, +1 / -1, averaged over the footprint
float tfBand( float x, float fp ) {
  vec2 t = abs( fract( vec2( x - fp * 0.5, x + fp * 0.5 ) * 0.5 ) * 2.0 - 1.0 );
  return clamp( ( t.x - t.y ) / fp, -1.0, 1.0 );
}
// dashes of the given duty, period one
float tfDash( float x, float duty, float fp ) {
  vec2 e = vec2( x - fp * 0.5, x + fp * 0.5 );
  vec2 i = floor( e ) * duty + min( fract( e ), vec2( duty ) );
  return clamp( ( i.y - i.x ) / fp, 0.0, 1.0 );
}
float tfSegment( vec2 p, vec2 a, vec2 b ) { vec2 e = b - a, q = p - a; return length( q - e * clamp( dot( q, e ) / dot( e, e ), 0.0, 1.0 ) ); }
// loose stones: distance to the border of a jittered cell, and a random number for the cell
vec2 tfStone( vec2 p ) {
  vec2 i = floor( p ), q = fract( p );
  float d1 = 9.0, d2 = 9.0; vec2 id = i;
  for ( int y = - 1; y <= 1; y ++ ) for ( int x = - 1; x <= 1; x ++ ) {
    vec2 g = vec2( float( x ), float( y ) ), r = g + 0.12 + 0.76 * vec2( acHash( i + g ), acHash( i + g + 37.3 ) ) - q;
    float d = dot( r, r );
    if ( d < d1 ) { d2 = d1; d1 = d; id = i + g; } else if ( d < d2 ) d2 = d;
  }
  return vec2( sqrt( d2 ) - sqrt( d1 ), acHash( id + 11.0 ) );
}
// a baked tile without its repeat: patches of it at offsets picked by a slow noise, joined along the leaves
vec4 tfLay( sampler2D map, vec2 uv, vec2 gx, vec2 gy, float pick ) {
  float i = floor( pick ), k = pick - i;
  vec4 a = textureGrad( map, uv + sin( vec2( 3.1, 7.3 ) * i ), gx, gy ), b = textureGrad( map, uv + sin( vec2( 3.1, 7.3 ) * ( i + 1.0 ) ), gx, gy );
  return mix( a, b, smoothstep( 0.3, 0.7, k - 0.3 * ( a.r - b.r ) ) );
}
// leaf colour from the bottom of the sward (0) to the sunlit tips (1)
vec3 tfLeaf( float t, float dry ) {
  vec3 c = t < 0.5 ? mix( vec3( 0.017, 0.038, 0.011 ), vec3( 0.066, 0.137, 0.028 ), t * 2.0 ) : mix( vec3( 0.066, 0.137, 0.028 ), vec3( 0.165, 0.262, 0.066 ), t * 2.0 - 1.0 );
  return mix( c, vec3( 0.275, 0.232, 0.112 ) * ( 0.35 + 1.1 * t ), dry );
}
`;

export const TURF_MAIN = /* glsl */`
  {
    vec2 w = vTW.xz, p = w - T_MID;
    vec2 dx = dFdx( w ), dy = dFdy( w );
    vec2 fw = max( abs( dx ) + abs( dy ), vec2( 1e-4 ) );      // footprint along each plan axis
    float mpp = max( length( dx ), length( dy ) );
    vec3 V = vTW - cameraPosition;
    float dist = length( V );
    V /= dist;
    gV = - V;
    vec2 Vh = V.xz / max( length( V.xz ), 1e-3 );
    float graze = clamp( 1.0 - abs( V.y ), 0.0, 1.0 );
    gGround = normalize( ( vec4( vNormal, 0.0 ) * viewMatrix ).xyz );

    // broad, middle and fine variation; every read is mipmapped, so each fades to its mean on its own
    vec4 n1 = texture2D( uDetail, w * 0.0213 + 0.13 );
    vec4 n2 = texture2D( uDetail, vec2( w.x * 0.8 - w.y * 0.6, w.x * 0.6 + w.y * 0.8 ) * 0.091 );
    // the finest read repeats every metre and a half, so it is woven from two that disagree
    vec4 n3 = texture2D( uDetail, vec2( w.x * 0.6 + w.y * 0.8, - w.x * 0.8 + w.y * 0.6 ) * 0.67 );
    n3 = mix( n3, texture2D( uDetail, vec2( w.x * 0.28 - w.y * 0.96, w.x * 0.96 + w.y * 0.28 ) * 0.53 + 0.31 ), smoothstep( 0.38, 0.62, n2.a * 0.5 + n2.b * 0.5 ) );
    float broad = n1.a - 0.5, clump = n2.a - 0.5, fine = n3.a - 0.5, grain = n3.b - 0.5;

    float bank = step( 0.5, vTA.x );
    float X = abs( p.x ), Z = abs( p.y );
    vec2 lean = vec2( 0.0 );                   // direction and strength of the lay
    float layer = 0.0;                         // tone that does not depend on the eye: overlaps, edges
    float dry = 0.0, wear = 0.0, cut = 0.0;    // straw colour, bare share, how close it is cut
    float kr = length( p / T_OVAL );           // 1 on the rope
    float inRope = - ( kr * ( kr - 1.0 ) ) / max( length( p / ( T_OVAL * T_OVAL ) ), 1e-4 );   // metres inside the rope, exact near it
    vec2 radial = normalize( p / ( T_OVAL * T_OVAL ) + 1e-6 ), tangent = vec2( - radial.y, radial.x );
    float inSquare = 0.0;

    if ( bank < 0.5 ) {
      // --- mowing ---------------------------------------------------------------------------------------------------
      // the driver holds a line to within a few centimetres
      vec2 wob = vec2( n1.b - 0.5, n1.a - 0.5 ) * 0.16;
      vec2 q = ( p + wob ) / T_MOW + 0.5, fq = max( fw / T_MOW, vec2( 0.022 ) );
      float bx = tfBand( q.x, fq.x ), bz = tfBand( q.y, fq.y );
      // the mower's three cylinders leave a faint seam inside every band
      float unit = 0.0;
      if ( uMow.x < 0.5 ) {
        lean = vec2( bz, 0.0 );
        unit = tfBox( abs( fract( q.y * 3.0 + 0.5 ) - 0.5 ), 0.0, 0.035, fq.y * 3.0 );
      } else if ( uMow.x < 1.5 ) {
        float r = kr * 56.0 / T_MOW + ( n1.b - 0.5 ) * 0.04, fr = max( fwidth( kr ) * 56.0 / T_MOW, 0.022 );
        lean = tangent * tfBand( r, fr );
        unit = tfBox( abs( fract( r * 3.0 + 0.5 ) - 0.5 ), 0.0, 0.035, fr * 3.0 );
      } else {
        lean = vec2( bz, bx ) * 0.74;
        layer += 0.055 * bx * bz;
        unit = 0.6 * tfBox( abs( fract( q.y * 3.0 + 0.5 ) - 0.5 ), 0.0, 0.035, fq.y * 3.0 );
      }
      // two finishing laps round the edge square off the ends of the bands
      if ( uMow.x < 0.5 || uMow.x > 1.5 ) {
        float lap = inRope / 2.2, fl = max( fwidth( inRope ) / 2.2, 0.03 );
        float k = tfBox( lap, -9.0, 2.0, fl );
        lean = mix( lean, tangent * tfBand( lap, fl ), k );
        unit *= 1.0 - k;
      }
      layer -= 0.05 * unit;

      // --- wear -----------------------------------------------------------------------------------------------------
      float beyond = X - T_HALF;               // metres behind the stumps, either end
      // run-ups: worn tracks over and round the wicket, fading back to the start of the run
      float run = smoothstep( 1.4, 3.0, beyond ) * ( 1.0 - smoothstep( 7.0, 22.0, beyond + broad * 10.0 ) );
      float track = exp( - pow( ( Z - 0.95 + clump * 0.5 ) / 0.40, 2.0 ) ) + 0.30 * exp( - pow( Z / 1.7, 2.0 ) );
      wear += run * track * 0.62;
      // where the keeper stands: up for the spinners, well back for the quicks
      wear += 0.60 * exp( - pow( ( beyond - 1.75 ) / 0.8, 2.0 ) - pow( Z / 0.66, 2.0 ) );
      wear += 0.40 * exp( - pow( ( beyond - 12.5 ) / 1.6, 2.0 ) - pow( ( Z - 0.5 ) / 1.2, 2.0 ) );
      // boots land where they land: broken up into prints rather than a smear
      wear *= 0.25 + 1.5 * smoothstep( 0.30, 0.72, n3.a * 0.6 + n2.b * 0.4 );
      // batters running between the wickets keep just off the strip
      wear += 0.20 * exp( - pow( ( Z - 1.95 ) / 0.30, 2.0 ) ) * ( 1.0 - smoothstep( T_HALF - 1.0, T_HALF + 0.6, X ) ) * smoothstep( 0.35, 0.65, n3.a );
      // ground just inside the rope gets the boundary riders' boots
      wear += 0.14 * exp( - pow( ( inRope - 1.1 ) / 0.8, 2.0 ) ) * smoothstep( 0.42, 0.7, n1.b ) * smoothstep( 0.3, 0.6, n3.a );

      // --- the square ------------------------------------------------------------------------------------------------
      inSquare = tfBox( X, -1.0, T_SQL + clump * 0.05, fw.x + 0.05 ) * tfBox( Z, -1.0, T_SQ, fw.y + 0.05 );
      if ( inSquare > 0.0 ) {
        float sz = ( p.y + T_SQ ) / T_STRIP, k = clamp( floor( sz ), 0.0, ${f(FIELD.strips - 1)} ), fz = fract( sz );
        float side = mod( k, 2.0 ) * 2.0 - 1.0;
        // strips used earlier in the season are paler, their ends scarred and patched
        float used = k == 2.0 ? 0.72 : k == 4.0 ? 0.46 : k == 1.0 ? 0.30 : k == 5.0 ? 0.55 : k == 0.0 ? 0.08 : 0.16;
        lean = mix( lean, vec2( side * 0.62, 0.0 ), inSquare );
        cut = inSquare;
        float edge = tfBox( abs( fz - 0.5 ), 0.5 - 0.022, 0.6, fw.y / T_STRIP );
        layer = mix( layer, - 0.10 * edge, inSquare );
        float ends = exp( - pow( ( X - ( T_HALF - 1.6 ) ) / 2.1, 2.0 ) ) * smoothstep( 1.45, 0.7, abs( fz - 0.5 ) * T_STRIP );
        dry += inSquare * used * ( 0.34 + 0.30 * clump + 0.32 * fine + 0.35 * grain );
        // footholes from earlier matches, filled with loam and sown again
        wear += inSquare * used * ends * smoothstep( 0.42, 0.70, n2.b * 0.55 + n3.a * 0.45 ) * 0.86;
      }
      dry += 0.07 * smoothstep( 0.10, 0.34, clump + broad * 0.4 );
    } else {
      // --- bank: longer, hand mown along the slope, patchier, dry on the crest ----------------------------------------
      float fOut = vTA.y - ${f(FIELD.fence)};
      float lap = fOut / 1.55 + 0.04 * n1.b, fl = max( fwidth( fOut ) / 1.55, 0.05 );
      lean = tangent * tfBand( lap, fl ) * 0.55;
      dry = 0.10 + 0.30 * smoothstep( 0.0, 0.34, broad + clump * 0.6 ) + 0.16 * smoothstep( 5.5, 8.5, fOut );
      // the walk behind the fence and the top of the bank carry most of the feet
      wear = 0.42 * exp( - pow( ( fOut - 0.75 ) / 0.45, 2.0 ) ) * smoothstep( 0.30, 0.62, n2.b + broad * 0.6 );
      wear += 0.20 * exp( - pow( ( fOut - 8.3 ) / 0.6, 2.0 ) ) * smoothstep( 0.40, 0.68, n2.b );
    }
    // towards its outer edge the bank goes over into the meadow: same height, same colour, no line
    float wild = bank * ( 1.0 - smoothstep( 0.4, 5.0, vTA.w + ( n2.b - 0.5 ) * 2.6 ) );
    dry = clamp( dry * ( 1.0 - 0.9 * wild ), 0.0, 1.0 );
    wear = clamp( wear, 0.0, 1.0 );

    // what this match has left behind
    vec3 trace = vec3( 0.0 );
    #ifndef TURF_MAP
    if ( mpp < 0.6 ) {
      trace = texture2D( uLive, ( w - uPlan.xy ) * uPlan.zw ).rgb;
      wear = clamp( wear + trace.b * smoothstep( 0.22, 0.62, n3.b * 0.6 + n3.a * 0.4 ), 0.0, 1.0 );
    }
    #endif

    // --- the sward itself -----------------------------------------------------------------------------------------------
    float L = length( lean );
    vec2 axis = L > 0.02 ? lean / L : vec2( 1.0, 0.0 );
    // the tile is laid along the lean, in steps, so it never shears round a curve
    if ( bank > 0.5 || uMow.x > 0.5 ) { float an = floor( atan( axis.y, axis.x ) / 0.3926991 + 0.5 ) * 0.3926991; axis = vec2( cos( an ), sin( an ) ); }
    vec2 perp = vec2( - axis.y, axis.x );
    float size = uMow.y * mix( mix( 1.0, 0.72, cut ), 1.8, bank ), pick = n2.a * 9.0;
    vec4 leaf = vec4( 0.5, 0.2, 0.5, 0.5 );
    if ( mpp < 0.20 ) {
      mat2 R = mat2( axis.x, perp.x, axis.y, perp.y );
      // read a touch sharper than the footprint asks for: what little crawl that adds, the leaves above it hide
      leaf = tfLay( uSward, R * w / size, R * dx * 0.72 / size, R * dy * 0.72 / size, pick );
    }
    // averaging over a pixel takes the bite out of the tufts sooner than the eye would lose them
    float tone = ( leaf.r - 0.5 ) * ( 1.25 + 2.5 * smoothstep( 0.0010, 0.026, mpp ) );
    // from the air the tile itself would start to show
    tone *= 1.0 - smoothstep( 0.025, 0.070, min( length( dx ), length( dy ) ) );
    // a tended field varies little and finely; a bank grows as it likes
    float t = 0.5 + tone * mix( 1.0, 0.9, cut ) + ( broad * 0.10 + clump * 0.15 ) * ( 1.0 + bank * 0.9 ) + fine * 0.22 + grain * 0.13;
    t += cut * 0.09 - bank * 0.04;
    vec3 col = tfLeaf( clamp( t, 0.0, 1.0 ), clamp( dry * 0.62 + ( leaf.g - 0.2 ) * 0.62, 0.0, 1.0 ) );
    // ryegrass, a little meadow grass, drifts of clover away from the middle
    float hue = clump * 0.7 + broad * 0.6 + fine * 0.5;
    col *= mix( vec3( 1.0 ), mix( vec3( 0.93, 0.99, 1.12 ), vec3( 1.09, 1.02, 0.84 ), smoothstep( -0.32, 0.32, hue ) ), 0.65 + 0.35 * bank );
    float clover = smoothstep( 0.62, 0.74, n2.a + grain * 0.3 ) * smoothstep( 0.50, 0.62, n1.b + 0.05 * bank ) * ( 1.0 - cut ) * smoothstep( 6.0, 20.0, max( X - 14.0, Z - 6.0 ) );
    col = mix( col, col * vec3( 0.74, 0.92, 0.98 ), clover * 0.6 );
    col *= 1.0 + layer;
    // boots and spikes: thinned and yellowed first, then dusty earth between the leaves that are left. Wear has no edge: the
    // strongest plants hold on far into a bare patch, and the first thin places open well outside it.
    float hold = tone * 0.62 + grain * 0.34 + fine * 0.30 + clump * 0.16;
    float thin = smoothstep( 0.02, 0.80, wear - hold * 0.45 );
    float bare = smoothstep( 0.34, 1.02, wear - hold * 0.95 );
    col = mix( col, vec3( 0.168, 0.176, 0.070 ) * ( 0.62 + 0.86 * leaf.r ), thin * 0.62 );
    vec3 earth = vec3( 0.166, 0.156, 0.084 ) * ( 0.60 + 0.52 * n3.b + 0.40 * leaf.r );
    // roots, cut leaves and stubble litter the soil
    earth = mix( earth, vec3( 0.235, 0.205, 0.120 ), smoothstep( 0.54, 0.74, leaf.r ) * 0.55 );
    col = mix( col, earth, bare * 0.80 );
    // pressed flat, leaves turn their pale undersides up
    col *= 1.0 + trace.g * 0.20 * ( 1.0 - bare );
    col = mix( col, vec3( 0.080, 0.150, 0.031 ) * ( 0.55 + 0.9 * clamp( t, 0.0, 1.0 ) ), wild * 0.9 );
    gFibre = ( 1.0 - 0.55 * bare ) * ( 1.0 - 0.25 * cut ) * ( 1.0 - 0.6 * wild );
    lean *= 1.0 - wild;
    gThrough = ( 1.0 - 0.6 * dry ) * ( 1.0 - bare ) * ( 1.0 - 0.5 * cut ) * ( 1.0 - 0.6 * wild );
    gRough = 0.78;
    gSheen = 0.42;
    gStand = ( 1.0 - 0.92 * bare ) * ( 1.0 - 0.25 * thin );
    gTall = bank > 0.5 ? mix( mix( 0.030, 0.042, smoothstep( -0.2, 0.3, broad + clump ) ), 0.105, wild ) : mix( 0.0155, 0.0088, cut );
    gTall *= 1.0 - 0.35 * thin;
    gDry = dry;
    gGloss = mix( 1.0, 0.25 + 3.0 * leaf.r * leaf.r, clamp( 1.0 - mpp * 12.0, 0.0, 1.0 ) );
    #if defined( TURF_BLADES ) && ! defined( TURF_MAP )
    // where real leaves stand in front of it, what shows between them is the shaded bottom of the sward
    float under = uBlades.y * gStand * ( 1.0 - smoothstep( uBlades.x * 0.30, uBlades.x, dist / uBlades.z ) );
    col *= 1.0 - under * ( bank > 0.5 ? 0.34 : 0.22 );
    #endif

    // leaf surfaces close up; further off only the lay of the mown bands is left in the normal
    vec2 tilt = ( leaf.ba - 0.5 ) * 2.0 * mix( 1.0, 0.75, cut );
    vec2 nxz = axis * tilt.x + perp * tilt.y;
    nxz += ( n3.rg - 0.5 ) * 0.16 * clamp( 1.0 - mpp * 6.0, 0.0, 1.0 );
    gLean = lean;

    #if TURF_TIER > 0 && ! defined( TURF_MAP )
    // daisies on the bank and out by the fence
    if ( mpp < 0.03 && bank > 0.5 ) {
      vec2 g = w * 7.0, id = floor( g ), c = fract( g ) - 0.5 - ( vec2( acHash( id ), acHash( id + 9.1 ) ) - 0.5 ) * 0.7;
      float grow = step( 0.93, acHash( id + 3.7 ) + 0.35 * clump ), r = length( c ) / 7.0;
      float petal = ( 1.0 - smoothstep( 0.0085, 0.0085 + mpp, r ) ) * grow * smoothstep( 0.4, 0.6, n1.a );
      col = mix( col, mix( vec3( 0.72, 0.50, 0.06 ), vec3( 0.78, 0.78, 0.74 ), smoothstep( 0.0028, 0.0040, r ) ), petal );
    }
    #endif

    if ( bank < 0.5 ) {
      #ifndef TURF_MAP
      // --- the match strip -------------------------------------------------------------------------------------------
      // cut dead straight; only the leaves at its edge lean over the line
      float edgeZ = T_STRIP * 0.5 + ( leaf.r - 0.5 ) * 0.05 + grain * 0.03;
      float strip = tfBox( Z, -9.0, edgeZ, fw.y + 0.008 ) * tfBox( X, -9.0, T_HALF + 2.75 + ( leaf.r - 0.5 ) * 0.06, fw.x + 0.02 );
      // the taller grass beside it throws a hairline of shade
      col *= 1.0 - 0.30 * exp( - pow( max( Z - T_STRIP * 0.5, 0.0 ) / 0.018, 2.0 ) ) * step( X, T_HALF + 2.75 ) * clamp( 0.03 / mpp, 0.0, 1.0 );
      if ( strip > 0.0 ) {
        float gGrass = uPitchA.x, gDry = uPitchA.y, gCrack = uPitchA.z, gDamp = uPitchA.w, gWear = uPitchB.x;
        vec4 s = vec4( 0.5, 0.6, 0.5, 0.5 );
        if ( mpp < 0.12 ) s = tfLay( uStraw, w / uMow.z, dx / uMow.z, dy / uMow.z, pick + 3.0 );
        float fibre = ( s.r - 0.5 ) * ( 1.7 + 1.5 * smoothstep( 0.0015, 0.02, mpp ) );
        // the roller draws everything out along the pitch
        vec4 st1 = texture2D( uDetail, vec2( w.x * 0.062, w.y * 0.47 + 0.4 ) ), st2 = texture2D( uDetail, vec2( w.x * 0.29 + 0.2, w.y * 1.9 ) );
        float body = ( st1.a - 0.5 ) * 0.55 + ( n2.a - 0.5 ) * 0.30 + ( n1.b - 0.5 ) * 0.25;
        float streak = ( st2.a - 0.5 ) * 0.6 + ( st2.b - 0.5 ) * 0.5;
        float mottle = fine * 0.6 + grain * 0.5;

        // straw over clay: thin where it has dried and been played on
        float thick = 0.92 - 0.46 * gDry - 0.40 * gWear + body * 0.9 + mottle * 0.5;
        float cover = smoothstep( 0.0, 1.0, thick + ( s.g - 0.6 ) * 0.9 );
        // grass that has survived the last cut: a haze of green when fresh, then lonely tufts
        float tuft = 0.5 + ( n3.b - 0.5 ) * 0.9 + ( n3.a - 0.5 ) * 0.5 + ( n2.a - 0.5 ) * 0.8 + 0.16 * smoothstep( 0.8, 1.5, Z ) + fibre * 0.4;
        float alive = smoothstep( 1.02 - gGrass * 1.05, 1.24 - gGrass * 0.75, tuft );

        vec3 clay = mix( vec3( 0.226, 0.182, 0.124 ), vec3( 0.378, 0.324, 0.238 ), clamp( gDry * 0.8 + 0.15 + body * 0.5 + mottle * 0.4, 0.0, 1.0 ) );
        clay *= 0.93 + 0.30 * grain + 0.16 * streak;
        vec3 straw = mix( vec3( 0.222, 0.190, 0.114 ), vec3( 0.520, 0.462, 0.322 ), clamp( 0.47 + fibre * 1.1 + body * 0.35 + streak * 0.5 + mottle * 0.25 + 0.16 * gDry, 0.0, 1.0 ) );
        vec3 green = mix( vec3( 0.075, 0.100, 0.030 ), vec3( 0.235, 0.275, 0.105 ), clamp( 0.5 + fibre * 1.2 + mottle * 0.4, 0.0, 1.0 ) );
        vec3 st = mix( clay, mix( straw, green, alive * ( 0.42 + 0.50 * gGrass ) ), cover );
        float sr = mix( 0.70, 0.60, cover );

        // cracks open in the order they were grown; the plates curl at their lips and catch the light
        float open = 0.0;
        if ( gCrack > 0.01 ) {
          // mirrored on every other repeat, and never quite the same width twice
          float rep = floor( w.x / ${f(CRACKS.w)} ), m = mod( rep, 2.0 ) * 2.0 - 1.0;
          vec2 cs = vec2( 1.0 / ${f(CRACKS.w)}, m / ${f(CRACKS.h)} );
          float c = textureGrad( uCracks, ( w + ( n3.ba - 0.5 ) * 0.012 ) * cs + vec2( 0.0, 0.5 ), dx * cs, dy * cs ).r;
          float go = gCrack * ( 0.115 + 0.075 * gDry ) * ( 0.55 + 0.9 * smoothstep( 0.25, 0.75, n1.a * 0.45 + n2.a * 0.55 ) );
          // the lips crumble
          float th = 1.0 - go * ( 1.0 + 0.9 * grain + 0.7 * fibre );
          float aa = max( mpp / ${f(CRACKS.reach)}, 0.03 );
          open = smoothstep( th - aa * 0.5, th + aa * 0.5, c ) * clamp( go * ${f(CRACKS.reach * 2)} / max( mpp, 0.0015 ), 0.0, 1.0 );
          float lip = smoothstep( th - 0.26, th - 0.03, c ) * ( 1.0 - open );
          st *= 1.0 + lip * ( 0.10 * gCrack + 0.22 * grain );
          st *= mix( vec3( 1.0 ), mix( vec3( 0.44, 0.37, 0.31 ), vec3( 0.13, 0.10, 0.085 ), smoothstep( 0.0, 0.10, c - th ) ), open );
        }

        // boots tear the surface into loose crumbs, balls bruise it
        vec2 live = texture2D( uWearMap, ( w - vec2( ${f(WEAR_MAP.x0)}, ${f(WEAR_MAP.z0)} ) ) / vec2( ${f(WEAR_MAP.w)}, ${f(WEAR_MAP.h)} ) ).rg;
        float ragged = 0.5 + ( n3.b - 0.5 ) * 0.9 + ( n3.a - 0.5 ) * 0.5 + fibre * 0.5;
        float feet = smoothstep( 0.24, 0.80, live.g * ( 0.45 + 1.1 * ragged ) );
        float torn = smoothstep( 0.10, 0.30, live.g * ( 0.4 + 1.2 * ragged ) ) - feet;
        vec3 crumb = mix( vec3( 0.150, 0.106, 0.062 ), vec3( 0.360, 0.288, 0.192 ), clamp( 0.32 + 0.40 * gDry + ( n3.b - 0.5 ) * 1.7 + ( n3.r - 0.5 ) * 0.9, 0.0, 1.0 ) );
        st = mix( st, crumb, feet * 0.92 );
        st *= 1.0 - 0.22 * clamp( torn, 0.0, 1.0 );
        sr = mix( sr, 0.94, feet );
        float mark = smoothstep( 0.14, 0.60, live.r * ( 0.6 + 0.8 * ragged ) );
        st = mix( st, st * vec3( 0.58, 0.51, 0.44 ), mark * 0.75 );
        // damp clay is darker, cooler and shines
        float damp = clamp( gDamp * ( 0.85 + 0.9 * body ), 0.0, 1.0 );
        st *= mix( vec3( 1.0 ), vec3( 0.50, 0.50, 0.51 ), damp * 0.85 );
        sr -= 0.22 * damp;
        col = mix( col, st, strip );
        gRough = mix( gRough, sr, strip );
        gSheen = mix( gSheen, 0.60 - 0.40 * feet, strip );
        // rolled flat, the straw still stands up enough to be lit from the side
        gFibre = mix( gFibre, 0.34 * cover * ( 1.0 - feet ) + 0.22 * alive * gGrass, strip );
        gThrough *= 1.0 - strip;
        gLean = mix( gLean, vec2( 0.0 ), strip );
        nxz = mix( nxz, ( s.ba - 0.5 ) * 1.3 * cover + ( n3.rg - 0.5 ) * ( 0.10 + 0.75 * feet ) * clamp( 1.0 - mpp * 25.0, 0.0, 1.0 ), strip );
        cut = mix( cut, 1.0, strip );
        dry = mix( dry, 0.4, strip );
        wear = mix( wear, 0.0, strip );
      }

      // --- creases, exactly to Law 7: every measurement runs to the back or inside edge of the marking --------------------
      float paint = 0.0;
      const float LW = 0.045;
      if ( X > T_HALF - 1.7 && X < T_HALF + 1.7 && Z < 2.2 ) {
        float back = T_HALF - X;                               // towards the middle of the pitch from the stumps
        float bowling = tfBox( back, 0.0, LW, fw.x ) * tfBox( Z, -1.0, 1.32, fw.y );
        float popping = tfBox( back, 1.22, 1.22 + LW, fw.x ) * tfBox( Z, -1.0, 1.98, fw.y );
        float ret = tfBox( Z, 1.32, 1.32 + LW, fw.y ) * tfBox( back, 1.22 - 2.44, 1.22 + LW, fw.x );
        paint = max( max( bowling, popping ), ret );
        // whitewash is scraped away where the batter takes guard and the bowler's front foot lands
        float rub = exp( - pow( ( back - 1.22 ) / 0.3, 2.0 ) ) * ( exp( - pow( Z / 0.34, 2.0 ) ) * 0.75 + 0.55 * exp( - pow( ( Z - 0.72 ) / 0.26, 2.0 ) ) );
        paint *= 1.0 - clamp( rub * ( 0.10 + 1.1 * uPitchB.x ) * smoothstep( 0.38, 0.62, n3.b * 0.7 + n3.a * 0.3 + 0.25 * uPitchB.x ), 0.0, 0.94 );
        paint *= 0.86 + 0.14 * smoothstep( 0.30, 0.52, leaf.r + grain * 0.5 );
      }
      // --- the 30-yard ring: arcs round the middle stumps joined by straight lines, in dashes --------------------------------
      {
        float e = X - T_HALF, d = ( e > 0.0 ? length( vec2( e, Z ) ) : Z ) - T_RING;
        if ( abs( d ) < 1.0 ) {
          float s = e > 0.0 ? T_HALF + T_RING * atan( e, Z ) : X;
          float fd = max( e > 0.0 ? dot( fw, abs( vec2( e, Z ) ) / T_RING ) : fw.y, 0.004 ), fs = max( e > 0.0 ? dot( fw, vec2( Z, abs( e ) ) / T_RING ) : fw.x, 0.004 );
          paint = max( paint, tfBox( d, -0.04, 0.04, fd ) * tfDash( s / 2.5 + 0.18, 0.36, fs / 2.5 ) * ( 0.70 + 0.30 * smoothstep( 0.30, 0.55, leaf.r + grain * 0.4 ) ) );
        }
      }
      // --- the boundary line under the rope --------------------------------------------------------------------------------
      if ( abs( inRope ) < 1.0 ) {
        float fr = max( dot( fw, abs( radial ) ), 0.004 );
        paint = max( paint, tfBox( inRope, -0.05, 0.05, fr ) * ( 0.66 + 0.3 * smoothstep( 0.35, 0.6, leaf.r ) ) );
      }
      col = mix( col, vec3( 0.80, 0.80, 0.77 ), paint );
      gRough = mix( gRough, 0.92, paint );
      gFibre *= 1.0 - 0.8 * paint;
      gThrough *= 1.0 - paint;
      gSheen *= 1.0 - 0.7 * paint;
      gLean *= 1.0 - paint;
      gGloss = mix( gGloss, 0.4, max( paint, strip ) );
      #endif
    } else {
      // --- gravel ways through the bank ---------------------------------------------------------------------------------
      float s = abs( vTA.z ) + ( n3.b - 0.5 ) * 0.16 + clump * 0.18;
      float way = 1.0 - smoothstep( 1.22, 1.22 + max( fwidth( vTA.z ), 0.05 ), s );
      way *= 1.0 - 0.8 * smoothstep( 0.35, 0.75, wild ) * smoothstep( 0.3, 0.6, n2.b );
      if ( way > 0.0 ) {
        vec3 stone = vec3( 0.30, 0.275, 0.235 ) * ( 0.62 + 0.75 * n3.b ) * ( 0.88 + 0.35 * n2.b );
        #if TURF_TIER > 0
        if ( mpp < 0.02 ) { vec2 c = tfStone( w * 34.0 ); stone *= mix( 0.45, 1.12, smoothstep( 0.02, 0.24, c.x ) ) * ( 0.72 + 0.56 * c.y ); }
        #endif
        // two wheel tracks, a grassy crown
        stone = mix( stone, col * 0.9, 0.55 * exp( - pow( vTA.z / 0.22, 2.0 ) ) * smoothstep( 0.40, 0.62, n2.b ) );
        col = mix( col, stone, way );
        gRough = mix( gRough, 0.94, way ); gFibre *= 1.0 - way; gThrough *= 1.0 - way; gLean *= 1.0 - way; gSheen *= 1.0 - 0.5 * way; gStand *= 1.0 - way;
        nxz = mix( nxz, ( n3.rg - 0.5 ) * 0.7, way );
      }
    }

    // --- dew ----------------------------------------------------------------------------------------------------------------
    #ifdef TURF_MAP
    float wet = 1.0;
    #else
    float wet = acWet;
    #endif
    if ( wet > 0.01 ) {
      float dew = smoothstep( 0.25, 1.0, wet ) * gFibre;
      if ( bank < 0.5 && dew > 0.0 ) {
        // the covers kept the square dry overnight; feet and wheels since then have left dark green trails
        float covered = tfBox( X, -1.0, T_SQL + 1.6, 0.9 ) * tfBox( Z, -1.0, T_SQ + 1.2, 0.9 );
        vec2 j = w + ( n2.ab - 0.5 ) * 1.5;
        float tr = 9.0;
        tr = min( tr, tfSegment( j, vec2( 69.0, -25.0 ), vec2( 26.0, -4.0 ) ) - 0.25 );
        tr = min( tr, tfSegment( j, vec2( 66.0, -28.0 ), vec2( 14.0, -13.0 ) ) );
        tr = min( tr, tfSegment( j, vec2( 41.6, 45.2 ), vec2( 21.0, 11.0 ) ) );
        tr = min( tr, abs( tfSegment( j, vec2( -27.5, -42.5 ), vec2( -4.5, -11.5 ) ) - 0.55 ) );
        tr = min( tr, abs( length( j - vec2( 34.0, 24.0 ) ) - 7.5 ) + 0.1 );
        float wiped = 1.0 - smoothstep( 0.12, 0.40 + fw.x + fw.y, tr );
        dew *= ( 1.0 - 0.9 * covered ) * ( 1.0 - 0.85 * wiped ) * ( 0.72 + 0.5 * n2.b );
        dew *= 1.0 - 0.8 * smoothstep( 0.2, 0.7, wear );
      }
      gDewy = dew;
      #ifndef TURF_MAP
      dew *= 1.0 - 0.94 * trace.r;
      // beads on every tip: a silver bloom, strongest at a glancing view, over wet darkened leaves
      col *= 1.0 - 0.13 * wet;
      col = mix( col, vec3( 0.235, 0.300, 0.250 ) * ( 0.72 + 0.6 * leaf.r ), dew * ( 0.10 + 0.24 * graze * graze ) );
      gRough = mix( gRough, 0.56, dew * 0.7 );
      gRough -= 0.14 * wet * ( 1.0 - gFibre );
      gSheen += dew * 0.10;
      gGloss *= 1.0 - 0.6 * dew;
      #if TURF_TIER > 0
      // a bead now and then faces the sun
      if ( mpp < 0.03 ) {
        vec2 g = floor( w * 170.0 );
        float h = acHash( g ), a = acHash( g + 5.3 );
        vec3 bead = normalize( vec3( a - 0.5, 0.75, h - 0.5 ) * vec3( 1.7, 1.0, 1.7 ) );
        float spark = pow( max( dot( bead, normalize( acSunDir + gV ) ), 0.0 ), 420.0 );
        col += vec3( 1.0, 0.95, 0.85 ) * spark * dew * 6.0 * ( 1.0 - mpp / 0.03 );
      }
      #endif
      #endif
    }

    // --- the lay of the bands, as the eye sees it --------------------------------------------------------------------------
    #ifndef TURF_MAP
    float away = dot( gLean, Vh );
    col *= 1.0 + away * ( 0.12 + 0.16 * graze );
    col = mix( col, col * vec3( 1.05, 1.0, 1.06 ), max( away, 0.0 ) * graze );
    // under lights: each mast throws a broad soft pool
    if ( acFlood > 0.02 ) {
      vec2 a = w - uMasts[ 0 ].xy, b = w - uMasts[ 0 ].zw, c = w - uMasts[ 1 ].xy, d = w - uMasts[ 1 ].zw;
      const float K = 1.0 / ( 2.0 * 24.0 * 24.0 );
      float pool = exp( - dot( a, a ) * K ) + exp( - dot( b, b ) * K ) + exp( - dot( c, c ) * K ) + exp( - dot( d, d ) * K );
      gPool = mix( 1.0, 0.66 + 0.40 * min( pool, 1.5 ), acFlood );
    }
    #endif
    vec3 n = vec3( nxz.x, 1.0, nxz.y );
    n.xz -= gLean * 0.10;
    // the back of the bank rolls over into the lie of the meadow, so the light runs across the join
    gGround = normalize( mix( gGround, vec3( 0.0, 1.0, 0.0 ), wild * 0.65 ) );
    // bank: carry the leaf normals onto the slope
    gN = normalize( gGround * n.y + vec3( n.x, 0.0, n.z ) );
    gRough = clamp( gRough, 0.3, 1.0 );
    diffuseColor.rgb = col;
  }
`;

export const TURF_LIGHT = /* glsl */`
void RE_Direct_Turf( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  vec3 l = ( vec4( directLight.direction, 0.0 ) * viewMatrix ).xyz;
  float nl = max( dot( gN, l ), 0.0 ), low = sqrt( max( 1.0 - l.y * l.y, 0.0 ) );
  vec2 lh = l.xz / max( length( l.xz ), 1e-3 );
  float up = smoothstep( - 0.02, 0.12, dot( gGround, l ) + 0.04 * gFibre );
  // a flat surface takes the cosine; standing leaves also take light from the side
  float d = mix( nl, nl * 0.52 + ( 0.10 + 0.27 * low ) * up, gFibre );
  d *= 1.0 - 0.12 * gFibre * dot( gLean, lh ) * low;
  // part of a low sun's orange is balanced away, as an eye or a camera would: grass stays green at the end of the day
  vec3 light = mix( directLight.color, vec3( dot( directLight.color, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.58 ) * gPool;
  vec3 col = material.diffuseContribution * d;
  // light through the leaves, seen looking towards the source
  float ahead = 0.5 - 0.5 * dot( gV, l );
  ahead *= ahead;
  col += material.diffuseContribution * vec3( 1.25, 1.12, 0.35 ) * gThrough * gFibre * ahead * ahead * low * up * 0.62;
  reflectedLight.directDiffuse += light * RECIPROCAL_PI * col;
  // Leaves are waxed: a low sun ahead is mirrored by every one that has bent far enough to lie level, each a little
  // differently, so the whole field lights up towards it. Bands leaning away from the eye turn more of their faces up.
  vec3 h = normalize( l + gV );
  float hv = max( dot( h, gV ), 0.0 ), fres = 0.035 + 0.965 * pow( 1.0 - hv, 5.0 );
  float level = max( dot( h, normalize( gGround - vec3( gLean.x, 0.0, gLean.y ) * 0.16 ) ), 0.0 );
  float lobe = exp( - 9.0 * ( 1.0 - level * level ) / max( level * level, 0.05 ) );
  reflectedLight.directSpecular += mix( light, directLight.color * gPool, 0.6 ) * fres * lobe * up * ( 0.35 + 0.65 * low ) * gFibre * gGloss * 0.105;
  reflectedLight.directSpecular += light * nl * up * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material ) * gSheen;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Turf
`;

/** Turns the fragment shader of a standard material into one lit as grass: `main` sets the surface and `diffuseColor`. */
export function lightAsSward(fragment: string, pars: string, main: string): string {
  let f = inject(fragment, '#include <common>', pars);
  f = inject(f, '#include <lights_physical_pars_fragment>', TURF_LIGHT);
  f = inject(f, '#include <color_fragment>', main);
  f = inject(f, '#include <roughnessmap_fragment>', '  roughnessFactor = gRough;');
  f = inject(f, '#include <normal_fragment_maps>', '  normal = normalize( mat3( viewMatrix ) * gN );');
  // leaves shade one another: little of the sky's mirror image gets back out of a sward
  f = inject(f, '#include <lights_physical_fragment>', '  material.specularColor *= gSheen; material.specularColorBlended *= gSheen; material.specularF90 = gSheen * 0.6;');
  return inject(f, '#include <lights_fragment_maps>', '  iblIrradiance = mix( iblIrradiance, vec3( dot( iblIrradiance, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.35 );');
}
