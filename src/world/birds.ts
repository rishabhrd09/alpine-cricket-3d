// The birds of the valley: black-billed gulls and ducks on the lake, swallows hunting low over the outfield when the sun
// is low, tui dashing from tree to tree, and a kea that has come to look. They steer the way flocks do, bank into their
// turns because the turn needs it, beat their wings only when they must climb or hurry, and settle on the water.
import * as THREE from 'three';
import { ATMO } from '../core/shading.ts';
import { TAU, clamp, damp, mulberry32 } from '../core/math.ts';
import { birdGeometry, birdMaterial } from './bird-shape.ts';
import { FIELD, LAKE } from './site-plan.ts';
import { landHeight, shoreDistance } from './terrain-height.ts';
import type { WorldContext, WorldModule } from './types.ts';
import { waterHeight } from './water.ts';

type Kind = 'gull' | 'duck' | 'swallow' | 'tui' | 'kea';
interface Breed {
  /** length, m */ size: number;
  /** half span and chord for a length of 1, fork, head in the tip colour */ form: [number, number, number, number];
  back: string; belly: string; tip: string;
  cruise: number; beat: number; stroke: number;
  /** hardest turn, m/s² */ agile: number;
  /** share of the time it glides when it could */ glide: number;
  /** room each keeps, m */ room: number;
}
const BREEDS: Record<Kind, Breed> = {
  gull: { size: 0.38, form: [1.28, 0.8, 0, 0], back: '#c3c8cc', belly: '#f4f4f1', tip: '#23262a', cruise: 9, beat: 2.9, stroke: 0.62, agile: 9, glide: 0.6, room: 2.2 },
  duck: { size: 0.62, form: [0.78, 0.62, 0, 0.9], back: '#3a332c', belly: '#5c5146', tip: '#1c2622', cruise: 15, beat: 6.4, stroke: 0.52, agile: 5, glide: 0, room: 2 },
  swallow: { size: 0.17, form: [1.05, 0.62, 1, 0.8], back: '#1b2a44', belly: '#b08d78', tip: '#141a26', cruise: 11.5, beat: 6.5, stroke: 0.66, agile: 34, glide: 0.55, room: 3.4 },
  tui: { size: 0.31, form: [0.76, 0.72, 0, 1], back: '#16323a', belly: '#1b2a2c', tip: '#10181c', cruise: 10, beat: 7.5, stroke: 0.7, agile: 14, glide: 0.25, room: 2 },
  kea: { size: 0.48, form: [1.0, 0.86, 0, 0.3], back: '#5e6a2e', belly: '#a5532a', tip: '#3c5a6a', cruise: 11, beat: 3.6, stroke: 0.6, agile: 8, glide: 0.7, room: 6 },
};
type Mode = 'fly' | 'land' | 'rest' | 'leave';
interface Bird { kind: Kind; b: Breed; flock: Flock; n: number; p: THREE.Vector3; v: THREE.Vector3; mode: Mode; t: number; beat: number; power: number; fold: number; flare: number; bank: number; yaw: number; pitch: number; spot: THREE.Vector3; own: number }
interface Flock { kind: Kind; birds: Bird[]; goal: THREE.Vector3; t: number; /** seconds until the next landing or take-off */ change: number; down: boolean; line: boolean; shown: boolean }

const COUNT: Record<'low' | 'medium' | 'high' | 'ultra', [Kind, number, number][]> = {
  low: [['gull', 1, 5], ['duck', 1, 4]],
  medium: [['gull', 1, 7], ['duck', 1, 5], ['swallow', 1, 6], ['kea', 1, 1]],
  high: [['gull', 2, 6], ['duck', 1, 7], ['swallow', 1, 9], ['tui', 1, 3], ['kea', 1, 1]],
  ultra: [['gull', 2, 8], ['duck', 2, 6], ['swallow', 2, 7], ['tui', 1, 4], ['kea', 1, 2]],
};
/** Tops the tui go between: the poplars, the rata by the village, the trees behind the pavilion. */
const PERCHES: readonly (readonly [number, number, number])[] = [[107, 57, 17], [124, 59, 15], [100, -58, 9], [70, 84, 7], [-84, 55, 8], [-72, -70, 9]];

export function createBirds(ctx: WorldContext): WorldModule {
  const { engine, quality } = ctx, group = new THREE.Group(), rnd = mulberry32(0x6e7a11), flocks: Flock[] = [], birds: Bird[] = [];
  group.name = 'birds';
  for (const [kind, groups, each] of COUNT[quality.name]) for (let g = 0; g < groups; g++) {
    const f: Flock = { kind, birds: [], goal: new THREE.Vector3(), t: 0, change: kind === 'duck' ? 14 + 20 * rnd() : 25 + 40 * rnd(), down: kind === 'duck' && g === 0, line: kind === 'duck', shown: true }, b = BREEDS[kind];
    place(f, rnd);
    for (let n = 0; n < each; n++) {
      const p = new THREE.Vector3(f.goal.x + (rnd() - 0.5) * 14, f.goal.y + (rnd() - 0.5) * 4, f.goal.z + (rnd() - 0.5) * 14), a = rnd() * TAU;
      const bird: Bird = { kind, b, flock: f, n, p, v: new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(b.cruise), mode: 'fly', t: rnd() * 10, beat: rnd() * TAU, power: 1, fold: 0, flare: 0, bank: 0, yaw: 0, pitch: 0, spot: new THREE.Vector3(), own: 0.9 + 0.2 * rnd() };
      if (f.down) { water(bird, 6, 118, rnd); bird.p.copy(bird.spot); bird.mode = 'rest'; bird.fold = 1; bird.yaw = a; bird.v.set(0, 0, 0); }
      f.birds.push(bird); birds.push(bird);
    }
    flocks.push(f);
  }

  const N = birds.length, g = birdGeometry(), material = birdMaterial(), dyn = (): THREE.InstancedBufferAttribute => { const a = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4); a.setUsage(THREE.DynamicDrawUsage); return a; };
  const at = dyn(), turn = dyn(), pose = dyn(), form = new Float32Array(N * 4), tones = [new Float32Array(N * 3), new Float32Array(N * 3), new Float32Array(N * 3)], c = new THREE.Color();
  birds.forEach((q, i) => {
    form.set(q.b.form, i * 4);
    [q.b.back, q.b.belly, q.b.tip].forEach((hex, k) => c.set(hex).multiplyScalar(0.92 + 0.16 * rnd()).toArray(tones[k], i * 3));
  });
  g.setAttribute('iPlace', at); g.setAttribute('iTurn', turn); g.setAttribute('iPose', pose); g.setAttribute('iForm', new THREE.InstancedBufferAttribute(form, 4));
  ['iBack', 'iBelly', 'iTip'].forEach((n, k) => g.setAttribute(n, new THREE.InstancedBufferAttribute(tones[k], 3)));
  g.instanceCount = N;
  const mesh = new THREE.Mesh(g, material);
  mesh.name = 'birds'; mesh.frustumCulled = false;
  engine.post.late.add(mesh);

  const write = (): void => {
    birds.forEach((q, i) => {
      const k = i * 4, a = at.array as Float32Array, t = turn.array as Float32Array, s = pose.array as Float32Array;
      a[k] = q.p.x; a[k + 1] = q.p.y; a[k + 2] = q.p.z; a[k + 3] = q.flock.shown ? q.b.size * q.own : 0;
      _e.set(q.bank, q.yaw, q.pitch, 'YZX'); _q.setFromEuler(_e);
      t[k] = _q.x; t[k + 1] = _q.y; t[k + 2] = _q.z; t[k + 3] = _q.w;
      s[k] = q.beat; s[k + 1] = q.b.stroke * q.power; s[k + 2] = q.fold; s[k + 3] = q.flare;
    });
    at.needsUpdate = turn.needsUpdate = pose.needsUpdate = true;
  };
  write();

  return {
    group,
    update(dt, time) {
      const h = Math.min(dt, 0.05), low = ATMO[1] < 0.32, wet = ATMO[29] > 0.6 && ATMO[4] > 0.0009, sun = engine.shadows.lights[0];
      for (const f of flocks) {
        if (f.kind === 'swallow') f.shown = low && !wet;
        f.t -= h; f.change -= h;
        if (f.t <= 0) place(f, rnd);
        if (f.change <= 0) settle(f, rnd);
        if (f.shown) for (const q of f.birds) { if (f.kind === 'swallow') shy(q, engine.camera.position, h); step(q, h, time, rnd); }
      }
      write();
      (material.uniforms.uSunLight.value as THREE.Color).copy(sun.color).multiplyScalar(ATMO[28] > 0.02 ? 0 : sun.intensity);
      (material.uniforms.uSky.value as THREE.Color).setRGB(ATMO[8], ATMO[9], ATMO[10]).multiplyScalar(engine.scene.environmentIntensity);
    },
    dispose() { mesh.removeFromParent(); g.dispose(); material.dispose(); },
  };
}

/** Small, dark and quick: close to the eye they would be taken for the ball, so they turn away before they are. */
function shy(q: Bird, eye: THREE.Vector3, dt: number): void {
  const dx = q.p.x - eye.x, dz = q.p.z - eye.z, d = Math.hypot(dx, dz) || 1;
  if (d < 38) { const k = (38 - d) * 3.4 * dt / d; q.v.x += dx * k; q.v.z += dz * k; }
}

/** Somewhere new for a flock to go. */
function place(f: Flock, rnd: () => number): void {
  const a = rnd() * TAU, r = Math.sqrt(rnd());
  if (f.kind === 'gull') { f.goal.set(10 + Math.cos(a) * r * 110, 5 + 15 * rnd(), 150 + Math.sin(a) * r * 55); f.t = 5 + 6 * rnd(); }
  else if (f.kind === 'duck') { const b = Math.atan2(f.goal.z - 120, f.goal.x) + 1.1 + 0.5 * rnd(); f.goal.set(20 + Math.cos(b) * 260, 24 + 26 * rnd(), 150 + Math.sin(b) * 200); f.t = 9 + 5 * rnd(); }
  else if (f.kind === 'swallow') { f.goal.set(FIELD.cx + Math.cos(a) * r * 60, 1.4 + 6 * rnd() * rnd(), Math.sin(a) * r * 46); f.t = 1.6 + 2 * rnd(); }
  else if (f.kind === 'tui') { const p = PERCHES[Math.floor(rnd() * PERCHES.length)]; f.goal.set(p[0], landHeight(p[0], p[1]) + p[2], p[1]); f.t = 9 + 14 * rnd(); }
  else { f.goal.set(20 + Math.cos(a) * 95, 20 + 22 * rnd(), Math.sin(a) * 85); f.t = 6 + 5 * rnd(); }
}
function water(q: Bird, x: number, z: number, rnd: () => number): void {
  for (let i = 0; i < 12; i++) { q.spot.set(x + (rnd() - 0.5) * 26 + q.n * 0.8, LAKE.y, z + (rnd() - 0.5) * 16); if (shoreDistance(q.spot.x, q.spot.z) < -4) return; }
}
function settle(f: Flock, rnd: () => number): void {
  if (f.kind !== 'gull' && f.kind !== 'duck') { f.change = 1e9; return; }
  f.down = !f.down;
  f.change = f.down ? 35 + 50 * rnd() : 45 + 50 * rnd();
  const x = -50 + 130 * rnd(), z = 116 + 26 * rnd();
  // never all at the same moment
  for (const q of f.birds) { q.t = -rnd() * (f.down ? 5 : 2.2); if (f.down) water(q, x, z, rnd); }
}

const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _a = new THREE.Vector3(), _d = new THREE.Vector3(), _o = new THREE.Vector3();

function step(q: Bird, dt: number, time: number, rnd: () => number): void {
  const { b, flock: f, p, v } = q;
  q.t += dt;
  if (q.t > 0) { if (f.down && q.mode === 'fly') { q.mode = 'land'; } else if (!f.down && (q.mode === 'rest' || q.mode === 'land')) { q.mode = 'leave'; q.t = 0; } }

  if (q.mode === 'rest') {
    // paddling: afloat on the same waves the lake draws
    q.fold = damp(q.fold, 1, 3, dt); q.power = damp(q.power, 0, 6, dt); q.bank = damp(q.bank, 0.05 * Math.sin(time * 1.3 + q.n), 4, dt); q.flare = 0;
    q.yaw += dt * 0.5 * Math.sin(time * 0.13 + q.n * 2.3);
    const s = 0.22 * Math.max(0, Math.sin(time * 0.21 + q.n * 1.7));
    p.x += Math.cos(q.yaw) * s * dt; p.z -= Math.sin(q.yaw) * s * dt;
    p.y = damp(p.y, waterHeight(p.x, p.z, time) + b.size * 0.035, 9, dt); q.pitch = damp(q.pitch, 0.04, 4, dt);
    v.set(Math.cos(q.yaw), 0, -Math.sin(q.yaw)).multiplyScalar(0.3);
    return;
  }

  let want = b.cruise * q.own;
  if (q.mode === 'land') {
    _a.copy(q.spot).sub(p); const far = Math.hypot(_a.x, _a.z), high = p.y - LAKE.y;
    // down a glide path, then up on the tail and a few braking strokes
    _a.y = LAKE.y + Math.min(24, far * 0.28) + 0.05 - p.y; want = clamp(2.2 + far * 0.32, 2.2, want); q.flare = damp(q.flare, far < 9 ? 1 : 0, 3, dt);
    if (high < 0.22 && far < 3.2) { q.mode = 'rest'; q.yaw = Math.atan2(-v.z, v.x); return; }
    if (far < 1.5) _a.y = -high;
  } else {
    if (q.mode === 'leave') { want *= 1.05; q.flare = 0; if (q.t > 3.5) q.mode = 'fly'; }
    q.flare = damp(q.flare, 0, 2, dt);
    if (f.line && q.n > 0) {
      // behind and outside the one in front, where its wing leaves the air rising
      const lead = f.birds[q.n - 1], l = Math.hypot(lead.v.x, lead.v.z) || 1, side = q.n % 5 === 4 ? -1 : 1;
      _a.set(lead.p.x - (lead.v.x / l) * 1.7 - (lead.v.z / l) * 1.25 * side, lead.p.y + 0.1, lead.p.z - (lead.v.z / l) * 1.7 + (lead.v.x / l) * 1.25 * side).sub(p);
      want = clamp(want + _a.dot(v) / Math.max(1, v.length()) * 0.7, want * 0.75, want * 1.3);
      _a.addScaledVector(lead.v, 0.7);
    } else _a.copy(f.goal).sub(p);
    if (q.mode === 'leave') _a.y = Math.max(_a.y, 5);
  }
  _d.copy(_a).normalize().multiplyScalar(want).sub(v);
  if (!f.line && q.mode === 'fly') {
    // keep apart, keep together, go the same way
    let n = 0; _o.set(0, 0, 0);
    for (const o of f.birds) if (o !== q) {
      const dx = p.x - o.p.x, dy = p.y - o.p.y, dz = p.z - o.p.z, r2 = dx * dx + dy * dy + dz * dz;
      if (r2 < b.room * b.room * 4) { const k = (b.room * b.room * 3) / (r2 + 0.3); _d.x += dx * k; _d.y += dy * k * 0.6; _d.z += dz * k; }
      if (r2 < 900) { _o.add(o.v); n++; }
    }
    if (n) _d.addScaledVector(_o.divideScalar(n).sub(v), 0.35);
    // nobody flies straight
    const w = time * (f.kind === 'swallow' ? 1.7 : 0.6) + q.n * 7.3, k = b.cruise * (f.kind === 'swallow' ? 0.9 : 0.3);
    _d.x += Math.sin(w) * k; _d.z += Math.cos(w * 0.83 + 1) * k; _d.y += Math.sin(w * 1.31 + 2) * k * 0.35;
  }
  // over ground, never into it
  const floor = Math.max(LAKE.y, landHeight(p.x, p.z)) + (f.kind === 'swallow' ? 0.7 : q.mode === 'fly' ? 3.5 : 0.1);
  if (p.y < floor + 2 && q.mode !== 'land') _d.y += (floor + 2 - p.y) * 6;
  _d.multiplyScalar(f.kind === 'swallow' ? 2.6 : 1.3).clampLength(0, b.agile);
  v.addScaledVector(_d, dt);
  const speed = v.length() || 1, least = q.mode === 'fly' ? b.cruise * 0.62 : 1.5;
  if (speed < least) v.multiplyScalar(least / speed);
  v.y = clamp(v.y, -b.cruise * 0.5, b.cruise * 0.42);
  p.addScaledVector(v, dt);
  if (p.y < floor && q.mode !== 'land') p.y = floor;

  // heading follows the way it goes; the bank is what holds it in the turn
  const flat = Math.hypot(v.x, v.z) || 1, right = (_d.x * -v.z + _d.z * v.x) / flat;
  q.yaw = Math.atan2(-v.z, v.x);
  q.bank = damp(q.bank, clamp(Math.atan2(right, 9.81), -1.25, 1.25), 6, dt);
  q.pitch = damp(q.pitch, Math.atan2(v.y, flat) * 0.8 + 0.75 * q.flare, 6, dt);
  // strokes pay for climbing and for speeding up; what is left over is glided
  const work = _d.y * 0.5 + v.y * 1.1 + (want - speed) * 1.6, idle = b.glide > 0 && Math.sin(time * 0.7 + q.n * 2.9 + q.own * 40) < b.glide * 2 - 1;
  const need = q.mode === 'land' ? 0.35 + 0.75 * q.flare : q.mode === 'leave' ? 1.35 : b.glide === 0 ? 0.92 : work > 1.2 ? 1.1 : idle ? 0.03 : 0.75;
  q.power = damp(q.power, need, 5, dt); q.fold = damp(q.fold, 0, 7, dt);
  q.beat = (q.beat + dt * TAU * b.beat * q.own * (0.55 + 0.45 * Math.min(1.3, q.power))) % (TAU * 64);
  if (rnd() < dt * 0.02) q.own = clamp(q.own + (rnd() - 0.5) * 0.06, 0.88, 1.14);
}
