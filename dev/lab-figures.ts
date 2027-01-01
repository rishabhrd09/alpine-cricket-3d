// The cricketers in the poses the game puts them in.
//   ?s=figures&set=line            batter, bowler, fielder, keeper, umpire side by side
//   ?s=figures&set=faces           a row of heads
//   ?s=figures&set=cast&who=a09,u02   members of the cast by name, all of them by default
//   ?s=figures&set=team&team=ind   a side as the match shows it (from=, n= pick a part of it)
//   ?s=figures&set=guard|drive|bowl|crouch|squat|finger|stand   one figure
//   ?s=figures&set=strip&a=dive,throw&times=0.2,0.5   fielding actions; a=bowl:pace or a=umpire signals (signal:six)
//   ?s=figures&set=api             makes one of everything, calls every method, disposes it, reports
//   ?s=figures&set=equipment&show=all|bat|ball|wicket|helmet   the same as ?s=equipment
//   on any of them: mood=smile|joy|effort|focus|surprise|dismay|squint|blow|talk|shout|roar, amount=0..1, watch=x,y,z, settle=frames before the picture
//   further: kit=whites|gold|navy, lod=0..2, skin=0..5, build=0..1, seed=n, female, gear=cap|helmet|hat|none, sleeves=long, jumper, shades, beard=0..1, hair=name, hide, grime=0..1, yaw=deg
import * as THREE from 'three';
import type { LabContext } from './lab.ts';
import { poseObject } from './mannequin.ts';
import { BatterBody, batFromHand } from '../src/characters/batting-anim.ts';
import { ballInHand, bowlingPose, planAction } from '../src/characters/bowling-anim.ts';
import { createBat, createBallMesh, createHelmetView, createStumpSet } from '../src/characters/equipment.ts';
import { movingPose } from '../src/characters/fielding-anim.ts';
import type { Action, Mover, Signal } from '../src/characters/fielding-anim.ts';
import { CAST } from '../src/characters/figure-people.ts';
import { loadFigures } from '../src/characters/figure.ts';
import type { Figure, FigureSpec, Kit, Mood } from '../src/characters/figure.ts';
import { B, aimArm, fistAt, makeBodyPose, makeRig, orientHand, reachArm, setFoot, solveRig } from '../src/characters/skeleton.ts';
import type { BodyPose, Rig } from '../src/characters/skeleton.ts';
import { makePose } from '../src/physics/cricket-ball.ts';
import type { Pose } from '../src/physics/cricket-ball.ts';
import { BallTrack, paceBowler, spinBowler } from '../src/physics/cricket-bowling.ts';
import { createBall, launchBall, makeRelease, solveRelease } from '../src/physics/cricket-ball.ts';
import { STROKES, planSwing } from '../src/physics/cricket-swing.ts';
import type { StrokeKind } from '../src/physics/cricket-swing.ts';
import type { Vec3 } from '../src/core/math.ts';
import { teamById } from '../src/gameplay/teams.ts';

export const KITS: Record<string, Kit> = {
  whites: { shirt: '#f1eee4', trim: '#1f3d2e', trousers: '#efece2', cap: '#173527', helmet: '#143022', pads: '#f3f1ea', gloves: '#f2f0ea', style: 'whites', badge: 'A' },
  gold: { shirt: '#e8b21e', trim: '#12402f', trousers: '#e3ad1c', cap: '#12402f', helmet: '#12402f', pads: '#12402f', gloves: '#e8b21e', style: 'coloured', badge: 'A' },
  navy: { shirt: '#13233f', trim: '#5fc3c9', trousers: '#13233f', cap: '#13233f', helmet: '#0f1c33', pads: '#16284a', gloves: '#1b2f55', style: 'coloured', badge: 'L' },
  umpire: { shirt: '#c9dbe8', trim: '#20252c', trousers: '#1b1d22', cap: '#20252c', helmet: '#20252c', pads: '#ffffff', gloves: '#ffffff', style: 'coloured' },
};

export interface Posed { rig: Rig; bat?: Pose; ball?: Vec3 }

/** A batter taken through a stroke; `at` is seconds from contact (or before release for the guard). */
export function batterAt(kind: StrokeKind | 'guard' | 'ready', at: number, hand: 'left' | 'right' = 'right'): Posed {
  const body = new BatterBody(1), out: Vec3 = [0, 0, 0], m = hand === 'left' ? -1 : 1;
  body.reset(hand, -1);
  if (kind === 'guard' || kind === 'ready') {
    body.watch[0] = 18; body.watch[1] = 0; body.watch[2] = 1.9;
    for (let t = -1; t < at; t += 1 / 120) { if (kind === 'ready' && t > -0.3 && body.mode === 'guard') body.ready(t); body.update(t, 1 / 120); }
    return { rig: body.rig, bat: body.bat };
  }
  const p: Vec3 = [18.6, -0.25 * m, 2.1], vel: Vec3 = [0, 0, 0], land: Record<string, [number, number, number]> = { coverdrive: [4.4, -0.38, 37], drive: [4.6, -0.1, 37], pull: [10, -0.05, 36], sweep: [3.6, 0, 23], cut: [9.2, -0.6, 36], defence: [6, -0.1, 37] }, [tx, ty, v] = land[kind] ?? land.drive;
  solveRelease(makeRelease(p, v), tx, ty * m, vel);
  const track = new BallTrack().trace(launchBall(createBall(), p, vel), null), spec = STROKES[kind as keyof typeof STROKES], tc = track.timeAtX(1.5);
  let played = false;
  for (let t = -1; t < tc + 1.5; t += 1 / 240) {
    if (t > -0.28 && body.mode === 'guard') body.ready(t);
    track.at(Math.max(0, t), out);
    body.watch[0] = out[0]; body.watch[1] = out[1]; body.watch[2] = out[2];
    if (!played && t >= tc - 0.24) { played = true; body.play(planSwing({ kind, aim: spec.aim, power: 0.85, loft: spec.e0 > 10 ? 0.7 : 0 }, hand, track.timeAtX(spec.full + (track.bounceX > 6 ? spec.short - spec.full : 0)), track, { assist: 1 })!, t); }
    body.update(t, 1 / 240);
    if (t >= (body.swing?.tContact ?? tc) + at) break;
  }
  return { rig: body.rig, bat: body.bat, ball: [out[0], out[1], out[2]] };
}

/** A bowler `t` seconds after release. */
export function bowlerAt(kind: 'pace' | 'finger' | 'wrist', t: number, arm: 'left' | 'right' = 'right'): Posed {
  const act = planAction(kind === 'pace' ? paceBowler({ pace: 142, arm }) : spinBowler(kind, { arm }), 'over'), rig = solveRig(bowlingPose(makeBodyPose(), act, act.run.tRelease + t), makeRig(act.scale)), ball: Vec3 = [0, 0, 0];
  ballInHand(rig, arm, ball);
  return { rig, ball: t <= 0 ? ball : undefined };
}
export function fielderAt(act: Action, t: number, o: Partial<Mover> = {}): Posed {
  const m: Mover = { x: 0, y: 0, hd: 0, dir: 0, v: 0, travelled: 0, act, t, tx: 0.5, ty: 0, tz: 0.4, lx: 10, ly: 0, lz: 1, signal: null, scale: 1, seed: 0.2, side: 1, ...o };
  return { rig: solveRig(movingPose(makeBodyPose(), m, 1 + t), makeRig(1)) };
}

const solved = (P: BodyPose, scale = 1): Rig => solveRig(P, makeRig(scale));

export const POSES: Record<string, () => Posed> = {
  guard: () => batterAt('guard', 0.4),
  ready: () => batterAt('ready', 0.2),
  drive: () => batterAt('coverdrive', 0.24),
  driveHit: () => batterAt('coverdrive', 0),
  pull: () => batterAt('pull', 0.05),
  sweep: () => batterAt('sweep', 0),
  stand: () => {
    const P = makeBodyPose();
    P.pz = 0.965; setFoot(P.feet[0], 0.02, 0.13, 0.18); setFoot(P.feet[1], -0.03, -0.13, -0.22);
    P.chestYaw = 0.06; P.headYaw = -0.1; P.arms[0].grip = 0.22; P.arms[1].grip = 0.18;
    return { rig: solved(P) };
  },
  walk: () => {
    const P = makeBodyPose();
    P.pz = 0.94; setFoot(P.feet[0], 0.32, 0.09, 0.05, 0.0, -0.25); setFoot(P.feet[1], -0.36, -0.09, -0.05, 0.02, 0.6, true);
    P.hipYaw = -0.12; P.chestYaw = 0.16; P.chestLean = 0.05;
    aimArm(P.arms[0], -0.35, 0.18, -1, 0.97, -1, 0.3, 0, 0.35); aimArm(P.arms[1], 0.42, -0.16, -1, 0.95, -1, -0.3, -0.2, 0.35);
    return { rig: solved(P) };
  },
  // a right-arm quick at the moment of release
  bowl: () => bowlerAt('pace', 0),
  crouch: () => {
    const P = makeBodyPose();
    P.pz = 0.66; setFoot(P.feet[0], 0.05, 0.3, 0.3, 0, 0.12); setFoot(P.feet[1], 0.05, -0.3, -0.3, 0, 0.12);
    P.hipLean = 0.62; P.chestLean = 0.42; P.look = true; P.lx = 20; P.ly = 0; P.lz = 0.8;
    reachArm(P.arms[0], 0.42, 0.13, 0.42, 0, 1, 0.1, 0.12); orientHand(P.arms[0], 0.72, -0.15, -0.68, 0.55, -0.35, 0.72);
    reachArm(P.arms[1], 0.42, -0.13, 0.42, 0, -1, 0.1, 0.12); orientHand(P.arms[1], 0.72, 0.15, -0.68, 0.55, 0.35, 0.72);
    return { rig: solved(P) };
  },
  hands: () => {
    const P = makeBodyPose();
    P.pz = 0.8; setFoot(P.feet[0], 0.05, 0.24, 0.25); setFoot(P.feet[1], 0.05, -0.24, -0.25);
    P.hipLean = 0.42; P.chestLean = 0.3; P.look = true; P.lx = 20; P.ly = 0; P.lz = 1;
    reachArm(P.arms[0], 0.3, 0.2, 0.58, -0.2, 1, 0.3, 0.3); orientHand(P.arms[0], 0.1, 0.1, -1, -0.8, 0, -0.1); reachArm(P.arms[1], 0.3, -0.2, 0.58, -0.2, -1, 0.3, 0.3); orientHand(P.arms[1], 0.1, -0.1, -1, -0.8, 0, -0.1);
    return { rig: solved(P) };
  },
  squat: () => fielderAt('crouch', 0.6),
  dive: () => fielderAt('dive', 0.42),
  finger: () => {
    const P = makeBodyPose();
    P.yaw = Math.PI; P.pz = 0.97; setFoot(P.feet[0], 0, -0.12, Math.PI + 0.12); setFoot(P.feet[1], 0, 0.12, Math.PI - 0.12);
    P.look = true; P.lx = -20; P.ly = 0; P.lz = 1.4;
    reachArm(P.arms[1], -0.24, 0.24, 1.88, 0.3, 1, -0.6, 0.55); orientHand(P.arms[1], 0, 0, 1, -1, 0, 0); P.arms[0].grip = 0.3;
    return { rig: solved(P) };
  },
};

const spec = (o: Partial<FigureSpec> & Pick<FigureSpec, 'seed' | 'role' | 'kit' | 'headgear'>): FigureSpec => ({ skin: 2, build: 0.4, ...o });

export default async function (ctx: LabContext): Promise<void | ((dt: number, t: number) => void)> {
  if (ctx.params.get('set') === 'equipment') return (await import('./lab-equipment.ts')).default(ctx);
  // a clear sky: without the weather running, nobody else says so
  ctx.atmosphere.sky.setVeil(new THREE.Color(), 0); ctx.atmosphere.set(ctx.tod);
  const q = ctx.params, scene = ctx.engine.scene, t0 = performance.now(), factory = await loadFigures(ctx.engine.quality, ctx.engine.renderer), t1 = performance.now();
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#6d8f45', roughness: 1 }));
  ground.receiveShadow = true;
  if (!q.has('noground')) scene.add(ground);
  const num = (k: string, d: number): number => (q.has(k) ? Number(q.get(k)) : d), kit = q.has('side') ? { ...teamById(q.get('side')!).colours, style: 'coloured' as const } : KITS[q.get('kit') ?? 'whites'], lod = num('lod', 0) as 0 | 1 | 2;
  let tris = 0;
  const put = (s: FigureSpec, p: Posed, x = 0, z = 0, turn = 0): Figure => {
    const f = factory.create(s), holder = new THREE.Group();
    f.setDetail(lod);
    // long enough for the face to settle and the cloth to feel the wind; `watch=x,y,z` in the pitch frame
    if (q.has('mood')) f.setMood(q.get('mood') as Mood, num('amount', 1));
    if (q.has('watch')) { const [a, b, c] = q.get('watch')!.split(',').map(Number); f.watch(a, b, c); }
    for (let i = 0; i < num('settle', 30); i++) f.apply(p.rig, 1 / 60);
    f.setGrime(num('grime', 0)); f.setHeadHidden(q.has('hide'));
    holder.add(f.root);
    if (p.bat) { const b = createBat({ seed: s.seed, sticker: '#c8202c' }); poseObject(b, p.bat); holder.add(b); }
    if (p.ball) { const b = createBallMesh(); b.object.position.set(p.ball[0], p.ball[2], -p.ball[1]); holder.add(b.object); }
    holder.position.set(x, 0, z); holder.rotation.y = turn;
    scene.add(holder);
    f.root.traverse((o) => { const g = (o as THREE.Mesh).geometry; if (g) tris += (g.index?.count ?? 0) / 3; });
    return f;
  };
  const from = (role: FigureSpec['role'], gear: FigureSpec['headgear'], seed: number, o: Partial<FigureSpec> = {}): FigureSpec => spec({
    seed: num('seed', seed), role, kit: role === 'umpire' ? KITS.umpire : kit, headgear: (q.get('gear') as FigureSpec['headgear']) ?? gear, skin: num('skin', o.skin ?? 2), build: num('build', o.build ?? 0.4), female: q.has('female') || o.female, sleeves: (q.get('sleeves') as 'long' | 'short') ?? o.sleeves, jumper: q.has('jumper') || o.jumper,
    shades: q.has('shades') || o.shades, beard: num('beard', o.beard ?? 0), person: q.get('person') ?? undefined, hair: q.get('hair') ?? o.hair, hairColor: q.get('haircolor') ?? o.hairColor, number: o.number ?? 7, name: o.name ?? 'HARTLEY',
  });
  const set = q.get('set') ?? 'line', turn = (num('yaw', 0) * Math.PI) / 180;
  if (set === 'line') {
    const row: [string, FigureSpec][] = [
      ['guard', from('batter', 'helmet', 3, { skin: 1 })], ['drive', from('batter', 'helmet', 4, { skin: 3 })], ['bowl', from('bowler', 'none', 5, { skin: 4, build: 0.6 })], ['crouch', from('fielder', 'cap', 6, { skin: 0 })],
      ['squat', from('keeper', 'cap', 7, { skin: 2 })], ['finger', from('umpire', 'hat', 8, { skin: 1, build: 0.7 })], ['stand', from('fielder', 'hat', 9, { skin: 5, shades: true })],
    ];
    row.forEach(([p, s], i) => { const P = POSES[p](), g = put(s, P, 0, (i - (row.length - 1) / 2) * 1.75); g.root.parent!.position.x -= P.rig.x; g.root.parent!.position.z += P.rig.y; });
  } else if (set === 'faces') {
    const n = num('n', 7), P = POSES.stand();
    for (let i = 0; i < n; i++) put(spec({ seed: num('seed', 20) + i, role: 'fielder', kit, headgear: (q.get('gear') as FigureSpec['headgear']) ?? 'none', skin: q.has('skin') ? num('skin', 2) : (i * 5) / Math.max(1, n - 1), build: (i * 0.37) % 1, female: q.has('female'), beard: q.has('beard') ? num('beard', 0) : i % 3 === 0 ? 0.8 : 0, hair: q.get('hair') ?? undefined, shades: q.has('shades') }), P, 0, (i - (n - 1) / 2) * num('gap', 0.42), turn);
  } else if (set === 'cast') {
    const list = (q.get('who') ?? CAST.map((c) => c.id).join(',')).split(','), P = POSES.stand(), beards: Record<string, number> = { a02: 0.36, a04: 0.76, a06: 0.44, a09: 0.68, b03: 0.42, b05: 0.32, b07: 0.68, c02: 0.42, c04: 0.32, d03: 0.30, d04: 0.64 };
    list.forEach((id, i) => { const c = CAST.find((k) => k.id === id)!; put(spec({ seed: num('seed', 300) + i, person: id, role: c.umpire ? 'umpire' : 'fielder', kit: c.umpire ? KITS.umpire : kit, headgear: (q.get('gear') as FigureSpec['headgear']) ?? 'none', skin: c.tone, build: 0.5, female: c.female, hair: q.get('hair') ?? c.cuts[0], hairColor: c.hair, beard: num('beard', Number(new URLSearchParams((q.get('bd') ?? '').replaceAll(':', '=').replaceAll(',', '&')).get(id) ?? beards[id] ?? 0)), shades: q.has('shades') }), P, 0, (i - (list.length - 1) / 2) * num('gap', 0.42), turn + Math.atan2((i - (list.length - 1) / 2) * num('gap', 0.42), 3.2)); });
  } else if (set === 'team') {
    // a side's players as the match shows them: ?set=team&team=ind&from=0&n=6
    const side = teamById(q.get('team') ?? 'ind'), P = POSES.stand(), list = side.players.slice(num('from', 0), num('from', 0) + num('n', 11)), c = side.colours;
    list.forEach((p, i) => put(spec({ ...p.look, role: 'fielder', kit: { ...c, style: q.get('kit') === 'whites' ? 'whites' : 'coloured' }, headgear: (q.get('gear') as FigureSpec['headgear']) ?? 'none', number: p.number, name: p.short }), P, 0, (i - (list.length - 1) / 2) * num('gap', 0.42), turn));
  } else if (set === 'squad') {
    const names = ['stand', 'walk', 'hands', 'crouch'], t2 = performance.now();
    for (let i = 0; i < 15; i++) put(spec({ seed: 40 + i, role: i === 0 ? 'keeper' : 'fielder', kit, headgear: i % 3 === 0 ? 'cap' : i % 3 === 1 ? 'hat' : 'none', skin: (i * 1.7) % 5, build: (i * 0.31) % 1 }), POSES[names[i % 4]](), (i % 5) * 1.4 - 2.8, Math.floor(i / 5) * 1.8 - 1.8, turn);
    console.warn(`figures: 15 made in ${(performance.now() - t2).toFixed(0)} ms`);
  } else if (set === 'strip') {
    const list = (q.get('a') ?? 'dive').split(','), times = (q.get('times') ?? '0.2,0.4').split(',').map(Number), n = Math.max(list.length, times.length), gap = num('gap', 1.8);
    for (let i = 0; i < n; i++) {
      const [a, k] = list[Math.min(i, list.length - 1)].split(':'), t = times[Math.min(i, times.length - 1)], batting = a === 'bat';
      const P = a === 'bowl' ? bowlerAt((k ?? 'pace') as 'pace', t) : batting ? batterAt((k ?? 'drive') as StrokeKind, t, q.has('lefty') ? 'left' : 'right') : fielderAt(a as Action, t, { v: num('v', 0), travelled: num('v', 0) * t, signal: (k as Signal) ?? null, tx: num('tx', 0.5), tz: num('tz', 0.4) });
      const role = (q.get('role') as FigureSpec['role']) ?? (a === 'bowl' ? 'bowler' : batting ? 'batter' : a === 'signal' || a === 'watch' ? 'umpire' : a === 'crouch' || a === 'take' || a === 'stump' ? 'keeper' : 'fielder');
      const f = put(from(role, role === 'batter' ? 'helmet' : role === 'umpire' ? 'hat' : role === 'bowler' ? 'none' : 'cap', 3 + i, { skin: (i * 1.3 + 1) % 5 }), P, 0, 0, 0), h = f.root.parent!, pivot = new THREE.Group();
      h.position.set(-P.rig.x, 0, P.rig.y); pivot.add(h); pivot.rotation.y = turn; pivot.position.z = (i - (n - 1) / 2) * gap; scene.add(pivot);
    }
  } else if (set === 'api') {
    const P = POSES.stand(), info = ctx.engine.renderer.info.memory, before = { ...info }, made: Figure[] = [];
    for (const role of ['batter', 'keeper', 'bowler', 'fielder', 'umpire'] as const) for (const headgear of ['cap', 'helmet', 'hat', 'none'] as const) for (const o of [{}, { sleeves: 'long' as const }, { jumper: true, female: true, shades: true, leftHanded: true, beard: 0.7 }]) made.push(factory.create(spec({ seed: made.length, role, headgear, kit: made.length % 2 ? KITS.gold : KITS.whites, number: 10, name: 'SINGH', ...o })));
    for (const f of made) { f.apply(P.rig); for (const l of [2, 1, 0] as const) f.setDetail(l); f.setGrime(0.5); f.setHeadHidden(true); f.setHeadHidden(false); scene.add(f.root); }
    const kinds = ['batter/helmet', 'keeper/cap', 'bowler/none', 'fielder/hat', 'umpire/hat'], count: string[] = [];
    for (const k of kinds) { const f = made.find((m) => `${m.spec.role}/${m.spec.headgear}` === k)!, mesh = f.root.children[0] as THREE.SkinnedMesh; count.push(`${k} ${([0, 1, 2] as const).map((l) => { f.setDetail(l); return `${mesh.geometry.index!.count / 3}t/${mesh.geometry.groups.filter((g) => g.count > 0).length}d`; }).join(' ')} ${(Object.values(mesh.geometry.attributes).reduce((b, a) => b + (a as THREE.BufferAttribute).array.byteLength, 0) / 1024).toFixed(0)}KB`); f.setDetail(0); }
    console.warn(`figures: ${count.join(' | ')}`);
    // drawn for real, so that disposing has something to free
    ctx.engine.renderer.render(scene, ctx.engine.camera);
    const bat = createBat({ sticker: '#c8202c', grip: '#222222', seed: 2 }), ball = createBallMesh(), wicket = createStumpSet(), view = createHelmetView();
    ball.setCondition('white', 20, 0.5, 0.3); ball.setCondition('pink', 5, 0.1, 0.8); ball.setCondition('red', 60, 0.8, 0.2); wicket.setGlow(true); wicket.setGlow(false);
    scene.add(bat, ball.object, wicket.group, view);
    const mid = { ...info };
    for (const f of made) f.dispose();
    console.warn(`figures: api ok, ${made.length} figures, stumps ${wicket.stumps.length} bails ${wicket.bails.length}; geometries ${before.geometries} -> ${mid.geometries} -> ${info.geometries}, textures ${before.textures} -> ${mid.textures} -> ${info.textures}`);
    bat.position.set(0, 0.9, -0.6); ball.object.position.set(0, 1, 0.6); view.position.set(0, 1.6, 0);
  } else {
    const P = POSES[set](), role = (q.get('role') as FigureSpec['role']) ?? ({ guard: 'batter', ready: 'batter', drive: 'batter', driveHit: 'batter', pull: 'batter', sweep: 'batter', bowl: 'bowler', squat: 'keeper', finger: 'umpire' } as Record<string, FigureSpec['role']>)[set] ?? 'fielder';
    const f = put(from(role, role === 'batter' ? 'helmet' : role === 'umpire' ? 'hat' : 'cap', 3), P, 0, 0, turn);
    if (!q.has('keep')) { f.root.parent!.position.x -= P.rig.x * Math.cos(turn); f.root.parent!.position.z += P.rig.y; }
    if (q.has('wicket')) scene.add(createStumpSet().group);
    if (q.has('fp')) {
      // out through the grille: the camera sits between the eyes and the head it is in goes away
      const cam = ctx.engine.camera, head = new THREE.Matrix4().fromArray((f.root.children[0] as THREE.SkinnedMesh).skeleton.boneMatrices as Float32Array, B.HEAD * 16), eye = new THREE.Vector3(0, 1.667, -0.15).applyMatrix4(head);
      f.setHeadHidden(true); f.root.updateWorldMatrix(true, false); eye.applyMatrix4(f.root.matrixWorld);
      cam.add(createHelmetView()); scene.add(cam); const wicket = createStumpSet(); wicket.group.position.x = 19; scene.add(wicket.group);
      return () => { cam.position.copy(eye); cam.lookAt(18, num('look', 0.9), 0); cam.updateMatrixWorld(); };
    }
  }
  await factory.ready();
  if (q.has('log')) console.warn(`figures: assets ${(t1 - t0).toFixed(0)} ms, built ${(performance.now() - t1).toFixed(0)} ms, triangles ${tris}, bones ${B.HEAD}`);
}
