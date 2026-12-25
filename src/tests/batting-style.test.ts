import test from 'node:test';
import assert from 'node:assert/strict';
import { BatterBody } from '../characters/batting-anim.ts';
import { FINISH, GRIPS, STANCES, chooseFinish, endsOf, formOf, liftOf, styleOf } from '../characters/batting-style.ts';
import { SIGNATURE_BATTING } from '../characters/signature-batting.ts';
import { B, fistAt, jointAt } from '../characters/skeleton.ts';
import { decideBat } from '../gameplay/ai-batter.ts';
import type { BatContext } from '../gameplay/ai-batter.ts';
import { FIELDS, spotOf } from '../gameplay/fields.ts';
import { STROKES } from '../physics/cricket-swing.ts';
import type { Vec3 } from '../core/math.ts';
import { qRotate } from '../physics/cricket-ball.ts';
import { deliver } from './helpers.ts';

const DT = 1 / 60;

test('every stroke has a way to end for every kind of batter, and a habit shows', () => {
  for (const kind of Object.keys(STROKES) as (keyof typeof STROKES)[]) for (const f of STANCES.map((_, i) => styleOf(i / 7, i / 6, 1 - i / 6).flair)) for (let d = 0; d < 1; d += 0.09) {
    const e = chooseFinish(kind, 0.8, 0.5, f, d);
    if (e) assert.ok(e.keys.length > 0 && e.keys[e.keys.length - 1].at < 0.8, `${kind} ${e.id}`);
  }
  // his cover drive: wrists over the ball, the bat round in front of his left shoulder
  const share = (ends?: Partial<Record<keyof typeof FINISH, number>>): number => { let n = 0; for (let i = 0; i < 200; i++) if (chooseFinish('coverdrive', 0.9, 0, SIGNATURE_BATTING.khurana.flair, (i + 0.5) / 200, ends)?.id === 'wrap') n++; return n / 200; };
  assert.ok(share(endsOf(SIGNATURE_BATTING.khurana, 'coverdrive')) > share() + 0.1);
});

test('each named batter takes guard, moves and leaves the ball in his own way, hands on the bat, without a jump', () => {
  const p: Vec3 = [0, 0, 0], q: Vec3 = [0, 0, 0], w: Vec3 = [0, 0, 0], where = new Set<string>();
  for (const [id, s] of Object.entries(SIGNATURE_BATTING)) for (const hand of ['right', 'left'] as const) {
    const body = new BatterBody(1), last = new Float64Array(9);
    body.style = { ...s, seed: 0.4 }; body.reset(hand, 0);
    for (let n = 1; n < 330; n++) {
      const t = n * DT;
      if (n === 230) body.ready(t);
      if (n === 262) { if (hand === 'right') { jointAt(body.rig, B.HIPS, p); fistAt(body.rig, 0, q); where.add([...p, ...q].map((x) => x.toFixed(2)).join()); } body.leave(t, 0.4, 0.7); }
      body.update(t, DT);
      for (const [i, j] of [[0, B.HIPS], [3, B.HEAD]] as const) {
        jointAt(body.rig, j, p);
        if (n > 1) assert.ok(Math.hypot(p[0] - last[i], p[1] - last[i + 1], p[2] - last[i + 2]) < 0.075, `${id} ${hand}: ${i ? 'head' : 'hips'} jump at ${n}`);
        last.set(p, i);
      }
      // the top hand never lets go; the other one only to see to his pads while he waits
      qRotate(body.bat.q, 0, 1, 0, q);
      for (const [side, at, top] of [[hand === 'right' ? 0 : 1, s.hands!.top, true], [hand === 'right' ? 1 : 0, s.hands!.bottom, false]] as const) {
        if (!top && body.loose(t) > 0) { assert.ok(n < 262 && s.touch, `${id}: a hand off the bat`); continue; }
        fistAt(body.rig, side as 0 | 1, w);
        assert.ok(Math.hypot(...[0, 1, 2].map((i) => w[i] - body.bat.p[i] - q[i] * at)) < 0.07, `${id} ${hand}: a hand ${at} off the handle at frame ${n}`);
      }
    }
  }
  assert.ok(where.size > 25, `only ${where.size} different ways of standing`);
});

test('named batters look for their own strokes: Khurana through cover, Weir to leg, Nambiar leaves, Tanner cuts', () => {
  const field = FIELDS.filter((f) => f.for === 'pace')[0], n: Record<string, Record<string, number>> = {};
  const balls = [3.6, 5, 6.2, 7.2, 8.6, 10].flatMap((x) => [-0.55, -0.35, -0.18, -0.02, 0.14].map((y) => deliver([x, y], 138, [18.6, -0.25, 2.1]).path));
  let s = 7; const rng = (): number => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (const id of ['nobody', 'khurana', 'weir', 'nambiar', 'tanner']) {
    const c = n[id] = {} as Record<string, number>;
    for (let k = 0; k < 8; k++) for (const path of balls) {
      const d = decideBat({ player: { name: id, bat: 0.88, power: 0.72, attack: 0.55, ...(id === 'nobody' ? {} : { signature: id }) }, hand: 'right', faced: 60, sit: { tempo: 0.14, wicketCost: 30, limited: false }, delivery: { kmh: 138, spin: false, kind: 'seam' }, path, ghost: path, field: field.spots.map((q) => spotOf(q, 'right')), keeperUp: false, freeHit: false, rng } as unknown as BatContext);
      const what = d.kind === 'stroke' ? d.stroke!.kind : d.kind;
      c[what] = (c[what] ?? 0) + 1;
      if (d.kind === 'stroke' && d.stroke!.aim < -15) c.leg = (c.leg ?? 0) + 1;
    }
  }
  const more = (id: string, what: string, by: number): void => assert.ok((n[id][what] ?? 0) > by * (n.nobody[what] ?? 0), `${id} ${what}: ${n[id][what]} against ${n.nobody[what]}`);
  more('khurana', 'coverdrive', 1.4); more('khurana', 'flick', 1.1); more('weir', 'leg', 1.4); more('nambiar', 'leave', 1.1); more('tanner', 'cut', 1.8);
});

test('no two of the great batters hold it, lift it and swing it alike', () => {
  const S = SIGNATURE_BATTING, ids = ['gokhale', 'dhariwal', 'shenoy', 'kirwan', 'wijeratne', 'grewal', 'hollis', 'maynard', 'khurana', 'deshmukh', 'nambiar', 'prescott', 'weir', 'harrow'], seen = new Set<string>();
  for (const id of ids) { const h = S[id].hands!, l = liftOf(S[id], 'drive'), f = formOf(S[id], 'drive'); seen.add([h.top, h.bottom, l.rise, l.line, f.arms, f.roll].map((x) => x.toFixed(2)).join()); }
  assert.equal(seen.size, ids.length);
  // the handle runs from -0.13 to 0.17: everybody's hands are on it, and Gokhale's are the lowest
  for (const [id, s] of Object.entries(S)) assert.ok(s.hands!.top - 0.045 > -0.14 && s.hands!.bottom + 0.045 < 0.175 && s.hands!.bottom - s.hands!.top > 0.075, `${id}: hands ${s.hands!.top} and ${s.hands!.bottom}`);
  assert.ok(S.gokhale.hands!.bottom >= Math.max(...ids.map((id) => S[id].hands!.bottom)) - 1e-9 && GRIPS.end.bottom < GRIPS.textbook.bottom);
  const rise = (id: string): number => liftOf(S[id], 'drive').rise;
  assert.ok(rise('grewal') > rise('deshmukh') && rise('deshmukh') > rise('gokhale') && rise('gokhale') > rise('harrow'));
  // Wijeratne goes down on the back knee for his cover drive; Deshmukh pulls on one leg, Kirwan rolls it down
  const most = (id: string, kind: keyof typeof STROKES): string => { const n: Record<string, number> = {}; for (let i = 0; i < 200; i++) { const e = chooseFinish(kind, 0.85, kind === 'loft' || kind === 'slog' ? 0.8 : 0, S[id].flair, (i + 0.5) / 200, endsOf(S[id], kind)); if (e) n[e.id] = (n[e.id] ?? 0) + 1; } return Object.entries(n).sort((a, b) => b[1] - a[1])[0][0]; };
  for (const [id, kind, want] of [['wijeratne', 'coverdrive', 'crane'], ['deshmukh', 'pull', 'lazy'], ['kirwan', 'pull', 'rolled'], ['gokhale', 'drive', 'present'], ['gokhale', 'uppercut', 'ramp'], ['khurana', 'coverdrive', 'wrap'], ['grewal', 'loft', 'flourish'], ['maynard', 'slog', 'baseball'], ['hollis', 'slog', 'fallaway'], ['dhariwal', 'squaredrive', 'carve'], ['nambiar', 'coverdrive', 'poised'], ['prescott', 'latecut', 'chop']] as const) assert.equal(most(id, kind), want, `${id} ${kind}`);
});
