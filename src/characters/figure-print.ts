// Everything printed or embroidered on a player's clothes: name and number, a side's crest, a maker's mark. Two inks per
// texel; the shader gives them the kit's colours, so a print is two bytes a pixel.
//
// One square metre-true sheet per figure (see PRINT in figure-material.ts for where each piece goes):
//   back 34 x 34 cm at the top left, chest line below it, crest, maker's mark and sleeve patch down the right side.
import * as THREE from 'three';
import type { FigureSpec } from './figure.ts';

const FONT = '"Arial Narrow", "Roboto Condensed", "Helvetica Neue", Arial, sans-serif', PRIMARY = '#ff0000', SECOND = '#00ff00';

export function makePrint(spec: FigureSpec, size: number): THREE.DataTexture {
  const canvas = new OffscreenCanvas(size, size), g = canvas.getContext('2d', { willReadFrequently: true })!, k = size / 512, whites = spec.kit.style === 'whites', umpire = spec.role === 'umpire';
  g.scale(k, k);
  g.fillStyle = '#000'; g.fillRect(0, 0, 512, 512);
  g.globalCompositeOperation = 'lighter';
  g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.lineJoin = 'round';
  // text squeezed to a width, outlined in the second ink
  const text = (s: string, x: number, y: number, h: number, w: number, outline: number, weight = 700, squeeze = 0.92): void => {
    g.save(); g.translate(x, y); g.font = `${weight} ${h}px ${FONT}`;
    const m = g.measureText(s).width; g.scale(Math.min(squeeze, w / Math.max(1, m)), 1);
    if (outline) { g.globalCompositeOperation = 'source-over'; g.strokeStyle = SECOND; g.lineWidth = outline * 2; g.strokeText(s, 0, 0); }
    g.fillStyle = PRIMARY; g.fillText(s, 0, 0); g.restore(); g.globalCompositeOperation = 'lighter';
  };
  if (!umpire) {
    if (spec.name) text(spec.name.toUpperCase(), 170, 64, 50, 316, 0, 700);
    if (spec.number !== undefined) text(String(spec.number), 170, 326, whites ? 268 : 312, 320, whites ? 0 : 7, 800, 0.86);
    if (!whites) { text('ALPINE', 130, 418, 62, 236, 0, 800, 1.05); if (spec.number !== undefined) text(String(spec.number), 440, 470, 74, 90, 0, 800); }
  } else text('UMPIRE', 170, 72, 40, 240, 0, 700, 1);
  // the crest: a shield with three peaks and the side's letter
  const crest = (x: number, y: number, s: number): void => {
    g.save(); g.translate(x, y); g.scale(s, s);
    g.beginPath(); g.moveTo(-0.42, -0.5); g.lineTo(0.42, -0.5); g.lineTo(0.42, 0.06); g.quadraticCurveTo(0.4, 0.36, 0, 0.54); g.quadraticCurveTo(-0.4, 0.36, -0.42, 0.06); g.closePath();
    g.fillStyle = PRIMARY; g.fill();
    g.globalCompositeOperation = 'source-over'; g.fillStyle = SECOND;
    g.beginPath(); g.moveTo(-0.34, 0.08); g.lineTo(-0.14, -0.2); g.lineTo(-0.04, -0.07); g.lineTo(0.1, -0.3); g.lineTo(0.34, 0.08); g.closePath(); g.fill();
    g.font = `800 0.34px ${FONT}`; g.fillText((spec.kit.badge ?? 'A').slice(0, 1), 0, 0.4);
    g.strokeStyle = SECOND; g.lineWidth = 0.045; g.beginPath(); g.moveTo(-0.36, -0.44); g.lineTo(0.36, -0.44); g.stroke();
    g.restore(); g.globalCompositeOperation = 'lighter';
  };
  crest(426, 74, 116);
  // maker's mark: three rising strokes
  g.fillStyle = PRIMARY;
  for (let i = 0; i < 3; i++) { const x = 392 + i * 24, h = 26 + i * 16; g.beginPath(); g.moveTo(x, 224); g.lineTo(x + 15, 224); g.lineTo(x + 15 + h * 0.3, 224 - h); g.lineTo(x + h * 0.3, 224 - h); g.closePath(); g.fill(); }
  // sleeve patch: a roundel
  g.lineWidth = 7; g.strokeStyle = PRIMARY; g.beginPath(); g.arc(426, 320, 48, 0, 7); g.stroke();
  g.beginPath(); g.moveTo(390, 336); g.lineTo(414, 300); g.lineTo(426, 316); g.lineTo(442, 290); g.lineTo(464, 336); g.closePath(); g.fill();
  const px = g.getImageData(0, 0, size, size).data, data = new Uint8Array(size * size * 2);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const a = (y * size + x) * 4, b = ((size - 1 - y) * size + x) * 2; data[b] = px[a]; data[b + 1] = px[a + 1]; }
  const t = new THREE.DataTexture(data, size, size, THREE.RGFormat, THREE.UnsignedByteType);
  t.name = 'player-print'; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}
