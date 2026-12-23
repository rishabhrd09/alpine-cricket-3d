// The sky: an analytic clear-sky gradient with sun disc and aureole, a volumetric cloud deck ray-marched once per
// time of day into a hemisphere map (so it costs one texture read per pixel afterwards), high cirrus, stars and moon.
import * as THREE from 'three';
import { ATMO_GLSL, atmoUniform } from '../core/shading.ts';
import type { QualityPreset } from '../core/quality.ts';

export interface SkyLook {
  zenith: THREE.Color;
  mid: THREE.Color;
  horizon: THREE.Color;
  /** warm band low in the sky on the sun's side */
  band: THREE.Color;
  bandPower: number;
  sunColor: THREE.Color;
  sunDisc: number;
  aureole: number;
  /** cloud cover 0..1, density, base-colour, lit colour, deck softness */
  cover: number;
  density: number;
  cloudLit: THREE.Color;
  cloudShade: THREE.Color;
  cirrus: number;
  stars: number;
}

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = ( modelMatrix * vec4( position, 0.0 ) ).xyz;
  vec4 p = projectionMatrix * mat4( mat3( viewMatrix ) ) * vec4( vDir, 1.0 );
  gl_Position = p.xyww;
  gl_Position.z = p.w * 0.99999;
}`;

const SKY_COMMON = /* glsl */`
uniform vec3 uZenith, uMid, uHorizon, uBand, uSunColor;
uniform vec4 uSkyA;   // band power, sun disc, aureole, cirrus
uniform vec4 uSkyB;   // cover, density, stars, seed
uniform vec3 uCloudLit, uCloudShade;
uniform sampler2D uCloudMap;
uniform vec4 uVeil;            // weather drawn over the whole dome: colour and share
${ATMO_GLSL}
vec3 clearSky( vec3 d ) {
  float y = max( d.y, 0.0 );
  vec3 c = mix( uHorizon, uMid, 1.0 - exp( - y * 7.0 ) );
  c = mix( c, uZenith, 1.0 - exp( - y * 1.9 ) );
  float mu = dot( d, acSunDir );
  vec2 az = normalize( acSunDir.xz + 1e-5 ), da = normalize( d.xz + 1e-5 );
  float side = pow( clamp( dot( az, da ) * 0.5 + 0.5, 0.0, 1.0 ), 2.2 );
  c = mix( c, uBand, clamp( exp( - y * uSkyA.x ) * side, 0.0, 1.0 ) );
  float g = max( mu, 0.0 );
  c += uSunColor * uSkyA.z * ( 0.055 * pow( g, 6.0 ) + 0.16 * pow( g, 42.0 ) + 0.5 * pow( g, 420.0 ) );
  return c;
}`;

const SKY_FRAG = /* glsl */`
varying vec3 vDir;
${SKY_COMMON}
void main() {
  vec3 d = normalize( vDir );
  vec3 c = clearSky( d );
  float up = smoothstep( -0.02, 0.05, d.y );
  // high cirrus: long combed streaks
  if ( uSkyA.w > 0.01 && d.y > 0.02 ) {
    vec2 q = d.xz / ( d.y + 0.14 );
    q = mat2( 0.82, 0.57, - 0.57, 0.82 ) * q;
    float w = acNoise( q * 0.9 + 3.0 );
    float s = acNoise( vec2( q.x * 1.1 + w * 1.4, q.y * 6.5 ) ) * 0.55 + acNoise( vec2( q.x * 2.7 + w, q.y * 17.0 ) ) * 0.3 + acNoise( q * vec2( 7.0, 38.0 ) ) * 0.15;
    float m = smoothstep( 0.42, 0.95, s * ( 0.55 + 0.7 * acNoise( q * 0.45 + 8.0 ) ) ) * smoothstep( 0.02, 0.2, d.y );
    c = mix( c, uCloudLit * 0.92, m * uSkyA.w );
  }
  // stars, thinning out where the sky is still bright
  if ( uSkyB.z > 0.01 && d.y > 0.0 ) {
    vec3 g = floor( d * 210.0 );
    vec3 f = fract( d * 210.0 ) - 0.5;
    float h = acHash( g.xy + g.z * 17.3 );
    float s = step( 0.9935, h ) * smoothstep( 0.32, 0.0, length( f ) ) * ( 0.35 + 0.65 * fract( h * 917.0 ) );
    float tw = 0.75 + 0.25 * sin( acTime * ( 2.0 + 3.0 * fract( h * 131.0 ) ) + h * 60.0 );
    c += vec3( 0.75, 0.85, 1.0 ) * s * tw * uSkyB.z * smoothstep( 0.05, 0.45, d.y );
  }
  // sun disc with limb darkening
  float mu = dot( d, acSunDir );
  float disc = smoothstep( 0.99993, 0.999965, mu );
  vec4 cl = vec4( 0.0 );
  if ( d.y > 0.0 ) {
    vec2 uv = d.xz / ( 1.0 + d.y );
    cl = texture2D( uCloudMap, uv * 0.5 + 0.5 );
  }
  c += uSunColor * uSkyA.y * disc * ( 1.0 - cl.a );
  c = c * ( 1.0 - cl.a ) + cl.rgb;
  // low cloud: brighter towards the zenith, with the lumps of the deck above still showing through a little
  if ( uVeil.a > 0.001 ) {
    vec2 q = d.xz / ( d.y + 0.22 );
    float lump = acNoise( q * 1.3 + acTime * 0.006 ) * 0.6 + acNoise( q * 3.4 - acTime * 0.009 + 4.0 ) * 0.4;
    c = mix( c, uVeil.rgb * ( 0.93 + 0.2 * max( d.y, 0.0 ) + ( lump - 0.5 ) * 0.34 * smoothstep( 0.0, 0.25, d.y ) ), uVeil.a );
  }
  // below the horizon the dome only shows through gaps: haze
  c = mix( mix( uHorizon, uVeil.rgb, uVeil.a ), c, up );
  gl_FragColor = vec4( c, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Cloud bake: hemisphere in a disc (stereographic), premultiplied colour + opacity.
const BAKE_FRAG = /* glsl */`
varying vec2 vUv;
uniform sampler2D uNoise;
uniform float uSteps;
${SKY_COMMON}
float n3( vec3 p ) {
  // trilinear value noise from a 2D tile (slices offset by a prime step)
  float z = floor( p.z ), f = fract( p.z );
  f = f * f * ( 3.0 - 2.0 * f );
  vec2 a = p.xy + z * vec2( 37.0, 17.0 );
  vec2 ab = textureLod( uNoise, ( a + 0.5 ) / 256.0, 0.0 ).rg;
  float b = textureLod( uNoise, ( a + vec2( 37.0, 17.0 ) + 0.5 ) / 256.0, 0.0 ).r;
  return mix( ab.r, b, f );
}
float fbm( vec3 p, int oct ) {
  float s = 0.0, a = 0.5, n = 0.0;
  for ( int i = 0; i < 6; i ++ ) {
    if ( i >= oct ) break;
    s += a * n3( p ); n += a; a *= 0.5;
    p = p * 2.03 + vec3( 11.3, 7.1, 3.7 );
  }
  return s / n;
}
const float BASE = 1450.0, TOP = 2900.0;
float cloud( vec3 p, int oct ) {
  float h = ( p.y - BASE ) / ( TOP - BASE );
  if ( h < 0.0 || h > 1.0 ) return 0.0;
  float cov = uSkyB.x;
  // weather: where the towers stand
  float w = fbm( vec3( p.xz * 0.00021 + uSkyB.w, 1.7 ), 3 );
  float d = fbm( p * vec3( 0.00105, 0.0014, 0.00105 ) + uSkyB.w, oct );
  float shape = smoothstep( 0.0, 0.09, h ) * ( 1.0 - smoothstep( 0.28 + 0.6 * w, 1.0, h ) );
  float t = 1.02 - cov * 0.98;
  float v = d * 0.72 + w * 0.6 - t * 0.72 - 0.18;
  v = v * shape - ( 1.0 - shape ) * 0.09;
  return clamp( v * 5.5, 0.0, 1.0 );
}
void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float r2 = dot( q, q );
  if ( r2 > 1.02 ) { gl_FragColor = vec4( 0.0 ); return; }
  vec3 d = normalize( vec3( 2.0 * q.x, 1.0 - r2, 2.0 * q.y ) );
  if ( d.y < 0.012 ) { gl_FragColor = vec4( 0.0 ); return; }
  float t0 = BASE / d.y, t1 = min( TOP / d.y, 52000.0 );
  if ( t0 > 52000.0 ) { gl_FragColor = vec4( 0.0 ); return; }
  float dt = ( t1 - t0 ) / uSteps;
  float jit = acHash( gl_FragCoord.xy );
  vec3 sum = vec3( 0.0 );
  float T = 1.0;
  float mu = max( dot( d, acSunDir ), 0.0 );
  float phase = 0.62 + 0.9 * pow( mu, 5.0 ) + 1.4 * pow( mu, 40.0 );
  float sigma = 0.0042 * uSkyB.y;
  vec3 L = normalize( vec3( acSunDir.x, max( acSunDir.y, 0.12 ), acSunDir.z ) );
  for ( float i = 0.0; i < 96.0; i ++ ) {
    if ( i >= uSteps || T < 0.012 ) break;
    float t = t0 + ( i + jit ) * dt;
    vec3 p = d * t;
    float c = cloud( p, 5 );
    if ( c > 0.002 ) {
      float s = 0.0;
      for ( int k = 1; k <= 4; k ++ ) s += cloud( p + L * float( k * k ) * 62.0, 3 ) * float( k ) * 62.0;
      float beam = exp( - s * sigma * 1.35 ) * 0.86 + exp( - s * sigma * 0.22 ) * 0.2;
      float powder = 1.0 - exp( - c * 3.4 );
      float h = clamp( ( p.y - BASE ) / ( TOP - BASE ), 0.0, 1.0 );
      vec3 amb = mix( uCloudShade * 0.82, uCloudShade * 1.18, h );
      vec3 col = amb + uCloudLit * beam * phase * mix( 0.55, 1.0, powder );
      // the far deck fades into the haze it is seen through
      float far = 1.0 - exp( - t * 0.000045 );
      col = mix( col, clearSky( d ), clamp( far, 0.0, 0.94 ) );
      float a = 1.0 - exp( - c * sigma * dt );
      sum += T * a * col;
      T *= 1.0 - a;
    }
  }
  float a = 1.0 - T;
  float edge = smoothstep( 0.012, 0.055, d.y );
  gl_FragColor = vec4( sum * edge, a * edge );
}`;

export class Sky {
  readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  readonly material: THREE.ShaderMaterial;
  private readonly uniforms: Record<string, THREE.IUniform>;
  private readonly target: THREE.WebGLRenderTarget;
  private readonly noise: THREE.DataTexture;
  private readonly bake: THREE.ShaderMaterial;
  private readonly steps: number;

  constructor(q: QualityPreset, draft = false) {
    const size = draft ? 512 : q.name === 'low' ? 1024 : q.name === 'ultra' ? 3072 : 2048;
    this.steps = draft ? 28 : q.name === 'low' ? 36 : q.name === 'medium' ? 48 : 72;
    this.target = new THREE.WebGLRenderTarget(size, size, {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      generateMipmaps: true, depthBuffer: false, stencilBuffer: false,
    });
    this.target.texture.name = 'cloud-deck';
    this.noise = makeNoise();
    this.uniforms = {
      uAtmo: atmoUniform,
      uZenith: { value: new THREE.Color() }, uMid: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uBand: { value: new THREE.Color() },
      uSunColor: { value: new THREE.Color() }, uSkyA: { value: new THREE.Vector4() }, uSkyB: { value: new THREE.Vector4() },
      uCloudLit: { value: new THREE.Color() }, uCloudShade: { value: new THREE.Color() }, uCloudMap: { value: this.target.texture }, uVeil: { value: new THREE.Vector4(0, 0, 0, 0) },
    };
    this.material = new THREE.ShaderMaterial({
      name: 'sky', vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), this.material);
    this.mesh.name = 'sky-dome';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 900;              // last of the opaque pass: only the pixels nothing else covered
    this.bake = new THREE.ShaderMaterial({
      name: 'cloud-bake', depthTest: false, depthWrite: false, fragmentShader: BAKE_FRAG,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
      uniforms: { ...this.uniforms, uCloudMap: { value: null }, uNoise: { value: this.noise }, uSteps: { value: this.steps } },
    });
  }

  setLook(l: SkyLook, seed: number): void {
    const u = this.uniforms;
    (u.uZenith.value as THREE.Color).copy(l.zenith); (u.uMid.value as THREE.Color).copy(l.mid); (u.uHorizon.value as THREE.Color).copy(l.horizon);
    (u.uBand.value as THREE.Color).copy(l.band); (u.uSunColor.value as THREE.Color).copy(l.sunColor);
    (u.uSkyA.value as THREE.Vector4).set(l.bandPower, l.sunDisc, l.aureole, l.cirrus);
    (u.uSkyB.value as THREE.Vector4).set(l.cover, l.density, l.stars, seed);
    (u.uCloudLit.value as THREE.Color).copy(l.cloudLit); (u.uCloudShade.value as THREE.Color).copy(l.cloudShade);
  }

  /** Low cloud over the whole sky, for the weather: 1 hides the sun and the blue altogether. */
  setVeil(c: THREE.Color, share: number): void { (this.uniforms.uVeil.value as THREE.Vector4).set(c.r, c.g, c.b, share); }

  /** Marches the cloud deck for the current look. Once per change of light, not per frame. */
  render(renderer: THREE.WebGLRenderer): void {
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.bake);
    quad.frustumCulled = false;
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.render(quad, cam);
    renderer.setRenderTarget(prev);
    quad.geometry.dispose();
  }

  dispose(): void {
    this.target.dispose(); this.noise.dispose(); this.bake.dispose(); this.material.dispose(); this.mesh.geometry.dispose();
  }
}

/** Tiling 256 x 256 value noise; g holds the same noise one slice step away. */
function makeNoise(): THREE.DataTexture {
  const N = 256, a = new Uint8Array(N * N);
  let s = 0x2f6e2b1;
  for (let i = 0; i < a.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; a[i] = s >>> 24; }
  const d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4;
    d[i] = a[y * N + x];
    d[i + 1] = a[((y + 17) % N) * N + ((x + 37) % N)];
    d[i + 2] = a[((y + 91) % N) * N + ((x + 53) % N)];
    d[i + 3] = 255;
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.name = 'sky-noise';
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
