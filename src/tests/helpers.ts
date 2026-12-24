import { BALL, STEP, collideBat, collideStumps, copyPose, createBall, launchBall, makePose, makeRelease, solveRelease, speedOf, stepBall } from '../physics/cricket-ball.ts';
import type { BallState } from '../physics/cricket-ball.ts';
import { BallTrack } from '../physics/cricket-bowling.ts';
import { planSwing, swingPose } from '../physics/cricket-swing.ts';
import type { Form, Stroke, Swing } from '../physics/cricket-swing.ts';
import { classifyShot, fieldAngle } from '../physics/cricket-rules.ts';
import type { Vec3 } from '../core/math.ts';

export const launch = (p: Vec3, v: Vec3, w: Vec3 = [0, 0, 0], seam = 0): BallState => launchBall(createBall(), p, v, w, seam);
export function flyToGround(s: BallState): BallState { while (s.t < 10) if (stepBall(s, STEP)) return s; return s; }
export const R = BALL.radius;

/** A straight delivery pitched on a spot, with the path it will follow. */
export function deliver(target: [number, number], speed: number, rel: Vec3 = [18.6, -0.25, 2.1]): { s: BallState; path: BallTrack } {
  const v: Vec3 = [0, 0, 0];
  solveRelease(makeRelease(rel, speed), target[0], target[1], v);
  const s = launch(rel, v);
  return { s, path: new BallTrack().trace(s, null) };
}

export interface Played { hit: boolean; stump: number; name: string | null; ang: number; elev: number; kmh: number; face: number; along: number; sw: Swing | null }

/** Bowls a ball, plays a stroke `dt` seconds off perfect timing, and reports what came of it. */
export function play(target: [number, number], speed: number, stroke: Stroke, dt = 0, o: { assist?: number; lateral?: number; hand?: 'right' | 'left'; form?: Form } = {}): Played {
  const hand = o.hand ?? 'right', { s, path } = deliver(target, speed, [18.6, hand === 'left' ? 0.25 : -0.25, 2.1]);
  const probe = planSwing(stroke, hand, 0.4, path, { assist: 1, form: o.form });
  const sw = probe && planSwing(stroke, hand, probe.tArr + dt, path, { assist: o.assist ?? 0.6, lateralError: o.lateral ?? 0, form: o.form });
  const a = makePose(), b = makePose();
  if (sw) swingPose(sw, 0, a);
  let hit = false, stump = -1;
  while (s.t < 2.5) {
    const x0 = s.x, y0 = s.y, z0 = s.z;
    stepBall(s, STEP);
    if (sw) {
      swingPose(sw, s.t, b);
      if (!s.hitBat && collideBat(s, x0, y0, z0, a, b, STEP, sw.soft)) { hit = true; break; }
      copyPose(a, b);
    }
    if (!s.hitBat) { stump = collideStumps(s, x0, y0, z0, 0); if (stump >= 0) break; }
    if (s.x < -2) break;
  }
  const c = s.contact;
  const name = hit && sw ? classifyShot({ contact: true, swung: true, face: c.face, exit: [s.vx, s.vy, s.vz], exitSpeed: speedOf(s), batAxis: sw.rv, contactZ: c.z, hand, batSpeed: c.batSpeed, intent: stroke.kind }).id : null;
  return { hit, stump, name, ang: fieldAngle(s.vx, s.vy, hand), elev: Math.atan2(s.vz, Math.hypot(s.vx, s.vy)) * 180 / Math.PI, kmh: speedOf(s) * 3.6, face: c.face, along: c.along, sw };
}
