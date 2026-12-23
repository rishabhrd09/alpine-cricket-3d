// Overhead conditions and what they do to a cricket ball. Kept apart from the renderer: the physics, the AI captains and
// the tests read this; the look of each preset lives in world/atmosphere.ts.

export type TimeOfDay = 'morning' | 'midday' | 'golden' | 'dusk' | 'overcast';

export interface Conditions {
  /** multiplier on conventional swing force */
  swing: number;
  /** multiplier on deviation off the seam */
  seam: number;
  /** multiplier on bounce restitution */
  bounce: number;
  /** multiplier on grip (spin) */
  grip: number;
  /** air density, kg/m3 (600 m above sea level) */
  rho: number;
  /** outfield speed: multiplier on rolling resistance (wet grass is slower) */
  outfield: number;
  note: string;
}

export const CONDITIONS: Record<TimeOfDay, Conditions> = {
  morning: { swing: 1.22, seam: 1.35, bounce: 0.97, grip: 0.86, rho: 1.17, outfield: 1.28, note: 'Dew on the square: seam and swing early on, slow outfield.' },
  midday: { swing: 0.92, seam: 0.9, bounce: 1.03, grip: 1.05, rho: 1.09, outfield: 0.96, note: 'Dry and true: good carry, fast outfield, best time to bat.' },
  golden: { swing: 1.0, seam: 0.95, bounce: 1.0, grip: 1.12, rho: 1.11, outfield: 1.0, note: 'The pitch has had the sun on it all day: grip for the spinners.' },
  dusk: { swing: 1.16, seam: 1.12, bounce: 1.0, grip: 0.92, rho: 1.14, outfield: 1.1, note: 'Under lights the new ball hoops; dew makes it harder to grip.' },
  overcast: { swing: 1.34, seam: 1.18, bounce: 0.98, grip: 0.96, rho: 1.14, outfield: 1.12, note: 'Heavy cloud: a bowling day. Full and straight.' },
};
