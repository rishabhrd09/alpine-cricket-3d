// The cricketers: players of both sides and the umpires.
//
//   const figures = await loadFigures(quality, renderer);
//   const bowler = figures.create({ seed: 7, skin: 3, build: 0.4, role: 'bowler', kit, headgear: 'none' });
//   scene.add(bowler.root);
//   each frame: bowler.apply(rig);
//
// A figure is one skinned mesh in one or two draw calls, dressed when it is created and posed from a solved Rig.
import * as THREE from 'three';
import type { QualityPreset } from '../core/quality.ts';
import { loadFigureAssets } from './figure-assets.ts';
import type { FigureAssets } from './figure-assets.ts';
import { dressFigure } from './figure-dress.ts';
import { makeFigureMaterials, makeShadowMaterial } from './figure-material.ts';
import type { FigureUniforms } from './figure-material.ts';
import { Life } from './figure-life.ts';
import type { Mood } from './figure-life.ts';
import { RigSkeleton } from './figure-rig.ts';
import type { Rig } from './skeleton.ts';

export interface Kit {
  shirt: string; trim: string; trousers: string; cap: string; helmet: string; pads: string; gloves: string;
  /** whites are woven cotton with knitted trim; coloured kits have printed panels, number and name on the back */ style: 'whites' | 'coloured';
  badge?: string;
}
export type { Mood } from './figure-life.ts';
export type Role = 'batter' | 'keeper' | 'bowler' | 'fielder' | 'umpire';
export type Headgear = 'cap' | 'helmet' | 'hat' | 'none';
export interface FigureSpec {
  seed: number; female?: boolean;
  /** 0 pale .. 5 deep brown */ skin: number;
  /** 0 slim .. 1 broad */ build: number;
  /** -1 narrow hips under broad shoulders .. 1 thick about the middle */ waist?: number;
  hair?: string; hairColor?: string;
  /** 0 clean .. 1 full */ beard?: number;
  /** 0 none .. 1 thick, over whatever else grows */ moustache?: number;
  role: Role; kit: Kit; headgear: Headgear; number?: number; name?: string; sleeves?: 'short' | 'long'; jumper?: boolean; shades?: boolean; leftHanded?: boolean;
  /** a particular member of the cast (see figure-people.ts) instead of whoever the seed picks, with a share of another if wanted: 'm12+m14*0.3' */ person?: string;
}

export interface Figure {
  readonly root: THREE.Group;
  readonly spec: FigureSpec;
  /** Copies the pose and places the root at the rig's spot on the pitch. Eyes, breath and cloth move on by the time since the last call, or by `dt` seconds if the picture runs slower than the clock (a replay). */
  apply(rig: Rig, dt?: number): void;
  /** The eyes follow this point, in the pitch frame like the ball; call it as often as the point moves. No arguments: they wander again. */
  watch(x?: number, y?: number, z?: number): void;
  /** Eases the face into a mood, 0..1; one at a time, 'calm' lets it go. Effort at the peak of a swing or a delivery shows by itself. */
  setMood(kind: Mood, amount?: number): void;
  /** First-person view: head, hair and headgear are not drawn, but still cast their shadow. */
  setHeadHidden(on: boolean): void;
  /** 0 full, 1 middle distance, 2 far. */
  setDetail(level: 0 | 1 | 2): void;
  /** 0..1 grass and dust stains on knees, hip and elbow after a dive. */
  setGrime(amount: number): void;
  dispose(): void;
}
export interface FigureFactory {
  create(spec: FigureSpec): Figure;
  /** resolves when the skins of everyone created so far are unpacked; until then their faces are plain */ ready(): Promise<void>;
  dispose(): void;
}

class Cricketer implements Figure {
  readonly root = new THREE.Group();
  readonly spec: FigureSpec;
  private readonly mesh: THREE.SkinnedMesh;
  private readonly levels: THREE.BufferGeometry[];
  private readonly skeleton = new RigSkeleton();
  private readonly uniforms: FigureUniforms;
  private readonly materials: THREE.Material[];
  private readonly print: THREE.Texture;
  private readonly shadow: THREE.MeshDepthMaterial;
  private readonly moves: THREE.Texture;
  private readonly leave: () => void;
  private readonly life: Life;
  private level = 0;

  constructor(spec: FigureSpec, assets: FigureAssets) {
    this.spec = spec;
    const { geometry, uniforms, print, moves, who } = dressFigure(spec, assets);
    this.moves = moves;
    this.leave = (): void => { assets.cast.release(who.main); };
    this.print = print;
    this.levels = geometry;
    this.uniforms = uniforms;
    this.materials = makeFigureMaterials(uniforms);
    const m = this.mesh = new THREE.SkinnedMesh(geometry[0], this.materials);
    m.customDepthMaterial = this.shadow = makeShadowMaterial(uniforms);
    m.name = `${spec.role}-${spec.seed}`;
    m.castShadow = m.receiveShadow = true;
    // the matrices are in the figure's own frame, so the mesh needs no binding transform and fixed bounds will do
    m.bindMode = 'detached';
    m.bind(this.skeleton, new THREE.Matrix4());
    m.boundingSphere = geometry[0].boundingSphere!;
    this.root.name = 'figure';
    this.root.add(m);
    this.life = new Life(uniforms, this.skeleton, spec.seed, spec.role === 'umpire');
  }

  apply(rig: Rig, dt?: number): void {
    this.skeleton.set(rig);
    this.root.position.set(rig.x, 0, -rig.y);
    this.root.rotation.y = rig.yaw - Math.PI / 2;
    this.root.scale.setScalar(rig.scale);
    this.life.step(rig, this.root, this.level === 0, dt);
  }
  watch(x?: number, y?: number, z?: number): void { this.life.watch(x, y, z); }
  setMood(kind: Mood, amount = 1): void { this.life.feel(kind, amount); }
  setHeadHidden(on: boolean): void { this.uniforms.uFig.value.y = on ? 1 : 0; }
  setDetail(level: 0 | 1 | 2): void { this.level = level; this.mesh.geometry = this.levels[level]; }
  setGrime(amount: number): void { this.uniforms.uFig.value.x = Math.min(1, Math.max(0, amount)); }
  dispose(): void {
    this.root.removeFromParent();
    for (const g of this.levels) g.dispose();
    for (const m of this.materials) m.dispose();
    this.shadow.dispose();
    this.print.dispose();
    this.moves.dispose();
    this.leave();
    this.skeleton.dispose();
  }
}

export async function loadFigures(quality: QualityPreset, renderer: THREE.WebGLRenderer): Promise<FigureFactory> {
  const assets = await loadFigureAssets(quality), made = new Set<Figure>();
  // upload the shared textures now rather than in the middle of the first ball
  for (const t of [assets.folds, ...(Object.values(assets.maps) as THREE.Texture[])]) renderer.initTexture(t);
  return {
    create(spec: FigureSpec): Figure { const f = new Cricketer(spec, assets); made.add(f); return f; },
    ready: () => assets.cast.ready(),
    dispose(): void { for (const f of made) f.dispose(); made.clear(); assets.dispose(); },
  };
}
