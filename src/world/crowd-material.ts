// How the crowd is moved and painted, all of it on the graphics card.
//
// Each frame one small pass writes every spectator's bones into a texture, a row for each person: it picks what they are
// doing from the clip texture, lets events take them over with their own delay, and turns their heads to the ball. The
// drawing programs then only have to look bones up. Nothing here costs the processor more than a handful of uniforms.
import * as THREE from 'three';
import { inject, patchMaterial } from '../core/shading.ts';
import { ACTIONS, clipOf, loopOf, type ClipSet } from './crowd-clips.ts';
import type { CrowdPack, Outfit, PackedMesh } from './crowd-pack.ts';
import { BONES } from './crowd-rig.ts';
import { FIELD } from './site-plan.ts';

/** Texels of a person's row in the people texture. */
export const ROW = {
  place: 0, body: 1, wear: 2, top: 3, bottom: 4, hair: 5, skin: 6, shoes: 7, hat: 8, accent: 9, second: 10, pose: 11, acts: 12, stand: 13, walk: 14, more: 15, mini: 16, width: 17,
} as const;
export const EVENTS = 3;
const PALETTE_W = BONES * 2 + 2, REST_W = BONES + 3;

const POSE_FRAG = /* glsl */`
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D uClips, uTable, uPeople, uRest;
uniform vec4 uEvents[ ${EVENTS} ];   // when, what (0 clap, 1 cheer, 2 gasp), how many join in, where from
uniform vec4 uBall[ 3 ];             // the ball as quick, ordinary and slow eyes have it
uniform float uTime;
out vec4 outTexel;
struct Pose { vec4 q; vec3 p; };
int who; int shape;
vec4 person( int k ) { return texelFetch( uPeople, ivec2( k, who ), 0 ); }
float hash( float a, float b ) { vec3 p = fract( vec3( a, b, a + b ) * vec3( 0.1031, 0.1130, 0.0973 ) ); p += dot( p, p.yzx + 33.33 ); return fract( ( p.x + p.y ) * p.z ); }
float ease( float a, float b, float v ) { return smoothstep( a, b, v ); }
vec3 turn( vec4 q, vec3 v ) { return v + 2.0 * cross( q.xyz, cross( q.xyz, v ) + q.w * v ); }
vec4 mulq( vec4 a, vec4 b ) { return vec4( a.w * b.xyz + b.w * a.xyz + cross( a.xyz, b.xyz ), a.w * b.w - dot( a.xyz, b.xyz ) ); }
Pose blend( Pose a, Pose b, float t ) { if ( dot( a.q, b.q ) < 0.0 ) b.q = - b.q; return Pose( normalize( mix( a.q, b.q, t ) ), mix( a.p, b.p, t ) ); }
Pose cell( int frame, int bone ) {
  int i = ( ( shape * FRAMES + frame ) * ${BONES} + bone ) * 2;
  return Pose( texelFetch( uClips, ivec2( i % CLIP_W, i / CLIP_W ), 0 ), texelFetch( uClips, ivec2( ( i + 1 ) % CLIP_W, ( i + 1 ) / CLIP_W ), 0 ).xyz );
}
// \`at\` counts frames; loops wrap, the rest stop at their ends
Pose play( int clip, float at, bool wrap, int bone ) {
  vec4 t = texelFetch( uTable, ivec2( clip, 0 ), 0 );
  int n = int( t.y );
  at = wrap ? mod( at, t.y ) : clamp( at, 0.0, t.y - 1.001 );
  int f = int( floor( at ) ), g = f + 1; if ( g >= n ) g = wrap ? 0 : n - 1;
  return blend( cell( int( t.x ) + f, bone ), cell( int( t.x ) + g, bone ), at - float( f ) );
}
float rate( int clip ) { return texelFetch( uTable, ivec2( clip, 0 ), 0 ).z; }
float heed( int clip ) { return texelFetch( uTable, ivec2( clip, 0 ), 0 ).w; }

// everything about this moment that is the same for all bones of one person
vec4 aPose, aStand, aWalk, aMore, aPlace;
int nowClip, wasClip, base; float nowAt, wasAt, fade, seed;
float evW[ ${EVENTS} ], evRise[ ${EVENTS} ], evLoop[ ${EVENTS} ], evAt[ ${EVENTS} ]; int evClip[ ${EVENTS} ], evKind[ ${EVENTS} ];
float walkW, walkAt;

void moment() {
  aPlace = person( ${ROW.place} ); aPose = person( ${ROW.pose} ); aStand = person( ${ROW.stand} ); aWalk = person( ${ROW.walk} ); aMore = person( ${ROW.more} );
  shape = int( aPose.y ); base = int( aPose.x ) * ${ACTIONS.length}; seed = aPose.w;
  float span = 8.0 + 7.0 * hash( seed, 3.7 ), clock = uTime / span + seed * 7.31, slot = floor( clock ), since = ( clock - slot ) * span, pace = 0.9 + 0.2 * hash( seed, 9.1 );
  vec4 acts = person( ${ROW.acts} );
  int a = int( hash( slot, seed * 61.0 ) * 8.0 ), b = int( hash( slot - 1.0, seed * 61.0 ) * 8.0 );
  float pa = acts[ a >> 1 ], pb = acts[ b >> 1 ];
  nowClip = base + int( ( a & 1 ) == 0 ? mod( pa, 32.0 ) : floor( pa / 32.0 ) ); wasClip = base + int( ( b & 1 ) == 0 ? mod( pb, 32.0 ) : floor( pb / 32.0 ) );
  nowAt = since * rate( nowClip ) * pace; wasAt = ( since + span ) * rate( wasClip ) * pace; fade = ease( 0.0, 1.1, since );

  float side = atan( aPlace.z, aPlace.x - ${FIELD.cx.toFixed(2)} );
  for ( int i = 0; i < ${EVENTS}; i ++ ) {
    vec4 e = uEvents[ i ];
    float h = hash( seed * 13.0, e.x ), away = abs( mod( side - e.w + 3.14159, 6.28318 ) - 3.14159 ) / 3.14159, late = aPose.z;
    int kind = int( e.y + 0.5 );
    // those who do not get up for it still put their hands together
    if ( kind == 1 && ( h > e.z || aStand.w > 0.5 ) ) kind = 0;
    float share = int( e.y + 0.5 ) == 1 ? e.z * 1.5 : e.z, t = uTime - e.x - ( kind == 1 ? late * 0.8 + away * 0.8 : kind == 2 ? late * 0.45 : late * 1.2 + away * 1.5 );
    evW[ i ] = 0.0; evRise[ i ] = 0.0; evLoop[ i ] = 0.0; evKind[ i ] = kind; evAt[ i ] = 0.0; evClip[ i ] = base;
    if ( h > share || t < 0.0 || e.x < 0.0 || aStand.w > 1.5 || aWalk.w > 0.0 ) continue;
    float own = hash( h * 91.0, seed );
    if ( kind == 1 ) {
      float up = 0.95 + 0.35 * own, stay = 2.6 + 3.0 * e.z + 3.4 * own, down = 1.7, end = up + stay;
      evW[ i ] = ease( 0.0, 0.2, t ) * ( 1.0 - ease( end + down - 0.05, end + down + 0.5, t ) );
      evRise[ i ] = 12.99 * ( t < up ? t / up : 1.0 - ease( 0.0, 1.0, clamp( ( t - end ) / down, 0.0, 1.0 ) ) );
      evLoop[ i ] = ease( up * 0.42, up + 0.05, t ) * ( 1.0 - ease( end - 0.15, end + 0.35, t ) );
      evClip[ i ] = int( aMore.x ); evAt[ i ] = ( t + seed * 9.0 ) * rate( evClip[ i ] ) * ( 0.88 + 0.24 * own );
    } else {
      float stay = kind == 2 ? 1.1 + 1.3 * own : 1.6 + 2.4 * e.z + 2.4 * own;
      evW[ i ] = ease( 0.0, kind == 2 ? 0.28 : 0.4, t ) * ( 1.0 - ease( stay, stay + 0.7, t ) );
      // a near thing takes people differently: hands to the head or the mouth, a finger pointing at it, or only an open mouth
      evClip[ i ] = base + ( kind != 2 ? ${ACTIONS.indexOf('clap')} : own < 0.46 ? ${ACTIONS.indexOf('gasp')} : own < 0.62 ? ${ACTIONS.indexOf('point')} : own < 0.78 ? ${ACTIONS.indexOf('talk')} : 0 );
      evAt[ i ] = ( t + seed * 5.0 ) * rate( evClip[ i ] ) * ( kind == 2 ? 1.0 : 0.8 + 0.34 * own );
    }
  }
}

// people out for a stroll go back and forth along the bank; the step is taken from the ground covered, so feet never slide
void stroll() {
  walkW = 0.0; walkAt = 0.0;
  if ( aWalk.w <= 0.0 ) return;
  float v = aWalk.w, len = aWalk.y, ramp = 0.55, go = len / v + ramp, rest = 1.6 + aMore.w, cyc = 2.0 * ( go + rest ), t = mod( uTime + aPose.z * 40.0, cyc ), back = step( cyc * 0.5, t );
  t -= back * cyc * 0.5;
  float k = min( t, go ), s = k < ramp ? v * k * k / ( 2.0 * ramp ) : k < go - ramp ? v * ( k - ramp * 0.5 ) : len - v * ( go - k ) * ( go - k ) / ( 2.0 * ramp );
  walkW = clamp( min( k, go - k ) / ramp, 0.0, 1.0 ); walkW = ease( 0.0, 0.75, walkW ); walkAt = s / aMore.y;
  float way = mix( s, len - s, back ), a = aWalk.x, A = ${FIELD.rx.toFixed(1)} + aWalk.z, B = ${FIELD.rz.toFixed(1)} + aWalk.z;
  a += way / length( vec2( A * sin( a ), B * cos( a ) ) );
  vec2 n = normalize( vec2( cos( a ) / A, sin( a ) / B ) ), p = vec2( A * cos( a ), B * sin( a ) );
  aPlace.x = p.x + ${FIELD.cx.toFixed(2)}; aPlace.z = p.y;
  // the front of a figure is +z; turning takes place over the pause, by way of the cricket
  vec2 d = vec2( - n.y, n.x ); float ahead = atan( d.x, d.y ), about = ease( go + 0.1, go + rest - 0.1, t ), side = back > 0.5 ? about : 1.0 - about;
  float inward = atan( - n.x, - n.y ), w = mod( inward - ahead + 3.14159, 6.28318 ) - 3.14159;
  aPlace.w = ahead + ( t < go ? back * 2.0 * w : ( back > 0.5 ? 2.0 * w - about * 2.0 * w : about * 2.0 * w ) );
}

Pose bone( int b ) {
  Pose r = blend( play( wasClip, wasAt, true, b ), play( nowClip, nowAt, true, b ), fade );
  for ( int i = 0; i < ${EVENTS}; i ++ ) {
    if ( evW[ i ] <= 0.0 ) continue;
    Pose e;
    if ( evKind[ i ] == 1 ) {
      e = play( base + ${ACTIONS.indexOf('rise')}, evRise[ i ], false, b );
      if ( evLoop[ i ] > 0.0 ) { Pose l = play( evClip[ i ], evAt[ i ], true, b ); l.p.yz += aStand.xy; e = blend( e, l, evLoop[ i ] ); }
    } else e = play( evClip[ i ], evAt[ i ], true, b );
    r = blend( r, e, evW[ i ] );
  }
  if ( walkW > 0.0 ) r = blend( r, play( int( aMore.x ), walkAt * texelFetch( uTable, ivec2( int( aMore.x ), 0 ), 0 ).y, true, b ), walkW );
  return r;
}
float attention() {
  float h = mix( heed( wasClip ), heed( nowClip ), fade );
  for ( int i = 0; i < ${EVENTS}; i ++ ) h = mix( h, heed( evClip[ i ] ), evW[ i ] );
  return mix( h, 0.45, walkW );
}
vec4 about( vec3 axis, float a ) { return vec4( axis * sin( a * 0.5 ), cos( a * 0.5 ) ); }

void main() {
  int col = int( gl_FragCoord.x ); who = int( gl_FragCoord.y );
  moment(); stroll();
  if ( col >= ${BONES * 2} ) {
    if ( col == ${BONES * 2} ) { outTexel = aPlace; return; }
    // mouth open, what the right hand is busy with
    float shout = 0.0, free = fade > 0.5 ? 1.0 : 0.0, busy = 0.0, cheer = 0.0; int act = ( fade > 0.5 ? nowClip : wasClip ) - base;
    for ( int i = 0; i < ${EVENTS}; i ++ ) { shout = max( shout, evW[ i ] * ( evKind[ i ] == 1 ? 0.55 + 0.45 * sin( uTime * 5.0 + seed * 40.0 ) : evKind[ i ] == 2 ? 0.6 : 0.0 ) ); busy = max( busy, evW[ i ] ); if ( evKind[ i ] == 1 ) cheer = max( cheer, evW[ i ] ); }
    float hand = act == ${ACTIONS.indexOf('drink')} || act == ${ACTIONS.indexOf('hold')} ? 1.0 : act == ${ACTIONS.indexOf('phone')} ? 2.0 : 0.0;
    if ( busy > 0.4 ) hand = cheer > 0.4 ? 3.0 : 0.0;
    float hat = 0.0;
    for ( int i = 0; i < ${EVENTS}; i ++ ) if ( evKind[ i ] == 1 && evClip[ i ] == ${loopOf('hat')} ) hat = max( hat, evW[ i ] * ease( 0.35, 0.9, evLoop[ i ] ) );
    if ( act == ${ACTIONS.indexOf('talk')} ) shout = max( shout, ( 1.0 - busy ) * 0.3 * max( 0.0, sin( uTime * 9.0 + seed * 50.0 ) * sin( uTime * 2.3 + seed * 20.0 ) ) );
    outTexel = vec4( shout, hand, hat, 0.0 );
    return;
  }
  int b = col >> 1; Pose me = bone( b );
  // heads follow the ball: worked out in the person's own frame, mirrored people included
  if ( b >= 1 && ( b < 19 || ( b >= 25 && b < 31 ) ) ) {
    Pose head = bone( 4 ), hips = bone( 0 );
    vec4 body = person( ${ROW.body} ), eye = uBall[ int( hash( seed, 21.0 ) * 3.0 ) ];
    vec3 to = eye.xyz - ( aPlace.xyz + vec3( 0.0, head.p.y * body.y, 0.0 ) );
    float c = cos( aPlace.w ), s = sin( aPlace.w ); to = vec3( c * to.x - s * to.z, to.y, s * to.x + c * to.z ); to.x *= body.w;
    vec3 f = turn( head.q, vec3( 0.0, 0.0, 1.0 ) );
    float heeds = attention() * eye.w, yaw0 = atan( f.x, f.z ), yaw1 = clamp( atan( to.x, to.z ), -1.25, 1.25 ), flat1 = length( to.xz );
    // looking right behind oneself is not worth the trouble
    if ( to.z < - 0.4 * flat1 ) heeds *= 0.25;
    float dy = ( yaw1 - yaw0 ) * heeds, dp = ( clamp( - atan( to.y, max( flat1, 0.5 ) ), -0.75, 0.6 ) - asin( clamp( - f.y, -1.0, 1.0 ) ) ) * heeds;
    float trunk = aStand.z * ( b == 1 ? 0.5 : 1.0 ) * dy;
    vec4 qt = about( vec3( 0.0, 1.0, 0.0 ), trunk );
    me.p = hips.p + turn( qt, me.p - hips.p ); me.q = mulq( qt, me.q );
    if ( b == 3 || b == 4 ) {
      Pose neck = bone( 3 ); vec3 np = hips.p + turn( qt, neck.p - hips.p ), side = vec3( cos( yaw0 + dy ), 0.0, - sin( yaw0 + dy ) );
      vec4 qn = mulq( about( side, dp * 0.4 ), about( vec3( 0.0, 1.0, 0.0 ), ( dy - trunk ) * 0.45 ) ), qh = mulq( about( side, dp ), about( vec3( 0.0, 1.0, 0.0 ), dy - trunk ) );
      if ( b == 4 ) { me.p = np + turn( qn, me.p - np ); me.q = mulq( qh, me.q ); } else me.q = mulq( qn, me.q );
    }
  }
  outTexel = ( col & 1 ) == 0 ? me.q : vec4( me.p - turn( me.q, texelFetch( uRest, ivec2( b, shape ), 0 ).xyz ), 0.0 );
}`;

export interface PoseUniforms { uTime: { value: number }; uEvents: { value: THREE.Vector4[] }; uBall: { value: THREE.Vector4[] } }
export class PosePass {
  readonly target: THREE.WebGLRenderTarget;
  readonly uniforms: PoseUniforms;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly material: THREE.RawShaderMaterial;
  private readonly quad: THREE.BufferGeometry;
  /** joints at rest, and where a hat goes when it is waved */ readonly rest: THREE.DataTexture;

  constructor(pack: CrowdPack, clips: ClipSet, people: THREE.DataTexture, count: number) {
    const helper = [6, 7, 8, 13, 14, 15, 19, 20, 22, 23], rest = new Float32Array(REST_W * pack.shapes.length * 4);
    pack.shapes.forEach((s, i) => { for (let b = 0; b < BONES; b++) { const j = b < 25 ? b : helper[b - 25]; for (let c = 0; c < 3; c++) rest[(i * REST_W + b) * 4 + c] = s.joints[j * 3 + c]; } for (let c = 0; c < 3; c++) { rest[(i * REST_W + BONES) * 4 + c] = s.hand[1][3 + c]; rest[(i * REST_W + BONES + 1) * 4 + c] = s.hand[1][9 + c]; rest[(i * REST_W + BONES + 2) * 4 + c] = s.crown[c]; } });
    this.rest = new THREE.DataTexture(rest, REST_W, pack.shapes.length, THREE.RGBAFormat, THREE.FloatType); this.rest.needsUpdate = true;
    this.target = new THREE.WebGLRenderTarget(PALETTE_W, Math.max(1, count), { format: THREE.RGBAFormat, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false });
    this.target.texture.name = 'crowd-bones';
    this.uniforms = { uTime: { value: 0 }, uEvents: { value: Array.from({ length: EVENTS }, () => new THREE.Vector4(-1, 0, 0, 0)) }, uBall: { value: Array.from({ length: 3 }, () => new THREE.Vector4(0, 1, 0, 1)) } };
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, defines: { FRAMES: clips.framesPerShape, CLIP_W: clips.width },
      uniforms: { uClips: { value: clips.frames }, uTable: { value: clips.table }, uPeople: { value: people }, uRest: { value: this.rest }, ...this.uniforms },
      vertexShader: 'in vec3 position; void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }', fragmentShader: POSE_FRAG,
    });
    this.material.name = 'crowd-pose';
    this.quad = new THREE.BufferGeometry(); this.quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const m = new THREE.Mesh(this.quad, this.material); m.frustumCulled = false; this.scene.add(m);
  }
  run(r: THREE.WebGLRenderer): void {
    const was = r.getRenderTarget();
    r.setRenderTarget(this.target); r.render(this.scene, this.camera); r.setRenderTarget(was);
  }
  dispose(): void { this.target.dispose(); this.material.dispose(); this.quad.dispose(); this.rest.dispose(); }
}

// ------------------------------------------------------------------------------------------------------------- drawing

const KIND = { cloth: 0, skin: 1, head: 2, eyes: 3, mouth: 4, hair: 5, hat: 6, glass: 7, cup: 8, phone: 9, flag: 10, cone: 11, shoe: 12, sock: 13, knit: 14, denim: 15 } as const;
type PartLook = [layer: number, colour: number, kind: number, rough: number];
function partLooks(names: readonly string[], outfit: string): THREE.Vector4[] {
  const man = outfit.startsWith('man'), T = ROW, face = man ? 9 : 10, hair = man ? 7 : 8, jeans = man ? 0 : 4, top = { manTee: 0, manShirt: 2, manJacket: 3, womanTee: 4, womanShirt: 5, manMini: 0, womanMini: 4 }[outfit] ?? 0;
  const L: Record<string, PartLook> = {
    head: [face, T.skin, KIND.head, 0.5], eyes: [face, T.skin, KIND.eyes, 0.12], mouth: [face, T.skin, KIND.mouth, 0.5], skin: [0, T.skin, KIND.skin, 0.52], hands: [0, T.skin, KIND.skin, 0.52], legs: [0, T.skin, KIND.skin, 0.52],
    top: [top, outfit === 'manJacket' ? T.second : T.top, KIND.cloth, 0.86], top2: [man ? 1 : 5, T.top, KIND.cloth, 0.86], jacket: [3, T.top, KIND.cloth, 0.78], bottom: [jeans, T.bottom, KIND.denim, 0.85], bottomLow: [jeans, T.bottom, KIND.denim, 0.85], shorts: [6, T.bottom, KIND.denim, 0.85], skirt: [5, T.bottom, KIND.cloth, 0.82],
    shoes: [6, T.shoes, KIND.shoe, 0.62], socks: [6, T.shoes, KIND.sock, 0.9], hairA: [hair, T.hair, KIND.hair, 0.42], hairB: [hair, T.hair, KIND.hair, 0.42], hairC: [hair, T.hair, KIND.hair, 0.42],
    cap: [6, T.hat, KIND.hat, 0.8], sun: [6, T.hat, KIND.hat, 0.82], beanie: [6, T.hat, KIND.knit, 0.92], glasses: [6, T.hat, KIND.glass, 0.12], scarf: [6, T.accent, KIND.knit, 0.92], cup: [6, T.accent, KIND.cup, 0.35], phone: [6, T.accent, KIND.phone, 0.15], flag: [6, T.accent, KIND.flag, 0.8], cone: [6, T.accent, KIND.cone, 0.6], lap: [6, T.accent, KIND.knit, 0.94],
  };
  return names.map((n) => new THREE.Vector4(...L[n]));
}

/** How much of a place on the head is under hair; `crown` is the height of the middle of the skull, 0 for the bald. */
const SCALP = 'float cwScalp( vec3 p, float crown ) { return crown > 0.0 ? smoothstep( 0.0, 0.02, p.y - crown - 0.028 - 0.55 * ( p.z - 0.05 ) ) : 0.0; }';

const VERT = /* glsl */`
precision highp usampler2D;
uniform highp sampler2D uBones, uPeople, uRest;
uniform highp usampler2D uShape;
uniform vec4 uPart[ 28 ];
uniform vec4 uFrame;    // lowest corner and size of the box positions are measured in
attribute float aWho;
attribute vec4 aSkin, aWeight;
attribute vec2 aInfo;   // part, extra
#ifdef CROWD_NEAR
attribute vec3 aOpen;
#endif
vec3 cwTurn( vec4 q, vec3 v ) { return v + 2.0 * cross( q.xyz, cross( q.xyz, v ) + q.w * v ); }
${SCALP}
vec3 cwPos, cwNor, cwRest; vec4 cwBody, cwWear, cwState; vec2 cwBits; int cwPart, cwWho; bool cwGone;
void cwPlace() {
  cwWho = int( aWho + 0.5 ); cwPart = int( aInfo.x + 0.5 );
  cwBody = texelFetch( uPeople, ivec2( ${ROW.body}, cwWho ), 0 ); cwWear = texelFetch( uPeople, ivec2( ${ROW.wear}, cwWho ), 0 ); cwBits = texelFetch( uPeople, ivec2( CROWD_WEAR, cwWho ), 0 ).xy; cwState = texelFetch( uBones, ivec2( ${BONES * 2 + 1}, cwWho ), 0 );
  int bits = int( cwPart < 14 ? cwBits.x : cwBits.y ), bit = cwPart < 14 ? cwPart : cwPart - 14;
  cwGone = ( ( bits >> bit ) & 1 ) == 0;
  // cup, phone, flag and ice cream are only in the hand when the hand is free for them
  if ( cwPart >= 23 && cwPart <= 26 ) { int hand = int( cwState.y + 0.5 ); cwGone = cwGone || ( cwPart == 24 ? hand != 2 : cwPart == 25 ? hand != 1 && hand != 3 : hand != 1 ); }
  if ( cwGone ) { cwPos = vec3( 0.0 ); cwNor = vec3( 0.0, 1.0, 0.0 ); cwRest = cwPos; return; }
  int at = int( cwBody.z ) * CROWD_VERTS + gl_VertexID;
  uvec4 s = texelFetch( uShape, ivec2( at & 1023, at >> 10 ), 0 );
  vec3 p = uFrame.xyz + vec3( s.xyz ) * ( uFrame.w / 65535.0 ); cwRest = p;
  vec2 o = vec2( float( s.w & 255u ), float( s.w >> 8 ) ) / 127.5 - 1.0;
  vec3 n = vec3( o, 1.0 - abs( o.x ) - abs( o.y ) ); if ( n.z < 0.0 ) n.xy = ( 1.0 - abs( n.yx ) ) * vec2( n.x < 0.0 ? -1.0 : 1.0, n.y < 0.0 ? -1.0 : 1.0 );
  // the scalp stays under the hair
  if ( cwPart == 0 ) p -= n * 0.007 * cwScalp( p, texelFetch( uPeople, ivec2( ${ROW.hair}, cwWho ), 0 ).w );
  // a scarf lies over collars of every cut
  if ( cwPart == 22 ) p += n * 0.007;
  #ifdef CROWD_NEAR
  p += ( aOpen - 0.50196 ) * 0.06024 * cwState.x;
  #endif
  vec3 q = vec3( 0.0 ), m = vec3( 0.0 );
  for ( int i = 0; i < CROWD_BONES; i ++ ) {
    float w = aWeight[ i ]; if ( w <= 0.0 ) continue;
    int b = int( aSkin[ i ] + 0.5 ) * 2; vec4 r = texelFetch( uBones, ivec2( b, cwWho ), 0 ); vec3 t = texelFetch( uBones, ivec2( b + 1, cwWho ), 0 ).xyz;
    q += w * ( cwTurn( r, p ) + t ); m += w * cwTurn( r, n );
  }
  if ( cwState.z > 0.0 && cwPart >= 18 && cwPart <= 20 ) {
    // off it comes: gripped by the front of the brim, open side to the palm
    int body = int( texelFetch( uPeople, ivec2( ${ROW.pose}, cwWho ), 0 ).y );
    vec3 fingers = texelFetch( uRest, ivec2( ${BONES}, body ), 0 ).xyz, palm = texelFetch( uRest, ivec2( ${BONES + 1}, body ), 0 ).xyz, crown = texelFetch( uRest, ivec2( ${BONES + 2}, body ), 0 ).xyz, wrist = texelFetch( uRest, ivec2( 15, body ), 0 ).xyz;
    mat3 held = mat3( - cross( palm, fingers ), palm, - fingers );
    vec4 r = texelFetch( uBones, ivec2( 30, cwWho ), 0 ); vec3 h = wrist + fingers * 0.235 + held * ( cwRest - crown - vec3( 0.0, 0.05, 0.02 ) );
    q = mix( q, cwTurn( r, h ) + texelFetch( uBones, ivec2( 31, cwWho ), 0 ).xyz, cwState.z ); m = normalize( mix( m, cwTurn( r, held * n ), cwState.z ) );
  }
  #ifdef CROWD_SHADE
  // the light caster is not quite the shape it stands in for: a little slimmer, and it leaves no marks on it
  q -= normalize( m ) * 0.008;
  #endif
  vec4 at4 = texelFetch( uBones, ivec2( ${BONES * 2}, cwWho ), 0 ); float c = cos( at4.w ), z = sin( at4.w );
  q *= cwBody.y; q.x *= cwBody.w; q.y -= cwBody.x * q.z; m.x *= cwBody.w;
  cwPos = at4.xyz + vec3( c * q.x + z * q.z, q.y, - z * q.x + c * q.z ); cwNor = normalize( vec3( c * m.x + z * m.z, m.y, - z * m.x + c * m.z ) );
}`;

const VERT_OUT = /* glsl */`
flat varying vec4 vLook;    // layer, kind, roughness, mirrored
flat varying vec4 vTint;    // colour, and the pattern on a top or the beard on a face
flat varying vec4 vSecond;
flat varying vec2 vCell;
varying vec4 vBody;         // place in the rest pose, extra
varying vec2 vSkinUv;
varying float vCut;`;
const VERT_SEND = /* glsl */`
  vec4 look = uPart[ cwPart ]; int slot = int( look.y );
  vLook = vec4( look.x, look.z, look.w, cwBody.w ); vTint = texelFetch( uPeople, ivec2( slot, cwWho ), 0 ); vSecond = texelFetch( uPeople, ivec2( slot == ${ROW.skin} ? ${ROW.hair} : ${ROW.second}, cwWho ), 0 );
  vCell = vec2( 0.0 ); vSkinUv = uv; vBody = vec4( cwRest, aInfo.y / 255.0 ); vCut = -1.0;
  if ( cwPart == 0 ) { float i = cwWear.z; vCell = vec2( mod( i, 4.0 ) * 0.25, floor( i / 4.0 ) * 0.400390625 ); }
  if ( cwPart == 1 ) vCell = vec2( 0.158 * cwWear.w, 0.0 );
  if ( cwPart >= 15 && cwPart <= 17 ) { vec4 more = texelFetch( uPeople, ivec2( ${ROW.more}, cwWho ), 0 ); if ( more.z > 0.0 && cwState.z < 0.35 ) vCut = cwRest.y - more.z - 0.18 * ( cwRest.z - 0.06 ); }`;

const FRAG = /* glsl */`
uniform mediump sampler2DArray uPics;
uniform float uNight;
flat varying vec4 vLook, vTint, vSecond; flat varying vec2 vCell; varying vec4 vBody; varying vec2 vSkinUv; varying float vCut;
${SCALP}
float cwAo, cwRough, cwFuzz, cwSkin; vec3 cwBend; vec2 cwUv;
float cwHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
float cwNoise( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); return mix( mix( cwHash( i ), cwHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( cwHash( i + vec2( 0.0, 1.0 ) ), cwHash( i + 1.0 ), f.x ), f.y ); }
// a band of the given share of every period, averaged over the pixel
float cwBand( float x, float share ) { float w = max( fwidth( x ), 1e-4 ); return mix( clamp( ( share * 0.5 - abs( fract( x ) - 0.5 ) ) / w + 0.5, 0.0, 1.0 ), share, smoothstep( 0.35, 0.9, w ) ); }
vec3 cwPattern( vec3 a, vec3 b, int kind, vec2 m ) {
  if ( kind == 1 ) return mix( a, b, cwBand( m.y / 0.062, 0.36 ) );                                          // hoops
  if ( kind == 2 ) { float u = cwBand( m.x / 0.048, 0.5 ), v = cwBand( m.y / 0.048, 0.5 ); return mix( a, b, 0.5 * ( u + v ) * 0.9 ); }        // gingham
  if ( kind == 3 ) { float u = cwBand( m.x / 0.11, 0.42 ), v = cwBand( m.y / 0.11, 0.42 ), t = cwBand( m.x / 0.11 + 0.5, 0.06 ) + cwBand( m.y / 0.11 + 0.5, 0.06 ); return mix( mix( a, b, 0.5 * ( u + v ) ), vec3( 0.75, 0.68, 0.5 ), clamp( t, 0.0, 1.0 ) * 0.45 ); }   // tartan
  if ( kind == 4 ) return mix( a, b, cwBand( m.x / 0.024, 0.22 ) * 0.85 );                                    // shirt stripe
  if ( kind == 5 ) { vec2 g = m / 0.052, i = floor( g ), f = fract( g ) - 0.5 - 0.22 * ( vec2( cwHash( i ), cwHash( i + 7.7 ) ) * 2.0 - 1.0 ); float r = 0.17 + 0.14 * cwHash( i + 3.1 ), w = max( length( fwidth( g ) ), 1e-3 ); return mix( a, mix( b, vec3( 0.9, 0.86, 0.78 ), step( 0.72, cwHash( i + 5.5 ) ) ), mix( clamp( ( r - length( f ) ) / w + 0.5, 0.0, 1.0 ), 0.22, smoothstep( 0.5, 1.2, w ) ) ); }   // print
  return a;
}
void cwPaint( inout vec4 diffuse ) {
  int kind = int( vLook.y + 0.5 ); float layer = vLook.x + 0.01; vec3 tint = vTint.rgb; cwAo = 1.0; cwRough = vLook.z; cwFuzz = 0.0; cwSkin = 0.0; cwBend = vec3( 0.0, 0.0, 1.0 ); cwUv = vSkinUv + vCell;
  vec4 t = texture( uPics, vec3( cwUv, layer ) );
  if ( kind == 0 || kind == 15 || kind == 6 || kind == 14 || kind == 12 || kind == 13 ) {
    vec3 col = tint; vec2 m = vSkinUv * 1.3;
    if ( kind == 0 ) { col = cwPattern( tint, vSecond.rgb, int( vTint.w + 0.5 ), m ); if ( int( vTint.w + 0.5 ) == 6 ) col = mix( tint, vSecond.rgb, smoothstep( 0.712, 0.716, vBody.y / vSecond.w ) * ( 1.0 - smoothstep( 0.758, 0.762, vBody.y / vSecond.w ) ) ); }
    if ( kind == 13 ) col = vec3( 0.72, 0.71, 0.68 );
    if ( kind == 12 ) col = mix( vec3( 0.62, 0.61, 0.58 ), tint, smoothstep( 0.022, 0.026, vBody.y ) );
    if ( kind == 14 ) col = cwPattern( tint, vSecond.rgb, vTint.w > 0.5 ? 3 : 0, vSkinUv * 2.4 );
    diffuse.rgb = col * clamp( t.r * 2.0, 0.0, 1.9 ); cwAo = t.a; cwBend = vec3( t.gb * 2.0 - 1.0, 0.0 ) * 1.15; cwFuzz = kind == 14 ? 0.5 : 0.3;
    if ( kind == 12 || kind == 6 ) cwFuzz = 0.0;
  } else if ( kind == 1 ) {
    diffuse.rgb = tint * ( 0.93 + 0.1 * cwNoise( vBody.xy * 60.0 + vBody.z * 40.0 ) ); cwSkin = 1.0;
  } else if ( kind == 2 ) {
    vec3 r = t.rgb * t.rgb * 4.0, c = tint * r; float grey = dot( c, vec3( 0.3, 0.6, 0.1 ) );
    // hair grown into the skin: brows, cropped scalp, and as much beard as the person wears
    float beard = clamp( vBody.w * vTint.w * 1.4 - 0.25 * ( 1.0 - vTint.w ), 0.0, 0.92 ) * ( 0.75 + 0.35 * cwNoise( cwUv * vec2( 700.0, 300.0 ) ) );
    c = mix( c, vSecond.rgb * 0.8, clamp( max( max( t.a, beard ), cwScalp( vBody.xyz, vSecond.w ) ), 0.0, 0.96 ) );
    diffuse.rgb = c; cwSkin = 1.0 - max( t.a, beard ); cwRough = mix( 0.62, 0.47, cwSkin );
    // creases stand out from the light and dark of the picture
    cwBend = vec3( 0.0, 0.0, 2.0 );
  } else if ( kind == 3 ) { diffuse.rgb = t.rgb * t.rgb * 3.2 * 0.8; diffuse.rgb = min( diffuse.rgb, vec3( 0.62 ) ) * 0.85; }
  else if ( kind == 4 ) diffuse.rgb = vec3( 0.10, 0.022, 0.02 );
  else if ( kind == 5 ) {
    if ( vCut > 0.0 || t.a < CROWD_HAIR ) discard;
    float strand = clamp( t.r * 2.0, 0.25, 1.8 ); diffuse.rgb = tint * strand; cwAo = 0.55 + 0.45 * clamp( strand, 0.0, 1.0 ); cwRough = 0.46; cwBend = vec3( t.gb * 2.0 - 1.0, 0.0 );
  } else if ( kind == 7 ) { diffuse.rgb = vBody.w > 0.5 ? vec3( 0.02 ) : vSecond.rgb * 0.03 + vec3( 0.006 ); cwRough = vBody.w > 0.5 ? 0.35 : 0.07; }
  else if ( kind == 8 ) diffuse.rgb = vBody.w > 0.5 ? vec3( 0.32, 0.14, 0.03 ) : tint;
  else if ( kind == 9 ) diffuse.rgb = vBody.w > 0.5 ? vec3( 0.03, 0.035, 0.045 ) : vec3( 0.02 );
  else if ( kind == 10 ) diffuse.rgb = vBody.w < 0.02 ? vec3( 0.45, 0.3, 0.16 ) : ( vBody.w < 0.5 ? tint : vSecond.rgb );
  else if ( kind == 11 ) diffuse.rgb = vBody.w > 0.5 ? vec3( 0.86, 0.78, 0.66 ) : vec3( 0.55, 0.3, 0.12 );
}
// surface directions along the picture, from the way the picture and the place change over the pixel
vec3 cwTilt( vec3 n, vec2 k, vec2 uv, vec3 at ) {
  vec3 q0 = dFdx( at ), q1 = dFdy( at ); vec2 s0 = dFdx( uv ), s1 = dFdy( uv );
  vec3 p1 = cross( q1, n ), p0 = cross( n, q0 ), t = p1 * s0.x + p0 * s1.x, b = p1 * s0.y + p0 * s1.y;
  float d = max( dot( t, t ), dot( b, b ) ), r = d > 0.0 ? inversesqrt( d ) : 0.0;
  return normalize( n + ( t * k.x + b * k.y ) * r );
}
vec3 cwRelief( vec3 n, float h, vec3 at ) {
  vec3 q0 = dFdx( at ), q1 = dFdy( at ), r0 = cross( q1, n ), r1 = cross( n, q0 ); float d = dot( q0, r0 );
  return normalize( abs( d ) * n - sign( d ) * ( dFdx( h ) * r0 + dFdy( h ) * r1 ) );
}`;

/** One drawing of a list of people; `who` holds their rows, `count` how many. */
export interface People { mesh: THREE.Mesh; who: THREE.InstancedBufferAttribute; list: Float32Array; count: number }
export interface CrowdDrawing {
  /** by outfit */ near: People[]; far: People[]; /** men, women */ mini: People[];
  /** the same meshes drawn into shadow maps only */ farShade: People[]; miniShade: People[];
  dispose(): void;
}

function shapeTexture(m: PackedMesh): THREE.DataTexture {
  const w = 1024, h = Math.ceil((m.verts * m.shapes.length) / w), d = new Uint16Array(w * h * 4);
  m.shapes.forEach((s, i) => d.set(s, i * m.verts * 4));
  const t = new THREE.DataTexture(d, w, h, THREE.RGBAIntegerFormat, THREE.UnsignedShortType);
  t.internalFormat = 'RGBA16UI'; t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
  return t;
}
function geometry(m: PackedMesh): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry(), info = new Uint8Array(m.verts * 2);
  for (let i = 0; i < m.verts; i++) { info[i * 2] = m.part[i]; info[i * 2 + 1] = m.extra[i]; }
  g.setIndex(new THREE.BufferAttribute(m.index, 1)); g.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2, true)); g.setAttribute('aSkin', new THREE.BufferAttribute(m.skinIndex, 4)); g.setAttribute('aWeight', new THREE.BufferAttribute(m.skinWeight, 4, true)); g.setAttribute('aInfo', new THREE.BufferAttribute(info, 2));
  // never read, but without one three.js takes the surface for a faceted one
  g.setAttribute('normal', g.attributes.aWeight);
  if (m.open) g.setAttribute('aOpen', new THREE.BufferAttribute(m.open, 3, true));
  return g;
}
function people(g: THREE.InstancedBufferGeometry, material: THREE.Material, cap: number): People {
  const own = new THREE.InstancedBufferGeometry(), list = new Float32Array(cap), who = new THREE.InstancedBufferAttribute(list, 1);
  own.setIndex(g.index); for (const k of Object.keys(g.attributes)) own.setAttribute(k, g.attributes[k]);
  who.setUsage(THREE.DynamicDrawUsage); own.setAttribute('aWho', who); own.instanceCount = 0;
  const mesh = new THREE.Mesh(own, material); mesh.name = material.name; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.visible = false;
  return { mesh, who, list, count: 0 };
}

/**
 * Everybody is drawn at one of three levels: in full for the few people near the eye, lightly for those within a stone's
 * throw, and from a few hundred triangles beyond. Shadows are cast by the two lighter ones, whoever they stand in for.
 */
export function crowdDrawing(pack: CrowdPack, pictures: THREE.DataArrayTexture, poses: PosePass, rows: THREE.DataTexture, caps: { near: number; all: number }): CrowdDrawing {
  const trash: { dispose(): void }[] = [], frame = new THREE.Vector4(...pack.lo, pack.size), idle = new THREE.MeshBasicMaterial(); idle.name = 'crowd-shade'; trash.push(idle);
  const make = (name: string, m: PackedMesh, level: 'near' | 'far' | 'mini', cap: number): { seen: People; shade: People | null } => {
    const g = geometry(m), shape = shapeTexture(m), near = level === 'near';
    const own: Record<string, THREE.IUniform> = { uBones: { value: poses.target.texture }, uRest: { value: poses.rest }, uPeople: { value: rows }, uShape: { value: shape }, uPart: { value: partLooks(pack.parts, name) }, uFrame: { value: frame }, uPics: { value: pictures } };
    const defines = { CROWD_VERTS: m.verts, CROWD_BONES: near ? 4 : 2, CROWD_HAIR: near ? '0.42' : '0.24', CROWD_WEAR: level === 'mini' ? ROW.mini : ROW.wear, ...(near ? { CROWD_NEAR: 1 } : {}) }, key = `crowd-${level}-${m.verts}`;
    const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.8 }); mat.name = `crowd-${name}-${level}`; mat.defines = { ...mat.defines, ...defines };
    patchMaterial(mat, key, (sh) => {
      Object.assign(sh.uniforms, own);
      sh.vertexShader = inject(sh.vertexShader, '#include <common>', `${VERT}${VERT_OUT}`);
      sh.vertexShader = inject(sh.vertexShader, '#include <beginnormal_vertex>', `  cwPlace();\n  vec3 objectNormal = cwNor;\n${VERT_SEND}`, 'replace');
      sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', '  vec3 transformed = cwPos;', 'replace');
      // parts that are not worn go out of the picture altogether
      sh.vertexShader = inject(sh.vertexShader, '#include <project_vertex>', '  if ( cwGone ) gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 );');
      let f = inject(sh.fragmentShader, '#include <common>', FRAG);
      f = inject(f, '#include <color_fragment>', '  cwPaint( diffuseColor );');
      f = inject(f, '#include <roughnessmap_fragment>', '  float roughnessFactor = cwRough;', 'replace');
      f = inject(f, '#include <normal_fragment_begin>', /* glsl */`
  normal = normalize( vNormal ) * faceDirection * vLook.w; nonPerturbedNormal = normal;
  if ( cwBend.z < 0.5 ) normal = cwTilt( normal, cwBend.xy, cwUv, - vViewPosition );
  #ifdef CROWD_NEAR
  else if ( cwBend.z > 1.5 ) normal = cwRelief( normal, dot( texture( uPics, vec3( cwUv, vLook.x + 0.01 ) ).rgb, vec3( 0.0045 ) ), - vViewPosition );
  #endif`);
      f = inject(f, '#include <lights_fragment_end>', /* glsl */`
  {
    float rim = 1.0 - clamp( dot( normal, geometryViewDir ), 0.0, 1.0 );
    // loose fibres catch the light at the edges of cloth; light that has been under the skin comes back redder
    reflectedLight.directDiffuse *= 1.0 + cwFuzz * rim * rim;
    reflectedLight.directDiffuse *= mix( vec3( 1.0 ), vec3( 1.06, 0.99, 0.96 ), cwSkin );
    reflectedLight.indirectDiffuse *= mix( 0.35, 1.0, cwAo ) * mix( vec3( 1.0 ), vec3( 1.08, 0.98, 0.94 ), cwSkin );
    reflectedLight.indirectSpecular *= cwAo * cwAo; reflectedLight.directSpecular *= mix( 0.4, 1.0, cwAo );
  }`);
      sh.fragmentShader = f;
    });
    trash.push(g, shape, mat);
    const seen = people(g, mat, cap); seen.mesh.receiveShadow = true; trash.push(seen.mesh.geometry);
    if (near) return { seen, shade: null };
    const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }); depth.defines = { ...depth.defines, ...defines, CROWD_SHADE: 1 };
    patchMaterial(depth, `${key}-shade`, (sh) => {
      Object.assign(sh.uniforms, own);
      sh.vertexShader = inject(sh.vertexShader, '#include <common>', VERT);
      sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', '  cwPlace();\n  vec3 transformed = cwPos;', 'replace');
      sh.vertexShader = inject(sh.vertexShader, '#include <project_vertex>', '  if ( cwGone ) gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 );');
    });
    const shade = people(g, idle, caps.all), own2 = shade.mesh.geometry as THREE.InstancedBufferGeometry; shade.mesh.name = `crowd-shade-${name}-${level}`; shade.mesh.customDepthMaterial = depth; shade.mesh.castShadow = true; trash.push(own2, depth);
    // no camera ever sees these
    shade.mesh.onBeforeRender = () => { own2.instanceCount = 0; };
    return { seen, shade };
  };
  const near = pack.outfits.map((o) => make(o.name, o.near, 'near', caps.near)), far = pack.outfits.map((o) => make(o.name, o.far, 'far', caps.all)), mini = pack.minis.map((o) => make(o.name, o.mesh, 'mini', caps.all));
  return { near: near.map((m) => m.seen), far: far.map((m) => m.seen), mini: mini.map((m) => m.seen), farShade: far.map((m) => m.shade!), miniShade: mini.map((m) => m.shade!), dispose: () => { for (const t of trash) t.dispose(); } };
}
