// The Test challenge: moments of a Test match to be played from the middle. Each scenario is data: what has happened so
// far, the state of ball, pitch and light, and a goal. `Challenge` puts a match into that state and judges it ball by ball,
// inside the match, so that a game on the screen and a game played in Node end the same way.
//
// Every situation is invented. Side 0 is always the player ("us"), side 1 the opposition ("them").
import { clamp01, hashString } from '../core/math.ts';
import type { TimeOfDay } from '../physics/conditions.ts';
import { createMatch, freshInnings, innings, lead, oversText, strikerLine, nonStrikerLine } from '../physics/cricket-rules.ts';
import type { Innings, Match } from '../physics/cricket-rules.ts';
import type { PitchType } from '../physics/pitch-surface.ts';
import type { Sky } from '../physics/weather-play.ts';
import { ballsOf, playedInnings } from './history.ts';
import type { AtCrease, PastInnings } from './history.ts';
import type { MatchSettings } from './match-controller.ts';
import type { Brief } from './situation.ts';
import type { Team } from './teams.ts';

type By = 'us' | 'them';
export type Goal =
  /** still batting at the end, having lost no more than this */ | { kind: 'survive'; lose: number }
  /** reach the target */ | { kind: 'chase' }
  /** this many more runs */ | { kind: 'score'; runs: number }
  /** this many more wickets, for fewer than so many runs when there is a limit */ | { kind: 'take'; wickets: number; under?: number }
  /** keep them short of the target */ | { kind: 'defend' }
  /** win the match */ | { kind: 'match' };

/** What the second and third star are counted in, from the start of the challenge. */
type Measure = 'lost' | 'hand' | 'used' | 'left' | 'conceded' | 'spare';
export interface Stars { by: Measure; two: number; three: number }

export interface Scenario {
  id: string; label: string;
  /** the situation in a sentence or two; {us} and {them} become the names of the sides */ line: string;
  /** what the player does; 'both' plays a whole match, with a toss */ you: 'bat' | 'bowl' | 'both';
  /** made for these two sides, the player's first */ theme?: readonly [string, string];
  when: string;
  /** the pitch as it is by now */ pitch: PitchType; tod: TimeOfDay; sky?: Sky;
  past?: readonly ({ by: By } & PastInnings)[];
  /** the innings in progress; without one the side comes out to bat */ now?: PastInnings & { in: AtCrease };
  /** overs until the challenge is over, however it stands; none when only runs and wickets decide */ overs?: number;
  /** a match of so many overs a side, one innings each */ limit?: number;
  goal: Goal; stars?: Stars;
  /** the field the player's quick bowlers, or his spinners, are given to begin an over with */ field?: string;
}

const at = (stays: number, set: [number, number], fresh: [number, number]): AtCrease => ({ stays, set, fresh });

export const SCENARIOS: readonly Scenario[] = [
  // ---- India v Australia, from either side
  {
    id: 'last-hour', label: 'Kapadia’s hour', you: 'bowl', theme: ['ind', 'aus'], when: 'Day two, last hour', pitch: 'green', tod: 'overcast',
    line: 'Bowled out for 241, a new ball, ten overs before the close and heavy cloud overhead. Take two before stumps.',
    past: [{ by: 'us', runs: 241, wickets: 10, overs: 76.4 }], overs: 10, goal: { kind: 'take', wickets: 2 }, stars: { by: 'conceded', two: 36, three: 18 },
  },
  {
    id: 'chase-115', label: 'Khurana and Thakkar', you: 'bat', theme: ['ind', 'aus'], when: 'Day five, after tea', pitch: 'worn', tod: 'golden',
    line: 'Khurana has 71, Thakkar has just walked in, and India want 115 from the last 19 overs. A draw is there for the asking. Do not ask.',
    past: [{ by: 'them', runs: 337, wickets: 10, overs: 102.1 }, { by: 'us', runs: 301, wickets: 10, overs: 91.5 }, { by: 'them', runs: 246, wickets: 9, overs: 74, declared: true }],
    now: { runs: 168, wickets: 4, overs: 52, in: at(3, [71, 128], [4, 9]) }, overs: 19, goal: { kind: 'chase' }, stars: { by: 'hand', two: 3, three: 5 },
  },
  {
    id: 'two-set', label: 'Tanner and Weir, set', you: 'bowl', theme: ['ind', 'aus'], when: 'Day one, last hour', pitch: 'true', tod: 'golden',
    line: 'Tanner has 131 and Weir 78. The ball is 74 overs old and the new one six overs away. Take two wickets in the last 12 overs.',
    now: { runs: 262, wickets: 2, overs: 74, in: at(1, [131, 172], [78, 149]) }, overs: 12, goal: { kind: 'take', wickets: 2 }, stars: { by: 'conceded', two: 45, three: 25 },
  },
  {
    id: 'dust-and-rough', label: 'Iyengar and Vora', you: 'bowl', theme: ['ind', 'aus'], when: 'Day five, morning', pitch: 'worn', tod: 'morning',
    line: 'A pitch of dust and rough. Australia need 72 more with seven wickets left, and Weir is one of them. Spin them out.',
    past: [{ by: 'us', runs: 274, wickets: 10, overs: 88.2 }, { by: 'them', runs: 288, wickets: 10, overs: 96 }, { by: 'us', runs: 148, wickets: 10, overs: 51.3 }],
    now: { runs: 63, wickets: 3, overs: 23, in: at(3, [22, 51], [3, 12]) }, goal: { kind: 'defend' }, stars: { by: 'spare', two: 10, three: 28 },
  },
  {
    id: 'under-cloud', label: 'Khurana walks in', you: 'bowl', theme: ['aus', 'ind'], when: 'Day one, morning', pitch: 'green', tod: 'overcast',
    line: 'India are 38 for two under cloud and Khurana has just taken guard. Keogh, Lockhart and Hargrave have 18 overs to take two more.',
    now: { runs: 38, wickets: 2, overs: 12, in: at(1, [19, 38], [0, 2]) }, overs: 18, goal: { kind: 'take', wickets: 2 }, stars: { by: 'conceded', two: 40, three: 22 },
  },
  {
    id: 'hit-back', label: 'Tanner hits back', you: 'bat', theme: ['aus', 'ind'], when: 'Day one, before lunch', pitch: 'green', tod: 'morning',
    line: 'Kapadia has taken both of the wickets and Australia are 38 for two. Tanner and Weir: 95 more in the 16 overs to lunch.',
    now: { runs: 38, wickets: 2, overs: 11, in: at(1, [21, 30], [1, 7]) }, overs: 16, goal: { kind: 'score', runs: 95 }, stars: { by: 'lost', two: 2, three: 1 },
  },
  {
    id: 'twelve-to-win', label: 'Hargrave and Cutler', you: 'bat', theme: ['aus', 'ind'], when: 'Day five, last hour', pitch: 'true', tod: 'golden',
    line: 'Two wickets left, 12 to win, and Kapadia has just been handed the second new ball. The captain is in, Cutler is with him, and Lockhart has his pads on.',
    past: [{ by: 'them', runs: 296, wickets: 10, overs: 93.4 }, { by: 'us', runs: 311, wickets: 10, overs: 95.1 }, { by: 'them', runs: 238, wickets: 10, overs: 79.5 }],
    now: { runs: 212, wickets: 8, overs: 80, in: at(7, [48, 79], [3, 8]) }, goal: { kind: 'chase' }, stars: { by: 'used', two: 30, three: 18 },
  },
  {
    id: 'blocked-for-an-hour', label: 'Cutler on the last day', you: 'bowl', theme: ['aus', 'ind'], when: 'Day five, last session', pitch: 'worn', tod: 'golden',
    line: 'India cannot win from here, only save it, and Vora has blocked for an hour. Fourteen overs to take the last three wickets.',
    past: [{ by: 'us', runs: 438, wickets: 9, overs: 121, declared: true }, { by: 'them', runs: 282, wickets: 10, overs: 90.2 }, { by: 'us', runs: 226, wickets: 5, overs: 55, declared: true }],
    now: { runs: 178, wickets: 7, overs: 70, in: at(6, [19, 71], [0, 4]) }, overs: 14, goal: { kind: 'take', wickets: 3 }, stars: { by: 'left', two: 12, three: 36 },
  },
  // ---- for any two sides
  {
    id: 'first-morning', label: 'First morning', you: 'bat', when: 'Day one, morning', pitch: 'green', tod: 'morning',
    line: 'Grass on the pitch, a new ball, and the toss lost. Fourteen overs to lunch: get there with no more than two wickets down.',
    overs: 14, goal: { kind: 'survive', lose: 2 }, stars: { by: 'lost', two: 1, three: 0 },
  },
  {
    id: 'four-slips', label: 'Four slips and a gully', you: 'bowl', when: 'Day one, evening', pitch: 'green', tod: 'overcast',
    line: 'They are 61 for six in reply to 188 and the ball is still talking. Fifteen overs to stumps: take the other four.',
    past: [{ by: 'us', runs: 188, wickets: 10, overs: 58.2 }], now: { runs: 61, wickets: 6, overs: 16, in: at(4, [18, 34], [2, 7]) }, overs: 15, goal: { kind: 'take', wickets: 4 }, stars: { by: 'conceded', two: 50, three: 30 }, field: 'test-four-slips',
  },
  {
    id: 'counter-attack', label: 'Counter-attack', you: 'bat', when: 'Day one, before lunch', pitch: 'green', tod: 'morning',
    line: 'Thirty for four. The ball is nine overs old and the slips are waiting. Hit your way out: 85 more in 16 overs.',
    now: { runs: 30, wickets: 4, overs: 9, in: at(3, [11, 19], [0, 1]) }, overs: 16, goal: { kind: 'score', runs: 85 }, stars: { by: 'lost', two: 2, three: 1 },
  },
  {
    id: 'break-the-stand', label: 'Break the stand', you: 'bowl', when: 'Day two, afternoon', pitch: 'true', tod: 'midday',
    line: 'Two set batters, an old ball and tired legs. The new ball is four overs away. Take two wickets in 16 overs.',
    past: [{ by: 'us', runs: 356, wickets: 10, overs: 104.3 }], now: { runs: 243, wickets: 3, overs: 76, in: at(2, [104, 188], [71, 131]) }, overs: 16, goal: { kind: 'take', wickets: 2 }, stars: { by: 'conceded', two: 55, three: 30 },
  },
  {
    id: 'reverse-swing', label: 'Reverse swing', you: 'bowl', when: 'Day three, afternoon', pitch: 'dry', tod: 'midday',
    line: 'A dry square and one side of the ball scuffed bare: it is going late. They are 171 for five. Three more in 14 overs would turn this match.',
    past: [{ by: 'us', runs: 322, wickets: 10, overs: 97 }], now: { runs: 171, wickets: 5, overs: 47, in: at(4, [58, 110], [13, 28]) }, overs: 14, goal: { kind: 'take', wickets: 3 }, stars: { by: 'conceded', two: 48, three: 28 },
  },
  {
    id: 'follow-on', label: 'Save the follow-on', you: 'bat', when: 'Day three, morning', pitch: 'true', tod: 'morning',
    line: 'Three wickets left and 35 runs still wanted to make them bat again.',
    past: [{ by: 'them', runs: 463, wickets: 10, overs: 121.4 }], now: { runs: 229, wickets: 7, overs: 71, in: at(5, [48, 97], [6, 15]) }, goal: { kind: 'score', runs: 35 }, stars: { by: 'lost', two: 1, three: 0 },
  },
  {
    id: 'wrap-up', label: 'Wrap up the tail', you: 'bowl', when: 'Day two, before lunch', pitch: 'true', tod: 'morning',
    line: 'Eight down and 60 behind. Take the last two before {them} draw level.',
    past: [{ by: 'us', runs: 303, wickets: 10, overs: 92 }], now: { runs: 243, wickets: 8, overs: 71, in: at(6, [39, 78], [4, 11]) }, goal: { kind: 'take', wickets: 2, under: 60 }, stars: { by: 'conceded', two: 30, three: 14 },
  },
  {
    id: 'declaration', label: 'Declaration runs', you: 'bat', when: 'Day four, evening', pitch: 'true', tod: 'golden',
    line: 'The captain wants an hour at them tonight. Eighty more in ten overs, and never mind the wickets.',
    past: [{ by: 'us', runs: 341, wickets: 10, overs: 98.2 }, { by: 'them', runs: 298, wickets: 10, overs: 93.1 }], now: { runs: 187, wickets: 3, overs: 48, in: at(2, [66, 101], [28, 44]) }, overs: 10, goal: { kind: 'score', runs: 80 }, stars: { by: 'used', two: 57, three: 51 },
  },
  {
    id: 'last-session', label: 'Fifth-day chase', you: 'bat', when: 'Day five, last session', pitch: 'dry', tod: 'golden',
    line: 'A hundred to win, 24 overs to get them, six wickets in hand, and the pitch is starting to go.',
    past: [{ by: 'them', runs: 318, wickets: 10, overs: 99.2 }, { by: 'us', runs: 274, wickets: 10, overs: 85.4 }, { by: 'them', runs: 231, wickets: 9, overs: 70, declared: true }],
    now: { runs: 176, wickets: 4, overs: 48, in: at(3, [73, 126], [24, 47]) }, overs: 24, goal: { kind: 'chase' }, stars: { by: 'hand', two: 3, three: 5 },
  },
  {
    id: 'save-the-test', label: 'Save the Test', you: 'bat', when: 'Day five, last session', pitch: 'worn', tod: 'golden',
    line: 'The runs do not matter any more. Seven down, the tail for company: bat out 15 overs.',
    past: [{ by: 'them', runs: 421, wickets: 10, overs: 118.3 }, { by: 'us', runs: 266, wickets: 10, overs: 84.3 }, { by: 'them', runs: 243, wickets: 6, overs: 61, declared: true }],
    now: { runs: 171, wickets: 7, overs: 68, in: at(5, [44, 126], [2, 17]) }, overs: 15, goal: { kind: 'survive', lose: 2 }, stars: { by: 'lost', two: 1, three: 0 },
  },
  {
    id: 'last-wicket', label: 'The last wicket', you: 'bat', when: 'Day four, afternoon', pitch: 'true', tod: 'midday',
    line: 'Eighteen to win and one wicket left. Somebody set at one end, number eleven at the other.',
    past: [{ by: 'them', runs: 246, wickets: 10, overs: 78.1 }, { by: 'us', runs: 221, wickets: 10, overs: 70.4 }, { by: 'them', runs: 198, wickets: 10, overs: 63.2 }],
    now: { runs: 206, wickets: 9, overs: 63, in: at(5, [66, 114], [6, 18]) }, goal: { kind: 'chase' }, stars: { by: 'used', two: 36, three: 22 },
  },
  {
    id: 'defend-85', label: 'Defend 85', you: 'bowl', when: 'Day five, morning', pitch: 'worn', tod: 'morning',
    line: 'Only 85 to defend, but the pitch is crumbling and they are four down already. They need 65 more.',
    past: [{ by: 'us', runs: 212, wickets: 10, overs: 69.5 }, { by: 'them', runs: 268, wickets: 10, overs: 86.2 }, { by: 'us', runs: 141, wickets: 10, overs: 49.1 }],
    now: { runs: 21, wickets: 4, overs: 9, in: at(1, [10, 24], [2, 6]) }, goal: { kind: 'defend' }, stars: { by: 'spare', two: 10, three: 24 },
  },
  {
    id: 'spin-web', label: 'Spin web', you: 'bowl', when: 'Day four, evening', pitch: 'worn', tod: 'golden',
    line: 'Puffs of dust, men round the bat, and the ball turning square. They want 89 with five wickets left.',
    past: [{ by: 'us', runs: 304, wickets: 10, overs: 94.3 }, { by: 'them', runs: 251, wickets: 10, overs: 83.4 }, { by: 'us', runs: 163, wickets: 10, overs: 57.1 }],
    now: { runs: 128, wickets: 5, overs: 41, in: at(3, [47, 92], [9, 20]) }, goal: { kind: 'defend' }, stars: { by: 'spare', two: 14, three: 34 }, field: 'test-web',
  },
  {
    id: 'day-five-push', label: 'Four to win', you: 'bowl', when: 'Day five, last session', pitch: 'worn', tod: 'golden',
    line: '{them} have shut up shop. Sixteen overs, four wickets, every fielder you like round the bat.',
    past: [{ by: 'us', runs: 456, wickets: 8, overs: 126, declared: true }, { by: 'them', runs: 301, wickets: 10, overs: 98.1 }, { by: 'us', runs: 219, wickets: 4, overs: 52, declared: true }],
    now: { runs: 148, wickets: 6, overs: 57, in: at(4, [39, 118], [8, 31]) }, overs: 16, goal: { kind: 'take', wickets: 4 }, stars: { by: 'left', two: 12, three: 36 },
  },
  // ---- whole matches
  {
    id: 'one-innings', label: 'Twenty overs in whites', you: 'both', when: 'One sitting', pitch: 'true', tod: 'midday', limit: 20,
    line: 'One innings each, 20 overs a side, red ball, whites and no circle. A whole game in one sitting.', goal: { kind: 'match' },
  },
  {
    id: 'full-test', label: 'Full Test match', you: 'both', when: 'Five days', pitch: 'true', tod: 'morning',
    line: 'Two innings each over 450 overs, with new balls, declarations and the follow-on. Simulate ahead whenever you like from the pause menu.', goal: { kind: 'match' },
  },
];
export const scenarioById = (id: string | undefined): Scenario | null => SCENARIOS.find((s) => s.id === id) ?? null;
/** What two sides are offered: their own moments first. */
export const scenariosFor = (us: string, them: string): Scenario[] => SCENARIOS.filter((s) => !s.theme || (s.theme[0] === us && s.theme[1] === them));
/** The sentence with the names of the sides in it. */
export const tell = (text: string, us: string, them: string): string => text.replaceAll('{us}', us).replaceAll('{them}', them);

/** What a match has to be set up with to play this moment: the player's side, the opposition, and who bats first when that is open. */
export function settingsFor(s: Scenario, us: string, them: string, first: 0 | 1 = 0): Pick<MatchSettings, 'format' | 'teams' | 'first' | 'pitch' | 'tod' | 'sky' | 'ballOvers' | 'scenario'> {
  return { format: 'test', teams: [us, them], first, pitch: s.pitch, tod: s.tod, sky: s.sky ?? 'fair', ballOvers: s.now ? s.now.overs % 80 : 0, scenario: s.id };
}

/** How the match stands when the player takes over, as the scoreboard has it: a list of short facts. */
export function stateOfPlay(s: Scenario, us: Team, them: Team): string[] {
  if (s.goal.kind === 'match') return s.limit ? [`${s.limit} overs a side`, 'One innings each', 'New ball'] : ['Two innings each', '450 overs', 'New ball every 80 overs'];
  const m = createMatch('test'), c = new Challenge(m, s, [us, them], 1), i = innings(m), sides = [us, them], name = (l: { id: number; runs: number } | undefined): string => (l ? `${sides[i.side].players[l.id].short} ${l.runs}` : ''), ahead = lead(m, i.side);
  return [
    i.balls ? `${sides[i.side].name} ${i.runs}/${i.wickets} in ${oversText(i.balls)} overs` : `${sides[i.side].name} to bat`, ...(i.balls ? [`${name(strikerLine(i))}, ${name(nonStrikerLine(i))}`] : []),
    i.target !== null ? `${i.target - i.runs} to win` : m.current === 0 ? '' : ahead > 0 ? `${ahead} ahead` : ahead < 0 ? `${-ahead} behind` : 'Level',
    c.from.balls ? `Ball ${Math.floor(c.from.balls / 6) % 80} overs old` : 'New ball',
  ].filter(Boolean);
}

export type Outcome = 'won' | 'drawn' | 'lost';
export interface Verdict { outcome: Outcome; stars: 0 | 1 | 2 | 3; /** what became of it, in a line */ text: string }
const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;

/** How the second and third star are won. */
export function starText(s: Scenario): [two: string, three: string] {
  const t = s.stars;
  if (!t) return s.limit ? ['win by 10 runs or three wickets', 'win by 30 runs or six wickets'] : ['win the match', 'win by an innings, 100 runs or seven wickets'];
  const say = (n: number): string => t.by === 'lost' ? (n ? `lose no more than ${plural(n, 'wicket')}` : 'lose no wicket') : t.by === 'hand' ? `${plural(n, 'wicket')} in hand` : t.by === 'used' ? `inside ${plural(n, 'ball')}` : t.by === 'left' ? `${plural(n, 'ball')} to spare` : t.by === 'conceded' ? `for no more than ${plural(n, 'run')}` : `by ${plural(n, 'run')}`;
  return [say(t.two), say(t.three)];
}
/** The goal in the imperative. */
export function goalText(s: Scenario): string {
  const g = s.goal, time = s.overs ? ` in ${s.overs} overs` : '';
  switch (g.kind) {
    case 'survive': return `Bat out ${s.overs} overs, losing no more than ${plural(g.lose, 'wicket')}`;
    case 'chase': return `Reach the target${time}`;
    case 'score': return `Score ${g.runs} more${time}`;
    case 'take': return `Take ${plural(g.wickets, 'wicket')}${time}${g.under ? ` for fewer than ${g.under} runs` : ''}`;
    case 'defend': return 'Bowl them out before they reach the target';
    case 'match': return 'Win the match';
  }
}

export class Challenge {
  readonly scenario: Scenario;
  readonly you = 0;
  /** where the innings stood when the player took over */ readonly from: { innings: number; runs: number; wickets: number; balls: number };

  /** Puts a new Test match between these sides into the state the scenario describes. */
  constructor(m: Match, s: Scenario, sides: readonly [Team, Team], seed: number) {
    this.scenario = s;
    if (s.goal.kind !== 'match') {
      const side = (by: By): 0 | 1 => (by === 'us' ? 0 : 1), past = s.past ?? [], batting: By = s.you === 'bat' ? 'us' : 'them', now = side(batting), salt = hashString(s.id);
      const order = [...past.map((p) => side(p.by)), now];
      while (order.length < 4) order.push((1 - order[order.length - 1]) as 0 | 1);
      m.order = order; m.current = past.length;
      m.innings = past.map((p, k) => playedInnings(side(p.by), sides[side(p.by)], sides[1 - side(p.by)], p, null, seed + salt + k));
      m.oversBowled = [...past.map((p) => ballsOf(p.overs)), s.now ? ballsOf(s.now.overs) : 0].reduce((a, b) => a + b, 0) / 6;
      const target = past.length === 3 ? 1 - lead(m, now) : null;
      m.innings.push(s.now ? playedInnings(now, sides[now], sides[1 - now], s.now, target, seed + salt + 9, s.now.in) : freshInnings(now, target));
      // on the last day the clock ends the match itself
      if (target !== null && s.overs) m.format.matchOvers = m.oversBowled + s.overs;
    }
    const i = innings(m);
    this.from = { innings: m.current, runs: i.runs, wickets: i.wickets, balls: i.balls };
  }

  private get goal(): Goal { return this.scenario.goal; }
  private inn(m: Match): Innings { return m.innings[this.from.innings]; }
  /** Balls left; infinite when there is no limit. */
  left(m: Match): number { const o = this.scenario.overs; return o ? Math.max(0, o * 6 - (this.inn(m).balls - this.from.balls)) : Infinity; }
  private measure(m: Match, by: Measure): number {
    const i = this.inn(m), f = this.from;
    switch (by) {
      case 'lost': return i.wickets - f.wickets;
      case 'hand': return m.format.wickets - i.wickets;
      case 'used': return i.balls - f.balls;
      case 'left': return Math.min(9999, this.left(m));
      case 'conceded': return i.runs - f.runs;
      case 'spare': return (i.target ?? 0) - 1 - i.runs;
    }
  }
  private won(m: Match, text: string): Verdict {
    const s = this.scenario.stars, more = s && (s.by === 'hand' || s.by === 'left' || s.by === 'spare'), v = s ? this.measure(m, s.by) : 0;
    return { outcome: 'won', text, stars: !s ? 2 : (more ? v >= s.three : v <= s.three) ? 3 : (more ? v >= s.two : v <= s.two) ? 2 : 1 };
  }

  /** After every ball: null while it is still open. */
  judge(m: Match): Verdict | null {
    const g = this.goal, i = this.inn(m), lost = i.wickets - this.from.wickets, runs = i.runs - this.from.runs, out = i.wickets >= m.format.wickets, over = this.left(m) <= 0, home = i.target !== null && i.runs >= i.target;
    const no = (text: string): Verdict => ({ outcome: 'lost', stars: 0, text }), level = (text: string): Verdict => ({ outcome: 'drawn', stars: 0, text });
    switch (g.kind) {
      case 'survive':
        if (home) return this.won(m, m.result);
        if (out) return no('All out'); if (lost > g.lose) return no(`${plural(lost, 'wicket')} lost: one too many`);
        return over ? this.won(m, i.target !== null ? 'The Test is saved' : lost ? `Through, for the loss of ${plural(lost, 'wicket')}` : 'Through without losing a wicket') : null;
      case 'chase':
        if (home) return this.won(m, m.result);
        if (out) return i.runs === (i.target ?? 0) - 1 ? level('Scores level: a tie') : no(`All out, ${plural((i.target ?? 0) - 1 - i.runs, 'run')} short`);
        return over ? level(`Out of time, ${plural((i.target ?? 0) - i.runs, 'run')} away: a draw`) : null;
      case 'score':
        if (runs >= g.runs || home) return this.won(m, `${i.runs}/${i.wickets}: job done`);
        if (out) return no(`All out, ${plural(g.runs - runs, 'run')} short`);
        return over ? no(`Out of time, ${plural(g.runs - runs, 'run')} short`) : null;
      case 'take':
        if (home) return no(`They got there with ${plural(m.format.wickets - i.wickets, 'wicket')} left`);
        // (a wicket and the last run too many off one ball: the wicket does not count)
        if (g.under !== undefined && runs >= g.under) return no(`${plural(runs, 'run')}: too many`);
        if (lost >= g.wickets || out) return this.won(m, out ? 'Bowled them out' : `${plural(lost, 'wicket')} for ${plural(runs, 'run')}`);
        if (!over) return null;
        return i.target !== null ? level(`They hung on, ${m.format.wickets - i.wickets === 1 ? 'nine' : i.wickets} down: a draw`) : no(`Only ${lost} of the ${g.wickets}`);
      case 'defend':
        if (home) return no(`They got there with ${plural(m.format.wickets - i.wickets, 'wicket')} left`);
        if (out) return i.runs === (i.target ?? 0) - 1 ? level('Scores level: a tie') : this.won(m, `Bowled them out, ${plural((i.target ?? 0) - 1 - i.runs, 'run')} to spare`);
        return over ? level('Out of time: a draw') : null;
      case 'match': {
        if (!m.done) return null;
        if (m.winner === null) return { outcome: 'drawn', stars: this.scenario.limit ? 0 : 1, text: m.result };
        if (m.winner !== this.you) return no(m.result);
        const last = innings(m), short = !!this.scenario.limit, chased = last.side === this.you && last.target !== null, margin = chased ? m.format.wickets - last.wickets : lead(m, 0);
        const by = (wickets: number, runs: number): boolean => margin >= (chased ? wickets : runs);
        return { outcome: 'won', stars: short ? (by(6, 30) ? 3 : by(3, 10) ? 2 : 1) : by(7, 100) || m.result.includes('innings') ? 3 : 2, text: m.result };
      }
    }
  }

  /** What is still wanted, for the screen: a short line, a shorter one, and how far along it is. */
  progress(m: Match): { main: string; side: string; done: number } {
    const g = this.goal, i = this.inn(m), f = this.from, left = this.left(m), lost = i.wickets - f.wickets, runs = i.runs - f.runs, hand = plural(m.format.wickets - i.wickets, 'wicket'), time = Number.isFinite(left) ? plural(left, 'ball') : '';
    const used = this.scenario.overs ? 1 - left / (this.scenario.overs * 6) : 0;
    switch (g.kind) {
      case 'survive': return { main: `Bat out ${time}`, side: `${lost} lost, ${g.lose} allowed`, done: used };
      case 'chase': { const need = Math.max(0, (i.target ?? 0) - i.runs); return { main: `Need ${plural(need, 'run')}${time ? ` from ${time}` : ''}`, side: `${hand} left`, done: clamp01(runs / Math.max(1, runs + need)) }; }
      case 'score': { const need = Math.max(0, g.runs - runs); return { main: `${plural(need, 'more run')}${time ? ` from ${time}` : ''}`, side: `${hand} left`, done: clamp01(runs / g.runs) }; }
      case 'take': { const need = Math.max(0, g.wickets - lost); return { main: `${plural(need, 'more wicket')}${time ? ` in ${time}` : ''}`, side: g.under !== undefined ? `${plural(Math.max(0, g.under - runs), 'run')} to play with` : `${plural(runs, 'run')} given away`, done: clamp01(lost / g.wickets) }; }
      case 'defend': return { main: `${plural(m.format.wickets - i.wickets, 'more wicket')}`, side: `${plural(Math.max(0, (i.target ?? 0) - i.runs), 'run')} left to defend`, done: clamp01(lost / Math.max(1, m.format.wickets - f.wickets)) };
      case 'match': {
        const now = innings(m), ahead = lead(m, 0), overs = m.format.matchOvers - m.oversBowled;
        const main = now.target !== null ? (now.side === 0 ? `Need ${plural(Math.max(0, now.target - now.runs), 'run')}` : `Defend ${Math.max(0, now.target - now.runs)}`) : m.current === 0 ? (now.side === 0 ? 'Set a total' : 'Bowl them out') : ahead === 0 ? 'Level' : ahead > 0 ? `Lead by ${ahead}` : `Trail by ${-ahead}`;
        return { main, side: Number.isFinite(m.format.overs) ? plural(Math.max(0, m.format.overs * 6 - now.balls), 'ball') + ' left' : `Day ${Math.min(5, 1 + Math.floor(m.oversBowled / 90))}, ${Math.ceil(overs)} overs left`, done: Number.isFinite(m.format.overs) ? clamp01(now.balls / (m.format.overs * 6)) : clamp01(m.oversBowled / m.format.matchOvers) };
      }
    }
  }

  /** What the side batting is asked to do, for the computer's judgement on both sides; null when the scoreboard says it all. */
  brief(m: Match): Brief | null {
    const g = this.goal, i = this.inn(m), left = Math.max(1, this.left(m));
    switch (g.kind) {
      case 'survive': return { left, need: null, hold: true };
      case 'chase': return { left, need: Math.max(0, (i.target ?? 0) - i.runs), hold: left < 1e5 && (((i.target ?? 0) - i.runs) * 6) / left > 11 };
      case 'score': return { left, need: Math.max(0, g.runs - (i.runs - this.from.runs)), hold: false };
      case 'take': return i.target !== null ? { left, need: null, hold: true } : { left: Infinity, need: null, hold: false, hunt: 0.85 };
      case 'defend': return { left: Infinity, need: Math.max(0, (i.target ?? 0) - i.runs), hold: false };
      case 'match': return null;
    }
  }
}
