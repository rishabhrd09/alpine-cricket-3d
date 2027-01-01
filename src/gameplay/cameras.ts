// The cameras: nine a player can choose at any moment of a ball, and the shots a television director cuts to when the ball is dead.
//
// Every shot is described in the pitch frame of the end being bowled to, so "behind the bowler's arm" is the same shot
// from either end, and is turned into the scene in one place.
import * as THREE from 'three';
import { clamp, damp, lerp, smooth, wrapAngle } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { eyesAt } from '../characters/skeleton.ts';
import { PITCH } from '../physics/cricket-ball.ts';
import { offSign } from '../physics/cricket-rules.ts';
import type { Hand } from '../physics/cricket-rules.ts';
import type { Rig } from '../characters/skeleton.ts';
import type { Person } from './people.ts';
import type { Stage } from './stage.ts';

export type CameraId = 'broadcast' | 'chase' | 'helmet' | 'bowler' | 'stump' | 'spider' | 'replay' | 'ball' | 'square';
export const CAMERAS: readonly { id: CameraId; label: string; note: string }[] = [
  { id: 'broadcast', label: 'Broadcast', note: 'High behind the bowler\'s arm' },
  { id: 'chase', label: 'Batter', note: 'Over the batter\'s shoulder' },
  { id: 'helmet', label: 'Helmet', note: 'Through the batter\'s grille' },
  { id: 'bowler', label: 'Bowler', note: 'Runs in with the bowler' },
  { id: 'stump', label: 'Stump', note: 'From the middle stump' },
  { id: 'spider', label: 'Spider', note: 'Flies after the ball' },
  { id: 'replay', label: 'Slow motion', note: 'The last ball again at quarter speed' },
  { id: 'ball', label: 'Ball', note: 'With the ball, from the hand to the rope' },
  { id: 'square', label: 'Side on', note: 'Square of the wicket, the whole flight in view' },
];
/** The cameras that are places to stand, in the order of their keys: slow motion is a tape. */
export const VIEWS: readonly CameraId[] = CAMERAS.map((c) => c.id).filter((id) => id !== 'replay');
/** Shots the game chooses for itself. */
export type ShotId = CameraId | 'mark' | 'kit' | 'words' | 'middle' | 'groan' | 'umpire' | 'huddle' | 'walk' | 'striker' | 'tracking' | 'crease' | 'side' | 'front' | 'keeper' | 'rope' | 'aerial' | 'arm' | 'analysis';

/** One moment of a camera: where it is, what it looks at, how long its lens is, and how lazily it gets there. */
interface Aim { eye: Vec3; at: Vec3; fov: number; near: number; /** seconds of lag for the body and for the head */ body: number; head: number; focus: number | null; roll: number }

const L = PITCH.length;
const v: Vec3 = [0, 0, 0];

/** Who is who in the pictures. The match itself will do; a replay brings the people of its own ball. */
export interface Cast {
  hand: Hand; striker: { rig: Rig }; bowler: { rig: Rig }; keeper: { x: number }; umpires: readonly { rig: Rig }[];
  action: { run: { release: Vec3 } } | null;
  /** set from the moment bat or body has touched the ball */ play: { readonly boundary?: number } | null; atCrease: boolean;
  /** 'setup' while the bowler is still choosing his ball */ phase?: string;
  /** how many balls have been set up, so that two pictures of the same kind need not be framed alike */ nth?: number;
}

export interface CameraWorld {
  /** height of what one could stand on, in the scene */ ground(x: number, z: number): number;
}

export class CameraRig {
  mode: CameraId = 'chase';
  /** the shot on screen; differs from `mode` while the director has the pictures */ shot: ShotId = 'chase';
  /** person a close-up is about */ subject: Person | null = null; /** and the one he is with */ mate: Person | null = null;
  /** which crease a run-out is judged at */ creaseEnd: 0 | 1 = 0;
  /** seconds this shot has been up */ t = 0;
  /** distance to what the shot is about, for replays with a shallow focus */ focus: number | null = null;
  shake = 0;
  private readonly want: Aim = { eye: [0, 0, 0], at: [0, 0, 0], fov: 40, near: 0.25, body: 0, head: 0, focus: null, roll: 0 };
  private readonly eye: Vec3 = [-9, 0, 3]; private readonly at: Vec3 = [10, 0, 1];
  private fov = 40; private roll = 0;
  private cutNext = true;
  private end: 0 | 1 = 0;
  private shaken = 0;
  /** smoothed ball, and the way it is going */ private readonly b: Vec3 = [0, 0, 1]; private readonly way: Vec3 = [1, 0, 0];
  private struck = 0;
  /** where the man with the long lens has sat down */ private readonly spot = [0, 0];
  /** which way the ball is going over the ground, in radians, how fast, and whether it has been fielded */ private going = Math.PI; private pace = 0; private ended = false; private readonly rest: Vec3 = [0, 0, 3];
  private readonly world: CameraWorld;

  constructor(world: CameraWorld) { this.world = world; }

  /** Changes the picture. The next frame is a clean cut. */
  show(shot: ShotId, subject: Person | null = this.subject): void { if (shot !== this.shot || subject !== this.subject) { this.shot = shot; this.subject = subject; this.t = 0; this.cutNext = true; } }
  cut(): void { this.cutNext = true; }
  /** The same, but the camera flies there instead of cutting. */
  glide(shot: ShotId): void { if (shot !== this.shot) { this.shot = shot; this.t = 0; } }
  /** Seconds since the ball was hit, nothing before that. */
  get hit(): number { return this.struck; }
  choose(mode: CameraId): void { this.mode = mode; this.show(mode); }
  bump(k: number): void { this.shake = Math.min(1, this.shake + k); }

  update(dt: number, s: Stage, m: Cast, camera: THREE.PerspectiveCamera): void {
    this.t += dt; this.aspect = camera.aspect;
    if (s.end !== this.end) { this.end = s.end; this.cutNext = true; }
    if (this.shot === 'ball' && this.inTheWay(s, m)) this.cutNext = true;
    const w = this.want, cut = this.cutNext, k = cut ? 1 : 1 - Math.exp(-dt / 0.09);
    if (s.ballOn) {
      for (let c = 0; c < 3; c++) { const n = cut ? s.ball[c] : lerp(this.b[c], s.ball[c], k); if (!cut && dt > 0) this.way[c] = damp(this.way[c], (n - this.b[c]) / dt, 3, dt); this.b[c] = n; }
    }
    if (cut) this.way.fill(0);
    this.struck = m.play && s.live ? this.struck + dt : 0;
    this.travel(dt, s, m, cut);
    w.near = 0.25; w.body = 0.12; w.head = 0.12; w.focus = null; w.roll = 0;
    this.frame(s, m, w);
    // never under the turf or inside a bank
    const gx = s.end ? L - w.eye[0] : w.eye[0], gz = s.end ? w.eye[1] : -w.eye[1];
    w.eye[2] = Math.max(w.eye[2], this.world.ground(gx, gz) + (this.shot === 'stump' ? 0.2 : 0.35));
    const e = cut ? 1 : 1 - Math.exp(-dt / Math.max(1e-3, w.body)), h = cut ? 1 : 1 - Math.exp(-dt / Math.max(1e-3, w.head));
    for (let c = 0; c < 3; c++) { this.eye[c] += (w.eye[c] - this.eye[c]) * e; this.at[c] += (w.at[c] - this.at[c]) * h; }
    this.fov += (w.fov - this.fov) * (cut ? 1 : 1 - Math.exp(-dt / 0.28)); this.roll += (w.roll - this.roll) * h;
    if (m.play && s.live && s.ballOn && AFTER.has(this.shot)) this.keep(s.ball, camera.aspect);
    this.cutNext = false;
    this.focus = w.focus;

    this.shake = Math.max(0, this.shake - dt * 2.6); this.shaken += dt * 34;
    const j = this.shake * this.shake * 0.012 * (this.fov / 40), f = this.shaken;
    place(camera.position, this.eye, s.end);
    place(target, this.at, s.end);
    camera.up.set(0, 1, 0);
    camera.lookAt(target);
    camera.rotateX(j * Math.sin(f * 1.7)); camera.rotateY(j * Math.sin(f * 2.3 + 1)); camera.rotateZ(this.roll + j * 0.6 * Math.sin(f * 1.1 + 2));
    if (camera.near !== w.near || camera.fov !== this.fov) { camera.near = w.near; camera.fov = this.fov; camera.updateProjectionMatrix(); }
  }

  /** Hit straight back at the camera that came down the pitch behind it: the picture changes to one from behind the bat, and does not spin round. */
  private inTheWay(s: Stage, m: Cast): boolean {
    if (!m.play) { this.first = true; return false; }
    const v = Math.hypot(s.way[0], s.way[1]);
    if (!this.first || v < 1) return false;
    this.first = false;
    const ex = this.eye[0] - s.ball[0], ey = this.eye[1] - s.ball[1];
    return v > 8 && Math.abs(wrapAngle(Math.atan2(ey, ex) - Math.atan2(s.way[1], s.way[0]))) < 1;
  }
  private first = true; private aspect = 16 / 9;

  /** However quick it is, an operator who knows his work does not let the ball out of his picture. */
  private keep(ball: Vec3, aspect: number): void {
    const e = this.eye, ax = this.at[0] - e[0], ay = this.at[1] - e[1], az = this.at[2] - e[2], bx = ball[0] - e[0], by = ball[1] - e[1], bz = ball[2] - e[2], A = Math.hypot(ax, ay, az), B = Math.hypot(bx, by, bz);
    if (A < 1e-3 || B < 0.4) return;
    const half = (this.fov * Math.PI) / 360, lim = 0.74 * Math.min(half, Math.atan(Math.tan(half) * aspect)), off = Math.acos(clamp((ax * bx + ay * by + az * bz) / (A * B), -1, 1));
    if (off <= lim) return;
    const k = (off - lim) / off, n = Math.max(1e-4, Math.sin(off)), p = Math.sin((1 - k) * off) / n / A, q = Math.sin(k * off) / n / B;
    this.at[0] = e[0] + (ax * p + bx * q) * B; this.at[1] = e[1] + (ay * p + by * q) * B; this.at[2] = e[2] + (az * p + bz * q) * B;
  }

  /** Which way the ball is going, for the camera that goes with it. */
  private travel(dt: number, s: Stage, m: Cast, cut: boolean): void {
    const v = Math.hypot(s.way[0], s.way[1]);
    if (!m.play) { this.going = Math.PI; this.ended = false; this.pace = v; return; }
    // over the rope, or over everything: he holds his picture, and the ball may bounce off the fence as it likes
    if (m.play.boundary && !cut) { this.pace = damp(this.pace, v, 4, dt); return; }
    if (this.struck <= dt || (cut && !this.ended)) this.going = v > 1 ? Math.atan2(s.way[1], s.way[0]) : Math.atan2(s.ball[1], s.ball[0] - 1);
    // it has been gathered: from here on it is thrown, and the camera stays where it is and watches
    if (this.struck > 0.15 && v < 0.4) {
      // (a few steps to the side, out of the line of the throw)
      if (!this.ended) { const c = Math.cos(this.going), n = Math.sin(this.going), e = this.eye, side = (e[0] - s.ball[0]) * -n + (e[1] - s.ball[1]) * c >= 0 ? 4.6 : -4.6; this.rest[0] = s.ball[0] - c * 6.4 - n * side; this.rest[1] = s.ball[1] - n * 6.4 + c * side; this.rest[2] = clamp(e[2], 2.2, 3.6); }
      this.ended = true;
    }
    else if (v > 1.5 && !this.ended) this.going += clamp(wrapAngle(Math.atan2(s.way[1], s.way[0]) - this.going), -3.2 * dt, 3.2 * dt);
    this.pace = damp(this.pace, v, 4, dt);
  }

  /** The chosen shot at this moment. */
  private frame(s: Stage, m: Cast, w: Aim): void {
    const b = this.b, os = offSign(m.hand), hit = this.struck, live = s.live && m.play !== null && s.ballOn, st = m.striker.rig, bw = m.bowler.rig, portrait = this.portrait;
    const set = (ex: number, ey: number, ez: number, ax: number, ay: number, az: number, fov: number): void => { w.eye[0] = ex; w.eye[1] = ey; w.eye[2] = ez; w.at[0] = ax; w.at[1] = ay; w.at[2] = az; w.fov = fov * portrait; };
    // the last third of a picture of one man: in to his face, wherever he holds his head
    const close = (r: Rig, u: number, fov: number): void => { eyesAt(r, v); w.at[0] = lerp(w.at[0], v[0], u); w.at[1] = lerp(w.at[1], v[1], u); w.at[2] = lerp(w.at[2], v[2] - 0.05, u); w.fov = lerp(w.fov, fov * portrait, u); };
    // until he lets go of it the ball is in the bowler's hand
    switch (this.shot === 'ball' && !m.play && !(s.live && s.ballOn) ? 'bowler' : this.shot) {
      case 'broadcast': {
        const ex = L + 64, ey = 0.9, ez = 10.4;
        if (!live) { set(ex, ey, ez, 7.4, 0, 1.15, 8.4); break; }
        // once it is hit the operator finds the ball, opens the lens, then closes on wherever it comes down
        const d = Math.hypot(b[0] - ex, b[1] - ey, b[2] - ez), u = smooth(0.1, 0.9, hit), size = lerp(11.5, 21 + Math.min(16, b[2] * 1.1), u);
        set(ex, ey, ez, lerp(7.4, b[0], u), lerp(0, b[1], u), lerp(1.15, Math.max(1.4, b[2] * 0.82), u), clamp((2 * Math.atan(size / (2 * d)) * 180) / Math.PI, 7, 34));
        w.head = lerp(0.3, 0.2, u);
        break;
      }
      case 'chase': {
        // on his off side and above his helmet, so that he never stands between the lens and the ball, nor in front of where it pitches
        const up = m.keeper.x > -3 ? 0.4 : 0, side = 1.4 * os, z = 3 + up;
        if (!live) { set(-5.8 - up, side, z, 9.5, 0.12 * os, 1.1 - up * 0.3, 38); w.body = 0.25; w.head = 0.25; break; }
        const u = smooth(0.12, 1.1, hit), far = Math.hypot(b[0], b[1]), hd = Math.atan2(b[1], b[0]), swing = clamp(wrapAngle(hd), -2.6, 2.6), go = smooth(16, 60, far) * 0.42;
        set(lerp(-5.8 - up, -Math.cos(swing) * 6.4 + b[0] * go, u), lerp(side, -Math.sin(swing) * 6.4 + b[1] * go, u), lerp(z, 4.6 + far * 0.055, u), b[0], b[1], Math.max(0.7, b[2] * 0.9), lerp(38, lerp(44, 30, smooth(20, 62, far)), u));
        w.body = 0.42; w.head = lerp(0.3, 0.13, smooth(0, 0.35, hit));
        break;
      }
      case 'helmet': {
        eyesAt(st, v);
        const watch = s.live ? b : ([bw.x, bw.y, 1.75] as Vec3), run = m.play && !m.atCrease ? 0.35 : 1;
        set(v[0] + 0.02, v[1], v[2] + 0.01, lerp(v[0] + Math.cos(st.yaw) * 9, watch[0], run), lerp(v[1] + Math.sin(st.yaw) * 9, watch[1], run), lerp(1.4, watch[2], run), 60);
        // a head turns, it does not teleport: keep the target at a fixed distance so close balls do not whip the view round
        const dx = w.at[0] - w.eye[0], dy = w.at[1] - w.eye[1], dz = w.at[2] - w.eye[2], d = Math.max(0.4, Math.hypot(dx, dy, dz)), k = 12 / d;
        w.at[0] = w.eye[0] + dx * k; w.at[1] = w.eye[1] + dy * k; w.at[2] = w.eye[2] + clamp(dz * k, -7, 9);
        w.near = 0.035; w.body = 0.045; w.head = s.live && !m.play ? 0.1 : 0.16; w.roll = 0.03 * os;
        break;
      }
      case 'square': {
        // from beyond cover, over the heads of the ring: the ball leaves the hand on one side of the picture and is hit on the other
        const ey = os * 41;
        // (an upright screen has to open up for the two wickets to fit)
        const wide = Math.max(30.5, (2 * Math.atan(11.8 / 41 / this.aspect) * 180) / Math.PI);
        set(9.3, ey, 6.4, 9.3, 0, 0.55, wide); w.fov = wide;
        if (m.play && s.ballOn) { const d = Math.hypot(b[0] - 9.3, b[1] - ey, b[2] - 6.4), u = smooth(0.1, 0.8, Math.max(hit, s.live ? 0 : 1)); w.at[0] = lerp(9.3, b[0], u); w.at[1] = lerp(0, b[1], u); w.at[2] = lerp(0.55, Math.max(1, b[2] * 0.9), u); w.fov = lerp(wide, clamp((2 * Math.atan(9.5 / d) * 180) / Math.PI, 11, 50) * portrait, u); }
        w.head = 0.16;
        break;
      }
      case 'ball': {
        if (!m.play) {
          // down the pitch behind it, over the bowler's shoulder first and then lower, as far as the batter's toes
          const x = Math.max(b[0] + 3.1, 5.6), z = lerp(1.5, 2.55, smooth(13, 21, x));
          set(x, b[1] * 0.75 + os * 0.34, z, Math.min(b[0], 6) * 0.35, b[1] * 0.3, 0.72, 45); w.body = 0.085; w.head = 0.12;
          break;
        }
        // and away with it, wherever it goes
        const far = Math.hypot(b[0], b[1]), back = 6.2 + Math.min(4, this.pace * 0.12), c = Math.cos(this.going), n = Math.sin(this.going), u = smooth(0, 0.9, this.ended ? 1 : hit);
        if (this.ended) { w.eye[0] = this.rest[0]; w.eye[1] = this.rest[1]; w.eye[2] = this.rest[2]; } else {
          // (a little to one side of it, so that the batter does not stand before the lens)
          const side = 1.5 * (1 - smooth(4, 34, far)) * (n * os > 0.2 ? -1 : 1) * os;
          w.eye[0] = b[0] - c * back - n * side; w.eye[1] = b[1] - n * back + c * side; w.eye[2] = Math.max(2.5 + smooth(10, 50, far) * 0.9, b[2] + 1.5 - smooth(4, 16, b[2]) * 1.1); }
        const d = Math.hypot(b[0] - this.eye[0], b[1] - this.eye[1]);
        w.at[0] = b[0] + (this.ended ? 0 : c * 2.5); w.at[1] = b[1] + (this.ended ? 0 : n * 2.5); w.at[2] = Math.max(0.6, b[2] * 0.95); w.fov = (this.ended ? clamp((2 * Math.atan(4.2 / Math.max(3, d)) * 180) / Math.PI, 11, 48) : 48) * portrait;
        w.body = this.ended ? 0.5 : lerp(0.5, 0.24, u); w.head = lerp(0.16, 0.1, u);
        break;
      }
      case 'bowler': {
        // a clear look down the strip over the umpire's head while the ball is being chosen
        if (m.phase === 'setup') { set(L + 2.3, -0.5, 3.3, 3.4, 0, 0.1, 35); w.body = 0.5; w.head = 0.5; break; }
        if (!live) {
          // far enough behind him to see all of him run, leap and let go; then in towards the batter with the ball
          const follow = s.clock > 0.16 && s.live, side = m.action && m.action.run.release[1] > 0 ? 1 : -1;
          if (follow) { set(L + 3.7, (m.action?.run.release[1] ?? 0) + side * 0.95, 2.5, 0, 0, 0.75, 34); w.body = 0.34; w.head = 0.3; break; }
          set(Math.max(L + 4.3, bw.x + 5.3), bw.y + side * 1.15, 2.85, 7.5, 0, 0.05, 44); w.body = 0.16; w.head = 0.2;
          break;
        }
        const u = smooth(0.15, 1, hit), d = Math.hypot(b[0] - L, b[1]);
        set(lerp(L + 3.1, L + 5, u), lerp(-0.9, clamp(-b[1] * 0.12, -5, 5), u), lerp(2.35, 4.4, u), b[0], b[1], Math.max(0.6, b[2] * 0.9), lerp(34, lerp(46, 26, smooth(12, 60, d)), u));
        w.body = 0.5; w.head = 0.14;
        break;
      }
      case 'stump': {
        set(0.07, 0, 0.58, L, -0.1, 1.35, 52); w.near = 0.03;
        if (s.live && s.ballOn && m.play) { const u = smooth(0, 0.4, hit); w.at[0] = lerp(L, b[0], u); w.at[1] = lerp(-0.1, b[1], u); w.at[2] = lerp(1.35, Math.max(0.5, b[2]), u); }
        w.head = 0.16;
        break;
      }
      case 'spider': {
        if (!m.play) { const a = this.t * 0.05 + 2.5; set(8 + Math.cos(a) * 21, Math.sin(a) * 15, 10.5, 8.5, 0, 0.5, 40); w.body = 0.6; w.head = 0.4; break; }
        // high behind it and looking past it, to the men it is going to and the rope; once it is in a hand he stays there and watches
        const c = Math.cos(this.going), n = Math.sin(this.going), out = smooth(2, 26, Math.hypot(b[0], b[1])), on = this.ended ? 0 : lerp(1.5, 6.5, out);
        if (this.ended) set(this.rest[0] - c * 5, this.rest[1] - n * 5, 6.2, b[0], b[1], Math.max(0.6, b[2]), 46);
        else set(b[0] - c * 12.5, b[1] - n * 12.5, Math.max(lerp(5.2, 6.8, out), b[2] + 4), b[0] + c * on, b[1] + n * on, Math.max(0.4, b[2] - 0.3), 46);
        w.body = 0.4; w.head = 0.12;
        break;
      }
      // ---- replays
      case 'side': { const y = os * 7.6; set(1.7, y * 1.08, 1.35, clamp(lerp(1.5, b[0], 0.3), 1.1, 3), 0, 0.95, 28); if (live) { const u = smooth(0.25, 1, hit); w.at[0] = lerp(w.at[0], b[0], u); w.at[1] = lerp(0, b[1], u); w.at[2] = lerp(0.95, Math.max(0.8, b[2]), u); w.fov = lerp(28, 34, u) * portrait; } w.focus = 8.2; w.head = 0.18; break; }
      case 'front': { set(5.6, os * 1.5, 1.1, 0.6, 0.05, 0.85, 25); if (live) { const u = smooth(0.3, 1, hit); w.at[0] = lerp(0.6, b[0], u); w.at[1] = lerp(0.05, b[1], u); w.at[2] = lerp(0.85, Math.max(0.8, b[2]), u); } w.focus = 5; w.head = 0.2; break; }
      case 'keeper': { set(-7.6, os * 1.7, 1.05, 2, 0, 0.9, 30); if (live) { const u = smooth(0.2, 1, hit); w.at[0] = lerp(2, b[0], u); w.at[1] = lerp(0, b[1], u); w.at[2] = lerp(0.9, Math.max(0.8, b[2]), u); } w.focus = 9; w.head = 0.2; break; }
      case 'replay': case 'arm': { set(L + 13, 0.35, 3.1, 3.4, 0, 0.75, 13); if (live) { const u = smooth(0.2, 0.9, hit), d = Math.max(6, Math.hypot(b[0] - w.eye[0], b[1] - w.eye[1])); w.at[0] = lerp(3.4, b[0], u); w.at[1] = lerp(0, b[1], u); w.at[2] = lerp(0.75, Math.max(0.8, b[2]), u); w.fov = lerp(13, clamp(700 / d, 13, 50), u) * portrait; } w.head = 0.18; break; }
      case 'rope': { const d = Math.max(1, Math.hypot(b[0] - 10, b[1])), ux = (b[0] - 10) / d, uy = b[1] / d; set(b[0] - ux * 7 + uy * 5, b[1] - uy * 7 - ux * 5, 1.7, b[0], b[1], Math.max(0.7, b[2]), 34); w.body = 0.4; w.head = 0.12; w.focus = 9; break; }
      // ---- the ball is dead
      case 'umpire': case 'striker': case 'walk': {
        const p = this.subject?.rig ?? m.umpires[0].rig, z = 1.42 * p.scale;
        if (this.shot === 'umpire') { set(p.x + Math.cos(p.yaw + 0.22) * 4.3, p.y + Math.sin(p.yaw + 0.22) * 4.3, 1.5, p.x, p.y, z, 30); w.focus = 4.3; }
        else if (this.shot === 'striker') { const a = p.yaw - 0.5 + this.t * 0.035; set(p.x + Math.cos(a) * 3.6, p.y + Math.sin(a) * 3.6, 1.45, p.x, p.y, z * 0.96, 27); w.focus = 3.6; close(p, smooth(0.5, 1.7, this.t), 14); }
        else { const a = p.yaw + 0.3; set(p.x + Math.cos(a) * 5.2, p.y + Math.sin(a) * 5.2, 1.3, p.x, p.y, z * 0.9, 27); w.focus = 5; }
        w.body = 0.3; w.head = 0.2;
        break;
      }
      case 'mark': {
        // he comes towards the lens on his way back, and stops in front of it
        const p = this.subject?.rig ?? bw, x = this.subject ? this.subject.gx : bw.x, y = this.subject ? this.subject.gy : bw.y;
        if (this.cutNext) { const d = Math.atan2(y - p.y, x - p.x) + 0.3 * os; this.spot[0] = x + Math.cos(d) * 3.4; this.spot[1] = y + Math.sin(d) * 3.4; }
        set(this.spot[0], this.spot[1], 1.5, p.x, p.y, 1.36 * p.scale, 24); w.head = 0.12; w.focus = Math.hypot(this.spot[0] - p.x, this.spot[1] - p.y);
        close(p, Math.max(smooth(2.4, 0.5, Math.hypot(x - p.x, y - p.y)), smooth(0.5, 1.5, this.t)), clamp(62 / Math.max(w.focus, 1), 9, 16));
        break;
      }
      case 'groan': {
        const p = this.subject?.rig ?? bw, a = Math.PI + 0.32 * os;
        set(p.x + Math.cos(a) * 5.4, p.y + Math.sin(a) * 5.4, 1.35, p.x, p.y, 1.28 * p.scale, 24); w.body = 0.3; w.head = 0.2; w.focus = 5.4;
        close(p, smooth(0.15, 1.1, this.t), 12);
        break;
      }
      case 'kit': {
        // from the off side, a little up the pitch
        const p = this.subject?.rig ?? st, a = os * (0.95 - this.t * 0.03);
        set(p.x + Math.cos(a) * 3.7, p.y + Math.sin(a) * 3.7, 1.42, p.x, p.y, 1.3 * p.scale, 27); w.body = 0.3; w.head = 0.25; w.focus = 3.7;
        if ((m.nth ?? 0) & 2) close(p, smooth(0.3, 1.3, this.t), 14.5);
        break;
      }
      case 'words': {
        // two of the fielding side: from the wicket, both in the picture if they stand close, else over the shoulder of the one who points
        const p = this.subject?.rig ?? bw, q = this.mate?.rig ?? p, d = Math.hypot(q.x - p.x, q.y - p.y), near = d < 5;
        if (near) { const x = (p.x + q.x) / 2, y = (p.y + q.y) / 2, a = Math.atan2(-y, 3 - x) + 0.25 * os; set(x + Math.cos(a) * 6.2, y + Math.sin(a) * 6.2, 1.5, x, y, lerp(1.5, 1.3, smooth(1.5, 4, d)), clamp(3.6 + 4.7 * (d + 1), 12, 25)); w.focus = 6.2; }
        else { const a = Math.atan2(p.y - q.y, p.x - q.x) + 0.42; set(p.x + Math.cos(a) * 3.3, p.y + Math.sin(a) * 3.3, 1.72, p.x + (q.x - p.x) * 0.25, p.y + (q.y - p.y) * 0.25, 1.35, 30); w.focus = 3.3; }
        w.body = 0.3; w.head = 0.25;
        break;
      }
      // between overs: the two batters come together half-way
      // (with one of them on his way, until the other walks into the picture)
      case 'middle': { const u = smooth(4.2, 1.6, Math.abs(st.x - L / 2)); set(L / 2 - 3.6, 8.2, 1.5, lerp(st.x + (st.x < L / 2 ? 0.7 : -0.7), L / 2, u), lerp(st.y, 0.55, u), 1.2, 15.5); w.body = 0.3; w.head = 0.3; w.focus = 8.4; break; }
      case 'huddle': {
        const p = this.subject?.rig ?? bw, a = 2.6 + this.t * 0.16;
        set(p.x + Math.cos(a) * 7.2, p.y + Math.sin(a) * 7.2, 1.75, p.x, p.y, 1.3, 32); w.body = 0.35; w.head = 0.35; w.focus = 7;
        break;
      }
      case 'crease': { const x = this.creaseEnd ? L - PITCH.popping : PITCH.popping; set(x, -os * 12.5, 1.6, x + (this.creaseEnd ? -0.5 : 0.5), 0, 0.55, 15); break; }
      case 'tracking': { set(L + 5.4, 0.02, 2.75, 3.2, 0, 0.42, 17); const u = smooth(1.4, 5.2, this.t); w.eye[0] = lerp(L + 5.4, 8.6, u); w.eye[2] = lerp(2.75, 1.75, u); w.at[0] = lerp(3.2, 0.2, u); w.fov = lerp(17, 21, u) * portrait; w.body = 0.35; w.head = 0.35; break; }
      case 'analysis': set(10.06, -1.2, 118, 10.06, 0, 0, 48); break;
      case 'aerial': break;
    }
  }
  /** Upright windows see less to the sides, so their lenses open up. */
  portrait = 1;
}

function place(o: THREE.Vector3, p: Vec3, end: 0 | 1): void { if (end) o.set(L - p[0], p[2], p[1]); else o.set(p[0], p[2], -p[1]); }
const target = new THREE.Vector3();
/** the cameras that go after a ball that has been hit */
const AFTER: ReadonlySet<ShotId> = new Set<ShotId>(['broadcast', 'chase', 'bowler', 'spider', 'ball', 'square', 'stump', 'rope']);
