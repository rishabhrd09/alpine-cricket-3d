// A cricket bat in the frame the physics uses: origin at the hands, +y from grip to toe, +z out of the hitting face.
import * as THREE from 'three';
import { BAT } from '../physics/cricket-ball.ts';
import { ShapeBuilder, labelTexture, surfaceMaterial } from './equipment-material.ts';

type P3 = [number, number, number];
const TAU = Math.PI * 2, W = BAT.halfWidth, KIND = { WILLOW: 0, GRIP: 1, TAPE: 2, TWINE: 3 } as const;
const smooth = (a: number, b: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Outline of the blade across the bat at `y`: flat bowed face, thick edges, hollowed back rising to a spine. */
function section(y: number): P3[] {
  const top = BAT.bladeTop, toe = BAT.toe, u = (y - top) / (toe - top), end = toe - y;
  const w = Math.min(0.0185 + (W - 0.0185) * smooth(-0.004, 0.040, y - top) ** 0.8, W) * (end < 0.024 ? Math.sqrt(Math.max(0.02, 1 - 0.34 * (1 - end / 0.024) ** 2)) : 1);
  const swell = Math.exp(-(((y - BAT.sweet) / 0.17) ** 2)), low = smooth(0, 0.05, end), spine = -(0.0165 + 0.0175 * swell) * (0.55 + 0.45 * low), edge = -(0.0045 + 0.0115 * swell) * (0.6 + 0.4 * low);
  const front = BAT.face - 0.004 * (1 - smooth(0, 0.06, u)) - 0.004 * (1 - smooth(0, 0.012, end)), rim = front - 0.0028, r = 0.0032, o: P3[] = [];
  for (let i = 0; i <= 10; i++) { const x = -1 + (2 * i) / 10; o.push([x * (w - r), y, rim + (front - rim) * (1 - x * x)]); }
  o.push([w - r * 0.3, y, rim - r * 0.3], [w, y, rim - r]);
  o.push([w, y, (rim + edge) / 2], [w, y, edge + r], [w - r * 0.3, y, edge + r * 0.3]);
  for (let i = 0; i <= 12; i++) { const x = 1 - (2 * i) / 12, t = Math.abs(x); o.push([x * (w - r), y, edge + (spine - edge) * (1 - t) ** 1.45 * (1 - 0.12 * Math.exp(-((t / 0.10) ** 2)))]); }
  o.push([-w + r * 0.3, y, edge + r * 0.3], [-w, y, edge + r], [-w, y, (rim + edge) / 2], [-w, y, rim - r], [-w + r * 0.3, y, rim - r * 0.3]);
  return o;
}
const oval = (y: number, r: number, n = 24): P3[] => Array.from({ length: n }, (_, i) => { const a = (-i / n) * TAU; return [Math.cos(a) * r * 1.02, y, Math.sin(a) * r * 0.95 - 0.0005] as P3; });

let shape: THREE.BufferGeometry | null = null;
function batGeometry(): THREE.BufferGeometry {
  if (shape) return shape;
  const b = new ShapeBuilder(), ys: number[] = [];
  for (let i = 0; i <= 10; i++) ys.push(BAT.bladeTop - 0.004 + i * 0.0045);
  for (let y = BAT.bladeTop + 0.062; y < BAT.toe - 0.03; y += 0.025) ys.push(y);
  for (const e of [0.028, 0.020, 0.013, 0.007, 0.003, 0]) ys.push(BAT.toe - e);
  b.tube(ys.map((y) => section(y).reverse()), KIND.WILLOW, 'both');
  const T = BAT.handleTop, R = BAT.handleR;
  b.tube([[T, 0.4], [T - 0.0005, 0.8], [T + 0.002, 1.02], [T + 0.006, 1.09], [T + 0.013, 1.06], [T + 0.022, 1], ...Array.from({ length: 9 }, (_, i): [number, number] => [T + 0.045 + i * 0.027, 1 - 0.03 * Math.sin((i / 8) * Math.PI)]), [0.1385, 1.0], [0.140, 0.94]].map(([y, k]) => oval(y, R * k)), KIND.GRIP, 'first');
  b.tube([0.1385, 0.146, 0.1535].map((y) => oval(y, R * 0.955)), KIND.TAPE);
  b.tube([0.1530, 0.162, 0.174, 0.186].map((y) => oval(y, R * 0.925)), KIND.TWINE);
  return (shape = b.build('bat'));
}

const SURFACE = /* glsl */`
uniform vec3 uSticker, uGrip;
uniform float uSeed;
uniform sampler2D uLabel;
void eqSurface( inout vec3 col, inout vec3 n, inout float rough, inout float metal, inout vec3 glow ) {
	vec3 p = vP;
	float foot = length( fwidth( p ) );
	if ( vKind < 0.5 ) {
		// willow: straight growth rings running the length of the blade, fine fibres between them
		float bow = ( texture2D( uDetail, vec2( p.y * 0.9 + uSeed, p.x * 1.7 + uSeed * 3.1 ) ).a - 0.5 ) * 0.010, x = p.x + bow + p.z * 0.35 + uSeed * 0.02;
		float gap = mix( 0.0056, 0.0098, fract( uSeed * 7.3 ) ), g = fract( x / gap ), id = floor( x / gap );
		float late = eqStep( 0.25, 0.88, g ) * ( 1.0 - eqStep( 0.93, 1.0, g ) ), fibre = texture2D( uDetail, vec2( p.x * 46.0 + p.z * 30.0, p.y * 2.2 ) ).b, blot = texture2D( uDetail, vec2( p.x * 3.0, p.y * 1.1 ) + uSeed ).a;
		late = mix( late, 0.28, eqStep( 0.0015, 0.006, foot ) ) * ( 0.65 + 0.35 * sin( id * 12.9 + uSeed * 40.0 ) );
		col = mix( vec3( 0.715, 0.515, 0.262 ), vec3( 0.470, 0.270, 0.098 ), 0.62 * late );
		col *= ( 0.90 + 0.20 * fibre ) * ( 0.93 + 0.14 * blot );
		// a strip of darker heartwood down one side, as most bats have
		col *= mix( vec3( 1.0 ), vec3( 0.86, 0.76, 0.64 ), eqStep( 0.022, 0.034, ( fract( uSeed * 3.7 ) > 0.5 ? p.x : - p.x ) + bow * 0.6 ) );
		n = eqBump( n, fibre * 0.00005 );
		rough = 0.40 + 0.12 * fibre;
		// cane handle spliced into the blade in a V
		float d = p.y - 0.171, v = 0.0165 * ( 1.0 - d / 0.112 ) - abs( p.x );
		if ( d < 0.112 && abs( n.z ) > 0.35 ) {
			float in_ = eqStep( - 0.0002 - foot * 0.5, 0.0002 + foot * 0.5, v );
			vec3 cane = vec3( 0.56, 0.37, 0.17 ) * ( 0.8 + 0.3 * step( 0.5, fract( p.x / 0.0055 ) ) ) * ( 0.9 + 0.2 * fibre );
			col = mix( col, cane, in_ ) * ( 1.0 - 0.6 * eqLine( v, 0.0004 + foot * 0.6 ) );
		}
		bool front = vN.z > 0.4;
		// the ball leaves its red about the middle
		if ( front ) {
			float m = 0.0;
			for ( int i = 0; i < 7; i ++ ) { vec2 c = fract( sin( vec2( float( i ) + uSeed * 17.0, float( i ) * 1.7 + uSeed * 31.0 ) * 91.7 ) * 437.5 ); vec2 q = ( p.xy - vec2( ( c.x - 0.5 ) * 0.066, 0.50 + c.y * 0.16 ) ) / vec2( 0.011, 0.013 ); m = max( m, ( 1.0 - eqStep( 0.45, 1.0, length( q ) ) ) * ( 0.35 + 0.5 * c.x ) ); }
			col = mix( col, vec3( 0.36, 0.075, 0.045 ), m * ( 0.25 + 0.55 * blot ) * 0.62 );
		}
		// labels, front and back
		vec2 uv = front ? vec2( 0.5 - p.x / 0.108, ( p.y - 0.232 ) / 0.225 ) : vec2( 0.5 + p.x / 0.066, ( p.y - 0.226 ) / 0.205 );
		if ( uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0 && abs( vN.z ) > 0.3 ) {
			vec3 k = texture2D( uLabel, front ? uv * vec2( 0.25, 1.0 ) : vec2( 0.293 + uv.x * 0.164, uv.y ) ).rgb;
			float any = max( k.r, max( k.g, k.b ) );
			col = mix( col, vec3( 0.74, 0.73, 0.69 ) * k.b + uSticker * k.r + vec3( 0.012 ) * k.g, any );
			rough = mix( rough, 0.26, any );
		}
		// rubber let into the toe
		float toe = eqStep( 0.7235, 0.7245, p.y );
		col = mix( col, vec3( 0.035 ), toe * 0.85 ); rough = mix( rough, 0.75, toe );
		col *= 1.0 - 0.35 * eqStep( 0.700, 0.724, p.y ) * blot;
	} else if ( vKind < 1.5 ) {
		// rubber grip: a raised spiral cut by shallow bands
		float a = atan( p.z, p.x ), h = 0.5 + 0.5 * cos( ( p.y / 0.0062 + a / 6.2832 ) * 6.2832 ), b = 0.5 + 0.5 * cos( ( p.y / 0.040 - a / 6.2832 ) * 6.2832 );
		float k = 1.0 - eqStep( 0.0012, 0.0040, foot ), r = pow( h, 0.6 ) * ( 1.0 - 0.8 * eqStep( 0.86, 0.95, b ) );
		n = eqBump( n, r * 0.0009 * k );
		col = uGrip * mix( 0.82, 0.55 + 0.55 * r, k ) * ( 0.92 + 0.16 * texture2D( uDetail, vec2( a * 2.0, p.y * 30.0 ) ).b );
		rough = 0.74;
	} else if ( vKind < 2.5 ) { col = vec3( 0.62, 0.60, 0.54 ) * ( 0.9 + 0.2 * texture2D( uDetail, p.xy * 40.0 ).b ); rough = 0.7; }
	else { float h = 0.5 + 0.5 * cos( p.y / 0.0011 * 6.2832 ), k = 1.0 - eqStep( 0.0003, 0.0009, foot ); n = eqBump( n, h * 0.0002 * k ); col = vec3( 0.045, 0.040, 0.036 ) * mix( 0.8, 0.5 + 0.7 * h, k ); rough = 0.8; }
}`;

export function createBat(o: { sticker?: string; grip?: string; seed?: number } = {}): THREE.Object3D {
  const seed = o.seed ?? 1, material = surfaceMaterial('cricket-bat', {
    uSticker: { value: new THREE.Color(o.sticker ?? '#c8202c') }, uGrip: { value: new THREE.Color(o.grip ?? '#1d2430') }, uSeed: { value: ((Math.sin(seed * 12.9898) * 43758.5453) % 1 + 1) % 1 }, uLabel: { value: labelTexture() },
  }, SURFACE), bat = new THREE.Mesh(batGeometry(), material);
  bat.castShadow = bat.receiveShadow = true;
  bat.name = 'bat';
  return bat;
}
