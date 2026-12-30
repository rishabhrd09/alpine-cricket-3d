// Every joint of a batter, and the arms of a bowler, against what a human being can do, measured on the finished figure and not on what the code meant to
// do: which way the elbows bend, how far shoulders, wrists, hips and knees have turned, stroke by stroke and batter by batter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BatterBody } from '../characters/batting-anim.ts';
import { bowlingPose, planAction } from '../characters/bowling-anim.ts';
import { FINISH, formOf, waysOf } from '../characters/batting-style.ts';
import { SIGNATURE_BATTING } from '../characters/signature-batting.ts';
import { B, boneDir, jointAt, makeBodyPose, makeRig, solveRig } from '../characters/skeleton.ts';
import type { Rig } from '../characters/skeleton.ts';
import { DEG } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { NATIONS } from '../gameplay/nations.ts';
import { TEAMS } from '../gameplay/teams.ts';
import { STROKES, planSwing } from '../physics/cricket-swing.ts';
import type { StrokeKind } from '../physics/cricket-swing.ts';
import { BAT } from '../physics/cricket-ball.ts';
import { deliver } from './helpers.ts';

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const less = (a: Vec3, n: Vec3): Vec3 => { const k = dot(a, n); return [a[0] - n[0] * k, a[1] - n[1] * k, a[2] - n[2] * k]; };
const J = (r: Rig, b: number): Vec3 => jointAt(r, b, [0, 0, 0]), along = (r: Rig, b: number, x: number, y: number, z: number): Vec3 => boneDir(r, b, x, y, z, [0, 0, 0]);
const angle = (a: Vec3, b: Vec3): number => Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b))))) / DEG;

/** elbow: 180 straight. turn: of the upper arm in the shoulder, 0 in the middle of its range, + inwards. fold and side: of the wrist, + towards the palm and the little finger. */
function arm(r: Rig, right: boolean): { elbow: number; turn: number; fold: number; side: number } {
  const X = along(r, B.SPINE2, right ? 1 : -1, 0, 0), Y = along(r, B.SPINE2, 0, 1, 0), Z = along(r, B.SPINE2, 0, 0, -1), H = right ? B.HAND_R : B.HAND_L;
  const sh = J(r, right ? B.UARM_R : B.UARM_L), el = J(r, right ? B.FARM_R : B.FARM_L), wr = J(r, H), up = unit(sub(el, sh)), fore = unit(sub(wr, el));
  const a: Vec3 = [dot(up, X), dot(up, Y), dot(up, Z)], f: Vec3 = [dot(fore, X), dot(fore, Y), dot(fore, Z)];
  // where the forearm points when the shoulder is in the middle of its range, for an upper arm in that direction
  const m = unit(less([-0.69 - 0.31 * a[1] - 0.18 * a[2], 0.26 * a[0] + 0.5 * a[2], 0.36 + 0.61 * a[0] - 0.57 * a[1]], a));
  const palm = along(r, H, right ? -1 : 1, 0, 0), fingers = along(r, H, 0, -1, 0), thumb = along(r, H, 0, 0, -1);
  return { elbow: 180 - angle(up, fore), turn: Math.atan2(dot(f, cross(a, m)), dot(f, m)) / DEG, fold: Math.atan2(-dot(fore, palm), dot(fore, fingers)) / DEG, side: Math.asin(Math.max(-1, Math.min(1, dot(fore, thumb)))) / DEG };
}
/** knee: 180 straight. toe: how far the knee points away from where the foot does. bend: how far it is off the line from hip to ankle, metres. */
function leg(r: Rig, right: boolean): { knee: number; toe: number; bend: number; low: boolean } {
  const h = J(r, right ? B.THIGH_R : B.THIGH_L), k = J(r, right ? B.SHIN_R : B.SHIN_L), a = J(r, right ? B.FOOT_R : B.FOOT_L), F = along(r, right ? B.FOOT_R : B.FOOT_L, 0, 0, -1), p = less(sub(k, h), unit(sub(a, h)));
  let toe = (Math.atan2(p[1], p[0]) - Math.atan2(F[1], F[0])) / DEG; toe -= 360 * Math.round(toe / 360);
  return { knee: 180 - angle(sub(k, h), sub(a, k)), toe, bend: Math.hypot(...p), low: h[2] < 0.72 };
}

/** time enough before the ball for him to have done with his helmet and his pads */ const LONG = 3.7;
const DT = 1 / 120;
/** The ball each stroke is for: where it pitches, how far outside off, how fast. */
const BALL_FOR: Record<string, [number, number, number, number?]> = {
  defence: [4.2, 0.03, 134], backdefence: [7.6, 0.05, 134], drive: [3.4, 0.08, 134], coverdrive: [3.4, 0.36, 134], ondrive: [3.4, -0.06, 134], punch: [7.4, 0.2, 134], cut: [8.6, 0.55, 134], pull: [10, 0.05, 134], frontpull: [9, 0.1, 134], hook: [11, 0, 138],
  glance: [4.6, -0.2, 134], flick: [4.2, -0.12, 134], sweep: [3.7, 0.12, 84], slogsweep: [3.7, 0.1, 84, 0.8], loft: [4.1, 0.08, 134, 0.75], insideout: [4.1, 0.2, 134, 0.75], pickup: [4.4, -0.04, 134, 0.75], slog: [4.4, 0.08, 134, 0.75], latecut: [7.8, 0.4, 134],
  // `>`: the same stroke with the weight going forward
  'cut>': [7.6, 0.55, 134], 'latecut>': [7.2, 0.4, 134], 'uppercut>': [9.6, 0.4, 136, 0.8], 'jab>': [8, 0, 134], 'swat>': [8, 0.05, 134, 0.6],
};
interface Frame { s: number; /** the front elbow above its shoulder, m */ up: number; top: ReturnType<typeof arm>; low: ReturnType<typeof arm>; front: ReturnType<typeof leg>; back: ReturnType<typeof leg> }
const bare = (kind: string): StrokeKind => kind.replace('>', '') as StrokeKind;
function play(who: string, asked: string, end?: string): Frame[] {
  const kind = bare(asked), [x, off, v, loft] = BALL_FOR[asked], y0 = -0.25, y = y0 + ((-off - y0) * (18.6 - x)) / 17.3, path = deliver([x, y], v, [18.6, y0, 2.1]).path, style = { ...SIGNATURE_BATTING[who], seed: 0.4 }, spec = STROKES[kind as keyof typeof STROKES], form = formOf(style, kind);
  const st = { kind, aim: spec.aim, ...(asked !== kind && { foot: 'front' as const }), power: kind.endsWith('defence') ? 0.3 : 0.88, loft: loft ?? 0 }, first = planSwing(st, 'right', 0.4, path, { assist: 1, form }); assert.ok(first);
  const sw = planSwing(st, 'right', first.tArr, path, { assist: 0.6, form }); assert.ok(sw);
  const body = new BatterBody(1); body.style = style; body.reset('right', sw.tContact - LONG);
  const out: Frame[] = [], at: Vec3 = [0, 0, 0]; let went = 0;
  for (let n = 1; ; n++) {
    const t = sw.tContact - LONG + n * DT, s = t - sw.tContact; if (s > 1) break;
    if (went === 0 && s > -0.85) { went = 1; body.ready(t, v < 100 ? 'press' : 'back-and-across'); }
    if (went === 1 && s > -0.47) { went = 2; body.prime(sw, t); }
    if (went === 2 && s > -0.46) { went = 3; body.play(sw, t); if (end) (body as unknown as { end: unknown }).end = FINISH[end as keyof typeof FINISH]; }
    if (s < 0.02) path.at(t, at); else for (let i = 0; i < 3; i++) at[i] += sw.tv[i] * 25 * DT;
    for (let i = 0; i < 3; i++) body.watch[i] = at[i];
    body.update(t, DT);
    if (s > -0.9) out.push({ s, up: J(body.rig, B.FARM_L)[2] - J(body.rig, B.UARM_L)[2], top: arm(body.rig, false), low: arm(body.rig, true), front: leg(body.rig, false), back: leg(body.rig, true) });
  }
  return out;
}
/** how much one person's joints differ from the next one's, degrees */ const SPREAD = 9;
const over = (x: number, lo: number, hi: number): number => (x < lo ? lo - x : x > hi ? x - hi : 0);
const WHO = ['gokhale', 'khurana', 'deshmukh', 'kirwan', 'dhariwal', 'cilliers', 'steenkamp', 'hollis'];

test('elbows bend the way elbows do: no upper arm is turned further in its shoulder than one can be, in any stroke with any ending', () => {
  const bad: string[] = [];
  Object.keys(BALL_FOR).forEach((kind, i) => {
    const ends: (string | undefined)[] = kind.endsWith('defence') ? [undefined] : [...new Set(waysOf(bare(kind)) as string[])];
    ends.forEach((end, j) => {
      const who = WHO[(i + j) % WHO.length];
      const F = play(who, kind, end);
      for (const [name, get, middle] of [['top', (f: Frame) => f.top, 14], ['bottom', (f: Frame) => f.low, -14]] as const) {
        // (92 degrees either way is all of it; in the hurry of a downswing the shoulder blade gives a little more, for a blink)
        let blink = 0;
        for (const f of F) {
          const a = get(f), far = a.elbow < 160 ? Math.abs(a.turn - middle) : 0;
          assert.ok(a.elbow > 40 && a.elbow < 179.9, `${who} ${kind} ${end}: ${name} elbow ${a.elbow.toFixed(0)} at ${f.s.toFixed(2)} s`);
          if (far > 92) blink++;
          if (far > 102) bad.push(`${who} ${kind} ${end ?? ''} ${name} ${a.turn.toFixed(0)} at ${f.s.toFixed(3)}`);
        }
        if (blink * DT > 0.045) bad.push(`${who} ${kind} ${end ?? ''} ${name} past its range for ${(blink * DT).toFixed(3)} s`);
      }
    });
  });
  assert.ok(bad.length === 0, `${bad.length}: ${bad.slice(0, 12).join('; ')}`);
});

test('wrists: at rest, at the top and at the finish well inside their range, and past it only for the blink in which the blade comes through', () => {
  for (const [i, kind] of Object.keys(BALL_FOR).entries()) {
    const who = WHO[i % WHO.length], F = play(who, kind);
    for (const [name, get] of [['top', (f: Frame) => f.top], ['bottom', (f: Frame) => f.low]] as const) {
      const out = (f: Frame): number => Math.max(over(get(f).fold, -76, 80), over(get(f).side, -28, 42)), n = F.filter((f) => out(f) > SPREAD).length, worst = F.reduce((m, f) => Math.max(m, out(f)), 0);
      for (const f of F) if (f.s < -0.3 || f.s > 0.4) assert.ok(out(f) < SPREAD, `${who} ${kind}, ${name} wrist ${out(f).toFixed(0)} degrees too far at ${f.s.toFixed(2)} s`);
      assert.ok(n * DT < 0.16, `${who} ${kind}: ${name} wrist past its range for ${(n * DT).toFixed(2)} s, by up to ${worst.toFixed(0)}`);
    }
  }
});

test('knees fold backwards and point where the toes do', () => {
  for (const [i, kind] of Object.keys(BALL_FOR).entries()) {
    const who = WHO[(i + 3) % WHO.length];
    for (const f of play(who, kind)) for (const [name, l] of [['front', f.front], ['back', f.back]] as const) {
      assert.ok(l.knee > 34 && l.knee < 179.6, `${who} ${kind}: ${name} knee ${l.knee.toFixed(0)} at ${f.s.toFixed(2)} s`);
      if (l.bend > 0.045) assert.ok(Math.abs(l.toe) < (l.low ? 62 : 46), `${who} ${kind}: ${name} knee ${l.toe.toFixed(0)} degrees off the toes at ${f.s.toFixed(2)} s`);
    }
  }
});

test('after a big hit both arms run out long before the bat wraps round', () => {
  for (const [who, kind] of [['cilliers', 'slog'], ['hollis', 'pull'], ['cilliers', 'loft'], ['deshmukh', 'pull']] as const) {
    const F = play(who, kind).filter((f) => f.s > 0 && f.s < 0.1), long = Math.max(...F.map((f) => Math.min(f.top.elbow, f.low.elbow)));
    assert.ok(long > 132, `${who} ${kind}: arms never straighter than ${long.toFixed(0)} degrees`);
  }
});

/** Everything a batter does before the ball is bowled at 0: looks about, gets down to his guard, comes up with the bat, moves. */
function await_(who: string, hand: 'left' | 'right', each: (t: number, b: BatterBody) => void): void {
  const b = new BatterBody(1); b.style = { ...SIGNATURE_BATTING[who], seed: 0.37 }; b.reset(hand, -5); b.arrive(-5);
  b.watch[0] = 18; b.watch[1] = 0; b.watch[2] = 2;
  for (let n = 1; n < 5.4 / DT; n++) {
    const t = -5 + n * DT;
    if (t > -3.7) b.takeGuard(t);
    if (t > -b.wakes) b.lift(t);
    if (t > -0.26 - b.early && b.mode === 'guard') b.ready(t, 'back-and-across');
    b.update(t, DT); each(t, b);
  }
}
test('waiting for the ball, no batter bends a joint the wrong way or jumps, and the bat is off the ground before it is bowled', () => {
  const bad: string[] = [], ways = new Set<string>();
  for (const who of Object.keys(SIGNATURE_BATTING)) for (const hand of ['right', 'left'] as const) {
    let was: Vec3[] | null = null, worst = ['', 0] as [string, number], toe = 0, high = 0;
    const note = (what: string, by: number): void => { if (by > worst[1]) worst = [what, by]; };
    await_(who, hand, (t, b) => {
      const r = b.rig, L = arm(r, false), R = arm(r, true), q = b.bat.q, tip: Vec3 = [b.bat.p[0] + 2 * (q[0] * q[1] - q[2] * q[3]) * BAT.toe, b.bat.p[1] + (1 - 2 * (q[0] ** 2 + q[2] ** 2)) * BAT.toe, b.bat.p[2] + 2 * (q[1] * q[2] + q[0] * q[3]) * BAT.toe];
      for (const [side, a] of [['left', L], ['right', R]] as const) { note(`${side} elbow turned ${a.turn.toFixed(0)} at ${t.toFixed(2)}`, over(a.turn, -92, 92)); note(`${side} wrist folded ${a.fold.toFixed(0)} at ${t.toFixed(2)}`, over(a.fold, -78 - SPREAD, 80 + SPREAD)); note(`${side} elbow ${a.elbow.toFixed(0)} at ${t.toFixed(2)}`, over(a.elbow, 34, 181)); }
      const now = [B.HIPS, B.HEAD, B.FARM_L, B.FARM_R, B.HAND_L, B.HAND_R].map((j) => J(r, j)); now.push(tip);
      if (was) now.forEach((p, i) => { const v = Math.hypot(...sub(p, (was as Vec3[])[i])) / DT; note(`${['hips', 'head', 'left elbow', 'right elbow', 'left hand', 'right hand', 'toe of the bat'][i]} at ${v.toFixed(1)} m/s at ${t.toFixed(2)}`, 10 * over(v, 0, [1.5, 2.2, 6, 6, 6.5, 6.5, 9][i])); });
      was = now; if (t > -0.32 && t < -0.3) { toe = tip[2]; high = J(r, B.HEAD)[2]; }
    });
    if (toe < 0.25) bad.push(`${who}: toe of the bat ${toe.toFixed(2)} m off the ground as it is bowled`);
    if (worst[1] > 0) bad.push(`${who} ${hand}: ${worst[0]}`);
    if (hand === 'right') ways.add(`${(toe * 10).toFixed(0)} ${(high * 50).toFixed(0)}`);
  }
  assert.deepEqual(bad, []);
  assert.ok(ways.size > 18, `only ${ways.size} ways of waiting`);
});

test('a straight bat ends with the front elbow level with the shoulder, not in front of the face', (t) => {
  const bad: string[] = [], most: Record<string, number> = {};
  for (const who of ['harrow', 'gokhale', 'shenoy', 'prescott']) for (const kind of ['drive', 'coverdrive', 'ondrive', 'punch']) for (const end of ['push', 'check', 'maker', 'present'].filter((e) => (waysOf(bare(kind)) as string[]).includes(e))) {
    const up = 100 * Math.max(...play(who, kind, end).filter((f) => f.s > 0.05 && f.s < 0.5).map((f) => f.up)); most[end] = Math.max(most[end] ?? -99, up);
    if (up > (kind === 'punch' ? 17 : 14)) /* standing up to a ball at the ribs, hands and elbow are higher */ bad.push(`${who} ${kind} ${end}: ${up.toFixed(0)} cm above`);
  }
  assert.deepEqual(bad, []); t.diagnostic(JSON.stringify(most));
});

test('nor is any arm of a bowler, from the mark to the end of the follow-through', (t) => {
  const P = makeBodyPose(), bad: string[] = []; let most = 0, tight = 180, who = '';
  for (const p of [...NATIONS, ...TEAMS].flatMap((x) => x.players)) {
    if (!p.bowl) continue;
    for (const n of [0, 1, 2]) {
      const act = planAction(p.bowl, 'over', 0, 0, p.look.height, n), r = makeRig(act.scale);
      for (let i = 0; i * DT <= act.run.tEnd; i++) {
        solveRig(bowlingPose(P, act, i * DT), r);
        for (const right of [false, true]) {
          const a = arm(r, right), far = a.elbow < 160 ? Math.abs(a.turn - (right ? -14 : 14)) : 0;
          if (far > most) { most = far; who = p.name; }
          tight = Math.min(tight, a.elbow);
          if (far > 97 || a.elbow < 40 || a.elbow > 179.9) bad.push(`${p.name} ${n}, ${right ? 'right' : 'left'} arm at ${(i * DT - act.run.tRelease).toFixed(2)} s: elbow ${a.elbow.toFixed(0)}, turned ${a.turn.toFixed(0)}`);
        }
      }
    }
  }
  assert.ok(bad.length === 0, `${bad.length}: ${bad.slice(0, 12).join('; ')}`);
  t.diagnostic(`turned ${most.toFixed(0)} degrees from the middle at most (${who}), elbows never closer than ${tight.toFixed(0)}`);
});
