// Everything that grows below the waist, and the stones it grows round.
//
//   blades   single blades in tufts, close to the eye
//   sward    low grass as cut-out tufts, thick for the first twenty metres
//   clumps   grass, seed heads, flowers and tussock as cut-out plants, out to the middle distance
//   plants   what belongs to its place: lupin drifts along the lake, flax by the burn
//   stones   erratics on the hill, along the shore and in the burn
//
// The first three live on square tiles that repeat endlessly; each copy nearest the eye is the one drawn, so the
// meadow is always round the walker and every tuft keeps its place for as long as it is in sight. Tufts at the rim have
// no height, so nothing is ever seen to appear.
import * as THREE from 'three';
import { TAU, clamp01, lerp, mulberry32, noise2, smooth, type Rng } from '../core/math.ts';
import { ATMO_GLSL, inject, patchMaterial } from '../core/shading.ts';
import { LAKE, SHORE, SITE, ovalDistance } from './site-plan.ts';
import { landHeight, shoreDistance } from './terrain-height.ts';
import type { Blocker, WorldContext } from './types.ts';
import { RELIEF_HALF } from './relief.ts';
import { ArcView, doubledIndex } from './valley-arc.ts';
import { PASTURE_GLSL, boulderMaterial, type NearMaps, type ReliefMaps } from './valley-ground.ts';
import { PLANTS, drawMeadow, plantNumber, type PlantName } from './valley-meadow-sheet.ts';
import type { Tiles } from './valley-tiles.ts';
import { LEAF_LIGHT_GLSL, LEAF_SKY_GLSL } from './valley-tree-look.ts';
import { inGarden, isWild, wayDistance } from './valley-ways.ts';

export interface Meadow {
  readonly group: THREE.Group;
  /** Boulders too big to step over. */
  readonly blockers: Blocker[];
  /** Moves the grass with the eye; once per frame, just before drawing. */
  aim(camera: THREE.PerspectiveCamera): void;
  dispose(): void;
}

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : String(v));

/** What both kinds of grass need to know about the ground they stand on. */
const groundGlsl = (M: NearMaps): string => /* glsl */`${ATMO_GLSL}
uniform sampler2D tLand, tZone, tGrain, tCanopy, tSunlit;
uniform vec4 uRing;            // middle of the tile (x, z), its edge, share of full height
uniform vec4 uEye;             // eye, and what one pixel covers a metre away
varying vec3 vBlade;           // colour
varying vec4 vLit;             // light within the sward, mountain shadow, share of sky, thinness
${PASTURE_GLSL}
vec2 acMapUv( vec2 p ) { return ( ( p + ${f(M.half)} ) / ${f((2 * M.half) / (M.n - 1))} + 0.5 ) / ${f(M.n)}; }
// room for grass, 0..1: not on anything built, trodden, stony, steep or wet
float acRoom( vec4 land, vec4 zone ) {
	return step( 0.2, zone.a ) * smoothstep( 1.9, 4.0, zone.r * 12.0 ) * smoothstep( 2.5, 3.6, zone.g * 24.0 ) * smoothstep( 3.8, 7.5, land.w )
		* ( 1.0 - smoothstep( 0.65, 0.95, length( land.xy ) ) ) * ( 1.0 - 0.72 * smoothstep( 0.2, 0.7, zone.b ) );
}
float acDry( vec4 land ) { return acDryness( length( land.xy ), land.w ); }
// gusts cross the meadow in waves; between them the grass only trembles
vec2 acBreeze( vec2 p, float seed ) {
	float gust = acNoise( p * 0.055 - acWind.xy * acTime * 0.40 );
	return acWind.xy * acWind.z * ( 0.10 + 0.80 * gust * gust * gust + 0.10 * sin( acTime * 3.1 + seed * 40.0 + p.x * 0.8 ) ) + 0.035 * vec2( sin( acTime * 2.3 + seed * 31.0 ), cos( acTime * 1.9 + seed * 17.0 ) );
}
vec3 acSwardNormal( vec4 land ) {
	vec3 n = normalize( vec3( - land.x, 1.0, - land.y ) );
	return acSunDir.y > 0.0 ? normalize( n + 0.30 * vec3( acSunDir.x, 0.0, acSunDir.z ) ) : n;
}
vec3 acSwardSite( vec2 p, float y ) {
	float sun = mix( 1.0, textureLod( tSunlit, p * ${f(0.5 / RELIEF_HALF)} + 0.5, 0.0 ).r, smoothstep( 250.0, 520.0, length( p ) ) );
	return vec3( 1.0, sun, mix( 1.0, 1.6, acFlood * ( 1.0 - acFloodMask( vec3( p.x, y, p.y ) ) ) ) );
}
`;

const NEAREST_GLSL = /* glsl */`
		vec2 cornered = iSpot.xy * uRing.z, turn = floor( ( uRing.xy - cornered ) / uRing.z + 0.5 ), p = cornered + turn * uRing.z;
		float seed = fract( iSpot.z + dot( turn, vec2( 0.371, 0.713 ) ) ), d = distance( p, uEye.xz ), rim = distance( p, uRing.xy ) / ( 0.5 * uRing.z );
		float size = uRing.w * ( 1.0 - smoothstep( 0.70, 1.0, rim ) );
`;

function swardMaterial(name: string, uniforms: Record<string, THREE.IUniform>, M: NearMaps, vertexPars: string, place: string, cut: string): THREE.MeshLambertMaterial {
  return patchMaterial(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), name, (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = inject(s.vertexShader, '#include <common>', `${groundGlsl(M)}\n${vertexPars}`);
    s.vertexShader = inject(s.vertexShader, '#include <beginnormal_vertex>', `vec3 objectNormal = vec3( 0.0, 1.0, 0.0 ), acPos = vec3( 0.0, -90.0, 0.0 );\n{\n${place}\n}`, 'replace');
    s.vertexShader = inject(s.vertexShader, '#include <begin_vertex>', 'vec3 transformed = acPos;', 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <lights_lambert_pars_fragment>', `varying vec3 vBlade;\nvarying vec4 vLit;\n${cut ? 'uniform sampler2D tSheet;\nvarying vec2 vPlantUv;\n' : ''}${LEAF_LIGHT_GLSL}`);
    s.fragmentShader = inject(s.fragmentShader, '#include <color_fragment>', `{\n${cut}\ndiffuseColor.rgb = ${cut ? 't.rgb * ' : ''}vBlade;\nleafLight = vLit.x; leafSun = vLit.y; leafSky = vLit.z; leafThin = vLit.w;\n}`);
    s.fragmentShader = inject(s.fragmentShader, '#include <normal_fragment_maps>', 'normal = normalize( vNormal );');
    s.fragmentShader = inject(s.fragmentShader, '#include <lights_fragment_end>', LEAF_SKY_GLSL);
  });
}

/** Tufts of single blades, for the ground under one's feet. */
function bladeMaterial(uniforms: Record<string, THREE.IUniform>, M: NearMaps): THREE.MeshLambertMaterial {
  return swardMaterial('valley-blades', uniforms, M, 'attribute vec4 iSpot, aBlade;', /* glsl */`${NEAREST_GLSL}
		// fewer tufts further out, each with broader blades
		size *= smoothstep( 0.0, 0.18, mix( 1.3, 0.30, smoothstep( 2.0, 0.62 * uRing.z, d ) ) - iSpot.w );
		if ( size > 0.03 ) {
			vec4 land = textureLod( tLand, acMapUv( p ), 0.0 ), zone = textureLod( tZone, acMapUv( p ), 0.0 );
			size *= acRoom( land, zone );
			if ( size > 0.03 ) {
				float a = aBlade.x + seed * 6.2831, t = position.y, lush = acNoise( p * 0.35 + 3.0 );
				vec2 out2 = vec2( cos( a ), sin( a ) ), foot = out2 * aBlade.y, to = normalize( uEye.xz - p + 1e-4 );
				float tall = aBlade.z * size * mix( 0.42, 1.0, zone.a ) * ( 0.62 + 0.75 * lush );
				float slant = sin( seed * 91.0 + aBlade.x * 7.0 ) * 0.7, wide = max( 0.0060, d * uEye.w * 0.9 ) * ( 1.0 - 0.86 * t * t ) * position.x;
				vec2 side = vec2( to.y * cos( slant ) - to.x * sin( slant ), - to.x * cos( slant ) - to.y * sin( slant ) );
				vec2 bend = out2 * aBlade.w * t * t * tall + acBreeze( p, seed ) * t * sqrt( t ) * tall * 1.5;
				vec2 q = p + foot + bend + side * wide;
				acPos = vec3( q.x, land.z + dot( land.xy, foot ) + tall * t * ( 1.0 - 0.28 * aBlade.w * t ) - 0.02, q.y );
				vec2 unused;
				vBlade = acPasture( p, acDry( land ), unused ) * mix( vec3( 0.62, 0.70, 0.62 ), vec3( 1.62, 1.50, 1.42 ), t ) * ( 0.80 + 0.4 * fract( seed * 57.3 + aBlade.x ) );
				vBlade = mix( vBlade, vec3( 0.26, 0.21, 0.095 ), step( 0.90, fract( seed * 13.1 + aBlade.x * 3.3 ) ) * t * 0.7 );
				objectNormal = normalize( acSwardNormal( land ) + 0.35 * vec3( out2.x, 0.0, out2.y ) * ( 0.4 + aBlade.w ) );
				vLit = vec4( mix( 0.42, 1.0, t ), acSwardSite( p, land.z ).yz, 0.8 );
			}
		}`, '');
}

/** Whole plants cut from the sheet, on two crossed cards. In a ring what grows is chosen by where the tile lands; `sown` plants bring their own number. */
function plantMaterial(uniforms: Record<string, THREE.IUniform>, M: NearMaps, role: 'sward' | 'clumps' | 'sown'): THREE.MeshLambertMaterial {
  const n = PLANTS.length, rects = `vec4[ ${n} ]( ${PLANTS.map((p) => `vec4( ${p.cell.map(f).join(', ')} )`).join(', ')} )`, sizes = `vec3[ ${n} ]( ${PLANTS.map((p) => `vec3( ${f(p.w)}, ${f(p.h)}, ${p.tint ? '1.0' : '0.0'} )`).join(', ')} )`;
  const no = (name: PlantName): string => String(plantNumber(name)), ring = role !== 'sown';
  return swardMaterial(`valley-${role}`, uniforms, M, `attribute vec4 iSpot;\n${ring ? '' : 'attribute float iKind;\nuniform float uFar;\n'}varying vec2 vPlantUv;`, /* glsl */`
		${ring ? NEAREST_GLSL : 'vec2 p = iSpot.xy;\n		float seed = iSpot.z, d = distance( p, uEye.xz ), size = iSpot.w * ( 1.0 - smoothstep( 0.8, 1.0, d / ( uFar * ( 0.55 + 0.45 * fract( seed * 7.31 ) ) ) ) );'}
		vec4 land = vec4( 0.0 ), zone = vec4( 0.0 );
		if ( size > 0.05 ) {
			land = textureLod( tLand, acMapUv( p ), 0.0 );
			zone = textureLod( tZone, acMapUv( p ), 0.0 );
			${ring ? 'size *= acRoom( land, zone );' : ''}
		}
		if ( size > 0.05 ) {
			float dry = acDry( land ), pick = fract( seed * 17.13 );
			${role === 'sward' ? `int which = pick < 0.6 ? ${no('grass')} : ${no('rank')};
			size *= mix( 0.45, 1.0, zone.a ) * ( 0.46 + 0.50 * fract( seed * 43.7 ) );` : ring ? /* glsl */`
			float drift = acNoise( p * 0.052 + 7.0 ), knot = acNoise( p * 0.16 - 3.0 ), gold = dry * 0.9 + ( drift - 0.5 ) * 0.55 + ( knot - 0.5 ) * 0.3;
			int which = pick < 0.55 ? ${no('grass')} : ${no('rank')};
			if ( knot > 0.60 && pick > 0.62 ) which = ${no('seed')};
			if ( drift > 0.60 && knot > 0.42 && pick < 0.42 && zone.b < 0.2 ) which = ${no('daisy')};
			if ( drift < 0.36 && knot > 0.40 && pick < 0.46 && zone.b < 0.2 ) which = ${no('buttercup')};
			if ( gold > 0.46 && zone.a > 0.8 && zone.r > 0.7 && pick > 0.88 - 0.7 * smoothstep( 0.46, 0.80, gold ) ) which = fract( pick * 31.0 ) < 0.5 ? ${no('tussock')} : ${no('tussockB')};
			size *= mix( 0.45, 1.0, zone.a ) * ( 0.70 + 0.55 * fract( seed * 43.7 ) ) * ( which == ${no('daisy')} ? 0.75 : 1.0 );` : 'int which = int( iKind );'}
			vec4 rect = ${rects}[ which ];
			vec3 of = ${sizes}[ which ];
${role === 'sward' ? '			of.xy *= vec2( 0.62, 1.05 );\n' : ''}			float a = seed * 6.2831 + position.z * 1.5708, v = position.y, u = fract( seed * 29.3 ) < 0.5 ? position.x : - position.x;
			vec2 along = vec2( cos( a ), sin( a ) ) * position.x * of.x * size, blow = acBreeze( p, seed ) * v * v * of.y * size * ( of.z > 0.5 ? 0.85 : 0.42 );
			acPos = vec3( p.x + along.x + blow.x, land.z + dot( land.xy, along ) + ( v - 0.03 ) * of.y * size, p.y + along.y + blow.y );
			vPlantUv = vec2( mix( rect.x, rect.z, u + 0.5 ), mix( rect.w, rect.y, v ) );
			vec2 unused;
			float vary = 0.80 + 0.40 * fract( seed * 61.7 );
			vBlade = of.z > 0.5 ? acPasture( p, dry, unused ) * vary * ${role === 'sward' ? 'mix( 2.1, 3.5, v )' : 'mix( 2.5, 3.7, v )'} : mix( vec3( 0.92, 0.98, 1.0 ), vec3( 1.10, 1.02, 0.90 ), fract( seed * 23.9 ) ) * vary * ( which == ${no('tussock')} || which == ${no('tussockB')} ? 0.68 : which == ${no('daisy')} ? 0.62 : 1.0 );
			objectNormal = normalize( acSwardNormal( land ) + 0.25 * vec3( along.x, 0.0, along.y ) );
			vLit = vec4( mix( 0.34, 1.0, smoothstep( 0.0, 0.75, v ) ), acSwardSite( p, land.z ).yz, of.z > 0.5 ? 0.75 : 0.35 );
		}`, 'vec4 t = texture2D( tSheet, vPlantUv );\nif ( t.a < 0.5 ) discard;');
}

/** Spots on a unit tile, jittered so evenly that there are neither holes nor rows; w is a random rank for thinning out. */
function spots(count: number, rng: Rng): Float32Array {
  const n = Math.max(1, Math.round(Math.sqrt(count))), out = new Float32Array(n * n * 4);
  for (let i = 0; i < n * n; i++) out.set([((i % n) + rng()) / n, (Math.floor(i / n) + rng()) / n, rng(), rng()], i * 4);
  return out;
}

function tuftGeometry(blades: number, rng: Rng): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry(), pos: number[] = [], blade: number[] = [], index: number[] = [];
  for (let b = 0; b < blades; b++) {
    const own = [(b / blades) * TAU + rng(), 0.02 + 0.19 * Math.sqrt(rng()), lerp(0.13, 0.36, rng()), 0.3 + 0.8 * rng()], base = pos.length / 3;
    for (const [x, y] of [[-1, 0], [1, 0], [-1, 0.55], [1, 0.55], [0, 1]]) { pos.push(x, y, 0); blade.push(...own); }
    index.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aBlade', new THREE.Float32BufferAttribute(blade, 4));
  return finish(g, index);
}

function crossGeometry(steps = 2): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry(), pos: number[] = [], index: number[] = [];
  for (const quad of [0, 1]) {
    const base = pos.length / 3;
    for (let i = 0; i <= steps; i++) pos.push(-0.5, i / steps, quad, 0.5, i / steps, quad);
    for (let r = 0; r < steps * 2; r += 2) index.push(base + r, base + r + 1, base + r + 2, base + r + 1, base + r + 3, base + r + 2);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return finish(g, index);
}

/** The shader works its own normals out, but without the attribute three.js would compile the material flat-shaded. */
function finish(g: THREE.InstancedBufferGeometry, index: number[]): THREE.InstancedBufferGeometry {
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3));
  g.setIndex(index);
  return g;
}

/** Lupins and flax: x, z, seed, size and the plant's number. */
function sowPlants(amount: number): { spot: Float32Array; kind: Float32Array } {
  const rng = mulberry32(6151), spot: number[] = [], kind: number[] = [];
  const sow = (name: PlantName, x: number, z: number, size: number, margin = 0.5): void => {
    if (!isWild(x, z, margin) || ovalDistance(x, z) < 19) return;
    spot.push(x, z, rng(), size); kind.push(plantNumber(name));
  };
  // drifts along the top of the beach, each mostly of one colour, as they seed themselves
  const line = SHORE.filter(([x]) => x > -260 && x < 400);
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1], [bx, bz] = line[i], l = Math.hypot(bx - ax, bz - az), n = Math.round(l * 46 * amount);
    for (let k = 0; k < n; k++) {
      const t = rng(), off = 3.4 + 15 * Math.pow(rng(), 1.5), x = lerp(ax, bx, t) - ((bz - az) / l) * off, z = lerp(az, bz, t) + ((bx - ax) / l) * off, shore = shoreDistance(x, z);
      if (shore < 3.4 || shore > 20) continue;
      const drift = noise2(x / 21 + 5, z / 21, 311) * 0.6 + noise2(x / 6.5, z / 6.5, 313) * 0.4;
      if (rng() > smooth(0.46, 0.62, drift)) continue;
      const c = noise2(x / 12, z / 12, 317) * 0.75 + rng() * 0.25;
      sow(c < 0.40 ? 'violet' : c < 0.56 ? 'blue' : c < 0.76 ? 'pink' : 'cream', x, z, 0.72 + 0.5 * rng());
    }
  }
  // the burn's banks: flax with its feet damp, lupins between
  const burn = SITE.stream;
  for (let i = 1; i < burn.length; i++) {
    const [ax, az] = burn[i - 1], [bx, bz] = burn[i], l = Math.hypot(bx - ax, bz - az);
    if (ax > 270) continue;
    for (let k = 0; k < l * 5 * amount; k++) {
      const t = rng(), off = (rng() < 0.5 ? -1 : 1) * (2.7 + 5 * rng() * rng()), x = lerp(ax, bx, t) - ((bz - az) / l) * off, z = lerp(az, bz, t) + ((bx - ax) / l) * off;
      if (shoreDistance(x, z) < 3.6) continue;
      if (rng() < 0.16) sow('flax', x, z, 0.6 + 0.5 * rng(), 0.3); else if (noise2(x / 9, z / 9, 331) > 0.5) sow(rng() < 0.6 ? 'violet' : 'pink', x, z, 0.65 + 0.4 * rng(), 0.3);
    }
  }
  for (let k = 0; k < 420 * amount; k++) {
    const i = 1 + Math.floor(rng() * (line.length - 1)), t = rng(), [ax, az] = line[i - 1], [bx, bz] = line[i], l = Math.hypot(bx - ax, bz - az), off = 4 + 4 * rng(), x = lerp(ax, bx, t) - ((bz - az) / l) * off, z = lerp(az, bz, t) + ((bx - ax) / l) * off;
    if (shoreDistance(x, z) > 3.6 && noise2(x / 15, z / 15, 337) > 0.62) sow('flax', x, z, 0.55 + 0.5 * rng(), 1);
  }
  return { spot: Float32Array.from(spot), kind: Float32Array.from(kind) };
}

/** All stones in one mesh, every one its own shape: a ball cut by a handful of planes, flattened along the schist's bedding. */
function stoneGeometry(amount: number, view: ArcView, blockers: Blocker[]): THREE.BufferGeometry {
  const rng = mulberry32(8087), balls = [1, 2, 3].map((d) => {
    const raw = new THREE.IcosahedronGeometry(1, d).attributes.position, at = new Map<string, number>(), v: number[] = [], index: number[] = [];
    for (let i = 0; i < raw.count; i++) {
      const k = `${raw.getX(i).toFixed(4)},${raw.getY(i).toFixed(4)},${raw.getZ(i).toFixed(4)}`;
      let q = at.get(k);
      if (q === undefined) { q = v.length / 3; at.set(k, q); v.push(raw.getX(i), raw.getY(i), raw.getZ(i)); }
      index.push(q);
    }
    return { v, index };
  });
  const pos: number[] = [], stone: number[] = [], parts: number[][] = Array.from({ length: view.sectors }, () => []);
  const lay = (x: number, z: number, r: number, sunk: number): void => {
    const ball = balls[r > 1.3 ? 2 : r > 0.36 ? 1 : 0], arc = view.sectorOf(x, z), base = pos.length / 3, own = rng(), yaw = rng() * TAU, c = Math.cos(yaw), s = Math.sin(yaw);
    const sx = r * (0.85 + 0.45 * rng()), sy = r * (0.55 + 0.35 * rng()), sz = r * (0.75 + 0.35 * rng()), tilt = (rng() - 0.5) * 0.5, y = landHeight(x, z), cuts: number[][] = [];
    for (let k = 0; k < 9; k++) { const a = rng() * TAU, u = rng() * 1.7 - 0.7, w = Math.sqrt(Math.max(0, 1 - u * u)); cuts.push([Math.cos(a) * w, u, Math.sin(a) * w, 0.62 + 0.24 * rng()]); }
    for (let i = 0; i < ball.v.length; i += 3) {
      let px = ball.v[i], py = ball.v[i + 1], pz = ball.v[i + 2];
      const lump = 1 + 0.16 * (noise2(px * 1.7 + own * 90 + pz, py * 1.7 - pz * 0.6, 347) - 0.5) + 0.07 * (noise2(px * 5 + own * 50, py * 5 + pz * 4, 349) - 0.5);
      px *= lump; py *= lump; pz *= lump;
      for (const [nx, ny, nz, d] of cuts) { const over = px * nx + py * ny + pz * nz - d; if (over > 0) { px -= nx * over * 0.93; py -= ny * over * 0.93; pz -= nz * over * 0.93; } }
      const qx = px * sx, qy = py * sy + px * sx * tilt, qz = pz * sz;
      pos.push(x + c * qx - s * qz, y + qy + sy * (0.72 - sunk), z + s * qx + c * qz);
      stone.push(own, (qy + sy * (0.72 - sunk)) / Math.max(0.3, sy));
    }
    for (const q of ball.index) parts[arc].push(base + q);
    view.grow(arc, x, y - r, y + r * 1.6, z, r * 1.4);
    if (r > 0.55 && Math.hypot(x, z) < 260) blockers.push({ x, z, hx: sx * 0.8, hz: sz * 0.8, yaw: -yaw, y0: y - 1, y1: y + sy });
  };
  const scatter = (n: number, spot: () => readonly [number, number], size: () => number, sunk: () => number, wade: number): void => {
    for (let i = 0; i < n * amount; i++) {
      const [x, z] = spot(), r = size(), shore = shoreDistance(x, z);
      if (shore < -wade || (shore > -2 && !isWild(x, z, r + 0.4)) || (Math.abs(z) < 26 && x < -56 && r > 0.8)) continue;
      lay(x, z, r, sunk());
    }
  };
  const along = (off0: number, off1: number) => (): readonly [number, number] => {
    const i = 3 + Math.floor(rng() * (SHORE.length - 5)), t = rng(), [ax, az] = SHORE[i - 1], [bx, bz] = SHORE[i], l = Math.hypot(bx - ax, bz - az), off = lerp(off0, off1, rng());
    return [lerp(ax, bx, t) - ((bz - az) / l) * off, lerp(az, bz, t) + ((bx - ax) / l) * off];
  };
  scatter(34, along(-3.5, 6), () => 0.5 + 1.1 * Math.pow(rng(), 2.2), () => 0.25 + 0.2 * rng(), 5);
  scatter(260, along(-2.5, 5), () => 0.13 + 0.26 * rng() * rng(), () => 0.2 + 0.2 * rng(), 3);
  scatter(90, () => { const a = -rng() * Math.PI, d = 105 + 260 * rng(); return [Math.cos(a) * d, Math.sin(a) * d]; }, () => 0.35 + 1.7 * Math.pow(rng(), 2.6), () => 0.3 + 0.25 * rng(), 0);
  // the burn's bed and banks, where the rule about standing in the water does not hold
  for (let i = 1; i < SITE.stream.length; i++) {
    const [ax, az] = SITE.stream[i - 1], [bx, bz] = SITE.stream[i], l = Math.hypot(bx - ax, bz - az);
    for (let d = 0; d < l; d += 0.9 / amount) {
      const off = (rng() - 0.5) * 6.4, x = lerp(ax, bx, d / l) - ((bz - az) / l) * off, z = lerp(az, bz, d / l) + ((bx - ax) / l) * off;
      // the village lays the stones about its own bridge
      if (wayDistance(x, z) < 3 || inGarden(x, z) || (x > 117 && x < 135) || Math.hypot(x - SITE.footbridge.x, z - SITE.footbridge.z) < 5 || shoreDistance(x, z) < 1) continue;
      lay(x, z, 0.14 + 0.5 * Math.pow(rng(), 2.4), 0.3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.name = 'valley-stones';
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aStone', new THREE.Float32BufferAttribute(stone, 2));
  g.setIndex(parts.flat());
  g.computeVertexNormals();
  view.close();
  g.setIndex(doubledIndex(parts.map((p) => Uint32Array.from(p)), view));
  return g;
}

export function createMeadow(ctx: WorldContext, tiles: Tiles, near: NearMaps, relief: ReliefMaps): Meadow {
  const { engine, quality: q } = ctx, v = q.vegetation, rng = mulberry32(2203), group = new THREE.Group();
  group.name = 'valley-meadow';
  const sheet = drawMeadow(v > 0.9 ? 2048 : 1024, q.anisotropy), eye = { value: new THREE.Vector4() };
  const shared = { tLand: { value: near.land }, tZone: { value: near.zone }, tGrain: { value: tiles.grain }, tCanopy: { value: tiles.canopy }, tSunlit: { value: relief.sun }, tSheet: { value: sheet }, uEye: eye };

  const add = (name: string, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh => {
    const m = new THREE.Mesh(geometry, material);
    m.name = name; m.frustumCulled = false; m.receiveShadow = true;
    group.add(m);
    return m;
  };
  /** A tile of grass that follows the eye, set a little ahead of it: what lies behind is wasted. */
  const ring = (name: string, g: THREE.InstancedBufferGeometry, count: number, tile: number, top: number, make: (u: Record<string, THREE.IUniform>) => THREE.Material): { mesh: THREE.Mesh; at: THREE.Vector4; tile: number; top: number } => {
    const at = new THREE.Vector4(0, 0, tile, 1), list = spots(count, rng);
    g.setAttribute('iSpot', new THREE.InstancedBufferAttribute(list, 4));
    g.instanceCount = list.length / 4;
    return { mesh: add(name, g, make({ ...shared, uRing: { value: at } })), at, tile, top };
  };
  const rings = [
    ring('valley-blades', tuftGeometry(v > 0.6 ? 7 : 6, rng), 900 + 13000 * v * v, 11 + 9 * v, 14, (u) => bladeMaterial(u, near)),
    ring('valley-sward', crossGeometry(1), 26000 * Math.pow(v, 1.1), 26 + 14 * v, 14, (u) => plantMaterial(u, near, 'sward')),
    ring('valley-clumps', crossGeometry(), 17000 * Math.pow(v, 1.25), 74 + 76 * v, 34, (u) => plantMaterial(u, near, 'clumps')),
  ];

  const sown = sowPlants(lerp(0.35, 1, clamp01((v - 0.25) / 0.6))), cross = crossGeometry();
  cross.setAttribute('iSpot', new THREE.InstancedBufferAttribute(sown.spot, 4));
  cross.setAttribute('iKind', new THREE.InstancedBufferAttribute(sown.kind, 1));
  cross.instanceCount = sown.kind.length;
  add('valley-plants', cross, plantMaterial({ ...shared, uRing: { value: new THREE.Vector4() }, uFar: { value: 120 + 240 * v } }, near, 'sown'));

  const arc = new ArcView(32), blockers: Blocker[] = [], stones = add('valley-stones', stoneGeometry(lerp(0.4, 1, v), arc, blockers), boulderMaterial(q, tiles, relief));
  arc.attach(stones);
  stones.castShadow = true;
  stones.onBeforeShadow = (_r, _o, _c, shadowCamera, g) => arc.aim(g, shadowCamera);

  const ahead = new THREE.Vector3(), size = new THREE.Vector2();
  return {
    group,
    blockers,
    aim(camera) {
      const e = camera.matrixWorld.elements, x = e[12], y = e[13], z = e[14], over = y - Math.max(LAKE.y, landHeight(x, z));
      engine.renderer.getDrawingBufferSize(size);
      eye.value.set(x, y, z, (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, size.y));
      ahead.set(-e[8], 0, -e[10]).normalize();
      for (const r of rings) {
        const lead = r.tile * 0.27, share = 1 - smooth(r.top * 0.5, r.top, over);
        r.at.set(x + ahead.x * lead, z + ahead.z * lead, r.tile, share);
        // over the oval, or the lake, the whole tile may have nothing to grow on
        const out = ovalDistance(r.at.x, r.at.y), reach = r.tile * 0.5;
        r.mesh.visible = share > 0.02 && out > 17 - reach * 1.25 && shoreDistance(r.at.x, r.at.y) > -reach;
      }
    },
    dispose() {
      group.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
      sheet.dispose();
      group.clear();
    },
  };
}
