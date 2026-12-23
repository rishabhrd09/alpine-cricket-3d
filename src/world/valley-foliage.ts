// Leaves and needles: every tree and shrub in the valley is hung with sprays cut from one sheet, drawn here on a canvas
// at start-up. Shapes only carry colour and their own small depth shading; light comes from the shader.
//
// Alpha testing eats thin shapes as they shrink, so each mip level has its alpha rescaled until it covers as much as the
// full-size drawing does. A pine half a kilometre off keeps its needles instead of dissolving into sticks.
import * as THREE from 'three';
import { clamp, clamp01, lerp, mulberry32, smooth, type Rng } from '../core/math.ts';

/** Where a spray sits on the sheet, in uv: [u0, v0, u1, v1], v measured from the top of the drawing. */
export type Cell = readonly [number, number, number, number];
const cell = (x: number, y: number, w: number, h: number): Cell => [x / 8, y / 8, (x + w) / 8, (y + h) / 8];

/** Layout in eighths of the sheet. */
export const SPRAY = {
  /** long bough seen from above, stem along the middle, butt at the left */
  fir: cell(0, 0, 4, 2),
  firB: cell(4, 0, 4, 2),
  /** needle brushes, butt at the bottom */
  pine: cell(0, 2, 2, 2),
  pineB: cell(2, 2, 2, 2),
  /** fans of small leaves, butt at the bottom */
  beech: cell(4, 2, 2, 2),
  beechB: cell(6, 2, 2, 2),
  /** upright shoots, butt at the bottom */
  poplar: cell(0, 4, 2, 2),
  poplarB: cell(0, 6, 2, 2),
  /** hanging strands, butt at the top */
  willow: cell(2, 4, 2, 4),
  /** shrubs: matagouri, hebe and broom, butt at the bottom */
  scrub: cell(4, 4, 2, 2),
  fern: cell(6, 4, 2, 2),
  /** bare twigs for dead wood and winter branches */
  twig: cell(4, 6, 2, 2),
  /** soft round clump for shrubs a long way off */
  clump: cell(6, 6, 2, 2),
} as const;

type G = CanvasRenderingContext2D;
type RGB = readonly [number, number, number];
const css = (c: RGB, k = 1): string => `rgb(${clamp(c[0] * k, 0, 255) | 0},${clamp(c[1] * k, 0, 255) | 0},${clamp(c[2] * k, 0, 255) | 0})`;
const mixRgb = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Needles either side of a line from (x, y) along `ang`: one path, one colour. */
function needles(g: G, x: number, y: number, ang: number, len: number, long: number, step: number, splay: number, rng: Rng, colour: string, width: number): void {
  const c = Math.cos(ang), s = Math.sin(ang);
  g.beginPath();
  for (let d = 0; d < len; d += step) {
    const px = x + c * d, py = y + s * d, k = long * (0.75 + 0.5 * rng()) * (1 - 0.45 * smooth(0.55, 1, d / len));
    for (const side of [-1, 1]) {
      const a = ang + side * (splay + (rng() - 0.5) * 0.5);
      g.moveTo(px, py);
      g.lineTo(px + Math.cos(a) * k, py + Math.sin(a) * k);
    }
  }
  // the bud end
  g.moveTo(x + c * len, y + s * len);
  g.lineTo(x + c * (len + long * 0.8), y + s * (len + long * 0.8));
  g.strokeStyle = colour;
  g.lineWidth = width;
  g.stroke();
}

/** A drooping conifer bough from above. `s` = pixels per 1/1024 of the bough's length. */
function firBough(g: G, w: number, h: number, seed: number): void {
  const rng = mulberry32(seed), s = w / 1024, mid = h / 2;
  const deep: RGB = [36, 55, 38], body: RGB = [62, 88, 52], fresh: RGB = [110, 134, 76];
  g.lineCap = 'round';
  for (let layer = 0; layer < 2; layer++) {
    const gaps = layer === 0 ? 0.1 : 0.07;
    for (let t = 0.03; t < 0.985; t += layer === 0 ? 0.045 : 0.036) for (const side of [-1, 1]) {
      if (rng() < gaps) continue;
      const u = t + (rng() - 0.5) * 0.016;
      const profile = Math.min(0.42 + u * 2.4, 1) * Math.pow(1 - u, 0.72) * 1.18 + 0.05;
      let len = h * 0.47 * profile * (0.74 + 0.42 * rng());
      if (layer === 0) len *= 0.86;
      let a = side * lerp(1.12, 0.5, u) * (0.88 + 0.24 * rng()), x = u * w, y = mid;
      const tone = (0.62 + 0.38 * rng()) * (layer === 0 ? 0.6 : 1), n = Math.max(3, Math.round(len / (36 * s)));
      const bits = len / n;
      g.strokeStyle = css([62, 48, 34], tone);
      g.lineWidth = Math.max(1, 3.2 * s * (1 - u * 0.5));
      for (let k = 0; k < n; k++) {
        const v = k / n, nx = x + Math.cos(a) * bits, ny = y + Math.sin(a) * bits;
        g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
        const colour = css(mixRgb(mixRgb(deep, body, 0.35 + 0.65 * v), fresh, smooth(0.62, 1, v) * (0.45 + 0.4 * rng())), tone);
        needles(g, x, y, a, bits, 17 * s, 2.7 * s, 0.86, rng, colour, 1.9 * s);
        // side shoots, shorter towards the tip
        for (const q of [-1, 1]) {
          const l = (len * (1 - v) * 0.2 + 13 * s) * (0.55 + 0.7 * rng());
          needles(g, x, y, a + q * (0.72 + 0.2 * rng()), l, 14 * s, 2.9 * s, 0.8, rng, css(mixRgb(body, fresh, 0.15 + 0.5 * rng() * v + 0.12), tone * (0.82 + 0.2 * rng())), 1.8 * s);
        }
        x = nx; y = ny; a -= side * 0.055;                 // shoots sweep towards the tip
      }
    }
  }
  g.strokeStyle = css([70, 54, 38]);
  g.lineWidth = 7 * s;
  g.beginPath(); g.moveTo(0, mid); g.lineTo(w * 0.55, mid); g.stroke();
  g.lineWidth = 3.4 * s;
  g.beginPath(); g.moveTo(w * 0.5, mid); g.lineTo(w * 0.97, mid); g.stroke();
  needles(g, w * 0.3, mid, 0, w * 0.68, 15 * s, 3 * s, 0.7, rng, css(mixRgb(body, fresh, 0.4)), 1.9 * s);
}

/** A pine branchlet: many short shoots, each a small brush of needles, on twigs that fork up from the butt. */
function pineBrush(g: G, w: number, h: number, seed: number): void {
  const rng = mulberry32(seed), s = w / 512, ox = w / 2, oy = h * 0.985;
  const deep: RGB = [44, 62, 42], body: RGB = [77, 98, 60], fresh: RGB = [128, 141, 87];
  g.lineCap = 'round';
  const brush = (x: number, y: number, a: number, len: number, tone: number): void => {
    const n = Math.round(len / (1.5 * s)), c = Math.cos(a), q = Math.sin(a);
    for (let band = 0; band < 3; band++) {
      // older needles at the foot of the shoot, this year's at its tip
      g.beginPath();
      for (let i = Math.floor((n * band) / 3); i < (n * (band + 1)) / 3; i++) {
        const v = i / n, side = i & 1 ? 1 : -1, na = a + side * (0.22 + 0.62 * rng()) * (1.25 - 0.6 * v), l = (27 + 17 * rng()) * s * (1 - 0.25 * v);
        const px = x + c * len * v, py = y + q * len * v;
        g.moveTo(px, py);
        g.quadraticCurveTo(px + Math.cos(na) * l * 0.5, py + Math.sin(na) * l * 0.5, px + Math.cos(na) * l, py + Math.sin(na) * l + 3 * s * rng());
      }
      g.strokeStyle = css(mixRgb(mixRgb(deep, body, 0.3 + 0.7 * rng()), fresh, (band / 2) * (0.25 + 0.5 * rng())), tone);
      g.lineWidth = 1.75 * s;
      g.stroke();
    }
  };
  for (let layer = 0; layer < 2; layer++) {
    const tone0 = layer ? 0.8 : 0.52, limbs = 7;
    for (let k = 0; k < limbs; k++) {
      const t = (k + 0.5) / limbs - 0.5, a0 = -Math.PI / 2 + t * 2.1 + (rng() - 0.5) * 0.25, reach = h * (0.80 - 0.62 * t * t) * (0.80 + 0.2 * rng());
      let x = ox, y = oy, a = a0 * 0.6 - (Math.PI / 2) * 0.4;
      const n = 6;
      for (let i = 0; i < n; i++) {
        const nx = x + Math.cos(a) * (reach / n), ny = y + Math.sin(a) * (reach / n);
        g.strokeStyle = css([84, 64, 44], tone0); g.lineWidth = (4.6 - 0.55 * i) * s;
        g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
        x = nx; y = ny; a += (a0 - a) * 0.4 + (rng() - 0.5) * 0.16;
        if (x < 40 * s || x > w - 40 * s || y < 44 * s) break;
        if (i > 0) for (const side of [-1, 1]) if (rng() < 0.92) brush(x, y, a + side * (0.55 + 0.5 * rng()), (34 + 26 * rng()) * s, tone0 + 0.26 * rng());
      }
      brush(x, y, a, 46 * s, tone0 + 0.28 * rng());
    }
  }
}

interface Leafy { leaves: number; long: number; wide: number; deep: RGB; body: RGB; fresh: RGB; odd?: RGB; oddShare?: number; bark: RGB; spread: number; forks: number; /** half width as a share of the cell */ fill: number }

function leaf(g: G, x: number, y: number, a: number, l: number, w: number, colour: string, vein: string | null): void {
  const c = Math.cos(a), s = Math.sin(a), mx = x + c * l * 0.42, my = y + s * l * 0.42;
  g.fillStyle = colour;
  g.beginPath();
  g.moveTo(x, y);
  g.quadraticCurveTo(mx - s * w, my + c * w, x + c * l, y + s * l);
  g.quadraticCurveTo(mx + s * w, my - c * w, x, y);
  g.fill();
  if (vein) { g.strokeStyle = vein; g.lineWidth = Math.max(0.6, w * 0.12); g.beginPath(); g.moveTo(x, y); g.lineTo(x + c * l * 0.9, y + s * l * 0.9); g.stroke(); }
}

/** A forking twig with flat leaves, growing up from the butt inside an oval; twice over, the back layer in shade. */
function leafySpray(g: G, w: number, h: number, seed: number, o: Leafy): void {
  const rng = mulberry32(seed), s = w / 512, cx = w / 2, cy = h * 0.52;
  // 1 on the edge of the oval the spray fills
  const rim = (x: number, y: number): number => Math.hypot((x - cx) / (w * o.fill), (y - cy) / (h * 0.46));
  g.lineCap = 'round';
  for (let layer = 0; layer < 2; layer++) {
    const tone0 = layer ? 0.84 : 0.5, tips: [number, number, number, number][] = [];
    const grow = (x: number, y: number, a: number, len: number, wide: number, depth: number): void => {
      const n = depth === 0 ? 9 : 4;
      for (let k = 0; k < n; k++) {
        const nx = x + Math.cos(a) * (len / n), ny = y + Math.sin(a) * (len / n);
        if (rim(nx, ny) > 0.93) return;
        g.strokeStyle = css(o.bark, tone0); g.lineWidth = Math.max(0.9 * s, wide * (1 - (k / n) * 0.6));
        g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
        tips.push([nx, ny, a, len / n]);
        x = nx; y = ny; a += (rng() - 0.5) * 0.3;
        if (depth < o.forks && k > 0) for (const q of [-1, 1]) if (rng() < 0.9) {
          // side twigs are longest a third of the way up, so the whole spray is a leaf shape
          const taper = depth === 0 ? 0.62 * Math.sin(Math.PI * clamp01(0.16 + (k / n) * 0.8)) : 0.5;
          grow(x, y, a + q * o.spread * (0.75 + 0.5 * rng()), len * taper * (0.75 + 0.4 * rng()), wide * 0.55, depth + 1);
        }
      }
    };
    grow(w / 2, h * 0.985, -Math.PI / 2 + (rng() - 0.5) * 0.1, h * 0.9, 6 * s, 0);
    const each = o.leaves / 2 / tips.length;
    for (const [x, y, a, l] of tips) for (let i = rng() * each > each % 1 ? 1 : 0; i < each; i++) {
      const side = rng() < 0.5 ? -1 : 1, t = rng() * l, la = a + side * (0.45 + 0.8 * rng());
      const px = x - Math.cos(a) * t, py = y - Math.sin(a) * t, k = 0.7 + 0.5 * rng(), edge = rim(px, py);
      if (edge > 0.98) continue;
      let c = mixRgb(mixRgb(o.deep, o.body, 0.2 + 0.8 * rng()), o.fresh, smooth(0.35, 1, edge) * rng() * 0.85);
      if (o.odd && rng() < (o.oddShare ?? 0)) c = mixRgb(c, o.odd, 0.75);
      leaf(g, px, py, la, o.long * s * k, o.wide * s * k, css(c, tone0 + 0.26 * rng()), o.long > 18 ? css(c, tone0 * 0.8) : null);
    }
  }
}

/** Weeping strands of narrow leaves, hung from the top edge. */
function willowCurtain(g: G, w: number, h: number, seed: number): void {
  const rng = mulberry32(seed), s = w / 512;
  const deep: RGB = [66, 88, 42], body: RGB = [108, 130, 60], fresh: RGB = [164, 172, 92];
  g.lineCap = 'round';
  for (let layer = 0; layer < 2; layer++) for (let k = 0; k < 15; k++) {
    let x = w * (0.06 + 0.88 * ((k + rng() * 0.8) / 15)), y = 0, a = Math.PI / 2 + (rng() - 0.5) * 0.2;
    const len = h * (0.55 + 0.43 * rng()), tone = layer ? 0.8 + 0.25 * rng() : 0.55, n = 46;
    for (let i = 0; i < n; i++) {
      const nx = x + Math.cos(a) * (len / n), ny = y + Math.sin(a) * (len / n), v = i / n;
      g.strokeStyle = css([128, 112, 60], tone); g.lineWidth = 2.4 * s * (1 - 0.6 * v);
      g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
      for (const side of [-1, 1]) {
        if (rng() < 0.12) continue;
        const c = mixRgb(mixRgb(deep, body, 0.25 + 0.75 * rng()), fresh, smooth(0.3, 1, v) * rng() * 0.8);
        leaf(g, nx, ny, a + side * (0.28 + 0.5 * rng()), (40 + 22 * rng()) * s, 6.2 * s, css(c, tone * (0.86 + 0.2 * rng())), null);
      }
      x = nx; y = ny; a += (Math.PI / 2 - a) * 0.1 + (rng() - 0.5) * 0.14;
    }
  }
}

/** Bracken and tree-fern fronds: arching ribs with tapering pinnae. */
function fernFronds(g: G, w: number, h: number, seed: number): void {
  const rng = mulberry32(seed), s = w / 512;
  g.lineCap = 'round';
  for (let k = 0; k < 9; k++) {
    const t = (k + 0.5) / 9, tone = 0.6 + 0.42 * rng();
    let x = w / 2, y = h * 0.98, a = -Math.PI / 2 + (t - 0.5) * 2.5;
    const len = h * (0.62 + 0.2 * rng()), n = 34, bend = (t - 0.5) * 0.052 + (rng() - 0.5) * 0.012;
    for (let i = 0; i < n; i++) {
      const v = i / n, nx = x + Math.cos(a) * (len / n), ny = y + Math.sin(a) * (len / n);
      g.strokeStyle = css([96, 92, 48], tone); g.lineWidth = 3 * s * (1 - 0.7 * v);
      g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
      const l = 62 * s * Math.sin(Math.PI * clamp01(0.12 + v * 0.9)) * (0.85 + 0.3 * rng());
      if (i > 3) for (const side of [-1, 1]) leaf(g, nx, ny, a + side * 1.12, l, 7.5 * s, css(mixRgb([52, 78, 34], [122, 142, 62], 0.2 + 0.7 * v * rng() + 0.15), tone), null);
      x = nx; y = ny; a += bend * (1 + v * 2.2);
    }
  }
}

function bareTwigs(g: G, w: number, h: number, seed: number): void {
  const rng = mulberry32(seed), s = w / 512;
  g.lineCap = 'round';
  const grow = (x: number, y: number, a: number, len: number, wide: number, depth: number): void => {
    const nx = x + Math.cos(a) * len, ny = y + Math.sin(a) * len;
    g.strokeStyle = css([112, 100, 86], 0.62 + 0.4 * rng()); g.lineWidth = Math.max(1.2 * s, wide);
    g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
    if (depth > 6) return;
    for (const q of [-1, 1]) if (rng() < 0.92 - depth * 0.04) grow(nx, ny, a + q * (0.26 + 0.42 * rng()), len * (0.66 + 0.2 * rng()), wide * 0.66, depth + 1);
  };
  grow(w / 2, h, -Math.PI / 2, h * 0.21, 9 * s, 0);
}

function softClump(g: G, w: number, h: number, seed: number): void {
  const rng = mulberry32(seed), s = w / 512;
  for (let i = 0; i < 2600; i++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()), x = w / 2 + Math.cos(a) * r * w * 0.45, y = h * 0.56 + Math.sin(a) * r * h * 0.4;
    const up = clamp01((h * 0.96 - y) / (h * 0.9)), c = mixRgb([34, 48, 24], [92, 106, 50], up * (0.4 + 0.6 * rng()));
    leaf(g, x, y, rng() * Math.PI * 2, (13 + 12 * rng()) * s, 6 * s, css(c, 0.7 + 0.4 * rng()), null);
  }
}

const BEECH: Leafy = { leaves: 2600, long: 19, wide: 8.4, deep: [46, 63, 34], body: [80, 99, 52], fresh: [132, 143, 78], odd: [140, 86, 50], oddShare: 0.05, bark: [66, 55, 45], spread: 0.86, forks: 2, fill: 0.48 };
const POPLAR: Leafy = { leaves: 2100, long: 19, wide: 12.5, deep: [64, 84, 40], body: [106, 127, 58], fresh: [166, 170, 86], odd: [196, 164, 60], oddShare: 0.09, bark: [106, 98, 80], spread: 0.46, forks: 2, fill: 0.42 };
const SCRUB: Leafy = { leaves: 2400, long: 15, wide: 5.6, deep: [54, 70, 40], body: [94, 114, 62], fresh: [146, 156, 94], odd: [150, 124, 66], oddShare: 0.06, bark: [84, 70, 56], spread: 0.8, forks: 2, fill: 0.48 };

export interface Foliage { sheet: THREE.DataTexture; dispose(): void }

/** Draws the sheet. `size` 1024 or 2048. */
export function drawFoliage(size: 1024 | 2048, anisotropy: number): Foliage {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  const put = (c: Cell, draw: (g: G, w: number, h: number) => void): void => {
    const x = c[0] * size, y = c[1] * size, w = (c[2] - c[0]) * size, h = (c[3] - c[1]) * size;
    g.save();
    g.beginPath(); g.rect(x + 2, y + 2, w - 4, h - 4); g.clip();   // a clear gutter, so neighbours never leak in
    g.translate(x, y);
    draw(g, w, h);
    g.restore();
  };
  put(SPRAY.fir, (c, w, h) => firBough(c, w, h, 11));
  put(SPRAY.firB, (c, w, h) => firBough(c, w, h, 47));
  put(SPRAY.pine, (c, w, h) => pineBrush(c, w, h, 5));
  put(SPRAY.pineB, (c, w, h) => pineBrush(c, w, h, 23));
  put(SPRAY.beech, (c, w, h) => leafySpray(c, w, h, 31, BEECH));
  put(SPRAY.beechB, (c, w, h) => leafySpray(c, w, h, 77, BEECH));
  put(SPRAY.poplar, (c, w, h) => leafySpray(c, w, h, 13, POPLAR));
  put(SPRAY.poplarB, (c, w, h) => leafySpray(c, w, h, 59, POPLAR));
  put(SPRAY.willow, (c, w, h) => willowCurtain(c, w, h, 3));
  put(SPRAY.scrub, (c, w, h) => leafySpray(c, w, h, 19, SCRUB));
  put(SPRAY.fern, (c, w, h) => fernFronds(c, w, h, 29));
  put(SPRAY.twig, (c, w, h) => bareTwigs(c, w, h, 41));
  put(SPRAY.clump, (c, w, h) => softClump(c, w, h, 53));
  const sheet = coverageMips(cv, Object.values(SPRAY), 0.5, 'valley-foliage', anisotropy);
  return { sheet, dispose: () => sheet.dispose() };
}

/** Mip chain in which every cell keeps the share of its area that passes the alpha test. Clear texels take the cell's mean colour, so edges never go dark. */
export function coverageMips(cv: HTMLCanvasElement, cells: readonly Cell[], cut: number, name: string, anisotropy: number): THREE.DataTexture {
  const size = cv.width, levels: { data: Uint8Array<ArrayBuffer>; width: number; height: number }[] = [];
  const target: number[] = [], mean: RGB[] = [];
  let from: HTMLCanvasElement = cv;
  for (let n = size, lv = 0; n >= 1; n >>= 1, lv++) {
    let img: ImageData;
    if (lv === 0) img = cv.getContext('2d')!.getImageData(0, 0, n, n);
    else {
      const next = document.createElement('canvas');
      next.width = next.height = n;
      const c = next.getContext('2d', { willReadFrequently: true })!;
      c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'medium';
      c.drawImage(from, 0, 0, n, n);
      img = c.getImageData(0, 0, n, n);
      from = next;
    }
    const d = img.data;
    cells.forEach((k, ci) => {
      const x0 = Math.round(k[0] * n), x1 = Math.max(x0 + 1, Math.round(k[2] * n)), y0 = Math.round(k[1] * n), y1 = Math.max(y0 + 1, Math.round(k[3] * n));
      if (x1 > n || y1 > n) return;
      const count = (x1 - x0) * (y1 - y0), hist = new Uint32Array(256);
      let r = 0, gr = 0, b = 0, a = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const q = (y * n + x) * 4, w = d[q + 3];
        hist[w]++;
        if (lv === 0) { r += d[q] * w; gr += d[q + 1] * w; b += d[q + 2] * w; a += w; }
      }
      if (lv === 0) {
        let over = 0;
        for (let v = Math.ceil(cut * 255); v < 256; v++) over += hist[v];
        target[ci] = over / count;
        mean[ci] = a > 0 ? [r / a, gr / a, b / a] : [60, 80, 40];
      }
      // the alpha value that exactly the wanted share of texels exceed becomes the new cut
      let need = target[ci] * count, v = 255;
      for (; v > 1; v--) { need -= hist[v]; if (need <= 0) break; }
      const scale = lv === 0 ? 1 : clamp((cut * 255) / v, 0.4, 6), m = mean[ci];
      for (let y = y0; y < y1; y++) for (let x = x0, q = (y * n + x0) * 4; x < x1; x++, q += 4) {
        const w = d[q + 3];
        if (w === 0) { d[q] = m[0]; d[q + 1] = m[1]; d[q + 2] = m[2]; continue; }
        if (w < 40) {
          // colours of nearly clear texels are unreliable after the canvas has divided by alpha
          const trust = w / 40;
          d[q] = m[0] + (d[q] - m[0]) * trust; d[q + 1] = m[1] + (d[q + 1] - m[1]) * trust; d[q + 2] = m[2] + (d[q + 2] - m[2]) * trust;
        }
        if (scale !== 1) d[q + 3] = w * scale;           // clamped by the array itself
      }
    });
    levels.push({ data: new Uint8Array(d.buffer.slice(0) as ArrayBuffer), width: n, height: n });
  }
  const t = new THREE.DataTexture(levels[0].data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.name = name;
  t.mipmaps = levels as unknown as THREE.DataTexture['mipmaps'];
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = Math.min(4, anisotropy);
  t.needsUpdate = true;
  return t;
}
