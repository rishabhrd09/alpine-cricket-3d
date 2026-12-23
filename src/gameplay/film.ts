// "A day at the ground": a short film the engine plays live. One real ball is bowled and driven for four before the
// curtain goes up, kept on tape, and then looked at through a dozen film lenses at whatever speed each shot asks for.
// Nothing in it is recorded in advance, so it is a different ball every time and as sharp as the screen it is shown on.
import * as THREE from 'three';
import type { Part } from '../core/audio-score.ts';
import { clamp, clamp01, lerp, smooth } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { Engine } from '../core/engine.ts';
import { B, eyesAt, fistAt, jointAt } from '../characters/skeleton.ts';
import type { Rig } from '../characters/skeleton.ts';
import { PITCH } from '../physics/cricket-ball.ts';
import type { TimeOfDay } from '../physics/conditions.ts';
import type { Sky } from '../physics/weather-play.ts';
import { LAKE } from '../world/site-plan.ts';
import type { CrowdModule } from '../world/types.ts';
import { MatchController } from './match-controller.ts';
import type { MatchEvent } from './events.ts';
import type { MatchSettings } from './match-controller.ts';
import type { Person } from './people.ts';
import { Recorder, capture, makeStage, turnBall } from './stage.ts';
import type { Stage } from './stage.ts';
import { toScene } from './view.ts';

/** What a shot is given to compose with; points are in the scene. */
interface Set3 {
  /** 0..1 through the shot, and seconds */ k: number; t: number;
  ball: THREE.Vector3; /** the way the ball is going, flat */ way: THREE.Vector3; hand: THREE.Vector3;
  bowler: THREE.Vector3; striker: THREE.Vector3; /** between the eyes */ gaze: THREE.Vector3; face: THREE.Vector3; hit: THREE.Vector3; bounce: THREE.Vector3;
}
interface Lens { eye: THREE.Vector3; at: THREE.Vector3; fov: number; /** m, or null for all sharp */ focus: number | null; stop: number; roll: number }
interface Shot {
  id: string; music?: Part; s: number; tod: TimeOfDay; sky?: Sky; wet?: number;
  /** where on the tape it starts, and how fast it runs; none: the match does not matter */ from?: (m: Marks) => number; speed?: number;
  shoot(p: Set3, c: Lens): void; begin?(crowd: CrowdModule | null): void;
}
/** Times on the tape. */
interface Marks { release: number; bounce: number; hit: number; rope: number }

const ease = (k: number): number => smooth(0, 1, k), drift = (k: number): number => k + (smooth(0, 1, k) - k) * 0.5;
const mix = (o: THREE.Vector3, a: readonly number[], b: readonly number[], k: number): THREE.Vector3 => o.set(lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k));
const L = PITCH.length;

const SHOTS: readonly Shot[] = [
  { id: 'lake', music: { piano: [[0.7, 50, 0.5], [1.15, 57, 0.4], [1.6, 62, 0.42], [2.05, 66, 0.5], [2.6, 64, 0.42], [3.2, 49, 0.48], [3.65, 57, 0.38], [4.1, 64, 0.42], [4.65, 73, 0.4]], strings: [[0.2, [50, 57], 0.5, 2.6, 1.2, 2.6]] },
     s: 5.4, tod: 'morning', shoot(p, c) { const k = drift(p.k); mix(c.eye, [-50, LAKE.y + 0.75, 115.5], [-44.5, LAKE.y + 0.95, 113.4], k); mix(c.at, [8, 9, 97], [12, 8, 98], k); c.fov = 36; c.focus = lerp(16, 24, k); c.stop = 4; } },
  { id: 'lupins', music: { piano: [[0.1, 47, 0.48], [0.5, 54, 0.38], [0.95, 59, 0.4], [1.4, 62, 0.42], [1.9, 66, 0.5], [2.6, 43, 0.5], [2.6, 69, 0.48], [3.05, 50, 0.38], [3.5, 59, 0.42], [3.95, 67, 0.4]], strings: [[0, [47, 54, 62], 0.36, 1.4, 0.8, 2.4]] },
     s: 4.2, tod: 'morning', shoot(p, c) { const k = drift(p.k); mix(c.eye, [9.2, 0.05, 92.4], [12.2, 0.32, 91.8], k); mix(c.at, [60, 3.4, 87], [60, 3.6, 85], k); c.fov = 34; c.focus = lerp(1.7, 46, smooth(0.42, 0.8, p.k)); c.stop = 2; } },
  { id: 'dew', music: { piano: [[0.1, 40, 0.48], [0.5, 47, 0.38], [0.95, 55, 0.42], [1.4, 62, 0.44], [2.0, 66, 0.46], [2.4, 45, 0.48], [2.85, 52, 0.36], [3.3, 57, 0.4], [3.7, 62, 0.36]], strings: [[0, [52, 59, 67], 0.34, 1.2, 0.8, 2.2]] },
     s: 4, tod: 'morning', shoot(p, c) { const k = drift(p.k); mix(c.eye, [-43.5, 0.075, 6.4], [-42.4, 0.13, 5.6], k); mix(c.at, [40, 5.2, -20], [40, 6.4, -20], k); c.fov = 38; c.focus = lerp(0.55, 90, smooth(0.45, 0.85, p.k)); c.stop = 2.8; } },
  { id: 'guard', music: { piano: [[0.2, 74, 0.36], [0.2, 38, 0.42], [1.6, 69, 0.3], [1.6, 38, 0.32], [3.0, 74, 0.32], [3.0, 38, 0.36]], strings: [[0.2, [38, 45], 0.42, 3.2, 4, 3]] },
     s: 4.2, tod: 'golden', from: (m) => m.release - 3.5, speed: 0.82, shoot(p, c) { const k = drift(p.k); mix(c.eye, [-1.75, 0.5, 0.66], [-1.6, 0.54, 0.56], k); mix(c.at, [L, 2.3, -1.1], [L, 2.5, -0.9], k); c.fov = 27; c.focus = lerp(1.75, 24, smooth(0.35, 0.7, p.k)); c.stop = 2.4; } },
  { id: 'stride', music: { piano: [[0, 38, 0.36], [0.44, 38, 0.32], [0.88, 38, 0.38], [1.32, 38, 0.36], [1.76, 38, 0.44], [2.2, 38, 0.4], [2.64, 38, 0.5], [3.08, 38, 0.46]], strings: [[0, [50, 57, 62], 0.3, 3.2, 1.2, 1.6]] },
     s: 3.4, tod: 'golden', from: (m) => m.release - 1.55, speed: 0.42, shoot(p, c) { c.eye.set(p.bowler.x - 1.7, 0.42, p.bowler.z + 3.1); c.at.set(p.bowler.x - 0.1, 0.98, p.bowler.z); c.fov = 38; c.focus = c.eye.distanceTo(c.at); c.stop = 2; c.roll = 0.02; } },
  { id: 'release', music: { piano: [[0.3, 64, 0.38], [0.9, 66, 0.42], [1.6, 69, 0.46], [2.3, 71, 0.48]], strings: [[0, [45, 52, 59], 0.46, 2.4, 2.4, 2]] },
     s: 3, tod: 'golden', from: (m) => m.release - 0.26, speed: 0.14, shoot(p, c) { const k = ease(p.k); c.eye.set(L - 3.0, lerp(1.75, 2.0, k), -1.05); c.at.copy(p.gaze).lerp(p.hand, 0.42); c.fov = 38; c.focus = c.eye.distanceTo(p.gaze); c.stop = 2; } },
  { id: 'seam', music: { piano: [[0.15, 86, 0.26], [0.75, 81, 0.24], [1.35, 76, 0.26], [1.95, 86, 0.22], [2.5, 83, 0.2]] },
     s: 3, tod: 'golden', from: (m) => m.release + 0.09, speed: 0.1, shoot(p, c) { const k = p.k; c.eye.set(p.ball.x + lerp(0.34, 0.26, k), p.ball.y + 0.07, p.ball.z + lerp(0.3, -0.14, k)); c.at.copy(p.ball); c.fov = 24; c.focus = c.eye.distanceTo(p.ball) - 0.03; c.stop = 5.6; } },
  { id: 'eyes', music: { piano: [[0.3, 38, 0.42], [1.4, 38, 0.36]] },
     s: 2.6, tod: 'golden', from: (m) => m.release - 0.12, speed: 0.2, shoot(p, c) { const k = drift(p.k); c.eye.copy(p.gaze).addScaledVector(p.face, lerp(1.5, 1.32, k)).add(_o.set(0, -0.05, 0.22)); c.at.copy(p.gaze); c.fov = 15; c.focus = c.eye.distanceTo(p.gaze) - 0.05; c.stop = 2.2; } },
  { id: 'drive', music: { piano: [[2.6, 26, 0.85], [2.6, 38, 0.85], [2.6, 45, 0.6], [2.61, 50, 0.6], [2.62, 54, 0.52], [2.63, 57, 0.55], [2.64, 62, 0.6], [2.66, 66, 0.62], [2.68, 69, 0.7], [2.7, 74, 0.72], [3.3, 76, 0.5], [3.72, 74, 0.5], [4.12, 69, 0.46]], strings: [[2.5, [50, 57, 62, 66], 0.62, 0.35, 1.7, 2.2]] },
     s: 4.4, tod: 'golden', from: (m) => m.hit - 0.3, speed: 0.115, shoot(p, c) { const k = drift(p.k); c.eye.set(p.hit.x + lerp(2.3, 1.9, k), 0.62, p.hit.z - lerp(2.5, 2.2, k)); c.at.set(lerp(p.hit.x, p.striker.x, 0.55), lerp(0.92, 1.0, k), lerp(p.hit.z, p.striker.z, 0.55)); c.fov = 43; c.focus = c.eye.distanceTo(p.hit); c.stop = 2.8; } },
  { id: 'chase', music: { piano: [[0, 43, 0.62], [0, 59, 0.5], [0.32, 62, 0.46], [0.64, 67, 0.5], [0.96, 71, 0.52], [1.28, 74, 0.55], [1.6, 78, 0.62], [2.1, 76, 0.55], [2.5, 74, 0.52], [2.92, 71, 0.5]], strings: [[0, [55, 59, 62, 67], 0.56, 0.6, 2.2, 1.6]] },
     s: 3.4, tod: 'golden', from: (m) => m.hit + 0.35, speed: 0.72, shoot(p, c) { c.eye.copy(p.ball).addScaledVector(p.way, -3.1).add(_o.set(0, 0.5 + 0.35 * p.k, 0)); c.eye.y = Math.max(0.3, c.eye.y); c.at.copy(p.ball).addScaledVector(p.way, 3).setY(Math.max(0.5, p.ball.y * 0.7)); c.fov = 46; c.focus = 3.2; c.stop = 4; } },
  { id: 'crowd', music: { piano: [[0, 45, 0.62], [0.32, 64, 0.5], [0.64, 69, 0.52], [0.96, 73, 0.55], [1.28, 76, 0.58], [1.7, 81, 0.62], [2.3, 78, 0.5], [2.8, 76, 0.46]], strings: [[0, [57, 61, 64, 69], 0.56, 0.5, 1.6, 1.8]] },
     s: 3.4, tod: 'golden', from: (m) => m.rope - 0.4, speed: 1, begin(w) { w?.react('cheer', 1); }, shoot(p, c) { const k = drift(p.k); mix(c.eye, [-25.5, 1.55, 35.4], [-22.6, 2.0, 36.6], k); mix(c.at, [-30.6, 2.05, 48], [-31.4, 2.3, 48], k); c.fov = 26; c.focus = 13; c.stop = 2.8; } },
  { id: 'rain', music: { piano: [[0.5, 47, 0.42], [1.1, 66, 0.34], [1.7, 69, 0.34], [2.25, 74, 0.36], [2.9, 43, 0.42], [3.5, 59, 0.34], [4.0, 66, 0.34], [4.55, 74, 0.34]], strings: [[0.4, [47, 54], 0.3, 1.8, 1.6, 2]] },
     s: 5.2, tod: 'dusk', sky: 'drizzle', wet: 0.8, shoot(p, c) { const k = drift(p.k); mix(c.eye, [23, 0.36, 89.7], [26.6, 0.5, 89.4], k); mix(c.at, [60, 2.1, 87.5], [60, 2.0, 87.3], k); c.fov = 26; c.focus = lerp(9, 16, k); c.stop = 1.8; } },
  { id: 'night', music: { piano: [[0.2, 42, 0.48], [0.7, 62, 0.42], [1.15, 69, 0.45], [1.6, 74, 0.5], [2.2, 43, 0.5], [2.65, 59, 0.42], [3.05, 62, 0.44], [3.45, 67, 0.48], [3.9, 45, 0.42], [4.6, 38, 0.6], [4.6, 45, 0.45], [4.75, 50, 0.45], [4.9, 54, 0.42], [5.05, 57, 0.44], [5.25, 62, 0.48], [5.5, 66, 0.5], [5.8, 69, 0.5], [6.2, 74, 0.52]], strings: [[0.2, [42, 50, 57], 0.36, 1.6, 0.6, 1.6], [2.2, [43, 50, 59], 0.4, 1, 0.8, 1], [4.4, [38, 50, 57, 66], 0.55, 1.2, 1.4, 2.4]] },
     s: 7.4, tod: 'dusk', from: (m) => m.release - 1.2, speed: 0.6, shoot(p, c) { const k = ease(p.k); mix(c.eye, [-58, 7, -20], [-90, 46, -52], k); mix(c.at, [30, 4, 0], [40, 19, 14], k); c.fov = lerp(42, 52, k); c.focus = null; c.stop = 8; } },
];

const _o = new THREE.Vector3(), _p: Vec3 = [0, 0, 0];

export class Film {
  readonly shots = SHOTS;
  /** the shot on screen */ i = -1;
  /** seconds into it */ t = 0;
  private readonly tape = new Recorder(16, 120);
  private readonly stage = makeStage();
  private marks: Marks = { release: 0, bounce: 0, hit: 0, rope: 0 };
  private bowler: Person | null = null; private striker: Person | null = null;
  private readonly hit: Vec3 = [0, 0, 0]; private readonly bounce: Vec3 = [0, 0, 0];
  private readonly set: Set3 = { k: 0, t: 0, ball: new THREE.Vector3(), way: new THREE.Vector3(-1, 0, 0), hand: new THREE.Vector3(), bowler: new THREE.Vector3(), striker: new THREE.Vector3(), gaze: new THREE.Vector3(), face: new THREE.Vector3(1, 0, 0), hit: new THREE.Vector3(), bounce: new THREE.Vector3() };
  private readonly lens: Lens = { eye: new THREE.Vector3(), at: new THREE.Vector3(), fov: 40, focus: null, stop: 4, roll: 0 };
  private readonly was = new THREE.Vector3();
  /** what can be heard on the tape, and when */ private cues: { t: number; e: MatchEvent }[] = []; private heard = 0;
  /** the look of the day, and the sky over it */ onScene: ((tod: TimeOfDay, sky: Sky, wet: number) => void) | null = null;
  onCue: ((e: MatchEvent) => void) | null = null;
  onMusic: ((p: Part) => void) | null = null;
  crowd: CrowdModule | null = null;

  /** the shot is of the match, at its own speed */ get taped(): boolean { return this.i >= 0 && SHOTS[this.i].from !== undefined; }
  get running(): boolean { return this.i >= 0; }
  get shot(): Shot { return SHOTS[Math.max(0, this.i)]; }
  /** 0..1, the name of the game over the first and the last shot */
  get title(): number { const s = this.shot, t = this.t; return this.i === 0 ? smooth(1.4, 2.6, t) * (1 - smooth(s.s - 0.8, s.s - 0.1, t)) : this.i === SHOTS.length - 1 ? smooth(2.2, 3.6, t) : 0; }
  /** 1 on a black screen: fading in at the start, out at the end, and for a breath where the light changes. */
  get dark(): number {
    if (this.i < 0) return 0;
    const s = SHOTS[this.i], a = SHOTS[this.i - 1], z = SHOTS[this.i + 1], turn = 0.32;
    return clamp01(Math.max(!a ? 1 - this.t / 1.2 : a.tod !== s.tod || a.sky !== s.sky ? 1 - this.t / turn : 0, !z ? 1 - (s.s - this.t) / 1.4 : z.tod !== s.tod || z.sky !== s.sky ? 1 - (s.s - this.t) / turn : 0));
  }

  /** Bowls until a cover drive reaches the rope, and keeps that ball. `rest` lets the page breathe. */
  async prepare(settings: Partial<MatchSettings>, rest: () => Promise<void>, note: (e: MatchEvent, m: MatchController) => void): Promise<MatchController> {
    const m = new MatchController({ format: 't20', teams: ['kea', 'falcons'], first: 0, humans: [true, false], assist: 'arcade', autoRun: true, pitch: 'true', tod: 'golden', difficulty: 0.4, seed: 7, ...settings }), dt = 1 / 120;
    let phase = '', swung = false, good = false, last = performance.now(), rope = 0;
    m.start();
    for (let ball = 0, i = 0; ball < 40 && i < 120 * 900; i++) {
      const before = m.now;
      if (m.phase === 'flight' && !swung) { m.aim = 34; if (m.path.timeAtX(1.5) - m.now <= 0.21) swung = m.swing('ground', 0.98) || true; }
      m.step(dt);
      if (m.live) turnBall(this.stage.spin, m.ball.wx, m.ball.wy, m.ball.wz, m.now - before);
      for (const e of m.take()) { note(e, m); this.cues.push({ t: m.now, e }); if (e.type === 'boundary' && e.runs === 4) rope = m.now; if (e.type === 'bat') { this.marks.hit = m.now; this.hit[0] = e.x; this.hit[1] = e.y; this.hit[2] = e.z; good = /cover drive|off drive/i.test(e.shot.name) && !e.lofted; } if (e.type === 'bounce' && phase === 'flight') { this.marks.bounce = m.now; this.bounce[0] = e.x; this.bounce[1] = e.y; this.bounce[2] = 0; } }
      if (m.phase !== phase) {
        if (m.phase === 'setup' || m.phase === 'over') { this.tape.clear(); this.cues = []; swung = good = false; rope = 0; ball++; }
        if (m.phase === 'flight') { this.marks.release = m.now; this.bowler = m.bowler; this.striker = m.striker; }
        phase = m.phase;
      }
      if (m.phase !== 'setup' && m.phase !== 'over') { m.pose(); const keep: [number, number, number, number] = [...this.stage.spin]; capture(m, this.stage); this.stage.spin = keep; this.tape.push(this.stage); }
      if (rope && good && m.now > rope + 2.2) { this.marks.rope = rope; break; }
      if (performance.now() - last > 14) { await rest(); last = performance.now(); }
    }
    if (!this.marks.rope) this.marks.rope = this.marks.hit + 2.5;
    return m;
  }

  start(i = 0): void { this.i = i - 1; this.next(); }
  stop(): void { this.i = -1; }
  private next(): void {
    this.i++; this.t = 0;
    if (this.i >= SHOTS.length) { this.i = -1; return; }
    const s = SHOTS[this.i];
    this.onScene?.(s.tod, s.sky ?? 'fair', s.wet ?? 0); s.begin?.(this.crowd); if (s.music) this.onMusic?.(s.music); this.was.set(0, -99, 0);
  }

  /** Moves the film on and sets the camera. Returns the people to draw, or null when it is over. */
  frame(dt: number, engine: Engine, portrait: number): Stage | null {
    if (this.i < 0) return null;
    this.t += dt;
    if (this.t >= SHOTS[this.i].s) { this.next(); if (this.i < 0) return null; }
    const s = SHOTS[this.i], p = this.set, c = this.lens, st = this.stage, at = s.from ? s.from(this.marks) + this.t * (s.speed ?? 1) : this.marks.release - 6;
    this.tape.sample(clamp(at, this.tape.from + 0.02, this.tape.to - 0.02), st);
    p.k = clamp01(this.t / s.s); p.t = this.t;
    if (s.from && at > this.heard && at - this.heard < 0.2) for (const c of this.cues) if (c.t > this.heard && c.t <= at) this.onCue?.(c.e);
    this.heard = at;
    const rig = (who: Person | null): Rig | null => { for (let i = 0; i < st.count; i++) if (st.actors[i].who === who) return st.actors[i].rig; return null; };
    const a = rig(this.bowler), b = rig(this.striker);
    if (st.ballOn) toScene(st.ball, st.end, p.ball);
    if (this.was.y > -90) { _o.copy(p.ball).sub(this.was).setY(0); if (_o.lengthSq() > 1e-6) p.way.lerp(_o.normalize(), 1 - Math.exp(-dt / 0.12)).normalize(); } else if (s.id === 'chase') { this.tape.sample(at + 0.05, st); toScene(st.ball, st.end, _o); p.way.copy(_o).sub(p.ball).setY(0).normalize(); this.tape.sample(at, st); }
    this.was.copy(p.ball);
    if (a) { toScene(jointAt(a, B.HIPS, _p), st.end, p.bowler); if (s.id === 'release') toScene(eyesAt(a, _p), st.end, p.gaze); toScene(fistAt(a, 1, _p), st.end, p.hand); }
    if (b) { toScene(jointAt(b, B.HIPS, _p), st.end, p.striker); if (s.id !== 'release') { toScene(eyesAt(b, _p), st.end, p.gaze); toScene(jointAt(b, B.HEAD, _p, 0, 0.0405, -1), st.end, p.face); p.face.sub(p.gaze).normalize(); } }
    toScene(this.hit, st.end, p.hit); toScene(this.bounce, st.end, p.bounce);
    c.roll = 0; c.focus = null; c.stop = 4;
    s.shoot(p, c);
    const cam = engine.camera, fov = Math.min(75, c.fov * portrait);
    cam.up.set(0, 1, 0); cam.position.copy(c.eye); cam.lookAt(c.at); if (c.roll) cam.rotateZ(c.roll);
    if (cam.fov !== fov || cam.near !== 0.04) { cam.fov = fov; cam.near = 0.04; cam.updateProjectionMatrix(); }
    engine.post.setShot({ focus: c.focus, aperture: c.stop, shutter: 180, cinema: 1 });
    return st;
  }
  /** where the shadows should be sharpest */ get heart(): THREE.Vector3 { return SHOTS[Math.max(0, this.i)].from ? (this.shot.id === 'chase' ? this.set.ball : this.shot.id === 'night' ? _o.set(10, 0, 0) : this.shot.id === 'crowd' ? _o.set(-30, 0, 47) : this.shot.id === 'stride' || this.shot.id === 'release' ? this.set.bowler : this.set.striker) : _o.copy(this.lens.eye).lerp(this.lens.at, 0.12); }
}
