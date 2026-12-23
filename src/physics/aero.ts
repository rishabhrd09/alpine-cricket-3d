// The air: how dense it is up here, how hard it drags on a cricket ball, how much spin lifts it and how far the seam
// pushes it sideways. Coefficients are functions of speed because a cricket ball is bowled right across the range in which
// the boundary layer over a ball its size changes from laminar to turbulent, and that change is what swing is.
//
// Where the numbers come from (the full list with the tests is in src/tests/physics-reference.test.ts):
//  drag    wind tunnels put a new ball near 0.5, a used one a little higher (Alam and others, RMIT)
//  lift    Sayers and Lelimo: a rotating cricket ball reaches about 0.3 by a spin ratio of 0.3
//  swing   Mehta and others 1983: best between 15 and 30 m/s with the seam at 20 degrees
// How the push fades above that, where reverse swing takes over and how strong each is were set to match swing as
// tracking reports it (CricViz) and as it looks; those numbers are a fit, not a measurement.
import { clamp, smooth, sign } from '../core/math.ts';
import { AIR, BALL } from './constants.ts';

/** a = K_DRAG rho Cd |v| v */
export const K_AIR = (0.5 * BALL.area) / BALL.mass;

/**
 * Density of moist air, kg/m3: standard atmosphere for the pressure at the altitude, then the ideal gas law for the mixture.
 * Damp air is very slightly lighter than dry air, so humidity cannot be what makes a ball swing; still air is.
 */
export function airDensity(tempC: number, altitude = 310, humidity = 0.6, seaLevelHpa = 1013.25): number {
  const T = tempC + 273.15, p = seaLevelHpa * 100 * Math.pow(1 - 2.25577e-5 * altitude, 5.2559);
  const pv = humidity * 610.94 * Math.exp((17.625 * tempC) / (tempC + 243.04));
  return (p - pv) / (287.05 * T) + pv / (461.5 * T);
}

/** Drag coefficient at a speed (m/s) for a ball whose leather is worn by `rough` (0 new to 1 ragged). */
export function dragCoefficient(v: number, rough = 0): number {
  // the seam trips part of the flow at pace, which narrows the wake a little: far milder than a smooth sphere's drag crisis
  return 0.52 - 0.04 * smooth(22, 40, v) + 0.03 * rough;
}

/** Lift coefficient divided by the spin ratio S = R w / v: Cl rises with spin and then levels off. */
export const liftSlope = (spinRatio: number): number => 1 / (0.7 + 1.9 * spinRatio);

/** Share of the greatest side force at a seam angle, rad: grows to 20 degrees, holds to 30, gone when the seam is side on. */
export function seamAngleFactor(seam: number): number {
  const a = Math.abs(seam), x = a / 0.35;
  return x < 1 ? x * (1.5 - 0.5 * x * x) : 1 - smooth(0.52, 1.15, a);
}

/** Greatest conventional and reverse side-force coefficients. A side force of 0.3 to 0.4 of the ball's weight at 30 m/s. */
export const SWING = { conventional: 0.26, reverse: 0.15 } as const;

/**
 * Conventional swing side-force coefficient for a seam angle (rad) at speed v (m/s); signed like the seam. Too slow and the
 * seam trips nothing; too fast and both sides are turbulent. A scuffed ball reaches that second limit sooner. A ball
 * let go just above it swings late, because it does not start to until the air has slowed it.
 */
export function swingCoefficient(seam: number, v: number, rough = 0): number {
  if (Math.abs(seam) < 1e-4) return 0;
  const top = 1 - 0.09 * rough;
  return sign(seam) * SWING.conventional * seamAngleFactor(seam) * smooth(13, 26, v) * (1 - 1.18 * smooth(35 * top, 46 * top, v));
}

/** Reverse swing side-force coefficient towards the polished side. The rough ball holds it even as it slows. */
export function reverseCoefficient(seam: number, v: number, shiny: number): number {
  if (Math.abs(seam) < 1e-4) return 0;
  return sign(shiny) * SWING.reverse * seamAngleFactor(seam) * smooth(27, 34.5, v);
}

/** A place and a moment in the caller's frame. A ball is one, so it can be handed over as it is, without boxing four numbers. */
export interface Spot { readonly x: number; readonly y: number; readonly z: number; readonly t: number }
/** Moving air. `out` receives the wind there and then, m/s along x, y and up. */
export interface Wind { at(p: Spot, out: Float64Array): void }

/** Grass roughness length, metres: mown turf. */
const Z0 = 0.012, LOG10 = Math.log((10 + Z0) / Z0);
/** Wind at height z as a share of the wind at 10 m: nothing in the grass, 0.65 at head height, 1.1 at the top of a six. */
export const windProfile = (z: number): number => clamp(Math.log((Math.max(0, z) + Z0) / Z0) / LOG10, 0, 1.25);

/** Distance in which drag takes a share 1/e of a ball's speed. */
export const dragLength = (rho: number = AIR.rho, cd: number = AIR.cd): number => 1 / (K_AIR * rho * cd);
