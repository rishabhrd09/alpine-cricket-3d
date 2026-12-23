import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MatchController } from '../gameplay/match-controller.ts';
import type { Person } from '../gameplay/people.ts';
import { B, jointAt } from '../characters/skeleton.ts';
import { PITCH } from '../physics/cricket-ball.ts';
import type { Vec3 } from '../core/math.ts';

/** Ends change by turning the match round, so places are compared on the ground itself. */
function onGround(v: Vec3, end: number): Vec3 { if (end) { v[0] = PITCH.length - v[0]; v[1] = -v[1]; } return v; }

for (const seed of [41, 77, 2008]) test(`nobody jumps from one picture to the next, whoever is on strike, and a toss leaves the hand it was in: match ${seed}`, () => {
  const m = new MatchController({ format: 't20', humans: [false, false], seed, tod: 'midday' }), was = new Map<Person, Vec3[]>(), jumps: string[] = [], ball: Vec3 = [0, 0, 0], held: Vec3 = [0, 0, 0];
  let cut = false, overs = 0, tosses = 0, far = 0, seen: unknown = null;
  m.start();
  for (let i = 0; i < 60 * 60 * 18 && overs < 4; i++) {
    const before = m.now;
    m.step(1 / 60); m.pose();
    for (const e of m.take()) { if (e.type === 'setup') cut = true; if (e.type === 'over') overs++; }
    for (const p of [...m.men, ...m.everyoneBatting(), ...m.umpires]) {
      const old = was.get(p), now = [B.HIPS, B.FOOT_L, B.FOOT_R].map((j) => onGround(jointAt(p.rig, j, [0, 0, 0]), m.end));
      // nobody covers more than nine metres in a second, or swings a foot faster than eighteen
      if (old && !cut) now.forEach((v, j) => { const d = Math.hypot(v[0] - old[j][0], v[1] - old[j][1], v[2] - old[j][2]); if (d > (j ? Math.max(0.12, 18 * (m.now - before)) : Math.max(0.06, 9 * (m.now - before)))) jumps.push(`frame ${i}: ${['hips', 'left foot', 'right foot'][j]} of ${p.role} ${p.player?.name ?? ''}, ${p.act}, ${m.phase} ${(d * 100).toFixed(0)} cm`); });
      was.set(p, now);
    }
    if (m.toss && m.now < m.toss.t0) { m.ballAt(ball); m.toss.by.hand(held); far = Math.max(far, Math.hypot(ball[0] - held[0], ball[1] - held[1], ball[2] - held[2])); if (seen !== m.toss) { seen = m.toss; tosses++; } }
    cut = false;
  }
  assert.ok(overs >= 2, `only ${overs} overs`);
  assert.ok(tosses > 3 && far < 0.01, `${tosses} tosses, ${far} m from the hand`);
  assert.deepEqual(jumps.slice(0, 12), [], `${jumps.length} jumps`);
});
