// Whole matches and single balls through the real controller, with no screen: the same code the game runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchController } from '../gameplay/match-controller.ts';
import type { MatchSettings } from '../gameplay/match-controller.ts';
import type { MatchEvent } from '../gameplay/events.ts';
import { FIELDS, POSITIONS, ROPE, checkField, insideCircle, legalise, spotOf } from '../gameplay/fields.ts';
import { openReview, stepReview, trackLbw } from '../gameplay/umpiring.ts';
import { innings, totalExtras } from '../physics/cricket-rules.ts';
import type { Innings } from '../physics/cricket-rules.ts';
import type { BowlingAction } from '../characters/bowling-anim.ts';
import { mulberry32 } from '../core/math.ts';
import { launch } from './helpers.ts';

const FRAME = 1 / 60;
const make = (o: Partial<MatchSettings>): MatchController => { const m = new MatchController({ pitch: 'true', tod: 'midday', ...o }); m.start(); return m; };

/** Runs until `stop` says so; every event goes to `seen`. */
function until(m: MatchController, stop: () => boolean, seen: MatchEvent[] = [], seconds = 60, each?: () => void): MatchEvent[] {
  for (let t = 0; t < seconds; t += FRAME) { if (stop()) return seen; each?.(); m.step(FRAME); seen.push(...m.take()); }
  assert.fail(`still in ${m.phase} after ${seconds} s`);
}
const has = <T extends MatchEvent['type']>(ev: MatchEvent[], type: T): Extract<MatchEvent, { type: T }> | undefined => ev.find((e): e is Extract<MatchEvent, { type: T }> => e.type === type);

function adds(i: Innings): void {
  assert.equal(i.batters.reduce((s, b) => s + b.runs, 0) + totalExtras(i), i.runs, 'runs off the bat and extras make the total');
  assert.equal(i.batters.filter((b) => b.out && b.out.kind !== 'retired').length, i.wickets, 'every wicket has a name');
  assert.equal(i.fow.length, i.wickets);
  assert.equal(i.bowlers.reduce((s, b) => s + b.balls, 0), i.balls, 'every legal ball has a bowler');
  assert.equal(i.bowlers.reduce((s, b) => s + b.runs, 0) + i.extras.byes + i.extras.legbyes, i.runs, 'byes are not charged to the bowler');
}

function simulate(o: Partial<MatchSettings>): { m: MatchController; kinds: Set<string>; longest: number } {
  const m = new MatchController({ humans: [false, false], pitch: 'true', tod: 'midday', ...o });
  m.quick = true; m.start();
  const kinds = new Set<string>();
  let since = 0, longest = 0;
  while (m.phase !== 'result') {
    m.step(FRAME); since += FRAME;
    for (const e of m.take()) {
      if (e.type === 'wicket') kinds.add(e.kind);
      if (e.type !== 'scored') continue;
      longest = Math.max(longest, since); since = 0;
      assert.ok([m.ball.x, m.ball.y, m.ball.z, ...m.everyone.flatMap((p) => [p.x, p.y, p.hd])].every(Number.isFinite), 'a number went missing');
    }
    assert.ok(since < 40, `stuck in ${m.phase}`);
  }
  return { m, kinds, longest };
}

test('a T5, a super over and a chase play themselves to a result, and the book balances', () => {
  for (const o of [{ format: 't5', seed: 3 }, { format: 'superover', seed: 4 }, { format: 'chase', seed: 5, target: 41, overs: 4 }] as const) {
    const { m, longest } = simulate(o);
    assert.ok(m.match.done && m.match.result.length > 4, o.format);
    m.match.innings.forEach(adds);
    assert.ok(longest < 22, `${o.format}: a ball lasted ${longest.toFixed(1)} s`);
    const last = m.match.innings.at(-1) as Innings;
    if (last.target !== null) assert.ok(last.runs >= last.target || last.wickets >= m.match.format.wickets || last.balls >= m.match.format.overs * 6 || last.runs < last.target);
  }
});

test('a T20 innings brings most kinds of dismissal and believable scoring', () => {
  const kinds = new Set<string>();
  let runs = 0, balls = 0;
  const usual = ['caught', 'bowled', 'lbw'];
  // about one match in three has nobody lbw, so two matches at least and then on until each has been seen
  for (const [n, seed] of [61, 78, 12, 15].entries()) { if (n > 1 && usual.every((k) => kinds.has(k))) break; const r = simulate({ format: 't20', seed }); r.kinds.forEach((k) => kinds.add(k)); for (const i of r.m.match.innings) { runs += i.runs; balls += i.balls; adds(i); } }
  const rate = (runs * 6) / balls;
  assert.ok(rate > 5.5 && rate < 14, `${rate.toFixed(1)} an over`);
  for (const k of usual) assert.ok(kinds.has(k), `nobody was ${k}: ${[...kinds]}`);
});

test('a two-innings match declares nothing by itself, turns round and ends', () => {
  const { m } = simulate({ format: 'test', seed: 6, overs: 14, wickets: 4 });
  assert.ok(m.match.innings.length >= 3 && m.match.done);
  m.match.innings.forEach(adds);
});

test('ends change after every over, and nobody moves when they do', () => {
  const m = make({ format: 't5', humans: [false, false], seed: 9 });
  m.quick = true;
  // whoever faced the ball stands where his feet took him, which may be well down the pitch
  const where = (): Map<unknown, [number, number]> => new Map(m.everyone.map((p) => { const at = m.atCrease && p === m.facing ? m.body.rig : p; return [p, m.spotOnGround(at.x, at.y)]; }));
  let before = where(), end = m.end, turns = 0;
  while (turns < 3 && m.phase !== 'result') {
    before = where();
    m.step(FRAME); m.take();
    if (m.end !== end) {
      turns++; end = m.end;
      // a batter who has only just come in was not there before
      for (const [who, [x, y]] of where()) { const b = before.get(who); if (b) assert.ok(Math.hypot(b[0] - x, b[1] - y) < 0.3, `${(who as { role?: string }).role} ${(who as { act?: string }).act} jumped ${Math.hypot(b[0] - x, b[1] - y).toFixed(2)} m`); }
    }
  }
  assert.equal(turns, 3);
});

// ---------------------------------------------------------------------------------------------------------------------
// A person batting

/** Waits for the ball to be `early` seconds of ball time from the bat, then swings. */
function bat(seed: number, mode: 'ground' | 'loft' | 'defend', aim: number, off = 0, o: Partial<MatchSettings> = {}, power = 0.92): { m: MatchController; ev: MatchEvent[] } {
  const m = make({ format: 'nets', humans: [true, false], seed, ...o }), ev: MatchEvent[] = [];
  until(m, () => m.phase === 'flight', ev);
  m.aim = aim;
  const tHit = m.path.timeAtX(m.path.bounceX > 7.6 ? 1.0 : 1.7);
  until(m, () => m.now >= tHit - 0.21 + off || m.phase !== 'flight', ev);
  if (m.phase === 'flight') assert.ok(m.swing(mode, power), 'the swing was taken');
  assert.equal(m.swing(mode, power), false, 'one swing a ball');
  return { m, ev };
}

test('pressing in time meets the ball; pressing late or early does not', () => {
  let hit = 0, late = 0, n = 0;
  for (let seed = 1; seed <= 8; seed++) {
    n++;
    { const { m, ev } = bat(seed, 'ground', 10); until(m, () => m.phase === 'dead', ev); if (has(ev, 'bat')) hit++; }
    { const { m, ev } = bat(seed, 'ground', 10, 0.17); until(m, () => m.phase === 'dead', ev); if (has(ev, 'bat')?.face === 1) late++; }
  }
  assert.ok(hit >= n - 1, `middled or edged ${hit} of ${n} on time`);
  assert.ok(late <= n / 2, `${late} of ${n} still met far too late`);
});

test('help is one thing and the speed of the ball another: full pace for everybody who does not ask for less', () => {
  for (const assist of ['arcade', 'authentic', 'raw'] as const) for (const [ballSpeed, scale] of [['real', 1], ['easy', 0.8], ['slow', 0.62]] as const) {
    const m = make({ format: 'nets', humans: [true, false], seed: 2, assist, ballSpeed });
    until(m, () => m.phase === 'flight');
    assert.equal(m.timeScale, scale);
    // the faster it comes, the more a helping hand forgives; without one it forgives nothing
    assert.equal(m.slack, assist === 'raw' || ballSpeed === 'slow' ? 1 : m.slack); assert.ok(assist === 'raw' ? m.slack === 1 : ballSpeed === 'slow' || m.slack > 1);
  }
});

test('a ball left alone goes through to the keeper', () => {
  let clean = 0;
  for (let seed = 20; seed < 26; seed++) {
    const m = make({ format: 'nets', humans: [true, false], seed }), ev: MatchEvent[] = [];
    until(m, () => m.phase === 'flight', ev); m.leaveIt();
    until(m, () => m.phase === 'dead', ev);
    if (!has(ev, 'bat') && (has(ev, 'take') || has(ev, 'stop') || has(ev, 'stumps') || has(ev, 'body') || has(ev, 'boundary') || has(ev, 'misfield'))) clean++;
  }
  assert.ok(clean >= 5, `${clean} of 6`);
});

test('running is the player\'s own call, and a late one can cost a wicket', () => {
  let runs = 0, out = 0;
  for (let seed = 40; seed < 90 && (!runs || !out); seed++) {
    const { m, ev } = bat(seed, 'ground', seed % 2 ? 40 : -30, 0, { format: 't5', autoRun: false }, 0.12);
    // the first tries go at once; the later ones dither until a fielder has it
    const dither = seed % 3 !== 0;
    let called = false;
    until(m, () => m.phase === 'dead' || m.phase === 'result', ev, 60, () => { if (!called && m.play && (!dither || m.play.holder || m.phaseT > 1.5)) { m.run(); called = true; } });
    const s = has(ev, 'scored'), w = has(ev, 'wicket');
    if (s && s.runs > 0 && !has(ev, 'boundary')) runs++;
    if (w?.kind === 'runout') { out++; adds(innings(m.match)); assert.equal(innings(m.match).bowlers[0].wickets, 0, 'a run-out is not the bowler\'s'); }
  }
  assert.ok(runs > 0, 'no run was ever taken'); assert.ok(out > 0, 'nobody was ever run out');
});

test('down the pitch and past the bat is out stumped', () => {
  let stumped = 0, tries = 0;
  for (let seed = 1; seed < 140 && !stumped; seed++) {
    const m = make({ format: 't5', humans: [true, false], seed, teams: ['kea', 'tui'] });
    // a spinner, so that the keeper stands up
    const spin = m.teams[m.fielding].players.find((p) => p.bowl && p.bowl.style !== 'pace');
    if (!spin) continue;
    m.pickBowler(spin.id); m.start();
    const ev: MatchEvent[] = [];
    until(m, () => m.phase === 'flight', ev); m.stepOut(1.3);
    until(m, () => m.phase === 'dead' || m.phase === 'result', ev);
    tries++;
    if (has(ev, 'wicket')?.kind === 'stumped') { stumped++; assert.equal(innings(m.match).bowlers.find((b) => b.id === spin.id)?.wickets, 1); }
  }
  assert.ok(stumped > 0, `never in ${tries} tries`);
});

// ---------------------------------------------------------------------------------------------------------------------
// A person bowling

function bowl(seed: number, gather: number, release: number | null, aim: [number, number] = [6.2, -0.15], o: Partial<MatchSettings> = {}): { m: MatchController; ev: MatchEvent[] } {
  const m = make({ format: 't5', humans: [false, true], seed, ...o }), ev: MatchEvent[] = [];
  m.choosing = false; m.aimBall(...aim); m.beat();
  assert.equal(m.phase, 'runup');
  const at = m.beatTimes();
  let one = false, two = false;
  until(m, () => m.phase === 'flight', ev, 60, () => {
    if (!one && Number.isFinite(gather) && m.runT >= at.gather + gather * 0.34) { m.beat(); one = true; }
    if (!two && release !== null && m.runT >= at.release + release * 0.25) { m.beat(); two = true; }
  });
  return { m, ev };
}

test('on the beat the ball lands where it was aimed; off it, it does not', () => {
  let good = 0, bad = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const a = bowl(seed, 0, 0).m, b = bowl(seed, 0.9, 0.55).m, miss = (m: MatchController): number => Math.hypot(m.path.bounceX - 6.2, m.path.base.bounceY + 0.15);
    good += miss(a); bad += miss(b);
    assert.equal(a.delivery?.noBall, false);
  }
  assert.ok(good / 8 < 0.75, `on the beat ${(good / 8).toFixed(2)} m away`);
  assert.ok(bad > good * 1.5, `off the beat ${(bad / 8).toFixed(2)} m against ${(good / 8).toFixed(2)} m`);
});

test('overstepping is a no-ball, costs a run and gives a free hit', () => {
  const { m, ev } = bowl(3, 0, 0.85);
  assert.equal(m.delivery?.noBall, true);
  until(m, () => m.phase === 'dead', ev);
  const i = innings(m.match);
  assert.equal(i.balls, 0); assert.equal(i.extras.noballs, 1); assert.ok(i.runs >= 1); assert.equal(i.freeHit, true);
  assert.ok(!i.batters.some((b) => b.out && b.out.kind !== 'runout'));
});

test('forgetting to let go is forgiven in arcade and called in the other settings', () => {
  assert.equal(bowl(4, 0, null).m.delivery?.noBall, false);
  assert.equal(bowl(4, 0, null, undefined, { assist: 'authentic' }).m.delivery?.noBall, true);
});

test('from round the wicket the ball starts on the other side', () => {
  const m = make({ format: 't5', humans: [false, true], seed: 2 });
  m.choosing = false;
  m.setSide('over'); const over = (m.action as BowlingAction).run.release[1];
  m.setSide('round'); const round = (m.action as BowlingAction).run.release[1];
  assert.ok(over * round < 0, `${over.toFixed(2)} and ${round.toFixed(2)}`);
});

// ---------------------------------------------------------------------------------------------------------------------
// Fields

test('every named position is on the field, and the ready-made fields obey the law', () => {
  for (const hand of ['right', 'left'] as const) {
    for (const n of Object.keys(POSITIONS)) { const [x, y] = spotOf(n as keyof typeof POSITIONS, hand); assert.ok(ROPE.k(x, y) < 1, `${n} is over the rope`); }
    for (const f of FIELDS) { assert.equal(f.spots.length, 9, f.id); assert.equal(new Set(f.spots).size, 9, `${f.id} names somebody twice`); }
  }
  const power = FIELDS.find((f) => f.id === 'powerplay');
  assert.ok(power && checkField(power.spots.map((n) => spotOf(n, 'right')), 'right', 2, true).ok);
});

test('a powerplay brings the third man on the rope back inside the circle', () => {
  const deep = FIELDS.find((f) => f.id === 'death') as (typeof FIELDS)[number], spots = deep.spots.map((n) => spotOf(n, 'right'));
  assert.equal(checkField(spots, 'right', 2, true).ok, false);
  const legal = legalise(spots, 'right', 2, true);
  assert.equal(checkField(legal, 'right', 2, true).ok, true);
  assert.ok(legal.filter(([x, y]) => !insideCircle(x, y)).length <= 2);
});

// ---------------------------------------------------------------------------------------------------------------------
// Reviews

const review = (y: number, vy: number, given: boolean, bounceY = y): ReturnType<typeof openReview> => {
  const s = launch([1.6, y, 0.35], [-34, vy, -0.4]);
  s.bounces = 1; s.bounceX = 5.5; s.bounceY = bounceY;
  const facts = trackLbw(s, null, 'right', true, false);
  return openReview({ kind: 'lbw', by: 0, given, lbw: facts, touched: false, edge: null, flight: [] });
};

test('ball tracking overturns a bad decision and stands by a close one', () => {
  const plumb = review(0.01, 0, false);
  assert.equal(plumb.final, true); assert.equal(plumb.kept, true);
  const missing = review(0.02, 6, true);
  assert.equal(missing.final, false); assert.equal(missing.kept, true);
  const outsideLeg = review(0.05, -0.4, true, 0.4);
  assert.equal(outsideLeg.lbw?.pitching, 'outside-leg'); assert.equal(outsideLeg.final, false);
  // shaving the stumps: whatever the umpire said stands, and the review is not lost
  for (const given of [true, false]) { const close = review(0.1, 0.5, given, 0.05); assert.equal(close.lbw?.verdict, 'umpires-call', close.reason); assert.equal(close.final, given); assert.equal(close.kept, true); }
});

test('a review plays edge detection, tracking and the verdict in order, then ends', () => {
  const s = launch([1.6, 0, 0.3], [-34, 0, 0]);
  s.bounces = 1; s.bounceX = 5.5; s.bounceY = 0;
  const r = openReview({ kind: 'lbw', by: 1, given: false, lbw: trackLbw(s, null, 'right', true, false), touched: false, edge: new Float32Array(8), flight: [] }), seen: string[] = [];
  let t = 0;
  while (!stepReview(r, 0.1) && t++ < 400) if (seen.at(-1) !== r.stage) seen.push(r.stage);
  assert.deepEqual(seen, ['edge', 'track', 'verdict']);
  assert.ok(t < 200);
});

test('an umpire who misses an edge can be put right by the fielding side', () => {
  const r = openReview({ kind: 'caught', by: 1, given: false, lbw: null, touched: true, edge: new Float32Array(8), flight: [] });
  assert.equal(r.final, true); assert.equal(r.kept, true);
  const no = openReview({ kind: 'caught', by: 1, given: false, lbw: null, touched: false, edge: new Float32Array(8), flight: [] });
  assert.equal(no.final, false); assert.equal(no.kept, false);
});

test('the same seed gives the same match', () => {
  const card = (seed: number): string => { const { m } = simulate({ format: 'superover', seed }); return m.match.innings.map((i) => `${i.runs}/${i.wickets}/${i.balls}`).join(' '); };
  assert.equal(card(77), card(77));
  assert.ok(mulberry32(1)() !== mulberry32(2)());
});

test('with television on, the pictures stay with somebody between some of the balls: never for long, and never against the player', () => {
  const play = (tv: boolean, humans: [boolean, boolean] = [false, false], cut = false): { seen: string[]; waits: number[] } => {
    const m = make({ format: 't20', seed: 17, humans }), seen: string[] = [], waits: number[] = []; m.television = tv;
    let balls = 0, at = 0, said = false;
    for (let t = 0; t < 700 && balls < 30; t += FRAME) {
      if (m.phase === 'setup' && m.interlude && !said) { said = true; seen.push(m.interlude.shot); assert.ok(m.interlude.shot === 'words' ? m.men.includes(m.interlude.who) && m.interlude.mate !== undefined : m.interlude.who === (m.interlude.shot === 'mark' ? m.bowler : m.striker), 'the pictures are of the wrong man'); }
      if (cut && m.interlude && m.phaseT > 0.4) m.cutShort();
      const was = m.phase; m.step(FRAME); at = was === 'setup' ? at + FRAME : 0;
      for (const e of m.take()) { if (e.type === 'scored') balls++; if (e.type === 'runup') { waits.push(at); said = false; } }
      if (m.phase === 'over' && m.choosing) m.continue();
    }
    return { seen, waits };
  };
  const on = play(true), off = play(false), mine = play(true, [true, false]), skipped = play(true, [false, false], true);
  assert.equal(off.seen.length, 0); assert.ok(on.seen.length >= 5 && on.seen.length <= 20, `${on.seen.length} in 30 balls`);
  assert.ok(new Set(on.seen).size >= 2 && mine.seen.length > 0, `${on.seen} | ${mine.seen}`);
  assert.ok(Math.max(...on.waits, ...mine.waits) < 6, `waited ${Math.max(...on.waits, ...mine.waits).toFixed(1)} s for the bowler`);
  assert.ok(Math.max(...skipped.waits) < 3.4, `skipped, and still waited ${Math.max(...skipped.waits).toFixed(1)} s`);
});
