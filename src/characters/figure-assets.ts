// Reads the packed clothes and equipment, their fold maps, and the pictures every head shares.
//
// The pack is one deflated file: a length, a JSON directory, then byte streams (delta coded, low and high bytes apart,
// because that is what deflate squeezes best). Everything here is shared by all figures and never modified.
import { sculpt } from './figure-anatomy.ts';
import type { Sculpted } from './figure-anatomy.ts';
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
  /** over the face box, in millimetres (see RELIEF in figure-material.ts): folds that are always there, lines of a raised brow, of a smile, of a frown */ relief: THREE.DataTexture;
}
async function loadFaceMaps(low: boolean, a: number): Promise<FaceMaps> {
  const [fine, strands, iris, mask, scalp, relief] = await Promise.all([
    loadPlanes(new URL('./assets/fine.webp', import.meta.url), 'skin-fine', 512, 512, 4, a, true),
    loadPlanes(new URL('./assets/strands.webp', import.meta.url), 'strands', low ? 512 : 1024, low ? 512 : 1024, 3, a),
    loadImage(new URL('./assets/iris.webp', import.meta.url), 'iris', { srgb: true, anisotropy: a }),
    loadPlanes(new URL('./assets/facemask.webp', import.meta.url), 'face-mask', low ? 256 : 512, low ? 434 : 868, 4, a),
    loadPlanes(new URL('./assets/scalp.webp', import.meta.url), 'scalp', 512, 928, 2, a),
    loadPlanes(new URL('./assets/relief.webp', import.meta.url), 'skin-relief', low ? 512 : 1024, low ? 867 : 1733, 4, a),
  ]);
  return { fine, strands, iris, mask, scalp, relief };
}

/**
 * Readies the cloth round a shirt's shoulders for an arm held high or across, as the front one is in every good drive. There the
 * garment is modelled in small sharp folds, and points side by side go with quite different joints: lifted, they are drawn out
 * into a fan of slivers. The folds are calmed, and the pull of chest and arm is shared out evenly over the cloth between them.
 */
export function easeShoulders(p: Part): void {
  const si = p.skinIndex, sw = p.skinWeight, P = p.position, N = p.normal, ix = p.lods[0];
  if (!si || !sw) return;
  // the same place in the cloth on both sides of a seam is one place
  const seen = new Map<string, number>(), at = new Int32Array(p.count), one: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const k = `${Math.round(P[i * 3] * 5000)},${Math.round(P[i * 3 + 1] * 5000)},${Math.round(P[i * 3 + 2] * 5000)}`;
    let j = seen.get(k);
    if (j === undefined) { seen.set(k, (j = one.length)); one.push(i); }
    at[i] = j;
  }
  const n = one.length, X = new Float64Array(n * 3), sides = new Map<number, number>(), near: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) X[i * 3 + c] = P[one[i] * 3 + c];
  for (let t = 0; t < ix.length; t += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
    const u = at[ix[t + a]], v = at[ix[t + b]], k = Math.min(u, v) * n + Math.max(u, v), had = sides.get(k) ?? 0;
    if (u === v) continue;
    if (!had) { near[u].push(v); near[v].push(u); }
    sides.set(k, had + 1);
  }
  const rim = [...sides].flatMap(([k, c]) => (c === 1 ? [Math.floor(k / n), k % n] : [])), gap = (i: number, j: number): number => Math.hypot(X[i * 3] - X[j * 3], X[i * 3 + 1] - X[j * 3 + 1], X[i * 3 + 2] - X[j * 3 + 2]);
  const ease = (t: number): number => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };
  /** 1 at a place `y` up and `z` back beside the chest, 0 well away from it */
  const zone = (i: number, x: number, y: number, z: number, rx: number, ry: number, rz: number, a: number, b: number): number => ease((b - Math.hypot((Math.abs(X[i * 3]) - x) / rx, (X[i * 3 + 1] - y) / ry, (X[i * 3 + 2] - z) / rz)) / (b - a));
  // the armpit, the hollow in front of the shoulder that closes as an arm comes across the chest, and the top of the shoulder above it
  const pull = Array.from({ length: n }, (_, i) => Math.max(zone(i, 0.165, 1.30, -0.02, 0.10, 0.16, 0.20, 0.5, 1.4), zone(i, 0.135, 1.44, -0.06, 0.08, 0.10, 0.10, 0.5, 1.4), zone(i, 0.13, 1.515, -0.03, 0.09, 0.08, 0.10, 0.5, 1.4)));
  const calm = Array.from({ length: n }, (_, i) => Math.max(zone(i, 0.165, 1.30, -0.02, 0.07, 0.09, 0.14, 0.4, 1.3), zone(i, 0.135, 1.44, -0.07, 0.06, 0.08, 0.06, 0.4, 1.3), zone(i, 0.13, 1.515, -0.04, 0.075, 0.07, 0.08, 0.5, 1.3)));
  for (let i = 0; i < n; i++) if (calm[i] > 0) { let d = 1; for (const j of rim) d = Math.min(d, gap(i, j)); calm[i] *= ease((d - 0.004) / 0.035); }        // a hem stays where it was cut
  const free = pull.flatMap((k, i) => (k > 0 && near[i].length ? [i] : [])), folds = free.filter((i) => calm[i] > 0);

  const next = new Float64Array(n * 3);
  for (let r = 0; r < 30; r++) {
    for (const i of folds) for (let c = 0; c < 3; c++) { let s = 0; for (const j of near[i]) s += X[j * 3 + c]; next[i * 3 + c] = X[i * 3 + c] + (s / near[i].length - X[i * 3 + c]) * 0.6 * calm[i]; }
    for (const i of folds) for (let c = 0; c < 3; c++) X[i * 3 + c] = next[i * 3 + c];
  }
  const face = new Float64Array(n * 3);
  for (let t = 0; t < ix.length; t += 3) {
    const [a, b, c] = [at[ix[t]] * 3, at[ix[t + 1]] * 3, at[ix[t + 2]] * 3], ux = X[b] - X[a], uy = X[b + 1] - X[a + 1], uz = X[b + 2] - X[a + 2], vx = X[c] - X[a], vy = X[c + 1] - X[a + 1], vz = X[c + 2] - X[a + 2];
    for (const o of [a, b, c]) { face[o] += uy * vz - uz * vy; face[o + 1] += uz * vx - ux * vz; face[o + 2] += ux * vy - uy * vx; }
  }

  // joints that have a say here, and how much of one each place has
  const joints = [...new Set(free.flatMap((i) => [i, ...near[i]]).flatMap((i) => [0, 1, 2, 3].map((c) => si[one[i] * 4 + c])))], m = joints.length;
  let W = new Float64Array(n * m), V = new Float64Array(n * m);
  for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) { const b = joints.indexOf(si[one[i] * 4 + c]); if (b >= 0) W[i * m + b] += sw[one[i] * 4 + c] / 255; }
  const part = near.map((l, i) => l.map((j) => (pull[i] > 0 ? 1 / Math.max(0.002, gap(i, j)) : 0))), total = part.map((l) => l.reduce((a, b) => a + b, 0));
  V.set(W);
  for (let r = 0; r < 60; r++) {
    for (const i of free) for (let b = 0; b < m; b++) { let s = 0; for (let j = 0; j < near[i].length; j++) s += W[near[i][j] * m + b] * part[i][j]; V[i * m + b] = W[i * m + b] + (s / total[i] - W[i * m + b]) * 0.7 * pull[i]; }
    [W, V] = [V, W];
  }
  for (let i = 0; i < p.count; i++) {
    const g = at[i];
    if (!(pull[g] > 0) || !near[g].length) continue;
    // Four joints fit. Taking off what the fifth has lets one fade out before another takes its place; cut short, it would leave a jagged line.
    const best = joints.map((_, b) => b).sort((a, b) => W[g * m + b] - W[g * m + a]), fifth = m > 4 ? W[g * m + best[4]] : 0, w = best.slice(0, 4).map((b) => W[g * m + b] - fifth), sum = w.reduce((a, b) => a + b, 0);
    let left = 255;
    for (let c = 3; c >= 0; c--) { const v = c ? Math.round((w[c] / sum) * 255) : left; si[i * 4 + c] = joints[best[c]]; sw[i * 4 + c] = v; left -= v; }
    if (!(calm[g] > 0)) continue;
    const k = ease(calm[g] * 2), l = Math.hypot(face[g * 3], face[g * 3 + 1], face[g * 3 + 2]) || 1, q = [0, 1, 2].map((c) => N[i * 3 + c] * (1 - k) + (face[g * 3 + c] / l) * k), e = Math.hypot(q[0], q[1], q[2]) || 1;
    for (let c = 0; c < 3; c++) { P[i * 3 + c] = X[g * 3 + c]; N[i * 3 + c] = q[c] / e; }
  }
}

/** Everything figures share. */
export class FigureAssets {
  readonly parts: Map<string, Part>;
  /** heads, faces and hair */ readonly cast: Cast;
  readonly maps: FaceMaps;
  readonly folds: THREE.DataArrayTexture;
  /** side of a name-and-number print, px */ readonly printSize: number;
  constructor(parts: Map<string, Part>, cast: Cast, maps: FaceMaps, folds: THREE.DataArrayTexture, printSize: number) { this.parts = parts; this.cast = cast; this.maps = maps; this.folds = folds; this.printSize = printSize; }
  private readonly shaped = new Map<string, Sculpted>();
  /** An arm or a hand with what lies under its skin, worked out the first time it is asked for. */
  limb(name: string): Sculpted { let s = this.shaped.get(name); if (!s) this.shaped.set(name, (s = sculpt(this.part(name), name.startsWith('arm')))); return s; }
  part(name: string): Part {
    const p = this.parts.get(name);
    if (!p) throw new Error(`figure part missing: ${name}`);
    return p;
  }
  dispose(): void { this.cast.dispose(); this.folds.dispose(); for (const t of Object.values(this.maps) as THREE.Texture[]) t.dispose(); }
}

/** Trousers at the knee: what bends there bends together, or single corners of the cloth stand out like thorns. */
export function easeKnees(p: Part): void { const e = rise; easeCloth(p, (_x, y) => e(0.33, 0.42, y) * e(0.74, 0.64, y), 6, 2); }
/** And between the legs: on a long stride each side goes with its own thigh, so the cloth in the middle shares the pull instead of being torn into slivers. */
export function easeHips(p: Part): void { easeCloth(p, (x, y, z) => rise(1.5, 0.6, Math.hypot(x / 0.10, (y - 0.80) / 0.11, z / 0.15)), 90, 10); }
const rise = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Shares out the pull of the bones, and calms the folds, over the part of the cloth where `where` is above zero. */
function easeCloth(p: Part, where: (x: number, y: number, z: number) => number, passes: number, calm: number): void {
  const si = p.skinIndex, sw = p.skinWeight, P = p.position, ix = p.lods[0], BONES = 48;
  if (!si || !sw) return;
  const seen = new Map<string, number>(), at = new Int32Array(p.count), near: Set<number>[] = [], first: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const k = [0, 1, 2].map((c) => Math.round(P[i * 3 + c] * 5000)).join();
    let j = seen.get(k); if (j === undefined) { seen.set(k, (j = first.length)); first.push(i); near.push(new Set()); } at[i] = j;
  }
  for (let t = 0; t < ix.length; t += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const u = at[ix[t + a]], v = at[ix[t + b]]; if (u !== v) { near[u].add(v); near[v].add(u); } }
  const n = first.length;
  let W = new Float32Array(n * BONES), X = new Float32Array(n * 3);
  for (let j = 0; j < n; j++) { const i = first[j]; for (let c = 0; c < 4; c++) W[j * BONES + si[i * 4 + c]] += sw[i * 4 + c] / 255; for (let c = 0; c < 3; c++) X[j * 3 + c] = P[i * 3 + c]; }
  const share = first.map((i) => where(P[i * 3], P[i * 3 + 1], P[i * 3 + 2])), zone = (j: number): number => share[j];
  for (let pass = 0; pass < passes; pass++) {
    const V = new Float32Array(W), Y = new Float32Array(X);
    for (let j = 0; j < n; j++) {
      const f = 0.6 * zone(j), m = near[j].size; if (f <= 0 || !m) continue;
      for (let b = 0; b < BONES; b++) { let s = 0; for (const k of near[j]) s += W[k * BONES + b]; V[j * BONES + b] += f * (s / m - W[j * BONES + b]); }
      if (pass < calm) for (let c = 0; c < 3; c++) { let s = 0; for (const k of near[j]) s += X[k * 3 + c]; Y[j * 3 + c] += 0.6 * f * (s / m - X[j * 3 + c]); }
    }
    W = V; X = Y;
  }
  for (let i = 0; i < p.count; i++) {
    const j = at[i]; if (zone(j) <= 0) continue;
    const top = Array.from({ length: BONES }, (_, b) => b).filter((b) => W[j * BONES + b] > 0.004).sort((a, b) => W[j * BONES + b] - W[j * BONES + a]).slice(0, 4), sum = top.reduce((s, b) => s + W[j * BONES + b], 0) || 1; let left = 255;
    for (let c = 0; c < 4; c++) { const w = c >= top.length ? 0 : c === top.length - 1 ? left : Math.min(left, Math.round((W[j * BONES + top[c]] / sum) * 255)); si[i * 4 + c] = top[c] ?? 0; sw[i * 4 + c] = w; left -= w; }
    for (let c = 0; c < 3; c++) P[i * 3 + c] = X[j * 3 + c];
  }
}

/** Closes the small holes in a shell; the open edge all the way round it, which is the longest, stays. */
export function mend(p: Part, most = 40): void {
  const P = p.position, seen = new Map<string, number>(), at = new Int32Array(p.count);
  for (let i = 0; i < p.count; i++) { const k = [0, 1, 2].map((c) => Math.round(P[i * 3 + c] * 5000)).join(); let j = seen.get(k); if (j === undefined) seen.set(k, (j = seen.size)); at[i] = j; }
  p.lods = p.lods.map((ix) => {
    const edges = new Set<string>(), all: number[][] = [], next = new Map<number, number[]>(), loops: number[][] = [], used = new Set<number>();
    for (let t = 0; t < ix.length; t += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const u = at[ix[t + a]], v = at[ix[t + b]]; if (u !== v) { edges.add(`${u}>${v}`); all.push([u, v, ix[t + b]]); } }
    for (const [u, v, i] of all) if (!edges.has(`${v}>${u}`)) next.set(u, [v, i]);
    for (const s of next.keys()) {
      const l: number[] = []; let c = s;
      while (next.has(c) && !used.has(c)) { used.add(c); const [v, i] = next.get(c)!; l.push(i); c = v; }
      if (c === s && l.length > 2) loops.push(l);
    }
    const longest = Math.max(0, ...loops.map((l) => l.length)), extra: number[] = [];
    for (const l of loops) {
      if (l.length === longest || l.length > most) continue;
      // cut the smallest corner off again and again
      const q = [...l], far = (a: number, b: number): number => Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]);
      while (q.length > 2) { let k = 0, best = Infinity; for (let i = 0; i < q.length; i++) { const d = far(q[(i + q.length - 1) % q.length], q[(i + 1) % q.length]); if (d < best) { best = d; k = i; } } extra.push(q[(k + 1) % q.length], q[k], q[(k + q.length - 1) % q.length]); q.splice(k, 1); }
    }
    if (!extra.length) return ix;
    const out = new Uint16Array(ix.length + extra.length); out.set(ix); out.set(extra, ix.length); return out;
  });
}

export async function loadFigureAssets(q: QualityPreset): Promise<FigureAssets> {
  const pack = fetch(new URL('./assets/figures.bin', import.meta.url)).then(async (r) => { if (!r.ok) throw new Error(`figures: ${r.status}`); return readPack(new Uint8Array(await r.arrayBuffer())); });
  const a = q.anisotropy, low = q.name === 'low';
  const fold = q.name === 'ultra' ? 896 : q.name === 'high' ? 768 : q.name === 'medium' ? 512 : 384, face = q.name === 'ultra' ? 1024 : q.name === 'high' ? 768 : q.name === 'medium' ? 512 : 320;
  const [parts, cast, maps, folds] = await Promise.all([pack, Cast.load(face, a), loadFaceMaps(low, a), loadFolds(fold, a)]);
  for (const n of ['shirtS', 'shirtU', 'shirtL', 'jumper']) { const c = parts.get(n); if (c) easeShoulders(c); }
  for (const n of ['trousers', 'trousersB']) { const c = parts.get(n); if (c) { easeKnees(c); easeHips(c); } }
  for (const n of ['pad-face', 'keeperpad-face']) { const c = parts.get(n); if (c) mend(c); }
  return new FigureAssets(parts, cast, maps, folds, low ? 256 : 512);
}
