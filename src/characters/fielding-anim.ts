// Everyone who is not batting or bowling at this moment: walking, jogging and sprinting; the ready crouch; gathering,
// diving, sliding, catching and throwing; the wicketkeeper; the umpires' signals; batters running between the wickets;
// appeals, applause, celebration and dejection.
//
// Each action says what the trunk, hands and feet should be doing at a moment; motion-body.ts gives it weight. Places
// are written in the person's own frame: metres forward, to the left and up, for a person of ordinary size.
import { TAU, clamp, clamp01, lerp, smooth, wrapAngle } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { EASY, curve, ease1, hash, motionOf, overlay, pathOf, poise, wander } from './motion-body.ts';
import type { Motion, Playing, Stance } from './motion-body.ts';
import { clipAt, makeMoment } from './recorded.ts';
import type { ClipName, Moment } from './recorded.ts';
import { FARM, PALM, UARM, aimKnee, SLANT } from './skeleton.ts';
import type { BodyPose, Rig } from './skeleton.ts';

export { strideLength } from './motion-body.ts';

export type Action =
  | 'idle' | 'ready' | 'move' | 'gather' | 'slide' | 'dive' | 'catch' | 'throw' | 'flick' | 'appeal' | 'celebrate' | 'clap' | 'despair' | 'point' | 'crouch' | 'take' | 'stump'
  | 'signal' | 'watch' | 'lean' | 'run' | 'ground' | 'diveIn' | 'raise' | 'sip' | 'getup' | 'wave' | 'hail' | 'chat' | 'gloves';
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
/** moments of recordings, and how they are played */ const O = makeMoment(), O2 = makeMoment(), how: Playing = { name: 'throwA', t: 0, mirror: false, goes: false, turn: 0, but: 0, aim: NaN };
const playing = (name: ClipName, t: number, mirror = false, goes = false, turn = 0, but = 0, aim = NaN): Playing => { how.name = name; how.t = t; how.mirror = mirror; how.goes = goes; how.turn = turn; how.but = but; how.aim = aim; return how; };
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
/** The ball in the person's own frame until it is in his hands at time `at`; from then on it goes along with him. */
function toBall(z: number, at: number): Vec3 {
  const g = M.mark;
  if (m.t <= at || M.fresh) {
    local(m.tx, m.ty, z, _t);
    // (one that flies off somewhere else when he is already going down for it he does not chase with his arms: he grabs where it should have been)
    if (M.fresh || M.memo === 0 || m.t < at - 0.35 || Math.hypot(_t[0] - g[0], _t[1] - g[1], _t[2] - g[2]) < 0.7) { g[0] = _t[0]; g[1] = _t[1]; g[2] = _t[2]; }
  }
  _c[0] = g[0]; _c[1] = g[1]; _c[2] = g[2]; return _c;
}
/** Where the body goes for a ball whose place in his own frame is `g`: there as soon as he sets out for it, and after it at its own pace. */
function follow(g: Vec3): Vec3 { const l = M.lag, k = M.fresh || M.memo === 0 ? 1 : 1 - Math.exp(-M.dt / 0.07), most = k === 1 ? 1 : Math.min(1, (6 * M.dt) / (k * Math.hypot(g[0] - l[0], g[1] - l[1], g[2] - l[2]) + 1e-6)); for (let i = 0; i < 3; i++) l[i] += (g[i] - l[i]) * k * most; return l; }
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
    case 'ground': case 'run': case 'raise': case 'gloves': batsman(); break;
    case 'point': {
      upright(9);
      const i = m.side > 0 ? 1 : 0, k = hold(m.t, 0.25, 1.05, 1.4);
      aim(i, k, 1, -m.side * 0.35, 0.08, 0.97, 0, -m.side * 0.4, -1, 0.7); palm(i, k, 1, -m.side * 0.35, 0.05, 0, m.side * 0.3, -1);
      break;
    }
    case 'wave': waving(); break;
    case 'hail': hailing(); break;
    case 'chat': chatting(); break;
    case 'sip': {
      upright(9);
      const k = hold(m.t, 0.4, 1.5, 2);
      arm(1, k, 0.2, -0.05, 1.56, 0.3, -1, -0.5, 0.75); P.headPitch = -0.3 * k;
      break;
    }
    default: if (m.role === 'batter') batsman(); else { upright(9); waiting(); if (M.hands <= 0) habits(M.calm * (m.act === 'move' ? smooth(0.7, 1.5, m.t) : 1)); } // (nobody who has just set off touches his cap)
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

/** What somebody does while he has nothing to do, and which of them: he stays with it for a few seconds and goes over to the next. */
const idling = (a: Action): boolean => a === 'idle' || a === 'move' || a === 'point' || a === 'sip' || a === 'signal' || a === 'raise' || a === 'clap' || a === 'lean' || a === 'wave' || a === 'hail' || a === 'chat' || a === 'gloves';
/** Nobody stands like a post: he sways and turns a little all the time, as a recorded man does. */
function alive(k: number): void {
  const s = m.seed, L = 6.6, W = M.want, y = s > 0.5 ? -1 : 1;
  clipAt(O, 'idleA', Math.abs((((time * (0.8 + 0.3 * s) + s * 40) % (2 * L)) + 2 * L) % (2 * L) - L) + 0.3, s > 0.5);
  W.side += 0.45 * (O.py - y * 0.015) * k; W.hipYaw += 0.6 * (O.hipYaw - y * 0.1) * k; W.chestYaw += (0.5 * O.chestYaw + 0.08 * wander(time * 0.4, s, 3)) * k; W.hipLean += 0.35 * (O.hipLean - 0.05) * k; W.chestLean += (0.03 * hash(s * 19) + 0.6 * (O.chestLean - 0.07)) * k;
}
/** Walking, running or standing with nothing else to do. */
function upright(w: number, low = 0, hip = 0, chest = 0): void {
  const rest = M.calm, s = m.seed, b = breathing(), deep = lerp(0.008, 0.045, M.puff), easy = idling(m.act) ? rest * (m.role === 'umpire' ? 0.45 : 1) : 0;
  shape(low + 0.006 * rest, hip + 0.01, chest + 0.025 + b * deep);
  const legs = stand(0.1 + 0.035 * s, 0.05 * (hash(s * 7 + 1) - 0.5) * rest, 0.16 + 0.14 * hash(s * 5 + 2)); legs.free = -1;
  if (easy > 0) {
    // the weight is on one leg, that hip out and up, the other leg loose with its foot a little ahead; after a while it goes over to the other
    const span = 5 + 6 * hash(s * 43), u = time / span + s * 17, n = Math.floor(u), e = smooth(0, 1.15 / span, u - n), side = (k: number): number => { const h = hash(k * 1.73 + s * 61); return h < 0.44 ? 1 : h < 0.88 ? -1 : 0.12; }, now = side(n), over = lerp(side(n - 1), now, e) * easy, loose = hash(n * 2.9 + s * 23), W = M.want;
    M.want.side += 0.058 * over; W.hipBend += 0.135 * over; W.chestBend -= 0.15 * over; W.low += 0.012 * Math.abs(over); W.hipYaw += 0.1 * over; W.chestYaw -= 0.09 * over;
    alive(easy); if (m.role === 'fielder' || m.role === 'keeper') limber(easy * M.calm, legs);
    legs.width = lerp(legs.width, 0.105 + 0.05 * loose, easy); legs.stagger -= 0.055 * over * (0.5 + loose); legs.out = lerp(legs.out, 0.24 + 0.16 * hash(s * 3), easy);
    // now and then only the toes of that foot are down
    if (easy > 0.8 && e >= 1 && loose > 0.62 && Math.abs(now) > 0.5) { legs.free = now > 0 ? 1 : 0; legs.lift = 0.3 * (loose - 0.3); }
  }
  M.stride(m, legs);
  M.body(P, m, easy > 0.5 && w < 12 ? Math.min(w, 7) : w); legs.free = -1;
  P.pz += b * 0.0025 * m.scale;
  M.swingArms(P, m);
  if (easy > 0) for (const i of [0, 1] as const) M.carried(P, m, i, 0.55 * easy, O.arms[i], 0.25);
  if (easy > 0.5) glance(easy); else look();
}
/** The captain moves a man: a straight arm swept across twice towards where he wants him. */
function waving(): void {
  upright(9);
  const t = m.t, i: 0 | 1 = m.side > 0 ? 1 : 0, s = i ? -1 : 1, k = hold(t, 0.35, 1.65, 2.1), a = Math.atan2(m.ty - m.y, m.tx - m.x) - Math.atan2(m.ly - m.y, m.lx - m.x), way = Math.sin(a) > 0 ? 1 : -1, x = Math.cos(Math.max(0, t - 0.25) * 5.2), y = -way * 0.5 * x + s * 0.12;
  P.chestYaw += 0.16 * y * k; M.measure(P, m.scale);
  aim(i, k, 1, y, 0.24 + 0.1 * (1 - x * x), 0.9, -0.1, s * 0.5, -1, -0.15); palm(i, k, 0.8, y + way * 0.35, 0.3, 0.1, way, 0.1);
  const o = (1 - i) as 0 | 1, J = M.joint, H = o ? J.hipR : J.hipL, q = o ? -1 : 1; arm(o, k * 0.9, H[0] - 0.015, H[1] + q * 0.105, H[2] + 0.075, -0.5, q, 0.05, 0.25); palm(o, k * 0.9, 0.72, -q * 0.25, -0.5, 0.05, -q, 0.1);
  look(9);
}
/** Seen you: an arm up, an open hand or a thumb. */
function hailing(): void {
  upright(9);
  const t = m.t, i: 0 | 1 = m.side > 0 ? 1 : 0, s = i ? -1 : 1, k = hold(t, 0.3, 0.85, 1.3), S = i ? M.joint.shR : M.joint.shL, thumb = hash(m.seed * 29 + M.serial) > 0.5;
  arm(i, k, S[0] + (thumb ? 0.3 : 0.16), S[1] + s * (thumb ? 0.14 : 0.2), S[2] + (thumb ? 0.1 : 0.4), -0.3, s, -0.6, thumb ? 0.9 : -0.1);
  if (thumb) palm(i, k, 0.5, -s * 0.85, 0.05, -0.2, -s * 0.2, -0.9); else palm(i, k, 0.05, -s * 0.05, 1, 1, 0, 0);
  look(9);
}
/** A word with the man beside him: a hand that talks along, a nod, the other on his hip. */
function chatting(): void {
  const t = m.t, s0 = m.seed, k = hold(t, 0.4, 2.3, 2.9), i: 0 | 1 = hash(s0 * 41 + M.serial) > 0.5 ? 1 : 0, s = i ? -1 : 1, J = M.joint;
  upright(9);
  const beat = Math.sin(t * 5.1 + s0 * 6) * 0.5 + Math.sin(t * 8.3) * 0.3, open = Math.sin(t * 2.3 + s0 * 3), S = i ? J.shR : J.shL;
  arm(i, k, S[0] + 0.27 + 0.04 * open, S[1] + s * (0.02 + 0.07 * open), S[2] - 0.3 + 0.055 * beat, -0.6, s * 0.7, -0.6, 0.02); palm(i, k, 0.8, s * 0.3 * open, 0.25 + 0.3 * beat, 0.1, -s * 0.7, 0.6);
  const o = (1 - i) as 0 | 1, H = o ? J.hipR : J.hipL, q = o ? -1 : 1; if (hash(s0 * 17) > 0.4) { arm(o, k, H[0] - 0.015, H[1] + q * 0.105, H[2] + 0.075, -0.5, q, 0.05, 0.25); palm(o, k, 0.72, -q * 0.25, -0.5, 0.05, -q, 0.1); }
  look(8); P.headPitch += 0.07 * k * Math.max(0, Math.sin(t * 4.4)); P.lz -= 0.35 * k * Math.max(0, Math.sin(t * 4.4));
}
function look(w = 11): void { M.sees(m.lx, m.ly); M.watch(P, m, m.lx, m.ly, m.lz, w); }
/** Eyes that wander while there is nothing to watch: to a mate, over the crowd, down at the grass, and back. */
function glance(w: number): void {
  M.sees(m.lx, m.ly);
  const s = m.seed, span = 2.4 + 2.4 * hash(s * 71), u = time / span + s * 29, n = Math.floor(u), h = hash(n * 3.1 + s * 37), away = w * smooth(1.6, 2.4, M.settled);
  if (h < 0.42 || away < 0.02) { M.watch(P, m, m.lx, m.ly, m.lz, 8); return; }
  const yaw = Math.atan2(m.ly - m.y, m.lx - m.x), k = (h - 0.42) / 0.58, turn = (hash(n * 5.7 + s) > 0.5 ? 1 : -1) * lerp(0.35, 1.05, hash(n * 7.3 + s * 3)) * away, d = k < 0.5 ? 22 : k < 0.8 ? 2.6 : 60, a = yaw + turn;
  M.watch(P, m, m.x + Math.cos(a) * d, m.y + Math.sin(a) * d, k < 0.5 ? 1.5 : k < 0.8 ? 0 : 9, 8);
}

// ---- standing about ------------------------------------------------------------------------------------------------

type Habit = 'hang' | 'hips' | 'folded' | 'behind' | 'onehip' | 'knees' | 'cap' | 'brow' | 'loosen' | 'polish' | 'rub' | 'front' | 'shade' | 'wipe' | 'collar' | 'twist' | 'stretch' | 'bounce' | 'rally';
const FIELD: readonly Habit[] = ['hips', 'hang', 'folded', 'cap', 'behind', 'onehip', 'brow', 'loosen', 'rub', 'hang', 'shade', 'wipe', 'collar', 'twist', 'stretch', 'bounce', 'rally', 'wipe', 'bounce'], UMPIRE: readonly Habit[] = ['behind', 'front', 'behind', 'folded', 'hang', 'behind'], BOWLER: readonly Habit[] = ['polish', 'polish', 'hips', 'polish', 'onehip', 'brow'];

/** Which habit it is the turn of, which comes next, and how long he has been at this one, for how long. */
const _turn = { now: 'hang' as Habit, then: 'hang' as Habit, t: 0, span: 1 };
function turnOf(): typeof _turn {
  const s = m.seed, list = m.role === 'umpire' ? UMPIRE : m.role === 'bowler' ? BOWLER : FIELD, span = 5.5 + 5 * s, u = time / span + s * 13, n = Math.floor(u);
  const of = (i: number): Habit => (M.puff > 0.42 && m.role !== 'umpire' ? (hash(s * 91 + i) > 0.45 ? 'knees' : 'hips') : list[Math.floor(hash(s * 311 + i * 1.37) * list.length)]);
  _turn.now = of(n); _turn.then = of(n + 1); _turn.t = (u - n) * span; _turn.span = span;
  return _turn;
}
/** What each person does with idle hands, for a few seconds at a time. */
function habits(w: number): void {
  if (w <= 0) return;
  const { now, then, t, span } = turnOf(), next = smooth(span - 0.8, span, t);
  habit(now, w, t);
  if (next > 0 && then !== now) habit(then, w * next, t - span);
}
/** The habits that take the whole body: turning the trunk to and fro, stretching a side, a few small hops to keep the legs warm. */
function limber(w: number, legs: Stance): void {
  if (w <= 0) return;
  const { now, t } = turnOf(), W = M.want;
  if (now === 'twist') { const g = w * hold(t - 0.3, 0.6, 3.1, 3.9), a = Math.sin((t - 0.3) * 3.1); W.chestYaw += 0.62 * a * g; W.hipYaw += 0.16 * a * g; W.low += 0.02 * g; legs.width = lerp(legs.width, 0.17, g); }
  else if (now === 'stretch') { const g = w * hold(t - 0.3, 0.8, 2.6, 3.5), d = m.side; W.chestBend -= 0.44 * d * g; W.hipBend -= 0.14 * d * g; W.side += 0.05 * d * g; legs.width = lerp(legs.width, 0.19, g); }
  else if (now === 'bounce') { const g = w * hold(t - 0.3, 0.4, 2.0, 2.5), a = (t - 0.3) * 5.4; W.low += (0.03 + 0.028 * Math.sin(a * 2)) * g; W.side += 0.035 * Math.sin(a) * g; W.hipLean += 0.07 * g; legs.heel = Math.max(legs.heel, 0.2 * g); }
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
      case 'wipe': { const g = hold(t - 0.3, 0.4, 2.0, 2.6), x = 0.5 - 0.5 * Math.cos(Math.max(0, t - 0.5) * 6.2); if (g > 0) { arm(i, w * g, H[0] + 0.1, H[1] + s * 0.055, H[2] - 0.02 - 0.17 * x, -0.6, s, 0.1, 0.15); palm(i, w * g, 0.25, -s * 0.1, -0.95, -0.95, -s * 0.3, -0.1); } break; }
      case 'collar': { const g = hold(t - 0.4, 0.45, 1.5, 2.1), x = Math.sin(t * 8) * 0.012; if (main && g > 0) { arm(i, w * g, S[0] + 0.1, S[1] - s * 0.075, S[2] + 0.02 + x, 0.1, s, -0.7, 0.35); palm(i, w * g, -0.3, -s * 0.6, 0.6, -0.8, -s * 0.2, -0.3); } break; }
      case 'twist': { const g = hold(t - 0.3, 0.6, 3.1, 3.9); arm(i, w * g, S[0] * 0.4 + 0.24, s * 0.06, S[2] - 0.2, -0.1, s, -0.1, 0.3); palm(i, w * g, 0.1, -s, 0.05, -0.9, 0, -0.3); break; }
      case 'stretch': { const g = hold(t - 0.3, 0.8, 2.6, 3.5); if (g <= 0) break; if (main) { aim(i, w * g, 0.08, -s * 0.5, 1, 0.94, 0.1, s, 0.2, 0.1); } else { arm(i, w * g, H[0] - 0.015, H[1] + s * 0.105, H[2] + 0.075, -0.5, s, 0.05, 0.25); palm(i, w * g, 0.72, -s * 0.25, -0.5, 0.05, -s, 0.1); } break; }
      case 'bounce': { const g = hold(t - 0.3, 0.4, 2.0, 2.5), a = Math.sin((t - 0.3) * 5.4 + (i ? Math.PI : 0)); arm(i, w * g, S[0] + 0.2 + 0.05 * a, S[1] + s * 0.02, S[2] - 0.34 + 0.05 * a, -0.8, s * 0.5, -0.4, 0.45); break; }
      case 'rally': if (i === 0) clapping(w * hold(t - 0.3, 0.3, 1.5, 1.9), 0.08); break;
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
  const t = m.t, away = Math.hypot(m.x, m.y), s = m.seed;
  if (away < 19) {
    // bent over with his hands on his knees while the bowler runs; then down, thighs nearly level, hands together ahead of the knees, and still
    const begin = 1 + 0.6 * s, down = smooth(begin, begin + 0.85, t), first = smooth(0, 0.75, t), near = 1 - smooth(5, 9, away), rock = wander(time * 0.7, s, 4), rest = 0.86 + 0.02 * rock;
    clipAt(O, 'low', lerp(lerp(0.2, rest, first), 1.95 + 0.28 * rock, down), hash(s * 17) > 0.5);
    O.hipYaw *= 1 - 0.7 * down; O.chestYaw *= 1 - 0.8 * down; O.chestBend *= 1 - 0.8 * down; O.hipBend *= 1 - 0.6 * down;
    O.pz -= (0.03 + 0.05 * near + 0.03 * (hash(s * 5) - 0.5)) * down; O.px -= 0.03 * near * down; O.chestLean -= 0.05 * down;
    { const mid = (O.feet[0].y + O.feet[1].y) / 2; O.py = lerp(O.py, mid + 0.02 * rock, 0.85 * down); }
    M.play(P, m, O, playing('low', 1.95 + 0.28 * rock, hash(s * 17) > 0.5));
    onKnees(first * (1 - smooth(0, 0.45, down)));
    low(smooth(0.25, 1, down), 0.31, lerp(0.42, 0.33, near) + 0.05 * s, 0.05);
    look(); M.hands = down;
    return;
  }
  // Walking in with the bowler, loose at first and lower with every step; a small hop as the ball is let go, so that he
  // comes down on both feet, wide and springy, when it is hit. Out on the boundary it is all smaller.
  const deep = smooth(42, 60, away), h = hash(s * 23 + 3);
  if (M.memo === 0 && t > 2.26 + 0.2 * h && m.v < 0.3) M.memo = t;
  const at = M.memo > 0 ? t - M.memo : 0, hop = smooth(0.1, 0.34, at), come = smooth(0.2, 2.1, t), air = Math.sin(Math.PI * clamp01((at - 0.08) / 0.24)), give = Math.sin(Math.PI * clamp01((at - 0.27) / 0.4));
  const depth = lerp(1, 0.6, deep) * lerp(0.9, 1.12, s), set = lerp(lerp(0.08, 0.5, come), 1, hop) * depth;
  clipAt(O, 'readyB', 3 + 2.8 * Math.sin(time * 0.22 + s * 9), hash(s * 31) > 0.5);
  const wide = 0.24 + 0.05 * h, heel = 0.1 + 0.12 * hop, legs = stand(lerp(0.12, wide, Math.max(hop, come * 0.4)), 0.02 * (h - 0.5), 0.3, heel * hop);
  shape(); const T = M.want;
  T.low = 0.015 + (0.95 - O.pz + 0.05) * set - 0.06 * air + 0.06 * give * depth; T.hipLean = O.hipLean * set; T.chestLean = O.chestLean * set; T.hipYaw = O.hipYaw * set * 0.5; T.chestYaw = O.chestYaw * set * 0.5; T.hipBend = O.hipBend * set * 0.5; T.chestBend = O.chestBend * set * 0.5; T.back = (poise(T.hipLean, T.chestLean, T.low) - poise(0, 0, 0)) * 0.9; T.side = M.calm * hop * wander(time * 1.3, s, 4) * 0.02;
  if (at > 0 && at < 0.4) {
    // the split step: both feet leave the ground, one a moment after the other, and come down wide
    const u = (at - 0.06) / 0.25, lag = (h - 0.5) * 0.12;
    M.stride(m, legs, 3); M.step(m, 0, 1, u - Math.max(0, lag), 0, wide, 0.3, 0.05, heel); M.step(m, 1, 2, u - Math.max(0, -lag), 0, -wide, -0.3, 0.05, heel);
  } else M.stride(m, legs);
  M.body(P, m, 14, 0.72); M.swingArms(P, m, lerp(1, 0.6, come), lerp(1, 0.6, come));
  for (const i of [0, 1] as const) M.carried(P, m, i, smooth(1.1, 2.3, t) * lerp(0.95, 0.6, deep) * lerp(0.45, 1, hop), O.arms[i], 0.12);
  look();
}
/** Hands open in front, fingers down, waiting. */
function low(w: number, f: number, z: number, apart = 0.1): void {
  const x = M.joint.neck[0] + f;
  for (const i of [0, 1] as const) { const s = i ? -1 : 1; arm(i, w, x, s * apart, z, -0.35, s, -0.35, 0.1); palm(i, w, 0.55, -s * 0.3, -0.8, 0.8, -s * 0.35, 0.5); }
}

/** Off to a ball out of the crouch: for the first steps the hands stay together in front, ready for it, instead of swinging. */
function waiting(): void { const w = smooth(0, 0.55, M.hands); if (w > 0) { M.hands = Math.max(0, M.hands - M.dt / 0.5); low(w, 0.32, M.joint.neck[2] - 0.56, 0.07); } }

/** The keeper: right down on his haunches on the balls of his feet, gloves together on the turf between them. */
function crouch(): void {
  const t = m.t, s = m.seed, down = smooth(0.05, 1.25, t), set = smooth(0.7, 1.35, t), rock = wander(time * 0.8, s, 4);
  // sent off before anyone told him to get up: out of the squat into a run, low for the first steps
  if (M.memo === 0 && t > 1.3 && m.v > 0.3) M.memo = t;
  if (M.memo > 0) { const up = smooth(0, 0.7, t - M.memo); upright(11, lerp(0.3, 0.05, up), lerp(0.42, 0.12, up), lerp(0.3, 0.1, up)); return; }
  clipAt(O, 'squat', lerp(0.05, 1.6 + 0.05 * rock, down), true);
  O.hipYaw *= 0.4; O.hipBend *= 0.4; O.chestYaw *= 0.3; O.chestBend *= 0.3; O.chestLean -= 0.12 * set; O.hipYaw += 0.03 * rock;
  M.play(P, m, O, playing('squat', 1.6, true));
  // forearms on the thighs first, then the gloves go down in front
  const J = M.joint;
  for (const i of [0, 1] as const) { const g = i ? -1 : 1; arm(i, smooth(0.1, 0.8, t), lerp(J.neck[0] + 0.16, J.neck[0] + 0.1, set), g * lerp(0.12, 0.055, set), lerp(0.62, 0.13, set), -0.2, g, -0.15, 0.12); palm(i, set, 0.45, 0, -0.9, 0.9, -g * 0.12, 0.42); }
  look();
}

// ---- hands to the ball ---------------------------------------------------------------------------------------------

/** The gloves go to (tx, ty, tz) at t = 0: rising with the bounce, giving with the ball, then up. Stumping: straight across to the bails. */
function take(): void {
  const t = m.t, stump = m.act === 'stump', goal = toBall(clamp(m.tz, 0.05, 2.5), stump ? 9 : 0), gl = clamp(goal[1], -1.1, 1.1), gz = goal[2];
  // someone still on the way past the ball takes it beside him, not through his own back
  const gf = clamp(goal[0], 0.32 - 0.5 * Math.abs(gl), 1.1);
  if (stump) {
    // the gloves go straight from the ball to the bails, at once; the trunk and a step follow them, they go on through, and then up goes the ball
    const w = smooth(-0.05, 0.085, t), on = smooth(0.05, 0.2, t), after = smooth(0.24, 0.58, t), lead = smooth(-0.02, 0.17, t) * (1 - after), far = clamp((gf - 0.5) / 0.5, 0, 1), sl = clamp(gl, -1, 1), main: 0 | 1 = m.side > 0 ? 1 : 0, fwd: 0 | 1 = Math.abs(sl) > 0.12 ? (sl > 0 ? 0 : 1) : main;
    shape(lerp(0.12, 0.05, after) + 0.1 * lead, 0.12 * (1 - after) + (0.2 + 0.2 * far) * lead, 0.12 * (1 - after) + (0.1 + 0.16 * far) * lead - 0.08 * after, 0.12 * sl * lead, 0.32 * sl * lead + (main ? 0.16 : -0.16) * far * lead, -0.1 * sl * lead, -0.24 * sl * lead);
    M.want.back = (poise(M.want.hipLean, M.want.chestLean, M.want.low) - poise(0, 0, 0)) * 0.5 * (1 - 0.7 * far) - 0.16 * far * lead; M.want.side += 0.14 * sl * lead;
    M.stride(m, stand(0.2, 0, 0.3, 0.12 * lead), t < 0.62 && far > 0.05 ? fwd + 1 : 0);
    if (t < 0.62 && far > 0.05) M.step(m, fwd, 1, (t - 0.01) / 0.2, 0.12 + 0.34 * far, (fwd ? -0.17 : 0.17) + 0.2 * sl, fwd ? -0.2 : 0.2, 0.07);
    M.body(P, m, 22, 0.8); M.swingArms(P, m);
    const J = M.joint;
    for (const i of [0, 1] as const) {
      const g = i ? -1 : 1, S = i ? J.shR : J.shL, lift = i === main ? after : 0;
      arm(i, i === main ? 1 : 1 - after, lerp(lerp(0.32, gf, w) + 0.2 * on, S[0] + 0.22, lift), lerp(lerp(0, gl, w) * (1 + 0.12 * on) + g * 0.055, S[1] + g * 0.03, lift), lerp(lerp(0.72, gz, w) + 0.07 * on, S[2] + 0.5, lift), -0.3, g, lerp(-0.4, -0.2, lift), 0.35); palm(i, 1 - 0.6 * after, 0.6, 0, lerp(-0.8, 0.9, lift), 0.6, -g * 0.5, 0.4);
    }
    P.stretch = 0.45 * (1 - after); if (t < 0.32) M.watch(P, m, m.tx, m.ty, m.tz, 20); else look();
    return;
  }
  const up = smooth(-0.62, -0.08, t), over = smooth(1.05, 1.3, gz), done = smooth(lerp(0.3, 0.16, over), lerp(0.85, 0.62, over), t), give = smooth(-0.01, 0.2, t), side = clamp(gl, -0.7, 0.7), tall = smooth(1.35, 1.8, gz) * up;
  // he comes up out of his crouch only as far and as fast as the ball does
  clipAt(O, 'squat', lerp(lerp(1.7, lerp(1.86, 2.5, smooth(0.2, 1.15, gz)), up), 2.6, done), true);
  const w0 = (1 - 0.9 * done) * (1 - 0.75 * tall); O.hipYaw *= 0.3; O.chestYaw *= 0.3; O.hipBend *= 0.3; O.chestBend *= 0.3;
  shape(); { const T = M.want; T.low = Math.max(0, 0.95 - O.pz) * w0; T.hipLean = O.hipLean * w0; T.chestLean = O.chestLean * w0; T.hipYaw = O.hipYaw * w0; T.chestYaw = side * 0.3 * up * (1 - done); T.hipBend = -side * 0.24 * up * (1 - done); T.chestBend = -side * 0.32 * up * (1 - done); T.side = side * 0.26 * up * (1 - done); T.back = (poise(T.hipLean, T.chestLean, T.low) - poise(0, 0, 0)) * 0.9; }
  // on the move, and until he has come up from it, nobody can fold right up with a foot left behind: the hips stay above the knees and he bends further from them
  const run = (M.memo = Math.max(M.memo, smooth(0.7, 1.9, m.v)));
  { const T = M.want, over = Math.max(0, T.low - 0.31) * run; T.low -= over; T.hipLean += (1.5 * over + 0.3 * smooth(0.75, 0.2, gz) * up * (1 - done)) * (over > 0 ? 1 : 0); T.chestLean += 1.1 * over;
    // (to one at the thigh or higher his arms are long enough: he stays over his feet)
    const easy = 1 - 0.5 * run * smooth(0.3, 0.8, gz) * (1 - over * 0.5); T.hipLean *= easy; T.chestLean *= easy; }
  M.stride(m, stand(lerp(lerp(0.27, 0.16, run), 0.15, done), 0, 0.42, 0.45 * (1 - smooth(-0.5, -0.2, t)) + (0.15 + 0.5 * tall) * (1 - done))); M.body(P, m, 17, 0.84); M.swingArms(P, m);
  const J = M.joint, w = smooth(-0.42, -0.05, t);
  // before the ball the gloves wait in front of the body and rise with it; after it they come back beside the hip, then to the chest
  const f0 = J.neck[0] + 0.14, z0 = lerp(Math.max(0.16, J.pelvis[2] - 0.32), gz * 0.7 + 0.1, w), f = lerp(lerp(f0, gf, w), lerp(gf - 0.17, 0.27, done), give), l = lerp(lerp(gl * 0.4, gl, w), lerp(gl * 0.8, 0, done), give), z = lerp(lerp(z0, gz, w), lerp(Math.max(gz - 0.06 - 0.1 * over, 0.42 * run), 1.1, done), give);
  for (const i of [0, 1] as const) { const g = i ? -1 : 1; arm(i, 1, f, l + g * 0.052, z, -0.35, g, -0.45, 0.2 + 0.35 * give); palm(i, 1, 0.3 + 0.2 * done, 0, lerp(-0.95, 0.95, Math.max(over, done)), 0.95, -g * lerp(0.2, 0.75, done), 0.25); }
  P.stretch = lerp(0.5, 0.16, run) * smooth(-0.3, -0.1, t) * (1 - done);
  if (t < 0.3) M.watch(P, m, lerp(m.lx, m.tx, w), lerp(m.ly, m.ty, w), lerp(m.lz, m.tz, w), 22); else look();
}

/** The ways of catching, by where the ball is: over the head, beside it, at the chest, and low from a crouch; below zero on the run. */
const HIGH = 1, WIDE = 2, CHEST = 3, LOW = 4;
/** Seconds into the recordings at which the ball reaches the hands. */
const TAKEN = [0, 0.61, 0.57, 0.46, 1.95];
/** How fast the ball takes a man who has caught it over his head back with it, m/s. */
export function giveWay(who: Mover): number { return who.act === 'catch' && who.t > 0 && Math.floor(motionOf(who).memo) === HIGH ? 0.62 * hold(who.t, 0.16, 0.34, 0.6) : 0; }
/** A catch at t = 0: over the head with the hands turned back, at the chest, or low with the fingers down. The hands give with the ball. */
function catching(): void {
  const t = m.t, g = toBall(clamp(m.tz, 0.05, 2.7), 0), b = follow(g), bl = clamp(b[1], -0.8, 0.8), bz = b[2], gf = clamp(g[0], -0.3, 0.75), gl = clamp(g[1], -0.8, 0.8), gz = g[2], high = smooth(1.3, 1.55, gz);
  // (how, and with which side leading, is settled when he starts)
  if (M.memo === 0) M.memo = ((gz > 1.45 ? (Math.abs(gl) > 0.22 && gz < 2 ? WIDE : HIGH) : gz > 0.82 ? CHEST : LOW) + (gl > 0 ? 0.5 : 0)) * (m.v > 1.3 ? -1 : 1);
  const kind = Math.floor(Math.abs(M.memo)), left = Math.abs(M.memo) > kind, run = M.memo < 0, w = smooth(-0.24, -0.03, t), side = kind === WIDE ? 0 : bl * smooth(-0.26, 0, t) * (1 - smooth(0.2, 0.65, t)), back = smooth(0.12, 0.62, t);
  // a leap for one that would go over him
  const h0 = clamp((bz - 2.18) * 0.95, 0, 0.4), T0 = Math.sqrt(h0 / 4.9) || 1, u = (t + 0.02) / T0, air = h0 > 0.01 && Math.abs(u) < 1 ? h0 * (1 - u * u) : 0, tip = (run ? 0.4 : 1) * smooth(1.85, 2.1, bz) * smooth(-0.24, -0.06, t) * (1 - smooth(0.1, 0.35, t));
  if (run) {
    const n = kind === LOW ? 'pick' : kind === CHEST ? 'catchRun' : 'catchHigh', c = kind === LOW ? 0.57 + t * 0.9 : kind === CHEST ? 0.46 + t : 0.6 + 0.24 * (1 - Math.exp(-(t + 0.35) * 3)) - 0.16;
    clipAt(O, n, Math.max(0.05, c), kind === LOW && m.side > 0);
    const q = smooth(-0.32, -0.05, t) * (1 - back), deep = kind === LOW ? 0.85 - 0.5 * smooth(0.2, 0.8, bz) : kind === CHEST ? 0.7 : 0.5;
    O.pz = Math.max(kind === LOW ? 0.62 : 0, lerp(0.95, O.pz, deep)); O.hipLean *= kind === LOW ? deep + 0.2 * q : deep; O.chestLean *= deep; O.chestBend = lerp(O.chestBend, 0, 0.6) - side * 0.5;
    onTheMove(O, q, 0, 20, stand(0.13), 0);
  } else if (kind === LOW) {
    // from the crouch: the weight goes to that side, hands and head together; then up with it
    const c = lerp(lerp(1.35, 1.95, smooth(-0.3, 0, t)), 0.45, smooth(0.16, 0.7, t));
    clipAt(O, 'low', c, left); O.hipYaw *= 0.3; O.chestYaw *= 0.3; O.chestBend = O.hipBend = 0; O.pz -= 0.14 * (1 - smooth(0.1, 0.6, bz)) * w * (1 - back);
    O.py = lerp(O.py, (O.feet[0].y + O.feet[1].y) / 2, 0.8) + side * 0.42; O.hipYaw += side * 0.35; O.chestYaw += side * 0.4; O.hipBend -= side * 0.12; O.chestBend -= side * 0.55; O.chestLean += 0.22 * (1 - smooth(0.15, 0.6, bz)) * w * (1 - back);
    M.play(P, m, O, playing('low', 1.95, left));
  } else {
    const n = kind === HIGH ? 'catchHigh' : kind === WIDE ? 'catchSide' : 'catchLow', c = TAKEN[kind] + (t < 0 ? t * 1.15 : kind === HIGH ? 0.44 * (1 - Math.exp(-t * 2.2)) : 0.42 * (1 - Math.exp(-t * 2.6)));
    clipAt(O, n, Math.max(0, c), kind === WIDE && left);
    if (kind === CHEST) { O.py += side * 0.4; O.chestBend -= side * 0.4; O.hipYaw += side * 0.3; O.chestYaw += side * 0.2; }
    if (h0 > 0) { const dip = Math.sin(Math.PI * clamp01((t + T0 + 0.3) / 0.34)) + 0.8 * Math.sin(Math.PI * clamp01((t - T0 + 0.05) / 0.32)); O.pz -= 0.15 * dip; O.chestLean += 0.15 * dip; }
    M.play(P, m, O, playing(n, c, kind === WIDE && left, kind === HIGH));
  }
  if (tip > 0) for (const F of P.feet) F.pitch = Math.max(F.pitch, 0.62 * tip);
  if (air > 0 || tip > 0) { P.pz += (air + 0.09 * tip) * m.scale; if (air > 0) for (const i of [0, 1] as const) { const F = P.feet[i]; F.z += air * m.scale * (i ? 1 : 0.8); F.pitch = Math.max(F.pitch, 0.8 * Math.sqrt(air / h0)); F.planted = false; } M.measure(P, m.scale); }
  // late, both hands together to the ball; what the recorded arms do afterwards takes it in to the chest
  const J = M.joint, reach = smooth(-0.32, -0.12, t), give = smooth(0, 0.2, t), done = smooth(0.18, 0.55, t), f = lerp(lerp(J.neck[0] + 0.28, gf, w), lerp(gf - 0.1, J.chest[0] + 0.24, done), give), l = lerp(gl * w, lerp(gl * 0.85, J.neck[1], done), give), z = lerp(lerp(Math.min(1.1, J.neck[2] - 0.2), gz, w), lerp(gz - lerp(0.1, 0.22, high), J.chest[2] - 0.06, done), give);
  for (const i of [0, 1] as const) {
    const s = i ? -1 : 1;
    arm(i, Math.max(reach, w), f - 0.01, l + s * 0.045, z, -0.25, s, lerp(-0.6, -0.15, high), 0.15 + 0.5 * smooth(-0.02, 0.06, t));
    // fingers up and palms to the sky over the head; a cup with the fingers down below the waist
    palm(i, Math.max(reach, w), lerp(0.4, -0.35, high) + 0.2 * done, -s * 0.15, lerp(lerp(0.75, -0.8, smooth(0.95, 1.15, 1.95 - gz)), 0.75, Math.max(high, done)), lerp(0.75, 0.55, high), -s * lerp(0.35, 0.7, done), lerp(0.5, 0.85, high) * (1 - done));
  }
  // (on the run the leg behind him holds the hips back: he reaches with the arms)
  P.stretch = (run ? 0.12 : 0.4) * w * (1 - done);
  // he watches it all the way: the ball in the air, and only at the last his hands
  if (t < 0.25) { const e = smooth(-0.34, -0.06, t); M.watch(P, m, lerp(m.lx, m.tx, e), lerp(m.ly, m.ty, e), lerp(m.lz, m.tz, e), 20); } else look();
}

/** The ball on the ground, reached at t = 0.22: on the run outside the throwing-side foot with one hand, or with two in front, square to it and down on his haunches, or with a knee down behind it.
 *  Someone who is there early (t below 0) waits for it half way down. */
function gather(): void {
  const t = m.t, g = toBall(0.055, 0.22), s = m.side, main: 0 | 1 = s > 0 ? 1 : 0, off = (1 - main) as 0 | 1;
  // (straight out of something else, say a dropped catch, with the ball already there, he goes down over his own steps as well)
  if (M.memo === 0) { const h = hash(M.serial * 0.37 + m.seed * 53); M.memo = m.v > (t > -0.1 ? 0.3 : 1.3) ? (m.v > 4.4 || h > 0.4 ? 1 : 4) : h > 0.62 ? 2 : 3; }
  const run = M.memo === 1 || M.memo === 4, single = M.memo === 1;
  if (M.memo === 2) { barrier(); return; }
  const near = 1 - smooth(1.0, 1.6, Math.hypot(g[0], g[1])), gf = lerp(0.45, clamp(g[0], 0.05, 0.7), near), gl = lerp(-0.12 * s, clamp(g[1], -0.55, 0.55), near), rise = smooth(0.25, 0.6, t);
  // down to it, and up again a little slower
  const c = t < 0.22 ? 0.6 + (t - 0.22) * (run ? 1 : 0.9) : 0.6 + 0.27 * (1 - Math.exp(-(t - 0.22) * 4.4));
  if (run) {
    // he comes to the ball with the foot of the throwing side beside it
    if (t < 0.2) { const left = 0.22 - t, due = M.phase + M.pace * left - (main ? 0.62 : 0.12), k = due - Math.round(due), q = single ? k : k - 0.5 * Math.round(2 * k); M.catchUp = clamp(-q / Math.max(0.12, left), -0.3, 0.35); }
    clipAt(O, 'pick', Math.max(0.08, c), s > 0);
    const w = smooth(-0.34, 0.08, t) * (1 - smooth(0.42, 0.8, t));
    // (over a leg that swings through, the hips cannot go as low as over two that stand: he bends further instead)
    O.hipLean += 0.34 * w; O.chestLean -= 0.02 * w;
    O.pz = Math.max(0.61, lerp(0.93, O.pz, lerp(0.8, 0.68, smooth(3, 5.5, m.v))));
    onTheMove(O, w, 0, 20, stand(0.13), smooth(-0.3, 0, t) * (1 - smooth(0.5, 0.85, t)));
  } else {
    // waiting he is half way down; the rest of the way goes with the ball
    clipAt(O, 'pick', t < 0 ? lerp(0.45, 0.515, smooth(-0.5, 0, t)) : t < 0.22 ? lerp(0.515, 0.6, smooth(0, 0.22, t) * 0.5 + (t / 0.22) * 0.5) : c, s > 0);
    O.feet[0].y += 0.06; O.feet[1].y -= 0.06; 
    M.play(P, m, O, playing('pick', c, s > 0));
  }
  // the hand to the ball, the other one with it or out for balance; then up into the throwing position
  const w = smooth(run ? -0.12 : -0.2, 0.17, t), k = w * (1 - smooth(0.3, 0.5, t)), z = lerp(lerp(run ? 0.4 : 0.22, 0.07, smooth(-0.1, 0.17, t)), 0.5, rise);
  arm(main, k, gf, gl - s * (single ? 0 : 0.035), z, -0.55, -s * 0.8, 0.25, 0.12 + 0.6 * smooth(0.2, 0.27, t)); palm(main, k, 0.35, s * 0.15, -0.92, 0.92, s * 0.25, 0.32);
  if (!single) { const b = w * (1 - 0.6 * smooth(0.3, 0.55, t)); arm(off, b, gf, gl + s * 0.05, z, -0.5, s * 0.8, 0.25, 0.15); palm(off, b, 0.35, -s * 0.15, -0.92, 0.92, -s * 0.25, 0.32); }
  P.arms[main].grip = 0.12 + 0.6 * smooth(0.2, 0.27, t); P.stretch = (run ? 0.1 : 0.25) * k;
  if (t < 0.3) M.watch(P, m, m.tx, m.ty, 0.05, 20); else look();
}
/** The long barrier: the knee of the throwing side goes down behind the ball beside the other heel, both hands in front of them. */
function barrier(): void {
  const t = m.t, g = toBall(0.055, 0.22), s = m.side, main: 0 | 1 = s > 0 ? 1 : 0, off = (1 - main) as 0 | 1, rise = smooth(0.3, 0.66, t), k = smooth(-0.32, 0.12, t) * (1 - rise), on = t < -0.34 || rise >= 1;
  shape(0.5 * k, 0.45 * k, 0.6 * k, -s * 0.75 * k, 0.45 * s * k, 0, 0); M.want.back = -0.05 * k;
  M.stride(m, stand(lerp(0.13, 0.2, k), 0, 0.28), on ? 0 : 3);
  if (!on) { M.step(m, off, 1, (t + 0.34) / 0.24, 0.13, s * 0.15, -s * 0.2, 0.05); M.step(m, main, 2, (t + 0.22) / 0.28, -0.16, -s * 0.4, -s * 1.15, 0.04, 1.1 * (1 - smooth(0.36, 0.55, t))); }
  M.body(P, m, 17, 0.92); M.swingArms(P, m);
  // the shin lies across the line of the ball, the knee by the other heel
  { const q = smooth(0.2, 0.8, k), c = Math.cos(M.yaw), n = Math.sin(M.yaw), kf = lerp(1, 0.62, q), kl = s * lerp(-0.15, 0.62, q); aimKnee(P.feet[main], c * kf - n * kl, n * kf + c * kl, lerp(0.05, -0.55, q)); aimKnee(P.feet[off], c * 0.95 + n * s * 0.12 * q, n * 0.95 - c * s * 0.12 * q, 0.25); }
  const w = smooth(-0.35, 0.05, t), f = lerp(clamp(g[0], 0.2, 0.55), 0.22, rise), l = lerp(clamp(g[1], -0.3, 0.3), -s * 0.1, rise), z = lerp(lerp(0.35, 0.07, smooth(-0.25, 0.1, t)), 1.05, rise);
  arm(main, w, f, l - s * 0.035, z, -0.5, -s, 0.2, 0.12 + 0.6 * smooth(0.2, 0.27, t)); palm(main, w * (1 - 0.6 * rise), 0.35, s * 0.15, -0.92, 0.92, s * 0.25, 0.32);
  arm(off, w * (1 - 0.35 * rise), f, l + s * 0.05, z, -0.5, s, 0.2, 0.2); palm(off, w * (1 - rise), 0.35, -s * 0.15, -0.92, 0.92, -s * 0.25, 0.32);
  P.stretch = 0.25 * k;
  if (t < 0.3) M.watch(P, m, m.tx, m.ty, 0.05, 20); else look();
}

/** Sliding stop, the ball at t = 0.3: down on the hip and folded shin of the throwing side, the other leg long in front, the ball picked up beside the hip, then up over the front foot by the pace that is left. */
function slide(): void {
  const t = m.t, s = m.side, main: 0 | 1 = s > 0 ? 1 : 0, off = (1 - main) as 0 | 1, k = smooth(0, 0.24, t), up = smooth(0.56, 0.96, t), d = k * (1 - up), g = toBall(0.06, 0.3), rock = Math.sin(Math.PI * smooth(0.5, 0.98, t));
  if (t > 1) { upright(12); return; }
  const w = M.want;
  shape(0, 0, 0);
  // leaning back over the folded leg as he goes down, forward over the front foot as he comes up
  w.low = 0.8 * smooth(0, 0.22, t) * (1 - smooth(0.52, 0.96, t)); w.back = -0.14 * k * (1 - up) + 0.12 * rock; w.hipLean = -0.34 * d + 0.62 * rock; w.chestLean = 0.36 * d + 0.3 * smooth(0.16, 0.3, t) * d + 0.12 * rock; w.hipBend = s * 0.34 * d; w.chestBend = s * 0.1 * d; w.hipYaw = -s * 0.42 * d; w.chestYaw = -s * 0.2 * smooth(0.12, 0.3, t) * d;
  M.stride(m, stand(0.13), up < 1 ? 3 : 0);
  // the front leg goes out long with the heel down; as he rises the foot stays and takes the weight
  if (t < 0.56) M.carry(m, off, 0.72, s * 0.12, 0.012, s * 0.15, -0.42, 0.42, 0.22); else if (up < 1) M.step(m, off, 1, (t - 0.54) / 0.05, 0.4, s * 0.12, s * 0.12, 0.01);
  if (t < 0.64) M.carry(m, main, -0.16, -s * 0.3, 0.02, -s * 0.9, 1.1, -0.15, 0.22); else if (up < 1) M.step(m, main, 2, (t - 0.64) / 0.26, 0.06, -s * 0.15, -s * 0.2, 0.08);
  M.body(P, m, 25, 0.9); M.swingArms(P, m);
  const J = M.joint, S = main ? J.shR : J.shL, hit = smooth(0.04, 0.26, t), take = smooth(0.32, 0.56, t);
  // the hand goes down behind the ball with the fingers first, scoops it and comes up to the shoulder
  arm(main, k, lerp(lerp(S[0] + 0.3, clamp(g[0], S[0] - 0.1, S[0] + 0.55), hit), S[0] + 0.2, take), lerp(lerp(S[1], clamp(g[1], S[1] - 0.42, S[1] + 0.42), hit), S[1] + s * 0.08, take), lerp(lerp(S[2] - 0.35, 0.115, hit), S[2] - 0.32, take), -0.6, -s * 0.5, lerp(0.35, -0.6, take), 0.15 + 0.6 * smooth(0.28, 0.34, t)); palm(main, k * (1 - take), 0.5, s * 0.2, -0.85, 0.85, s * 0.2, 0.42);
  // the other arm balances him, out to its side, and pushes off the front knee
  const O1 = off ? J.shR : J.shL, knee = hold(t - 0.52, 0.14, 0.24, 0.42);
  arm(off, d, O1[0] + 0.24, O1[1] + s * 0.42, O1[2] - 0.12 - 0.1 * take, -0.7, s * 0.4, -0.6, 0.12); palm(off, d * 0.6, 0.6, s * 0.7, 0.1, 0.1, 0, -1);
  if (knee > 0) { const F = P.feet[off], q = local(F.x, F.y, 0, _t); arm(off, knee, q[0] + 0.1, q[1] + s * 0.03, 0.56, -0.6, s, 0, 0.15); }
  if (t < 0.35) M.watch(P, m, m.tx, m.ty, 0.05, 20); else look();
}

/** Lies the trunk of `o` along a line `e` rad above the horizontal ahead, turned about itself by `roll`: 0 chest down, + chest to the left. */
function lie(o: Moment, e: number, roll: number): void {
  const ce = Math.cos(e), se = Math.sin(e);
  o.hipLean = Math.asin(clamp(Math.cos(roll) * ce, -1, 1)); o.hipYaw = Math.atan2(Math.sin(roll), Math.cos(roll) * se); o.hipBend = Math.asin(clamp(ce * Math.sin(o.hipYaw), -1, 1));
}
/** Height of the pelvis of somebody lying on his front or side, m, and how fast a low dive comes down on to it, m/s. */
const LYING = 0.135, FALLS = 1.1; /** a batter goes down a little slower: his hands have nothing to be in time for */ const BATTING = 0.75;
/** The hips of a diver as he gets to the ball at that height, m, and how fast they are going up then, m/s. */
const flies = (z: number): number => clamp(0.34 + (z - 0.15) * 0.62, 0.34, 1.02 + 0.17 * smooth(1.45, 1.9, z)), falls = (z: number): number => -FALLS * (1 - smooth(0.25, 0.9, z));
/** From the shoulder to the palm of an arm at full stretch, a little less than all of it, m. */
const REACHES = (UARM + FARM + PALM) * 1.4;
/** Seconds into a dive at which he is down on the ground. */
export function landsAt(who: Mover): number { const bat = who.act === 'diveIn', z = bat ? 0.15 : who.tz / who.scale, v = falls(z); return (0.27 + (v + Math.sqrt(v * v + 19.6 * (flies(z) - LYING - 0.03))) / 9.8) / (bat ? BATTING : 1); }
/** A dive that gets to the ball at t = 0.27: driven off the near leg, long and level in the air with the chest turned to where the ball comes from, down on forearm, chest and hip, a slide on them, and up again. */
function dive(): void {
  const bat = m.act === 'diveIn', t = m.t * (bat ? BATTING : 1), lands = landsAt(m) * (bat ? BATTING : 1), rise = bat ? 0.76 : Math.max(0.68 + 0.1 * m.seed, lands + 0.27);
  if (t > rise) { getUp((t - rise) / (bat ? 0.52 : 0.78)); if (bat) carryBat(1, 0.5, 0, -0.9); return; }
  // which way round: square to the ball's line he turns his front to it, straight at it or after it he goes flat
  if (M.memo === 0) { const b = wrapAngle(Math.atan2(m.ly - m.ty, m.lx - m.tx) - m.hd), q = Math.sin(b); M.memo = bat ? 0.001 : clamp(q * 1.25, -1, 1) * 0.95 || 0.001; }
  const turn = M.memo, flank = Math.abs(Math.sin(turn)), rests = LYING + 0.07 * flank, wide = Math.abs(turn) > 0.35, main: 0 | 1 = (wide ? turn > 0 : m.side > 0) ? 1 : 0, off = (1 - main) as 0 | 1, s = main ? 1 : -1, z0 = bat ? 0.1 : clamp(m.tz / m.scale, 0.05, 1.9);
  const tall = bat ? 0 : smooth(1.1, 1.9, z0);
  // both hands go to the ball when it is in reach of both, always when the upper one is the one he throws with, which has the ball afterwards
  const own = !bat && off === (m.side > 0 ? 1 : 0), both = bat ? 0 : own ? 1 : 0.95 * (1 - smooth(0.4, 0.62, Math.abs(turn)));
  // the hips at the moment of the catch, and falling from there
  const top = bat ? 0.36 : flies(z0), vz = bat ? -FALLS : falls(z0), fall = Math.max(0, t - 0.27), on = smooth(lands - 0.05, lands + 0.08, t), up = smooth(rise - 0.2, rise, t);
  const drop = t < 0.27 ? ease1([[0, 0.93], [0.07, 0.81], [0.14, lerp(0.63, 0.86, smooth(0.3, 1.2, z0))], [0.27, top]], t) : Math.max(rests, top + vz * fall - 4.9 * fall * fall);
  const e = Math.max(0.05, ease1([[0, 1.3], [0.07, 1.05], [0.15, 0.58 + 0.25 * tall], [0.27, 0.16 + 0.16 * smooth(0.3, 1.2, z0) + 0.42 * tall], [lands, 0.07 + 0.04 * flank], [lands + 0.12, 0.1 + 0.05 * flank]], t)), roll = turn * (1 - 0.35 * smooth(lands + 0.1, rise + 0.1, t));
  lie(O, e, roll);
  // long in the air, arched as he slides, the head up; the hips stay back so far that he gets to the ball with the arm, or both of them, at full stretch
  O.px = bat ? lerp(0, -0.08, smooth(0.1, 0.27, t)) : lerp(-(0.22 + 0.06 * flank - 0.16 * tall - (own ? 0.1 * flank : 0)) * smooth(0.05, 0.27, t), -0.08, smooth(lands - 0.05, rise, t)); O.py = 0; O.pz = drop + 0.012 * Math.sin(Math.PI * clamp01((t - lands) / 0.14));
  O.chestYaw = 0; O.chestLean = -0.1 - 0.16 * smooth(0.12, 0.27, t) - 0.12 * on; O.chestBend = -s * (wide ? 0.1 : 0.04) * (1 - on);
  // legs in line behind him, one a little bent; they whip up as the chest lands and come down again
  const ce = Math.cos(e), se = Math.sin(e), ff = Math.cos(roll) * se, fl = Math.sin(roll), fz = -Math.cos(roll) * ce, rf = fl * se, rl = -Math.cos(roll), rz = -fl * ce, kick = Math.sin(Math.PI * clamp01((t - lands + 0.03) / 0.36)) * (0.75 + 0.5 * m.seed);
  const push = M.mark; if (M.fresh || t < 0.03) push[0] = M.feet[main].down || !M.feet[off].down ? main : off;
  for (const i of [0, 1] as const) {
    const F = O.feet[i], near = i === main, b = near ? 0.1 : 0.42 + 0.35 * kick, back = -(near ? 0.04 : 0.1) - 0.22 * kick * (near ? 0.6 : 1) + 0.05 * on, out = (i ? 1 : -1) * (0.09 + (near ? 0.03 : 0.11 + 0.05 * on)), L = 0.875 * (1 - 0.16 * b * b);
    // the ankle, from the hip joint along the body
    F.x = O.px - ce * (0.07 + L * Math.cos(back)) + ff * Math.sin(back) * L + rf * out; F.y = fl * Math.sin(back) * L + rl * out; F.z = Math.max(0.1, O.pz - se * (0.07 + L * Math.cos(back)) + fz * Math.sin(back) * L + rz * out);
    F.hd = clamp(roll * 0.9, -0.9, 0.9); F.pitch = lerp(1.35, 2.42, smooth(0.13, 0.32, t)); F.kx = ff + rf * 0.2 * (i ? 1 : -1); F.ky = fl + rl * 0.2 * (i ? 1 : -1); F.kz = fz;
    // the driving leg stays on the ground until it is straight, which it is no later for one who goes down slowly
    if (i === push[0] && m.t < 0.13) F.pitch = -9;
  }
  M.thrown(P, m, O, 14, bat); P.level = 0.5;
  M.swingArms(P, m); waiting();
  const J = M.joint, S = J.neck, g = M.lag; if (t <= 0.27 || M.fresh) local(m.tx, m.ty, z0 * m.scale, g); // (once caught the ball flies on with him)
  const go = smooth(0.02, 0.21, t), held = smooth(0.29, lands + 0.06, t), low = bat ? 0.09 : 0.095;
  let f = lerp(clamp(g[0], S[0] + 0.2, S[0] + (bat ? 0.68 : 0.86)), S[0] + lerp(0.47, 0.6, flank), held), l = lerp(clamp(g[1], S[1] - 0.32, S[1] + 0.32), S[1] - s * 0.13, held), z = lerp(Math.max(low, g[2]), low + 0.03, held);
  if (own) { const U = off ? J.shR : J.shL, a = f - U[0], b = l - U[1], c = z + 0.045 - U[2], k = Math.min(1, REACHES / Math.hypot(a, b, c)); f = U[0] + a * k; l = U[1] + b * k; z = U[2] + c * k - 0.045; } // (no further than the upper hand can go with it)
  M.armRound(P, m, main, go, bat ? S[0] + 0.52 : f, bat ? -0.14 : l, bat ? low : z, 0.1, wide ? -0.6 * s : -s, lerp(-0.5, 0.45, Math.max(on, flank * smooth(0.7, 0.3, z0))), bat ? 0.95 : 0.12 + 0.65 * smooth(0.25, 0.31, t));
  if (!bat && up > 0) { const g1 = main ? -1 : 1; arm(main, up, S[0] + 0.24, g1 * 0.27, 0.085, -0.6, g1, 0.5, 0.5); }
  if (bat) carryBat(go, 0.96, -0.02, -0.12); else palm(main, go * (1 - 0.4 * held), 0.92, 0, 0.12, 0.1 - 0.1 * held, wide ? s * 0.5 : -s * 0.2, lerp(0.95, 0.86, smooth(0.2, 0.6, z0)));
  // the other hand helps with the ball, or breaks the fall
  const side = off ? -1 : 1, sh = off ? J.shR : J.shL;
  // one-handed: this arm is left loosely bent in front of the body, its elbow back towards the hip
  const x1 = bat ? sh[0] + 0.42 : S[0] - 0.36 * ce + 0.27 * ff, y1 = bat ? sh[1] + side * 0.08 : S[1] + 0.27 * fl, z1 = bat ? Math.max(0.12, sh[2] + 0.02) : Math.max(0.1, S[2] - 0.36 * se + 0.27 * fz), loose = bat ? 0 : 1 - both;
  const out = own ? 0.25 * smooth(lands, rise, t) : on;
  M.armRound(P, m, off, go, lerp(lerp(x1, f - 0.01, both), sh[0] + 0.24, out), lerp(lerp(y1, l + side * 0.035, both), S[1] + side * 0.3, out), lerp(lerp(z1, z + 0.045, both), 0.05, out), -0.1 - 0.7 * loose * (1 - out), side * (1 - 0.4 * loose) - 0.5 * fl * loose * (1 - out), lerp(-0.2, bat ? 0.4 : 0.75, Math.max(on, loose, bat ? 0 : flank)), own ? 0.12 + 0.6 * smooth(0.25, 0.31, t) : 0.08);
  if (!bat && up > 0) arm(off, up, S[0] + 0.24, side * 0.27, own ? 0.085 : 0.06, -0.6, side, 0.5, own ? 0.7 : 0);
  palm(off, go * (own ? 0.8 : on), 0.92, side * 0.35, -0.05, 0, own ? -side * 0.6 : 0, -1);
  P.stretch = 0.14 * smooth(0.12, 0.25, t) * (1 - on);
  if (t < 0.3) M.watch(P, m, bat ? m.tx + Math.cos(m.hd) : m.tx, bat ? m.ty + Math.sin(m.hd) : m.ty, m.tz, 20); else look();
}

/** Off the ground: hands under the chest, one foot through, then up over it. */
function getUp(u: number): void {
  const s = m.side, front: 0 | 1 = s > 0 ? 0 : 1, rear = (1 - front) as 0 | 1, sd = front ? -1 : 1, w = M.want;
  if (u >= 1) { upright(12); return; }
  shape(0, 0, 0);
  w.low = ease1([[0, 0.8], [0.22, 0.62], [0.5, 0.4], [0.8, 0.12], [1, 0.01]], u); w.hipLean = ease1([[0, 1.48], [0.3, 1.25], [0.55, 0.85], [0.8, 0.4], [1, 0.03]], u); w.chestLean = ease1([[0, -0.2], [0.4, 0.05], [0.7, 0.2], [1, 0.03]], u); w.back = ease1([[0, 0], [0.3, -0.12], [0.6, -0.1], [1, 0]], u);
  M.stride(m, stand(0.12), 3);
  if (u < 0.14) M.carry(m, front, lerp(-1.19, -1.0, u / 0.14), sd * 0.1, 0.02, 0, lerp(1.7, 1.4, u / 0.14), 0, 0.12); else M.step(m, front, 5, (u - 0.14) / 0.32, 0.16, sd * 0.13, sd * 0.15, 0.03);
  if (u < 0.56) M.carry(m, rear, lerp(-1.18, -0.62, smooth(0.02, 0.5, u)), -sd * 0.1, 0.02, 0, lerp(1.7, 1.25, smooth(0, 0.2, u)), -0.8 * smooth(0.1, 0.4, u), 0.12); else M.step(m, rear, 6, (u - 0.56) / 0.36, -0.04, -sd * 0.13, -sd * 0.2, 0.05);
  M.body(P, m, 20, 0.88); M.swingArms(P, m);
  const J = M.joint, k = 1 - smooth(0.42, 0.72, u), push = smooth(0, 0.18, u);
  for (const i of [0, 1] as const) { const g = i ? -1 : 1; const holds = m.act === 'dive' && i === (m.side > 0 ? 1 : 0); arm(i, k, J.neck[0] + lerp(0.24, 0.05, push), g * 0.27, holds ? 0.085 : 0.055, -0.6, g, 0.5, holds ? 0.75 : 0); palm(i, k, 0.95, g * 0.2, -0.05, 0, 0, -1); }
  if (u > 0.45) { const h = hold(u - 0.45, 0.2, 0.3, 0.5), F = P.feet[front], q = local(F.x, F.y, 0, _t); arm(front, h, q[0] + 0.2, q[1], 0.58, -0.6, sd, 0, 0.15); }
  look();
}

// ---- throwing ------------------------------------------------------------------------------------------------------

/** Seconds into the recordings at which the ball leaves the hand. */
const LET_GO = 0.742, THROWN = 0.3;
/** Where in the recorded throw someone is, `t` seconds into the action: the wind-up is taken as fast as there is time for, the arm comes through at its own pace. */
export function throwAt(t: number): number { const b = THROWN - t; return b < 0 ? LET_GO - b * 1.2 : Math.max(0, LET_GO - b * (1.02 + 0.55 * smooth(0, 0.34, b))); }
/** How fast a throw carries him towards the target, m/s for someone of ordinary size. */
export function throwDrive(t: number): number { const a = throwAt(t - 0.012), b = throwAt(t + 0.012); pathOf('throwA', a, false, _pa); pathOf('throwA', b, false, _pb); return (_pb[0] - _pa[0]) / 0.024; }
const _pa: [number, number] = [0, 0], _pb: [number, number] = [0, 0];
/** The long throw: side-on over the back leg, front arm at the target, a stride, hips then chest then elbow then wrist, and the back leg coming round. Let go at t = 0.3; one with time to wind up starts below 0. */
function throwing(): void {
  const t = m.t, s = m.side, main: 0 | 1 = s > 0 ? 1 : 0, c = throwAt(t);
  // everybody's own mixture of two throwers: one comes over the top, the other a little lower and wider
  clipAt(O, 'throwA', c, s < 0); overlay(O, clipAt(O2, 'throwB', c + 0.012, s < 0), 0.45 * hash(m.seed * 29 + 5));
  M.play(P, m, O, playing('throwA', c, s < 0, true, 0, 0, Math.atan2(m.ly - m.y, m.lx - m.x)));
  P.arms[main].grip = t < THROWN ? 0.75 : 0.12;
  look(16);
}

/** Close in, underarm; from further away an easy return over the shoulder. Let go at t = 0.16, and the swing is as long as there is time for. */
function flick(): void {
  const t = m.t, s = m.side, main: 0 | 1 = s > 0 ? 1 : 0, far = Math.hypot(m.lx - m.x, m.ly - m.y) > 13, name = far ? 'lobB' : 'toss', off = far ? 0.645 : 0.735;
  // how fast it has to go to be done in time; below zero for someone who does it as he walks or runs
  if (M.memo === 0) M.memo = clamp(0.36 / Math.max(0.05, 0.16 - t), 1.05, 2.1) * (m.v > 1 ? -1 : 1);
  const c = t < 0.16 ? off - (0.16 - t) * Math.abs(M.memo) : off + (t - 0.16) * 1.1, over = smooth(0.42, 0.7, t);
  clipAt(O, name, c, s < 0);
  if (!far) { O.pz -= 0.1 * (1 - over); O.hipLean += 0.26 * (1 - over); O.px -= 0.06 * (1 - over); }
  if (M.memo > 0) M.play(P, m, O, playing(name, c, s < 0)); else onTheMove(O, 1 - over, far ? 0 : 0.12, 24);
  P.arms[main].grip = t < 0.16 ? 0.72 : 0.1;
  look(16);
}

/** Trunk and arms of a recording on legs that go on walking or running; `sink` lowers him a little more. */
function onTheMove(o: Moment, w: number, sink: number, stiff: number, legs = stand(0.12), arms = w): void {
  const b = breathing() * 0.008;
  shape(); const T = M.want;
  T.low = w * (Math.max(0, 0.95 - o.pz) + sink); T.hipYaw = o.hipYaw * w; T.hipLean = o.hipLean * w; T.hipBend = o.hipBend * w; T.chestYaw = o.chestYaw * w; T.chestLean = o.chestLean * w + b; T.chestBend = o.chestBend * w; T.back = (poise(o.hipLean, o.chestLean, T.low) - poise(0, 0, 0)) * 0.6 * w;
  M.stride(m, legs); M.body(P, m, stiff, 0.88); M.swingArms(P, m);
  for (const i of [0, 1] as const) M.carried(P, m, i, arms, o.arms[i]);
}

// ---- feelings ------------------------------------------------------------------------------------------------------

/** Trunk and arms of a recording worn over his own legs, whatever those are doing, and faced the way he faces. `sink`: how much further down, `back`: how far he leans back from it. */
function worn(o: Moment, w: number, sink: number, back: number, stiff: number, legs: Stance, l = w, r = w, grip = 0.2, rest = 0): void {
  o.hipYaw *= 0.35; o.hipLean -= 0.45 * back; o.chestLean -= 0.55 * back; o.pz = Math.max(o.pz, 0.9);
  shape(sink); const T = M.want, b = breathing() * lerp(0.008, 0.03, M.puff);
  T.low += w * Math.max(0, 0.95 - o.pz); T.hipYaw = o.hipYaw * w; T.hipLean = o.hipLean * w + 0.55 * Math.max(0, sink - 0.12); T.hipBend = o.hipBend * w; T.chestYaw = o.chestYaw * w; T.chestLean = o.chestLean * w + b; T.chestBend = o.chestBend * w;
  T.back = (poise(T.hipLean, T.chestLean, T.low) - poise(0, 0, 0)) * 0.85; if (rest > 0) easing(rest);
  M.stride(m, legs); M.body(P, m, stiff, 0.75); M.swingArms(P, m);
  M.carried(P, m, 0, l, o.arms[0], grip); M.carried(P, m, 1, r, o.arms[1], grip);
}
/** Standing with his mates: the weight on one leg, a sway now and then. */
function easing(k: number): void { const W = M.want, q = hash(m.seed * 3 + 1) > 0.5 ? 1 : -1; W.side += 0.045 * q * k; W.hipBend += 0.1 * q * k; W.chestBend -= 0.11 * q * k; W.chestYaw += 0.12 * q * k; alive(0.9 * k); }
/** How far the knees give for a leap that leaves the ground at `at` and lasts `T`: before it, and as he lands. */
const gives = (t: number, at: number, T: number): number => Math.sin(Math.PI * clamp01((t - at + 0.28) / 0.33)) + 0.8 * Math.sin(Math.PI * clamp01((t - at - T + 0.05) / 0.34));
/** Off the ground from `at` for `T` seconds, as high as that takes him. */
function leap(t: number, at: number, T: number, w: number): void {
  const u = (t - at) / T, h = u > 0 && u < 1 ? w * 1.226 * T * T * 4 * u * (1 - u) : 0;
  if (h <= 0) return;
  P.pz += h * m.scale;
  for (const i of [0, 1] as const) { const F = P.feet[i]; F.z += h * m.scale * (i ? 1 : 0.86); F.pitch = Math.max(F.pitch, 0.8 * Math.sqrt(4 * u * (1 - u)) * w); F.planted = false; }
  M.measure(P, m.scale);
}
/** To and fro between 0 and 1, starting at 0. */
const sway = (u: number): number => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, u));

/** How is that: out of a dip the arms go up at the umpire, both or one of them, knees bent and leaning back; he keeps asking, and lets them down again. */
function appeal(): void {
  const s = m.seed, style = Math.floor(hash(s * 77 + M.serial) * 4), t = m.t - 0.13 * hash(s * 31 + 2), k = hold(t, 0.2, 1.4, 1.9), up = smooth(0, 0.52, t), ask = Math.sin(Math.max(0, t - 0.5) * (4.4 + 2 * s)) * k, one = style === 1, still = 1 - smooth(0.4, 1.2, m.v), jump = style === 3 ? still : 0;
  const deep = style === 2 ? smooth(0.35, 0.85, t) * (1 - smooth(1.35, 1.9, t)) : 0, dip = Math.sin(Math.PI * clamp01(t / 0.36)), n = one ? 'jump' : style === 2 ? 'armsB' : 'arms';
  clipAt(O, n, one ? lerp(0.12, 0.55, up) + 0.035 * ask : style === 2 ? lerp(0.35, 1.05, up) + 0.13 * ask : lerp(0.1, 0.94, up) + 0.09 * ask, one ? m.side < 0 : s > 0.5);
  worn(O, k, 0.09 * dip * (1 - jump) + (0.075 + 0.02 * ask) * k + 0.27 * deep + 0.13 * jump * gives(t, 0.3, 0.36), 0.2 * up * k * (1 - 0.5 * deep) + 0.05 * ask, 15, stand(lerp(0.13, 0.24, k), 0.05 * k * (s > 0.5 ? 1 : -1), 0.32, 0.12 * k + 0.32 * deep), k, k, one ? 0.6 : 0.12);
  leap(t, 0.3, 0.36, jump);
  // the finger of the one arm, or both open hands, at the umpire
  if (one) { const i: 0 | 1 = m.side > 0 ? 1 : 0; palm(i, up * k, 0.4, 0, 0.9, 0.9, 0, -0.4); } else for (const i of [0, 1] as const) palm(i, 0.7 * up * k, 0.25, i ? 0.12 : -0.12, 0.95, 0.95, i ? 0.25 : -0.25, -0.25);
  look(15);
}
/** Palms together and apart, before the chest or up by the face. */
function clapping(w: number, high: number): void {
  if (w <= 0) return;
  const s = m.seed, c = (time * (3.1 + 1.4 * s) + s) % 1, open = Math.pow(Math.abs(Math.sin(Math.PI * c)), 1.4), J = M.joint, z = J.chest[2] - 0.05 + high, f = J.chest[0] + 0.27 - high * 0.12;
  for (const i of [0, 1] as const) {
    const g = i ? -1 : 1;
    arm(i, w, f + (i ? 0.02 : 0), g * (0.012 + 0.1 * open), z + (i ? 0.05 * open : -0.015), -0.3, g, -0.75, 0.02); palm(i, w, 0.62, -g * 0.08, 0.75, -0.05, -g, 0);
  }
}
/** His own joy first: arms spread, a pumped fist, a leap, a finger up, both arms high or a roar. Then he closes in: a high five, a hand on the next man's shoulder, a pat on the back; one with nobody near him claps. */
function celebrate(): void {
  const t = m.t, s = m.seed, h = hash(s * 41 + M.serial * 0.7), style = m.role === 'bowler' ? [1, 0, 5, 1][Math.floor(h * 4)] : Math.floor(h * 6), late = smooth(2.1 + 0.5 * s, 2.8 + 0.5 * s, t), k = smooth(0.02, 0.38, t) * (1 - late), still = 1 - smooth(0.4, 1.2, m.v), left = m.side < 0, main: 0 | 1 = left ? 0 : 1, other = (1 - main) as 0 | 1, g = left ? 1 : -1;
  const near = 1 - smooth(2.2, 2.9, Math.hypot(m.lx - m.x, m.ly - m.y)), up = smooth(0, 0.48, t), legs = stand(lerp(0.13, 0.19, k), 0.04 * g, 0.28), rest = smooth(2.8 + 0.5 * s, 3.5 + 0.5 * s, t) * still;
  if (style === 1 || style === 5) {
    // from the shoulder, the knees and the trunk with it; each one a little smaller. Or both fists shaken, bent over them and then leaning back from it
    const T = 0.62 + 0.1 * s, u = t / T - Math.floor(t / T), less = Math.exp(-0.45 * Math.floor(t / T)), beat = smooth(0.02, 0.3, u) * (1 - smooth(0.62, 1, u)), load = k * less * (1 - beat) * (style === 1 ? 1 : 0), roar = style === 5 ? k : 0, again = 0.5 - 0.5 * Math.cos(Math.max(0, t - 0.95) * 6.5), out = smooth(0.42, 0.85, t) * (1 - 0.55 * again), shake = roar * Math.sin(t * 21) * 0.018;
    shape(0.02 + 0.14 * load + 0.13 * roar * (1 - 0.7 * out), 0.14 * load - 0.04 * k * beat + roar * lerp(0.3, -0.03, out), 0.24 * load - 0.12 * k * less * beat + roar * lerp(0.34, -0.16, out) + 0.06 * late, 0.16 * g * load * (1 - roar), (-0.42 * beat + 0.24) * g * k * less * (style === 1 ? 1 : 0), 0, -0.1 * g * load);
    M.want.back += (poise(M.want.hipLean, M.want.chestLean, M.want.low) - poise(0, 0, 0)) * 0.85; if (rest > 0) easing(rest);
    M.stride(m, legs); M.body(P, m, 16, 0.75); M.swingArms(P, m);
    const J = M.joint;
    if (roar > 0) for (const i of [0, 1] as const) { const q = i ? -1 : 1, S = i ? J.shR : J.shL; arm(i, roar, S[0] + lerp(0.26, 0.2, out), S[1] + q * lerp(0.02, 0.2, out), S[2] - lerp(0.42, 0.3, out) + shake, -0.7, q * 0.8, -0.35, 1); palm(i, roar, 0.6, -q * 0.3, 0.75, -0.5, -q * 0.6, 0.4); }
    else { const S = left ? J.shL : J.shR, Q = left ? J.shR : J.shL; arm(main, k, S[0] + lerp(0.02, 0.33, beat), S[1] + lerp(0.08, -0.05, beat) * g, S[2] + lerp(-0.5, 0.27 * less, beat), -0.75, g * 0.55, -0.6, 1); palm(main, k, 0.35, -g * 0.2, 0.9, -0.85, -g * 0.4, 0.3); arm(other, k * 0.75, Q[0] + 0.2, Q[1] + 0.02 * g, Q[2] - 0.42 + 0.05 * beat, -0.8, -g * 0.6, -0.3, 0.95); }
  } else {
    const n = style === 0 ? 'wide' : style === 2 ? 'arms' : style === 3 ? 'jump' : 'armsB', c = style === 0 ? lerp(0.18, 0.6, up) + 0.42 * sway((t - 0.48) * 1.1) : style === 2 ? lerp(0.1, 0.9, up) + 0.18 * sway((t - 0.48) * 2.4) : style === 3 ? lerp(0.14, 0.56, up) + 0.04 * Math.sin(t * 6) : lerp(0.4, 1, up) + 0.75 * sway((t - 0.48) * 0.8);
    const jump = style === 2 ? still * (1 - late) : 0, g1 = gives(t, 0.34, 0.42), g2 = 0.75 * gives(t, 1.16, 0.32), a = style === 3 ? 0.35 : 1;
    clipAt(O, n, c, style === 3 ? left : s > 0.5);
    worn(O, k, 0.02 + 0.14 * jump * Math.max(g1, g2) + 0.02 * late * still * near, 0.1 * k * (1 - jump * Math.max(g1, g2)) - 0.1 * late, 14, legs, k * (main === 0 ? 1 : a), k * (main === 1 ? 1 : a), style === 3 ? 0.75 : style === 2 ? 0.8 : 0.1, rest);
    leap(t, 0.34, 0.42, jump); leap(t, 1.16, 0.32, jump);
  }
  if (late > 0) {
    // each in his own way: a hand on a shoulder, a high five and then the shoulder, an arm round the next man, or a few claps and a pat
    const J = M.joint, w = late * near * still, kind = Math.floor(hash(s * 13 + 5) * 4), five = kind === 1 ? hold(t - 2.75 - 0.4 * s, 0.24, 0.36, 0.7) : 0, turn = smooth(3.3 + 0.8 * s, 3.9 + 0.8 * s, t), pat = 0.05 * Math.max(0, Math.sin(t * 9.5 + s * 5)) * (0.5 + 0.5 * Math.sin(t * 1.7 + s * 9)), S = left ? J.shL : J.shR, Q = left ? J.shR : J.shL;
    if (w > 0) {
      const c = kind === 3 ? w * (1 - turn) : 0, on = w - c;
      clapping(c, 0);
      if (kind === 2) { arm(main, on, S[0] + 0.24, S[1] + 0.4 * g, S[2] + 0.02 + pat * 0.5, -0.5, g * 0.4, -0.9, 0.2); palm(main, on, 0.35, 0.75 * g, -0.45, -0.4, -0.1 * g, -0.9); }
      else { arm(main, on, lerp(S[0] + 0.38 - pat, S[0] + 0.36, five), lerp(S[1] - 0.02 * g, S[1] - 0.12 * g, five), lerp(S[2] - 0.03 + pat, S[2] + 0.36, five), -0.2, g, lerp(-0.6, -0.3, five), 0.06); palm(main, on, lerp(0.85, 0.15, five), -0.2 * g, lerp(-0.1, 0.95, five), lerp(0.1, 0.95, five), 0, lerp(-0.95, -0.15, five)); }
      // the other hand on his own hip, at the next man's side, or just hanging
      if (kind === 0) { const H = left ? J.hipR : J.hipL; arm(other, on, H[0] - 0.015, H[1] - g * 0.105, H[2] + 0.075, -0.5, -g, 0.05, 0.25); palm(other, on, 0.72, g * 0.25, -0.5, 0.05, g, 0.1); }
      else if (kind === 1) { arm(other, on * 0.85, Q[0] + 0.26, Q[1], Q[2] - 0.4 + pat * 0.4, -0.5, -g, -0.5, 0.1); palm(other, on, 0.8, 0.45 * g, 0.1, 0.4, 0.8 * g, 0); }
    }
    clapping(late * (1 - near) * (1 - 0.8 * smooth(2.5, 4.5, m.v)), s > 0.8 ? 0.5 : 0);
  }
  look();
}
function clap(): void { upright(9); clapping(hold(m.t, 0.35, 2.15, 2.6), hash(m.seed * 19) > 0.75 ? 0.5 : 0); }
/** So near: hands on the head and half away, bent over on his knees, a kick at the turf, or arms flung down and hands on the hips. */
function despair(): void {
  const t = m.t, s = m.seed, style = Math.floor(hash(s * 63 + M.serial * 1.9) * 4), k = hold(t, 0.38, 1.3, 1.8), b = breathing() * 0.02, way = hash(s * 7 + 3) > 0.5 ? 1 : -1, off = smooth(0.3, 0.95, t) * k, up = smooth(0.7, 1.15, t),
    // the eyes go to the turf or the sky, and then back to the batter, who knows it too
    head = (yaw: number, d: number, z: number): void => { const a = M.yaw + yaw * (1 - 0.7 * up), r = lerp(d, 9, up); M.watch(P, m, m.x + Math.cos(a) * r, m.y + Math.sin(a) * r, lerp(z, 1.5, up), 6); };
  if (style === 1) { shape(0.06 * k, 0.56 * k, 0.34 * k + b); M.want.back += 0.05 * k; M.stride(m, stand(0.17)); M.body(P, m, 8); M.swingArms(P, m); onKnees(k); head(0, 0.8, 0.05); return; }
  if (style === 2) {
    // back with the foot, and through the grass with it
    const swing = smooth(0.3, 0.5, t) * (1 - smooth(0.6, 0.95, t)), back = smooth(0.05, 0.28, t) * (1 - smooth(0.3, 0.48, t));
    shape(0.03 * k + 0.03 * back, 0.1 * back - 0.05 * swing + 0.06 * k, 0.12 * back + 0.1 * k + b, 0.2 * swing, -0.3 * swing + 0.2 * back, 0.05 * k, -0.05 * k);
    M.stride(m, stand(0.12), t > 0.05 && t < 0.95 ? 2 : 0);
    if (t > 0.05 && t < 0.95) { if (t < 0.3) M.step(m, 1, 1, (t - 0.05) / 0.24, -0.36, -0.13, -0.1, 0.13, 0.9); else if (t < 0.64) M.step(m, 1, 2, (t - 0.3) / 0.3, 0.5, -0.1, -0.15, 0.04, -0.35); else M.step(m, 1, 3, (t - 0.64) / 0.3, 0.02, -0.13, -0.2, 0.05, 0); }
    M.body(P, m, 11, 0.72); M.swingArms(P, m);
    aim(0, 0.8 * (back + swing), lerp(0.1, 0.65, swing), 0.75, -0.55, 0.85, -0.6, 0.9, -0.2, 0.35); aim(1, 0.8 * (back + swing), lerp(0.35, -0.55, swing), -0.6, -0.65, 0.85, -0.6, -0.9, -0.2, 0.35);
    head(-0.1, 1.1, 0.02); return;
  }
  const fling = style === 3 ? Math.sin(Math.PI * clamp01(t / 0.62)) : 0;
  shape(0.02 * k + 0.09 * fling, 0.02 + 0.12 * fling, (style === 0 ? -0.2 : 0.12) * k + 0.12 * fling + b, 0.32 * way * off, 0.32 * way * off, 0.05 * way * off, -0.06 * way * off);
  M.stride(m, stand(0.13, 0.06 * way * off, 0.25)); M.body(P, m, 10, 0.72); M.swingArms(P, m);
  const J = M.joint;
  for (const i of [0, 1] as const) {
    const g = i ? -1 : 1, H = i ? J.hipR : J.hipL, S = i ? J.shR : J.shL;
    if (style === 0) { arm(i, smooth(0.04 * i, 0.42 + 0.05 * i, t) * k, J.head[0] - 0.03, J.head[1] + g * 0.08, J.head[2] + 0.115, 0.15, g, 0.25, 0.08); palm(i, k, -0.45, -g * 0.75, 0.3, -0.1, -g * 0.45, -0.9); }
    else { arm(i, 0.9 * fling, S[0] + 0.3, S[1] + g * 0.2, S[2] - 0.38, -0.5, g, -0.4, 0.05); palm(i, fling, 0.8, g * 0.3, -0.3, 0, -g * 0.3, 0.9); arm(i, k * smooth(0.45, 0.85, t), H[0] - 0.015, H[1] + g * 0.105, H[2] + 0.075, -0.5, g, 0.05, 0.25); palm(i, k * smooth(0.5, 0.85, t), 0.72, -g * 0.25, -0.5, 0.05, -g, 0.1); }
  }
  if (style === 0) head(0.5 * way * off, 5, 4.2); else head(0.6 * way * off, 1.4, 0.1);
}




// ---- umpires and batters away from the crease ----------------------------------------------------------------------

function watching(): void {
  const t = m.t, k = smooth(0, 0.7, t);
  if (m.role === 'batter') {
    // backing up: leaning down the pitch over the front foot, the other foot and the toe of the bat still behind the line; and off with the ball
    const h = hash(m.seed * 9 + 2), rock = 0.5 + 0.5 * wander(time * 1.1, m.seed, 5), q = k * (1 - M.go);
    shape((0.12 + 0.025 * rock) * k, (0.34 + 0.08 * h) * k, (0.24 + 0.03 * rock) * k + breathing() * 0.01, -0.24 * q, -0.16 * q, 0, 0.16 * q); M.want.back += (0.02 - 0.09 * rock * k) * (1 - M.go);
    M.stride(m, stand(0.12, 0.24 * k, 0.25, 0.06 * k)); M.body(P, m, 9); M.swingArms(P, m);
    const w = k * (1 - 0.8 * M.go), S = M.joint.shR, Q = M.joint.shL;
    arm(1, w, S[0] - 0.33, S[1] - 0.04, 0.66 / m.scale, -0.8, -0.5, 0.2, 0.95); carryBat(1, lerp(0.35, -0.42, k), -0.1, -0.92);
    arm(0, w, Q[0] + 0.24, Q[1] - 0.02, Q[2] - 0.36, -0.7, 0.8, -0.2, 0.3); look();
    return;
  }
  // an umpire bends to watch the front foot and the line
  shape(0.05 * k, 0.4 * k, 0.16 * k); M.stride(m, stand(0.16)); M.body(P, m, 7); M.swingArms(P, m);
  if (hash(m.seed * 13) > 0.5) onKnees(k * 0.98); else habit('behind', k, t);
  look();
}

/** Resting on the bat: beside him with one leg crossed over the other, or both hands on top of it in front of him. */
function leanOnBat(): void {
  const t = m.t, k = smooth(0, 0.7, t), cross = hash(m.seed * 11 + 3) > 0.4, b = breathing() * 0.01;
  if (cross) { shape(0.03 * k, 0.07 * k, 0.09 * k + b, 0.05 * k, 0, 0.12 * k, -0.05 * k, 0.035 * k); M.want.back = 0.015; } else { shape(0.03 * k, 0.26 * k, 0.3 * k + b); M.want.back += 0.06 * k; }
  alive(0.6 * k);
  // the free foot goes across in front and rests on its toes
  M.stride(m, stand(cross ? 0.085 : 0.13, 0, 0.2), cross && t > 0.35 ? 1 : 0);
  if (cross && t > 0.35) M.step(m, 0, 1, (t - 0.35) / 0.5, 0.13, -0.2, 0.1, 0.06, 0.5);
  M.body(P, m, 7); M.swingArms(P, m);
  const J = M.joint;
  if (cross) {
    arm(1, k, 0.16, -0.35, 0.765 / m.scale, -0.5, -0.9, 0, 0.9); carryBat(1, lerp(0.2, 0.03, k), lerp(0, 0.05, k), -1);
    arm(0, k, J.hipL[0] - 0.01, J.hipL[1] + 0.105, J.pelvis[2] + 0.075, -0.5, 1, 0, 0.25); palm(0, k, 0.72, -0.25, -0.5, 0.05, -1, 0.1);
  } else {
    arm(1, k, 0.33, -0.02, 0.755 / m.scale, -0.35, -1, 0, 0.9); carryBat(1, lerp(0.2, -0.02, k), lerp(0, 0.01, k), -1);
    arm(0, k, 0.33, 0.015, 0.84 / m.scale, -0.35, 1, 0, 0.45); palm(0, k, 0.55, -0.75, -0.2, 0, -0.1, -1);
  }
  glance(k * (cross ? 1 : 0.7));
}

/** Turns the right hand so that a bat held in it (see `batFromHand`) points along (f, l, z), blade facing across the body. */
function carryBat(w: number, f: number, l: number, z: number, tilt = m.act === 'lean' || m.act === 'idle' ? 0.35 : 0): void {
  const d = Math.hypot(f, l, z) || 1; f /= d; l /= d; z /= d;
  // the palm looks inwards, square to the bat
  let nf = 0, nl = 1, nz = 0; const q = nf * f + nl * l + nz * z; nf -= q * f; nl -= q * l; nz -= q * z;
  const e = Math.hypot(nf, nl, nz) || 1; nf /= e; nl /= e; nz /= e;
  const s = Math.sin(SLANT + tilt), c = Math.cos(SLANT + tilt);
  palm(1, w, s * f + c * (nl * z - nz * l), s * l + c * (nz * f - nf * z), s * z + c * (nf * l - nl * f), nf, nl, nz);
}

/** Where the fist meets the other man's, seen from the body: short of half way by half a glove. */
function toPartner(): Vec3 {
  const o = local(m.tx, m.ty, m.tz, _t), d = Math.hypot(o[0], o[1]) || 1, k = (d / 2 - 0.05) / d; o[0] *= k; o[1] *= k;
  return o;
}

/** A batter off the leash: walking with the bat, running with it in one hand, sliding it in, raising it to the crowd. */
function batsman(): void {
  const t = m.t, run = smooth(1.9, 3.2, m.v), a = m.act, s = m.seed;
  // sliding the bat in: down low over the last strides, and up again once he is home; he pushes off low as well, and is upright after a few strides
  const k = a === 'ground' ? hold(t, 0.22, 0.44, 0.78) : 0, off = a === 'run' ? 1 - smooth(0.15, 1.25, t) : 0, fast = smooth(4, 6.4, m.v);
  // turning for another he stays down until he is well on his way, his free hand near the turf; setting off from the crease he is not as low
  if (a === 'run' && M.memo === 0) M.memo = 1 + clamp01((M.shown[0] - 0.05) / 0.08);
  const about = a === 'run' ? (1 - smooth(1.6, 4.4, m.v)) * (1 - smooth(0.55, 1.2, t)) * lerp(0.35, 1, M.memo - 1) : 0;
  upright(k > 0 ? 18 : run > 0.5 ? 13 : 11, 0.03 * run + 0.14 * k + Math.max(0.1 * off, 0.19 * about), 0.13 * run + 0.5 * k + Math.max(0.24 * off, 0.5 * about), 0.05 * run + 0.38 * k + Math.max(0.12 * off, 0.3 * about));
  if (k > 0) { P.chestYaw += 0.32 * k; M.measure(P, m.scale); }
  const J = M.joint, S = J.shR, ph = M.phase * TAU - 0.18, go = M.go * (M.walking ? 1 : 0), sw = Math.cos(ph) * go * (1 - k), pump = sw * lerp(0.6, 1, fast);
  // the bat goes with the arm: held half way down the swing, its toe ahead of him as the hand comes through and down behind as it goes back; walking, it hangs with the toe forward
  arm(1, 1, S[0] + lerp(0.1 + 0.1 * sw, 0.13 + 0.27 * pump, run), S[1] - lerp(0.08, 0.06 - 0.05 * pump, run), S[2] + lerp(-0.545, -0.44 + 0.1 * Math.abs(pump) + 0.06 * pump, run), -1, -0.35, -0.2, 0.95);
  // the toe runs along the turf in front of him: low hand, straight arm
  if (k > 0) arm(1, k, S[0] + 0.42, -0.2, 0.36, -0.4, -0.9, 0.3, 0.95);
  carryBat(1, lerp(lerp(0.28 + 0.12 * sw, 0.9, run), 0.93, k), lerp(lerp(-0.06, 0.02 + 0.1 * pump, run), -0.03, k), lerp(lerp(-0.95, -0.42 + 0.5 * pump, run), -0.42, k));
  if (about > 0) { const w = about * (M.memo - 1); arm(0, w, J.shL[0] + 0.2, J.shL[1] + 0.12, J.shL[2] - 0.5, -0.5, 1, 0, 0.1); arm(1, w, S[0] + 0.3, S[1] - 0.1, S[2] - 0.46, -0.5, -0.9, 0, 0.95); }
  // an open hand up to his partner: come on
  if (a === 'run' && s > 0.45 && M.memo < 1.5) { const g = hold(t - 0.25, 0.25, 0.5, 0.85); arm(0, g, J.shL[0] + 0.34, J.shL[1] + 0.1, J.shL[2] + 0.02, -0.4, 0.8, -0.6, 0.05); palm(0, g, 0.3, 0.1, 0.95, 0.9, 0, -0.3); }
  if (a === 'ground') return;
  if (a === 'gloves') {
    // well batted: fist to fist with his partner, half way between them, and a nod
    const k = hold(t, 0.34, 0.62, 1.1), g = toPartner(), tap = 0.05 * Math.exp(-Math.pow((t - 0.42) / 0.07, 2));
    arm(0, k, g[0] + tap, g[1], g[2], -0.6, 0.8, -0.5, 0.95); palm(0, k, 1, 0, 0.1, 0, -1, 0); P.lz -= 0.25 * hold(t - 0.5, 0.2, 0.35, 0.7);
    return;
  }
  if (a === 'raise') {
    // up it goes to his own first and then round to the rest of the ground, the other arm out
    const k = hold(t, 0.5, 2.5, 3.2), round = lerp(-0.5, 0.65, smooth(0.9, 2.3, t)) * k, lift = 1 - 0.14 * Math.sin(Math.PI * clamp01((t - 1.15) / 0.5)), pump = 0.06 * Math.sin(Math.max(0, t - 0.45) * 7) * Math.exp(-Math.max(0, t - 0.45) * 2.4);
    P.chestYaw += 0.45 * round; P.hipYaw += 0.2 * round; P.chestLean -= 0.12 * k; P.chestBend -= 0.06 * k; M.measure(P, m.scale);
    const S1 = J.shR, c = Math.cos(round * 0.7), n = Math.sin(round * 0.7);
    M.armRound(P, m, 1, k, S1[0] + (0.26 * c + 0.16 * n) * lift, S1[1] + 0.26 * n - 0.16 * c, S1[2] + (0.56 + pump) * lift, -0.3, -1, -0.2, 0.95); carryBat(k, 0.16 * c + 0.1 * n, 0.16 * n - 0.1 * c, 1);
    M.armRound(P, m, 0, k * 0.75, J.shL[0] + 0.2, J.shL[1] + 0.5, J.shL[2] - 0.16, -0.5, 0.3, -0.7, 0.1);
    M.watch(P, m, m.x + Math.cos(M.yaw + round * 1.3) * 60, m.y + Math.sin(M.yaw + round * 1.3) * 60, 9, 6);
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
  if (sig === 'six') { swing(0, 0.03, 0.05, 1, 1.13, 0.05); swing(1, 0.03, -0.05, 1, 1.13, 0.05); for (const i of [0, 1] as const) palm(i, k, 0.05, 0, 1, 0.9, i ? 0.3 : -0.3, 0); }
  else if (sig === 'four') { const w = Math.sin((t - 0.4) * 6.6); swing(1, 0.85, 0.6 * w - 0.05, -0.1, 0.93, 0); palm(1, k, 0.8, 0.6 * w, 0, 0, 0, -1); }
  else if (sig === 'out') { swing(1, 0.27, -0.02, 1, 1.12, 0.9); palm(1, k, 0.1, 0, 1, 0.9, 0.2, 0); }
  else if (sig === 'wide') { swing(0, 0.04, 1, 0.03, 0.985, 0); swing(1, 0.04, -1, 0.03, 0.985, 0); }
  else if (sig === 'noball') swing(1, 0.04, -1, 0.05, 0.985, 0);
  else if (sig === 'bye') swing(1, 0.06, -0.06, 1, 1.12, -0.1);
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
