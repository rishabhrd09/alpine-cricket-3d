// Batting gloves. A glove on a bat is a fist, so it is modelled as one: rolls of padding laid round the handle, the thumb
// closed over the ends of them. What is stored is the open hand of the rest pose, worked out by undoing the bend of the
// finger joints, so that when the skeleton closes the hand again every roll comes back exactly to where it was laid.
import * as THREE from 'three';
import { HELPER } from './figure-rig.ts';
import { type MeshBuilder, PAL, SURF } from './figure-mesh.ts';
import { B, FIST, KNUCKLE, PALM, REST, SLANT } from './skeleton.ts';

type P3 = [number, number, number];
/** How far the hand is closed round a handle, as the batting code asks for it. */
const CLOSED = 0.92;
/** Half the thickness of a handle with its rubber on it. */
const HANDLE = 0.0185;
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
const smooth = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// The hand hangs from the wrist: -y along the fingers, +x out of the palm, -z on the side of the thumb. The handle lies
// across it at a slant, towards the tips of the fingers on the side of the thumb. s along it, n and d across it.
const SA = Math.sin(SLANT), CA = Math.cos(SLANT);
const onHandle = (angle: number, away: number, s: number): P3 => { const n = Math.cos(angle) * away, d = Math.sin(angle) * away; return [FIST + n, -PALM - SA * s - CA * d, -0.006 - CA * s + SA * d]; };
const fromHandle = (p: P3): [number, number, number] => { const n = p[0] - FIST, y = p[1] + PALM, z = p[2] + 0.006; return [Math.atan2(-CA * y + SA * z, n), Math.hypot(n, -CA * y + SA * z), -SA * y - CA * z]; };

/** What a joint does to what hangs on it when the hand closes: about the wrist, in the frame of the hand. */
interface Joint { q: THREE.Quaternion; at: THREE.Vector3; rest: THREE.Vector3 }
const IDLE = new THREE.Quaternion(), rel = (b: number): THREE.Vector3 => new THREE.Vector3(REST[b * 3] - REST[B.HAND_L * 3], REST[b * 3 + 1] - REST[B.HAND_L * 3 + 1], REST[b * 3 + 2] - REST[B.HAND_L * 3 + 2]);
const JOINTS = ((): Record<number, Joint> => {
  const axis = new THREE.Vector3(...KNUCKLE[0]).normalize(), g = CLOSED, grip = new THREE.Quaternion().setFromAxisAngle(axis, g * 1.1), mid = grip.clone().multiply(new THREE.Quaternion().setFromAxisAngle(axis, 0.2 + g * 1.15));
  const thumb = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.12 + 0.3 * g, 0.3 - g * 0.85, -0.12 + g * 0.4, 'YXZ')), G = rel(B.GRIP_L), M = rel(B.MID_L), T = rel(B.THUMB_L);
  return {
    [B.HAND_L]: { q: IDLE, at: new THREE.Vector3(), rest: new THREE.Vector3() }, [HELPER.WRIST_L]: { q: IDLE, at: new THREE.Vector3(), rest: new THREE.Vector3() },
    [B.GRIP_L]: { q: grip, at: G, rest: G }, [B.MID_L]: { q: mid, at: M.clone().sub(G).applyQuaternion(grip).add(G), rest: M }, [B.THUMB_L]: { q: thumb, at: T, rest: T },
  };
})();

interface Vert { p: THREE.Vector3; n: THREE.Vector3; surf: number; pal: number; ao: number; u: number; v: number; b0: number; b1: number; w: number }
/** Everything of one glove, in the closed hand. */
class Shape {
  readonly verts: Vert[] = [];
  readonly lods: [number[], number[], number[]] = [[], [], []];

  /** A skin over rings of `sides` points each; `keep[l]` are the rings that level l uses, and it takes every `step[l]`th point. */
  loft(rings: { at: (a: number) => P3; ao: (a: number) => number; b0: number; b1?: number; w?: number; v: number }[], sides: number, round: number, surf: number, pal: number, keep: readonly [(i: number) => boolean, (i: number) => boolean], ends: readonly [boolean, boolean]): void {
    const v0 = this.verts.length, n = rings.length;
    for (const r of rings) for (let i = 0; i < sides; i++) { const a = (i / sides) * Math.PI * 2; this.verts.push({ p: new THREE.Vector3(...r.at(a)), n: new THREE.Vector3(), surf, pal, ao: r.ao(a), u: (i / sides) * round, v: r.v, b0: r.b0, b1: r.b1 ?? r.b0, w: r.w ?? 0 }); }
    for (let l = 0; l < 3; l++) {
      const on = rings.map((_, i) => i).filter((i) => l === 0 || i === 0 || i === n - 1 || keep[l - 1](i)), step = [1, 2, sides >= 16 ? 4 : 3][l], out = this.lods[l];
      for (let k = 0; k + 1 < on.length; k++) for (let i = 0; i < sides; i += step) { const j = (i + step) % sides, a = v0 + on[k] * sides, b = v0 + on[k + 1] * sides; out.push(a + i, b + i, a + j, a + j, b + i, b + j); }
      for (const e of [0, 1]) if (ends[e]) { const a = v0 + (e ? n - 1 : 0) * sides; for (let i = step; i + step < sides; i += step) if (e) out.push(a, a + i + step, a + i); else out.push(a, a + i, a + i + step); }
    }
  }
  /** Normals from the finest skin. */
  shade(): void {
    const a = new THREE.Vector3(), b = new THREE.Vector3(), t = this.lods[0], V = this.verts;
    for (let i = 0; i < t.length; i += 3) { const p = V[t[i]].p; a.subVectors(V[t[i + 1]].p, p); b.subVectors(V[t[i + 2]].p, p); a.cross(b); for (let k = 0; k < 3; k++) V[t[i + k]].n.add(a); }
    for (const v of V) v.n.normalize();
  }
}

/** Rolls of padding along a path: `cut` are the creases between them, as parts of its length, with the bone each roll belongs to. */
function rolls(S: Shape, path: P3[], out: (p: P3, d: THREE.Vector3) => THREE.Vector3, cut: readonly number[], bone: readonly number[], wide: (u: number) => number, thick: (u: number) => number, sides: number): void {
  const L = [0]; for (let i = 1; i < path.length; i++) L.push(L[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1], path[i][2] - path[i - 1][2]));
  const total = L[L.length - 1], at = (u: number): THREE.Vector3 => { const l = Math.min(1, Math.max(0, u)) * total; let i = 1; while (i < L.length - 1 && L[i] < l) i++; const k = (l - L[i - 1]) / (L[i] - L[i - 1] || 1), a = path[i - 1], b = path[i]; return new THREE.Vector3(lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)); };
  const rings: Parameters<Shape['loft']>[0] = [], FR = [0, 0.07, 0.24, 0.5, 0.76, 0.93, 1], RD = [0.66, 0.88, 1, 1.05, 1, 0.88, 0.66];
  for (let s = 0; s + 1 < cut.length; s++) for (let f = 0; f < FR.length; f++) {
    if (f === 0 && s > 0) continue;
    const u = lerp(cut[s], cut[s + 1], FR[f]), c = at(u), d = at(u + 0.03).sub(at(u - 0.03)).normalize(), o = out([c.x, c.y, c.z], d), x = new THREE.Vector3().crossVectors(o, d).normalize(); o.crossVectors(d, x);
    const last = s + 2 === cut.length, first = s === 0, tip = (last && f > 3) || (first && f < 3) ? [0.5, 0.8, 0.96, 1.05, 0.96, 0.78, 0.4][f] : RD[f], a = wide(u) * lerp(1, tip, 0.8), h = thick(u) * tip, crease = f === 0 || f === 6;
    // where two rolls meet the skin belongs half to each, so the joint opens without tearing
    const b0 = bone[s], b1 = f === 6 && !last ? bone[s + 1] : b0;
    rings.push({ b0, b1, w: b1 !== b0 ? 0.5 : 0, v: u * total, ao: (t) => Math.round(255 * lerp(crease ? 0.5 : f === 1 || f === 5 ? 0.8 : 1, 0.55, 0.5 - 0.5 * Math.cos(t - Math.PI) > 0.72 ? 0.7 : 0)),
      // flat towards what it lies on, full on the outside
      at: (t) => { const q = Math.cos(t), r = q > 0 ? 1 : 0.72, v = c.clone().addScaledVector(o, q * h * r).addScaledVector(x, Math.sin(t) * a); return [v.x, v.y, v.z]; } });
  }
  S.loft(rings, sides, 0.075, SURF.GLOVE, PAL.GLOVES, [(i) => i % 6 === 0 || i % 6 === 2 || i % 6 === 4, (i) => i % 6 === 0 || i % 6 === 3], [true, true]);
}

let made: Shape | null = null;
function closed(): Shape {
  if (made) return made;
  const S = new Shape(), H = B.HAND_L, R = HANDLE + 0.0112;
  // the leather of the hand: from the wrist to the knuckles, just clear of the handle on the inside
  const ST = [[0.012, -0.001, 0.0265, 0.0315, 0], [-0.004, -0.004, 0.0235, 0.0325, -0.001], [-0.02, -0.0095, 0.0165, 0.036, -0.003], [-0.038, -0.0125, 0.0148, 0.0395, -0.004], [-0.058, -0.0135, 0.0145, 0.0415, -0.002], [-0.078, -0.0125, 0.0145, 0.0425, 0], [-0.094, -0.0110, 0.0140, 0.0420, 0], [-0.106, -0.0095, 0.0110, 0.0385, 0]];
  S.loft(ST.map(([y, x, h, w, z]) => ({ b0: H, v: -y, ao: (a: number) => Math.round(255 * (Math.cos(a) > 0.2 ? 0.62 : 0.8)), at: (a: number): P3 => { const c = Math.cos(a), s = Math.sin(a), e = 0.72; return [x + Math.sign(c) * Math.abs(c) ** e * h, y + 0.012 * (s * s) * smooth(-0.07, -0.106, y), z - Math.sign(s) * Math.abs(s) ** e * w]; } })), 20, 0.2, SURF.GLOVE, PAL.WHITE, [(i) => i % 2 === 0, (i) => i % 3 === 0], [false, true]);
  // four fingers: two rolls over the back of the hand, one past the knuckle and two round the handle
  const K: [P3, number, number, number][] = [[[-0.0125, -0.100, -0.0345], 0.054, 0.083, 1], [[-0.0125, -0.107, -0.0118], 0.0315, 0.092, 1.03], [[-0.0125, -0.104, 0.0112], 0.0095, 0.090, 1], [[-0.0115, -0.094, 0.0325], -0.012, 0.080, 0.9]];
  K.forEach(([k, sEnd, long, size], f) => {
    const w: P3 = [-0.0215, -0.030 + 0.002 * Math.abs(f - 1.5), k[2] * 0.86], path: P3[] = [];
    for (let i = 0; i <= 8; i++) { const u = i / 8; path.push([lerp(w[0], k[0], u) - 0.0085 * Math.sin(u * Math.PI * 0.86 + 0.25), lerp(w[1], k[1], u), lerp(w[2], k[2], u)]); }
    // round it from the knuckle: down on to the handle at once, and along it only as far as the fingers beside it leave room
    const last = path[path.length - 1]; let [th, away, s] = fromHandle(last), go = 0; if (th < 0) th += Math.PI * 2;
    const s0 = s, a0 = away; let from = last;
    while (go < long) {
      const u = go / long; th -= 0.05; away = lerp(a0, R, smooth(0, 0.42, u)); s = lerp(s0, sEnd, smooth(0, 0.6, u));
      const p = onHandle(th, away, s); go += Math.hypot(p[0] - from[0], p[1] - from[1], p[2] - from[2]); path.push(p); from = p;
    }
    const back = Math.hypot(w[0] - k[0], w[1] - k[1], w[2] - k[2]) * 1.06, all = back + go, c = (l: number): number => (back + l * go) / all;
    rolls(S, path, (p, d) => { const [a] = fromHandle(p), o = onHandle(a, 1, 0), c0 = onHandle(a, 0, 0), v = new THREE.Vector3(o[0] - c0[0], o[1] - c0[1], o[2] - c0[2]); if (p[1] > k[1] + 0.02) v.set(-1, 0, 0); return v.addScaledVector(d, -v.dot(d)).normalize(); },
      [0, (back * 0.5) / all, c(0), c(0.38), c(0.71), 1], [H, H, B.GRIP_L, B.MID_L, B.MID_L], (u) => size * lerp(0.0108, 0.0117, smooth(0.1, 0.4, u)) * lerp(1, 0.94, smooth(0.8, 1, u)), (u) => size * lerp(0.0118, 0.0128, smooth(0.1, 0.4, u)) * lerp(1, 0.92, smooth(0.8, 1, u)), 12);
  });
  // the thumb comes round the other way and closes over the ends of the first two fingers
  const T = JOINTS[B.THUMB_L].at, way: P3[] = [[-0.008, -0.008, -0.0225], [-0.006, -0.022, -0.0325], [T.x - 0.003, T.y - 0.002, T.z - 0.008]], [t0, a0, s0] = fromHandle(way[2]);
  for (let i = 1; i <= 12; i++) { const u = i / 12; way.push(onHandle(lerp(t0, -0.34, u), lerp(a0, R + 0.0035, smooth(0, 0.55, u)), lerp(s0, 0.0475, smooth(0, 1, u) * 0.35 + u * 0.65))); }
  rolls(S, way, (p, d) => { const [a] = fromHandle(p), o = onHandle(a, 1, 0), c0 = onHandle(a, 0, 0), v = new THREE.Vector3(o[0] - c0[0], o[1] - c0[1], o[2] - c0[2]); return v.addScaledVector(d, -v.dot(d)).normalize(); },
    [0, 0.34, 0.69, 1], [H, B.THUMB_L, B.THUMB_L], (u) => lerp(0.0165, 0.0126, smooth(0, 0.6, u)), (u) => lerp(0.0165, 0.0135, smooth(0, 0.6, u)), 12);
  // the cuff: open at the top, a hem turned in, and the strap that holds it
  const cuff = (rows: readonly (readonly [number, number, number])[], surf: number, pal: number): void => S.loft(rows.map(([y, r, ao]) => ({ b0: H, b1: HELPER.WRIST_L, w: smooth(-0.012, 0.034, y), v: y, ao: () => Math.round(255 * ao), at: (a: number): P3 => [-0.0005 + Math.cos(a) * r * 0.96, y, Math.sin(a) * r * 1.04] })), 20, 0.24, surf, pal, [(i) => i % 2 === 0, (i) => i % 3 === 0], [false, false]);
  cuff([[-0.014, 0.0325, 0.7], [-0.006, 0.0352, 0.95], [0.004, 0.0358, 1], [0.020, 0.0362, 1], [0.034, 0.0372, 1], [0.043, 0.0395, 1], [0.048, 0.0408, 1], [0.0515, 0.0395, 0.95], [0.0505, 0.0365, 0.6], [0.040, 0.0335, 0.4], [0.020, 0.0315, 0.3]], SURF.GLOVE, PAL.GLOVES);
  cuff([[0.0085, 0.0352, 0.7], [0.0095, 0.0382, 0.95], [0.013, 0.0388, 1], [0.021, 0.0388, 1], [0.029, 0.0392, 1], [0.0325, 0.0388, 0.95], [0.0335, 0.0362, 0.7]], SURF.STRAP, PAL.TRIM);
  S.shade();
  return (made = S);
}

const m0 = new THREE.Matrix3(), m1 = new THREE.Matrix3(), _q = new THREE.Matrix4();
/** Adds the pair of them to a figure in the rest pose. */
export function battingGloves(m: MeshBuilder): void {
  const S = closed(), wrist = new THREE.Vector3(REST[B.HAND_L * 3], REST[B.HAND_L * 3 + 1], REST[B.HAND_L * 3 + 2]), turn: Record<number, number> = { [B.HAND_L]: B.HAND_R, [B.GRIP_L]: B.GRIP_R, [B.MID_L]: B.MID_R, [B.THUMB_L]: B.THUMB_R, [HELPER.WRIST_L]: HELPER.WRIST_R };
  const open = S.verts.map((v) => {
    // where it has to be with the hand open for the joints to bring it here
    const a = JOINTS[v.b0], b = JOINTS[v.b1], w = v.w; m0.setFromMatrix4(_q.makeRotationFromQuaternion(a.q)); m1.setFromMatrix4(_q.makeRotationFromQuaternion(b.q));
    const A = a.at.clone().sub(a.rest.clone().applyMatrix3(m0)), C = b.at.clone().sub(b.rest.clone().applyMatrix3(m1)); for (let i = 0; i < 9; i++) m0.elements[i] = lerp(m0.elements[i], m1.elements[i], w);
    m0.invert(); return { p: v.p.clone().sub(A.lerp(C, w)).applyMatrix3(m0), n: v.n.clone().applyMatrix3(m0).normalize() };
  });
  for (const side of [1, -1]) {
    const at = open.map((o, i) => { const v = S.verts[i]; return m.vert(side * (wrist.x + o.p.x), wrist.y + o.p.y, wrist.z + o.p.z, side * o.n.x, o.n.y, o.n.z, v.u, v.v, v.surf, v.pal, 0, v.ao, side > 0 ? v.b0 : turn[v.b0], side > 0 ? v.b1 : turn[v.b1], v.w); });
    S.lods.forEach((t, l) => { const ix: number[] = []; for (let i = 0; i < t.length; i += 3) ix.push(at[t[i]], at[t[i + (side > 0 ? 1 : 2)]], at[t[i + (side > 0 ? 2 : 1)]]); m.tris(ix, l, l); });
  }
}
