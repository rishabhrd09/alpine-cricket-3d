// How the trees are drawn. Three materials over the same shapes:
//
//   crown    real geometry for trees near the camera; the vertex shader re-deals each tree's branches and bends it in
//            the wind
//   card     one camera-facing quad per tree for all the rest, cut from pictures of those very shapes taken at start-up,
//            colour and surface normals both, so a card takes the light exactly as the tree it stands in for
//   shade    one sun-facing quad per tree, drawn into the shadow maps only
//
// Each hands over to the next by appearing behind it before it dissolves, so a tree is solid at every moment.
import * as THREE from 'three';
import { ATMO_GLSL, atmoUniform, inject, patchMaterial } from '../core/shading.ts';
import { RELIEF_HALF } from './relief.ts';
import { TREE_KINDS, TREE_SIZE, type TreeKind } from './valley-tree-shapes.ts';
import type { Tiles } from './valley-tiles.ts';

/** Picture sheet: variants of a species side by side, two species to a row. */
export const VARIANTS = 4;
const COLS = VARIANTS * 2, ROWS = Math.ceil(TREE_KINDS.length / 2);
/** Species that never become crowns (too far away for anyone to reach) carry this on top of their number. */
export const FAR_KIND = 8;
/** Room round a crown on its card. */
const PAD = 1.2;

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : String(v));
const HEIGHTS = `float[ ${TREE_KINDS.length} ]( ${TREE_KINDS.map((k) => f(TREE_SIZE[k].h)).join(', ')} )`;
const WIDTHS = `float[ ${TREE_KINDS.length} ]( ${TREE_KINDS.map((k) => f(TREE_SIZE[k].r * 2 * PAD)).join(', ')} )`;

/** How much light a species lets through its foliage. */
const THIN = `float[ ${TREE_KINDS.length} ]( ${TREE_KINDS.map((k) => f({ fir: 0.3, pine: 0.42, beech: 0.95, poplar: 1.15, willow: 1.1, scrub: 0.7 }[k])).join(', ')} )`;

const DEAL_GLSL = /* glsl */`
attribute vec4 aBranch;
float acRand( float a, float b ) { return fract( sin( a * 91.345 + b * 47.853 ) * 4375.85 ); }
// deals one branch out afresh: turned about the trunk, stretched, now and then missing
void acDeal( float seed, inout vec3 p, inout vec3 n ) {
	float id = aBranch.y;
	if ( id <= 0.0 ) return;
	float a = ( acRand( id, seed ) - 0.5 ) * 1.5, c = cos( a ), s = sin( a );
	// ids above one are leaders that carry a good part of the crown: those are never missing
	float k = mix( 0.72, 1.17, acRand( id, seed + 3.7 ) ) * ( id > 1.0 ? 1.0 : step( 0.06, acRand( id, seed + 9.1 ) ) );
	mat2 m = mat2( c, - s, s, c );
	p.xz = m * p.xz * k;
	p.y = aBranch.x + ( p.y - aBranch.x ) * k;
	n.xz = m * n.xz;
}
`;

const SWAY_GLSL = /* glsl */`
// wind at a tree: the whole of it leans and springs back, its branches bob, its leaves shiver
vec3 acSway( vec3 p, vec3 base, float seed, float reach ) {
	float gust = acNoise( base.xz * 0.012 - acWind.xy * acTime * 0.13 );
	float w = acWind.z * ( 0.30 + 1.15 * gust * gust ), t = acTime, q = seed * 6.2831;
	float h = max( p.y, 0.0 ) * 0.045;
	vec3 d = vec3( acWind.x, 0.0, acWind.y ) * w * h * sqrt( h ) * ( 0.42 + 0.20 * sin( t * 1.15 + q ) + 0.09 * sin( t * 2.7 + q * 3.0 ) );
	float b = reach * reach * w;
	d.y += b * 0.16 * sin( t * 1.9 + q + p.x * 0.35 + p.z * 0.31 + p.y * 0.23 );
	d.xz += b * 0.07 * vec2( sin( t * 2.6 + q + p.y * 0.7 ), cos( t * 2.3 + q * 2.0 + p.y * 0.6 ) );
	return d;
}
vec3 acTint( float tone, float seed ) {
	vec3 c = mix( vec3( 0.76, 0.90, 0.98 ), vec3( 1.20, 1.12, 0.84 ), min( tone, 1.0 ) ) * ( 0.84 + 0.32 * fract( seed * 37.7 ) );
	return mix( c, vec3( 2.05, 1.30, 0.40 ), max( tone - 1.0, 0.0 ) );   // above one: turning gold
}
// x light within the crown's stand, y mountain shadow, z what is left of the sky's light away from the floodlights
vec3 acSite( vec3 base, float h, float dense ) {
	float sun = mix( 1.0, textureLod( tSunlit, base.xz * ${f(0.5 / RELIEF_HALF)} + 0.5, 0.0 ).r, smoothstep( 250.0, 520.0, length( base.xz ) ) );
	return vec3( mix( 1.0, smoothstep( -0.25, 0.85, h ), dense ), sun, mix( 1.0, 1.7, acFlood * ( 1.0 - acFloodMask( base + vec3( 0.0, 6.0, 0.0 ) ) ) ) );
}
`;

const DITHER_GLSL = /* glsl */`
// snow caught on whatever faces up, more at the ends of the boughs
vec3 acFrost( vec3 c, vec3 viewN, vec2 at, float outer ) {
	float k = uAtmo[ 6 ].z;
	if ( k < 0.01 ) return c;
	float up = dot( viewN, viewMatrix[ 1 ].xyz );
	return mix( c, vec3( 0.62, 0.67, 0.74 ), k * 0.72 * smoothstep( 0.30, 1.0, up + 0.35 * outer - 0.25 + 0.3 * ( acNoise( at ) - 0.5 ) ) );
}
float acDither() { return fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ); }
`;

/** Leaves are lit as a mass, softly from the front, and glow when the sun stands behind them. */
export const LEAF_LIGHT_GLSL = /* glsl */`
float leafLight = 1.0, leafThin = 1.0, leafSun = 1.0, leafSky = 1.0;
void RE_Direct_Leaf( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
	float nl = dot( geometryNormal, directLight.direction );
	float front = mix( max( nl, 0.0 ), clamp( nl * 0.80 + 0.20, 0.0, 1.0 ), leafThin );
	float ahead = max( - dot( geometryViewDir, directLight.direction ), 0.0 );
	ahead *= ahead;
	float glow = leafThin * ( 0.10 * ( 1.0 - front ) + 0.72 * ahead * ahead * ( 0.3 + 0.7 * leafLight ) );
	vec3 irradiance = directLight.color * leafSun * ( front * mix( 0.38, 1.05, leafLight ) + glow * vec3( 1.20, 1.18, 0.42 ) );
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Leaf
`;
/** Sky light within the crown, and a little of the sun's that has bounced about between leaves before it gets here. */
export const LEAF_SKY_GLSL = /* glsl */`
	reflectedLight.indirectDiffuse *= mix( 0.62, 1.25, leafLight ) * leafSky;
	reflectedLight.indirectDiffuse += directionalLights[ 0 ].color * material.diffuseColor * 0.070 * leafSun * mix( 0.5, 1.0, leafLight ) * ( 1.0 - acFlood );
`;

export interface TreeMaterials {
  crown: THREE.MeshLambertMaterial;
  card: THREE.MeshLambertMaterial;
  shade: THREE.ShaderMaterial;
  /** main eye (xyz) and lens factor (w); where a card starts to show and where it is whole, metres through a 45 degree lens */
  eye: THREE.Vector4;
  range: THREE.Vector2;
  dispose(): void;
}

export function treeMaterials(sheet: THREE.Texture, tiles: Tiles, sun: THREE.Texture, pictures: TreePictures): TreeMaterials {
  const eye = new THREE.Vector4(0, 0, 0, 1), range = new THREE.Vector2(90, 110);

  const crown = patchMaterial(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), 'valley-crown', (s) => {
    Object.assign(s.uniforms, { tSheet: { value: sheet }, tCrag: { value: tiles.crag }, tGrain: { value: tiles.grain }, tSunlit: { value: sun } });
    s.vertexShader = inject(s.vertexShader, '#include <common>', `${ATMO_GLSL}
attribute vec4 iPlace, iLook;
attribute float iFade;
uniform sampler2D tSunlit;
varying vec2 vLeafUv;
varying float vFade;
varying vec4 vLeaf;
varying vec3 vTint;
${DEAL_GLSL}${SWAY_GLSL}`);
    s.vertexShader = inject(s.vertexShader, '#include <beginnormal_vertex>', /* glsl */`
	vec3 objectNormal = normal, acPos = position;
	{
		float seed = fract( iLook.y ), h = acPos.y / ${HEIGHTS}[ int( iLook.y ) ];
		acDeal( seed, acPos, objectNormal );
		float c = cos( iLook.x ), s = sin( iLook.x );
		mat2 m = mat2( c, - s, s, c );
		acPos.xz = m * acPos.xz * mix( 0.86, 1.14, fract( seed * 13.7 ) );
		acPos *= iPlace.w;
		objectNormal.xz = m * objectNormal.xz;
		acPos += acSway( acPos, iPlace.xyz, seed, aBranch.y > 0.0 ? aBranch.w : 0.0 ) + iPlace.xyz;
		vec3 site = acSite( iPlace.xyz, h, iLook.w );
		vLeafUv = uv;
		vFade = iFade;
		vLeaf = vec4( aBranch.z * site.x, site.yz, ${THIN}[ int( iLook.y ) ] );
		vTint = acTint( iLook.z, seed );
	}`, 'replace');
    s.vertexShader = inject(s.vertexShader, '#include <begin_vertex>', 'vec3 transformed = acPos;', 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <lights_lambert_pars_fragment>', `
uniform sampler2D tSheet, tCrag, tGrain;
varying vec2 vLeafUv;
varying float vFade;
varying vec4 vLeaf;
varying vec3 vTint;
${DITHER_GLSL}${LEAF_LIGHT_GLSL}`);
    s.fragmentShader = inject(s.fragmentShader, '#include <color_fragment>', /* glsl */`
	{
		if ( vFade < 1.0 && acDither() >= vFade ) discard;
		if ( vLeafUv.x > 9.0 ) {
			float kind = floor( vLeafUv.x * 0.1 );
			vec2 b = vec2( vLeafUv.x - kind * 10.0, vLeafUv.y );
			// whole numbers round the trunk, so the bark closes on itself
			vec4 c = texture2D( tCrag, b * vec2( 2.0, 0.42 ) ), e = texture2D( tGrain, b * vec2( 1.0, 0.3 ) ), o = texture2D( tCrag, b * vec2( 5.0, 1.3 ) );
			c = c * 0.6 + o * 0.4;
			vec3 bark = kind < 1.5 ? vec3( 0.088, 0.068, 0.054 ) : kind < 2.5 ? vec3( 0.165, 0.092, 0.058 ) : kind < 3.5 ? vec3( 0.074, 0.067, 0.062 ) : kind < 4.5 ? vec3( 0.178, 0.156, 0.118 ) : vec3( 0.118, 0.096, 0.070 );
			diffuseColor.rgb = mix( bark * ( 0.22 + 1.25 * c.b ), vec3( 0.095, 0.110, 0.060 ), smoothstep( 0.62, 0.80, e.g ) * 0.5 ) * ( 0.45 + 0.55 * c.a );
			leafThin = 0.0;
		} else {
			vec4 t = texture2D( tSheet, vLeafUv );
			// a spray right before the lens would be seen for the flat thing it is
			if ( t.a < 0.5 || acDither() < smoothstep( 1.8, 1.2, length( vViewPosition ) ) ) discard;
			diffuseColor.rgb = acFrost( t.rgb * vTint, normalize( vNormal ), vLeafUv * 5.0, vLeaf.x );
			leafThin = vLeaf.w;
		}
		leafLight = vLeaf.x;
		leafSun = vLeaf.y;
		leafSky = vLeaf.z;
	}`);
    // a crown is a volume: its normals never flip with the side of the card one happens to see
    s.fragmentShader = inject(s.fragmentShader, '#include <normal_fragment_maps>', 'normal = normalize( vNormal );');
    s.fragmentShader = inject(s.fragmentShader, '#include <lights_fragment_end>', LEAF_SKY_GLSL);
  });
  crown.name = 'valley-crown';

  const card = patchMaterial(new THREE.MeshLambertMaterial(), 'valley-card', (s) => {
    Object.assign(s.uniforms, { tColour: { value: pictures.colour.texture }, tNormal: { value: pictures.normal.texture }, tSunlit: { value: sun }, uEye: { value: eye }, uRange: { value: range } });
    s.vertexShader = inject(s.vertexShader, '#include <common>', `${ATMO_GLSL}
attribute vec4 aCard;          // scale, species + seed, tone, stand
uniform sampler2D tSunlit;
uniform vec4 uEye;
uniform vec2 uRange;
varying vec2 vLeafUv;
varying vec3 vFace, vTint;
varying vec4 vLeaf;
${SWAY_GLSL}`);
    s.vertexShader = inject(s.vertexShader, '#include <beginnormal_vertex>', /* glsl */`
	vec3 objectNormal = vec3( 0.0, 1.0, 0.0 ), acPos = position;
	{
		int corner = gl_VertexID & 3, who = int( aCard.y );
		float seed = fract( aCard.y ), shown = 1.0;
		if ( who < ${FAR_KIND} ) shown = smoothstep( uRange.x, uRange.y, distance( uEye.xyz, position ) * uEye.w );
		else who -= ${FAR_KIND};
		float u = ( corner & 1 ) == 0 ? -0.5 : 0.5, v = corner > 1 ? 1.0 : 0.0;
		vec3 to = normalize( cameraPosition - position );
		vec2 face = normalize( to.xz + vec2( 1e-5, 0.0 ) );
		float tall = ${HEIGHTS}[ who ] * aCard.x;
		if ( shown > 0.0 ) {
			// seen from above, a card leans back a little to show its crown
			vec3 up = normalize( vec3( 0.0, 1.0, 0.0 ) - to * max( to.y, 0.0 ) * 0.55 );
			vec3 p = up * ( v * 1.06 - 0.03 ) * tall + vec3( face.y, 0.0, - face.x ) * u * ${WIDTHS}[ who ] * aCard.x * mix( 0.86, 1.14, fract( seed * 13.7 ) );
			acPos += p + acSway( p, position, seed, 0.0 );
		}
		float pick = floor( seed * ${VARIANTS}.0 ), flip = step( 0.5, fract( seed * 91.7 ) );
		vLeafUv = ( vec2( pick + float( who & 1 ) * ${VARIANTS}.0, float( who >> 1 ) ) + vec2( mix( u, - u, flip ) + 0.5, v ) ) / vec2( ${f(COLS)}, ${f(ROWS)} );
		vFace = vec3( face, ${THIN}[ who ] );
		vec3 site = acSite( position, v, aCard.w );
		vLeaf = vec4( site, shown + 2.0 * flip );
		vTint = acTint( aCard.z, seed );
	}`, 'replace');
    s.vertexShader = inject(s.vertexShader, '#include <begin_vertex>', 'vec3 transformed = acPos;', 'replace');
    s.fragmentShader = inject(s.fragmentShader, '#include <lights_lambert_pars_fragment>', `
uniform sampler2D tColour, tNormal;
varying vec2 vLeafUv;
varying vec3 vFace, vTint;
varying vec4 vLeaf;
vec3 cardN = vec3( 0.0, 1.0, 0.0 );
${DITHER_GLSL}${LEAF_LIGHT_GLSL}`);
    s.fragmentShader = inject(s.fragmentShader, '#include <color_fragment>', /* glsl */`
	{
		float flip = step( 1.5, vLeaf.w ), shown = vLeaf.w - 2.0 * flip;
		if ( shown < 1.0 && acDither() >= shown ) discard;
		vec4 c = texture2D( tColour, vLeafUv );
		// averaged alpha thins as the picture shrinks: ask less of it the further away the tree is
		vec2 px = fwidth( vLeafUv ) * vec2( ${f(COLS)}, ${f(ROWS)} );
		if ( c.a < mix( 0.5, 0.28, smoothstep( 0.008, 0.08, max( px.x, px.y ) ) ) ) discard;
		// a shrunken picture has mixed the rim of the crown with the empty space round it; taking that share out again
		// keeps a dark line from running round every tree on a far slope
		vec4 n = texture2D( tNormal, vLeafUv );
		c.rgb /= c.a; n /= c.a;
		vec3 v = n.xyz * 2.0 - 1.0;
		v.x *= 1.0 - 2.0 * flip;
		// from far off a wood is a cloth of crowns, not a heap of balls: each turns its lit side to the eye and to the sky
		v = mix( v, vec3( v.x * 0.4, abs( v.y ) * 0.7 + 0.3, 0.6 ), 0.65 * smoothstep( 0.012, 0.07, max( px.x, px.y ) ) );
		cardN = normalize( vec3( vFace.y, 0.0, - vFace.x ) * v.x + vec3( 0.0, v.y, 0.0 ) + vec3( vFace.x, 0.0, vFace.y ) * v.z );
		diffuseColor.rgb = acFrost( c.rgb * c.rgb * vTint, normalize( ( viewMatrix * vec4( cardN, 0.0 ) ).xyz ), vLeafUv * 40.0, n.a );
		leafLight = n.a * vLeaf.x;
		leafThin = vFace.z;
		leafSun = vLeaf.y;
		leafSky = vLeaf.z;
	}`);
    s.fragmentShader = inject(s.fragmentShader, '#include <normal_fragment_maps>', 'normal = normalize( ( viewMatrix * vec4( cardN, 0.0 ) ).xyz );');
    s.fragmentShader = inject(s.fragmentShader, '#include <lights_fragment_end>', LEAF_SKY_GLSL);
  });
  card.name = 'valley-card';
  card.side = THREE.DoubleSide;

  // Double-sided on purpose: the shadow pass writes the opposite side into this very material before every map, and a
  // one-sided card would vanish from every other cascade.
  const shade = new THREE.ShaderMaterial({
    name: 'valley-shade', side: THREE.DoubleSide, uniforms: { tColour: { value: pictures.colour.texture }, uAtmo: atmoUniform },
    vertexShader: /* glsl */`
attribute vec4 aCard;
varying vec2 vLeafUv;
void main() {
	int corner = gl_VertexID & 3, who = int( aCard.y ) & 7;
	float seed = fract( aCard.y ), u = ( corner & 1 ) == 0 ? -0.5 : 0.5, v = corner > 1 ? 1.0 : 0.0;
	// the third row of the view matrix points from the shadow camera's subject back to its light
	vec2 face = normalize( vec2( viewMatrix[ 0 ][ 2 ], viewMatrix[ 2 ][ 2 ] ) + vec2( 1e-5, 0.0 ) );
	vec3 p = position + vec3( 0.0, ( v * 1.06 - 0.03 ) * ${HEIGHTS}[ who ] * aCard.x, 0.0 )
		+ vec3( face.y, 0.0, - face.x ) * u * ${WIDTHS}[ who ] * aCard.x * mix( 0.86, 1.14, fract( seed * 13.7 ) );
	vLeafUv = ( vec2( floor( seed * ${VARIANTS}.0 ) + float( who & 1 ) * ${VARIANTS}.0, float( who >> 1 ) ) + vec2( u + 0.5, v ) ) / vec2( ${f(COLS)}, ${f(ROWS)} );
	gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
}`,
    fragmentShader: /* glsl */`
uniform sampler2D tColour;
varying vec2 vLeafUv;
void main() {
	// sharper than the map asks for: trunks and twigs would average away
	if ( texture2D( tColour, vLeafUv, -2.0 ).a < 0.42 ) discard;
	gl_FragColor = vec4( 1.0 );
}`,
  });

  return { crown, card, shade, eye, range, dispose: () => { crown.dispose(); card.dispose(); shade.dispose(); } };
}

export interface TreePictures { colour: THREE.WebGLRenderTarget; normal: THREE.WebGLRenderTarget; dispose(): void }

/** Takes the pictures the cards are cut from: four trees of each species, colour and normals. `w` = pixels across one tree. */
export function takeTreePictures(renderer: THREE.WebGLRenderer, shapes: Record<TreeKind, THREE.BufferGeometry>, sheet: THREE.Texture, tiles: Tiles, w: number, anisotropy: number): TreePictures {
  const make = (name: string): THREE.WebGLRenderTarget => {
    const t = new THREE.WebGLRenderTarget(w * COLS, w * 2 * ROWS, { minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, anisotropy: Math.min(4, anisotropy) });
    t.texture.name = name;
    t.scissorTest = true;
    return t;
  };
  const colour = make('valley-tree-colour'), normal = make('valley-tree-normal');
  const uniforms = { tSheet: { value: sheet }, tCrag: { value: tiles.crag }, uSeed: { value: 0 }, uPass: { value: 0 } };
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, toneMapped: false, uniforms,
    vertexShader: `${DEAL_GLSL}
uniform float uSeed;
varying vec2 vLeafUv;
varying vec3 vN;
varying float vLight;
void main() {
	vec3 p = position, n = normal;
	acDeal( uSeed, p, n );
	float c = cos( uSeed * 40.0 ), s = sin( uSeed * 40.0 );
	mat2 m = mat2( c, - s, s, c );
	p.xz = m * p.xz; n.xz = m * n.xz;
	vLeafUv = uv; vN = n; vLight = aBranch.z;
	gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
}`,
    fragmentShader: /* glsl */`
uniform sampler2D tSheet, tCrag;
uniform float uPass;
varying vec2 vLeafUv;
varying vec3 vN;
varying float vLight;
void main() {
	vec3 col = vec3( 0.10, 0.082, 0.064 ) * ( 0.4 + texture2D( tCrag, vLeafUv * vec2( 0.42, 0.16 ) ).b );
	if ( vLeafUv.x < 9.0 ) {
		vec4 t = texture2D( tSheet, vLeafUv );
		if ( t.a < 0.5 ) discard;
		col = t.rgb;
	}
	// square roots: dark greens would band in eight linear bits
	gl_FragColor = uPass < 0.5 ? vec4( sqrt( col ), 1.0 ) : vec4( normalize( vN ) * 0.5 + 0.5, vLight );
}`,
  });
  const scene = new THREE.Scene(), mesh = new THREE.Mesh(shapes.fir, mat), cam = new THREE.OrthographicCamera();
  mesh.frustumCulled = false;
  scene.add(mesh);
  const was = renderer.getRenderTarget(), tint = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha(), auto = renderer.autoClear;
  renderer.autoClear = true;
  for (const [pass, target] of [colour, normal].entries()) {
    uniforms.uPass.value = pass;
    TREE_KINDS.forEach((kind, k) => {
      const { h, r } = TREE_SIZE[kind];
      mesh.geometry = shapes[kind];
      cam.left = -r * PAD; cam.right = r * PAD; cam.bottom = -0.03 * h; cam.top = 1.03 * h; cam.near = 0.1; cam.far = 100;
      cam.position.set(0, 0, 50);
      cam.updateProjectionMatrix();
      // empty texels are nothing at all, so that the share of the crown in a shrunken texel can be divided out again
      renderer.setClearColor(0x000000, 0);
      for (let v = 0; v < VARIANTS; v++) {
        const x = (v + (k & 1) * VARIANTS) * w, y = (k >> 1) * w * 2;
        uniforms.uSeed.value = (v + 0.5) / VARIANTS;
        target.viewport.set(x, y, w, w * 2);
        target.scissor.set(x, y, w, w * 2);
        target.texture.generateMipmaps = k === TREE_KINDS.length - 1 && v === VARIANTS - 1;
        renderer.setRenderTarget(target);
        renderer.render(scene, cam);
      }
    });
  }
  renderer.setRenderTarget(was);
  renderer.setClearColor(tint, alpha);
  renderer.autoClear = auto;
  mat.dispose();
  return { colour, normal, dispose: () => { colour.dispose(); normal.dispose(); } };
}
