// Film strips of what people do in the field: ?s=fielding&a=dive&v=6&tx=2.2&tz=0.5&times=0,0.1,0.2
//
// Movement has a memory (feet stay where they were put, the trunk swings back), so each strip follows one real person
// through time instead of asking for poses out of nowhere: `pre` seconds of run-up at `v`, then the action.
//   a=throw       the action; a=signal:six for an umpire
//   from=run      what he does before it       stop=1   pulls up when it begins       t0=-0.3   starts its clock early
//   role=batter   fielder, keeper, batter, umpire, bowler       n=3   which person, for the ones that differ
//   show=1        as many metres apart as he really moved, instead of side by side
import * as THREE from 'three';
import type { LabContext } from './lab.ts';
import { mannequin } from './mannequin.ts';
import { batFromHand } from '../src/characters/batting-anim.ts';
import type { Action, Signal } from '../src/characters/fielding-anim.ts';
import { Person } from '../src/gameplay/people.ts';
import { makePose } from '../src/physics/cricket-ball.ts';

export default function (ctx: LabContext): void {
  const scene = ctx.engine.scene, q = ctx.params, num = (k: string, or: number): number => Number(q.get(k) ?? or), gap = num('gap', 1.9), turn = num('turn', 0);
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(90, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#7d9a55', roughness: 1 })));
  const [act, sig] = (q.get('a') ?? 'move').split(':'), times = (q.get('times') ?? '0,0.1,0.2,0.3,0.4,0.6,0.9,1.4').split(',').map(Number), v = num('v', 0), pre = num('pre', 1.5), dir = num('dir', 0);
  const p = new Person((q.get('role') ?? 'fielder') as Person['role'], null, -1, num('n', 3)), dt = 1 / 120;
  p.place(-v * pre * Math.cos(dir), -v * pre * Math.sin(dir), num('hd', 0)); p.v = v; p.dir = dir; p.strafe = q.get('strafe') === '1'; p.watch(num('lx', 10), num('ly', 0), num('lz', 1)); p.side = num('side', p.side);
  if (v > 0) { p.go(60 * Math.cos(dir), 60 * Math.sin(dir), v, true); p.do('move'); }
  const from = q.get('from');
  if (from) p.do(from as Action);
  let begun = false, i = 0;
  for (let t = -pre; i < times.length; t += dt) {
    if (!begun && t >= 0) {
      begun = true;
      if (q.get('stop')) p.stop();
      if (sig) p.signal = sig as Signal;
      p.do(act as Action); p.t = num('t0', 0); p.aim(p.x + num('tx', 0.5), p.y + num('ty', 0), num('tz', 1));
    }
    p.step(dt); p.solve(10 + t);
    if (t < times[i]) continue;
    const g = mannequin(p.rig, { pads: p.role === 'batter' || p.role === 'keeper', bat: p.role === 'batter' ? batFromHand(p.rig, 1, makePose(), p.act === 'lean' || p.act === 'idle' ? 0.35 : 0) : undefined, ball: q.get('ball') ? [p.tx, p.ty, p.tz] : undefined });
    const place = new THREE.Group(), x = (i - (times.length - 1) / 2) * gap;
    if (!q.get('show')) g.position.set(-p.x, 0, p.y);
    place.rotation.y = turn; if (!q.get('show')) place.position.x = x;
    place.add(g); scene.add(place);
    i++;
  }
}
