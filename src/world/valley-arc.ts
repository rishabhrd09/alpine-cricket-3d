// Culling for things that surround the ground. A mesh that goes all the way round is laid out in order of compass
// bearing with its index list written twice, so whatever arc a camera can see is one unbroken stretch of the buffer:
// one draw call, no matter how wide the view. The arc is worked out for the camera that is actually drawing, because the
// lake looks at the same mountains through cameras of its own.
import * as THREE from 'three';

const TAU = Math.PI * 2;
const _m = new THREE.Matrix4();

export class ArcView {
  readonly sectors: number;
  /** lowest and highest bearing offset, distance and height met in each sector */
  private readonly box: Float32Array;
  /** corner points of each sector's hull */
  private readonly hull: Float32Array;
  /** first index of each sector; the last entry is the length of one full turn */
  readonly start: Uint32Array;
  private readonly seen: Uint8Array;

  constructor(sectors: number) {
    this.sectors = sectors;
    this.box = new Float32Array(sectors * 6);
    this.hull = new Float32Array(sectors * 24);
    this.start = new Uint32Array(sectors + 1);
    this.seen = new Uint8Array(sectors);
    for (let i = 0; i < sectors; i++) this.box.set([1e9, -1e9, 1e9, -1e9, 1e9, -1e9], i * 6);
  }

  sectorOf(x: number, z: number): number {
    return Math.floor((((Math.atan2(z, x) / TAU) + 1) % 1) * this.sectors) % this.sectors;
  }

  /** Counts a point (with room round it) into a sector's bounds. */
  grow(sector: number, x: number, y0: number, y1: number, z: number, pad = 0): void {
    const r = Math.hypot(x, z), mid = ((sector + 0.5) / this.sectors) * TAU, b = this.box, o = sector * 6;
    let a = Math.atan2(z, x) - mid;
    a -= Math.round(a / TAU) * TAU;
    const e = pad / Math.max(r, 1);
    if (a - e < b[o]) b[o] = a - e;
    if (a + e > b[o + 1]) b[o + 1] = a + e;
    if (r - pad < b[o + 2]) b[o + 2] = r - pad;
    if (r + pad > b[o + 3]) b[o + 3] = r + pad;
    if (y0 < b[o + 4]) b[o + 4] = y0;
    if (y1 > b[o + 5]) b[o + 5] = y1;
  }

  /** Turns the bounds into hulls once every point is in. */
  close(): void {
    for (let i = 0; i < this.sectors; i++) {
      const o = i * 6, b = this.box, mid = ((i + 0.5) / this.sectors) * TAU;
      if (b[o] > b[o + 1]) continue;
      const bulge = 1 / Math.cos(Math.min(1.2, (b[o + 1] - b[o]) / 2));
      let q = i * 24;
      for (const a of [b[o], b[o + 1]]) for (const r of [Math.max(0, b[o + 2]), b[o + 3] * bulge]) for (const y of [b[o + 4], b[o + 5]]) {
        this.hull[q++] = Math.cos(mid + a) * r; this.hull[q++] = y; this.hull[q++] = Math.sin(mid + a) * r;
      }
    }
  }

  /** Points the geometry's draw range at what this camera sees. Only the sides of the view count: a mirrored eye looks up where the real one looks down. */
  aim(g: THREE.BufferGeometry, camera: THREE.Camera): void {
    const e = _m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements, { sectors: n, hull, box, seen, start } = this;
    let any = 0;
    for (let i = 0; i < n; i++) {
      seen[i] = 0;
      if (box[i * 6] > box[i * 6 + 1]) continue;
      let left = 0, right = 0, back = 0;
      for (let q = i * 24, k = 0; k < 8; k++, q += 3) {
        const x = hull[q], y = hull[q + 1], z = hull[q + 2];
        const cx = e[0] * x + e[4] * y + e[8] * z + e[12], cw = e[3] * x + e[7] * y + e[11] * z + e[15];
        if (cx < -cw) left++;
        if (cx > cw) right++;
        if (cw < 0) back++;
      }
      if (left < 8 && right < 8 && back < 8) { seen[i] = 1; any++; }
    }
    if (any === 0) { g.setDrawRange(0, 0); return; }
    if (any === n) { g.setDrawRange(0, start[n]); return; }
    // the shortest arc that holds every visible sector: everything but the longest run of hidden ones
    let gap = 0, gapEnd = 0, run = 0;
    for (let k = 0; k < n * 2; k++) {
      if (seen[k % n]) run = 0;
      else if (++run > gap && run < n) { gap = run; gapEnd = (k % n) + 1; }
    }
    const first = gapEnd % n, last = first + n - gap;
    g.setDrawRange(start[first], (last > n ? start[n] + start[last - n] : start[last]) - start[first]);
  }

  /** Makes a mesh aim itself just before each draw. */
  attach(mesh: THREE.Mesh, before?: (camera: THREE.Camera) => void): void {
    mesh.frustumCulled = false;
    mesh.onBeforeRender = (_r, _s, camera, geometry) => { before?.(camera); this.aim(geometry, camera); };
  }
}

/** Joins index lists sector by sector and writes the whole turn twice. */
export function doubledIndex(parts: readonly Uint32Array[], view: ArcView): THREE.BufferAttribute {
  const total = parts.reduce((n, p) => n + p.length, 0), out = new Uint32Array(total * 2);
  let at = 0;
  parts.forEach((p, i) => { view.start[i] = at; out.set(p, at); out.set(p, at + total); at += p.length; });
  view.start[parts.length] = total;
  return new THREE.BufferAttribute(out, 1);
}
