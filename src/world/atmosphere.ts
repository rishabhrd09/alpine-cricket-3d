// Time of day and weather: five looks that set the sun or the floodlights, the sky and its clouds, the haze, the image
// based lighting and the grade together, so nothing in the scene is ever lit by a different sky from the one above it.
import * as THREE from 'three';
import type { Engine } from '../core/engine.ts';
import { atmo } from '../core/shading.ts';
import type { Grade } from '../core/post.ts';
import type { TimeOfDay } from '../physics/conditions.ts';
import { DEG } from '../core/math.ts';
import { Sky, type SkyLook } from './sky.ts';
import { FIELD, LAKE, SITE } from './site-plan.ts';

export type { TimeOfDay } from '../physics/conditions.ts';

interface Look {
  label: string;
  /** sun: compass azimuth from north (+x) towards east (+z), elevation, degrees */
  az: number;
  el: number;
  sun: [string, number];
  /** share of the image based light */
  ambient: number;
  sky: { zenith: [string, number]; mid: [string, number]; horizon: [string, number]; band: [string, number]; bandPower: number; disc: number; aureole: number; cover: number; density: number; lit: [string, number]; shade: [string, number]; cirrus: number; stars: number; seed: number };
  fog: { density: number; falloff: number; base: number; max: number; haze: [string, number]; glow: [string, number]; glowPower: number; glowMix: number; air: [string, number]; airDensity: number; /** mist lying in the valley, 0..1, Medium and up */ mist?: number };
  wind: number;
  cloudShadow: number;
  wet: number;
  flood: number;
  windows: number;
  /** ground bounce used in the environment map */
  bounce: [string, number];
  grade: Grade;
}

export const LOOKS: Record<TimeOfDay, Look> = {
  morning: {
    label: 'Morning Dew', az: 68, el: 13, sun: ['#ffd6a4', 3.8], ambient: 1.08,
    sky: { zenith: ['#3f78bd', 0.62], mid: ['#8fb9dd', 0.72], horizon: ['#e3e6e2', 0.86], band: ['#ffdcae', 1.05], bandPower: 7, disc: 90, aureole: 1.15, cover: 0.22, density: 0.9, lit: ['#fff0dc', 1.25], shade: ['#a9b9cc', 0.55], cirrus: 0.5, stars: 0, seed: 3.1 },
    fog: { density: 0.0017, falloff: 0.12, base: LAKE.y, max: 0.84, haze: ['#d4dfe4', 0.82], glow: ['#ffdfb4', 1.05], glowPower: 5, glowMix: 0.85, air: ['#8fb4da', 0.68], airDensity: 0.000085 },
    wind: 0.35, cloudShadow: 0, wet: 1, flood: 0, windows: 0.25, bounce: ['#6f8f52', 0.42],
    grade: { exposure: 1.12, contrast: 1.06, saturation: 1.09, tint: [1.0, 1.0, 1.01], lift: [0, 0.002, 0.008], vignette: 0.12, bloom: 0.55 },
  },
  midday: {
    label: 'Midday', az: -42, el: 47, sun: ['#fff1dc', 5.0], ambient: 1.0,
    sky: { zenith: ['#1c5cb6', 0.66], mid: ['#5f9dda', 0.72], horizon: ['#c3dcef', 0.86], band: ['#dbe8f2', 0.9], bandPower: 9, disc: 160, aureole: 0.75, cover: 0.2, density: 1.25, lit: ['#fffaf2', 1.3], shade: ['#9fb4cd', 0.62], cirrus: 0.35, stars: 0, seed: 7.7 },
    fog: { density: 0.00022, falloff: 0.012, base: 0, max: 0.9, haze: ['#c4d9ea', 0.8], glow: ['#fff2dc', 0.95], glowPower: 6, glowMix: 0.4, air: ['#6fa3da', 0.66], airDensity: 0.00006 },
    wind: 0.8, cloudShadow: 0.42, wet: 0, flood: 0, windows: 0, bounce: ['#5f8a3e', 0.62],
    grade: { exposure: 1.08, contrast: 1.07, saturation: 1.1, tint: [1.0, 1.0, 1.0], lift: [0, 0.001, 0.006], vignette: 0.1, bloom: 0.4 },
  },
  golden: {
    label: 'Golden Hour', az: -108, el: 11, sun: ['#ffb977', 5.4], ambient: 1.02,
    sky: { zenith: ['#2f68b4', 0.62], mid: ['#8fb0d2', 0.76], horizon: ['#f6d9b2', 0.98], band: ['#ffa256', 1.15], bandPower: 6.5, disc: 120, aureole: 1.35, cover: 0.25, density: 1.1, lit: ['#ffd0a0', 1.7], shade: ['#8f93b8', 0.62], cirrus: 0.75, stars: 0, seed: 12.4 },
    fog: { density: 0.00042, falloff: 0.07, base: LAKE.y, max: 0.8, haze: ['#f3d3ae', 0.86], glow: ['#ffc07c', 1.3], glowPower: 4, glowMix: 0.8, air: ['#9db2de', 0.62], airDensity: 0.00006 },
    wind: 0.55, cloudShadow: 0.12, wet: 0.15, flood: 0, windows: 0.55, bounce: ['#7f8a3e', 0.5],
    grade: { exposure: 1.26, contrast: 1.07, saturation: 1.12, tint: [1.0, 1.0, 1.012], lift: [0.002, 0.002, 0.014], vignette: 0.12, bloom: 0.62 },
  },
  dusk: {
    label: 'Floodlit Dusk', az: -112, el: -3.5, sun: ['#ff9a5a', 0], ambient: 1.35,
    sky: { zenith: ['#12306e', 0.46], mid: ['#3b66a6', 0.52], horizon: ['#b08fa6', 0.6], band: ['#ff9154', 1.0], bandPower: 7.5, disc: 0, aureole: 0.45, cover: 0.22, density: 1.0, lit: ['#e8938a', 0.5], shade: ['#3d4f80', 0.42], cirrus: 0.6, stars: 0.85, seed: 21.3 },
    fog: { density: 0.0007, falloff: 0.02, base: LAKE.y, max: 0.85, haze: ['#6f7aa2', 0.5], glow: ['#e08a5e', 0.6], glowPower: 3, glowMix: 0.7, air: ['#4a63a0', 0.42], airDensity: 0.00009 },
    wind: 0.4, cloudShadow: 0, wet: 0.45, flood: 1, windows: 1, bounce: ['#5f8a48', 0.5],
    grade: { exposure: 1.16, contrast: 1.05, saturation: 1.08, tint: [0.99, 1.0, 1.02], lift: [0.002, 0.004, 0.014], vignette: 0.16, bloom: 0.85 },
  },
  overcast: {
    label: 'Overcast', az: -24, el: 44, sun: ['#f2f4f6', 1.6], ambient: 1.12,
    sky: { zenith: ['#7f8d9b', 0.6], mid: ['#a2aeb8', 0.68], horizon: ['#c9d0d4', 0.74], band: ['#d0d5d6', 0.74], bandPower: 9, disc: 0, aureole: 0.12, cover: 0.86, density: 0.72, lit: ['#eef1f3', 0.74], shade: ['#7d8b99', 0.52], cirrus: 0, stars: 0, seed: 31.9 },
    fog: { density: 0.00085, falloff: 0.012, base: LAKE.y, max: 0.92, haze: ['#bcc6cd', 0.68], glow: ['#dfe4e6', 0.72], glowPower: 3, glowMix: 0.25, air: ['#93a5b4', 0.56], airDensity: 0.0001 },
    wind: 1.15, cloudShadow: 0, wet: 0.3, flood: 0, windows: 0.4, bounce: ['#566f45', 0.4],
    grade: { exposure: 1.16, contrast: 1.07, saturation: 1.02, tint: [0.99, 1.0, 1.012], lift: [0, 0.002, 0.006], vignette: 0.12, bloom: 0.35 },
  },
};

export const TIMES: readonly TimeOfDay[] = ['morning', 'midday', 'golden', 'dusk', 'overcast'];
export const timeLabel = (t: TimeOfDay): string => LOOKS[t].label;

const col = ([hex, k]: [string, number]): THREE.Color => new THREE.Color(hex).multiplyScalar(k);

export class Atmosphere {
  readonly sky: Sky;
  current: TimeOfDay = 'midday';
  readonly sunDir = new THREE.Vector3(0, 1, 0);
  private readonly engine: Engine;
  private env: THREE.WebGLRenderTarget | null = null;
  private readonly listeners: ((t: TimeOfDay) => void)[] = [];
  /** 0..1: how far the floodlights are on, for lamp glow and light cones. */
  flood = 0;
  windows = 0;

  /** `draft` bakes a quick, soft cloud deck: for the lab and for software rendering. */
  constructor(engine: Engine, draft = false) {
    this.engine = engine;
    this.sky = new Sky(engine.quality, draft);
    engine.scene.add(this.sky.mesh);
  }

  onChange(fn: (t: TimeOfDay) => void): void { this.listeners.push(fn); }

  set(name: TimeOfDay): void {
    const L = LOOKS[name], e = this.engine;
    this.current = name;
    const a = L.az * DEG, el = L.el * DEG;
    this.sunDir.set(Math.cos(el) * Math.cos(a), Math.sin(el), Math.cos(el) * Math.sin(a));
    this.flood = L.flood;
    this.windows = L.windows;

    atmo.setSun(this.sunDir);
    atmo.setFog(L.fog.density, L.fog.falloff, L.fog.base, L.fog.max);
    atmo.setHaze(col(L.fog.haze), L.fog.glowPower);
    atmo.setGlow(col(L.fog.glow), L.fog.glowMix);
    atmo.setAir(col(L.fog.air), L.fog.airDensity);
    atmo.setWind(0.42, 0.9, L.wind, 0.5);
    atmo.setCloudShadow(e.quality.name === 'low' ? 0 : L.cloudShadow, 0.0042);
    atmo.setGround(L.flood, L.wet, L.windows);

    const s = L.sky;
    const look: SkyLook = {
      zenith: col(s.zenith), mid: col(s.mid), horizon: col(s.horizon), band: col(s.band), bandPower: s.bandPower, sunColor: new THREE.Color(L.sun[0]),
      sunDisc: s.disc, aureole: s.aureole, cover: s.cover, density: s.density, cloudLit: col(s.lit), cloudShade: col(s.shade), cirrus: s.cirrus, stars: s.stars,
    };
    this.sky.setLook(look, s.seed);
    this.sky.render(e.renderer);

    if (L.flood > 0) {
      const lamp = new THREE.Color('#f3f6ff');
      e.shadows.setFlood(SITE.masts.map((m) => ({ pos: new THREE.Vector3(m.x, SITE.mastHeight, m.z), color: lamp, intensity: 1.02 })));
    } else e.shadows.setSun(this.sunDir, new THREE.Color(L.sun[0]), L.sun[1]);

    this.look = look;
    this.bakeEnvironment(L, look);
    e.setGrade(L.grade);
    const haze = col(L.fog.haze);
    e.renderer.setClearColor(haze, 1);
    if (e.scene.fog) e.scene.fog.color.copy(haze);
    for (const fn of this.listeners) fn(name);
  }

  private look: SkyLook | null = null;
  /** Light from all round, made again for the sky as it is now: `cloud` is how much of it low cloud has covered. Grass in the shade gives less back. */
  relight(cloud: number): void {
    if (this.look) this.bakeEnvironment(LOOKS[this.current], this.look, 1 - 0.45 * cloud);
  }

  /** Image based light: this sky over this ground, without the sun disc (the directional light carries that). */
  private bakeEnvironment(L: Look, look: SkyLook, sunlit = 1): void {
    const e = this.engine;
    const scene = new THREE.Scene();
    this.sky.setLook({ ...look, sunDisc: 0, stars: 0 }, L.sky.seed);
    const dome = new THREE.Mesh(this.sky.mesh.geometry, this.sky.material);
    dome.frustumCulled = false;
    scene.add(dome);
    // what comes back off the ground is not pure green: blades shine, and there is straw, soil and a pale pitch among them
    const turf = col(L.bounce).multiplyScalar(sunlit), grey = 0.2126 * turf.r + 0.7152 * turf.g + 0.0722 * turf.b;
    turf.lerp(new THREE.Color(grey, grey, grey), 0.5);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(60, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: turf, fog: false }));
    ground.position.y = -1.6;
    scene.add(ground);
    const far = new THREE.Mesh(new THREE.CylinderGeometry(58, 58, 9, 48, 1, true), new THREE.MeshBasicMaterial({ color: turf.clone().lerp(col(L.fog.haze), 0.55), side: THREE.BackSide, fog: false }));
    far.position.y = 0.6;
    scene.add(far);
    const lamps: THREE.Mesh[] = [];
    if (L.flood > 0) {
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(26, 27, 30), fog: false });
      for (const m of SITE.masts) {
        const q = new THREE.Mesh(new THREE.PlaneGeometry(5, 3), mat);
        q.position.set(m.x - FIELD.cx, SITE.mastHeight, m.z).multiplyScalar(0.5);
        q.lookAt(0, 0, 0);
        lamps.push(q);
        scene.add(q);
      }
    }
    const tone = e.renderer.toneMapping;
    e.renderer.toneMapping = THREE.NoToneMapping;
    const pmrem = new THREE.PMREMGenerator(e.renderer);
    const rt = pmrem.fromScene(scene, 0.012, 0.1, 200);
    pmrem.dispose();
    e.renderer.toneMapping = tone;
    this.env?.dispose();
    this.env = rt;
    e.scene.environment = rt.texture;
    e.scene.environmentIntensity = L.ambient;
    this.sky.setLook(look, L.sky.seed);
    for (const m of [ground, far, ...lamps]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
  }

  get environment(): THREE.Texture | null { return this.env?.texture ?? null; }

  dispose(): void { this.env?.dispose(); this.sky.dispose(); }
}
