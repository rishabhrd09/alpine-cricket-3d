// Builds one cricketer: a head of their own, clothes and equipment for the role, assembled into one mesh.
import * as THREE from 'three';
import { clamp01, mulberry32 } from '../core/math.ts';
import type { FigureSpec } from './figure.ts';
import { FOLDS } from './figure-assets.ts';
import type { FigureAssets, Part, SkinName } from './figure-assets.ts';
import { follow, followEyes, shapeHead } from './figure-head.ts';
import type { HeadShape } from './figure-head.ts';
import { makeFigureUniforms } from './figure-material.ts';
import type { FigureUniforms } from './figure-material.ts';
import { MeshBuilder, PAL, SURF } from './figure-mesh.ts';
import { makePrint } from './figure-print.ts';
import { B } from './skeleton.ts';

/** Skin tones from pale to deep brown, sRGB, matched to the median of the photographed skins. */
const SKINS = ['#e3b99c', '#d3a280', '#ba8763', '#9a6848', '#774c33', '#523324'] as const;

export function skinTone(k: number): THREE.Color {
  const x = clamp01(k / 5) * (SKINS.length - 1), i = Math.min(SKINS.length - 2, Math.floor(x));
  return new THREE.Color(SKINS[i]).lerp(new THREE.Color(SKINS[i + 1]), x - i);
}
/** Styles a FigureSpec may name; anything else picks one from the seed. */
const STYLES: Record<string, string | null> = { crop: null, buzz: null, bald: null, short: 'hair-short02', side: 'hair-short01', curly: 'hair-short04', long: 'hair-long01', ponytail: 'hair-ponytail01' };

/** Lower edge of what is worn on the head: hair above it is out of sight. */
const RIM: Record<string, (z: number) => number> = { cap: (z) => 1.7025 - 0.235 * (z + 0.06), hat: (z) => 1.699 - 0.1 * (z + 0.06), helmet: () => 1.612 };

const smooth = (a: number, b: number, v: number): number => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

export function dressFigure(spec: FigureSpec, assets: FigureAssets): { geometry: THREE.BufferGeometry[]; uniforms: FigureUniforms; print: THREE.Texture } {
  const rnd = mulberry32(spec.seed * 7919 + 11), umpire = spec.role === 'umpire', k = spec.kit, whites = k.style === 'whites', m = new MeshBuilder(), part = (n: string) => assets.part(n);
  const old = umpire ? (rnd() < 0.5 ? 2 : 1) : rnd() < 0.68 ? 0 : 1, warm = spec.skin >= 1.6, age = (['young', 'middleage', 'old'] as const)[spec.female ? 0 : old];
  const skin: SkinName = spec.female ? (warm ? 'young-asian-female' : 'young-caucasian-female') : (`${age}-${warm ? 'asian' : 'caucasian'}-male` as SkinName);
  const print = makePrint(spec, assets.printSize), u = makeFigureUniforms(assets, assets.skins.get(skin)!, print), pal = u.uPal.value, c = new THREE.Color();
  const set = (i: number, css: string, gain = 1): void => { c.set(css); pal[i].set(c.r * gain, c.g * gain, c.b * gain, 1); };
  const tone = skinTone(spec.skin);
  pal[PAL.SKIN].set(tone.r, tone.g, tone.b, 1);
  // cotton in the sun is bright but not paper: whites stay under the point where the film clips
  const wash = (css: string): number => { c.set(css); const l = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722; return l > 0.6 ? 0.66 / l : 1; };
  set(PAL.SHIRT, k.shirt, wash(k.shirt)); set(PAL.TRIM, k.trim); set(PAL.TROUSERS, k.trousers, wash(k.trousers)); set(PAL.CAP, k.cap); set(PAL.HELMET, k.helmet); set(PAL.PADS, k.pads, wash(k.pads)); set(PAL.GLOVES, k.gloves, wash(k.gloves));
  const natural = warm ? (rnd() < 0.8 ? '#0f0c0a' : '#1c130d') : ['#15100c', '#2c1d12', '#4a3018', '#6d4a26', '#8a6a3c'][Math.floor(rnd() * 5)], hairCss = spec.hairColor ?? (old === 2 ? '#8b8883' : natural);
  set(PAL.HAIR, hairCss); set(PAL.BROW, hairCss, 0.6); set(PAL.WHITE, '#dad8d0'); set(PAL.BLACK, '#121314'); set(PAL.METAL, '#8d9197'); set(PAL.SHOE, umpire ? '#151517' : '#dcdcd8'); set(PAL.SOLE, umpire ? '#101010' : whites ? '#b9bdc0' : k.trim); set(PAL.ACCENT, k.trim);
  const beard = spec.female ? 0 : clamp01(spec.beard ?? 0), gear = spec.headgear, style = spec.hair && spec.hair in STYLES ? spec.hair : spec.female ? (rnd() < 0.72 ? 'ponytail' : 'long') : (['crop', 'short', 'side', 'short', 'crop', 'curly', 'buzz'] as const)[Math.floor(rnd() * 7)];
  u.uFig.value.set(0, 0, rnd(), whites ? 1 : 0);
  u.uFace.value.set(warm ? (rnd() < 0.5 ? 0 : 1) : Math.floor(rnd() * 5), 5, beard, spec.female ? 0 : 0.18 + rnd() * 0.4);
  // the side's printed pattern follows its colours, so a team matches
  let team = 0; for (const ch of k.shirt + k.trim) team = (team * 31 + ch.charCodeAt(0)) >>> 0;
  u.uWear.value.set(gear === 'cap' ? 1 : gear === 'helmet' ? 2 : gear === 'hat' ? 3 : 0, umpire ? 3 : team % 3, style === 'bald' ? 0.25 : style === 'buzz' ? 0.8 : 1, spec.female ? 1 : 0);

  // head, with nothing kept that a helmet or cap covers for good
  const face = shapeHead(part('head'), spec, old * 0.5, rnd), rim = RIM[gear];
  const covered = gear === 'none' ? undefined : (x: number, y: number, z: number): boolean => y < (gear === 'helmet' ? 1.735 : rim(z) + 0.02) || (gear === 'helmet' && z > -0.02 ? y < 1.66 : false) || Math.abs(x) > 0.2;
  if (beard > 0.25) growBeard(part('head'), face, assets, beard);
  m.add(part('head'), { surf: SURF.SKIN, pal: PAL.SKIN, position: face.position, normal: face.normal, keep: covered });
  m.add(part('eyes'), { surf: SURF.EYE, pal: PAL.WHITE, position: followEyes(part('eyes'), face) });
  m.add(part('lashes'), { surf: SURF.CARD, pal: PAL.BROW, card: true, position: follow(part('lashes'), face), mask: 128, to: 0 });
  const cards = STYLES[style];
  if (cards) {
    const long = style === 'ponytail' || style === 'long';
    if (gear === 'none') m.add(part(cards), { surf: SURF.CARD, pal: PAL.HAIR, card: true, position: follow(part(cards), face), to: 1 });
    else if (gear !== 'helmet' || long) m.add(part(cards), { surf: SURF.CARD, pal: PAL.HAIR, card: true, position: follow(part(cards), face), to: 1, keep: (x, y, z) => y < rim(z) - 0.004 && (gear !== 'helmet' || z > 0.045) && Math.hypot(x / 0.09, (z + 0.06) / 0.115) < (y > 1.66 ? 1.02 : 9) });
  }

  // clothes
  const batter = spec.role === 'batter', keeper = spec.role === 'keeper', gloved = batter || keeper, long = spec.sleeves === 'long' || spec.jumper === true;
  const top = spec.jumper ? 'jumper' : long ? 'shirtL' : !whites && !gloved && !umpire && rnd() < 0.5 ? 'shirtU' : 'shirtS', legs = gloved ? 'trousersB' : 'trousers';
  m.add(part(top), { surf: spec.jumper ? SURF.KNIT : SURF.CLOTH, pal: PAL.SHIRT, mask: FOLDS.indexOf(top) });
  if (spec.jumper) m.add(part('shirtV'), { surf: SURF.CLOTH, pal: PAL.SHIRT, mask: 0, to: 1 });
  m.add(part('collar'), { surf: SURF.COLLAR, pal: whites || umpire ? PAL.SHIRT : PAL.TRIM, to: 1 });
  const leg = m.add(part(legs), { surf: SURF.TROUSER, pal: PAL.TROUSERS, mask: FOLDS.indexOf(legs) });
  // pads are strapped on over the trousers, which are gathered in under them
  if (gloved) for (let i = leg.v0; i < leg.v1; i++) {
    const y = m.pos[i * 3 + 1], q = 1 - 0.21 * smooth(0.70, 0.60, y) * smooth(0.03, 0.10, y), ax = m.pos[i * 3] < 0 ? -0.1095 : 0.1095, az = 0.010 + 0.012 * Math.exp(-(((y - 0.34) / 0.14) ** 2));
    m.pos[i * 3] = ax + (m.pos[i * 3] - ax) * q; m.pos[i * 3 + 2] = az + (m.pos[i * 3 + 2] - az) * q;
  }
  // the hem rests on the boot, so it goes some of the way with the foot
  for (let i = leg.v0; i < leg.v1; i++) {
    const k = 0.62 * smooth(0.125, 0.045, m.pos[i * 3 + 1]);
    if (k < 0.02) continue;
    let low = 0; for (let c = 1; c < 4; c++) if (m.sw[i * 4 + c] < m.sw[i * 4 + low]) low = c;
    let rest = 0; for (let c = 0; c < 4; c++) if (c !== low) rest += m.sw[i * 4 + c] = Math.round((m.sw[i * 4 + c] * (1 - k) * 255) / Math.max(1, 255 - m.sw[i * 4 + low]));
    m.si[i * 4 + low] = m.pos[i * 3] < 0 ? B.FOOT_L : B.FOOT_R; m.sw[i * 4 + low] = Math.max(0, 255 - rest);
  }
  const boot = part('shoes'), slim = new Float32Array(boot.position);
  for (let i = 0; i < slim.length; i += 3) { const ax = slim[i] < 0 ? -0.1115 : 0.1115, q = 1 - 0.20 * smooth(0.066, 0.10, slim[i + 1]); slim[i] = ax + (slim[i] - ax) * q; slim[i + 2] = 0.03 + (slim[i + 2] - 0.03) * q; }
  m.add(boot, { surf: SURF.SHOE, pal: PAL.SHOE, position: slim });
  m.add(part('soles'), { surf: SURF.SOLE, pal: PAL.SOLE });

  // hands and what they wear; arms stop where a long sleeve starts
  for (const s of ['L', 'R'] as const) {
    const mirror = s === 'R';
    const arm = part(`arm${s}`), hem = long ? 0.972 : 1.236, at = new Float32Array(arm.position), ax = mirror ? 0.2067 : -0.2067;
    for (let i = 0; i < at.length; i += 3) { const q = 1 - 0.20 * smooth(hem - 0.006, hem + 0.02, at[i + 1]) * smooth(hem + 0.16, hem + 0.07, at[i + 1]); at[i] = ax + (at[i] - ax) * q; at[i + 2] = -0.028 + (at[i + 2] + 0.028) * q; }
    m.add(arm, { surf: SURF.SKIN, pal: PAL.SKIN, position: at, keep: (_x, y) => y < hem + 0.13 });
    if (!gloved) { m.add(part(`hand${s}`), { surf: SURF.SKIN, pal: PAL.SKIN }); continue; }
    const g = batter ? 'glove' : 'keeperglove';
    m.add(part(`${g}-back`), { surf: SURF.GLOVE, pal: PAL.GLOVES, mirror }); m.add(part(`${g}-strap`), { surf: SURF.STRAP, pal: PAL.TRIM, mirror });
    m.add(part(`${g}-palm`), { surf: SURF.GLOVE, pal: batter ? PAL.WHITE : PAL.TRIM, mirror });
    if (keeper) m.add(part(`${g}-lining`), { surf: SURF.FOAM, pal: PAL.BLACK, mirror });
    const p = batter ? 'pad' : 'keeperpad';
    m.add(part(`${p}-face`), { surf: SURF.PAD, pal: PAL.PADS, mirror }); m.add(part(`${p}-knee`), { surf: SURF.PAD, pal: PAL.PADS, mirror });
    m.add(part(`${p}-back`), { surf: SURF.FOAM, pal: PAL.WHITE, mirror }); m.add(part(`${p}-strap`), { surf: SURF.STRAP, pal: whites ? PAL.WHITE : PAL.TRIM, mirror, to: 1 });
  }

  // headgear
  if (gear === 'cap') {
    const n = whites && !umpire ? 'baggy' : 'cap';
    m.add(part(`${n}-crown`), { surf: SURF.CAP, pal: PAL.CAP }); m.add(part(`${n}-peak`), { surf: SURF.CAP, pal: whites || umpire ? PAL.CAP : PAL.TRIM }); m.add(part(`${n}-lining`), { surf: SURF.FOAM, pal: PAL.BLACK });
  } else if (gear === 'hat') {
    m.add(part('hat-felt'), { surf: SURF.STRAW, pal: PAL.WHITE }); m.add(part('hat-band'), { surf: SURF.STRAP, pal: PAL.TRIM }); m.add(part('hat-under'), { surf: SURF.STRAW, pal: PAL.WHITE });
  } else if (gear === 'helmet') {
    m.add(part('helmet-shell'), { surf: SURF.SHELL, pal: PAL.HELMET }); m.add(part('helmet-lining'), { surf: SURF.FOAM, pal: PAL.BLACK }); m.add(part('stem-guard'), { surf: SURF.SHELL, pal: PAL.HELMET }); m.add(part('grille'), { surf: SURF.METAL, pal: PAL.METAL, to: 1 });
  }
  if (spec.shades && gear !== 'helmet') { m.add(part('glasses-lens'), { surf: SURF.LENS, pal: PAL.BLACK }); m.add(part('glasses-frame'), { surf: SURF.SHELL, pal: PAL.BLACK, to: 1 }); }
  if (!umpire) spikes(m, part('soles').position);
  build(m, spec);
  return { geometry: m.build(), uniforms: u, print };
}

/** A full beard stands a few millimetres off the jaw. */
function growBeard(p: Part, face: HeadShape, assets: FigureAssets, beard: number): void {
  const { data, width: w, height: h } = assets.face.image as { data: Uint8Array; width: number; height: number }, uv = p.uv!;
  for (let i = 0; i < p.count; i++) {
    const x = (uv[i * 2] - 0.74) / 0.26, y = (uv[i * 2 + 1] - 0.28) / 0.44;
    if (x < 0 || y < 0 || x >= 1 || y >= 1) continue;
    const low = smooth(1.62, 1.57, p.position[i * 3 + 1]), k = (data[(Math.floor(y * h) * w + Math.floor(x * w)) * 4 + 1] / 255) * smooth(0.25, 1, beard) * (0.0022 + 0.0055 * low);
    for (let c = 0; c < 3; c++) face.position[i * 3 + c] += face.normal[i * 3 + c] * k;
  }
}

/** Metal studs under each boot; they only show when a foot comes off the ground. */
function spikes(m: MeshBuilder, sole: Float32Array): void {
  let lo = 9, hi = -9, y0 = 9;
  for (let i = 0; i < sole.length; i += 3) { y0 = Math.min(y0, sole[i + 1]); if (sole[i] < 0) { lo = Math.min(lo, sole[i + 2]); hi = Math.max(hi, sole[i + 2]); } }
  for (const s of [-1, 1]) for (const [f, w] of [[0.12, 0.012], [0.12, -0.012], [0.27, 0.03], [0.27, -0.026], [0.42, 0.03], [0.42, -0.024], [0.80, 0.022], [0.80, -0.022]]) {
    const x = s * 0.1115 + w, z = lo + (hi - lo) * f, y = y0 + 0.004, foot = s < 0 ? B.FOOT_L : B.FOOT_R, ring: number[] = [];
    for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; ring.push(m.vert(x + Math.cos(a) * 0.0042, y, z + Math.sin(a) * 0.0042, Math.cos(a), -0.4, Math.sin(a), 0, 0, SURF.METAL, PAL.METAL, 0, 200, foot)); }
    const tip = m.vert(x, y - 0.012, z, 0, -1, 0, 0, 0, SURF.METAL, PAL.METAL, 0, 220, foot);
    for (let i = 0; i < 5; i++) m.tris([ring[i], ring[(i + 1) % 5], tip], 0, 0);
  }
}

const ARM = new Set<number>([B.UARM_L, B.FARM_L, B.UARM_R, B.FARM_R, 30, 31, 32, 33, 34, 35, 36, 37]), LEG = new Set<number>([B.THIGH_L, B.SHIN_L, B.THIGH_R, B.SHIN_R, 38, 39, 40, 41]);
/** Slims or broadens the whole dressed body about its bones, so clothes and pads always fit what is inside them. */
function build(m: MeshBuilder, spec: FigureSpec): void {
  const b = spec.build - 0.4, f = spec.female ? 1 : 0, arm = b * 0.20 - f * 0.13, leg = b * 0.12 - f * 0.02, P = m.pos;
  for (let i = 0; i < m.nv; i++) {
    let wa = 0, wl = 0, wh = 0;
    for (let k = 0; k < 4; k++) { const w = m.sw[i * 4 + k] / 255, j = m.si[i * 4 + k]; if (!w) continue; if (ARM.has(j)) wa += w; else if (LEG.has(j)) wl += w; else if (j === B.HEAD || (j >= 20 && j <= 23)) wh += w; else if (j === B.HAND_L || j === B.HAND_R || (j >= 24 && j <= 29) || j === B.FOOT_L || j === B.FOOT_R || j > 41) wh += w; }
    const wt = Math.max(0, 1 - wa - wl - wh), x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], s = x < 0 ? -1 : 1, taper = smooth(0.92, 1.0, y);
    const belly = Math.exp(-(((y - 1.10) / 0.13) ** 2)), waist = -f * 0.11 * Math.exp(-(((y - 1.14) / 0.10) ** 2)) + f * 0.045 * Math.exp(-(((y - 0.93) / 0.10) ** 2)) - f * 0.05 * smooth(1.32, 1.42, y);
    const kx = b * (0.06 + 0.07 * belly) + waist, kz = b * (0.08 + 0.16 * belly) + waist * 0.8, bust = f * 0.026 * Math.exp(-(((y - 1.295) / 0.062) ** 2) - ((Math.abs(x) - 0.072) / 0.055) ** 2) * (z < -0.03 ? 1 : 0);
    P[i * 3] = x + wa * (x - s * 0.2067) * arm * taper + wl * (x - s * 0.1088) * leg + wt * x * kx;
    P[i * 3 + 2] = z + wa * (z + 0.028) * arm * taper + wl * (z - 0.002) * leg + wt * ((z + 0.02) * kz - bust);
  }
}
