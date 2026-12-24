// Everyone who is not batting or bowling at this moment: walking, jogging and sprinting; the ready crouch; gathering,
// diving, sliding, catching and throwing; the wicketkeeper; the umpires' signals; batters running between the wickets;
// appeals, applause, celebration and dejection.
//
// Each action says what the trunk, hands and feet should be doing at a moment; motion-body.ts gives it weight. Places
// are written in the person's own frame: metres forward, to the left and up, for a person of ordinary size.
import { TAU, clamp, clamp01, lerp, smooth, wrapAngle } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { EASY, curve, ease1, hash, motionOf, poise, wander } from './motion-body.ts';
import type { Motion, Stance } from './motion-body.ts';
import type { BodyPose, Rig } from './skeleton.ts';

export { strideLength } from './motion-body.ts';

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
  /** batters carry a bat, umpires stand like umpires */ role?: string;
  /** pose last shown: movement carries on from it */ rig?: Rig;
}

// The person being posed. One at a time, so there is nothing to allocate or pass about.
let P: BodyPose, m: Mover, M: Motion, time = 0;
const _c: Vec3 = [0, 0, 0], _t: Vec3 = [0, 0, 0];
const stance: Stance = { ...EASY };
const stand = (width: number, stagger = 0, out = 0.2, heel = 0): Stance => { stance.width = width; stance.stagger = stagger; stance.out = out; stance.heel = heel; return stance; };

/** Wanted trunk: sink, hip lean, chest lean, with the weight kept over the feet; the rest square and upright. */
function shape(low = 0, hipLean = 0, chestLean = 0, hipYaw = 0, chestYaw = 0, hipBend = 0, chestBend = 0, side = 0): void {
  const w = M.want;
  w.low = low; w.hipLean = hipLean; w.chestLean = chestLean; w.hipYaw = hipYaw; w.chestYaw = chestYaw; w.hipBend = hipBend; w.chestBend = chestBend; w.side = side;
  w.back = poise(hipLean, chestLean, low) - poise(0, 0, 0);
}
const arm = (i: 0 | 1, w: number, f: number, l: number, z: number, ef: number, el: number, ez: number, grip = 0.3): void => M.armTo(P, m, i, w, f, l, z, ef, el, ez, grip);
const aim = (i: 0 | 1, w: number, f: number, l: number, z: number, len: number, ef: number, el: number, ez: number, grip = 0.3): void => M.aim(P, m, i, w, f, l, z, len, ef, el, ez, grip);
const palm = (i: 0 | 1, w: number, ff: number, fl: number, fz: number, nf: number, nl: number, nz: number): void => M.hand(P, i, w, ff, fl, fz, nf, nl, nz);
/** A point on the pitch in the person's own frame. */
function local(x: number, y: number, z: number, o: Vec3): Vec3 {
  const c = Math.cos(M.yaw), s = Math.sin(M.yaw), dx = (x - m.x) / m.scale, dy = (y - m.y) / m.scale;
  o[0] = dx * c + dy * s; o[1] = -dx * s + dy * c; o[2] = z / m.scale;
  return o;
}
/** In and out, -1..1: quick in, slower out. */
const breathing = (): number => { const b = M.breath; return b < 0.4 ? -Math.cos((b / 0.4) * Math.PI) : Math.cos(((b - 0.4) / 0.6) * Math.PI); };
/** Rises, holds, falls. */
const hold = (t: number, up: number, from: number, to: number): number => smooth(0, up, t) * (1 - smooth(from, to, t));

/** Fielders, umpires and batters away from the crease. `now` drives breathing and fidgets. */
export function movingPose(pose: BodyPose, who: Mover, now: number): BodyPose {
  P = pose; m = who; M = motionOf(who); time = now;
  M.begin(m, now, m.act, m.t);
  switch (m.act) {
    case 'ready': ready(); break;
    case 'gather': gather(); break;
    case 'slide': slide(); break;
    case 'dive': case 'diveIn': dive(); break;
    case 'getup': getUp(m.t / 0.7); break;
    case 'catch': catching(); break;
    case 'throw': throwing(); break;
    case 'flick': flick(); break;
    case 'appeal': appeal(); break;
    case 'celebrate': celebrate(); break;
    case 'clap': clap(); break;
    case 'despair': despair(); break;
    case 'crouch': crouch(); break;
    case 'take': case 'stump': take(); break;
    case 'watch': watching(); break;
    case 'signal': signal(); break;
    case 'lean': leanOnBat(); break;
    case 'ground': case 'run': case 'raise': batsman(); break;
    case 'point': {
      upright(9);
      const i = m.side > 0 ? 1 : 0, k = hold(m.t, 0.25, 1.05, 1.4);
      aim(i, k, 1, -m.side * 0.35, 0.08, 0.97, 0, -m.side * 0.4, -1, 0.7); palm(i, k, 1, -m.side * 0.35, 0.05, 0, m.side * 0.3, -1);
      break;
    }
    case 'sip': {
      upright(9);
      const k = hold(m.t, 0.4, 1.5, 2);
      arm(1, k, 0.2, -0.05, 1.56, 0.3, -1, -0.5, 0.75); P.headPitch = -0.3 * k;
      break;
    }
    default: if (m.role === 'batter') batsman(); else { upright(9); habits(M.calm); }
  }
  M.fresh = false;
  return P;
}

/** Only the walk or run of someone, crouched or leaning if wanted. `now` in seconds; without it the ground covered tells the time. */
export function gait(pose: BodyPose, who: Mover, crouch = 0, lean = 0, now = who.v > 0.05 ? who.travelled / who.v : who.t): void {
  P = pose; m = who; M = motionOf(who); time = now;
  M.begin(m, now, 'move', m.t);
  upright(10, 0.3 * crouch, 0.42 * crouch + 0.5 * lean, 0.26 * crouch + 0.5 * lean);
  M.fresh = false;
}

/** Walking, running or standing with nothing else to do. */
function upright(w: number, low = 0, hip = 0, chest = 0): void {
  const rest = M.calm, s = m.seed, over = wander(time * 0.33, s, 1) * rest, b = breathing(), deep = lerp(0.008, 0.045, M.puff);
  // resting on one leg and then the other: the hip on the free side drops
  shape(low + 0.006 * rest, hip + 0.01 + 0.013 * wander(time * 0.8, s, 5) * rest, chest + 0.025 + b * deep, 0.06 * wander(time * 0.21, s, 2) * rest, 0.05 * wander(time * 0.27, s, 3) * rest, 0.07 * over + 0.012 * wander(time * 0.7, s, 6) * rest, -0.065 * over, 0.036 * over);
  M.stride(m, stand(0.1 + 0.035 * s, 0.05 * (hash(s * 7 + 1) - 0.5) * rest, 0.16 + 0.14 * hash(s * 5 + 2)));
  M.body(P, m, w);
  P.pz += b * 0.0025 * m.scale;
  M.swingArms(P, m);
  look();
}
function look(w = 11): void { M.watch(P, m, m.lx, m.ly, m.lz, w); }

// ---- standing about ------------------------------------------------------------------------------------------------

type Habit = 'hang' | 'hips' | 'folded' | 'behind' | 'onehip' | 'knees' | 'cap' | 'brow' | 'loosen' | 'polish' | 'rub' | 'front' | 'shade';
const FIELD: readonly Habit[] = ['hips', 'hang', 'folded', 'cap', 'behind', 'onehip', 'brow', 'loosen', 'rub', 'hang', 'shade'], UMPIRE: readonly Habit[] = ['behind', 'front', 'behind', 'folded', 'hang', 'behind'], BOWLER: readonly Habit[] = ['polish', 'polish', 'hips', 'polish', 'onehip', 'brow'];

/** What each person does with idle hands, for a few seconds at a time. */
function habits(w: number): void {
  if (w <= 0) return;
  const s = m.seed, list = m.role === 'umpire' ? UMPIRE : m.role === 'bowler' ? BOWLER : FIELD, span = 5.5 + 5 * s, u = time / span + s * 13, n = Math.floor(u), t = (u - n) * span, next = smooth(span - 0.8, span, t);
  const of = (i: number): Habit => (M.puff > 0.42 && m.role !== 'umpire' ? (hash(s * 91 + i) > 0.45 ? 'knees' : 'hips') : list[Math.floor(hash(s * 311 + i * 1.37) * list.length)]);
  const a = of(n), b = of(n + 1);
  habit(a, w, t);
  if (next > 0 && b !== a) habit(b, w * next, t - span);
}
/** Hands resting on a knee, hip or shoulder need the trunk to come to them: how much a habit bends the body. */
function habit(h: Habit, w: number, t: number): void {
  const J = M.joint;
  for (let k = 0; k < 2; k++) {
    const i = k as 0 | 1, s = i ? -1 : 1, H = i ? J.hipR : J.hipL, S = i ? J.shR : J.shL, main = i === (m.side > 0 ? 1 : 0);
    switch (h) {
      case 'hips': case 'onehip':
        if (h === 'onehip' && !main) break;
        arm(i, w, H[0] - 0.015, H[1] + s * 0.105, H[2] + 0.075, -0.5, s, 0.05, 0.25); palm(i, w, 0.72, -s * 0.25, -0.5, 0.05, -s, 0.1); break;
      case 'folded': arm(i, w, S[0] * 0.5 + 0.2 + (i ? 0.025 : 0), s * -0.1, 1.2 + (i ? 0.03 : -0.02), -0.1, s, -0.9, 0.35); palm(i, w * 0.8, 0.12, -s, 0.12, -1, -s * 0.1, 0); break;
      case 'behind': arm(i, w, J.pelvis[0] - 0.185, s * 0.03, J.pelvis[2] - 0.01 + (i ? 0.03 : 0), -0.55, s, 0, 0.45); break;
      case 'front': arm(i, w, J.pelvis[0] + 0.2, s * 0.03, J.pelvis[2] - 0.03 + (i ? 0.02 : 0), -0.35, s, -0.1, 0.5); break;
      case 'knees': break;
      case 'cap': { const g = hold(t - 0.7, 0.5, 1.3, 1.9); if (main && g > 0) { arm(i, w * g, J.head[0] + 0.16, J.head[1] + s * 0.06, J.head[2] + 0.02 + 0.012 * Math.sin(t * 9), 0.25, s, -0.35, 0.35); palm(i, w * g, -0.2, -s * 0.5, 0.75, -0.8, -s * 0.2, -0.2); } break; }
      case 'brow': { const g = hold(t - 0.6, 0.45, 1.25, 1.8), x = smooth(0.8, 1.7, t); if (main && g > 0) arm(i, w * g, J.head[0] + 0.13, J.head[1] + s * lerp(-0.07, 0.13, x), J.head[2] - 0.0, 0.1, s, 0.1, 0.4); break; }
      case 'shade': { const g = hold(t - 0.4, 0.5, 2.8, 3.5); if (main && g > 0) { arm(i, w * g, J.head[0] + 0.12, J.head[1] + s * 0.1, J.head[2] + 0.03, 0.1, s, -0.1, 0.05); palm(i, w * g, 0.1, -s, 0.12, -0.1, 0, -1); } break; }
      case 'loosen': { const g = hold(t - 0.4, 0.5, 2.6, 3.3), a = -t * 3.6; if (main && g > 0) aim(i, w * g, Math.sin(a) * 0.92, s * 0.32, Math.cos(a), 0.88, -0.2, s, -0.3, 0.3); break; }
      case 'rub': { const g = hold(t - 0.3, 0.5, 2.4, 3.1), x = Math.sin(t * 13) * 0.045; if (g > 0) { arm(i, w * g, 0.26 + s * x, s * 0.028, 1.12, -0.4, s, -0.6, 0.05); palm(i, w * g, 0.75, -s * 0.1, 0.65, 0, -s, 0); } break; }
      case 'polish':
        // the shine goes on against the thigh of the bowling hand
        if (main) { const x = Math.sin(t * 8.5) * smooth(0.3, 0.8, t); arm(i, w, H[0] + 0.115 - Math.abs(x) * 0.01, H[1] + s * 0.05, H[2] - 0.1 + x * 0.075, -0.6, s * 0.8, 0.1, 0.72); palm(i, w, 0.15, 0, -1, -1, -s * 0.15, 0); } break;
      default:
    }
  }
}

// ---- waiting for the ball ------------------------------------------------------------------------------------------

/** Hands on the knees: resting between balls, or a slip before he gets down. */
function onKnees(w: number): void {
  for (const i of [0, 1] as const) { const s = i ? -1 : 1, F = P.feet[i], k = local(F.x, F.y, 0, _t); arm(i, w, k[0] + 0.19, k[1] - s * 0.005, 0.575, -0.7, s, -0.05, 0.12); palm(i, w, 0.35, -s * 0.15, -0.9, -0.75, 0, -0.55); }
}

/** Close catchers get down and wait; the ring walks in and is on its toes, with a small hop, as the ball is hit. */
function ready(): void {
  const t = m.t, close = Math.hypot(m.x, m.y) < 19, s = m.seed;
  if (close) {
    const down = smooth(0.9 + 0.6 * s, 1.7 + 0.6 * s, t), first = smooth(0, 0.6, t), rock = wander(time * 0.9, s, 4) * 0.012;
    shape(lerp(0.045 * first, 0.27 + 0.05 * s, down), lerp(0.52 * first, 0.72, down), lerp(0.3 * first, 0.2, down), 0, rock, 0, 0, rock);
    M.stride(m, stand(lerp(0.17, 0.27, down), 0, 0.3, 0.2 * down)); M.body(P, m, 9); M.swingArms(P, m);
    onKnees(first * (1 - down));
    low(down, 0.46, 0.4 + 0.05 * s);
    look();
    return;
  }
  // Walking in with the bowler, loose at first and lower with every step; a small hop as the ball is let go, so that he
  // comes down on both feet, wide and springy, when it is hit. Out on the boundary it is all smaller.
  const deep = smooth(42, 60, Math.hypot(m.x, m.y)), h = hash(s * 23 + 3);
  if (M.memo === 0 && t > 2.26 + 0.2 * h && m.v < 0.3) M.memo = t;
  const at = M.memo > 0 ? t - M.memo : 0, hop = smooth(0.1, 0.34, at), come = smooth(0.2, 2.1, t), air = Math.sin(Math.PI * clamp01((at - 0.08) / 0.24)), give = Math.sin(Math.PI * clamp01((at - 0.27) / 0.4));
  const depth = lerp(1, 0.62, deep) * lerp(0.85, 1.15, s), set = lerp(lerp(0.1, 0.62, come), 1, hop) * depth, sway = M.calm * hop * wander(time * 1.3, s, 4) * 0.014;
  shape(0.015 + 0.15 * set - 0.05 * air + 0.05 * give * depth, 0.36 * set, 0.2 * set, 0, 0, 0, 0, sway);
  const wide = 0.18 + 0.05 * h, heel = 0.12 + 0.14 * hop;
  if (at > 0 && at < 0.4) {
    // the split step: both feet leave the ground, one a moment after the other, and come down wide
    const u = (at - 0.06) / 0.25, lag = (h - 0.5) * 0.12;
    M.stride(m, stand(wide, 0, 0.26, heel), 3); M.step(m, 0, 1, u - Math.max(0, lag), 0, wide, 0.26, 0.05, heel); M.step(m, 1, 2, u - Math.max(0, -lag), 0, -wide, -0.26, 0.05, heel);
  } else M.stride(m, stand(lerp(0.12, wide, Math.max(hop, come * 0.5)), 0, 0.24, heel * hop));
  M.body(P, m, 14, 0.72); M.swingArms(P, m, lerp(1, 0.55, come), lerp(1, 0.55, come));
  low(smooth(0.9, 2.2, t) * lerp(0.92, 0.6, deep) * lerp(0.55, 1, hop), 0.36, lerp(0.8, 0.68 - 0.07 * depth, hop), lerp(0.1, 0.17, h));
  look();
}
/** Hands open in front, fingers down, waiting. */
function low(w: number, f: number, z: number, apart = 0.1): void {
  const J = M.joint, x = J.chest[0] + f * 0.62;
  for (const i of [0, 1] as const) { const s = i ? -1 : 1; arm(i, w, x + 0.06, s * apart, z, -0.45, s, -0.25, 0.1); palm(i, w, 0.5, -s * 0.12, -0.85, 0.85, -s * 0.3, 0.45); }
}

/** The keeper: down on his haunches as the bowler runs in, then up on the balls of his feet. */
function crouch(): void {
  const t = m.t, back = m.x < -5, down = smooth(0.1, 0.95, t), set = smooth(1.5, 2.3, t), s = m.seed, rock = wander(time * 0.8, s, 4) * 0.01;
  shape(lerp(0, lerp(0.53, back ? 0.36 : 0.49, set), down) + rock, lerp(0.02, lerp(0.5, 0.66, set), down), lerp(0.02, 0.12, down), 0, rock * 2, 0, 0, rock);
  M.stride(m, stand(lerp(0.13, lerp(0.19, 0.25, set), down), 0, lerp(0.2, 0.5, down), lerp(0, 0.5, down) * (1 - 0.5 * set))); M.body(P, m, 9, 0.85); M.swingArms(P, m);
  const J = M.joint;
  for (const i of [0, 1] as const) {
    const g = i ? -1 : 1, F = P.feet[i], k = local(F.x, F.y, 0, _t);
    // elbows on the knees first, then the gloves together on the ground side of the stumps
    arm(i, down * (1 - set), k[0] + 0.33, g * 0.05, J.pelvis[2] + 0.02, -0.2, g, -0.2, 0.15);
    arm(i, down * set, J.chest[0] + 0.33, g * 0.075, J.pelvis[2] - (back ? 0.12 : 0.24), -0.3, g, -0.2, 0.1); palm(i, down * set, 0.3, 0, -0.95, 0.95, -g * 0.15, 0.3);
  }
  look();
}

// ---- hands to the ball ---------------------------------------------------------------------------------------------

/** The gloves go to (tx, ty, tz) at t = 0: rising with the bounce, giving with the ball, then up. Stumping: straight across to the bails. */
function take(): void {
  const t = m.t, stump = m.act === 'stump', goal = local(m.tx, m.ty, clamp(m.tz, 0.05, 2.5), _c), gl = clamp(goal[1], -1.1, 1.1), gz = goal[2];
  // someone still on the way past the ball takes it beside him, not through his own back
  const gf = clamp(goal[0], 0.32 - 0.5 * Math.abs(gl), 1.1);
  if (stump) {
    const w = smooth(0, 0.11, t), after = smooth(0.25, 0.65, t);
    shape(lerp(0.2, 0.02, after), 0.42 * (1 - after), 0.25 * (1 - after), 0.1 * clamp(gl, -1, 1), 0.3 * clamp(gl, -1, 1), 0, -0.25 * clamp(gl, -1, 1) * (1 - after));
    M.stride(m, stand(0.2, 0, 0.3)); M.body(P, m, 24, 0.85); M.swingArms(P, m);
    // through the bails and on
    for (const i of [0, 1] as const) { const g = i ? -1 : 1; arm(i, 1, lerp(lerp(0.3, gf, w) + 0.22 * smooth(0.11, 0.24, t), 0.3, after), lerp(lerp(0, gl, w), 0, after) + g * 0.055, lerp(lerp(0.75, gz, w) + 0.05 * smooth(0.11, 0.24, t), 1.05, after), -0.3, g, -0.4, 0.3); palm(i, 1 - after, 0.6, 0, -0.8, 0.6, -g * 0.5, 0.4); }
    P.stretch = 0.45 * (1 - after); M.watch(P, m, m.tx, m.ty, m.tz, 20);
    return;
  }
  const rise = smooth(0.25, 1.2, gz), up = smooth(-0.55, -0.08, t), done = smooth(0.28, 0.75, t), give = smooth(-0.01, 0.2, t), over = smooth(1.05, 1.3, gz), side = clamp(gl, -0.7, 0.7);
  const deep = lerp(0.36, lerp(0.42, 0.03, rise), up) * (1 - done);
  shape(deep, lerp(0.6, lerp(0.66, 0.06, rise), up) * (1 - done) + 0.02, lerp(0.16, lerp(0.26, -0.02, rise), up) * (1 - done), 0, side * 0.25 * up * (1 - done), -side * 0.2 * up * (1 - done), -side * 0.35 * up * (1 - done), side * 0.22 * up * (1 - done));
  M.stride(m, stand(0.2, 0, 0.3, 0.2 * (1 - rise))); M.body(P, m, 19, 0.82); M.swingArms(P, m);
  const J = M.joint, w = smooth(-0.42, -0.05, t);
  // before the ball the gloves wait in front of the body and rise with it; after it they come back beside the hip, then to the chest
  const f0 = J.chest[0] + 0.32, z0 = lerp(J.pelvis[2] - 0.12, gz * 0.7 + 0.1, w), f = lerp(lerp(f0, gf, w), lerp(gf - 0.17, 0.27, done), give), l = lerp(lerp(gl * 0.4, gl, w), lerp(gl * 0.8, 0, done), give), z = lerp(lerp(z0, gz, w), lerp(gz - 0.06 - 0.1 * over, 1.1, done), give);
  for (const i of [0, 1] as const) { const g = i ? -1 : 1; arm(i, 1, f, l + g * 0.052, z, -0.35, g, -0.45, 0.2 + 0.35 * give); palm(i, 1, 0.3 + 0.2 * done, 0, lerp(-0.95, 0.95, Math.max(over, done)), 0.95, -g * lerp(0.2, 0.75, done), 0.25); }
  P.stretch = 0.5 * smooth(-0.3, -0.1, t) * (1 - done);
  if (t < 0.3) M.watch(P, m, lerp(m.lx, m.tx, w), lerp(m.ly, m.ty, w), lerp(m.lz, m.tz, w), 22); else look();
}

/** A catch at t = 0: over the head with the hands turned back, at the chest, or low with the fingers down. The hands give with the ball. */
function catching(): void {
  const t = m.t, g = local(m.tx, m.ty, clamp(m.tz, 0.05, 2.7), _c), gf = clamp(g[0], -0.3, 0.75), gl = clamp(g[1], -0.7, 0.7), gz = g[2], high = smooth(1.3, 1.55, gz), knee = 1 - smooth(0.35, 0.95, gz), w = smooth(-0.24, -0.03, t), give = smooth(0, 0.24, t), done = smooth(0.26, 0.62, t), on = (1 - done);
  const sink = lerp(0.05, 0.4, knee) * lerp(w, 1, 0.3) * on + 0.07 * Math.sin(Math.PI * clamp01(t / 0.35));
  shape(sink, lerp(0.05, 0.75, knee) * w * on - 0.1 * high * w * on, lerp(0.06, 0.4, knee) * w * on - 0.16 * high * w * on, 0, gl * 0.3 * w * on, -gl * 0.16 * w * on, -gl * 0.35 * w * on, gl * 0.25 * w * on);
  // up on the toes for one that is only just in reach
  const tip = smooth(1.85, 2.1, gz) * smooth(-0.24, -0.06, t) * (1 - smooth(0.1, 0.4, t)); M.want.low -= 0.09 * tip;
  M.stride(m, stand(lerp(0.15, 0.22, knee), 0.05, 0.25, 0.25 * knee * w * on + 0.62 * tip)); M.body(P, m, 20, 0.8); M.swingArms(P, m, 0.6, 0.6);
  const J = M.joint, f = lerp(lerp(0.3, gf, w), lerp(gf - 0.12, 0.2, done), give), l = lerp(gl * w, lerp(gl * 0.75, 0, done), give), z = lerp(lerp(1.05, gz, w), lerp(gz - lerp(0.12, 0.24, high) + 0.04 * knee, J.chest[2] - 0.12, done), give), reach = smooth(-0.3, -0.12, t);
  for (const i of [0, 1] as const) {
    const s = i ? -1 : 1;
    arm(i, Math.max(reach, w), f - 0.01, l + s * 0.045, z, -0.25, s, lerp(-0.6, -0.15, high), 0.2 + 0.45 * smooth(-0.02, 0.06, t));
    // fingers up and palms to the sky over the head; a cup with the fingers down below the waist
    palm(i, Math.max(reach, w), lerp(0.4, -0.35, high) + 0.2 * done, -s * 0.15, lerp(lerp(0.75, -0.8, smooth(0.95, 1.15, 1.95 - gz)), 0.75, Math.max(high, done)), lerp(0.75, 0.55, high), -s * lerp(0.35, 0.7, done), lerp(0.5, 0.85, high) * on);
  }
  P.stretch = 0.4 * w * on;
  if (t < 0.25) M.watch(P, m, m.tx, m.ty, m.tz, 20); else look();
}

/** The ball on the ground, reached at t = 0.22: on the run beside the front foot, with one hand or two, square to it with both, or with a knee down behind it.
 *  Someone who is there early (t below 0) waits for it half way down. */
function gather(): void {
  const t = m.t, g = local(m.tx, m.ty, 0.055, _c), s = m.side, main: 0 | 1 = s > 0 ? 1 : 0, off = (1 - main) as 0 | 1;
  if (M.memo === 0) { const h = hash(M.serial * 0.37 + m.seed * 53); M.memo = m.v > 4.6 || (m.v > 1.3 && h > 0.55) ? 1 : m.v > 1.3 ? 4 : h > 0.5 ? 2 : 3; }
  const run = M.memo === 1 || M.memo === 4, single = M.memo === 1, barrier = M.memo === 2, rise = smooth(0.24, run ? 0.56 : 0.6, t);
  const down = run ? smooth(-0.34, 0.12, t) : 0.55 * smooth(-0.6, -0.2, t) + (1 - 0.55 * smooth(-0.6, -0.2, t)) * smooth(-0.06, 0.19, t), k = down * (1 - rise);
  const near = 1 - smooth(1.0, 1.6, Math.hypot(g[0], g[1])), gf = lerp(0.42, clamp(g[0], -0.1, 0.62), near), gl = lerp(-0.05 * s, clamp(g[1], -0.5, 0.5), near);
  if (run) {
    // the hips go back and down and the trunk comes level, without breaking the stride
    shape(0.27 * k, 1.12 * k, 0.5 * k, 0, single ? gl * 0.4 * k - s * 0.34 * k : 0, 0, -gl * 0.3 * k + (single ? s * 0.12 * k : 0), 0); M.want.back = -0.1 * k;
    M.stride(m, stand(0.13));
  } else if (barrier) {
    shape(0.5 * k, 0.6 * k, 0.6 * k, -s * 0.25 * k, 0.2 * s * k); M.want.back = -0.08 * k;
    const on = t < -0.05 || rise >= 1;
    M.stride(m, stand(lerp(0.13, 0.2, k), 0, 0.28), on ? 0 : 3);
    if (!on) { M.step(m, off, 1, (t + 0.05) / 0.18, 0.2, s * 0.13, s * 0.3, 0.05); M.step(m, main, 2, (t + 0.02) / 0.2, -0.3, -s * 0.02, -s * 0.9, 0.05, 1.1 * (1 - smooth(0.32, 0.46, t)), -(1 - smooth(0.28, 0.46, t))); }
  } else {
    shape(0.36 * k, 0.9 * k, 0.5 * k, 0, 0, 0, 0, gl * 0.3 * k);
    const on = t < -0.05 || rise >= 1;
    M.stride(m, stand(lerp(0.13, 0.2, k), 0, 0.28, 0.1 * k), on ? 0 : 3);
    if (!on) { M.step(m, off, 1, (t + 0.05) / 0.18, 0.17, s * 0.17, s * 0.3, 0.05); M.step(m, main, 2, (t + 0.02) / 0.2, -0.2, -s * 0.17, -s * 0.55, 0.05, 0.6 * k); }
  }
  M.body(P, m, run ? 21 : 19, 0.9); M.swingArms(P, m);
  // both hands behind the ball, or just the one on that side; then it comes up into the throwing position
  const J = M.joint, wait = run ? 0 : 1 - smooth(-0.12, 0.12, t), f = lerp(lerp(gf, J.chest[0] + 0.3, wait), 0.08, rise), l = lerp(gl, -s * 0.2, rise), z = lerp(lerp(run ? 0.55 : 0.34, 0.075, run ? smooth(-0.2, 0.17, t) : 1 - wait), 1.18, rise), w = run ? smooth(-0.26, 0.08, t) : smooth(-0.55, -0.2, t) + (1 - smooth(-0.55, -0.2, t)) * smooth(0, 0.12, t);
  arm(main, w, f, l - s * 0.035, z, -0.35, -s, 0.2, 0.15 + 0.6 * smooth(0.2, 0.27, t)); palm(main, w * (1 - 0.6 * rise), 0.35, s * 0.15, -0.92, 0.92, s * 0.25, 0.32);
  if (single) aim(off, w * (1 - 0.7 * rise), -0.6, s * 0.75, 0.05, 0.82, -0.6, s * 0.4, 0.3, 0.2);
  else { arm(off, w * (1 - 0.35 * rise), f, l + s * (0.045 + 0.02 * rise), z, -0.35, s, 0.2, 0.2); palm(off, w * (1 - rise), 0.35, -s * 0.15, -0.92, 0.92, -s * 0.25, 0.32); }
  P.stretch = (run ? 0.14 : 0.3) * k;
  if (t < 0.3) M.watch(P, m, m.tx, m.ty, 0.05, 20); else look();
}

/** Sliding stop, the ball at t = 0.3: down on the folded leg and hip, the other leg out in front, then up over it in one movement. */
function slide(): void {
  const t = m.t, s = m.side, main: 0 | 1 = s > 0 ? 1 : 0, off = (1 - main) as 0 | 1, k = smooth(0, 0.2, t), up = smooth(0.52, 0.92, t), d = k * (1 - up), g = local(m.tx, m.ty, 0.06, _c);
  const w = M.want;
  shape(0, 0, 0);
  w.low = 0.79 * k * (1 - smooth(0.5, 0.9, t)); w.back = lerp(0, -0.12, k) * (1 - up) + 0.1 * Math.sin(Math.PI * up); w.hipLean = lerp(0, -0.3, d) + 0.45 * Math.sin(Math.PI * up); w.chestLean = 0.62 * d + 0.1 * Math.sin(Math.PI * up); w.hipBend = s * 0.22 * d; w.chestBend = -s * 0.42 * d; w.chestYaw = -s * 0.1 * d;
  M.stride(m, stand(0.13), up < 1 ? 3 : 0);
  if (t < 0.6) M.carry(m, main, 0.7, -s * 0.1, 0.015, -s * 0.1, -0.45, 0.35, 0.24); else if (up < 1) M.step(m, main, 1, (t - 0.6) / 0.06, 0.34, -s * 0.1, -s * 0.1, 0.01);
  if (t < 0.66) M.carry(m, off, -0.02, s * 0.2, 0.02, s * 0.75, 0.9, -0.12, 0.24); else if (up < 1) M.step(m, off, 2, (t - 0.66) / 0.24, 0.1, s * 0.16, s * 0.2, 0.06);
  M.body(P, m, 25, 0.9); M.swingArms(P, m);
  const hit = smooth(0.04, 0.26, t), take = smooth(0.32, 0.6, t);
  arm(main, k, lerp(lerp(0.35, clamp(g[0], 0.1, 0.62), hit), 0.24, take), lerp(lerp(-s * 0.3, clamp(g[1], -0.45, 0.45), hit), -s * 0.2, take), lerp(lerp(0.5, 0.07, hit), lerp(0.32, 1.1, up), take), -0.2, -s, 0.35, 0.15 + 0.6 * smooth(0.28, 0.34, t)); palm(main, k * (1 - take), 0.45, s * 0.2, -0.85, 0.85, s * 0.2, 0.4);
  arm(off, k * (1 - smooth(0.62, 0.85, t)), -0.24, s * 0.4, 0.085, -0.6, s, 0.3, 0); palm(off, d, 0.3, s * 0.9, -0.1, 0, 0, -1);
  if (t < 0.35) M.watch(P, m, m.tx, m.ty, 0.05, 20); else look();
}

const DIVE_LOW: readonly (readonly [number, number])[] = [[0, 0.06], [0.09, 0.24], [0.2, 0.3], [0.3, 0.52], [0.39, 0.805], [0.47, 0.785], [0.58, 0.81]];
const DIVE_LEAN: readonly (readonly [number, number])[] = [[0, 0.25], [0.09, 0.85], [0.2, 1.36], [0.3, 1.55], [0.4, 1.58], [0.55, 1.5]];
/** A dive that gets to the ball at t = 0.27: driven off one leg, stretched out in the air, landing on forearms and chest, sliding, and up again. */
function dive(): void {
  const t = m.t, bat = m.act === 'diveIn', s = bat ? 1 : m.side, main: 0 | 1 = s > 0 ? 1 : 0, off = (1 - main) as 0 | 1, rise = bat ? 1.05 : 0.8;
  if (t > rise) { getUp((t - rise) / 0.62); if (bat) carryBat(1, 0.5, 0, -0.9); return; }
  const w = M.want, high = bat ? 0 : clamp((m.tz / m.scale - 0.5) * 0.55, 0, 0.4) * (1 - smooth(0.24, 0.4, t)), land = smooth(0.31, 0.42, t), kick = Math.sin(Math.PI * clamp01((t - 0.3) / 0.38));
  shape(0, 0, 0);
  w.low = ease1(DIVE_LOW, t) - high; w.hipLean = ease1(DIVE_LEAN, t); w.chestLean = -0.12 - 0.2 * smooth(0.08, 0.3, t) + 0.1 * land; w.chestBend = -s * 0.12 * (1 - land); w.hipYaw = s * 0.16 * smooth(0.05, 0.2, t) * (1 - land); w.back = 0;
  M.stride(m, stand(0.13), 3);
  // (a foot on its toes has the ankle 0.2 ahead of and above the place it is given)
  const lean = w.hipLean, legF = -Math.sin(lean) * 0.84 - 0.2, up = (1 - land) * Math.max(0, 0.93 - w.low - Math.cos(lean) * 0.84 - 0.2);
  // the driving leg stays on the ground until it is straight; both trail in the air and swing up as the chest lands
  if (t > 0.1) M.carry(m, main, legF + 0.12 * kick, -s * 0.1, 0.01 + up + 0.16 * kick, 0, 1.45, 0, 0.13); else M.step(m, main, 1, 0, 0, 0, 0, 0);
  M.carry(m, off, legF + 0.24 * kick - 0.02, s * 0.12, 0.01 + up * 1.15 + 0.3 * kick, 0, 1.4, 0, 0.16);
  M.body(P, m, 34, 0.92); M.swingArms(P, m);
  P.level = 0.4;
  const J = M.joint, g = local(m.tx, m.ty, m.tz, _c), go = smooth(0, 0.22, t), S = J.neck, held = smooth(0.29, 0.42, t), z = lerp(Math.max(0.08, bat ? 0.09 : g[2]), 0.12, held);
  const f = lerp(clamp(g[0], S[0] + 0.25, S[0] + 0.62), S[0] + (bat ? 0.52 : 0.4), held), l = lerp(clamp(g[1], -0.35, 0.35), -s * 0.14, held);
  arm(main, go, bat ? S[0] + 0.52 : f, bat ? -0.14 : l, z, 0.1, -s, lerp(-0.4, 0.2, land), bat ? 0.95 : 0.15 + 0.65 * smooth(0.25, 0.32, t));
  if (bat) carryBat(go, 0.96, -0.02, -0.12); else palm(main, go * (1 - 0.5 * held), 0.9, 0, 0.1, 0.15, s * 0.35, 0.9);
  // the other hand helps with the ball, or breaks the fall
  arm(off, go, lerp(S[0] + (bat ? 0.3 : 0.46), S[0] + 0.26, land), s * lerp(0.16, 0.27, land), lerp(z + 0.02, 0.06, land), 0, s, lerp(-0.3, 0.35, land), 0.05); palm(off, go * land, 0.9, s * 0.3, -0.05, 0, 0, -1);
  P.stretch = 0.12 * smooth(0.12, 0.28, t) * (1 - land);
  if (t < 0.3) M.watch(P, m, bat ? m.tx + Math.cos(m.hd) : m.tx, bat ? m.ty + Math.sin(m.hd) : m.ty, m.tz, 20); else look();
}

/** Off the ground: hands under the chest, one foot through, then up over it. */
function getUp(u: number): void {
  const s = m.side, front: 0 | 1 = s > 0 ? 0 : 1, rear = (1 - front) as 0 | 1, sd = front ? -1 : 1, w = M.want;
  if (u >= 1) { upright(12); return; }
  shape(0, 0, 0);
  w.low = ease1([[0, 0.8], [0.22, 0.62], [0.5, 0.4], [0.8, 0.12], [1, 0.01]], u); w.hipLean = ease1([[0, 1.48], [0.3, 1.25], [0.55, 0.85], [0.8, 0.4], [1, 0.03]], u); w.chestLean = ease1([[0, -0.2], [0.4, 0.05], [0.7, 0.2], [1, 0.03]], u); w.back = ease1([[0, 0], [0.3, -0.12], [0.6, -0.1], [1, 0]], u);
  M.stride(m, stand(0.12), 3);
  if (u < 0.14) M.carry(m, front, -0.98, sd * 0.1, 0.01, 0, 1.4, 0, 0.12); else M.step(m, front, 5, (u - 0.14) / 0.32, 0.16, sd * 0.13, sd * 0.15, 0.03);
  if (u < 0.56) M.carry(m, rear, lerp(-1.0, -0.62, smooth(0.1, 0.5, u)), -sd * 0.1, 0.02, 0, 1.25, -0.8 * smooth(0.1, 0.4, u), 0.12); else M.step(m, rear, 6, (u - 0.56) / 0.36, -0.04, -sd * 0.13, -sd * 0.2, 0.05);
  M.body(P, m, 20, 0.88); M.swingArms(P, m);
  const J = M.joint, k = 1 - smooth(0.42, 0.72, u), push = smooth(0, 0.18, u);
  for (const i of [0, 1] as const) { const g = i ? -1 : 1; arm(i, k, J.neck[0] + lerp(0.2, 0.04, push), g * 0.27, 0.055, -0.6, g, 0.5, 0); palm(i, k, 0.95, g * 0.2, -0.05, 0, 0, -1); }
  if (u > 0.45) { const h = hold(u - 0.45, 0.2, 0.3, 0.5), F = P.feet[front], q = local(F.x, F.y, 0, _t); arm(front, h, q[0] + 0.2, q[1], 0.58, -0.6, sd, 0, 0.15); }
  look();
}

// ---- throwing ------------------------------------------------------------------------------------------------------

/** The throwing hand of a right-hander: up from the gather, down and back, cocked behind the ear, through, and away across the body. Let go at t = 0.3. */
const THROW: readonly (readonly [number, number, number, number])[] = [[0, 0.1, -0.2, 1.12], [0.07, -0.16, -0.34, 0.98], [0.14, -0.46, -0.3, 1.24], [0.2, -0.42, -0.33, 1.56], [0.25, -0.22, -0.42, 1.76], [0.3, 0.3, -0.36, 1.86], [0.35, 0.66, -0.06, 1.42], [0.43, 0.5, 0.24, 0.84], [0.56, 0.26, 0.26, 0.74], [0.85, 0.08, -0.2, 0.86]];
/** The front arm: out at the target, then folded into the ribs as the shoulders turn past it. */
const LEAD: readonly (readonly [number, number, number, number])[] = [[0, 0.2, 0.12, 1.1], [0.1, 0.48, 0.22, 1.36], [0.19, 0.6, 0.12, 1.44], [0.27, 0.32, 0.3, 1.16], [0.34, 0.06, 0.34, 1.04], [0.5, -0.18, 0.36, 0.98], [0.85, 0.02, 0.24, 0.86]];
/** Crow-hop, front arm at the target, hips then shoulders then elbow then wrist. */
function throwing(): void {
  const t = m.t, s = m.side, main: 0 | 1 = s > 0 ? 1 : 0, off = (1 - main) as 0 | 1, rec = smooth(0.5, 0.85, t), hurried = m.v > 3 ? 0.8 : 1, w = M.want;
  shape(0, 0, 0);
  w.low = ease1([[0, 0.05], [0.1, 0.07], [0.22, 0.14], [0.32, 0.09], [0.45, 0.13], [0.7, 0.03], [0.85, 0.01]], t); w.back = ease1([[0, 0], [0.12, -0.1], [0.24, 0.08], [0.32, 0.22], [0.5, 0.26], [0.85, 0.2]], t);
  w.hipYaw = -s * ease1([[0, 0.3], [0.13, 1.05 * hurried], [0.19, 0.85 * hurried], [0.28, -0.12], [0.42, -0.3], [0.85, 0]], t); w.chestYaw = -s * ease1([[0, 0.1], [0.13, 0.35], [0.21, 0.5], [0.3, -0.12], [0.42, -0.62], [0.6, -0.35], [0.85, 0]], t);
  w.hipLean = ease1([[0, 0.06], [0.14, -0.16], [0.22, -0.1], [0.3, 0.16], [0.42, 0.4], [0.62, 0.22], [0.85, 0.02]], t); w.chestLean = ease1([[0, 0.05], [0.18, -0.16], [0.25, -0.12], [0.3, 0.14], [0.42, 0.5], [0.62, 0.25], [0.85, 0.03]], t);
  w.chestBend = -s * ease1([[0, 0], [0.18, -0.1], [0.3, 0.3], [0.45, 0.1], [0.7, 0]], t);
  M.stride(m, stand(0.12), t < 0.8 ? 3 : 0);
  if (t < 0.8) {
    // back foot down across the line, a long stride on to the front one, and the back leg swinging through
    if (t < 0.36) M.step(m, main, 1, t / 0.1, -0.16, -s * 0.05, -s * 1.25, 0.1, 0.75 * smooth(0.2, 0.34, t)); else M.step(m, main, 3, (t - 0.36) / 0.3, 0.66, -s * 0.14, -s * 0.15, 0.12);
    if (t >= 0.05) M.step(m, off, 2, (t - 0.05) / 0.17, 0.46, s * 0.1, 0, 0.12, 0);
  }
  M.body(P, m, 40, 0.86); M.swingArms(P, m);
  curve(THROW, t, _c); arm(main, 1 - rec, _c[0], s * _c[1], _c[2], ease1([[0.14, -0.5], [0.25, 0.75], [0.34, 0.2]], t), -s, ease1([[0, -0.3], [0.16, 0.3], [0.3, 0.1], [0.4, 0.5]], t), t < 0.3 ? 0.75 : 0.12);
  curve(LEAD, t, _c); arm(off, 1 - rec, _c[0], s * _c[1], _c[2], -0.4, s, -0.55, 0.25 + 0.3 * smooth(0.2, 0.3, t));
  look(16);
}

/** Close in, underarm off the front foot, let go at t = 0.16; from further away an easy return over the shoulder. */
function flick(): void {
  const t = m.t, s = m.side, main: 0 | 1 = s > 0 ? 1 : 0, off = (1 - main) as 0 | 1, rec = smooth(0.42, 0.7, t), far = Math.hypot(m.lx - m.x, m.ly - m.y) > 13, k = 1 - rec;
  if (far) shape(0.03 * k, 0.1 * k * smooth(0.05, 0.2, t), 0.2 * k * smooth(0.06, 0.24, t), 0, -s * ease1([[0, 0.35], [0.16, -0.1], [0.3, -0.4], [0.7, 0]], t));
  else shape(0.2 * k * smooth(-0.1, 0.12, t), 0.5 * k, 0.3 * k, -s * 0.15 * k, s * ease1([[0, -0.35], [0.16, 0.12], [0.32, 0.35], [0.7, 0]], t));
  const still = m.v < 1.2 && t < 0.62;
  // (the other foot finishes the step it was on)
  M.stride(m, stand(0.12), still ? off + 1 : 0);
  if (still) M.step(m, off, 1, t / 0.15, far ? 0.22 : 0.42, s * 0.1, 0, 0.05);
  M.body(P, m, 26, 0.85); M.swingArms(P, m);
  if (far) { curve([[0, 0.12, -0.3, 1.42], [0.08, 0.0, -0.36, 1.62], [0.16, 0.42, -0.3, 1.72], [0.26, 0.6, -0.08, 1.24], [0.44, 0.3, -0.02, 0.92]], t, _c); arm(main, k, _c[0], s * _c[1], _c[2], 0.3, -s, -0.1, t < 0.16 ? 0.72 : 0.1); }
  else { const a = ease1([[0, -0.75], [0.05, -0.85], [0.16, 0.95], [0.28, 1.75], [0.5, 1.5]], t); aim(main, k, Math.sin(a), -s * 0.14, -Math.cos(a), 0.94, -1, -s * 0.3, 0, t < 0.16 ? 0.7 : 0.1); aim(off, k * 0.8, 0.4, s * 0.6, -0.5, 0.75, -0.6, s, -0.2, 0.2); }
  look(16);
}

// ---- feelings ------------------------------------------------------------------------------------------------------

/** Everything at the umpire: sprung up out of a crouch, arms aloft, leaning back; some go down on their haunches. */
function appeal(): void {
  const t = m.t, style = Math.floor(hash(m.seed * 77 + M.serial) * 4), k = hold(t - 0.1, 0.16, 1.4, 1.9), dip = Math.sin(Math.PI * clamp01(t / 0.24)), plead = Math.sin(t * 9.5 + m.seed * 6) * k, squat = style === 3 ? smooth(0.35, 0.75, t) * (1 - smooth(1.4, 1.95, t)) : 0;
  shape(0.12 * dip + (style === 2 ? 0.14 : 0.05) * k + 0.38 * squat, -0.06 * k + 0.4 * squat, -0.2 * k + 0.12 * squat, 0, 0.12 * plead * 0.4, 0, 0);
  M.want.low += 0.012 * plead;
  M.stride(m, stand(lerp(0.13, 0.22, k), 0, 0.3, 0.25 * k + 0.3 * squat)); M.body(P, m, 17, 0.62); M.swingArms(P, m);
  const main: 0 | 1 = m.side > 0 ? 1 : 0;
  for (const i of [0, 1] as const) {
    const s = i ? -1 : 1, one = style === 1 && i !== main;
    if (one) arm(i, k, 0.18, s * 0.33, 1.02, -0.5, s, -0.3, 0.7);
    else { aim(i, k, 0.42 + 0.05 * plead, s * (style === 1 ? 0.05 : 0.3), style === 1 ? 0.75 : 1, 0.95, -0.5, s, -0.05, i === main ? 0.75 : 0.25); palm(i, k * 0.7, 0.35, s * 0.15, 0.9, 0.85, -s * 0.2, -0.3); }
  }
  look(15);
}

/** Running to each other with fists, arms and high fives; jumping, and then arms round shoulders. */
function celebrate(): void {
  const t = m.t, s = m.seed, style = Math.floor(hash(s * 41 + M.serial * 0.7) * 5), k = smooth(0.05, 0.4, t), late = smooth(2.3, 3.2, t), still = 1 - smooth(0.4, 1.2, m.v), J = M.joint;
  // a jump: down, up and off the ground, and the knees take the landing
  const c = (t * (0.85 + 0.2 * s) + s) % 1, jump = style === 1 || style === 4 ? 0 : still * k * (1 - late), air = c > 0.3 && c < 0.62 ? (c - 0.3) / 0.32 : -1, h = air >= 0 ? 4 * air * (1 - air) * 0.13 * jump : 0, crouched = Math.sin(Math.PI * clamp01(c / 0.3)) + 0.8 * Math.sin(Math.PI * clamp01((c - 0.62) / 0.3));
  shape(0.02 + 0.13 * crouched * jump, 0.12 * crouched * jump, -0.08 * k * (1 - late) + 0.1 * late, 0, 0.12 * Math.sin(t * 5 + s * 9) * k * (1 - late));
  M.stride(m, stand(0.14)); M.body(P, m, 15, 0.7);
  if (h > 0) { P.pz += h * m.scale; for (const F of P.feet) { F.z += h * m.scale; F.pitch = Math.max(F.pitch, 0.75 * Math.sqrt(h / 0.13)); F.planted = false; } M.measure(P, m.scale); }
  M.swingArms(P, m);
  const a = k * (1 - late), main: 0 | 1 = m.side > 0 ? 1 : 0, beat = Math.max(0, Math.sin(t * 6.2 + s * 6));
  for (const i of [0, 1] as const) {
    const g = i ? -1 : 1;
    if (style === 0) aim(i, a, 0.15, g * (0.35 + 0.12 * Math.sin(t * 7)), 1, 0.96, -0.6, g, 0, 0.85);
    else if (style === 1) { if (i === main) arm(i, a, 0.34, g * 0.2, lerp(1.0, 1.5, beat), -0.5, g, -0.5, 1); else arm(i, a, 0.24, g * 0.26, 1.02, -0.8, g * 0.6, -0.3, 0.9); }
    else if (style === 2) aim(i, a, 0.6, g * 0.12, 0.75 + 0.12 * beat, lerp(0.8, 0.95, beat), -0.4, g, -0.3, 0);
    else if (style === 3) { if (i === main) aim(i, a, 0.3, g * 0.05, 1, 0.97, -0.4, g, 0, 0.8); }
    else aim(i, a, -0.12, g, 0.12 + 0.1 * Math.sin(t * 4 + g), 0.93, -0.4, 0, -1, 0);
    // then close in: a hand on the next man's shoulder, a pat on the back
    if (late > 0 && still > 0) arm(i, late * still, i === main ? 0.44 : 0.36, g * 0.3, (i === main ? 1.36 : 1.2) + (i === main ? 0.05 * Math.max(0, Math.sin(t * 10)) : 0), -0.2, g, -0.5, 0.05);
  }
  void J; look();
}

function clap(): void {
  const s = m.seed, k = hold(m.t, 0.35, 2.15, 2.6), rate = 3.1 + 1.4 * s, c = (time * rate + s) % 1, open = Math.pow(Math.abs(Math.sin(Math.PI * c)), 1.4), high = hash(s * 19) > 0.75 ? 0.66 : 0;
  upright(9);
  P.chestLean += 0.02 * k * (1 - open);
  for (const i of [0, 1] as const) {
    const g = i ? -1 : 1, x = g * (0.012 + 0.095 * open);
    arm(i, k, 0.29 - high * 0.12 + (i ? 0.02 : 0), x, 1.16 + high + (i ? 0.05 * open : -0.015), -0.3, g, -0.75, 0.02); palm(i, k, 0.62, -g * 0.08, 0.75, -0.05, -g, 0);
  }
}

/** It has gone for four, or been put down. */
function despair(): void {
  const t = m.t, style = Math.floor(hash(m.seed * 63 + M.serial * 1.9) * 4), k = hold(t, 0.4, 1.35, style === 0 ? 2.15 : 1.8), b = breathing() * 0.02;
  if (style === 1) { shape(0.05 * k, 0.55 * k, 0.32 * k + b); M.stride(m, stand(0.17)); M.body(P, m, 8); M.swingArms(P, m); onKnees(k); M.watch(P, m, m.x + Math.cos(M.yaw), m.y + Math.sin(M.yaw), 0.1, 6); return; }
  shape(0.02 * k + (style === 2 ? 0.12 * Math.sin(Math.PI * clamp01(t / 0.5)) : 0), 0.02, (style === 0 ? -0.18 : 0.1) * k + b, 0, style === 3 ? 0.35 * k : 0);
  M.stride(m, stand(0.13)); M.body(P, m, 10, 0.7); M.swingArms(P, m);
  const J = M.joint;
  for (const i of [0, 1] as const) {
    const g = i ? -1 : 1;
    if (style === 0) { arm(i, k, J.head[0] - 0.02, J.head[1] + g * 0.085, J.head[2] + 0.1, 0.05, g, 0.05, 0.1); palm(i, k, -0.5, -g * 0.7, 0.3, -0.1, -g * 0.5, -0.9); }
    else if (style === 2) { const fling = Math.sin(Math.PI * clamp01(t / 0.55)); aim(i, fling, 0.4, g * 0.6, 0.35, 0.85, -0.5, g, -0.4, 0.05); arm(i, k * (1 - fling), J[i ? 'hipR' : 'hipL'][0], J[i ? 'hipR' : 'hipL'][1] + g * 0.105, J.pelvis[2] + 0.075, -0.5, g, 0, 0.3); }
    else arm(i, k, J.pelvis[0], g * 0.2, J.pelvis[2] + 0.08, -0.5, g, 0, 0.3);
  }
  if (style === 2 || style === 3) M.watch(P, m, m.x + Math.cos(M.yaw) * 1.2, m.y + Math.sin(M.yaw) * 1.2, 0.2, 6); else M.watch(P, m, m.x + Math.cos(M.yaw) * 6, m.y + Math.sin(M.yaw) * 6, 3.6, 6);
}

// ---- umpires and batters away from the crease ----------------------------------------------------------------------

function watching(): void {
  const t = m.t, k = smooth(0, 0.7, t);
  if (m.role === 'batter') {
    // backing up: bat hand by the crease, weight ready to go down the pitch
    shape(0.09 * k, 0.3 * k, 0.16 * k, 0, 0.2 * k); M.stride(m, stand(0.12, 0.13 * k, 0.35, 0.05)); M.body(P, m, 9); M.swingArms(P, m);
    // once he is on his way the arms go with the stride
    const w = k * (1 - 0.75 * M.go);
    arm(1, w, 0.16, -0.33, 0.78, -0.7, -0.7, 0.1, 0.95); carryBat(1, lerp(0.35, 0.3, k), -0.12, -0.92);
    arm(0, w, 0.2, 0.2, 0.86, -0.7, 0.8, 0, 0.3); look();
    return;
  }
  // an umpire bends to watch the front foot and the line
  shape(0.05 * k, 0.4 * k, 0.16 * k); M.stride(m, stand(0.16)); M.body(P, m, 7); M.swingArms(P, m);
  if (hash(m.seed * 13) > 0.5) onKnees(k * 0.98); else habit('behind', k, t);
  look();
}

/** Resting on the bat, ankles nearly crossed. */
function leanOnBat(): void {
  const k = smooth(0, 0.6, m.t), sway = wander(time * 0.3, m.seed, 1) * 0.02;
  shape(0.008, 0.06 * k, 0.06 * k + breathing() * 0.008, 0, 0, 0.09 * k + sway, -0.08 * k - sway, -0.05 * k + sway); M.stride(m, stand(0.095, 0.02, 0.22)); M.body(P, m, 8); M.swingArms(P, m);
  // the toe of the bat stands on the ground beside the foot and the hand rests on top of the handle
  arm(1, k, 0.23, -0.3, 0.862, -0.6, -0.8, 0, 0.9); carryBat(1, lerp(0.2, 0.06, k), -0.02, -1);
  const J = M.joint; arm(0, k, J.hipL[0] - 0.01, J.hipL[1] + 0.105, J.pelvis[2] + 0.075, -0.5, 1, 0, 0.25); palm(0, k, 0.72, -0.25, -0.5, 0.05, -1, 0.1);
  look();
}

const SLANT = 0.85;
/** Turns the right hand so that a bat held in it (see `batFromHand`) points along (f, l, z), blade facing across the body. */
function carryBat(w: number, f: number, l: number, z: number, tilt = m.act === 'lean' || m.act === 'idle' ? 0.35 : 0): void {
  const d = Math.hypot(f, l, z) || 1; f /= d; l /= d; z /= d;
  // the palm looks inwards, square to the bat
  let nf = 0, nl = 1, nz = 0; const q = nf * f + nl * l + nz * z; nf -= q * f; nl -= q * l; nz -= q * z;
  const e = Math.hypot(nf, nl, nz) || 1; nf /= e; nl /= e; nz /= e;
  const s = Math.sin(SLANT + tilt), c = Math.cos(SLANT + tilt);
  palm(1, w, s * f + c * (nl * z - nz * l), s * l + c * (nz * f - nf * z), s * z + c * (nf * l - nl * f), nf, nl, nz);
}

/** A batter off the leash: walking with the bat, running with it in one hand, sliding it in, raising it to the crowd. */
function batsman(): void {
  const t = m.t, run = smooth(1.9, 3.2, m.v), a = m.act, s = m.seed;
  // sliding the bat in: down low over the last strides, and up again once he is home; he pushes off low as well, and is upright after a few strides
  const k = a === 'ground' ? hold(t, 0.22, 0.44, 0.78) : 0, off = a === 'run' ? 1 - smooth(0.15, 1.25, t) : 0, fast = smooth(4, 6.4, m.v);
  upright(k > 0 ? 18 : run > 0.5 ? 13 : 11, 0.03 * run + 0.14 * k + 0.1 * off, 0.13 * run + 0.5 * k + 0.24 * off, 0.05 * run + 0.38 * k + 0.12 * off);
  if (k > 0) { P.chestYaw += 0.32 * k; M.measure(P, m.scale); }
  const J = M.joint, S = J.shR, ph = M.phase * TAU - 0.18, go = M.go * (M.walking ? 1 : 0), sw = Math.cos(ph) * go * (1 - k), pump = sw * lerp(0.6, 1, fast);
  // the bat goes with the arm: held half way down the swing, its toe ahead of him as the hand comes through and down behind as it goes back; walking, it hangs with the toe forward
  arm(1, 1, S[0] + lerp(0.1 + 0.1 * sw, 0.13 + 0.27 * pump, run), S[1] - lerp(0.08, 0.06 - 0.05 * pump, run), S[2] + lerp(-0.545, -0.44 + 0.1 * Math.abs(pump) + 0.06 * pump, run), -1, -0.35, -0.2, 0.95);
  // the toe runs along the turf in front of him: low hand, straight arm
  if (k > 0) arm(1, k, S[0] + 0.42, -0.2, 0.36, -0.4, -0.9, 0.3, 0.95);
  carryBat(1, lerp(lerp(0.28 + 0.12 * sw, 0.9, run), 0.93, k), lerp(lerp(-0.06, 0.02 + 0.1 * pump, run), -0.03, k), lerp(lerp(-0.95, -0.42 + 0.5 * pump, run), -0.42, k));
  // an open hand up to his partner: come on
  if (a === 'run' && s > 0.45) { const g = hold(t - 0.25, 0.25, 0.5, 0.85); arm(0, g, J.shL[0] + 0.34, J.shL[1] + 0.1, J.shL[2] + 0.02, -0.4, 0.8, -0.6, 0.05); palm(0, g, 0.3, 0.1, 0.95, 0.9, 0, -0.3); }
  if (a === 'ground') return;
  if (a === 'raise') {
    const k = hold(t, 0.45, 2.6, 3.2), pump = Math.sin(t * 3.2) * 0.05;
    P.chestLean -= 0.07 * k; M.measure(P, m.scale);
    aim(1, k, 0.3, -0.28, 1 + pump, 0.95, -0.5, -0.9, 0, 0.95); carryBat(k, 0.18, -0.1, 1); aim(0, k * 0.6, 0.25, 0.75, -0.35, 0.8, -0.5, 0.6, -0.4, 0.15);
  } else if (a === 'idle' && m.v < 0.6) {
    // between balls: a glove to the helmet, a hand on the hip
    const w = M.calm, span = 6 + 4 * s, u = time / span + s * 9, n = Math.floor(u), tt = (u - n) * span;
    if (hash(n + s * 50) > 0.5) { const H = J.hipL, g = w * hold(tt - 0.3, 0.6, span - 1.6, span - 0.6); arm(0, g, H[0] - 0.01, H[1] + 0.105, H[2] + 0.075, -0.5, 1, 0, 0.3); }
    else { const g = w * hold(tt - 0.8, 0.45, 1.3, 1.9); arm(0, g, J.head[0] + 0.15, J.head[1] + 0.09, J.head[2] + 0.02, 0.2, 1, -0.3, 0.3); }
  }
}

function signal(): void {
  const t = m.t, k = hold(t, 0.42, 2.25, 2.8), sig = m.signal;
  upright(9);
  habit('behind', 1 - smooth(0, 0.3, t) * (1 - smooth(2.4, 2.8, t)), 1);
  if (k <= 0 || !sig) return;
  /** from hanging, out through the side, up to the signal */
  const swing = (i: 0 | 1, f: number, l: number, z: number, len: number, grip = 0.1): void => {
    const s = i === 0 ? 1 : -1; aim(i, smooth(0, 0.35, k), lerp(0.1, f, k), lerp(s * 0.15, l, k) + s * 0.55 * Math.sin(Math.PI * k), lerp(-1, z, k), lerp(0.9, len, k), -0.4, s, -0.2, grip);
  };
  if (sig === 'six') { swing(0, 0.06, 0.15, 1, 0.985); swing(1, 0.06, -0.15, 1, 0.985); }
  else if (sig === 'four') { const w = Math.sin((t - 0.4) * 6.6); swing(1, 0.85, 0.6 * w - 0.05, -0.1, 0.93, 0); palm(1, k, 0.8, 0.6 * w, 0, 0, 0, -1); }
  else if (sig === 'out') { swing(1, 0.42, -0.1, 1, 0.96, 0.9); palm(1, k, 0.1, 0, 1, 0.9, 0.2, 0); }
  else if (sig === 'wide') { swing(0, 0.04, 1, 0.03, 0.985, 0); swing(1, 0.04, -1, 0.03, 0.985, 0); }
  else if (sig === 'noball') swing(1, 0.04, -1, 0.05, 0.985, 0);
  else if (sig === 'bye') swing(1, 0.12, -0.12, 1, 0.98, -0.1);
  else if (sig === 'legbye') {
    // a hand to the raised knee
    const pat = Math.max(0, Math.sin(time * 9)) * 0.05, F = P.feet[1], z = 0.33 * k * m.scale;
    F.z += z; F.planted = k < 0.05; F.pitch = 0.35 * k; P.hipBend -= 0.05 * k; arm(1, k, 0.36, -0.12, 0.92 + pat, -0.4, -1, 0, 0.1); palm(1, k, 0.6, 0.2, -0.6, -0.3, 0, -1);
  } else if (sig === 'freehit') { const a = time * 5; swing(1, 0.35 * Math.cos(a), -0.25 + 0.25 * Math.sin(a), 1, 0.96, 0.9); }
  else if (sig === 'review') { for (const i of [0, 1] as const) { const s = i ? -1 : 1, u = smooth(0.35, 0.9, t); arm(i, k, 0.36, s * lerp(0.17, 0.22, Math.sin(Math.PI * u)), lerp(1.12, 1.5, smooth(0.5, 0.9, t)), -0.3, s, -0.4, 0.5); } }
  else if (sig === 'notout') { const w = Math.sin(t * 6) * 0.32 * k; P.lx = m.x + Math.cos(M.yaw + w) * 9; P.ly = m.y + Math.sin(M.yaw + w) * 9; P.gaze = false; }
  else if (sig === 'short') arm(1, k, J1(), -0.24, lerp(1, 1.5, k), 0, -1, 0.1, 0.4);
  else { const w = Math.sin(time * 6) * 0.35; swing(0, 0.45, -0.1 + w, -0.75, 0.95); swing(1, 0.45, 0.1 - w, -0.75, 0.95); }
}
const J1 = (): number => M.joint.shR[0] + 0.1;

/** Shortest turn towards a heading, limited by a rate. */
export function turnTowards(hd: number, want: number, rate: number, dt: number): number { return hd + clamp(wrapAngle(want - hd), -rate * dt, rate * dt); }
