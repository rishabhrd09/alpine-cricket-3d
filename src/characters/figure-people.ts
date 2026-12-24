// The cast: twenty-one invented people whose heads share one mesh, so any two of them can also be mixed into a third.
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
export const MOODS = ['blink', 'focus', 'surprise', 'smile', 'joy', 'effort', 'dismay'] as const;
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
  /** shape too particular to be given another's hair colour or features */ distinct?: boolean;
  /** only for those whose look asks for this face */ named?: boolean;
}
export const CAST: readonly Person[] = [
  { id: 'm01', tone: 0.3, cuts: ['quiff', 'textured', 'parted'], hair: '#5b3d22', eye: 3 },
  { id: 'm02', tone: 0.8, cuts: ['textured', 'crop', 'quiff'], hair: '#2b1b11', eye: 2 },
  { id: 'm03', tone: 0.1, cuts: ['parted', 'textured', 'waves'], hair: '#8a4a22', eye: 4 },
  { id: 'm04', tone: 1.3, cuts: ['parted', 'textured', 'crop'], hair: '#0d0b0a', eye: 0, distinct: true },
  { id: 'm05', tone: 1.9, cuts: ['quiff', 'curly', 'textured'], hair: '#15100c', eye: 1 },
  { id: 'm06', tone: 2.6, cuts: ['textured', 'quiff', 'parted'], hair: '#0e0b09', eye: 0 },
  { id: 'm07', tone: 3.2, cuts: ['crop', 'quiff', 'textured'], hair: '#0c0a09', eye: 0 },
  { id: 'm08', tone: 3.8, cuts: ['coils', 'curly', 'buzz'], hair: '#0b0908', eye: 0 },
  { id: 'm09', tone: 4.7, cuts: ['buzz', 'coils', 'coils'], hair: '#090807', eye: 0 },
  { id: 'm10', tone: 4.2, cuts: ['coils', 'crop', 'buzz'], hair: '#0b0908', eye: 0 },
  // from the subcontinent: given by name, never by the colour of a skin
  { id: 'm11', tone: 2.0, named: true, cuts: ['quiff'], hair: '#14100e', eye: 0 },
  { id: 'm12', tone: 2.0, named: true, cuts: ['textured', 'parted'], hair: '#14100e', eye: 0 },
  { id: 'm13', tone: 2.2, named: true, cuts: ['quiff', 'parted'], hair: '#110d0c', eye: 0 },
  { id: 'm14', tone: 2.1, named: true, cuts: ['textured', 'quiff'], hair: '#14100e', eye: 0 },
  { id: 'm15', tone: 2.3, named: true, cuts: ['parted', 'quiff'], hair: '#110d0c', eye: 0 },
  { id: 'w01', tone: 0.5, female: true, cuts: ['tail'], hair: '#6b4423', eye: 2 },
  { id: 'w02', tone: 2.7, female: true, cuts: ['tail'], hair: '#0f0b09', eye: 0 },
  { id: 'w03', tone: 4.3, female: true, cuts: ['tail'], hair: '#0a0807', eye: 0 },
  { id: 'u01', tone: 0.7, umpire: true, cuts: ['parted', 'crop'], hair: '#a9a6a0', eye: 3 },
  { id: 'u02', tone: 2.9, umpire: true, cuts: ['parted', 'crop'], hair: '#6f6a64', eye: 0, moustache: true },
  { id: 'u03', tone: 4.3, umpire: true, cuts: ['buzz', 'coils'], hair: '#8c8882', eye: 0 },
];
const FACES: Record<string, URL> = {
  m01: new URL('./assets/face-m01.webp', import.meta.url), m02: new URL('./assets/face-m02.webp', import.meta.url), m03: new URL('./assets/face-m03.webp', import.meta.url), m04: new URL('./assets/face-m04.webp', import.meta.url),
  m05: new URL('./assets/face-m05.webp', import.meta.url), m06: new URL('./assets/face-m06.webp', import.meta.url), m07: new URL('./assets/face-m07.webp', import.meta.url), m08: new URL('./assets/face-m08.webp', import.meta.url),
  m09: new URL('./assets/face-m09.webp', import.meta.url), m10: new URL('./assets/face-m10.webp', import.meta.url), w01: new URL('./assets/face-w01.webp', import.meta.url), w02: new URL('./assets/face-w02.webp', import.meta.url),
  m11: new URL('./assets/face-m11.webp', import.meta.url), m12: new URL('./assets/face-m12.webp', import.meta.url), m13: new URL('./assets/face-m13.webp', import.meta.url), m14: new URL('./assets/face-m14.webp', import.meta.url), m15: new URL('./assets/face-m15.webp', import.meta.url),
  w03: new URL('./assets/face-w03.webp', import.meta.url), u01: new URL('./assets/face-u01.webp', import.meta.url), u02: new URL('./assets/face-u02.webp', import.meta.url), u03: new URL('./assets/face-u03.webp', import.meta.url),
};

/** Skin tones from pale to deep brown, sRGB; the pictures were graded to the same scale. */
const SKINS = ['#e9c1aa', '#d9ab8e', '#bf8d6c', '#a17253', '#7d533c', '#57392b'] as const;
export function skinTone(k: number): THREE.Color {
  const x = Math.min(5, Math.max(0, k)), i = Math.min(SKINS.length - 2, Math.floor(x));
  return new THREE.Color(SKINS[i]).lerp(new THREE.Color(SKINS[i + 1]), x - i);
}

/** Who a figure is: one of the cast, or one of them with a share of another. The same spec always gives the same face. */
export interface Identity { main: Person; other: Person | null; share: number; cut: Cut }
const dark = (css: string | undefined): boolean => { if (!css) return true; const c = new THREE.Color(css); return c.r * 0.21 + c.g * 0.72 + c.b * 0.07 < 0.035; };

export function identify(spec: FigureSpec): Identity {
  const rnd = mulberry32(spec.seed * 6007 + 71);
  for (let i = 0; i < 3; i++) rnd();
  // 'm12' is that face, 'm12+m14*0.3' the same with three tenths of another
  const [first, second = ''] = (spec.person ?? '').split('+'), [mate, part = '0.3'] = second.split('*'), by = (id: string): Person | undefined => CAST.find((p) => p.id === id), forced = by(first);
  let pool = CAST.filter((p) => !p.named && (p.female ?? false) === (spec.female ?? false) && (p.umpire ?? false) === (spec.role === 'umpire' && !spec.female) && (!p.distinct || dark(spec.hairColor)));
  const far = (p: Person): number => Math.abs(p.tone - spec.skin), near = pool.filter((p) => far(p) <= 1.3).sort((a, b) => far(a) - far(b));
  pool = near.length > 1 ? near : pool.sort((a, b) => far(a) - far(b)).slice(0, spec.role === 'umpire' ? 1 : 2);
  const main = forced ?? pool[Math.floor(rnd() * pool.length)], rest = pool.filter((p) => p !== main && !p.distinct), mixed = !forced && !main.distinct && rest.length > 0 && rnd() < 0.7;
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
