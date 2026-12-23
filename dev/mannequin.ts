// A jointed figure made of capsules, for judging movement before (and without) the real cricketers.
import * as THREE from 'three';
import { B, FIST, PALM, jointAt } from '../src/characters/skeleton.ts';
import type { Rig } from '../src/characters/skeleton.ts';
import { BAT } from '../src/physics/cricket-ball.ts';
import type { Pose } from '../src/physics/cricket-ball.ts';
import type { Vec3 } from '../src/core/math.ts';


const mats = new Map<string, THREE.MeshStandardMaterial>();
const mat = (c: string): THREE.MeshStandardMaterial => { let m = mats.get(c); if (!m) mats.set(c, (m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.75 }))); return m; };
const up = new THREE.Vector3(0, 1, 0), a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();

function limb(g: THREE.Group, p: Vec3, q: Vec3, r: number, color: string): void {
  a.set(p[0], p[2], -p[1]); b.set(q[0], q[2], -q[1]); d.subVectors(b, a);
  const l = d.length(), geo = new THREE.CapsuleGeometry(r, Math.max(0.001, l), 4, 10), m = new THREE.Mesh(geo, mat(color));
  m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(up, d.normalize()); m.castShadow = true;
  g.add(m);
}

export function mannequin(r: Rig, o: { shirt?: string; legs?: string; pads?: boolean; bat?: Pose; ball?: Vec3 } = {}): THREE.Group {
  const g = new THREE.Group(), J = (i: number, x = 0, y = 0, z = 0): Vec3 => jointAt(r, i, [0, 0, 0], x, y, z);
  const shirt = o.shirt ?? '#d8dde2', legs = o.legs ?? '#c8ccd0', skin = '#b98560';
  limb(g, J(B.HIPS, -0.07, 0.02), J(B.HIPS, 0.07, 0.02), 0.12, legs);
  limb(g, J(B.SPINE), J(B.SPINE2), 0.125, shirt); limb(g, J(B.SPINE2, -0.08, 0.05), J(B.SPINE2, 0.08, 0.05), 0.12, shirt);
  limb(g, J(B.CLAV_L), J(B.UARM_L), 0.06, shirt); limb(g, J(B.CLAV_R), J(B.UARM_R), 0.06, shirt);
  limb(g, J(B.NECK), J(B.HEAD), 0.05, skin); limb(g, J(B.HEAD, 0, 0.03, -0.02), J(B.HEAD, 0, 0.09, -0.03), 0.09, skin);
  limb(g, J(B.HEAD, 0, 0.03, -0.1), J(B.HEAD, 0, 0.03, -0.14), 0.018, '#e33');
  for (const s of [0, 1]) {
    const u = s ? B.UARM_R : B.UARM_L, t = s ? B.THIGH_R : B.THIGH_L, side = s ? 1 : -1, c = s ? '#3f7fbf' : '#bf5f3f';
    limb(g, J(u), J(u + 1), 0.045, shirt); limb(g, J(u + 1), J(u + 2), 0.036, skin);
    limb(g, J(u + 2), J(u + 2, -side * FIST, -PALM - 0.02), 0.04, o.bat ? c : skin);
    limb(g, J(u + 2, 0, -0.03, -0.03), J(u + 2, 0, -0.06, -0.07), 0.014, c);
    limb(g, J(t), J(t + 1), 0.075, legs); limb(g, J(t + 1), J(t + 2), 0.05, legs);
    if (o.pads) limb(g, J(t + 1, 0, 0.08, -0.03), J(t + 2, 0, 0.03, -0.03), 0.072, '#f4f4f0');
    limb(g, J(t + 2, 0, -0.055, 0.03), J(t + 2, 0, -0.06, -0.16), 0.036, '#333');
  }
  if (o.bat) {
    const m = new THREE.Group(), w = (x: number, y0: number, y1: number, z0: number, z1: number, col: string): void => { const q = new THREE.Mesh(new THREE.BoxGeometry(x, y1 - y0, z1 - z0), mat(col)); q.position.set(0, (y0 + y1) / 2, (z0 + z1) / 2); q.castShadow = true; m.add(q); };
    w(BAT.halfWidth * 2, BAT.bladeTop, BAT.toe, BAT.back, 0, '#caa56a'); w(BAT.halfWidth * 2, BAT.bladeTop, BAT.toe, 0, BAT.face, '#f0dcae'); w(0.034, BAT.handleTop, BAT.bladeTop, -0.017, 0.017, '#222');
    poseObject(m, o.bat);
    g.add(m);
  }
  if (o.ball) { const s = new THREE.Mesh(new THREE.SphereGeometry(0.036, 16, 12), mat('#c02020')); s.position.set(o.ball[0], o.ball[2], -o.ball[1]); g.add(s); }
  return g;
}

/** Pitch-frame pose (z up) to a scene object (y up). */
export function poseObject(o: THREE.Object3D, p: Pose): void {
  o.position.set(p.p[0], p.p[2], -p.p[1]);
  o.quaternion.set(p.q[0], p.q[2], -p.q[1], p.q[3]);
  // the axes themselves turn: pitch z is scene y
  o.quaternion.multiply(turn);
}
const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
