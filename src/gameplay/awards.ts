// Who stood out: the best bat, the best bowler and the best stand of an innings, and the player of the match.
import { oversText } from '../physics/cricket-rules.ts';
import type { Innings, Match } from '../physics/cricket-rules.ts';
import type { MatchController } from './match-controller.ts';

export interface Award { label: string; name: string; note: string }

/** Is `a` the better bowling? More wickets, then fewer runs. */
const beats = (a: { wickets: number; runs: number }, b: { wickets: number; runs: number }): boolean => a.wickets > b.wickets || (a.wickets === b.wickets && a.runs < b.runs);

/** The headlines of one innings, for the top of the card between innings. */
export function headlines(m: MatchController, i: Innings): Award[] {
  const bat = m.teams[i.side].players, bowl = m.teams[1 - i.side].players, out: Award[] = [];
  const top = [...i.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0], best = i.bowlers.filter((b) => b.balls).reduce<Innings['bowlers'][number] | null>((x, b) => (!x || beats(b, x) ? b : x), null);
  if (top && top.runs) out.push({ label: 'Top score', name: bat[top.id].name, note: `${top.runs}${top.out ? '' : '*'} from ${top.balls}` });
  if (best) out.push({ label: 'Best bowling', name: bowl[best.id].name, note: `${best.wickets} for ${best.runs} in ${oversText(best.balls)} overs` });
  const stands = [...i.fow.map((f, n) => ({ runs: f.partnership, n: n + 1 })), ...(i.partnership.runs && i.wickets < 10 ? [{ runs: i.partnership.runs, n: i.wickets + 1 }] : [])].sort((a, b) => b.runs - a.runs)[0];
  if (stands && stands.runs > 1) out.push({ label: 'Best stand', name: `${stands.runs} runs`, note: `for the ${['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'][stands.n] ?? 'last'} wicket` });
  // (an innings joined halfway has no log of its first part)
  const fours = i.batters.reduce((n, b) => n + b.fours, 0), sixes = i.batters.reduce((n, b) => n + b.sixes, 0), seen = i.log.filter((b) => b.legal), dots = seen.filter((b) => !b.total).length;
  out.push({ label: 'Boundaries', name: `${fours} fours, ${sixes} six${sixes === 1 ? '' : 'es'}`, note: seen.length ? `${Math.round((dots / seen.length) * 100)}% dot balls` : '' });
  return out;
}

/** Runs count for what they are worth in this match, wickets for what they cost; the winners get a little more. */
export function playerOfTheMatch(m: MatchController): Award | null {
  const x: Match = m.match, balls = x.innings.reduce((n, i) => n + i.balls, 0), runs = x.innings.reduce((n, i) => n + i.runs, 0);
  if (!x.done || !balls || m.match.format.id === 'nets') return null;
  const par = runs / balls, score = new Map<string, { side: 0 | 1; id: number; points: number; runs: string[]; wickets: string[] }>();
  const of = (side: 0 | 1, id: number): NonNullable<ReturnType<typeof score.get>> => { const k = `${side}/${id}`, v = score.get(k) ?? { side, id, points: 0, runs: [], wickets: [] }; score.set(k, v); return v; };
  const quick = Number.isFinite(x.format.overs) ? 0.5 : 0.05, worth = Math.max(12, Math.min(26, runs / Math.max(4, x.innings.reduce((n, i) => n + i.wickets, 0))));
  for (const i of x.innings) {
    for (const b of i.batters) { const p = of(i.side, b.id); p.points += b.runs + (b.runs - par * b.balls) * quick + (b.out ? 0 : 3); if (b.balls) p.runs.push(`${b.runs}${b.out ? '' : '*'}`); }
    const f = (1 - i.side) as 0 | 1;
    for (const b of i.bowlers) { const p = of(f, b.id); p.points += b.wickets * worth + (par * b.balls - b.runs) * (quick + 0.25); if (b.balls && b.wickets) p.wickets.push(`${b.wickets} for ${b.runs}`); }
    for (const b of i.batters) if (b.out && b.out.fielder >= 0 && b.out.kind !== 'bowled' && b.out.kind !== 'lbw') of(f, b.out.fielder).points += 4;
  }
  const best = [...score.values()].map((p) => ({ ...p, points: p.points * (x.winner === p.side ? 1.15 : 1) })).sort((a, b) => b.points - a.points)[0];
  if (!best) return null;
  return { label: 'Player of the match', name: m.teams[best.side].players[best.id].name, note: [best.runs.length ? `${best.runs.join(' and ')}` : '', best.wickets.join(' and ')].filter(Boolean).join(', ') || m.teams[best.side].name };
}
