// Reads the packed clothes and equipment, their fold maps, and the pictures every head shares.
//
// The pack is one deflated file: a length, a JSON directory, then byte streams (delta coded, low and high bytes apart,
// because that is what deflate squeezes best). Everything here is shared by all figures and never modified.
import * as THREE from 'three';
import { unzlibSync } from 'fflate';
import type { QualityPreset } from '../core/quality.ts';
import { Cast } from './figure-people.ts';

export interface Part {
  name: string;
  count: number;
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array | null;
  ao: Uint8Array | null;
  mask: Uint8Array | null;
  maskSize: number;
  skinIndex: Uint8Array | null;
  skinWeight: Uint8Array | null;
  /** triangle lists into the same vertices, finest first */
  lods: Uint16Array[];
  morphs: Map<string, { scale: number; delta: Int16Array }>;
  /** for things that ride on the head: the head vertex each of these goes with */
  link: Uint16Array | null;
  extra: Record<string, number[]>;
}

interface PartHead {
  name: string; n: number; min: number[]; size: number[]; pos: number; nrm: number;
  uvMin?: number[]; uvSize?: number[]; uv?: number; ao?: number; mask?: number; maskSize?: number; si?: number; sw?: number; link?: number;
  lods: { count: number; at: number }[]; morphs?: { name: string; scale: number; at: number }[]; extra?: Record<string, number[]>;
}

function words(b: Uint8Array, at: number, n: number, stride: number): Uint16Array {
  const out = new Uint16Array(n * stride);
  for (let c = 0; c < stride; c++) {
    const lo = at + c * n * 2, hi = lo + n;
    let p = 0;
    for (let i = 0; i < n; i++) { const d = b[lo + i] | (b[hi + i] << 8); p = (p + ((d >>> 1) ^ -(d & 1))) & 0xffff; out[i * stride + c] = p; }
  }
  return out;
}
function octets(b: Uint8Array, at: number, n: number, stride: number, delta: boolean): Uint8Array {
  const out = new Uint8Array(n * stride);
  for (let c = 0; c < stride; c++) {
    let p = 0;
    for (let i = 0; i < n; i++) { const v = b[at + c * n + i]; p = delta ? (p + v) & 255 : v; out[i * stride + c] = p; }
  }
  return out;
}

export function readPack(file: Uint8Array): Map<string, Part> {
  const raw = unzlibSync(file), len = new DataView(raw.buffer, raw.byteOffset).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + len))) as { parts: PartHead[] }, b = raw.subarray(4 + len);
  const out = new Map<string, Part>();
  for (const h of head.parts) {
    const n = h.n, q = words(b, h.pos, n, 3), position = new Float32Array(n * 3), normal = new Float32Array(n * 3), oct = words(b, h.nrm, n, 2);
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) position[i * 3 + c] = h.min[c] + (q[i * 3 + c] / 65535) * h.size[c];
      let x = (oct[i * 2] / 1023) * 2 - 1, y = (oct[i * 2 + 1] / 1023) * 2 - 1;
      const z = 1 - Math.abs(x) - Math.abs(y);
      if (z < 0) { const ox = x; x = (1 - Math.abs(y)) * (x < 0 ? -1 : 1); y = (1 - Math.abs(ox)) * (y < 0 ? -1 : 1); }
      const l = Math.hypot(x, y, z) || 1;
      normal[i * 3] = x / l; normal[i * 3 + 1] = y / l; normal[i * 3 + 2] = z / l;
    }
    let uv: Float32Array | null = null;
    if (h.uv !== undefined) { const u = words(b, h.uv, n, 2); uv = new Float32Array(n * 2); for (let i = 0; i < n * 2; i++) uv[i] = h.uvMin![i & 1] + (u[i] / 65535) * h.uvSize![i & 1]; }
    out.set(h.name, {
      name: h.name, count: n, position, normal, uv, ao: h.ao === undefined ? null : octets(b, h.ao, n, 1, true),
      mask: h.mask === undefined ? null : octets(b, h.mask, n, h.maskSize ?? 1, true), maskSize: h.maskSize ?? 0,
      skinIndex: h.si === undefined ? null : octets(b, h.si, n, 4, false), skinWeight: h.sw === undefined ? null : octets(b, h.sw, n, 4, true),
      lods: h.lods.map((l) => words(b, l.at, l.count, 1)),
      morphs: new Map((h.morphs ?? []).map((m) => [m.name, { scale: m.scale, delta: new Int16Array(words(b, m.at, n, 3).buffer) }])),
      link: h.link === undefined ? null : words(b, h.link, n, 1), extra: h.extra ?? {},
    });
  }
  return out;
}

export interface TextureOptions { srgb?: boolean; repeat?: boolean; anisotropy?: number; size?: number }

/** Uploads an image whose first row is v = 0. */
export async function loadImage(url: URL, name: string, o: TextureOptions = {}): Promise<THREE.Texture> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const t = new THREE.Texture(bitmap);
  t.name = name;
  t.flipY = false;
  t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = o.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = o.anisotropy ?? 4;
  t.needsUpdate = true;
  return t;
}

/** Garments with a map of their folds, in the order of the texture's layers. */
export const FOLDS = ['shirtS', 'shirtU', 'shirtL', 'jumper', 'trousers', 'trousersB'] as const;
const FOLD_FILES = [
  new URL('./assets/cloth-shirtS.webp', import.meta.url), new URL('./assets/cloth-shirtU.webp', import.meta.url), new URL('./assets/cloth-shirtL.webp', import.meta.url),
  new URL('./assets/cloth-jumper.webp', import.meta.url), new URL('./assets/cloth-trousers.webp', import.meta.url), new URL('./assets/cloth-trousersB.webp', import.meta.url),
];

/** Reads an image made of `planes` grey pictures under one another into interleaved bytes, `w` by `h` each. */
async function readPlanes(url: URL, w: number, h: number, planes: number, out: Uint8Array, at: number, stride: number): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url.pathname}: ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob(), { resizeWidth: w, resizeHeight: h * planes, resizeQuality: 'medium', colorSpaceConversion: 'none' });
  const canvas = new OffscreenCanvas(w, h * planes), ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const px = ctx.getImageData(0, 0, w, h * planes).data, n = w * h;
  for (let p = 0; p < planes; p++) for (let i = 0, a = p * n * 4, b = at + p; i < n; i++, a += 4, b += stride) out[b] = px[a];
}
function finish<T extends THREE.Texture>(t: T, name: string, anisotropy: number): T {
  t.name = name; t.colorSpace = THREE.NoColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = anisotropy; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}
/** Fold maps: normal x and y, openness, distance to the nearest seam or hem (4 cm full scale). */
async function loadFolds(size: number, anisotropy: number): Promise<THREE.DataArrayTexture> {
  const layer = size * size * 4, data = new Uint8Array(layer * FOLD_FILES.length);
  await Promise.all(FOLD_FILES.map((u, i) => readPlanes(u, size, size, 4, data, layer * i, 4)));
  return finish(new THREE.DataArrayTexture(data, size, size, FOLD_FILES.length), 'cloth-folds', anisotropy);
}
/** Several grey planes stored under one another in one picture, as the channels of a texture. */
async function loadPlanes(url: URL, name: string, w: number, h: number, planes: number, anisotropy: number, repeat = false): Promise<THREE.DataTexture> {
  const data = new Uint8Array(w * h * 4).fill(255);
  await readPlanes(url, w, h, planes, data, 0, 4);
  const t = finish(new THREE.DataTexture(data, w, h), name, anisotropy);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
/** Pictures shared by every head, all without colour of their own except the irises. */
export interface FaceMaps {
  /** tiles over 24 mm of skin: stubble, longer hairs, pores, clumps */ fine: THREE.DataTexture;
  /** hair cards: coverage, light on the strand, strand number */ strands: THREE.DataTexture;
  iris: THREE.Texture;
  /** over the face box: beard, moustache, lips, sun cream */ mask: THREE.DataTexture;
  /** over the head's whole chart: density of hair, height above its edge */ scalp: THREE.DataTexture;
}
async function loadFaceMaps(low: boolean, a: number): Promise<FaceMaps> {
  const [fine, strands, iris, mask, scalp] = await Promise.all([
    loadPlanes(new URL('./assets/fine.webp', import.meta.url), 'skin-fine', 512, 512, 4, a, true),
    loadPlanes(new URL('./assets/strands.webp', import.meta.url), 'strands', low ? 512 : 1024, low ? 512 : 1024, 3, a),
    loadImage(new URL('./assets/iris.webp', import.meta.url), 'iris', { srgb: true, anisotropy: a }),
    loadPlanes(new URL('./assets/facemask.webp', import.meta.url), 'face-mask', low ? 256 : 512, low ? 434 : 868, 4, a),
    loadPlanes(new URL('./assets/scalp.webp', import.meta.url), 'scalp', 512, 928, 2, a),
  ]);
  return { fine, strands, iris, mask, scalp };
}

/** Everything figures share. */
export class FigureAssets {
  readonly parts: Map<string, Part>;
  /** heads, faces and hair */ readonly cast: Cast;
  readonly maps: FaceMaps;
  readonly folds: THREE.DataArrayTexture;
  /** side of a name-and-number print, px */ readonly printSize: number;
  constructor(parts: Map<string, Part>, cast: Cast, maps: FaceMaps, folds: THREE.DataArrayTexture, printSize: number) { this.parts = parts; this.cast = cast; this.maps = maps; this.folds = folds; this.printSize = printSize; }
  part(name: string): Part {
    const p = this.parts.get(name);
    if (!p) throw new Error(`figure part missing: ${name}`);
    return p;
  }
  dispose(): void { this.cast.dispose(); this.folds.dispose(); for (const t of Object.values(this.maps) as THREE.Texture[]) t.dispose(); }
}

export async function loadFigureAssets(q: QualityPreset): Promise<FigureAssets> {
  const pack = fetch(new URL('./assets/figures.bin', import.meta.url)).then(async (r) => { if (!r.ok) throw new Error(`figures: ${r.status}`); return readPack(new Uint8Array(await r.arrayBuffer())); });
  const a = q.anisotropy, low = q.name === 'low';
  const fold = q.name === 'ultra' ? 896 : q.name === 'high' ? 768 : q.name === 'medium' ? 512 : 384, face = q.name === 'ultra' ? 1024 : q.name === 'high' ? 768 : q.name === 'medium' ? 512 : 320;
  const [parts, cast, maps, folds] = await Promise.all([pack, Cast.load(face, a), loadFaceMaps(low, a), loadFolds(fold, a)]);
  return new FigureAssets(parts, cast, maps, folds, low ? 256 : 512);
}
