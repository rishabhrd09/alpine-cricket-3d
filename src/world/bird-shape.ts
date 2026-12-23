// One bird for every kind: a body, a tail and two jointed wings whose proportions and colours come with each instance.
// The wing beat, the glide and the folded wing are worked out in the vertex shader from four numbers per bird.
import * as THREE from 'three';
import { ATMO_GLSL, FOG_GLSL, atmoUniform } from '../core/shading.ts';

/** Length 1, beak towards +x. `part`: signed place along the wing (0 on the body), and 0 body, 1 beak, 2 head, 3 wing, 4 tail. */
export function birdGeometry(): THREE.InstancedBufferGeometry {
  const pos: number[] = [], nor: number[] = [], part: number[] = [], index: number[] = [];
  const put = (x: number, y: number, z: number, nx: number, ny: number, nz: number, s: number, k: number): number => { pos.push(x, y, z); nor.push(nx, ny, nz); part.push(s, k); return pos.length / 3 - 1; };
  // body, turned round its long axis: [x, radius, height of the axis]
  const rings: [number, number, number][] = [[0.5, 0.004, 0.008], [0.46, 0.012, 0.014], [0.415, 0.02, 0.018], [0.405, 0.036, 0.022], [0.36, 0.054, 0.026], [0.3, 0.05, 0.022], [0.23, 0.058, 0.006], [0.12, 0.084, -0.006], [0, 0.092, -0.008], [-0.13, 0.074, 0], [-0.25, 0.042, 0.01], [-0.33, 0.018, 0.016]], N = 9;
  rings.forEach(([x, r, y], i) => {
    const kind = i < 3 ? 1 : i < 6 ? 2 : 0, a = rings[Math.max(0, i - 1)], b = rings[Math.min(rings.length - 1, i + 1)], slope = (b[1] - a[1]) / (a[0] - b[0] || 1), first = pos.length / 3;
    for (let j = 0; j <= N; j++) { const t = (j / N) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t), l = Math.hypot(1, slope); put(x, y + c * r * 0.92, s * r, slope / l, c / l, s / l, 0, kind); }
    if (i) for (let j = 0; j < N; j++) index.push(first + j, first + j - N - 1, first + j + 1, first + j + 1, first + j - N - 1, first + j - N);
  });
  // tail: five feathers wide, the middle one can be drawn in to make a fork
  const root = [-1, -0.5, 0, 0.5, 1].map((k) => put(-0.27, 0.016, k * 0.03, 0, 1, 0, 0, 4)), end = [-1, -0.5, 0, 0.5, 1].map((k) => put(-0.5 + 0.02 * k * k, 0.012, k * 0.085, 0, 1, 0, 0, 4));
  for (let i = 0; i < 4; i++) index.push(root[i], end[i], root[i + 1], root[i + 1], end[i], end[i + 1]);
  // wings: along the span the front and back edges, three points across
  const span: [number, number, number][] = [[0.02, 0.15, -0.1], [0.2, 0.18, -0.085], [0.42, 0.2, -0.065], [0.6, 0.15, -0.075], [0.78, 0.06, -0.1], [0.92, -0.035, -0.125], [1, -0.115, -0.14]];
  for (const side of [1, -1]) {
    let last = 0;
    span.forEach(([s, a, b], i) => {
      const at = put(a, 0.03, 0, 0.25, 0.97, 0, side * s, 3); put(a + (b - a) * 0.35, 0.03 + 0.014 * (1 - s), 0, 0, 1, 0, side * s, 3); put(b, 0.028, 0, -0.15, 0.99, 0, side * s, 3);
      if (i) for (let j = 0; j < 2; j++) { if (side > 0) index.push(last + j, last + j + 1, at + j, at + j, last + j + 1, at + j + 1); else index.push(last + j, at + j, last + j + 1, at + j, at + j + 1, last + j + 1); }
      last = at;
    });
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 2));
  g.setIndex(index);
  return g;
}

const VERT = /* glsl */`
attribute vec2 aPart;
attribute vec4 iPlace;                                // place, length
attribute vec4 iTurn;                                 // orientation
attribute vec4 iPose;                                 // beat, strength of the stroke, folded 0..1, flare 0..1
attribute vec4 iForm;                                 // half span and chord for a length of 1, fork, share of the head in the tip colour
attribute vec3 iBack, iBelly, iTip;
varying vec3 vN, vW, vTop, vUnder;
varying float vThin;
vec3 turn( vec4 q, vec3 v ) { return v + 2.0 * cross( q.xyz, cross( q.xyz, v ) + q.w * v ); }
void main() {
  vec3 p = position, n = normal; float s = abs( aPart.x ), side = sign( aPart.x ), kind = aPart.y;
  vTop = iBack; vUnder = iBelly; vThin = 0.0;
  if ( kind > 2.5 && kind < 3.5 ) {
    // shoulder, then wrist: the outer half follows late, and closes a little on the way up
    float beat = iPose.x, k = iPose.y, up = max( cos( beat ), 0.0 ), a = 0.10 + k * sin( beat ), b = - 0.16 + k * 0.85 * sin( beat - 1.15 ) - 0.35 * k * up;
    a = mix( a, 0.55, iPose.w * 0.6 );
    float r = s * iForm.x, r1 = min( r, 0.42 * iForm.x ), r2 = ( r - r1 ) * ( 1.0 - 0.22 * k * up );
    vec3 q = vec3( p.x * iForm.y - r2 * ( 0.12 + 0.5 * k * up ), p.y + sin( a ) * r1 + sin( a + b ) * r2, side * ( 0.045 + cos( a ) * r1 + cos( a + b ) * r2 ) );
    float bend = r2 > 0.0 ? a + b : a;
    vec3 m = vec3( n.x, cos( bend ) * n.y, - side * sin( bend ) );
    // folded: laid back along the flank
    vec3 f = vec3( 0.13 - s * 0.52 + p.x * 0.18, 0.052 - 0.05 * abs( p.x ) * 2.0 - 0.02 * s, side * ( 0.088 - 0.052 * s * s ) );
    p = mix( q, f, iPose.z ); n = normalize( mix( m, vec3( 0.0, 0.5, side ), iPose.z ) );
    float tip = smoothstep( 0.72, 0.84, s );
    vTop = mix( iBack, iTip, tip ); vUnder = mix( iBelly * 0.92, iTip, tip ); vThin = 1.0 - iPose.z;
  } else if ( kind > 3.5 ) {
    float mid = 1.0 - min( 1.0, abs( p.z ) / 0.085 );
    p.x += step( p.x, - 0.4 ) * iForm.z * ( 0.13 * mid - 0.05 ); p.z *= step( p.x, - 0.4 ) * ( 0.8 * iPose.w + 0.5 * iForm.z ) + 1.0;
    vTop = mix( iBack, iTip, step( 0.5, iForm.z ) ); vThin = 0.6;
  } else {
    float high = smoothstep( - 0.015, 0.045, p.y );
    vec3 c = mix( iBelly, iBack, high ), head = mix( iBelly, iTip, iForm.w );
    // afloat it carries its head high and its tail a little up
    p.y += iPose.z * ( 0.12 * smoothstep( 0.17, 0.36, position.x ) + 0.04 * smoothstep( - 0.15, - 0.33, position.x ) ); p.x -= iPose.z * 0.07 * smoothstep( 0.2, 0.36, position.x );
    vTop = vUnder = kind > 1.5 ? head : kind > 0.5 ? mix( vec3( 0.75, 0.33, 0.05 ), vec3( 0.05 ), step( 0.6, iForm.w ) ) : mix( c, head, smoothstep( 0.14, 0.24, p.x ) );
  }
  vec4 w = vec4( turn( iTurn, p * iPlace.w ) + iPlace.xyz, 1.0 );
  vN = turn( iTurn, n ); vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const FRAG = /* glsl */`
varying vec3 vN, vW, vTop, vUnder;
varying float vThin;
uniform vec3 uSunLight, uSky;
${ATMO_GLSL}${FOG_GLSL}
void main() {
  bool top = gl_FrontFacing; vec3 n = normalize( vN ) * ( top ? 1.0 : - 1.0 ), base = top ? vTop : vUnder, eye = vW - cameraPosition; float far = length( eye ); eye /= far;
  float l = dot( n, acSunDir );
  vec3 c = base * uSky * ( 0.62 + 0.38 * n.y ) * 0.9;
  // feathers let light through: a wing between the lens and the sun glows
  c += base * uSunLight * ( max( l, 0.0 ) * 0.318 + vThin * max( - l, 0.0 ) * 0.17 );
  c += uSunLight * 0.05 * pow( 1.0 - abs( dot( n, eye ) ), 3.0 ) * max( dot( eye, acSunDir ), 0.0 );
  c += base * vec3( 0.9, 0.93, 1.0 ) * acFlood * acFloodMask( vW ) * 0.8;
  gl_FragColor = vec4( acAerial( c, cameraPosition, eye, far ), 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function birdMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'bird', vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
    uniforms: { uAtmo: atmoUniform, uSunLight: { value: new THREE.Color() }, uSky: { value: new THREE.Color() } },
  });
}
