// People on the ground: where they are, where they are going, what they are doing, and the pose that shows it.
//
// Movement obeys real limits (reaction, acceleration, top speed, turning), and `runTime` states the same limits as a
// formula, so whoever plans an interception and whoever then runs it agree on what is possible.
import { clamp, lerp, smooth, wrapAngle } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { giveWay, landsAt, movingPose, throwDrive } from '../characters/fielding-anim.ts';
import type { Action, Mover, Signal } from '../characters/fielding-anim.ts';
import { Momentum } from '../characters/momentum.ts';
import { motionOf } from '../characters/motion-body.ts';
import { B, FIST, PALM, blendRig, copyRig, jointAt, makeBodyPose, makeRig, solveRig } from '../characters/skeleton.ts';
import type { Rig } from '../characters/skeleton.ts';
import type { Player } from './teams.ts';

export type Role = 'bowler' | 'keeper' | 'fielder' | 'batter' | 'umpire';

/** How long each action lasts before the person goes back to standing or moving. Infinity holds until told otherwise. */
const LASTS: Record<Action, number> = {
  idle: Infinity, ready: Infinity, move: Infinity, run: Infinity, crouch: Infinity, watch: Infinity, lean: Infinity, point: 1.4, gather: 0.6, slide: 1.0, dive: 2, diveIn: 1.75, getup: 0.7,
  catch: 0.75, throw: 0.85, flick: 0.7, appeal: 2.0, celebrate: 5, clap: 2.6, despair: 1.8, take: 0.7, stump: 0.7, signal: 2.8, raise: 3.2, ground: 0.7, sip: 2, wave: 2.1, hail: 1.3, chat: 2.9, gloves: 1.15,
};
/** Actions that root the person to the spot. */
const STILL = new Set<Action>(['dive', 'diveIn', 'slide', 'getup', 'appeal', 'throw']);

/** Actions in which somebody throws himself about. */
const WILD = new Set<Action>(['dive', 'diveIn', 'slide', 'getup', 'celebrate']);

/** How hard someone brakes when he pulls up at a place, m/s^2. */
const PULL_UP = 5.2;

const P = makeBodyPose();

export class Person implements Mover {
  role: Role;
  player: Player | null;
  /** 0 or 1, -1 for the umpires */ team: number;
  x = 0; y = 0; hd = 0; dir = 0; v = 0; travelled = 0;
  act: Action = 'idle'; t = 0;
  tx = 0; ty = 0; tz = 1; lx = 0; ly = 0; lz = 1.2;
  signal: Signal | null = null;
  readonly scale: number;
  readonly seed: number;
  side: number;
  /** goal, and the most he will do to get there, m/s */ gx = 0; gy = 0; pace = 1.5;
  /** runs through the goal instead of pulling up at it */ through = false;
  /** keeps facing what he watches while he moves */ strafe = false;
  /** how fast he is turning, rad/s */ private spin = 0;
  readonly top: number;
  readonly acc: number;
  /** seconds before he can react to anything new */ hold = 0;
  /** seconds before he sees what is happening and moves */ wait = 0;
  /** he has watched this ball all the way and is moving to it already: a keeper, when nobody touches it */ reads = false;
  /** posted so close to the bat that he wears a helmet */ lid = false;
  readonly rig: Rig;
  private readonly next: Rig;
  private readonly from: Rig;
  private fox = 0; private foy = 0;
  private mix = 1; private mixT = 0.2; private elsewhere = false;
  private readonly weight = new Momentum();

  constructor(role: Role, player: Player | null, team: number, seed = 0) {
    this.role = role; this.player = player; this.team = team;
    this.scale = player ? player.look.height : 1 + ((seed * 7) % 5) * 0.01;
    this.seed = player ? (player.look.seed % 997) / 997 : ((seed * 0.377) % 1);
    this.side = player?.bowl ? (player.bowl.arm === 'left' ? -1 : 1) : 1;
    const f = player ? player.pace : 0.35;
    this.top = lerp(5.9, 7.7, f); this.acc = lerp(4.8, 6.2, f);
    this.rig = makeRig(this.scale); this.next = makeRig(this.scale); this.from = makeRig(this.scale);
  }

  /** his pose is solved elsewhere: the bowler in his action. What he does next begins when that is over */ led = false;

  /** Starts an action, easing out of the last pose. */
  do(act: Action, blend = 0.18): void {
    if (act !== this.act && !this.led) this.ease(blend);
    this.act = act; this.t = 0;
  }
  /** Eases from what is on screen now into whatever comes next. */
  ease(seconds: number): void {
    // put down somewhere else: there is nothing to ease out of
    if (this.elsewhere) { this.mix = 1; return; }
    copyRig(this.from, this.rig); this.fox = this.rig.x - this.x; this.foy = this.rig.y - this.y; this.mix = 0;
    // nobody is up off the ground in a moment
    this.mixT = Math.max(0.01, seconds, (0.8 - this.rig.wp[1]) * 1.5);
  }
  /** The picture has cut: there is nothing left to ease out of. */
  settle(): void { this.mix = 1; this.weight.reset(); this.spin = 0; motionOf(this).cut(); if (this.v === 0 && this.act === 'idle') this.hd = this.dir = Math.atan2(this.ly - this.y, this.lx - this.x); }
  /** Continues from a pose solved elsewhere: the bowler's action, the batter's stroke. */
  adopt(r: Rig, seconds = 0.2): void { copyRig(this.rig, r); this.x = r.x; this.y = r.y; this.hd = this.dir = r.yaw; motionOf(this).carryOn(); this.ease(seconds); }

  place(x: number, y: number, hd = this.hd): void { this.elsewhere = Math.hypot(x - this.x, y - this.y) > 0.35; this.x = this.gx = x; this.y = this.gy = y; this.hd = this.dir = hd; this.v = this.spin = 0; this.through = false; this.mix = 1; }
  go(x: number, y: number, pace = 1.5, through = false): void { this.gx = x; this.gy = y; this.pace = pace; this.through = through; }
  /** Pulls up, in the distance it takes. */
  stop(): void { const s = (this.v * this.v) / (2 * PULL_UP); this.gx = this.x + Math.cos(this.dir) * s; this.gy = this.y + Math.sin(this.dir) * s; this.through = false; }
  /** Put down somewhere new with a way still to go, he is already walking when the picture comes up. */
  stroll(): void { const d = this.distance(this.gx, this.gy); if (this.elsewhere && d > 0.7) { this.hd = this.dir = Math.atan2(this.gy - this.y, this.gx - this.x); this.v = Math.min(this.pace, Math.sqrt(2 * PULL_UP * d)); this.travelled = this.seed * 1.4; } }
  watch(x: number, y: number, z = 1.4): void { this.lx = x; this.ly = y; this.lz = z; }
  aim(x: number, y: number, z: number): void { this.tx = x; this.ty = y; this.tz = z; }
  /** Bowling changes ends: the frame turns half a circle about the middle of the pitch and he stays where he is. */
  turn(length: number): void {
    this.x = length - this.x; this.y = -this.y; this.gx = length - this.gx; this.gy = -this.gy; this.lx = length - this.lx; this.ly = -this.ly; this.tx = length - this.tx; this.ty = -this.ty;
    this.hd += Math.PI; this.dir += Math.PI; this.fox = -this.fox; this.foy = -this.foy;
    for (const r of [this.rig, this.next, this.from]) { r.x = length - r.x; r.y = -r.y; r.yaw += Math.PI; r.ax = length - r.ax; r.ay = -r.ay; r.ayaw += Math.PI; r.sx = length - r.sx; r.sy = -r.sy; for (const k of [0, 1, 3, 4]) r.knees[k] = -r.knees[k]; }
    motionOf(this).turn(length); this.weight.turn(length);
  }
  distance(x: number, y: number): number { return Math.hypot(this.x - x, this.y - y); }
  /** True once the goal has been reached. */
  get there(): boolean { return Math.hypot(this.gx - this.x, this.gy - this.y) < 0.25; }
  get busy(): boolean { return STILL.has(this.act) && this.t < LASTS[this.act]; }

  /** Moves the change from one pose to the next along, for somebody whose pose is solved elsewhere. */
  blend(dt: number): void { if (this.mix < 1) this.mix = Math.min(1, this.mix + dt / this.mixT); }

  step(dt: number): void {
    this.elsewhere = false; this.t += dt; this.hold = Math.max(0, this.hold - dt); this.wait = Math.max(0, this.wait - dt);
    if (this.t > LASTS[this.act]) this.do('idle', 0.3);
    this.blend(dt);
    // past the point he was to run through he pulls up; he does not circle round it
    if (this.through) { const ex = this.gx - this.x, ey = this.gy - this.y, ahead = ex * Math.cos(this.dir) + ey * Math.sin(this.dir); if (ahead < 0.1 && Math.hypot(ex, ey) < 1.6) this.stop(); }
    const dx = this.gx - this.x, dy = this.gy - this.y, d = Math.hypot(dx, dy), still = STILL.has(this.act);
    // the last steps are taken under control; a man on the ground slides to a stop
    let want = still ? 0 : this.through ? this.pace : Math.min(this.pace, Math.sqrt(2 * PULL_UP * Math.max(0, d - 0.02)));
    if ((d < 0.04 && !this.through) || this.wait > 0) want = 0;
    // someone who picks it up off planted feet sets off afterwards
    if (this.act === 'gather' && this.t > 0 && this.t < 0.45 && this.v < 1.3) want = Math.min(want, this.v);
    // walking in with the bowler nobody sets off or steps like his neighbour, but all are there when the ball is let go
    if (this.act === 'ready' && this.t < 2.4) want = this.t < 0.5 * this.seed ? 0 : Math.min(want, clamp(d / Math.max(0.3, 1.95 + 0.2 * this.seed - this.t), 0.7, 1.9));
    if (d > 0.04 && !still) {
      const w = Math.atan2(dy, dx), off = Math.abs(wrapAngle(w - this.dir));
      // legs can only push so hard to the side: a runner swings round in a curve, or stops and turns
      if (this.v < 0.25) this.dir = w;
      else { const rate = Math.min(9, 10 / this.v); this.dir += clamp(wrapAngle(w - this.dir), -rate * dt, rate * dt); if (off > 1.9) want = 0; else if (off > 0.4) want = Math.min(want, lerp(this.top, 2.2, smooth(0.4, 0.9, off))); }
    }
    const drag = this.act === 'dive' || this.act === 'diveIn' ? (this.t < landsAt(this) ? 0.6 : 9) : this.act === 'slide' ? 5.5 : 8.5;
    if (this.act === 'throw') {
      // the stride of a throw goes at the target
      const to = Math.atan2(this.ly - this.y, this.lx - this.x), off = Math.abs(wrapAngle(to - this.dir));
      want = throwDrive(this.t) * this.scale; if (this.v < 0.3) this.dir = to; else if (off > 1.6) want = 0; else this.dir += clamp(wrapAngle(to - this.dir), -7 * dt, 7 * dt);
      this.v += clamp(want - this.v, -13 * dt, 13 * dt);
      // where that takes him is where he then stands
      if (d < 1.7) { this.gx = this.x; this.gy = this.y; }
    } else this.v += clamp(want - this.v, -drag * dt, this.acc * dt);
    // the ball takes him a step back with it
    const back = giveWay(this);
    if (back > 0) { this.dir = this.hd + Math.PI; this.v = back; this.gx = this.x; this.gy = this.y; }
    if (this.v < 0.02 && want === 0) this.v = 0;
    const s = this.v * dt;
    this.x += Math.cos(this.dir) * s; this.y += Math.sin(this.dir) * s; this.travelled += s;
    // facing: where he is going when he is going somewhere, otherwise what he is watching
    if (this.act === 'dive' || this.act === 'diveIn' || this.act === 'slide') { this.spin = 0; return; }
    const aims = this.act === 'throw' || this.act === 'flick', moving = this.v > 1.0 && !this.strafe && !aims, f = moving ? this.dir : Math.atan2(this.ly - this.y, this.lx - this.x), q = this.act === 'throw' ? this.side * 1.5 : 0, 
      // (a thrower goes the way round that brings his front shoulder to the target)
      off = wrapAngle(f - q - this.hd) + q;
    // a body takes a moment to start turning and slows down before it gets there; a thrower whips round and is square to his target as the arm comes over
    const left = aims ? Math.max(0.05, (this.act === 'throw' ? 0.27 : 0.15) - this.t) : 1, rate = aims ? Math.max(5.5, Math.min(11.5, (1.5 * Math.abs(off)) / left)) : this.v > 3 ? 8 : 5.5, quick = aims ? 150 : 60;
    this.spin += clamp(clamp(Math.sign(off) * Math.sqrt(quick * Math.abs(off)) * Math.min(1, Math.abs(off) * 12), -rate, rate) - this.spin, -quick * dt, quick * dt);
    this.hd += this.spin * dt;
  }

  /** Solves the pose for drawing. `time` drives breathing and fidgets. */
  solve(time: number): Rig {
    movingPose(P, this, time);
    solveRig(P, this.next);
    if (this.mix >= 1) copyRig(this.rig, this.next);
    else {
      const f = this.from; f.x = this.x + this.fox; f.y = this.y + this.foy;
      blendRig(f, this.next, smooth(0, 1, this.mix), this.rig);
    }
    return this.weight.weigh(this.rig, time, WILD.has(this.act));
  }
  /** Shows a rig solved elsewhere, easing into it. `exact`: its hands are on a bat and stay there. */
  show(r: Rig, time: number, exact: boolean): Rig {
    this.elsewhere = false;
    if (this.mix >= 1) copyRig(this.rig, r);
    else { const f = this.from; f.x = this.x + this.fox; f.y = this.y + this.foy; blendRig(f, r, smooth(0, 1, this.mix), this.rig); }
    return this.weight.weigh(this.rig, time, true, exact);
  }
  /** The ball in his hand. */
  hand(out: Vec3, side = this.side): Vec3 { const s = side > 0; return jointAt(this.rig, s ? B.HAND_R : B.HAND_L, out, s ? -FIST - 0.012 : FIST + 0.012, -PALM - 0.035, -0.006); }
}

/** Seconds a person needs to cover `d` metres from a standing start. */
export function runTime(d: number, top: number, acc: number): number {
  if (d <= 0) return 0;
  const da = (top * top) / (2 * acc);
  return d < da ? Math.sqrt((2 * d) / acc) : top / acc + (d - da) / top;
}
/** Metres a person can cover in `t` seconds from a standing start. */
export function runDistance(t: number, top: number, acc: number): number {
  if (t <= 0) return 0;
  const ta = top / acc;
  return t < ta ? 0.5 * acc * t * t : 0.5 * top * ta + top * (t - ta);
}
