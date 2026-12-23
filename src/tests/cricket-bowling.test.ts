// Release accuracy for every delivery, both arms and both sides of the wicket; swing, turn, dip and bounce; rhythm, no-balls, fatigue.
import test from 'node:test';
import assert from 'node:assert/strict';
import { KMH, PITCH, STEP, createBall, speedOf, stepBall } from '../physics/cricket-ball.ts';
import type { BallState } from '../physics/cricket-ball.ts';
import {
  BallTrack, DELIVERIES, OVERSTEP, REPERTOIRE, buildDelivery, fresh, gradeRelease, isWide, launchDelivery, lengthZone, lineZone, paceBowler, planRunUp, releaseY, rest, spinBowler, tire, tiredness,
} from '../physics/cricket-bowling.ts';
import type { BowlerProfile, BowlingContext, Delivery, DeliveryKind, DeliveryPlan, Rhythm } from '../physics/cricket-bowling.ts';
import { agedBall, newBall } from '../physics/ball-condition.ts';
import { CONDITIONS } from '../physics/conditions.ts';
import { PitchSurface } from '../physics/pitch-surface.ts';
import { mulberry32 } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';

const ON_BEAT: Rhythm = { gather: 0, release: 0 };
const ctx = (o: Partial<BowlingContext> = {}): BowlingContext => ({ ball: newBall('red'), conditions: CONDITIONS.midday, batter: 'right', rng: mulberry32(5), scatter: 0, ...o });
const plan = (kind: DeliveryKind, o: Partial<DeliveryPlan> = {}): DeliveryPlan => ({ kind, side: 'over', x: DELIVERIES[kind].length, y: -0.15, seam: 0, effort: 1, ...o });

interface Flight { s: BallState; bounce: Vec3; at: Vec3; before: Vec3; after: Vec3; lateralAir: number }
/** Flies a delivery to the stumps, noting where it pitched and how it changed there. */
function fly(d: Delivery, pitch: PitchSurface | null = null, endX = 0): Flight {
  const s = launchDelivery(createBall(), d), before: Vec3 = [0, 0, 0], after: Vec3 = [0, 0, 0], bounce: Vec3 = [NaN, NaN, NaN];
  const az = Math.atan2(d.velocity[1], -d.velocity[0]), x0 = s.x, y0 = s.y;
  while (s.x > endX && s.t < 3) {
    const v: Vec3 = [s.vx, s.vy, s.vz], b = s.bounces;
    stepBall(s, STEP, pitch);
    if (b === 0 && s.bounces === 1) { before.splice(0, 3, ...v); after.splice(0, 3, s.vx, s.vy, s.vz); bounce.splice(0, 3, s.bounceX, s.bounceY, s.bounceT); }
  }
  return { s, bounce, at: [s.x, s.y, s.z], before, after, lateralAir: bounce[1] - (y0 + Math.tan(az) * (x0 - bounce[0])) };
}

const bowlers: [string, BowlerProfile][] = [
  ['right fast', paceBowler({ pace: 145 })], ['left fast', paceBowler({ arm: 'left', pace: 141 })],
  ['off-spinner', spinBowler('finger')], ['slow left-armer', spinBowler('finger', { arm: 'left' })], ['leg-spinner', spinBowler('wrist')], ['left wrist-spinner', spinBowler('wrist', { arm: 'left' })],
];

test('with no scatter every delivery pitches within 5 cm of the reticle: pace, spin, yorker, bouncer, over and round', () => {
  let n = 0;
  for (const [name, b] of bowlers) for (const side of ['over', 'round'] as const) for (const kind of b.repertoire) for (const batter of ['right', 'left'] as const) {
    for (const [x, y] of [[DELIVERIES[kind].length, -0.2], [DELIVERIES[kind].length + 0.8, 0.12]]) {
      const d = buildDelivery(b, plan(kind, { side, x, y }), ON_BEAT, ctx({ batter }));
      const f = fly(d);
      assert.ok(Math.hypot(f.bounce[0] - x, f.bounce[1] - y) < 0.05, `${name} ${side} ${kind} to ${batter}: pitched ${f.bounce[0].toFixed(2)},${f.bounce[1].toFixed(2)} for ${x},${y}`);
      n++;
    }
  }
  assert.ok(n > 150);
});

test('yorkers arrive at the toes and bouncers at the chest or head', () => {
  const b = paceBowler({ pace: 146 }), pitch = new PitchSurface('true', CONDITIONS.midday, 2);
  const yorker = fly(buildDelivery(b, plan('yorker'), ON_BEAT, ctx()), pitch, 1.3);
  const bouncer = fly(buildDelivery(b, plan('bouncer'), ON_BEAT, ctx()), pitch, 1.0);
  const good = fly(buildDelivery(b, plan('seam', { x: 6.6 }), ON_BEAT, ctx()), pitch, 0);
  assert.ok(yorker.at[2] < 0.12, `yorker at ${yorker.at[2]}`);
  assert.ok(bouncer.at[2] > 1.3 && bouncer.at[2] < 2.1, `bouncer at ${bouncer.at[2]}`);
  assert.ok(good.at[2] > 0.5 && good.at[2] < 1.05, `good length passes the stumps at ${good.at[2]}`);
});

test('outswingers leave and inswingers come in, for right- and left-handers', () => {
  const b = paceBowler({ pace: 134, movement: 0.9 });
  for (const batter of ['right', 'left'] as const) {
    const off = batter === 'right' ? -1 : 1;
    const out = fly(buildDelivery(b, plan('outswinger'), ON_BEAT, ctx({ batter }))), inn = fly(buildDelivery(b, plan('inswinger'), ON_BEAT, ctx({ batter }))), straight = fly(buildDelivery(b, plan('seam'), ON_BEAT, ctx({ batter })));
    assert.ok((out.lateralAir - straight.lateralAir) * off > 0.12, `${batter}: out ${out.lateralAir}`);
    assert.ok((inn.lateralAir - straight.lateralAir) * off < -0.12, `${batter}: in ${inn.lateralAir}`);
  }
});

test('reverse swing is a weapon only with an old ball bowled fast', () => {
  const b = paceBowler({ pace: 147, movement: 0.95 });
  const old = fly(buildDelivery(b, plan('reverse'), ON_BEAT, ctx({ ball: agedBall('red', 42) }))), young = fly(buildDelivery(b, plan('reverse'), ON_BEAT, ctx()));
  const straight = fly(buildDelivery(b, plan('seam'), ON_BEAT, ctx({ ball: agedBall('red', 42) })));
  assert.ok(old.lateralAir - straight.lateralAir > 0.15, `tails in to a right-hander: ${old.lateralAir - straight.lateralAir}`);
  assert.ok(Math.abs(young.lateralAir - straight.lateralAir) < 0.12, `new ball: ${young.lateralAir - straight.lateralAir}`);
});

test('spin: off-break and googly turn in, leg-break and doosra turn away, left-armers mirror them', () => {
  const dry = new PitchSurface('dry', CONDITIONS.midday, 4);
  const turn = (b: BowlerProfile, k: DeliveryKind): number => { const f = fly(buildDelivery(b, plan(k), ON_BEAT, ctx()), dry); return (Math.atan2(f.after[1], -f.after[0]) - Math.atan2(f.before[1], -f.before[0])) * 180 / Math.PI; };
  const [, , [, off], [, sla], [, leg], [, chinaman]] = bowlers;
  assert.ok(turn(off, 'offbreak') > 2.5, `off-break ${turn(off, 'offbreak')}`);
  assert.ok(turn(off, 'doosra') < -1.2, `doosra ${turn(off, 'doosra')}`);
  assert.ok(turn(leg, 'legbreak') < -3, `leg-break ${turn(leg, 'legbreak')}`);
  assert.ok(turn(leg, 'googly') > 2, `googly ${turn(leg, 'googly')}`);
  assert.ok(turn(sla, 'offbreak') < -2.5 && turn(chinaman, 'legbreak') > 3);
  assert.ok(Math.abs(turn(off, 'armball')) < 1.6 && Math.abs(turn(leg, 'slider')) < 1.8, `${turn(off, 'armball')} ${turn(leg, 'slider')}`);
  assert.ok(turn(leg, 'legbreak') > -12, 'nobody turns it at right angles');
});

test('the top-spinner kicks and the flipper hurries through low', () => {
  const b = spinBowler('wrist'), at = (k: DeliveryKind): Flight => fly(buildDelivery(b, plan(k, { x: 4.3 }), ON_BEAT, ctx()), null, 0.6);
  const top = at('topspinner'), stock = at('legbreak'), flip = at('flipper');
  assert.ok(top.at[2] > flip.at[2] + 0.08, `top-spinner ${top.at[2]} flipper ${flip.at[2]}`);
  assert.ok(flip.s.t < stock.s.t - 0.05, 'quicker to the bat');
  assert.ok(top.at[2] > stock.at[2] - 0.02);
});

test('cutters move the way they are cut; the slower ball is a fifth slower', () => {
  const b = paceBowler({ pace: 140 }), off = buildDelivery(b, plan('offcutter'), ON_BEAT, ctx()), leg = buildDelivery(b, plan('legcutter'), ON_BEAT, ctx()), slow = buildDelivery(b, plan('slower'), ON_BEAT, ctx());
  assert.ok(off.seamDev > 0.2 && leg.seamDev < -0.2);
  const stock = buildDelivery(b, plan('seam'), ON_BEAT, ctx());
  assert.ok(slow.kmh < stock.kmh * 0.82 && slow.kmh > stock.kmh * 0.7, `${slow.kmh} vs ${stock.kmh}`);
});

test('over and round the wicket come from opposite sides', () => {
  assert.ok(releaseY('right', 'over') < 0 && releaseY('right', 'round') > 0 && releaseY('left', 'over') > 0 && releaseY('left', 'round') < 0);
  for (const [, b] of bowlers) for (const side of ['over', 'round'] as const) {
    const r = planRunUp(b, side);
    assert.ok(Math.abs(r.release[1]) < PITCH.returnCrease && r.release[0] < PITCH.length - PITCH.popping + 0.05 && r.release[0] > 17.5);
    assert.ok(r.tGather < r.tBackFoot && r.tBackFoot < r.tFrontFoot && r.tFrontFoot < r.tRelease && r.tRelease < r.tEnd);
  }
});

test('the rhythm meter: on the beat is perfect, too late is a no-ball', () => {
  assert.equal(gradeRelease(ON_BEAT), 'perfect');
  assert.equal(gradeRelease({ gather: 0.2, release: 0.12 }), 'good');
  assert.equal(gradeRelease({ gather: 0.5, release: -0.4 }), 'fair');
  assert.equal(gradeRelease({ gather: 0.8, release: -0.8 }), 'loose');
  assert.equal(gradeRelease({ gather: 0, release: OVERSTEP + 0.01 }), 'noball');
  assert.ok(buildDelivery(paceBowler(), plan('seam'), { gather: 0, release: 0.8 }, ctx()).noBall);
  assert.ok(!buildDelivery(paceBowler(), plan('seam'), { gather: 0, release: -0.8 }, ctx()).noBall, 'early is loose, not illegal');
});

test('a loose release scatters the ball; skill keeps it tight', () => {
  const spread = (b: BowlerProfile, r: Rhythm): number => {
    const c = ctx({ rng: mulberry32(11), scatter: 1 });
    let s = 0;
    for (let i = 0; i < 150; i++) { const d = buildDelivery(b, plan('seam'), r, c); s += Math.hypot((d.x - d.aimX) * 0.3, d.y - d.aimY); }
    return s / 150;
  };
  const good = paceBowler({ accuracy: 0.92 }), raw = paceBowler({ accuracy: 0.5 });
  assert.ok(spread(good, { gather: 0.6, release: -0.5 }) > spread(good, ON_BEAT) * 2);
  assert.ok(spread(raw, ON_BEAT) > spread(good, ON_BEAT) * 1.4);
  assert.ok(spread(good, ON_BEAT) < 0.12, `${spread(good, ON_BEAT)}`);
});

test('fatigue: long spells and full effort cost pace and control, rest brings them back', () => {
  const b = paceBowler({ pace: 142, stamina: 0.6 }), f = fresh();
  const before = buildDelivery(b, plan('seam'), ON_BEAT, ctx({ fatigue: f })).kmh;
  for (let i = 0; i < 54; i++) tire(f, b, 1.05);
  assert.ok(tiredness(f) > 0.5, `${f.energy}`);
  assert.ok(buildDelivery(b, plan('seam'), ON_BEAT, ctx({ fatigue: f })).kmh < before - 5);
  rest(f, b, 14);
  assert.ok(tiredness(f) < 0.25);
  const s = fresh(), spinner = spinBowler('finger');
  for (let i = 0; i < 54; i++) tire(s, spinner, 1);
  assert.ok(tiredness(s) < 0.2, 'a spinner can wheel away all day');
});

test('speeds are what they say on the gun', () => {
  const b = paceBowler({ pace: 150 }), d = buildDelivery(b, plan('seam'), ON_BEAT, ctx()), s = launchDelivery(createBall(), d);
  assert.ok(Math.abs(speedOf(s) * KMH - d.kmh) < 0.01 && d.kmh > 146 && d.kmh < 156);
});

test('length, line and wides', () => {
  assert.equal(lengthZone(1.2, 'pace'), 'yorker'); assert.equal(lengthZone(6.5, 'pace'), 'good'); assert.equal(lengthZone(11, 'pace'), 'bouncer');
  assert.equal(lengthZone(4, 'finger'), 'good'); assert.equal(lengthZone(8, 'wrist'), 'short');
  assert.equal(lineZone(-0.3, 'right'), 'outside-off'); assert.equal(lineZone(-0.3, 'left'), 'down-leg'); assert.equal(lineZone(0, 'right'), 'middle');
  assert.ok(isWide(-1.0, 0.5, 'right', true) && isWide(0.5, 0.5, 'right', true) && !isWide(0.5, 0.5, 'right', false) && !isWide(-0.6, 0.5, 'right', true));
  assert.ok(isWide(0, 2.3, 'right', true), 'over head height');
  assert.ok(!isWide(-1.0, 0.5, 'right', true, -0.4), 'the batter moved across');
});

test('the track follows the ball and answers questions about it', () => {
  const d = buildDelivery(paceBowler(), plan('outswinger'), ON_BEAT, ctx()), pitch = new PitchSurface('green', CONDITIONS.overcast, 9);
  const s = launchDelivery(createBall(), d), track = new BallTrack().trace(s, pitch), p: Vec3 = [0, 0, 0], v: Vec3 = [0, 0, 0];
  assert.ok(Math.abs(track.bounceX - d.x) < 0.05);
  while (s.x > 0.5) {
    stepBall(s, STEP, pitch);
    track.at(s.t, p);
    assert.ok(Math.hypot(p[0] - s.x, p[1] - s.y, p[2] - s.z) < 0.02, `at ${s.t}`);
  }
  assert.ok(Math.abs(track.timeAtX(0.5) - s.t) < 0.003);
  track.velocityAt(0.1, v);
  assert.ok(Math.abs(Math.hypot(...v) * KMH - d.kmh) < 5);
  assert.ok(Number.isNaN(track.timeAtX(30)));
});

test('every bowler can bowl everything on his card', () => {
  for (const [style, list] of Object.entries(REPERTOIRE)) for (const k of list) assert.ok(DELIVERIES[k].styles.includes(style as 'pace'), `${style} ${k}`);
  const all = new Set(Object.values(REPERTOIRE).flat());
  assert.equal(all.size, Object.keys(DELIVERIES).length);
});
