// Where spectators can be. Positions come from the same height function as the turf mesh, in groups of a few friends with
// gaps between them; nobody sits behind the bowler's arm.
import { DEG, mulberry32 } from '../core/math.ts';
import { AISLES } from './stadium-boundary.ts';
import { BANK_REACH, STAND, TERRACES, bankPoint, bankShare, behindScreen, facePitch, fromPavilion, groundHeight, pathOffset, terraceAt, terraceHeight, toPavilion } from './stadium-bank.ts';

export type SeatKind = 'bank' | 'chair' | 'bench' | 'terrace' | 'verandah' | 'stand';
/** A place to sit. `y` is the surface under the sitter (turf, step or slat); for a `chair` it is the ground the chair stands on. */
export interface Seat { x: number; y: number; z: number; /** facing the pitch */ yaw: number; kind: SeatKind }

/** How well liked a stretch of bank is, 0..1: the lake side and the slopes either side of the pavilion fill first. */
function liking(deg: number): number {
  const near = (c: number, w: number): number => Math.exp(-(((((deg - c + 540) % 360) - 180) / w) ** 2));
  return Math.min(1, 0.4 + 0.45 * near(75, 40) + 0.35 * near(312, 24) + 0.3 * near(130, 22) + 0.2 * near(250, 30));
}

/**
 * All seats, about six hundred. `fixed` are those that come with the buildings and benches; of these only some are
 * offered, in runs. The list is in random order by group, so its first N are a fair sample of the whole ground.
 */
export function findSeats(fixed: readonly (readonly Seat[])[], avoid: (x: number, z: number) => boolean): Seat[] {
  const rnd = mulberry32(0x5ea7), groups: Seat[][] = [];
  let group: Seat[] = [];
  const close = (): void => { if (group.length) groups.push(group); group = []; };
  const size = (): number => { const r = rnd(); return r < 0.12 ? 1 : r < 0.45 ? 2 : r < 0.66 ? 3 : r < 0.86 ? 4 : 5 + Math.floor(rnd() * 2); };

  // rows along the grass slope
  for (let row = 0; row < 6; row++) {
    const f0 = 2.75 + row * 0.98;
    let a = rnd() * 2 * DEG;
    while (a < 360 * DEG) {
      const n = size(), like = liking(a / DEG), f = f0 + (rnd() - 0.5) * 0.35;
      for (let i = 0; i < n; i++) {
        const [x, z] = bankPoint(a, f + (rnd() - 0.5) * 0.22), deg = a / DEG;
        a += (0.62 + rnd() * 0.24) / Math.hypot(67 * Math.sin(a), 51 * Math.cos(a));
        const off = ((deg - STAND.deg + 540) % 360) - 180;
        if (Math.abs(off) < 11.5 || terraceAt(a) || behindScreen(z, 7.6) || Math.abs(pathOffset(x, z)) < 3.4 || bankShare(x, z, f) < 0.72 || avoid(x, z)) { close(); continue; }
        group.push({ x, y: groundHeight(x, z), z, yaw: facePitch(x, z) + (rnd() - 0.5) * 0.22, kind: 'bank' });
      }
      close();
      a += (0.7 + (rnd() * 9) / (0.25 + like * like * 2.4)) / 58;
    }
  }
  // sleepers of the terraces, feet on the grass below; people climb by the aisles
  for (const t of TERRACES) for (let k = 0; k < t.steps; k++) {
    let a = t.a0 + 1.2 * DEG;
    while (a < t.a1 - 1 * DEG) {
      const n = size();
      for (let i = 0; i < n && a < t.a1 - 1 * DEG; i++) {
        const f = t.f0 + k * t.tread + 0.17, [x, z] = bankPoint(a, f), s = (a - t.a0) / (t.a1 - t.a0);
        a += (0.58 + rnd() * 0.14) / Math.hypot(67 * Math.sin(a), 51 * Math.cos(a));
        if (AISLES.some((e) => Math.abs(s - e) < 0.034)) { close(); continue; }
        group.push({ x, y: terraceHeight(t, f), z, yaw: facePitch(x, z) + (rnd() - 0.5) * 0.14, kind: 'terrace' });
      }
      close();
      a += (0.7 + rnd() * rnd() * 3.6) / 55;
    }
  }
  // folding chairs on the pavilion lawn, in loose arcs behind the fence
  for (let row = 0; row < 3; row++) for (const s of [-1, 1]) {
    let lz = s * (2.9 + rnd());
    while (Math.abs(lz) < 18) {
      const n = size();
      for (let i = 0; i < n; i++) {
        const lx = 22.6 - row * 1.35 - Math.abs(lz) * 0.05 + (rnd() - 0.5) * 0.3, [x, z] = fromPavilion(lx, lz);
        lz += s * (0.78 + rnd() * 0.22);
        if (toPavilion(x, z)[0] < 9.5 || avoid(x, z) || groundOut(x, z)) { close(); continue; }
        group.push({ x, y: groundHeight(x, z), z, yaw: facePitch(x, z) + (rnd() - 0.5) * 0.18, kind: 'chair' });
      }
      close();
      lz += s * (0.9 + rnd() * 2.6);
    }
  }
  // benches, verandah and stand: runs of neighbours with places left between them
  for (const list of fixed) {
    let run = size(), gap = 0;
    list.forEach((seat, i) => {
      const apart = i > 0 && Math.hypot(seat.x - list[i - 1].x, seat.z - list[i - 1].z, seat.y - list[i - 1].y) > 1;
      if (apart) { close(); gap = 0; run = size(); }
      if (gap > 0) { gap--; return; }
      group.push(seat);
      if (--run <= 0) { close(); run = size(); gap = seat.kind === 'bench' ? (rnd() < 0.35 ? 1 : 0) : 1 + Math.floor(rnd() * 2.4); }
    });
    close();
  }
  for (let i = groups.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [groups[i], groups[j]] = [groups[j], groups[i]]; }
  return groups.flat();
}

/** True for lawn positions too close to the fence or beyond the bank. */
function groundOut(x: number, z: number): boolean {
  const [px, pz] = [x - 10.06, z], k = Math.hypot(px / 67.3, pz / 51.3), out = Math.hypot(px, pz) * (1 - 1 / k);
  return out < 1.7 || out > BANK_REACH;
}
