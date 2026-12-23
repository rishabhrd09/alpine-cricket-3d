// The game's ball against the real one: one table of quantities, the range they are found in, and where that comes from. A row
// fails when the simulation leaves the range, so tuning for balance cannot quietly bend the physics.
//
// Kinds of source, from firm to soft:
//  [published]  the figure was read in the abstract or a quotation of the work named; the full papers were not at hand
//  [derived]    follows from such a figure, or from standard physics, by arithmetic
//  [recalled]   believed to be in the literature, not checked against any text: treat as a guess to be confirmed
//  [observed]   what matches on television look like; nobody's measurement, and the range is wide on purpose
import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { DEG, gauss, mulberry32 } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { airDensity, dragCoefficient, liftSlope } from '../physics/aero.ts';
import { agedBall, conventionalStrength, newBall, reverseStrength } from '../physics/ball-condition.ts';
import { ballRestitution, batEffectiveMass, bladeRestitution, contactTime, peakForce } from '../physics/bat-impact.ts';
import { AIR, BALL, KMH, STEP, createBall, launchBall, makeRelease, offTheMiddle, solveRelease, speedOf, stepBall } from '../physics/cricket-ball.ts';
import type { BallState, SurfaceEnv } from '../physics/cricket-ball.ts';
import { DELIVERIES, buildDelivery, launchDelivery, paceBowler, spinBowler } from '../physics/cricket-bowling.ts';
import type { BowlerProfile, BowlingContext, DeliveryKind } from '../physics/cricket-bowling.ts';
import { CONDITIONS } from '../physics/conditions.ts';
import { PitchSurface } from '../physics/pitch-surface.ts';

const HAND: Vec3 = [18.6, -0.4, 2.25], s = createBall(), v: Vec3 = [0, 0, 0];
const strip = (type: 'green' | 'true' | 'dry' | 'worn' | 'damp', tod: keyof typeof CONDITIONS = 'midday'): PitchSurface => { const p = new PitchSurface(type, CONDITIONS[tod], 2); return Object.assign(p, { wind: undefined }); };
const TRUE = strip('true');

/** A seam-up ball of 18 turns a second of back-spin pitched at x. */
function seamer(kmh: number, x: number): BallState {
  const w: Vec3 = [0, 18 * 2 * Math.PI, 0];
  solveRelease(makeRelease(HAND, kmh / KMH, w), x, 0, v);
  return launchBall(s, HAND, v, w);
}
const until = (stop: () => boolean, env: SurfaceEnv | null = null): BallState => { while (!stop() && s.t < 15) stepBall(s, STEP, env); return s; };

/** Metres a ball held at one height is pushed sideways between the hand and the bat, seam at 20 degrees, perfectly steady. */
function swing(kmh: number, set: (b: BallState) => void = () => undefined, to = 0): number {
  launchBall(s, [17.7, 0, 2], [-kmh / KMH, 0, 0], [0, 125, 0], 20 * DEG); set(s);
  while (s.x > to) { s.z = 2; stepBall(s, STEP); }
  return Math.abs(s.y);
}
const reversing = (b: BallState): void => { const c = agedBall('red', 45); b.rough = c.rough; b.conv = conventionalStrength(c); b.rev = reverseStrength(c, 145); b.shiny = -1; b.late = 0.8; };

/** Mean change of direction in the air and off the pitch over many balls by one bowler, degrees. */
function movement(b: BowlerProfile, kind: DeliveryKind, pitch: PitchSurface, o: Partial<BowlingContext> = {}, n = 150): { air: number; pitch: number } {
  const rng = mulberry32(9), dir = (): number => Math.atan2(s.vy, -s.vx) / DEG;
  let air = 0, off = 0;
  for (let i = 0; i < n; i++) {
    const d = buildDelivery(b, { kind, side: 'over', x: DELIVERIES[kind].length, y: -0.2, seam: 0, effort: 1 }, { gather: gauss(rng) * 0.12, release: gauss(rng) * 0.12 }, { ball: newBall('red'), conditions: CONDITIONS.midday, batter: 'right', rng, ...o });
    launchDelivery(s, d);
    const a = dir(); let c = a;
    while (s.bounces === 0 && s.t < 3) { c = dir(); stepBall(s, STEP, pitch); }
    air += Math.abs(c - a) / n; off += Math.abs(dir() - c) / n;
  }
  return { air, pitch: off };
}

/** Where a ball lands when hit at a speed (m/s) and angle with the back-spin a lofted drive gives it. */
function carry(speed: number, elevation: number): number {
  launchBall(s, [0, 0, 0.9], [speed * Math.cos(elevation * DEG), 0, speed * Math.sin(elevation * DEG)], [0, -120, 0]);
  s.hitBat = true;
  return until(() => s.bounces > 0).bounceX;
}
/** `turning` 0 for a ball struck along the ground, which has to skid before it rolls, 1 for one already rolling. */
function roll(speed: number, turning: number, env: SurfaceEnv): number {
  launchBall(s, [0, 10, BALL.radius], [speed, 0, 0]); s.rolling = true; s.wy = (turning * speed) / BALL.radius;
  return until(() => speedOf(s) < 0.05, env).x;
}
function rebound(height: number): number {
  launchBall(s, [6, 0, height + BALL.radius], [0, 0, 0]);
  until(() => s.bounces > 0, TRUE);
  let top = 0;
  while (s.vz > 0) { stepBall(s, STEP, TRUE); top = Math.max(top, s.z - BALL.radius); }
  return top;
}
const exit = (bat: number, ball: number): number => { const o: Vec3 = [0, 0, 0]; offTheMiddle([-ball, 0, 0], [1, 0, 0], bat, 1, o); return o[0]; };
/** Speed off a point of a bat moving at 26 m/s, against one off the middle line. */
const share = (along: number, across: number): number => {
  const at = (y: number, x: number): number => { const r = BALL.mass / batEffectiveMass(y, x); return ((1 + bladeRestitution(y, x, 52)) / (1 + r)) * 52 - 26; };
  return at(along, across) / at(0.56, 0);
};
/** kN against something that does not move, as in the tests. */
const hardest = (speed: number): number => peakForce(BALL.mass * speed * (1 + ballRestitution(speed)), contactTime(speed)) / 1000;
/** Mean movement over a seam bowler's stock balls, balls of every age and every weather, as a season's averages are taken. */
let seasonal: { air: number; pitch: number } | null = null;
function season(which: 'air' | 'pitch'): number {
  if (!seasonal) {
    const ages = [2, 15, 30, 45, 65], kinds: DeliveryKind[] = ['outswinger', 'inswinger', 'seam', 'wobble'], days = Object.keys(CONDITIONS) as (keyof typeof CONDITIONS)[], n = ages.length * kinds.length * days.length;
    seasonal = { air: 0, pitch: 0 };
    for (const tod of days) for (const age of ages) for (const kind of kinds) {
      const m = movement(pace, kind, strip('true', tod), { ball: agedBall('red', age), conditions: CONDITIONS[tod] }, 40);
      seasonal.air += m.air / n; seasonal.pitch += m.pitch / n;
    }
  }
  return seasonal[which];
}
/** The middle of the bat is nearer the hands than the toe, where bat speed is measured, and moves slower in proportion. */
const MIDDLE = 0.83;
const pace = paceBowler({ pace: 135, movement: 0.75 }), off = spinBowler('finger'), leg = spinBowler('wrist');
const revs = (b: BowlerProfile, kind: DeliveryKind): number => { const d = buildDelivery(b, { kind, side: 'over', x: 4, y: 0, seam: 0, effort: 1 }, { gather: 0, release: 0 }, { ball: newBall(), conditions: CONDITIONS.midday, batter: 'right', rng: mulberry32(1), scatter: 0 }), w = d.release.spin; return (Math.hypot(w[0], w[1], w[2]) / (2 * Math.PI)) * 60; };
const heightAt = (kmh: number, x: number, at: number, env: SurfaceEnv = TRUE): number => { seamer(kmh, x); return until(() => s.x <= at, env).z; };

const DRY = { outfieldScale: 0.96 }, WET = { outfieldScale: 1.28 };
const TABLE: readonly (readonly [string, () => number, number, number, string])[] = [
  // ---- air
  ['air density at 310 m and 18 C, kg/m3', () => airDensity(18), 1.16, 1.18, '[derived] international standard atmosphere'],
  ['damp air against dry, density ratio', () => airDensity(20, 310, 1) / airDensity(20, 310, 0), 0.988, 1, '[derived] vapour is lighter than air; [published] Grimshaw, Briggs and Atkins 2024: humidity can be neglected'],
  ['drag coefficient of a new ball at 120 km/h', () => dragCoefficient(120 / KMH), 0.45, 0.6, '[published] Alam and others: about 0.5 above 100 km/h in one paper, 0.59 in another'],
  ['drag of a worn ball against a new one', () => dragCoefficient(30, 1) / dragCoefficient(30), 1.01, 1.25, '[published] Alam and Hillier: used balls have more; how much more is not known here'],
  ['lift coefficient at a spin ratio of 0.3', () => 0.3 * liftSlope(0.3), 0.2, 0.32, '[published] Sayers and Lelimo: up to about 0.3'],
  ['speed a 140 km/h ball loses to the batter before it pitches, %', () => { seamer(140, 1); const a = speedOf(s); return 100 * (1 - speedOf(until(() => s.x < 1.22)) / a); }, 10, 14, '[derived] exp(-k x), drag coefficient 0.5 to 0.6'],
  // ---- swing: the conditions are published, the distances are not
  ['swing, new ball, seam at 20 degrees, 108 km/h, m', () => swing(108), 0.3, 0.8, '[observed] distance; [published] Mehta and others 1983: best at 15 to 30 m/s and 20 degrees with 11 turns a second'],
  ['the same at 120 km/h, m', () => swing(120), 0.3, 0.8, '[observed] distance'],
  ['the same at 135 km/h, m', () => swing(135), 0.3, 0.8, '[observed] distance'],
  ['150 km/h against 108 km/h, share of the swing left', () => swing(150) / swing(108), 0, 0.75, '[published] Mehta 2006: greatest near 70 mph; [recalled] how fast it fades above that'],
  ['share of a 148 km/h ball\'s swing in the last half of its flight', () => { const a = swing(148, undefined, 8.85), b = swing(148); return (b - a) / b; }, 0.75, 0.95, '[derived] a steady push gives 0.75: more means it swings late, as it slows into the range'],
  ['reverse swing, 45 overs old, 145 km/h, m', () => swing(145, reversing), 0.2, 0.8, '[observed]'],
  ['mean swing over a season, seam bowler of 135 km/h, degrees', () => season('air'), 0.6, 1.2, '[published] CricViz: Tests in England 1.15 (2010-16) and 0.97 (2017-19), one flat pitch 0.63'],
  ['mean seam movement over a season, degrees', () => season('pitch'), 0.5, 0.75, '[published] CricViz: 0.58 and 0.71 over the same years, one flat pitch 0.53'],
  // ---- pitching
  ['speed lost on pitching by a 140 km/h ball, %', () => { seamer(140, 6.5); let a = 0; while (s.bounces === 0) { a = speedOf(s); stepBall(s, STEP, TRUE); } return 100 * (1 - speedOf(s) / a); }, 8, 17, '[recalled] sliding friction 0.25 to 0.4; no figure found'],
  ['height at the stumps from 6 m, 140 km/h, m', () => heightAt(140, 6, 0), 0.6, 0.85, '[observed] about bail height'],
  ['height at the stumps from 7 m, 125 km/h, m', () => heightAt(125, 7, 0), 0.65, 0.95, '[observed] just over the top'],
  ['height at the batter of a 145 km/h ball pitched at 10.8 m', () => heightAt(145, 10.8, 1.2), 1.3, 1.8, '[observed] chest to helmet'],
  ['rebound of a ball dropped 4.88 m on a true strip, m', () => rebound(4.88), 0.6, 0.9, '[recalled] Stewart and Adams scale: 0.64 to 0.76 is fast, more is very fast'],
  // ---- spin
  ['stock off-break, turns a second', () => revs(off, 'offbreak') / 60, 26.8, 34, '[published] higher performing spinners over 26.8, England spinners 29.5 (1.4)'],
  ['stock leg-break, turns a second', () => revs(leg, 'legbreak') / 60, 30, 45, '[published] spinners "often exceed 40"; another study found 10 to 18, so this is loose'],
  ['turn of a leg-break at 51 mph on a true pitch, degrees', () => movement(leg, 'legbreak', TRUE).pitch, 2.5, 6, '[observed]'],
  ['and on a worn one', () => movement(leg, 'legbreak', strip('worn')).pitch, 5, 12, '[observed]'],
  // ---- bat
  ['contact time at 15 m/s, ms', () => contactTime(15) * 1000, 1.2, 1.9, '[published] tests of cricket balls, quoted beside Fuss 2008'],
  ['contact time at 45 m/s, ms', () => contactTime(45) * 1000, 0.9, 1.7, '[published] the same tests'],
  ['greatest force at 15 m/s, kN', () => hardest(15), 4.2, 7.4, '[published] the same tests'],
  ['greatest force at 45 m/s, kN', () => hardest(45), 13.3, 27, '[published] the same tests'],
  ['speed lost 2 cm off the middle line, %', () => 100 * (1 - share(0.56, 0.02)), 4, 8, '[published] 6 %, earlier work quoted by Peploe and others'],
  ['speed off the toe against the middle', () => share(0.71, 0), 0.4, 0.85, '[observed] a dead spot'],
  ['liveliest spot, cm from the toe', () => { let b = 0, y = 0; for (let a = 0.3; a < 0.73; a += 0.005) { const q = (1 + bladeRestitution(a, 0)) / (1 + BALL.mass / batEffectiveMass(a)); if (q > b) { b = q; y = a; } } return (0.73 - y) * 100; }, 10, 22.5, '[published] 10 to 15 in a finite element study; the node lies at 22.5 in another'],
  ['speed off the middle, toe of the bat at 25.7 m/s, ball at 25 m/s', () => exit(25.7 * MIDDLE, 25), 28.1, 39.5, '[published] Peploe and others 2019, range hitting: mean of all strikes 28.1, best 39.5; [recalled] speed of the feed'],
  // ---- outfield: no measurement of either was found
  ['carry of a hit at 144 km/h and 38 degrees, m', () => carry(40, 38), 85, 100, '[observed] a big six'],
  ['carry at 115 km/h and 38 degrees, m', () => carry(32, 38), 62, 78, '[observed] clears an ordinary rope'],
  ['run of a ball struck along dry grass at 72 km/h, m', () => roll(20, 0, DRY), 48, 70, '[observed] all but reaches the rope'],
  ['how much further it would go if it did not have to skid first', () => roll(20, 1, DRY) / roll(20, 0, DRY), 1.2, 1.7, '[derived] a sphere keeps 5/7 of its speed when it starts to roll; run grows with speed to a power between 1 and 2'],
  ['run on a wet outfield, share of the dry', () => roll(20, 0, WET) / roll(20, 0, DRY), 0.7, 0.92, '[observed] noticeably slower'],
];

for (const [name, measure, lo, hi, source] of TABLE) test(`real world: ${name}`, (t) => {
  const got = measure();
  t.diagnostic(`${got.toFixed(3)} in ${lo} to ${hi}; ${source}`);
  assert.ok(got >= lo && got <= hi, `${got} is outside ${lo} to ${hi}: ${source}`);
});

test('a whole delivery, wind and all, costs well under a millisecond', () => {
  const p = new PitchSurface('worn', CONDITIONS.overcast, 3), n = 400;
  let best = Infinity;
  for (let k = 0; k < 5; k++) {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) { launchBall(s, HAND, [-37, 0.4, -1.2], [0, 120, 0], 0.3); s.wobble = 0.1; s.wobbleRate = 60; until(() => s.x < -1, p); }
    best = Math.min(best, (performance.now() - t0) / n);
  }
  assert.ok(best < 1, `${best} ms`);
});
