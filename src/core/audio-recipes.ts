// The list of synthesised sounds. It is in the order in which they are rendered, those of the match first. This file knows
// nothing of workers or Web Audio, since the worker itself imports it.
import * as crowd from './audio-crowd.ts';
import type { Signal } from './audio-dsp.ts';
import * as match from './audio-match.ts';
import * as nature from './audio-nature.ts';
import { hashString, mulberry32 } from './math.ts';
import type { Rng } from './math.ts';

export interface Recipe {
  /** Different performances of the same sound, so that no two balls sound alike. */
  takes: number;
  /** Sample rate it is worth rendering at; 0 stands for the rate of the output. */
  rate: number;
  stereo?: true;
  /** Stands in for a recording and is only rendered if that cannot be decoded. */
  spare?: true;
  make: (rate: number, rng: Rng) => Signal;
}

const recipe = (takes: number, rate: number, make: Recipe['make'], more: Pick<Recipe, 'stereo' | 'spare'> = {}): Recipe => ({ takes, rate, make, ...more });
const spare = { spare: true } as const;

export const RECIPES = {
  batMiddle: recipe(4, 48000, (r, g) => match.bat(r, g, 'middle')),
  batGood: recipe(4, 48000, (r, g) => match.bat(r, g, 'good')),
  batToe: recipe(3, 48000, (r, g) => match.bat(r, g, 'toe')),
  batSplice: recipe(3, 48000, (r, g) => match.bat(r, g, 'splice')),
  edge: recipe(3, 48000, match.edge),
  pad: recipe(3, 48000, match.pad),
  bouncePitch: recipe(3, 48000, match.bouncePitch),
  bounceGrass: recipe(3, 48000, match.bounceGrass),
  gloves: recipe(3, 48000, match.gloves),
  stumps: recipe(3, 48000, match.stumps),
  clackStump: recipe(4, 48000, match.clackStump),
  clackBail: recipe(4, 48000, match.clackBail),
  fence: recipe(2, 48000, match.fence),
  spikes: recipe(4, 48000, match.spikes),
  throwing: recipe(3, 32000, match.throwing),
  whiz: recipe(2, 32000, match.whiz),
  siren: recipe(1, 32000, match.siren),
  uiMove: recipe(1, 48000, (r, g) => match.tap(r, g, 'move')),
  uiSelect: recipe(1, 48000, (r, g) => match.tap(r, g, 'select')),
  uiBack: recipe(1, 48000, (r, g) => match.tap(r, g, 'back')),
  uiConfirm: recipe(1, 48000, (r, g) => match.tap(r, g, 'confirm')),
  echo: recipe(1, 0, nature.valleyEcho, { stereo: true }),
  chatter: recipe(2, 16000, (r, g) => crowd.chatter(r, g, 18, 9)),
  clapDense: recipe(2, 32000, (r, g) => crowd.clapping(r, g, 90, 4)),
  clapSparse: recipe(2, 32000, (r, g) => crowd.clapping(r, g, 7, 5)),
  ooh: recipe(2, 24000, (r, g) => crowd.ooh(r, g, 26)),
  howzat: recipe(3, 24000, crowd.howzat),
  roar: recipe(3, 24000, (r, g) => crowd.roar(r, g, 34)),
  whistle: recipe(4, 24000, crowd.whistle),
  bellbird: recipe(4, 24000, nature.bellbird),
  tui: recipe(3, 24000, nature.tui),
  magpie: recipe(3, 24000, nature.magpie),
  ruru: recipe(2, 24000, nature.ruru),
  crickets: recipe(1, 24000, (r, g) => nature.crickets(r, g, 8)),
  breeze: recipe(1, 24000, (r, g) => nature.bed(r, g, 'breeze'), spare),
  shore_lap: recipe(1, 24000, (r, g) => nature.bed(r, g, 'shore'), spare),
  waterfall: recipe(1, 24000, (r, g) => nature.bed(r, g, 'falls'), spare),
  rain_bed: recipe(1, 32000, (r, g) => nature.bed(r, g, 'rain'), spare),
  valley_bell: recipe(1, 24000, nature.villageBell, spare),
  foot_grass: recipe(2, 32000, (r, g) => match.footstep(r, g, 'grass'), spare),
  foot_gravel: recipe(2, 32000, (r, g) => match.footstep(r, g, 'gravel'), spare),
  foot_stone: recipe(2, 32000, (r, g) => match.footstep(r, g, 'stone'), spare),
  foot_wood: recipe(2, 32000, (r, g) => match.footstep(r, g, 'wood'), spare),
} satisfies Record<string, Recipe>;

export type SoundName = keyof typeof RECIPES;
export const SOUND_NAMES = Object.keys(RECIPES) as SoundName[];
/** The recorded sounds: `public/audio/<name>.ogg`. */
export const RECORDINGS = SOUND_NAMES.filter((name) => (RECIPES[name] as Recipe).spare);

/** Renders one take, always the same for the same name and number. One signal per channel. */
export function render(name: SoundName, take: number, outputRate: number): Signal[] {
  const r: Recipe = RECIPES[name], rng = mulberry32(hashString(name, take + 1)), rate = r.rate || outputRate;
  return r.stereo ? [r.make(rate, rng), r.make(rate, rng)] : [r.make(rate, rng)];
}

export interface Order { name: SoundName; take: number; rate: number }
export interface Delivery extends Order { channels: Signal[] }
