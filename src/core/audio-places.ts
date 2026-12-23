// What the valley sounds like when nothing is happening, and how its people take it when something does: the crowd on the
// banks, wind, the lake, the burn, rain, birds and the village bell, each where it belongs.
import type { TimeOfDay } from '../physics/conditions.ts';
import { FIELD, ovalPoint, SHORE, SITE } from '../world/site-plan.ts';
import { loudness, Texture } from './audio-mixer.ts';
import type { BusName, Mixer, Shot } from './audio-mixer.ts';
import type { SoundName } from './audio-recipes.ts';
import { clamp01, DEG, lerp, pick, TAU } from './math.ts';

export interface Ambience {
  timeOfDay: TimeOfDay;
  /** 0 away from the water, 1 on the shore. */
  nearLake: number;
  /** 0 out in the fields, 1 among the cottages. */
  village: number;
  /** 0 an empty ground, 1 a full bank. */
  crowd: number;
  /** 0 dry, 1 pouring. */
  rain: number;
}

interface Look {
  wind: number;
  crickets: number;
  /** Seconds from one bird to the next, at least and at most. */
  birds: readonly [number, number];
  singers: readonly SoundName[];
}
const LOOKS: Record<TimeOfDay, Look> = {
  morning: { wind: 0.35, crickets: 0, birds: [2.5, 8], singers: ['bellbird', 'bellbird', 'tui', 'tui', 'magpie'] },
  midday: { wind: 0.8, crickets: 0.12, birds: [9, 24], singers: ['tui', 'magpie', 'bellbird'] },
  golden: { wind: 0.5, crickets: 0.35, birds: [5, 14], singers: ['bellbird', 'tui', 'magpie'] },
  dusk: { wind: 0.35, crickets: 1, birds: [14, 34], singers: ['ruru', 'ruru', 'ruru', 'bellbird'] },
  overcast: { wind: 1, crickets: 0, birds: [8, 22], singers: ['tui', 'bellbird'] },
};

/** Where the crowd sits: degrees round the oval from north towards east, and each part's share of the noise. */
const BANKS: readonly (readonly [angle: number, share: number])[] = [[-38, 1], [48, 0.85], [140, 0.9], [232, 0.8]];
/** Among the cottages over the burn. Nothing there shows it, so it is only ever heard from a distance. */
const BELL = [188, 14, 96] as const;

/** A source that never stops, only fades: `level` is how loud, `input` is where one-off sounds from the same spot go in. */
class Spot {
  readonly input: GainNode;
  readonly level: GainNode;
  private readonly mixer: Mixer;
  private readonly panner: PannerNode;
  private readonly send: GainNode;
  private x = Infinity;
  private z = Infinity;

  constructor(mixer: Mixer, bus: BusName, near: number, rolloff: number, echo: number) {
    this.mixer = mixer;
    this.input = mixer.gain(1);
    this.level = mixer.gain(0);
    this.send = mixer.gain(echo);
    this.panner = mixer.ctx.createPanner();
    // a bank of people or a stretch of shore is no point in space, so plain panning suits it better than any model of an ear
    this.panner.panningModel = 'equalpower';
    this.panner.distanceModel = 'inverse';
    this.panner.refDistance = near;
    this.panner.rolloffFactor = rolloff;
    this.level.connect(this.input);
    this.input.connect(this.panner);
    this.panner.connect(mixer.output(bus));
    this.panner.connect(this.send);
    this.send.connect(mixer.echoOf(bus));
  }

  move(x: number, y: number, z: number, glide: number): void {
    if (Math.abs(x - this.x) + Math.abs(z - this.z) < 0.2) return;
    this.x = x;
    this.z = z;
    aim(this.panner.positionX, x, this.mixer.now, glide);
    aim(this.panner.positionY, y, this.mixer.now, glide);
    aim(this.panner.positionZ, z, this.mixer.now, glide);
  }

  dispose(): void { for (const n of [this.level, this.input, this.panner, this.send]) n.disconnect(); }
}

/**
 * Sends a parameter to `to` with time constant `glide`, or puts it there if that is zero. The last event is there for the
 * browser: as long as a glide has no end, it works the value out afresh for every single sample.
 */
function aim(p: AudioParam, to: number, now: number, glide: number): void {
  if (glide <= 0) { p.value = to; return; }
  p.cancelScheduledValues(now);
  p.setTargetAtTime(to, now, glide);
  p.setValueAtTime(to, now + glide * 8);
}

type BedKind = 'chatter' | 'shore' | 'burn' | 'breeze' | 'rain' | 'crickets';
/** Something that goes on for ever: a texture, and the level it is wanted at. */
interface Bed { kind: BedKind; texture: Texture; level: AudioParam; now: number }

const nearest: [x: number, z: number] = [0, 0];
/** The point of a line in plan that is nearest to (x, z), pushed `along` metres further down the line. */
function nearestOn(line: readonly (readonly [number, number])[], x: number, z: number, along: number): readonly [x: number, z: number] {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const ax = line[i - 1][0], az = line[i - 1][1], ex = line[i][0] - ax, ez = line[i][1] - az, length = Math.hypot(ex, ez);
    const t = clamp01(((x - ax) * ex + (z - az) * ez) / (length * length)), d = Math.hypot(x - ax - ex * t, z - az - ez * t);
    if (d < best) { best = d; nearest[0] = ax + ex * (t + along / length); nearest[1] = az + ez * (t + along / length); }
  }
  return nearest;
}

export class Places {
  private readonly mixer: Mixer;
  private readonly banks: { spot: Spot; share: number; tone: BiquadFilterNode }[] = [];
  private readonly shore: Spot[] = [];
  private readonly burn: Spot;
  private readonly beds: Bed[] = [];
  private readonly rest: AudioNode[] = [];
  private readonly air: Ambience;
  private mood: number;
  /** How stirred up the crowd was by the last thing that happened, and when that was. */
  private heat = 0;
  private heatAt = 0;
  /** When the next of each is due, on the context's clock. */
  private bird = -1;
  private bell = -1;
  private sway = 0;

  constructor(mixer: Mixer, banks: number, air: Ambience, mood: number) {
    this.mixer = mixer;
    this.air = { ...air };
    this.mood = mood;
    for (const [angle, share] of BANKS.slice(0, banks)) {
      const [x, z] = ovalPoint(angle * DEG, FIELD.fence + 6), spot = new Spot(mixer, 'crowd', 34, 0.7, 0.35), tone = mixer.ctx.createBiquadFilter();
      spot.move(x, 2, z, 0);
      tone.type = 'lowpass';
      tone.Q.value = -3;
      tone.connect(spot.level);
      this.banks.push({ spot, share, tone });
      this.bed('chatter', new Texture(mixer, 'chatter', tone, 0.95 + mixer.rng() * 0.1), spot.level.gain);
    }
    for (const rate of [0.93, 1.05]) {
      const spot = new Spot(mixer, 'ambience', 14, 0.75, 0);
      this.shore.push(spot);
      this.bed('shore', new Texture(mixer, 'shore_lap', spot.level, rate), spot.level.gain);
    }
    this.burn = new Spot(mixer, 'ambience', 5, 1, 0);
    this.bed('burn', new Texture(mixer, 'waterfall', this.burn.level, 1.12), this.burn.level.gain);
    // wind, rain and insects are all round the listener: one of each to either side
    for (const side of [-0.8, 0.8]) {
      const pan = mixer.ctx.createStereoPanner();
      pan.pan.value = side;
      pan.connect(mixer.output('ambience'));
      this.rest.push(pan);
      for (const [kind, name] of [['breeze', 'breeze'], ['rain', 'rain_bed'], ['crickets', 'crickets']] as const) {
        const level = mixer.gain(0);
        level.connect(pan);
        this.rest.push(level);
        this.bed(kind, new Texture(mixer, name, level, side < 0 ? 0.94 : 1.03), level.gain);
      }
    }
    this.follow(0);
    this.settle(0);
  }

  set(air: Ambience, mood: number): void {
    if (air.timeOfDay !== this.air.timeOfDay) this.bird = -1;
    Object.assign(this.air, air);
    this.mood = mood;
    this.settle(0.9);
  }

  /** Keeps everything going until `until` on the context's clock. Called a few times a second. */
  extend(until: number): void {
    const { mixer, air } = this, { rng, now } = mixer, look = LOOKS[air.timeOfDay];
    this.follow(0.25);
    for (const b of this.beds) if (b.now > 0.0004) b.texture.extend(until);
    // a crowd breathes: each bank swells and sinks a little on its own
    for (this.sway = Math.max(this.sway, now); this.sway < until; this.sway += 1.6 + rng() * 2.6) {
      pick(rng, this.banks).spot.input.gain.setTargetAtTime(0.72 + rng() * 0.5, this.sway, 1.4);
    }
    // birds keep away from people and sit out the rain
    const quiet = (1 - 0.55 * clamp01(air.crowd)) * (1 - 0.85 * clamp01(air.rain));
    if (this.bird < now) this.bird = now + 1.2 + rng() * look.birds[0];
    for (; this.bird < until; this.bird += lerp(look.birds[0], look.birds[1], rng())) {
      const name = pick(rng, look.singers), side = rng() * TAU;
      this.sing(name, side, this.bird, quiet);
      // now and then a second one answers from across the valley
      if (rng() < 0.3) this.sing(name, side + 1.5 + rng() * 3, this.bird + 1.8 + rng() * 1.4, quiet * 0.6);
    }
    if (this.bell < now) this.bell = now + 12 + rng() * 40;
    for (; this.bell < until; this.bell += 55 + rng() * 80) {
      const strokes = air.village > 0.03 ? 2 + Math.floor(rng() * 3) : 0;
      for (let i = 0; i < strokes; i++) mixer.play('valley_bell', { bus: 'ambience', gain: 0.08 * clamp01(air.village), at: BELL, near: 60, delay: this.bell - now + i * 1.9, echo: 0.5, rank: 0 });
    }
  }

  /** The same reaction from all along the banks, each part of them with a take, a pitch and a moment of its own. */
  chorus(name: SoundName, gain: number, spread: number, shot: Partial<Shot> = {}): void {
    const { rng } = this.mixer, size = this.size();
    for (const b of this.banks) {
      this.mixer.play(name, { bus: 'crowd', gain: gain * size * b.share * (0.8 + rng() * 0.35), into: b.spot.input, rate: 0.95 + rng() * 0.1, echo: 0.35, rank: 2, ...shot, delay: (shot.delay ?? 0) + rng() * spread });
    }
  }

  /** Applause of strength 0..1. It starts here and there, fills in, and thins out again to the last few pairs of hands. */
  clap(level: number, hold: number, delay = 0): void {
    this.chorus('clapDense', 0.35 * level ** 1.4, 0.2, { delay: delay + 0.1, sustain: { rise: lerp(0.9, 0.35, level), hold: hold * 0.75, fall: 0.55 + 0.35 * level } });
    this.chorus('clapSparse', 0.25 * lerp(0.4, 1, level), 0.35, { delay, sustain: { rise: 0.25, hold, fall: 0.9 + 0.5 * level } });
  }

  whistles(count: number, delay: number, over: number): void {
    const { rng } = this.mixer;
    for (let i = 0; i < count; i++) {
      this.mixer.play('whistle', { bus: 'crowd', gain: (0.04 + rng() * 0.035) * this.size(), into: pick(rng, this.banks).spot.input, rate: 0.9 + rng() * 0.2, delay: delay + rng() * over, echo: 0.5, rank: 0 });
    }
  }

  /** Gives people something to talk about for the next dozen seconds. */
  stir(amount: number): void {
    this.heat = Math.max(this.warmth(), amount);
    this.heatAt = this.mixer.now;
    this.settleCrowd(0.4);
  }

  dispose(): void {
    for (const b of this.banks) { b.tone.disconnect(); b.spot.dispose(); }
    for (const s of [...this.shore, this.burn]) s.dispose();
    for (const n of this.rest) n.disconnect();
  }

  private bed(kind: BedKind, texture: Texture, level: AudioParam): void { this.beds.push({ kind, texture, level, now: 0 }); }

  /** Twice the people are not twice as loud. */
  private size(): number { return Math.sqrt(clamp01(this.air.crowd)); }
  private warmth(): number { return this.heat * Math.exp((this.heatAt - this.mixer.now) / 7); }

  private sing(name: SoundName, side: number, when: number, quiet: number): void {
    const { mixer } = this, { rng } = mixer, far = 45 + rng() * 60;
    mixer.play(name, {
      bus: 'ambience', gain: (name === 'ruru' ? 0.03 : 0.045) * quiet, at: [mixer.x + Math.cos(side) * far, mixer.y + 9, mixer.z + Math.sin(side) * far], near: 50,
      rate: 0.97 + rng() * 0.06, echo: 0.55, delay: when - mixer.now, roam: true, rank: 0,
    });
  }

  /** Brings every bed to the level that the place and the hour ask for. */
  private settle(glide: number): void {
    const { air } = this, look = LOOKS[air.timeOfDay], lake = clamp01(air.nearLake), rain = clamp01(air.rain);
    const levels = { shore: 0.28 * loudness(lake) + 0.08 * lake, burn: 0.2, breeze: 0.033 + 0.06 * look.wind, rain: 0.17 * rain, crickets: 0.045 * look.crickets * (1 - rain) };
    for (const b of this.beds) {
      if (b.kind === 'chatter') continue;
      b.now = levels[b.kind];
      aim(b.level, b.now, this.mixer.now, glide);
    }
    this.settleCrowd(glide);
  }

  /** How loud and how bright the talk is: what the last event made of it at once, then slowly back to the usual. */
  private settleCrowd(glide: number): void {
    const usual = clamp01(this.mood), warm = Math.max(usual, this.warmth()), now = this.mixer.now;
    const level = (mood: number): number => 0.13 * this.size() * lerp(0.55, 1.5, mood), open = (mood: number): number => lerp(1700, 3600, mood);
    for (const b of this.banks) {
      aim(b.spot.level.gain, level(warm) * b.share, now, glide);
      aim(b.tone.frequency, open(warm), now, glide);
      if (warm <= usual || glide <= 0) continue;
      aim(b.spot.level.gain, level(usual) * b.share, now + 1.5, 6);
      aim(b.tone.frequency, open(usual), now + 1.5, 6);
    }
    for (const b of this.beds) if (b.kind === 'chatter') b.now = level(warm);
  }

  /** The lake and the burn are heard from their nearest point, the lake from a stretch of shore rather than from one stone. */
  private follow(glide: number): void {
    const { x, z } = this.mixer;
    for (let i = 0; i < this.shore.length; i++) { const p = nearestOn(SHORE, x, z, i ? 13 : -13); this.shore[i].move(p[0], -2.4, p[1], glide); }
    const p = nearestOn(SITE.stream, x, z, 0);
    this.burn.move(p[0], 0, p[1], glide);
  }
}
