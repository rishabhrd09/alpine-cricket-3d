// Plan and section of the grass embankment: where it rises, where it is cut for the gates, the sight screens and the
// pavilion lawn, and where it is stepped into terraces. The turf mesh, the furniture, the seats and free-roam feet all
// read the same height function, so nothing on the bank can float or sink.
import { DEG, clamp, noise2, smooth, lerp } from '../core/math.ts';
import { FIELD, SITE, facing, ovalPoint } from './site-plan.ts';
import { landHeight } from './terrain-height.ts';

/** Metres outside the picket fence at which the back of the bank meets the land. */
export const BANK_REACH = FIELD.bankWidth;
/** Bank profile, metres outside the fence: level walk behind the pickets, sitting slope, crest, back slope. */
const TOE = 1.25, BROW = 7.5, CREST = 9.1;

export interface Ring { /** ellipse angle, radians from north towards east */ a: number; /** metres outside the rope */ out: number }

/** Exact inverse of `ovalPoint`: which ring of the oval a point stands on, and where round it. */
export function toRing(x: number, z: number, r: Ring): Ring {
  const dx = x - FIELD.cx, dz = z - FIELD.cz;
  let o = Math.hypot(dx, dz) * (1 - 1 / Math.max(1e-3, Math.hypot(dx / FIELD.rx, dz / FIELD.rz)));
  o = Math.max(o, -FIELD.rz * 0.7);
  for (let i = 0; i < 5; i++) {
    const A = FIELD.rx + o, B = FIELD.rz + o, u = dx / A, v = dz / B;
    const f = u * u + v * v - 1, g = -2 * ((u * u) / A + (v * v) / B);
    o = Math.max(o - f / (g || -1e-6), -FIELD.rz * 0.8);
  }
  r.out = o;
  r.a = Math.atan2(dz / (FIELD.rz + o), dx / (FIELD.rx + o));
  return r;
}
const _ring: Ring = { a: 0, out: 0 };

/** Unit outward normal of the oval's rings at angle a. */
export function ringNormal(a: number, out: number): [number, number] {
  const x = Math.cos(a) / (FIELD.rx + out), z = Math.sin(a) / (FIELD.rz + out), l = Math.hypot(x, z);
  return [x / l, z / l];
}
/** Point `f` metres outside the fence at angle a. */
export const bankPoint = (a: number, f: number): [number, number] => ovalPoint(a, FIELD.fence + f);
/** Yaw that faces the middle of the pitch from (x, z). */
export const facePitch = (x: number, z: number): number => facing(FIELD.cx - x, FIELD.cz - z);

/** Gravel ways through the bank: from a gate straight out along the bank's normal. */
export interface Cutting { deg: number; x: number; z: number; nx: number; nz: number; /** half width of the gravel */ half: number }
export const CUTTINGS: readonly Cutting[] = [62, 118, 236, 300].map((deg) => {
  const [x, z] = bankPoint(deg * DEG, 0), [nx, nz] = ringNormal(deg * DEG, FIELD.fence);
  return { deg, x, z, nx, nz, half: 1.3 };
});

/** Stretches of bank stepped with timber sleepers: an upright board, then grass rising gently to the next one. */
export interface Terrace { a0: number; a1: number; steps: number; /** first riser, metres outside the fence */ f0: number; tread: number; /** height gained per step */ rise: number; /** of which the sleeper stands this high */ board: number }
export const TERRACES: readonly Terrace[] = [
  { a0: 77 * DEG, a1: 102 * DEG, steps: 5, f0: 1.7, tread: 1.24, rise: 0.41, board: 0.23 },
  { a0: 258 * DEG, a1: 279 * DEG, steps: 5, f0: 1.7, tread: 1.24, rise: 0.41, board: 0.23 },
];
export const terraceAt = (a: number): Terrace | null => {
  const t = (a + Math.PI * 4) % (Math.PI * 2);
  for (const k of TERRACES) if (t >= k.a0 && t <= k.a1) return k;
  return null;
};

/** The small roofed stand on the north-east bank. Its floor steps up just above the slope: tier k is `y0 + k * rise` high and starts `f0 + k` metres outside the fence. */
export const STAND = { deg: 29, half: 9.6, front: 1.95, f0: 2.3, tiers: 5, y0: 0.7, rise: 0.46, depth: 5.75, eaves: 5.35 } as const;
/** Its frame: origin on the fence line, +x in towards the pitch, z along the seats. */
export function standFrame(): { x: number; z: number; yaw: number } {
  const [x, z] = bankPoint(STAND.deg * DEG, 0), [nx, nz] = ringNormal(STAND.deg * DEG, FIELD.fence);
  return { x, z, yaw: facing(-nx, -nz) };
}

const PAV = SITE.pavilion, PC = Math.cos(PAV.yaw), PS = Math.sin(PAV.yaw);
/** World to pavilion-local plan (x out of the front door, z along the front). */
export const toPavilion = (x: number, z: number): [number, number] => {
  const dx = x - PAV.x, dz = z - PAV.z;
  return [dx * PC - dz * PS, dx * PS + dz * PC];
};
export const fromPavilion = (lx: number, lz: number): [number, number] => [PAV.x + lx * PC + lz * PS, PAV.z - lx * PS + lz * PC];
/** Levels and plan lines of the pavilion in its own frame, metres. */
export const PAVILION = {
  ground: 0.42, floor: 1.3, balcony: 4.72, plate: 8.12,
  back: -6, front: 3, wingFront: 5.4, deck: 6.05, inner: 12, outer: 18.6, bay: 3.3, stepW: 5.2,
} as const;
/** The lawn in front of the pavilion: how high it stands at the foot of the steps, and where that is (local x). */
export const LAWN = { y: PAVILION.ground, foot: 9.4, half: 19, soft: 6.5 } as const;

/** Ramp from 0 to 1 with rounded ends (`k` is the share of each end that is curved). */
function ramp(t: number, k = 0.17): number {
  t = clamp(t, 0, 1);
  const s = 1 / (1 - k);
  if (t < k) return (t * t * s) / (2 * k);
  if (t > 1 - k) return 1 - ((1 - t) * (1 - t) * s) / (2 * k);
  return (t - k / 2) * s;
}

/** Signed distance from the nearest gravel way, metres (large where there is none), and how far along it. */
export function pathOffset(x: number, z: number): number {
  let best = 99;
  for (const c of CUTTINGS) {
    const dx = x - c.x, dz = z - c.z, along = dx * c.nx + dz * c.nz;
    if (along < -3) continue;
    const side = dz * c.nx - dx * c.nz;
    if (Math.abs(side) < Math.abs(best)) best = side;
  }
  return best;
}

/** How much of the bank is left at a point: 0 in the cuttings, on the screen pads and across the pavilion lawn. */
export function bankShare(x: number, z: number, f: number): number {
  let k = 1;
  const p = Math.abs(pathOffset(x, z));
  if (p < 8) k *= 0.05 + 0.95 * smooth(1.7, 6.6, p);
  // level pads for the sight screens: the bank starts again behind them
  const s = Math.abs(z);
  if (s < 15) k *= 1 - (1 - smooth(8.6, 14.4, s)) * (1 - smooth(4.9, 6.2, f));
  const [lx, lz] = toPavilion(x, z);
  if (lx > 0) k *= smooth(LAWN.half, LAWN.half + LAWN.soft, Math.abs(lz));
  return k;
}

/** Height of the mown bank `f` metres outside the fence, before terraces. */
function slope(x: number, z: number, f: number, a: number): number {
  if (f <= 0) return 0;
  const share = bankShare(x, z, f);
  const tall = FIELD.bankHeight * (0.95 + 0.1 * noise2(x * 0.045 + 4, z * 0.045 - 9, 5));
  const s = Math.abs(z), screen = 1 - smooth(8.6, 14.4, s);
  // behind a sight screen the toe moves back to clear its wheels
  const toe = TOE + screen * 3.9, brow = BROW + screen * 1.3;
  const up = ramp((f - toe) / (brow - toe)), down = 1 - ramp((f - CREST - screen * 0.5) / (BANK_REACH - CREST - screen * 0.5), 0.24);
  const lumps = (noise2(x * 0.7, z * 0.7, 8) - 0.5) * 0.05 * smooth(1.4, 4, f);
  let h = tall * share * Math.min(up, down) + lumps;
  const [lx, lz] = toPavilion(x, z);
  if (lx > 0) h += LAWN.y * smooth(25, LAWN.foot, lx) * (1 - smooth(LAWN.half, LAWN.half + LAWN.soft, Math.abs(lz)));
  // the last metre runs out level with the land, dipping in and out of it: no lip, and no clean curve where the meadow begins
  const reach = turfReach(a), out = smooth(reach - 1.8, reach - 0.5, f);
  return out > 0 ? lerp(h, landHeight(x, z) + 0.012 + (noise2(x * 0.8, z * 0.8, 5) - 0.5) * 0.12, out) : h;
}

/** Height of the ground's own surface (outfield, bank, terraces, pavilion lawn) or of the land, whichever is on top. */
export function groundHeight(x: number, z: number): number {
  toRing(x, z, _ring);
  const f = _ring.out - FIELD.fence;
  if (f <= 0) return 0;
  const land = landHeight(x, z);
  const [lx, lz] = toPavilion(x, z);
  const lawn = lx > 0 && Math.abs(lz) < LAWN.half + LAWN.soft && f < 30;
  if (f > BANK_REACH && !lawn) return land;
  const t = terraceAt(_ring.a);
  if (t && f < CREST) return terraceHeight(t, f);
  return Math.max(land, slope(x, z, f, _ring.a));
}
/** Surface height at ring coordinates, for building the mesh. */
export function bankHeight(a: number, f: number): number {
  const [x, z] = bankPoint(a, f);
  return slope(x, z, f, a);
}
export function terraceHeight(t: Terrace, f: number): number {
  const k = (f - t.f0) / t.tread, i = Math.floor(k);
  if (i < 0) return 0;
  // above the last board the ground runs level to the crest
  return i >= t.steps ? t.steps * t.rise : i * t.rise + t.board + (t.rise - t.board) * smooth(0, 1, k - i);
}

/** Outer edge of the turf mesh at angle a, metres outside the fence: the lawn runs on to the pavilion's plinth. */
export function turfReach(a: number): number {
  const [x0, z0] = bankPoint(a, 0), [nx, nz] = ringNormal(a, FIELD.fence);
  const [lx, lz] = toPavilion(x0, z0);
  if (lx <= 0) return BANK_REACH;
  const [dlx, dlz] = [nx * PC - nz * PS, nx * PS + nz * PC];
  if (dlx > -0.2) return BANK_REACH;
  const f = (lx - 5.6) / -dlx, side = Math.abs(lz + dlz * f);
  const w = 1 - smooth(LAWN.half + 1, LAWN.half + LAWN.soft + 3, side);
  return BANK_REACH + (Math.max(BANK_REACH, f) - BANK_REACH) * w;
}

/** Bank angles kept clear of spectators: behind the bowler's arm at both ends. */
export const behindScreen = (z: number, margin = 7): boolean => Math.abs(z) < margin;
