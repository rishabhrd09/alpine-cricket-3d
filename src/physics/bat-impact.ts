// The bat as the ball feels it: a rigid body that recoils and twists in the hands, with one bending mode that a blow away from
// its node sets ringing.
//
// The contact lasts about a thousandth of a second, too short for the hands to matter and for the bending wave to come
// back from them (Brody 1986, Cross 1999), so the bat answers as a free body: the point struck gives way by J/M for the
// whole bat, J b^2/I for its swing about the balance point, J x^2/It for its twist, and J phi^2/M1 for the bending mode. What goes
// into the last of these is not given back: the ball comes off dead and the hands sting. There is no table of
// restitution across the blade; the middle, the dead toe and the jarring splice come out of these five numbers.
import { clamp } from '../core/math.ts';
import { BALL } from './constants.ts';

/** Bat, measured from the grip between the hands. Balance point 0.57 m from the top of the handle, as on a match bat. */
export const BODY = {
  mass: 1.22, balance: 0.44,
  /** kg m2 about the balance point, and about the long axis with the grip's share: 2 cm off centre costs 6 % of the ball's speed */
  swing: 0.085, twist: 0.0015,
  /** nodes of the fundamental bending mode, and what that mode weighs for a blow on the toe */
  node: 0.565, handleNode: 0, modal: 0.3, toe: 0.73,
} as const;

/** Speed of the blow, m/s, at which restitutions are quoted. */
export const STANDARD = 30;

/** Shape of the bending mode along the bat: 1 at the toe, 0 at the nodes, about -0.66 half way. */
export function bendingShape(along: number): number {
  return ((along - BODY.handleNode) * (along - BODY.node)) / ((BODY.toe - BODY.handleNode) * (BODY.toe - BODY.node));
}

/** Restitution of ball on willow at a closing speed: the harder it is hit, the more of the blow the cork soaks up. */
export function ballRestitution(closing: number, rough = 0): number {
  return clamp(0.6 - 0.0024 * closing, 0.36, 0.585) * (1 - 0.03 * rough);
}

/**
 * What the ball feels of the bat at a point on its face, kg. In the middle the whole bat stands behind the blow; towards
 * the toe or the splice it recoils about its balance point, and off to the side it twists in the hands.
 */
export function batEffectiveMass(along: number, across = 0): number {
  const a = along - BODY.balance;
  return 1 / (1 / BODY.mass + (a * a) / BODY.swing + (across * across) / BODY.twist);
}

/** Restitution of the blade as a rigid body: best near the node, falling off towards the toe, the shoulder and the edges. */
export function bladeRestitution(along: number, across: number, closing: number = STANDARD, rough = 0): number {
  const phi = bendingShape(along), edge = clamp((Math.abs(across) - 0.028) / 0.026, 0, 1), rigid = 1 / BALL.mass + 1 / batEffectiveMass(along, across);
  // the thin edge of the willow gives and splits where the middle does not
  const e = ballRestitution(closing, rough) * (1 - 0.2 * edge);
  return ((1 + e) * rigid) / (rigid + (phi * phi) / BODY.modal) - 1;
}

/** Duration of ball on bat, s, and the greatest compression, m, at a closing speed. */
export const contactTime = (closing: number): number => 0.00136 * Math.pow(Math.max(2, closing) / 20, -0.2);
export const compression = (closing: number): number => (closing * contactTime(closing)) / Math.PI;

/**
 * Greatest force, N, of a contact that gives an impulse of `j` N s in `time` s. A linear spring peaks at 1.57 times its
 * mean force, one that stiffens as it is squashed (Hertz) at 1.8; cork and twine under leather lie in between.
 */
export const peakForce = (j: number, time: number): number => (1.67 * j) / time;

/** How the hands feel a blow. */
export interface Feel {
  /** 0 sweet to 1 numbing */ sting: number;
  /** energy left ringing in the bat, J */ vibration: number;
  /** how fast the blade is twisted in the grip, rad/s, + towards its +x edge going back */ twist: number;
}
/** Feel of an impulse of `j` N s at a point on the blade. */
export function batFeel(along: number, across: number, j: number, out: Feel): Feel {
  const phi = bendingShape(along);
  out.vibration = (j * j * phi * phi) / (2 * BODY.modal);
  out.twist = (j * across) / BODY.twist;
  // the top hand is above the node of the handle; both feel the bat kick back unless the ball struck the centre of percussion
  const ring = Math.abs((j * phi) / BODY.modal) * 0.45, jar = Math.abs(j / BODY.mass - (j * (along - BODY.balance) * BODY.balance) / BODY.swing);
  out.sting = clamp(ring / 14 + jar / 40 + Math.abs(out.twist) / 900, 0, 1);
  return out;
}
