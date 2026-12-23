// Small tools the film chain is made of: one full-screen triangle, passes that draw it, render targets, and the few
// lines of GLSL every pass needs to turn a depth sample back into metres and places.
import * as THREE from 'three';

const VERT = /* glsl */`
in vec3 position;
out vec2 v;
void main() { v = position.xy * 0.5 + 0.5; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;

export const HEAD = /* glsl */`
precision highp float;
precision highp int;
precision highp sampler2D;
`;

export const LENS_GLSL = /* glsl */`
uniform vec2 uClip;                                   // near, far
// distance along the view axis, metres
float eyeZ( float d ) { return uClip.x * uClip.y / ( uClip.y - d * ( uClip.y - uClip.x ) ); }
float luma( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
`;

const geometry = new THREE.BufferGeometry();
geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const camera = new THREE.Camera();
const mesh = new THREE.Mesh(geometry);
mesh.frustumCulled = false;

export type Uniforms = Record<string, THREE.IUniform>;
export interface PassOptions { vertex?: string; defines?: Record<string, string | number>; blend?: 'add' | 'alpha' }

/** One full-screen draw with its own small program. */
export class Pass {
  readonly u: Uniforms;
  readonly material: THREE.RawShaderMaterial;

  constructor(name: string, fragment: string, uniforms: Uniforms, o: PassOptions = {}) {
    this.u = uniforms;
    this.material = new THREE.RawShaderMaterial({
      name, glslVersion: THREE.GLSL3, vertexShader: o.vertex ?? VERT, fragmentShader: `${HEAD}${fragment}`, uniforms, defines: o.defines ?? {},
      depthTest: false, depthWrite: false, toneMapped: false, transparent: o.blend !== undefined,
      blending: o.blend === 'add' ? THREE.CustomBlending : o.blend === 'alpha' ? THREE.NormalBlending : THREE.NoBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
  }

  /** Draws over the whole of `target` (null is the canvas). Never clears: every pixel is written or blended. */
  draw(r: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null): void {
    r.setRenderTarget(target);
    mesh.material = this.material;
    r.render(mesh, camera);
  }

  dispose(): void { this.material.dispose(); }
}

export interface TargetOptions { type?: THREE.TextureDataType; nearest?: boolean; depth?: boolean }

export function makeTarget(name: string, o: TargetOptions = {}): THREE.WebGLRenderTarget {
  const filter = o.nearest ? THREE.NearestFilter : THREE.LinearFilter;
  const t = new THREE.WebGLRenderTarget(2, 2, {
    type: o.type ?? THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: filter, magFilter: filter, generateMipmaps: false,
    depthBuffer: o.depth ?? false, stencilBuffer: false,
  });
  t.texture.name = name;
  if (o.depth) {
    const d = t.depthTexture = new THREE.DepthTexture(2, 2, THREE.FloatType);
    d.name = `${name}-depth`;
    d.minFilter = d.magFilter = THREE.NearestFilter;
  }
  return t;
}
