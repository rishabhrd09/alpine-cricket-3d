// The last word on how somebody moves: a body has weight.
//
// Poses are put together from strides, recordings, actions and blends, and where one of them takes over from another
// (or a foot is asked for somewhere else between two pictures) a limb can be told to change its speed faster than
// anybody's muscles could. What is beyond that is not done at once: the limb goes on the way it was going, and what it
// then is behind by dies away like a shaken spring. A movement a real body could make passes through untouched.
//
// The limits are read off recordings of real people (see recorded.ts), sixty pictures a second: hips change their speed by
// 7 m/s in a second at a walk and by 45 at a sprint; a foot by 50 and by 350.
import { lerp, smooth, wrapAngle } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { B, foot, footOn, hipsAt, reseat, swingOf, turnBone } from './skeleton.ts';
import type { FootPose, Rig } from './skeleton.ts';

/** bones that turn about their joint with a weight of their own: the trunk, the neck and head, both arms down to the forearm */
const TURNS = [B.HIPS, B.SPINE, B.SPINE1, B.SPINE2, B.NECK, B.HEAD, B.CLAV_L, B.UARM_L, B.FARM_L, B.CLAV_R, B.UARM_R, B.FARM_R] as const;
/** the fastest each may gain or lose speed, rad/s in a second, and how quickly it makes up what it is behind, 1/s */
const TURN_MOST = [240, 110, 110, 130, 190, 230, 190, 1000, 950, 190, 1000, 950], TURN_BACK = [13, 14, 14, 14, 15, 15, 16, 24, 26, 16, 24, 26];
/** how quickly the hips and the feet make up what they are behind, 1/s */
const HIPS_BACK = 11, FOOT_BACK = 21, KNEE_BACK = 20;
/** how quickly the ground stops a foot that is still moving as it lands, 1/s */
const GRIP = 160;

/** Something with a place of `n` numbers that cannot change its speed faster than it is allowed to. */
class Lag {
  readonly n: number; readonly off: Float64Array; readonly offV: Float64Array; readonly was: Float64Array; readonly wasV: Float64Array;
  constructor(n: number) { this.n = n; this.off = new Float64Array(n); this.offV = new Float64Array(n); this.was = new Float64Array(n); this.wasV = new Float64Array(n); }
  /** What is still owed dies away. */
  fade(w: number, dt: number): void { const e = Math.exp(-w * dt), { off, offV } = this; for (let c = 0; c < this.n; c++) { const j = offV[c] + w * off[c]; off[c] = (off[c] + j * dt) * e; offV[c] = (offV[c] - w * j * dt) * e; } }
  /** Takes note of where it is asked to be by now (`v` is how fast that is moving) and keeps back what nobody can do. */
  hold(v: ArrayLike<number>, most: number, dt: number, before: number): void {
    const { off, offV, wasV, n } = this; let a = 0;
    for (let c = 0; c < n; c++) a += (v[c] - wasV[c]) ** 2;
    a = Math.sqrt(a); const can = most * 0.5 * (dt + before);
    if (a > can) { const x = 1 - can / a; for (let c = 0; c < n; c++) { const d = (v[c] - wasV[c]) * x; off[c] -= d * dt; offV[c] -= d; } }
    for (let c = 0; c < n; c++) wasV[c] = v[c];
  }
  clear(): void { this.off.fill(0); this.offV.fill(0); this.wasV.fill(0); }
}

const _h: Vec3 = [0, 0, 0], _v: [number, number, number] = [0, 0, 0], _f: [FootPose, FootPose] = [foot(), foot()], _w = new Float32Array(3);


export class Momentum {
  private time = NaN; private dt = 1 / 60;
  private readonly hips = new Lag(3);
  private readonly feet = [new Lag(3), new Lag(3)]; private readonly roll = [new Lag(1), new Lag(1)]; private readonly head = [new Lag(1), new Lag(1)];
  private readonly knee = [new Lag(3), new Lag(3)];
  private readonly stood = [true, true];
  private readonly turns = TURNS.map(() => new Lag(3)); private readonly last = new Float32Array(TURNS.length * 4);
  private yaw = 0; private speed = 0; /** where the knees pointed in the last picture */ private readonly shown = new Float32Array(6);
  /** Nothing of what was before counts any more. */
  reset(): void { this.time = NaN; }

  /** The frame turns half a circle about the middle of a pitch `length` long. */
  turn(length: number): void {
    for (const l of [this.hips, ...this.feet]) { l.was[0] = length - l.was[0]; l.was[1] = -l.was[1]; for (const a of [l.off, l.offV, l.wasV]) { a[0] = -a[0]; a[1] = -a[1]; } }
    for (const l of this.knee) for (const a of [l.was, l.off, l.offV, l.wasV]) { a[0] = -a[0]; a[1] = -a[1]; }
    for (const i of [0, 1, 3, 4]) this.shown[i] = -this.shown[i];
    for (const l of this.head) l.was[0] += Math.PI; this.yaw += Math.PI;
  }

  /**
   * Gives a solved figure its weight. Once for every picture, on the pose that is about to be shown. `wild`: he throws himself
   * about, in a dive or a fall. `watch`: the pose is shown as it is, and only remembered for the one that comes after it.
   */
  weigh(r: Rig, time: number, wild = false, watch = false): Rig {
    const dt = time - this.time, { hips, feet, roll, head, turns, last, stood } = this;
    hipsAt(r, _h); footOn(r, 0, _f[0]); footOn(r, 1, _f[1]);
    const far = Math.hypot(_h[0] - hips.was[0], _h[1] - hips.was[1]);
    if (!(dt > -1e-6 && dt < 0.12) || far > 0.3 + 12 * Math.max(0, dt)) { this.begin(r, time); return r; }
    const live = dt > 1e-5;
    if (live) {
      const before = this.dt; this.dt = dt; this.time = time;
      this.speed += (Math.min(9, far / dt) - this.speed) * Math.min(1, dt / 0.06);
      const s = this.speed, hard = wild ? 2.2 : 1;
      hips.fade(HIPS_BACK, dt); for (let c = 0; c < 3; c++) { _v[c] = (_h[c] - hips.was[c]) / dt; hips.was[c] = _h[c]; }
      hips.hold(_v, (22 + 4.5 * s) * hard, dt, before);
      for (let i = 0; i < 2; i++) {
        const F = _f[i], L = feet[i], lands = F.planted && !stood[i]; stood[i] = F.planted;
        // a foot on the ground stays where it came down, wherever it was meant to: what it is off by it makes up with its next step
        const high = F.z + L.off[2], held = F.planted ? 1 - smooth(0.004, 0.03, high) : 0, ox = L.off[0], oy = L.off[1], stop = Math.exp(-GRIP * dt), sx = L.offV[0] * stop, sy = L.offV[1] * stop;
        L.fade(FOOT_BACK, dt);
        if (held > 0) { L.off[0] = lerp(L.off[0], ox + sx * dt, held); L.off[1] = lerp(L.off[1], oy + sy * dt, held); L.offV[0] = lerp(L.offV[0], sx, held); L.offV[1] = lerp(L.offV[1], sy, held); }
        _v[0] = (F.x - L.was[0]) / dt; _v[1] = (F.y - L.was[1]) / dt; _v[2] = (F.z - L.was[2]) / dt; L.was[0] = F.x; L.was[1] = F.y; L.was[2] = F.z;
        // the ground stops a foot faster than any muscle
        L.hold(_v, lands ? 320 + 30 * s : (75 + 5.5 * s * s) * hard, dt, before);
        const P = roll[i], H = head[i];
        P.fade(FOOT_BACK, dt); _v[0] = (F.pitch - P.was[0]) / dt; P.was[0] = F.pitch; P.hold(_v, lands ? 1100 + 60 * s : (320 + 15 * s * s) * hard, dt, before);
        const N = this.knee[i]; N.fade(KNEE_BACK, dt); for (let c = 0; c < 3; c++) { const k = r.knees[i * 3 + c]; _v[c] = (k - N.was[c]) / dt; N.was[c] = k; } N.hold(_v, 420 * hard, dt, before);
        H.fade(FOOT_BACK, dt); _v[0] = wrapAngle(F.hd - H.was[0]) / dt; H.was[0] = F.hd; H.hold(_v, 560 * hard, dt, before);
      }
      const spin = wrapAngle(r.yaw - this.yaw) / dt; this.yaw = r.yaw;
      for (let i = 0; i < TURNS.length; i++) {
        const L = turns[i]; L.fade(TURN_BACK[i], dt); swingOf(r, TURNS[i], last, i, dt, _w); if (i === 0) _w[1] += spin;
        L.hold(_w, TURN_MOST[i] * hard, dt, before);
      }
    }
    if (watch) { this.shown.set(r.knees); return r; }
    // back into the figure: trunk and arms first, then the hips where they have got to, and the legs from there to the feet
    for (let i = 0; i < TURNS.length; i++) { const o = turns[i].off; turnBone(r, TURNS[i], o[0], o[1], o[2]); }
    for (let i = 0; i < 2; i++) { const F = _f[i], o = feet[i].off; F.x += o[0]; F.y += o[1]; F.z = Math.max(0, F.z + o[2]); F.pitch += roll[i].off[0]; F.hd += head[i].off[0]; const n = this.knee[i].off; for (let c = 0; c < 3; c++) r.knees[i * 3 + c] += n[c]; }
    const o = hips.off;
    return reseat(r, _h[0] + o[0], _h[1] + o[1], _h[2] + o[2], _f, this.shown, live ? dt : 1e-6);
  }

  private begin(r: Rig, time: number): void {
    this.time = time; this.dt = 1 / 60; this.speed = 0; this.yaw = r.yaw;
    for (const l of [this.hips, ...this.feet, ...this.roll, ...this.head, ...this.knee, ...this.turns]) l.clear();
    for (let c = 0; c < 3; c++) this.hips.was[c] = _h[c];
    for (let i = 0; i < 2; i++) { const F = _f[i]; this.feet[i].was[0] = F.x; this.feet[i].was[1] = F.y; this.feet[i].was[2] = F.z; this.roll[i].was[0] = F.pitch; this.head[i].was[0] = F.hd; this.stood[i] = F.planted; for (let c = 0; c < 3; c++) this.knee[i].was[c] = r.knees[i * 3 + c]; }
    this.shown.set(r.knees);
    for (let i = 0; i < TURNS.length; i++) swingOf(r, TURNS[i], this.last, i, 0, _w);
  }
}
