// What the Masterclass shows of each batter: a handful of strokes and, for each, the one thing to look at.
// Data only: masterclass.ts finds the ball that asks for the stroke and has it bowled.
import type { FinishId, Move } from '../characters/batting-style.ts';
import type { StrokeKind } from '../physics/cricket-swing.ts';

export interface StrokeNote {
  stroke: StrokeKind;
  /** one line on what to look at */ look: string;
  /** what the stroke is called here, where that is not its ordinary name */ label?: string;
  /** field angle, + to the off side, where it is not the ordinary one */ aim?: number;
  power?: number; loft?: number;
  /** the foot his weight is on, where the stroke can be played off either */ foot?: 'front' | 'back';
  /** bowled by a spinner or by a quick, where either would do */ to?: 'pace' | 'spin';
  /** metres down the pitch to meet it */ advance?: number;
  /** where he goes about his crease as it is bowled, and where the ball is then: metres outside off, and from the stumps */ move?: Move; off?: number; x?: number;
  /** the finish the line is about: he plays the stroke until it ends like that */ end?: FinishId;
}

/** By the batter's signature, the most telling stroke first. */
export const NOTES: Record<string, readonly StrokeNote[]> = {
  // ---- the greats
  gokhale: [
    { stroke: 'drive', power: 0.62, end: 'present', look: 'Full face, high elbow, and the bat stops on the line of the ball: no follow-through needed.' },
    { stroke: 'coverdrive', power: 0.8, look: 'The head is over the front knee before the hands move, and the weight goes through the ball.' },
    { stroke: 'uppercut', look: 'Leans back under the bounce and lets the pace carry it over third man.' },
    { stroke: 'paddle', look: 'Down early with the bat laid almost flat: the ball is only helped on its way round the corner.' },
    { stroke: 'punch', power: 0.75, look: 'Up on the toes, bat straight, hands high: hardly a swing, and it races away.' },
  ],
  dhariwal: [
    { stroke: 'squaredrive', power: 0.95, look: 'The front foot barely moves. Look at the hands: they go hard through the line and never check.' },
    { stroke: 'cut', power: 1, look: 'Room is all it takes: the back leg stays put and the arms throw the bat at the ball.' },
    { stroke: 'uppercut', power: 1, look: 'Not a leave and not a duck: the blade slices under it, over the slips and away.' },
    { stroke: 'insideout', label: 'Loft over cover', to: 'pace', power: 0.95, loft: 0.7, look: 'Leg side of the ball, front leg cleared, and a free swing through extra cover.' },
    { stroke: 'slogsweep', power: 1, look: 'One knee down to the spinner and the whole arc of the bat over mid-wicket.' },
  ],
  shenoy: [
    { stroke: 'coverdrive', power: 0.7, end: 'flow', look: 'A long stride to the pitch of the ball, elbow high, the ball kept under the eyes.' },
    { stroke: 'defence', look: 'Bat and pad together, soft hands, and the ball drops dead in front of the toes.' },
    { stroke: 'leave', look: 'Knows where off stump is: the hands come high and inside, the eyes never leave the ball.' },
    { stroke: 'flick', power: 0.7, look: 'Waits for it to come under the nose, then the wrists roll it through mid-wicket.' },
    { stroke: 'cut', power: 0.8, look: 'Right back and across, on top of the bounce, and the wrists roll to keep it down.' },
  ],
  kirwan: [
    { stroke: 'pull', power: 1, end: 'rolled', look: 'Looks to come forward, then rocks back: arms long, hit in front of square, the wrists rolled over it.' },
    { stroke: 'frontpull', power: 1, look: 'Not short enough for anybody else: the front foot is down already, and still it goes through mid-wicket.' },
    { stroke: 'hook', power: 0.95, look: 'Inside the line of the ball, eyes level with it, and round on the back foot.' },
    { stroke: 'drive', power: 0.9, look: 'The biggest stride of them all: the front pad goes at the ball and the bat follows it down the ground.' },
    { stroke: 'coverdrive', power: 0.9, look: 'Hands low and in front, the weight pouring forward onto a bent front knee.' },
  ],
  wijeratne: [
    { stroke: 'coverdrive', power: 0.9, end: 'crane', label: 'Cover drive on one knee', look: 'Down on the back knee, the front leg takes all the weight, and the bat is held high over the shoulder.' },
    { stroke: 'sweep', look: 'Front pad beside the line, head over it, and the wrists keep it on the ground.' },
    { stroke: 'cut', power: 0.85, look: 'Late and close to the body, the blade coming down on top of the ball.' },
    { stroke: 'flick', power: 0.75, look: 'Weight still going forward as the bottom hand turns it off the pads.' },
  ],
  grewal: [
    { stroke: 'loft', power: 1, end: 'flourish', look: 'The backlift is as high as anybody’s, and the finish is higher: hands over the shoulder.' },
    { stroke: 'pickup', power: 1, look: 'Hardly a stride: the wrists lift a length ball off the hip and over mid-wicket.' },
    { stroke: 'slog', power: 1, look: 'Front leg out of the way, and the long arms do the rest.' },
    { stroke: 'coverdrive', power: 0.85, end: 'flourish', look: 'Tall and loose: the bat swings in a full circle and wraps round the shoulder.' },
  ],
  hollis: [
    { stroke: 'reversesweep', power: 1, look: 'The hands turn over before the ball pitches: a left-hander’s sweep from a right-hander’s stance.' },
    { stroke: 'scoop', look: 'Across and down early, face turned to the sky, and the pace of the ball lifts it over fine leg.' },
    { stroke: 'slog', power: 1, end: 'fallaway', look: 'Front leg cleared before the ball is halfway, and a swing so hard that the feet go with it.' },
    { stroke: 'insideout', to: 'spin', power: 0.95, look: 'Steps to leg to make room and hits against the turn, over extra cover.' },
    { stroke: 'switchhit', power: 1, look: 'Hands and feet change over as the ball is let go: it is a left-hander who meets it.' },
    { stroke: 'reverseramp', look: 'The bat turned over and laid under the ball, which flies on over the slips.' },
  ],
  maynard: [
    { stroke: 'slog', power: 1, end: 'baseball', look: 'A wide base that never moves: the hips clear and the bat comes through in one huge arc.' },
    { stroke: 'loft', power: 1, look: 'Straight back over the bowler with the head still and the arms at full stretch.' },
    { stroke: 'pull', power: 1, loft: 0.7, end: 'baseball', look: 'No need to get up to it: flat bat, front leg cleared, all forearms.' },
    { stroke: 'swat', power: 1, look: 'Back of a length and still down the ground: a flat bat and a very short lift.' },
    { stroke: 'drive', power: 1, look: 'A short stride and a very heavy bat: it leaves faster than it came.' },
  ],
  // ---- playing now
  khurana: [
    { stroke: 'coverdrive', power: 0.9, end: 'wrap', look: 'A long stride, the head right over the ball, and the wrists snap through at the last.' },
    { stroke: 'flick', power: 0.85, look: 'A ball on off stump finds mid-wicket: the bottom hand takes over just after contact.' },
    { stroke: 'punch', power: 0.8, look: 'On the back foot with the weight still going towards the ball.' },
    { stroke: 'jab', power: 0.85, end: 'pulldown', look: 'No room for a pull, so the elbows stay in and the bottom hand punches it through mid-wicket.' },
    { stroke: 'ondrive', power: 0.8, look: 'The hardest drive there is: front foot beside the line, and the head does not fall over.' },
  ],
  deshmukh: [
    { stroke: 'pull', power: 0.95, loft: 0.35, look: 'Picks it up before anybody else, rocks back and waits: it looks like slow motion at full speed.' },
    { stroke: 'frontpull', power: 0.95, loft: 0.35, look: 'A length ball, off the front foot: hardly a step, tall behind it, and the arms swing free.' },
    { stroke: 'hook', power: 0.95, loft: 0.6, end: 'lazy', look: 'A front leg in the air, a swivel, and the ball helped on over long leg.' },
    { stroke: 'loft', power: 0.9, look: 'No heave: a drive with the same easy swing, met a hand’s breadth earlier.' },
    { stroke: 'coverdrive', power: 0.8, look: 'Late hands: the bat is still up when the ball has pitched.' },
  ],
  nambiar: [
    { stroke: 'coverdrive', power: 0.8, end: 'poised', look: 'Side on and compact: the elbow leads, and the finish is up beside the ear.' },
    { stroke: 'latecut', look: 'Lets it go past the hip, then drops the bat on it.' },
    { stroke: 'leave', look: 'Shoulders arms with the bat tucked up out of harm, still in line, still watching.' },
    { stroke: 'defence', look: 'Bat beside the pad, played under the eyes with nothing in front of them.' },
    { stroke: 'punch', power: 0.8, look: 'Stands tall in the crease and meets it at the top of its bounce.' },
  ],
  prescott: [
    { stroke: 'coverdrive', power: 0.75, look: 'Hands and ball meet right under the chin: placed more than struck.' },
    { stroke: 'latecut', look: 'So late that the keeper is already reaching for it.' },
    { stroke: 'steer', label: 'Dab to third', look: 'Opens the face at the very last and uses the pace to run it down to third.' },
    { stroke: 'reversesweep', power: 0.75, look: 'Quick feet, soft hands, and the bat turned over as the knee goes down.' },
    { stroke: 'reverseramp', look: 'Late and light: the bat goes under the ball, and its own pace carries it over the slips.' },
    { stroke: 'backdefence', look: 'Back and across, high on the toes, and the ball killed beneath the eyes.' },
  ],
  weir: [
    { stroke: 'flick', power: 0.8, look: 'The shuffle across takes the pads in front of off stump: anything straight goes to leg.' },
    { stroke: 'coverdrive', power: 0.85, end: 'wrap', look: 'Both feet still on the move, and yet the bat comes down straight and wraps round the shoulder.' },
    { stroke: 'cut', power: 0.8, look: 'From so far across that width is no longer width: the hands chop down on it.' },
    { stroke: 'pull', power: 0.8, look: 'Already back and across: the swivel comes from the hips.' },
    { stroke: 'leave', look: 'The most theatrical leave in the game: watch the bat after the ball has gone.' },
  ],
  thakkar: [
    { stroke: 'scoop', label: 'Falling scoop', look: 'Goes down with the ball and lets the swing take the body over.' },
    { stroke: 'slogsweep', power: 1, look: 'One knee down and everything thrown at it: the bat ends right round behind the back.' },
    { stroke: 'loft', to: 'spin', advance: 1.2, power: 1, end: 'onehand', look: 'Down the pitch first, then over the bowler, and by the end only one hand is on the bat.' },
    { stroke: 'pull', power: 1, loft: 0.5, look: 'Off one leg if need be: the shoulders do the work.' },
    { stroke: 'cut', power: 1, look: 'The arms go at it and the feet catch up afterwards.' },
  ],
  mehra: [
    { stroke: 'jab', power: 0.75, end: 'pulldown', look: 'No big swing: elbows in, a short flat jab, and it still goes for four.' },
    { stroke: 'drive', power: 0.75, end: 'present', look: 'Upright, on the up, and the bat face shown to the bowler all the way.' },
    { stroke: 'coverdrive', power: 0.8, look: 'A small stride and a high front elbow: timing, not muscle.' },
    { stroke: 'punch', power: 0.75, look: 'On top of the bounce with the back leg straight.' },
  ],
  tanner: [
    { stroke: 'cut', power: 1, look: 'Stays leg side of the ball and slaps it square, off either foot.' },
    { stroke: 'squaredrive', power: 1, look: 'Through point on the up, with the hands thrown at it.' },
    { stroke: 'pull', power: 0.95, look: 'Opens the chest and drags it from outside off.' },
    { stroke: 'uppercut', power: 0.95, look: 'Gives it room and lifts it over the cordon.' },
    { stroke: 'slog', power: 0.95, look: 'Front leg cleared, eyes level, over cow corner.' },
  ],
  harrow: [
    { stroke: 'steer', label: 'Dab to third', look: 'Waits longer than anybody: the ball is almost past when the face opens.' },
    { stroke: 'punch', power: 0.65, look: 'Back foot, soft hands, bat close to the body.' },
    { stroke: 'latecut', look: 'Played beside the back hip with the wrists alone.' },
    { stroke: 'coverdrive', power: 0.65, look: 'A small, exact step, and the bat checked just after the ball.' },
    { stroke: 'backdefence', look: 'So late and so soft that the ball lands by the crease.' },
  ],
};

/** For anybody without a page of notes. */
export const EVERYBODY_ELSE: readonly StrokeNote[] = [
  { stroke: 'coverdrive', power: 0.85, look: 'Where the front foot goes, and how high the hands finish.' },
  { stroke: 'defence', look: 'How the bat waits for the ball, and how soft the hands are.' },
  { stroke: 'cut', power: 0.85, look: 'How far back and across, and how late the bat comes down.' },
  { stroke: 'pull', power: 0.85, look: 'The weight going back, and the turn of the hips after it.' },
  { stroke: 'flick', power: 0.75, look: 'The moment the bottom hand takes over.' },
  { stroke: 'sweep', look: 'The front pad, the head, and the ball all on one line.' },
];
export const notesFor = (signature: string | undefined): readonly StrokeNote[] => (signature && NOTES[signature]) || EVERYBODY_ELSE;
