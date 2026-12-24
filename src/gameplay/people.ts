// People on the ground: where they are, where they are going, what they are doing, and the pose that shows it.
//
// Movement obeys real limits (reaction, acceleration, top speed, turning), and `runTime` states the same limits as a
// formula, so whoever plans an interception and whoever then runs it agree on what is possible.
import { clamp, lerp, smooth, wrapAngle } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { movingPose } from '../characters/fielding-anim.ts';
import type { Action, Mover, Signal } from '../characters/fielding-anim.ts';
import { motionOf } from '../characters/motion-body.ts';
import { B, FIST, PALM, blendRig, copyRig, jointAt, makeBodyPose, makeRig, solveRig } from '../characters/skeleton.ts';
import type { Rig } from '../characters/skeleton.ts';
import type { Player } from './teams.ts';

export type Role = 'bowler' | 'keeper' | 'fielder' | 'batter' | 'umpire';

/** How long each action lasts before the person goes back to standing or moving. Infinity holds until told otherwise. */
const LASTS: Record<Action, number> = {
  idle: Infinity, ready: Infinity, move: Infinity, run: Infinity, crouch: Infinity, watch: Infinity, lean: Infinity, point: 1.4, gather: 0.6, slide: 1.0, dive: 1.75, diveIn: 1.75, getup: 0.7,
  catch: 0.75, throw: 0.85, flick: 0.7, appeal: 2.0, celebrate: 5, clap: 2.6, despair: 1.8, take: 0.7, stump: 0.7, signal: 2.8, raise: 3.2, ground: 0.7, sip: 2,
};
/** Actions that root the person to the spot. */
const STILL = new Set<Action>(['dive', 'diveIn', 'slide', 'getup', 'appeal', 'throw']);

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
  readonly top: number;
  readonly acc: number;
  /** seconds before he can react to anything new */ hold = 0;
  /** posted so close to the bat that he wears a helmet */ lid = false;
  readonly rig: Rig;
  private readonly next: Rig;
  private readonly from: Rig;
  private fox = 0; private foy = 0;
  private mix = 1; private mixT = 0.2; private elsewhere = false;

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
  /** Continues from a pose solved elsewhere: the bowler's action, the batter's stroke. */
  adopt(r: Rig, seconds = 0.2): void { copyRig(this.rig, r); this.x = r.x; this.y = r.y; this.hd = this.dir = r.yaw; this.ease(seconds); }

  place(x: number, y: number, hd = this.hd): void { this.elsewhere = Math.hypot(x - this.x, y - this.y) > 0.35; this.x = this.gx = x; this.y = this.gy = y; this.hd = this.dir = hd; this.v = 0; this.mix = 1; }
  go(x: number, y: number, pace = 1.5, through = false): void { this.gx = x; this.gy = y; this.pace = pace; this.through = through; }
  stop(): void { this.gx = this.x; this.gy = this.y; }
  watch(x: number, y: number, z = 1.4): void { this.lx = x; this.ly = y; this.lz = z; }
  aim(x: number, y: number, z: number): void { this.tx = x; this.ty = y; this.tz = z; }
  /** Bowling changes ends: the frame turns half a circle about the middle of the pitch and he stays where he is. */
  turn(length: number): void {
    this.x = length - this.x; this.y = -this.y; this.gx = length - this.gx; this.gy = -this.gy; this.lx = length - this.lx; this.ly = -this.ly; this.tx = length - this.tx; this.ty = -this.ty;
    this.hd += Math.PI; this.dir += Math.PI; this.fox = -this.fox; this.foy = -this.foy;
    for (const r of [this.rig, this.next, this.from]) { r.x = length - r.x; r.y = -r.y; r.yaw += Math.PI; r.ax = length - r.ax; r.ay = -r.ay; r.ayaw += Math.PI; r.sx = length - r.sx; r.sy = -r.sy; }
    motionOf(this).turn(length);
  }
  distance(x: number, y: number): number { return Math.hypot(this.x - x, this.y - y); }
  /** True once the goal has been reached. */
  get there(): boolean { return Math.hypot(this.gx - this.x, this.gy - this.y) < 0.25; }
  get busy(): boolean { return STILL.has(this.act) && this.t < LASTS[this.act]; }

  /** Moves the change from one pose to the next along, for somebody whose pose is solved elsewhere. */
  blend(dt: number): void { if (this.mix < 1) this.mix = Math.min(1, this.mix + dt / this.mixT); }

  step(dt: number): void {
    this.elsewhere = false; this.t += dt; this.hold = Math.max(0, this.hold - dt);
    if (this.t > LASTS[this.act]) this.do('idle', 0.3);
    this.blend(dt);
    const dx = this.gx - this.x, dy = this.gy - this.y, d = Math.hypot(dx, dy), still = STILL.has(this.act);
    // the last steps are taken under control; a man on the ground slides to a stop
    let want = still ? 0 : this.through ? this.pace : Math.min(this.pace, Math.sqrt(2 * 5.2 * Math.max(0, d - 0.02)));
    if (d < 0.04 && !this.through) want = 0;
    // someone who picks it up off planted feet sets off afterwards
    if (this.act === 'gather' && this.t < 0.45 && this.v < 1.3) want = Math.min(want, this.v);
    if (d > 0.04 && !still) {
      const w = Math.atan2(dy, dx), off = Math.abs(wrapAngle(w - this.dir));
      if (this.v < 0.8) this.dir = w;
      else { this.dir += clamp(wrapAngle(w - this.dir), -9 * dt, 9 * dt); if (off > 0.8) want = Math.min(want, 2.2); }
    }
    const drag = this.act === 'dive' || this.act === 'diveIn' ? (this.t < 0.3 ? 1.5 : 9) : this.act === 'slide' ? 5.5 : 8.5;
    this.v += clamp(want - this.v, -drag * dt, this.acc * dt);
    if (this.v < 0.02 && want === 0) this.v = 0;
    const s = this.v * dt;
    this.x += Math.cos(this.dir) * s; this.y += Math.sin(this.dir) * s; this.travelled += s;
    // facing: where he is going when he is going somewhere, otherwise what he is watching
    if (this.act === 'dive' || this.act === 'diveIn' || this.act === 'slide') return;
    const moving = this.v > 1.0 && !this.strafe, f = moving ? this.dir : Math.atan2(this.ly - this.y, this.lx - this.x), rate = this.v > 3 ? 8 : 5.5;
    this.hd += clamp(wrapAngle(f - this.hd), -rate * dt, rate * dt);
  }

  /** Solves the pose for drawing. `time` drives breathing and fidgets. */
  solve(time: number): Rig {
    movingPose(P, this, time);
    solveRig(P, this.next);
    if (this.mix >= 1) return copyRig(this.rig, this.next);
    const n = this.next, f = this.from, k = smooth(0, 1, this.mix);
    f.x = this.x + this.fox; f.y = this.y + this.foy;
    return blendRig(f, n, k, this.rig);
  }
  /** Shows a rig solved elsewhere, easing into it. */
  show(r: Rig): Rig {
    this.elsewhere = false;
    if (this.mix >= 1) return copyRig(this.rig, r);
    const f = this.from;
    f.x = this.x + this.fox; f.y = this.y + this.foy;
    return blendRig(f, r, smooth(0, 1, this.mix), this.rig);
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
