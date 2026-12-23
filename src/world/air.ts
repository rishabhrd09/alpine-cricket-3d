// The small things that make air visible: dust and pollen that light up against a low sun, midges dancing over the grass,
// moths round the floodlights, and yellow leaves coming down off the poplars and willows. One draw for all of it, moved
// entirely on the graphics card.
import * as THREE from 'three';
import { ATMO, ATMO_GLSL, atmoUniform } from '../core/shading.ts';
import { LAKE, SITE, ovalDistance } from './site-plan.ts';
import { landHeight } from './terrain-height.ts';
import type { Forest } from './trees.ts';
import type { WorldContext, WorldModule } from './types.ts';
import { seeds } from './weather-drops.ts';

const VERT = /* glsl */`
attribute vec4 aSeed;
attribute vec4 aHome;                                 // leaves: where it lets go, and the ground it comes to
attribute float aKind;                                // 0 dust, 1 midge, 2 moth, 3 leaf
uniform vec3 uCentre;
uniform vec3 uMast[ 4 ];
uniform float uPixels, uLow;                          // pixels per metre at one metre; strength of a low sun
varying vec2 vQ;
varying vec4 vC;
varying float vLeaf;
${ATMO_GLSL}
vec3 fold( vec3 p, vec3 box ) { return mod( p - uCentre + box * 0.5, box ) + uCentre - box * 0.5; }
void main() {
  vec2 c = position.xy; float t = acTime; vec3 p, sun = uAtmo[ 3 ].xyz;
  vQ = c; vLeaf = step( 2.5, aKind );
  if ( aKind < 2.5 ) {
    float size, a;
    if ( aKind < 0.5 ) {
      vec3 box = vec3( 15.0, 9.0, 15.0 );
      p = aSeed.xyz * box + vec3( acWind.x, 0.0, acWind.y ) * acWind.z * t * ( 0.25 + 0.3 * aSeed.w ) + 0.35 * vec3( sin( t * 0.31 + aSeed.w * 40.0 ), sin( t * 0.23 + aSeed.w * 71.0 ), cos( t * 0.27 + aSeed.w * 23.0 ) );
      p = fold( p, box ); size = 0.0016 + 0.0022 * fract( aSeed.w * 9.1 ); a = uLow;
    } else if ( aKind < 1.5 ) {
      // a swarm keeps to its place while everyone in it jigs about
      float s = floor( aSeed.w * 9.0 );
      vec3 box = vec3( 30.0, 60.0, 30.0 ), at = fold( vec3( fract( s * 0.618 ) * box.x, 0.0, fract( s * 0.381 + 0.2 ) * box.z ), box );
      float w = aSeed.x * 6.28, f = 2.2 + 3.0 * aSeed.y;
      p = vec3( at.x, 1.0 + fract( s * 0.27 ) * 1.4, at.z ) + vec3( sin( t * f + w ) + 0.5 * sin( t * f * 2.7 + w * 3.0 ), 1.1 * sin( t * f * 0.8 + w * 5.0 ) + 0.4 * cos( t * f * 3.1 ), cos( t * f * 1.13 + w ) + 0.5 * cos( t * f * 2.3 + w ) ) * ( 0.25 + 0.5 * aSeed.z );
      size = 0.0035; a = uLow * 1.3;
    } else {
      int k = int( aSeed.w * 97.0 ) % 4; float w = aSeed.x * 6.28, f = 0.9 + 2.2 * aSeed.y, r = 0.7 + 4.5 * aSeed.z * aSeed.z;
      p = uMast[ k ] + vec3( cos( t * f + w ) * r, sin( t * f * 1.7 + w * 2.0 ) * r * 0.5 - 0.5, sin( t * f * 1.1 + w ) * r ) + 0.3 * vec3( sin( t * 7.0 + w ), cos( t * 9.0 + w ), sin( t * 8.0 ) );
      size = 0.02; a = acFlood; sun = vec3( 1.5, 1.55, 1.7 );
    }
    vec3 eye = p - cameraPosition; float far = length( eye ), mu = max( dot( eye / max( far, 1e-3 ), acSunDir ), 0.0 );
    float glow = aKind > 1.5 ? 1.0 : 0.05 + 0.5 * pow( mu, 5.0 ) + 2.6 * pow( mu, 24.0 );
    vec3 v = ( viewMatrix * vec4( p, 1.0 ) ).xyz;
    // near the lens they open up into soft discs
    float blur = ( 1.0 - smoothstep( 0.5, 3.0, far ) ) * 0.007, w = max( size + blur, max( - v.z, 0.1 ) / uPixels * 0.95 ), real = size / w;
    v.xy += c * w;
    gl_Position = projectionMatrix * vec4( v, 1.0 );
    float alpha = a * glow * min( 1.0, real * real * 3.0 + 0.18 ) * smoothstep( 0.25, 0.7, far ) * smoothstep( 60.0, 30.0, aKind > 1.5 ? 0.0 : p.y );
    vC = vec4( sun * 1.6, min( alpha, 0.95 ) );
    if ( vC.a < 0.004 ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
    return;
  }
  float drop = aHome.y - aHome.w, speed = 0.75 + 0.5 * aSeed.y, fall = drop / speed, turn = fall + 14.0 + 10.0 * aSeed.z, s = mod( t + aSeed.x * turn, turn ), air = min( s, fall ), rest = smoothstep( fall, fall + 0.4, s );
  // slipping from side to side on its own flat face, a little faster on every swing
  float sw = air * ( 1.7 + 0.9 * aSeed.w ), wide = 0.55 * ( 1.0 - rest ) * smoothstep( 0.0, 2.0, air );
  p = vec3( aHome.x, aHome.y - speed * air + 0.10 * wide * cos( sw * 2.0 ), aHome.z ) + vec3( acWind.x, 0.0, acWind.y ) * air * 0.55 + vec3( sin( sw ), 0.0, cos( sw * 0.83 + aSeed.y * 6.0 ) ) * wide;
  p.y = max( p.y, aHome.w + 0.012 );
  float tilt = ( 1.0 - rest ) * ( cos( sw ) * 1.0 + 0.9 * sin( air * ( 2.3 + 3.0 * aSeed.z ) ) ) + 0.12 * rest, yaw = aSeed.w * 6.28 + ( 1.0 - rest ) * air * ( aSeed.y - 0.5 ) * 3.0;
  float size = 0.026 + 0.02 * aSeed.z; size *= smoothstep( 0.0, 0.5, s ) * smoothstep( turn, turn - 3.0, s );
  vec3 q = vec3( c.x * 0.72, 0.0, c.y ) * size, n = vec3( 0.0, 1.0, 0.0 );
  q.y += 0.25 * size * c.x * c.x;
  mat2 T = mat2( cos( tilt ), sin( tilt ), - sin( tilt ), cos( tilt ) ), Y = mat2( cos( yaw ), sin( yaw ), - sin( yaw ), cos( yaw ) );
  q.xy = T * q.xy; n.xy = T * n.xy; q.xz = Y * q.xz; n.xz = Y * n.xz;
  vec3 eye = p - cameraPosition; float far = length( eye ), least = far / uPixels * 0.9;
  p += q * max( 1.0, least / max( size, 1e-4 ) );
  gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
  float day = smoothstep( - 0.02, 0.06, acSunDir.y ), face = abs( dot( n, acSunDir ) ), through = pow( max( dot( eye / far, acSunDir ), 0.0 ), 3.0 );
  vec3 leaf = mix( vec3( 0.62, 0.40, 0.05 ), vec3( 0.55, 0.23, 0.04 ), step( 0.7, aSeed.w ) ) * ( 0.75 + 0.5 * aSeed.y );
  vC = vec4( leaf * ( uAtmo[ 2 ].xyz * 0.55 + sun * day * uLow * ( 0.9 * face + 1.3 * through ) + vec3( 0.9 ) * acFlood * acFloodMask( p ) ), smoothstep( 160.0, 90.0, far ) * min( 1.0, size / least * 1.4 ) );
  if ( vC.a < 0.01 || size < 1e-4 ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
}`;
const FRAG = /* glsl */`
varying vec2 vQ;
varying vec4 vC;
varying float vLeaf;
void main() {
  float a; vec3 c = vC.rgb;
  if ( vLeaf > 0.5 ) {
    // a blade with a point at one end and a rib down the middle
    float w = 0.92 * ( 1.0 - pow( abs( vQ.y ), 2.2 ) ) * ( 1.0 - 0.35 * vQ.y );
    a = smoothstep( 0.06, - 0.06, abs( vQ.x ) - w );
    c *= mix( 0.72, 1.0, smoothstep( 0.0, 0.12, abs( vQ.x ) ) );
  } else a = smoothstep( 1.0, 0.1, dot( vQ, vQ ) );
  gl_FragColor = vec4( c, vC.a * a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const COUNT = { low: [90, 20, 24, 40], medium: [320, 60, 60, 90], high: [800, 120, 120, 200], ultra: [1700, 200, 200, 340] } as const;

/** `forest` is the valley's (`valley.forest`): its poplars and willows are what the leaves fall from. */
export function createAir(ctx: WorldContext, forest?: Forest): WorldModule {
  const { engine, quality, atmosphere } = ctx, group = new THREE.Group(), count = COUNT[quality.name], trees = (forest?.shedders() ?? []).sort((a, b) => ovalDistance(a[0], a[1]) - ovalDistance(b[0], b[1]));
  group.name = 'air';
  const n = count[0] + count[1] + count[2] + (trees.length ? count[3] : 0), seed = seeds(n, 0x7a11), kind = new Float32Array(n), home = new Float32Array(n * 4);
  for (let i = 0, k = 0, left: number = count[0]; i < n; i++, left--) {
    while (left === 0) left = count[++k];
    kind[i] = k;
    if (k !== 3) continue;
    // most of them where people are
    const s = (j: number): number => seed.array[i * 4 + j], [x, z, h, r] = trees[Math.floor(((i * 0.618034) % 1) ** 1.8 * trees.length)], a = s(0) * 17, q = Math.sqrt(s(1)) * r;
    const hx = x + Math.cos(a) * q, hz = z + Math.sin(a) * q, top = landHeight(x, z) + h * (0.35 + 0.55 * s(2));
    // where the wind will have carried it by the time it is down
    let low = landHeight(hx, hz);
    for (let j = 0; j < 3; j++) { const t = ((top - low) / (0.75 + 0.5 * s(1))) * 0.55; low = Math.max(LAKE.y + 0.05, landHeight(hx + 0.42 * t, hz + 0.9 * t)); }
    home.set([hx, top, hz, low], i * 4);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('aSeed', seed); g.setAttribute('aKind', new THREE.InstancedBufferAttribute(kind, 1)); g.setAttribute('aHome', new THREE.InstancedBufferAttribute(home, 4));
  g.instanceCount = n;
  const u = {
    uAtmo: atmoUniform, uCentre: { value: new THREE.Vector3() }, uPixels: { value: 500 }, uLow: { value: 0 },
    uMast: { value: SITE.masts.map((m) => new THREE.Vector3(m.x, SITE.mastHeight, m.z)) },
  };
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ name: 'air', vertexShader: VERT, fragmentShader: FRAG, uniforms: u, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  mesh.name = 'air'; mesh.frustumCulled = false;
  engine.post.late.add(mesh);
  const size = new THREE.Vector2(), way = new THREE.Vector3();
  return {
    group,
    update(_dt, _time, camera) {
      const c = camera as THREE.PerspectiveCamera, lens = 1 / Math.tan((c.fov * Math.PI) / 360), low = ATMO[1];
      u.uPixels.value = engine.renderer.getDrawingBufferSize(size).y * lens * 0.5;
      // strongest within an hour of the horizon, almost nothing at noon, nothing under cloud or in the rain
      u.uLow.value = atmosphere.flood > 0 || low <= 0 ? 0 : (0.12 + 0.88 * (1 - THREE.MathUtils.smoothstep(low, 0.2, 0.5))) * Math.min(1, ATMO[15] * 1.3) * (1 - 0.8 * Math.max(0, ATMO[29] - 0.3));
      way.set(0, 0, -1).transformDirection(c.matrixWorld);
      u.uCentre.value.copy(c.position).addScaledVector(way, Math.min(30, 4.2 * lens));
    },
    dispose() { mesh.removeFromParent(); g.dispose(); mesh.material.dispose(); },
  };
}
