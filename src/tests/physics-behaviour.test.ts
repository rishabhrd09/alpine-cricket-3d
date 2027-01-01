// How the ball behaves where a player would see or feel it: what spin, seam, turf, dew, wind, wood, foam and soil each do. The
// sizes are checked against the real world in physics-reference.test.ts; here it is the direction of every effect.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { setFlagsFromString } from 'node:v8';
import { mulberry32 } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { batFeel } from '../physics/bat-impact.ts';
import { newBall } from '../physics/ball-condition.ts';
import { CUSHION, FENCE, ROPE, collideFence, collideRope, cushioned } from '../physics/boundary.ts';
import { CONDITIONS } from '../physics/conditions.ts';
import { INERTIA } from '../physics/constants.ts';
import { BALL, KMH, PITCH, STEP, collideCapsule, collideStumps, createBall, deflectOffStump, launchBall, makeCapsule, speedOf, stepBall } from '../physics/cricket-ball.ts';
import type { BallState, SurfaceEnv } from '../physics/cricket-ball.ts';
import { DELIVERIES, buildDelivery, launchDelivery, paceBowler, seamContact, seamRidge, spinBowler } from '../physics/cricket-bowling.ts';
import type { BowlerProfile, DeliveryKind } from '../physics/cricket-bowling.ts';
import { PitchSurface } from '../physics/pitch-surface.ts';
import { Wicket } from '../physics/wicket.ts';
import { ValleyWind } from '../physics/wind.ts';
import { solveThrow, throwSpin } from '../gameplay/ai-fielding.ts';
import { play } from './helpers.ts';

const s = createBall(), R = BALL.radius;
const energy = (b: BallState): number => 0.5 * (b.vx * b.vx + b.vy * b.vy + b.vz * b.vz) + 0.5 * INERTIA * R * R * (b.wx * b.wx + b.wy * b.wy + b.wz * b.wz);

/** Drops a ball on the strip at a pace and a spin about the axis across the pitch, and steps through the bounce. A quick ball comes down at 11 degrees, a flighted one at 17. */
function pitched(kmh: number, wy: number, env: SurfaceEnv | null = null, set: (b: BallState) => void = () => undefined): BallState {
  launchBall(s, [6, 0, 0.1], [-kmh / KMH, 0, (-kmh / KMH) * (kmh > 100 ? 0.2 : 0.3)], [0, wy, 0]); set(s);
  while (s.bounces === 0) stepBall(s, STEP, env);
  return s;
}

test('no contact ever makes energy: ground, rope, pickets and pads', () => {
  const rng = mulberry32(4), r = (a: number): number => (rng() * 2 - 1) * a, pad = makeCapsule(0.09);
  Object.assign(pad, { az: 0, bz: 0.7 });
  const pitches = [null, new PitchSurface('dry', CONDITIONS.golden, 1), new PitchSurface('damp', CONDITIONS.morning, 1), new PitchSurface('worn', CONDITIONS.midday, 1)];
  for (let i = 0; i < 4000; i++) {
    const x = rng() < 0.5 ? 10 : 45, env = pitches[i % 4];
    launchBall(s, [x, r(1), R + 1e-5], [r(45), r(20), -0.5 - rng() * 25], [r(250), r(250), r(250)]); s.seamDev = r(1); s.seamHit = rng(); s.rough = rng();
    const e0 = energy(s);
    stepBall(s, STEP, env ? Object.assign(Object.create(env) as SurfaceEnv, { wind: undefined }) : null);
    assert.ok(s.bounces === 1 && energy(s) <= e0 * 1.0005 + 0.1, `ground ${e0} to ${energy(s)}`);
    launchBall(s, [0, 0, 0.05 + rng() * 0.2], [rng() * 40, r(20), r(10)], [r(200), r(200), r(200)]);
    const e1 = energy(s); if (i % 3) collideRope(s, 1, 0, i % 3 === 1); else collideFence(s, 1, 0);
    assert.ok(energy(s) <= e1 + 1e-6, `boundary ${e1} to ${energy(s)}`);
    launchBall(s, [0.2, r(0.1), 0.4], [-300 * rng(), r(5), r(5)], [r(200), r(200), r(200)]);
    const e2 = energy(s); collideCapsule(s, 0.3, s.y, 0.4, pad);
    assert.ok(energy(s) <= e2 + 1e-6, `pad ${e2} to ${energy(s)}`);
  }
});

test('over-spin runs on off a pitch that grips; a ball that only slides is slowed the same whatever its spin', () => {
  const dry = new PitchSurface('dry', CONDITIONS.midday, 2), lost = (kmh: number, wy: number): number => { pitched(kmh, wy, dry); return kmh / KMH + s.vx; };
  const top = lost(72, -210), none = lost(72, 0), back = lost(72, 210);
  assert.ok(top < none - 0.25 && none <= back + 0.05, `lost ${top} ${none} ${back} m/s`);
  assert.ok(Math.abs(lost(140, 60) - lost(140, 150)) < 0.15);
});

test('a seamer rubs through the bounce, a wrist spinner\'s top-spinner grips where there is something to grip', () => {
  const land = (b: BowlerProfile, kind: DeliveryKind, type: 'dry' | 'damp' | 'green'): boolean => {
    launchDelivery(s, buildDelivery(b, { kind, side: 'over', x: DELIVERIES[kind].length, y: -0.2, seam: 0, effort: 1 }, { gather: 0, release: 0 }, { ball: newBall(), conditions: CONDITIONS.midday, batter: 'right', rng: mulberry32(5), scatter: 0 }));
    const p = new PitchSurface(type, CONDITIONS.midday, 2);
    while (s.bounces === 0) stepBall(s, STEP, p);
    return s.ground.gripped;
  };
  assert.equal(land(paceBowler({ pace: 140 }), 'seam', 'dry'), false);
  assert.equal(land(spinBowler('wrist'), 'topspinner', 'dry'), true);
  assert.equal(land(spinBowler('wrist'), 'topspinner', 'damp'), true, 'and on a tacky, drying one');
  assert.equal(land(spinBowler('wrist'), 'topspinner', 'green'), false, 'but slides over grass');
});

test('soft ground takes pace and bounce, and only dry ground smokes', () => {
  const on = (type: 'true' | 'damp' | 'dry'): number[] => { pitched(135, 100, new PitchSurface(type, CONDITIONS.midday, 2)); return [speedOf(s), s.vz, s.ground.depth, s.ground.dust]; };
  const good = on('true'), damp = on('damp'), dry = on('dry');
  assert.ok(damp[0] < good[0] && damp[1] < good[1] && damp[2] > good[2], `${damp} against ${good}`);
  assert.ok(dry[3] > 0.5 && dry[3] > good[3] && damp[3] < 0.05, `dust ${dry[3]} ${good[3]} ${damp[3]}`);
});

test('the seam bites when it lands, the leather skids when it does not', () => {
  const at = (hit: number): BallState => ({ ...pitched(135, 100, null, (b) => { b.seamDev = 1; b.seamHit = hit; }) });
  const seam = at(1), skin = at(0);
  assert.ok(speedOf(seam) < speedOf(skin) && seam.vz > skin.vz);
  assert.ok(Math.abs(seamRidge(0)) < 1e-9 && seamRidge(8) > seamRidge(3) && seamRidge(8) > seamRidge(14) && Math.abs(seamRidge(25)) < 0.1);
  assert.ok(seamRidge(-8) === -seamRidge(8) && seamContact(5) === 1 && seamContact(30) === 0);
});

test('a wobbling seam goes either way, and a knuckle ball leaves its line without spin', () => {
  const rng = mulberry32(3), p = paceBowler({ pace: 135 }), side = { l: 0, r: 0 }, ends: number[] = [];
  const ctx = { ball: newBall(), conditions: CONDITIONS.overcast, batter: 'right' as const, rng, scatter: 0 };
  for (let i = 0; i < 200; i++) {
    const d = buildDelivery(p, { kind: 'wobble', side: 'over', x: 6.6, y: -0.2, seam: 0, effort: 1 }, { gather: 0, release: 0 }, ctx);
    if (d.seamDev > 0.1) side.l++; else if (d.seamDev < -0.1) side.r++;
  }
  assert.ok(side.l > 50 && side.r > 50, JSON.stringify(side));
  for (let i = 0; i < 12; i++) {
    const d = buildDelivery(p, { kind: 'knuckle', side: 'over', x: DELIVERIES.knuckle.length, y: -0.2, seam: 0, effort: 1 }, { gather: 0, release: 0 }, ctx);
    launchDelivery(s, d);
    assert.ok(Math.hypot(s.wx, s.wy, s.wz) < 12, 'hardly spins');
    const y0 = s.y, k = s.vy / s.vx, x0 = s.x; let off = 0;
    while (s.bounces === 0 && s.t < 2) { stepBall(s, STEP); if (s.bounces === 0) { const e = s.y - (y0 + k * (s.x - x0)); if (Math.abs(e) > Math.abs(off)) off = e; } }
    ends.push(off);
  }
  assert.ok(Math.max(...ends) > 0.01 && Math.min(...ends) < -0.01, `both ways: ${ends.map((e) => e.toFixed(2))}`);
});

test('dew: the ball skids on, runs less far and throws up spray', () => {
  const land = (scale: number): number[] => {
    launchBall(s, [50, 10, 0.6], [25, 0, -6], [0, -60, 0]);
    while (s.bounces === 0) stepBall(s, STEP, { outfieldScale: scale });
    const first = s.vx, spray = s.ground.spray, x = s.x;
    while (speedOf(s) > 0.1) stepBall(s, STEP, { outfieldScale: scale });
    return [first, s.x - x, spray];
  };
  const dry = land(0.96), wet = land(1.28);
  assert.ok(wet[0] > dry[0] && wet[1] < dry[1] && dry[2] === 0 && wet[2] > 0.2, `${dry} against ${wet}`);
});

test('wind: less near the grass, the same air from either end, and a six is carried or held up', () => {
  const w = new ValleyWind({ speed: 4, gust: 0, x: 1, y: 0 }), out = new Float64Array(3), at = (z: number): number => { w.at({ x: 0, y: 0, z, t: 0 }, out); return out[0]; };
  assert.ok(at(0.05) < at(1.8) && at(1.8) < at(10) && Math.abs(at(10) - 4) < 0.05);
  w.end = 1; assert.ok(at(10) < -3.9, 'turned round with the frame'); w.end = 0;
  const hit = (env: SurfaceEnv | null, dir: number): number => { launchBall(s, [0, 0, 1], [dir * 31, 0, 24], [0, -dir * 120, 0]); s.hitBat = true; while (s.bounces === 0) stepBall(s, STEP, env); return Math.abs(s.bounceX); };
  const still = hit(null, 1), down = hit({ wind: w }, 1), into = hit({ wind: w }, -1);
  assert.ok(down > still + 3 && into < still - 3 && down < still + 14, `${into} ${still} ${down}`);
  const gusty = new ValleyWind(CONDITIONS.midday.wind, 5);
  assert.equal(hit({ wind: gusty }, 1), hit({ wind: gusty }, 1), 'the forecast and the flight feel the same air');
});

test('the middle of the bat is quiet, the toe stings and an edge twists it', () => {
  const f = (along: number, across: number): { sting: number; vibration: number; twist: number } => batFeel(along, across, 9, { sting: 0, vibration: 0, twist: 0 });
  assert.ok(f(0.56, 0).sting < 0.35 && f(0.71, 0).sting > f(0.56, 0).sting + 0.3 && f(0.35, 0).sting > f(0.56, 0).sting);
  assert.ok(f(0.71, 0).vibration > 10 * f(0.56, 0).vibration + 1);
  assert.ok(f(0.56, 0.04).twist > 100 && f(0.56, -0.04).twist < -100 && f(0.56, 0).twist === 0);
});

test('a dead bat keeps the ball down, whatever over-spin it brings', () => {
  for (const [x, v] of [[6, 37], [7, 33], [5.5, 24], [4.2, 23]] as const) for (const kind of ['defence', 'backdefence'] as const) for (const dt of [-0.02, 0, 0.02]) {
    const r = play([x, -0.1], v, { kind, aim: 0, power: 0.4, loft: 0 }, dt);
    // forward, the hands are ahead of the blade: the slower the ball the more so, and it goes down at his feet
    assert.ok(r.hit && r.elev < 0 && r.elev > (kind === 'defence' ? -85 : -45), `${kind} to ${v} m/s: ${r.elev.toFixed(0)} degrees`);
    assert.ok(r.kmh < 25, `${r.kmh}`);
  }
});

test('pads swallow nearly all of a fast ball', () => {
  const pad = makeCapsule(0.09); Object.assign(pad, { bz: 0.7 });
  launchBall(s, [-0.2, 0, 0.35], [-36, 0, 0]);
  assert.ok(collideCapsule(s, 0.3, 0, 0.35, pad) >= 0 && s.vx > 0);
  assert.ok(energy(s) < 0.07 * 0.5 * 36 * 36, `${energy(s)}`);
});

test('a ball hops over the rope and is stopped or thrown up by a cushion, never over the fence; the pickets give a little back', () => {
  const rise = (v: number, cushion: boolean): number => { launchBall(s, [0, 0, R], [v, 0, 0]); collideRope(s, 1, 0, cushion); return (s.vz * s.vz) / (2 * 9.81); };
  rise(4, true); assert.ok(s.vx <= 0 && s.vz < 1, `stopped by the foam: ${s.vx} ${s.vz}`);
  for (const v of [3, 6, 10, 16, 24, 32]) {
    const bare = rise(v, false); assert.ok(bare > 0.03 && bare < 0.4 && s.vx > 0.5 * v && s.vx < 0.85 * v, `${v} m/s over the rope: ${bare.toFixed(2)} m`);
    const foam = rise(v, true); if (v > CUSHION.over) assert.ok(foam > CUSHION.height - 0.02 && foam < FENCE.height, `${v} m/s over a cushion: ${foam.toFixed(2)} m`);
  }
  for (const cushion of [false, true]) { launchBall(s, [0, 0, (cushion ? CUSHION : ROPE).height + R + 0.01], [20, 0, 0]); assert.equal(collideRope(s, 1, 0, cushion), 0); assert.equal(s.vx, 20); }
  // behind the bowler's arm there are cushions, between the runs there is none
  assert.ok(cushioned(0) && cushioned(Math.PI) && !cushioned(0.4) && !cushioned(-2));
  launchBall(s, [0, 0, 0.5], [18, 0, 0]);
  assert.equal(collideFence(s, 1, 0), 18);
  assert.ok(s.vx < -3 && s.vx > -9, `${s.vx}`);
  launchBall(s, [0, 0, FENCE.height + 0.2], [18, 0, 0]); assert.equal(collideFence(s, 1, 0), 0);
});

/** Bowls a set of stumps down: whether the stump stayed in its hole, how far it leans (degrees) and where it ended. */
function bowled(kmh: number, z: number, soil: number, seed: number): { rooted: boolean; lean: number; back: number; turned: number } {
  const w = new Wicket(0, seed); w.soil = soil;
  launchBall(s, [1, 0, z], [-kmh / KMH, 0, 0]);
  let i = -1;
  while (i < 0) { const x = s.x, y = s.y, h = s.z; s.x += s.vx * STEP; i = collideStumps(s, x, y, h, 0); }
  const v: Vec3 = [s.vx, s.vy, s.vz]; deflectOffStump(s, i); w.strike(i, s.z, s.vx - v[0], s.vy - v[1], s.vz - v[2]);
  const b = w.stumps[i]; let turned = 0;
  for (let k = 0; k < 960 * 8 && !w.resting; k++) { w.step(STEP); if (!b.rooted) turned += Math.hypot(b.w[0], b.w[1]) * STEP; }
  assert.ok(w.resting && w.broken && w.bails.every((o) => o.p[2] < 0.1), 'all still in the end, bails on the ground');
  return { rooted: b.rooted, lean: Math.acos(Math.min(1, 1 - 2 * (b.q[0] * b.q[0] + b.q[1] * b.q[1]))) / (Math.PI / 180), back: -b.p[0], turned };
}

test('stumps: a slow ball leaves one leaning, a fast one sends it cartwheeling, and firm soil holds better', () => {
  const PITCH_TOP = PITCH.stumpH * 0.7;
  for (let seed = 1; seed < 8; seed++) {
    const slow = bowled(45, 0.4, 0.6, seed), fast = bowled(145, PITCH_TOP, 0.6, seed);
    assert.ok(slow.rooted && slow.lean < 20, `slow: ${JSON.stringify(slow)}`);
    assert.ok(!fast.rooted && fast.back > 2.5 && fast.turned > Math.PI, `fast: ${JSON.stringify(fast)}`);
  }
  let loose = 0, firm = 0;
  for (let seed = 1; seed < 30; seed++) { if (!bowled(75, 0.42, 0.1, seed).rooted) loose++; if (!bowled(75, 0.42, 1, seed).rooted) firm++; }
  assert.ok(loose > firm + 5, `${loose} out of loose soil, ${firm} out of firm`);
});

test('a step leaves almost nothing for the collector, in wind too', () => {
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void, p = new PitchSurface('worn', CONDITIONS.overcast, 3);
  const run = (): void => { for (let k = 0; k < 40; k++) { launchBall(s, [18.6, -0.3, 2.1], [-37, 0.2, -1], [0, 120, 0], 0.3); for (let i = 0; i < 960; i++) stepBall(s, STEP, p); } };
  for (let i = 0; i < 6; i++) run();
  let best = Infinity;
  for (let i = 0; i < 3; i++) { gc(); const m = process.memoryUsage().heapUsed; run(); best = Math.min(best, (process.memoryUsage().heapUsed - m) / 38400); }
  // no objects: only numbers the engine boxes on their way through a call
  assert.ok(best < 120, `${best} bytes a step`);
});

test('spin fades in the air: hardly on the way to the bat, by about a tenth in a skier', () => {
  const s = createBall();
  launchBall(s, [18.6, 0, 2.1], [-38, 0, -2], [0, 130, 0]);
  while (s.x > 8) stepBall(s, STEP);
  assert.ok(s.wy > 128 && s.wy < 130, `${s.wy}`);
  launchBall(s, [0, 0, 1], [18, 0, 27], [0, -160, 0]);
  let left = 1; while (s.bounces === 0) { left = -s.wy / 160; stepBall(s, STEP); }
  assert.ok(left > 0.86 && left < 0.95, `${left}`);
});

test('a throw leaves the hand with backspin, and still goes where it is meant to', () => {
  for (const [d, speed] of [[8, 14], [20, 24], [35, 28], [55, 32], [70, 34]]) {
    const v: Vec3 = [0, 0, 0], t = solveThrow([0, 0, 1.9], [d * 0.8, d * 0.6, 1], speed, v), w = throwSpin(speed) / Math.hypot(v[0], v[1]), s = createBall();
    launchBall(s, [0, 0, 1.9], v, [v[1] * w, -v[0] * w, 0]);
    while (Math.hypot(s.x, s.y) < d && s.t < 6) stepBall(s, STEP);
    assert.equal(s.bounces, 0); assert.ok(Math.abs(s.z - 1) < 0.3 && Math.abs(s.t - t) < 0.03, `${d} m: height ${s.z}, ${s.t} s for ${t}`);
  }
});
