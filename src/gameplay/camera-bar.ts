// The cameras, one press away while the ball is on its way: a button that says which one it is, and the list behind it.
import { h, put, toggle } from '../core/dom.ts';
import { CAMERAS } from './cameras.ts';
import type { CameraId } from './cameras.ts';

export class CameraBar {
  readonly root: HTMLElement;
  private readonly name = h('b'); private readonly button: HTMLElement; private readonly list: HTMLElement;
  private readonly items: [CameraId, HTMLElement][];
  private on = false; private shown: CameraId | '' = '';

  constructor(pick: (id: CameraId) => void) {
    // what was pressed does not keep the keyboard: the next space bar is a stroke
    const press = (e: Event, run: () => void): void => { (e.currentTarget as HTMLElement).blur(); run(); };
    this.button = h('button.view', { type: 'button', title: 'Cameras', 'aria-expanded': 'false', onclick: (e: Event) => press(e, () => this.open()) }, h('span', {}, 'Camera'), this.name);
    this.items = CAMERAS.map((c, k) => [c.id, h('button', { type: 'button', title: c.note, onclick: (e: Event) => press(e, () => pick(c.id)) }, h('kbd', {}, String(k + 1)), h('span', {}, c.label))]);
    this.list = h('div.list', { role: 'group', 'aria-label': 'Cameras' }, ...this.items.map(([, b]) => b));
    this.root = h('div.cams', {}, this.button, this.list);
  }
  get opened(): boolean { return this.on; }
  /** Opens the list, or puts it away. It stays as long as the player wants it. */
  open(on = !this.on): void { this.on = on; toggle(this.root, 'open', on); this.button.setAttribute('aria-expanded', String(on)); }
  /** Which one is on the screen. Cheap to call every frame. */
  show(id: CameraId, tape: boolean): void {
    const now = id;
    for (const [c, b] of this.items) if (c === 'replay') toggle(b, 'off', !tape);
    if (now === this.shown) return;
    this.shown = now; put(this.name, CAMERAS.find((c) => c.id === id)?.label ?? '');
    for (const [c, b] of this.items) { toggle(b, 'on', c === id); b.setAttribute('aria-pressed', String(c === id)); }
  }
}
