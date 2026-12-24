// The pose solver: joints stay joined, hands reach what they hold, planted feet stay planted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  B, BONE_COUNT, FARM, OFFSET, PARENT, SHIN, THIGH, UARM, aimArm, balance, blendRig, copyRig, footOn, fistAt, jointAt, makeBodyPose, makeRig, orientHand, reachArm, setFoot, shortfall, solveRig,
} from '../characters/skeleton.ts';
import { readPack } from '../characters/figure-assets.ts';
import { limberNeck } from '../characters/figure-people.ts';
import type { Vec3 } from '../core/math.ts';

const d = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const at = (r: ReturnType<typeof makeRig>, b: number): Vec3 => jointAt(r, b, [0, 0, 0]);

function sample(): ReturnType<typeof makeBodyPose> {
  const P = makeBodyPose();
  P.yaw = -1.3; P.px = 1.4; P.py = 0.3; P.pz = 0.84; P.hipYaw = 0.3; P.hipLean = 0.2; P.chestYaw = 0.4; P.chestLean = 0.25;
  setFoot(P.feet[0], 1.75, 0.1, -0.9); setFoot(P.feet[1], 1.02, 0.36, -1.5, 0, 0.6);
  return P;
}

test('bones keep their length and the local rotations rebuild the same skeleton', () => {
  const P = sample(), r = makeRig(1.03);
  reachArm(P.arms[0], 1.5, -0.1, 0.8, 0.8, 0.2, 0.2); aimArm(P.arms[1], -0.4, 0.1, 1, 0.95, -1, 0, 0);
  P.look = true; P.lx = 18; P.ly = -0.4; P.lz = 2;
  solveRig(P, r);
  const len = (a: number, b: number): number => d(at(r, a), at(r, b)) / 1.03;
  for (const [a, b, l] of [[B.THIGH_L, B.SHIN_L, THIGH], [B.SHIN_L, B.FOOT_L, SHIN], [B.THIGH_R, B.SHIN_R, THIGH], [B.UARM_L, B.FARM_L, UARM], [B.FARM_L, B.HAND_L, FARM], [B.UARM_R, B.FARM_R, UARM], [B.FARM_R, B.HAND_R, FARM]]) {
    assert.ok(Math.abs(len(a, b) - l) < 2e-4, `${a}-${b}: ${len(a, b)} vs ${l}`);
  }
  // forward kinematics from the local rotations alone
  const q = new Float32Array(BONE_COUNT * 4), p = new Float32Array(BONE_COUNT * 3);
  const rot = (i: number, x: number, y: number, z: number): Vec3 => { const [a, b, c, w] = q.subarray(i * 4, i * 4 + 4), tx = 2 * (b * z - c * y), ty = 2 * (c * x - a * z), tz = 2 * (a * y - b * x); return [x + w * tx + b * tz - c * ty, y + w * ty + c * tx - a * tz, z + w * tz + a * ty - b * tx]; };
  for (let i = 0; i < BONE_COUNT; i++) {
    const [x, y, z, w] = r.lq.subarray(i * 4, i * 4 + 4), n = PARENT[i];
    assert.ok(Math.abs(Math.hypot(x, y, z, w) - 1) < 1e-4, `bone ${i} is a unit rotation`);
    if (n < 0) { q.set([x, y, z, w]); p.set(r.wp.subarray(0, 3)); continue; }
    const [ax, ay, az, aw] = q.subarray(n * 4, n * 4 + 4);
    q.set([aw * x + ax * w + ay * z - az * y, aw * y - ax * z + ay * w + az * x, aw * z + ax * y - ay * x + az * w, aw * w - ax * x - ay * y - az * z], i * 4);
    const o = rot(n, OFFSET[i * 3], OFFSET[i * 3 + 1], OFFSET[i * 3 + 2]);
    for (let k = 0; k < 3; k++) { p[i * 3 + k] = p[n * 3 + k] + o[k]; assert.ok(Math.abs(p[i * 3 + k] - r.wp[i * 3 + k]) < 2e-3, `bone ${i}`); }
  }
});

test('fists arrive where they are sent, with or without an orientation', () => {
  const P = sample(), r = makeRig(0.98), f: Vec3 = [0, 0, 0];
  for (const t of [[1.35, -0.2, 0.75], [1.5, -0.3, 1.2], [1.25, -0.1, 1.5]] as Vec3[]) for (const held of [false, true]) {
    for (const s of [0, 1] as const) { reachArm(P.arms[s], t[0], t[1], t[2] + s * 0.12, 0.3, 0.3, -1, 0.9); if (held) orientHand(P.arms[s], 0, 0.75, -0.66, s ? 1 : -1, 0, 0.1); }
    P.stretch = 0.6;
    solveRig(P, r);
    for (const s of [0, 1] as const) { fistAt(r, s, f); assert.ok(d(f, [t[0], t[1], t[2] + s * 0.12]) < (held ? 0.012 : 0.05), `${held} ${s}: ${f} vs ${t}`); }
  }
});

test('planted feet do not leave their marks, whatever the hips do', () => {
  const P = sample(), r = makeRig(1);
  for (const z of [0.95, 0.8, 0.5]) for (const lean of [0, 0.5]) {
    P.pz = z; P.hipLean = lean;
    solveRig(P, r);
    const l = at(r, B.FOOT_L), rr = at(r, B.FOOT_R);
    assert.ok(Math.hypot(l[0] - 1.75, l[1] - 0.1) < 0.01 && Math.abs(l[2] - 0.098) < 0.01, `flat: ${l}`);
    assert.ok(rr[2] > 0.14 && rr[2] < 0.2 && Math.hypot(rr[0] - 1.02, rr[1] - 0.36) < 0.08, `heel up: ${rr}`);
    assert.ok(at(r, B.SHIN_L)[0] > 1.5, 'the front knee bends over the toes');
  }
  // too long a stride lowers the hips rather than stretching the leg
  setFoot(P.feet[0], 2.1, 0.1, 0); P.pz = 0.95; P.hipLean = 0;
  solveRig(P, r);
  assert.ok(at(r, B.HIPS)[2] < 0.8 && Math.hypot(at(r, B.FOOT_L)[0] - 2.1, at(r, B.FOOT_L)[1] - 0.1) < 0.03);
});

test('blending two poses passes through sensible ones', () => {
  const P = sample(), a = makeRig(), b = makeRig(), m = makeRig();
  solveRig(P, a);
  P.yaw = -0.6; P.pz = 0.9; P.hipLean = 0; P.chestYaw = 0.1; aimArm(P.arms[1], 1, 0, 0.5, 0.9, 0, 0, -1);
  solveRig(P, b);
  blendRig(a, b, 0, m);
  assert.ok(d(at(m, B.HAND_R), at(a, B.HAND_R)) < 1e-3);
  blendRig(a, b, 0.5, m);
  assert.ok(Math.abs(d(at(m, B.UARM_R), at(m, B.FARM_R)) - UARM) < 1e-3 && at(m, B.HEAD)[2] > 1.3);
});

test('a foot out of reach says how far the hips must come down, and is reached when they do', () => {
  const P = makeBodyPose(), r = makeRig(1);
  P.px = P.py = P.yaw = 0; P.pz = 0.95; setFoot(P.feet[0], 0.75, 0.09, 0); setFoot(P.feet[1], -0.1, -0.09, 0);
  const need = shortfall(P, 0, 1);
  assert.ok(need > 0.1 && need < 0.45 && shortfall(P, 1, 1) < 0.02, `${need}`);
  P.pz -= need + 0.02;
  assert.ok(shortfall(P, 0, 1) < 0);
  solveRig(P, r);
  assert.ok(d(at(r, B.FOOT_L), [0.75, 0.09, 0.098]) < 0.01 && Math.abs(at(r, B.HIPS)[2] - P.pz) < 0.02);
});

test('a blend carries the body along while the standing foot stays, and a move to another place is not stretched across', () => {
  const P = makeBodyPose(), a = makeRig(), b = makeRig(), m = makeRig(), foot = { x: 0, y: 0, hd: 0, z: 0, pitch: 0, knee: 0, planted: true, aimed: false, kx: 1, ky: 0, kz: 0 };
  P.px = P.py = P.yaw = 0; P.pz = 0.93; P.time = 1; setFoot(P.feet[0], 0, 0.1, 0); setFoot(P.feet[1], 0, -0.1, 0);
  solveRig(P, a); copyRig(m, a);
  for (let i = 1; i <= 3; i++) {
    P.time = 1 + i / 60; P.px = 0.02 * i; setFoot(P.feet[0], 0.4, 0.1, 0); setFoot(P.feet[1], 0.4, -0.1, 0);
    solveRig(P, b); a.x = P.px; blendRig(a, b, 0.05 * i, m);
    footOn(m, 1, foot);
    assert.ok(Math.hypot(foot.x, foot.y + 0.1) < 0.002 && foot.planted, `right foot at ${foot.x}, ${foot.y}`);
  }
  P.time = 2; P.px = 30; setFoot(P.feet[0], 30, 0.1, 0); setFoot(P.feet[1], 30, -0.1, 0);
  solveRig(P, b); blendRig(a, b, 0.1, m);
  assert.ok(d(at(m, B.HEAD), at(b, B.HEAD)) < 1e-4);
});

test('the centre of mass sits in the hips of someone upright and moves with a lean', () => {
  const P = makeBodyPose(), r = makeRig(1), c: Vec3 = [0, 0, 0];
  P.px = P.py = P.yaw = 0; P.pz = 0.96; setFoot(P.feet[0], 0, 0.1, 0); setFoot(P.feet[1], 0, -0.1, 0);
  balance(solveRig(P, r), c);
  assert.ok(Math.abs(c[0]) < 0.06 && Math.abs(c[1]) < 0.02 && c[2] > 0.85 && c[2] < 1.15, `${c}`);
  const x = c[0]; P.hipLean = 0.5; balance(solveRig(P, r), c);
  assert.ok(c[0] > x + 0.08);
});

test('points of the head that lie together follow the same bones, so no seam opens as it turns', () => {
  const pack = readPack(new Uint8Array(readFileSync(new URL('../characters/assets/people.bin', import.meta.url)))), head = pack.get('head')!, si = head.skinIndex!, sw = head.skinWeight!;
  limberNeck(head, [pack.get('scalp')!, pack.get('beard')!]);
  const share = (i: number, bone: number): number => { let s = 0; for (let c = 0; c < 4; c++) if (si[i * 4 + c] === bone) s += sw[i * 4 + c]; return s; }, at = new Map<string, number>();
  let pairs = 0;
  for (let i = 0; i < head.count; i++) {
    assert.equal(sw[i * 4] + sw[i * 4 + 1] + sw[i * 4 + 2] + sw[i * 4 + 3], 255);
    const p = head.position.subarray(i * 3, i * 3 + 3), k = Array.from(p, (v) => Math.round(v * 1e4)).join(), j = at.get(k);
    if (p[1] > 1.612) assert.equal(share(i, B.HEAD), 255, 'the skull and the ears are rigid');
    if (j === undefined) { at.set(k, i); continue; }
    pairs++;
    for (let c = 0; c < 4; c++) assert.ok(Math.abs(share(i, si[i * 4 + c]) - share(j, si[i * 4 + c])) <= 6, `torn at ${k}`);
  }
  assert.ok(pairs > 100);
});
