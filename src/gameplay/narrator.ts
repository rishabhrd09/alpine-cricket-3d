// Watches a match and has every ball told: collects what happened to it from the events, hands the facts to the
// commentary when it is scored, and keeps the whole story for the scorecard.
import { chaseState, innings } from '../physics/cricket-rules.ts';
import { DELIVERIES, LENGTH_LABEL, LINE_LABEL, lengthZone, lineZone } from '../physics/cricket-bowling.ts';
import { Commentary } from './commentary.ts';
import type { BallFacts } from './commentary.ts';
import type { MatchEvent } from './events.ts';
import { sectorOf } from './fields.ts';
import type { MatchController } from './match-controller.ts';

export interface StoryLine { /** which innings of the match */ innings: number; /** '12.3', or 'End of over 13' */ at: string; text: string; tone: '' | 'four' | 'six' | 'wicket' | 'over'; score: string }

const FRESH = { stroke: null, touch: 'none', gap: 1, fielder: null, dive: false, misfield: null, dropped: null, appeal: false, lofted: false } as const satisfies Partial<BallFacts>;

export class Narrator {
  readonly story: StoryLine[] = [];
  private words: Commentary;
  private f: Pick<BallFacts, 'stroke' | 'touch' | 'gap' | 'fielder' | 'dive' | 'misfield' | 'dropped' | 'appeal' | 'lofted'> = { ...FRESH };
  private caught: { by: string; behind: boolean } | null = null;
  private who = { batter: '', bowler: '', spin: false };
  constructor(rng: () => number = Math.random) { this.words = new Commentary(rng); }
  reset(): void { this.story.length = 0; this.f = { ...FRESH }; }

  /** The line this event deserves, if any. */
  on(e: MatchEvent, m: MatchController): StoryLine | null {
    const f = this.f, nets = m.match.format.id === 'nets';
    switch (e.type) {
      case 'setup': this.f = { ...FRESH }; this.caught = null; return null;
      case 'release': this.f = { ...FRESH }; this.caught = null; this.who = { batter: m.striker.player?.short ?? 'The batter', bowler: m.bowler.player?.short ?? 'The bowler', spin: m.profile.style !== 'pace' }; return null;
      case 'bat': f.touch = e.quality > 0.62 ? 'middle' : e.quality > 0.3 ? 'thick' : 'edge'; f.lofted = e.lofted; f.stroke = m.body.swing?.kind ?? f.stroke; return null;
      case 'beaten': f.gap = e.gap; f.stroke = m.body.swing?.kind ?? null; return null;
      case 'body': if (f.touch === 'none') f.touch = e.part === 'pad' ? 'pad' : 'body'; f.stroke ??= m.body.swing?.kind ?? null; return null;
      case 'stop': f.fielder = e.who.player?.short ?? null; f.dive ||= e.dive; return null;
      case 'take': f.fielder ??= e.who.player?.short ?? null; return null;
      case 'misfield': f.misfield = e.who.player?.short ?? null; return null;
      case 'drop': f.dropped = e.who.player?.short ?? null; return null;
      case 'catch': f.dive = e.dive; this.caught = { by: e.who.player?.short ?? 'the fielder', behind: e.who.role === 'keeper' }; return null;
      case 'appeal': f.appeal = true; return null;
      case 'scored': return e.symbol === 'W' ? null : this.tell(m, null);
      case 'wicket': if (nets) return null; return this.tell(m, { kind: e.kind, by: this.caught?.by ?? null, behind: this.caught?.behind ?? false, score: e.runs, balls: e.balls }, m.teams[m.batting].players[e.batter]?.short);
      case 'over': {
        if (nets) return null;
        const i = innings(m.match), b = i.bowlers[i.bowler >= 0 ? i.bowler : i.lastBowler], c = chaseState(m.match), last = i.log.filter((r) => r.over === e.number - 1), runs = last.reduce((n, r) => n + r.total, 0);
        return this.keep(m, { at: `End of over ${e.number}`, tone: 'over', text: this.words.over({ number: e.number, runs, wickets: last.filter((r) => r.wicket).length, maiden: last.length >= 6 && last.every((r) => r.legal && !r.batRuns), bowler: b ? (m.teams[m.fielding].players[b.id]?.short ?? '') : this.who.bowler, side: m.teams[i.side].short, score: `${e.runs}/${e.wickets}`, need: c?.need ?? null, balls: c?.balls ?? Infinity }) });
      }
      default: return null;
    }
  }

  private tell(m: MatchController, wicket: BallFacts['wicket'], out?: string): StoryLine | null {
    const i = innings(m.match), r = i.log.at(-1), b = m.last;
    if (!r || !b) return null;
    const legal = i.balls, over = r.legal ? legal - 1 : legal, by = r.symbol.endsWith('lb') ? 'legbye' : r.symbol.endsWith('b') && !r.symbol.endsWith('nb') ? 'bye' : null;
    const text = this.words.ball({
      ...this.f, batter: out ?? this.who.batter, bowler: this.who.bowler, spin: this.who.spin, ball: DELIVERIES[b.kind].label, kmh: b.kmh,
      length: b.bounce ? LENGTH_LABEL[lengthZone(b.bounce[0], m.profile.style)] : 'Full toss', line: b.bounce ? LINE_LABEL[lineZone(b.bounce[1], m.hand)] : 'On the full',
      shot: r.shot, where: sectorOf(r.angle), distance: r.distance, runs: r.total, boundary: r.boundary,
      extra: b.wide ? 'wide' : b.noBall ? 'noball' : by, wicket,
    });
    return this.keep(m, { at: `${Math.floor(over / 6)}.${(over % 6) + 1}`, tone: wicket ? 'wicket' : r.boundary === 6 ? 'six' : r.boundary === 4 ? 'four' : '', text });
  }
  private keep(m: MatchController, l: Pick<StoryLine, 'at' | 'text' | 'tone'>): StoryLine {
    const i = innings(m.match), line = { ...l, innings: m.match.current, score: `${i.runs}/${i.wickets}` };
    this.story.push(line);
    return line;
  }
}
