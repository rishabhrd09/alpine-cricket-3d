// Grass the mower cannot reach: along the pickets, at the foot of walls and sleepers, round the masts, and thicker where
// the back of the bank runs out into the meadow. It is what makes a fence stand in the ground instead of on it.
// Instanced in sectors round the oval; only the sectors near the eye are drawn.
import * as THREE from 'three';
import { ATMO_GLSL, inject, patchMaterial } from '../core/shading.ts';
import { DEG, TAU, mulberry32 } from '../core/math.ts';
import type { QualityName } from '../core/quality.ts';
import { BANK_REACH, PAVILION, STAND, TERRACES, bankPoint, fromPavilion, groundHeight, pathOffset, standFrame, terraceAt, toRing, turfReach } from './stadium-bank.ts';
import { GATES } from './stadium-boundary.ts';
import { FIELD, SITE } from './site-plan.ts';
import { landHeight } from './terrain-height.ts';

const SHARE: Record<QualityName, number> = { low: 0, medium: 0.5, high: 1, ultra: 1.5 }, SECTORS = 14, REACH = 34;

/** Seven curved leaves fanned out from one root; unit height. */
function tuft(): THREE.BufferGeometry {
  const rnd = mulberry32(0x9a55), pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + rnd() * 0.7, h = 0.55 + rnd() * 0.45, out = 0.16 + rnd() * 0.5, w = 0.035 + rnd() * 0.025, cx = Math.cos(a), cz = Math.sin(a), r0 = rnd() * 0.12, base = pos.length / 3;
    for (const [t, k] of [[0, 1], [0.55, 0.85], [1, 0]] as const) for (const s of k ? [-1, 1] : [0]) {
      const r = r0 + out * t * t, y = h * (t - 0.12 * t * t);
      pos.push(cx * r - cz * s * w * k, y, cz * r + cx * s * w * k);
      nor.push(cx * 0.35, 0.93, cz * 0.35);
      const g = 0.34 + 0.76 * t;
      col.push(g, g, g);
    }
    idx.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

export interface Tufts { group: THREE.Group; update(camera: THREE.Camera): void; dispose(): void }
export function growTufts(quality: QualityName): Tufts {
  const group = new THREE.Group(), share = SHARE[quality], rnd = mulberry32(0x7f7), sector: [number, number, number, number, number][][] = Array.from({ length: SECTORS }, () => []), ring = { a: 0, out: 0 };
  group.name = 'tufts';
  if (!share) return { group, update() {}, dispose() {} };
  const plant = (x: number, z: number, h: number, dry: number, y = groundHeight(x, z)): void => {
    toRing(x, z, ring);
    sector[Math.floor((((ring.a / TAU) % 1) + 1) * SECTORS) % SECTORS].push([x, y - 0.012, z, h * (0.7 + rnd() * 0.6), dry]);
  };
  const some = (n: number, f: (t: number) => void): void => { const m = Math.round(n * share); for (let i = 0; i < m; i++) f((i + rnd()) / m); };
  const atGate = (deg: number, m: number): boolean => GATES.some((g) => Math.abs(((deg - g.deg + 540) % 360) - 180) * 1.02 < g.w / 2 + m);
  // both sides of the pickets
  for (const side of [-0.07, 0.12]) some(1500, (t) => { if (atGate(t * 360, 0)) return; const [x, z] = bankPoint(t * TAU, side + (rnd() - 0.5) * 0.09); plant(x, z, side < 0 ? 0.075 : 0.12, 0.15 + rnd() * 0.3, 0); });
  // sleepers of the terraces, and the crest behind the last one
  for (const t of TERRACES) for (let k = 0; k <= t.steps; k++) some(70, (s) => { const [x, z] = bankPoint(t.a0 + (t.a1 - t.a0) * s, k < t.steps ? t.f0 + k * t.tread - 0.1 : 8.4 + rnd()); plant(x, z, 0.085, 0.25 + rnd() * 0.3); });
  // foot of the pavilion and of the stand
  const wallFoot = (a: readonly [number, number], b: readonly [number, number], to: (x: number, z: number) => [number, number]): void => some(Math.hypot(b[0] - a[0], b[1] - a[1]) * 7, (t) => { const [x, z] = to(a[0] + (b[0] - a[0]) * t + (rnd() - 0.5) * 0.06, a[1] + (b[1] - a[1]) * t + (rnd() - 0.5) * 0.06); plant(x, z, 0.11, 0.2 + rnd() * 0.2); });
  const P = PAVILION, e = 0.12;
  for (const s of [-1, 1]) {
    wallFoot([P.deck - 0.1, s * 3.2], [P.deck - 0.1, s * P.inner], fromPavilion); wallFoot([P.wingFront + e, s * P.inner], [P.wingFront + e, s * P.outer], fromPavilion);
    wallFoot([P.wingFront, s * (P.outer + e)], [P.back, s * (P.outer + e)], fromPavilion);
  }
  wallFoot([P.back - e, -P.outer], [P.back - e, P.outer], fromPavilion);
  const f = standFrame(), stand = (lx: number, lz: number): [number, number] => [f.x + lx * Math.cos(f.yaw) + lz * Math.sin(f.yaw), f.z - lx * Math.sin(f.yaw) + lz * Math.cos(f.yaw)], back = -(STAND.front + STAND.depth) - 0.1;
  for (const s of [-1, 1]) wallFoot([-STAND.front, s * (STAND.half + 0.14)], [back, s * (STAND.half + 0.14)], stand);
  wallFoot([back, -STAND.half], [back, STAND.half], stand);
  for (const [a, b] of [[-9.6, -4], [-2.6, 2.6], [4, 9.6]] as const) wallFoot([-STAND.front + 0.2, a], [-STAND.front + 0.2, b], stand);
  // masts, scoreboard plinth, legs of the screen
  for (const m of SITE.masts) some(46, (t) => { const x = m.x + Math.cos(t * TAU) * 1.2, z = m.z + Math.sin(t * TAU) * 1.2; plant(x, z, 0.15, 0.25, landHeight(x, z)); });
  const sb = SITE.scoreboard, board = (lx: number, lz: number): [number, number] => [sb.x + lx * Math.cos(sb.yaw) + lz * Math.sin(sb.yaw), sb.z - lx * Math.sin(sb.yaw) + lz * Math.cos(sb.yaw)];
  wallFoot([0.2, -5.5], [0.2, 5.5], board); for (const s of [-1, 1]) wallFoot([0, s * 5.55], [-1.7, s * 5.55], board);
  // loose clumps over the slope, then the ragged rim where the meadow takes over
  some(1500, () => {
    const a = rnd() * TAU, d = 2.2 + rnd() * 9.6, [x, z] = bankPoint(a, d), off = Math.abs(((a / DEG - STAND.deg + 540) % 360) - 180);
    if (terraceAt(a) || Math.abs(pathOffset(x, z)) < 1.8 || off < 10 || (Math.abs(z) < 8 && d < 6.4)) return;
    for (let i = 0; i < 2; i++) plant(x + (rnd() - 0.5) * 0.3, z + (rnd() - 0.5) * 0.3, 0.075, 0.2 + rnd() * 0.5);
  });
  some(2600, (t) => {
    const a = t * TAU, r = turfReach(a), d = r - 3.2 + rnd() * 3.7, [x, z] = bankPoint(a, d);
    // in drifts, never as a fringe of even depth
    if (r > BANK_REACH + 6 || Math.abs(pathOffset(x, z)) < 1.5 || Math.sin(a * 83 + d) + Math.sin(a * 31 + d * 0.6 + 1) + rnd() * 1.6 < 1.1) return;
    plant(x, z, 0.12 + rnd() * 0.05, 0.05 + rnd() * 0.2);
  });

  const geometry = tuft(), material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
  material.name = 'tufts';
  patchMaterial(material, 'tufts', (sh) => {
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', ATMO_GLSL);
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', /* glsl */`
  {
    vec3 root = instanceMatrix[ 3 ].xyz;
    // the far ones shrink away before their sector is dropped
    transformed *= 1.0 - smoothstep( ${(REACH - 9).toFixed(1)}, ${REACH.toFixed(1)}, distance( root.xz, cameraPosition.xz ) );
    float sway = ( sin( acTime * 2.3 + root.x * 0.9 + root.z * 1.3 ) + 0.5 * sin( acTime * 5.1 + root.x * 3.1 ) ) * 0.05 + 0.10;
    transformed.xz += ( transpose( mat3( instanceMatrix ) ) * vec3( acWind.x, 0.0, acWind.y ) ).xz / dot( instanceMatrix[ 0 ].xyz, instanceMatrix[ 0 ].xyz ) * sway * acWind.z * position.y * position.y * length( instanceMatrix[ 1 ].xyz );
  }`);
    // a leaf is lit through as much as from the front, whichever way it is turned
    sh.fragmentShader = inject(sh.fragmentShader, '#include <normal_fragment_begin>', '  normal = normalize( mix( vNormal, ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz, 0.55 ) );');
  });
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s3 = new THREE.Vector3(), c = new THREE.Color(), parts: THREE.InstancedMesh[] = [];
  for (const list of sector) {
    if (!list.length) continue;
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    list.forEach(([x, y, z, h, dry], i) => {
      mesh.setMatrixAt(i, m4.compose(p.set(x, y, z), q.setFromAxisAngle(up, rnd() * TAU), s3.set(h * 0.95, h, h * 0.95)));
      const v = 0.85 + rnd() * 0.35;
      mesh.setColorAt(i, c.setRGB((0.082 + 0.1 * dry) * v, (0.168 + 0.01 * dry) * v, (0.034 + 0.034 * dry) * v));
    });
    mesh.name = 'tufts';
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    parts.push(mesh);
    group.add(mesh);
  }
  const eye = new THREE.Vector3();
  return {
    group,
    update(camera) { eye.setFromMatrixPosition(camera.matrixWorld); for (const m of parts) m.visible = eye.distanceTo(m.boundingSphere!.center) < m.boundingSphere!.radius + REACH; },
    dispose() { for (const m of parts) m.dispose(); geometry.dispose(); material.dispose(); },
  };
}
