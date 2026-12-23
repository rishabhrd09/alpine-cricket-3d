// Turns what happens in a match into what is heard, and keeps the mood of the banks in step with the state of the game.
import type { Part } from '../core/audio-score.ts';
import * as THREE from 'three';
import type { AudioEngine } from '../core/audio.ts';
import { clamp01, damp, smooth } from '../core/math.ts';
import { chaseState, innings } from '../physics/cricket-rules.ts';
import { shoreDistance } from '../world/terrain-height.ts';
import { SITE } from '../world/site-plan.ts';
import type { TimeOfDay } from '../physics/conditions.ts';
import type { MatchEvent } from './events.ts';
import type { MatchController } from './match-controller.ts';
import { toScene } from './view.ts';

/** The part of the crowd a match talks to. */
export interface Watchers { react(kind: 'clap' | 'cheer' | 'gasp', level: number): void; watch(x: number, y: number, z: number): void }

export class MatchSound {
  private readonly audio: AudioEngine;
  /** 0 a sleepy session to 1 the last over of a final */ mood = 0.15;
  private spark = 0;
  private near = 0;
  crowd: Watchers | null = null;
  constructor(audio: AudioEngine) { this.audio = audio; }
  music(part: Part): void { this.audio.music(part); }

  on(e: MatchEvent, m: MatchController): void {
    const a = this.audio, at = (p: { x: number; y: number; z?: number }): THREE.Vector3 => toScene([p.x, p.y, p.z ?? 1], m.end, V), stir = (k: number): void => { this.spark = clamp01(this.spark + k); };
    const crowd = (kind: 'clap' | 'cheer' | 'gasp', level: number): void => { this.crowd?.react(kind, level); };
    switch (e.type) {
      case 'footfall': a.spikes(at({ x: e.who.x, y: e.who.y, z: 0.05 }), e.heavy ? 1.6 : 0.8); break;
      case 'release': if (e.noBall && m.match.format.ball === 'white') a.siren(); break;
      case 'bounce': a.bounce(e.strip ? e.speed : e.speed * 0.4, at(e)); break;
      case 'bat': if (e.quality < 0.28 && e.speed > 12) a.edge(at(e), 1 - e.quality * 2); else a.contact(m.ball.contact, at(e)); if (e.speed > 24 && e.quality > 0.6) a.applause(0.28); break;
      case 'beaten': if (e.gap < 0.09) { a.gasp(); crowd('gasp', 0.5); stir(0.05); } break;
      case 'body': a.pad(e.speed, at(e)); break;
      case 'stumps': a.stumps(e.speed, at(e)); break;
      case 'take': a.keeperTake(e.who.role === 'keeper' ? e.speed : e.speed * 0.6, at({ x: e.who.x, y: e.who.y })); break;
      case 'catch': a.keeperTake(18, at({ x: e.who.x, y: e.who.y })); break;
      case 'drop': a.gasp(); crowd('gasp', 0.8); break;
      case 'misfield': a.gasp(); break;
      case 'stop': a.keeperTake(12, at({ x: e.who.x, y: e.who.y })); if (e.dive) { a.applause(0.35); crowd('clap', 0.4); } break;
      case 'throw': a.throwIn(at({ x: e.who.x, y: e.who.y })); break;
      case 'fence': a.fence(e.speed, at(e)); break;
      case 'bank': a.bounce(e.speed * 0.5, at(e)); break;
      case 'appeal': a.appeal(at({ x: 1, y: 0 })); stir(0.1); break;
      case 'boundary': a.cheer(e.runs === 6 ? 1 : 0.62); crowd('cheer', e.runs === 6 ? 1 : 0.6); stir(e.runs === 6 ? 0.2 : 0.12); break;
      case 'scored': if (e.runs > 0 && e.runs < 4) { a.applause(0.12 + e.runs * 0.09); crowd('clap', 0.12 + e.runs * 0.1); } break;
      case 'wicket': a.cheer(0.95); crowd('cheer', 0.85); stir(0.25); break;
      case 'milestone': a.milestone(); crowd('cheer', 1); stir(0.3); break;
      case 'feat': a.cheer(1); crowd('cheer', 1); break;
      case 'over': a.applause(0.22); crowd('clap', 0.25); break;
      case 'result': a.milestone(); crowd('cheer', 1); stir(0.5); break;
      default: break;
    }
  }

  /** Every frame: where the listener is, how the air sounds there, and how tense things are. */
  update(dt: number, camera: THREE.PerspectiveCamera, m: MatchController | null, tod: TimeOfDay, crowd: number, rain = 0): void {
    camera.getWorldDirection(F);
    const p = camera.position;
    this.audio.setListener(p, F);
    this.spark = damp(this.spark, 0, 0.05, dt);
    let tense = 0.12;
    if (m) {
      const c = chaseState(m.match), i = innings(m.match);
      if (c && Number.isFinite(c.balls) && c.need > 0) { const close = 1 - smooth(1, 5.5, Math.abs(c.rate - 9)); tense = 0.22 + 0.5 * smooth(60, 6, c.balls) * close + (c.balls <= 6 ? 0.2 * close : 0); }
      else if (Number.isFinite(m.match.format.overs)) tense = 0.16 + 0.22 * (i.balls / Math.max(1, m.match.format.overs * 6));
    }
    this.mood = damp(this.mood, clamp01(tense + this.spark), 0.8, dt);
    this.audio.setExcitement(this.mood);
    // these need no more than a few looks a second
    if ((this.near -= dt) > 0) return;
    this.near = 0.25;
    const lake = 1 - smooth(4, 90, shoreDistance(p.x, p.z) + Math.max(0, p.y - 6)), village = 1 - smooth(12, 85, Math.hypot(p.x - 78, p.z - SITE.cafe.z)), ground = 1 - smooth(70, 190, Math.hypot(p.x - 10, p.z));
    this.audio.setAmbience({ timeOfDay: tod, nearLake: lake, village, crowd: crowd * ground, rain });
  }
}
const V = new THREE.Vector3(), F = new THREE.Vector3();
