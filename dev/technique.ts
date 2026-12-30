// Technique sheets: one row per stroke and view, one picture per moment, of the player as the game draws him.
//   /dev/technique.html?r=khurana:coverdrive,shenoy:defence&v=side,front,hands&times=-0.4,-0.1,0,0.1,0.3&px=260
// Views: side (from the off side, or `leg`), front (from the bowler), behind (from the keeper), top, hands / hands2 / palm (close on the grip from the off side in front, from the leg side, from the keeper).
// `who:stroke:power:finish` asks for a power and a way of ending it, `:move:line:length` after that for where he goes as it is bowled (batting-style.ts) and where the ball is, metres outside off and from the stumps. `guard` and `ready` as a stroke show him waiting, `wait` all of it up to a ball bowled at 0; `cut>` is a cut off the front foot, `drive<` a drive off the back one.
import * as THREE from 'three';
import { QUALITY } from '../src/core/quality.ts';
import { poseObject } from './mannequin.ts';
import { createBat, createBallMesh } from '../src/characters/equipment.ts';
import { loadFigures } from '../src/characters/figure.ts';
import type { Figure } from '../src/characters/figure.ts';
import { Masterclass } from '../src/gameplay/masterclass.ts';
import { NOTES } from '../src/gameplay/masterclass-notes.ts';
import { offSign } from '../src/physics/cricket-rules.ts';
import { B, jointAt } from '../src/characters/skeleton.ts';
import type { Rig } from '../src/characters/skeleton.ts';
import type { Vec3 } from '../src/core/math.ts';
import type { Pose } from '../src/physics/cricket-ball.ts';
import { BatterBody } from '../src/characters/batting-anim.ts';
import { SIGNATURE_BATTING } from '../src/characters/signature-batting.ts';

const q = new URLSearchParams(location.search), num = (k: string, d: number): number => (q.has(k) ? Number(q.get(k)) : d);
const rows = (q.get('r') ?? 'khurana:coverdrive').split(','), views = (q.get('v') ?? 'side,front').split(','), times = (q.get('times') ?? '-0.45,-0.19,-0.09,-0.04,0,0.06,0.15,0.3,0.6').split(',').map(Number);
const px = num('px', 240), tall = Math.round(px * num('tall', 1.25)), W = times.length * px, H = rows.length * views.length * tall, cv = document.getElementById('c') as HTMLCanvasElement;
const R = new THREE.WebGLRenderer({ canvas: cv, antialias: true, preserveDrawingBuffer: true });
R.setSize(W, H); R.setScissorTest(true); R.autoClear = false; R.outputColorSpace = THREE.SRGBColorSpace; R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 1.05;
const scene = new THREE.Scene(); scene.background = new THREE.Color('#b9c6c9');
scene.add(new THREE.HemisphereLight('#ffffff', '#8b8f78', 2.1));
const sun = new THREE.DirectionalLight('#fff4e0', 2.6), fill = new THREE.DirectionalLight('#dfe9ff', 0.9); scene.add(sun, sun.target, fill, fill.target);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#b7ab83', roughness: 1 })); scene.add(ground);
for (const x of [0, 1.22]) { const c = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.004, 2.64), new THREE.MeshStandardMaterial({ color: '#fff' })); c.position.set(x, 0.002, 0); scene.add(c); }
for (const y of [-0.0953, 0, 0.0953]) { const s = new THREE.Mesh(new THREE.CylinderGeometry(0.0175, 0.0175, 0.71, 12), new THREE.MeshStandardMaterial({ color: '#d9b77a' })); s.position.set(0, 0.355, y); scene.add(s); }
const figures = await loadFigures(QUALITY.high, R), k = new Masterclass(), info: string[] = [], bat = createBat({ seed: 3, sticker: '#c8202c' }), ball = createBallMesh(); scene.add(bat, ball.object);
const cam = new THREE.PerspectiveCamera(20, px / tall, 0.1, 80), at = new THREE.Vector3();
const ARMS: Record<string, [number, number]> = { arm: [1, 0], armoff: [0.12, 1], armback: [-0.1, -1], armhalf: [0.75, 0.66], armleg: [0.7, -0.7], armkeep: [-1, 0.1] }, mid: Vec3 = [0, 0, 0];
const chestAt = (r: Rig, out: THREE.Vector3): void => { jointAt(r, B.SPINE2, mid, 0, 0.22, -0.12); out.set(mid[0], mid[2], -mid[1]); };
const people = new Map<string, Figure>();
for (let r = 0; r < rows.length; r++) {
  const [who, name, power, end, move, line, len] = rows[r].split(':'), st = name.replace(/[<>]$/, ''), foot = name.endsWith('>') ? 'front' : name.endsWith('<') ? 'back' : undefined, N = NOTES as Record<string, { stroke: string; power?: number; look: string; end?: string; move?: string; off?: number; x?: number; loft?: number; foot?: 'front' | 'back' }[]>, still = st === 'guard' || st === 'ready', want = still || st === 'leave' || st === 'duck' || st === 'wait' ? 'coverdrive' : st;
  const n = ((N[who] ??= []) as { stroke: string; power?: number; look: string; end?: string }[]); let note = n.find((x) => x.stroke === want);
  if (!note) n.push(note = { stroke: want, power: 0.85, look: '' });
  (note as { foot?: 'front' | 'back' }).foot = foot;
  if (power) note.power = Number(power); if (end) note.end = end; if (move) note.move = move; if (line) note.off = Number(line); if (len) note.x = Number(len);
  k.choose({ batter: who, stroke: want }); await k.bowl('midday');
  const p = k.pupil.player, off = offSign(p.hand), z = -off, body = k.m!.body;
  let f = people.get(who);
  if (!f) { f = figures.create({ ...p.look, role: 'batter', headgear: 'helmet', number: p.number, name: p.short, leftHanded: p.hand === 'left', kit: { shirt: '#f1eee4', trim: '#1f3d2e', trousers: '#efece2', cap: '#173527', helmet: '#143022', pads: '#f3f1ea', gloves: '#f2f0ea', style: 'whites', badge: 'A' } }); people.set(who, f); scene.add(f.root); }
  await figures.ready();
  for (const g of people.values()) g.root.visible = g === f;
  info.push(`${who} ${st} end=${k.finish} q=${k.hit?.quality.toFixed(2)} top=${((body.swing?.tContact ?? 0) - (body as unknown as { tTop: number }).tTop).toFixed(3)} Td=${body.swing?.Td.toFixed(3)}`);
  // letting it go: `leave` or `duck`, for a ball on that line (m, off side +) that passes at that height (the power field)
  let alone: ((T: number) => { rig: Rig; bat: Pose; ball: number[] }) | null = null;
  if (st === 'leave' || st === 'duck') {
    const h = Number(power || (st === 'duck' ? 1.6 : 0.85)), y = -Number(line || 0.35), b = new BatterBody(1); b.style = { ...SIGNATURE_BATTING[who], seed: 0.4 }; b.reset(p.hand, -1.6); let now = -1.6, st1 = 0;
    const at0 = (T: number): number[] => { const x = 1 - T * 30, up = x > 6 ? 0.04 + (x - 6) * 0.11 : 0.04 + (h - 0.04) * Math.sin(Math.min(1, (6 - x) / 5) * 1.35) / Math.sin(1.35); return [x, y, Math.max(0.04, up)]; };
    alone = (T) => { while (now < T - 1e-6) { now += 1 / 120; if (st1 === 0 && now > -0.75) { st1 = 1; b.ready(now, 'back-and-across'); } if (st1 === 1 && now > -0.4) { st1 = 2; if (st === 'duck') b.duck(now); else b.leave(now, y, h); } const B = at0(now); b.watch[0] = B[0]; b.watch[1] = B[1]; b.watch[2] = B[2]; b.update(now, 1 / 120); } return { rig: b.rig, bat: b.bat, ball: at0(T) }; };
  }
  // the whole wait for a ball bowled at 0: just arrived, down to his guard, up with the bat, first movement
  if (st === 'wait') {
    const b = new BatterBody(p.look.height); b.style = { ...SIGNATURE_BATTING[who], seed: (p.look.seed % 997) / 997 }; b.reset(p.hand, -5); b.arrive(-5); let now = -5;
    alone = (T) => { while (now < T - 1e-6) { now += 1 / 120; if (now > -3.6) b.takeGuard(now); if (now > -b.wakes) b.lift(now); if (now > -0.26 - b.early && b.mode === 'guard') b.ready(now, 'back-and-across'); b.watch[0] = 18; b.watch[1] = 0; b.watch[2] = 2; b.update(now, 1 / 120); } return { rig: b.rig, bat: b.bat, ball: [18, 0, 2] }; };
  }
  times.forEach((t, i) => {
    const T = still ? -2.2 + t : t;
    for (let j = 6; j >= 0; j--) { k.seek(T - j / 120); const S = k.frame(0)!; f!.apply(k.batter!.rig, 1 / 120); if (!j) { poseObject(bat, k.batter!.bat ?? S.bat); ball.object.position.set(S.ball[0], S.ball[2], -S.ball[1]); } }
    if (alone) { const A = alone(T); f!.apply(A.rig, 1 / 120); poseObject(bat, A.bat); ball.object.position.set(A.ball[0], A.ball[2], -A.ball[1]); }
    const b = (k.batter!.bat ?? k.stage.bat).p, hx = b[0], hy = b[2], hz = -b[1], rx = alone && st === 'wait' ? 1.2 : k.batter!.rig.x;
    sun.position.set(rx + 4, 7, z * -5); sun.target.position.set(rx, 1, 0); fill.position.set(rx + 3, 3, z * 6); fill.target.position.set(rx, 1, 0);
    views.forEach((v, j) => {
      const cx = v === 'side' || v === 'leg' ? 1.42 : rx;
      cam.fov = 20;
      if (v === 'side' || v === 'leg') { at.set(cx, 0.98, 0); cam.position.set(cx + 0.4, 1.2, (v === 'leg' ? -1 : 1) * -z * -7.0); }
      else if (v === 'front') { at.set(cx, 0.98, 0); cam.position.set(cx + 7, 1.3, z * 0.9); }
      else if (v === 'behind') { at.set(cx, 0.98, 0); cam.position.set(cx - 7, 1.7, z * 1.2); }
      else if (v === 'top') { at.set(cx, 0.9, 0); cam.position.set(cx, 8, 0.01); }
      // close on the arms: from the bowler, from the side of the back foot's toes, from behind his back, from half in front on either side
      else if (v.startsWith('arm')) { const f = k.batter!.rig, [ax, ay] = ARMS[v] ?? ARMS.arm; cam.fov = num('zoom', 11); chestAt(f, at); cam.position.set(at.x + ax * 7, at.y + 0.5, at.z + ay * z * 7); }
      else { cam.fov = num('zoom', 13); at.set(hx, hy, hz); const o = v === 'hands' ? [1.5, 0.35, z * 2] : v === 'hands2' ? [0.9, 0.5, z * -2.2] : v === 'palm' ? [-2.2, 0.5, z * 0.8] : [2.4, 0.2, 0]; cam.position.set(hx + o[0], hy + o[1], hz + o[2]); }
      cam.updateProjectionMatrix(); cam.lookAt(at);
      const y = H - ((r * views.length + j) + 1) * tall; R.setViewport(i * px, y, px - 2, tall - 2); R.setScissor(i * px, y, px - 2, tall - 2); R.clear(); R.render(scene, cam);
    });
  });
}
(window as unknown as Record<string, unknown>).__info = info; (window as unknown as Record<string, unknown>).__ready = true;
