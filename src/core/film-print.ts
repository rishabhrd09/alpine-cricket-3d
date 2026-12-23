// From scene light to a picture: exposure, a film curve that keeps hues true and lets highlights roll off instead of
// clipping, the grade, halation, glare, grain; and at the very end a sharpening pass that knows where detail already is.
import * as THREE from 'three';
import { LENS_GLSL, Pass } from './film-kit.ts';

const PRINT_VERT = /* glsl */`
in vec3 position;
out vec2 v;
flat out float vSun;
uniform sampler2D tColor, tDepth;
uniform vec4 uSun;                                    // place in the picture, width over height, strength
void main() {
  v = position.xy * 0.5 + 0.5; gl_Position = vec4( position.xy, 0.0, 1.0 );
  // how much of the sun's disc is in the open: eighteen looks at the depth and the brightness round it
  float s = 0.0;
  if ( uSun.w > 0.0 ) for ( int i = 0; i < 18; i ++ ) {
    float r = sqrt( ( float( i ) + 0.5 ) / 18.0 ) * 0.011, a = float( i ) * 2.39996;
    vec2 uv = uSun.xy + vec2( cos( a ) / uSun.z, sin( a ) ) * r;
    if ( uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) continue;
    vec3 c = textureLod( tColor, uv, 0.0 ).rgb;
    s += step( 0.999995, textureLod( tDepth, uv, 0.0 ).r ) * smoothstep( 0.9, 5.0, max( c.r, max( c.g, c.b ) ) );
  }
  vSun = s / 18.0 * uSun.w;
}`;

const PRINT_FRAG = /* glsl */`
in vec2 v;
flat in float vSun;
uniform sampler2D tColor, tGlow, tWide, tRays, tMist, tDepth;
uniform vec2 uReach;                                  // near and far of the lens
uniform vec4 uGrade;                                  // contrast, saturation, vignette, grain
uniform vec4 uAir;                                    // glow, halation, shafts, cinema
uniform vec4 uSun;
uniform vec3 uTint, uLift, uSunColor;
uniform vec4 uCurve;                                  // contrast, shoulder, and the two constants that fix black and white
uniform float uExposure, uSeed, uMistOn;
uniform vec2 uSize;
${LENS_GLSL.replace('uniform vec2 uClip;', 'const vec2 uClip = vec2( 1.0, 2.0 );')}
out highp vec4 o;
float hash( vec3 p ) { p = fract( p * 0.1031 ); p += dot( p, p.zyx + 31.32 ); return fract( ( p.x + p.y ) * p.z ); }
vec3 curve( vec3 x ) { x = max( x, 1e-5 ); vec3 a = pow( x, vec3( uCurve.x ) ); return a / ( pow( x, vec3( uCurve.x * uCurve.y ) ) * uCurve.z + uCurve.w ); }
vec3 film( vec3 c ) {
  // Bent as a whole the colour keeps its hue; bent layer by layer it pales and warms the way emulsion does. Both, mixed.
  float peak = max( c.r, max( c.g, c.b ) );
  vec3 layers = curve( c ), ratio = c / max( peak, 1e-5 );
  float top = curve( vec3( peak ) ).r;
  ratio = mix( ratio, vec3( 1.0 ), smoothstep( 0.5, 1.12, top ) * 0.82 );
  return clamp( mix( ratio * top, layers, 0.55 ), 0.0, 1.0 );
}
void main() {
  vec3 c = max( textureLod( tColor, v, 0.0 ).rgb, 0.0 );
  vec2 q = v - 0.5;
  if ( uMistOn > 0.5 ) { vec4 m = textureLod( tMist, v, 0.0 ); c = c * ( 1.0 - m.a ) + m.rgb; }
  #ifdef GLOW
  vec3 g = textureLod( tGlow, v, 0.0 ).rgb, h = textureLod( tWide, v, 0.0 ).rgb;
  c = mix( c, g, uAir.x );
  // light that went through the emulsion, bounced off its back and came up again: mostly red
  c += vec3( 1.0, 0.3, 0.1 ) * max( luma( h ) - 0.85, 0.0 ) / ( 1.0 + 0.25 * luma( h ) ) * uAir.y;
  #endif
  #ifdef RAYS
  c += textureLod( tRays, v, 0.0 ).rgb * uAir.z;
  #endif
  if ( vSun > 0.001 ) {
    vec2 a = vec2( uSun.z, 1.0 ), s = ( v - uSun.xy ) * a;
    float r = length( s ), th = atan( s.y, s.x );
    // veil over the whole picture, and faint spikes from the blades of the iris
    float spike = pow( abs( cos( th * 3.0 + 0.35 ) ), 60.0 ) + 0.4 * pow( abs( cos( th * 4.0 + 1.1 ) ), 90.0 );
    c += uSunColor * vSun * ( 0.035 / ( 0.06 + r * r * 5.0 ) + spike * 0.05 * exp( - r * 9.0 ) );
    // three pale reflections of the iris on the line through the middle
    vec2 mid = ( vec2( 0.5 ) - uSun.xy ) * a;
    float g1 = length( s - mid * 1.45 ) / 0.050, g2 = length( s - mid * 1.82 ) / 0.105, g3 = length( s - mid * 0.62 ) / 0.028;
    c += vSun * uAir.w * ( vec3( 0.30, 0.62, 0.44 ) * 0.016 * smoothstep( 1.05, 0.9, g1 ) * ( 0.4 + 0.6 * g1 ) + vec3( 0.62, 0.40, 0.24 ) * 0.011 * smoothstep( 1.05, 0.85, g2 ) * ( 0.3 + 0.7 * g2 * g2 ) + vec3( 0.32, 0.42, 0.7 ) * 0.020 * smoothstep( 1.05, 0.85, g3 ) );
  }
  // the corners of a lens get less light
  float m = dot( q * vec2( 1.0, 0.92 ), q * vec2( 1.0, 0.92 ) );
  c *= uExposure * ( 1.0 - uGrade.z * smoothstep( 0.1, 0.5, m * 1.3 ) * 1.5 );
  c = pow( film( c ), vec3( 1.0 / 2.2 ) );
  c = ( c - 0.46 ) * uGrade.x + 0.46;
  float l = dot( c, vec3( 0.299, 0.587, 0.114 ) );
  // colours that are already strong are left alone, so grass never turns to paint
  float sat = max( c.r, max( c.g, c.b ) ) - min( c.r, min( c.g, c.b ) );
  c = mix( vec3( l ), c, 1.0 + ( uGrade.y - 1.0 ) * ( 1.0 - 0.75 * smoothstep( 0.15, 0.6, sat ) ) );
  c = c * uTint + uLift * ( 1.0 - smoothstep( 0.0, 0.5, l ) );
  // grain sits in the middle tones and is finer than a pixel at 4K; the last half step hides banding in the sky
  vec2 cell = floor( gl_FragCoord.xy * min( 1.0, 1300.0 / uSize.y ) );
  float n = hash( vec3( cell, uSeed * 61.0 ) ) + hash( vec3( cell + 7.0, uSeed * 37.0 + 3.0 ) ) - 1.0;
  c += n * uGrade.w * ( 0.35 + 0.65 * smoothstep( 0.0, 0.3, l ) * smoothstep( 1.0, 0.55, l ) );
  c += ( hash( vec3( gl_FragCoord.xy, uSeed * 23.0 ) ) - 0.5 ) / 255.0;
  // how much sharpening this pixel can take: none in the haze, where it would only draw lines round every tree
  float z = uReach.x * uReach.y / ( uReach.y - textureLod( tDepth, v, 0.0 ).r * ( uReach.y - uReach.x ) );
  o = vec4( clamp( c, 0.0, 1.0 ), 1.0 - smoothstep( 70.0, 190.0, z ) );
}`;

/** Constants of the curve that puts mid grey at `out` and `white` times mid white at display white. */
function solve(a: number, d: number, white: number, grey: number, out: number): [number, number] {
  const den = (white ** (a * d) - grey ** (a * d)) * out;
  return [(-(grey ** a) + white ** a * out) / den, (white ** (a * d) * grey ** a - white ** a * grey ** (a * d) * out) / den];
}

export interface PrintOptions { mist: THREE.Texture; glow: THREE.Texture | null; wide: THREE.Texture | null; rays: boolean }
export class Print {
  readonly pass: Pass;
  constructor(depth: THREE.Texture, clip: THREE.Vector2, o: PrintOptions) {
    const a = 1.5, d = 0.96, [b, c] = solve(a, d, 16, 0.18, 0.226), defines: Record<string, number> = {};
    if (o.glow) defines.GLOW = 1;
    if (o.rays) defines.RAYS = 1;
    this.pass = new Pass('film-print', PRINT_FRAG, {
      tColor: { value: null }, tDepth: { value: depth }, tGlow: { value: o.glow }, tWide: { value: o.wide }, tRays: { value: null }, tMist: { value: o.mist }, uMistOn: { value: 0 },
      uGrade: { value: new THREE.Vector4(1, 1, 0, 0) }, uAir: { value: new THREE.Vector4() }, uSun: { value: new THREE.Vector4(0, 0, 1, 0) }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uLift: { value: new THREE.Vector3() },
      uSunColor: { value: new THREE.Color(1, 0.8, 0.6) }, uCurve: { value: new THREE.Vector4(a, d, b, c) }, uExposure: { value: 1 }, uSeed: { value: 0 }, uSize: { value: new THREE.Vector2(1, 1) }, uReach: { value: clip },
    }, { vertex: PRINT_VERT, defines });
  }
  dispose(): void { this.pass.dispose(); }
}

// Sharpening after AMD's contrast-adaptive idea: soft places get more, edges that are already hard get none. When the
// picture was drawn smaller than the canvas it is enlarged here with a bicubic filter first.
const FINISH_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tColor;
uniform vec4 uFrom;                                   // size of the picture and its inverse
uniform float uSharp;
out highp vec4 o;
vec3 at( vec2 uv ) { return textureLod( tColor, uv, 0.0 ).rgb; }
#ifdef ENLARGE
vec3 body( vec2 uv ) {
  vec2 p = uv * uFrom.xy, c = floor( p - 0.5 ) + 0.5, f = p - c, f2 = f * f, f3 = f2 * f;
  vec2 w0 = f2 - 0.5 * ( f3 + f ), w1 = 1.5 * f3 - 2.5 * f2 + 1.0, w3 = 0.5 * ( f3 - f2 ), w2 = 1.0 - w0 - w1 - w3, w12 = w1 + w2;
  vec2 a = ( c - 1.0 ) * uFrom.zw, b = ( c + w2 / w12 ) * uFrom.zw, d = ( c + 2.0 ) * uFrom.zw;
  vec4 s = vec4( at( vec2( b.x, a.y ) ), 1.0 ) * w12.x * w0.y + vec4( at( vec2( a.x, b.y ) ), 1.0 ) * w0.x * w12.y + vec4( at( b ), 1.0 ) * w12.x * w12.y
    + vec4( at( vec2( d.x, b.y ) ), 1.0 ) * w3.x * w12.y + vec4( at( vec2( b.x, d.y ) ), 1.0 ) * w12.x * w3.y;
  return s.rgb / s.a;
}
#else
vec3 body( vec2 uv ) { return at( uv ); }
#endif
void main() {
  vec2 p = uFrom.zw;
  vec3 e = body( v ), b = at( v - vec2( 0.0, p.y ) ), h = at( v + vec2( 0.0, p.y ) ), d = at( v - vec2( p.x, 0.0 ) ), f = at( v + vec2( p.x, 0.0 ) );
  vec3 lo = min( e, min( min( b, h ), min( d, f ) ) ), hi = max( e, max( max( b, h ), max( d, f ) ) );
  vec3 amp = sqrt( clamp( min( lo, 1.0 - hi ) / max( hi, 1e-4 ), 0.0, 1.0 ) );
  float w = - amp.g * mix( 0.125, 0.2, uSharp ) * step( 0.001, uSharp ) * textureLod( tColor, v, 0.0 ).a;
  vec3 c = ( ( b + h + d + f ) * w + e ) / ( 1.0 + 4.0 * w );
  // never past what is there: a halo is the mark of a cheap picture
  vec3 room = ( hi - lo ) * 0.05;
  o = vec4( clamp( c, lo - room, hi + room ), 1.0 );
}`;

export class Finish {
  readonly plain: Pass; readonly larger: Pass;
  constructor() {
    const u = { tColor: { value: null }, uFrom: { value: new THREE.Vector4() }, uSharp: { value: 0.4 } };
    this.plain = new Pass('film-finish', FINISH_FRAG, u);
    this.larger = new Pass('film-finish-larger', FINISH_FRAG, u, { defines: { ENLARGE: 1 } });
  }
  render(r: THREE.WebGLRenderer, color: THREE.Texture, w: number, h: number, sharp: number, enlarge: boolean): void {
    const u = this.plain.u;
    u.tColor.value = color; (u.uFrom.value as THREE.Vector4).set(w, h, 1 / w, 1 / h); u.uSharp.value = sharp;
    (enlarge ? this.larger : this.plain).draw(r, null);
  }
  dispose(): void { this.plain.dispose(); this.larger.dispose(); }
}
