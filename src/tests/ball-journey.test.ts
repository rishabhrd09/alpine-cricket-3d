// The ball from hand to hand: how long it takes, and that nobody watching ever sees it, or a player, skip a place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchController } from '../gameplay/match-controller.ts';
import type { BallSpeed } from '../gameplay/match-controller.ts';
import type { Person } from '../gameplay/people.ts';
import { wrapAngle } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';

const FRAME = 1 / 60;

/** Real seconds from the bowler's hand to the bat, by the speed on the board. */
function journeys(ballSpeed: BallSpeed, seed: number, balls: number): { kmh: number; s: number }[] {
  const m = new MatchController({ format: 't20', humans: [true, false], seed, tod: 'midday', ballSpeed }), out: { kmh: number; s: number }[] = [];
  m.start();
  let t = -1;
  for (let i = 0; i < 60 * 900 && out.length < balls; i++) {
    if (m.phase === 'setup') m.skip();
    const was = m.phase; m.step(FRAME); m.take();
    if (m.phase === 'flight' && was !== 'flight') t = 0; else if (t >= 0 && m.phase === 'flight') t += FRAME;
    if (t >= 0 && (m.ball.x < 1.5 || m.phase !== 'flight')) { if (m.ball.x < 2.2) out.push({ kmh: m.last?.kmh ?? 0, s: t }); t = -1; }
  }
  return out;
}

test('the ball takes as long to arrive as it does in the middle, unless the player asks for a slower one', () => {
  const real = [...journeys('real', 5, 14), ...journeys('real', 8, 14)], fast = real.filter((b) => b.kmh >= 138), slow = real.filter((b) => b.kmh < 100);
  assert.ok(fast.length >= 4, `${fast.length} fast ones`);
  for (const b of fast) assert.ok(b.s > 0.4 && b.s < 0.58, `${b.kmh.toFixed(0)} km/h in ${b.s.toFixed(2)} s`);
  for (const b of slow) assert.ok(b.s > 0.66 && b.s < 0.95, `${b.kmh.toFixed(0)} km/h in ${b.s.toFixed(2)} s`);
  const mean = (a: { s: number }[]): number => a.reduce((x, b) => x + b.s, 0) / a.length, same = journeys('slow', 5, 6), ref = journeys('real', 5, 6);
  assert.ok(Math.abs(mean(same) / mean(ref) - 1 / 0.62) < 0.12, `${(mean(same) / mean(ref)).toFixed(2)} times as long`);
});

for (const [seed, human] of [[21, false], [31, false], [25, true]] as const) test(`from hand to bat to hand without a skip: the ball, and the men after it, match ${seed}${human ? ' with a person batting' : ''}`, () => {
  const m = new MatchController({ format: 't20', humans: [human, false], seed, tod: 'midday', teams: ['ind', 'aus'] }), ball: Vec3 = [0, 0, 0], was: Vec3 = [0, 0, 0], faults: string[] = [], before = new Map<Person, [number, number, number]>();
  let seen = false, end = m.end, balls = 0, hit = false, fast = 0, reach = 0, phase = '', four = -9;
  m.start();
  for (let i = 0; i < 60 * 60 * 14 && balls < 30; i++) {
    if (m.phase !== phase) { phase = m.phase; if (phase === 'flight') { balls++; hit = false; } }
    if (human && m.phase === 'flight' && !hit && m.arrival < 0.2) { hit = true; m.aim = [-70, -25, 5, 40, 90, 150][balls % 6]; m.swing(balls % 4 ? 'ground' : 'loft', 0.9); }
    const from: Vec3 = [m.ball.x, m.ball.y, m.ball.z], t0 = m.now; fast = Math.max(Math.hypot(m.ball.vx, m.ball.vy, m.ball.vz), 9);
    m.step(FRAME); m.pose();
    let cut = false;
    for (const e of m.take()) {
      if (e.type === 'setup' || e.type === 'over') cut = true;
      // along the ground to the rope: it hops over and is done with at the fence
      if (e.type === 'boundary') four = e.runs === 4 && m.ball.z < 0.5 ? m.now : -9;
      if (e.type === 'stop' || e.type === 'take' || e.type === 'catch' || e.type === 'drop' || e.type === 'misfield') { const d = e.who.distance(from[0], from[1]); reach = Math.max(reach, d); if (d > (e.who.act === 'dive' ? 2.9 : 2.1)) faults.push(`ball ${balls}: ${e.type} from ${d.toFixed(1)} m away`); }
    }
    const on = m.ballAt(ball), dt = Math.max(1e-4, m.now - t0);
    if (m.now - four < 2 && ball[2] > 1.3) faults.push(`ball ${balls}: ${ball[2].toFixed(1)} m up after rolling over the rope`);
    if (on && ball[2] < 0.03 && (m.carrier || m.play?.holder)) faults.push(`ball ${balls}: in the ground, ${ball[2].toFixed(3)}`);
    if (cut || m.end !== end) { seen = false; before.clear(); end = m.end; }
    // no faster than it was hit, bowled or thrown, and a hand that closes on it does so within a stride
    const d = Math.hypot(ball[0] - was[0], ball[1] - was[1], ball[2] - was[2]);
    if (on && seen && d > Math.max(fast, Math.hypot(m.ball.vx, m.ball.vy, m.ball.vz)) * FRAME + 0.45) faults.push(`ball ${balls}, ${m.phase}: ${d.toFixed(2)} m from one picture to the next`);
    seen = on; for (let c = 0; c < 3; c++) was[c] = ball[c];
    for (const p of [...m.men, ...m.everyoneBatting(), ...m.umpires]) {
      const o = before.get(p), { x, y, yaw } = p.rig;
      if (o && Math.hypot(x - o[0], y - o[1]) > 11 * dt + 0.02) faults.push(`ball ${balls}, ${m.phase}: ${p.role} ${p.act} moves ${(Math.hypot(x - o[0], y - o[1]) / dt).toFixed(0)} m/s`);
      if (o && Math.abs(wrapAngle(yaw - o[2])) > 22 * dt + 0.02) faults.push(`ball ${balls}, ${m.phase}: ${p.role} ${p.act} turns ${(Math.abs(wrapAngle(yaw - o[2])) / dt).toFixed(0)} rad/s`);
      before.set(p, [x, y, yaw]);
    }
  }
  assert.ok(balls >= 30 && reach > 0.2, `${balls} balls`);
  assert.deepEqual(faults.slice(0, 10), [], `${faults.length} faults`);
});
