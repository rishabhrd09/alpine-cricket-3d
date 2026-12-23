// Who has come to the cricket: families on rugs, couples, mates, the old regulars on the benches, children running about.
// Decides where everybody is, how they sit, what they are doing between balls and, for the time of day, what they have on.
import * as THREE from 'three';
import { DEG, TAU, mulberry32, type Rng } from '../core/math.ts';
import { ACTIONS, LEAN_REACH, POSTURES, SEAT, loopOf, type Action, type ClipSet, type Posture } from './crowd-clips.ts';
import type { CrowdPack } from './crowd-pack.ts';
import { ROW } from './crowd-material.ts';
import type { TimeOfDay } from './atmosphere.ts';
import { FIELD } from './site-plan.ts';
import { STAND, bankPoint, bankShare, behindScreen, facePitch, groundHeight, pathOffset, terraceAt } from './stadium-bank.ts';
import type { Seat, SeatKind } from './stadium-seats.ts';
import type { Blocker } from './types.ts';

export interface Person {
  x: number; y: number; z: number; /** a figure's front is +z */ yaw: number;
  /** ground under them falls away this much more than the pose expects */ shear: number;
  woman: boolean; child: boolean; old: boolean; shape: number; scale: number; posture: Posture; seat: SeatKind | null;
  /** 1, or -1 for the mirror image; the left side is where the neighbour is */ side: number; neighbour: boolean;
  seed: number; group: number; /** 0 gets up, 1 cannot, 2 has a child on the shoulders */ bound: number;
  walk: { a: number; len: number; out: number; run: boolean; wait: number; phase: number } | null;
  /** index of the outfit worn, set by `dress` */ outfit: number;
}

const MEN = { young: 0, mid: 1, big: 2, old: 3, child: 4 } as const, WOMEN = { young: 5, mid: 6, full: 7, old: 8, child: 9 } as const;
const pickOf = <T>(r: Rng, list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(r() * list.length))];
type Role = 'man' | 'woman' | 'child' | 'oldman' | 'oldwoman';

/** Who a group of `n` neighbours are to one another. */
function company(r: Rng, n: number, kind: SeatKind): Role[] {
  const k = r(), wise = kind === 'verandah' || kind === 'bench' || kind === 'chair' ? 0.42 : 0.1;
  if (n === 1) return [k < wise ? pickOf(r, ['oldman', 'oldwoman'] as const) : k < 0.65 ? 'man' : 'woman'];
  if (n === 2) return k < wise ? ['oldman', 'oldwoman'] : k < 0.62 ? (r() < 0.5 ? ['man', 'woman'] : ['woman', 'man']) : k < 0.76 ? ['man', 'man'] : k < 0.9 ? ['woman', 'woman'] : ['man', 'child'];
  const kids = k < 0.5 ? Math.max(1, Math.round((n - 2) * (0.6 + r() * 0.4))) : 0;
  if (kids) { const g: Role[] = ['man']; for (let i = 0; i < kids; i++) g.push('child'); g.push('woman'); while (g.length < n) g.push(pickOf(r, ['man', 'woman', 'oldwoman', 'oldman'] as const)); return g.slice(0, n); }
  return Array.from({ length: n }, () => (r() < wise * 0.7 ? pickOf(r, ['oldman', 'oldwoman'] as const) : r() < 0.56 ? 'man' : 'woman'));
}
function cast(r: Rng, role: Role): Pick<Person, 'woman' | 'child' | 'old' | 'shape' | 'scale'> {
  const woman = role === 'woman' || role === 'oldwoman' || (role === 'child' && r() < 0.5), child = role === 'child', old = role === 'oldman' || role === 'oldwoman', k = r();
  const shape = child ? (woman ? WOMEN.child : MEN.child) : woman ? (old ? WOMEN.old : k < 0.46 ? WOMEN.young : k < 0.8 ? WOMEN.mid : WOMEN.full) : old ? MEN.old : k < 0.46 ? MEN.young : k < 0.8 ? MEN.mid : MEN.big;
  return { woman, child, old, shape, scale: child ? 0.84 + r() * 0.3 : 0.955 + r() * 0.09 };
}

const near = (deg: number, c: number): number => Math.abs(((deg - c + 540) % 360) - 180);
/** People in the way of a gate, a path, the bowler's arm or something built. */
function clearStanding(x: number, z: number, a: number, f: number, blockers: readonly Blocker[], room = 0.35): boolean {
  if (behindScreen(z, 10) || Math.abs(pathOffset(x, z)) < 1.9 || near(a / DEG, STAND.deg) < 12) return false;
  if (f < 1.5) for (const g of [331, 62, 118, 180, 236, 300]) { const [gx, gz] = bankPoint(g * DEG, 0); if (Math.hypot(x - gx, z - gz) < 2.8) return false; }
  if (f > 1.5 && (terraceAt(a) || bankShare(x, z, f) < 0.95)) return false;
  for (const b of blockers) { const c = Math.cos(b.yaw), s = Math.sin(b.yaw), dx = x - b.x, dz = z - b.z; if (b.hx * 2 < 0.4 && b.hz > 1.2 && f < 1.5) continue; if (Math.abs(c * dx - s * dz) < b.hx + room && Math.abs(s * dx + c * dz) < b.hz + room) return false; }
  return true;
}

/** Nobody sits or stands within a few metres of either screen: a batter must not lose the ball in a shirt. */
const nearScreen = (x: number, z: number): boolean => Math.abs(z) < 10 && Math.abs(x - FIELD.cx) > FIELD.rx - 6 && Math.abs(x - FIELD.cx) < FIELD.rx + 17;
const inBroadcast = (x: number, z: number): boolean => x < FIELD.cx - FIELD.rx * 0.82 && Math.abs(z) < 31;

export function gather(seats: readonly Seat[], blockers: readonly Blocker[], count: number): Person[] {
  const r = mulberry32(0xc40d), out: Person[] = [];
  let group = 0;
  const add = (p: Partial<Person> & Pick<Person, 'x' | 'y' | 'z' | 'yaw' | 'posture' | 'woman' | 'child' | 'old' | 'shape' | 'scale'>): Person => {
    const q: Person = { shear: 0, seat: null, side: r() < 0.5 ? 1 : -1, neighbour: false, seed: r(), group, bound: 0, walk: null, outfit: 0, ...p }; out.push(q); return q;
  };
  /** Turns everybody's sociable side towards whoever is nearest. */
  const pair = (from: number): void => {
    for (let i = from; i < out.length; i++) {
      let best = 1.35, bx = 0;
      for (let j = from; j < out.length; j++) if (j !== i) { const dx = out[j].x - out[i].x, dz = out[j].z - out[i].z, d = Math.hypot(dx, dz); if (d < best && d > 0.2) { best = d; bx = Math.cos(out[i].yaw) * dx - Math.sin(out[i].yaw) * dz; } }
      if (best < 1.35) { out[i].neighbour = true; out[i].side = bx >= 0 ? 1 : -1; }
    }
  };
  // up and about: along the fence and the top of the bank
  const up = Math.round(count * 0.17), walkers = Math.max(3, Math.round(count * 0.04)), seated = count - up - walkers;
  // Places come in a sensible order, a party at a time. The banks beside the western screen go first: every ball is shown against them.
  const first: { i: number; n: number }[] = [], others: { i: number; n: number }[] = [];
  let shown = 0;
  for (let i = 0, n = 1; i < seats.length; i += n) {
    for (n = 1; i + n < seats.length && n < 7 && seats[i + n].kind === seats[i].kind && Math.hypot(seats[i + n].x - seats[i + n - 1].x, seats[i + n].z - seats[i + n - 1].z) < 1.3; ) n++;
    if (nearScreen(seats[i].x, seats[i].z)) continue;
    if (shown < seated / 9 && inBroadcast(seats[i].x, seats[i].z)) { shown += n; first.push({ i, n }); } else others.push({ i, n });
  }
  for (const { i, n } of [...first, ...others]) {
    if (out.length >= seated) break;
    const roles = company(r, n, seats[i].kind), from = out.length;
    for (let k = 0; k < n; k++) {
      const s = seats[i + k], who = cast(r, roles[k]), u = r();
      let y = s.y, posture: Posture, shear = 0;
      const yaw = s.yaw + Math.PI / 2;
      if (s.kind === 'bank') {
        const d = 0.55; shear = (groundHeight(s.x, s.z) - groundHeight(s.x + Math.sin(yaw) * d, s.z + Math.cos(yaw) * d)) / d - 0.36; y -= 0.004;
        posture = who.old ? (u < 0.6 ? 'knees' : 'back') : who.child ? (u < 0.6 ? 'cross' : 'knees') : u < 0.4 ? 'knees' : u < 0.7 ? 'cross' : 'back';
      } else if (s.kind === 'terrace') { posture = 'step'; y -= SEAT.step; } else { posture = u < 0.6 || who.child ? 'chair' : 'lounge'; if (s.kind !== 'chair') y -= SEAT.chair; }
      add({ x: s.x, y, z: s.z, yaw, posture, shear, seat: s.kind, ...who });
    }
    pair(from); group++;
  }
  const last = out.length + up;
  for (let tries = 0; out.length < last && tries < 4000; tries++) {
    const fence = r() < 0.68, n = Math.min(last - out.length, 1 + Math.floor(r() * 3.4)), a0 = last - out.length > up * 0.72 && tries < 900 ? Math.PI + (r() < 0.5 ? -1 : 1) * (0.2 + r() * 0.36) : r() * TAU, from = out.length;
    let ok = true;
    const spots: { a: number; f: number; x: number; z: number }[] = [];
    for (let k = 0, a = a0; k < n; k++) { const f = fence ? LEAN_REACH + 0.035 : 8.25 + r() * 0.5, [x, z] = bankPoint(a, f); spots.push({ a, f, x, z }); ok &&= clearStanding(x, z, a, f, blockers) && out.every((o) => Math.hypot(o.x - x, o.z - z) > 0.6); a += (0.66 + r() * 0.35) / Math.hypot(67 * Math.sin(a), 51 * Math.cos(a)); }
    if (!ok) continue;
    const roles = company(r, n, 'bank');
    spots.forEach((s, k) => {
      const role = roles[k] === 'child' ? (fence && r() < 0.35 ? 'child' : 'man') : roles[k], who = cast(r, role), lean = fence && !who.child && r() < 0.62 && who.shape !== WOMEN.old, f = lean ? s.f : fence ? 0.62 + r() * 0.35 : s.f, [x, z] = bankPoint(s.a, f), y = groundHeight(x, z);
      const yaw = facePitch(x, z) + Math.PI / 2 + (r() - 0.5) * (lean ? 0.08 : 0.5), base = { x, y, z, yaw, group };
      // now and then a child rides on somebody's shoulders
      if (!lean && !who.child && !who.old && !who.woman && r() < 0.3) {
        const dad = add({ ...base, ...who, posture: 'carry', bound: 2, side: 1 }), kid = cast(r, 'child');
        add({ x, y, z, yaw, group, ...kid, shape: WOMEN.child, woman: true, scale: 0.86 + r() * 0.1, posture: 'ride', bound: 1, side: 1, seed: dad.seed });
      } else add({ ...base, ...who, posture: lean ? 'lean' : r() < 0.5 ? 'folded' : 'stand' });
    });
    pair(from); group++;
  }
  // strollers on top of the bank, children racing along its foot
  for (let tries = 0, n = 0; n < walkers && tries < 3000; tries++) {
    const run = n >= walkers / 2, f = run ? 1.55 + r() * 0.6 : 8 + r() * 1.1, a = r() * TAU, len = run ? 7 + r() * 8 : 6 + r() * 10;
    let ok = true;
    for (let s = 0; s <= len; s += 0.8) { const b = a + s / Math.hypot((FIELD.rx + FIELD.fence + f) * Math.sin(a), (FIELD.rz + FIELD.fence + f) * Math.cos(a)), [x, z] = bankPoint(b, f); ok &&= clearStanding(x, z, b, run ? 1.6 : f, blockers, 0.5) && out.every((o) => o.walk !== null || Math.hypot(o.x - x, o.z - z) > 0.75) && Math.abs(groundHeight(x, z) - groundHeight(...bankPoint(a, f))) < 0.05; if (!ok) break; }
    if (!ok) continue;
    const pairN = run ? (r() < 0.5 ? 2 : 1) : r() < 0.6 ? 2 : 1, phase = r(), wait = 1 + r() * (run ? 3 : 6), from = out.length;
    for (let k = 0; k < pairN; k++) {
      const who = cast(r, run ? 'child' : k ? (r() < 0.5 ? 'child' : 'woman') : r() < 0.5 ? 'man' : 'woman'), off = f + k * 0.62, [x, z] = bankPoint(a, off);
      add({ x, y: groundHeight(x, z), z, yaw: facePitch(x, z) + Math.PI / 2, posture: 'stand', group, ...who, walk: { a: a + (k ? 0.006 * (run ? 1 : 0) : 0), len, out: FIELD.fence + off, run, wait, phase: phase + (run ? k * 0.012 : 0) } });
    }
    pair(from); n += pairN; group++;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------------------- clothes

const SKIN = {
  fair: ['#e9bca4', '#e2b096', '#dba589', '#d49b7c'], tan: ['#c68f6e', '#b98262'], brown: ['#a97650', '#976543', '#855638'], deep: ['#6a4430', '#553524'], east: ['#e0b592', '#d5a581'],
} as const;
const HAIR = { dark: ['#14100e', '#1c1410', '#241812'], brown: ['#38261a', '#4a3322', '#5d412a'], light: ['#8a693f', '#a98650', '#7d4a28'], grey: ['#8d8984', '#aeaaa3', '#c8c4bc'] } as const;
const TOPS = ['#e9e6dd', '#f0ede6', '#26364f', '#7d8ea3', '#a9bccb', '#55684d', '#8b9a72', '#b9543f', '#c98a5a', '#d9b45c', '#7a2f36', '#3f4a4f', '#2b2d31', '#d7a5a0', '#5f8f98', '#c9c2b0', '#94703f', '#e3d3c0'] as const;
const DEEP = ['#2c3a4d', '#39452f', '#5a2b2b', '#4a4035', '#24262a', '#5b6470', '#6e5a3c', '#7e3b28', '#2f4a4c', '#a68a5c'] as const;
const FANS = [['#1f5a43', '#e07a2c'], ['#23407c', '#c9d3e4'], ['#2b7f92', '#f0f4f4'], ['#4b2f6b', '#d9c27a']] as const;
const PALE = ['#f2efe8', '#e8dcc4', '#d8c39a', '#c9b183', '#e9e3d2'] as const;
const DENIM = ['#33465f', '#41566f', '#5c728a', '#262d3a', '#1f2229'] as const, CHINO = ['#a58e6b', '#8d8266', '#5b5a4b', '#3f4650', '#c2b08e', '#6f5a45'] as const;

const tone = new THREE.Color();
export class Wardrobe {
  readonly data: Float32Array; readonly texture: THREE.DataTexture;
  private readonly people: readonly Person[]; private readonly pack: CrowdPack; private readonly clips: ClipSet;
  constructor(people: readonly Person[], pack: CrowdPack, clips: ClipSet) {
    this.people = people; this.pack = pack; this.clips = clips;
    this.data = new Float32Array(ROW.width * Math.max(1, people.length) * 4);
    this.texture = new THREE.DataTexture(this.data, ROW.width, Math.max(1, people.length), THREE.RGBAFormat, THREE.FloatType); this.texture.name = 'crowd-people';
  }
  private put(i: number, k: number, x: number, y: number, z: number, w: number): void { const o = (i * ROW.width + k) * 4; this.data[o] = x; this.data[o + 1] = y; this.data[o + 2] = z; this.data[o + 3] = w; }
  private paint(i: number, k: number, hex: string, w = 0, light = 1): void { tone.set(hex); this.put(i, k, tone.r * light, tone.g * light, tone.b * light, w); }

  /** Clothes for the hour: hats and shorts at noon, coats, scarves and rugs over the knees when the sun has gone. */
  dress(tod: TimeOfDay): void {
    const cold = tod === 'dusk' ? 1 : tod === 'overcast' ? 0.72 : tod === 'morning' ? 0.5 : tod === 'golden' ? 0.32 : 0, sun = tod === 'midday' ? 1 : tod === 'golden' ? 0.45 : tod === 'morning' ? 0.5 : 0.06;
    const { pack, clips, people } = this, id = (n: string): number => pack.parts.indexOf(n), S = pack.shapes.length;
    const outfit = (n: string): number => pack.outfits.findIndex((o) => o.name === n);
    people.forEach((p, i) => {
      const r = mulberry32(Math.floor(p.seed * 1e9) ^ (i * 7919)), g = mulberry32(p.group * 104729 + 17), on = new Set<string>(['head', 'eyes', 'mouth', 'skin', 'hands', 'shoes', 'socks']);
      for (let k = 0; k < 4; k++) r();
      const kin = g(), chance = (v: number): boolean => r() < v, any = <T>(l: readonly T[]): T => pickOf(r, l);
      // relatives share a complexion, more or less
      const folk = kin < 0.6 ? 'fair' : kin < 0.68 ? 'tan' : kin < 0.86 ? 'brown' : kin < 0.9 ? 'deep' : 'east', skin = any(SKIN[folk]);
      const face = p.old ? 3 : folk === 'east' ? (p.child || chance(0.5) ? 4 : 5) : folk === 'deep' ? (chance(0.5) ? 6 : 7) : folk === 'brown' ? any(p.child ? [0, 6] : [0, 2, 5, 6]) : p.child ? 0 : p.shape === MEN.mid || p.shape === WOMEN.mid ? 2 : any([0, 1, 2]);
      const hair = p.old ? any(HAIR.grey) : folk === 'fair' ? (chance(p.child ? 0.5 : 0.36) ? any(HAIR.light) : any(HAIR.brown)) : folk === 'tan' ? any(HAIR.brown) : any(HAIR.dark);
      const fan = chance(0.24) ? FANS[Math.floor(g() * FANS.length)] : null, chilly = chance(cold);
      let which: string, pattern = 0, top: string = fan ? fan[0] : chilly ? any(DEEP) : any(TOPS), second: string = fan ? fan[1] : any(['#f0ece2', '#d8cdb8', '#2c3444', '#8f3b34', '#5e7288']);
      if (p.woman) {
        which = p.child ? 'womanTee' : chilly || chance(0.4) ? 'womanShirt' : 'womanTee';
        const k = r(); pattern = fan ? (k < 0.3 ? 6 : 0) : k < 0.24 ? 1 : k < 0.44 ? 5 : k < 0.52 ? 2 : 0;
        on.add('top');
      } else {
        which = chilly && chance(0.75) ? 'manJacket' : p.child ? (chilly ? 'manShirt' : 'manTee') : chance(p.old ? 0.2 : 0.55) ? 'manTee' : 'manShirt';
        if (which === 'manShirt') { const long = chilly || chance(0.3); on.add(long ? 'top2' : 'top'); const k = r(); pattern = long ? (k < 0.3 ? 1 : fan || k < 0.45 ? 6 : 0) : k < 0.24 ? 3 : k < 0.42 ? 2 : k < 0.62 ? 4 : 0; } else if (which === 'manTee') { on.add('top'); const k = r(); pattern = k < 0.2 ? 1 : k < (fan ? 0.7 : 0.34) ? 6 : 0; } else { on.add('jacket'); on.add('top'); second = any(PALE); if (chance(0.3)) second = any(TOPS); }
      }
      if (pattern === 2 || pattern === 3) { second = any(['#23314a', '#7c2f2b', '#2f4a3a', '#3b3d42', '#4d6b86']); if (chance(0.6)) top = any(PALE); }
      if (pattern === 5) { top = any(['#22304a', '#e9e2d3', '#7b3440', '#40604f', '#d9a48f', '#30575f']); second = any(['#e8ddc8', '#d8744f', '#6f8fa8']); }
      p.outfit = outfit(which);
      // trousers, shorts, skirts
      const ground = p.posture === 'knees' || p.posture === 'cross' || p.posture === 'back' || p.posture === 'step', bare = chance((p.child ? 0.75 : p.woman ? 0.5 : 0.55) * (1 - cold) * (0.35 + 0.65 * sun));
      let bottom: string = chance(0.58) ? any(DENIM) : any(CHINO);
      if (bare && !p.old) { on.add('legs'); if (p.woman && !ground && !p.child && p.posture !== 'chair' && p.posture !== 'lounge' && chance(0.55)) { on.add('skirt'); bottom = any(['#2b3a52', '#c9b28a', '#7d3a3a', '#4e6a5c', '#dcd2bd', '#33363c']); } else { on.add(p.woman ? 'shorts' : 'bottom'); bottom = any(CHINO); if (chance(0.4)) bottom = any(DENIM); } } else { on.add('bottom'); on.add('bottomLow'); }
      // heads: hair, then what is on it
      const style = r(); let cut = 0;
      const bald = !p.woman && !p.child && (p.old ? style < 0.3 : style < 0.12);
      if (!bald) on.add(p.woman ? (p.old ? (style < 0.3 ? 'hairA' : 'hairC') : style < 0.32 ? 'hairA' : style < 0.66 ? 'hairB' : 'hairC') : style < 0.42 ? 'hairA' : style < 0.72 ? 'hairB' : 'hairC');
      const h = r(); let hat: string = any(PALE);
      if (h < sun * (p.old ? 0.75 : 0.42)) on.add('sun'); else if (h < sun * 0.42 + (p.woman ? 0.05 : 0.2)) { on.add('cap'); hat = fan ? fan[chance(0.7) ? 0 : 1] : any([...DEEP, ...PALE]); } else if (chance(cold * 0.5)) { on.add('beanie'); hat = fan ? fan[0] : any([...DEEP, '#b5532f', '#c9a13b', '#d8d2c4']); }
      if (on.has('sun') || on.has('cap') || on.has('beanie')) { const c = pack.shapes[p.shape].crown; cut = c[1] + 0.045; }
      if (!p.child && chance(sun * 0.3)) on.add('glasses');
      if (!p.child && chance(cold * 0.45) || (fan && chance(0.25))) on.add('scarf');
      const sits = p.posture === 'chair' || p.posture === 'lounge';
      if (sits && chance(cold * (p.old ? 0.75 : 0.35))) on.add('lap');
      // what they get up to between balls: eight things to choose from
      const act: Action[] = ['calm', 'rest', 'calm', 'rest', 'calm', 'point'], still = p.posture === 'carry' || p.posture === 'ride', hand = r();
      if (still) act.splice(0, act.length, 'calm', 'calm', 'rest', 'calm', 'calm', 'calm', 'rest', 'calm');
      else {
        if (p.neighbour) act.push('talk', 'talk'); else if (!p.child) act.push('phone', 'rest');
        if (p.child && hand < 0.3) { on.add('flag'); act[0] = act[1] = act[2] = act[3] = 'hold'; } else if (p.child ? hand < 0.55 : hand < 0.06 * (0.3 + sun)) { on.add('cone'); act[0] = act[2] = act[4] = 'drink'; act[1] = 'hold'; } else if (!p.child && hand < 0.5) { on.add('cup'); act[0] = act[4] = 'drink'; act[1] = act[3] = 'hold'; } else if (!p.old && hand < 0.75) { act[2] = 'phone'; }
      }
      on.add('phone');
      let lo = 0, hi = 0;
      for (const n of on) { const b = id(n); if (b < 14) lo += 2 ** b; else hi += 2 ** (b - 14); }

      // from afar there are two cuts of everything
      let farLo = 0, farHi = 0;
      const mini = new Set<string>(['head', 'skin', 'hands', 'shoes', which === 'manTee' || which === 'womanTee' ? 'top' : 'top2']);
      for (const n of ['legs', 'bottom', 'bottomLow', 'shorts', 'skirt', 'cap', 'sun', 'beanie', 'scarf', 'flag', 'lap']) if (on.has(n)) mini.add(n);
      if (on.has('hairB') && p.woman) mini.add('hairB'); else if (!bald) mini.add('hairA');
      for (const n of mini) { const b = id(n); if (b < 14) farLo += 2 ** b; else farHi += 2 ** (b - 14); }
      this.put(i, ROW.mini, farLo, farHi, 0, 0);

      const local = pack.outfits[p.outfit].shapes.indexOf(p.shape), pi = POSTURES.indexOf(p.posture), A = (a: Action): number => ACTIONS.indexOf(a), loop = p.posture === 'ride' || p.posture === 'carry' ? 0 : r();
      this.put(i, ROW.place, p.x, p.y, p.z, p.yaw); this.put(i, ROW.body, p.shear, p.scale, local, p.side); this.put(i, ROW.wear, lo, hi, face, folk === 'fair' ? any([1, 2, 3, 4, 5, 0]) : folk === 'tan' ? any([0, 3, 4]) : 0);
      this.paint(i, ROW.top, top, pattern, 0.92); this.paint(i, ROW.bottom, bottom, 0, 0.95); this.paint(i, ROW.hair, hair, bald ? 0 : pack.shapes[p.shape].crown[1]); this.paint(i, ROW.skin, skin, p.woman || p.child ? 0 : chance(0.42) ? 0.45 + r() * 0.55 : chance(0.5) ? 0.22 : 0);
      this.paint(i, ROW.shoes, any(['#e6e3dc', '#2a2c30', '#6b4a30', '#3d4a5a', '#8a7a62', '#b9b3a8']), 0); this.paint(i, ROW.hat, hat, 0);
      const wool = fan ? fan[0] : any(['#7c2f2b', '#2f4a3a', '#26364f', '#b08a4a', '#6d6f73', '#8a4a3a']); this.paint(i, ROW.accent, on.has('cup') && !on.has('scarf') && !on.has('lap') ? any(['#e9e4d8', '#2f5a4a', '#b5532f', '#3d5a78', '#d9d2c2']) : wool, chance(0.6) || on.has('lap') ? 1 : 0); this.paint(i, ROW.second, second, pack.shapes[p.shape].height);
      this.put(i, ROW.pose, pi, p.shape, r(), p.seed);
      this.put(i, ROW.acts, A(act[0]) + 32 * A(act[1]), A(act[2]) + 32 * A(act[3]), A(act[4]) + 32 * A(act[5]), A(act[6]) + 32 * A(act[7]));
      const twist = p.posture === 'stand' || p.posture === 'folded' ? 0.32 : p.posture === 'chair' ? 0.1 : p.posture === 'lounge' ? 0.12 : p.posture === 'ride' ? 0.1 : 0.03;
      this.put(i, ROW.stand, clips.stand[(pi * S + p.shape) * 2], clips.stand[(pi * S + p.shape) * 2 + 1], twist, p.bound);
      const w = p.walk;
      if (w) {
        const pace = (w.run ? clips.run : clips.walk)[p.shape] * p.scale; let v = w.run ? 2.4 : 1.12; if (p.child && w.run) v = Math.min(3, pace * 0.95);
        this.put(i, ROW.walk, w.a, w.len, w.out, v); this.data[(i * ROW.width + ROW.pose) * 4 + 2] = w.phase;
        const strideOf = (w.run ? clips.run : clips.walk)[p.shape] / (w.run ? 21 / 14 : 1);
        this.put(i, ROW.more, loopOf(w.run ? 'run' : 'walk'), strideOf * p.scale, cut, w.wait);
      } else {
        this.put(i, ROW.walk, 0, 0, 0, 0);
        const kind = on.has('flag') ? 'flag' : cut > 0 && !on.has('beanie') && chance(0.36) ? 'hat' : p.neighbour && loop < 0.12 ? 'hug' : loop < 0.24 ? 'wave' : loop < 0.38 ? 'fist' : loop < 0.54 ? 'fists' : loop < 0.78 ? 'applaud' : 'armsUp';
        this.put(i, ROW.more, loopOf(p.old && kind === 'armsUp' ? 'wave' : kind), 1, cut, 0);
      }
    });
    // a child on somebody's shoulders goes where they go
    people.forEach((p, i) => {
      if (p.posture !== 'ride') return;
      const dad = people[i - 1], J = pack.shapes[dad.shape].joints, y = J[3 * 3 + 1] * dad.scale + 0.0, back = -0.045;
      this.put(i, ROW.place, dad.x + Math.sin(dad.yaw) * back, dad.y + y, dad.z + Math.cos(dad.yaw) * back, dad.yaw);
    });
    this.texture.needsUpdate = true;
  }
}
