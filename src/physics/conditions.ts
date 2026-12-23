// Overhead conditions and what they do to a cricket ball. Kept apart from the renderer: the physics, the AI captains and
// the tests read this; the look of each preset lives in world/atmosphere.ts.
//
// The ground lies 310 m above the sea. Air density follows from the temperature, the pressure and the damp. Swing is another
// matter: damp air is no denser and bends the ball no further (Mehta; James and others 2012), but still air is kinder to
// the thin smooth flow over the shiny half than air stirred by sun-baked ground. A clouded or a cool morning swings for that reason.
import { airDensity } from './aero.ts';
import type { Breeze } from './wind.ts';

export type TimeOfDay = 'morning' | 'midday' | 'golden' | 'dusk' | 'overcast';

/** Height of the ground above the sea, metres. */
export const ALTITUDE = 310;

export interface Conditions {
  /** multiplier on conventional swing force: how undisturbed the air is */
  swing: number;
  /** multiplier on deviation off the seam */
  seam: number;
  /** multiplier on bounce restitution */
  bounce: number;
  /** multiplier on grip (spin) */
  grip: number;
  /** air density, kg/m3 */
  rho: number;
  /** outfield speed: multiplier on rolling resistance (wet grass is slower) */
  outfield: number;
  /** degrees C, share of saturation */ tempC: number; humidity: number;
  /** the valley breeze in ground coordinates: +x to the snow peaks in the north, -y to the lake in the east */ wind: Breeze;
  note: string;
}

const day = (tempC: number, humidity: number, hpa: number, wind: Breeze, o: Omit<Conditions, 'rho' | 'tempC' | 'humidity' | 'wind'>): Conditions => ({ ...o, tempC, humidity, wind, rho: airDensity(tempC, ALTITUDE, humidity, hpa) });

export const CONDITIONS: Record<TimeOfDay, Conditions> = {
  // cold air drains down the valley from the snow
  morning: day(6, 0.92, 1021, { speed: 1.2, gust: 0.2, x: -1, y: 0.15 }, { swing: 1.2, seam: 1.35, bounce: 0.97, grip: 0.86, outfield: 1.28, note: 'Dew on the square: seam and swing early on, slow outfield.' }),
  // the warm land draws a breeze in off the lake
  midday: day(23, 0.42, 1016, { speed: 3.4, gust: 0.45, x: 0.45, y: 1 }, { swing: 0.9, seam: 0.9, bounce: 1.03, grip: 1.05, outfield: 0.96, note: 'Dry and true: good carry, fast outfield, best time to bat.' }),
  golden: day(18, 0.5, 1015, { speed: 2.4, gust: 0.35, x: 0.3, y: 1 }, { swing: 1.0, seam: 0.95, bounce: 1.0, grip: 1.12, outfield: 1.0, note: 'The pitch has had the sun on it all day: grip for the spinners.' }),
  dusk: day(11, 0.8, 1016, { speed: 1.0, gust: 0.25, x: -1, y: 0.3 }, { swing: 1.16, seam: 1.12, bounce: 1.0, grip: 0.92, outfield: 1.1, note: 'Under lights the new ball hoops; dew makes it harder to grip.' }),
  overcast: day(13, 0.84, 1003, { speed: 3.8, gust: 0.4, x: 0.8, y: -0.6 }, { swing: 1.28, seam: 1.18, bounce: 0.98, grip: 0.96, outfield: 1.12, note: 'Heavy cloud: a bowling day. Full and straight.' }),
};
