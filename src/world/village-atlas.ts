// Two painted textures: the plants of the village gardens (cut-out sprays, eight cells by four) and its lettering
// (house names, shop signs, the chalk menu). Both are drawn once with the 2D canvas from seeded strokes.
import * as THREE from 'three';
import { TAU, mulberry32 } from '../core/math.ts';
import type { Rng } from '../core/math.ts';

const CELLS = 8;
/** Rows of the plant texture: the leaf shader reads how high up its card a point lies from this. */
export const PLANT_ROWS = 4;
const PLANTS = [
  'box', 'box2', 'broad', 'broad2', 'hydrangea', 'hydrangeaPink', 'roseRed', 'roseCream',
  'lavender', 'lupin', 'lupinPink', 'lupinBlue', 'grass', 'tussock', 'geranium', 'petunia',
  'fern', 'daisy', 'ivy', 'flax', 'rush', 'foxglove', 'hollyhock', 'agapanthus',
  'kowhai', 'rata', 'beech', 'cloth', 'poppy', 'greens', 'grass2', 'moss',
] as const;
export type Plant = (typeof PLANTS)[number];

/** Corner texture coordinates of a plant's cell, a little inside it: [u0, v0, u1, v1]. */
export function plantUv(p: Plant): [number, number, number, number] {
  const i = PLANTS.indexOf(p), x = i % CELLS, y = PLANT_ROWS - 1 - Math.floor(i / CELLS), e = 0.012;
  return [(x + e) / CELLS, (y + e) / PLANT_ROWS, (x + 1 - e) / CELLS, (y + 1 - e) / PLANT_ROWS];
}

type Ctx = CanvasRenderingContext2D;
const hsl = (h: number, s: number, l: number): string => `hsl(${h.toFixed(1)},${s.toFixed(1)}%,${l.toFixed(1)}%)`;
interface Tone { h: number; s: number; l: number }

/** One leaf from its stalk: two half blades in slightly different light, parted by the rib. */
function leaf(c: Ctx, x: number, y: number, L: number, W: number, a: number, t: Tone): void {
  c.save();
  c.translate(x, y);
  c.rotate(a);
  for (const s of [1, -1]) {
    c.beginPath();
    c.moveTo(0, 0);
    c.bezierCurveTo(L * 0.25, s * W * 0.75, L * 0.7, s * W * 0.6, L, 0);
    c.lineTo(0, 0);
    c.fillStyle = hsl(t.h, t.s, t.l * (s > 0 ? 1.12 : 0.88));
    c.fill();
  }
  c.strokeStyle = hsl(t.h - 6, t.s * 0.7, t.l * 1.35);
  c.lineWidth = Math.max(0.5, W * 0.07);
  c.beginPath(); c.moveTo(L * 0.05, 0); c.lineTo(L * 0.92, 0); c.stroke();
  c.restore();
}
const stem = (c: Ctx, pts: readonly [number, number][], w: number, col: string): void => {
  c.strokeStyle = col; c.lineWidth = w; c.lineCap = 'round';
  c.beginPath(); c.moveTo(pts[0][0], pts[0][1]);
  if (pts.length === 3) c.quadraticCurveTo(pts[1][0], pts[1][1], pts[2][0], pts[2][1]); else for (const p of pts.slice(1)) c.lineTo(p[0], p[1]);
  c.stroke();
};
/** Blade of grass or flax: a tapering curve from root to tip. */
function blade(c: Ctx, x: number, y: number, tx: number, ty: number, w: number, bend: number, t: Tone): void {
  const mx = (x + tx) / 2 + bend, my = (y + ty) / 2 - Math.abs(bend) * 0.4;
  const g = c.createLinearGradient(x, y, tx, ty);
  g.addColorStop(0, hsl(t.h, t.s, t.l * 0.62)); g.addColorStop(0.6, hsl(t.h, t.s, t.l)); g.addColorStop(1, hsl(t.h - 8, t.s * 0.9, t.l * 1.25));
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(x - w / 2, y); c.quadraticCurveTo(mx - w / 2, my, tx, ty); c.quadraticCurveTo(mx + w / 2, my, x + w / 2, y);
  c.fill();
}
/** A round flower of n petals. */
function bloom(c: Ctx, x: number, y: number, r: number, n: number, t: Tone, eye: string | null, rnd: Rng): void {
  const a0 = rnd() * TAU;
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * TAU + (rnd() - 0.5) * 0.25;
    c.fillStyle = hsl(t.h + (rnd() - 0.5) * 10, t.s, t.l * (0.82 + 0.32 * rnd()));
    c.beginPath(); c.ellipse(x + Math.cos(a) * r * 0.52, y + Math.sin(a) * r * 0.52, r * 0.54, r * 0.36, a, 0, TAU); c.fill();
  }
  if (eye) { c.fillStyle = eye; c.beginPath(); c.arc(x, y, r * 0.2, 0, TAU); c.fill(); }
}
/** Rose: petals curling round a dark heart. */
function rose(c: Ctx, x: number, y: number, r: number, t: Tone, rnd: Rng): void {
  for (let k = 0; k < 3; k++) for (let i = 0; i < 7 - k * 2; i++) {
    const a = rnd() * 0.4 + (i / (7 - k * 2)) * TAU, q = r * (0.55 - k * 0.2);
    c.fillStyle = hsl(t.h + (rnd() - 0.5) * 8, t.s, t.l * (0.78 + 0.13 * k + 0.24 * rnd()));
    c.beginPath(); c.ellipse(x + Math.cos(a) * q, y + Math.sin(a) * q, r * (0.5 - k * 0.09), r * (0.4 - k * 0.08), a + 1.3, 0, TAU); c.fill();
  }
  c.fillStyle = hsl(t.h, t.s, t.l * 0.55);
  c.beginPath(); c.arc(x, y, r * 0.13, 0, TAU); c.fill();
}

const S = 256;
/** Fills a rounded blob of the cell with leaves, dark ones behind, light ones in front. */
function clump(c: Ctx, rnd: Rng, n: number, L: number, W: number, t: Tone, r = 116, cy = 128, squash = 1): void {
  for (let i = 0; i < n; i++) {
    const f = i / n, a = rnd() * TAU, q = Math.sqrt(rnd()) * r, x = 128 + Math.cos(a) * q * 0.94, y = cy + Math.sin(a) * q * squash;
    const b = a + (rnd() - 0.5) * 2.2, l = L * (0.7 + 0.6 * rnd());
    leaf(c, x - Math.cos(b) * l * 0.5, y - Math.sin(b) * l * 0.5, l, W * (0.8 + 0.4 * rnd()), b, { h: t.h + (rnd() - 0.5) * 16, s: t.s * (0.85 + 0.3 * rnd()), l: t.l * (0.45 + 0.75 * f + 0.2 * rnd()) });
  }
}

const GREEN: Tone = { h: 96, s: 38, l: 30 };
const PAINT: Record<Plant, (c: Ctx, r: Rng) => void> = {
  box: (c, r) => clump(c, r, 620, 17, 10, { h: 98, s: 40, l: 28 }, 122),
  box2: (c, r) => clump(c, r, 420, 24, 13, { h: 88, s: 42, l: 31 }, 118),
  broad: (c, r) => clump(c, r, 120, 50, 30, { h: 104, s: 36, l: 31 }, 100),
  broad2: (c, r) => clump(c, r, 90, 62, 26, { h: 92, s: 38, l: 33 }, 96),
  hydrangea: (c, r) => head(c, r, { h: 226, s: 48, l: 66 }),
  hydrangeaPink: (c, r) => head(c, r, { h: 330, s: 46, l: 70 }),
  roseRed: (c, r) => { clump(c, r, 190, 28, 17, { h: 108, s: 38, l: 27 }, 112); for (let i = 0; i < 15; i++) { const a = r() * TAU, q = Math.sqrt(r()) * 96; rose(c, 128 + Math.cos(a) * q, 128 + Math.sin(a) * q, 15 + r() * 8, { h: 352, s: 68, l: 40 }, r); } },
  roseCream: (c, r) => { clump(c, r, 190, 28, 17, { h: 104, s: 36, l: 29 }, 112); for (let i = 0; i < 17; i++) { const a = r() * TAU, q = Math.sqrt(r()) * 98; rose(c, 128 + Math.cos(a) * q, 128 + Math.sin(a) * q, 14 + r() * 8, { h: 42, s: 52, l: 84 }, r); } },
  lavender: (c, r) => {
    for (let i = 0; i < 90; i++) blade(c, 128 + (r() - 0.5) * 90, 254, 128 + (r() - 0.5) * 230, 130 + r() * 90, 3.4, (r() - 0.5) * 24, { h: 100, s: 20, l: 38 + r() * 12 });
    for (let i = 0; i < 46; i++) {
      const x0 = 128 + (r() - 0.5) * 80, x = 128 + (r() - 0.5) * 226, y = 14 + r() * 100;
      stem(c, [[x0, 250], [(x0 + x) / 2, 150], [x, y + 34]], 1.5, hsl(98, 22, 40));
      for (let k = 0; k < 9; k++) for (let s = -1; s <= 1; s++) { c.fillStyle = hsl(262 + r() * 14, 38 + r() * 16, 44 + r() * 24); c.beginPath(); c.ellipse(x + s * 3.2 + (r() - 0.5) * 2, y + k * 4.4, 2.9, 2.5, 0, 0, TAU); c.fill(); }
    }
  },
  lupin: (c, r) => lupin(c, r, [{ h: 268, s: 46, l: 56 }, { h: 288, s: 40, l: 66 }]),
  lupinPink: (c, r) => lupin(c, r, [{ h: 328, s: 56, l: 68 }, { h: 344, s: 60, l: 80 }]),
  lupinBlue: (c, r) => lupin(c, r, [{ h: 232, s: 50, l: 56 }, { h: 222, s: 34, l: 82 }]),
  grass: (c, r) => { for (let i = 0; i < 120; i++) { const x = 128 + (r() - 0.5) * 150; blade(c, x, 255, x + (r() - 0.5) * 130, 20 + Math.pow(r(), 0.6) * 170, 4 + r() * 3.4, (r() - 0.5) * 40, { h: 84 + r() * 16, s: 40, l: 32 + r() * 12 }); } },
  grass2: (c, r) => { for (let i = 0; i < 90; i++) { const x = 128 + (r() - 0.5) * 200; blade(c, x, 255, x + (r() - 0.5) * 90, 90 + r() * 140, 4 + r() * 3, (r() - 0.5) * 30, { h: 78 + r() * 18, s: 38, l: 33 + r() * 12 }); } for (let i = 0; i < 16; i++) { const x = 128 + (r() - 0.5) * 190, y = 40 + r() * 90; stem(c, [[x + (r() - 0.5) * 40, 254], [x, y]], 1.2, hsl(58, 30, 50)); for (let k = 0; k < 7; k++) { c.fillStyle = hsl(50, 34, 56 + r() * 12); c.beginPath(); c.ellipse(x + (r() - 0.5) * 5, y + k * 3.4, 1.7, 3, 0.4, 0, TAU); c.fill(); } } },
  tussock: (c, r) => { for (let i = 0; i < 230; i++) { const a = (r() - 0.5) * 2.7, L = 120 + r() * 110; blade(c, 128 + (r() - 0.5) * 34, 254, 128 + Math.sin(a) * L * 0.86, 254 - Math.cos(a * 0.85) * L, 2.6 + r() * 1.6, Math.sin(a) * -26, { h: 42 + r() * 12, s: 42, l: 42 + r() * 20 }); } },
  geranium: (c, r) => { clump(c, r, 150, 30, 25, { h: 106, s: 40, l: 31 }, 118, 168, 0.7); for (let i = 0; i < 17; i++) { const x = 24 + r() * 208, y = 26 + r() * 110; stem(c, [[x + (r() - 0.5) * 20, 190], [x, y]], 1.8, hsl(96, 34, 36)); for (let k = 0; k < 13; k++) bloom(c, x + (r() - 0.5) * 27, y + (r() - 0.5) * 21, 6.2, 5, { h: 356, s: 76, l: 46 }, null, r); } },
  petunia: (c, r) => { clump(c, r, 230, 24, 13, { h: 98, s: 38, l: 31 }, 120, 124, 0.98); const hues: Tone[] = [{ h: 318, s: 58, l: 56 }, { h: 272, s: 46, l: 50 }, { h: 330, s: 20, l: 90 }]; for (let i = 0; i < 44; i++) { const a = r() * TAU, q = Math.sqrt(r()) * 108; bloom(c, 128 + Math.cos(a) * q, 126 + Math.sin(a) * q, 12 + r() * 4, 5, hues[Math.floor(r() * 3)], hsl(50, 40, 70), r); } },
  fern: (c, r) => { for (let i = 0; i < 13; i++) { const a = -Math.PI / 2 + (i / 12 - 0.5) * 2.7, L = 150 + r() * 80; for (let k = 4; k < 44; k++) { const f = k / 44, q = f * L, x = 128 + Math.cos(a) * q, y = 250 + Math.sin(a) * q + f * f * 34; for (const s of [1, -1]) leaf(c, x, y, 30 * Math.sin(Math.PI * Math.min(1, f + 0.12)) + 3, 6.5, a + s * 1.15, { h: 98 + r() * 12, s: 44, l: 26 + f * 14 + r() * 5 }); } } },
  daisy: (c, r) => { clump(c, r, 200, 20, 8, { h: 100, s: 34, l: 30 }, 116, 190, 0.55); for (let i = 0; i < 26; i++) { const x = 20 + r() * 216, y = 20 + r() * 140; stem(c, [[x + (r() - 0.5) * 26, 210], [x, y]], 1.5, hsl(96, 32, 38)); bloom(c, x, y, 12 + r() * 3, 13, { h: 60, s: 12, l: 91 }, hsl(46, 84, 50), r); } },
  ivy: (c, r) => { for (let i = 0; i < 210; i++) { const f = i / 210, a = r() * TAU, q = Math.sqrt(r()) * 114, x = 128 + Math.cos(a) * q, y = 128 + Math.sin(a) * q, d = Math.PI / 2 + (r() - 0.5) * 1.3; for (const s of [-0.75, 0.75, 0]) leaf(c, x, y, s ? 17 : 25, 12, d + s, { h: 112 + r() * 14, s: 34, l: (18 + 17 * f) * (0.85 + 0.3 * r()) }); } },
  flax: (c, r) => { for (let i = 0; i < 46; i++) { const a = (r() - 0.5) * 1.9, L = 170 + r() * 80; blade(c, 128 + a * 26, 255, 128 + Math.sin(a) * L * 0.8, 255 - Math.cos(a) * L, 11 + r() * 5, (r() - 0.5) * 22, { h: 88 + r() * 18, s: 30, l: 28 + r() * 13 }); } for (let i = 0; i < 3; i++) { const x = 100 + i * 30; stem(c, [[x, 250], [x + (r() - 0.5) * 24, 10]], 3.4, hsl(14, 34, 24)); for (let k = 0; k < 8; k++) leaf(c, x + (r() - 0.5) * 12, 14 + k * 11, 17, 7, -1.2 + (k % 2) * -0.9, { h: 8, s: 52, l: 32 }); } },
  rush: (c, r) => { for (let i = 0; i < 100; i++) { const x = 128 + (r() - 0.5) * 150; blade(c, x, 255, x + (r() - 0.5) * 60, 8 + Math.pow(r(), 0.7) * 150, 3.4, (r() - 0.5) * 14, { h: 82 + r() * 14, s: 30, l: 28 + r() * 13 }); } },
  foxglove: (c, r) => { clump(c, r, 60, 46, 20, GREEN, 96, 208, 0.42); for (let i = 0; i < 4; i++) { const x = 52 + i * 50 + r() * 12, top = 10 + r() * 46; stem(c, [[x, 230], [x + 3, top]], 3, hsl(94, 30, 38)); for (let k = 0; k < 15; k++) { const f = k / 15, y = top + 8 + f * 130, w = 5 + f * 8; c.fillStyle = hsl(312 + r() * 14, 46, 60 + r() * 14); c.beginPath(); c.ellipse(x + (k % 2 ? 1 : -1) * w * 0.8, y, w * 0.72, w * 1.05, (k % 2 ? -1 : 1) * 0.5, 0, TAU); c.fill(); c.fillStyle = hsl(320, 40, 34); c.beginPath(); c.ellipse(x + (k % 2 ? 1 : -1) * w * 1.1, y + w * 0.8, w * 0.42, w * 0.22, 0, 0, TAU); c.fill(); } } },
  hollyhock: (c, r) => { for (let i = 0; i < 3; i++) { const x = 58 + i * 70, top = 8 + r() * 30, t: Tone = [{ h: 340, s: 58, l: 56 }, { h: 350, s: 60, l: 80 }, { h: 44, s: 60, l: 78 }][i]; stem(c, [[x, 254], [x + 4, top]], 4, hsl(92, 30, 36)); for (let k = 0; k < 16; k++) leaf(c, x, 120 + k * 9, 34, 27, (k % 2 ? 0.3 : Math.PI - 0.3) + (r() - 0.5), { h: 96, s: 34, l: 27 + r() * 9 }); for (let k = 0; k < 13; k++) { const f = k / 13; bloom(c, x + (r() - 0.5) * 22, top + 6 + f * 150, 5 + f * 12, 5, t, hsl(54, 60, 70), r); } } },
  agapanthus: (c, r) => { for (let i = 0; i < 46; i++) { const a = (r() - 0.5) * 2.5; blade(c, 128 + a * 14, 255, 128 + Math.sin(a) * 118, 255 - Math.cos(a) * (90 + r() * 40), 9, 0, { h: 100, s: 40, l: 28 + r() * 10 }); } for (let i = 0; i < 5; i++) { const x = 36 + i * 46 + r() * 10, y = 44 + r() * 40; stem(c, [[128 + (x - 128) * 0.4, 240], [x, y]], 3, hsl(98, 34, 40)); for (let k = 0; k < 44; k++) { const a = r() * TAU, q = Math.sqrt(r()) * 25; bloom(c, x + Math.cos(a) * q, y + Math.sin(a) * q, 5.4, 6, { h: 232, s: 48, l: 62 }, null, r); } } },
  kowhai: (c, r) => { clump(c, r, 260, 13, 6, { h: 90, s: 34, l: 34 }, 112); for (let i = 0; i < 70; i++) { const a = r() * TAU, q = Math.sqrt(r()) * 108, x = 128 + Math.cos(a) * q, y = 122 + Math.sin(a) * q; for (let k = 0; k < 3; k++) leaf(c, x + k * 3 - 3, y, 20, 8, Math.PI / 2 + (k - 1) * 0.35, { h: 46 + r() * 6, s: 84, l: 50 + r() * 10 }); } },
  rata: (c, r) => { clump(c, r, 300, 19, 11, { h: 112, s: 32, l: 25 }, 116); for (let i = 0; i < 24; i++) { const a = r() * TAU, q = Math.sqrt(r()) * 100, x = 128 + Math.cos(a) * q, y = 124 + Math.sin(a) * q; for (let k = 0; k < 46; k++) { const b = r() * TAU, L = 8 + r() * 9; stem(c, [[x, y], [x + Math.cos(b) * L, y + Math.sin(b) * L]], 1.3, hsl(354 + r() * 8, 78, 36 + r() * 16)); } } },
  beech: (c, r) => { for (let i = 0; i < 9; i++) { const a = -Math.PI / 2 + (i / 8 - 0.5) * 3.6; stem(c, [[128, 232], [128 + Math.cos(a) * 60, 200 + Math.sin(a) * 70], [128 + Math.cos(a) * 116, 150 + Math.sin(a) * 118]], 2.2, hsl(26, 26, 22)); } clump(c, r, 560, 14, 9, { h: 94, s: 38, l: 30 }, 118, 126, 0.96); },
  cloth: (c) => { c.fillStyle = '#fff'; c.fillRect(0, 0, S, S); },
  poppy: (c, r) => { for (let i = 0; i < 70; i++) { const x = 128 + (r() - 0.5) * 200; blade(c, x, 255, x + (r() - 0.5) * 70, 150 + r() * 70, 5, (r() - 0.5) * 20, { h: 92, s: 28, l: 36 + r() * 8 }); } const t: Tone[] = [{ h: 14, s: 82, l: 54 }, { h: 44, s: 90, l: 56 }, { h: 52, s: 30, l: 90 }]; for (let i = 0; i < 19; i++) { const x = 22 + r() * 212, y = 20 + r() * 110; stem(c, [[x + (r() - 0.5) * 40, 250], [x, y]], 1.6, hsl(92, 26, 42)); bloom(c, x, y, 14 + r() * 5, 4, t[i % 3], hsl(58, 60, 46), r); } },
  greens: (c, r) => { for (let i = 0; i < 40; i++) { const a = r() * TAU, f = i / 40; leaf(c, 128 + Math.cos(a) * (1 - f) * 34, 150 + Math.sin(a) * (1 - f) * 26, 88 * (1 - f * 0.55), 62 * (1 - f * 0.4), a, { h: 92 + r() * 14, s: 34, l: 30 + f * 22 }); } },
  moss: (c, r) => clump(c, r, 1100, 8, 6, { h: 78, s: 40, l: 30 }, 122),
};
function head(c: Ctx, r: Rng, t: Tone): void {
  for (let i = 0; i < 11; i++) leaf(c, 128, 150, 118, 58, (i / 11) * TAU + r(), { h: 104, s: 36, l: 26 + r() * 9 });
  for (let i = 0; i < 260; i++) {
    const a = r() * TAU, f = i / 260, q = Math.sqrt(r()) * 92 * (1 - f * 0.25), x = 128 + Math.cos(a) * q, y = 124 + Math.sin(a) * q * 0.92;
    bloom(c, x, y, 10, 4, { h: t.h + (r() - 0.5) * 22, s: t.s, l: t.l * (0.62 + 0.42 * f - 0.14 * (y - 124) / 92) }, null, r);
  }
}
function lupin(c: Ctx, r: Rng, t: readonly Tone[]): void {
  for (let i = 0; i < 15; i++) { const x = 128 + (r() - 0.5) * 170, y = 178 + r() * 50; stem(c, [[128 + (x - 128) * 0.3, 254], [x, y]], 1.6, hsl(98, 30, 34)); for (let k = 0; k < 9; k++) leaf(c, x, y, 28, 9, (k / 9) * TAU, { h: 102, s: 32, l: 29 + r() * 12 }); }
  for (let i = 0; i < 5; i++) {
    const x = 30 + i * 49 + (r() - 0.5) * 18, top = 8 + r() * 44, L = 118 + r() * 24, k = t[i % t.length];
    stem(c, [[128 + (x - 128) * 0.5, 252], [x, top]], 2.6, hsl(94, 28, 38));
    for (let y = 0; y < L; y += 5) { const f = y / L, w = 3 + 12 * Math.sin(Math.min(1, f * 1.25) * 1.5); for (let s = -2; s <= 2; s++) { c.fillStyle = hsl(k.h + (r() - 0.5) * 16, k.s, k.l * (0.74 + 0.4 * r() + 0.12 * (1 - f))); c.beginPath(); c.ellipse(x + (s / 2) * w + (r() - 0.5) * 2, top + y + Math.abs(s) * 1.6, 4.1, 3.3, s * 0.4, 0, TAU); c.fill(); } }
  }
}

export function plantAtlas(anisotropy: number): THREE.DataTexture {
  const cv = document.createElement('canvas');
  cv.width = S * CELLS; cv.height = S * PLANT_ROWS;
  const c = cv.getContext('2d', { willReadFrequently: true })!;
  PLANTS.forEach((p, i) => {
    c.save();
    c.translate((i % CELLS) * S, Math.floor(i / CELLS) * S);
    c.beginPath(); c.rect(1, 1, S - 2, S - 2); c.clip();
    PAINT[p](c, mulberry32(9000 + i * 37));
    c.restore();
  });
  const W = S * CELLS, H = S * PLANT_ROWS, src = c.getImageData(0, 0, W, H).data, out = new Uint8Array(W * H * 4);
  // empty texels take the mean colour of their cell, so filtering never drags in black; rows flip to run upwards
  for (let i = 0; i < PLANTS.length; i++) {
    const x0 = (i % CELLS) * S, y0 = Math.floor(i / CELLS) * S;
    let r = 0, g = 0, b = 0, n = 1;
    for (let y = y0; y < y0 + S; y += 2) for (let x = x0; x < x0 + S; x += 2) { const k = (y * W + x) * 4; if (src[k + 3] > 200) { r += src[k]; g += src[k + 1]; b += src[k + 2]; n++; } }
    r /= n; g /= n; b /= n;
    for (let y = y0; y < y0 + S; y++) for (let x = x0; x < x0 + S; x++) {
      const k = (y * W + x) * 4, o = ((H - 1 - y) * W + x) * 4, a = src[k + 3], full = a > 24;
      out[o] = full ? src[k] : r; out[o + 1] = full ? src[k + 1] : g; out[o + 2] = full ? src[k + 2] : b; out[o + 3] = a;
    }
  }
  const t = new THREE.DataTexture(out, W, H, THREE.RGBAFormat);
  t.name = 'village-plants';
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = Math.min(4, anisotropy);
  t.needsUpdate = true;
  return t;
}

// ---- lettering

export type SignName =
  | 'rata' | 'post' | 'kowhai' | 'ferry' | 'schist' | 'tussock' | 'bakery' | 'beech' | 'lakeview' | 'cafe' | 'menu' | 'honesty' | 'boats' | 'letters'
  | 'oval' | 'jettyWay' | 'bridgeWay' | 'bakeryWay' | 'cafeWay' | 'gilt' | 'open' | 'tui' | 'kea' | 'weka' | 'lifebuoy' | 'depth';
interface Sign { w: number; h: number; draw(c: Ctx, w: number, h: number): void }
const SERIF = "Georgia, 'Times New Roman', 'DejaVu Serif', serif", HAND = "'Bradley Hand', 'Segoe Print', 'Chalkboard SE', 'Comic Sans MS', 'DejaVu Sans', cursive";

function text(c: Ctx, s: string, x: number, y: number, px: number, col: string, o: { font?: string; weight?: string; space?: number; align?: CanvasTextAlign; max?: number } = {}): void {
  c.fillStyle = col; c.textAlign = o.align ?? 'center'; c.textBaseline = 'middle';
  c.font = `${o.weight ?? '600'} ${px}px ${o.font ?? SERIF}`;
  c.letterSpacing = `${o.space ?? 0}px`;
  c.fillText(s, x, y, o.max);
  c.letterSpacing = '0px';
}
const plaque = (name: string, bg: string, fg: string, line = fg): Sign => ({ w: 384, h: 96, draw: (c, w, h) => {
  c.fillStyle = bg; c.fillRect(0, 0, w, h);
  c.strokeStyle = line; c.lineWidth = 3; c.strokeRect(9, 9, w - 18, h - 18);
  text(c, name, w / 2, h / 2 + 3, 40, fg, { max: w - 40, space: 1 });
} });
const finger = (s: string, dist: string): Sign => ({ w: 256, h: 48, draw: (c, w, h) => { c.fillStyle = '#f1ecdd'; c.fillRect(0, 0, w, h); text(c, s, 16, h / 2 + 2, 28, '#1d2a26', { align: 'left', max: 170, space: 1 }); text(c, dist, w - 14, h / 2 + 2, 19, '#5a5a4c', { align: 'right' }); } });
const boat = (s: string): Sign => ({ w: 128, h: 32, draw: (c, w, h) => text(c, s, w / 2, h / 2 + 1, 25, '#f4efdf', { space: 3 }) });

const SIGNS: Record<SignName, Sign> = {
  rata: plaque('Rata Cottage', '#7c1f22', '#f3e6c6'), kowhai: plaque('Kowhai House', '#2c3a33', '#efc34a'), ferry: plaque("Ferryman's Cottage", '#173229', '#e9e2cd'),
  schist: plaque('Schist House', '#33383a', '#e4ddcb'), tussock: plaque('Tussock Cottage', '#efe9d8', '#4a4436'), beech: plaque('Beech Cottage', '#3b2a1e', '#e8d8b5'), lakeview: plaque('Lake View', '#f2efe6', '#23475a'),
  post: { w: 640, h: 96, draw: (c, w, h) => { c.fillStyle = '#16283e'; c.fillRect(0, 0, w, h); c.strokeStyle = '#d6b465'; c.lineWidth = 3; c.strokeRect(8, 8, w - 16, h - 16); text(c, 'POST & TELEGRAPH', w / 2, 42, 40, '#ecd9a4', { space: 5, max: w - 50 }); text(c, 'EST. 1878', w / 2, 74, 17, '#cdb375', { space: 6 }); } },
  bakery: { w: 640, h: 112, draw: (c, w, h) => { c.fillStyle = '#23424a'; c.fillRect(0, 0, w, h); c.strokeStyle = '#e8d6a8'; c.lineWidth = 3; c.strokeRect(8, 8, w - 16, h - 16); text(c, 'THE BAKERY', w / 2, h / 2 + 3, 62, '#f2e3bb', { space: 8, max: w - 40 }); } },
  gilt: { w: 512, h: 128, draw: (c, w) => { text(c, 'BREAD  ·  PIES  ·  CAKES', w / 2, 40, 36, '#e2bd63', { space: 3, max: w - 20 }); text(c, 'baked here from four in the morning', w / 2, 92, 24, '#e2bd63', { weight: 'italic 500', max: w - 20 }); } },
  cafe: { w: 640, h: 128, draw: (c, w, h) => { c.fillStyle = '#1f3b33'; c.fillRect(0, 0, w, h); c.strokeStyle = '#d9b86a'; c.lineWidth = 4; c.strokeRect(9, 9, w - 18, h - 18); text(c, 'THE TWELFTH MAN', w / 2, 52, 50, '#f0dfae', { space: 4, max: w - 44 }); text(c, 'COFFEE  &  DRINKS', w / 2, 97, 22, '#d9c07f', { space: 7 }); } },
  menu: { w: 320, h: 448, draw: (c, w, h) => {
    c.fillStyle = '#22282a'; c.fillRect(0, 0, w, h);
    const r = mulberry32(5);
    for (let i = 0; i < 60; i++) { c.fillStyle = `rgba(235,238,232,${0.012 + 0.02 * r()})`; c.beginPath(); c.ellipse(r() * w, r() * h, 30 + r() * 70, 10 + r() * 26, r() * 3, 0, TAU); c.fill(); }
    text(c, 'Tea interval', w / 2, 44, 38, '#f3efe2', { font: HAND, weight: '500', max: w - 30 });
    stem(c, [[46, 74], [w / 2, 82], [w - 46, 72]], 2.5, '#d9a24a');
    const rows: [string, string][] = [['Flat white', '5'], ['Pot of tea', '5'], ['Ginger beer', '6'], ['Cheese scone', '6'], ['Mince pie', '7'], ['Lamington', '5'], ['Soup & bread', '12'], ['Pavlova', '9']];
    rows.forEach(([a, b], i) => { const y = 112 + i * 36; text(c, a, 30, y, 25, i % 3 === 1 ? '#f0c98a' : '#ece9dc', { font: HAND, weight: '500', align: 'left', max: 210 }); text(c, b, w - 32, y, 25, '#ece9dc', { font: HAND, weight: '500', align: 'right' }); });
    text(c, 'Bails on till late', w / 2, h - 28, 22, '#a8c6b0', { font: HAND, weight: '500' });
  } },
  honesty: { w: 256, h: 192, draw: (c, w, h) => { c.fillStyle = '#efe8d3'; c.fillRect(0, 0, w, h); text(c, 'HONESTY BOX', w / 2, 34, 29, '#7a2b22', { space: 1, max: w - 20 }); ['Eggs  $7 doz', 'Rhubarb  $4', 'Quince jelly  $6'].forEach((s, i) => text(c, s, w / 2, 78 + i * 34, 25, '#33332b', { font: HAND, weight: '500', max: w - 24 })); } },
  boats: { w: 512, h: 96, draw: (c, w, h) => { c.fillStyle = '#efe7d2'; c.fillRect(0, 0, w, h); text(c, 'BOATS FOR HIRE', w / 2, 36, 40, '#7c2620', { space: 4, max: w - 30 }); text(c, 'BY THE HOUR OR UNTIL TEA', w / 2, 74, 18, '#5b4a3a', { space: 4 }); } },
  letters: { w: 128, h: 64, draw: (c, w, h) => { text(c, 'LETTERS', w / 2, h / 2, 24, '#f1e2b4', { space: 2 }); } },
  oval: finger('THE OVAL', '50 m'), jettyWay: finger('JETTY', '125 m'), bridgeWay: finger('FOOTBRIDGE', '60 m'), bakeryWay: finger('BAKERY', '130 m'), cafeWay: finger('CAFÉ', '60 m'),
  open: { w: 128, h: 80, draw: (c, w, h) => { c.fillStyle = '#23424a'; c.fillRect(0, 0, w, h); text(c, 'OPEN', w / 2, h / 2 + 2, 36, '#f2e3bb', { space: 3 }); } },
  tui: boat('TUI'), kea: boat('KEA'), weka: boat('WEKA'),
  lifebuoy: { w: 256, h: 32, draw: (c, w, h) => text(c, 'JETTY  ·  JETTY  ·  JETTY', w / 2, h / 2 + 1, 19, '#23323a', { space: 2, max: w - 6 }) },
  depth: { w: 48, h: 256, draw: (c, w, h) => { c.fillStyle = '#f2eee0'; c.fillRect(0, 0, w, h); for (let i = 0; i < 16; i++) { c.fillStyle = '#20262a'; c.fillRect(0, i * 16, i % 2 ? 14 : 24, 8); if (i % 4 === 0) text(c, String(4 - i / 4), 36, i * 16 + 10, 18, '#20262a'); } } },
};

const SW = 2048, SH = 1024;
const PLACE = (() => {
  const m = {} as Record<SignName, [number, number, number, number]>;
  let x = 4, y = 4, row = 0;
  for (const k of (Object.keys(SIGNS) as SignName[]).sort((a, b) => SIGNS[b].h - SIGNS[a].h)) {
    const s = SIGNS[k];
    if (x + s.w + 4 > SW) { x = 4; y += row + 8; row = 0; }
    m[k] = [x, y, s.w, s.h];
    x += s.w + 8; row = Math.max(row, s.h);
  }
  return m;
})();
/** Texture rectangle of a sign [u0, v0, u1, v1] and its height over width. */
export function signUv(k: SignName): { uv: [number, number, number, number]; aspect: number } {
  const [x, y, w, h] = PLACE[k];
  return { uv: [(x + 1) / SW, 1 - (y + h - 1) / SH, (x + w - 1) / SW, 1 - (y + 1) / SH], aspect: h / w };
}

export function signAtlas(anisotropy: number): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = SW; cv.height = SH;
  const c = cv.getContext('2d')!;
  for (const k of Object.keys(SIGNS) as SignName[]) {
    const [x, y, w, h] = PLACE[k];
    c.save(); c.translate(x, y); c.beginPath(); c.rect(0, 0, w, h); c.clip(); SIGNS[k].draw(c, w, h); c.restore();
  }
  const t = new THREE.CanvasTexture(cv);
  t.name = 'village-signs';
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}
