// One shared 256 x 256 micro-detail texture for people, kit and built surfaces, generated once:
//   rg  tangent-space micro-normal of a fine grain    b  medium grain    a  soft blotches
// It is mipmapped and anisotropic, so detail fades to its average with distance instead of crawling.
import * as THREE from 'three';
import { mulberry32 } from '../core/math.ts';

const N = 256;
let tex: THREE.DataTexture | null = null;

function fbm(periods: readonly number[], seed: number): Float32Array {
  const out = new Float32Array(N * N), rnd = mulberry32(seed);
  periods.forEach((period, i) => {
    const amp = 1 / (1 + i * 0.6), cell = N / period, lat = new Float32Array(period * period);
    for (let k = 0; k < lat.length; k++) lat[k] = rnd();
    for (let y = 0; y < N; y++) {
      const fy = y / cell, iy = Math.floor(fy), ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
      const y0 = (iy % period) * period, y1 = ((iy + 1) % period) * period;
      for (let x = 0; x < N; x++) {
        const fx = x / cell, ix = Math.floor(fx), tx = fx - ix, sx = tx * tx * (3 - 2 * tx), x0 = ix % period, x1 = (ix + 1) % period;
        const a = lat[y0 + x0] + (lat[y0 + x1] - lat[y0 + x0]) * sx, b = lat[y1 + x0] + (lat[y1 + x1] - lat[y1 + x0]) * sx;
        out[y * N + x] += (a + (b - a) * sy) * amp;
      }
    }
  });
  let lo = Infinity, hi = -Infinity;
  for (const v of out) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo || 1);
  return out;
}

export function detailTexture(): THREE.DataTexture {
  if (tex) return tex;
  const fine = fbm([64, 128, 256], 0x51a7e), mid = fbm([16, 32, 64], 0x2b0d5), blot = fbm([4, 8, 16], 0x7c3f1);
  const d = new Uint8Array(N * N * 4), k = 2.2;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x;
    let nx = -(fine[y * N + ((x + 1) % N)] - fine[y * N + ((x + N - 1) % N)]) * k;
    let ny = -(fine[((y + 1) % N) * N + x] - fine[((y + N - 1) % N) * N + x]) * k;
    const l = Math.hypot(nx, ny, 1);
    nx /= l; ny /= l;
    d[i * 4] = Math.round((nx * 0.5 + 0.5) * 255); d[i * 4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
    d[i * 4 + 2] = Math.round(mid[i] * 255); d[i * 4 + 3] = Math.round(blot[i] * 255);
  }
  tex = new THREE.DataTexture(d, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = 'micro-detail';
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}
export const detailUniform = { get value(): THREE.Texture { return detailTexture(); } };

/** Tri-planar reads of the detail texture. */
export const DETAIL_GLSL = /* glsl */`
#ifndef AC_DETAIL
#define AC_DETAIL
uniform sampler2D uDetail;
vec3 dtWeights( vec3 n ) { vec3 w = pow( abs( n ), vec3( 4.0 ) ); return w / ( w.x + w.y + w.z + 1e-5 ); }
vec4 dtTri( vec3 p, vec3 n, float s ) {
  vec3 w = dtWeights( n );
  return texture2D( uDetail, p.zy * s ) * w.x + texture2D( uDetail, p.xz * s ) * w.y + texture2D( uDetail, p.xy * s ) * w.z;
}
vec3 dtNormal( vec3 p, vec3 n, float s, float k ) {
  vec3 w = dtWeights( n );
  vec2 gx = texture2D( uDetail, p.zy * s ).rg * 2.0 - 1.0, gy = texture2D( uDetail, p.xz * s ).rg * 2.0 - 1.0, gz = texture2D( uDetail, p.xy * s ).rg * 2.0 - 1.0;
  vec3 d = vec3( 0.0, gx.y, gx.x ) * w.x + vec3( gy.x, 0.0, gy.y ) * w.y + vec3( gz.x, gz.y, 0.0 ) * w.z;
  return normalize( n + d * k );
}
#endif
`;
