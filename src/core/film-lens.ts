// What the glass does to the light: depth of field from a real focal length and f-number, the soft glow round bright
// things, and shafts of sun through the haze.
import * as THREE from 'three';
import { LENS_GLSL, Pass, makeTarget } from './film-kit.ts';

/** Height of the picture on the film, metres: a full-frame still camera, which is what f-numbers feel like to most. */
const FILM = 0.024;

const CONFUSION_GLSL = /* glsl */`
uniform vec4 uLens;                                   // focus, strength, largest radius in half-size pixels, height in those pixels
// radius of the blurred spot, in half-size pixels; negative in front of the focus
float confusion( float z ) { return clamp( uLens.y * ( z - uLens.x ) / max( z, 0.05 ) * uLens.w, - uLens.z, uLens.z ); }
`;

const HALF_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tColor, tDepth;
uniform vec2 uPx;
${LENS_GLSL}${CONFUSION_GLSL}
out highp vec4 o;
void main() {
  vec3 c[ 4 ]; float r[ 4 ], lo = 99.0, hi = - 99.0;
  for ( int i = 0; i < 4; i ++ ) {
    vec2 uv = v + ( vec2( i & 1, i >> 1 ) - 0.5 ) * uPx;
    c[ i ] = min( textureLod( tColor, uv, 0.0 ).rgb, 60.0 ); r[ i ] = confusion( eyeZ( textureLod( tDepth, uv, 0.0 ).r ) );
    lo = min( lo, r[ i ] ); hi = max( hi, r[ i ] );
  }
  // one side of an outline only: a sharp sleeve must not tint the blur behind it
  float side = - lo > hi ? lo : hi, w = 0.0; vec3 sum = vec3( 0.0 );
  for ( int i = 0; i < 4; i ++ ) {
    float k = ( 0.002 + clamp( 1.0 - abs( r[ i ] - side ), 0.0, 1.0 ) ) / ( 1.0 + max( c[ i ].r, max( c[ i ].g, c[ i ].b ) ) * 0.25 );
    sum += c[ i ] * k; w += k;
  }
  o = vec4( sum / w, side );
}`;
const NEAR_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tHalf;
uniform vec2 uCell;
out highp vec4 o;
void main() {
  float n = 0.0;
  for ( int j = 0; j < 8; j ++ ) for ( int i = 0; i < 8; i ++ ) n = max( n, - textureLod( tHalf, v + ( ( vec2( i, j ) + 0.5 ) / 8.0 - 0.5 ) * uCell, 0.0 ).a );
  o = vec4( n, 0.0, 0.0, 1.0 );
}`;
const WIDEN_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tCells;
uniform vec2 uCell;
out highp vec4 o;
void main() {
  float n = 0.0;
  for ( int j = - 1; j <= 1; j ++ ) for ( int i = - 1; i <= 1; i ++ ) n = max( n, textureLod( tCells, v + vec2( i, j ) * uCell, 0.0 ).r );
  o = vec4( n, 0.0, 0.0, 1.0 );
}`;
// One gather for both sides. Highlights open into discs a little brighter at the rim, as uncorrected glass draws them.
const BOKEH_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tHalf, tNear;
uniform vec2 uPx;
out highp vec4 o;
void main() {
  vec4 c = textureLod( tHalf, v, 0.0 );
  float reach = max( abs( c.a ), textureLod( tNear, v, 0.0 ).r );
  if ( reach < 0.5 ) { o = vec4( c.rgb, 0.0 ); return; }
  vec4 far = vec4( c.rgb, 1.0 ) * step( 0.0, c.a + 0.5 ), near = vec4( c.rgb, 1.0 ) * clamp( - c.a, 0.0, 1.0 );
  far *= 1.0 / float( TAPS ) + 0.0001; near *= 1.0 / float( TAPS );
  float cover = near.a;
  for ( int i = 0; i < TAPS; i ++ ) {
    float r = sqrt( ( float( i ) + 0.5 ) / float( TAPS ) ), a = float( i ) * 2.39996323, d = r * reach;
    vec4 s = textureLod( tHalf, v + vec2( cos( a ), sin( a ) ) * d * uPx, 0.0 );
    // behind the focus: a spot reaches here if it is big enough, but never spills over something sharper in front of it
    float fr = max( min( s.a, c.a ), 0.0 ), rim = 1.0 + 0.9 * smoothstep( 0.55, 1.0, d / max( fr, 1.0 ) );
    float fk = clamp( fr - d + 1.0, 0.0, 1.0 ) * rim;
    far += vec4( s.rgb, 1.0 ) * fk;
    float nr = max( - s.a, 0.0 ), nk = clamp( nr - d + 1.0, 0.0, 1.0 ) * step( 0.5, nr );
    near += vec4( s.rgb, 1.0 ) * nk * ( 1.0 + 0.9 * smoothstep( 0.55, 1.0, d / max( nr, 1.0 ) ) );
    cover += nk * reach * reach / max( nr * nr, 1.0 );
  }
  float k = clamp( cover / float( TAPS ) * 1.25, 0.0, 1.0 );
  vec3 f = far.a > 0.0 ? far.rgb / far.a : c.rgb, n = near.a > 0.0 ? near.rgb / near.a : f;
  o = vec4( mix( f, n, k ), k );
}`;
const SOFTEN_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tBlur;
uniform vec2 uPx;
out highp vec4 o;
void main() {
  // fills the gaps between the taps
  o = textureLod( tBlur, v, 0.0 ) * 0.25;
  o += ( textureLod( tBlur, v + vec2( 1.0, 0.0 ) * uPx, 0.0 ) + textureLod( tBlur, v - vec2( 1.0, 0.0 ) * uPx, 0.0 ) + textureLod( tBlur, v + vec2( 0.0, 1.0 ) * uPx, 0.0 ) + textureLod( tBlur, v - vec2( 0.0, 1.0 ) * uPx, 0.0 ) ) * 0.125;
  o += ( textureLod( tBlur, v + uPx, 0.0 ) + textureLod( tBlur, v - uPx, 0.0 ) + textureLod( tBlur, v + vec2( uPx.x, - uPx.y ), 0.0 ) + textureLod( tBlur, v + vec2( - uPx.x, uPx.y ), 0.0 ) ) * 0.0625;
}`;
const FOCUS_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tColor, tDepth, tBlur;
${LENS_GLSL}${CONFUSION_GLSL}
out highp vec4 o;
void main() {
  vec4 b = textureLod( tBlur, v, 0.0 );
  float r = confusion( eyeZ( textureLod( tDepth, v, 0.0 ).r ) );
  float k = max( smoothstep( 0.35, 1.3, r ), max( b.a, smoothstep( 0.35, 1.3, - r ) ) );
  o = vec4( mix( textureLod( tColor, v, 0.0 ).rgb, b.rgb, k ), 1.0 );
}`;

/** Depth of field with round highlights, near and far. */
export class Focus {
  private readonly half = makeTarget('focus-half', { nearest: true });
  private readonly blur = makeTarget('focus-blur');
  private readonly soft = makeTarget('focus-soft');
  private readonly cells = makeTarget('focus-cells', { nearest: true });
  private readonly wide = makeTarget('focus-wide');
  private readonly lens = new THREE.Vector4(5, 0, 10, 270);
  private readonly passes: { half: Pass; near: Pass; widen: Pass; bokeh: Pass; soften: Pass; mix: Pass };
  /** largest blurred spot, as a share of the height of the picture */
  private readonly most: number;

  constructor(depth: THREE.Texture, clip: THREE.Vector2, taps: number, most: number) {
    this.most = most;
    const lens = { value: this.lens }, near = { value: clip }, px = { value: new THREE.Vector2() }, cell = { value: new THREE.Vector2() }, d = { value: depth };
    this.passes = {
      half: new Pass('film-half', HALF_FRAG, { tColor: { value: null }, tDepth: d, uPx: { value: new THREE.Vector2() }, uClip: near, uLens: lens }),
      near: new Pass('film-near', NEAR_FRAG, { tHalf: { value: this.half.texture }, uCell: cell }),
      widen: new Pass('film-widen', WIDEN_FRAG, { tCells: { value: this.cells.texture }, uCell: cell }),
      bokeh: new Pass('film-bokeh', BOKEH_FRAG, { tHalf: { value: this.half.texture }, tNear: { value: this.wide.texture }, uPx: px }, { defines: { TAPS: taps } }),
      soften: new Pass('film-soften', SOFTEN_FRAG, { tBlur: { value: this.blur.texture }, uPx: px }),
      mix: new Pass('film-focus', FOCUS_FRAG, { tColor: { value: null }, tDepth: d, tBlur: { value: this.soft.texture }, uClip: near, uLens: lens }),
    };
  }
  setSize(w: number, h: number): void {
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1), rows = 40, cols = Math.max(4, Math.round((rows * w) / h));
    for (const t of [this.half, this.blur, this.soft]) t.setSize(hw, hh);
    for (const t of [this.cells, this.wide]) t.setSize(cols, rows);
    (this.passes.half.u.uPx.value as THREE.Vector2).set(1 / w, 1 / h);
    (this.passes.bokeh.u.uPx.value as THREE.Vector2).set(1 / hw, 1 / hh);
    (this.passes.near.u.uCell.value as THREE.Vector2).set(1 / cols, 1 / rows);
    this.lens.z = this.most * hh; this.lens.w = hh;
  }
  /** Radius of the spot a point at infinity makes, as a share of the picture's height: below a thousandth is sharp. */
  static spot(fov: number, focus: number, stop: number): number {
    const f = FILM / 2 / Math.tan((fov * Math.PI) / 360);
    return (f * f) / (stop * Math.max(focus - f, 0.05)) / FILM / 2;
  }
  render(r: THREE.WebGLRenderer, color: THREE.Texture, out: THREE.WebGLRenderTarget, focus: number, spot: number): void {
    const p = this.passes;
    this.lens.x = focus; this.lens.y = spot;
    p.half.u.tColor.value = color; p.mix.u.tColor.value = color;
    p.half.draw(r, this.half); p.near.draw(r, this.cells); p.widen.draw(r, this.wide); p.bokeh.draw(r, this.blur); p.soften.draw(r, this.soft); p.mix.draw(r, out);
  }
  dispose(): void { for (const t of [this.half, this.blur, this.soft, this.cells, this.wide]) t.dispose(); for (const p of Object.values(this.passes)) p.dispose(); }
}

const DOWN_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tColor;
uniform vec2 uPx;
out highp vec4 o;
vec3 at( float x, float y ) { return min( max( textureLod( tColor, v + vec2( x, y ) * uPx, 0.0 ).rgb, 0.0 ), 90.0 ); }
#ifdef FIRST
// one sparkling pixel must not become a flashing ball of light
float k( vec3 c ) { return 1.0 / ( 1.0 + max( c.r, max( c.g, c.b ) ) * 0.4 ); }
#else
float k( vec3 c ) { return 1.0; }
#endif
void main() {
  vec3 e = at( 0.0, 0.0 ), a = at( - 1.0, 1.0 ), b = at( 1.0, 1.0 ), c = at( - 1.0, - 1.0 ), d = at( 1.0, - 1.0 );
  vec3 f = at( - 2.0, 2.0 ), g = at( 0.0, 2.0 ), h = at( 2.0, 2.0 ), i = at( - 2.0, 0.0 ), j = at( 2.0, 0.0 ), l = at( - 2.0, - 2.0 ), m = at( 0.0, - 2.0 ), n = at( 2.0, - 2.0 );
  vec3 q0 = ( a + b + c + d ) * 0.25, q1 = ( f + g + i + e ) * 0.25, q2 = ( g + h + e + j ) * 0.25, q3 = ( i + e + l + m ) * 0.25, q4 = ( e + j + m + n ) * 0.25;
  float w0 = 0.5 * k( q0 ), w1 = 0.125 * k( q1 ), w2 = 0.125 * k( q2 ), w3 = 0.125 * k( q3 ), w4 = 0.125 * k( q4 );
  o = vec4( ( q0 * w0 + q1 * w1 + q2 * w2 + q3 * w3 + q4 * w4 ) / ( w0 + w1 + w2 + w3 + w4 ), 1.0 );
}`;
const UP_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tColor;
uniform vec2 uPx;
uniform float uSpread;
out highp vec4 o;
vec3 at( float x, float y ) { return textureLod( tColor, v + vec2( x, y ) * uPx, 0.0 ).rgb; }
void main() {
  vec3 c = at( 0.0, 0.0 ) * 4.0 + ( at( 1.0, 0.0 ) + at( - 1.0, 0.0 ) + at( 0.0, 1.0 ) + at( 0.0, - 1.0 ) ) * 2.0 + at( 1.0, 1.0 ) + at( - 1.0, 1.0 ) + at( 1.0, - 1.0 ) + at( - 1.0, - 1.0 );
  o = vec4( c / 16.0, uSpread );
}`;

/** The scatter inside a lens: no threshold, only a small share of all light arriving a little beside its place. */
export class Glow {
  private readonly levels: THREE.WebGLRenderTarget[];
  private readonly first: Pass; private readonly down: Pass; private readonly up: Pass;
  private readonly shift: number;

  /** `shift` 1 starts at half size, 2 at a quarter. */
  constructor(shift: 1 | 2, count: number) {
    this.shift = shift;
    this.levels = Array.from({ length: count }, (_, i) => makeTarget(`glow-${i}`));
    const u = (): { tColor: THREE.IUniform; uPx: THREE.IUniform } => ({ tColor: { value: null }, uPx: { value: new THREE.Vector2() } });
    this.first = new Pass('film-glow-first', DOWN_FRAG, u(), { defines: { FIRST: 1 } });
    this.down = new Pass('film-glow-down', DOWN_FRAG, u());
    this.up = new Pass('film-glow-up', UP_FRAG, { ...u(), uSpread: { value: 0.6 } }, { blend: 'alpha' });
  }
  get texture(): THREE.Texture { return this.levels[0].texture; }
  /** Light that has wandered a hand's breadth: what halation is made of. */
  get wide(): THREE.Texture { return this.levels[Math.min(1, this.levels.length - 1)].texture; }
  get broad(): THREE.Texture { return this.levels[Math.min(this.shift === 1 ? 3 : 2, this.levels.length - 1)].texture; }
  setSize(w: number, h: number): void { this.levels.forEach((t, i) => t.setSize(Math.max(2, w >> (this.shift + i)), Math.max(2, h >> (this.shift + i)))); }
  private step(p: Pass, r: THREE.WebGLRenderer, from: THREE.WebGLRenderTarget | THREE.Texture, w: number, h: number, to: THREE.WebGLRenderTarget): void {
    p.u.tColor.value = 'texture' in from ? from.texture : from; (p.u.uPx.value as THREE.Vector2).set(1 / w, 1 / h); p.draw(r, to);
  }
  render(r: THREE.WebGLRenderer, color: THREE.Texture, w: number, h: number): void {
    const L = this.levels;
    // from full size to a quarter in one go, the taps stand twice as far apart
    this.step(this.first, r, color, w / this.shift, h / this.shift, L[0]);
    for (let i = 1; i < L.length; i++) this.step(this.down, r, L[i - 1], L[i - 1].width, L[i - 1].height, L[i]);
    for (let i = L.length - 1; i > 0; i--) this.step(this.up, r, L[i], L[i].width, L[i].height, L[i - 1]);
  }
  dispose(): void { for (const t of this.levels) t.dispose(); this.first.dispose(); this.down.dispose(); this.up.dispose(); }
}

const SKY_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tColor, tDepth;
uniform vec3 uSun;                                    // place in the picture, and its width over its height
uniform vec2 uPx;
out highp vec4 o;
void main() {
  float sky = 0.0;
  for ( int j = 0; j < 2; j ++ ) for ( int i = 0; i < 2; i ++ ) sky += step( 0.999995, textureLod( tDepth, v + ( vec2( i, j ) - 0.5 ) * uPx * 2.0, 0.0 ).r );
  vec2 d = ( v - uSun.xy ) * vec2( uSun.z, 1.0 );
  float r = length( d );
  vec3 c = min( textureLod( tColor, v, 0.0 ).rgb, 6.0 );
  o = vec4( c * sky * 0.25 * ( 0.12 * exp( - r * 2.2 ) + 0.9 * exp( - r * 9.0 ) ), 1.0 );
}`;
const RAY_FRAG = /* glsl */`
in vec2 v;
uniform sampler2D tRays;
uniform vec3 uSun;
uniform float uReach;
out highp vec4 o;
void main() {
  vec2 d = ( uSun.xy - v ) * uReach / float( TAPS );
  vec3 c = vec3( 0.0 ); float w = 0.0, k = 1.0;
  for ( int i = 0; i < TAPS; i ++ ) { c += textureLod( tRays, v + d * float( i ), 0.0 ).rgb * k; w += k; k *= FALL; }
  o = vec4( c / w, 1.0 );
}`;

/** Shafts: bright sky round the sun, smeared away from it, so that every crest and tree cuts its own dark ray. */
export class Shafts {
  private a = makeTarget('shafts-a'); private b = makeTarget('shafts-b');
  private readonly sky: Pass; private readonly ray: Pass;
  private readonly rounds: number;
  readonly sun = new THREE.Vector3();

  constructor(depth: THREE.Texture, rounds: number, taps: number) {
    this.rounds = rounds;
    this.sky = new Pass('film-sky', SKY_FRAG, { tColor: { value: null }, tDepth: { value: depth }, uSun: { value: this.sun }, uPx: { value: new THREE.Vector2() } });
    this.ray = new Pass('film-ray', RAY_FRAG, { tRays: { value: null }, uSun: { value: this.sun }, uReach: { value: 1 } }, { defines: { TAPS: taps, FALL: '0.93' } });
  }
  get texture(): THREE.Texture { return this.a.texture; }
  setSize(w: number, h: number): void { this.a.setSize(Math.max(2, w >> 2), Math.max(2, h >> 2)); this.b.setSize(this.a.width, this.a.height); (this.sky.u.uPx.value as THREE.Vector2).set(1 / w, 1 / h); }
  render(r: THREE.WebGLRenderer, color: THREE.Texture): void {
    this.sky.u.tColor.value = color;
    this.sky.draw(r, this.a);
    let reach = 0.75;
    for (let i = 0; i < this.rounds; i++) {
      this.ray.u.tRays.value = this.a.texture; this.ray.u.uReach.value = reach; reach *= 0.3;
      this.ray.draw(r, this.b);
      [this.a, this.b] = [this.b, this.a];
    }
  }
  dispose(): void { this.a.dispose(); this.b.dispose(); this.sky.dispose(); this.ray.dispose(); }
}
