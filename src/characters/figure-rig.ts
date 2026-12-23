// Turns a solved Rig into the bone matrices of a skinned mesh.
//
// The rig's thirty bones are joined by fourteen helpers that turn only part of the way with a shoulder, elbow, wrist,
// hip, knee or ankle. Skin that is half way round a joint follows a helper instead of averaging two far-apart bones,
// which is what makes a raised bowling arm or a squatting keeper pinch in ordinary skinning. The matrices are written
// straight from the rig, so there is no tree of bone objects for the renderer to walk.
import * as THREE from 'three';
import { B, BONE_COUNT, OFFSET, PARENT, REST } from './skeleton.ts';
import type { Rig } from './skeleton.ts';

/** child joint and the share of its turn; the order fixes the helper's index after the thirty rig bones */
const HELPERS: readonly (readonly [number, number])[] = [
  [B.UARM_L, 1 / 3], [B.UARM_L, 2 / 3], [B.UARM_R, 1 / 3], [B.UARM_R, 2 / 3], [B.FARM_L, 0.5], [B.FARM_R, 0.5], [B.HAND_L, 0.5], [B.HAND_R, 0.5],
  [B.THIGH_L, 0.5], [B.THIGH_R, 0.5], [B.SHIN_L, 0.5], [B.SHIN_R, 0.5], [B.FOOT_L, 0.5], [B.FOOT_R, 0.5],
];
export const SKIN_BONES = BONE_COUNT + HELPERS.length;
export const HELPER = { SHOULDER_L: 30, SHOULDER_R: 32, ELBOW_L: 34, ELBOW_R: 35, WRIST_L: 36, WRIST_R: 37, HIP_L: 38, HIP_R: 39, KNEE_L: 40, KNEE_R: 41, ANKLE_L: 42, ANKLE_R: 43 } as const;

// A shoulder can turn through more than half a circle, where "part of the way" stops being well defined. The swing is
// measured through a direction in the middle of what an arm can do (out, down and forward), which moves the one
// ambiguous direction to a place no arm reaches: up, back and across behind the head.
const MID_L = new THREE.Vector3(-0.72, -0.5, -0.48).normalize(), MID_R = new THREE.Vector3(0.72, -0.5, -0.48).normalize(), DOWN = new THREE.Vector3(0, -1, 0);
const TO_MID_L = new THREE.Quaternion().setFromUnitVectors(DOWN, MID_L), TO_MID_R = new THREE.Quaternion().setFromUnitVectors(DOWN, MID_R);

const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion(), v = new THREE.Vector3(), idle = new THREE.Quaternion();

export class RigSkeleton extends THREE.Skeleton {
  /** rotation of each bone in the figure's frame, xyzw */
  readonly turn = new Float32Array(BONE_COUNT * 4);
  readonly place = new Float32Array(BONE_COUNT * 3);
  /** last unwrapped roll of each upper arm, so its helpers never flip when the roll passes half a turn */
  private readonly roll = [0, 0];

  constructor() {
    super(Array.from({ length: SKIN_BONES }, () => new THREE.Bone()), Array.from({ length: SKIN_BONES }, () => new THREE.Matrix4()));
    this.boneMatrices = new Float32Array(SKIN_BONES * 16);
    this.computeBoneTexture();
    for (let i = 0; i < SKIN_BONES; i++) idleMatrix.toArray(this.boneMatrices!, i * 16);
  }

  /** The renderer calls this every frame; the matrices are already there. */
  override update(): void { /* written by set() */ }

  set(rig: Rig): void {
    const { turn, place } = this, lq = rig.lq;
    place[0] = rig.wp[0]; place[1] = rig.wp[1]; place[2] = rig.wp[2];
    for (let i = 0; i < BONE_COUNT; i++) {
      const o = i * 4, p = PARENT[i];
      qb.fromArray(lq, o);
      if (p >= 0) {
        qa.fromArray(turn, p * 4);
        v.fromArray(OFFSET, i * 3).applyQuaternion(qa);
        place[i * 3] = place[p * 3] + v.x; place[i * 3 + 1] = place[p * 3 + 1] + v.y; place[i * 3 + 2] = place[p * 3 + 2] + v.z;
        qb.premultiply(qa);
      }
      qb.toArray(turn, o);
      this.write(i, qb, i);
    }
    for (let h = 0; h < HELPERS.length; h++) {
      const [child, k] = HELPERS[h];
      qb.fromArray(lq, child * 4);
      if (h < 4) this.shoulder(h < 2 ? 0 : 1, qb, k); else { if (qb.w < 0) qb.set(-qb.x, -qb.y, -qb.z, -qb.w); qb.slerp(idle, 1 - k); }
      qa.fromArray(turn, PARENT[child] * 4);
      this.write(BONE_COUNT + h, qb.premultiply(qa), child);
    }
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  }

  /** Part `k` of an upper arm's rotation `q`, continuous over everything an arm can do. */
  private shoulder(side: 0 | 1, q: THREE.Quaternion, k: number): void {
    v.set(0, -1, 0).applyQuaternion(q);
    qc.setFromUnitVectors(side ? MID_R : MID_L, v).multiply(side ? TO_MID_R : TO_MID_L);        // the swing, with no roll of its own
    // what is left is roll about the arm
    const s = qa.copy(qc).invert().multiply(q);
    let roll = 2 * Math.atan2(s.y, s.w);
    const last = this.roll[side];
    roll += Math.round((last - roll) / (2 * Math.PI)) * 2 * Math.PI;
    if (Math.abs(roll) > 4.4) roll -= Math.sign(roll) * 2 * Math.PI;
    this.roll[side] = roll;
    // swing fraction: blend from rest in quaternion space, where this lift of the swing never meets its antipode
    q.set(qc.x * k, qc.y * k, qc.z * k, qc.w * k + (1 - k)).normalize();
    q.multiply(s.set(0, Math.sin(roll * k / 2), 0, Math.cos(roll * k / 2)));
  }

  /** Matrix that carries rest-pose points with bone rotation `q` about the joint `j`. */
  private write(at: number, q: THREE.Quaternion, j: number): void {
    const m = this.boneMatrices!, o = at * 16, { x, y, z, w } = q, px = REST[j * 3], py = REST[j * 3 + 1], pz = REST[j * 3 + 2];
    const xx = x * (x + x), xy = x * (y + y), xz = x * (z + z), yy = y * (y + y), yz = y * (z + z), zz = z * (z + z), wx = w * (x + x), wy = w * (y + y), wz = w * (z + z);
    const a = 1 - yy - zz, b = xy + wz, c = xz - wy, d = xy - wz, e = 1 - xx - zz, f = yz + wx, g = xz + wy, h = yz - wx, i = 1 - xx - yy;
    m[o] = a; m[o + 1] = b; m[o + 2] = c; m[o + 4] = d; m[o + 5] = e; m[o + 6] = f; m[o + 8] = g; m[o + 9] = h; m[o + 10] = i;
    const P = this.place, k = j * 3;
    m[o + 12] = P[k] - (a * px + d * py + g * pz); m[o + 13] = P[k + 1] - (b * px + e * py + h * pz); m[o + 14] = P[k + 2] - (c * px + f * py + i * pz); m[o + 15] = 1;
  }
}
const idleMatrix = new THREE.Matrix4();
