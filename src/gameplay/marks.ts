// What the game paints on the ground for a player: the bowler's target and the lengths, where a ball will pitch, which
// way a stroke is aimed; and the ball tracking that settles a review.
import * as THREE from 'three';
import { clamp01, smooth } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { BALL, PITCH } from '../physics/cricket-ball.ts';
import { LENGTH_LABEL, PACE_ZONES, SPIN_ZONES, lengthZone } from '../physics/cricket-bowling.ts';
import type { BowlingStyle } from '../physics/cricket-bowling.ts';
import type { Hand } from '../physics/cricket-rules.ts';
import { offSign } from '../physics/cricket-rules.ts';
import type { Review } from './umpiring.ts';

const GOLD = new THREE.Color('#ffcf6b'), SKY = new THREE.Color('#7fd0ff'), RED = new THREE.Color('#ff5a48'), GREEN = new THREE.Color('#67e08c');

/** A flat quad on the ground with its own small program: crisp at any distance, and no texture. */
function decal(w: number, h: number, frag: string, uniforms: Record<string, THREE.IUniform>): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, uniforms,
    vertexShader: 'varying vec2 p; uniform vec2 size; void main(){ p = ( uv - 0.5 ) * size; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: `varying vec2 p; uniform float alpha; uniform vec3 tint; uniform float t;\nfloat line( float d, float w ){ float e = fwidth( d ) + 1e-5; return 1.0 - smoothstep( w - e, w + e, abs( d ) ); }\n${frag}`,
  }));
  m.material.uniforms.size = { value: new THREE.Vector2(w, h) };
  m.position.y = 0.012; m.renderOrder = 4; m.visible = false; m.frustumCulled = false;
  return m;
}
const u = (extra: Record<string, unknown> = {}): Record<string, THREE.IUniform> => Object.fromEntries(Object.entries({ alpha: 1, tint: new THREE.Color('#ffffff'), t: 0, ...extra }).map(([k, value]) => [k, { value }]));

// the lines are never thinner than the screen can show, and the gold stands on a dark edge: to be seen from the far end
const TARGET = /* glsl */`
uniform float spread; uniform float beat;
void main(){
  float r = length( p ), a = atan( p.y, p.x ), px = fwidth( r ), w = max( 0.014, px * 0.8 );
  float ring = line( r - spread, w ), edge = line( r - spread, w + max( 0.016, px * 0.8 ) );
  float ticks = line( r - spread * 1.22 - w, 0.03 + w * 0.5 ) * step( 0.9, cos( a * 4.0 ) );
  float core = max( 0.034, px * 1.1 ), dot_ = 1.0 - smoothstep( core, core + px, r ), rim = 1.0 - smoothstep( core * 1.6, core * 1.6 + px, r );
  float halo = ( 1.0 - smoothstep( spread - px, spread, r ) ) * 0.3;
  float sweep = line( r - spread * ( 1.0 - fract( t * 0.7 ) * 0.75 ), max( 0.006, px * 0.4 ) ) * 0.5;
  float bright = max( max( ring, ticks ), max( dot_, sweep ) ), dark = max( edge, rim ) * 0.55;
  vec3 lit = mix( tint * 1.5, vec3( 1.9 ), max( dot_, beat ) );
  float A = max( bright, max( halo, dark ) );
  gl_FragColor = vec4( mix( mix( tint * 1.1, vec3( 0.03, 0.02, 0.0 ), clamp( dark * ( 1.0 - bright ), 0.0, 1.0 ) ), lit, bright ), A * alpha );
}`;
const AIM = /* glsl */`
uniform float aim; uniform float width; uniform float reach;
void main(){
  float r = length( p ), a = atan( p.y, p.x ), d = abs( atan( sin( a - aim ), cos( a - aim ) ) );
  float arc = line( r - 2.25, 0.012 ) * ( 1.0 - smoothstep( 0.9, 1.5, d ) ) * 0.5;
  float ticks = line( r - 2.25, 0.07 ) * smoothstep( 0.985, 0.995, cos( a * 24.0 ) ) * ( 1.0 - smoothstep( 0.8, 1.4, d ) ) * 0.55;
  float beam = ( 1.0 - smoothstep( width * 0.55, width, d ) ) * smoothstep( 2.25, 2.5, r ) * ( 1.0 - smoothstep( reach * 0.3, reach, r ) ) * 0.34;
  float head = ( 1.0 - smoothstep( 0.0, 0.012, d * r - max( 0.0, 2.62 - r ) * 0.62 ) ) * smoothstep( 2.3, 2.31, r ) * ( 1.0 - step( 2.62, r ) );
  gl_FragColor = vec4( tint, max( max( arc, ticks ), max( beam, head ) ) * alpha );
}`;
const LANDING = /* glsl */`
void main(){
  float r = length( p ), k = 0.2 + 0.24 * t;
  float ring = line( r - k, 0.009 ), core = ( 1.0 - smoothstep( 0.0, 0.2, r ) ) * 0.42;
  gl_FragColor = vec4( tint, max( ring, core ) * alpha );
}`;

export class Marks {
  readonly group = new THREE.Group();
  readonly tracking = new Tracking();
  private readonly target = decal(2.4, 2.4, TARGET, u({ spread: 0.3, beat: 0, tint: GOLD.clone() }));
  private readonly aim = decal(30, 30, AIM, u({ aim: 0, width: 0.075, reach: 13, tint: GOLD.clone() }));
  private readonly landing = decal(1.4, 1.4, LANDING, u({ tint: SKY.clone() }));
  private readonly lengths: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly paper = document.createElement('canvas');
  private drawn = '';

  constructor() {
    this.group.name = 'marks';
    this.paper.width = 512; this.paper.height = 2048;
    const map = new THREE.CanvasTexture(this.paper); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
    this.lengths = new THREE.Mesh(new THREE.PlaneGeometry(3.05, 12).rotateX(-Math.PI / 2).rotateY(-Math.PI / 2), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, toneMapped: false, fog: false }));
    this.lengths.position.set(6, 0.01, 0); this.lengths.renderOrder = 3; this.lengths.visible = false;
    this.group.add(this.lengths, this.target, this.aim, this.landing, this.tracking.group);
  }

  /** The bowler's target: where he is aiming, how wide his error may be, and the lengths he can choose from. */
  setTarget(o: { x: number; y: number; spread: number; style: BowlingStyle; beat: number; time: number; alpha: number; /** seen from the batter's end */ turned?: boolean } | null): void {
    this.target.visible = this.lengths.visible = o !== null && o.alpha > 0.01;
    if (!o || !this.target.visible) return;
    this.target.position.set(o.x, 0.012, -o.y);
    const un = this.target.material.uniforms; un.spread.value = Math.max(0.15, o.spread); un.beat.value = o.beat; un.t.value = o.time; un.alpha.value = 0.95 * o.alpha;
    this.lengths.material.opacity = 0.75 * o.alpha;
    const zone = lengthZone(o.x, o.style), key = `${o.style}/${zone}/${o.turned ?? false}`;
    if (key !== this.drawn) { this.drawn = key; this.paintLengths(o.style, zone, o.turned ?? false); }
  }
  private paintLengths(style: BowlingStyle, zone: string, turned: boolean): void {
    const c = this.paper.getContext('2d') as CanvasRenderingContext2D, W = 512, H = 2048, y = (x: number): number => H * (1 - x / 12);
    c.clearRect(0, 0, W, H);
    let from = 0;
    for (const [id, to] of style === 'pace' ? PACE_ZONES : SPIN_ZONES) {
      const a = Math.min(12, from), b = Math.min(12, to), on = id === zone;
      from = to;
      if (b - a < 0.05 || id === 'full-toss') continue;
      if (on) { const g = c.createLinearGradient(0, 0, W, 0); g.addColorStop(0, 'rgba(255,207,107,.02)'); g.addColorStop(0.5, 'rgba(255,207,107,.24)'); g.addColorStop(1, 'rgba(255,207,107,.02)'); c.fillStyle = g; c.fillRect(0, y(b), W, y(a) - y(b)); }
      c.fillStyle = on ? 'rgba(255,214,130,.85)' : 'rgba(255,255,255,.3)'; c.fillRect(24, y(b) - 2, W - 48, 4);
      c.font = `600 ${on ? 58 : 46}px "Barlow Condensed", sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = on ? 'rgba(255,226,160,.95)' : 'rgba(255,255,255,.5)';
      const text = LENGTH_LABEL[id].toUpperCase();
      // set along the edge of the strip, clear of the ball's line, to be read from the end the picture is taken from
      // and drawn out along the pitch, as the letters on a road are, because they are read from low down
      c.save(); c.translate(turned ? 30 : W - 30, (y(a) + y(b)) / 2); if (!turned) c.rotate(Math.PI); c.scale(Math.min(1, (W * 0.37) / c.measureText(text).width), Math.min(2.1, (y(a) - y(b)) / (on ? 74 : 60))); c.textAlign = 'left'; c.fillText(text, 0, 0); c.restore();
    }
    (this.lengths.material.map as THREE.CanvasTexture).needsUpdate = true;
  }

  /** Which way the stroke will go: `angle` in degrees round from straight, + towards the off side. */
  setAim(o: { x: number; y: number; angle: number; hand: Hand; lofted: boolean; alpha: number } | null): void {
    this.aim.visible = o !== null && o.alpha > 0.01;
    if (!o || !this.aim.visible) return;
    this.aim.position.set(o.x, 0.013, -o.y);
    const un = this.aim.material.uniforms; un.aim.value = (o.angle * Math.PI / 180) * offSign(o.hand); un.alpha.value = o.alpha; (un.tint.value as THREE.Color).copy(o.lofted ? SKY : GOLD);
  }

  /** Where the ball is about to pitch: a little help in the arcade game. `left` runs 1 to 0 as it gets there. */
  setLanding(p: { x: number; y: number; left: number; full: boolean } | null): void {
    this.landing.visible = p !== null;
    if (!p) return;
    this.landing.position.set(p.x, 0.012, -p.y);
    const un = this.landing.material.uniforms; un.t.value = clamp01(p.left); un.alpha.value = 0.9 * smooth(0, 0.12, p.left) + 0.25; (un.tint.value as THREE.Color).copy(p.full ? GREEN : SKY);
  }
  hide(): void { this.setTarget(null); this.setAim(null); this.setLanding(null); }
}

/** The flight as a line, through every place the ball was: smooth in the air, a corner where it pitched. */
export class FlightLine extends THREE.Curve<THREE.Vector3> {
  readonly rings: number;
  private readonly runs: { c: THREE.CatmullRomCurve3; from: number; to: number }[] = [];
  constructor(pts: readonly THREE.Vector3[]) {
    super();
    const cuts = [0, ...pts.map((_, i) => i).filter((i) => i > 0 && i < pts.length - 1 && pts[i].y < BALL.radius + 0.003 && pts[i - 1].y > pts[i].y && pts[i + 1].y > pts[i].y), pts.length - 1];
    const c = cuts.slice(1).map((to, i) => new THREE.CatmullRomCurve3(pts.slice(cuts[i], to + 1), false, 'centripetal')), all = c.reduce((s, x) => s + x.getLength(), 0);
    // a ring of the tube stands exactly at each corner
    this.rings = Math.max(c.length * 2, Math.min(260, pts.length * 4));
    let at = 0;
    c.forEach((x, i) => { const to = i === c.length - 1 ? 1 : Math.max(at + 1 / this.rings, Math.round((at + x.getLength() / all) * this.rings) / this.rings); this.runs.push({ c: x, from: at, to }); at = to; });
  }
  override getUtoTmapping(u: number): number { return u; }
  override getPoint(t: number, out = new THREE.Vector3()): THREE.Vector3 { const r = this.runs.find((x) => t <= x.to) ?? this.runs[this.runs.length - 1]; return r.c.getPointAt(clamp01((t - r.from) / Math.max(1e-6, r.to - r.from)), out); }
}

/** Ball tracking as television draws it: the real path to the pad, the predicted one to the stumps, and three marks. */
export class Tracking {
  readonly group = new THREE.Group();
  private parts: THREE.Object3D[] = [];
  private seen: THREE.Mesh | null = null; private guess: THREE.Mesh | null = null; private stumps: THREE.Mesh | null = null;
  private marks: { o: THREE.Object3D; at: number }[] = [];
  private split = 0.7;
  constructor() { this.group.name = 'ball-tracking'; this.group.visible = false; }

  open(r: Review): void {
    this.close();
    const f = r.lbw;
    if (!f) return;
    this.group.visible = true;
    // the corridor between the two sets of stumps
    const lane = new THREE.Mesh(new THREE.PlaneGeometry(PITCH.length, PITCH.halfWicket * 2).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#3f8fe8', transparent: true, opacity: 0.34, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, toneMapped: false }));
    lane.position.set(PITCH.length / 2, 0.009, 0); lane.renderOrder = 3; this.keep(lane);
    const path: THREE.Vector3[] = [];
    // from half way down is enough; the whole flight would only clutter the picture
    for (let i = 0; i + 2 < r.flight.length; i += 3) if (r.flight[i] < 16) path.push(new THREE.Vector3(r.flight[i], r.flight[i + 2], -r.flight[i + 1]));
    const pad = new THREE.Vector3(f.pad[0], f.pad[2], -f.pad[1]);
    // the flight is kept 120 times a second: the place where it pitched falls between two of them
    if (f.pitch) { const b = new THREE.Vector3(f.pitch[0], f.pitch[2], -f.pitch[1]), i = path.findIndex((q) => q.x < b.x); if (i > 0) path.splice(i, 0, b); }
    if (path.length < 2) path.unshift(new THREE.Vector3(12, 1.6, pad.z), new THREE.Vector3(6, 0.8, pad.z));
    while (path.length > 2 && path[path.length - 1].x < pad.x + 0.02) path.pop();
    path.push(pad);
    this.seen = this.tube(path, '#f4f6f8', 1); this.guess = null;
    const on: THREE.Vector3[] = [pad.clone()];
    for (let i = 0; i + 2 < f.trail.length; i += 3) { const q = new THREE.Vector3(f.trail[i], f.trail[i + 2], -f.trail[i + 1]); if (q.x < on[on.length - 1].x - 0.002 && q.x > 0.002) on.push(q); }
    if (f.stumps) on.push(new THREE.Vector3(0, f.stumps[2], -f.stumps[1]));
    if (on.length > 1) this.guess = this.tube(on, f.wickets === 'hitting' ? '#ff4d3d' : f.wickets === 'umpires-call' ? '#ffb13d' : '#4aa3ff', 0.8);
    this.split = 0.62; this.marks = [];
    if (f.pitch) this.mark([f.pitch[0], f.pitch[1], 0.02], f.pitching === 'in-line' ? RED : SKY, 0.34, true);
    this.mark(f.pad, f.impact === 'in-line' ? RED : f.impact === 'umpires-call' ? GOLD : SKY, 0.66, false);
    if (f.stumps) this.mark([0, f.stumps[1], f.stumps[2]], f.wickets === 'hitting' ? RED : f.wickets === 'umpires-call' ? GOLD : SKY, 1, false);
    // the wicket itself, lit up when it would have been hit
    const box = this.stumps = new THREE.Mesh(new THREE.BoxGeometry(0.05, PITCH.stumpH + 0.01, PITCH.halfWicket * 2 + 0.01), new THREE.MeshBasicMaterial({ color: f.wickets === 'missing' ? '#4aa3ff' : f.wickets === 'hitting' ? '#ff4d3d' : '#ffb13d', transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
    box.position.set(0, PITCH.stumpH / 2, 0); this.keep(box);
    this.progress(0);
  }
  private keep(o: THREE.Object3D): void { this.parts.push(o); this.group.add(o); }
  private tube(pts: THREE.Vector3[], color: string, opacity: number): THREE.Mesh {
    const c = new FlightLine(pts), m = new THREE.Mesh(new THREE.TubeGeometry(c, c.rings, BALL.radius * 0.92, 14, false), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, toneMapped: false, depthTest: opacity === 1 }));
    m.renderOrder = 6; this.keep(m);
    return m;
  }
  private mark(p: Vec3, c: THREE.Color, at: number, flat: boolean): void {
    const m = new THREE.Mesh(flat ? new THREE.CircleGeometry(0.075, 32).rotateX(-Math.PI / 2) : new THREE.SphereGeometry(BALL.radius * 1.12, 24, 16), new THREE.MeshBasicMaterial({ color: c, toneMapped: false, transparent: true, opacity: 0.95, polygonOffset: flat, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
    m.position.set(p[0], p[2], -p[1]); m.renderOrder = 7; this.keep(m); this.marks.push({ o: m, at });
  }
  /** 0 nothing yet, 1 the ball has reached the stumps. */
  progress(k: number): void {
    const cut = (m: THREE.Mesh | null, f: number): void => { if (!m) return; const n = (m.geometry.index as THREE.BufferAttribute).count; m.geometry.setDrawRange(0, Math.floor((n * clamp01(f)) / 84) * 84); m.visible = f > 0; };
    cut(this.seen, k / this.split); cut(this.guess, (k - this.split) / (1 - this.split));
    for (const m of this.marks) m.o.visible = k >= m.at - 1e-3;
    if (this.stumps) (this.stumps.material as THREE.MeshBasicMaterial).opacity = k >= 1 ? 0.42 : 0;
  }
  close(): void { for (const p of this.parts) { p.removeFromParent(); const m = p as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose(); } this.parts = []; this.marks = []; this.seen = this.guess = this.stumps = null; this.group.visible = false; }
}
