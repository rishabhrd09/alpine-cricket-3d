// The ball in play: from the moment it is hit (or gets past) until it is dead.
//
// Fielders act on a plan worked out along the ball's real path; batters run on what they judge the fielders will do; the
// wicket is broken by a ball or a pair of gloves that actually gets there. All times are on the ball's clock: seconds
// since it left the bowler's hand.
import { clamp, gauss, lerp } from '../core/math.ts';
import type { Rng, Vec3 } from '../core/math.ts';
import { BALL, G, collideStumps, deflectOffStump, launchBall, speedOf } from '../physics/cricket-ball.ts';
import type { BallState, SurfaceEnv } from '../physics/cricket-ball.ts';
import { BallTrack } from '../physics/cricket-bowling.ts';
import type { Wicket } from '../physics/wicket.ts';
import { ROPE } from './fields.ts';
import { catchChance, planField, returnTime, solveThrow, stopChance, throwError, throwSpeed } from './ai-fielding.ts';
import type { Cut, FieldPlan } from './ai-fielding.ts';
import type { MatchEvent } from './events.ts';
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
  private flight: { to: End; taker: Person | null; take: Cut | null } | null = null;
  private breaking: { by: Person; end: End; at: number } | null = null;
  private readonly covers: [Person | null, Person | null] = [null, null];
  private called = false;
  private judged = -1;
  private callAt: number;
  private nerve: number;
  private over = false;
  private missed: Person | null = null;
  private planned = 0;

  constructor(h: PlayHost, striker: Person, nonStriker: Person, o: { control: Controls; auto: boolean; tempo: number; judgement: number; lane: number }) {
    this.h = h; this.control = o.control; this.auto = o.auto; this.tempo = o.tempo; this.judgement = o.judgement;
    this.a = new Runner(striker, 0, -o.lane); this.b = new Runner(nonStriker, 1, o.lane);
    this.callAt = Infinity; this.nerve = gauss(h.rng) * lerp(0.3, 0.08, o.judgement);
  }

  private get clock(): number { return this.h.clock; }
  get running(): boolean { return this.a.running || this.b.running; }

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
      p.strafe = false; if (p.act === 'crouch' || p.act === 'ready') p.do('move', 0.25);
      p.go(x, y, far > 6 ? p.top * 0.9 : 4); p.watch(bx, by, 0.8);
    }
    for (const p of h.men) {
      p.watch(bx, by, 0.9);
      if (p === main || p === this.covers[0] || p === this.covers[1]) continue;
      if (p.act === 'ready' || p.act === 'crouch') p.do('move', 0.3);
      p.strafe = false;
      if (p === plan.backup) { const k = 9 / Math.max(1, Math.hypot(bx, by)); p.go(bx * (1 + k), by * (1 + k), p.top * 0.85); }
      else { const d = p.distance(bx, by), u = d > 1 ? Math.min(6, d * 0.14) / d : 0; p.go(p.x + (bx - p.x) * u, p.y + (by - p.y) * u, 3); }
    }
    if (plan.catcher && plan.catchAt) this.approach(plan.catcher, plan.catchAt);
    else if (plan.chaser && plan.chaseAt) this.approach(plan.chaser, plan.chaseAt);
    else if (plan.chaser) { const r = Math.max(0, tr.n - 1); let i = 0; while (i < r && ROPE.k(tr.x[i], tr.y[i]) < 0.985) i++; 
      // one who has just gone up for it comes down first
      if (plan.chaser.act !== 'catch' || plan.chaser.t > 0.45) plan.chaser.do('move', 0.2);
      plan.chaser.go(tr.x[i], tr.y[i], plan.chaser.top, true); }
  }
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

  /** Runs to meet the ball so that it comes into the hands. */
  private approach(p: Person, c: Cut): void {
    const tr = this.track, clock = this.clock, gap = Math.hypot(c.x - p.x, c.y - p.y);
    p.strafe = p.role === 'keeper' && gap < 2.2;
    if (p.act !== 'move' && !p.busy) p.do('move', 0.22);
    p.aim(c.x, c.y, c.z); p.watch(c.x, c.y, Math.max(0.6, c.z));
    if (c.dive) { const l = gap || 1; p.go(c.x - ((c.x - p.x) / l) * 1.15, c.y - ((c.y - p.y) / l) * 1.15, p.top, true); return; }
    // stand on the ball's line, just beyond it
    const v = tr.velocityAt(c.t, _v), l = Math.hypot(v[0], v[1]);
    let x = c.x, y = c.y;
    if (l > 2) { const off = Math.min(0.42, gap); x += (v[0] / l) * off; y += (v[1] / l) * off; } else if (gap > 0.4) { x -= ((c.x - p.x) / gap) * 0.36; y -= ((c.y - p.y) / gap) * 0.36; }
    if (ROPE.k(x, y) > 0.985) { x = c.x; y = c.y; }
    const time = c.t - clock, brisk = clamp(gap / Math.max(0.2, time - 0.35), 2.2, p.top);
    p.go(x, y, c.margin > 0.7 ? Math.min(p.top, brisk * 1.35) : p.top, c.margin < 0.12);
  }

  /** Hands and feet for the last fraction of a second before the ball arrives. */
  private ready(p: Person, c: Cut, catching: boolean): void {
    const left = c.t - this.clock;
    if (c.dive) { if (left < 0.27 && p.act !== 'dive') { p.do('dive', 0.1); const l = Math.hypot(c.x - p.x, c.y - p.y) || 1; p.hd = p.dir = Math.atan2(c.y - p.y, c.x - p.x); p.v = clamp((l - 0.92) / 0.27, 2, 7.5); p.aim(c.x, c.y, c.z); } return; }
    const keeper = p.role === 'keeper', act = keeper ? 'take' : catching || c.z > 0.55 ? 'catch' : c.speed > 7 && c.margin < 0.25 && p.v > 4 ? 'slide' : 'gather', lead = act === 'gather' ? 0.22 : act === 'slide' ? 0.3 : 0.24;
    if (left < lead && p.act !== act) { p.do(act, 0.2); if (act === 'take' || act === 'catch') p.t = -left; p.aim(c.x, c.y, c.z); p.strafe = keeper; }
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
  }

  /** What to do with it now he has it. */
  private decideThrow(p: Person): void {
    const c = this.clock, down = p.act === 'dive' || p.act === 'slide', ready = this.heldAt + (down ? (p.act === 'dive' ? 0.95 : 0.6) : p.act === 'gather' ? 0.26 : 0.2);
    if (c < ready) return;
    let to: End | -1 = -1, best = -Infinity;
    if (this.running) for (const r of [this.a, this.b]) {
      if (!r.running) continue;
      const d = p.distance(STUMPS[r.to], 0), fly = d / (throwSpeed(p, d, true) * 0.9) + WIND + 0.14, w = r.timeHome() - fly;
      if (w > best) { best = w; to = r.to; }
    }
    if (to >= 0) {
      const e = to as End, d = p.distance(STUMPS[e], 0);
      if (d < 1.5) { this.breaking = { by: p, end: e, at: c + 0.1 }; return; }
      // close to the stumps with a man short: run it in; otherwise throw
      if (d < 4.5 && best > d / 5.5) { p.go(STUMPS[e], 0.35 * Math.sign(p.y || 1), p.top); p.do('move', 0.15); if (p.distance(STUMPS[e], 0) < 1.3) this.breaking = { by: p, end: e, at: c + 0.05 }; return; }
      const flick = d < 9, hurry = best > -0.7;
      this.throwing = { by: p, to: e, at: c, flick, hurry, direct: hurry && best > -0.15 && (d < 24 || !this.covers[e]) };
    } else if (!this.running && this.over) return;
    else if (!this.running && !this.dead) {
      // nobody is running: hand it in to the nearer wicket at leisure
      return;
    }
    if (!this.throwing) return;
    const t = this.throwing;
    p.watch(STUMPS[t.to], 0, 1); p.do(t.flick ? 'flick' : 'throw', 0.12);
  }

  private release(): void {
    const t = this.throwing, h = this.h;
    if (!t) return;
    const p = t.by, e = t.to, d = p.distance(STUMPS[e], 0), from = _p, s = h.ball;
    p.hd = Math.atan2(-p.y, STUMPS[e] - p.x);
    p.solve(h.now); p.hand(from);
    let q: Vec3;
    const taker = this.covers[e] && this.covers[e] !== p ? this.covers[e] : null;
    if (t.direct) q = [STUMPS[e], 0, 0.42];
    else if (d > 42 && p.player && p.player.arm < 0.9) { const u = (d - 7) / d; q = [p.x + (STUMPS[e] - p.x) * u, p.y * (1 - u), BALL.radius]; }
    else q = taker ? [taker.gx, taker.gy, 1.0] : [STUMPS[e], 0, 0.6];
    const v = _v, speed = throwSpeed(p, d, t.hurry);
    solveThrow(from, q, speed, v);
    const ea = throwError(p, h.rng, t.hurry), eb = throwError(p, h.rng, t.hurry) * 0.7, c = Math.cos(ea), n = Math.sin(ea), vx = v[0] * c - v[1] * n, vy = v[0] * n + v[1] * c;
    launchBall(s, from, [vx, vy, v[2] + eb * speed]);
    s.t = this.clock; s.hitBat = true;
    h.emit({ type: 'throw', who: p, to: e, speed: speedOf(s) });
    this.holder = null; this.throwing = null;
    this.track.trace(s, h.env, -240, 6);
    this.flight = { to: e, taker, take: taker ? this.meet(taker, s.t) : null };
    if (this.flight.take && taker) { const k = this.flight.take, back = 0.35, l = Math.hypot(vx, vy) || 1; taker.strafe = true; taker.go(k.x + (vx / l) * back, k.y + (vy / l) * back, 4.5); taker.watch(from[0], from[1], 1); }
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
      const d = Math.hypot(tr.x[i] - p.gx, tr.y[i] - p.gy), z = tr.z[i], w = d + Math.max(0, z - 1.9) * 2;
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
    else if (this.flight) { const f = this.flight, t = f.take ? f.take.t : c + 1.4; th.at[f.to] = t + 0.15; th.at[1 - f.to] = t + 1.35; }
    else if (this.plan) { const k = this.plan.catchAt ?? this.plan.chaseAt, p = this.plan.catcher ?? this.plan.chaser; if (k && p) from(p, k.x, k.y, k.t, k.dive); }
    return th;
  }
  /** Seconds in hand on another run, as the batters see it. */
  get daylight(): number { return runMargin(this.a, this.b, this.clock, this.threat()); }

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
    if (!auto) return;
    // strolls and scrambles: a certain four is walked
    const sure = this.plan && !this.plan.chaseAt && !this.plan.catcher && Number.isFinite(this.plan.ropeT);
    const cautious = this.control === 'human' ? 0.42 : runCaution(this.tempo, this.judgement);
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
      const go = this.daylight + this.nerve > cautious + 0.05 && !(sure && this.plan && this.plan.ropeT - c < 2);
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
    if (plan?.catcher && plan.catchAt && c >= plan.catchAt.t) { this.attempt(plan.catcher, plan.catchAt, true); return; }
    if (plan && !plan.catcher && plan.chaser && plan.chaseAt && c >= plan.chaseAt.t) { if (plan.chaser.distance(plan.chaseAt.x, plan.chaseAt.y) < 2.4) this.attempt(plan.chaser, plan.chaseAt, false); else this.react(this.airborne); return; }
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

  /** Every frame. */
  step(dt: number): void {
    const c = this.clock, h = this.h;
    if (this.dead) { this.a.step(dt, false); this.b.step(dt, false); return; }
    this.judge();
    const tight = this.running && this.threat().at[this.a.to] - c < 1.4;
    const legs = Math.min(this.a.legs, this.b.legs);
    this.a.step(dt, tight); this.b.step(dt, tight);
    const now = Math.min(this.a.legs, this.b.legs);
    if (now > legs && !this.boundary) { this.runs = now; h.emit({ type: 'run', total: now }); }
    const plan = this.plan;
    if (plan?.catcher && plan.catchAt) this.ready(plan.catcher, plan.catchAt, true);
    else if (plan?.chaser && plan.chaseAt) this.ready(plan.chaser, plan.chaseAt, false);
    if (this.flight?.take && this.flight.taker) this.ready(this.flight.taker, this.flight.take, true);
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

/** Height a ball thrown or lobbed from a to b reaches at a share u of its flight, for tosses between players. */
export function lob(a: Vec3, b: Vec3, u: number, time: number, out: Vec3): Vec3 {
  for (let i = 0; i < 3; i++) out[i] = lerp(a[i], b[i], u);
  out[2] += 0.5 * G * time * time * u * (1 - u);
  return out;
}
