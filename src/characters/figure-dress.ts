// Builds one cricketer: a head of their own, clothes and equipment for the role, assembled into one mesh.
import * as THREE from 'three';
import { clamp01, lerp, mulberry32 } from '../core/math.ts';
import type { FigureSpec } from './figure.ts';
import { FOLDS } from './figure-assets.ts';
import type { FigureAssets } from './figure-assets.ts';
import { faceMoves, follow, placeEye, shapeHead } from './figure-head.ts';
import type { Head } from './figure-head.ts';
import { identify, skinTone } from './figure-people.ts';
import type { Part } from './figure-assets.ts';
import type { Cut, Identity } from './figure-people.ts';
import { makeFigureUniforms } from './figure-material.ts';
import type { FigureUniforms } from './figure-material.ts';
import { MeshBuilder, NO_FACE, PAL, SURF } from './figure-mesh.ts';
import { MOUTH, mouthParts } from './figure-mouth.ts';
import { makePrint } from './figure-print.ts';
import { battingGloves } from './figure-gloves.ts';
import { B } from './skeleton.ts';

/** What each cut is made of: strips of strands on top, and short fur whose length runs from the clipped edge to the crown. */
const CUTS: Record<Cut, { cards: string[]; fur: readonly [number, number]; layers: number; /** how far the clipper fade goes, 0..1 */ fade: number; scalp: number }> = {
  textured: { cards: ['hair-textured'], fur: [0.0012, 0.0050], layers: 6, fade: 0.36, scalp: 1 },
  crop: { cards: ['hair-crop'], fur: [0.0010, 0.0050], layers: 6, fade: 0.56, scalp: 1 },
  parted: { cards: ['hair-parted'], fur: [0.0018, 0.0045], layers: 5, fade: 0.25, scalp: 1 },
  quiff: { cards: ['hair-quiff'], fur: [0.0012, 0.0060], layers: 6, fade: 0.36, scalp: 1 },
  curly: { cards: ['hair-curly'], fur: [0.0020, 0.0060], layers: 5, fade: 0.35, scalp: 1 },
  waves: { cards: ['hair-waves'], fur: [0.0020, 0.0040], layers: 4, fade: 0, scalp: 1 },
  buzz: { cards: [], fur: [0.0010, 0.0038], layers: 6, fade: 0.55, scalp: 0.96 },
  coils: { cards: [], fur: [0.0012, 0.0125], layers: 10, fade: 0.70, scalp: 1 },
  bald: { cards: [], fur: [0, 0], layers: 0, fade: 0.2, scalp: 0.22 },
  tail: { cards: ['hair-swept', 'hair-tail'], fur: [0.0010, 0.0020], layers: 2, fade: 0, scalp: 0.9 },
};

/** Lower edge of what is worn on the head: hair above it is out of sight. */
const RIM: Record<string, (z: number) => number> = { cap: (z) => 1.7025 - 0.235 * (z + 0.06), hat: (z) => 1.699 - 0.1 * (z + 0.06), helmet: () => 1.612 };

const smooth = (a: number, b: number, v: number): number => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

export interface Dressed { geometry: THREE.BufferGeometry[]; uniforms: FigureUniforms; print: THREE.Texture; moves: THREE.DataTexture; who: Identity }

export function dressFigure(spec: FigureSpec, assets: FigureAssets): Dressed {
  const rnd = mulberry32(spec.seed * 7919 + 11), umpire = spec.role === 'umpire', k = spec.kit, whites = k.style === 'whites', m = new MeshBuilder(), part = (n: string) => assets.part(n);
  const cast = assets.cast, who = identify(spec), man = !spec.female, cut = CUTS[who.cut];
  const head = shapeHead(cast, who, rnd), moves = faceMoves(cast, who, head);
  const print = makePrint(spec, assets.printSize), u = makeFigureUniforms(assets, cast.face(who.main), moves, print), pal = u.uPal.value, c = new THREE.Color();
  const set = (i: number, css: string, gain = 1): void => { c.set(css); pal[i].set(c.r * gain, c.g * gain, c.b * gain, 1); };
  // the picture is tinted the rest of the way to the skin that was asked for, within what still looks like its owner
  const own = skinTone(who.main.tone), want = skinTone(umpire ? spec.skin : Math.max(spec.skin, 0.55 + 0.725 * spec.skin)),   // nobody pale stays pale who plays all summer; a brown skin is the brown that was asked for
     tint = (a: number, b: number): number => Math.min(1.35, Math.max(0.72, a / b));
  u.uTint.value.set(tint(want.r, own.r), tint(want.g, own.g), tint(want.b, own.b));
  pal[PAL.SKIN].set(own.r * u.uTint.value.x, own.g * u.uTint.value.y, own.b * u.uTint.value.z, 1);
  // cotton in the sun is bright but not paper: whites stay under the point where the film clips
  const wash = (css: string): number => { c.set(css); const l = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722; return l > 0.6 ? 0.66 / l : 1; };
  set(PAL.SHIRT, k.shirt, wash(k.shirt)); set(PAL.TRIM, k.trim); set(PAL.TROUSERS, k.trousers, wash(k.trousers)); set(PAL.CAP, k.cap); set(PAL.HELMET, k.helmet); set(PAL.PADS, k.pads, wash(k.pads)); set(PAL.GLOVES, k.gloves, wash(k.gloves));
  const hairCss = spec.hairColor ?? who.main.hair;
  set(PAL.HAIR, hairCss); set(PAL.BROW, hairCss, 0.85); set(PAL.WHITE, '#dad8d0'); set(PAL.BLACK, '#121314'); set(PAL.METAL, '#8d9197'); set(PAL.SHOE, umpire ? '#151517' : '#dcdcd8'); set(PAL.SOLE, umpire ? '#101010' : whites ? '#b9bdc0' : k.trim); set(PAL.ACCENT, k.trim);
  const beard = man ? clamp01(spec.beard ?? 0) : 0, gear = spec.headgear, outdoors = who.main.tone < 2.2 && !who.main.named && !umpire && rnd() < 0.12;
  u.uFig.value.set(0, 0, rnd(), whites ? 1 : 0);
  // most of what is asked for is stubble of one length or another; only the top of the scale is a beard
  // a trimmed one is as thick as a full one, only shorter
  const grownBeard = smooth(0.56, 0.82, beard) * (0.80 + 0.20 * beard), trim = 0.24 + 0.50 * smooth(0.78, 1, beard);
  u.uFace.value.set(who.main.eye, grownBeard, man ? 0.10 + 0.16 * rnd() + 0.60 * smooth(0.08, 0.60, beard) : 0, man ? Math.max(who.main.moustache ? 0.9 : 0, clamp01(spec.moustache ?? 0)) : 0);
  u.uLook.value.set(gear === 'none' ? cut.fade : cut.fade * 0.55, umpire ? 0.04 : 0.05 + 0.20 * rnd() * rnd() + (spec.role === 'bowler' ? 0.12 : 0), outdoors ? 0.75 + 0.25 * rnd() : 0, who.cut === 'coils' ? 1 : who.cut === 'curly' ? 0.45 : who.cut === 'buzz' && who.main.tone > 3.5 ? 0.6 : 0);
  u.uEyeL.value.copy(head.eyes[0]); u.uEyeR.value.copy(head.eyes[1]);
  // the side's printed pattern follows its colours, so a team matches
  let team = 0; for (const ch of k.shirt + k.trim) team = (team * 31 + ch.charCodeAt(0)) >>> 0;
  u.uWear.value.set(gear === 'cap' ? 1 : gear === 'helmet' ? 2 : gear === 'hat' ? 3 : 0, umpire ? 3 : team % 3, cut.scalp, spec.female ? 1 : 0);

  // head, with nothing kept that a helmet or cap covers for good
  const rim = RIM[gear], tail = who.cut === 'tail' || who.cut === 'waves', headPart = cast.head;
  // a cap squeezes hair and skin a little: whatever it covers stays inside the round it was made for
  if (gear !== 'none') for (let i = 0; i < headPart.count; i++) {
    const o = i * 3, y = head.position[o + 1], t = smooth(-0.016, 0.0, y - (gear === 'helmet' ? 1.70 : rim(head.position[o + 2])));
    if (t <= 0) continue;
    const x = head.position[o] / 0.0785, h = (y - 1.690) / 0.0935, z = (head.position[o + 2] + 0.060) / 0.1025, r = Math.hypot(x, h, z), q = r > 0.982 ? 1 + (0.982 / r - 1) * t : 1;
    head.position[o] *= q; head.position[o + 1] = 1.690 + (y - 1.690) * q; head.position[o + 2] = -0.060 + (head.position[o + 2] + 0.060) * q;
  }
  // Below the collar the neck goes straight down in place of spreading into the shoulders, which would come through the shirt as the head turns.
  for (let i = 0; i < headPart.count; i++) {
    const o = i * 3, x = head.position[o], y = head.position[o + 1], az = -0.022 + 0.36 * (y - 1.49), z = head.position[o + 2] - az, t = smooth(1.56, 1.525, y);
    if (t <= 0 || y < 1.44 || Math.hypot(x, z) > 0.14) continue;
    const r = Math.hypot(x / 0.073, z / (z < 0 ? 0.086 : 0.045)), q = r > 1 ? 1 + (1 / r - 1) * t : 1;
    head.position[o] = x * q; head.position[o + 2] = az + z * q;
  }
  const covered = gear === 'none' ? undefined : (x: number, y: number, z: number): boolean => y < (gear === 'helmet' ? 1.735 : rim(z) + 0.02) || (gear === 'helmet' && z > -0.02 ? y < 1.66 : false) || Math.abs(x) > 0.2;
  const near = (x: number, y: number, z: number): boolean => (y > 1.535 || (y > 1.36 && Math.hypot(x / 0.090, (z + 0.022 - 0.36 * (y - 1.49)) / (z < -0.02 ? 0.096 : 0.076)) < 1) || (y > 1.38 && Math.abs(x) < 0.034 && z < -0.05)) && (!covered || covered(x, y, z));
  m.add(headPart, { surf: SURF.SKIN, pal: PAL.SKIN, position: head.position, normal: head.normal, keep: near, rides: 'self' });
  const ball = cast.part('eye');
  for (const e of head.eyes) m.add(ball, { surf: SURF.EYE, pal: PAL.WHITE, position: placeEye(ball, e) });
  // the upper row is fixed to the skull, so a lifted lip bares it; the lower row and the tongue go with the jaw
  const tongue = cast.part('tongue'), mouth = mouthParts(), lip = cast.part('teeth-upper').link![0], chin = tongue.link![0], [lx, ly, lz] = [0, 1, 2].map((c) => head.move[lip * 3 + c]);
  for (const t of [mouth.upper, mouth.lower, mouth.deep, tongue]) {
    // all of it lies behind this person's lips
    const at = new Float32Array(t.position); for (let i = 0; i < t.count; i++) { at[i * 3] += lx * 0.3; at[i * 3 + 1] += ly; at[i * 3 + 2] += lz; }
    const jaw = new Uint16Array(t.count).fill(NO_FACE); if (t !== mouth.upper) for (let i = 0; i < t.count; i++) if (t !== mouth.deep || t.position[i * 3 + 1] < 1.606) jaw[i] = chin;
    m.add(t, { surf: SURF.TEETH, pal: t === tongue ? PAL.SKIN : PAL.WHITE, position: at, rides: jaw, mask: t === tongue ? MOUTH.TONGUE : undefined, to: 0 });
  }
  m.add(cast.part('lashes'), { surf: SURF.CARD, pal: PAL.BLACK, card: true, position: follow(cast.part('lashes'), head), rides: cast.part('lashes').link!, mask: 128, to: 0 });
  // hair that a cap leaves in sight at the sides and back; under a helmet only what is long
  const shows = (margin: number) => gear === 'none' ? undefined : (x: number, y: number, z: number): boolean => y < rim(z) + margin && (gear !== 'helmet' || z > 0.045) && Math.hypot(x / 0.09, (z + 0.06) / 0.115) < (y > 1.66 ? 1.03 : 9);
  if (gear !== 'helmet' || tail) for (const n of cut.cards) { const p = cast.part(n); m.add(p, { surf: SURF.CARD, pal: PAL.HAIR, card: true, position: follow(p, head), rides: p.link!, to: 1, keep: shows(0.007) }); }
  if (gear !== 'helmet') fur(m, assets, head, 'scalp', cut.layers, (_a, up) => cut.fur[0] + (cut.fur[1] - cut.fur[0]) * up ** 1.4, 0, shows(0.028));   // its triangles are large, so those that cross the rim have to stay
  const grown = u.uFace.value.y;
  if (grown > 0.5 || u.uFace.value.w > 0) fur(m, assets, head, 'beard', grown > 0.5 ? 5 : 3, (jaw, lip) => Math.max(jaw * grown * 0.0058 * trim, lip * Math.max(grown * 0.0042 * trim, u.uFace.value.w * 0.0040)), 0.0022 * grown + 0.0012, undefined);

  // clothes
  const batter = spec.role === 'batter', keeper = spec.role === 'keeper', gloved = batter || keeper, long = spec.sleeves === 'long' || spec.jumper === true;
  const top = spec.jumper ? 'jumper' : long ? 'shirtL' : !whites && !gloved && !umpire && rnd() < 0.5 ? 'shirtU' : 'shirtS', legs = gloved ? 'trousersB' : 'trousers';
  // a long sleeve lies along the forearm and closes round the wrist
  const shirt = part(top), sewn = new Float32Array(shirt.position);
  if (long && !spec.jumper) for (let i = 0; i < shirt.count; i++) {
    if (shirt.uv![i * 2 + 1] >= 0.435) continue;
    const y = sewn[i * 3 + 1], down = smooth(1.2, 1.06, y), ax = (sewn[i * 3] < 0 ? -1 : 1) * 0.2125, az = -0.038, dx = sewn[i * 3] - ax, dz = sewn[i * 3 + 2] - az, r = Math.hypot(dx, dz), snug = 0.034 + 0.014 * smooth(0.97, 1.12, y);
    const q = r > snug ? lerp(1, (snug + (r - snug) * 0.38) / r, down) : 1;
    sewn[i * 3] = ax + dx * q; sewn[i * 3 + 2] = az + dz * q;
  }
  const body = m.add(shirt, { position: sewn, surf: spec.jumper ? SURF.KNIT : SURF.CLOTH, pal: PAL.SHIRT, mask: FOLDS.indexOf(top) }), knit = spec.jumper ? 0.35 : 1;
  // sleeves hang free at the hem, an open shirt at its tail; a tucked one only bellies out at the small of the back
  m.loosen(body, (_x, y, z, v) => {
    // the sleeves have the lower part of the pattern to themselves
    if (v < 0.435) return long ? 0.30 * knit * smooth(1.38, 1.26, y) * smooth(0.97, 1.05, y) : smooth(1.37, 1.235, y);
    const back = smooth(-0.02, 0.06, z), tail = top === 'shirtU' || spec.jumper ? smooth(1.14, 0.87, y) * 0.9 : 0.5 * Math.exp(-(((y - 1.12) / 0.07) ** 2)) * smooth(1.02, 1.06, y);
    return knit * Math.max(tail, (0.10 + 0.32 * back) * Math.exp(-(((y - 1.20) / 0.10) ** 2)) * smooth(1.02, 1.08, y));
  });
  // the two sides of a sleeve's seam are one piece of cloth: whatever moves loose cloth must fade out towards it, or it opens
  const held = seamAway(part(top));
  for (let i = body.v0; i < body.v1; i++) m.life[i * 2 + 1] = Math.round(m.life[i * 2 + 1] * smooth(0.0, 0.05, held[i - body.v0]));
  if (spec.jumper) m.add(part('shirtV'), { surf: SURF.CLOTH, pal: PAL.SHIRT, mask: 0, to: 1 });
  m.add(part('collar'), { position: trimmed(part('collar')), surf: SURF.COLLAR, pal: whites || umpire ? PAL.SHIRT : PAL.TRIM, to: 1 });
  const leg = m.add(part(legs), { surf: SURF.TROUSER, pal: PAL.TROUSERS, mask: FOLDS.indexOf(legs) });
  // a shirt worn outside the trousers has room for them: what it covers is drawn in, or the hips would come through the cloth
  if (top === 'shirtU' || spec.jumper) for (let i = leg.v0; i < leg.v1; i++) {
    const q = 1 - 0.12 * smooth(0.845, 0.925, m.pos[i * 3 + 1]);
    m.pos[i * 3] *= q; m.pos[i * 3 + 2] = -0.005 + (m.pos[i * 3 + 2] + 0.005) * q;
  }
  // pads are strapped on over the trousers, which are gathered in under them
  // (a fold of one leg can hang across the middle, so the leg it belongs to is read from its bones)
  const left = (i: number): boolean => { let l = 0, r = 0; for (let c = 0; c < 4; c++) { const b = m.si[i * 4 + c], w = m.sw[i * 4 + c]; if (b === B.THIGH_L || b === B.SHIN_L || b === B.FOOT_L) l += w; else if (b === B.THIGH_R || b === B.SHIN_R || b === B.FOOT_R) r += w; } return l === r ? m.pos[i * 3] < 0 : l > r; };
  if (gloved) for (let i = leg.v0; i < leg.v1; i++) {
    const y = m.pos[i * 3 + 1], q = 1 - 0.21 * smooth(0.70, 0.60, y) * smooth(0.03, 0.10, y), ax = left(i) ? -0.1095 : 0.1095, az = 0.010 + 0.012 * Math.exp(-(((y - 0.34) / 0.14) ** 2));
    const dx = (m.pos[i * 3] - ax) * q, dz = (m.pos[i * 3 + 2] - az) * q, r = Math.hypot(dx, dz), most = 0.078 + 0.05 * smooth(0.62, 0.74, y);
    // what bunches above the top strap stays a fold: no corner of it stands out on its own
    const g = r > most && y > 0.10 ? (most + (r - most) * lerp(0.38, 1, smooth(0.64, 0.76, y))) / r : 1;
    m.pos[i * 3] = ax + dx * g; m.pos[i * 3 + 2] = az + dz * g;
  }
  // the hem rests on the boot, so it goes some of the way with the foot
  for (let i = leg.v0; i < leg.v1; i++) {
    const k = 0.62 * smooth(0.125, 0.045, m.pos[i * 3 + 1]);
    if (k < 0.02) continue;
    let low = 0; for (let c = 1; c < 4; c++) if (m.sw[i * 4 + c] < m.sw[i * 4 + low]) low = c;
    let rest = 0; for (let c = 0; c < 4; c++) if (c !== low) rest += m.sw[i * 4 + c] = Math.round((m.sw[i * 4 + c] * (1 - k) * 255) / Math.max(1, 255 - m.sw[i * 4 + low]));
    m.si[i * 4 + low] = left(i) ? B.FOOT_L : B.FOOT_R; m.sw[i * 4 + low] = Math.max(0, 255 - rest);
  }
  m.loosen(leg, (_x, y, z) => (gloved ? smooth(0.62, 0.78, y) * smooth(0.95, 0.85, y) * 0.3 : Math.max(smooth(0.66, 0.20, y) * smooth(0.02, 0.10, y) * 0.95, 0.3 * smooth(0.0, 0.05, z) * smooth(0.92, 0.80, y))));
  const boot = part('shoes'), slim = new Float32Array(boot.position);
  for (let i = 0; i < slim.length; i += 3) { const ax = slim[i] < 0 ? -0.1115 : 0.1115, q = 1 - 0.20 * smooth(0.066, 0.10, slim[i + 1]); slim[i] = ax + (slim[i] - ax) * q; slim[i + 2] = 0.03 + (slim[i + 2] - 0.03) * q; }
  m.add(boot, { surf: SURF.SHOE, pal: PAL.SHOE, position: slim });
  m.add(part('soles'), { surf: SURF.SOLE, pal: PAL.SOLE });
  socks(m, whites || umpire ? PAL.WHITE : PAL.TROUSERS);

  // hands and what they wear; arms stop where a long sleeve starts
  const muscle = (spec.female ? 0.35 : 0.75) + 0.5 * spec.build;
  for (const s of ['L', 'R'] as const) {
    const mirror = s === 'R';
    const hem = long ? 0.972 : 1.236, ax = mirror ? 0.2067 : -0.2067, firm = (spec.female ? 0.50 : 0.95) + 0.40 * spec.build;
    // the muscles as far as this one has them
    const shaped = (name: string): { part: Part; position: Float32Array; normal: Float32Array } => {
      const { part: p, rise, normal } = assets.limb(name), position = new Float32Array(p.position), nn = new Float32Array(normal), k = Math.min(1, firm);
      for (let i = 0; i < p.count; i++) if (rise[i]) for (let c = 0; c < 3; c++) { position[i * 3 + c] += p.normal[i * 3 + c] * rise[i] * firm; nn[i * 3 + c] = lerp(p.normal[i * 3 + c], normal[i * 3 + c], k); }
      return { part: p, position, normal: nn };
    };
    const { part: arm, position: at, normal: armN } = shaped(`arm${s}`);
    for (let i = 0; i < at.length; i += 3) { const y = at[i + 1], q = (1 + muscle * (0.065 * Math.exp(-(((y - 1.118) / 0.045) ** 2)) + 0.03 * smooth(1.20, 1.26, y))) * (1 - (long ? 0.15 * smooth(hem - 0.006, hem + 0.024, at[i + 1]) : 0.28 * smooth(hem - 0.04, hem + 0.022, at[i + 1]))); at[i] = ax + (at[i] - ax) * q; at[i + 2] = -0.028 + (at[i + 2] + 0.028) * q; }
    // only as much of it as can be seen up the sleeve: any more would come through the cloth when the elbow bends
    m.add(arm, { surf: SURF.SKIN, pal: PAL.SKIN, position: at, normal: armN, keep: (_x, y) => y < hem + (long ? 0.06 : 0.11) });
    if (!gloved) { const hand = shaped(`hand${s}`); m.add(hand.part, { surf: SURF.SKIN, pal: PAL.SKIN, position: hand.position, normal: hand.normal }); continue; }
    if (batter) { if (!mirror) battingGloves(m); } else {
      const g = 'keeperglove';
      m.add(part(`${g}-back`), { surf: SURF.GLOVE, pal: PAL.GLOVES, mirror }); m.add(part(`${g}-strap`), { surf: SURF.STRAP, pal: PAL.TRIM, mirror });
      m.add(part(`${g}-palm`), { surf: SURF.GLOVE, pal: PAL.TRIM, mirror }); m.add(part(`${g}-lining`), { surf: SURF.FOAM, pal: PAL.BLACK, mirror });
    }
    const p = batter ? 'pad' : 'keeperpad';
    m.add(part(`${p}-face`), { surf: SURF.PAD, pal: PAL.PADS, mirror }); m.add(part(`${p}-knee`), { surf: SURF.PAD, pal: PAL.PADS, mirror });
    // the lining takes the colour of the pad; of the straps only what goes round the calf can be seen
    // the straps sit a little inside the face, or they would come through it when the leg bends
    const buckle = part(`${p}-strap`), strap = new Float32Array(buckle.position);
    for (let i = 0; i < strap.length; i += 3) strap[i] = -0.1095 + (strap[i] + 0.1095) * (1 - 0.10 * smooth(0.040, 0.010, strap[i + 2]));
    m.add(part(`${p}-back`), { surf: SURF.FOAM, pal: whites ? PAL.WHITE : PAL.PADS, mirror }); m.add(buckle, { surf: SURF.STRAP, pal: whites ? PAL.WHITE : PAL.TRIM, mirror, to: 1, position: strap, keep: (_x, _y, z) => z > -0.006 });
  }

  // headgear
  if (gear === 'cap') {
    const n = whites && !umpire ? 'baggy' : 'cap';
    // the band comes right down onto the peak
    const crown = part(`${n}-crown`), seat = new Float32Array(crown.position);
    for (let i = 0; i < seat.length; i += 3) { const t = smooth(0.016, 0.003, seat[i + 1] - rim(seat[i + 2])) * smooth(-0.085, -0.125, seat[i + 2]); seat[i + 1] -= 0.017 * t; seat[i] *= 1 - 0.035 * t; seat[i + 2] += 0.004 * t; }
    m.add(crown, { surf: SURF.CAP, pal: PAL.CAP, position: seat }); m.add(part(`${n}-peak`), { surf: SURF.CAP, pal: whites || umpire ? PAL.CAP : PAL.TRIM }); m.add(part(`${n}-lining`), { surf: SURF.FOAM, pal: PAL.BLACK });
  } else if (gear === 'hat') {
    m.add(part('hat-felt'), { surf: SURF.STRAW, pal: PAL.WHITE }); m.add(part('hat-band'), { surf: SURF.STRAP, pal: PAL.TRIM }); m.add(part('hat-under'), { surf: SURF.STRAW, pal: PAL.WHITE });
  } else if (gear === 'helmet') {
    m.add(part('helmet-shell'), { surf: SURF.SHELL, pal: PAL.HELMET }); m.add(part('helmet-lining'), { surf: SURF.FOAM, pal: PAL.BLACK });
    // the peak is painted underneath as well
    m.add(part('helmet-lining'), { surf: SURF.SHELL, pal: PAL.HELMET, keep: (_x, _y, z) => z < -0.146 });
    m.add(part('stem-guard'), { surf: SURF.SHELL, pal: PAL.HELMET }); m.add(part('grille'), { surf: SURF.METAL, pal: PAL.METAL, to: 1 });
  }
  if (spec.shades && gear !== 'helmet') {
    // glasses sit in front of the brow of whoever wears them
    const lens = part('glasses-lens'), out = clearOf(lens, head.position);
    for (const [n, o] of [['glasses-lens', { surf: SURF.LENS, pal: PAL.BLACK }], ['glasses-frame', { surf: SURF.SHELL, pal: PAL.BLACK, to: 1 }]] as const) { const p = part(n), at = Float32Array.from(p.position); for (let i = 2; i < at.length; i += 3) if (at[i] < -0.09) at[i] -= out * smooth(-0.09, -0.12, at[i]); m.add(p, { ...o, position: at }); }
  }
  if (!umpire) spikes(m, part('soles').position);
  build(m, spec);
  return { geometry: m.build(), uniforms: u, print, moves, who };
}

/** Where a collar folds over, from the throat round to the nape every thirty degrees: distance from the middle of the neck and height (m). */
const FOLD: readonly (readonly [number, number])[] = [[0.0755, 1.512], [0.0765, 1.524], [0.079, 1.5605], [0.0715, 1.595], [0.063, 1.5975], [0.056, 1.596], [0.050, 1.588], [0.0495, 1.587]];
const TRIMMED = new WeakMap<Part, Float32Array>();
/** The collar cut to a sportsman's: its flaps drawn in towards the fold by a good third. */
function trimmed(p: Part): Float32Array {
  const known = TRIMMED.get(p);
  if (known) return known;
  const at = new Float32Array(p.position), cz = -0.02;
  for (let i = 0; i < at.length; i += 3) {
    const x = at[i], y = at[i + 1], z = at[i + 2] - cz, r = Math.hypot(x, z) || 1e-6, a = Math.atan2(Math.abs(x), -z) / (Math.PI / 6) + 0.5, k = Math.min(6, Math.floor(a)), u = Math.min(1, a - k);
    const fr = lerp(FOLD[k][0], FOLD[k + 1][0], u), fy = lerp(FOLD[k][1], FOLD[k + 1][1], u), d = Math.hypot(r - fr, y - fy), q = 0.38 * smooth(0.004, 0.026, d) * smooth(-0.004, 0.004, r - fr), nr = lerp(r, fr, q);
    // the band's lower edge goes well down inside the shirt, so no daylight shows between the two when the shoulders drop
    const sewn = (i / 3) % 10 === 0 ? 1 : 0;
    at[i] = (x / r) * nr * (1 - 0.03 * sewn); at[i + 1] = lerp(y, fy, q) - 0.026 * sewn; at[i + 2] = cz + (z / r) * nr * (1 - 0.03 * sewn);
  }
  TRIMMED.set(p, at);
  return at;
}

const SEAMS = new WeakMap<Part, Float32Array>();
/** How far each vertex of a shirt is from the seam where a sleeve joins it (m). Worked out once for each garment. */
function seamAway(p: Part): Float32Array {
  const known = SEAMS.get(p);
  if (known) return known;
  const away = new Float32Array(p.count).fill(1), sides = new Map<string, number>(), seam: number[] = [], P = p.position;
  const key = (i: number): string => `${Math.round(P[i * 3] * 5000)},${Math.round(P[i * 3 + 1] * 5000)},${Math.round(P[i * 3 + 2] * 5000)}`;
  // the same place found in both parts of the pattern: sleeves have the lower part of it
  for (let i = 0; i < p.count; i++) { const k = key(i); sides.set(k, (sides.get(k) ?? 0) | (p.uv![i * 2 + 1] < 0.435 ? 1 : 2)); }
  for (let i = 0; i < p.count; i++) if (P[i * 3 + 1] > 1.2 && sides.get(key(i)) === 3) seam.push(i);
  for (let i = 0; i < p.count; i++) for (const j of seam) away[i] = Math.min(away[i], Math.hypot(P[i * 3] - P[j * 3], P[i * 3 + 1] - P[j * 3 + 1], P[i * 3 + 2] - P[j * 3 + 2]));
  SEAMS.set(p, away);
  return away;
}

/** Short hair as a stack of thin shells over the skin; each layer lets fewer strands through than the one below. */
function fur(m: MeshBuilder, assets: FigureAssets, head: Head, name: 'scalp' | 'beard', layers: number, height: (a: number, b: number) => number, droop: number, keep: ((x: number, y: number, z: number) => boolean) | undefined): void {
  const p = assets.cast.part(name), k = p.link!, position = new Float32Array(p.count * 3), normal = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) for (let c = 0; c < 3; c++) normal[i * 3 + c] = head.normal[k[i] * 3 + c];
  for (let l = 0; l < layers; l++) {
    const t = (l + 1) / layers;
    for (let i = 0; i < p.count; i++) {
      const h = height(p.mask![i * 2] / 255, p.mask![i * 2 + 1] / 255) * t + 0.0002, q = k[i] * 3;
      position[i * 3] = head.position[q] + normal[i * 3] * h; position[i * 3 + 1] = head.position[q + 1] + normal[i * 3 + 1] * h - droop * t * t; position[i * 3 + 2] = head.position[q + 2] + normal[i * 3 + 2] * h;
    }
    m.add(p, { surf: SURF.FUR, pal: PAL.HAIR, card: true, position, normal, rides: k, ao: Math.round(t * 255), mask: name === 'beard' ? 1 : 0, to: l % 3 === 2 ? 1 : 0, keep });
  }
}

/** How far something worn over the eyes has to come forward to be clear of the brow and the cheeks. */
function clearOf(lens: Part, face: Float32Array): number {
  let out = 0;
  for (let i = 0; i < face.length; i += 3) {
    const x = face[i], y = face[i + 1], z = face[i + 2];
    if (z > -0.10 || (Math.abs(x) < 0.020 && y < 1.670)) continue;
    let best = 0.006 ** 2, at = 0;
    for (let j = 0; j < lens.position.length; j += 3) { const d = (lens.position[j] - x) ** 2 + (lens.position[j + 1] - y) ** 2; if (d < best) { best = d; at = lens.position[j + 2]; } }
    if (at) out = Math.max(out, at - z + 0.0025);
  }
  return Math.min(0.014, out);
}

/** Socks: the ankle inside a boot, which shows whenever the trousers ride up. */
function socks(m: MeshBuilder, pal: number): void {
  const N = 12, rows = [[0.050, 0.029, 1], [0.080, 0.0315, 0.75], [0.105, 0.0325, 0.4], [0.135, 0.0320, 0.1]] as const;
  for (const s of [-1, 1]) {
    const foot = s < 0 ? B.FOOT_L : B.FOOT_R, shin = s < 0 ? B.SHIN_L : B.SHIN_R, rings = rows.map(([y, r, w]) => Array.from({ length: N }, (_, i) => {
      const a = (i / N) * Math.PI * 2, c = Math.cos(a), d = Math.sin(a);
      return m.vert(s * 0.1115 + c * r * 0.92, y, 0.012 + d * r * 1.10, c, 0, d, i / N, y, SURF.FOAM, pal, 0, 190, shin, foot, w);
    }));
    for (let k = 1; k < rings.length; k++) for (let i = 0; i < N; i++) { const j = (i + 1) % N, [a, b] = [rings[k - 1], rings[k]]; m.tris([a[i], b[i], a[j], a[j], b[i], b[j]], 0, 1); }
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
  const b = spec.build - 0.4, f = spec.female ? 1 : 0, arm = b * 0.20 - f * 0.13, leg = b * 0.12 - f * 0.02, mid = spec.female ? 0 : spec.waist ?? 0, P = m.pos;
  for (let i = 0; i < m.nv; i++) {
    let wa = 0, wl = 0, wh = 0;
    for (let k = 0; k < 4; k++) { const w = m.sw[i * 4 + k] / 255, j = m.si[i * 4 + k]; if (!w) continue; if (ARM.has(j)) wa += w; else if (LEG.has(j)) wl += w; else if (j === B.HEAD || (j >= 20 && j <= 23)) wh += w; else if (j === B.HAND_L || j === B.HAND_R || (j >= 24 && j <= 29) || j === B.FOOT_L || j === B.FOOT_R || j > 41) wh += w; }
    const wt = Math.max(0, 1 - wa - wl - wh), x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], s = x < 0 ? -1 : 1, taper = smooth(0.92, 1.0, y);
    const belly = Math.exp(-(((y - 1.10) / 0.13) ** 2)), waist = -f * 0.11 * Math.exp(-(((y - 1.14) / 0.10) ** 2)) + f * 0.045 * Math.exp(-(((y - 0.93) / 0.10) ** 2)) - f * 0.05 * smooth(1.32, 1.42, y);
    const chest = Math.exp(-(((y - 1.34) / 0.10) ** 2)), kx = b * (0.06 + 0.07 * belly) + waist + mid * (0.055 * belly - 0.030 * chest), kz = b * (0.08 + 0.16 * belly) + waist * 0.8 + mid * (0.13 * belly - 0.035 * chest), bust = f * 0.026 * Math.exp(-(((y - 1.295) / 0.062) ** 2) - ((Math.abs(x) - 0.072) / 0.055) ** 2) * (z < -0.03 ? 1 : 0);
    P[i * 3] = x + wa * (x - s * 0.2067) * arm * taper + wl * (x - s * 0.1088) * leg + wt * x * kx;
    P[i * 3 + 2] = z + wa * (z + 0.028) * arm * taper + wl * (z - 0.002) * leg + wt * ((z + 0.02) * kz - bust);
  }
}
