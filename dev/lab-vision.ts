// The webcam panel by itself, over a picture as bright as the game's. The player is the textbook batter, painted into a
// pretend camera and followed by a pretend pose model, so that every state can be looked at without a webcam.
//   /dev/lab-vision.html                 the panel, camera off: switch it on, and the batter walks in, takes guard and plays
//   ?state=waiting|holding|done|playing|full|denied|absent|busy      goes to that state; window.__ready says when it is there
//   &motion=1                            as if the model were not installed: the simple motion tracking has to do
//   ?real=1                              the real camera and the real model
import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import { DEG, smooth } from '../src/core/math.ts';
import { CalibrationUI } from '../src/vision/calibration-ui.ts';
import { FIGURE_CAMERA, LM, bookFigure, figureLandmarks, makeFigure, makeLandmarks } from '../src/vision/cricket-vision.ts';
import type { BookStroke } from '../src/vision/cricket-vision.ts';
import { VisionSession } from '../src/vision/vision-session.ts';
import type { FromWorker, ToWorker } from '../src/vision/pose-worker.ts';

const params = new URLSearchParams(location.search), state = params.get('state') ?? '', real = params.has('real'), motion = params.has('motion');
const PLAN: readonly BookStroke[] = ['coverdrive', 'pull', 'defence', 'cut', 'ondrive', 'sweep', 'flick', 'hook', 'drive', 'loft'];
/** Seconds from one stroke to the next. */
const ROUND = 2.8;
const page = window as unknown as Record<string, unknown>;
/** What was played and what was made of it. */
const log: { played: string; named: string; late: number; lead: number }[] = [];

// Without the files there is no model to find: the page looks for them beside itself, and this sends it elsewhere.
if (motion) document.querySelector('base')!.href = '/nowhere/';

const film = document.createElement('canvas'), g = film.getContext('2d')!, k = makeFigure(), world = makeLandmarks(), image = makeLandmarks(), home = makeFigure(), rest = makeLandmarks();
film.width = 640; film.height = 480;
const act = { stroke: 'stance' as BookStroke, t: 0, side: 1.3, there: false };
let arrived = 0, first = 0, ready = false;

const refuse = { denied: 'NotAllowedError', absent: 'NotFoundError', busy: 'NotReadableError' }[state];
const session = new VisionSession(real ? {} : {
  online: false,
  openCamera: () => (refuse ? Promise.reject(new DOMException('', refuse)) : Promise.resolve(filming())),
  makeWorker: () => new PretendWorker() as unknown as Worker,
});

function filming(): MediaStream {
  const s = film.captureStream(30);
  Object.defineProperty(s.getVideoTracks()[0], 'label', { value: 'Pretend camera' });
  return s;
}

/** Answers like the real worker, with the landmarks of the batter that is being painted. */
class PretendWorker {
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null = null;
  onerror: (() => void) | null = null;
  private say(m: FromWorker, after: number): void { setTimeout(() => this.onmessage?.({ data: m } as MessageEvent<FromWorker>), after); }
  postMessage(m: ToWorker): void {
    if (m.type === 'init') { for (let i = 1; i <= 5; i++) this.say({ type: 'progress', done: i / 6 }, i * 90); this.say({ type: 'ready', delegate: 'cpu' }, 600); return; }
    direct(m.t);
    pose();
    const data = m.spare ?? new Float32Array(world.length * 7), found = act.there, n = (s: number): number => (Math.random() - 0.5) * s;
    // Like the real model it makes the hands travel less than they do, above all towards the camera.
    figureLandmarks(bookFigure('stance', 0, home), ui.settings.hand, rest);
    for (let i = LM.elbowL as number; i <= LM.thumbR; i++) { const a = world[i], b = rest[i]; a.x = b.x + (a.x - b.x) * 0.87; a.y = b.y + (a.y - b.y) * 0.67; a.z = b.z + (a.z - b.z) * 0.23; }
    world.forEach((a, i) => { const b = image[i]; data.set([a.x + n(0.012), a.y + n(0.012), a.z + n(0.03), b.x + n(0.003), b.y + n(0.003), 0, 0.98], i * 7); });
    this.say({ type: 'pose', t: m.t, ms: 14, found, data, bitmap: m.bitmap }, 14);
  }
  terminate(): void { this.onmessage = null; }
}

/** Decides what the batter is doing at a moment: out of the picture, walking in, in guard, or playing the next stroke. */
function direct(ms: number): void {
  const c = session.calibration.stage;
  act.stroke = 'stance'; act.t = 0;
  if (!session.running || state === 'waiting' || c === 'clear') { arrived = first = 0; act.side = 1.3; act.there = false; return; }
  arrived ||= ms;
  act.side = 1.3 * (1 - smooth(0, 1400, ms - arrived)); act.there = act.side < 0.7;
  if (!ready || ms - arrived < 1400) { first = 0; return; }
  first ||= ms + 700;
  const s = (ms - first) / 1000, n = Math.floor(s / ROUND);
  if (s < 0) return;
  act.stroke = PLAN[n % PLAN.length]; act.t = s - n * ROUND - ROUND / 2;
  session.expectBall(first + (n + 0.5) * ROUND * 1000);
}
const pose = (): void => figureLandmarks(bookFigure(act.stroke, act.t, k), ui.settings.hand, world, image, { ...FIGURE_CAMERA, distance: 2.75, side: act.side });

function paint(): void {
  direct(performance.now() - 14);
  draw();
}

/** Paints the batter as `act` has them. */
function draw(): void {
  pose();
  g.fillStyle = '#b9b2a4'; g.fillRect(0, 0, 640, 480);
  g.fillStyle = '#d8d3c6'; g.fillRect(70, 50, 150, 190);
  g.fillStyle = '#8aa7ba'; g.fillRect(78, 58, 134, 174);
  g.fillStyle = '#7b5f49'; g.fillRect(470, 190, 120, 210);
  g.fillStyle = '#8f7a63'; g.fillRect(0, 392, 640, 88);
  g.lineCap = g.lineJoin = 'round';
  const X = (i: number): number => image[i].x * 640, Y = (i: number): number => image[i].y * 480, line = (colour: string, width: number, ...of: number[]): void => { g.strokeStyle = colour; g.lineWidth = width; g.beginPath(); of.forEach((i, n) => (n ? g.lineTo(X(i), Y(i)) : g.moveTo(X(i), Y(i)))); g.stroke(); };
  line('#2b3346', 36, LM.hipR, LM.kneeR, LM.ankleR); line('#323c52', 36, LM.hipL, LM.kneeL, LM.ankleL);
  line('#e9e6de', 20, LM.heelR, LM.toeR); line('#e9e6de', 20, LM.heelL, LM.toeL);
  g.fillStyle = g.strokeStyle = '#a8442f'; g.lineWidth = 34;
  g.beginPath(); [LM.shoulderL, LM.shoulderR, LM.hipR, LM.hipL].forEach((i, n) => (n ? g.lineTo(X(i), Y(i)) : g.moveTo(X(i), Y(i)))); g.closePath(); g.stroke(); g.fill();
  line('#983b28', 25, LM.shoulderR, LM.elbowR); line('#d9a688', 19, LM.elbowR, LM.wristR, LM.indexR);
  line('#b34c36', 25, LM.shoulderL, LM.elbowL); line('#d9a688', 19, LM.elbowL, LM.wristL, LM.indexL);
  const m = ui.settings.hand === 'left' ? -1 : 1, fl = 0.5 / Math.tan((FIGURE_CAMERA.fov * DEG) / 2), eye = (s: number): [number, number] => { const d = 2.75 - k.grip[0] - k.axis[0] * s; return [320 + ((fl * ((k.grip[1] + k.axis[1] * s) * m + act.side)) / d) * 480, 240 - ((fl * (k.grip[2] + k.axis[2] * s - 1)) / d) * 480]; };
  g.strokeStyle = '#efe7d2'; g.lineWidth = 11; g.beginPath(); g.moveTo(...eye(-0.13)); g.lineTo(...eye(0.72)); g.stroke();
  g.fillStyle = '#d9a688'; g.beginPath(); g.ellipse(X(LM.nose), Y(LM.nose), 21, 28, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#4a3527'; g.beginPath(); g.ellipse(X(LM.nose), Y(LM.nose) - 14, 22, 17, 0, 0, Math.PI * 2); g.fill();
}

/** Sky, snow and mown grass: about the brightest things the panel will ever lie over. */
function backdrop(): void {
  const c = document.getElementById('scene') as HTMLCanvasElement, s = c.getContext('2d')!, w = (c.width = innerWidth), t = (c.height = innerHeight);
  s.fillStyle = '#9cc3df'; s.fillRect(0, 0, w, t);
  const ridge = (colour: string, base: number, high: number, step: number): void => { s.fillStyle = colour; s.beginPath(); s.moveTo(0, t); for (let x = 0, i = 0; x <= w + step; x += step, i++) s.lineTo(x, t * (base - high * Math.abs(Math.sin(i * 2.4 + step)))); s.lineTo(w, t); s.fill(); };
  ridge('#f4f7fa', 0.5, 0.36, 90); ridge('#6f8a86', 0.52, 0.14, 70);
  for (let i = 0; i < 16; i++) { s.fillStyle = i % 2 ? '#6da84f' : '#7db95c'; s.fillRect((i * w) / 16, t * 0.52, w / 16 + 1, t); }
}

const ui = new CalibrationUI(session, { storageKey: null, settings: { hand: params.get('hand') === 'left' ? 'left' : 'right', assist: params.get('assist') === 'raw' ? 'raw' : 'arcade' }, corner: 'bottom-right' });
session.listen({
  onCalibration: (c) => { if (c.stage === 'done') ready = true; else if (c.stage !== 'idle') ready = false; },
  onStroke: (s, lead, e) => { log.push({ played: act.stroke, named: s.kind, late: performance.now() / 1000 - e.contactAt, lead }); },
});
// The last three let a script have any moment painted, at whatever pace it likes.
Object.assign(page, { session, ui, visionLog: log, act, draw, film });
backdrop();
addEventListener('resize', backdrop);
if (!real) setInterval(paint, 1000 / 30);
ui.open();

async function go(): Promise<void> {
  const until = async (test: () => boolean): Promise<void> => { while (!test()) await new Promise((r) => setTimeout(r, 30)); };
  await document.fonts.ready;
  if (!state || real) return;
  void ui.toggleCamera();
  if (refuse) return until(() => session.status.state === 'error');
  await until(() => session.running && session.status.progress === null);
  if (state === 'waiting') return until(() => session.calibration.stage === 'waiting');
  if (state === 'holding') return until(() => session.calibration.stage === 'holding' && session.calibration.progress > 0.42);
  await until(() => ready);
  if (state === 'done') return;
  await until(() => ui.mode === 'compact');
  if (state === 'full') ui.open();
  await until(() => log.length > Number(params.get('after') ?? 0));
}
go().catch((e) => { page.__error = String(e?.stack ?? e); }).finally(() => { page.__ready = true; });
