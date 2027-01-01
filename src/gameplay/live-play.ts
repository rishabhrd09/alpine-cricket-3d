// The ball in play: from the moment it is hit (or gets past) until it is dead.
//
// Fielders act on a plan worked out along the ball's real path; batters run on what they judge the fielders will do; the
// wicket is broken by a ball or a pair of gloves that actually gets there. All times are on the ball's clock: seconds
// since it left the bowler's hand.
import { clamp, gauss, lerp, wrapAngle } from '../core/math.ts';
import type { Rng, Vec3 } from '../core/math.ts';
import { BALL, G, collideStumps, deflectOffStump, launchBall, speedOf } from '../physics/cricket-ball.ts';
import type { BallState, SurfaceEnv } from '../physics/cricket-ball.ts';
import { BallTrack } from '../physics/cricket-bowling.ts';
import type { Wicket } from '../physics/wicket.ts';
import { ROPE } from './fields.ts';
import { catchChance, planField, reactionOf, returnTime, solveThrow, steadies, stopChance, throwError, throwSpeed, throwSpin } from './ai-fielding.ts';
import type { Cut, FieldPlan } from './ai-fielding.ts';
import type { MatchEvent } from './events.ts';
import { hash } from '../characters/motion-body.ts';
import type { Person } from './people.ts';
import { CREASE, Runner, STUMPS, runCaution, runMargin } from './running.ts';
import type { End, Threat } from './running.ts';

export interface PlayHost {
  readonly ball: BallState;
  readonly env: SurfaceEnv;
  readonly wickets: readonly [Wicket, Wicket];
  readonly rng: Rng;
  readonly men: readonly Person[];
  readonly bowler: Person; readonly keeper: Person;
  /** seconds since release */ readonly clock: number;
  /** time on the match clock, for poses */ readonly now: number;
  emit(e: MatchEvent): void;
  /** the striker sets off: leave the crease pose behind */ leaveCrease(): void;
}

export interface RunOut { runner: Runner; end: End; fielder: Person | null; /** seconds he was short by */ short: number }
export type Controls = 'human' | 'auto';

/** Seconds from picking the ball up to letting go of a throw. */
const WIND = 0.3, FLICK = 0.16;
/** As far from his own feet as a man on them gets a hand to the ball, stretching for it, m. */
const REACH = 1.6;

export class LivePlay {
  readonly a: Runner; readonly b: Runner;
  readonly track = new BallTrack(8, 1250);
  plan: FieldPlan | null = null;
  holder: Person | null = null;
  heldAt = 0;
  /** the ball was caught on the full off the bat */ caught: { by: Person; chance: number; dive: boolean } | null = null;
  boundary: 0 | 4 | 6 = 0;
  runOut: RunOut | null = null;
  dead = false;
  deadAt = 0;
  runs = 0;
  /** can still be caught: off the bat or glove and not yet down */ airborne = false;
  /** where it was going, for the wagon wheel */ angleX = 1; angleY = 0; carried = 0;
  /** nobody is to run: a catch, a wicket, a leave */ still = false;
  overthrows = false;
  readonly tempo: number;
  readonly judgement: number;
  readonly control: Controls;
  /** human batters run on their own judgement when this is on */ auto: boolean;
  private readonly h: PlayHost;
  private throwing: { by: Person; to: End; at: number; flick: boolean; hurry: boolean; direct: boolean } | null = null;
  private flight: { to: End; taker: Person | null; take: Cut | null; past: number } | null = null;
  private breaking: { by: Person; end: End; at: number } | null = null;
  private readonly covers: [Person | null, Person | null] = [null, null];
  /** nothing can be run: he padded it away without offering a stroke */ barred = false;
  private called = false;
  private judged = -1;
  private callAt: number;
  private nerve: number;
  private over = false;
  private missed: Person | null = null;
  /** how hard the last stop was, 0..1 */ private stopped = 0;
  private planned = 0;
  /** where the man going for the ball wants to be when it comes, and how: waiting for it, or picking it up as he runs */ private spot: { by: Person; cut: Cut; x: number; y: number; set: boolean; away: number } | null = null;

  constructor(h: PlayHost, striker: Person, nonStriker: Person, o: { control: Controls; auto: boolean; tempo: number; judgement: number; lane: number }) {
    this.h = h; this.control = o.control; this.auto = o.auto; this.tempo = o.tempo; this.judgement = o.judgement;
    this.a = new Runner(striker, 0, -o.lane); this.b = new Runner(nonStriker, 1, o.lane);
    for (const p of h.men) this.homes.set(p, [p.x, p.y]);
    this.callAt = Infinity; this.nerve = gauss(h.rng) * lerp(0.22, 0.07, o.judgement);
  }

  private get clock(): number { return this.h.clock; }
  /** where everyone was when the ball was let go */ private readonly homes = new Map<Person, [number, number]>();
  get running(): boolean { return this.a.running || this.b.running; }
  /** Is the ball his, to catch or to chase? */
  fields(p: Person): boolean { return p === (this.plan?.catcher ?? this.plan?.chaser); }

  /** The ball has changed direction: hit, deflected, dropped, or simply gone past everyone. Work it all out again. */
  react(airborne: boolean, skip: Person | null = null): void {
    const h = this.h, s = h.ball;
    this.airborne = airborne; this.flight = null; this.holder = null; this.throwing = null;
    s.bounces = 0; s.bounceT = NaN;
    this.track.trace(s, h.env, -240, 9.5);
    this.plan = planField(h.men, this.track, s.t, airborne, skip); this.planned = s.t;
    if (this.callAt === Infinity) this.callAt = s.t + lerp(0.3, 0.16, this.judgement);
    this.assign();
  }

  // ---- fielders ------------------------------------------------------------------------------------------------------

  /** Sends everyone somewhere useful. */
  private assign(): void {
    const { h, plan } = this;
    if (!plan) return;
    const main = plan.catcher ?? plan.chaser, cut = plan.catchAt ?? plan.chaseAt, tr = this.track, j = tr.n - 1, bx = cut ? cut.x : tr.x[Math.min(j, 200)], by = cut ? cut.y : tr.y[Math.min(j, 200)];
    // the wickets: keeper to his, bowler to his, and the nearest spare man for whoever is after the ball
    this.covers[0] = main === h.keeper ? this.spare(0, main) : h.keeper;
    this.covers[1] = main === h.bowler ? this.spare(1, main) : h.bowler;
    for (const e of [0, 1] as const) {
      const p = this.covers[e];
      if (!p || (p.role === 'keeper' && p.act === 'take' && p.t < 0.3)) continue;
      const [x, y] = this.stand(e, bx, by), far = p.distance(x, y);
      if (p.act !== 'crouch' && p.act !== 'ready' && p.act !== 'idle' && p.act !== 'move' && p.busy) continue;
      p.strafe = false; this.wake(p, 0.12);
      p.go(x, y, far > 6 ? p.top * 0.9 : 4); p.watch(bx, by, 0.8);
    }
    for (const p of h.men) {
      p.watch(bx, by, 0.9);
      if (p === main || p === this.covers[0] || p === this.covers[1]) continue;
      p.strafe = false; this.wake(p, 0.25);
      if (p === plan.backup) { const k = 9 / Math.max(1, Math.hypot(bx, by)); p.go(bx * (1 + k), by * (1 + k), p.top * 0.85); }
      else { const d = p.distance(bx, by), u = d > 1 ? Math.min(6, d * 0.14) / d : 0; p.go(p.x + (bx - p.x) * u, p.y + (by - p.y) * u, 3); }
    }
    this.spot = null;
    if (plan.catcher && plan.catchAt) this.approach(plan.catcher, plan.catchAt);
    else if (plan.chaser && plan.chaseAt) this.approach(plan.chaser, plan.chaseAt);
    else if (plan.chaser) { const r = Math.max(0, tr.n - 1); let i = 0; while (i < r && ROPE.k(tr.x[i], tr.y[i]) < 0.985) i++; 
      // one who has just gone up for it comes down first
      if (plan.chaser.act !== 'catch' || plan.chaser.t > 0.45) plan.chaser.do('move', 0.2);
      plan.chaser.go(tr.x[i], tr.y[i], plan.chaser.top, true); }
  }
  /** No two men see it at the same moment: somebody waiting for the ball starts when he has read it. */
  private wake(p: Person, least: number): void { if (p.act === 'ready' || p.act === 'crouch' || p.act === 'idle') p.wait = Math.max(p.wait, least + 0.3 * hash(p.seed * 91 + this.planned)); }
  private spare(e: End, not: Person): Person | null {
    let best: Person | null = null, d = 26;
    for (const p of this.h.men) { if (p === not || p === this.h.keeper || p === this.h.bowler) continue; const q = p.distance(STUMPS[e], 0); if (q < d) { d = q; best = p; } }
    return best;
  }
  /** Behind the stumps at an end, looking down the line of the throw. */
  private stand(e: End, bx: number, by: number): [number, number] {
    const dx = STUMPS[e] - bx, dy = -by, l = Math.hypot(dx, dy) || 1;
    return [STUMPS[e] + (dx / l) * 0.62, (dy / l) * 0.62];
  }

  /** Works out where to be when the ball comes, so that it is met by the hands: in line and waiting if there is time, otherwise beside the front foot at a run. */
  private approach(p: Person, c: Cut): void {
    const tr = this.track, dx = c.x - p.x, dy = c.y - p.y, gap = Math.hypot(dx, dy), time = c.t - this.clock, v = tr.velocityAt(c.t, _v), l = Math.hypot(v[0], v[1]);
    // the plan has allowed for the time it takes to see where the ball is going; some of that is kept to arrive in good order
    const still = p.act === 'ready' || p.act === 'crouch' || p.act === 'idle', quick = clamp(Math.hypot(p.x - tr.x[0], p.y - tr.y[0]) / 22, 0.3, 1);
    if (still) p.wait = Math.max(p.wait, Math.min(reactionOf(p, 1) * lerp(0.55, 0.35, clamp(gap / 14, 0, 1)) * quick, time * 0.25));
    p.strafe = p.role === 'keeper' && gap < 2.2;
    p.aim(c.x, c.y, c.z); p.watch(c.x, c.y, Math.max(0.6, c.z));
    const ux = gap > 0.01 ? dx / gap : Math.cos(p.hd), uy = gap > 0.01 ? dy / gap : Math.sin(p.hd), catching = c.z > 0.55, set = l > 2 && (gap - 0.4) / Math.max(0.15, time - 0.55) < (catching ? 4 : 2.8);
    let x: number, y: number;
    if (c.dive) { x = c.x - ux * 0.95; y = c.y - uy * 0.95; }
    else if (set) { const off = catching ? 0.42 : 0.4; x = c.x + (v[0] / l) * off; y = c.y + (v[1] / l) * off; }
    else { const s = catching ? 0 : p.side * 0.2; x = c.x - ux * 0.44 - uy * s; y = c.y - uy * 0.44 + ux * s; }
    if (ROPE.k(x, y) > 0.985) { x = c.x; y = c.y; }
    this.spot = { by: p, cut: c, x, y, set: set && !c.dive, away: l * Math.max(0, (v[0] * ux + v[1] * uy) / (l || 1)) };
    this.steer();
  }
  /** Every frame: as fast as it takes to be there with the ball, no faster, and slowing down on the way in. */
  private steer(): void {
    const s = this.spot;
    if (!s) return;
    const { by: p, cut: c } = s;
    if (p.busy || p.wait > 0) return;
    if (p.act !== 'move' && p.act !== 'gather' && p.act !== 'catch' && p.act !== 'take') p.do('move', 0.2);
    const dx = s.x - p.x, dy = s.y - p.y, d = Math.hypot(dx, dy), left = c.t - this.clock;
    if (s.set) { const T = Math.max(0.05, left - 0.42); p.go(s.x, s.y, clamp(arrive(d, T, 0, 4.2), Math.min(1.6, d * 4), p.top)); return; }
    if (left <= 0.02) return;
    // (somebody who goes to ground slides the last of it)
    const down = c.dive || this.goesDown(p, c), slow = down ? 5.5 : 4.4, end = c.dive ? 4 : down ? 4.6 : clamp(s.away + 1.2, 2.8, 5), 
      // once he is nearly there it is the way still ahead of him that counts
      ahead = d > 0.9 ? d : Math.max(0, dx * Math.cos(p.dir) + dy * Math.sin(p.dir)), due = clamp(arrive(ahead, left, end, slow), 0.4, p.top * 1.04), 
      // (over the last steps evenly: whether to brake yet is a close thing from one moment to the next)
      pace = p.through && left < 0.5 ? lerp(p.pace, due, 0.35) : due, k = d > 0.9 ? 2.6 / d : 0;
    if (k > 0 || !p.through) p.go(s.x + dx * k, s.y + dy * k, pace, true); else p.pace = pace;
  }
  private goesDown(p: Person, c: Cut): boolean { return p.role !== 'keeper' && c.z <= 0.55 && c.speed > 7 && c.margin < 0.25; }

  /** Hands and feet for the last fraction of a second before the ball arrives. */
  private ready(p: Person, c: Cut, catching: boolean): void {
    const left = c.t - this.clock;
    if (c.dive) {
      if (left < 0.27 && !p.busy) {
        const l = Math.hypot(c.x - p.x, c.y - p.y) || 1, v = clamp((l - 0.92) / 0.27, 2, 7.5);
        // no time to go down for one that is on him at once: he sticks out a hand
        if (left < 0.2 && l < 1.2) { if (p.act !== 'catch' && p.act !== 'gather') { const up = c.z > 0.4; p.do(up ? 'catch' : 'gather', 0.1); p.t = up ? -left : 0.22 - left; p.aim(c.x, c.y, c.z); } return; }
        const way = Math.atan2(c.y - p.y, c.x - p.x); p.do('dive', 0.1 + 0.05 * Math.abs(wrapAngle(way - p.hd))); p.hd = p.dir = way; p.v = clamp(v, p.v - 1.5, p.v + 3); p.aim(c.x, c.y, c.z);
      }
      return;
    }
    const keeper = p.role === 'keeper', act = keeper ? 'take' : catching || c.z > 0.55 ? 'catch' : this.goesDown(p, c) && (p.act === 'slide' || p.v > 3.6) ? 'slide' : 'gather', early = act === 'gather' && this.spot?.by === p && this.spot.set && p.distance(this.spot.x, this.spot.y) < 0.35;
    const lead = act === 'gather' ? (early ? 0.8 : p.v > 1.3 ? 0.56 : 0.22) : act === 'slide' ? 0.3 : act === 'catch' && c.z > 1.4 ? 0.42 : 0.28;
    if (left < lead && p.act !== act) { p.do(act, early ? 0.3 : 0.2); if (act === 'take' || act === 'catch') p.t = -left; else if (act === 'gather') p.t = Math.min(0, 0.22 - left); p.aim(c.x, c.y, c.z); p.strafe = keeper; }
  }

  /** The ball reaches a pair of hands. */
  private attempt(p: Person, c: Cut, catching: boolean): void {
    const { h } = this, s = h.ball, sp = speedOf(s);
    if (catching && this.airborne && s.bounces === 0) {
      const q = this.plan ? this.plan.chance : catchChance(p, c, 0);
      if (h.rng() < q) { this.hold(p); this.caught = { by: p, chance: q, dive: c.dive }; this.still = true; h.emit({ type: 'catch', who: p, chance: q, dive: c.dive }); return; }
      h.emit({ type: 'drop', who: p });
      this.spill(p, 0.28, 1.1);
      return;
    }
    this.stopped = clamp((c.speed - 14) / 14, 0, 1);
    if (h.rng() < stopChance(p, c)) { this.hold(p); if (p.role === 'keeper' && sp > 9) h.emit({ type: 'take', who: p, speed: sp }); else h.emit({ type: 'stop', who: p, dive: c.dive }); return; }
    h.emit({ type: 'misfield', who: p });
    this.spill(p, 0.42, 0.75);
  }
  /** Off the hands and away. */
  private spill(p: Person, keep: number, hold: number): void {
    const s = this.h.ball, r = this.h.rng, k = keep * (0.7 + 0.6 * r()), a = (r() - 0.5) * 1.8, c = Math.cos(a), n = Math.sin(a), vx = s.vx, vy = s.vy;
    s.vx = (vx * c - vy * n) * k; s.vy = (vx * n + vy * c) * k; s.vz = Math.max(0.6, Math.abs(s.vz) * 0.3 + r() * 1.4); s.rolling = false; s.wx = s.wy = s.wz = 0; s.z = Math.max(s.z, BALL.radius + 0.01);
    p.hold = hold; this.missed = p;
    this.react(false, p.act === 'dive' ? p : null);
  }
  private hold(p: Person): void {
    this.holder = p; this.heldAt = this.clock; this.plan = null; this.flight = null; this.airborne = false;
    const s = this.h.ball;
    s.vx = s.vy = s.vz = 0; s.wx = s.wy = s.wz = 0; s.rolling = false;
    p.stop();
    if (p.act === 'move' && !p.busy) p.do(s.z < 0.5 ? 'gather' : 'catch', 0.12);
    this.judged = -1;
    // he looks up from it to the wickets, and the rest look at him
    p.watch(STUMPS[p.distance(0, 0) < p.distance(STUMPS[1], 0) ? 0 : 1], 0, 1.2);
    for (const m of this.h.men) if (m !== p && !m.busy) m.watch(p.x, p.y, 1.2);
  }

  /** What to do with it now he has it. */
  private decideThrow(p: Person): void {
    const c = this.clock, act = p.act, down = act === 'dive' || act === 'slide', far = Math.min(p.distance(STUMPS[0], 0), p.distance(STUMPS[1], 0));
    // the arm comes over `ready` + WIND; the pick-up flows into the wind-up, and one with a long way to throw takes a stride more for it
    const ready = this.heldAt + (this.running ? steadies(far) : 0) + (down ? (act === 'dive' ? 0.95 : 0.6) : act === 'gather' ? 0.26 : 0.2), first = this.heldAt + (act === 'dive' ? 0.95 : act === 'slide' ? 0.5 : 0.13), begin = Math.max(first, ready - (far < 9 ? 0.2 : 0.34));
    if (c < begin) return;
    let to: End | -1 = -1, best = -Infinity;
    if (this.running) for (const r of [this.a, this.b]) {
      if (!r.running) continue;
      const d = p.distance(STUMPS[r.to], 0), fly = d / (throwSpeed(p, d, true) * 0.9) + WIND + 0.14 + Math.max(0, ready - c), w = r.timeHome() - fly;
      if (w > best) { best = w; to = r.to; }
    }
    if (to >= 0) {
      const e = to as End, d = p.distance(STUMPS[e], 0);
      if (d < 1.5) { this.breaking = { by: p, end: e, at: c + 0.1 }; return; }
      // close to the stumps with a man short: run it in; otherwise throw
      if (d < 4.5 && best > d / 5.5) { p.go(STUMPS[e], 0.35 * Math.sign(p.y || 1), p.top); p.do('move', 0.15); if (p.distance(STUMPS[e], 0) < 1.3) this.breaking = { by: p, end: e, at: c + 0.05 }; return; }
      // nobody throws while he is still rushing off the other way or spinning round: he pulls up, turns on his feet, and then lets go
      // (how far he has to come round counts from side on: the front shoulder goes to the target first)
      const aim = Math.atan2(-p.y, STUMPS[e] - p.x), q = d < 9 ? 0 : p.side * 1.5, off = Math.abs(wrapAngle(aim - q - p.hd) + q), on = p.v * Math.max(0, Math.cos(p.dir - aim)), astray = Math.sqrt(Math.max(0, p.v * p.v - on * on));
      if (!down && astray > 1.8) return;
      if (off > (down ? 1.9 : act === 'idle' ? 1.3 : 2.1)) { p.watch(STUMPS[e], 0, 1); if (act !== 'idle') p.do('idle', down ? 0.25 : 0.15); return; }
      const flick = d < 9, hurry = best > -0.7;
      this.throwing = { by: p, to: e, at: Math.max(c, ready), flick, hurry, direct: hurry && best > -0.15 && (d < 24 || !this.covers[e]) };
    } else if (!this.running && this.over) return;
    else if (!this.running && !this.dead) {
      // nobody is running: hand it in to the nearer wicket at leisure
      return;
    }
    if (!this.throwing) return;
    const t = this.throwing;
    p.watch(STUMPS[t.to], 0, 1); p.do(t.flick ? 'flick' : 'throw', 0.12); p.t = c - t.at;
  }

  private release(): void {
    const t = this.throwing, h = this.h;
    if (!t) return;
    const p = t.by, e = t.to, d = p.distance(STUMPS[e], 0), from = _p, s = h.ball;
    // (from the hand as it was last seen; solving him again at this moment would put him a picture ahead of himself)
    if (!(h.now - p.rig.time < 0.05)) p.solve(h.now);
    p.hand(from);
    let q: Vec3;
    const taker = this.covers[e] && this.covers[e] !== p ? this.covers[e] : null;
    if (t.direct) q = [STUMPS[e], 0, 0.42];
    else if (d > 42 && p.player && p.player.arm < 0.9) { const u = (d - 7) / d; q = [p.x + (STUMPS[e] - p.x) * u, p.y * (1 - u), BALL.radius]; }
    else q = taker ? [taker.gx, taker.gy, 1.0] : [STUMPS[e], 0, 0.6];
    const v = _v, speed = throwSpeed(p, d, t.hurry);
    solveThrow(from, q, speed, v);
    // three stumps side-on, off balance and in a hurry: one in four at best
    const wild = t.direct ? 1.8 : 1, ea = throwError(p, h.rng, t.hurry) * wild, eb = throwError(p, h.rng, t.hurry) * 0.7 * wild, c = Math.cos(ea), n = Math.sin(ea), vx = v[0] * c - v[1] * n, vy = v[0] * n + v[1] * c;
    const spin = throwSpin(speed) / (Math.hypot(vx, vy) || 1);
    launchBall(s, from, [vx, vy, v[2] + eb * speed], [vy * spin, -vx * spin, 0]);
    s.t = this.clock; s.hitBat = true;
    h.emit({ type: 'throw', who: p, to: e, speed: speedOf(s) });
    this.holder = null; this.throwing = null;
    this.track.trace(s, h.env, -240, 6);
    // the moment it goes past the stumps, if it goes close enough to hit them: nobody is safe before that
    let past = Infinity;
    for (let i = 1, bd = 0.6; i < this.track.n; i++) { const g = Math.hypot(this.track.x[i] - STUMPS[e], this.track.y[i]); if (g < bd && this.track.z[i] < 1) { bd = g; past = this.track.t[i]; } }
    this.flight = { to: e, taker, take: taker ? this.meet(taker, s.t) : null, past };
    if (this.flight.take && taker) {
      // a little beyond the place where they meet, and as fast as it takes to be there: he turns to the ball for the last steps only
      const k = this.flight.take, back = 0.35, l = Math.hypot(vx, vy) || 1, x = k.x + (vx / l) * back, y = k.y + (vy / l) * back, far = taker.distance(x, y);
      taker.strafe = far < 2; taker.go(x, y, clamp((far / Math.max(0.15, k.t - s.t - 0.25)) * 1.15, Math.min(4.5, taker.top), taker.top * 1.04)); taker.watch(from[0], from[1], 1);
    }
    // the man backing up starts now
    let far: Person | null = null, bd = Infinity;
    for (const m of h.men) { if (m === taker || m === p || m === this.covers[1 - e]) continue; const lx = STUMPS[e] + (vx / (Math.hypot(vx, vy) || 1)) * 12, ly = (vy / (Math.hypot(vx, vy) || 1)) * 12, q2 = m.distance(lx, ly); if (q2 < bd) { bd = q2; far = m; } }
    if (far && bd < 30) { const l = Math.hypot(vx, vy) || 1; far.go(STUMPS[e] + (vx / l) * 12, (vy / l) * 12, far.top * 0.9); }
  }
  /** Where the man at the stumps takes a throw. */
  private meet(p: Person, t0: number): Cut | null {
    const tr = this.track;
    let best: Cut | null = null, bd = Infinity;
    for (let i = 1; i < tr.n; i++) {
      const d = Math.hypot(tr.x[i] - p.gx, tr.y[i] - p.gy), z = tr.z[i], late = p.distance(tr.x[i], tr.y[i]) - 0.75 - Math.max(p.v * 0.9, 3.4) * (tr.t[i] - t0) - 0.5 * p.acc * Math.min(0.5, tr.t[i] - t0) ** 2, w = d + Math.max(0, z - 1.9) * 2 + Math.max(0, late) * 3;
      if (w < bd) { bd = w; best = { t: tr.t[i], x: tr.x[i], y: tr.y[i], z, speed: 20, need: Math.max(0, d - 0.7), margin: 0, dive: false }; }
      if (d > bd + 6) break;
    }
    if (!best) return null;
    const reach = 0.95 + Math.min(1.5, Math.max(0, best.t - t0 - 0.25) * 2.6);
    return bd < reach ? best : null;
  }

  // ---- the wicket ----------------------------------------------------------------------------------------------------

  /** The wicket at an end has been put down. Decides whether anyone is out. */
  private down(e: End, by: Person | null): void {
    if (this.runOut || this.dead) return;
    const { a, b } = this;
    if (a.home === e || b.home === e) return;
    // whoever is nearer that wicket is the one out
    const da = Math.abs(a.person.x - CREASE[e]), db = Math.abs(b.person.x - CREASE[e]), r = da <= db ? a : b;
    if (r.home !== -1 || !r.running) return;
    this.runOut = { runner: r, end: e, fielder: by ?? this.missed, short: r.to === e ? r.timeHome() : 0.5 };
    this.still = true;
    this.finish(0.5);
  }
  private smash(e: End, by: Person): void {
    const w = this.h.wickets[e];
    by.do('stump', 0.1); by.aim(STUMPS[e], 0, 0.72);
    if (!w.broken) { w.scatter(STUMPS[e] - by.x, -by.y, 0.7); this.h.emit({ type: 'stumps', end: e, speed: 4, bowled: false, x: STUMPS[e], y: 0, z: 0.7 }); }
    this.down(e, by);
  }

  // ---- running -------------------------------------------------------------------------------------------------------

  /** When the ball could be at each end. */
  private threat(): Threat {
    const c = this.clock, th: Threat = { at: [Infinity, Infinity] };
    const from = (p: Person, x: number, y: number, t: number, dive: boolean): void => { for (const e of [0, 1] as const) th.at[e] = t + returnTime(p, x, y, STUMPS[e], dive); };
    if (this.holder) { from(this.holder, this.holder.x, this.holder.y, Math.max(c - 0.1, this.heldAt), this.holder.act === 'dive'); if (this.holder.distance(STUMPS[0], 0) < 3) th.at[0] = c; if (this.holder.distance(STUMPS[1], 0) < 3) th.at[1] = c; }
    else if (this.flight) { const f = this.flight, t = f.take ? f.take.t : c + 1.4; th.at[f.to] = Math.min(t + 0.15, f.past > c ? f.past : Infinity); th.at[1 - f.to] = t + 1.35; }
    else if (this.plan) { const k = this.plan.catchAt ?? this.plan.chaseAt, p = this.plan.catcher ?? this.plan.chaser; if (k && p) from(p, k.x, k.y, k.t, k.dive); }
    return th;
  }
  /** Seconds in hand on another run, as the batters see it. */
  get daylight(): number { return runMargin(this.a, this.b, this.clock, this.threat()); }

  /**
   * What the two of them would tell each other: how far along each is, 0 at the striker's crease and 1 at the bowler's, and the seconds in
   * hand on this run, or on setting off for one. Null when there is nothing to decide: the ball is dead, or as good as over the rope.
   */
  get crossing(): { a: number; b: number; hand: number; running: boolean } | null {
    if (this.dead || this.still || this.boundary || (this.plan && !this.holder && !this.plan.chaseAt && !this.plan.catcher && Number.isFinite(this.plan.ropeT))) return null;
    const th = this.threat(), at = (r: Runner): number => clamp((r.person.x - CREASE[0]) / (CREASE[1] - CREASE[0]), 0, 1), left = (r: Runner): number => (r.running ? th.at[r.to] - this.clock - r.timeHome() : Infinity);
    return { a: at(this.a), b: at(this.b), hand: this.running ? Math.min(left(this.a), left(this.b)) : this.daylight, running: this.running };
  }

  call(kind: 'yes' | 'wait'): void {
    if (this.dead || this.still) return;
    if (kind === 'yes') {
      if (!this.running) this.set();
      else { this.a.again = this.b.again = true; this.h.emit({ type: 'call', call: 'two' }); }
    } else if (this.running) {
      const early = Math.max(this.a.short, this.b.short) > 10;
      this.a.again = this.b.again = false;
      if (early) for (const r of [this.a, this.b]) if (r.home === -1) r.start((1 - r.to) as End);
      this.h.emit({ type: 'call', call: 'no' });
      if (early) { this.a.legs--; this.b.legs--; }
    } else this.h.emit({ type: 'call', call: 'wait' });
    this.called = true;
  }
  dive(): void { this.a.dive(); this.b.dive(); }

  private set(): void {
    if (this.a.home === 0) this.h.leaveCrease();
    for (const r of [this.a, this.b]) r.start((1 - r.to) as End);
    this.h.emit({ type: 'call', call: 'yes' });
  }

  private judge(): void {
    const c = this.clock;
    if (this.still || this.dead || c < this.callAt || this.boundary) return;
    const auto = this.control === 'auto' || this.auto;
    if (!auto || this.barred) return;
    // strolls and scrambles: a certain four is walked
    const sure = this.plan && !this.plan.chaseAt && !this.plan.catcher && Number.isFinite(this.plan.ropeT);
    const cautious = this.control === 'human' ? 0.34 : runCaution(this.tempo, this.judgement);
    if (!this.running) {
      if (this.called && this.runs === 0 && this.control === 'human') return;
      if (this.holder && this.clock - this.heldAt > 0.15 && this.daylight < 0.5) return;
      if (sure && this.plan && (this.plan.full || this.plan.ropeT - c < 2.6)) return;
      if (this.daylight + this.nerve > cautious) this.set();
      return;
    }
    // coming up to the crease: is there another?
    const near = Math.max(this.a.short, this.b.short);
    if (near < 4.2 && this.judged !== this.a.legs) {
      this.judged = this.a.legs;
      const go = this.daylight + this.nerve > 0.6 * cautious - 0.16 && !(sure && this.plan && this.plan.ropeT - c < 2);
      this.a.again = this.b.again = go;
      if (go) this.h.emit({ type: 'call', call: 'two' });
    }
    // it is going to be close: get down
    const th = this.threat();
    for (const r of [this.a, this.b]) if (r.running && !r.dived && r.short < 2.3 && r.short > 0.5 && th.at[r.to] - c - r.timeHome() < 0.1) r.dive();
  }

  // ---- time ----------------------------------------------------------------------------------------------------------

  /** After every physics step: the exact moments things happen. */
  tick(x0: number, y0: number, z0: number): void {
    const { h } = this, s = h.ball, c = this.clock;
    if (this.holder) return;
    if (this.airborne && s.bounces > 0) { this.airborne = false; if (this.plan?.catcher) { this.plan.catcher = null; this.plan.catchAt = null; this.assign(); } }
    const plan = this.plan;
    if (plan?.catcher && plan.catchAt && c >= plan.catchAt.t) { if (plan.catcher.distance(s.x, s.y) < (plan.catchAt.dive ? 2.9 : 2.1)) this.attempt(plan.catcher, plan.catchAt, true); else this.react(this.airborne, plan.catcher); return; }
    if (plan && !plan.catcher && plan.chaser && plan.chaseAt && c >= plan.chaseAt.t) { if (plan.chaser.distance(s.x, s.y) < (plan.chaseAt.dive ? 2.4 : REACH)) this.attempt(plan.chaser, plan.chaseAt, false); else this.react(this.airborne); return; }
    if (this.flight) {
      const f = this.flight;
      for (const e of [0, 1] as const) {
        if (h.wickets[e].broken && f.to !== e) continue;
        const i = collideStumps(s, x0, y0, z0, STUMPS[e]);
        if (i < 0) continue;
        const [vx, vy, vz] = [s.vx, s.vy, s.vz], sp = speedOf(s);
        deflectOffStump(s, i, STUMPS[e]);
        h.wickets[e].strike(i, s.z, s.vx - vx, s.vy - vy, s.vz - vz);
        h.emit({ type: 'stumps', end: e, speed: sp, bowled: false, x: s.x, y: s.y, z: s.z });
        this.down(e, null);
        if (!this.dead) this.react(false);
        return;
      }
      if (f.take && c >= f.take.t && f.taker) {
        if (h.rng() < 0.985 - f.take.need * 0.1) { const p = f.taker; this.hold(p); if (p.act !== 'take' && p.act !== 'catch') p.do(p.role === 'keeper' ? 'take' : 'catch', 0.1); if (this.running) this.breaking = { by: p, end: f.to, at: c + lerp(0.17, 0.08, p.player?.field ?? 0.5) }; }
        else { h.emit({ type: 'misfield', who: f.taker }); this.overthrows = true; this.spill(f.taker, 0.6, 0.7); }
        return;
      }
      if (!f.take && c - (this.track.t[0] ?? c) > 0.35 && Math.hypot(s.x - STUMPS[f.to], s.y) > 3 && (s.x - STUMPS[f.to]) * s.vx + s.y * s.vy > 0) { this.overthrows = this.running; this.react(false); }
    }
  }

  /** The ball is dead, `t` seconds ago: a clap for a good stop, and everyone wanders or jogs back to where he was, in his own time. */
  settle(t: number, dt: number): void {
    const { h, holder } = this, wicket = this.caught !== null || this.runOut !== null;
    this.apart(dt);
    if (wicket || t > 6) return;
    for (const p of h.men) {
      const at = this.homes.get(p), own = 0.35 + 1.3 * hash(p.seed * 37 + this.heldAt);
      if (!at || t < own || t - dt >= own) continue;
      if (p === holder || p.busy || (p.act !== 'idle' && p.act !== 'move' && p.act !== 'ready' && p.act !== 'crouch' && p.act !== 'take')) continue;
      const d = p.distance(at[0], at[1]), good = holder && holder !== p && (holder.act === 'dive' || this.stopped > 0.55) && p.distance(holder.x, holder.y) < 24 && hash(p.seed * 71 + this.heldAt) > 0.4;
      p.strafe = false;
      if (good) p.do('clap', 0.35); else if (d > 1.2) p.do('move', 0.35); else if (p.act !== 'idle') p.do('idle', 0.45);
      if (d > 1.2) p.go(at[0], at[1], d > 9 ? 2.9 + 0.5 * p.seed : 1.35 + 0.3 * p.seed); else p.stop();
    }
  }
  /** Nobody walks through anybody: two who come too close give way, each a little. */
  private apart(dt: number): void {
    const all = [...this.h.men, this.a.person, this.b.person];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const p = all[i], q = all[j], dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy);
      if (d > 0.8 || d < 1e-3 || p.led || q.led) continue;
      const give = (k: Person): number => (k.busy || k === this.spot?.by || k === this.flight?.taker || k === this.holder ? 0 : 1), a = give(p), b = give(q), w = a + b;
      if (!w) continue;
      const s = Math.min(1.1 * dt, (0.8 - d) * 5 * dt) / w, nx = dx / d, ny = dy / d;
      // (somebody who has got where he was going stays where that leaves him)
      const shift = (k: Person, x: number, y: number): void => { if (k.there) { k.gx += x; k.gy += y; } k.x += x; k.y += y; };
      shift(p, -nx * s * a, -ny * s * a); shift(q, nx * s * b, ny * s * b);
    }
  }

  /** Every frame. */
  step(dt: number): void {
    const c = this.clock, h = this.h;
    this.apart(dt);
    for (const r of [this.a, this.b]) if (r.running) {
      // a glance at the ball every so often, and otherwise where he is going
      const p = r.person, s = h.ball;
      if (hash(Math.floor(c * 0.9 + p.seed * 3) + p.seed * 17) > 0.45) p.watch(s.x, s.y, 1); else p.watch(CREASE[r.to] + (r.to ? 6 : -6), r.lane, 1.3);
    }
    if (this.dead) { this.a.step(dt, false); this.b.step(dt, false); return; }
    this.judge();
    const tight = this.running && this.threat().at[this.a.to] - c < 1.4;
    const legs = Math.min(this.a.legs, this.b.legs);
    this.a.step(dt, tight); this.b.step(dt, tight);
    const now = Math.min(this.a.legs, this.b.legs);
    if (now > legs && !this.boundary) { this.runs = now; h.emit({ type: 'run', total: now }); }
    const plan = this.plan;
    if (plan) { this.steer(); for (const p of h.men) if (p.wait <= 0 && (p.act === 'ready' || p.act === 'crouch') && !p.there) p.do('move', 0.2); }
    if (plan?.catcher && plan.catchAt) this.ready(plan.catcher, plan.catchAt, true);
    else if (plan?.chaser && plan.chaseAt) this.ready(plan.chaser, plan.chaseAt, false);
    if (this.flight?.take && this.flight.taker) { const p = this.flight.taker; if (!p.strafe && p.distance(p.gx, p.gy) < 1.8) p.strafe = true; this.ready(p, this.flight.take, true); }
    if (this.breaking && c >= this.breaking.at) { const b = this.breaking; this.breaking = null; if (this.holder === b.by && this.running) this.smash(b.end, b.by); }
    if (this.holder) {
      if (this.throwing) { if (c >= this.throwing.at + (this.throwing.flick ? FLICK : WIND)) this.release(); }
      else if (!this.breaking && !this.caught) this.decideThrow(this.holder);
      if (this.holder && !this.throwing && !this.running && c - this.heldAt > (this.caught ? 0.15 : 0.55)) this.finish(0);
    }
    // nobody after a ball that lies in the field: look again
    if (!this.dead && !this.holder && !this.flight && !(plan?.chaser || plan?.catcher) && c - this.planned > 0.6) this.react(false);
    if (c > 30) this.finish(0);
  }

  /** Over the rope. */
  cross(six: boolean): void {
    if (this.boundary || this.dead) return;
    this.boundary = six ? 6 : 4;
    this.plan = null; this.still = true;
    this.finish(0.1);
  }
  finish(after: number): void {
    if (this.dead) return;
    this.dead = true; this.deadAt = this.clock + after;
    for (const r of [this.a, this.b]) r.again = false;
    this.runs = Math.max(0, Math.min(this.a.legs, this.b.legs));
  }
}

const _v: Vec3 = [0, 0, 0], _p: Vec3 = [0, 0, 0];

/** The speed to run at so as to cover `d` in `t` seconds and be down to `end` by then, braking at `a`. */
function arrive(d: number, t: number, end: number, a: number): number {
  const more = d - end * t;
  if (more <= 0) return d / Math.max(0.05, t);
  const q = t * t - (2 * more) / a;
  // too far to have any speed to lose at the end
  return q <= 0 ? d / t : end + a * (t - Math.sqrt(q));
}

/** A ball gone for six: seconds until it is down, and everybody has seen where. */
export const comesDown = (s: { z: number; vz: number }): number => clamp(1.06 * (s.vz + Math.sqrt(Math.max(0, s.vz * s.vz + 19.6 * Math.max(0, s.z)))) / 9.8 + 0.5, 1.1, 2.6);

/** Height a ball thrown or lobbed from a to b reaches at a share u of its flight, for tosses between players. */
export function lob(a: Vec3, b: Vec3, u: number, time: number, out: Vec3): Vec3 {
  for (let i = 0; i < 3; i++) out[i] = lerp(a[i], b[i], u);
  out[2] += 0.5 * G * time * time * u * (1 - u);
  return out;
}
