// Reads the packed spectators: the bodies, clothes, hair, hats and hand luggage of five outfits, each with one set of
// triangles and a surface for every body shape that wears it, and the pictures they are painted with.
import * as THREE from 'three';
import { unzlibSync } from 'fflate';
import type { BodyShape } from './crowd-rig.ts';

export interface PackedMesh {
  verts: number; triangles: number; index: Uint16Array; uv: Uint16Array; skinIndex: Uint8Array; skinWeight: Uint8Array; part: Uint8Array;
  /** per part: beard on a face, brim on a hat, cloth on a flag */ extra: Uint8Array;
  /** one per body shape: x, y, z and an octahedral normal */ shapes: Uint16Array[];
  /** how far the skin moves when the mouth opens to shout, 0.03 m at full scale; close-up meshes only */ open: Uint8Array | null;
}
export interface Outfit { name: string; shapes: number[]; near: PackedMesh; far: PackedMesh }
export interface CrowdPack { parts: string[]; shapes: BodyShape[]; outfits: Outfit[]; /** men and women as seen from afar: two cuts of clothes for everybody */ minis: { name: string; shapes: number[]; mesh: PackedMesh }[]; lo: [number, number, number]; size: number }

interface MeshHead { n: number; tris: number; idx: number; count: number; uv: number; si: number; sw: number; part: number; x: number; shapes: number[]; open?: number }
interface Head {
  parts: string[]; lo: [number, number, number]; size: number;
  shapes: { name: string; height: number; joints: number[]; hand: number[][]; eye: [number, number, number]; crown: [number, number, number, number] }[];
  outfits: { name: string; shapes: number[]; near: MeshHead; far: MeshHead }[];
  minis: { name: string; shapes: number[]; mesh: MeshHead }[];
}

/** Differences from the last value, one column after another, low bytes before high bytes: what deflate squeezes best. */
function column<T extends Uint16Array | Uint8Array>(b: Uint8Array, at: number, n: number, stride: number, out: T): T {
  for (let c = 0; c < stride; c++) {
    const lo = at + c * n * 2, hi = lo + n;
    let p = 0;
    for (let i = 0; i < n; i++) { const d = b[lo + i] | (b[hi + i] << 8); p = (p + ((d >>> 1) ^ -(d & 1))) & 0xffff; out[i * stride + c] = p; }
  }
  return out;
}
function readMesh(b: Uint8Array, h: MeshHead): PackedMesh {
  const n = h.n, first = column(b, h.shapes[0], n, 4, new Uint16Array(n * 4)), shapes = [first];
  for (const at of h.shapes.slice(1)) { const s = column(b, at, n, 4, new Uint16Array(n * 4)); for (let i = 0; i < n * 4; i += 4) for (let c = 0; c < 3; c++) s[i + c] += first[i + c]; shapes.push(s); }
  return {
    verts: n, triangles: h.tris, index: column(b, h.idx, h.count, 1, new Uint16Array(h.count)), uv: column(b, h.uv, n, 2, new Uint16Array(n * 2)),
    skinIndex: column(b, h.si, n, 4, new Uint8Array(n * 4)), skinWeight: column(b, h.sw, n, 4, new Uint8Array(n * 4)), part: column(b, h.part, n, 1, new Uint8Array(n)),
    extra: column(b, h.x, n, 1, new Uint8Array(n)), shapes, open: h.open === undefined ? null : column(b, h.open, n, 3, new Uint8Array(n * 3)),
  };
}
export function readCrowdPack(file: Uint8Array): CrowdPack {
  const raw = unzlibSync(file), len = new DataView(raw.buffer, raw.byteOffset).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + len))) as Head, b = raw.subarray(4 + len);
  return {
    parts: h.parts, lo: h.lo, size: h.size,
    shapes: h.shapes.map((s) => ({ name: s.name, height: s.height, joints: Float32Array.from(s.joints), hand: [Float32Array.from(s.hand[0]), Float32Array.from(s.hand[1])], eye: s.eye, crown: s.crown })),
    outfits: h.outfits.map((o) => ({ name: o.name, shapes: o.shapes, near: readMesh(b, o.near), far: readMesh(b, o.far) })),
    minis: h.minis.map((o) => ({ name: o.name, shapes: o.shapes, mesh: readMesh(b, o.mesh) })),
  };
}

const LAYERS = [
  new URL('./crowd-assets/layer00.webp', import.meta.url), new URL('./crowd-assets/layer01.webp', import.meta.url), new URL('./crowd-assets/layer02.webp', import.meta.url),
  new URL('./crowd-assets/layer03.webp', import.meta.url), new URL('./crowd-assets/layer04.webp', import.meta.url), new URL('./crowd-assets/layer05.webp', import.meta.url),
  new URL('./crowd-assets/layer06.webp', import.meta.url), new URL('./crowd-assets/layer07.webp', import.meta.url), new URL('./crowd-assets/layer08.webp', import.meta.url),
  new URL('./crowd-assets/layer09.webp', import.meta.url), new URL('./crowd-assets/layer10.webp', import.meta.url),
];
/** Every picture is four grey planes under one another, because browsers spoil colour under low alpha. */
async function readLayer(url: URL, size: number, out: Uint8Array, at: number): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`crowd picture: ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob(), { resizeWidth: size, resizeHeight: size * 4, resizeQuality: 'medium', colorSpaceConversion: 'none' });
  const cv = new OffscreenCanvas(size, size * 4), ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0); bitmap.close();
  const px = ctx.getImageData(0, 0, size, size * 4).data, n = size * size;
  for (let p = 0; p < 4; p++) for (let i = 0, a = p * n * 4, b = at + p; i < n; i++, a += 4, b += 4) out[b] = px[a];
}
export async function loadCrowdPack(size: number, anisotropy: number): Promise<{ pack: CrowdPack; pictures: THREE.DataArrayTexture }> {
  const data = new Uint8Array(size * size * 4 * LAYERS.length);
  const [pack] = await Promise.all([
    fetch(new URL('./crowd-assets/people.bin', import.meta.url)).then(async (r) => { if (!r.ok) throw new Error(`crowd: ${r.status}`); return readCrowdPack(new Uint8Array(await r.arrayBuffer())); }),
    ...LAYERS.map((u, i) => readLayer(u, size, data, i * size * size * 4)),
  ]);
  const t = new THREE.DataArrayTexture(data, size, size, LAYERS.length);
  t.name = 'crowd-pictures'; t.colorSpace = THREE.NoColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = anisotropy; t.unpackAlignment = 1;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
  return { pack, pictures: t };
}
