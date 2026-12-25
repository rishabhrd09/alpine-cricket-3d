// The Masterclass: every stroke anybody asks for is really played, with the middle of the bat, to a real ball; and when it is over nothing has been written down.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SIGNATURE_BATTING } from '../characters/signature-batting.ts';
import { B, jointAt } from '../characters/skeleton.ts';
import { EVERYBODY_ELSE, NOTES } from '../gameplay/masterclass-notes.ts';
import type { StrokeNote } from '../gameplay/masterclass-notes.ts';
import { LOOKS, Masterclass, PUPILS, SPEEDS, labelOf, standpoint } from '../gameplay/masterclass.ts';
import { DEFAULT_SETTINGS, MatchController } from '../gameplay/match-controller.ts';
import { offSign } from '../physics/cricket-rules.ts';
import { STROKES } from '../physics/cricket-swing.ts';

const NAMED = 'gokhale dhariwal shenoy kirwan wijeratne grewal hollis maynard khurana deshmukh nambiar prescott weir thakkar mehra tanner harrow'.split(' ');
const GREATS = NAMED.slice(0, 8);
const open = async (batter: string, stroke?: string, more: object = {}): Promise<Masterclass> => { const k = new Masterclass(); k.choose({ batter, stroke, ...more }); assert.ok(await k.bowl('golden')); return k; };
const none = (n: StrokeNote): boolean => n.stroke === 'leave' || n.stroke === 'duck';

test('the notes: four to six strokes for everybody named, each once, each a stroke there is, and each worth a line', () => {
  assert.deepEqual(Object.keys(NOTES).sort(), [...NAMED].sort());
  for (const [who, list] of [...Object.entries(NOTES), ['everybody else', EVERYBODY_ELSE] as const]) {
    assert.ok(list.length >= 4 && list.length <= 6, `${who}: ${list.length}`);
    assert.equal(new Set(list.map((n) => n.stroke)).size, list.length, `${who} plays one of them twice`);
    for (const n of list) {
      assert.ok(none(n) || n.stroke in STROKES, `${who}: ${n.stroke}`); assert.ok(labelOf(n).length > 2 && labelOf(n).length < 26);
      assert.ok(n.look.length > 20 && n.look.length < 110 && /\.$/.test(n.look) && !/[\u2014*]| (he|she|his|her) /i.test(n.look), `${who}: ${n.look}`);
    }
  }
});

test('the greats and the six everybody asks for come first, and nobody comes twice', () => {
  const all = PUPILS.map((p) => p.player.signature);
  assert.deepEqual(all.slice(0, NAMED.length), NAMED); assert.equal(new Set(all).size, all.length); assert.ok(all.length > 40);
  const k = new Masterclass(); k.choose({ batter: 'gokhale' });
  assert.equal(k.nextBatter(1).batter, 'dhariwal'); assert.equal(k.nextBatter(-1).batter, all.at(-1));
  // the same stroke by the next batter, where that is one of theirs; and nonsense from an address does no harm
  k.choose({ stroke: 'coverdrive' }); k.choose({ batter: 'khurana' }); assert.equal(k.note.stroke, 'coverdrive');
  k.choose({ batter: 'nobody', stroke: 'nothing', view: 'moon', speed: 40 }); assert.equal(k.pupil.player.signature, 'gokhale'); assert.ok(LOOKS.includes(k.look) && SPEEDS.includes(k.speed));
});

// both hands, both kinds of bowler, every stroke in the notes among them
for (const who of ['gokhale', 'hollis', 'maynard', 'wijeratne', 'thakkar', 'tanner', 'nambiar', 'vora', 'lategan']) test(`${who}: every stroke in the notes finds the middle of the bat`, async () => {
  const k = new Masterclass(); k.choose({ batter: who });
  assert.equal(k.pupil.player.signature, who);
  for (const n of k.notes) {
    k.choose({ stroke: n.stroke }); assert.ok(await k.bowl('golden'));
    const what = `${who}, ${labelOf(n)}`, p = k.piece().set;
    assert.equal(k.m!.facing!.player?.signature, who); assert.equal(k.m!.last?.kind, p.plan.kind, `${what}: the ball that was asked for`);
    assert.ok(k.bounce && Math.abs(k.bounce[0] - p.plan.x) < 1.2 && Math.abs(k.bounce[1] - p.plan.y) < 0.4, `${what} pitches at ${k.bounce} for ${[p.plan.x, p.plan.y]}`);
    if (none(n)) { assert.equal(k.hit, null, `${what}: let go`); continue; }
    assert.ok(k.hit, `${what}: nothing on the ball`); assert.equal(k.hit.face, 1, `${what}: off the face`);
    // soft hands take the pace off a ball that is only stopped
    assert.ok(k.hit.quality > (/defence/.test(n.stroke) ? 0.2 : 0.8), `${what}: ${k.hit.quality.toFixed(2)}`);
  }
});

test('where the line is about the finish, that is the finish we see', async () => {
  for (const who of Object.keys(NOTES)) for (const n of NOTES[who]) { if (!n.end) continue; const k = await open(who, n.stroke); assert.equal(k.finish, n.end, `${who}, ${labelOf(n)}`); assert.equal(k.hit?.face, 1); }
});

// what a coach would look at: elbows, head, knees and feet, measured on the figure we see
test('elbows, head and feet are where good batters have them', async () => {
  const cm = (k: Masterclass, t: number): Record<'front' | 'back' | 'head' | 'knee' | 'lift', number> => {
    k.seek(t); k.frame(0);
    const g = k.batter!.rig, left = offSign(k.pupil.player.hand) < 0, J = (l: number, r: number, bone = 0): number[] => jointAt(g, (left ? l : r) + bone, [0, 0, 0], 0, 0, 0).map((v) => v * 100);
    const s = J(B.UARM_L, B.UARM_R), e = J(B.UARM_L, B.UARM_R, 1), s2 = J(B.UARM_R, B.UARM_L), e2 = J(B.UARM_R, B.UARM_L, 1), knee = J(B.THIGH_L, B.THIGH_R, 1), foot = J(B.THIGH_L, B.THIGH_R, 2);
    return { front: e[2] - s[2], back: e2[2] - s2[2], head: J(B.HEAD, B.HEAD)[0] - foot[0], knee: knee[0] - foot[0], lift: foot[2] };
  };
  const down = [-0.12, -0.08, -0.04], after = [0.06, 0.12, 0.2, 0.32];
  for (const [who, stroke] of [['gokhale', 'drive'], ['khurana', 'coverdrive'], ['mehra', 'drive'], ['shenoy', 'coverdrive'], ['kirwan', 'drive'], ['maynard', 'drive'], ['nambiar', 'coverdrive'], ['harrow', 'coverdrive']]) {
    const k = await open(who, stroke), at = cm(k, 0), what = `${who}, ${stroke}`;
    // over a bent front knee, not behind it; and the elbow follows the hands up instead of going before them
    assert.ok(at.head > -4 && at.head < 34 && at.knee > -2, `${what}: head ${at.head.toFixed(0)} and knee ${at.knee.toFixed(0)} cm past the front ankle`);
    for (const t of after) { const e = cm(k, t).front; assert.ok(e < 12, `${what}: front elbow ${e.toFixed(0)} cm above the shoulder ${t} s after the ball`); }
    for (const t of down) { const e = cm(k, t).back; assert.ok(e < -8, `${what}: back elbow ${e.toFixed(0)} cm from the height of the shoulder on the way down`); }
  }
  // across the line the back elbow comes down to the ribs before the hands go through
  for (const who of ['kirwan', 'deshmukh', 'maynard', 'weir']) { const k = await open(who, 'pull'); for (const t of down) { const e = cm(k, t).back; assert.ok(e < -8, `${who}, pull: back elbow ${e.toFixed(0)} cm at ${t} s`); } }
  // the short-armed pull is hit standing on both feet, the other one off the back foot with the front leg in the air
  const most = (k: Masterclass): number => Math.max(...after.map((t) => cm(k, t).lift)) - cm(k, 0).lift;
  assert.ok(most(await open('mehra', 'jab')) < 4 && most(await open('deshmukh', 'pull')) > 20);
  // down on the back knee, and still over the front one
  const w = await open('wijeratne', 'coverdrive'); assert.equal(w.finish, 'crane'); assert.ok(cm(w, 0.35).head > -24 && cm(w, 0).head > -8);
});

test('hands go on from their forearms: no broken wrists, and no arm that flips over between two pictures', async () => {
  for (const [who, stroke] of [['gokhale', 'coverdrive'], ['kirwan', 'pull'], ['deshmukh', 'pull'], ['harrow', 'punch'], ['wijeratne', 'sweep'], ['hollis', 'insideout']]) {
    const k = await open(who, stroke), was: number[][] = [];
    for (let f = -60; f <= 70; f++) {
      k.seek(f / 60); k.frame(0);
      const g = k.batter!.rig;
      for (const [i, farm, hand] of [[0, B.FARM_L, B.HAND_L], [1, B.FARM_R, B.HAND_R]]) {
        const what = `${who}, ${stroke}, ${i ? 'right' : 'left'} arm at ${(f / 60).toFixed(2)} s`, q = g.lq.slice(hand * 4, hand * 4 + 4), w = [...g.wq.slice(farm * 4, farm * 4 + 4)], p = was[i];
        const bend = (2 * Math.acos(Math.min(1, Math.hypot(q[1], q[3]))) * 180) / Math.PI; assert.ok(bend < 105, `${what}: wrist bent ${bend.toFixed(0)} degrees`);
        if (p) { const turn = (2 * Math.acos(Math.min(1, Math.abs(w.reduce((a, v, j) => a + v * p[j], 0)))) * 180) / Math.PI; assert.ok(turn < 65, `${what}: forearm turned ${turn.toFixed(0)} degrees at once`); }
        was[i] = w;
      }
    }
  }
});

test('the strokes that belong to a few are played by those few, and go where they should', async () => {
  for (const [who, stroke, from, to] of [['kirwan', 'frontpull', -125, -50], ['deshmukh', 'frontpull', -125, -50], ['mehra', 'jab', -110, -30], ['khurana', 'jab', -110, -30], ['hollis', 'switchhit', 60, 140], ['hollis', 'reverseramp', 130, 179], ['prescott', 'reverseramp', 130, 179], ['maynard', 'swat', -35, 25]] as const) {
    const k = new Masterclass(); let way = NaN; k.choose({ batter: who, stroke }); assert.equal(k.note.stroke, stroke, `${who} has no ${stroke}`);
    const os = offSign(k.pupil.player.hand); await k.bowl('golden', undefined, (e, m) => { if (e.type === 'bat') way = (Math.atan2(m.ball.vy * os, m.ball.vx) * 180) / Math.PI; });
    assert.equal(k.hit?.shot.slice(0, 8), k.title.slice(0, 8)); assert.ok(way >= from && way <= to, `${who}, ${k.title}: ${way.toFixed(0)} degrees`);
  }
});

test('first at full speed, then slowly, then again; and it stops where it is told to', async () => {
  const k = await open('khurana', 'coverdrive', { speed: 0.25 }), heard: string[] = []; k.onCue = (e) => heard.push(e.type);
  let full = 0, slow = 0, rounds = 0, was = false;
  for (let i = 0; i < 60 * 40 && rounds < 2; i++) { assert.ok(k.frame(1 / 60)); if (k.slow) slow++; else full++; if (was && !k.slow) rounds++; was = k.slow; }
  assert.equal(rounds, 2); assert.ok(slow > full, 'the slow part is the longer one');
  assert.ok(heard.includes('bat') && heard.includes('bounce'));
  k.seek(0); const s = k.frame(1)!, t = s.now; assert.ok(k.paused); assert.equal(k.t, 0); k.frame(1); assert.equal(k.stage.now, t, 'and stays there');
  // at that moment the ball is on the bat
  const a = k.batter!, d = Math.hypot(...[0, 1, 2].map((i) => a.bat!.p[i] - s.ball[i])); assert.ok(d < 1.05, `the ball is ${d.toFixed(2)} m from the hands`);
  k.setSpeed(1); for (let i = 0; i < 60 * 12; i++) { k.frame(1 / 60); assert.ok(!k.slow, 'full speed stays full speed'); }
});

test('the four places to stand look at the batter from where they say, for either hand', () => {
  for (const hand of ['right', 'left'] as const) {
    const os = offSign(hand) as 1 | -1, hands: [number, number, number] = [1.3, 0, 1], eye = (l: (typeof LOOKS)[number]): readonly number[] => standpoint(l, os, hands).eye;
    assert.ok(eye('side')[1] * os > 5, 'from the off side, chest on'); assert.ok(eye('front')[0] > 6 && eye('behind')[0] < -2);
    for (const l of LOOKS) { const p = standpoint(l, os, hands); assert.ok(p.eye[2] > 0.6 && p.fov > 15 && p.fov < 40); assert.ok(Math.hypot(p.at[0] - 1.4, p.at[1]) < 1.5); }
  }
});

test('it leaves no trace: nothing saved, nobody better or worse for it, and the tape let go', async () => {
  const store = new Map<string, string>(), was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } } });
  try {
    const people = JSON.stringify(PUPILS), k = await open('kirwan', 'pull');
    k.choose({ batter: 'thakkar' }); await k.bowl('dusk'); for (let i = 0; i < 300; i++) k.frame(1 / 30);
    assert.equal(store.size, 0, 'written: ' + [...store.keys()]); assert.equal(JSON.stringify(PUPILS), people);
    k.close(); assert.equal(k.m, null); assert.equal(k.frame(1 / 60), null); assert.ok(k.stage.actors.every((a) => a.who === null)); assert.equal(k.stage.count, 0);
  } finally { if (was) Object.defineProperty(globalThis, 'localStorage', was); else delete (globalThis as { localStorage?: unknown }).localStorage; }
});

test('a choice made while a ball is being bowled takes its place', async () => {
  const k = new Masterclass(); k.choose({ batter: 'dhariwal' });
  const old = k.bowl('golden', () => new Promise((r) => { setTimeout(r, 1); })); k.choose({ batter: 'shenoy' });
  assert.ok(await k.bowl('golden')); assert.equal(await old, false); assert.equal(k.m!.facing!.player?.signature, 'shenoy');
});

test('an ordinary match has nothing arranged about it', () => {
  const m = new MatchController({ ...DEFAULT_SETTINGS, format: 't20', teams: ['grt', 'ind'], humans: [false, false], seed: 3 });
  assert.equal(m.set, null); let balls = 0;
  for (let i = 0; i < 60 * 240 && balls < 6; i++) { m.step(1 / 60); for (const e of m.take()) if (e.type === 'release') balls++; }
  assert.equal(m.set, null); assert.equal(balls, 6, 'one ball after another');
});

test('every great bats in a way of his own', () => { assert.deepEqual(GREATS.filter((s) => !SIGNATURE_BATTING[s]), []); });
