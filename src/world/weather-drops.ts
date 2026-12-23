// Rain and snow in the air, and what rain does where it lands. Everything falls on the graphics card: a cloud of seeds
// is folded into a box in front of the lens, so there is always weather in the picture and never more than one draw.
import * as THREE from 'three';
import { ATMO_GLSL, atmoUniform } from '../core/shading.ts';
import type { Film } from '../core/film.ts';
import { FIELD, LAKE, SITE } from './site-plan.ts';

const LAMP_GLSL = /* glsl */`
uniform vec3 uMast[ 4 ];
// light a drop throws at the lens: sky from all round, sun and lamps mostly when they are behind it
vec3 dropLight( vec3 p, vec3 way, float forward ) {
  float mu = max( dot( way, acSunDir ), 0.0 );
  vec3 c = uAtmo[ 2 ].xyz * 0.95 + uAtmo[ 3 ].xyz * uAtmo[ 3 ].w * forward * 1.4 * pow( mu, 9.0 );
  if ( acFlood > 0.02 ) for ( int i = 0; i < 4; i ++ ) {
    vec3 l = uMast[ i ] - p; float d2 = dot( l, l ), m = max( dot( way, l ) / sqrt( d2 ), 0.0 );
    // the lamps are aimed at the middle: a drop high above the bank behind them stays dark
    c += vec3( 0.95, 0.98, 1.06 ) * acFlood * ( 5200.0 / ( d2 + 900.0 ) + 260.0 / ( d2 + 40.0 ) ) * ( 0.06 + forward * 0.9 * pow( m, 14.0 ) ) * smoothstep( 46.0, 34.0, p.y );
  }
  return c;
}`;

const FALL_VERT = /* glsl */`
attribute vec4 aSeed;
uniform vec3 uCentre;
uniform vec4 uFall;                                   // speed of the air x, z, speed of the fall, exposure
uniform vec4 uDrop;                                   // snow 0..1, half width, opacity, pixels per metre at one metre
uniform float uSize;
uniform sampler2D tHaze;
uniform vec4 uLens;                                   // focus, spot at infinity in pixels, share of the light behind that is caught, height in pixels
varying vec2 vQ;
varying vec4 vC;
varying vec3 vKind;                                   // how far out of focus; above zero: a patch of the far veil, and which; its streaks
${ATMO_GLSL}${LAMP_GLSL}
void main() {
  // some of it close to the lens, most round the subject, and a far sheet that stands for all the rest
  float snow = uDrop.x, pick = fract( aSeed.w * 3.17 ), sheet = step( 0.66, pick ), close = step( pick, 0.3 ), wob = aSeed.w * 6.2832;
  vec3 box = vec3( uSize, uSize * 0.7, uSize ) * ( close > 0.5 ? 0.36 : mix( 1.0, 3.2, sheet ) );
  // rain beyond the reach of the eye is no longer drops, only a veil that moves: a few large patches of faint streaks
  float veil = ( 1.0 - snow ) * step( fract( aSeed.w * 41.3 ), VEIL );
  if ( veil > 0.5 ) { sheet = 1.0; close = 0.0; box = vec3( 78.0, 26.0, 78.0 ); }
  float own = 0.82 + 0.36 * fract( aSeed.w * 7.31 );
  vec3 vel = vec3( uFall.x, - uFall.z, uFall.y ) * own;
  vec3 p = aSeed.xyz * box + vel * acTime;
  // flakes rock from side to side as they sink
  p.xz += snow * vec2( sin( acTime * ( 1.1 + aSeed.w ) + wob ), cos( acTime * ( 0.9 + aSeed.w * 0.7 ) + wob * 2.0 ) ) * 0.28;
  // at night a fifth of it falls round the heads of the masts, where it is seen best
  vec3 mid = close > 0.5 ? mix( cameraPosition, uCentre, 0.36 ) : uCentre; float lamp = step( 0.02, acFlood ) * step( fract( aSeed.w * 5.71 ), 0.24 ) * ( 1.0 - close ) * ( 1.0 - veil );
  if ( lamp > 0.5 ) { int k = int( aSeed.w * 97.0 ) % 4; mid = uMast[ k ] - vec3( 0.0, 5.0, 0.0 ); box = vec3( 34.0, 26.0, 34.0 ); sheet = 1.0; p = aSeed.xyz * box + vel * acTime; }
  p = mod( p - mid + box * 0.5, box ) + mid - box * 0.5;
  vec3 eye = p - cameraPosition; float far = length( eye ); vec3 way = eye / max( far, 1e-3 );
  vec3 v = ( viewMatrix * vec4( p, 1.0 ) ).xyz, along = ( viewMatrix * vec4( vel, 0.0 ) ).xyz * uFall.w * mix( 1.0, 2.4, sheet * snow );
  vec3 side = normalize( cross( along, v ) );
  float near = max( - v.z, 0.1 ), real = uDrop.y * mix( 1.0, 1.5, sheet ) * ( 0.7 + 0.6 * fract( aSeed.w * 13.7 ) ), least = near / uDrop.w * mix( 0.8, 1.25, snow );
  // out of focus a drop is a wide pale streak, and one that hangs before a lamp a glowing disc
  float spot = min( abs( uLens.y * ( - v.z - uLens.x ) / max( - v.z, 0.12 ) ), uLens.w * 0.035 ) * near / uDrop.w;
  float sharp = max( real, least ), w = sharp + spot, lens = 2.0 * uDrop.w / uLens.w;
  // a streak thinner than a pixel is as much fainter, and one out of focus dissolves; flakes may cheat a little, they are
  // what one looks at
  float fade = snow > 0.5 ? min( 1.0, real / sharp + 0.22 ) * max( pow( sharp / w, 0.85 ), 0.1 ) : ( real / sharp + 0.012 ) * sharp * sharp / ( w * w );
  vKind = vec3( smoothstep( 1.0, 3.0, w / sharp ), veil * ( 1.0 + aSeed.w * 90.0 ), clamp( 2.6 * uDrop.w / near / 2.4, 12.0, 260.0 ) );
  vec2 c = position.xy;
  if ( snow > 0.5 ) v += vec3( c * w, 0.0 );
  else if ( veil > 0.5 ) v += side * c.x * 2.6 + normalize( along ) * c.y * 4.6;
  else v += side * c.x * w + along * c.y * 0.5 + normalize( along ) * c.y * spot;
  gl_Position = projectionMatrix * vec4( v, 1.0 );
  vQ = c;
  float edge = smoothstep( 0.5, 0.36, abs( p.y - mid.y ) / box.y ) 
    * smoothstep( 0.4, 1.2, far / ( lens * mix( 1.0, 0.3, snow ) ) );   // a long lens would make a bar of a drop right before it
  vec3 light = dropLight( p, way, mix( 1.0, 0.45, snow ) );
  // a drop is a tiny fisheye lens: it shows the light behind it, gathered from far around, so it flares up before a lamp
  if ( uLens.z > 0.0 ) {
    vec4 s = projectionMatrix * vec4( v, 1.0 );
    vec3 h = textureLod( tHaze, clamp( s.xy / s.w * 0.5 + 0.5, 0.0, 1.0 ), 0.0 ).rgb;
    // this light has last frame's rain in it: the gain stays small enough never to feed on itself
    light = light * 0.8 + min( h, 2.0 ) * ( snow > 0.5 ? uLens.z : veil > 0.5 ? 0.35 : 0.6 + acFlood * 12.0 * min( dot( h, vec3( 0.21, 0.72, 0.07 ) ), 0.3 ) );
  }
  vC = vec4( min( light, vec3( 3.0 ) ), veil > 0.5 ? 0.024 * uDrop.z * edge * smoothstep( 12.0, 26.0, far ) : min( uDrop.z * fade, 0.8 ) * edge );
}`;
const FALL_FRAG = /* glsl */`
varying vec2 vQ;
varying vec4 vC;
varying vec3 vKind;
uniform vec4 uDrop;
${ATMO_GLSL}
void main() {
  float r = dot( vQ, vQ ), a;
  if ( vKind.y > 0.0 ) {
    float t = acTime * 1.7 + vKind.y;
    a = smoothstep( 1.0, 0.0, vQ.x * vQ.x ) * smoothstep( 1.0, 0.2, abs( vQ.y ) );
    // threads two or three pixels wide whatever the lens, on a breath of grey
    a *= 0.55 + 0.9 * smoothstep( 0.40, 0.95, acNoise( vec2( vQ.x * vKind.z + vKind.y * 7.0, vQ.y * 5.0 + t * 2.2 ) ) );
  } else {
    // in focus a line of light or a soft flake, out of focus a disc that is a little brighter at the rim
    a = uDrop.x > 0.5 ? smoothstep( 1.0, 0.25, r ) : ( 1.0 - vQ.x * vQ.x ) * smoothstep( 1.0, 0.3, abs( vQ.y ) );
    a = mix( a, smoothstep( 1.0, 0.86, r ) * ( 0.7 + 0.45 * r ), vKind.x * 0.85 );
  }
  gl_FragColor = vec4( vC.rgb, vC.a * a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const RING_VERT = /* glsl */`
attribute vec4 aSeed;
uniform vec3 uSpot;
uniform float uSize, uShare;
varying vec2 vQ;
varying vec3 vC;
varying vec3 vA;                                      // age, strength, ring or splash
${ATMO_GLSL}
void main() {
  float wet = step( aSeed.w, 0.7 ), life = mix( 0.22, 1.25, wet ) * ( 0.8 + 0.4 * fract( aSeed.w * 9.7 ) ), t = acTime / life + aSeed.x * 17.0, turn = floor( t ), age = fract( t );
  vec2 cell = fract( vec2( acHash( vec2( turn * 0.37 + aSeed.y * 91.0, aSeed.z * 57.0 ) ), acHash( vec2( aSeed.z * 83.0, turn * 0.53 + aSeed.y * 29.0 ) ) ) );
  vec2 box = vec2( uSize * mix( 0.36, 1.0, wet ) );
  vec2 q = mod( cell * box - uSpot.xz + box * 0.5, box ) + uSpot.xz - box * 0.5;
  float r = wet > 0.5 ? 0.03 + 0.17 * age : 0.012 + 0.02 * age;
  vec3 p = vec3( q.x, wet > 0.5 ? ${(LAKE.y + 0.035).toFixed(3)} : 0.014, q.y );
  vec2 e = ( q - vec2( ${FIELD.cx.toFixed(2)}, 0.0 ) ) / vec2( ${(FIELD.rx + 2).toFixed(1)}, ${(FIELD.rz + 2).toFixed(1)} );
  float on = wet > 0.5 ? step( 1.0, dot( e, e ) ) : step( dot( e, e ), 1.0 );
  p.xz += position.xy * r;
  vec3 eye = p - cameraPosition; float far = length( eye );
  gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
  vQ = position.xy;
  vA = vec3( age, on * uShare * smoothstep( uSize * 1.1, uSize * 0.45, far ) * ( 1.0 - age ), wet );
  vC = uAtmo[ 2 ].xyz + vec3( 0.55 ) * acFlood * wet;
}`;
const RING_FRAG = /* glsl */`
varying vec2 vQ;
varying vec3 vC;
varying vec3 vA;
void main() {
  float r = length( vQ );
  // the lit side of a ripple shows the sky, the other side the dark of the water
  float ring = exp( - pow( ( r - 0.82 ) * 9.0, 2.0 ) ) + 0.5 * exp( - pow( ( r - 0.48 ) * 9.0, 2.0 ) ), lit = 0.5 + 0.5 * vQ.y / max( r, 0.01 );
  vec4 c = vA.z > 0.5 ? vec4( vC * mix( 0.25, 1.25, lit ), ring * 0.55 ) : vec4( vC * 1.1, smoothstep( 1.0, 0.0, r ) * 0.6 );
  gl_FragColor = vec4( c.rgb, c.a * vA.y );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const quad = (): THREE.InstancedBufferGeometry => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};
export function seeds(n: number, seed: number): THREE.InstancedBufferAttribute {
  const a = new Float32Array(n * 4); let s = seed >>> 0;
  for (let i = 0; i < a.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; a[i] = s / 4294967296; }
  return new THREE.InstancedBufferAttribute(a, 4);
}

const _way = new THREE.Vector3();

export class Falling {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly n: number; private readonly flakes: number;
  constructor(n: number, flakes: number) {
    this.n = n; this.flakes = Math.min(n, flakes);
    const g = quad(); g.setAttribute('aSeed', seeds(n, 0x51f15e));
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      name: 'weather-falling', defines: { VEIL: (320 / n).toFixed(5) }, vertexShader: FALL_VERT, fragmentShader: FALL_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uAtmo: atmoUniform, uMast: { value: SITE.masts.map((m) => new THREE.Vector3(m.x, SITE.mastHeight, m.z)) }, uCentre: { value: new THREE.Vector3() }, uFall: { value: new THREE.Vector4() }, uDrop: { value: new THREE.Vector4() }, uSize: { value: 22 }, tHaze: { value: null }, uLens: { value: new THREE.Vector4(20, 0, 0, 540) } },
    }));
    this.mesh.name = 'weather-falling'; this.mesh.frustumCulled = false; this.mesh.visible = false;
  }
  /** `lines` is the height of the picture in pixels; wind in metres a second. */
  aim(camera: THREE.PerspectiveCamera, lines: number, snow: boolean, amount: number, wx: number, wz: number, film: Film | null): void {
    const u = this.mesh.material.uniforms, lens = 1 / Math.tan((camera.fov * Math.PI) / 360), box = 22, ahead = Math.min(46, box * 0.42 * lens * 0.6);
    (u.uLens.value as THREE.Vector4).set(film?.lens.at ?? 20, (film?.lens.spot ?? 0) * lines, !film ? 0 : snow ? 0.35 : 1, lines);
    if (film) u.tHaze.value = film.haze;
    this.mesh.visible = amount > 0.01;
    this.mesh.geometry.instanceCount = Math.round((snow ? this.flakes : this.n) * Math.min(1, 0.25 + 0.75 * amount));
    _way.set(0, 0, -1).transformDirection(camera.matrixWorld);
    (u.uCentre.value as THREE.Vector3).copy(camera.position).addScaledVector(_way, ahead);
    if (snow) { (u.uFall.value as THREE.Vector4).set(wx * 0.8, wz * 0.8, 1.05, 0); (u.uDrop.value as THREE.Vector4).set(1, 0.0085, 0.85 * Math.min(1, amount * 1.6), lines * lens * 0.5); }
    else { (u.uFall.value as THREE.Vector4).set(wx * 0.55, wz * 0.55, 4.6, 1 / 50); (u.uDrop.value as THREE.Vector4).set(0, 0.00042, 1.7 * Math.min(1, amount * 1.6), lines * lens * 0.5); }
  }
  dispose(): void { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}

/** Rings on the lake and tiny splashes on the outfield. */
export class Landing {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  constructor(n: number) {
    const g = quad(); g.setAttribute('aSeed', seeds(n, 0x2b7e15));
    g.instanceCount = n;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      name: 'weather-landing', vertexShader: RING_VERT, fragmentShader: RING_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uAtmo: atmoUniform, uSpot: { value: new THREE.Vector3() }, uSize: { value: 40 }, uShare: { value: 0 } },
    }));
    this.mesh.name = 'weather-landing'; this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = -1;
  }
  aim(camera: THREE.PerspectiveCamera, amount: number): void {
    const u = this.mesh.material.uniforms;
    _way.set(0, 0, -1).transformDirection(camera.matrixWorld);
    this.mesh.visible = amount > 0.02 && camera.position.y < 24 && _way.y < 0.35;
    if (!this.mesh.visible) return;
    const size = u.uSize.value as number, k = size * 0.42 / Math.max(0.2, Math.hypot(_way.x, _way.z));
    (u.uSpot.value as THREE.Vector3).set(camera.position.x + _way.x * k, 0, camera.position.z + _way.z * k);
    u.uShare.value = amount;
  }
  dispose(): void { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
