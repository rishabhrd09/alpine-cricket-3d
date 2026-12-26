// What a bowling action does, in numbers: node --import tsx dev/action-measure.ts [signature,signature | all] [out.json]
// Times are milliseconds from the release (- before it), angles degrees. See dev/action.html for the pictures.
import { writeFileSync } from 'node:fs';
import type { Vec3 } from '../src/core/math.ts';
import { bowlingPose, planAction } from '../src/characters/bowling-anim.ts';
import { B, BONE_NAMES, jointAt, makeBodyPose, makeRig, solveRig } from '../src/characters/skeleton.ts';
import type { Rig } from '../src/characters/skeleton.ts';
import { NATIONS } from '../src/gameplay/nations.ts';
import { TEAMS } from '../src/gameplay/teams.ts';

const HZ = 240, D = 180 / Math.PI, everybody = [...NATIONS, ...TEAMS].flatMap((t) => t.players).filter((p) => p.bowl);
const want = process.argv[2] ?? 'hargrave,keogh,kapadia,iyengar,vora,fenn', who = want === 'all' ? everybody : want.split(',').map((s) => everybody.find((p) => p.signature === s || p.bowl!.signature === s)!);
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], len = (a: Vec3): number => Math.hypot(...a), dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const between = (a: Vec3, b: Vec3): number => Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (len(a) * len(b))))) * D, wrap = (a: number): number => ((a + 540) % 360) - 180;
const at = (r: Rig, b: number): Vec3 => jointAt(r, b, [0, 0, 0]);
/** Hand against forearm: bent towards the palm (+) or the back of the hand (-), towards the thumb (+) or the little finger (-), and the turn of the whole forearm from the elbow to the hand, palm down (+). */
export function wristOf(r: Rig, s: 0 | 1): { flex: number; dev: number; turn: number } {
  const h = (s ? B.HAND_R : B.HAND_L) * 4, q = r.lq, x = q[h], y = q[h + 1], z = q[h + 2], w = q[h + 3], m = s ? 1 : -1, tw = 2 * Math.atan2(y, w), f = (s ? B.FARM_R : B.FARM_L) * 4;
  // where the fingers (-y of the hand) go, seen from the forearm turned as far as the hand is: palm of the right hand is -x, its thumb -z
  const x0 = -(2 * (x * y - z * w)), y0 = -(1 - 2 * (x * x + z * z)), z0 = -(2 * (y * z + x * w)), c = Math.cos(tw), n = Math.sin(tw), fx = x0 * c - z0 * n, fz = x0 * n + z0 * c;
  return { flex: Math.atan2(-m * fx, -y0) * D, dev: Math.asin(Math.max(-1, Math.min(1, -fz))) * D, turn: m * wrap(tw * D + 2 * Math.atan2(q[f + 1], q[f + 3]) * D) };
}
/** Turn of a bone about its own length since `was`, deg. */
function spunBy(r: Rig, b: number, was: number[]): number {
  const o = b * 4, [ax, ay, az, aw] = was, q = r.wq, y = -(ax * q[o + 2] * -1 + az * q[o]) + aw * q[o + 1] - ay * q[o + 3], w = aw * q[o + 3] + ax * q[o] + ay * q[o + 1] + az * q[o + 2];
  return wrap(2 * Math.atan2(y, w) * D);
}
const all: Record<string, unknown> = {};
for (const p of who) {
  const b = p.bowl!, act = planAction(b, 'over', 0, 0, p.look.height), run = act.run, m = b.arm === 'left' ? -1 : 1, r = makeRig(act.scale), P = makeBodyPose(), tR = run.tRelease, S = m > 0 ? B.UARM_R : B.UARM_L, O = m > 0 ? B.UARM_L : B.UARM_R, front = m > 0 ? [B.THIGH_L, B.SHIN_L, B.FOOT_L] : [B.THIGH_R, B.SHIN_R, B.FOOT_R], side = m > 0 ? 1 : 0;
  const J = [B.HEAD, B.UARM_L, B.UARM_R, B.FARM_L, B.FARM_R, B.HAND_L, B.HAND_R, B.SHIN_L, B.SHIN_R, B.FOOT_L, B.FOOT_R, B.HIPS];
  let last: { hip: number[]; chest: number[]; arm: Vec3; hand: Vec3; h: Vec3 } | null = null;
  const peak = { hip: [0, 0], chest: [0, 0], arm: [0, 0], hand: [0, 0], front: [0, 0] }, knee = { at: 0, min: 180, rel: 0 }, elbow: number[] = [], sep = { at: 0, max: 0, when: 0 }, w = { flex: [999, -999], dev: [999, -999], turn: [999, -999] }, off = { flex: [999, -999], dev: [999, -999], turn: [999, -999] }, tilt = { side: 0, fwd: 0, down: 0 };
  let one: Vec3[] = [], two: Vec3[] = [], three: Vec3[] = [], jerk = 0, jerker = '', acc = 0, accer = '', slip = 0, stood = 0, tip: Vec3[] = [], oArm: Vec3 | null = null, still = 9, stiller = 0, armRel = 0, tuckAt = 999, tuck = 180;
  const hist: Vec3[][] = [];
  for (let i = 0; i <= Math.ceil(run.tEnd * HZ); i++) {
    const t = i / HZ, k = t - tR; solveRig(bowlingPose(P, act, t), r);
    const j = J.map((q) => at(r, q)), hl = at(r, B.THIGH_L), hr = at(r, B.THIGH_R), sl = at(r, B.UARM_L), sr = at(r, B.UARM_R), hip = Math.atan2(hl[1] - hr[1], hl[0] - hr[0]) * D, chest = Math.atan2(sl[1] - sr[1], sl[0] - sr[0]) * D, up = sub(at(r, S + 1), at(r, S)), hand = at(r, S + 2), ku = sub(at(r, front[0]), at(r, front[1])), kd = sub(at(r, front[2]), at(r, front[1])), kn = between(ku, kd), el = between(sub(at(r, S), at(r, S + 1)), sub(hand, at(r, S + 1))), trunk = sub(at(r, B.NECK), at(r, B.HIPS)), o = sub(at(r, O + 1), at(r, O)), oel = between(sub(at(r, O), at(r, O + 1)), sub(at(r, O + 2), at(r, O + 1)));
    if (last && k > -0.45 && k < 0.2) {
      const rate = { hip: spunBy(r, B.HIPS, last.hip) * m * HZ, chest: spunBy(r, B.SPINE2, last.chest) * m * HZ, arm: between(up, last.arm) * HZ, hand: len(sub(hand, last.hand)) * HZ, front: oArm ? between(o, oArm) * HZ : 0 };
      for (const n of ['hip', 'chest', 'arm', 'hand', 'front'] as const) if (rate[n] > peak[n][0] && (n !== 'hip' || k < 0)) peak[n] = [rate[n], k];
    }
    oArm = o; last = { hip: Array.from(r.wq.subarray(0, 4)), chest: Array.from(r.wq.subarray(B.SPINE2 * 4, B.SPINE2 * 4 + 4)), arm: up, hand, h: j[11] };
    const s = Math.abs(wrap(chest - hip)); if (k > -0.35 && k < 0 && s > sep.max) { sep.max = s; sep.when = k; }
    if (Math.abs(t - run.tFrontFoot) < 0.5 / HZ) { knee.at = kn; sep.at = s; }
    if (t > run.tFrontFoot && k <= 0.002) knee.min = Math.min(knee.min, kn);
    if (Math.abs(k) < 0.5 / HZ) { knee.rel = kn; tilt.side = Math.atan2(-trunk[1] * m * -1, trunk[2]) * D; tilt.fwd = Math.atan2(-trunk[0], trunk[2]) * D; const a = sub(hand, at(r, S)); armRel = Math.atan2(-a[1] * m, a[2]) * D; }
    if (k > 0 && k < 0.5) tilt.down = Math.max(tilt.down, between(trunk, [0, 0, 1]));
    if (k > -0.35 && k < 0.1 && oel < tuck) { tuck = oel; tuckAt = k; }
    if (t > run.tBackFoot && k <= 0.002 && hand[2] > at(r, S)[2]) elbow.push(el);
    if (k > -0.7 && k < 0.7) { const v = wristOf(r, side as 0 | 1), u = wristOf(r, (1 - side) as 0 | 1); for (const n of ['flex', 'dev', 'turn'] as const) { w[n][0] = Math.min(w[n][0], v[n]); w[n][1] = Math.max(w[n][1], v[n]); } for (const n of ['flex', 'dev', 'turn'] as const) { off[n][0] = Math.min(off[n][0], u[n]); off[n][1] = Math.max(off[n][1], u[n]); } }
    if (three.length) j.forEach((q, n) => {
      const a2 = Math.hypot(...[0, 1, 2].map((c) => q[c] - 2 * one[n][c] + two[n][c])) * HZ * HZ, j3 = Math.hypot(...[0, 1, 2].map((c) => q[c] - 3 * one[n][c] + 3 * two[n][c] - three[n][c])) * HZ * HZ * HZ;
      if (a2 > acc) { acc = a2; accer = `${BONE_NAMES[J[n]]}@${(k * 1000).toFixed(0)}`; } if (j3 > jerk) { jerk = j3; jerker = `${BONE_NAMES[J[n]]}@${(k * 1000).toFixed(0)}`; }
    });
    const soles = [B.FOOT_L, B.FOOT_R].flatMap((q) => [0.055, -0.15].map((z) => jointAt(r, q, [0, 0, 0], 0, -0.098, z)));
    if (tip.length) for (const q of [0, 2]) { let d = 9; for (const e of [q, q + 1]) if (soles[e][2] < 0.01 && tip[e][2] < 0.01) d = Math.min(d, Math.hypot(soles[e][0] - tip[e][0], soles[e][1] - tip[e][1])); if (d < 9) { slip += d; stood += 1 / HZ; } }
    tip = soles; three = two; two = one; one = j;
    // both hands and the head against the hips: does anything ever stop dead once the ball has gone
    if (k > 0 && k < 0.6) hist.push([j[5], j[6], j[0]].map((q) => sub(q, j[11])));
  }
  const N = Math.round(0.06 * HZ);
  for (let i = 0; i + N < hist.length; i++) { const d = Math.max(...[0, 1, 2].map((c) => len(sub(hist[i + N][c], hist[i][c])))); if (d < still) { still = d; stiller = i / HZ; } }
  const ms = (x: number): string => (x * 1000).toFixed(0).padStart(4), n0 = (x: number): string => x.toFixed(0), rg = (x: number[]): string => `${n0(x[0])}..${n0(x[1])}`;
  const steps = act.falls.filter((f) => f.on > tR && f.kind === 'follow').slice(0, 3).map((f) => `${f.left === (m > 0) ? 'front' : 'back'}${f.a.toFixed(2)}/${f.l.toFixed(2)}@${ms(f.on - tR).trim()}`), ff = act.falls.find((f) => f.kind === 'front')!;
  const row = { name: p.signature ?? b.signature, style: `${b.style} ${b.arm}`, bfc: run.tBackFoot - tR, ffc: run.tFrontFoot - tR, hip: peak.hip, chest: peak.chest, arm: peak.arm, hand: peak.hand, front: peak.front, sep, knee, elbow: [Math.min(...elbow), Math.max(...elbow)], wrist: w, off, armRel, tilt, tuck: [tuck, tuckAt], still: [still, stiller], jerk: [jerk, jerker], acc: [acc, accer], slip: (slip / stood) * 100 };
  all[`${row.name}`] = row;
  console.log(`${String(row.name).padEnd(10)} ${row.style.padEnd(12)} BFC${ms(row.bfc)} FFC${ms(row.ffc)} | peaks hip${ms(peak.hip[1])}(${n0(peak.hip[0])}) chest${ms(peak.chest[1])}(${n0(peak.chest[0])}) arm${ms(peak.arm[1])}(${n0(peak.arm[0])}) hand ${peak.hand[0].toFixed(1)}m/s${ms(peak.hand[1])} | sep max ${n0(sep.max)}@${ms(sep.when)} ffc ${n0(sep.at)} | knee ${n0(knee.at)}/${n0(knee.min)}/${n0(knee.rel)} | elbow ${rg(row.elbow)} | front arm shut ${n0(tuck)}@${ms(tuckAt)}`);
  console.log(`${''.padEnd(10)} wrist flex ${rg(w.flex)} dev ${rg(w.dev)} turn ${rg(w.turn)} | off hand flex ${rg(off.flex)} dev ${rg(off.dev)} turn ${rg(off.turn)} | arm at release ${n0(armRel)} trunk side ${n0(tilt.side)} fwd ${n0(tilt.fwd)} fold ${n0(tilt.down)} | front foot ${ff.a.toFixed(2)}/${ff.l.toFixed(2)} then ${steps.join(' ')} | stillest ${(still * 100).toFixed(1)}cm/60ms@${ms(stiller)} | acc ${n0(acc / 9.81)}g ${accer} jerk ${(jerk / 1e4).toFixed(1)} ${jerker} | slide ${row.slip.toFixed(1)}cm/s`);
}
if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(all));
