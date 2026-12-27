// Buttons and a walking stick for screens without keys. A button does exactly what its key does, so nothing else has to
// know that there are fingers about; the picture itself is for aiming, and for looking around on foot.
import { h, put, toggle } from '../core/dom.ts';
import type { Input } from '../core/input.ts';
import { clamp } from '../core/math.ts';

/** The key it stands for, what it says, and how it looks: `lit` while what it stands for is on. */
export type TouchButton = readonly [key: string, label: string, look?: 'main' | 'wide' | 'lit'];

export class Touch {
  readonly root: HTMLElement;
  private readonly input: Input;
  private readonly pads = h('div.pads'); private readonly tools = h('div.tools'); private readonly feet = h('div.feet'); private readonly stick: HTMLElement; private readonly knob = h('i');
  private shown = '';
  private finger = -1;

  constructor(input: Input) {
    this.input = input;
    this.stick = h('div.stick', { 'aria-label': 'Walk' }, this.knob);
    this.root = h('div.touch', { hidden: true }, this.tools, this.stick, this.feet, this.pads);
    const move = (e: PointerEvent): void => {
      const r = this.stick.getBoundingClientRect(), k = 2 / Math.max(1, r.width), x = (e.clientX - r.left) * k - 1, y = 1 - (e.clientY - r.top) * k, l = Math.max(1, Math.hypot(x, y));
      this.push(clamp(x / l, -1, 1), clamp(y / l, -1, 1));
    };
    this.stick.addEventListener('pointerdown', (e) => { e.preventDefault(); this.finger = e.pointerId; try { this.stick.setPointerCapture(e.pointerId); } catch { /* touches stay with what they began on anyway */ } move(e); });
    this.stick.addEventListener('pointermove', (e) => { if (e.pointerId === this.finger) { e.stopPropagation(); move(e); } });
    for (const t of ['pointerup', 'pointercancel'] as const) this.stick.addEventListener(t, (e) => { if (e.pointerId === this.finger) { this.finger = -1; this.push(0, 0); } });
  }
  private push(x: number, y: number): void { this.input.stick.x = x; this.input.stick.y = y; this.knob.style.transform = `translate(${x * 1.7}rem, ${-y * 1.7}rem)`; }

  private button([key, label, look]: TouchButton): HTMLElement {
    const b = h('button', { type: 'button', class: look, 'data-key': key }, label), up = (): void => { toggle(b, 'down', false); this.input.release(key); };
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); toggle(b, 'down', true); this.input.press(key); });
    for (const t of ['pointerup', 'pointercancel', 'pointerleave'] as const) b.addEventListener(t, up);
    // a keyboard or a screen reader presses it without a pointer
    b.addEventListener('click', (e) => { if (e.detail === 0) { this.input.press(key); up(); } });
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    return b;
  }

  /** What there is to press right now. Cheap to call every frame. */
  show(on: boolean, pads: readonly TouchButton[] = [], tools: readonly TouchButton[] = [], walk = false, feet: readonly TouchButton[] = []): void {
    if (this.root.hidden === on) this.root.hidden = !on;
    if (!on) { if (this.finger >= 0) { this.finger = -1; this.push(0, 0); } return; }
    this.stick.hidden = !walk;
    const now = JSON.stringify([pads, tools, feet]);
    if (now === this.shown) return;
    this.shown = now;
    // buttons that stay keep their place under the thumb
    for (const [box, list] of [[this.pads, pads], [this.tools, tools], [this.feet, feet]] as const) {
      const old = [...box.children] as HTMLElement[];
      if (old.length === list.length && old.every((b, i) => b.dataset.key === list[i][0])) old.forEach((b, i) => put(b, list[i][1]));
      else { for (const b of old) this.input.release(b.dataset.key ?? ''); box.replaceChildren(...list.map((b) => this.button(b))); }
      if (box === this.feet) list.forEach(([, , look], i) => { const b = box.children[i]; toggle(b, 'lit', look === 'lit'); b.setAttribute('aria-pressed', String(look === 'lit')); });
    }
  }
}
