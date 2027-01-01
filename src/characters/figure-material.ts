// The one shader every cricketer is drawn with: skin, eyes, hair, cloth, leather, helmet shell and titanium, chosen per
// vertex by the surface kind. Each figure has its own two material clones (body and alpha cards) that differ only in
// uniforms, so the whole field shares two programs.
//
// All surface detail is worked out in the rest pose, where cloth and skin do not swim, and the finished normal is carried
// to the view by the skinning rotation passed down from the vertex shader.
import * as THREE from 'three';
import { ATMO_GLSL, atmoUniform, inject, patchMaterial } from '../core/shading.ts';
import { DETAIL_GLSL, detailUniform } from '../world/detail.ts';
import type { FigureAssets } from './figure-assets.ts';
import { MOVES_WIDTH } from './figure-head.ts';
import { NO_FACE, PALETTE_SIZE } from './figure-mesh.ts';
import { MOODS } from './figure-people.ts';

export interface FigureUniforms {
  /** linear colours, see PAL */ uPal: { value: THREE.Vector4[] };
  /** grime 0..1, head hidden 0/1, seed 0..1, 1 for woven whites */ uFig: { value: THREE.Vector4 };
  /** eye tile, beard 0..1, stubble 0..1, moustache 0..1 */ uFace: { value: THREE.Vector4 };
  /** what is on the head (0 nothing, 1 cap, 2 helmet, 3 hat), printed pattern 0..3, scalp hair 0..1, 1 for a woman */ uWear: { value: THREE.Vector4 };
  /** clipper fade 0..1, sweat 0..1, sun cream 0..1, how tightly the hair curls 0..1 */ uLook: { value: THREE.Vector4 };
  /** from the skin in the picture to the skin that was asked for */ uTint: { value: THREE.Vector3 };
  /** centre and radius of each eyeball */ uEyeL: { value: THREE.Vector4 }; uEyeR: { value: THREE.Vector4 };
  /** strength of each mood, in the order of MOODS */ uMood: { value: Float32Array };
  /** how much stronger a face shows things on its left than on its right */ uSkew: { value: number };
  /** yaw and pitch of the eyes, breath -1..1, how deep it goes */ uGaze: { value: THREE.Vector4 };
  /** air moving past the body, in its own frame (m/s), and a clock for the ripples */ uAir: { value: THREE.Vector4 };
  /** the same for left arm, right arm, left leg, right leg: speed only */ uLimb: { value: THREE.Vector4 };
  /** how high each upper arm is held, 0 level or lower .. 1 straight up */ uRaise: { value: THREE.Vector2 };
  /** how far loose cloth is left behind when the body changes speed (m) */ uLag: { value: THREE.Vector3 };
  /** how deep the lines of the face are: always there, brow raised, smile, frown */ uLines: { value: THREE.Vector4 };
  /** vertices of the shared head */ uFaceSize: { value: number };
  uSkin: { value: THREE.Texture | null };
  uMoves: { value: THREE.Texture | null };
  uFine: { value: THREE.Texture | null }; uStrands: { value: THREE.Texture | null }; uIris: { value: THREE.Texture | null }; uFaceMask: { value: THREE.Texture | null }; uScalp: { value: THREE.Texture | null }; uRelief: { value: THREE.Texture | null };
  uFolds: { value: THREE.DataArrayTexture | null };
  uPrint: { value: THREE.Texture | null };
}

export function makeFigureUniforms(a: FigureAssets, skin: THREE.Texture, moves: THREE.Texture, print: THREE.Texture): FigureUniforms {
  const v4 = (): { value: THREE.Vector4 } => ({ value: new THREE.Vector4() }), m = a.maps;
  return {
    uPal: { value: Array.from({ length: PALETTE_SIZE }, () => new THREE.Vector4(0.5, 0.5, 0.5, 1)) }, uFig: v4(), uFace: v4(), uWear: { value: new THREE.Vector4(0, 0, 1, 0) }, uLook: v4(), uTint: { value: new THREE.Vector3(1, 1, 1) },
    uEyeL: v4(), uEyeR: v4(), uMood: { value: new Float32Array(MOODS.length) }, uSkew: { value: 0 }, uGaze: v4(), uLines: { value: new THREE.Vector4( 1, 0, 0, 0 ) }, uAir: v4(), uLimb: v4(), uRaise: { value: new THREE.Vector2() }, uLag: { value: new THREE.Vector3() }, uFaceSize: { value: a.cast.head.count },
    uSkin: { value: skin }, uMoves: { value: moves }, uFine: { value: m.fine }, uStrands: { value: m.strands }, uIris: { value: m.iris }, uFaceMask: { value: m.mask }, uScalp: { value: m.scalp }, uRelief: { value: m.relief }, uFolds: { value: a.folds }, uPrint: { value: print },
  };
}

/** Everything that lives between the rest pose and the skeleton: faces, eyes, breath and cloth in the wind. */
const LIFE = /* glsl */`
attribute vec2 aLife;
uniform highp sampler2D uMoves;
uniform float uMood[ ${MOODS.length} ];
uniform int uFaceSize;
uniform float uSkew;
uniform vec4 uEyeL, uEyeR, uGaze, uAir, uLimb;
uniform vec3 uLag;
uniform vec2 uRaise;
vec4 figMove( int i ) { return texelFetch( uMoves, ivec2( i % ${MOVES_WIDTH}, i / ${MOVES_WIDTH} ), 0 ); }
void figLive( inout vec3 p, inout vec3 n ) {
	if ( aLife.x < ${NO_FACE - 1}.0 ) {
		int id = int( aLife.x + 0.5 );
		// no face smiles quite evenly; only the blink is the same on both sides
		float side = 1.0 - uSkew * clamp( p.x * 40.0, - 1.0, 1.0 );
		for ( int m = 0; m < ${MOODS.length}; m ++ ) {
			float w = uMood[ m ] * ( m == 0 ? 1.0 : side );
			if ( w > 0.004 ) { p += w * figMove( m * 2 * uFaceSize + id ).xyz; n += w * figMove( ( m * 2 + 1 ) * uFaceSize + id ).xyz; }
		}
	} else if ( aSurf.x == 1.0 ) {
		vec3 c = p.x < 0.0 ? uEyeL.xyz : uEyeR.xyz, q = p - c;
		float a = cos( uGaze.x ), b = sin( uGaze.x ), d = cos( uGaze.y ), e = sin( uGaze.y );
		mat3 r = mat3( a, 0.0, - b, 0.0, 1.0, 0.0, b, 0.0, a ) * mat3( 1.0, 0.0, 0.0, 0.0, d, e, 0.0, - e, d );
		p = c + r * q; n = r * n;
	} else {
		float chest = exp( - ( p.y - 1.30 ) * ( p.y - 1.30 ) * 60.0 ) * step( abs( p.x ), 0.19 );
		p += n * vec3( 0.7, 0.5, 1.0 ) * chest * uGaze.z * uGaze.w;
		float loose = aLife.y / 65535.0;
		if ( loose > 0.002 ) {
			// each limb makes its own wind as it swings
			bool leg = p.y < 0.93, arm = ! leg && uv.y < 0.435;
			float limb = leg ? ( p.x < 0.0 ? uLimb.z : uLimb.w ) : arm ? ( p.x < 0.0 ? uLimb.x : uLimb.y ) : 0.0;
			if ( arm && p.y > 1.19 ) {
				// a sleeve slides down a raised arm and closes round it
				float up = loose * ( p.x < 0.0 ? uRaise.x : uRaise.y );
				vec2 axis = vec2( sign( p.x ) * 0.2067, - 0.028 );
				p.xz = axis + ( p.xz - axis ) * ( 1.0 - 0.04 * up );
				p.y += 0.024 * up;
			}
			float speed = length( uAir.xyz ), k = clamp( max( speed, limb * 0.8 ) / 7.0, 0.0, 1.3 );
			vec3 w = uAir.xyz / max( speed, 0.3 );
			float t = uAir.w, s = p.y * 23.0 + p.x * 9.0, ripple = 0.55 * sin( s + p.z * 17.0 - t * 1.0 ) + 0.30 * sin( s * 1.9 - p.x * 21.0 - t * 1.73 + 1.3 ) + 0.15 * sin( s * 3.7 + p.z * 31.0 - t * 2.9 );
			// pressed on where the wind meets the body, filled and rippling behind it
			float lee = dot( n, w );
			p += n * loose * k * ( 0.010 * max( lee, 0.0 ) - 0.0025 * max( - lee, 0.0 ) + 0.0065 * ( 0.35 + ripple ) * ( 0.55 + 0.45 * lee ) );
			p += ( w * 0.016 * k * min( speed, 8.0 ) / 8.0 + uLag ) * loose * loose;
		}
	}
}
`;

const VERT_PARS = /* glsl */`
attribute vec4 aSurf;
${LIFE}
flat varying vec2 vKind;
varying vec3 vRest, vRestN;
varying vec2 vCloth;
varying vec2 vShade;
varying mat3 vToView;
flat varying float vMask;
uniform vec4 uFig;
`;

const FRAG_PARS = /* glsl */`
${DETAIL_GLSL}
flat varying vec2 vKind;
flat varying float vMask;
varying vec3 vRest, vRestN;
varying vec2 vCloth;
varying vec2 vShade;
varying mat3 vToView;
uniform vec4 uPal[ ${PALETTE_SIZE} ];
uniform vec4 uFig, uFace, uWear, uLook, uEyeL, uEyeR, uLines;
uniform vec3 uTint;
uniform sampler2D uSkin, uFine, uStrands, uIris, uFaceMask, uScalp, uPrint, uRelief;
uniform highp sampler2DArray uFolds;
int figKind;
vec3 figN, figT;
float figRough, figMetal, figAo, figF0, figSoft, figSheen, figThin;
vec3 figFlat;
// the way the flesh under the skin faces, without its pores and lines: what light that has been inside comes out of
vec3 figFlesh;
float figBent = 0.0;
// how far a place is within the soft cloth round a shoulder
float figPit = 0.0;

// pow() of a negative number is undefined, so squares are written out
float figSq( float x ) { return x * x; }
float figLuma( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
// interleaved gradient noise: an even dither, for hair coverage where there is no multisampling
float figDither( vec2 p ) { return fract( 52.9829189 * fract( dot( floor( p ), vec2( 0.06711056, 0.00583715 ) ) ) ); }
float figStep( float a, float b, float v ) { float t = clamp( ( v - a ) / ( b - a ), 0.0, 1.0 ); return t * t * ( 3.0 - 2.0 * t ); }
// surface directions along texture u and v, in the rest pose
mat3 figFrame( vec3 n, vec2 uv ) {
	vec3 q0 = dFdx( vRest ), q1 = dFdy( vRest );
	vec2 s0 = dFdx( uv ), s1 = dFdy( uv );
	vec3 p1 = cross( q1, n ), p0 = cross( n, q0 );
	vec3 t = p1 * s0.x + p0 * s1.x, b = p1 * s0.y + p0 * s1.y;
	float d = max( dot( t, t ), dot( b, b ) ), k = d > 0.0 ? inversesqrt( d ) : 0.0;
	if ( ! gl_FrontFacing ) k = - k;
	return mat3( t * k, b * k, n );
}
// a surface raised by a height field: h here, hx and hy one pixel to the right and up, all in metres
vec3 figBump( vec3 n, float h, float hx, float hy ) {
	vec3 q0 = dFdx( vRest ), q1 = dFdy( vRest ), r0 = cross( q1, n ), r1 = cross( n, q0 );
	float d = dot( q0, r0 );
	return normalize( abs( d ) * n - sign( d ) * ( ( hx - h ) * r0 + ( hy - h ) * r1 ) );
}
// noise stretched into strands, spread evenly over 0..1
float figStrand( float across, float along ) { return clamp( ( texture2D( uDetail, vec2( across, along ) ).b - 0.5 ) * 2.3 + 0.5, 0.0, 1.0 ); }
// hair where the density says so: single strands close to, an even shade far off
float figHair( float density, float strand ) { return density <= 0.004 ? 0.0 : figStep( 0.98 - density * 1.16, 1.34 - density * 1.16, strand ) * figStep( 0.0, 0.12, density ); }
// two inks of the player's print, at a place given in metres from the corner of one piece of it
vec2 figInk( vec2 p, vec2 size, vec4 cell ) {
	vec2 q = p / size + 0.5;
	if ( q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0 ) return vec2( 0.0 );
	return texture2D( uPrint, cell.xy + q * cell.zw ).rg;
}
const vec4 PRINT_BACK = vec4( 0.0, 0.336, 0.664, 0.664 );
const vec4 PRINT_CHEST = vec4( 0.0, 0.14, 0.508, 0.16 );
const vec4 PRINT_CREST = vec4( 0.717, 0.725, 0.23, 0.25 );
const vec4 PRINT_MARK = vec4( 0.745, 0.55, 0.20, 0.15 );
const vec4 PRINT_SLEEVE = vec4( 0.717, 0.26, 0.23, 0.23 );
const vec4 PRINT_THIGH = vec4( 0.75, 0.07, 0.22, 0.19 );

// sky hidden by a peak, a brim or a helmet
float figShade( vec3 p ) {
	if ( uWear.x < 0.5 ) return 1.0;
	float front = figStep( - 0.06, - 0.12, p.z ), y = p.y;
	if ( uWear.x < 1.5 ) return mix( 1.0, mix( 0.42, 1.0, figStep( 1.70, 1.60, y ) ), front );
	if ( uWear.x < 2.5 ) return mix( 0.85, mix( 0.34, 0.88, figStep( 1.70, 1.575, y ) ), front ) * mix( 0.7, 1.0, figStep( 1.66, 1.60, y ) );
	return mix( 0.40, 1.0, figStep( 1.70, 1.565, y ) );
}

// light still comes up from the ground onto whatever faces down
float figShelter( vec3 p ) { return mix( figShade( p ), 1.0, 0.62 * ( 0.5 - 0.5 * normalize( vRestN ).y ) ); }

// hairs of a given density: a strand shows if its rank is above the threshold; from afar they melt into their average
float figGrow( float density, float rank, float blur ) { float t = 1.0 - density; return mix( figStep( t - 0.10, t + 0.10, rank ), density * 0.80, blur ) * figStep( 0.0, 0.08, density ); }
// from further off, hairs are drawn in thicker locks so that they stay about a pixel wide: how many times thicker
float figPixel() { return length( vec2( dFdx( vViewPosition.x / vViewPosition.z ), dFdy( vViewPosition.x / vViewPosition.z ) ) ); }
float figLock() { return exp2( clamp( floor( log2( abs( vViewPosition.z ) * figPixel() / 0.00011 ) + 0.5 ), 0.0, 3.0 ) ); }
// how much hair the scalp has here: the chart's own density, thinned towards the clipped edge
vec2 figScalp( vec2 uv ) {
	vec2 q = ( uv - vec2( 0.63, 0.17 ) ) / vec2( 0.38, 0.69 );
	if ( q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0 ) return vec2( 0.0 );
	vec2 s = texture2D( uScalp, q ).rg;
	return vec2( s.r * mix( 1.0, figStep( - 0.02, 0.95, s.g ) * 0.95 + 0.05, uLook.x ), s.g );
}
const float FINE = 46.9;                                                               // tiles of 24 mm across the head's chart

// the lowest and highest millimetre of each plane of the relief
const vec4 RELIEF_LOW = vec4( - 1.2, - 1.3, - 1.9, - 1.7 ), RELIEF_SPAN = vec4( 2.2, 2.0, 3.4, 2.8 );
float figRelief( vec2 f ) { return dot( RELIEF_LOW + RELIEF_SPAN * texture2D( uRelief, f ), uLines ); }
// degrees from one direction to another, the short way round
float figTurn( float a, float b ) { return mod( a - b + 180.0, 360.0 ) - 180.0; }
// something round under the skin: 1 along its middle, w metres to either side
float figCord( float d, float w ) { return exp( - figSq( d / w ) ); }
void figSkin( inout vec3 col ) {
	vec3 n = figN;
	bool head = vRest.y > 1.4;
	float foot = length( fwidth( vRest ) ), close = 1.0 - figStep( 0.00022, 0.0010, foot );
	vec4 fine = dtTri( vRest, n, 34.0 );
	float mottle = dtTri( vRest, n, 7.0 ).a;
	figF0 = 0.028;
	figSoft = 1.0;
	if ( ! head ) {
		// arms and hands. Angles round the arm: 0 in front, on the thumb's side, 90 outside, 180 behind, as in figure-anatomy.ts
		float sd = vRest.x < 0.0 ? - 1.0 : 1.0, ax = sd * vRest.x - 0.2067, az = vRest.z + 0.030, y = vRest.y, r = max( 0.016, length( vec2( ax, az ) ) ), a = degrees( atan( ax, - az ) ), arc = 0.0174533 * r;
		float hand = figStep( 0.930, 0.905, y ), inner = mix( figStep( 40.0, 110.0, abs( figTurn( a, 90.0 ) ) ), figStep( 0.25, - 0.25, vRestN.x * sd ), hand ), back = 1.0 - figStep( 24.0, 62.0, abs( figTurn( a, 180.0 ) ) );
		vec4 slow = dtTri( vRest, n, 3.2 );
		float who = uFig.z * 6.2832, lean = mix( 0.45, 1.0, fract( uFig.z * 7.13 ) ) * ( 1.0 - 0.75 * uWear.w ), far = 1.0 - figStep( 0.0012, 0.0036, foot );
		float cord = 0.0, wrinkle = 0.0, relief = 0.0, nail = 0.0;
		if ( hand < 1.0 ) {
			// the long veins run up the arm side by side and meet across the crook of the elbow
			float up = figStep( 0.94, 1.17, y ), sway = 5.0 * sin( y * 52.0 + who ) + 2.4 * sin( y * 127.0 + who * 2.0 ), h1 = 0.0;
			float c1 = figCord( figTurn( a, mix( 50.0, 6.0, up ) + 26.0 * figStep( 1.17, 1.25, y ) + sway ) * arc, 0.0027 );
			float c2 = figCord( figTurn( a, mix( - 72.0, - 52.0, up ) - 1.3 * sway ) * arc, 0.0019 ) * figStep( 0.935, 0.97, y ) * figStep( 1.165, 1.135, y );
			float c3 = figCord( figTurn( a, mix( - 158.0, - 92.0, up ) + 1.2 * sway ) * arc, 0.0025 ) * figStep( 0.955, 1.0, y );
			float c4 = figCord( figTurn( a, mix( 104.0, 34.0, figStep( 0.93, 1.10, y ) ) - sway ) * arc, 0.0023 ) * figStep( 1.110, 1.080, y );
			float c5 = figCord( y - 1.166 + 0.00030 * figTurn( a, 6.0 ) - 0.0016 * sin( a * 0.09 + who ), 0.0025 ) * figStep( - 100.0, - 88.0, figTurn( a, 0.0 ) ) * figStep( 12.0, 2.0, figTurn( a, 0.0 ) );
			cord = max( max( max( c1, c5 ), max( c2 * 0.7, c3 * 0.8 ) ), c4 * 0.8 ) * ( 0.55 + 0.75 * slow.a );
			// two tendons stand up at the inside of the wrist, and the skin folds across it
			relief += 0.0008 * ( figCord( figTurn( a, - 84.0 ) * arc, 0.0019 ) + 0.8 * figCord( figTurn( a, - 62.0 ) * arc, 0.0018 ) ) * figStep( 0.925, 0.945, y ) * figStep( 1.03, 0.97, y );
			wrinkle = 0.55 * inner * ( figCord( y - 0.932 - 0.0012 * sin( a * 0.07 ), 0.0006 ) + 0.7 * figCord( y - 0.9375 - 0.0010 * sin( a * 0.09 + 1.0 ), 0.0005 ) );
			// loose skin over the point of the elbow, and one crease in the crook of it
			float e = y - 1.175 - 0.004 * slow.a;
			wrinkle += back * figStep( 0.022, 0.008, abs( e ) ) * ( 0.5 + 0.5 * sin( e * 1500.0 + 1.6 * sin( a * 0.10 + who ) ) ) * 0.35;
			wrinkle += 0.6 * figCord( y - 1.183 - 0.0016 * sin( a * 0.06 ), 0.0008 ) * figStep( 70.0, 30.0, abs( figTurn( a, - 12.0 ) ) );
			cord *= 1.0 - hand;
		}
		if ( hand > 0.0 ) {
			// the back of the hand: four cords fan out from the wrist to the knuckles, with veins wandering between them
			float top = hand * figStep( 0.10, 0.55, vRestN.x * sd ), z = vRest.z, k = clamp( ( 0.920 - y ) / 0.090, 0.0, 1.0 ), fan = 0.40 + 0.60 * k, w = 0.0;
			float zs[ 4 ] = float[ 4 ]( - 0.0665, - 0.0425, - 0.0185, 0.0030 );
			float knuckles = 0.0, tendon = 0.0, folds = 0.0;
			for ( int i = 0; i < 4; i ++ ) {
				float d = z + 0.032 - ( zs[ i ] + 0.032 ) * fan, kz = z - zs[ i ];
				tendon = max( tendon, figCord( d, 0.0027 ) );
				knuckles += exp( - ( kz * kz ) / 0.000050 - figSq( ( y - 0.829 ) / 0.0085 ) );
				folds = max( folds, exp( - ( kz * kz ) / 0.000055 ) );
				// nails, on the far side of the last joint
				nail = max( nail, ( 1.0 - figStep( 0.86, 1.0, length( vec2( kz / 0.0058, ( sd * vRest.x - 0.1395 ) / 0.0068 ) ) ) ) * figStep( - 0.35, - 0.6, vRestN.y ) );
			}
			relief += top * ( 0.00095 * tendon * figStep( 0.836, 0.852, y ) * figStep( 0.925, 0.895, y ) + 0.0017 * knuckles - 0.0009 * figStep( 0.015, 0.0, abs( y - 0.829 ) ) * ( 1.0 - folds ) );
			float s2 = 0.0022 * sin( y * 95.0 + who ) + 0.0011 * sin( y * 230.0 + who * 3.0 );
			float v = max( figCord( z + mix( 0.040, 0.055, k ) + s2, 0.0022 ), max( figCord( z + mix( 0.026, 0.031, k ) - s2, 0.0020 ), figCord( z + mix( 0.018, 0.008, k ) + 1.3 * s2, 0.0023 ) ) );
			v = max( v, 0.8 * figCord( ( y - 0.874 - 1.5 * ( z + 0.040 ) ) * 0.55 - s2, 0.0021 ) * figStep( - 0.056, - 0.050, z ) * figStep( - 0.026, - 0.032, z ) );
			cord = max( cord, v * top * figStep( 0.838, 0.850, y ) * ( 0.5 + 0.7 * slow.a ) );
			// skin bunched over the joints of the fingers
			float j1 = y - 0.829, j2 = y - 0.7905;
			w = figStep( 0.007, 0.003, abs( j1 ) ) * ( 0.5 + 0.5 * sin( j1 * 2300.0 + z * 260.0 ) ) * 0.45 + figStep( 0.0065, 0.003, abs( j2 ) ) * ( 0.5 + 0.5 * sin( j2 * 2700.0 + z * 200.0 ) );
			wrinkle = max( wrinkle, w * folds * hand * figStep( 0.0, 0.4, vRestN.x * sd ) );
			col *= mix( vec3( 1.0 ), vec3( 0.90, 0.80, 0.76 ), hand * folds * figStep( 0.0, 0.5, vRestN.x * sd ) * ( exp( - figSq( j1 / 0.010 ) ) * 0.7 + exp( - figSq( j2 / 0.0075 ) ) ) );
			// palms and the pads of the fingers are paler and pinker
			col = mix( col, col * vec3( 1.10, 0.98, 0.95 ) + vec3( 0.030, 0.012, 0.008 ), hand * inner * 0.8 );
		}
		// the sun has been on the outside of the arm all summer, less on the inside; the elbow is darker again
		col *= mix( vec3( 0.955, 0.93, 0.915 ), vec3( 1.055, 1.06, 1.06 ), inner * ( 1.0 - hand ) );
		col *= mix( vec3( 1.0 ), vec3( 0.86, 0.79, 0.76 ), back * exp( - figSq( ( y - 1.172 ) / 0.019 ) ) * ( 1.0 - hand ) );
		col *= mix( vec3( 1.0 ), vec3( 1.03, 0.955, 0.94 ), figStep( 0.35, 0.65, slow.a ) * 0.8 );
		col *= mix( vec3( 1.0 ), vec3( 0.885, 0.945, 0.955 ), cord * lean * 0.55 );
		col *= 1.0 - 0.22 * wrinkle * far;
		col *= 0.915 + 0.12 * mottle + 0.07 * fine.b;
		// freckles and small marks, more on pale skin
		float speck = figStep( 0.74, 0.86, dtTri( vRest, n, 19.0 ).a ) * figStep( 0.10, 0.42, figLuma( col ) );
		col *= mix( vec3( 1.0 ), vec3( 0.80, 0.70, 0.62 ), speck * 0.55 * ( 1.0 - inner ) * close );
		float hv = ( cord * 0.00105 * lean + relief * ( 1.0 - 0.4 * uWear.w ) - 0.00022 * wrinkle ) * far;
		n = figBump( n, hv, hv + dFdx( hv ), hv + dFdy( hv ) );
		figN = dtNormal( vRest, n, 26.0, 0.045 );
		figN = dtNormal( vRest, figN, 110.0, 0.12 + 0.20 * close );
		// hair on the forearms and, thinner, on the backs of the hands
		float hs = figStrand( ( vRest.x - vRest.z ) * 150.0 + y * 24.0, y * 13.0 ), hs2 = figStrand( ( vRest.x + vRest.z ) * 118.0 - y * 31.0, y * 11.0 + 0.4 );
		float arm = figStep( 0.90, 0.985, y ) * figStep( 1.20, 1.10, y ) * ( 1.0 - uWear.w * 0.85 ) * ( 0.75 + 0.5 * lean ) * ( 1.0 - 0.85 * inner );
		col = mix( col, uPal[ 8 ].rgb * 0.8 + col * 0.2, max( figHair( 0.62 * arm, hs ), figHair( 0.52 * arm, hs2 ) ) * 0.66 * close );
		// from further off the same hair is only a shade
		col *= 1.0 - 0.10 * arm * ( 1.0 - close );
		figRough = 0.60 + 0.13 * ( fine.b - 0.4 ) + 0.08 * wrinkle - 0.16 * uLook.y * ( 0.6 + 0.8 * slow.a );
		col = mix( col, vec3( figLuma( col ) ) * vec3( 1.32, 1.06, 1.0 ) + 0.035, nail * 0.75 );
		figRough = mix( figRough, 0.34, nail );
		figAo *= 1.0 - 0.18 * wrinkle * far;
		return;
	}
	vec2 f = ( vCloth - vec2( 0.74, 0.28 ) ) / vec2( 0.26, 0.44 ), g = clamp( f, vec2( 0.002 ), vec2( 0.998 ) ), q = vCloth * FINE;
	bool inBox = f.x > 0.0 && f.y > 0.0 && f.x < 1.0 && f.y < 1.0;
	vec4 pic = texture2D( uSkin, g ), mask = inBox ? texture2D( uFaceMask, f ) : vec4( 0.0 );
	float brow = inBox ? 1.0 - pic.a : 0.0;
	col = pic.rgb * uTint;
	// creases stand out from the light and shade of the picture; pores come from the fine tile
	float l0 = sqrt( figLuma( pic.rgb ) ), lx = sqrt( figLuma( texture2D( uSkin, g + dFdx( f ) ).rgb ) ), ly = sqrt( figLuma( texture2D( uSkin, g + dFdy( f ) ).rgb ) ), deep = 0.0017 / max( 0.52, l0 );
	n = figBump( n, l0 * deep, lx * deep, ly * deep );
	float pore = texture2D( uFine, q ).b, px = texture2D( uFine, q + dFdx( q ) ).b, py = texture2D( uFine, q + dFdy( q ) ).b;
	float ax = abs( vRest.x ), mid = figStep( 0.052, 0.018, ax ) * figStep( - 0.105, - 0.140, vRest.z ), coarse = ( 0.00015 + 0.00006 * mid ) * close * ( 1.0 - 0.8 * mask.b );
	n = figBump( n, pore * coarse, px * coarse, py * coarse );
	// the folds and lines of this face, as deep as its mood makes them
	float crease = 0.0;
	if ( inBox ) { float h0 = figRelief( f ); n = figBump( n, h0 * 0.001, figRelief( f + dFdx( f ) ) * 0.001, figRelief( f + dFdy( f ) ) * 0.001 ); crease = figStep( 0.06, 1.15, - h0 ); }
	figN = dtNormal( vRest, n, 26.0, 0.018 );
	col *= ( 0.965 + 0.06 * mottle ) * mix( 1.0, 0.90 + 0.13 * pore, close );
	// skin is never one colour: warmer and paler patches the size of a thumb
	col *= mix( vec3( 0.975, 1.012, 1.03 ), vec3( 1.03, 0.985, 0.962 ), figStep( 0.30, 0.70, dtTri( vRest, n, 2.6 ).a ) );
	// little light finds its way out of a crease, and what does is red
	col *= mix( vec3( 1.0 ), vec3( 0.70, 0.54, 0.49 ), crease * 0.62 );
	// blood near the surface: cheeks, nose and ears of someone who spends the summer outdoors, and the lips
	float flush = 0.85 * exp( - figSq( ( ax - 0.044 ) / 0.021 ) - figSq( ( vRest.y - 1.630 ) / 0.018 ) ) * step( vRest.z, - 0.06 ) + exp( - figSq( vRest.x / 0.015 ) - figSq( ( vRest.y - 1.632 ) / 0.013 ) ) * step( vRest.z, - 0.15 ) + 0.9 * figStep( 0.0755, 0.081, ax ) * figStep( 1.60, 1.61, vRest.y ) * figStep( 1.715, 1.70, vRest.y );
	col *= mix( vec3( 1.0 ), vec3( 1.09, 0.90, 0.86 ), clamp( flush, 0.0, 1.0 ) * ( 0.75 + 0.5 * mottle ) * 0.55 );
	
	// thin places glow when the light is behind them
	figThin = figStep( 0.0765, 0.083, ax ) * figStep( 1.715, 1.70, vRest.y ) * figStep( 1.60, 1.612, vRest.y ) + 0.35 * figStep( - 0.160, - 0.172, vRest.z ) * figStep( 1.645, 1.632, vRest.y );
	figRough = 0.585 + 0.16 * ( pore - 0.6 ) - 0.10 * mid + 0.10 * crease;
	// sweat gathers on the forehead, the nose, the upper lip and the temples
	float wet = uLook.y * figStep( 0.30, 0.75, 0.55 * mid + 0.55 * figStep( 1.685, 1.715, vRest.y ) * figStep( - 0.06, - 0.10, vRest.z ) + 0.25 * mottle );
	// drier where the hair begins, in its shade
	float under = figStep( 0.02, 0.30, figScalp( vCloth ).x * uWear.z );
	wet *= 0.8 * ( 1.0 - under );
	figRough = mix( mix( figRough, 0.33, wet ), 0.75, under );
	figF0 += 0.006 * wet;
	figRough = mix( figRough, 0.50, mask.b );
	figF0 += 0.008 * mask.b;
	{
		// sun cream, wiped on with two fingers
		float cream = mask.a * uLook.z, streak = figStrand( vRest.y * 70.0, vRest.x * 9.0 );
		cream = figStep( 0.42, 0.72, cream * ( 0.72 + 0.5 * streak ) );
		col = mix( col, vec3( 0.78, 0.76, 0.72 ), cream * 0.72 );
		figRough = mix( figRough, 0.60, cream );
	}
	vec3 hair = max( uPal[ 8 ].rgb, vec3( 0.0125, 0.0098, 0.0082 ) );
	float lock = figLock();
	vec2 ql = q / lock;
	vec4 hs = texture2D( uFine, ql ), h2 = texture2D( uFine, mat2( 0.78, 0.36, - 0.36, 0.78 ) * ql + 0.37 );
	float blur = figStep( 0.0013, 0.0032, foot );
	// what is left after shaving: a blue shadow under the skin and the first dots of new hair
	// a beard runs up in front of the ear to meet the hair
	float burn = figStep( - 0.0655, - 0.0715, vRest.z ) * figStep( - 0.103, - 0.086, vRest.z ) * figStep( 0.050, 0.058, ax ) * figStep( 1.606, 1.618, vRest.y ) * figStep( 1.690, 1.668, vRest.y );
	mask.r = max( mask.r, burn );
	float grow = max( mask.r, mask.g * 0.9 ), stub = uFace.z * grow;
	col *= mix( vec3( 1.0 ), vec3( 0.83, 0.86, 0.885 ), clamp( stub * 1.1, 0.0, 1.0 ) * mix( 1.15, 0.62, figStep( 0.02, 0.10, figLuma( hair ) ) ) );
	float dots = figGrow( stub * 0.70, max( texture2D( uFine, q ).r, h2.r * 0.9 ), figStep( 0.00020, 0.0008, foot ) ) * 0.80;
	// a few days on, the dots close up into a short, even shade of beard
	col = mix( col, col * 0.34 + hair * 0.5, figStep( 0.42, 0.92, stub ) * ( 0.40 + 0.45 * max( hs.r, h2.g ) ) );
	// a grown beard: dense along the jaw, thinning up the cheek
	// how long it is shows in how dark it gets, not in gaps
	float jawful = mask.r * sqrt( mask.r ), rank = max( hs.g, h2.g * 0.96 ), grown = max( uFace.y, figStep( 0.44, 0.66, uFace.y ) );
	// (and no skin shows on the chin of a man who has let it grow)
	float full = figStep( 0.62, 0.78, uFace.y );
	float bristle = max( figGrow( figStep( 0.04, 0.95, jawful ) * 0.84, rank, blur ), mix( figSq( figStep( 0.10, 0.80, jawful ) ) * 0.80, figStep( 0.10, 0.52, jawful + 0.20 * ( rank - 0.50 ) ) * 0.96, full ) ) * grown;
	bristle = max( bristle, max( figGrow( figStep( 0.04, 0.95, mask.g ) * 0.84, rank, blur ), figSq( figStep( 0.10, 0.80, mask.g ) ) * 0.80 ) * max( grown, uFace.w ) );
	// scalp: roots of the hair, and the dark they stand in
	vec2 sc = figScalp( vCloth );
	float dens = sc.x * uWear.z, root = figGrow( figStep( 0.05, 0.92, dens ) * 0.92, max( max( hs.r, h2.r ), max( hs.g, h2.g ) * 0.80 ), blur );
	root = max( root * 0.92, max( figSq( figStep( 0.22, 0.95, dens ) ) * 0.90, figStep( 0.02, 0.50, dens ) * 0.84 ) );
	// in a low sun the gaps between the locks would light up: under real hair it is dark
	// the strokes of single hairs: up the forehead, back along the temples
	float temple = figStep( 0.046, 0.062, ax ), comb = mix( figStrand( vRest.x / ( 0.00085 * lock ), vRest.y * 42.0 ), figStrand( vRest.y / ( 0.00085 * lock ), vRest.z * 42.0 ), temple );
	root = max( root, mix( figStep( 0.12, 0.44, dens + 0.24 * ( comb - 0.5 ) ), figStep( 0.10, 0.85, dens ), blur ) * 0.985 );
	// short fine hairs stand in front of the hairline, thinner and thinner: it has no edge
	{
		vec2 sq = ( vCloth - vec2( 0.63, 0.17 ) ) / vec2( 0.38, 0.69 );
		float halo = sq.x > 0.0 && sq.y > 0.0 && sq.x < 1.0 && sq.y < 1.0 ? texture2D( uScalp, sq, 3.2 ).r * uWear.z * ( 1.0 - 0.7 * uLook.x ) : 0.0;
		float reach = figStep( 0.015, 0.50, halo ), tip = 1.0 - 0.80 * reach;
		root = max( root, mix( figStep( tip, tip + 0.16, comb ) * 0.88, reach * 0.55, blur ) * figStep( 0.0, 0.10, reach ) );
	}
	float hairy = max( max( dots, bristle ), root );
	// (from afar the dark between the roots is gone, or it would run round the forehead like a band)
	col = mix( col, hair * mix( mix( 0.40, 0.85, figStep( 0.02, 0.12, figLuma( hair ) ) ) + 0.75 * max( hs.g, h2.g ), 1.15, blur * 0.85 ), hairy * mix( 0.94, 1.0, max( root, full * bristle ) ) );
	// brows: the strokes of the picture, broken up into hairs that run along them
	float across = texture2D( uFine, ql.yx * vec2( 0.9, 0.62 ) + 0.13 ).g, bw = figStep( 0.03, 0.92, brow ) * mix( 0.80 + 0.24 * across, 0.90, blur );
	// between the hairs drawn one by one lies the shade of the finer ones
	float shade = inBox ? 1.0 - texture2D( uSkin, g, 3.5 ).a : 0.0;
	bw = max( bw * ( 0.55 + 0.45 * figStep( 0.10, 0.55, shade ) ), figStep( 0.16, 0.80, shade ) * ( 0.40 + 0.26 * across ) );
	// fuller near the nose, and running out into single hairs past the corner of the eye
	brow = bw * ( 1.0 - 0.88 * figStep( 0.043, 0.056, ax + 0.006 * ( across - 0.5 ) ) ) * ( 1.0 - 0.45 * figStep( 0.019, 0.011, ax ) );
	col = mix( col, max( uPal[ 9 ].rgb, vec3( 0.022, 0.016, 0.012 ) ) * ( 0.62 + 0.62 * across ), brow * 0.96 );
	hairy = clamp( hairy + brow, 0.0, 1.0 );
	figRough = mix( figRough, 0.58, hairy );
	figSoft = 1.0 - 0.8 * hairy;
	figAo *= figShelter( vRest ) * ( 1.0 - 0.45 * under ) * ( 1.0 - 0.45 * crease );
}

// p in units of the eyeball, uv = 1 at the edge of the iris
void figEye( inout vec3 col ) {
	vec4 c = vRest.x < 0.0 ? uEyeL : uEyeR;
	vec3 q = ( vRest - c.xyz ) / c.w, view = normalize( vViewPosition ) * vToView;
	float r = length( vCloth );
	// the iris lies a little way behind the clear cornea, so it slides against its rim
	vec2 e = vCloth - ( view.xy - vRestN.xy * dot( view, vRestN ) ) * 0.26 * ( 1.0 - figStep( 0.80, 1.05, r ) );
	vec2 tile = vec2( mod( uFace.x, 4.0 ), floor( uFace.x / 4.0 ) );
	vec3 iris = texture2D( uIris, ( tile + clamp( e / 3.0 + 0.5, 0.01, 0.99 ) ) / vec2( 4.0, 2.0 ) ).rgb;
	// the white is never plain: warm, redder and finely veined towards the corners
	float out1 = figStep( 1.25, 2.3, abs( vCloth.x ) ), veins = 1.0 - figStep( 0.0, 0.10, abs( texture2D( uDetail, vec2( vCloth.x * 0.11, vCloth.y * 0.34 ) + 0.3 ).a - 0.5 ) );
	vec3 white = vec3( 0.60, 0.555, 0.515 ) * mix( vec3( 1.0 ), vec3( 0.98, 0.80, 0.75 ), clamp( out1 * 0.8 + veins * 0.30 * figStep( 1.05, 1.9, abs( vCloth.x ) ), 0.0, 1.0 ) );
	iris = mix( vec3( figLuma( iris ) ), iris, 0.92 );
	float edge = figStep( 0.93, 1.06, length( e ) );
	col = mix( iris * 1.25, white, edge );
	// light gathers on the far side of the iris
	col *= 1.0 + 0.55 * ( 1.0 - edge ) * figStep( 0.1, 0.9, 0.5 - e.y * 0.6 );
	// the sky's light caught in the wet cornea: the spark that makes an eye look alive
	float spark = figStep( 0.9930, 0.9985, dot( vRestN, normalize( view + 0.20 * normalize( cross( vec3( 0.0, 1.0, 0.0 ), view ) ) + vec3( 0.0, 0.24, 0.0 ) ) ) );
	// the lids and lashes shade the ball
	float lid = figStep( 0.06, 0.40, q.y ) * 0.50 + figStep( - 0.26, - 0.50, q.y ) * 0.10, corner = figStep( 0.60, 1.0, abs( q.x ) ) * 0.30;
	col *= ( 1.0 - lid ) * ( 1.0 - corner );
	// (a few steps away lashes and lids melt into the white and grey it)
	col *= 1.0 - 0.24 * figStep( 0.0006, 0.0026, abs( vViewPosition.z ) * figPixel() );
	col = mix( col, vec3( 1.15 ), spark * 0.62 );
	figAo = ( 1.0 - 0.75 * lid ) * ( 1.0 - corner ) * figShelter( vRest );
	figRough = r < 1.05 ? 0.045 : 0.13;
	figF0 = r < 1.05 ? 0.030 : 0.018;
	figSoft = 0.0;
}

// How a shirt hangs, metres in and out. Folds fan out from each armpit across the ribs, others fall straight from the
// chest to the hem, and small ones gather at the waist and round the sleeves. No two shirts hang alike.
float figLobe( float a ) { return figStep( 0.30, 0.70, a ); }
float figDrape( vec2 p, bool sleeve, bool back ) {
	float id = uFig.z + ( back ? 0.37 : 0.0 );
	if ( sleeve ) {
		float a = texture2D( uDetail, vec2( p.x * 1.15 + ( p.y - 1.3 ) * 0.9 + id * 3.1, p.y * 0.40 - p.x * 0.20 + id ) ).a, b = texture2D( uDetail, vec2( p.y * 1.5 + p.x * 0.55 + id * 1.7, p.x * 0.45 ) ).a;
		return figStep( 1.41, 1.31, p.y ) * ( 0.0110 * figLobe( a ) + 0.0065 * figLobe( b ) );
	}
	float sx = p.x < 0.0 ? - 1.0 : 1.0, ax = abs( p.x );
	vec2 q = vec2( 0.225 - ax, 1.385 - p.y );
	float rho = length( q ), fan = atan( q.x, q.y ), side = figStep( 0.0, 0.09, ax ) * figStep( 0.10, 0.19, rho ) * figStep( 0.44, 0.24, rho );
	float f1 = texture2D( uDetail, vec2( fan * 0.38 + sx * 0.23 + id * 2.7, rho * 0.34 + sx * 0.17 ) ).a;
	float f2 = texture2D( uDetail, vec2( p.x * 1.02 + 0.012 * sin( p.y * 9.0 + id * 6.0 ) + id * 5.3, p.y * 0.17 + id * 1.9 ) ).a;
	float f3 = texture2D( uDetail, vec2( p.y * 1.6 + ax * 0.55 + id * 4.1, p.x * 0.5 + id ) ).a;
	return side * 0.0125 * figLobe( f1 ) + figStep( 1.28, 1.10, p.y ) * 0.0165 * figLobe( f2 ) + exp( - figSq( ( p.y - 1.075 ) / 0.085 ) ) * figStep( 0.03, 0.15, ax ) * 0.0085 * figLobe( f3 );
}

// woven or knitted cloth with the folds it was draped into
void figCloth( inout vec3 col, bool trousers ) {
	vec3 n = figN;
	float size = trousers ? 1.42 : 1.28;
	vec4 f = texture( uFolds, vec3( vCloth, vMask ) );
	mat3 tbn = figFrame( n, vCloth );
	// folds painted for a hanging arm have no place in an armpit that opens, or a shoulder that closes on the chest, or between legs in full stride
	vec3 at = vec3( abs( vRest.x ), vRest.yz );
	float pit = trousers ? 1.0 - figStep( 0.5, 1.2, length( ( at - vec3( 0.0, 0.80, 0.0 ) ) / vec3( 0.10, 0.11, 0.15 ) ) ) : 1.0 - figStep( 0.4, 1.15, min( length( ( at - vec3( 0.165, 1.30, - 0.02 ) ) / vec3( 0.10, 0.16, 0.20 ) ), length( ( at - vec3( 0.135, 1.44, - 0.07 ) ) / vec3( 0.07, 0.09, 0.08 ) ) ) );
	figPit = pit;
	// the cloth was draped over a still body: what it shows on the trunk is drawn stronger
	f.xy = mix( f.xy, vec2( 0.5 ), pit ); f.z = mix( f.z, 0.92, pit );
	vec2 xy = ( f.xy * 2.0 - 1.0 ) * ( trousers || figKind == 5 ? 1.0 : 1.5 );
	vec2 m = vCloth * size;                                                            // metres of cloth
	float seam = f.w * 0.04, foot = max( length( dFdx( m ) ), length( dFdy( m ) ) );
	float ao = f.z;
	bool whites = uFig.w > 0.5, knit = figKind == 5;
	// pieces of the pattern, each about its own middle; y runs with the height of the body
	bool sleeve = ! trousers && m.y < 0.5455, back = m.x > 0.615;
	vec2 p = sleeve ? m - vec2( m.x < 0.575 ? 0.29 : 0.86, - 0.935 ) : m - vec2( back ? 0.93 : 0.30, - 0.30 );
	vec3 base = col;
	float ink = 0.0;
	vec2 bump = vec2( 0.0 );
	float rib = 0.0;
	if ( ! trousers && ! knit ) {
		if ( ! whites ) {
			// printed panels: sides, shoulders and a tone-on-tone chest, by team
			vec3 trim = uPal[ 2 ].rgb;
			float w = uWear.y, e = max( foot, 0.0008 );
			// a panel under the arm that widens towards the hem
			float side = sleeve ? 0.0 : figStep( e, - e, abs( vRest.z + 0.014 ) - mix( 0.060, - 0.004, clamp( ( vRest.y - 0.93 ) / 0.30, 0.0, 1.0 ) ) ) * step( 0.09, abs( vRest.x ) );
			float yoke = sleeve ? 0.0 : figStep( - e, e, p.y - ( 1.425 - abs( p.x ) * 0.16 ) );
			float cuff = sleeve ? 1.0 - figStep( - e, e, vRest.y - ( vMask > 1.5 ? 0.985 : 1.243 ) ) : 0.0;
			float tone = 0.0;
			if ( w < 0.5 ) { float s = abs( fract( ( p.y + abs( p.x ) * 0.55 ) * 11.0 ) - 0.5 ) * 2.0; tone = figStep( 0.45, 0.55, s ) * figStep( 1.36, 1.12, p.y ); side = 0.0; }
			else if ( w < 1.5 ) { tone = figStep( 0.0, 1.0, 1.0 - fract( ( p.y - p.x * 0.35 ) * 16.0 ) ) * figStep( 1.40, 1.05, p.y ); yoke = 0.0; }
			else { tone = figStep( 0.35, 0.65, texture2D( uDetail, p * vec2( 2.4, 0.7 ) ).a ) * 0.9; }
			if ( ! sleeve ) base *= 1.0 - 0.13 * tone;
			base = mix( base, trim, clamp( side + yoke * 0.0 + cuff, 0.0, 1.0 ) );
			base = mix( base, base * 0.80, yoke );
		}
		vec2 a = vec2( 0.0 );
		if ( sleeve ) a = figInk( p - vec2( 0.0, 1.345 ), vec2( 0.066 ), PRINT_SLEEVE );
		else if ( back ) a = figInk( p - vec2( 0.0, 1.232 ), vec2( 0.34 ), PRINT_BACK );
		else {
			a = figInk( p - vec2( 0.088, 1.352 ), vec2( 0.060, 0.065 ), PRINT_CREST ) + figInk( p - vec2( - 0.088, 1.350 ), vec2( 0.034, 0.0255 ), PRINT_MARK );
			if ( ! whites ) a += figInk( p - vec2( 0.0, 1.262 ), vec2( 0.26, 0.082 ), PRINT_CHEST );
		}
		vec3 inkA = uPal[ 2 ].rgb, inkB = whites ? vec3( 0.86 ) : uPal[ 1 ].rgb;
		if ( ! whites && ! sleeve && ! back && p.y > 1.31 ) inkB = vec3( 0.82 );
		base = mix( base, inkA, a.x * 0.96 );
		base = mix( base, back ? vec3( 0.80 ) : inkB, a.y * ( 1.0 - a.x ) * 0.96 );
		ink = max( a.x, a.y );
	} else if ( trousers ) {
		// piping down the outer leg
		float outer = step( 0.109, abs( vRest.x ) ), e = max( foot, 0.0007 );
		float pipe = outer * ( whites ? 0.0 : 1.0 ) * step( vRest.y, 0.968 ) * ( 1.0 - figStep( 0.014 - e, 0.014 + e, seam ) );
		base = mix( base, uPal[ 2 ].rgb, pipe );
		if ( ! whites && vRest.x < 0.0 && vRest.z < - 0.04 ) { vec2 a = figInk( vec2( - vRest.x - 0.128, vRest.y - 0.80 ), vec2( 0.062 ), PRINT_THIGH ); base = mix( base, uPal[ 2 ].rgb, a.x ); ink = a.x; }
	}
	if ( knit ) {
		// cable jumper: plaited columns between fields of rib, ribbed welts, club stripes at neck, cuffs and waist
		float hem = sleeve ? vRest.y - 0.952 : p.y - 0.905, vneck = ( ! sleeve && abs( p.x ) < 0.115 && p.y > 1.30 ) ? seam : 1.0;
		float welt = 1.0 - figStep( 0.052, 0.056, hem );
		if ( vneck < 0.030 ) welt = 1.0;
		float edge = min( hem, vneck + ( back ? 0.0 : 0.0 ) ), e = max( foot, 0.0008 );
		float stripe = figStep( 0.012 - e, 0.012 + e, edge ) * ( 1.0 - figStep( 0.020 - e, 0.020 + e, edge ) ) + figStep( 0.026 - e, 0.026 + e, edge ) * ( 1.0 - figStep( 0.034 - e, 0.034 + e, edge ) );
		base = mix( base, uPal[ 2 ].rgb, clamp( stripe, 0.0, 1.0 ) );
		float fade = 1.0 - figStep( 0.0012, 0.0045, foot );
		float ribs = cos( ( vneck < 0.03 ? p.y * 0.7 + p.x : p.x ) * 6.2832 / 0.0062 ), ribD = - sin( p.x * 6.2832 / 0.0062 );
		float cell = fract( p.x / 0.056 + 0.5 ) - 0.5, lx = cell * 0.056, ky = p.y * 6.2832 / 0.050, s1 = 0.0068 * sin( ky ), s2 = - s1;
		float h1 = max( 0.0, 1.0 - figSq( ( lx - s1 ) / 0.0058 ) ) * ( 0.8 + 0.3 * cos( ky ) ), h2 = max( 0.0, 1.0 - figSq( ( lx - s2 ) / 0.0058 ) ) * ( 0.8 - 0.3 * cos( ky ) );
		float inCable = 1.0 - figStep( 0.0125, 0.0145, abs( lx ) ), top = max( h1, h2 ), cx = h1 > h2 ? s1 : s2;
		float height = mix( 0.5 + 0.5 * ribs, top, inCable );
		if ( welt > 0.5 ) { bump = vec2( ribD * 0.7, 0.0 ); height = 0.5 + 0.5 * ribs; }
		else bump = mix( vec2( ribD * 0.45, 0.0 ), vec2( ( lx - cx ) / 0.0058 * step( 0.001, top ) * 0.95, 0.0 ), inCable );
		bump *= fade;
		base *= mix( 1.0, 0.62 + 0.42 * height, max( fade, 0.35 ) );
		float yarn = sin( m.y * 6.2832 / 0.0034 + abs( fract( m.x / 0.0034 ) - 0.5 ) * 5.0 ), yf = 1.0 - figStep( 0.0004, 0.0013, foot );
		base *= 1.0 + 0.10 * yarn * yf;
	} else {
		// threads: a plain weave for whites, a fine mesh for the printed shirts
		float pitch = whites ? 0.00105 : 0.00165, k = 1.0 - figStep( 0.16, 0.48, foot / pitch );
		if ( k > 0.0 ) {
			vec2 w = m / pitch * 6.2832;
			if ( whites || trousers ) { float over = sign( sin( w.x * 0.5 ) * sin( w.y * 0.5 ) ); bump = vec2( cos( w.x ), cos( w.y ) ) * 0.16 * k; base *= 1.0 - 0.07 * k * ( 0.5 - 0.5 * over * abs( sin( w.x * 0.5 ) * sin( w.y * 0.5 ) ) ); }
			else { vec2 c = fract( m / pitch + vec2( 0.5 * step( 0.5, fract( m.y / pitch * 0.5 ) ), 0.0 ) ) - 0.5; float hole = figStep( 0.30, 0.14, length( c ) ); base *= 1.0 - 0.30 * hole * k; bump = c * 0.35 * k; }
		}
		// two lines of stitching beside each seam and hem, a shallow groove on the seam itself
		float e = max( foot, 0.00035 ), sf = ( 1.0 - figStep( 0.0010, 0.0032, foot ) ) * ( trousers ? 1.0 : 1.0 - figStep( 0.130, 0.150, abs( vRest.x ) ) * figStep( 1.415, 1.440, vRest.y ) );
		float line = exp( - figSq( ( seam - 0.0055 ) / ( 0.0006 + e ) ) ) + ( whites ? 0.6 : 1.0 ) * exp( - figSq( ( seam - 0.0030 ) / ( 0.0006 + e ) ) );
		float groove = exp( - figSq( seam / ( 0.0011 + e ) ) );
		base *= 1.0 - sf * ( 0.16 * line + 0.30 * groove );
		xy += vec2( 0.0 );
	}
	if ( ! trousers && ! knit && ! sleeve && ! back && ink < 0.5 ) {
		// a buttoned placket down from the throat
		float px = abs( p.x ), e = max( foot, 0.0005 ), on = step( 1.283, p.y );
		base *= 1.0 - 0.34 * on * exp( - figSq( ( px - 0.0145 ) / ( 0.0007 + e ) ) ) - 0.34 * step( px, 0.0145 ) * exp( - figSq( ( p.y - 1.284 ) / ( 0.0007 + e ) ) );
		vec2 q = vec2( p.x, p.y - ( p.y > 1.375 ? 1.412 : p.y > 1.335 ? 1.355 : 1.302 ) );
		float r = length( q ), disc = 1.0 - figStep( 0.0052 - e, 0.0052 + e, r );
		base *= 1.0 - 0.45 * exp( - figSq( ( r - 0.0060 ) / ( 0.0008 + e ) ) );
		base = mix( base, ( whites ? vec3( 0.60, 0.58, 0.53 ) : mix( uPal[ 2 ].rgb, vec3( 0.5 ), 0.25 ) ) * ( 1.0 - 0.4 * exp( - figSq( ( r - 0.0036 ) / ( 0.0005 + e ) ) ) - 0.6 * ( 1.0 - figStep( 0.0006, 0.0006 + e, abs( length( abs( q ) - vec2( 0.0011 ) ) ) ) ) ), disc );
	}
	// broad unevenness of dye and wear
	vec4 d = dtTri( vRest, n, 5.0 );
	base *= 0.955 + 0.07 * d.a;
	// right on a seam the cloth is held flat
	if ( ! knit ) xy *= mix( 0.2, 1.0, figStep( 0.001, 0.012, seam ) );
	xy += bump;
	vec3 t = vec3( xy, sqrt( max( 0.06, 1.0 - min( 0.94, dot( f.xy * 2.0 - 1.0, f.xy * 2.0 - 1.0 ) ) ) ) );
	figN = normalize( tbn * t );
	if ( ! knit ) {
		if ( ! trousers ) {
			float fade = ( 1.0 - figStep( 0.006, 0.018, foot ) ) * ( 1.0 - 0.6 * pit ) * figStep( 0.0, 0.03, seam );
			if ( fade > 0.0 ) {
				float hang = figDrape( p, sleeve, back );
				figN = figBump( figN, hang * fade, figDrape( p + dFdx( m ), sleeve, back ) * fade, figDrape( p + dFdy( m ), sleeve, back ) * fade );
				ao *= mix( 1.0, 0.84 + 0.16 * figStep( 0.0, 0.0085, hang ), fade * ( sleeve ? figStep( 1.40, 1.31, p.y ) : figStep( 1.32, 1.24, p.y ) ) );
			}
		}
		// small crumples between the big folds
		float k = ( 1.0 - figStep( 0.004, 0.012, foot ) ) * 0.0016, h = dtTri( vRest, n, 7.0 ).a * k;
		figN = normalize( mix( figN, figBump( figN, h, h + dFdx( h ), h + dFdy( h ) ), 0.8 ) );
	}
	// light bounces between the sides of a fold, more in pale cloth
	float lum = clamp( figLuma( base ), 0.0, 0.9 );
	figAo *= mix( ao, sqrt( ao ), lum );
	base *= mix( 0.82, 1.0, figStep( 0.1, 0.75, ao ) );
	col = base;
	figRough = knit ? 0.95 : mix( whites ? 0.86 : 0.70, 0.55, ink );
	figF0 = 0.035;
	figSoft = knit ? 0.7 : 0.45;
	figSheen = knit ? 0.10 : whites ? 0.05 : 0.07;
}
void figLeather( inout vec3 col, float grain, float rough ) {
	vec4 d = dtTri( vRest, figN, 22.0 );
	float foot = length( fwidth( vRest ) );
	col *= 0.93 + 0.10 * d.b;
	// creases collect dirt
	col *= mix( vec3( 0.74, 0.70, 0.64 ), vec3( 1.0 ), figStep( 0.25, 0.85, vShade.x ) );
	figN = dtNormal( vRest, figN, 90.0, grain * ( 1.0 - figStep( 0.0012, 0.004, foot ) ) );
	figRough = rough + 0.10 * ( d.b - 0.5 );
	figF0 = 0.042;
}
// crest worn on the front of a cap or helmet
void figCrest( inout vec3 col, float y, float s ) {
	if ( vRest.z > - 0.10 || vRestN.z > - 0.2 ) return;
	vec2 a = figInk( vec2( - vRest.x, vRest.y - y ), vec2( s, s * 1.08 ), PRINT_CREST );
	vec3 inkA = uFig.w > 0.5 ? vec3( 0.80, 0.62, 0.20 ) : uPal[ 2 ].rgb;
	if ( abs( figLuma( inkA ) - figLuma( col ) ) < 0.12 ) inkA = vec3( 0.85 );
	col = mix( mix( col, inkA, a.x ), figLuma( inkA ) > 0.3 ? uPal[ 4 ].rgb : vec3( 0.85 ), a.y * ( 1.0 - a.x ) );
	figN = normalize( figN + vec3( 0.0, 0.25, 0.0 ) * ( a.x - a.y ) * 0.2 );
}

void figSurface( inout vec3 col ) {
	figN = normalize( vRestN );
	figRough = 0.6; figMetal = 0.0; figF0 = 0.04; figSoft = 0.0; figSheen = 0.0;
	figAo = vShade.x; figThin = 0.0;
	float foot = length( fwidth( vRest ) );
	if ( figKind == 0 ) figSkin( col );
	else if ( figKind == 1 ) figEye( col );
	else if ( figKind == 3 || figKind == 5 ) figCloth( col, false );
	else if ( figKind == 4 ) figCloth( col, true );
	else if ( figKind == 13 ) {
		// wool cap: a diagonal twill
		float k = 1.0 - figStep( 0.0005, 0.0016, foot ), tw = sin( ( vRest.x + vRest.y * 1.3 + vRest.z ) * 6.2832 / 0.0019 );
		vec4 d = dtTri( vRest, figN, 14.0 );
		col *= ( 0.92 + 0.12 * d.b ) * ( 1.0 + 0.12 * tw * k );
		figCrest( col, 1.7545, 0.040 );
		figN = dtNormal( vRest, figN, 60.0, 0.10 ); figRough = 0.90; figSoft = 0.35; figSheen = 0.08; figF0 = 0.03;
	} else if ( figKind == 14 ) {
		// cotton sun hat
		float k = 1.0 - figStep( 0.0005, 0.0018, foot );
		col *= 0.94 + 0.08 * dtTri( vRest, figN, 9.0 ).a + 0.05 * k * sin( vRest.x * 5200.0 ) * sin( vRest.z * 5200.0 );
		figN = dtNormal( vRest, figN, 70.0, 0.12 ); figRough = 0.92; figSoft = 0.4; figSheen = 0.05; figF0 = 0.03;
	}
	else if ( figKind == 6 ) {
		// boots: laced over a tongue, three strokes of the side's colour down each flank, stitched toe
		float lx = abs( vRest.x ) - 0.1115, e = max( foot, 0.0006 ), up = vRestN.y;
		figLeather( col, 0.10, 0.46 );
		vec3 dark = col * 0.55;
		if ( uWear.x < 2.5 || uWear.y < 2.5 ) {
			float s = abs( fract( ( vRest.z + vRest.y * 0.75 ) * 46.0 ) - 0.5 ), flank = step( 0.022, abs( lx ) ) * step( up, 0.62 ) * figStep( 0.030, 0.034, vRest.y ) * figStep( 0.082, 0.076, vRest.y ) * step( - 0.052, vRest.z + vRest.y * 0.75 ) * step( vRest.z + vRest.y * 0.75, 0.0130 );
			col = mix( col, uPal[ 15 ].rgb, flank * figStep( 0.24 + 23.0 * e, 0.24 - 23.0 * e, s ) );
		}
		float lace = step( abs( lx ), 0.021 ) * step( 0.35, up ) * step( - 0.105, vRest.z ) * step( vRest.z, - 0.025 ), l = 0.5 + 0.5 * cos( ( vRest.z + abs( lx ) * 0.25 ) * 6.2832 / 0.0115 );
		col = mix( col, mix( dark, vec3( 0.72 ), figStep( 0.45, 0.62, l ) ), lace * ( 1.0 - figStep( 0.002, 0.006, foot ) ) * 0.85 );
		col *= 1.0 - 0.25 * exp( - figSq( ( vRest.z + 0.118 - lx * lx * 9.0 ) / ( 0.0008 + e ) ) ) * step( 0.1, up );
	}
	else if ( figKind == 8 ) figLeather( col, 0.09, 0.46 );
	else if ( figKind == 9 ) figLeather( col, 0.16, 0.56 );
	else if ( figKind == 16 ) { float k = 1.0 - figStep( 0.0006, 0.0020, foot ); col *= 0.92 + 0.10 * k * sin( vRest.y * 2600.0 ); figRough = 0.78; figSheen = 0.05; }
	else if ( figKind == 17 ) {
		// collar: two layers of shirting, stitched just inside the edge
		vec2 m = vCloth; float fw = max( length( dFdx( m ) ), length( dFdy( m ) ) ), e = max( fw, 0.0005 ), k = 1.0 - figStep( 0.0002, 0.0007, fw );
		col *= 0.95 + 0.07 * dtTri( vRest, figN, 9.0 ).a + 0.05 * k * sin( m.x * 5600.0 ) * sin( m.y * 5600.0 );
		col *= 1.0 - 0.22 * exp( - figSq( ( m.y - 0.0660 ) / ( 0.0007 + e ) ) ) - 0.25 * exp( - figSq( ( m.y - 0.0300 ) / ( 0.0014 + e ) ) );
		float h = dtTri( vRest, figN, 8.0 ).a * 0.0016; figN = figBump( figN, h, h + dFdx( h ), h + dFdy( h ) );
		figAo = mix( 0.62, 1.0, figAo ); figRough = 0.84; figSoft = 0.45; figSheen = 0.05; figF0 = 0.035;
	}
	else if ( figKind == 7 || figKind == 12 ) { col *= 0.9 + 0.2 * dtTri( vRest, figN, 20.0 ).b; figN = dtNormal( vRest, figN, 60.0, 0.12 ); figRough = 0.86; }
	else if ( figKind == 10 ) {
		// helmet: satin paint with a slight ripple, scuffed where it is handled
		vec4 d = dtTri( vRest, figN, 11.0 );
		figCrest( col, 1.7585, 0.042 );
		figN = dtNormal( vRest, figN, 9.0, 0.012 ); figRough = 0.30 + 0.16 * figStep( 0.55, 0.9, d.a ); figF0 = 0.045;
	}
	else if ( figKind == 11 ) { vec4 d = dtTri( vRest, figN, 30.0 ); figRough = 0.34 + 0.18 * d.b; figMetal = 1.0; }
	else if ( figKind == 15 ) { figRough = 0.05; figF0 = 0.10; }
	else if ( figKind == 19 ) {
		// a mouth: ivory teeth, a shade yellower at the neck; the tongue; the gums; the dark behind them
		if ( vMask < 0.5 ) { col = mix( vec3( 0.50, 0.40, 0.28 ), vec3( 0.58, 0.525, 0.44 ), figStep( 0.55, 0.95, vShade.x ) ); figRough = 0.30; figF0 = 0.030; figSoft = 0.35; }
		else if ( vMask < 1.5 ) { col = vec3( 0.34, 0.120, 0.110 ); figRough = 0.38; figAo *= 0.55; }
		else if ( vMask < 2.5 ) { col = vec3( 0.43, 0.165, 0.150 ); figRough = 0.30; }
		else { col = vec3( 0.075, 0.018, 0.015 ); figRough = 0.55; }
		col *= figAo;
	}
	// after a dive: grass on the knees and hip, dust on the elbow and boots
	if ( uFig.x > 0.0 && figKind != 1 && figKind != 11 && figKind != 15 && vRest.y < 1.45 ) {
		float b = dtTri( vRest, figN, 6.0 ).a, c = dtTri( vRest, figN, 24.0 ).b, side = uFig.z > 0.5 ? 1.0 : - 1.0;
		float knee = exp( - figSq( ( vRest.y - 0.50 ) / 0.11 ) ) * figStep( 0.02, - 0.05, vRest.z );
		float hip = exp( - figSq( ( vRest.y - 0.90 ) / 0.14 ) ) * figStep( 0.07, 0.15, vRest.x * side );
		float ribs = 0.8 * exp( - figSq( ( vRest.y - 1.16 ) / 0.13 ) ) * figStep( 0.06, 0.15, vRest.x * side );
		float elbow = exp( - figSq( ( vRest.y - 1.17 ) / 0.07 ) ) * step( 0.17, abs( vRest.x ) );
		float low = figStep( 0.16, 0.02, vRest.y );
		if ( figKind == 0 ) { hip = 0.0; ribs = 0.0; elbow *= 0.7; }
		float g = clamp( max( max( knee, hip ), max( ribs, max( elbow, low ) ) ), 0.0, 1.0 ) * uFig.x;
		// smeared along the slide, broken up by the weave
		float smear = figStrand( ( vRest.x + vRest.z ) * 9.0, vRest.y * 2.6 );
		g *= figStep( 0.44, 0.80, b * 0.45 + c * 0.2 + smear * 0.3 + g * 0.22 );
		// full sun lifts everything it falls on, so a stain has to be much darker than it looks
		vec3 stain = mix( vec3( 0.040, 0.054, 0.009 ), vec3( 0.150, 0.082, 0.036 ), clamp( low + elbow * 0.7 + ( c - 0.4 ), 0.0, 1.0 ) );
		col = mix( col, col * 0.10 + stain, g * 0.88 );
		figRough = mix( figRough, 0.95, g );
	}
}
`;

/** Skin and cloth let light past the terminator; everything else is the standard material. */
const LIGHTS = /* glsl */`
void RE_Direct_Figure( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	if ( figSoft <= 0.0 ) {
		IncidentLight lamp = directLight;
		// an eye lies in its socket: nothing that comes from behind the face gets there, whatever a coarse shadow says
		if ( figKind == 1 ) lamp.color *= figStep( - 0.10, 0.28, dot( normalize( vToView * vec3( 0.0, 0.0, - 1.0 ) ), lamp.direction ) );
		RE_Direct_Physical( lamp, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight ); return;
	}
	float nl = dot( geometryNormal, directLight.direction );
	// Stretched skin keeps the direction it had at rest: light that in truth only skims the surface must not flood it, nor show the comb its shadow makes there.
	float skim = dot( figFlat, directLight.direction );
	vec3 light = directLight.color * mix( 1.0, figStep( 0.0, 0.35, skim ), figBent * figStep( 0.15, 0.5, nl - skim ) );
	// and nothing shines through a whole head on to the front of the face
	if ( figKind == 0 && vRest.y > 1.55 ) light *= mix( 1.0, figStep( - 0.45, 0.0, dot( normalize( vToView * vec3( 0.0, 0.0, - 1.0 ) ), directLight.direction ) ), figStep( - 0.085, - 0.120, vRest.z ) );
	vec3 wrap = figKind == 0 ? vec3( 0.235, 0.135, 0.095 ) * figSoft : vec3( 0.05 );
	// red light wanders furthest under the skin and forgets its small bumps, blue hardly at all
	vec3 turn = figKind == 0 ? mix( vec3( dot( figFlesh, directLight.direction ) ), vec3( nl ), vec3( 0.66, 0.82, 0.93 ) ) : vec3( nl );
	// (it only ever fills the shade: where a fold turns from the light, red arrives from next door)
	if ( figKind == 0 ) turn = max( turn, vec3( nl ) * vec3( 0.94, 0.98, 1.0 ) );
	vec3 soft = clamp( ( turn + wrap ) / ( ( 1.0 + wrap ) * ( 1.0 + wrap ) ), 0.0, 1.0 );
	reflectedLight.directDiffuse += light * soft * mix( 0.72 + 0.28 * figAo, 1.0, saturate( nl ) ) * BRDF_Lambert( material.diffuseContribution );
	// ears and nostrils against the light
	if ( figThin > 0.0 ) reflectedLight.directDiffuse += light * figThin * ( 0.25 + 0.75 * pow( saturate( dot( - geometryViewDir, directLight.direction ) ), 2.0 ) ) * saturate( 0.35 - nl ) * vec3( 0.62, 0.13, 0.055 ) * sqrt( material.diffuseContribution ) * RECIPROCAL_PI;
	float s = saturate( nl ), nv = saturate( dot( geometryNormal, geometryViewDir ) );
	if ( s > 0.0 ) {
		vec3 spec = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );
		if ( figKind == 0 ) {
			// skin has a sharp film of oil over a broad sheen
			PhysicalMaterial film = material;
			film.roughness = max( 0.20, material.roughness * 0.52 );
			spec = spec * 0.80 + BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, film ) * 0.24;
		}
		// a fold seen from its edge, with a low sun along it, would turn to chalk: threads drink that light
		else if ( figSheen > 0.0 ) spec = min( spec * mix( 0.12, 1.0, figStep( 0.12, 0.65, nv ) ) * mix( 0.35, 1.0, figStep( 0.05, 0.45, s ) ), vec3( 0.012 ) );
		reflectedLight.directSpecular += light * s * spec;
	}
	// loose fibres catch light at the edge of the figure
	if ( figSheen > 0.0 ) reflectedLight.directDiffuse += light * figSheen * pow( 1.0 - nv, 4.0 ) * saturate( nl + 0.4 ) * ( 0.06 + 0.94 * material.diffuseContribution );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Figure
`;
/** Hair: two highlights along the strands, one the colour of the lamp, one tinted, and light through the edges. */
const HAIR_LIGHTS = /* glsl */`
void RE_Direct_Hair( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	float nl = dot( geometryNormal, directLight.direction );
	vec3 h = normalize( directLight.direction + geometryViewDir ), t = normalize( vToView * figT );
	float a = dot( normalize( t + geometryNormal * 0.10 ), h ), b = dot( normalize( t - geometryNormal * 0.16 ), h );
	float calm = 1.0 - 0.80 * uLook.w, s1 = calm * pow( sqrt( max( 0.0, 1.0 - a * a ) ), 90.0 ), s2 = calm * pow( sqrt( max( 0.0, 1.0 - b * b ) ), 26.0 ), lit = figStep( - 0.25, 0.5, nl );
	reflectedLight.directDiffuse += directLight.color * saturate( ( nl + 0.35 ) / 1.6 ) * BRDF_Lambert( material.diffuseContribution );
	// (at the roots it lies in the shade of its neighbours)
	if ( figKind != 18 ) lit *= figStep( 0.04, 0.50, vShade.x );
	reflectedLight.directSpecular += directLight.color * lit * figAo * ( vec3( 0.019 ) * s1 + material.diffuseContribution * 0.32 * s2 );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Hair
`;

/** Puts the living vertex into a stock vertex shader. */
function alive(s: THREE.WebGLProgramParametersWithUniforms): void {
  const start = /* glsl */`
	vec3 figAt = position, figUp = normal;
	figLive( figAt, figUp );`;
  if (s.vertexShader.includes('#include <beginnormal_vertex>\n\t#include <morphnormal_vertex>')) s.vertexShader = s.vertexShader.replace('#include <beginnormal_vertex>', `${start}\n#include <beginnormal_vertex>\n\tobjectNormal = figUp;`);
  s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\ttransformed = figAt;');
}

function patch(u: FigureUniforms, cards: boolean) {
  return (s: THREE.WebGLProgramParametersWithUniforms): void => {
    Object.assign(s.uniforms, u, { uDetail: detailUniform });
    alive(s);
    s.vertexShader = inject(s.vertexShader, '#include <common>', VERT_PARS);
    s.vertexShader = inject(s.vertexShader, '#include <skinnormal_vertex>', /* glsl */`
	vKind = aSurf.xy; vMask = aSurf.w;
	// surfaces are painted in the rest pose, except the eyeball, which turns behind its lids
	vRest = aSurf.x == 1.0 ? figAt : position; vRestN = figUp; vCloth = uv; vShade = aSurf.zw / 255.0;
	#ifdef USE_SKINNING
	vToView = normalMatrix * mat3( skinMatrix );
	#else
	vToView = normalMatrix;
	#endif`);
    // the lining of a helmet or cap shares its rim with the shell: seen from anywhere it lies a little behind it, or its corners show through
    s.vertexShader = inject(s.vertexShader, '#include <project_vertex>', /* glsl */`
	if ( aSurf.x == 12.0 && position.y > 1.55 ) { mvPosition.xyz *= 1.0 + 0.004 / length( mvPosition.xyz ); gl_Position = projectionMatrix * mvPosition; }
`);
    s.fragmentShader = inject(s.fragmentShader, '#include <common>', FRAG_PARS);
    s.fragmentShader = inject(s.fragmentShader, '#include <lights_physical_pars_fragment>', cards ? HAIR_LIGHTS : LIGHTS);
    s.fragmentShader = inject(s.fragmentShader, '#include <map_fragment>', /* glsl */`
	// seen from inside, the head is cut off clean at the collar; its shadow is drawn by another material and stays
	if ( uFig.y > 0.5 && vRest.y > 1.49 && abs( vRest.x ) < 0.17 ) discard;
	figKind = int( vKind.x + 0.5 );
	diffuseColor.rgb = uPal[ int( vKind.y + 0.5 ) ].rgb;
	${cards ? /* glsl */`
	{
		float foot = length( fwidth( vRest ) ), far = figStep( 0.0008, 0.0040, foot ), dither = figDither( gl_FragCoord.xy );
		vec3 hs;
		figN = normalize( vRestN ); figRough = 0.55; figMetal = 0.0; figF0 = 0.04; figSoft = 0.0; figSheen = 0.0; figAo = vShade.x; figThin = 0.0;
		if ( figKind == 18 ) {
			// fur: strands of the fine tile, fewer in every layer, leaning over as they rise; a short beard is as dense as a long one
			bool jaw = vMask > 0.5;
			float up = vShade.x, dens;
			if ( jaw ) { vec2 f = ( vCloth - vec2( 0.74, 0.28 ) ) / vec2( 0.26, 0.44 ); vec4 k = texture2D( uFaceMask, f ); float grown = figStep( 0.44, 0.66, uFace.y ); dens = figStep( 0.08, 0.98, max( k.r * sqrt( k.r ) * grown, k.g * max( grown, uFace.w ) ) ) * 0.72; }
			else dens = figStep( 0.10, 0.80, figScalp( vCloth ).x * uWear.z );
			vec2 q = vCloth * FINE / figLock() + vec2( - 0.10, 0.02 ) * up;
			vec4 a = texture2D( uFine, q ), b = texture2D( uFine, mat2( 0.78, 0.36, - 0.36, 0.78 ) * q + 0.37 );
			float coil = jaw ? 0.0 : uLook.w, rank = max( a.g, b.g * 0.97 ), t = 1.0 - dens * ( 1.0 - 0.70 * up );
			// tight curls gather into little knots that part as they stand up
			float nub = texture2D( uFine, q * 1.45 + 0.21 * up ).a;
			if ( coil > 0.5 ) { rank = 0.35 * rank + 0.65 * figStep( 0.25, 0.75, nub ); t = 1.0 - dens * ( 1.0 - 0.66 * up ); }
			rank = mix( rank, 0.32 + 0.5 * dither, figStep( 0.0016, 0.0040, abs( vViewPosition.z ) * figPixel() ) );
			if ( rank < t || dens < 0.03 ) discard;
			hs = vec3( 1.0, 0.25 + 0.6 * rank, a.a );
			// coils turn every way, straight hair lies down and back
			float turn = a.a * 11.0 * coil;
			figT = normalize( vec3( vRest.x * 4.0 + sin( turn ), - 1.0 + 0.9 * coil * abs( sin( turn * 0.7 ) ), 0.45 + 0.6 * coil * cos( turn ) ) );
			if ( coil > 0.5 ) { float h = nub * 0.0022; figN = normalize( mix( figN, figBump( figN, h, h + dFdx( h ), h + dFdy( h ) ), 0.8 ) ); }
			figAo = mix( 0.42, 1.0, up ) * ( 0.75 + 0.35 * rank );
		} else {
			hs = texture2D( uStrands, vCloth ).rgb;
			// cards seen from afar would thin out as their mip levels blur, so the test loosens with distance
			float need = mix( 0.30 + 0.26 * dither, 0.24, far );
			// a lock starts as single hairs, not as a cut edge
			need += 0.34 * ( 1.0 - figStep( 0.0, 0.22, vShade.x ) ) * ( 0.4 + 0.6 * dither ) * ( 1.0 - far );
			if ( int( vKind.y + 0.5 ) == 11 ) {
				// lashes: full above, a few fine ones below that are gone two paces away
				bool under = vRest.y < ( vRest.x < 0.0 ? uEyeL.y : uEyeR.y ) - 0.0012;
				need = under ? 0.70 + 0.3 * dither + 0.5 * figStep( 0.00010, 0.00030, foot ) : 0.36 + 0.34 * dither;
				diffuseColor.rgb = max( diffuseColor.rgb, vec3( 0.020, 0.014, 0.011 ) ) * ( under ? 3.6 : 1.5 );
			}
			if ( hs.r < need ) discard;
			figT = figFrame( figN, vCloth )[ 1 ];
		}
		if ( int( vKind.y + 0.5 ) == 8 ) {
			// a card is lit half as itself and half as part of one head of hair
			bool jaw = figKind == 18 && vMask > 0.5;
			vec3 bowl = jaw ? figN : normalize( ( vRest - vec3( 0.0, 1.672, - 0.060 ) ) / vec3( 0.0066, 0.0088, 0.0105 ) );
			if ( ! gl_FrontFacing ) figN = - figN;
			figN = normalize( mix( bowl, figN, 0.35 ) );
			figT = normalize( figT - figN * dot( figT, figN ) + vec3( 0.0, 1e-4, 0.0 ) );
			figN = normalize( figN + cross( figT, figN ) * ( hs.g - 0.5 ) * 0.7 );
			// strands differ in depth of colour, and the sun has bleached the tips
			float tip = figKind == 18 ? vShade.x : figStep( 0.3, 1.0, vShade.x );
			// even black hair is brown-black in the sun
			diffuseColor.rgb = max( diffuseColor.rgb, vec3( 0.0125, 0.0098, 0.0082 ) );
			// real hair is greyer than its name: brown is not orange, nor blond yellow
			diffuseColor.rgb = mix( vec3( figLuma( diffuseColor.rgb ) ), diffuseColor.rgb, 0.70 ) * 0.92;
			// a beard is finer and lets more light through than the hair on the head
			if ( jaw ) diffuseColor.rgb = diffuseColor.rgb * 1.8 + vec3( 0.0230, 0.0155, 0.0110 );
			diffuseColor.rgb *= ( 0.42 + 0.95 * hs.g ) * ( 0.80 + 0.40 * hs.b ) * ( 0.86 + 0.28 * vShade.y ) * mix( mix( 0.42, 0.80, figStep( 0.02, 0.12, figLuma( diffuseColor.rgb ) ) ), 1.12, tip );
			figAo *= mix( 1.0, figShelter( vRest ), 0.5 );
			// where a lock leaves the skin it stands in the dark of all the others
			if ( figKind != 18 ) { float out1 = max( figStep( 0.0, 0.42, vShade.x ), 0.72 * far ); figAo *= mix( 0.30, 1.0, out1 ); diffuseColor.rgb *= mix( 0.55, 1.0, out1 ); }
		}
	}` : 'figSurface( diffuseColor.rgb );'}`, 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <roughnessmap_fragment>', 'float roughnessFactor = figRough;', 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <metalnessmap_fragment>', 'float metalnessFactor = figMetal;', 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <normal_fragment_begin>', /* glsl */`
	float faceDirection = gl_FrontFacing ? 1.0 : -1.0;
	vec3 normal = normalize( vToView * figN );
	if ( ! gl_FrontFacing ) { ${cards ? 'if ( int( vKind.y + 0.5 ) != 8 ) normal = - normal;' : 'normal = - normal; figAo = max( figAo * 0.5, 0.3 );'} }
	// Where the skin is bent hard, in an armpit above all, the shaded direction can leave the true surface and even turn
	// away from the eye, which lights up like a mirror: there the surface itself has the last word.
	vec3 eyeWay = normalize( vViewPosition ), flat3 = cross( dFdx( vViewPosition ), dFdy( vViewPosition ) );
	float facing = dot( flat3, eyeWay ), size3 = length( flat3 );
	figFlat = normal;
	figFlesh = normalize( vToView * vRestN ) * faceDirection;
	if ( size3 > 0.0${cards ? ' && int( vKind.y + 0.5 ) != 8' : ''} ) {
		flat3 *= ( facing < 0.0 ? - 1.0 : 1.0 ) / size3;
		figFlat = flat3;
		figBent = 1.0 - figStep( 0.55, 0.85, dot( normalize( vToView * vRestN ) * faceDirection, flat3 ) );
		// round the shoulders the cloth stretches into a web, where that would show every triangle: it only turns to the eye, evenly
		figBent *= 1.0 - figPit;
		normal = normalize( mix( flat3, normal, max( figPit, figStep( 0.0, 0.55, dot( normal, flat3 ) ) ) ) );
		normal = normalize( normal + eyeWay * max( 0.0, mix( 0.06, 0.40, figPit ) - dot( normal, eyeWay ) ) );
	}
	vec3 nonPerturbedNormal = normal;`, 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <normal_fragment_maps>', '', 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <lights_physical_fragment>', /* glsl */`
	material.specularColor = vec3( figF0 );
	// woven threads scatter: cloth never shines at its edge the way leather does, nor mirrors the sky there
	if ( figSheen > 0.0 ) material.specularF90 = 0.05;
	material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, figMetal );`);
    s.fragmentShader = inject(s.fragmentShader, '#include <aomap_fragment>', /* glsl */`
	// light from all round goes through the skin too, and comes out warmer
	reflectedLight.indirectDiffuse *= figKind == 0 ? mix( vec3( figAo ), vec3( 1.0 ), vec3( 0.10, 0.03, 0.0 ) ) * vec3( 1.09, 0.99, 0.92 ) : vec3( figAo );
	reflectedLight.indirectSpecular *= figAo * figAo;
	${cards ? '' : /* glsl */`if ( figKind == 1 ) {
		// the bright sky in a wet eye, even in the shade: what makes it look alive
		vec3 up = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ), side = normalize( cross( up, geometryViewDir ) ), sky = normalize( up * 0.62 + side * 0.34 + geometryViewDir * 0.70 );
		float glint = figStep( 0.955, 0.985, dot( reflect( - geometryViewDir, normal ), sky ) );
		// and the line of tears along the lower lid
		vec4 ball = vRest.x < 0.0 ? uEyeL : uEyeR;
		float tear = figStep( - 0.27, - 0.40, ( vRest.y - ball.y ) / ball.w );
		reflectedLight.indirectSpecular += irradiance * ( 0.30 * glint + 0.012 + 0.055 * tear ) * ( 1.0 - 0.7 * figStep( 0.0006, 0.0026, abs( vViewPosition.z ) * figPixel() ) );
	}`}`);
  };
}

/** Shadows follow the same living shape, and hair casts the shadow of strands rather than of the cards that carry them. */
export function makeShadowMaterial(u: FigureUniforms): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.name = 'cricketer-shadow';
  m.customProgramCacheKey = (): string => 'cricketer-shadow';
  m.onBeforeCompile = (s): void => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute vec4 aSurf;\nvarying vec2 vStrand;\nflat varying float vCard;\n${LIFE}`).replace('#include <uv_vertex>', '#include <uv_vertex>\n\tvec3 figAt = position, figUp = normal;\n\tfigLive( figAt, figUp );\n\tvStrand = uv; vCard = aSurf.x;');
    s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\ttransformed = figAt;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uStrands;\nvarying vec2 vStrand;\nflat varying float vCard;').replace('void main() {', 'void main() {\n\tif ( vCard == 18.0 || ( vCard == 2.0 && texture2D( uStrands, vStrand ).r < 0.35 ) ) discard;');
  };
  return m;
}

export function makeFigureMaterials(u: FigureUniforms): [THREE.MeshStandardMaterial, THREE.MeshStandardMaterial] {
  const body = new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide, shadowSide: THREE.BackSide }), cards = new THREE.MeshStandardMaterial({ roughness: 0.6, side: THREE.DoubleSide });
  body.name = 'cricketer'; cards.name = 'cricketer-hair';
  patchMaterial(body, 'cricketer', patch(u, false));
  patchMaterial(cards, 'cricketer-hair', patch(u, true));
  return [body, cards];
}
