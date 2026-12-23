// What a passing shower, a snow flurry or a hazy day does to play, on top of the time of day.
import { airDensity } from './aero.ts';
import { ALTITUDE } from './conditions.ts';
import type { Conditions } from './conditions.ts';

export type Sky = 'fair' | 'drizzle' | 'snow' | 'haze';
export const SKIES: Record<Sky, { label: string; note: string; swing: number; seam: number; bounce: number; grip: number; outfield: number; /** the coldest it can be, degrees C */ cap: number; damp: number }> = {
  fair: { label: 'Clear', note: '', swing: 1, seam: 1, bounce: 1, grip: 1, outfield: 1, cap: 99, damp: 0 },
  drizzle: { label: 'Drizzle', note: 'Drizzle: the ball is soap in the hand, skids on and stops dead in the outfield.', swing: 1.04, seam: 1.1, bounce: 0.97, grip: 0.8, outfield: 1.3, cap: 12, damp: 0.97 },
  snow: { label: 'Light snow', note: 'Snow in the air: cold hands, a hard ball and a slow outfield.', swing: 1.08, seam: 1.08, bounce: 0.96, grip: 0.86, outfield: 1.36, cap: 1, damp: 0.9 },
  haze: { label: 'Haze', note: 'Still, hazy air: a little more swing for whoever keeps the shine.', swing: 1.08, seam: 1, bounce: 1, grip: 1, outfield: 1, cap: 99, damp: 0.6 },
};

/** The conditions of the hour under a given sky. */
export function under(c: Conditions, sky: Sky): Conditions {
  if (sky === 'fair') return c;
  const s = SKIES[sky], tempC = Math.min(c.tempC, s.cap), humidity = Math.max(c.humidity, s.damp);
  return { ...c, swing: c.swing * s.swing, seam: c.seam * s.seam, bounce: c.bounce * s.bounce, grip: c.grip * s.grip, outfield: c.outfield * s.outfield, tempC, humidity, rho: c.rho * (airDensity(tempC, ALTITUDE, humidity) / airDensity(c.tempC, ALTITUDE, c.humidity)), note: s.note };
}
