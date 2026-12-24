// A match put away to be finished another day: everything that carries over from one ball to the next, as plain data.
// Written between balls to this computer's own storage, and nowhere else.
import type { BallCondition } from '../physics/ball-condition.ts';
import type { Fatigue } from '../physics/cricket-bowling.ts';
import type { Match } from '../physics/cricket-rules.ts';
import type { MatchSettings } from './match-controller.ts';
import type { StoryLine } from './narrator.ts';
import { desktop } from '../core/profile.ts';

export interface MatchState {
  settings: MatchSettings; match: Match; ball: BallCondition; pitch: { overs: number; wear: number[] };
  end: 0 | 1; /** innings break rather than between two balls */ over: boolean;
  bowler: number; choosing: boolean; field: { id: string; custom: boolean; spots: [number, number][] }; fatigue: [number, Fatigue][];
}
export interface SavedMatch { version: 1; at: string; part: string; state: MatchState; story: StoryLine[] }

const KEY = 'alpine-cricket-match', NAME = 'match';

/** JSON has no word for a limit that is not there, nor for a ball that was never pitched. */
export const pack = (s: SavedMatch): string => JSON.stringify(s, (_, v: unknown) => (typeof v !== 'number' ? v : Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : `#${v}`));
export function unpack(text: string | null): SavedMatch | null {
  if (!text) return null;
  try {
    const s = JSON.parse(text, (_, v: unknown) => (typeof v === 'string' && /^#(-?Infinity|NaN)$/.test(v) ? Number(v.slice(1)) : v)) as SavedMatch, m = s?.state?.match;
    return s.version === 1 && Array.isArray(m?.innings) && m.innings.length > 0 && !m.done && typeof s.state.settings?.format === 'string' ? s : null;
  } catch { return null; }
}

export function putAway(s: SavedMatch): void {
  const json = pack(s);
  try { localStorage.setItem(KEY, json); } catch { /* full or forbidden: the match goes on without it */ }
  desktop()?.('save_profile', { name: NAME, json }).catch(() => undefined);
}
export async function takeOut(): Promise<SavedMatch | null> {
  const call = desktop();
  let text: string | null = null;
  if (call) { try { text = (await call('load_profile', { name: NAME })) as string | null; } catch { /* the web view's own storage will do */ } }
  if (!text) { try { text = localStorage.getItem(KEY); } catch { /* private windows may refuse */ } }
  return unpack(text);
}
export function forget(): void {
  try { localStorage.removeItem(KEY); } catch { /* nothing was kept */ }
  desktop()?.('save_profile', { name: NAME, json: '{}' }).catch(() => undefined);
}
