// The batter's body: guard, trigger movement, stride, stroke, follow-through, leave, sway and duck.
//
// The bat leads and the body follows. A stroke is planned as an arc of the bat (see cricket-swing.ts); from where the
// hands will be at contact this works back to the chest, the hips and the feet, so a wide ball draws the batter across and
// a full one draws a long stride. The solved skeleton then gives the shapes the ball can hit: pads, thighs, gloves, body
// and helmet. An lbw is therefore never decided here: the ball either gets past the bat into a pad or it does not.
//
// Written for a right-hander with the off side at -y; a left-hander is the mirror image.
import { clamp, clamp01, lerp, smooth } from '../core/math.ts';
import type { Quat, Vec3 } from '../core/math.ts';
import { BALL, BAT, copyPose, lerpPose, makeCapsule, makePose, qRotate } from '../physics/cricket-ball.ts';
import type { Capsule, Pose } from '../physics/cricket-ball.ts';
import { basisToQuat, batFromAxis, swingAngle, swingPose, swingPoseAt } from '../physics/cricket-swing.ts';
import type { Swing } from '../physics/cricket-swing.ts';
import type { Hand } from '../physics/cricket-rules.ts';
import { chooseFinish, styleOf } from './batting-style.ts';
import type { BattingStyle, Finish, Legs, Local, Trigger } from './batting-style.ts';
import { hash, wander } from './motion-body.ts';
import { B, FARM, FIST, PALM, UARM, boneDir, fistAt, jointAt, makeBodyPose, makeRig, orientHand, reachArm, setFoot, shortfall, solveRig } from './skeleton.ts';
import type { BodyPose, Rig } from './skeleton.ts';

export type BodyPart = 'pad' | 'thigh' | 'body' | 'helmet' | 'glove' | 'arm';
export interface PartShape { part: BodyPart; front: boolean; shape: Capsule }

/** Hips to the middle of the shoulders. */
const TORSO = 0.457;

// ---------------------------------------------------------------------------------------------------------------------
// What the body does for each stroke, seen at contact

type Footwork = 'stride' | 'press' | 'back' | 'open' | 'cut' | 'kneel' | 'crouch' | 'clear';
interface BodySpec {
  /** facing at contact: -PI/2 is side-on (chest to the off side), 0 chest-on to the bowler */ yaw: number;
  /** hands from the middle of the shoulders at contact: forward, to the left, down */ f: number; l: number; d: number;
  /** how far the shoulders come round after contact */ turn: number;
  feet: Footwork;
  /** share of the weight on the front foot */ weight: number;
}
const S = (yaw: number, f: number, l: number, d: number, turn: number, feet: Footwork, weight = 0.62): BodySpec => ({ yaw, f, l, d, turn, feet, weight });
const BODY: Record<string, BodySpec> = {
  defence: S(-1.38, 0.26, 0.1, 0.33, 0.05, 'stride', 0.7), backdefence: S(-1.42, 0.27, 0.06, 0.24, 0.04, 'back', 0.42),
  drive: S(-1.32, 0.29, 0.12, 0.31, 0.6, 'stride', 0.72), ondrive: S(-1.12, 0.29, 0.12, 0.32, 0.55, 'stride', 0.72), coverdrive: S(-1.42, 0.31, 0.12, 0.31, 0.62, 'stride', 0.74), squaredrive: S(-1.55, 0.36, 0.1, 0.3, 0.45, 'stride', 0.72),
  latecut: S(-2.0, 0.44, -0.04, 0.14, -0.12, 'cut', 0.42), cut: S(-1.72, 0.43, -0.02, 0.22, 0.35, 'cut', 0.42), pull: S(-0.42, 0.42, 0.02, 0.2, 0.85, 'open', 0.45), hook: S(-0.5, 0.4, 0.02, 0.08, 1.0, 'open', 0.42),
  glance: S(-1.1, 0.28, 0.1, 0.34, 0.3, 'press', 0.62), flick: S(-1.05, 0.28, 0.1, 0.33, 0.6, 'press', 0.66),
  sweep: S(-0.62, 0.42, 0.06, 0.28, 0.6, 'kneel', 0.7), reversesweep: S(-0.9, 0.42, 0.0, 0.28, -0.35, 'kneel', 0.7), slogsweep: S(-0.6, 0.42, 0.06, 0.3, 0.95, 'kneel', 0.68),
  scoop: S(-0.2, 0.3, 0.04, 0.34, 0.1, 'crouch', 0.62), loft: S(-1.3, 0.28, 0.12, 0.33, 0.85, 'stride', 0.58), insideout: S(-1.5, 0.33, 0.1, 0.33, 0.6, 'stride', 0.54),
  punch: S(-1.4, 0.29, 0.08, 0.25, 0.3, 'back', 0.5), steer: S(-1.55, 0.36, 0.04, 0.3, -0.05, 'press', 0.55), uppercut: S(-1.5, 0.4, 0, 0, 0.1, 'cut', 0.34),
  pickup: S(-1.0, 0.29, 0.1, 0.35, 0.8, 'press', 0.6), slog: S(-0.95, 0.38, 0.06, 0.29, 0.95, 'clear', 0.5), paddle: S(-0.5, 0.4, 0.08, 0.26, 0.3, 'kneel', 0.72),
};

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

/** One foot: where it stands, and the step it is taking or about to take. */
class Foot {
  readonly x = new Glide(); readonly y = new Glide(); readonly h = new Glide(); readonly p = new Glide(); readonly k = new Glide();
  private readonly base = new Glide();
  private t = 0; private t0 = -2; t1 = -1; private high = 0;
  private next: readonly [number, number, number, number, number, number, number, number] | null = null;
  set(x: number, y: number, h: number, t: number): void { this.x.set(x, t); this.y.set(y, t); this.h.set(h, t); this.p.set(0, t); this.k.set(0, t); this.base.set(0, t); this.t = t; this.t0 = t - 2; this.t1 = t - 1; this.high = 0; this.next = null; }
  /** Where it will be when it has stepped. */
  get x1(): number { return this.next ? this.next[0] : this.x.to; } get y1(): number { return this.next ? this.next[1] : this.y.to; } get h1(): number { return this.next ? this.next[2] : this.h.to; }
  /** Steps between t0 and t1; `high` is 1 for a step, less for a drag of the toe, more for a leg swung off the ground. */
  to(x: number, y: number, h: number, p: number, t0: number, t1: number, knee = 0, high = 1): void { this.next = [x, y, h, p, t0, Math.max(t0 + 0.08, t1), knee, high]; if (t0 <= this.t) this.begin(); }
  private begin(): void {
    const [x, y, h, p, , t1, knee, high] = this.next as NonNullable<typeof this.next>, t = this.t, z = this.z, vz = this.vz, d = Math.hypot(x - this.x.x, y - this.y.x);
    this.next = null; this.x.go(x, t1); this.y.go(y, t1); this.h.go(h, t1); this.p.go(p, t1); this.k.go(knee, t1);
    this.base.x = z; this.base.v = vz; this.base.a = 0; this.base.go(0, t1);
    this.t0 = t; this.t1 = t1; this.high = d > 0.025 || high > 1 ? Math.min(0.1, 0.022 + d * 0.13) * high : 0;
  }
  step(t: number): void { this.t = t; for (const g of [this.x, this.y, this.h, this.p, this.k, this.base]) g.step(t); if (this.next && t >= this.next[4]) this.begin(); }
  /** 0 to 1 through the step */
  get u(): number { return clamp01((this.t - this.t0) / (this.t1 - this.t0)); }
  private get vz(): number { const u = this.u; return this.base.v + (this.high && u > 0 && u < 1 ? (this.high * 32 * u * (1 - u) * (1 - 2 * u)) / (this.t1 - this.t0) : 0); }
  /** height of the sole */
  get z(): number { const u = this.u; return Math.max(0, this.base.x + this.high * 16 * u * u * (1 - u) * (1 - u)); }
  /** The toe trails a little while the foot is in the air. */
  get droop(): number { const u = this.u; return this.high > 0.02 ? 0.28 * 16 * u * u * (1 - u) * (1 - u) : 0; }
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

/** A bat held in a place given against the trunk. */
interface Held { g: [number, number, number]; a: [number, number, number]; f: [number, number, number] }
const mkHeld = (): Held => ({ g: [0, 0, 0], a: [0, 0, 1], f: [1, 0, 0] });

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
  /** the bat as it was when the mode changed, against the trunk */ private readonly from: Held = mkHeld();
  private blendTo = 0;
  private readonly in: Mix = new Mix(); private readonly out: Mix = new Mix(); private readonly down: Mix = new Mix(); private readonly rest1: Mix = new Mix(); private readonly keys: Mix = new Mix();
  private readonly a: Pose = makePose();
  private readonly guardBat: Pose = makePose();
  private readonly restBat: Pose = makePose();
  private readonly rawBat: Pose = makePose();
  private readonly feet: [Foot, Foot] = [new Foot(), new Foot()];      // front, back
  private readonly hx = new Glide(); private readonly hy = new Glide(); private readonly yaw = new Glide(); private readonly hipYaw = new Glide(); private readonly chestYaw = new Glide();
  private readonly tx = new Glide(); private readonly ty = new Glide(); private readonly tz = new Glide();
  /** front and back shoulder from the middle, and the head, as last solved: what the bat has to keep within reach of, and clear of */ private readonly joints: [Vec3, Vec3] = [[0, 0, 0], [0, 0, 0]]; private readonly skull: Vec3 = [0, 0, 2]; private readonly spine: [Vec3, Vec3] = [[0, 0, 1], [0, 0, 1.3]];
  private stage = 0;
  /** when he began to come out of the follow-through */ private tEase = 0;
  /** individual habits, 0..1 */ private seed: number;
  /** how he stands and how he likes to play */ style: BattingStyle;
  /** how this stroke will finish, and how much of the bottom hand's grip had gone when he came out of it */ private end: Finish | null = null; private offFrom = 0;

  constructor(scale = 1) {
    this.rig = makeRig(scale); this.trial = makeRig(scale); this.seed = hash(scale * 173.3); this.style = styleOf(this.seed);
    const part = (p: BodyPart, front: boolean, r: number): PartShape => ({ part: p, front, shape: makeCapsule(r) });
    this.parts = [part('pad', true, 0.086), part('pad', false, 0.086), part('thigh', true, 0.092), part('thigh', false, 0.092), part('body', true, 0.15), part('helmet', true, 0.135), part('glove', true, 0.05), part('glove', false, 0.05), part('arm', true, 0.045), part('arm', false, 0.045)];
  }

  /** Takes guard. */
  reset(hand: Hand, t: number): void {
    this.hand = hand; this.m = hand === 'left' ? -1 : 1;
    this.mode = 'guard'; this.t = this.tMode = t; this.swing = null; this.advanced = 0; this.stage = 0;
    const [fx, fy, bx, by] = this.stancePoints(), q = this.style.stance;
    this.seed = this.style.seed; this.end = null; this.offFrom = 0;
    this.feet[0].set(fx, fy, q.yaw + 0.3, t); this.feet[1].set(bx, by, -1.62, t);
    const T = this.standing(); this.hx.set(T[0], t); this.hy.set(T[1], t); this.tx.set(T[2], t); this.ty.set(T[3], t); this.tz.set(T[4], t); this.yaw.set(q.yaw, t); this.hipYaw.set(0.1, t); this.chestYaw.set(0.2, t);
    this.trunk.set([T[0], T[1], T[2], T[3], T[4], q.yaw, 0.1, 0.2, 0]);
    this.rest();
    this.blendTo = t - 1; this.sag = 0; this.joints[0][0] = 0.19; this.joints[1][0] = -0.19; this.batAt(t, this.bat);
    this.update(t, 0); this.batAt(t, this.bat); this.solve(1 / 60);
  }

  /** Walks across the crease between balls. */
  moveGuard(dx: number, dy: number): void {
    if (this.mode !== 'guard') return;
    this.guardX = clamp(this.guardX + dx, -0.35, 0.75); this.guardY = clamp(this.guardY + dy, -0.55, 0.45);
    const [fx, fy, bx, by] = this.stancePoints(), t = this.t;
    // shuffle a foot whenever it is left far enough behind
    for (const [i, x0, y0] of [[0, fx, fy], [1, bx, by]] as const) { const f = this.feet[i]; if (t >= f.t1 && Math.hypot(f.x1 - x0, f.y1 - y0) > 0.05 && t >= this.feet[1 - i].t1 - 0.05) f.to(x0, y0, f.h1, 0, t, t + 0.18); }
    const T = this.standing(), t1 = t + 0.3; this.hx.go(T[0], t1); this.hy.go(T[1], t1); this.tx.go(T[2], t1); this.ty.go(T[3], t1);
    this.rest();
  }

  /** Where the feet are in his stance: front x y, back x y. */
  private stancePoints(): readonly [number, number, number, number] {
    const q = this.style.stance, x = 1.19 + this.guardX, y = this.guardY + q.inside + 0.32;
    return [x + q.gap / 2, y - 0.01 + q.open, x - q.gap / 2, y + 0.01];
  }
  /** Hips and shoulders over them: hips x y, shoulders x y z. */
  private standing(): readonly [number, number, number, number, number] {
    const q = this.style.stance, [fx, fy, bx, by] = this.stancePoints(), x = (fx + bx) / 2, y = lerp(by, fy, 0.35), hx = x + 0.01, hy = y + q.sit * 0.8;
    return [hx, hy, hx + 0.03, hy - q.lean, q.z * this.rig.scale];
  }
  private rest(): void {
    const g = this.guardX, y = this.guardY + this.style.stance.inside, m = this.m;
    batFromAxis([1.13 + g, (0.13 + y) * m, 0.8], [-0.17, -0.16 * m, -0.97], [1, -0.12 * m, 0], this.guardBat);
    batFromAxis([1.3 + g, (0.1 + y) * m, 0.86], [-0.05, -0.35 * m, -0.93], [1, 0.1 * m, 0], this.restBat);
  }

  /** The bowler is into his delivery stride: bat up, and the small first movement, each batter's own. */
  ready(t: number, trigger: Trigger = 'back-and-across'): void {
    if (this.mode !== 'guard') return;
    this.offFrom = this.loose(t); this.enter('ready', t, 0.32);
    const q = this.style.stance, [fx, fy, bx, by] = this.stancePoints(), T = this.standing(), own = trigger === 'back-and-across' ? q.trigger : trigger, [front, back] = this.feet;
    let x = 0, y = 0, X = 0, Y = 0, t1 = t + 0.34;
    if (own === 'back-and-across') { const w = q.shuffle ?? 1; back.to(bx - 0.17, by - 0.13 * w, -1.7, 0, t, t + 0.2); front.to(fx - 0.1, fy - q.open - 0.09 * w, -1.15, 0.12, t + 0.13, t + 0.33); x = -0.16; y = -0.12 * w; X = -0.15; Y = -0.11 * w; }
    else if (own === 'press') { front.to(fx + 0.15, fy - q.open - 0.05, -1.05, 0, t, t + 0.22); x = 0.07; y = -0.03; X = 0.09; Y = -0.04; t1 = t + 0.28; }
    // the open front foot comes back into line
    else if (own === 'close') { front.to(fx + 0.02, by - 0.06, -1.05, 0, t, t + 0.25); back.to(bx - 0.05, by - 0.06, -1.65, 0, t + 0.18, t + 0.35); y = Y = -0.1; }
    else if (own === 'deep') { back.to(bx - 0.16, by - 0.02, -1.62, 0, t, t + 0.2); front.to(fx - 0.03, fy - q.open, -1.1, 0.3, t + 0.15, t + 0.34); x = X = -0.13; }
    else { front.to(fx, fy - q.open * 0.6, -1.1, 0.25, t + 0.05, t + 0.27, 0, 0.6); x = -0.03; X = -0.04; }
    this.hx.go(T[0] + x, t1); this.hy.go(T[1] + y, t1); this.tx.go(T[2] + X, t1); this.ty.go(T[3] + Y, t1); this.tz.go(T[4], t1); this.chestYaw.go(0.04, t1); this.yaw.go(Math.min(q.yaw, -1.42), t1); this.hipYaw.go(0.08, t1);
  }

  /** He has seen where it will pitch and shapes up for a stroke: most of the way there before the bat starts on its way. */
  prime(sw: Swing, t: number): void {
    if (this.mode !== 'ready' || this.advanced > 0) return;
    const S = this.plan(sw, BODY[sw.kind].turn), f = this.room, B = this.body, [front, rear] = this.feet, low = sw.spec.crouch > 0.6, k = low ? 0.55 : S.back ? 0.75 : 0.62, t1 = t + (S.back ? 0.22 : 0.24);
    const go = (g: Glide, x: number, q = k): void => g.go(lerp(g.to, x, q), t1);
    go(this.hx, B.hx); go(this.hy, B.hy); go(this.tx, B.X); go(this.ty, B.Y); go(this.tz, B.Z, low ? 0.45 : k); go(this.yaw, B.yaw, 0.5); this.chestYaw.go(-0.12, t1);
    if (S.back) { rear.to(lerp(rear.x1, f[2], 0.85), lerp(rear.y1, f[3], 0.85), S.bh, 0, t, t + 0.2); front.to(lerp(front.x1, f[0], 0.8), lerp(front.y1, f[1], 0.8), S.fh, 0.2, t + 0.05, t + 0.27); }
    else front.to(lerp(front.x1, f[0], low ? 0.5 : 0.7), lerp(front.y1, f[1], 0.7), -0.95, 0.05, t, t + 0.21);
  }

  /** Plays a stroke whose arc has been planned. */
  play(sw: Swing, t: number): void {
    this.enter('stroke', t, 0);
    this.swing = sw; this.stage = 0; this.offFrom = 0;
    this.end = chooseFinish(sw.kind, sw.power, sw.loft, this.style.flair, hash(sw.tContact * 7.77 + this.seed * 3.1), this.style.ends);
    // called late, he has to hurry the bat up and down; it is on the planned arc well before the ball arrives either way
    this.blendTo = Math.min(Math.max(t + 0.17, sw.t0 + 0.05), Math.max(t + 0.04, sw.tContact - (sw.kind === 'reversesweep' ? 0.06 : 0.05)));
    const spec = BODY[sw.kind], tc = sw.tContact, p = sw.power, turn = this.end ? this.end.turn : spec.turn, S = this.plan(sw, turn), [fx, fy, bx, by] = this.room, { fh, bh, fp, bp, fk, bk, on } = S, { X, Y } = this.body;
    // given the time, the foot is down before the bat starts on its way
    const land = Math.max(t + 0.12, tc - 0.055 - 0.07 * smooth(0.26, 0.42, tc - t));
    const [front, rear] = this.feet;
    // the back foot goes first when playing back, and stays until late when going forward
    let there = tc;
    if (S.back) {
      // with time in hand the front foot follows the back one at once, the hips go with them, and he is waiting for the ball when it comes
      const down = clamp(t + 0.2, t + 0.1, Math.max(t + 0.1, land - 0.08));
      // (a long way to go takes all the time there is)
      there = lerp(Math.min(tc, down + 0.06), tc, smooth(0.4, 0.68, Math.hypot(this.body.hx - this.hx.x, this.body.hy - this.hy.x)));
      rear.to(bx, by, bh, bp, t, down); front.to(fx, fy, fh, fp, Math.max(t + 0.04, Math.min(land - 0.2, t + 0.07)), Math.min(land + 0.02, t + 0.32));
    } else {
      // reaching for a wide one the hips would leave the back leg behind: it pushes off early and is dragged along on its toe
      const far = smooth(0.5, 0.78, Math.hypot(this.body.hx - rear.x.x, this.body.hy - rear.y.x));
      front.to(fx, fy, fh, fp, Math.max(t, land - 0.26), land, fk); rear.to(bx, by, bh, bp, Math.max(t + 0.05, tc - 0.14 - 0.12 * far), Math.max(t + 0.2, tc + 0.05 - 0.07 * far), bk);
    }
    // Everything arrives with the bat: weight still moving into the ball, hips already open, the shoulders just coming round.
    const B = this.body;
    this.hx.go(B.hx, there, on); this.hy.go(B.hy, there); this.tx.go(X, there, on); this.ty.go(Y, there); this.tz.go(B.Z, tc); this.yaw.go(spec.yaw, tc, turn * 0.5); this.hipYaw.go(0.2, tc, turn * 0.8);
    this.coil = tc - t > 0.3 ? tc - 0.17 : 0;
    if (this.coil) this.chestYaw.go(-0.12 - 0.2 * p, this.coil); else this.chestYaw.go(0.04, tc, turn * 2.2);
  }
  /** Where feet, hips and shoulders belong at contact. */
  private plan(sw: Swing, turn: number): typeof this.steps {
    const spec = BODY[sw.kind], m = this.m, k = this.rig.scale;
    // hands at contact, right-handed frame
    const g = sw.r - BAT.sweet, hx = sw.pivot[0] + sw.rv[0] * g, hy = (sw.pivot[1] + sw.rv[1] * g) * m, hz = sw.pivot[2] + sw.rv[2] * g;
    const cx = sw.C[0], cy = sw.C[1] * m, c = Math.cos(spec.yaw), s = Math.sin(spec.yaw), back = !sw.frontFoot && spec.feet === 'stride';
    let X = hx - spec.f * c + spec.l * s, Y = hy - spec.f * s - spec.l * c, Z = hz + spec.d;
    const adv = this.advanced, feet: Footwork = back ? 'back' : spec.feet;
    let fx: number, fy: number, bx: number, by: number, fh = -0.95, bh = -1.6, bp = 0, fp = 0, fk = 0, bk = 0;
    if (feet === 'stride') {
      fx = clamp(cx - (sw.kind === 'defence' ? 0.24 : 0.12), 1.32 + adv, 2.12 + adv); fy = clamp(cy + (sw.kind === 'defence' ? 0.13 : 0.2), -0.72, 0.46); bx = 0.94 + adv; by = 0.32; bp = sw.kind === 'defence' ? 0.35 : 0.75;
      fh = clamp(-0.72 - sw.aim * 0.006, -1.25, -0.45);
    } else if (feet === 'press') { fx = clamp(cx - 0.34, 1.05 + adv, 1.9 + adv); fy = clamp(cy + 0.05, -0.3, 0.46); bx = 0.9 + adv; by = 0.32; bp = 0.55; fh = -0.75; }
    else if (feet === 'back') { bx = clamp(cx - 0.42, 0.34, 0.8); by = clamp(cy + 0.13, -0.5, 0.42); fx = bx + 0.26; fy = by + 0.08; bh = -1.55; fh = -1.15; fp = 0.35; }
    else if (feet === 'cut') { bx = clamp(X - 0.24, 0.34, 0.9); by = clamp(Y - 0.1, -0.3, 0.5); fx = bx + 0.5; fy = by + 0.1; bh = -1.95; fh = -1.35; fp = 0.3; }
    else if (feet === 'open') { bx = clamp(X - 0.02, 0.4, 1.0); by = Y - 0.26; fx = bx + 0.14; fy = Y + 0.34; bh = -0.85; fh = -0.1; fp = 0.15; bp = 0.2; }
    else if (feet === 'clear') { bx = clamp(X - 0.18, 0.8 + adv, 1.35 + adv); by = clamp(Y + 0.1, -0.1, 0.45); fx = bx + 0.42; fy = by + 0.3; bh = -1.25; fh = -0.35; bp = 0.5; }
    else if (feet === 'kneel') { fx = clamp(cx - 0.32, 1.3 + adv, 2.1 + adv); fy = clamp(cy + 0.36, -0.2, 0.62); bx = fx - 0.92; by = fy + 0.16; bp = 1.15; bk = -1; fh = -0.45; bh = -0.7; Z = Math.min(Z, 1.06 * k); }
    else { fx = clamp(cx - 0.2, 1.1 + adv, 1.7 + adv); fy = clamp(cy + 0.2, -0.2, 0.5); bx = fx - 0.62; by = fy + 0.12; fh = -0.4; bh = -0.9; bp = 0.5; Z = Math.min(Z, 1.12 * k); }
    // the shoulders cannot be further from the feet than the body allows
    const w = spec.weight, ax = lerp(bx, fx, w), ay = lerp(by, fy, w), dx = X - ax, dy = Y - ay, r = Math.hypot(dx, dy), lim = feet === 'kneel' ? 0.42 : 0.3;
    if (r > lim) { X = ax + (dx * lim) / r; Y = ay + (dy * lim) / r; }
    this.body.X = X; this.body.Y = Y; this.body.Z = clamp(Z, 0.8, 1.47 * k); this.body.hx = lerp(bx, fx, w) * 0.82 + X * 0.18; this.body.hy = lerp(by, fy, w) * 0.72 + (Y + 0.06) * 0.28 + 0.03; this.body.yaw = spec.yaw; this.body.turn = spec.turn; this.body.open = feet === 'open';
    const f = this.room; f[0] = fx; f[1] = fy; f[2] = bx; f[3] = by; f[4] = fh; f[5] = bh;
    const on = sw.frontFoot && sw.spec.crouch < 0.5 ? 0.45 * sw.power : 0, S = this.steps;
    S.fp = fp; S.bp = bp; S.on = on;
    // these pull against each other: legs out of the ball's way, shoulders close enough to it, feet under the body
    this.makeRoom(sw, turn);
    for (let i = 0; i < 5; i++) { this.meetBall(sw, turn); const stepped = this.stepUnder(feet === 'kneel'); if (this.makeRoom(sw, turn) === 0 && !stepped) break; }
    S.fh = fh; S.bh = bh; S.fk = fk; S.bk = bk; S.back = feet === 'back' || feet === 'cut' || feet === 'open';
    return S;
  }
  /** headings, heels, knees and speed that go with the plan */ private readonly steps = { fh: 0, bh: 0, fp: 0, bp: 0, fk: 0, bk: 0, on: 0, back: false };
  /** until when the shoulders are wound up before they unwind into the ball, 0 when there was no time for it */ private coil = 0;
  /** feet at contact: front x y, back x y, headings */ private readonly room: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];

  /** Shifts legs and hips until the ball can reach the bat without meeting a pad first: beside the line of a drive, behind
   *  the bat for a defensive push, inside a ball on the legs. */
  private makeRoom(sw: Swing, turn: number): number {
    const m = this.m, f = this.room, b = this.body, R = this.trial, legs = sw.kind === 'flick' || sw.kind === 'glance' || sw.spec.crouch > 0.6;
    // bat and pad close together in defence; a free swing of the arms wants daylight beside the front leg
    const gap = legs ? 0.03 : sw.kind === 'defence' || sw.kind === 'backdefence' ? 0.035 : 0.08;
    let moved = 0;
    for (let n = 0; n < 9 && moved < 0.62; n++) {
      this.tryAt(sw, turn, 0);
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
      if (k === 0) { f[0] += nx; f[1] += ny; b.hx += nx * 0.45; b.hy += ny * 0.45; }
      else if (k === 1) { f[2] += nx; f[3] += ny; b.hx += nx * 0.4; b.hy += ny * 0.4; }
      else { b.hx += nx; b.hy += ny; b.X += nx * 0.8; b.Y += ny * 0.8; f[0] += nx * 0.55; f[1] += ny * 0.55; f[2] += nx * 0.55; f[3] += ny * 0.55; }
    }
    return moved;
  }
  /** Solves the planned body `d` seconds from contact, on trial. */
  private tryAt(sw: Swing, turn: number, d: number): void {
    const m = this.m, f = this.room, b = this.body, P = this.trialPose, front = m > 0 ? 0 : 1, { fp, bp, on } = this.steps;
    let need = 0;
    P.stretch = 0.3; P.look = false;
    swingPose(sw, sw.tContact + d, this.trialBat);
    this.compose(P, b.hx + on * d, b.hy, b.X + on * d, b.Y, b.Z, b.yaw + turn * 0.5 * d, 0.2 + turn * 0.8 * d, 0.04 + turn * 2.2 * d);
    setFoot(P.feet[front], f[0], f[1] * m, f[4] * m, 0, fp, true); setFoot(P.feet[1 - front], f[2], f[3] * m, f[5] * m, 0, bp, true);
    for (let i = 0; i < 2; i++) need = Math.max(need, shortfall(P, i as 0 | 1, this.rig.scale));
    P.pz -= need; gripBat(P, this.trialBat, this.hand, 1);
    solveRig(P, this.trial);
  }

  /**
   * Both hands have to be on the bat from just before the ball until just after it. The body is solved at those moments
   * beforehand and stands where they are all within reach, so that it glides there instead of being dragged at the last.
   */
  private meetBall(sw: Swing, turn: number): void {
    const m = this.m, b = this.body, P = this.trialPose, R = this.trial, k = this.rig.scale;
    for (let n = 0; n < 12; n++) {
      this.tryAt(sw, turn, MEET[n % 6]);
      const [x, y, z] = pulled(R, P.yaw, _p);
      // the shoulders lean out further than the hips move
      b.hx += x * 0.75; b.X += x; b.hy += y * m * 0.6; b.Y += y * m; b.Z = clamp(b.Z + z, sw.spec.crouch > 0.6 ? 0.78 : 1.12 * k, 1.5 * k);
      this.elbowRoom(R, m, k);
    }
  }
  /** And neither hands nor blade may come through him on the way: he leaves them room. */
  private elbowRoom(R: Rig, m: number, k: number): void {
    const b = this.body, bat = this.trialBat;
    let x = 0, y = 0;
    const off = (dx: number, dy: number, dz: number, clear: number): void => {
      const d = Math.hypot(dx, dy, dz);
      if (d >= clear) return;
      const h = Math.hypot(dx, dy), need = Math.sqrt(Math.max(0, clear * clear - dz * dz)) - h;
      if (h > 0.02) { x += (dx / h) * need; y += (dy / h) * need; } else y += need * m;
    };
    for (let h = 0; h < 2; h++) { wristAt(bat, h === 0, m, k, _p); jointAt(R, (h === 0) === (m > 0) ? B.UARM_L : B.UARM_R, _q); off(_q[0] - _p[0], _q[1] - _p[1], _q[2] - _p[2], 0.2 * k); }
    jointAt(R, B.HIPS, _a); jointAt(R, B.SPINE2, _b); qRotate(bat.q, 0, 1, 0, _q);
    const lx = _b[0] - _a[0], ly = _b[1] - _a[1], lz = _b[2] - _a[2], l = lx * lx + ly * ly + lz * lz || 1;
    let best = 9, ex = 0, ey = 0, ez = 0;
    for (let s = -0.1; s <= BAT.toe; s += 0.083) {
      const px = bat.p[0] + _q[0] * s, py = bat.p[1] + _q[1] * s, pz = bat.p[2] + _q[2] * s, u = clamp01(((px - _a[0]) * lx + (py - _a[1]) * ly + (pz - _a[2]) * lz) / l);
      const dx = _a[0] + lx * u - px, dy = _a[1] + ly * u - py, dz = _a[2] + lz * u - pz, d = Math.hypot(dx, dy, dz);
      if (d < best) { best = d; ex = dx; ey = dy; ez = dz; }
    }
    off(ex, ey, ez, 0.16 * k);
    b.X += x * 0.8; b.Y += y * m * 0.8; b.hx += x * 0.6; b.hy += y * m * 0.6;
  }

  /** Nobody can stand far from his feet: the one left too far behind comes along. */
  private stepUnder(kneel: boolean): boolean {
    const f = this.room, b = this.body, k = this.rig.scale;
    let moved = false;
    if (kneel) return moved;
    for (const [i, most] of [[0, 0.5 * k], [2, 0.6 * k]] as const) {
      const dx = f[i] - b.hx, dy = f[i + 1] - b.hy, d = Math.hypot(dx, dy * 1.25);
      if (d > most) { const c = 1 - most / d; f[i] -= dx * c; f[i + 1] -= dy * c; moved = true; }
    }
    return moved;
  }
  private readonly trial: Rig;
  private readonly trialBat: Pose = makePose();
  private readonly trialPose: BodyPose = makeBodyPose();

  /** the push `within` gave the bat, and when */ private readonly shove: Vec3 = [0, 0, 0]; private shoveT = -9;
  /** how far the hips have come down for the length of the stride */ private sag = 0; private sagV = 0; /** how far the bottom hand has let go */ private held = 0; /** hips, shoulders, turns and dip of this moment */ private readonly trunk = new Float64Array(9); /** where the head points */ private readonly facing: Vec3 = [0, 0, 0];
  private readonly body = { X: 0, Y: 0, Z: 0, hx: 0, hy: 0, yaw: 0, turn: 0, open: false };

  /** Lets it go: hands high inside the line, or swaying back from a short one. */
  leave(t: number, line: number, height: number): void {
    this.enter('leave', t, 0.16);
    const y = line * this.m, away = height > 1.25;
    const X = this.guardX + this.advanced, w = this.m, how = this.style.leave ?? 'inside';
    if (how === 'under') batFromAxis([1.22 + X, 0.3 * w, 0.9], [-0.5, 0.42 * w, -0.72], [0.8, 0.3 * w, -0.4], this.a);
    else if (how === 'shoulder') batFromAxis([1.16 + X, 0.3 * w, 1.36], [-0.72, 0.42 * w, 0.55], [0.5, -0.3 * w, 0.8], this.a);
    else batFromAxis([1.12 + X, 0.34 * w, 1.27], [-0.42, 0.2 * w, 0.88], [0.5, -0.75 * w, 0.3], this.a);
    // the bat goes round over the ball and points after it
    if (how === 'flourish') batFromAxis([1.5 + X, 0.02 * w, 1.3], [0.62, -0.62 * w, 0.48], [-0.4, 0.2 * w, 0.88], this.flag);
    // to a short ball the hands drop and the head sways back out of its way
    const t1 = t + (away ? 0.24 : 0.32), k = this.rig.scale, g = (x: number, y: number, X: number, Y: number, Z: number, c: number): void => { this.hx.go(x, t1); this.hy.go(y, t1); this.tx.go(X, t1); this.ty.go(Y, t1); this.tz.go(Z * k, t1); this.chestYaw.go(c, t1); };
    if (away) { batFromAxis([0.98, 0.52 * this.m, 0.82], [-0.32, 0.3 * this.m, -0.88], [0.9, -0.3 * this.m, 0], this.a); const x = this.hx.x - 0.12; g(x, 0.46, x - 0.2, 0.4, 1.2, 0.1); }
    else { const A = this.advanced; this.feet[0].to(1.62 + A, clamp(y + 0.32, -0.25, 0.35), -1.05, 0, t, t + 0.26); g(1.32 + A, 0.36, 1.4 + A, 0.2, 1.3, 0.05); }
  }

  /** where the bat of a showy leave ends up */ private readonly flag: Pose = makePose();

  /** Gets under a bouncer. */
  duck(t: number): void {
    this.enter('duck', t, 0.14);
    batFromAxis([1.2, 0.02 * this.m, 0.62], [-0.55, -0.42 * this.m, -0.42], [0.6, -0.3 * this.m, -0.7], this.a);
    const t1 = t + 0.24; this.hx.go(1.0, t1); this.hy.go(0.48, t1); this.tx.go(1.18, t1); this.ty.go(0.2, t1); this.tz.go(0.86 * this.rig.scale, t1); this.chestYaw.go(0.1, t1);
    this.feet[0].to(1.38, 0.26, -1.1, 0, t, t + 0.16); this.feet[1].to(0.82, 0.38, -1.6, 0.7, t, t + 0.18);
  }

  /** Comes down the pitch towards the bowler; returns the time it takes. */
  advance(t: number, distance: number): number {
    const d = clamp(distance, 0, 1.7), dur = 0.22 + d * 0.32;
    if (this.mode === 'guard') this.ready(t, 'still');
    this.advanced = d;
    this.feet[1].to(1.42 + d * 0.62, 0.3, -1.5, 0.2, t, t + dur * 0.55); this.feet[0].to(1.45 + d, 0.24, -1.05, 0, t + dur * 0.4, t + dur);
    const t1 = t + dur; this.hx.go(1.2 + d, t1); this.tx.go(1.28 + d, t1); this.hy.go(0.4, t1); this.ty.go(0.18, t1);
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
    const ax = qRotate(pose.q, 0, 1, 0, _v), through = clamp(ax[0], -1, 1);
    this.hx.go(x - 0.02, t1); this.hy.go(y + 0.14, t1); this.tx.go(x + 0.02, t1); this.ty.go(y - 0.04, t1); this.yaw.go(-1.5, t1); this.chestYaw.go(0.15 + 0.35 * through, t1); this.hipYaw.go(0.1 + 0.2 * through, t1); this.tz.go(1.31 * this.rig.scale, t1);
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
    back.to(X, y, -1.5, 0, t, t + 0.27); front.to(X + 0.42, clamp(front.y1, y - 0.12, y + 0.12), -1.1, 0, t + 0.14, t + 0.42);
    this.hx.go(X + 0.22, t1); this.hy.go(y + 0.1, t1); this.tx.go(X + (lean ? 0.27 : 0.25), t1); this.ty.go(y - (lean ? 0.09 : 0.06), t1); this.tz.go((lean ? 1.36 : 1.4) * k, t1 + 0.1); this.yaw.go(-1.2, t1); this.hipYaw.go(0.1, t1); this.chestYaw.go(0.28, t1);
    if (lean) batFromAxis([X + 0.42, (y - 0.24) * m, BAT.toe + 0.035], [0.03, -0.1 * m, -1], [1, 0, 0], this.restBat);
    else batFromAxis([X + 0.26, (y - 0.16) * m, 0.88], [0.02, -0.3 * m, -0.95], [1, 0, 0], this.restBat);
  }

  private enter(mode: BatterMode, t: number, blend: number): void {
    this.against(this.bat, this.from); this.in.again(); this.out.again(); this.down.again(); this.shoveT = -9;
    this.mode = mode; this.tMode = t; this.blendTo = t + blend;
  }

  /** The place of a bat against the trunk. */
  private against(b: Pose, out: Held): void {
    const T = this.trunk, m = this.m, k = this.rig.scale, a = T[5] + T[6] + T[7], c = Math.cos(a), s = Math.sin(a), turn = (x: number, y: number, z: number, o: [number, number, number], q: number): void => { o[0] = (x * c + y * m * s) / q; o[1] = (-x * s + y * m * c) / q; o[2] = z / q; };
    turn(b.p[0] - T[2], b.p[1] - T[3] * m, b.p[2] - T[4], out.g, k);
    qRotate(b.q, 0, 1, 0, _e); turn(_e[0], _e[1], _e[2], out.a, 1); qRotate(b.q, 0, 0, 1, _e); turn(_e[0], _e[1], _e[2], out.f, 1);
  }
  /** A bat held in a place given against the trunk, in the pitch frame. */
  private carried(grip: Local, axis: Local, face: Local, out: Pose, dx = 0, dy = 0): Pose {
    const T = this.trunk, m = this.m, k = this.rig.scale, a = T[5] + T[6] + T[7], c = Math.cos(a), s = Math.sin(a), f = grip[0] * k, l = grip[1] * k;
    _g[0] = T[2] + f * c - l * s + dx; _g[1] = (T[3] + f * s + l * c + dy) * m; _g[2] = T[4] + grip[2] * k;
    _e[0] = axis[0] * c - axis[1] * s; _e[1] = (axis[0] * s + axis[1] * c) * m; _e[2] = axis[2];
    _f[0] = face[0] * c - face[1] * s; _f[1] = (face[0] * s + face[1] * c) * m; _f[2] = face[2];
    return batFromAxis(_g, _e, _f, out);
  }
  /** Bat raised and waiting, its toe drawing small circles. */
  private raised(t: number, out: Pose, low = 0): Pose {
    const q = this.style.stance, w = q.wave * (1 - 0.4 * low), p = t * q.tempo + this.seed * 9, a = q.axis, g = q.grip;
    _l[0] = a[0] + 2.2 * w * Math.cos(p); _l[1] = a[1] + 2.2 * w * Math.sin(p) - 0.3 * low; _l[2] = a[2] - 0.25 * low;
    _h[0] = g[0] + 0.25 * w * Math.cos(p - 0.6); _h[1] = g[1] + 0.04 * low; _h[2] = g[2] + 0.5 * w * Math.sin(p - 0.6) - 0.09 * low;
    return this.carried(_h, _l, q.face, out);
  }

  /** The bat at a time at or a little after the last update: safe to call for every physics step. */
  batAt(t: number, out: Pose): Pose {
    const sw = this.swing;
    if (this.mode === 'stroke' && sw) {
      if (this.stage === 3) return this.easeBat(t, out);
      const end = this.end, gone = t - sw.tContact;
      if (end && gone > 0.03) {
        // the ball has left: the hands chase it, the arc opens, and the bat finishes where this batter likes to finish
        const run = smooth(0.03, 0.16, gone), more = (end.through - sw.alphaF) * (1 - Math.exp(-(gone - 0.03) / 0.12));
        swingPoseAt(sw, swingAngle(sw, t) + more, out);
        const h = Math.hypot(sw.tv[0], sw.tv[1]) || 1, e = (end.reach * run * (0.35 + 0.65 * sw.power)) / h;
        out.p[0] += sw.tv[0] * e; out.p[1] += sw.tv[1] * e;
        this.finishBat(end, gone, _w);
        this.out.mix(out, _w, smooth(0.03, end.keys[0].at + 0.05, gone), out);
      } else swingPose(sw, t, out);
      // the arc was planned about where the shoulders will be at contact; until they get there it comes along with them
      const w = smooth(sw.tContact - 0.05, sw.tContact - 0.17, t);
      if (w > 0) { const T = this.trunk; out.p[0] += (T[2] - this.body.X) * w; out.p[1] += (T[3] - this.body.Y) * this.m * w; out.p[2] += (T[4] - this.body.Z) * w; }
      if (t < this.blendTo) {
        const F = this.from, u = clamp01((t - this.tMode) / (this.blendTo - this.tMode));
        this.carried(F.g, F.a, F.f, _u);
        // a stroke played the other way round takes the bat across in front of him, not through him
        if (sw.kind === 'reversesweep') { this.carried([0.42, 0, -0.02], [0.35, 0.05, 0.93], [-0.93, 0, 0.35], _w); this.down.mix(_u, _w, smooth(0, 0.6, u), _u); this.in.mix(_u, out, smooth(0.4, 1, u), out); }
        else this.in.mix(_u, out, smooth(0, 1, u), out);
      }
      const toe = out.p[2] + qRotate(out.q, 0, 1, 0, _q)[2] * BAT.toe;
      if (toe < 0.025) out.p[2] += 0.025 - toe;
      // the ball decides where the bat is while it is near; before and after that, the arms and the body do
      return this.within(out, Math.max(smooth(-0.07, -0.12, gone), smooth(0.02, 0.06, gone)), t);
    }
    if (this.mode === 'raw') { copyPose(out, this.rawBat); if (t < this.blendTo) { this.carried(this.from.g, this.from.a, this.from.f, _u); this.in.mix(_u, out, smooth(this.tMode, this.blendTo, t), out); } return out; }
    if (this.mode === 'hold') return this.easeBat(t, out);
    if (this.mode === 'guard') {
      const taps = this.style.stance.taps;
      if (!taps) return this.within(this.raised(t, out, 1), 1, t);
      // tapping the crease: once and wait, or twice in quick succession, each to his own rhythm
      copyPose(out, this.guardBat);
      const q = t * (0.5 + 0.22 * this.seed) + this.seed * 7, c = q - Math.floor(q), n = taps > 1 ? c / 0.27 : c / 0.34, up = n < taps ? Math.sin(n * Math.PI) ** 2 * (n > 1 ? 0.6 : 1) : 0;
      out.p[2] += 0.012 * up;
      // lift the toe by turning the bat about the hands
      qRotate(this.guardBat.q, 0, 1, 0, _a); qRotate(this.guardBat.q, 0, 0, 1, _b);
      _a[0] -= 0.09 * up; _a[2] += 0.02 * up;
      return this.within(batFromAxis(out.p, _a, _b, out), 1, t);
    }
    if (this.mode === 'ready') this.raised(t, out); else copyPose(out, this.a);
    if (this.mode === 'leave' && this.style.leave === 'flourish' && this.a.p[2] > 1) this.down.mix(out, this.flag, smooth(this.tMode + 0.24, this.tMode + 0.62, t), out);
    if (t < this.blendTo) { this.carried(this.from.g, this.from.a, this.from.f, _u); this.in.mix(_u, out, smooth(this.tMode, this.blendTo, t), out); }
    return this.within(out, 1, t);
  }
  /**
   * Keeps the handle within reach of both arms and the blade out of his head and ribs: `share` of the way, 0 leaves it
   * alone. It goes on from the push it gave a moment ago, so a blade that swings past his head stays on its side of it.
   */
  private within(b: Pose, share: number, t: number): Pose {
    if (share <= 0) return b;
    const S = this.shove, since = t - this.shoveT, keep = since >= 0 && since < 0.1 ? Math.exp(-9 * since) : 0;
    const T = this.trunk, m = this.m, k = this.rig.scale, most = (UARM + FARM) * k * 0.968, both = this.held < 0.02;
    for (let h = 0; h < 2; h++) wristAt(b, h === 0, m, k, WRISTS[h]);
    let x = S[0] * keep, y = S[1] * keep, z = S[2] * keep;
    qRotate(b.q, 0, 1, 0, _q);
    for (let n = 0; n < 14; n++) {
      let moved = 0;
      for (let h = 0; h < (both ? 2 : 1); h++) {
        const W = WRISTS[h], J = this.joints[h], dx = W[0] + x - T[2] - J[0], dy = W[1] + y - T[3] * m - J[1], dz = W[2] + z - T[4] - J[2], d = Math.hypot(dx, dy, dz) || 1, over = d > most ? most - d : d < 0.17 ? 0.17 - d : 0;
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
    this.carried(b.grip, b.axis, b.face, out);
    if (k > 0) { const a = K[k - 1]; this.carried(a.grip, a.axis, a.face, _u); const u = clamp01((gone - a.at) / (b.at - a.at)); this.keys.mix(_u, out, k === K.length - 1 ? 1 - (1 - u) * (1 - u) * (1 + u * 0.4) : u, out); }
    return out;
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
    return this.mode === 'hold' ? lerp(this.offFrom, rest, smooth(0.35, 0.95, (t - this.tEase) / EASE)) : this.mode === 'guard' ? this.touching(t) : this.mode === 'raw' ? 0 : this.offFrom * (1 - smooth(this.tMode, this.tMode + 0.2, t));
  }
  /** Between taking guard and the ball the free hand sees to his kit: how far it is off the bat, one thing after another. */
  private touching(t: number): number {
    const list = this.style.touch;
    if (!list) return 0;
    const s = (t - this.tMode - 0.35) / 0.95, i = Math.floor(s), u = s - i;
    if (s < 0 || i >= list.length) return 0;
    this.touched = i;
    return smooth(0, 0.38, u) * smooth(1, 0.62, u);
  }
  private touched = 0;
  /** Out of the follow-through: round in front of the body and down. */
  private easeBat(t: number, out: Pose): Pose {
    const u = clamp01((t - this.tEase) / EASE), b = smooth(0.28, 1, u), F = this.from;
    this.carried(F.g, F.a, F.f, out);
    this.carried([0.36, 0, -0.16], [0.62, 0.2, 0.62], [-0.62, 0, 0.62], _u); this.down.mix(out, _u, smooth(0, 0.6, u), out);
    return this.within(this.rest1.mix(out, this.restBat, b, out), 1 - smooth(0.9, 1, u), t);
  }

  /** Advances the body to time t and solves the skeleton. */
  update(t: number, dt: number): void {
    this.t = t;
    const sw = this.swing, all = [this.hx, this.hy, this.tx, this.ty, this.tz, this.yaw, this.hipYaw, this.chestYaw];
    for (const g of all) g.step(t);
    this.feet[0].step(t); this.feet[1].step(t);
    if (this.mode === 'stroke' && sw) {
      const b = this.body, tc = sw.tContact, end = this.end, turn = end ? end.turn : b.turn, last = end ? end.keys[end.keys.length - 1].at : 0.25;
      // wound up; now the shoulders come round into the ball
      if (this.stage === 0 && this.coil && t >= this.coil) { this.stage = 1; this.chestYaw.go(0.04, tc, turn * 2.2); }
      if (this.stage < 2 && t >= tc) {
        // through it: hips and shoulders come round, the weight goes on to the front foot and the back leg follows
        this.stage = 2;
        const p = sw.power, t1 = tc + Math.max(0.3, Math.min(0.46, last + 0.06)), rise = end ? end.rise : 0.02;
        this.chestYaw.go(0.08 + turn * 0.62, t1); this.hipYaw.go(0.1 + turn * 0.42, t1); this.yaw.go(b.yaw + turn * 0.12, t1); this.tz.go(b.Z + rise * (0.4 + 0.6 * p) * (sw.spec.crouch > 0.6 ? 0.4 : 1), t1); this.hy.go(b.hy, t1); this.ty.go(b.Y, t1);
        this.after(end?.legs ?? 'stay', sw, t, t1);
      } else if (this.stage === 2 && t > tc + (end ? last + end.hold * (0.7 + 0.6 * this.seed) : 0.7)) {
        // and out of it again, standing up to watch where it went
        this.offFrom = this.loose(t); this.against(this.bat, this.from); this.stage = 3; this.tEase = t; this.settle(t);
      }
    }
    // a ball let go is soon past: he stands up again and looks back at it
    if ((this.mode === 'leave' || this.mode === 'duck') && t > this.tMode + (this.mode === 'duck' ? 0.95 : 1.15)) this.hold(t);
    const P = this.pose, m = this.m, k = this.rig.scale;
    const hx = this.hx.x, hy = this.hy.x, X = this.tx.x, Y = this.ty.x, Z = this.tz.x, yaw = this.yaw.x, hipYaw = this.hipYaw.x, chestYaw = this.chestYaw.x;
    // never quite still while he waits: weight from foot to foot, a breath, the knees giving a little; the head hardly moves
    const idle = this.mode === 'guard' || this.mode === 'hold' ? 1 : this.mode === 'ready' ? 0.5 : this.mode === 'stroke' && sw ? smooth(sw.tContact + 0.35, sw.tContact + 0.9, t) : 0, s = this.seed, sway = wander(t * 1.7, s, 1) * 0.013 * idle, dip = (0.5 + 0.5 * wander(t * 1.3, s, 2)) * 0.012 * idle, breath = Math.sin(t * (1.6 + 0.5 * s) + s * 9) * 0.004 * idle;
    const T = this.trunk; T[0] = hx + sway; T[1] = hy + wander(t * 1.1, s, 3) * 0.007 * idle; T[2] = X + sway * 0.35; T[3] = Y; T[4] = Z - dip * 0.35 + breath; T[5] = yaw; T[6] = hipYaw; T[7] = chestYaw + sway * 0.8; T[8] = dip * 0.65;
    this.stand(P);
     P.time = t; P.level = 0.9; P.gaze = true; P.gx = this.watch[0]; P.gy = this.watch[1]; P.gz = this.watch[2];
    P.look = true; this.follow(P, dt);
    let need = 0, held = 0;
    for (let i = 0; i < 2; i++) {
      const st = this.feet[i], u = st.u, F = P.feet[(i === 0) === (m > 0) ? 0 : 1], lift = st.z, heel = i === 1 && this.mode === 'guard' ? 0.1 * Math.max(0, sway * 70) : 0;
      // the front foot is the left one of a right-hander
      setFoot(F, st.x.x, st.y.x * m, st.h.x * m, lift, st.p.x + heel + st.droop, lift < 0.02, st.k.x);
      const lack = shortfall(P, F === P.feet[1] ? 1 : 0, k);
      if (F.planted) held = Math.max(held, lack);
      need = Math.max(need, lack * (F.planted ? 1 : Math.max(smooth(0.3, 0.9, u), 1 - smooth(0, 0.4, u))));
    }
    // the hips are already on their way down while a long stride is in the air, and come up again in their own time
    if (!(dt > 0 && dt < 0.1)) { this.sag = need; this.sagV = 0; }
    else { const y = need > this.sag ? 44 : 14, j = this.sag - need, q = this.sagV + j * y, e = Math.exp(-y * dt); this.sag = clamp(need + (j + q * dt) * e, this.sag - 2.2 * dt, this.sag + 2.2 * dt); this.sagV = clamp((this.sagV - q * y * dt) * e, -2.2, 2.2); }
    // and never higher than the leg he stands on lets them be
    // (a foot come down out of reach pulls him down to it quickly, not at once)
    if (held > this.sag) this.sag = dt > 0 && dt < 0.1 ? Math.min(held, this.sag + 4.2 * dt) : held;
    P.pz -= this.sag;
    this.held = this.loose(t);
    this.batAt(t, this.bat);
    this.hold2(P, t);
    // bat on ball: there the hands have to be, and what the plan did not foresee the body makes up for
    const from = sw !== null && this.mode === 'stroke' ? Math.abs(t - sw.tContact) : 9;
    P.rush = this.mode === 'raw' || from < 0.17; P.stretch = this.mode === 'raw' ? 0.3 : 0.3 * smooth(0.165, 0.045, from);
    solveRig(P, this.rig);
    // away from the ball it is the other way round: the bat goes where the top hand can take it
    if (this.mode !== 'raw' && from > 0.045) {
      const g = fistAt(this.rig, m > 0 ? 0 : 1, _p), a = qRotate(this.bat.q, 0, 1, 0, _q), near = smooth(0.045, 0.1, from);
      for (let i = 0; i < 3; i++) this.bat.p[i] += (g[i] - this.bat.p[i] - a[i] * TOP_HAND) * near;
    }
    this.solve(dt);
    // the bat stays where it is in the hand when he lets go with the other one
    this.rig.tilt = 0; this.rig.held = m > 0 ? BOTTOM_HAND : TOP_HAND; this.rig.heldT = t;
  }

  /** Hands on the bat: both, or the top one alone while the other goes to where a free arm goes. */
  private hold2(P: BodyPose, t: number): void {
    const sw = this.swing, T = this.trunk, m = this.m, stroke = this.mode === 'stroke' && sw !== null, turn = T[5] + T[6] + T[7];
    gripBat(P, this.bat, this.hand, stroke ? smooth(sw.tContact - 0.2, sw.tContact, t) : 0, stroke ? clamp(turn + 1.35, 0, 1.7) * smooth(sw.tContact - 0.03, sw.tContact + 0.2, t) : 0);
    const off = this.loose(t);
    if (off < 0.001) return;
    const A = P.arms[m > 0 ? 1 : 0], k = this.rig.scale, c = Math.cos(turn), s = Math.sin(turn), easy = this.mode === 'hold' || (stroke && this.stage === 3) ? 1 : 0;
    // standing easy it goes to the hip; out of a flourish it swings out to the side
    const f = (easy ? 0.1 : 0.2) * k, l = (easy ? -0.235 : -0.46) * k, u = (easy ? -0.42 : -0.3) * k;
    let x = T[2] + f * c - l * s, y = (T[3] + f * s + l * c) * m, z = T[4] + u;
    const to = this.mode === 'guard' ? this.style.touch?.[this.touched] : undefined;
    if (to) {
      // his own pad, thigh guard or the grille of the helmet, as they are now
      const front = m > 0;
      if (to === 'helmet') jointAt(this.rig, B.HEAD, _n, 0.02, 0.03, -0.18); else jointAt(this.rig, front ? B.SHIN_L : B.SHIN_R, _n, 0, to === 'pad' ? 0 : 0.22, -0.13);
      x = _n[0]; y = _n[1]; z = _n[2];
    }
    A.x = lerp(A.x, x, off); A.y = lerp(A.y, y, off); A.z = lerp(A.z, z, off); A.set = 1 - off; A.held = A.set > 0.01; A.fixed = off < 0.02; A.grip = lerp(0.92, 0.3, off);
    // the elbow of a hand on the hip points out and back
    A.px = lerp(A.px, 0.7 * s - 0.5 * c, off); A.py = lerp(A.py, (-0.7 * c - 0.5 * s) * m, off); A.pz = lerp(A.pz, -0.45, off);
  }

  /** The legs once the ball has gone: a dragged toe, a pivot, a leg swung round, both heels off the ground. */
  private after(legs: Legs, sw: Swing, t: number, t1: number): void {
    const b = this.body, [f, r] = this.feet, p = sw.power, full = sw.frontFoot && sw.spec.crouch < 0.5;
    let hx = b.hx, X = b.X;
    if (legs === 'pivot' || (b.open && legs !== 'swivel')) { X = hx - 0.05; r.to(r.x1 + 0.06, r.y1 + 0.02, r.h1 + 0.7, 0.85, t + 0.01, t + 0.34, 0, 0.2); }
    else if (legs === 'swivel') {
      // round on the ball of the back foot, the front leg off the ground and down again behind him
      X = hx - 0.03; r.to(r.x1, r.y1, r.h1 + 0.85, 0.7, t, t + 0.36, 0, 0.1); f.to(r.x1 - 0.1, r.y1 + 0.42, f.h1 + 1.1, 0.1, t + 0.02, t + 0.48, 0, 2.4);
    } else if (legs === 'toes') { r.to(r.x1, r.y1, r.h1 + 0.25, 0.8, t, t + 0.2, 0, 0.1); f.to(f.x1 + 0.02, f.y1, f.h1 + 0.2, 0.55, t, t + 0.22, 0, 0.2); }
    else if (legs === 'through' && full) {
      // and the hips go over the foot that comes through, however far out the front leg was cleared
      const wide = clamp(f.y1 + 0.24 - b.hy - 0.3, 0, 0.4); r.to(f.x1 + 0.18, f.y1 + 0.24, -0.7, 0, t + 0.1, t + 0.52); hx += 0.2; X += 0.12;
      this.hy.go(b.hy + wide, t1); this.ty.go(b.Y + wide, t1);
    }
    else if (legs === 'cross' && full) { r.to(r.x1 + 0.16, r.y1 + 0.08, r.h1 + 0.75, 0.8, t + 0.02, t + 0.36, 0, 0.3); hx += 0.05; X += 0.03; }
    else if (full) { hx += (legs === 'drag' ? 0.1 : 0.05) * p; X += (legs === 'drag' ? 0.09 : 0.05) * p; if (legs === 'drag') r.to(r.x1 + 0.3 * p, r.y1 - 0.05, -1.2, 1.0, t + 0.02, t + 0.4, 0, 0.25); }
    this.hx.go(hx, t1); this.tx.go(X, t1);
  }

  /** The eyes go straight to the ball; the head turns after them as fast as a neck can, also when the ball flies past him. */
  private follow(P: BodyPose, dt: number): void {
    const e = this.facing, r = this.rig;
    jointAt(r, B.HEAD, _p, 0, 0.09, -0.08);
    _q[0] = this.watch[0] - _p[0]; _q[1] = this.watch[1] - _p[1]; _q[2] = this.watch[2] - _p[2];
    const l = Math.hypot(_q[0], _q[1], _q[2]) || 1; for (let i = 0; i < 3; i++) _q[i] /= l;
    const a = Math.acos(clamp(e[0] * _q[0] + e[1] * _q[1] + e[2] * _q[2], -1, 1));
    if (!(dt > 0 && dt < 0.12) || e[0] === 0 && e[1] === 0 && e[2] === 0) { for (let i = 0; i < 3; i++) e[i] = _q[i]; }
    else if (a > 1e-4 && a < 3.1) {
      const go = Math.min(a * (1 - Math.exp(-32 * dt)), NECK * dt), w0 = Math.sin(a - go) / Math.sin(a), w1 = Math.sin(go) / Math.sin(a);
      for (let i = 0; i < 3; i++) e[i] = e[i] * w0 + _q[i] * w1;
    }
    P.lx = _p[0] + e[0] * 8; P.ly = _p[1] + e[1] * 8; P.lz = _p[2] + e[2] * 8;
  }

  private stand(P: BodyPose): void { const T = this.trunk; this.compose(P, T[0], T[1], T[2], T[3], T[4], T[5], T[6], T[7]); P.pz -= T[8]; }

  /** Lean and bend that carry the shoulders from over the hips to where they are wanted. */
  private compose(P: BodyPose, hx: number, hy: number, X: number, Y: number, Z: number, yaw: number, hipYaw: number, chestYaw: number): void {
    const m = this.m, k = this.rig.scale, c = Math.cos(yaw), s = Math.sin(yaw), dx = X - hx, dy = Y - hy, f = dx * c + dy * s, l = -dx * s + dy * c, L = TORSO * k;
    const plan = Math.min(0.93, Math.hypot(f, l) / L), up = L * Math.sqrt(1 - plan * plan);
    const lean = Math.atan2(f, up), bend = -Math.atan2(l, Math.hypot(f, up));
    P.yaw = yaw * m; P.px = hx; P.py = hy * m; P.pz = Math.min(Z - up, 0.955 * k);
    P.hipYaw = hipYaw * m; P.hipLean = lean * 0.5; P.hipBend = bend * 0.5 * m; P.chestYaw = chestYaw * m; P.chestLean = lean * 0.72; P.chestBend = bend * 0.72 * m;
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
    // where the shoulders are, leaving out what reaching for the ball has moved them by
    pulled(r, this.pose.yaw, _n);
    for (let i = 0; i < 2; i++) { const J = this.joints[i], T = this.trunk; jointAt(r, (i === 0 ? front : back) ? B.UARM_R : B.UARM_L, J); J[0] -= T[2] + _n[0]; J[1] -= T[3] * this.m + _n[1]; J[2] -= T[4] + _n[2]; }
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

const _w = makePose(), _u = makePose(), _g: Vec3 = [0, 0, 0], _e: Vec3 = [0, 0, 0], _fin: Vec3 = [0, 0, 0], _h: [number, number, number] = [0, 0, 0], _l: [number, number, number] = [0, 0, 0];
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
/** Where each fist sits along the handle, and how the palm lies diagonally across it. */
const TOP_HAND = -0.078, BOTTOM_HAND = 0.03, ONE_HAND = -0.03, SLANT = 0.85;
/** How fast a head turns at most, rad/s. */
const NECK = 11;
/** Moments around contact at which the bat has to be within reach of both hands, s. */
const MEET = [-0.085, 0.05, -0.055, 0.02, -0.025, 0] as const;
/** Seconds from the end of a follow-through to standing easy. */
const EASE = 0.85;

/** Puts both hands on the handle: thumbs towards the toe, palms facing each other, the front elbow high into a drive. */
/** How far a rig had to move its hips from where they were wanted to get the hands to their places, in the pitch frame. */
function pulled(r: Rig, yaw: number, out: Vec3): Vec3 {
  const D = r.drawn, c = Math.cos(yaw), s = Math.sin(yaw), k = r.scale;
  out[0] = (D[0] * s - D[2] * c) * k; out[1] = (-D[0] * c - D[2] * s) * k; out[2] = D[1] * k;
  return out;
}
const WRISTS: [Vec3, Vec3] = [[0, 0, 0], [0, 0, 0]], _f: Vec3 = [0, 0, 0], _m: Vec3 = [0, 0, 0];
/** Where the wrist of a hand on the handle is: the arm has to reach that far, and the hand does the rest. */
function wristAt(bat: Pose, top: boolean, m: number, k: number, out: Vec3): Vec3 {
  const c = Math.cos(SLANT), s = Math.sin(SLANT), g = top ? -0.85 : 0.85, at = top ? TOP_HAND : BOTTOM_HAND;
  _f[0] = -c * m; _f[1] = s; _f[2] = 0; _m[0] = -0.4 * m; _m[1] = 0; _m[2] = g;
  const d = _m[0] * _f[0], x = _m[0] - _f[0] * d, y = -_f[1] * d, l = (k * FIST) / Math.hypot(x, y, g);
  qRotate(bat.q, -_f[0] * PALM * k - x * l, at - _f[1] * PALM * k - y * l, -g * l, out);
  out[0] += bat.p[0]; out[1] += bat.p[1]; out[2] += bat.p[2];
  return out;
}
export function gripBat(P: BodyPose, bat: Pose, hand: Hand, drive = 0, turn = 0): void {
  const m = hand === 'left' ? -1 : 1, top = m > 0 ? 0 : 1;
  qRotate(bat.q, 0, 1, 0, _ax); qRotate(bat.q, 0, 0, 1, _fc); qRotate(bat.q, m, 0, 0, _sd);
  const c = Math.cos(SLANT), s = Math.sin(SLANT), tc = Math.cos(turn), ts = Math.sin(turn);
  for (let h = 0; h < 2; h++) {
    const isTop = h === top, A = P.arms[h], at = isTop ? TOP_HAND : BOTTOM_HAND, sg = isTop ? -1 : 1;
    // elbows: the top one leads towards the bowler, the bottom one stays in by the ribs
    // and both come round with a trunk that has turned by `turn`
    const ex = isTop ? 0.55 + 0.35 * drive : -0.35, ey = isTop ? -0.1 : 0.35, px = ex * tc - ey * ts, py = (ex * ts + ey * tc) * m, pz = isTop ? -0.5 + 0.55 * drive : -0.85;
    reachArm(A, bat.p[0] + _ax[0] * at, bat.p[1] + _ax[1] * at, bat.p[2] + _ax[2] * at, px, py, pz, 0.92); A.fixed = true;
    orientHand(A,
      -c * _sd[0] + s * _ax[0], -c * _sd[1] + s * _ax[1], -c * _sd[2] + s * _ax[2],
      sg * _fc[0] * 0.85 - _sd[0] * 0.4, sg * _fc[1] * 0.85 - _sd[1] * 0.4, sg * _fc[2] * 0.85 - _sd[2] * 0.4);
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
