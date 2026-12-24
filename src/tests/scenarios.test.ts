// The Test challenge: every scenario starts with a card that adds up, is judged fairly at its edges, and ends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from '../core/math.ts';
import { MatchController } from '../gameplay/match-controller.ts';
import type { MatchSettings } from '../gameplay/match-controller.ts';
import { FIELDS } from '../gameplay/fields.ts';
import { ballsOf } from '../gameplay/history.ts';
import { NATIONS } from '../gameplay/nations.ts';
import { Challenge, SCENARIOS, goalText, scenarioById, scenariosFor, settingsFor, starText, stateOfPlay, tell } from '../gameplay/scenarios.ts';
import type { Scenario, Verdict } from '../gameplay/scenarios.ts';
import { situation } from '../gameplay/situation.ts';
import { teamById } from '../gameplay/teams.ts';
import { createMatch, innings, lead, mayBowl, recordBall, setBowler, startOver, totalExtras } from '../physics/cricket-rules.ts';
import type { BallOutcome, Innings, Match } from '../physics/cricket-rules.ts';

const of = (id: string): Scenario => { const s = scenarioById(id); assert.ok(s, id); return s; };
const moments = SCENARIOS.filter((s) => s.goal.kind !== 'match');
const pairOf = (s: Scenario, k = 0): [string, string] => (s.theme ? [...s.theme] : [NATIONS[k % NATIONS.length].id, NATIONS[(k + 1 + (k % (NATIONS.length - 1))) % NATIONS.length].id]);
function begin(s: Scenario, k = 0): { m: Match; c: Challenge } {
  const p = pairOf(s, k), sides = [teamById(p[0]), teamById(p[1])] as const, m = createMatch('test', { teams: [sides[0].name, sides[1].name] });
  return { m, c: new Challenge(m, s, sides, 100 + k) };
}
/** One ball by the book, with a new bowler when the over asks for one. */
function ball(m: Match, o: BallOutcome): void {
  const i = innings(m);
  if (i.bowler < 0) { startOver(i); const side = teamById(m.teams[1 - i.side] === 'India' ? 'ind' : 'aus'); setBowler(m, side.players.filter((p) => p.bowl && mayBowl(m, p.id))[0].id); }
  recordBall(m, o);
}
function adds(i: Innings, what: string): void {
  assert.equal(i.batters.reduce((s, b) => s + b.runs, 0) + totalExtras(i), i.runs, `${what}: runs off the bat and extras make the total`);
  assert.equal(i.batters.filter((b) => b.out).length, i.wickets, `${what}: every wicket has a name`);
  assert.equal(i.bowlers.reduce((s, b) => s + b.balls, 0), i.balls, `${what}: every legal ball has a bowler`);
  assert.equal(i.bowlers.reduce((s, b) => s + b.runs, 0) + i.extras.byes + i.extras.legbyes, i.runs, `${what}: byes are not charged to the bowler`);
  assert.equal(i.batters.reduce((s, b) => s + b.balls, 0), i.balls + i.extras.noballs, `${what}: every ball was faced`);
  assert.equal(i.fow.length, i.wickets); assert.ok(i.fow.every((f, k) => !k || (f.runs >= i.fow[k - 1].runs && f.balls >= i.fow[k - 1].balls)), `${what}: wickets fall in order`);
  assert.equal(i.fow.reduce((s, f) => s + f.partnership, 0) + i.partnership.runs, i.runs, `${what}: the stands make the total`);
  assert.equal(new Set(i.batters.map((b) => b.id)).size, i.batters.length);
  assert.ok(i.batters.every((b) => b.runs >= 0 && b.balls >= 0 && b.fours * 4 + b.sixes * 6 <= b.runs), `${what}: boundaries are part of the runs`);
}

test('the list: every nation has plenty to choose from, and the words fit the numbers', () => {
  assert.equal(new Set(SCENARIOS.map((s) => s.id)).size, SCENARIOS.length);
  for (const a of NATIONS) for (const b of NATIONS) if (a !== b) { const list = scenariosFor(a.id, b.id); assert.ok(list.length >= 12); assert.ok(list.some((s) => s.you === 'bat') && list.some((s) => s.you === 'bowl')); }
  assert.ok(scenariosFor('ind', 'aus').filter((s) => s.theme).length >= 4 && scenariosFor('aus', 'ind').filter((s) => s.theme).length >= 4);
  for (const s of SCENARIOS) {
    const words = [s.label, s.when, tell(s.line, 'India', 'Australia'), goalText(s), ...starText(s)].join(' ');
    assert.ok(!/[\u2014{}]|undefined|NaN/.test(words), words);
    if (s.field) assert.ok(FIELDS.some((f) => f.id === s.field && f.ball === 'red'));
    if (s.stars) { const up = s.stars.by === 'hand' || s.stars.by === 'left' || s.stars.by === 'spare'; assert.ok(up ? s.stars.three > s.stars.two : s.stars.three < s.stars.two, `${s.id}: the third star is harder than the second`); }
    if (s.overs) assert.ok(s.overs >= 8 && s.overs <= 25, `${s.id} fits in a sitting`);
    if (s.goal.kind === 'match') continue;
    const { m } = begin(s), i = innings(m);
    assert.equal(i.side, s.you === 'bat' ? 0 : 1, `${s.id}: the player ${s.you}s`);
    assert.ok(stateOfPlay(s, teamById('ind'), teamById('aus')).length >= 2);
  }
  // what the sentence promises is what the scoreboard says
  const wants: Record<string, number> = { 'kohli-pant': 115, 'ashwin-jadeja': 72, 'cummins-lyon': 12, 'last-session': 100, 'last-wicket': 18, 'defend-85': 65, 'spin-web': 89 };
  for (const [id, need] of Object.entries(wants)) { const { m } = begin(of(id)), i = innings(m); assert.equal((i.target as number) - i.runs, need, id); }
  assert.equal(innings(begin(of('defend-85')).m).target, 86); assert.equal(-lead(begin(of('wrap-up')).m, 1), 60); assert.ok(lead(begin(of('follow-on')).m, 1) - 35 < 200 && lead(begin(of('follow-on')).m, 1) >= 200);
  assert.ok(lead(begin(of('lyon-last-day')).m, 0) > 0);
});

test('every scenario opens with scorecards that add up, whoever plays it', () => {
  for (const s of moments) for (let k = 0; k < 10; k++) {
    const { m, c } = begin(s, k), i = innings(m), what = `${s.id}/${k}`;
    m.innings.forEach((x, n) => { adds(x, `${what} innings ${n + 1}`); assert.equal(x.closed, x !== i, what); });
    assert.equal(m.innings.length, m.current + 1); assert.ok(!m.done && c.judge(m) === null, `${what} is still open`);
    assert.equal(i.target !== null, m.current === 3, 'a target belongs to the last innings');
    if (s.now) {
      const [set, fresh] = [i.batters[i.striker], i.batters[i.nonStriker]];
      assert.deepEqual([set.runs, set.balls, fresh.runs, fresh.balls], [...s.now.in.set, ...s.now.in.fresh]); assert.ok(!set.out && !fresh.out && set !== fresh);
      assert.equal(i.balls, ballsOf(s.now.overs)); assert.equal(i.balls % 6, 0, 'an over is about to begin');
    }
    const sit = situation(m, c.brief(m), 'pace'); assert.ok([sit.need, sit.hunt].every((v) => v === undefined || v === null || !Number.isNaN(v)));
  }
});

test('played by the book, every scenario ends, and the verdict agrees with the scoreboard', () => {
  const rng = mulberry32(5), seen = new Set<string>();
  for (const s of moments) for (let k = 0; k < 40; k++) {
    const { m, c } = begin(s.theme ? s : s, 0); let v: Verdict | null = null, n = 0;
    while (!(v = c.judge(m))) {
      assert.ok(!m.done, `${s.id}: the match ended (${m.result}) without a verdict`); assert.ok(++n < 900, `${s.id} never ends`);
      const u = rng(), hit = rng() < k / 80;
      ball(m, u < 0.05 ? { wicket: 'caught', fielder: 3 } : u < 0.07 ? { extra: 'wide' } : u < 0.09 ? { extra: 'noball', runs: 1 } : u < 0.11 ? { byes: 'legbye', runs: 1 } : hit ? { runs: 4, boundary: 4 } : { runs: Math.floor(rng() * 2.2) });
      const p = c.progress(m); assert.ok(p.done >= 0 && p.done <= 1 && !/NaN|Infinity|-\d/.test(p.main + p.side), `${s.id}: ${p.main}, ${p.side}`);
    }
    const i = innings(m); adds(i, s.id);
    assert.equal(v.stars > 0, v.outcome === 'won', s.id); assert.ok(v.text.length > 3);
    if (s.overs) assert.ok(i.balls - c.from.balls <= s.overs * 6);
    if (m.done && m.winner !== null) assert.equal(v.outcome === 'won', m.winner === 0, `${s.id}: ${v.text} / ${m.result}`);
    seen.add(`${s.goal.kind} ${v.outcome}`);
  }
  for (const kind of ['survive', 'chase', 'score', 'take', 'defend']) for (const end of ['won', 'lost']) assert.ok(seen.has(`${kind} ${end}`), `${kind} was never ${end}`);
  assert.ok(seen.has('chase drawn') && seen.has('take drawn'));
});

test('goals at their edges', () => {
  const dots = (m: Match, n: number): void => { for (let k = 0; k < n; k++) ball(m, {}); }, out: BallOutcome = { wicket: 'bowled' };
  // survival: the last ball of the last over, and not one before it; one wicket too many is the end
  { const s = of('first-morning'), { m, c } = begin(s); dots(m, 83); assert.equal(c.judge(m), null); dots(m, 1); assert.deepEqual([c.judge(m)?.outcome, c.judge(m)?.stars], ['won', 3]); }
  { const { m, c } = begin(of('first-morning')); ball(m, out); ball(m, out); assert.equal(c.judge(m), null, 'two may go'); ball(m, out); assert.equal(c.judge(m)?.outcome, 'lost'); }
  { const { m, c } = begin(of('first-morning')); ball(m, out); ball(m, out); dots(m, 82); assert.deepEqual([c.judge(m)?.outcome, c.judge(m)?.stars], ['won', 1]); }
  // saving a Test on the last day: the engine calls it a draw, the challenge a success
  { const { m, c } = begin(of('save-the-test')); dots(m, 89); assert.ok(!m.done); dots(m, 1); assert.ok(m.done && m.winner === null, 'a draw'); assert.equal(c.judge(m)?.outcome, 'won'); }
  // a chase: won by the ball that passes the target, a tie when the last wicket falls level, a draw when the time is gone
  { const { m, c } = begin(of('cummins-lyon')); for (let k = 0; k < 2; k++) ball(m, { runs: 4, boundary: 4 }); ball(m, { runs: 3 }); assert.equal(c.judge(m), null); ball(m, { extra: 'wide' }); assert.deepEqual([c.judge(m)?.outcome, c.judge(m)?.stars, m.winner], ['won', 3, 0]); }
  { const { m, c } = begin(of('last-wicket')); for (let k = 0; k < 4; k++) ball(m, { runs: 4, boundary: 4 }); ball(m, { runs: 1 }); ball(m, out); assert.equal(c.judge(m)?.outcome, 'drawn', 'level and all out is a tie'); assert.equal(m.winner, null); }
  { const { m, c } = begin(of('last-session')); dots(m, 144); assert.ok(m.done); assert.equal(c.judge(m)?.outcome, 'drawn'); }
  // so many runs, in so many balls
  { const { m, c } = begin(of('follow-on')); for (let k = 0; k < 8; k++) ball(m, { runs: 4, boundary: 4 }); ball(m, { runs: 2 }); assert.equal(c.judge(m), null, 'one short'); ball(m, { byes: 'bye', runs: 1 }); assert.deepEqual([c.judge(m)?.outcome, c.judge(m)?.stars], ['won', 3]); }
  { const { m, c } = begin(of('declaration')); dots(m, 60); assert.equal(c.judge(m)?.outcome, 'lost'); }
  // wickets: the last ball counts, a run too many does not wait for it
  { const s = of('bumrah-hour'), { m, c } = begin(s); ball(m, out); dots(m, (s.overs as number) * 6 - 2); assert.equal(c.judge(m), null); ball(m, out); assert.deepEqual([c.judge(m)?.outcome, c.judge(m)?.stars], ['won', 3]); }
  { const { m, c } = begin(of('wrap-up')); ball(m, out); for (let k = 0; k < 14; k++) ball(m, { runs: 4, boundary: 4 }); ball(m, { runs: 3 }); assert.equal(c.judge(m), null); ball(m, { runs: 1 }); assert.equal(c.judge(m)?.outcome, 'lost'); }
  { const { m, c } = begin(of('day-five-push')); dots(m, 96); assert.equal(c.judge(m)?.outcome, 'drawn', 'they held on'); }
  { const { m, c } = begin(of('defend-85')); for (let k = 0; k < 6; k++) ball(m, out); assert.deepEqual([c.judge(m)?.outcome, c.judge(m)?.stars], ['won', 3]); }
});

/** Two computer sides through the real controller. */
function simulate(o: Partial<MatchSettings>): { m: MatchController; balls: number; events: Set<string> } {
  const m = new MatchController({ humans: [false, false], difficulty: 0.5, ...o }), events = new Set<string>(), from = innings(m.match).balls;
  m.quick = true; m.start();
  let since = 0;
  while (m.phase !== 'result') { m.step(1 / 60); since += 1 / 60; for (const e of m.take()) { events.add(e.type); if (e.type === 'scored') since = 0; } assert.ok(since < 40, `stuck in ${m.phase}`); }
  return { m, balls: innings(m.match).balls - from, events };
}
const play = (s: Scenario, k: number, o: Partial<MatchSettings> = {}): ReturnType<typeof simulate> => { const [us, them] = pairOf(s, k); return simulate({ ...settingsFor(s, us, them, (k % 2) as 0 | 1), seed: 40 + k, ...o }); };

for (const id of ['bumrah-hour', 'cummins-lyon', 'follow-on', 'last-wicket', 'spin-web', 'wrap-up']) test(`played on the field by the computer: ${id}`, () => {
  const s = of(id), { m, balls } = play(s, 1), i = innings(m.match);
  assert.ok(m.match.done && m.verdict && m.challenge?.judge(m.match)?.outcome === m.verdict.outcome); assert.ok(balls > 0 && balls <= (s.overs ?? 80) * 6);
  assert.equal(m.match.format.ball, 'red'); adds(i, id);
});

test('the second new ball is taken after eighty overs', () => {
  const s = of('head-smith-stand'), { m, events } = play(s, 0, { seed: 3 }), i = innings(m.match);
  if (i.balls > 80 * 6) { assert.ok(events.has('newball')); assert.ok(m.cond.overs < 7, `ball ${m.cond.overs} overs old`); } else assert.ok(!events.has('newball') && m.cond.overs > 73);
});

test('whole games: twenty overs in whites is one innings each, and a Test runs its course', () => {
  const short = play(of('one-innings'), 0, { overs: 3, seed: 8 }); assert.equal(short.m.match.innings.length, 2); short.m.match.innings.forEach((i) => adds(i, 'short')); assert.ok(short.m.verdict);
  const m = new MatchController({ format: 'test', teams: ['kea', 'falcons'], sitting: 20, humans: [false, false] }).match; assert.deepEqual([m.format.overs, m.format.innings, m.format.ball, m.format.bowlerMax, m.order.length], [20, 1, 'red', 4, 2]);
  const full = play(of('full-test'), 1, { wickets: 1, seed: 12 }); assert.ok(full.m.match.done && full.m.verdict && full.m.match.innings.length >= 3); full.m.match.innings.forEach((i) => adds(i, 'full'));
});

test('declaring and the follow-on belong to a whole Test, and to its captain', () => {
  const t = (o: Partial<MatchSettings>): MatchController => { const m = new MatchController({ format: 'test', teams: ['ind', 'aus'], ...o }); m.start(); return m; };
  assert.ok(t({ humans: [true, false] }).canDeclare); assert.ok(!t({ ...settingsFor(of('declaration'), 'ind', 'aus'), humans: [true, false] }).canDeclare); assert.ok(!t({ sitting: 20 }).canDeclare); assert.ok(!t({ format: 't20' }).canDeclare);
  for (const ask of [true, null]) {
    const m = t({ humans: [true, false] }), x = m.match;
    innings(x).runs = 420; assert.ok(m.declare()); m.continue(); innings(x).runs = 100; innings(x).wickets = 9; innings(x).batters = Array.from({ length: 11 }, (_, id) => ({ id, runs: 0, balls: 0, fours: 0, sixes: 0, out: null })); innings(x).bowler = -1;
    recordBall(x, { wicket: 'bowled' }); m.phase = 'innings'; m.followOn = ask; m.continue();
    assert.equal(innings(x).side, ask ? 1 : 0, ask ? 'they bat again' : 'a captain who says nothing bats himself');
  }
});
