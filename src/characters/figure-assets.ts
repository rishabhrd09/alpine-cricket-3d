// Reads the packed people: meshes with levels of detail and shape targets, and the photographed skins and eyes.
//
// The pack is one deflated file: a length, a JSON directory, then byte streams (delta coded, low and high bytes apart,
// because that is what deflate squeezes best). Everything here is shared by all figures and never modified.
import * as THREE from 'three';
import { unzlibSync } from 'fflate';
import type { QualityPreset } from '../core/quality.ts';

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
  /** for things that ride on the head: the head vertex each of these follows when a face changes shape */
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
/** Where brows, beard and lips are, over the same box as the skin photographs. */
async function loadFace(w: number, h: number, anisotropy: number): Promise<THREE.DataTexture> {
  const data = new Uint8Array(w * h * 4);
  await readPlanes(new URL('./assets/face.webp', import.meta.url), w, h, 3, data, 0, 4);
  return finish(new THREE.DataTexture(data, w, h), 'face-masks', anisotropy);
}

const SKIN_FILES = {
  'young-caucasian-male': new URL('./assets/skin-young-pale-m.webp', import.meta.url), 'young-asian-male': new URL('./assets/skin-young-warm-m.webp', import.meta.url),
  'middleage-caucasian-male': new URL('./assets/skin-middle-pale-m.webp', import.meta.url), 'middleage-asian-male': new URL('./assets/skin-middle-warm-m.webp', import.meta.url),
  'old-caucasian-male': new URL('./assets/skin-old-pale-m.webp', import.meta.url), 'old-asian-male': new URL('./assets/skin-old-warm-m.webp', import.meta.url),
  'young-caucasian-female': new URL('./assets/skin-young-pale-f.webp', import.meta.url), 'young-asian-female': new URL('./assets/skin-young-warm-f.webp', import.meta.url),
} as const;
export type SkinName = keyof typeof SKIN_FILES;

/** Everything figures share. Skins are fetched together: a side uses most of them, and none is large. */
export class FigureAssets {
  readonly parts: Map<string, Part>;
  readonly eyes: THREE.Texture;
  readonly hair: THREE.Texture;
  readonly skins: Map<SkinName, THREE.Texture>;
  readonly folds: THREE.DataArrayTexture;
  readonly face: THREE.DataTexture;
  /** side of a name-and-number print, px */ readonly printSize: number;
  constructor(parts: Map<string, Part>, eyes: THREE.Texture, hair: THREE.Texture, skins: Map<SkinName, THREE.Texture>, folds: THREE.DataArrayTexture, face: THREE.DataTexture, printSize: number) {
    this.parts = parts; this.eyes = eyes; this.hair = hair; this.skins = skins; this.folds = folds; this.face = face; this.printSize = printSize;
  }
  part(name: string): Part {
    const p = this.parts.get(name);
    if (!p) throw new Error(`figure part missing: ${name}`);
    return p;
  }
  dispose(): void { this.eyes.dispose(); this.hair.dispose(); this.folds.dispose(); this.face.dispose(); for (const t of this.skins.values()) t.dispose(); }
}

export async function loadFigureAssets(q: QualityPreset): Promise<FigureAssets> {
  const pack = fetch(new URL('./assets/figures.bin', import.meta.url)).then(async (r) => { if (!r.ok) throw new Error(`figures: ${r.status}`); return readPack(new Uint8Array(await r.arrayBuffer())); });
  const a = q.anisotropy, names = Object.keys(SKIN_FILES) as SkinName[];
  const fold = q.name === 'ultra' ? 896 : q.name === 'high' ? 768 : q.name === 'medium' ? 512 : 384;
  const [parts, folds, face, eyes, hair, ...skins] = await Promise.all([
    pack, loadFolds(fold, a), loadFace(256, 434, a),
    loadImage(new URL('./assets/eyes.webp', import.meta.url), 'eyes', { srgb: true, anisotropy: a }),
    loadImage(new URL('./assets/hair.webp', import.meta.url), 'hair-cards', { anisotropy: a }),
    ...names.map((n) => loadImage(SKIN_FILES[n], n, { anisotropy: a })),
  ]);
  return new FigureAssets(parts, eyes, hair, new Map(names.map((n, i) => [n, skins[i]])), folds, face, q.name === 'low' ? 256 : 512);
}
