import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MatchController } from '../gameplay/match-controller.ts';
import type { MatchSettings } from '../gameplay/match-controller.ts';
import { pack, unpack } from '../gameplay/saved.ts';
import type { MatchState } from '../gameplay/saved.ts';
import { SCENARIOS, settingsFor } from '../gameplay/scenarios.ts';

const run = (m: MatchController, until: () => boolean): void => { for (let s = 0; s < 900000 && !until(); s++) { m.step(1 / 30); m.events.length = 0; if (m.phase === 'innings' && !until()) m.continue(); } };
const away = (state: MatchState): MatchState => { const s = unpack(pack({ version: 1, at: '2026-01-01', part: 'both', state, story: [] })); assert.ok(s); return s.state; };
const adds = (m: MatchController): void => {
  for (const i of m.match.innings) {
    const e = i.extras, bat = i.batters.reduce((n, b) => n + b.runs, 0), x = e.wides + e.noballs + e.byes + e.legbyes;
    assert.equal(bat + x, i.runs, 'the batters and the extras make the total');
    assert.equal(i.bowlers.reduce((n, b) => n + b.balls, 0), i.balls, 'the bowlers have bowled the balls');
    assert.equal(i.bowlers.reduce((n, b) => n + b.runs, 0) + e.byes + e.legbyes, i.runs, 'and conceded the runs');
    assert.equal(i.fow.length, i.wickets);
  }
};
const start = (s: Partial<MatchSettings>): MatchController => { const m = new MatchController({ teams: ['kea', 'falcons'], first: 0, humans: [false, false], ...s }); m.quick = true; m.start(); return m; };

test('a match put away in the middle of an over goes on from the next ball', () => {
  const m = start({ format: 't5', seed: 4 }), inn = (): (typeof m.match.innings)[0] => m.match.innings[0];
  run(m, () => m.phase === 'setup' && inn().balls >= 15 && inn().over.length === 3);
  const s = m.state(); assert.ok(s);
  const n = new MatchController(away(s).settings); n.quick = true; n.resume(away(s));
  assert.equal(n.match.format.overs, 5); assert.equal(n.match.format.matchOvers, m.match.format.matchOvers, 'no limit stays no limit');
  assert.deepEqual([n.match.innings[0].runs, n.match.innings[0].wickets, n.match.innings[0].balls, n.match.innings[0].over.length], [inn().runs, inn().wickets, inn().balls, 3]);
  assert.equal(n.bowler.player?.name, m.bowler.player?.name, 'the same bowler finishes his over');
  assert.equal(n.striker.player?.name, m.striker.player?.name); assert.equal(n.end, m.end); assert.ok(Math.abs(n.cond.overs - m.cond.overs) < 1e-3);
  run(n, () => n.match.done);
  assert.ok(n.match.done && n.match.result); adds(n);
  assert.ok(n.match.innings[0].bowlers.every((b) => b.balls <= n.match.format.bowlerMax * 6), 'nobody bowls more than he may');
});

test('put away between innings, the other side still has to bat; two innings each work as well', () => {
  const m = start({ format: 't5', seed: 9 });
  run(m, () => m.phase === 'innings');
  const n = start({ format: 't5', seed: 9 }); n.resume(away(m.state() as MatchState));
  assert.equal(n.phase, 'innings'); assert.equal(n.match.current, 0);
  n.continue();
  assert.equal(n.match.innings[1].target, m.match.innings[0].runs + 1);
  run(n, () => n.match.done); assert.ok(n.match.done); adds(n);

  const t = start({ format: 'test', seed: 3 });
  run(t, () => t.phase === 'setup' && t.match.innings[0].balls >= 130);
  const u = start({ format: 'test', seed: 3 }); u.resume(away(t.state() as MatchState));
  assert.ok(Math.abs(u.pitch.state().overs - t.pitch.state().overs) < 1e-3); assert.equal(u.match.format.overs, Infinity);
  const was = u.match.innings[0].balls; run(u, () => u.match.innings[0].balls >= was + 30); adds(u);
});

test('a person who bowls is still asked who has the next over', () => {
  const m = new MatchController({ format: 't5', teams: ['kea', 'falcons'], first: 1, humans: [true, false], seed: 5 });
  assert.ok(m.choosing);
  const n = new MatchController(away(m.state() as MatchState).settings); n.resume(away(m.state() as MatchState));
  assert.ok(n.choosing && n.humanBowls); n.pickBowler(n.suggest().id); assert.ok(!n.choosing);
});

test('a challenge put away keeps its goal, and is judged from where it began', () => {
  for (const s of SCENARIOS.filter((x) => x.goal.kind !== 'match')) {
    const m = start({ ...settingsFor(s, 'ind', 'aus', 0), humans: [false, false], seed: 21 } as Partial<MatchSettings>), at = (): number => m.match.innings[m.match.current].balls, was = at();
    run(m, () => m.phase === 'setup' && at() >= was + 8);
    if (m.phase !== 'setup') continue;
    const saved = away(m.state() as MatchState), n = new MatchController(saved.settings); n.quick = true; n.resume(saved);
    assert.deepEqual(n.challenge?.from, m.challenge?.from, s.id); assert.equal(n.challenge?.left(n.match), m.challenge?.left(m.match), s.id);
    assert.deepEqual([n.match.current, n.match.order, n.match.innings.map((i) => [i.side, i.runs, i.wickets, i.balls, i.target])], [m.match.current, m.match.order, m.match.innings.map((i) => [i.side, i.runs, i.wickets, i.balls, i.target])], s.id);
    assert.equal(n.fieldId, m.fieldId);
  }
  const s = SCENARIOS.find((x) => x.overs && x.overs <= 20 && x.goal.kind !== 'match') ?? SCENARIOS[0];
  const m = start({ ...settingsFor(s, 'ind', 'aus', 0), humans: [false, false], seed: 21 } as Partial<MatchSettings>); run(m, () => m.phase === 'setup' && m.match.innings[m.match.current].over.length === 2);
  const n = new MatchController(away(m.state() as MatchState).settings); n.quick = true; n.resume(away(m.state() as MatchState)); run(n, () => n.verdict !== null || n.match.done);
  assert.ok(n.verdict, 'it ends with a verdict');
});

test('a field set by hand stands as it was left, for a left-hander too', () => {
  for (const id of ['ind', 'nzl']) {
    const m = new MatchController({ format: 'test', teams: [id, 'rsa'], first: 0, humans: [false, true], seed: 11 }); m.pickBowler(m.suggest().id); m.start();
    m.placeField(m.spots.map(([x, y], i): [number, number] => (i === 5 ? [x + 3, y] : [x, y])), true); const spots = structuredClone(m.spots);
    const n = new MatchController(away(m.state() as MatchState).settings); n.resume(away(m.state() as MatchState));
    assert.equal(n.hand, 'left'); assert.ok(n.custom);
    n.spots.forEach(([x, y], i) => assert.ok(Math.hypot(x - spots[i][0], y - spots[i][1]) < 0.01, `${id} ${i}`));
  }
});

test('nothing is put away in the middle of a ball, and damaged storage is no match', () => {
  const m = start({ format: 't5', seed: 4 });
  run(m, () => m.phase === 'flight'); assert.equal(m.state(), null);
  for (const t of [null, '', '{}', '{"version":1}', 'nonsense', '{"version":2,"state":{}}']) assert.equal(unpack(t), null);
});
