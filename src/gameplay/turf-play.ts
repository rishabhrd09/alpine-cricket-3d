// What the players and the ball do to the ground: clay off the pitch, dew off the outfield, grass torn up by a dive.
//
// Match events are noted with the moment they happened, and thrown up when the picture on screen passes that moment. The
// same ball therefore kicks up the same dust live, in a replay from the other side, and at a tenth of the speed.
import * as THREE from 'three';
import { clamp01 } from '../core/math.ts';
import { ATMO } from '../core/shading.ts';
import type { GroundFx } from '../world/ground-fx.ts';
import type { MatchEvent } from './events.ts';
import type { MatchController } from './match-controller.ts';
import type { Stage } from './stage.ts';
import { toScene } from './view.ts';

interface Kick { t: number; /** clay, or grass */ clay: boolean; x: number; z: number; vx: number; vz: number; s: number }
const WET = 29;

export class TurfPlay {
  private readonly fx: GroundFx;
  private kicks: Kick[] = [];
  private last = -Infinity;
  private readonly was = new THREE.Vector3();
  private rolling = false;
  constructor(fx: GroundFx) { this.fx = fx; }

  /** Dew back, marks gone: another match. */
  clear(): void { this.kicks = []; this.last = -Infinity; this.rolling = false; this.fx.clear(); }

  /** Call for every event, before the moment it happened in is drawn. */
  note(e: MatchEvent, m: MatchController): void {
    const look = m.pitch.look, loose = clamp01(0.16 + 0.75 * look.dry * (1 - 0.7 * look.grass) + 0.3 * look.wear) * (1 - 0.85 * look.damp);
    const add = (clay: boolean, x: number, y: number, vx: number, vy: number, s: number): void => {
      toScene([x, y, 0], m.end, _p); toScene([x + vx, y + vy, 0], m.end, _q).sub(_p);
      this.kicks.push({ t: m.now, clay, x: _p.x, z: _p.z, vx: _q.x, vz: _q.z, s });
    };
    switch (e.type) {
      case 'setup': this.kicks = []; break;
      case 'bounce': if (e.strip) add(true, e.x, e.y, 0, 0, clamp01(0.12 + e.speed / 14) * loose); else if (e.speed > 3) add(false, e.x, e.y, m.ball.vx, m.ball.vy, clamp01(e.speed / 22) * 0.35); break;
      case 'footfall': if (e.heavy) add(true, e.who.x, e.who.y, 0, 0, 0.55 * loose); break;
      case 'stumps': add(true, e.x, e.y, 0, 0, clamp01(e.speed / 45) * loose); break;
      case 'stop': case 'catch': if (e.dive) { const w = e.who, c = Math.cos(w.dir), s = Math.sin(w.dir), v = Math.max(2.5, w.v); add(false, w.x + c * 0.5, w.y + s * 0.5, c * v, s * v, 0.85); } break;
      default: break;
    }
  }

  /** The picture about to be drawn. */
  frame(s: Stage): void {
    const dt = s.now - this.last, on = dt > 0 && dt < 0.3;
    if (dt === 0) return;
    if (on) for (const k of this.kicks) if (k.t > this.last && k.t <= s.now) { if (k.clay) this.fx.dust(k.x, k.z, k.s); else this.fx.clippings(k.x, k.z, k.vx, k.vz, k.s); }
    // a ball running along the ground draws a line in the dew and throws it up behind
    const b = s.ball, low = s.ballOn && b[2] < 0.052 && (b[0] < -1.5 || b[0] > 21.6 || Math.abs(b[1]) > 1.6);
    toScene(b, s.end, _p);
    if (low && on && this.rolling) {
      _q.copy(_p).sub(this.was).divideScalar(dt);
      if (_q.lengthSq() > 0.6) { this.fx.trail(_p.x, _p.z); this.fx.spray(_p.x, _p.z, _q.x, _q.z, clamp01(ATMO[WET] * 1.3)); }
    }
    this.rolling = low; this.was.copy(_p); this.last = s.now;
  }
}
const _p = new THREE.Vector3(), _q = new THREE.Vector3();
