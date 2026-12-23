// What the player's hands do: keys, mouse and gamepad turned into batting, running and bowling. The same few actions
// whichever is in use, and the aim always means "where on the picture", whichever way the camera is looking.
import * as THREE from 'three';
import type { Input, PadButton } from '../core/input.ts';
import { clamp, wrapAngle } from '../core/math.ts';
import { DELIVERIES, tiredness } from '../physics/cricket-bowling.ts';
import { offSign } from '../physics/cricket-rules.ts';
import type { Hint } from './hud.ts';
import { LEAD } from './match-controller.ts';
import type { MatchController } from './match-controller.ts';
import type { Marks } from './marks.ts';
import type { TouchButton } from './touch.ts';
import { toScene } from './view.ts';

const DEG = 180 / Math.PI;
const LEFT = ['KeyA', 'ArrowLeft'], RIGHT = ['KeyD', 'ArrowRight'], UP = ['KeyW', 'ArrowUp'], DOWN = ['KeyS', 'ArrowDown'];

/** The number row, for the deliveries: 1 to 9, 0 and the key after it. */
const NUMBERS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus'];

export class Controls {
  private readonly input: Input;
  private readonly camera: THREE.PerspectiveCamera;
  /** what last said where to aim */ private source: 'mouse' | 'keys' | 'pad' = 'mouse';
  private aim = 0;
  private time = 0;
  private seen = { bat: 0, bowl: 0 };
  /** hints wanted even after the first few balls */ hints = true; always = false;
  /** the webcam has the bat */ camera1to1 = false;

  constructor(input: Input, camera: THREE.PerspectiveCamera) { this.input = input; this.camera = camera; }

  /** 1 when the picture looks from the batter towards the bowler, -1 the other way round. */
  private facing(m: MatchController): 1 | -1 { this.camera.getWorldDirection(D); return (m.end ? -D.x : D.x) >= 0 ? 1 : -1; }

  newBall(): void { if (this.source !== 'mouse') this.aim = 0; }
  bowled(m: MatchController): void { if (m.humanBats) this.seen.bat++; else if (m.humanBowls) this.seen.bowl++; }

  // ---- held down -----------------------------------------------------------------------------------------------------

  update(dt: number, m: MatchController): void {
    const i = this.input, ready = m.phase === 'setup' || m.phase === 'runup';
    this.time += dt;
    if (m.humanBats && (ready || m.phase === 'flight')) {
      const f = this.facing(m), turn = i.axis(LEFT, RIGHT), os = offSign(m.hand);
      // a direction on the picture: up is away from the camera, whichever way that is
      const from = (dx: number, dy: number): void => { const x = dy * f, y = -dx * f; this.aim = Math.atan2(os * y, x) * DEG; };
      if (Math.hypot(i.lx, i.ly) > 0.3) { this.source = 'pad'; from(i.lx, i.ly); }
      else if (turn) { this.source = 'keys'; this.aim = wrapAngle((this.aim - turn * f * os * 170 * dt) / DEG) * DEG; }
      else if (this.source === 'mouse' || performance.now() - i.mouseAt < 60) {
        this.source = 'mouse';
        toScene([m.striker.rig.x, m.striker.rig.y, 0.9], m.end, V).project(this.camera);
        const dx = (i.x - clamp(V.x, -0.8, 0.8)) * this.camera.aspect, dy = i.y - clamp(V.y, -0.75, 0.75);
        if (Math.hypot(dx, dy) > 0.06) from(dx, dy);
      }
      m.aim = this.aim;
      m.foot = i.is('KeyW') || i.is('ArrowUp') ? 'front' : i.is('KeyS') || i.is('ArrowDown') ? 'back' : 'auto';
      if (ready) m.guard(0, i.axis(['KeyZ'], ['KeyX']) * -f * 0.35 * dt);
    }
    if (m.humanBowls && ready && !m.choosing) {
      const f = this.facing(m), p = m.plan, x = i.axis(LEFT, RIGHT) + i.lx, y = i.axis(DOWN, UP) + i.ly;
      if (x || y) { this.source = i.lx || i.ly ? 'pad' : 'keys'; m.aimBall(p.x + y * f * 4.6 * dt, p.y - x * f * 0.95 * dt); }
      else if (performance.now() - i.mouseAt < 120 && this.onPitch(m)) { this.source = 'mouse'; m.aimBall(V.x, V.y); }
      const seam = i.axis(['KeyQ'], ['KeyE']) + i.rx, push = i.axis(['KeyZ'], ['KeyX']) + (i.rt > 0.3 ? i.rt : 0) - (i.lt > 0.3 ? i.lt : 0);
      if (seam) p.seam = clamp(p.seam + seam * 1.3 * dt, -1, 1);
      if (push) p.effort = clamp(p.effort + push * 0.22 * dt, 0.8, 1.1);
    }
  }
  /** Where the pointer touches the pitch, as x along it and y across it, in V. */
  private onPitch(m: MatchController): boolean {
    const c = this.camera;
    V.set(this.input.x, this.input.y, 0.5).unproject(c).sub(c.position).normalize();
    if (V.y > -0.01) return false;
    const k = -c.position.y / V.y, x = c.position.x + V.x * k, z = c.position.z + V.z * k, px = m.end ? 20.12 - x : x, py = m.end ? z : -z;
    if (px < -2.5 || px > 15 || Math.abs(py) > 2.6) return false;
    V.set(px, py, 0);
    return true;
  }

  // ---- pressed -------------------------------------------------------------------------------------------------------

  private bat(m: MatchController, mode: 'ground' | 'loft' | 'defend', power?: number): boolean { return this.camera1to1 ? false : m.swing(mode, power); }

  key(code: string, m: MatchController): boolean {
    if (m.live && m.play && m.humanBats) switch (code) {
      case 'Space': case 'KeyW': case 'ArrowUp': m.run(); return true;
      case 'KeyS': case 'ArrowDown': m.wait(); return true;
      case 'KeyE': m.dive(); return true;
      default: return false;
    }
    if (m.humanBats) switch (code) {
      case 'KeyJ': return this.bat(m, 'ground') || true;
      case 'KeyK': return this.bat(m, 'loft') || true;
      case 'KeyL': return this.bat(m, 'defend') || true;
      case 'KeyI': return this.bat(m, 'ground', 0.1) || true;
      case 'KeyQ': m.leaveIt(); return true;
      case 'ShiftLeft': case 'ShiftRight': m.stepOut(); return true;
      case 'Space': if (m.phase === 'setup') m.skip(); return true;
      case 'KeyA': case 'KeyD': case 'KeyW': case 'KeyS': case 'KeyZ': case 'KeyX': case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': return true;
      default: return false;
    }
    if (m.humanBowls && (m.phase === 'setup' || m.phase === 'runup')) {
      const n = NUMBERS.indexOf(code);
      if (n >= 0 && !this.input.is('ShiftLeft', 'ShiftRight')) { const k = m.profile.repertoire[n]; if (k) { m.setDelivery(k); return true; } }
      switch (code) {
        case 'Space': m.beat(); return true;
        case 'Tab': m.setSide(m.plan.side === 'over' ? 'round' : 'over'); return true;
        case 'KeyA': case 'KeyD': case 'KeyW': case 'KeyS': case 'KeyQ': case 'KeyE': case 'KeyZ': case 'KeyX': case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': return true;
        default: return false;
      }
    }
    return false;
  }

  mouse(button: number, m: MatchController): boolean {
    // a finger on the picture only aims: the buttons play the stroke
    if (this.input.last === 'touch' && (m.humanBats || m.humanBowls)) return m.humanBats ? m.phase === 'flight' || (m.live && !!m.play) : m.phase === 'setup' || m.phase === 'runup';
    if (m.humanBats && m.live && m.play) { if (button === 0) m.run(); else if (button === 2) m.wait(); return true; }
    if (m.humanBats && m.phase === 'flight') { if (button === 0) this.bat(m, 'ground'); else if (button === 2) this.bat(m, 'loft'); else this.bat(m, 'defend'); return true; }
    if (m.humanBowls && (m.phase === 'setup' || m.phase === 'runup') && button === 0) { m.beat(); return true; }
    return false;
  }
  wheel(steps: number, m: MatchController): void { if (m.humanBowls && m.phase === 'setup') m.plan.effort = clamp(m.plan.effort - steps * 0.03, 0.8, 1.1); }

  pad(b: PadButton, m: MatchController): boolean {
    const i = this.input;
    if (m.humanBats) {
      if (m.live && m.play) { if (b === 'Y' || b === 'A') m.run(); else if (b === 'B' || b === 'X') m.wait(); else if (b === 'RB') m.dive(); else return false; return true; }
      const power = i.rt > 0.5 ? 1 : i.lt > 0.5 ? 0.1 : 0.92;
      switch (b) {
        case 'A': if (m.phase === 'setup') m.skip(); else this.bat(m, i.rt > 0.5 && i.lt > 0.5 ? 'loft' : 'ground', power); return true;
        case 'B': this.bat(m, 'loft', power); return true; case 'X': this.bat(m, 'defend'); return true; case 'LB': m.leaveIt(); return true; case 'RB': m.stepOut(); return true;
        default: return false;
      }
    }
    if (m.humanBowls && (m.phase === 'setup' || m.phase === 'runup')) {
      const all = m.profile.repertoire, k = all.indexOf(m.plan.kind);
      switch (b) {
        case 'A': m.beat(); return true; case 'X': m.setSide(m.plan.side === 'over' ? 'round' : 'over'); return true;
        case 'LB': m.setDelivery(all[(k + all.length - 1) % all.length]); return true; case 'RB': m.setDelivery(all[(k + 1) % all.length]); return true;
        default: return false;
      }
    }
    return false;
  }

  // ---- what the player is shown --------------------------------------------------------------------------------------

  /** Paints the aids on the turf. */
  paint(m: MatchController, k: Marks, on: boolean): void {
    const raw = m.settings.assist === 'raw', ready = m.phase === 'setup' || m.phase === 'runup';
    if (!on) { k.hide(); return; }
    if (m.humanBats && !raw && !this.camera1to1 && (ready || (m.phase === 'flight' && !m.last?.grade))) {
      const r = m.striker.rig;
      k.setAim({ x: r.x, y: r.y, angle: this.aim, hand: m.hand, lofted: this.input.is('KeyK') || (this.input.buttons & 2) > 0, alpha: ready ? 0.7 : 1 });
    } else k.setAim(null);
    const p = m.path;
    if (m.humanBats && m.settings.assist === 'arcade' && m.phase === 'flight' && !m.last?.grade && Number.isFinite(p.bounceX) && p.bounceX > 0.4) {
      // the ring closes on the spot at the moment to press
      const hit = p.timeAtX(1.5), left = hit - LEAD - m.now;
      p.at(p.bounceT, B);
      k.setLanding(left > -0.12 ? { x: p.bounceX, y: B[1], left: clamp(left / 0.34, 0, 1), full: p.bounceX < 6.4 } : null);
    } else k.setLanding(null);
    if (m.humanBowls && ready && !m.choosing) {
      const f = m.fatigue.get(m.bowler.player?.id ?? -1), b = m.profile, loose = (1.35 - b.accuracy) * DELIVERIES[m.plan.kind].risk * (1 + 0.7 * (f ? tiredness(f) : 0)) * (1 + 3 * Math.max(0, m.plan.effort - 1));
      const beat = m.meter(), late = beat && Number.isFinite(beat.release) ? 0.3 : 1;
      k.setTarget({ x: m.plan.x, y: m.plan.y, spread: clamp(0.08 + 0.24 * loose, 0.12, 0.5), style: b.style, beat: 0, time: this.time, alpha: late });
    } else k.setTarget(null);
  }

  /** Direction of the stroke for the radar, or null when nobody is aiming. */
  aiming(m: MatchController): number | null { return m.humanBats && m.settings.assist !== 'raw' && !this.camera1to1 && !m.play && m.phase !== 'dead' ? this.aim : null; }
  flipped(m: MatchController): boolean { return this.facing(m) < 0; }

  /** The buttons a touch screen needs right now. */
  touch(m: MatchController): readonly TouchButton[] {
    if (m.humanBats) {
      if (m.live && m.play) return [['KeyE', 'Dive'], ['KeyS', 'Wait'], ['Space', 'Run', 'main']];
      if (m.phase === 'dead' || m.phase === 'over' || this.camera1to1) return [];
      return [['ShiftLeft', 'Advance'], ['KeyQ', 'Leave'], ['KeyI', 'Push'], ['KeyL', 'Defend'], ['KeyK', 'Loft'], ['KeyJ', 'Hit', 'main']];
    }
    if (m.humanBowls && !m.choosing) {
      if (m.phase === 'setup') return [['KeyF', 'Field'], ['KeyE', 'Seam right'], ['KeyQ', 'Seam left'], ['KeyX', 'Harder'], ['KeyZ', 'Softer'], ['Space', 'Run in', 'main']];
      if (m.phase === 'runup') return [['Space', Number.isFinite(m.meter()?.gather ?? NaN) ? 'Release' : 'Gather', 'main']];
    }
    return [];
  }

  /** The keys worth knowing right now. */
  help(m: MatchController): readonly Hint[] {
    if (this.input.last === 'touch') return [];
    const pad = this.input.last === 'pad', t = (keys: string, p: string, what: string): Hint => [pad ? p : keys, what];
    if (!this.hints || (!this.always && (m.humanBats ? this.seen.bat : this.seen.bowl) > 7)) return [];
    if (m.humanBats) {
      if (m.live && m.play) return [t('Space', 'Y', 'Run'), t('S', 'B', 'Wait'), t('E', 'RB', 'Dive')];
      if (m.phase === 'dead' || m.phase === 'over') return [];
      return this.camera1to1 ? [t('Space', 'A', 'Next ball'), t('C', 'C', 'Webcam off')]
        : [t('A D', 'LS', 'Aim, or use the mouse'), t('J', 'A', 'Along the ground'), t('K', 'B', 'Over the top'), t('L', 'X', 'Defend'), t('I', 'LT', 'Push for one'), t('Shift', 'RB', 'Down the pitch')];
    }
    if (m.humanBowls && !m.choosing) {
      if (m.phase === 'setup') return [t('W A S D', 'LS', 'Move the target'), t('Space', 'A', 'Run in'), t('Tab', 'X', 'Over or round'), t('F', 'Y', 'Set the field')];
      if (m.phase === 'runup') return [t('Space', 'A', 'At the gather'), t('Space', 'A', `Again to let go${m.settings.assist === 'arcade' ? '' : ', before the red line'}`)];
    }
    return [];
  }
}
const V = new THREE.Vector3(), D = new THREE.Vector3(), B: [number, number, number] = [0, 0, 0];
