import assert from 'node:assert/strict';
import test from 'node:test';
import { KEY_ROWS, PAIRS, STROKE_KEYS, callStroke, nameOf } from '../gameplay/stroke-keys.ts';
import type { StrokeKey, Wish } from '../gameplay/stroke-keys.ts';
import type { BallRead, StrokeKind } from '../physics/cricket-swing.ts';
import { STROKES } from '../physics/cricket-swing.ts';

/** Balls as a batter sees them: line in metres outside off (+), height as it reaches him, and where it pitches. */
const full: BallRead = { line: 0.2, height: 0.35, spin: false, bounceX: 4, speed: 34 } as BallRead, short = { ...full, height: 1.0, bounceX: 9.5 }, chest = { ...full, line: -0.05, height: 1.5, bounceX: 11 }, legSide = { ...full, line: -0.15 }, wide = { ...short, line: 0.55 };
const AHEAD: Wish = { aim: 0, foot: 'auto' };
const by = (keys: string, b: BallRead, w: Partial<Wish> = {}): ReturnType<typeof callStroke> => {
  const codes = Object.fromEntries(KEY_ROWS.flat().map(([k, code]) => [k, STROKE_KEYS[code]]));
  return callStroke(new Set(keys.split(' ').map((k) => codes[k] as StrokeKey)), { ...AHEAD, ...w }, b);
};
const kind = (keys: string, b: BallRead, w: Partial<Wish> = {}): StrokeKind | undefined => by(keys, b, w)?.stroke.kind;

test('each key is the stroke it says, to a ball that allows it', () => {
  assert.equal(kind('U', short), 'pull'); assert.equal(kind('O', full), 'coverdrive'); assert.equal(kind('N', full), 'sweep'); assert.equal(kind('M', legSide), 'flick'); assert.equal(kind(',', wide), 'cut');
  assert.equal(kind('L', full), 'defence'); assert.equal(kind('L', short), 'backdefence');
  assert.equal(kind('J', full), 'drive'); assert.equal(kind('K', full), 'loft');
  const push = by('I', full); assert.ok(push && push.stroke.power < 0.2 && push.stroke.loft < 0.1, 'a push is soft and on the ground');
  assert.equal(callStroke(new Set(), AHEAD, full), null, 'no key, no stroke');
});

test('a second key makes another stroke of it, in either order', () => {
  const want: [string, BallRead, StrokeKind][] = [['U K', short, 'pull'], ['O K', full, 'insideout'], ['M K', legSide, 'pickup'], ['N K', full, 'slogsweep'], [', K', wide, 'uppercut'], ['U L', short, 'jab'], ['M L', legSide, 'glance'], ['N L', full, 'paddle'], [', L', wide, 'latecut'],
    ['U J', short, 'swat'], ['O ,', full, 'squaredrive'], ['N ,', full, 'reversesweep'], ['N O', full, 'switchhit'], ['N M', full, 'scoop'], ['M ,', full, 'reverseramp']];
  for (const [keys, ball, stroke] of want) for (const k of [keys, keys.split(' ').reverse().join(' ')]) assert.equal(kind(k, ball), stroke, k);
  assert.ok((by('U K', short)?.stroke.loft ?? 0) > 0.9 && (by('U', short)?.stroke.loft ?? 1) < 0.1, 'the loft key lifts the pull');
  const soft = by('O L', full), hard = by('O', full); assert.ok(soft && hard && soft.stroke.kind === 'coverdrive' && soft.stroke.power < 0.3 && hard.stroke.power > 0.9, 'soft hands through the covers');
  const all = by('J K', full); assert.ok(all && all.stroke.power === 1 && all.stroke.loft > 0.9, 'both together is everything');
});

test('every pair on the page of controls does what it says there', () => {
  for (const [keys] of PAIRS) for (const b of [full, short, legSide, wide]) { const c = by(keys, b); assert.ok(c && c.name.length > 2, keys); }
  assert.equal(new Set(PAIRS.map(([k]) => [...k.split(' ')].sort().join())).size, PAIRS.length, 'no pair twice');
});

test('a ball that does not allow the stroke gets the nearest one that is possible, and it says why', () => {
  const pull = by('U', full); assert.equal(pull?.stroke.kind, 'ondrive'); assert.match(pull?.instead ?? '', /full/);
  assert.equal(by('U', legSide)?.stroke.kind, 'flick'); assert.equal(by('U', { ...full, spin: true })?.stroke.kind, 'sweep');
  assert.match(by('N', chest)?.instead ?? '', /high/); assert.match(by(',', { ...short, line: -0.1 })?.instead ?? '', /room/);
  assert.equal(by('U', short)?.instead, '', 'nothing to explain when he plays what was asked for');
  assert.equal(kind('U', chest), 'hook'); assert.equal(kind('O', short), 'punch', 'a cover drive off the back foot is a punch');
});

test('front foot and back foot are his to choose, and he can point any stroke inside its own arc', () => {
  assert.equal(kind('U', short, { foot: 'front' }), 'frontpull'); assert.equal(kind('O', full, { foot: 'back' }), 'punch');
  assert.equal(by('O', full, { aim: 50 })?.stroke.aim, 50);
  assert.equal(by('O', full, { aim: -90 })?.stroke.aim, STROKES.coverdrive.aim, 'pointing at square leg does not send a cover drive there');
  for (const [keys] of [...PAIRS, ...KEY_ROWS.flat()]) for (const b of [full, short, chest, legSide, wide]) for (let aim = -180; aim <= 180; aim += 30) {
    const s = by(keys, b, { aim })?.stroke; assert.ok(s);
    if (s.kind === 'leave' || s.kind === 'duck') continue;
    const k = STROKES[s.kind]; assert.ok(s.aim >= k.aimMin - 1e-9 && s.aim <= k.aimMax + 1e-9, `${keys} aimed at ${aim}: ${s.kind} went to ${s.aim}`);
    assert.ok(nameOf(s).length > 2);
  }
});
