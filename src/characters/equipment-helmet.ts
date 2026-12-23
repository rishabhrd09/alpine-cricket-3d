// What a batter sees of the helmet they are wearing: the underside of the peak above and the grille below, for a camera
// at the origin looking down -z. The eye is focused on the bowler, so everything this near is a soft shape: bars are
// ribbons that fade out to either side instead of hard wires.
import * as THREE from 'three';

type V3 = [number, number, number];
type Rgba = [number, number, number, number];

export function createHelmetView(): THREE.Object3D {
  const pos: number[] = [], nrm: number[] = [], rgba: number[] = [], ix: number[] = [];
  const v = (p: V3, n: V3, c: Rgba): number => { pos.push(...p); nrm.push(...n); rgba.push(...c); return pos.length / 3 - 1; };
  const strip = (rows: number[][]): void => { for (let j = 0; j + 1 < rows.length; j++) for (let i = 0; i + 1 < rows[j].length; i++) { const a = rows[j][i], b = rows[j][i + 1], c = rows[j + 1][i], d = rows[j + 1][i + 1]; ix.push(a, b, c, b, d, c); } };
  const smooth = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  // a bar through `path`, `w` across at its softest edge; lit from above like a rod
  const bar = (path: V3[], w: number, strength: number): void => {
    strip(path.map((p, i) => {
      const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)], t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...p), e = p.map((q) => q / l), s: V3 = [t[1] * e[2] - t[2] * e[1], t[2] * e[0] - t[0] * e[2], t[0] * e[1] - t[1] * e[0]], m = Math.hypot(...s) || 1, up = s[1] < 0 || (Math.abs(s[1]) < 0.2 * m && s[0] < 0) ? -1 : 1, fade = smooth(0, 0.05, i / (path.length - 1)) * smooth(1, 0.95, i / (path.length - 1));
      return [-1, -0.72, -0.44, -0.16, 0.16, 0.44, 0.72, 1].map((k) => {
        const q = (k * w * up) / m, round = Math.max(-0.95, Math.min(0.95, k / 0.75)), f = Math.sqrt(1 - round * round), shade = 0.055 + 0.30 * smooth(-0.1, 0.62, k) * smooth(1, 0.6, k);
        return v([p[0] + s[0] * q, p[1] + s[1] * q, p[2] + s[2] * q], [(s[0] / m) * round * up - e[0] * f, (s[1] / m) * round * up - e[1] * f, (s[2] / m) * round * up - e[2] * f], [shade, shade * 1.01, shade * 1.04, strength * (1 - smooth(0.34, 1, Math.abs(k))) * fade]);
      });
    }));
  };
  const arc = (y: number, drop: number, a0: number, a1: number, r: number): V3[] => Array.from({ length: 33 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / 32; return [Math.sin(a) * r * 0.86, y - drop * (1 - Math.cos(a)), 0.062 - Math.cos(a) * r] as V3; });
  bar(arc(-0.0375, 0.006, -1.45, 1.45, 0.186), 0.0058, 0.86);
  bar(arc(-0.0640, 0.004, -1.45, 1.45, 0.192), 0.0056, 0.84);
  bar(arc(-0.0900, 0, -1.45, 1.45, 0.192), 0.0056, 0.84);
  for (const a of [-0.62, 0.62]) bar([[-0.0375, 0.186], [-0.064, 0.192], [-0.09, 0.192], [-0.115, 0.188]].flatMap(([y, r], i, all) => (i ? [0.5, 1] : [1]).map((k) => { const p = all[Math.max(0, i - 1)], Y = p[0] + (y - p[0]) * k, Q = p[1] + (r - p[1]) * k; return [Math.sin(a) * Q * 0.86, Y, 0.062 - Math.cos(a) * Q] as V3; })), 0.0052, 0.8);
  // the peak, from its blurred lip back over the brow
  const cloth = (k: number): Rgba => [0.016 + 0.022 * (1 - k), 0.024 + 0.030 * (1 - k), 0.021 + 0.026 * (1 - k), smooth(0, 0.24, k)];
  strip([0, 0.08, 0.17, 0.26, 0.36, 0.6, 1].map((k) => Array.from({ length: 41 }, (_, i) => {
    const a = -1.55 + (3.1 * i) / 40, r = 0.176 - 0.105 * k, y = 0.0330 + 0.010 * Math.cos(a) + 0.030 * k - 0.028 * smooth(0.75, 1.5, Math.abs(a));
    return v([Math.sin(a) * r * 0.80, y, 0.052 - Math.cos(a) * r], [0, -1, 0], cloth(k));
  })));
  // ear guards at the edge of sight
  for (const s of [-1, 1]) strip([0, 0.12, 0.25, 0.4, 0.7, 1].map((k) => Array.from({ length: 13 }, (_, i) => { const y = 0.075 - 0.21 * (i / 12), z = -0.086 + 0.110 * k + 0.018 * Math.cos((i / 12 - 0.45) * 3); return v([s * (0.083 + 0.004 * k), y, z], [-s, 0, 0], [0.020, 0.028, 0.025, smooth(0, 0.4, k)]); })));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(rgba, 4)); g.setIndex(ix);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, depthWrite: false, depthTest: false, roughness: 0.55, side: THREE.DoubleSide }));
  // it is nearer than anything else in the world, so it goes over the finished picture
  m.renderOrder = 900; m.frustumCulled = false; m.castShadow = m.receiveShadow = false; m.name = 'helmet-view';
  return m;
}
