// The ground from above: the small radar in the corner of the screen, and the same picture grown large to set a field on.
import { h, put, toggle } from '../core/dom.ts';
import { PITCH } from '../physics/cricket-ball.ts';
import { fieldDirection } from '../physics/cricket-rules.ts';
import { ROPE, fieldsFor, nameOf } from './fields.ts';
import type { MatchController } from './match-controller.ts';

export interface MapOptions { /** turned so that the picture runs the way the camera looks */ flip: boolean; /** where the stroke is pointed, degrees */ aim: number | null; names: boolean; drag: number }

/** Draws the field in the pitch frame into a canvas of any size. */
export function drawField(c: HTMLCanvasElement, m: MatchController, ball: readonly [number, number] | null, o: MapOptions): void {
  const g = c.getContext('2d');
  if (!g) return;
  const W = c.width, H = c.height, k = Math.min((W * 0.96) / (2 * ROPE.ry), (H * 0.96) / (2 * ROPE.rx)), f = o.flip ? -1 : 1, u = k / 3.4;
  const X = (y: number): number => W / 2 - y * k * f, Y = (x: number): number => H / 2 - (x - ROPE.centreX) * k * f;
  g.clearRect(0, 0, W, H);
  g.beginPath(); g.ellipse(W / 2, H / 2, ROPE.ry * k, ROPE.rx * k, 0, 0, 7); g.fillStyle = 'rgba(42,92,52,.78)'; g.fill(); g.lineWidth = 1.5 * u + 0.5; g.strokeStyle = 'rgba(255,255,255,.7)'; g.stroke();
  // the inner circle
  const r = 27.43 * k, a = Y(PITCH.length), b = Y(0), up = Math.min(a, b), dn = Math.max(a, b);
  g.beginPath(); g.arc(W / 2, up, r, Math.PI, 0); g.lineTo(W / 2 + r, dn); g.arc(W / 2, dn, r, 0, Math.PI); g.closePath(); g.fillStyle = 'rgba(255,255,255,.055)'; g.fill(); g.lineWidth = 1; g.setLineDash([3 * u + 2, 3 * u + 2]); g.strokeStyle = 'rgba(255,255,255,.42)'; g.stroke(); g.setLineDash([]);
  g.fillStyle = '#cdb98c'; g.fillRect(W / 2 - 1.6 * k, up, 3.2 * k, dn - up);
  if (o.aim !== null) {
    const [dx, dy] = fieldDirection(o.aim, m.hand), q = 52;
    g.beginPath(); g.moveTo(X(0), Y(0)); for (const s of [-0.09, 0.09]) { const cs = Math.cos(s), sn = Math.sin(s), x = dx * cs - dy * sn, y = dx * sn + dy * cs; g.lineTo(X(y * q), Y(x * q)); } g.closePath();
    const w = g.createRadialGradient(X(0), Y(0), 0, X(0), Y(0), q * k); w.addColorStop(0, 'rgba(255,207,107,.85)'); w.addColorStop(1, 'rgba(255,207,107,0)'); g.fillStyle = w; g.fill();
  }
  const dot = (x: number, y: number, s: number, fill: string, ring = 'rgba(8,14,18,.9)'): void => { g.beginPath(); g.arc(X(y), Y(x), s, 0, 7); g.fillStyle = fill; g.fill(); g.lineWidth = Math.max(1, u); g.strokeStyle = ring; g.stroke(); };
  for (const p of [m.striker, m.nonStriker]) if (p) dot(p.x, p.y, 2.6 * u + 1, '#7fc4e8');
  for (const p of m.men) {
    const spot = o.names ? m.posts.get(p) : null, x = spot ? spot[0] : p.x, y = spot ? spot[1] : p.y;
    dot(x, y, (o.names ? 3.4 : 2.9) * u + 1.2, p === m.bowler ? '#e8b34b' : p === m.keeper ? '#f2d9a0' : '#ffffff');
  }
  if (o.names) {
    const size = Math.round(13 * Math.max(1, u * 0.8)), off = 5.2 * u + 3;
    g.font = `500 ${size}px "Barlow Condensed", sans-serif`; g.textAlign = 'left'; g.fillStyle = 'rgba(255,255,255,.92)'; g.shadowColor = 'rgba(0,0,0,.8)'; g.shadowBlur = 4;
    // a cordon of slips has one name between them; every other name goes above its man, or wherever beside him there is room
    const men = m.spots.map(([x, y]) => ({ name: nameOf(x, y, m.hand) as string, x: X(y), y: Y(x) })), cordon = men.filter((p) => / slip$/.test(p.name) && !p.name.startsWith('Leg')), taken: [number, number, number, number][] = men.map((p) => [p.x - 4 * u, p.y - 4 * u, p.x + 4 * u, p.y + 4 * u]);
    const labels = cordon.length > 1 ? [{ name: `${['', '', 'Two', 'Three', 'Four', 'Five'][cordon.length]} slips`, x: cordon.reduce((n, p) => n + p.x, 0) / cordon.length, y: cordon.reduce((n, p) => n + p.y, 0) / cordon.length }, ...men.filter((p) => !cordon.includes(p))] : men;
    for (const { name, x, y } of labels) {
      const w = g.measureText(name).width, tries: [number, number][] = [[x - w / 2, y - off], [x - w / 2, y + off + size * 0.72], [x + off, y + size * 0.35], [x - off - w, y + size * 0.35], [x - w / 2, y - off - size], [x - w / 2, y + off + size * 1.7]];
      const free = ([a, b]: [number, number]): boolean => !taken.some((t) => a < t[2] && a + w > t[0] && b - size * 0.72 < t[3] && b > t[1]), [a, b] = tries.find(free) ?? tries[0];
      g.fillText(name, a, b); taken.push([a, b - size * 0.72, a + w, b]);
    }
    g.shadowBlur = 0;
  }
  if (ball) dot(ball[0], ball[1], 2.2 * u + 1.2, '#ff5a48', '#ffffff');
}

/** The field editor: presets, men to drag about, and what the playing conditions say about it. */
export class FieldEditor {
  readonly root: HTMLElement;
  private readonly canvas = h('canvas.map', { width: 620, height: 820, 'aria-label': 'Field from above. Drag a fielder to move him.' });
  private readonly presets = h('div.presets', { role: 'group', 'aria-label': 'Field settings' });
  private readonly law = h('p.law', { role: 'status' });
  private m: MatchController | null = null;
  private held = -1;
  private flip = true;
  onClose: () => void = () => undefined;

  constructor() {
    this.root = h('section.sheet.field-editor', { hidden: true, 'aria-label': 'Set the field' },
      h('header', {}, h('h2', {}, 'Set the field'), h('button.quiet', { type: 'button', onclick: () => this.onClose() }, 'Done')),
      h('div.columns', {}, this.canvas, h('div.side', {}, h('h3', {}, 'Ready-made fields'), this.presets, h('h3', {}, 'Playing conditions'), this.law, h('p.note', {}, 'Drag any fielder. The bowler and the keeper look after themselves.'))));
    const c = this.canvas, spot = (e: PointerEvent): [number, number] => { const r = c.getBoundingClientRect(), k = Math.min((c.width * 0.96) / (2 * ROPE.ry), (c.height * 0.96) / (2 * ROPE.rx)), f = this.flip ? -1 : 1, px = ((e.clientX - r.left) / r.width) * c.width, py = ((e.clientY - r.top) / r.height) * c.height; return [ROPE.centreX - ((py - c.height / 2) / k) * f, -((px - c.width / 2) / k) * f]; };
    c.addEventListener('pointerdown', (e) => { const m = this.m; if (!m) return; const [x, y] = spot(e); let best = 6.5; this.held = -1; m.spots.forEach(([a, b], i) => { const d = Math.hypot(a - x, b - y); if (d < best) { best = d; this.held = i; } }); if (this.held >= 0) c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointermove', (e) => { const m = this.m; if (!m || this.held < 0) return; const [x, y] = spot(e), k = ROPE.k(x, y), f = k > 0.955 ? 0.955 / k : 1; m.spots[this.held] = [ROPE.centreX + (x - ROPE.centreX) * f, ROPE.centreY + (y - ROPE.centreY) * f]; this.draw(); });
    const drop = (): void => { const m = this.m; if (!m || this.held < 0) return; this.held = -1; m.placeField([...m.spots], true); this.draw(); };
    c.addEventListener('pointerup', drop); c.addEventListener('pointercancel', drop);
  }
  get shown(): boolean { return !this.root.hidden; }
  open(m: MatchController, flip: boolean): void { this.m = m; this.flip = flip; this.root.hidden = false; this.list(); this.draw(); }
  close(): void { this.root.hidden = true; this.m = null; }
  private list(): void {
    const m = this.m as MatchController, kind = m.profile.style === 'pace' ? 'pace' : 'spin';
    this.presets.replaceChildren(...fieldsFor(kind, m.match.format.ball).map((f) => h('button', { type: 'button', 'data-id': f.id, onclick: () => { m.setField(f.id); m.placeField([...m.spots]); this.draw(); } }, h('b', {}, f.label), h('span', {}, f.note))));
  }
  private draw(): void {
    const m = this.m;
    if (!m) return;
    drawField(this.canvas, m, null, { flip: this.flip, aim: null, names: true, drag: this.held });
    const c = m.fieldCheck(), s = m.sit;
    put(this.law, c.ok ? (s.limited ? `Legal. ${c.out} of ${s.out} allowed outside the circle, ${c.legSide} of 5 on the leg side.` : 'Legal.') : c.message);
    toggle(this.law, 'bad', !c.ok);
    for (const b of this.presets.children) toggle(b, 'on', !m.custom && (b as HTMLElement).dataset.id === m.fieldId);
  }
}
