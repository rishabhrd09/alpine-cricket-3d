// The small waves of the lake as a looping flipbook. A patch of wind sea is synthesised once in frequency space, where
// every wave travels at the speed its length dictates, then stepped through one loop and stored as slopes. Sampling the
// same patch at several sizes (and matching speeds) gives moving water from centimetres to tens of metres, and because
// the mean square slope is stored beside the slope, the mipmaps know how much roughness they have averaged away.
import * as THREE from 'three';
import { TAU, gauss, mulberry32 } from '../core/math.ts';

/** Edge of the synthesised patch, metres; seconds and frames in its loop. */
export const RIPPLE_TILE = 6, RIPPLE_LOOP = 2.4, RIPPLE_FRAMES = 32;
const G = 9.81;

/** In-place inverse FFT of `count` rows (stride 1) or columns (stride n) of an n x n complex field. */
function fft(re: Float32Array, im: Float32Array, n: number, stride: number, step: number): void {
  const bits = Math.log2(n);
  for (let line = 0; line < n; line++) {
    const o = line * step;
    for (let i = 0; i < n; i++) {
      let j = 0;
      for (let b = 0, v = i; b < bits; b++, v >>= 1) j = (j << 1) | (v & 1);
      if (j > i) {
        const a = o + i * stride, c = o + j * stride, tr = re[a], ti = im[a];
        re[a] = re[c]; im[a] = im[c]; re[c] = tr; im[c] = ti;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, wr = Math.cos(TAU / size), wi = Math.sin(TAU / size);
      for (let i = 0; i < n; i += size) {
        let cr = 1, ci = 0;
        for (let k = 0; k < half; k++) {
          const a = o + (i + k) * stride, b = a + half * stride;
          const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
          const t = cr * wr - ci * wi;
          ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
  }
}

/**
 * RG slope (3.2 standard deviations full scale), B squared slope / 16, A height. Unit rms slope: the shader sets the
 * sea state. Slope variance is shared evenly between octaves, as in a wind sea, so patches of different size stack.
 */
export function bakeRipples(n: 128 | 256): THREE.DataArrayTexture {
  const rnd = mulberry32(0x9a7e1), N2 = n * n, F = RIPPLE_FRAMES;
  const ar = new Float32Array(N2), ai = new Float32Array(N2), turns = new Float32Array(N2);
  const freq = (i: number): number => (i < n / 2 ? i : i - n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const kx = freq(x), ky = freq(y), r = Math.hypot(kx, ky);
    const g1 = gauss(rnd), g2 = gauss(rnd);
    if (r < 2.2 || r > 31) continue;
    const c = Math.max(0, kx / r), i = y * n + x;
    // most energy runs downwind (+x), a little spreads across it
    const spread = 0.05 + 0.95 * c * c * c, edge = Math.min(1, (r - 2.2) / 1.5) * Math.min(1, (31 - r) / 9);
    const a = Math.sqrt(spread) * edge / (r * r);
    ar[i] = g1 * a; ai[i] = g2 * a;
    turns[i] = Math.max(1, Math.round((Math.sqrt((G * TAU * r) / RIPPLE_TILE) * RIPPLE_LOOP) / TAU));
  }
  const sr = new Float32Array(N2), si = new Float32Array(N2), hr = new Float32Array(N2), hi = new Float32Array(N2);
  const slopes: Float32Array[] = [], heights: Float32Array[] = [];
  for (let f = 0; f < F; f++) {
    sr.fill(0); si.fill(0); hr.fill(0); hi.fill(0);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (turns[i] === 0) continue;
      const ph = (-TAU * turns[i] * f) / F, c = Math.cos(ph), s = Math.sin(ph);
      const r = (ar[i] * c - ai[i] * s) * 0.5, m = (ar[i] * s + ai[i] * c) * 0.5;
      const kx = freq(x), ky = freq(y), j = ((n - y) % n) * n + ((n - x) % n);
      // two real fields per transform: x slope in the real part, y slope in the imaginary part
      sr[i] += -m * kx - r * ky; si[i] += r * kx - m * ky;
      sr[j] += -m * kx + r * ky; si[j] += -r * kx - m * ky;
      hr[i] += r; hi[i] += m; hr[j] += r; hi[j] -= m;
    }
    fft(sr, si, n, 1, n); fft(sr, si, n, n, 1);
    fft(hr, hi, n, 1, n); fft(hr, hi, n, n, 1);
    const s2 = new Float32Array(N2 * 2);
    for (let i = 0; i < N2; i++) { s2[i * 2] = sr[i]; s2[i * 2 + 1] = si[i]; }
    slopes.push(s2);
    heights.push(hr.slice());
  }
  let v = 0, h = 0;
  for (const s of slopes) for (let i = 0; i < s.length; i++) v += s[i] * s[i];
  for (const s of heights) for (let i = 0; i < s.length; i++) h += s[i] * s[i];
  const ks = 1 / Math.sqrt(v / (N2 * F)), kh = 1 / Math.sqrt(h / (N2 * F));
  const d = new Uint8Array(N2 * F * 4), q = (x: number): number => Math.max(0, Math.min(255, Math.round(x * 255)));
  for (let f = 0; f < F; f++) for (let i = 0; i < N2; i++) {
    const sx = slopes[f][i * 2] * ks, sy = slopes[f][i * 2 + 1] * ks, o = (f * N2 + i) * 4;
    d[o] = q(sx / 6.4 + 0.5); d[o + 1] = q(sy / 6.4 + 0.5); d[o + 2] = q((sx * sx + sy * sy) / 16); d[o + 3] = q((heights[f][i] * kh) / 6 + 0.5);
  }
  const t = new THREE.DataArrayTexture(d, n, n, F);
  t.name = 'lake-ripples';
  t.format = THREE.RGBAFormat;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Reads one band of the flipbook in world space. Needs `uTime`. */
export const RIPPLE_GLSL = /* glsl */`
uniform sampler2DArray uRipple;
// world slope (xy), slope variance lost to filtering (z), height in standard deviations (w); \`e\` is the wind direction
vec4 rippleBand( vec2 q, vec2 e, float tile, float phase, float time ) {
  vec2 f = vec2( - e.y, e.x );
  vec2 uv = vec2( dot( q, e ), dot( q, f ) ) / tile + phase;
  float fr = fract( time / ( ${RIPPLE_LOOP.toFixed(3)} * sqrt( tile / ${RIPPLE_TILE.toFixed(1)} ) ) + phase ) * ${RIPPLE_FRAMES.toFixed(1)};
  float i = floor( fr );
  vec4 c = mix( texture( uRipple, vec3( uv, i ) ), texture( uRipple, vec3( uv, mod( i + 1.0, ${RIPPLE_FRAMES.toFixed(1)} ) ) ), fr - i );
  vec2 s = ( c.xy - 0.5 ) * 6.4;
  return vec4( e * s.x + f * s.y, max( c.z * 16.0 - dot( s, s ), 0.0 ), c.w * 6.0 - 3.0 );
}
`;
