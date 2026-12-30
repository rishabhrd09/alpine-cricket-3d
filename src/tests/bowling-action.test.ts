// Every bowler of every side, and every signature action: feet that stay where they come down, joints that never jump,
// and the ball in the right place at the moment it is let go.
//
// Limits stand a little above what the movement does today, so that they notice when something gets worse.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ballInHand, bowlingPose, breaksOff, planAction, seamInHand } from '../characters/bowling-anim.ts';
import type { BowlingAction } from '../characters/bowling-anim.ts';
import { SIGNATURE_ACTIONS, styleOf } from '../characters/bowling-style.ts';
import { B, BONE_NAMES, jointAt, makeBodyPose, makeRig, solveRig } from '../characters/skeleton.ts';
import type { Rig } from '../characters/skeleton.ts';
import type { Quat, Vec3 } from '../core/math.ts';
import { MatchController } from '../gameplay/match-controller.ts';
import { NATIONS } from '../gameplay/nations.ts';
import { TEAMS } from '../gameplay/teams.ts';
import { PITCH, qRotate } from '../physics/cricket-ball.ts';
import { paceBowler, spinBowler } from '../physics/cricket-bowling.ts';
import type { BowlerProfile } from '../physics/cricket-bowling.ts';

const HZ = 120, P = makeBodyPose(), far = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const at = (r: Rig, b: number, x = 0, y = 0, z = 0): Vec3 => jointAt(r, b, [0, 0, 0], x, y, z);
const SOLES = [[B.FOOT_L, 0.055], [B.FOOT_L, -0.15], [B.FOOT_R, 0.055], [B.FOOT_R, -0.15]] as const;
const BODY = [B.HIPS, B.HEAD, B.UARM_L, B.UARM_R, B.SHIN_L, B.SHIN_R, B.FOOT_L, B.FOOT_R], ARMS = [B.FARM_L, B.FARM_R, B.HAND_L, B.HAND_R], ALL = [...BODY, ...ARMS];

// who bowls with the left arm, who spins the ball and off what
const LEFT = 'keogh botma vora solanki rathi naidoo beckwith bhandari sherwani grewal'.split(' '), FINGER = 'kandasamy dhariwal grewal hollis iyengar vora solanki pillai cutler tanner prescott mirza naidoo lategan beckwith bhandari maddox'.split(' '), WRIST = 'rathi fenn weir gokhale'.split(' ');
/** A bowler with this signature, of a given height. */
function signed(signature: string, height: number): BowlerProfile {
  const arm = LEFT.includes(signature) ? 'left' : 'right';
  if (FINGER.includes(signature) || WRIST.includes(signature)) return spinBowler(WRIST.includes(signature) ? 'wrist' : 'finger', { signature, arm, releaseZ: 0.92 + 0.62 * height });
  return paceBowler({ signature, arm, pace: 140, releaseZ: 1.03 + 0.62 * height });
}
const sides = TEAMS.flatMap((t) => t.players.flatMap((p): [string, BowlerProfile, number][] => (p.bowl ? [[`${p.name} of ${t.name}`, p.bowl, p.look.height]] : [])));
const signatures = Object.keys(SIGNATURE_ACTIONS).map((k): [string, BowlerProfile, number] => [k, signed(k, 1.86), 1.86 / 1.79]);
const everybody = [...sides, ...signatures];

/** Plays an action from the mark to the end of the follow-through. */
function play(act: BowlingAction, look: (r: Rig, t: number) => void): Rig {
  const r = makeRig(act.scale), n = Math.ceil(act.run.tEnd * HZ);
  for (let i = 0; i <= n; i++) { solveRig(bowlingPose(P, act, i / HZ), r); look(r, i / HZ); }
  return r;
}

test('the ball is let go where and when the delivery starts, by everybody, over and round the wicket', () => {
  let worst = 0, who = '';
  for (const [name, b, scale] of everybody) for (const side of ['over', 'round'] as const) {
    const act = planAction(b, side, 0, 0, scale), r = makeRig(act.scale), t = act.run.tRelease, h: Vec3 = [0, 0, 0];
    for (let i = 40; i >= 0; i--) solveRig(bowlingPose(P, act, t - i / HZ), r);
    const d = far(ballInHand(r, b.arm, h), act.run.release);
    if (d > worst) { worst = d; who = `${name} ${side}`; }
    assert.ok(d < 0.01, `${name}, ${side}: ${(d * 100).toFixed(1)} cm from the release point`);
    // all of a front foot behind the popping crease is not asked for, some of it is
    const front = act.falls.find((f) => f.kind === 'front');
    assert.ok(front && PITCH.length - front.a > PITCH.length - PITCH.popping, `${name}, ${side}: over the line`);
    // the ring walks in for two seconds before the ball is bowled
    assert.ok(t > 2.4 && act.run.tEnd > t + 1.2, `${name}: ${t.toFixed(2)} s from the mark to the release`);
  }
  assert.ok(who, `worst ${worst}`);
});

test('planted feet stay planted, no joint jumps and nothing goes into the ground', (t) => {
  let slides = 0, jump = 0, whip = 0, jumper = '', whipper = '';
  for (const [name, b, scale] of everybody) for (const side of ['over', 'round'] as const) {
    if (side === 'round' && b.signature && SIGNATURE_ACTIONS[b.signature]) continue;
    const act = planAction(b, side, 0, 0, scale);
    let one: Vec3[] = [], two: Vec3[] = [], sole: Vec3[] = [], slip = 0, stood = 0, body = 0, arm = 0, bw = '', aw = '', under = 0;
    play(act, (r, time) => {
      const now = ALL.map((j) => at(r, j)), s = SOLES.map(([j, z]) => at(r, j, 0, -0.098, z)), when = (time - act.run.tRelease).toFixed(2);
      if (two.length) now.forEach((p, i) => {
        // how far from where it was going, in a hundred-and-twentieth of a second
        const d = Math.hypot(...[0, 1, 2].map((c) => p[c] - 2 * one[i][c] + two[i][c]));
        if (i < BODY.length) { if (d > body) { body = d; bw = `${BONE_NAMES[ALL[i]]} at ${when}`; } } else if (d > arm) { arm = d; aw = `${BONE_NAMES[ALL[i]]} at ${when}`; }
      });
      for (const p of s) under = Math.max(under, -p[2]);
      if (sole.length) for (const k of [0, 2]) {
        let d = Infinity;
        for (const q of [k, k + 1]) if (s[q][2] < 0.01 && sole[q][2] < 0.01) d = Math.min(d, Math.hypot(s[q][0] - sole[q][0], s[q][1] - sole[q][1]));
        if (d < Infinity) { slip += d; stood += 1 / HZ; }
      }
      two = one; one = now; sole = s;
    });
    const slide = (slip / stood) * 100;
    assert.ok(slide < 7.5, `${name}, ${side}: planted feet slide ${slide.toFixed(1)} cm/s`);
    assert.ok(body < 0.08, `${name}, ${side}: ${bw} is ${(body * 100).toFixed(1)} cm off its course`);
    assert.ok(arm < 0.075, `${name}, ${side}: ${aw} is ${(arm * 100).toFixed(1)} cm off its course`);
    assert.ok(under < 0.01, `${name}, ${side}: ${(under * 100).toFixed(1)} cm into the ground`);
    slides = Math.max(slides, slide); if (body > jump) { jump = body; jumper = `${name}, ${bw}`; } if (arm > whip) { whip = arm; whipper = `${name}, ${aw}`; }
  }
  t.diagnostic(`slides ${slides.toFixed(1)} cm/s; body off course by ${(jump * 100).toFixed(1)} cm (${jumper}), arms by ${(whip * 100).toFixed(1)} cm (${whipper})`);
});

test('the arm comes over straight and the knee of the front leg holds', () => {
  for (const [name, b, scale] of everybody) {
    const act = planAction(b, 'over', 0, 0, scale), left = b.arm === 'left', S = left ? B.UARM_L : B.UARM_R, K = left ? [B.THIGH_R, B.SHIN_R, B.FOOT_R] : [B.THIGH_L, B.SHIN_L, B.FOOT_L], bend: number[] = [];
    const angle = (r: Rig, p: number, q: number, s: number): number => { const a = at(r, p), m = at(r, q), c = at(r, s), x = far(a, m), y = far(m, c), z = far(a, c); return Math.acos(Math.max(-1, Math.min(1, (x * x + y * y - z * z) / (2 * x * y)))) * (180 / Math.PI); };
    let knee = 180, up = false;
    play(act, (r, t) => {
      if (t > act.run.tRelease + 0.004) return;
      if (t > act.run.tBackFoot && at(r, S + 2)[2] > at(r, S)[2]) up = true;
      if (up) bend.push(angle(r, S, S + 1, S + 2));
      if (t > act.run.tFrontFoot) knee = Math.min(knee, angle(r, K[0], K[1], K[2]));
    });
    // fifteen degrees are what the law allows it to straighten by
    assert.ok(up && Math.max(...bend) - Math.min(...bend) < 15, `${name}: the elbow goes from ${Math.min(...bend).toFixed(0)} to ${Math.max(...bend).toFixed(0)}`);
    assert.ok(knee > 110, `${name}: collapses on the front leg, ${knee.toFixed(0)}`);
  }
});

test('a fast bowler stops against a braced front leg, folds over it and gets up again over the next strides', () => {
  for (const [name, b, scale] of everybody) {
    if (b.style !== 'pace') continue;
    const act = planAction(b, 'over', 0, 0, scale), { tFrontFoot: tF, tRelease: tR } = act.run, front = act.falls.find((f) => f.kind === 'front')!, left = b.arm === 'left', S = left ? B.UARM_L : B.UARM_R, toe = left ? B.FOOT_L : B.FOOT_R;
    let late = 0, over = 0, down = 0, up = 90, heel = 0, last: Vec3 | null = null, fast = 0, slow = 99, drag = 0;
    const lean = (r: Rig): number => { const h = at(r, B.HIPS), n = at(r, B.HEAD); return Math.atan2(Math.hypot(h[0] - n[0], h[1] - n[1]), n[2] - h[2]) * (180 / Math.PI); };
    play(act, (r, t) => {
      const h = at(r, B.HIPS), v = last ? (last[0] - h[0]) * HZ : 0; last = h;
      if (Math.abs(t - tF) < 0.5 / HZ) late = at(r, S + 2)[2] - at(r, S)[2];
      if (t < tF - 0.1) fast = Math.max(fast, v); else if (t < tR + 0.05) slow = Math.min(slow, v);
      if (Math.abs(t - tR) < 0.5 / HZ) { over = PITCH.length - h[0] - front.a; drag = at(r, toe, 0, -0.085, -0.15)[2]; }
      if (t > tR + 0.1 && t < tR + 0.35) down += lean(r) / (0.25 * HZ);
      if (t > tR && t < tR + 0.35) heel = Math.max(heel, at(r, toe)[2]);
      if (t > tR + 1) up = Math.min(up, lean(r));
    });
    assert.ok(late < 0.08, `${name}: the bowling arm is up before the front foot is down`);
    assert.ok(over < -0.1 && over > -0.55, `${name}: hips ${over.toFixed(2)} m past the front foot as he lets go`);
    assert.ok(slow < 0.62 * fast, `${name}: runs through the crease, ${fast.toFixed(1)} to ${slow.toFixed(1)} m/s`);
    assert.ok(drag < 0.07, `${name}: the back toe is ${(drag * 100).toFixed(0)} cm up when the ball goes`);
    assert.ok(down > 34 && up < 16, `${name}: folds to ${down.toFixed(0)} and gets up to ${up.toFixed(0)} degrees`);
    assert.ok(heel > 0.32, `${name}: the back foot comes up ${heel.toFixed(2)} m`);
  }
});

test('each has his own front knee, front arm and head, and nobody stands still once the ball has gone', (t) => {
  const deg = (p: Vec3, q: Vec3, s: Vec3): number => { const x = far(p, q), y = far(q, s), z = far(p, s); return Math.acos(Math.max(-1, Math.min(1, (x * x + y * y - z * z) / (2 * x * y)))) * (180 / Math.PI); };
  const seen: Record<string, { knee: number; elbow: number; head: number; hang: number; pause: number }> = {};
  for (const [name, b, scale] of signatures) {
    const act = planAction(b, 'over', 0, 0, scale), { tFrontFoot: tF, tRelease: tR } = act.run, left = b.arm === 'left', S = left ? B.UARM_L : B.UARM_R, O = left ? B.UARM_R : B.UARM_L, K = left ? [B.THIGH_R, B.SHIN_R, B.FOOT_R] : [B.THIGH_L, B.SHIN_L, B.FOOT_L], v = { knee: 0, elbow: 180, head: 0, hang: 0, pause: 9 }, went: Vec3[] = [];
    play(act, (r, time) => {
      const h = at(r, B.HIPS);
      if (Math.abs(time - tF) < 0.5 / HZ) { const p = at(r, S), q = at(r, S + 2); v.hang = (Math.atan2(q[2] - p[2], Math.hypot(q[0] - p[0], q[1] - p[1])) * 180) / Math.PI; }
      if (Math.abs(time - tR) < 0.5 / HZ) { v.knee = deg(at(r, K[0]), at(r, K[1]), at(r, K[2])); const p = at(r, B.HEAD), q = at(r, B.HEAD, 0, 0.1, 0); v.head = Math.acos((q[2] - p[2]) / far(p, q)) * (180 / Math.PI); }
      if (Math.abs(time - tR - 0.03) < 0.05) v.elbow = Math.min(v.elbow, deg(at(r, O), at(r, O + 1), at(r, O + 2)));
      // both hands and the head as they go about his hips, from soon after release until he is through
      if (time > tR + 0.08 && time < tR + 0.4) went.push(...[O + 2, S + 2, B.HEAD].map((j): Vec3 => { const p = at(r, j); return [p[0] - h[0], p[1] - h[1], p[2] - h[2]]; }));
    });
    const N = 7; // about six hundredths of a second
    for (let i = 0; i + 3 * N < went.length; i += 3) v.pause = Math.min(v.pause, Math.max(...[0, 1, 2].map((k) => far(went[i + k], went[i + 3 * N + k]))));
    seen[name] = v;
    if (b.style === 'pace') assert.ok(v.hang < -8, `${name}: the arm is ${v.hang.toFixed(0)} degrees above level as the front foot lands`);
    assert.ok(v.pause > 0.03, `${name}: freezes in the follow-through, ${(v.pause * 100).toFixed(1)} cm in ${((N / HZ) * 1000).toFixed(0)} ms`);
  }
  for (const k of ['kapadia', 'keogh', 'hargrave', 'lockhart', 'winter', 'hathaway']) for (const g of ['garrick', 'qureshi']) assert.ok(seen[k].knee > 167 && seen[k].knee > seen[g].knee + 6, `${k} bowls against a knee of ${seen[k].knee.toFixed(0)}, ${g} of ${seen[g].knee.toFixed(0)}`);
  for (const k of ['hargrave', 'lockhart', 'hathaway']) for (const g of ['kapadia', 'garrick', 'qureshi', 'whittle']) assert.ok(seen[k].elbow < seen[g].elbow - 30, `the front elbow of ${k} folds to ${seen[k].elbow.toFixed(0)}, that of ${g} to ${seen[g].elbow.toFixed(0)}`);
  assert.ok(seen.hathaway.head < seen.lockhart.head && seen.lockhart.head < seen.kapadia.head && seen.kapadia.head - seen.hathaway.head > 8, `heads ${['hathaway', 'lockhart', 'kapadia'].map((k) => seen[k].head.toFixed(0))}`);
  t.diagnostic(Object.entries(seen).map(([k, v]) => `${k} ${v.knee.toFixed(0)}/${v.elbow.toFixed(0)}/${v.head.toFixed(0)}/${v.hang.toFixed(0)}/${(v.pause * 100).toFixed(1)}`).join('; '));
});

test('each star is known by the way he comes in and by what his hands do as he jumps', (t) => {
  type Look = { ahead: number; together: number; hands: number; ball: number; other: number; straight: number; air: number };
  const seen: Record<string, Look> = {};
  for (const [name, b, scale] of signatures) {
    const act = planAction(b, 'over', 0, 0, scale), { tLeap: tJ, tBackFoot: tB, tRelease: tR } = act.run, left = b.arm === 'left', S = left ? B.UARM_L : B.UARM_R, O = left ? B.UARM_R : B.UARM_L, v: Look = { ahead: 9, together: 0, hands: 0, ball: 0, other: 0, straight: 0, air: tB - tJ };
    let n = 0;
    play(act, (r, time) => {
      if (time > tR) return;
      const c = at(r, B.SPINE2), h = at(r, B.HEAD), p = at(r, S + 2), q = at(r, O + 2);
      // in the middle of the run: the hands ahead of the chest, metres, from each other, and above the hips
      if (time > 0.45 * tJ && time < 0.75 * tJ) { v.ahead = Math.min(v.ahead, c[0] - p[0], c[0] - q[0]); v.together = Math.max(v.together, far(p, q)); v.hands += (p[2] + q[2]) / 2 - at(r, B.HIPS)[2]; n++; }
      // and as he takes off: how high they are, against the middle of the head
      if (Math.abs(time - tJ) < 0.5 / HZ) { v.ball = p[2] - h[2]; v.other = q[2] - h[2]; v.straight = far(at(r, S), p) / act.scale; }
    });
    v.hands /= n; seen[name] = v;
  }
  t.diagnostic(Object.entries(seen).map(([k, v]) => `${k} ${[v.ahead, v.together, v.hands, v.ball, v.other, v.straight, v.air].map((x) => x.toFixed(2)).join('/')}`).join('; '));
  const { kapadia, keogh, vora, kandasamy, hathaway, ansari, iyengar } = seen, rest = (...not: string[]): [string, Look][] => Object.entries(seen).filter(([k]) => !not.includes(k));
  assert.ok(kapadia.ahead > 0.35 && kapadia.together < 0.26, `kapadia comes in with both hands out in front of him: ${kapadia.ahead.toFixed(2)} m ahead, ${kapadia.together.toFixed(2)} m apart`);
  assert.ok(kapadia.ball > 0.36 && kapadia.straight > 0.49 && kapadia.other < 0.1, `and takes off with the bowling arm straight up, ${kapadia.ball.toFixed(2)}, and the other straight ahead, ${kapadia.other.toFixed(2)}`);
  for (const [k, v] of rest('kapadia')) assert.ok(v.ahead < kapadia.ahead - 0.1 && v.straight < 0.47, `${k} is taken for kapadia: hands ${v.ahead.toFixed(2)} m ahead, bowling arm ${v.straight.toFixed(2)} m long`);
  for (const [k, v] of rest('keogh')) assert.ok(v.air < keogh.air - 0.03, `${k} jumps as far as keogh, ${v.air.toFixed(2)} s`);
  assert.ok(keogh.ball > 0.05 && keogh.other > 0.15, `keogh takes off with both hands above his brow: ${keogh.ball.toFixed(2)} and ${keogh.other.toFixed(2)}`);
  for (const [k, v] of [['vora', vora], ['kandasamy', kandasamy]] as const) assert.ok(v.together < 0.29 && v.hands > 0.42, `${k} runs in with his hands together at the chin: ${v.together.toFixed(2)} m apart, ${v.hands.toFixed(2)} m above the hips`);
  assert.ok(vora.ball > 0.05 && iyengar.ball > 0.05 && kandasamy.ball < vora.ball - 0.06, `over the head and by the chin: ${[vora, iyengar, kandasamy].map((v) => v.ball.toFixed(2))}`);
  assert.ok(hathaway.other - hathaway.ball > 0.15 && ansari.ball - ansari.other > 0.1, `hathaway's front hand is the high one, ${hathaway.other.toFixed(2)} to ${hathaway.ball.toFixed(2)}, and ansari's bowling hand, ${ansari.ball.toFixed(2)} to ${ansari.other.toFixed(2)}`);
});

/** Turn of a bone about its own length since `was`, deg. */
function spun(r: Rig, bone: number, was: readonly number[]): number {
  const o = bone * 4, q = r.wq, [x, y, z, w] = was, b = w * q[o + 1] - y * q[o + 3] + x * q[o + 2] - z * q[o], a = w * q[o + 3] + x * q[o] + y * q[o + 1] + z * q[o + 2], d = (2 * Math.atan2(b, a) * 180) / Math.PI;
  return d - 360 * Math.round(d / 360);
}
/** A hand against its forearm, as a doctor would measure it, deg: bent towards the palm (+) or laid back (-), towards the thumb (+) or the little finger (-). */
function wrist(r: Rig, right: boolean): [number, number] {
  const h = (right ? B.HAND_R : B.HAND_L) * 4, x = r.lq[h], y = r.lq[h + 1], z = r.lq[h + 2], w = r.lq[h + 3], turn = 2 * Math.atan2(y, w), m = right ? 1 : -1, deg = 180 / Math.PI;
  // where the fingers go, seen from the forearm turned as far as the hand is
  const fx = -2 * (x * y - z * w), fy = -(1 - 2 * (x * x + z * z)), fz = -2 * (y * z + x * w), c = Math.cos(turn), n = Math.sin(turn);
  return [Math.atan2(-m * (fx * c - fz * n), -fy) * deg, Math.asin(Math.max(-1, Math.min(1, -(fx * n + fz * c)))) * deg];
}

test('first the hips come round, then the shoulders, then the arm, and all of it before the ball has gone', (t) => {
  let widest = 0, latest = -1, who = '';
  for (const [name, b, scale] of everybody) {
    const act = planAction(b, 'over', 0, 0, scale), { tBackFoot: tB, tRelease: tR } = act.run, m = b.arm === 'left' ? -1 : 1, H = b.arm === 'left' ? B.HAND_L : B.HAND_R, peak = { hips: [0, 0], chest: [0, 0], hand: [0, 0] };
    let was: number[][] = [], hand: Vec3 | null = null, apart = 0;
    play(act, (r, time) => {
      const now = [B.HIPS, B.SPINE2].map((j) => Array.from(r.wq.subarray(j * 4, j * 4 + 4))), h = at(r, H), k = time - tR;
      if (was.length && time > tB && k < 0.12) {
        const seen = { hips: k < 0 ? spun(r, B.HIPS, was[0]) * m : 0, chest: spun(r, B.SPINE2, was[1]) * m, hand: far(h, hand!) };
        for (const n of ['hips', 'chest', 'hand'] as const) if (seen[n] > peak[n][0]) peak[n] = [seen[n], k];
      }
      if (time > tB && k < 0) { const [q, p, u, v] = [B.UARM_L, B.UARM_R, B.THIGH_L, B.THIGH_R].map((j) => at(r, j)), d = Math.atan2(q[1] - p[1], q[0] - p[0]) - Math.atan2(u[1] - v[1], u[0] - v[0]); apart = Math.max(apart, Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) * (180 / Math.PI)); }
      was = now; hand = h;
    });
    const [a, c, d] = [peak.hips[1], peak.chest[1], peak.hand[1]], says = `hips ${(a * 1000).toFixed(0)}, shoulders ${(c * 1000).toFixed(0)}, hand ${(d * 1000).toFixed(0)} ms`;
    assert.ok(a < c - 0.02 && c < d - 0.01, `${name}: ${says}`);
    assert.ok(d < 0.012, `${name}: the hand is still getting faster when the ball has gone, ${says}`);
    assert.ok(apart > 25 && apart < 72, `${name}: shoulders ${apart.toFixed(0)} degrees behind the hips`);
    widest = Math.max(widest, apart); if (d > latest) { latest = d; who = name; }
  }
  t.diagnostic(`shoulders behind the hips by ${widest.toFixed(0)} degrees at most; the hand is at its fastest ${(latest * 1000).toFixed(0)} ms from release at the latest (${who})`);
});

test('no wrist does what a wrist cannot, and neither hand is ever dead', (t) => {
  const seen = [0, 0, 0, 0];
  for (const [name, b, scale] of everybody) for (const side of ['over', 'round'] as const) {
    if (side === 'round' && b.signature && SIGNATURE_ACTIONS[b.signature]) continue;
    const act = planAction(b, side, 0, 0, scale), tR = act.run.tRelease, most = [[0, 0], [0, 0]];
    play(act, (r, time) => {
      for (const right of [false, true]) {
        const [bent, aside] = wrist(r, right), when = `${name}, ${side}: ${(right === (b.arm === 'right')) ? 'bowling' : 'other'} hand at ${(time - tR).toFixed(2)}`, o = most[right ? 1 : 0];
        assert.ok(bent > -70 && bent < 75, `${when} is bent by ${bent.toFixed(0)}`);
        assert.ok(aside > -34 && aside < 21, `${when} is ${aside.toFixed(0)} to the side`);
        if (time > act.run.tBackFoot - 0.3 && time < tR + 0.3) { o[0] = Math.min(o[0], bent); o[1] = Math.max(o[1], bent); }
        seen[0] = Math.min(seen[0], bent); seen[1] = Math.max(seen[1], bent); seen[2] = Math.min(seen[2], aside); seen[3] = Math.max(seen[3], aside);
      }
    });
    for (const [low, high] of most) assert.ok(high - low > 20, `${name}, ${side}: a hand hardly moves on its arm, ${(high - low).toFixed(0)} degrees`);
  }
  t.diagnostic(`bent from ${seen[0].toFixed(0)} to ${seen[1].toFixed(0)}, aside from ${seen[2].toFixed(0)} to ${seen[3].toFixed(0)} degrees`);
});

test('the ball is held in the fingers, off the palm, and does not slip about in the hand', () => {
  for (const [name, b, scale] of signatures) {
    const act = planAction(b, 'over', 0, 0, scale), right = b.arm === 'right', H = right ? B.HAND_R : B.HAND_L, m = right ? -1 : 1, h: Vec3 = [0, 0, 0];
    let last: Vec3 | null = null;
    play(act, (r, time) => {
      if (time > act.run.tRelease + 0.001) return;
      ballInHand(r, b.arm, h);
      // as the hand sees it: out of the palm, along the fingers, towards the thumb
      const o = at(r, H), d = h.map((x, i) => x - o[i]), axis = (x: number, y: number, z: number): number => { const e = at(r, H, x, y, z); return d.reduce((n, v, i) => n + v * (e[i] - o[i]), 0) / far(e, o); }, now: Vec3 = [axis(m, 0, 0), axis(0, -1, 0), axis(0, 0, -1)];
      assert.ok(now[0] > 0.058 * scale && now[1] > 0.06 * scale && now[1] < 0.11 * scale && now[2] > 0.02 * scale, `${name}: ${now.map((x) => (x * 100).toFixed(1))} cm at ${(time - act.run.tRelease).toFixed(2)}`);
      // it rolls up to the tips of his fingers in the last few hundredths of a second, and nowhere before that
      if (last) assert.ok(far(now, last) < (time > act.run.tRelease - 0.03 ? 0.016 : 0.004), `${name}: the ball moves ${(far(now, last) * 1000).toFixed(0)} mm in the hand at ${(time - act.run.tRelease).toFixed(2)}`);
      last = now;
    });
  }
});

test('the follow-through starts as the ball goes and runs on without a break', (t) => {
  let slack = 9, who = '';
  for (const [name, b, scale] of everybody) {
    const act = planAction(b, 'over', 0, 0, scale), tR = act.run.tRelease, S = b.arm === 'left' ? B.UARM_L : B.UARM_R, up: number[] = [], pace: number[] = [], round: number[] = [];
    let hand: Vec3 | null = null, was: number[] | null = null;
    play(act, (r, time) => {
      const k = time - tR; if (k < -0.02 || k > 0.3) return;
      const p = at(r, S + 2), n = at(r, B.SPINE2), h: Vec3 = [p[0] - n[0], p[1] - n[1], p[2] - n[2]];
      if (hand && was) { pace.push(far(h, hand) * HZ); round.push(spun(r, B.SPINE2, was) * HZ * (b.arm === 'left' ? -1 : 1)); up.push(p[2]); }
      hand = h; was = Array.from(r.wq.subarray(B.SPINE2 * 4, B.SPINE2 * 4 + 4));
    });
    const i = 2, j = i + Math.round(0.05 * HZ);
    // within a twentieth of a second the hand is on its way down and slowing, and the shoulders are still going round
    assert.ok(up[j] < up[i] - 0.15, `${name}: the hand is ${((up[i] - up[j]) * 100).toFixed(0)} cm lower 50 ms after release`);
    assert.ok(pace[j] < pace[i] * 0.97 && pace[j] > pace[i] * 0.35, `${name}: the hand goes at ${pace[i].toFixed(1)} and then ${pace[j].toFixed(1)} m/s`);
    assert.ok(Math.min(...round.slice(i, j)) > 60, `${name}: the shoulders stop at ${Math.min(...round.slice(i, j)).toFixed(0)} degrees a second`);
    // and it does not stop anywhere on its way down and across him
    const least = Math.min(...pace.slice(i, i + Math.round(0.16 * HZ)));
    assert.ok(least > 1.5, `${name}: the arm stops in the follow-through, ${least.toFixed(1)} m/s`);
    if (least < slack) { slack = least; who = name; }
  }
  t.diagnostic(`the hand never goes slower than ${slack.toFixed(1)} m/s in the first sixth of a second (${who})`);
});

test('no two balls are bowled quite alike, and every one of them comes from the hand', () => {
  for (const [name, b, scale] of signatures) {
    const seen = [1, 2, 3].map((ball) => {
      const act = planAction(b, 'over', 0, 0, scale, ball), r = makeRig(act.scale), t = act.run.tRelease, h: Vec3 = [0, 0, 0], out: Vec3[] = [];
      for (let i = 40; i >= -40; i--) { solveRig(bowlingPose(P, act, t - i / HZ), r); if (i === 0) assert.ok(far(ballInHand(r, b.arm, h), act.run.release) < 0.01, `${name}, ball ${ball}: not at the release point`); if (i % 20 === 0) out.push(...[B.HEAD, B.HAND_L, B.HAND_R, B.FOOT_L, B.FOOT_R].map((j) => at(r, j))); }
      assert.ok(Math.abs(act.run.release[2] - planAction(b, 'over', 0, 0, scale).run.release[2]) < 0.05, `${name}, ball ${ball}: lets go ${act.run.release[2].toFixed(2)} m up`);
      return out;
    });
    const apart = (x: Vec3[], y: Vec3[]): number => x.reduce((n, p, i) => n + far(p, y[i]), 0) / x.length;
    for (const [i, j] of [[0, 1], [1, 2], [0, 2]]) { const d = apart(seen[i], seen[j]); assert.ok(d > 0.004 && d < 0.12, `${name}: balls ${i + 1} and ${j + 1} are ${(d * 100).toFixed(1)} cm apart`); }
  }
  const [, b, s] = signatures[0], once = planAction(b, 'over', 0, 0, s, 7), more = planAction(b, 'over', 0, 0, s, 7);
  assert.deepEqual(once.run, more.run);
});

test('nobody bowls like anybody else', () => {
  const ways = sides.map(([, b]) => styleOf(b));
  assert.equal(new Set(ways).size, ways.length, 'two bowlers of the invented sides share an action');
  const told = new Set(signatures.map(([, b, s]) => { const a = planAction(b, 'over', 0, 0, s); return `${a.run.length} ${a.run.speed} ${a.run.tRelease.toFixed(2)} ${a.style.load} ${a.style.slot}`; }));
  assert.equal(told.size, signatures.length);
  // without a signature a bowler still gets an action that suits him
  assert.ok(styleOf(paceBowler({ pace: 146 })).top > styleOf(paceBowler({ pace: 122 })).top);
  assert.notEqual(styleOf(spinBowler('wrist')), styleOf(spinBowler('finger')));
  assert.equal(styleOf(paceBowler({ pace: 130, signature: 'nobody' })).stiff, 0);
});

test('no two bowlers of the real sides move alike, neither into the crease nor after the ball has gone', (t) => {
  // ten joints about the hips, everybody the same height and right-handed, at thirteen moments; how far apart two men are, centimetres a joint
  const J = [B.SPINE2, B.HEAD, B.FARM_L, B.HAND_L, B.FARM_R, B.HAND_R, B.SHIN_L, B.FOOT_L, B.SHIN_R, B.FOOT_R], swap = [0, 1, 4, 5, 2, 3, 8, 9, 6, 7];
  const parts = { gather: ['tLeap', -0.3, 0.26, 4.2], finish: ['tRelease', 0.04, 0.9, 4.5] } as const, bowlers = new Map(NATIONS.flatMap((n) => n.players).flatMap((p) => (p.bowl?.signature ? [[p.bowl.signature, p.bowl] as const] : [])));
  for (const [part, [from, a, b, least]] of Object.entries(parts)) {
    const seen = [...bowlers].map(([who, bowl]) => {
      const act = planAction(bowl, 'over', 0, 0, 1.03), r = makeRig(act.scale), left = bowl.arm === 'left', way: Vec3[] = [];
      for (let i = 0; i <= 12; i++) {
        solveRig(bowlingPose(P, act, act.run[from] + a + ((b - a) * i) / 12), r);
        const h = at(r, B.HIPS), p = J.map((j) => at(r, j));
        J.forEach((_, k) => { const q = p[left ? swap[k] : k]; way.push([q[0] - h[0], (q[1] - h[1]) * (left ? -1 : 1), q[2] - h[2]]); });
      }
      return { who, quick: bowl.style === 'pace', way };
    });
    let near = Infinity, pair = '';
    seen.forEach((x, i) => seen.slice(i + 1).forEach((y) => {
      if (x.quick !== y.quick) return;
      const d = (100 * x.way.reduce((n, p, k) => n + far(p, y.way[k]), 0)) / x.way.length;
      if (d < near) { near = d; pair = `${x.who} and ${y.who}`; }
    }));
    assert.ok(near > least, `${part}: ${pair} are only ${near.toFixed(1)} cm apart`);
    t.diagnostic(`${part}: the most alike are ${pair}, ${near.toFixed(1)} cm a joint`);
  }
});

test('a seam bowler holds the seam up towards the batter and a spinner across his fingers', () => {
  const q: Quat = [0, 0, 0, 1], n: Vec3 = [0, 0, 0];
  for (const [name, b, scale] of sides) {
    const act = planAction(b, 'over', 0, 0, scale), r = makeRig(act.scale);
    for (let i = 30; i >= 0; i--) solveRig(bowlingPose(P, act, act.run.tRelease - i / HZ), r);
    seamInHand(r, b.arm, b.style !== 'pace', q); qRotate(q, 1, 0, 0, n);
    assert.ok(Math.abs(Math.hypot(...q) - 1) < 1e-6);
    // the axis the seam goes round lies across the pitch for one, and along the fingers, more or less upright, for the other
    if (b.style === 'pace') assert.ok(Math.abs(n[1]) > 0.8, `${name}: ${n.map((x) => x.toFixed(2))}`); else assert.ok(Math.abs(n[2]) > 0.5, `${name}: ${n.map((x) => x.toFixed(2))}`);
  }
});

test('from the walk to his mark into the run, and from the follow-through into the field, a bowler never jumps', (t) => {
  let worst = 0, what = '', breaks = 0;
  for (const seed of [41, 77]) {
    const m = new MatchController({ format: 't20', humans: [false, false], seed, tod: 'midday' });
    let one: Vec3[] = [], two: Vec3[] = [], who: unknown = null, end = -1, was = false, since = 9, balls = 0;
    m.start();
    for (let i = 0; i < 60 * 60 * 12 && balls < 40; i++) {
      const before = m.now;
      m.step(1 / 60); m.pose();
      for (const e of m.take()) if (e.type === 'setup') { one = []; balls++; }
      if (m.bowler !== who || m.end !== end || m.now - before < 1 / 61) { one = []; who = m.bowler; end = m.end; }
      if (!one.length) two = [];
      if (was && !m.bowling) { since = 0; breaks++; } else since += 1 / 60;
      was = m.bowling;
      const now = BODY.map((j) => at(m.bowler.rig, j));
      // setting off, and the third of a second in which he becomes a fielder
      if (two.length && ((m.phase === 'runup' && m.runT < 0.5) || (since < 0.33 && m.bowler.act === 'move'))) now.forEach((p, k) => {
        const d = Math.hypot(...[0, 1, 2].map((c) => p[c] - 2 * one[k][c] + two[k][c]));
        if (d > worst) { worst = d; what = `${BONE_NAMES[BODY[k]]} of ${m.bowler.player?.name}, ${m.phase} ${m.runT.toFixed(2)}`; }
      });
      two = one; one = now;
    }
  }
  t.diagnostic(`off course by ${(worst * 100).toFixed(1)} cm at most, ${what}; ${breaks} follow-throughs`);
  assert.ok(breaks > 40 && worst < 0.22, `${what}: ${(worst * 100).toFixed(1)} cm`);
  // he breaks off with a foot coming down, not a moment before it
  const act = planAction(sides[0][1], 'over'), f = act.falls.filter((x) => x.on > act.run.tRelease)[1];
  assert.ok(breaksOff(act, f.on - 0.1) > f.on && breaksOff(act, f.on + 0.01) === f.on + 0.01);
});
