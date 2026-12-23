// Everyone who is not batting or bowling at this moment: walking, jogging and sprinting; the ready crouch; gathering,
// diving, sliding, catching and throwing; the wicketkeeper; the umpires' signals; batters running between the wickets;
// appeals, applause and celebration. Each pose is a pure function of a little state, so a replay shows exactly what
// happened.
import { clamp, lerp, smooth, wrapAngle } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { ANKLE_H, ARM, FARM, HIP_H, PALM, UARM, aimArm, orientHand, reachArm, setFoot } from './skeleton.ts';
import type { ArmPose, BodyPose } from './skeleton.ts';

export type Action =
  | 'idle' | 'ready' | 'move' | 'gather' | 'slide' | 'dive' | 'catch' | 'throw' | 'flick' | 'appeal' | 'celebrate' | 'clap' | 'despair' | 'point' | 'crouch' | 'take' | 'stump'
  | 'signal' | 'watch' | 'lean' | 'run' | 'ground' | 'diveIn' | 'raise' | 'sip' | 'getup';
export type Signal = 'four' | 'six' | 'out' | 'notout' | 'wide' | 'noball' | 'bye' | 'legbye' | 'freehit' | 'review' | 'short' | 'dead';

/** What an animation needs to know about a person. */
export interface Mover {
  x: number; y: number;
  /** heading, rad */ hd: number;
  /** direction of travel, rad: sideways or backwards steps when it differs from the heading */ dir: number;
  /** speed, m/s, and distance covered so far: the stride follows the ground */ v: number; travelled: number;
  act: Action;
  /** seconds into the action */ t: number;
  /** point the action is about: the ball to catch, the stumps to throw at */ tx: number; ty: number; tz: number;
  /** what the eyes follow */ lx: number; ly: number; lz: number;
  signal: Signal | null;
  scale: number;
  /** individual habits */ seed: number;
  /** -1 the left hand, +1 the right */ side: number;
}

const hv = (m: Mover, f: number, l: number, out: Vec3, z = 0): Vec3 => { const c = Math.cos(m.hd), s = Math.sin(m.hd); out[0] = m.x + (c * f - s * l) * m.scale; out[1] = m.y + (s * f + c * l) * m.scale; out[2] = z * m.scale; return out; };
const _p: Vec3 = [0, 0, 0], _q: Vec3 = [0, 0, 0];
const armTo = (P: BodyPose, m: Mover, s: 0 | 1, f: number, l: number, z: number, ef: number, el: number, ez: number, grip = 0.3): ArmPose => {
  hv(m, f, l, _p, z);
  const c = Math.cos(m.hd), sn = Math.sin(m.hd);
  return reachArm(P.arms[s], _p[0], _p[1], _p[2], c * ef - sn * el, sn * ef + c * el, ez, grip);
};
const armAim = (P: BodyPose, m: Mover, s: 0 | 1, f: number, l: number, z: number, len: number, ef: number, el: number, ez: number, grip = 0.3): ArmPose => {
  const c = Math.cos(m.hd), sn = Math.sin(m.hd);
  return aimArm(P.arms[s], c * f - sn * l, sn * f + c * l, z, len, c * ef - sn * el, sn * ef + c * el, ez, grip);
};
const hand = (P: BodyPose, m: Mover, s: 0 | 1, ff: number, fl: number, fz: number, nf: number, nl: number, nz: number): void => {
  const c = Math.cos(m.hd), sn = Math.sin(m.hd);
  orientHand(P.arms[s], c * ff - sn * fl, sn * ff + c * fl, fz, c * nf - sn * nl, sn * nf + c * nl, nz);
};

/** Metres covered by a full cycle (two steps) at a speed. */
export const strideLength = (v: number): number => (v < 2.4 ? 0.86 + v * 0.42 : lerp(1.9, 4.1, smooth(2.4, 8, v)));

/** Walk, jog and sprint from ground covered: a foot on the ground stays where it is. */
export function gait(P: BodyPose, m: Mover, crouch = 0, lean = 0): void {
  const v = Math.max(0, m.v), k = m.scale, run = smooth(2.0, 3.8, v), sprint = smooth(4.5, 8, v), L = strideLength(v), ph = (((m.travelled / L + m.seed) % 1) + 1) % 1, go = smooth(0.05, 0.6, v);
  const duty = lerp(lerp(0.62, 0.36, run), 0.25, sprint), half = (L * duty) / 2, c = Math.cos(m.hd), s = Math.sin(m.hd), cd = Math.cos(m.dir), sd = Math.sin(m.dir), width = lerp(0.095, 0.045, run) * k + crouch * 0.13 * k;
  let bob = 0;
  P.yaw = m.hd; P.stretch = 0; P.blink = 0;
  for (let i = 0; i < 2; i++) {
    const p = (((ph + i * 0.5) % 1) + 1) % 1, side = i === 0 ? 1 : -1;       // left foot on the +left side
    let f: number, z = 0, pitch: number, down = true;
    if (p < duty) {
      const u = p / duty;
      f = half - u * 2 * half; pitch = lerp(-0.25 * (1 - run) - 0.05, 0, smooth(0, 0.22, u)) + lerp(0.6, 1.0, run) * smooth(0.52, 1, u);
      bob -= Math.sin(Math.PI * u) * lerp(-0.012, 0.045, run);
    } else {
      const u = (p - duty) / (1 - duty), e = u * u * (3 - 2 * u);
      f = -half + e * 2 * half - run * lerp(0.16, 0.24, sprint) * Math.sin(Math.PI * Math.min(1, u * 1.35)) * k; down = false;
      z = Math.sin(Math.PI * Math.pow(u, lerp(1, 0.8, run))) * lerp(0.07, lerp(0.24, 0.42, sprint), run); pitch = lerp(lerp(0.6, 1.1, run), -0.18, smooth(0, 0.85, u));
    }
    f *= go; z *= go; pitch *= go;
    setFoot(P.feet[i], m.x + cd * f - s * width * side, m.y + sd * f + c * width * side, m.hd + side * (0.09 * (1 - run) + crouch * 0.28), z * k, pitch, down || go < 0.5);
  }
  const swing = Math.sin(ph * Math.PI * 2) * go;
  P.px = m.x + c * (0.015 + run * 0.05) * k; P.py = m.y + s * (0.015 + run * 0.05) * k; P.pz = (HIP_H - 0.018 - crouch * 0.3 - run * 0.02) * k + bob * k;
  P.hipYaw = swing * lerp(0.07, 0.16, run); P.hipBend = 0; P.hipLean = lerp(0.015, lerp(0.12, 0.2, sprint), run) + crouch * 0.42 + lean * 0.5;
  P.chestYaw = -swing * lerp(0.13, 0.34, run); P.chestBend = 0; P.chestLean = lerp(0.03, lerp(0.12, 0.18, sprint), run) + crouch * 0.26 + lean * 0.5;
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? 1 : -1, sw = Math.sin((ph + (i === 0 ? 0.5 : 0)) * Math.PI * 2) * lerp(0.36, lerp(0.66, 0.82, sprint), run) * go, el = lerp(0.24, 1.5, run) + Math.max(0, sw) * 0.2 * run;
    const f = Math.sin(sw) * UARM + Math.sin(sw + el) * (FARM + PALM), z = -Math.cos(sw) * UARM - Math.cos(sw + el) * (FARM + PALM), l = side * (0.075 + run * 0.02 - run * Math.max(0, sw) * 0.12);
    armAim(P, m, i as 0 | 1, f, l, z, Math.hypot(f, z, l) / ARM, -1, side * 0.35, -0.1, lerp(0.22, 0.62, run));
  }
  P.look = true; P.lx = m.lx; P.ly = m.ly; P.lz = m.lz;
}

/** Feet apart, weight forward, still. */
function plant(P: BodyPose, m: Mover, width: number, low: number, lean: number, chest: number, heel = 0, stagger = 0): void {
  const k = m.scale;
  P.yaw = m.hd; P.stretch = 0.25; P.blink = 0;
  for (let i = 0; i < 2; i++) { const side = i === 0 ? 1 : -1; hv(m, side * stagger, side * width, _p); setFoot(P.feet[i], _p[0], _p[1], m.hd + side * (0.12 + low * 0.3), 0, heel); }
  hv(m, 0.02 - low * 0.12, 0, _p);
  P.px = _p[0]; P.py = _p[1]; P.pz = lerp(HIP_H - 0.02, 0.38, low) * k;
  P.hipYaw = 0; P.hipLean = lean; P.hipBend = 0; P.chestYaw = 0; P.chestLean = chest; P.chestBend = 0;
  P.look = true; P.lx = m.lx; P.ly = m.ly; P.lz = m.lz;
}

/** Laid out along the heading: used by dives, slides and a batter's last lunge. `h` is the height of the hips. */
function stretchOut(P: BodyPose, m: Mover, h: number, pitch: number, reach: number, z: number, roll = 0): void {
  const k = m.scale, c = Math.cos(m.hd), s = Math.sin(m.hd);
  P.yaw = m.hd; P.stretch = 0; P.px = m.x; P.py = m.y; P.pz = h * k;
  P.hipLean = pitch; P.hipYaw = 0; P.hipBend = 0; P.chestLean = -0.18 * Math.min(1, pitch); P.chestYaw = 0; P.chestBend = roll;
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? 1 : -1, back = Math.sin(pitch) * 0.855, up = Math.max(0.0, h - Math.cos(pitch) * 0.8 - ANKLE_H * 0.4);
    setFoot(P.feet[i], m.x - c * back * k - s * 0.1 * side * k, m.y - s * back * k + c * 0.1 * side * k, m.hd, (up + (i ? 0.05 : 0.14) * Math.sin(pitch)) * k, 1.25 * Math.sin(pitch), false, 0);
  }
  armTo(P, m, 0, reach, 0.09, z, 0, 0.6, 0.4, 0.2); armTo(P, m, 1, reach, -0.09, z, 0, -0.6, 0.4, 0.2);
  P.look = true; P.lx = m.lx; P.ly = m.ly; P.lz = m.lz;
}

/** Fielders, umpires and batters away from the crease. `time` drives breathing and fidgets. */
export function movingPose(P: BodyPose, m: Mover, time: number): BodyPose {
  const t = m.t, sd = m.seed, breathe = Math.sin(time * 1.5 + sd * 9) * 0.006;
  switch (m.act) {
    case 'ready': {
      // walking in with the bowler, then low on the balls of the feet as it is bowled
      const low = smooth(0, 0.35, t);
      gait(P, m, 0.34 * low);
      if (m.v < 0.4) plant(P, m, 0.27, 0.2 * low + 0.02, 0.5 * low, 0.3 * low, 0.18 * low);
      for (const i of [0, 1] as const) { const s = i === 0 ? 1 : -1; armTo(P, m, i, 0.34, s * 0.15, lerp(0.8, 0.6, low), -0.4, s * 0.8, -0.2, 0.15); hand(P, m, i, 0.55, 0, -0.8, 0.8, -s * 0.35, 0.5); }
      break;
    }
    case 'move': case 'run': gait(P, m, 0, 0); break;
    case 'gather': {
      // down on the ball with both hands, a knee behind it, and up again into the throw
      const k = smooth(0, 0.2, t) * (1 - smooth(0.34, 0.6, t));
      gait(P, m, 0.2 * k);
      if (m.v < 1.6) { plant(P, m, 0.2, 0.08 + 0.42 * k, 0.12 + 0.62 * k, 0.1 + 0.45 * k, 0.35 * k, -0.17 * m.side); }
      else { P.pz -= 0.25 * k * m.scale; P.hipLean += 0.7 * k; P.chestLean += 0.5 * k; }
      armTo(P, m, 0, 0.42, 0.06, lerp(1.0, 0.07, k), -0.3, 0.8, 0.2, 0.35 + 0.4 * (1 - k)); armTo(P, m, 1, 0.42, -0.06, lerp(1.0, 0.07, k), -0.3, -0.8, 0.2, 0.35 + 0.4 * (1 - k));
      hand(P, m, 0, 0.3, -0.1, -0.95, 0.9, -0.3, 0.3); hand(P, m, 1, 0.3, 0.1, -0.95, 0.9, 0.3, 0.3);
      break;
    }
    case 'slide': {
      // along the turf on hip and thigh, arm out, then up out of the slide
      const k = smooth(0, 0.16, t) * (1 - smooth(0.62, 1.0, t)), s = m.side;
      stretchOut(P, m, lerp(HIP_H, 0.17, k), lerp(0.25, 0.75, k), lerp(0.4, 0.72, k), lerp(0.8, 0.09, k), 0);
      const c = Math.cos(m.hd), sn = Math.sin(m.hd), kk = m.scale;
      setFoot(P.feet[s > 0 ? 1 : 0], m.x + (c * 0.62) * kk, m.y + (sn * 0.62) * kk, m.hd, 0.02, -0.5 * k, false, 0.4);
      setFoot(P.feet[s > 0 ? 0 : 1], m.x - c * 0.35 * kk + -sn * s * 0.2 * kk, m.y - sn * 0.35 * kk + c * s * 0.2 * kk, m.hd + s * 0.9, 0.02, 0.9 * k, false, 0);
      P.hipBend = -s * 0.2 * k;
      break;
    }
    case 'dive': case 'diveIn': {
      // take-off, full stretch, landing on the forearms, a short slide
      const up = smooth(0, 0.14, t), land = smooth(0.26, 0.42, t), rise = smooth(1.15, 1.75, t), far = m.act === 'diveIn' ? 0.95 : 0.88;
      const h = lerp(lerp(HIP_H * 0.86, lerp(0.52, clamp(m.tz * 0.75, 0.2, 1.0), m.act === 'dive' ? 1 : 0), up), 0.16, land), z = lerp(clamp(m.tz, 0.1, 1.9), 0.07, land);
      if (rise <= 0) stretchOut(P, m, h, lerp(0.35, 1.46, up), far, lerp(0.7, z, up), 0);
      else rising(P, m, rise);
      break;
    }
    case 'getup': rising(P, m, smooth(0, 0.7, t)); break;
    case 'catch': {
      // hands to the ball, give with it, and hold it in to the chest
      const give = smooth(0.0, 0.3, t), high = m.tz > 1.35 * m.scale, low = m.tz < 0.7 * m.scale, dip = low ? 1 - give * 0.6 : 0;
      gait(P, m, 0);
      if (m.v < 0.6) plant(P, m, 0.2, 0.05 + 0.36 * dip, 0.08 + 0.5 * dip, 0.05 + 0.34 * dip, 0.2 * dip);
      hv(m, 0.26, 0, _q, 1.12);
      const x = lerp(m.tx, _q[0], give), y = lerp(m.ty, _q[1], give), z = lerp(m.tz, _q[2], give), c = Math.cos(m.hd), s = Math.sin(m.hd);
      for (const i of [0, 1] as const) { const sg = i === 0 ? 1 : -1; reachArm(P.arms[i], x - s * 0.045 * sg, y + c * 0.045 * sg, z, -s * 0.8 * sg - c * 0.2, c * 0.8 * sg - s * 0.2, -0.5, 0.55); hand(P, m, i, 0.35 + 0.2 * give, 0, high ? 0.95 : -0.85, high ? 0.5 : 0.75, -sg * 0.4, high ? 0.6 : 0.55); }
      P.stretch = 0.4; P.lx = m.tx; P.ly = m.ty; P.lz = m.tz;
      break;
    }
    case 'throw': {
      // crow-hop, front arm at the target, elbow leads, whip through; the ball goes at t = 0.3
      const back = smooth(0, 0.18, t), whip = smooth(0.18, 0.34, t), rec = smooth(0.42, 0.85, t), s = m.side, side: 0 | 1 = s > 0 ? 1 : 0;
      plant(P, m, 0.1, 0.05 + 0.08 * whip, lerp(-0.12 * back, 0.34, whip) * (1 - rec), lerp(-0.1 * back, 0.42, whip) * (1 - rec), 0, 0);
      const c = Math.cos(m.hd), sn = Math.sin(m.hd), k = m.scale, f = lerp(-0.28 * back, 0.5, whip);
      setFoot(P.feet[side], m.x + c * lerp(-0.3, 0.1 + 0.55 * rec, whip) * k + sn * s * 0.1 * k, m.y + sn * lerp(-0.3, 0.1 + 0.55 * rec, whip) * k - c * s * 0.1 * k, m.hd - s * 1.1 * (1 - whip), 0, 0.9 * whip * (1 - rec));
      setFoot(P.feet[1 - side], m.x + c * 0.48 * back * k - sn * s * 0.08 * k, m.y + sn * 0.48 * back * k + c * s * 0.08 * k, m.hd, back < 1 && back > 0 ? 0.12 * Math.sin(Math.PI * back) * k : 0, -0.2 * (1 - whip));
      P.px = m.x + c * f * 0.5 * k; P.py = m.y + sn * f * 0.5 * k;
      P.hipYaw = -s * lerp(1.05 * back, -0.25, whip) * (1 - rec); P.chestYaw = -s * lerp(0.5 * back, -0.75, whip) * (1 - rec);
      const a = lerp(lerp(-0.9, -1.95, back), 2.0, whip), len = lerp(lerp(0.6, 0.78, back), 0.98, smooth(0.24, 0.31, t));
      armAim(P, m, side, Math.sin(a) * 0.94, -s * lerp(0.35, 0.2, whip), Math.cos(a), lerp(len, 0.75, rec), -0.3, -s, 0.35, t < 0.3 ? 0.75 : 0.1);
      armAim(P, m, (1 - side) as 0 | 1, lerp(0.95, -0.4, whip), s * 0.25, lerp(0.35, -0.55, whip), lerp(0.95, 0.6, whip), -0.4, s, -0.4, 0.25);
      break;
    }
    case 'flick': {
      // quick underarm at the stumps
      const s = m.side, side: 0 | 1 = s > 0 ? 1 : 0, u = smooth(0.02, 0.22, t), rec = smooth(0.35, 0.7, t);
      gait(P, m, 0.35 * (1 - rec)); if (m.v < 0.6) plant(P, m, 0.16, 0.2 * (1 - rec), 0.45 * (1 - rec), 0.3 * (1 - rec), 0, 0.2 * s);
      const a = lerp(-0.9, 1.35, u) * (1 - rec);
      armAim(P, m, side, Math.sin(a), -s * 0.12, -Math.cos(a), 0.93, -1, -s * 0.3, 0, t < 0.16 ? 0.7 : 0.1);
      break;
    }
    case 'appeal': {
      // knees bent, both arms up, everything aimed at the umpire
      const k = smooth(0, 0.18, t) * (1 - smooth(1.5, 2.0, t)), b = Math.sin(t * 7) * 0.03 * k;
      plant(P, m, 0.24, 0.16 * k, -0.02, -0.2 * k, 0.15 * k);
      P.pz += b;
      for (const i of [0, 1] as const) { const s = i === 0 ? 1 : -1; armAim(P, m, i, lerp(0.2, 0.42, k), s * 0.22, lerp(-0.9, 1, k), lerp(0.8, 0.96, k), -0.5, s, 0, i === 1 ? 0.75 : 0.3); }
      break;
    }
    case 'celebrate': {
      // running to each other, fists and high fives
      const k = smooth(0, 0.25, t), style = Math.floor(sd * 7919) % 3, beat = Math.abs(Math.sin(t * 5.2 + sd * 6));
      gait(P, m, 0);
      if (m.v < 0.5) { P.pz += 0.09 * beat * k * m.scale; for (const F of P.feet) { F.z += 0.09 * beat * k * m.scale; F.pitch = 0.5 * beat; F.planted = beat < 0.2; } }
      if (style === 0) for (const i of [0, 1] as const) { const s = i === 0 ? 1 : -1; armAim(P, m, i, 0.18, s * 0.42, 1, lerp(0.7, 0.96, k), -0.6, s, 0, 0.85); }
      else if (style === 1) { armAim(P, m, 1, 0.35, -0.12, lerp(-0.2, 0.9, beat), 0.72, -0.5, -0.8, -0.4, 1); armAim(P, m, 0, 0.3, 0.3, -0.5, 0.6, -0.8, 0.6, -0.2, 0.8); }
      else for (const i of [0, 1] as const) { const s = i === 0 ? 1 : -1; armAim(P, m, i, 0.45, s * (0.12 + 0.18 * beat), 0.62, 0.8, -0.4, s, -0.3, 0.1); }
      break;
    }
    case 'clap': {
      const c = 0.5 + 0.5 * Math.sin(time * 11 + sd * 6);
      gait(P, m, 0);
      for (const i of [0, 1] as const) { const s = i === 0 ? 1 : -1; armTo(P, m, i, 0.3, s * (0.015 + 0.09 * c), 1.2, -0.3, s, -0.7, 0.05); hand(P, m, i, 0.5, -s * 0.1, 0.85, 0.05, -s, 0); }
      break;
    }
    case 'despair': {
      // hands on the head
      const k = smooth(0, 0.35, t);
      gait(P, m, 0);
      P.chestLean -= 0.1 * k;
      for (const i of [0, 1] as const) { const s = i === 0 ? 1 : -1; armTo(P, m, i, 0.03, s * 0.1, lerp(1.2, 1.76, k), 0.1, s, 0.2, 0.15); }
      break;
    }
    case 'point': { gait(P, m, 0); armAim(P, m, m.side > 0 ? 1 : 0, 1, -m.side * 0.4, 0.05, 0.97, 0, 0, -1, 0.7); break; }
    case 'crouch': case 'take': case 'stump': keeper(P, m, time); break;
    case 'watch': {
      // umpire bent to watch the crease, or a batter backing up
      const k = smooth(0, 0.4, t);
      plant(P, m, 0.17, 0.07 * k, 0.32 * k, 0.12 * k);
      for (const i of [0, 1] as const) { const s = i === 0 ? 1 : -1; armTo(P, m, i, lerp(0.14, 0.24, k), s * lerp(0.05, 0.16, k), lerp(0.93, 0.62, k), -0.5, s, 0, 0.35); }
      break;
    }
    case 'signal': signal(P, m, time); break;
    case 'lean': {
      // non-striker resting on his bat, one ankle crossed
      plant(P, m, 0.09, 0.01, 0.06, 0.05);
      armTo(P, m, 1, 0.2, -0.24, 0.86, -0.5, -0.8, -0.2, 0.9); armTo(P, m, 0, 0.04, 0.24, 0.98, -0.6, 0.7, 0, 0.4);
      P.hipBend = 0.07; P.chestBend = -0.05;
      break;
    }
    case 'raise': {
      // bat to the crowd
      const k = smooth(0, 0.4, t) * (1 - smooth(2.6, 3.2, t));
      gait(P, m, 0);
      armAim(P, m, 1, 0.3, -0.3, lerp(-0.9, 1, k), lerp(0.85, 0.97, k), -0.6, -0.8, 0, 0.95);
      P.chestLean -= 0.08 * k;
      break;
    }
    case 'ground': {
      // sliding the bat in at the end of a run
      const k = smooth(0, 0.16, t) * (1 - smooth(0.42, 0.7, t));
      gait(P, m, 0.25 * k);
      P.hipLean += 0.55 * k; P.chestLean += 0.5 * k; P.pz -= 0.12 * k * m.scale;
      armTo(P, m, 1, lerp(0.3, 0.62, k), -0.16, lerp(0.95, 0.42, k), -0.6, -0.7, 0.3, 0.95);
      break;
    }
    case 'sip': { gait(P, m, 0); break; }
    default: {
      // idle: weight on one leg, now and then hands on hips, arms folded or behind the back
      gait(P, m, 0);
      if (m.v > 0.3) break;
      const habit = Math.floor((time * 0.05 + sd * 13) % 4), sway = Math.sin(time * 0.45 + sd * 20);
      P.pz += breathe; P.chestLean += breathe * 2; P.hipBend = 0.055 * sway; P.chestBend = -0.05 * sway; hv(m, 0.01, -0.035 * sway, _p); P.px = _p[0]; P.py = _p[1];
      if (habit === 0) for (const i of [0, 1] as const) { const s = i === 0 ? 1 : -1; armTo(P, m, i, 0.04, s * 0.19, 1.0, -0.5, s, -0.1, 0.45); }
      else if (habit === 1) { armTo(P, m, 0, 0.19, -0.1, 1.17, 0.1, 1, -0.6, 0.5); armTo(P, m, 1, 0.22, 0.1, 1.2, 0.1, -1, -0.6, 0.4); }
      else if (habit === 2) for (const i of [0, 1] as const) { const s = i === 0 ? 1 : -1; armTo(P, m, i, -0.15, s * 0.035, 0.9, -0.5, s, 0, 0.4); }
    }
  }
  return P;
}

/** Getting up off the ground after a dive. */
function rising(P: BodyPose, m: Mover, u: number): void {
  const knee = smooth(0, 0.5, u), stand = smooth(0.45, 1, u), k = m.scale, c = Math.cos(m.hd), s = Math.sin(m.hd);
  if (u >= 1) { gait(P, m, 0); return; }
  P.yaw = m.hd; P.px = m.x; P.py = m.y; P.stretch = 0.1;
  P.pz = lerp(lerp(0.16, 0.5, knee), HIP_H - 0.02, stand) * k; P.hipLean = lerp(lerp(1.4, 0.7, knee), 0.03, stand); P.chestLean = lerp(-0.1, 0.15, knee) * (1 - stand); P.hipYaw = P.chestYaw = P.hipBend = P.chestBend = 0;
  setFoot(P.feet[0], m.x + c * lerp(-0.75, 0.22, knee) * (1 - stand * 0.8) * k - s * 0.1 * k, m.y + s * lerp(-0.75, 0.22, knee) * (1 - stand * 0.8) * k + c * 0.1 * k, m.hd, 0, 0.9 * (1 - knee), knee > 0.8);
  setFoot(P.feet[1], m.x - c * lerp(0.8, 0.5, knee) * (1 - stand * 0.9) * k + s * 0.1 * k, m.y - s * lerp(0.8, 0.5, knee) * (1 - stand * 0.9) * k - c * 0.1 * k, m.hd, 0, 1.15 * (1 - stand), stand > 0.5, -(1 - stand));
  for (const i of [0, 1] as const) { const sg = i === 0 ? 1 : -1; armTo(P, m, i, lerp(0.6, 0.15, stand), sg * 0.22, lerp(0.05, 0.85, stand), -0.4, sg, 0.1, 0.2); }
  P.look = true; P.lx = m.lx; P.ly = m.ly; P.lz = m.lz;
}

/** The wicketkeeper: `act` crouch (waiting), take (moving to the ball), stump (whipping the bails off). (tx,ty,tz) is where the gloves go. */
function keeper(P: BodyPose, m: Mover, time: number): void {
  const t = m.t, k = m.scale;
  if (m.act === 'crouch') {
    const low = smooth(0, 0.5, t), shift = Math.sin(time * 0.8 + m.seed) * 0.01;
    plant(P, m, lerp(0.17, 0.25, low), 0.93 * low, lerp(0.05, 0.5, low), lerp(0.02, -0.02, low), 0.95 * low);
    P.pz += shift * k;
    for (const i of [0, 1] as const) { const s = i === 0 ? 1 : -1; armTo(P, m, i, lerp(0.2, 0.42, low), s * 0.075, lerp(0.95, 0.24, low), -0.3, s, -0.2, 0.12); hand(P, m, i, 0.3, 0, -0.95, 0.95, -s * 0.15, 0.3); }
    return;
  }
  // rising with the bounce of the ball, moving to its line
  const z = clamp(m.tz, 0.05, 2.5), up = smooth(0.2, 1.15, z / k), give = m.act === 'take' ? smooth(0, 0.22, t) : 0;
  gait(P, m, 0);
  if (m.v < 1.2) plant(P, m, 0.24, lerp(0.7, 0.04, up), lerp(0.55, 0.1, up), lerp(0.2, 0, up), lerp(0.4, 0, up));
  P.stretch = 0.5;
  const c = Math.cos(m.hd), s = Math.sin(m.hd);
  let x = m.tx - c * 0.1 * give, y = m.ty - s * 0.1 * give, zz = z - 0.05 * give;
  if (m.act === 'stump') { const w = smooth(0, 0.12, t); hv(m, 0.35, 0, _q, 0.8); x = lerp(_q[0], m.tx, w); y = lerp(_q[1], m.ty, w); zz = lerp(0.6 * k, m.tz, w); }
  const over = z > 1.15 * k;
  for (const i of [0, 1] as const) { const sg = i === 0 ? 1 : -1; reachArm(P.arms[i], x - s * 0.06 * sg, y + c * 0.06 * sg, zz, -s * sg - c * 0.3, c * sg - s * 0.3, -0.3, 0.3); hand(P, m, i, 0.3, 0, over ? 0.95 : -0.95, 0.95, -sg * 0.2, 0.2); }
  P.lx = m.tx; P.ly = m.ty; P.lz = m.tz;
}

function signal(P: BodyPose, m: Mover, time: number): void {
  const t = m.t, k = smooth(0, 0.35, t) * (1 - smooth(2.3, 2.8, t)), sig = m.signal;
  gait(P, m, 0);
  for (const i of [0, 1] as const) armTo(P, m, i, -0.15, (i === 0 ? 1 : -1) * 0.035, 0.9, -0.5, i === 0 ? 1 : -1, 0, 0.4);
  const swing = (i: 0 | 1, f: number, l: number, z: number, len: number, grip = 0.1): void => {
    // from hanging, through the side, up to the signal
    const w = k, s = i === 0 ? 1 : -1;
    armAim(P, m, i, lerp(0.1, f, w), lerp(s * 0.15, l, w) + s * 0.5 * Math.sin(Math.PI * w), lerp(-1, z, w), lerp(0.9, len, w), -0.4, s, -0.2, grip);
  };
  if (k <= 0 || !sig) return;
  if (sig === 'six') { swing(0, 0.05, 0.16, 1, 0.985); swing(1, 0.05, -0.16, 1, 0.985); }
  else if (sig === 'four') { const w = Math.sin(time * 7); swing(1, 0.8, 0.55 * w - 0.1, -0.05, 0.93, 0); }
  else if (sig === 'out') { swing(1, 0.4, -0.12, 1, 0.97, 0.9); P.chestLean -= 0.04; }
  else if (sig === 'wide') { swing(0, 0.02, 1, 0.02, 0.985, 0); swing(1, 0.02, -1, 0.02, 0.985, 0); }
  else if (sig === 'noball') swing(1, 0.02, -1, 0.04, 0.985, 0);
  else if (sig === 'bye') swing(1, 0.12, -0.12, 1, 0.98, -0.1);
  else if (sig === 'legbye') { const pat = Math.max(0, Math.sin(time * 9)) * 0.06; armTo(P, m, 1, 0.28, -0.1, lerp(0.9, 0.76 + pat, k), -0.4, -1, 0, 0.1); hv(m, 0.3, -0.1, _p); P.feet[1].x = lerp(P.feet[1].x, _p[0], k); P.feet[1].y = lerp(P.feet[1].y, _p[1], k); P.feet[1].z = 0.34 * k * m.scale; P.feet[1].planted = false; }
  else if (sig === 'freehit') { const a = time * 5; swing(1, 0.35 * Math.cos(a), -0.3 + 0.25 * Math.sin(a), 1, 0.96, 0.9); }
  else if (sig === 'review') { armTo(P, m, 0, 0.32, lerp(0.2, 0.17, k), lerp(0.9, 1.42, k), -0.3, 0.8, -0.4, 0.2); armTo(P, m, 1, 0.32, lerp(-0.2, -0.17, k), lerp(0.9, 1.42, k), -0.3, -0.8, -0.4, 0.2); }
  else if (sig === 'notout') { P.headYaw = Math.sin(time * 5) * 0.35 * k; P.look = false; }
  else if (sig === 'short') armTo(P, m, 1, 0.12, -0.24, lerp(1, 1.5, k), 0, -1, 0.1, 0.4);
  else { const w = Math.sin(time * 6) * 0.35; swing(0, 0.45, -0.1 + w, -0.75, 0.95); swing(1, 0.45, 0.1 - w, -0.75, 0.95); }
}

/** Shortest turn towards a heading, limited by a rate. */
export function turnTowards(hd: number, want: number, rate: number, dt: number): number { return hd + clamp(wrapAngle(want - hd), -rate * dt, rate * dt); }
