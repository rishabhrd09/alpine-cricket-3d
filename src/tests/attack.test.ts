// Batting to hit everything: only where the overs are counted, on his feet before the ball, and with strokes no book has.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchController } from '../gameplay/match-controller.ts';
import type { MatchSettings } from '../gameplay/match-controller.ts';
import type { MatchEvent } from '../gameplay/events.ts';
import { SIGNATURE_BATTING } from '../characters/signature-batting.ts';

const make = (o: Partial<MatchSettings>): MatchController => { const m = new MatchController({ pitch: 'true', tod: 'midday', humans: [true, false], ...o }); m.start(); return m; };
const until = (m: MatchController, stop: () => boolean, seen: MatchEvent[] = [], seconds = 60): MatchEvent[] => { for (let i = 0; i < seconds * 60 && !stop(); i++) { m.step(1 / 60); m.pose(); seen.push(...m.take()); } return seen; };
/** The outrageous ones: nobody is taught these first. */
const WILD = new Set(['scoop', 'reverseramp', 'switchhit', 'reversesweep', 'paddle', 'slog', 'slogsweep', 'swat', 'pickup', 'insideout', 'uppercut', 'frontpull', 'loft']);

test('it can be switched on where overs are counted, never in whites, and only for the side the player bats for', () => {
  for (const format of ['t20', 't5', 'nets'] as const) {
    const m = make({ format, seed: 3 });
    assert.equal(m.attacking, false, `${format}: on without being asked`);
    assert.equal(m.setAttack(true), true, format); assert.equal(m.attacking, true, format); assert.equal(m.body.bold, true, `${format}: he does not know`);
    assert.equal(m.setAttack(false), false); assert.equal(m.body.bold, false);
  }
  const t = make({ format: 'test', seed: 3 });
  assert.equal(t.mayAttack, false); assert.equal(t.setAttack(true), false); assert.equal(t.attacking, false);
  // not even when the setting came along from the last match
  assert.equal(make({ format: 'test', seed: 3, attack: true }).attacking, false);
  const c = make({ format: 't20', seed: 3, humans: [false, false] }); c.setAttack(true); assert.equal(c.attacking, false, 'a computer side obeyed the player');
});

test('he goes where he means to hit it from: across his stumps for the leg side, away to leg for the off side', () => {
  for (let seed = 1; seed <= 4; seed++) {
    const went = (attack: boolean, aim: number): number => {
      const m = make({ format: 'nets', seed, attack }); until(m, () => m.phase === 'runup'); m.aim = aim;
      const own = m.body.guardY; until(m, () => m.phase === 'flight' && m.now > m.path.timeAtX(1.7) - 0.25); return m.body.guardY - own;
    };
    assert.ok(went(true, -50) < -0.12, `seed ${seed}: across by ${went(true, -50).toFixed(2)} m`);
    assert.ok(went(true, 45) > 0.12, `seed ${seed}: away by ${went(true, 45).toFixed(2)} m`);
    assert.ok(Math.abs(went(false, -50)) < 0.02 && Math.abs(went(false, 45)) < 0.02, `seed ${seed}: he wanders about without being asked`);
  }
});

test('he still meets most of them, and with strokes that by the book he would not play', () => {
  const play = (attack: boolean): { met: number; wild: number; n: number } => {
    let met = 0, wild = 0, n = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const m = make({ format: 'nets', seed, attack }), ev: MatchEvent[] = [];
      until(m, () => m.phase === 'runup', ev); m.aim = [-60, -25, 10, 45, 165, -120][seed % 6];
      until(m, () => m.phase === 'flight', ev);
      const tHit = m.path.timeAtX(m.path.bounceX > 7.6 ? 1.0 : 1.7);
      until(m, () => m.now >= tHit - 0.21 || m.phase !== 'flight', ev);
      if (m.phase !== 'flight' || !m.swing('loft', 0.95)) continue;
      n++; if (m.body.swing && WILD.has(m.body.swing.kind)) wild++;
      until(m, () => m.phase === 'dead', ev); if (ev.some((e) => e.type === 'bat')) met++;
    }
    return { met, wild, n };
  };
  const all = play(true), book = play(false);
  assert.ok(all.n >= 10 && all.met >= all.n * 0.7, `met ${all.met} of ${all.n}`);
  assert.ok(all.wild >= all.n * 0.6 && all.wild >= book.wild, `${all.wild} of ${all.n} unorthodox, by the book ${book.wild}`);
});

test('of the computer\'s batters those who are known for it do it too, when runs are wanted, and nobody does in a Test', () => {
  assert.ok((SIGNATURE_BATTING.cilliers.bold ?? 0) > (SIGNATURE_BATTING.shenoy?.bold ?? 0), 'the wrong man walks about');
  const moves = (o: Partial<MatchSettings>): number => {
    let n = 0; const m = make({ humans: [false, false], ...o }); let last = '';
    until(m, () => { const now = `${m.match.innings.length}:${m.phase}`; if (m.phase === 'flight' && last !== now && Math.abs(m.body.guardY) > 0.12 && m.body.bold) n++; last = now; return n > 0 || m.phase === 'result'; }, [], 420); return n;
  };
  assert.ok(moves({ format: 't5', seed: 5, teams: ['rsa', 'aus'] }) > 0, 'nobody ever left his ground');
  assert.equal(moves({ format: 'test', seed: 5, teams: ['rsa', 'aus'] }), 0, 'somebody did in whites');
});
