// The four graphics tiers. Every subsystem reads its budget from here; nothing else hard-codes a count or a map size.

export type QualityName = 'low' | 'medium' | 'high' | 'ultra';

export interface QualityPreset {
  name: QualityName;
  label: string;
  /** Upper limit on the device pixel ratio the scene renders at. */
  dprCap: number;
  /** Pixels, in millions, that are drawn even where that takes more than `dprCap`: the small, fine screen of a phone. */
  pixels: number;
  cascades: 1 | 2 | 3 | 4;
  shadowSize: 1024 | 2048;
  ao: 'off' | 'half' | 'full';
  /** Through the film chain: smooth edges, focus, motion blur, glow, mist and reflections. Without it the scene is drawn straight to the screen. */
  film: boolean;
  /** Spectators around the ground. */
  crowd: number;
  picnicProps: boolean;
  /** 0..1 density of meadow grass, wildflowers and pines. */
  vegetation: number;
  water: 'simple' | 'gerstner' | 'full' | 'reflection';
  waterLife: boolean;
  /** Edge length of the baked mountain relief map. */
  reliefSize: 512 | 1024 | 2048;
  anisotropy: number;
  pose: 'lite' | 'full';
  poseFps: number;
  /** Distance scale on character level-of-detail switches. */
  figureLod: number;
}

export const QUALITY: Record<QualityName, QualityPreset> = {
  low: {
    name: 'low', label: 'Low', dprCap: 1, pixels: 1, cascades: 1, shadowSize: 1024, ao: 'off', film: false,
    crowd: 170, picnicProps: true, vegetation: 0.35, water: 'simple', waterLife: false, reliefSize: 512,
    anisotropy: 4, pose: 'lite', poseFps: 30, figureLod: 0.6,
  },
  medium: {
    name: 'medium', label: 'Medium', dprCap: 1.25, pixels: 1.5, cascades: 2, shadowSize: 1024, ao: 'off', film: true,
    crowd: 220, picnicProps: true, vegetation: 0.5, water: 'gerstner', waterLife: false, reliefSize: 1024,
    anisotropy: 4, pose: 'lite', poseFps: 30, figureLod: 0.8,
  },
  high: {
    name: 'high', label: 'High', dprCap: 1.5, pixels: 2.6, cascades: 3, shadowSize: 2048, ao: 'half', film: true,
    crowd: 320, picnicProps: true, vegetation: 0.8, water: 'full', waterLife: true, reliefSize: 1024,
    anisotropy: 8, pose: 'lite', poseFps: 60, figureLod: 1,
  },
  ultra: {
    name: 'ultra', label: 'Ultra', dprCap: 2, pixels: 5, cascades: 4, shadowSize: 2048, ao: 'full', film: true,
    crowd: 440, picnicProps: true, vegetation: 1, water: 'reflection', waterLife: true, reliefSize: 2048,
    anisotropy: 16, pose: 'full', poseFps: 60, figureLod: 1.4,
  },
};

export const QUALITY_ORDER: readonly QualityName[] = ['low', 'medium', 'high', 'ultra'];

export function isQuality(v: unknown): v is QualityName {
  return v === 'low' || v === 'medium' || v === 'high' || v === 'ultra';
}

/**
 * How finely the picture is drawn. A phone has three times the pixels of a monitor in each direction on a tenth of the area:
 * what counts for the graphics card is how many there are in all.
 */
export function pixelRatioFor(q: QualityPreset, devicePixelRatio: number, width = 1920, height = 1080): number {
  const area = Math.max(1, width * height) / 1e6, fine = Math.sqrt(q.pixels / area), most = Math.sqrt((q.pixels * 2.5) / area);
  return Math.min(Math.max(devicePixelRatio || 1, 0.75), Math.max(q.dprCap, fine), Math.max(most, 0.5));
}

export interface MachineInfo {
  /** Unmasked GPU string, or an empty string when the browser hides it. */
  gpu: string;
  cores: number;
  /** navigator.deviceMemory in GB when known. */
  memory?: number;
  mobile?: boolean;
}

/**
 * First-launch tier from what the browser will say about the machine. Deliberately conservative: a wrong guess upwards
 * makes the first match stutter. The governor below measures how the machine really does, and the next start goes by that.
 */
export function detectQuality(m: MachineInfo): QualityName {
  const g = m.gpu.toLowerCase();
  if (/swiftshader|llvmpipe|softpipe|software|basic render/.test(g)) return 'low';
  // phones: the better chips of the last few years draw what a small laptop draws, on fewer pixels
  if (m.mobile) return /adreno.*\b(7[2-9]\d|8\d\d)|immortalis|mali-g(7[12]\d|6[12]\d)|xclipse|apple/.test(g) ? 'medium' : 'low';
  if (/rtx\s*(30[678]|40[6789]|50[6789])|rx\s*(6[789]|7[789]|90)\d\d|radeon pro w6[68]|m[1-9]\d*\s*(max|ultra)|m[3-9]\s*pro/.test(g)) return 'ultra';
  if (/apple m1\b(?!\s*(pro|max|ultra))/.test(g)) return (m.memory ?? 8) >= 16 ? 'high' : 'medium';
  if (/apple m[1-9]|rtx|gtx\s*(16|10[678])|rx\s*(5[5-9]|6[4-6])\d\d|radeon.*(680m|780m|880m|890m)|arc\s*a[57]/.test(g)) return 'high';
  // Safari and WKWebView only ever answer "Apple GPU"; core count separates the entry chips from the rest.
  if (/apple gpu/.test(g)) return m.cores >= 10 ? 'high' : 'medium';
  if (/iris|uhd (7|graphics 7)|vega|gtx|quadro|radeon|arc/.test(g)) return 'medium';
  if (/adreno.*\bx\d/.test(g)) return 'medium';
  if (/intel|hd graphics|mali|adreno|powervr/.test(g)) return 'low';
  return m.cores >= 8 && (m.memory ?? 8) >= 8 ? 'medium' : 'low';
}

// ---------------------------------------------------------------------------------------------------------------------
// While it runs

/** What the machine turned out to be able to do. */
export type Verdict = 'more' | 'less' | null;

/**
 * Holds the frame rate by drawing a little fewer pixels when frames come late, and, just as important, goes back to all of
 * them as soon as there is time again: a picture that was made softer for one busy moment must not stay soft. Where fewer
 * pixels do not help, because a battery saver holds the screen at 30 or the processor is what is slow, none are given up.
 */
export class Governor {
  scale = 1;
  /** seconds at the top without a late frame, and at the bottom with them */ private easy = 0; private hard = 0;
  private n = 0; private sum = 0; private late = 0; private calm = 0;
  /** seconds until it may try for more again, and how long it waits the next time it was wrong */ private wait = 0; private patience = 12;
  /** how slow it was before pixels were given up, and how many times in a row that did not help */ private before = 0; private vain = 0; private rest = 0;
  verdict: Verdict = null;
  readonly top: number; readonly floor: number;
  constructor(top = 1, floor = 0.62) { this.top = top; this.floor = floor; }

  /** One frame, in seconds. The new scale when it changes, or null. */
  frame(dt: number): number | null {
    const ms = dt * 1000;
    if (ms > 250) { this.n = this.sum = this.late = 0; return null; }      // a stall (tab switch, loading), not a trend
    this.n++; this.sum += ms; if (ms > 25) this.late++;
    this.wait -= dt; this.rest -= dt;
    if (this.sum < 1800 || this.n < 20) return null;
    const avg = this.sum / this.n, late = this.late / this.n, span = this.sum / 1000;
    this.n = this.sum = this.late = 0;
    const smooth = avg < 17.8 && late < 0.03, slow = avg > 21.5;
    this.easy = smooth && this.scale >= this.top - 1e-6 ? this.easy + span : 0; this.hard = slow && this.scale <= this.floor + 1e-6 ? this.hard + span : 0;
    if (this.easy > 40) this.verdict = 'more'; else if (this.hard > 12) this.verdict = 'less';
    if (slow) {
      this.calm = 0;
      if (this.rest > 0) return null;
      // two steps down and no faster: it is not the pixels
      if (this.before > 0) { if (avg > this.before * 0.94) this.vain++; else this.vain = 0; }
      if (this.vain >= 2 && this.scale < 1) { this.vain = 0; this.before = 0; this.rest = 90; this.wait = 90; return this.set(1); }
      if (this.scale <= this.floor + 1e-6) return null;
      // it had just asked for more than there was
      if (this.wait <= 0 && this.scale > this.floor) { this.wait = this.patience; this.patience = Math.min(160, this.patience * 2); }
      this.before = avg;
      return this.set(Math.max(this.floor, this.scale - (avg > 30 ? 0.16 : 0.1)));
    }
    this.before = 0; this.vain = 0;
    this.calm = smooth ? this.calm + 1 : 0;
    if (this.calm >= (avg < 13.5 ? 1 : 2) && this.wait <= 0 && this.scale < this.top) { this.calm = 0; return this.set(Math.min(this.top, this.scale + 0.08)); }
    return null;
  }
  private set(s: number): number { this.scale = s; return s; }
}

/** What an earlier visit found out about this machine: the tier to start at, and the lowest one that was too much for it. */
export interface Measured { gpu: string; tier: QualityName; never?: QualityName }
/** The tier for the next start. One step at a time, and never again to one that was too much. */
export function learn(now: QualityName, gpu: string, v: Exclude<Verdict, null>, before: Measured | null): Measured {
  const i = QUALITY_ORDER.indexOf(now), known = before?.gpu === gpu ? before.never : undefined;
  if (v === 'less') return { gpu, tier: QUALITY_ORDER[Math.max(0, i - 1)], never: i > 0 ? now : known };
  const up = QUALITY_ORDER[Math.min(QUALITY_ORDER.length - 1, i + 1)];
  return { gpu, tier: known && QUALITY_ORDER.indexOf(up) >= QUALITY_ORDER.indexOf(known) ? now : up, never: known };
}
export function readMeasured(text: string | null, gpu: string): Measured | null {
  try { const v = JSON.parse(text ?? 'null') as Measured | null; return v && v.gpu === gpu && isQuality(v.tier) ? { gpu, tier: v.tier, never: isQuality(v.never) ? v.never : undefined } : null; } catch { return null; }
}
