// What the player sees of the camera: a panel to set it up with, and a small picture in a corner while playing.
//
// The panel is read from two places. At the desk the player chooses settings; then they walk back two or three metres,
// take guard and look at it from there, with their hands full. So everything needed from afar (the picture, the
// instruction, the count-down) is large and works by itself, and what needs a hand sits in a column at the side.
//
// While the camera is on there is always a sign of it on the screen: `hide` leaves the small picture standing.
import './calibration.css';
import { BAT, qRotate } from '../physics/cricket-ball.ts';
import { strokeLabel } from '../physics/cricket-swing.ts';
import type { Vec3 } from '../core/math.ts';
import { FIGURE_CAMERA, LM, SKELETON, bookFigure, figureLandmarks, makeFigure, makeLandmarks } from './cricket-vision.ts';
import type { Assist, Grade, Hand, Landmark, Quality, Reading } from './cricket-vision.ts';
import type { CalibrationStep, ModelSize, PreviewFrame, VisionSession, VisionStatus } from './vision-session.ts';

export interface VisionSettings {
  hand: Hand; assist: Assist;
  /** 0..1 */ sensitivity: number;
  model: ModelSize; fps: number;
  /** empty for the usual camera */ deviceId: string;
}
export type PanelMode = 'hidden' | 'full' | 'compact';
export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
/** tick: a second of the count-down has passed. done: the stance is learnt. stroke: a stroke was named. */
export type Cue = 'tick' | 'done' | 'stroke';

export interface CalibrationOptions {
  parent?: HTMLElement;
  /** where the small picture sits */ corner?: Corner;
  settings?: Partial<VisionSettings>;
  /** the settings are kept in the browser under this name; null keeps them nowhere. That the camera was on is never remembered */ storageKey?: string | null;
  onSettings?: (s: VisionSettings) => void;
  onMode?: (m: PanelMode) => void;
  /** for sounds: nobody can read small print from three metres away */ onCue?: (c: Cue) => void;
}

export const BADGE = '100% On-Device — Zero Cloud Video';
const ASSISTS: readonly (readonly [Assist, string, string])[] = [
  ['arcade', 'Arcade Assist', 'Timing and aim are drawn towards the ball and the gaps.'],
  ['authentic', 'Authentic Pro', 'Your stroke counts as you played it.'],
  ['raw', 'Pure Raw 1:1', 'Your hands move the blade itself. Nothing is corrected.'],
];
const DEFAULTS: VisionSettings = { hand: 'right', assist: 'arcade', sensitivity: 0.5, model: 'lite', fps: 30, deviceId: '' };

// ---------------------------------------------------------------------------------------------------------------------
// Small tools for building the page. Text only ever goes in as text.

type Child = Node | string;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', attrs: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  e.append(...children);
  return e;
}

const ICONS = {
  lock: 'M7.5 10.5V8a4.5 4.5 0 0 1 9 0v2.5M5.5 10.5h13v9h-13z',
  grow: 'M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5',
  shrink: 'M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5',
  good: 'M5 12.5l4.6 4.6L19 7.6',
  fair: 'M12 5v8.5M12 18v.6',
  poor: 'M7 7l10 10M17 7L7 17',
  unknown: 'M8 12h8',
} as const;
function icon(name: keyof typeof ICONS): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'acv-icon');
  p.setAttribute('d', ICONS[name]);
  s.append(p);
  return s;
}
const write = (e: HTMLElement, text: string): void => { if (e.textContent !== text) e.textContent = text; };
const show = (e: HTMLElement, on: boolean): void => { if (e.hidden === on) e.hidden = !on; };

let serial = 0;

// ---------------------------------------------------------------------------------------------------------------------

/** Limbs of the outline: two landmarks and a half-width in metres. */
const LIMBS: readonly (readonly [number, number, number])[] = [
  [LM.shoulderL, LM.shoulderR, 0.085], [LM.shoulderL, LM.hipL, 0.09], [LM.shoulderR, LM.hipR, 0.09], [LM.shoulderL, LM.hipR, 0.08], [LM.hipL, LM.hipR, 0.09],
  [LM.shoulderL, LM.elbowL, 0.055], [LM.elbowL, LM.wristL, 0.045], [LM.shoulderR, LM.elbowR, 0.055], [LM.elbowR, LM.wristR, 0.045], [LM.wristL, LM.indexL, 0.045], [LM.wristR, LM.indexR, 0.045],
  [LM.hipL, LM.kneeL, 0.085], [LM.kneeL, LM.ankleL, 0.06], [LM.hipR, LM.kneeR, 0.085], [LM.kneeR, LM.ankleR, 0.06], [LM.heelL, LM.toeL, 0.045], [LM.heelR, LM.toeR, 0.045],
];
const ARMS = new Set<number>([LM.elbowL, LM.elbowR, LM.wristL, LM.wristR, LM.indexL, LM.indexR]);
const TRAIL = 14;
/** Half the height of the picture over the distance, for a webcam's usual lens. */
const FOCAL = 0.5 / Math.tan((FIGURE_CAMERA.fov * Math.PI) / 360);
const _down: Vec3 = [0, 0, 0], _side: Vec3 = [0, 0, 0];

/** Draws what the camera sees, mirrored, with what the tracker makes of it. */
class Preview {
  readonly canvas = h('canvas', 'acv-canvas', { width: '640', height: '480', role: 'img', 'aria-label': 'Mirrored picture from your camera, with your skeleton and the bat drawn over it' });
  private readonly g = this.canvas.getContext('2d');
  private readonly trail = new Float32Array(TRAIL * 2);
  private trailAt = 0;
  private trailLength = 0;
  private guide: HTMLCanvasElement | null = null;
  private guideKey = '';

  /** height: of the canvas on the screen, in device pixels */
  private size(aspect: number, height: number): boolean {
    const H = Math.min(1080, Math.max(120, Math.round(height))), W = Math.round(H * aspect), c = this.canvas;
    if (c.width === W && c.height === H) return false;
    c.width = W; c.height = H; this.trailLength = 0;
    return true;
  }

  /** The empty stage, before the camera is on. */
  blank(hand: Hand, height: number): void {
    const g = this.g;
    if (!g) return;
    this.size(4 / 3, height);
    const { width: W, height: H } = this.canvas;
    g.fillStyle = '#0c141b'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#111c25'; g.fillRect(0, H * 0.8, W, H * 0.2);
    this.drawGuide(hand, W, H, 0.9);
    this.trailLength = 0;
  }

  draw(f: PreviewFrame, hand: Hand, height: number, guide: number): void {
    const g = this.g;
    if (!g) return;
    this.size(f.width / f.height, height);
    const { width: W, height: H } = this.canvas, small = H < 300;
    g.setTransform(-1, 0, 0, 1, W, 0);
    g.drawImage(f.image, 0, 0, W, H);
    g.setTransform(1, 0, 0, 1, 0, 0);
    // a little darker than life, so that thin lines stay readable on a white wall
    g.fillStyle = 'rgba(8,14,20,.26)'; g.fillRect(0, 0, W, H);
    if (guide > 0) this.drawGuide(hand, W, H, guide);
    if (f.landmarks) { this.bones(g, f.landmarks, W, H, small, f.scale * H); this.bat(g, f, W, H, small); }
    else if (f.motion) this.pulse(g, f.motion.x * W, f.motion.y * H, f.motion.energy, small);
  }

  /** The outline to stand in, drawn once and kept. */
  private drawGuide(hand: Hand, W: number, H: number, alpha: number): void {
    const key = `${hand}/${W}/${H}`, g = this.g!;
    if (this.guideKey !== key || !this.guide) { this.guide = outline(hand, W, H); this.guideKey = key; }
    g.globalAlpha = alpha;
    g.drawImage(this.guide, 0, 0);
    g.globalAlpha = 1;
  }

  private bones(g: CanvasRenderingContext2D, l: readonly Landmark[], W: number, H: number, small: boolean, metre: number): void {
    g.lineCap = 'round';
    const hx = (1 - (l[LM.earL].x + l[LM.earR].x + l[LM.nose].x) / 3) * W, hy = ((l[LM.earL].y + l[LM.earR].y + l[LM.nose].y) / 3) * H;
    for (let pass = 0; pass < 2; pass++) {
      g.strokeStyle = pass === 0 ? 'rgba(8,14,20,.6)' : '#f2f5f7'; g.lineWidth = (pass === 0 ? 0.0135 : 0.0065) * H + (small ? 0.8 : 0);
      g.beginPath(); g.ellipse(hx, hy, metre * 0.095, metre * 0.125, 0, 0, Math.PI * 2); g.stroke();
    }
    // dark first and light on top: one of the two shows on any background
    for (let pass = 0; pass < 2; pass++) for (const [a, b] of SKELETON) {
      // the face is drawn as one ring below: its small bones only make a scribble
      if (b < LM.shoulderL) continue;
      const p = l[a], q = l[b], v = Math.min(p.visibility ?? 1, q.visibility ?? 1);
      if (v < 0.15) continue;
      g.globalAlpha = 0.35 + 0.65 * Math.min(1, v * 1.4);
      g.strokeStyle = pass === 0 ? 'rgba(8,14,20,.6)' : ARMS.has(b) ? '#7fc4e8' : '#f2f5f7';
      g.lineWidth = (pass === 0 ? 0.0135 : 0.0065) * H + (small ? 0.8 : 0);
      g.beginPath(); g.moveTo((1 - p.x) * W, p.y * H); g.lineTo((1 - q.x) * W, q.y * H); g.stroke();
    }
    g.globalAlpha = 1;
    if (small) return;
    g.fillStyle = '#f2f5f7';
    for (let i = LM.shoulderL as number; i <= LM.ankleR; i++) {
      if ((i > LM.wristR && i < LM.hipL) || (l[i].visibility ?? 1) < 0.3) continue;
      g.beginPath(); g.arc((1 - l[i].x) * W, l[i].y * H, H * 0.0085, 0, Math.PI * 2); g.fill();
    }
  }

  /** The bat the tracker believes in, at the hands in the picture, and the way its toe has come. */
  private bat(g: CanvasRenderingContext2D, f: PreviewFrame, W: number, H: number, small: boolean): void {
    const l = f.landmarks!;
    let x = 0, y = 0, w = 0;
    for (const i of [LM.wristL, LM.wristR, LM.indexL, LM.indexR, LM.pinkyL, LM.pinkyR]) { const v = (l[i].visibility ?? 1) ** 2; x += l[i].x * v; y += l[i].y * v; w += v; }
    if (w < 0.2) { this.trailLength = 0; return; }
    x /= w; y /= w;
    qRotate(f.state.bat.q, 0, 1, 0, _down); qRotate(f.state.bat.q, 1, 0, 0, _side);
    const px = f.scale * H, far = FOCAL / f.scale;
    // a point of the bat, `s` metres down the blade and `d` across it: towards the bowler is towards the camera
    const at = (s: number, d: number, line: boolean): void => {
      const k = far / Math.max(0.4, far - _down[0] * s - _side[0] * d), X = (1 - x) * W - (_down[1] * s + _side[1] * d) * px * k, Y = y * H - (_down[2] * s + _side[2] * d) * px * k;
      if (line) g.lineTo(X, Y); else g.moveTo(X, Y);
      if (s === BAT.toe && d === 0) { const o = (this.trailAt = (this.trailAt + 1) % TRAIL) * 2; this.trail[o] = X; this.trail[o + 1] = Y; this.trailLength = Math.min(TRAIL, this.trailLength + 1); }
    };
    g.lineJoin = 'round';
    g.beginPath(); at(BAT.toe, 0, false);
    g.strokeStyle = '#e8b34b';
    for (let i = 1; i < this.trailLength; i++) {
      const a = ((this.trailAt - i + 1 + TRAIL) % TRAIL) * 2, b = ((this.trailAt - i + TRAIL) % TRAIL) * 2;
      g.globalAlpha = 0.5 * (1 - i / TRAIL); g.lineWidth = H * 0.012 * (1 - (0.7 * i) / TRAIL);
      g.beginPath(); g.moveTo(this.trail[a], this.trail[a + 1]); g.lineTo(this.trail[b], this.trail[b + 1]); g.stroke();
    }
    g.globalAlpha = 1;
    for (let pass = 0; pass < 2; pass++) {
      g.strokeStyle = pass === 0 ? 'rgba(8,14,20,.6)' : '#e8b34b';
      g.lineWidth = (pass === 0 ? 0.017 : 0.009) * H + (small ? 0.8 : 0);
      g.beginPath(); at(BAT.handleTop, 0, false); at(BAT.bladeTop, 0, true); g.stroke();
      g.lineWidth = (pass === 0 ? 0.012 : 0.0055) * H + (small ? 0.6 : 0);
      g.beginPath(); at(BAT.bladeTop, -BAT.halfWidth, false); at(BAT.bladeTop, BAT.halfWidth, true); at(BAT.toe, BAT.halfWidth, true); at(BAT.toe, -BAT.halfWidth, true); g.closePath();
      if (pass) { g.fillStyle = 'rgba(232,179,75,.34)'; g.fill(); }
      g.stroke();
    }
  }

  /** Without a skeleton, a ring where something moves shows that it is being noticed. */
  private pulse(g: CanvasRenderingContext2D, x: number, y: number, energy: number, small: boolean): void {
    if (energy < 0.004) return;
    g.strokeStyle = '#7fc4e8'; g.lineWidth = small ? 2 : 4; g.globalAlpha = Math.min(1, energy * 60);
    g.beginPath(); g.arc(x, y, this.canvas.height * (0.03 + Math.min(0.09, energy * 1.6)), 0, Math.PI * 2); g.stroke();
    g.globalAlpha = 1;
  }
}

/** A batter in the ready stance as the camera should see one, as a bright edge around a faint filling. */
function outline(hand: Hand, W: number, H: number): HTMLCanvasElement {
  const image = makeLandmarks(), k = bookFigure('stance', 0, makeFigure()), out = h('canvas', '', { width: String(W), height: String(H) }), solid = h('canvas', '', { width: String(W), height: String(H) });
  figureLandmarks(k, hand, makeLandmarks(), image, { ...FIGURE_CAMERA, distance: 2.55, height: 0.92, aspect: W / H });
  const px = (FOCAL / 2.55) * H, m = hand === 'left' ? -1 : 1, X = (i: number): number => (1 - image[i].x) * W, Y = (i: number): number => image[i].y * H;
  // the bat, by the same lens: its grip and its toe
  const eye = (x: number, y: number, z: number): readonly [number, number] => [W / 2 - ((FOCAL * y * m) / (2.55 - x)) * H, H / 2 - ((FOCAL * (z - 0.92)) / (2.55 - x)) * H];
  const [gx, gy] = eye(k.grip[0], k.grip[1], k.grip[2]), [tx, ty] = eye(k.grip[0] + k.axis[0] * BAT.toe, k.grip[1] + k.axis[1] * BAT.toe, k.grip[2] + k.axis[2] * BAT.toe);
  const paint = (g: CanvasRenderingContext2D, grow: number): void => {
    g.lineCap = g.lineJoin = 'round';
    for (const [a, b, r] of LIMBS) { g.lineWidth = 2 * (r * px + grow); g.beginPath(); g.moveTo(X(a), Y(a)); g.lineTo(X(b), Y(b)); g.stroke(); }
    g.lineWidth = 2 * (0.045 * px + grow); g.beginPath(); g.moveTo(gx, gy); g.lineTo(tx, ty); g.stroke();
    // the head, on a neck between the shoulders
    const hx = (X(LM.earL) + X(LM.earR)) / 2, hy = (Y(LM.earL) + Y(LM.earR)) / 2;
    g.lineWidth = 2 * (0.05 * px + grow); g.beginPath(); g.moveTo((X(LM.shoulderL) + X(LM.shoulderR)) / 2, (Y(LM.shoulderL) + Y(LM.shoulderR)) / 2); g.lineTo(hx, hy); g.stroke();
    g.beginPath(); g.ellipse(hx, hy, 0.1 * px + grow, 0.13 * px + grow, 0, 0, Math.PI * 2); g.fill();
  };
  const s = solid.getContext('2d'), o = out.getContext('2d');
  if (!s || !o) return out;
  s.strokeStyle = s.fillStyle = o.strokeStyle = o.fillStyle = '#86d8a0';
  paint(s, 0);
  paint(o, Math.max(2, H * 0.006));
  o.globalCompositeOperation = 'destination-out';
  o.drawImage(solid, 0, 0);
  o.globalCompositeOperation = 'source-over';
  o.globalAlpha = 0.2;
  o.drawImage(solid, 0, 0);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------

interface Pill { root: HTMLElement; mark: HTMLElement; value: HTMLElement; word: HTMLElement; grade: Grade | ''; }

export class CalibrationUI {
  readonly session: VisionSession;
  readonly settings: VisionSettings;
  readonly root: HTMLElement;
  mode: PanelMode = 'hidden';

  private readonly options: CalibrationOptions;
  private readonly key: string | null;
  private readonly preview = new Preview();
  private readonly stage = h('div', 'acv-stage');
  private readonly line = h('p', 'acv-line', { role: 'status', 'aria-live': 'polite' });
  private readonly tally = h('span', 'acv-tally');
  private readonly ring = h('div', 'acv-ring', { 'aria-hidden': 'true' });
  private readonly count = h('span', 'acv-count');
  private readonly arc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  private readonly notice = h('div', 'acv-notice');
  private readonly noticeText = h('p');
  private readonly noticeButton = h('button', 'acv-button acv-small', { type: 'button' });
  private readonly camera = h('button', 'acv-button acv-camera', { type: 'button' });
  private readonly cameraText = h('span');
  private readonly small = h('button', 'acv-tool', { type: 'button' });
  private readonly hold = h('button', 'acv-button acv-hold', { type: 'button' }, 'Hold ready stance');
  private readonly about = h('p', 'acv-about');
  private readonly note1 = h('p', 'acv-note');
  private readonly amount = h('output', 'acv-amount');
  private readonly slider = h('input', 'acv-slider', { type: 'range', min: '0', max: '100', step: '5' });
  private readonly cameras = h('select', 'acv-select');
  private readonly model = h('select', 'acv-select');
  private readonly rate = h('select', 'acv-select');
  private readonly pills: Record<'distance' | 'lighting' | 'fps' | 'latency', Pill>;
  private readonly radios: HTMLInputElement[] = [];
  private readonly leave: () => void;
  private readonly watcher: ResizeObserver;
  private height = 480;
  private flash = '';
  private flashTimer: ReturnType<typeof setTimeout> | undefined;
  private foldTimer: ReturnType<typeof setTimeout> | undefined;
  private lastCount = 0;
  private cameFrom: Element | null = null;
  private noticeAction: (() => void) | null = null;

  constructor(session: VisionSession, options: CalibrationOptions = {}) {
    this.session = session; this.options = options;
    this.key = options.storageKey === undefined ? 'alpine-cricket.webcam' : options.storageKey;
    this.settings = { ...DEFAULTS, ...this.recall(), ...options.settings };
    const id = `acv${++serial}`, title = h('h2', 'acv-title', { id: `${id}-title` }, 'Webcam batting');
    const back = h('button', 'acv-button acv-small', { type: 'button' }, icon('shrink'), 'Back to the game');
    back.addEventListener('click', () => this.collapse());
    const grow = h('button', 'acv-tool', { type: 'button', 'aria-label': 'Open the webcam panel', title: 'Open the webcam panel' }, icon('grow'));
    grow.addEventListener('click', () => this.open());
    this.small.addEventListener('click', () => { void this.toggleCamera(); });

    this.buildRing();
    this.noticeButton.addEventListener('click', () => this.noticeAction?.());
    this.notice.append(this.noticeText, this.noticeButton);
    this.notice.hidden = this.ring.hidden = true;
    this.stage.append(h('div', 'acv-screen', {}, this.preview.canvas, this.tally, this.ring, this.notice, h('div', 'acv-tools', {}, grow, this.small)), this.line);

    const pill = (name: string): Pill => {
      const mark = h('span', 'acv-mark'), value = h('span', 'acv-value'), word = h('span', 'acv-word');
      return { root: h('li', 'acv-pill', {}, mark, h('span', 'acv-name', {}, name), value, word), mark, value, word, grade: '' };
    };
    this.pills = { distance: pill('Distance'), lighting: pill('Lighting'), fps: pill('FPS'), latency: pill('Latency') };
    const pills = h('ul', 'acv-pills', { 'aria-label': 'How well the camera sees you' }, ...Object.values(this.pills).map((p) => p.root));

    this.camera.append(h('i', 'acv-lamp'), this.cameraText);
    this.camera.addEventListener('click', () => { void this.toggleCamera(); });
    this.hold.addEventListener('click', () => { void this.takeGuard(); });

    const hand = this.choice(`${id}-hand`, 'Batter', [['right', 'Right-handed'], ['left', 'Left-handed']], this.settings.hand, (v) => this.setHand(v as Hand));
    const assist = this.choice(`${id}-assist`, 'Assistance', ASSISTS.map(([v, label]) => [v, label] as const), this.settings.assist, (v) => this.change({ assist: v as Assist }));
    this.about.id = `${id}-about`;
    assist.setAttribute('aria-describedby', this.about.id);
    assist.append(this.about);
    this.slider.id = `${id}-sensitivity`;
    this.slider.value = String(Math.round(this.settings.sensitivity * 100));
    this.slider.addEventListener('input', () => this.change({ sensitivity: Number(this.slider.value) / 100 }));
    const slider = h('div', 'acv-field', {}, h('label', 'acv-label', { for: this.slider.id }, 'Swing sensitivity'), this.amount, this.slider, h('div', 'acv-ends', { 'aria-hidden': 'true' }, h('span', '', {}, 'Full swings'), h('span', '', {}, 'Small movements')));

    const pick = (el: HTMLSelectElement, name: string, label: string, cls = ''): HTMLElement => { el.id = `${id}-${name}`; return h('div', `acv-field ${cls}`, {}, h('label', 'acv-label', { for: el.id }, label), el); };
    this.model.append(new Option('Lite (faster)', 'lite'), new Option('Full (steadier)', 'full'));
    this.rate.append(new Option('30 a second', '30'), new Option('60 a second', '60'));
    this.model.value = this.settings.model; this.rate.value = String(this.settings.fps);
    this.model.addEventListener('change', () => { this.change({ model: this.model.value as ModelSize }); void this.apply(); });
    this.rate.addEventListener('change', () => { this.change({ fps: Number(this.rate.value) }); void this.apply(); });
    this.cameras.addEventListener('change', () => { this.change({ deviceId: this.cameras.value }); void this.apply(); });
    this.cameras.append(new Option('Usual camera', ''));

    const side = h('div', 'acv-side', {}, this.camera, this.hold, hand, slider, assist,
      h('div', 'acv-pair', {}, pick(this.cameras, 'camera', 'Camera', 'acv-wide'), pick(this.model, 'model', 'Tracking model'), pick(this.rate, 'rate', 'Pictures')), this.note1);
    const badge = h('p', 'acv-badge', {}, icon('lock'), h('span', '', {}, BADGE));
    this.root = h('div', 'ac-vision', { 'data-mode': 'hidden', 'data-corner': options.corner ?? 'bottom-right' },
      h('section', 'acv-card', { role: 'dialog', 'aria-labelledby': title.id }, title, badge, h('div', 'acv-back', {}, back), this.stage, pills, side));
    this.root.hidden = true;
    // Arrow keys on a slider must not also move the batter, nor may a letter typed into a list change the view.
    for (const type of ['keydown', 'keyup', 'keypress'] as const) this.root.addEventListener(type, (e) => this.onKey(e));
    // a click on the panel is not a shot
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'wheel', 'touchstart'] as const) this.root.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
    (options.parent ?? document.body).append(this.root);

    this.watcher = new ResizeObserver(() => { this.height = this.preview.canvas.clientHeight * Math.min(2, window.devicePixelRatio || 1); if (!session.running) this.preview.blank(this.settings.hand, this.height); });
    this.watcher.observe(this.preview.canvas);
    this.leave = session.listen({
      onStatus: (s) => this.onStatus(s), onQuality: (q) => this.onQuality(q), onCalibration: (c) => this.onCalibration(c), onFrame: (f) => this.onFrame(f),
      onStroke: (s) => { this.note(s.kind === 'duck' || s.kind === 'leave' ? strokeLabel(s.kind) : `${strokeLabel(s.kind)}, ${Math.round(s.power * 100)}%`); this.options.onCue?.('stroke'); },
    });
    this.push();
    this.onStatus(session.status);
    this.onQuality(session.quality);
  }

  // -------------------------------------------------------------------------------------------------------------------
  // For the game

  /** Shows the whole panel. */
  open(): void {
    clearTimeout(this.foldTimer);
    if (this.mode !== 'full') this.cameFrom = document.activeElement;
    this.setMode('full');
    void this.fillCameras();
    this.camera.focus({ preventScroll: true });
  }

  /** Shrinks to a small picture and one line, for playing. */
  collapse(): void {
    clearTimeout(this.foldTimer);
    const inside = this.root.contains(document.activeElement);
    this.setMode('compact');
    if (inside) { if (this.cameFrom instanceof HTMLElement && this.cameFrom.isConnected && this.cameFrom !== document.body) this.cameFrom.focus({ preventScroll: true }); else (document.activeElement as HTMLElement | null)?.blur(); }
  }

  /** Takes the panel away. With the camera on the small picture stays, because a running camera has to be seen. */
  hide(): void { if (this.session.status.state === 'on' || this.session.status.state === 'starting') this.collapse(); else { clearTimeout(this.foldTimer); this.setMode('hidden'); } }

  /** For a key or a menu entry: on if it is off, and the other way round. Resolves to whether the camera is on. */
  async toggleCamera(): Promise<boolean> {
    const s = this.session;
    if (s.status.state === 'on' || s.status.state === 'starting') { s.stop(); return false; }
    if (this.mode === 'hidden') this.open();
    const { model, fps, hand, deviceId } = this.settings;
    this.push();
    // Whoever has just switched it on is about to walk back and take guard, out of reach of any button.
    const starting = s.start({ model, fps, hand, deviceId }), on = this.whenOn();
    void on.then((yes) => { if (yes && !s.tracker.state.calibrated) void this.takeGuard(); });
    return starting;
  }

  /** Learns the ready stance, then folds the panel away. */
  async takeGuard(): Promise<boolean> {
    if (!this.session.running) return false;
    const ok = await this.session.calibrate();
    if (ok) {
      this.options.onCue?.('done');
      if (this.mode === 'full') { clearTimeout(this.foldTimer); this.foldTimer = setTimeout(() => { if (this.session.running && this.mode === 'full') this.collapse(); }, 1500); }
    }
    return ok;
  }

  setHand(hand: Hand): void {
    this.change({ hand });
    for (const r of this.radios) if (r.name.endsWith('-hand')) r.checked = r.value === hand;
    if (!this.session.running) this.preview.blank(hand, this.height);
  }

  /** A line from the game, shown for a moment in place of the usual one. */
  note(text: string, seconds = 2.4): void {
    this.flash = text;
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => { this.flash = ''; this.tellLine(); }, seconds * 1000);
    this.tellLine();
  }

  dispose(): void {
    clearTimeout(this.flashTimer); clearTimeout(this.foldTimer);
    this.leave(); this.watcher.disconnect(); this.root.remove();
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Building

  private buildRing(): void {
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), track = document.createElementNS(ns, 'circle');
    svg.setAttribute('viewBox', '0 0 120 120');
    for (const c of [track, this.arc]) { c.setAttribute('cx', '60'); c.setAttribute('cy', '60'); c.setAttribute('r', '52'); }
    track.setAttribute('class', 'acv-track'); this.arc.setAttribute('class', 'acv-arc'); this.arc.setAttribute('pathLength', '1');
    svg.append(track, this.arc);
    this.ring.append(svg, this.count);
  }

  /** A row of buttons of which one is down: real radio buttons, so arrow keys and screen readers know what to do. */
  private choice(name: string, label: string, items: readonly (readonly [string, string])[], value: string, pick: (v: string) => void): HTMLElement {
    const row = h('div', 'acv-choice');
    for (const [v, text] of items) {
      const input = h('input', '', { type: 'radio', name, value: v });
      input.checked = v === value;
      input.addEventListener('change', () => { if (input.checked) pick(v); });
      this.radios.push(input);
      row.append(h('label', '', {}, input, h('span', '', {}, text)));
    }
    return h('fieldset', 'acv-field', {}, h('legend', 'acv-label', {}, label), row);
  }

  private async fillCameras(): Promise<void> {
    const list = await this.session.listCameras(), s = this.cameras, want = this.settings.deviceId;
    s.replaceChildren(new Option('Usual camera', ''), ...list.map((c) => new Option(c.label, c.id)));
    s.value = list.some((c) => c.id === want) ? want : '';
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Settings

  private recall(): Partial<VisionSettings> {
    if (!this.key) return {};
    try {
      const v = JSON.parse(localStorage.getItem(this.key) ?? '{}') as Partial<VisionSettings>, out: Partial<VisionSettings> = {};
      if (v.hand === 'left' || v.hand === 'right') out.hand = v.hand;
      if (v.assist === 'arcade' || v.assist === 'authentic' || v.assist === 'raw') out.assist = v.assist;
      if (v.model === 'lite' || v.model === 'full') out.model = v.model;
      if (v.fps === 30 || v.fps === 60) out.fps = v.fps;
      if (typeof v.sensitivity === 'number' && v.sensitivity >= 0 && v.sensitivity <= 1) out.sensitivity = v.sensitivity;
      if (typeof v.deviceId === 'string') out.deviceId = v.deviceId;
      return out;
    } catch { return {}; }
  }

  private change(s: Partial<VisionSettings>): void {
    Object.assign(this.settings, s);
    this.push();
    if (this.key) try { localStorage.setItem(this.key, JSON.stringify(this.settings)); } catch { /* private windows may refuse; the settings then last until the page is closed */ }
    this.options.onSettings?.(this.settings);
  }

  /** Hands the settings that need no restart to the session. */
  private push(): void {
    const { session, settings } = this;
    session.setHand(settings.hand); session.setAssist(settings.assist); session.setSensitivity(settings.sensitivity);
    write(this.about, ASSISTS.find((a) => a[0] === settings.assist)![2]);
    write(this.amount, `${Math.round(settings.sensitivity * 100)}%`);
  }

  /** Model, camera and frame rate take effect at once when the camera is on. */
  private async apply(): Promise<void> { const { model, fps, deviceId } = this.settings; if (this.session.running) await this.session.start({ model, fps, deviceId }); }

  // -------------------------------------------------------------------------------------------------------------------
  // Showing what the session reports

  private setMode(m: PanelMode): void {
    if (this.mode === m) return;
    this.mode = m;
    this.root.dataset.mode = m;
    this.root.hidden = m === 'hidden';
    const card = this.root.firstElementChild!;
    card.setAttribute('role', m === 'full' ? 'dialog' : 'region');
    this.tellLine();
    this.options.onMode?.(m);
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      if (e.type === 'keydown' && this.mode === 'full') { e.preventDefault(); this.hide(); }
      e.stopPropagation();
      return;
    }
    const t = e.target, typing = t instanceof HTMLSelectElement;
    if (typing || /^(Arrow|Page|Home|End|Tab|Enter| $)/.test(e.key)) e.stopPropagation();
  }

  private whenOn(): Promise<boolean> {
    return new Promise((done) => {
      const look = (s: VisionStatus): void => { if (s.state === 'starting') return; stop(); done(s.state === 'on'); }, stop = this.session.listen({ onStatus: look });
      look(this.session.status);
    });
  }

  private onStatus(s: VisionStatus): void {
    if (s.state !== 'on') this.onQuality(this.session.quality);
    const on = s.state === 'on', busy = s.state === 'starting';
    this.root.dataset.state = s.state;
    write(this.cameraText, on ? 'Turn camera off' : busy ? 'Cancel' : 'Turn camera on');
    this.camera.classList.toggle('acv-primary', !on && !busy);
    write(this.small, on || busy ? 'Turn off' : 'Turn on');
    this.small.setAttribute('aria-label', on || busy ? 'Turn the camera off' : 'Turn the camera on');
    write(this.tally, on ? 'Camera on' : busy ? 'Starting' : 'Camera off');
    this.hold.disabled = !on;
    const missing = s.code === 'model-missing' && on;
    show(this.notice, missing || (s.state === 'error' || s.code === 'hidden' ? true : s.code === 'model-failed'));
    if (!this.notice.hidden) {
      this.explain(s);
      this.noticeAction = on ? () => { void this.session.retryModel(); } : () => { void this.toggleCamera(); };
      write(this.noticeButton, 'Try again');
      // with the camera off the large button beside it does the same
      show(this.noticeButton, on);
    }
    write(this.note1, s.tracking === 'pose' ? `${s.camera || 'Camera'}. ${s.model === 'full' ? 'Full' : 'Lite'} model, on the ${s.delegate === 'gpu' ? 'graphics card' : 'processor'}.` : on ? s.camera : '');
    if (on && s.camera && this.mode === 'full' && this.cameras.options.length < 2) void this.fillCameras();
    if (!on) { show(this.ring, false); if (!busy) this.preview.blank(this.settings.hand, this.height); }
    this.tellLine();
  }

  /** Puts the message up; a command to be typed is set apart from the words around it. */
  private explain(s: VisionStatus): void {
    const cut = s.message.indexOf('npm run ');
    if (this.noticeText.dataset.for === s.message) return;
    this.noticeText.dataset.for = s.message;
    if (cut < 0) this.noticeText.replaceChildren(s.message); else this.noticeText.replaceChildren(s.message.slice(0, cut), h('code', '', {}, s.message.slice(cut)));
  }

  private onCalibration(c: CalibrationStep): void {
    const holding = c.stage === 'holding';
    show(this.ring, holding);
    if (holding) {
      const n = Math.max(1, Math.ceil((1 - c.progress) * 3 - 0.001));
      this.arc.style.strokeDashoffset = String(1 - c.progress);
      write(this.count, String(n));
      if (n < this.lastCount) this.options.onCue?.('tick');
      this.lastCount = n;
    } else this.lastCount = 0;
    if (c.stage === 'done') this.note(c.message, 1.6);
    write(this.hold, c.stage === 'idle' || c.stage === 'done' ? 'Hold ready stance' : 'Start again');
    this.tellLine();
  }

  private onQuality(q: Quality): void {
    const set = (p: Pill, r: Reading, value: string): void => {
      write(p.value, r.grade === 'unknown' ? '–' : value);
      if (p.grade === r.grade) { p.root.title = r.hint; return; }
      p.grade = r.grade;
      p.root.dataset.grade = r.grade; p.root.title = r.hint;
      p.mark.replaceChildren(icon(r.grade));
      write(p.word, r.grade === 'unknown' ? '' : r.grade);
    };
    const { distance, lighting, fps, latency } = q, on = this.session.running, none: Reading = { value: 0, grade: 'unknown', hint: '' };
    set(this.pills.distance, on ? distance : none, `${distance.value.toFixed(1)} m`);
    set(this.pills.lighting, on ? lighting : none, lighting.grade === 'good' ? 'Bright' : lighting.value < 60 ? 'Dark' : lighting.value > 205 ? 'Glare' : 'Flat');
    set(this.pills.fps, on ? fps : none, String(Math.round(fps.value)));
    set(this.pills.latency, on ? latency : none, `${Math.round(latency.value)} ms`);
    this.tellLine();
  }

  /** The one line: the most useful thing to know right now. */
  private tellLine(): void {
    const { status: s, calibration: c, quality: q } = this.session, busy = c.stage !== 'idle' && c.stage !== 'done';
    let text: string;
    if (s.state === 'off') text = this.mode === 'full' ? 'Turn the camera on, stand two or three metres back, and bat.' : 'Webcam batting is off';
    else if (s.state === 'error') text = this.mode === 'full' ? 'The camera is not running.' : 'The camera is not running';
    else if (s.state === 'starting') text = this.mode === 'full' ? s.message : 'Waiting for the camera…';
    else if (s.progress !== null) text = `Getting body tracking ready… ${Math.round(s.progress * 100)}%`;
    else if (this.flash) text = this.flash;
    else if (busy) text = c.suggestedHand ? `You seem to bat ${c.suggestedHand}-handed. ${c.message}` : c.message;
    else if (s.tracking === 'pose' && !this.session.tracker.state.ok) text = 'Step into the picture.';
    else if (q.overall === 'poor' && q.advice) text = q.advice;
    else text = s.tracking === 'pose' && !this.session.tracker.state.calibrated && this.mode === 'full' ? 'Press “Hold ready stance”, then take guard.' : 'Ready';
    write(this.line, text);
    this.line.dataset.tone = s.state === 'error' ? 'poor' : this.flash ? 'flash' : busy ? 'ask' : '';
  }

  private onFrame(f: PreviewFrame): void {
    if (this.mode === 'hidden') return;
    const c = this.session.calibration.stage, asked = c === 'waiting' || c === 'holding';
    this.preview.draw(f, this.settings.hand, this.height, asked ? (c === 'holding' ? 0.55 : 1) : this.mode === 'full' && !this.session.tracker.state.calibrated && f.motion === null ? 0.8 : 0);
  }
}
