// How people move: feet that stay where they are put, limbs that never jump, hands that are where the ball is.
//
// Every limit here was set a little above what the movement does today, so that it notices when something gets worse.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BatterBody } from '../characters/batting-anim.ts';
import { ballInHand, bowlingPose, planAction } from '../characters/bowling-anim.ts';
import type { Action } from '../characters/fielding-anim.ts';
import { B, BONE_COUNT, BONE_NAMES, balance, fistAt, jointAt, makeBodyPose, makeRig, solveRig } from '../characters/skeleton.ts';
import type { Rig } from '../characters/skeleton.ts';
import { wrapAngle } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { MatchController } from '../gameplay/match-controller.ts';
import { Person } from '../gameplay/people.ts';
import { BAT, qRotate } from '../physics/cricket-ball.ts';
import { paceBowler, spinBowler } from '../physics/cricket-bowling.ts';
import { STROKES, planSwing } from '../physics/cricket-swing.ts';
import { deliver } from './helpers.ts';

/** A sole nearer to the turf than this is standing on it: a walker's toe swings through a centimetre or two above it. */
const TOUCH = 0.01;
/** One that has risen by more than this since the last picture is being lifted, and goes forward with the leg. */
const LEAVING = 0.0015;
/** How round the sole is under the toes, m. */
const ROLL = 0.015;
const DT = 1 / 60, v: Vec3 = [0, 0, 0];
const at = (r: Rig, b: number): Vec3 => jointAt(r, b, [0, 0, 0]);
const far = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const SOLE = [[B.FOOT_L, 0.055], [B.FOOT_L, -0.15], [B.FOOT_R, 0.055], [B.FOOT_R, -0.15]] as const;
const WATCHED = [B.HIPS, B.HEAD, B.UARM_L, B.UARM_R, B.FARM_L, B.FARM_R, B.HAND_L, B.HAND_R, B.SHIN_L, B.SHIN_R, B.FOOT_L, B.FOOT_R];

/** Follows one body from frame to frame and notes how far its feet slip while they stand and how far any joint leaves its course. */
class Watch {
  slip = 0; standing = 0; worst = 0; what = ''; under = 0; wild = 0;
  private sole: Vec3[] = []; private one: Vec3[] = []; private two: Vec3[] = [];
  /** `count`: the joints whose jumps count, for stretches in which an arm is meant to be faster than anything else. */
  frame(r: Rig, note = '', count: readonly number[] = WATCHED): void {
    const sole = SOLE.map(([b, z]): Vec3 => jointAt(r, b, [0, 0, 0], 0, -0.098, z)), now = WATCHED.map((b) => at(r, b));
    for (const p of sole) this.under = Math.max(this.under, -p[2]);
    if (this.sole.length) for (const s of [0, 2]) {
      // (a sole that rolls over the toes takes a mark on it along by as much as it turns, and that is not a slip)
      const pitch = (o: Vec3[]): number => Math.max(0, Math.asin(Math.min(1, (o[s][2] - o[s + 1][2]) / 0.205))), roll = ROLL * Math.abs(pitch(sole) - pitch(this.sole));
      let d = Infinity;
      for (const k of [s, s + 1]) if (sole[k][2] < TOUCH && this.sole[k][2] < TOUCH && sole[k][2] - this.sole[k][2] < LEAVING) d = Math.min(d, Math.max(0, Math.hypot(sole[k][0] - this.sole[k][0], sole[k][1] - this.sole[k][1]) - (k > s ? roll : 0)));
      if (d < Infinity) { this.slip += d; this.standing += DT; }
    }
    if (this.two.length) now.forEach((p, i) => {
      const d = Math.hypot(...[0, 1, 2].map((c) => p[c] - 2 * this.one[i][c] + this.two[i][c]));
      if (count.includes(WATCHED[i]) && d > this.worst) { this.worst = d; this.what = `${BONE_NAMES[WATCHED[i]]} ${note}`; }
    });
    for (let i = 0; i < BONE_COUNT * 4; i++) if (!Number.isFinite(r.lq[i])) this.wild++;
    this.sole = sole; this.two = this.one; this.one = now;
  }
  /** cm a planted foot slips in a second on the ground */ get slide(): number { return (this.slip / Math.max(DT, this.standing)) * 100; }
}
/** Someone on the move, or not. */
function person(speed: number, n = 3, role: Person['role'] = 'fielder'): Person {
  const p = new Person(role, null, -1, n);
  p.place(0, 0, 0); p.watch(12, 0, 1);
  if (speed > 0) { p.v = speed; p.go(400, 0, speed, true); p.do('move'); }
  return p;
}
const settle = (p: Person, clock: number, seconds: number, w?: Watch, note = ''): number => { for (let t = 0; t < seconds; t += DT) { p.step(DT); clock += DT; p.solve(clock); w?.frame(p.rig, note); } return clock; };

test('walking and running, planted feet stay where they are', (t) => {
  // (at a sprint a foot is down for five pictures, and half a millimetre in each is all this allows)
  for (const [speed, slide] of [[0.8, 3], [1.4, 3], [2.4, 3], [3.5, 3], [5, 3], [6.8, 4]] as const) {
    const p = person(speed), w = new Watch(), clock = settle(p, 5, 1);
    settle(p, clock, 4, w);
    t.diagnostic(`${speed} m/s: slides ${w.slide.toFixed(1)} cm/s, furthest off course ${(w.worst * 100).toFixed(1)} cm (${w.what})`);
    assert.ok(w.slide < slide, `${speed} m/s: ${w.slide} cm/s`);
    assert.ok(w.under < 0.006, `${speed} m/s: a sole ${w.under} m under the turf`);
  }
});

test('setting off, turning about, pulling up and side-stepping keep the feet honest too', (t) => {
  const p = person(0), w = new Watch();
  let c = settle(p, 5, 1);
  p.do('move'); p.go(9, 0, 6.5); c = settle(p, c, 1.2, w, 'setting off');
  p.go(4, 7, 5); c = settle(p, c, 1.6, w, 'turning');
  p.go(3, -2, 6); c = settle(p, c, 3, w, 'turning about');
  p.strafe = true; p.go(3, 1.5, 2.2); c = settle(p, c, 1.6, w, 'side-stepping');
  p.go(1.5, 1.5, 1.6); c = settle(p, c, 1.6, w, 'stepping back');
  p.watch(-20, 4, 1); c = settle(p, c, 1.5, w, 'turning on the spot');
  t.diagnostic(`slides ${w.slide.toFixed(1)} cm/s, furthest off course ${(w.worst * 100).toFixed(1)} cm (${w.what})`);
  assert.ok(w.slide < 7, `${w.slide} cm/s`);
  assert.ok(w.worst < 0.22, `${w.what}: ${w.worst}`);
  assert.ok(Math.abs(wrapAngle(p.rig.yaw - p.hd)) < 0.1, 'he ends up facing what he watches');
});

test('nothing jumps when one action follows another', (t) => {
  const acts: Action[] = ['idle', 'move', 'ready', 'gather', 'slide', 'dive', 'catch', 'throw', 'flick', 'appeal', 'celebrate', 'clap', 'despair', 'crouch', 'take', 'stump', 'watch', 'signal', 'lean', 'run', 'ground', 'raise'];
  const batter: Action[] = ['lean', 'run', 'ground', 'raise'];
  let worst = 0, what = '', slip = 0, stood = 0;
  for (const speed of [0, 3.2]) for (const b of acts) {
    const p = person(speed, 5, batter.includes(b) ? 'batter' : b === 'crouch' || b === 'take' || b === 'stump' ? 'keeper' : b === 'signal' ? 'umpire' : 'fielder'), w = new Watch();
    let c = settle(p, 9, 1.2);
    if (b !== 'move' && b !== 'run' && b !== 'ground') p.stop();
    p.signal = 'six'; p.do(b); p.aim(p.x + 0.55, p.y + 0.2, b === 'gather' || b === 'slide' ? 0.05 : 1);
    if (b === 'catch' || b === 'take') p.t = -0.3;
    // an arm that throws is meant to be quick
    const count = b === 'throw' || b === 'flick' ? WATCHED.filter((j) => j !== B.HAND_L && j !== B.HAND_R && j !== B.FARM_L && j !== B.FARM_R) : WATCHED;
    for (let s = 0; s < 2.4; s += DT) { p.step(DT); c += DT; p.solve(c); w.frame(p.rig, `${speed ? 'moving' : 'standing'} -> ${b} at ${s.toFixed(2)}`, count); }
    if (w.worst > worst) { worst = w.worst; what = w.what; }
    if (b !== 'slide' && b !== 'dive') { slip += w.slip; stood += w.standing; }
    assert.equal(w.wild, 0, b); assert.ok(w.under < 0.012, `${b}: sole ${w.under} under the turf`);
  }
  t.diagnostic(`furthest off course in one frame: ${(worst * 100).toFixed(1)} cm (${what}); slides ${((slip / stood) * 100).toFixed(1)} cm/s`);
  assert.ok(worst < 0.27, `${what}: ${worst}`);
  assert.ok(slip / stood < 0.04, `slides ${slip / stood} m/s`);
});

test('hands are where the ball is', () => {
  for (const [z, y] of [[2.2, 0.1], [1.4, -0.2], [0.9, 0.15], [0.3, 0.1]]) {
    const p = person(0, 4), c = settle(p, 5, 1);
    p.do('catch'); p.t = -0.35; p.aim(0.42, y, z);
    for (let n = 1; p.t < 0; n++) { p.step(Math.min(DT, -p.t)); p.solve(c + n * DT); if (p.t > -1e-6) break; }
    const d = Math.min(far(fistAt(p.rig, 0, [0, 0, 0]), [p.tx, p.ty, p.tz]), far(fistAt(p.rig, 1, [0, 0, 0]), [p.tx, p.ty, p.tz]));
    // the ball's own size, and the last few centimetres of somebody at full stretch
    assert.ok(d < 0.15, `catching at ${z} m: ${d.toFixed(3)} m from the nearer hand`);
  }
  // thrown from above the shoulder, in front of the body
  const p = person(3.5, 4); let c = settle(p, 5, 1);
  p.stop(); p.watch(p.x + 40, 0, 0.7); p.do('throw'); p.aim(p.x + 40, 0, 0.7);
  while (p.t < 0.3 - 1e-6) { p.step(DT); c += DT; p.solve(c); }
  p.hand(v);
  // (in a long stride the shoulder is lower than when he stands)
  assert.ok(v[2] > at(p.rig, B.UARM_R)[2] + 0.15 * p.scale && v[2] > 1.42 * p.scale && v[0] > p.x - 0.1, `throws from ${v}, shoulder at ${at(p.rig, B.UARM_R)[2]}`);
});

test('someone standing about is in balance and never quite still', () => {
  for (let n = 0; n < 6; n++) {
    const p = person(0, n, n === 5 ? 'umpire' : 'fielder'); let c = settle(p, 20 + n * 7, 1), moved = 0, was = at(p.rig, B.HEAD);
    for (let i = 0; i < 900; i++) {
      p.step(DT); c += DT; p.solve(c);
      const m = balance(p.rig, [0, 0, 0]), l = at(p.rig, B.FOOT_L), r = at(p.rig, B.FOOT_R), h = at(p.rig, B.HEAD), mx = (l[0] + r[0]) / 2, my = (l[1] + r[1]) / 2;
      assert.ok(Math.hypot(m[0] - mx, m[1] - my) < 0.2, `person ${n}: ${Math.hypot(m[0] - mx, m[1] - my).toFixed(3)} m from between his feet`);
      moved += far(h, was); was = h;
    }
    assert.ok(moved > 0.05 && moved < 3, `person ${n} moved his head ${moved} m`);
  }
});

test('knees and elbows bend the way they do', () => {
  const bend = (r: Rig, a: number, b: number, c: number): number => { const p = at(r, a), q = at(r, b), s = at(r, c), x = far(p, q), y = far(q, s), z = far(p, s); return Math.PI - Math.acos(Math.min(1, Math.max(-1, (x * x + y * y - z * z) / (2 * x * y)))); };
  for (const act of ['move', 'dive', 'slide', 'gather', 'celebrate', 'throw', 'crouch'] as Action[]) {
    const p = person(act === 'crouch' ? 0 : 5, 2, act === 'crouch' ? 'keeper' : 'fielder'); let c = settle(p, 5, 1);
    p.stop(); p.do(act);
    for (let i = 0; i < 140; i++) {
      p.step(DT); c += DT; p.solve(c);
      for (const [a, b, d] of [[B.THIGH_L, B.SHIN_L, B.FOOT_L], [B.THIGH_R, B.SHIN_R, B.FOOT_R], [B.UARM_L, B.FARM_L, B.HAND_L], [B.UARM_R, B.FARM_R, B.HAND_R]]) assert.ok(bend(p.rig, a, b, d) < 2.75, `${act}: ${BONE_NAMES[b]} folded ${bend(p.rig, a, b, d)} rad`);
      for (const k of [B.SHIN_L, B.SHIN_R]) {
        assert.ok(at(p.rig, k)[2] > 0.035, `${act}: ${BONE_NAMES[k]} in the ground`);
        // the shin folds back about one axis of the thigh, never forward
        assert.ok(p.rig.lq[k * 4] <= 1e-6, `${act}: ${BONE_NAMES[k]} bends forward`);
      }
    }
  }
});

test('the run-up speeds up over feet that hold, and the ball leaves from where it was planned', (t) => {
  for (const [name, profile] of [['pace', paceBowler({ pace: 142 })], ['finger', spinBowler('finger', {})], ['wrist', spinBowler('wrist', {})]] as const) {
    const act = planAction(profile, 'over'), r = makeRig(act.scale), P = makeBodyPose(), w = new Watch(), R = act.run.tRelease, out: Vec3 = [0, 0, 0];
    const arms: number[] = [B.HAND_L, B.HAND_R, B.FARM_L, B.FARM_R], body = WATCHED.filter((j) => !arms.includes(j));
    for (let s = 0.4; s < R + 1; s += DT) { solveRig(bowlingPose(P, act, s), r); w.frame(r, `at ${(s - R).toFixed(2)}`, body); }
    const place = (s: number): number => { const q = makeRig(act.scale); solveRig(bowlingPose(P, act, s), q); return at(q, B.HIPS)[0]; }, speed = (s: number): number => (place(s - 0.15) - place(s + 0.15)) / 0.3;
    solveRig(bowlingPose(P, act, R), r); ballInHand(r, 'right', out);
    t.diagnostic(`${name}: slides ${w.slide.toFixed(1)} cm/s, furthest off course ${(w.worst * 100).toFixed(1)} cm (${w.what}), lets go ${(far(out, act.run.release as Vec3) * 1000).toFixed(0)} mm from the plan`);
    assert.ok(w.slide < 14, `${name}: ${w.slide} cm/s`); assert.ok(w.worst < 0.13, `${name}: ${w.what} ${w.worst}`);
    assert.ok(far(out, act.run.release as Vec3) < 0.05, `${name}: released ${far(out, act.run.release as Vec3)} m away`);
    assert.ok(out[2] > 1.85 * act.scale, 'from high up');
    assert.ok(speed(act.run.tGather - 0.2) > speed(0.5), `${name} gathers pace`);
    // the front leg takes the weight without folding, and he is slower once the ball has gone
    const k = far(at(r, act.profile.arm === 'left' ? B.THIGH_R : B.THIGH_L), at(r, act.profile.arm === 'left' ? B.FOOT_R : B.FOOT_L)) / act.scale;
    assert.ok(k > 0.8, `${name}: front leg ${k} m long at release`);
    assert.ok(speed(R + 0.7) < speed(act.run.tBackFoot), `${name} slows down`);
  }
});

test('a batter holds on to the bat, stands on his feet as he hits, and moves without a jump', (t) => {
  const balls: [keyof typeof STROKES, number, number, number][] = [['defence', 6, -0.1, 37], ['drive', 4.6, -0.1, 37], ['coverdrive', 4.4, -0.38, 37], ['cut', 9.2, -0.6, 36], ['pull', 10, -0.05, 36], ['flick', 4.8, 0.12, 37], ['sweep', 3.6, 0, 23], ['loft', 3.8, -0.1, 35], ['hook', 10.8, 0.05, 39], ['reversesweep', 3.6, -0.1, 23]];
  for (const [kind, x, y, kmh] of balls) for (const hand of ['right', 'left'] as const) {
    const m = hand === 'left' ? -1 : 1, { path } = deliver([x, y * m], kmh, [18.6, -0.25 * m, 2.1]), sp = STROKES[kind], tc = path.timeAtX(1.5), body = new BatterBody(1), w = new Watch(), out: Vec3 = [0, 0, 0], up: Vec3 = [0, 0, 0];
    body.reset(hand, -3);
    const arms: number[] = [B.HAND_L, B.HAND_R, B.FARM_L, B.FARM_R], rest = WATCHED.filter((j) => !arms.includes(j));
    let played = false, hit = false, loose = 0;
    for (let s = -1.5; s < tc + 2.4; s += DT) {
      if (s > -0.28 && body.mode === 'guard') body.ready(s);
      path.at(Math.max(0, s), out); body.watch[0] = out[0]; body.watch[1] = out[1]; body.watch[2] = out[2];
      if (!played && s > tc - 0.46) { played = true; body.play(planSwing({ kind, aim: sp.aim, power: 0.85, loft: sp.e0 > 10 ? 0.7 : 0 }, hand, path.timeAtX(sp.full + (path.bounceX > 6 ? sp.short - sp.full : 0)), path, { assist: 1 })!, s); }
      body.update(s, DT); if (s > -1.4) w.frame(body.rig, `${hand} ${kind} at ${(s - (body.swing?.tContact ?? tc)).toFixed(2)}`, rest);
      // both hands on the handle, all the time
      for (const side of [0, 1] as const) {
        // the bottom hand may let go once the stroke is over, never before
        if (body.loose(s) > 0 && side === (hand === 'right' ? 1 : 0)) { assert.ok(body.swing && s > body.swing.tContact + 0.05, `${hand} ${kind}: a hand let go too soon`); continue; }
        fistAt(body.rig, side, v); qRotate(body.bat.q, 0, 1, 0, up);
        const d = [v[0] - body.bat.p[0], v[1] - body.bat.p[1], v[2] - body.bat.p[2]], along = d[0] * up[0] + d[1] * up[1] + d[2] * up[2], off = Math.sqrt(Math.max(0, d[0] ** 2 + d[1] ** 2 + d[2] ** 2 - along * along));
        loose = Math.max(loose, off); assert.ok(off < 0.045 && Math.abs(along) < BAT.bladeTop, `${hand} ${kind}: hand ${side} off the handle at ${(s - tc).toFixed(2)} (${off.toFixed(3)} m beside it, ${along.toFixed(3)} m along)`);
      }
      if (!hit && body.swing && s >= body.swing.tContact) {
        hit = true;
        const front = hand === 'right' ? B.FOOT_L : B.FOOT_R;
        assert.ok(jointAt(body.rig, front, v, 0, -0.098, 0.055)[2] < 0.05 || jointAt(body.rig, front, v, 0, -0.098, -0.15)[2] < 0.05, `${hand} ${kind}: front foot in the air`);
      }
    }
    assert.ok(hit); assert.ok(w.worst < 0.13, `${w.what}: ${w.worst}`); assert.ok(w.under < 0.02);
    if (hand === 'right') t.diagnostic(`${kind}: slides ${w.slide.toFixed(1)} cm/s, furthest off course ${(w.worst * 100).toFixed(1)} cm (${w.what}), hands within ${(loose * 100).toFixed(1)} cm of the handle's middle`);
  }
});

test('the same moment gives the same pose, and two people are never alike', () => {
  const run = (n: number): Float32Array => { const p = person(2.5, n); let c = settle(p, 3, 1); p.stop(); p.do('celebrate'); c = settle(p, c, 1.3); return Float32Array.from(p.rig.lq); };
  const a = run(3), b = run(3), c = run(8);
  assert.deepEqual(a, b);
  assert.ok(a.some((x, i) => Math.abs(x - c[i]) > 0.05));
});

test('in the middle of a match: feet hold, nothing jumps, and it costs little', (t) => {
  const m = new MatchController({ format: 't5', humans: [false, false], seed: 3, tod: 'midday' }); m.start();
  const bodies = new Map<Person, Watch>(), last = new Map<Person, Vec3>(); let done = 0, fresh = 0, spent = 0, frames = 0, people = 0;
  while (done < 3) {
    m.step(DT);
    for (const e of m.take()) { if (e.type === 'scored') done++; if (e.type === 'setup' && e.cut) fresh = 3; }
    const t0 = performance.now(); m.pose(); spent += performance.now() - t0; frames++; fresh--;
    for (const p of [...m.men, ...m.everyoneBatting(), ...m.umpires]) {
      people++;
      const w = bodies.get(p) ?? bodies.set(p, new Watch()).get(p) as Watch, h = at(p.rig, B.HIPS), l = last.get(p); last.set(p, h);
      // someone put down in another place between two balls starts afresh
      if (fresh > 0 || (l && far(h, l) > 1.2)) { const n = new Watch(); n.slip = w.slip; n.standing = w.standing; n.worst = w.worst; n.what = w.what; bodies.set(p, n); n.frame(p.rig, p.act, []); continue; }
      w.frame(p.rig, `${p.role} ${p.act} at ${p.t.toFixed(2)}`, [B.HIPS, B.HEAD]);
    }
  }
  let slip = 0, stood = 0, worst = 0, what = '';
  for (const w of bodies.values()) { slip += w.slip; stood += w.standing; if (w.worst > worst) { worst = w.worst; what = w.what; } }
  const each = (spent / people) * 1000;
  t.diagnostic(`slides ${((slip / stood) * 100).toFixed(2)} cm/s; hips and head off course by ${(worst * 100).toFixed(1)} cm at most (${what}); ${each.toFixed(1)} microseconds a figure, ${(spent / frames).toFixed(2)} ms a frame`);
  assert.ok(slip / stood < 0.03, `slides ${slip / stood} m/s`);
  assert.ok(worst < 0.14, `${what}: ${worst}`);
  // ten times what it takes on a quiet machine, so that only a real change of kind fails
  assert.ok(each < 250, `${each} microseconds a figure`);
});
