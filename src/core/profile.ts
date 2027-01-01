// What the game remembers between visits: settings, the last match set up, and a career. In a browser that is
// localStorage; the desktop app keeps a second copy as a file in the system's own app-data folder.
import type { QualityName } from './quality.ts';
import { isQuality } from './quality.ts';
import type { AssistLevel, BallSpeed, MatchSettings } from '../gameplay/match-controller.ts';

/** The cameras one can play from. */
const STANDS = ['broadcast', 'chase', 'helmet', 'bowler', 'stump', 'spider', 'ball', 'square'] as const;
export type Stand = (typeof STANDS)[number];

export interface Settings {
  quality: QualityName | 'auto';
  volume: { master: number; sfx: number; crowd: number; ambience: number; ui: number };
  assist: AssistLevel; ballSpeed: BallSpeed; difficulty: number; autoRun: boolean; /** batters out to hit everything, in anything but a Test */ attack: boolean;
  batCamera: Stand; bowlCamera: Stand; /** the camera goes after the ball when it has been hit */ follow: boolean;
  /** cuts to the umpire, the huddle and slow motion when the ball is dead */ television: boolean; replays: boolean;
  trail: boolean; /** how large the ball is drawn while playing: its true size, easy to follow, or large */ ball: 'true' | 'clear' | 'large'; hints: boolean; /** a sentence on every ball: written, read aloud by a voice of this computer, or not at all */ commentary: 'written' | 'spoken' | 'off';
  /** size of the interface */ scale: number;
}
export interface Career {
  matches: number; won: number; lost: number; tied: number;
  runs: number; balls: number; outs: number; fours: number; sixes: number; best: number; fifties: number; hundreds: number;
  overs: number; conceded: number; wickets: number; bestBowling: [number, number];
  history: { at: string; format: string; us: string; them: string; result: string }[];
}
/** The Test challenge: the sides last chosen, and the most stars won in each scenario. */
export interface ChallengeBook { us: string; them: string; stars: Record<string, number> }
export interface Profile { version: 1; settings: Settings; setup: Partial<MatchSettings>; career: Career; challenge: ChallengeBook }

export const DEFAULTS: Settings = {
  quality: 'auto', volume: { master: 0.9, sfx: 1, crowd: 0.85, ambience: 0.8, ui: 0.7 }, assist: 'arcade', ballSpeed: 'real', difficulty: 0.5, autoRun: true, attack: false,
  batCamera: 'chase', bowlCamera: 'bowler', follow: true, television: true, replays: true, trail: true, ball: 'clear', hints: true, commentary: 'written', scale: 1,
};
const NO_CAREER: Career = { matches: 0, won: 0, lost: 0, tied: 0, runs: 0, balls: 0, outs: 0, fours: 0, sixes: 0, best: 0, fifties: 0, hundreds: 0, overs: 0, conceded: 0, wickets: 0, bestBowling: [0, 0], history: [] };
const KEY = 'alpine-cricket/profile', NAME = 'career';

type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
export const desktop = (): Invoke | null => (globalThis as { __TAURI__?: { core?: { invoke?: Invoke } } }).__TAURI__?.core?.invoke ?? null;
export const onDesktop = (): boolean => desktop() !== null;

const num = (v: unknown, d: number, lo = -Infinity, hi = Infinity): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const one = <T extends string>(v: unknown, all: readonly T[], d: T): T => (all.includes(v as T) ? (v as T) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);

function readChallenge(v: unknown): ChallengeBook {
  const c = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>, stars = (c.stars && typeof c.stars === 'object' ? c.stars : {}) as Record<string, unknown>, name = (x: unknown, d: string): string => (typeof x === 'string' && x ? x : d);
  return { us: name(c.us, 'ind'), them: name(c.them, 'aus'), stars: Object.fromEntries(Object.entries(stars).map(([k, n]) => [k, Math.round(num(n, 0, 0, 3))])) };
}
/** Whatever was saved, by whichever version, as a profile that can be trusted. */
export function readProfile(text: string | null): Profile {
  let raw: Record<string, unknown> = {};
  try { const v: unknown = text ? JSON.parse(text) : {}; if (v && typeof v === 'object' && !Array.isArray(v)) raw = v as Record<string, unknown>; } catch { /* start afresh */ }
  const s = (raw.settings ?? {}) as Record<string, unknown>, vol = (s.volume ?? {}) as Record<string, unknown>, c = (raw.career ?? {}) as Record<string, unknown>, D = DEFAULTS;
  const best = Array.isArray(c.bestBowling) ? c.bestBowling : [0, 0];
  return {
    version: 1,
    settings: {
      quality: isQuality(s.quality) ? s.quality : 'auto', volume: { master: num(vol.master, D.volume.master, 0, 1), sfx: num(vol.sfx, D.volume.sfx, 0, 1), crowd: num(vol.crowd, D.volume.crowd, 0, 1), ambience: num(vol.ambience, D.volume.ambience, 0, 1), ui: num(vol.ui, D.volume.ui, 0, 1) },
      assist: one(s.assist, ['arcade', 'authentic', 'raw'], D.assist), ballSpeed: one(s.ballSpeed, ['real', 'easy', 'slow'], D.ballSpeed), difficulty: num(s.difficulty, D.difficulty, 0, 1), autoRun: bool(s.autoRun, D.autoRun), attack: bool(s.attack, D.attack),
      batCamera: one(s.batCamera, STANDS, D.batCamera), bowlCamera: one(s.bowlCamera, STANDS, D.bowlCamera), follow: bool(s.follow, D.follow),
      television: bool(s.television, D.television), replays: bool(s.replays, D.replays), trail: bool(s.trail, D.trail), ball: one(s.ball, ['true', 'clear', 'large'], D.ball), hints: bool(s.hints, D.hints), commentary: one(s.commentary, ['written', 'spoken', 'off'], D.commentary), scale: num(s.scale, 1, 0.75, 1.4),
    },
    setup: raw.setup && typeof raw.setup === 'object' ? (raw.setup as Partial<MatchSettings>) : {},
    challenge: readChallenge(raw.challenge),
    career: {
      ...Object.fromEntries(Object.entries(NO_CAREER).filter(([, v]) => typeof v === 'number').map(([k, v]) => [k, num(c[k], v as number, 0)])) as unknown as Career,
      bestBowling: [num(best[0], 0, 0), num(best[1], 0, 0)], history: Array.isArray(c.history) ? (c.history as Career['history']).filter((x) => x && typeof x.result === 'string').slice(0, 30) : [],
    },
  };
}

export async function loadProfile(): Promise<Profile> {
  let text: string | null = null;
  const call = desktop();
  if (call) { try { text = (await call('load_profile', { name: NAME })) as string | null; } catch { /* fall back to the web view's own storage */ } }
  if (!text) { try { text = localStorage.getItem(KEY); } catch { /* private windows may refuse */ } }
  return readProfile(text);
}

let waiting: ReturnType<typeof setTimeout> | undefined;
/** Saves soon; many changes in a row are written once. */
export function saveProfile(p: Profile): void {
  clearTimeout(waiting);
  waiting = setTimeout(() => {
    const json = JSON.stringify(p);
    try { localStorage.setItem(KEY, json); } catch { /* nothing more can be done */ }
    desktop()?.('save_profile', { name: NAME, json }).catch(() => undefined);
  }, 300);
}

/** Whole window or not: the desktop's own window, or the browser's fullscreen. */
export async function toggleFullscreen(): Promise<void> {
  const call = desktop();
  if (call) { await call('toggle_fullscreen').catch(() => undefined); return; }
  if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
  else await document.documentElement.requestFullscreen?.().catch(() => undefined);
}

/** Two bowling figures: more wickets first, then fewer runs. */
export const betterFigures = (a: [number, number], b: [number, number]): boolean => a[0] > b[0] || (a[0] === b[0] && a[0] > 0 && a[1] < b[1]);
