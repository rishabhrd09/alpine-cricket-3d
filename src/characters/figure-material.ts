// The one shader every cricketer is drawn with: skin, eyes, hair, cloth, leather, helmet shell and titanium, chosen per
// vertex by the surface kind. Each figure has its own two material clones (body and alpha cards) that differ only in
// uniforms, so the whole field shares two programs.
//
// All surface detail is worked out in the rest pose, where cloth and skin do not swim, and the finished normal is carried
// to the view by the skinning rotation passed down from the vertex shader.
import * as THREE from 'three';
import { inject, patchMaterial } from '../core/shading.ts';
import { DETAIL_GLSL, detailUniform } from '../world/detail.ts';
import type { FigureAssets } from './figure-assets.ts';
import { PALETTE_SIZE } from './figure-mesh.ts';

export interface FigureUniforms {
  /** linear colours, see PAL */ uPal: { value: THREE.Vector4[] };
  /** grime 0..1, head hidden 0/1, seed 0..1, 1 for woven whites */ uFig: { value: THREE.Vector4 };
  /** eye tile (index, count), beard 0..1, stubble 0..1 */ uFace: { value: THREE.Vector4 };
  /** what is on the head (0 nothing, 1 cap, 2 helmet, 3 hat), printed pattern 0..3, scalp hair 0..1, 1 for a woman */ uWear: { value: THREE.Vector4 };
  uSkin: { value: THREE.Texture | null };
  uEyes: { value: THREE.Texture | null };
  uHair: { value: THREE.Texture | null };
  uFolds: { value: THREE.DataArrayTexture | null };
  uFaceMask: { value: THREE.Texture | null };
  uPrint: { value: THREE.Texture | null };
}

export function makeFigureUniforms(a: FigureAssets, skin: THREE.Texture, print: THREE.Texture): FigureUniforms {
  return {
    uPal: { value: Array.from({ length: PALETTE_SIZE }, () => new THREE.Vector4(0.5, 0.5, 0.5, 1)) }, uFig: { value: new THREE.Vector4(0, 0, 0, 0) }, uFace: { value: new THREE.Vector4(0, 5, 0, 0.3) }, uWear: { value: new THREE.Vector4(0, 0, 1, 0) },
    uSkin: { value: skin }, uEyes: { value: a.eyes }, uHair: { value: a.hair }, uFolds: { value: a.folds }, uFaceMask: { value: a.face }, uPrint: { value: print },
  };
}

const VERT_PARS = /* glsl */`
attribute vec4 aSurf;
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
uniform vec4 uFig, uFace, uWear;
uniform sampler2D uSkin, uEyes, uHair, uFaceMask, uPrint;
uniform highp sampler2DArray uFolds;
int figKind;
vec3 figN, figT;
float figRough, figMetal, figAo, figF0, figSoft, figSheen;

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

void figSkin( inout vec3 col ) {
	vec3 n = figN, tone = col;
	vec2 f = ( vCloth - vec2( 0.74, 0.28 ) ) / vec2( 0.26, 0.44 );
	bool head = vRest.y > 1.4;
	float foot = length( fwidth( vRest ) ), close = 1.0 - figStep( 0.0006, 0.0022, foot );
	vec4 fine = dtTri( vRest, n, 34.0 );
	float mottle = dtTri( vRest, n, 7.0 ).a;
	vec3 mask = vec3( 0.0 );
	figRough = 0.50;
	figF0 = 0.028;
	figSoft = 1.0;
	if ( head ) {
		vec2 g = clamp( f, vec2( 0.003 ), vec2( 0.997 ) );
		vec3 r = texture2D( uSkin, g ).rgb;
		r = r * r * 2.25;
		// the photographs' blotchy redness is taken down a little, their light and shade up
		float l = max( figLuma( r ), 0.03 );
		col = tone * mix( vec3( l ), r, 0.8 ) * mix( 0.80, 1.06, figStep( 0.55, 1.12, l ) );
		if ( f.x > 0.0 && f.y > 0.0 && f.x < 1.0 && f.y < 1.0 ) mask = texture2D( uFaceMask, f ).rgb;
		// creases and pores stand out from the shading of the photograph
		float hx = figLuma( texture2D( uSkin, g + dFdx( f ) ).rgb ), hy = figLuma( texture2D( uSkin, g + dFdy( f ) ).rgb );
		n = figBump( n, sqrt( l / 2.25 ) * 0.0055, hx * 0.0055, hy * 0.0055 );
	}
	col *= 0.94 + 0.09 * mottle + 0.05 * fine.b;
	// blood near the surface: ears, nose, knuckles
	if ( head ) {
		float warm = figStep( 0.074, 0.088, abs( vRest.x ) ) * figStep( 1.70, 1.68, vRest.y ) * figStep( 1.60, 1.62, vRest.y ) + 0.8 * exp( - dot( ( vRest - vec3( 0.0, 1.634, - 0.176 ) ) * 75.0, ( vRest - vec3( 0.0, 1.634, - 0.176 ) ) * 75.0 ) );
		col *= mix( vec3( 1.0 ), vec3( 1.10, 0.90, 0.86 ), clamp( warm, 0.0, 1.0 ) * 0.7 );
	}
	figN = dtNormal( vRest, n, 26.0, 0.025 );
	figN = dtNormal( vRest, figN, 95.0, 0.03 + 0.06 * close );
	// oilier on the forehead, nose and lips, drier on the cheeks and arms
	float oil = head ? figStep( 0.05, 0.02, abs( vRest.x ) ) * figStep( - 0.12, - 0.15, vRest.z ) : 0.0;
	figRough = 0.53 + 0.09 * fine.b - 0.12 * oil;
	if ( head ) {
		vec3 hair = uPal[ 8 ].rgb;
		// lips
		col = mix( col, col * vec3( 1.02, 0.80, 0.78 ), mask.b * ( uWear.w > 0.5 ? 0.9 : 0.55 ) );
		figRough = mix( figRough, 0.40, mask.b );
		// hairs grow back and down the face; strands are drawn along that way
		float ax = abs( vRest.x ), ring = ax + vRest.z, wob = texture2D( uDetail, vec2( ring, vRest.y ) * 11.0 ).a - 0.5;
		float s1 = figStrand( ring * 62.0 + vRest.y * 21.0 + wob * 0.9, vRest.y * 7.0 ), s2 = figStrand( ring * 74.0 - vRest.y * 15.0 - wob * 0.8, vRest.y * 8.0 + 0.37 ), strand = max( s1, s2 * 0.92 );
		float beard = uFace.z;
		// thinner on the cheeks, patchy at the edge
		float field = mask.g * figStep( 0.02, 0.35, beard ) * ( 0.36 + 0.62 * beard ) * ( 0.90 + 0.5 * wob ) + mask.g * uFace.w * 0.22;
		float dens = figHair( field, strand ) * ( 0.80 + 0.16 * beard );
		// scalp: cropped hair, thinner at its edge, and the skin under longer hair
		float sc = vShade.y * uWear.z, c1 = figStrand( vRest.x * 60.0, ( vRest.z - vRest.y ) * 9.0 );
		dens = max( dens, figHair( figStep( 0.10, 0.95, sc ) * ( 0.62 + 0.36 * uWear.z ), 0.35 + 0.65 * c1 ) * 0.95 );
		// brows: strands stand up at the nose and sweep outward
		float an = mix( 1.0, 0.16, figStep( 0.012, 0.034, ax ) );
		vec2 pb = vec2( ax, vRest.y - 1.68 ), dir = vec2( cos( an ), sin( an ) );
		float bs = figStrand( dot( pb, vec2( - dir.y, dir.x ) ) * 105.0, dot( pb, dir ) * 14.0 );
		float bw = uWear.w > 0.5 ? 0.72 : 1.0, brow = max( figHair( mask.r * bw, bs ) * 0.92, figStep( 0.12, 0.8, mask.r ) * 0.50 * bw );
		vec3 dark = mix( hair, uPal[ 9 ].rgb, 0.35 );
		col = mix( col, dark * ( 0.45 + 0.9 * strand ), dens );
		col = mix( col, uPal[ 9 ].rgb * ( 0.6 + 0.8 * bs ), brow );
		float hairy = clamp( dens + brow, 0.0, 1.0 );
		figRough = mix( figRough, 0.62, hairy );
		figSoft = 1.0 - 0.75 * hairy;
		{ float hh = strand * 0.0011 * dens; figN = normalize( mix( figN, figBump( figN, hh, hh + dFdx( hh ), hh + dFdy( hh ) ), 0.7 ) ); }
		figAo *= figShelter( vRest );
	}
}
void figEye( inout vec3 col ) {
	vec2 e = vCloth;
	col = texture2D( uEyes, vec2( ( uFace.x + clamp( e.x, 0.004, 0.996 ) ) / uFace.y, e.y ) ).rgb;
	float r = length( e - 0.5 );
	// the white of an eye is a shaded ball in a socket, never paper white
	col *= mix( 1.0, 0.72, figStep( 0.27, 0.46, r ) ) * mix( 0.80, 1.0, figStep( 0.20, 0.30, r ) + ( 1.0 - figStep( 0.0, 0.26, r ) ) );
	float ao = figAo;
	figAo = ao * figShelter( vRest );
	col *= 0.45 + 0.55 * ao;
	figRough = r < 0.28 ? 0.06 : 0.16;
	figF0 = 0.028;
}

// woven or knitted cloth with the folds it was draped into
void figCloth( inout vec3 col, bool trousers ) {
	vec3 n = figN;
	float size = trousers ? 1.42 : 1.28;
	vec4 f = texture( uFolds, vec3( vCloth, vMask ) );
	mat3 tbn = figFrame( n, vCloth );
	vec2 xy = f.xy * 2.0 - 1.0;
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
			float side = sleeve ? 0.0 : figStep( - e, e, abs( p.x ) - mix( 0.182, 0.262, figStep( 1.08, 1.335, p.y ) ) ) * step( p.y, 1.335 );
			float yoke = sleeve ? 0.0 : figStep( - e, e, p.y - ( 1.425 - abs( p.x ) * 0.16 ) );
			float cuff = sleeve ? 1.0 - figStep( - e, e, vRest.y - ( vRest.y > 1.1 ? 1.243 : 0.985 ) ) : 0.0;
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
		float pipe = outer * ( whites ? 0.0 : 1.0 ) * ( 1.0 - figStep( 0.014 - e, 0.014 + e, seam ) );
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
	figAo = vShade.x;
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
	if ( figSoft <= 0.0 ) { RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight ); return; }
	float nl = dot( geometryNormal, directLight.direction );
	vec3 wrap = figKind == 0 ? vec3( 0.32, 0.14, 0.08 ) : vec3( 0.05 );
	vec3 soft = clamp( ( nl + wrap ) / ( ( 1.0 + wrap ) * ( 1.0 + wrap ) ), 0.0, 1.0 );
	reflectedLight.directDiffuse += directLight.color * soft * mix( 0.72 + 0.28 * figAo, 1.0, saturate( nl ) ) * BRDF_Lambert( material.diffuseContribution );
	float s = saturate( nl ), nv = saturate( dot( geometryNormal, geometryViewDir ) );
	if ( s > 0.0 ) {
		vec3 spec = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );
		if ( figKind == 0 ) {
			// skin has a sharp film of oil over a broad sheen
			PhysicalMaterial film = material;
			film.roughness = max( 0.22, material.roughness * 0.55 );
			spec = spec * 0.85 + BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, film ) * 0.22;
		}
		reflectedLight.directSpecular += directLight.color * s * spec;
	}
	// loose fibres catch light at the edge of the figure
	if ( figSheen > 0.0 ) reflectedLight.directDiffuse += directLight.color * figSheen * pow( 1.0 - nv, 4.0 ) * saturate( nl + 0.4 ) * ( 0.25 + 0.75 * material.diffuseContribution );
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
	float s1 = pow( sqrt( max( 0.0, 1.0 - a * a ) ), 90.0 ), s2 = pow( sqrt( max( 0.0, 1.0 - b * b ) ), 26.0 ), lit = figStep( - 0.25, 0.5, nl );
	reflectedLight.directDiffuse += directLight.color * saturate( ( nl + 0.35 ) / 1.6 ) * BRDF_Lambert( material.diffuseContribution );
	reflectedLight.directSpecular += directLight.color * lit * figAo * ( vec3( 0.022 ) * s1 + material.diffuseContribution * 0.32 * s2 );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Hair
`;

function patch(u: FigureUniforms, cards: boolean) {
  return (s: THREE.WebGLProgramParametersWithUniforms): void => {
    Object.assign(s.uniforms, u, { uDetail: detailUniform });
    s.vertexShader = inject(s.vertexShader, '#include <common>', VERT_PARS);
    s.vertexShader = inject(s.vertexShader, '#include <skinnormal_vertex>', /* glsl */`
	vKind = aSurf.xy; vMask = aSurf.w;
	vRest = position; vRestN = normal; vCloth = uv; vShade = aSurf.zw / 255.0;
	#ifdef USE_SKINNING
	vToView = normalMatrix * mat3( skinMatrix );
	#else
	vToView = normalMatrix;
	#endif`);
    s.fragmentShader = inject(s.fragmentShader, '#include <common>', FRAG_PARS);
    s.fragmentShader = inject(s.fragmentShader, '#include <lights_physical_pars_fragment>', cards ? HAIR_LIGHTS : LIGHTS);
    s.fragmentShader = inject(s.fragmentShader, '#include <map_fragment>', /* glsl */`
	// seen from inside, the head is cut off clean at the collar; its shadow is drawn by another material and stays
	if ( uFig.y > 0.5 && vRest.y > 1.49 && abs( vRest.x ) < 0.17 ) discard;
	figKind = int( vKind.x + 0.5 );
	diffuseColor.rgb = uPal[ int( vKind.y + 0.5 ) ].rgb;
	${cards ? /* glsl */`
	{
		vec2 hs = texture2D( uHair, vCloth ).rg;
		// cards seen from afar would thin out as their mip levels blur, so the test loosens with distance
		float far = figStep( 0.0010, 0.0050, length( fwidth( vRest ) ) );
		if ( hs.r < mix( 0.36 + 0.16 * figDither( gl_FragCoord.xy ), 0.26, far ) ) discard;
		figN = normalize( vRestN ); figRough = 0.55; figMetal = 0.0; figF0 = 0.04; figSoft = 0.0; figSheen = 0.0; figAo = vShade.x;
		figT = figFrame( figN, vCloth )[ 1 ];
		if ( int( vKind.y + 0.5 ) == 8 ) {
			// every card is lit as part of one head of hair, not as a leaf of its own
			vec3 bowl = normalize( ( vRest - vec3( 0.0, 1.672, - 0.060 ) ) / vec3( 0.0066, 0.0088, 0.0105 ) );
			if ( ! gl_FrontFacing ) figN = - figN;
			figN = normalize( mix( bowl, figN, 0.28 ) );
			figT = normalize( figT - figN * dot( figT, figN ) + vec3( 0.0, 1e-4, 0.0 ) );
			float fine = figStrand( vCloth.x * 34.0, vCloth.y * 1.5 ) * 0.55 + figStrand( vCloth.x * 96.0 + 0.3, vCloth.y * 2.5 ) * 0.45;
			figN = normalize( figN + cross( figT, figN ) * ( fine - 0.5 ) * 0.5 );
			diffuseColor.rgb *= ( 0.30 + 0.80 * hs.g + 0.55 * fine ) * ( 0.88 + 0.24 * vShade.y ) * mix( 0.42, 1.05, vShade.x );
			figAo *= mix( 1.0, figShelter( vRest ), 0.5 ) * ( 0.65 + 0.35 * fine );
		}
	}` : 'figSurface( diffuseColor.rgb );'}`, 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <roughnessmap_fragment>', 'float roughnessFactor = figRough;', 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <metalnessmap_fragment>', 'float metalnessFactor = figMetal;', 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <normal_fragment_begin>', /* glsl */`
	float faceDirection = gl_FrontFacing ? 1.0 : -1.0;
	vec3 normal = normalize( vToView * figN );
	if ( ! gl_FrontFacing ) { ${cards ? 'if ( int( vKind.y + 0.5 ) != 8 ) normal = - normal;' : 'normal = - normal; figAo *= 0.45;'} }
	vec3 nonPerturbedNormal = normal;`, 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <normal_fragment_maps>', '', 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <lights_physical_fragment>', /* glsl */`
	material.specularColor = vec3( figF0 );
	material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, figMetal );`);
    s.fragmentShader = inject(s.fragmentShader, '#include <aomap_fragment>', /* glsl */`
	reflectedLight.indirectDiffuse *= figAo;
	reflectedLight.indirectSpecular *= figAo * figAo;`);
  };
}

export function makeFigureMaterials(u: FigureUniforms): [THREE.MeshStandardMaterial, THREE.MeshStandardMaterial] {
  const body = new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide, shadowSide: THREE.BackSide }), cards = new THREE.MeshStandardMaterial({ roughness: 0.6, side: THREE.DoubleSide });
  body.name = 'cricketer'; cards.name = 'cricketer-hair';
  patchMaterial(body, 'cricketer', patch(u, false));
  patchMaterial(cards, 'cricketer-hair', patch(u, true));
  return [body, cards];
}
