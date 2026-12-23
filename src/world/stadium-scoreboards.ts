// The two scoreboards. On the south-east bank a timber one worked by hand: number plates hung in their slots and names
// painted on strips. On the south-west bank an LED screen on a steel frame. Both are repainted only when the score
// changes; nothing here runs per frame.
import * as THREE from 'three';
import { ATMO_GLSL, inject, patchMaterial } from '../core/shading.ts';
import { mulberry32 } from '../core/math.ts';
import { GeoBuilder, shade, type P3, type RGB } from './geo.ts';
import { roofPlane, wall, barge, finial, gable, gutter } from './stadium-joinery.ts';
import { PAINT, type Kit, type StadiumMaterials } from './stadium-kit.ts';
import { fitText, signFace, type SignName } from './stadium-signs.ts';
import { SITE } from './site-plan.ts';
import { landHeight } from './terrain-height.ts';
import type { Blocker, PointOfInterest } from './types.ts';

export interface BatterLine { name: string; runs: number; balls?: number; onStrike?: boolean }
/** Everything the boards can show. Leave out what does not apply yet. */
export interface ScoreboardState {
  home: string;
  away: string;
  /** whose innings it is */
  batting: 'home' | 'away';
  runs: number;
  wickets: number;
  /** "17.4" */
  overs: string;
  /** runs to win, for the side batting second */
  target?: number | null;
  /** "R. KERERU 34" */
  lastWicket?: string;
  /** score at which the last wicket fell */
  lastWicketRuns?: number | null;
  batters: readonly BatterLine[];
  bowler?: string;
  /** "2 for 31" */
  figures?: string;
  /** one line across the foot of the screen */
  headline?: string;
}
export const WELCOME: ScoreboardState = { home: 'Alpine XI', away: 'Lakeside XI', batting: 'home', runs: 0, wickets: 0, overs: '0', batters: [], headline: 'Welcome to Alpine Oval' };

export interface Scoreboards { group: THREE.Group; set(s: ScoreboardState): void; blockers: Blocker[]; places: PointOfInterest[]; dispose(): void }

const G = PAINT.green, CREAM = PAINT.cream, BOARD: RGB = shade(PAINT.green, 0.72);

// ---------------------------------------------------------------------------------------------------- worked by hand

interface Slot { z: number; y: number; w: number; h: number }
const plates = (z: number, y: number, n: number, w: number, h: number): Slot[] => Array.from({ length: n }, (_, i) => ({ z: z - i * (w + 0.06), y, w, h }));
/** Viewer's left is +z. Names hang on the left, figures on the right. */
const M = {
  total: plates(-1.35, 6.02, 3, 0.68, 1.02), wickets: plates(-4.35, 6.02, 1, 0.68, 1.02),
  overs: plates(-1.45, 4.72, 2, 0.5, 0.75), target: plates(-3.35, 4.72, 3, 0.5, 0.75), last: plates(-1.45, 3.66, 3, 0.42, 0.62),
  bat1: plates(0.92, 5.12, 3, 0.42, 0.62), bat2: plates(0.92, 4.36, 3, 0.42, 0.62),
} as const satisfies Record<string, readonly Slot[]>;
const STRIPS = { team: [2.72, 6.12, 4.3, 0.72], bat1: [3.12, 5.12, 3.5, 0.62], bat2: [3.12, 4.36, 3.5, 0.62], bowler: [2.72, 3.6, 4.3, 0.6] } as const;

function manualBoard(kit: Kit, mats: StadiumMaterials, blockers: Blocker[]): { group: THREE.Mesh[]; set(s: ScoreboardState): void; dispose(): void } {
  const p = SITE.scoreboard, y0 = landHeight(p.x, p.z), rnd = mulberry32(0x5c0), W = 5.3, D = 1.7, top = 6.95, deck = 2.95;
  kit.push(p.x, y0, p.z, p.yaw);
  const t = kit.of('trim'), wood = kit.of('timber'), style = { stuff: 'board' as const, col: shade(G, 1.25), frame: CREAM, sash: G };
  // store below, scorers' box above
  kit.of('schist').box(-D / 2, 0.1, 0, D + 0.3, 0.9, W * 2 + 0.3, { color: PAINT.schist, skip: ['ny'] });
  wall(kit, -W, W, 0.5, deck, [{ z: 3.4, y: 1.05, w: 1.0, h: 1.2, kind: 'sash' }, { z: -3.4, y: 1.05, w: 1.0, h: 1.2, kind: 'sash' }, { z: 0, y: 0.5, w: 1.9, h: 2.1, kind: 'door', col: shade(G, 0.9) }], style);
  t.box(0.02, deck, 0, 0.14, 0.18, W * 2 + 0.2, { color: CREAM, bevel: 0.012 });
  // face of the board, behind the plates
  t.quad([-0.12, deck, W], [-0.12, deck, -W], [-0.12, top, -W], [-0.12, top, W], BOARD, [1, 0, 0]);
  for (const s of [-1, 1]) {
    t.box(-0.02, (deck + top) / 2, s * (W - 0.08), 0.24, top - deck, 0.2, { color: CREAM, bevel: 0.014 });
    kit.push(-D / 2, 0, s * W, s > 0 ? -Math.PI / 2 : Math.PI / 2);
    wall(kit, -D / 2, D / 2, 0.5, top, [], style);
    kit.pop();
    for (const x of [0, -D]) t.box(x, (0.5 + top) / 2, s * (W + 0.01), 0.13, top - 0.5, 0.05, { color: CREAM });
  }
  kit.push(-D, 0, 0, Math.PI);
  wall(kit, -W, W, 0.5, top, [{ z: -2.6, y: 4.2, w: 1.0, h: 1.2, kind: 'sash' }, { z: 2.6, y: 4.2, w: 1.0, h: 1.2, kind: 'sash' }, { z: 0, y: 3.1, w: 0.95, h: 2.0, kind: 'door' }], style);
  // open stair and landing up to the box
  wood.box(0.6, 3.05, 0, 1.2, 0.07, 1.7, { color: PAINT.deck });
  for (let i = 0; i < 14; i++) wood.box(0.6, 0.1 + (i + 0.5) * 0.212, -0.85 - (13.5 - i) * 0.24, 1.0, 0.045, 0.27, { color: PAINT.deck });
  for (const x of [0.1, 1.12]) t.bar([x, 0.0, -4.25], [x, 3.02, -0.85], 0.05, 0.26, shade(CREAM, 0.95));
  for (const x of [1.14]) { t.bar([x, 1.0, -4.25], [x, 4.0, -0.85], 0.05, 0.06, G); t.box(x, 4.0, 0, 0.06, 0.06, 1.7, { color: G }); for (const z of [-0.8, 0, 0.8]) t.box(x, 3.5, z, 0.06, 1.0, 0.06, { color: CREAM }); }
  for (const z of [-0.8, 0.8]) t.box(1.12, 1.5, z, 0.12, 3.0, 0.12, { color: CREAM });
  kit.pop();
  // the scorers' catwalk under the figures
  wood.box(0.42, deck + 0.05, 0, 0.8, 0.06, W * 2, { color: PAINT.deck });
  for (let i = 0; i <= 8; i++) { const z = -W + 0.1 + (i * (W * 2 - 0.2)) / 8; t.bar([0.02, deck - 0.7, z], [0.76, deck, z], 0.06, 0.08, CREAM); }
  // roof with a small gable over the name
  const ry = top + 0.14, pitch = 0.62, ox = 0.75, mid = -D / 2, h = (D / 2 + ox) * pitch;
  roofPlane(kit, [ox, ry, W + 0.55], [ox, ry, -W - 0.55], [mid, ry + h, -W - 0.55], [mid, ry + h, W + 0.55], PAINT.iron);
  roofPlane(kit, [-D - ox, ry, -W - 0.55], [-D - ox, ry, W + 0.55], [mid, ry + h, W + 0.55], [mid, ry + h, -W - 0.55], PAINT.iron);
  kit.of('metal').beam([mid, ry + h + 0.02, W + 0.55], [mid, ry + h + 0.02, -W - 0.55], 0.07, 7, PAINT.iron);
  gutter(kit, [ox + 0.05, ry - 0.06, W + 0.5], [ox + 0.05, ry - 0.06, -W - 0.5], G);
  for (const s of [-1, 1]) {
    for (const x of [ox, -D - ox]) barge(kit, [mid, ry + h, s * (W + 0.55)], [x, ry, s * (W + 0.55)], [0, 0, s], CREAM, 0.24);
    finial(kit, mid, ry + h - 0.08, s * (W + 0.58), 0.7, CREAM);
    kit.push(mid, 0, s * W, s > 0 ? -Math.PI / 2 : Math.PI / 2);
    gable(kit, -D / 2, D / 2, top, top + (D / 2) * pitch + 0.1, 'board', shade(G, 1.25));
    kit.pop();
  }
  t.box(ox + 0.02, ry + 0.5, 0, 0.08, 1.04, 7.0, { color: CREAM, bevel: 0.016 });
  kit.sign('header', ox + 0.07, ry + 0.5, 0, 6.8, 0.86);
  // painted captions
  const label = (n: SignName, z: number, y: number, w = 1.15): void => { kit.sign(n, -0.105, y, z, w, w / 4); };
  label('total', -2.06, 6.72, 1.0); label('wickets', -4.35, 6.72, 1.0); label('overs', -1.75, 5.26, 0.8); label('target', -3.92, 5.26, 0.8); label('last', -3.4, 3.66, 1.15);
  // hooks and recesses for the plates
  const slots = Object.values(M).flat(), dark: RGB = [0.012, 0.014, 0.014];
  for (const s of slots) {
    t.box(-0.09, s.y, s.z, 0.06, s.h + 0.05, s.w + 0.05, { color: dark });
    for (const e of [-1, 1]) kit.of('metal').box(-0.035, s.y + s.h / 2 + 0.012, s.z + e * s.w * 0.32, 0.05, 0.016, 0.02, { color: PAINT.galv });
  }
  kit.pop();

  // plates: each hangs a little crooked
  const g = new GeoBuilder(), first: number[] = [], blank = mats.atlas.uv('blank'), white = mats.atlas.white;
  g.push(p.x, y0, p.z, p.yaw);
  for (const s of slots) {
    g.push(-0.032 + rnd() * 0.012, s.y - 0.006 * rnd(), s.z, 0, 1, (rnd() - 0.5) * 0.03, 0.02 + rnd() * 0.02);
    g.box(0, 0, 0, 0.018, s.h, s.w, { color: [0.03, 0.033, 0.035], skip: ['px'] });
    first.push(g.uv.length / 2);
    g.quad([0.009, -s.h / 2, s.w / 2], [0.009, -s.h / 2, -s.w / 2], [0.009, s.h / 2, -s.w / 2], [0.009, s.h / 2, s.w / 2], [1, 1, 1], [1, 0, 0]);
    g.pop();
  }
  g.pop();
  for (let i = 0, k = 0; i < g.uv.length / 2; i++) {
    if (k < first.length && i >= first[k] + 6) k++;
    if (k >= first.length || i < first[k]) { g.uv[i * 2] = white[0]; g.uv[i * 2 + 1] = white[1]; }
  }
  const plateMesh = g.mesh(mats.get('print'), 'score-plates'), uv = plateMesh.geometry.attributes.uv as THREE.BufferAttribute;
  uv.setUsage(THREE.DynamicDrawUsage);
  const showPlate = (slot: number, d: string): void => {
    const [u0, v0, u1, v1] = /\d/.test(d) ? mats.atlas.uv(`d${d}` as SignName) : blank, i = first[slot];
    [[u0, v0], [u1, v0], [u1, v1], [u0, v0], [u1, v1], [u0, v1]].forEach(([a, b], k) => uv.setXY(i + k, a, b));
  };
  let at = 0;
  const range = Object.fromEntries(Object.entries(M).map(([k, v]) => { const r = [at, v.length] as const; at += v.length; return [k, r]; })) as Record<keyof typeof M, readonly [number, number]>;
  const number = (name: keyof typeof M, v: number | null | undefined): void => {
    const [from, n] = range[name], s = v === null || v === undefined || Number.isNaN(v) ? '' : String(Math.max(0, Math.round(v))).slice(-n);
    for (let i = 0; i < n; i++) showPlate(from + i, s.padStart(n, ' ')[i]);
  };

  // name strips on one canvas
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 512;
  const c = canvas.getContext('2d')!, tex = new THREE.CanvasTexture(canvas), rows = Object.entries(STRIPS) as [keyof typeof STRIPS, readonly [number, number, number, number]][];
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.name = 'score-names';
  const n = new GeoBuilder();
  n.push(p.x, y0, p.z, p.yaw);
  rows.forEach(([, [z, y, w, h]], i) => {
    const v1 = 1 - i / 4, v0 = v1 - 1 / 4, e = 0.004;
    n.quad([-0.06, y - h / 2, z + w / 2], [-0.06, y - h / 2, z - w / 2], [-0.045, y + h / 2, z - w / 2], [-0.045, y + h / 2, z + w / 2], [1, 1, 1], [1, 0, 0], [e, v0 + e, 1 - e, v0 + e, 1 - e, v1 - e, e, v1 - e]);
  });
  n.pop();
  const nameMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 });
  nameMat.name = 'score-names';
  const nameMesh = n.mesh(nameMat, 'score-names', 'receive');
  let last: ScoreboardState = WELCOME;
  const paint = (s: ScoreboardState): void => {
    const lines: Record<keyof typeof STRIPS, string> = {
      team: s[s.batting].toUpperCase(), bat1: s.batters[0]?.name.toUpperCase() ?? '', bat2: s.batters[1]?.name.toUpperCase() ?? '', bowler: s.bowler ? `BOWLER  ${s.bowler.toUpperCase()}` : '',
    };
    rows.forEach(([k], i) => {
      c.fillStyle = k === 'team' ? '#efe8d3' : '#14181a';
      c.fillRect(0, i * 128, 1024, 128);
      c.strokeStyle = k === 'team' ? '#23402f' : '#2c3335'; c.lineWidth = 6; c.strokeRect(5, i * 128 + 5, 1014, 118);
      c.fillStyle = k === 'team' ? '#1b3325' : '#f2ecda';
      fitText(c, lines[k], 40, i * 128 + 68, 98, 944, 'left', false, 5);
    });
    tex.needsUpdate = true;
  };
  signFace(() => paint(last));
  blockers.push({ x: p.x - Math.cos(p.yaw) * (D / 2 + 0.3), z: p.z + Math.sin(p.yaw) * (D / 2 + 0.3), hx: D / 2 + 1, hz: W + 0.1, yaw: p.yaw, y0: -1, y1: 9 });
  return {
    group: [plateMesh, nameMesh],
    set(s) {
      last = s;
      number('total', s.runs); number('wickets', s.wickets); number('overs', parseInt(s.overs, 10)); number('target', s.target ?? null); number('last', s.lastWicketRuns ?? null);
      number('bat1', s.batters[0]?.runs); number('bat2', s.batters[1]?.runs);
      uv.needsUpdate = true;
      paint(s);
    },
    dispose() { plateMesh.geometry.dispose(); nameMesh.geometry.dispose(); nameMat.dispose(); tex.dispose(); },
  };
}

// ------------------------------------------------------------------------------------------------------------- LED screen

const LED = { w: 9.6, h: 5.4, y: 3.35, px: 1280, py: 720 } as const;
function paintLed(c: CanvasRenderingContext2D, s: ScoreboardState): void {
  const { px: W, py: H } = LED, bat = s[s.batting], bowl = s[s.batting === 'home' ? 'away' : 'home'], ink = '#f4f6f3', soft = '#8fb0a4', gold = '#ffc861';
  const bg = c.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#06231c'); bg.addColorStop(1, '#031310');
  c.fillStyle = bg; c.fillRect(0, 0, W, H);
  // a ridge line behind the figures
  c.fillStyle = '#0b3329'; c.beginPath(); c.moveTo(0, 470);
  for (const [x, y] of [[120, 380], [220, 430], [360, 300], [470, 390], [590, 330], [760, 450], [900, 350], [1040, 420], [1160, 340], [1280, 430]]) c.lineTo(x, y);
  c.lineTo(W, H); c.lineTo(0, H); c.fill();
  c.fillStyle = '#0f4a3a'; c.fillRect(0, 0, W, 112);
  c.fillStyle = gold; c.fillRect(0, 112, W, 6);
  c.fillStyle = ink; fitText(c, bat.toUpperCase(), 44, 60, 84, 760, 'left', false, 3);
  c.fillStyle = soft; fitText(c, `v ${bowl.toUpperCase()}`, W - 44, 60, 50, 400, 'right', false, 2);
  c.fillStyle = ink; fitText(c, `${s.runs}`, 470, 250, 250, 420, 'right', false, 0);
  c.fillStyle = gold; fitText(c, `/ ${s.wickets}`, 500, 268, 170, 240, 'left', false, 0);
  c.fillStyle = soft; fitText(c, 'OVERS', 800, 178, 40, 200, 'left', false, 4);
  c.fillStyle = ink; fitText(c, s.overs, 800, 246, 104, 200, 'left');
  if (s.target) {
    c.fillStyle = soft; fitText(c, 'TARGET', 1040, 178, 40, 200, 'left', false, 4);
    c.fillStyle = gold; fitText(c, String(s.target), 1040, 246, 104, 200, 'left');
  }
  s.batters.slice(0, 2).forEach((b, i) => {
    const y = 396 + i * 74;
    c.fillStyle = b.onStrike ? '#16614c' : 'rgba(10,52,42,.85)'; c.fillRect(36, y - 34, 640, 66);
    if (b.onStrike) { c.fillStyle = gold; c.fillRect(36, y - 34, 8, 66); }
    c.fillStyle = ink; fitText(c, b.name.toUpperCase(), 64, y, 52, 400, 'left', false, 1);
    c.fillStyle = gold; fitText(c, String(b.runs), 580, y, 60, 90, 'right');
    if (b.balls !== undefined) { c.fillStyle = soft; fitText(c, `(${b.balls})`, 660, y + 2, 38, 76, 'right'); }
  });
  c.fillStyle = 'rgba(10,52,42,.85)'; c.fillRect(712, 362, 532, 66); c.fillRect(712, 436, 532, 66);
  c.fillStyle = soft; fitText(c, 'BOWLER', 732, 396, 34, 122, 'left', false, 3); fitText(c, 'LAST', 732, 470, 34, 122, 'left', false, 3);
  c.fillStyle = ink; fitText(c, (s.bowler ?? '').toUpperCase(), 876, 396, 48, 222, 'left', false, 1); fitText(c, (s.lastWicket ?? '').toUpperCase(), 876, 470, 44, 352, 'left', false, 1);
  c.fillStyle = gold; fitText(c, s.figures ?? '', 1228, 396, 44, 124, 'right');
  c.fillStyle = gold; c.fillRect(0, 556, W, 5);
  c.fillStyle = '#0f4a3a'; c.fillRect(0, 561, W, H - 561);
  c.fillStyle = ink; fitText(c, (s.headline ?? '').toUpperCase(), W / 2, 642, 88, W - 90, 'center', false, 4);
}

function ledBoard(kit: Kit, blockers: Blocker[], anisotropy: number): { mesh: THREE.Mesh; set(s: ScoreboardState): void; dispose(): void } {
  const p = SITE.ledScreen, y0 = landHeight(p.x, p.z), m = kit.of('metal'), t = kit.of('trim'), dark: RGB = shade(PAINT.dark, 0.8), steel = PAINT.galv, { w, h, y } = LED, cy = y + h / 2;
  kit.push(p.x, y0, p.z, p.yaw);
  m.box(-0.42, cy, 0, 0.72, h + 0.5, w + 0.5, { color: dark, bevel: 0.03 });
  for (const e of [-1, 1]) { t.box(-0.02, cy, e * (w / 2 + 0.13), 0.16, h + 0.5, 0.2, { color: [0.02, 0.022, 0.024], bevel: 0.015 }); t.box(-0.02, cy + e * (h / 2 + 0.13), 0, 0.16, 0.2, w + 0.46, { color: [0.02, 0.022, 0.024], bevel: 0.015 }); }
  for (const z of [-w * 0.36, w * 0.36]) {
    m.box(-0.45, y / 2 - 0.3, z, 0.34, y + 0.4, 0.34, { color: steel, bevel: 0.012 });
    m.bar([-0.6, y + h * 0.8, z], [-2.5, 0, z], 0.2, 0.2, steel);
    m.bar([-0.6, y + 0.4, z], [-1.6, 1.9, z], 0.12, 0.12, steel);
    kit.of('flag').box(-0.45, 0, z, 1.0, 0.36, 1.0, { color: PAINT.flag, bevel: 0.03 });
    kit.of('flag').box(-2.5, 0, z, 0.9, 0.36, 0.9, { color: PAINT.flag, bevel: 0.03 });
  }
  m.bar([-0.45, 0.5, -w * 0.36], [-0.45, y - 0.2, w * 0.36], 0.09, 0.09, steel); m.bar([-0.45, 0.5, w * 0.36], [-0.45, y - 0.2, -w * 0.36], 0.09, 0.09, steel);
  // service side: cabinet doors, vents, ladder and walkway
  for (let i = 0; i < 6; i++) for (let k = 0; k < 3; k++) m.box(-0.79, y + (k + 0.5) * (h / 3), (i - 2.5) * (w / 6), 0.03, h / 3 - 0.08, w / 6 - 0.08, { color: shade(PAINT.dark, 1.1), bevel: 0.01 });
  m.box(-1.2, y - 0.16, 0, 0.8, 0.05, w, { color: shade(steel, 0.75) });
  for (const yy of [y + 0.35, y + 0.85]) m.beam([-1.58, yy, -w / 2], [-1.58, yy, w / 2], 0.02, 6, steel);
  for (let i = 0; i < 12; i++) m.box(-1.35, 0.4 + i * 0.26, w / 2 - 0.5, 0.03, 0.03, 0.42, { color: steel });
  for (const z of [w / 2 - 0.72, w / 2 - 0.28]) m.beam([-1.35, 0, z], [-1.35, y + 0.9, z], 0.022, 6, steel);
  kit.pop();

  const canvas = document.createElement('canvas');
  canvas.width = LED.px; canvas.height = LED.py;
  const c = canvas.getContext('2d')!, tex = new THREE.CanvasTexture(canvas), g = new GeoBuilder();
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.name = 'led-screen';
  g.push(p.x, y0, p.z, p.yaw);
  const x = 0.0;
  g.quad([x, y, w / 2], [x, y, -w / 2], [x, y + h, -w / 2], [x, y + h, w / 2], [1, 1, 1], [1, 0, 0]);
  g.pop();
  const mat = new THREE.MeshStandardMaterial({ color: '#08090a', roughness: 0.45, emissive: 0xffffff, emissiveMap: tex });
  mat.name = 'led-screen';
  // close up the picture falls apart into its diodes; the panel is driven harder in daylight
  patchMaterial(mat, 'led-screen', (sh) => {
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', ATMO_GLSL);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <emissivemap_fragment>', /* glsl */`
  {
    vec2 q = vEmissiveMapUv * vec2( ${(LED.px / 2).toFixed(1)}, ${(LED.py / 2).toFixed(1)} ), f = fract( q ) - 0.5;
    float w = max( fwidth( q.x ), fwidth( q.y ) ), dot0 = smoothstep( 0.46 + w, 0.28, length( f ) );
    float cell = mix( dot0 * 1.9, 1.0, clamp( w * 1.9 - 0.25, 0.0, 1.0 ) );
    // module seams
    vec2 s = abs( fract( vEmissiveMapUv * vec2( 10.0, 6.0 ) + 0.5 ) - 0.5 );
    cell *= 1.0 - 0.22 * step( min( s.x / 10.0 * 16.0, s.y / 6.0 * 9.0 ), 0.008 );
    totalEmissiveRadiance *= cell * mix( 1.75, 0.95, acFlood );
  }`);
    // louvres over every row of diodes keep the sun and the masts off the black between them
    sh.fragmentShader = inject(sh.fragmentShader, '#include <lights_physical_fragment>', '  material.specularColor *= 0.12; material.specularColorBlended *= 0.12; material.specularF90 = 0.12;');
  });
  const mesh = g.mesh(mat, 'led-screen', 'none');
  let last: ScoreboardState = WELCOME;
  const paint = (): void => { paintLed(c, last); tex.needsUpdate = true; };
  signFace(paint);
  blockers.push({ x: p.x - Math.cos(p.yaw) * 1.3, z: p.z + Math.sin(p.yaw) * 1.3, hx: 1.6, hz: w * 0.42, yaw: p.yaw, y0: -1, y1: 3 });
  return { mesh, set(s) { last = s; paint(); }, dispose() { mesh.geometry.dispose(); mat.dispose(); tex.dispose(); } };
}

export function buildScoreboards(kit: Kit, mats: StadiumMaterials, anisotropy: number): Scoreboards {
  const group = new THREE.Group(), blockers: Blocker[] = [];
  group.name = 'scoreboards';
  const hand = manualBoard(kit, mats, blockers), led = ledBoard(kit, blockers, anisotropy);
  group.add(...hand.group, led.mesh);
  const set = (s: ScoreboardState): void => { hand.set(s); led.set(s); };
  set(WELCOME);
  const near = (x: number, z: number, yaw: number, d: number): P3 => { const a = x + Math.cos(yaw) * d, b = z - Math.sin(yaw) * d; return [a, landHeight(a, b), b]; };
  const [ax, ay, az] = near(SITE.scoreboard.x, SITE.scoreboard.z, SITE.scoreboard.yaw, 3);
  return {
    group, set, blockers,
    places: [{ x: ax, y: ay, z: az, r: 3.5, name: 'The old scoreboard', note: 'Every plate is still hung by hand. Listen for the clack between overs.' }],
    dispose() { hand.dispose(); led.dispose(); },
  };
}
