// Naming strokes, scoring with every extra and dismissal, strike, overs, innings, results, lbw and the fielding restrictions.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FORMATS, canFollowOn, chaseState, classifyShot, createMatch, declare, dismissalText, fieldAngle, fieldDirection, fieldPhase, innings, lbwVerdict, lineCall, makeBoundary, mayBowl, nextInnings,
  nonStrikerLine, oversText, recordBall, runsFromFielding, setBowler, strikerLine, totalExtras,
} from '../physics/cricket-rules.ts';
import type { BallOutcome, Match } from '../physics/cricket-rules.ts';

test('shot names from exit direction and bat', () => {
  const base = { contact: true, swung: true, face: 1, batAxis: [0, 0, -1], contactZ: 0.5, hand: 'right' as const, batSpeed: 20 };
  const at = (deg: number, sp = 30, elev = 0): number[] => { const a = (deg * Math.PI) / 180; return [Math.cos(a) * sp, -Math.sin(a) * sp, Math.tan((elev * Math.PI) / 180) * sp]; };
  const id = (o: Parameters<typeof classifyShot>[0]): string => classifyShot(o).id;
  assert.equal(id({ ...base, exit: at(2), exitSpeed: 30 }), 'straight-drive');
  assert.equal(id({ ...base, exit: at(55), exitSpeed: 30 }), 'cover-drive');
  assert.equal(id({ ...base, exit: at(-25), exitSpeed: 30 }), 'on-drive');
  assert.equal(id({ ...base, exit: at(55, 30, 30), exitSpeed: 34 }), 'lofted-cover-drive');
  const cross = { ...base, batAxis: [0, 0.9, -0.3] };
  assert.equal(id({ ...cross, exit: at(85), exitSpeed: 30 }), 'cut');
  assert.equal(id({ ...cross, exit: at(-80), exitSpeed: 30, contactZ: 1 }), 'pull');
  assert.equal(id({ ...cross, exit: at(-80), exitSpeed: 30, contactZ: 1.5 }), 'hook');
  assert.equal(id({ ...cross, exit: at(-80), exitSpeed: 25, contactZ: 0.3, lowStance: true }), 'sweep');
  assert.equal(id({ ...cross, exit: at(100), exitSpeed: 25, intent: 'reversesweep' }), 'reverse-sweep');
  assert.equal(id({ ...base, exit: at(-175, 20, 45), exitSpeed: 25, intent: 'scoop' }), 'scoop');
  assert.equal(classifyShot({ ...base, face: 2, exit: at(170), exitSpeed: 30 }).name, 'Outside edge');
  assert.equal(id({ contact: false, swung: true }), 'miss');
  assert.equal(id({ contact: false, swung: false }), 'leave');
  assert.equal(id({ ...base, hand: 'left', exit: [at(55)[0], -at(55)[1], 0], exitSpeed: 30 }), 'cover-drive');
  for (const h of ['right', 'left'] as const) for (const a of [-170, -90, -20, 0, 45, 130]) { const [x, y] = fieldDirection(a, h); assert.ok(Math.abs(fieldAngle(x, y, h) - a) < 1e-9); }
});

const T20 = (o = {}): Match => createMatch('t20', { teams: ['Kea', 'Tui'], ...o });
const run = (m: Match, ...os: BallOutcome[]): void => { for (const o of os) recordBall(m, o); };

test('scoring: runs, extras, wickets, overs, milestones and chases', () => {
  const m = createMatch('t5', { overs: 2, wickets: 3 });
  run(m, { runs: 4, boundary: 4 }, { extra: 'wide' }, { runs: 1 }, { wicket: 'bowled' });
  const i = innings(m);
  assert.deepEqual([i.runs, i.wickets, i.balls, oversText(i.balls)], [6, 1, 3, '0.3']);
  assert.deepEqual(i.over.map((b) => b.symbol), ['4', 'wd', '1', 'W']);
  run(m, { wicket: 'caught' });
  const r = recordBall(m, { wicket: 'caught' });
  assert.ok(r.inningsDone && !r.matchDone);
  const n = createMatch('nets');
  let ms: number | null = null;
  for (let k = 0; k < 9; k++) { ms = recordBall(n, { runs: 6, boundary: 6 }).milestone ?? ms; if (k === 5) assert.equal(innings(n).striker, 1); }
  assert.equal(ms, null, 'the strike changed hands at the end of the over');
  for (let k = 0; k < 40; k++) ms = recordBall(n, { runs: 6, boundary: 6 }).milestone ?? ms;
  assert.ok(ms !== null && !n.done, 'nets never end');
  const c = createMatch('chase', { target: 31, overs: 3 });
  assert.deepEqual({ ...chaseState(c), rate: 0 }, { need: 31, balls: 18, rate: 0 });
  for (let k = 0; k < 5; k++) recordBall(c, { runs: 6, boundary: 6 });
  const w = recordBall(c, { runs: 1 });
  assert.ok(w.matchDone && /Won/.test(c.result), c.result);
  assert.equal(runsFromFielding(1, 10), 0);
  assert.equal(runsFromFielding(4, 30), 1);
  assert.ok(runsFromFielding(9, 60) >= 2);
  const rope = makeBoundary();
  assert.ok(rope.k(10.06, 0) < 0.01 && rope.k(80.06, 0) > 1);
});

test('extras are charged to the right people', () => {
  const m = T20();
  setBowler(m, 9);
  run(m, { runs: 2, extra: 'wide' }, { runs: 1, extra: 'noball' }, { runs: 4, boundary: 4, extra: 'noball', byes: 'bye' }, { runs: 1, byes: 'legbye' }, { runs: 2, byes: 'bye' });
  const i = innings(m), b = i.bowlers[0];
  assert.deepEqual(i.extras, { wides: 3, noballs: 2, byes: 6, legbyes: 1 });
  assert.equal(i.runs, 3 + 2 + 5 + 1 + 2);
  assert.equal(totalExtras(i), 12);
  assert.equal(b.runs, 3 + 2 + 1, 'byes and leg-byes are not the bowler’s fault');
  assert.deepEqual([b.wides, b.noballs, b.balls], [1, 2, 2]);
  assert.equal(i.batters[0].runs + i.batters[1].runs, 1);
  assert.equal(i.batters[0].balls + i.batters[1].balls, 4, 'a wide is not a ball faced, a no-ball is');
  assert.deepEqual(i.over.map((x) => x.symbol), ['3wd', '1nb', '4nb', '1lb', '2b']);
});

test('strike: odd runs cross, the over swaps ends, extras run count too', () => {
  const m = T20(), i = innings(m);
  const on = (): number => strikerLine(i).id;
  run(m, { runs: 1 }); assert.equal(on(), 1);
  run(m, { runs: 2 }); assert.equal(on(), 1);
  run(m, { runs: 3 }); assert.equal(on(), 0);
  run(m, { runs: 1, extra: 'wide' }); assert.equal(on(), 1, 'one run on top of the wide');
  run(m, { extra: 'wide' }); assert.equal(on(), 1);
  run(m, { runs: 1, byes: 'legbye' }); assert.equal(on(), 0);
  run(m, {}); assert.equal(on(), 0);
  const last = recordBall(m, { runs: 1 });
  assert.ok(last.overDone);
  assert.equal(on(), 0, 'a single off the last ball keeps the strike');
});

test('a no-ball earns a free hit: only a run out counts off it', () => {
  const m = T20(), i = innings(m);
  run(m, { extra: 'noball', wicket: 'bowled' });
  assert.equal(i.wickets, 0);
  assert.ok(i.freeHit);
  run(m, { extra: 'wide' });
  assert.ok(i.freeHit, 'the free hit carries over an illegal ball');
  run(m, { wicket: 'caught' });
  assert.equal(i.wickets, 0);
  assert.ok(!i.freeHit);
  run(m, { extra: 'noball' }, { wicket: 'runout', runs: 1 });
  assert.equal(i.wickets, 1);
  assert.equal(createMatch('test').format.freeHit, false);
});

test('dismissals: bowled, caught, lbw, stumped and run out credit the right names', () => {
  const m = T20();
  setBowler(m, 8);
  run(m, { wicket: 'bowled' }, { wicket: 'caught', fielder: 3 }, { wicket: 'lbw' }, { extra: 'wide', wicket: 'stumped', fielder: 6 }, { wicket: 'runout', fielder: 4, runs: 1, who: 'nonStriker' });
  const i = innings(m), b = i.bowlers[0];
  assert.equal(i.wickets, 5);
  assert.equal(b.wickets, 4, 'a run out is nobody’s wicket');
  assert.equal(i.runs, 2, 'the wide, and the run completed before the run out');
  const name = (id: number): string => `P${id}`;
  assert.deepEqual(i.batters.filter((x) => x.out).map((x) => dismissalText(x.out, name)).sort(), ['b P8', 'c P3 b P8', 'lbw b P8', 'run out (P4)', 'st P6 b P8'].sort());
  assert.equal(i.fow.length, 5);
  assert.equal(dismissalText(null, name), 'not out');
});

test('run out: who goes and who faces next', () => {
  const a = T20(), i = innings(a);
  recordBall(a, { wicket: 'runout', who: 'nonStriker', runs: 0, atStrikersEnd: false });
  assert.equal(strikerLine(i).id, 0);
  assert.equal(nonStrikerLine(i).id, 2);
  recordBall(a, { wicket: 'runout', who: 'striker', runs: 1, atStrikersEnd: true });
  assert.ok(i.batters[0].out);
  assert.equal(strikerLine(i).id, 3, 'the new batter is at the danger end');
  assert.equal(nonStrikerLine(i).id, 2);
  assert.equal(i.batters[0].runs, 1);
});

test('hat-tricks, five-fors, maidens and spells', () => {
  const m = T20();
  setBowler(m, 7);
  run(m, { wicket: 'bowled' }, { wicket: 'lbw' });
  assert.equal(recordBall(m, { wicket: 'caught' }).bowlingFeat, 'hattrick');
  run(m, {}, {}, { runs: 1, byes: 'bye' });
  assert.equal(innings(m).bowlers[0].maidens, 1, 'a bye does not spoil a maiden');
  assert.ok(!mayBowl(m, 7), 'nobody bowls two overs in a row');
  assert.ok(mayBowl(m, 6));
  const t5 = createMatch('t5');
  setBowler(t5, 7); for (let k = 0; k < 6; k++) recordBall(t5, {});
  setBowler(t5, 8); for (let k = 0; k < 6; k++) recordBall(t5, {});
  assert.ok(!mayBowl(t5, 7), 'one over each in a T5');
});

const bowlOut = (m: Match, runs: number): void => { let left = runs; const i = innings(m), n = m.current; while (m.current === n && !i.closed && !m.done) { if (left > 0) { const r = Math.min(4, left); left -= r; recordBall(m, { runs: r === 4 ? 4 : r, boundary: r === 4 ? 4 : 0 }); } else recordBall(m, { wicket: 'bowled' }); } };

test('results: by runs, by wickets, tied, short of a target', () => {
  const a = T20();
  bowlOut(a, 120);
  nextInnings(a);
  assert.equal(innings(a).target, 121);
  bowlOut(a, 100);
  assert.equal(a.result, 'Kea won by 20 runs');
  assert.equal(a.winner, 0);
  const b = T20({ first: 1 });
  bowlOut(b, 40); nextInnings(b);
  run(b, { wicket: 'bowled' }, { wicket: 'bowled' });
  while (!b.done) recordBall(b, { runs: 6, boundary: 6 });
  assert.equal(b.result, 'Kea won by 8 wickets');
  const c = T20();
  bowlOut(c, 40); nextInnings(c); bowlOut(c, 40);
  assert.equal(c.result, 'Match tied');
  const d = createMatch('chase', { target: 50, overs: 1 });
  for (let k = 0; k < 6; k++) recordBall(d, { runs: 6, boundary: 6 });
  assert.equal(d.result, 'Fell 13 runs short');
  const s = createMatch('superover', { teams: ['Kea', 'Tui'] });
  for (let k = 0; k < 6; k++) recordBall(s, { runs: 2 });
  assert.ok(innings(s).closed);
  nextInnings(s);
  run(s, { wicket: 'bowled' }, { wicket: 'bowled' });
  assert.equal(s.result, 'Kea won by 12 runs', 'two wickets end a super over');
});

test('a Test match: four innings, a lead, the follow-on, a declaration, an innings win, a draw', () => {
  const m = createMatch('test', { teams: ['Kea', 'Tui'] });
  bowlOut(m, 420); nextInnings(m);
  bowlOut(m, 150);
  assert.ok(canFollowOn(m));
  nextInnings(m, true);
  assert.equal(innings(m).side, 1);
  bowlOut(m, 200);
  assert.ok(m.done);
  assert.equal(m.result, 'Kea won by an innings and 70 runs');
  const n = createMatch('test', { teams: ['Kea', 'Tui'] });
  bowlOut(n, 300); nextInnings(n); bowlOut(n, 280); nextInnings(n);
  for (let k = 0; k < 50; k++) recordBall(n, { runs: 4, boundary: 4 });
  declare(n);
  assert.ok(innings(n).declared && !n.done);
  nextInnings(n);
  assert.equal(innings(n).target, 221);
  n.oversBowled = 449.9;
  recordBall(n, {});
  assert.equal(n.result, 'Match drawn');
});

test('fielding restrictions follow the format', () => {
  assert.equal(fieldPhase(FORMATS.t20, 0).out, 2); assert.equal(fieldPhase(FORMATS.t20, 35).out, 2); assert.equal(fieldPhase(FORMATS.t20, 36).out, 5);
  assert.equal(fieldPhase(FORMATS.odi, 60).out, 4); assert.equal(fieldPhase(FORMATS.odi, 245).out, 5);
  assert.equal(fieldPhase(FORMATS.test, 500).out, 9); assert.equal(fieldPhase(FORMATS.t5, 11).out, 2); assert.equal(fieldPhase(FORMATS.t10, 18).out, 5);
});

test('every format is defined and starts cleanly', () => {
  for (const id of ['nets', 'superover', 't5', 't10', 't20', 'odi', 'test', 'chase', 'freeroam'] as const) {
    const m = createMatch(id);
    assert.equal(m.format.id, id);
    assert.equal(innings(m).runs, 0);
    assert.ok(m.format.reviews >= 0 && m.format.label.length > 2);
  }
  assert.equal(FORMATS.test.innings, 2); assert.equal(FORMATS.odi.overs, 50); assert.equal(FORMATS.t20.bowlerMax, 4);
});

test('lbw: pitching, impact and wickets', () => {
  const ok = { pitching: 'in-line', impact: 'in-line', wickets: 'hitting', stroke: true, bat: false } as const;
  assert.equal(lbwVerdict(ok).verdict, 'out');
  assert.equal(lbwVerdict({ ...ok, pitching: 'outside-off' }).verdict, 'out');
  assert.equal(lbwVerdict({ ...ok, pitching: 'full-toss' }).verdict, 'out');
  assert.equal(lbwVerdict({ ...ok, pitching: 'outside-leg' }).verdict, 'not-out');
  assert.equal(lbwVerdict({ ...ok, impact: 'outside-off' }).verdict, 'not-out');
  assert.equal(lbwVerdict({ ...ok, impact: 'outside-off', stroke: false }).verdict, 'out', 'no stroke offered');
  assert.equal(lbwVerdict({ ...ok, wickets: 'umpires-call' }).verdict, 'umpires-call');
  assert.equal(lbwVerdict({ ...ok, wickets: 'missing' }).verdict, 'not-out');
  assert.equal(lbwVerdict({ ...ok, bat: true }).verdict, 'not-out');
  assert.equal(lineCall(-0.05, 'right'), 'in-line'); assert.equal(lineCall(-0.2, 'right'), 'outside-off'); assert.equal(lineCall(-0.2, 'left'), 'outside-leg');
  assert.equal(lineCall(-0.13, 'right', true), 'umpires-call');
});
