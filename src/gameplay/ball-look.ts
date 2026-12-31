// What the eye makes of a small hard ball going at ninety miles an hour: the size it is seen at, the smear an open shutter leaves
// behind it, and the shadow that runs along the ground to meet it.
import * as THREE from 'three';
import { clamp, clamp01 } from '../core/math.ts';
import { ATMO, inject, patchMaterial } from '../core/shading.ts';
import type { ShadowRig } from '../core/shadows.ts';
import { BALL, PITCH } from '../physics/cricket-ball.ts';
import type { Stage } from './stage.ts';

const L = PITCH.length, R = BALL.radius;

/**
 * How many times its real size the ball is drawn. Life-size wherever it can be made out; as its radius on screen, `r` pixels, falls
 * towards `least` it is held up, without a step anywhere: a tenth larger at one and a half times that, nothing to speak of at twice.
 */
export function heldUp(r: number, least: number): number { return least > 0 ? Math.min(3, (1 + (least / Math.max(1e-3, r)) ** 5) ** 0.2) : 1; }

/** How the ball is drawn for the man playing: as it is, easy to follow, or large. */
export type BallSize = 'true' | 'clear' | 'large';
/** The least radius it is drawn at, as a share of the picture's height, so that a phone and a cinema screen show it alike. */
export const LEAST: Record<BallSize, number> = { true: 0, clear: 0.0052, large: 0.0085 };
/**
 * The same for somebody who has to hit it. It is held up further, and still grows all the way in, because that growing is what tells
 * the eye how near it is: at the bat it is within a quarter of its real size.
 */
export function easyToSee(r: number, least: number): number { return Math.min(4, Math.hypot(1, least / Math.max(1e-3, r))); }

// ---- the shadow -----------------------------------------------------------------------------------------------------------

/** Share of a lamp hidden by the ball at a point whose line to the lamp passes `d` from its middle, `far` along; `soft` is half the angle the lamp fills. */
export function eclipse(d: number, far: number, soft: number, r: number = R): number {
  const blur = Math.max(1e-5, soft * far), a = Math.abs(r - blur), u = clamp01((d - a) / (r + blur - a));
  return far <= 0 ? 0 : Math.min(1, (r / blur) ** 2) * (1 - u * u * (3 - 2 * u));
}

const SHADOW = /* glsl */`
	{
		// the ball stands uBall.y above this ground; what it hides of the lamp, and of the sky
		vec3 v = uBall.xyz - vec3( vGround.x, 0.0, vGround.z );
		float far = dot( v, uLamp.xyz ), d = length( v - uLamp.xyz * far ), blur = max( uLamp.w * far, 1e-5 ), wide = fwidth( d );
		float hid = far > 0.0 ? min( 1.0, uBall.w * uBall.w / ( blur * blur ) ) * ( 1.0 - smoothstep( max( 0.0, abs( uBall.w - blur ) - wide ), uBall.w + blur + wide, d ) ) : 0.0;
		float l = length( v ), sky = min( 1.0, uBall.y * uBall.w * uBall.w / ( l * l * l ) );
		vec3 sun = reflectedLight.directDiffuse, all = reflectedLight.indirectDiffuse + sun;
		outgoingLight = clamp( ( reflectedLight.indirectDiffuse * ( 1.0 - sky * uShare.y ) + sun * ( 1.0 - hid * uShare.x ) ) / max( all, 1e-5 ), 0.0, 1.0 );
	}`;

/**
 * The shadow map's texels are half a ball across and it keeps its shadows an inch off what throws them, so on its own a ball at rest
 * would hang over the grass. This works the shadow out exactly, for every lamp in the sky, and takes away only the light the map has
 * left: inside a batter's shadow the ball throws none. High up it goes pale, as the sun is wider than the ball from there.
 */
export class BallShadow {
  readonly group = new THREE.Group();
  private readonly parts: { mesh: THREE.Mesh; ball: THREE.Vector4; lamp: THREE.Vector4; share: THREE.Vector2 }[] = [];
  constructor() {
    this.group.name = 'ball-shadow';
    const quad = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    // one for the sky and one for each lamp: the sun, or up to four masts
    for (let i = 0; i < 5; i++) {
      const u = { uBall: { value: new THREE.Vector4() }, uLamp: { value: new THREE.Vector4(0, 1, 0, 0.01) }, uShare: { value: new THREE.Vector2() } };
      const m = new THREE.MeshStandardMaterial({ roughness: 1, transparent: true, depthWrite: false, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
      patchMaterial(m, 'ball-shadow', (s) => {
        Object.assign(s.uniforms, u);
        s.vertexShader = inject(s.vertexShader, '#include <common>', 'varying vec3 vGround;');
        s.vertexShader = inject(s.vertexShader, '#include <begin_vertex>', 'vGround = ( modelMatrix * vec4( position, 1.0 ) ).xyz;');
        s.fragmentShader = inject(s.fragmentShader, '#include <common>', 'varying vec3 vGround;\nuniform vec4 uBall, uLamp;\nuniform vec2 uShare;');
        s.fragmentShader = inject(s.fragmentShader, '#include <opaque_fragment>', SHADOW, 'before');
      });
      const mesh = new THREE.Mesh(quad, m);
      mesh.renderOrder = 2; mesh.receiveShadow = true; mesh.visible = false; mesh.name = 'ball-shadow';
      this.group.add(mesh); this.parts.push({ mesh, ball: u.uBall.value, lamp: u.uLamp.value, share: u.uShare.value });
    }
  }
  hide(): void { for (const p of this.parts) p.mesh.visible = false; }

  /** `at` is the ball in the scene, `ground` the height of the turf under it, `size` how many times life-size it is drawn. */
  update(at: THREE.Vector3, ground: number, size: number, rig: ShadowRig, end: 0 | 1): void {
    const r = R * size, h = Math.max(r, at.y - ground), soft = ATMO[28] > 0.02 ? 0.014 : 0.0047, put = (i: number, x: number, z: number, half: number): void => {
      const p = this.parts[i]; p.mesh.visible = true; p.ball.set(at.x, h, at.z, r);
      p.mesh.position.set(end ? L - x : x, ground + 0.008, end ? -z : z); p.mesh.scale.set(half, 1, half);
    };
    this.hide();
    if (h < 0.5) { put(0, at.x, at.z, 0.12 + 3.4 * r + 0.3 * h); this.parts[0].share.set(0, clamp01((0.5 - h) * 5)); }
    let sum = 0;
    for (const l of rig.lights) sum += this.power(l);
    rig.lights.forEach((l, i) => {
      const mine = this.power(l) / Math.max(1e-6, sum), y = _d.y, far = h / Math.max(0.05, y), blur = soft * far;
      if (i > 3 || mine <= 0 || y < 0.05 || (r / blur) ** 2 * mine < 0.02) return;
      const run = far * Math.sqrt(1 - y * y), l2 = Math.hypot(_d.x, _d.z) || 1;
      put(i + 1, at.x - (_d.x / l2) * run, at.z - (_d.z / l2) * run, (r + blur) / y + 0.02);
      this.parts[i + 1].lamp.set(_d.x, _d.y, _d.z, soft); this.parts[i + 1].share.set(mine, 0);
    });
  }
  /** Light a lamp throws on level ground; leaves the way to it in _d. */
  private power(l: THREE.DirectionalLight): number { _d.subVectors(l.position, l.target.position).normalize(); return l.intensity * (l.color.r + l.color.g + l.color.b) * Math.max(0, _d.y); }
}
const _d = new THREE.Vector3();

// ---- seen through him -----------------------------------------------------------------------------------------------------

/** The ball where his own body or bat is in the way: a pale disc, only where something nearer has been drawn, so that he is never beaten by a ball he could not see. */
export class Glimpse {
  readonly mesh: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  constructor() {
    this.mesh = new THREE.Mesh(new THREE.CircleGeometry(1, 24), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false, depthFunc: THREE.GreaterDepth, toneMapped: false, fog: false }));
    this.mesh.name = 'ball-glimpse'; this.mesh.renderOrder = 4; this.mesh.visible = false;
  }
  update(on: boolean, ball: THREE.Object3D, cam: THREE.PerspectiveCamera, radius: number, leather: THREE.Color): void {
    this.mesh.visible = on;
    if (!on) return;
    this.mesh.position.copy(ball.position); this.mesh.scale.setScalar(radius);
    // flat to the lens, whichever end is being played from
    this.mesh.quaternion.copy(cam.quaternion); if (this.mesh.parent) this.mesh.quaternion.premultiply(_q.copy(this.mesh.parent.quaternion).invert());
    this.mesh.material.color.copy(leather).lerp(_white, 0.35);
  }
}
const _q = new THREE.Quaternion();

// ---- the smear -----------------------------------------------------------------------------------------------------------

/** What a television shutter, open for a fiftieth of a second, does to a ball: a faint smear of its own colour, as wide as it is, over the ground it has just covered. */
export const SHUTTER = 1 / 50;
/** What is left behind it for the man who has to hit it: long enough to show which way it is swinging. */
export const TAIL = 0.11;
export class Streak {
  readonly mesh: THREE.Mesh;
  private readonly n = 24;
  private readonly pos: Float32Array;
  private readonly past: number[] = [];
  private readonly u = { alpha: { value: 0.3 }, tint: { value: new THREE.Color(1, 1, 1) } };
  private clock = -1;
  constructor() {
    const g = new THREE.BufferGeometry(), n = this.n, idx: number[] = [], a = new Float32Array(n * 2), side = new Float32Array(n * 2);
    this.pos = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) { a[i * 2] = a[i * 2 + 1] = 1 - i / (n - 1); side[i * 2] = 1; side[i * 2 + 1] = -1; if (i < n - 1) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); } }
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('fade', new THREE.BufferAttribute(a, 1)); g.setAttribute('side', new THREE.BufferAttribute(side, 1)); g.setIndex(idx);
    // a round thing smeared is thickest down the middle
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: this.u, vertexShader: 'attribute float fade, side; varying vec2 f; void main(){ f = vec2( fade, side ); gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }', fragmentShader: 'varying vec2 f; uniform float alpha; uniform vec3 tint; void main(){ gl_FragColor = vec4( tint, f.x * sqrt( max( 0.0, 1.0 - f.y * f.y ) ) * alpha ); }' });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.name = 'ball-streak'; this.mesh.renderOrder = 3;
  }
  /** `wide` is the radius the ball is drawn at; `leather` its colour; `long` how many seconds of its way are left standing. */
  update(s: Stage, on: boolean, cam: THREE.PerspectiveCamera, wide: number, leather: THREE.Color, long = SHUTTER): void {
    const P = this.past;
    if (!on || s.clock < this.clock || s.clock - this.clock > 0.1) P.length = 0;
    if (on && s.clock > this.clock) { P.unshift(s.ball[0], s.ball[1], s.ball[2], s.clock); while (P.length > 12 && P[P.length - 5] < s.clock - long) P.length -= 4; }
    this.clock = s.clock;
    const count = P.length / 4, v = Math.hypot(s.way[0], s.way[1], s.way[2]);
    this.mesh.visible = on && count > 1 && v > 9;
    if (!this.mesh.visible) return;
    this.u.alpha.value = (long > SHUTTER ? 0.4 : 0.26) * clamp01((v - 9) / 16); this.u.tint.value.copy(leather).lerp(_white, 0.12);
    // the camera, in the frame of the group the streak lives in
    _c.copy(cam.position); if (s.end) { _c.x = L - _c.x; _c.z = -_c.z; }
    const open = Math.min(long, P[3] - P[P.length - 1]);
    let k = 0;
    for (let i = 0; i < this.n; i++) {
      const t = P[3] - open * (i / (this.n - 1));
      while (k < count - 2 && P[k * 4 + 7] > t) k++;
      const A = k * 4, B = A + 4, f = clamp((P[A + 3] - t) / Math.max(1e-6, P[A + 3] - P[B + 3]), 0, 1);
      _p.set(P[A] + (P[B] - P[A]) * f, P[A + 2] + (P[B + 2] - P[A + 2]) * f, -(P[A + 1] + (P[B + 1] - P[A + 1]) * f)); _w.set(P[A] - P[B], P[A + 2] - P[B + 2], P[B + 1] - P[A + 1]);
      _w.cross(_e.subVectors(_c, _p)).normalize().multiplyScalar(wide * 0.96 * (long > SHUTTER ? 1 - (0.8 * i) / (this.n - 1) : 1));
      this.pos.set([_p.x + _w.x, _p.y + _w.y, _p.z + _w.z, _p.x - _w.x, _p.y - _w.y, _p.z - _w.z], i * 6);
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
  }
}
const _c = new THREE.Vector3(), _p = new THREE.Vector3(), _w = new THREE.Vector3(), _e = new THREE.Vector3(), _white = new THREE.Color(1, 1, 1);
