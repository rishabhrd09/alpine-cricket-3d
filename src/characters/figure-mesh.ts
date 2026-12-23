// Collects a figure's parts into one set of vertex buffers with three levels of detail.
//
// Attributes: position, normal, uv (metres of cloth, or a photograph's coordinates), aSurf (surface kind, palette entry,
// ambient occlusion, a mask whose meaning belongs to the surface), aLife (the vertex of the face it moves with, and how
// loosely it hangs in the wind), and the usual skin weights. The levels are three index
// lists over the same vertices, so switching costs nothing. Cards (hair, lashes) go in a second group with their own
// material, because only they need alpha.
import * as THREE from 'three';
import type { Part } from './figure-assets.ts';

/** How a vertex is shaded; must match the list in figure-material.ts. */
export const SURF = { SKIN: 0, EYE: 1, CARD: 2, CLOTH: 3, TROUSER: 4, KNIT: 5, SHOE: 6, SOLE: 7, PAD: 8, GLOVE: 9, SHELL: 10, METAL: 11, FOAM: 12, CAP: 13, STRAW: 14, LENS: 15, STRAP: 16, COLLAR: 17, FUR: 18, TEETH: 19 } as const;
/** Entries of the figure's palette uniform. */
export const PAL = { SKIN: 0, SHIRT: 1, TRIM: 2, TROUSERS: 3, CAP: 4, HELMET: 5, PADS: 6, GLOVES: 7, HAIR: 8, BROW: 9, WHITE: 10, BLACK: 11, METAL: 12, SHOE: 13, SOLE: 14, ACCENT: 15 } as const;
export const PALETTE_SIZE = 16;

export interface Range { v0: number; v1: number }
export interface AddOptions { surf: number; pal: number; mask?: number; card?: boolean; /** lowest and highest level that shows the part */ from?: number; to?: number;
  /** the same thing for the other side of the body */ mirror?: boolean;
  /** triangles are kept if this holds at all three corners */ keep?: (x: number, y: number, z: number) => boolean;
  /** reshaped vertices in place of the part's own */ position?: Float32Array; normal?: Float32Array;
  /** the vertex of the shared head that carries each of these */ rides?: Uint16Array | 'self'; ao?: number }

/** aLife.x of everything that is not part of a face. */
export const NO_FACE = 65535;

/** Bone of the opposite side, helpers included. */
const OPPOSITE = Uint8Array.from([0, 1, 2, 3, 4, 5, 10, 11, 12, 13, 6, 7, 8, 9, 17, 18, 19, 14, 15, 16, 21, 20, 23, 22, 27, 28, 29, 24, 25, 26, 32, 33, 30, 31, 35, 34, 37, 36, 39, 38, 41, 40, 43, 42]);

export class MeshBuilder {
  nv = 0;
  pos: Float32Array; nrm: Float32Array; uv: Float32Array; surf: Uint8Array; si: Uint8Array; sw: Uint8Array; life: Uint16Array;
  private readonly tri: [number[], number[], number[]] = [[], [], []];
  private readonly cards: [number[], number[], number[]] = [[], [], []];

  constructor(capacity = 24000) {
    this.pos = new Float32Array(capacity * 3); this.nrm = new Float32Array(capacity * 3); this.uv = new Float32Array(capacity * 2);
    this.surf = new Uint8Array(capacity * 4); this.si = new Uint8Array(capacity * 4); this.sw = new Uint8Array(capacity * 4); this.life = new Uint16Array(capacity * 2);
  }
  private room(n: number): void {
    const cap = this.pos.length / 3;
    if (this.nv + n <= cap) return;
    const c = Math.max(this.nv + n, Math.ceil(cap * 1.5)), grow = <T extends Float32Array | Uint8Array | Uint16Array>(a: T, s: number): T => { const o = new (a.constructor as new (n: number) => T)(c * s); o.set(a); return o; };
    this.pos = grow(this.pos, 3); this.nrm = grow(this.nrm, 3); this.uv = grow(this.uv, 2); this.surf = grow(this.surf, 4); this.si = grow(this.si, 4); this.sw = grow(this.sw, 4); this.life = grow(this.life, 2);
  }

  add(p: Part, o: AddOptions): Range {
    this.room(p.count);
    const v0 = this.nv, n = p.count, P = o.position ?? p.position, N = o.normal ?? p.normal;
    this.pos.set(P, v0 * 3); this.nrm.set(N, v0 * 3);
    if (p.uv) this.uv.set(p.uv, v0 * 2);
    if (p.skinIndex && p.skinWeight) { this.si.set(p.skinIndex, v0 * 4); this.sw.set(p.skinWeight, v0 * 4); }
    if (o.mirror) for (let i = v0; i < v0 + n; i++) { this.pos[i * 3] *= -1; this.nrm[i * 3] *= -1; for (let k = 0; k < 4; k++) this.si[i * 4 + k] = OPPOSITE[this.si[i * 4 + k]]; }
    for (let i = 0; i < n; i++) {
      const s = (v0 + i) * 4;
      this.surf[s] = o.surf; this.surf[s + 1] = o.pal; this.surf[s + 2] = o.ao ?? (p.ao ? p.ao[i] : 255); this.surf[s + 3] = o.mask ?? (p.mask ? p.mask[i * p.maskSize] : 0);
      this.life[(v0 + i) * 2] = o.rides === 'self' ? i : o.rides ? o.rides[i] : NO_FACE;
    }
    this.nv += n;
    const lists = o.card ? this.cards : this.tri, ok = o.keep && Uint8Array.from({ length: n }, (_, i) => (o.keep!(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]) ? 1 : 0)), b = o.mirror ? 2 : 1, c = o.mirror ? 1 : 2;
    for (let l = o.from ?? 0; l <= (o.to ?? 2); l++) {
      const ix = p.lods[Math.min(l, p.lods.length - 1)], out = lists[l];
      for (let k = 0; k < ix.length; k += 3) if (!ok || (ok[ix[k]] && ok[ix[k + 1]] && ok[ix[k + 2]])) out.push(v0 + ix[k], v0 + ix[k + b], v0 + ix[k + c]);
    }
    return { v0, v1: this.nv };
  }

  /** How freely each vertex of a range hangs, 0..1, by its place in the rest pose. */
  loosen(r: Range, by: (x: number, y: number, z: number, v: number) => number): void { for (let i = r.v0; i < r.v1; i++) this.life[i * 2 + 1] = Math.round(65535 * Math.min(1, Math.max(0, by(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2], this.uv[i * 2 + 1])))); }

  /** One vertex of a shape made here; weights are up to two bones. */
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, surf: number, pal: number, mask: number, ao: number, b0: number, b1 = b0, w1 = 0): number {
    this.room(1);
    const i = this.nv++, l = Math.hypot(nx, ny, nz) || 1;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.nrm[i * 3] = nx / l; this.nrm[i * 3 + 1] = ny / l; this.nrm[i * 3 + 2] = nz / l;
    this.uv[i * 2] = u; this.uv[i * 2 + 1] = v;
    this.surf[i * 4] = surf; this.surf[i * 4 + 1] = pal; this.surf[i * 4 + 2] = ao; this.surf[i * 4 + 3] = mask; this.life[i * 2] = NO_FACE;
    const w = Math.round(w1 * 255);
    this.si[i * 4] = b0; this.si[i * 4 + 1] = b1; this.sw[i * 4] = 255 - w; this.sw[i * 4 + 1] = w;
    return i;
  }
  tris(ix: ArrayLike<number>, from = 0, to = 2, card = false): void {
    const lists = card ? this.cards : this.tri;
    for (let l = from; l <= to; l++) for (let k = 0; k < ix.length; k++) lists[l].push(ix[k]);
  }
  triangles(l: number): number { return (this.tri[l].length + this.cards[l].length) / 3; }

  /** One geometry per level, sharing every attribute. */
  build(): THREE.BufferGeometry[] {
    const n = this.nv, a = {
      position: new THREE.BufferAttribute(this.pos.slice(0, n * 3), 3), normal: new THREE.BufferAttribute(new Int8Array(n * 4), 4, true), uv: new THREE.BufferAttribute(this.uv.slice(0, n * 2), 2),
      aSurf: new THREE.BufferAttribute(this.surf.slice(0, n * 4), 4), aLife: new THREE.BufferAttribute(this.life.slice(0, n * 2), 2), skinIndex: new THREE.BufferAttribute(this.si.slice(0, n * 4), 4), skinWeight: new THREE.BufferAttribute(this.sw.slice(0, n * 4), 4, true),
    };
    const q = a.normal.array as Int8Array;
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) q[i * 4 + c] = Math.round(this.nrm[i * 3 + c] * 127);
    const sphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.7);
    return [0, 1, 2].map((l) => {
      const g = new THREE.BufferGeometry(), t = this.tri[l], c = this.cards[l], ix = n > 65535 ? new Uint32Array(t.length + c.length) : new Uint16Array(t.length + c.length);
      ix.set(t); ix.set(c, t.length);
      for (const [k, v] of Object.entries(a)) g.setAttribute(k, v);
      g.setIndex(new THREE.BufferAttribute(ix, 1));
      g.addGroup(0, t.length, 0);
      if (c.length) g.addGroup(t.length, c.length, 1);
      g.boundingSphere = sphere;
      return g;
    });
  }
}
