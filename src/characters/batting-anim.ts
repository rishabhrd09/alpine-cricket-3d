// The batter's body: guard, trigger movement, stride, stroke, follow-through, leave, sway and duck.
//
// The bat leads and the body follows. A stroke is planned as an arc of the bat (see cricket-swing.ts); from where the
// hands will be at contact this works back to the chest, the hips and the feet, so a wide ball draws the batter across and
// a full one draws a long stride. The solved skeleton then gives the shapes the ball can hit: pads, thighs, gloves, body
// and helmet. An lbw is therefore never decided here: the ball either gets past the bat into a pad or it does not.
//
// Written for a right-hander with the off side at -y; a left-hander is the mirror image.
import { clamp, clamp01, lerp, smooth } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { BALL, BAT, copyPose, lerpPose, makeCapsule, makePose, qRotate } from '../physics/cricket-ball.ts';
import type { Capsule, Pose } from '../physics/cricket-ball.ts';
import { basisToQuat, batFromAxis, swingPose } from '../physics/cricket-swing.ts';
import type { Swing } from '../physics/cricket-swing.ts';
import type { Hand } from '../physics/cricket-rules.ts';
import { hash, wander } from './motion-body.ts';
import { ARM, B, boneDir, fistAt, jointAt, makeBodyPose, makeRig, orientHand, reachArm, setFoot, shortfall, solveRig } from './skeleton.ts';
import type { BodyPose, Rig } from './skeleton.ts';

export type BodyPart = 'pad' | 'thigh' | 'body' | 'helmet' | 'glove' | 'arm';
export interface PartShape { part: BodyPart; front: boolean; shape: Capsule }

/** Hips to the middle of the shoulders. */
const TORSO = 0.457;

// ---------------------------------------------------------------------------------------------------------------------
// What the body does for each stroke, seen at contact

type Footwork = 'stride' | 'press' | 'back' | 'open' | 'cut' | 'kneel' | 'crouch';
interface BodySpec {
  /** facing at contact: -PI/2 is side-on (chest to the off side), 0 chest-on to the bowler */ yaw: number;
  /** hands from the middle of the shoulders at contact: forward, to the left, down */ f: number; l: number; d: number;
  /** how far the shoulders come round after contact */ turn: number;
  feet: Footwork;
  /** share of the weight on the front foot */ weight: number;
}
const S = (yaw: number, f: number, l: number, d: number, turn: number, feet: Footwork, weight = 0.62): BodySpec => ({ yaw, f, l, d, turn, feet, weight });
const BODY: Record<string, BodySpec> = {
  defence: S(-1.38, 0.24, 0.1, 0.4, 0.05, 'stride', 0.66), backdefence: S(-1.42, 0.27, 0.06, 0.24, 0.04, 'back', 0.42),
  drive: S(-1.32, 0.25, 0.12, 0.42, 0.6, 'stride', 0.68), ondrive: S(-1.12, 0.25, 0.12, 0.42, 0.55, 'stride', 0.68), coverdrive: S(-1.42, 0.27, 0.12, 0.42, 0.62, 'stride', 0.7), squaredrive: S(-1.55, 0.32, 0.1, 0.4, 0.45, 'stride', 0.68),
  latecut: S(-2.0, 0.44, -0.04, 0.12, -0.12, 'cut', 0.42), cut: S(-1.72, 0.43, -0.02, 0.24, 0.35, 'cut', 0.42), pull: S(-0.42, 0.42, 0.02, 0.2, 0.85, 'open', 0.45), hook: S(-0.5, 0.4, 0.02, 0.08, 1.0, 'open', 0.42),
  glance: S(-1.1, 0.26, 0.1, 0.4, 0.3, 'press', 0.62), flick: S(-1.05, 0.26, 0.1, 0.42, 0.6, 'press', 0.64),
  sweep: S(-0.62, 0.42, 0.06, 0.28, 0.6, 'kneel', 0.7), reversesweep: S(-0.9, 0.42, 0.0, 0.28, -0.35, 'kneel', 0.7), slogsweep: S(-0.6, 0.42, 0.06, 0.3, 0.95, 'kneel', 0.68),
  scoop: S(-0.2, 0.3, 0.04, 0.34, 0.1, 'crouch', 0.62), loft: S(-1.3, 0.25, 0.12, 0.43, 0.85, 'stride', 0.6), insideout: S(-1.5, 0.3, 0.1, 0.42, 0.6, 'stride', 0.56),
};

/** A value that eases towards its target without ever jerking (critically damped spring). */
class Ease {
  x = 0; v = 0; to = 0;
  set(x: number): void { this.x = this.to = x; this.v = 0; }
  step(dt: number, halfLife: number): number {
    const y = (2 * 0.6931 * 2) / halfLife / 2, j0 = this.x - this.to, j1 = this.v + j0 * y, e = Math.exp(-y * dt);
    this.x = e * (j0 + j1 * dt) + this.to; this.v = e * (this.v - j1 * y * dt);
    return this.x;
  }
}

interface Step { x0: number; y0: number; h0: number; p0: number; x1: number; y1: number; h1: number; p1: number; t0: number; t1: number; k0: number; k1: number; /** height when it began, and how high it goes: 1 a step, less a drag of the toe */ z0: number; high: number }
const mkStep = (): Step => ({ x0: 0, y0: 0, h0: 0, p0: 0, x1: 0, y1: 0, h1: 0, p1: 0, t0: -2, t1: -1, k0: 0, k1: 0, z0: 0, high: 1 });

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
  private readonly from: Pose = makePose();
  private blendTo = 0;
  private readonly a: Pose = makePose();
  private readonly guardBat: Pose = makePose();
  private readonly readyBat: Pose = makePose();
  private readonly restBat: Pose = makePose();
  private readonly rawBat: Pose = makePose();
  private readonly feet: [Step, Step] = [mkStep(), mkStep()];      // front, back
  private readonly hx = new Ease(); private readonly hy = new Ease(); private readonly yaw = new Ease(); private readonly hipYaw = new Ease(); private readonly chestYaw = new Ease();
  private readonly tx = new Ease(); private readonly ty = new Ease(); private readonly tz = new Ease();
  private elbow = 0;
  private fx = 1; private fy = 0; private fz = 0;
  private stage = 0;
  /** when he began to come out of the follow-through */ private tEase = 0;
  /** individual habits, 0..1 */ private readonly seed: number;
  private readonly midBat: Pose = makePose();

  constructor(scale = 1) {
    this.rig = makeRig(scale); this.trial = makeRig(scale); this.seed = hash(scale * 173.3);
    const part = (p: BodyPart, front: boolean, r: number): PartShape => ({ part: p, front, shape: makeCapsule(r) });
    this.parts = [part('pad', true, 0.086), part('pad', false, 0.086), part('thigh', true, 0.092), part('thigh', false, 0.092), part('body', true, 0.15), part('helmet', true, 0.135), part('glove', true, 0.05), part('glove', false, 0.05), part('arm', true, 0.045), part('arm', false, 0.045)];
  }

  /** Takes guard. */
  reset(hand: Hand, t: number): void {
    this.hand = hand; this.m = hand === 'left' ? -1 : 1;
    this.mode = 'guard'; this.t = this.tMode = t; this.swing = null; this.advanced = 0; this.stage = 0; this.elbow = 0;
    const g = this.guardX, y = this.guardY;
    this.place(0, 1.4 + g, 0.31 + y, -1.2, 0, t); this.place(1, 0.98 + g, 0.33 + y, -1.62, 0, t);
    this.hx.set(1.2 + g); this.hy.set(0.44 + y); this.yaw.set(-1.5); this.hipYaw.set(0.1); this.chestYaw.set(0.22);
    this.tx.set(1.24 + g); this.ty.set(0.22 + y); this.tz.set(1.31 * this.rig.scale);
    this.rest();
    copyPose(this.bat, this.guardBat); this.blendTo = t - 1;
    solveRig(this.pose, this.rig); this.solve(1 / 60);
  }

  /** Walks across the crease between balls. */
  moveGuard(dx: number, dy: number): void {
    if (this.mode !== 'guard') return;
    this.guardX = clamp(this.guardX + dx, -0.35, 0.75); this.guardY = clamp(this.guardY + dy, -0.55, 0.45);
    const g = this.guardX, y = this.guardY, t = this.t;
    // shuffle a foot whenever it is left far enough behind
    for (const [i, x0, y0] of [[0, 1.4 + g, 0.31 + y], [1, 0.98 + g, 0.33 + y]] as const) { const s = this.feet[i]; if (t >= s.t1 && Math.hypot(s.x1 - x0, s.y1 - y0) > 0.05 && t >= this.feet[1 - i].t1 - 0.05) this.step(i, x0, y0, s.h1, 0, t, t + 0.16); }
    this.hx.to = 1.2 + g; this.hy.to = 0.44 + y; this.tx.to = 1.24 + g; this.ty.to = 0.22 + y;
    this.rest();
  }

  private rest(): void {
    const g = this.guardX, y = this.guardY, m = this.m;
    batFromAxis([1.13 + g, (0.13 + y) * m, 0.8], [-0.17, -0.16 * m, -0.97], [1, -0.12 * m, 0], this.guardBat);
    batFromAxis([1.02 + g, (0.17 + y) * m, 1.03], [-0.72, -0.2 * m, 0.66], [0.55, -0.3 * m, 0.7], this.readyBat);
    batFromAxis([1.3 + g, (0.1 + y) * m, 0.86], [-0.05, -0.35 * m, -0.93], [1, 0.1 * m, 0], this.restBat);
  }

  /** The bowler is into his delivery stride: bat up, and the small first movement. */
  ready(t: number, trigger: 'back-and-across' | 'press' | 'still' = 'back-and-across'): void {
    if (this.mode !== 'guard') return;
    this.enter('ready', t, 0.3);
    const g = this.guardX, y = this.guardY;
    if (trigger === 'back-and-across') {
      this.step(1, 0.8 + g, 0.19 + y, -1.7, 0, t, t + 0.18); this.step(0, 1.27 + g, 0.21 + y, -1.15, 0.12, t + 0.1, t + 0.28);
      this.hx.to = 1.02 + g; this.hy.to = 0.32 + y; this.tx.to = 1.06 + g; this.ty.to = 0.11 + y;
    } else if (trigger === 'press') {
      this.step(0, 1.56 + g, 0.24 + y, -1.05, 0, t, t + 0.2);
      this.hx.to = 1.28 + g; this.hy.to = 0.4 + y; this.tx.to = 1.34 + g; this.ty.to = 0.18 + y;
    }
    this.chestYaw.to = 0.02; this.tz.to = 1.3 * this.rig.scale;
  }

  /** Plays a stroke whose arc has been planned. */
  play(sw: Swing, t: number): void {
    this.enter('stroke', t, 0);
    this.swing = sw; this.stage = 0;
    this.blendTo = Math.max(t + 0.03, Math.min(sw.t0 + 0.04, sw.tContact - 0.05));
    const spec = BODY[sw.kind], m = this.m, k = this.rig.scale;
    // hands at contact, right-handed frame
    const g = sw.r - BAT.sweet, hx = sw.pivot[0] + sw.rv[0] * g, hy = (sw.pivot[1] + sw.rv[1] * g) * m, hz = sw.pivot[2] + sw.rv[2] * g;
    const cx = sw.C[0], cy = sw.C[1] * m, c = Math.cos(spec.yaw), s = Math.sin(spec.yaw), back = !sw.frontFoot && spec.feet === 'stride';
    let X = hx - spec.f * c + spec.l * s, Y = hy - spec.f * s - spec.l * c, Z = hz + spec.d;
    // given the time, the foot is down before the bat starts on its way
    const tc = sw.tContact, adv = this.advanced, land = Math.max(t + 0.12, tc - 0.055 - 0.07 * smooth(0.26, 0.42, tc - t));
    const feet: Footwork = back ? 'back' : spec.feet;
    let fx: number, fy: number, bx: number, by: number, fh = -0.95, bh = -1.6, bp = 0, fp = 0, fk = 0, bk = 0;
    if (feet === 'stride') {
      fx = clamp(cx - (sw.kind === 'defence' ? 0.24 : 0.12), 1.32 + adv, 2.12 + adv); fy = clamp(cy + (sw.kind === 'defence' ? 0.13 : 0.2), -0.72, 0.46); bx = 0.94 + adv; by = 0.32; bp = sw.kind === 'defence' ? 0.35 : 0.75;
      fh = clamp(-0.72 - sw.aim * 0.006, -1.25, -0.45);
    } else if (feet === 'press') { fx = clamp(cx - 0.34, 1.05 + adv, 1.9 + adv); fy = clamp(cy + 0.05, -0.3, 0.46); bx = 0.9 + adv; by = 0.32; bp = 0.55; fh = -0.75; }
    else if (feet === 'back') { bx = clamp(cx - 0.42, 0.34, 0.8); by = clamp(cy + 0.13, -0.5, 0.42); fx = bx + 0.26; fy = by + 0.08; bh = -1.55; fh = -1.15; fp = 0.35; }
    else if (feet === 'cut') { bx = clamp(X - 0.24, 0.34, 0.9); by = clamp(Y - 0.1, -0.3, 0.5); fx = bx + 0.5; fy = by + 0.1; bh = -1.95; fh = -1.35; fp = 0.3; }
    else if (feet === 'open') { bx = clamp(X - 0.02, 0.4, 1.0); by = Y - 0.26; fx = bx + 0.14; fy = Y + 0.34; bh = -0.85; fh = -0.1; fp = 0.15; bp = 0.2; }
    else if (feet === 'kneel') { fx = clamp(cx - 0.32, 1.3 + adv, 2.1 + adv); fy = clamp(cy + 0.36, -0.2, 0.62); bx = fx - 0.92; by = fy + 0.16; bp = 1.15; bk = -1; fh = -0.45; bh = -0.7; Z = Math.min(Z, 1.06 * k); }
    else { fx = clamp(cx - 0.2, 1.1 + adv, 1.7 + adv); fy = clamp(cy + 0.2, -0.2, 0.5); bx = fx - 0.62; by = fy + 0.12; fh = -0.4; bh = -0.9; bp = 0.5; Z = Math.min(Z, 1.12 * k); }
    // the shoulders cannot be further from the feet than the body allows
    const w = spec.weight, ax = lerp(bx, fx, w), ay = lerp(by, fy, w), dx = X - ax, dy = Y - ay, r = Math.hypot(dx, dy), lim = feet === 'kneel' ? 0.42 : 0.3;
    if (r > lim) { X = ax + (dx * lim) / r; Y = ay + (dy * lim) / r; }
    this.body.X = X; this.body.Y = Y; this.body.Z = clamp(Z, 0.8, 1.47 * k); this.body.hx = lerp(bx, fx, w) * 0.82 + X * 0.18; this.body.hy = lerp(by, fy, w) * 0.72 + (Y + 0.06) * 0.28 + 0.03; this.body.yaw = spec.yaw; this.body.turn = spec.turn; this.body.open = feet === 'open';
    const f = this.room; f[0] = fx; f[1] = fy; f[2] = bx; f[3] = by; f[4] = fh; f[5] = bh;
    this.makeRoom(sw, fp, bp);
    [fx, fy, bx, by] = f; X = this.body.X; Y = this.body.Y;
    this.step(0, fx, fy, fh, fp, Math.max(t, land - 0.26), land, fk);
    // the back foot goes first when playing back, and stays until late when going forward
    if (feet === 'back' || feet === 'cut' || feet === 'open') {
      // with time in hand the front foot follows the back one at once, and he is waiting for the ball when it comes
      this.step(1, bx, by, bh, bp, t, clamp(t + 0.2, t + 0.1, Math.max(t + 0.1, land - 0.08))); this.step(0, fx, fy, fh, fp, Math.max(t + 0.04, Math.min(land - 0.2, t + 0.09)), Math.min(land + 0.02, t + 0.32));
    }
    else this.step(1, bx, by, bh, bp, Math.max(t + 0.05, tc - 0.12), Math.max(t + 0.2, tc + 0.05), bk);
    // on the way down: weight moving, shoulders still closed
    this.hx.to = lerp(this.hx.x, this.body.hx, 0.7); this.hy.to = lerp(this.hy.x, this.body.hy, 0.7);
    this.tx.to = lerp(this.tx.x, X, 0.55); this.ty.to = lerp(this.ty.x, Y, 0.55); this.tz.to = lerp(this.tz.x, this.body.Z, 0.5);
    this.yaw.to = lerp(-1.5, spec.yaw, 0.35); this.hipYaw.to = 0.05; this.chestYaw.to = -0.22;
  }
  /** feet at contact: front x y, back x y, headings */ private readonly room: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];

  /** Shifts legs and hips until the ball can reach the bat without meeting a pad first: beside the line of a drive, behind
   *  the bat for a defensive push, inside a ball on the legs. */
  private makeRoom(sw: Swing, fp: number, bp: number): void {
    const m = this.m, f = this.room, b = this.body, R = this.trial, P = this.trialPose, front = m > 0 ? 0 : 1, legs = sw.kind === 'flick' || sw.kind === 'glance' || sw.spec.crouch > 0.6;
    let moved = 0;
    swingPose(sw, sw.tContact, this.trialBat); P.stretch = 0.3; P.look = false;
    for (let n = 0; n < 9 && moved < 0.62; n++) {
      this.compose(P, b.hx, b.hy, b.X, b.Y, b.Z, b.yaw, 0.1, 0.08);
      setFoot(P.feet[front], f[0], f[1] * m, f[4] * m, 0, fp, true); setFoot(P.feet[1 - front], f[2], f[3] * m, f[5] * m, 0, bp, true);
      gripBat(P, this.trialBat, this.hand, 1);
      solveRig(P, R);
      let worst = 0.002, k = -1, nx = 0, ny = 1;
      for (let i = 0; i < 5; i++) {
        this.axis(i, R, _p, _q);
        const d = approach(sw.C, sw.vin, _p, _q, _n), lack = this.parts[i].shape.r + BALL.radius + (i < 2 ? 0.03 : 0.045) - d;
        if (lack > worst) { worst = lack; k = i; nx = _n[0]; ny = _n[1] * m; }
      }
      if (k < 0) return;
      const l = Math.hypot(nx, ny);
      if (l < 0.02 || (ny < 0 && !legs)) { nx = -0.25; ny = 0.97; } else { nx /= l; ny /= l; }
      // stepping back is easier than stepping aside once the ball is at the body
      const s = worst * 1.12; moved += s; nx *= s; ny *= s;
      if (k === 0) { f[0] += nx; f[1] += ny; b.hx += nx * 0.45; b.hy += ny * 0.45; }
      else if (k === 1) { f[2] += nx; f[3] += ny; b.hx += nx * 0.4; b.hy += ny * 0.4; }
      else { b.hx += nx; b.hy += ny; b.X += nx * 0.8; b.Y += ny * 0.8; f[0] += nx * 0.55; f[1] += ny * 0.55; f[2] += nx * 0.55; f[3] += ny * 0.55; }
    }
  }
  private readonly trial: Rig;
  private readonly trialBat: Pose = makePose();
  private readonly trialPose: BodyPose = makeBodyPose();

  /** how far the hips have come down for the length of the stride */ private sag = 0; /** how far the trunk has moved to give the arms room */ private shiftX = 0; private shiftY = 0; private shiftZ = 0; private readonly soon = makePose(); /** hips, shoulders, turns and dip of this moment */ private readonly trunk = new Float64Array(9); /** where the head points */ private readonly facing: Vec3 = [0, 0, 0];
  private readonly body = { X: 0, Y: 0, Z: 0, hx: 0, hy: 0, yaw: 0, turn: 0, open: false };

  /** Lets it go: hands high inside the line, or swaying back from a short one. */
  leave(t: number, line: number, height: number): void {
    this.enter('leave', t, 0.16);
    const y = line * this.m, away = height > 1.25;
    batFromAxis([1.12 + this.guardX + this.advanced, 0.34 * this.m, 1.27], [-0.42, 0.2 * this.m, 0.88], [0.5, -0.75 * this.m, 0.3], this.a);
    // to a short ball the hands drop and the head sways back out of its way
    if (away) { batFromAxis([0.98, 0.52 * this.m, 0.82], [-0.32, 0.3 * this.m, -0.88], [0.9, -0.3 * this.m, 0], this.a); this.hx.to -= 0.1; this.hy.to = 0.46; this.tx.to = this.hx.to - 0.2; this.ty.to = 0.4; this.tz.to = 1.2 * this.rig.scale; this.chestYaw.to = 0.1; }
    else {
      const fx = 1.62 + this.advanced, fy = clamp(y + 0.32, -0.25, 0.35);
      this.step(0, fx, fy, -1.05, 0, t, t + 0.24); this.hx.to = 1.32 + this.advanced; this.hy.to = 0.36; this.tx.to = 1.4 + this.advanced; this.ty.to = 0.2; this.tz.to = 1.3 * this.rig.scale; this.chestYaw.to = 0.05;
    }
  }

  /** Gets under a bouncer. */
  duck(t: number): void {
    this.enter('duck', t, 0.14);
    batFromAxis([1.2, 0.02 * this.m, 0.62], [-0.55, -0.42 * this.m, -0.42], [0.6, -0.3 * this.m, -0.7], this.a);
    this.hx.to = 1.0; this.hy.to = 0.48; this.tx.to = 1.18; this.ty.to = 0.2; this.tz.to = 0.86 * this.rig.scale; this.chestYaw.to = 0.1;
    this.step(0, 1.38, 0.26, -1.1, 0, t, t + 0.12); this.step(1, 0.82, 0.38, -1.6, 0.7, t, t + 0.14);
  }

  /** Comes down the pitch towards the bowler; returns the time it takes. */
  advance(t: number, distance: number): number {
    const d = clamp(distance, 0, 1.7), dur = 0.2 + d * 0.16;
    if (this.mode === 'guard') this.ready(t, 'still');
    this.advanced = d;
    this.step(1, 1.42 + d * 0.62, 0.3, -1.5, 0.2, t, t + dur * 0.55); this.step(0, 1.45 + d, 0.24, -1.05, 0, t + dur * 0.4, t + dur);
    this.hx.to = 1.2 + d; this.tx.to = 1.28 + d; this.hy.to = 0.4; this.ty.to = 0.18;
    return dur;
  }

  /** Follows a tracked bat exactly; `stride` 0..1 and `sway` come from the player's own hips. */
  raw(pose: Pose, stride: number, sway: number, t: number): void {
    if (this.mode !== 'raw') { this.enter('raw', t, 0.12); }
    copyPose(this.rawBat, pose);
    const m = this.m, x = 1.24 + 0.5 * stride, y = clamp((pose.p[1] * m) + 0.12 + sway * 0.3, -0.35, 0.6);
    const f = this.feet[0];
    if (t >= f.t1 && Math.hypot(f.x1 - (1.4 + 0.5 * stride), f.y1 - (y + 0.02)) > 0.14) this.step(0, 1.4 + 0.5 * stride, y + 0.02, -1.1, 0, t, t + 0.18);
    const b = this.feet[1];
    if (t >= b.t1 && t > f.t1 - 0.04 && Math.hypot(b.x1 - (0.96 + 0.05 * stride), b.y1 - (y + 0.1)) > 0.2) this.step(1, 0.96 + 0.05 * stride, y + 0.1, -1.6, 0.2 * stride, t, t + 0.18);
    this.hx.to = x - 0.02; this.hy.to = y + 0.14; this.tx.to = x + 0.02; this.ty.to = y - 0.04;
    const ax = qRotate(pose.q, 0, 1, 0, _v), through = clamp(ax[0], -1, 1);
    this.yaw.to = -1.5; this.chestYaw.to = 0.15 + 0.35 * through; this.hipYaw.to = 0.1 + 0.2 * through; this.tz.to = 1.31 * this.rig.scale;
  }

  /** Back to standing easy, bat grounded or in the crook of the arm. */
  hold(t: number): void {
    if (this.mode === 'hold') return;
    const easy = this.mode === 'stroke' && this.stage === 3;
    this.enter('hold', t, easy ? Math.max(0.3, this.tEase + EASE - t) : 0.6);
    if (!easy) { this.settle(t); copyPose(this.midBat, this.restBat); }
  }

  private settle(t: number): void {
    const x = this.feet[1].x1, y = this.feet[1].y1, X = Math.max(x, 0.9);
    this.step(1, X, y, -1.5, 0, t, t + 0.25); this.step(0, X + 0.42, clamp(this.feet[0].y1, y - 0.12, y + 0.12), -1.1, 0, t + 0.12, t + 0.4);
    this.hx.to = X + 0.22; this.hy.to = y + 0.1; this.tx.to = X + 0.25; this.ty.to = y - 0.06; this.tz.to = 1.4 * this.rig.scale; this.yaw.to = -1.35; this.hipYaw.to = 0.1; this.chestYaw.to = 0.25;
    batFromAxis([X + 0.26, (y - 0.16) * this.m, 0.88], [0.02, -0.3 * this.m, -0.95], [1, 0, 0], this.restBat);
    // on the way down from a high finish the bat comes round in front of him, toe up
    batFromAxis([X + 0.42, (y - 0.3) * this.m, 1.12], [0.45, -0.35 * this.m, 0.6], [0.6, -0.5 * this.m, -0.5], this.midBat);
  }

  private enter(mode: BatterMode, t: number, blend: number): void {
    copyPose(this.from, this.bat);
    this.mode = mode; this.tMode = t; this.blendTo = t + blend;
  }
  private place(i: 0 | 1, x: number, y: number, h: number, p: number, t: number): void { Object.assign(this.feet[i], { x0: x, y0: y, h0: h, p0: p, x1: x, y1: y, h1: h, p1: p, t0: t - 2, t1: t - 1, k0: 0, k1: 0, z0: 0, high: 1 }); }
  private step(i: 0 | 1, x: number, y: number, h: number, p: number, t0: number, t1: number, knee = 0, high = 1): void {
    const s = this.feet[i], z = this.lift(s, this.t), u = clamp01((this.t - s.t0) / (s.t1 - s.t0)), e = u * u * (3 - 2 * u);
    s.x0 = lerp(s.x0, s.x1, e); s.y0 = lerp(s.y0, s.y1, e); s.h0 = lerp(s.h0, s.h1, e); s.p0 = lerp(s.p0, s.p1, e); s.k0 = lerp(s.k0, s.k1, e);
    s.x1 = x; s.y1 = y; s.h1 = h; s.p1 = p; s.t0 = t0; s.t1 = Math.max(t0 + 0.05, t1); s.k1 = knee; s.z0 = z; s.high = high;
  }
  /** Height of a stepping foot. */
  private lift(s: Step, t: number): number {
    const u = clamp01((t - s.t0) / (s.t1 - s.t0)), d = Math.hypot(s.x1 - s.x0, s.y1 - s.y0);
    return s.z0 * (1 - smooth(0, 0.6, u)) + (u > 0 && u < 1 && d > 0.03 ? Math.sin(Math.PI * Math.pow(u, 0.85)) * Math.min(0.11, 0.025 + d * 0.12) * s.high : 0);
  }

  /** The bat at a time at or a little after the last update: safe to call for every physics step. */
  batAt(t: number, out: Pose): Pose {
    const sw = this.swing;
    if (this.mode === 'stroke' && sw) {
      if (this.stage === 3) return this.easeBat(t, out);
      swingPose(sw, t, out);
      // the arc was planned about where the shoulders will be at contact; until they get there it comes along with them
      const w = smooth(sw.tContact - 0.06, sw.tContact - 0.2, t);
      if (w > 0) { out.p[0] += (this.tx.x - this.body.X) * w; out.p[1] += (this.ty.x - this.body.Y) * this.m * w; out.p[2] += (this.tz.x - this.body.Z) * w * 0.5; }
      if (t < this.blendTo) lerpPose(this.from, out, smooth(this.tMode, this.blendTo, t), out);
      return out;
    }
    const target = this.mode === 'guard' ? this.guardBat : this.mode === 'ready' ? this.readyBat : this.mode === 'raw' ? this.rawBat : this.mode === 'hold' ? this.restBat : this.a;
    if (this.mode === 'guard') {
      // tapping the crease: once and wait, or twice in quick succession, each to his own rhythm
      copyPose(out, target);
      const q = t * (0.5 + 0.22 * this.seed) + this.seed * 7, c = q - Math.floor(q), twice = this.seed > 0.5, n = twice ? c / 0.27 : c / 0.34, up = n < (twice ? 2 : 1) ? Math.sin(n * Math.PI) ** 2 * (n > 1 ? 0.6 : 1) : 0;
      out.p[2] += 0.012 * up;
      // lift the toe by turning the bat about the hands
      qRotate(target.q, 0, 1, 0, _a); qRotate(target.q, 0, 0, 1, _b);
      _a[0] -= 0.09 * up; _a[2] += 0.02 * up;
      batFromAxis(out.p, _a, _b, out);
      return out;
    }
    if (t < this.blendTo) lerpPose(this.from, target, smooth(this.tMode, this.blendTo, t), out);
    else copyPose(out, target);
    if (this.mode === 'ready') { const w = smooth(0, 0.35, t - this.tMode); out.p[2] += 0.013 * w * Math.sin((t - this.tMode) * (8 + 3 * this.seed)); out.p[0] += 0.006 * w * Math.cos((t - this.tMode) * (8 + 3 * this.seed)); }
    return out;
  }
  /** Out of the follow-through: round in front of the body and down. */
  private easeBat(t: number, out: Pose): Pose {
    const u = clamp01((t - this.tEase) / EASE), a = smooth(0, 0.62, u), b = smooth(0.3, 1, u);
    lerpPose(this.from, this.midBat, a, out);
    return lerpPose(out, this.restBat, b, out);
  }

  /** Advances the body to time t and solves the skeleton. */
  update(t: number, dt: number): void {
    this.t = t;
    const sw = this.swing;
    if (this.mode === 'stroke' && sw) {
      const b = this.body;
      if (this.stage === 0 && t > sw.tContact - Math.min(0.13, sw.Td * 0.6)) {
        // into the ball: the hips open first, the shoulders are still closed
        this.stage = 1;
        this.hx.to = b.hx; this.hy.to = b.hy; this.tx.to = b.X; this.ty.to = b.Y; this.tz.to = b.Z; this.yaw.to = b.yaw; this.chestYaw.to = -0.03; this.hipYaw.to = 0.21;
      } else if (this.stage === 1 && t > sw.tContact - 0.045 && this.chestYaw.to < 0) { this.chestYaw.to = 0.05; this.hipYaw.to = 0.16; }
      else if (this.stage === 1 && t > sw.tContact + 0.015) {
        // through it: hips and shoulders come round, the weight goes on to the front foot and the back toe drags after it
        this.stage = 2;
        const back = this.feet[1], full = sw.spec.soft > 0.9 && sw.spec.crouch < 0.5;
        if (sw.frontFoot && full) { this.step(1, back.x1 + 0.3 * sw.power, back.y1 - 0.05, -1.2, 1.0, t + 0.02, t + 0.36, 0, 0.25); this.hx.to = b.hx + 0.09 * sw.power; this.tx.to = b.X + 0.07 * sw.power; }
        if (b.open) { this.tx.to = this.hx.to - 0.05; this.step(1, back.x1 + 0.06, back.y1 + 0.02, back.h1 + 0.7, 0.85, t + 0.02, t + 0.3, 0, 0.2); }
        this.chestYaw.to = 0.08 + b.turn * 0.62; this.hipYaw.to = 0.1 + b.turn * 0.42; this.yaw.to = b.yaw + b.turn * 0.12; this.tz.to = b.Z + (sw.spec.crouch > 0.6 ? 0.02 : 0.05) * sw.power;
      } else if (this.stage === 2 && t > sw.tContact + (sw.spec.crouch > 0.6 ? 1.1 : 0.62 + 0.35 * sw.power)) {
        // and out of it again, standing up to watch where it went
        this.stage = 3; this.tEase = t; copyPose(this.from, this.bat); this.settle(t);
        this.yaw.to = -1.05; this.chestYaw.to = 0.3;
      }
    }
    // a ball let go is soon past: he stands up again and looks back at it
    if ((this.mode === 'leave' || this.mode === 'duck') && t > this.tMode + (this.mode === 'duck' ? 0.95 : 1.15)) { this.enter('hold', t, 0.7); this.settle(t); copyPose(this.midBat, this.restBat); }
    const quick = (this.mode === 'stroke' && this.stage < 3) || this.mode === 'duck' || this.mode === 'leave', easing = this.mode === 'stroke' && this.stage === 3 ? smooth(1.1, 0.5, t - this.tEase) : 0;
    // out of a follow-through the trunk comes back no faster than the bat does, or it would run into the hands
    const hl = quick ? 0.055 : this.mode === 'raw' ? 0.07 : lerp(0.11, 0.19, easing);
    const P = this.pose, m = this.m, k = this.rig.scale;
    const hx = this.hx.step(dt, hl), hy = this.hy.step(dt, hl), X = this.tx.step(dt, hl), Y = this.ty.step(dt, hl), Z = this.tz.step(dt, hl), yaw = this.yaw.step(dt, hl), hipYaw = this.hipYaw.step(dt, hl), chestYaw = this.chestYaw.step(dt, hl * 0.8);
    // never quite still while he waits: weight from foot to foot, a breath, the knees giving a little; the head hardly moves
    const idle = this.mode === 'guard' || this.mode === 'hold' ? 1 : this.mode === 'ready' ? 0.5 : this.mode === 'stroke' && sw ? smooth(sw.tContact + 0.35, sw.tContact + 0.9, t) : 0, s = this.seed, sway = wander(t * 1.7, s, 1) * 0.013 * idle, dip = (0.5 + 0.5 * wander(t * 1.3, s, 2)) * 0.012 * idle, breath = Math.sin(t * (1.6 + 0.5 * s) + s * 9) * 0.004 * idle;
    const T = this.trunk; T[0] = hx + sway; T[1] = hy + wander(t * 1.1, s, 3) * 0.007 * idle; T[2] = X + sway * 0.35; T[3] = Y; T[4] = Z - dip * 0.35 + breath; T[5] = yaw; T[6] = hipYaw; T[7] = chestYaw + sway * 0.8; T[8] = dip * 0.65;
    { const q = dt > 0 && dt < 0.1 ? Math.exp(-5 * dt) : 0; this.shiftX *= q; this.shiftY *= q; this.shiftZ *= q; }
    if (this.mode === 'stroke' && sw && this.stage < 3 && dt > 0 && dt < 0.1 && t > sw.tContact - 0.2 && t < sw.tContact + 0.25) this.foresee(sw, t, dt);
    this.stand(P);
     P.time = t; P.level = 0.9; P.gaze = true; P.gx = this.watch[0]; P.gy = this.watch[1]; P.gz = this.watch[2];
    P.look = true; this.follow(P, dt);
    let need = 0;
    for (let i = 0; i < 2; i++) {
      const st = this.feet[i], u = clamp01((t - st.t0) / (st.t1 - st.t0)), e = u * u * (3 - 2 * u);
      // the front foot is the left one of a right-hander
      const F = P.feet[(i === 0) === (m > 0) ? 0 : 1], lift = this.lift(st, t), heel = i === 1 && this.mode === 'guard' ? 0.1 * Math.max(0, sway * 70) : 0;
      setFoot(F, lerp(st.x0, st.x1, e), lerp(st.y0, st.y1, e) * m, lerp(st.h0, st.h1, e) * m, lift, lerp(st.p0, st.p1, e) + heel + (u > 0 && u < 1 && lift > 0 ? 0.25 * Math.sin(Math.PI * u) : 0), lift < 0.02, lerp(st.k0, st.k1, e));
      need = Math.max(need, shortfall(P, F === P.feet[1] ? 1 : 0, k) * (F.planted ? 1 : Math.max(smooth(0.35, 0.95, u), 1 - smooth(0, 0.4, u))));
    }
    // the hips are already on their way down while a long stride is in the air, and come up again in their own time
    this.sag = Math.max(dt > 0 && dt < 0.1 ? Math.min(need, this.sag + 1.7 * dt) : need, this.sag * Math.exp(-7 * dt)); P.pz -= this.sag;
    this.batAt(t, this.bat);
    gripBat(P, this.bat, this.hand, this.mode === 'stroke' && sw ? smooth(sw.tContact - 0.2, sw.tContact, t) : 0);
    P.stretch = 0.3; P.rush = this.mode === 'raw' || (sw !== null && this.mode === 'stroke' && Math.abs(t - sw.tContact) < 0.12);
    solveRig(P, this.rig);
    // The bat goes where the stroke takes it. If an arm cannot fold or reach that far, the shoulders make room for it.
    // As fast as shoulders move, though: away from the moment of contact a hand may trail the handle for a frame or two.
    const x0 = this.shiftX, y0 = this.shiftY, far0 = dt > 0 && dt < 0.1 && !(sw && Math.abs(t - sw.tContact) < 0.06) ? 1.8 * dt : 1;
    for (let i = 0; i < 4 && this.mode !== 'raw'; i++) {
      let far = 0.008, sx = 0, sy = 0;
      for (const h of [0, 1] as const) {
        const at = h === (m > 0 ? 0 : 1) ? TOP_HAND : BOTTOM_HAND;
        fistAt(this.rig, h, _p); qRotate(this.bat.q, 0, 1, 0, _q);
        const ex = this.bat.p[0] + _q[0] * at - _p[0], ey = this.bat.p[1] + _q[1] * at - _p[1], ez = this.bat.p[2] + _q[2] * at - _p[2], e = Math.hypot(ex, ey, ez), flat = Math.hypot(ex, ey) || 1;
        if (e > far) { far = e; sx = (ex / flat) * e; sy = (ey / flat) * e * m; }
      }
      if (far <= 0.008) break;
      this.shiftX = clamp(clamp(this.shiftX + sx, x0 - far0, x0 + far0), -0.3, 0.3); this.shiftY = clamp(clamp(this.shiftY + sy, y0 - far0, y0 + far0), -0.3, 0.3);
      this.stand(P); P.pz -= this.sag;
      gripBat(P, this.bat, this.hand, this.mode === 'stroke' && sw ? smooth(sw.tContact - 0.2, sw.tContact, t) : 0);
      solveRig(P, this.rig);
    }
    this.solve(dt);
    // the bat stays where it is in the hand when he lets go with the other one
    this.rig.tilt = 0; this.rig.held = m > 0 ? BOTTOM_HAND : TOP_HAND; this.rig.heldT = t;
  }

  /**
   * The hands go through the ball faster than a trunk can follow, so it has to be on its way before them: wherever the
   * handle is about to be out of reach, the shoulders set off in time.
   */
  private foresee(sw: Swing, t: number, dt: number): void {
    const m = this.m, reach = ARM * this.rig.scale * 0.95;
    let rate = 0, sx = 0, sy = 0, sz = 0;
    for (let ahead = 0.025; ahead < 0.13; ahead += 0.025) {
      swingPose(sw, t + ahead, this.soon);
      qRotate(this.soon.q, 0, 1, 0, _q);
      for (const h of [0, 1] as const) {
        const at = h === (m > 0 ? 0 : 1) ? TOP_HAND : BOTTOM_HAND;
        jointAt(this.rig, h ? B.UARM_R : B.UARM_L, _p);
        const ex = this.soon.p[0] + _q[0] * at - _p[0], ey = this.soon.p[1] + _q[1] * at - _p[1], ez = this.soon.p[2] + _q[2] * at - _p[2], d = Math.hypot(ex, ey, ez), over = d - reach;
        if (over / ahead > rate) { rate = over / ahead; sx = ex / d; sy = ey / d; sz = ez / d; }
      }
    }
    if (rate <= 0) return;
    const go = Math.min(rate, 4) * dt;
    this.shiftX = clamp(this.shiftX + sx * go, -0.3, 0.3); this.shiftY = clamp(this.shiftY + sy * go * m, -0.3, 0.3); this.shiftZ = clamp(this.shiftZ + sz * go, -0.15, 0.05);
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

  /** Hips and shoulders where they are wanted, moved aside by as much as the arms need. The hips go with the shoulders for part of the way. */
  private stand(P: BodyPose): void {
    const T = this.trunk, x = this.shiftX, y = this.shiftY;
    this.compose(P, T[0] + x * 0.45, T[1] + y * 0.45, T[2] + x, T[3] + y, T[4] + this.shiftZ, T[5], T[6], T[7]); P.pz -= T[8];
  }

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
/** Seconds from the end of a follow-through to standing easy. */
const EASE = 0.85;

/** Puts both hands on the handle: thumbs towards the toe, palms facing each other, the front elbow high into a drive. */
export function gripBat(P: BodyPose, bat: Pose, hand: Hand, drive = 0): void {
  const m = hand === 'left' ? -1 : 1, top = m > 0 ? 0 : 1;
  qRotate(bat.q, 0, 1, 0, _ax); qRotate(bat.q, 0, 0, 1, _fc); qRotate(bat.q, m, 0, 0, _sd);
  const c = Math.cos(SLANT), s = Math.sin(SLANT);
  for (let h = 0; h < 2; h++) {
    const isTop = h === top, A = P.arms[h], at = isTop ? TOP_HAND : BOTTOM_HAND, sg = isTop ? -1 : 1;
    // elbows: the top one leads towards the bowler, the bottom one stays in by the ribs
    const px = isTop ? 0.55 + 0.35 * drive : -0.35, py = (isTop ? -0.1 : 0.35) * m, pz = isTop ? -0.5 + 0.55 * drive : -0.85;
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
