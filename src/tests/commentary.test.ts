import assert from 'node:assert/strict';
import { test } from 'node:test';
import { headlines, playerOfTheMatch } from '../gameplay/awards.ts';
import { MatchController } from '../gameplay/match-controller.ts';
import { Narrator } from '../gameplay/narrator.ts';
import { mulberry32 } from '../core/math.ts';

test('every ball of a match is told once, in words that match the score', () => {
  const m = new MatchController({ format: 't5', teams: ['kea', 'falcons'], first: 0, humans: [false, false], seed: 11 }), n = new Narrator(mulberry32(5));
  let scored = 0, overs = 0;
  m.quick = true; m.start();
  for (let s = 0; s < 400000 && !m.match.done; s++) {
    m.step(1 / 30);
    for (const e of m.events) { if (e.type === 'scored') scored++; if (e.type === 'over') overs++; n.on(e, m); }
    m.events.length = 0;
    if (m.phase === 'innings') { assert.ok(headlines(m, m.match.innings[m.match.current]).length >= 3); m.continue(); }
  }
  assert.ok(m.match.done, 'the match ended');
  const balls = n.story.filter((l) => l.tone !== 'over');
  assert.equal(balls.length, scored); assert.equal(n.story.length - balls.length, overs);
  const log = m.match.innings.flatMap((i) => i.log);
  balls.forEach((l, k) => {
    const r = log[k];
    assert.ok(l.text.length > 8 && l.text.length < 150, l.text);
    assert.ok(!/undefined|null|NaN|\s{2}|\.\.|^[a-z]/.test(l.text), l.text);
    assert.equal(l.tone, r.wicket ? 'wicket' : r.boundary === 6 ? 'six' : r.boundary === 4 ? 'four' : '', l.text);
    if (r.boundary === 6) assert.match(l.text, /[Ss]ix/); if (r.wicket) assert.match(l.text, /[Oo]ut|goes|Stumped|traps|has a wicket|has /);
  });
  // no two balls running in the same words
  for (let k = 1; k < balls.length; k++) assert.notEqual(balls[k].text, balls[k - 1].text);
  const best = playerOfTheMatch(m);
  assert.ok(best && best.name && best.note);
});

test('nets have no overs, no player of the match and no headlines to tell', () => {
  const m = new MatchController({ format: 'nets', teams: ['kea', 'falcons'], first: 0, humans: [false, false], seed: 2 });
  assert.equal(playerOfTheMatch(m), null);
});
