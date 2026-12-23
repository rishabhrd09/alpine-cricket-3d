// Planting. Every plant is a set of cut-out cards from the painted atlas; what makes them sit together is that each
// card carries the normal of the plant it belongs to rather than its own, and is dark at the foot and light at the tip.
import { TAU } from '../core/math.ts';
import { rgb, shade } from './geo.ts';
import type { P3, RGB } from './geo.ts';
import { plantUv } from './village-atlas.ts';
import type { Plant } from './village-atlas.ts';
import { BARE, PAINT } from './village-kit.ts';
import type { Kit, Sink } from './village-kit.ts';
import { C } from './village-house.ts';

const LEAF: RGB = [0.86, 0.84, 0.74], SOIL = rgb('#4a3a2b');
const unit = (x: number, y: number, z: number): P3 => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };

/** One card: foot at p, `side` along its width, `up` along its height, all with normal n. */
function card(g: Sink, plant: Plant, p: P3, side: P3, up: P3, n: P3, tint: RGB, foot = 0.5, flip = false): void {
  const [u0, v0, u1, v1] = plantUv(plant), a: P3 = [p[0] - side[0] / 2, p[1] - side[1] / 2, p[2] - side[2] / 2], b: P3 = [p[0] + side[0] / 2, p[1] + side[1] / 2, p[2] + side[2] / 2];
  const c: P3 = [b[0] + up[0], b[1] + up[1], b[2] + up[2]], d: P3 = [a[0] + up[0], a[1] + up[1], a[2] + up[2]], l = flip ? u1 : u0, r = flip ? u0 : u1, at = g.col.length;
  g.triN(a, b, c, n, n, n, tint, [l, v0, r, v0, r, v1]);
  g.triN(a, c, d, n, n, n, tint, [l, v0, r, v1, l, v1]);
  if (foot < 1) for (const i of [0, 1, 3]) for (let j = 0; j < 3; j++) g.col[at + i * 3 + j] *= foot;
}

/** Cards standing round a common root: grasses, perennials, anything that grows upwards. */
export function tuft(k: Kit, plant: Plant, x: number, y: number, z: number, w: number, h: number, n = 3, tint: RGB = LEAF): void {
  const g = k.near('leaf'), a0 = k.rnd() * TAU;
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * Math.PI + (k.rnd() - 0.5) * 0.4, lean = (k.rnd() - 0.5) * 0.3, c = Math.cos(a), s = Math.sin(a), H = h * (0.85 + 0.3 * k.rnd()), W = w * (0.85 + 0.3 * k.rnd()), t = 0.88 + 0.24 * k.rnd();
    card(g, plant, [x + (k.rnd() - 0.5) * w * 0.2, y - 0.02, z + (k.rnd() - 0.5) * w * 0.2], [c * W, 0, s * W], [-s * lean * H, H, c * lean * H], unit(-s * 0.35 * (i % 2 ? 1 : -1), 1, c * 0.35 * (i % 2 ? 1 : -1)), shade(tint, t), 0.42, k.rnd() > 0.5);
  }
}

/** A mound of cards over an ellipsoid: bushes, hedge ends, flower heads, the crowns of small trees. */
export function shrub(k: Kit, plant: Plant, x: number, y: number, z: number, r: number, ry: number, n: number, size: number, tint: RGB = LEAF, far = false): void {
  // a bush has an inside: without it the far side shows through
  if (!far && r > 0.35) k.trim(PAINT).sphere(x, y - ry * 0.1, z, r * 0.7, ry * 0.72, r * 0.7, 8, 6, rgb('#1f2c17'));
  const g = far ? k.on('leaf') : k.near('leaf');
  for (let i = 0; i < n; i++) {
    // spread evenly over the ball, fewer underneath
    const f = (i + 0.5) / n, ny = 1 - 1.55 * f, a = i * 2.39996 + k.rnd() * 0.6, q = Math.sqrt(Math.max(0, 1 - ny * ny)), d = unit(Math.cos(a) * q, ny, Math.sin(a) * q), R = 0.8 + 0.24 * k.rnd();
    const c: P3 = [x + d[0] * r * R, y + d[1] * ry * R, z + d[2] * r * R], S = size * (0.8 + 0.45 * k.rnd()), roll = k.rnd() * TAU;
    // a basis across the outward direction, tipped about at random
    const t = unit(-d[2] + (k.rnd() - 0.5) * 0.7, (k.rnd() - 0.5) * 0.7, d[0] + (k.rnd() - 0.5) * 0.7), b = unit(d[1] * t[2] - d[2] * t[1], d[2] * t[0] - d[0] * t[2], d[0] * t[1] - d[1] * t[0]);
    const cs = Math.cos(roll) * S, sn = Math.sin(roll) * S, side: P3 = [t[0] * cs + b[0] * sn, t[1] * cs + b[1] * sn, t[2] * cs + b[2] * sn], up: P3 = [-t[0] * sn + b[0] * cs, -t[1] * sn + b[1] * cs, -t[2] * sn + b[2] * cs];
    const shadeK = (0.5 + 0.5 * Math.min(1, Math.max(0, (d[1] + 0.75) / 1.3))) * (0.62 + 0.38 * Math.min(1, (R - 0.8) / 0.18)) * (0.9 + 0.2 * k.rnd());
    card(g, plant, [c[0] - up[0] / 2, c[1] - up[1] / 2, c[2] - up[2] / 2], side, up, unit(d[0], d[1] + 0.25, d[2]), shade(tint, shadeK), 1, k.rnd() > 0.5);
  }
}

/**
 * Clipped foliage over the parallelogram o, U, V: squares from the dense middle of a plant's picture laid edge to edge,
 * so that no card shows its outline. The corners are shared, and stand a little in or out of the plane.
 */
function clipped(k: Kit, plant: Plant, o: P3, U: P3, V: P3, n: P3, lit: (v: number) => number): void {
  const g = k.near('leaf'), nu = Math.max(1, Math.round(Math.hypot(...U) / 0.24)), nv = Math.max(1, Math.round(Math.hypot(...V) / 0.24)), j3 = (r: number): number => (k.rnd() - 0.5) * r;
  const grid = Array.from({ length: (nu + 1) * (nv + 1) }, (_v, m) => {
    const f = (m % (nu + 1)) / nu, e = Math.floor(m / (nu + 1)) / nv, d = j3(0.05);
    return { p: [o[0] + U[0] * f + V[0] * e + n[0] * d, o[1] + U[1] * f + V[1] * e + n[1] * d, o[2] + U[2] * f + V[2] * e + n[2] * d] as P3, n: unit(n[0] + j3(0.3), n[1] + 0.25 + j3(0.3), n[2] + j3(0.3)), l: lit(e) * (0.94 + 0.12 * k.rnd()) };
  });
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    // each reaches a little over its neighbours, or the wind would open cracks between them
    const m0 = j * (nu + 1) + i, q0 = [grid[m0], grid[m0 + 1], grid[m0 + nu + 2], grid[m0 + nu + 1]], mid = [0, 1, 2].map((a) => (q0[0].p[a] + q0[1].p[a] + q0[2].p[a] + q0[3].p[a]) / 4), over = ((i + j) % 2) * 0.006;
    const c = q0.map((v) => ({ ...v, p: [0, 1, 2].map((a) => mid[a] + (v.p[a] - mid[a]) * 1.2 + n[a] * over) as unknown as P3 })), turn = Math.floor(k.rnd() * 4);
    const [u0, v0, u1, v1] = plantUv(k.rnd() > 0.2 ? plant : 'box2'), cu = 0.45 + 0.1 * k.rnd(), cv = 0.45 + 0.1 * k.rnd();
    const uv = [0, 1, 2, 3].map((m) => { const r = (m + turn) % 4; return [u0 + (u1 - u0) * (cu + (r === 1 || r === 2 ? 0.25 : -0.25)), v0 + (v1 - v0) * (cv + (r > 1 ? 0.25 : -0.25))]; });
    for (const t of [[0, 1, 2], [0, 2, 3]]) {
      const at = g.col.length;
      g.triN(c[t[0]].p, c[t[1]].p, c[t[2]].p, c[t[0]].n, c[t[1]].n, c[t[2]].n, LEAF, t.flatMap((m) => uv[m]));
      t.forEach((m, q) => { for (let z = 0; z < 3; z++) g.col[at + q * 3 + z] *= c[m].l; });
    }
  }
}

/** Clipped hedge from a to b, following the ground through `gy`. */
export function hedge(k: Kit, ax: number, az: number, bx: number, bz: number, h: number, w: number, gy: (x: number, z: number) => number, plant: Plant = 'box'): void {
  const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 1.4)), dark = rgb('#26341a'), l = L / n, foot = -0.1, wb = w / 2, wt = w / 2 - 0.045, light = (v: number): number => 0.5 + 0.5 * Math.min(1, v * 1.5);
  for (let i = 0; i < n; i++) {
    const f = (i + 0.5) / n, x = ax + (bx - ax) * f, z = az + (bz - az) * f;
    k.frame(x, gy(x, z), z, Math.atan2(-(bz - az), bx - ax));
    k.trim(PAINT).box(0, h / 2 - 0.1, 0, l + 0.02, h + 0.08, w - 0.13, { color: dark, skip: ['ny'] });
    for (const s of [1, -1]) clipped(k, plant, [-l / 2, foot, s * wb], [l, 0, 0], [0, h - foot - 0.02, s * (wt - wb)], [0, 0, s], light);
    clipped(k, plant, [-l / 2, h, -wt], [l, 0, 0], [0, 0, 2 * wt], [0, 1, 0], () => 1.05);
    for (const e of [-1, 1]) if (i === (e < 0 ? 0 : n - 1)) clipped(k, plant, [e * (l / 2 + 0.085), foot, -wb], [0, 0, 2 * wb], [-e * 0.03, h - foot, 0], [e, 0, 0], light);
    // new growth since the last clipping, along the top edges
    const g = k.near('leaf');
    for (let j = 0; j < l * 7; j++) { const s = j % 2 ? 1 : -1, S = 0.13 + 0.09 * k.rnd(), a = k.rnd() * TAU, c = Math.cos(a) * S, q = Math.sin(a) * S; card(g, plant, [(k.rnd() - 0.5) * l, h - 0.05 + 0.03 * k.rnd(), s * (wt - 0.01)], [c, 0, q], [0.3 * q, S * 0.8, s * 0.04], unit(0, 1, s * 0.4), shade(LEAF, 1.02), 0.9); }
    k.block(0, 0, l / 2, w / 2, -0.3, h);
    k.pop();
  }
}

/** Climber on a wall (in the wall's frame): grows from (x, y0), spreading to `w` at height `h`. */
export function climber(k: Kit, plant: Plant, x: number, y0: number, w: number, h: number, dense: number, bare: (x: number, y: number) => boolean = () => false): void {
  const g = k.near('leaf'), t = k.trim(BARE, true), n = Math.round(w * h * dense);
  for (let i = 0; i < 4; i++) { const x1 = x + (k.rnd() - 0.5) * w * 0.7, x2 = x1 + (k.rnd() - 0.5) * w * 0.4; t.tube([[x + (i - 1.5) * 0.04, y0 - 0.1, 0.05], [(x + x1) / 2, y0 + h * 0.3, 0.035], [x1, y0 + h * 0.6, 0.03], [x2, y0 + h * 0.94, 0.03]], (u) => 0.018 * (1 - u * 0.7), 5, C.darkTimber); }
  for (let i = 0; i < n; i++) {
    const v = Math.pow(k.rnd(), 0.75), spread = 0.24 + 0.76 * Math.sin(Math.min(1, v * 1.25) * Math.PI * 0.5), px = x + (k.rnd() + k.rnd() - 1) * w * 0.55 * spread, py = y0 + v * h;
    if (bare(px, py)) continue;
    const S = 0.34 + 0.22 * k.rnd(), r = k.rnd() * TAU, c = Math.cos(r) * S, s = Math.sin(r) * S, z = 0.05 + k.rnd() * 0.09, tx = (k.rnd() - 0.5) * 0.5, ty = (k.rnd() - 0.5) * 0.5;
    card(g, plant, [px + s / 2, py - c / 2, z], [c, s, tx * S], [-s, c, ty * S], unit(tx * 0.6, 0.35, 1), shade(LEAF, (0.68 + 2.6 * (z - 0.05)) * (0.88 + 0.24 * k.rnd())), 1, k.rnd() > 0.5);
  }
  // shoots that have got away from the tie wires
  for (let i = 0; i < 3 + w * 2; i++) {
    const v = 0.3 + 0.7 * k.rnd(), e = k.rnd() > 0.5 ? 1 : -1, x1 = x + e * w * 0.4 * (0.24 + 0.76 * Math.sin(Math.min(1, v * 1.25) * Math.PI * 0.5)), a = 0.75 + 0.65 * k.rnd(), L = 0.3 + 0.4 * k.rnd();
    for (let j = 0; j < 5; j++) {
      const f = (j + 0.6) / 5, px = x1 + e * Math.cos(a) * L * f, py = y0 + v * h * 0.94 + Math.sin(a) * L * f, S = 0.24 - 0.13 * f, r = k.rnd() * TAU, c = Math.cos(r) * S, q = Math.sin(r) * S;
      if (bare(px, py)) break;
      card(g, plant, [px + q / 2, py - c / 2, 0.05], [c, q, 0.04], [-q, c, 0.03], unit(0, 0.35, 1), shade(LEAF, 0.86 + 0.2 * k.rnd()), 1, k.rnd() > 0.5);
    }
  }
}

/** Planted box under a window (wall frame): the box hangs just below y. */
export function windowBox(k: Kit, x: number, y: number, w: number, plant: Plant, c: RGB): void {
  const g = k.trim(PAINT), z = 0.17;
  g.board(x, y - 0.14, z + 0.1, w, 0.17, 0.022, { color: c, grain: 'x' });
  for (const s of [-1, 1]) g.board(x + s * (w / 2 - 0.011), y - 0.14, z, 0.022, 0.17, 0.2, { color: c, grain: 'z' });
  k.trim(BARE).quad([x - w / 2, y - 0.075, z + 0.1], [x + w / 2, y - 0.075, z + 0.1], [x + w / 2, y - 0.075, z - 0.1], [x - w / 2, y - 0.075, z - 0.1], SOIL);
  for (const s of [-1, 1]) k.trim(PAINT, true).stick([x + s * w * 0.36, y - 0.36, 0.02], [x + s * w * 0.36, y - 0.22, 0.24], 0.03, 0.03, c);
  const l = k.near('leaf'), n = Math.round(w * 9);
  for (let i = 0; i < n; i++) {
    const px = x - w / 2 + (w * (i + 0.5)) / n + (k.rnd() - 0.5) * 0.08, S = 0.3 + 0.12 * k.rnd(), a = (k.rnd() - 0.5) * 1.5, front = i % 2;
    // some stand up, some spill over the front
    if (front && plant === 'petunia') card(l, plant, [px, y - 0.36, z + 0.14], [Math.cos(a) * S, 0, Math.sin(a) * S * 0.4], [0, 0.36, -0.06], unit(0, 0.5, 1), shade(LEAF, 0.95), 0.75, k.rnd() > 0.5);
    else card(l, plant, [px, y - 0.1, z + (k.rnd() - 0.5) * 0.1], [Math.cos(a) * S * 1.1, 0, Math.sin(a) * S * 1.1], [0, S * 1.05, 0.05], unit((k.rnd() - 0.5) * 0.4, 0.9, 0.7), shade(LEAF, 0.95 + 0.15 * k.rnd()), 0.55, k.rnd() > 0.5);
  }
}

const BEDS: Record<string, readonly (readonly [Plant, number, number])[]> = {
  // plant, width, height; low ones first, tall ones at the back
  cottage: [['daisy', 0.42, 0.4], ['petunia', 0.4, 0.28], ['lavender', 0.55, 0.6], ['poppy', 0.55, 0.62], ['foxglove', 0.55, 0.95], ['hollyhock', 0.7, 1.5]],
  lupins: [['grass2', 0.6, 0.5], ['lupin', 0.75, 0.9], ['lupinPink', 0.75, 0.85], ['lupinBlue', 0.75, 0.95], ['lupin', 0.8, 1]],
  blue: [['lavender', 0.55, 0.55], ['lavender', 0.6, 0.62], ['agapanthus', 0.7, 0.85], ['hydrangea', 0.5, 0.5]],
  native: [['fern', 0.8, 0.5], ['tussock', 0.75, 0.6], ['flax', 1.1, 1.25], ['tussock', 0.9, 0.75]],
  rose: [['lavender', 0.5, 0.5], ['daisy', 0.42, 0.38], ['roseCream', 0.7, 0.75], ['roseRed', 0.7, 0.8]],
  shade: [['fern', 0.75, 0.5], ['hydrangea', 0.55, 0.6], ['hydrangeaPink', 0.55, 0.6], ['fern', 0.9, 0.65]],
  veg: [['greens', 0.5, 0.36], ['greens', 0.46, 0.32]],
};
export type Bed = keyof typeof BEDS;
/** Flower bed along a line: a ribbon of soil with low plants at its front (the left of a to b) and tall ones behind. */
export function bed(k: Kit, kind: Bed, ax: number, az: number, bx: number, bz: number, w: number, gy: (x: number, z: number) => number, dense = 1): void {
  const L = Math.hypot(bx - ax, bz - az), tx = (bx - ax) / L, tz = (bz - az) / L, nx = -tz, nz = tx, list = BEDS[kind], s = k.near('gravel'), m = Math.max(1, Math.round(L / 0.8));
  const at = (u: number, v: number, lift: number): P3 => { const x = ax + tx * u + nx * v, z = az + tz * u + nz * v; return [x, gy(x, z) + lift, z]; };
  for (let i = 0; i < m; i++) for (const [v0, v1, e0, e1, h0, h1] of [[-w / 2 - 0.12, 0, 0, 0.8, 0.012, 0.07], [0, w / 2 + 0.12, 0.8, 0, 0.07, 0.012]]) {
    const u0 = (L * i) / m, u1 = (L * (i + 1)) / m;
    s.quad(at(u0, v0, h0), at(u1, v0, h0), at(u1, v1, h1), at(u0, v1, h1), SOIL, [0, 1, 0], [e0, 9, e0, 9, e1, 9, e1, 9]);
  }
  const n = Math.round(L * w * 7.5 * dense * (0.45 + 0.28 * k.level));
  for (let i = 0; i < n; i++) {
    const u = L * ((i + k.rnd()) / n), v = (k.rnd() - 0.5) * w, f = Math.max(0, Math.min(0.999, 0.5 - v / w + (k.rnd() - 0.5) * 0.5)), [p, pw, ph] = list[Math.floor(f * list.length)], q = at(u, v, 0.03);
    if (p === 'hydrangea' || p === 'hydrangeaPink') { shrub(k, 'broad', q[0], q[1] + 0.22, q[2], 0.34, 0.3, 9, 0.42); shrub(k, p, q[0], q[1] + 0.3, q[2], 0.36, 0.3, 7, 0.3, [1, 1, 1]); }
    else if (p === 'roseRed' || p === 'roseCream') shrub(k, p, q[0], q[1] + 0.34, q[2], 0.3, 0.36, 10, 0.46, [0.95, 0.93, 0.88]);
    else if (p === 'greens') card3(k, p, q, pw);
    else tuft(k, p, q[0], q[1], q[2], pw, ph, k.level > 1 ? 3 : 2, p === 'flax' || p === 'fern' ? [0.7, 0.72, 0.6] : LEAF);
  }
}
/** A rosette lying open to the sky. */
function card3(k: Kit, p: Plant, q: P3, w: number): void {
  const g = k.near('leaf');
  for (let i = 0; i < 2; i++) { const a = k.rnd() * TAU, c = Math.cos(a) * w, s = Math.sin(a) * w; card(g, p, [q[0] + s / 2, q[1] + 0.06 + i * 0.05, q[2] - c / 2], [c, 0.03, s], [-s, 0.05, c], [0, 1, 0], shade(LEAF, 0.9 + 0.2 * i), 1); }
}

/** Small garden tree: a forked trunk and a crown of several mounds. Seen from afar, so its crown is always drawn. */
export function tree(k: Kit, plant: Plant, x: number, y: number, z: number, h: number, r: number, tint: RGB = LEAF, bark: RGB = C.darkTimber): void {
  const t = k.trim(BARE), n = 5, y1 = y + h * 0.36;
  t.log([x, y - 0.2, z], [x + 0.06, y1, z + 0.04], 0.055 * h * 0.42, 8, bark, 0.04 * h * 0.42);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + k.rnd(), q = r * (0.45 + 0.2 * k.rnd()), c: P3 = [x + Math.cos(a) * q, y + h * (0.62 + 0.16 * k.rnd()), z + Math.sin(a) * q];
    t.log([x + 0.06, y1 - 0.05, z + 0.04], c, 0.028 * h * 0.36, 6, bark, 0.012 * h * 0.3);
    shrub(k, plant, c[0], c[1], c[2], r * 0.56, r * 0.46, k.level > 1 ? 70 : 36, r * (k.level > 1 ? 0.35 : 0.48), tint, true);
  }
  shrub(k, plant, x, y + h * 0.84, z, r * 0.62, r * 0.46, k.level > 1 ? 78 : 40, r * (k.level > 1 ? 0.35 : 0.48), tint, true);
  k.block(x, z, 0.12, 0.12, y - 0.5, y + 2);
}

/** Half barrel or clay pot with something growing in it. */
export function pot(k: Kit, plant: Plant, x: number, y: number, z: number, s = 1, barrel = false): void {
  if (barrel) {
    const g = k.trim(BARE, true);
    g.lathe(x, y, z, [[0.24 * s, 0], [0.3 * s, 0.2 * s], [0.31 * s, 0.36 * s], [0.28 * s, 0.36 * s], [0.27 * s, 0.3 * s], [0, 0.3 * s]], 16, C.timber);
    k.trim(3, true).lathe(x, y, z, [[0.268 * s, 0.07 * s], [0.278 * s, 0.11 * s]], 16, C.black).lathe(x, y, z, [[0.312 * s, 0.26 * s], [0.316 * s, 0.3 * s]], 16, C.black);
    shrub(k, plant, x, y + 0.42 * s, z, 0.3 * s, 0.26 * s, 16, 0.36 * s);
  } else {
    k.trim(PAINT, true).lathe(x, y, z, [[0.12 * s, 0], [0.17 * s, 0.26 * s], [0.195 * s, 0.27 * s], [0.2 * s, 0.33 * s], [0.17 * s, 0.33 * s], [0.16 * s, 0.28 * s], [0, 0.28 * s]], 14, shade(C.terracotta, 0.9));
    shrub(k, plant, x, y + 0.42 * s, z, 0.22 * s, 0.22 * s, 13, 0.3 * s);
  }
  k.block(x, z, 0.26 * s, 0.26 * s, y, y + 0.5 * s);
}
