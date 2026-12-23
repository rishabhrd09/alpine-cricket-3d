// The forest: every tree in the valley lives in one list, drawn as real crowns near the camera and as lit pictures of
// those crowns everywhere else. Other parts of the world can ask for a tree with `treeAt`; planting the valley itself is
// valley-planting.ts.
import * as THREE from 'three';
import { smooth } from '../core/math.ts';
import type { QualityName } from '../core/quality.ts';
import type { Blocker, WorldContext } from './types.ts';
import { landHeight } from './terrain-height.ts';
import { ArcView, doubledIndex } from './valley-arc.ts';
import { drawFoliage } from './valley-foliage.ts';
import { bakeTiles, type Tiles } from './valley-tiles.ts';
import { TREE_KINDS, TREE_SIZE, treeShape, type TreeKind } from './valley-tree-shapes.ts';
import { FAR_KIND, takeTreePictures, treeMaterials } from './valley-tree-look.ts';

export type { TreeKind } from './valley-tree-shapes.ts';
export { TREE_KINDS, TREE_SIZE } from './valley-tree-shapes.ts';

export interface TreeLook {
  /** 0 dark and cool, 1 light and warm, up to 2 turned to autumn gold */
  tone?: number;
  /** 0 stands in the open, 1 deep in a stand whose lower branches see no light */
  stand?: number;
  /** ground height; `landHeight` when left out */
  y?: number;
  /** 0..1: picks this tree's branches */
  seed?: number;
  /** false keeps it out of the shadow maps */
  shade?: boolean;
}

export interface Forest {
  readonly group: THREE.Group;
  /** Plants one tree; `scale` 1 is a full-grown tree of its kind. It appears with the next frame. */
  treeAt(kind: TreeKind, x: number, z: number, scale?: number, look?: TreeLook): void;
  /** Plants a tree nobody can ever walk up to: always drawn as a card. */
  farTree(kind: TreeKind, x: number, y: number, z: number, scale: number, tone: number, stand: number): void;
  /** Trees a walker could reach, as [x, z, crown radius, shade cast on the ground 0..1]. */
  near(): [number, number, number, number][];
  /** Trunks a walker would bump into, wherever `reached` says people go. */
  trunks(reached: (x: number, z: number) => boolean): Blocker[];
  /** Broadleaf trees near the ground that drop their leaves in autumn: [x, z, height of the crown, crown radius]. */
  shedders(): [number, number, number, number][];
  /** Chooses how each tree is drawn for this eye. Called once per frame, just before drawing. */
  aim(camera: THREE.PerspectiveCamera): void;
  count(): number;
  dispose(): void;
}

/** Things the valley already has and a forest on its own must make for itself. */
export interface ForestShared { tiles: Tiles; sun: THREE.Texture }

interface Reach { /** full crowns to here, then lighter ones to there, metres through a 45 degree lens */ near: number; mid: number; sheet: 1024 | 2048; picture: number }
const REACH: Record<QualityName, Reach> = {
  low: { near: 15, mid: 46, sheet: 1024, picture: 128 }, medium: { near: 24, mid: 80, sheet: 1024, picture: 192 },
  high: { near: 36, mid: 125, sheet: 2048, picture: 256 }, ultra: { near: 55, mid: 180, sheet: 2048, picture: 256 },
};
const SECTORS = 36, WIDE = Math.tan(Math.PI / 8);

interface CrownBatch { mesh: THREE.Mesh; geometry: THREE.InstancedBufferGeometry; place: THREE.InstancedBufferAttribute; look: THREE.InstancedBufferAttribute; fade: THREE.InstancedBufferAttribute; n: number }

const _side = [new THREE.Vector4(), new THREE.Vector4()], _m = new THREE.Matrix4();

export function createForest(ctx: WorldContext, shared?: ForestShared): Forest {
  const { engine, quality: q } = ctx, reach = REACH[q.name];
  const own = shared ? null : { tiles: bakeTiles(q.anisotropy), sun: new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat) };
  if (own) own.sun.needsUpdate = true;
  const { tiles, sun } = shared ?? own!;

  const foliage = drawFoliage(reach.sheet, q.anisotropy);
  const near = {} as Record<TreeKind, THREE.BufferGeometry>, mid = {} as Record<TreeKind, THREE.BufferGeometry>;
  for (const k of TREE_KINDS) { near[k] = treeShape(k, true); mid[k] = treeShape(k, false); }
  const pictures = takeTreePictures(engine.renderer, near, foliage.sheet, tiles, reach.picture, q.anisotropy);
  const look = treeMaterials(foliage.sheet, tiles, sun, pictures);
  look.range.set(reach.mid * 0.90, reach.mid * 0.95);

  const group = new THREE.Group();
  group.name = 'valley-trees';

  // x, y, z, scale, yaw, species + seed, tone, stand
  const reachable: number[] = [], distant: number[] = [], casting: number[] = [];
  let trees = new Float32Array(0), stale = false;

  const crowns: CrownBatch[][] = [near, mid].map((shapes, level) => TREE_KINDS.map((k) => {
    const g = new THREE.InstancedBufferGeometry(), src = shapes[k];
    g.index = src.index;
    for (const [name, a] of Object.entries(src.attributes)) g.setAttribute(name, a as THREE.BufferAttribute);
    g.instanceCount = 0;
    const mesh = new THREE.Mesh(g, look.crown);
    mesh.name = `valley-${k}-${level ? 'mid' : 'near'}`;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.visible = false;
    group.add(mesh);
    const none = new THREE.InstancedBufferAttribute(new Float32Array(0), 4);
    return { mesh, geometry: g, place: none, look: none, fade: none, n: 0 };
  }));

  const cardGeometry = new THREE.BufferGeometry(), shadeGeometry = new THREE.BufferGeometry();
  const cards = new THREE.Mesh(cardGeometry, look.card), shades = new THREE.Mesh(shadeGeometry, look.shade);
  cards.name = 'valley-tree-cards';
  shades.name = 'valley-tree-shades';
  let arc = new ArcView(SECTORS);
  // Lake reflections look through cameras of their own, for which no crowns were chosen: they get cards throughout.
  const cardAim = (camera: THREE.Camera): void => { look.eye.w = camera === engine.camera ? lens : 1e6; };
  let lens = 1;
  // the shade cards exist for the shadow maps alone
  shades.castShadow = true;
  shades.frustumCulled = false;
  shades.customDepthMaterial = look.shade;
  shades.onBeforeRender = (_r, _s, _c, g) => { g.setDrawRange(0, 0); };
  shades.onBeforeShadow = (_r, _o, _c, _s, g) => { g.setDrawRange(0, Infinity); };
  group.add(cards, shades);

  /** Four corners per tree, told apart in the shader by their number. */
  function fillCards(g: THREE.BufferGeometry, list: readonly ArrayLike<number>[], view: ArcView | null): void {
    const total = list.reduce((n, l) => n + l.length / 8, 0), pos = new Float32Array(total * 12), card = new Float32Array(total * 16);
    const order: number[][] = Array.from({ length: view ? view.sectors : 1 }, () => []);
    let t = 0;
    for (const l of list) for (let i = 0; i < l.length; i += 8, t++) {
      const kind = Math.floor(l[i + 5]) % FAR_KIND, size = TREE_SIZE[TREE_KINDS[kind]];
      for (let c = 0; c < 4; c++) {
        const p = (t * 4 + c) * 3, a = (t * 4 + c) * 4;
        pos[p] = l[i]; pos[p + 1] = l[i + 1]; pos[p + 2] = l[i + 2];
        card[a] = l[i + 3]; card[a + 1] = l[i + 5]; card[a + 2] = l[i + 6]; card[a + 3] = l[i + 7];
      }
      const s = view ? view.sectorOf(l[i], l[i + 2]) : 0;
      view?.grow(s, l[i], l[i + 1] - 1, l[i + 1] + size.h * l[i + 3] * 1.1, l[i + 2], size.r * l[i + 3] * 1.3);
      order[s].push(t);
    }
    // nearest first: what stands in front saves the cards behind it from being drawn at all
    if (view) for (const o of order) o.sort((a, b) => Math.hypot(pos[a * 12], pos[a * 12 + 2]) - Math.hypot(pos[b * 12], pos[b * 12 + 2]));
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aCard', new THREE.BufferAttribute(card, 4));
    const parts = order.map((o) => {
      const idx = new Uint32Array(o.length * 6);
      o.forEach((v, i) => { const b = v * 4; idx.set([b, b + 1, b + 2, b + 1, b + 3, b + 2], i * 6); });
      return idx;
    });
    if (view) { view.close(); g.setIndex(doubledIndex(parts, view)); } else g.setIndex(new THREE.BufferAttribute(parts[0], 1));
  }

  function commit(): void {
    stale = false;
    trees = Float32Array.from(reachable);
    for (const g of [cardGeometry, shadeGeometry]) g.dispose();
    arc = new ArcView(SECTORS);
    fillCards(cardGeometry, [reachable, distant], arc);
    arc.attach(cards, cardAim);
    fillCards(shadeGeometry, [casting], null);
    TREE_KINDS.forEach((_, k) => {
      let n = 0;
      for (let i = 5; i < trees.length; i += 8) if (Math.floor(trees[i]) === k) n++;
      for (const level of crowns) {
        const b = level[k], attr = (size: number): THREE.InstancedBufferAttribute => { const a = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n) * size), size); a.setUsage(THREE.DynamicDrawUsage); return a; };
        b.place = attr(4); b.look = attr(4); b.fade = attr(1);
        b.geometry.setAttribute('iPlace', b.place); b.geometry.setAttribute('iLook', b.look); b.geometry.setAttribute('iFade', b.fade);
      }
    });
  }

  function put(b: CrownBatch, i: number, shown: number): void {
    const n = b.n++, p = b.place.array as Float32Array, l = b.look.array as Float32Array, f = b.fade.array as Float32Array;
    p[n * 4] = trees[i]; p[n * 4 + 1] = trees[i + 1]; p[n * 4 + 2] = trees[i + 2]; p[n * 4 + 3] = trees[i + 3];
    l[n * 4] = trees[i + 4]; l[n * 4 + 1] = trees[i + 5]; l[n * 4 + 2] = trees[i + 6]; l[n * 4 + 3] = trees[i + 7];
    f[n] = shown;
  }

  function aim(camera: THREE.PerspectiveCamera): void {
    if (stale) commit();
    const eye = camera.matrixWorld.elements, ex = eye[12], ey = eye[13], ez = eye[14];
    lens = Math.tan((camera.fov * Math.PI) / 360) / WIDE;
    look.eye.set(ex, ey, ez, lens);
    // only the sides of the view count, with room to spare for shadows and a camera that moves again before the draw
    const e = _m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
    _side.forEach((v, i) => { const s = i ? -1 : 1; v.set(e[3] + s * e[0], e[7] + s * e[4], e[11] + s * e[8], e[15] + s * e[12]).multiplyScalar(1 / Math.hypot(e[3] + s * e[0], e[7] + s * e[4], e[11] + s * e[8])); });
    for (const level of crowns) for (const b of level) b.n = 0;
    // hand-overs: the lighter form grows in over the first half of the band, the heavier one goes in the second
    const far = reach.mid / lens, far2 = far * far, n0 = reach.near * 0.90, n1 = reach.near * 0.95, n2 = reach.near, m1 = reach.mid * 0.95, m2 = reach.mid;
    for (let i = 0; i < trees.length; i += 8) {
      const x = trees[i], y = trees[i + 1], z = trees[i + 2], dx = x - ex, dy = y - ey, dz = z - ez, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > far2) continue;
      const kind = Math.floor(trees[i + 5]), size = TREE_SIZE[TREE_KINDS[kind]], s = trees[i + 3], room = (size.h * 0.55 + size.r) * s + 2, cy = y + size.h * 0.5 * s;
      if (_side[0].x * x + _side[0].y * cy + _side[0].z * z + _side[0].w < -room || _side[1].x * x + _side[1].y * cy + _side[1].z * z + _side[1].w < -room) continue;
      const d = Math.sqrt(d2) * lens;
      if (d < n2) put(crowns[0][kind], i, 1 - smooth(n1, n2, d));
      if (d > n0) put(crowns[1][kind], i, d < n1 ? smooth(n0, n1, d) : 1 - smooth(m1, m2, d));
    }
    for (const level of crowns) for (const b of level) {
      b.geometry.instanceCount = b.n;
      b.mesh.visible = b.n > 0;
      if (b.n === 0) continue;
      for (const a of [b.place, b.look, b.fade]) { a.clearUpdateRanges(); a.addUpdateRange(0, b.n * a.itemSize); a.needsUpdate = true; }
    }
  }

  let serial = 0.137;
  const next = (): number => { serial = (serial + 0.61803398875) % 1; return serial; };
  return {
    group,
    treeAt(kind, x, z, scale = 1, o = {}) {
      // on a slope the trunk goes in deep enough for its downhill side to meet the ground as well
      const y = o.y ?? landHeight(x, z), sunk = Math.min(1.6, Math.hypot(landHeight(x + 0.7, z) - y, landHeight(x, z + 0.7) - y) * TREE_SIZE[kind].trunk * scale * 1.9);
      const seed = Math.min(0.9999, o.seed ?? next()), tree = [x, y - 0.05 - sunk, z, scale, next() * Math.PI * 2, TREE_KINDS.indexOf(kind) + seed, o.tone ?? 0.3 + 0.4 * next(), o.stand ?? 0];
      reachable.push(...tree);
      if (o.shade !== false) casting.push(...tree);
      stale = true;
    },
    farTree(kind, x, y, z, scale, tone, stand) {
      distant.push(x, y, z, scale, 0, TREE_KINDS.indexOf(kind) + FAR_KIND + Math.min(0.9999, next()), tone, stand);
      stale = true;
    },
    shedders() {
      const out: [number, number, number, number][] = [];
      for (let i = 0; i < reachable.length; i += 8) {
        const kind = TREE_KINDS[Math.floor(reachable[i + 5])], s = reachable[i + 3];
        if (kind === 'poplar' || kind === 'willow') out.push([reachable[i], reachable[i + 2], TREE_SIZE[kind].h * s, TREE_SIZE[kind].r * s]);
      }
      return out;
    },
    near() {
      const out: [number, number, number, number][] = [];
      for (let i = 0; i < reachable.length; i += 8) {
        const kind = TREE_KINDS[Math.floor(reachable[i + 5])];
        out.push([reachable[i], reachable[i + 2], TREE_SIZE[kind].r * reachable[i + 3], kind === 'scrub' ? 0.35 : kind === 'poplar' ? 0.6 : 0.8]);
      }
      return out;
    },
    trunks(reached) {
      const out: Blocker[] = [];
      for (let i = 0; i < reachable.length; i += 8) {
        const kind = TREE_KINDS[Math.floor(reachable[i + 5])], x = reachable[i], y = reachable[i + 1], z = reachable[i + 2];
        if (kind === 'scrub' || !reached(x, z)) continue;
        const r = Math.max(0.18, TREE_SIZE[kind].trunk * reachable[i + 3] * 1.15);
        out.push({ x, z, hx: r, hz: r, yaw: 0, y0: y - 1, y1: y + 3 });
      }
      return out;
    },
    aim,
    count: () => (reachable.length + distant.length) / 8,
    dispose() {
      for (const k of TREE_KINDS) { near[k].dispose(); mid[k].dispose(); }
      for (const level of crowns) for (const b of level) b.geometry.dispose();
      cardGeometry.dispose(); shadeGeometry.dispose();
      look.dispose(); pictures.dispose(); foliage.dispose();
      own?.tiles.dispose(); own?.sun.dispose();
      group.clear();
    },
  };
}
