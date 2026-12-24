// The strip: its character on the day, the cracks that open in it, and the wear that bowlers' boots and landing balls add
// through a match. The physics asks it what each landing spot does; the turf shader asks it how it looks.
//
// Wear is stored in ground coordinates, which are the pitch frame of the southern end. When bowling switches ends the
// pitch frame turns half a circle about the middle of the pitch, so `end` says which frame callers are using.
import { clamp, clamp01, hash2, lerp, noise2, smooth } from '../core/math.ts';
import { PITCH } from './cricket-ball.ts';
import type { SurfaceEnv, SurfaceSample } from './cricket-ball.ts';
import type { Conditions } from './conditions.ts';
import { ValleyWind } from './wind.ts';

export type PitchType = 'green' | 'true' | 'dry' | 'worn' | 'damp';

/** What the turf shader needs to draw the strip, all 0..1. */
export interface PitchLook { grass: number; dry: number; cracks: number; damp: number; wear: number }

interface PitchCharacter {
  label: string;
  note: string;
  look: PitchLook;
  /** multipliers on restitution, friction, seam movement */
  bounce: number; grip: number; seam: number;
  /** variation of bounce from spot to spot, 0..1 */
  uneven: number;
}

export const PITCHES: Record<PitchType, PitchCharacter> = {
  green: { label: 'Green', note: 'A covering of live grass: seam movement and carry all day.', look: { grass: 0.85, dry: 0.1, cracks: 0, damp: 0.2, wear: 0 }, bounce: 1.05, grip: 0.95, seam: 1.65, uneven: 0.05 },
  true: { label: 'True', note: 'Rolled hard and even: pace, carry and value for shots.', look: { grass: 0.3, dry: 0.35, cracks: 0.05, damp: 0, wear: 0.05 }, bounce: 1.04, grip: 1.05, seam: 0.85, uneven: 0.02 },
  dry: { label: 'Dry', note: 'Baked and bare. It will take spin from the first session.', look: { grass: 0.08, dry: 0.85, cracks: 0.4, damp: 0, wear: 0.2 }, bounce: 0.96, grip: 1.55, seam: 0.75, uneven: 0.1 },
  worn: { label: 'Worn', note: 'A fifth-day pitch: cracks, footmarks and the odd one that keeps low.', look: { grass: 0.03, dry: 0.8, cracks: 0.9, damp: 0, wear: 0.75 }, bounce: 0.9, grip: 1.75, seam: 0.95, uneven: 0.3 },
  damp: { label: 'Damp', note: 'Moisture under the surface: it stops on you and nips about until it dries.', look: { grass: 0.45, dry: 0, cracks: 0, damp: 0.85, wear: 0 }, bounce: 0.92, grip: 1.275, seam: 1.45, uneven: 0.16 },
};

const NX = 128, NY = 24;
const X0 = -1.6, X1 = PITCH.length + 1.6, Y0 = -PITCH.halfWidth, Y1 = PITCH.halfWidth;

export class PitchSurface implements SurfaceEnv {
  readonly type: PitchType;
  readonly seed: number;
  /** the breeze over the ground, in the current pitch frame: give it to the ball as `env.wind` */
  wind: ValleyWind;
  bounceScale = 1;
  gripScale = 1;
  seamScale = 1;
  outfieldScale = 1;
  rho = 1.12;
  /** current look, updated as the match goes on */
  readonly look: PitchLook;
  readonly wear = new Float32Array(NX * NY);
  ground?: (x: number, y: number) => number;
  private readonly base: PitchCharacter;
  private conditions: Conditions;
  private uneven = 0;
  private overs = 0;
  private side: 0 | 1 = 0;

  constructor(type: PitchType, conditions: Conditions, seed = 1) {
    this.type = type;
    this.seed = seed;
    this.base = PITCHES[type];
    this.conditions = conditions;
    this.wind = new ValleyWind(conditions.wind, seed);
    this.look = { ...this.base.look };
    if (this.look.wear > 0.3) this.preWear(this.look.wear);
    this.refresh();
  }

  /** 0 bowling from the north, 1 from the south: the frame of the coordinates passed to `sample` and `footmarks`, and of the wind */
  get end(): 0 | 1 { return this.side; }
  set end(e: 0 | 1) { this.side = e; this.wind.end = e; }

  setConditions(c: Conditions): void { this.conditions = c; this.wind = new ValleyWind(c.wind, this.seed); this.wind.end = this.side; this.refresh(); }

  /** Moves the match on: grass dries, damp burns off, cracks open, the footmarks spread. */
  advance(overs: number): void {
    this.overs += overs;
    const b = this.base.look, t = this.overs, l = this.look;
    l.damp = clamp01(b.damp * Math.exp(-t / 45));
    l.grass = clamp01(b.grass * (1 - 0.45 * smooth(20, 260, t)));
    l.dry = clamp01(b.dry + 0.45 * smooth(20, 300, t));
    l.cracks = clamp01(b.cracks + 0.55 * smooth(80, 420, t) * (0.4 + b.dry));
    l.wear = clamp01(b.wear + 0.6 * smooth(10, 400, t));
    this.refresh();
  }

  /** How far it has gone, as data, and back to there. */
  state(): { overs: number; wear: number[] } { return { overs: this.overs, wear: Array.from(this.wear, (w) => Math.round(w * 100)) }; }
  restore(s: { overs: number; wear: number[] }): void { this.overs = 0; this.advance(s.overs); if (s.wear.length === this.wear.length) s.wear.forEach((w, i) => { this.wear[i] = w / 100; }); }

  private refresh(): void {
    const b = this.base, c = this.conditions, l = this.look;
    const dryer = l.dry - b.look.dry, damper = b.look.damp - l.damp;
    this.bounceScale = b.bounce * c.bounce * (1 - 0.06 * dryer) + 0.05 * damper;
    this.gripScale = b.grip * c.grip * (1 + 0.5 * dryer);
    this.seamScale = b.seam * c.seam * lerp(1, 0.75, damper);
    this.outfieldScale = c.outfield;
    this.uneven = clamp01(b.uneven + 0.2 * (l.wear - b.look.wear));
    this.rho = c.rho;
  }

  /** Local behaviour of the spot at (x, y) in the current pitch frame. */
  sample(x: number, y: number, out: SurfaceSample): void {
    if (this.side) { x = PITCH.length - x; y = -y; }
    const w = this.wearAt(x, y), s = this.seed;
    // spot-to-spot variation, skewed low: a worn pitch has more shooters than leapers
    const n = noise2(x * 6.1 + 11, y * 6.1 - 7, s) * 0.6 + noise2(x * 17 - 3, y * 17 + 5, s + 3) * 0.4 - 0.52;
    let e = 1 + this.uneven * (0.6 + 0.8 * w) * n * (n < 0 ? 1.9 : 1.2);
    let mu = 1 + 0.45 * w, kick = 0;
    e -= 0.05 * w;
    if (this.look.cracks > 0.02) {
      const v = Math.abs(noise2(x * 1.25 + 3.1, y * 2.9 - 1.7, s + 9) - 0.5);
      const c = this.look.cracks * (1 - smooth(0.008, 0.04, v));
      if (c > 0.01) {
        const side = hash2(Math.floor(x * 9), Math.floor(y * 9), s + 21) - 0.5;
        kick += side * 2.4 * c;
        e *= 1 + (hash2(Math.floor(x * 11), Math.floor(y * 11), s + 33) - 0.62) * 0.5 * c;
        mu *= 1 + 0.2 * c;
      }
    }
    kick += (noise2(x * 13, y * 13, s + 41) - 0.5) * 1.1 * w * w;
    // boots and landing balls break the surface up; dry, it goes up in a puff, damp, it holds together
    const l = this.look;
    out.firm = (out.firm ?? 0) - 0.3 * w;
    out.dust = Math.max(out.dust ?? 0, clamp01(l.dry * (1 - 0.8 * l.grass) * (1 - l.damp) * (0.35 + 0.65 * Math.max(w, l.cracks * 0.6)) * 1.3));
    out.damp = Math.max(out.damp ?? 0, l.damp);
    out.e *= clamp(e, 0.55, 1.35);
    out.mu *= mu;
    out.seam *= 1 + 0.25 * w;
    out.kick += this.side ? -kick : kick;
  }

  /** Wear at a ground-frame point, 0..1. */
  wearAt(gx: number, gy: number): number {
    const u = ((gx - X0) / (X1 - X0)) * (NX - 1), v = ((gy - Y0) / (Y1 - Y0)) * (NY - 1);
    if (u < 0 || v < 0 || u >= NX - 1 || v >= NY - 1) return 0;
    const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, k = j * NX + i, g = this.wear;
    return (g[k] * (1 - fu) + g[k + 1] * fu) * (1 - fv) + (g[k + NX] * (1 - fu) + g[k + NX + 1] * fu) * fv;
  }

  private stamp(gx: number, gy: number, r: number, k: number): void {
    const du = (X1 - X0) / (NX - 1), dv = (Y1 - Y0) / (NY - 1);
    const i0 = Math.max(0, Math.floor((gx - r - X0) / du)), i1 = Math.min(NX - 1, Math.ceil((gx + r - X0) / du));
    const j0 = Math.max(0, Math.floor((gy - r - Y0) / dv)), j1 = Math.min(NY - 1, Math.ceil((gy + r - Y0) / dv));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(X0 + i * du - gx, Y0 + j * dv - gy) / r;
      if (d < 1) { const q = j * NX + i; this.wear[q] = Math.min(1, this.wear[q] + k * (1 - d * d)); }
    }
  }

  /** The ball has landed at (x, y) in the current pitch frame. Returns the ground-frame point for the turf's own marks. */
  recordBounce(x: number, y: number, speed: number): [number, number] {
    const g: [number, number] = this.end ? [PITCH.length - x, -y] : [x, y];
    this.stamp(g[0], g[1], 0.09, 0.006 + 0.0006 * speed * (0.4 + this.look.dry));
    return g;
  }

  /** A bowler's landing foot and follow-through, bowling from the far end of the current frame. `side` is the y of the release. */
  recordFootmark(side: number, weight = 1): void {
    const k = 0.02 * weight * (0.5 + this.look.dry), s = side < 0 ? -1 : 1;
    for (const [x, y, r, a] of FOOTMARKS) {
      const lx = PITCH.length - x, ly = s * y;
      if (this.end) this.stamp(PITCH.length - lx, -ly, r, k * a); else this.stamp(lx, ly, r, k * a);
    }
  }

  private preWear(w: number): void {
    const keep = this.end;
    for (const e of [0, 1] as const) {
      this.end = e;
      for (let i = 0; i < 26; i++) { this.recordFootmark(-0.6, w * 1.4); this.recordFootmark(0.6, w * 0.8); }
    }
    this.end = keep;
  }
}

/** Metres in front of the bowling crease, metres off the middle, radius, share. The follow-through leaves the danger area. */
const FOOTMARKS: readonly (readonly [number, number, number, number])[] = [
  [0.05, 0.62, 0.22, 0.8], [1.15, 0.5, 0.26, 1.3], [2.3, 0.62, 0.24, 0.8], [3.4, 0.8, 0.24, 0.6], [4.6, 0.95, 0.26, 0.45],
];

export function describePitch(p: PitchSurface): string { return PITCHES[p.type].note; }
