// Reading a batter's movement from a webcam: the mathematics, with no browser in it, so all of it runs under Node.
//
// Two trackers live here. The better one starts from the 33 body landmarks of a pose model. The fallback needs nothing
// but an 80 x 60 grey copy of each frame, and names the stroke from how the moving part of the picture travels.
//
// The pose model never sees a bat, and the player may be holding nothing. Side-on to the camera the far hand also hides
// behind the near one, and depth is mostly guesswork. Reading the blade off the line between the wrists therefore fails
// in practice. What is seen well is the near hand in the picture plane, the turn of the shoulders, the lean and the
// knees. So the tracker keeps a small book of textbook strokes and asks, frame after frame, which moment of which stroke
// this body looks like. That one question answers four: the name of the stroke, how long until the bat meets the ball,
// where the blade points, and where it will be when the picture reaches the screen.
//
// Frames of reference. The camera stands where the bowler does. The pitch frame has x towards the bowler, y to the left
// of somebody facing the bowler (a right-hander's off side is -y) and z up. Landmarks come from the unmirrored picture:
// x to the image right, y down, z smaller nearer the camera. Only the preview is mirrored.
import { DEG, TAU, clamp, clamp01, lerp, smooth } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { batFromAxis } from '../physics/cricket-swing.ts';
import type { Stroke, StrokeKind } from '../physics/cricket-swing.ts';
import type { Pose } from '../physics/cricket-ball.ts';
import type { Hand } from '../physics/cricket-rules.ts';

export type { Hand, Pose, Stroke, StrokeKind };
export type Foot = 'front' | 'back' | 'none';

/** +1 for a left-hander, -1 for a right-hander: the sign of y on the off side. */
const offOf = (hand: Hand): number => (hand === 'left' ? 1 : -1);

function normalise(v: Vec3): Vec3 { const l = Math.hypot(v[0], v[1], v[2]) || 1; v[0] /= l; v[1] /= l; v[2] /= l; return v; }
const set3 = (o: Vec3, x: number, y: number, z: number): Vec3 => { o[0] = x; o[1] = y; o[2] = z; return o; };

// ---------------------------------------------------------------------------------------------------------------------
// Filters

const smoothing = (cutoff: number, dt: number): number => dt / (dt + 1 / (TAU * cutoff));

/**
 * One-Euro filter (Casiez, Roussel and Vogel, 2012): steady when the signal is still, quick when it moves. Any causal
 * filter trails a moving signal by its own time constant, so `predict` adds that back along with the lead asked for.
 */
export class OneEuro {
  value = 0;
  /** rate of change, units per second */ velocity = 0;
  ready = false;
  private raw = 0;
  private t = 0;
  private slip = 0;
  private lag = 0;
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;

  constructor(minCutoff = 1.2, beta = 0.05, dCutoff = 6) { this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff; }

  reset(): void { this.ready = false; this.value = 0; this.velocity = 0; this.slip = 0; this.lag = 0; }

  filter(x: number, t: number): number {
    if (!this.ready) { this.ready = true; this.value = this.raw = x; this.t = t; return x; }
    const dt = t - this.t;
    if (dt <= 0) return this.value;
    const a = smoothing(this.dCutoff, dt);
    // The distance from the filtered value opens the filter; the distance between raw samples is the honest velocity.
    this.slip += ((x - this.value) / dt - this.slip) * a;
    this.velocity += ((x - this.raw) / dt - this.velocity) * a;
    this.raw = x; this.t = t;
    const cutoff = this.minCutoff + this.beta * Math.abs(this.slip);
    this.value += (x - this.value) * smoothing(cutoff, dt);
    this.lag = 1 / (TAU * cutoff);
    return this.value;
  }

  /** The value `lead` seconds after the newest sample. */
  predict(lead = 0): number { return this.value + this.velocity * (lead + this.lag); }
}

/** The same filter for a point: one cutoff for all three axes, so that a straight path stays straight. */
export class PointFilter {
  readonly value: Vec3 = [0, 0, 0];
  readonly velocity: Vec3 = [0, 0, 0];
  ready = false;
  private readonly raw: Vec3 = [0, 0, 0];
  private t = 0;
  private slip = 0;
  private lag = 0;
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;

  constructor(minCutoff = 1.5, beta = 1.5, dCutoff = 6) { this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff; }

  reset(): void { this.ready = false; this.slip = this.lag = 0; set3(this.velocity, 0, 0, 0); }

  filter(x: number, y: number, z: number, t: number): Vec3 {
    const v = this.value, w = this.raw, d = this.velocity;
    if (!this.ready) { this.ready = true; this.t = t; set3(w, x, y, z); return set3(v, x, y, z); }
    const dt = t - this.t;
    if (dt <= 0) return v;
    const a = smoothing(this.dCutoff, dt);
    this.slip += (Math.hypot(x - v[0], y - v[1], z - v[2]) / dt - this.slip) * a;
    d[0] += ((x - w[0]) / dt - d[0]) * a; d[1] += ((y - w[1]) / dt - d[1]) * a; d[2] += ((z - w[2]) / dt - d[2]) * a;
    set3(w, x, y, z); this.t = t;
    const cutoff = this.minCutoff + this.beta * this.slip, b = smoothing(cutoff, dt);
    v[0] += (x - v[0]) * b; v[1] += (y - v[1]) * b; v[2] += (z - v[2]) * b;
    this.lag = 1 / (TAU * cutoff);
    return v;
  }

  predict(lead: number, out: Vec3): Vec3 {
    const k = lead + this.lag;
    return set3(out, this.value[0] + this.velocity[0] * k, this.value[1] + this.velocity[1] * k, this.value[2] + this.velocity[2] * k);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Fallback tracker: small grey frames

export const SMALL_W = 80, SMALL_H = 60;
const CELL = 8, REACH = 4;
/**
 * When a swing is named: no sooner than `from` seconds after it began, and then as soon as it is plain, which it is once
 * its path is `long` (fractions of the frame), or `wide` across the line, or has turned; and no later than `until`,
 * however it looks, with a little `grace` for a bat that is just coming round. The first of two lengths is for a path
 * that is steady, the second for one that may yet become something else.
 */
export const COMMIT = { from: 0.09, until: 0.235, grace: 0.05, path: 0.12, wide: [0.125, 0.17], long: [0.24, 0.3] } as const;
/** The thresholds suit about thirty frames a second. A faster camera is read every other frame. */
const LEAST_DT = 0.022;
/**
 * The front leg goes out while the bat is still up, and the two together look like a bat coming down. So what moves below
 * the hips and within `half` a frame of the legs starts no stroke, for which `free` of the picture has to move elsewhere,
 * and has only `weight` in one. The first and the last are shares of the frame.
 */
const LEGS = { half: 0.07, weight: 0.7, free: 0.0085 };
/** Against the stance, a batter down on a knee is no taller than this. */
const KNEE = 0.85;
/** With a ball on its way a stroke is looked for from `before` it arrives until `after`, and is named between its arrival and `latest`. Seconds. */
const AROUND = { before: 0.55, after: 0.45, latest: 0.12 };
/** Getting back into guard looks like another stroke, so for this long after one there is none, unless a ball is due. */
const REGROUP = 1.2;
/** From the moment a downswing is fast enough to be noticed to the moment it meets the ball, seconds. */
const DOWNSWING = 0.15;

/** RGBA to grey (Rec. 601 luma), mirrored left to right on request. */
export function toGrey(rgba: ArrayLike<number>, w: number, h: number, out: Uint8Array, mirror = false): Uint8Array {
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o++) {
    const s = (y * w + (mirror ? w - 1 - x : x)) * 4;
    out[o] = (rgba[s] * 77 + rgba[s + 1] * 150 + rgba[s + 2] * 29) >> 8;
  }
  return out;
}

/** A movement being followed. Lengths are fractions of the frame, x to the player's right, y down. */
export interface SwingPath {
  t0: number; tPeak: number; peak: number;
  dx: number; dy: number; x0: number; y0: number; x1: number; y1: number;
  minX: number; maxX: number; minY: number; maxY: number;
  /** the furthest it has come down from the highest point before */ drop: number;
  /** the row that only a straight bat gets below */ hips: number;
  frames: number;
  /** the player has dropped to a knee, or the bat works close to the floor */ low: boolean;
  /** pictures in which the player was down on a knee */ knee: number;
  foot: Foot;
}
export interface SwingReading {
  t0: number; tPeak: number; t1: number; dx: number; dy: number; peak: number;
  cross: boolean;
  /** which way it went: +1 the player's right, -1 left, 0 neither */ side: -1 | 0 | 1;
  power: number; loft: number; low: boolean; foot: Foot;
  kind: 'defence' | 'drive' | 'cross';
}
export interface SwingEvent extends SwingReading {
  type: 'onset' | 'commit' | 'swing';
  stroke: Stroke;
  /** when the bat should meet the ball, on the clock of the frames */ contactAt: number;
}

/** How far a movement has come back from where it had gone, to the left (negative) or to the right. */
function returned(s: SwingPath): number {
  const left = s.maxX - s.x0 > 0.06 ? s.maxX - s.x1 : 0, right = s.x0 - s.minX > 0.06 ? s.x1 - s.minX : 0;
  return left > right ? -left : right;
}

/**
 * Sums up a movement. A bat swung across the line first reaches out to the off side, for the cut as for the pull, and
 * only its way back tells the two apart: so a path that has turned counts by where it is going, not by where it has been.
 * `early` is for a swing still under way: its path is short by nature, so only its speed can say that it is a push.
 */
export function classifySwing(s: SwingPath, now: number, early = false): SwingReading {
  const { dx, dy, peak } = s, turn = returned(s), fall = Math.max(Math.abs(dy), s.maxY - s.y0, s.drop), wide = s.maxX - s.minX;
  // From a knee it is a sweep, however straight it has looked so far. A batter who only ducks into a cut keeps the bat up.
  const low = s.low && s.maxY > s.hips, cross = (low && s.knee > 1) || (wide > (low ? 0.6 : s.maxY < s.hips ? 0.75 : 1.2) * fall && wide > 0.12), ax = Math.abs(dx);
  const side = (cross ? Math.sign(Math.abs(turn) > 0.06 ? turn : dx) : ax > fall * 0.45 && ax > 0.06 ? Math.sign(dx) : 0) as -1 | 0 | 1;
  const defence = !cross && peak < (early ? 1.5 : 1.6);
  // Every full stroke finishes high. One that hardly came down before it climbed was meant to go up.
  const loft = clamp01((s.y0 - s.y1) / 0.25) * (1 - smooth(0.05, 0.16, s.maxY - s.y0));
  return {
    t0: s.t0, tPeak: s.tPeak, t1: now, dx, dy, peak, cross, side, power: clamp01((peak - 0.8) / 3.2), loft, low, foot: s.foot,
    kind: defence ? 'defence' : cross ? 'cross' : 'drive',
  };
}

/** Names the stroke of a movement. A right-hander's off side is the player's own right; a left-hander mirrors. */
export function swingToStroke(s: Pick<SwingReading, 'kind' | 'side' | 'dx' | 'dy' | 'power' | 'loft' | 'low' | 'foot'>, hand: Hand = 'right'): Stroke {
  const off = -offOf(hand), side = s.side * off, back = s.foot === 'back';
  if (s.kind === 'defence') return { kind: back ? 'backdefence' : 'defence', aim: side * 12, power: Math.min(0.35, s.power), loft: 0, foot: back ? 'back' : 'front' };
  if (s.kind === 'cross') {
    if (side > 0 && !s.low) return s.loft > 0.8 ? { kind: 'uppercut', aim: 130, power: s.power, loft: s.loft, foot: 'back' } : { kind: 'cut', aim: 80, power: s.power, loft: s.loft * 0.6, foot: 'back' };
    // from the knee it is a sweep; the reverse of it has to travel a long way to the off side to be believed
    if (side > 0 && Math.abs(s.dx) > 0.3) return { kind: 'reversesweep', aim: 106, power: s.power, loft: 0, foot: 'front' };
    if (s.low) return { kind: s.loft > 0.5 ? 'slogsweep' : 'sweep', aim: s.loft > 0.5 ? -62 : -92, power: s.power, loft: s.loft > 0.5 ? s.loft : 0, foot: 'front' };
    return { kind: 'pull', aim: -72, power: s.power, loft: s.loft, foot: 'back' };
  }
  // A straight bat: the sideways share of the path steers it. Small shares stay a plain drive, since a swing that is
  // meant to be straight still wanders by a hand's width.
  const share = clamp(s.dx / Math.max(0.05, Math.abs(s.dy)), -1, 1) * off;
  const aim = side === 0 ? share * 12 : side * (25 + Math.abs(share) * 35);
  const kind: StrokeKind = aim > 24 ? (s.loft > 0.6 ? 'insideout' : 'coverdrive') : aim < -24 ? (aim < -42 ? (s.loft > 0.6 ? 'pickup' : 'flick') : 'ondrive') : s.loft > 0.6 ? 'loft' : 'drive';
  return { kind, aim, power: s.power, loft: s.loft, foot: back ? 'back' : 'front' };
}

/**
 * Follows the moving part of the picture. Feed it mirrored 80 x 60 grey frames. A swing reports itself three times:
 * `onset` as soon as it is one, `commit` when the stroke can be named, early enough to meet the ball, and `swing` when
 * it is over. Told when the ball arrives (`ballAt`), it looks for the stroke there and nowhere else.
 */
export class MotionTracker {
  readonly w: number;
  readonly h: number;
  hand: Hand = 'right';
  /** shoulder width as a share of the frame when set by calibration, else 1: speeds are divided by it */ scale = 1;
  /** share of pixels that changed, and the centre of the change */ energy = 0;
  /** the same without the legs */ free = 0;
  cx = 0.5; cy = 0.5;
  /** frame widths and heights per second */ speed = 0;
  noise = 6;
  /** share of the frame's height that is moving */ tall = 0;
  /** 0..1 how much head, trunk and legs all drift the same way, as they do when somebody walks: now, and over the last quarter of a second */ drift = 0;
  stroll = 0;
  readonly head = { x: 0.5, y: 0.25, ok: false };
  /** the player's outline against the background plate, and the column of the legs */ readonly body = { top: 0, height: 0, x: 0.5, legs: 0.5, ok: false };
  hasBackground = false;
  /** when the next ball reaches the bat, on the clock of the frames, or null when none is on its way */ ballAt: number | null = null;
  swing: (SwingPath & { onset: boolean; commit: SwingReading | null; quiet: number; busy: number; /** mean height of the player so far against the stance */ size: number }) | null = null;
  private readonly prev: Uint8Array;
  /** the frame before that */ private readonly prior: Uint8Array;
  private readonly plate: Float32Array;
  private readonly rows: Float32Array;
  private readonly cols: Float32Array;
  private readonly bands = new Float32Array(9);
  private hasPrev = false;
  private t = 0;
  private fx = 0; private fy = 0;
  private pcx = 0.5; private pcy = 0.5; private prevEnergy = 0;
  private cooldown = 0;
  /** when the last stroke was over */ private ended = -Infinity;
  private stance = 0;
  private hips = 0.6;
  private bdx = 0; private bdy = 0;

  constructor(w = SMALL_W, h = SMALL_H) {
    this.w = w; this.h = h;
    this.prev = new Uint8Array(w * h); this.prior = new Uint8Array(w * h); this.plate = new Float32Array(w * h); this.rows = new Float32Array(h); this.cols = new Float32Array(w);
  }

  reset(): void {
    this.hasPrev = false; this.swing = null; this.cooldown = 0; this.ended = -Infinity; this.energy = this.speed = this.fx = this.fy = this.prevEnergy = this.drift = this.stroll = 0; this.noise = 6;
  }

  /** Remembers the empty room. blend < 1 folds the frame into an existing plate instead. */
  captureBackground(grey: Uint8Array, blend = 1): void {
    const k = this.hasBackground ? blend : 1, p = this.plate;
    for (let i = 0; i < p.length; i++) p[i] += (grey[i] - p[i]) * k;
    this.hasBackground = true;
  }
  clearBackground(): void { this.hasBackground = false; this.head.ok = this.body.ok = false; this.stance = 0; this.hips = 0.6; }

  /** Takes the player's present height in the picture as the ready stance, against which steps are judged. */
  captureStance(): void {
    const b = this.body;
    if (b.ok) { this.stance = b.height; this.hips = clamp(b.top + 0.6 * b.height, 0.45, 0.8); }
  }

  /** Outline of the player against the plate: the head, and how tall the figure stands in the picture. */
  findHead(grey: Uint8Array): { x: number; y: number; ok: boolean } {
    const { w, h, plate, head, body, cols } = this, limit = Math.max(22, this.noise * 4);
    let top = -1, bottom = -1;
    for (let y = 0; y < h; y++) {
      let c = 0;
      for (let x = 0, i = y * w; x < w; x++, i++) if (Math.abs(grey[i] - plate[i]) > limit) c++;
      if (c > w * 0.04) { if (top < 0) top = y; bottom = y; }
    }
    head.ok = body.ok = false;
    if (top < 0) return head;
    let sx = 0, sy = 0, n = 0;
    for (let y = top, y1 = Math.min(h, top + Math.round(h * 0.13)); y < y1; y++) for (let x = 0; x < w; x++) {
      if (Math.abs(grey[y * w + x] - plate[y * w + x]) > limit) { sx += x; sy += y; n++; }
    }
    if (n < 4) return head;
    head.x = (sx / n + 0.5) / w; head.y = (sy / n + 0.5) / h; head.ok = true;
    body.top = top / h; body.height = (bottom - top + 1) / h; body.x = head.x; body.ok = true;
    // Below the hips most of the outline is legs, whatever the bat is doing beside them.
    let low = 0, sum = 0, mid = 0;
    cols.fill(0);
    for (let y = top + Math.round((bottom - top) * 0.6); y <= bottom; y++) for (let x = 0; x < w; x++) if (Math.abs(grey[y * w + x] - plate[y * w + x]) > limit) { cols[x]++; low++; }
    while (mid < w - 1 && (sum += cols[mid]) < low / 2) mid++;
    body.legs = (mid + 0.5) / w;
    return head;
  }

  /** Best match of a block in an earlier frame; sets bdx, bdy to how far it moved and returns how sure that is. */
  private matchBlock(cur: Uint8Array, prev: Uint8Array, x0: number, y0: number): number {
    const { w, h } = this;
    let best = Infinity, still = 0;
    this.bdx = this.bdy = 0;
    for (let dy = -REACH; dy <= REACH; dy++) for (let dx = -REACH; dx <= REACH; dx++) {
      if (x0 + dx < 0 || y0 + dy < 0 || x0 + dx + CELL > w || y0 + dy + CELL > h) continue;
      let sad = 0;
      for (let j = 0; j < CELL && sad < best; j++) {
        const a = (y0 + j) * w + x0, b = (y0 + j + dy) * w + x0 + dx;
        for (let i = 0; i < CELL; i++) sad += Math.abs(cur[a + i] - prev[b + i]);
      }
      if (dx === 0 && dy === 0) still = sad;
      // on a tie the smaller step wins, so a flat wall does not seem to flow
      if (sad < best || (sad === best && dx * dx + dy * dy < this.bdx * this.bdx + this.bdy * this.bdy)) { best = sad; this.bdx = -dx; this.bdy = -dy; }
    }
    return Math.max(0, still - best);
  }

  /**
   * A swing moves the arms and the bat. Somebody walking moves head, trunk and legs sideways together, so the picture is
   * cut into three storeys and each is asked which way it goes. A stroll covers less than a pixel from one frame to the
   * next, hence the look at the frame before the last.
   */
  private watchDrift(grey: Uint8Array, limit: number, dt: number): void {
    const { w, h, prior, rows, bands } = this;
    let all = 0, acc = 0, y0 = 0, y1 = h - 1;
    for (let y = 0; y < h; y++) all += rows[y];
    while (y0 < h && (acc += rows[y0]) < all * 0.03) y0++;
    for (acc = 0; y1 > y0 && (acc += rows[y1]) < all * 0.03;) y1--;
    bands.fill(0);
    for (let by = Math.max(0, y0 - 2); by + CELL <= h && by <= y1; by += CELL) for (let bx = 0; bx + CELL <= w; bx += CELL) {
      let changed = 0;
      for (let j = 0; j < CELL; j += 2) for (let i = 0, r = (by + j) * w + bx; i < CELL; i += 2) if (Math.abs(grey[r + i] - prior[r + i]) > limit) changed++;
      if (changed < 2) continue;
      const g = this.matchBlock(grey, prior, bx, by), k = clamp(Math.floor(((by + CELL / 2 - y0) / (y1 - y0 + 1)) * 3), 0, 2);
      bands[k] += g * clamp(this.bdx, -3, 3); bands[k + 3] += g; bands[k + 6] += g * clamp(this.bdy, -3, 3);
    }
    let least = Infinity, sign = 0;
    for (let k = 0; k < 3; k++) {
      const u = bands[k + 3] > 0 ? bands[k] / bands[k + 3] : 0, v = bands[k + 3] > 0 ? bands[k + 6] / bands[k + 3] : 0;
      if (k === 0) sign = Math.sign(u);
      // nobody walks downwards
      least = Math.min(least, u * sign - Math.abs(v) * 0.5);
    }
    const together = (y1 - y0 + 1) / h > 0.45 ? smooth(0.15, 0.7, least) : 0;
    this.drift += (together - this.drift) * (1 - Math.exp(-dt / 0.09));
  }

  push(grey: Uint8Array, t: number): SwingEvent | null {
    const { w, h, prev, rows } = this, n = w * h;
    if (!this.hasPrev) { prev.set(grey); this.prior.set(grey); this.hasPrev = true; this.t = t; return null; }
    const dt = t - this.t, limit = Math.max(14, this.noise * 3);
    if (dt < LEAST_DT) return null;
    this.t = t;
    let count = 0, free = 0, sx = 0, sy = 0, sw = 0, sum = 0, all = 0;
    const hips = this.body.ok && this.stance > 0 ? this.hips * h : h, legs = this.body.legs * w - 0.5, near = LEGS.half * w;
    for (let y = 0, i = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++, i++) {
        const d = Math.abs(grey[i] - prev[i]);
        sum += d;
        if (d <= limit) continue;
        row += d;
        const c = y > hips && Math.abs(x - legs) < near ? LEGS.weight * d : (free++, d);
        count++; sx += x * c; sy += y * c; sw += c;
      }
      rows[y] = row; all += row;
    }
    // the noise floor follows the picture when nothing moves, and only creeps while something does
    this.noise += (sum / n - this.noise) * (count / n < 0.01 ? 0.08 : 0.005);
    this.energy = count / n; this.free = free / n;
    if (sw > 0) { this.cx = sx / sw / w; this.cy = sy / sw / h; }
    if (all > 0) {
      let a = 0, y0 = 0, y1 = h - 1, acc = 0;
      while (y0 < h && (acc += rows[y0]) < all * 0.05) y0++;
      while (y1 > y0 && (a += rows[y1]) < all * 0.05) y1--;
      this.tall = (y1 - y0 + 1) / h;
    }
    const moving = this.energy > 0.004;
    if (this.energy > 0.006) this.watchDrift(grey, limit, dt); else this.drift *= 0.8;
    this.stroll += (this.drift - this.stroll) * (1 - Math.exp(-dt / 0.25));
    let vx = 0, vy = 0;
    if (moving && this.prevEnergy > 0.004) {
      // The centre of the change follows whatever moves and, unlike block matching, does not saturate on a fast swing.
      vx = (this.cx - this.pcx) / dt; vy = (this.cy - this.pcy) / dt;
    } else if (moving) {
      // with no history for it yet, the blocks that changed say which way they went
      let gx = 0, gy = 0, gw = 0;
      for (let by = 0; by + CELL <= h; by += CELL) for (let bx = 0; bx + CELL <= w; bx += CELL) {
        let ch = 0;
        for (let j = 0; j < CELL; j += 2) for (let i = 0, r = (by + j) * w + bx; i < CELL; i += 2) if (Math.abs(grey[r + i] - prev[r + i]) > limit) ch++;
        if (ch < 3) continue;
        const g = this.matchBlock(grey, prev, bx, by);
        gx += this.bdx * g; gy += this.bdy * g; gw += g;
      }
      if (gw > 0) { vx = gx / gw / w / dt; vy = gy / gw / h / dt; }
    }
    this.pcx = this.cx; this.pcy = this.cy; this.prevEnergy = this.energy;
    const k = 1 - Math.exp(-dt / 0.032);
    this.fx += (vx - this.fx) * k; this.fy += (vy - this.fy) * k;
    if (!moving) { this.fx *= 0.3; this.fy *= 0.3; }
    this.speed = Math.hypot(this.fx, this.fy) / this.scale;
    this.prior.set(prev); prev.set(grey);
    if (this.hasBackground) this.findHead(grey);
    return this.advance(t, dt, moving);
  }

  private advance(t: number, dt: number, moving: boolean): SwingEvent | null {
    if (this.cooldown > 0) this.cooldown -= dt;
    let s = this.swing;
    // Somebody on their way across the room is not batting, and is still settling when they stop.
    const strolling = this.stroll > 0.3 && !(s && s.maxY - s.y0 > 0.12);
    if (strolling && !s?.commit) { this.swing = s = null; this.cooldown = Math.max(this.cooldown, 0.2); }
    // With a ball on its way nothing far from it is a stroke: not the waggle before, and not the walk back to guard.
    // One that went by a while ago is not on its way any more, whether or not anybody said so.
    const ball = this.ballAt !== null && t - this.ballAt < 3 ? this.ballAt : null, due = ball === null ? 0 : t - ball, near = ball !== null && due > -AROUND.before && due < AROUND.after;
    if (ball !== null && !near && !s?.commit) { this.swing = null; return null; }
    if (!s) {
      const resting = ball === null ? t - this.ended < REGROUP : this.ended > ball - AROUND.before;
      // The slower the pictures come, the more has changed from one to the next, even for a shuffle of the feet.
      if (this.energy > 0.01 * this.scale && this.free > LEGS.free * this.scale * clamp(dt * 30, 1, 1.5) && this.speed > 0.45 && this.cooldown <= 0 && !resting) {
        const { cx, cy } = this;
        s = {
          t0: t, tPeak: t, peak: this.speed, dx: 0, dy: 0, x0: cx, y0: cy, x1: cx, y1: cy, minX: cx, maxX: cx, minY: cy, maxY: cy, drop: 0, knee: 0, hips: this.body.ok && this.stance > 0 ? this.hips - 0.1 : this.hips, frames: 1, low: false, foot: 'none',
          onset: false, commit: null, quiet: 0, busy: this.energy, size: 1,
        };
        this.swing = s;
      }
      return null;
    }
    s.frames++;
    s.busy = Math.max(s.busy, this.energy);
    // At the far end of a swing the bat hardly moves, and what is left of the picture's change is the body: not a path.
    if (moving && this.energy > s.busy * 0.4) {
      // The first difference shows the bat's old and new places at once, so the path is measured from the second.
      if (s.frames === 2) { s.x0 = s.minX = s.maxX = this.cx; s.y0 = s.minY = s.maxY = this.cy; }
      s.x1 = this.cx; s.y1 = this.cy; s.dx = s.x1 - s.x0; s.dy = s.y1 - s.y0;
      if (s.frames === 2) s.drop = 0;
      s.drop = Math.max(s.drop, s.y1 - Math.min(s.minY, s.y1));
      s.minX = Math.min(s.minX, s.x1); s.maxX = Math.max(s.maxX, s.x1); s.minY = Math.min(s.minY, s.y1); s.maxY = Math.max(s.maxY, s.y1);
    }
    if (this.speed > s.peak) { s.peak = this.speed; s.tPeak = t; }
    if (this.body.ok && this.stance > 0) {
      // Nearer the camera the figure grows, further away it shrinks, and a batter down on a knee is a third shorter.
      // One row of so small a picture is two hundredths of the figure and the outline flickers, so only the mean has a say.
      const g = this.body.height / this.stance;
      s.size += (g - s.size) / (s.frames - 1);
      if (g < KNEE) s.knee++;
      s.low = s.low || s.knee > 0;
      s.foot = s.low || s.size > 1.06 ? 'front' : s.size < 0.94 ? 'back' : 'none';
    }
    s.low = s.low || (this.cy > 0.7 && Math.abs(s.dx) > 0.15);
    let event: SwingEvent | null = null;
    const path = Math.hypot(s.dx, s.dy), age = t - s.t0 + 0.001;
    s.quiet = this.energy < 0.005 || (this.speed < 0.25 && this.energy < s.busy * 0.6) ? s.quiet + dt : 0;
    const over = s.quiet > 0.055 || age > 0.9;
    if (!s.onset && age > 0.06) { s.onset = true; event = this.report('onset', classifySwing(s, t, true), s); }
    else if (s.onset && !s.commit) {
      // Going out to the off side it may still become a cut or a pull, and going down slowly a push or a drive.
      const back = Math.abs(returned(s)), across = s.maxX - s.minX, fall = s.maxY - s.y0, out = across > 0.75 * fall && s.dx * offOf(this.hand) < 0;
      // The bat rises on its way out to a hook or a sweep, but only comes down to a cut; and a flick leaves the straight line late.
      const rising = s.y0 - s.minY > 0.02, bending = Math.abs(this.fx) > 0.5 * Math.abs(this.fy);
      const plain = (back > 0.06 && across > 0.12) || (out ? across > COMMIT.wide[rising ? 1 : 0] : path > COMMIT.long[bending ? 1 : 0] || (fall > 0.04 && s.maxY - s.y1 > 0.04) || (across > fall && s.dx * offOf(this.hand) > 0));
      // A first step across the room begins like a stroke, and only its drift tells. Nothing is named while that is in doubt, and in the end it is let go.
      const doubt = !near && Math.max(this.drift, this.stroll) > 0.12 && fall < 0.12, late = !doubt && age - COMMIT.until > (out || back > 0 ? COMMIT.grace : 0) && (!near || due > AROUND.latest);
      // A straight bat comes down. What has only risen, or shuffled a little to the side, is a backlift or a step.
      // With a ball there, a bat that went up and has begun to come down is a push at it.
      const real = across > 0.12 || fall > 0.02 || (near && s.drop > 0.015);
      if (real && (late || (age >= COMMIT.from && path >= COMMIT.path && plain && !doubt && (!near || due > 0)) || (over && !doubt && path >= COMMIT.path * 0.6))) {
        s.commit = classifySwing(s, t, true);
        event = this.report('commit', s.commit, s);
      } else if (doubt && age > COMMIT.until + 0.2) { this.swing = null; this.cooldown = 0.2; return null; }
    }
    if (over) {
      this.swing = null;
      // A stutter before the real thing is dropped without a pause, so that the swing it leads into is still caught.
      this.cooldown = 0;
      if (s.commit) this.ended = t;
      // The stroke was named when it had to be played. Its end only adds how hard it was.
      if (s.commit && !event) event = this.report('swing', { ...s.commit, t1: t, tPeak: s.tPeak, peak: s.peak, power: clamp01((s.peak - 0.8) / 3.2) }, s);
    }
    return event;
  }

  private report(type: SwingEvent['type'], r: SwingReading, s: SwingPath): SwingEvent {
    return { type, ...r, stroke: swingToStroke(r, this.hand), contactAt: type === 'swing' ? s.tPeak + 0.03 : s.t0 + DOWNSWING };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Landmarks

export interface Landmark { x: number; y: number; z: number; visibility?: number }
export type Landmarks = ArrayLike<Landmark>;
export const LANDMARK_COUNT = 33;
export const LM = {
  nose: 0, eyeL: 2, eyeR: 5, earL: 7, earR: 8, mouthL: 9, mouthR: 10, shoulderL: 11, shoulderR: 12, elbowL: 13, elbowR: 14, wristL: 15, wristR: 16,
  pinkyL: 17, pinkyR: 18, indexL: 19, indexR: 20, thumbL: 21, thumbR: 22, hipL: 23, hipR: 24, kneeL: 25, kneeR: 26, ankleL: 27, ankleR: 28,
  heelL: 29, heelR: 30, toeL: 31, toeR: 32,
} as const;
/** Bones to draw between landmarks. */
export const SKELETON: ReadonlyArray<readonly [number, number]> = [
  [11, 12], [11, 23], [12, 24], [23, 24], [11, 13], [13, 15], [12, 14], [14, 16], [15, 19], [16, 20], [23, 25], [25, 27], [27, 31], [24, 26], [26, 28], [28, 32], [7, 2], [2, 0], [0, 5], [5, 8],
];

export const makeLandmarks = (): Landmark[] => Array.from({ length: LANDMARK_COUNT }, () => ({ x: 0, y: 0, z: 0, visibility: 0 }));

const seen = (l: Landmark): number => l.visibility ?? 1;
/** A world landmark in the pitch frame, metres from the middle of the hips. */
export function toPitch(l: Landmark, out: Vec3): Vec3 { return set3(out, -l.z, l.x, -l.y); }

/** The middle of the palm, between the wrist and the knuckles. */
function palmOf(w: Landmarks, right: boolean, out: Vec3): Vec3 {
  const o = right ? 1 : 0, a = w[LM.wristL + o], b = w[LM.pinkyL + o], c = w[LM.indexL + o];
  return set3(out, -(0.4 * a.z + 0.3 * b.z + 0.3 * c.z), 0.4 * a.x + 0.3 * b.x + 0.3 * c.x, -(0.4 * a.y + 0.3 * b.y + 0.3 * c.y));
}

/** Where a pair of hands holds the bat, along the blade from the grip point. */
const TOP_HAND = -0.085, BOTTOM_HAND = 0.035;

export interface BatPrior { axis: Vec3; face: Vec3 }
export interface BatReading {
  ok: boolean;
  /** 0..1 */ conf: number;
  /** pitch frame, metres from the middle of the hips */ grip: Vec3;
  /** unit, from the grip to the toe */ axis: Vec3;
  /** unit, out of the face */ face: Vec3;
  head: Vec3; shoulders: Vec3;
  shoulderW: number;
  /** turn of the shoulders, radians: 0 side-on to the bowler, positive as the chest opens towards the bowler */ turn: number;
  /** distance between the hands in the picture plane, metres */ apart: number;
  /** 0..1 how much of the blade's direction was seen rather than supposed */ seen: number;
}
export const makeBatReading = (): BatReading => ({
  ok: false, conf: 0, grip: [0, 0, 0], axis: [0, 0, -1], face: [1, 0, 0], head: [0, 0, 0.6], shoulders: [0, 0, 0.48], shoulderW: 0.36, turn: 0, apart: 0, seen: 0,
});

const _t: Vec3 = [0, 0, 0], _b: Vec3 = [0, 0, 0], _i: Vec3 = [0, 0, 0], _p: Vec3 = [0, 0, 0], _w: Vec3 = [0, 0, 0];

/**
 * Bat and upper body from one set of world landmarks. A right-hander's top hand is the left. With both hands in clear
 * view the handle runs from the top palm through the bottom one, and the face looks where the bottom palm looks. As the
 * far hand disappears the blade falls back on `prior`, or without one on where the arms point.
 */
export function poseToBat(world: Landmarks | null | undefined, hand: Hand, out: BatReading, prior?: BatPrior | null): BatReading {
  out.ok = false; out.conf = 0; out.seen = 0;
  if (!world || world.length < 25) return out;
  const left = hand === 'left', o = offOf(hand);
  const topV = seen(world[left ? LM.wristR : LM.wristL]), botV = seen(world[left ? LM.wristL : LM.wristR]);
  const sl = world[LM.shoulderL], sr = world[LM.shoulderR], trunk = Math.min(1, (seen(sl) + seen(sr)) / 1.2);
  out.conf = (0.75 * Math.max(topV, botV) + 0.25 * Math.min(topV, botV)) * trunk;
  if (!(out.conf >= 0.3)) return out;

  set3(out.shoulders, -(sl.z + sr.z) / 2, (sl.x + sr.x) / 2, -(sl.y + sr.y) / 2);
  out.shoulderW = Math.hypot(sl.x - sr.x, sl.y - sr.y, sl.z - sr.z);
  const front = left ? sr : sl, rear = left ? sl : sr;
  out.turn = Math.atan2(-(front.x - rear.x) * o, rear.z - front.z);
  const el = world[LM.eyeL], er = world[LM.eyeR];
  set3(out.head, -(el.z + er.z) / 2, (el.x + er.x) / 2, -(el.y + er.y) / 2);

  const top = palmOf(world, left, _t), bot = palmOf(world, !left, _b);
  out.apart = Math.hypot(top[1] - bot[1], top[2] - bot[2]);
  const len = Math.hypot(bot[0] - top[0], bot[1] - top[1], bot[2] - top[2]);
  // Two hands on a handle are a palm's width apart. Closer than that the line between them is noise, and much further
  // apart one of them was guessed.
  const line = smooth(0.35, 0.75, Math.min(topV, botV)) * smooth(0.02, 0.06, len) * (1 - smooth(0.18, 0.34, len));
  const a = out.axis;
  if (prior) set3(a, prior.axis[0], prior.axis[1], prior.axis[2]);
  else {
    // The arms swing the bat like the lash of a whip: hanging it hangs, and once they rise it runs on ahead of them.
    set3(a, (top[0] + bot[0]) / 2 - out.shoulders[0], (top[1] + bot[1]) / 2 - out.shoulders[1], (top[2] + bot[2]) / 2 - out.shoulders[2]);
    normalise(a);
    a[2] -= 0.35;
    normalise(a);
  }
  const k = line / (len || 1);
  a[0] = a[0] * (1 - line) + (bot[0] - top[0]) * k; a[1] = a[1] * (1 - line) + (bot[1] - top[1]) * k; a[2] = a[2] * (1 - line) + (bot[2] - top[2]) * k;
  if (Math.hypot(a[0], a[1], a[2]) < 1e-3) set3(a, 0, 0, -1);
  normalise(a);
  out.seen = line;

  // each hand says where the grip is; the one in view says it louder
  const wt = topV * topV + 1e-4, wb = botV * botV + 1e-4, ws = wt + wb, g = out.grip;
  for (let j = 0; j < 3; j++) g[j] = (wt * (top[j] - a[j] * TOP_HAND) + wb * (bot[j] - a[j] * BOTTOM_HAND)) / ws;

  // The palm of the bottom hand: wrist, first and last knuckle span it, and it pushes the bat towards the ball.
  const s = left ? 0 : 1;
  toPitch(world[LM.wristL + s], _w); toPitch(world[LM.indexL + s], _i); toPitch(world[LM.pinkyL + s], _p);
  for (let j = 0; j < 3; j++) { _i[j] -= _w[j]; _p[j] -= _w[j]; }
  const sg = left ? 1 : -1, f = out.face;
  const nx = (_i[1] * _p[2] - _i[2] * _p[1]) * sg, ny = (_i[2] * _p[0] - _i[0] * _p[2]) * sg, nz = (_i[0] * _p[1] - _i[1] * _p[0]) * sg;
  const nl = Math.hypot(nx, ny, nz), palm = line * smooth(0.0006, 0.002, nl);
  if (prior) set3(f, prior.face[0], prior.face[1], prior.face[2]); else set3(f, 1, 0, 0);
  if (palm > 0) for (let j = 0; j < 3; j++) f[j] = f[j] * (1 - palm) + ((j === 0 ? nx : j === 1 ? ny : nz) / nl) * palm;
  squareTo(f, a);
  out.ok = true;
  return out;
}

/** Turns f until it stands at right angles to the unit vector a. */
function squareTo(f: Vec3, a: Vec3): Vec3 {
  const d = f[0] * a[0] + f[1] * a[1] + f[2] * a[2];
  f[0] -= a[0] * d; f[1] -= a[1] * d; f[2] -= a[2] * d;
  if (Math.hypot(f[0], f[1], f[2]) < 1e-3) { set3(f, -a[2], 0, a[0]); if (Math.hypot(f[0], f[2]) < 1e-3) set3(f, 1, 0, 0); }
  return normalise(f);
}

// ---------------------------------------------------------------------------------------------------------------------
// Where the player stands

/** Vertical field of view assumed for a webcam; laptops and common USB cameras lie within a few degrees of it. */
export const CAMERA_FOV = 43;
/** Height of a webcam on a desk or a laptop above the floor, metres. */
const CAMERA_HEIGHT = 1;
const focal = (vfov: number): number => 0.5 / Math.tan((vfov / 2) * DEG);

export interface RoomFit {
  ok: boolean;
  /** image heights per metre at the player */ scale: number;
  /** middle of the hips, image heights from the centre, to the image right and down */ u: number; v: number;
  /** metres from the camera */ distance: number;
}
export const makeRoomFit = (): RoomFit => ({ ok: false, scale: 0.4, u: 0, v: 0, distance: 2.5 });

const TRUNK = [LM.nose, LM.shoulderL, LM.shoulderR, LM.hipL, LM.hipR, LM.kneeL, LM.kneeR];
/**
 * Lays the body, whose size is known in metres, over its picture: the scale that fits gives the distance. Unlike the
 * width of the shoulders this keeps working when the player stands side-on.
 */
export function fitRoom(world: Landmarks, image: Landmarks | null, aspect: number, out: RoomFit, vfov = CAMERA_FOV): RoomFit {
  out.ok = false;
  if (!image || image.length < LANDMARK_COUNT) return out;
  let sw = 0, sx = 0, sy = 0, su = 0, sv = 0;
  for (const i of TRUNK) { const w = seen(image[i]); sw += w; sx += w * world[i].x; sy += w * world[i].y; su += w * image[i].x * aspect; sv += w * image[i].y; }
  if (sw < 2) return out;
  sx /= sw; sy /= sw; su /= sw; sv /= sw;
  let num = 0, den = 0;
  for (const i of TRUNK) {
    const w = seen(image[i]), dx = world[i].x - sx, dy = world[i].y - sy;
    num += w * (dx * (image[i].x * aspect - su) + dy * (image[i].y - sv)); den += w * (dx * dx + dy * dy);
  }
  const scale = num / (den || 1);
  if (!(scale > 0.05 && scale < 3)) return out;
  out.scale = scale; out.u = su - scale * sx - aspect / 2; out.v = sv - scale * sy - 0.5; out.distance = focal(vfov) / scale;
  out.ok = true;
  return out;
}

/** Distance from the width of a pair of shoulders facing the camera, as a share of the frame's width. */
export function distanceFromShoulders(share: number, aspect: number, vfov = CAMERA_FOV, shoulders = 0.37): number {
  return share > 0.005 ? (focal(vfov) * shoulders) / (share * aspect) : Infinity;
}

/** The ready stance, against which everything else is judged. */
export interface Neutral {
  hand: Hand;
  grip: Vec3; shoulders: Vec3; head: Vec3;
  turn: number;
  /** ankles from the hips, pitch frame */ front: Vec3; back: Vec3;
  /** hips above the ankles */ hip: number;
  /** shoulders to hips */ trunk: number;
  room: RoomFit | null;
  /** rows of the feet and place of the eyes in the picture, image heights from its centre */ frontRow: number; backRow: number; eyeU: number; eyeV: number;
}

/** Until the player has taken guard: what the pose model reports for an ordinary stance. */
export function defaultNeutral(hand: Hand): Neutral {
  const o = offOf(hand);
  return {
    hand, grip: [0.12, 0.2 * o, 0.07], shoulders: [0.02, 0.09 * o, 0.48], head: [0.09, 0.2 * o, 0.68], turn: 9 * DEG, front: [0.08, 0.06 * o, -0.7], back: [-0.14, 0.03 * o, -0.68],
    hip: 0.69, trunk: 0.49, room: null, frontRow: 0.4, backRow: 0.37, eyeU: 0, eyeV: -0.2,
  };
}

const mixTo = (o: Vec3, v: ArrayLike<number>, k: number): void => { o[0] += (v[0] - o[0]) * k; o[1] += (v[1] - o[1]) * k; o[2] += (v[2] - o[2]) * k; };
const _fa: Vec3 = [0, 0, 0], _ba: Vec3 = [0, 0, 0], _room = makeRoomFit(), _read = makeBatReading();

/** Takes the player's present posture as the ready stance; blend < 1 averages it into `out`. */
export function captureNeutral(world: Landmarks, image: Landmarks | null, aspect: number, hand: Hand, out: Neutral, blend = 1): Neutral {
  const r = poseToBat(world, hand, _read), k = blend;
  if (!r.ok) return out;
  const f = hand === 'left' ? 1 : 0, lean = Math.hypot(r.shoulders[0], r.shoulders[1], r.shoulders[2]);
  toPitch(world[LM.ankleL + f], _fa); toPitch(world[LM.ankleR - f], _ba);
  out.hand = hand;
  mixTo(out.grip, r.grip, k); mixTo(out.shoulders, r.shoulders, k); mixTo(out.head, r.head, k); mixTo(out.front, _fa, k); mixTo(out.back, _ba, k);
  out.turn += (r.turn - out.turn) * k; out.hip += (-(_fa[2] + _ba[2]) / 2 - out.hip) * k; out.trunk += (lean - out.trunk) * k;
  const room = fitRoom(world, image, aspect, _room);
  if (image && room.ok) {
    const n = (out.room ??= { ...room }), j = blend, ir = image;
    n.ok = true; n.scale += (room.scale - n.scale) * j; n.u += (room.u - n.u) * j; n.v += (room.v - n.v) * j; n.distance += (room.distance - n.distance) * j;
    const eu = ((ir[LM.eyeL].x + ir[LM.eyeR].x) / 2 - 0.5) * aspect, ev = (ir[LM.eyeL].y + ir[LM.eyeR].y) / 2 - 0.5;
    out.frontRow += (ir[LM.ankleL + f].y - 0.5 - out.frontRow) * j; out.backRow += (ir[LM.ankleR - f].y - 0.5 - out.backRow) * j;
    out.eyeU += (eu - out.eyeU) * j; out.eyeV += (ev - out.eyeV) * j;
  }
  return out;
}

export interface Stride {
  foot: Foot;
  /** 0..1, a full stride being about half a metre */ amount: number;
  /** 0 upright to 1 down on a knee */ crouch: number;
  /** how far the front foot and the body have gone towards the bowler, metres, negative away */ front: number; body: number;
}
export const makeStride = (): Stride => ({ foot: 'none', amount: 0, crouch: 0, front: 0, body: 0 });

/** How far a point on the floor has come towards the camera, from the row of the picture it stands in. */
function advance(row: number, before: number, room: RoomFit): number {
  // The floor directly under the player lies `c` below the horizon; nearer the camera it drops further down the picture.
  const c = room.scale * CAMERA_HEIGHT, d = row - before;
  return (room.distance * d) / Math.max(0.12, c + d);
}

/**
 * Footwork against the ready stance. Landmarks in metres are centred on the hips and hardly notice a step towards the
 * camera, while in the picture the foot that steps forward visibly comes down it. So the picture decides whenever it
 * is given and shows the feet; otherwise the spread of the feet and the balance of the body over them have to do.
 */
export function detectStride(world: Landmarks, neutral: Neutral, out: Stride, image?: Landmarks | null, aspect = 4 / 3): Stride {
  const f = neutral.hand === 'left' ? 1 : 0, k = 0.49 / clamp(neutral.trunk, 0.3, 0.75);
  toPitch(world[LM.ankleL + f], _fa); toPitch(world[LM.ankleR - f], _ba);
  const drop = (neutral.hip + (_fa[2] + _ba[2]) / 2) * k;
  out.crouch = smooth(0.09, 0.32, drop);
  let front = NaN, back = NaN, body = NaN;
  if (image && neutral.room) {
    const room = fitRoom(world, image, aspect, _room);
    if (room.ok) body = clamp(neutral.room.distance - room.distance, -1.2, 1.2);
    const a = image[LM.ankleL + f], b = image[LM.ankleR - f];
    // a foot below the edge of the picture is a guess
    if (seen(a) > 0.4 && a.y < 1.02) front = advance(a.y - 0.5, neutral.frontRow, neutral.room);
    if (seen(b) > 0.25 && b.y < 1.02) back = advance(b.y - 0.5, neutral.backRow, neutral.room);
  }
  if (Number.isNaN(front)) {
    const fx = (_fa[0] - neutral.front[0]) * k, bx = (_ba[0] - neutral.back[0]) * k;
    const lean = (-(world[LM.shoulderL].z + world[LM.shoulderR].z) / 2 - neutral.shoulders[0]) * k, middle = (fx + bx) / 2;
    if (Number.isNaN(body)) {
      // feet further apart with the weight over the front one, or the hips sitting back over the rear one
      front = Math.max(0, fx - bx) + 0.7 * lean - 0.8 * middle;
      body = front * 0.5;
      if (middle > 0.05 && lean < 0.04) front = body = -(middle - 0.4 * lean);
    } else front = body * 1.6;
  }
  if (Number.isNaN(back)) back = Math.min(0, front);
  if (Number.isNaN(body)) body = (front + back) / 2;
  out.front = front; out.body = body;
  // down on a knee the feet are far apart, whatever else the numbers say
  const fwd = Math.max(front, out.crouch > 0.6 ? 0.3 : 0);
  // The rear foot hides behind the front one and is often misplaced, so going back needs the word of both, or of the body.
  const away = -Math.max((front + back) / 2, Math.min(front, body) * 1.2);
  if (fwd > 0.12) { out.foot = 'front'; out.amount = smooth(0.06, 0.42, fwd); }
  else if (away > 0.08 && front < 0.03) { out.foot = 'back'; out.amount = smooth(0.03, 0.24, away); }
  else { out.foot = 'none'; out.amount = 0; }
  return out;
}

/**
 * How far the eyes have moved from the ready stance, metres in the pitch frame: the game shifts its camera by this, so
 * that the ground seems to lie behind the screen.
 */
export function headOffset(world: Landmarks, neutral: Neutral, out: Vec3, image?: Landmarks | null, aspect = 4 / 3): Vec3 {
  if (image && neutral.room) {
    const s = neutral.room.scale, room = fitRoom(world, image, aspect, _room);
    const u = ((image[LM.eyeL].x + image[LM.eyeR].x) / 2 - 0.5) * aspect, v = (image[LM.eyeL].y + image[LM.eyeR].y) / 2 - 0.5;
    set3(out, room.ok ? neutral.room.distance - room.distance : 0, (u - neutral.eyeU) / s, -(v - neutral.eyeV) / s);
  } else {
    const l = world[LM.eyeL], r = world[LM.eyeR];
    set3(out, -(l.z + r.z) / 2 - neutral.head[0], (l.x + r.x) / 2 - neutral.head[1], -(l.y + r.y) / 2 - neutral.head[2]);
  }
  for (let i = 0; i < 3; i++) out[i] = clamp(out[i], -0.7, 0.7);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The book of strokes: a batter made of a few key poses

export type BookStroke = 'stance' | 'backlift' | 'leave' | 'drive' | 'coverdrive' | 'ondrive' | 'loft' | 'flick' | 'defence' | 'backdefence' | 'cut' | 'pull' | 'hook' | 'sweep';

/** A moment of a stroke, for a right-hander whose hips stand over the origin in the stance. Metres and degrees. */
export interface Figure {
  grip: Vec3; axis: Vec3; face: Vec3;
  hips: Vec3; hipTurn: number;
  /** middle of the shoulders, and how far the chest has opened towards the bowler */ shoulders: Vec3; turn: number;
  /** ankles */ front: Vec3; back: Vec3;
}
const F = (grip: Vec3, axis: Vec3, face: Vec3, hips: Vec3, hipTurn: number, shoulders: Vec3, turn: number, front: Vec3 = [0.2, -0.04, 0.08], back: Vec3 = [-0.2, -0.04, 0.08]): Figure =>
  ({ grip, axis: normalise(axis), face: squareTo(face, axis), hips, hipTurn, shoulders, turn, front, back });

const STANCE = F([0.02, -0.31, 0.83], [-0.27, -0.03, -0.96], [0.93, -0.25, -0.25], [0, 0, 0.87], 8, [0.03, -0.17, 1.31], 10);
const LIFT = F([-0.17, -0.27, 1.1], [-0.6, -0.16, 0.78], [0.05, -0.98, -0.17], [-0.03, 0, 0.88], 2, [0, -0.15, 1.34], -6);
const HIGH = F([-0.2, -0.3, 1.28], [-0.66, -0.2, 0.72], [0.05, -0.98, -0.2], [-0.1, -0.02, 0.89], -6, [-0.06, -0.17, 1.36], -14);
/** Meeting the ball, on the way through, and the finish. */
type Strike = readonly [Figure, Figure, Figure];
const FRONT: Vec3 = [0.62, -0.12, 0.08], REAR: Vec3 = [-0.18, -0.04, 0.12];
const DRIVE: Strike = [
  F([0.36, -0.3, 0.93], [-0.16, -0.02, -0.985], [0.985, -0.02, -0.16], [0.22, -0.04, 0.8], 28, [0.34, -0.21, 1.24], 14, FRONT, REAR),
  F([0.62, -0.26, 1.2], [0.8, 0.02, 0.6], [-0.6, 0, 0.8], [0.27, -0.04, 0.81], 36, [0.4, -0.2, 1.26], 24, FRONT, REAR),
  F([0.46, -0.02, 1.46], [-0.3, 0.5, 0.81], [-0.8, -0.59, 0.08], [0.29, -0.04, 0.83], 44, [0.4, -0.16, 1.3], 40, FRONT, REAR)];
const CUT_F: Vec3 = [0.1, -0.16, 0.08], CUT_B: Vec3 = [-0.36, -0.3, 0.08];
const CUT: Strike = [
  F([0.12, -0.6, 1.06], [-0.35, -0.88, -0.32], [0.9, -0.42, 0.17], [-0.12, -0.14, 0.85], -14, [-0.02, -0.34, 1.29], -22, CUT_F, CUT_B),
  F([0.42, -0.42, 1], [0.75, -0.6, -0.28], [0.5, 0.8, -0.3], [-0.1, -0.14, 0.85], 0, [0.02, -0.33, 1.29], 0, CUT_F, CUT_B),
  F([0.34, 0.02, 1.25], [0.15, 0.86, 0.48], [-0.9, 0.3, -0.3], [-0.08, -0.12, 0.86], 24, [0.03, -0.28, 1.32], 34, CUT_F, CUT_B)];
const PULL_F: Vec3 = [0.1, 0.1, 0.08], PULL_B: Vec3 = [-0.36, -0.14, 0.08];
const PULL: Strike = [
  F([0.3, -0.36, 1.14], [0.05, -0.98, -0.17], [0.97, 0.08, -0.2], [-0.13, 0, 0.87], 40, [-0.03, -0.12, 1.33], 40, PULL_F, PULL_B),
  F([0.4, 0.04, 1.18], [0.82, 0.56, 0.05], [-0.56, 0.82, 0], [-0.12, 0.02, 0.87], 62, [-0.02, -0.1, 1.33], 66, PULL_F, PULL_B),
  F([0.08, 0.3, 1.32], [-0.62, 0.7, 0.34], [-0.75, -0.65, 0], [-0.12, 0.02, 0.88], 78, [-0.03, -0.08, 1.35], 92, PULL_F, PULL_B)];
const KNEE_F: Vec3 = [0.72, -0.08, 0.08], KNEE_B: Vec3 = [-0.42, 0.02, 0.1];
const SWEEP: Strike = [
  F([0.62, -0.36, 0.6], [0.2, -0.9, -0.38], [0.92, 0.3, -0.25], [0.2, -0.02, 0.5], 34, [0.32, -0.24, 0.95], 30, KNEE_F, KNEE_B),
  F([0.68, 0, 0.68], [0.84, 0.54, -0.08], [-0.54, 0.84, 0], [0.22, 0, 0.5], 52, [0.35, -0.2, 0.96], 58, KNEE_F, KNEE_B),
  F([0.34, 0.24, 0.92], [-0.42, 0.78, 0.46], [-0.85, -0.5, 0], [0.22, 0, 0.51], 66, [0.33, -0.16, 0.98], 84, KNEE_F, KNEE_B)];
const BLOCK = F([0.44, -0.3, 0.9], [-0.24, 0, -0.97], [0.97, 0, -0.24], [0.24, -0.04, 0.8], 24, [0.36, -0.22, 1.22], 12, [0.6, -0.12, 0.08], REAR);
const HOLD = F([0.06, -0.3, 1.12], [-0.12, 0, -0.99], [0.99, 0, -0.12], [-0.22, -0.02, 0.91], 6, [-0.12, -0.17, 1.38], 6, [0.02, -0.1, 0.08], [-0.44, -0.12, 0.08]);

/** Turned about the batter's own axis, `deg` towards the off side, with the hands `up` higher. */
function turned(k: Figure, deg: number, up = 0): Figure {
  const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG);
  const about = (v: Vec3, x: number, y: number, z = 0): Vec3 => [x + (v[0] - x) * c + (v[1] - y) * s, y - (v[0] - x) * s + (v[1] - y) * c, v[2] + z];
  const q = Math.sin(deg * 0.25 * DEG), sh = k.shoulders;
  return {
    ...k, grip: about(k.grip, 0.04, -0.14, up), axis: about(k.axis, 0, 0), face: about(k.face, 0, 0), hipTurn: k.hipTurn - deg * 0.3, turn: k.turn - deg * 0.5,
    shoulders: [sh[0] + sh[1] * q, sh[1] - (sh[0] - 0.1) * q, sh[2]], front: [k.front[0], k.front[1] - (k.front[0] + 0.2) * Math.sin(deg * 0.55 * DEG), k.front[2]],
  };
}
const each = (t: Strike, deg: readonly number[], up: readonly number[] = [0, 0, 0]): Strike => [turned(t[0], deg[0], up[0]), turned(t[1], deg[1], up[1]), turned(t[2], deg[2], up[2])];

interface Entry {
  /** what it is called when played, null for a movement that is no stroke */ kind: StrokeKind | null;
  aim: number; lift: Figure; strike: Strike;
  /** seconds from the top of the backlift to the ball */ down: number;
  /** pushed at the ball rather than swung through it */ soft: boolean;
  /** 1 played going forward, -1 going back, 0 neither */ foot: number;
}
const entry = (kind: StrokeKind | null, aim: number, lift: Figure, strike: Strike, down: number, soft = false): Entry => ({ kind, aim, lift, strike, down, soft, foot: strike[0].front[0] > 0.4 ? 1 : strike[0].back[0] < -0.3 ? -1 : 0 });
const BOOK: Record<Exclude<BookStroke, 'stance'>, Entry> = {
  backlift: entry(null, 0, LIFT, [STANCE, STANCE, STANCE], 0.6, true),
  leave: entry(null, 0, HIGH, [HIGH, HIGH, HIGH], 0.3, true),
  drive: entry('drive', 0, LIFT, DRIVE, 0.25),
  coverdrive: entry('coverdrive', 46, LIFT, each(DRIVE, [40, 40, 40]), 0.25),
  ondrive: entry('ondrive', -26, LIFT, each(DRIVE, [-22, -22, -22]), 0.25),
  loft: entry('loft', 0, HIGH, each(DRIVE, [0, 0, 0], [0.03, 0.2, 0.18]), 0.24),
  flick: entry('flick', -62, LIFT, each(DRIVE, [-26, -50, -60]), 0.24),
  defence: entry('defence', 0, LIFT, [BLOCK, BLOCK, BLOCK], 0.36, true),
  backdefence: entry('backdefence', 4, LIFT, [HOLD, HOLD, HOLD], 0.36, true),
  cut: entry('cut', 86, HIGH, CUT, 0.25),
  pull: entry('pull', -80, HIGH, PULL, 0.25),
  hook: entry('hook', -120, HIGH, each(PULL, [0, 0, 0], [0.3, 0.32, 0.25]), 0.24),
  sweep: entry('sweep', -96, LIFT, SWEEP, 0.27),
};
export const BOOK_STROKES = Object.keys(BOOK) as Exclude<BookStroke, 'stance'>[];

const mix = (o: Vec3, a: Vec3, b: Vec3, u: number): Vec3 => set3(o, a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u);
/** Along the great circle from one unit vector to another. */
function arc(o: Vec3, a: Vec3, b: Vec3, u: number): Vec3 {
  const th = Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1)), s = Math.sin(th);
  if (s < 1e-3) return normalise(mix(o, a, b, u));
  const p = Math.sin((1 - u) * th) / s, q = Math.sin(u * th) / s;
  return normalise(set3(o, a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q));
}
function blend(o: Figure, a: Figure, b: Figure, u: number): Figure {
  mix(o.grip, a.grip, b.grip, u); mix(o.hips, a.hips, b.hips, u); mix(o.shoulders, a.shoulders, b.shoulders, u); mix(o.front, a.front, b.front, u); mix(o.back, a.back, b.back, u);
  arc(o.axis, a.axis, b.axis, u); arc(o.face, a.face, b.face, u); squareTo(o.face, o.axis);
  o.hipTurn = lerp(a.hipTurn, b.hipTurn, u); o.turn = lerp(a.turn, b.turn, u);
  return o;
}
export const makeFigure = (): Figure => F([0, 0, 0], [0, 0, -1], [1, 0, 0], [0, 0, 0], 0, [0, 0, 0], 0, [0, 0, 0], [0, 0, 0]);
const bend = (a: number, b: number, c: number, d: number, u: number): number => 0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u * u * u);

/**
 * The textbook batter `t` seconds from meeting the ball, right-handed. It serves three masters: the tracker compares
 * the player with it, the preview draws it as the outline to stand in, and the tests play it.
 */
export function bookFigure(stroke: BookStroke, t: number, out: Figure = makeFigure()): Figure {
  if (stroke === 'stance') return blend(out, STANCE, STANCE, 0);
  const { lift, strike, down, soft } = BOOK[stroke], over = soft ? 0.3 : 1.5 * down, home = over + 0.45;
  if (t < -down) blend(out, STANCE, lift, smooth(-down - 0.5, -down - 0.08, t));
  else if (t < over) {
    // position along lift, ball, through, finish: gathering speed into the ball, then running out of it
    const x = t < 0 ? (soft ? smooth(-down, 0, t) : ((t + down) / down) ** 2) : soft ? 1 : t < down / 2 ? 1 + t / (down / 2) : 3 - (1 - (t - down / 2) / down) ** 2;
    const at = (i: number): Figure => (i <= 0 ? lift : strike[Math.min(2, i - 1)]);
    const i = Math.min(2, Math.floor(x)), u = clamp01(x - i), a = at(i), b = at(i + 1);
    blend(out, a, b, u);
    if (!soft) {
      const p = at(i - 1), q = at(i + 2);
      for (let j = 0; j < 3; j++) { out.grip[j] = bend(p.grip[j], a.grip[j], b.grip[j], q.grip[j], u); out.shoulders[j] = bend(p.shoulders[j], a.shoulders[j], b.shoulders[j], q.shoulders[j], u); }
    }
  } else return blend(out, strike[2], STANCE, smooth(home, home + 0.8, t));
  // the feet and hips are in place before the bat comes down
  const st = smooth(-down - 0.2, -0.06, t), c = strike[0];
  mix(out.front, STANCE.front, c.front, st); mix(out.back, STANCE.back, c.back, st);
  if (c.front !== STANCE.front) out.front[2] += 0.05 * Math.sin(Math.PI * st);
  if (t < 0) mix(out.hips, STANCE.hips, c.hips, st);
  return out;
}

export interface FigureCamera { distance: number; height: number; /** degrees, down is negative */ pitch: number; fov: number; aspect: number; /** sideways shift of the player, metres */ side: number }
export const FIGURE_CAMERA: FigureCamera = { distance: 2.6, height: 1, pitch: 0, fov: CAMERA_FOV, aspect: 4 / 3, side: 0 };
const _elbow: Vec3 = [0, 0, 0], _ha: Vec3 = [0, 0, 0], _s0: Vec3 = [0, 0, 0];

/** Places the joint between two bones of lengths l1 and l2, bent towards `pole`. */
function joint(a: Vec3, b: Vec3, l1: number, l2: number, px: number, py: number, pz: number, out: Vec3): Vec3 {
  let dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const d = clamp(Math.hypot(dx, dy, dz), 0.05, (l1 + l2) * 0.999), l = Math.hypot(dx, dy, dz) || 1;
  dx /= l; dy /= l; dz /= l;
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), out2 = Math.sqrt(Math.max(0, l1 * l1 - along * along)), k = px * dx + py * dy + pz * dz;
  px -= dx * k; py -= dy * k; pz -= dz * k;
  const m = Math.hypot(px, py, pz) || 1;
  return set3(out, a[0] + dx * along + (px / m) * out2, a[1] + dy * along + (py / m) * out2, a[2] + dz * along + (pz / m) * out2);
}

/** The landmarks a perfect pose model would report for a figure, in metres and in the picture of a camera. */
export function figureLandmarks(k: Figure, hand: Hand, world: Landmark[], image: Landmark[] | null = null, cam: FigureCamera = FIGURE_CAMERA): void {
  const m = hand === 'left' ? -1 : 1, hx = k.hips[0], hy = k.hips[1], hz = k.hips[2];
  // a left-hander is the mirror image, so left and right change names as well
  const id = (i: number): number => (m > 0 || i === 0 ? i : i < 7 ? 7 - i : i < 9 ? 15 - i : i % 2 ? i + 1 : i - 1);
  const c = Math.cos((cam.pitch ?? 0) * DEG), s = Math.sin((cam.pitch ?? 0) * DEG), fl = focal(cam.fov);
  const put = (i: number, x: number, y: number, z: number, v = 0.98): void => {
    const j = id(i), w = world[j];
    w.x = (y - hy) * m; w.y = -(z - hz); w.z = -(x - hx); w.visibility = v;
    if (!image) return;
    const dep = cam.distance - x, up = z - cam.height, zc = dep * c - up * s, yc = up * c + dep * s, p = image[j];
    p.x = 0.5 + (fl * (y * m + cam.side)) / zc / cam.aspect; p.y = 0.5 - (fl * yc) / zc; p.z = 0; p.visibility = v;
  };
  const along = (deg: number): readonly [number, number] => [Math.cos(deg * DEG), Math.sin(deg * DEG)];
  // shoulders and hips lie along the pitch side-on and turn the chest to the bowler as they open
  const [sx, sy] = along(k.turn), [px, py] = along(k.hipTurn), S = k.shoulders;
  put(LM.hipL, hx + px * 0.1, hy + py * 0.1, hz); put(LM.hipR, hx - px * 0.1, hy - py * 0.1, hz);
  const ups: Vec3 = normalise([S[0] - hx, S[1] - hy, S[2] - hz]), ex = S[0] + ups[0] * 0.2 + 0.05, ey = S[1] + ups[1] * 0.2 - 0.03, ez = S[2] + ups[2] * 0.2 + 0.02;
  put(LM.nose, ex + 0.05, ey - 0.03, ez - 0.03); put(LM.eyeL, ex + 0.03, ey + 0.02, ez); put(LM.eyeR, ex + 0.01, ey - 0.04, ez);
  for (const i of [1, 3]) put(i, ex + 0.03, ey + 0.02 + (i - 2) * 0.012, ez); for (const i of [4, 6]) put(i, ex + 0.01, ey - 0.04 - (i - 5) * 0.012, ez);
  put(LM.earL, ex - 0.03, ey + 0.08, ez - 0.02); put(LM.earR, ex - 0.09, ey - 0.03, ez - 0.02); put(LM.mouthL, ex + 0.04, ey + 0.005, ez - 0.07); put(LM.mouthR, ex + 0.03, ey - 0.04, ez - 0.07);
  for (let side = 0; side < 2; side++) {
    const q = side ? -1 : 1, hold = side ? BOTTOM_HAND : TOP_HAND, g = k.grip, a = k.axis;
    set3(_s0, S[0] + sx * 0.18 * q, S[1] + sy * 0.18 * q, S[2]);
    set3(_ha, g[0] + a[0] * hold, g[1] + a[1] * hold, g[2] + a[2] * hold);
    joint(_s0, _ha, 0.29, 0.33, side ? -0.5 : 0.4, -0.3, -0.8, _elbow);
    const l = Math.hypot(_ha[0] - _elbow[0], _ha[1] - _elbow[1], _ha[2] - _elbow[2]) || 1, bx = (_elbow[0] - _ha[0]) / l, by = (_elbow[1] - _ha[1]) / l, bz = (_elbow[2] - _ha[2]) / l;
    put(LM.shoulderL + side, _s0[0], _s0[1], _s0[2]); put(LM.elbowL + side, _elbow[0], _elbow[1], _elbow[2]);
    // the knuckles lie along the handle, the first nearest the blade
    put(LM.wristL + side, _ha[0] + bx * 0.048, _ha[1] + by * 0.048, _ha[2] + bz * 0.048);
    put(LM.indexL + side, _ha[0] - bx * 0.032 + a[0] * 0.035, _ha[1] - by * 0.032 + a[1] * 0.035, _ha[2] - bz * 0.032 + a[2] * 0.035);
    put(LM.pinkyL + side, _ha[0] - bx * 0.032 - a[0] * 0.035, _ha[1] - by * 0.032 - a[1] * 0.035, _ha[2] - bz * 0.032 - a[2] * 0.035);
    put(LM.thumbL + side, _ha[0] + a[0] * 0.05, _ha[1] + a[1] * 0.05, _ha[2] + a[2] * 0.05);
    const an = side ? k.back : k.front, tx = side ? -0.02 : 0.13, ty = side ? -0.17 : -0.12;
    set3(_s0, hx + px * 0.1 * q, hy + py * 0.1 * q, hz);
    joint(_s0, an, 0.42, 0.42, 0.35, -0.9, 0, _elbow);
    put(LM.kneeL + side, _elbow[0], _elbow[1], _elbow[2]); put(LM.ankleL + side, an[0], an[1], an[2]);
    put(LM.heelL + side, an[0] - tx * 0.3, an[1] - ty * 0.3, an[2] - 0.05); put(LM.toeL + side, an[0] + tx, an[1] + ty, an[2] - 0.06);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Following the player through the book

/** What the tracker compares: hands forward, to the off side and up; their speed off and up; turn, lean, drop of the hips. */
const FEATURES = 8;
/** How far the player may stray from the book, and the pose model from the truth, in metres, metres a second and radians. */
const SPREAD = [0.16, 0.06, 0.06, 0.5, 0.5, 0.26, 0.04, 0.05];
/** The same as a share of the movement: a big swing misses by more than a small one. */
const LOOSE = [0.3, 0.15, 0.28, 0.3, 0.3, 0.12, 0.3, 0.2];
/** Strokes seen more and less often in a backyard. */
const COMMON: Partial<Record<BookStroke, number>> = { backlift: 2, drive: 1.6, pull: 1.4, defence: 1.2, hook: 0.6, loft: 0.8, leave: 0.8 };
/**
 * The pose model flattens what it sees. These gains were measured by letting it watch a rendered batter whose true
 * posture was known: it reports most of the travel across the picture, two thirds of the travel up it, a quarter of the
 * travel in depth, and next to nothing while the front arm hides the hands at the top of the backlift.
 */
const SEEN = { forward: 0.23, off: 0.87, up: 0.67, hidden: 0.19, turn: 0.91, lean: 1.05, drop: 0.66 } as const;
/** How far the feet can talk the tracker out of a stroke that is played off the other foot, 0..1. */
const FEET = 0.75;
const STEP = 1 / 60, FROM = -0.8, PAGES = 79;
const SIZES = [0.7, 1.05], TEMPOS = [0.75, 1, 1.35];

interface Page { stroke: number; size: number; tempo: number; at: number }
interface Book {
  pages: Page[]; rows: number;
  want: Float32Array;
  /** half of one over the tolerance of each feature */ tight: Float32Array;
  /** what a row pays for being easy to match because its hands are hidden */ toll: Float32Array;
  /** 0..1 how much of the hands the front arm hides */ hidden: Float32Array;
  /** chance of a page to be opened */ open: Float32Array;
  /** true grip from the hips, blade and face, right-handed with y positive to the off side */ bat: Float32Array;
  /** seconds from the ball, at the player's own tempo */ time: Float32Array;
  stroke: Int16Array; page: Int16Array;
}
let book: Book | null = null;

/** Writes the book out once: every stroke, large and small, slow and quick, a sixtieth of a second to the row. */
function openBook(): Book {
  if (book) return book;
  const pages: Page[] = [];
  BOOK_STROKES.forEach((_, stroke) => { for (const size of SIZES) for (const tempo of TEMPOS) pages.push({ stroke, size, tempo, at: 1 + pages.length * PAGES }); });
  const rows = 1 + pages.length * PAGES, want = new Float32Array(rows * FEATURES), tight = new Float32Array(rows * FEATURES), toll = new Float32Array(rows).fill(1), hidden = new Float32Array(rows), bat = new Float32Array(rows * 9), time = new Float32Array(rows).fill(-9);
  const stroke = new Int16Array(rows).fill(-1), page = new Int16Array(rows).fill(-1), k = makeFigure(), a = makeFigure(), b = makeFigure();
  const write = (row: number, f: Figure): void => {
    for (let j = 0; j < 3; j++) { const s = j === 1 ? -1 : 1; bat[row * 9 + j] = (f.grip[j] - f.hips[j]) * s; bat[row * 9 + 3 + j] = f.axis[j] * s; bat[row * 9 + 6 + j] = f.face[j] * s; }
  };
  const fit = (row: number): void => {
    // hidden hands are placed by guesswork, somewhere about the hips
    const loose = 1 + 2.5 * hidden[row];
    toll[row] = loose;
    for (let j = 0, e = row * FEATURES; j < FEATURES; j++, e++) tight[e] = 0.5 / ((SPREAD[j] + LOOSE[j] * Math.abs(want[e])) * (j < 5 ? loose : 1));
  };
  write(0, STANCE); fit(0);
  const g0 = [bat[0], bat[1], bat[2]], lean0 = STANCE.hips[1] - STANCE.shoulders[1];
  pages.forEach((p, pi) => {
    const name = BOOK_STROKES[p.stroke];
    for (let i = 0; i < PAGES; i++) {
      const row = p.at + i, t = FROM + i * STEP, o = row * FEATURES, h = 0.02;
      bookFigure(name, t * p.tempo, k); bookFigure(name, (t - h) * p.tempo, a); bookFigure(name, (t + h) * p.tempo, b);
      write(row, k);
      const hide = clamp01((k.shoulders[0] - k.grip[0] - 0.02) / 0.12), up = lerp(SEEN.up, SEEN.hidden, hide), z = p.size;
      want[o] = (bat[row * 9] - g0[0]) * z * SEEN.forward * (1 - hide); want[o + 1] = (bat[row * 9 + 1] - g0[1]) * z * SEEN.off; want[o + 2] = (bat[row * 9 + 2] - g0[2]) * z * up;
      want[o + 3] = (-(b.grip[1] - b.hips[1]) + (a.grip[1] - a.hips[1])) / (2 * h) * z * SEEN.off; want[o + 4] = (b.grip[2] - b.hips[2] - a.grip[2] + a.hips[2]) / (2 * h) * z * up;
      want[o + 5] = (k.turn - STANCE.turn) * DEG * z * SEEN.turn; want[o + 6] = (k.hips[1] - k.shoulders[1] - lean0) * z * SEEN.lean; want[o + 7] = Math.max(0, STANCE.hips[2] - k.hips[2]) * z * SEEN.drop;
      hidden[row] = hide; time[row] = t; stroke[row] = p.stroke; page[row] = pi;
      fit(row);
    }
  });
  const open = Float32Array.from(pages, (p) => COMMON[BOOK_STROKES[p.stroke]] ?? 1), all = open.reduce((x, y) => x + y, 0);
  for (let i = 0; i < open.length; i++) open[i] /= all;
  book = { pages, rows, want, tight, toll, hidden, open, bat, time, stroke, page };
  return book;
}

/** Everything the book says about the player at one moment. */
export interface BookReading {
  /** most likely stroke, or null when standing or doing something else */ stroke: Exclude<BookStroke, 'stance'> | null;
  /** 0..1 */ confidence: number;
  /** chance that the player is standing in the stance, and that this is no cricket at all */ stance: number; other: number;
  /** chance that a stroke is on its way down or through */ striking: number;
  /** seconds until the bat meets the ball, negative afterwards */ contactIn: number;
  aim: number; loft: number;
  /** the player's pace and reach against the book's */ vigour: number;
  /** 0..1 how much of the hands the front arm hides */ hidden: number;
}

/**
 * Bayes' rule, run along the pages. Belief moves down each page at the pace of time, some of it stays in the stance, a
 * little goes astray, and every frame it is weighed by how well each row describes the player.
 */
export class StrokeBook {
  readonly reading: BookReading = { stroke: null, confidence: 0, stance: 1, other: 0, striking: 0, contactIn: 1, aim: 0, loft: 0, vigour: 1, hidden: 0 };
  private readonly b = openBook();
  private p = new Float32Array(this.b.rows);
  private q = new Float32Array(this.b.rows);
  private other = 0;
  /** 0..1 how far the player has gone forward, negative for back: set before each step */ feet = 0;
  private readonly share = new Float32Array(BOOK_STROKES.length);

  constructor() { this.reset(); }
  reset(): void { this.p.fill(0); this.p[0] = 1; this.other = this.feet = 0; }

  /** f: the eight features against the ready stance. together: 0..1 that the hands hold something between them. */
  step(f: ArrayLike<number>, dt: number, together = 1): BookReading {
    const { pages, rows, want, tight, toll, open } = this.b, p = this.p, q = this.q, n = pages.length;
    const shift = dt / STEP, whole = Math.floor(shift), part = shift - whole, go = 1 - Math.exp(-dt / 0.09), stray = 0.012 / rows;
    q.fill(0);
    q[0] = p[0] * (1 - go) + this.other * go * 0.5;
    for (let k = 0; k < n; k++) {
      const at = pages[k].at, end = at + PAGES;
      q[at] += p[0] * go * open[k];
      for (let i = at; i < end; i++) {
        const x = p[i];
        if (x < 1e-9) continue;
        // most of it keeps time; the rest runs a little slow or fast, since nobody swings exactly like the book
        const j = i + whole, a = Math.max(i, j - 1);
        if (a < end) q[a] += x * 0.15; else q[0] += x * 0.15;
        if (j < end) q[j] += x * 0.7 * (1 - part); else q[0] += x * 0.7 * (1 - part);
        if (j + 1 < end) q[j + 1] += x * 0.7 * part; else q[0] += x * 0.7 * part;
        if (j + 2 < end) q[j + 2] += x * 0.15; else q[0] += x * 0.15;
      }
    }
    // Neighbouring frames repeat each other's mistakes, so at a higher frame rate each one counts for less.
    const weight = clamp(dt * 30, 0.25, 1.5) * 0.9;
    let sum = 0;
    for (let r = 0; r < rows; r++) {
      let m = toll[r];
      for (let j = 0, e = r * FEATURES; j < FEATURES; j++, e++) { const d = (f[j] - want[e]) * tight[e]; m *= 1 + d * d; }
      sum += p[r] = (q[r] + stray) * Math.pow(m, -weight);
    }
    // Somewhere to go for a player who is walking about, waving, or picking up a drink: fits nothing well, nothing badly.
    this.other = (this.other * 0.9 + 0.02) * Math.pow(lerp(4, 40, together), -weight);
    sum += this.other;
    const inv = 1 / (sum || 1);
    for (let r = 0; r < rows; r++) p[r] *= inv;
    this.other *= inv;
    return this.read();
  }

  private read(): BookReading {
    const { pages, rows, hidden, time, stroke, page } = this.b, p = this.p, o = this.reading, share = this.share;
    share.fill(0);
    let hide = 0, strike = 0;
    for (let r = 1; r < rows; r++) {
      const x = p[r];
      if (x < 1e-6) continue;
      share[stroke[r]] += x; hide += x * hidden[r];
      if (BOOK[BOOK_STROKES[stroke[r]]].kind && time[r] > -0.16) strike += x;
    }
    // A cut and a cover drive move the hands much alike for a while, but one is played going back and the other going forward.
    let best = 0, before = 0, after = 0;
    for (let k = 0; k < share.length; k++) { before += share[k]; after += share[k] *= 1 - FEET * Math.max(0, -this.feet * BOOK[BOOK_STROKES[k]].foot); }
    for (let k = 0; k < share.length; k++) { share[k] *= after > 0 ? before / after : 1; if (share[k] > share[best]) best = k; }
    let contact = 0, vigour = 0, w = 0;
    for (let r = 1; r < rows; r++) if (stroke[r] === best) { const x = p[r], g = pages[page[r]]; contact -= x * time[r]; vigour += x * g.size * g.tempo; w += x; }
    o.stance = p[0]; o.other = this.other; o.striking = strike; o.hidden = clamp01(hide);
    o.stroke = share[best] > p[0] * 0.7 && share[best] > this.other ? BOOK_STROKES[best] : null;
    o.confidence = share[best]; o.contactIn = w > 0 ? contact / w : 1; o.vigour = w > 0 ? vigour / w : 1;
    // Between two neighbouring strokes the ball goes between their gaps; a stroke on the other side has no vote.
    let aim = 0, aw = 0, high = 0, flat = 0;
    const main = BOOK[BOOK_STROKES[best]].aim;
    for (let k = 0; k < share.length; k++) {
      const e = BOOK[BOOK_STROKES[k]];
      if (!e.kind || Math.abs(e.aim - main) > 50) continue;
      aim += share[k] * e.aim; aw += share[k];
      if (e.kind === 'loft') high += share[k]; else if (!e.soft) flat += share[k];
    }
    o.aim = aw > 0 ? aim / aw : main; o.loft = high / (high + flat || 1);
    return o;
  }

  /** The bat as the book has it, `lead` seconds from the newest frame: grip from the hips, blade, face; off side +y. */
  bat(lead: number, grip: Vec3, axis: Vec3, face: Vec3): void {
    const { pages, rows, bat, page } = this.b, p = this.p, ahead = Math.max(0, Math.round(lead / STEP));
    set3(grip, 0, 0, 0); set3(axis, 0, 0, 0); set3(face, 0, 0, 0);
    let w = this.other;
    for (let j = 0; j < 3; j++) { grip[j] = bat[j] * w; axis[j] = bat[3 + j] * w; face[j] = bat[6 + j] * w; }
    for (let r = 0; r < rows; r++) {
      const x = p[r];
      if (x < 1e-5) continue;
      const e = (r === 0 ? 0 : Math.min(r + ahead, pages[page[r]].at + PAGES - 1)) * 9;
      for (let j = 0; j < 3; j++) { grip[j] += x * bat[e + j]; axis[j] += x * bat[e + 3 + j]; face[j] += x * bat[e + 6 + j]; }
      w += x;
    }
    for (let j = 0; j < 3; j++) grip[j] /= w || 1;
    if (Math.hypot(axis[0], axis[1], axis[2]) < 0.05) set3(axis, bat[3], bat[4], bat[5]);
    normalise(axis); squareTo(face, axis);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The player

export type SwingPhase = 'away' | 'stance' | 'backlift' | 'downswing' | 'through';

export interface StrokeEvent {
  type: 'onset' | 'commit' | 'swing';
  source: 'pose' | 'motion';
  stroke: Stroke;
  /** 0..1 */ confidence: number;
  /** when the player's bat meets the ball, seconds on the clock of the frames */ contactAt: number;
  /** of the middle of the bat, m/s */ batSpeed: number;
}

export interface PoseState {
  /** seconds, on the clock of the frames */ t: number;
  ok: boolean;
  /** 0..1 */ confidence: number;
  phase: SwingPhase;
  /** the bat in the pitch frame, the player standing at `CREASE` */ bat: Pose;
  /** middle of the hips, pitch frame */ hips: Vec3;
  /** how far the eyes have moved from the ready stance, metres in the pitch frame */ head: Vec3;
  stride: Stride;
  /** speed of the middle of the bat, m/s */ batSpeed: number;
  /** best idea so far of the stroke being played, for a head start on the animation */ guess: StrokeKind | null;
  /** seconds until the bat meets the ball by that guess */ contactIn: number;
  /** metres from the camera, 0 when unknown */ distance: number;
  calibrated: boolean;
}

/** Where the hips of a batter in guard stand: a stride's length inside the popping crease, to the leg side of the ball. */
export const CREASE = { x: 1.12, leg: 0.3, z: 0.92 } as const;
/** The pose model steadies its landmarks over a few frames, which makes them trail the player by about this much, seconds. */
const MODEL_LAG = 0.03;
/** Speed of the middle of the bat for full power, and for none, m/s. */
const FAST = 21, SLOW = 5;

const _bg: Vec3 = [0, 0, 0], _bx: Vec3 = [0, 0, 0], _bf: Vec3 = [0, 0, 0], _g2: Vec3 = [0, 0, 0], _h: Vec3 = [0, 0, 0];

/** Landmarks in, bat and strokes out. One instance per player. Only a stroke that is reported allocates anything. */
export class PoseTracker {
  hand: Hand;
  /** 0..1: how small a movement counts as a full stroke */ sensitivity = 0.5;
  /** when the ball is expected to arrive, seconds on the clock of the frames, or null: a stroke is named no later than it can still be played */ ballAt: number | null = null;
  readonly state: PoseState;
  readonly neutral: Neutral;
  readonly book = new StrokeBook();
  readonly reading = makeBatReading();
  /** where and how large the player stands in the newest picture */ readonly room = makeRoomFit();
  private readonly hands = new PointFilter(3, 2.5, 7);
  private readonly turn = new OneEuro(3, 0.6, 6);
  private readonly lean = new OneEuro(3, 3, 6);
  private readonly drop = new OneEuro(2, 3, 5);
  private readonly eyes = new PointFilter(0.9, 1.1, 4);
  private readonly dist = new OneEuro(0.5, 0.3, 2);
  private readonly step = new PointFilter(1.5, 1.5, 5);
  private readonly f = new Float64Array(FEATURES);
  private last = NaN;
  private seenAt = NaN;
  private still = 0;
  private speed = 0;
  /** the stroke under way: whether there is one, whether it has been named, when it began and when it meets the ball */ private swinging = false;
  private named = false;
  private from = 0;
  private contact = 0;
  private readonly best = makeEvent();
  private rest = 0;
  /** how long the player has been down without swinging, and whether this time down has been accounted for */ private low = 0;
  private ducked = false;

  constructor(hand: Hand = 'right') {
    this.hand = hand;
    this.neutral = defaultNeutral(hand);
    this.state = {
      t: 0, ok: false, confidence: 0, phase: 'away', bat: { p: [0, 0, 0], q: [0, 0, 0, 1] }, hips: [CREASE.x, 0, CREASE.z], head: [0, 0, 0], stride: makeStride(), batSpeed: 0, guess: null, contactIn: 1, distance: 0,
      calibrated: false,
    };
    this.batAt(0, this.state.bat);
  }

  setHand(hand: Hand): void { if (hand !== this.hand) { this.hand = hand; this.forget(); } }

  /** Back to an ordinary stance, for a new player or a new camera position. */
  forget(): void { Object.assign(this.neutral, defaultNeutral(this.hand)); this.state.calibrated = false; this.reset(); }

  reset(): void {
    this.book.reset(); this.swinging = this.named = this.ducked = false; this.rest = this.low = 0; this.last = NaN; this.still = 0; this.speed = 0;
    for (const f of [this.hands, this.turn, this.lean, this.drop, this.eyes, this.dist, this.step]) f.reset();
  }

  /** Learns the ready stance from a frame of it. The first call of a calibration replaces what was known before. */
  calibrate(world: Landmarks, image: Landmarks | null, aspect: number, first: boolean): void {
    captureNeutral(world, image, aspect, this.hand, this.neutral, first ? 1 : 0.12);
    this.state.calibrated = true;
  }

  /** seconds both hands have been above the head and apart, as nobody holds a bat; Infinity once that has been answered */ private up = 0;
  /** True once each time the player raises both hands and keeps them there. */
  raised(): boolean { if (!(this.up > 0.7) || this.up === Infinity) return false; this.up = Infinity; return true; }
  private lookUp(w: Landmarks, dt: number): void {
    const l = w[LM.wristL], r = w[LM.wristR], eyes = (w[LM.eyeL].y + w[LM.eyeR].y) / 2, high = l.y < eyes - 0.1 && r.y < eyes - 0.1 && Math.hypot(l.x - r.x, l.y - r.y) > 0.26 && Math.min(seen(l), seen(r)) > 0.5;
    this.up = high ? this.up + dt : 0;
  }

  /** 0 still to 1 moving about, for the count-down of the calibration. */
  get restlessness(): number { return clamp01(this.speed / 0.6); }

  update(world: Landmarks | null, image: Landmarks | null, aspect: number, t: number): StrokeEvent | null {
    const st = this.state, r = this.reading, n = this.neutral, book = this.book;
    if (!world || !poseToBat(world, this.hand, r).ok) {
      st.ok = false; st.confidence = 0;
      // a blink of the model is bridged, a real absence starts afresh
      if (t - this.seenAt > 0.4) { st.phase = 'away'; st.guess = null; this.seenAt = NaN; this.reset(); }
      return null;
    }
    const dt = Number.isFinite(this.last) ? clamp(t - this.last, 1 / 240, 0.2) : 1 / 30, o = offOf(this.hand), k = 0.49 / clamp(n.trunk, 0.3, 0.75);
    this.last = t; this.seenAt = t; this.lookUp(world, dt);
    st.t = t; st.ok = true; st.confidence = r.conf;

    const g = this.hands.filter(r.grip[0], r.grip[1], r.grip[2], t), v = this.hands.velocity, f = this.f;
    detectStride(world, n, st.stride, image, aspect);
    const ankles = -(world[LM.ankleL].y + world[LM.ankleR].y) / 2, down = this.drop.filter((n.hip + ankles) * k, t);
    const gain = lerp(0.72, 1.3, clamp01(this.sensitivity)) * k;
    f[0] = (g[0] - n.grip[0]) * gain; f[1] = (g[1] - n.grip[1]) * o * gain; f[2] = (g[2] - n.grip[2]) * gain; f[3] = v[1] * o * gain; f[4] = v[2] * gain;
    f[5] = this.turn.filter(wrap(r.turn - n.turn), t) * lerp(1, gain, 0.5); f[6] = (this.lean.filter(r.shoulders[1] * o, t) - n.shoulders[1] * o) * gain; f[7] = Math.max(0, down) * gain;
    this.speed += (Math.hypot(v[1], v[2]) - this.speed) * smoothing(8, dt);

    // Swinging arms are apart and both in view; two hands on a handle never are.
    const clear = Math.min(seen(world[LM.wristL]), seen(world[LM.wristR])), together = 1 - smooth(0.24, 0.42, r.apart * k) * smooth(0.35, 0.65, clear);
    book.feet = st.stride.foot === 'back' ? -st.stride.amount : st.stride.foot === 'front' ? st.stride.amount : 0;
    const b = book.step(f, dt, together);
    this.settle(world, image, aspect, dt, b);

    if (image && fitRoom(world, image, aspect, this.room).ok) st.distance = Math.max(0.3, this.dist.filter(this.room.distance, t));
    headOffset(world, n, _h, image, aspect);
    const e = this.eyes.filter(_h[0], _h[1], _h[2], t);
    set3(st.head, e[0], e[1], e[2]);
    // the body goes where the feet take it; a hand's width of sway stays out of it
    const across = image && n.room && this.room.ok ? clamp((this.room.u - n.room.u) / n.room.scale, -0.8, 0.8) : 0;
    const s = this.step.filter(clamp(st.stride.body, -0.5, 0.7), across, -Math.max(0, down) / SEEN.drop, t);
    set3(st.hips, CREASE.x + s[0], -CREASE.leg * o + s[1], CREASE.z + s[2]);
    this.batAt(t, st.bat);
    return this.judge(b, t, dt);
  }

  /** Learns the stance on its own while the player stands still in one, so that the first ball can be played uncalibrated. */
  private settle(world: Landmarks, image: Landmarks | null, aspect: number, dt: number, b: BookReading): void {
    this.still = this.speed < 0.18 && this.reading.apart < 0.3 ? this.still + dt : 0;
    const n = this.neutral, g = this.hands.value;
    // hands held high for long are a high backlift, not a new stance
    const low = g[2] < this.reading.shoulders[2] - 0.2;
    if (!this.state.calibrated) { if (this.still > 0.35 && low) captureNeutral(world, image, aspect, this.hand, n, this.still < 0.35 + dt * 1.5 ? 1 : 0.15); }
    else if (this.still > 1 && b.stance > 0.5 && low) captureNeutral(world, image, aspect, this.hand, n, dt / 5);
  }

  /** The bat at a moment, on the clock of the frames: the newest frame, carried on along the stroke being played. */
  batAt(t: number, out: Pose): Pose {
    const o = offOf(this.hand), lead = clamp(Number.isFinite(this.last) ? t - this.last : 0, 0, 0.14), r = this.reading, n = this.neutral, h = this.state.hips;
    this.book.bat(0, _bg, _bx, _bf);
    this.book.bat(lead + 0.015, _g2, _bx, _bf);
    if (this.hands.ready) {
      // The hands stand where they are seen, stretched back to life size, unless they are out of sight; depth is the book's.
      const k = 0.49 / clamp(n.trunk, 0.3, 0.75), v = this.hands.value, trust = 0.75 * (1 - 0.8 * this.book.reading.hidden) * smooth(0.3, 0.7, r.conf);
      const u = STANCE.hips[1] - STANCE.grip[1] + ((v[1] - n.grip[1]) * o * k) / SEEN.off, z = STANCE.grip[2] - STANCE.hips[2] + ((v[2] - n.grip[2]) * k) / SEEN.up;
      _g2[1] += (clamp(u, -0.75, 0.9) - _bg[1]) * trust; _g2[2] += (clamp(z, -0.55, 0.95) - _bg[2]) * trust;
      if (r.seen > 0) { for (let j = 0; j < 3; j++) _bx[j] += (r.axis[j] * (j === 1 ? o : 1) - _bx[j]) * r.seen * 0.5; normalise(_bx); }
    }
    _bg[0] = h[0] + _g2[0]; _bg[1] = h[1] + _g2[1] * o; _bg[2] = Math.max(0.12, h[2] + _g2[2]);
    _bx[1] *= o; _bf[1] *= o;
    // the toe rests on the ground, it does not go through it
    const toe = _bg[2] + _bx[2] * 0.73;
    if (toe < 0.01) _bg[2] += 0.01 - toe;
    return batFromAxis(_bg, _bx, _bf, out);
  }

  private judge(b: BookReading, t: number, dt: number): StrokeEvent | null {
    const st = this.state, entryOf = b.stroke ? BOOK[b.stroke] : null, kind = entryOf?.kind ?? null;
    st.guess = kind; st.contactIn = b.contactIn;
    st.phase = b.other > 0.5 ? 'away' : !b.stroke || b.stance > 0.5 ? 'stance' : !kind || b.contactIn > 0.2 ? 'backlift' : b.contactIn > 0 ? 'downswing' : 'through';
    st.batSpeed = b.stroke && kind ? this.batSpeed(b) : 0;
    if (this.rest > 0) this.rest -= dt;
    const due = this.ballAt !== null && t > this.ballAt - 0.05 && t - this.ballAt < 0.3, sure = b.confidence;
    // A push at the ball moves the hands so little that a lazy backlift resembles it: the feet tell them apart. And a
    // sweep is played from the knee, whatever the arms look like.
    const soft = entryOf?.soft ?? false, idle = (soft && st.stride.foot === 'none' && sure < 0.85) || (b.stroke === 'sweep' && st.stride.crouch < 0.3);
    if (!this.swinging) {
      // sensitive players need little, but a hand scratching a nose is still not a stroke
      const least = lerp(0.75, 0.35, clamp01(this.sensitivity)) * (soft ? 0.55 : 1);
      // Something first noticed long after its ball has gone by is a posture, not a stroke.
      if (!kind || idle || this.rest > 0 || b.striking < 0.45 || b.other > 0.3 || this.speed < least || b.contactIn < -0.2) return this.duck(t, dt, due);
      this.swinging = true; this.named = false; this.from = t;
      return this.report(this.describe('onset', b, t, this.best));
    }
    if (kind && b.striking > 0.3 && (!this.named || b.contactIn > -0.22)) this.describe('swing', b, t, this.best);
    // A stroke is named once the bat is through the ball, or sooner when it is plain, or when the ball will not wait.
    const ripe = sure > 0.72 ? b.contactIn < 0.02 : sure > 0.5 ? b.contactIn < -0.04 : b.contactIn < -0.09;
    if (!this.named && kind && !idle && b.striking > 0.4 && (!soft || sure > 0.4) && (ripe || (due && b.contactIn < 0.1))) {
      this.named = true;
      this.describe('commit', b, t, this.best);
      this.contact = this.best.contactAt;
      return this.report(this.best);
    }
    if (b.striking >= 0.2 && b.contactIn >= -0.27 && t - this.from <= 0.9) return null;
    this.swinging = false; this.rest = 0.45;
    // whoever is still down on a knee after a sweep is not ducking as well
    this.ducked = true;
    if (!this.named) return null;
    this.best.type = 'swing'; this.best.contactAt = this.contact;
    return this.report(this.best);
  }

  /** The player has gone down with quiet hands: a duck. A sweep begins the same way, so it is given time to show. */
  private duck(t: number, dt: number, due: boolean): StrokeEvent | null {
    const c = this.state.stride.crouch;
    if (c < 0.4) this.ducked = false;
    this.low = c > 0.7 && !this.ducked && this.rest <= 0 ? this.low + dt : 0;
    if (this.speed > 0.6 || !(this.low > 0.3 || (due && this.low > 0.06))) return null;
    this.ducked = true; this.rest = 0.3;
    return { type: 'commit', source: 'pose', stroke: { kind: 'duck', aim: 0, power: 0, loft: 0, foot: 'none' }, confidence: this.state.confidence, contactAt: this.ballAt ?? t, batSpeed: 0 };
  }

  /** A copy to give away: listeners may keep it while the original goes on changing. */
  private report(e: StrokeEvent): StrokeEvent { return { ...e, stroke: { ...e.stroke } }; }

  /** The book's own hand speed for this stroke, at the player's pace and reach, geared up to the middle of the bat. */
  private batSpeed(b: BookReading): number {
    const e = BOOK[b.stroke!];
    return e.soft ? 2.5 * b.vigour : 15.5 * b.vigour * lerp(0.8, 1.25, smooth(0.5, 3, this.speed));
  }

  private describe(type: StrokeEvent['type'], b: BookReading, t: number, out: StrokeEvent): StrokeEvent {
    out.type = type;
    const e = BOOK[b.stroke!], speed = this.batSpeed(b), power = e.soft ? clamp(0.2 * b.vigour, 0.05, 0.35) : clamp01((speed - SLOW) / (FAST - SLOW));
    nameStroke(e.kind!, b.aim, power, e.soft ? 0 : b.loft, this.state.stride, out.stroke);
    out.confidence = b.confidence; out.contactAt = t + b.contactIn - MODEL_LAG; out.batSpeed = speed;
    return out;
  }
}

const makeEvent = (): StrokeEvent => ({ type: 'onset', source: 'pose', stroke: { kind: 'leave', aim: 0, power: 0, loft: 0, foot: 'none' }, confidence: 0, contactAt: 0, batSpeed: 0 });
const wrap = (a: number): number => (a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a);

/** The finer name of a stroke, once its direction, pace, height and footwork are known. */
export function nameStroke(base: StrokeKind, aim: number, power: number, loft: number, stride: Stride, out: Stroke = { kind: base, aim, power, loft }): Stroke {
  const down = stride.crouch > 0.55, back = stride.foot === 'back', forward = stride.foot === 'front' && stride.amount > 0.45;
  let kind = base;
  // down on a knee with the bat lifted straight up is a scoop, unless he hits through it: many a drive is finished on one knee
  if ((base === 'loft' || (base === 'drive' && loft > 0.6)) && down && power < 0.6) { kind = 'scoop'; aim = -172; }
  else if (base === 'coverdrive') kind = loft > 0.6 ? 'insideout' : aim > 66 ? 'squaredrive' : back ? 'punch' : 'coverdrive';
  else if (base === 'loft' && back) kind = 'swat';
  else if (base === 'drive' && back && loft <= 0.6) kind = 'punch';
  else if (base === 'cut') { kind = down ? (loft > 0.6 ? 'switchhit' : 'reversesweep') : power < 0.2 ? (stride.foot === 'front' ? 'steer' : 'latecut') : loft > 0.6 ? 'uppercut' : 'cut'; aim = kind === 'latecut' ? 142 : kind === 'steer' ? 138 : kind === 'switchhit' ? 98 : kind === 'reversesweep' ? 106 : kind === 'uppercut' ? 130 : aim; }
  else if (base === 'flick') { kind = power < 0.2 ? 'glance' : loft > 0.6 ? 'pickup' : 'flick'; if (kind === 'glance') aim = -142; }
  else if (base === 'sweep') { kind = loft > 0.6 ? 'slogsweep' : power < 0.2 ? 'paddle' : 'sweep'; if (kind === 'slogsweep') aim = -62; else if (kind === 'paddle') aim = -152; }
  else if (base === 'pull' && down) { kind = loft > 0.6 ? 'slogsweep' : 'sweep'; aim = loft > 0.6 ? -62 : -96; }
  else if (base === 'pull') kind = power < 0.22 && loft <= 0.6 ? 'jab' : forward ? 'frontpull' : 'pull';
  else if (base === 'defence' && back) kind = 'backdefence';
  const rear = kind === 'cut' || kind === 'latecut' || kind === 'uppercut' || kind === 'punch' || kind === 'pull' || kind === 'jab' || kind === 'swat' || kind === 'hook' || kind === 'backdefence', fore = kind === 'frontpull' || kind === 'scoop' || kind === 'switchhit' || kind === 'reversesweep' || kind === 'slogsweep' || kind === 'sweep' || kind === 'steer';
  out.kind = kind; out.aim = aim; out.power = power;
  // stepped right into it, a cut or a jab is played off the front foot
  out.foot = fore || (forward && (kind === 'cut' || kind === 'uppercut' || kind === 'jab')) ? 'front' : rear || back ? 'back' : 'front';
  out.loft = kind === 'sweep' || kind === 'latecut' || kind === 'glance' || kind === 'paddle' ? 0 : loft;
  return out;
}

/**
 * Which way round the player stands, or null when it does not show: a batter turns the front shoulder to the bowler and
 * the chest to the off side, and holds the bat with the hand nearer the bowler on top.
 */
export function guessHand(world: Landmarks): Hand | null {
  const l = world[LM.shoulderL], r = world[LM.shoulderR], lw = world[LM.wristL], rw = world[LM.wristR];
  const near = r.z - l.z, chest = (l.x + r.x + lw.x + rw.x) / 4;
  const score = clamp(near / 0.12, -1, 1) + clamp(-chest / 0.1, -1, 1);
  return score > 0.8 ? 'right' : score < -0.8 ? 'left' : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Is the picture good enough?

export type Grade = 'good' | 'fair' | 'poor' | 'unknown';
export interface Reading { value: number; grade: Grade; hint: string }
export interface Quality { distance: Reading; lighting: Reading; fps: Reading; latency: Reading; overall: Grade; /** the one thing most worth changing, or an empty string */ advice: string }
export interface QualityInput {
  /** metres, 0 or less when nobody is seen */ distance: number;
  /** mean grey level and its standard deviation, 0..255 */ luma: number; contrast: number;
  /** analysed frames a second, and how many were asked for */ fps: number; target: number;
  /** milliseconds from the shutter to the stroke */ latency: number;
}
export const makeQuality = (): Quality => {
  const none = (): Reading => ({ value: 0, grade: 'unknown', hint: '' });
  return { distance: none(), lighting: none(), fps: none(), latency: none(), overall: 'unknown', advice: '' };
};

export interface Light { luma: number; contrast: number }
/** Mean and spread of the grey levels of a frame. */
export function measureLight(grey: ArrayLike<number>, out: Light): Light {
  let s = 0, q = 0;
  const n = grey.length || 1;
  for (let i = 0; i < grey.length; i++) { s += grey[i]; q += grey[i] * grey[i]; }
  out.luma = s / n; out.contrast = Math.sqrt(Math.max(0, q / n - out.luma * out.luma));
  return out;
}

const grade = (r: Reading, value: number, g: Grade, hint: string): void => { r.value = value; r.grade = g; r.hint = g === 'good' || g === 'unknown' ? '' : hint; };
const WORST: Record<Grade, number> = { good: 0, unknown: 1, fair: 2, poor: 3 };

export function estimateQuality(i: QualityInput, out: Quality): Quality {
  const d = i.distance, { luma, contrast } = i;
  if (!(d > 0)) grade(out.distance, 0, 'unknown', '');
  else grade(out.distance, d, d >= 1.8 && d <= 3.3 ? 'good' : d >= 1.4 && d <= 4.2 ? 'fair' : 'poor', d < 1.8 ? 'Step back a little, about 2 to 3 metres is best.' : 'Come closer, about 2 to 3 metres is best.');
  const flat = contrast < 14;
  grade(out.lighting, luma, luma < 28 || luma > 235 || contrast < 8 ? 'poor' : luma < 60 || luma > 205 || flat ? 'fair' : 'good',
    luma < 60 ? 'Turn on a light in front of you.' : luma > 205 ? 'Too bright: move out of the direct light.' : 'You hardly stand out: try a plainer background or other clothes.');
  // half the frames that were asked for still make a playable swing, provided there are twenty-odd of them
  if (!(i.fps > 0)) grade(out.fps, 0, 'unknown', '');
  else grade(out.fps, i.fps, i.fps >= Math.min(27, i.target * 0.85) ? 'good' : i.fps >= 18 ? 'fair' : 'poor', 'Close other programs, use the Lite model, or add light: cameras slow down in the dark.');
  if (!(i.latency > 0)) grade(out.latency, 0, 'unknown', '');
  else grade(out.latency, i.latency, i.latency <= 90 ? 'good' : i.latency <= 150 ? 'fair' : 'poor', 'The camera answers late: use the Lite model or a wired camera.');
  let worst = out.distance;
  for (const r of [out.lighting, out.fps, out.latency]) if (WORST[r.grade] > WORST[worst.grade]) worst = r;
  out.overall = worst.grade; out.advice = worst.hint;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Help for the player

export type Assist = 'arcade' | 'authentic' | 'raw';
/** Gaps in a common field, degrees: an arcade stroke is drawn towards the nearest. */
const GAPS = [-120, -84, -48, -20, 0, 26, 52, 88, 142];
/** How far out of time a stroke may be and still be brought to the ball, seconds. */
export const SNAP: Record<Assist, number> = { arcade: 0.3, authentic: 0.06, raw: 0 };

/** The stroke the game should play for the one the player made. */
export function assistStroke(s: Stroke, mode: Assist, out: Stroke = { ...s }): Stroke {
  out.kind = s.kind; out.aim = s.aim; out.power = s.power; out.loft = s.loft; out.foot = s.foot;
  if (mode !== 'arcade' || s.kind === 'defence' || s.kind === 'backdefence' || s.kind === 'leave' || s.kind === 'duck') return out;
  let gap = GAPS[0];
  for (const g of GAPS) if (Math.abs(g - s.aim) < Math.abs(gap - s.aim)) gap = g;
  out.aim = s.aim + (gap - s.aim) * 0.65;
  out.power = clamp01(0.3 + 0.75 * s.power);
  // half-hearted height gets caught, so it is either along the ground or over the top
  out.loft = s.loft < 0.45 ? 0 : clamp01(0.35 + 0.65 * s.loft);
  return out;
}

/**
 * Seconds from now until the game's bat should meet the ball. contactIn: when the player's own bat does, negative if
 * that moment has already gone by, which it may have with a slow camera. ballIn: when the ball arrives, if known.
 */
export function assistLead(contactIn: number, ballIn: number | null, mode: Assist): number {
  const least = 0.03;
  if (ballIn === null) return Math.max(least, contactIn);
  const early = contactIn - ballIn, snap = SNAP[mode];
  if (Math.abs(early) <= snap) return Math.max(least, ballIn);
  return Math.max(least, mode === 'arcade' ? ballIn + (early - Math.sign(early) * snap) : contactIn);
}
