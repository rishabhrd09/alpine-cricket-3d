// Three small tiling textures that every surface in the valley is built from. Each is sampled at several scales and
// rotations at once, so no repeat is ever left standing on its own.
//
//   grain    R, G two unrelated cloudy noises, B clumps with dark gaps between them, A fine speckle
//   crag     RG slope of a fractured, ridged surface (0.5 = level), B its height, A thin dark cracks
//   canopy   RG slope of packed round crowns (or pebbles, at another scale), B their height, A a value per crown
import * as THREE from 'three';
import { clamp01, hash2, mulberry32, smooth } from '../core/math.ts';

export const TILE = 256;

/** Gradient noise that repeats every `period` lattice cells, about -0.7..0.7. */
function lattice(period: number, seed: number): (u: number, v: number) => number {
  const g = new Float32Array(period * period * 2);
  for (let j = 0; j < period; j++) for (let i = 0; i < period; i++) {
    const a = hash2(i, j, seed) * Math.PI * 2;
    g[(j * period + i) * 2] = Math.cos(a);
    g[(j * period + i) * 2 + 1] = Math.sin(a);
  }
  return (u, v) => {
    const x = u * period, y = v * period, i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    const i0 = ((i % period) + period) % period, i1 = (i0 + 1) % period, j0 = (((j % period) + period) % period) * period, j1 = (j0 + period) % (period * period);
    const a = (j0 + i0) * 2, b = (j0 + i1) * 2, c = (j1 + i0) * 2, d = (j1 + i1) * 2;
    const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10), sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const n0 = g[a] * fx + g[a + 1] * fy, n1 = g[b] * (fx - 1) + g[b + 1] * fy;
    const n2 = g[c] * fx + g[c + 1] * (fy - 1), n3 = g[d] * (fx - 1) + g[d + 1] * (fy - 1);
    return n0 + (n1 - n0) * sx + (n2 - n0 + (n0 - n1 - n2 + n3) * sx) * sy;
  };
}

type Field = (u: number, v: number) => number;
function fractal(period: number, octaves: number, seed: number, gain = 0.5): Field {
  const f = Array.from({ length: octaves }, (_, k) => lattice(period << k, seed + k * 17));
  return (u, v) => { let s = 0, a = 1; for (const n of f) { s += a * n(u, v); a *= gain; } return s; };
}
/** Ridged fractal: sharp crests, each octave strongest where the one before it was high. */
function ridged(period: number, octaves: number, seed: number): Field {
  const f = Array.from({ length: octaves }, (_, k) => lattice(period << k, seed + k * 29));
  return (u, v) => {
    let s = 0, a = 1, w = 1;
    for (const n of f) { const r = 1 - Math.min(1, Math.abs(n(u, v)) * 2.1), q = r * r * w; s += a * q; w = clamp01(q * 1.7); a *= 0.55; }
    return s;
  };
}

/** Samples a field over the tile and spreads it so its middle sits at 0.5 and nearly all of it lies in 0..1. */
function fill(f: Field, spread = 2.3): Float32Array {
  const n = TILE, out = new Float32Array(n * n);
  let m = 0, s = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const v = f(i / n, j / n); out[j * n + i] = v; m += v; s += v * v; }
  m /= n * n;
  const k = 0.5 / (spread * Math.sqrt(Math.max(1e-9, s / (n * n) - m * m)));
  for (let q = 0; q < n * n; q++) out[q] = clamp01(0.5 + (out[q] - m) * k);
  return out;
}

const wrap = (i: number): number => (i + TILE) & (TILE - 1);
/** Slope of a tile's height, per texel, scaled into 0..1 bytes round 0.5. */
function slopes(h: Float32Array, gain: number, data: Uint8Array): void {
  const n = TILE;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const q = (j * n + i) * 4;
    const dx = (h[j * n + wrap(i + 1)] - h[j * n + wrap(i - 1)]) * gain, dy = (h[wrap(j + 1) * n + i] - h[wrap(j - 1) * n + i]) * gain;
    data[q] = clamp01(0.5 + dx) * 255; data[q + 1] = clamp01(0.5 + dy) * 255;
  }
}

function texture(data: Uint8Array, name: string, anisotropy: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, TILE, TILE, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.name = name;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

export interface Tiles { grain: THREE.DataTexture; crag: THREE.DataTexture; canopy: THREE.DataTexture; dispose(): void }

export function bakeTiles(anisotropy: number): Tiles {
  const n = TILE, m = n * n;
  const grain = new Uint8Array(m * 4), crag = new Uint8Array(m * 4), canopy = new Uint8Array(m * 4);

  const g1 = fill(fractal(4, 5, 101, 0.56)), g2 = fill(fractal(5, 5, 202, 0.6)), g4 = fill(fractal(48, 2, 303, 0.8));
  const clump = fill((() => { const r = ridged(11, 3, 404); return (u, v) => -r(u, v); })(), 2);
  for (let q = 0; q < m; q++) { grain[q * 4] = g1[q] * 255; grain[q * 4 + 1] = g2[q] * 255; grain[q * 4 + 2] = clump[q] * 255; grain[q * 4 + 3] = g4[q] * 255; }

  const wx = fractal(3, 3, 505), wy = fractal(3, 3, 606), rock = ridged(3, 6, 707), crack = ridged(6, 3, 808);
  const height = fill((u, v) => rock(u + 0.09 * wx(u, v), v + 0.09 * wy(u, v)), 2.1);
  const dark = fill((u, v) => crack(u + 0.05 * wy(u, v), v + 0.05 * wx(u, v)), 1.4);
  slopes(height, 1.9, crag);
  for (let q = 0; q < m; q++) { crag[q * 4 + 2] = height[q] * 255; crag[q * 4 + 3] = 255 * (1 - smooth(0.8, 1, dark[q])); }

  // crowns: jittered points, each a flattened dome of its own size; the tallest one over a texel is the one seen
  const cells = 20, rng = mulberry32(909), px: number[] = [], py: number[] = [], pr: number[] = [], pv: number[] = [];
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    px.push((i + 0.15 + rng() * 0.7) / cells); py.push((j + 0.15 + rng() * 0.7) / cells);
    pr.push((0.52 + rng() * 0.42) / cells); pv.push(rng());
  }
  const dome = new Float32Array(m), rough = fractal(30, 2, 1010);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n, v = (j + 0.5) / n, ci = Math.floor(u * cells), cj = Math.floor(v * cells);
    let best = 0, who = 0.5;
    for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) {
      const k = ((cj + b + cells) % cells) * cells + ((ci + a + cells) % cells);
      let dx = Math.abs(u - px[k]), dy = Math.abs(v - py[k]);
      if (dx > 0.5) dx = 1 - dx;
      if (dy > 0.5) dy = 1 - dy;
      const d2 = (dx * dx + dy * dy) / (pr[k] * pr[k]);
      if (d2 >= 1) continue;
      const h = Math.sqrt(1 - d2) * (0.62 + 0.38 * pv[k]);
      if (h > best) { best = h; who = pv[(k * 7 + 3) % pv.length]; }
    }
    const q = j * n + i;
    dome[q] = clamp01(best * (0.9 + 0.5 * rough(u, v)));
    canopy[q * 4 + 2] = dome[q] * 255; canopy[q * 4 + 3] = who * 255;
  }
  slopes(dome, 1.1, canopy);

  const t = { grain: texture(grain, 'valley-grain', anisotropy), crag: texture(crag, 'valley-crag', anisotropy), canopy: texture(canopy, 'valley-canopy', anisotropy) };
  return { ...t, dispose: () => { t.grain.dispose(); t.crag.dispose(); t.canopy.dispose(); } };
}
