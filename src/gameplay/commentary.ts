// Says in a sentence what just happened. Pure words: it is given the facts of a ball and picks a way to tell them, never
// the same way twice in a row. Nothing here is recorded speech, and nothing is said that did not happen.
import type { DismissalKind } from '../physics/cricket-rules.ts';
import type { StrokeKind } from '../physics/cricket-swing.ts';

export interface BallFacts {
  batter: string; bowler: string;
  /** the ball: 'Outswinger', its length and line in words, km/h */ ball: string; length: string; line: string; kmh: number; spin: boolean;
  /** null when he let it go */ stroke: StrokeKind | null;
  shot: string; lofted: boolean;
  touch: 'middle' | 'thick' | 'edge' | 'pad' | 'body' | 'none'; /** metres the edge was beaten by */ gap: number;
  /** field direction in words, and how far it went */ where: string; distance: number;
  runs: number; boundary: 0 | 4 | 6; extra: 'wide' | 'noball' | 'bye' | 'legbye' | null;
  /** whoever fielded it */ fielder: string | null; dive: boolean; misfield: string | null; dropped: string | null; appeal: boolean;
  wicket: { kind: DismissalKind; by: string | null; behind: boolean; score: number; balls: number } | null;
}

const HOW: Record<StrokeKind, readonly string[]> = {
  defence: ['gets forward and defends', 'comes forward, bat and pad together', 'smothers it'], backdefence: ['goes back and defends', 'gets on top of the bounce', 'plays it down under the eyes'],
  drive: ['drives down the ground', 'shows it the full face', 'leans into a drive'], ondrive: ['works it wide of mid-on', 'drives on the leg side'], coverdrive: ['drives through the covers', 'strides out and drives', 'leans on a cover drive'],
  squaredrive: ['drives square', 'opens the face and drives square'], punch: ['stands tall and punches off the back foot', 'punches it on the up'], steer: ['runs it down off the face', 'steers it behind point'],
  cut: ['rocks back and cuts', 'cuts hard', 'throws the hands at a cut'], latecut: ['waits, and dabs it late', 'cuts it very late'], uppercut: ['ramps it up and over the slips', 'uppercuts'],
  pull: ['swivels into the pull', 'pulls', 'gets inside it and pulls'], hook: ['takes on the short one and hooks', 'hooks'], flick: ['flicks it off the pads', 'turns the wrists on it', 'clips it off the legs'], glance: ['glances it fine', 'helps it on its way'],
  sweep: ['gets down and sweeps', 'sweeps'], paddle: ['paddles it round the corner', 'laps it fine'], reversesweep: ['switches the hands and reverse-sweeps', 'reverse-sweeps'], scoop: ['ramps it over the keeper', 'gets under it and scoops'],
  loft: ['goes over the top', 'lifts it'], insideout: ['makes room and lifts it inside-out', 'goes inside-out over cover'], slogsweep: ['slog-sweeps', 'gets down on one knee and swings'], pickup: ['picks it up off the pads', 'whips it up off the toes'],
  slog: ['clears the front leg and swings', 'winds up and heaves'], frontpull: ['pulls it off the front foot', 'picks it up early and pulls, still coming forward'], jab: ['jabs it away, short in the arms', 'short-arms it through the leg side'],
  swat: ['flat-bats it like a forehand', 'stands tall and clubs it straight'], switchhit: ['changes hands and hits it the other way round', 'switches, and swings'], reverseramp: ['turns the bat over and ramps it', 'reverse-ramps, cool as you like'], leave: ['lets it go'], duck: ['ducks'],
};
const RUNS = ['no run', 'a single', 'two', 'three', 'four', 'five', 'six'] as const;
/** "to mid-wicket", "behind square". */
const TO: Record<string, string> = { straight: 'down the ground', 'extra cover': 'through extra cover', cover: 'through the covers', point: 'past point', 'third man': 'down to third', 'behind the keeper': 'over the keeper’s head', 'fine leg': 'down to fine leg', 'square leg': 'behind square on the leg side', 'mid-wicket': 'through mid-wicket', 'mid-on': 'wide of mid-on' };

const big = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export class Commentary {
  private readonly rng: () => number;
  private readonly recent: string[] = [];
  constructor(rng: () => number) { this.rng = rng; }

  /** One of these, but not one that was used a moment ago. */
  private one(list: readonly string[]): string {
    const fresh = list.filter((s) => !this.recent.includes(s)), from = fresh.length ? fresh : list, s = from[Math.floor(this.rng() * from.length) % from.length];
    this.recent.push(s); if (this.recent.length > 14) this.recent.shift();
    return s;
  }

  ball(f: BallFacts): string {
    if (f.wicket) return this.out(f, f.wicket);
    const to = TO[f.where] ?? '', how = f.stroke ? this.one(HOW[f.stroke]) : '', pace = Math.round(f.kmh);
    if (f.extra === 'wide') return this.one([`Too wide, and the umpire’s arms go out.`, `Down the wrong line. Wide.`, `That one gets away from ${f.bowler}. Wide.`]) + (f.runs > 1 ? ` ${big(RUNS[Math.min(6, f.runs)])} in all.` : '');
    const noball = f.extra === 'noball' ? 'No-ball. ' : '', dropped = f.dropped ? `${this.one([`Put down by ${f.dropped}!`, `${f.dropped} gets hands to it and drops it.`, `In and out of ${f.dropped}’s hands.`])} ` : '';
    if (f.boundary === 6) return noball + dropped + this.one([`${f.batter} ${how}, and it is still going up as it crosses the rope. Six.`, `${big(how)}${f.distance > 78 ? `, all of ${Math.round(f.distance)} metres` : ', and into the crowd'}. Six.`, `Out of the middle ${to}. Six runs.`, `${f.batter} ${how}. Nobody moves, they just watch it. Six.`, `That has gone a long way ${to}. Six.`]);
    if (f.boundary === 4) {
      if (f.extra === 'bye' || f.extra === 'legbye') return f.extra === 'bye' ? 'Past everybody, the keeper too. Four byes.' : 'Off the pads and away. Four leg-byes.';
      if (f.touch === 'edge') return noball + dropped + this.one([`Off the edge, and it runs away ${to}. Four, not the way ${f.batter} meant it.`, `Edged, and safe ${to}. Four.`, `${f.bowler} finds the edge and gets hit for four. No justice.`]);
      const miss = f.misfield ? ` ${f.misfield} lets it through.` : '';
      if (f.lofted) return noball + dropped + this.one([`${f.batter} ${how}, over the infield. Four.`, `Up and over ${to}, and it bounces away for four.`, `${big(how)}. It drops short of the rope and skips over it. Four.`]) + miss;
      return noball + this.one([`${f.batter} ${how} ${to}. Four.`, `${big(how)}, and it beats the field. Four runs.`, `That is out of the middle, ${to}. Four.`, `${f.batter} ${how}. Nobody bothers to chase it.`, `Found the gap ${to}. Four.`, `${pace} an hour in, quicker out. Four ${to}.`]) + miss;
    }
    if (f.touch === 'pad' || f.touch === 'body') {
      if (f.runs && f.extra === 'legbye') return `Off the pad ${to}. ${big(RUNS[Math.min(6, f.runs)])}, leg-bye${f.runs > 1 ? 's' : ''}.`;
      if (f.touch === 'pad') return f.appeal ? this.one([`Hit on the pad, a big appeal, and the umpire is not interested.`, `${f.bowler} thinks that is out. The umpire does not.`, `Struck in front? Not out, says the umpire.`]) : this.one(['Into the pads.', 'Thuds into the front pad, going down leg.']);
      return this.one([`${f.batter} takes one on the body at ${pace}. That will leave a mark.`, `Short, and it hits ${f.batter}.`]);
    }
    if (!f.stroke || f.stroke === 'leave' || f.stroke === 'duck') {
      if (f.runs && f.extra === 'bye') return `Past the keeper. ${big(RUNS[Math.min(6, f.runs)])}, bye${f.runs > 1 ? 's' : ''}.`;
      if (f.stroke === 'duck') return this.one([`Short from ${f.bowler}, and ${f.batter} gets under it.`, `A bouncer at ${pace}. ${f.batter} ducks.`]);
      return this.one([`${f.batter} leaves it alone.`, `Left alone, ${f.line.toLowerCase()}.`, `${f.batter} watches that one through to the keeper.`, `Good leave. It was not far away.`, `Nothing doing. ${f.batter} lets it go.`]);
    }
    if (f.touch === 'none') {
      const near = f.gap < 0.07;
      return noball + (f.appeal ? this.one(['They all go up for the catch. A shake of the head from the umpire.', `Was there an edge? Not out is the answer.`])
        : near ? this.one([`Beaten! That went past the edge by a coat of paint.`, `Past the edge at ${pace}. ${f.bowler} has both hands on head.`, `${f.length}, ${f.line.toLowerCase()}, and it beats the bat.`, `A beauty from ${f.bowler}. ${f.batter} was nowhere near it, or a little too near.`])
          : this.one([`${f.batter} ${how} and misses.`, `Swing and a miss.`, f.spin ? `Beaten in the flight.` : `Too quick for ${f.batter}.`]));
    }
    const drop = dropped, by = f.fielder;
    if (f.runs === 0) {
      if (f.stroke === 'defence' || f.stroke === 'backdefence') return drop + this.one([`${f.batter} ${how}.`, `${f.length}. ${f.batter} ${how}.`, `Solid. ${big(how)}.`, `${big(how)}. No run.`]);
      if (f.touch === 'edge') return drop + this.one([`Edged, and it falls short.`, `Off the edge into the ground.`, `A thick edge${by ? `, straight to ${by}` : ''}.`]);
      if (by && f.dive) return drop + this.one([`${f.batter} ${how}, and ${by} dives to stop it. That was four.`, `${by} flings out a hand and saves runs.`, `Superb stop from ${by}.`]);
      return drop + (by ? this.one([`${f.batter} ${how}, straight to ${by}.`, `${big(how)}. ${by} is in the way.`, `Well struck, but it finds ${by}.`, `${by} gathers. No run.`]) : `${f.batter} ${how}. No run.`);
    }
    const n = RUNS[Math.min(6, f.runs)], miss = f.misfield ? ` ${f.misfield} fumbles, and that helps.` : '';
    if (f.touch === 'edge') return noball + drop + this.one([`Off the edge ${to}. ${big(n)}.`, `Not off the middle, but it earns ${n}.`]) + miss;
    if (f.runs === 1) return noball + drop + this.one([`${f.batter} ${how} for a single.`, `${big(how)}, and they take one ${to}.`, `Pushed into the gap. One run.`, `${f.batter} ${how}, quick feet, one run.`, `Turned over: a single ${to}.`]) + miss;
    return noball + drop + this.one([`${f.batter} ${how} ${to}, and they come back for ${n}.`, `Good running. ${big(n)} ${to}.`, `${big(how)}. ${by ?? 'The fielder'} has a long way to go, and they take ${n}.`]) + miss;
  }

  private out(f: BallFacts, w: NonNullable<BallFacts['wicket']>): string {
    const how = f.stroke ? this.one(HOW[f.stroke]) : '', gone = w.score ? `${f.batter} goes for ${w.score}` : `${f.batter} goes without scoring`, runs = w.score ? String(w.score) : 'nought';
    switch (w.kind) {
      case 'bowled': return this.one([`Bowled! ${f.bowler} goes straight through, and ${gone}.`, `Stumps everywhere! ${f.batter} ${f.stroke ? `${how} and misses` : 'offers nothing'}, and ${f.bowler} has a wicket.`, `Through the gate and into the stumps. ${gone}.`]);
      case 'lbw': return this.one([`Leg before! Right in front, and ${gone}.`, `Up goes the finger. ${f.bowler} traps ${f.batter} for ${runs}.`, `Pinned on the pad, in line, out. ${gone}.`]);
      case 'caught': return w.behind ? this.one([`Edged and taken behind! ${gone}.`, `A thin edge, safe gloves, and ${f.bowler} has ${f.batter}.`, `${f.length}, ${f.line.toLowerCase()}, the edge, and it is taken. ${gone}.`])
        : w.by && w.by === f.bowler ? `Caught and bowled! ${f.bowler} does it alone, and ${gone}.` : this.one([`${f.batter} ${how}, and ${w.by ?? 'the fielder'} takes the catch. ${gone}.`, `In the air, and safe in ${w.by ?? 'the fielder'}’s hands. ${gone}.`, `${w.by ?? 'The fielder'} settles under it and holds on. Out for ${runs}.`, ...(f.dive ? [`What a catch from ${w.by}! Full length, and ${gone}.`] : [])]);
      case 'runout': return this.one([`Run out! ${w.by ? `${w.by}’s throw beats the bat` : 'The bat is short of the line'}, and ${gone}.`, `Trouble between the wickets, and somebody has to go. Run out for ${runs}.`]);
      case 'stumped': return this.one([`Down the pitch, past the bat, and the bails are off. Stumped for ${runs}.`, `Lightning work behind the stumps. ${gone}.`]);
      default: return `Out! ${gone}.`;
    }
  }

  over(o: { number: number; runs: number; wickets: number; maiden: boolean; bowler: string; side: string; score: string; need: number | null; balls: number }): string {
    const chase = o.need !== null && o.need > 0 && o.balls > 0 && Number.isFinite(o.balls) ? ` ${o.need} needed from ${o.balls}.` : '';
    if (o.maiden && o.wickets) return `A wicket maiden from ${o.bowler}. ${o.side} ${o.score}.${chase}`;
    if (o.maiden) return this.one([`Maiden over from ${o.bowler}.`, `Nothing off it. ${o.bowler} ties them down.`]) + chase;
    if (o.wickets) return `${o.wickets === 1 ? 'A wicket' : big(['', '', 'two', 'three', 'four', 'five', 'six'][Math.min(6, o.wickets)]) + ' wickets'} and ${o.runs} off the over. ${o.side} ${o.score}.${chase}`;
    if (o.runs >= 15) return this.one([`${o.runs} off it. ${o.bowler} will want to forget that one.`, `An expensive one: ${o.runs} from the over.`]) + chase;
    return this.one([`${o.runs} from the over. ${o.side} ${o.score}.`, `End of the over, ${o.runs} off it.`]) + chase;
  }
}
