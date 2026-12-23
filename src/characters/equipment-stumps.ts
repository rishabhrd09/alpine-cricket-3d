// Three stumps and two bails. Each stump's origin is at its foot and each bail's at its middle, so the game can knock
// them about as separate bodies. Both carry lamps that come on when the wicket is broken.
import * as THREE from 'three';
import { PITCH } from '../physics/cricket-ball.ts';
import { ShapeBuilder, labelTexture, surfaceMaterial } from './equipment-material.ts';

export interface StumpSet { readonly group: THREE.Group; readonly stumps: THREE.Object3D[]; readonly bails: THREE.Object3D[]; setGlow(on: boolean): void }

type P3 = [number, number, number];
const R = PITCH.stumpR, H = PITCH.stumpH, KIND = { ASH: 0, STEEL: 1, LAMP: 2, SPINDLE: 3 } as const;
let stump: THREE.BufferGeometry | null = null, bail: THREE.BufferGeometry | null = null;

function stumpGeometry(): THREE.BufferGeometry {
  if (stump) return stump;
  const n = 32, ring = (y: number, r: number): P3[] => Array.from({ length: n }, (_, i) => {
    const a = (-i / n) * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r;
    // a groove across the top for the bails to lie in
    return [x, y > H - 0.0065 ? y - 0.0042 * Math.exp(-((x / 0.0062) ** 4)) : y, z];
  });
  const b = new ShapeBuilder();
  b.tube([[-0.11, 0.0012], [-0.085, 0.006], [-0.03, 0.0105], [0.004, 0.0135], [0.014, 0.0145]].map(([y, r]) => ring(y, r)), KIND.STEEL, 'first');
  b.tube([[0.0135, 0.0150], [0.018, 0.0168], [0.026, R], [0.15, R], [0.35, R], [0.55, R], [H - 0.062, R], [H - 0.060, R * 0.955], [H - 0.057, R * 0.955]].map(([y, r]) => ring(y, r)), KIND.ASH);
  b.tube([[H - 0.057, R * 0.955], [H - 0.0555, R * 0.985], [H - 0.032, R * 0.985], [H - 0.0305, R * 0.955]].map(([y, r]) => ring(y, r)), KIND.LAMP);
  b.tube([[H - 0.0305, R * 0.955], [H - 0.029, R], [H - 0.008, R], [H - 0.0045, R * 0.975], [H - 0.0018, R * 0.90], [H - 0.0003, R * 0.74], [H, R * 0.5], [H, R * 0.2]].map(([y, r]) => ring(y, r)), KIND.ASH, 'last');
  return (stump = b.build('stump'));
}
function bailGeometry(): THREE.BufferGeometry {
  if (bail) return bail;
  const n = 20, ring = (z: number, r: number): P3[] => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [Math.cos(a) * r, Math.sin(a) * r, z]; }), rs = (q: number[][]): P3[][] => q.map(([z, r]) => ring(z, r)), b = new ShapeBuilder();
  // turned on a lathe: spigots at the ends, beads, and a waisted barrel round the lamp
  b.tube(rs([[-0.0548, 0.0022], [-0.054, 0.0036], [-0.050, 0.0042], [-0.036, 0.0042], [-0.0345, 0.0060], [-0.032, 0.0073], [-0.029, 0.0073], [-0.0272, 0.0058], [-0.0258, 0.0056], [-0.0240, 0.0070], [-0.0165, 0.0076], [-0.0150, 0.0070]]), KIND.SPINDLE, 'first');
  b.tube(rs([[-0.0150, 0.0070], [-0.0142, 0.0074], [0.0142, 0.0074], [0.0150, 0.0070]]), KIND.LAMP);
  b.tube(rs([[0.0150, 0.0070], [0.0165, 0.0076], [0.0240, 0.0070], [0.0258, 0.0056], [0.0272, 0.0058], [0.029, 0.0073], [0.032, 0.0073], [0.0345, 0.0060], [0.036, 0.0042], [0.050, 0.0042], [0.054, 0.0036], [0.0548, 0.0022]]), KIND.SPINDLE, 'last');
  return (bail = b.build('bail'));
}

const SURFACE = /* glsl */`
uniform float uGlow;
uniform sampler2D uLabel;
void eqSurface( inout vec3 col, inout vec3 n, inout float rough, inout float metal, inout vec3 glow ) {
	vec3 p = vP;
	float foot = length( fwidth( p ) ), a = atan( p.z, p.x );
	if ( vKind < 0.5 || vKind > 2.5 ) {
		// ash: open grain in long cathedral loops under varnish
		bool spindle = vKind > 2.5;
		float along = spindle ? p.z : p.y, side = spindle ? p.x : p.x + p.z * 0.4;
		float w = ( texture2D( uDetail, vec2( along * 0.8, side * 4.0 ) ).a - 0.5 ) * 0.016, g = fract( ( side + w ) / 0.0047 ), late = eqStep( 0.2, 0.85, g ) * ( 1.0 - eqStep( 0.9, 1.0, g ) );
		float fibre = texture2D( uDetail, vec2( side * 55.0, along * 3.0 ) ).b;
		col = mix( vec3( 0.66, 0.44, 0.20 ), vec3( 0.40, 0.215, 0.075 ), 0.6 * mix( late, 0.3, eqStep( 0.0012, 0.005, foot ) ) ) * ( 0.88 + 0.24 * fibre );
		rough = 0.24 + 0.14 * fibre; n = eqBump( n, fibre * 0.00003 );
		if ( ! spindle ) {
			// painted bands and the maker's name up the stump
			float e = max( foot, 0.0006 ), band = max( eqStep( 0.0055 + e, 0.0055 - e, abs( p.y - 0.560 ) ), eqStep( 0.0022 + e, 0.0022 - e, abs( p.y - 0.546 ) ) );
			col = mix( col, vec3( 0.018, 0.060, 0.040 ), band );
			vec2 uv = vec2( 0.5 - ( fract( a / 6.2832 * 2.0 + 0.5 ) - 0.5 ) * 0.055 / 0.030, ( 0.44 - p.y ) / 0.17 );
			if ( uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0 ) { float ink = texture2D( uLabel, vec2( 0.03 + uv.x * 0.19, 0.27 + uv.y * 0.46 ) ).g; col = mix( col, vec3( 0.018, 0.060, 0.040 ), ink * 0.9 ); }
			// mud at the foot
			float mud = eqStep( 0.055, 0.012, p.y + 0.02 * texture2D( uDetail, vec2( a, p.y * 9.0 ) ).a );
			col = mix( col, vec3( 0.20, 0.14, 0.08 ), mud * 0.7 ); rough = mix( rough, 0.9, mud );
		}
	} else if ( vKind < 1.5 ) { col = vec3( 0.50, 0.50, 0.51 ); metal = 1.0; rough = 0.42; }
	else {
		// frosted sleeve over a ring of lamps
		float cells = 0.62 + 0.38 * cos( ( vKind > 1.5 && abs( p.y ) < 0.02 ? atan( p.y, p.x ) : a ) * 8.0 );
		col = mix( vec3( 0.40, 0.42, 0.44 ), vec3( 0.10, 0.012, 0.008 ), uGlow ); rough = 0.34;
		glow = vec3( 7.5, 0.55, 0.16 ) * uGlow * ( 0.55 + 0.6 * cells );
	}
}`;

export function createStumpSet(): StumpSet {
  const group = new THREE.Group(), u = { uGlow: { value: 0 }, uLabel: { value: labelTexture() } }, material = surfaceMaterial('wicket', u, SURFACE), stumps: THREE.Object3D[] = [], bails: THREE.Object3D[] = [];
  const put = (g: THREE.BufferGeometry, y: number, z: number, list: THREE.Object3D[]): void => { const m = new THREE.Mesh(g, material); m.castShadow = m.receiveShadow = true; m.position.set(0, y, z); list.push(m); group.add(m); };
  for (const k of [-1, 0, 1]) put(stumpGeometry(), 0, k * PITCH.stumpGap, stumps);
  for (const k of [-0.5, 0.5]) put(bailGeometry(), PITCH.bailZ - 0.0128, k * PITCH.stumpGap, bails);
  group.name = 'stumps';
  return { group, stumps, bails, setGlow(on) { u.uGlow.value = on ? 1 : 0; } };
}
