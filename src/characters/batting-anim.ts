// The batter's body: guard, trigger movement, stride, stroke, follow-through, leave, sway and duck.
//
// A stroke is planned as an arc of the bat (see cricket-swing.ts), and around contact the bat is exactly on it. Everything
// else is a person swinging that bat. From where the hands will be at contact the plan works back to the shoulders, the
// lean of the trunk, the hips and the feet, so a wide ball draws the batter across and a full one draws a long stride.
// Then he moves through three shapes: wound up at the top of the backlift, hitting, and finished. The front foot lands
// first, then the hips open, the chest follows them and opens later and faster, the arms come after the chest and the
// wrists uncock last. Shapes and timing follow measurements of international batters (C. Peploe, Loughborough 2016).
//
// The solved skeleton gives the shapes the ball can hit: pads, thighs, gloves, body and helmet. An lbw is therefore never
// decided here: the ball either gets past the bat into a pad or it does not.
//
// Written for a right-hander with the off side at -y; a left-hander is the mirror image.
import { DEG, clamp, clamp01, lerp, smooth, wrapAngle } from '../core/math.ts';
import type { Quat, Vec3 } from '../core/math.ts';
import { BALL, BAT, copyPose, makeCapsule, makePose, qRotate } from '../physics/cricket-ball.ts';
import type { Capsule, Pose } from '../physics/cricket-ball.ts';
import { basisToQuat, batFromAxis, swingAngle, swingPose, swingPoseAt, isReverse } from '../physics/cricket-swing.ts';
import type { StrokeKind, Swing } from '../physics/cricket-swing.ts';
import type { Hand } from '../physics/cricket-rules.ts';
import { BODY, DOWN, FORWARD_BODY, ROAM, boldOf, waitOf, GRIPS, LOADS, REST, chooseFinish, endsOf, liftOf, makeHold, setHold, shapeOf, styleOf } from './batting-style.ts';
import type { BattingStyle, Lift, Finish, FinishKey, Hands, Hold, Legs, Load, Local, Move, Shape, Stand, StanceStyle, Trigger, Wait } from './batting-style.ts';
import { hash, wander } from './motion-body.ts';
import { Arms, wristOf } from './grip.ts';
import { elbowOf, followOf, rollOf } from './follow.ts';
import type { Way } from './follow.ts';
import type { Handle, Hold2 } from './grip.ts';
import { B, aimKnee, FARM, SLANT, UARM, boneDir, fistAt, jointAt, makeBodyPose, makeRig, orientHand, reachArm, setFoot, shortfall, shoulderFor, solveRig, solveTrunk } from './skeleton.ts';
import type { BodyPose, Rig } from './skeleton.ts';

export type BodyPart = 'pad' | 'thigh' | 'body' | 'helmet' | 'glove' | 'arm';
export interface PartShape { part: BodyPart; front: boolean; shape: Capsule }

/** Hips to the middle of the shoulders. */
const TORSO = 0.4575;
const CHANNELS = ['x', 'y', 'z', 'yaw', 'twist', 'lean', 'side', 'hinge'] as const;
const makeStand = (): Stand => ({ x: 1.2, y: 0.3, z: 0.88, yaw: -1.2, twist: 0, lean: 0.55, side: 0, hinge: 0.7 });

/**
 * A quantity on its way somewhere: from where it is, as fast as it is already going, to a place at a time, along the curve
 * with the least jerk. Told to go somewhere else on the way, it bends off without a kink. A body moved like this can be
 * asked to be in an exact place at the moment the bat meets the ball and still never jumps.
 */
class Glide {
  x = 0; v = 0; a = 0; to = 0;
  private t = 0; private t0 = 0; private T = 0; private end = 0;
  private c3 = 0; private c4 = 0; private c5 = 0; private x0 = 0; private v0 = 0; private a0 = 0;
  set(x: number, t: number): void { this.x = this.to = this.x0 = x; this.v = this.a = this.v0 = this.a0 = this.end = this.c3 = this.c4 = this.c5 = 0; this.t = this.t0 = t; this.T = 0; }
  /** To x1 at time t1, passing through at speed v1 */
  go(x1: number, t1: number, v1 = 0): void {
    const T = Math.max(0.03, t1 - this.t), d = x1 - this.x - this.v * T - 0.5 * this.a * T * T, dv = v1 - this.v - this.a * T, da = -this.a;
    this.to = x1; this.end = v1; this.t0 = this.t; this.T = T; this.x0 = this.x; this.v0 = this.v; this.a0 = this.a;
    this.c3 = (10 * d - 4 * dv * T + 0.5 * da * T * T) / T ** 3; this.c4 = (-15 * d + 7 * dv * T - da * T * T) / T ** 4; this.c5 = (6 * d - 3 * dv * T + 0.5 * da * T * T) / T ** 5;
  }
  /** Is found `d` further on, and goes to the same place from there. */
  shift(d: number): void { const { to, end } = this; this.x += d; this.go(to, Math.max(this.t0 + this.T, this.t + 0.12), end); }
  /** Where it will be at `t`, if nothing changes. */
  at(t: number): number {
    const u = t - this.t0;
    return u >= this.T ? this.to + this.end * (u - this.T) : this.x0 + u * (this.v0 + u * (0.5 * this.a0 + u * (this.c3 + u * (this.c4 + u * this.c5))));
  }
  step(t: number): number {
    this.t = t;
    const u = t - this.t0;
    if (u >= this.T) { this.x = this.to + this.end * (u - this.T); this.v = this.end; this.a = 0; return this.x; }
    const { c3, c4, c5 } = this;
    this.x = this.x0 + u * (this.v0 + u * (0.5 * this.a0 + u * (c3 + u * (c4 + u * c5))));
    this.v = this.v0 + u * (this.a0 + u * (3 * c3 + u * (4 * c4 + u * 5 * c5)));
    this.a = this.a0 + u * (6 * c3 + u * (12 * c4 + u * 20 * c5));
    return this.x;
  }
}

/** A place a foot goes through in the air, or comes down at: x, y, height of the sole, heading, heel over toe, knee bent aside, and when. */
type Via = readonly [number, number, number, number, number, number, number];
/** One foot: where it stands, and the step it is taking or about to take. */
class Foot {
  readonly x = new Glide(); readonly y = new Glide(); readonly h = new Glide(); readonly p = new Glide(); readonly k = new Glide(); /** knee turned to leg of the toes, rad */ readonly o = new Glide();
  private readonly base = new Glide();
  private readonly all: readonly Glide[] = [this.x, this.y, this.h, this.p, this.k, this.o, this.base];
  private t = 0; private t0 = -2; t1 = -1; private high = 0;
  private next: readonly [number, number, number, number, number, number, number, number, number] | null = null;
  /** a leg swung through the air: the places it goes by, and which one it is on its way to */ private way: readonly Via[] | null = null; private leg = 0;
  set(x: number, y: number, h: number, t: number): void { this.x.set(x, t); this.y.set(y, t); this.h.set(h, t); this.p.set(0, t); this.k.set(0, t); this.o.set(0, t); this.base.set(0, t); this.t = t; this.t0 = t - 2; this.t1 = t - 1; this.high = 0; this.next = this.way = null; }
  /** Where it will be when it has stepped. */
  get x1(): number { return this.next ? this.next[0] : this.way ? this.way[this.way.length - 1][0] : this.x.to; } get y1(): number { return this.next ? this.next[1] : this.way ? this.way[this.way.length - 1][1] : this.y.to; }
  get h1(): number { return this.next ? this.next[2] : this.way ? this.way[this.way.length - 1][3] : this.h.to; } get p1(): number { return this.next ? this.next[3] : this.way ? this.way[this.way.length - 1][4] : this.p.to; }
  /** Steps between t0 and t1; `high` is 1 for a step, less for a drag of the toe, more for a leg swung off the ground. */
  to(x: number, y: number, h: number, p: number, t0: number, t1: number, knee = 0, high = 1, out = 0): void { this.next = [x, y, h, p, t0, Math.max(t0 + 0.08, t1), knee, high, out]; if (t0 <= this.t) this.begin(); }
  /** Swings through the air by way of these places, without stopping at any before the last. */
  fly(...way: Via[]): void {
    const z = this.z, vz = this.vz;
    this.next = null; this.way = way; this.high = 0; this.base.x = z; this.base.v = vz; this.base.a = 0; this.t0 = this.t; this.t1 = way[way.length - 1][6]; this.go(0, this.t);
  }
  private go(i: number, from: number): void {
    const W = this.way as readonly Via[], K = W[i], N = W[i + 1], g = [this.x, this.y, this.base, this.h, this.p, this.k];
    this.leg = i;
    for (let c = 0; c < 6; c++) { const G = g[c], a = i ? W[i - 1][c] : G.x, d = K[6] - from, e = N ? N[6] - K[6] : 1, v = N ? ((K[c] - a) / d) * (e / (d + e)) + ((N[c] - K[c]) / e) * (d / (d + e)) : 0; G.go(K[c], K[6], v); }
  }
  /** Where it is going, but pointing further round, with the heel at least so high. */
  turn(d: number, p: number, t1: number): void {
    const n = this.next; if (this.way) return;
    if (n) this.next = [n[0], n[1], n[2] + d, Math.max(n[3], p), n[4], n[5], n[6], n[7], n[8]]; else { this.h.go(this.h.to + d, t1); this.p.go(Math.max(this.p.to, p), t1); }
  }
  private begin(): void {
    this.way = null;
    const [x, y, h, p, , t1, knee, high, out] = this.next as NonNullable<typeof this.next>, t = this.t, z = this.z, vz = this.vz, d = Math.hypot(x - this.x.x, y - this.y.x);
    this.next = null; this.x.go(x, t1); this.y.go(y, t1); this.h.go(h, t1); this.p.go(p, t1); this.k.go(knee, t1); this.o.go(out, t1);
    this.base.x = z; this.base.v = vz; this.base.a = 0; this.base.go(0, t1);
    this.t0 = t; this.t1 = t1; this.high = d > 0.025 || high > 1 ? Math.min(0.1, 0.022 + d * 0.13) * high : 0;
  }
  step(t: number): void { this.t = t; for (const g of this.all) g.step(t); if (this.next && t >= this.next[4]) this.begin(); else if (this.way && t >= this.way[this.leg][6]) { if (this.leg < this.way.length - 1) this.go(this.leg + 1, this.way[this.leg][6]); else this.way = null; } }
  /** Whether it is on the ground at `t`, a moment from now, as far as is known. */
  down(t: number): boolean { return t >= this.t1 && !(this.next && t > this.next[4]); }
  /** 0 to 1 through the step */
  get u(): number { return clamp01((this.t - this.t0) / (this.t1 - this.t0)); }
  private get vz(): number { const u = this.u; return this.base.v + (this.high && u > 0 && u < 1 ? (this.high * 32 * u * (1 - u) * (1 - 2 * u)) / (this.t1 - this.t0) : 0); }
  /** height of the sole */
  get z(): number { const u = this.u; return Math.max(0, this.base.x + this.high * 16 * u * u * (1 - u) * (1 - u)); }
  /** The toe trails a little as the foot leaves the ground, and is up as the heel comes down. */
  get droop(): number { const u = this.u; return this.high > 0.02 ? 0.5 * 16 * u * u * (1 - u) * (1 - u) * (0.9 - 2 * u) : 0; }
}

/**
 * From one moving bat to another. Two bats nearly opposite each other can be joined either way round, and the shorter way
 * changes sides as they move; this keeps to the way it set out on, so the blade never whips round between two frames.
 */
class Mix {
  private on = false; private readonly a: Quat = [0, 0, 0, 1]; private readonly b: Quat = [0, 0, 0, 1];
  again(): void { this.on = false; }
  mix(A: Pose, B: Pose, u: number, out: Pose): Pose {
    const { a, b } = this, dot = (p: Quat, q: Quat): number => p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3];
    const sa = this.on && dot(A.q, a) < 0 ? -1 : 1;
    for (let i = 0; i < 4; i++) a[i] = A.q[i] * sa;
    // nothing of the second is seen yet: still free to choose the shorter way
    const sb = dot(B.q, this.on && u > 1e-3 ? b : a) < 0 ? -1 : 1;
    for (let i = 0; i < 4; i++) b[i] = B.q[i] * sb;
    this.on = true;
    const c = clamp(dot(a, b), -1, 1), th = Math.acos(c), sn = Math.sin(th), near = sn < 0.02, k0 = near ? 1 - u : Math.sin((1 - u) * th) / sn, k1 = near ? u : Math.sin(u * th) / sn;
    let l = 0;
    for (let i = 0; i < 3; i++) out.p[i] = A.p[i] + (B.p[i] - A.p[i]) * u;
    for (let i = 0; i < 4; i++) { out.q[i] = a[i] * k0 + b[i] * k1; l += out.q[i] * out.q[i]; }
    l = Math.sqrt(l) || 1; for (let i = 0; i < 4; i++) out.q[i] /= l;
    return out;
  }
}
export type BatterMode = 'guard' | 'ready' | 'stroke' | 'leave' | 'duck' | 'raw' | 'hold';

export class BatterBody {
  readonly pose: BodyPose = makeBodyPose();
  readonly rig: Rig;
  /** the bat at the last update */ readonly bat: Pose = makePose();
  readonly parts: PartShape[];
  mode: BatterMode = 'guard';
  hand: Hand = 'right';
  swing: Swing | null = null;
  /** guard: metres down the pitch from the usual place, and across towards the leg side */ guardX = 0; guardY = 0;
  /** ground gained by coming down the pitch */ advanced = 0;
  /** what the eyes follow */ readonly watch: Vec3 = [18, 0, 2];
  private m = 1;
  private t = 0;
  private tMode = 0;
  /** the bat as it was when the mode changed, against the trunk */ private readonly from: Hold = makeHold();
  private blendTo = 0;
  private readonly in: Mix = new Mix(); private readonly out: Mix = new Mix(); private readonly down: Mix = new Mix(); private readonly rest1: Mix = new Mix(); private readonly keys: Mix = new Mix();
  /** where the bat waits in the mode he is in, against the trunk */ private readonly held: Hold = makeHold();
  /** the bat at the top of the backlift of this stroke, and when it gets there */ private readonly top: Hold = makeHold(); private tTop = 0;
  private readonly restBat: Pose = makePose();
  private readonly rawBat: Pose = makePose();
  private readonly feet: [Foot, Foot] = [new Foot(), new Foot()];      // front, back
  /** the trunk on its way */ private readonly go: Record<keyof Stand, Glide> = { x: new Glide(), y: new Glide(), z: new Glide(), yaw: new Glide(), twist: new Glide(), lean: new Glide(), side: new Glide(), hinge: new Glide() };
  /** the trunk of this moment: middle of the shoulders (right-handed frame), and which way the chest faces */ private readonly T = new Float64Array(4);
  /** front and back shoulder from that middle, and the head and back as last solved: what the bat has to keep within reach of, and clear of */ private readonly joints: [Vec3, Vec3] = [[0, 0, 0], [0, 0, 0]]; private readonly skull: Vec3 = [0, 0, 2]; private readonly spine: [Vec3, Vec3] = [[0, 0, 1], [0, 0, 1.3]];
  /** 0 bat going up, 1 coming down, 2 following through, 3 coming out of it */ private stage = 0;
  /** when he began to come out of the follow-through */ private tEase = 0;
  /** individual habits, 0..1 */ private seed: number;
  /** how he stands and how he likes to play */ style: BattingStyle;
  /** his own shape for the stroke he is playing, and whether it is played down on one knee */ private shape: Shape = BODY.drive; private low = false;
  /** how this stroke will finish, and how much of the bottom hand's grip had gone when he came out of it */ private end: Finish | null = null; private offFrom = 0;
  /** where the elbows point, front and back, seen from the chest */ private readonly elbows: [Vec3, Vec3] = [[0.3, 0.7, -0.6], [-0.4, -0.7, -0.6]];

  /** out to hit everything: stands as somebody who may go anywhere */ bold = false;
  private get stance(): StanceStyle { return this.bold ? boldOf(this.style.stance) : this.style.stance; }

  constructor(scale = 1) {
    this.rig = makeRig(scale); this.trial = makeRig(scale); this.frame = makeRig(scale); this.rig.droop = this.trial.droop = this.frame.droop = 0; this.seed = hash(scale * 173.3); this.style = styleOf(this.seed);
    const part = (p: BodyPart, front: boolean, r: number): PartShape => ({ part: p, front, shape: makeCapsule(r) });
    this.parts = [part('pad', true, 0.086), part('pad', false, 0.086), part('thigh', true, 0.092), part('thigh', false, 0.092), part('body', true, 0.15), part('helmet', true, 0.135), part('glove', true, 0.05), part('glove', false, 0.05), part('arm', true, 0.045), part('arm', false, 0.045)];
  }

  /** Takes guard. */
  reset(hand: Hand, t: number): void {
    this.hand = hand; this.m = hand === 'left' ? -1 : 1;
    this.mode = 'guard'; this.t = this.tMode = t; this.swing = null; this.advanced = 0; this.stage = 0;
    this.seed = this.style.seed; this.end = null; this.offFrom = 0; this.tUp = 9e9; this.tDown = -9e9; this.kitFrom = 0; this.easy = false; this.tTouch = t + 0.35; this.away = 0;
    const [fx, fy, bx, by] = this.stancePoints(), S = this.standing();
    this.feet[0].set(fx, fy, this.stance.toe ?? -1.25, t); this.feet[1].set(bx, by, -1.6, t);
    for (const c of CHANNELS) this.go[c].set(S[c], t);
    setHold(this.held, this.down0());
    this.blendTo = t - 1; this.sag = 0; this.stoop = 0; this.shoveT = -9; this.settled = false;
    this.update(t, 0); this.update(t, 0);
    // To tap the crease he has to get down to it: as far as this bat and these arms ask for. He comes up again for the ball.
    if (this.stance.taps) for (let i = 0; i < 5; i++) {
      const toe = this.bat.p[2] + qRotate(this.bat.q, 0, 1, 0, _q)[2] * BAT.toe;
      if (toe < 0.03) break;
      this.stoop = Math.min(0.13, this.stoop + (toe - 0.02) * 0.8); const G = this.standing(); for (const c of CHANNELS) this.go[c].set(G[c], t);
      this.update(t, 0); this.update(t, 0);
    }
    this.settled = true;
    // the arms find their ease before anybody looks
    for (let i = 0; i < 6; i++) this.update(t, 1 / 60);
  }
  /**
   * He has only just got to the crease: on his feet, the bat down, seeing to his kit and looking where the fielders are.
   * To be asked for after `reset`; `takeGuard` gets him down to it.
   */
  arrive(t: number): void {
    if (this.mode !== 'guard') return;
    this.deep = this.stoop; this.stoop = 0; this.mode = 'hold'; this.easy = true; this.tEase = t - 9; this.settle(t); this.tTouch = t + 0.2;
    for (const c of CHANNELS) this.go[c].set(this.go[c].to, t);
    for (const f of this.feet) f.set(f.x1, f.y1, f.h1, t);
    this.settled = false; this.update(t, 0); this.update(t, 0); this.settled = true;
    for (let i = 0; i < 6; i++) this.update(t, 1 / 60);
  }
  /** Down to his stance, one foot after the other, and the bat to its place behind the toes. */
  takeGuard(t: number): void {
    if (!this.easy) return;
    this.offFrom = this.loose(t); this.kitFrom = this.touching(t); this.easy = false; this.mode = 'guard'; this.tMode = this.tDown = t; this.gd.again(); this.gu.again(); this.shoveT = -9; this.stoop = this.deep; this.tTouch = 9e9;
    const [fx, fy, bx, by] = this.stancePoints(), [front, back] = this.feet;
    back.to(bx, by, -1.6, 0, t + 0.04, t + 0.3); front.to(fx, fy, this.stance.toe ?? -1.25, 0, t + 0.26, t + 0.54);
    this.send(this.standing(), t + 0.66); setHold(this.held, this.down0());
  }
  /** standing about before he has taken guard */ private easy = false; private deep = 0; /** when he begins to see to his kit */ private tTouch = 0;
  /** When he gets up and lifts the bat, seconds before the ball is bowled; and when his first movement begins, seconds before the usual moment. */
  get wakes(): number { return waitOf(this.stance).up; } get early(): number { return this.stance.early ?? 0; }
  /** The bowler is on his way: no more tapping. He straightens, the bat comes off the ground, and he waits as he always does. */
  lift(t: number): void {
    if (this.mode !== 'guard' || this.tUp < 9e8) return;
    this.gu.again(); this.tUp = t; this.stoop = 0;
    for (let i = 0; i < 3; i++) { (this.held.ef as Vec3)[i] = REST.wait.ef[i]; (this.held.eb as Vec3)[i] = REST.wait.eb[i]; }
    this.send(this.standing(), t + 0.6);
  }
  /** when he got down to his stance, and when the bat left the ground */ private tDown = -9e9; private tUp = 9e9;
  private readonly gd: Mix = new Mix(); private readonly gu: Mix = new Mix(); private readonly gr: Mix = new Mix();
  /** The bat while he is still down at the crease. */
  private down0(): Hold { return this.stance.taps ? this.stance.rest ?? REST.tap : this.raised(1); }
  /** how much deeper he bends to have the toe of the bat on the ground, m */ private stoop = 0;
  /** elbows and hands are where they belong at once, not on their way there */ private settled = false;

  /** Walks across the crease between balls. */
  moveGuard(dx: number, dy: number): void {
    if (this.easy && (dx || dy)) this.takeGuard(this.t);
    if (this.mode !== 'guard') return;
    this.guardX = clamp(this.guardX + dx, -0.35, 0.75); this.guardY = clamp(this.guardY + dy, -0.55, 0.45);
    const [fx, fy, bx, by] = this.stancePoints(), t = this.t;
    // shuffle a foot whenever it is left far enough behind
    for (const [i, x0, y0] of [[0, fx, fy], [1, bx, by]] as const) { const f = this.feet[i]; if (t >= f.t1 && Math.hypot(f.x1 - x0, f.y1 - y0) > 0.05 && t >= this.feet[1 - i].t1 - 0.05) f.to(x0, y0, f.h1, 0, t, t + 0.18); }
    const S = this.standing(); this.go.x.go(S.x, t + 0.3); this.go.y.go(S.y, t + 0.3);
  }

  /** Where the feet are in his stance: front x y, back x y. */
  private stancePoints(): readonly [number, number, number, number] {
    const q = this.stance, k = this.rig.scale, x = 1.19 + this.guardX, y = this.guardY + q.inside + 0.29;
    return [x + (q.gap / 2) * k, y + q.open, x - (q.gap / 2) * k, y + 0.01];
  }
  /** Hips and shoulders over them. */
  private standing(): Stand {
    const q = this.stance, [fx, fy, bx, by] = this.stancePoints(), w = q.weight ?? 0.49, d = this.stoop;
    const up = this.tUp < 9e8 && this.mode === 'guard' ? waitOf(q).rise : 0, tall = Math.max(q.hip, 0.966);
    return { x: lerp(bx, fx, w), y: lerp(by, fy, 0.4) + q.sit * (1 - 0.6 * up) + 0.04 + 0.1 * d, z: lerp(q.hip, tall, up) * this.rig.scale - 0.6 * d, yaw: q.yaw, twist: q.twist ?? 0, lean: lerp(q.lean, Math.min(q.lean, 0.2), up) + 0.8 * d, side: (q.side ?? 0.05) + 0.9 * d, hinge: q.hinge ?? 0.74 };
  }
  /** Sends the trunk somewhere, all of it at once; `v` are the speeds it goes through there with. */
  private send(S: Partial<Stand>, t1: number, v?: Partial<Stand>): void { for (const c of CHANNELS) { const to = S[c]; if (to !== undefined) this.go[c].go(to, t1, v?.[c] ?? 0); } }

  /** The bowler is into his delivery stride: bat up, and the small first movement, each batter's own. */
  ready(t: number, trigger: Trigger = 'back-and-across'): void {
    if (this.mode !== 'guard') return;
    // (the bat goes on from what it was doing, in hands that hold it as they did)
    this.stoop = 0; this.offFrom = this.loose(t); this.mode = 'ready'; this.tMode = t; this.blendTo = t + 0.3; this.went = 9e9; this.gr.again(); this.shoveT = -9; setHold(this.held, this.raised(0)); this.tTouch = 9e9;
    const q = this.stance, [fx, fy, bx, by] = this.stancePoints(), S = this.standing(), own = trigger === 'back-and-across' ? q.trigger : trigger, [front, back] = this.feet;
    let t1 = t + 0.34;
    if (own === 'across' || own === 'away' || own === 'back' || own === 'set') { this.roam(own, t); return; }
    // knees give a little and the weight comes on to the balls of the feet as he waits for it
    S.z -= 0.012; S.lean += 0.04; S.yaw = Math.min(S.yaw + 0.02, -1.12); S.twist = -0.03;
    if (own === 'back-and-across') { const w = q.shuffle ?? 1; back.to(bx - 0.14, by - 0.12 * w, -1.65, 0, t, t + 0.19); front.to(fx - 0.08, fy - q.open - 0.09 * w, -1.25, 0.08, t + 0.13, t + 0.33); S.x -= 0.12; S.y -= 0.11 * w; }
    else if (own === 'press') { front.to(fx + 0.13, fy - q.open - 0.03, -1.1, 0, t, t + 0.22); S.x += 0.06; S.y -= 0.02; t1 = t + 0.28; }
    // the open front foot comes back into line
    else if (own === 'close') { front.to(fx + 0.02, by - 0.05, -1.2, 0, t, t + 0.25); back.to(bx - 0.05, by - 0.05, -1.62, 0, t + 0.18, t + 0.35); S.y -= 0.08; S.yaw = -1.2; }
    else if (own === 'deep') { back.to(bx - 0.15, by - 0.02, -1.6, 0, t, t + 0.2); front.to(fx - 0.03, fy - q.open, -1.2, 0.25, t + 0.15, t + 0.34); S.x -= 0.12; }
    // no step, but the front heel comes up and the weight goes back on to the other leg
    else { front.to(fx, fy - q.open * 0.6, -1.2, 0.2, t + 0.05, t + 0.27, 0, 0.6); S.x -= 0.03; }
    this.send(S, t1);
  }

  /**
   * What nobody teaches: he is on the move as the bowler lets go. Across his stumps, to hit from outside off over his own
   * shoulder; away to leg, to free his arms through the off side; right back, to make a good length short; or he plants both
   * feet wide and sinks into them. Two quick steps, the second as the ball leaves the hand, and he is still again.
   */
  private roam(how: Exclude<Move, 'no'>, t: number): void {
    const [dx, dy, wide] = ROAM[how], k = this.rig.scale, [front, back] = this.feet;
    this.guardX = clamp(this.guardX + dx, -0.35, 0.75); this.guardY = clamp(this.guardY + dy, -0.7, 0.6);
    const q = this.stance, [fx, fy, bx, by] = this.stancePoints(), S = this.standing(), w = (wide / 2) * k;
    if (how === 'away') {
      // the front leg is cleared first, and he looks at the bowler with both eyes
      front.to(fx + w, fy + 0.1, -0.85, 0, t, t + 0.2); back.to(bx - w, by, -1.45, 0.1, t + 0.17, t + 0.37);
      S.yaw = Math.max(S.yaw, -0.98); S.y += 0.03; S.x -= 0.02;
    } else if (how === 'across') {
      back.to(bx - w, by, -1.5, 0, t, t + 0.19); front.to(fx + w, fy + 0.04, -0.98, 0.05, t + 0.16, t + 0.37); S.yaw = Math.max(S.yaw, -1.04);
    } else if (how === 'back') {
      back.to(bx - w, by, -1.55, 0, t, t + 0.19); front.to(fx + w * 0.6, fy, -1.1, 0.2, t + 0.15, t + 0.35); S.x -= 0.05;
    } else { front.to(fx + w, fy, -1.05, 0.05, t + 0.02, t + 0.22, 0, 0.3); back.to(bx - w, by, -1.52, 0, t + 0.2, t + 0.36); }
    // down into his knees, trunk over them, the weight between his feet: he can go either way from here
    S.z -= 0.03 + 0.16 * wide; S.lean = Math.max(0.3, S.lean) + 0.03; S.twist = -0.05; S.side = (q.side ?? 0.05) * 0.5;
    this.send(S, t + 0.38);
  }

  /** He has seen where it will pitch and shapes up for a stroke: most of the way there before the bat starts on its way. */
  prime(sw: Swing, t: number): void {
    if (this.mode !== 'ready' || this.advanced > 0) return;
    const S = this.plan(sw, 0.6), f = this.room, B = this.to, [front, rear] = this.feet, low = this.low, k = low ? 0.45 : S.back ? 0.7 : 0.5, t1 = t + (S.back ? 0.22 : 0.24), g = this.go;
    for (const c of ['x', 'y', 'z'] as const) g[c].go(lerp(g[c].to, B[c], c === 'z' && low ? 0.35 : k), t1);
    g.yaw.go(lerp(g.yaw.to, LOADS[this.shape.load].yaw, 0.5), t1); g.twist.go(-0.08, t1); g.lean.go(lerp(g.lean.to, B.lean, k * 0.5), t1);
    if (S.back) { rear.to(lerp(rear.x1, f[2], 0.85), lerp(rear.y1, f[3], 0.85), lerp(rear.h1, S.bh, 0.3), 0, t, t + 0.2); front.to(lerp(front.x1, f[0], 0.8), lerp(front.y1, f[1], 0.8), lerp(front.h1, S.fh, 0.4), 0.2, t + 0.05, t + 0.27); }
    else front.to(lerp(front.x1, f[0], low ? 0.5 : 0.7), lerp(front.y1, f[1], 0.7), lerp(-1.2, S.fh, 0.5), 0.05, t, t + 0.21);
  }

  /** Plays a stroke whose arc has been planned. */
  play(sw: Swing, t: number): void {
    this.enter('stroke', t, 0);
    this.swing = sw; this.stage = 0; this.offFrom = 0;
    // nobody plays the same stroke twice: a little more or less of everything, never enough to look like another man's
    const vary = (n: number): number => { const h = (i: number): number => hash(sw.tContact * 13.37 + sw.C[1] * 41 + n * 5.31 + i); return h(1) + h(2) - 1; };
    this.end = varied(chooseFinish(sw.kind, sw.power, sw.loft, this.style.flair, hash(sw.tContact * 7.77 + this.seed * 3.1), endsOf(this.style, sw.kind)), vary);
    const tc = sw.tContact, T = tc - t, S = this.plan(sw, clamp(0.2 + 1.6 * T, 0.3, SIDEWAYS)), [fx, fy, bx, by] = this.room, B = this.to, V = this.rate, W = LOADS[this.shape.load], [front, rear] = this.feet, g = this.go;
    const { fk, bk } = S, fh = S.fh + 0.1 * vary(1), bh = S.bh + 0.08 * vary(2), fp = Math.max(0, S.fp + 0.08 * vary(3)), bp = Math.max(0, S.bp + 0.1 * vary(4)), L = freely(liftOf(this.style, sw.kind), vary);
    // The bat is at its highest a fifth of a second before the ball; called late, he has to hurry it up and down.
    const late = this.late = 1 - smooth(0.2, 0.36, T);
    this.tTop = lerp(Math.max(t + Math.min(0.12, 0.38 * T), tc - Math.max(0.19, sw.Td * 0.85 + 0.03) - L.early), t + 0.46 * T, late);
    this.backlift(sw, W, L);
    // and then it does not get all the way there: a shorter lift from where it is, and the whole time used for it
    if (late > 0) { const F = this.from, o = this.top, s = 0.45 * late; for (let i = 0; i < 3; i++) { (o.g as Vec3)[i] = lerp(o.g[i], F.g[i], s); (o.a as Vec3)[i] = lerp(o.a[i], F.a[i], s); (o.f as Vec3)[i] = lerp(o.f[i], F.f[i], s); } }
    // wound up: on his way there, hips already beginning to open, the shoulders still turned away over a leaning trunk
    // (the hips go with the feet, not ahead of them: two metres in a second is as much as a push off one leg gives)
    const u = this.tTop, on = Math.min(S.back ? 0.86 : 0.5, (2 * (u - t)) / Math.max(0.05, Math.hypot(B.x - g.x.x, B.y - g.y.x))), far = Math.max(0.05, tc - u), q = smooth(0.1, 0.24, T), x = lerp(g.x.x, B.x, on), y = lerp(g.y.x, B.y, on), z = lerp(g.z.x, B.z, S.back ? 0.5 : 0.35) + W.up * q;
    const yaw = lerp(B.yaw, W.yaw, q), twist = lerp(B.twist, W.twist, q), lean = lerp(B.lean, W.lean, q), side = lerp(B.side, W.side, q);
    this.send({ x, y, z, yaw, twist, lean, side, hinge: lerp(B.hinge, W.hinge, q) }, u, { x: ((B.x - x) / far) * 0.95, y: ((B.y - y) / far) * 0.95, z: ((B.z - z) / far) * 0.6, yaw: ((B.yaw - yaw) / far) * 0.45 });
    this.unwind = V;
    // The front foot is down just before the bat comes through; given the time, a little earlier than that.
    const land = Math.max(t + 0.12, tc - 0.055 - (sw.kind === 'defence' ? 0.07 : 0.03) * smooth(0.3, 0.46, T));
    if (S.back) {
      // the back foot goes first, the front one follows it, and he is waiting for the ball when it comes; hurried, neither of them gets the whole way
      const down = lerp(clamp(t + 0.2, t + 0.1, Math.max(t + 0.1, land - 0.08)), tc - 0.02, late), part = 1 - 0.4 * late;
      rear.to(lerp(rear.x1, bx, part), lerp(rear.y1, by, part), lerp(rear.h1, bh, part), bp, t, down, 0, 1, S.bo); front.to(lerp(front.x1, fx, part), lerp(front.y1, fy, part), lerp(front.h1, fh, part), fp, Math.max(t + 0.04, Math.min(land - 0.2, t + 0.09)), lerp(Math.min(land + 0.02, t + 0.34), tc + 0.06, late), 0, 1, S.fo);
    } else {
      // reaching for a wide one the hips would leave the back leg behind: it pushes off early and is dragged along on its toe
      const far = smooth(0.62, 0.9, Math.hypot(B.x - rear.x.x, B.y - rear.y.x));
      front.to(fx, fy, fh, fp, Math.max(t, land - 0.33), land, fk, 1, S.fo); rear.to(bx, by, bh, bp, Math.max(t + 0.05, tc - 0.2 - 0.08 * far), Math.max(t + 0.2, tc - 0.04 - 0.03 * far), bk, Math.hypot(bx - rear.x1, by - rear.y1) > 0.04 ? 0.5 : 0, S.bo);
    }
  }
  /** 1 for a stroke called with hardly any time left */ private late = 0;
  /** how fast the trunk goes through the shape of contact, from the plan */ private unwind: Partial<Stand> = {};

  /** Where the bat is taken for this stroke: little lifted for a push, all the way for a hit, each batter his own way. */
  private backlift(sw: Swing, W: Load, L: Lift): void {
    const q = this.stance, high = sw.spec.soft < 0.6 ? 0 : clamp01((-sw.alphaB - 0.9) / 1.3), o = this.top, up = sw.spec.plane === 'vertical';
    // a straight bat goes up as he always takes it up; across the line and down on one knee the stroke has more of a say
    const own = W === LOADS.reverse || W === LOADS.scoop ? 0 : up ? 0.8 : W === LOADS.sweep ? 0.4 : 0.55, el = lerp(Math.min(0.42, L.rise * 0.36), L.rise, high), a = W.yaw + W.twist, c = Math.cos(a), s = Math.sin(a), dx = -Math.cos(L.line) * Math.cos(el), dy = -Math.sin(L.line) * Math.cos(el);
    _h[0] = dx * c + dy * s; _h[1] = -dx * s + dy * c; _h[2] = Math.sin(el);
    for (let i = 0; i < 3; i++) {
      (o.g as Vec3)[i] = lerp(W.low.g[i], W.high.g[i], high) + L.hands[i] * (own ? 1 : 0) * (0.35 + 0.65 * high); (o.ef as Vec3)[i] = lerp(W.low.ef[i], W.high.ef[i], high); (o.eb as Vec3)[i] = lerp(W.low.eb[i], W.high.eb[i], high);
      (o.a as Vec3)[i] = lerp(lerp(W.low.a[i], W.high.a[i], high), _h[i], own); (o.f as Vec3)[i] = lerp(lerp(W.low.f[i], W.high.f[i], high), q.face[i], own * 0.35);
    }
    // hands that go up take the back elbow with them, away from the ribs
    (o.eb as Vec3)[2] += 1.6 * Math.max(0, L.hands[2]) * high;
  }

  /** Where feet, hips and shoulders belong at contact. */
  private plan(sw: Swing, far = SIDEWAYS): typeof this.steps {
    let sp = shapeOf(this.style, sw.kind);
    const m = this.m, k = this.rig.scale, b = this.body, f = this.room, R = this.rate;
    // nobody goes down on one knee to a ball at the height of the other
    if (sp.feet === 'lunge' && (!sw.frontFoot || sw.C[2] > 0.52 || sw.power < 0.3)) sp = BODY[sw.kind];
    if (sw.frontFoot && FORWARD_BODY[sw.kind]) sp = { ...sp, ...FORWARD_BODY[sw.kind] };
    this.shape = sp; this.low = sp.feet === 'kneel' || sp.feet === 'crouch' || sp.feet === 'lunge';
    // hands at contact, right-handed frame
    const g = sw.r - BAT.sweet, hx = sw.pivot[0] + sw.rv[0] * g, hy = (sw.pivot[1] + sw.rv[1] * g) * m, hz = sw.pivot[2] + sw.rv[2] * g, cx = sw.C[0], cy = sw.C[1] * m;
    const back = !sw.frontFoot && (sp.feet === 'stride' || sp.feet === 'press'), feet = back ? 'back' : sp.feet, adv = this.advanced, [front, rear] = this.feet, rx = rear.x1, ry = rear.y1;
    // hit squarer on the off side the shoulders stay turned away for longer, to leg they are round sooner
    const turn = sw.spec.plane === 'vertical' ? clamp((sw.spec.aim - sw.aim) * DEG * 0.35, -0.3, 0.3) : 0, yaw = sp.yaw + turn * 0.8, twist = sp.twist + turn * 0.2, a = yaw + twist, c = Math.cos(a), s = Math.sin(a);
    let X = hx - sp.f * k * c + sp.l * k * s, Y = hy - sp.f * k * s - sp.l * k * c, w = sp.w;
    const own = this.style.manner, Z = clamp((sp.z + (own?.tall ?? 0)) * k, hz + sp.d0 * k, hz + sp.d1 * k);
    let fx: number, fy: number, bx: number, by: number, fh = -0.95, bh = -1.6, bp = 0, fp = 0, fk = 0, bk = 0, toes = 0;
    if (feet === 'stride') {
      const def = sw.kind === 'defence';
      fx = clamp(cx - (def ? 0.04 : 0.22) + (own?.reach ?? 0), 1.34 + adv, 2.1 + adv);
      // however far he likes to come, not so far that his head stays behind his front foot
      if (sw.kind !== 'insideout') fx = Math.max((sw.kind === 'squaredrive' ? 1.08 : 1.3) + adv, Math.min(fx, X + ((def ? 0.25 : 0.08) + 0.25 * Math.max(0, own?.reach ?? 0)) * k));
      fy = clamp(cy + (def ? 0.1 : sw.kind === 'squaredrive' ? 0.14 : 0.24), -0.72, 0.46); bx = clamp(rx, fx - (def ? 1.06 : 0.98) * k, fx - 0.62 * k); by = def ? ry : clamp(fy + 0.07, ry, ry + 0.12); bp = def ? 0.66 : 0.62; bh = def ? -1.0 : -0.62;
      fh = clamp((def ? -0.36 : -0.72) - sw.aim * 0.006, -1.25, def ? -0.2 : -0.45);
      // inside out he steps away to leg first, both feet, to give his arms the room
      if (sw.kind === 'insideout') { fy = clamp(cy + 0.52, -0.1, 0.66); by = Math.max(ry, fy - 0.02); fx = Math.min(fx, bx + 0.8 * k); }
    } else if (feet === 'lunge') { fx = clamp(Math.min(cx - 0.17 + (own?.reach ?? 0), X + 0.03 * k), 1.4 + adv, 2.2 + adv); fy = clamp(cy + 0.25, -0.72, 0.46); bx = Math.max(rx, fx - 1.0 * k); by = clamp(fy + 0.1, ry, ry + 0.14); bp = 1.12; bh = -0.8; bk = -0.85; fh = clamp(-0.72 - sw.aim * 0.006, -1.25, -0.45); }
    else if (feet === 'press') { fx = clamp(cx - 0.26, 1.15 + adv, 1.9 + adv); fy = clamp(cy + (sw.kind === 'steer' ? 0.2 : 0.07), -0.3, 0.46); bx = clamp(rx, fx - 0.8 * k, fx - 0.42 * k); by = clamp(ry, fy - (sw.kind === 'steer' ? -0.08 : 0.12), fy + 0.2); bp = 0.35; bh = -1.3; fh = -0.8;
      // forward, but the chest has to stay behind the ball: the foot goes down under it, not beside the contact
      if (sw.kind === 'frontpull' || sw.kind === 'jab' || sw.kind === 'swat') { fx = clamp(X + 0.26, 1.2 + adv, 1.8 + adv); fy = clamp(Y + 0.1, -0.4, 0.5); bx = clamp(rx, fx - 0.8 * k, fx - 0.56 * k); by = clamp(ry, fy - 0.24, fy + 0.1); fh = -0.5; bh = -0.95;
        // the jab and the flat bat want more room than that: the front foot goes down to leg of the ball, and he stays upright over it
        if (sw.kind !== 'frontpull') { fy = clamp(Y - 0.02, -0.4, 0.86); by = clamp(ry, fy - 0.26, fy + 0.1); } }
    }
    // a cut off the front foot: that foot goes across towards the ball and points after it, the chest stays turned to the off side over it
    else if (feet === 'across') { fx = clamp(X + 0.26 * k, 1.1 + adv, 1.9 + adv); fy = clamp(Y - 0.03, -0.5, 0.46); bx = clamp(rx, fx - 0.86 * k, fx - 0.6 * k); by = clamp(ry, fy - 0.06, fy + 0.2); fh = -1.05; bh = -1.6; bp = 0.4; }
    else if (feet === 'back') { bx = clamp(cx - 0.46, 0.34, 0.82); by = clamp(cy + 0.24, -0.45, 0.42); fx = bx + 0.33 * k; fy = by + 0.05; bh = -1.45; fh = -1.1; w = 0.5;
      // a ball that bounces to the waist is ridden: up on his toes with it, hands and all
      toes = clamp01((hz / k - 1.18) / 0.16); bp = 0.12 + 0.36 * toes; fp = 0.35 + 0.2 * toes; }
    else if (feet === 'cut') { bx = clamp(X - 0.12, 0.34, 0.9); by = clamp(Y + 0.06, -0.42, 0.5); fx = bx + 0.5 * k; fy = by + 0.12; bh = -1.85; fh = -1.25; fp = 0.55; }
    else if (feet === 'open') { bx = clamp(X - 0.1, 0.4, 1.0); by = Y - 0.1; fx = bx + 0.4 * k; fy = Y + 0.14; bh = -0.85; fh = -0.3; bp = 0.14; fp = sw.kind === 'jab' ? 0.06 : 0.45; }
    else if (feet === 'clear') { bx = clamp(X - 0.24, 0.8 + adv, 1.35 + adv); by = clamp(Y - 0.02, -0.45, 0.45); fx = bx + 0.5 * k; fy = by + 0.05; bh = -1.15; fh = -0.35; bp = 0.5; }
    else if (feet === 'kneel') { fx = clamp(cx - 0.54, 1.1 + adv, 2.0 + adv); fy = clamp(cy + 0.32, -0.2, 0.62); bx = Math.max(0.44 + adv, fx - 0.9 * k); by = fy + 0.14; bp = 1.15; bk = -1; fh = -0.45; bh = -0.7; }
    // under the ball: down behind its line, hips back, so that he can fold forward over the front thigh
    else { fx = clamp(cx - 0.42, 0.88 + adv, 1.6 + adv); fy = clamp(cy + 0.17, -0.2, 0.5); bx = fx - 0.62 * k; by = fy - 0.2; fh = -0.4; bh = -0.9; bp = 0.6; }
    // the back foot comes round on its toe as far as the hips above it need
    if (feet !== 'kneel' && feet !== 'crouch' && !isReverse(sw.kind) && yaw - bh > 0.74) { bh = yaw - 0.74; bp = Math.max(bp, 0.3); }
    fx += sp.reach; fy += sp.wide; if (!sw.frontFoot) { bx += sp.reach; by += sp.wide; }
    const lx = lerp(bx, fx, w), ly = lerp(by, fy, w) + (S1.has(feet) ? 0.1 : 0.02);
    // The trunk leans as this stroke asks for; what does not fit under it is shared between lean and hips, and the
    // shoulders cannot be further from the feet than the body allows.
    const L = TORSO * k, cp = Math.cos(yaw), spn = Math.sin(yaw), ff = L * Math.sin(sp.lean) * Math.cos(sp.side), ll = L * Math.sin(sp.side);
    let px = X - ff * cp + ll * spn, py = Y - ff * spn - ll * cp;
    const ex = px - lx, ey = py - ly, e = Math.hypot(ex, ey), loose = 0.07 * k;
    if (e > loose) { px = lx + (ex * loose) / e; py = ly + (ey * loose) / e; }
    const dx = X - px, dy = Y - py, r = Math.hypot(dx, dy), lim = (feet === 'kneel' || feet === 'crouch' ? 0.4 : feet === 'lunge' ? 0.37 : S1.has(feet) ? 0.34 : 0.33) * k;
    if (r > lim) { const go = (r - lim) * 0.45; px += (dx / r) * go; py += (dy / r) * go; X = px + (dx * lim) / r; Y = py + (dy * lim) / r; }
    b.X = X; b.Y = Y; b.Z = Z; b.x = px; b.y = py; b.yaw = yaw; b.twist = twist; b.hinge = sp.hinge; b.high = (0.965 + 0.085 * toes) * k; b.low = feet === 'kneel' ? 0.5 * k : feet === 'lunge' ? 0.53 * k : feet === 'crouch' ? 0.55 * k : 0.68 * k;
    f[0] = fx; f[1] = fy; f[2] = bx; f[3] = by; f[4] = fh; f[5] = bh;
    const S = this.steps, p = sw.power;
    S.fp = fp; S.bp = bp; S.fk = S.bk = S.fo = S.bo = 0;
    // speeds as the bat meets the ball: weight still moving into it, hips opening, the chest coming round and up faster still
    R.x = sp.on * (0.35 + 0.65 * p); R.y = 0; R.z = 0; R.yaw = sp.open * (0.3 + 0.7 * p) * 0.4; R.twist = sp.open * (0.3 + 0.7 * p) * 0.6; R.lean = -sp.rise * p; R.side = 0; R.hinge = 0;
    // these pull against each other: legs out of the ball's way, shoulders close enough to it, feet under the body
    this.makeRoom(sw); this.stood[0] = b.X; this.stood[1] = b.Y;
    for (let i = 0; i < 5; i++) { this.meetBall(sw); const stepped = this.stepUnder(feet === 'kneel' || feet === 'lunge', feet === 'stride' && sw.kind !== 'defence' ? TRAIL : 0.56, OVER.has(sw.kind)); if (this.makeRoom(sw) === 0 && !stepped) break; }
    this.fold();
    // Nobody bends over backwards to give his arms room: for a ball met late he goes back with his feet and his hips.
    if (sw.kind === 'glance') for (let i = 0; i < 3 && b.lean < -0.3; i++) { const go = TORSO * k * (Math.sin(-b.lean) - Math.sin(0.27)); b.x -= go * cp; b.y -= go * spn; f[0] -= go * cp; f[1] -= go * spn; f[2] -= go * cp * 0.8; f[3] -= go * spn * 0.8; this.fold(); }
    // a cut is hit off the back foot: both feet go to where his weight is on that one, the front leg long
    if (feet === 'cut') { const d = clamp(b.x - lerp(f[2], f[0], sp.w), -0.16, 0.16); f[0] += d + 0.03; f[2] += d; }
    S.fk = fk; S.bk = bk; this.clearLegs(sw);
    // and he gets no further to the side than his legs take him in the time there is: the rest is for his arms
    const over = b.y - clamp(b.y, this.go.y.x - far, this.go.y.x + far);
    if (over !== 0) { b.y -= over; b.Y -= over; f[1] -= over; f[3] -= over; }
    const B = this.to; B.x = b.x; B.y = b.y; B.z = b.z; B.yaw = yaw; B.twist = twist; B.lean = b.lean; B.side = b.side; B.hinge = b.hinge;
    S.fh = fh; S.bh = bh; S.back = feet === 'back' || feet === 'cut' || feet === 'open'; S.feet = feet;
    return S;
  }
  /** headings, heels and knees that go with the plan */ private readonly steps = { fh: 0, bh: 0, fp: 0, bp: 0, fk: 0, bk: 0, /** knees turned aside for the blade */ fo: 0, bo: 0, back: false, feet: 'stride' };
  /** the trunk at contact, and how fast it goes through that shape */ private readonly to: Stand = makeStand(); private readonly rate: Stand = makeStand();
  /** feet at contact: front x y, back x y, headings */ private readonly room: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  /** the plan while it is being made: middle of the shoulders and hips, and the lean between them */
  private readonly body = { X: 0, Y: 0, Z: 0, x: 0, y: 0, z: 0, yaw: 0, twist: 0, lean: 0, side: 0, hinge: 0.7, low: 0.68, high: 0.958 };

  /** Lean, bend and height of the hips that carry the shoulders of the plan to where they are wanted. */
  private fold(): void {
    const b = this.body, k = this.rig.scale, P = this.trialPose, m = this.m, L = TORSO * k, c = Math.cos(b.yaw), s = Math.sin(b.yaw);
    let X = b.X, Y = b.Y;
    P.feet[0].planted = P.feet[1].planted = false;
    for (let i = 0; i < 3; i++) {
      const dx = X - b.x, dy = Y - b.y, f = dx * c + dy * s, l = -dx * s + dy * c, h = Math.hypot(f, l), q = h > 0.93 * L ? (0.93 * L) / h : 1, up = Math.sqrt(L * L - h * h * q * q);
      b.lean = Math.atan2(f * q, up); b.side = Math.atan2(l * q, Math.hypot(f * q, up));
      this.compose(P, b.x, b.y, 0.9 * k, b.yaw, b.twist, b.lean, b.side, b.hinge);
      this.shoulders(P, _p);
      X += b.X - _p[0]; Y += b.Y - _p[1] * m; b.z = clamp(b.Z - (_p[2] - 0.9 * k), b.low, b.high);
    }
  }
  /** Middle of the shoulders of a pose, pitch frame; the joints are left in _a and _b. */
  private shoulders(P: BodyPose, out: Vec3): Vec3 {
    solveTrunk(P, this.frame); jointAt(this.frame, B.UARM_L, _a); jointAt(this.frame, B.UARM_R, _b);
    for (let i = 0; i < 3; i++) out[i] = (_a[i] + _b[i]) / 2;
    return out;
  }

  /** Shifts legs and hips until the ball can reach the bat without meeting a pad first: beside the line of a drive, behind
   *  the bat for a defensive push, inside a ball on the legs. */
  private makeRoom(sw: Swing): number {
    const m = this.m, f = this.room, b = this.body, R = this.trial, legs = sw.kind === 'flick' || sw.kind === 'glance' || sw.spec.crouch > 0.6;
    // bat and pad close together in defence; a free swing of the arms wants daylight beside the front leg
    const gap = legs ? 0.03 : sw.kind === 'defence' || sw.kind === 'backdefence' ? 0.035 : 0.08;
    let moved = 0;
    for (let n = 0; n < 9 && moved < 0.62; n++) {
      this.tryAt(sw, 0);
      let worst = 0.002, k = -1, nx = 0, ny = 1;
      for (let i = 0; i < 5; i++) {
        this.axis(i, R, _p, _q);
        const d = approach(sw.C, sw.vin, _p, _q, _n), lack = this.parts[i].shape.r + BALL.radius + (i < 2 ? gap : 0.045) - d;
        if (lack > worst) { worst = lack; k = i; nx = _n[0]; ny = _n[1] * m; }
      }
      if (k < 0) break;
      const l = Math.hypot(nx, ny);
      if (l < 0.02 || (ny < 0 && !legs)) { nx = -0.25; ny = 0.97; } else { nx /= l; ny /= l; }
      // stepping back is easier than stepping aside once the ball is at the body
      const s = worst * 1.12; moved += s; nx *= s; ny *= s;
      if (k === 0) { f[0] += nx; f[1] += ny; b.x += nx * 0.35; b.y += ny * 0.35; }
      else if (k === 1) { f[2] += nx; f[3] += ny; b.x += nx * 0.35; b.y += ny * 0.35; }
      else { b.x += nx; b.y += ny; b.X += nx * 0.8; b.Y += ny * 0.8; f[0] += nx * 0.55; f[1] += ny * 0.55; f[2] += nx * 0.55; f[3] += ny * 0.55; }
    }
    return moved;
  }
  /** The blade comes past his legs on its way: the one it would go through stands a little aside, foot and knee. The shoulders stay. */
  private clearLegs(sw: Swing): void {
    const m = this.m, f = this.room, b = this.body, R = this.trial, bat = this.trialBat, S = this.steps, gone = [0, 0];
    for (let n = 0; n < 4; n++) {
      let clear = true;
      for (let i = 0; i < 2; i++) {
        let worst = 0.012, nx = 0, ny = 0;
        for (const d of PASSING) {
          this.tryAt(sw, d); qRotate(bat.q, 0, 1, 0, _q);
          const c = legGap(R, (i === 0) === (m > 0), bat.p, _q, _n), wrong = i === 1 && _n[1] * m < 0, lack = 0.1 + (wrong ? c : -c);
          // (the back leg stands to leg of a straight bat, whichever side of its bone the blade is now)
          if (lack > worst && c < 0.1) { worst = lack; nx = wrong ? -_n[0] : _n[0]; ny = wrong ? -_n[1] * m : _n[1] * m; }
        }
        const l = Math.hypot(nx, ny), s = Math.min(worst * 0.8, 0.18 - gone[i]);
        if (l < 1e-4 || s <= 0) continue;
        clear = false; gone[i] += s; nx /= l; ny /= l;
        const h = f[4 + i]; f[i * 2] += nx * s; f[i * 2 + 1] += ny * s; if (i === 1) { b.x += nx * s * 0.35; b.y += ny * s * 0.35; }
        const o = clamp((Math.cos(h) * ny - Math.sin(h) * nx) * worst * 3, -0.3, 0.3);
        if (i === 0) S.fo = clamp(S.fo + o, -0.6, 0.6); else S.bo = clamp(S.bo + o, -0.6, 0.6);
      }
      if (clear) break;
    }
  }
  /** Solves the planned body `d` seconds from contact, on trial. */
  private tryAt(sw: Swing, d: number): void {
    const m = this.m, f = this.room, b = this.body, R = this.rate, P = this.trialPose, front = m > 0 ? 0 : 1, { fp, bp, fk, bk, fo, bo } = this.steps;
    let need = 0;
    P.stretch = 0.3; P.look = false;
    swingPose(sw, sw.tContact + d, this.trialBat);
    this.fold();
    this.compose(P, b.x + R.x * d, b.y, b.z, b.yaw + R.yaw * d, b.twist + R.twist * d, b.lean + R.lean * d, b.side, b.hinge);
    setFoot(P.feet[front], f[0], f[1] * m, f[4] * m, 0, fp, true, fk); setFoot(P.feet[1 - front], f[2], f[3] * m, f[5] * m, 0, bp, true, bk); turnKnee(P, front, fo * m); turnKnee(P, 1 - front, bo * m);
    for (let i = 0; i < 2; i++) need = Math.max(need, shortfall(P, i as 0 | 1, this.rig.scale));
    P.pz -= need; gripBat(P, this.trialBat, this.hand, 1, 0, this.on);
    solveRig(P, this.trial);
  }

  /** where the shoulders were first meant to be */ private readonly stood: [number, number] = [0, 0];
  /**
   * Both hands have to be on the bat from just before the ball until just after it. The body is solved at those moments
   * beforehand and stands where they are all within reach, so that it glides there instead of being dragged at the last.
   */
  private meetBall(sw: Swing): void {
    const m = this.m, b = this.body, P = this.trialPose, R = this.trial, k = this.rig.scale;
    for (let n = 0; n < 12; n++) {
      // (square of the wicket the hands race away from him after the ball: he lets them go, and hits it with long arms)
      this.tryAt(sw, sw.kind === 'cut' ? Math.min(0, MEET[n % 6]) : MEET[n % 6]);
      const [x, y, z] = pulled(R, P.yaw, _p);
      // the shoulders lean out further than the hips move
      b.x += x * 0.75; b.X += x; b.y += y * m * 0.6; b.Y += y * m; b.Z = clamp(b.Z + z, this.low ? 0.78 : 1.08 * k, b.high + 0.512 * k);
      this.elbowRoom(R, m, k, sw.spec.plane === 'vertical');
      // but not at the price of the stroke: he stands near where it is played from
      if (sw.spec.plane === 'vertical') { const X = clamp(b.X, this.stood[0] - 0.2, this.stood[0] + 0.1), Y = clamp(b.Y, this.stood[1] - 0.2, this.stood[1] + 0.12); b.x += (X - b.X) * 0.8; b.y += (Y - b.Y) * 0.8; b.X = X; b.Y = Y; }
    }
  }
  /** And neither hands nor blade may come through him on the way: he leaves them room. */
  private elbowRoom(R: Rig, m: number, k: number, straight: boolean): void {
    const b = this.body, bat = this.trialBat;
    let x = 0, y = 0;
    const off = (dx: number, dy: number, dz: number, clear: number): void => {
      const d = Math.hypot(dx, dy, dz);
      if (d >= clear) return;
      const h = Math.hypot(dx, dy), need = Math.sqrt(Math.max(0, clear * clear - dz * dz)) - h;
      // (and he stays behind a straight bat: were the shoulders past the hands, stepping on would only take him further)
      if (h > 0.02) { x += ((straight ? -Math.abs(dx) : dx) / h) * need; y += (dy / h) * need; } else y += need * m;
    };
    for (let h = 0; h < 2; h++) { wristAt(bat, h === 0, m, k, _p, this.on); jointAt(R, (h === 0) === (m > 0) ? B.UARM_L : B.UARM_R, _q); off(_q[0] - _p[0], _q[1] - _p[1], _q[2] - _p[2], 0.2 * k); }
    jointAt(R, B.HIPS, _a); jointAt(R, B.SPINE2, _b, 0, 0.14, 0); qRotate(bat.q, 0, 1, 0, _q);
    const lx = _b[0] - _a[0], ly = _b[1] - _a[1], lz = _b[2] - _a[2], l = lx * lx + ly * ly + lz * lz || 1;
    // the hands need a fist and a forearm more room before the chest than the blade
    let best = 9, ex = 0, ey = 0, ez = 0, far = 0.16;
    for (let s = -0.1; s <= BAT.toe; s += 0.083) {
      const px = bat.p[0] + _q[0] * s, py = bat.p[1] + _q[1] * s, pz = bat.p[2] + _q[2] * s, u = clamp01(((px - _a[0]) * lx + (py - _a[1]) * ly + (pz - _a[2]) * lz) / l);
      const dx = _a[0] + lx * u - px, dy = _a[1] + ly * u - py, dz = _a[2] + lz * u - pz, d = Math.hypot(dx, dy, dz) - (s < 0.05 ? 0.09 * k : 0);
      if (d < best) { best = d; ex = dx; ey = dy; ez = dz; far = s < 0.05 ? 0.25 : 0.16; }
    }
    off(ex, ey, ez, far * k);
    b.X += x * 0.8; b.Y += y * m * 0.8; b.x += x * 0.6; b.y += y * m * 0.6;
  }

  /** Nobody can stand far from his feet: the one left too far behind comes along. (`trail`: how far
   *  the back foot may be, the leg long behind a drive.) And over a ball driven along the ground the head is above the front foot, so that one waits for it. */
  private stepUnder(kneel: boolean, trail = 0.56, over = false): boolean {
    const f = this.room, b = this.body, k = this.rig.scale;
    let moved = false;
    if (kneel) return moved;
    for (const [i, most] of [[0, 0.5 * k], [2, trail * k]] as const) {
      const dx = f[i] - b.x, dy = f[i + 1] - b.y, d = Math.hypot(dx, dy * 1.25);
      if (d > most) { const c = 1 - most / d; f[i] -= dx * c; f[i + 1] -= dy * c; moved = true; }
    }
    if (over && f[0] > b.X + 0.1 * k) { moved ||= f[0] > b.X + 0.11 * k; f[0] = b.X + 0.1 * k; }
    return moved;
  }
  private readonly trial: Rig;
  /** trunk alone, to know where the shoulders are before the arms are solved */ private readonly frame: Rig;
  private readonly trialBat: Pose = makePose();
  private readonly trialPose: BodyPose = makeBodyPose();

  /** the push `within` gave the bat, and when */ private readonly shove: Vec3 = [0, 0, 0]; private shoveT = -9;
  /** how far the hips have come down for the length of the stride */ private sag = 0; private sagV = 0; private tuck = 1; /** how far the bottom hand has let go */ private off = 0; /** which way the head points, round and down, and how fast it is turning */ private readonly facing: [number, number] = [0, 0]; private readonly facingV: [number, number] = [0, 0]; private blind = true;

  /** Lets it go: hands high inside the line, or swaying back from a short one. */
  leave(t: number, line: number, height: number): void {
    this.enter('leave', t, 0.2);
    const y = line * this.m, away = height > 1.25, [front, back] = this.feet, k = this.rig.scale, how = this.style.leave ?? 'inside';
    setHold(this.held, away ? REST.sway : how === 'under' ? REST.under : how === 'shoulder' ? REST.shoulder : how === 'high' ? REST.high : how === 'withdraw' ? REST.feint : REST.inside);
    this.then = away ? null : how === 'flourish' ? REST.flourish : how === 'withdraw' ? REST.inside : null; this.soon = how === 'withdraw' ? 0.13 : 0.28;
    // to a short ball the hands drop and the head sways back out of its way
    if (away) this.send({ x: this.go.x.x - 0.06, y: 0.42, z: 0.9 * k, yaw: -1.2, twist: 0.12, lean: 0.12, side: -0.34, hinge: 0.5 }, t + 0.24);
    // the front foot goes to it as if to play, further the fuller it is, the weight over it, and there he stays and watches
    else { const full = smooth(1.05, 0.55, height), fx = Math.max(1.6 + 0.2 * full, front.x1 + 0.06), fy = clamp(y + 0.32, -0.2, 0.34); front.to(fx, fy, -1.05, 0, t, t + 0.28); this.send({ x: lerp(back.x1, fx, 0.55), y: lerp(back.y1, fy, 0.5) + 0.04, z: (0.88 - 0.035 * full) * k, yaw: -1.2, twist: -0.02, lean: 0.46 + 0.1 * full, side: 0.06, hinge: 0.7 }, t + 0.34); back.to(back.x1, back.y1, -1.5, 0.12, t + 0.1, t + 0.32, 0, 0); }
  }
  /** when the ball he let go went by */ private went = 9e9;
  /** It is past him: shoulders and head come round after it, the weight rocks back, the hands follow down in their own time. */
  private seenOff(t: number): void {
    const [front, back] = this.feet, k = this.rig.scale, X = this.go; this.went = t;
    if (this.mode === 'duck') { this.send({ z: 0.62 * k, lean: 0.8, yaw: -1.42 }, t + 0.42); return; }
    this.send({ x: lerp(back.x1, front.x1, 0.44), y: X.y.x + 0.015, z: Math.min(0.93 * k, X.z.x + 0.035), yaw: -1.62, twist: -0.16, lean: Math.max(0.2, X.lean.x - 0.18), side: X.side.x * 0.5 }, t + 0.46);
    front.to(front.x1, front.y1, -1.22, 0, t + 0.06, t + 0.34, 0, 0);
  }
  /** a leave in two parts: round over the ball to point after it, or shaped to play and taken away; and when the second begins, s */ private then: Hold | null = null; private soon = 0.28;

  /** Gets under a bouncer. */
  duck(t: number): void {
    this.enter('duck', t, 0.16);
    setHold(this.held, REST.duck);
    const k = this.rig.scale;
    this.send({ x: 1.08, y: 0.42, z: 0.5 * k, yaw: -1.12, twist: 0.1, lean: 0.98, side: 0.08, hinge: 0.62 }, t + 0.27);
    this.feet[0].to(1.42, 0.27, -1.05, 0.1, t, t + 0.16); this.feet[1].to(0.86, 0.36, -1.45, 0.75, t, t + 0.2);
  }

  /** Comes down the pitch towards the bowler; returns the time it takes. */
  advance(t: number, distance: number): number {
    const d = clamp(distance, 0, 1.7), dur = 0.22 + d * 0.32, [front, back] = this.feet, k = this.rig.scale;
    if (this.mode === 'guard') this.ready(t, 'still');
    this.advanced = d;
    back.to(1.42 + d * 0.62, 0.3, -1.5, 0.2, t, t + dur * 0.55); front.to(1.45 + d, 0.24, -1.05, 0, t + dur * 0.4, t + dur);
    this.send({ x: 1.24 + d, y: 0.33, z: 0.87 * k, yaw: -1.15, twist: -0.06, lean: 0.55, side: 0.08, hinge: 0.72 }, t + dur);
    return dur;
  }

  /** Follows a tracked bat exactly; `stride` 0..1 and `sway` come from the player's own hips. */
  raw(pose: Pose, stride: number, sway: number, t: number): void {
    if (this.mode !== 'raw') { this.enter('raw', t, 0.12); }
    copyPose(this.rawBat, pose);
    const m = this.m, x = 1.24 + 0.5 * stride, y = clamp((pose.p[1] * m) + 0.12 + sway * 0.3, -0.35, 0.6);
    const [f, b] = this.feet, t1 = t + 0.16;
    if (t >= f.t1 && Math.hypot(f.x1 - (1.4 + 0.5 * stride), f.y1 - (y + 0.02)) > 0.14) f.to(1.4 + 0.5 * stride, y + 0.02, -1.1, 0, t, t + 0.18);
    if (t >= b.t1 && t > f.t1 - 0.04 && Math.hypot(b.x1 - (0.96 + 0.05 * stride), b.y1 - (y + 0.1)) > 0.2) b.to(0.96 + 0.05 * stride, y + 0.1, -1.6, 0.2 * stride, t, t + 0.18);
    // hips and shoulders open as the bat goes through, and the shoulders come up with hands that are held high
    const ax = qRotate(pose.q, 0, 1, 0, _v), through = clamp(ax[0], -1, 1), high = smooth(0.95, 1.45, pose.p[2]);
    this.send({ x: x - 0.02, y: y + 0.14, z: (0.885 + 0.03 * high) * this.rig.scale, yaw: -1.2 + 0.4 * Math.max(0, through), twist: 0.05 + 0.3 * through, lean: 0.48 - 0.26 * high, side: 0.04, hinge: 0.72 }, t1);
  }

  /** Back to standing easy, bat grounded or in the crook of the arm. */
  hold(t: number): void {
    if (this.mode === 'hold') return;
    const easing = this.mode === 'stroke' && this.stage === 3 && t < this.tEase + EASE;
    // already on his way out of the follow-through: that goes on as it was
    if (easing) { this.mode = 'hold'; return; }
    this.offFrom = this.loose(t); this.enter('hold', t, 0); this.tEase = t; this.settle(t);
  }

  /** On his feet again, bat down: resting on it with one hand, or across him in both. */
  private settle(t: number): void {
    this.down.again(); this.rest1.again(); this.shoveT = -9;
    const [front, back] = this.feet, x = back.x1, y = back.y1, X = Math.max(x, 0.9), m = this.m, k = this.rig.scale, lean = this.style.lean, t1 = t + 0.62;
    // (he gets up before the foot he knelt on goes flat, and no foot turns until the hips above it are on their way round)
    const down = this.low ? 0.2 : 0.1; back.to(X, y, -1.35, 0, t + down, t + down + 0.36); front.to(X + 0.4, clamp(front.y1, y - 0.12, y + 0.12), -1.0, 0, t + down + 0.2, t + down + 0.5);
    this.send({ x: X + 0.21, y: y + 0.05, yaw: -1.05, twist: 0.14, lean: lean ? 0.3 : 0.2, side: lean ? 0.08 : 0, hinge: 0.55 }, t1); this.go.z.go((lean ? 0.93 : 0.945) * k, t1 + 0.1);
    if (lean) batFromAxis([X + 0.42, (y - 0.22) * m, BAT.toe + 0.035], [0.03, -0.1 * m, -1], [1, 0, 0], this.restBat);
    else batFromAxis([X + 0.26, (y - 0.17) * m, 0.88], [0.02, -0.3 * m, -0.95], [1, 0, 0], this.restBat);
  }

  private enter(mode: BatterMode, t: number, blend: number): void {
    this.against(this.bat, this.from); this.in.again(); this.out.again(); this.down.again(); this.shoveT = -9;
    this.mode = mode; this.tMode = t; this.blendTo = t + blend; this.went = 9e9;
  }

  /** The place of a bat against the trunk. */
  private against(b: Pose, out: Hold): void {
    const T = this.T, m = this.m, k = this.rig.scale, c = Math.cos(T[3]), s = Math.sin(T[3]), turn = (x: number, y: number, z: number, o: Vec3, q: number): void => { o[0] = (x * c + y * m * s) / q; o[1] = (-x * s + y * m * c) / q; o[2] = z / q; };
    turn(b.p[0] - T[0], b.p[1] - T[1] * m, b.p[2] - T[2], out.g as Vec3, k);
    qRotate(b.q, 0, 1, 0, _e); turn(_e[0], _e[1], _e[2], out.a as Vec3, 1); qRotate(b.q, 0, 0, 1, _e); turn(_e[0], _e[1], _e[2], out.f as Vec3, 1);
    for (let i = 0; i < 3; i++) { (out.ef as Vec3)[i] = this.elbows[0][i]; (out.eb as Vec3)[i] = this.elbows[1][i]; }
    // (what the hands had turned the blade by is part of it from now on)
    if (out === this.from) { this.arms.give.fill(0); this.drawn[0] = this.drawn[1] = this.drawn[2] = 0; }
  }
  /** A bat held in a place given against the trunk, in the pitch frame. */
  private carried(grip: Local, axis: Local, face: Local, out: Pose): Pose {
    const T = this.T, m = this.m, k = this.rig.scale, c = Math.cos(T[3]), s = Math.sin(T[3]), f = grip[0] * k, l = grip[1] * k;
    _g[0] = T[0] + f * c - l * s; _g[1] = (T[1] + f * s + l * c) * m; _g[2] = T[2] + grip[2] * k;
    _e[0] = axis[0] * c - axis[1] * s; _e[1] = (axis[0] * s + axis[1] * c) * m; _e[2] = axis[2];
    _f[0] = face[0] * c - face[1] * s; _f[1] = (face[0] * s + face[1] * c) * m; _f[2] = face[2];
    return batFromAxis(_g, _e, _f, out);
  }
  /** The bat up and waiting for the ball, or (`low` 1) for the bowler to run in. */
  private raised(low: number): Hold {
    const q = this.stance, o = _hold;
    for (let i = 0; i < 3; i++) { (o.g as Vec3)[i] = q.grip[i] + low * LOWER.g[i]; (o.a as Vec3)[i] = q.axis[i] + low * LOWER.a[i]; (o.f as Vec3)[i] = q.face[i]; (o.ef as Vec3)[i] = (q.elbows ?? REST.wait).ef[i]; (o.eb as Vec3)[i] = (q.elbows ?? REST.wait).eb[i]; }
    return o;
  }
  /** Held where it waits, its toe drawing small circles. */
  private waiting(t: number, H: Hold, out: Pose, amount: number): Pose {
    const q = this.stance, w = q.wave * amount, p = t * q.tempo + this.seed * 9;
    _l[0] = H.a[0] + 2.2 * w * Math.cos(p); _l[1] = H.a[1] + 2.2 * w * Math.sin(p); _l[2] = H.a[2];
    _h[0] = H.g[0] + 0.25 * w * Math.cos(p - 0.6); _h[1] = H.g[1]; _h[2] = H.g[2] + 0.5 * w * Math.sin(p - 0.6);
    return this.carried(_h, _l, H.f, out);
  }
  /** Up off the ground: the wrists send the toe up and let it come down again, and the hands follow it a little. */
  private lifted(t: number, out: Pose): Pose {
    const q = this.stance, W = waitOf(q), w = 0.5 * q.wave, p = t * q.tempo + this.seed * 9, a = W.pump ? W.pump[0] * this.pumped(t, W) : 0, c = Math.cos(a), s = Math.sin(a), y = W.axis[1] + 2.2 * w * Math.sin(p), z = W.axis[2];
    _l[0] = W.axis[0] + 2.2 * w * Math.cos(p); _l[1] = y * c + z * s; _l[2] = z * c - y * s;
    _h[0] = W.grip[0]; _h[1] = W.grip[1]; _h[2] = W.grip[2] + 0.07 * a + 0.5 * w * Math.sin(p - 0.6);
    return this.carried(_h, _l, q.face, out);
  }
  /** Tapping the crease: once and wait, or twice in quick succession, each to his own rhythm. */
  private tapped(t: number, out: Pose): Pose {
    const H = this.down0(), taps = this.stance.taps;
    if (!taps) return this.waiting(t, H, out, 0.6);
    this.carried(H.g, H.a, H.f, out);
    const q = t * (0.5 + 0.22 * this.seed) + this.seed * 7, c = q - Math.floor(q), n = taps > 1 ? c / 0.27 : c / 0.34, up = n < taps ? Math.sin(n * Math.PI) ** 2 * (n > 1 ? 0.6 : 1) : 0;
    // the toe is lifted by the wrists, and the hands go with it a little
    qRotate(out.q, 0, 1, 0, _a); qRotate(out.q, 0, 0, 1, _b);
    _a[0] -= 0.13 * up; _a[2] += 0.05 * up; out.p[2] += 0.012 * up;
    return batFromAxis(out.p, _a, _b, out);
  }
  /** The bat from the moment he gets down to his stance to the moment he moves: to the ground, tapping, and up. */
  private guarded(t: number, out: Pose): Pose {
    const up = this.tUp < 9e8 ? smooth(this.tUp, this.tUp + LIFTS, t) : 0;
    if (up >= 1) return this.lifted(t, out);
    this.tapped(t, out);
    const d = smooth(this.tDown + 0.04, this.tDown + 0.62, t);
    if (d < 1) this.gd.mix(this.restBat, out, d, out);
    if (up > 0) this.gu.mix(out, this.lifted(t, _gb), up, out);
    return out;
  }
  /** Where the toe is in its going up and down, -1..1, from the moment it is up: never quite the same twice. */
  private pumped(t: number, W: Wait): number {
    const [, T, rest = 0] = W.pump as NonNullable<Wait['pump']>, u = (t - this.tUp - 0.3) / (T * (1 + 0.12 * wander(t * 0.6, this.seed, 5)));
    if (u <= 0) return 0;
    const c = u - Math.floor(u), x = rest ? Math.max(0, (c - rest) / (1 - rest)) : c;
    return smooth(0, 1, u) * (rest ? 0.5 - 0.5 * Math.cos(x * 2 * Math.PI) : Math.sin(x * 2 * Math.PI)) * (0.8 + 0.35 * wander(t * 0.8, this.seed, 6));
  }
  /** The bat at a time at or a little after the last update: safe to call for every physics step. */
  batAt(t: number, out: Pose): Pose {
    this.path(t, out);
    // what the hands made of it at the last update: the blade turned with them, the handle where the top hand could take it
    this.led(out, this.free(t)); const near = this.apart(t);
    for (let i = 0; i < 3; i++) out.p[i] += this.drawn[i] * near;
    return out;
  }
  /** The hands' own share of where the bat is, `free` of it. */
  private led(bat: Pose, free: number): void {
    if (!(free > 0)) return;
    qRotate(bat.q, 0, 1, 0, _y3); qRotate(bat.q, 0, 0, 1, _z3); qRotate(bat.q, this.m, 0, 0, _x3);
    this.arms.lead(bat.p, _y3, _z3, _x3, this.T[3] * this.m, free); basisToQuat(_y3, _z3, bat.q);
  }
  /** Seconds from the ball meeting the bat, and a long time when no stroke is on. */
  private gone(t: number): number { return this.mode === 'stroke' && this.swing && this.stage < 3 ? Math.abs(t - this.swing.tContact - 0.01) : 9; }
  /** With the ball there the face is where it was meant to be; the hands bring it round before that, and let it go on after: how far it is theirs, 0..1. */
  private free(t: number): number {
    if (this.mode === 'raw') return 0;
    // (a fast bat is soon past the ball, a dead one stays with it)
    const from = this.swing ? clamp(0.42 / this.swing.w, 0.018, 0.05) : 0.05;
    return smooth(from, from + 0.06, this.gone(t));
  }
  private apart(t: number): number { return this.mode === 'raw' ? 0 : smooth(0.055, 0.11, this.gone(t)); }
  /** where the stroke, and the hands' own share of it, would have the handle */ private readonly wanted: Vec3 = [0, 0, 0]; /** and how far from there his arms made him take it */ private readonly fitted: Vec3 = [0, 0, 0];
  /** from where the stroke wanted the handle to where the top hand has it */ private readonly drawn: Vec3 = [0, 0, 0];
  /** what his forearms do with the bat after the ball, in this way of ending this stroke */
  private rolls(sw: Swing, end: Finish | null): Way | undefined { return this.bare ? undefined : followOf(sw.kind, end?.id ?? 'dead'); }
  /** for working the above out: the bat as the stroke alone would have it */ bare = false;
  /**
   * Through the ball and after it. A full-blooded hit takes both arms out with the bat: for a tenth of a second they are as
   * good as straight, hands carried round and up by it, never far behind the blade, and only then does it wrap round him.
   */
  private through(sw: Swing, end: Finish, gone: number, out: Pose): void {
    const w = smooth(0.3, 0.7, sw.power) * smooth(0.5, 0.85, sw.spec.soft) * smooth(0, 0.055, gone) * smooth(Math.max(0.14, end.keys[0].at), 0.085, gone); if (w <= 0) return;
    const T = this.T, m = this.m, k = this.rig.scale, dx = out.p[0] - T[0], dy = out.p[1] * m - T[1], dz = out.p[2] - T[2], l = Math.hypot(dx, dy, dz) || 1;
    qRotate(out.q, 0, 1, 0, _q); let x = dx / l, y = dy / l, z = dz / l;
    const tx = _q[0], ty = _q[1] * m, tz = _q[2], lead = Math.acos(clamp(x * tx + y * ty + z * tz, -1, 1)), by = lead - LAG;
    if (by > 0) { const a = Math.sin(LAG) / Math.sin(lead), b = Math.sin(by) / Math.sin(lead); x = x * a + tx * b; y = y * a + ty * b; z = z * a + tz * b; }
    // as far round as both arms can go together, and as far out as the shorter of them reaches there
    const c = Math.cos(T[3]), s = Math.sin(T[3]); let ahead = x * c + y * s, leg = -x * s + y * c; const flat = Math.hypot(ahead, leg) || 1, az = clamp(Math.atan2(leg, ahead), -0.75, 0.95);
    ahead = Math.cos(az) * flat; leg = Math.sin(az) * flat; x = ahead * c - leg * s; y = ahead * s + leg * c;
    const g = Math.abs(leg), far = k * (Math.sqrt(0.036 * g * g + 0.374) - 0.19 * g), L = lerp(l, Math.max(l, far), 0.9);
    out.p[0] = lerp(out.p[0], T[0] + x * L, w); out.p[1] = lerp(out.p[1], (T[1] + y * L) * m, w); out.p[2] = lerp(out.p[2], T[2] + z * L, w);
  }
  /** The bat as the stroke has it, before the hands have had their say. */
  private path(t: number, out: Pose): Pose {
    const sw = this.swing;
    if (this.mode === 'stroke' && sw) {
      if (this.stage === 3) return this.easeBat(t, out);
      const end = this.end, gone = t - sw.tContact;
      if (end && gone > 0.03) {
        // the ball has left: the hands chase it, the arc opens, and the bat finishes where this batter likes to finish
        const run = smooth(0.03, 0.15, gone), straight = sw.spec.plane === 'vertical', more = (end.through - sw.alphaF) * (1 - Math.exp(-(gone - 0.03) / 0.14)), e = end.reach * run * (0.35 + 0.65 * sw.power);
        swingPoseAt(sw, swingAngle(sw, t) + more, out);
        // The face is held a little open into the off side and closed to leg, so the arc itself runs beside the line of the
        // ball: once that has gone, hands and blade turn on to its line and go out after it.
        const go = Math.atan2(sw.tv[1], sw.tv[0]), line = -sw.aim * DEG * this.m, d = straight ? clamp(Math.atan2(Math.sin(line - go), Math.cos(line - go)), -0.6, 0.6) * smooth(0.02, 0.085, gone) : 0;
        if (d !== 0) {
          const cd = Math.cos(d), sd = Math.sin(d), x = out.p[0] - sw.pivot[0], y = out.p[1] - sw.pivot[1];
          out.p[0] = sw.pivot[0] + x * cd - y * sd; out.p[1] = sw.pivot[1] + x * sd + y * cd; turnZ(out.q, d);
        }
        out.p[0] += Math.cos(go + d) * e; out.p[1] += Math.sin(go + d) * e;
        this.finishBat(end, gone, _w);
        // the wrists hold until the ball is well on its way, and only then fold
        this.out.mix(out, _w, smooth(straight ? 0.075 : 0.05, end.keys[0].at + 0.05, gone), out);
        this.through(sw, end, gone, out);
        // and all the while the forearms roll the blade over
        const over = this.rolls(sw, end); if (over) turnY(out.q, rollOf(over, gone) * this.m);
      } else {
        swingPose(sw, t, out);
        if (dead(sw) && gone > 0.03) {
          // a dead bat: the ball takes it back a little, the hands go on over it, and where he goes it goes with him
          const T = this.T, b = this.body, w = 0.85 * smooth(0.03, 0.26, gone), l = Math.hypot(sw.vin[0], sw.vin[1]) || 1, d = 0.012 * smooth(0.02, 0.06, gone) * smooth(0.2, 0.08, gone) - 0.012 * smooth(0.05, 0.3, gone), lean = 0.16 * smooth(0.04, 0.3, gone);
          out.p[0] += (T[0] - b.X) * w + (sw.vin[0] / l) * d; out.p[1] += (T[1] - b.Y) * this.m * w + (sw.vin[1] / l) * d; out.p[2] += (T[2] - b.Z) * w;
          qRotate(out.q, 0, 1, 0, _y3); qRotate(out.q, 0, 0, 1, _z3);
          for (let i = 0; i < 3; i++) { const y = _y3[i], z = _z3[i]; _y3[i] = y * Math.cos(lean) - z * Math.sin(lean); _z3[i] = z * Math.cos(lean) + y * Math.sin(lean); }
          basisToQuat(_y3, _z3, out.q);
        }
        if (end && gone > 0) this.through(sw, end, gone, out);
        const over = gone > 0 ? this.rolls(sw, end) : undefined; if (over) turnY(out.q, rollOf(over, gone) * this.m);
      }
      // the arc was planned about where the shoulders will be at contact; until they get there it comes along with them
      const w = smooth(sw.tContact - 0.05, sw.tContact - 0.17, t);
      if (w > 0) { const T = this.T, b = this.body; out.p[0] += (T[0] - b.X) * w; out.p[1] += (T[1] - b.Y) * this.m * w; out.p[2] += (T[2] - b.Z) * w; }
      // the hands keep a hand's breadth further out while the shoulder of the bat goes past the back elbow
      if (gone < -0.012 && sw.spec.plane === 'vertical') { const out1 = 0.18 * smooth(-0.15, -0.08, gone) * smooth(-0.005, -0.045, gone), a = this.T[3]; out.p[0] += Math.cos(a) * out1; out.p[1] += Math.sin(a) * out1 * this.m; out.p[2] -= 0.5 * out1; }
      if (gone < -0.05) {
        // up from where it was to the top of the backlift with the turning trunk, then over into the arc
        const F = this.from, W = this.top;
        this.carried(F.g, F.a, F.f, _u); this.carried(W.g, W.a, W.f, _w);
        const up = smooth(0, 1, (t - this.tMode) / Math.max(0.03, this.tTop - this.tMode));
        this.in.mix(_u, _w, up, _u);
        // changed over to the other side, the bat passes in front of his chest and not through his chin
        if (isReverse(sw.kind)) { const far = 0.52 * (1 - 0.8 * this.late) * up * (1 - up), a = this.T[3]; _u.p[0] += Math.cos(a) * far; _u.p[1] += Math.sin(a) * far * this.m; }
        this.down.mix(_u, out, smooth(this.tTop - 0.02 - 0.05 * this.late, sw.tContact - 0.05 + 0.02 * this.late, t), out);
      }
      if (gone < 0) { const over = this.rolls(sw, end); if (over) turnY(out.q, rollOf(over, gone) * this.m); }
      const toe = out.p[2] + qRotate(out.q, 0, 1, 0, _q)[2] * BAT.toe;
      if (toe < 0.025) out.p[2] += 0.025 - toe;
      // the ball decides where the bat is while it is near; before and after that, the arms and the body do
      return this.within(out, Math.max(smooth(-0.004, -0.03, gone), smooth(0.018, 0.055, gone)), t);
    }
    if (this.mode === 'raw') { copyPose(out, this.rawBat); if (t < this.blendTo) { this.carried(this.from.g, this.from.a, this.from.f, _u); this.in.mix(_u, out, smooth(this.tMode, this.blendTo, t), out); } return out; }
    if (this.mode === 'hold') return this.easeBat(t, out);
    if (this.mode === 'guard' || this.mode === 'ready') {
      if (this.mode === 'guard') this.guarded(t, out);
      else { this.waiting(t, this.held, out, 1); const u = smooth(this.tMode, this.blendTo, t); if (u < 1) this.gr.mix(this.guarded(t, _gc), out, u, out); }
      const toe = out.p[2] + qRotate(out.q, 0, 1, 0, _q)[2] * BAT.toe;
      if (toe < 0.02) out.p[2] += 0.02 - toe;
      return this.within(out, 1, t);
    }
    this.carried(this.held.g, this.held.a, this.held.f, out);
    if (this.mode === 'leave' && this.then) { const F = this.then; this.carried(F.g, F.a, F.f, _w); this.down.mix(out, _w, smooth(this.tMode + this.soon, this.tMode + this.soon + (F === REST.flourish ? 0.38 : 0.26), t), out); }
    if (t < this.blendTo) { this.carried(this.from.g, this.from.a, this.from.f, _u); this.in.mix(_u, out, smooth(this.tMode, this.blendTo, t), out); }
    const toe = out.p[2] + qRotate(out.q, 0, 1, 0, _q)[2] * BAT.toe;
    if (toe < 0.03) out.p[2] += 0.03 - toe;
    return this.within(out, 1, t);
  }
  /**
   * Keeps the handle within reach of both arms and the blade out of his head and ribs: `share` of the way, 0 leaves it
   * alone. It goes on from the push it gave a moment ago, so a blade that swings past his head stays on its side of it.
   */
  private within(b: Pose, share: number, t: number): Pose {
    const S = this.shove;
    // (with the ball there the bat is where it has to be, and what drew it in before that is over)
    if (share <= 0) { S[0] = S[1] = S[2] = 0; return b; }
    const since = t - this.shoveT, keep = since >= 0 && since < 0.1 ? Math.exp(-9 * since) : 0;
    const T = this.T, m = this.m, k = this.rig.scale, most = (UARM + FARM) * (this.mode === 'stroke' && this.stage === 2 ? 1.05 : 0.975) * k, both = this.off < 0.02;
    for (let h = 0; h < 2; h++) wristAt(b, h === 0, m, k, WRISTS[h], this.on);
    let x = S[0] * keep, y = S[1] * keep, z = S[2] * keep;
    qRotate(b.q, 0, 1, 0, _q);
    for (let n = 0; n < 14; n++) {
      let moved = 0;
      for (let h = 0; h < (both ? 2 : 1); h++) {
        const W = WRISTS[h], J = this.joints[h], dx = W[0] + x - T[0] - J[0], dy = W[1] + y - T[1] * m - J[1], dz = W[2] + z - T[2] - J[2], d = Math.hypot(dx, dy, dz) || 1, over = d > most ? most - d : d < 0.17 ? 0.17 - d : 0;
        if (over) { x += (dx / d) * over; y += (dy / d) * over; z += (dz / d) * over; moved += Math.abs(over); }
      }
      for (let i = 0; i < 2; i++) {
        // the middle of the head; the nearest part of the back
        const A = i ? this.spine[0] : this.skull, B = i ? this.spine[1] : this.skull, clear = i ? 0.165 * k : 0.19 * k;
        let best = 1e9, ex = 0, ey = 0, ez = 0;
        for (let s = -0.1; s <= BAT.toe; s += 0.083) {
          const px = b.p[0] + x + _q[0] * s, py = b.p[1] + y + _q[1] * s, pz = b.p[2] + z + _q[2] * s, u = i ? clamp01(((px - A[0]) * (B[0] - A[0]) + (py - A[1]) * (B[1] - A[1]) + (pz - A[2]) * (B[2] - A[2])) / (Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]) ** 2 || 1)) : 0;
          const qx = px - A[0] - (B[0] - A[0]) * u, qy = py - A[1] - (B[1] - A[1]) * u, qz = pz - A[2] - (B[2] - A[2]) * u, d = Math.hypot(qx, qy, qz);
          if (d < best) { best = d; ex = qx; ey = qy; ez = qz; }
        }
        if (best < clear) { const f = (clear - best) / (best || 1); x += ex * f; y += ey * f; z += ez * f; moved += clear - best; }
      }
      if (moved < 0.002) break;
    }
    S[0] = x; S[1] = y; S[2] = z; this.shoveT = t;
    b.p[0] += x * share; b.p[1] += y * share; b.p[2] += z * share;
    return b;
  }
  /** Where the follow-through has got to: from one place against the trunk to the next, arriving gently at the last. */
  private finishBat(end: Finish, gone: number, out: Pose): Pose {
    const K = end.keys, k = this.nextKey(K, gone), b = K[k];
    if (k === K.length - 1) { this.ride(k ? K[k - 1] : AHEAD, b, gone - b.at + 0.1); this.carried(_kg, _ka, _kf, out); } else this.carried(b.grip, b.axis, b.face, out);
    if (k > 0) { const a = K[k - 1]; this.carried(a.grip, a.axis, a.face, _u); const u = clamp01((gone - a.at) / (b.at - a.at)); this.keys.mix(_u, out, k === K.length - 1 ? 1 - (1 - u) * (1 - u) * (1 + u * 0.4) : u, out); }
    // held up, the arms tire: the bat sinks a little
    const on = gone - K[K.length - 1].at - 0.05;
    if (on > 0) out.p[2] -= 0.13 * on * on / (on + 0.45);
    return out;
  }
  /** A bat that has been swung does not stop dead: it rides on past its place, comes back a little and settles there. */
  private ride(a: FinishKey, b: FinishKey, x: number): void {
    const o = x > 0 ? 540 * x * x * Math.exp(-14 * x) * Math.cos(7 * x) : 0, A = a.axis, B = b.axis;
    // on along the way it came: about the axis that took the blade from the last place to this one
    let nx = A[1] * B[2] - A[2] * B[1], ny = A[2] * B[0] - A[0] * B[2], nz = A[0] * B[1] - A[1] * B[0];
    const l = Math.max(0.6, Math.hypot(nx, ny, nz)), w = 0.2 * o; nx *= w / l; ny *= w / l; nz *= w / l;
    for (let i = 0; i < 3; i++) _kg[i] = b.grip[i] + (i === 2 ? 0.035 * o : 0) + (a === AHEAD ? 0 : (b.grip[i] - a.grip[i]) * 0.16 * o);
    _ka[0] = B[0] + ny * B[2] - nz * B[1]; _ka[1] = B[1] + nz * B[0] - nx * B[2]; _ka[2] = B[2] + nx * B[1] - ny * B[0];
    const F = b.face; _kf[0] = F[0] + ny * F[2] - nz * F[1]; _kf[1] = F[1] + nz * F[0] - nx * F[2]; _kf[2] = F[2] + nx * F[1] - ny * F[0];
  }
  private nextKey(K: Finish['keys'], gone: number): number { let k = 0; while (k < K.length - 1 && gone > K[k].at) k++; return k; }
  /** How far the bottom hand has let go, 0..1. */
  loose(t: number): number {
    const rest = this.style.lean ? 1 : 0;
    if (this.mode === 'stroke' && this.swing) {
      if (this.stage === 3) return lerp(this.offFrom, rest, smooth(0.35, 0.95, (t - this.tEase) / EASE));
      const end = this.end, gone = t - this.swing.tContact;
      if (!end || gone < 0.05) return 0;
      const K = end.keys, k = this.nextKey(K, gone), from = k ? K[k - 1].off : 0, at = k ? K[k - 1].at : 0.05;
      return lerp(from, K[k].off, smooth(at, K[k].at, gone));
    }
    return this.easy ? Math.max(rest, this.touching(t)) : this.mode === 'hold' ? lerp(this.offFrom, rest, smooth(0.35, 0.95, (t - this.tEase) / EASE)) : this.mode === 'guard' ? Math.max(this.touching(t), this.offFrom * (1 - smooth(this.tMode, this.tMode + 0.3, t))) : this.mode === 'raw' ? 0 : this.offFrom * (1 - smooth(this.tMode, this.tMode + 0.2, t));
  }
  /** Between taking guard and the ball the free hand sees to his kit: how far it is off the bat, one thing after another. */
  private touching(t: number): number {
    const list = this.style.touch;
    if (!list) return 0;
    const s = (t - this.tTouch) / 1.1, i = Math.floor(s), u = s - i;
    if (s < 0 || i >= list.length) return 0;
    this.touched = i;
    return smooth(0, 0.38, u) * smooth(1, 0.62, u);
  }
  private touched = 0; /** how much of the hand was at his kit as he got down */ private kitFrom = 0;
  /** the knees giving and the weight going over as the ball is about to be bowled, and what is left of it */ private readonly was = [0, 0]; private away = 0;
  /** Out of the follow-through: round in front of the body and down. */
  private easeBat(t: number, out: Pose): Pose {
    const u = clamp01((t - this.tEase) / EASE), b = smooth(0.28, 1, u), F = this.from;
    this.carried(F.g, F.a, F.f, out);
    // from over the shoulder it comes round in front of him; from low down it just sinks
    if (F.a[2] > -0.2) this.carried([0.36, 0, -0.16], [0.62, 0.2, 0.62], [-0.62, 0, 0.62], _u); else this.carried([0.34, 0, -0.3], [0.42, 0.06, -0.9], [0.9, 0.1, 0.42], _u);
    this.down.mix(out, _u, smooth(0, 0.6, u), out);
    this.rest1.mix(out, this.restBat, b, out);
    // coming up from low down (a duck, a sweep) the hands lift the toe clear of the ground first
    const toe = out.p[2] + qRotate(out.q, 0, 1, 0, _q)[2] * BAT.toe;
    if (toe < 0.03) out.p[2] += 0.03 - toe;
    return this.within(out, 1 - smooth(0.9, 1, u), t);
  }

  /** Advances the body to time t and solves the skeleton. */
  update(t: number, dt: number): void {
    this.rig.quick = this.mode === 'guard' ? 0.26 : this.mode === 'ready' ? 0.4 : 1;
    this.t = t;
    const sw = this.swing, g = this.go, P = this.pose, m = this.m, k = this.rig.scale;
    for (const c of CHANNELS) g[c].step(t);
    this.feet[0].step(t); this.feet[1].step(t);
    if (this.mode === 'stroke' && sw) this.stroke(sw, t);
    // a ball let go is soon past: he stands up again and looks back at it
    if (this.mode === 'leave' || this.mode === 'duck') {
      if (this.went > t && t > this.tMode + 0.16 && (this.watch[0] < g.x.x - 0.15 || t > this.tMode + 0.75)) this.seenOff(t);
      if (t > this.went + 0.6) this.hold(t);
    }
    // never quite still while he waits: weight from foot to foot, a breath, the knees giving a little; the head hardly moves
    const idle = this.mode === 'guard' || this.mode === 'hold' ? 1 : this.mode === 'ready' ? 0.5 : this.mode === 'stroke' && sw ? smooth(sw.tContact + 0.35, sw.tContact + 0.9, t) : 0, s = this.seed, sway = wander(t * 1.7, s, 1) * 0.013 * idle, dip = (0.5 + 0.5 * wander(t * 1.3, s, 2)) * 0.01 * idle, breath = Math.sin(t * (1.6 + 0.5 * s) + s * 9) * 0.006 * idle;
    // with the bat up his knees give in time with it, and some rock from foot to foot
    let bob = 0, rock = 0;
    if (this.mode === 'guard' && this.tUp < 9e8) { const W = waitOf(this.stance), on = smooth(this.tUp + 0.3, this.tUp + 0.9, t); this.away = on; if (W.pump) { const n = this.pumped(t, W); bob = (W.bob ?? 0) * (0.5 - 0.5 * n) * on; rock = (W.rock ?? 0) * n * on; } this.was[0] = bob; this.was[1] = rock; }
    else if (this.away > 0) { this.away = this.mode === 'ready' ? 1 - smooth(this.tMode, this.tMode + 0.25, t) : 0; bob = this.was[0] * this.away; rock = this.was[1] * this.away; }
    // (the shoulders stay where they are while the hips sway under them)
    this.compose(P, g.x.x + sway + rock, g.y.x + wander(t * 1.1, s, 3) * 0.007 * idle, g.z.x - dip - bob, g.yaw.x, g.twist.x + sway * 0.8, g.lean.x + breath, g.side.x - sway * 1.3, g.hinge.x);
    P.time = t; P.level = 0.9; P.gaze = true; this.sees(t); P.gx = this.eye[0]; P.gy = this.eye[1]; P.gz = this.eye[2];
    P.look = true; this.follow(P, dt);
    // waiting, his knees sit a little inside his feet
    const tuck = this.mode === 'guard' || this.mode === 'ready' ? 1 : 0; this.tuck += (tuck - this.tuck) * (dt > 0 && dt < 0.1 ? 1 - Math.exp(-7 * dt) : 1);
    let need = 0, held = 0;
    for (let i = 0; i < 2; i++) {
      const st = this.feet[i], u = st.u, F = P.feet[(i === 0) === (m > 0) ? 0 : 1], lift = st.z, heel = i === 1 && this.mode === 'guard' ? 0.1 * Math.max(0, sway * 70) : 0;
      // the front foot is the left one of a right-hander
      setFoot(F, st.x.x, st.y.x * m, st.h.x * m, lift, st.p.x + heel + st.droop + (lift < 0.02 ? this.heels[F === P.feet[1] ? 1 : 0] : 0), lift < 0.02, st.k.x); turnKnee(P, F === P.feet[1] ? 1 : 0, (st.o.x + (i ? 0.2 : -0.2) * this.tuck) * m);
      const lack = shortfall(P, F === P.feet[1] ? 1 : 0, k);
      if (F.planted) held = Math.max(held, lack);
      need = Math.max(need, lack * (F.planted ? 1 : Math.max(smooth(0.5, 0.95, u), 1 - smooth(0, 0.3, u))));
    }
    // the hips are already on their way down while a long stride is in the air, and come up again in their own time
    // (he knows where he is stepping: what the legs will need in a moment he begins to give now)
    for (const d of SOON) need = Math.max(need, this.short(t + d));
    if (!(dt > 0 && dt < 0.1)) { this.sag = need; this.sagV = 0; }
    else {
      const y = need > this.sag ? 26 : 13, j = this.sag - need, was = this.sagV, q = was + j * y, v = (was - q * y * dt) * Math.exp(-y * dt);
      this.sagV = clamp(clamp(v, was - 55 * dt, was + 55 * dt), -2.2, 2.6); this.sag = Math.max(0, this.sag + this.sagV * dt);
    }
    // and never higher than the leg he stands on lets them be
    // (a foot come down out of reach pulls him down to it quickly, not at once)
    if (held > this.sag) { const to = dt > 0 && dt < 0.1 ? Math.min(held, this.sag + 4.2 * dt) : held; if (dt > 0) this.sagV = Math.max(this.sagV, Math.min(2.6, (to - this.sag) / dt)); this.sag = to; }
    P.pz -= this.sag;
    // where that puts the shoulders: the bat is held against them
    this.shoulders(P, _p); const T = this.T; T[0] = _p[0]; T[1] = _p[1] * m; T[2] = _p[2]; T[3] = g.yaw.x + g.twist.x;
    for (let i = 0; i < 2; i++) { const J = this.joints[i], S = (i === 0) === (m > 0) ? _a : _b; for (let c = 0; c < 3; c++) J[c] = S[c] - _p[c]; }
    this.off = this.loose(t);
    this.path(t, this.bat);
    this.hands(P, t, dt);
    // bat on ball: there the hands have to be, and what the plan did not foresee the body makes up for
    const from = sw !== null && this.mode === 'stroke' ? Math.abs(t - sw.tContact) : 9;
    P.rush = this.mode === 'raw' || from < 0.17; P.stretch = this.mode === 'raw' ? 0.3 : 0.3 * smooth(0.02, 0.006, from);
    solveRig(P, this.rig); this.ankles(dt);
    // away from the ball it is the other way round: the bat goes where the top hand can take it
    const h = fistAt(this.rig, m > 0 ? 0 : 1, _p), a = qRotate(this.bat.q, 0, 1, 0, _q), near = Math.max(this.apart(t), smooth(0.004, 0.018, from));
    for (let i = 0; i < 3; i++) { this.drawn[i] = near > 0 ? h[i] - this.wanted[i] - a[i] * this.on.top : 0; this.bat.p[i] = lerp(this.bat.p[i], this.wanted[i] + this.drawn[i], near); }
    this.solve(dt);
    // the bat stays where it is in the hand when he lets go with the other one
    this.rig.tilt = 0; this.rig.held = m > 0 ? this.on.bottom : this.on.top; this.rig.heldT = t;
  }

  /** how far the heels are lifted, left and right, because the shin leans further than an ankle bends */ private readonly heels = [0, 0];
  private ankles(dt: number): void {
    for (let i = 0; i < 2; i++) {
      jointAt(this.rig, i ? B.SHIN_R : B.SHIN_L, _p); jointAt(this.rig, i ? B.FOOT_R : B.FOOT_L, _q); boneDir(this.rig, i ? B.FOOT_R : B.FOOT_L, 0, 0, -1, _v);
      const x = _q[0] - _p[0], y = _q[1] - _p[1], z = _q[2] - _p[2], bent = Math.asin(clamp(-(x * _v[0] + y * _v[1] + z * _v[2]) / (Math.hypot(x, y, z) || 1), -1, 1));
      const own = this.feet[(i === 0) === (this.m > 0) ? 0 : 1].p.x, to = clamp(this.heels[i] + bent - ANKLE, 0, Math.max(0, 1.25 - own)); this.heels[i] = dt > 0 && dt < 0.1 ? this.heels[i] + (to - this.heels[i]) * (1 - Math.exp(-22 * dt)) : to;
    }
  }

  /** By how much the legs will be too short at `t`, a moment from now, for feet that are on the ground then. */
  private short(t: number): number {
    const g = this.go, P = this.trialPose, m = this.m, k = this.rig.scale;
    let most = 0;
    this.compose(P, g.x.at(t), g.y.at(t), g.z.at(t), g.yaw.at(t), g.twist.at(t), g.lean.at(t), g.side.at(t), g.hinge.at(t));
    for (let i = 0; i < 2; i++) {
      const st = this.feet[i], j = (i === 0) === (m > 0) ? 0 : 1;
      if (!st.down(t)) continue;
      setFoot(P.feet[j], st.x.at(t), st.y.at(t) * m, st.h.at(t) * m, 0, st.p.at(t), true, st.k.at(t));
      most = Math.max(most, shortfall(P, j, k));
    }
    return most;
  }

  private lunged = false; /** the finish has been reached and he begins to come out of it */ private eased = false;
  /** From one shape of the stroke to the next: wound up, through the ball, finished, and out of it. */
  private stroke(sw: Swing, t: number): void {
    const tc = sw.tContact, end = this.end, last = end ? end.keys[end.keys.length - 1].at : dead(sw) ? 0.46 : 0.25;
    if (this.stage === 0 && t >= this.tTop) {
      this.stage = 1;
      // the hips are round a little before the bat, the rest arrives with it
      this.send(this.to, tc, this.unwind);
    }
    if (this.stage < 2 && t >= tc) {
      // through it: hips and shoulders come round and up, the weight goes on to the front foot and the back leg follows
      this.stage = 2;
      this.after(sw, end, t, tc + (dead(sw) ? 0.34 : clamp(last + 0.05, 0.26, 0.44))); this.lunged = this.eased = false;
    } else if (this.stage === 2 && !this.lunged && t > tc + 0.028) {
      // following the bat through the ball has drawn him forward: he goes on from there instead of falling back
      this.lunged = true; pulled(this.rig, this.pose.yaw, _n); this.go.x.shift(_n[0]); this.go.y.shift(_n[1] * this.m); this.go.z.shift(_n[2]); this.rig.drawn.fill(0);
    } else if (this.stage === 2 && !this.eased && t > tc + last + 0.04) {
      // nobody freezes there: the trunk goes on coming up while he watches the ball go, and the back foot is drawn after him
      this.eased = true; const g = this.go, r = this.feet[1], f = this.feet[0], t1 = t + 0.55, k = this.rig.scale;
      if (!this.low) {
        g.lean.go(g.lean.to * 0.6, t1); g.yaw.go(g.yaw.to + 0.08, t1); g.z.go(g.z.to + 0.04 * k, t1);
        const far = f.x1 - r.x1;
        if (dead(sw) && sw.frontFoot) { g.x.go(g.x.to + 0.03 * k, t1); g.z.go(g.z.to + 0.03 * k, t1); }
        // the weight goes on over the front foot, and the back one is dragged up after it on its toe
        if (sw.frontFoot && far > 0.55) { const d = (0.35 + 0.35 * sw.power) * (far - 0.42); r.to(r.x1 + d, r.y1 + 0.02, r.h1, 0.5, t + 0.02, t + 0.46, 0, 0.45); g.x.go(Math.max(g.x.to, f.x1 - 0.19 * k), t1); }
      } else g.lean.go(g.lean.to * 0.85, t1);
    } else if (this.stage === 2 && t > tc + (end ? last + end.hold * (0.7 + 0.6 * this.seed) : sw.spec.soft < 0.6 ? 1.05 + 0.5 * this.seed : 0.42)) {
      // and out of it again, standing up to watch where it went
      this.offFrom = this.loose(t); this.against(this.bat, this.from); this.stage = 3; this.tEase = t; this.settle(t);
    }
  }

  /** where his hands are on the handle */ private get on(): Hands { return this.style.hands ?? TEXTBOOK; }
  /** the two arms on it */ private readonly arms = new Arms();
  /** how ill at ease the worse arm is now: 1 is an effort, 4 and more is not a thing arms do */ strain = 0;
  /** the swing was worked out beforehand, blade and elbows */ private known = false;
  /** what they are told about this moment */ private readonly q: Hold2 = { p: [0, 0, 0], toe: [0, 0, 1], face: [1, 0, 0], off: [0, -1, 0], at: [-0.08, 0.018], home: [0, 0], wait: false, joints: [[0, 0, 0], [0, 0, 0]], poles: [_pf, _pb], low: this.spine[0], high: this.spine[1], turn: 0, chest: [[0, 0, 0], [0, 0, 1], [1, 0, 0]], loose: 0, sure: 1, told: 0, own: 1, long: 0, m: 1, k: 1 };
  /**
   * The hands stay where he put them on the handle. The elbows go where that leaves wrists and forearms at ease, and with
   * no ball near (`free` 1) the hands turn the blade as they come round, as anybody's do.
   */
  private holdBat(P: BodyPose, free: number, dt: number): void {
    const { q, on, m, bat, frame } = this, top = m > 0 ? 0 : 1, dress = (): void => { qRotate(bat.q, 0, 1, 0, q.toe); qRotate(bat.q, 0, 0, 1, q.face); qRotate(bat.q, m, 0, 0, q.off); for (let i = 0; i < 3; i++) q.p[i] = bat.p[i]; };
    q.at[0] = on.top; q.at[1] = on.bottom; const over = this.turned(this.t); q.home[0] = on.topTurn + over; q.home[1] = on.bottomTurn + over; q.turn = this.T[3] * m; q.loose = this.off; q.wait = this.mode === 'guard' || this.mode === 'ready'; q.m = m; q.k = this.rig.scale;
    const sw = this.swing, gone = sw && this.mode === 'stroke' ? this.t - sw.tContact : -1;
    q.long = sw && gone > 0 && this.stage < 3 && sw.spec.soft > 0.9 ? (this.end?.long ?? 1) * smooth(0.45, 0.85, sw.power) * smooth(0, 0.04, gone) * smooth(0.24, 0.13, gone) : 0;
    // a dead bat is held there, its face to the bowler, until he has seen where the ball went
    q.still = sw && this.mode === 'stroke' && this.stage < 3 && sw.spec.soft < 0.6 && gone > 0 ? 1 : 0;
    // (nor is there any hurry while he waits)
    q.pace = (this.mode === 'stroke' && this.stage === 3) || this.mode === 'guard' || this.mode === 'ready' ? 0.32 : 1;
    // once the bat is on its way down it goes where it is swung; by the end of the follow-through it is his again
    q.own = sw && this.mode === 'stroke' && this.stage > 0 && this.stage < 3 ? (gone < 0 ? lerp(1, 0.22, smooth(this.tTop - 0.05, sw.tContact - 0.1, this.t)) : lerp(0.22, q.still ? 0.22 : 0.6, smooth(0.12, 0.4, gone))) : 1;
    q.sure = gone > 0 && this.stage < 3 ? (this.known ? 1 : 1 - 0.95 * smooth(0, 0.05, gone)) : this.stage === 1 && sw ? 0.5 : 1;
    boneDir(frame, B.SPINE2, 1, 0, 0, q.chest[0]); boneDir(frame, B.SPINE2, 0, 1, 0, q.chest[1]); boneDir(frame, B.SPINE2, 0, 0, -1, q.chest[2]);
    // the shoulders go with the hands, as these were led a moment ago
    copyPose(_ledBat, bat); this.led(_ledBat, free);
    for (let h = 0; h < 2; h++) { wristAt(_ledBat, h === 0, m, q.k, _p, on); shoulderFor(frame, (h ? 1 - top : top) as 0 | 1, _p[0], _p[1], _p[2], q.joints[h]); }
    const by = this.fitted; by[0] = by[1] = by[2] = 0;
    // No arm is longer than it is, or folds up into nothing: away from the ball the bat goes where both of them can take it.
    const fit = (told: boolean): void => {
      for (let n = 0; n < 3; n++) {
        let moved = 0;
        for (let h = 0; h < 2; h++) {
          const J = q.joints[h];
          if (told) { wristAt(_ledBat, h === 0, m, q.k, _p, on); for (let i = 0; i < 3; i++) _p[i] += by[i]; } else shoulderFor(frame, (h ? 1 - top : top) as 0 | 1, ...this.arms.wrist(q, h, _p), J);
          const dx = _p[0] - J[0], dy = _p[1] - J[1], dz = _p[2] - J[2], d = Math.hypot(dx, dy, dz) || 1, most = (UARM + FARM) * 0.99 * q.k, least = 0.185 * q.k, go = ((d > most ? most - d : d < least ? least - d : 0) / d) * free * (h ? 1 - q.loose : 1);
          if (go !== 0) { by[0] += dx * go; by[1] += dy * go; by[2] += dz * go; if (!told) { q.p[0] = bat.p[0] += dx * go; q.p[1] = bat.p[1] += dy * go; q.p[2] = bat.p[2] += dz * go; } moved += Math.abs(go * d); }
        }
        if (moved < 0.002) break;
      }
      if (told) for (let i = 0; i < 3; i++) bat.p[i] += by[i];
    };
    if (free > 0) fit(true);
    dress(); this.strain = this.arms.solve(q, free, this.settled ? dt : 0);
    if (free > 0) { this.led(bat, free); dress(); fit(false); }
    for (let i = 0; i < 3; i++) this.wanted[i] = bat.p[i] - by[i];
    for (let h = 0; h < 2; h++) {
      const A = P.arms[h ? 1 - top : top], S = this.arms.s[h], at = q.at[h];
      reachArm(A, q.p[0] + q.toe[0] * at, q.p[1] + q.toe[1] * at, q.p[2] + q.toe[2] * at, S.pole[0], S.pole[1], S.pole[2], 0.92); A.fixed = true;
      this.arms.hand(q, h, _f, _m); orientHand(A, _f[0], _f[1], _f[2], _m[0], _m[1], _m[2]);
    }
  }
  /** how far the bat is turned over in the hands for a stroke played the other way about */ static readonly REGRIP: Partial<Record<StrokeKind, number>> = { reversesweep: 1.6, switchhit: 2.6, reverseramp: -2.6, scoop: -1.75 };
  /** Played the other way about, the bat is turned over in the hands before it is swung; how far, rad. */
  private turned(t: number): number {
    const sw = this.swing, most = sw && this.mode === 'stroke' ? BatterBody.REGRIP[sw.kind] : undefined;
    return most ? most * smooth(this.tMode + 0.02, this.tTop + 0.04, t) * (this.stage === 3 ? smooth(this.tEase + 0.45, this.tEase + 0.05, t) : 1) : 0;
  }
  /** Hands on the bat: both, or the top one alone while the other goes to where a free arm goes. */
  private hands(P: BodyPose, t: number, dt: number): void {
    const sw = this.swing, T = this.T, m = this.m, stroke = this.mode === 'stroke' && sw !== null, turn = T[3], E = this.elbows, c = Math.cos(turn), s = Math.sin(turn);
    // the elbows go to where this part of the movement wants them, in their own time
    const H: { ef: Local; eb: Local } = stroke ? (this.stage === 3 ? REST.easy : t < this.tTop ? this.top : t < sw.tContact - 0.06 ? DOWN : t < sw.tContact + 0.05 || !this.end ? this.shape.elbows : this.end) : this.mode === 'hold' ? REST.easy : this.mode === 'raw' ? REST.play : this.held;
    const q = this.settled && dt > 0 && dt < 0.12 ? 1 - Math.exp(-(stroke && this.stage < 3 ? 20 : 11) * dt) : 1;
    const way = stroke && this.stage > 0 && this.stage < 3 ? this.rolls(sw, this.end) : undefined, since = way ? t - sw!.tContact : 0, by = way ? smooth(-0.17, -0.1, since) : 0;
    for (let i = 0; i < 3; i++) { E[0][i] += (H.ef[i] - E[0][i]) * q; E[1][i] += (H.eb[i] - E[1][i]) * q; }
    if (way && by > 0) for (const h of [0, 1] as const) { elbowOf(way, h, t - sw!.tContact, _e); for (let i = 0; i < 3; i++) E[h][i] = lerp(E[h][i], _e[i], by); }
    // (when the swing is over the elbows hang as they like)
    this.q.told = by * smooth(0.38, 0.2, since); this.known = by > 0;
    for (let i = 0; i < 2; i++) { const e = E[i], o = i ? _pb : _pf; o[0] = e[0] * c - e[1] * s; o[1] = (e[0] * s + e[1] * c) * m; o[2] = e[2]; }
    this.holdBat(P, this.free(t), dt);
    const off = this.off;
    if (off < 0.001) return;
    const A = P.arms[m > 0 ? 1 : 0], k = this.rig.scale, easy = this.mode === 'hold' || this.mode === 'guard' || (stroke && this.stage === 3) ? 1 : 0;
    // standing easy it goes to the hip; out of a flourish it swings out to the side
    const f = (easy ? 0.1 : 0.2) * k, l = (easy ? -0.235 : -0.46) * k, u = (easy ? -0.42 : -0.3) * k;
    let x = T[0] + f * c - l * s, y = (T[1] + f * s + l * c) * m, z = T[2] + u;
    const kit = this.easy ? this.touching(t) : this.mode === 'guard' ? Math.max(this.touching(t), this.kitFrom * (1 - smooth(this.tMode, this.tMode + 0.3, t))) : 0, to = kit > 0 ? this.style.touch?.[this.touched] : undefined;
    if (to) {
      // his own pad, thigh guard or the grille of the helmet, as they are now
      const front = m > 0;
      if (to === 'helmet') jointAt(this.rig, B.HEAD, _n, 0.02, 0.03, -0.18); else jointAt(this.rig, front ? B.SHIN_L : B.SHIN_R, _n, 0, to === 'pad' ? 0 : 0.22, -0.13);
      // (from the hip, where a hand hangs that has nothing to do)
      const w = off > 0 ? kit / off : 0; x = lerp(x, _n[0], w); y = lerp(y, _n[1], w); z = lerp(z, _n[2], w);
    }
    // (between the bat and his helmet it goes round in front of the chest)
    const g = to === 'helmet' && off > 0 ? kit / off : 0, out = 0.26 * k * g * Math.sin(Math.PI * off);
    A.x = lerp(A.x, x, off) + out * c; A.y = lerp(A.y, y, off) + out * s * m; A.z = lerp(A.z, z, off); A.set = 1 - off; A.held = A.set > 0.01; A.fixed = off < 0.02; A.grip = lerp(0.92, 0.3, off);
    // the elbow of a hand on the hip points out and back
    // (and that of a hand at his helmet out to the side of it, or the arm would have to turn over on its way there)
    const pf = lerp(-0.5, 0.35, g), pl = lerp(-0.7, -0.85, g), pz = lerp(-0.45, -0.5, g);
    A.px = lerp(A.px, pf * c - pl * s, off); A.py = lerp(A.py, (pf * s + pl * c) * m, off); A.pz = lerp(A.pz, pz, off);
  }

  /** The body once the ball has gone: round, up and over the front foot, and what the legs do about it: a dragged toe, a pivot, a leg swung round, both heels off the ground. */
  private after(sw: Swing, end: Finish | null, t: number, t1: number): void {
    const b = this.to, [f, r] = this.feet, p = sw.power, sp = this.shape, k = this.rig.scale, low = this.low, full = sw.frontFoot && sw.spec.crouch < 0.5 && !low, legs: Legs = end?.legs ?? 'stay', q = 0.35 + 0.65 * p;
    const S = { ...b };
    if (end) {
      S.yaw = b.yaw + end.turn * 0.5; S.twist = b.twist + end.turn * 0.5; S.lean = low ? lerp(b.lean, end.lean + 0.25, 0.5 * q) : lerp(b.lean, end.lean, q); S.side = lerp(b.side, end.side, q); S.z = b.z + (low ? 0.02 : end.rise * q);
    }
    const own = this.style.manner;
    if (own && end) { const w = p * (sw.spec.soft < 0.7 ? 0 : 1); S.yaw += (own.turn ?? 0) * 0.5 * w; S.twist += (own.turn ?? 0) * 0.5 * w; S.side -= (own.fall ?? 0) * w; S.lean -= (own.fall ?? 0) * 0.5 * w; }
    let fx = f.x1, fy = f.y1, rx = r.x1, ry = r.y1, over = full ? lerp(sp.w, end?.over ?? sp.w + 0.05, q) : sp.w;
    // Across the line he has sat down on the back leg to hit it, and comes up out of it as the hips spin on the ball of that
    // foot. The front leg has nothing to stand on for: it is picked up with the knee and carried round to leg by the hips.
    if (sw.kind !== 'jab' && sp.feet === 'open' && legs !== 'swivel' && legs !== 'toes' && legs !== 'flamingo' && legs !== 'open') {
      S.z = Math.max(S.z, 0.9 * k); r.to(rx + 0.03, ry, r.h1 + 0.7, 0.3, t, t + 0.36, 0, 0.1); over = 0.4;
      const X = fx - 0.05, Y = fy + 0.2 * q, h = f.h1 + 0.55; f.fly([lerp(fx, X, 0.4), lerp(fy, Y, 0.45), 0.14 + 0.1 * q, h - 0.2, 0.55, 0.1, t + 0.15], [X, Y, 0, h, 0.12, 0, t + 0.42]); fx = X; fy = Y;
    } else if (legs === 'swivel' || legs === 'flamingo') {
      // the whole way: knee up to the hip in front of him, the shin folded back as he comes round, and down again wide to leg;
      // or, with nothing in the world to hurry for, held there, up on one leg
      const hold = legs === 'flamingo', u = 0.55 + 0.45 * q, h = f.h1, X = rx + 0.1 * k, Y = ry + 0.62 * k * u;
      over = 0.1; S.z = Math.max(S.z, 0.925 * k); S.x = rx + 0.06; S.y = ry + 0.06;
      r.to(rx, ry, r.h1 + 1.15 * u, 0.34, t - 0.02, t + 0.42, 0, 0.1);
      const up: Via = [rx + 0.4 * k, ry + 0.26 * k, 0.3 * k * u, h + 0.35, 0.6, 0.25, t + 0.14], round: Via = [rx + 0.16 * k, ry + 0.44 * k, 0.5 * k * u, h + 0.8, 0.95, 0.2, t + 0.33];
      if (hold) f.fly(up, round, [rx + 0.14 * k, ry + 0.42 * k, 0.44 * k * u, h + 0.9, 0.9, 0.2, t + 0.62], [X + 0.1, Y - 0.12, 0, h + 0.75, 0.1, 0, t + 0.98]);
      else f.fly(up, round, [X, Y, 0, h + 0.95, 0.06, 0, t + 0.68]);
      fx = X; fy = Y;
    } else if (legs === 'open') {
      // front leg braced, hips all the way round over it, the back foot turned up on its toe
      over = 0.4; r.to(rx + 0.05, ry - 0.02, r.h1 + 0.85, 0.85, t + 0.01, t + 0.32, 0, 0.1); f.to(fx, fy + 0.03, f.h1 + 0.5, 0.05, t + 0.02, t + 0.3, 0, 0.1); S.z += 0.02 * k;
    } else if (legs === 'fall') {
      over = 0.5; r.to(rx + 0.04, ry + 0.06, r.h1 + 0.4, 0.5, t + 0.02, t + 0.3, 0, 0.3); f.to(fx + 0.04, fy + 0.2, f.h1 + 0.45, 0, t + 0.12, t + 0.42);
    } else if (legs === 'knee' && full && sw.C[2] < 0.7) {
      // over the bent front knee, the back one down to the turf and the toe turned under
      const drop = clamp(b.z - 0.62 * k, 0, 0.16) * q; S.z = b.z - drop; S.lean = lerp(b.lean, end?.lean ?? 0.3, 0.6 * q); r.to(rx - 0.03, ry + 0.02, r.h1 + 0.1, 1.05, t + 0.01, t + 0.3, -0.7, 0); over = 0.6;
    } else if (legs === 'knee' && low && sp.feet === 'lunge') {
      // already down there with the ball: the back knee goes on to the turf under him and he stays on it, chest up, the front shin upright
      S.z = Math.max(0.5 * k, b.z - 0.28 * k * q); S.x = b.x - 0.02 * k; S.lean = lerp(b.lean, end?.lean ?? 0.3, 0.5 * q); r.to(rx - 0.06 * k, ry, r.h1 + 0.1, 1.2, t + 0.01, t + 0.26, -0.8, 0);
    } else if (legs === 'toes') { r.to(rx, ry, r.h1 + 0.25, 0.7, t, t + 0.2, 0, 0.1); f.to(fx + 0.02, fy, f.h1 + 0.2, 0.45, t, t + 0.22, 0, 0.2); }
    else if (legs === 'through' && full) { rx = fx + 0.2; ry = fy + 0.26; r.to(rx, ry, -0.7, 0, t + 0.1, t + 0.52); over = 0.35; }
    else if (legs === 'cross' && full) { rx += 0.06; ry += 0.02; S.z += 0.05 * k; r.to(rx, ry, r.h1 + 0.5, 0.55, t + 0.02, t + 0.36, 0, 0.3); }
    else if (full) { if (legs === 'drag') { rx += 0.16 * p; r.to(rx, ry - 0.02, r.h1 + 0.28, 0.95, t + 0.02, t + 0.4, 0, 0.25); } else r.to(rx, ry, r.h1 + 0.1, r.p1 + 0.2 * p, t, t + 0.25, 0, 0); }
    if (dead(sw) && !end) {
      // Not a pose but the middle of a movement. The weight goes on over the bent front knee, which gives a little more, the
      // back foot is drawn up after it on its toe, the head stays over the ball; or, off the back foot, he comes down off
      // his toes again and folds over it as it drops at his feet.
      if (sp.feet === 'stride' && sw.frontFoot) {
        const far = clamp(fx - rx - 0.6 * k, 0, 0.3);
        r.to(rx + 0.07 + 0.35 * far, ry + 0.01, r.h1 + 0.22, Math.min(1.05, r.p1 + 0.22), t + 0.015, t + 0.34, -0.06, 0.12); f.to(fx, fy, f.h1 + 0.06, 0, t, t + 0.3, 0, 0);
        S.x = Math.min(b.x + 0.06 * k, fx - 0.2 * k); S.y = lerp(b.y, fy, 0.12); S.z = b.z - 0.012 * k; S.yaw = b.yaw + 0.12; S.twist = b.twist - 0.04; S.lean = b.lean + 0.05; S.side = b.side + 0.015;
      } else {
        r.to(rx, ry, r.h1 + 0.08, 0.04, t + 0.05, t + 0.32, 0, 0); f.to(fx + 0.03, fy + 0.02, f.h1 + 0.12, 0.05, t + 0.1, t + 0.36, 0, 0.1);
        S.x = b.x + 0.04 * k; S.z = b.z - 0.05 * k; S.yaw = b.yaw + 0.12; S.lean = b.lean + 0.13; S.twist = b.twist + 0.02;
      }
      this.send(S, t1); return;
    }
    // down on one knee the front foot turns out on its heel after the hips
    if (low && end && sp.feet === 'kneel' && legs !== 'knee') f.to(fx, fy + 0.03 * q, f.h1 + 0.45 * q * Math.sign(sp.open || 1), 0, t + 0.02, t + 0.34, 0, 0);
    // no hip turns out further than a hip does: the back foot comes round after it on its toe
    const lag = S.yaw - r.h1 - 0.72; if (lag > 0 && !isReverse(sw.kind)) r.turn(lag, low ? 0 : 0.35, t + 0.3);
    if (!low) {
      const x = lerp(rx, fx, over), y = lerp(ry, fy, over) + (!S1.has(sp.feet) ? 0 : legs === 'toes' ? -0.04 : 0.06);
      if (sp.feet === 'cut') S.z += 0.035 * k;
      // the hips keep to the line they were moving along: to where the weight belongs, not to the middle of anything
      S.x = full ? Math.max(b.x + 0.02 * k, x) : lerp(b.x, x, sp.feet === 'open' ? 1 : 0.5); S.y = lerp(b.y, y + 0.03, full ? 0.6 : sp.feet === 'open' ? 0.85 : 0.4);
    }
    this.send(S, t1);
  }

  /** What he looks at: the ball, or the bowler, and before that where the fielders are, and his own guard as he gets down to it. */
  private sees(t: number): void {
    const e = this.eye, w = this.watch; e[0] = w[0]; e[1] = w[1]; e[2] = w[2];
    if (this.easy) {
      // round the field, a second or so for each: first to leg, then square on the off side, then back to the bowler
      const u = (t - this.tTouch + 0.4) / 0.85 + this.seed, i = Math.floor(u), at = (n: number): number => (n % 3 === 0 ? 0.9 : n % 3 === 1 ? -0.75 - 0.4 * hash(n + this.seed) : -0.1), a = lerp(at(i), at(i + 1), smooth(0.62, 1, u - i)), X = this.go.x.x, Y = this.go.y.x;
      e[0] = X + 25 * Math.cos(a); e[1] = (Y + 25 * Math.sin(a)) * this.m; e[2] = 1.1;
    } else if (this.mode === 'guard' && this.tTouch > 9e8) {
      const d = smooth(0.1, 0.4, t - this.tMode) * smooth(1.35, 0.95, t - this.tMode);
      if (d > 0) { const f = this.feet[0]; e[0] = lerp(e[0], f.x.x + 0.35, d); e[1] = lerp(e[1], (f.y.x - 0.35) * this.m, d); e[2] = lerp(e[2], 0, d); }
    }
  }
  private readonly eye: Vec3 = [18, 0, 2];
  /** The eyes go straight to the ball; the head turns after them as fast as a neck can, also when the ball flies past him. */
  private follow(P: BodyPose, dt: number): void {
    const f = this.facing, v = this.facingV, r = this.rig;
    // (from where the head sits on the shoulders, not from the head itself, or the two would chase each other)
    jointAt(r, B.SPINE2, _p, 0, 0.337, -0.23);
    // folded up under a bouncer he lets it go over him, and does not wring his neck after it
    if (this.mode === 'duck' && this.watch[0] < _p[0] + 0.7) v[0] = v[1] = 0;
    else {
      const x = this.eye[0] - _p[0], y = this.eye[1] - _p[1], z = this.eye[2] - _p[2];
      // looking down at the ball is done with the eyes as much as with the neck
      const h = Math.hypot(x, y) || 1e-3, down = Math.atan2(-z, h), nod = Math.min(1.2, down > 0.35 ? 0.35 + (down - 0.35) * 0.55 : down), first = !(dt > 0 && dt < 0.12) || this.blind;
      this.blind = false;
      // what lies at his feet is in no direction: he goes on facing the way he does
      const turn = [Math.atan2(y, x), nod], sure = [smooth(0.08, 0.5, h), 1];
      for (let i = 0; i < 2; i++) {
        const off = i ? f[1] - turn[1] : wrapAngle(f[0] - turn[0]);
        if (first) { f[i] = turn[i]; v[i] = 0; continue; }
        const w = 30 * sure[i], q = v[i] + off * w, go = clamp((v[i] - q * w * dt) * Math.exp(-w * dt), -NECK, NECK);
        v[i] = clamp(go, v[i] - WHIPS * dt, v[i] + WHIPS * dt); f[i] += v[i] * dt;
      }
    }
    const c = Math.cos(f[1]) * 8;
    P.lx = _p[0] + Math.cos(f[0]) * c; P.ly = _p[1] + Math.sin(f[0]) * c; P.lz = _p[2] - Math.sin(f[1]) * 8;
  }

  /** The trunk of a pose from the numbers that describe it: some of the lean is in the hips, the rest in the back. */
  private compose(P: BodyPose, x: number, y: number, z: number, yaw: number, twist: number, lean: number, side: number, hinge: number): void {
    const m = this.m, back = (1 - hinge) / 0.55;
    P.yaw = yaw * m; P.px = x; P.py = y * m; P.pz = Math.min(z, 1.05 * this.rig.scale);
    P.hipYaw = 0; P.hipLean = lean * hinge; P.hipBend = -side * 0.55 * m; P.chestYaw = twist * m; P.chestLean = lean * back; P.chestBend = -side * 0.82 * m;
  }

  /** Ends of the axis of one of the first five shapes: front pad, back pad, front thigh, back thigh, trunk. */
  private axis(i: number, r: Rig, a: Vec3, b: Vec3): void {
    const front = this.m > 0, left = i % 2 === 0 ? front : !front;
    let ea = 0.02, eb = 0.24;
    if (i < 2) { jointAt(r, left ? B.FOOT_L : B.FOOT_R, a); jointAt(r, left ? B.SHIN_L : B.SHIN_R, b); }          // pads reach above the knee
    else if (i < 4) { jointAt(r, left ? B.SHIN_L : B.SHIN_R, a); jointAt(r, left ? B.THIGH_L : B.THIGH_R, b); ea = -0.3; eb = -0.05; }
    else { jointAt(r, B.HIPS, a); jointAt(r, B.SPINE2, b); ea = -0.1; eb = 0.16; }
    for (let k = 0; k < 3; k++) { const d = b[k] - a[k]; a[k] -= d * ea; b[k] += d * eb; }
  }

  /** The solid shapes of pads, body, helmet, gloves and forearms follow the solved skeleton. */
  private solve(dt: number): void {
    const r = this.rig, front = this.m > 0 ? 0 : 1, back = 1 - front, h = Math.max(dt, 1e-3);
    for (let i = 0; i < 5; i++) {
      const c = this.parts[i].shape;
      this.axis(i, r, _a, _b);
      c.vx = clamp((_a[0] - c.ax) / h, -30, 30); c.vy = clamp((_a[1] - c.ay) / h, -30, 30); c.vz = clamp((_a[2] - c.az) / h, -30, 30);
      c.ax = _a[0]; c.ay = _a[1]; c.az = _a[2]; c.bx = _b[0]; c.by = _b[1]; c.bz = _b[2];
    }
    jointAt(r, B.HEAD, this.skull, 0, 0.07, -0.03); jointAt(r, B.HIPS, this.spine[0]); jointAt(r, B.SPINE2, this.spine[1]);
    const hel = this.parts[5].shape;
    jointAt(r, B.HEAD, _a, 0, 0.055, -0.035);
    hel.ax = hel.bx = _a[0]; hel.ay = hel.by = _a[1]; hel.az = _a[2]; hel.bz = _a[2] + 0.04;
    for (let i = 0; i < 2; i++) {
      const sd = (i === 0 ? front : back) as 0 | 1, g = this.parts[6 + i].shape;
      fistAt(r, sd, _a);
      g.vx = clamp((_a[0] - g.ax) / h, -30, 30); g.vy = clamp((_a[1] - g.ay) / h, -30, 30); g.vz = clamp((_a[2] - g.az) / h, -30, 30);
      g.ax = g.bx = _a[0]; g.ay = g.by = _a[1]; g.az = _a[2] - 0.02; g.bz = _a[2] + 0.02;
      const f = this.parts[8 + i].shape;
      jointAt(r, sd ? B.FARM_R : B.FARM_L, _a); jointAt(r, sd ? B.HAND_R : B.HAND_L, _b);
      f.vx = clamp((_a[0] - f.ax) / h, -30, 30); f.vy = clamp((_a[1] - f.ay) / h, -30, 30); f.vz = clamp((_a[2] - f.az) / h, -30, 30);
      f.ax = _a[0]; f.ay = _a[1]; f.az = _a[2]; f.bx = _b[0]; f.by = _b[1]; f.bz = _b[2];
    }
  }
}

const _w = makePose(), _u = makePose(), _ledBat = makePose(), _x3: Vec3 = [0, 0, 0], _y3: Vec3 = [0, 0, 0], _z3: Vec3 = [0, 0, 0], _g: Vec3 = [0, 0, 0], _e: Vec3 = [0, 0, 0], _pf: Vec3 = [0, 0, 0], _pb: Vec3 = [0, 0, 0], _h: Vec3 = [0, 0, 0], _l: Vec3 = [0, 0, 0], _hold = makeHold();
const _v: Vec3 = [0, 0, 0], _a: Vec3 = [0, 0, 0], _b: Vec3 = [0, 0, 0], _ax: Vec3 = [0, 0, 0], _fc: Vec3 = [0, 0, 0], _sd: Vec3 = [0, 0, 0], _p: Vec3 = [0, 0, 0], _q: Vec3 = [0, 0, 0], _n: Vec3 = [0, 0, 0];

/** Distance between the last stretch of the ball's way to `to` (velocity v) and the segment a-b; `n` points from the ball to the segment. */
function approach(to: Vec3, v: Vec3, a: Vec3, b: Vec3, n: Vec3): number {
  let best = Infinity;
  for (let i = 0; i <= 14; i++) {
    const u = i * 0.0033, x = to[0] - v[0] * u, y = to[1] - v[1] * u, z = to[2] - v[2] * u;
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], k = clamp01(((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / (dx * dx + dy * dy + dz * dz || 1));
    const ex = a[0] + dx * k - x, ey = a[1] + dy * k - y, ez = a[2] + dz * k - z, d = Math.hypot(ex, ey, ez);
    if (d < best) { best = d; n[0] = ex; n[1] = ey; n[2] = ez; }
  }
  return best;
}
/** Moments round the ball at which the blade is down beside his legs, s from contact. */
const PASSING = [-0.075, -0.06, -0.045, -0.03, -0.02, -0.01, 0.005, 0.03, 0.06] as const;
/** hips to back foot in a drive, for a man of ordinary height, m */
const TRAIL = 0.64;
/** Metres to either side a batter goes for a ball, at the most. */
const SIDEWAYS = 0.85;
const OVER: ReadonlySet<string> = new Set(['drive', 'ondrive', 'coverdrive', 'squaredrive']);
/** A knee that does not point where the toes do, but `turn` to the left of them. */
function turnKnee(P: BodyPose, i: number, turn: number): void {
  if (Math.abs(turn) < 1e-4) return;
  const F = P.feet[i as 0 | 1], h = F.hd + turn, c = Math.cos(h), s = Math.sin(h), out = i ? 0.1 : -0.1, flat = 1 - 0.72 * Math.abs(F.knee);
  aimKnee(F, (c + out * s) * flat, (s - out * c) * flat, 0.05 + F.knee);
}
/** The same way of ending a stroke as it comes out this time: hands a couple of centimetres off, a touch further round, held a bit longer. */
function varied(e: Finish | null, v: (n: number) => number): Finish | null {
  if (!e) return null;
  const keys = e.keys.map((K, i) => ({ ...K, at: K.at * (1 + 0.05 * v(20 + i)), grip: [K.grip[0] + 0.03 * v(30 + i), K.grip[1] + 0.03 * v(40 + i), K.grip[2] + 0.045 * v(50 + i)] as const, axis: [K.axis[0] + 0.1 * v(60 + i), K.axis[1] + 0.1 * v(70 + i), K.axis[2] + 0.1 * v(80 + i)] as const }));
  return { ...e, keys, turn: e.turn * (1 + 0.16 * v(11)), lean: e.lean + 0.045 * v(12), side: e.side + 0.03 * v(13), rise: e.rise + 0.01 * v(14), hold: e.hold * (1 + 0.35 * v(15)) };
}
/** And the backlift: a few degrees higher or lower, a shade wider, a hundredth of a second sooner. */
const freely = (L: Lift, v: (n: number) => number): Lift => ({ rise: L.rise + 0.07 * v(5), line: L.line + 0.05 * v(6), hands: [L.hands[0] + 0.012 * v(7), L.hands[1] + 0.012 * v(8), L.hands[2] + 0.018 * v(9)], early: L.early + 0.014 * v(10) });
/** Metres from the middle of the blade to the bone of a leg, the thigh counted a centimetre thicker; `n` points from one to the other. */
function legGap(r: Rig, left: boolean, p: Vec3, q: Vec3, n: Vec3): number {
  let best = 9;
  jointAt(r, left ? B.FOOT_L : B.FOOT_R, _a); jointAt(r, left ? B.SHIN_L : B.SHIN_R, _b);
  for (let part = 0; part < 2; part++) {
    if (part) { for (let c = 0; c < 3; c++) _a[c] = _b[c]; jointAt(r, left ? B.THIGH_L : B.THIGH_R, _b); }
    const x = _b[0] - _a[0], y = _b[1] - _a[1], z = _b[2] - _a[2], l = x * x + y * y + z * z || 1;
    for (let s = 0.18; s <= BAT.toe; s += 0.05) {
      const px = p[0] + q[0] * s - _a[0], py = p[1] + q[1] * s - _a[1], pz = p[2] + q[2] * s - _a[2], u = clamp01((px * x + py * y + pz * z) / l), dx = x * u - px, dy = y * u - py, dz = z * u - pz, d = Math.hypot(dx, dy, dz) - part * 0.01;
      if (d < best) { best = d; n[0] = dx; n[1] = dy; n[2] = dz; }
    }
  }
  return best;
}
/** Where each fist sits along the handle, and how the palm lies diagonally across it. */
const TEXTBOOK: Hands = GRIPS.textbook, ONE_HAND = -0.03;
/** How fast a head turns at most, rad/s. */
const NECK = 11;
/** and how quickly it gets going, rad/s2 */
const WHIPS = 320;
/** How far ahead his legs know what is coming, seconds. */
const SOON = [0.04, 0.08, 0.12, 0.16];
/** Footwork in which he stands beside his feet's line, seat behind the heels, chest over the toes. */
const S1: ReadonlySet<string> = new Set(['back', 'cut']);
/** Moments around contact at which the bat has to be within reach of both hands, s. */
const MEET = [-0.045, 0.008, -0.03, 0, -0.015, 0] as const;
/** Seconds from the end of a follow-through to standing easy. */
const EASE = 0.85;
/** How far an ankle folds the foot up towards the shin, rad; further than that the heel comes off the ground. */
/** how far the blade gets ahead of the arms while they go out after the ball, rad */ const LAG = 0.8;
const ANKLE = 0.6;
/** where the blade points as the arc runs out after the ball, seen from the chest: a finish of one key comes from here */
const AHEAD: FinishKey = { at: 0, grip: [0.45, 0.05, -0.15], axis: [0.95, -0.12, -0.28], face: [0.28, 0, 0.95], off: 0 };
const _kg: [number, number, number] = [0, 0, 0], _ka: [number, number, number] = [0, 0, 0], _kf: [number, number, number] = [0, 0, 0];
/** Turns a rotation further about the vertical. */
function turnZ(q: Quat, d: number): void {
  const c = Math.cos(d / 2), s = Math.sin(d / 2), x = q[0], y = q[1], z = q[2], w = q[3];
  q[0] = c * x - s * y; q[1] = c * y + s * x; q[2] = c * z + s * w; q[3] = c * w - s * z;
}
/** And about its own handle. */
function turnY(q: Quat, d: number): void {
  const c = Math.cos(d / 2), s = Math.sin(d / 2), x = q[0], y = q[1], z = q[2], w = q[3];
  q[0] = c * x - s * z; q[1] = c * y + s * w; q[2] = c * z + s * x; q[3] = c * w - s * y;
}
/** A stroke whose only business is to stop the ball. */
const dead = (sw: Swing): boolean => sw.kind === 'defence' || sw.kind === 'backdefence';
/** What waiting for the bowler to run in takes off the height of a bat held up. */
/** seconds the bat takes from the ground to where it waits */ const LIFTS = 0.52;
const _gb = makePose(), _gc = makePose();
const LOWER: { readonly g: Local; readonly a: Local } = { g: [0, 0.03, -0.09], a: [0, -0.12, -0.3] };

/** How far a rig had to move its hips from where they were wanted to get the hands to their places, in the pitch frame. */
function pulled(r: Rig, yaw: number, out: Vec3): Vec3 {
  const D = r.drawn, c = Math.cos(yaw), s = Math.sin(yaw), k = r.scale;
  out[0] = (D[0] * s - D[2] * c) * k; out[1] = (-D[0] * c - D[2] * s) * k; out[2] = D[1] * k;
  return out;
}
const _s1: Vec3 = [0, 0, 0], WRISTS: [Vec3, Vec3] = [[0, 0, 0], [0, 0, 0]], _f: Vec3 = [0, 0, 0], _m: Vec3 = [0, 0, 0];
/** The handle at one of the two fists. */
const _handle: Handle = { at: [0, 0, 0], toe: _ax, face: _fc, off: _sd };
function handle(bat: Pose, at: number, m: number): Handle {
  qRotate(bat.q, 0, 1, 0, _ax); qRotate(bat.q, 0, 0, 1, _fc); qRotate(bat.q, m, 0, 0, _sd);
  for (let i = 0; i < 3; i++) _handle.at[i] = bat.p[i] + _ax[i] * at;
  return _handle;
}
/** Where the wrist of a hand on the handle is: the arm has to reach that far, and the hand does the rest. */
function wristAt(bat: Pose, top: boolean, m: number, k: number, out: Vec3, on: Hands): Vec3 { return wristOf(handle(bat, top ? on.top : on.bottom, m), top, k, top ? on.topTurn : on.bottomTurn, out); }
/** Puts both hands on the handle: thumbs towards the toe, palms facing each other, the front elbow high into a drive. */
export function gripBat(P: BodyPose, bat: Pose, hand: Hand, drive = 0, turn = 0, on: Hands = TEXTBOOK): void {
  const m = hand === 'left' ? -1 : 1, tc = Math.cos(turn), ts = Math.sin(turn), ex = 0.55 + 0.35 * drive;
  // the top elbow leads towards the bowler, the bottom one stays in by the ribs, and both come round with a trunk that has turned by `turn`
  _pf[0] = ex * tc + 0.1 * ts; _pf[1] = (ex * ts - 0.1 * tc) * m; _pf[2] = -0.5 + 0.55 * drive;
  _pb[0] = -0.35 * tc - 0.35 * ts; _pb[1] = (-0.35 * ts + 0.35 * tc) * m; _pb[2] = -0.85;
  grip(P, bat, m, _pf, _pb, on);
}
/** The same with the directions the two elbows point in, pitch frame. */
function grip(P: BodyPose, bat: Pose, m: number, front: Vec3, back: Vec3, on: Hands): void {
  const top = m > 0 ? 0 : 1;
  for (let h = 0; h < 2; h++) {
    const isTop = h === top, A = P.arms[h], e = isTop ? front : back, H = handle(bat, isTop ? on.top : on.bottom, m);
    wristOf(H, isTop, 1, isTop ? on.topTurn : on.bottomTurn, _s1, _f, _m);
    reachArm(A, H.at[0], H.at[1], H.at[2], e[0], e[1], e[2], 0.92); A.fixed = true;
    orientHand(A, _f[0], _f[1], _f[2], _m[0], _m[1], _m[2]);
  }
}

const _hx: Vec3 = [0, 0, 0], _hy: Vec3 = [0, 0, 0], _hz: Vec3 = [0, 0, 0];
/** Bat held in one hand (running, walking out, raised to the crowd): its pose follows the hand. `tilt` swings the toe about
 *  the palm; it is reached gradually, as is the usual place on the handle after a grip with both hands. */
export function batFromHand(r: Rig, side: 0 | 1, out: Pose, tilt = 0): Pose {
  const dt = r.time - r.heldT;
  if (dt >= 0 && dt < 0.25) { const k = 1 - Math.exp(-9 * dt); r.tilt += (tilt - r.tilt) * k; r.held += (ONE_HAND - r.held) * k; } else { r.tilt = tilt; r.held = ONE_HAND; }
  r.heldT = r.time;
  // the handle lies across the palm, thumb end towards the blade
  const a = SLANT + r.tilt;
  boneDir(r, side ? B.HAND_R : B.HAND_L, 0, -Math.sin(a), -Math.cos(a), _hy);
  boneDir(r, side ? B.HAND_R : B.HAND_L, side ? -1 : 1, 0, 0, _hz);
  basisToQuat(_hy, _hz, out.q);
  fistAt(r, side, _hx);
  out.p[0] = _hx[0] - _hy[0] * r.held; out.p[1] = _hx[1] - _hy[1] * r.held; out.p[2] = _hx[2] - _hy[2] * r.held;
  return out;
}

/** A tracked bat relative to the batter becomes a bat at the crease: places the hands within reach and keeps the toe above the turf. */
export function seatBat(pose: Pose, reach = 0.02): void {
  const a = qRotate(pose.q, 0, BAT.toe, 0, _v);
  const low = pose.p[2] + a[2];
  if (low < reach) pose.p[2] += reach - low;
}

/** Angle of the bat's toe in the vertical plane of the pitch, for reading a tracked swing: 0 hanging, + forward. */
export function batPhase(pose: Pose): number { const a = qRotate(pose.q, 0, 1, 0, _v); return Math.atan2(a[0], -a[2]); }
