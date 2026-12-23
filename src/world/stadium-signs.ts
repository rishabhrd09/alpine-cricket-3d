// All lettering and painted pictures at the ground, on one canvas: sponsor cushions, name boards, the clock face, the
// honours boards, number plates and flags. Every name on it is invented.
import * as THREE from 'three';
import face600 from '@fontsource/barlow-condensed/files/barlow-condensed-latin-600-normal.woff2?url';
import { mulberry32 } from '../core/math.ts';

type Rect = readonly [x: number, y: number, w: number, h: number];
/** Places on the sheet, in units of a 2048 square. */
const SHEET = {
  dairy: [0, 0, 640, 128], kea: [640, 0, 640, 128], tarn: [1280, 0, 640, 128],
  oval: [0, 128, 640, 128], plain: [640, 128, 640, 128], pavilion: [1280, 128, 768, 128],
  clock: [0, 256, 512, 512], honours1: [512, 256, 384, 512], honours2: [896, 256, 384, 512], honours3: [1280, 256, 384, 512],
  flagCrest: [1664, 256, 384, 192], flagQuarters: [1664, 448, 384, 192], flagPeak: [1664, 640, 384, 192],
  header: [0, 832, 1024, 128], coffee: [1024, 832, 640, 128],
  total: [0, 960, 256, 64], wickets: [256, 960, 256, 64], overs: [512, 960, 256, 64], target: [768, 960, 256, 64], lastWkt: [1024, 960, 256, 64], batters: [1280, 960, 256, 64], bowler: [1536, 960, 256, 64], last: [1792, 960, 256, 64],
  d0: [0, 1024, 128, 192], d1: [128, 1024, 128, 192], d2: [256, 1024, 128, 192], d3: [384, 1024, 128, 192], d4: [512, 1024, 128, 192], d5: [640, 1024, 128, 192],
  d6: [768, 1024, 128, 192], d7: [896, 1024, 128, 192], d8: [1024, 1024, 128, 192], d9: [1152, 1024, 128, 192], blank: [1280, 1024, 128, 192],
  home: [1408, 1024, 320, 64], visitors: [1408, 1088, 320, 64], members: [1408, 1152, 320, 64], longroom: [1728, 1024, 320, 64], welcome: [1728, 1088, 320, 128],
  photo1: [0, 1216, 256, 192], photo2: [256, 1216, 256, 192], photo3: [512, 1216, 256, 192], menu: [768, 1216, 192, 288], notice: [960, 1216, 384, 256],
  flagChevron: [1344, 1216, 384, 192],
  white: [1984, 1984, 64, 64],
} as const satisfies Record<string, Rect>;
export type SignName = keyof typeof SHEET;

export interface SignAtlas {
  texture: THREE.CanvasTexture;
  /** Lower left and upper right corner in texture space. */
  uv(name: SignName): [number, number, number, number];
  white: readonly [number, number];
  dispose(): void;
}

const SANS = '"Alpine Signs", "Barlow Condensed", "Arial Narrow", sans-serif', SERIF = 'Georgia, "Times New Roman", "Liberation Serif", serif';
let face: Promise<FontFace> | null = null;
/** Loads the lettering face from the bundle. Canvases are drawn at once with what there is and again when it arrives. */
export function signFace(then: () => void): void {
  if (typeof FontFace === 'undefined') return;
  face ??= new FontFace('Alpine Signs', `url(${face600})`, { weight: '600' }).load().then((f) => { document.fonts.add(f); return f; });
  face.then(then, () => undefined);
}
export const signFont = (px: number, serif = false): string => `600 ${px}px ${serif ? SERIF : SANS}`;

/** Text fitted into a width, centred on (x, y) or starting at x. */
export function fitText(g: CanvasRenderingContext2D, s: string, x: number, y: number, px: number, maxW: number, align: CanvasTextAlign = 'center', serif = false, spacing = 0): void {
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.letterSpacing = `${spacing}px`;
  g.font = signFont(px, serif);
  const w = g.measureText(s).width;
  if (w > maxW) { g.font = signFont((px * maxW) / w, serif); g.letterSpacing = `${(spacing * maxW) / w}px`; }
  g.fillText(s, x, y);
  g.letterSpacing = '0px';
}

/** Three peaks over water: the club's invented badge. */
function badge(g: CanvasRenderingContext2D, x: number, y: number, r: number, field: string, ink: string, water: string): void {
  g.save();
  g.translate(x, y);
  g.beginPath();
  g.moveTo(-r * 0.8, -r); g.lineTo(r * 0.8, -r); g.lineTo(r * 0.8, r * 0.15);
  g.quadraticCurveTo(r * 0.75, r * 0.8, 0, r * 1.15);
  g.quadraticCurveTo(-r * 0.75, r * 0.8, -r * 0.8, r * 0.15);
  g.closePath();
  g.fillStyle = field; g.fill();
  g.lineWidth = r * 0.09; g.strokeStyle = ink; g.stroke();
  g.clip();
  g.fillStyle = ink;
  g.beginPath();
  g.moveTo(-r, r * 0.32); g.lineTo(-r * 0.42, -r * 0.34); g.lineTo(-r * 0.2, -r * 0.08); g.lineTo(r * 0.12, -r * 0.66); g.lineTo(r * 0.45, -r * 0.1); g.lineTo(r * 0.6, -r * 0.3); g.lineTo(r, r * 0.32);
  g.fill();
  g.fillStyle = water;
  g.fillRect(-r, r * 0.32, r * 2, r);
  g.strokeStyle = ink; g.lineWidth = r * 0.06;
  for (const k of [0.48, 0.64, 0.8]) { g.beginPath(); g.moveTo(-r, r * k); g.bezierCurveTo(-r * 0.4, r * (k - 0.12), r * 0.3, r * (k + 0.12), r, r * k); g.stroke(); }
  g.restore();
}

const SURNAMES = ['T. ASHWORTH', 'R. KERERU', 'J. MACALLAN', 'H. TE RANGI', 'P. LINDQVIST', 'S. OAKDEN', 'W. PARATA', 'E. HOLLOWAY', 'N. SETHI', 'C. DUNMORE', 'A. FAIRLIE', 'M. TUHIWAI', 'L. BRANNIGAN', 'K. WESTENRA', 'D. ORMOND', 'G. PATEL', 'F. INGLIS', 'B. RUTHVEN'];

function draw(g: CanvasRenderingContext2D): void {
  const rnd = mulberry32(0x51f7);
  const at = (n: SignName, f: (w: number, h: number) => void): void => {
    const [x, y, w, h] = SHEET[n];
    g.save();
    g.beginPath(); g.rect(x, y, w, h); g.clip();
    g.translate(x, y);
    f(w, h);
    g.restore();
  };
  const fill = (c: string, w: number, h: number): void => { g.fillStyle = c; g.fillRect(-1, -1, w + 2, h + 2); };
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 2048, 2048);

  // --- boundary cushions: one colour, one mark, room to breathe
  at('dairy', (w, h) => {
    fill('#1f4e8c', w, h);
    g.fillStyle = '#f4f1e6'; g.beginPath(); g.moveTo(26, h); g.lineTo(78, 34); g.lineTo(100, 62); g.lineTo(118, 44); g.lineTo(158, h); g.fill();
    g.fillStyle = '#1f4e8c'; g.beginPath(); g.moveTo(60, 60); g.lineTo(78, 34); g.lineTo(98, 60); g.lineTo(84, 54); g.lineTo(74, 66); g.fill();
    g.fillStyle = '#f4f1e6'; fitText(g, 'SOUTHERN ALPS DAIRY', 392, h / 2 + 5, 74, 440);
  });
  at('kea', (w, h) => {
    fill('#e7e3d3', w, h);
    g.fillStyle = '#2e5a3c'; g.beginPath(); g.moveTo(40, 96); g.quadraticCurveTo(66, 24, 128, 30); g.quadraticCurveTo(152, 34, 146, 56); g.quadraticCurveTo(136, 46, 124, 50); g.quadraticCurveTo(104, 90, 40, 96); g.fill();
    g.fillStyle = '#d2622a'; g.beginPath(); g.moveTo(64, 84); g.quadraticCurveTo(84, 60, 116, 54); g.quadraticCurveTo(98, 84, 64, 84); g.fill();
    g.fillStyle = '#2e5a3c'; fitText(g, 'KEA OUTDOOR', 394, h / 2 + 5, 86, 430, 'center', false, 4);
  });
  at('tarn', (w, h) => {
    fill('#27424b', w, h);
    g.fillStyle = '#e9e2cf'; fitText(g, 'TARN & CO', w / 2, h / 2 + 2, 82, 480, 'center', true, 6);
    g.fillStyle = '#c79a3c'; g.fillRect(96, h - 24, w - 192, 4); g.fillRect(96, 20, w - 192, 4);
  });
  at('oval', (w, h) => {
    fill('#23402f', w, h);
    badge(g, 74, 60, 38, '#e9e1cb', '#23402f', '#6fa0b4');
    g.fillStyle = '#e9e1cb'; fitText(g, 'ALPINE OVAL', 384, h / 2 + 5, 86, 460, 'center', false, 6);
  });
  at('plain', (w, h) => { fill('#efece2', w, h); g.fillStyle = '#23402f'; g.fillRect(0, h - 26, w, 9); });

  // --- name boards
  const board = (n: SignName, text: string, bg: string, ink: string, px: number, serif: boolean, gap: number): void => at(n, (w, h) => {
    fill(bg, w, h);
    g.strokeStyle = ink; g.lineWidth = 4; g.strokeRect(9, 9, w - 18, h - 18);
    g.fillStyle = ink; fitText(g, text, w / 2 + gap / 2, h / 2 + 4, px, w - 60, 'center', serif, gap);
  });
  board('pavilion', 'ALPINE OVAL', '#23402f', '#d9b35c', 84, true, 14);
  board('header', 'ALPINE OVAL CRICKET GROUND', '#1d3527', '#ece4cc', 80, true, 8);
  board('coffee', 'COFFEE & ICES', '#7d2b24', '#f3ead3', 84, true, 4);
  board('home', 'HOME', '#e9e1cb', '#23402f', 44, true, 6);
  board('visitors', 'VISITORS', '#e9e1cb', '#23402f', 44, true, 4);
  board('members', 'MEMBERS', '#e9e1cb', '#23402f', 44, true, 4);
  board('longroom', 'LONG ROOM', '#e9e1cb', '#23402f', 44, true, 3);
  at('welcome', (w, h) => { fill('#23402f', w, h); badge(g, w / 2, 42, 28, '#e9e1cb', '#23402f', '#6fa0b4'); g.fillStyle = '#e9e1cb'; fitText(g, 'WELCOME', w / 2, 100, 40, w - 40, 'center', true, 5); });
  for (const [n, t] of [['total', 'TOTAL'], ['wickets', 'WICKETS'], ['overs', 'OVERS'], ['target', 'TARGET'], ['lastWkt', 'LAST WKT'], ['batters', 'BATTERS'], ['bowler', 'BOWLER'], ['last', 'LAST MAN']] as const) {
    at(n, (w, h) => { fill('#1d3527', w, h); g.fillStyle = '#ece4cc'; fitText(g, t, w / 2, h / 2 + 3, 50, w - 16, 'center', false, 5); });
  }
  // --- number plates: hand painted, so the strokes are never quite even
  for (let i = 0; i <= 10; i++) at((i < 10 ? `d${i}` : 'blank') as SignName, (w, h) => {
    fill('#14181a', w, h);
    g.strokeStyle = '#2a3033'; g.lineWidth = 5; g.strokeRect(4, 4, w - 8, h - 8);
    for (const y of [16, h - 16]) { g.fillStyle = '#3a4043'; g.beginPath(); g.arc(w / 2, y, 4, 0, 7); g.fill(); }
    if (i < 10) { g.fillStyle = '#f2ecda'; g.save(); g.translate(w / 2, h / 2 + 8); g.rotate((rnd() - 0.5) * 0.02); fitText(g, String(i), 0, 0, 186, w - 20); g.restore(); }
  });

  // --- clock face
  at('clock', (w) => {
    const c = w / 2;
    fill('#23402f', w, w);
    g.fillStyle = '#f4efdf'; g.beginPath(); g.arc(c, c, c - 14, 0, 7); g.fill();
    g.lineWidth = 12; g.strokeStyle = '#1a1c1d'; g.stroke();
    g.lineWidth = 3; g.beginPath(); g.arc(c, c, c - 62, 0, 7); g.stroke(); g.beginPath(); g.arc(c, c, c - 34, 0, 7); g.stroke();
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2, five = i % 5 === 0;
      g.save(); g.translate(c, c); g.rotate(a); g.fillStyle = '#1a1c1d'; g.fillRect(five ? -5 : -1.6, -(c - 34), five ? 10 : 3.2, 28); g.restore();
    }
    g.fillStyle = '#1a1c1d';
    ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].forEach((s, i) => {
      g.save(); g.translate(c, c); g.rotate((i / 12) * Math.PI * 2); fitText(g, s, 0, -(c - 102), 64, 90, 'center', true); g.restore();
    });
    g.fillStyle = '#6b6350'; fitText(g, 'ALPINE OVAL', c, c + 62, 22, 160, 'center', true, 3);
  });

  // --- honours boards: gold leaf on varnished timber
  (['honours1', 'honours2', 'honours3'] as const).forEach((n, b) => at(n, (w, h) => {
    const k = g.createLinearGradient(0, 0, w, 0);
    k.addColorStop(0, '#40230f'); k.addColorStop(0.5, '#573417'); k.addColorStop(1, '#3b200d');
    g.fillStyle = k; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(20,8,2,${0.05 + rnd() * 0.08})`; g.fillRect(rnd() * w, 0, 1 + rnd() * 3, h); }
    g.strokeStyle = '#c79a3c'; g.lineWidth = 3; g.strokeRect(12, 12, w - 24, h - 24);
    g.fillStyle = '#d9ae52';
    fitText(g, ['CAPTAINS', 'CENTURIES', 'FIVE WICKETS'][b], w / 2, 44, 38, w - 60, 'center', true, 5);
    g.fillRect(70, 68, w - 140, 2);
    for (let i = 0; i < 17; i++) {
      const y = 92 + i * 23.6, year = 1908 + b * 3 + i * (b === 0 ? 6 : 5) + Math.floor(rnd() * 3);
      fitText(g, String(year), 34, y, 20, 60, 'left', true);
      fitText(g, SURNAMES[(i * 5 + b * 7) % SURNAMES.length], 100, y, 20, 180, 'left', true, 1);
      if (b) fitText(g, b === 1 ? String(100 + Math.floor(rnd() * rnd() * 110)) : `${5 + Math.floor(rnd() * 3)} - ${18 + Math.floor(rnd() * 50)}`, w - 34, y, 20, 80, 'right', true);
    }
  }));

  // --- flags
  at('flagCrest', (w, h) => { fill('#f1ead8', w, h); g.fillStyle = '#2f5d50'; g.fillRect(0, 0, w * 0.17, h); g.fillRect(w * 0.94, 0, w * 0.06, h); badge(g, w * 0.55, h / 2 - 6, 66, '#2f5d50', '#f1ead8', '#7fb0c4'); });
  at('flagQuarters', (w, h) => {
    // quartered, with a gilt lozenge
    fill('#e9e1cb', w, h);
    g.fillStyle = '#2f5d50'; g.fillRect(0, 0, w / 2, h / 2); g.fillRect(w / 2, h / 2, w / 2, h / 2);
    g.fillStyle = '#c79a3c'; g.beginPath(); g.moveTo(w / 2, h * 0.2); g.lineTo(w * 0.66, h / 2); g.lineTo(w / 2, h * 0.8); g.lineTo(w * 0.34, h / 2); g.fill();
  });
  at('flagPeak', (w, h) => {
    fill('#6fa0b4', w, h);
    g.fillStyle = '#f1efe8'; g.beginPath(); g.moveTo(0, h); g.lineTo(w * 0.27, h * 0.38); g.lineTo(w * 0.4, h * 0.6); g.lineTo(w * 0.6, h * 0.18); g.lineTo(w, h); g.fill();
    g.fillStyle = '#23402f'; g.fillRect(0, h * 0.86, w, h * 0.2);
  });
  at('flagChevron', (w, h) => { fill('#8c2f26', w, h); g.fillStyle = '#e9e1cb'; g.beginPath(); g.moveTo(0, 0); g.lineTo(w * 0.42, h / 2); g.lineTo(0, h); g.fill(); g.fillStyle = '#c79a3c'; g.beginPath(); g.arc(w * 0.14, h / 2, 26, 0, 7); g.fill(); });

  // --- long room pictures, notice board, chalked menu
  (['photo1', 'photo2', 'photo3'] as const).forEach((n, i) => at(n, (w, h) => {
    fill('#2a1a0e', w, h);
    g.fillStyle = '#d8ccb2'; g.fillRect(14, 14, w - 28, h - 28);
    g.fillStyle = '#8f7d5e'; g.fillRect(34, 32, w - 68, h - 76);
    g.fillStyle = '#6d5d43'; g.fillRect(34, 32, w - 68, 34 + i * 6);
    for (let row = 0; row < 2; row++) for (let k = 0; k < 6; k++) {
      const x = 58 + k * 28 + row * 6, y = 92 + row * 24;
      g.fillStyle = '#e8dcc0'; g.fillRect(x - 8, y, 16, 30);
      g.fillStyle = '#c9ab82'; g.beginPath(); g.arc(x, y - 6, 6, 0, 7); g.fill();
    }
  }));
  at('menu', (w, h) => {
    fill('#1b1f1e', w, h); g.fillStyle = '#efe9d8';
    fitText(g, 'TODAY', w / 2, 34, 36, w - 30, 'center', true, 3);
    ['Flat white', 'Long black', 'Hot chocolate', 'Cheese scone', 'Pie of the day', 'Hokey pokey', 'Ginger beer'].forEach((s, i) => fitText(g, s, 20, 76 + i * 29, 24, w - 40, 'left', true));
  });
  at('notice', (w, h) => {
    fill('#8b6a43', w, h);
    const sheets: [number, number, number, number, string][] = [[24, 24, 130, 180, '#f3efe2'], [176, 30, 90, 120, '#dfe7ea'], [288, 24, 76, 100, '#f0dca0'], [180, 164, 170, 70, '#f3efe2']];
    for (const [x, y, a, b, c] of sheets) {
      g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x + 4, y + 5, a, b); g.fillStyle = c; g.fillRect(x, y, a, b);
      g.fillStyle = '#4b4f50'; for (let k = 16; k < b - 8; k += 10) g.fillRect(x + 10, y + k, (a - 20) * (0.5 + rnd() * 0.5), 3);
    }
  });
}

export function signAtlas(size: 1024 | 2048, anisotropy: number): SignAtlas {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const paint = (): void => { g.setTransform(size / 2048, 0, 0, size / 2048, 0, 0); draw(g); };
  paint();
  const texture = new THREE.CanvasTexture(canvas);
  texture.name = 'stadium-signs';
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  let live = true;
  signFace(() => { if (live) { paint(); texture.needsUpdate = true; } });
  return {
    texture, white: [(1984 + 32) / 2048, 1 - (1984 + 32) / 2048],
    uv(n) { const [x, y, w, h] = SHEET[n], e = 1.5; return [(x + e) / 2048, 1 - (y + h - e) / 2048, (x + w - e) / 2048, 1 - (y + e) / 2048]; },
    dispose() { live = false; texture.dispose(); },
  };
}
