// Post-processing chain. Low draws straight to the canvas with the renderer's own ACES curve and MSAA; every other tier
// renders linear HDR and finishes here: ambient occlusion, depth of field (replays, Ultra), bloom, ACES, grade, SMAA.
import * as THREE from 'three';
import {
  BlendFunction, BloomEffect, DepthOfFieldEffect, Effect, EffectComposer, EffectPass, KernelSize, RenderPass, SMAAEffect,
  SMAAPreset, ToneMappingEffect, ToneMappingMode,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import type { QualityPreset } from './quality.ts';

export interface Grade {
  exposure: number;
  contrast: number;
  saturation: number;
  /** Multiplier on the display-referred image: a gentle white balance. */
  tint: [number, number, number];
  /** Colour pushed into the shadows, additive. */
  lift: [number, number, number];
  vignette: number;
  bloom: number;
}

export const NEUTRAL_GRADE: Grade = { exposure: 1, contrast: 1.04, saturation: 1.06, tint: [1, 1, 1], lift: [0, 0, 0], vignette: 0.22, bloom: 0.5 };

const GRADE_FRAG = /* glsl */`
uniform vec4 uGrade;   // contrast, saturation, vignette, grain
uniform vec3 uTint;
uniform vec3 uLift;
void mainImage( const in vec4 inputColor, const in vec2 uv, out vec4 outputColor ) {
  vec3 c = max( inputColor.rgb, 0.0 );
  // work in a perceptual space so contrast pivots on a visual mid grey
  c = pow( c, vec3( 1.0 / 2.2 ) );
  c = ( c - 0.46 ) * uGrade.x + 0.46;
  float l = dot( c, vec3( 0.299, 0.587, 0.114 ) );
  c = mix( vec3( l ), c, uGrade.y );
  c = c * uTint + uLift * ( 1.0 - smoothstep( 0.0, 0.5, l ) );
  vec2 q = uv - 0.5;
  c *= 1.0 - uGrade.z * smoothstep( 0.18, 0.62, dot( q, q ) * 1.7 );
  float g = fract( sin( dot( uv * resolution + fract( time ) * 91.7, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5;
  c += g * uGrade.w;
  outputColor = vec4( pow( clamp( c, 0.0, 1.0 ), vec3( 2.2 ) ), inputColor.a );
}`;

class GradeEffect extends Effect {
  constructor() {
    super('AlpineGrade', GRADE_FRAG, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ['uGrade', new THREE.Uniform(new THREE.Vector4(1, 1, 0, 0.012))],
        ['uTint', new THREE.Uniform(new THREE.Vector3(1, 1, 1))],
        ['uLift', new THREE.Uniform(new THREE.Vector3())],
      ]),
    });
  }
}

export class PostChain {
  readonly composer: EffectComposer | null;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly bloom: BloomEffect | null = null;
  private readonly grade: GradeEffect | null = null;
  private readonly dof: DepthOfFieldEffect | null = null;
  private readonly dofPass: EffectPass | null = null;
  private readonly ao: N8AOPostPass | null = null;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, q: QualityPreset) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    if (!q.smaa) {
      this.composer = null;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      return;
    }
    renderer.toneMapping = THREE.NoToneMapping;
    const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0, stencilBuffer: false });
    this.composer = composer;
    composer.addPass(new RenderPass(scene, camera));
    if (q.ao !== 'off') {
      const ao = new N8AOPostPass(scene, camera, 2, 2);
      ao.setQualityMode(q.ao === 'full' ? 'High' : 'Medium');
      Object.assign(ao.configuration, {
        aoRadius: 0.9, distanceFalloff: 0.6, intensity: 2.4, halfRes: q.ao === 'half', depthAwareUpsampling: true,
        gammaCorrection: false, transparencyAware: false,
      });
      ao.configuration.color.setRGB(0.02, 0.025, 0.035);
      this.ao = ao;
      composer.addPass(ao);
    }
    if (q.dof) {
      this.dof = new DepthOfFieldEffect(camera, { worldFocusDistance: 20, worldFocusRange: 14, bokehScale: 3.2, resolutionScale: 0.75 });
      this.dofPass = new EffectPass(camera, this.dof);
      this.dofPass.enabled = false;
      composer.addPass(this.dofPass);
    }
    const effects: Effect[] = [];
    if (q.bloom) {
      this.bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.05, luminanceSmoothing: 0.5, intensity: 0.5, radius: 0.72, kernelSize: KernelSize.LARGE });
      effects.push(this.bloom);
    }
    effects.push(new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }));
    this.grade = new GradeEffect();
    effects.push(this.grade);
    composer.addPass(new EffectPass(camera, ...effects));
    composer.addPass(new EffectPass(camera, new SMAAEffect({ preset: q.name === 'ultra' ? SMAAPreset.HIGH : SMAAPreset.MEDIUM })));
  }

  setGrade(g: Grade): void {
    this.renderer.toneMappingExposure = g.exposure;
    if (this.bloom) this.bloom.intensity = g.bloom;
    if (!this.grade) return;
    (this.grade.uniforms.get('uGrade')!.value as THREE.Vector4).set(g.contrast, g.saturation, g.vignette, 0.01);
    (this.grade.uniforms.get('uTint')!.value as THREE.Vector3).fromArray(g.tint);
    (this.grade.uniforms.get('uLift')!.value as THREE.Vector3).fromArray(g.lift);
  }

  /** Shallow focus for replays; a no-op on tiers without depth of field. */
  setFocus(distance: number | null, range = 8): void {
    if (!this.dof || !this.dofPass) return;
    this.dofPass.enabled = distance !== null;
    if (distance !== null) {
      this.dof.cocMaterial.focusDistance = distance;
      this.dof.cocMaterial.focusRange = range;
    }
  }

  setAoRadius(r: number): void { if (this.ao) this.ao.configuration.aoRadius = r; }

  setSize(w: number, h: number): void { this.composer?.setSize(w, h, false); }

  render(dt: number): void {
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  dispose(): void { this.composer?.dispose(); }
}
