// The part of a match that was played before anybody sat down to play it: scorecards for the innings already over and for the
// one in progress, invented ball by ball in bulk so that every column adds up the way it would after real play.
import { mulberry32 } from '../core/math.ts';
import type { Rng } from '../core/math.ts';
import type { BatterLine, BowlerLine, DismissalKind, Innings } from '../physics/cricket-rules.ts';
import type { BowlerProfile } from '../physics/cricket-bowling.ts';
import { keeperOf } from './teams.ts';
import type { Team } from './teams.ts';

export interface PastInnings { runs: number; wickets: number; /** overs.balls as written on a card: 87.3 */ overs: number; declared?: boolean }
/** The two at the crease: place in the order, runs, balls. The second is the last man in, so his place follows from the wickets. */
export interface AtCrease { stays: number; set: [runs: number, balls: number]; fresh: [runs: number, balls: number] }

/** Splits a whole number over weights without losing any of it. */
function share(total: number, weights: readonly number[], rng: Rng): number[] {
  const sum = weights.reduce((a, b) => a + b, 0) || 1, out = weights.map((w) => Math.floor((total * w) / sum));
  for (let left = total - out.reduce((a, b) => a + b, 0); left > 0; left--) { let k = 0, r = rng() * sum; while (k < weights.length - 1 && (r -= weights[k]) > 0) k++; out[k]++; }
  return out;
}
export const ballsOf = (overs: number): number => Math.floor(overs + 1e-6) * 6 + Math.round((overs % 1) * 10);

/** A whole innings, or one that stopped where `now` says. */
export function playedInnings(side: 0 | 1, bat: Team, bowl: Team, p: PastInnings, target: number | null, seed: number, now: AtCrease | null = null): Innings {
  const rng = mulberry32(seed), balls = ballsOf(p.overs), w = p.wickets, count = Math.min(11, w + 2), stays = now ? now.stays : -1, last = w + 1;
  // who was in with whom: one of the pair goes at every wicket, and the next man comes in
  const stands: [number, number][] = [[0, 1]], gone: number[] = [];
  for (let k = 0; k < w; k++) {
    const [a, b] = stands[k], out = a === stays ? b : b === stays ? a : rng() < 0.62 ? (bat.players[a].bat < bat.players[b].bat ? a : b) : rng() < 0.5 ? a : b;
    gone.push(out);
    if (k + 2 < 11) stands.push([a === out ? b : a, k + 2]);
  }
  // runs: the two still in have theirs, the others what a day's play gives a batter of their sort
  const given = now ? new Map([[stays, now.set], [last, now.fresh]]) : new Map<number, [number, number]>(), fixed = [...given.values()].reduce((s, g) => s + g[0], 0);
  const open = Array.from({ length: count }, (_, k) => k).filter((k) => !given.has(k)), spare = Math.max(0, p.runs - fixed);
  const extras = open.length ? Math.min(spare, Math.round(p.runs * (0.03 + 0.03 * rng()))) : spare, ex = share(extras, [0.12, 0.2, 0.26, 0.42], rng), noballs = ex[1];
  const got = share(spare - extras, open.map((k) => -Math.log(1 - rng() * 0.98) * bat.players[k].bat ** 3 + 0.02), rng);
  const faced = balls + noballs - [...given.values()].reduce((s, g) => s + g[1], 0), took = share(Math.max(0, faced), open.map((_, j) => 6 + got[j] * 1.8), rng);
  const lines: BatterLine[] = Array.from({ length: count }, (_, id) => {
    const j = open.indexOf(id), runs = given.get(id)?.[0] ?? got[j], b = given.get(id)?.[1] ?? took[j], sixes = Math.floor((runs * bat.players[id].power * rng()) / 40), fours = Math.floor((runs - sixes * 6) * (0.09 + 0.05 * rng()));
    return { id, runs, balls: b, fours: Math.max(0, fours), sixes, out: null };
  });
  // every batter's runs and balls spread over the stands he was part of
  const stand = stands.map(() => ({ runs: 0, balls: 0 }));
  for (const l of lines) {
    const mine = stands.map((s, k) => (s.includes(l.id) ? k : -1)).filter((k) => k >= 0), weights = mine.map(() => 0.3 + rng());
    // (the last man in has only the last stand)
    share(l.runs, weights, rng).forEach((r, j) => { stand[mine[j]].runs += r; }); share(l.balls, weights, rng).forEach((b, j) => { stand[mine[j]].balls += b; });
  }
  share(extras, stand.map((s) => s.balls + 1), rng).forEach((r, k) => { stand[k].runs += r; });
  // no-balls are faced but not counted in the over
  for (let left = noballs; left > 0; left--) { const k = stand.reduce((best, s, j) => (s.balls > stand[best].balls ? j : best), 0); stand[k].balls--; }

  // the bowling: the best carry most of it, nobody bowls both ends
  const attack = bowl.players.filter((q) => q.bowl).sort((a, b) => worth(b.bowl as BowlerProfile) - worth(a.bowl as BowlerProfile)).slice(0, balls < 90 ? 3 : balls < 240 ? 4 : 5);
  const overs = Math.floor(balls / 6), cap = Math.ceil(overs / 2), turns = share(overs, attack.map((q, j) => 1.25 - j * 0.16 + (q.bowl as BowlerProfile).stamina * 0.2), rng);
  for (let j = 0; j < turns.length - 1; j++) if (turns[j] > cap) { turns[j + 1] += turns[j] - cap; turns[j] = cap; }
  const charged = p.runs - ex[2] - ex[3], cost = share(charged - ex[0] - noballs, turns.map((t, j) => t * (1 + j * 0.06) * (0.8 + rng() * 0.4) + 0.001), rng), wd = share(ex[0], turns.map((t) => t + 0.01), rng), nb = share(noballs, turns.map((t) => t + 0.01), rng);
  const bowlers: BowlerLine[] = attack.map((q, j) => ({ id: q.id, balls: turns[j] * 6 + (j === attack.length - 1 ? balls % 6 : 0), runs: cost[j] + wd[j] + nb[j], wickets: 0, maidens: Math.round(turns[j] * 0.18 * (cost[j] < turns[j] * 4 ? 1 : 0.4)), dots: Math.round(turns[j] * 4.3), wides: wd[j], noballs: nb[j] }));
  const credit = share(w, bowlers.map((b, j) => b.balls * worth(attack[j].bowl as BowlerProfile) + 0.001), rng).flatMap((n, j) => Array<number>(n).fill(j)), keeper = keeperOf(bowl).id;
  const fow: Innings['fow'] = [];
  let runs = 0, sofar = 0;
  gone.forEach((id, k) => {
    // (whoever is drawn first has not always got the openers)
    const j = credit.splice(Math.floor(rng() * credit.length), 1)[0], b = bowlers[j], u = rng(), spin = bowl.players[b.id].bowl?.style !== 'pace';
    const kind: DismissalKind = u < 0.62 ? 'caught' : u < 0.82 ? 'bowled' : 'lbw', others = bowl.players.filter((q) => q.id !== b.id && q.id !== keeper);
    b.wickets++;
    runs += stand[k].runs; sofar += stand[k].balls;
    lines[id].out = { kind, bowler: b.id, fielder: kind !== 'caught' ? -1 : rng() < (spin ? 0.2 : 0.5) ? keeper : others[Math.floor(rng() * others.length)].id };
    fow.push({ runs, balls: sofar, batter: id, partnership: stand[k].runs });
  });
  const tail = stands.length > w ? stand[w] : { runs: 0, balls: 0 };
  // the worm runs straight from wicket to wicket
  const marks = [{ runs: 0, balls: 0 }, ...fow, { runs: p.runs, balls }], worm: number[] = [];
  for (let o = 1; o <= overs; o++) { const at = o * 6, k = Math.max(1, marks.findIndex((q, j) => j > 0 && q.balls >= at)), a = marks[k - 1], b = marks[k]; worm.push(Math.round(a.runs + ((b.runs - a.runs) * (at - a.balls)) / Math.max(1, b.balls - a.balls))); }
  const pair: [number, number] = stands.length > w ? stands[w] : stands[w - 1];
  return {
    side, runs: p.runs, wickets: w, balls, extras: { wides: ex[0], noballs, byes: ex[2], legbyes: ex[3] }, batters: lines, striker: now ? stays : pair[0], nonStriker: now ? last : pair[1],
    // the last over was not bowled by the best of them: he is ready for the next
    bowlers, bowler: -1, lastBowler: bowlers.length ? bowlers.length - 1 : -1, over: [], overRuns: 0, log: [], fow, partnership: { ...tail }, freeHit: false, target, closed: !now, declared: p.declared ?? false, worm,
  };
}
const worth = (b: BowlerProfile): number => b.accuracy * 2 + b.movement * 0.5;
