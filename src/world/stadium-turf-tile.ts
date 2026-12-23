// Two small repeating textures the turf shader reads close up, drawn once at start-up from real blade geometry seen from
// straight above: a mown sward whose blades lean along +u, and the flattened straw of a rolled strip. Mipmaps then give
// exact, shimmer-free averages at every distance, which no amount of procedural noise in the shader would.
//   r  brightness of the leaf (dark down in the gaps)    g  how dry (sward) / how much straw covers the clay (strip)
//   b, a  tilt of the leaf surface along u and v, 0.5 = level
// The means are fixed: tone 0.5, dryness 0.2, straw cover 0.6, tilt 0.5.
import * as THREE from 'three';
import { TAU, gauss, mulberry32, type Rng } from '../core/math.ts';

export interface TurfTiles { sward: THREE.Texture; straw: THREE.Texture; /** edge length of each tile, metres */ swardSize: number; strawSize: number; dispose(): void }

interface Blade { x: number; z: number; ang: number; len: number; wid: number; lift: number; bend: number; base: number; tone: number; dry: number }

const BLADE_VERT = /* glsl */`
attribute vec4 aAt;      // x, z, cos, sin
attribute vec4 aForm;    // plan length, half width, lift, bend
attribute vec3 aLook;    // tone, dry, base height
uniform float uTile;
varying vec3 vN;
varying vec4 vLook;      // tone, dry, height, along
void main() {
  float t = position.x, s = position.z;
  float run = aForm.x * pow( t, 1.0 + aForm.w * 0.6 ), y = aLook.z + aForm.z * ( 1.0 - pow( 1.0 - t, 1.0 + aForm.w ) );
  float e = 0.02, t1 = min( t + e, 1.0 ), t0 = max( t - e, 0.0 );
  float dRun = aForm.x * ( pow( t1, 1.0 + aForm.w * 0.6 ) - pow( t0, 1.0 + aForm.w * 0.6 ) );
  float dY = aForm.z * ( pow( 1.0 - t0, 1.0 + aForm.w ) - pow( 1.0 - t1, 1.0 + aForm.w ) );
  float w = aForm.y * mix( 0.8, 1.0, smoothstep( 0.0, 0.3, t ) ) * ( 1.0 - 0.55 * smoothstep( 0.72, 1.0, t ) );
  vec2 d = aAt.zw, side = vec2( - d.y, d.x );
  vec2 q = aAt.xy + d * run + side * s * w;
  // a leaf is folded along its midrib: its two halves face apart
  vec3 T = normalize( vec3( d.x * dRun, dY + 1e-6, d.y * dRun ) ), S = vec3( side.x, 0.0, side.y );
  vec3 N = normalize( cross( S, T ) );
  if ( N.y < 0.0 ) N = - N;
  vN = normalize( N + S * s * 0.62 );
  vLook = vec4( aLook.xy, y, t );
  vec2 c = q / uTile * 2.0;
  gl_Position = vec4( c.x, c.y, 0.5 - y * 8.0, 1.0 );
}`;
const BLADE_FRAG = /* glsl */`
uniform float uHeight;
uniform float uStraw;
varying vec3 vN;
varying vec4 vLook;
void main() {
  float h = clamp( vLook.z / uHeight, 0.0, 1.0 );
  float tone = vLook.x * mix( 0.34, 1.0, smoothstep( 0.0, 0.85, h ) );
  // the mower leaves a pale bruised tip
  tone += ( 1.0 - uStraw ) * 0.16 * smoothstep( 0.86, 1.0, vLook.w );
  vec3 n = normalize( vN );
  float g = mix( vLook.y + 0.35 * smoothstep( 0.9, 1.0, vLook.w ), 1.0, uStraw );
  gl_FragColor = vec4( clamp( tone, 0.0, 1.0 ), clamp( g, 0.0, 1.0 ), n.x * 0.5 + 0.5, n.z * 0.5 + 0.5 );
}`;

/** One leaf: a strip one unit long (x), folded down its middle (z = -1, 0, 1). */
function leafGeometry(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry(), pos: number[] = [], idx: number[] = [], rows = 4;
  for (let i = 0; i <= rows; i++) for (const s of [-1, 0, 1]) pos.push(i / rows, 0, s);
  for (let i = 0; i < rows; i++) for (let k = 0; k < 2; k++) { const a = i * 3 + k; idx.push(a, a + 1, a + 4, a, a + 4, a + 3); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

/** A sward grows in tufts of a few centimetres, each its own plant: its own shade, vigour and lay. */
function sward(rnd: Rng, tile: number, density: number): Blade[] {
  const out: Blade[] = [], side = Math.round(tile / 0.031), cell = tile / side, per = Math.round((tile * tile * density) / (side * side));
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
    const cx = (i + 0.5 + (rnd() - 0.5) * 0.9) * cell - tile / 2, cz = (j + 0.5 + (rnd() - 0.5) * 0.9) * cell - tile / 2;
    const kind = rnd(), fineLeaf = kind < 0.2, broad = kind > 0.9;      // meadow grass, ryegrass, the odd broad-leaved weed
    const tone = gauss(rnd) * 0.075 + (fineLeaf ? 0.12 : broad ? -0.1 : 0), tall = 0.78 + rnd() * 0.5, turn = gauss(rnd) * 0.4, spread = cell * (0.42 + rnd() * 0.22);
    const pale = rnd() < 0.12 ? 0.25 + rnd() * 0.4 : 0;
    for (let n = 0; n < per; n++) {
      // three storeys: bent stems and thatch, the body of the sward, the last upright leaves
      const k = n / per, top = k > 0.8, low = k < 0.28;
      const ox = gauss(rnd) * spread, oz = gauss(rnd) * spread;
      const lean = rnd() < (low ? 0.6 : 0.88) ? turn + gauss(rnd) * 0.5 : rnd() * TAU;
      out.push({
        x: wrap(cx + ox, tile), z: wrap(cz + oz, tile), ang: lean, len: ((top ? 0.017 : 0.021) + rnd() * 0.014) * (0.7 + 0.3 * tall),
        wid: (0.00085 + rnd() * 0.0009) * (fineLeaf ? 0.75 : broad ? 1.6 : 1),
        lift: ((low ? 0.0035 : 0.0075) + rnd() * 0.006) * tall, bend: 0.25 + rnd() * 1.1, base: low ? 0 : (top ? 0.004 : 0.002) * tall,
        tone: (low ? 0.34 : 0.54) + tone + gauss(rnd) * 0.085,
        dry: rnd() < (low ? 0.3 : 0.03) ? 0.55 + rnd() * 0.45 : pale * rnd() + rnd() * 0.1,
      });
    }
  }
  return out;
}
const wrap = (v: number, t: number): number => v - Math.floor(v / t + 0.5) * t;
function straw(rnd: Rng, tile: number, density: number): Blade[] {
  const out: Blade[] = [], n = Math.round(tile * tile * density);
  for (let i = 0; i < n; i++) {
    // the roller lays everything along the pitch, one way or the other
    const ang = (rnd() < 0.5 ? 0 : Math.PI) + gauss(rnd) * (rnd() < 0.8 ? 0.26 : 0.8);
    out.push({
      x: (rnd() - 0.5) * tile, z: (rnd() - 0.5) * tile, ang, len: 0.014 + rnd() * rnd() * 0.05, wid: 0.0006 + rnd() * 0.0009,
      lift: 0.0008 + rnd() * 0.0016, bend: rnd() * 0.5, base: rnd() * 0.0012, tone: 0.62 + gauss(rnd) * 0.13, dry: 1,
    });
  }
  return out;
}

function bake(renderer: THREE.WebGLRenderer, blades: Blade[], tile: number, size: number, height: number, isStraw: boolean, anisotropy: number): THREE.WebGLRenderTarget {
  // leaves that cross the edge of the tile are drawn again on the other side, so it repeats without a seam
  const all: Blade[] = [];
  for (const b of blades) {
    all.push(b);
    const m = b.len + b.wid, h = tile / 2;
    const ox = b.x + m > h ? -tile : b.x - m < -h ? tile : 0, oz = b.z + m > h ? -tile : b.z - m < -h ? tile : 0;
    if (ox) all.push({ ...b, x: b.x + ox });
    if (oz) all.push({ ...b, z: b.z + oz });
    if (ox && oz) all.push({ ...b, x: b.x + ox, z: b.z + oz });
  }
  const at = new Float32Array(all.length * 4), form = new Float32Array(all.length * 4), look = new Float32Array(all.length * 3);
  all.forEach((b, i) => {
    at.set([b.x, b.z, Math.cos(b.ang), Math.sin(b.ang)], i * 4);
    form.set([b.len, b.wid, b.lift, b.bend], i * 4);
    look.set([b.tone, b.dry, b.base], i * 3);
  });
  const g = leafGeometry();
  g.setAttribute('aAt', new THREE.InstancedBufferAttribute(at, 4));
  g.setAttribute('aForm', new THREE.InstancedBufferAttribute(form, 4));
  g.setAttribute('aLook', new THREE.InstancedBufferAttribute(look, 3));
  g.instanceCount = all.length;
  const m = new THREE.ShaderMaterial({
    name: 'turf-tile-bake', vertexShader: BLADE_VERT, fragmentShader: BLADE_FRAG, side: THREE.DoubleSide, toneMapped: false, fog: false,
    uniforms: { uTile: { value: tile }, uHeight: { value: height }, uStraw: { value: isStraw ? 1 : 0 } },
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  const target = (samples: number, aniso: number): THREE.WebGLRenderTarget => new THREE.WebGLRenderTarget(size, size, {
    format: THREE.RGBAFormat, type: THREE.UnsignedByteType, colorSpace: THREE.NoColorSpace, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, anisotropy: aniso, depthBuffer: samples > 0, samples,
  });
  const raw = target(4, 1), rt = target(0, anisotropy);
  rt.texture.name = isStraw ? 'turf-straw' : 'turf-sward';
  // the floor of the sward is dark thatch; under the straw there is level bare clay
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    toneMapped: false, fog: false, vertexShader: 'void main() { gl_Position = vec4( position.xy, 0.99, 1.0 ); }',
    fragmentShader: `void main() { gl_FragColor = vec4( ${isStraw ? '0.5, 0.0' : '0.12, 0.5'}, 0.5, 0.5 ); }`,
  }));
  floor.frustumCulled = false;
  const scene = new THREE.Scene(), cam = new THREE.Camera();
  scene.add(floor, mesh);
  const prev = renderer.getRenderTarget(), auto = renderer.autoClear;
  renderer.autoClear = true;
  renderer.setRenderTarget(raw);
  renderer.render(scene, cam);
  // Anything wider than a hand is taken out again: it would show the repeat of the tile. The shader adds broad variation
  // of its own that never repeats, and can count on fixed means.
  const flat = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    toneMapped: false, fog: false, uniforms: { uSrc: { value: raw.texture }, uLod: { value: Math.log2((size * 0.07) / tile) }, uMean: { value: isStraw ? 0.6 : 0.2 } },
    vertexShader: 'varying vec2 vAt; void main() { vAt = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
    fragmentShader: `uniform sampler2D uSrc; uniform float uLod, uMean; varying vec2 vAt;
      void main() {
        vec4 s = textureLod( uSrc, vAt, 0.0 ), b = vec4( 0.0 );
        float step = exp2( uLod ) / float( textureSize( uSrc, 0 ).x ), sum = 0.0;
        for ( int j = - 2; j <= 2; j ++ ) for ( int i = - 2; i <= 2; i ++ ) {
          float w = exp( - 0.45 * float( i * i + j * j ) );
          b += w * textureLod( uSrc, vAt + vec2( float( i ), float( j ) ) * step * 0.6, uLod ); sum += w;
        }
        b /= sum;
        gl_FragColor = clamp( vec4( 0.5, uMean, 0.5, 0.5 ) + ( s - b ), 0.0, 1.0 );
      }`,
  }));
  flat.frustumCulled = false;
  const pass = new THREE.Scene();
  pass.add(flat);
  renderer.setRenderTarget(rt);
  renderer.render(pass, cam);
  renderer.setRenderTarget(prev);
  renderer.autoClear = auto;
  raw.dispose();
  for (const o of [mesh, floor, flat]) { o.geometry.dispose(); o.material.dispose(); }
  return rt;
}

/** Draws both tiles. `size` is their edge in texels. */
export function bakeTurfTiles(renderer: THREE.WebGLRenderer, size: number, anisotropy: number): TurfTiles {
  const swardSize = 0.62, strawSize = 0.55;
  const a = bake(renderer, sward(mulberry32(0x6a55), swardSize, 52000), swardSize, size, 0.016, false, anisotropy);
  const b = bake(renderer, straw(mulberry32(0x57a3), strawSize, 30000), strawSize, size, 0.003, true, anisotropy);
  return { sward: a.texture, straw: b.texture, swardSize, strawSize, dispose() { a.dispose(); b.dispose(); } };
}
