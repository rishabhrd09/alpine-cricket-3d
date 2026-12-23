// Walls, windows, doors and roofs for the heritage buildings. A wall is drawn in its own frame: the outer face is x = 0,
// outward is +x, z runs along it. Openings are really cut, with reveals, sashes and glazing bars, because a window
// painted on a flat wall is what gives a model away.
import { shade, type P3, type RGB } from './geo.ts';
import { PAINT, type Kit, type Stuff } from './stadium-kit.ts';

export interface Opening { /** middle of the opening along the wall */ z: number; /** sill height */ y: number; w: number; h: number; kind: 'sash' | 'french' | 'door' | 'louvre' | 'light'; /** see-through glass with a room behind */ clear?: boolean; col?: RGB }
export interface WallStyle { stuff: Stuff; col: RGB; frame: RGB; /** colour of the moving parts */ sash: RGB; reveal?: number }

const face = (b: ReturnType<Kit['of']>, za: number, zb: number, ya: number, yb: number, col: RGB, x = 0): void => {
  if (zb - za < 1e-3 || yb - ya < 1e-3) return;
  b.quad([x, ya, zb], [x, ya, za], [x, yb, za], [x, yb, zb], col, [1, 0, 0]);
};

/** Wall from z0 to z1 and y0 to y1 with openings that do not overlap along z. */
export function wall(kit: Kit, z0: number, z1: number, y0: number, y1: number, openings: readonly Opening[], s: WallStyle): void {
  const b = kit.of(s.stuff), list = [...openings].sort((p, q) => p.z - q.z);
  let at = z0;
  for (const o of list) {
    const a = o.z - o.w / 2, c = o.z + o.w / 2;
    face(b, at, a, y0, y1, s.col);
    face(b, a, c, y0, o.y, s.col);
    face(b, a, c, o.y + o.h, y1, s.col);
    at = c;
    opening(kit, o, s);
  }
  face(b, at, z1, y0, y1, s.col);
}
/** Triangular gable above a wall. */
export function gable(kit: Kit, z0: number, z1: number, y0: number, top: number, stuff: Stuff, col: RGB, x = 0): void {
  kit.of(stuff).tri([x, y0, z1], [x, y0, z0], [x, top, (z0 + z1) / 2], col);
}

function opening(kit: Kit, o: Opening, s: WallStyle): void {
  const t = kit.of('trim'), d = s.reveal ?? 0.1, { z, y, w, h } = o, a = z - w / 2, c = z + w / 2, top = y + h, f = s.frame, sill = o.kind === 'french' || o.kind === 'door';
  const sash = o.col ?? s.sash;
  // reveals
  t.quad([0, y, a], [-d, y, a], [-d, top, a], [0, top, a], shade(f, 0.92), [0, 0, 1]);
  t.quad([0, y, c], [-d, y, c], [-d, top, c], [0, top, c], shade(f, 0.92), [0, 0, -1]);
  t.quad([0, top, a], [0, top, c], [-d, top, c], [-d, top, a], shade(f, 0.86), [0, -1, 0]);
  t.quad([0, y, a], [0, y, c], [-d, y, c], [-d, y, a], f, [0, 1, 0]);
  // architrave with a small cornice, and a sill that throws the water clear
  const m = 0.105, p = 0.028;
  for (const e of [a - m / 2, c + m / 2]) t.box(p / 2, (y + top) / 2, e, p, h, m, { color: f, skip: ['nx'] });
  t.box(p / 2 + 0.004, top + m / 2, z, p + 0.008, m, w + m * 2, { color: f, skip: ['nx'] });
  t.box(0.036, top + m + 0.02, z, 0.085, 0.04, w + m * 2 + 0.09, { color: f, bevel: 0.008 });
  if (!sill) t.box(0.03, y - 0.03, z, 0.13, 0.06, w + m * 2 + 0.05, { color: f, bevel: 0.01 });

  const glass = kit.of(o.clear ? 'clear' : 'glass'), gx = -d + 0.035;
  const pane = (za: number, zb: number, ya: number, yb: number, x = gx): void => glass.quad([x, ya, zb], [x, ya, za], [x, yb, za], [x, yb, zb], [1, 1, 1], [1, 0, 0]);
  const bar = (x: number, yy: number, zz: number, sy: number, sz: number, depth = 0.04, col = sash): void => { t.box(x, yy, zz, depth, sy, sz, { color: col, skip: ['nx'] }); };

  if (o.kind === 'sash') {
    // two sliding sashes, the upper one outside and divided small
    const mid = y + h * 0.5, st = 0.05, nz = w > 1.15 ? 4 : w > 0.8 ? 3 : 2;
    for (const [lo, hi, x] of [[y, mid + 0.02, gx - 0.02], [mid - 0.02, top, gx + 0.02]] as const) {
      bar(x, lo + st / 2 + (lo === y ? 0.02 : 0), z, st + (lo === y ? 0.04 : 0), w); bar(x, hi - st / 2, z, st, w);
      bar(x, (lo + hi) / 2, a + st / 2, hi - lo, st); bar(x, (lo + hi) / 2, c - st / 2, hi - lo, st);
      pane(a, c, lo, hi, x - 0.008);
    }
    for (let i = 1; i < nz; i++) bar(gx + 0.022, (mid + top) / 2, a + (w * i) / nz, top - mid - st, 0.02, 0.026);
    bar(gx + 0.022, (mid + top) / 2, z, 0.02, w - st, 0.026);
    if (nz % 2 === 0) bar(gx - 0.018, (y + mid) / 2, z, mid - y - st, 0.02, 0.026);
  } else if (o.kind === 'light') {
    const n = Math.max(1, Math.round(w / 0.75)), r = Math.max(1, Math.round(h / 0.75));
    for (const e of [a + 0.03, c - 0.03]) bar(gx + 0.02, y + h / 2, e, h, 0.06);
    for (const e of [y + 0.03, top - 0.03]) bar(gx + 0.02, e, z, 0.06, w);
    for (let i = 1; i < n; i++) bar(gx + 0.02, y + h / 2, a + (w * i) / n, h, 0.032);
    for (let i = 1; i < r; i++) bar(gx + 0.02, y + (h * i) / r, z, 0.028, w);
    pane(a, c, y, top);
  } else if (o.kind === 'french') {
    const fan = h > 2.35 ? 0.42 : 0, dt = top - fan, n = w > 1.1 ? 2 : 1, lw = w / n;
    if (fan) { bar(gx + 0.03, dt, z, 0.07, w, 0.07, f); pane(a, c, dt, top); for (let i = 1; i < n * 2; i++) bar(gx + 0.02, dt + fan / 2, a + (w * i) / (n * 2), fan, 0.024); bar(gx + 0.02, top - 0.025, z, 0.05, w); }
    for (let i = 0; i < n; i++) {
      const l = a + i * lw + 0.006, r = l + lw - 0.012, zc = (l + r) / 2, kick = 0.52;
      for (const e of [l + 0.045, r - 0.045]) bar(gx + 0.018, (y + dt) / 2, e, dt - y - 0.02, 0.09, 0.045);
      bar(gx + 0.018, dt - 0.055, zc, 0.09, lw); bar(gx + 0.018, y + kick, zc, 0.11, lw); bar(gx + 0.018, y + 0.08, zc, 0.16, lw);
      bar(gx + 0.006, y + kick / 2 + 0.04, zc, kick, lw - 0.1, 0.02, shade(sash, 0.93));
      const g0 = y + kick + 0.055, g1 = dt - 0.1;
      pane(l + 0.09, r - 0.09, g0, g1);
      bar(gx + 0.014, (g0 + g1) / 2, zc, g1 - g0, 0.022, 0.03);
      for (let k = 1; k < 3; k++) bar(gx + 0.014, g0 + ((g1 - g0) * k) / 3, zc, 0.022, lw - 0.18, 0.03);
      kit.of('metal').sphere(gx + 0.07, y + 1.02, i ? l + 0.05 : r - 0.05, 0.026, 0.026, 0.026, 8, 6, PAINT.brass);
    }
  } else if (o.kind === 'door') {
    bar(gx, y + h / 2, z, h, w, 0.05, sash);
    const n = 2;
    for (let i = 0; i < n; i++) for (const [lo, hi] of [[0.09, 0.4], [0.47, 0.9]] as const) {
      const pw = w / n - 0.12, zc = a + (w * (i + 0.5)) / n;
      t.box(gx + 0.03, y + ((lo + hi) / 2) * h, zc, 0.03, (hi - lo) * h - 0.06, pw - 0.03, { color: shade(sash, 1.08), bevel: 0.012 });
    }
    kit.of('metal').sphere(gx + 0.075, y + 1.0, c - 0.1, 0.03, 0.03, 0.03, 8, 6, PAINT.brass);
  } else {
    const n = Math.round(h / 0.1);
    for (let i = 0; i < n; i++) t.box(-d * 0.55, y + ((i + 0.5) / n) * h, z, 0.11, 0.016, w, { color: sash, roll: -0.62 });
    kit.of('trim').quad([-d, y, c], [-d, y, a], [-d, top, a], [-d, top, c], PAINT.dark, [1, 0, 0]);
  }
}

/** Roof plane by its corners, seen from above: eaves left, eaves right, ridge right, ridge left. Lined underneath. */
export function roofPlane(kit: Kit, a: P3, b: P3, c: P3, d: P3, col: RGB, lining: RGB = PAINT.soffit, thick = 0.075): void {
  roofShape(kit, [a, b, c, d], col, lining, thick);
}
/** The same for a slope of any outline, in order; all of it has to be in sight of the first corner. */
export function roofShape(kit: Kit, P: readonly P3[], col: RGB, lining: RGB = PAINT.soffit, thick = 0.075): void {
  const r = kit.of('roof'), t = kit.of('trim'), N = P.length, [a, b] = P, d = P[N - 1];
  const u: P3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v: P3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
  let n: P3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const over = n[1] < 0, l = Math.hypot(...n) * (over ? -1 : 1);
  n = [n[0] / l, n[1] / l, n[2] / l];
  const q = P.map((p): P3 => [p[0] - n[0] * thick, p[1] - n[1] * thick, p[2] - n[2] * thick]), mean = (k: 0 | 1 | 2): number => P.reduce((s, p) => s + p[k], 0) / N, mid: P3 = [mean(0), mean(1), mean(2)];
  for (let i = 1; i + 1 < N; i++) {
    const j = over ? i + 1 : i, k = over ? i : i + 1;
    r.tri(P[0], P[j], P[k], col); t.tri(q[0], q[k], q[j], lining);
  }
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N, e: P3 = [(P[i][0] + P[j][0]) / 2 - mid[0], (P[i][1] + P[j][1]) / 2 - mid[1], (P[i][2] + P[j][2]) / 2 - mid[2]];
    t.quad(P[i], P[j], q[j], q[i], shade(col, 0.8), e);
  }
}
/** Barge board down a verge from ridge to eaves, with a moulding along its top edge. */
export function barge(kit: Kit, ridge: P3, eaves: P3, out: P3, col: RGB, h = 0.27): void {
  const t = kit.of('trim'), o = (p: P3, k: number, dy: number): P3 => [p[0] + out[0] * k, p[1] + dy, p[2] + out[2] * k];
  t.bar(o(ridge, 0.03, -h * 0.42), o(eaves, 0.03, -h * 0.42), 0.045, h, col);
  t.bar(o(ridge, 0.05, 0.03), o(eaves, 0.05, 0.03), 0.09, 0.06, PAINT.green);
}
/** Half-round gutter along the eaves, on brackets. */
export function gutter(kit: Kit, a: P3, b: P3, col: RGB, r = 0.065): void { kit.of('trim').beam(a, b, r, 7, col); }
export function downpipe(kit: Kit, x: number, y0: number, y1: number, z: number, col: RGB): void {
  kit.of('trim').cyl(x, y0, y1, z, 0.042, 0.042, 8, col, 'none');
  for (const k of [0.25, 0.75]) kit.of('trim').cyl(x, y0 + (y1 - y0) * k, y0 + (y1 - y0) * k + 0.04, z, 0.054, 0.054, 8, col);
}
/** Sawn bracket between a post and the beam above it: a quarter ring with a solid spandrel. `dz` is the way it reaches. */
export function bracket(kit: Kit, x: number, y: number, z: number, dx: number, dz: number, r: number, col: RGB): void {
  const t = kit.of('trim'), n = 6, c = (a: number, q: number): P3 => [x + dx * (r - Math.cos(a) * q), y - r + Math.sin(a) * q, z + dz * (r - Math.cos(a) * q)];
  for (let i = 0; i < n; i++) { const a = (i / n) * (Math.PI / 2), b = ((i + 1) / n) * (Math.PI / 2); t.bar(c(a, r), c(b, r), 0.036, 0.05, col, [dz, 0, -dx]); }
  t.bar([x, y - r * 1.02, z], [x, y - 0.02, z], 0.036, 0.05, col, [dx || 0.01, 0, dz]);
  for (const k of [0.3, 0.6]) t.sphere(x + dx * r * k * 0.5, y - r * k * 0.42 - 0.03, z + dz * r * k * 0.5, 0.026, 0.026, 0.026, 6, 4, col);
}
export function finial(kit: Kit, x: number, y: number, z: number, h: number, col: RGB): void {
  kit.of('trim').lathe(x, y, z, [[0.05, 0], [0.05, h * 0.2], [0.085, h * 0.26], [0.04, h * 0.33], [0.075, h * 0.48], [0.075, h * 0.56], [0.03, h * 0.66], [0.022, h * 0.9], [0, h]], 10, col);
}
