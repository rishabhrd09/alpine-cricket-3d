// Mist with a floor and a ceiling: a band of drifting cloud marched at half size through the depth of the picture, so it
// lies behind the near trees and in front of the far ones and thins out against the slope it touches.
import * as THREE from 'three';
import { ATMO_GLSL, atmoUniform } from './shading.ts';
import { LENS_GLSL, Pass, makeTarget } from './film-kit.ts';

export interface Mist {
  /** 0 is none */
  amount: number;
  /** metres above the outfield between which it hangs */
  base: number; top: number;
  /** how much of the band is filled, 0..1 */
  cover: number;
}

const MIST_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tDepth;
uniform mat4 uFar;                                    // picture to a place on the far side, seen from the eye
uniform vec3 uEye, uAhead;
uniform vec4 uMist;
uniform float uSeed;
${ATMO_GLSL}${LENS_GLSL}
out highp vec4 o;
float thick( vec3 p ) {
  float h = ( p.y - uMist.y ) / ( uMist.z - uMist.y );
  if ( h <= 0.0 || h >= 1.0 ) return 0.0;
  vec2 q = p.xz + acWind.xy * acTime * 1.6;
  float n = acNoise( q * 0.0042 + p.y * 0.004 ) * 0.55 + acNoise( q * 0.011 - p.y * 0.012 + 7.0 ) * 0.3 + acNoise( q * 0.03 + p.y * 0.03 + 3.0 ) * 0.15;
  float edge = smoothstep( 0.0, 0.22, h ) * ( 1.0 - smoothstep( 0.4, 1.0, h ) );
  return smoothstep( 1.0 - uMist.w, 1.35 - uMist.w, n * ( 0.5 + 0.7 * edge ) + 0.12 ) * edge;
}
void main() {
  float d = textureLod( tDepth, v, 0.0 ).r;
  vec4 f = uFar * vec4( v * 2.0 - 1.0, 1.0, 1.0 );
  vec3 way = normalize( f.xyz / f.w );
  float reach = d > 0.999995 ? 4200.0 : min( 4200.0, eyeZ( d ) / max( dot( way, uAhead ), 0.05 ) );
  // only the part of the ray that is inside the band
  float a = ( uMist.y - uEye.y ) / ( abs( way.y ) < 1e-4 ? 1e-4 : way.y ), b = ( uMist.z - uEye.y ) / ( abs( way.y ) < 1e-4 ? 1e-4 : way.y );
  float t0 = max( 90.0, min( a, b ) ), t1 = min( reach, max( a, b ) );
  if ( t1 <= t0 ) { o = vec4( 0.0 ); return; }
  float n = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) + uSeed ) ), od = 0.0, ratio = pow( t1 / t0, 1.0 / float( STEPS ) ), t = t0, dist = 0.0;
  for ( int i = 0; i < STEPS; i ++ ) {
    float next = t * ratio, at = mix( t, next, n ), k = thick( uEye + way * at ) * ( next - t );
    od += k; dist += k * at; t = next;
  }
  float mu = max( dot( way, acSunDir ), 0.0 ), alpha = ( 1.0 - exp( - od * 0.0052 * uMist.x ) ) * 0.93;
  vec3 c = mix( uAtmo[ 2 ].xyz * 1.04, uAtmo[ 3 ].xyz, clamp( pow( mu, uAtmo[ 2 ].w ) * uAtmo[ 3 ].w, 0.0, 1.0 ) );
  o = vec4( c * alpha, alpha );
}`;

export class MistLayer {
  readonly target = makeTarget('mist');
  private readonly pass: Pass;
  constructor(depth: THREE.Texture, clip: THREE.Vector2, steps: number) {
    this.pass = new Pass('film-mist', MIST_FRAG, {
      tDepth: { value: depth }, uFar: { value: new THREE.Matrix4() }, uEye: { value: new THREE.Vector3() }, uAhead: { value: new THREE.Vector3() }, uMist: { value: new THREE.Vector4() }, uSeed: { value: 0 }, uAtmo: atmoUniform, uClip: { value: clip },
    }, { defines: { STEPS: steps } });
  }
  setSize(w: number, h: number): void { this.target.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1)); }
  render(r: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, m: Mist, seed: number): void {
    const u = this.pass.u;
    // the way out through each pixel, with the eye at the origin
    (u.uFar.value as THREE.Matrix4).copy(camera.matrixWorld).setPosition(0, 0, 0).multiply(camera.projectionMatrixInverse);
    (u.uEye.value as THREE.Vector3).setFromMatrixPosition(camera.matrixWorld);
    (u.uAhead.value as THREE.Vector3).set(0, 0, -1).transformDirection(camera.matrixWorld);
    (u.uMist.value as THREE.Vector4).set(m.amount, m.base, m.top, m.cover);
    u.uSeed.value = seed;
    this.pass.draw(r, this.target);
  }
  dispose(): void { this.target.dispose(); this.pass.dispose(); }
}
