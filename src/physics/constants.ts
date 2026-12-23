// The numbers everything else in the physics is built on. Kept in a file of their own so that the modules for the air, the
// ground and the bat can share them without importing one another; cricket-ball.ts passes them on to the rest of the game.

/** Law 4: a new ball weighs 155.9 to 163 g and measures 22.4 to 22.9 cm round. */
export const BALL = { mass: 0.16, radius: 0.036, area: Math.PI * 0.036 * 0.036 } as const;
/** Air over the ground on a mild day at Queenstown's 310 m, and the drag coefficient of a cricket ball at bowling speed. */
export const AIR = { rho: 1.17, cd: 0.5 } as const;
export const G = 9.81;
export const STEP = 1 / 960;
export const KMH = 3.6;
/** I / (m r^2) of the ball: close to a solid sphere, cork and twine having nearly the density of the leather */
export const INERTIA = 0.4;

/** Pitch geometry (Laws of Cricket). */
export const PITCH = {
  length: 20.12, stumpH: 0.711, stumpR: 0.0175, stumpGap: 0.1143 - 0.0175, bailZ: 0.724,
  popping: 1.22, bowlingCrease: 2.64, returnCrease: 1.32, halfWidth: 1.525,
  /** half width of the wicket to the outside of the outer stumps */
  halfWicket: 0.1143,
} as const;
