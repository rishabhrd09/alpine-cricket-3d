// Keeps every sound ready to play. Rendering them all takes a second or two of arithmetic, so a worker does it while the
// game starts; one that is wanted before its turn is rendered on the spot. The nine recordings are fetched alongside.
import type { Rng } from './math.ts';
import { RECIPES, RECORDINGS, render, SOUND_NAMES } from './audio-recipes.ts';
import type { Delivery, Order, Recipe, SoundName } from './audio-recipes.ts';

export class SoundBank {
  /** Resolves when every sound is there, recordings included. It never rejects: a missing sound is only silent. */
  readonly ready: Promise<void>;
  private readonly ctx: BaseAudioContext;
  private readonly arrived: (name: SoundName, buffer: AudioBuffer) => void;
  private readonly sounds = new Map<SoundName, AudioBuffer[]>();
  private readonly turn = new Map<SoundName, number>();
  private readonly waiting = new Set<string>();
  private worker: Worker | null = null;
  private closed = false;
  private finished: () => void = () => {};

  constructor(ctx: BaseAudioContext, folder: string, arrived: (name: SoundName, buffer: AudioBuffer) => void) {
    this.ctx = ctx;
    this.arrived = arrived;
    const rendered = new Promise<void>((resolve) => { this.finished = resolve; });
    const orders = SOUND_NAMES.filter((name) => !(RECIPES[name] as Recipe).spare).flatMap((name) => this.takesOf(name));
    for (const o of orders) this.waiting.add(`${o.name}:${o.take}`);
    this.ready = Promise.all([rendered, ...RECORDINGS.map((name) => this.fetchRecording(name, folder))]).then(() => {});
    this.employ(orders);
  }

  /** A take of `name`, a different one each time, or nothing if it is a long one that is not ready yet. */
  next(name: SoundName, rng: Rng): AudioBuffer | null {
    const have = this.sounds.get(name);
    if (!have?.length) return this.rush(name);
    let i = Math.floor(rng() * have.length);
    if (have.length > 1 && i === this.turn.get(name)) i = (i + 1) % have.length;
    this.turn.set(name, i);
    return have[i];
  }

  dispose(): void {
    this.closed = true;
    this.worker?.terminate();
    this.worker = null;
    this.sounds.clear();
    this.finished();
  }

  private takesOf(name: SoundName): Order[] {
    return Array.from({ length: RECIPES[name].takes }, (_, take) => ({ name, take, rate: this.ctx.sampleRate }));
  }

  private employ(orders: Order[]): void {
    try {
      const worker = new Worker(new URL('./audio-worker.ts', import.meta.url), { type: 'module' });
      this.worker = worker;
      worker.onmessage = (e: MessageEvent<Delivery>) => {
        this.shelve(e.data);
        if (!this.waiting.size) { worker.terminate(); this.worker = null; }
      };
      worker.onerror = () => { worker.terminate(); this.worker = null; this.workHere(orders); };
      worker.postMessage(orders);
    } catch {
      this.workHere(orders);
    }
  }

  /** No worker to be had: one sound per turn of the event loop, so that the page keeps moving. */
  private workHere(orders: readonly Order[]): void {
    const left = orders.filter((o) => this.waiting.has(`${o.name}:${o.take}`));
    const step = (): void => {
      const o = left.shift();
      if (!o || this.closed) return;
      if (this.waiting.has(`${o.name}:${o.take}`)) this.shelve({ ...o, channels: render(o.name, o.take, o.rate) });
      setTimeout(step, 0);
    };
    setTimeout(step, 0);
  }

  private rush(name: SoundName): AudioBuffer | null {
    // Only the short sounds of the match, the ones at full rate: they cost a few milliseconds each.
    if (this.closed || RECIPES[name].rate !== 48000) return null;
    this.shelve({ name, take: 0, rate: this.ctx.sampleRate, channels: render(name, 0, this.ctx.sampleRate) });
    return this.sounds.get(name)?.[0] ?? null;
  }

  private shelve({ name, take, rate, channels }: Delivery): void {
    if (this.closed) return;
    const waited = this.waiting.delete(`${name}:${take}`);
    if (waited || (RECIPES[name] as Recipe).spare) {
      const buffer = this.ctx.createBuffer(channels.length, channels[0].length, (RECIPES[name] as Recipe).rate || rate);
      channels.forEach((c, i) => buffer.copyToChannel(c, i));
      this.keep(name, buffer);
    }
    if (!this.waiting.size) this.finished();
  }

  private keep(name: SoundName, buffer: AudioBuffer): void {
    const have = this.sounds.get(name);
    if (have) have.push(buffer);
    else this.sounds.set(name, [buffer]);
    this.arrived(name, buffer);
  }

  private async fetchRecording(name: SoundName, folder: string): Promise<void> {
    try {
      const reply = await fetch(`${folder}${name}.ogg`);
      if (!reply.ok) throw new Error(`${reply.status}`);
      const buffer = await this.ctx.decodeAudioData(await reply.arrayBuffer());
      if (!this.closed) this.keep(name, buffer);
    } catch {
      // Safari only learnt to read Ogg recently, and a page opened from disk may not fetch at all
      for (const o of this.takesOf(name)) this.shelve({ ...o, channels: render(o.name, o.take, o.rate) });
    }
  }
}
