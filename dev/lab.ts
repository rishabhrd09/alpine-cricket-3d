// Developer lab: draws one subject in one light from one viewpoint, for judging materials and models in isolation.
//   /dev/lab.html?s=sky&tod=golden&q=high&eye=-9,3,0&at=10,1,0&fov=40
import * as THREE from 'three';
import { Engine } from '../src/core/engine.ts';
import { QUALITY, isQuality } from '../src/core/quality.ts';
import { Atmosphere, TIMES, type TimeOfDay } from '../src/world/atmosphere.ts';

const p = new URLSearchParams(location.search);
const vec = (k: string, d: string): THREE.Vector3 => new THREE.Vector3(...((p.get(k) || d).split(',').map(Number) as [number, number, number]));
const qn = p.get('q') || 'high';
const q = { ...QUALITY[isQuality(qn) ? qn : 'high'] };
const engine = new Engine(document.getElementById('c') as HTMLCanvasElement, q);
engine.adaptive = false;
const atmosphere = new Atmosphere(engine, !p.has('full'));
const tod = (TIMES as readonly string[]).includes(p.get('tod') || '') ? (p.get('tod') as TimeOfDay) : 'midday';
const w = window as unknown as Record<string, unknown>;

export interface LabContext { engine: Engine; atmosphere: Atmosphere; params: URLSearchParams; tod: TimeOfDay }
type Subject = (ctx: LabContext) => void | ((dt: number, t: number) => void) | Promise<void | ((dt: number, t: number) => void)>;

const subjects: Record<string, () => Promise<Subject>> = {
  sky: async () => (ctx) => {
    const g = new THREE.Mesh(new THREE.CircleGeometry(3000, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#4f7a34', roughness: 0.95 }));
    g.receiveShadow = true;
    ctx.engine.scene.add(g);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.6, 48, 32), new THREE.MeshStandardMaterial({ color: i < 3 ? '#e8e4da' : '#b02a22', roughness: [0.9, 0.5, 0.15][i % 3], metalness: i === 5 ? 1 : 0 }));
      m.position.set(4 + (i % 2) * 0.4, 0.6, (i - 2.5) * 1.5);
      m.castShadow = m.receiveShadow = true;
      ctx.engine.scene.add(m);
    }
    for (let i = 0; i < 9; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(2, 4 + i, 2), new THREE.MeshStandardMaterial({ color: '#c8c0b0', roughness: 0.8 }));
      m.position.set(20 + i * i * 9, 2 + i / 2, (i % 2 ? 1 : -1) * (8 + i * 6));
      m.castShadow = m.receiveShadow = true;
      ctx.engine.scene.add(m);
    }
  },
};
const extra = import.meta.glob('./lab-*.ts');
async function main(): Promise<void> {
  const name = p.get('s') || 'sky';
  const file = extra[`./lab-${name}.ts`];
  const make = file ? ((await file()) as { default: Subject }).default : await (subjects[name] || subjects.sky)();
  engine.camera.fov = Number(p.get('fov') || 40);
  engine.camera.near = Number(p.get('near') || 0.25);
  engine.camera.position.copy(vec('eye', '-9,3,0'));
  engine.camera.lookAt(vec('at', '10,1,0'));
  engine.camera.updateProjectionMatrix();
  engine.shadows.setFocus(vec('focus', p.get('at') || '10,1,0'));
  atmosphere.set(tod);
  const step = await make({ engine, atmosphere, params: p, tod });
  const frames = Number(p.get('frames') || 3), dt = Number(p.get('dt') || 1 / 30);
  let t = Number(p.get('t') || 0);
  for (let i = 0; i < frames; i++) { t += dt; if (step) step(dt, t); engine.render(dt); await new Promise((r) => requestAnimationFrame(r)); }
  document.getElementById('t')!.textContent = p.has('stats') ? JSON.stringify(engine.stats()) : '';
  w.__stats = engine.stats();
  w.__ready = true;
  if (p.has('live')) { let last = performance.now(); const loop = (now: number): void => { const d = Math.min(0.05, (now - last) / 1000); last = now; t += d; if (step) step(d, t); engine.render(d); requestAnimationFrame(loop); }; requestAnimationFrame(loop); }
}
main().catch((e) => { console.error(e); w.__error = String(e?.stack || e); w.__ready = true; });
