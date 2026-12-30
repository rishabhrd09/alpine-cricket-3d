// The five Test elevens and the all-time greats, the fields they set and the plans they bowl to: rosters that hold together, and men who stand where men can stand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CAST, identify } from '../characters/figure-people.ts';
import { SIGNATURE_ACTIONS } from '../characters/bowling-style.ts';
import { readProfile } from '../core/profile.ts';
import { FIELDS, checkField, fieldById, fieldsFor, spotOf, underHelmet } from '../gameplay/fields.ts';
import { DISCLAIMER, NATIONS } from '../gameplay/nations.ts';
import { BOWLING_PLANS, PLANS_AGAINST } from '../gameplay/tactics.ts';
import { TEAMS, keeperOf, teamById, teamOf } from '../gameplay/teams.ts';

const ELEVENS: Record<string, string> = {
  ind: 'tandon deshmukh mehra khurana nambiar thakkar vora iyengar ansari qureshi kapadia', aus: 'kazmi tanner fenn weir marlow brannigan fairley hargrave keogh cutler lockhart',
  eng: 'wyndham dunmore ashdown prescott radley garrick fenwick copley tarrant winter mirza', rsa: 'lategan holloway steenkamp mabena cilliers croft marais botma naidoo molefe zondi',
  nzl: 'calder loxley harrow bhandari pryce tully maddox beckwith holt drummond mccrae',
  grt: 'dhariwal gokhale shenoy kirwan wijeratne grewal hollis maynard sherwani hathaway kandasamy',
};
const LEFT = 'tandon thakkar vora kazmi tanner fairley keogh lockhart wyndham dunmore garrick holloway calder loxley bhandari beckwith wijeratne grewal sherwani'.split(' ');
const LEFT_ARM = 'vora keogh botma naidoo bhandari beckwith grewal sherwani'.split(' ');
const KEEPERS = 'thakkar fairley fenwick marais tully wijeratne'.split(' ');

test('six sides of eleven, one keeper each, five who can bowl, hands and arms as they are', () => {
  assert.deepEqual(NATIONS.map((t) => t.id), ['ind', 'aus', 'eng', 'rsa', 'nzl', 'grt']);
  for (const t of NATIONS) {
    assert.equal(t.players.map((p) => p.signature).join(' '), ELEVENS[t.id], t.name);
    assert.deepEqual(t.players.map((p) => p.id), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 'the id is the place in the order');
    assert.equal(t.players.filter((p) => p.keeper).length, 1);
    assert.ok(t.players.filter((p) => p.bowl).length >= 5, `${t.name} has five bowlers`);
    assert.ok(t.players.some((p) => p.bowl?.style === 'pace') && t.players.some((p) => p.bowl && p.bowl.style !== 'pace'), `${t.name} has both kinds`);
    assert.equal(new Set(t.players.map((p) => p.short)).size, 11, 'no two the same on the score bar');
    assert.equal(new Set(t.players.map((p) => p.number)).size, 11);
    assert.ok(t.captain && t.captain.bold > 0 && t.captain.bold < 1 && t.players[t.captain.id]);
    for (const c of Object.values(t.colours)) assert.match(c, /^#[0-9a-f]{6}$/);
    for (const p of t.players) {
      const s = p.signature as string;
      assert.equal(p.hand, LEFT.includes(s) ? 'left' : 'right', p.name); assert.equal(p.keeper, KEEPERS.includes(s), p.name);
      if (p.bowl) { assert.equal(p.bowl.arm, LEFT_ARM.includes(s) ? 'left' : 'right', `${p.name} bowls`); assert.equal(p.bowl.signature, s); assert.ok(p.bowl.style === 'pace' ? p.bowl.pace > 122 && p.bowl.pace < 150 : p.bowl.pace > 74 && p.bowl.pace < 96, `${p.name} at ${p.bowl.pace}`); }
      for (const v of [p.bat, p.power, p.attack, p.field, p.pace, p.arm, p.look.build, p.look.beard]) assert.ok(v >= 0 && v <= 1, p.name);
      assert.ok(p.look.skin >= 0 && p.look.skin <= 5 && p.look.height > 0.9 && p.look.height < 1.16);
      assert.ok(p.note && p.note.length < 100 && !/[\u2014*+]| (he|she|his|her) /i.test(p.note), `${p.name}: ${p.note}`);
      assert.ok(p.short.length > 1 && !/[*+]/.test(p.name + p.short));
    }
  }
  const all = NATIONS.flatMap((t) => t.players.map((p) => p.signature));
  assert.equal(new Set(all).size, 66, 'a signature belongs to one player');
  assert.match(DISCLAIMER, /^Fictional players\..*none of them, and no cricket board, is connected with this game or endorses it\.$/);
});

test('the invented sides are untouched, and both kinds are found by id and by player', () => {
  assert.equal(TEAMS.length, 4); assert.ok(TEAMS.every((t) => !t.nation && t.players.every((p) => !p.signature)));
  for (const t of [...TEAMS, ...NATIONS]) { assert.equal(teamById(t.id), t); assert.equal(teamOf(keeperOf(t)), t); }
});

test('the greats: an eleven that stands beside the others, in a kit and with actions of its own', () => {
  const t = teamById('grt'), by = (s: string): (typeof t.players)[number] => t.players.find((p) => p.signature === s)!, kits = NATIONS.map((n) => `${n.colours.shirt}/${n.colours.trousers}`);
  assert.equal(t.name, 'All-Time Greats'); assert.equal(t.short, 'GRT'); assert.equal(new Set(kits).size, NATIONS.length, 'nobody else is dressed like that');
  // heights as they are: the tall fast bowlers over the small masters
  for (const [a, b] of [['hathaway', 'kirwan'], ['maynard', 'dhariwal'], ['grewal', 'gokhale'], ['sherwani', 'kandasamy'], ['shenoy', 'gokhale']]) assert.ok(by(a).look.height > by(b).look.height, `${a} is taller than ${b}`);
  assert.ok(by('maynard').look.skin > 3.5 && by('maynard').look.skin < 4.8, 'dark brown, and not black');
  for (const s of ['sherwani', 'hathaway', 'kandasamy']) assert.ok(SIGNATURE_ACTIONS[s], `${s} bowls like himself`);
  assert.ok(by('kandasamy').bowl!.repertoire.includes('doosra') && by('gokhale').bowl!.style === 'wrist');
  // the best against the best: good sides, not a side of gods
  const mean = (x: (typeof NATIONS)[number]): number => x.players.slice(0, 7).reduce((n, p) => n + p.bat, 0) / 7, best = Math.max(...NATIONS.filter((n) => n !== t).map(mean));
  assert.ok(mean(t) >= best - 0.03 && mean(t) < best + 0.12, `${mean(t).toFixed(2)} against ${best.toFixed(2)}`);
});

test('Test fields: nine men, all legal, close men apart from each other and out of the way of the ball', () => {
  const red = FIELDS.filter((f) => f.ball === 'red');
  assert.ok(red.length >= 10);
  for (const f of red) for (const hand of ['right', 'left'] as const) {
    const spots = f.spots.map((n) => spotOf(n, hand)), k = hand === 'left' ? -1 : 1;
    assert.equal(new Set(f.spots).size, 9, f.label);
    assert.equal(checkField(spots, hand, 9, false).message, '', `${f.label}: ${checkField(spots, hand, 9, false).message}`);
    spots.forEach(([x, y], i) => {
      // off the pitch and clear of the line from the bowler's hand to the stumps
      assert.ok(x < -1 || x > 21 || Math.abs(y) > 1.6, `${f.spots[i]} stands on the pitch in ${f.label}`);
      spots.forEach(([a, b], j) => { if (j < i) assert.ok(Math.hypot(a - x, b - y) > 1.5, `${f.spots[i]} and ${f.spots[j]} in ${f.label}`); });
      if (/Short leg|Silly point/.test(f.spots[i])) assert.ok(underHelmet(x, y), `${f.spots[i]} wears a helmet`);
      if (/slip|Mid-o|over|Point/.test(f.spots[i])) assert.ok(!underHelmet(x, y), `${f.spots[i]} does not`);
      if (/slip/i.test(f.spots[i]) && !/^Leg/.test(f.spots[i])) assert.ok(y * k < 0 && x < 0, 'slips are behind the bat on the off side');
    });
  }
  const names = (id: string): readonly string[] => fieldById(id).spots;
  assert.ok(['First slip', 'Second slip', 'Third slip', 'Fourth slip', 'Gully'].every((n) => names('test-four-slips').includes(n)));
  assert.ok(names('test-off-spin').includes('Short leg') && names('test-off-spin').includes('Silly point'));
  for (const kind of ['pace', 'spin'] as const) { const red = fieldsFor(kind, 'red'), white = fieldsFor(kind, 'white'); assert.ok(red[0].ball === 'red' && red.every((f) => f.ball !== 'white')); assert.ok(white.length && white.every((f) => f.ball !== 'red')); }
});

test('every plan belongs to somebody, and asks for a field that exists', () => {
  const by = new Map(NATIONS.flatMap((t) => t.players.map((p) => [p.signature as string, p])));
  for (const [id, t] of Object.entries(BOWLING_PLANS)) {
    const b = by.get(id)?.bowl; assert.ok(b, `${id} bowls`);
    if (t.field) assert.ok(FIELDS.some((f) => f.id === t.field && f.ball === 'red' && f.for === (b.style === 'pace' ? 'pace' : 'spin')), `${id}: ${t.field}`);
    for (const k of Object.keys(t.kinds ?? {})) assert.ok((b.repertoire as string[]).includes(k), `${id} has no ${k}`);
  }
  for (const [id, t] of Object.entries(PLANS_AGAINST)) { assert.ok(by.has(id), id); if (t.field) assert.ok(FIELDS.some((f) => f.id === t.field)); }
});

test('stars and sides survive a saved profile, and rubbish in it does not', () => {
  const p = readProfile(JSON.stringify({ challenge: { us: 'aus', them: 'ind', stars: { 'last-wicket': 2, x: 99, y: 'three', z: -4 } } })).challenge;
  assert.deepEqual(p, { us: 'aus', them: 'ind', stars: { 'last-wicket': 2, x: 3, y: 0, z: 0 } });
  for (const bad of [null, '{', '{"challenge":7}', '{"challenge":{"us":5,"stars":[]}}']) { const c = readProfile(bad).challenge; assert.equal(c.us, 'ind'); assert.equal(c.them, 'aus'); assert.deepEqual(c.stars, {}); }
});

test('every named player has a face chosen for him, no two in a side the same, and Indian skins are fair and warm', () => {
  const faces = new Set<string>(), chosen = [...NATIONS, ...TEAMS].flatMap((t) => t.players).filter((p) => p.look.person);
  for (const t of NATIONS) { for (const p of t.players) assert.ok(p.look.person, `${p.name} takes whatever face the seed gives`); assert.equal(new Set(t.players.map((p) => p.look.person)).size, 11, `two of ${t.name} look the same`); }
  for (const p of NATIONS[0].players) assert.ok(p.look.skin >= 1.1 && p.look.skin <= 1.6, `${p.name}: skin ${p.look.skin}`);
  for (const p of chosen) {
    const who = identify({ seed: p.look.seed, person: p.look.person, skin: p.look.skin, hair: p.look.hair, hairColor: p.look.hairColor } as Parameters<typeof identify>[0]);
    assert.equal(who.main.id, p.look.person!.slice(0, 3), p.name);
    if (p.look.person!.includes('+')) assert.ok(who.other?.id === p.look.person!.slice(4, 7) && who.share > 0.2 && who.share < 0.5, `${p.name}: ${p.look.person}`);
    // the picture is tinted towards the skin asked for, which only looks right over a short way
    assert.ok(Math.abs(p.look.skin - who.main.tone) < 0.75, `${p.name}: skin ${p.look.skin} on a face of ${who.main.tone}`);
    faces.add(p.look.person!);
  }
  // nobody is given one of these faces by chance
  for (let seed = 0; seed < 400; seed++) for (const skin of [0, 1, 2, 3, 4, 5]) assert.ok(!identify({ seed, skin } as Parameters<typeof identify>[0]).main.named);
  assert.equal(CAST.filter((c) => c.named).length, 8); assert.equal(CAST.filter((c) => !c.female && !c.umpire).length, 16); assert.ok(faces.size > 60);
});
