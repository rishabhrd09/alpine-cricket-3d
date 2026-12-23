// Mesh building for architecture and props: accumulates triangles in scene space (y up) with vertex colours, one builder
// per material, so a whole building ends up as a handful of draw calls. Boxes take a bevel: real edges are never
// perfectly sharp, and the thin highlight along them is most of the difference between "built" and "blocky".
import * as THREE from 'three';

export type P3 = readonly [number, number, number];
export type RGB = readonly [number, number, number];

/** sRGB hex to linear RGB, optionally scaled. */
export function rgb(hex: string, k = 1): RGB {
  const c = _c.set(hex);
  return [c.r * k, c.g * k, c.b * k];
}
const _c = new THREE.Color();
export const shade = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
export const mixRgb = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export interface BoxOpts { yaw?: number; pitch?: number; roll?: number; bevel?: number; color?: RGB; /** faces to leave out: 'px','nx','py','ny','pz','nz' */ skip?: readonly string[] }

export class GeoBuilder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  color: RGB = [1, 1, 1];
  private readonly stack: THREE.Matrix4[] = [];
  private m: THREE.Matrix4 | null = null;
  private flip = false;

  get triangles(): number { return this.pos.length / 9; }

  /** Places everything until the matching `pop` in a local frame. */
  push(x = 0, y = 0, z = 0, yaw = 0, scale: number | P3 = 1, pitch = 0, roll = 0): this {
    const s = typeof scale === 'number' ? _s.set(scale, scale, scale) : _s.set(scale[0], scale[1], scale[2]);
    const next = new THREE.Matrix4().compose(_v.set(x, y, z), _q.setFromEuler(_e.set(pitch, yaw, roll, 'YXZ')), s);
    if (this.m) next.premultiply(this.m);
    this.stack.push(next);
    this.m = next;
    this.flip = next.determinant() < 0;
    return this;
  }
  pop(): this {
    this.stack.pop();
    this.m = this.stack.length ? this.stack[this.stack.length - 1] : null;
    this.flip = this.m ? this.m.determinant() < 0 : false;
    return this;
  }

  private vert(p: P3, n: P3, c: RGB, u: number, v: number): void {
    if (this.m) {
      _v.set(p[0], p[1], p[2]).applyMatrix4(this.m);
      _n.set(n[0], n[1], n[2]).transformDirection(this.m);
      this.pos.push(_v.x, _v.y, _v.z);
      this.nor.push(_n.x, _n.y, _n.z);
    } else {
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(n[0], n[1], n[2]);
    }
    this.uv.push(u, v);
    this.col.push(c[0], c[1], c[2]);
  }

  /** Triangle with explicit normals (smooth surfaces). Counter-clockwise from outside. */
  triN(a: P3, b: P3, c: P3, na: P3, nb: P3, nc: P3, col: RGB = this.color, uv: readonly number[] = ZERO6): void {
    if (this.flip) { this.vert(a, na, col, uv[0], uv[1]); this.vert(c, nc, col, uv[4], uv[5]); this.vert(b, nb, col, uv[2], uv[3]); } else {
      this.vert(a, na, col, uv[0], uv[1]); this.vert(b, nb, col, uv[2], uv[3]); this.vert(c, nc, col, uv[4], uv[5]);
    }
  }
  tri(a: P3, b: P3, c: P3, col: RGB = this.color, uv: readonly number[] = ZERO6): void {
    const n = normal(a, b, c);
    this.triN(a, b, c, n, n, n, col, uv);
  }
  /** Flat quad a-b-c-d, counter-clockwise from outside; `hint` flips the winding to face a direction instead. */
  quad(a: P3, b: P3, c: P3, d: P3, col: RGB = this.color, hint?: P3, uv: readonly number[] = UNIT8): void {
    let n = normal(a, b, c);
    if (n[0] === 0 && n[1] === 0 && n[2] === 0) n = normal(a, c, d);
    if (hint && n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0) {
      const m: P3 = [-n[0], -n[1], -n[2]];
      this.triN(a, d, c, m, m, m, col, [uv[0], uv[1], uv[6], uv[7], uv[4], uv[5]]);
      this.triN(a, c, b, m, m, m, col, [uv[0], uv[1], uv[4], uv[5], uv[2], uv[3]]);
      return;
    }
    this.triN(a, b, c, n, n, n, col, [uv[0], uv[1], uv[2], uv[3], uv[4], uv[5]]);
    this.triN(a, c, d, n, n, n, col, [uv[0], uv[1], uv[4], uv[5], uv[6], uv[7]]);
  }

  /** Box by centre and full sizes. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, o: BoxOpts = {}): this {
    const col = o.color ?? this.color, b = Math.min(o.bevel ?? 0, sx / 2.01, sy / 2.01, sz / 2.01);
    this.push(cx, cy, cz, o.yaw ?? 0, 1, o.pitch ?? 0, o.roll ?? 0);
    const x = sx / 2, y = sy / 2, z = sz / 2;
    const skip = o.skip;
    const has = (f: string): boolean => !skip || !skip.includes(f);
    const q = (a: P3, bb: P3, c: P3, d: P3): void => this.quad(a, bb, c, d, col);
    if (b <= 0) {
      if (has('px')) q([x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z]);
      if (has('nx')) q([-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z]);
      if (has('py')) q([-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z]);
      if (has('ny')) q([-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]);
      if (has('pz')) q([-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]);
      if (has('nz')) q([x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z]);
    } else {
      const X = x - b, Y = y - b, Z = z - b;
      q([x, -Y, Z], [x, -Y, -Z], [x, Y, -Z], [x, Y, Z]);
      q([-x, -Y, -Z], [-x, -Y, Z], [-x, Y, Z], [-x, Y, -Z]);
      q([-X, y, Z], [X, y, Z], [X, y, -Z], [-X, y, -Z]);
      if (has('ny')) q([-X, -y, -Z], [X, -y, -Z], [X, -y, Z], [-X, -y, Z]);
      q([-X, -Y, z], [X, -Y, z], [X, Y, z], [-X, Y, z]);
      q([X, -Y, -z], [-X, -Y, -z], [-X, Y, -z], [X, Y, -z]);
      for (const s of [1, -1]) for (const t of [1, -1]) {
        const h1: P3 = [0, s, t], h2: P3 = [s, 0, t], h3: P3 = [s, t, 0];
        this.quad([-X, s * y, t * Z], [X, s * y, t * Z], [X, s * Y, t * z], [-X, s * Y, t * z], col, h1);
        this.quad([s * x, -Y, t * Z], [s * x, Y, t * Z], [s * X, Y, t * z], [s * X, -Y, t * z], col, h2);
        this.quad([s * x, t * Y, -Z], [s * x, t * Y, Z], [s * X, t * y, Z], [s * X, t * y, -Z], col, h3);
        for (const u of [1, -1]) {
          const a: P3 = [s * x, t * Y, u * Z], bb: P3 = [s * X, t * y, u * Z], c: P3 = [s * X, t * Y, u * z];
          if (s * t * u > 0) this.tri(a, bb, c, col); else this.tri(a, c, bb, col);
        }
      }
    }
    return this.pop();
  }

  /** Vertical cylinder or cone frustum from y0 to y1. */
  cyl(x: number, y0: number, y1: number, z: number, r0: number, r1 = r0, segs = 12, col: RGB = this.color, cap: 'both' | 'top' | 'none' = 'both'): this {
    const ny = (r0 - r1) / Math.max(1e-6, y1 - y0), nl = Math.hypot(1, ny);
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2, b = ((i + 1) / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = -Math.sin(a), cb = Math.cos(b), sb = -Math.sin(b);
      const na: P3 = [ca / nl, ny / nl, sa / nl], nb: P3 = [cb / nl, ny / nl, sb / nl];
      const p0: P3 = [x + ca * r0, y0, z + sa * r0], p1: P3 = [x + cb * r0, y0, z + sb * r0], p2: P3 = [x + cb * r1, y1, z + sb * r1], p3: P3 = [x + ca * r1, y1, z + sa * r1];
      const u0 = i / segs, u1 = (i + 1) / segs;
      this.triN(p0, p1, p2, na, nb, nb, col, [u0, 0, u1, 0, u1, 1]);
      if (r1 > 1e-5) this.triN(p0, p2, p3, na, nb, na, col, [u0, 0, u1, 1, u0, 1]);
      if (cap !== 'none' && r1 > 1e-5) this.tri([x, y1, z], p3, p2, col);
      if (cap === 'both' && r0 > 1e-5) this.tri([x, y0, z], p1, p0, col);
    }
    return this;
  }

  /** Round bar between two points. */
  beam(a: P3, b: P3, r: number, sides = 6, col: RGB = this.color, r2 = r): this { return this.tube([a, b], (t) => r + (r2 - r) * t, sides, col); }

  /** Rectangular bar between two points: w across, h deep (h along the most vertical side axis). */
  bar(a: P3, b: P3, w: number, h: number, col: RGB = this.color, up: P3 = [0, 1, 0]): this {
    const d = sub(b, a), L = len(d);
    if (L < 1e-6) return this;
    const t: P3 = [d[0] / L, d[1] / L, d[2] / L];
    let s = cross(t, up);
    if (len(s) < 1e-3) s = cross(t, [1, 0, 0]);
    s = norm(s);
    const u = cross(s, t);
    const c = (p: P3, i: number, j: number): P3 => [p[0] + s[0] * i * w / 2 + u[0] * j * h / 2, p[1] + s[1] * i * w / 2 + u[1] * j * h / 2, p[2] + s[2] * i * w / 2 + u[2] * j * h / 2];
    const f = (i0: number, j0: number, i1: number, j1: number, n: P3): void => this.quad(c(a, i0, j0), c(a, i1, j1), c(b, i1, j1), c(b, i0, j0), col, n);
    f(-1, 1, 1, 1, u); f(-1, -1, 1, -1, neg(u)); f(1, -1, 1, 1, s); f(-1, -1, -1, 1, neg(s));
    this.quad(c(a, -1, -1), c(a, 1, -1), c(a, 1, 1), c(a, -1, 1), col, neg(t));
    this.quad(c(b, -1, -1), c(b, 1, -1), c(b, 1, 1), c(b, -1, 1), col, t);
    return this;
  }

  /** Round tube along a polyline. */
  tube(pts: readonly P3[], radius: number | ((t: number) => number), sides = 8, col: RGB = this.color, closed = false): this {
    const n = pts.length, rings: { p: P3; n: P3 }[][] = [];
    const rad = typeof radius === 'number' ? () => radius : radius;
    let up: P3 = [0, 1, 0];
    for (let i = 0; i < n; i++) {
      const a = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)], b = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
      const t = norm(sub(b, a));
      let s = cross(up, t);
      if (len(s) < 1e-3) s = cross([1, 0, 0], t);
      if (len(s) < 1e-3) s = cross([0, 0, 1], t);
      s = norm(s);
      const w = cross(t, s);
      up = w;
      const r = rad(n > 1 ? i / (n - 1) : 0), ring = [];
      for (let k = 0; k < sides; k++) {
        const an = (k / sides) * Math.PI * 2, c = Math.cos(an), sn = Math.sin(an);
        const d: P3 = [s[0] * c + w[0] * sn, s[1] * c + w[1] * sn, s[2] * c + w[2] * sn];
        ring.push({ p: [pts[i][0] + d[0] * r, pts[i][1] + d[1] * r, pts[i][2] + d[2] * r] as P3, n: d });
      }
      rings.push(ring);
    }
    const m = closed ? n : n - 1;
    for (let i = 0; i < m; i++) {
      const A = rings[i], B = rings[(i + 1) % n], v0 = i / m, v1 = (i + 1) / m;
      for (let k = 0; k < sides; k++) {
        const k1 = (k + 1) % sides, u0 = k / sides, u1 = (k + 1) / sides;
        this.triN(A[k].p, A[k1].p, B[k1].p, A[k].n, A[k1].n, B[k1].n, col, [u0, v0, u1, v0, u1, v1]);
        this.triN(A[k].p, B[k1].p, B[k].p, A[k].n, B[k1].n, B[k].n, col, [u0, v0, u1, v1, u0, v1]);
      }
    }
    if (!closed) {
      for (let k = 1; k < sides - 1; k++) {
        this.tri(rings[0][0].p, rings[0][k + 1].p, rings[0][k].p, col);
        this.tri(rings[n - 1][0].p, rings[n - 1][k].p, rings[n - 1][k + 1].p, col);
      }
    }
    return this;
  }

  /** Surface of revolution about the vertical through (x, z): profile of [radius, y], bottom to top on the outside. */
  lathe(x: number, y: number, z: number, profile: readonly (readonly [number, number])[], segs = 20, col: RGB | ((i: number) => RGB) = this.color): this {
    const cOf = typeof col === 'function' ? col : () => col as RGB;
    for (let i = 0; i < profile.length - 1; i++) {
      const [r0, y0] = profile[i], [r1, y1] = profile[i + 1];
      const l = Math.hypot(r1 - r0, y1 - y0) || 1, nr = (y1 - y0) / l, ny = (r0 - r1) / l, c = cOf(i);
      for (let k = 0; k < segs; k++) {
        const a = (k / segs) * Math.PI * 2, b = ((k + 1) / segs) * Math.PI * 2;
        const ca = Math.cos(a), sa = -Math.sin(a), cb = Math.cos(b), sb = -Math.sin(b);
        const na: P3 = [ca * nr, ny, sa * nr], nb: P3 = [cb * nr, ny, sb * nr];
        const p0: P3 = [x + ca * r0, y + y0, z + sa * r0], p1: P3 = [x + cb * r0, y + y0, z + sb * r0], p2: P3 = [x + cb * r1, y + y1, z + sb * r1], p3: P3 = [x + ca * r1, y + y1, z + sa * r1];
        if (r0 > 1e-6) this.triN(p0, p1, p2, na, nb, nb, c);
        if (r1 > 1e-6) this.triN(p0, p2, p3, na, nb, na, c);
      }
    }
    return this;
  }

  sphere(x: number, y: number, z: number, rx: number, ry = rx, rz = rx, segs = 14, rows = 8, col: RGB = this.color): this {
    const pt = (i: number, k: number): { p: P3; n: P3 } => {
      const th = (i / rows) * Math.PI, ph = (k / segs) * Math.PI * 2;
      const nx = Math.sin(th) * Math.cos(ph), ny = -Math.cos(th), nz = -Math.sin(th) * Math.sin(ph);
      return { p: [x + nx * rx, y + ny * ry, z + nz * rz], n: norm([nx / rx, ny / ry, nz / rz]) };
    };
    for (let i = 0; i < rows; i++) for (let k = 0; k < segs; k++) {
      const a = pt(i, k), b = pt(i, k + 1), c = pt(i + 1, k + 1), d = pt(i + 1, k);
      if (i > 0) this.triN(a.p, b.p, c.p, a.n, b.n, c.n, col);
      if (i < rows - 1) this.triN(a.p, c.p, d.p, a.n, c.n, d.n, col);
    }
    return this;
  }

  /** Vertical prism over a convex plan polygon of [x, z] (counter-clockwise seen from above, i.e. from +y). */
  prism(poly: readonly (readonly [number, number])[], y0: number, y1: number, col: RGB = this.color, top: RGB | null = col): this {
    const n = poly.length;
    let area = 0;
    for (let i = 0; i < n; i++) { const a = poly[i], b = poly[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
    const P = area < 0 ? poly : [...poly].reverse();
    for (let i = 0; i < n; i++) {
      const a = P[i], b = P[(i + 1) % n];
      this.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], col);
    }
    if (top) for (let i = 1; i < n - 1; i++) this.tri([P[0][0], y1, P[0][1]], [P[i][0], y1, P[i][1]], [P[i + 1][0], y1, P[i + 1][1]], top);
    return this;
  }

  build(name = ''): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.name = name;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(packNormals(this.nor), 3, true));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }

  /** Mesh with shadows on, ready for the scene. */
  mesh(material: THREE.Material, name: string, shadow: 'both' | 'cast' | 'receive' | 'none' = 'both'): THREE.Mesh {
    const m = new THREE.Mesh(this.build(name), material);
    m.name = name;
    m.castShadow = shadow === 'both' || shadow === 'cast';
    m.receiveShadow = shadow === 'both' || shadow === 'receive';
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    return m;
  }
}

function packNormals(n: number[]): Int16Array {
  const out = new Int16Array(n.length);
  for (let i = 0; i < n.length; i++) out[i] = Math.round(Math.max(-1, Math.min(1, n[i])) * 32767);
  return out;
}
const ZERO6 = [0, 0, 0, 0, 0, 0] as const, UNIT8 = [0, 0, 1, 0, 1, 1, 0, 1] as const;
const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
export const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: P3): number => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: P3): P3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const neg = (a: P3): P3 => [-a[0], -a[1], -a[2]];
function normal(a: P3, b: P3, c: P3): P3 { return norm(cross(sub(b, a), sub(c, a))); }
