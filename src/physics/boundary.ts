// The edge of the ground: the cushions of the boundary rope and the pickets behind them.
import { BALL, INERTIA } from './constants.ts';
import type { BallState } from './cricket-ball.ts';

const R = BALL.radius, GRIP = 1 / (1 + 1 / INERTIA);

/** The rope on the grass: as thick as a wrist, heavy, and lying loose. */
export const ROPE = { height: 0.056, keep: 0.72 } as const;
/** Foam wedges in vinyl, as tall as a shin: light enough to give. `over` is the speed, m/s, at which a ball along the ground gets up and over one. */
export const CUSHION = { height: 0.31, length: 1.94, out: 0.36, over: 6.5, keep: 0.5 } as const;
/** Where they stand, just outside the rope: the middle of each run, in degrees round the oval from the pavilion end, and how many. Between the runs there is only the rope. */
export const RUNS: readonly (readonly [deg: number, count: number])[] = [[0, 9], [180, 9], [90, 17], [270, 17], [44, 8], [137, 8], [221, 8], [314, 8]];
/** Is there a cushion at this angle of the oval (x = rx cos a, z = rz sin a)? */
export function cushioned(a: number, rx = 64, rz = 48): boolean {
  for (const [deg, count] of RUNS) {
    const m = (deg * Math.PI) / 180, d = Math.atan2(Math.sin(a - m), Math.cos(a - m));
    if (Math.abs(d) * Math.hypot(rx * Math.sin(m + d / 2), rz * Math.cos(m + d / 2)) < (count * (CUSHION.length + 0.05)) / 2) return true;
  }
  return false;
}
/** Timber pickets on posts: they flex, so a ball does not come back far. */
export const FENCE = { height: 1.05, e: 0.34, mu: 0.35 } as const;

/** Rebound off a still surface with unit normal n, spin included. Returns the speed into it, 0 if the ball was leaving. */
function rebound(s: BallState, nx: number, ny: number, nz: number, e: number, mu: number): number {
  const un = s.vx * nx + s.vy * ny + s.vz * nz;
  if (un >= 0) return 0;
  const jn = -(1 + e) * un, px = -R * nx, py = -R * ny, pz = -R * nz;
  const tx = s.vx - un * nx + s.wy * pz - s.wz * py, ty = s.vy - un * ny + s.wz * px - s.wx * pz, tz = s.vz - un * nz + s.wx * py - s.wy * px, tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
  const jt = tl > 1e-6 ? Math.min(mu * jn, tl * GRIP) / tl : 0, k = jt / (INERTIA * R);
  s.vx += jn * nx - jt * tx; s.vy += jn * ny - jt * ty; s.vz += jn * nz - jt * tz;
  s.wx += k * (ny * tz - nz * ty); s.wy += k * (nz * tx - nx * tz); s.wz += k * (nx * ty - ny * tx);
  s.rolling = false;
  return -un;
}

/**
 * The ball reaches the edge of the field. (ox, oy) is the unit vector pointing out of the ground there. Over a bare rope it
 * hops, no higher than a shin unless it was really struck; against a foam wedge a slow one stops, a quick one is thrown up
 * the face and over, and both lose most of their pace. Returns the speed it came with, m/s; 0 when it passes above.
 */
export function collideRope(s: BallState, ox: number, oy: number, cushion = false): number {
  const top = cushion ? CUSHION.height : ROPE.height, h = Math.max(0, s.z - R), u = s.vx * ox + s.vy * oy;
  if (h > top || u <= 0) return 0;
  const low = 1 - h / top, tx = s.vx - u * ox, ty = s.vy - u * oy, stays = cushion ? u < CUSHION.over : u < 1.1;
  // (never more than it brought)
  const out = stays ? (cushion ? -0.2 : 0.05) * u : u * (1 - (1 - (cushion ? CUSHION.keep : ROPE.keep)) * (0.3 + 0.7 * low)), up = stays ? 0.1 * u : cushion ? Math.min(4.3, 2.45 + 0.1 * (u - CUSHION.over)) : Math.min(2.7, 0.55 + 0.1 * u, 0.5 * u);
  s.vx = ox * out + tx * 0.8; s.vy = oy * out + ty * 0.8; s.vz = Math.max(up * (0.35 + 0.65 * low), Math.min(0.7 * s.vz, up));
  s.wx *= 0.5; s.wy *= 0.5; s.wz *= 0.5; s.rolling = false;
  return u;
}

/** The ball meets the pickets from the inside. Returns the speed into them, m/s; 0 when it clears them or is going away. */
export function collideFence(s: BallState, ox: number, oy: number, top: number = FENCE.height): number {
  return s.z - R > top ? 0 : rebound(s, -ox, -oy, 0, FENCE.e, FENCE.mu);
}
