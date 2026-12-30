// Two hands on a handle, and the arms that come with them.
//
// A batter does not let his hands slide round the handle: they are put there once, and from then on it is the wrists,
// the forearms and the elbows that make room for whatever the bat does. So the question asked here is the one an arm
// answers without thinking: with the hand held like this, where does the elbow have to be for the wrist to be at ease?
// Angles are measured the way a physiotherapist measures them, and none leaves the range a healthy arm has.
import { clamp, smooth } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { FARM, FIST, PALM, SLANT, UARM } from './skeleton.ts';

/** What one arm is doing: all in radians. */
export interface ArmState {
  /** the elbow, turned about the line from shoulder to wrist from where it was asked to be */ swivel: number;
  /** the hand about the handle, against the off edge: + round behind the bat */ roll: number;
  /** the slant at which the handle lies across the palm, towards the fingertips on the side of the thumb */ lay: number;
  /** wrist folded towards the palm (+) or laid back (-) */ flex: number;
  /** wrist bent towards the little finger (+) or the thumb (-) */ side: number;
  /** forearm turned from the thumb-up middle: + palm down, - palm up */ twist: number;
  /** the upper arm turned about itself in the shoulder, from the middle of what it can do there: + inwards, - outwards */ turn: number;
  /** angle inside the elbow, pi when straight */ elbow: number;
  /** how ill at ease the arm is: 0 perfectly, 1 what an effort feels like, 4 and more not a thing people do */ strain: number;
  /** which way the elbow points from the line between shoulder and wrist */ pole: Vec3;
}
export const armState = (): ArmState => ({ swivel: 0, roll: 0, lay: SLANT, flex: 0, side: 0, twist: 0, turn: 0, elbow: Math.PI, strain: 0, pole: [0, 0, -1] });

export interface Handle {
  /** middle of the fist on the handle */ at: Vec3;
  /** towards the toe, out of the face, towards the off edge of the blade */ toe: Vec3; face: Vec3; off: Vec3;
}

const RAD = Math.PI / 180;
/** Where each angle is at rest, and how far from there it costs what everything costs at 1. */
const EASY = { flex: -14 * RAD, flexOver: 38 * RAD, side: 9 * RAD, sideOver: 19 * RAD, twist: 8 * RAD, twistOver: 62 * RAD, lay: 0.86, layOver: 0.2 };
/** And where it stops: laid back, folded; to the thumb, to the little finger; palm up, palm down. */
export const LIMIT = { back: -72 * RAD, fold: 76 * RAD, thumb: -24 * RAD, little: 38 * RAD, up: -100 * RAD, down: 98 * RAD, layMin: 0.38, layMax: 1.2 } as const;
/** How far a hand gives on the handle at most: the top one is the anchor, the bottom one slackens into the fingers. */
export const GIVE = { top: 16 * RAD, bottom: 34 * RAD } as const;

/**
 * And the shoulder. Which way the elbow of a bent arm can point is no matter of taste: the bone of the upper arm turns about
 * itself through about 160 degrees and no more, and where the middle of that lies depends on where the arm is. At his side the
 * forearm is half-way between straight ahead and across his belly; lifted out to the side it points ahead and a little up; held
 * out in front, across him and up; above his head, over the crown of it. (From the usual ranges of turning in and out with the
 * arm at the side, at right angles and in front; the middle of them goes from one to the next all but in a straight line.)
 * How far from there batters go was measured on film, on the arms that could be seen whole: nineteen times in twenty the one
 * in front is turned between 32 degrees outwards and 64 inwards and bent between 94 and 157, and it hardly ever leaves the
 * line of its own shoulder to cross the chest; the one behind goes 56 outwards, 34 inwards, bent 80 to 168, and does cross.
 */
const TURN = { front: 14 * RAD, back: -14 * RAD, ease: 55 * RAD, most: 62 * RAD, give: 10 * RAD, end: 72 * RAD };
/** How far round in front of him the upper arm goes, the one in front and the one behind, and how far back; and how sharply an elbow is bent. */
const ACROSS = { front: 16 * RAD, back: 42 * RAD, give: 13 * RAD }, BEHIND = 0.5, FOLD = { ease: 98 * RAD, give: 17 * RAD };
/** the trunk the arms hang on: to his right, up, ahead */ const CHESTX: Vec3 = [0, 0, 0], CHESTY: Vec3 = [0, 0, 1], CHESTZ: Vec3 = [1, 0, 0];
/** Says how the upper chest is turned, before arms are looked at one by one. */
export function onChest(right: Vec3, up: Vec3, ahead: Vec3): void { for (let i = 0; i < 3; i++) { CHESTX[i] = right[i]; CHESTY[i] = up[i]; CHESTZ[i] = ahead[i]; } }
/** The upper arm of the pose last tried. */ export const elbowAt = (): Vec3 => a;
/** What the shoulder thinks of an upper arm along `a` with the forearm along `u`; 0 for no trunk to go by. Leaves the turn in `S`. */
const wrap = (x: number): number => (x > Math.PI ? x - 2 * Math.PI : x < -Math.PI ? x + 2 * Math.PI : x);
/** how far a shoulder is turned from the middle of its range: of the front arm for h 0 */
const away = (S: ArmState, h: number): number => Math.abs(wrap(S.turn - (h === 0 ? TURN.front : TURN.back)));
function shoulder(left: boolean, top: boolean, bent: number, S: ArmState): number {
  const g = left ? -1 : 1, ax = dot(a, CHESTX) * g, ay = dot(a, CHESTY), az = dot(a, CHESTZ), ux = dot(u, CHESTX) * g, uy = dot(u, CHESTY), uz = dot(u, CHESTZ);
  // the middle of its range, at right angles to the arm; and the forearm, seen along the arm
  let mx = -0.69 - 0.31 * ay - 0.18 * az, my = 0.26 * ax + 0.5 * az, mz = 0.36 + 0.61 * ax - 0.57 * ay;
  const h = mx * ax + my * ay + mz * az; mx -= h * ax; my -= h * ay; mz -= h * az;
  S.turn = Math.atan2(ux * (ay * mz - az * my) + uy * (az * mx - ax * mz) + uz * (ax * my - ay * mx), ux * mx + uy * my + uz * mz);
  const far = Math.abs(wrap(S.turn - (top ? TURN.front : TURN.back))), e = far / TURN.ease, o = Math.max(0, far - TURN.most) / TURN.give, flat = ax * ax + az * az;
  const x = Math.max(0, Math.atan2(-ax, Math.abs(az)) - (top ? ACROSS.front : ACROSS.back)) / ACROSS.give, back = Math.max(0, -az - BEHIND) / 0.12;
  const fold = Math.max(0, FOLD.ease - S.elbow) / FOLD.give;
  return (0.8 * e * e + o * o) * bent + x * x * flat + back * back + fold * fold;
}

const u: Vec3 = [0, 0, 0], a: Vec3 = [0, 0, 0], d: Vec3 = [0, 0, 0], p: Vec3 = [0, 0, 0], q: Vec3 = [0, 0, 0], f: Vec3 = [0, 0, 0], n: Vec3 = [0, 0, 0], t: Vec3 = [0, 0, 0], w: Vec3 = [0, 0, 0];
const dot = (x: Vec3, y: Vec3): number => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
const over = (x: number, lo: number, hi: number): number => (x > hi ? x - hi : x < lo ? lo - x : 0);

/** The hand on the handle as its roll and lay have it: fingers `f`, palm `n`, thumb `t`; and from the middle of the fist back to the wrist, `w`. */
function handAt(H: Handle, top: boolean, k: number, roll: number, lay: number): void {
  const cr = Math.cos(roll), sr = Math.sin(roll), c = Math.cos(lay), s = Math.sin(lay), g = top ? -1 : 1;
  for (let i = 0; i < 3; i++) { const v = H.off[i] * cr - H.face[i] * sr; f[i] = s * H.toe[i] - c * v; t[i] = c * H.toe[i] + s * v; n[i] = g * (H.face[i] * cr + H.off[i] * sr); }
  // the fist closes round the handle a little in front of the palm
  const e = 0.006;
  for (let i = 0; i < 3; i++) w[i] = (-f[i] * PALM - n[i] * FIST - t[i] * e) * k;
}

/** The arm with the elbow at `swivel` from `pole` and the hand like this; fills `S` and returns the strain. `left` is which arm it is. */
function pose(H: Handle, J: Vec3, pole: Vec3, top: boolean, left: boolean, k: number, home: number, swivel: number, roll: number, lay: number, S: ArmState): number {
  handAt(H, top, k, roll, lay);
  for (let i = 0; i < 3; i++) d[i] = H.at[i] + w[i] - J[i];
  const l = Math.hypot(d[0], d[1], d[2]) || 1, L1 = UARM * k, L2 = FARM * k, D = clamp(l, Math.abs(L1 - L2) + 0.02, (L1 + L2) * 0.9994);
  for (let i = 0; i < 3; i++) d[i] /= l;
  const g = dot(pole, d); for (let i = 0; i < 3; i++) p[i] = pole[i] - d[i] * g;
  let pl = Math.hypot(p[0], p[1], p[2]); if (pl < 1e-3) { p[0] = -d[2] * d[0]; p[1] = -d[2] * d[1]; p[2] = 1 - d[2] * d[2]; pl = Math.hypot(p[0], p[1], p[2]) || 1; }
  for (let i = 0; i < 3; i++) p[i] /= pl;
  q[0] = d[1] * p[2] - d[2] * p[1]; q[1] = d[2] * p[0] - d[0] * p[2]; q[2] = d[0] * p[1] - d[1] * p[0];
  const cs = Math.cos(swivel), sn = Math.sin(swivel), P = S.pole;
  for (let i = 0; i < 3; i++) P[i] = p[i] * cs + q[i] * sn;
  const cA = clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1), sA = Math.sqrt(1 - cA * cA);
  for (let i = 0; i < 3; i++) { a[i] = d[i] * cA + P[i] * sA; u[i] = (d[i] * D - a[i] * L1) / L2; }
  const ul = Math.hypot(u[0], u[1], u[2]) || 1; for (let i = 0; i < 3; i++) u[i] /= ul;
  const uf = dot(u, f), un = dot(u, n), ut = clamp(dot(u, t), -1, 1);
  S.swivel = swivel; S.roll = roll; S.lay = lay; S.flex = Math.atan2(-un, uf); S.side = Math.asin(ut);
  S.elbow = Math.PI - Math.acos(clamp(dot(a, u), -1, 1));
  // palm against the hinge of the elbow, about the forearm: with the thumb up the two are in line
  const s = left ? 1 : -1, hx = (a[1] * u[2] - a[2] * u[1]) * s, hy = (a[2] * u[0] - a[0] * u[2]) * s, hz = (a[0] * u[1] - a[1] * u[0]) * s, hl = Math.hypot(hx, hy, hz) || 1e-6;
  const px = n[0] - u[0] * un, py = n[1] - u[1] * un, pz = n[2] - u[2] * un;
  S.twist = s * Math.atan2((hy * pz - hz * py) * u[0] + (hz * px - hx * pz) * u[1] + (hx * py - hy * px) * u[2], hx * px + hy * py + hz * pz);
  // with the arm all but straight the shoulder turns the hand as easily as the forearm does
  const free = clamp(hl / 0.5, 0.15, 1), G = top ? GIVE.top : GIVE.bottom;
  const x1 = (S.flex - EASY.flex) / EASY.flexOver, x2 = (S.side - EASY.side) / EASY.sideOver, x3 = ((S.twist - EASY.twist) / EASY.twistOver) * free, x4 = (roll - home) / (0.55 * G), x5 = (lay - EASY.lay) / EASY.layOver;
  const o1 = over(S.flex, LIMIT.back, LIMIT.fold) / (8 * RAD), o2 = over(S.side, LIMIT.thumb, LIMIT.little) / (6 * RAD), o3 = (over(S.twist, LIMIT.up, LIMIT.down) / (14 * RAD)) * free;
  S.strain = x1 * x1 + x2 * x2 + x3 * x3 + 0.7 * x4 * x4 + 0.6 * x5 * x5 + o1 * o1 + o2 * o2 + o3 * o3 + shoulder(left, top, clamp(hl / 0.5 - 0.3, 0, 1), S);
  return S.strain;
}

const trial = armState();
/** Hand and wrist at their easiest for an elbow at `swivel`, going on from the roll and lay in `S`. */
export function easiest(H: Handle, J: Vec3, pole: Vec3, top: boolean, left: boolean, k: number, home: number, swivel: number, S: ArmState, turns = 3): number {
  const G = top ? GIVE.top : GIVE.bottom, h = 0.02;
  let r = clamp(S.roll, home - G, home + G), y = clamp(S.lay, LIMIT.layMin, LIMIT.layMax), c = pose(H, J, pole, top, left, k, home, swivel, r, y, S);
  for (let i = 0; i < turns; i++) {
    const c1 = pose(H, J, pole, top, left, k, home, swivel, r + h, y, trial), c0 = pose(H, J, pole, top, left, k, home, swivel, r - h, y, trial);
    const e1 = pose(H, J, pole, top, left, k, home, swivel, r, y + h, trial), e0 = pose(H, J, pole, top, left, k, home, swivel, r, y - h, trial);
    const gr = (c1 - c0) / (2 * h), hr = Math.max(4, (c1 + c0 - 2 * c) / (h * h)), gy = (e1 - e0) / (2 * h), hy = Math.max(4, (e1 + e0 - 2 * c) / (h * h));
    const r1 = clamp(r - clamp(gr / hr, -0.25, 0.25), home - G, home + G), y1 = clamp(y - clamp(gy / hy, -0.2, 0.2), LIMIT.layMin, LIMIT.layMax), was = c;
    c = pose(H, J, pole, top, left, k, home, swivel, r1, y1, S);
    if (c > was) { c = pose(H, J, pole, top, left, k, home, swivel, r, y, S); break; }
    r = r1; y = y1;
    if (was - c < 1e-3) break;
  }
  return c;
}

/** What both arms need to know about this moment. */
export interface Hold2 {
  /** where the bat is and how it lies: middle of the hands, towards the toe, out of the face, towards the off edge */ p: Vec3; toe: Vec3; face: Vec3; off: Vec3;
  /** the two fists along the handle, top and bottom, and how far each hand is turned about it */ at: [number, number]; home: [number, number];
  /** the two shoulder joints, top hand's first */ joints: readonly [Vec3, Vec3];
  /** where the elbows would like to be */ poles: readonly [Vec3, Vec3];
  /** the back, from the hips to between the shoulder blades */ low: Vec3; high: Vec3;
  /** heading of the chest, rad */ turn: number; /** the upper chest: to his right, up, ahead */ chest: readonly [Vec3, Vec3, Vec3];
  /** how much of the bottom hand's grip has gone */ loose: number;
  /** he is waiting for the ball: the bat stays as he took it, whatever the other hand is off to do */ wait: boolean;
  /** how much it matters to him which way the face looks: 1 as he was told, near 0 with the ball gone and only his wrists to please */ sure: number;
  /** how far the elbows are where they were found to be easiest for the whole of the swing, and best left there, 0..1 */ told: number;
  /** how much he means the face to stay as it is, about the handle: 1 while he holds a dead bat to the bowler */ still?: number;
  /** how quick his arms are about it: 1 in a stroke, less when it is over and there is no hurry */ pace?: number;
  /** how much of a say his hands have in where the bat goes and how it lies: 1 with it held up and waiting, little once it is on its way */ own: number;
  /** how much he wants his arms long: 1 reaching out after the ball he has just hit as hard as he can */ long: number;
  /** 1 for a right-hander, -1 for the other */ m: number; /** size of the man */ k: number;
}

/** How strongly an elbow keeps to where the stroke wants it (the back one, tucked in, more than the one that leads); how far it stays from his spine, and how far his hands do. */
const LIKES = [0.8, 2.4], RIBS = 0.17, CHEST = 0.2, /** what a bent elbow costs him who reaches */ STRETCH = 5;
/** What the hands may do to a bat that has no ball to meet, how readily (cost 1), how far, and how fast: turn it about its handle; carry it ahead, across and up; tip its toe out of the face and off the edge. */
const GIVES = [
  { ease: 1, most: 3.1, rate: 26 }, { ease: 0.09, most: 0.2, rate: 2.2 }, { ease: 0.09, most: 0.2, rate: 2.2 }, { ease: 0.09, most: 0.2, rate: 2.2 }, { ease: 0.32, most: 0.7, rate: 11 }, { ease: 0.32, most: 0.7, rate: 11 },
] as const, STEPS = [0.09, 0.012, 0.012, 0.012, 0.04, 0.04] as const;
const H: Handle = { at: [0, 0, 0], toe: [0, 0, 1], face: [1, 0, 0], off: [0, -1, 0] }, near = armState(), pole: Vec3 = [0, 0, 0], mid: Vec3 = [0, 0, 0], want = [0, 0, 0, 0, 0, 0], tryTo = [0, 0, 0, 0, 0, 0];

/**
 * Both arms on a bat that goes where the stroke takes it. The hands stay where they are on the handle; the elbows go to
 * where wrists and forearms are at ease; and while there is no ball about, the hands lead the bat the way hands do.
 */
export class Arms {
  /** top hand, bottom hand */ readonly s: readonly [ArmState, ArmState] = [armState(), armState()];
  /** the elbows, seen from the chest */ private readonly was: readonly [Vec3, Vec3] = [[0, 0, -1], [0, 0, -1]];
  /** what the hands make of the bat that the stroke gave them, as in GIVES; places are seen from the chest */ readonly give = [0, 0, 0, 0, 0, 0];
  /** the bat as it was left a moment ago: towards the toe, out of the face */ private readonly toe: Vec3 = [0, 0, 1]; private readonly face: Vec3 = [1, 0, 0];
  /** from shoulder to hand as it was a moment ago, seen from the chest */ private readonly line: readonly [Vec3, Vec3] = [[0, 0, 0], [0, 0, 0]];
  /** the bat as the stroke last asked for it */ private readonly led0 = [0, 0, 0, 0, 0, 0];
  private beat = 0; private last = 0; private fresh = true;

  again(): void { this.fresh = true; this.give.fill(0); }
  /** The bat as it is after all: `p`, `toe` and `face` changed by as much of the hands' share as there is in `free`. */
  lead(p: Vec3, toe: Vec3, face: Vec3, off: Vec3, turn: number, free: number, give: readonly number[] = this.give): void {
    const c = Math.cos(turn), s = Math.sin(turn);
    p[0] += (give[1] * c - give[2] * s) * free; p[1] += (give[1] * s + give[2] * c) * free; p[2] += give[3] * free;
    spin(toe, face, give[4] * free); spin(toe, off, give[5] * free); spin(face, off, give[0] * free);
  }

  /** Strain of one arm with the elbow at `swivel` from `pole`, hand and wrist made easy for it. */
  private cost(q: Hold2, h: number, swivel: number, S: ArmState, turns: number): number {
    const left = (h === 0) === (q.m > 0), J = q.joints[h];
    let c = easiest(H, J, pole, h === 0, left, q.k, q.home[h], swivel, S, turns);
    const want = q.poles[h], P = S.pole, wl = Math.hypot(want[0], want[1], want[2]) || 1;
    c += (LIKES[h] + 3 * q.told) * (1 - (P[0] * want[0] + P[1] * want[1] + P[2] * want[2]) / wl);
    // elbow and hand, against the back
    const e = clear(q, J[0] + a[0] * UARM * q.k, J[1] + a[1] * UARM * q.k, J[2] + a[2] * UARM * q.k, RIBS), g = clear(q, H.at[0], H.at[1], H.at[2], CHEST);
    return c + e * e + g * g;
  }
  /** The bat after the hands' share `x`, for both arms to be tried on. */
  private led(q: Hold2, free: number, x: readonly number[]): void {
    for (let i = 0; i < 3; i++) { mid[i] = q.p[i]; H.toe[i] = q.toe[i]; H.face[i] = q.face[i]; H.off[i] = q.off[i]; }
    this.lead(mid, H.toe, H.face, H.off, q.turn, free, x);
  }
  private onto(q: Hold2, h: number): void {
    for (let i = 0; i < 3; i++) H.at[i] = mid[i] + H.toe[i] * q.at[h];
    const w = this.was[h], c = Math.cos(q.turn), s = Math.sin(q.turn); pole[0] = w[0] * c - w[1] * s; pole[1] = w[0] * s + w[1] * c; pole[2] = w[2];
    // the whole arm has swung round with the hand, and the elbow with it: the same way out from the arm as before
    const o = this.line[h], J = q.joints[h]; if (o[0] === 0 && o[1] === 0 && o[2] === 0) return;
    let x = H.at[0] - J[0], y = H.at[1] - J[1], z = H.at[2] - J[2]; const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
    const a0 = o[0] * c - o[1] * s, a1 = o[0] * s + o[1] * c, a2 = o[2], vx = a1 * z - a2 * y, vy = a2 * x - a0 * z, vz = a0 * y - a1 * x, k = a0 * x + a1 * y + a2 * z;
    if (k < -0.9) return;
    const g = (vx * pole[0] + vy * pole[1] + vz * pole[2]) / (1 + k), p0 = pole[0], p1 = pole[1], p2 = pole[2];
    pole[0] = p0 * k + vy * p2 - vz * p1 + vx * g; pole[1] = p1 * k + vz * p0 - vx * p2 + vy * g; pole[2] = p2 * k + vx * p1 - vy * p0 + vz * g;
  }
  /** The way round for an elbow that has far to go: `by` as it stands, or the other way about, whichever an arm can do. */
  private round(q: Hold2, h: number, by: number): number {
    if (Math.abs(by) < 0.9) return by;
    const other = by - Math.sign(by) * 2 * Math.PI, load = (a: number): number => { let c = 0; for (const f of [0.25, 0.5, 0.75]) { near.roll = q.home[h]; near.lay = SLANT; c += Math.min(40, this.cost(q, h, a * f, near, 0)); } return c; };
    return load(by) + 2 * Math.abs(by) <= load(other) + 2 * Math.abs(other) ? by : other;
  }

  /**
   * `free` 0..1: how far the hands may lead the bat; 0 with the ball there. `dt` 0 or less finds them from nothing.
   * Returns the strain of the worse arm.
   */
  solve(q: Hold2, free: number, dt: number): number {
    const fresh = this.fresh || !(dt > 0 && dt < 0.12), S = this.s, G = this.give; onChest(...q.chest);
    if (fresh) {
      this.line[0].fill(0); this.line[1].fill(0);
      for (let h = 0; h < 2; h++) { const w = q.poles[h], c = Math.cos(q.turn), s = Math.sin(q.turn), W = this.was[h]; W[0] = w[0] * c + w[1] * s; W[1] = -w[0] * s + w[1] * c; W[2] = w[2]; S[h].roll = q.home[h]; S[h].lay = SLANT; }
      G.fill(0);
    }
    // (with the ball there the hands have no say; what they do afterwards starts from the bat as it is)
    if (free <= 0) G.fill(0);
    const r0 = [S[0].roll, S[1].roll], y0 = [S[0].lay, S[1].lay], at: [number, number] = [0, 0], x = want;
    for (let i = 0; i < 6; i++) x[i] = i ? clamp(G[i], -GIVES[i].most * q.own, GIVES[i].most * q.own) : G[i];
    // The blade goes on from how it was lying in his hands, whatever the stroke would have it do about its handle.
    let phi = G[0];
    if (!fresh && free > 0.2 && q.sure < 0.99) {
      this.led(q, free, G); carry(this.toe, this.face, H.toe, bent);
      const go = Math.atan2(dot(bent, H.off), dot(bent, H.face)) / free, k = 1 - q.sure;
      phi = clamp(G[0] + clamp(go, -1.2, 1.2) * k, -GIVES[0].most, GIVES[0].most); x[0] = phi;
    }
    // (where it was all worked out beforehand they add little to it)
    const firm = (1 + 1.5 * q.told + 4 * (q.still ?? 0)) / (GIVES[0].ease * (1 + 5 * (1 - q.sure)));
    // (but not with the bat on the move: taking turns, one half would undo what the other did, and the arms would shiver)
    let go = 0; for (let i = 0; i < 3; i++) { go = Math.max(go, Math.abs(q.toe[i] - this.led0[i]), Math.abs(q.p[i] - this.led0[i + 3])); this.led0[i] = q.toe[i]; this.led0[i + 3] = q.p[i]; }
    const calm = !fresh && this.last < 3 && q.told === 0 && go < 0.12 * dt; this.beat = fresh ? 0 : 1 - this.beat;
    const plan = [0, 0]; let led = 9;
    let worst = 0;
    // (at ease one look is enough, from where he was a moment ago)
    for (let n = 0; n < (fresh ? 7 : worst > 2.2 ? 2 : 1); n++) {
      this.led(q, free, x);
      for (let h = 0; h < 2; h++) {
        this.onto(q, h);
        // the elbow: how the ease of the arm changes to either side of it, and straight to where it is best
        let best = this.cost(q, h, at[h], S[h], 1);
        if (n === 0 && !fresh && q.told > 0.4) {
          // the swing has been thought through: the elbow goes along with that
          const w = q.poles[h], P = S[h].pole, J = q.joints[h]; let x0 = H.at[0] - J[0], y1 = H.at[1] - J[1], z = H.at[2] - J[2]; const l = Math.hypot(x0, y1, z) || 1; x0 /= l; y1 /= l; z /= l;
          const g = w[0] * x0 + w[1] * y1 + w[2] * z, wx = w[0] - x0 * g, wy = w[1] - y1 * g, wz = w[2] - z * g, far = Math.hypot(wx, wy, wz) / (Math.hypot(w[0], w[1], w[2]) || 1);
          if (far > 0.25) {
            const cx = P[1] * wz - P[2] * wy, cy = P[2] * wx - P[0] * wz, cz = P[0] * wy - P[1] * wx, by = Math.atan2(cx * x0 + cy * y1 + cz * z, P[0] * wx + P[1] * wy + P[2] * wz);
            at[h] = plan[h] = by * q.told; led = 0.3 + 3 * (1 - q.told); near.roll = S[h].roll; near.lay = S[h].lay; best = this.cost(q, h, at[h], S[h], 1);
            // (it was thought through for a ball of the usual height: where this one would have the shoulder turned further than it goes, not all the way)
            for (let i = 0; i < 3; i++) {
              const far = away(S[h], h); if (far < TURN.end) break;
              let to = 0, b = far; for (const g of [-0.22, 0.22]) { near.roll = S[h].roll; near.lay = S[h].lay; this.cost(q, h, at[h] + g, near, 0); const v = away(near, h); if (v < b) { b = v; to = g; } }
              if (to === 0) break;
              at[h] = plan[h] += to * clamp((far - TURN.end + 0.05) / Math.max(0.05, far - b), 0.3, 2.5); best = this.cost(q, h, at[h], S[h], 1);
            }
          }
        }
        if (fresh && n === 0) {
          for (let w = 1.6; w > 0.05; w *= 0.5) for (const g of [-w, w]) { near.roll = S[h].roll; near.lay = S[h].lay; const c = this.cost(q, h, at[h] + g, near, 1); if (c < best) { best = c; at[h] += g; copy(near, S[h]); break; } }
        } else {
          near.roll = S[h].roll; near.lay = S[h].lay;
          const e = 0.1, c1 = this.cost(q, h, at[h] + e, near, 0), c0 = this.cost(q, h, at[h] - e, near, 0), g = (c1 - c0) / (2 * e), k = (c1 + c0 - 2 * best) / (e * e);
          let go = clamp(k > 0.5 ? -g / k : -Math.sign(g) * 0.35, -0.35, 0.35); if (led < 9) go = clamp(at[h] + go, plan[h] - led, plan[h] + led) - at[h];
          for (let tries = 0; tries < 2 && Math.abs(go) > 0.004; tries++, go *= 0.4) { near.roll = S[h].roll; near.lay = S[h].lay; const c = this.cost(q, h, at[h] + go, near, 1); if (c < best) { best = c; at[h] += go; copy(near, S[h]); break; } }
        }
        worst = Math.max(worst, best);
        // caught on the wrong side of his own arm: all the way round, then
        if (n === 0 && best > 5 && !(q.told > 0.4 && !fresh)) {
          let to = 0, c1 = best - 2.5;
          for (let g = 1; g < 8; g++) { near.roll = q.home[h]; near.lay = SLANT; const c = this.cost(q, h, at[h] + g * 0.7854, near, 1); if (c < c1) { c1 = c; to = g > 4 ? g - 8 : g; } }
          if (to !== 0) { at[h] = this.round(q, h, at[h] + to * 0.7854); this.cost(q, h, at[h], S[h], 1); }
        }
      }
      // (while he waits with one hand seeing to his pads, the other just holds the bat where it is)
      if (free > 0 && !(q.wait && q.loose > 0 && !fresh)) {
        // the bat: whichever way eases both
        const sum = (y: readonly number[]): number => {
          let c = 0; for (let i = 0; i < 6; i++) { const e = i ? y[i] / (GIVES[i].ease * q.own) : y[0] * firm; c += 0.5 * e * e; }
          this.led(q, free, y);
          for (let h = 0; h < 2; h++) { this.onto(q, h); near.roll = S[h].roll; near.lay = S[h].lay; let e = this.cost(q, h, at[h], near, 0); if (q.long > 0) e += q.long * STRETCH * (Math.PI - near.elbow) ** 2; c += e * (h ? 1 - q.loose : 1); }
          return c;
        };
        let c0 = sum(x);
        // both wrists at the end of what they can do: the face has gone the wrong way round, and the other way is easier
        if (n === 0 && c0 > 9 && free > 0.3 && (fresh || !q.wait)) {
          const y = tryTo; let c1 = c0 * 0.6, to = 0, t0 = 0, t1 = 0;
          for (let j = 0; j < 6; j++) y[j] = x[j];
          for (let n1 = -2; n1 <= 2; n1++) {
            const v = clamp(x[0] + n1 * 0.7, -GIVES[0].most, GIVES[0].most); y[0] = v; this.led(q, free, y); let c = 0.5 * (v * firm) ** 2; const b = [0, 0];
            for (let h = 0; h < 2; h++) { let c2 = 1e9; this.onto(q, h); for (let g = 0; g < 8; g++) { near.roll = q.home[h]; near.lay = SLANT; const e = this.cost(q, h, at[h] + g * 0.7854, near, 1); if (e < c2) { c2 = e; b[h] = g > 4 ? g - 8 : g; } } c += c2 * (h ? 1 - q.loose : 1); }
            if (c < c1) { c1 = c; to = v; t0 = b[0]; t1 = b[1]; }
          }
          if (c1 < c0 * 0.6) { x[0] = to; at[0] += t0 * 0.7854; at[1] += t1 * 0.7854; this.led(q, free, x); for (let h = 0; h < 2; h++) { this.onto(q, h); S[h].roll = q.home[h]; this.cost(q, h, at[h], S[h], 2); } c0 = sum(x); }
        }
        for (let i = 0; i < 6; i++) {
          // (at ease, half of the ways to give at a time are enough)
          if (calm && (i + this.beat) % 2) continue;
          const e = STEPS[i], y = tryTo; for (let j = 0; j < 6; j++) y[j] = x[j];
          y[i] = x[i] + e; const c1 = sum(y); y[i] = x[i] - e; const c2 = sum(y), g = (c1 - c2) / (2 * e), k = (c1 + c2 - 2 * c0) / (e * e), most = 3.5 * e;
          const lim = GIVES[i].most * (i ? q.own : 1);
          y[i] = clamp(x[i] + clamp(k > 1 / (GIVES[i].ease * GIVES[i].ease) ? -g / k : -Math.sign(g) * most, -most, most), -lim, lim);
          const c = sum(y); if (c < c0) { c0 = c; x[i] = y[i]; }
        }
      }
    }
    const f = fresh ? 1 : 1 - Math.exp(-60 * dt), pace = q.pace ?? 1, rate = fresh ? 9 : 6 * dt, swing = fresh ? 9 : (26 + 14 * q.told) * pace * dt;
    G[0] = phi;
    for (let i = 0; i < 6; i++) { const most = fresh ? 9 : GIVES[i].rate * (i && !q.wait ? 1 : pace) * dt; G[i] += clamp((x[i] - G[i]) * f, -most, most); }
    this.led(q, free, G);
    worst = 0;
    for (let h = 0; h < 2; h++) {
      this.onto(q, h);
      const roll = r0[h] + clamp((S[h].roll - r0[h]) * f, -rate, rate), lay = y0[h] + clamp((S[h].lay - y0[h]) * f, -rate, rate);
      // (a straight arm has no elbow to speak of: nothing makes it hurry round)
      const w = swing * (fresh ? 1 : 0.3 + 0.7 * smooth(3.02, 2.6, S[h].elbow)); S[h].roll = roll; S[h].lay = lay; this.cost(q, h, clamp(at[h], -w, w), S[h], 0); worst = Math.max(worst, S[h].strain * (h ? 1 - q.loose : 1));
      const P = S[h].pole, c = Math.cos(q.turn), s = Math.sin(q.turn), W = this.was[h]; W[0] = P[0] * c + P[1] * s; W[1] = -P[0] * s + P[1] * c; W[2] = P[2];
      const J = q.joints[h], o = this.line[h], x0 = H.at[0] - J[0], y1 = H.at[1] - J[1], z = H.at[2] - J[2], l = Math.hypot(x0, y1, z) || 1; o[0] = (x0 * c + y1 * s) / l; o[1] = (-x0 * s + y1 * c) / l; o[2] = z / l;
    }
    for (let i = 0; i < 3; i++) { this.toe[i] = H.toe[i]; this.face[i] = H.face[i]; }
    this.fresh = false; this.last = worst;
    return worst;
  }
  /** Where the wrist of a hand on the bat of `q`, already led, comes to be. */
  wrist(q: Hold2, h: number, out: Vec3): Vec3 {
    this.led(q, 0, this.give); for (let i = 0; i < 3; i++) H.at[i] = mid[i] + H.toe[i] * q.at[h];
    handAt(H, h === 0, q.k, this.s[h].roll, this.s[h].lay); for (let i = 0; i < 3; i++) out[i] = H.at[i] + w[i]; return out;
  }
  /** Which way fingers and palm of a hand point, for the skeleton: on the blade as it is in `q`, already led. */
  hand(q: Hold2, h: number, fingers: Vec3, palm: Vec3): void {
    this.led(q, 0, this.give); handAt(H, h === 0, q.k, this.s[h].roll, this.s[h].lay);
    for (let i = 0; i < 3; i++) { fingers[i] = f[i]; palm[i] = n[i]; }
  }
}
const bent: Vec3 = [0, 0, 0];
/** `v`, at right angles to `a`, taken along the shortest way when `a` becomes `b`. */
function carry(a: Vec3, v: Vec3, b: Vec3, out: Vec3): void {
  const c = dot(a, b), k = dot(v, b) / Math.max(0.05, 1 + c); for (let i = 0; i < 3; i++) out[i] = v[i] - k * (a[i] + b[i]);
}
/** Turns two axes at right angles by `d` in the plane they make, the first towards the second. */
function spin(x: Vec3, y: Vec3, d: number): void { if (d === 0) return; const c = Math.cos(d), s = Math.sin(d); for (let i = 0; i < 3; i++) { const a = x[i], b = y[i]; x[i] = a * c + b * s; y[i] = b * c - a * s; } }
/** How far inside `r` of his back a point is, in units of 3 cm. */
function clear(q: Hold2, ex: number, ey: number, ez: number, r: number): number {
  const L = q.low, U = q.high, x = U[0] - L[0], y = U[1] - L[1], z = U[2] - L[2], g = clamp(((ex - L[0]) * x + (ey - L[1]) * y + (ez - L[2]) * z) / (x * x + y * y + z * z || 1), 0, 1);
  return Math.max(0, r * q.k - Math.hypot(ex - L[0] - x * g, ey - L[1] - y * g, ez - L[2] - z * g)) / 0.03;
}
function copy(A: ArmState, B: ArmState): void { B.swivel = A.swivel; B.roll = A.roll; B.lay = A.lay; B.flex = A.flex; B.side = A.side; B.twist = A.twist; B.turn = A.turn; B.elbow = A.elbow; B.strain = A.strain; for (let i = 0; i < 3; i++) B.pole[i] = A.pole[i]; }

/** Where the wrist of a hand held in the way it was put there is, from the middle of its fist, and which way fingers and palm look. */
export function wristOf(hold: Handle, top: boolean, k: number, roll: number, out: Vec3, fingers?: Vec3, palm?: Vec3): Vec3 {
  handAt(hold, top, k, roll, EASY.lay);
  for (let i = 0; i < 3; i++) { out[i] = hold.at[i] + w[i]; if (fingers) fingers[i] = f[i]; if (palm) palm[i] = n[i]; }
  return out;
}
