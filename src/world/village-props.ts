// Street furniture and the things people leave about: benches, lamp posts, tables, umbrellas, bicycles, firewood,
// letterboxes, fences, walls. Each is made at the origin of the current frame, front towards +z, standing on y = 0.
import { TAU } from '../core/math.ts';
import { rgb, shade } from './geo.ts';
import type { P3, RGB } from './geo.ts';
import { BARE, METAL, PAINT, ROPE, VARNISH } from './village-kit.ts';
import type { Kit } from './village-kit.ts';
import { C, sign, wall } from './village-house.ts';
import { plantUv } from './village-atlas.ts';

const LIT = rgb('#fff0d0'), STEEL = rgb('#23282b');

/** Slatted bench on cast ends, 1.8 m long. */
export function bench(k: Kit, wood: RGB = C.timber, iron: RGB = rgb('#22332c')): void {
  const g = k.trim(VARNISH, true), m = k.trim(METAL, true), L = 0.9;
  for (let i = 0; i < 4; i++) g.board(0, 0.45 - 0.008 * Math.abs(i - 1.5), 0.21 - i * 0.115, 2 * L, 0.028, 0.095, { color: shade(wood, 0.9 + 0.2 * k.rnd()), bevel: 0.009 });
  for (let i = 0; i < 4; i++) g.board(0, 0.56 + i * 0.112, -0.21 - i * 0.034, 2 * L, 0.09, 0.026, { color: shade(wood, 0.9 + 0.2 * k.rnd()), pitch: 0.3, bevel: 0.009 });
  for (const s of [-0.78, 0.78]) {
    m.finish(METAL).tube([[s, 0, 0.27], [s, 0.2, 0.2], [s, 0.42, 0.24], [s, 0.43, -0.16], [s, 0.64, -0.26], [s, 0.95, -0.36]], 0.018, 6, iron);
    m.tube([[s, 0, -0.33], [s, 0.22, -0.2], [s, 0.42, -0.16]], 0.018, 6, iron);
    m.tube([[s, 0.42, 0.24], [s, 0.63, 0.25], [s, 0.665, 0.12], [s, 0.65, -0.24]], 0.016, 6, iron);
    for (const z of [0.27, -0.33]) m.box(s, 0.012, z, 0.07, 0.024, 0.09, { color: iron, bevel: 0.006 });
  }
  k.block(0, -0.04, L, 0.3, 0, 0.9);
}

/** Heritage street lamp: fluted column, ladder bar, four-sided lantern. `h` is the height of the light. */
export function lampPost(k: Kit, h = 3.35, reach = 6.5, c: RGB = STEEL): void {
  const m = k.trim(METAL), n = k.trim(METAL, true), seg = k.level > 1 ? 12 : 8;
  m.lathe(0, 0, 0, [[0.17, 0], [0.17, 0.09], [0.125, 0.14], [0.115, 0.52], [0.135, 0.56], [0.13, 0.62], [0.07, 0.7], [0.054, 0.9], [0.043, h - 0.5], [0.06, h - 0.47], [0.06, h - 0.43], [0.036, h - 0.4], [0.034, h - 0.24]], seg, c);
  n.finish(METAL).cyl2([-0.26, h - 0.42, 0], [0.26, h - 0.42, 0], 0.012, c); n.sphere(-0.27, h - 0.42, 0, 0.024, 0.024, 0.024, 8, 5, c); n.sphere(0.27, h - 0.42, 0, 0.024, 0.024, 0.024, 8, 5, c);
  // lantern: narrow foot, wide shoulder, pitched cap with a finial
  const y = h - 0.24, a = 0.085, b = 0.15, H = 0.36;
  m.box(0, y, 0, 0.2, 0.03, 0.2, { color: c });
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) m.stick([sx * a, y + 0.01, sz * a], [sx * b, y + H, sz * b], 0.016, 0.016, c, 0);
  for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) m.box(sx * b, y + H, sz * b, sz ? 2 * b + 0.03 : 0.022, 0.022, sx ? 2 * b + 0.03 : 0.022, { color: c });
  const s2 = Math.SQRT2;
  m.frame3(0, y + H, 0, (s) => s.lathe(0, 0, 0, [[(b + 0.035) * s2, 0], [(b + 0.03) * s2, 0.025], [0.07 * s2, 0.15], [0.075 * s2, 0.17], [0.05 * s2, 0.21], [0.02, 0.23], [0.032, 0.27], [0, 0.34]], 4, c), Math.PI / 4);
  k.on('lamp').frame3(0, y + 0.02, 0, (s) => s.lathe(0, 0, 0, [[a * s2 * 0.96, 0], [b * s2 * 0.96, H - 0.03]], 4, LIT), Math.PI / 4);
  k.light(0, y + 0.2, 0, reach, 1);
  k.block(0, 0, 0.14, 0.14, 0, h);
}

/** Round café table laid for tea. */
export function table(k: Kit, r = 0.42, top: RGB = C.pale): void {
  const m = k.trim(METAL, true), g = k.trim(VARNISH, true);
  g.lathe(0, 0.7, 0, [[r - 0.02, 0], [r, 0.008], [r, 0.022], [r - 0.012, 0.03], [0, 0.03]], 22, top);
  m.cyl(0, 0.03, 0.7, 0, 0.026, 0.026, 8, STEEL, 'none');
  for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU + 0.4; m.tube([[0, 0.14, 0], [Math.cos(a) * 0.17, 0.09, Math.sin(a) * 0.17], [Math.cos(a) * 0.3, 0.012, Math.sin(a) * 0.3]], 0.014, 5, STEEL); }
  // crockery
  const w = rgb('#e9e6dc'), p = k.trim(PAINT, true);
  for (let i = 0; i < 2; i++) { const a = k.rnd() * TAU, x = Math.cos(a) * r * 0.55, z = Math.sin(a) * r * 0.55; p.lathe(x, 0.73, z, [[0.045, 0], [0.072, 0.012], [0.07, 0.014], [0.03, 0.008]], 12, w); p.lathe(x, 0.74, z, [[0.022, 0], [0.034, 0.02], [0.04, 0.058], [0.036, 0.058], [0.03, 0.05], [0, 0.05]], 10, w); p.tube([[x + 0.038, 0.786, z], [x + 0.06, 0.78, z], [x + 0.055, 0.757, z], [x + 0.033, 0.755, z]], 0.004, 4, w); }
  p.lathe(0.03, 0.73, -0.04, [[0.028, 0], [0.034, 0.04], [0.018, 0.09], [0.022, 0.11]], 9, rgb('#4f6d73'));
  const l = k.near('leaf'), [u0, v0, u1, v1] = plantUv('daisy');
  for (let i = 0; i < 2; i++) { const a = i * 1.6 + 0.3, c = Math.cos(a) * 0.09, s = Math.sin(a) * 0.09; l.quad([0.03 - c, 0.82, -0.04 - s], [0.03 + c, 0.82, -0.04 + s], [0.03 + c, 1.0, -0.04 + s], [0.03 - c, 1.0, -0.04 - s], [1, 1, 1], [0, 0.4, 1], [u0, v0, u1, v0, u1, v1, u0, v1]); }
  k.block(0, 0, r * 0.7, r * 0.7, 0, 0.73);
}
/** Bent-wood and iron chair facing +z. */
export function chair(k: Kit, c: RGB = rgb('#2b4038'), seat: RGB = C.pale): void {
  const m = k.trim(METAL, true), g = k.trim(VARNISH, true);
  g.lathe(0, 0.44, 0, [[0.19, 0], [0.2, 0.01], [0.19, 0.022], [0, 0.018]], 16, seat);
  for (const [x, z] of [[-0.15, 0.13], [0.15, 0.13]]) m.cyl2([x, 0.44, z], [x * 1.15, 0, z * 1.35], 0.011, c, 5);
  m.tube([[-0.18, 0, -0.2], [-0.16, 0.44, -0.13], [-0.165, 0.72, -0.2], [-0.1, 0.87, -0.235], [0.1, 0.87, -0.235], [0.165, 0.72, -0.2], [0.16, 0.44, -0.13], [0.18, 0, -0.2]], 0.012, 6, c);
  for (let i = 0; i < 2; i++) g.board(0, 0.6 + i * 0.13, -0.18 - i * 0.034, 0.31, 0.07, 0.014, { color: seat, pitch: 0.25 });
  m.tube([[-0.13, 0.22, 0.14], [0, 0.22, 0.02], [0.13, 0.22, 0.14]], 0.007, 4, c);
}
/** Table with chairs drawn up to it. */
export function setting(k: Kit, chairs: number, turn = 0): void {
  table(k);
  for (let i = 0; i < chairs; i++) { const a = turn + (i / chairs) * TAU + (k.rnd() - 0.5) * 0.3, R = 0.66 + 0.14 * k.rnd(); k.frame(Math.sin(a) * R, 0, Math.cos(a) * R, a + Math.PI + (k.rnd() - 0.5) * 0.4); chair(k); k.pop(); }
}

/** Market umbrella, eight ribs, a little slack in the cloth. */
export function umbrella(k: Kit, a: RGB, b: RGB, r = 1.45, h = 2.35): void {
  const g = k.on('canvas'), t = k.trim(VARNISH), N = 8, tip = h + 0.5;
  t.log([0, 0.04, 0], [0, tip + 0.05, 0], 0.022, 8, C.timber);
  k.trim(METAL, true).lathe(0, 0, 0, [[0.24, 0], [0.24, 0.05], [0.06, 0.07], [0.04, 0.3], [0, 0.3]], 14, STEEL);
  const rim = (i: number, f: number, sag: number): P3 => { const q = (i / N) * TAU; return [Math.cos(q) * r * f, h + 0.5 * (1 - f) * (1 - 0.12 * f) - sag, -Math.sin(q) * r * f]; };
  for (let i = 0; i < N; i++) {
    const c = i % 2 ? a : b, mid = (f: number): P3 => { const p = rim(i, f, 0), q = rim(i + 1, f, 0); return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2 - 0.045 * f, (p[2] + q[2]) / 2]; };
    for (const [f0, f1] of [[0.1, 0.55], [0.55, 1]]) {
      g.quad(rim(i, f0, 0), rim(i, f1, 0), mid(f1), mid(f0), c, [0, 1, 0]); g.quad(mid(f0), mid(f1), rim(i + 1, f1, 0), rim(i + 1, f0, 0), c, [0, 1, 0]);
    }
    const p = rim(i, 1, 0), q = mid(1), s = rim(i + 1, 1, 0), dn = (v: P3): P3 => [v[0] * 1.005, v[1] - 0.13, v[2] * 1.005], o: P3 = [q[0], 0, q[2]];
    g.quad(dn(p), dn(q), q, p, shade(c, 0.94), o); g.quad(dn(q), dn(s), s, q, shade(c, 0.94), o);
    k.trim(VARNISH, true).stick([rim(i, 0.06, 0)[0], h - 0.12, rim(i, 0.06, 0)[2]], rim(i, 0.62, 0.02), 0.014, 0.018, C.timber, 0);
  }
  g.lathe(0, tip - 0.07, 0, [[0.2, 0], [0.05, 0.12], [0, 0.13]], N, b);
  k.block(0, 0, 0.12, 0.12, 0, 2);
}

/** Bicycle leaning on its stand, nose towards +x. */
export function bicycle(k: Kit, c: RGB, basket = true): void {
  k.frame(0, 0, 0, 0, 0.1);
  const m = k.trim(METAL, true), R = 0.335, ring = (x: number, y: number, r: number, w: number, col: RGB, n: number): void => { const p: P3[] = []; for (let i = 0; i < n; i++) { const a = (i / n) * TAU; p.push([x + Math.cos(a) * r, y + Math.sin(a) * r, 0]); } m.tube(p, w, 6, col, true); };
  for (const x of [-0.52, 0.52]) {
    ring(x, R, R - 0.012, 0.016, rgb('#1b1c1d'), 26); ring(x, R, R - 0.034, 0.008, C.galv, 22);
    m.cyl2([x, R, -0.05], [x, R, 0.05], 0.018, C.galv);
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU, q = a + (i % 2 ? 0.5 : -0.5); m.stick([x + Math.cos(q) * 0.02, R + Math.sin(q) * 0.02, i % 2 ? 0.022 : -0.022], [x + Math.cos(a) * (R - 0.03), R + Math.sin(a) * (R - 0.03), 0], 0.0028, 0.0028, C.galv, 0); }
  }
  const bb: P3 = [-0.06, 0.29, 0], st: P3 = [-0.2, 0.78, 0], hd: P3 = [0.36, 0.78, 0], hl: P3 = [0.4, 0.62, 0];
  for (const [a, b] of [[bb, st], [bb, hl], [[-0.18, 0.7, 0] as P3, hl]]) m.cyl2(a, b, 0.017, c, 8);
  m.cyl2(hl, hd, 0.02, c, 8);
  for (const z of [-0.045, 0.045]) { m.cyl2([-0.52, R, z], [bb[0], bb[1], z * 0.6], 0.009, c); m.cyl2([-0.52, R, z], [-0.185, 0.72, z * 0.4], 0.008, c); m.cyl2([0.52, R, z], [0.415, 0.56, z], 0.01, c); }
  m.cyl2(st, [-0.225, 0.89, 0], 0.012, C.galv); m.sphere(-0.24, 0.915, 0, 0.13, 0.035, 0.075, 10, 6, rgb('#5a3a22'));
  m.cyl2(hd, [0.35, 0.95, 0], 0.012, C.galv); m.tube([[0.22, 0.93, -0.28], [0.3, 0.97, -0.24], [0.36, 0.96, -0.06], [0.36, 0.96, 0.06], [0.3, 0.97, 0.24], [0.22, 0.93, 0.28]], 0.011, 6, C.galv);
  ring(bb[0], bb[1], 0.09, 0.006, C.galv, 18); m.cyl2([bb[0], bb[1], 0.06], [bb[0] + 0.12, bb[1] - 0.12, 0.06], 0.008, C.galv); m.cyl2([bb[0], bb[1], -0.06], [bb[0] - 0.12, bb[1] + 0.12, -0.06], 0.008, C.galv);
  for (const x of [-0.52, 0.52]) { const p: P3[] = []; for (let i = 0; i <= 8; i++) { const a = (x < 0 ? 0.35 : 0.9) + (i / 8) * 2.1; p.push([x + Math.cos(a) * (R + 0.02), R + Math.sin(a) * (R + 0.02), 0]); } m.tube(p, 0.014, 5, c); }
  if (basket) { const g = k.trim(ROPE, true); g.frame3(0.52, 0.78, 0, (s) => { s.lathe(0, 0, 0, [[0.12, 0], [0.165, 0.2], [0.17, 0.215], [0.155, 0.2], [0.11, 0.02], [0, 0.02]], 12, rgb('#a5814f')); }); }
  k.pop();
  k.block(0, 0, 0.8, 0.22, 0, 1);
}

/** Split logs stacked between two posts, `L` long. */
export function firewood(k: Kit, L: number, h: number): void {
  const g = k.trim(BARE, true), r0 = 0.075, rows = Math.floor(h / (r0 * 1.7)), n = Math.floor(L / (r0 * 2));
  for (let j = 0; j < rows; j++) for (let i = 0; i < n - (j % 2); i++) {
    const x = -L / 2 + r0 + (i + (j % 2) * 0.5) * r0 * 2, y = r0 + j * r0 * 1.7, r = r0 * (0.82 + 0.24 * k.rnd()), a = k.rnd() * TAU, sides = k.rnd() > 0.5 ? 7 : 5, d = 0.19 + 0.03 * k.rnd(), c = shade(rgb('#8d7256'), 0.7 + 0.4 * k.rnd()), e = shade(rgb('#c49a63'), 0.75 + 0.4 * k.rnd());
    // bark round the outside, pale at the sawn end
    for (let s = 0; s < sides; s++) {
      const p = a + (s / sides) * TAU, q = a + ((s + 1) / sides) * TAU, A: P3 = [x + Math.cos(p) * r, y + Math.sin(p) * r, -d], B: P3 = [x + Math.cos(q) * r, y + Math.sin(q) * r, -d];
      g.quad(A, B, [B[0], B[1], d], [A[0], A[1], d], c, [Math.cos((p + q) / 2), Math.sin((p + q) / 2), 0]);
      g.tri([x, y, d], [A[0], A[1], d], [B[0], B[1], d], e, [0, 0, 0.05, 0, 0, 0.05]);
    }
  }
  k.trim(PAINT).box(0, h / 2 - 0.05, 0, L - 0.14, h - 0.14, 0.3, { color: rgb('#2b2119') });
  for (const s of [-1, 1]) for (const z of [-0.14, 0.14]) k.trim(BARE).board(s * (L / 2 + 0.05), h / 2 + 0.02, z, 0.08, h + 0.12, 0.09, { color: C.timber, grain: 'y' });
  k.block(0, 0, L / 2 + 0.1, 0.24, 0, h);
}

/** Red iron pillar box. */
export function pillarBox(k: Kit): void {
  const m = k.trim(PAINT), c = rgb('#8f1d1c');
  m.lathe(0, 0, 0, [[0.27, 0], [0.27, 0.12], [0.235, 0.16], [0.23, 1.22], [0.27, 1.25], [0.27, 1.31], [0.2, 1.4], [0.07, 1.46], [0, 1.47]], 22, (i) => (i < 2 ? rgb('#17191a') : c));
  const n = k.trim(PAINT, true);
  n.box(0, 1.07, 0.226, 0.23, 0.04, 0.03, { color: rgb('#0e0f10') }); n.box(0, 1.115, 0.235, 0.27, 0.03, 0.05, { color: c, bevel: 0.006 }); n.box(0, 0.72, 0.222, 0.3, 0.42, 0.022, { color: shade(c, 1.05), bevel: 0.006 });
  sign(k, 'letters', 0, 0.97, 0.232, 0.24, { bare: true });
  k.block(0, 0, 0.26, 0.26, 0, 1.4);
}
/** House letterbox on a post, with a pitched lid. */
export function letterbox(k: Kit, c: RGB): void {
  const g = k.trim(PAINT, true);
  k.trim(BARE, true).board(0, 0.5, 0, 0.08, 1.0, 0.08, { color: C.timber });
  g.board(0, 1.12, 0, 0.26, 0.22, 0.36, { color: c, grain: 'z' });
  for (const s of [-1, 1]) g.board(s * 0.085, 1.285, 0, 0.21, 0.018, 0.42, { color: C.charcoal, roll: -s * 0.62, grain: 'z' });
  g.box(0, 1.15, 0.183, 0.18, 0.022, 0.01, { color: rgb('#101112') }); g.box(0.145, 1.16, 0.05, 0.01, 0.12, 0.03, { color: rgb('#a5311f') });
}

/** Painted pickets from a to b (scene heights through gy), with a gate gap already left by the caller. */
export function pickets(k: Kit, ax: number, az: number, bx: number, bz: number, c: RGB, gy: (x: number, z: number) => number, h = 0.95): void {
  const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 2)), g = k.trim(PAINT, true), b = k.trim(PAINT), at = (t: number, y: number): P3 => { const x = ax + (bx - ax) * t, z = az + (bz - az) * t; return [x, gy(x, z) + y, z]; };
  const tx = (bx - ax) / L, tz = (bz - az) / L, nx = -tz * 0.03, nz = tx * 0.03, up: P3 = [tz, 0, -tx];
  for (let i = 0; i <= n; i++) { const p = at(i / n, -0.25), q = at(i / n, h + 0.05); b.finish(PAINT).stick(p, q, 0.085, 0.085, c, 0.01, up); g.finish(PAINT).frame3(q[0], q[1], q[2], (s) => s.lathe(0, 0, 0, [[0.068, 0], [0.068, 0.018], [0.03, 0.05], [0.05, 0.085], [0, 0.13]], 6, c)); }
  for (let i = 0; i < n; i++) for (const y of [0.24, 0.72]) b.stick(at(i / n, y * h + 0.05), at((i + 1) / n, y * h + 0.05), 0.032, 0.07, c);
  const m = Math.floor(L / 0.118);
  for (let i = 0; i < m; i++) {
    const t = (i + 0.5) / m, p = at(t, 0.06), q = at(t, h - 0.09), o = (v: P3): P3 => [v[0] + nx, v[1], v[2] + nz], A = o(p), B = o(q);
    g.stick(A, B, 0.02, 0.066, c, 0, [tx, 0, tz]);
    // pointed top
    const w = 0.033, T = 0.06, d = 0.01, P = (u: number, y: number, s: number): P3 => [B[0] + tx * u - tz * s, B[1] + y, B[2] + tz * u + tx * s];
    g.tri(P(-w, 0, d), P(w, 0, d), P(0, T, d), c); g.tri(P(w, 0, -d), P(-w, 0, -d), P(0, T, -d), c);
    g.quad(P(w, 0, d), P(w, 0, -d), P(0, T, -d), P(0, T, d), c, [tx, 0.5, tz]); g.quad(P(-w, 0, d), P(-w, 0, -d), P(0, T, -d), P(0, T, d), c, [-tx, 0.5, -tz]);
  }
  k.frame((ax + bx) / 2, gy((ax + bx) / 2, (az + bz) / 2), (az + bz) / 2, Math.atan2(-(bz - az), bx - ax)).block(0, 0, L / 2, 0.06, -0.4, h);
  k.pop();
}

/** Drystone wall from a to b with upright coping. */
export function stoneWall(k: Kit, ax: number, az: number, bx: number, bz: number, h: number, gy: (x: number, z: number) => number, t = 0.38): void {
  const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 2.2)), d = k.dressed(true);
  for (let i = 0; i < n; i++) {
    const p = (f: number): [number, number] => [ax + (bx - ax) * f, az + (bz - az) * f], [x0, z0] = p(i / n), [x1, z1] = p((i + 1) / n), y0 = gy(x0, z0), y1 = gy(x1, z1), l = L / n, m = (y0 + y1) / 2, s = (y1 - y0) / 2;
    k.frame((x0 + x1) / 2, m, (z0 + z1) / 2, Math.atan2(-(bz - az), bx - ax));
    for (const side of [0, Math.PI]) { k.frame(0, 0, 0, side).frame(0, 0, t / 2, 0, -0.05); const q = side ? -s : s; wall(k, [[-l / 2, -0.4 - Math.abs(s)], [l / 2, -0.4 - Math.abs(s)], [l / 2, h + q], [-l / 2, h - q]], { mat: 'stone', color: C.schist, ys: [0.25] }); k.pop().pop(); }
    for (const e of [-1, 1]) if ((e < 0 && i === 0) || (e > 0 && i === n - 1)) { k.frame((e * l) / 2, 0, 0, (e * Math.PI) / 2); wall(k, [[-t / 2 - 0.02, -0.5], [t / 2 + 0.02, -0.5], [t / 2 - 0.02, h + e * s], [-t / 2 + 0.02, h + e * s]], { mat: 'stone', color: C.schist }); k.pop(); }
    let x = -l / 2;
    while (x < l / 2 - 0.02) { const w = Math.min(l / 2 - x, 0.09 + 0.14 * k.rnd()), H = 0.13 + 0.09 * k.rnd(); k.dressed(true).box(x + w / 2, h + (s * (x + w / 2)) / (l / 2) + H / 2 - 0.03, 0, w - 0.006, H, t - 0.03 + 0.06 * k.rnd(), { color: shade(C.schist, 0.8 + 0.4 * k.rnd()), roll: 0.1 * (k.rnd() - 0.5) - 0.12, bevel: 0.014, skip: ['ny'] }); x += w; }
    k.block(0, 0, l / 2, t / 2, -0.5, h + 0.12);
    k.pop();
  }
}

/** Bulbs or flags on a cord slung between two points. */
export function festoon(k: Kit, a: P3, b: P3, sag: number, kind: 'bulbs' | 'flags', colours: readonly RGB[] = []): void {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), n = Math.round(L / (kind === 'bulbs' ? 0.52 : 0.31)), at = (t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
  const p: P3[] = [];
  for (let i = 0; i <= 14; i++) p.push(at(i / 14));
  k.trim(METAL, true).tube(p, 0.005, 4, kind === 'bulbs' ? STEEL : C.rope);
  const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1, tx = (b[0] - a[0]) / l, tz = (b[2] - a[2]) / l, [u0, v0, u1, v1] = plantUv('cloth');
  for (let i = 0; i < n; i++) {
    const q = at((i + 0.5) / n);
    if (kind === 'bulbs') { k.trim(METAL, true).cyl(q[0], q[1] - 0.045, q[1], q[2], 0.013, 0.013, 6, STEEL, 'none'); k.near('lamp').sphere(q[0], q[1] - 0.075, q[2], 0.03, 0.036, 0.03, 7, 5, LIT); k.light(q[0], q[1] - 0.07, q[2], 0, 0.2); } else {
      const c = colours[i % colours.length], w = 0.105, g = k.near('leaf'), n2: P3 = [-tz, 0.2, tx];
      g.triN([q[0] - tx * w, q[1], q[2] - tz * w], [q[0] + tx * w, q[1], q[2] + tz * w], [q[0], q[1] - 0.27, q[2]], n2, n2, n2, c, [u0, v0, u1, v0, (u0 + u1) / 2, v1]);
    }
  }
}

export function barrel(k: Kit, c: RGB = C.timber): void {
  k.trim(BARE, true).lathe(0, 0, 0, [[0.23, 0], [0.285, 0.25], [0.3, 0.43], [0.285, 0.62], [0.23, 0.86], [0.21, 0.86], [0.21, 0.83], [0, 0.83]], 18, c);
  for (const [y, r] of [[0.07, 0.246], [0.26, 0.292], [0.6, 0.292], [0.79, 0.25]]) k.trim(METAL, true).lathe(0, y, 0, [[r, 0], [r + 0.004, 0.02], [r, 0.045]], 18, STEEL);
  k.block(0, 0, 0.28, 0.28, 0, 0.86);
}
export function crate(k: Kit, w = 0.5, h = 0.28, d = 0.36, c: RGB = C.pale): void {
  const g = k.trim(BARE, true);
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) { const y = 0.045 + (i * (h - 0.06)) / 2.4; g.board(0, y, s * (d / 2), w, 0.07, 0.014, { color: shade(c, 0.85 + 0.25 * k.rnd()) }); g.board(s * (w / 2), y, 0, 0.014, 0.07, d, { color: shade(c, 0.85 + 0.25 * k.rnd()) }); }
  for (const x of [-1, 1]) for (const z of [-1, 1]) g.board(x * (w / 2 - 0.02), h / 2, z * (d / 2 - 0.02), 0.03, h, 0.03, { color: c });
  g.board(0, 0.02, 0, w - 0.02, 0.014, d - 0.02, { color: shade(c, 0.7) });
}
/** Cork ring on its hook, facing +z. */
export function lifebuoy(k: Kit, y: number): void {
  const p: P3[] = [], g = k.trim(PAINT, true), R = 0.27;
  for (let i = 0; i < 24; i++) { const a = (i / 24) * TAU; p.push([Math.cos(a) * R, y + Math.sin(a) * R, 0.07]); }
  g.tube(p, 0.055, 9, rgb('#d9d4c6'), true);
  for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU + 0.785, q: P3[] = [-0.16, 0, 0.16].map((d) => [Math.cos(a + d) * R, y + Math.sin(a + d) * R, 0.07] as P3); g.tube(q, 0.058, 9, rgb('#a5311f')); }
  g.box(0, y + R - 0.02, 0.02, 0.04, 0.1, 0.05, { color: C.white });
}
