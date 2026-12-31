// Running between the wickets: two batters, two creases, and the sums they do in their heads before calling.
import { clamp, lerp, smooth } from '../core/math.ts';
import { PITCH } from '../physics/cricket-ball.ts';
import { runTime } from './people.ts';
import type { Person } from './people.ts';

export type End = 0 | 1;
/** Popping creases: end 0 is the striker's, end 1 the bowler's. */
export const CREASE: readonly [number, number] = [PITCH.popping, PITCH.length - PITCH.popping];
export const STUMPS: readonly [number, number] = [0, PITCH.length];
/** How far in front of him a batter can ground his bat: running, sliding it in, diving. */
const RUNNING = 0.75, SLIDING = 1.3, DIVING = 2.1;

export class Runner {
  person: Person;
  /** end he is safe at, -1 while he is out of his ground */ home: End | -1;
  /** end he is making for (or standing at) */ to: End;
  /** lengths completed this ball */ legs = 0;
  running = false;
  /** turns for another when he gets there */ again = false;
  /** the side of the pitch he runs on */ lane: number;
  dived = false;
  private turning = 0;
  /** seconds since he got home for good */ private rest = 0;

  constructor(person: Person, end: End, lane: number) { this.person = person; this.home = this.to = end; this.lane = lane; }

  get top(): number { return this.person.top * 0.99; }
  /** Metres from his bat to safety. */
  get short(): number { return Math.max(0, (this.to ? 1 : -1) * (CREASE[this.to] - this.person.x) - this.reach); }
  private get reach(): number { return this.person.act === 'diveIn' ? DIVING : this.person.act === 'ground' ? SLIDING : RUNNING; }

  /** Sets off for the other end (or from where he is, back the other way). */
  start(to: End): void {
    this.to = to; this.running = true; this.again = false; this.home = -1; this.turning = this.rest = 0;
    this.person.strafe = false;
    if (this.person.act !== 'run') this.person.do('run', 0.32);
    this.head();
  }
  private head(): void {
    const s = this.to ? 1 : -1, past = this.again ? -0.35 : 1.9;
    this.person.go(CREASE[this.to] + s * past, this.lane, this.top, !this.again);
  }

  /** Seconds until his bat is over the line he is running for. */
  timeHome(): number {
    const d = this.short, v = this.person.v, top = this.top;
    if (!this.running) return 0;
    if (d <= 0) return 0;
    const towards = Math.cos(this.person.dir) * (this.to ? 1 : -1) > 0 ? v : -v, da = Math.max(0, (top * top - towards * Math.abs(towards)) / (2 * this.person.acc));
    return this.turning + (d < da ? (Math.sqrt(towards * towards + 2 * this.person.acc * d) - towards) / this.person.acc : (top - towards) / this.person.acc + (d - da) / top);
  }
  /** Seconds for another full length after this one, turning included. */
  timeAgain(): number { return 0.36 + runTime(CREASE[1] - CREASE[0] - RUNNING, this.top, this.person.acc); }

  dive(): void { if (this.running && !this.dived && this.short < 2.6) { this.dived = true; this.person.do('diveIn', 0.1); this.person.aim(CREASE[this.to], this.lane, 0.05); } }

  step(dt: number, tight: boolean): void {
    const p = this.person;
    if (!this.running) {
      // run through, he pulls up, has a look and strolls back to his crease with the bat over the line
      if (this.legs > 0 && (this.rest += dt) > 0.5 && p.v < 0.5 && p.act === 'idle' && !p.strafe) { const s = this.to ? 1 : -1; if (s * (p.x - CREASE[this.to]) > 0.8) { p.go(CREASE[this.to] + s * 0.35, this.lane, 1.4); this.rest = -1e9; } }
      return;
    }
    // to go again he comes in side-on, his eyes on the ball, and is half way round before he stops
    p.strafe = this.turning > 0 || (this.again && this.short < 0.9 && p.v < 4.6);
    if (this.turning > 0) { this.turning -= dt; if (this.turning <= 0) { const from = this.to; this.start((1 - from) as End); } return; }
    if (this.short < 1.2 && p.act === 'run' && (tight || this.again)) p.do('ground', 0.12);
    if (this.short > 0) { this.head(); return; }
    this.home = this.to; this.legs++;
    // (he brakes, turns and pushes off with real legs, which takes the rest of the time a turn costs)
    if (this.again) { this.turning = 0.05; p.go(CREASE[this.to] + (this.to ? -0.35 : 0.35), this.lane, 1); }
    else { this.running = false; if (p.act !== 'diveIn' && p.act !== 'ground') p.do('idle', 0.4); }
  }
}

/** The ball's side of the sum: the earliest it can be at each end's stumps, on the same clock as the runners. */
export interface Threat { at: [number, number] }

/** Seconds in hand if both set off now (or turn again): negative means someone is run out by a good throw. */
export function runMargin(a: Runner, b: Runner, now: number, threat: Threat): number {
  let m = Infinity;
  for (const r of [a, b]) {
    const goal = (1 - r.to) as End, t = r.running ? r.timeHome() + r.timeAgain() : 0.12 + runTime(Math.max(0, Math.abs(CREASE[goal] - r.person.x) - RUNNING), r.top, r.person.acc);
    m = Math.min(m, threat.at[goal] - now - t);
  }
  return m;
}

/** How much daylight a pair wants before they go: brave late in a chase, careful in the morning of a Test. */
export const runCaution = (tempo: number, judgement: number): number => lerp(0.5, 0, smooth(0, 0.62, tempo)) + (1 - judgement) * 0.1;

/** What the batters would shout about a run, taken or not yet. */
export type CrossingTone = 'go' | 'maybe' | 'stay' | 'safe' | 'tight' | 'danger';
export function crossingTone(c: { hand: number; running: boolean }): CrossingTone { return c.running ? (c.hand > 0.4 ? 'safe' : c.hand > 0 ? 'tight' : 'danger') : c.hand > 0.4 ? 'go' : c.hand > 0.05 ? 'maybe' : 'stay'; }
