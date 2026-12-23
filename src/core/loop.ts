// The heartbeat: one call a frame with a sane time step, silent while the page is hidden, and steppable by hand so a
// script can take exactly the picture it wants.
export class Loop {
  /** longest step the game is asked to take, seconds */ static readonly MAX = 1 / 12;
  running = false;
  private last = 0;
  private id = 0;
  private readonly frame: (dt: number) => void;
  onError: ((e: unknown) => void) | null = null;

  constructor(frame: (dt: number) => void) {
    this.frame = frame;
    document.addEventListener('visibilitychange', () => { this.last = 0; });
  }
  start(): void { if (this.running) return; this.running = true; this.last = 0; this.id = requestAnimationFrame(this.tick); }
  stop(): void { this.running = false; cancelAnimationFrame(this.id); }
  /** Runs `seconds` of game time in even steps, without waiting for the screen. */
  advance(seconds: number, dt = 1 / 60): void { for (let t = 0; t < seconds - 1e-6; t += dt) this.frame(dt); }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    this.id = requestAnimationFrame(this.tick);
    const dt = this.last ? Math.min(Loop.MAX, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    try { this.frame(dt); } catch (e) { this.stop(); if (this.onError) this.onError(e); else throw e; }
  };
}
