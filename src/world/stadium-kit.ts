// Everything built at the ground is gathered here by material, so a whole pavilion comes out as a handful of draw calls.
// A kit is a set of geometry builders that share one frame of reference.
import * as THREE from 'three';
import { ATMO_GLSL, inject, patchMaterial } from '../core/shading.ts';
import { GeoBuilder, rgb, type RGB } from './geo.ts';
import { glass, surface, type SurfaceKind, type SurfaceOpts } from './materials.ts';
import { sheltered } from './stadium-shelter.ts';
import type { SignAtlas, SignName } from './stadium-signs.ts';

export type Stuff = 'board' | 'trim' | 'roof' | 'schist' | 'timber' | 'metal' | 'canvas' | 'flag' | 'glass' | 'clear' | 'print' | 'room';

/** Paints used round the ground. */
export const PAINT = {
  cream: rgb('#eee0c0'), white: rgb('#f5f0e4'), green: rgb('#23402f'), sage: rgb('#5d7361'), red: rgb('#8c2f26'), iron: rgb('#73463b'), ink: rgb('#15191b'),
  grey: rgb('#8d918f'), dark: rgb('#2b3032'), galv: rgb('#a9b0b2'), oak: rgb('#8d7455'), sleeper: rgb('#8b7c64'), deck: rgb('#9a8567'), rust: rgb('#7c4d33'),
  schist: rgb('#8b867b'), flag: rgb('#9a958a'), navy: rgb('#1f2f47'), gold: rgb('#c79a3c'), canvas: rgb('#dcd6c4'), stripe: rgb('#2f5d50'), rubber: rgb('#1b1c1d'), brass: rgb('#b08a45'),
  soffit: rgb('#e6dcc6'),
} as const;

/** Rooms seen through clear glass: dim by day, lamplit in the evening. Shares the sign atlas for boards and pictures. */
function roomMaterial(map: THREE.Texture): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.7 });
  m.name = 'stadium-room';
  patchMaterial(m, 'stadium-room', (sh) => {
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', ATMO_GLSL);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <opaque_fragment>', /* glsl */`
  outgoingLight = outgoingLight * 0.42 + diffuseColor.rgb * vec3( 1.0, 0.71, 0.42 ) * ( 0.05 + 1.15 * acWindows );`, 'before');
  });
  return m;
}
/** Panes one can see through: only what they mirror is drawn over the room behind. */
function clearGlass(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.05, transparent: true, depthWrite: false });
  m.name = 'stadium-clear-glass';
  m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.defines = { ...m.defines, AC_ADDITIVE: '' };
  patchMaterial(m, 'stadium-clear-glass', (sh) => {
    sh.fragmentShader = inject(sh.fragmentShader, '#include <opaque_fragment>', /* glsl */`
  gl_FragColor.a = 0.10 + 0.75 * pow( 1.0 - clamp( abs( dot( normal, normalize( vViewPosition ) ) ), 0.0, 1.0 ), 4.0 );`);
  });
  return m;
}

/** Red oxide on old iron: every sheet has faded in its own way, rust weeps from laps and screws, lichen takes the ridge. */
function weathered(m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  if (m.userData.weathered) return m;
  m.userData.weathered = true;
  return patchMaterial(m, 'weathered', (sh) => {
    sh.fragmentShader = inject(sh.fragmentShader, '#include <color_fragment>', /* glsl */`
  {
    vec3 rN = normalize( vSurfN ), rT = normalize( cross( vec3( 0.0, 1.0, 0.0 ), rN ) );
    vec2 q = vec2( dot( vSurfP, rT ), dot( vSurfP, cross( rN, rT ) ) );
    float fp = max( length( dFdx( vSurfP ) ), length( dFdy( vSurfP ) ) ), sheet = floor( q.x / 0.762 ), row = floor( q.y / 2.44 ), k = acHash( vec2( sheet, row + 7.0 ) );
    float drift = acNoise( q * vec2( 0.42, 0.3 ) );
    diffuseColor.rgb *= mix( vec3( 0.76, 0.75, 0.76 ), vec3( 1.16, 1.08, 1.02 ), k * 0.6 + drift * 0.4 );
    float lap = clamp( ( 0.02 + fp - abs( fract( q.y / 2.44 ) * 2.44 - 0.02 ) ) / ( 0.02 + fp ), 0.0, 1.0 ) * 0.03 / ( 0.03 + fp );
    float weep = acNoise( vec2( q.x * 6.0, q.y * 0.45 ) ) * acNoise( vec2( q.x * 1.7 + 9.0, q.y * 0.22 + 3.0 ) ) * clamp( 1.4 - fp * 5.0, 0.35, 1.0 );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.150, 0.070, 0.036 ), smoothstep( 0.26, 0.56, weep ) * 0.6 + lap * 0.5 );
    float lichen = smoothstep( 0.55, 0.90, acNoise( q * 2.3 + 3.0 ) ) * smoothstep( 0.50, 0.78, acNoise( q * 21.0 ) ) * ( 1.0 - smoothstep( 0.03, 0.10, fp ) );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.200, 0.190, 0.128 ), lichen * 0.45 );
  }`);
  });
}

export interface StadiumMaterials { get(s: Stuff): THREE.Material; atlas: SignAtlas; dispose(): void }
export function stadiumMaterials(atlas: SignAtlas): StadiumMaterials {
  const own: THREE.Material[] = [], made = new Map<Stuff, THREE.Material>();
  const keep = <T extends THREE.Material>(m: T): T => { own.push(m); return m; };
  // a relief no other part of the world asks for makes these the ground's own copies, free to be patched
  const ours = (k: SurfaceKind, o: SurfaceOpts): THREE.MeshStandardMaterial => sheltered(surface(k, { ...o, relief: 1.001 }));
  const make: Record<Stuff, () => THREE.Material> = {
    board: () => ours('weatherboard', { wear: 0.22 }),
    trim: () => ours('plain', { roughness: 0.52, wear: 0.2 }),
    roof: () => weathered(ours('corrugated', { wear: 0.85, roughness: 0.76, metalness: 0.03, envMapIntensity: 0.6 })),
    schist: () => ours('schist', { wear: 0.5 }),
    timber: () => ours('timber', { wear: 0.5 }),
    metal: () => ours('metal', { metalness: 0.55, roughness: 0.46, wear: 0.35 }),
    canvas: () => ours('canvas', { wear: 0.35 }),
    flag: () => ours('flagstone', { wear: 0.6 }),
    glass: () => glass(),
    clear: () => keep(clearGlass()),
    print: () => { const m = keep(new THREE.MeshStandardMaterial({ map: atlas.texture, vertexColors: true, roughness: 0.55 })); m.name = 'stadium-print'; return patchMaterial(m, 'stadium-print', (sh) => { sh.fragmentShader = inject(sh.fragmentShader, '#include <lights_fragment_maps>', '  iblIrradiance = mix( vec3( dot( iblIrradiance, vec3( 0.2126, 0.7152, 0.0722 ) ) ), iblIrradiance, 0.4 );'); }); },
    room: () => keep(roomMaterial(atlas.texture)),
  };
  return {
    atlas,
    get(s) { let m = made.get(s); if (!m) { m = make[s](); made.set(s, m); } return m; },
    dispose() { for (const m of own) m.dispose(); },
  };
}

type Frame = [x: number, y: number, z: number, yaw: number];

export class Kit {
  readonly name: string;
  private readonly mats: StadiumMaterials;
  private readonly parts = new Map<Stuff, GeoBuilder>();
  private readonly frames: Frame[] = [];
  /** triangles of the printed builders that carry a picture; everything else there is plain paint */
  private readonly pictures = new Map<GeoBuilder, [from: number, to: number][]>();
  constructor(name: string, mats: StadiumMaterials) { this.name = name; this.mats = mats; }

  /** The builder for a material, already in the current frame. */
  of(s: Stuff): GeoBuilder {
    let b = this.parts.get(s);
    if (!b) {
      b = new GeoBuilder();
      for (const f of this.frames) b.push(...f);
      this.parts.set(s, b);
    }
    return b;
  }
  push(x: number, y: number, z: number, yaw = 0): this {
    this.frames.push([x, y, z, yaw]);
    for (const b of this.parts.values()) b.push(x, y, z, yaw);
    return this;
  }
  pop(): this {
    this.frames.pop();
    for (const b of this.parts.values()) b.pop();
    return this;
  }
  /** A printed panel facing the frame's +x (or `yaw` from it), centred on (x, y, z). */
  sign(name: SignName, x: number, y: number, z: number, w: number, h: number, yaw = 0, on: 'print' | 'room' = 'print', tint: RGB = [1, 1, 1]): this {
    const b = this.of(on), [u0, v0, u1, v1] = this.mats.atlas.uv(name);
    this.picture(b, () => {
      b.push(x, y, z, yaw);
      b.quad([0, -h / 2, w / 2], [0, -h / 2, -w / 2], [0, h / 2, -w / 2], [0, h / 2, w / 2], tint, [1, 0, 0], [u0, v0, u1, v0, u1, v1, u0, v1]);
      b.pop();
    });
    return this;
  }
  /** Whatever `draw` adds to a printed builder keeps its own texture coordinates. */
  picture(b: GeoBuilder, draw: () => void): void {
    const from = b.uv.length;
    draw();
    let l = this.pictures.get(b);
    if (!l) this.pictures.set(b, l = []);
    l.push([from, b.uv.length]);
  }
  /** Merges and adds everything to a group. */
  finish(group: THREE.Group): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const [s, b] of this.parts) {
      if (!b.triangles) continue;
      // printed and room parts that carry no picture point at the atlas's white patch
      if (s === 'print' || s === 'room') this.whiten(b);
      const m = b.mesh(this.mats.get(s), `${this.name}-${s}`, s === 'clear' ? 'none' : s === 'glass' || s === 'room' ? 'receive' : 'both');
      if (s === 'clear') m.renderOrder = 4;
      group.add(m);
      out.push(m);
    }
    this.parts.clear();
    return out;
  }
  /** Points every part of a printed builder that carries no picture at the sheet's white patch. */
  private whiten(b: GeoBuilder): void {
    const [u, v] = this.mats.atlas.white, keep = this.pictures.get(b) ?? [];
    let k = 0;
    for (let i = 0; i < b.uv.length; i += 2) {
      while (k < keep.length && i >= keep[k][1]) k++;
      if (k < keep.length && i >= keep[k][0]) continue;
      b.uv[i] = u; b.uv[i + 1] = v;
    }
  }
}

/** Turned or square post with base and cap, the way a joiner would make it. */
export function turnedPost(b: GeoBuilder, x: number, y0: number, y1: number, z: number, r: number, col: RGB, segs = 12): void {
  const h = y1 - y0, sq = r * 2.2;
  b.box(x, y0 + 0.21, z, sq, 0.42, sq, { bevel: 0.012, color: col });
  b.box(x, y1 - 0.2, z, sq, 0.4, sq, { bevel: 0.012, color: col });
  const a = 0.42, t = h - 0.4;
  b.lathe(x, y0, z, [[r * 1.02, a], [r * 1.05, a + 0.03], [r * 0.72, a + 0.07], [r * 0.98, a + 0.12], [r * 0.98, a + 0.16], [r * 0.68, a + 0.21], [r * 0.92, a + 0.42], [r * 0.95, a + (t - a) * 0.4],
    [r * 0.74, t - 0.26], [r * 0.66, t - 0.2], [r * 0.95, t - 0.14], [r * 0.95, t - 0.1], [r * 0.7, t - 0.05], [r * 1.02, t]], segs, col);
}
/** Balustrade between two points at floor height y: rails and turned or square balusters. */
export function balustrade(b: GeoBuilder, ax: number, az: number, bx: number, bz: number, y: number, h: number, col: RGB, gap = 0.13, turned = false): void {
  const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / gap)), yaw = Math.atan2(-(bz - az), bx - ax), mx = (ax + bx) / 2, mz = (az + bz) / 2;
  b.box(mx, y + h - 0.03, mz, L, 0.06, 0.085, { yaw, bevel: 0.012, color: col });
  b.box(mx, y + h - 0.105, mz, L, 0.05, 0.045, { yaw, color: col });
  b.box(mx, y + 0.11, mz, L, 0.06, 0.055, { yaw, color: col });
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
    if (turned) b.lathe(x, y + 0.14, z, [[0.017, 0], [0.024, (h - 0.27) * 0.28], [0.012, (h - 0.27) * 0.42], [0.021, (h - 0.27) * 0.62], [0.015, h - 0.27]], 6, col);
    else b.box(x, y + h / 2, z, 0.032, h - 0.2, 0.032, { yaw, color: col, skip: ['py', 'ny'] });
  }
}
/** Straight flight of closed steps rising along local -x from (x0, y0): treads with a small nosing. Returns the top edge's x. */
export function steps(b: GeoBuilder, x0: number, y0: number, z: number, width: number, count: number, rise: number, going: number, col: RGB, bevel = 0.015): number {
  for (let i = 0; i < count; i++) {
    const h = (i + 1) * rise, x = x0 - going * (i + 0.5);
    b.box(x, y0 + h / 2 - 0.15, z, going + 0.03, h + 0.3, width, { color: col, bevel, skip: ['ny'] });
  }
  return x0 - going * count;
}
