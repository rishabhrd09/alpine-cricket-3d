// One frame of a match as something that can be drawn: who stands where in what pose, the bats, the ball, the stumps.
// The view draws a frame, the recorder keeps the last few hundred, and a replay hands old ones back to the same view.
import { TAU, clamp, clamp01, lerp, wrapAngle } from '../core/math.ts';
import type { Quat, Vec3 } from '../core/math.ts';
import { G, makePose, qSlerp } from '../physics/cricket-ball.ts';
import type { Pose } from '../physics/cricket-ball.ts';
import { BONE_COUNT, OFFSET, PARENT, makeRig } from '../characters/skeleton.ts';
import type { Mood } from '../characters/figure-life.ts';
import type { Rig } from '../characters/skeleton.ts';
import { DELIVERIES } from '../physics/cricket-bowling.ts';
import type { DeliveryKind } from '../physics/cricket-bowling.ts';
import type { MatchController } from './match-controller.ts';
import type { Person } from './people.ts';

export const MAX_ACTORS = 17;
// one picture: a head of single values (the clock and what stands, the ball, how it is turned, its velocity, its spin), then every person (30 local rotations, the hips, x, y, heading, a bat, what is on the face), then the
// stumps and bails of both ends
const HEAD = 20, BALL_AT = 7, SPIN_AT = 10, WAY_AT = 14, TURN_AT = 17, POSE = 7, RODS = 10, BONES = BONE_COUNT * 4, FACE = BONES + 7 + POSE, ACTOR = FACE + 1, RODS_AT = HEAD + MAX_ACTORS * ACTOR, STRIDE = RODS_AT + RODS * POSE;

export interface Actor { who: Person | null; rig: Rig; bat: Pose | null; /** what the face shows: a mood's place in FEELINGS, and how strongly after the point */ feels: number }
export const FEELINGS: readonly Mood[] = ['calm', 'focus', 'surprise', 'smile', 'joy', 'effort', 'dismay', 'squint', 'blow', 'talk', 'shout', 'roar'];
const feel = (kind: Mood, amount: number): number => FEELINGS.indexOf(kind) + clamp(amount, 0, 0.99);
const ACTS: Partial<Record<Person['act'], number>> = {
  appeal: feel('shout', 0.95), celebrate: feel('roar', 0.95), raise: feel('joy', 0.8), clap: feel('smile', 0.75), despair: feel('dismay', 0.85),
  dive: feel('effort', 0.8), diveIn: feel('effort', 0.8), slide: feel('effort', 0.5), throw: feel('effort', 0.6), stump: feel('effort', 0.4), run: feel('effort', 0.3), chat: feel('talk', 0.95), gloves: feel('smile', 0.6), hail: feel('smile', 0.25),
  catch: feel('focus', 0.8), gather: feel('focus', 0.5), take: feel('focus', 0.6), ready: feel('focus', 0.45), crouch: feel('focus', 0.6),
};
export interface Stage {
  actors: Actor[]; count: number;
  end: 0 | 1;
  ball: Vec3; ballOn: boolean; /** how the ball has turned, for the seam */ spin: Quat;
  /** velocity, m/s, and rate of turn, rad/s, of a ball that is free; nothing while somebody holds it */ way: Vec3; turn: Vec3;
  /** three stumps and two bails at each end */ rods: Pose[]; broken: [boolean, boolean];
  /** time on the match clock, and since release */ now: number; clock: number;
  live: boolean;
}

export function makeStage(): Stage {
  return {
    actors: Array.from({ length: MAX_ACTORS }, () => ({ who: null, rig: makeRig(1), bat: null, feels: 0 })), count: 0, end: 0, ball: [0, 0, 0], ballOn: false, spin: [0, 0, 0, 1], way: [0, 0, 0], turn: [0, 0, 0],
    rods: Array.from({ length: RODS }, makePose), broken: [false, false], now: 0, clock: 0, live: false,
  };
}

/** Turns the ball by its spin, w in rad/s in the pitch frame; back again when dt is negative. */
export function turnBall(q: Quat, wx: number, wy: number, wz: number, dt: number): void {
  const w = Math.hypot(wx, wy, wz), a = (w * dt) % TAU;
  if (Math.abs(a) < 1e-6) return;
  const s = Math.sin(a / 2) / w, x = wx * s, y = wy * s, z = wz * s, c = Math.cos(a / 2), [qx, qy, qz, qw] = q;
  q[0] = c * qx + x * qw + y * qz - z * qy; q[1] = c * qy - x * qz + y * qw + z * qx; q[2] = c * qz + x * qy - y * qx + z * qw; q[3] = c * qw - x * qx - y * qy - z * qz;
  const l = Math.hypot(q[0], q[1], q[2], q[3]); for (let i = 0; i < 4; i++) q[i] /= l;
}
/**
 * How a ball leaves the hand: the seam turns in its own plane about the axis of spin, `off` rad out of true. A little out and it hums
 * along upright, more and it rocks once a turn, far out and it tumbles. `shiny` is the side (+y or -y) the polished half faces.
 */
export function holdSeam(q: Quat, wx: number, wy: number, wz: number, off: number, shiny = -1): void {
  // the seam's normal is local x; bring it onto the axis of spin, or across the pitch when there is none
  const l = Math.hypot(wx, wy, wz), s = l > 1 ? (wy * shiny < 0 ? -1 : 1) / l : 0, a: Vec3 = s ? [s * wx, s * wy, s * wz] : [0, shiny, 0];
  // out of true towards the vertical, square to the axis; an axis that stands upright leans down the pitch instead
  const h = Math.hypot(a[0], a[1]), c = Math.cos(off), n = Math.sin(off), u: Vec3 = h > 0.05 ? [(-a[2] * a[0]) / h, (-a[2] * a[1]) / h, h] : [1, 0, 0];
  for (let i = 0; i < 3; i++) a[i] = a[i] * c + u[i] * n;
  const w = 1 + a[0]; if (w < 1e-4) { q[0] = 0; q[1] = 0; q[2] = 1; q[3] = 0; return; }
  q[0] = 0; q[1] = -a[2]; q[2] = a[1]; q[3] = w;
  const k = Math.hypot(q[1], q[2], q[3]); q[1] /= k; q[2] /= k; q[3] /= k;
}
/** How far out of true each kind of ball leaves the hand, rad: 3 degrees for a seamer who holds it up, 12 for a spinner, 25 for a scrambled seam. */
export const seamOff = (kind: DeliveryKind): number => { const d = DELIVERIES[kind]; return Math.min(0.9, 0.0042 * d.cant ** 1.3 + d.rock); };
/** The ball as this delivery lets go of it. */
export function letGo(m: MatchController, q: Quat): void { const b = m.ball; holdSeam(q, b.wx, b.wy, b.wz, m.delivery ? seamOff(m.delivery.kind) : 0.05, b.shiny); }

/** What is on a man's face just now: what he is doing, what has just happened to him, and whose turn it is to speak. */
function faceOf(m: MatchController, p: Person, n: number): number {
  if (p === m.facing || (p === m.bowler && m.phase === 'runup')) return feel('focus', 0.8);
  // two men talking take turns: one speaks, the other listens with half a smile
  if (p.act === 'chat') return Math.floor(m.now / 2.3 + (p === m.company.scene?.who || p === m.striker ? 0 : 1)) % 2 ? feel('smile', 0.5) : ACTS.chat!;
  // beaten: the batter blows out his cheeks, the bowler cannot believe it
  if (m.phase === 'dead' && m.last?.shot?.id === 'miss' && p.act !== 'appeal') {
    if (p === m.striker && m.phaseT > 0.25 && m.phaseT < 1.9) return feel('blow', 0.85);
    if (p === m.bowler && m.phaseT < 2.2) return feel('dismay', 0.75);
  }
  const given = ACTS[p.act];
  if (given !== undefined) return given;
  // and between balls no side has one and the same face
  return m.phase === 'setup' && (n * 7 + m.nth * 3) % 5 === 0 ? feel('squint', 0.4) : 0;
}

/** Reads the match as it stands. Call after `match.pose()`. */
export function capture(m: MatchController, s: Stage): Stage {
  let n = 0;
  const batting = m.everyoneBatting();
  const add = (p: Person, bat: boolean): void => { if (n >= MAX_ACTORS) return; const a = s.actors[n++]; a.who = p; a.rig = p.rig; a.feels = faceOf(m, p, n); if (bat) m.batOf(p, (a.bat ??= makePose())); else a.bat = null; };
  for (const p of m.men) add(p, false);
  for (const p of batting) add(p, true);
  for (const p of m.umpires) add(p, false);
  for (let i = n; i < MAX_ACTORS; i++) s.actors[i].who = null;
  s.count = n; s.end = m.end; s.now = m.now; s.clock = m.clock; s.live = m.live;
  s.ballOn = m.ballAt(s.ball);
  const b = m.ball, free = s.ballOn && s.ball[0] === b.x && s.ball[1] === b.y && s.ball[2] === b.z;
  s.way[0] = free ? b.vx : 0; s.way[1] = free ? b.vy : 0; s.way[2] = free ? b.vz : 0; s.turn[0] = free ? b.wx : 0; s.turn[1] = free ? b.wy : 0; s.turn[2] = free ? b.wz : 0;
  m.wickets.forEach((w, e) => {
    s.broken[e as 0 | 1] = w.broken;
    [...w.stumps, ...w.bails].forEach((r, i) => { const o = s.rods[e * 5 + i]; for (let c = 0; c < 3; c++) o.p[c] = r.p[c]; for (let c = 0; c < 4; c++) o.q[c] = r.q[c]; });
  });
  return s;
}

/** The last few seconds of play, about sixty pictures a second, in one block of memory. Its clock is the match's own, so
 *  a delivery that was slowed down for a player is replayed at the speed it was really bowled. */
export class Recorder {
  private readonly size: number;
  private readonly data: Float32Array;
  private readonly who: (Person | null)[][];
  private head = 0; private filled = 0; private last = -Infinity;
  private readonly rigs = Array.from({ length: MAX_ACTORS }, () => makeRig(1));

  constructor(seconds = 14, fps = 60) {
    this.size = Math.round(seconds * fps); this.data = new Float32Array(this.size * STRIDE);
    this.who = Array.from({ length: this.size }, () => new Array<Person | null>(MAX_ACTORS).fill(null));
  }
  clear(): void { this.head = this.filled = 0; this.last = -Infinity; }

  push(s: Stage): void {
    if (s.now < this.last) this.clear();
    if (s.now - this.last < 0.0135) return;
    this.last = s.now;
    const o = this.head * STRIDE, d = this.data, who = this.who[this.head];
    this.head = (this.head + 1) % this.size; this.filled = Math.min(this.size, this.filled + 1);
    d.set([s.now, s.clock, s.end, s.count, s.ballOn ? 1 : 0, s.broken[0] ? 1 : 0, s.broken[1] ? 1 : 0, ...s.ball, ...s.spin, ...s.way, ...s.turn], o);
    for (let i = 0; i < MAX_ACTORS; i++) {
      const a = s.actors[i], k = o + HEAD + i * ACTOR;
      who[i] = i < s.count ? a.who : null;
      if (!who[i]) continue;
      d.set(a.rig.lq, k); d[k + BONES] = a.rig.wp[0]; d[k + BONES + 1] = a.rig.wp[1]; d[k + BONES + 2] = a.rig.wp[2];
      d[k + BONES + 3] = a.rig.x; d[k + BONES + 4] = a.rig.y; d[k + BONES + 5] = a.rig.yaw; d[k + BONES + 6] = a.bat ? 1 : 0; d[k + FACE] = a.feels;
      if (a.bat) { d.set(a.bat.p, k + BONES + 7); d.set(a.bat.q, k + BONES + 10); }
    }
    s.rods.forEach((r, i) => { d.set(r.p, o + RODS_AT + i * POSE); d.set(r.q, o + RODS_AT + i * POSE + 3); });
  }

  private at(i: number): number { return (this.head - this.filled + i + this.size) % this.size; }
  /** Match time of the oldest and the newest picture. */
  get from(): number { return this.filled ? this.data[this.at(0) * STRIDE] : 0; }
  get to(): number { return this.filled ? this.data[this.at(this.filled - 1) * STRIDE] : 0; }

  /** Rebuilds the moment `t` in `s`, blending the two pictures either side of it. */
  sample(t: number, s: Stage): boolean {
    if (this.filled < 2) return false;
    const d = this.data;
    let lo = 0, hi = this.filled - 1;
    t = clamp(t, this.from, this.to);
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (d[this.at(m) * STRIDE] <= t) lo = m; else hi = m; }
    const ia = this.at(lo), ib = this.at(hi), a = ia * STRIDE, b = ib * STRIDE, k = d[a + 2] !== d[b + 2] ? 0 : clamp01((t - d[a]) / Math.max(1e-6, d[b] - d[a]));
    s.now = lerp(d[a], d[b], k); s.clock = lerp(d[a + 1], d[b + 1], k); s.end = d[a + 2] as 0 | 1; s.count = d[a + 3]; s.ballOn = d[a + 4] > 0; s.broken[0] = d[a + 5] > 0; s.broken[1] = d[a + 6] > 0; s.live = true;
    this.fly(a, b, k * (d[b] - d[a]), d[b] - d[a], s);
    for (let i = 0; i < MAX_ACTORS; i++) {
      const who = this.who[ia][i], p = a + HEAD + i * ACTOR, same = who !== null && this.who[ib][i] === who, q = same ? b + HEAD + i * ACTOR : p, act = s.actors[i], r = act.rig = this.rigs[i];
      act.who = who;
      if (!who) continue;
      act.feels = d[p + FACE];
      r.scale = who.rig.scale;
      for (let j = 0; j < BONES; j += 4) { slerp(d, p + j, q + j, k, _q); r.lq.set(_q, j); }
      for (let c = 0; c < 3; c++) r.wp[c] = lerp(d[p + BONES + c], d[q + BONES + c], k);
      r.x = lerp(d[p + BONES + 3], d[q + BONES + 3], k); r.y = lerp(d[p + BONES + 4], d[q + BONES + 4], k); r.yaw = d[p + BONES + 5] + wrapAngle(d[q + BONES + 5] - d[p + BONES + 5]) * k;
      joints(r);
      if (!d[p + BONES + 6]) { act.bat = null; continue; }
      const o = act.bat ??= makePose();
      for (let c = 0; c < 3; c++) o.p[c] = lerp(d[p + BONES + 7 + c], d[q + BONES + 7 + c], k);
      slerp(d, p + BONES + 10, q + BONES + 10, k, o.q);
    }
    s.rods.forEach((r, i) => { const p = a + RODS_AT + i * POSE, q = b + RODS_AT + i * POSE; for (let c = 0; c < 3; c++) r.p[c] = lerp(d[p + c], d[q + c], k); slerp(d, p + 3, q + 3, k, r.q); });
    return true;
  }

  /**
   * The ball between two pictures. At 140 km/h they are 65 cm apart, so a straight line from one to the next would turn it back a
   * hand's breadth in front of the bat, bounce it above the turf, and spin it whichever way is shorter. It is flown on from the one and
   * back from the other instead; where the two flights cross it struck something.
   */
  private fly(a: number, b: number, t: number, T: number, s: Stage): void {
    const d = this.data, on = (c: number, u: number): number => d[a + BALL_AT + c] + d[a + WAY_AT + c] * u - (c === 2 && d[a + WAY_AT + 2] ? 0.5 * G * u * u : 0), back = (c: number, u: number): number => d[b + BALL_AT + c] - d[b + WAY_AT + c] * u - (c === 2 && d[b + WAY_AT + 2] ? 0.5 * G * u * u : 0);
    const apart = (u: number): number => Math.hypot(on(0, u) - back(0, T - u), on(1, u) - back(1, T - u), on(2, u) - back(2, T - u)), held = (o: number): boolean => !d[o + WAY_AT] && !d[o + WAY_AT + 1] && !d[o + WAY_AT + 2];
    let turn = a, hit = -1;
    if (held(a) || held(b) || T > 0.05 || T < 1e-5) for (let c = 0; c < 3; c++) s.ball[c] = lerp(d[a + BALL_AT + c], d[b + BALL_AT + c], T > 1e-5 ? t / T : 0);
    else {
      if (apart(T) > 0.03 || apart(0) > 0.03) {
        let lo = 0, hi = T;
        for (let i = 0; i < 30; i++) { const p = lo + (hi - lo) * 0.382, q = lo + (hi - lo) * 0.618; if (apart(p) < apart(q)) hi = q; else lo = p; }
        hit = (lo + hi) / 2;
      }
      // whatever is left between the two is shared out along the way
      const f = hit < 0 ? t / T : t < hit ? 0.5 * (t / hit) ** 2 : 1 - 0.5 * ((T - t) / Math.max(1e-6, T - hit)) ** 2;
      for (let c = 0; c < 3; c++) { const gap = hit < 0 ? 0 : back(c, T - hit) - on(c, hit); s.ball[c] = hit < 0 ? lerp(on(c, t), back(c, T - t), f) : t < hit ? on(c, t) + gap * f : back(c, T - t) - gap * (1 - f); }
      if (hit >= 0 && t >= hit) turn = b;
    }
    for (let c = 0; c < 3; c++) { s.way[c] = d[turn + WAY_AT + c]; s.turn[c] = d[turn + TURN_AT + c]; }
    // turned at its own rate, a whole turn and more between two pictures if need be
    const [x, y, z] = s.turn, w = Math.hypot(x, y, z);
    if (w < 1) { slerp(d, a + SPIN_AT, b + SPIN_AT, T > 1e-5 ? t / T : 0, s.spin); return; }
    for (let c = 0; c < 4; c++) { _a[c] = d[a + SPIN_AT + c]; _b[c] = d[b + SPIN_AT + c]; }
    if (hit >= 0) { const q = turn === b ? _b : _a; turnBall(q, x, y, z, turn === b ? t - T : t); for (let c = 0; c < 4; c++) s.spin[c] = q[c]; return; }
    turnBall(_a, x, y, z, t); turnBall(_b, x, y, z, t - T); qSlerp(_a, _b, t / T, s.spin);
  }
}
/** Joint positions and world rotations from the local rotations kept on the tape: cameras ask where eyes and hands are. */
function joints(r: Rig): void {
  const { lq, wq, wp } = r;
  for (let c = 0; c < 4; c++) wq[c] = lq[c];
  for (let i = 1; i < BONE_COUNT; i++) {
    const p = PARENT[i], [a, b, c, w] = wq.subarray(p * 4, p * 4 + 4), [e, f, g, h] = lq.subarray(i * 4, i * 4 + 4), x = OFFSET[i * 3], y = OFFSET[i * 3 + 1], z = OFFSET[i * 3 + 2];
    wq[i * 4] = w * e + a * h + b * g - c * f; wq[i * 4 + 1] = w * f - a * g + b * h + c * e; wq[i * 4 + 2] = w * g + a * f - b * e + c * h; wq[i * 4 + 3] = w * h - a * e - b * f - c * g;
    const tx = 2 * (b * z - c * y), ty = 2 * (c * x - a * z), tz = 2 * (a * y - b * x);
    wp[i * 3] = wp[p * 3] + x + w * tx + b * tz - c * ty; wp[i * 3 + 1] = wp[p * 3 + 1] + y + w * ty + c * tx - a * tz; wp[i * 3 + 2] = wp[p * 3 + 2] + z + w * tz + a * ty - b * tx;
  }
}
const _q: Quat = [0, 0, 0, 1], _a: Quat = [0, 0, 0, 1], _b: Quat = [0, 0, 0, 1];
function slerp(d: Float32Array, i: number, j: number, k: number, out: Quat): void { for (let c = 0; c < 4; c++) { _a[c] = d[i + c]; _b[c] = d[j + c]; } qSlerp(_a, _b, k, out); }
