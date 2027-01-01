// What keeps a figure from being a statue: eyes that blink, dart and follow the ball, faces that change, a chest that
// rises, and cloth that knows how fast its wearer and the air are moving. It only writes a handful of numbers per frame;
// the vertex shader (figure-material.ts) does the rest.
import type * as THREE from 'three';
import { ATMO } from '../core/shading.ts';
import type { FigureUniforms } from './figure-material.ts';
import { MOODS } from './figure-people.ts';
import type { RigSkeleton } from './figure-rig.ts';
import { B, type Rig } from './skeleton.ts';

/** What a face can be told to show. */
export type Mood = 'calm' | 'focus' | 'surprise' | 'smile' | 'joy' | 'effort' | 'dismay' | 'squint' | 'blow' | 'talk' | 'shout' | 'roar';

const [BLINK, FOCUS, SURPRISE, SMILE, JOY, EFFORT, DISMAY, SQUINT, TALK, BLOW] = MOODS.map((_, i) => i), HEAD = B.HEAD;
/** What is more than one thing at once: a word with a smile, an appeal with the whole face, a roar of joy. */
const MIX: Partial<Record<Mood, readonly (readonly [number, number])[]>> = {
  joy: [[JOY, 0.94], [SQUINT, 0.42], [SURPRISE, 0.08]], dismay: [[DISMAY, 1], [SQUINT, 0.15]], focus: [[FOCUS, 1], [SQUINT, 0.12]], talk: [[SMILE, 0.42]], shout: [[SURPRISE, 0.38], [EFFORT, 0.26]], roar: [[JOY, 0.82], [EFFORT, 0.20], [SQUINT, 0.35]], blow: [[BLOW, 1]],
};
/** Seconds in which each comes up and dies away: a start is quick, a smile spreads and lingers. */
const RISE = [0, 0.15, 0.05, 0.20, 0.12, 0.07, 0.22, 0.20, 0.035, 0.12], FALL = [0, 0.30, 0.26, 0.60, 0.45, 0.22, 0.55, 0.50, 0.050, 0.20];
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const ramp = (a: number, b: number, v: number): number => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** Share of the way to a goal in `dt` when it takes about `time` to get there. */
const ease = (dt: number, time: number): number => 1 - Math.exp(-dt / time);

export class Life {
  private readonly u: FigureUniforms;
  private readonly bones: RigSkeleton;
  private readonly temper: number;
  private seed: number;
  private last = -1;
  private kind: Mood = 'calm';
  private strength = 0;
  /** seconds he has felt so */ private held = 0;
  private readonly goal = new Float32Array(MOODS.length);
  /** speech: how wide the mouth wants to be and how round, until when, and whether he is between two sentences */ private readonly vowel = [0, 0];
  private vowelTill = 0;
  private silent = false;
  private phraseTill = 0;
  private readonly show = new Float32Array(MOODS.length);
  private blinkAt: number;
  private blink = 1;
  private now = 0;
  private lookAt = false;
  private readonly target = [0, 0, 0];
  private dartAt = 0;
  private readonly dart = [0, 0];
  private readonly gaze = [0, 0];
  private breath: number;
  private tired = 0;
  private readonly at = new Float32Array(3);
  private readonly speed = new Float32Array(3);
  private readonly trail = new Float32Array(3);
  private readonly limbs = new Float32Array(12);
  private started = false;
  /** how deep the lines of this face are */ private readonly age: number;
  /** speed of the busiest limb, m/s */ private hard = 0;

  constructor(uniforms: FigureUniforms, bones: RigSkeleton, seed: number, umpire: boolean) {
    this.u = uniforms; this.bones = bones; this.seed = (seed * 2654435761) >>> 0;
    this.temper = 0.20 + 0.20 * this.rnd() + (umpire ? 0.12 : 0);
    this.blinkAt = this.rnd() * 4; this.breath = this.rnd() * 6;
    this.age = umpire ? 1.25 : 0.72 + 0.28 * this.rnd();
    uniforms.uLines.value.set(this.age, 0, 0, 0);
    uniforms.uSkew.value = (this.rnd() - 0.5) * 0.44;
  }

  /** The eyes go to this point (pitch frame, like the ball) until told otherwise; without arguments they wander. */
  watch(x?: number, y?: number, z?: number): void {
    this.lookAt = x !== undefined;
    if (x !== undefined) { this.target[0] = x; this.target[1] = y ?? 0; this.target[2] = z ?? 1.6; }
  }
  /** The face eases from whatever it shows into this; 'calm' lets it go. */
  feel(kind: Mood, amount: number): void {
    if (kind !== this.kind) { this.held = 0; this.phraseTill = 0; this.kind = kind; }
    this.strength = kind === 'calm' ? 0 : clamp(amount, 0, 1);
  }

  /** After the skeleton has been posed. `face` is off for figures too far away to have one. */
  step(rig: Rig, root: THREE.Object3D, face: boolean, given?: number): void {
    const clock = performance.now() / 1000, dt = given ?? clamp(clock - this.last, 0, 0.1);
    this.last = clock;
    if (dt < 1e-4 && this.started) return;
    this.now += dt;
    this.move(rig, root, dt);
    if (face) this.face(root, dt); else this.u.uMood.value.fill(0);
  }

  private move(rig: Rig, root: THREE.Object3D, dt: number): void {
    const { at, speed, trail, limbs, bones, u } = this, place = bones.place, a = root.rotation.y, c = Math.cos(a), s = Math.sin(a), step = Math.max(dt, 1 / 240);
    // the hips in the scene, so that a body moving within its own frame still makes wind
    const hx = root.position.x + (place[0] * c + place[2] * s) * rig.scale, hy = place[1] * rig.scale, hz = root.position.z + (-place[0] * s + place[2] * c) * rig.scale;
    let vx = (hx - at[0]) / step, vy = (hy - at[1]) / step, vz = (hz - at[2]) / step;
    const jumped = !this.started || vx * vx + vy * vy + vz * vz > 220;
    if (jumped) { vx = vy = vz = 0; speed.fill(0); trail.fill(0); }
    at[0] = hx; at[1] = hy; at[2] = hz;
    const k = ease(dt, 0.05), slow = ease(dt, 0.16);
    speed[0] += (vx - speed[0]) * k; speed[1] += (vy - speed[1]) * k; speed[2] += (vz - speed[2]) * k;
    for (let i = 0; i < 3; i++) trail[i] += (speed[i] - trail[i]) * slow;
    const gust = 1 + ATMO[23] * 0.6 * Math.sin(this.now * 0.9 + at[0] * 0.08) * Math.sin(this.now * 0.37 + 1), wind = ATMO[22] * 3.6 * gust;
    const ax = ATMO[20] * wind - speed[0], ay = -speed[1], az = ATMO[21] * wind - speed[2], air = u.uAir.value, fast = Math.hypot(ax, ay, az);
    // the shader works in the rest pose, whose axes are close enough to those of the figure
    air.set(ax * c - az * s, ay, ax * s + az * c, (air.w + dt * (5 + fast * 4.2)) % 6283.1853);
    const lx = clamp((trail[0] - speed[0]) * 0.012, -0.045, 0.045), ly = clamp((trail[1] - speed[1]) * 0.012, -0.04, 0.04), lz = clamp((trail[2] - speed[2]) * 0.012, -0.045, 0.045);
    u.uLag.value.set(lx * c - lz * s, ly, lx * s + lz * c);
    // how fast each limb swings about the hips: forearms for the sleeves, shins for the trouser legs
    const limb = u.uLimb.value; let most = 0;
    for (let i = 0; i < 4; i++) {
      const b = LIMBS[i] * 3, x = place[b] - place[0], y = place[b + 1] - place[1], z = place[b + 2] - place[2], o = i * 3;
      const v = jumped ? 0 : Math.min(18, Math.hypot(x - limbs[o], y - limbs[o + 1], z - limbs[o + 2]) / step);
      limbs[o] = x; limbs[o + 1] = y; limbs[o + 2] = z;
      const w = limb.getComponent(i); limb.setComponent(i, w + (v - w) * k);
      most = Math.max(most, i < 2 ? w : w * 0.7);
    }
    this.hard = most;
    u.uRaise.value.set(ramp(0.02, 0.2, place[B.FARM_L * 3 + 1] - place[B.UARM_L * 3 + 1]), ramp(0.02, 0.2, place[B.FARM_R * 3 + 1] - place[B.UARM_R * 3 + 1]));
    this.started = true;
    // breathing: deeper and faster for a while after running
    const work = ramp(2.5, 7, Math.hypot(speed[0], speed[2]));
    this.tired += (work - this.tired) * ease(dt, work > this.tired ? 3 : 14);
    this.breath += dt * (1.5 + 3.4 * this.tired);
    const g = u.uGaze.value; g.z = Math.sin(this.breath) * 0.8 + 0.2 * Math.sin(this.breath * 2 - 0.6); g.w = 0.0022 + 0.0060 * this.tired;
  }

  private face(root: THREE.Object3D, dt: number): void {
    const { show, goal, u, kind } = this, now = this.now;
    this.held += dt;
    // no expression is held still: it swells and sinks a little, and the widest grin settles into a smile
    const strength = this.strength * (1 + 0.10 * Math.sin(now * 1.7 + this.temper * 40) + 0.06 * Math.sin(now * 3.9 + this.temper * 90)), tire = kind === 'joy' || kind === 'roar' ? 0.45 * ramp(1.4, 3.6, this.held) : 0;
    // the strain of a swing or a delivery stroke shows by itself
    const strain = 0.75 * ramp(5.5, 11, this.hard), busy = Math.max(this.strength, strain);
    goal.fill(0);
    const mix = MIX[kind];
    if (mix) for (const [i, w] of mix) goal[i] = w * strength * (1 - tire);
    else if (kind !== 'calm') goal[MOODS.indexOf(kind as (typeof MOODS)[number])] = strength;
    goal[SMILE] = Math.max(goal[SMILE], tire * 1.3 * strength, kind === 'smile' ? 0 : this.temper * (1 - busy));
    goal[EFFORT] = Math.max(goal[EFFORT], strain, 0.12 * this.tired);
    if (kind !== 'focus' && this.lookAt) goal[FOCUS] = Math.max(goal[FOCUS], 0.08 * (1 - busy));
    goal[SQUINT] = Math.max(goal[SQUINT], this.glare(root) * (1 - 0.6 * goal[JOY]));
    this.speak(goal, kind);
    for (let i = 1; i < show.length; i++) show[i] += (Math.min(1, goal[i]) - show[i]) * ease(dt, goal[i] > show[i] ? RISE[i] : FALL[i]);
    this.eyes(root, dt);
    if (now > this.blinkAt) { this.blink = 0; this.blinkAt = now + 1.8 + 4.5 * this.rnd() * (this.lookAt ? 1.4 : 1); }
    this.blink += dt;
    // down in a twentieth of a second, up again rather slower
    const lid = this.blink < 0.055 ? this.blink / 0.055 : Math.max(0, 1 - Math.max(0, this.blink - 0.085) / 0.15);
    // the upper lid goes with the eye when it looks down
    show[BLINK] = Math.max(lid * lid * (3 - 2 * lid), clamp(-this.gaze[1] * 0.45, 0, 0.15));
    u.uMood.value.set(show);
    // skin folds where the muscles under it draw together
    u.uLines.value.set(this.age, Math.min(1, show[SURPRISE] * 0.95 + show[DISMAY] * 0.7 + show[BLOW] * 0.35) * this.age, Math.min(1, show[SMILE] * 0.62 + show[JOY] + show[EFFORT] * 0.15 + show[SQUINT] * 0.28) * this.age, Math.min(1, show[EFFORT] + show[FOCUS] * 0.55 + show[DISMAY] * 0.3 + show[SQUINT] * 0.45) * this.age);
  }

  /** How far the sun in his face, or a ball high up in a bright sky, makes him narrow his eyes. */
  private glare(root: THREE.Object3D): number {
    const sun = ATMO[1];
    if (sun < 0.04 || ATMO[28] > 0.5) return 0;
    // the way the face looks: forward is -z in the rest pose
    const t = this.bones.turn, o = HEAD * 4, x = t[o], y = t[o + 1], z = t[o + 2], w = t[o + 3], fx = -2 * (x * z + w * y), fy = -2 * (y * z - w * x), fz = -(1 - 2 * (x * x + y * y)), a = root.rotation.y, c = Math.cos(a), s = Math.sin(a);
    const facing = (fx * c + fz * s) * ATMO[0] + fy * ATMO[1] + (-fx * s + fz * c) * ATMO[2], peak = this.u.uWear.value.x > 0 ? 0.45 : 1;
    return Math.max(0.42 * ramp(0.35, 0.9, facing) * peak, this.lookAt ? 0.45 * ramp(0.10, 0.34, this.gaze[1] + Math.asin(clamp(fy, -1, 1)) * 0.6) : 0);
  }

  /** Words: a mouth that opens and rounds a handful of times a second, in sentences with a breath between them; or one long shout. */
  private speak(goal: Float32Array, kind: Mood): void {
    const now = this.now, loud = kind === 'shout' ? 1 : kind === 'roar' ? 0.62 : kind === 'talk' ? 0.55 : 0;
    // out of breath he takes it through his mouth
    goal[TALK] = Math.max(goal[TALK], 0.30 * this.tired * (0.7 + 0.3 * Math.sin(this.breath)));
    if (!loud || !this.strength) return;
    if (kind !== 'talk') { goal[TALK] = Math.max(goal[TALK], loud * this.strength * (0.86 + 0.14 * Math.sin(now * 9 + this.temper * 50)) * (1 - 0.7 * ramp(1.1, 2.2, this.held))); return; }
    if (now > this.phraseTill) { this.silent = this.held > 0.05 && !this.silent; this.phraseTill = now + (this.silent ? 0.35 + 1.3 * this.rnd() : 0.9 + 1.9 * this.rnd()); }
    if (now > this.vowelTill) { this.vowel[0] = this.rnd() < 0.24 ? 0.04 : 0.22 + 0.78 * this.rnd(); this.vowel[1] = this.rnd() < 0.3 ? 0.35 * this.rnd() : 0; this.vowelTill = now + 0.085 + 0.13 * this.rnd(); }
    if (this.silent) return;
    goal[TALK] = Math.max(goal[TALK], loud * this.strength * this.vowel[0]); goal[BLOW] = Math.max(goal[BLOW], this.strength * this.vowel[1]);
  }

  private eyes(root: THREE.Object3D, dt: number): void {
    const { target, gaze, dart, bones } = this, now = this.now;
    let yaw = 0, pitch = -0.02, held = false;
    if (this.lookAt) {
      // scene, then the figure's frame, then the head's
      const s = root.scale.x, x = (target[0] - root.position.x) / s, y = target[2] / s, z = (-target[1] - root.position.z) / s, a = root.rotation.y, c = Math.cos(a), n = Math.sin(a), h = HEAD * 3;
      let dx = x * c - z * n - bones.place[h], dy = y - bones.place[h + 1] - 0.09, dz = x * n + z * c - bones.place[h + 2];
      const t = bones.turn, o = HEAD * 4, qx = -t[o], qy = -t[o + 1], qz = -t[o + 2], qw = t[o + 3];
      const ux = 2 * (qy * dz - qz * dy), uy = 2 * (qz * dx - qx * dz), uz = 2 * (qx * dy - qy * dx);
      const rx = dx + qw * ux + qy * uz - qz * uy, ry = dy + qw * uy + qz * ux - qx * uz, rz = dz + qw * uz + qx * uy - qy * ux;
      dx = rx; dy = ry; dz = rz;
      const flat = Math.hypot(dx, dz);
      yaw = Math.atan2(-dx, -dz); pitch = Math.atan2(dy, flat);
      held = Math.abs(yaw) < 1.1;
      if (!held) { yaw = 0; pitch = 0; }
    }
    if (now > this.dartAt) {
      // eyes never rest on one spot: small jumps, now and then a glance aside
      this.dartAt = now + 0.35 + 1.9 * this.rnd();
      const far = held ? 0.012 : this.rnd() < 0.25 ? 0.30 : 0.07;
      dart[0] = (this.rnd() - 0.5) * 2 * far; dart[1] = (this.rnd() - 0.5) * far;
    }
    yaw = clamp(yaw + dart[0], -0.58, 0.58); pitch = clamp(pitch + dart[1], -0.42, 0.34);
    const jump = Math.abs(yaw - gaze[0]) + Math.abs(pitch - gaze[1]) > 0.06, k = ease(dt, jump ? 0.022 : 0.035);
    gaze[0] += (yaw - gaze[0]) * k; gaze[1] += (pitch - gaze[1]) * k;
    this.u.uGaze.value.x = gaze[0]; this.u.uGaze.value.y = gaze[1];
  }

  private rnd(): number { this.seed = (this.seed + 0x6d2b79f5) >>> 0; let t = this.seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
}

/** left forearm, right forearm, left shin, right shin */
const LIMBS = [B.FARM_L, B.FARM_R, B.SHIN_L, B.SHIN_R];
