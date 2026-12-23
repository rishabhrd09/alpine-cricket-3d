// What the lake reflects, captured two ways. `Panorama` photographs the ranges and the sky from the water once per
// change of light into a single strip (azimuth across, sine of elevation up), so mirrored mountains cost a texture
// read. `PlanarMirror` redraws the scene from below the surface each frame, at reduced size, for the top tier and, with
// only a handful of objects, for boats and jetty on the tier under it.
import * as THREE from 'three';

/** Vertical span of the strip, as the sine of the elevation. */
export const PANO_Y0 = -0.06, PANO_Y1 = 0.7;

const RESOLVE = /* glsl */`
varying vec2 vUv;
uniform sampler2D uFace;
uniform vec4 uAxes;      // forward xz, right xz
uniform vec3 uSpan;      // half width, bottom, top of the face's image plane
void main() {
  float az = ( vUv.x - 0.5 ) * 6.2831853, y = mix( ${PANO_Y0.toFixed(3)}, ${PANO_Y1.toFixed(3)}, vUv.y ), h = sqrt( 1.0 - y * y );
  vec2 d = vec2( cos( az ), sin( az ) ) * h;
  float f = dot( d, uAxes.xy ), r = dot( d, uAxes.zw );
  if ( f <= 0.0 || abs( r ) > f * 1.0002 ) discard;
  gl_FragColor = texture2D( uFace, vec2( r / f / uSpan.x * 0.5 + 0.5, ( y / f - uSpan.y ) / ( uSpan.z - uSpan.y ) ) );
}`;

export class Panorama {
  readonly target: THREE.WebGLRenderTarget;
  /** where the picture was taken: lookups correct for parallax from here */
  readonly at = new THREE.Vector3();
  ready = false;
  private readonly face: number;

  constructor(width: number, face: number) {
    this.face = face;
    this.target = new THREE.WebGLRenderTarget(width, width / 8, {
      type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, depthBuffer: false,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping,
    });
    this.target.texture.name = 'lake-panorama';
  }

  /** Four views round the horizon, resolved into the strip. Everything in `hide` is left out of the picture. */
  capture(renderer: THREE.WebGLRenderer, scene: THREE.Scene, hide: readonly THREE.Object3D[]): void {
    const near = 1, far = 9000, half = 1.02, bottom = -0.1, top = (PANO_Y1 / Math.sqrt(1 - PANO_Y1 * PANO_Y1)) * Math.SQRT2 * 1.01;
    const shot = new THREE.WebGLRenderTarget(this.face, Math.round((this.face * (top - bottom)) / (2 * half)), { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const cam = new THREE.PerspectiveCamera();
    cam.position.copy(this.at);
    const mat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, toneMapped: false, fragmentShader: RESOLVE,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
      uniforms: { uFace: { value: shot.texture }, uAxes: { value: new THREE.Vector4() }, uSpan: { value: new THREE.Vector3(half, bottom, top) } },
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const was = hide.map((o) => o.visible), prev = renderer.getRenderTarget(), auto = renderer.autoClear, tone = renderer.toneMapping;
    hide.forEach((o) => { o.visible = false; });
    renderer.toneMapping = THREE.NoToneMapping;
    for (let i = 0; i < 4; i++) {
      const fx = [1, 0, -1, 0][i], fz = [0, 1, 0, -1][i];
      cam.lookAt(this.at.x + fx, this.at.y, this.at.z + fz);
      cam.updateMatrixWorld(true);
      cam.near = near; cam.far = far;
      cam.projectionMatrix.makePerspective(-half * near, half * near, top * near, bottom * near, near, far);
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
      renderer.autoClear = true;
      renderer.setRenderTarget(shot);
      renderer.render(scene, cam);
      (mat.uniforms.uAxes.value as THREE.Vector4).set(fx, fz, -fz, fx);
      renderer.autoClear = i === 0;
      // only the last write needs its mip chain
      this.target.texture.generateMipmaps = i === 3;
      renderer.setRenderTarget(this.target);
      renderer.render(quad, ortho);
    }
    this.target.texture.generateMipmaps = true;
    renderer.setRenderTarget(prev);
    renderer.autoClear = auto;
    renderer.toneMapping = tone;
    hide.forEach((o, i) => { o.visible = was[i]; });
    shot.dispose(); mat.dispose(); quad.geometry.dispose();
    this.ready = true;
  }

  dispose(): void { this.target.dispose(); }
}

const _dir = new THREE.Vector3(), _up = new THREE.Vector3(), _rot = new THREE.Matrix4(), _plane = new THREE.Plane(), _clip = new THREE.Vector4(), _q = new THREE.Vector4();
const UP = new THREE.Vector3(0, 1, 0);

export class PlanarMirror {
  readonly target: THREE.WebGLRenderTarget;
  /** world to mirror clip space */
  readonly matrix = new THREE.Matrix4();
  readonly camera = new THREE.PerspectiveCamera();
  private readonly share: number;
  private readonly maxWidth: number;

  /** `share` of the drawing size, never wider than `maxWidth`. */
  constructor(share: number, maxWidth: number) {
    this.share = share;
    this.maxWidth = maxWidth;
    this.target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
    this.target.texture.name = 'lake-mirror';
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, eye: THREE.PerspectiveCamera, planeY: number, hide: readonly THREE.Object3D[], layer: number | null): void {
    const w = Math.max(16, Math.min(this.maxWidth, Math.round(renderer.domElement.width * this.share))), h = Math.max(16, Math.round(w / eye.aspect));
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);
    const c = this.camera;
    // the eye, its look and its up vector, all turned over in the surface
    _rot.extractRotation(eye.matrixWorld);
    c.position.setFromMatrixPosition(eye.matrixWorld);
    _dir.set(0, 0, -1).applyMatrix4(_rot);
    _up.set(0, 1, 0).applyMatrix4(_rot);
    c.position.y = 2 * planeY - c.position.y;
    c.up.set(_up.x, -_up.y, _up.z);
    c.lookAt(c.position.x + _dir.x, c.position.y - _dir.y, c.position.z + _dir.z);
    c.near = eye.near; c.far = eye.far;
    c.updateMatrixWorld(true);
    c.projectionMatrix.copy(eye.projectionMatrix);
    this.matrix.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    // slide the near plane onto the water so nothing below it is drawn (Lengyel's oblique frustum)
    _plane.set(UP, -(planeY - 0.02)).applyMatrix4(c.matrixWorldInverse);
    _clip.set(_plane.normal.x, _plane.normal.y, _plane.normal.z, _plane.constant);
    const e = c.projectionMatrix.elements;
    _q.set((Math.sign(_clip.x) + e[8]) / e[0], (Math.sign(_clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    _clip.multiplyScalar(2 / _clip.dot(_q));
    e[2] = _clip.x; e[6] = _clip.y; e[10] = _clip.z + 1; e[14] = _clip.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    if (layer === null) c.layers.mask = eye.layers.mask; else c.layers.set(layer);

    const prev = renderer.getRenderTarget(), auto = renderer.shadowMap.autoUpdate, tone = renderer.toneMapping, alpha = renderer.getClearAlpha();
    for (const o of hide) o.visible = false;
    // a partial scene must not redraw the shadow maps everyone else is about to use
    if (layer !== null) renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = THREE.NoToneMapping;
    if (layer !== null) renderer.setClearAlpha(0);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, c);
    renderer.setRenderTarget(prev);
    renderer.setClearAlpha(alpha);
    renderer.toneMapping = tone;
    renderer.shadowMap.autoUpdate = auto;
    for (const o of hide) o.visible = true;
  }

  dispose(): void { this.target.dispose(); }
}
