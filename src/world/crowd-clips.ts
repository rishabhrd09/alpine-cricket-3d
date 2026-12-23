// What spectators do, as short loops: every way of sitting or standing has its own calm watching, chatting, sipping,
// clapping, wincing and getting up, and everybody shares the celebrations on their feet and the children's running about.
// Loops are solved once per body shape while the ground loads and kept in a texture; from then on the graphics card reads
// them and no pose costs the processor anything.
import * as THREE from 'three';
import { TAU, clamp, lerp, smooth } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { CrowdPack } from './crowd-pack.ts';
import { BONES, C, CrowdRig, makeStance, setArm, setHand, setLeg, turn, type Arm, type Stance } from './crowd-rig.ts';

/** Ways to be at the cricket. The first three are for the grass slope, `step` for the low sleepers of the terraces. */
export const POSTURES = ['knees', 'cross', 'back', 'step', 'chair', 'lounge', 'folded', 'stand', 'lean', 'carry', 'ride'] as const;
export type Posture = (typeof POSTURES)[number];
export const ACTIONS = ['calm', 'rest', 'talk', 'drink', 'phone', 'point', 'hold', 'clap', 'gasp', 'rise'] as const;
export type Action = (typeof ACTIONS)[number];
export const LOOPS = ['armsUp', 'fist', 'fists', 'wave', 'flag', 'hat', 'applaud', 'hug', 'walk', 'run'] as const;
export const clipOf = (p: Posture, a: Action): number => POSTURES.indexOf(p) * ACTIONS.length + ACTIONS.indexOf(a);
export const loopOf = (l: (typeof LOOPS)[number]): number => POSTURES.length * ACTIONS.length + LOOPS.indexOf(l);
/** The grass slope these poses are made for, metres down per metre forward. */
export const BANK_FALL = 0.36;
export const SEAT = { step: 0.235, chair: 0.44 } as const;
/** How far in front of somebody leaning on it the fence is. */
export const LEAN_REACH = 0.36;

/** frames, frames a second, how far the eyes follow the ball */
const TIMING: Record<Action, [number, number, number]> = { calm: [24, 3, 1], rest: [20, 3, 1], talk: [30, 6, 0.12], drink: [30, 5, 0.75], phone: [10, 2.5, 0], point: [16, 4, 0.9], hold: [16, 4, 1], clap: [16, 24, 0.9], gasp: [12, 6, 0.55], rise: [14, 14, 0.8] };
const LOOP_TIMING: Record<(typeof LOOPS)[number], [number, number, number]> = { armsUp: [22, 14, 0.6], fist: [20, 14, 0.6], fists: [18, 14, 0.6], wave: [24, 12, 0.5], flag: [24, 12, 0.5], hat: [22, 14, 0.5], applaud: [16, 24, 0.8], hug: [24, 8, 0.45], walk: [16, 16, 0.4], run: [14, 21, 0] };
const SITS: readonly Posture[] = ['knees', 'cross', 'back', 'step', 'chair', 'lounge', 'ride'];

export interface ClipSet {
  /** quaternion and position for every bone of every frame, half floats */ frames: THREE.DataTexture;
  /** per clip: first frame, frames, frames a second, attention */ table: THREE.DataTexture;
  /** per posture and shape: where they stand once they have got up (y, z) */ stand: Float32Array;
  /** metres a second at which feet do not slide, by shape, for a body of scale 1 */ walk: Float32Array; run: Float32Array;
  framesPerShape: number; width: number;
}

const K: [Vec3, Vec3] = [[0, 0, 0], [0, 0, 0]], S: [Vec3, Vec3] = [[0, 0, 0], [0, 0, 0]], hp: Vec3 = [0, 0, 0], hd: Vec3 = [0, 0, 0], ch: Vec3 = [0, 0, 0];
const wave = (u: number, n = 1, ph = 0): number => Math.sin(TAU * (u * n + ph));
/** 0 to 1 and back within a loop: rises over [a, b], falls over [c, d]. */
const pulse = (u: number, a: number, b: number, c: number, d: number): number => smooth(a, b, u) * (1 - smooth(c, d, u));

/** Trunk and legs of a posture at rest. Returns the height of the ground under a point `z` ahead. */
function base(p: Posture, r: CrowdRig, P: Stance, lift: number, breath: number, u: number): (z: number) => number {
  const k = r.k, an = r.ankle, sway = wave(u, 1) * 0.5 + wave(u, 2, 0.3) * 0.25;
  const fall = p === 'knees' || p === 'cross' || p === 'back' ? BANK_FALL : 0, g = (z: number): number => -fall * z, tilt = Math.atan(fall);
  P.x = 0; P.z = 0; P.yaw = 0; P.bend = 0; P.cyaw = sway * 0.03; P.cbend = 0; P.hyaw = sway * 0.12; P.hpitch = 0.04; P.hroll = wave(u, 1, 0.2) * 0.03;
  const [L, R] = P.legs, stand = r.shape.joints[1] + 0.016;
  switch (p) {
    case 'knees':
      P.y = 0.1 * k + lift; P.lean = -0.12; P.clean = 0.42 + breath * 0.02;
      setLeg(L, 0.115 * k, g(0.47 * k) + an, 0.47 * k, 0.12, 1, 0.5, tilt, 0.12); setLeg(R, -0.115 * k, g(0.5 * k) + an, 0.5 * k, -0.12, 1, 0.5, tilt, -0.12); break;
    case 'cross':
      P.y = 0.1 * k + lift; P.lean = -0.1; P.clean = 0.26 + breath * 0.02;
      setLeg(L, -0.12 * k, g(0.3 * k) + 0.075 * k, 0.3 * k, 1, 0.42, 0.35, 0.9, -0.9); setLeg(R, 0.1 * k, g(0.2 * k) + 0.07 * k, 0.2 * k, -1, 0.42, 0.35, 0.9, 0.9); break;
    case 'back':
      P.y = 0.1 * k + lift; P.lean = -0.5; P.clean = 0.12 + breath * 0.02; P.hpitch = 0.1;
      setLeg(L, 0.11 * k, g(0.79 * k) + an, 0.79 * k, 0.15, 1, 0.3, -0.35, 0.3); setLeg(R, -0.12 * k, g(0.56 * k) + an, 0.56 * k, -0.1, 1, 0.4, tilt, -0.15); break;
    case 'step':
      P.y = SEAT.step + 0.1 * k + lift; P.lean = 0.02; P.clean = 0.5 + breath * 0.02;
      setLeg(L, 0.15 * k, an, 0.42 * k, 0.2, 1, 0.5, 0, 0.2); setLeg(R, -0.14 * k, an, 0.4 * k, -0.2, 1, 0.5, 0, -0.2); break;
    case 'chair': case 'lounge': {
      const loll = p === 'lounge';
      P.y = SEAT.chair + 0.1 * k + lift; P.lean = loll ? -0.3 : -0.1; P.clean = (loll ? 0.16 : 0.12) + breath * 0.02;
      // short legs do not reach the ground
      const dangle = P.y - r.shin * 0.99, y = Math.max(an, dangle), kid = dangle > an + 0.02;
      if (loll && !kid) { setLeg(L, 0.0, an + 0.055, r.thigh + 0.34 * k, 0.1, 1, 0.3, -0.5, 0.1); setLeg(R, -0.02 * k, an - 0.01, r.thigh + 0.3 * k, -0.1, 1, 0.3, -0.5, -0.25); }
      else { const swing = kid ? wave(u, 2) * 0.05 : 0; setLeg(L, 0.115 * k, y, r.thigh * (kid ? 0.96 : 1) + swing, 0.15, 0.6, 1, kid ? 0.3 : 0, 0.15); setLeg(R, -0.12 * k, y, r.thigh * (kid ? 0.96 : 0.94) - swing, -0.18, 0.6, 1, kid ? 0.3 : 0, -0.18); }
      break;
    }
    case 'ride':
      P.y = 0.09 * k + lift; P.lean = 0.02; P.clean = 0.2;
      setLeg(L, 0.115, P.y - r.shin * 0.9, r.thigh * 0.8, 0.25, 0.4, 1, 0.5, 0); setLeg(R, -0.115, P.y - r.shin * 0.9, r.thigh * 0.8, -0.25, 0.4, 1, 0.5, 0); break;
    case 'lean':
      P.y = stand - 0.035; P.z = -0.14 * k; P.lean = 0.3; P.clean = 0.26 + breath * 0.015; P.x = sway * 0.012; P.hpitch = 0.02;
      setLeg(L, 0.11 * k, an, 0.02, 0.05, 0, 1, 0, 0.15); setLeg(R, -0.12 * k, an, -0.24 * k, -0.05, 0, 1, 0.02, -0.25); break;
    default:
      // weight on the right leg, the left one easy; it shifts a little over the loop
      P.y = stand - 0.014 - Math.abs(sway) * 0.004; P.x = -0.028 * k + sway * 0.014; P.z = -0.01; P.bend = -0.045; P.cbend = 0.06; P.lean = -0.02; P.clean = 0.05 + breath * 0.015; P.yaw = 0.05; P.cyaw -= 0.03;
      setLeg(L, 0.13 * k, an, 0.055 * k, 0.12, 0, 1, 0, 0.4); setLeg(R, -0.095 * k, an, -0.02 * k, -0.05, 0, 1, 0, -0.22);
  }
  return g;
}

/** Hands of a posture at rest; legs and trunk are already solved into `r`. */
function hands(p: Posture, second: boolean, r: CrowdRig, P: Stance, g: (z: number) => number, u: number): void {
  const k = r.k, [A, B] = P.arms, st = wave(u, 1, 0.1) * 0.008;
  for (let s = 0; s < 2; s++) { r.joint(C.SHIN + s * C.LEG, K[s]); r.joint(C.UARM + s * C.ARM, S[s]); }
  r.joint(C.HIPS, hp); r.joint(C.HEAD, hd); r.joint(C.CHEST, ch);
  const onThigh = (s: number, t: number): void => {
    const a = P.arms[s], sd = s ? -1 : 1, th = (C.THIGH + s * C.LEG) * 3, x = lerp(r.p[th], K[s][0], t), y = lerp(r.p[th + 1], K[s][1], t), z = lerp(r.p[th + 2], K[s][2], t), dy = K[s][1] - r.p[th + 1], dz = K[s][2] - r.p[th + 2], l = Math.hypot(dy, dz) || 1;
    setArm(a, x + sd * 0.01, y + 0.088 * k * (dz / l) + 0.012, z - 0.088 * k * (dy / l), sd, -0.35, -0.7, 0.12); setHand(a, -sd * 0.22, dy / l - 0.08, dz / l, 0, -dz / l, dy / l);
  };
  const folded = (): void => {
    const y = lerp(ch[1], S[0][1], 0.38), z = ch[2] + 0.205 * k;
    setArm(A, -0.115 * k, y + 0.012, z + 0.012 + st, 1, -0.75, 0.1, 0.3); setHand(A, -0.95, 0.12, -0.3, 0.2, 0, -1);
    setArm(B, 0.105 * k, y - 0.03, z - 0.035 + st, -1, -0.75, 0.1, 0.45); setHand(B, 0.9, 0.05, -0.42, -0.35, 0, -0.95);
  };
  const clasp = (x: number, y: number, z: number, ex: number, ey: number, ez: number): void => {
    setArm(A, x + 0.062 * k, y, z, ex, ey, ez, 0.42); setHand(A, -0.72, -0.15, 0.62, -0.62, -0.1, -0.76);
    setArm(B, x - 0.062 * k, y + 0.012, z - 0.004, -ex, ey, ez, 0.42); setHand(B, 0.72, -0.15, 0.62, 0.62, -0.1, -0.76);
  };
  const hang = (s: number): void => { const a = P.arms[s], sd = s ? -1 : 1; setArm(a, S[s][0] + sd * 0.075 * k, S[s][1] - (r.uarm + r.farm) * 0.965, S[s][2] + 0.035 + st, sd * 0.4, 0, -1, 0.32); setHand(a, -sd * 0.05, -1, 0.12, -sd, 0, -0.2); };
  switch (p) {
    case 'knees': {
      const mx = (K[0][0] + K[1][0]) / 2, my = (K[0][1] + K[1][1]) / 2, mz = (K[0][2] + K[1][2]) / 2;
      if (second) { for (let s = 0; s < 2; s++) { const sd = s ? -1 : 1; setArm(P.arms[s], K[s][0] - sd * 0.03 * k, K[s][1] + 0.052 * k, K[s][2] + 0.125 * k, sd, -0.3, -0.5, 0.3); setHand(P.arms[s], -sd * 0.35, -0.82, 0.45, -sd * 0.2, -0.42, -0.88); } } else {
        setArm(A, mx + 0.085 * k, my - 0.13 * k, mz + 0.128 * k, 1, -0.45, -0.3, 0.45); setHand(A, -0.96, -0.12, 0.1, 0.05, 0, -1);
        setArm(B, mx - 0.075 * k, my - 0.115 * k, mz + 0.148 * k, -1, -0.45, -0.3, 0.45); setHand(B, 0.96, -0.12, 0.05, -0.05, 0, -1);
      } break;
    }
    case 'cross': if (second) clasp(0, g(0.24 * k) + 0.2 * k, 0.25 * k, 1, -0.4, -0.3); else { onThigh(0, 0.8); onThigh(1, 0.74); } break;
    case 'back': {
      const z = -0.33 * k;
      setArm(A, 0.27 * k, g(z) + 0.058 * k, z, 0.7, 0.2, -1, 0.05); setHand(A, 0.55, -0.12, -0.85, 0.05, -1, 0.05);
      if (second) { setArm(B, K[1][0] + 0.02, K[1][1] + 0.055 * k, K[1][2] + 0.06 * k, -1, -0.3, -0.5, 0.25); setHand(B, 0.2, -0.75, 0.6, 0.1, -0.6, -0.8); } else { setArm(B, -0.27 * k, g(z) + 0.058 * k, z + 0.02, -0.7, 0.2, -1, 0.05); setHand(B, -0.5, -0.12, -0.85, -0.05, -1, 0.05); }
      break;
    }
    case 'step': if (second) { onThigh(0, 0.78); onThigh(1, 0.7); } else clasp(0, (K[0][1] + K[1][1]) / 2 + 0.03 * k, (K[0][2] + K[1][2]) / 2 + 0.05 * k, 1, -0.5, -0.4); break;
    case 'chair': if (second) clasp(0, (K[0][1] + hp[1]) / 2 + 0.115 * k, lerp(hp[2], K[0][2], 0.5), 1, -0.4, -0.4); else { onThigh(0, 0.72); onThigh(1, 0.62); } break;
    case 'lounge': if (second) folded(); else clasp(0, hp[1] + 0.14 * k, hp[2] + 0.2 * k, 1, -0.4, -0.5); break;
    case 'folded': if (second) { for (let s = 0; s < 2; s++) { const sd = s ? -1 : 1; setArm(P.arms[s], sd * 0.055 * k, hp[1] + 0.045 * k, hp[2] - 0.165 * k, sd, 0, -0.6, 0.4); setHand(P.arms[s], -sd * 0.6, -0.78, 0.1, 0, 0.15, sd > 0 ? 1 : -1); } } else folded(); break;
    case 'stand':
      if (second) clasp(-0.01, hp[1] + 0.03 * k, hp[2] + 0.2 * k, 1, -0.2, -0.6);
      else { setArm(A, 0.185 * k, hp[1] + 0.075 * k, hp[2] + 0.015, 1, 0.1, -0.55, 0.2); setHand(A, -0.35, -0.42, 0.84, -0.92, 0, -0.38); hang(1); } break;
    case 'lean': {
      const z = LEAN_REACH + 0.02, y = 1.045;
      setArm(A, second ? 0.14 : 0.02, y + 0.006, z, 1, 0.1, -0.35, 0.3); setHand(A, second ? -0.35 : -0.93, -0.25, second ? 0.9 : 0.2, 0, -1, -0.25);
      setArm(B, second ? -0.14 : -0.04, y - 0.012, z + 0.03, -1, 0.1, -0.35, 0.3); setHand(B, second ? 0.35 : 0.93, -0.25, second ? 0.9 : 0.2, 0, -1, -0.25); break;
    }
    case 'carry': for (let s = 0; s < 2; s++) { const sd = s ? -1 : 1; setArm(P.arms[s], sd * 0.125 * k, S[0][1] - 0.13 * k, ch[2] + 0.2 * k, sd, -0.8, -0.1, 0.55); setHand(P.arms[s], -sd * 0.5, 0.85, -0.1, -sd * 0.2, 0, -1); } break;
    case 'ride': for (let s = 0; s < 2; s++) { const sd = s ? -1 : 1; setArm(P.arms[s], sd * 0.085, hp[1] + 0.1, 0.15, sd, -0.4, -0.3, 0.3); setHand(P.arms[s], -sd * 0.5, -0.15, 0.85, -sd * 0.4, -0.9, 0.1); }
  }
}
/** The right hand round something that must stay upright. */
function holdUp(P: Stance, r: CrowdRig, sits: boolean, up: number): void {
  const B = P.arms[1], k = r.k;
  if (sits) setArm(B, lerp(r.p[C.THIGH * 3 + 9], K[1][0], 0.6) - 0.01, lerp(hp[1], K[1][1], 0.6) + 0.13 * k + up, lerp(hp[2], K[1][2], 0.6), -1, -0.5, -0.5, 0.62);
  else setArm(B, S[1][0] - 0.0, ch[1] - 0.02 * k + up, ch[2] + 0.27 * k, -0.8, -1, -0.4, 0.62);
  setHand(B, 0.5, 0.02, 0.86, 0.86, 0, -0.5);
}

/** Solves one frame of one clip. */
function act(p: Posture, a: Action, u: number, r: CrowdRig, P: Stance, lift: number, standAt: Vec3): void {
  const k = r.k, sits = SITS.includes(p), breath = wave(u, a === 'calm' ? 2 : 1), anchored = p === 'back' || p === 'lean' || p === 'carry';
  let g = base(p, r, P, lift, breath, u);
  const { arms } = P, talk = a === 'talk' ? smooth(0, 0.12, u) * (1 - smooth(0.88, 1, u)) : 0;
  const said = wave(u, 5) * 0.5 + wave(u, 3, 0.2) * 0.5, nod = wave(u, 6, 0.1);
  if (a === 'talk') { P.cyaw += 0.26 * (0.7 + 0.3 * talk); P.hyaw = 0.85 + 0.14 * wave(u, 2) - 0.42 * pulse(u, 0.55, 0.62, 0.72, 0.8); P.hpitch = 0.03 + 0.045 * nod * talk; P.hroll = 0.06 * wave(u, 1, 0.3); }
  const sip = a === 'drink' ? pulse(u, 0.12, 0.3, 0.5, 0.68) : 0;
  if (a === 'drink') { P.hpitch = lerp(0.05, -0.16, sip * smooth(0.28, 0.36, u)); P.hyaw *= 0.5; P.clean -= sip * 0.06; }
  if (a === 'phone') { P.hpitch = 0.52 + 0.02 * wave(u, 1); P.hyaw = 0.04; P.clean += 0.16; if (p === 'back') { P.lean += 0.3; } }
  if (a === 'point') { P.cyaw += 0.1; P.hyaw = 0.1; P.hpitch = 0.03; P.clean += 0.05; }
  if (a === 'clap') { P.clean += p === 'back' ? 0.2 : -0.08; if (p === 'back') P.lean += 0.42; if (p === 'lean') { P.lean -= 0.24; P.z += 0.06; } P.y += Math.abs(wave(u, 1.5)) * 0.004; P.hpitch = 0; P.hroll = wave(u, 1) * 0.02; }
  const head = POSTURES.indexOf(p) % 2 === 0, tight = a === 'gasp' ? 0.92 + 0.08 * wave(u, 1) : 0;
  if (a === 'gasp') { P.lean += head ? -0.1 : 0.16; P.clean += head ? -0.16 : 0.1; if (p === 'back') P.lean += 0.35; if (p === 'lean') P.lean -= 0.22; P.hpitch = head ? -0.12 : 0.1; P.hyaw = 0; if (!sits) P.y -= 0.02; }

  if (a === 'rise') {
    // gather the feet, lean out over them, push up, arms coming up with it
    const s = u, sx = P.x, sy = P.y, sz = P.z, lean0 = P.lean, clean0 = P.clean, gather = smooth(0, 0.34, s), go = smooth(0.16, 0.86, s), up = Math.pow(go, 1.25), over = Math.sin(Math.PI * clamp((s - 0.05) / 0.8, 0, 1)), standing = r.shape.joints[1] + 0.012;
    for (let i = 0; i < 2; i++) { const L = P.legs[i], sd = i ? -1 : 1; L.x = lerp(L.x, sd * 0.12 * k, gather); L.y = lerp(L.y, standAt[1] + r.ankle, gather) + Math.sin(Math.PI * gather) * 0.03; L.z = lerp(L.z, standAt[2] + (i ? -0.05 : 0.05) * k, gather); L.pitch = lerp(L.pitch, 0, gather); L.yaw = lerp(L.yaw, sd * 0.25, gather); L.kx = lerp(L.kx, sd * 0.15, gather); L.ky = lerp(L.ky, 0.3, gather); L.kz = lerp(L.kz, 1, gather); }
    P.x = lerp(sx, 0, go); P.z = lerp(sz, standAt[2] - 0.01, smooth(0.08, 0.7, s)); P.y = lerp(sy, standAt[1] + standing, up); P.yaw *= 1 - go; P.bend *= 1 - go;
    P.lean = lerp(lean0, -0.02, go) + over * (sits ? 0.55 : 0.06); P.clean = lerp(clean0, 0.0, go) + over * (sits ? 0.25 : 0); P.hpitch = -0.05 - over * 0.1; P.hyaw = 0;
  }
  r.trunk(P); r.legs(P);
  hands(p, a === 'rest', r, P, g, u);
  const [A, B] = arms;

  if (a === 'talk') {
    // the far hand makes the point; the near one stays where it was
    if (p !== 'carry' && p !== 'ride') { const x = S[1][0] + 0.09 * k, y = ch[1] - 0.03 * k + 0.05 * said * k, z = ch[2] + 0.3 * k, t = talk; const hx = B.x, hy = B.y, hz = B.z; setArm(B, lerp(hx, x + 0.05 * wave(u, 2) * k, t), lerp(hy, y, t), lerp(hz, z, t), -0.7, -1, -0.3, 0.22); if (t > 0.5) setHand(B, 0.42, 0.3 + 0.25 * said, 0.85, 0.75, 0.55, -0.36); else B.held = false; }
  } else if (a === 'drink') {
    holdUp(P, r, sits && p !== 'ride', 0);
    const f: Vec3 = [1, 0.06, -0.16], tip = smooth(0.28, 0.36, u) * (1 - smooth(0.46, 0.52, u)) * 0.85, n: Vec3 = [-0.1, -Math.sin(tip), -Math.cos(tip)], hk = r.k;
    // rim to the lips
    const m: Vec3 = [hd[0], hd[1] + 0.028 * hk, hd[2] + 0.137 * hk], x = m[0] - f[0] * 0.083 * hk - n[0] * 0.04, y = m[1] - 0.045 * hk - n[1] * 0.02 - 0.01 * tip, z = m[2] + 0.055 * hk - n[2] * 0.042 - tip * 0.02;
    B.x = lerp(B.x, x, sip); B.y = lerp(B.y, y, sip) + Math.sin(Math.PI * sip) * 0.01; B.z = lerp(B.z, z, sip) + Math.sin(Math.PI * sip) * 0.05; B.ex = -0.8; B.ey = lerp(B.ey, -0.7, sip); B.ez = lerp(B.ez, 0.1, sip); setHand(B, lerp(B.fx, f[0], sip), lerp(B.fy, f[1], sip), lerp(B.fz, f[2], sip), lerp(B.nx, n[0], sip), lerp(B.ny, n[1], sip), lerp(B.nz, n[2], sip)); B.grip = 0.62;
  } else if (a === 'phone') {
    const y = ch[1] + 0.03 * k, z = ch[2] + 0.25 * k; setArm(B, -0.035 * k, y, z, -0.7, -1, -0.2, 0.3); setHand(B, 0.12, 0.7, 0.68, 0.25, 0.68, -0.68);
    if (!anchored) { setArm(A, 0.075 * k, y - 0.02, z + 0.02, 0.7, -1, -0.2, 0.4); setHand(A, -0.45, 0.62, 0.62, -0.25, 0.5, -0.6); }
  } else if (a === 'hold') { holdUp(P, r, sits && p !== 'ride', 0.05 * k + 0.012 * wave(u, 2)); B.grip = 0.95; const w = 0.16 * wave(u, 1); setHand(B, 0.5 + w, 0.1, 0.86, 0.86, w, -0.5); } else if (a === 'point') {
    const y = S[1][1] - 0.05 * k + 0.03 * wave(u, 1), jab = 0.5 + 0.5 * wave(u, 2); setArm(B, S[1][0] + 0.12 * k, y, S[1][2] + (0.5 + 0.03 * jab) * k, -0.5, -1, -0.2, 0.14); setHand(B, 0.12, 0.1, 0.98, 0.94, -0.3, -0.1);
  } else if (a === 'clap') {
    // three claps a loop, never quite alike
    const n = u * 3, c = n - Math.floor(n), open = Math.pow(Math.abs(Math.cos(Math.PI * c)), 0.8), wide = (0.085 + 0.02 * wave(Math.floor(n) / 3)) * k, y = ch[1] + (p === 'knees' ? 0.12 : 0.055) * k, z = ch[2] + (p === 'knees' ? 0.31 : 0.285) * k, x = open * wide;
    setArm(A, 0.03 + x, y - 0.006 * open, z, 1, -0.75, -0.25, 0.08); setHand(A, -0.24 + 0.3 * open, 0.66, 0.68, -1, 0.12, 0.12); setArm(B, -0.03 - x, y + 0.02, z - 0.006, -1, -0.75, -0.25, 0.1); setHand(B, 0.24 - 0.3 * open, 0.55, 0.78, 1, 0.12, 0.12);
  } else if (a === 'gasp') {
    if (head) for (let i = 0; i < 2; i++) { const sd = i ? -1 : 1; setArm(arms[i], hd[0] + sd * (0.135 + 0.02 * (1 - tight)) * k, hd[1] + 0.085 * k, hd[2] + 0.055 * k, sd, 0.15, 0.35, 0.18); setHand(arms[i], -sd * 0.42, 0.72, -0.5, -sd * 0.9, -0.25, -0.35); }
    else { setArm(B, hd[0] - 0.075 * k, hd[1] - 0.055 * k, hd[2] + 0.165 * k, -0.8, -1, 0.2, 0.15); setHand(B, 0.6, 0.75, -0.15, 0.2, 0, -1); setArm(A, hd[0] + 0.07 * k, hd[1] - 0.065 * k, hd[2] + 0.175 * k, 0.8, -1, 0.2, 0.15); setHand(A, -0.62, 0.72, -0.15, -0.2, 0, -1); }
  } else if (a === 'rise') {
    const s = smooth(0.12, 0.92, u), push = pulse(u, 0.04, 0.2, 0.34, 0.6);
    for (let i = 0; i < 2; i++) {
      const sd = i ? -1 : 1, W = arms[i], x = S[i][0] + sd * 0.07 * k, y = lerp(ch[1] - 0.12 * k, ch[1] - 0.02 * k, s), z = ch[2] + 0.23 * k;
      W.x = lerp(W.x, x, s); W.y = lerp(W.y, y, s) - push * 0.05 * k; W.z = lerp(W.z, z, s); W.ex = lerp(W.ex, sd * 0.35, s); W.ey = lerp(W.ey, -1, s); W.ez = lerp(W.ez, -0.5, s); W.grip = lerp(W.grip, 0.6, s);
      if (s > 0.25) W.held = false;
    }
  }
  r.arms(P);
}

/** Up on their feet: the celebrations, authored about the spot between the feet. */
function celebrate(l: (typeof LOOPS)[number], u: number, r: CrowdRig, P: Stance): void {
  const k = r.k, an = r.ankle, H = r.shape.joints[1] + 0.012, b = (n: number, ph = 0): number => 0.5 + 0.5 * wave(u, n, ph);
  P.x = 0; P.z = -0.01; P.yaw = 0; P.bend = 0; P.lean = -0.02; P.clean = -0.03; P.cyaw = 0; P.cbend = 0; P.hyaw = 0; P.hpitch = -0.1; P.hroll = 0;
  const [L, R] = P.legs, [A, B] = P.arms;
  if (l === 'walk' || l === 'run') { gait(l === 'run', u, r, P); return; }
  let hop = 0, dip = 0.02;
  if (l === 'armsUp') { const c = (u * 2) % 1; hop = Math.max(0, Math.sin(TAU * (c - 0.12))) * 0.1 * k; dip = 0.02 + Math.max(0, -Math.sin(TAU * (c - 0.12))) * 0.07 * k; P.clean = -0.08 + dip; }
  if (l === 'applaud') { dip = 0.02 + 0.02 * b(2) * k; P.cyaw = 0.05 * wave(u, 1); P.lean = 0.02; }
  if (l === 'fists') { dip = 0.015 + 0.05 * b(2, 0.5) * k; P.clean = -0.06 * b(2); }
  if (l === 'fist') { dip = 0.02 + 0.035 * b(2, 0.25) * k; P.cyaw = 0.12 * wave(u, 2); P.clean = 0.03 * wave(u, 2, 0.1); }
  if (l === 'wave' || l === 'flag' || l === 'hat') { P.x = 0.035 * wave(u, 1) * k; P.bend = 0.04 * wave(u, 1); P.cbend = -0.09 * wave(u, 1); P.hroll = 0.05 * wave(u, 1); }
  if (l === 'hug') { P.x = 0.04 * wave(u, 1) * k + 0.03; P.cbend = -0.06 - 0.05 * wave(u, 1); P.hyaw = 0.25 + 0.25 * wave(u, 1, 0.2); P.hroll = -0.06; dip = 0.018 + 0.015 * b(2); }
  P.y = H - dip + hop;
  const air = smooth(0.005, 0.05, hop);
  setLeg(L, 0.125 * k, an + hop * 0.92, 0.035, 0.12, 0, 1, air * 0.5, 0.25); setLeg(R, -0.125 * k, an + hop * 0.92, -0.04, -0.12, 0, 1, air * 0.5, -0.25);
  r.trunk(P); r.legs(P);
  for (let s = 0; s < 2; s++) r.joint(C.UARM + s * C.ARM, S[s]);
  r.joint(C.HEAD, hd); r.joint(C.CHEST, ch); r.joint(C.HIPS, hp);
  const reach = r.uarm + r.farm;
  if (l === 'armsUp') for (let s = 0; s < 2; s++) { const sd = s ? -1 : 1, w = 0.26 + 0.08 * wave(u, 2, s * 0.13); setArm(P.arms[s], S[s][0] + sd * w * reach, S[s][1] + reach * (0.86 + 0.08 * b(2)), S[s][2] + 0.1 * k, sd, -0.1, 0.35, s ? 0.75 : 0.1); setHand(P.arms[s], sd * 0.2, 0.96, 0.05, -sd * 0.35, 0.05, 0.93); }
  // the arm that is not doing anything hangs a little away from the body and swings with it
  const idle = (W: Arm, i: number): void => { const sd = i ? -1 : 1; setArm(W, S[i][0] + sd * (0.17 + 0.02 * wave(u, 1)) * k, S[i][1] - reach * 0.83, S[i][2] + (0.13 + 0.03 * wave(u, 2)) * k, sd * 0.35, -0.1, -1, 0.35); };
  if (l === 'fist') { const t = b(2); setArm(B, S[1][0] - 0.1 * k, S[1][1] + lerp(0.1, 0.8, t) * reach, S[1][2] + lerp(0.34, 0.16, t) * k, -0.8, -0.8, 0.3, 1); setArm(A, S[0][0] + 0.02 * k, S[0][1] - lerp(0.1, 0.02, t) * k, S[0][2] + 0.24 * k, 0.35, -1, -0.15, 0.95); }
  if (l === 'fists') for (let s = 0; s < 2; s++) { const sd = s ? -1 : 1, t = b(2, s * 0.09); setArm(P.arms[s], S[s][0] + sd * lerp(0.05, 0.16, t) * k, S[s][1] + lerp(0.06, 0.74, t) * reach, S[s][2] + lerp(0.3, 0.12, t) * k, sd * 0.7, -0.9, 0.3, 1); }
  if (l === 'wave' || l === 'flag') { const w = wave(u, 2); setArm(B, S[1][0] - (0.13 + 0.17 * w) * k, S[1][1] + reach * (0.9 - 0.05 * w * w), S[1][2] + 0.08 * k, -1, -0.1, 0.2, l === 'flag' ? 0.95 : 0.06); setHand(B, -0.25 - 0.4 * w, 0.95, 0.1, 0.1, 0.1, 1); idle(A, 0); }
  if (l === 'hat') { const w = wave(u, 2), v = wave(u, 2, 0.25); setArm(B, S[1][0] - (0.02 + 0.16 * w) * k, S[1][1] + reach * (0.84 + 0.05 * v), S[1][2] + (0.13 + 0.06 * v) * k, -1, -0.2, 0.2, 0.6); setHand(B, 0.12 - 0.5 * w, 0.93, 0.25, 0.1, -0.2, 0.95); idle(A, 0); }
  if (l === 'applaud') {
    const n = u * 3, c = n - Math.floor(n), open = Math.pow(Math.abs(Math.cos(Math.PI * c)), 0.8), x = open * 0.1 * k, y = S[0][1] + (-0.085 + 0.03 * wave(u, 1)) * k, z = ch[2] + 0.36 * k;
    setArm(A, 0.03 + x, y, z, 0.8, -1, 0.1, 0.06); setHand(A, -0.24 + 0.3 * open, 0.86, 0.42, -1, 0.12, 0.12); setArm(B, -0.03 - x, y + 0.02, z - 0.006, -0.8, -1, 0.1, 0.08); setHand(B, 0.24 - 0.3 * open, 0.8, 0.5, 1, 0.12, 0.12);
  }
  if (l === 'hug') { setArm(A, S[0][0] + 0.38 * k, S[0][1] - 0.03 * k, S[0][2] - 0.21 * k, 0.1, -0.6, -1, 0.3); setHand(A, 0.95, 0.12, 0.02, 0.05, -0.1, 1); const t = b(1, 0.1); setArm(B, S[1][0] - 0.12 * k, S[1][1] + lerp(0.55, 0.84, t) * reach, S[1][2] + 0.16 * k, -1, -0.2, 0.3, 0.95); }
  r.arms(P);
}

const STRIDE = { walk: 1.42, run: 2.05 };
/** Children up and about. The foot on the ground goes back at exactly the speed the body goes forward. */
function gait(run: boolean, u: number, r: CrowdRig, P: Stance): void {
  const k = r.k, an = r.ankle, H = r.shape.joints[1], hold = run ? 0.36 : 0.62, stride = (run ? STRIDE.run : STRIDE.walk) * k;
  P.y = H - (run ? 0.035 : 0.022) * k + (run ? 0.035 : 0.014) * k * Math.cos(TAU * (u * 2 - (run ? 0.18 + hold : 0.31) * 1)); P.lean = run ? 0.16 : 0.03; P.clean = run ? 0.08 : 0.04; P.yaw = 0.1 * wave(u, 1, 0.25) * (run ? 1.5 : 1); P.cyaw = -2 * P.yaw; P.hpitch = 0.02;
  for (let s = 0; s < 2; s++) {
    const t = (u + s * 0.5) % 1, L = P.legs[s], sd = s ? -1 : 1, front = (stride * hold) / 2;
    if (t < hold) { const q = t / hold; setLeg(L, sd * 0.06 * k, an, front - stride * t, 0, 0, 1, q < 0.15 ? -0.25 * (1 - q / 0.15) : smooth(0.6, 1, q) * 0.5, sd * 0.08); L.y += smooth(0.6, 1, q) * 0.05 * k; } else {
      const q = (t - hold) / (1 - hold), e = q * q * (3 - 2 * q); setLeg(L, sd * 0.06 * k, an + Math.sin(Math.PI * Math.min(1, q * 1.05)) * (run ? 0.24 : 0.1) * k + (1 - q) * 0.05 * k, lerp(-front, front, e), 0, 0.1, 1, lerp(run ? 1.1 : 0.7, -0.25, smooth(0, 0.8, q)), sd * 0.06);
    }
  }
  r.trunk(P); r.legs(P);
  for (let s = 0; s < 2; s++) { const sd = s ? -1 : 1, w = wave(u, 1, 0.25 + s * 0.5) * -1; r.joint(C.UARM + s * C.ARM, S[s]); if (run) setArm(P.arms[s], S[s][0] - sd * 0.02, S[s][1] - 0.2 * k + Math.max(0, w) * 0.12 * k, S[s][2] + (0.1 + w * 0.26) * k, sd * 0.5, -0.2, -1, 0.6); else setArm(P.arms[s], S[s][0] + sd * 0.05 * k, S[s][1] - (r.uarm + r.farm) * 0.94, S[s][2] + (0.05 + w * 0.17) * k, sd * 0.3, 0, -1, 0.35); }
  r.arms(P);
}

/** How far a sitter has to be lifted or lowered for body and clothes to meet the seat, from the far mesh of an outfit. */
function settle(pack: CrowdPack, shape: number, r: CrowdRig, p: Posture, P: Stance): number {
  if (!SITS.includes(p)) return 0;
  const fit = pack.outfits.find((o) => o.shapes.includes(shape))!, m = fit.far, q = m.shapes[fit.shapes.indexOf(shape)], o: Vec3 = [0, 0, 0], names = pack.parts, J = r.shape.joints, seat = p === 'step' ? SEAT.step : p === 'chair' || p === 'lounge' ? SEAT.chair : 0;
  const low = new Set([names.indexOf('bottom')]);
  act(p, 'calm', 0, r, P, 0, [0, 0, 0]);
  const slope = p === 'knees' || p === 'cross' || p === 'back' ? BANK_FALL : 0, depth: number[] = [];
  for (let i = 0; i < m.verts; i++) {
    if (!low.has(m.part[i])) continue;
    let y = 0, z = 0;
    const px = pack.lo[0] + (q[i * 4] / 65535) * pack.size, py = pack.lo[1] + (q[i * 4 + 1] / 65535) * pack.size, pz = pack.lo[2] + (q[i * 4 + 2] / 65535) * pack.size;
    for (let c = 0; c < 2; c++) { const w = m.skinWeight[i * 4 + c] / 255, b = m.skinIndex[i * 4 + c], j = b < 25 ? b : [C.UARM, C.FARM, C.HAND, C.UARM + 7, C.FARM + 7, C.HAND + 7, C.THIGH, C.SHIN, C.THIGH + 3, C.SHIN + 3][b - 25]; if (!w) continue; turn(r.q, b * 4, px - J[j * 3], py - J[j * 3 + 1], pz - J[j * 3 + 2], o); y += w * (o[1] + r.p[b * 3 + 1]); z += w * (o[2] + r.p[b * 3 + 2]); }
    if (z < 0.2 * r.k) depth.push(y + slope * z - seat);
  }
  depth.sort((x, y) => x - y);
  // flesh and cushion give: the lowest tenth of an inch goes into the seat
  return depth.length ? -depth[Math.min(2, depth.length - 1)] - 0.012 : 0;
}

/** Solves every clip for every shape. `pause` lets the page breathe between shapes. */
export async function bakeClips(pack: CrowdPack, pause: () => Promise<unknown>): Promise<ClipSet> {
  const clips = POSTURES.length * ACTIONS.length + LOOPS.length, table = new Float32Array(clips * 4), shapes = pack.shapes.length;
  let F = 0;
  const lay = (i: number, t: readonly [number, number, number]): void => { table[i * 4] = F; table[i * 4 + 1] = t[0]; table[i * 4 + 2] = t[1]; table[i * 4 + 3] = t[2]; F += t[0]; };
  for (const p of POSTURES) for (const a of ACTIONS) lay(clipOf(p, a), TIMING[a]);
  for (const l of LOOPS) lay(loopOf(l), LOOP_TIMING[l]);
  const width = 2048, texels = shapes * F * BONES * 2, height = Math.ceil(texels / width), data = new Uint16Array(width * height * 4), half = THREE.DataUtils.toHalfFloat;
  const stand = new Float32Array(POSTURES.length * shapes * 2), walk = new Float32Array(shapes), run = new Float32Array(shapes), P = makeStance();
  for (let s = 0; s < shapes; s++) {
    const r = new CrowdRig(pack.shapes[s]);
    const put = (frame: number): void => {
      let o = (s * F + frame) * BONES * 8;
      for (let b = 0; b < BONES; b++) { for (let c = 0; c < 4; c++) data[o++] = half(r.q[b * 4 + c]); for (let c = 0; c < 3; c++) data[o++] = half(r.p[b * 3 + c]); data[o++] = 0; }
    };
    POSTURES.forEach((p, pi) => {
      const at: Vec3 = p === 'knees' ? [0, 0, 0.36 * r.k] : p === 'cross' ? [0, 0, 0.24 * r.k] : p === 'back' ? [0, 0, 0.42 * r.k] : p === 'step' ? [0, 0, 0.36 * r.k] : p === 'chair' || p === 'lounge' ? [0, 0, Math.max(0.36, r.thigh * 0.95)] : p === 'lean' ? [0, 0, -0.06] : [0, 0, 0];
      if (pi < 3) at[1] = -BANK_FALL * at[2];
      stand[(pi * shapes + s) * 2] = at[1]; stand[(pi * shapes + s) * 2 + 1] = at[2];
      const lift = settle(pack, s, r, p, P);
      for (const a of ACTIONS) { const i = clipOf(p, a), n = table[i * 4 + 1]; for (let f = 0; f < n; f++) { act(p, a, a === 'rise' ? f / (n - 1) : f / n, r, P, lift, at); put(table[i * 4] + f); } }
    });
    for (const l of LOOPS) { const i = loopOf(l), n = table[i * 4 + 1]; for (let f = 0; f < n; f++) { celebrate(l, f / n, r, P); put(table[i * 4] + f); } }
    const spell = (l: 'walk' | 'run'): number => LOOP_TIMING[l][1] / LOOP_TIMING[l][0];
    walk[s] = STRIDE.walk * r.k * spell('walk'); run[s] = STRIDE.run * r.k * spell('run');
    await pause();
  }
  const frames = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType); frames.name = 'crowd-clips'; frames.needsUpdate = true;
  const tt = new THREE.DataTexture(table, clips, 1, THREE.RGBAFormat, THREE.FloatType); tt.name = 'crowd-clip-table'; tt.needsUpdate = true;
  return { frames, table: tt, stand, walk, run, framesPerShape: F, width };
}
