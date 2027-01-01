import assert from 'node:assert/strict';
import test from 'node:test';
import { KEY_ROWS, PAIRS, STROKE_KEYS, callStroke, nameOf } from '../gameplay/stroke-keys.ts';
import type { StrokeKey, Wish } from '../gameplay/stroke-keys.ts';
import type { BallRead, StrokeKind } from '../physics/cricket-swing.ts';
import { STROKES, planSwing } from '../physics/cricket-swing.ts';
import * as THREE from 'three';
import { BatterBody } from '../characters/batting-anim.ts';
import { B, jointAt } from '../characters/skeleton.ts';
import type { Input } from '../core/input.ts';
import { Controls } from '../gameplay/controls.ts';
import { MatchController } from '../gameplay/match-controller.ts';
import { deliver } from './helpers.ts';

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

test('every stroke that can be played off either foot is played off the one he asks for', () => {
  const foot = (keys: string, b: BallRead, w: Wish['foot']): string | undefined => by(keys, b, { foot: w })?.stroke.foot;
  // straight bat: drives, pushes, flicks, lofts, defence
  for (const keys of ['J', 'K', 'L', 'I', 'O', 'M', 'J K', 'I K', 'M K', 'O L', 'M L']) for (const b of [full, short]) { assert.equal(foot(keys, b, 'front'), 'front', `${keys}, forward`); assert.equal(foot(keys, b, 'back'), 'back', `${keys}, back`); }
  // across the line: he goes back to them if nothing is said, and forward if he is told to
  for (const [keys, b, name] of [[',', wide, /cut/], [', K', wide, /cut/], [', L', wide, /cut/], ['U L', short, /jab/], ['U J', short, /down the ground/], ['U', short, /pull/i], ['U K', short, /pull/i]] as const) {
    assert.equal(foot(keys, b, 'auto'), 'back', keys); assert.equal(foot(keys, b, 'back'), 'back', keys); assert.equal(foot(keys, b, 'front'), 'front', keys);
    assert.match(by(keys, b, { foot: 'front' })?.name ?? '', /^Front-foot /, keys); assert.match(by(keys, b, { foot: 'front' })?.name ?? '', name); assert.doesNotMatch(by(keys, b)?.name ?? '', /Front-foot/);
  }
  // even one who likes to pull off the front foot goes back when he is told to
  const codes = new Set<StrokeKey>(['pull']), good = { ...short, bounceX: 7 };
  assert.equal(callStroke(codes, AHEAD, good, { frontpull: 0.3 })?.stroke.kind, 'frontpull'); assert.equal(callStroke(codes, { aim: 0, foot: 'back' }, good, { frontpull: 0.3 })?.stroke.kind, 'pull');
});

test('off the front foot the same stroke meets the ball further in front, with the weight forward', () => {
  for (const kind of ['cut', 'latecut', 'uppercut', 'jab', 'swat', 'pull', 'defence', 'drive'] as const) {
    const path = deliver([6.1, -0.3], 134).path, aim = STROKES[kind].aim, at = (foot: 'front' | 'back') => { const s = { kind: kind === 'pull' && foot === 'front' ? 'frontpull' as const : kind === 'defence' && foot === 'back' ? 'backdefence' as const : kind, aim, power: 0.8, loft: 0, foot }, first = planSwing(s, 'right', 0.4, path, { assist: 1 }); assert.ok(first); const w = planSwing(s, 'right', first.tArr, path, { assist: 0.6 }); assert.ok(w); return w; };
    const front = at('front'), back = at('back');
    assert.ok(front.frontFoot && !back.frontFoot, kind); assert.ok(front.C[0] > back.C[0] + 0.15, `${kind}: ${front.C[0].toFixed(2)} against ${back.C[0].toFixed(2)}`); assert.equal(front.grade, 'perfect'); assert.equal(back.grade, 'perfect');
    // the body goes with it: how far down the pitch his hips are, and how much of the way from the back foot to the front one
    const hips = (w: typeof front): number[] => { const b = new BatterBody(1); b.reset('right', w.tContact - 1); b.ready(w.tContact - 0.8, 'press'); for (let t = w.tContact - 1; t < w.tContact - 0.46; t += 1 / 120) b.update(t, 1 / 120); b.play(w, w.tContact - 0.46); for (let t = w.tContact - 0.46; t <= w.tContact; t += 1 / 120) b.update(t, 1 / 120); const l = jointAt(b.rig, B.FOOT_L, [0, 0, 0])[0], r = jointAt(b.rig, B.FOOT_R, [0, 0, 0])[0], h = (jointAt(b.rig, B.THIGH_L, [0, 0, 0])[0] + jointAt(b.rig, B.THIGH_R, [0, 0, 0])[0]) / 2; return [h, (h - r) / (l - r)]; };
const [x, over] = hips(front), [x0] = hips(back); assert.ok(over > 0.5, `${kind}: forward, the hips are ${over.toFixed(2)} of the way to the front foot`); assert.ok(x > x0 + 0.15, `${kind}: hips at ${x.toFixed(2)} forward, ${x0.toFixed(2)} back`);
  }
});

test('a foot picked on a phone or a gamepad holds until the ball is played, and the same press takes it back', () => {
  const input = { is: () => false, axis: () => 0, lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0, x: 0, y: 0, buttons: 0, keys: new Set<string>(), mouseAt: -1e9, last: 'touch', padHeld: () => false } as unknown as Input;
  const c = new Controls(input, new THREE.PerspectiveCamera()), m = { humanBats: true, batsNow: true, humanBowls: false, phase: 'runup', committed: false, live: false, play: null, hand: 'right', end: 0, foot: 'auto', aim: 0, guard: () => undefined, striker: { rig: { x: 1, y: 0 } } } as unknown as MatchController, lit = (): string => c.feet(m).filter(([, , look]) => look === 'lit').map(([, label]) => label).join();
  c.key('FrontFoot', m); c.update(1 / 60, m); assert.equal(m.foot, 'front'); assert.equal(lit(), 'Front foot');
  c.key('BackFoot', m); c.update(1 / 60, m); assert.equal(m.foot, 'back'); assert.equal(lit(), 'Back foot');
  c.key('BackFoot', m); c.update(1 / 60, m); assert.equal(m.foot, 'auto'); assert.equal(lit(), '');
  assert.ok(c.pickFoot('front', m)); c.newBall(); c.update(1 / 60, m); assert.equal(m.foot, 'auto', 'the next ball is a new choice');
  const bowling = { ...m, humanBats: false, batsNow: false } as unknown as MatchController; assert.equal(c.pickFoot('front', bowling), false); assert.equal(c.feet(bowling).length, 0);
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

test('with a person on both sides the keys bowl until the ball is let go, and then they bat', () => {
  const input = { keys: new Set<string>(), is: () => false, axis: () => 0, padHeld: () => false, lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0, x: 0, y: 0, mouseAt: -1e9, buttons: 0, last: 'keys' } as unknown as Input;
  const m = new MatchController({ format: 'superover', humans: [true, true], seed: 5 }), c = new Controls(input, new THREE.PerspectiveCamera()); m.start(); m.step(0.5);
  assert.ok(m.humanBats && m.humanBowls && !m.batsNow);
  assert.ok(c.key('Space', m)); assert.equal(m.phase, 'runup', 'he does not run in');
  for (let i = 0; i < 900 && m.phase === 'runup'; i++) { const b = m.beatTimes(), t = (m as unknown as { runT: number }).runT; if ([b.gather, b.release].some((x) => t >= x && t < x + 1 / 60)) c.key('Space', m); m.step(1 / 60); }
  assert.equal(m.phase, 'flight'); assert.ok(m.batsNow);
  for (let i = 0; i < 200 && m.arrival > 0.18; i++) m.step(1 / 120);
  c.key('KeyL', m); for (let i = 0; i < 600 && m.phase !== 'setup'; i++) m.step(1 / 60);
  assert.ok(m.last && m.last.shot !== null, 'and he has not played at it');
});
