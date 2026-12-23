// What the land is made of. Two materials share one set of surface recipes, so the ground underfoot and the mountains
// meet without a seam:
//
//   near     pasture, shingle, needle litter under the trees, the burn's gully; stands on `landHeight`, takes shadows
//   relief   pasture climbing through bush and tussock to scree, layered schist and snow; lit by a baked sun shadow
//            and a baked share of sky, because no shadow map reaches six kilometres
//
// Everything is worked out per pixel from world position, so the mesh can be as coarse as it likes.
import * as THREE from 'three';
import { clamp, clamp01 } from '../core/math.ts';
import { inject, patchMaterial } from '../core/shading.ts';
import type { QualityPreset } from '../core/quality.ts';
import { LAKE, clearOfSite, ovalDistance } from './site-plan.ts';
import { DIP, RELIEF_HALF, type Relief } from './relief.ts';
import type { NearGrid } from './valley-mesh.ts';
import type { Tiles } from './valley-tiles.ts';
import { inGarden, isWild, wayDistance } from './valley-ways.ts';

const half = THREE.DataUtils.toHalfFloat;

function dataTexture(data: Uint8Array | Uint16Array, n: number, format: THREE.PixelFormat, type: THREE.TextureDataType, name: string, anisotropy: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, n, n, format, type);
  t.name = name;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/** Maps round the ground for shaders: `land` (slope x, slope z, height, distance to shore) and `zone` (see below). */
export interface NearMaps {
  /** texels along an edge; texel centres sit on every second corner of the near grid */
  n: number;
  half: number;
  land: THREE.DataTexture;
  /** RGBA8: distance to a lane / 12 m, distance to the burn / 24 m, shade and litter under trees, height the grass may grow to */
  zone: THREE.DataTexture;
  zoneData: Uint8Array;
  dispose(): void;
}

export function bakeNearMaps(G: NearGrid, anisotropy: number): NearMaps {
  const n = G.n / 2 + 1, w = G.n + 1, step = G.cell * 2, h = G.height;
  const land = new Uint16Array(n * n * 4), zone = new Uint8Array(n * n * 4);
  // open country is settled sixteen metres at a time; only blocks with something built in them are looked at closely
  const B = 16, blocks = Math.ceil(n / B), open = new Uint8Array(blocks * blocks);
  for (let j = 0; j < blocks; j++) for (let i = 0; i < blocks; i++) open[j * blocks + i] = isWild(-G.half + (i + 0.5) * B * step, -G.half + (j + 0.5) * B * step, B * step * 0.71 + 0.3) ? 1 : 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const q = j * n + i, o = q * 4, g = j * 2 * w + i * 2;
    const x = -G.half + i * step, z = -G.half + j * step;
    const i0 = i > 0 ? 1 : 0, i1 = i < n - 1 ? 1 : 0, j0 = j > 0 ? w : 0, j1 = j < n - 1 ? w : 0;
    land[o] = half((h[g + i1] - h[g - i0]) / ((i0 + i1) * G.cell));
    land[o + 1] = half((h[g + j1] - h[g - j0]) / ((j0 + j1) / w * G.cell));
    land[o + 2] = half(h[g]);
    land[o + 3] = half(clamp(G.shore[q], -200, 200));
    const near = x > -90 && x < 240 && z > -30 && z < 160;
    zone[o] = near ? 255 * clamp01(wayDistance(x, z) / 12) : 255;
    zone[o + 1] = 255 * clamp01(G.stream[q] / 24);
    const r2 = x * x + z * z;
    // the surrounds of the ground are kept short; the grass gets its head further out
    const out = r2 < 280 * 280 ? ovalDistance(x, z) : 99;
    zone[o + 3] = r2 < 280 * 280 && open[Math.floor(j / B) * blocks + Math.floor(i / B)] === 0 && (out < 17 || !clearOfSite(x, z, 0.3) || inGarden(x, z)) ? 0 : 255 * (0.35 + 0.65 * clamp01((out - 20) / 16));
  }
  const a = dataTexture(land, n, THREE.RGBAFormat, THREE.HalfFloatType, 'valley-near-land', anisotropy);
  const b = dataTexture(zone, n, THREE.RGBAFormat, THREE.UnsignedByteType, 'valley-near-zone', anisotropy);
  return { n, half: G.half, land: a, zone: b, zoneData: zone, dispose: () => { a.dispose(); b.dispose(); } };
}

/** Darkens and litters the ground under each tree: [x, z, crown radius, density 0..1]. */
export function litterUnderTrees(M: NearMaps, trees: readonly (readonly [number, number, number, number])[]): void {
  const { n, zoneData } = M, step = (2 * M.half) / (n - 1), light = new Float32Array(n * n).fill(1);
  for (const [x, z, r, d] of trees) {
    const cx = (x + M.half) / step, cz = (z + M.half) / step, k = (r * 1.25) / step;
    for (let j = Math.max(0, Math.ceil(cz - k)); j <= Math.min(n - 1, cz + k); j++) for (let i = Math.max(0, Math.ceil(cx - k)); i <= Math.min(n - 1, cx + k); i++) {
      const t = ((i - cx) * (i - cx) + (j - cz) * (j - cz)) / (k * k);
      if (t < 1) light[j * n + i] *= 1 - d * (1 - t) * (1 - t * 0.4);
    }
  }
  for (let q = 0; q < n * n; q++) zoneData[q * 4 + 2] = 255 * (1 - light[q]);
  M.zone.needsUpdate = true;
}

export interface ReliefMaps { slope: THREE.DataTexture; masks: THREE.DataTexture; sun: THREE.DataTexture; dispose(): void }

export function reliefMaps(R: Relief, sun: Uint8Array, anisotropy: number): ReliefMaps {
  const m = R.size * R.size, g = new Uint16Array(m * 2);
  for (let q = 0; q < m * 2; q++) g[q] = half(clamp(R.grad[q], -9, 9));
  const slope = dataTexture(g, R.size, THREE.RGFormat, THREE.HalfFloatType, 'valley-relief-slope', anisotropy);
  const masks = dataTexture(R.masks, R.size, THREE.RGBAFormat, THREE.UnsignedByteType, 'valley-relief-masks', anisotropy);
  const s = dataTexture(sun, R.size, THREE.RedFormat, THREE.UnsignedByteType, 'valley-relief-sun', anisotropy);
  return { slope, masks, sun: s, dispose: () => { slope.dispose(); masks.dispose(); s.dispose(); } };
}

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : String(v));

/** Meadow colour; needs `tGrain` and `tCanopy`. Works in a vertex shader too: grass takes the colour of its own ground. */
export const PASTURE_GLSL = /* glsl */`
const mat2 LR1 = mat2( 0.8, -0.6, 0.6, 0.8 ), LR2 = mat2( 0.28, 0.96, -0.96, 0.28 );
// meadow at p: \`dry\` 0 lush .. 1 straw. Returns colour, and the slope of its tussocky lumps in \`bump\`.
vec3 acPasture( vec2 p, float dry, out vec2 bump ) {
	vec4 a = texture2D( tGrain, p / 167.0 ), b = texture2D( tGrain, LR1 * p / 39.0 ), c = texture2D( tGrain, LR2 * p / 8.3 );
	vec4 k = texture2D( tCanopy, LR1 * p / 31.0 ), l = texture2D( tCanopy, LR2 * p / 7.1 );
	float hue = a.r * 0.45 + b.g * 0.35 + c.r * 0.2;
	vec3 lush = mix( vec3( 0.034, 0.080, 0.018 ), vec3( 0.088, 0.156, 0.035 ), smoothstep( 0.25, 0.75, hue ) );
	vec3 straw = mix( vec3( 0.130, 0.118, 0.042 ), vec3( 0.250, 0.208, 0.092 ), c.g );
	float d = smoothstep( 0.35, 0.95, dry + ( b.r - 0.5 ) * 0.5 + ( a.g - 0.5 ) * 0.55 + ( k.a - 0.5 ) * 0.12 );
	vec3 col = mix( lush, straw, d * 0.8 );
	// rushes and rank grass in the damp hollows
	col = mix( col, vec3( 0.044, 0.074, 0.024 ), smoothstep( 0.60, 0.84, a.g * 0.5 + b.r * 0.3 + c.g * 0.2 ) * 0.45 );
	// clumps stand up out of darker thatch
	col *= 0.60 + 0.30 * l.b + 0.22 * k.b + 0.24 * c.b;
	bump = ( l.rg - 0.5 ) * 1.1 + ( k.rg - 0.5 ) * 0.8;
	return col;
}
// ground dries out on the slopes and stays lush along the water
float acDryness( float slope, float shore ) { return 0.25 + slope * 0.85 - 0.30 * smoothstep( 60.0, 8.0, shore ); }
`;

/** Surface recipes shared by both materials. */
const LAND_GLSL = /* glsl */`
uniform sampler2D tGrain, tCrag, tCanopy, tSunlit;
varying vec3 vLand;
${PASTURE_GLSL}
vec3 landN = vec3( 0.0, 1.0, 0.0 ), landGlow = vec3( 0.0 );
// sunlight let through by the mountains, share of sky, how much of the surface is upright grass
float landSun = 1.0, landSky = 1.0, landGrass = 0.0;

// Layered schist at P on a face with normal n, \`s\` = metres per metre (1 for mountains, small for a bank you stand by).
vec3 acRock( vec3 P, vec3 n, float s, out vec3 push, out float hollow ) {
	vec3 q = P / s;
	float warp = texture2D( tGrain, LR1 * q.xz / 640.0 ).r - 0.5;
	float bed = q.y + dot( q.xz, vec2( ${f(DIP.x)}, ${f(DIP.z)} ) ) + warp * 44.0;
	vec4 u = texture2D( tCrag, LR1 * q.xz / 310.0 );
	bed += ( u.b - 0.5 ) * 4.5;
	float thick = texture2D( tGrain, vec2( bed / 370.0, 0.37 ) ).r, thin = texture2D( tGrain, vec2( bed / 58.0, 0.71 + warp * 0.1 ) ).g;
	#ifdef LAND_LITE
		push = vec3( u.r - 0.5, 0.0, u.g - 0.5 ) * 1.6;
		hollow = u.b;
		float crack = u.a;
	#else
		// cliffs are looked at from the side, slabs from above
		vec3 w = n * n;
		w /= w.x + w.y + w.z;
		vec4 x = texture2D( tCrag, vec2( q.z, q.y * 0.8 ) / 104.0 ), z = texture2D( tCrag, vec2( q.x + 31.0, q.y * 0.8 ) / 104.0 ), y = texture2D( tCrag, LR2 * q.xz / 83.0 );
		push = vec3( u.r - 0.5, 0.0, u.g - 0.5 ) * 1.5
			+ w.x * vec3( 0.0, x.g - 0.5, x.r - 0.5 ) * 1.5 + w.z * vec3( z.r - 0.5, z.g - 0.5, 0.0 ) * 1.5 + w.y * vec3( y.r - 0.5, 0.0, y.g - 0.5 ) * 1.3;
		hollow = u.b * 0.45 + ( x.b * w.x + z.b * w.z + y.b * w.y ) * 0.55;
		float crack = mix( 1.0, x.a * w.x + z.a * w.z + y.a * w.y, 0.7 ) * ( 0.6 + 0.4 * u.a );
	#endif
	// hard beds jut and catch the light, soft ones sit back in their own shade
	push.y += ( thin - 0.5 ) * 0.30 + ( thick - 0.5 ) * 0.35;
	vec3 col = mix( vec3( 0.072, 0.068, 0.066 ), vec3( 0.205, 0.188, 0.165 ), clamp( thick * 0.72 + thin * 0.30 - 0.04, 0.0, 1.0 ) );
	col = mix( col, vec3( 0.165, 0.118, 0.078 ), smoothstep( 0.60, 0.85, thick * 0.4 + warp + u.b * 0.4 + 0.2 ) * 0.45 );
	return col * ( 0.52 + 0.75 * hollow ) * ( 0.55 + 0.45 * crack );
}

vec3 acShingle( vec2 p, out vec2 bump ) {
	vec4 a = texture2D( tCanopy, p / 1.9 ), b = texture2D( tCanopy, LR1 * p / 0.83 ), g = texture2D( tGrain, LR2 * p / 11.0 );
	bump = ( a.rg - 0.5 ) * 1.5 + ( b.rg - 0.5 ) * 1.2;
	vec3 stone = mix( vec3( 0.115, 0.115, 0.118 ), vec3( 0.360, 0.345, 0.318 ), a.a * 0.55 + b.a * 0.3 + g.r * 0.15 );
	stone = mix( stone, vec3( 0.26, 0.17, 0.115 ), step( 0.86, a.a ) * 0.5 );
	return stone * ( 0.42 + 0.42 * a.b + 0.34 * b.b );
}
`;

/** Lighting that the standard model leaves out: mountain shadow, share of sky, light through standing grass. */
const LIGHT_GLSL = /* glsl */`
	{
		vec3 acEye = normalize( cameraPosition - vLand );
		float acAhead = max( dot( - acEye, acSunDir ), 0.0 );
		float acThrough = landGrass * ( 0.10 + 0.95 * acAhead * acAhead * acAhead ) * ( 1.0 - smoothstep( 0.3, 0.9, acSunDir.y ) * 0.6 );
		reflectedLight.directDiffuse *= landSun * ( 1.0 + acThrough * vec3( 1.05, 1.0, 0.45 ) );
		reflectedLight.indirectDiffuse *= landSky;
		reflectedLight.indirectDiffuse += directionalLights[ 0 ].color * material.diffuseColor * 0.035 * landSun * landGrass * ( 1.0 - acFlood );
		totalEmissiveRadiance += landGlow;
	}
`;

/** Normal used for lighting grass: blades are upright, so a low sun strikes their sides. */
const NORMAL_GLSL = /* glsl */`
	{
		vec3 acLit = landN;
		if ( acSunDir.y > 0.0 ) acLit += landGrass * 0.30 * vec3( acSunDir.x, 0.0, acSunDir.z );
		normal = normalize( ( viewMatrix * vec4( acLit, 0.0 ) ).xyz );
	}
`;

/** Height and slope of flat land come from maps; `solid` things bring their own normals and an `aStone` attribute. */
function landMaterial(name: string, q: QualityPreset, tiles: Tiles, sun: THREE.Texture, uniforms: Record<string, THREE.IUniform>, pars: string, surface: string, solid = false): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  m.name = name;
  if (q.name === 'low') m.defines = { LAND_LITE: '' };
  return patchMaterial(m, name, (s) => {
    Object.assign(s.uniforms, { tGrain: { value: tiles.grain }, tCrag: { value: tiles.crag }, tCanopy: { value: tiles.canopy }, tSunlit: { value: sun } }, uniforms);
    s.vertexShader = inject(s.vertexShader, '#include <common>', `varying vec3 vLand;${solid ? '\nattribute vec2 aStone;\nvarying vec2 vStone;\nvarying vec3 vStoneN;' : ''}`);
    s.vertexShader = inject(s.vertexShader, '#include <beginnormal_vertex>', solid ? 'vec3 objectNormal = normal;\nvStone = aStone;\nvStoneN = normal;' : 'vec3 objectNormal = vec3( 0.0, 1.0, 0.0 );', 'replace');
    s.vertexShader = inject(s.vertexShader, '#include <project_vertex>', 'vLand = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    s.fragmentShader = inject(s.fragmentShader, '#include <lights_lambert_pars_fragment>', `${LAND_GLSL}\n${pars}`);
    s.fragmentShader = inject(s.fragmentShader, '#include <color_fragment>', surface);
    s.fragmentShader = inject(s.fragmentShader, '#include <normal_fragment_maps>', NORMAL_GLSL);
    s.fragmentShader = inject(s.fragmentShader, '#include <lights_fragment_end>', LIGHT_GLSL);
  });
}

/** Pasture, beach and litter round the ground. */
export function nearMaterial(q: QualityPreset, tiles: Tiles, M: NearMaps, R: ReliefMaps): THREE.MeshLambertMaterial {
  return landMaterial('valley-near', q, tiles, R.sun, { tLand: { value: M.land }, tZone: { value: M.zone } }, 'uniform sampler2D tLand, tZone;', /* glsl */`
	{
		vec3 P = vLand;
		vec2 uv = ( ( P.xz + ${f(M.half)} ) / ${f((2 * M.half) / (M.n - 1))} + 0.5 ) / ${f(M.n)};
		vec4 h = texture2D( tLand, uv ), z = texture2D( tZone, uv );
		float shore = h.w, lane = z.r * 12.0, burn = z.g * 24.0, slope = length( h.xy );
		vec4 mid = texture2D( tGrain, LR2 * P.xz / 23.0 ), wee = texture2D( tGrain, P.xz / 3.1 );
		float rag = ( mid.r - 0.5 ) * 0.7 + ( wee.g - 0.5 ) * 0.3;
		vec2 bump;
		vec3 col = acPasture( P.xz, acDryness( slope, shore ), bump );
		// underfoot the lumps give way to thatch: short stems, dead blades and shade between them
		float eye = distance( cameraPosition, P ), close = smoothstep( 17.0, 3.5, eye ), sod = smoothstep( 46.0, 14.0, eye );
		if ( sod > 0.0 ) {
			// short turf is a hand's breadth of tufts, each with its own shaded side
			vec4 tuft = texture2D( tGrain, LR1 * P.xz / 1.7 ), wisp = texture2D( tGrain, LR2 * P.xz / 0.61 );
			col *= mix( 1.0, 0.44 + 0.66 * tuft.b + 0.46 * wisp.r, sod );
			bump += ( vec2( tuft.r, wisp.b ) - 0.5 ) * 0.9 * sod;
		}
		if ( close > 0.0 ) {
			vec4 stem = texture2D( tGrain, LR1 * P.xz / 0.87 ), hair = texture2D( tGrain, LR2 * P.xz / 0.29 );
			float thatch = stem.b * 0.45 + hair.r * 0.35 + hair.a * 0.2;
			col *= mix( 1.0, 0.42 + 1.05 * thatch, close );
			col = mix( col, vec3( 0.135, 0.108, 0.050 ), close * smoothstep( 0.60, 0.78, stem.g * 0.5 + hair.g * 0.5 ) * 0.45 );
			bump *= 1.0 - 0.75 * close;
			bump += ( vec2( stem.r, hair.b ) - 0.5 ) * 0.7 * close;
		}
		vec3 push = vec3( bump.x, 0.0, bump.y );
		float grass = 1.0, sky = 1.0;

		// feet and wheels wear the verge of a lane to thin grass and grit
		float worn = smoothstep( 3.1, 1.3, lane + rag * 2.4 );
		vec3 grit = vec3( 0.205, 0.175, 0.128 ) * ( 0.7 + 0.6 * wee.r );
		col = mix( col, mix( col * 1.15 + vec3( 0.02, 0.012, 0.0 ), grit, worn * 0.75 ), worn );
		grass *= 1.0 - 0.7 * worn;

		// needles, twigs and moss in the shade of the trees
		float litter = smoothstep( 0.18, 0.75, z.b + rag * 0.35 );
		vec3 floorCol = mix( vec3( 0.060, 0.042, 0.024 ), vec3( 0.034, 0.050, 0.016 ), smoothstep( 0.42, 0.66, mid.g ) ) * ( 0.6 + 0.8 * wee.r );
		col = mix( col, floorCol, litter * 0.85 );
		sky *= 1.0 - 0.42 * z.b;
		grass *= 1.0 - 0.8 * litter;

		// too steep for turf, as the gully of the burn is: fern and tussock hold on, and where they lose their grip there is schist
		float fernery = smoothstep( 0.70, 1.10, slope + rag * 0.7 ), bare = smoothstep( 1.60, 2.20, slope + rag * 2.4 );
		if ( fernery > 0.0 ) {
			vec4 frond = texture2D( tCanopy, LR1 * vec2( P.x + P.y, P.z - P.y ) / 5.3 );
			vec3 fern = mix( vec3( 0.036, 0.074, 0.018 ), vec3( 0.102, 0.124, 0.042 ), smoothstep( 0.35, 0.68, mid.b * 0.5 + wee.r * 0.5 ) );
			col = mix( col, fern * ( 0.50 + 0.75 * frond.b ), fernery * 0.9 * ( 1.0 - litter * 0.6 ) );
			push = mix( push, vec3( frond.r - 0.5, 0.0, frond.g - 0.5 ) * 1.4, fernery );
		}
		if ( bare > 0.0 ) {
			vec3 jut; float hollow;
			vec3 rock = acRock( P, normalize( vec3( - h.x, 1.0, - h.y ) ), 0.09, jut, hollow );
			// moss and fern hold on wherever there is a ledge
			rock = mix( rock, vec3( 0.036, 0.058, 0.019 ) * ( 0.6 + 0.8 * wee.b ), smoothstep( 0.30, 0.56, mid.b * 0.5 + wee.g * 0.3 + hollow * 0.2 ) * 0.88 );
			col = mix( col, rock, bare );
			push = mix( push, jut, bare );
			grass *= 1.0 - bare;
			sky *= mix( 1.0, 0.85, bare );
		}

		// shingle: dry and pale above, dark where the ripples reach, silted under water
		float beach = smoothstep( 7.6, 4.6, shore + rag * 6.5 );
		beach = max( beach, smoothstep( 2.6, 1.2, burn + rag * 2.0 ) * smoothstep( 60.0, 20.0, P.y ) );
		if ( beach > 0.0 ) {
			vec2 pebble;
			vec3 stone = acShingle( P.xz, pebble );
			float wet = 1.0 - smoothstep( 0.02, 0.34 + rag * 0.25, P.y - ${f(LAKE.y)} );
			stone *= mix( vec3( 1.0 ), vec3( 0.42, 0.43, 0.44 ), wet );
			float deep = clamp( ( ${f(LAKE.y)} - P.y ) / 5.0, 0.0, 1.0 );
			stone = mix( stone, vec3( 0.030, 0.052, 0.046 ), sqrt( deep ) );
			// flood wrack: a dark line of twigs and dead reed at the top of the beach
			stone = mix( stone, vec3( 0.070, 0.052, 0.032 ), smoothstep( 0.22, 0.0, abs( shore + rag * 2.2 - 3.6 ) ) * smoothstep( 0.35, 0.6, wee.r ) * 0.8 );
			col = mix( col, stone, beach );
			push = mix( push, vec3( pebble.x, 0.0, pebble.y ), beach );
			grass *= 1.0 - beach;
		}
		// a dusting of snow: patches on open grass, none under the trees or where the lake wets the stones
		float winter = uAtmo[ 6 ].z;
		if ( winter > 0.0 ) {
			float lie = smoothstep( 0.62 - 0.30 * winter, 0.86 - 0.30 * winter, mid.b * 0.4 + mid.r * 0.3 + wee.r * 0.3 + P.y * 0.004 - z.b * 0.3 - slope * 0.12 ) * smoothstep( 0.1, 0.8, P.y - ${f(LAKE.y)} );
			col = mix( col, vec3( 0.70, 0.75, 0.82 ), lie * 0.85 * winter );
			grass *= 1.0 - lie;
		}
		diffuseColor.rgb = col;
		landN = normalize( normalize( vec3( - h.x, 1.0, - h.y ) ) - push * 0.42 );
		landGrass = grass;
		// after sunset the afterglow of the whole sky lies on the land beyond the floodlights: dim, but no black hole behind the stand
		landSky = sky * mix( 1.0, 1.6, acFlood * ( 1.0 - acFloodMask( P ) ) );
		float r = length( P.xz );
		landSun = mix( 1.0, texture2D( tSunlit, P.xz * ${f(0.5 / RELIEF_HALF)} + 0.5 ).r, smoothstep( 250.0, 520.0, r ) );
	}
`);
}

/** The mountains and everything between them and the near ground. */
export function reliefMaterial(q: QualityPreset, tiles: Tiles, R: Relief, maps: ReliefMaps): THREE.MeshLambertMaterial {
  const pars = /* glsl */`
uniform sampler2D tSlope, tMasks;
// smooth (cubic B-spline) slope: looked at through a long lens a texel covers many pixels
vec2 acSlope( vec2 uv ) {
	vec2 st = uv * ${f(R.size)} - 0.5, i = floor( st ), t = st - i, t2 = t * t, t3 = t2 * t, o = 1.0 - t;
	vec2 w0 = o * o * o / 6.0, w1 = ( 4.0 - 6.0 * t2 + 3.0 * t3 ) / 6.0, w3 = t3 / 6.0, g0 = w0 + w1, g1 = 1.0 - g0;
	vec2 a = ( i - 0.5 + w1 / g0 ) / ${f(R.size)}, b = ( i + 1.5 + w3 / g1 ) / ${f(R.size)};
	return ( textureLod( tSlope, a, 0.0 ).rg * g0.x + textureLod( tSlope, vec2( b.x, a.y ), 0.0 ).rg * g1.x ) * g0.y
		+ ( textureLod( tSlope, vec2( a.x, b.y ), 0.0 ).rg * g0.x + textureLod( tSlope, b, 0.0 ).rg * g1.x ) * g1.y;
}
`;
  return landMaterial('valley-relief', q, tiles, maps.sun, { tSlope: { value: maps.slope }, tMasks: { value: maps.masks } }, pars, /* glsl */`
	{
		vec3 P = vLand;
		vec2 uv = P.xz * ${f(0.5 / RELIEF_HALF)} + 0.5;
		vec2 g = texture2D( tSlope, uv ).rg;
		#ifndef LAND_LITE
			float texels = length( fwidth( P.xz ) ) / ${f(R.cell)};
			if ( texels < 1.0 ) g = mix( acSlope( uv ), g, smoothstep( 0.55, 1.0, texels ) );
		#endif
		vec4 m = texture2D( tMasks, uv );
		float slope = length( g ), y = P.y, hollowed = 0.5 - m.a;
		vec3 n = normalize( vec3( - g.x, 1.0, - g.y ) );
		vec4 a = texture2D( tGrain, P.xz / 930.0 ), b = texture2D( tGrain, LR1 * P.xz / 205.0 ), c = texture2D( tGrain, LR2 * P.xz / 43.0 );
		float rag = ( a.r - 0.5 ) * 0.5 + ( b.r - 0.5 ) * 0.33 + ( c.r - 0.5 ) * 0.17;
		float east = smoothstep( 1500.0, 2100.0, P.z ) * smoothstep( 2600.0, 1500.0, P.x );

		// pasture on the flats, sun-bleached tussock above
		vec2 lump;
		float high = smoothstep( 120.0, 430.0, y + rag * 460.0 + slope * 60.0 );
		vec3 col = acPasture( P.xz, 0.18 + 0.65 * slope + 0.45 * high, lump );
		vec3 tussock = mix( vec3( 0.098, 0.078, 0.034 ), vec3( 0.250, 0.196, 0.092 ), b.g * 0.45 + c.b * 0.55 );
		tussock = mix( tussock, vec3( 0.052, 0.066, 0.026 ), smoothstep( 0.48, 0.66, b.r * 0.5 + c.g * 0.3 + m.g * 0.35 ) * 0.75 );
		col = mix( col, tussock, high );
		vec3 push = vec3( lump.x, 0.0, lump.y ) * mix( 0.5, 0.8, high );
		float grass = 1.0 - 0.45 * high, sky = 1.0;

		// bare ground: scree under the cliffs and down the gullies, schist wherever it is too steep for anything else
		vec3 jut; float hollow;
		vec3 rock = acRock( P, n, 1.0, jut, hollow );
		// tussock climbs the ribs in places, elsewhere the rock comes down to meet it
		float line = mix( 1.05, 0.74, smoothstep( 260.0, 1000.0, y ) ) - 0.20 * east + ( a.g - 0.5 ) * 0.55;
		float steep = slope - hollowed * 0.7 + ( hollow - 0.5 ) * 0.42 + rag * 0.5;
		float bare = smoothstep( line - 0.07, line + 0.09, steep );
		float chute = smoothstep( 0.44, 0.66, m.g + hollowed * 0.9 + ( c.g - 0.5 ) * 0.35 ) * smoothstep( 0.40, 0.62, slope ) * smoothstep( 320.0 - 170.0 * east, 640.0 - 200.0 * east, y + rag * 300.0 );
		vec3 scree = mix( vec3( 0.105, 0.100, 0.094 ), vec3( 0.215, 0.205, 0.190 ), c.a * 0.5 + b.b * 0.5 );
		col = mix( col, scree, chute * 0.9 );
		push = mix( push, vec3( 0.0 ), chute * 0.8 );
		grass *= 1.0 - chute;
		rock *= mix( 0.68, 1.30, smoothstep( 0.28, 0.72, a.b * 0.6 + b.r * 0.4 ) ) * mix( vec3( 1.05, 0.99, 0.92 ), vec3( 0.92, 0.98, 1.06 ), smoothstep( 0.35, 0.65, a.a ) );
		col = mix( col, rock, bare );
		push = mix( push, jut, bare );
		grass *= 1.0 - bare;

		// bush: packed crowns with black gaps, breaking up towards the treeline
		vec4 crown = texture2D( tCanopy, P.xz / 176.0 ), stand = texture2D( tCanopy, LR2 * P.xz / 610.0 );
		float cover = m.b + ( c.r - 0.5 ) * 0.5 + ( crown.a - 0.5 ) * 0.3 + ( b.g - 0.5 ) * 0.3;
		float bush = smoothstep( 0.40, 0.56, cover ) * ( 1.0 - bare * 0.55 );
		vec3 leaf = mix( vec3( 0.013, 0.030, 0.013 ), vec3( 0.040, 0.062, 0.020 ), crown.a * 0.6 + b.r * 0.4 );
		leaf = mix( leaf, vec3( 0.060, 0.058, 0.022 ), smoothstep( 0.6, 0.9, stand.a ) * 0.4 );
		col = mix( col, leaf * ( 0.30 + 1.0 * crown.b ), bush );
		push = mix( push, vec3( crown.r - 0.5, 0.0, crown.g - 0.5 ) * 1.7 + vec3( stand.r - 0.5, 0.0, stand.g - 0.5 ) * 0.7, bush );
		sky *= 1.0 - bush * 0.35 * ( 1.0 - crown.b );
		grass *= 1.0 - bush;

		// snow lies where it is high, cold and flat enough, fills the gullies, and slides off the cliffs
		float winter = uAtmo[ 6 ].z, snowline = 905.0 - 640.0 * winter - 150.0 * clamp( g.x * 1.1, -1.0, 1.0 ) + ( a.g - 0.5 ) * 300.0 + ( b.g - 0.5 ) * 70.0;
		float lie = ( y - snowline ) / 210.0 + 1.5 * smoothstep( 1080.0, 1560.0, y ) + hollowed * 4.4 + ( m.g - 0.42 ) * 1.5 - max( 0.0, slope - 0.74 ) * 2.5 - ( hollow - 0.5 ) * 1.1 + ( c.g - 0.5 ) * 0.7;
		float edge = fwidth( lie ) * 0.75 + 0.035;
		float snow = smoothstep( - edge, edge, lie );
		float pack = smoothstep( 0.0, 1.6, lie );
		vec3 white = mix( vec3( 0.70, 0.75, 0.82 ), vec3( 0.87, 0.90, 0.945 ), pack ) * ( 0.93 + 0.12 * b.b );
		snow *= 1.0 - 0.5 * winter * bush * smoothstep( 700.0, 300.0, y );   // among the trees it lies in patches
		col = mix( col, white, snow );
		push = mix( push, vec3( b.r - 0.5, 0.0, b.g - 0.5 ) * 0.28 + jut * 0.22 * ( 1.0 - pack ), snow );
		grass *= 1.0 - snow;

		diffuseColor.rgb = col;
		landN = normalize( n - push * 0.55 );
		landGrass = grass;
		sky *= mix( 0.30, 1.0, m.r ) * mix( 0.72 + 0.5 * hollow, 1.0, max( 1.0 - bare, snow * 0.8 ) );
		landSky = sky * mix( 1.0, 1.6, acFlood );
		landSun = mix( 1.0, texture2D( tSunlit, uv ).r, smoothstep( 250.0, 520.0, length( P.xz ) ) );
		// after sunset the high faces still answer the glow in the west
		float last = acFlood * smoothstep( 420.0, 1300.0, y ) * max( 0.0, dot( landN, normalize( vec3( acSunDir.x, 0.35, acSunDir.z ) ) ) );
		landGlow = col * uAtmo[ 3 ].xyz * vec3( 1.0, 0.72, 0.78 ) * last * 0.55;
	}
`);
}

/** Boulders the ice left behind: layered schist under crusts of lichen, mossy at the foot, dark where the lake wets it. */
export function boulderMaterial(q: QualityPreset, tiles: Tiles, R: ReliefMaps): THREE.MeshLambertMaterial {
  return landMaterial('valley-boulders', q, tiles, R.sun, {}, 'varying vec2 vStone;\nvarying vec3 vStoneN;', /* glsl */`
	{
		vec3 P = vLand, n = normalize( vStoneN ), jut;
		float hollow;
		vec3 col = acRock( P + vStone.x * 7.0, n, 0.05, jut, hollow ) * 1.75;
		vec2 at = P.xz + P.y * vec2( 0.61, -0.47 ) + vStone.x * 5.0;
		vec4 spot = texture2D( tGrain, at * 0.62 ), blot = texture2D( tCanopy, at * 0.34 ), wee = texture2D( tGrain, at * 2.3 );
		float crust = spot.r * 0.55 + blot.b * 0.25 + wee.g * 0.2;
		col = mix( col, vec3( 0.285, 0.300, 0.235 ) * ( 0.75 + 0.5 * wee.r ), smoothstep( 0.50, 0.58, crust ) * 0.72 );
		col = mix( col, vec3( 0.330, 0.165, 0.040 ), smoothstep( 0.60, 0.68, spot.g * 0.6 + wee.b * 0.4 ) * 0.62 );
		float foot = smoothstep( 0.34, 0.02, vStone.y + ( spot.r - 0.5 ) * 0.35 );
		col = mix( col, vec3( 0.034, 0.052, 0.018 ), foot * 0.75 );
		col *= mix( vec3( 1.0 ), vec3( 0.36, 0.37, 0.38 ), 1.0 - smoothstep( 0.03, 0.30 + 0.2 * spot.g, P.y - ${f(LAKE.y)} ) );
		diffuseColor.rgb = col;
		landN = normalize( n - jut * 0.40 );
		landSky = mix( 0.42, 1.0, smoothstep( -0.05, 0.5, vStone.y ) ) * mix( 1.0, 1.6, acFlood * ( 1.0 - acFloodMask( P ) ) );
		landSun = mix( 1.0, texture2D( tSunlit, P.xz * ${f(0.5 / RELIEF_HALF)} + 0.5 ).r, smoothstep( 250.0, 520.0, length( P.xz ) ) );
	}
`, true);
}
