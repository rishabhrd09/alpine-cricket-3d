// The groundsman's kit: three practice nets, and the yard beside the pavilion with its shed, the heavy and the light
// roller, the mower and the covers on their trolley.
import * as THREE from 'three';
import { inject, patchMaterial } from '../core/shading.ts';
import { TAU, mulberry32 } from '../core/math.ts';
import { GeoBuilder, shade, type P3, type RGB } from './geo.ts';
import { fromPavilion, groundHeight } from './stadium-bank.ts';
import { ring } from './stadium-boundary.ts';
import { barge, finial, gable, gutter, roofPlane, wall } from './stadium-joinery.ts';
import { PAINT, type Kit } from './stadium-kit.ts';
import { SITE } from './site-plan.ts';
import { landHeight } from './terrain-height.ts';
import type { Blocker, PointOfInterest } from './types.ts';

// ---------------------------------------------------------------------------------------------------------------- nets

/** Knotted cord in 45 mm squares, uv in metres. From a few paces off a net is a grey haze, so the cords are averaged over the pixel. */
function netMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: '#7d8a82', roughness: 0.9, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  m.name = 'practice-net';
  return patchMaterial(m, 'practice-net', (sh) => {
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'varying vec2 vNet;');
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', '  vNet = uv;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', 'varying vec2 vNet;\nvec2 cords( vec2 x ) { return floor( x ) * 0.1 + min( fract( x ), 0.1 ); }');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <color_fragment>', /* glsl */`
  {
    // diagonal mesh, as nets hang
    vec2 q = vec2( vNet.x + vNet.y, vNet.x - vNet.y ) * 15.7, w = max( fwidth( q ), 0.03 );
    vec2 c = clamp( ( cords( q + w * 0.5 ) - cords( q - w * 0.5 ) ) / w, 0.0, 1.0 );
    diffuseColor.a = 1.0 - ( 1.0 - c.x ) * ( 1.0 - c.y );
    // far off the eye makes more of a net than its cords would cover
    diffuseColor.a = min( 1.0, diffuseColor.a * mix( 1.0, 1.35, smoothstep( 0.4, 2.0, max( w.x, w.y ) ) ) );
    diffuseColor.rgb *= 0.8 + 0.5 * c.x * c.y;
    if ( diffuseColor.a < 0.004 ) discard;
  }`);
  });
}

const NET = { lanes: 3, w: 3.7, x0: -14.4, x1: 1.2, roofX: -4.6, h: 3.3, stumps: -11.2 } as const;
function nets(kit: Kit, blockers: Blocker[]): THREE.Mesh {
  const site = SITE.nets, g = new GeoBuilder(), m = kit.of('metal'), half = (NET.lanes * NET.w) / 2, rnd = mulberry32(0x3e7), steel = PAINT.galv;
  const c = Math.cos(site.yaw), s = Math.sin(site.yaw), at = (lx: number, lz: number): [number, number] => [site.x + lx * c + lz * s, site.z - lx * s + lz * c];
  const land = (lx: number, lz: number): number => landHeight(...at(lx, lz)), top = land(NET.x0, 0) + NET.h;
  kit.push(site.x, 0, site.z, site.yaw);
  g.push(site.x, 0, site.z, site.yaw);
  // hanging cloth between two plan points: bellies a little between its ties
  const curtain = (ax: number, az: number, bx: number, bz: number): void => {
    const L = Math.hypot(bx - ax, bz - az), n = Math.max(2, Math.round(L / 0.62)), rows = 5, nx = -(bz - az) / L, nz = (bx - ax) / L;
    const pt = (i: number, k: number): P3 => {
      const t = i / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t, y0 = land(x, z) + 0.02, f = k / rows, tie = Math.abs(Math.sin(t * L * 0.85));
      const belly = Math.sin(f * Math.PI) * (0.06 + 0.05 * Math.sin(t * L * 1.7 + ax)) + (1 - f) * 0.05 * Math.sin(t * L * 2.9);
      return [x + nx * belly, y0 + (top - 0.05 * tie - y0) * f, z + nz * belly];
    };
    for (let i = 0; i < n; i++) for (let k = 0; k < rows; k++) {
      const u0 = (i / n) * L, u1 = ((i + 1) / n) * L, v0 = (k / rows) * NET.h, v1 = ((k + 1) / rows) * NET.h;
      g.quad(pt(i, k), pt(i + 1, k), pt(i + 1, k + 1), pt(i, k + 1), [1, 1, 1], undefined, [u0, v0, u1, v0, u1, v1, u0, v1]);
    }
  };
  for (let i = 0; i <= NET.lanes; i++) curtain(NET.x0, -half + i * NET.w, NET.x1, -half + i * NET.w);
  curtain(NET.x0, -half, NET.x0, half);
  // roof net sagging between the cross wires
  const nx = 16, nz = 18, roof = (i: number, k: number): P3 => {
    const x = NET.x0 + (i / nx) * (NET.roofX - NET.x0), z = -half + (k / nz) * half * 2, a = (x - NET.x0) / 3.27, b = (z + half) / NET.w;
    return [x, top - 0.16 * Math.abs(Math.sin(a * Math.PI)) * 1.3 - 0.12 * Math.abs(Math.sin(b * Math.PI)), z];
  };
  for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) {
    const a = roof(i, k), b = roof(i + 1, k), d = roof(i + 1, k + 1), e = roof(i, k + 1);
    g.quad(a, b, d, e, [1, 1, 1], undefined, [a[0], a[2], b[0], b[2], d[0], d[2], e[0], e[2]]);
  }
  // steelwork
  const XS = [NET.x0, NET.x0 + 5.2, NET.x0 + 10.4, NET.x1];
  for (let i = 0; i <= NET.lanes; i++) {
    const z = -half + i * NET.w;
    for (const x of XS) {
      const y = land(x, z);
      m.cyl(x, y - 0.4, top + 0.04, z, 0.038, 0.038, 9, steel);
      m.sphere(x, top + 0.05, z, 0.045, 0.03, 0.045, 8, 5, steel);
      kit.of('flag').cyl(x, y - 0.2, y + 0.025, z, 0.17, 0.15, 10, PAINT.flag);
    }
    m.beam([NET.x0, top, z], [NET.x1, top, z], 0.024, 7, steel);
    const [bx, bz] = at((NET.x0 + NET.x1) / 2, z);
    blockers.push({ x: bx, z: bz, hx: (NET.x1 - NET.x0) / 2, hz: 0.12, yaw: site.yaw, y0: -1, y1: 4 });
  }
  const [ex, ez] = at(NET.x0, 0);
  blockers.push({ x: ex, z: ez, hx: 0.12, hz: half, yaw: site.yaw, y0: -1, y1: 4 });
  for (const x of XS) m.beam([x, top, -half], [x, top, half], x === NET.x1 ? 0.012 : 0.024, 6, steel);
  // carpet wickets with painted creases, spring stumps, a bucket of balls
  const turf: RGB = [0.05, 0.13, 0.055], line: RGB = [0.75, 0.75, 0.72], b = kit.of('canvas');
  for (let i = 0; i < NET.lanes; i++) {
    const zc = -half + (i + 0.5) * NET.w, w = 0.98, strip = (x0: number, x1: number, z0: number, z1: number, lift: number, col: RGB): void => {
      const n = Math.max(1, Math.ceil((x1 - x0) / 1.6));
      for (let k = 0; k < n; k++) { const a = x0 + ((x1 - x0) * k) / n, d = x0 + ((x1 - x0) * (k + 1)) / n; b.quad([a, land(a, zc) + lift, z1], [d, land(d, zc) + lift, z1], [d, land(d, zc) + lift, z0], [a, land(a, zc) + lift, z0], col, [0, 1, 0]); }
    };
    strip(NET.x0 + 0.5, 16, zc - w, zc + w, 0.045, shade(turf, 0.9 + 0.2 * rnd()));
    const x0 = NET.stumps;
    strip(x0 - 0.025, x0 + 0.025, zc - w * 0.96, zc + w * 0.96, 0.052, line);
    strip(x0 + 1.195, x0 + 1.245, zc - w * 0.98, zc + w * 0.98, 0.052, line);
    strip(x0 + 18.875, x0 + 18.925, zc - w * 0.98, zc + w * 0.98, 0.052, line);
    const y = land(x0, zc) + 0.05, t = kit.of('timber');
    m.box(x0, y + 0.02, zc, 0.12, 0.04, 0.34, { color: PAINT.dark, bevel: 0.008 });
    for (const dz of [-0.095, 0, 0.095]) t.cyl(x0, y + 0.03, y + 0.72, zc + dz, 0.019, 0.017, 8, [0.62, 0.46, 0.26]);
  }
  const [qx, qz] = [NET.x1 + 1.6, half - 0.3], qy = land(qx, qz);
  m.cyl(qx, qy, qy + 0.32, qz, 0.13, 0.16, 14, PAINT.stripe, 'none');
  for (let i = 0; i < 9; i++) { const a = i * 2.4, r = 0.028 * Math.sqrt(i) + 0.01; kit.of('trim').sphere(qx + Math.cos(a) * r, qy + 0.26 + (i % 3) * 0.02, qz + Math.sin(a) * r, 0.036, 0.036, 0.036, 9, 6, [0.32, 0.03, 0.025]); }
  g.pop();
  kit.pop();
  const mesh = g.mesh(netMaterial(), 'practice-nets', 'none');
  mesh.renderOrder = 5;
  return mesh;
}

// ---------------------------------------------------------------------------------------------------------------- yard

/** Iron drum about the frame's z axis: rolled plate, dished ends, a rim worn bright. */
function drum(kit: Kit, x: number, y: number, z: number, r: number, w: number, col: RGB): void {
  const m = kit.of('metal'), n = 32, h = w / 2, p = (a: number, q: number, zz: number): P3 => [x + Math.cos(a) * q, y + Math.sin(a) * q, z + zz];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU, b = ((i + 1) / n) * TAU, na: P3 = [Math.cos(a), Math.sin(a), 0], nb: P3 = [Math.cos(b), Math.sin(b), 0], bright: RGB = [0.34, 0.33, 0.32];
    m.triN(p(a, r, h), p(a, r, -h), p(b, r, -h), na, na, nb, bright); m.triN(p(a, r, h), p(b, r, -h), p(b, r, h), na, nb, nb, bright);
    for (const s of [1, -1]) {
      m.quad(p(a, r, s * h), p(b, r, s * h), p(b, r * 0.93, s * h), p(a, r * 0.93, s * h), bright, [0, 0, s]);
      m.quad(p(a, r * 0.93, s * h), p(b, r * 0.93, s * h), p(b, r * 0.9, s * (h - 0.06)), p(a, r * 0.9, s * (h - 0.06)), col, [0, 0, s]);
      m.tri(...(s > 0 ? [p(a, r * 0.9, s * (h - 0.06)), p(b, r * 0.9, s * (h - 0.06)), [x, y, z + s * (h - 0.06)] as P3] as const : [p(b, r * 0.9, s * (h - 0.06)), p(a, r * 0.9, s * (h - 0.06)), [x, y, z + s * (h - 0.06)] as P3] as const), col);
    }
  }
  for (const s of [1, -1]) for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU + 0.3; m.bar(p(a, 0.05, s * (h - 0.045)), p(a, r * 0.9, s * (h - 0.045)), 0.05, 0.03, shade(col, 1.15), [0, 0, 1]); }
}

/** The heavy roller: two drums, a bonnet over an old diesel, a sprung seat. Faces +x. */
function heavyRoller(kit: Kit, x: number, y: number, z: number, yaw: number): void {
  kit.push(x, y, z, yaw);
  const m = kit.of('metal'), t = kit.of('trim'), g: RGB = shade(PAINT.green, 1.5), red = PAINT.red, d = PAINT.dark;
  drum(kit, 1.12, 0.5, 0, 0.5, 1.2, g); drum(kit, -0.72, 0.62, 0, 0.62, 1.24, g);
  for (const s of [-1, 1]) {
    m.box(0.2, 0.74, s * 0.7, 2.7, 0.13, 0.07, { color: red, bevel: 0.012 });
    m.box(1.12, 0.6, s * 0.7, 0.16, 0.34, 0.08, { color: red, bevel: 0.012 }); m.box(-0.72, 0.68, s * 0.7, 0.2, 0.22, 0.09, { color: red, bevel: 0.012 });
    m.push(1.12, 0.5, s * 0.75, 0, 1, Math.PI / 2).cyl(0, -0.03, 0.03, 0, 0.07, 0.07, 12, d).pop();
    m.push(-0.72, 0.62, s * 0.75, 0, 1, Math.PI / 2).cyl(0, -0.03, 0.03, 0, 0.08, 0.08, 12, d).pop();
  }
  for (const xx of [1.56, 0.36, -1.12]) m.box(xx, 0.74, 0, 0.09, 0.13, 1.42, { color: red, bevel: 0.012 });
  // bonnet, radiator, stack
  t.box(0.62, 1.13, 0, 1.2, 0.56, 0.68, { color: g, bevel: 0.07 });
  t.box(1.24, 1.12, 0, 0.05, 0.46, 0.54, { color: d, bevel: 0.015 });
  for (let i = 0; i < 9; i++) m.box(1.275, 0.94 + i * 0.045, 0, 0.012, 0.012, 0.48, { color: PAINT.galv });
  for (const s of [-1, 1]) for (let i = 0; i < 6; i++) t.box(0.35 + i * 0.1, 1.15, s * 0.345, 0.035, 0.3, 0.012, { color: d });
  m.cyl(0.35, 1.4, 2.05, 0.2, 0.035, 0.035, 10, d); m.cyl(0.35, 1.55, 1.82, 0.2, 0.06, 0.06, 12, PAINT.rust);
  m.cyl(0.95, 1.4, 1.45, 0, 0.05, 0.05, 12, PAINT.brass);
  // driver's place
  m.box(-0.62, 1.28, 0, 0.8, 0.04, 1.0, { color: shade(red, 0.8) });
  t.box(-0.95, 1.56, 0, 0.4, 0.08, 0.44, { color: PAINT.ink, bevel: 0.03 }); t.box(-1.14, 1.76, 0, 0.07, 0.34, 0.42, { color: PAINT.ink, bevel: 0.03 });
  m.beam([-0.95, 1.3, 0], [-0.95, 1.52, 0], 0.05, 10, d);
  m.beam([-0.1, 1.3, 0], [-0.4, 1.86, 0], 0.022, 8, d);
  const wheel = Array.from({ length: 22 }, (_, i): P3 => { const a = (i / 22) * TAU, c = Math.cos(a) * 0.2, s = Math.sin(a) * 0.2; return [-0.42 + c * 0.88, 1.88 + c * 0.47, s]; });
  m.tube(wheel, 0.014, 7, d, true);
  for (let i = 0; i < 3; i++) m.beam([-0.42, 1.87, 0], wheel[Math.round((i * 22) / 3)], 0.01, 5, d);
  for (const zz of [-0.36, -0.28]) m.beam([-0.3, 1.3, zz], [-0.36, 1.68, zz], 0.012, 6, PAINT.galv);
  kit.pop();
}

/** The light roller: one drum in an iron frame, its handle down on the grass. */
function lightRoller(kit: Kit, x: number, y: number, z: number, yaw: number): void {
  kit.push(x, y, z, yaw);
  const m = kit.of('metal'), c = PAINT.green;
  drum(kit, 0, 0.36, 0, 0.36, 0.86, shade(c, 1.4));
  for (const s of [-1, 1]) { m.bar([0.02, 0.36, s * 0.47], [0.5, 0.4, s * 0.47], 0.03, 0.05, c); m.bar([0.5, 0.4, s * 0.47], [0.86, 0.36, s * 0.12], 0.03, 0.05, c); }
  m.beam([0.84, 0.37, 0], [2.0, 0.07, 0], 0.024, 8, c);
  m.beam([1.98, 0.08, -0.36], [1.98, 0.08, 0.36], 0.026, 8, c);
  kit.pop();
}

/** Cylinder mower with its grass box, for the square. */
function mower(kit: Kit, x: number, y: number, z: number, yaw: number): void {
  kit.push(x, y, z, yaw);
  const m = kit.of('metal'), t = kit.of('trim'), g: RGB = shade(PAINT.green, 1.6);
  drum(kit, -0.12, 0.13, 0, 0.13, 0.7, PAINT.dark); drum(kit, 0.42, 0.07, 0, 0.07, 0.7, PAINT.dark);
  t.box(0.1, 0.36, 0, 0.5, 0.22, 0.62, { color: g, bevel: 0.05 }); t.box(0.02, 0.54, 0, 0.3, 0.16, 0.34, { color: PAINT.red, bevel: 0.04 });
  t.box(0.66, 0.24, 0, 0.42, 0.3, 0.72, { color: shade(g, 0.9), bevel: 0.03 });
  for (const s of [-1, 1]) { t.box(0.12, 0.2, s * 0.38, 0.66, 0.2, 0.05, { color: g, bevel: 0.015 }); m.beam([-0.1, 0.36, s * 0.22], [-1.0, 1.0, s * 0.26], 0.015, 7, PAINT.dark); }
  m.beam([-1.0, 1.0, -0.28], [-1.0, 1.0, 0.28], 0.018, 7, PAINT.dark);
  kit.pop();
}

/** The covers: heavy sheet rolled on a long drum, carried on two bogies. The roll lies along the frame's x. */
function covers(kit: Kit, x: number, y: number, z: number, yaw: number, L: number): void {
  kit.push(x, y, z, yaw);
  const c = kit.of('canvas'), m = kit.of('metal'), r = 0.36, yc = 0.78, n = 26, rnd = mulberry32(0xc0), cols = 10;
  const rad = (a: number, k: number): number => r * (1 + 0.035 * Math.sin(a * 3 + k * 1.7) + 0.02 * Math.sin(a * 7 + k * 3.1)) - (a > Math.PI * 1.2 && a < Math.PI * 1.8 ? 0.015 : 0);
  const pt = (i: number, k: number): P3 => { const a = (i / n) * TAU, q = rad(a, k); return [-L / 2 + (k / cols) * L, yc + Math.sin(a) * q, Math.cos(a) * q]; };
  for (let k = 0; k < cols; k++) for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * TAU, col = shade(k % 5 === 4 ? PAINT.stripe : PAINT.canvas, 0.94 + rnd() * 0.05);
    c.quad(pt(i, k), pt(i, k + 1), pt(i + 1, k + 1), pt(i + 1, k), col, [0, Math.sin(a), Math.cos(a)]);
  }
  // rolled ends show their turns
  for (const e of [0, cols]) for (let t = 0; t < 5; t++) for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU, b = ((i + 1) / n) * TAU, q0 = (r * t) / 5, q1 = (r * (t + 1)) / 5, xx = -L / 2 + (e / cols) * L + (e ? 0.004 : -0.004) * t;
    const p = (an: number, q: number): P3 => [xx, yc + Math.sin(an) * q, Math.cos(an) * q];
    c.quad(p(a, q0), p(b, q0), p(b, q1), p(a, q1), shade(PAINT.canvas, t % 2 ? 0.62 : 0.86), [e ? 1 : -1, 0, 0]);
  }
  m.beam([-L / 2 - 0.4, yc, 0], [L / 2 + 0.4, yc, 0], 0.045, 10, PAINT.galv);
  for (const s of [-1, 1]) {
    const bx = s * (L / 2 + 0.22);
    for (const e of [-1, 1]) {
      m.bar([bx, yc, 0], [bx, 0.24, e * 0.46], 0.05, 0.05, PAINT.dark, [1, 0, 0]);
      m.push(bx, 0.2, e * 0.5, Math.PI / 2); ring(m, 0.2, 0.08, 16, PAINT.rubber, 5); m.pop();
    }
    m.bar([bx, 0.26, -0.46], [bx, 0.26, 0.46], 0.05, 0.05, PAINT.dark);
    ring(m.push(s * (L / 2 + 0.4), yc, 0, 0), 0.24, 0.03, 18, PAINT.dark, 4); m.pop();
  }
  // loose hem hanging free
  for (let k = 0; k < cols; k++) { const a = pt(0, k), b = pt(0, k + 1); for (const f of [1, -1]) c.quad(a, b, [b[0], b[1] - 0.24, b[2] + 0.02], [a[0], a[1] - 0.24, a[2] + 0.02], shade(PAINT.canvas, 0.9), [0, 0, f]); }
  kit.pop();
}

/** Green weatherboard shed with double doors on its gable end, which faces +x. */
function shed(kit: Kit, x: number, y: number, z: number, yaw: number, D: number, W: number): void {
  kit.push(x, y, z, yaw);
  const col: RGB = shade(PAINT.green, 1.55), style = { stuff: 'board' as const, col, frame: PAINT.cream, sash: PAINT.cream }, H = 2.45, h = W / 2, top = H + h * 0.72, t = kit.of('trim');
  kit.of('schist').box(-D / 2, -0.12, 0, D + 0.16, 0.5, W + 0.16, { color: PAINT.schist, skip: ['ny'] });
  wall(kit, -h, h, 0.1, H, [{ z: 0, y: 0.12, w: 1.9, h: 2.05, kind: 'door', col: PAINT.cream }], style);
  gable(kit, -h, h, H, top, 'board', col);
  kit.push(-D, 0, 0, Math.PI); wall(kit, -h, h, 0.1, H, [{ z: 0, y: 1.0, w: 1.0, h: 1.0, kind: 'sash' }], style); gable(kit, -h, h, H, top, 'board', col); kit.pop();
  for (const s of [-1, 1]) {
    kit.push(-D / 2, 0, s * h, s > 0 ? -Math.PI / 2 : Math.PI / 2);
    wall(kit, -D / 2, D / 2, 0.1, H, [{ z: 0.2 * s, y: 1.0, w: 1.1, h: 1.05, kind: 'sash' }], style);
    kit.pop();
    for (const xx of [0.012, -D - 0.012]) t.box(xx, (H + 0.1) / 2, s * (h - 0.05), 0.03, H, 0.12, { color: PAINT.cream });
    for (const xx of [-0.05, -D + 0.05]) t.box(xx, (H + 0.1) / 2, s * (h + 0.012), 0.12, H, 0.03, { color: PAINT.cream });
    const low = H - 0.3 * 0.72, zz = s * (h + 0.3);
    if (s > 0) roofPlane(kit, [-D - 0.35, low, zz], [0.45, low, zz], [0.45, top + 0.05, 0], [-D - 0.35, top + 0.05, 0], PAINT.iron);
    else roofPlane(kit, [0.45, low, zz], [-D - 0.35, low, zz], [-D - 0.35, top + 0.05, 0], [0.45, top + 0.05, 0], PAINT.iron);
    barge(kit, [0.45, top + 0.05, 0], [0.45, low, zz], [1, 0, 0], PAINT.cream, 0.2);
    barge(kit, [-D - 0.35, top + 0.05, 0], [-D - 0.35, low, zz], [-1, 0, 0], PAINT.cream, 0.2);
    gutter(kit, [0.4, low - 0.05, zz + s * 0.04], [-D - 0.3, low - 0.05, zz + s * 0.04], PAINT.green, 0.05);
  }
  kit.of('metal').beam([0.45, top + 0.07, 0], [-D - 0.35, top + 0.07, 0], 0.055, 7, shade(PAINT.iron, 0.9));
  finial(kit, 0.48, top - 0.04, 0, 0.6, PAINT.cream);
  // rain barrel under the downpipe, tools by the door
  const w = kit.of('timber'), m = kit.of('metal');
  w.lathe(-0.5, 0, h + 0.42, [[0.26, 0], [0.31, 0.28], [0.32, 0.42], [0.31, 0.58], [0.27, 0.86], [0.24, 0.86], [0.24, 0.78], [0, 0.78]], 18, PAINT.sleeper);
  for (const yy of [0.12, 0.7]) m.cyl(-0.5, yy, yy + 0.04, h + 0.42, 0.3, 0.3, 18, PAINT.dark, 'none');
  const lean = (zz: number, L: number, head: () => void): void => { kit.push(0.34, 0, zz); w.beam([0, 0, 0], [-0.3, L, 0], 0.016, 7, [0.5, 0.36, 0.2]); kit.push(-0.3, L, 0); head(); kit.pop(); kit.pop(); };
  lean(-1.22, 1.62, () => { m.box(0.02, 0.02, 0, 0.03, 0.03, 0.4, { color: PAINT.dark }); for (let i = 0; i < 9; i++) m.box(0.05, 0.02, -0.18 + i * 0.045, 0.07, 0.01, 0.01, { color: PAINT.dark }); });
  lean(-1.42, 1.5, () => { m.box(0, 0.12, 0, 0.02, 0.3, 0.2, { color: PAINT.galv, bevel: 0.006 }); });
  lean(1.3, 1.7, () => { w.box(0.02, 0.02, 0, 0.06, 0.05, 0.5, { color: PAINT.sleeper }); });
  kit.pop();
}

function wheelbarrow(kit: Kit, x: number, y: number, z: number, yaw: number): void {
  kit.push(x, y, z, yaw);
  const m = kit.of('metal'), w = kit.of('timber');
  for (const s of [-1, 1]) { w.beam([0.62, 0.22, s * 0.05], [-0.78, 0.56, s * 0.28], 0.02, 7, [0.45, 0.32, 0.18]); m.bar([-0.3, 0.44, s * 0.2], [-0.36, 0.0, s * 0.24], 0.03, 0.03, PAINT.dark); }
  const lo: P3[] = [[0.38, 0.4, 0.16], [0.38, 0.4, -0.16], [-0.24, 0.46, -0.2], [-0.24, 0.46, 0.2]], hi: P3[] = [[0.62, 0.7, 0.3], [0.62, 0.7, -0.3], [-0.4, 0.76, -0.33], [-0.4, 0.76, 0.33]];
  m.quad(lo[0], lo[1], lo[2], lo[3], PAINT.stripe, [0, 1, 0]);
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4, out: P3 = [lo[i][0] + lo[j][0] - 0.14, 0, lo[i][2] + lo[j][2]]; m.quad(lo[i], lo[j], hi[j], hi[i], PAINT.stripe, out); m.quad(lo[i], lo[j], hi[j], hi[i], shade(PAINT.stripe, 0.7), [-out[0], 0, -out[2]]); m.beam(hi[i], hi[j], 0.012, 6, PAINT.stripe); }
  // a load of clippings
  kit.of('timber').sphere(0.08, 0.6, 0, 0.4, 0.16, 0.24, 12, 7, [0.12, 0.2, 0.05]);
  m.push(0.66, 0.19, 0, Math.PI / 2); ring(m, 0.19, 0.07, 16, PAINT.rubber, 5); m.pop();
  kit.pop();
}

export interface Equipment { nets: THREE.Mesh; blockers: Blocker[]; places: PointOfInterest[]; dispose(): void }
export function buildEquipment(kit: Kit): Equipment {
  const blockers: Blocker[] = [], places: PointOfInterest[] = [], yaw = SITE.pavilion.yaw;
  const net = nets(kit, blockers);
  // the yard runs along the south-west side of the pavilion, inside the ground reserved for it
  const at = (lx: number, lz: number): P3 => { const [x, z] = fromPavilion(lx, lz); return [x, groundHeight(x, z), z]; };
  const block = (lx: number, lz: number, hx: number, hz: number, h: number, turn = 0): void => { const [x, y, z] = at(lx, lz); blockers.push({ x, z, hx, hz, yaw: yaw + turn, y0: y - 1, y1: y + h }); };
  const [sx, sy, sz] = at(-3.2, 21.9), D = 4.6, W = 3.5;
  shed(kit, sx, sy, sz, yaw, D, W);
  block(-3.2 - D / 2, 21.9, D / 2 + 0.1, W / 2 + 0.1, 4);
  const put = (f: (k: Kit, x: number, y: number, z: number, yaw: number) => void, lx: number, lz: number, turn: number): void => { const [x, y, z] = at(lx, lz); f(kit, x, y, z, yaw + turn); };
  put(heavyRoller, 1.5, 22.5, 0.12); block(1.5, 22.5, 1.9, 0.8, 1.9, 0.12);
  put(lightRoller, 5.2, 21.0, 0.9); block(5.6, 20.5, 1.1, 0.5, 0.8, 0.9);
  put(mower, 5.4, 23.2, -0.35); block(5.4, 23.2, 0.8, 0.45, 1.0, -0.35);
  put(wheelbarrow, -1.9, 19.7, 2.5); block(-1.9, 19.7, 0.6, 0.4, 0.8, 2.5);
  const [cx, cy, cz] = at(11.2, 22.6);
  covers(kit, cx, cy, cz, yaw + 0.03, 6.4); block(11.2, 22.6, 3.8, 0.6, 1.2, 0.03);
  const [hx, hy, hz] = at(1.6, 20.6);
  places.push({ x: hx, y: hy, z: hz, r: 3.2, name: "Groundsman's yard", note: 'The heavy roller weighs a tonne and a half and answers to Doris. She only turns left.' });
  const n = SITE.nets, nx = n.x + 6, nz = n.z;
  places.push({ x: nx, y: landHeight(nx, nz), z: nz, r: 4, name: 'Practice nets', note: 'Three lanes, true bounce. Mind the bucket.' });
  return { nets: net, blockers, places, dispose() { net.geometry.dispose(); (net.material as THREE.Material).dispose(); } };
}
