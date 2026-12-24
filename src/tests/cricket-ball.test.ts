// Ball flight, pitch contact, bat, pad and stump collisions, reverse swing, pitch wear and ball tracking.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import {
  AIR, BALL, G, KMH, PITCH, STEP, SURFACE, capsuleToi, collideBat, collideCapsule, collideStumps, createBall, copyBall, deflectOffStump, launchBall,
  makeCapsule, makePose, makeRelease, projectToStumps, solveRelease, speedOf, stepBall, wicketCall,
} from '../physics/cricket-ball.ts';
import type { BallState, Projection } from '../physics/cricket-ball.ts';
import { dragCoefficient } from '../physics/aero.ts';
import { agedBall, conventionalStrength, newBall, reverseStrength, wearBall } from '../physics/ball-condition.ts';
import { PitchSurface } from '../physics/pitch-surface.ts';
import { CONDITIONS } from '../physics/conditions.ts';
import { batFromAxis } from '../physics/cricket-swing.ts';
import type { StrokeKind } from '../physics/cricket-swing.ts';
import { STROKES } from '../physics/cricket-swing.ts';
import type { Vec3 } from '../core/math.ts';
import { flyToGround, launch, play } from './helpers.ts';

test('slow lob matches the drag-free range and time of flight', () => {
  const v0 = 3, el = Math.PI / 4, z0 = 1;
  const s = flyToGround(launch([0, 0, z0 + BALL.radius], [v0 * Math.cos(el), 0, v0 * Math.sin(el)]));
  const vz = v0 * Math.sin(el), T = (vz + Math.sqrt(vz * vz + 2 * G * z0)) / G, X = v0 * Math.cos(el) * T;
  assert.ok(Math.abs(s.bounceT - T) / T < 0.01, `T ${s.bounceT} vs ${T}`);
  assert.ok(Math.abs(s.bounceX - X) / X < 0.015, `X ${s.bounceX} vs ${X}`);
});

test('drag shortens a fast delivery by a plausible amount', () => {
  const v0 = 38, z0 = 2.1, s = launch([0, 0, z0 + BALL.radius], [v0, 0, 0]);
  let vx = v0;
  while (!stepBall(s, STEP)) vx = s.vx;
  const X = v0 * Math.sqrt((2 * z0) / G);
  assert.ok(s.bounceX < X && s.bounceX > X * 0.9, `range ${s.bounceX.toFixed(2)} vs drag-free ${X.toFixed(2)}`);
  const k = (0.5 * AIR.rho * dragCoefficient(36) * BALL.area) / BALL.mass;      // dv/dx = -k v
  assert.ok(Math.abs(vx - v0 * Math.exp(-k * s.bounceX)) < 0.15, `vx ${vx}`);
});

test('a vertical drop rebounds with the strip restitution and never gains energy', () => {
  const s = launch([4, 0, 2], [0, 0, 0]);
  while (!stepBall(s, STEP)) { /* fall */ }
  const vin = s.ground.vn, drop = Math.sqrt(2 * G * (2 - BALL.radius));
  assert.ok(vin < drop && vin > drop * 0.96, `lands at ${vin}`);
  assert.ok(Math.abs(s.vz / vin - SURFACE.pitch.e) < 0.03, `e ${s.vz / vin}`);
  const b = launch([6, 0, 0.4], [-30, 0, -6], [0, -60, 0]), I = 0.4 * BALL.radius ** 2;
  const E = (q: BallState): number => 0.5 * (q.vx ** 2 + q.vy ** 2 + q.vz ** 2) + 0.5 * I * (q.wx ** 2 + q.wy ** 2 + q.wz ** 2) + G * q.z;
  const e0 = E(b);
  while (!stepBall(b, STEP)) { /* fly */ }
  assert.ok(E(b) <= e0 + 1e-6, `energy ${e0} -> ${E(b)}`);
  assert.ok(b.vz > 0 && b.vx < 0);
});

const drift = (seam: number, kmh: number, set: (s: BallState) => void = () => {}): number => {
  const s = launch([18.5, 0, 2], [-kmh / KMH, 0, 0.5], [0, 0, 0], seam);
  set(s);
  while (s.x > 2 && !stepBall(s, STEP)) { /* fly */ }
  return s.y;
};

test('swing: the seam angle sets which way the ball moves in the air', () => {
  const out = drift(0.35, 130), inn = drift(-0.35, 130);
  assert.ok(Math.abs(drift(0, 130)) < 1e-9);
  assert.ok(out > 0.05 && inn < -0.05, `${out} ${inn}`);
  assert.ok(Math.abs(out + inn) < 1e-6, 'symmetric');
  assert.ok(Math.abs(drift(0.35, 42)) < 0.02, 'too slow to swing');
});

test('reverse swing: old ball, 132 km/h or more, towards the shiny side', () => {
  const old = agedBall('red', 38), fast = 142;
  const bowl = (c: ReturnType<typeof newBall>, kmh: number): number => drift(0.3, kmh, (s) => { s.conv = conventionalStrength(c); s.rev = reverseStrength(c, kmh); s.shiny = -1; });
  assert.ok(bowl(newBall('red'), 128) > 0.1, 'a new ball follows the seam (+y)');
  assert.ok(bowl(old, fast) < -0.12, `an old ball at pace goes towards the shiny side (-y): ${bowl(old, fast)}`);
  assert.equal(reverseStrength(old, 131), 0);
  assert.equal(reverseStrength(agedBall('red', 24), fast), 0);
  assert.ok(reverseStrength(agedBall('red', 26), 133) > 0.3);
  assert.ok(bowl(old, 120) >= 0, 'too slow: whatever is left is conventional');
  // the polish decides, not the seam alone
  const flipped = drift(-0.3, fast, (s) => { s.conv = conventionalStrength(old); s.rev = reverseStrength(old, fast); s.shiny = 1; });
  assert.ok(flipped > 0.12, `mirror image: ${flipped}`);
});

test('late swing keeps the ball straighter for longer and moves it more at the end', () => {
  const path = (late: number): [number, number] => {
    const s = launch([18.5, 0, 2], [-37, 0, 0.4], [0, 0, 0], 0.35);
    s.late = late;
    let mid = 0;
    while (s.x > 3 && !stepBall(s, STEP)) if (s.x > 11) mid = s.y;
    return [mid, s.y];
  };
  const a = path(0), b = path(1);
  assert.ok(b[0] < a[0] * 0.8, `half way ${b[0]} vs ${a[0]}`);
  assert.ok(b[1] - b[0] > a[1] - a[0], 'more of the movement comes late');
});

test('a ball ages: the shine goes, one side scuffs and conventional swing fades', () => {
  const c = newBall('red');
  const s0 = conventionalStrength(c);
  for (let i = 0; i < 180; i++) wearBall(c);
  assert.ok(Math.abs(c.overs - 30) < 1e-6);
  assert.ok(c.rough > 0.5 && c.gloss < 0.9 && c.gloss > 0.4);
  assert.ok(conventionalStrength(c) < s0 * 0.85 && conventionalStrength(agedBall('red', 60)) < s0 * 0.6, 'slowly: it still swings a little at 60 overs');
  assert.ok(conventionalStrength(agedBall('white', 15)) < conventionalStrength(agedBall('red', 15)), 'the white ball stops swinging sooner');
});

test('release solver lands the ball on the chosen spot', () => {
  const v: Vec3 = [0, 0, 0], p: Vec3 = [18.4, -0.3, 2.15];
  for (const [tx, ty, spd] of [[6.4, -0.2, 38], [1.0, 0, 40], [10.5, 0.1, 39], [3.5, 0.15, 23]]) {
    assert.ok(Number.isFinite(solveRelease(makeRelease(p, spd), tx, ty, v)));
    const s = flyToGround(launch(p, v));
    assert.ok(Math.hypot(s.bounceX - tx, s.bounceY - ty) < 0.02, `${s.bounceX},${s.bounceY} vs ${tx},${ty}`);
    assert.ok(Math.abs(Math.hypot(v[0], v[1], v[2]) - spd) < 1e-6);
  }
});

for (const kmh of [150, 160]) {
  test(`a ${kmh} km/h ball cannot tunnel through a still bat`, () => {
    const v = kmh / KMH, bat = makePose();
    batFromAxis([1, 0, 0.85], [0, 0, -1], [1, 0, 0], bat);
    for (const h of [STEP, 1 / 240, 1 / 60]) for (const [y, z] of [[0, 0.4], [0.03, 0.2], [-0.04, 0.6]]) {
      const s = launch([4, y, z], [-v, 0, 0]);
      let hit = false;
      while (s.t < 0.3 && !hit) {
        const x0 = s.x, y0 = s.y, z0 = s.z;
        s.vz = 0; s.x += s.vx * h; s.t += h;          // straight line: isolates the collision test
        hit = collideBat(s, x0, y0, z0, bat, bat, h);
      }
      assert.ok(hit, `missed the bat at h=${h} y=${y} z=${z}`);
      assert.ok(s.vx > -0.1 * v, `still travelling at ${s.vx}`);
      assert.ok(s.x > 1.0, 'stopped at the face, not behind it');
      assert.equal(s.contact.face, 1);
    }
  });

  test(`a ${kmh} km/h ball cannot tunnel through the stumps; it passes over the bails`, () => {
    const v = kmh / KMH;
    const run = (y: number, z: number, h: number): [number, BallState] => {
      const s = launch([2, y, z], [-v, 0, 0]);
      let hit = -1;
      while (s.x > -1 && hit < 0) { const x0 = s.x, y0 = s.y, z0 = s.z; s.x += s.vx * h; hit = collideStumps(s, x0, y0, z0, 0); }
      return [hit, s];
    };
    for (const h of [STEP, 1 / 240, 1 / 60]) {
      for (const [y, idx] of [[-PITCH.stumpGap, 0], [0, 1], [PITCH.stumpGap, 2]]) {
        const [hit, s] = run(y, 0.3, h);
        assert.equal(hit, idx);
        assert.ok(s.x > -0.06, 'stopped at the stump');
        deflectOffStump(s, hit);
        assert.ok(Math.hypot(s.vx, s.vy) < v, 'the stump takes some of the pace');
      }
      assert.ok(run(0.05, 0.3, h)[0] > 0, 'between two stumps it hits one of them');
      assert.equal(run(0, PITCH.bailZ + 0.06, h)[0], -1);
      assert.equal(run(0.2, 0.3, h)[0], -1);
      assert.ok(run(0, PITCH.bailZ + 0.01, h)[0] >= 0, 'a graze of the bails is enough');
    }
  });

  test(`a ${kmh} km/h ball cannot tunnel through a pad and drops dead off it`, () => {
    const v = kmh / KMH, pad = makeCapsule(0.09);
    Object.assign(pad, { ax: 1.5, ay: 0, az: 0.08, bx: 1.35, by: 0.02, bz: 0.62 });
    for (const h of [STEP, 1 / 240, 1 / 60]) for (const [y, z] of [[0, 0.3], [0.08, 0.2], [-0.07, 0.5], [0.02, 0.09]]) {
      const s = launch([4, y, z], [-v, 0, 0]);
      let t = -1;
      while (s.x > -1 && t < 0) { const x0 = s.x, y0 = s.y, z0 = s.z; s.x += s.vx * h; t = collideCapsule(s, x0, y0, z0, pad); }
      assert.ok(t >= 0, `through the pad at h=${h} y=${y} z=${z}`);
      assert.ok(s.x > 1.35 && speedOf(s) < v * 0.75, `x ${s.x} v ${speedOf(s)}`);
    }
    const wide = launch([4, 0.3, 0.3], [-v, 0, 0]);
    wide.x = -1;
    assert.equal(collideCapsule(wide, 4, 0.3, 0.3, pad), -1);
  });
}

test('capsule time of impact agrees with a fine march', () => {
  const c = makeCapsule(0.07);
  Object.assign(c, { ax: 0.1, ay: -0.2, az: 0.3, bx: -0.15, by: 0.25, bz: 0.9 });
  const d2 = (x: number, y: number, z: number): number => {
    const bx = c.bx - c.ax, by = c.by - c.ay, bz = c.bz - c.az, u = Math.max(0, Math.min(1, ((x - c.ax) * bx + (y - c.ay) * by + (z - c.az) * bz) / (bx * bx + by * by + bz * bz)));
    return Math.hypot(x - c.ax - bx * u, y - c.ay - by * u, z - c.az - bz * u);
  };
  for (let i = 0; i < 60; i++) {
    const a = i * 1.7, p: Vec3 = [Math.cos(a) * 1.2, Math.sin(a) * 1.2, 0.2 + (i % 7) * 0.15], d: Vec3 = [-p[0] * 1.8, -p[1] * 1.8, 0.05 * (i % 5)];
    const t = capsuleToi(p[0], p[1], p[2], d[0], d[1], d[2], c, 0.036);
    let m = -1;
    for (let k = 0; k <= 4000 && m < 0; k++) if (d2(p[0] + d[0] * k / 4000, p[1] + d[1] * k / 4000, p[2] + d[2] * k / 4000) <= c.r + 0.036) m = k / 4000;
    assert.ok(m < 0 ? t < 0 : Math.abs(t - m) < 1e-3, `case ${i}: ${t} vs ${m}`);
  }
});

test('edges: the ball leaves along the line from the corner of the bat', () => {
  const bat = makePose(), v = 38;
  batFromAxis([1, 0, 0.85], [0, 0, -1], [1, 0, 0], bat);
  const at = (y: number): BallState => {
    const s = launch([4, y, 0.3], [-v, 0, 0]);
    for (let i = 0; i < 200; i++) { const x0 = s.x; s.vz = 0; s.x += s.vx * STEP; if (collideBat(s, x0, y, 0.3, bat, bat, STEP)) break; }
    return s;
  };
  const middle = at(0), thick = at(0.062), thin = at(0.0888), missed = at(0.095);
  assert.equal(middle.contact.face, 1);
  assert.ok(thick.vy > 5, `a thick edge is sent wide: ${thick.vy}`);
  assert.equal(thin.contact.face, 2);
  assert.ok(thin.vx < -25 && thin.vy > 1 && thin.vy < 16, `a thin edge carries through to the keeper: ${thin.vx}, ${thin.vy}`);
  // the bat turns in his hands and lets it by: nearly all of its pace, and less turned than a rigid corner would send it
  const nick = at(0.0875), turned = Math.atan2(nick.vy, -nick.vx) * 180 / Math.PI;
  assert.ok(turned > 8 && turned < 26 && Math.hypot(nick.vx, nick.vy) > 0.75 * v, `an edge that carries to slip: ${turned.toFixed(0)} degrees at ${Math.hypot(nick.vx, nick.vy).toFixed(0)} m/s`);
  assert.equal(missed.hitBat, false);
});

// ---------------------------------------------------------------------------------------------------------------------

test('a well-timed straight drive goes back past the bowler off the middle', () => {
  const r = play([6, -0.1], 37, { kind: 'drive', aim: 0, power: 0.8, loft: 0 });
  assert.ok(r.hit && r.face === 1, JSON.stringify(r));
  assert.ok(Math.abs(r.ang) < 6 && r.kmh > 100, `${r.ang} ${r.kmh}`);
  assert.equal(r.name, 'straight-drive');
});

test('a cover drive goes through the off side; a forward defence is soft', () => {
  const c = play([5.5, -0.4], 37, { kind: 'coverdrive', aim: 50, power: 0.8, loft: 0 });
  assert.ok(c.hit && c.ang > 40 && c.ang < 60, `${c.ang}`);
  assert.equal(c.name, 'cover-drive');
  const d = play([6, -0.1], 37, { kind: 'defence', aim: 0, power: 0.2, loft: 0 });
  assert.ok(d.hit && d.kmh < 40, `${d.kmh}`);
  assert.equal(d.name, 'forward-defence');
});

test('every stroke, well timed, sends the ball where it was aimed and names itself', () => {
  const balls: Record<string, [[number, number], number, string]> = {
    defence: [[6, -0.1], 37, 'forward-defence'], backdefence: [[8.6, -0.1], 37, 'back-defence'], drive: [[4.6, -0.1], 37, 'straight-drive'], ondrive: [[4.4, 0], 37, 'on-drive'],
    coverdrive: [[4.4, -0.38], 37, 'cover-drive'], squaredrive: [[4.6, -0.5], 36, 'square-drive'], latecut: [[8.2, -0.55], 36, 'late-cut'], cut: [[9.2, -0.6], 36, 'cut'],
    pull: [[10, -0.05], 36, 'pull'], hook: [[11.6, 0.05], 39, 'hook'], glance: [[6, 0.2], 37, 'glance'], flick: [[4.8, 0.12], 37, 'flick'], sweep: [[3.6, 0], 23, 'sweep'],
    reversesweep: [[3.6, -0.1], 23, 'reverse-sweep'], scoop: [[3.2, 0], 36, 'scoop'], loft: [[3.8, -0.1], 35, 'lofted-straight-drive'], slogsweep: [[3.6, 0], 23, 'slog-sweep'], insideout: [[3.8, 0], 23, 'inside-out'],
    punch: [[8, -0.25], 37, 'back-foot-punch'], steer: [[7, -0.4], 37, 'steer'], uppercut: [[10.6, -0.4], 38, 'upper-cut'], pickup: [[4.6, 0.1], 36, 'pick-up'], slog: [[4.4, -0.2], 35, 'slog'], paddle: [[3.8, 0], 23, 'paddle'],
    frontpull: [[7.2, -0.05], 37, 'pull'], jab: [[8.8, -0.12], 37, 'short-arm-jab'], swat: [[8.8, -0.15], 36, 'flat-bat'], switchhit: [[3.8, 0], 24, 'switch-hit'], reverseramp: [[4.6, -0.12], 36, 'reverse-ramp'],
  };
  // the textbook way, and the ways of men who do it nothing like that: long arms, a late meeting, wrists that hardly cock
  const ways = [undefined, { arms: 1.18, lag: 0.66, roll: 0.4, loop: 0.04, late: -0.07, tempo: 0.9, flat: 0.5 }, { arms: 0.84, lag: 0.92, roll: 0.8, loop: 0.46, late: 0.17, tempo: 1.1, flat: 0.5 }];
  for (const form of ways) for (const hand of ['right', 'left'] as const) for (const kind of Object.keys(STROKES) as (keyof typeof STROKES)[]) {
    const spec = STROKES[kind], [[tx, ty], v, name] = balls[kind];
    const r = play([tx, hand === 'left' ? -ty : ty], v, { kind: kind as StrokeKind, aim: spec.aim, power: 0.8, loft: spec.e0 > 10 ? 0.7 : 0 }, 0, { hand, form });
    assert.ok(r.hit && r.face === 1, `${hand} ${kind}: hit ${r.hit} face ${r.face}`);
    if (spec.soft > 0.6) {
      const off = Math.abs(((r.ang - spec.aim + 540) % 360) - 180);
      assert.ok(off < 14, `${hand} ${kind}: went ${r.ang.toFixed(0)}, aimed ${spec.aim}`);
      assert.ok(Math.abs(r.along - 0.56) < 0.05, `${kind} off the middle: ${r.along}`);
    }
    assert.equal(r.name, name, `${hand} ${kind}`);
  }
});

test('timing alters the bat at impact: early goes leg-side and up, late goes off-side, very late is beaten', () => {
  const at = (dt: number, assist = 0.9) => play([5.2, -0.1], 37, { kind: 'drive', aim: 0, power: 0.8, loft: 0 }, dt, { assist });
  const ok = at(0), early = at(-0.05), late = at(0.05);
  assert.ok(early.ang < ok.ang - 8 && early.elev > ok.elev + 5, `${early.ang}, ${early.elev}`);
  assert.ok(late.ang > ok.ang + 8, `${late.ang}`);
  assert.deepEqual([ok.sw?.grade, at(-0.045).sw?.grade, at(-0.09).sw?.grade, at(0.09).sw?.grade, at(0.2).sw?.grade], ['perfect', 'good', 'early', 'late', 'beaten']);
  const beaten = play([6, 0], 37, { kind: 'drive', aim: 0, power: 0.8, loft: 0 }, 0.3);
  assert.equal(beaten.hit, false);
  assert.ok(beaten.stump >= 0, 'and the ball hits the stumps');
});

test('judging the line wrongly finds the edge', () => {
  const r = play([6, -0.25], 37, { kind: 'coverdrive', aim: 40, power: 0.7, loft: 0 }, 0, { lateral: 0.09 });
  assert.ok(!r.hit || Math.abs(r.ang) > 60 || r.face !== 1, `${r.hit} ${r.face} ${r.ang}`);
});

// ---------------------------------------------------------------------------------------------------------------------

test('spin: side-spin turns the ball off the pitch the right way (off-break into a right-hander)', () => {
  const turn = (w: Vec3): number => {
    const v: Vec3 = [0, 0, 0], p: Vec3 = [19.3, -0.3, 1.95];
    solveRelease(makeRelease(p, 23, w), 3.6, -0.2, v);
    const s = launch(p, v, w);
    let yb = 0;
    while (s.x > 0) { const b = s.bounces; stepBall(s, STEP); if (s.bounces > b && b === 0) yb = s.y; }
    return s.y - yb;
  };
  const off = turn([-170, 50, -30]), leg = turn([170, 50, 30]);
  assert.ok(off > 0.08 && off < 0.4, `off-break ${off}`);
  assert.ok(leg < -0.08 && leg > -0.4, `leg-break ${leg}`);
});

const dropAt = (p: PitchSurface | null, x: number, y: number): BallState => {
  const s = launch([x + 3, y, 1.4], [-30, 0, -6], [-200, -60, 0]);
  const n = createBall();
  copyBall(n, s);
  // walk the start back so it lands exactly on (x, y)
  while (!stepBall(n, STEP)) { /* fly */ }
  s.x += x - n.bounceX; s.y += y - n.bounceY;
  while (!stepBall(s, STEP, p)) { /* fly */ }
  return s;
};

test('pitch character: green seams, dry grips, worn is uneven', () => {
  const mk = (t: 'green' | 'true' | 'dry' | 'worn' | 'damp') => new PitchSurface(t, CONDITIONS.midday, 7);
  const g = mk('green'), tr = mk('true'), dry = mk('dry'), worn = mk('worn'), damp = mk('damp');
  assert.ok(g.seamScale > tr.seamScale * 1.5 && damp.seamScale > tr.seamScale);
  assert.ok(dry.gripScale > tr.gripScale * 1.3 && worn.gripScale > dry.gripScale);
  assert.ok(dropAt(dry, 4, 0.4).vy > dropAt(tr, 4, 0.4).vy * 1.15, 'turns more on the dry one');
  const spread = (p: PitchSurface): number => {
    let lo = 9, hi = 0;
    for (let i = 0; i < 60; i++) { const v = dropAt(p, 5 + i * 0.03, -0.3 + (i % 9) * 0.07).vz; lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return hi - lo;
  };
  assert.ok(spread(worn) > spread(tr) * 3, `${spread(worn)} vs ${spread(tr)}`);
  assert.equal(dropAt(worn, 5.3, 0.1).vz, dropAt(worn, 5.3, 0.1).vz, 'the same spot behaves the same way');
});

test('pitch wear: footmarks build up outside the stumps, change the bounce there and turn with the ends', () => {
  const p = new PitchSurface('dry', CONDITIONS.midday, 3);
  const spot: [number, number] = [PITCH.length - 1.15, -0.5];
  assert.equal(p.wearAt(...spot), 0);
  for (let i = 0; i < 120; i++) p.recordFootmark(-0.4);
  assert.ok(p.wearAt(...spot) > 0.5, `${p.wearAt(...spot)}`);
  assert.equal(p.wearAt(10, 0), 0, 'nothing in the middle of the strip');
  // from the other end those marks are in front of the striker, outside a left-hander's off stump
  const smp = { e: 1, mu: 1, seam: 1, kick: 0 };
  p.end = 1;
  p.sample(1.15, 0.5, smp);
  assert.ok(smp.mu > 1.2, `rough grips: ${smp.mu}`);
  // cracks open and grass dries over a long match
  const t = new PitchSurface('true', CONDITIONS.midday, 3), before = { ...t.look };
  t.advance(360);
  assert.ok(t.look.cracks > before.cracks + 0.1 && t.look.dry > before.dry && t.gripScale > 1.1);
});

test('conditions: dew and cloud help the seamers, dry heat the batters', () => {
  assert.ok(CONDITIONS.overcast.swing > CONDITIONS.midday.swing && CONDITIONS.morning.seam > CONDITIONS.midday.seam);
  const slow = new PitchSurface('true', CONDITIONS.morning), quick = new PitchSurface('true', CONDITIONS.midday);
  const roll = (p: PitchSurface): number => { const s = launch([10, 5, BALL.radius], [18, 0, 0]); s.rolling = true; while (speedOf(s) > 0.05 && s.t < 20) stepBall(s, STEP, p); return s.x; };
  assert.ok(roll(quick) > roll(slow) + 5, 'the outfield is slower in the morning');
});

// ---------------------------------------------------------------------------------------------------------------------

test('ball tracking projects a ball from the pad to the stumps exactly as it would have gone', () => {
  const v: Vec3 = [0, 0, 0], p: Vec3 = [18.6, -0.3, 2.15];
  for (const [tx, ty, spd] of [[6, -0.12, 37], [4.2, 0.05, 23], [7.5, -0.2, 39]]) {
    solveRelease(makeRelease(p, spd), tx, ty, v);
    const truth = launch(p, v), struck = launch(p, v);
    let y = NaN, z = NaN;
    while (truth.x > 0) { const x0 = truth.x, y0 = truth.y, z0 = truth.z; stepBall(truth, STEP); if (truth.x <= 0) { const f = x0 / (x0 - truth.x); y = y0 + (truth.y - y0) * f; z = z0 + (truth.z - z0) * f; } }
    while (struck.x > 1.6) stepBall(struck, STEP);
    const out: Projection = { reached: false, y: 0, z: 0, bounced: false, call: 'missing' }, trail: number[] = [];
    projectToStumps(struck, null, out, trail);
    assert.ok(out.reached && Math.abs(out.y - y) < 1e-6 && Math.abs(out.z - z) < 1e-6, `${out.y},${out.z} vs ${y},${z}`);
    assert.ok(trail.length >= 9);
  }
});

test('ball tracking verdicts: hitting, clipping and missing', () => {
  assert.equal(wicketCall(0, 0.3), 'hitting');
  assert.equal(wicketCall(0.1, 0.6), 'hitting');
  assert.equal(wicketCall(0.13, 0.4), 'umpires-call');
  assert.equal(wicketCall(0, 0.74), 'umpires-call');
  assert.equal(wicketCall(0.2, 0.4), 'missing');
  assert.equal(wicketCall(0, 0.9), 'missing');
});

test('stepping allocates no objects', () => {
  const s = createBall(), pitch = new PitchSurface('worn', CONDITIONS.dusk), a = makePose(), b = makePose(), pad = makeCapsule(0.09);
  Object.assign(pad, { ax: 30, bx: 30, bz: 1 });
  const run = (): void => {
    for (let k = 0; k < 40; k++) {
      launchBall(s, [18.6, -0.3, 2.1], [-37, 0.2, -1], [0, 120, 0], 0.3);
      for (let i = 0; i < 960; i++) { const x0 = s.x, y0 = s.y, z0 = s.z; stepBall(s, STEP, pitch); collideBat(s, x0, y0, z0, a, b, STEP); collideCapsule(s, x0, y0, z0, pad); collideStumps(s, x0, y0, z0, 0); }
    }
  };
  for (let i = 0; i < 6; i++) run();
  // collected first, or the answer depends on when the collector last happened to pass; and the least of three, since the
  // compiler works on the same heap. What is left is numbers boxed on their way through calls: an object a step would be far more.
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  let least = Infinity;
  for (let i = 0; i < 3; i++) { gc(); const before = process.memoryUsage().heapUsed; run(); least = Math.min(least, (process.memoryUsage().heapUsed - before) / 38_400); }
  assert.ok(least < 160, `${least} bytes a step`);
});
