// The edge of the ground: the cushions of the boundary rope and the pickets behind them.
import { BALL, INERTIA } from './constants.ts';
import type { BallState } from './cricket-ball.ts';

const R = BALL.radius, GRIP = 1 / (1 + 1 / INERTIA);

/** Triangular foam cushions: height and the slope of the face towards the field. */
export const ROPE = { height: 0.2, slope: Math.PI / 3.4, e: 0.24, mu: 0.5 } as const;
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
 * The ball runs into the boundary cushions. (ox, oy) is the unit vector pointing out of the ground there. A slow ball stops
 * dead against the foam, a quick one is thrown up its sloping face and over. Returns the speed into it, m/s; 0 when it passes above.
 */
export function collideRope(s: BallState, ox: number, oy: number): number {
  if (s.z - R > ROPE.height) return 0;
  const c = Math.cos(ROPE.slope), n = Math.sin(ROPE.slope);
  // on the crest it only brushes the top
  const high = Math.max(0, Math.min(1, (s.z - R) / ROPE.height)), nz = c + (1 - c) * high * high, nh = n * Math.sqrt(1 - high * high), l = Math.sqrt(nz * nz + nh * nh);
  return rebound(s, (-ox * nh) / l, (-oy * nh) / l, nz / l, ROPE.e, ROPE.mu);
}

/** The ball meets the pickets from the inside. Returns the speed into them, m/s; 0 when it clears them or is going away. */
export function collideFence(s: BallState, ox: number, oy: number, top: number = FENCE.height): number {
  return s.z - R > top ? 0 : rebound(s, -ox, -oy, 0, FENCE.e, FENCE.mu);
}
