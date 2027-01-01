// The television director: decides which picture is on the air. While the ball is live it is the player's own camera.
// When it is dead it may be the umpire, the huddle, the walk back, slow motion, or what the third umpire is looking at.
import type * as THREE from 'three';
import { clamp, smooth } from '../core/math.ts';
import type { Hand } from '../physics/cricket-rules.ts';
import type { CameraId, CameraRig, Cast, ShotId } from './cameras.ts';
import type { MatchEvent } from './events.ts';
import type { MatchController } from './match-controller.ts';
import type { Person } from './people.ts';
import { makeStage } from './stage.ts';
import type { Recorder, Stage } from './stage.ts';
import { comesDown } from './live-play.ts';

type Item =
  | { on: 'wait'; seconds: number }
  | { on: 'shot'; shot: ShotId; who: Person | null; mate?: Person; seconds: number }
  | { on: 'replay'; shot: ShotId; from: number; to: number; /** the moment that matters, shown slowest */ key: number; pace: number; end?: 0 | 1 };

/** A ball as it was, for its replay: who faced, who bowled, and when things happened on the match clock. */
interface Tape { striker: Person; bowler: Person; keeper: Person; umpires: readonly Person[]; hand: Hand; action: Cast['action']; released: number; struck: number; stumps: number; stumpsEnd: 0 | 1; taken: number; stopped: number }

/** What is on the air, for the captions. */
const LIVE = {};
export interface OnAir { replay: boolean; label: string; /** 0..1 through it */ k: number; studio: boolean; paused: boolean }

const ANGLES: readonly ShotId[] = ['arm', 'chase', 'side', 'front', 'stump', 'spider'];
export const ANGLE_LABEL: Partial<Record<ShotId, string>> = { arm: 'Behind the arm', chase: 'Behind the batter', side: 'Square of the wicket', front: 'Close on the bat', stump: 'Stump camera', spider: 'From above', ball: 'With the ball', square: 'Side on', helmet: 'From the helmet', bowler: 'Behind the bowler', broadcast: 'Behind the arm', keeper: 'Behind the keeper', crease: 'Along the crease', rope: 'At the rope' };

export class Director {
  readonly rig: CameraRig;
  private readonly tape: Recorder;
  /** the player's own camera for what he is doing now */ view: CameraId = 'chase';
  /** another one, picked while the ball was on its way from the bat: until the next ball */ private once: CameraId | null = null;
  /** go after the ball when it is hit, from the cameras that stand still */ follow = true;
  television = true; replays = true;
  private readonly stage: Stage = makeStage();
  private readonly cast: Cast & { striker: { rig: Stage['actors'][number]['rig'] }; bowler: { rig: Stage['actors'][number]['rig'] }; keeper: { x: number } };
  private plan: Item[] = []; private t = 0; private at = 0;
  private ball: Tape | null = null;
  private facts = { boundary: 0, wicket: '', who: -1, milestone: false, over: false, beaten: false, total: 0 };
  private planned = false; private turn = 0;
  private studio: { playing: boolean; angle: ShotId } | null = null;
  /** true while the third umpire has the pictures */ private third = '';
  onAir: OnAir = { replay: false, label: '', k: 0, studio: false, paused: false };

  constructor(rig: CameraRig, tape: Recorder) {
    this.rig = rig; this.tape = tape;
    const r = this.stage.actors[0].rig;
    this.cast = { hand: 'right', striker: { rig: r }, bowler: { rig: r }, keeper: { x: -9 }, umpires: [{ rig: r }], action: null, play: null, atCrease: true };
  }

  /** A new match, or back from somewhere else. */
  reset(): void { this.plan = []; this.studio = null; this.third = ''; this.ball = null; this.planned = false; this.tape.clear(); this.onAir.replay = false; this.rig.choose(this.view); this.rig.cut(); }
  /** The player picks a camera. */
  choose(id: CameraId, forThisBall = false): void {
    if (forThisBall) this.once = id; else { this.view = id; this.once = null; }
    if (this.studio || this.third !== '') return;
    // slow motion goes on, from the side he asked for; a close-up makes way
    const i = this.plan[0];
    if (i?.on === 'replay' && id !== 'replay') { i.shot = id; this.rig.show(id); return; }
    this.plan = []; this.rig.choose(id);
  }
  /** The camera a player thinks of as his at this moment. */
  get showing(): CameraId { return this.once ?? (this.rig.shot === 'ball' ? 'ball' : this.view); }
  get busy(): boolean { return this.plan.length > 0 || this.studio !== null || this.third !== ''; }
  /** True while old pictures are shown and the match has to wait for them. */
  get holding(): boolean { return this.studio !== null || this.plan[0]?.on === 'replay'; }

  on(e: MatchEvent, m: MatchController): void {
    const f = this.facts;
    switch (e.type) {
      case 'setup': this.once = null; this.plan = []; this.planned = false; this.third = ''; f.boundary = 0; f.wicket = ''; f.who = -1; f.milestone = f.over = f.beaten = false; f.total = 0; if (!this.studio) { this.rig.choose(this.view); if (e.cut) this.rig.cut(); if (m.interlude && this.television) { this.t = 0; this.plan = [{ on: 'shot', ...m.interlude }]; } } break;
      case 'release': this.ball = { striker: m.striker, bowler: m.bowler, keeper: m.keeper, umpires: [...m.umpires], hand: m.hand, action: m.action, released: m.now - m.clock, struck: 0, stumps: 0, stumpsEnd: 0, taken: 0, stopped: 0 }; break;
      case 'bat': case 'body': if (this.ball && !this.ball.struck) this.ball.struck = m.now; this.rig.bump(e.type === 'bat' ? clamp(e.speed / 70, 0.08, 0.5) : 0.25); break;
      case 'stumps': if (this.ball && !this.ball.stumps) { this.ball.stumps = m.now; this.ball.stumpsEnd = e.end; } this.rig.bump(0.45); break;
      case 'catch': if (this.ball) this.ball.taken = m.now; break;
      case 'boundary': f.boundary = e.runs; if (this.ball) this.ball.stopped = m.now; break;
      case 'beaten': f.beaten = true; break;
      case 'scored': f.total = e.total; break;
      case 'wicket': f.wicket = e.kind; f.who = e.batter; break;
      case 'milestone': f.milestone = true; break;
      case 'over': f.over = true; break;
      case 'ends': if (this.television && m.company.meeting && e.number % 2 === 1 && !this.studio) { this.plan = [{ on: 'shot', shot: 'middle', who: null, seconds: 9 }]; this.t = 0; this.rig.show('middle'); this.rig.cut(); } break;
      case 'review': if (e.state === 'open') { this.plan = []; } else if (e.state === 'done') { this.third = ''; this.rig.choose(this.view); } break;
      default: break;
    }
  }

  /** What to show now that the ball is dead. */
  private cue(m: MatchController): void {
    const f = this.facts, b = this.ball, q = this.plan = [] as Item[];
    this.planned = true; this.t = 0;
    if (!b || !this.television) return;
    const add = (i: Item): void => { q.push(i); }, slow = this.replays && this.tape.to - this.tape.from > 1, hit = b.struck || b.released + 0.55;
    const again = (shot: ShotId, key: number, before: number, after: number, pace = 0.3, end?: 0 | 1): void => { if (slow && key - before > this.tape.from) add({ on: 'replay', shot, from: key - before, to: Math.min(this.tape.to, key + after), key, pace, end }); };
    if (f.wicket && m.match.format.id !== 'nets') {
      const by = m.play?.caught?.by ?? b.bowler, far = f.wicket === 'caught' && b.taken - hit > 0.9;
      add({ on: 'wait', seconds: 0.75 }); add({ on: 'shot', shot: 'huddle', who: by, seconds: 2.3 });
      if (f.wicket === 'bowled') again(this.turn++ % 2 ? 'front' : 'arm', b.stumps || hit, 0.75, 0.55, 0.22);
      else if (f.wicket === 'runout') again('crease', b.stumps, 0.9, 0.35, 0.3, b.stumpsEnd);
      else if (f.wicket === 'stumped') again('side', b.stumps, 0.8, 0.4, 0.25);
      else { again(f.wicket === 'lbw' ? 'arm' : far ? 'side' : 'keeper', hit, 0.6, 0.5, 0.22); if (far) again('rope', b.taken, 1.2, 0.5, 0.4); }
      const out = m.leaving; if (out) add({ on: 'shot', shot: 'walk', who: out, seconds: 2.6 });
      return;
    }
    if (f.boundary) {
      add({ on: 'wait', seconds: f.boundary === 6 ? comesDown(m.ball) : 0.9 }); add({ on: 'shot', shot: f.milestone ? 'striker' : 'umpire', who: f.milestone ? b.striker : b.umpires[0], seconds: f.milestone ? 2.8 : 1.7 });
      again((['side', 'front', 'arm'] as const)[this.turn++ % 3], hit, 0.62, 0.85, 0.28);
      return;
    }
    // so close: the man who bowled it (not at the end of an over, when everybody walks across in front of him)
    if (f.beaten && !f.over && f.total === 0 && m.match.format.id !== 'nets' && !m.humanBowls) { add({ on: 'wait', seconds: 0.35 }); add({ on: 'shot', shot: 'groan', who: b.bowler, seconds: 1.9 }); return; }
    if (f.milestone) { add({ on: 'wait', seconds: 0.6 }); add({ on: 'shot', shot: 'striker', who: b.striker, seconds: 3.2 }); }
  }

  /** Cuts to the next picture. False when there was nothing to skip. */
  skip(): boolean { if (this.studio) { this.closeStudio(); return true; } if (!this.plan.length) return false; this.plan = []; this.rig.choose(this.view); return true; }

  // ---- slow motion on demand -----------------------------------------------------------------------------------------

  /** The last ball again at quarter speed, from any side, until the player has seen enough. */
  openStudio(m: MatchController): boolean {
    if (!this.canReplay(m) || !this.ball) return false;
    this.plan = []; this.studio = { playing: true, angle: 'arm' }; this.at = Math.max(this.tape.from, this.ball.released - 0.5);
    this.rig.show('arm'); this.rig.cut();
    return true;
  }
  canReplay(m: MatchController): boolean { return this.ball !== null && !this.studio && !m.live && m.phase !== 'review' && this.tape.to - this.tape.from >= 1; }
  private closeStudio(): void { this.studio = null; this.rig.choose(this.view); this.rig.cut(); }
  studioKey(code: string): boolean {
    const s = this.studio;
    if (!s) return false;
    const n = /^Digit([1-6])$/.exec(code);
    if (n) { s.angle = ANGLES[Number(n[1]) - 1]; this.rig.show(s.angle); return true; }
    if (code === 'NextAngle') { s.angle = ANGLES[(ANGLES.indexOf(s.angle) + 1) % ANGLES.length]; this.rig.show(s.angle); return true; }
    if (code === 'Space') { s.playing = !s.playing; return true; }
    if (code === 'Digit7' || code === 'Enter' || code === 'Escape') { this.closeStudio(); return true; }
    return code.startsWith('Arrow');
  }
  /** Winds the tape by hand. */
  scrub(seconds: number): void { if (this.studio && seconds) { this.studio.playing = false; this.at = clamp(this.at + seconds, this.first, this.lastT); } }
  private get first(): number { return Math.max(this.tape.from, (this.ball?.released ?? 0) - 0.8); }
  private get lastT(): number { return Math.min(this.tape.to, (this.ball?.released ?? 0) + 7); }

  // ---- every frame ---------------------------------------------------------------------------------------------------

  /** Moves the pictures on and points the camera. Returns the stage to draw: the live one, or one from the tape. */
  direct(dt: number, m: MatchController, live: Stage, camera: THREE.PerspectiveCamera): Stage {
    const air = this.onAir;
    air.replay = false; air.studio = this.studio !== null; air.paused = false;
    if (this.studio && this.ball) {
      const from = this.first, to = this.lastT;
      if (this.studio.playing) { this.at += dt * 0.25; if (this.at > to) this.at = from; }
      air.replay = true; air.paused = !this.studio.playing; air.label = ANGLE_LABEL[this.studio.angle] ?? ''; air.k = (this.at - from) / Math.max(0.01, to - from);
      return this.rerun(this.at, this.studio.playing ? dt * 0.25 : 0, camera);
    }
    if (m.review) return this.umpire(dt, m, live, camera);
    if (m.phase === 'dead' && !this.planned) this.cue(m);
    let i = this.plan[0];
    if (i) {
      if (this.t === 0) { if (i.on === 'shot') { this.rig.show(i.shot, i.who); this.rig.mate = i.mate ?? null; } else if (i.on === 'replay') { this.rig.creaseEnd = i.end ?? 0; this.rig.show(i.shot); this.rig.cut(); this.at = i.from; } }
      this.t += dt;
      if (i.on === 'replay') {
        // slow into the moment, slower through it, quick away
        const near = 1 - smooth(0.14, 0.42, Math.abs(this.at - i.key)), v = 0.62 + (i.pace - 0.62) * near;
        this.at += dt * v; air.replay = true; air.label = ANGLE_LABEL[i.shot] ?? 'Replay'; air.k = (this.at - i.from) / (i.to - i.from);
        if (this.at < i.to) return this.rerun(this.at, dt * v, camera);
        this.next();
      } else if (this.t >= i.seconds) this.next();
      i = this.plan[0];
    }
    // off after the ball: from behind the batter the camera flies, from in front of it or out of a helmet it has to cut
    if (this.follow && !this.once && !this.plan.length && m.play && live.live && this.rig.shot === this.view && m.phase === 'play') {
      if (this.view === 'chase' && this.rig.hit > 0.1) this.rig.glide('ball');
      else if ((this.view === 'bowler' || this.view === 'helmet' || this.view === 'stump') && this.rig.hit > 0.4) this.rig.show('ball');
    }
    this.rig.update(dt, live, m, camera);
    return live;
  }
  private next(): void { this.plan.shift(); this.t = 0; if (!this.plan.length) this.rig.choose(this.once ?? this.view); else if (this.plan[0].on !== 'replay') this.rig.cut(); }

  /** One moment of the tape, with the people who were there. */
  private rerun(at: number, dt: number, camera: THREE.PerspectiveCamera): Stage {
    const s = this.stage, b = this.ball as Tape, c = this.cast;
    this.tape.sample(at, s);
    const rig = (p: Person): Stage['actors'][number]['rig'] => s.actors.find((a) => a.who === p)?.rig ?? p.rig;
    c.hand = b.hand; c.striker.rig = rig(b.striker); c.bowler.rig = rig(b.bowler); c.keeper.x = rig(b.keeper).x; c.umpires = b.umpires.map((u) => ({ rig: rig(u) })); c.action = b.action;
    c.play = b.struck && at >= b.struck ? LIVE : null; c.atCrease = !b.struck || at < b.struck + 0.7; s.live = at >= b.released;
    // the camera works in real time even when the tape is slow: a slow cameraman is still a cameraman
    this.rig.update(Math.max(dt, 1e-4), s, c, camera);
    return s;
  }

  /** The third umpire's pictures. */
  private umpire(dt: number, m: MatchController, live: Stage, camera: THREE.PerspectiveCamera): Stage {
    const r = m.review, b = this.ball, air = this.onAir;
    if (!r || !b) return live;
    const k = r.stages.findIndex((x) => x.id === r.stage), from = k > 0 ? r.stages[k - 1].until : 0, span = Math.max(0.1, (r.stages[k]?.until ?? 0) - from), u = (r.t - from) / span, fresh = this.third !== r.stage;
    this.third = r.stage;
    if (r.stage === 'edge') {
      const pass = b.released + Math.max(0, m.struck) / 120, at = pass - 0.3 + 0.42 * smooth(0, 0.86, u);
      if (fresh) { this.rig.show('front'); this.rig.cut(); }
      air.replay = true; air.label = 'Snicko'; air.k = u;
      return this.rerun(at, dt * 0.15, camera);
    }
    if (r.stage === 'line') {
      const key = b.stumps || b.released + 2;
      if (fresh) { this.rig.creaseEnd = b.stumpsEnd; this.rig.show('crease'); this.rig.cut(); }
      air.replay = true; air.label = 'Along the crease'; air.k = u;
      return this.rerun(key - 0.55 + 0.7 * smooth(0, 0.92, u), dt * 0.2, camera);
    }
    if (fresh) { if (r.stage === 'track') this.rig.show('tracking', null); else this.rig.show('umpire', m.umpires[0]); this.rig.cut(); }
    this.rig.update(dt, live, m, camera);
    return live;
  }
}

/** Cameras that belong to the place and not to the match: the main menu, the breaks, the end. */
export interface Drift { from: readonly [number, number, number]; to: readonly [number, number, number]; look: readonly [number, number, number]; look2?: readonly [number, number, number]; fov: number; seconds: number }
export const DRIFTS: readonly Drift[] = [
  { from: [-88, 46, -52], to: [-106, 41, -14], look: [40, 18, 14], fov: 52, seconds: 28 },
  { from: [-46, 3.4, 60], to: [-28, 3.2, 66], look: [60, 10, -26], fov: 40, seconds: 20 },
  { from: [-34, 34, 126], to: [2, 29, 134], look: [50, 16, 0], fov: 52, seconds: 26 },
  { from: [-52, 2.2, -8], to: [-51, 5.5, 10], look: [60, 12, -6], fov: 34, seconds: 20 },
];
export class Drone {
  private t = 0; private i = 0;
  only = -1;
  start(i = 0): void { this.i = i; this.t = 0; }
  /** Returns true just before it cuts, so the picture can be dipped to black. */
  update(dt: number, camera: THREE.PerspectiveCamera, portrait: number): boolean {
    const d = DRIFTS[this.only >= 0 ? this.only : this.i];
    this.t += dt;
    if (this.t > d.seconds) { this.t = 0; this.i = (this.i + 1) % DRIFTS.length; }
    const k = this.t / d.seconds, u = k + (smooth(0, 1, k) - k) * 0.4, mix = (a: number, b: number): number => a + (b - a) * u, l2 = d.look2 ?? d.look;
    camera.up.set(0, 1, 0);
    camera.position.set(mix(d.from[0], d.to[0]), mix(d.from[1], d.to[1]), mix(d.from[2], d.to[2]));
    camera.lookAt(mix(d.look[0], l2[0]), mix(d.look[1], l2[1]), mix(d.look[2], l2[2]));
    const fov = Math.min(70, d.fov * portrait);
    if (camera.fov !== fov || camera.near !== 0.3) { camera.fov = fov; camera.near = 0.3; camera.updateProjectionMatrix(); }
    return this.only < 0 && this.t > d.seconds - 0.45;
  }
}
