// What people bring to a day at the cricket: rugs that follow the slope, folding chairs, chilly bins, flasks and baskets,
// umbrellas while the sun is high, a dog or two. One mesh for all of it, one for the umbrellas and one for the soft dark
// under everybody that sits them on the grass.
import * as THREE from 'three';
import { TAU, mulberry32 } from '../core/math.ts';
import { inject, patchMaterial } from '../core/shading.ts';
import { GeoBuilder, mixRgb, rgb, shade, type P3, type RGB } from './geo.ts';
import type { Person } from './crowd-people.ts';
import type { TimeOfDay } from './atmosphere.ts';
import { FIELD } from './site-plan.ts';
import { groundHeight, toRing } from './stadium-bank.ts';

export interface CrowdProps { group: THREE.Group; /** asked before each shadow map whether anything here can matter to it */ matters: (shadowCamera: THREE.Camera) => boolean; dress(t: TimeOfDay): void; dispose(): void }

const RUGS = ['#8c2f2b', '#2f4f3c', '#2b3f5e', '#b58a48', '#6d5a48', '#c9bda2', '#4c6a78', '#7a3f4a'].map((c) => rgb(c));
const CANVAS = ['#2f5a48', '#2b4468', '#a63d2f', '#d8c9a8', '#4a4d52', '#c98a3c', '#5f7f8c'].map((c) => rgb(c));
const LIDS = ['#e8e6df', '#e8e6df', '#3b6ea5', '#b5382c'].map((c) => rgb(c)), TUBS = ['#2f66a8', '#b5382c', '#dfe3e2', '#2f7a6a'].map((c) => rgb(c));
const METAL = rgb('#a9adb0'), DARK = rgb('#2b2d30'), CREAM = rgb('#efe6d2'), STEEL = rgb('#c4c8ca');

/** A builder that also remembers what its triangles are made of. */
class Pile {
  readonly b = new GeoBuilder(); readonly kind: number[] = [];
  /** 0 plain, 1 woven rug, 2 thin canvas, 3 wicker, 4 fur, 5 metal */
  as(k: number, make: (b: GeoBuilder) => void): void { make(this.b); const n = this.b.pos.length / 3; while (this.kind.length < n) this.kind.push(k); }
  geometry(name: string): THREE.BufferGeometry { const g = this.b.build(name); g.setAttribute('aStuff', new THREE.BufferAttribute(Uint8Array.from(this.kind), 1)); return g; }
}

/** Local place under a person: x to their left, z ahead. */
const at = (p: Person, x: number, z: number): [number, number] => [p.x + Math.cos(p.yaw) * x + Math.sin(p.yaw) * z, p.z - Math.sin(p.yaw) * x + Math.cos(p.yaw) * z];

function rug(pile: Pile, x: number, z: number, yaw: number, w: number, d: number, col: RGB, seed: number): void {
  const nx = Math.max(6, Math.round(w / 0.23)), nz = Math.max(6, Math.round(d / 0.23)), c = Math.cos(yaw), s = Math.sin(yaw), P: P3[][] = [];
  const wob = (u: number, v: number): number => 0.006 * Math.sin(u * 7.1 + seed) * Math.sin(v * 5.7 + seed * 2) + 0.005 * Math.sin((u + v) * 11 + seed * 3);
  for (let j = 0; j <= nz; j++) { const row: P3[] = []; for (let i = 0; i <= nx; i++) {
    const edge = 0.02 * Math.sin(j * 1.3 + seed) * (i === 0 || i === nx ? 1 : 0), u = (i / nx - 0.5) * w + edge, v = (j / nz - 0.5) * d + 0.02 * Math.sin(i * 1.1 + seed), X = x + c * u + s * v, Z = z - s * u + c * v;
    const rim = i === 0 || j === 0 || i === nx || j === nz;
    row.push([X, groundHeight(X, Z) + (rim ? 0.012 : 0.034) + wob(u, v), Z]);
  } P.push(row); }
  const N = (i: number, j: number): P3 => { const a = P[j][Math.max(0, i - 1)], b = P[j][Math.min(nx, i + 1)], e = P[Math.max(0, j - 1)][i], f = P[Math.min(nz, j + 1)][i], t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], q = [f[0] - e[0], f[1] - e[1], f[2] - e[2]], n = [q[1] * t[2] - q[2] * t[1], q[2] * t[0] - q[0] * t[2], q[0] * t[1] - q[1] * t[0]], l = Math.hypot(n[0], n[1], n[2]) || 1; return n[1] < 0 ? [-n[0] / l, -n[1] / l, -n[2] / l] : [n[0] / l, n[1] / l, n[2] / l]; };
  pile.as(1, (b) => { for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const uv = (a: number, e: number): [number, number] => [(a / nx) * w, (e / nz) * d], A = uv(i, j), B = uv(i + 1, j), C = uv(i + 1, j + 1), D = uv(i, j + 1);
    b.triN(P[j][i], P[j + 1][i], P[j + 1][i + 1], N(i, j), N(i, j + 1), N(i + 1, j + 1), col, [...A, ...D, ...C]); b.triN(P[j][i], P[j + 1][i + 1], P[j][i + 1], N(i, j), N(i + 1, j + 1), N(i + 1, j), col, [...A, ...C, ...B]);
  } });
}

function chair(pile: Pile, p: Person, col: RGB): void {
  const lie = p.posture === 'lounge' ? 1 : 0, h = 0.455;
  // drawn up close behind the sitter's back
  pile.b.push(...((q) => [q[0], p.y, q[1]] as const)(at(p, 0, 0.055)), p.yaw);
  pile.as(5, (b) => {
    const r = 0.0095, W = 0.265, back = -0.2, front = 0.24, top: number = 0.92, lean = 0.1 + lie * 0.17;
    for (const s of [-1, 1]) {
      b.beam([s * W, 0.01, front], [-s * W * 0.96, h - 0.015, front - 0.02], r, 4, METAL); b.beam([s * W, 0.01, back], [-s * W * 0.96, h - 0.015, back + 0.02], r, 4, METAL);
      b.beam([s * W, h - 0.015, front], [s * W, h - 0.015, back], r, 4, METAL); b.beam([s * W, 0.012, front + 0.02], [s * W, 0.012, back - 0.03], r * 1.1, 4, METAL);
      b.beam([s * W, h - 0.03, back], [s * W * 1.03, top, back - lean], r, 4, METAL); b.beam([s * W * 1.02, 0.02, front], [s * (W + 0.03), 0.655, front - 0.03], r, 4, METAL);
      b.box(s * (W + 0.03), 0.665, 0.0, 0.05, 0.018, 0.46, { color: DARK });
    }
  });
  pile.as(2, (b) => {
    const W = 0.262, n = 4, m = 3, seat = (i: number, j: number): P3 => { const u = (i / n) * 2 - 1, v = j / m; return [u * W, h - 0.036 * (1 - u * u) - 0.01, -0.2 + v * 0.45]; }, rest = (i: number, j: number): P3 => { const u = (i / n) * 2 - 1, v = j / m, y = 0.55 + v * 0.37; return [u * W * 1.02, y, -0.2 - (0.1 + lie * 0.17) * ((y - h) / 0.46) - 0.04 * (1 - u * u)]; };
    for (const f of [seat, rest]) for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) b.quad(f(i, j), f(i, j + 1), f(i + 1, j + 1), f(i + 1, j), col, f === seat ? [0, 1, 0] : [0, 0, 1]);
  });
  pile.b.pop();
}
function chillyBin(pile: Pile, x: number, y: number, z: number, yaw: number, tub: RGB, lid: RGB): void {
  pile.b.push(x, y, z, yaw);
  pile.as(0, (b) => { b.box(0, 0.16, 0, 0.5, 0.3, 0.3, { color: tub, bevel: 0.02 }); b.box(0, 0.342, 0, 0.53, 0.07, 0.33, { color: lid, bevel: 0.02 }); b.tube([[-0.262, 0.27, 0], [-0.262, 0.42, 0], [0.262, 0.42, 0], [0.262, 0.27, 0]], 0.011, 6, lid); });
  pile.b.pop();
}
function flask(pile: Pile, x: number, y: number, z: number, col: RGB): void {
  pile.as(5, (b) => { b.lathe(x, y, z, [[0, 0], [0.04, 0.0], [0.042, 0.015], [0.042, 0.2], [0.032, 0.225], [0.032, 0.232]], 12, (i) => (i > 2 ? STEEL : col)); b.lathe(x, y, z, [[0.034, 0.23], [0.034, 0.285], [0.028, 0.295], [0, 0.296]], 12, STEEL); });
}
function basket(pile: Pile, x: number, y: number, z: number, yaw: number): void {
  const w = rgb('#a77b45'); pile.b.push(x, y, z, yaw);
  pile.as(3, (b) => { b.box(0, 0.12, 0, 0.44, 0.22, 0.3, { color: w, bevel: 0.03 }); b.box(0, 0.24, 0, 0.46, 0.035, 0.32, { color: shade(w, 0.85), bevel: 0.012 }); b.tube([[-0.2, 0.22, 0], [-0.17, 0.36, 0], [0, 0.42, 0], [0.17, 0.36, 0], [0.2, 0.22, 0]], 0.012, 6, shade(w, 0.75)); });
  pile.b.pop();
}
function lunch(pile: Pile, x: number, y: number, z: number, r: () => number): void {
  pile.as(0, (b) => { b.lathe(x, y, z, [[0, 0.006], [0.07, 0.006], [0.105, 0.02], [0.1, 0.022], [0.07, 0.012], [0, 0.012]], 14, rgb('#f1eee6')); for (let i = 0; i < 3; i++) b.box(x + (r() - 0.5) * 0.08, y + 0.03, z + (r() - 0.5) * 0.08, 0.07, 0.035, 0.06, { color: mixRgb(rgb('#d9b27a'), rgb('#efe0bf'), r()), yaw: r() * 6, bevel: 0.01 }); const bx = x + 0.2, bz = z + 0.06; b.lathe(bx, y, bz, [[0, 0], [0.034, 0], [0.036, 0.02], [0.036, 0.15], [0.014, 0.2], [0.014, 0.245], [0, 0.246]], 10, (i) => (i > 3 ? rgb('#d8d2c0') : rgb(r() < 0.5 ? '#5a3a16' : '#35563a'))); });
}
function umbrella(pile: Pile, x: number, z: number, yaw: number, a: RGB, bb: RGB, tilt: number): void {
  const R = 1.16, H = 0.4, T = 2.62, y0 = groundHeight(x, z), n = 8;
  pile.b.push(x, y0, z, yaw, 1, tilt);
  pile.as(5, (b) => { b.beam([0, -0.1, 0], [0, T + 0.02, 0], 0.016, 7, rgb('#d8d4c8')); b.sphere(0, T + 0.04, 0, 0.025, 0.035, 0.025, 8, 6, a); });
  pile.as(2, (b) => {
    const up = (p: P3): P3 => { const l = Math.hypot(p[0], p[1] - T + 1.11, p[2]); return [p[0] / l, (p[1] - T + 1.11) / l, p[2] / l]; }, m = 5, pt = (i: number, j: number, k: number): P3 => { const v = j / m, w = (i + k / 3) / n * TAU, sag = 1 - 0.055 * v * Math.sin((k / 3) * Math.PI), r = R * Math.sin(v * 1.35) / Math.sin(1.35) * sag; return [Math.cos(w) * r, T - H * (1 - Math.cos(v * 1.35)) / (1 - Math.cos(1.35)), Math.sin(w) * r]; };
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) for (let k = 0; k < 3; k++) { const c = i % 2 ? a : bb, A = pt(i, j, k), B = pt(i, j, k + 1), C = pt(i, j + 1, k + 1), D = pt(i, j + 1, k), nA = up(A), nB = up(B), nC = up(C), nD = up(D); b.triN(A, C, D, nA, nC, nD, c); if (j) b.triN(A, B, C, nA, nB, nC, c); }
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const A = pt(i, m, k), B = pt(i, m, k + 1), d = 0.09; b.quad(A, B, [B[0], B[1] - d, B[2]], [A[0], A[1] - d, A[2]], i % 2 ? a : bb, [A[0], 0, A[2]]); }
  });
  pile.b.pop();
}
/** A dog that sits up or lies with its chin raised, built from rounded lengths of body. */
function dog(pile: Pile, x: number, z: number, yaw: number, sits: boolean, coat: RGB, bib: RGB, k: number): void {
  pile.b.push(x, groundHeight(x, z) + 0.02, z, yaw, k);
  const oval = (r: readonly number[]) => (t: number): number => { const f = t * (r.length - 1), i = Math.min(r.length - 2, Math.floor(f)); return r[i] + (r[i + 1] - r[i]) * (f - i); };
  pile.as(4, (b) => {
    const Y = sits ? 0 : -0.24, spine: P3[] = sits ? [[0, 0.07, -0.2], [0, 0.12, -0.2], [0, 0.2, -0.15], [0, 0.3, -0.07], [0, 0.4, 0.02], [0, 0.48, 0.07], [0, 0.56, 0.1], [0, 0.62, 0.13]] : [[0, 0.1, -0.4], [0, 0.13, -0.36], [0, 0.14, -0.26], [0, 0.145, -0.1], [0, 0.16, 0.05], [0, 0.22, 0.14], [0, 0.31, 0.19], [0, 0.385, 0.22]];
    b.tube(spine, oval(sits ? [0.05, 0.12, 0.135, 0.125, 0.12, 0.1, 0.075, 0.066] : [0.04, 0.1, 0.12, 0.125, 0.12, 0.1, 0.075, 0.066]), 10, coat);
    const hz = sits ? 0.16 : 0.25; b.push(0, Y, hz - 0.16);
    b.sphere(0, 0.655, 0.165, 0.076, 0.072, 0.085, 11, 7, coat); b.tube([[0, 0.645, 0.2], [0, 0.635, 0.26], [0, 0.63, 0.31], [0, 0.63, 0.325]], oval([0.05, 0.038, 0.028, 0.012]), 7, bib); b.sphere(0, 0.642, 0.326, 0.013, 0.011, 0.01, 7, 5, [0.01, 0.01, 0.012]);
    for (const s of [-1, 1]) { b.sphere(s * 0.034, 0.675, 0.236, 0.009, 0.009, 0.007, 7, 5, [0.012, 0.008, 0.006]); b.tube([[s * 0.05, 0.7, 0.14], [s * 0.078, 0.725, 0.135], [s * 0.1, 0.69, 0.15], [s * 0.102, 0.65, 0.165]], oval([0.03, 0.028, 0.02, 0.006]), 7, shade(coat, 0.8)); }
    b.pop();
    b.sphere(0, sits ? 0.36 : 0.15, sits ? 0.085 : 0.12, 0.075, sits ? 0.13 : 0.08, 0.07, 9, 6, bib);
    for (const s of [-1, 1]) {
      if (sits) { b.tube([[s * 0.06, 0.38, 0.05], [s * 0.066, 0.2, 0.09], [s * 0.066, 0.03, 0.1]], oval([0.05, 0.032, 0.026]), 6, coat); b.sphere(s * 0.066, 0.025, 0.125, 0.03, 0.025, 0.045, 7, 4, bib); b.sphere(s * 0.105, 0.11, -0.08, 0.06, 0.1, 0.12, 8, 6, coat); b.sphere(s * 0.11, 0.025, 0.02, 0.03, 0.025, 0.07, 7, 4, coat); }
      else { b.tube([[s * 0.075, 0.1, 0.1], [s * 0.085, 0.04, 0.16], [s * 0.08, 0.03, 0.34]], oval([0.05, 0.034, 0.026]), 6, coat); b.sphere(s * 0.08, 0.028, 0.35, 0.029, 0.026, 0.042, 7, 4, bib); b.sphere(s * 0.105, 0.1, -0.24, 0.055, 0.085, 0.12, 8, 6, coat); b.sphere(s * 0.13, 0.026, -0.1, 0.028, 0.025, 0.08, 7, 4, coat); }
    }
    b.tube(sits ? [[0, 0.06, -0.27], [0.06, 0.035, -0.38], [0.16, 0.035, -0.44], [0.24, 0.04, -0.42]] : [[0, 0.1, -0.44], [0.08, 0.05, -0.52], [0.2, 0.04, -0.52], [0.28, 0.045, -0.46]], oval([0.03, 0.036, 0.034, 0.01]), 6, coat);
  });
  pile.b.pop();
}

const PAINT = /* glsl */`
flat varying float vStuff; varying vec2 vPlace;
float cpBand( float x, float share ) { float w = max( fwidth( x ), 1e-4 ); return mix( clamp( ( share * 0.5 - abs( fract( x ) - 0.5 ) ) / w + 0.5, 0.0, 1.0 ), share, smoothstep( 0.35, 0.9, w ) ); }
vec3 cpRug( vec3 c, vec2 m ) {
  float a = cpBand( m.x / 0.24, 0.45 ), b = cpBand( m.y / 0.24, 0.45 ), t = max( cpBand( m.x / 0.24 + 0.5, 0.05 ), cpBand( m.y / 0.24 + 0.5, 0.05 ) );
  vec3 d = mix( c, c * 0.32 + 0.01, 0.5 * ( a + b ) );
  return mix( d, vec3( 0.78, 0.7, 0.52 ), t * 0.55 ) * ( 0.92 + 0.12 * cpBand( ( m.x + m.y ) / 0.008, 0.5 ) );
}`;
function stuffMaterial(name: string): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }); m.name = name;
  return patchMaterial(m, 'crowd-things', (sh) => {
    sh.vertexShader = inject(inject(sh.vertexShader, '#include <common>', 'attribute float aStuff; flat varying float vStuff; varying vec2 vPlace;'), '#include <begin_vertex>', '  vStuff = aStuff; vPlace = uv;');
    let f = inject(sh.fragmentShader, '#include <common>', PAINT);
    f = inject(f, '#include <color_fragment>', /* glsl */`
  int stuff = int( vStuff + 0.5 );
  if ( stuff == 1 ) diffuseColor.rgb = cpRug( diffuseColor.rgb, vPlace );
  if ( stuff == 3 ) diffuseColor.rgb *= 0.55 + 0.6 * cpBand( vPlace.x * 14.0, 0.6 ) * cpBand( vPlace.y * 9.0, 0.7 );`);
    f = inject(f, '#include <roughnessmap_fragment>', '  float roughnessFactor = stuff == 5 ? 0.38 : stuff == 0 ? 0.42 : stuff == 4 ? 0.72 : 0.9;', 'replace');
    f = inject(f, '#include <metalnessmap_fragment>', '  float metalnessFactor = stuff == 5 ? 0.6 : 0.0;', 'replace');
    // sun comes through taut canvas
    sh.fragmentShader = inject(f, '#include <lights_fragment_end>', /* glsl */`
  #if NUM_DIR_LIGHTS > 0
  if ( stuff == 2 ) reflectedLight.directDiffuse += diffuseColor.rgb * mix( vec3( 1.0 ), diffuseColor.rgb, 0.4 ) * directionalLights[ 0 ].color * max( dot( - normal, directionalLights[ 0 ].direction ), 0.0 ) * 0.13;
  #endif`);
  });
}

/** The dark where bodies and things meet the ground: too small for a shadow map, and there even without sun. */
function contactShade(spots: readonly [x: number, y: number, z: number, yaw: number, w: number, d: number, fall: number, dark: number][]): { mesh: THREE.Mesh; material: THREE.Material } {
  const pos: number[] = [], uv: number[] = [], dark: number[] = [], idx: number[] = [];
  for (const [x, y, z, yaw, w, d, fall, k] of spots) {
    const c = Math.cos(yaw), s = Math.sin(yaw), o = pos.length / 3;
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const lx = u * w, lz = v * d; pos.push(x + c * lx + s * lz, y - fall * lz, z - s * lx + c * lz); uv.push(u, v); dark.push(k); }
    idx.push(o, o + 2, o + 1, o, o + 3, o + 2);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('aDark', new THREE.Float32BufferAttribute(dark, 1)); g.setIndex(idx);
  const m = new THREE.MeshBasicMaterial({ color: 0x050604, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }); m.name = 'crowd-contact';
  patchMaterial(m, 'crowd-contact', (sh) => {
    sh.vertexShader = inject(inject(sh.vertexShader, '#include <common>', 'attribute float aDark; varying float vDark; varying vec2 vSpot;'), '#include <begin_vertex>', '  vDark = aDark; vSpot = uv;');
    sh.fragmentShader = inject(inject(sh.fragmentShader, '#include <common>', 'varying float vDark; varying vec2 vSpot;'), '#include <color_fragment>', '  float away = 1.0 - clamp( length( vSpot ), 0.0, 1.0 ); diffuseColor.a = vDark * away * away * ( 3.0 - 2.0 * away );');
  });
  const mesh = new THREE.Mesh(g, m); mesh.name = 'crowd-contact'; mesh.renderOrder = 1; mesh.matrixAutoUpdate = false;
  return { mesh, material: m };
}

export function crowdProps(people: readonly Person[], rich: boolean, share: number): CrowdProps {
  const r = mulberry32(0x9106), pick = <T>(l: readonly T[]): T => l[Math.floor(r() * l.length)], things = new Pile(), shades = new Pile(), spots: [number, number, number, number, number, number, number, number][] = [], ring = { a: 0, out: 0 }, group = new THREE.Group();
  group.name = 'crowd-things';
  const groups = new Map<number, Person[]>(); for (const p of people) { const g = groups.get(p.group); if (g) g.push(p); else groups.set(p.group, [p]); }
  let dogs = 0;
  // rugs lie flat and cast nothing: they go at the end of the list, where the shadow pass stops before them
  const flat: (() => void)[] = [];
  for (const g of groups.values()) {
    const kind = g[0].seat, mid = g[g.length >> 1], n = g.length;
    if (kind === 'chair') for (const p of g) chair(things, p, pick(CANVAS));
    if (kind !== 'bank' && kind !== 'chair') continue;
    // rugs are spread for the whole party, square to their view
    let lo = 9, hi = -9;
    for (const p of g) { const dx = p.x - mid.x, dz = p.z - mid.z, l = Math.cos(mid.yaw) * dx - Math.sin(mid.yaw) * dz; lo = Math.min(lo, l); hi = Math.max(hi, l); }
    const f = toRing(mid.x, mid.z, ring).out - FIELD.fence, slopeAt = (x: number, z: number): number => groundHeight(x, z);
    if (kind === 'bank' && r() < 0.86) {
      const col = pick(RUGS); let from = lo - 0.42;
      while (from < hi + 0.2) { const w = Math.min(2.1, hi + 0.42 - from), m = from + w / 2, [x, z] = at(mid, m, 0.32); if (w > 0.7) { const yaw = mid.yaw + (r() - 0.5) * 0.12, d = 1.42 + r() * 0.16, c = from > lo ? pick(RUGS) : col, seed = r() * 9; flat.push(() => rug(things, x, z, yaw, w, d, c, seed)); } from += w + 0.04; }
    }
    if (!rich && r() > 0.3) continue;
    if (r() > share) continue;
    const end = r() < 0.5 ? lo - 0.66 : hi + 0.66, put = (x: number, z: number): [number, number, number] => { const [X, Z] = at(mid, x, z); return [X, slopeAt(X, Z), Z]; };
    const crowded = (x: number, z: number, m = 0.42): boolean => people.some((p) => p.group !== mid.group && Math.hypot(p.x - x, p.z - z) < m + 0.15);
    if (r() < 0.42) { const [x, y, z] = put(end, 0.1); if (!crowded(x, z)) { chillyBin(things, x, y + 0.01, z, mid.yaw + (r() - 0.5) * 0.7, pick(TUBS), pick(LIDS)); spots.push([x, y + 0.02, z, mid.yaw, 0.42, 0.32, 0, 0.6]); } } else if (r() < 0.4) { const [x, y, z] = put(end, 0.05); if (!crowded(x, z)) { basket(things, x, y + 0.01, z, mid.yaw + (r() - 0.5)); spots.push([x, y + 0.02, z, mid.yaw, 0.36, 0.28, 0, 0.6]); } }
    if (r() < 0.5) { const [x, y, z] = put(lo + (hi - lo) * r() + 0.3, kind === 'bank' ? 0.2 : 0.55); flask(things, x, y + (kind === 'bank' ? 0.035 : 0.005), z, pick([rgb('#2f5a48'), rgb('#7a2f2b'), rgb('#33475f'), DARK])); }
    if (kind === 'bank' && n > 1 && r() < 0.6) { const [x, y, z] = put((lo + hi) / 2 + (r() - 0.5) * 0.3, 0.72 + r() * 0.16); lunch(things, x, y + 0.036, z, r); }
    if (rich && ((kind === 'chair' && r() < 0.34) || (kind === 'bank' && f > 6.2 && r() < 0.5))) { const [x, , z] = put((lo + hi) / 2 + (r() - 0.5) * 0.4, -0.72); if (!crowded(x, z, 0.5)) { const c = pick(CANVAS); umbrella(shades, x, z, mid.yaw + r() * 0.8, c, CREAM, 0.1 + r() * 0.1); } }
    if (rich && dogs < (share < 1 ? 2 : 4) && kind === 'bank' && f < 6 && r() < 0.09) { const [x, , z] = put(end + (end > 0 ? 0.1 : -0.1), 0.35); if (!crowded(x, z, 0.7)) { dog(things, x, z, mid.yaw + (r() - 0.5) * 0.9, r() < 0.55, ...pick([[rgb('#1d1a18'), rgb('#e9e4da')], [rgb('#b07b42'), rgb('#dcb887')], [rgb('#5a3a22'), rgb('#6a4629')]] as [RGB, RGB][]), 0.95 + r() * 0.2); spots.push([x, groundHeight(x, z) + 0.03, z, mid.yaw, 0.3, 0.45, 0.36, 0.6]); dogs++; } }
  }
  for (const p of people) {
    if (p.walk || p.posture === 'ride') continue;
    const k = p.scale * (p.child ? 0.75 : 1), grass = p.posture === 'knees' || p.posture === 'cross' || p.posture === 'back', fall = grass ? 0.36 + p.shear : 0;
    const spot = (x: number, z: number, w: number, d: number, a: number, up = 0.016): void => { const [X, Z] = at(p, x, z); spots.push([X, p.y - fall * z + up, Z, p.yaw, w, d, fall, a]); };
    if (grass) { spot(0, 0.08 * k, 0.36 * k, 0.4 * k, 0.72, 0.05); spot(0, (p.posture === 'back' ? 0.62 : p.posture === 'cross' ? 0.26 : 0.48) * k, 0.3 * k, 0.26 * k, 0.55, 0.05); } else if (p.posture === 'step') { spot(0, 0.42 * k, 0.3 * k, 0.24 * k, 0.6); } else if (p.seat === 'chair') { spot(0, 0.02, 0.42, 0.42, 0.4); spot(0, 0.46 * k, 0.28 * k, 0.22 * k, 0.55); } else if (p.seat === null) { spot(0, p.posture === 'lean' ? -0.1 : 0.03, 0.3 * k, 0.27 * k, 0.68); }
  }
  const casts = things.kind.length;
  for (const f of flat) f();
  const stuff = stuffMaterial('crowd-things'), main = new THREE.Mesh(things.geometry('crowd-things'), stuff), up = new THREE.Mesh(shades.geometry('crowd-umbrellas'), stuff), shade0 = contactShade(spots);
  for (const m of [main, up]) { m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; m.name = m.geometry.name; }
  if (things.kind.length) group.add(main); if (shades.kind.length) group.add(up); group.add(shade0.mesh);
  const out: CrowdProps = {
    group, matters: () => true,
    dress(t) { up.visible = t === 'midday' || t === 'golden' || t === 'morning'; },
    dispose() { main.geometry.dispose(); up.geometry.dispose(); shade0.mesh.geometry.dispose(); shade0.material.dispose(); stuff.dispose(); },
  };
  main.onBeforeShadow = (_r, _o, _c, shadowCamera) => { main.geometry.setDrawRange(0, out.matters(shadowCamera) ? casts : 0); };
  main.onBeforeRender = () => { main.geometry.setDrawRange(0, Infinity); };
  up.onBeforeShadow = (_r, _o, _c, shadowCamera) => { up.geometry.setDrawRange(0, out.matters(shadowCamera) ? Infinity : 0); };
  up.onBeforeRender = () => { up.geometry.setDrawRange(0, Infinity); };
  return out;
}
