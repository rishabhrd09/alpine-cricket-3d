// Meadow plants on one sheet, drawn at start-up: grass, seed heads, tussock, flax, the lake's lupins, daisies and
// buttercups. Grass is drawn in greys and takes the colour of the ground it stands on; the rest bring their own.
import type * as THREE from 'three';
import { clamp, lerp, mulberry32, smooth, type Rng } from '../core/math.ts';
import { coverageMips, type Cell } from './valley-foliage.ts';

const cell = (x: number, y: number, w: number, h: number): Cell => [x / 8, y / 8, (x + w) / 8, (y + h) / 8];

/** Every plant: place on the sheet, size in metres, and whether the ground tints it. The order is the plant's number. */
export const PLANTS = [
  { name: 'grass', cell: cell(0, 0, 2, 2), w: 0.80, h: 0.46, tint: true },
  { name: 'rank', cell: cell(2, 0, 2, 2), w: 0.86, h: 0.60, tint: true },
  { name: 'seed', cell: cell(4, 0, 2, 2), w: 0.74, h: 0.82, tint: true },
  { name: 'flax', cell: cell(6, 0, 2, 2), w: 1.9, h: 1.7, tint: false },
  { name: 'violet', cell: cell(0, 2, 2, 3), w: 0.74, h: 1.05, tint: false },
  { name: 'blue', cell: cell(2, 2, 2, 3), w: 0.74, h: 1.12, tint: false },
  { name: 'pink', cell: cell(4, 2, 2, 3), w: 0.74, h: 1.02, tint: false },
  { name: 'cream', cell: cell(6, 2, 2, 3), w: 0.74, h: 1.08, tint: false },
  { name: 'tussock', cell: cell(0, 5, 3, 3), w: 1.25, h: 0.92, tint: false },
  { name: 'tussockB', cell: cell(3, 5, 3, 3), w: 1.15, h: 0.86, tint: false },
  { name: 'daisy', cell: cell(6, 5, 2, 1.5), w: 0.44, h: 0.29, tint: false },
  { name: 'buttercup', cell: cell(6, 6.5, 2, 1.5), w: 0.56, h: 0.42, tint: false },
] as const;
export type PlantName = (typeof PLANTS)[number]['name'];
export const plantNumber = (name: PlantName): number => PLANTS.findIndex((p) => p.name === name);

type G = CanvasRenderingContext2D;
type RGB = readonly [number, number, number];
const css = (c: RGB, k = 1): string => `rgb(${clamp(c[0] * k, 0, 255) | 0},${clamp(c[1] * k, 0, 255) | 0},${clamp(c[2] * k, 0, 255) | 0})`;
const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** A tapering blade that bends over under its own weight. Returns its tip. */
function blade(g: G, x: number, y: number, ang: number, len: number, wide: number, droop: number, low: string, high: string): [number, number] {
  const mx = x + Math.cos(ang) * len * 0.55, my = y + Math.sin(ang) * len * 0.55, a2 = ang + droop;
  const tx = mx + Math.cos(a2) * len * 0.5, ty = my + Math.sin(a2) * len * 0.5, nx = -Math.sin(ang) * wide * 0.5, ny = Math.cos(ang) * wide * 0.5;
  const c = g.createLinearGradient(x, y, tx, ty);
  c.addColorStop(0, low); c.addColorStop(0.75, high);
  g.fillStyle = c;
  g.beginPath();
  g.moveTo(x - nx, y - ny); g.quadraticCurveTo(mx - nx, my - ny, tx, ty); g.quadraticCurveTo(mx + nx, my + ny, x + nx, y + ny);
  g.fill();
  return [tx, ty];
}

interface Tuft { n: number; tall: number; foot: number; fan: number; wide: number; droop: number; low: RGB; high: RGB; vary: number; heads: number }

function tuft(g: G, w: number, h: number, seed: number, o: Tuft): void {
  const rng = mulberry32(seed), s = w / 512;
  for (let i = 0; i < o.n; i++) {
    const back = 1 - i / o.n, u = rng() - 0.5, x = w / 2 + u * w * o.foot, lean = (u * 1.5 + (rng() - 0.5) * 0.9) * o.fan, a = -Math.PI / 2 + lean;
    const len = h * o.tall * (0.45 + 0.55 * rng()) * (1 - 0.3 * Math.abs(lean)), k = (0.62 + 0.38 * (1 - back)) * (1 - o.vary / 2 + o.vary * rng());
    const [tx, ty] = blade(g, x, h * 0.995, a, len, (o.wide * (0.7 + 0.6 * rng())) * s, (lean > 0 ? 1 : -1) * o.droop * rng(), css(o.low, k), css(o.high, k));
    if (rng() < o.heads) {
      // a loose seed head
      g.fillStyle = css([226, 208, 168], 0.75 + 0.3 * rng());
      const n = 12, dx = Math.cos(a + (lean > 0 ? 0.3 : -0.3)), dy = Math.sin(a + (lean > 0 ? 0.3 : -0.3));
      for (let q = 0; q < n; q++) { const v = q / n, r = 26 * s * v; g.beginPath(); g.ellipse(tx + dx * (30 - 62 * v) * s + (rng() - 0.5) * r, ty + dy * (30 - 62 * v) * s + (rng() - 0.5) * r * 0.5, 4.4 * s, 2 * s, a, 0, 7); g.fill(); }
    }
  }
}

/** Palmate lupin leaf: leaflets round a point, seen at a slant. */
function palm(g: G, x: number, y: number, r: number, turn: number, squash: number, c: RGB): void {
  for (let k = 0; k < 9; k++) {
    const a = turn + (k / 9) * Math.PI * 2, l = r * (0.85 + 0.15 * Math.cos(a - turn)), ex = x + Math.cos(a) * l, ey = y + Math.sin(a) * l * squash, nx = -Math.sin(a) * r * 0.13, ny = Math.cos(a) * r * 0.13 * squash;
    g.fillStyle = css(c, 0.82 + 0.3 * ((k * 5) % 9) / 9);
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + (ex - x) * 0.6 + nx, y + (ey - y) * 0.6 + ny, ex, ey); g.quadraticCurveTo(x + (ex - x) * 0.6 - nx, y + (ey - y) * 0.6 - ny, x, y); g.fill();
  }
}

/** Russell lupin: a mound of hand-shaped leaves and several tall spires, open below and in bud at the tip. */
function lupin(g: G, w: number, h: number, seed: number, body: RGB, flag: RGB, spires: number): void {
  const rng = mulberry32(seed), s = w / 512;
  g.lineCap = 'round';
  for (let i = 0; i < 46; i++) {
    const a = -Math.PI / 2 + (rng() - 0.5) * 2.7, l = h * (0.08 + 0.33 * rng()), x = w / 2 + (rng() - 0.5) * w * 0.12, ex = x + Math.cos(a) * l * 1.05, ey = h * 0.985 + Math.sin(a) * l, k = 0.5 + 0.55 * (i / 46);
    g.strokeStyle = css([66, 92, 44], k); g.lineWidth = 3 * s;
    g.beginPath(); g.moveTo(x, h * 0.995); g.quadraticCurveTo(x, ey + l * 0.3, ex, ey); g.stroke();
    palm(g, clamp(ex, 50 * s, w - 50 * s), Math.min(ey, h - 26 * s), (34 + 16 * rng()) * s, rng() * 6, 0.42 + 0.3 * rng(), mix([62, 92, 44], [112, 142, 74], rng()));
  }
  const at = Array.from({ length: spires }, (_, i) => i).sort((a, b) => Math.abs(b - (spires - 1) / 2) - Math.abs(a - (spires - 1) / 2));
  for (const i of at) {
    const u = spires > 1 ? i / (spires - 1) - 0.5 : 0, top = h * (0.05 + 0.24 * rng() + 0.12 * Math.abs(u)), x0 = w / 2 + u * w * 0.2, x1 = w / 2 + u * w * 0.62 + (rng() - 0.5) * 24 * s, y0 = h * 0.97;
    const px = (t: number): number => lerp(x0, x1, t) + Math.sin(t * 2.6) * 7 * s * u, py = (t: number): number => lerp(y0, top, t), k = 0.82 + 0.24 * rng();
    g.strokeStyle = css([92, 112, 58], k); g.lineWidth = 5 * s;
    g.beginPath(); g.moveTo(px(0), py(0)); g.lineTo(px(0.5), py(0.5)); g.lineTo(px(1), py(1)); g.stroke();
    const foot = 0.42 + 0.06 * rng(), rings = 23;
    for (let q = 0; q < rings; q++) {
      const v = q / (rings - 1), t = lerp(foot, 0.995, v), x = px(t), y = py(t), r = 23 * s * Math.pow(1 - v, 0.62) + 3 * s, young = smooth(0.66, 1, v);
      for (let f = 0; f < 7; f++) {
        const a = (f / 6) * Math.PI, front = Math.sin(a), fx = x - Math.cos(a) * r, fy = y + front * r * 0.22 + (rng() - 0.5) * 3 * s;
        const c = mix(mix(body, flag, f % 2 ? 0.2 : 0.75 * rng()), [138, 150, 92], young * 0.75);
        g.fillStyle = css(c, k * (0.70 + 0.30 * front) * (0.9 + 0.2 * rng()));
        g.beginPath(); g.ellipse(fx, fy, r * 0.30 + 2.2 * s, r * 0.24 + 2.6 * s, -Math.cos(a) * 0.6, 0, 7); g.fill();
      }
    }
  }
}

/** Low plants with flowers held up on thin stems. */
function posy(g: G, w: number, h: number, seed: number, flowers: number, draw: (x: number, y: number, r: number, tilt: number, rng: Rng) => void): void {
  const rng = mulberry32(seed), s = w / 512;
  tuft(g, w, h, seed + 1, { n: 120, tall: 0.52, foot: 0.72, fan: 0.95, wide: 9, droop: 0.8, low: [44, 66, 26], high: [104, 138, 58], vary: 0.5, heads: 0 });
  g.lineCap = 'round';
  for (let i = 0; i < flowers; i++) {
    const x0 = w * (0.2 + 0.6 * rng()), x1 = clamp(x0 + (rng() - 0.5) * w * 0.3, 34 * s, w - 34 * s), y = h * (0.10 + 0.52 * rng());
    g.strokeStyle = css([96, 122, 58], 0.7 + 0.3 * rng()); g.lineWidth = 3.4 * s;
    g.beginPath(); g.moveTo(x0, h); g.quadraticCurveTo(x0, (h + y) / 2, x1, y); g.stroke();
    draw(x1, y, (19 + 7 * rng()) * s, 0.45 + 0.4 * rng(), rng);
  }
}

function daisy(g: G, x: number, y: number, r: number, tilt: number, rng: Rng): void {
  for (let k = 0; k < 15; k++) {
    const a = (k / 15) * Math.PI * 2;
    g.fillStyle = css([250, 249, 242], 0.86 + 0.14 * rng());
    g.save(); g.translate(x, y); g.scale(1, tilt); g.rotate(a);
    g.beginPath(); g.ellipse(r * 0.62, 0, r * 0.42, r * 0.14, 0, 0, 7); g.fill();
    g.restore();
  }
  g.fillStyle = css([236, 178, 40]);
  g.beginPath(); g.ellipse(x, y - r * 0.04, r * 0.3, r * 0.3 * tilt + r * 0.04, 0, 0, 7); g.fill();
}

function buttercup(g: G, x: number, y: number, r: number, tilt: number, rng: Rng): void {
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + 0.3;
    g.fillStyle = css([248, 206, 34], 0.86 + 0.16 * rng());
    g.beginPath(); g.ellipse(x + Math.cos(a) * r * 0.36, y + Math.sin(a) * r * 0.36 * tilt, r * 0.42, r * 0.38 * tilt + r * 0.06, a, 0, 7); g.fill();
  }
  g.fillStyle = css([206, 166, 30]);
  g.beginPath(); g.ellipse(x, y, r * 0.2, r * 0.2 * tilt, 0, 0, 7); g.fill();
}

export function drawMeadow(size: 1024 | 2048, anisotropy: number): THREE.DataTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  const put = (name: PlantName, draw: (w: number, h: number) => void): void => {
    const c = PLANTS[plantNumber(name)].cell, x = c[0] * size, y = c[1] * size, w = (c[2] - c[0]) * size, h = (c[3] - c[1]) * size;
    g.save();
    g.beginPath(); g.rect(x + 2, y + 2, w - 4, h - 3); g.clip();
    g.translate(x, y);
    draw(w, h);
    g.restore();
  };
  put('grass', (w, h) => tuft(g, w, h, 3, { n: 190, tall: 0.84, foot: 0.66, fan: 0.62, wide: 9, droop: 0.9, low: [92, 96, 86], high: [212, 214, 190], vary: 0.4, heads: 0 }));
  put('rank', (w, h) => tuft(g, w, h, 9, { n: 170, tall: 0.96, foot: 0.56, fan: 0.58, wide: 10, droop: 1.0, low: [84, 88, 78], high: [206, 208, 180], vary: 0.45, heads: 0.05 }));
  put('seed', (w, h) => tuft(g, w, h, 17, { n: 104, tall: 0.93, foot: 0.5, fan: 0.42, wide: 5.5, droop: 0.5, low: [110, 112, 94], high: [222, 214, 176], vary: 0.35, heads: 0.34 }));
  put('flax', (w, h) => tuft(g, w, h, 23, { n: 62, tall: 0.98, foot: 0.16, fan: 1.0, wide: 24, droop: 0.42, low: [48, 62, 34], high: [104, 124, 66], vary: 0.55, heads: 0 }));
  put('violet', (w, h) => lupin(g, w, h, 31, [104, 74, 152], [170, 134, 198], 5));
  put('blue', (w, h) => lupin(g, w, h, 37, [92, 92, 164], [160, 158, 206], 4));
  put('pink', (w, h) => lupin(g, w, h, 43, [194, 104, 146], [234, 178, 198], 5));
  put('cream', (w, h) => lupin(g, w, h, 53, [232, 216, 156], [246, 240, 214], 4));
  put('tussock', (w, h) => tuft(g, w, h, 61, { n: 620, tall: 0.97, foot: 0.13, fan: 0.98, wide: 5.2, droop: 0.95, low: [84, 74, 38], high: [204, 176, 108], vary: 0.6, heads: 0 }));
  put('tussockB', (w, h) => tuft(g, w, h, 67, { n: 540, tall: 0.95, foot: 0.14, fan: 1.06, wide: 5.2, droop: 1.05, low: [70, 70, 36], high: [182, 166, 96], vary: 0.6, heads: 0 }));
  put('daisy', (w, h) => posy(g, w, h, 71, 21, (x, y, r, t, rng) => daisy(g, x, y, r, t, rng)));
  put('buttercup', (w, h) => posy(g, w, h, 79, 17, (x, y, r, t, rng) => buttercup(g, x, y, r * 0.86, t, rng)));
  return coverageMips(cv, PLANTS.map((p) => p.cell), 0.5, 'valley-meadow', anisotropy);
}
