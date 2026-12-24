// Everything that needs to know where a pixel was one frame ago.
//
//   MotionMap    half-size map of screen motion and distance. Still things move because the camera does, which depth and
//                two camera matrices are enough to work out. People, bats and the ball are drawn over that once more with
//                the pose they had a frame ago, so a swinging arm knows its own speed.
//   Resolve      averages the last dozen frames, each shifted by a part of a pixel, along that motion: clean edges, still
//                grass, no shimmer. Because the ball carries its own motion it is found again and not smeared.
//   Shutter      gathers colour along the motion for as long as the shutter was open.
import * as THREE from 'three';
import { HEAD, LENS_GLSL, Pass, makeTarget } from './film-kit.ts';

/** Clip space of this frame to clip space of the last one, plus this frame's shift of the pixel grid. */
export interface Travel { back: THREE.Matrix4; jitter: THREE.Vector2; clip: THREE.Vector2; now: THREE.Matrix4; was: THREE.Matrix4; shifted: THREE.Matrix4 }

const TRAVEL_GLSL = /* glsl */`
uniform mat4 uBack;
uniform vec2 uJitter;
// screen motion since the last frame, in fractions of the picture, of a still thing seen at this pixel
vec2 cameraMotion( vec2 uv, float d ) {
  vec4 p = uBack * vec4( vec3( uv, d ) * 2.0 - 1.0, 1.0 );
  return uv - uJitter - ( p.xy / p.w * 0.5 + 0.5 );
}
`;

const STILL_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tDepth;
uniform float uPan;
${LENS_GLSL}${TRAVEL_GLSL}
out highp vec4 o;
void main() {
  float d = textureLod( tDepth, v, 0.0 ).r;
  o = vec4( cameraMotion( v, d ), eyeZ( d ), - uPan );
}`;

const MOVER_VERT = /* glsl */`
in vec3 position;
#ifdef SKIN
in vec4 skinIndex;
in vec4 skinWeight;
uniform highp sampler2D tBones, tBonesWas;
mat4 bone( sampler2D t, float i ) {
  int w = textureSize( t, 0 ).x, j = int( i ) * 4, x = j % w, y = j / w;
  return mat4( texelFetch( t, ivec2( x, y ), 0 ), texelFetch( t, ivec2( x + 1, y ), 0 ), texelFetch( t, ivec2( x + 2, y ), 0 ), texelFetch( t, ivec2( x + 3, y ), 0 ) );
}
vec4 bend( sampler2D t, vec4 p ) {
  return bone( t, skinIndex.x ) * p * skinWeight.x + bone( t, skinIndex.y ) * p * skinWeight.y + bone( t, skinIndex.z ) * p * skinWeight.z + bone( t, skinIndex.w ) * p * skinWeight.w;
}
#endif
uniform mat4 uPlace, uPlaceWas, uNow, uWas, uShifted;
out vec4 vNow;
out vec4 vWas;
void main() {
  vec4 p = vec4( position, 1.0 ), q = p;
  #ifdef SKIN
  p = bend( tBones, p ); q = bend( tBonesWas, q );
  #endif
  p = uPlace * vec4( p.xyz, 1.0 ); q = uPlaceWas * vec4( q.xyz, 1.0 );
  vNow = uNow * p; vWas = uWas * q;
  gl_Position = uShifted * p;
}`;

/** What the map holds of the ball: it moves, and no shutter sees it move. */
const BALL_GLSL = '#define BALL 0.002\n';

const MOVER_FRAG = /* glsl */`
${BALL_GLSL}in vec4 vNow;
in vec4 vWas;
uniform sampler2D tDepth;
uniform vec2 uSize;
uniform float uPan, uOwn;
${LENS_GLSL}${TRAVEL_GLSL}
out highp vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  float d = textureLod( tDepth, uv, 0.0 ).r, z = eyeZ( d );
  // only where this very surface is what the picture shows
  if ( abs( z - vNow.w ) > 0.03 + 0.004 * vNow.w ) discard;
  vec2 m = vNow.w > 0.02 && vWas.w > 0.02 ? ( vNow.xy / vNow.w - vWas.xy / vWas.w ) * 0.5 : vec2( 0.0 );
  if ( dot( m, m ) > 0.12 ) m = vec2( 0.0 );                    // a jump, not a movement
  // a thing the camera is following is sharp however fast the ground goes by
  vec2 c = m - ( 1.0 - uPan ) * cameraMotion( uv, d );
  float k = min( 1.0, length( c ) / max( length( m ), 1e-6 ) );
  o = vec4( m, z, uOwn > 0.0 ? max( 0.004, k * uOwn ) : BALL );
}`;

interface Mover { source: THREE.Mesh; proxy: THREE.Mesh; u: Record<string, THREE.IUniform>; bones: THREE.DataTexture | null; seen: number; fresh: boolean }

/** Screen motion (xy), distance (z), and in w how much of the motion the shutter sees: negative for still things, BALL for the ball. */
export class MotionMap {
  readonly target = makeTarget('motion', { nearest: true });
  private readonly still: Pass;
  private readonly movers = new Map<THREE.Mesh, Mover>();
  private readonly scene = new THREE.Scene();
  private readonly shared: Record<string, THREE.IUniform>;
  private readonly solid: THREE.RawShaderMaterial;
  private readonly skinned: THREE.RawShaderMaterial;
  private readonly camera = new THREE.Camera();
  private stamp = 0;
  private lens = 1;
  private readonly eye = new THREE.Vector3();
  /** smallest height on screen worth drawing again, as a share of the picture */
  private readonly least: number;

  constructor(travel: Travel, depth: THREE.Texture, least: number) {
    this.least = least;
    const size = new THREE.Vector2(1, 1), pan = { value: 1 };
    this.shared = {
      tDepth: { value: depth }, uClip: { value: travel.clip }, uBack: { value: travel.back }, uJitter: { value: travel.jitter }, uPan: pan, uSize: { value: size },
      uNow: { value: travel.now }, uWas: { value: travel.was }, uShifted: { value: travel.shifted },
    };
    this.still = new Pass('film-still', STILL_FRAG, this.shared);
    const make = (skin: boolean): THREE.RawShaderMaterial => new THREE.RawShaderMaterial({
      name: 'film-mover', glslVersion: THREE.GLSL3, vertexShader: MOVER_VERT, fragmentShader: `${HEAD}${MOVER_FRAG}`, defines: skin ? { SKIN: 1 } : {},
      depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, blending: THREE.NoBlending,
    });
    this.solid = make(false); this.skinned = make(true);
    this.scene.matrixWorldAutoUpdate = false;
  }

  setSize(w: number, h: number): void { this.target.setSize(w, h); (this.shared.uSize.value as THREE.Vector2).set(w, h); }

  /** `root` holds the things that move by themselves; `pan` is how much of the camera's own motion the shutter sees. */
  render(r: THREE.WebGLRenderer, root: THREE.Object3D | null, camera: THREE.PerspectiveCamera, pan: number, cut: boolean): void {
    this.shared.uPan.value = pan;
    this.still.draw(r, this.target);
    this.stamp++;
    if (!root) return;
    this.lens = 1 / Math.tan((camera.fov * Math.PI) / 360);
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    if (root.visible) root.traverseVisible(this.visit);
    let any = false;
    for (const m of this.movers.values()) {
      m.proxy.visible = m.seen === this.stamp && !m.fresh && !cut;
      any ||= m.proxy.visible;
      if (this.stamp - m.seen > 600) this.forget(m);
    }
    if (any) { r.setRenderTarget(this.target); r.render(this.scene, this.camera); }
    for (const m of this.movers.values()) if (m.seen === this.stamp) this.remember(m);
  }

  private readonly visit = (o: THREE.Object3D): void => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as THREE.Material | THREE.Material[], first = Array.isArray(mat) ? mat[0] : mat;
    if (first.transparent) return;
    if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
    const e = mesh.matrixWorld.elements, dx = e[12] - this.eye.x, dy = e[13] - this.eye.y, dz = e[14] - this.eye.z;
    const k = Math.hypot(e[0], e[1], e[2]) * mesh.geometry.boundingSphere!.radius * this.lens / Math.max(0.05, Math.hypot(dx, dy, dz));
    if (k < this.least) return;
    let m = this.movers.get(mesh);
    if (!m) this.movers.set(mesh, m = this.meet(mesh));
    m.fresh = m.seen !== this.stamp - 1;
    m.seen = this.stamp;
    m.proxy.geometry = mesh.geometry;
    // the ball stays a ball: it goes further between two frames than it is wide, and smeared over that it is a bubble of
    // glass. Its streak at full speed is a thing of its own (ball-look.ts)
    m.u.uOwn.value = mesh.geometry.boundingSphere!.radius * Math.hypot(e[0], e[1], e[2]) < 0.16 ? 0 : 1;
    (m.u.uPlace.value as THREE.Matrix4).copy(mesh.matrixWorld);
  };

  private meet(source: THREE.Mesh): Mover {
    const skin = (source as THREE.SkinnedMesh).isSkinnedMesh === true, live = skin ? (source as THREE.SkinnedMesh).skeleton.boneTexture : null;
    const u: Record<string, THREE.IUniform> = { ...this.shared, uPlace: { value: new THREE.Matrix4() }, uPlaceWas: { value: new THREE.Matrix4() }, uOwn: { value: 1 } };
    let bones: THREE.DataTexture | null = null;
    if (live) {
      const { width, height, data } = live.image as unknown as { width: number; height: number; data: Float32Array };
      bones = new THREE.DataTexture(new Float32Array(data), width, height, THREE.RGBAFormat, THREE.FloatType);
      u.tBones = { value: live }; u.tBonesWas = { value: bones };
    }
    const material = (live ? this.skinned : this.solid).clone();
    material.uniforms = u;
    const proxy = new THREE.Mesh(source.geometry, material);
    proxy.frustumCulled = false; proxy.matrixAutoUpdate = false;
    this.scene.add(proxy);
    return { source, proxy, u, bones, seen: 0, fresh: true };
  }
  private remember(m: Mover): void {
    (m.u.uPlaceWas.value as THREE.Matrix4).copy(m.source.matrixWorld);
    if (m.bones) { (m.bones.image.data as Float32Array).set((m.u.tBones.value as THREE.DataTexture).image.data as Float32Array); m.bones.needsUpdate = true; }
  }
  private forget(m: Mover): void { m.proxy.removeFromParent(); (m.proxy.material as THREE.Material).dispose(); m.bones?.dispose(); this.movers.delete(m.source); }

  dispose(): void { for (const m of [...this.movers.values()]) this.forget(m); this.still.dispose(); this.solid.dispose(); this.skinned.dispose(); this.target.dispose(); }
}

// (the history keeps in its alpha where the ball was: 0 there, 1 everywhere else)
const RESOLVE_FRAG = /* glsl */`
${BALL_GLSL}in vec2 v;
uniform sampler2D tNow, tOld, tDepth, tMotion;
uniform vec4 uSize;                                   // width, height and their inverses
uniform float uHave, uShare, uFrozen;
${LENS_GLSL}${TRAVEL_GLSL}
out highp vec4 o;
vec3 toY( vec3 c ) { return vec3( dot( c, vec3( 0.25, 0.5, 0.25 ) ), dot( c, vec3( 0.5, 0.0, - 0.5 ) ), dot( c, vec3( - 0.25, 0.5, - 0.25 ) ) ); }
vec3 ofY( vec3 c ) { float t = c.x - c.z; return vec3( t + c.y, c.x + c.z, t - c.y ); }
// averaging happens in a range where one glint cannot outweigh its whole neighbourhood
vec3 squash( vec3 c ) { return c / ( 1.0 + max( c.r, max( c.g, c.b ) ) ); }
vec3 unsquash( vec3 c ) { return c / max( 1.0 - max( c.r, max( c.g, c.b ) ), 1.0 / 400.0 ); }
vec3 now( vec2 uv ) { return squash( clamp( textureLod( tNow, uv, 0.0 ).rgb, 0.0, 380.0 ) ); }
vec3 old( vec2 uv, out float free ) {
  // five taps of a Catmull-Rom filter: bilinear history would go soft within a second
  vec2 p = uv * uSize.xy, c = floor( p - 0.5 ) + 0.5, f = p - c, f2 = f * f, f3 = f2 * f;
  vec2 w0 = f2 - 0.5 * ( f3 + f ), w1 = 1.5 * f3 - 2.5 * f2 + 1.0, w3 = 0.5 * ( f3 - f2 ), w2 = 1.0 - w0 - w1 - w3, w12 = w1 + w2;
  vec2 a = ( c - 1.0 ) * uSize.zw, b = ( c + w2 / w12 ) * uSize.zw, d = ( c + 2.0 ) * uSize.zw;
  vec4 t0 = textureLod( tOld, vec2( b.x, a.y ), 0.0 ), t1 = textureLod( tOld, vec2( a.x, b.y ), 0.0 ), t2 = textureLod( tOld, b, 0.0 ), t3 = textureLod( tOld, vec2( d.x, b.y ), 0.0 ), t4 = textureLod( tOld, vec2( b.x, d.y ), 0.0 );
  free = min( min( min( t0.a, t1.a ), min( t2.a, t3.a ) ), t4.a );
  vec4 s = vec4( t0.rgb, 1.0 ) * w12.x * w0.y + vec4( t1.rgb, 1.0 ) * w0.x * w12.y + vec4( t2.rgb, 1.0 ) * w12.x * w12.y + vec4( t3.rgb, 1.0 ) * w3.x * w12.y + vec4( t4.rgb, 1.0 ) * w12.x * w3.y;
  return max( s.rgb / s.a, 0.0 );
}
void main() {
  vec2 px = uSize.zw, shift = uJitter * uSize.xy;
  vec3 m1 = vec3( 0.0 ), m2 = vec3( 0.0 ), lo = vec3( 9.0 ), hi = vec3( - 9.0 ), sum = vec3( 0.0 );
  float w = 0.0, near = 1.0; vec2 at = v;
  for ( int j = - 1; j <= 1; j ++ ) for ( int i = - 1; i <= 1; i ++ ) {
    vec2 q = vec2( i, j ), uv = v + q * px;
    vec3 c = toY( now( uv ) );
    float k = exp( - 2.3 * dot( q - shift, q - shift ) ), d = textureLod( tDepth, uv, 0.0 ).r;
    sum += c * k; w += k; m1 += c; m2 += c * c; lo = min( lo, c ); hi = max( hi, c );
    if ( d < near ) { near = d; at = uv; }
  }
  vec3 c = sum / w;
  m1 /= 9.0;
  vec4 mover = textureLod( tMotion, at, 0.0 );
  float other = mover.w > 0.0 && mover.w < BALL * 1.5 ? 0.0 : 1.0, free;
  mover *= 1.0 - uFrozen;
  vec2 move = mover.w > 0.0 ? mover.xy : cameraMotion( at, near ), from = v - move;
  float px1 = length( move * uSize.xy );
  if ( uHave < 0.5 || any( lessThan( from, vec2( 0.0 ) ) ) || any( greaterThan( from, vec2( 1.0 ) ) ) ) { o = vec4( unsquash( ofY( c ) ), other ); return; }
  vec3 dev = sqrt( max( m2 / 9.0 - m1 * m1, 0.0 ) ) * mix( 1.35, 0.95, clamp( px1 * 0.2, 0.0, 1.0 ) );
  vec3 h = toY( squash( min( old( from, free ), 380.0 ) ) ), a = max( lo, m1 - dev ), b = min( hi, m1 + dev );
  // pull the past back towards what is possible here, along the line to the middle
  vec3 mid = ( a + b ) * 0.5, ext = ( b - a ) * 0.5 + 1e-4, r = abs( h - mid ) / ext;
  float over = max( r.x, max( r.y, r.z ) );
  if ( over > 1.0 ) h = mid + ( h - mid ) / over;
  float share = mix( uShare, 0.2, clamp( px1 / 24.0, 0.0, 1.0 ) );
  share = mix( share, 0.35, clamp( ( over - 1.0 ) * 0.22, 0.0, 1.0 ) * ( mover.w > 0.0 ? 1.0 : 0.45 ) );
  // grass that the ball hid a moment ago has no past worth keeping: it would show a pale disc for a dozen frames
  share = mix( share, 1.0, other * clamp( 2.0 - 2.0 * free, 0.0, 1.0 ) );
  o = vec4( unsquash( max( ofY( mix( h, c, share ) ), 0.0 ) ), other );
}`;

/** Temporal anti-aliasing. Two histories take turns. */
export class Resolve {
  private a = makeTarget('history-a');
  private b = makeTarget('history-b');
  private readonly pass: Pass;
  private have = false;
  private n = 0;

  constructor(travel: Travel, depth: THREE.Texture, motion: THREE.Texture) {
    this.pass = new Pass('film-resolve', RESOLVE_FRAG, {
      tNow: { value: null }, tOld: { value: null }, tDepth: { value: depth }, tMotion: { value: motion }, uSize: { value: new THREE.Vector4() }, uHave: { value: 0 }, uShare: { value: 0.08 }, uFrozen: { value: 0 },
      uClip: { value: travel.clip }, uBack: { value: travel.back }, uJitter: { value: travel.jitter },
    });
  }
  setSize(w: number, h: number): void { this.a.setSize(w, h); this.b.setSize(w, h); (this.pass.u.uSize.value as THREE.Vector4).set(w, h, 1 / w, 1 / h); this.have = false; }
  forget(): void { this.have = false; }

  /** `frozen`: another look at the same moment, so nothing has moved. */
  render(r: THREE.WebGLRenderer, now: THREE.Texture, frozen: boolean): THREE.WebGLRenderTarget {
    const u = this.pass.u;
    u.uFrozen.value = frozen ? 1 : 0;
    this.n = this.have ? this.n + 1 : 0;
    u.tNow.value = now; u.tOld.value = this.a.texture; u.uHave.value = this.have ? 1 : 0;
    // a plain average until there are enough frames for a running one
    u.uShare.value = Math.max(0.075, 1 / (this.n + 1));
    this.pass.draw(r, this.b);
    [this.a, this.b] = [this.b, this.a];
    this.have = true;
    return this.a;
  }
  dispose(): void { this.a.dispose(); this.b.dispose(); this.pass.dispose(); }
}

const TILE_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tMotion;
uniform vec2 uTile;                                   // size of one tile, as a share of the picture
uniform float uOpen;
out highp vec4 o;
void main() {
  vec2 best = vec2( 0.0 ); float len = 0.0;
  for ( int j = 0; j < 20; j ++ ) for ( int i = 0; i < 20; i ++ ) {
    vec4 m = textureLod( tMotion, v + ( ( vec2( i, j ) + 0.5 ) / 20.0 - 0.5 ) * uTile, 0.0 );
    vec2 q = m.xy * abs( m.w ); float l = dot( q, q );
    if ( l > len ) { len = l; best = q; }
  }
  o = vec4( best * uOpen, 0.0, 1.0 );
}`;
const SPREAD_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tTile;
uniform vec2 uTile;
out highp vec4 o;
void main() {
  vec2 best = vec2( 0.0 ); float len = 0.0;
  for ( int j = - 1; j <= 1; j ++ ) for ( int i = - 1; i <= 1; i ++ ) {
    vec2 q = textureLod( tTile, v + vec2( i, j ) * uTile, 0.0 ).xy; float l = dot( q, q );
    if ( l > len ) { len = l; best = q; }
  }
  o = vec4( best, 0.0, 1.0 );
}`;
const SHUTTER_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tColor, tMotion, tTile, tDepth;
uniform vec4 uSize;
uniform vec2 uTile;
uniform float uOpen, uMost, uSeed, uRough;
${LENS_GLSL}
out highp vec4 o;
float noise( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) + uSeed ) ); }
void main() {
  // without frames to average with, the grain of the taps has to stay fine
  float n = 0.5 + ( noise( gl_FragCoord.xy ) - 0.5 ) * uRough;
  vec3 c = textureLod( tColor, v, 0.0 ).rgb;
  // the fastest thing near here, looked up a little off so that the tiles never show
  vec2 far = textureLod( tTile, v + ( vec2( n, noise( gl_FragCoord.yx + 17.0 ) ) - 0.5 ) * uTile * 0.5, 0.0 ).xy;
  float len = length( far * uSize.xy );
  if ( len < 1.0 ) { o = vec4( c, 1.0 ); return; }
  far *= min( 1.0, uMost / len ); len = min( len, uMost );
  // The map is half size: at an outline take the motion of the texel that belongs to this side of it, or the ground
  // behind a leg would be smeared into the leg.
  float here = eyeZ( textureLod( tDepth, v, 0.0 ).r ), best = 1e9, most = 0.0; vec4 m = vec4( 0.0 ), rim = m;
  for ( int j = 0; j < 2; j ++ ) for ( int i = 0; i < 2; i ++ ) {
    vec4 s = textureLod( tMotion, v + ( vec2( i, j ) * 2.0 - 1.0 ) * uSize.zw, 0.0 ); float e = abs( s.z - here ) - ( s.w > 0.0 ? 0.002 : 0.0 );
    if ( e < best ) { best = e; m = s; }
    float go = s.w > 0.0 && s.z < here - 0.08 ? length( s.xy * s.w * uOpen * uSize.xy ) : 0.0;
    if ( go > most ) { most = go; rim = s; }
  }
  // the pixel beside a fast thing has some of its colour in it from the averaging: it goes with the thing, or a thin
  // sharp outline of the bat would be left standing round its own blur
  if ( most > length( m.xy * m.w * uOpen * uSize.xy ) + 1.0 ) { m = rim; here = rim.z; }
  m.z = here;
  float own = min( uMost, length( m.xy * m.w * uOpen * uSize.xy ) ), tame = 0.5 * ( 1.0 - uRough ), w = 1.0 / ( 0.6 + own ) / ( 1.0 + luma( c ) * tame );
  // taps lean to either side of the path in turn, so that the steps of a jagged rim do not become the teeth of a comb
  vec2 aside = normalize( vec2( - far.y * uSize.y, far.x * uSize.x ) ) * uSize.zw * 1.6 * ( 1.0 - uRough );
  vec3 sum = c * w;
  for ( int i = 0; i < TAPS; i ++ ) {
    float t = ( float( i ) + n ) / float( TAPS ) - 0.5;
    vec2 uv = v + far * t; float away = abs( t ) * len;
    vec4 s = textureLod( tMotion, uv, 0.0 );
    float his = min( uMost, length( s.xy * s.w * uOpen * uSize.xy ) );
    float front = clamp( 1.0 - ( s.z - m.z ) / ( 0.12 + 0.02 * m.z ), 0.0, 1.0 ), back = clamp( 1.0 - ( m.z - s.z ) / ( 0.12 + 0.02 * m.z ), 0.0, 1.0 );
    // things in front sweep across this pixel; where this pixel itself moves, what is behind shows through
    float k = front * clamp( 1.0 - ( away - his * 0.5 ), 0.0, 1.0 ) * min( 1.0, 6.0 / ( 1.0 + his ) + 0.25 ) + back * clamp( 1.0 - ( away - own * 0.5 ), 0.0, 1.0 );
    k *= len / float( TAPS ) / ( 1.0 + 0.5 * his );
    vec3 a = textureLod( tColor, uv + aside * ( ( i & 1 ) == 0 ? 1.0 : - 1.0 ), 0.0 ).rgb;
    k /= 1.0 + luma( a ) * tame;                      // few taps would turn a thin bright rim into a row of dots
    sum += a * k; w += k;
  }
  o = vec4( sum / w, 1.0 );
}`;

/** Motion blur by shutter angle. */
export class Shutter {
  private readonly tiles = makeTarget('motion-tiles', { nearest: true });
  private readonly wide = makeTarget('motion-wide');
  private readonly tile: Pass; private readonly spread: Pass; private readonly gather: Pass;

  constructor(motion: THREE.Texture, depth: THREE.Texture, clip: THREE.Vector2, taps: number, rough: number) {
    const size = { value: new THREE.Vector2() };
    this.tile = new Pass('film-tile', TILE_FRAG, { tMotion: { value: motion }, uTile: size, uOpen: { value: 0.5 } });
    this.spread = new Pass('film-spread', SPREAD_FRAG, { tTile: { value: this.tiles.texture }, uTile: size });
    this.gather = new Pass('film-shutter', SHUTTER_FRAG, {
      tColor: { value: null }, tMotion: { value: motion }, tTile: { value: this.wide.texture }, uSize: { value: new THREE.Vector4() }, uTile: size, uOpen: { value: 0.5 }, uMost: { value: 32 }, uSeed: { value: 0 }, uRough: { value: rough }, tDepth: { value: depth }, uClip: { value: clip },
    }, { defines: { TAPS: taps } });
  }
  setSize(w: number, h: number): void {
    const rows = 24, cols = Math.max(4, Math.round((rows * w) / h));
    this.tiles.setSize(cols, rows); this.wide.setSize(cols, rows);
    (this.tile.u.uTile.value as THREE.Vector2).set(1 / cols, 1 / rows);
    (this.gather.u.uSize.value as THREE.Vector4).set(w, h, 1 / w, 1 / h);
    this.gather.u.uMost.value = (h / rows) * 1.6;
  }
  /** `open` is the part of the time between frames the shutter is open. */
  render(r: THREE.WebGLRenderer, color: THREE.Texture, out: THREE.WebGLRenderTarget, open: number, seed: number): void {
    this.tile.u.uOpen.value = open; this.gather.u.uOpen.value = open; this.gather.u.uSeed.value = seed; this.gather.u.tColor.value = color;
    this.tile.draw(r, this.tiles); this.spread.draw(r, this.wide); this.gather.draw(r, out);
  }
  dispose(): void { for (const x of [this.tiles, this.wide, this.tile, this.spread, this.gather]) x.dispose(); }
}
