// The state of the game as a captain sees it: how fast to score, how much a wicket is worth, what the field may be.
import { clamp, clamp01, lerp, smooth } from '../core/math.ts';
import { fieldPhase, innings } from '../physics/cricket-rules.ts';
import type { Format, FormatId, Match } from '../physics/cricket-rules.ts';

export interface Situation {
  format: Format;
  balls: number; ballsLeft: number; over: number;
  wickets: number; wicketsLeft: number;
  /** runs still wanted, or null when setting a total */ need: number | null;
  /** runs an over wanted from here, or the going rate for the format */ rate: number;
  /** fielders allowed outside the circle */ out: number;
  powerplay: boolean; death: boolean; limited: boolean;
  /** 0 batting for tomorrow to 1 swinging at everything */ tempo: number;
  /** runs a wicket is worth right now */ wicketCost: number;
}

const PAR: Record<FormatId, number> = { nets: 4.5, superover: 14, t5: 11.5, t10: 10.4, t20: 8.4, odi: 5.7, test: 3.2, chase: 10, freeroam: 0 };
const TEMPO: Record<FormatId, number> = { nets: 0.42, superover: 1, t5: 0.86, t10: 0.8, t20: 0.66, odi: 0.31, test: 0.21, chase: 0.8, freeroam: 0 };

export function situation(m: Match): Situation {
  const i = innings(m), f = m.format, limited = Number.isFinite(f.overs) && f.id !== 'nets', total = f.overs * 6;
  const ballsLeft = limited ? Math.max(1, total - i.balls) : Infinity, wicketsLeft = Math.min(f.wickets, 10) - i.wickets, ph = fieldPhase(f, i.balls), over = Math.floor(i.balls / 6);
  const need = i.target === null ? null : Math.max(0, i.target - i.runs), par = PAR[f.id];
  let rate = need !== null && limited ? (need * 6) / ballsLeft : par, tempo = TEMPO[f.id];
  const u = limited ? i.balls / total : 0, powerplay = limited && ph.name.startsWith('Powerplay') && ph.out <= 2, death = limited && u > 0.8 && f.overs >= 10;
  if (limited) {
    // steady through the middle, everything at the end
    if (f.overs >= 10) tempo += powerplay ? 0.05 : death ? lerp(0.12, 0.3, smooth(0.8, 1, u)) : -0.05;
    if (need !== null) tempo += clamp((rate - par) / 9, -0.35, 0.35);
    // wickets in hand buy freedom
    tempo += clamp((wicketsLeft - 10 * (1 - u) - 0.5) * 0.04, -0.2, 0.18);
  } else if (f.id === 'test' && need !== null) tempo += need < 90 ? 0.12 : 0;
  tempo = clamp(tempo, 0.04, 1);
  if (!Number.isFinite(rate)) rate = par;
  const wicketCost = lerp(34, 5.5, Math.pow(tempo, 0.75)) * (limited ? clamp(0.55 + 0.45 * (ballsLeft / total) * (10 / Math.max(1, wicketsLeft)) * 0.6, 0.35, 1.5) : 1);
  return { format: f, balls: i.balls, ballsLeft, over, wickets: i.wickets, wicketsLeft, need, rate, out: ph.out, powerplay, death, limited, tempo, wicketCost };
}

/** 0 just in to 1 seeing it like a football. */
export const setness = (faced: number): number => clamp01(smooth(0, 26, faced));
