// Everything that happens in a match, as it happens. The simulation writes these; sound, crowd, cameras and the HUD read them.
import type { ShotName } from '../physics/cricket-rules.ts';
import type { DismissalKind } from '../physics/cricket-rules.ts';
import type { DeliveryKind, ReleaseGrade } from '../physics/cricket-bowling.ts';
import type { TimingGrade } from '../physics/cricket-swing.ts';
import type { Signal } from '../characters/fielding-anim.ts';
import type { End } from './running.ts';
import type { Person } from './people.ts';
import type { ReviewKind } from './umpiring.ts';

/** Where something happened, in the pitch frame of the moment. */
interface At { x: number; y: number; z: number }

export type MatchEvent =
  | { type: 'setup'; cut: boolean } | { type: 'runup' } | { type: 'gather'; error: number } | { type: 'footfall'; who: Person; heavy: boolean }
  | ({ type: 'release'; kind: DeliveryKind; label: string; kmh: number; grade: ReleaseGrade; noBall: boolean } & At)
  | ({ type: 'bounce'; speed: number; strip: boolean; first: boolean; /** ground coordinates, for the mark on the turf */ gx: number; gy: number } & At)
  | ({ type: 'bat'; quality: number; speed: number; face: number; shot: ShotName; grade: TimingGrade | null; lofted: boolean } & At)
  | ({ type: 'beaten'; gap: number } & At)
  | ({ type: 'body'; part: 'pad' | 'thigh' | 'body' | 'helmet' | 'glove' | 'arm'; speed: number } & At)
  | ({ type: 'stumps'; end: End; speed: number; bowled: boolean } & At)
  | { type: 'take'; who: Person; speed: number } | { type: 'catch'; who: Person; chance: number; dive: boolean } | { type: 'drop'; who: Person }
  | { type: 'stop'; who: Person; dive: boolean } | { type: 'misfield'; who: Person } | { type: 'throw'; who: Person; to: End; speed: number }
  | { type: 'call'; call: 'yes' | 'no' | 'wait' | 'two' } | { type: 'run'; total: number }
  | { type: 'boundary'; runs: 4 | 6; angle: number; distance: number } | ({ type: 'rope' | 'fence' | 'splash' | 'bank'; speed: number } & At)
  | { type: 'appeal'; kind: ReviewKind | 'stumped' } | { type: 'decision'; out: boolean; kind: ReviewKind | 'stumped' } | { type: 'signal'; signal: Signal }
  | { type: 'review'; state: 'open' | 'offer' | 'done'; overturned?: boolean; kept?: boolean }
  | { type: 'scored'; symbol: string; total: number; runs: number; legal: boolean }
  | { type: 'wicket'; kind: DismissalKind; batter: number; runs: number; balls: number; text: string }
  | { type: 'milestone'; batter: number; runs: number } | { type: 'feat'; bowler: number; feat: 'hattrick' | 'fivefor' }
  | { type: 'newball' } | { type: 'freehit' } | { type: 'over'; number: number; runs: number; wickets: number } | { type: 'ends'; number: number } | { type: 'innings'; ended: boolean } | { type: 'result'; text: string };
