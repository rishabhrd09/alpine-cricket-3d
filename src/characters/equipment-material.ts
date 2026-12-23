// One way of shading for all the hard things in the game: colour, relief and gloss worked out from the place on the
// object, so wood grain and stitching stay sharp however close the replay camera goes.
import * as THREE from 'three';
import { inject, patchMaterial } from '../core/shading.ts';
import { DETAIL_GLSL, detailUniform } from '../world/detail.ts';

type Uniforms = Record<string, { value: unknown }>;

/**
 * `surface` is GLSL that defines `void eqSurface( inout vec3 col, inout vec3 n, inout float rough, inout float metal,
 * inout vec3 glow )`. It may read vP and vN (place and normal on the object), vKind (the part) and eqBump().
 */
export function surfaceMaterial(key: string, uniforms: Uniforms, surface: string): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.5 });
  m.name = key;
  patchMaterial(m, key, (s) => {
    Object.assign(s.uniforms, uniforms, { uDetail: detailUniform });
    s.vertexShader = inject(s.vertexShader, '#include <common>', 'attribute float aKind;\nvarying vec3 vP, vN;\nflat varying float vKind;');
    s.vertexShader = inject(s.vertexShader, '#include <begin_vertex>', 'vP = position; vN = normal; vKind = aKind;');
    s.fragmentShader = inject(s.fragmentShader, '#include <common>', /* glsl */`
${DETAIL_GLSL}
varying vec3 vP, vN;
flat varying float vKind;
uniform mat3 normalMatrix;
vec3 eqN, eqGlow;
float eqRough, eqMetal;
float eqStep( float a, float b, float v ) { float t = clamp( ( v - a ) / ( b - a ), 0.0, 1.0 ); return t * t * ( 3.0 - 2.0 * t ); }
float eqLine( float d, float w ) { return exp( - d * d / ( w * w ) ); }
// relief from a height in metres
vec3 eqBump( vec3 n, float h ) {
	vec3 q0 = dFdx( vP ), q1 = dFdy( vP ), r0 = cross( q1, n ), r1 = cross( n, q0 );
	float d = dot( q0, r0 );
	return normalize( abs( d ) * n - sign( d ) * ( dFdx( h ) * r0 + dFdy( h ) * r1 ) );
}
${surface}`);
    s.fragmentShader = inject(s.fragmentShader, '#include <map_fragment>', 'eqN = normalize( vN ); eqGlow = vec3( 0.0 ); eqRough = 0.5; eqMetal = 0.0;\neqSurface( diffuseColor.rgb, eqN, eqRough, eqMetal, eqGlow );', 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <roughnessmap_fragment>', 'float roughnessFactor = eqRough;', 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <metalnessmap_fragment>', 'float metalnessFactor = eqMetal;', 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize( normalMatrix * eqN );\nvec3 nonPerturbedNormal = normal;', 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <normal_fragment_maps>', '', 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <emissivemap_fragment>', 'totalEmissiveRadiance += eqGlow;');
  });
  return m;
}

/** Collects rings of points into one smooth-shaded mesh, each part with its own kind. */
export class ShapeBuilder {
  private readonly p: number[] = [];
  private readonly k: number[] = [];
  private readonly ix: number[] = [];
  /** A tube through rings of equal length; `cap` closes the ends. */
  tube(rings: readonly (readonly [number, number, number])[][], kind: number, cap: 'none' | 'both' | 'first' | 'last' = 'none', wrap = true): this {
    const n = rings[0].length, v0 = this.p.length / 3, m = wrap ? n : n - 1;
    // rings may run either way round; one triangle in the middle tells which side is out
    const j0 = Math.floor((rings.length - 1) / 2), [a0, b0, c0] = [rings[j0][0], rings[j0][1], rings[j0 + 1][0]], u = [0, 1, 2].map((q) => c0[q] - a0[q]), v = [0, 1, 2].map((q) => b0[q] - a0[q]), out = [0, 1, 2].map((q) => a0[q] - rings[j0].reduce((t, r) => t + r[q], 0) / n);
    const inside = (u[1] * v[2] - u[2] * v[1]) * out[0] + (u[2] * v[0] - u[0] * v[2]) * out[1] + (u[0] * v[1] - u[1] * v[0]) * out[2] < 0;
    for (const r of rings) for (const q of r) { this.p.push(...q); this.k.push(kind); }
    for (let j = 0; j + 1 < rings.length; j++) for (let i = 0; i < m; i++) { const a = v0 + j * n + i, b = v0 + j * n + ((i + 1) % n), c = a + n, d = b + n; if (inside) this.ix.push(a, b, c, b, d, c); else this.ix.push(a, c, b, b, c, d); }
    const close = (r: readonly (readonly [number, number, number])[], flip: boolean): void => {
      const c = this.p.length / 3, mid = [0, 1, 2].map((q) => r.reduce((s, v) => s + v[q], 0) / n);
      this.p.push(...mid); this.k.push(kind);
      for (const q of r) { this.p.push(...q); this.k.push(kind); }
      for (let i = 0; i < n; i++) { const a = c + 1 + i, b = c + 1 + ((i + 1) % n); if (flip) this.ix.push(c, b, a); else this.ix.push(c, a, b); }
    };
    if (cap === 'both' || cap === 'first') close(rings[0], inside);
    if (cap === 'both' || cap === 'last') close(rings[rings.length - 1], !inside);
    return this;
  }
  build(name: string): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.name = name;
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('aKind', new THREE.Float32BufferAttribute(this.k, 1)); g.setIndex(this.ix);
    g.computeVertexNormals();
    return g;
  }
}

let art: THREE.CanvasTexture | null = null;
/** Labels, one ink per channel: red the accent colour, green black ink, blue the pale backing (or the ball's gilding). */
export function labelTexture(): THREE.CanvasTexture {
  if (art) return art;
  const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 512;
  const g = canvas.getContext('2d')!, font = '"Arial Narrow", "Helvetica Neue", Arial, sans-serif';
  g.fillStyle = '#000'; g.fillRect(0, 0, 1024, 512);
  g.globalCompositeOperation = 'source-over';
  const poly = (css: string, ...q: number[]): void => { g.fillStyle = css; g.beginPath(); g.moveTo(q[0], q[1]); for (let i = 2; i < q.length; i += 2) g.lineTo(q[i], q[i + 1]); g.closePath(); g.fill(); };
  // front of the bat, shoulders at the top: a pale panel, a slash of colour at each end, the name running down it
  const panel = (x0: number, w: number, name: string, size: number): void => {
    poly('#00f', x0, 26, x0 + w, 0, x0 + w, 486, x0, 512);
    poly('#f00', x0, 26, x0 + w, 0, x0 + w, 62, x0, 116); poly('#f00', x0, 452, x0 + w, 398, x0 + w, 486, x0, 512);
    poly('#0f0', x0, 124, x0 + w, 70, x0 + w, 77, x0, 131); poly('#0f0', x0, 437, x0 + w, 383, x0 + w, 390, x0, 444);
    g.save(); g.translate(x0 + w / 2, 257); g.rotate(Math.PI / 2); g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#0f0'; g.font = `italic 900 ${size}px ${font}`; g.fillText(name, 0, 4, 250); g.restore();
  };
  panel(0, 256, 'ALPINE', 104);
  panel(300, 168, 'RIDGE', 84);
  // three peaks over the name
  g.fillStyle = '#0f0';
  // gilding for the ball
  g.fillStyle = '#00f'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `800 58px ${font}`; g.fillText('ALPINE', 768, 88); g.font = `600 30px ${font}`; g.fillText('MATCH', 768, 136); g.font = `600 26px ${font}`; g.fillText('156 g', 768, 172);
  g.strokeStyle = '#00f'; g.lineWidth = 6; g.beginPath(); g.moveTo(716, 50); g.lineTo(744, 18); g.lineTo(758, 34); g.lineTo(778, 8); g.lineTo(818, 50); g.stroke();
  art = new THREE.CanvasTexture(canvas);
  art.name = 'equipment-labels'; art.colorSpace = THREE.NoColorSpace; art.anisotropy = 8; art.flipY = false;
  return art;
}
