// Draws a match: every person, bat, ball and stump of one `Stage`, live or replayed. It reads and never decides.
//
// Everything sits under `root`, which lies along the pitch frame of the end being bowled to and turns half a circle about
// the middle of the pitch when the bowling changes ends.
import * as THREE from 'three';
import type { Engine } from '../core/engine.ts';
import { clamp, hashString } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { createBallMesh, createBat, createHelmetView, createStumpSet } from '../characters/equipment.ts';
import type { Figure, FigureFactory, FigureSpec, Headgear, Kit } from '../characters/figure.ts';
import { BALL, PITCH } from '../physics/cricket-ball.ts';
import type { Pose } from '../physics/cricket-ball.ts';
import type { MatchController } from './match-controller.ts';
import type { Person } from './people.ts';
import { FEELINGS } from './stage.ts';
import type { Stage } from './stage.ts';
import { teamOf } from './teams.ts';
import type { Team } from './teams.ts';

const L = PITCH.length;
/** Pitch frame of an end to the scene. */
export function toScene(p: Vec3, end: 0 | 1, out: THREE.Vector3): THREE.Vector3 { return end ? out.set(L - p[0], p[2], p[1]) : out.set(p[0], p[2], -p[1]); }

const FLAT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2), OVER = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
/** A pose in the pitch frame (z up) for an object whose own axes are the physics body's. */
export function placeObject(o: THREE.Object3D, p: Pose): void { o.position.set(p.p[0], p.p[2], -p.p[1]); o.quaternion.set(p.q[0], p.q[2], -p.q[1], p.q[3]).multiply(FLAT); }

const GRIPS = ['#1b2230', '#c8322f', '#e9e6dc', '#2c6fb3', '#e0b13c', '#2f8f6b', '#5a3a86'];
const UMPIRES: Record<Kit['style'], Kit> = {
  whites: { shirt: '#f3f1ea', trim: '#d8d5ca', trousers: '#23262c', cap: '#f0ede4', helmet: '#222', pads: '#fff', gloves: '#fff', style: 'whites' },
  coloured: { shirt: '#b7cfe0', trim: '#33475b', trousers: '#1d2229', cap: '#1d2a38', helmet: '#222', pads: '#fff', gloves: '#fff', style: 'whites' },
};

export function kitOf(t: Team, whites: boolean): Kit {
  const c = t.colours, badge = t.nation ? '' : t.short;
  return whites
    ? { shirt: '#f4f1e7', trim: c.accent, trousers: '#f1eee4', cap: c.cap, helmet: c.helmet, pads: '#f4f3ee', gloves: '#f2f0ea', style: 'whites', badge }
    : { shirt: c.shirt, trim: c.trim, trousers: c.trousers, cap: c.cap, helmet: c.helmet, pads: c.pads, gloves: c.gloves, style: 'coloured', badge };
}

function specOf(p: Person, whites: boolean, cool: boolean): FigureSpec {
  if (!p.player) {
    const k = p.seed > 0.5;
    return { seed: k ? 9021 : 4417, skin: k ? 3 : 1, build: k ? 0.7 : 0.5, hair: 'short', hairColor: k ? '#2a2422' : '#9a948c', beard: k ? 0.3 : 0, role: 'umpire', kit: UMPIRES[whites ? 'whites' : 'coloured'], headgear: k ? 'hat' : 'cap', sleeves: 'long' };
  }
  const q = p.player, look = q.look, r = hashString(q.name) % 100, batting = p.role === 'batter';
  // nobody bowls in his cap: the umpire looks after it for the over
  const headgear: Headgear = batting || p.lid ? 'helmet' : p.role === 'bowler' ? 'none' : p.role === 'keeper' ? 'cap' : q.bowl && q.bowl.style === 'pace' ? (r < 40 ? 'cap' : 'none') : r < 24 ? 'hat' : r < 88 ? 'cap' : 'none';
  return {
    seed: look.seed, person: look.person, female: look.female, skin: look.skin, build: look.build, hair: look.hair, hairColor: look.hairColor, beard: look.beard,
    role: batting ? 'batter' : p.role === 'keeper' ? 'keeper' : q.bowl ? 'bowler' : 'fielder', kit: kitOf(teamOf(q), whites), headgear,
    number: q.number, name: q.short, sleeves: r % 3 === 0 ? 'long' : 'short', jumper: whites && cool && r % 2 === 0, shades: look.shades && !batting && !cool, leftHanded: batting ? q.hand === 'left' : q.bowl?.arm === 'left',
  };
}

export interface DrawOptions { /** first person: whose head is not drawn */ eyes?: Person | null; /** smallest radius of the ball on screen, in pixels */ ballPixels?: number; /** false clears the field for the ball tracking */ people?: boolean }

export class MatchView {
  readonly root = new THREE.Group();
  /** what a batter sees of his helmet; lives on the camera */ readonly helmet = createHelmetView();
  readonly ball = createBallMesh();
  private readonly engine: Engine;
  private readonly factory: FigureFactory;
  private readonly made = new Map<string, Figure>();
  private readonly bats = new Map<string, THREE.Object3D>();
  private readonly seen = new Set<string>();
  private readonly stumps = [createStumpSet(), createStumpSet()];
  private readonly streak: Streak;
  private readonly spot: THREE.Mesh;
  private whites = false; private cool = false;
  private hidden: Figure | null = null;
  /** match time of the last picture */ private drawn = 0;
  streaks = true;

  constructor(engine: Engine, factory: FigureFactory) {
    this.engine = engine; this.factory = factory;
    this.root.name = 'match'; this.root.visible = false;
    this.streak = new Streak(); this.spot = contactShadow();
    this.root.add(this.ball.object, this.streak.mesh, this.spot);
    for (const s of this.stumps) this.root.add(s.group);
    this.helmet.visible = false;
    engine.camera.add(this.helmet);
    engine.scene.add(this.root);
    if (!engine.camera.parent) engine.scene.add(engine.camera);
  }

  /** Dresses everybody this match needs next, a few at a time. Returns what is still to do. */
  dress(m: MatchController, budget = 1): number {
    const whites = m.match.format.ball === 'red', cool = m.settings.tod !== 'midday' && m.settings.tod !== 'golden';
    if (whites !== this.whites || cool !== this.cool) { this.clear(); this.whites = whites; this.cool = cool; }
    const todo = [...m.everyoneBatting(), ...m.men, ...m.umpires].filter((p) => !this.made.has(this.key(p)));
    for (const p of todo.slice(0, budget)) this.figure(p);
    return Math.max(0, todo.length - budget);
  }
  private key(p: Person): string { return p.player ? `${p.team}/${p.player.id}/${p.role === 'batter' ? 'bat' : p.lid ? 'close' : p.role === 'bowler' ? 'bowl' : 'field'}/${p.player.name}` : `umpire/${p.seed}`; }
  private figure(p: Person): Figure {
    const k = this.key(p);
    let f = this.made.get(k);
    if (!f) { f = this.factory.create(specOf(p, this.whites, this.cool)); f.root.visible = false; this.made.set(k, f); this.root.add(f.root); }
    return f;
  }
  private bat(k: string, p: Person): THREE.Object3D {
    let b = this.bats.get(k);
    if (!b) { const seed = p.player?.look.seed ?? 1; b = createBat({ seed, grip: GRIPS[seed % GRIPS.length], sticker: GRIPS[(seed >> 3) % GRIPS.length] }); this.bats.set(k, b); this.root.add(b); }
    return b;
  }
  /** Lets go of people who have left the ground: after an innings, or for a new match. */
  tidy(m: MatchController): void {
    const keep = new Set([...m.men, ...m.bats, ...m.umpires].map((p) => this.key(p)));
    for (const [k, f] of this.made) if (!keep.has(k)) { f.dispose(); this.made.delete(k); const b = this.bats.get(k); if (b) { b.removeFromParent(); this.bats.delete(k); } }
  }
  clear(): void { for (const f of this.made.values()) f.dispose(); this.made.clear(); for (const b of this.bats.values()) b.removeFromParent(); this.bats.clear(); this.hidden = null; }

  setBall(m: MatchController): void { this.ball.setCondition(m.cond.kind, m.cond.overs, m.cond.rough, m.cond.gloss); }

  draw(s: Stage, o: DrawOptions = {}): void {
    const cam = this.engine.camera, H = this.engine.size.height, px = H / (2 * Math.tan((cam.fov * Math.PI) / 360)), lod = this.engine.quality.figureLod;
    this.root.position.set(s.end ? L : 0, 0, 0); this.root.rotation.y = s.end ? Math.PI : 0;
    this.seen.clear();
    // blinks and cloth keep the match's time, so that slow motion slows them too
    const dt = clamp(s.now - this.drawn, 0, 0.1), b0 = s.ball; this.drawn = s.now;
    let eyes: Figure | null = null;
    for (let i = 0; i < s.count; i++) {
      const a = s.actors[i], p = a.who;
      if (!p || o.people === false) continue;
      const k = this.key(p), f = this.figure(p), first = o.eyes === p;
      this.seen.add(k);
      f.root.visible = true;
      f.setMood(FEELINGS[Math.floor(a.feels)], a.feels % 1);
      // eyes on the ball; whoever has it in the hand looks at the stumps he is bowling at
      if (!s.ballOn || !s.live || FEELINGS[Math.floor(a.feels)] === 'joy' || FEELINGS[Math.floor(a.feels)] === 'dismay') f.watch(); else if (Math.hypot(b0[0] - a.rig.x, b0[1] - a.rig.y) < 1.1 && !a.bat) f.watch(a.rig.x > 9 ? 0 : L, 0, 0.7); else f.watch(b0[0], b0[1], b0[2]);
      f.apply(a.rig, dt);
      toScene([a.rig.x, a.rig.y, 1], s.end, _v);
      const size = (1.8 * px * lod) / Math.max(0.5, _v.distanceTo(cam.position));
      f.setDetail(size > 250 ? 0 : size > 85 ? 1 : 2);
      if (first) eyes = f;
      if (a.bat) { const b = this.bat(k, p); b.visible = true; placeObject(b, a.bat); }
    }
    for (const [k, f] of this.made) if (!this.seen.has(k)) f.root.visible = false;
    for (const [k, b] of this.bats) if (!this.seen.has(k)) b.visible = false;
    if (eyes !== this.hidden) { this.hidden?.setHeadHidden(false); eyes?.setHeadHidden(true); this.hidden = eyes; }
    this.helmet.visible = eyes !== null;

    // the ball: never smaller than a couple of pixels, so it can be followed from the far gantry
    const b = this.ball.object, [x, y, z] = s.ball;
    b.visible = s.ballOn && o.people !== false;
    if (b.visible) {
      _pose.p[0] = x; _pose.p[1] = y; _pose.p[2] = z; _pose.q = s.spin; placeObject(b, _pose);
      toScene(s.ball, s.end, _v);
      const r = (BALL.radius * px) / Math.max(0.2, _v.distanceTo(cam.position)), k = Math.min(3.4, Math.max(1, (o.ballPixels ?? 2.2) / r));
      b.scale.setScalar(k);
      const h = Math.max(0, z - BALL.radius), m = this.spot.material as THREE.MeshBasicMaterial;
      this.spot.visible = s.live && h < 9; this.spot.position.set(x, 0.008, -y); this.spot.scale.setScalar((0.1 + h * 0.035) * Math.sqrt(k)); m.opacity = 0.5 / (1 + h * 1.5);
    } else this.spot.visible = false;
    this.streak.update(s, this.streaks && s.live && s.ballOn, cam, px, s.end);

    this.stumps.forEach((set, e) => {
      set.setGlow(s.broken[e as 0 | 1] && !this.whites);
      for (let i = 0; i < 3; i++) { const p = s.rods[e * 5 + i], m = set.stumps[i]; m.quaternion.set(p.q[0], p.q[2], -p.q[1], p.q[3]); _v.set(0, -PITCH.stumpH / 2, 0).applyQuaternion(m.quaternion); m.position.set(p.p[0] + _v.x, p.p[2] + _v.y, -p.p[1] + _v.z); }
      for (let i = 0; i < 2; i++) { const p = s.rods[e * 5 + 3 + i], m = set.bails[i]; placeObject(m, p); m.quaternion.multiply(OVER); }
    });
  }

  dispose(): void { this.clear(); this.root.removeFromParent(); this.helmet.removeFromParent(); }
}

const _v = new THREE.Vector3(), _pose: Pose = { p: [0, 0, 0], q: [0, 0, 0, 1] };

/** A soft dark spot under the ball: the eye reads height from it when the real shadow is too small for the shadow map. */
function contactShadow(): THREE.Mesh {
  const n = 64, d = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) { const r = Math.hypot((i % n) - 31.5, Math.floor(i / n) - 31.5) / 31.5; d[i * 4 + 3] = 255 * Math.max(0, 1 - r) ** 1.6; }
  const t = new THREE.DataTexture(d, n, n); t.needsUpdate = true; t.magFilter = t.minFilter = THREE.LinearFilter;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: t, color: '#05080a', transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.name = 'ball-shadow'; m.renderOrder = 2;
  return m;
}

/** What a camera's shutter does to a ball at ninety miles an hour: a short pale streak behind it, wider when it is fast. */
class Streak {
  readonly mesh: THREE.Mesh;
  private readonly n = 14;
  private readonly pos: Float32Array;
  private readonly past: number[] = [];
  private clock = -1;
  constructor() {
    const g = new THREE.BufferGeometry(), n = this.n, idx: number[] = [], a = new Float32Array(n * 2);
    this.pos = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) { a[i * 2] = a[i * 2 + 1] = (1 - i / (n - 1)) ** 1.7; if (i < n - 1) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); } }
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('fade', new THREE.BufferAttribute(a, 1)); g.setIndex(idx);
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { alpha: { value: 0.3 } }, vertexShader: 'attribute float fade; varying float f; void main(){ f = fade; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: 'varying float f; uniform float alpha; void main(){ gl_FragColor = vec4(vec3(1.0, 0.985, 0.94), f * alpha); }' });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.name = 'ball-streak'; this.mesh.renderOrder = 3;
  }
  update(s: Stage, on: boolean, cam: THREE.PerspectiveCamera, px: number, end: 0 | 1): void {
    const P = this.past;
    if (!on || s.clock < this.clock || s.clock - this.clock > 0.2) P.length = 0;
    if (on && s.clock > this.clock) { P.unshift(s.ball[0], s.ball[1], s.ball[2], s.clock); while (P.length > 4 && P[P.length - 1] < s.clock - 0.075) P.length -= 4; }
    this.clock = s.clock;
    const count = P.length / 4;
    this.mesh.visible = on && count > 2;
    if (!this.mesh.visible) return;
    const len = Math.hypot(P[0] - P[P.length - 4], P[1] - P[P.length - 3], P[2] - P[P.length - 2]), speed = len / Math.max(0.01, P[3] - P[P.length - 1]);
    (this.mesh.material as THREE.ShaderMaterial).uniforms.alpha.value = Math.min(0.34, Math.max(0, (speed - 9) / 60));
    // the camera, in the frame of the group the streak lives in
    _c.copy(cam.position); if (end) { _c.x = L - _c.x; _c.z = -_c.z; }
    for (let i = 0; i < this.n; i++) {
      const u = (i / (this.n - 1)) * (count - 1), k = Math.min(count - 2, Math.floor(u)), f = u - k, A = k * 4, B = A + 4;
      const x = P[A] + (P[B] - P[A]) * f, y = P[A + 1] + (P[B + 1] - P[A + 1]) * f, z = P[A + 2] + (P[B + 2] - P[A + 2]) * f;
      _p.set(x, z, -y); _d.set(P[A] - P[B], P[A + 2] - P[B + 2], -(P[A + 1] - P[B + 1]));
      _w.subVectors(_c, _p); const far = _w.length(); _w.cross(_d).normalize().multiplyScalar(Math.max(BALL.radius, (1.6 * far) / px) * 0.9 * (1 - 0.6 * (i / this.n)));
      this.pos.set([_p.x + _w.x, _p.y + _w.y, _p.z + _w.z, _p.x - _w.x, _p.y - _w.y, _p.z - _w.z], i * 6);
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
  }
}
const _c = new THREE.Vector3(), _p = new THREE.Vector3(), _d = new THREE.Vector3(), _w = new THREE.Vector3();
