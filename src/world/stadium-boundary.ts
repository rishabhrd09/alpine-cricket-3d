// The edge of the field: white picket fence with its gates, the rope, foam cushions, the sight screens on their wheels
// and the timber terraces let into the bank.
//
// A picket is thinner than a pixel from the middle of the ground, and three thousand of them would boil. So real,
// instanced pickets are drawn only near the eye (they always cast the shadows); further off the same fence is one ribbon
// whose shader works out how much of each pixel the pickets cover.
import * as THREE from 'three';
import { inject, patchMaterial } from '../core/shading.ts';
import { DEG, TAU, mulberry32 } from '../core/math.ts';
import { GeoBuilder, rgb, shade, type P3, type RGB } from './geo.ts';
import { TERRACES, bankPoint, ringNormal, terraceHeight } from './stadium-bank.ts';
import { Kit, PAINT } from './stadium-kit.ts';
import type { SignName } from './stadium-signs.ts';
import { FIELD, SITE, facing, ovalPoint } from './site-plan.ts';
import type { Blocker, WorldContext } from './types.ts';

const PICKET = { gap: 0.13, w: 0.07, t: 0.02, y0: 0.05, shoulder: 0.9, tip: 0.985 } as const, NEAR = 28;
export interface Gate { deg: number; /** clear width, metres */ w: number; open: boolean }
/** The southern gate stands shut in front of the sight screen; it only opens to wheel the screen through. */
export const GATES: readonly Gate[] = SITE.gates.map((deg) => ({ deg: (deg + 360) % 360, w: deg === 180 ? 4.6 : 2.6, open: deg !== 180 }));

// ---------------------------------------------------------------------------------------------------------------- fence

/** The fence line walked at constant speed, with the arc length at which each gate opens and closes. */
function fenceLine(): { at(s: number): { x: number; z: number; yaw: number }; length: number; runs: [number, number][] } {
  const N = 2048, xs: number[] = [], zs: number[] = [], S: number[] = [0];
  for (let i = 0; i <= N; i++) {
    const [x, z] = bankPoint((i / N) * TAU, 0);
    xs.push(x); zs.push(z);
    if (i) S.push(S[i - 1] + Math.hypot(x - xs[i - 1], z - zs[i - 1]));
  }
  const length = S[N];
  const at = (s: number): { x: number; z: number; yaw: number } => {
    s = ((s % length) + length) % length;
    let lo = 0, hi = N;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= s) lo = m; else hi = m; }
    const t = (s - S[lo]) / (S[hi] - S[lo]), dx = xs[hi] - xs[lo], dz = zs[hi] - zs[lo];
    // local +x points in, at the pitch
    return { x: xs[lo] + dx * t, z: zs[lo] + dz * t, yaw: facing(-dz, dx) };
  };
  const cuts = GATES.map((g) => ({ s: S[Math.round((g.deg / 360) * N)], w: g.w })).sort((a, b) => a.s - b.s);
  const runs = cuts.map((c, i): [number, number] => { const n = cuts[(i + 1) % cuts.length]; return [c.s + c.w / 2, (i + 1 < cuts.length ? n.s : n.s + length) - n.w / 2]; });
  return { at, length, runs };
}

/** One pointed picket, foot at the origin, face towards +x. */
function picket(b: GeoBuilder, x: number, y: number, z: number, col: RGB, k = 1): void {
  const { w, t, y0, shoulder, tip } = PICKET, h = w / 2, a = t / 2;
  const f = (s: number): P3[] => [[x + s * a, y + y0, z + h], [x + s * a, y + y0, z - h], [x + s * a, y + shoulder * k, z - h], [x + s * a, y + tip * k, z], [x + s * a, y + shoulder * k, z + h]];
  const F = f(1), B = f(-1);
  b.quad(F[0], F[1], F[2], F[4], col, [1, 0, 0]);
  b.tri(F[4], F[2], F[3], col);
  b.quad(B[1], B[0], B[4], B[2], col, [-1, 0, 0]);
  b.tri(B[2], B[4], B[3], col);
  const dim = shade(col, 0.96);
  b.quad(F[0], B[0], B[4], F[4], dim, [0, 0, 1]);
  b.quad(F[1], B[1], B[2], F[2], dim, [0, 0, -1]);
  b.quad(F[4], B[4], B[3], F[3], col, [0, 1, 1]);
  b.quad(F[2], B[2], B[3], F[3], col, [0, 1, -1]);
}

/** Shared by pickets and ribbon: splash and mown clippings stain the foot of the fence. */
const STAIN = /* glsl */`
  diffuseColor.rgb *= mix( vec3( 0.62, 0.64, 0.50 ), vec3( 1.0 ), smoothstep( 0.03, 0.26, fenceY ) );`;

function pickets(line: ReturnType<typeof fenceLine>): { near: THREE.InstancedMesh; far: THREE.Mesh } {
  const g = new GeoBuilder(), rnd = mulberry32(0x91c), spots: number[] = [];
  picket(g, 0, 0, 0, [1, 1, 1]);
  const white = rgb('#efede5');
  for (const [a, b] of line.runs) { const n = Math.round((b - a) / PICKET.gap); for (let i = 0; i < n; i++) spots.push(a + ((i + 0.5) / n) * (b - a)); }
  const paint = new THREE.MeshStandardMaterial({ color: new THREE.Color(...white), roughness: 0.55 });
  paint.name = 'picket';
  patchMaterial(paint, 'picket', (sh) => {
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'varying float fenceY;');
    // pickets beyond the changeover distance fold away: the ribbon has taken over
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', `  fenceY = position.y;
  transformed *= step( distance( ( modelMatrix * vec4( instanceMatrix[ 3 ].xyz, 1.0 ) ).xz, cameraPosition.xz ), ${NEAR.toFixed(1)} );`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', 'varying float fenceY;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <color_fragment>', STAIN);
  });
  const near = new THREE.InstancedMesh(g.build('picket'), paint, spots.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color();
  spots.forEach((s, i) => {
    const p = line.at(s), k = 1 + (rnd() - 0.5) * 0.014, tone = 0.93 + rnd() * 0.07;
    near.setMatrixAt(i, m.compose(new THREE.Vector3(p.x, 0, p.z), q.setFromEuler(e.set((rnd() - 0.5) * 0.018, p.yaw, (rnd() - 0.5) * 0.02, 'YXZ')), new THREE.Vector3(1, k, 1)));
    near.setColorAt(i, c.setRGB(tone, tone, tone * (0.985 + rnd() * 0.015)));
  });
  near.name = 'pickets';
  near.castShadow = near.receiveShadow = true;
  near.computeBoundingSphere();

  // the ribbon: u = metres along the fence measured in whole pickets, v = height
  const pos: number[] = [], nor: number[] = [], at: number[] = [], idx: number[] = [];
  for (const [a, b] of line.runs) {
    const n = Math.round((b - a) / PICKET.gap), cols = Math.ceil((b - a) / 1.3), base = pos.length / 3;
    for (let i = 0; i <= cols; i++) {
      const p = line.at(a + (i / cols) * (b - a));
      for (const y of [0.03, 1]) { pos.push(p.x, y, p.z); nor.push(Math.cos(p.yaw), 0, -Math.sin(p.yaw)); at.push((i / cols) * n, y); }
      if (i < cols) { const k = base + i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
    }
  }
  const r = new THREE.BufferGeometry();
  r.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  r.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  r.setAttribute('aFence', new THREE.Float32BufferAttribute(at, 2));
  r.setIndex(idx);
  const ribbon = new THREE.MeshStandardMaterial({ color: new THREE.Color(...shade(white, 0.965)), roughness: 0.55, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  ribbon.name = 'picket-ribbon';
  ribbon.polygonOffset = true;
  ribbon.polygonOffsetFactor = -1;
  ribbon.polygonOffsetUnits = -2;
  patchMaterial(ribbon, 'picket-ribbon', (sh) => {
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'attribute vec2 aFence;\nvarying vec2 vFence;\nvarying vec3 vFenceP;');
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', '  vFence = aFence; vFenceP = position;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', 'varying vec2 vFence;\nvarying vec3 vFenceP;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <color_fragment>', /* glsl */`
  float fenceY = vFence.y;
  {
    float fu = max( fwidth( vFence.x ), 1e-4 ), fv = max( fwidth( vFence.y ), 1e-4 );
    float hw = ${(PICKET.w / 2 / PICKET.gap).toFixed(4)} * clamp( ( ${PICKET.tip} - fenceY ) / ${(PICKET.tip - PICKET.shoulder).toFixed(3)}, 0.0, 1.0 );
    float c = abs( fract( vFence.x ) - 0.5 );
    float cover = mix( clamp( ( hw - c ) / fu + 0.5, 0.0, 1.0 ), 2.0 * hw, smoothstep( 0.35, 0.95, fu ) );
    cover *= clamp( ( fenceY - ${PICKET.y0} ) / fv + 0.5, 0.0, 1.0 );
    diffuseColor.a = cover * smoothstep( ${(NEAR - 5).toFixed(1)}, ${NEAR.toFixed(1)}, distance( vFenceP.xz, cameraPosition.xz ) );
    if ( diffuseColor.a < 0.004 ) discard;
  }
${STAIN}`);
  });
  const far = new THREE.Mesh(r, ribbon);
  far.name = 'picket-ribbon';
  far.receiveShadow = true;
  far.renderOrder = 2;
  return { near, far };
}

function gateLeaf(kit: Kit, w: number): void {
  // hinge at the origin, leaf along +z, face to +x
  const b = kit.of('trim'), c = PAINT.white, n = Math.round(w / PICKET.gap);
  for (let i = 0; i < n; i++) picket(b, 0.028, 0.03, ((i + 0.5) / n) * w, c, 0.97 + 0.07 * Math.sin(((i + 0.5) / n) * Math.PI));
  for (const y of [0.3, 0.76]) b.box(0, y, w / 2, 0.036, 0.075, w, { color: c });
  b.bar([0, 0.3, 0.03], [0, 0.76, w - 0.03], 0.034, 0.07, c);
  for (const y of [0.3, 0.76]) kit.of('metal').box(0.03, y, 0.12, 0.012, 0.035, 0.3, { color: PAINT.dark });
}

function fence(kit: Kit, line: ReturnType<typeof fenceLine>, blockers: Blocker[]): void {
  const b = kit.of('trim'), c = PAINT.white;
  for (const [s0, s1] of line.runs) {
    const n = Math.max(1, Math.round((s1 - s0) / 2.45));
    for (let i = 0; i < n; i++) {
      const a = line.at(s0 + (i / n) * (s1 - s0)), e = line.at(s0 + ((i + 1) / n) * (s1 - s0));
      const back = (p: { x: number; z: number; yaw: number }, d: number): [number, number] => [p.x - Math.cos(p.yaw) * d, p.z + Math.sin(p.yaw) * d];
      if (i) { const [x, z] = back(a, 0.078); b.box(x, 0.49, z, 0.09, 0.98, 0.09, { yaw: a.yaw, color: shade(c, 0.94), bevel: 0.008, skip: ['ny'] }); }
      const [ax, az] = back(a, 0.029), [ex, ez] = back(e, 0.029), L = Math.hypot(ex - ax, ez - az), yaw = facing(-(ez - az), ex - ax);
      for (const y of [0.3, 0.76]) b.box((ax + ex) / 2, y, (az + ez) / 2, 0.036, 0.075, L + 0.01, { yaw, color: shade(c, 0.93), skip: ['ny'] });
    }
    const m = Math.max(1, Math.round((s1 - s0) / 5));
    for (let i = 0; i < m; i++) {
      const a = line.at(s0 + (i / m) * (s1 - s0)), e = line.at(s0 + ((i + 1) / m) * (s1 - s0));
      blockers.push({ x: (a.x + e.x) / 2, z: (a.z + e.z) / 2, hx: 0.12, hz: Math.hypot(e.x - a.x, e.z - a.z) / 2, yaw: facing(-(e.z - a.z), e.x - a.x), y0: 0, y1: 1 });
    }
  }
  for (const g of GATES) {
    const a = g.deg * DEG, [x, z] = bankPoint(a, 0), [nx, nz] = ringNormal(a, FIELD.fence);
    kit.push(x, 0, z, facing(-nx, -nz));
    for (const s of [1, -1]) {
      const p = kit.of('trim'), zz = s * (g.w / 2 + 0.02);
      p.box(0, 0.6, zz, 0.15, 1.2, 0.15, { color: c, bevel: 0.012, skip: ['ny'] });
      p.box(0, 1.22, zz, 0.2, 0.05, 0.2, { color: c, bevel: 0.012 });
      p.sphere(0, 1.32, zz, 0.075, 0.075, 0.075, 12, 8, c);
      // the leaves stand folded back on the outside, or meet in the middle
      const swing = g.open ? s * 1.9 : 0;
      kit.push(g.open ? -0.06 : 0, 0, zz - s * 0.09, s > 0 ? Math.PI + swing : swing);
      gateLeaf(kit, g.w / 2 - 0.1);
      kit.pop();
    }
    if (!g.open) blockers.push({ x, z, hx: 0.12, hz: g.w / 2, yaw: facing(-nx, -nz), y0: 0, y1: 1.2 });
    kit.pop();
  }
}

// ------------------------------------------------------------------------------------------------------ rope and cushions

function rope(): THREE.Mesh {
  const pts: P3[] = [], N = 420, r = 0.028;
  for (let i = 0; i < N; i++) { const [x, z] = ovalPoint((i / N) * TAU); pts.push([x, r * 0.92, z]); }
  const g = new GeoBuilder().tube(pts, r, 8, [1, 1, 1], true).build('rope');
  const m = new THREE.MeshStandardMaterial({ color: '#ece8dc', roughness: 0.85 });
  m.name = 'rope';
  // three strands laid round each other, drawn from the tube's own coordinates
  patchMaterial(m, 'rope', (sh) => {
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'varying vec2 vLay;');
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', '  vLay = uv;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', 'varying vec2 vLay;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <color_fragment>', /* glsl */`
  {
    float s = vLay.y * 3560.0 + vLay.x * 3.0, w = abs( dFdx( vLay.y ) ) * 3560.0 + abs( dFdy( vLay.y ) ) * 3560.0;
    float d = abs( fract( s ) - 0.5 ) * 2.0;
    diffuseColor.rgb *= mix( 1.0 - 0.62 * smoothstep( 0.55, 1.0, d ), 0.86, smoothstep( 0.4, 1.0, w ) );
  }`);
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.name = 'rope';
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** Foam wedge in printed vinyl: soft faces, rounded back, pinched ends. Faces +x. */
function cushion(kit: Kit, uv: readonly number[], L: number): void {
  const b = kit.of('print'), white: RGB = [0.96, 0.96, 0.94];
  const prof: [number, number, number][] = [[0.235, 0.008, 0], [0.182, 0.105, 0.3], [0.108, 0.215, 0.68], [0.034, 0.3, 0.97], [0, 0.313, -1], [-0.034, 0.3, 0.97], [-0.108, 0.215, 0.68], [-0.182, 0.105, 0.3], [-0.235, 0.008, 0]];
  const cols = 8, [u0, v0, u1, v1] = uv;
  const at = (i: number, k: number): P3 => {
    const t = (k / cols) * 2 - 1, pinch = 1 - 0.16 * Math.pow(Math.abs(t), 7), [x, y] = prof[i], full = 1 + 0.07 * (1 - t * t) * (i === 0 || i === prof.length - 1 ? 0 : 1);
    return [x * pinch * full, Math.max(0.006, y * pinch * (1 + 0.02 * (1 - t * t))), (t * L) / 2];
  };
  const nrm = (i: number): P3 => { const a = prof[Math.max(0, i - 1)], c = prof[Math.min(prof.length - 1, i + 1)], x = c[1] - a[1], y = a[0] - c[0], l = Math.hypot(x, y) || 1; return [x / l, y / l, 0]; };
  for (let i = 0; i + 1 < prof.length; i++) for (let k = 0; k < cols; k++) {
    const p = [at(i, k), at(i, k + 1), at(i + 1, k + 1), at(i + 1, k)], n0 = nrm(i), n1 = nrm(i + 1), top = prof[i][2] < 0 || prof[i + 1][2] < 0;
    // print reads left to right from whichever side it is seen
    const s = (kk: number): number => { const t = kk / cols; return u0 + (u1 - u0) * (i < 4 ? 1 - t : t); }, v = (j: number): number => v0 + (v1 - v0) * prof[j][2];
    const col = top ? shade(white, 0.92) : white, face = (): void => {
      b.triN(p[0], p[2], p[1], n0, n1, n0, col, [s(k), v(i), s(k + 1), v(i + 1), s(k + 1), v(i)]);
      b.triN(p[0], p[3], p[2], n0, n1, n1, col, [s(k), v(i), s(k), v(i + 1), s(k + 1), v(i + 1)]);
    };
    if (top) face(); else kit.picture(b, face);
  }
  for (const k of [0, cols]) for (let i = 1; i + 1 < prof.length; i++) {
    const a = at(0, k), c = at(i, k), d = at(i + 1, k);
    if (k) b.tri(a, d, c, shade(white, 0.86)); else b.tri(a, c, d, shade(white, 0.86));
  }
}
/** Runs of cushions: middle of the run in degrees, how many, and what is printed on them in turn. Behind the bowler's arm they stay plain. */
const RUNS: [deg: number, count: number, print: SignName[]][] = [
  [0, 9, ['plain']], [180, 9, ['plain']],
  [90, 17, ['plain', 'dairy', 'plain', 'kea', 'plain', 'tarn', 'plain', 'oval']], [270, 17, ['plain', 'tarn', 'plain', 'oval', 'plain', 'dairy', 'plain', 'kea']],
  [44, 8, ['kea', 'plain', 'oval', 'plain']], [137, 8, ['dairy', 'plain', 'tarn', 'plain']], [221, 8, ['oval', 'plain', 'dairy', 'plain']], [314, 8, ['tarn', 'plain', 'kea', 'plain']],
];
function cushions(kit: Kit, uv: (n: SignName) => readonly number[]): void {
  const L = 1.94;
  for (const [deg, count, print] of RUNS) {
    let a = deg * DEG;
    const step = (at: number): number => (L + 0.05) / Math.hypot((FIELD.rx + 0.36) * Math.sin(at), (FIELD.rz + 0.36) * Math.cos(at));
    for (let i = 0; i < count / 2; i++) a -= step(a);
    for (let i = 0; i < count; i++) {
      a += step(a) / 2;
      const [x, z] = ovalPoint(a, 0.36), [nx, nz] = ringNormal(a, 0);
      kit.push(x, 0, z, facing(-nx, -nz) + Math.sin(i * 7.3 + deg) * 0.02);
      cushion(kit, uv(print[i % print.length]), L);
      kit.pop();
      a += step(a) / 2;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------- sight screens

export const SCREEN = { w: 13.6, y0: 0.72, y1: 5.1 } as const;
/** Louvred boards. The dark line under each slat is far below a pixel from the crease, so it is integrated over the pixel, not drawn. */
function screenMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
  m.name = 'sight-screen';
  return patchMaterial(m, 'sight-screen', (sh) => {
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'varying vec2 vSlat;');
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', '  vSlat = uv;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', 'varying vec2 vSlat;\nfloat slatLines( float x ) { return floor( x ) * 0.1 + min( fract( x ), 0.1 ); }');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <color_fragment>', /* glsl */`
  if ( vSlat.y > 1.5 ) {
    float w = max( fwidth( vSlat.y ), 0.02 ), row = floor( vSlat.y );
    float line = ( slatLines( vSlat.y + w * 0.5 ) - slatLines( vSlat.y - w * 0.5 ) ) / w, near = clamp( 1.0 - w * 1.4, 0.0, 1.0 );
    diffuseColor.rgb *= ( 1.0 - 0.55 * line ) * ( 1.0 + near * ( 0.05 * fract( vSlat.y ) - 0.025 + 0.03 * ( fract( sin( row * 12.99 + floor( vSlat.x ) * 78.2 ) * 437.5 ) - 0.5 ) ) );
  }`);
  });
}
function sightScreens(blockers: Blocker[], kit: Kit): { mesh: THREE.Mesh; material: THREE.MeshStandardMaterial } {
  const g = new GeoBuilder(), c: RGB = [1, 1, 1];
  for (const s of SITE.sightScreens) {
    g.push(s.x, 0, s.z, s.yaw);
    kit.push(s.x, 0, s.z, s.yaw);
    const n = 3, pw = SCREEN.w / n, H = SCREEN.y1 - SCREEN.y0, rows = Math.round(H / 0.152), iron = kit.of('metal'), wood = kit.of('trim');
    for (let i = 0; i < n; i++) {
      const z = (i - 1) * pw, w = pw - 0.08;
      const e = w / 2 - 0.05, u = i * 2;
      g.quad([0.02, SCREEN.y0, z + e], [0.02, SCREEN.y0, z - e], [0.02, SCREEN.y1, z - e], [0.02, SCREEN.y1, z + e], c, [1, 0, 0], [u, 2, u + 0.9, 2, u + 0.9, 2 + rows, u, 2 + rows]);
      g.quad([-0.03, SCREEN.y0, z + e], [-0.03, SCREEN.y0, z - e], [-0.03, SCREEN.y1, z - e], [-0.03, SCREEN.y1, z + e], shade(c, 0.82), [-1, 0, 0], [u, 2, u + 0.9, 2, u + 0.9, 2 + rows, u, 2 + rows]);
      for (const e of [-1, 1]) g.box(0.01, (SCREEN.y0 + SCREEN.y1) / 2, z + e * (w / 2 - 0.03), 0.08, H + 0.08, 0.07, { color: c, bevel: 0.008 });
      for (const y of [SCREEN.y0 - 0.02, SCREEN.y1 + 0.02]) g.box(0.01, y, z, 0.085, 0.07, w, { color: c, bevel: 0.008 });
      // backing frame, raking struts and an axle with four iron wheels
      for (const e of [-0.42, 0.42]) {
        const zz = z + e * w;
        wood.box(-0.09, (SCREEN.y0 + SCREEN.y1) / 2 - 0.1, zz, 0.09, H + 0.3, 0.07, { color: PAINT.grey });
        wood.bar([-0.12, SCREEN.y1 - 0.6, zz], [-1.62, 0.5, zz], 0.06, 0.09, PAINT.grey);
        wood.bar([-0.12, 2.3, zz], [-1.02, 0.5, zz], 0.05, 0.08, PAINT.grey);
        wood.box(-0.62, 0.46, zz, 2.3, 0.12, 0.1, { color: shade(PAINT.grey, 0.8), bevel: 0.01 });
        for (const x of [0.36, -1.58]) {
          iron.push(x, 0.27, zz + 0.1, Math.PI / 2, 1, 0, 0);
          ring(iron, 0.27, 0.05, 20, PAINT.dark);
          iron.pop();
        }
      }
      for (const y of [1.5, 2.9, 4.3]) wood.box(-0.09, y, z, 0.05, 0.09, w - 0.2, { color: PAINT.grey });
      kit.of('metal').box(-1.5, 0.62, z, 0.3, 0.2, w * 0.6, { color: shade(PAINT.dark, 1.2), bevel: 0.02 });
    }
    g.pop();
    kit.pop();
    blockers.push({ x: s.x - Math.cos(s.yaw) * 0.6, z: s.z + Math.sin(s.yaw) * 0.6, hx: 1.3, hz: SCREEN.w / 2, yaw: s.yaw, y0: 0, y1: SCREEN.y1 });
  }
  const material = screenMaterial();
  return { mesh: g.mesh(material, 'sight-screens'), material };
}
/** Spoked wheel about the frame's x axis. */
export function ring(b: GeoBuilder, r: number, w: number, segs: number, col: RGB, spokes = 6): void {
  const at = (a: number, q: number, x: number): P3 => [x, Math.sin(a) * q, Math.cos(a) * q], h = w / 2, i = r * 0.84;
  for (let k = 0; k < segs; k++) {
    const a = (k / segs) * TAU, c = ((k + 1) / segs) * TAU, n = (t: number, s: number): P3 => [0, Math.sin(t) * s, Math.cos(t) * s];
    b.triN(at(a, r, -h), at(a, r, h), at(c, r, h), n(a, 1), n(a, 1), n(c, 1), col);
    b.triN(at(a, r, -h), at(c, r, h), at(c, r, -h), n(a, 1), n(c, 1), n(c, 1), col);
    b.quad(at(a, i, -h), at(c, i, -h), at(c, i, h), at(a, i, h), col, n((a + c) / 2, -1));
    b.quad(at(a, i, h), at(a, r, h), at(c, r, h), at(c, i, h), col, [1, 0, 0]);
    b.quad(at(a, i, -h), at(a, r, -h), at(c, r, -h), at(c, i, -h), col, [-1, 0, 0]);
  }
  for (let k = 0; k < spokes; k++) { const a = (k / spokes) * TAU; b.bar(at(a, r * 0.12, 0), at(a, i, 0), w * 0.35, w * 0.35, col, [1, 0, 0]); }
  b.push(0, 0, 0, 0, 1, 0, Math.PI / 2);
  b.cyl(0, -w * 0.9, w * 0.9, 0, r * 0.17, r * 0.17, 10, col);
  b.pop();
}

// --------------------------------------------------------------------------------------------------------------- terraces

/** Half-height steps let into the terraces where people climb, as angles within each terrace (share of its length). */
export const AISLES = [0.06, 0.5, 0.94] as const;
function terraces(kit: Kit): void {
  const wood = kit.of('timber'), rnd = mulberry32(0x77e);
  for (const t of TERRACES) {
    for (let k = 0; k < t.steps; k++) {
      const f = t.f0 + k * t.tread, y0 = k * t.rise;
      const [px, pz] = bankPoint(t.a0, f), [qx, qz] = bankPoint(t.a1, f), n = Math.max(3, Math.round(Math.hypot(qx - px, qz - pz) / 2.35));
      for (let i = 0; i < n; i++) {
        const a0 = t.a0 + ((t.a1 - t.a0) * i) / n, a1 = t.a0 + ((t.a1 - t.a0) * (i + 1)) / n, [x0, z0] = bankPoint(a0, f), [x1, z1] = bankPoint(a1, f);
        const L = Math.hypot(x1 - x0, z1 - z0), yaw = facing(-(z1 - z0), x1 - x0) + Math.PI;
        const tone = shade(PAINT.sleeper, 0.78 + rnd() * 0.4);
        kit.push((x0 + x1) / 2, 0, (z0 + z1) / 2, yaw);
        wood.box(0.03 + (rnd() - 0.5) * 0.02, y0 + t.board / 2 - 0.015, 0, 0.15, t.board + 0.03, L - 0.014, { color: tone, bevel: 0.016, roll: (rnd() - 0.5) * 0.03 });
        // iron pins hold every sleeper to the bank
        for (const e of [-0.36, 0.36]) kit.of('metal').box(0.112, y0 + t.board / 2, L * e, 0.014, t.board * 0.9, 0.045, { color: PAINT.rust });
        kit.pop();
      }
      // climbing steps
      for (const s of AISLES) {
        const a = t.a0 + (t.a1 - t.a0) * s, [x, z] = bankPoint(a, f - 0.31), [nx, nz] = ringNormal(a, FIELD.fence + f);
        wood.box(x, y0 - 0.03, z, 0.6, 0.36, 1.15, { yaw: facing(nx, nz), color: shade(PAINT.sleeper, 0.95 + rnd() * 0.15), bevel: 0.012, skip: ['ny'] });
      }
    }
    // dry-stone cheeks hold the ends
    for (const [a, s] of [[t.a0, -1], [t.a1, 1]] as const) {
      const stone = kit.of('schist'), n = 7, f0 = t.f0 - 0.25, f1 = 9.0;
      for (let i = 0; i < n; i++) {
        const fa = f0 + ((f1 - f0) * i) / n, fb = f0 + ((f1 - f0) * (i + 1)) / n, da = (s * 0.17) / 55;
        const [x0, z0] = bankPoint(a + da, fa), [x1, z1] = bankPoint(a + da, fb), yaw = facing(x1 - x0, z1 - z0), L = Math.hypot(x1 - x0, z1 - z0);
        const h = Math.min(t.steps * t.rise, Math.max(0, terraceHeight(t, fb + 0.2))) + 0.2;
        stone.box((x0 + x1) / 2, h / 2 - 0.2, (z0 + z1) / 2, L, h + 0.4, 0.36, { yaw, color: shade(PAINT.schist, 0.92 + rnd() * 0.12), skip: ['ny'] });
        kit.of('flag').box((x0 + x1) / 2, h + 0.03, (z0 + z1) / 2, L + 0.02, 0.07, 0.46, { yaw, color: PAINT.flag, bevel: 0.014 });
      }
    }
  }
}

export interface Boundary { group: THREE.Group; setDark(dark: boolean): void; blockers: Blocker[]; dispose(): void }

/** Builds the boundary; whatever can be merged with the rest of the ground goes into `kit`. */
export function buildBoundary(_ctx: WorldContext, kit: Kit, uv: (n: SignName) => readonly number[]): Boundary {
  const group = new THREE.Group(), blockers: Blocker[] = [], line = fenceLine();
  group.name = 'boundary';
  fence(kit, line, blockers);
  terraces(kit);
  cushions(kit, uv);
  const p = pickets(line), r = rope(), s = sightScreens(blockers, kit);
  group.add(p.near, p.far, r, s.mesh);
  const white = new THREE.Color(...PAINT.white), black = new THREE.Color('#14171a');
  const setDark = (dark: boolean): void => { s.material.color.copy(dark ? black : white); };
  setDark(false);
  return {
    group, blockers, setDark,
    dispose() { for (const m of [p.near, p.far, r, s.mesh]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } p.near.dispose(); },
  };
}
