// The state of the game as a captain sees it: how fast to score, how much a wicket is worth, what the field may be.
import { clamp, clamp01, lerp, smooth } from '../core/math.ts';
import { fieldPhase, innings, lead } from '../physics/cricket-rules.ts';
import type { Format, FormatId, Match } from '../physics/cricket-rules.ts';
import type { BowlingStyle } from '../physics/cricket-bowling.ts';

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
  /** how much the fielding side wants wickets rather than to save runs, 0..1 */ hunt: number;
}

/** What a day of Test cricket asks of the side batting, when the clock or a challenge says more than the scoreboard does. */
export interface Brief {
  /** balls until it is over */ left: number;
  /** runs wanted in that time; null when there are none to get */ need: number | null;
  /** still being there at the end is worth something: a draw, or the whole point */ hold: boolean;
  /** how badly the other side wants wickets, when that is known */ hunt?: number;
}

const PAR: Record<FormatId, number> = { nets: 4.5, superover: 14, t5: 11.5, t10: 10.4, t20: 8.4, odi: 5.7, test: 3.2, chase: 10, freeroam: 0 };
const TEMPO: Record<FormatId, number> = { nets: 0.42, superover: 1, t5: 0.86, t10: 0.8, t20: 0.66, odi: 0.31, test: 0.21, chase: 0.8, freeroam: 0 };

/** In whites there is time: seamers are played on merit, spin has to be scored off or it settles. Tempo for each, and what a run an over more adds to it. */
const WHITES = { pace: { easy: 0.15, usual: 4, more: 0.055 }, spin: { easy: 0.33, usual: 3, more: 0.07 } };

export function situation(m: Match, brief: Brief | null = null, bowling: BowlingStyle = 'pace'): Situation {
  const i = innings(m), f = m.format, limited = Number.isFinite(f.overs) && f.id !== 'nets', total = f.overs * 6;
  const ballsLeft = limited ? Math.max(1, total - i.balls) : Infinity, wicketsLeft = Math.min(f.wickets, 10) - i.wickets, ph = fieldPhase(f, i.balls), over = Math.floor(i.balls / 6);
  // a red ball and a limit on overs: twenty a side is a hurry, fifty is not
  const short = limited && f.id === 'test', need = i.target === null ? null : Math.max(0, i.target - i.runs), par = short ? lerp(7.2, 5, smooth(20, 50, f.overs)) : PAR[f.id];
  let rate = need !== null && limited ? (need * 6) / ballsLeft : par, tempo = short ? lerp(0.42, 0.25, smooth(20, 50, f.overs)) : TEMPO[f.id], hunt = 0.6, dear = 1;
  const u = limited ? i.balls / total : 0, powerplay = limited && ph.name.startsWith('Powerplay') && ph.out <= 2, death = limited && u > 0.8 && f.overs >= 10;
  if (limited) {
    // steady through the middle, everything at the end
    if (f.overs >= 10) tempo += powerplay ? 0.05 : death ? lerp(0.12, 0.3, smooth(0.8, 1, u)) : -0.05;
    if (need !== null) tempo += clamp((rate - par) / 9, -0.35, 0.35);
    // wickets in hand buy freedom
    tempo += clamp((wicketsLeft - 10 * (1 - u) - 0.5) * 0.04, -0.2, 0.18);
    hunt = clamp(0.62 - tempo * 0.6 + (i.balls < 24 ? 0.2 : 0) + (i.wickets >= 7 ? 0.2 : 0), 0.1, 0.8);
  } else if (f.id === 'test') {
    const at = WHITES[bowling === 'pace' ? 'pace' : 'spin']; tempo = at.easy;
    const left = brief?.left ?? (Number.isFinite(f.matchOvers) ? Math.max(1, (f.matchOvers - m.oversBowled) * 6) : Infinity), want = brief ? brief.need : need, hold = brief?.hold ?? true;
    if (want !== null && want > 0) {
      rate = (want * 6) / left;
      // (the last pairs win matches by hitting, not by waiting for the ball with their name on it)
      // with a draw on the table nobody chases more than his wickets in hand allow
      if (hold && rate > lerp(2.2, 7.4, wicketsLeft / 10)) { tempo = 0.05; dear = 1.5; hunt = 0.95; }
      else { tempo += clamp((rate - at.usual) * at.more, -0.02, 0.6) + clamp((wicketsLeft * 24 - want) / 900, 0, 0.1) + (wicketsLeft <= 2 && want < 60 ? 0.24 : 0); hunt = clamp(0.3 + want / (wicketsLeft * 26 + 1) * 0.5 - Math.max(0, rate - 5) * 0.06, 0.24, 1); }
      rate = Math.max(rate, par);
    } else if (want === null && hold && brief) { tempo = 0.05; dear = 1.5; hunt = 1; }
    else if (m.current === 2 && lead(m, i.side) > 180) { tempo += 0.18; hunt = 0.35; }         // runs quickly, before the declaration
    if (i.wickets >= 7) hunt = Math.min(1, hunt + 0.15);
    hunt = brief?.hunt ?? hunt;
  }
  tempo = clamp(tempo, 0.04, 1);
  if (!Number.isFinite(rate)) rate = par;
  const wicketCost = lerp(34, 5.5, Math.pow(tempo, 0.75)) * (limited ? clamp(0.55 + 0.45 * (ballsLeft / total) * (10 / Math.max(1, wicketsLeft)) * 0.6, 0.35, 1.5) : dear);
  return { format: f, balls: i.balls, ballsLeft, over, wickets: i.wickets, wicketsLeft, need, rate, out: ph.out, powerplay, death, limited, tempo, wicketCost, hunt };
}

/**
 * Has the side batting enough to stop? In the third innings when the lead is out of reach in the time left and there is
 * time to bowl them out; in the first two when the total is big enough to bat once.
 */
export function worthDeclaring(m: Match): boolean {
  const i = innings(m), f = m.format, left = f.matchOvers - m.oversBowled;
  if (f.id !== 'test' || Number.isFinite(f.overs) || m.current === m.order.length - 1 || !Number.isFinite(left)) return false;
  if (m.current < 2) return i.runs >= 600 || (i.runs >= 480 && i.wickets >= 6);
  const ahead = lead(m, i.side);
  return ahead >= 420 || (ahead >= 220 && left < 130 && ahead > left * 3.1);
}

/** 0 just in to 1 seeing it like a football. */
export const setness = (faced: number): number => clamp01(smooth(0, 26, faced));
