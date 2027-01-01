// The cast: twenty-two invented people, sixteen of them players, whose heads share one mesh, so any two of them can also be mixed into a third.
//
// people.bin holds the shared head, everybody's shape, how each face moves (blink, smile, effort ...), eyes, lashes,
// teeth and hair. Each person also has a full-colour skin with the brows in its alpha channel; those pictures are the
// heavy part, so they are fetched as files and only unpacked for people who are actually on the field.
import * as THREE from 'three';
import { clamp01, mulberry32 } from '../core/math.ts';
import { readPack } from './figure-assets.ts';
import type { Part } from './figure-assets.ts';
import type { FigureSpec } from './figure.ts';
import { B } from './skeleton.ts';

/** How a face can move; the order is that of the uniform in the shader. */
export const MOODS = ['blink', 'focus', 'surprise', 'smile', 'joy', 'effort', 'dismay', 'squint', 'talk', 'blow'] as const;
export type MoodName = (typeof MOODS)[number];

export type Cut = 'textured' | 'crop' | 'parted' | 'quiff' | 'curly' | 'waves' | 'buzz' | 'coils' | 'bald' | 'tail';
export interface Person {
  id: string;
  /** skin of the picture, on the scale of FigureSpec.skin */ tone: number;
  female?: boolean; umpire?: boolean;
  /** cuts that suit them */ cuts: readonly Cut[];
  hair: string;
  /** tile of the eye picture: brown, light brown, green, blue, blue green, grey, deep blue, light blue */ eye: number;
  moustache?: boolean;
  /** only for those whose look asks for this face */ named?: boolean;
}
export const CAST: readonly Person[] = [
  // from India: these, like the next two, are given by name, never by the colour of a skin
  { id: 'a01', tone: 1.2, named: true, cuts: ['quiff', 'textured'], hair: '#14100e', eye: 0 },
  { id: 'a02', tone: 1.45, named: true, cuts: ['textured', 'crop'], hair: '#14100e', eye: 0 },
  { id: 'a04', tone: 1.55, named: true, cuts: ['quiff', 'textured'], hair: '#14100e', eye: 0 },
  { id: 'a06', tone: 1.8, named: true, cuts: ['crop', 'textured'], hair: '#14100e', eye: 1 },
  { id: 'a07', tone: 1.35, named: true, cuts: ['parted', 'textured'], hair: '#14100e', eye: 0 },
  { id: 'a09', tone: 1.45, named: true, cuts: ['quiff', 'parted'], hair: '#14100e', eye: 0 },
  // Australia, England, New Zealand, South Africa
  { id: 'b01', tone: 0.95, cuts: ['textured', 'crop', 'parted'], hair: '#4a3018', eye: 3 },
  { id: 'b03', tone: 0.65, cuts: ['textured', 'quiff', 'crop'], hair: '#22160e', eye: 2 },
  { id: 'b05', tone: 0.8, cuts: ['curly', 'textured', 'crop'], hair: '#6e4a26', eye: 4 },
  { id: 'b07', tone: 0.4, cuts: ['crop', 'textured', 'quiff'], hair: '#3a2716', eye: 5 },
  { id: 'b08', tone: 0.35, cuts: ['parted', 'quiff', 'textured'], hair: '#8d6a3c', eye: 7 },
  // the West Indies and South Africa
  { id: 'c02', tone: 3.5, cuts: ['crop', 'coils'], hair: '#0b0908', eye: 0 },
  { id: 'c03', tone: 4.5, cuts: ['coils', 'crop'], hair: '#090807', eye: 0 },
  { id: 'c04', tone: 3.0, cuts: ['curly', 'textured'], hair: '#0d0a08', eye: 1 },
  // the wider subcontinent and the Pacific
  { id: 'd03', tone: 1.9, named: true, cuts: ['crop', 'textured'], hair: '#0f0c0a', eye: 0 },
  { id: 'd04', tone: 2.1, named: true, cuts: ['parted', 'textured'], hair: '#110d0b', eye: 0 },
  // women, and umpires
  { id: 'w01', tone: 0.5, female: true, cuts: ['tail'], hair: '#6b4423', eye: 2 },
  { id: 'w02', tone: 1.8, female: true, cuts: ['tail'], hair: '#0f0b09', eye: 0 },
  { id: 'w03', tone: 4.0, female: true, cuts: ['tail'], hair: '#0a0807', eye: 0 },
  { id: 'u01', tone: 0.7, umpire: true, cuts: ['parted', 'crop'], hair: '#a9a6a0', eye: 3 },
  { id: 'u02', tone: 2.1, umpire: true, cuts: ['parted', 'crop'], hair: '#6f6a64', eye: 0, moustache: true },
  { id: 'u03', tone: 4.0, umpire: true, cuts: ['coils', 'crop'], hair: '#8c8882', eye: 0 },
];
const FACES: Record<string, URL> = {
  a01: new URL('./assets/face-a01.webp', import.meta.url), a02: new URL('./assets/face-a02.webp', import.meta.url), a04: new URL('./assets/face-a04.webp', import.meta.url), a06: new URL('./assets/face-a06.webp', import.meta.url),
  a07: new URL('./assets/face-a07.webp', import.meta.url), a09: new URL('./assets/face-a09.webp', import.meta.url), b01: new URL('./assets/face-b01.webp', import.meta.url), b03: new URL('./assets/face-b03.webp', import.meta.url),
  b05: new URL('./assets/face-b05.webp', import.meta.url), b07: new URL('./assets/face-b07.webp', import.meta.url), b08: new URL('./assets/face-b08.webp', import.meta.url), c02: new URL('./assets/face-c02.webp', import.meta.url),
  c03: new URL('./assets/face-c03.webp', import.meta.url), c04: new URL('./assets/face-c04.webp', import.meta.url), d03: new URL('./assets/face-d03.webp', import.meta.url), d04: new URL('./assets/face-d04.webp', import.meta.url),
  w01: new URL('./assets/face-w01.webp', import.meta.url), w02: new URL('./assets/face-w02.webp', import.meta.url), w03: new URL('./assets/face-w03.webp', import.meta.url), u01: new URL('./assets/face-u01.webp', import.meta.url),
  u02: new URL('./assets/face-u02.webp', import.meta.url), u03: new URL('./assets/face-u03.webp', import.meta.url),
};

/** Skin tones from pale to deep brown, sRGB; the pictures were graded to the same scale. */
const SKINS = ['#e9c1aa', '#d9ab8e', '#bf8d6c', '#a17253', '#7d533c', '#57392b'] as const;
export function skinTone(k: number): THREE.Color {
  const x = Math.min(5, Math.max(0, k)), i = Math.min(SKINS.length - 2, Math.floor(x));
  return new THREE.Color(SKINS[i]).lerp(new THREE.Color(SKINS[i + 1]), x - i);
}

/** Who a figure is: one of the cast, or one of them with a share of another. The same spec always gives the same face. */
export interface Identity { main: Person; other: Person | null; share: number; cut: Cut }

export function identify(spec: FigureSpec): Identity {
  const rnd = mulberry32(spec.seed * 6007 + 71);
  for (let i = 0; i < 3; i++) rnd();
  // 'a02' is that face, 'a02+a07*0.3' the same with three tenths of another
  const [first, second = ''] = (spec.person ?? '').split('+'), [mate, part = '0.3'] = second.split('*'), by = (id: string): Person | undefined => CAST.find((p) => p.id === id), forced = by(first);
  let pool = CAST.filter((p) => !p.named && (p.female ?? false) === (spec.female ?? false) && (p.umpire ?? false) === (spec.role === 'umpire' && !spec.female));
  const far = (p: Person): number => Math.abs(p.tone - spec.skin), near = pool.filter((p) => far(p) <= 1.3).sort((a, b) => far(a) - far(b));
  pool = near.length > 1 ? near : pool.sort((a, b) => far(a) - far(b)).slice(0, spec.role === 'umpire' ? 1 : 2);
  const main = forced ?? pool[Math.floor(rnd() * pool.length)], rest = pool.filter((p) => p !== main), mixed = !forced && rest.length > 0 && rnd() < 0.7;
  const other = forced ? by(mate) ?? null : mixed ? rest[Math.floor(rnd() * rest.length)] : null, share = !other ? 0 : forced ? Number(part) : 0.12 + rnd() * 0.32;
  const named: Record<string, Cut> = { crop: 'crop', buzz: 'buzz', bald: 'bald', side: 'parted', curly: 'curly', long: spec.female ? 'tail' : 'waves', ponytail: 'tail', textured: 'textured', parted: 'parted', quiff: 'quiff', waves: 'waves', coils: 'coils' };
  const cut = spec.hair !== undefined && spec.hair in named ? named[spec.hair] : main.cuts[Math.floor(rnd() * main.cuts.length)];
  return { main, other, share, cut };
}

interface Face { texture: THREE.Texture; blob: Blob; users: number; loading: Promise<void> | null }

const smooth = (a: number, b: number, v: number): number => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/**
 * A neck turns a little at every height between the collar and the jaw, so that is how its skin is shared out between
 * chest, neck and skull. It is worked out from the place of each point alone: points that lie together stay together,
 * also along the seams of the skin's picture, however far the head looks round.
 */
export function limberNeck(head: Part, riders: readonly Part[] = []): void {
  const P = head.position, si = head.skinIndex!, sw = head.skinWeight!, w = new Float32Array(64);
  for (let i = 0; i < head.count; i++) {
    const y = P[i * 3 + 1], t = smooth(1.47, 1.50, y);
    if (t <= 0) continue;
    // the jaw is bone, and hangs lower in front
    const skull = smooth(1.530, 1.605, y + 0.045 * smooth(-0.030, -0.085, P[i * 3 + 2])), chest = (1 - skull) * smooth(1.530, 1.475, y);
    w.fill(0);
    for (let c = 0; c < 4; c++) w[si[i * 4 + c]] += (1 - t) * sw[i * 4 + c];
    w[B.HEAD] += t * 255 * skull; w[B.SPINE2] += t * 255 * chest; w[B.NECK] += t * 255 * (1 - skull - chest);
    let left = 255;
    const top = [...w.keys()].sort((a, b) => w[b] - w[a]).slice(0, 4), sum = top.reduce((s, b) => s + w[b], 0);
    for (let c = 3; c >= 0; c--) { const k = c ? Math.round(w[top[c]] / sum * 255) : left; si[i * 4 + c] = k ? top[c] : 0; sw[i * 4 + c] = k; left -= k; }
  }
  for (const r of riders) for (let i = 0; i < r.count; i++) { const o = r.link![i] * 4; r.skinIndex!.set(si.subarray(o, o + 4), i * 4); r.skinWeight!.set(sw.subarray(o, o + 4), i * 4); }
}

export class Cast {
  readonly parts: Map<string, Part>;
  readonly head: Part;
  private readonly faces: Map<string, Face>;
  private readonly width: number;
  constructor(parts: Map<string, Part>, faces: Map<string, Face>, width: number) { this.parts = parts; this.head = parts.get('head')!; this.faces = faces; this.width = width; }

  static async load(width: number, anisotropy: number): Promise<Cast> {
    const get = async (u: URL): Promise<Response> => { const r = await fetch(u); if (!r.ok) throw new Error(`${u.pathname}: ${r.status}`); return r; };
    const [parts, ...blobs] = await Promise.all([get(new URL('./assets/people.bin', import.meta.url)).then(async (r) => readPack(new Uint8Array(await r.arrayBuffer()))), ...CAST.map((p) => get(FACES[p.id]).then((r) => r.blob()))]);
    const faces = new Map<string, Face>();
    CAST.forEach((p, i) => {
      const t = new THREE.Texture(); t.name = `face-${p.id}`; t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = anisotropy;
      faces.set(p.id, { texture: t, blob: blobs[i], users: 0, loading: null });
    });
    limberNeck(parts.get('head')!, [parts.get('scalp')!, parts.get('beard')!]);
    return new Cast(parts, faces, width);
  }
  part(name: string): Part { const p = this.parts.get(name); if (!p) throw new Error(`people part missing: ${name}`); return p; }

  /** The person's skin; until it is unpacked a plain patch of the right colour stands in. */
  face(p: Person): THREE.Texture {
    const f = this.faces.get(p.id)!;
    f.users++;
    if (!f.loading) {
      const c = skinTone(p.tone).convertLinearToSRGB(), px = new Uint8ClampedArray(4 * 4 * 4);
      for (let i = 0; i < 16; i++) px.set([c.r * 255, c.g * 255, c.b * 255, 255], i * 4);
      f.texture.image = new ImageData(px, 4, 4); f.texture.needsUpdate = true;
      f.loading = createImageBitmap(f.blob, { resizeWidth: this.width, resizeHeight: Math.round(this.width * 1733 / 1024), resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).then((b) => {
        if (f.users === 0) { b.close(); return; }
        // the stand-in had another size, and storage cannot be resized in place
        f.texture.dispose(); f.texture.image = b; f.texture.needsUpdate = true;
      });
    }
    return f.texture;
  }
  release(p: Person): void {
    const f = this.faces.get(p.id)!;
    if (--f.users > 0) return;
    f.texture.dispose();
    if (f.texture.image instanceof ImageBitmap) f.texture.image.close();
    f.loading = null;
  }
  /** Resolves when every face asked for so far is in place. */
  async ready(): Promise<void> { await Promise.all([...this.faces.values()].map((f) => f.loading)); }
  dispose(): void { for (const f of this.faces.values()) { f.texture.dispose(); if (f.texture.image instanceof ImageBitmap) f.texture.image.close(); } }
}
