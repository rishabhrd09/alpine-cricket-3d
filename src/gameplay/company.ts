// What players do with one another while nothing is being bowled: the captain moves a man and he puts a hand up, two
// slips have a word, the keeper and the ring clap the bowler on, a good stop gets a clap from the men beside it, and
// between overs the batters meet in the middle and touch gloves.
//
// It is all picked by the number of the ball, never by the match's own dice, so nothing here can change a result.
import { hash } from '../characters/motion-body.ts';
import { PITCH } from '../physics/constants.ts';
import type { Person } from './people.ts';

interface Cue { at: number; do: () => void }
/** where close catchers end and the ring begins, and how far out the ring goes, m */
const CLOSE = 19, RING = 46;
/** how far apart two batters stand who touch gloves, m */
const REACH = 1.22;

export class Company {
  private cues: Cue[] = []; private t = 0; private pair: [Person, Person] | null = null;
  /** Worth a picture before this ball: who does something, and with whom. */ scene: { who: Person; mate: Person } | null = null;
  /** the batters are on their way to each other, or have just met */ meeting = false;

  /** Whatever was going on is over: the ball is about to be bowled. */
  clear(): void { this.cues = []; this.pair = null; this.scene = null; this.meeting = false; }
  private at(at: number, run: () => void): void { this.cues.push({ at, do: run }); }
  private idle(p: Person): boolean { return p.act === 'idle' && p.hold <= 0 && !p.busy; }

  step(dt: number): void {
    this.t += dt;
    for (const c of this.cues) if (c.at <= this.t) { c.at = Infinity; c.do(); }
    this.meet();
  }

  /** They are getting ready for ball `n`. `cut`: the picture starts here, so a man may be found away from his post. */
  ready(n: number, posts: readonly (readonly [Person, readonly [number, number]])[], keeper: Person, cut: boolean): void {
    this.clear(); this.t = 0;
    const h = (k: number): number => hash(n * 1.37 + k * 7.9), out = (p: readonly [number, number]): number => Math.hypot(p[0], p[1]);
    const ring = posts.filter(([, p]) => out(p) >= CLOSE && out(p) < RING), near = posts.filter(([, p]) => out(p) < CLOSE);
    let taken: Person | null = null;
    if (cut && ring.length > 2 && h(1) < 0.3) {
      // the captain stands at mid-off or mid-on: the man of the ring who is straightest
      const straight = [...ring].sort((a, b) => Math.abs(Math.atan2(a[1][1], a[1][0])) - Math.abs(Math.atan2(b[1][1], b[1][0]))), captain = straight[0][0], [man, [x, y]] = straight[1 + Math.floor(h(2) * (straight.length - 1))];
      const d = Math.hypot(x, y), way = h(3) < 0.5 ? 1 : -1, far = 2.4 + 1.8 * h(4);
      man.place(x - (y / d) * way * far, y + (x / d) * way * far, Math.atan2(-y, -x)); man.go(x, y, 1.9);
      captain.watch(man.x, man.y, 1.5); captain.aim(x, y, 1); taken = captain; this.scene = { who: captain, mate: man };
      this.at(0.15, () => { if (this.idle(captain)) captain.do('wave', 0.3); });
      this.at(0.5, () => { man.watch(captain.x, captain.y, 1.5); });
      this.at(1.15, () => { if (this.idle(man)) man.do('hail', 0.25); });
      this.at(2.2, () => { for (const p of [captain, man]) p.watch(8, 0, 1.2); });
    }
    if (h(5) < 0.42) {
      // two who stand next to each other have a word
      let a: Person | null = null, b: Person | null = null, best = 4.2;
      for (const [p, q] of near) for (const [o, r] of near) { const d = Math.hypot(q[0] - r[0], q[1] - r[1]); if (o !== p && d < best) { best = d; a = p; b = o; } }
      if (a && b) {
        const [p, o] = h(6) < 0.5 ? [a, b] : [b, a]; this.scene ??= { who: p, mate: o };
        this.at(0.05, () => { p.watch(o.gx, o.gy, 1.55); o.watch(p.gx, p.gy, 1.55); if (this.idle(p)) p.do('chat', 0.35); });
        this.at(1.9 + h(7), () => { for (const q of [p, o]) q.watch(8, 0, 1.2); });
      }
    }
    if (h(8) < 0.34) this.at(0.5 + 0.5 * h(9), () => { if (this.idle(keeper)) keeper.do('clap', 0.3); });
    if (ring.length && h(10) < 0.4) { const p = ring[Math.floor(h(11) * ring.length)][0]; if (p !== taken) this.at(0.3 + 0.8 * h(12), () => { if (this.idle(p)) p.do('clap', 0.3); }); }
  }

  /** A man has stopped the ball and saved runs: those beside him let him know. */
  wellFielded(n: number, by: Person, men: readonly Person[]): void {
    this.t = 0;
    const mates = men.filter((p) => p !== by && p.distance(by.x, by.y) < 30).sort((a, b) => a.distance(by.x, by.y) - b.distance(by.x, by.y)).slice(0, 3);
    mates.forEach((p, i) => { if (hash(n * 2.11 + i * 3.3) < 0.62) this.at(0.35 + 0.25 * i, () => { if (!this.idle(p) && p.act !== 'ready' && p.act !== 'move') return; p.stop(); p.watch(by.x, by.y, 1.4); p.do('clap', 0.35); }); });
  }

  /** The over is done: the two batters walk towards each other. */
  between(a: Person, b: Person): void {
    this.pair = [a, b]; this.meeting = true;
    const [p, q] = a.x < b.x ? [a, b] : [b, a];
    for (const [who, s] of [[p, -1], [q, 1]] as const) { who.do('idle', 0.45); who.strafe = false; who.go(PITCH.length / 2 + (s * REACH) / 2, 0.55, 3); }
  }
  /** Close enough, and slow enough: fist to fist. */
  private meet(): void {
    const pair = this.pair; if (!pair) return;
    const [a, b] = pair;
    a.watch(b.x, b.y, 1.55); b.watch(a.x, a.y, 1.55);
    if (a.distance(b.x, b.y) > REACH + 0.16 || a.v > 0.5 || b.v > 0.5) return;
    for (const [p, o] of [[a, b], [b, a]] as const) { p.aim(o.x, o.y, 1.18); p.do('gloves', 0.2); }
    this.pair = null;
  }
}
