// The pieces that give each house its face: coped stone gables, door hoods, balconies, awnings, outside chimney
// breasts and raised stone terraces. All are made in the frame of the wall they stand against, except the terrace.
import { shade } from './geo.ts';
import type { P3, RGB } from './geo.ts';
import { BARE, METAL, PAINT } from './village-kit.ts';
import type { Kit } from './village-kit.ts';
import { C, chimney, deck, railing, wall } from './village-house.ts';
import { gable, post } from './village-roof.ts';
import type { Lot } from './village-shell.ts';

/** Stone gable carried up past the slates and weathered with sloping copings, on a gable wall `L` wide. */
export function copedGable(k: Kit, L: number, head: number, rise: number, c: RGB): void {
  const e = 0.34, t = 0.36, peak = head + (L / 2) * rise, a = Math.atan(rise), run = Math.hypot(L / 2, (L / 2) * rise), n = Math.round(run / 0.62), g = k.on('stone').finish(0);
  for (const s of [1, -1]) {
    g.quad([(s * L) / 2, head, 0], [0, peak, 0], [0, peak + e, 0], [(s * L) / 2, head + e, 0], c, [0, 0, 1], ZERO8);
    g.quad([(s * L) / 2, head, -t], [0, peak, -t], [0, peak + e, -t], [(s * L) / 2, head + e, -t], c, [0, 0, -1], ZERO8);
  }
  g.quad([L / 2, head - 0.2, 0], [L / 2, head - 0.2, -t], [L / 2, head + e, -t], [L / 2, head + e, 0], c, [1, 0, 0], ZERO8);
  g.quad([-L / 2, head - 0.2, 0], [-L / 2, head - 0.2, -t], [-L / 2, head + e, -t], [-L / 2, head + e, 0], c, [-1, 0, 0], ZERO8);
  const d = k.dressed();
  for (const s of [1, -1]) {
    for (let i = 0; i < n; i++) { const f = (i + 0.5) / n; d.box((s * L * (1 - f)) / 2, head + e + (L / 2) * rise * f + 0.02, -t / 2, run / n - 0.008, 0.085 + 0.008 * k.rnd(), t + 0.1, { roll: -s * a, color: shade(C.quoin, 0.92 + 0.2 * k.rnd()), bevel: 0.014 }); }
    d.box(s * (L / 2 - 0.02), head + 0.19, -t / 2, 0.42, 0.34, t + 0.11, { color: C.quoin, bevel: 0.018 });
  }
  d.box(0, peak + e + 0.06, -t / 2, 0.3, 0.26, t + 0.12, { color: C.quoin, bevel: 0.02 });
  d.lathe(0, peak + e + 0.19, -t / 2, [[0.09, 0], [0.06, 0.05], [0.13, 0.17], [0.12, 0.26], [0, 0.35]], 12, C.quoin);
}
const ZERO8 = [0, 0, 0, 0, 0, 0, 0, 0] as const;

export interface HoodOpts { x: number; y: number; w: number; d: number; rise?: number; mat: 'slate' | 'iron'; color: RGB; trim: RGB; posts?: number | null; finish?: number }
/** Gabled hood over a door: on two posts standing at height `posts`, or on curved braces. */
export function hood(k: Kit, o: HoodOpts): void {
  const f = o.finish ?? PAINT, g = k.trim(f), hw = o.w / 2;
  k.frame(o.x, 0, o.d / 2, -Math.PI / 2);
  gable(k, { len: o.d, run: hw, y: o.y, rise: o.rise ?? 0.8, eave: 0.12, rake: 0.1, mat: o.mat, color: o.color, trim: o.trim, deep: 0.085, ends: [false, true], gutter: null, soffit: o.trim, rafters: false });
  k.pop();
  for (const s of [-1, 1]) {
    const x = o.x + s * (hw - 0.07);
    g.finish(f).stick([x, o.y - 0.055, 0.02], [x, o.y - 0.055, o.d - 0.06], 0.09, 0.11, o.trim);
    if (o.posts !== undefined && o.posts !== null) { post(k, x, o.d - 0.12, o.posts, o.y - 0.1, o.trim, { w: 0.11, finish: f, brackets: [s > 0 ? -1 : 1] }); g.finish(f).stick([x, o.y - 0.1, 0.05], [x, o.posts, 0.05], 0.09, 0.07, o.trim); } else {
      g.stick([x, o.y - 0.95, 0.045], [x, o.y - 0.1, 0.045], 0.085, 0.085, o.trim);
      for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI / 2, b = ((i + 1) / 5) * Math.PI / 2, R = o.d - 0.2, q = (t: number): P3 => [x, o.y - 0.88 + 0.78 * Math.sin(t), 0.08 + R * (1 - Math.cos(t))]; g.stick(q(a), q(b), 0.07, 0.075, o.trim, 0.01, [0, 0.4, 1]); }
    }
  }
  const t = k.trim(f);
  t.stick([o.x - hw + 0.03, o.y - 0.055, o.d - 0.06], [o.x + hw - 0.03, o.y - 0.055, o.d - 0.06], 0.09, 0.12, o.trim);
  t.stick([o.x, o.y, o.d - 0.05], [o.x, o.y + hw * (o.rise ?? 0.8), o.d - 0.05], 0.07, 0.07, o.trim);
}

/** Small balcony on timber brackets. */
export function balcony(k: Kit, x0: number, x1: number, y: number, d: number, c: RGB, o: { finish?: number; style?: 'square' | 'slat' | 'cross'; boards?: RGB } = {}): void {
  const f = o.finish ?? PAINT, g = k.trim(f), n = Math.max(2, Math.round((x1 - x0) / 0.9) + 1);
  for (let i = 0; i < n; i++) {
    const x = x0 + 0.08 + ((x1 - x0 - 0.16) * i) / (n - 1);
    g.finish(f).stick([x, y - 0.1, -0.05], [x, y - 0.1, d + 0.04], 0.075, 0.13, c, 0.01);
    g.stick([x, y - 0.72, 0.035], [x, y - 0.17, d * 0.72], 0.065, 0.075, c, 0.01, [0, 1, 0.4]);
  }
  deck(k, x0, x1, 0, d + 0.02, y, 'x', o.boards ?? c, 0.12);
  g.finish(f).board((x0 + x1) / 2, y - 0.055, d + 0.03, x1 - x0 + 0.04, 0.12, 0.028, { color: c, grain: 'x' });
  const r = { h: 0.95, style: o.style ?? 'square', finish: f, posts: 1.5 } as const, z = d - 0.05;
  railing(k, [x0 + 0.05, y, z], [x1 - 0.05, y, z], c, r);
  railing(k, [x0 + 0.05, y, z], [x0 + 0.05, y, 0.06], c, r);
  railing(k, [x1 - 0.05, y, z], [x1 - 0.05, y, 0.06], c, r);
}

/** Striped canvas blind on iron arms, with a scalloped edge. */
export function awning(k: Kit, x0: number, x1: number, y: number, d: number, drop: number, a: RGB, b: RGB): void {
  const g = k.on('canvas'), m = k.trim(METAL, true), n = Math.round((x1 - x0) / 0.23), w = (x1 - x0) / n;
  const p = (x: number, t: number): P3 => [x, y - drop * t - 0.05 * Math.sin(t * Math.PI), 0.04 + d * t];
  for (let i = 0; i < n; i++) {
    const c = i % 2 ? a : b, l = x0 + w * i, r = l + w;
    for (let j = 0; j < 3; j++) g.quad(p(l, j / 3), p(l, (j + 1) / 3), p(r, (j + 1) / 3), p(r, j / 3), c, [0, 1, 0.3]);
    const q = p(l, 1), lo = q[1] - 0.15, z = q[2] + 0.004;
    g.quad([l, lo, z], [r, lo, z], [r, q[1], z], [l, q[1], z], c, [0, 0, 1]);
    for (let j = 0; j < 4; j++) { const u = (j / 4) * Math.PI, v = ((j + 1) / 4) * Math.PI, X = (t: number): number => l + (w * (1 - Math.cos(t))) / 2, Y = (t: number): number => lo - 0.055 * Math.sin(t); g.quad([X(u), Y(u), z], [X(v), Y(v), z], [X(v), lo, z], [X(u), lo, z], c, [0, 0, 1]); }
  }
  for (const x of [x0 + 0.03, x1 - 0.03]) { m.cyl2([x, y - drop - 0.35, 0.03], [x, y - drop - 0.02, d], 0.011, C.black); m.cyl2([x, y - 0.03, 0.03], [x, y - drop - 0.02, d], 0.011, C.black); }
  m.cyl2([x0, y - drop - 0.01, d + 0.02], [x1, y - drop - 0.01, d + 0.02], 0.013, C.black);
  k.trim(PAINT).board((x0 + x1) / 2, y + 0.04, 0.07, x1 - x0 + 0.06, 0.13, 0.14, { color: b, grain: 'x' });
}

/** Chimney breast on the outside of a wall: broad at the hearth, stepping in with sloped shoulders to the stack. */
export function breast(k: Kit, x: number, y0: number, shoulder: number, top: number, w: number, w2: number, d: number, pots: number, c: RGB): void {
  const lift = 0.62, box = (cx: number, W: number, D: number, a: number, b: number): void => {
    for (const [ox, oz, L, yaw] of [[0, D, W, 0], [W / 2, D / 2, D, Math.PI / 2], [-W / 2, D / 2, D, -Math.PI / 2]]) { k.frame(cx + ox, 0, oz, yaw); wall(k, [[-L / 2, a], [L / 2, a], [L / 2, b], [-L / 2, b]], { mat: 'stone', color: c, ys: [a + 0.6] }); k.pop(); }
  };
  box(x, w, d, y0, shoulder);
  const g = k.dressed(), sx = (w - w2) / 2, a = Math.atan2(lift, sx);
  for (const s of [-1, 1]) {
    const q = k.on('stone').finish(0), X = x + (s * w) / 2, X2 = x + (s * w2) / 2;
    q.tri(...((s > 0 ? [[X2, shoulder, d], [X, shoulder, d], [X2, shoulder + lift, d]] : [[X, shoulder, d], [X2, shoulder, d], [X2, shoulder + lift, d]]) as [P3, P3, P3]), c);
    const n = 3, len = Math.hypot(sx, lift);
    k.dressed();
    for (let i = 0; i < n; i++) { const f = (i + 0.5) / n; g.box(X - s * sx * f + s * 0.01, shoulder + lift * f + 0.02, d / 2 + 0.02, len / n - 0.006, 0.07, d + 0.09, { roll: -s * a, color: shade(C.quoin, 0.9 + 0.2 * k.rnd()), bevel: 0.012 }); }
  }
  k.frame(x, 0, d / 2);
  chimney(k, 0, 0, shoulder, top, w2, d, pots, { color: c });
  k.pop();
  k.block(x, d / 2, w / 2, d / 2, y0, top);
}

/** Steel flue with a cowl. */
export function flue(k: Kit, x: number, z: number, y0: number, y1: number): void {
  const g = k.trim(METAL);
  g.cyl(x, y0, y1, z, 0.085, 0.085, 12, C.galv, 'none');
  for (let y = y0 + 0.5; y < y1; y += 0.8) g.cyl(x, y, y + 0.05, z, 0.093, 0.093, 12, shade(C.galv, 0.85), 'both');
  g.lathe(x, y1, z, [[0.085, 0], [0.12, 0.03], [0.12, 0.13], [0.16, 0.14], [0, 0.26]], 12, shade(C.galv, 0.8));
  k.smokes.push(k.at(x, y1 + 0.2, z).toArray());
}

/** Raised stone terrace in front of a house, in the frame of the plot: flagged top at `y`, coping all round. `gap` is where the steps come up, measured along the front as someone facing it reads it. */
export function terrace(l: Lot, u0: number, u1: number, v0: number, v1: number, y: number, o: { gap?: readonly [number, number]; parapet?: number } = {}): void {
  const { k } = l, base = l.lowest - 0.9, um = (u0 + u1) / 2, vm = (v0 + v1) / 2, D = u1 - u0, W = v1 - v0, f = k.on('flag');
  const nu = Math.ceil(D / 1.2), nv = Math.ceil(W / 1.2);
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = u0 + (D * i) / nu, b = u0 + (D * (i + 1)) / nu, c = v0 + (W * j) / nv, d = v0 + (W * (j + 1)) / nv; f.quad([a, y, d], [b, y, d], [b, y, c], [a, y, c], C.schist); }
  const h = o.parapet ?? 0;
  for (const [cu, cv, L, yaw] of [[u1, vm, W, Math.PI / 2], [um, v1, D, 0], [um, v0, D, Math.PI]]) {
    k.frame(cu, 0, cv, yaw);
    const runs: [number, number][] = yaw === Math.PI / 2 && o.gap ? [[-L / 2, o.gap[0]], [o.gap[1], L / 2]] : [[-L / 2, L / 2]];
    wall(k, [[-L / 2, base], [L / 2, base], [L / 2, y - 0.02], [-L / 2, y - 0.02]], { mat: 'stone', color: C.schist, ys: [y - 0.5] });
    for (const [a, b] of runs) {
      if (b - a < 0.1) continue;
      if (h > 0) {
        wall(k, [[a, y - 0.02], [b, y - 0.02], [b, y + h], [a, y + h]], { mat: 'stone', color: C.schist });
        k.frame(0, 0, -0.34, Math.PI); wall(k, [[-b, y - 0.02], [-a, y - 0.02], [-a, y + h], [-b, y + h]], { mat: 'stone', color: C.schist, ys: [y + 0.25] }); k.pop();
        for (const [x, s] of [[a, -1], [b, 1]]) k.on('stone').finish(0).quad([x, y - 0.02, 0], [x, y - 0.02, -0.34], [x, y + h, -0.34], [x, y + h, 0], C.schist, [s, 0, 0], ZERO8);
        k.block((a + b) / 2, -0.17, (b - a) / 2, 0.17, y - 0.1, y + h);
      }
      const n = Math.max(1, Math.round((b - a) / 0.8)), g = k.dressed();
      for (let i = 0; i < n; i++) g.box(a + ((b - a) * (i + 0.5)) / n, y + h + (h > 0 ? 0.035 : -0.03), -0.17, (b - a) / n - 0.008, 0.08, 0.44, { color: shade(C.quoin, 0.9 + 0.2 * k.rnd()), bevel: 0.014 });
    }
    k.pop();
  }
  k.floor(um, vm, D / 2, W / 2, y);
  // the drop at the edges is a wall to someone standing below it
  k.block(um, vm, D / 2 - 0.35, W / 2 - 0.35, base, y - 0.45);
}
