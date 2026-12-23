// Keyboard, mouse and gamepad as one source of input. It reports keys by their place on the keyboard (`KeyW` is the key
// above S on every layout) and buttons by what they are called; what they mean is up to whoever listens.
import { clamp } from './math.ts';

/** Buttons of a standard gamepad, in the order browsers report them. */
export const PAD = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'LS', 'RS', 'Up', 'Down', 'Left', 'Right', 'Home'] as const;
export type PadButton = (typeof PAD)[number];

export interface InputHandler {
  /** return true when the key was used, and the browser keeps out of it */ key?(code: string, e: KeyboardEvent): boolean | void;
  keyUp?(code: string): void;
  /** 0 left, 1 middle, 2 right */ mouse?(button: number, e: PointerEvent): void;
  wheel?(steps: number): void;
  pad?(button: PadButton): void;
}
const DEAD = 0.16;

export class Input {
  readonly keys = new Set<string>();
  /** pointer in the picture: -1..1, + right and up; and how far it has moved since the last frame, in pixels */
  x = 0; y = 0; dx = 0; dy = 0;
  buttons = 0;
  /** sticks, after the dead zone; + right and up */ lx = 0; ly = 0; rx = 0; ry = 0; lt = 0; rt = 0;
  padConnected = false; padName = '';
  /** what the player touched last, so the hints speak his language */ last: 'keys' | 'pad' | 'touch' = matchMedia('(pointer: coarse) and (hover: none)').matches ? 'touch' : 'keys';
  /** the walking stick on a touch screen, -1..1 */ readonly stick = { x: 0, y: 0 };
  /** when the mouse last moved, for aiming that follows whichever is in use */ mouseAt = -1e9;
  handler: InputHandler = {};
  /** any click or key at all: browsers want one before they let sound out */ onGesture: (() => void) | null = null;
  private readonly held = new Set<number>();
  private readonly canvas: HTMLElement;

  constructor(canvas: HTMLElement) {
    this.canvas = canvas;
    addEventListener('keydown', (e) => {
      this.onGesture?.(); this.last = 'keys';
      if (typing(e.target)) return;
      const again = this.keys.has(e.code);
      this.keys.add(e.code);
      if (again || e.repeat) { if (e.code === 'Space' || e.code === 'Tab' || e.code.startsWith('Arrow')) e.preventDefault(); return; }
      if (e.ctrlKey || e.metaKey) return;
      if (this.handler.key?.(e.code, e)) e.preventDefault();
    });
    addEventListener('keyup', (e) => { this.keys.delete(e.code); this.handler.keyUp?.(e.code); });
    addEventListener('blur', () => { this.keys.clear(); this.buttons = 0; });
    addEventListener('pointerdown', () => this.onGesture?.(), true);
    canvas.addEventListener('pointerdown', (e) => {
      this.buttons = e.buttons; this.last = e.pointerType === 'touch' ? 'touch' : 'keys';
      // a finger has not hovered on its way here
      if (this.last === 'touch') { this.place(e); this.fx = e.clientX; this.fy = e.clientY; this.mouseAt = performance.now(); }
      this.handler.mouse?.(e.button, e);
    });
    addEventListener('pointerup', (e) => { this.buttons = e.buttons; });
    addEventListener('pointermove', (e) => {
      const touch = e.pointerType === 'touch';
      if (touch && e.target !== canvas) return;
      const mx = touch ? e.clientX - this.fx : e.movementX, my = touch ? e.clientY - this.fy : e.movementY;
      this.fx = e.clientX; this.fy = e.clientY;
      this.dx += mx; this.dy += my;
      if (Math.abs(mx) + Math.abs(my) > 1) this.mouseAt = performance.now();
      this.place(e);
    });
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.handler.wheel?.(Math.sign(e.deltaY)); }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private fx = 0; private fy = 0;
  private place(e: PointerEvent): void { const r = this.canvas.getBoundingClientRect(); this.x = clamp(((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1, -1, 1); this.y = clamp(1 - ((e.clientY - r.top) / Math.max(1, r.height)) * 2, -1, 1); }
  /** A button on the screen that stands for a key. */
  press(code: string): void { this.onGesture?.(); this.last = 'touch'; if (this.keys.has(code)) return; this.keys.add(code); this.handler.key?.(code, new KeyboardEvent('keydown', { code })); }
  release(code: string): void { if (this.keys.delete(code)) this.handler.keyUp?.(code); }

  is(...codes: string[]): boolean { return codes.some((c) => this.keys.has(c)); }
  /** -1, 0 or 1 from a pair of keys. */
  axis(minus: readonly string[], plus: readonly string[]): number { return (this.is(...plus) ? 1 : 0) - (this.is(...minus) ? 1 : 0); }
  get locked(): boolean { return document.pointerLockElement === this.canvas; }
  /** Holds the pointer for looking about on foot. Some browsers refuse; dragging works everywhere. */
  lock(): void { try { void Promise.resolve(this.canvas.requestPointerLock?.()).catch(() => undefined); } catch { /* dragging it is */ } }
  unlock(): void { if (this.locked) document.exitPointerLock(); }

  /** Reads the gamepad. Call once a frame, before asking for the sticks. */
  poll(): void {
    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard') ?? navigator.getGamepads?.().find((p) => p?.connected) ?? null;
    this.padConnected = pad !== null;
    if (!pad) { this.lx = this.stick.x; this.ly = this.stick.y; this.rx = this.ry = this.lt = this.rt = 0; this.held.clear(); return; }
    this.padName = pad.id;
    const stick = (x: number, y: number): [number, number] => { const l = Math.hypot(x, y); if (l < DEAD) return [0, 0]; const k = Math.min(1, (l - DEAD) / (0.95 - DEAD)) / l; return [x * k, -y * k]; };
    [this.lx, this.ly] = stick(pad.axes[0] ?? 0, pad.axes[1] ?? 0); [this.rx, this.ry] = stick(pad.axes[2] ?? 0, pad.axes[3] ?? 0);
    this.lt = pad.buttons[6]?.value ?? 0; this.rt = pad.buttons[7]?.value ?? 0;
    if (Math.abs(this.lx) + Math.abs(this.ly) + Math.abs(this.rx) + Math.abs(this.ry) > 0.2) this.last = 'pad';
    pad.buttons.forEach((b, i) => {
      if (b.pressed && !this.held.has(i)) { this.held.add(i); this.last = 'pad'; this.onGesture?.(); if (PAD[i]) this.handler.pad?.(PAD[i]); } else if (!b.pressed) this.held.delete(i);
    });
  }
  padHeld(b: PadButton): boolean { return this.held.has(PAD.indexOf(b)); }
  rumble(strong: number, weak: number, ms: number): void {
    const p = navigator.getGamepads?.().find((g) => g?.connected) as (Gamepad & { vibrationActuator?: { playEffect?(kind: string, o: object): Promise<unknown> } }) | null | undefined;
    if (this.last === 'pad') p?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak }).catch(() => undefined);
  }
  /** Forgets the pointer's movement once a frame has used it. */
  endFrame(): void { this.dx = this.dy = 0; }
}
function typing(t: EventTarget | null): boolean { const e = t as HTMLElement | null; return !!e && (e.tagName === 'INPUT' && !/range|checkbox|radio|button/.test((e as HTMLInputElement).type) || e.tagName === 'TEXTAREA' || e.isContentEditable); }
