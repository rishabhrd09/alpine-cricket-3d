// Things people sit on, eat at and lean against: slatted benches, picnic tables, bins, the coffee cart, and what can be
// glimpsed through the windows of the long room.
import { TAU } from '../core/math.ts';
import { shade, type P3, type RGB } from './geo.ts';
import { ring } from './stadium-boundary.ts';
import { PAINT, type Kit } from './stadium-kit.ts';

/** Bench with iron ends, its slats at 0.44 m, facing the frame's +x (or `yaw` from it). */
export function slattedBench(kit: Kit, x: number, y: number, z: number, L: number, yaw = 0, col: RGB = PAINT.white): void {
  kit.push(x, y, z, yaw);
  const t = kit.of('trim'), m = kit.of('metal'), iron = PAINT.dark;
  for (const dx of [0.17, 0.03, -0.11]) t.box(dx, 0.425, 0, 0.12, 0.03, L, { color: col, bevel: 0.007 });
  for (const [dx, h] of [[-0.225, 0.6], [-0.255, 0.74], [-0.285, 0.88]] as const) t.box(dx, h, 0, 0.026, 0.105, L, { color: col, bevel: 0.006, roll: 0.2 });
  const n = L > 2 ? 3 : 2;
  for (let i = 0; i < n; i++) {
    const zz = -L / 2 + 0.16 + (i * (L - 0.32)) / (n - 1);
    m.bar([0.2, 0, zz], [0.17, 0.41, zz], 0.045, 0.03, iron, [0, 0, 1]);
    m.bar([-0.24, 0, zz], [-0.17, 0.41, zz], 0.045, 0.03, iron, [0, 0, 1]);
    m.bar([-0.17, 0.4, zz], [-0.31, 0.94, zz], 0.045, 0.03, iron, [0, 0, 1]);
    m.bar([-0.2, 0.4, zz], [0.22, 0.4, zz], 0.045, 0.026, iron);
    if (i === 0 || i === n - 1) { m.bar([-0.24, 0.64, zz], [0.2, 0.64, zz], 0.045, 0.026, iron); m.bar([0.19, 0.41, zz], [0.2, 0.64, zz], 0.045, 0.026, iron, [0, 0, 1]); }
  }
  kit.pop();
}

/** A-frame timber table with its two benches, long side along the frame's z. */
export function picnicTable(kit: Kit, x: number, y: number, z: number, yaw: number, col: RGB = PAINT.oak): void {
  kit.push(x, y, z, yaw);
  const w = kit.of('timber'), L = 1.85;
  for (let i = 0; i < 5; i++) w.box(-0.3 + i * 0.15, 0.73, 0, 0.142, 0.038, L, { color: shade(col, 0.94 + ((i * 37) % 11) / 80), bevel: 0.006 });
  for (const s of [-1, 1]) for (const k of [0, 1]) w.box(s * (0.6 + k * 0.145), 0.44, 0, 0.138, 0.038, L, { color: shade(col, 0.96 + k * 0.06), bevel: 0.006 });
  for (const zz of [-0.62, 0.62]) {
    for (const s of [-1, 1]) w.bar([s * 0.68, 0.02, zz], [s * 0.2, 0.71, zz], 0.045, 0.095, shade(col, 0.85), [0, 0, 1]);
    w.box(0, 0.395, zz + 0.046, 1.56, 0.095, 0.045, { color: shade(col, 0.85) });
    w.box(0, 0.68, zz + 0.046, 0.72, 0.09, 0.045, { color: shade(col, 0.85) });
  }
  w.bar([0, 0.67, 0.1], [0, 0.4, 0.62], 0.045, 0.08, shade(col, 0.8), [1, 0, 0]);
  w.bar([0, 0.67, -0.1], [0, 0.4, -0.62], 0.045, 0.08, shade(col, 0.8), [1, 0, 0]);
  kit.pop();
}

export function bin(kit: Kit, x: number, y: number, z: number, yaw: number): void {
  kit.push(x, y, z, yaw);
  const w = kit.of('timber'), n = 16, r = 0.27;
  for (let i = 0; i < n; i++) { const a = (i / n) * TAU; w.box(Math.cos(a) * r, 0.44, -Math.sin(a) * r, 0.02, 0.76, 0.092, { yaw: a, color: shade(PAINT.oak, 0.75 + ((i * 7) % 5) / 18) }); }
  kit.of('metal').cyl(0, 0.05, 0.82, 0, r - 0.03, r - 0.03, 14, PAINT.dark);
  for (const h of [0.16, 0.7]) kit.of('metal').cyl(0, h, h + 0.035, 0, r + 0.014, r + 0.014, 18, PAINT.dark, 'none');
  kit.of('metal').lathe(0, 0.86, 0, [[r + 0.03, 0], [r + 0.03, 0.05], [r - 0.06, 0.1], [0.13, 0.13], [0.13, 0.06]], 18, PAINT.green);
  kit.pop();
}

/** Sandwich board with the day's menu. */
export function menuBoard(kit: Kit, x: number, y: number, z: number, yaw: number): void {
  kit.push(x, y, z, yaw);
  for (const s of [0, Math.PI]) {
    kit.push(0, 0, 0, s);
    kit.of('trim').bar([0.24, 0, 0], [0.02, 1.0, 0], 0.62, 0.03, PAINT.oak, [1, 0, 0]);
    kit.sign('menu', 0.155, 0.52, 0, 0.52, 0.78);
    kit.pop();
  }
  kit.pop();
}

/** A painted caravan on two wheels with its hatch up and a striped awning over the counter (hatch side is +x). */
export function coffeeCart(kit: Kit, x: number, y: number, z: number, yaw: number): void {
  kit.push(x, y, z, yaw);
  const t = kit.of('trim'), m = kit.of('metal'), L = 3.0, D = 1.7, y0 = 0.52, y1 = 2.42, cream = PAINT.cream, red = PAINT.red;
  // body: a rounded profile drawn out along z
  const prof: [number, number][] = [[-D / 2 + 0.06, y0], [-D / 2, y0 + 0.12], [-D / 2, y1 - 0.42], [-D / 2 + 0.1, y1 - 0.16], [-D / 2 + 0.32, y1 - 0.02], [0, y1 + 0.05], [D / 2 - 0.32, y1 - 0.02], [D / 2 - 0.1, y1 - 0.16], [D / 2, y1 - 0.42], [D / 2, y0 + 0.12], [D / 2 - 0.06, y0]];
  const hatch = { z0: -1.05, z1: 0.75, y0: 1.18, y1: 1.98 };
  for (let i = 0; i + 1 < prof.length; i++) {
    const [ax, ay] = prof[i], [bx, by] = prof[i + 1], col = (ay + by) / 2 < 1.1 ? red : cream, out: P3 = [by - ay, ax - bx, 0];
    const seg = (z0: number, z1: number, lo: number, hi: number, c: RGB): void => t.quad([ax, lo, z0], [ax, lo, z1], [bx, hi, z1], [bx, hi, z0], c, [-out[0], -out[1], 0]);
    if (i === 1 || i === 8) {
      // side walls change colour at the waist; the serving side is open at the hatch
      const lo = Math.min(ay, by), hi = Math.max(ay, by), xx = ax, side: P3 = [Math.sign(ax), 0, 0];
      const q = (z0: number, z1: number, a: number, b: number, c: RGB): void => { if (b > a && z1 > z0) t.quad([xx, a, z0], [xx, a, z1], [xx, b, z1], [xx, b, z0], c, side); };
      if (i === 8) { q(-L / 2, hatch.z0, 1.1, hi, cream); q(hatch.z1, L / 2, 1.1, hi, cream); q(hatch.z0, hatch.z1, 1.1, hatch.y0, cream); q(hatch.z0, hatch.z1, hatch.y1, hi, cream); } else q(-L / 2, L / 2, 1.1, hi, cream);
      q(-L / 2, L / 2, lo, 1.1, red);
      t.box(xx + side[0] * 0.012, 1.1, 0, 0.03, 0.05, L, { color: PAINT.white });
    } else seg(-L / 2, L / 2, ay, by, col);
  }
  for (const s of [-1, 1]) for (let i = 1; i + 1 < prof.length; i++) {
    const a: P3 = [prof[0][0], prof[0][1], (s * L) / 2], b: P3 = [prof[i][0], prof[i][1], (s * L) / 2], c: P3 = [prof[i + 1][0], prof[i + 1][1], (s * L) / 2];
    if (s > 0) t.tri(a, c, b, cream); else t.tri(a, b, c, cream);
  }
  // inside: dark shelves, a machine, cups
  const room = kit.of('room'), rx = D / 2 - 0.02;
  room.quad([rx - 0.75, hatch.y0 - 0.1, hatch.z1 + 0.2], [rx - 0.75, hatch.y0 - 0.1, hatch.z0 - 0.2], [rx - 0.75, hatch.y1 + 0.15, hatch.z0 - 0.2], [rx - 0.75, hatch.y1 + 0.15, hatch.z1 + 0.2], [0.35, 0.3, 0.24], [1, 0, 0]);
  room.box(rx - 0.4, hatch.y0 - 0.06, -0.15, 0.75, 0.05, 2.0, { color: [0.3, 0.2, 0.12] });
  room.box(rx - 0.45, hatch.y0 + 0.2, -0.55, 0.38, 0.42, 0.62, { color: [0.62, 0.64, 0.66], bevel: 0.03 });
  for (let i = 0; i < 7; i++) room.cyl(rx - 0.55 + (i % 2) * 0.09, hatch.y0 - 0.03, hatch.y0 + 0.09, 0.05 + i * 0.09, 0.035, 0.042, 8, [0.9, 0.88, 0.82]);
  room.box(rx - 0.68, hatch.y0 + 0.55, 0.1, 0.16, 0.03, 1.5, { color: [0.3, 0.2, 0.12] });
  // counter, hatch lid held up as an awning with a scalloped, striped cloth
  t.box(D / 2 + 0.14, hatch.y0 - 0.03, (hatch.z0 + hatch.z1) / 2, 0.34, 0.045, hatch.z1 - hatch.z0 + 0.12, { color: PAINT.oak, bevel: 0.01 });
  const c = kit.of('canvas'), n = 12, w = hatch.z1 - hatch.z0 + 0.36, zz = (hatch.z0 + hatch.z1) / 2 - w / 2, top: [number, number] = [D / 2 + 0.01, hatch.y1 + 0.22], low: [number, number] = [D / 2 + 1.0, hatch.y1 - 0.12];
  for (let i = 0; i < n; i++) {
    const a = zz + (i / n) * w, b = zz + ((i + 1) / n) * w, col = i % 2 ? PAINT.white : red;
    c.quad([low[0], low[1], b], [low[0], low[1], a], [top[0], top[1], a], [top[0], top[1], b], col, [0.3, 1, 0]);
    c.quad([low[0], low[1], b], [low[0], low[1], a], [top[0], top[1], a], [top[0], top[1], b], shade(col, 0.7), [-0.3, -1, 0]);
    for (const [k0, k1, h0, h1] of [[0, 0.5, 0.1, 0.17], [0.5, 1, 0.17, 0.1]] as const) for (const f of [1, -1]) c.quad([low[0], low[1], a + (b - a) * k1], [low[0], low[1], a + (b - a) * k0], [low[0], low[1] - h0, a + (b - a) * k0], [low[0], low[1] - h1, a + (b - a) * k1], col, [f, 0, 0]);
  }
  for (const e of [zz + 0.05, zz + w - 0.05]) m.beam([D / 2, hatch.y0 + 0.2, e], [low[0], low[1] + 0.01, e], 0.012, 6, PAINT.galv);
  kit.sign('coffee', D / 2 + 0.03, 0.82, (hatch.z0 + hatch.z1) / 2, 1.75, 0.35);
  // running gear
  for (const s of [-1, 1]) { m.push(s * (D / 2 - 0.05), 0.32, 0.1, 0); ring(m, 0.32, 0.13, 22, PAINT.rubber, 8); m.pop(); t.box(s * (D / 2 + 0.01), 0.62, 0.1, 0.16, 0.05, 0.86, { color: PAINT.white, bevel: 0.015 }); }
  m.bar([0.25, y0, L / 2], [0, 0.46, L / 2 + 0.95], 0.06, 0.06, PAINT.dark); m.bar([-0.25, y0, L / 2], [0, 0.46, L / 2 + 0.95], 0.06, 0.06, PAINT.dark);
  m.cyl(0, 0, 0.46, L / 2 + 0.85, 0.025, 0.025, 8, PAINT.dark);
  for (const e of [-1, 1]) m.cyl(e * 0.6, 0, y0, -L / 2 + 0.2, 0.022, 0.022, 8, PAINT.dark);
  m.cyl(-0.3, y1, y1 + 0.35, -0.8, 0.05, 0.05, 10, PAINT.galv); m.cyl(-0.3, y1 + 0.35, y1 + 0.42, -0.8, 0.085, 0.03, 10, PAINT.galv);
  kit.pop();
}

/** The long room behind the clear windows: panelling, honours boards, team photographs, tables laid for tea, lamps. */
export function furnishLongRoom(kit: Kit, P: { floor: number; balcony: number; front: number }): void {
  const r = kit.of('room'), x0 = -2.9, x1 = P.front - 0.13, Z = 8.4, y0 = P.floor + 0.01, y1 = P.balcony - 0.3, oak: RGB = [0.16, 0.082, 0.038], wallC: RGB = [0.62, 0.56, 0.42], boards: RGB = [0.2, 0.115, 0.055];
  r.quad([x0, y0, Z], [x1, y0, Z], [x1, y0, -Z], [x0, y0, -Z], boards, [0, 1, 0]);
  r.quad([x0, y1, Z], [x1, y1, Z], [x1, y1, -Z], [x0, y1, -Z], [0.7, 0.67, 0.58], [0, -1, 0]);
  const wallTo = (a: P3, b: P3, n: P3): void => {
    for (const [lo, hi, c] of [[y0, y0 + 1.15, oak], [y0 + 1.15, y1, wallC]] as const) r.quad([a[0], lo, a[2]], [b[0], lo, b[2]], [b[0], hi, b[2]], [a[0], hi, a[2]], c, n);
  };
  wallTo([x0, 0, -Z], [x0, 0, Z], [1, 0, 0]); wallTo([x0, 0, Z], [x1, 0, Z], [0, 0, -1]); wallTo([x0, 0, -Z], [x1, 0, -Z], [0, 0, 1]);
  r.box(x0 + 0.03, y0 + 1.17, 0, 0.07, 0.07, Z * 2, { color: shade(oak, 1.4) });
  for (let z = -Z + 0.4; z < Z; z += 0.8) r.box(x0 + 0.012, y0 + 0.62, z, 0.024, 0.86, 0.62, { color: shade(oak, 1.18), bevel: 0.01 });
  (['honours1', 'honours2', 'honours3'] as const).forEach((n, i) => kit.sign(n, x0 + 0.05, y0 + 2.2, (i - 1) * 2.45, 1.42, 1.86, 0, 'room'));
  (['photo1', 'photo2', 'photo3', 'photo2', 'photo1', 'photo3'] as const).forEach((n, i) => { const z = i < 3 ? -5.0 - i * 1.1 : 5.0 + (i - 3) * 1.1; kit.sign(n, x0 + 0.04, y0 + 2.0, z, 0.84, 0.64, 0, 'room'); });
  // tables under white cloths, bentwood chairs
  for (const z of [-6.2, -3.1, 3.1, 6.2]) {
    r.box(0.2, y0 + 0.73, z, 0.95, 0.03, 1.9, { color: [0.86, 0.84, 0.78] });
    for (const [sx, w] of [[0.475, 0], [-0.475, 0]] as const) r.box(0.2 + sx, y0 + 0.6, z, 0.012 + w, 0.26, 1.9, { color: [0.8, 0.78, 0.71] });
    for (const dx of [-0.35, 0.35]) for (const dz of [-0.8, 0.8]) r.box(0.2 + dx, y0 + 0.36, z + dz, 0.06, 0.72, 0.06, { color: oak });
    for (const s of [-1, 1]) for (const dz of [-0.55, 0.05, 0.6]) {
      const cx = 0.2 + s * 0.78;
      r.box(cx, y0 + 0.45, z + dz, 0.4, 0.03, 0.4, { color: shade(oak, 1.5) });
      r.box(cx + s * 0.19, y0 + 0.72, z + dz, 0.03, 0.4, 0.38, { color: shade(oak, 1.5) });
      for (const a of [-0.17, 0.17]) for (const b of [-0.17, 0.17]) r.box(cx + a, y0 + 0.22, z + dz + b, 0.03, 0.44, 0.03, { color: oak });
    }
    for (let i = 0; i < 5; i++) r.cyl(0.05 + (i % 2) * 0.3, y0 + 0.745, y0 + 0.82, z - 0.7 + i * 0.35, 0.035, 0.045, 8, [0.9, 0.88, 0.84]);
  }
  for (const z of [-6.2, -3.1, 0, 3.1, 6.2]) {
    r.cyl(0.2, y1 - 0.75, y1, z, 0.008, 0.008, 5, oak, 'none');
    r.lathe(0.2, y1 - 0.98, z, [[0.2, 0], [0.19, 0.06], [0.05, 0.2], [0.03, 0.24]], 14, [0.1, 0.24, 0.16]);
    r.sphere(0.2, y1 - 0.96, z, 0.09, 0.07, 0.09, 10, 6, [5, 4.4, 3.4]);
  }
}
