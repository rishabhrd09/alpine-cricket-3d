// Bowling sheets: one row per bowler and view, one picture per moment, of the bowler as the game draws him.
//   /dev/action.html?r=hargrave,keogh&v=side,front,hand&times=-0.6,-0.4,-0.2,0,0.06,0.3&px=200
// Times are seconds from the release; `g`, `b`, `f` as a time are the take-off, the back foot and the front foot.
// Views: side (from the side his chest opens to, or `far`), front (from the batter), behind (from the umpire), top, hand / hand2 / hand3 / hand4 (close on the
// ball: from the batter, from his own side, from behind, from the other side), off / off2 / off3 / off4 (the other hand), upper / upper2 / upper3 / upper4 (chest, head and arms). `ball=n` for one ball of his instead of the one he has in mind, `round=1` round the wicket, `zoom=` for the hand.
import * as THREE from 'three';
import { QUALITY } from '../src/core/quality.ts';
import type { Quat, Vec3 } from '../src/core/math.ts';
import { ballInHand, bowlingPose, planAction, seamInHand } from '../src/characters/bowling-anim.ts';
import { createBallMesh } from '../src/characters/equipment.ts';
import { loadFigures } from '../src/characters/figure.ts';
import { B, jointAt, makeBodyPose, makeRig, solveRig } from '../src/characters/skeleton.ts';
import { NATIONS } from '../src/gameplay/nations.ts';
import { TEAMS } from '../src/gameplay/teams.ts';

const q = new URLSearchParams(location.search), num = (k: string, d: number): number => (q.has(k) ? Number(q.get(k)) : d);
const rows = (q.get('r') ?? 'hargrave').split(','), views = (q.get('v') ?? 'side').split(','), times = (q.get('times') ?? '-0.6,-0.4,-0.28,-0.18,-0.1,-0.05,0,0.06,0.14,0.28,0.5').split(',');
const px = num('px', 200), tall = Math.round(px * num('tall', 1.3)), W = times.length * px, H = rows.length * views.length * tall, cv = document.getElementById('c') as HTMLCanvasElement;
const R = new THREE.WebGLRenderer({ canvas: cv, antialias: true, preserveDrawingBuffer: true });
R.setSize(W, H); R.setScissorTest(true); R.autoClear = false; R.outputColorSpace = THREE.SRGBColorSpace; R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 1.05;
const scene = new THREE.Scene(); scene.background = new THREE.Color('#b9c6c9');
scene.add(new THREE.HemisphereLight('#ffffff', '#8b8f78', 2.1));
const sun = new THREE.DirectionalLight('#fff4e0', 2.6), fill = new THREE.DirectionalLight('#dfe9ff', 0.9); scene.add(sun, sun.target, fill, fill.target);
scene.add(new THREE.Mesh(new THREE.PlaneGeometry(90, 60).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#b7ab83', roughness: 1 })));
// the bowling crease and the popping crease at his end, and his stumps
for (const x of [20.12, 18.9]) { const c = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.004, 2.64), new THREE.MeshStandardMaterial({ color: '#fff' })); c.position.set(x, 0.002, 0); scene.add(c); }
for (const y of [-0.0953, 0, 0.0953]) { const s = new THREE.Mesh(new THREE.CylinderGeometry(0.0175, 0.0175, 0.71, 12), new THREE.MeshStandardMaterial({ color: '#d9b77a' })); s.position.set(20.12, 0.355, y); scene.add(s); }
const figures = await loadFigures(QUALITY.high, R), info: string[] = [], ball = createBallMesh(); scene.add(ball.object);
const everybody = [...NATIONS, ...TEAMS].flatMap((t) => t.players), cam = new THREE.PerspectiveCamera(20, px / tall, 0.05, 80), at = new THREE.Vector3(), P = makeBodyPose(), h: Vec3 = [0, 0, 0], s: Quat = [0, 0, 0, 1], hip: Vec3 = [0, 0, 0];
for (let r = 0; r < rows.length; r++) {
  const p = everybody.find((x) => x.bowl && (x.signature === rows[r] || x.bowl.signature === rows[r]));
  if (!p?.bowl) { info.push(`${rows[r]}: nobody`); continue; }
  const act = planAction(p.bowl, q.has('round') ? 'round' : 'over', 0, 0, p.look.height, num('ball', 0)), run = act.run, m = p.bowl.arm === 'left' ? -1 : 1, rig = makeRig(act.scale);
  const f = figures.create({ ...p.look, role: 'bowler', headgear: 'none', sleeves: q.has('long') ? 'long' : 'short', jumper: false, shades: false, number: p.number, name: p.short, leftHanded: m < 0, kit: { shirt: '#f1eee4', trim: '#1f3d2e', trousers: '#efece2', cap: '#173527', helmet: '#143022', pads: '#f3f1ea', gloves: '#f2f0ea', style: 'whites', badge: 'A' } });
  scene.add(f.root); await figures.ready();
  info.push(`${rows[r]} ${p.bowl.style} ${p.bowl.arm}: gather ${(run.tLeap - run.tRelease).toFixed(3)} back ${(run.tBackFoot - run.tRelease).toFixed(3)} front ${(run.tFrontFoot - run.tRelease).toFixed(3)} release ${run.release.map((x) => x.toFixed(2)).join(' ')}`);
  const when = times.map((t) => (t === 'g' ? run.tLeap : t === 'b' ? run.tBackFoot : t === 'f' ? run.tFrontFoot : run.tRelease + Number(t)));
  let now = Math.max(0, Math.min(...when) - 0.5);
  when.forEach((t, i) => {
    for (; now < t - 1e-6; now += 1 / 120) { solveRig(bowlingPose(P, act, now), rig); f.apply(rig, 1 / 120); }
    solveRig(bowlingPose(P, act, t), rig); f.apply(rig, 1 / 120);
    ballInHand(rig, p.bowl!.arm, h); seamInHand(rig, p.bowl!.arm, p.bowl!.style !== 'pace', s);
    ball.object.visible = t <= run.tRelease + 0.002 || q.has('keep');
    ball.object.position.set(h[0], h[2], -h[1]); ball.object.quaternion.set(s[0], s[2], -s[1], s[3]);
    jointAt(rig, B.HIPS, hip);
    const x = hip[0], z = -hip[1];
    sun.position.set(x - 4, 7, z - m * -5); sun.target.position.set(x, 1, 0); fill.position.set(x - 3, 3, z + m * -6); fill.target.position.set(x, 1, 0);
    views.forEach((v, j) => {
      cam.fov = num('fov', 18);
      if (v === 'side' || v === 'far') { at.set(x - 0.05, 1.12, z); cam.position.set(x - 0.4, 1.25, z + (v === 'side' ? -m : m) * 8.4); }
      else if (v === 'front') { at.set(x, 1.12, z); cam.position.set(x - 8.4, 1.5, z); }
      else if (v === 'behind') { at.set(x, 1.12, z); cam.position.set(x + 8.4, 1.9, z); }
      else if (v === 'top') { at.set(x, 0.9, z); cam.position.set(x + 0.01, 9.4, z); }
      else {
        const n = Number(v.slice(-1)) || 1, near = v.startsWith('upper') ? 5.2 : 2.6, j = v.startsWith('upper') ? B.SPINE2 : v.startsWith('off') ? (m > 0 ? B.HAND_L : B.HAND_R) : m > 0 ? B.HAND_R : B.HAND_L, e = jointAt(rig, j, [0, 0, 0], 0, v.startsWith('upper') ? 0.18 : -0.07);
        cam.fov = v.startsWith('upper') ? 16 : num('zoom', 9); at.set(e[0], e[2], -e[1]); cam.position.set(at.x + (n === 1 ? -near : n === 3 ? near : 0.2), at.y + 0.25, at.z + (n === 1 ? 0.2 * m : n === 2 ? near * m : n === 3 ? 0.2 * m : -near * m));
      }
      cam.updateProjectionMatrix(); cam.lookAt(at);
      const y = H - (r * views.length + j + 1) * tall; R.setViewport(i * px, y, px - 2, tall - 2); R.setScissor(i * px, y, px - 2, tall - 2); R.clear(); R.render(scene, cam);
    });
  });
  f.root.visible = false;
}
(window as unknown as Record<string, unknown>).__info = info; (window as unknown as Record<string, unknown>).__ready = true;
