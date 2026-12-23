// Scene-wide shading: one shared uniform block that every material (built-in or custom) reads by reference, and three
// replacement shader chunks.
//
//   lights   directional lights are treated as groups: a light with colour starts a group, the black lights after it
//            are its farther shadow cascades. That gives cascaded sun shadows by day, or up to four separately
//            shadowed floodlight masts by night, with no per-material set-up at all.
//   fog      analytic height fog plus aerial perspective, tinted towards the sun and wavelength dependent, so the far
//            ranges go blue the way they do in the Southern Alps. Applied in linear light, before tone mapping.
//   clouds   slow cloud shadows on the sun light.
//
// Import this module before any material is created.
import * as THREE from 'three';

/** vec4[8], uploaded by reference: see the field map below. */
export const ATMO = new Float32Array(32);
export const atmoUniform = { value: ATMO };

export const atmo = {
  setSun(dir: THREE.Vector3): void { ATMO[0] = dir.x; ATMO[1] = dir.y; ATMO[2] = dir.z; },
  setTime(t: number): void { ATMO[3] = t; },
  get time(): number { return ATMO[3]; },
  /** ground density (1/m), falloff with height (1/m), reference height, ceiling on opacity */
  setFog(density: number, falloff: number, baseY: number, max: number): void { ATMO[4] = density; ATMO[5] = falloff; ATMO[6] = baseY; ATMO[7] = max; },
  setHaze(c: THREE.Color, glowPower: number): void { ATMO[8] = c.r; ATMO[9] = c.g; ATMO[10] = c.b; ATMO[11] = glowPower; },
  setGlow(c: THREE.Color, strength: number): void { ATMO[12] = c.r; ATMO[13] = c.g; ATMO[14] = c.b; ATMO[15] = strength; },
  /** colour of clear air between the eye and the far ranges, and its density (1/m) */
  setAir(c: THREE.Color, density: number): void { ATMO[16] = c.r; ATMO[17] = c.g; ATMO[18] = c.b; ATMO[19] = density; },
  setWind(x: number, z: number, strength: number, gust: number): void { ATMO[20] = x; ATMO[21] = z; ATMO[22] = strength; ATMO[23] = gust; },
  setCloudShadow(strength: number, scale: number): void { ATMO[24] = strength; ATMO[25] = scale; },
  /** floodlight level 0..1, dew/wetness 0..1, warm window glow 0..1 */
  setGround(flood: number, wet: number, windows: number): void { ATMO[28] = flood; ATMO[29] = wet; ATMO[30] = windows; },
};
atmo.setSun(new THREE.Vector3(0.4, 0.7, 0.3).normalize());
atmo.setFog(0.0004, 0.02, 0, 0.98);
atmo.setHaze(new THREE.Color(0.7, 0.8, 0.95), 6);
atmo.setGlow(new THREE.Color(1, 0.9, 0.7), 0.3);
atmo.setAir(new THREE.Color(0.45, 0.62, 0.9), 0.00006);
atmo.setWind(0.8, 0.6, 1, 0);
atmo.setCloudShadow(0, 0.004);

/** GLSL accessors for the block: include in custom ShaderMaterials (with `uAtmo: atmoUniform` in their uniforms). */
export const ATMO_GLSL = /* glsl */`
#ifndef AC_ATMO
#define AC_ATMO
uniform vec4 uAtmo[ 8 ];
#define acSunDir uAtmo[ 0 ].xyz
#define acTime uAtmo[ 0 ].w
#define acWind uAtmo[ 5 ]
#define acFlood uAtmo[ 7 ].x
#define acWet uAtmo[ 7 ].y
#define acWindows uAtmo[ 7 ].z
float acHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
float acNoise( vec2 p ) {
	vec2 i = floor( p ), f = fract( p ), u = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( acHash( i ), acHash( i + vec2( 1.0, 0.0 ) ), u.x ), mix( acHash( i + vec2( 0.0, 1.0 ) ), acHash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}
// light reaching the ground through the drifting cumulus, 0..1
float acCloudShade( vec3 wp ) {
	if ( uAtmo[ 6 ].x < 0.01 ) return 1.0;
	vec2 q = ( wp.xz + acSunDir.xz * ( 900.0 - wp.y ) / max( acSunDir.y, 0.2 ) ) * uAtmo[ 6 ].y + acWind.xy * acTime * 0.012;
	float n = acNoise( q ) * 0.62 + acNoise( q * 2.7 + 5.2 ) * 0.38;
	return 1.0 - uAtmo[ 6 ].x * smoothstep( 0.5, 0.72, n );
}
// floodlit area: the oval and the banks round it, nothing up in the hills
float acFloodMask( vec3 wp ) {
	vec2 d = ( wp.xz - vec2( 10.06, 0.0 ) ) / vec2( 1.12, 1.0 );
	return smoothstep( 118.0, 52.0, length( d ) ) * smoothstep( 40.0, 14.0, wp.y );
}
#endif
`;

export const FOG_GLSL = /* glsl */`
// colour of the air along a world-space direction, and what is left of the surface behind \`dist\` metres of it
vec3 acAerial( vec3 col, vec3 ro, vec3 rd, float dist ) {
	float k = max( uAtmo[ 1 ].y, 1e-5 );
	float h0 = uAtmo[ 1 ].x * exp( - clamp( ( ro.y - uAtmo[ 1 ].z ) * k, -8.0, 40.0 ) );
	float a = rd.y * dist * k;
	float od = h0 * dist * ( abs( a ) > 1e-3 ? ( 1.0 - exp( - clamp( a, -30.0, 60.0 ) ) ) / a : 1.0 );
	float mu = max( dot( rd, acSunDir ), 0.0 );
	vec3 haze = mix( uAtmo[ 2 ].xyz, uAtmo[ 3 ].xyz, clamp( pow( mu, uAtmo[ 2 ].w ) * uAtmo[ 3 ].w, 0.0, 1.0 ) );
	vec3 air = exp( - dist * uAtmo[ 4 ].w * vec3( 0.62, 0.95, 1.5 ) );
	col = col * air + uAtmo[ 4 ].xyz * ( 1.0 - air );
	float f = min( 1.0 - exp( - od ), uAtmo[ 1 ].w );
	return mix( col, haze, f );
}
`;

let installed = false;
export function installShading(): void {
  if (installed) return;
  installed = true;
  const chunk = THREE.ShaderChunk as unknown as Record<string, string>;

  // --- fog: before tone mapping, in linear light -------------------------------------------------------------------
  chunk.fog_pars_vertex = `
#ifdef USE_FOG
	varying vec3 vFogView;
#endif
`;
  chunk.fog_vertex = `
#ifdef USE_FOG
	vFogView = mvPosition.xyz;
#endif
`;
  chunk.fog_pars_fragment = `
${ATMO_GLSL}
#ifdef USE_FOG
	varying vec3 vFogView;
	${FOG_GLSL}
#endif
`;
  chunk.tonemapping_fragment = `
#ifdef USE_FOG
	{
		float acDist = length( vFogView );
		vec3 acDir = ( transpose( mat3( viewMatrix ) ) * vFogView ) / max( acDist, 1e-4 );
		#ifdef AC_ADDITIVE
		gl_FragColor.rgb *= exp( - acDist * ( uAtmo[ 1 ].x + uAtmo[ 4 ].w ) );
		#else
		gl_FragColor.rgb = acAerial( gl_FragColor.rgb, cameraPosition, acDir, acDist );
		#endif
	}
#endif
${chunk.tonemapping_fragment}`;
  chunk.fog_fragment = '';

  // --- directional lights: cascade groups ---------------------------------------------------------------------------
  const src = chunk.lights_fragment_begin;
  const start = src.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  const end = src.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  if (start < 0 || end < start) throw new Error('three.js shader chunk layout changed: lights_fragment_begin');
  chunk.lights_fragment_begin = `${src.slice(0, start)}
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )

	DirectionalLight directionalLight;
	#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
	DirectionalLightShadow directionalLightShadow;
	#endif
	vec3 acWorld = ( ( vec4( geometryPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
	vec3 acColor = vec3( 0.0 ), acDirV = vec3( 0.0, 1.0, 0.0 );
	float acShadow = 1.0, acLeft = 1.0;
	bool acHave = false;
	float acScene = mix( acCloudShade( acWorld ), acFloodMask( acWorld ), step( 0.02, acFlood ) );

	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {

		directionalLight = directionalLights[ i ];

		if ( directionalLight.color.r + directionalLight.color.g + directionalLight.color.b > 0.0 ) {

			if ( acHave ) {

				directLight.color = acColor * acShadow;
				directLight.direction = acDirV;
				directLight.visible = true;
				RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );

			}

			acColor = directionalLight.color * acScene;
			acDirV = directionalLight.direction;
			acShadow = 1.0;
			acLeft = 1.0;
			acHave = true;

		}

		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )

			if ( receiveShadow && acLeft > 0.001 ) {

				vec3 acC = vDirectionalShadowCoord[ i ].xyz;
				vec2 acE = min( acC.xy, 1.0 - acC.xy );
				float acIn = smoothstep( 0.0, 0.07, min( acE.x, acE.y ) ) * step( acC.z, 1.0 ) * step( 0.0, acC.z );

				if ( acIn > 0.0 ) {

					directionalLightShadow = directionalLightShadows[ i ];
					float acS = getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] );
					acShadow -= acLeft * acIn * ( 1.0 - acS );
					acLeft *= 1.0 - acIn;

				}

			}

		#endif

	}
	#pragma unroll_loop_end

	if ( acHave ) {

		directLight.color = acColor * acShadow;
		directLight.direction = acDirV;
		directLight.visible = true;
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );

	}

#endif

${src.slice(end)}`;
  chunk.lights_pars_begin = `${ATMO_GLSL}\n${chunk.lights_pars_begin}`;

  // the block itself: cloneUniforms copies a typed array by reference, so every material sees the same 32 floats
  for (const lib of Object.values(THREE.ShaderLib) as { uniforms: Record<string, unknown> }[]) {
    if (lib?.uniforms) lib.uniforms.uAtmo = atmoUniform;
  }
}

/** Uniforms a custom ShaderMaterial needs for `fog: true` with the shared aerial perspective. */
export function fogUniforms(): Record<string, THREE.IUniform> {
  return { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uAtmo: atmoUniform };
}

export type ShaderPatch = (shader: THREE.WebGLProgramParametersWithUniforms, renderer: THREE.WebGLRenderer) => void;

/**
 * Adds a shader patch to a material without losing earlier ones. `key` identifies the patch in the program cache, so
 * two materials with different patches never share a program.
 */
export function patchMaterial<T extends THREE.Material>(m: T, key: string, patch: ShaderPatch): T {
  const prev = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey;
  const hadPrev = Boolean(m.userData.acPatched);
  m.onBeforeCompile = (shader, renderer) => {
    if (hadPrev) prev.call(m, shader, renderer);
    patch(shader, renderer);
  };
  m.customProgramCacheKey = () => (hadPrev ? prevKey.call(m) : '') + `|${key}`;
  m.userData.acPatched = true;
  return m;
}

/** Replaces a chunk include, failing loudly if the anchor is missing (a silent miss is a lost effect). */
export function inject(src: string, anchor: string, code: string, where: 'before' | 'after' | 'replace' = 'after'): string {
  if (!src.includes(anchor)) throw new Error(`shader anchor not found: ${anchor}`);
  const out = where === 'after' ? `${anchor}\n${code}` : where === 'before' ? `${code}\n${anchor}` : code;
  return src.replace(anchor, () => out);
}
