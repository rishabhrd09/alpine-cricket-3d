// The Masterclass: one batter, one stroke, one ball. The ball that asks for the stroke is bowled by the ordinary match
// engine to the ordinary batter, off screen and in a moment, kept on tape, and then shown again and again: at full speed
// first, then slowly, from wherever the viewer stands. Nothing here draws, and nothing is written down anywhere.
import { clamp, hashString } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { PITCH } from '../physics/cricket-ball.ts';
import { releaseY } from '../physics/cricket-bowling.ts';
import type { DeliveryKind } from '../physics/cricket-bowling.ts';
import type { TimeOfDay } from '../physics/conditions.ts';
import { offSign } from '../physics/cricket-rules.ts';
import { STROKES, strokeLabel } from '../physics/cricket-swing.ts';
import type { StrokeKind } from '../physics/cricket-swing.ts';
import { SIGNATURE_BATTING } from '../characters/signature-batting.ts';
import type { MatchEvent } from './events.ts';
import { NOTES, notesFor } from './masterclass-notes.ts';
import type { StrokeNote } from './masterclass-notes.ts';
import { MatchController } from './match-controller.ts';
import type { SetPiece } from './match-controller.ts';
import { NATIONS } from './nations.ts';
import { Recorder, capture, letGo, makeStage, turnBall } from './stage.ts';
import type { Actor, Stage } from './stage.ts';
import type { Player, Team } from './teams.ts';

export interface Pupil { player: Player; team: Team }
/** Everybody worth watching: the greats, then the six everybody asks for, those with notes of their own, and the rest side by side. Bowlers who only hold a bat are left out. */
export const PUPILS: readonly Pupil[] = (() => {
  const all = [...NATIONS].sort((a, b) => Number(b.id === 'grt') - Number(a.id === 'grt')).flatMap((team) => team.players.map((player) => ({ player, team })));
  const first = 'gokhale dhariwal shenoy kirwan wijeratne grewal hollis maynard khurana deshmukh nambiar prescott weir thakkar'.split(' '), rank = (s: string): number => { const i = first.indexOf(s); return i >= 0 ? i : NOTES[s] ? 50 : 99; };
  return all.filter(({ player: p }) => p.signature && p.bat >= 0.6 && (NOTES[p.signature] || SIGNATURE_BATTING[p.signature])).sort((a, b) => rank(a.player.signature as string) - rank(b.player.signature as string));
})();

/** The ball that asks for each stroke: who bowls it, where it pitches (metres from the stumps), the line it is on as it reaches the bat (metres outside off), and how hard it is hit when nothing is said. */
interface Ball { by: 'fast' | 'spin'; kind: DeliveryKind; x: number; off: number; power?: number; loft?: number; /** directions to try, where the ordinary one runs into his own pads */ aims?: readonly number[] }
const fast = (kind: DeliveryKind, x: number, off: number, o: Partial<Ball> = {}): Ball => ({ by: 'fast', kind, x, off, ...o }), slow = (kind: DeliveryKind, x: number, off: number, o: Partial<Ball> = {}): Ball => ({ by: 'spin', kind, x, off, ...o });
const BALLS: Record<StrokeKind, Ball> = {
  leave: fast('outswinger', 6.6, 0.46), duck: fast('bouncer', 11, 0),
  defence: fast('outswinger', 4.7, 0.1), backdefence: fast('outswinger', 8.2, 0.08), drive: fast('outswinger', 4.4, 0.06), ondrive: fast('inswinger', 4.3, 0), coverdrive: fast('outswinger', 4.3, 0.36), squaredrive: fast('outswinger', 4.6, 0.52),
  latecut: fast('outswinger', 7.6, 0.46), cut: fast('outswinger', 8.2, 0.6), pull: fast('bouncer', 9.4, -0.02), hook: fast('bouncer', 10.6, -0.12), glance: fast('inswinger', 6, -0.14, { aims: [-142, -130, -118, -150, -112] }), flick: fast('inswinger', 4.9, -0.04),
  sweep: slow('offbreak', 3.7, 0.12), reversesweep: slow('offbreak', 3.7, 0.12), scoop: fast('slower', 3.4, 0.06, { aims: [-148, -138, -200, -132, -155] }), loft: fast('outswinger', 4.1, 0.08, { loft: 0.75 }), slogsweep: slow('offbreak', 3.7, 0.1, { loft: 0.8 }), insideout: slow('offbreak', 3.8, 0.14, { loft: 0.7 }),
  punch: fast('outswinger', 7.8, 0.16), steer: fast('outswinger', 6.8, 0.32), uppercut: fast('bouncer', 10, 0.42, { loft: 0.8, power: 1 }), pickup: fast('inswinger', 5.4, -0.04, { loft: 0.75 }), slog: fast('slower', 5, 0.08, { loft: 0.85 }), paddle: slow('offbreak', 3.7, 0.04, { aims: [-124, -120, -116, -112, -108] }),
  frontpull: fast('outswinger', 7.4, 0.02), jab: fast('outswinger', 8.4, -0.04), swat: fast('outswinger', 8.2, 0.02, { loft: 0.7 }), switchhit: slow('offbreak', 3.9, 0.12, { loft: 0.8 }), reverseramp: fast('slower', 3.6, 0.1),
};
/** the same strokes to the other kind of bowler */
const SPUN: Partial<Record<StrokeKind, Ball>> = { loft: slow('offbreak', 4, 0.1, { loft: 0.8 }), coverdrive: slow('offbreak', 3.4, 0.4), cut: slow('topspinner', 6.4, 0.55), defence: slow('offbreak', 4, 0.15) };
const FAST: Partial<Record<StrokeKind, Ball>> = { insideout: fast('outswinger', 4.2, 0.2, { loft: 0.7 }) };

export const LOOKS = ['side', 'front', 'behind', 'hands'] as const;
export type Look = (typeof LOOKS)[number];
export const LOOK_LABEL: Record<Look, string> = { side: 'Side on', front: 'In front', behind: 'Behind', hands: 'Hands' };
export const SPEEDS = [1, 0.5, 0.25] as const;
export type Speed = (typeof SPEEDS)[number];
export const SPEED_LABEL: Record<Speed, string> = { 1: 'Full speed', 0.5: 'Half', 0.25: 'Quarter' };
/** Which batter, which stroke, seen from where and how fast: names as in the notes ('gokhale', 'drive'). `at` stops the tape so many seconds from the moment the bat meets the ball. */
export interface Choice { batter?: string; stroke?: string; view?: string; speed?: number; at?: number }

/** seconds of tape before and after the bat meets the ball: the run-up is seen once, the slow part is all stroke */
const BEFORE = 2.5, AFTER = 2.3, SLOW_BEFORE = 0.95, SLOW_AFTER = 1.05, HELD = 0.55;
const HEARD = new Set<MatchEvent['type']>(['footfall', 'bounce', 'bat', 'take', 'body', 'stumps']);
const STEP = 1 / 120, TRIES = 5, L = PITCH.length;

export class Masterclass {
  /** places in PUPILS and in the notes */ who = 0; stroke = 0;
  look: Look = 'side'; speed: Speed = 0.25;
  paused = false;
  /** the first pass is always at full speed */ slow = false;
  /** seconds from the bat meeting the ball */ t = -BEFORE;
  m: MatchController | null = null;
  /** what happened to the ball: for the caption, and for whoever wants to be sure */ hit: { quality: number; face: number; shot: string; speed: number } | null = null;
  bounce: [number, number] | null = null; /** how the stroke ended: a name in FINISH */ finish = '';
  readonly stage: Stage = makeStage();
  onCue: ((e: MatchEvent, m: MatchController) => void) | null = null;
  private tape: Recorder | null = null;
  private meets = 0; private held = 0;
  private cues: { t: number; e: MatchEvent }[] = [];

  get pupil(): Pupil { return PUPILS[this.who]; }
  get notes(): readonly StrokeNote[] { return notesFor(this.pupil.player.signature); }
  get note(): StrokeNote { return this.notes[this.stroke] ?? this.notes[0]; }
  get title(): string { return labelOf(this.note); }
  /** who bowled it, and what */ get bowled(): string { const l = this.m?.last, b = this.m?.bowler.player; return l && b ? `${b.name}, ${l.label.toLowerCase()}, ${Math.round(l.kmh)} km/h` : ''; }
  /** 0..1 through the pass on screen */ get k(): number { const [a, z] = this.span; return clamp((this.t - a) / (z - a), 0, 1); }
  get rate(): number { return this.slow ? this.speed : 1; }
  private get span(): [number, number] { return this.slow ? [-SLOW_BEFORE, SLOW_AFTER] : [Math.max(-BEFORE, (this.tape?.from ?? 0) - this.meets + 0.02), AFTER]; }

  /** Takes over whatever is asked for and exists; true when another ball has to be bowled for it. */
  choose(c: Choice): boolean {
    const who = c.batter === undefined ? this.who : Math.max(0, PUPILS.findIndex((p) => p.player.signature === c.batter)), other = who !== this.who;
    // the same stroke by somebody else, where there is one to show
    const same = this.note.stroke, was = this.stroke; this.who = who;
    if (c.stroke !== undefined) this.stroke = Math.max(0, this.notes.findIndex((n) => n.stroke === c.stroke)); else if (other) this.stroke = Math.max(0, this.notes.findIndex((n) => n.stroke === same));
    if (LOOKS.includes(c.view as Look)) this.look = c.view as Look;
    if (SPEEDS.includes(c.speed as Speed)) this.speed = c.speed as Speed;
    return other || was !== this.stroke || !this.m;
  }
  nextBatter(by: number): Choice { return { batter: PUPILS[(this.who + by + PUPILS.length) % PUPILS.length].player.signature }; }
  nextStroke(by: number): Choice { const n = this.notes; return { stroke: n[(this.stroke + by + n.length) % n.length].stroke }; }

  /** The ball, the bowler and the stroke for what is chosen. `n` counts the tries: another bowler, and a slightly different length. */
  piece(n = 0): { teams: [string, string]; seed: number; set: SetPiece } {
    const { player, team } = this.pupil, s = this.note, b = (s.to === 'spin' ? SPUN[s.stroke] : s.to === 'pace' ? FAST[s.stroke] : undefined) ?? BALLS[s.stroke], os = offSign(player.hand), seed = hashString(`${player.signature}/${s.stroke}`) % 100000 + n;
    // the greats bowl at everybody else, and Australia at the greats
    const them = NATIONS.find((t) => t.id === (team.id === 'grt' ? 'aus' : 'grt')) as Team, able = them.players.filter((p) => p.bowl && (p.bowl.style !== 'pace') === (b.by === 'spin') && p.bowl.accuracy > 0.8 && p.bowl.repertoire.includes(b.kind)), bowler = able[seed % able.length];
    // from the hand straight to the bat: where that line comes down on the pitch
    const x = (s.x ?? b.x) + (s.advance ?? 0) * 0.6 + [0, 0.3, -0.3, 0.5, -0.5][n % 5], x0 = L - 1.5, y0 = releaseY(bowler.bowl?.arm ?? 'right', 'over'), y = y0 + (((s.off ?? b.off) * os - y0) * (x0 - x)) / (x0 - 1.3), spec = s.stroke === 'leave' || s.stroke === 'duck' ? null : STROKES[s.stroke];
    return { teams: [team.id, them.id], seed, set: { batter: player.id, bowler: bowler.id, advance: s.advance, move: s.move, plan: { kind: b.kind, side: 'over', x, y, seam: 0, effort: 1, wide: 0 }, stroke: { kind: s.stroke, aim: s.aim ?? b.aims?.[n % 5] ?? spec?.aim ?? 0, power: s.power ?? b.power ?? 0.85, loft: s.loft ?? b.loft ?? 0, ...(s.foot && { foot: s.foot }) } } };
  }

  /** Has the ball bowled and the stroke played until it comes off, keeps it on tape and starts to show it. `rest` lets the page breathe; `note` hears everything as it happens. False when something else was chosen meanwhile. */
  async bowl(tod: TimeOfDay, rest: () => Promise<void> = async () => undefined, note: (e: MatchEvent, m: MatchController) => void = () => undefined): Promise<boolean> {
    const mine = ++this.asked;
    // no two strokes finish quite alike: where the note is about the finish, he plays it until that is the one we see
    let fair = -1;
    for (let n = 0, last = this.note.end ? TRIES * 4 : TRIES; n <= last; n++) {
      const over = n === last, how = await this.take(over ? Math.max(0, fair) : n, tod, mine, rest, note, over);
      if (how === null) return false;
      if (how === 'right') break;
      if (how === 'fair' && fair < 0) fair = n;
    }
    this.again();
    return true;
  }
  /** One ball. 'right' when it is worth showing: met by the middle and not caught, or let go and past everything; 'fair' when only the finish is not the one the note is about; null when it is no longer wanted. */
  private async take(n: number, tod: TimeOfDay, mine: number, rest: () => Promise<void>, note: (e: MatchEvent, m: MatchController) => void, any: boolean): Promise<'right' | 'fair' | 'spoilt' | null> {
    // nobody plays, nobody scores: a match of one ball, thrown away afterwards
    const { end } = this.note, { teams, seed, set } = this.piece(n), none = set.stroke.kind === 'leave' || set.stroke.kind === 'duck', m = new MatchController({ format: 't20', teams, first: 0, humans: [false, false], pitch: 'true', tod, sky: 'fair', seed });
    const tape = (this.tape ??= new Recorder(BEFORE + AFTER + 1.4, 120)), s = this.stage, cues: { t: number; e: MatchEvent }[] = [];
    m.arrange(set); m.take(); note({ type: 'setup', cut: true }, m); tape.clear();
    let meets = 0, hit: Masterclass['hit'] = null, bounce: [number, number] | null = null, spoilt = false, last = performance.now();
    // the bowler starts a little later at every try: how a stroke ends hangs on when the ball is met
    for (let i = 0; i < (0.9 + 0.11 * n) / STEP; i++) m.step(STEP);
    m.startRunUp();
    // the run-up, the ball, the stroke, and what came of it
    for (let i = 0; i < 14 / STEP && !(meets && m.now > meets + AFTER + 0.1); i++) {
      const before = m.now, release = m.action?.run.tRelease ?? 0;
      m.step(STEP);
      for (const e of m.take()) {
        note(e, m); if (HEARD.has(e.type)) cues.push({ t: m.now, e });
        if (e.type === 'release') letGo(m, s.spin);
        if (e.type === 'bounce' && e.first && !bounce) bounce = [e.x, e.y];
        if (e.type === 'bat' && !hit) { meets = m.now; hit = { quality: e.quality, face: e.face, shot: e.shot.name, speed: e.speed }; if (!any && end && end !== m.body['end']?.id) return e.face === 1 ? 'fair' : 'spoilt'; }
        spoilt ||= e.type === 'catch' || e.type === 'body' || e.type === 'stumps';
      }
      // a ball that is let go is met by the eyes alone, as it goes past
      if (!meets && ((none && m.phase === 'flight' && m.ball.x < 1.2) || (m.phase !== 'runup' && m.phase !== 'flight'))) meets = m.now;
      if (m.phase !== 'runup' || m.runT > release - BEFORE) { m.pose(); capture(m, s); turnBall(s.spin, ...s.turn, m.now - before); m.seam(s.spin); tape.push(s); }
      if (performance.now() - last > 24) { await rest(); if (mine !== this.asked) return null; last = performance.now(); }
    }
    this.m = m; this.cues = cues; this.meets = meets; this.hit = hit; this.bounce = bounce;
    this.finish = m.body['end']?.id ?? '';
    return !spoilt && (none ? !hit : hit?.face === 1) ? 'right' : 'spoilt';
  }
  private asked = 0;

  /** From the top: the whole ball at full speed. */
  again(): void { this.slow = false; this.t = this.span[0]; this.held = 0; this.paused = false; }
  /** Stops at a moment, seconds from the bat meeting the ball. */
  seek(t: number): void { this.paused = true; this.t = clamp(t, (this.tape?.from ?? 0) - this.meets + 0.01, (this.tape?.to ?? 0) - this.meets - 0.01); }
  /** Shows the stroke at another speed, at once. */
  setSpeed(s: Speed): void { this.speed = s; this.slow = s < 1; this.t = this.span[0]; this.held = 0; this.paused = false; }

  /** Runs the tape on, round and round, and returns the picture; null before the first ball. */
  frame(dt: number): Stage | null {
    const { tape, m } = this;
    if (!tape || !m) return null;
    if (!this.paused) {
      const from = this.t, end = this.span[1];
      this.t = Math.min(end, from + dt * this.rate);
      if (this.t > from) for (const c of this.cues) if (c.t - this.meets > from && c.t - this.meets <= this.t) this.onCue?.(c.e, m);
      // held for a moment at the end, then slowly, then all over again
      if (this.t >= end && (this.held += dt) > HELD) { this.held = 0; this.slow = !this.slow && this.speed < 1; this.t = this.span[0]; }
    }
    tape.sample(this.meets + this.t, this.stage);
    return this.stage;
  }
  /** The batter in the picture. */
  get batter(): Actor | null { const p = this.m?.facing; for (let i = 0; i < this.stage.count; i++) if (this.stage.actors[i].who === p) return this.stage.actors[i]; return null; }

  /** Lets go of the tape and of everybody on it. */
  close(): void { this.asked++; this.m = null; this.tape = null; this.cues = []; this.hit = null; this.stage.actors.forEach((a) => { a.who = null; }); this.stage.count = 0; }
}
export const labelOf = (n: StrokeNote): string => n.label ?? strokeLabel(n.stroke);

/** Where the camera stands, pitch frame, and how wide it sees; `hands` is where the batter holds the bat, `down` how far he comes down the pitch. These four belong to the Masterclass alone. */
export function standpoint(look: Look, off: 1 | -1, hands: Vec3, down = 0): { eye: Vec3; at: Vec3; fov: number } {
  switch (look) {
    case 'side': return { eye: [2.2 + down, off * 6.6, 1.3], at: [1.45 + down, 0, 0.92], fov: 27 };
    case 'front': return { eye: [7.4 + down, off * 1.55, 1.35], at: [1.2 + down, off * 0.05, 0.76], fov: 29 };
    case 'behind': return { eye: [-3.5, off * 2.5, 1.7], at: [2.2, off * 0.1, 0.68], fov: 34 };
    case 'hands': return { eye: [hands[0] + 1.5, hands[1] + off * 2.1, hands[2] + 0.25], at: [hands[0], hands[1], hands[2] - 0.07], fov: 24 };
  }
}
