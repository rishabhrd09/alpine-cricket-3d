// Weather laid over whichever of the five lights is on: drizzle that hangs in the floodlights and wets everything, light
// snow, or haze. It only bends what the light has set (sun, sky, fog, wetness, grade) and gives it all back when it
// clears, so play goes on under every one of them.
import * as THREE from 'three';
import { ATMO, atmo } from '../core/shading.ts';
import type { Grade } from '../core/post.ts';
import { damp, lerp } from '../core/math.ts';
import { LOOKS } from './atmosphere.ts';
import type { WorldContext, WorldModule } from './types.ts';
import { Falling, Landing } from './weather-drops.ts';

export type WeatherKind = 'fair' | 'drizzle' | 'snow' | 'haze';
export interface Weather extends WorldModule {
  readonly kind: WeatherKind;
  /** Changes the weather over a few seconds; `amount` 0..1. */
  set(kind: WeatherKind, amount: number): void;
  /** The same at once, for a scene that starts in the rain. */
  jump(kind: WeatherKind, amount: number): void;
}

/** What a kind of weather does at full strength. */
interface Turn {
  fog: number; falloff: number; most: number;
  /** colour of the haze by day and under lamps */
  day: string; dayK: number; night: string; nightK: number; tint: number;
  veil: number; sun: number; ambient: number; wet: number;
  mist: number; base: number; top: number; cover: number;
  saturation: number; exposure: number; contrast: number; wind: number;
}
const TURNS: Record<Exclude<WeatherKind, 'fair'>, Turn> = {
  drizzle: { fog: 0.0011, falloff: 0.012, most: 0.94, day: '#b3bfc9', dayK: 0.66, night: '#59647f', nightK: 0.34, tint: 0.85, veil: 0.9, sun: 0.5, ambient: 1.36, wet: 0.66, mist: 1, base: 22, top: 300, cover: 0.6, saturation: 1.0, exposure: 1.3, contrast: 1.04, wind: 1.5 },
  snow: { fog: 0.0010, falloff: 0.009, most: 0.93, day: '#c6d1de', dayK: 0.74, night: '#66738f', nightK: 0.4, tint: 0.85, veil: 0.92, sun: 0.42, ambient: 1.18, wet: 0.25, mist: 0.75, base: 60, top: 420, cover: 0.55, saturation: 0.9, exposure: 1.12, contrast: 1.02, wind: 0.8 },
  haze: { fog: 0.0009, falloff: 0.008, most: 0.86, day: '#dfe0dc', dayK: 0.8, night: '#5f6a8a', nightK: 0.4, tint: 0.3, veil: 0.22, sun: 0.86, ambient: 1.05, wet: 0, mist: 0.45, base: 8, top: 150, cover: 0.55, saturation: 0.96, exposure: 1.0, contrast: 0.99, wind: 0.6 },
};
/** Drops, flakes, landings. */
const COUNT = { low: [1800, 900, 0], medium: [9000, 2600, 500], high: [20000, 5200, 1100], ultra: [36000, 9000, 2000] } as const;

export function createWeather(ctx: WorldContext): Weather {
  const { engine, atmosphere, quality } = ctx, group = new THREE.Group();
  group.name = 'weather';
  const [drops, flakes, rings] = COUNT[quality.name], falling = new Falling(drops, flakes), landing = rings ? new Landing(rings) : null, late = engine.post.late;
  late.add(falling.mesh);
  if (landing) late.add(landing.mesh);

  let kind: WeatherKind = 'fair', next: WeatherKind = 'fair', aim = 0, now = 0, wet = 0, wantWet = 0, shown = -1, shownWet = -1, gone = false, lines = 540;
  const haze = new THREE.Color(), over = new THREE.Color(), glow = new THREE.Color(), size = new THREE.Vector2();
  const grade: Grade = { exposure: 1, contrast: 1, saturation: 1, tint: [1, 1, 1], lift: [0, 0, 0], vignette: 0, bloom: 0 };

  /** the share of cloud the light from all round was last made for */ let lit = 0;
  /** Bends the light that is on by `k` of the present weather. */
  const apply = (): void => {
    const L = LOOKS[atmosphere.current], t = TURNS[kind === 'fair' ? 'haze' : kind], k = kind === 'fair' ? 0 : now, lamps = L.flood > 0, sun = engine.shadows.lights[0];
    shown = now; shownWet = wet;
    atmo.setFog(lerp(L.fog.density, Math.max(t.fog, L.fog.density), k), lerp(L.fog.falloff, Math.min(t.falloff, L.fog.falloff), k), L.fog.base, lerp(L.fog.max, Math.max(t.most, L.fog.max), k));
    haze.set(L.fog.haze[0]).multiplyScalar(L.fog.haze[1]);
    over.set(lamps ? t.night : t.day).multiplyScalar(lamps ? t.nightK : t.dayK);
    haze.lerp(over, k * t.tint);
    glow.set(L.fog.glow[0]).multiplyScalar(L.fog.glow[1]).lerp(over, k * t.veil * 0.8);
    atmo.setHaze(haze, L.fog.glowPower);
    atmo.setGlow(glow, L.fog.glowMix * (1 - 0.5 * k * t.veil));
    atmo.setWind(0.42, 0.9, L.wind * lerp(1, t.wind, k), 0.5);
    atmo.setCloudShadow(quality.name === 'low' ? 0 : L.cloudShadow * (1 - k * t.veil), 0.0042);
    atmo.setGround(L.flood, Math.max(L.wet, wet), L.windows);
    // snow lying on the slopes and the boughs; the ground below stays green, play goes on
    ATMO[26] = kind === 'snow' ? k : 0;
    atmosphere.sky.setVeil(over.copy(haze).multiplyScalar(lamps ? 0.8 : 1.04), k * t.veil);
    if (!lamps) sun.intensity = L.sun[1] * lerp(1, t.sun, k);
    // under cloud it is grey light that comes from above, not blue: made anew a few times while the weather turns
    const cloud = k * t.veil;
    if (Math.abs(cloud - lit) > 0.2 || ((now === aim || now === 0) && Math.abs(cloud - lit) > 0.004)) { lit = cloud; atmosphere.relight(cloud); }
    engine.scene.environmentIntensity = L.ambient * lerp(1, t.ambient * (lamps ? 1.25 : 1), k);
    Object.assign(grade, L.grade);
    grade.exposure *= lerp(1, lamps ? 1.04 : t.exposure, k); grade.saturation *= lerp(1, t.saturation, k); grade.contrast *= lerp(1, t.contrast, k);
    if (lamps) grade.bloom *= 1 + 0.5 * k;                 // every lamp wears a halo in the wet
    engine.setGrade(grade);
    engine.renderer.setClearColor(haze, 1);
    if (engine.scene.fog) engine.scene.fog.color.copy(haze);
    const film = engine.post.film, mist = film?.mist;
    // dew and old damp do not mirror; rain does, and for a while after it has stopped
    if (film) film.wet.amount = Math.min(1, wet * 1.5);
    if (mist) { mist.amount = Math.max(k * t.mist, L.fog.mist ?? 0); const own = k * t.mist >= (L.fog.mist ?? 0); mist.base = own ? t.base : 4; mist.top = own ? t.top : 70; mist.cover = own ? t.cover : 0.5; }
  };
  atmosphere.onChange(() => { lit = 0; if (!gone) apply(); });
  apply();

  return {
    group,
    get kind() { return next; },
    set(k, amount) { next = k; aim = k === 'fair' ? 0 : Math.min(1, Math.max(0, amount)); wantWet = k === 'fair' ? 0 : TURNS[k].wet * Math.min(1, aim * 1.5); if (now < 0.01) kind = next; },
    jump(k, amount) { this.set(k, amount); kind = next; now = aim; wet = wantWet; apply(); },
    update(dt, _time, camera) {
      // one weather clears before another comes
      const to = kind === next ? aim : 0;
      now = Math.abs(now - to) < 0.002 ? to : damp(now, to, 0.75, dt);
      if (kind !== next && now < 0.02) kind = next;
      // wet in half a minute, dry in five
      wet = Math.abs(wet - wantWet) < 0.002 ? wantWet : damp(wet, wantWet, wantWet > wet ? 0.12 : 0.012, dt);
      if (Math.abs(now - shown) > 0.004 || Math.abs(wet - shownWet) > 0.004 || (now === 0 && shown !== 0)) apply();
      const snow = kind === 'snow', rain = kind === 'drizzle', cam = camera as THREE.PerspectiveCamera;
      if (!snow && !rain) { falling.mesh.visible = false; if (landing) landing.mesh.visible = false; return; }
      lines = engine.renderer.getDrawingBufferSize(size).y;
      const w = ATMO[22] * 1.5;
      falling.aim(cam, lines, snow, now, ATMO[20] * w, ATMO[21] * w, engine.post.film);
      landing?.aim(cam, rain ? now : 0);
    },
    dispose() { gone = true; kind = next = 'fair'; now = wet = 0; apply(); falling.dispose(); landing?.dispose(); },
  };
}
