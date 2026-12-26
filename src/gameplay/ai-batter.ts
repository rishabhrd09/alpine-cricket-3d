// The computer batter. It reads the ball with human error, weighs every stroke it could play against the field and the
// state of the match, and then has to execute: the bat follows the same planner and the same physics as the player's.
//
// Two things decide its fate. The choice: runs on offer minus the price of getting out. And the execution: timing, and how
// much of the ball's late movement (swing, seam, turn, uneven bounce) it managed to follow.
import { DEG, clamp, clamp01, gauss, lerp, smooth, wrapAngle } from '../core/math.ts';
import type { Rng, Vec3 } from '../core/math.ts';
import { STROKES, chooseStroke, isCross } from '../physics/cricket-swing.ts';
import type { BallPath, BallRead, Stroke } from '../physics/cricket-swing.ts';
import type { Delivery } from '../physics/cricket-bowling.ts';
import { offSign } from '../physics/cricket-rules.ts';
import type { Hand } from '../physics/cricket-rules.ts';
import { ROPE } from './fields.ts';
import type { Spot } from './fields.ts';
import type { Player } from './teams.ts';
import type { Situation } from './situation.ts';
import { setness } from './situation.ts';
import { SIGNATURE_BATTING } from '../characters/signature-batting.ts';

export interface BatContext {
  player: Player; hand: Hand; faced: number;
  sit: Situation;
  delivery: Delivery;
  /** what the ball will do, and what it looks like doing: the difference is the late movement */ path: BallPath; ghost: BallPath;
  /** fielders, pitch frame */ field: readonly Spot[];
  keeperUp: boolean; freeHit: boolean;
  /** he is out to hit this one whatever it is, and has moved so far to leg (+) as it was bowled */ bold?: boolean; moved?: number;
  /** the last few strokes he has played, latest last */ lately?: readonly Stroke['kind'][];
  rng: Rng;
}
export interface BatDecision {
  kind: 'leave' | 'duck' | 'stroke';
  stroke: Stroke | null;
  /** metres down the pitch */ advance: number;
  /** execution errors: seconds late (+) or early (-), metres */ timing: number; lateral: number; height: number; edge: number;
  assist: number;
  /** he got hold of it as he meant to */ clean: boolean;
}

const _a: Vec3 = [0, 0, 0], _b: Vec3 = [0, 0, 0];

/** What a batter makes of the ball: where it will pitch and where it will be when it reaches him. */
export function readBall(path: BallPath, hand: Hand, spin: boolean, noise = 0, rng: Rng | null = null): BallRead {
  const at = path.bounceX > 7.5 ? 1.0 : 1.5, t = path.timeAtX(at), n = (): number => (rng && noise ? gauss(rng) * noise : 0);
  if (!Number.isFinite(t)) return { bounceX: path.bounceX, line: 0, height: 0.4, spin };
  path.at(t, _a);
  return { bounceX: path.bounceX + n() * 3.2, line: _a[1] * offSign(hand) + n(), height: Math.max(0.05, _a[2] + n() * 0.8), spin };
}

/** Direction a ball of this line and length wants to go, field degrees. */
function natural(line: number, short: boolean): number {
  if (short) return line > 0.22 ? lerp(80, 95, clamp01((line - 0.22) / 0.6)) : line > -0.12 ? lerp(-55, -85, clamp01((0.22 - line) / 0.34)) : -120;
  if (line > 0.12) return lerp(22, 82, smooth(0.12, 0.85, line));
  if (line > -0.1) return lerp(-24, 22, (line + 0.1) / 0.22);
  return lerp(-24, -125, smooth(0.1, 0.42, -line));
}

/**
 * How far a stroke goes against the ball, degrees. Straight strokes follow the line; a pull, a sweep or a swing over
 * midwicket turns nearly any ball that is not wide, which is why so many runs in a short game come on the leg side.
 * With a day to bat, nobody plays across a straight one.
 */
function against(aim: number, nat: number, line: number, short: boolean, spin: boolean, lofted: boolean, tempo: number): number {
  let bend = Math.abs(wrapAngle((aim - nat) * DEG)) / DEG;
  if (aim < -20 && aim > -130 && line < 0.6) {
    const across = short ? -72 : spin ? -60 : -44, give = short ? 0.2 : spin ? 0.12 : 0.06;
    bend = Math.min(bend, 0.75 * Math.abs(aim - across) + (short ? 4 : 14) + 34 * (1 - smooth(0.1, 0.65, tempo)) + 48 * Math.max(0, line - give));
  }
  // run off an open face behind point, all it needs is a little width and late hands
  if (!lofted && !spin && aim > 100) bend = Math.min(bend, 0.5 * Math.abs(aim - 128) + 12 + 44 * (1 - smooth(0.12, 0.42, line)));
  // over extra cover he has to make room first
  if (lofted && aim > 20 && aim < 75 && !short) bend += 26 * (1 - smooth(0.25, 0.7, line));
  return bend;
}

/** Metres to the rope from the striker in a direction. */
export function ropeDistance(angle: number, hand: Hand): number {
  const c = Math.cos(angle * DEG), s = Math.sin(angle * DEG) * offSign(hand);
  let lo = 0, hi = 90;
  for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (ROPE.k(c * m, s * m) < 1) lo = m; else hi = m; }
  return lo;
}

/** How a hit ball slows on the grass: metres gone after t seconds. */
const rolled = (v: number, t: number): number => { const k = v < 15 ? 0.34 : 0.28; return (v * (1 - Math.exp(-k * t))) / k; };

/** Runs from one exact line along the ground: how soon somebody cuts it off, and what can be run before it comes back. */
function lineValue(dir: number, v: number, field: readonly Spot[], rope: number): number {
  const c = Math.cos(dir), s = Math.sin(dir);
  let back = Infinity;
  for (const [x, y] of field) {
    const along = x * c + y * s, off = Math.abs(-x * s + y * c);
    if (along < -6) continue;
    for (let t = 0.3; t < 6.5; t += 0.18) {
      const r = rolled(v, t);
      if (r > rope) break;
      if (Math.hypot(along - r, off) > 0.7 + 6.1 * Math.max(0, t - 0.45) + (v > 14 ? 0.7 : 0)) continue;
      const bx = c * r, by = s * r, home = Math.min(Math.hypot(bx, by), Math.hypot(bx - 20.1, by));
      back = Math.min(back, t + 0.62 + home / 27);
      break;
    }
  }
  if (rolled(v, 6.5) > rope && back === Infinity) return 4;
  // a run takes three seconds and a bit; a close one is turned down as often as not
  const n = (Math.min(back, 11) - 0.35) / 3.0;
  return Math.min(3, n < 1 ? smooth(0.86, 1.1, n) : 1 + smooth(1.95, 2.2, n) + smooth(3, 3.3, n));
}
/** Runs a ground stroke in this direction is worth against the field, allowing for how closely a batter can place it. */
export function groundValue(angle: number, speed: number, field: readonly Spot[], hand: Hand): number {
  const os = offSign(hand), rope = ropeDistance(angle, hand);
  let v = 0;
  for (const [d, w] of [[-13, 0.29], [0, 0.42], [13, 0.29]] as const) v += w * lineValue((angle + d) * DEG * os, speed, field, rope);
  return v;
}
/** What a lofted stroke is worth: how often it is struck clean (`clean`), how far it then carries, who is waiting. */
export function loftValue(angle: number, carry: number, clean: number, field: readonly Spot[], hand: Hand): { runs: number; caught: number } {
  const os = offSign(hand), rope = ropeDistance(angle, hand), dir = angle * DEG * os, poor = 1 - clean;
  let runs = 0, caught = 0;
  for (const [k, p] of [[1.06, clean * 0.55], [0.92, clean * 0.45], [0.6, poor * 0.36], [0.34, poor * 0.24]] as const) {
    const R = carry * k;
    if (R > rope + 1.5) { runs += 6 * p; continue; }
    const lx = Math.cos(dir) * R, ly = Math.sin(dir) * R, hang = 1.3 + R / 26;
    let d = Infinity;
    for (const [x, y] of field) d = Math.min(d, Math.hypot(x - lx, y - ly) - 4.5 * Math.max(0, hang - 0.75));
    if (d < 0) caught += p * 0.85;
    else runs += p * (d > 6 && R > 30 ? 3.4 : d > 2.5 ? 2 : 1);
  }
  return { runs, caught };
}

/** Speed off the middle of the bat, m/s, and how far that carries when lifted. */
export const exitSpeed = (bat: number, ball: number): number => 1.3 * (bat + ball) - ball;
export const carryOf = (exit: number): number => Math.max(6, 3.0 * (exit - 8.3));

const AIMS = [-165, -140, -120, -100, -84, -66, -50, -34, -18, -6, 6, 18, 34, 50, 66, 84, 100, 120, 142];
/** How hard each stroke is to play, 1 for a straight bat to a half-volley. */
const HARD: Partial<Record<Stroke['kind'], number>> = { defence: 0.5, backdefence: 0.55, drive: 0.9, ondrive: 1.1, coverdrive: 1.05, squaredrive: 1.2, latecut: 1.25, cut: 1.05, pull: 1.15, hook: 1.4, glance: 0.85, flick: 0.95, sweep: 1.2, reversesweep: 1.6, scoop: 1.75, loft: 1.25, slogsweep: 1.45, insideout: 1.4, punch: 0.95, steer: 1.15, uppercut: 1.5, pickup: 1.3, slog: 1.4, frontpull: 1.25, jab: 1.1, swat: 1.4, switchhit: 1.7, reverseramp: 1.75, paddle: 1.25 };

type SwungKind = Exclude<Stroke['kind'], 'leave' | 'duck'>;

/**
 * How little a ball suits a stroke, 0 for the one it is made for to 1 and more. Coaches put it as rules: drive the ball that
 * is there to be driven, cut the one that gives you room, pull what is short, sweep what is full, and stay away from the rest.
 */
export function awkward(kind: Stroke['kind'], b: BallRead, power: number, fast = 0): number {
  const x = b.bounceX, o = b.line, h = b.height, up = b.spin ? smooth(3.1, 4.7, x) : smooth(4.9, 7, x), firm = 0.35 + 0.65 * smooth(0.04, 0.4, power);
  switch (kind) {
    // on the up, away from the body, across the line of a straight one
    case 'drive': return firm * 0.85 * up + 0.5 * smooth(0.3, 0.6, o);
    case 'coverdrive': return firm * 0.95 * up + 0.7 * (1 - smooth(0.02, 0.22, o)) + 0.25 * smooth(0.6, 0.9, o);
    case 'squaredrive': return firm * 0.8 * up + 0.9 * (1 - smooth(0.18, 0.5, o));
    case 'ondrive': return firm * 0.9 * up + 0.8 * smooth(0.05, 0.3, o);
    case 'punch': return firm * 0.25 + 0.3 * smooth(1.15, 1.5, h);
    case 'loft': return 0.75 * up + 0.4 * smooth(0.35, 0.7, o);
    case 'insideout': return 0.7 * up + 0.4 * (1 - smooth(-0.1, 0.25, o));
    case 'slog': case 'slogsweep': return 0.4 * (b.spin ? smooth(4.6, 5.8, x) : smooth(6, 7.8, x)) + 0.8 * smooth(0.12, 0.48, o);
    case 'flick': case 'pickup': return 0.95 * smooth(0, 0.28, o) + 0.35 * smooth(1.05, 1.4, h);
    case 'glance': return 0.9 * smooth(-0.02, 0.2, o) + 0.4 * fast * smooth(1, 1.35, h);
    case 'pull': return 0.8 * (1 - (b.spin ? smooth(4.8, 5.8, x) : smooth(7.3, 8.7, x))) + 0.75 * smooth(0.35, 0.75, o) + 0.5 * smooth(1.3, 1.7, h) + 0.42 * fast;
    case 'frontpull': return 0.8 * (1 - smooth(6.1, 7.2, x)) + 0.4 * smooth(8.2, 9.4, x) + 0.7 * smooth(0.35, 0.75, o) + 0.6 * smooth(1.05, 1.35, h) + 0.36 * fast;
    case 'jab': return 0.75 * (1 - smooth(6.6, 7.9, x)) + 0.7 * smooth(0.28, 0.6, o) + 0.5 * smooth(1.15, 1.5, h) + 0.24 * fast;
    case 'swat': return 0.2 + 0.6 * (1 - smooth(5.6, 7, x)) + 0.45 * smooth(0.4, 0.75, o) + 0.6 * smooth(1.35, 1.7, h) + 0.2 * fast;
    case 'switchhit': return 0.4 + 0.7 * smooth(5, 6.4, x) + 0.4 * smooth(0.5, 0.8, o) + 0.3 * fast;
    case 'hook': return 0.35 + 0.9 * (1 - smooth(1.15, 1.4, h)) + 0.7 * smooth(1.6, 1.95, h) + 0.5 * smooth(0.25, 0.5, o) + 0.5 * fast;
    case 'cut': return 1.1 * (1 - smooth(0.2, 0.46, o)) + 0.7 * (1 - (b.spin ? smooth(4.4, 5.6, x) : smooth(6.8, 9, x))) + 0.4 * smooth(1.3, 1.6, h);
    case 'latecut': case 'steer': return 0.8 * (1 - smooth(0.1, 0.34, o));
    case 'uppercut': return 0.8 * (1 - smooth(1.05, 1.35, h)) + 0.6 * (1 - smooth(0.15, 0.4, o));
    case 'sweep': case 'paddle': return 0.9 * smooth(4.7, 5.7, x) + 0.5 * smooth(0.3, 0.6, o) + 0.3 * (1 - smooth(0.8, 1.6, x));
    case 'reversesweep': return 0.45 + 0.9 * smooth(4.7, 5.7, x) + 0.5 * smooth(0.35, 0.6, o);
    default: return 0;
  }
}

/** The share of the time a batter middles a stroke. `mode`: 0 pushed, 1 struck along the ground, 2 lofted. */
export function cleanStrike(skill: number, threat: number, hard: number, mode: 0 | 1 | 2, bend: number, defend = false): number {
  if (defend) return clamp(lerp(0.66, 0.985, skill) - 0.12 * threat, 0.3, 0.985);
  const base = mode === 2 ? lerp(0.3, 0.8, skill) - 0.34 * threat : mode === 1 ? lerp(0.5, 1.03, skill) - 0.24 * threat : lerp(0.6, 1.02, skill) - 0.15 * threat;
  return clamp(base - 0.16 * (hard - 1) - 0.1 * (bend / 40) ** 2, 0.06, 0.97);
}

export function decideBat(c: BatContext): BatDecision {
  const { player, hand, sit, delivery, rng } = c, own = player.signature ? SIGNATURE_BATTING[player.signature] : undefined, set = setness(c.faced), skill = clamp01(player.bat * lerp(0.86, 1.04, set)), spin = delivery.spin;
  const read = readBall(c.ghost, hand, spin, lerp(0.075, 0.02, skill), rng), wideOf = read.line, bold = c.bold ?? false, fast = smooth(95, 150, delivery.kmh);
  read.line += c.moved ?? 0;
  const tempo = c.freeHit ? 1 : bold ? Math.max(0.9, sit.tempo) : clamp01(sit.tempo + (player.attack - 0.58) * 0.45 - (1 - set) * 0.14 * (1 - sit.tempo)), cost = c.freeHit ? 1.2 : sit.wicketCost * lerp(0.55, 1.12, skill);
  const o = read.line, h = read.height, short = read.bounceX > 8 || (!spin && h > 1.05) || (spin && read.bounceX > 5.6), fullToss = !(read.bounceX > 0.4);
  const nat = natural(o, short);

  // how good a ball it is: movement and length that ask questions, or not
  // (a quick one hit into the pitch just short of a length climbs at the splice: no gift either, and played from the crease with a straight bat)
  const ideal = spin ? 4.2 : 6.6, splice = spin ? 0 : 0.8 * lerp(0.5, 1, fast) * smooth(6.6, 7.6, read.bounceX) * (1 - smooth(9.2, 10.4, read.bounceX));
  const good = Math.max(splice, Math.exp(-(((read.bounceX - ideal) / (spin ? 1.3 : 1.5)) ** 2))), yorker = read.bounceX > 0.3 && read.bounceX < 2.1 && !fullToss ? 1 - Math.abs(read.bounceX - 1.2) / 1.2 : 0;
  const threat = clamp01(0.12 + 0.55 * good + 0.75 * yorker + 0.2 * fast - (fullToss ? 0.2 : 0) + (h > 1.35 ? 0.3 : 0));
  // where he expects it to finish decides whether it can be left
  const ts = c.ghost.timeAtX(0.1), end = Number.isFinite(ts) ? (c.ghost.at(ts, _a), _a[1] * offSign(hand) + gauss(rng) * lerp(0.07, 0.025, skill)) : o, over = Number.isFinite(ts) ? _a[2] : h;
  const onStumps = Math.abs(end) < 0.19 && over < 0.86;

  // what the state of the game asks for: the same ball is left alone on the first morning and hit for six in the last over
  const urge = { leave: lerp(0.38, -0.5, smooth(0, 0.6, tempo)), defend: lerp(0.48, -0.5, smooth(0, 0.75, tempo)), push: lerp(0.12, 0.05, tempo), strike: lerp(-0.6, 0.45, smooth(0.28, 0.88, tempo)), loft: lerp(-2.1, -1, smooth(0.14, 1, tempo)) };

  interface Option { stroke: Stroke | null; duck?: boolean; u: number; clean: number }
  const options: Option[] = [];
  // leaving it alone
  const safe = end > 0.26 || end < -0.24 || over > 0.98, wide = wideOf > 0.95 || wideOf < -0.42 || h > 2;
  // nobody lifts his bat out of the way of one that need only move a little to take the off stump
  if (end > 0.38 || end < -0.32 || over > 1.04) options.push({ stroke: null, clean: 1, duck: h > 1.3 && Math.abs(o) < 0.32, u: (wide ? 1.1 : 0.02) + urge.leave - (Math.abs(o) < 0.3 ? 0.1 : 0) + (own?.leaves ?? 0) });
  // a named batter looks for his own strokes, and more so when runs are what is wanted
  // but the bowler and the field are waiting for the stroke he has just played twice, so even a favourite is rested; keeping out the good ones never is
  const lately = c.lately ?? [], stale = (k: Stroke['kind']): number => (k === 'defence' || k === 'backdefence' ? 0 : lately.reduce((n, q) => n + (q === k ? 1 : 0), 0));
  const fond = (k: Stroke['kind']): number => (own?.likes?.[k] ?? 0) * lerp(0.55, 1, tempo) * Math.max(0.1, 1 - 0.3 * stale(k));
  // keeping it out
  const defend = chooseStroke({ aim: clamp(nat * 0.35, -30, 35), mode: 'defend', foot: 'auto', power: 0.4 }, read);
  const solid = cleanStrike(skill, threat, 0.5, 0, 0, true);
  options.push({ stroke: defend, clean: solid, u: 0.06 + urge.defend + fond(defend.kind) - cost * (1 - solid) * (onStumps ? 0.09 : 0.06) - (safe ? 0.12 : 0) });

  const strength = lerp(0.2, 1, player.power), inSpeed = (delivery.kmh / 3.6) * 0.86;
  for (const aim of own?.likes?.reverseramp ? [...AIMS, 164] : AIMS) for (const [mode, soft] of [[0, 0.05], [0, 0.12], [0, 0.19], [1, 1], [2, 1]] as const) {
    const power = mode === 0 ? soft : mode === 1 ? lerp(0.27, 0.54, strength) + 0.13 * tempo : lerp(0, 0.7, strength);
    const s = chooseStroke({ aim, mode: mode === 2 ? 'loft' : 'ground', foot: 'auto', power }, read, own?.likes, bold);
    if (Math.abs(s.aim - aim) > 14) continue;                                        // it cannot be hit there
    if ((s.kind === 'scoop' || s.kind === 'reverseramp') && !bold && (tempo < (fond(s.kind) > 0.15 ? 0.45 : 0.75) || skill < 0.75)) continue;
    if (s.kind === 'switchhit' && !bold && tempo < (spin ? 0.4 : 0.62)) continue;
    if ((s.kind === 'reversesweep' || s.kind === 'sweep' || s.kind === 'paddle') && !spin && !bold) continue;
    const spec = STROKES[s.kind as SwungKind], ease = 1 - clamp(fond(s.kind) * 2, 0, 0.6), ill = awkward(s.kind, read, s.power, fast) * (1 - clamp(fond(s.kind) * 1.7, 0, 0.7)) * (aim < -15 ? 1 - 0.85 * (own?.toLeg ?? 0) : 1), bend = against(aim, nat, o, short, spin, mode === 2, tempo) * Math.min(ease, aim < -15 && aim > -130 ? 1 - 0.55 * (own?.toLeg ?? 0) : 1), cross = isCross(s.kind);
    const clean = clamp(cleanStrike(skill, threat, HARD[s.kind] ?? 1, mode, bend) - ill * lerp(0.2, 0.1, tempo), 0.05, 0.97), exit = exitSpeed(lerp(spec.v0, spec.v1, s.power), inSpeed);
    // a bad stroke that does not find the bat can find the stumps, or the edge
    let risk = (1 - clean) * (mode === 2 ? 0.09 : mode === 1 ? 0.085 : 0.06) * (onStumps ? (cross && !short ? 2.2 : 1.6) : safe ? 0.8 : 1.1), runs: number;
    if (mode === 2) { const v = loftValue(aim, carryOf(exit), clean, c.field, hand); runs = v.runs; risk += 1.8 * v.caught; }
    else runs = groundValue(aim, exit * 0.92, c.field, hand) * clean + 0.2 * (1 - clean);
    const u = runs * lerp(0.27, 1, smooth(-0.15, 0.75, tempo)) + (mode === 2 ? urge.loft : mode === 1 ? urge.strike : lerp(urge.push, urge.strike, 2 * (soft - 0.05)) - (mode === 0 && soft < 0.1 ? 0.14 * smooth(0.12, 0.5, tempo) : 0)) - risk * cost - (bend / 60) ** 2 * 0.3 - (safe && o > 0.75 ? 0.3 : 0) - ill * lerp(0.95, 0.4, smooth(0.1, 0.8, tempo)) + fond(s.kind) - 0.06 * stale(s.kind) * (isCross(s.kind) ? 1.6 : 1)
      // the ball he has been waiting for
      + (mode === 2 ? 0 : mode === 1 ? 1.05 : 0.12 + 1.75 * soft) * (1 - smooth(0, 0.4, ill)) * (1 - smooth(0.12, 0.58, tempo)) * (1 - 0.6 * good);
    options.push({ stroke: s, u, clean });
  }
  // not everyone finds the best option; the longer he has been in, the better he chooses
  const heat = lerp(0.42, 0.16, skill) * (c.freeHit ? 0.6 : 1);
  let best = options[0], top = -Infinity;
  for (const q of options) { const v = q.u - heat * Math.log(-Math.log(clamp(rng(), 1e-6, 1 - 1e-6))) * 0.62; if (v > top) { top = v; best = q; } }

  // bat out of the way, and it nips back: mostly he sees it in time to jab down on it
  if (!best.stroke && !best.duck) { const tr = c.path.timeAtX(0.1); if (Number.isFinite(tr)) { c.path.at(tr, _a); if (Math.abs(_a[1]) < 0.2 && _a[2] < 0.82 && rng() < 0.85) best = { stroke: defend, u: 0, clean: solid * 0.8 }; } }

  // ---- execution
  const s = best.stroke;
  if (!s) return { kind: best.duck ? 'duck' : 'leave', stroke: null, clean: true, advance: 0, timing: 0, lateral: 0, height: 0, edge: 0, assist: 0.5 };
  const defensive = s.kind === 'defence' || s.kind === 'backdefence', hard = HARD[s.kind] ?? 1;
  let advance = 0;
  if (spin && !defensive && s.loft > 0 && !isCross(s.kind) && read.bounceX > 3.4 && rng() < 0.45 * tempo * (own?.charge ?? 1)) advance = lerp(0.6, 1.25, rng());
  else if (!spin && own?.chargePace && !defensive && !isCross(s.kind) && s.foot !== 'back' && read.bounceX > 3.4 && read.bounceX < 7.4 && rng() < own.chargePace * lerp(0.4, 1.4, tempo)) advance = lerp(0.5, 0.95, rng());

  // late movement: how far the ball ends up from where he expected it when he committed
  const spec = STROKES[s.kind as SwungKind], xh = (s.foot === 'back' && spec.foot === 'front' ? spec.short : c.path.bounceX > 7.6 ? spec.short : spec.full) + advance;
  let dy = 0, dz = 0;
  const t = c.path.timeAtX(xh), tg = c.ghost.timeAtX(xh);
  if (Number.isFinite(t) && Number.isFinite(tg)) { c.path.at(t, _a); c.ghost.at(tg, _b); dy = _a[1] - _b[1]; dz = _a[2] - _b[2]; }
  // time after pitching to follow it; soft hands and good players adjust, a big swing cannot
  const late = Number.isFinite(c.path.bounceT) && Number.isFinite(t) ? clamp(t - c.path.bounceT, 0, 0.4) : 0.3, adapt = clamp01(lerp(0.3, 0.74, skill) + smooth(0.05, 0.28, late) * 0.4 - (defensive ? -0.14 : 0.1 * s.power + 0.06 * (hard - 1)));
  // he middles it, or he gets it wrong by anything from a little to a lot
  const clean = rng() < best.clean, wrong = clean ? 0 : lerp(s.loft > 0.4 ? 0.38 : 0.22, 1, Math.pow(rng(), 1.3)), either = (): number => (rng() < 0.5 ? -1 : 1), size = defensive ? 0.6 : 1;
  const timing = gauss(rng) * lerp(0.0095, 0.0055, skill) * lerp(0.95, 1.15, fast) + wrong * either() * 0.06 * size;
  // the change-up: through the shot too soon
  const fooled = delivery.kind === 'slower' || delivery.kind === 'knuckle' ? Math.max(0, 1 - skill * 0.85 - rng() * 0.6) * 0.085 : delivery.kind === 'flipper' || delivery.kind === 'armball' || delivery.kind === 'slider' ? -Math.max(0, 1 - skill * 0.9 - rng() * 0.6) * 0.05 : 0;
  // nobody places it to the inch
  const placed: Stroke = { ...s, aim: s.aim + gauss(rng) * lerp(19, 10.5, skill) * (defensive ? 0.8 : 1), power: defensive ? s.power : clamp(s.power * (1 + 0.15 * gauss(rng)), 0.02, 1), loft: s.loft > 0.4 ? clamp(s.loft + gauss(rng) * 0.32, 0.3, 1.35) : s.loft };
  // even a stroke that comes off meets the ball a couple of centimetres either side of the middle and twice that up or down the blade; the harder he goes, the wider it is
  const wild = defensive ? 0.45 : lerp(0.65, 1.15, clamp01(s.power)) * lerp(0.92, 1.12, fast), across = lerp(0.027, 0.015, skill) * wild, along = lerp(0.055, 0.032, skill) * wild;
  return {
    kind: 'stroke', stroke: placed, advance, clean,
    timing: timing - fooled,
    lateral: -dy * (1 - adapt) + gauss(rng) * across + wrong * either() * (defensive ? 0.075 : 0.05),   // (the one that takes the shoulder or the edge of a dead bat)
    height: -dz * (1 - adapt) + gauss(rng) * along + wrong * either() * 0.075 * size,
    edge: rng() < 0.62 ? lerp(0.4, 1, rng()) : -lerp(0.4, 1, rng()), assist: 0.42,
  };
}
