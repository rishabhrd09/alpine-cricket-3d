// A cricket ball: the seam runs round it in the plane whose normal is the local x axis. Six rows of stitching stand
// proud of the leather; the +x side is the one the fielders polish, the other is left to roughen.
import * as THREE from 'three';
import { BALL } from '../physics/cricket-ball.ts';
import type { BallKind } from '../physics/ball-condition.ts';
import { ShapeBuilder, labelTexture, surfaceMaterial } from './equipment-material.ts';

export interface BallMesh {
  readonly object: THREE.Object3D;
  /** colour of the leather */ readonly leather: THREE.Color;
  setCondition(kind: BallKind, overs: number, rough: number, gloss: number): void;
  /** The spin a picture takes in while the shutter is open: its axis on the ball, and the angle, rad. */
  setSpin(axis: THREE.Vector3, angle: number): void;
}

const R = BALL.radius, ROWS = [0.0021, 0.0052, 0.0083], STITCHES = 82;
/** leather, thread, dirt; linear light */
const LOOK: Record<BallKind, [string, string, string]> = { red: ['#8a0d14', '#e6dfcc', '#6f4434'], white: ['#e9e6dc', '#33463d', '#8d7f62'], pink: ['#e8336f', '#16161a', '#8a5a58'] };

let shape: THREE.BufferGeometry | null = null;
function ballGeometry(): THREE.BufferGeometry {
  if (shape) return shape;
  const xs: number[] = [], n = 96;
  for (let i = 1; i <= 15; i++) xs.push(-R * Math.cos((i / 16) * 1.27));
  for (let x = -0.0112; x < 0.01125; x += 0.0007) xs.push(x);
  for (let i = 15; i >= 1; i--) xs.push(R * Math.cos((i / 16) * 1.27));
  const rings = xs.map((x) => {
    const ax = Math.abs(x), lift = 0.00045 * (1 - Math.min(1, Math.max(0, (ax - 0.0094) / 0.0014))) + 0.00035 * Math.max(...ROWS.map((q) => Math.max(0, 1 - ((ax - q) / 0.0012) ** 2))) - 0.0003 * Math.exp(-((ax / 0.0005) ** 2)), r = Math.sqrt(Math.max(0, R * R - x * x)) + lift;
    return Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [x, Math.cos(a) * r, Math.sin(a) * r] as [number, number, number]; });
  });
  return (shape = new ShapeBuilder().tube(rings, 0, 'both').build('ball'));
}

const SURFACE = /* glsl */`
uniform vec3 uLeather, uThread, uDirt;
/** overs, roughness of the dull side, polish of the other */ uniform vec3 uWear;
uniform sampler2D uLabel;
/** axis on the ball, and how far it turns while the shutter is open, rad */ uniform vec4 uSpin; uniform float uGrain;
// one spot of the ball: colour, roughness, metal, and the height of the relief there. still: 1 where one stitch can be told from the next
void ballSkin( vec3 p, vec3 n, float foot, float still, out vec3 col, out float rough, out float metal, out float grain ) {
	float ax = abs( p.x ), a = atan( p.z, p.y ), shiny = eqStep( - 0.004, 0.004, p.x );
	vec4 d = dtTri( p, n, 24.0 ), e = dtTri( p + 0.7, n, 60.0 );
	float age = clamp( uWear.x / 60.0, 0.0, 1.0 ), worn = mix( uWear.y, uWear.y * 0.30, shiny );
	metal = 0.0;
	col = uLeather * ( 0.88 + 0.20 * d.a );
	grain = e.b * 0.00006;
	// scuffs: leather rubbed pale, then dirt pressed into it
	float scuff = eqStep( 0.80 - 0.42 * worn, 0.98 - 0.36 * worn, d.a * 0.55 + d.b * 0.55 ) * eqStep( 0.0, 0.15, worn );
	col = mix( col, mix( uDirt, uLeather, 0.35 ) * ( 0.7 + 0.6 * e.b ), scuff * ( 0.35 + 0.5 * worn ) );
	col *= 1.0 - 0.28 * age * d.b;
	grain += scuff * 0.00012 * e.b;
	rough = mix( mix( 0.46, 0.17, uWear.z * shiny + ( 1.0 - shiny ) * uWear.z * ( 1.0 - worn ) ), 0.82, clamp( scuff + worn * 0.45, 0.0, 1.0 ) );
	// the join of the two pieces each half is made of
	float cut = p.x > 0.0 ? p.z : p.y, q = eqLine( cut, 0.00022 + foot * 0.5 ) * step( 0.0105, ax );
	col *= 1.0 - 0.45 * q * min( 1.0, 0.0007 / ( foot + 0.0004 ) );
	// gilt stamp, gone after a session's play
	if ( p.x > 0.014 ) {
		vec2 uv = vec2( - p.y, p.z + 0.0125 ) / 0.030 + 0.5;
		float stamp = uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0 ? texture2D( uLabel, vec2( 0.625 + uv.x * 0.25, uv.y * 0.42 ) ).b : 0.0;
		stamp *= clamp( 1.0 - age * 2.2 - scuff, 0.0, 1.0 );
		col = mix( col, vec3( 0.62, 0.42, 0.14 ), stamp * 0.9 ); metal = stamp * 0.8; rough = mix( rough, 0.32, stamp );
	}
	// stitching
	if ( ax < 0.0100 ) {
		float row = ax < 0.00365 ? 0.0021 : ax < 0.00675 ? 0.0052 : 0.0083, o = ( ax - row ) / 0.00118, lean = row < 0.003 ? 0.0 : p.x > 0.0 ? 0.42 : - 0.42;
		float t = fract( a / 6.2832 * ${STITCHES.toFixed(1)} + o * lean + row * 170.0 ) - 0.5, across = 1.0 - o * o, along = 1.0 - pow( abs( t ) / 0.43, 4.0 );
		float k = clamp( 1.0 - foot / 0.0016, 0.0, 1.0 ) * still, h = sqrt( max( 0.0, across ) * max( 0.0, along ) ), on = mix( eqStep( 0.75, 0.45, abs( o ) ) * 0.72, eqStep( 0.12, 0.45, h ), k );
		vec3 thread = uThread * ( 0.80 + 0.25 * sin( ( t + o * 0.7 ) * 40.0 ) * k );
		thread = mix( thread, mix( uDirt, uLeather, 0.4 ), 0.10 + 0.55 * age );
		col = mix( col * ( 1.0 - 0.45 * k * ( 1.0 - on ) ), thread, on );
		rough = mix( rough, 0.78, on ); metal = 0.0; grain = grain * ( 1.0 - on ) + h * 0.00055 * k;
	}
}
void eqSurface( inout vec3 col, inout vec3 n, inout float rough, inout float metal, inout vec3 glow ) {
	float foot = length( fwidth( vP ) ), grain;
	if ( uSpin.w < 0.02 ) { ballSkin( vP, n, foot, 1.0, col, rough, metal, grain ); n = eqBump( n, grain ); return; }
	// turning: the light of every spot that passes by while the shutter is open, the stitches run together into a pale band
	float still = clamp( 1.3 - uSpin.w * abs( uSpin.x ) * ${(STITCHES / 6.2832).toFixed(2)}, 0.0, 1.0 ), way = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) + uGrain ) );
	vec3 c = vec3( 0.0 ), at; vec2 rm = vec2( 0.0 ); float h = 0.0, r1, m1, g1;
	for ( int i = 0; i < 8; i ++ ) {
		float t = uSpin.w * ( ( float( i ) + way ) / 8.0 - 0.5 ), s = sin( t ), o = cos( t );
		vec3 p = vP * o + cross( uSpin.xyz, vP ) * s + uSpin.xyz * dot( uSpin.xyz, vP ) * ( 1.0 - o ), q = n * o + cross( uSpin.xyz, n ) * s + uSpin.xyz * dot( uSpin.xyz, n ) * ( 1.0 - o );
		ballSkin( p, q, foot, still, at, r1, m1, g1 ); c += at; rm += vec2( r1, m1 ); h += g1;
	}
	col = c / 8.0; rough = rm.x / 8.0; metal = rm.y / 8.0;
	n = eqBump( n, h / 8.0 * clamp( 1.0 - uSpin.w * 6.0, 0.0, 1.0 ) );
}`;

export function createBallMesh(): BallMesh {
  const u = { uLeather: { value: new THREE.Color(LOOK.red[0]) }, uThread: { value: new THREE.Color(LOOK.red[1]) }, uDirt: { value: new THREE.Color(LOOK.red[2]) }, uWear: { value: new THREE.Vector3(0, 0, 1) }, uLabel: { value: labelTexture() }, uSpin: { value: new THREE.Vector4(1, 0, 0, 0) }, uGrain: { value: 0 } };
  const ball = new THREE.Mesh(ballGeometry(), surfaceMaterial('cricket-ball', u, SURFACE));
  ball.castShadow = ball.receiveShadow = true;
  ball.name = 'ball';
  return {
    object: ball, leather: u.uLeather.value,
    setSpin(axis, angle) { u.uSpin.value.set(axis.x, axis.y, axis.z, angle); u.uGrain.value = (u.uGrain.value + 0.618034) % 1; },
    setCondition(kind, overs, rough, gloss) { const [a, b, c] = LOOK[kind]; u.uLeather.value.set(a); u.uThread.value.set(b); u.uDirt.value.set(c); u.uWear.value.set(overs, rough, gloss); },
  };
}
