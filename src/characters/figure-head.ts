// Gives every cricketer a face of their own: shape targets mixed by the seed, and the same movement for whatever sits on
// the skin (lashes, eyes, hair).
import type { Part } from './figure-assets.ts';
import type { FigureSpec } from './figure.ts';

export interface HeadShape { position: Float32Array; normal: Float32Array; /** how far each vertex moved from the base face */ move: Float32Array }

/** Per part: which vertices share a place (texture seams split them), and the base mesh's own facet normals. */
const seams = new WeakMap<Part, { id: Uint32Array; count: number; base: Float32Array }>();

function facets(p: Part, at: Float32Array, id: Uint32Array, count: number): Float32Array {
  const s = new Float32Array(count * 3), ix = p.lods[0];
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3, ux = at[b] - at[a], uy = at[b + 1] - at[a + 1], uz = at[b + 2] - at[a + 2], vx = at[c] - at[a], vy = at[c + 1] - at[a + 1], vz = at[c + 2] - at[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) { const q = id[ix[t + k]] * 3; s[q] += x; s[q + 1] += y; s[q + 2] += z; }
  }
  for (let i = 0; i < count; i++) { const l = Math.hypot(s[i * 3], s[i * 3 + 1], s[i * 3 + 2]) || 1; s[i * 3] /= l; s[i * 3 + 1] /= l; s[i * 3 + 2] /= l; }
  return s;
}
function welded(p: Part): { id: Uint32Array; count: number; base: Float32Array } {
  let w = seams.get(p);
  if (w) return w;
  const map = new Map<string, number>(), id = new Uint32Array(p.count), q = p.position;
  for (let i = 0; i < p.count; i++) { const k = `${Math.round(q[i * 3] * 3e4)},${Math.round(q[i * 3 + 1] * 3e4)},${Math.round(q[i * 3 + 2] * 3e4)}`; let v = map.get(k); if (v === undefined) map.set(k, (v = map.size)); id[i] = v; }
  w = { id, count: map.size, base: facets(p, q, id, map.size) };
  seams.set(p, w);
  return w;
}

/** How much of each shape target a person has. */
function features(spec: FigureSpec, age: number, rnd: () => number): Record<string, number> {
  const pick = (): number => rnd() * rnd() * 1.6, f = spec.female ?? false, broad = spec.build;
  const w: Record<string, number> = {
    cheekFull: 0.10 + broad * 0.22 + (rnd() - 0.5) * 0.16, cheekBones: pick() * 0.55, chinShort: 0.12 + rnd() * 0.35, smile: 0.12 + rnd() * 0.22, lipsFull: f ? 0.2 + rnd() * 0.25 : 0.04 + rnd() * 0.22, mouthBack: 0.55,
    headRound: pick() * 0.35, headOval: 0.12 + pick() * 0.4, headFat: broad * broad * 0.38, eyesBig: f ? 0.2 + rnd() * 0.2 : rnd() * 0.14, eyesIn: (rnd() - 0.5) * 0.3, old: age * (0.4 + rnd() * 0.25), female: f ? 0.92 : 0,
  };
  if (rnd() < 0.5) w.chinWide = pick() * 0.55; else w.chinNarrow = f ? 0.35 + pick() * 0.3 : 0.08 + pick() * 0.3;
  if (rnd() < 0.5) w.noseWide = pick() * 0.6 + (spec.skin > 3.4 ? 0.25 : 0); else w.noseNarrow = pick() * 0.5;
  if (rnd() < 0.3) w.noseSmall = rnd() * 0.4;
  if (broad < 0.35) w.cheekThin = (0.35 - broad) * 0.9;
  return w;
}

export function shapeHead(p: Part, spec: FigureSpec, age: number, rnd: () => number): HeadShape {
  const n = p.count, move = new Float32Array(n * 3), w = features(spec, age, rnd);
  for (const [name, k] of Object.entries(w)) {
    const m = p.morphs.get(name);
    if (!m || Math.abs(k) < 1e-3) continue;
    const s = m.scale * k, d = m.delta;
    for (let i = 0; i < d.length; i++) move[i] += d[i] * s;
  }
  // no face is symmetrical: a hair's breadth of difference between the sides
  const tilt = (rnd() - 0.5) * 0.0022, wide = 1 + (rnd() - 0.5) * 0.05, tall = 1 + (rnd() - 0.5) * 0.045, position = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = p.position[i * 3], y = p.position[i * 3 + 1], k = Math.min(1, Math.max(0, (y - 1.5) / 0.05));
    move[i * 3] += x * (wide - 1) * k; move[i * 3 + 1] += ((y - 1.667) * (tall - 1) + tilt * (x / 0.07)) * k;
    for (let c = 0; c < 3; c++) position[i * 3 + c] = p.position[i * 3 + c] + move[i * 3 + c];
  }
  const s = welded(p), now = facets(p, position, s.id, s.count), normal = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const q = s.id[i] * 3, x = p.normal[i * 3] + now[q] - s.base[q], y = p.normal[i * 3 + 1] + now[q + 1] - s.base[q + 1], z = p.normal[i * 3 + 2] + now[q + 2] - s.base[q + 2], l = Math.hypot(x, y, z) || 1;
    normal[i * 3] = x / l; normal[i * 3 + 1] = y / l; normal[i * 3 + 2] = z / l;
  }
  return { position, normal, move };
}

/** Moves hair and lashes with the skin they grow from. */
export function follow(p: Part, h: HeadShape): Float32Array {
  const o = new Float32Array(p.position), k = p.link!;
  for (let i = 0; i < p.count; i++) { const q = k[i] * 3; o[i * 3] += h.move[q]; o[i * 3 + 1] += h.move[q + 1]; o[i * 3 + 2] += h.move[q + 2]; }
  return o;
}
/** Each eyeball moves as a whole, half way between its lids. */
export function followEyes(p: Part, h: HeadShape): Float32Array {
  const o = new Float32Array(p.position), k = p.link!;
  for (let i = 0; i < p.count; i++) { const s = o[i * 3] < 0 ? 0 : 1, a = k[s] * 3, b = k[s + 2] * 3; for (let c = 0; c < 3; c++) o[i * 3 + c] += (h.move[a + c] + h.move[b + c]) * 0.5; }
  return o;
}
