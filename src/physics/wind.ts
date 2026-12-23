// The breeze over the ground: light, set by the valley (air drains off the snow in the morning, comes in off the lake once
// the sun has warmed the land) with gusts that arrive, last a few seconds and die. It is a pure function of place and
// time, so a ball and the forecast of its path feel exactly the same air.
import { clamp } from '../core/math.ts';
import { PITCH } from './constants.ts';
import { windProfile } from './aero.ts';
import type { Spot, Wind } from './aero.ts';

/** A day's wind: mean speed at 10 m (m/s), how gusty it is (share of the mean), and the way it blows in ground coordinates. */
export interface Breeze { speed: number; gust: number; x: number; y: number }
export const CALM: Breeze = { speed: 0, gust: 0, x: 1, y: 0 };

export class ValleyWind implements Wind {
  /** as PitchSurface.end: which way round the caller's frame is */ end: 0 | 1 = 0;
  /** added to the ball's clock, so that every delivery meets its own piece of the day */ offset = 0;
  readonly breeze: Breeze;
  private readonly ux: number;
  private readonly uy: number;
  private readonly phase: number;

  constructor(breeze: Breeze, seed = 1) {
    this.breeze = breeze;
    const l = Math.hypot(breeze.x, breeze.y) || 1;
    this.ux = breeze.x / l; this.uy = breeze.y / l;
    this.phase = (seed * 12.9898) % 6.283;
  }

  /** Strength of the gust at a moment, about -1 lull to 1 gust: three incommensurate waves carried downwind. */
  gustAt(along: number, t: number): number {
    const s = (t + this.offset) - along / Math.max(1, this.breeze.speed), p = this.phase;
    return 0.5 * Math.sin(0.61 * s + p) + 0.32 * Math.sin(1.57 * s + 2.1 * p) + 0.18 * Math.sin(3.9 * s + 4.7 * p);
  }

  at(p: Spot, out: Float64Array): void {
    const b = this.breeze, { x, y, z, t } = p;
    if (b.speed <= 0) { out[0] = 0; out[1] = 0; out[2] = 0; return; }
    const k = this.end ? -1 : 1, gx = this.end ? PITCH.length - x : x, gy = this.end ? -y : y;
    const g = this.gustAt(gx * this.ux + gy * this.uy, t), v = b.speed * windProfile(z) * Math.max(0, 1 + b.gust * g);
    // gusts veer as they come through, and air thrown over the bank lifts and sinks a little high up
    const veer = 0.22 * b.gust * Math.sin(0.43 * (t + this.offset) + 1.3 * this.phase);
    out[0] = k * v * (this.ux - this.uy * veer);
    out[1] = k * v * (this.uy + this.ux * veer);
    out[2] = 0.08 * b.speed * g * clamp(z / 12, 0, 1);
  }
}
