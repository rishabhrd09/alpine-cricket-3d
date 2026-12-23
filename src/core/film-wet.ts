// Rain on level things. Paving, planks, table tops and roads that are wet mirror what stands behind them, more so the
// flatter one looks along them: puddles sharply, the rest as long broken streaks. Found in the picture itself, so no
// material has to know about it; grass only gets a sheen and the lake keeps the reflection it already has.
import * as THREE from 'three';
import { ATMO_GLSL, atmoUniform } from './shading.ts';
import { LENS_GLSL, Pass } from './film-kit.ts';

const WET_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tColor, tDepth, tGlow;
uniform mat4 uFar, uNear;                             // picture to a direction from the eye, and a place seen from the eye back to the picture
uniform vec3 uEye;
uniform vec4 uSize;
uniform vec2 uWet;                                    // amount, level of the lake
${ATMO_GLSL}${LENS_GLSL}
out highp vec4 o;
vec3 ahead;
vec3 place( vec2 uv ) { vec4 f = uFar * vec4( uv * 2.0 - 1.0, 1.0, 1.0 ); vec3 w = f.xyz / f.w; return w * ( eyeZ( textureLod( tDepth, uv, 0.0 ).r ) / dot( w, ahead ) ); }
void main() {
  vec3 c = textureLod( tColor, v, 0.0 ).rgb;
  o = vec4( c, 1.0 );
  float d = textureLod( tDepth, v, 0.0 ).r;
  if ( d > 0.99999 ) return;
  vec4 f = uFar * vec4( 0.0, 0.0, 1.0, 1.0 ); ahead = normalize( f.xyz / f.w );
  vec3 p = place( v ), w = p + uEye;
  float far = length( p );
  if ( far > 140.0 || w.y < uWet.y + 0.3 || p.y > - 0.05 ) return;
  // which way the surface faces, from the closer neighbour on either side
  vec2 px = uSize.zw;
  vec3 r = place( v + vec2( px.x, 0.0 ) ) - p, l = p - place( v - vec2( px.x, 0.0 ) ), t = place( v + vec2( 0.0, px.y ) ) - p, b = p - place( v - vec2( 0.0, px.y ) );
  vec3 n = normalize( cross( dot( r, r ) < dot( l, l ) ? r : l, dot( t, t ) < dot( b, b ) ? t : b ) );
  float level = smoothstep( 0.93, 0.985, abs( n.y ) );
  if ( level < 0.01 ) return;
  float grass = smoothstep( 1.02, 1.22, c.g / max( c.r, 1e-4 ) ) * smoothstep( 1.05, 1.3, c.g / max( c.b, 1e-4 ) );
  float puddle = smoothstep( 0.52, 0.66, acNoise( w.xz * 0.55 ) * 0.6 + acNoise( w.xz * 1.9 + 7.0 ) * 0.4 ) * ( 1.0 - grass );
  // the strip in the middle was under covers: damp clay, dark, with hardly a shine on it
  float strip = smoothstep( 1.8, 1.5, abs( w.z ) ) * smoothstep( 12.6, 11.8, abs( w.x - 10.06 ) );
  puddle *= 1.0 - strip;
  // the film of water lies over the grain of the stone; drops keep it moving
  float ruffle = mix( 0.045, 0.006, puddle ) * ( 1.0 + 2.0 * grass ), fine = 1.0 - smoothstep( 0.012, 0.07, length( fwidth( w.xz ) ) );
  vec2 g = vec2( acNoise( w.xz * 23.0 ) - acNoise( w.xz * 23.0 + vec2( 0.7, 0.0 ) ), acNoise( w.xz * 23.0 + 3.0 ) - acNoise( w.xz * 23.0 + vec2( 3.0, 3.7 ) ) );
  g = mix( vec2( acNoise( w.xz * 5.0 ) - acNoise( w.xz * 5.0 + vec2( 0.8, 0.0 ) ), acNoise( w.xz * 5.0 + 3.0 ) - acNoise( w.xz * 5.0 + vec2( 3.0, 3.8 ) ) ) * 0.7, g, fine );
  g += 0.35 * fine * vec2( sin( w.x * 41.0 + acTime * 9.0 ), cos( w.z * 37.0 - acTime * 8.0 ) ) * puddle;
  vec3 up = normalize( vec3( g.x * ruffle * 2.2, 1.0, g.y * ruffle * 2.2 ) ), way = p / far, ray = reflect( way, up );
  ray.y = max( ray.y, 0.01 ); ray = normalize( ray );
  float facing = max( - dot( way, up ), 0.0 ), mirror = 0.02 + 0.98 * pow( 1.0 - facing, 5.0 );
  // walk along the reflected ray until it goes behind something
  vec3 hit = vec3( 0.0 ); float found = 0.0, s = 0.12 + far * 0.012, last = 0.0;
  vec2 uv = v;
  for ( int i = 0; i < STEPS; i ++ ) {
    vec4 q = uNear * vec4( p + ray * s, 1.0 );
    uv = q.xy / q.w * 0.5 + 0.5;
    if ( q.w <= 0.0 || uv.x < 0.0 || uv.x > 1.0 || uv.y > 1.0 || uv.y < 0.0 ) break;
    float z = eyeZ( textureLod( tDepth, uv, 0.0 ).r );
    if ( q.w > z + 0.02 && q.w - z < ( s - last ) * 1.6 + 0.25 ) {
      float a = last, e = s;
      for ( int k = 0; k < 4; k ++ ) { float m = ( a + e ) * 0.5; q = uNear * vec4( p + ray * m, 1.0 ); uv = q.xy / q.w * 0.5 + 0.5; if ( q.w > eyeZ( textureLod( tDepth, uv, 0.0 ).r ) ) e = m; else a = m; }
      found = 1.0; break;
    }
    last = s; s *= GROW;
  }
  // nothing in the way: the sky, or whatever is seen where the ray leaves
  vec2 edge = smoothstep( vec2( 0.0 ), vec2( 0.06, 0.04 ), uv ) * smoothstep( vec2( 1.0 ), vec2( 0.94, 0.96 ), uv );
  float in1 = edge.x * edge.y;
  vec3 soft = textureLod( tGlow, clamp( uv, 0.0, 1.0 ), 0.0 ).rgb, sharp = textureLod( tColor, clamp( uv, 0.0, 1.0 ), 0.0 ).rgb;
  vec3 seen = mix( uAtmo[ 2 ].xyz * 0.8, mix( soft, sharp, puddle * mix( 0.35, 0.75, fine ) ), in1 * max( found, step( 0.25, in1 ) ) );
  float k = mirror * mix( 0.62, 0.95, puddle ) * mix( 1.0, 0.16, max( grass, strip * 0.9 ) ) * level * uWet.x * smoothstep( 140.0, 70.0, far );
  // wet stone is darker, because less of what enters it comes out again
  c *= 1.0 - 0.34 * uWet.x * level * ( 1.0 - 0.7 * grass );
  o = vec4( mix( c, min( seen, 40.0 ), k ), 1.0 );
}`;

export class Wet {
  private readonly pass: Pass;
  constructor(depth: THREE.Texture, glow: THREE.Texture, clip: THREE.Vector2, steps: number) {
    this.pass = new Pass('film-wet', WET_FRAG, {
      tColor: { value: null }, tDepth: { value: depth }, tGlow: { value: glow }, uFar: { value: new THREE.Matrix4() }, uNear: { value: new THREE.Matrix4() }, uEye: { value: new THREE.Vector3() },
      uSize: { value: new THREE.Vector4() }, uWet: { value: new THREE.Vector2() }, uAtmo: atmoUniform, uClip: { value: clip },
    }, { defines: { STEPS: steps, GROW: (120 ** (1 / steps)).toFixed(4) } });
  }
  setSize(w: number, h: number): void { (this.pass.u.uSize.value as THREE.Vector4).set(w, h, 1 / w, 1 / h); }
  render(r: THREE.WebGLRenderer, color: THREE.Texture, out: THREE.WebGLRenderTarget, camera: THREE.PerspectiveCamera, amount: number, lake: number): void {
    const u = this.pass.u, m = _m.copy(camera.matrixWorld).setPosition(0, 0, 0);
    (u.uFar.value as THREE.Matrix4).copy(m).multiply(camera.projectionMatrixInverse);
    (u.uNear.value as THREE.Matrix4).copy(m).invert().premultiply(camera.projectionMatrix);
    (u.uEye.value as THREE.Vector3).setFromMatrixPosition(camera.matrixWorld);
    (u.uWet.value as THREE.Vector2).set(amount, lake);
    u.tColor.value = color;
    this.pass.draw(r, out);
  }
  dispose(): void { this.pass.dispose(); }
}
const _m = new THREE.Matrix4();
