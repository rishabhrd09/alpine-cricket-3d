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
import { makeFigureMaterials } from './figure-material.ts';
import type { FigureUniforms } from './figure-material.ts';
import { RigSkeleton } from './figure-rig.ts';
import type { Rig } from './skeleton.ts';

export interface Kit {
  shirt: string; trim: string; trousers: string; cap: string; helmet: string; pads: string; gloves: string;
  /** whites are woven cotton with knitted trim; coloured kits have printed panels, number and name on the back */ style: 'whites' | 'coloured';
  badge?: string;
}
export type Role = 'batter' | 'keeper' | 'bowler' | 'fielder' | 'umpire';
export type Headgear = 'cap' | 'helmet' | 'hat' | 'none';
export interface FigureSpec {
  seed: number; female?: boolean;
  /** 0 pale .. 5 deep brown */ skin: number;
  /** 0 slim .. 1 broad */ build: number;
  hair?: string; hairColor?: string;
  /** 0 clean .. 1 full */ beard?: number;
  role: Role; kit: Kit; headgear: Headgear; number?: number; name?: string; sleeves?: 'short' | 'long'; jumper?: boolean; shades?: boolean; leftHanded?: boolean;
}

export interface Figure {
  readonly root: THREE.Group;
  readonly spec: FigureSpec;
  /** Copies the pose and places the root at the rig's spot on the pitch. */
  apply(rig: Rig): void;
  /** First-person view: head, hair and headgear are not drawn, but still cast their shadow. */
  setHeadHidden(on: boolean): void;
  /** 0 full, 1 middle distance, 2 far. */
  setDetail(level: 0 | 1 | 2): void;
  /** 0..1 grass and dust stains on knees, hip and elbow after a dive. */
  setGrime(amount: number): void;
  dispose(): void;
}
export interface FigureFactory { create(spec: FigureSpec): Figure; dispose(): void }

class Cricketer implements Figure {
  readonly root = new THREE.Group();
  readonly spec: FigureSpec;
  private readonly mesh: THREE.SkinnedMesh;
  private readonly levels: THREE.BufferGeometry[];
  private readonly skeleton = new RigSkeleton();
  private readonly uniforms: FigureUniforms;
  private readonly materials: THREE.Material[];
  private readonly print: THREE.Texture;

  constructor(spec: FigureSpec, assets: FigureAssets) {
    this.spec = spec;
    const { geometry, uniforms, print } = dressFigure(spec, assets);
    this.print = print;
    this.levels = geometry;
    this.uniforms = uniforms;
    this.materials = makeFigureMaterials(uniforms);
    const m = this.mesh = new THREE.SkinnedMesh(geometry[0], this.materials);
    m.name = `${spec.role}-${spec.seed}`;
    m.castShadow = m.receiveShadow = true;
    // the matrices are in the figure's own frame, so the mesh needs no binding transform and fixed bounds will do
    m.bindMode = 'detached';
    m.bind(this.skeleton, new THREE.Matrix4());
    m.boundingSphere = geometry[0].boundingSphere!;
    this.root.name = 'figure';
    this.root.add(m);
  }

  apply(rig: Rig): void {
    this.skeleton.set(rig);
    this.root.position.set(rig.x, 0, -rig.y);
    this.root.rotation.y = rig.yaw - Math.PI / 2;
    this.root.scale.setScalar(rig.scale);
  }
  setHeadHidden(on: boolean): void { this.uniforms.uFig.value.y = on ? 1 : 0; }
  setDetail(level: 0 | 1 | 2): void { this.mesh.geometry = this.levels[level]; }
  setGrime(amount: number): void { this.uniforms.uFig.value.x = Math.min(1, Math.max(0, amount)); }
  dispose(): void {
    this.root.removeFromParent();
    for (const g of this.levels) g.dispose();
    for (const m of this.materials) m.dispose();
    this.print.dispose();
    this.skeleton.dispose();
  }
}

export async function loadFigures(quality: QualityPreset, renderer: THREE.WebGLRenderer): Promise<FigureFactory> {
  const assets = await loadFigureAssets(quality), made = new Set<Figure>();
  // upload the shared textures now rather than in the middle of the first ball
  for (const t of [assets.folds, assets.face, assets.eyes, assets.hair]) renderer.initTexture(t);
  return {
    create(spec: FigureSpec): Figure { const f = new Cricketer(spec, assets); made.add(f); return f; },
    dispose(): void { for (const f of made) f.dispose(); made.clear(); assets.dispose(); },
  };
}
