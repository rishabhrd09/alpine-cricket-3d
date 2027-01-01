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
import type { Called, StrokeKey } from './stroke-keys.ts';
import { STROKE_KEYS, callStroke } from './stroke-keys.ts';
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
  /** stroke keys that are down, whatever they are on: the keyboard, the mouse or a gamepad */ private down = new Set<StrokeKey>();
  /** the keys of the stroke being held back, or just played */ private chord = new Set<StrokeKey>();
  /** he has shown his hand early and is waiting to let it go */ private waiting = false;
  /** when the stroke was let go, performance.now() ms, and what it was */ private struckAt = -1e9; private struck: Called | null = null;
  /** seconds an aiming key has been down */ private turning = 0;
  /** the right stick has been let back to the middle */ private centred = true;
  /** the foot picked for this ball with a button that need not be held down; without one the ball decides */ private picked: 'front' | 'back' | 'auto' = 'auto';

  constructor(input: Input, camera: THREE.PerspectiveCamera) { this.input = input; this.camera = camera; }

  /** 1 when the picture looks from the batter towards the bowler, -1 the other way round. */
  private facing(m: MatchController): 1 | -1 { this.camera.getWorldDirection(D); return (m.end ? -D.x : D.x) >= 0 ? 1 : -1; }

  /** which way a key that is held down turns him, from the picture there was when it went down */ private sense: 1 | -1 = 1;
  /** when the picture last changed under a mouse at rest */ private parked = 0;
  /** Another camera: what he had in mind stays, until he points at something again. */
  recut(): void { this.parked = performance.now(); }
  newBall(): void { if (this.source !== 'mouse') this.aim = 0; this.waiting = false; this.struck = null; this.picked = 'auto'; }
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
      else if (turn) {
        // a tap moves it to the next gap, holding it sweeps round
        this.source = 'keys'; const first = this.turning === 0; this.turning += dt; if (first) this.sense = f;
        this.aim = wrapAngle((this.aim - turn * this.sense * os * (first ? 14 : this.turning > 0.17 ? 210 * dt : 0)) / DEG) * DEG;
      }
      else if ((this.source === 'mouse' && i.mouseAt > this.parked) || performance.now() - i.mouseAt < 60) {
        this.source = 'mouse';
        toScene([m.striker.rig.x, m.striker.rig.y, 0.9], m.end, V).project(this.camera);
        const dx = (i.x - clamp(V.x, -0.8, 0.8)) * this.camera.aspect, dy = i.y - clamp(V.y, -0.75, 0.75);
        if (Math.hypot(dx, dy) > 0.06) from(dx, dy);
      }
      if (!turn) this.turning = 0;
      m.aim = this.aim;
      m.foot = i.is('KeyW') || i.is('ArrowUp') ? 'front' : i.is('KeyS') || i.is('ArrowDown') ? 'back' : this.picked;
      if (ready) m.guard(0, i.axis(['KeyZ'], ['KeyX']) * -f * 0.35 * dt);
      this.hold(m, from);
    } else if (this.waiting) this.waiting = false;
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

  /** Whether there is a ball to choose a foot for. */
  private choosing(m: MatchController): boolean { return m.humanBats && !this.camera1to1 && (m.phase === 'setup' || m.phase === 'runup' || (m.phase === 'flight' && !m.committed)); }
  /** Front foot or back foot, picked with one press until the ball has been played; the same press again leaves it to him. */
  pickFoot(f: 'front' | 'back', m: MatchController): boolean { if (!this.choosing(m)) return false; this.picked = this.picked === f ? 'auto' : f; m.foot = this.picked; return true; }
  /** The foot picked, in words, or nothing. */
  get footing(): string { return this.picked === 'front' ? 'Front foot' : this.picked === 'back' ? 'Back foot' : ''; }
  /** The two foot buttons of a touch screen. */
  feet(m: MatchController): readonly TouchButton[] { return this.choosing(m) || (m.humanBats && !this.camera1to1 && m.phase === 'flight') ? [['FrontFoot', 'Front foot', this.picked === 'front' ? 'lit' : undefined], ['BackFoot', 'Back foot', this.picked === 'back' ? 'lit' : undefined]] : []; }

  // ---- strokes -------------------------------------------------------------------------------------------------------

  /** What the keys that are down stand for, whichever they are on. */
  private held(): Set<StrokeKey> {
    const i = this.input, k = new Set<StrokeKey>();
    for (const code of i.keys) { const s = STROKE_KEYS[code]; if (s) k.add(s); }
    if (i.last !== 'touch') { if (i.buttons & 1) k.add('ground'); if (i.buttons & 2) k.add('loft'); if (i.buttons & 4) k.add('soft'); }
    if (i.padHeld('A')) k.add(i.lt > 0.5 ? 'push' : 'ground'); if (i.padHeld('B')) k.add('loft'); if (i.padHeld('X')) k.add('soft');
    return k;
  }
  private call(keys: ReadonlySet<StrokeKey>, m: MatchController): Called | null { const b = m.reads(); return b && callStroke(keys, { aim: this.aim, foot: m.foot }, b, m.fondness(), m.attacking); }
  /**
   * A stroke key goes down. Close to the ball it is played there and then; pressed early the batter shapes up for it and
   * plays it when the key is let go. A second key makes it another stroke for as long as the bat is still going up.
   */
  private press(k: StrokeKey, m: MatchController): void {
    if (this.camera1to1 || m.phase !== 'flight') return;
    this.down = this.held(); this.down.add(k);
    if (m.committed) {
      if (performance.now() - this.struckAt > 260) return;
      const both = new Set(this.chord).add(k), c = this.call(both, m);
      if (c && m.turnInto(c.stroke)) { this.chord = both; this.struck = c; }
      return;
    }
    if (this.waiting || m.arrival - LEAD > EARLY) { this.waiting = true; this.chord = new Set(this.down); m.lookFor(this.call(this.chord, m)?.stroke ?? null); return; }
    this.strike(this.down, m);
  }
  private strike(keys: ReadonlySet<StrokeKey>, m: MatchController): void {
    this.waiting = false; this.chord = new Set(keys);
    const c = this.call(this.chord, m);
    if (c && m.playNow(c.stroke)) { this.struck = c; this.struckAt = performance.now(); }
  }
  /** Once a frame: keys held back, keys let go, and the flick of the right stick. */
  private hold(m: MatchController, from: (dx: number, dy: number) => void): void {
    const i = this.input;
    this.down = this.held();
    if (this.camera1to1 || m.phase !== 'flight' || m.committed) { this.waiting = false; return; }
    const push = Math.hypot(i.rx, i.ry);
    if (push < 0.3) this.centred = true;
    else if (push > 0.72 && this.centred) { this.centred = false; from(i.rx, i.ry); this.strike(new Set<StrokeKey>(i.rt > 0.4 ? ['ground', 'loft'] : i.lt > 0.4 ? ['push'] : ['ground']), m); return; }
    // held since the bowler was running in: he is looking for that stroke
    if (!this.waiting && this.down.size && m.arrival - LEAD > EARLY) { this.waiting = true; this.chord = new Set(this.down); m.lookFor(this.call(this.chord, m)?.stroke ?? null); }
    if (!this.waiting) return;
    // the first finger to come up lets it go; whoever holds on too long plays it a touch late
    if ([...this.chord].some((k) => !this.down.has(k)) || m.arrival < LEAD - 0.03) this.strike(this.chord, m);
  }
  /** The stroke he has in mind this moment, for the screen: held or played for certain, or else what the drive key would bring. */
  calling(m: MatchController): { keys: ReadonlySet<StrokeKey>; called: Called | null; sure: boolean } {
    if (this.camera1to1 || !m.humanBats) return { keys: NONE, called: null, sure: false };
    if (m.committed) return { keys: this.chord, called: this.struck, sure: true };
    if (m.phase !== 'flight') return { keys: this.down, called: null, sure: false };
    return { keys: this.down, called: this.call(this.down.size ? this.down : PLAIN, m), sure: this.down.size > 0 };
  }

  key(code: string, m: MatchController): boolean {
    if (m.live && m.play && m.humanBats) switch (code) {
      case 'Space': case 'KeyW': case 'ArrowUp': m.run(); return true;
      case 'KeyS': case 'ArrowDown': m.wait(); return true;
      case 'KeyE': m.dive(); return true;
      default: return false;
    }
    if (m.humanBats && STROKE_KEYS[code]) { this.press(STROKE_KEYS[code], m); return true; }
    if (m.humanBats) switch (code) {
      case 'FrontFoot': this.pickFoot('front', m); return true;
      case 'BackFoot': this.pickFoot('back', m); return true;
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
    if (m.humanBats && m.phase === 'flight') { this.press(button === 0 ? 'ground' : button === 2 ? 'loft' : 'soft', m); return true; }
    if (m.humanBowls && (m.phase === 'setup' || m.phase === 'runup') && button === 0) { m.beat(); return true; }
    return false;
  }
  wheel(steps: number, m: MatchController): void { if (m.humanBowls && m.phase === 'setup') m.plan.effort = clamp(m.plan.effort - steps * 0.03, 0.8, 1.1); }

  pad(b: PadButton, m: MatchController): boolean {
    const i = this.input;
    if (m.humanBats) {
      if (m.live && m.play) { if (b === 'Y' || b === 'A') m.run(); else if (b === 'B' || b === 'X') m.wait(); else if (b === 'RB') m.dive(); else return false; return true; }
      switch (b) {
        case 'A': if (m.phase === 'setup') m.skip(); else this.press(i.lt > 0.5 ? 'push' : 'ground', m); return true;
        case 'B': this.press('loft', m); return true; case 'X': this.press('soft', m); return true; case 'LB': m.leaveIt(); return true; case 'RB': m.stepOut(); return true;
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
      k.setAim({ x: r.x, y: r.y, angle: this.aim, hand: m.hand, lofted: this.down.has('loft'), alpha: ready ? 0.7 : 1 });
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
      return [...(m.mayAttack ? [['KeyG', m.attacking ? 'By the book' : 'Attack'] as TouchButton] : []), ['ShiftLeft', 'Advance'], ['KeyQ', 'Leave'], ['KeyN', 'Sweep'], ['KeyU', 'Pull'], ['KeyO', 'Cover'], ['Comma', 'Cut'], ['KeyI', 'Push'], ['KeyL', 'Defend'], ['KeyK', 'Loft'], ['KeyJ', 'Hit', 'main']];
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
        : pad ? [t('', 'LS', 'Aim'), t('', 'Up Down', 'Front foot, back foot'), t('', 'RS', 'Flick for a stroke, with RT over the top'), t('', 'A', 'Along the ground'), t('', 'B', 'Over the top'), t('', 'X', 'Defend'), t('', 'RB', 'Down the pitch')] : [];
    }
    if (m.humanBowls && !m.choosing) {
      if (m.phase === 'setup') return [t('W A S D', 'LS', 'Move the target'), t('Space', 'A', 'Run in'), t('Tab', 'X', 'Over or round'), t('F', 'Y', 'Set the field')];
      if (m.phase === 'runup') return [t('Space', 'A', 'At the gather'), t('Space', 'A', `Again to let go${m.settings.assist === 'arcade' ? '' : ', before the red line'}`)];
    }
    return [];
  }
}
const NONE: ReadonlySet<StrokeKey> = new Set(), PLAIN: ReadonlySet<StrokeKey> = new Set<StrokeKey>(['ground']);
/** A stroke called for this much sooner than it has to be, in seconds of ball time, is held back until the key comes up. */
const EARLY = 0.14;
const V = new THREE.Vector3(), D = new THREE.Vector3(), B: [number, number, number] = [0, 0, 0];
