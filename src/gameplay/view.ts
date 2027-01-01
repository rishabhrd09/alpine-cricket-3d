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
import { groundHeight } from '../world/stadium-bank.ts';
import { BallShadow, Glimpse, LEAST, SHUTTER, Streak, TAIL, easyToSee, heldUp } from './ball-look.ts';
import type { BallSize } from './ball-look.ts';
import type { MatchController } from './match-controller.ts';
import type { Person } from './people.ts';
import { FEELINGS } from './stage.ts';
import type { Actor, Stage } from './stage.ts';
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
  const q = p.player, look = q.look, r = look.dress ?? hashString(q.name) % 100, batting = p.role === 'batter';
  // nobody bowls in his cap: the umpire looks after it for the over
  const headgear: Headgear = batting || p.lid ? 'helmet' : p.role === 'bowler' ? 'none' : p.role === 'keeper' ? 'cap' : q.bowl && q.bowl.style === 'pace' ? (r < 40 ? 'cap' : 'none') : r < 24 ? 'hat' : r < 88 ? 'cap' : 'none';
  return {
    seed: look.seed, person: look.person, female: look.female, skin: look.skin, build: look.build, waist: look.waist, moustache: look.moustache, hair: look.hair, hairColor: look.hairColor, beard: look.beard,
    role: batting ? 'batter' : p.role === 'keeper' ? 'keeper' : q.bowl ? 'bowler' : 'fielder', kit: kitOf(teamOf(q), whites), headgear,
    number: q.number, name: q.short, sleeves: r % 3 === 0 ? 'long' : 'short', jumper: whites && cool && r % 2 === 0, shades: look.shades && !batting && !cool, leftHanded: batting ? q.hand === 'left' : q.bowl?.arm === 'left',
  };
}

export interface DrawOptions { /** first person: whose head is not drawn */ eyes?: Person | null; /** radius on screen, in pixels, below which the ball is held up to be seen */ ballPixels?: number; /** how the player wants to see it, while he is playing */ ballSize?: BallSize; /** it is on its way to him: he sees it through his own man */ facing?: boolean; /** a slow-motion camera has a quick shutter: no smear, and the stitches can be counted */ slow?: boolean; /** false clears the field for the ball tracking */ people?: boolean }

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
  private readonly shade = new BallShadow();
  private readonly glimpse = new Glimpse();
  private whites = false; private cool = false;
  private hidden: Figure | null = null;
  /** match time of the last picture */ private drawn = 0;
  streaks = true;

  constructor(engine: Engine, factory: FigureFactory) {
    this.engine = engine; this.factory = factory;
    this.root.name = 'match'; this.root.visible = false;
    this.streak = new Streak();
    this.root.add(this.ball.object, this.streak.mesh, this.shade.group, this.glimpse.mesh);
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
  /** Whoever stands within a few steps of a man who is talking: he looks at him. */
  private near(s: Stage, a: Actor): Actor | null {
    let best: Actor | null = null, bd = 3.2;
    for (let i = 0; i < s.count; i++) { const o = s.actors[i], d = Math.hypot(o.rig.x - a.rig.x, o.rig.y - a.rig.y); if (o !== a && o.who && d < bd) { bd = d; best = o; } }
    return best;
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
      const mood = FEELINGS[Math.floor(a.feels)], mate = p.act === 'chat' ? this.near(s, a) : null;
      if (mate) f.watch(mate.rig.x, mate.rig.y, 1.64);
      else if (!s.ballOn || !s.live || mood === 'joy' || mood === 'roar' || mood === 'dismay') f.watch(); else if (Math.hypot(b0[0] - a.rig.x, b0[1] - a.rig.y) < 1.1 && !a.bat) f.watch(a.rig.x > 9 ? 0 : L, 0, 0.7); else f.watch(b0[0], b0[1], b0[2]);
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

    // the ball: life-size, but never lost to the eye from the far gantry
    const b = this.ball.object, [x, y, z] = s.ball;
    let k = 1;
    b.visible = s.ballOn && o.people !== false;
    if (b.visible) {
      toScene(s.ball, s.end, _v);
      const r = (BALL.radius * px) / Math.max(0.2, _v.distanceTo(cam.position)), least = LEAST[o.ballSize ?? 'true'] * H;
      k = least > 0 ? easyToSee(r, least) : heldUp(r, o.ballPixels ?? 1.2);
      const ground = groundHeight(_v.x, _v.z);
      _pose.p[0] = x; _pose.p[1] = y; _pose.p[2] = Math.max(z, k > 1.02 ? ground + BALL.radius * k : z); _pose.q = s.spin; placeObject(b, _pose);
      b.scale.setScalar(k);
      // what the shutter sees of the spin: all of it from one picture to the next, or the two-thousandth of a second of a slow-motion camera
      const w = Math.hypot(s.turn[0], s.turn[1], s.turn[2]);
      this.ball.setSpin(_axis.set(s.turn[0], s.turn[2], -s.turn[1]).divideScalar(w || 1).applyQuaternion(_back.copy(b.quaternion).invert()), w * (o.slow ? 0.0005 : Math.min(dt, 1 / 50)));
      this.shade.update(_v, ground, k, this.engine.shadows, s.end);
    } else this.shade.hide();
    this.streak.update(s, this.streaks && !o.slow && s.live && s.ballOn, cam, BALL.radius * k, this.ball.leather, (o.ballSize ?? 'true') === 'true' ? SHUTTER : TAIL);
    this.glimpse.update(b.visible && o.facing === true && (o.ballSize ?? 'true') !== 'true', b, cam, BALL.radius * k, this.ball.leather);

    this.stumps.forEach((set, e) => {
      set.setGlow(s.broken[e as 0 | 1] && !this.whites);
      for (let i = 0; i < 3; i++) { const p = s.rods[e * 5 + i], m = set.stumps[i]; m.quaternion.set(p.q[0], p.q[2], -p.q[1], p.q[3]); _v.set(0, -PITCH.stumpH / 2, 0).applyQuaternion(m.quaternion); m.position.set(p.p[0] + _v.x, p.p[2] + _v.y, -p.p[1] + _v.z); }
      for (let i = 0; i < 2; i++) { const p = s.rods[e * 5 + 3 + i], m = set.bails[i]; placeObject(m, p); m.quaternion.multiply(OVER); }
    });
  }

  dispose(): void { this.clear(); this.root.removeFromParent(); this.helmet.removeFromParent(); }
}

const _v = new THREE.Vector3(), _axis = new THREE.Vector3(), _back = new THREE.Quaternion(), _pose: Pose = { p: [0, 0, 0], q: [0, 0, 0, 1] };
