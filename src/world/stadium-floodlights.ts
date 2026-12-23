// Four slim floodlight masts. By day they are quiet galvanised poles; at dusk the lamp grids burn, and the damp lake air
// shows the beams leaving them. Beams and halos are drawn only while the lights are on.
import * as THREE from 'three';
import { ATMO_GLSL, fogUniforms, inject, patchMaterial } from '../core/shading.ts';
import { TAU } from '../core/math.ts';
import { GeoBuilder, shade, type P3, type RGB } from './geo.ts';
import { PAINT, type Kit } from './stadium-kit.ts';
import { FIELD, SITE, facing } from './site-plan.ts';
import { landHeight } from './terrain-height.ts';
import type { Blocker } from './types.ts';

const ROWS = 4, COLS = 6, STEP_Z = 0.96, STEP_Y = 0.9, TILT = 0.2, AIM = 0.36;

/** Lamp faces: a grid of diodes behind glass, blinding from the front and fading to the side. */
function lampMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: '#c9ced0', roughness: 0.22, metalness: 0 });
  m.name = 'flood-lamp';
  patchMaterial(m, 'flood-lamp', (sh) => {
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', 'varying vec2 vLamp;');
    sh.vertexShader = inject(sh.vertexShader, '#include <begin_vertex>', '  vLamp = uv;');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', `varying vec2 vLamp;\n${ATMO_GLSL}`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <color_fragment>', /* glsl */`
  vec2 lampG = vLamp * vec2( 7.0, 5.0 ), lampF = fwidth( lampG );
  float lampW = max( lampF.x, lampF.y ), lampD = length( fract( lampG ) - 0.5 );
  float diode = mix( 1.0 - smoothstep( 0.30 - lampW, 0.30 + lampW, lampD ), 0.36, clamp( lampW * 1.6 - 0.3, 0.0, 1.0 ) );
  diffuseColor.rgb *= mix( 0.30, 1.0, diode );`);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <emissivemap_fragment>', /* glsl */`
  float lampOn = pow( clamp( dot( normalize( vNormal ), normalize( vViewPosition ) ), 0.0, 1.0 ), 0.7 );
  // from close by the eye stops down until single lamps can be told apart
  float lampFar = mix( 0.16, 1.0, smoothstep( 22.0, 95.0, length( vViewPosition ) ) );
  totalEmissiveRadiance += vec3( 1.0, 0.965, 0.89 ) * acFlood * ( 1.2 + 16.0 * lampOn ) * ( 0.35 + 1.8 * diode ) * lampFar;`);
  });
  return m;
}

const BEAM_VERT = /* glsl */`
attribute vec3 aFrom;
attribute vec3 aDir;
varying vec3 vP; varying vec3 vFrom; varying vec3 vDir;
#include <fog_pars_vertex>
void main() {
  vP = position; vFrom = aFrom; vDir = aDir;
  vec4 mvPosition = viewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
/** Light scattered towards the eye from a beam with a soft round section: the integral along a line of sight has a closed form. */
const BEAM_FRAG = /* glsl */`
varying vec3 vP; varying vec3 vFrom; varying vec3 vDir;
uniform vec4 uBeam;     // radius at the lamps, spread, length, strength
#include <common>
#include <fog_pars_fragment>
void main() {
  vec3 rd = normalize( vP - cameraPosition ), D = normalize( vDir ), w0 = cameraPosition - vFrom;
  float b = dot( rd, D ), d = dot( rd, w0 ), e = dot( D, w0 ), den = max( 1.0 - b * b, 0.02 );
  float t = ( b * e - d ) / den, h = ( e - b * d ) / den;
  // a sight line that would pass the beam behind the eye only gets what lies in front
  float ahead = smoothstep( - 6.0, 6.0, t );
  t = max( t, 0.0 );
  float k = clamp( h, 0.0, uBeam.z ), r = uBeam.x + uBeam.y * k;
  float m = length( w0 + rd * t - D * clamp( dot( w0 + rd * t, D ), 0.0, uBeam.z ) );
  float along = pow( uBeam.x / r, 1.55 ) * smoothstep( - 1.5, 2.0, h ) * ( 1.0 - smoothstep( uBeam.z * 0.30, uBeam.z * 0.95, h ) );
  float a = uBeam.w * ahead * along * exp( - 2.6 * m * m / ( r * r ) ) / max( sqrt( den ), 0.38 );
  // drifting damp
  a *= 0.82 + 0.36 * acNoise( vP.xz * 0.11 + acTime * 0.05 );
  gl_FragColor = vec4( vec3( 0.80, 0.90, 1.0 ) * a * acFlood, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const HALO_VERT = /* glsl */`
attribute vec3 aFace;
attribute vec2 aCorner;
varying vec2 vQ; varying float vLit;
#include <common>
#include <fog_pars_vertex>
void main() {
  vec3 eye = cameraPosition - position;
  float d = length( eye );
  vLit = smoothstep( - 0.05, 0.85, dot( eye / d, aFace ) ) * mix( 0.3, 1.0, smoothstep( 22.0, 95.0, d ) );
  vQ = aCorner;
  vec4 mvPosition = viewMatrix * vec4( position + eye / d * 4.0, 1.0 );
  mvPosition.xy += aCorner * ( 6.0 + d * 0.075 );
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const HALO_FRAG = /* glsl */`
varying vec2 vQ; varying float vLit;
#include <common>
#include <fog_pars_fragment>
void main() {
  float r = length( vQ );
  if ( r > 1.0 ) discard;
  float edge = 1.0 - smoothstep( 0.55, 1.0, r );
  float g = 0.55 * exp( - r * r * 26.0 ) + 0.10 * exp( - r * 5.5 ) + 0.16 * exp( - abs( vQ.y ) * 60.0 ) * exp( - abs( vQ.x ) * 4.5 );
  gl_FragColor = vec4( mix( vec3( 1.0, 0.95, 0.86 ), vec3( 0.62, 0.78, 1.0 ), smoothstep( 0.05, 0.7, r ) ) * g * edge * vLit * acFlood * 1.5, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export interface Floodlights { group: THREE.Group; blockers: Blocker[]; show(flood: number): void; dispose(): void }

/** `kit` must hold nothing but the masts: at night the light comes from the lamp heads, so the masts may not cast shadows then. */
export function buildFloodlights(kit: Kit): Floodlights {
  const group = new THREE.Group(), blockers: Blocker[] = [], lamps = new GeoBuilder();
  group.name = 'floodlights';
  const from: number[] = [], dir: number[] = [], pos: number[] = [], idx: number[] = [], hPos: number[] = [], hFace: number[] = [], hCorner: number[] = [], hIdx: number[] = [];
  const R0 = 2.0, SPREAD = 0.24, LEN = 44, steel: RGB = PAINT.galv, H = SITE.mastHeight;

  for (const k of SITE.masts) {
    const y0 = landHeight(k.x, k.z), yaw = facing(FIELD.cx - k.x, FIELD.cz - k.z), top = y0 + H;
    const m = kit.of('metal');
    kit.push(k.x, y0, k.z, yaw);
    m.cyl(0, -0.6, 0.28, 0, 1.15, 1.08, 20, shade(PAINT.flag, 0.9));
    m.cyl(0, 0.28, 0.34, 0, 0.78, 0.78, 20, shade(steel, 0.8));
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; m.cyl(Math.cos(a) * 0.67, 0.34, 0.42, Math.sin(a) * 0.67, 0.035, 0.035, 6, shade(steel, 0.7)); }
    // tapered in three sleeved lengths
    const rad = (y: number): number => 0.44 - (y / H) * 0.25;
    for (const [a, b] of [[0.34, 13], [12.5, 26], [25.5, H - 1.4]] as const) m.cyl(0, a, b, 0, rad(a), rad(b), 18, steel, 'top');
    for (const y of [12.5, 25.5]) m.cyl(0, y - 0.05, y + 0.12, 0, rad(y) + 0.045, rad(y) + 0.045, 18, shade(steel, 0.88));
    m.box(-rad(1.2) + 0.02, 1.2, 0, 0.06, 0.8, 0.3, { color: shade(steel, 0.75), bevel: 0.01 });
    // rungs and a safety rail up the back
    for (let y = 3; y < H - 3; y += 0.42) m.box(-rad(y) - 0.05, y, 0, 0.12, 0.022, 0.34, { color: shade(steel, 0.8) });
    m.beam([-rad(2.6) - 0.13, 2.6, 0], [-rad(H - 3) - 0.13, H - 3, 0], 0.018, 6, shade(steel, 0.7));

    // the head leans forward over a narrow maintenance platform
    const lean = TILT, cy = H + 0.3, wZ = COLS * STEP_Z, hY = ROWS * STEP_Y;
    const P = (u: number, v: number, z: number): P3 => [u * Math.cos(lean) + v * Math.sin(lean) + 0.35, cy + v * Math.cos(lean) - u * Math.sin(lean), z];
    for (const z of [-wZ * 0.3, wZ * 0.3]) m.bar(P(0, -hY / 2 - 0.5, z), P(0, hY / 2 + 0.05, z), 0.14, 0.14, shade(steel, 0.9), [1, 0, 0]);
    for (let r = 0; r < ROWS; r++) { const v = (r - (ROWS - 1) / 2) * STEP_Y; m.bar(P(0.1, v, -wZ / 2), P(0.1, v, wZ / 2), 0.08, 0.1, shade(steel, 0.86)); }
    m.bar([0, H - 1.9, 0], P(-0.05, -hY / 2 - 0.4, 0), 0.26, 0.26, shade(steel, 0.9), [1, 0, 0]);
    m.bar([0, H - 1.5, 0], P(-0.05, 0.2, 0), 0.22, 0.22, shade(steel, 0.9), [1, 0, 0]);
    m.box(0.05, H - 2.0, 0, 0.9, 0.05, wZ * 0.9, { color: shade(steel, 0.7) });
    for (const x of [-0.38, 0.48]) for (const y of [H - 1.5, H - 1.0]) m.beam([x, y, -wZ * 0.44], [x, y, wZ * 0.44], 0.02, 6, shade(steel, 0.75));
    for (const x of [-0.38, 0.48]) for (let i = 0; i <= 4; i++) m.beam([x, H - 2, (i / 4 - 0.5) * wZ * 0.88], [x, H - 1, (i / 4 - 0.5) * wZ * 0.88], 0.018, 5, shade(steel, 0.75));

    lamps.push(k.x, y0, k.z, yaw);
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const [x, y, z] = P(0.3, (r - (ROWS - 1) / 2) * STEP_Y, (c - (COLS - 1) / 2) * STEP_Z), down = -0.5 - (ROWS - 1 - r) * 0.05, turn = (c - (COLS - 1) / 2) * -0.05;
      // housing with cooling fins behind, lens in front
      m.push(x, y, z, turn, 1, 0, down);
      m.box(0, 0, 0, 0.12, 0.66, 0.8, { color: PAINT.dark, bevel: 0.02 });
      for (let i = 0; i < 6; i++) m.box(-0.11, 0, -0.3 + i * 0.12, 0.12, 0.54, 0.018, { color: shade(PAINT.dark, 1.3), skip: ['px'] });
      m.box(0.13, 0.34, 0, 0.2, 0.02, 0.82, { color: PAINT.dark });
      m.pop();
      lamps.push(x, y, z, turn, 1, 0, down);
      lamps.quad([0.066, -0.29, 0.36], [0.066, -0.29, -0.36], [0.066, 0.29, -0.36], [0.066, 0.29, 0.36], [1, 1, 1], [1, 0, 0]);
      lamps.pop();
    }
    lamps.pop();
    kit.pop();
    blockers.push({ x: k.x, z: k.z, hx: 0.75, hz: 0.75, yaw, y0: -2, y1: H });

    // the beam: from the middle of the head to the ground a third of the way back from the square
    const hx = k.x + Math.cos(yaw) * 0.7, hz = k.z - Math.sin(yaw) * 0.7, hy = top + 0.3;
    const d = new THREE.Vector3(FIELD.cx + (k.x - FIELD.cx) * AIM - hx, -hy, FIELD.cz + (k.z - FIELD.cz) * AIM - hz).normalize();
    const s = new THREE.Vector3().crossVectors(d, new THREE.Vector3(0, 1, 0)).normalize(), u = new THREE.Vector3().crossVectors(s, d), N = 20, base = pos.length / 3;
    for (const [t, r] of [[-1.5, R0 * 1.5], [LEN, (R0 + SPREAD * LEN) * 1.55]] as const) for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU, c = Math.cos(a) * r, e = Math.sin(a) * r;
      pos.push(hx + d.x * t + s.x * c + u.x * e, hy + d.y * t + s.y * c + u.y * e, hz + d.z * t + s.z * c + u.z * e);
      from.push(hx, hy, hz); dir.push(d.x, d.y, d.z);
    }
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N, a = base + i, b = base + j;
      idx.push(a, b, b + N, a, b + N, a + N);
      if (i > 0 && i < N - 1) idx.push(base, base + i + 1, base + i, base + N, base + N + i, base + N + i + 1);
    }
    const o = hPos.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { hPos.push(hx, hy, hz); hFace.push(d.x, d.y, d.z); hCorner.push(a, b); }
    hIdx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }

  const lampMat = lampMaterial(), lampMesh = new THREE.Mesh(lamps.build('flood-lamps'), lampMat);
  lampMesh.name = 'flood-lamps';
  const make = (name: string, vert: string, frag: string, attrs: Record<string, [number[], number]>, index: number[], uniforms: Record<string, THREE.IUniform>, side: THREE.Side): THREE.Mesh => {
    const g = new THREE.BufferGeometry();
    for (const [n, [a, size]] of Object.entries(attrs)) g.setAttribute(n, new THREE.Float32BufferAttribute(a, size));
    g.setIndex(index);
    const m = new THREE.ShaderMaterial({
      name, vertexShader: vert, fragmentShader: frag, uniforms: { ...fogUniforms(), ...uniforms }, fog: true, side, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, defines: { AC_ADDITIVE: '' },
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.renderOrder = 20;
    return mesh;
  };
  const beams = make('flood-beams', BEAM_VERT, BEAM_FRAG, { position: [pos, 3], aFrom: [from, 3], aDir: [dir, 3] }, idx, { uBeam: { value: new THREE.Vector4(R0, SPREAD, LEN, 0.42) } }, THREE.BackSide);
  const halos = make('flood-halos', HALO_VERT, HALO_FRAG, { position: [hPos, 3], aFace: [hFace, 3], aCorner: [hCorner, 2] }, hIdx, {}, THREE.DoubleSide);
  halos.renderOrder = 21;
  group.add(lampMesh, beams, halos);
  const masts = kit.finish(group);
  return {
    group, blockers,
    show(flood) { beams.visible = halos.visible = flood > 0.01; for (const m of masts) m.castShadow = flood <= 0.01; },
    dispose() { for (const m of masts) m.geometry.dispose(); for (const m of [lampMesh, beams, halos]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } },
  };
}
