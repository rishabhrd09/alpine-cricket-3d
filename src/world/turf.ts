// The playing surface: one mesh from the middle of the square out to the back of the grass embankment, one draw call.
// The outfield and the strip are y = 0 exactly; everything on them is drawn by the shader (stadium-turf-shader.ts), so
// nothing can float or z-fight. A small live texture over the strip collects ball marks and footmarks during a match.
import * as THREE from 'three';
import { inject, patchMaterial } from '../core/shading.ts';
import { DEG, clamp, lerp, smooth } from '../core/math.ts';
import type { QualityName } from '../core/quality.ts';
import { detailTexture } from './detail.ts';
import { BANK_REACH, CUTTINGS, LAWN, TERRACES, bankHeight, bankPoint, pathOffset, ringNormal, terraceHeight, toPavilion, turfReach, type Terrace } from './stadium-bank.ts';
import { bakeTurfTiles } from './stadium-turf-tile.ts';
import { TURF_LIGHT, TURF_MAIN, TURF_PARS } from './stadium-turf-shader.ts';
import { PitchWear, crackTexture } from './stadium-turf-wear.ts';
import { FIELD, SITE } from './site-plan.ts';
import { landHeight } from './terrain-height.ts';
import type { WorldContext } from './types.ts';

export type MowPattern = 'linear' | 'concentric' | 'checkerboard';
const PATTERN: Record<MowPattern, number> = { linear: 0, concentric: 1, checkerboard: 2 };

/** How the match strip looks, every value 0..1. */
export interface PitchLook {
  /** live green grass left on it */
  grass: number;
  /** baked and pale */
  dry: number;
  cracks: number;
  /** dark, slightly shiny: rain or dew under the surface */
  damp: number;
  /** footmarks, scuffed creases, broken ends */
  wear: number;
}
export type PitchKind = 'green' | 'true' | 'dry' | 'worn' | 'damp';
export const PITCH_LOOKS: Record<PitchKind, PitchLook> = {
  green: { grass: 0.85, dry: 0.12, cracks: 0.0, damp: 0.22, wear: 0.05 },
  true: { grass: 0.28, dry: 0.45, cracks: 0.1, damp: 0.0, wear: 0.14 },
  dry: { grass: 0.05, dry: 0.95, cracks: 0.62, damp: 0.0, wear: 0.36 },
  worn: { grass: 0.08, dry: 0.78, cracks: 0.9, damp: 0.0, wear: 0.95 },
  damp: { grass: 0.42, dry: 0.08, cracks: 0.05, damp: 0.9, wear: 0.16 },
};

export interface Turf {
  group: THREE.Group;
  mesh: THREE.Mesh;
  setPattern(p: MowPattern): void;
  setPitch(look: PitchLook): void;
  /** Dark bruise where the ball pitched: radius in metres (0.04 to 0.12), strength 0..1. */
  addMark(x: number, z: number, radius: number, strength: number): void;
  /** Scuff left by a boot, `yaw` as everywhere else (0 = pointing up the pitch). */
  addFootmark(x: number, z: number, yaw: number, strength: number): void;
  /** A fresh strip. */
  clearMarks(): void;
  dispose(): void;
}

// ---------------------------------------------------------------------------------------------------------------- mesh

class TurfMesh {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly att: number[] = [];
  readonly idx: number[] = [];
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, zone: number, out: number, way: number, rim: number): number {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.att.push(zone, out, way, rim);
    return this.pos.length / 3 - 1;
  }
  strip(a: readonly number[], b: readonly number[]): void {
    for (let k = 0; k + 1 < a.length; k++) this.idx.push(a[k], b[k + 1], a[k + 1], a[k], b[k], b[k + 1]);
  }
}

/** Bank columns: even spacing, closer together where a way is cut or a terrace ends. */
function columns(step: number): number[] {
  const mean = (FIELD.rx + FIELD.rz) / 2 + FIELD.fence + 5, out: number[] = [];
  const n = Math.round((Math.PI * 2 * mean) / step);
  for (let i = 0; i < n; i++) out.push((i / n) * Math.PI * 2);
  for (const c of CUTTINGS) for (let k = -12; k <= 12; k++) out.push(((c.deg * DEG + (k * 0.42) / mean) + Math.PI * 2) % (Math.PI * 2));
  for (const t of TERRACES) out.push(t.a0, t.a1);
  out.sort((a, b) => a - b);
  // drop columns that nearly coincide, but never the ends of a terrace
  const keep = new Set(TERRACES.flatMap((t) => [t.a0, t.a1]));
  return out.filter((a, i) => keep.has(a) || ((i === 0 || a - out[i - 1] > 0.16 / mean) && ![...keep].some((k) => Math.abs(k - a) < 0.16 / mean)));
}

/** Metres in from the outer edge of the mesh, which on the pavilion lawn has sides as well as an end. */
function rimAt(x: number, z: number, f: number, reach: number): number {
  const [lx, lz] = toPavilion(x, z), side = LAWN.half + LAWN.soft - 0.5 - Math.abs(lz);
  return lx > 0 && f > BANK_REACH - 3 && side > -4 ? Math.min(reach - f, Math.max(side, 0)) : reach - f;
}

function buildGeometry(step: number): THREE.BufferGeometry {
  const m = new TurfMesh(), cols = columns(step), F = FIELD.fence;
  // outfield: dead level
  const centre = m.vert(FIELD.cx, 0, FIELD.cz, 0, 1, 0, 0, -FIELD.rz, 99, 0);
  let inner: number[] | null = null;
  for (const k of [0.3, 0.6, 0.85, 1]) {
    const ring = cols.map((a) => { const [x, z] = bankPoint(a, 0); return m.vert(lerp(FIELD.cx, x, k), 0, lerp(FIELD.cz, z, k), 0, 1, 0, 0, 0, 99, 0); });
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (!inner) m.idx.push(centre, ring[j], ring[i]);
      else m.idx.push(inner[i], ring[j], ring[i], inner[i], inner[j], ring[j]);
    }
    inner = ring;
  }

  // bank
  const rows = [0, 0.7, 1.25, 1.8, 2.5, 3.4, 4.3, 5.2, 6.1, 6.8, 7.4, 8.0, 8.6, 9.2, 9.9, 10.7, 11.5, 12.2, 12.8, 13.3];
  const last = rows.length - 1;
  const inTerrace = (a: number, b: number): Terrace | null => TERRACES.find((t) => a >= t.a0 - 1e-9 && b <= t.a1 + 1e-9) ?? null;
    const slopeColumn = (a: number, from: number): number[] => {
    const reach = turfReach(a), grow = (reach - BANK_REACH) / BANK_REACH, out: number[] = [];
    for (let i = from; i <= last; i++) {
      const f = rows[i] * (1 + grow * smooth(0, 5, rows[i])), [x, z] = bankPoint(a, f);
      let y = bankHeight(a, f);
      // the last row dips under the land, so the bank always meets it in a clean line
      if (i === last) y = Math.min(y, landHeight(x, z)) - 0.3;
      const e = 0.35, [nx, nz] = ringNormal(a, F + f), da = e / 62;
      const df = (bankHeight(a, f + e) - bankHeight(a, Math.max(0, f - e))) / (e + Math.min(e, f)), dt = (bankHeight(a + da, f) - bankHeight(a - da, f)) / (2 * e);
      const n = new THREE.Vector3(-nx * df + nz * dt, 1, -nz * df - nx * dt).normalize();
      out.push(m.vert(x, y, z, n.x, n.y, n.z, 1, F + f, pathOffset(x, z), rimAt(x, z, f, reach)));
    }
    return out;
  };
  // terraces: upright boards with grass rising gently between them, each with its own normals
  const terraceColumn = (a: number, t: Terrace): number[][] => {
    const [nx, nz] = ringNormal(a, F + 5), strips: number[][] = [];
    const v = (f: number, y: number, up: boolean, lean = 0): number => { const [x, z] = bankPoint(a, f); return m.vert(x, y, z, up ? -nx * lean : -nx, up ? 1 : 0, up ? -nz * lean : -nz, 1, F + f, 99, BANK_REACH - f); };
    strips.push([v(0, 0, true), v(t.f0, 0, true)]);
    for (let k = 0; k < t.steps; k++) {
      const f = t.f0 + k * t.tread, y = k * t.rise, g = (t.rise - t.board) / t.tread;
      strips.push([v(f, y, false), v(f, y + t.board, false)]);
      strips.push([0, 0.35, 0.65, 0.999].map((s) => v(f + s * t.tread, terraceHeight(t, f + s * t.tread), true, s > 0.1 && s < 0.9 ? g * 1.3 : 0)));
    }
    strips.push([v(t.f0 + t.steps * t.tread, t.steps * t.rise, true), v(9.2, t.steps * t.rise, true)]);
    return strips;
  };
  const n = cols.length;
  const slope = cols.map((a) => slopeColumn(a, 0));
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = cols[i], b = j ? cols[j] : Math.PI * 2, t = inTerrace(a, b);
    if (!t) { m.strip(slope[i], slope[j]); continue; }
    const A = terraceColumn(a, t), B = terraceColumn(b, t);
    A.forEach((s, k) => m.strip(s, B[k]));
    // the back of the bank carries on behind the top step
    const k = rows.findIndex((f) => f >= 9.2);
    m.strip(slope[i].slice(k), slope[j].slice(k));
    const top = (c: number, y: number): number => { const [x, z] = bankPoint(c, 9.2); return m.vert(x, y, z, 0, 1, 0, 1, F + 9.2, pathOffset(x, z), BANK_REACH - 9.2); };
    // a small step up or down where the two meet, so it is drawn from both sides
    const A1 = [top(a, t.steps * t.rise), slope[i][k]], B1 = [top(b, t.steps * t.rise), slope[j][k]];
    m.strip(A1, B1); m.strip(B1, A1);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(m.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(m.nor, 3));
  g.setAttribute('aTurf', new THREE.Float32BufferAttribute(m.att, 4));
  g.setIndex(m.idx);
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

// ------------------------------------------------------------------------------------------------------------ material

const TIER: Record<QualityName, number> = { low: 0, medium: 1, high: 2, ultra: 3 };
const TILE: Record<QualityName, number> = { low: 512, medium: 1024, high: 1024, ultra: 2048 };

export function createTurf(ctx: WorldContext): Turf {
  const q = ctx.quality, group = new THREE.Group();
  group.name = 'turf';
  const tiles = bakeTurfTiles(ctx.engine.renderer, TILE[q.name], q.anisotropy);
  const wear = new PitchWear(q.anisotropy), cracks = crackTexture(q.name === 'low' || q.name === 'medium' ? 1024 : 2048, q.anisotropy);

  // lamps are aimed a little short of the middle, so their pools overlap over the square and thin out at the rope
  const aim = SITE.masts.map((k) => [lerp(FIELD.cx, k.x, 0.34), lerp(FIELD.cz, k.z, 0.34)]);
  const u = {
    uSward: { value: tiles.sward }, uStraw: { value: tiles.straw }, uDetail: { value: detailTexture() }, uWearMap: { value: wear.texture }, uCracks: { value: cracks },
    uMow: { value: new THREE.Vector4(0, tiles.swardSize, tiles.strawSize, 0) },
    uPitchA: { value: new THREE.Vector4() }, uPitchB: { value: new THREE.Vector4() },
    uMasts: { value: [new THREE.Vector4(aim[0][0], aim[0][1], aim[1][0], aim[1][1]), new THREE.Vector4(aim[2][0], aim[2][1], aim[3][0], aim[3][1])] },
  };
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
  material.name = 'turf';
  material.defines = { ...material.defines, TURF_TIER: TIER[q.name] };
  patchMaterial(material, 'turf', (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'attribute vec4 aTurf;\nvarying vec3 vTW;\nvarying vec4 vTA;');
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', '  vTW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\n  vTA = aTurf;');
    let f = sh.fragmentShader;
    f = inject(f, '#include <common>', TURF_PARS);
    f = inject(f, '#include <lights_physical_pars_fragment>', TURF_LIGHT);
    f = inject(f, '#include <color_fragment>', TURF_MAIN);
    f = inject(f, '#include <roughnessmap_fragment>', '  roughnessFactor = gRough;');
    f = inject(f, '#include <normal_fragment_maps>', '  normal = normalize( mat3( viewMatrix ) * gN );');
    // leaves shade one another: little of the sky's mirror image gets back out of a sward
    f = inject(f, '#include <lights_physical_fragment>', '  material.specularColor *= gSheen; material.specularColorBlended *= gSheen; material.specularF90 = gSheen * 0.6;');
    f = inject(f, '#include <lights_fragment_maps>', '  iblIrradiance = mix( iblIrradiance, vec3( dot( iblIrradiance, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.35 );');
    sh.fragmentShader = f;
  });
  const mesh = new THREE.Mesh(buildGeometry(q.name === 'low' ? 2.2 : q.name === 'medium' ? 1.5 : 1.05), material);
  mesh.name = 'turf';
  mesh.receiveShadow = true;
  mesh.castShadow = true;          // only the faces turned from the light are drawn into the shadow map: the bank, never the outfield
  mesh.matrixAutoUpdate = false;
  group.add(mesh);

  const turf: Turf = {
    group, mesh,
    setPattern(p) { u.uMow.value.x = PATTERN[p]; },
    setPitch(l) { u.uPitchA.value.set(clamp(l.grass, 0, 1), clamp(l.dry, 0, 1), clamp(l.cracks, 0, 1), clamp(l.damp, 0, 1)); u.uPitchB.value.x = clamp(l.wear, 0, 1); wear.setLevel(l.wear); },
    addMark(x, z, radius, strength) { wear.ball(x, z, radius, strength); },
    addFootmark(x, z, yaw, strength) { wear.boot(x, z, yaw, strength); },
    clearMarks() { wear.clear(); },
    dispose() { mesh.geometry.dispose(); material.dispose(); tiles.dispose(); wear.dispose(); cracks.dispose(); group.removeFromParent(); },
  };
  turf.setPitch(PITCH_LOOKS.true);
  return turf;
}
