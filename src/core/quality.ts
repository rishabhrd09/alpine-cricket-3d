// The four graphics tiers. Every subsystem reads its budget from here; nothing else hard-codes a count or a map size.

export type QualityName = 'low' | 'medium' | 'high' | 'ultra';

export interface QualityPreset {
  name: QualityName;
  label: string;
  /** Upper limit on the device pixel ratio the scene renders at. */
  dprCap: number;
  cascades: 1 | 2 | 3 | 4;
  shadowSize: 1024 | 2048;
  ao: 'off' | 'half' | 'full';
  smaa: boolean;
  bloom: boolean;
  /** Depth of field, used by replays only. */
  dof: boolean;
  /** Spectators around the ground. */
  crowd: number;
  picnicProps: boolean;
  /** 0..1 density of meadow grass, wildflowers and pines. */
  vegetation: number;
  treeline: boolean;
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
    name: 'low', label: 'Low', dprCap: 1, cascades: 1, shadowSize: 1024, ao: 'off', smaa: false, bloom: false, dof: false,
    crowd: 80, picnicProps: false, vegetation: 0.25, treeline: false, water: 'simple', waterLife: false, reliefSize: 512,
    anisotropy: 2, pose: 'lite', poseFps: 30, figureLod: 0.6,
  },
  medium: {
    name: 'medium', label: 'Medium', dprCap: 1.25, cascades: 2, shadowSize: 1024, ao: 'off', smaa: true, bloom: false, dof: false,
    crowd: 160, picnicProps: true, vegetation: 0.5, treeline: false, water: 'gerstner', waterLife: false, reliefSize: 1024,
    anisotropy: 4, pose: 'lite', poseFps: 30, figureLod: 0.8,
  },
  high: {
    name: 'high', label: 'High', dprCap: 1.5, cascades: 3, shadowSize: 2048, ao: 'half', smaa: true, bloom: true, dof: false,
    crowd: 260, picnicProps: true, vegetation: 0.8, treeline: true, water: 'full', waterLife: true, reliefSize: 1024,
    anisotropy: 8, pose: 'lite', poseFps: 60, figureLod: 1,
  },
  ultra: {
    name: 'ultra', label: 'Ultra', dprCap: 2, cascades: 4, shadowSize: 2048, ao: 'full', smaa: true, bloom: true, dof: true,
    crowd: 380, picnicProps: true, vegetation: 1, treeline: true, water: 'reflection', waterLife: true, reliefSize: 2048,
    anisotropy: 16, pose: 'full', poseFps: 60, figureLod: 1.4,
  },
};

export const QUALITY_ORDER: readonly QualityName[] = ['low', 'medium', 'high', 'ultra'];

export function isQuality(v: unknown): v is QualityName {
  return v === 'low' || v === 'medium' || v === 'high' || v === 'ultra';
}

export function pixelRatioFor(q: QualityPreset, devicePixelRatio: number): number {
  return Math.min(Math.max(devicePixelRatio || 1, 0.75), q.dprCap);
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
 * makes the first match stutter, a wrong guess downwards costs one click in Settings. The frame-time governor in the
 * engine corrects either within the first over.
 */
export function detectQuality(m: MachineInfo): QualityName {
  const g = m.gpu.toLowerCase();
  if (/swiftshader|llvmpipe|softpipe|software|basic render/.test(g)) return 'low';
  if (m.mobile) return 'low';
  if (/rtx\s*(30[678]|40[6789]|50[6789])|rx\s*(6[789]|7[789]|90)\d\d|radeon pro w6[68]|m[1-9]\d*\s*(max|ultra)|m[3-9]\s*pro/.test(g)) return 'ultra';
  if (/apple m1\b(?!\s*(pro|max|ultra))/.test(g)) return (m.memory ?? 8) >= 16 ? 'high' : 'medium';
  if (/apple m[1-9]|rtx|gtx\s*(16|10[678])|rx\s*(5[5-9]|6[4-6])\d\d|radeon.*(680m|780m|880m|890m)|arc\s*a[57]/.test(g)) return 'high';
  // Safari and WKWebView only ever answer "Apple GPU"; core count separates the entry chips from the rest.
  if (/apple gpu/.test(g)) return m.cores >= 10 ? 'high' : 'medium';
  if (/iris|uhd (7|graphics 7)|vega|gtx|quadro|radeon|arc/.test(g)) return 'medium';
  if (/intel|hd graphics|mali|adreno|powervr/.test(g)) return 'low';
  return m.cores >= 8 && (m.memory ?? 8) >= 8 ? 'medium' : 'low';
}
