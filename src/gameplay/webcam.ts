// The webcam at the crease: turns the strokes the camera session names into strokes in the match, and gives the player
// back the moment it takes to name them. It is loaded only when somebody asks for it.
import type { AudioEngine } from '../core/audio.ts';
import { clamp, smooth } from '../core/math.ts';
import { makePose } from '../physics/cricket-ball.ts';
import type { Hand } from '../physics/cricket-rules.ts';
import { CalibrationUI } from '../vision/calibration-ui.ts';
import type { VisionSettings } from '../vision/calibration-ui.ts';
import { VisionSession } from '../vision/vision-session.ts';
import type { Stroke, StrokeEvent } from '../vision/vision-session.ts';
import { strokeLabel } from '../physics/cricket-swing.ts';
import { BALL_SPEED } from './match-controller.ts';
import type { AssistLevel, MatchController } from './match-controller.ts';

export interface WebcamHost {
  match(): MatchController | null;
  assist(a: AssistLevel): void;
  /** the full panel is up, or down again */ busy(up: boolean): void;
  /** the stance is learnt and the panel folded away */ ready(): void;
}
/** Metres in front of the stumps where bat and ball usually meet. */
const HIT = 1.5;
/** How much of a player's timing error reaches the game, by the help he has asked for. */
/** the fastest the ball comes at a player with a real bat, ball time per second */
const WAITS: Record<AssistLevel, number> = { arcade: BALL_SPEED.slow, authentic: BALL_SPEED.easy, raw: 1 };
const ERROR: Record<AssistLevel, number> = { arcade: 0.16, authentic: 0.75, raw: 1 };

export class Webcam {
  readonly session = new VisionSession();
  readonly panel: CalibrationUI;
  private readonly host: WebcamHost;
  /** when the ball on its way would reach the bat by the player's own eyes, performance.now() ms */ private due = 0;
  private scale = 1;
  private readonly pose = makePose();
  private wasFull = false;

  constructor(parent: HTMLElement, audio: AudioEngine, host: WebcamHost) {
    this.host = host;
    this.panel = new CalibrationUI(this.session, {
      parent, corner: 'top-left',
      onSettings: (s: VisionSettings) => host.assist(s.assist),
      onMode: (m) => {
        host.busy(m === 'full');
        if (this.wasFull && m !== 'full' && this.session.running) host.ready();
        this.wasFull = m === 'full';
      },
      onCue: (c) => audio.ui(c === 'tick' ? 'move' : c === 'done' ? 'confirm' : 'select'),
    });
    this.session.onStroke = (s, _lead, e) => this.play(s, e);
  }

  get batting(): boolean { return this.session.running; }
  open(): void { this.panel.open(); }
  /** The big panel is up, and everything else waits for it. */
  get full(): boolean { return this.wasFull; }
  close(): void { this.panel.hide(); }
  async toggle(hand: Hand): Promise<boolean> {
    if (!this.session.running) this.panel.setHand(this.panel.settings.hand ?? hand);
    const on = await this.panel.toggleCamera();
    if (!on && this.session.status.state === 'off') this.panel.hide();
    return on;
  }
  setAssist(a: AssistLevel): void { this.session.setAssist(a); }

  /** seconds nobody has been in front of the camera, and seconds somebody has been back and standing still */ private gone = 0; private back = 0;
  /** paused because he walked off, not because he asked */ private left = false;
  /** The match has stood still: what was known about when the ball is due no longer holds. */
  waited(): void { this.due = 0; this.gone = this.back = 0; this.left = false; this.session.expectBall(null); }
  /** The stroke the camera thinks is being played this moment, in words. */
  get guess(): string { const s = this.session.tracker.state; return this.batting && s.ok && s.guess && (s.phase === 'downswing' || s.phase === 'through') ? strokeLabel(s.guess) : ''; }
  /** Both hands above the head stop the match and start it again; so does leaving the picture, and coming back to stand at the crease. */
  signal(dt: number, paused: boolean): 'pause' | 'resume' | null {
    const s = this.session, st = s.tracker.state;
    if (!s.running || s.status.tracking !== 'pose' || s.status.progress !== null) return null;
    this.gone = st.ok ? 0 : this.gone + dt;
    if (s.tracker.raised()) { this.left = false; return paused ? 'resume' : 'pause'; }
    if (!paused) { if (this.gone > 2) { this.left = true; this.back = 0; return 'pause'; } return null; }
    if (!this.left) return null;
    this.back = st.ok && st.phase === 'stance' ? this.back + dt : 0;
    return this.back > 1.2 ? 'resume' : null;
  }

  /** The bowler has let go. A whole swing in front of a camera takes longer than a finger on a key: with help on the ball gives it that time. */
  released(m: MatchController): void { if (this.session.running && m.humanBats) m.timeScale = Math.min(m.timeScale, WAITS[m.settings.assist]); this.scale = m.timeScale; this.due = 0; }

  /** Once a frame: the bat itself in raw mode, and otherwise a little more time as the ball arrives. */
  frame(m: MatchController, _dt: number): void {
    const s = this.session;
    if (!s.running || !m.humanBats) return;
    if (m.settings.assist === 'raw') {
      const st = s.tracker.state;
      if (st.ok) m.track(s.batPose(this.pose), clamp(st.stride.front, 0, 1), clamp(st.stride.body, -0.6, 0.6));
      return;
    }
    if (m.phase !== 'flight') { if (this.due) { this.due = 0; s.expectBall(null); } return; }
    const left = m.path.timeAtX(HIT) - m.now, now = performance.now();
    if (!(left > 0) || m.last?.grade) return;
    if (!this.due || left > 0.3) { this.due = now + (left / this.scale) * 1000; s.expectBall(this.due); return; }
    // a stroke can only be named a moment after it is made, so the last few metres take that much longer
    const until = (this.due - now) / 1000 + s.delay + 0.05, ease = smooth(0.3, 0.18, left);
    m.timeScale = clamp(until > 0.02 ? left / until : this.scale, 0.12, this.scale) * ease + this.scale * (1 - ease);
  }

  private play(stroke: Stroke, e: StrokeEvent): void {
    const m = this.host.match();
    if (!m || !m.humanBats || m.phase !== 'flight' || m.settings.assist === 'raw') return;
    if (stroke.kind === 'leave' || stroke.kind === 'duck') { m.leaveIt(); return; }
    const left = m.path.timeAtX(HIT) - m.now, late = this.due ? e.contactAt - this.due / 1000 : 0;
    if (!(left > 0)) { this.panel.note('Too late', 1.4); return; }
    m.playStroke(stroke, Math.max(0.02, left + clamp(late, -0.4, 0.4) * ERROR[m.settings.assist] * this.scale));
  }
  dispose(): void { this.panel.dispose(); this.session.dispose(); }
}
