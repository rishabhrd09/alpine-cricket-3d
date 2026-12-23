// The camera session: opens the webcam when the player asks for it, feeds its frames to the pose model on another
// thread, and turns what comes back into strokes, a bat and a head position for the game.
//
// Privacy is part of the design. The camera is off until `start`. Frames live in memory for as long as it takes to look
// at one and are then released; nothing is recorded, stored or sent. Every track is stopped by `stop`, when the page is
// hidden or left, and after any error, so the camera's light tells the truth.
//
// Something always works. While the pose model loads, and for good if it cannot, the small motion detector reads the
// swings instead. Its messages say so in plain words.
import { MotionTracker, PoseTracker, SMALL_H, SMALL_W, assistLead, assistStroke, estimateQuality, guessHand, makeLandmarks, makeQuality, measureLight, toGrey } from './cricket-vision.ts';
import type { Assist, Hand, Landmark, Light, Pose, PoseState, Quality, Stroke, StrokeEvent } from './cricket-vision.ts';
import type { Delegate, FromWorker, PoseFiles, ToWorker } from './pose-worker.ts';

export type { Assist, Delegate, Hand, PoseState, Quality, Stroke, StrokeEvent };
export type ModelSize = 'lite' | 'full';
export type VisionCode =
  | 'permission-denied' | 'no-camera' | 'camera-busy' | 'camera-lost' | 'insecure' | 'unsupported' | 'hidden' | 'model-missing' | 'model-failed' | 'unknown';

export interface StartOptions {
  model?: ModelSize;
  /** frames a second to ask the camera for: 30 or 60 */ fps?: number;
  hand?: Hand;
  /** where the model runs; 'auto' takes the processor and keeps the graphics card for the game */ delegate?: Delegate | 'auto';
  /** a camera from `listCameras`, or an empty string for the usual one */ deviceId?: string;
}

export interface VisionStatus {
  state: 'off' | 'starting' | 'on' | 'error';
  /** what is reading the movement */ tracking: 'none' | 'pose' | 'motion';
  /** one plain sentence for the player */ message: string;
  /** what went wrong, also while the simpler tracking stands in for the model */ code: VisionCode | null;
  /** 0..1 while the model loads, else null */ progress: number | null;
  model: ModelSize | null; delegate: Delegate | null; source: 'local' | 'cdn' | null;
  camera: string;
}

export interface CalibrationStep {
  stage: 'idle' | 'clear' | 'waiting' | 'holding' | 'done';
  /** 0..1 of the time to hold still */ progress: number;
  message: string;
  /** set when the player seems to stand the other way round */ suggestedHand: Hand | null;
}

/** One analysed picture, unmirrored, valid only during the call. */
export interface PreviewFrame {
  image: CanvasImageSource; width: number; height: number;
  landmarks: readonly Landmark[] | null;
  /** picture heights per metre where the player stands */ scale: number;
  /** without landmarks: the centre of what moves, 0..1 from the player's left and from the top, and the share of the picture that does */ motion: { x: number; y: number; energy: number } | null;
  state: PoseState;
}

export interface VisionCallbacks {
  /** after every analysed frame; the object is reused */ onPose?: ((state: PoseState) => void) | null;
  /** once per stroke. lead: seconds from now until the bat should meet the ball, never less than 0.03. In raw mode the stroke is only a name: `batPose` is the bat */ onStroke?: ((stroke: Stroke, lead: number, event: StrokeEvent) => void) | null;
  onStatus?: ((status: VisionStatus) => void) | null;
  /** twice a second */ onQuality?: ((quality: Quality) => void) | null;
  onCalibration?: ((step: CalibrationStep) => void) | null;
  onFrame?: ((frame: PreviewFrame) => void) | null;
}

/** For previews and tests: another source of pictures, or another worker. */
export interface SessionParts {
  openCamera?: (c: MediaStreamConstraints) => Promise<MediaStream>;
  makeWorker?: () => Worker;
  /** false keeps the session from ever reaching for files outside the game */ online?: boolean;
}

export const MESSAGES: Record<VisionCode, string> = {
  'permission-denied': 'The camera is blocked. Allow it for this game in the address bar or in your system\'s privacy settings, then switch it on again.',
  'no-camera': 'No camera found. Plug one in, then try again.',
  'camera-busy': 'Another program is using the camera, a video call perhaps. Close it, then try again.',
  'camera-lost': 'The camera stopped sending pictures. Check its cable, then switch it on again.',
  insecure: 'Browsers open the camera only on secure pages. Use https, localhost or the desktop app.',
  unsupported: 'This browser offers no camera. A current Chrome, Edge, Firefox or Safari does.',
  hidden: 'The camera went off because the game was in the background. Switch it on when you are ready.',
  'model-missing': 'Body tracking is not installed. Simple motion tracking is on: hold something long, like a rolled newspaper. To install body tracking, run: npm run fetch:mediapipe',
  'model-failed': 'Body tracking could not start on this computer. Simple motion tracking is on: hold something long, like a rolled newspaper.',
  unknown: 'The camera could not be started. Try again, or pick another camera.',
};

// ---------------------------------------------------------------------------------------------------------------------
// Where the model is

const VERSION = '0.10.35';
const RUNTIME = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/`;
const MODEL = (m: ModelSize): string => `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${m}/float16/1/pose_landmarker_${m}.task`;
const BUNDLE = 'vision_bundle.mjs', LOADER = 'wasm/vision_wasm_module_internal.js', WASM = 'wasm/vision_wasm_module_internal.wasm';
/** The same files scripts/fetch_mediapipe.mjs downloads. */
const SHA = {
  bundle: '55d7ab624fbb70dcc5adc4ae6d7ea9cfcb569139d3dbfbf2b1deafcb966bc0fe',
  loader: '1f1d6215324a1fe62f6742d49a3db911170987ca18ad8c1b75f1a1c82acf2b44',
  wasm: '617b8e0248dbd27e9d7ece4218004eae4cefb499196d1bb4fa0e3fef21708756',
  lite: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
  full: '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1',
} as const;

interface Candidate { files: PoseFiles; size: ModelSize }

/**
 * Lists the ways to load a model, best first. The local copy is recognised by its manifest, because a development server
 * and the desktop shell both answer a missing file with the game's own page and an honest-looking 200.
 */
export async function findModel(size: ModelSize, online = true, base = document.baseURI): Promise<{ list: Candidate[]; installed: boolean }> {
  const dir = new URL('vendor/mediapipe/', base).href, have = new Set<string>();
  try {
    const m = (await (await fetch(`${dir}manifest.json`, { cache: 'no-cache' })).json()) as { version?: string; files?: Record<string, unknown> };
    if (m.version === VERSION) for (const f of Object.keys(m.files ?? {})) have.add(f);
  } catch { /* not installed */ }
  const runtime = have.has(BUNDLE) && have.has(LOADER) && have.has(WASM), list: Candidate[] = [];
  const add = (s: ModelSize): void => {
    const file = `pose_landmarker_${s}.task`, here = have.has(file);
    if (!online && !(runtime && here)) return;
    const from = runtime ? dir : RUNTIME;
    list.push({ size: s, files: {
      source: runtime && here ? 'local' : 'cdn', bundle: from + BUNDLE, loader: from + LOADER, wasm: from + WASM, model: here ? dir + file : MODEL(s),
      hashes: { ...(runtime ? {} : { bundle: SHA.bundle, loader: SHA.loader, wasm: SHA.wasm }), ...(here ? {} : { model: SHA[s] }) },
    } });
  };
  add(size);
  // the small model at hand beats a large one that cannot be had
  if (size === 'full') add('lite');
  return { list, installed: runtime };
}

// ---------------------------------------------------------------------------------------------------------------------

/** Seconds without a sign of life before a worker is given up: while it downloads, and while it builds the model, when it cannot speak. */
const QUIET = 30, STARTING = 90;
/** Seconds of stillness that make a ready stance. */
const HOLD = 3;
/** The camera's own delay when the browser does not know it, ms. */
const CAMERA_LAG = 40;
/** A loaded model is kept this long after the camera goes off, so that switching it on between balls is instant, ms. */
const KEEP_MODEL = 180_000;

function codeOf(e: unknown): VisionCode {
  const { name = '', code } = (e ?? {}) as { name?: string; code?: unknown };
  if (typeof code === 'string' && code in MESSAGES) return code as VisionCode;
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'permission-denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'no-camera';
  if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError') return 'camera-busy';
  return 'unknown';
}

const stopTracks = (s: MediaStream | null): void => { if (s) for (const t of s.getTracks()) t.stop(); };

export class VisionSession implements VisionCallbacks {
  onPose: ((state: PoseState) => void) | null = null;
  onStroke: ((stroke: Stroke, lead: number, event: StrokeEvent) => void) | null = null;
  onStatus: ((status: VisionStatus) => void) | null = null;
  onQuality: ((quality: Quality) => void) | null = null;

  readonly status: VisionStatus = { state: 'off', tracking: 'none', message: 'The camera is off.', code: null, progress: null, model: null, delegate: null, source: null, camera: '' };
  readonly quality = makeQuality();
  readonly calibration: CalibrationStep = { stage: 'idle', progress: 0, message: '', suggestedHand: null };
  readonly tracker = new PoseTracker();
  readonly motion = new MotionTracker();
  readonly options: Required<StartOptions> = { model: 'lite', fps: 30, hand: 'right', delegate: 'auto', deviceId: '' };
  assist: Assist = 'arcade';

  private readonly parts: SessionParts;
  private readonly listeners = new Set<VisionCallbacks>();
  /** grows with every start and stop, so that whatever was still waiting can tell that it is no longer wanted */ private run = 0;
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private clock = 0;
  private timed = false;
  private ticket = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private guard: ReturnType<typeof setInterval> | undefined;
  private lastPicture = 0;
  /** when the watchdog last looked */ private watched = 0;

  private worker: Worker | null = null;
  /** what the worker has loaded, once it has */ private loaded: { want: string; model: ModelSize; delegate: Delegate; source: 'local' | 'cdn' } | null = null;
  private giveUp: (() => void) | null = null;
  private bury: ReturnType<typeof setTimeout> | undefined;
  private busy = false;
  private fresh = false;
  private shot = 0;
  private lastShot = -1e9;
  private sentAt = 0;
  private spare: Float32Array | null = null;

  private readonly world = makeLandmarks();
  private readonly image = makeLandmarks();
  private small: CanvasRenderingContext2D | null = null;
  private readonly grey = new Uint8Array(SMALL_W * SMALL_H);
  private readonly light: Light = { luma: 0, contrast: 0 };
  private lightAt = -1e9;
  private qualityAt = -1e9;
  private frames = 0;
  private fps = 0;
  private latency = 0;
  private ballAt: number | null = null;
  private calibrating: { from: number; last: number; learnt: number; hands: number; finish: (ok: boolean) => void } | null = null;
  private readonly headHome = { x: 0.5, y: 0.25 };
  private loads = 0;

  constructor(parts: SessionParts = {}) { this.parts = parts; }

  get running(): boolean { return this.status.state === 'on'; }

  /** Adds a second audience beside the four callback properties; returns the way to leave. */
  listen(l: VisionCallbacks): () => void { this.listeners.add(l); return () => { this.listeners.delete(l); }; }

  private tell<K extends keyof VisionCallbacks>(k: K, ...args: Parameters<NonNullable<VisionCallbacks[K]>>): void {
    // one listener's mistake must not cost the others their frame
    const call = (l: VisionCallbacks): void => {
      try { (l[k] as ((...a: unknown[]) => void) | null | undefined)?.(...args); } catch (e) { console.error('A listener of the camera failed.', e); }
    };
    call(this);
    for (const l of this.listeners) call(l);
  }

  private say(s: Partial<VisionStatus>): void { Object.assign(this.status, s); this.tell('onStatus', this.status); }

  // -------------------------------------------------------------------------------------------------------------------
  // On and off

  /**
   * Switches the camera on, or changes the options of a running session. Must follow a deliberate act of the player.
   * Resolves to whether the camera is on; what went wrong is in `status`.
   */
  async start(o: StartOptions = {}): Promise<boolean> {
    const opt = this.options, before = { ...opt };
    for (const k of Object.keys(o) as (keyof StartOptions)[]) if (o[k] !== undefined) (opt as Record<string, unknown>)[k] = o[k];
    this.setHand(opt.hand);
    const camera = opt.deviceId !== before.deviceId || opt.fps !== before.fps;
    if (this.running && !camera) {
      if (opt.model !== before.model || opt.delegate !== before.delegate) await this.loadModel(this.run);
      return this.running;
    }
    if (this.running) this.release();
    const run = ++this.run;
    this.say({ state: 'starting', tracking: 'none', code: null, progress: null, message: 'Waiting for the camera. Your browser may ask you to allow it.' });
    let stream: MediaStream;
    try { stream = await this.open(); } catch (e) { if (run === this.run) this.fail(codeOf(e)); return false; }
    // stopped, or started again, while the player was still deciding
    if (run !== this.run) { stopTracks(stream); return false; }
    this.stream = stream;
    document.addEventListener('visibilitychange', this.onHide);
    window.addEventListener('pagehide', this.onLeave);
    const track = stream.getVideoTracks()[0], video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.autoplay = true; video.srcObject = stream;
    // Some browsers decode no pictures for a video that is not on the page, so it sits there, unseen.
    video.setAttribute('aria-hidden', 'true');
    video.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.append(video);
    this.video = video;
    track?.addEventListener('ended', () => { if (run === this.run) this.fail('camera-lost'); });
    try { await video.play(); } catch { /* some browsers reject this and play all the same; the guard below decides */ }
    if (run !== this.run) return false;
    // the player may have turned to another window while the browser was asking
    if (document.visibilityState === 'hidden') { this.onHide(); return false; }
    this.lastPicture = this.watched = performance.now();
    this.guard = setInterval(this.watch, 500);
    this.tracker.reset(); this.motion.reset();
    this.say({ state: 'on', tracking: 'motion', camera: track?.label ?? '', message: 'Getting body tracking ready…', progress: 0 });
    this.schedule();
    await this.loadModel(run);
    return run === this.run;
  }

  /** Switches the camera off. Safe at any time, also while it is still starting. */
  stop(): void { this.end('off', 'The camera is off.', null); }

  /** Looks for the model once more, after it has been installed for instance. */
  async retryModel(): Promise<void> {
    if (!this.running || this.status.progress !== null) return;
    this.dropWorker();
    await this.loadModel(this.run);
  }

  /** Off for good: the model is unloaded as well. */
  dispose(): void { this.stop(); this.dropWorker(); this.listeners.clear(); this.onPose = this.onStroke = this.onStatus = this.onQuality = null; }

  private fail(code: VisionCode): void { this.end('error', MESSAGES[code], code); }

  private end(state: 'off' | 'error', message: string, code: VisionCode | null): void {
    this.run++;
    this.release();
    if (this.loaded) { clearTimeout(this.bury); this.bury = setTimeout(() => this.dropWorker(), KEEP_MODEL); } else this.dropWorker();
    this.fps = this.latency = 0; this.ballAt = this.tracker.ballAt = this.motion.ballAt = null;
    this.tracker.reset(); this.motion.reset(); this.motion.clearBackground();
    this.finishCalibration(false);
    this.say({ state, tracking: 'none', message, code, progress: null, model: null, delegate: null, source: null, camera: '' });
  }

  /** Lets go of the camera itself. */
  private release(): void {
    const v = this.video;
    if (v) {
      if (this.ticket) v.cancelVideoFrameCallback?.(this.ticket);
      v.pause(); v.srcObject = null; v.remove();
    }
    clearTimeout(this.timer); clearInterval(this.guard);
    stopTracks(this.stream);
    this.stream = null; this.video = null; this.ticket = 0; this.clock = 0; this.fresh = this.timed = false; this.lastShot = -1e9;
    document.removeEventListener('visibilitychange', this.onHide);
    window.removeEventListener('pagehide', this.onLeave);
  }

  private readonly onHide = (): void => { if (document.visibilityState === 'hidden') this.end('off', MESSAGES.hidden, 'hidden'); };
  private readonly onLeave = (): void => { this.stop(); };

  /** Notices a camera that has gone quiet, and a model that no longer answers. */
  private readonly watch = (): void => {
    // when the page itself stood still (a match being built, a slow machine) nobody could have heard the camera or the model
    const now = performance.now(), v = this.video, asleep = Math.max(0, now - this.watched - 1500);
    this.watched = now; this.lastPicture += asleep; this.sentAt += asleep;
    const silent = now - this.lastPicture;
    if (silent > 5000) { this.fail('camera-lost'); return; }
    // The video runs, yet the browser announces no pictures: they are fetched by the clock instead.
    if (v && silent > 1000 && !this.timed && v.currentTime > this.clock) { v.cancelVideoFrameCallback?.(this.ticket); this.timed = true; this.schedule(); }
    if (v) this.clock = v.currentTime;
    if (this.status.tracking === 'pose' && this.busy && now - this.sentAt > 4000) this.fallBack('model-failed');
  };

  private async open(): Promise<MediaStream> {
    const refuse = (code: VisionCode): never => { throw Object.assign(new Error(code), { code }); };
    const get = this.parts.openCamera ?? ((c: MediaStreamConstraints) => {
      if (!window.isSecureContext) refuse('insecure');
      if (!navigator.mediaDevices?.getUserMedia) refuse('unsupported');
      return navigator.mediaDevices.getUserMedia(c);
    });
    const { fps, deviceId } = this.options, quick = fps > 30;
    // Few cameras manage 60 frames a second at any size but their usual wide one.
    const video: MediaTrackConstraints = { width: { ideal: quick ? 1280 : 640 }, height: { ideal: quick ? 720 : 480 }, frameRate: { ideal: fps }, ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' }) };
    try { return await get({ audio: false, video }); } catch (e) {
      // the chosen camera has been unplugged since: any other will do
      if (!deviceId || codeOf(e) !== 'no-camera') throw e;
      this.options.deviceId = '';
      return get({ audio: false, video: { ...video, deviceId: undefined, facingMode: 'user' } });
    }
  }

  /** The cameras on this computer. Their names stay hidden until one has been allowed. */
  async listCameras(): Promise<{ id: string; label: string }[]> {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      return all.filter((d) => d.kind === 'videoinput' && d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }));
    } catch { return []; }
  }

  // -------------------------------------------------------------------------------------------------------------------
  // The model

  private async loadModel(run: number): Promise<void> {
    const { model, delegate } = this.options, want = `${model}/${delegate}`;
    clearTimeout(this.bury);
    if (this.worker && this.loaded?.want === want) { this.ready(); return; }
    this.dropWorker();
    const load = ++this.loads, stale = (): boolean => run !== this.run || load !== this.loads;
    this.say({ tracking: 'motion', progress: 0, code: null, message: 'Getting body tracking ready…' });
    const { list, installed } = await findModel(model, this.parts.online ?? true);
    for (const c of list) {
      if (stale()) return;
      try {
        const used = await this.boot(c.files, delegate);
        if (stale()) return;
        this.loaded = { want, model: c.size, delegate: used, source: c.files.source };
        this.ready();
        return;
      } catch (e) {
        if (stale()) return;
        this.dropWorker();
        console.warn(`Body tracking (${c.size}, ${c.files.source}) did not start:`, (e as Error).message);
      }
    }
    if (!stale()) this.fallBack(installed ? 'model-failed' : 'model-missing');
  }

  private ready(): void {
    const { model, delegate, source } = this.loaded!, other = model !== this.options.model;
    this.lastShot = -1e9;
    this.tracker.reset();
    this.say({ tracking: 'pose', progress: null, code: null, model, delegate, source, message: other ? 'Body tracking is on, with the Lite model: the Full one is not installed.' : 'Body tracking is on.' });
    // a calibration that was meant for the simple tracking starts again for the better one
    if (this.calibrating) this.beginCalibration();
  }

  private fallBack(code: VisionCode): void {
    this.dropWorker();
    this.motion.reset();
    this.say({ tracking: 'motion', progress: null, code, message: MESSAGES[code], model: null, delegate: null, source: null });
    if (this.calibrating) this.beginCalibration();
  }

  private boot(files: PoseFiles, delegate: Delegate | 'auto'): Promise<Delegate> {
    const w = this.parts.makeWorker?.() ?? new Worker(new URL('./pose-worker.ts', import.meta.url), { type: 'module', name: 'pose' });
    this.worker = w;
    return new Promise<Delegate>((resolve, reject) => {
      // Loading may take long on a slow line, but it must keep moving.
      // Counted in seconds that this page had to itself: while it is busy drawing, the worker's answers wait outside.
      let left = QUIET;
      const quiet = setInterval(() => { if (--left <= 0) { clearInterval(quiet); reject(new Error('no answer')); } }, 1000);
      this.giveUp = () => { clearInterval(quiet); reject(new Error('no longer wanted')); };
      w.onerror = (e) => { clearInterval(quiet); reject(new Error(e.message || 'the worker did not load')); };
      w.onmessage = (e: MessageEvent<FromWorker>) => {
        const m = e.data;
        if (m.type === 'progress') { left = m.done < 0.75 ? QUIET : STARTING; if (this.worker === w && this.status.state === 'on') this.say({ progress: m.done }); }
        else if (m.type === 'error') { clearInterval(quiet); reject(new Error(m.message)); }
        else if (m.type === 'ready') { clearInterval(quiet); this.giveUp = null; w.onmessage = this.onWorker; w.onerror = () => this.fallBack('model-failed'); resolve(m.delegate); }
      };
      w.postMessage({ type: 'init', files, delegate } satisfies ToWorker);
    });
  }

  private dropWorker(): void {
    clearTimeout(this.bury);
    if (this.worker) { this.worker.onmessage = this.worker.onerror = null; this.worker.terminate(); }
    this.worker = this.loaded = null; this.busy = false; this.spare = null;
    this.giveUp?.();
    this.giveUp = null;
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Frames

  private schedule(): void {
    const v = this.video;
    if (!v) return;
    if (!this.timed && typeof v.requestVideoFrameCallback === 'function') this.ticket = v.requestVideoFrameCallback(this.onPicture);
    else this.timer = setTimeout(() => this.onPicture(performance.now()), 1000 / this.options.fps);
  }

  private readonly onPicture = (now: number, meta?: VideoFrameCallbackMetadata): void => {
    if (!this.video) return;
    this.schedule();
    if (this.video.readyState < 2) return;
    this.lastPicture = performance.now();
    const taken = meta?.captureTime;
    this.shot = taken !== undefined && taken <= now && taken > now - 400 ? taken : now - CAMERA_LAG;
    // a camera that sends more pictures than were asked for would only heat the room
    if (this.shot - this.lastShot < 800 / this.options.fps) return;
    if (this.status.tracking === 'pose') { this.fresh = true; void this.feed(); } else if (this.status.tracking === 'motion') this.readMotion();
  };

  /** Hands the newest picture to the model. One at a time: while it is thinking, older pictures are simply missed. */
  private async feed(): Promise<void> {
    const v = this.video, w = this.worker, run = this.run;
    if (!v || !w || this.busy || !this.fresh) return;
    this.busy = true; this.fresh = false; this.lastShot = this.shot; this.sentAt = performance.now();
    const t = this.shot, wide = v.videoWidth > 720;
    let bitmap: ImageBitmap | null = null;
    // the model looks at 256 pixels of the player, so a wide picture is sent at half its size
    try { bitmap = await (wide ? createImageBitmap(v, { resizeWidth: 640, resizeHeight: Math.round((640 * v.videoHeight) / v.videoWidth), resizeQuality: 'low' }) : createImageBitmap(v)); } catch { /* the picture went away */ }
    if (!bitmap || run !== this.run || w !== this.worker) { bitmap?.close(); if (w === this.worker) this.busy = false; return; }
    const spare = this.spare ?? undefined;
    this.spare = null;
    w.postMessage({ type: 'frame', bitmap, t, spare } satisfies ToWorker, spare ? [bitmap, spare.buffer] : [bitmap]);
  }

  private readonly onWorker = (e: MessageEvent<FromWorker>): void => {
    const m = e.data;
    if (m.type === 'error') { console.warn('Body tracking stopped:', m.message); if (this.running) this.fallBack('model-failed'); else this.dropWorker(); return; }
    if (m.type !== 'pose') return;
    this.busy = false; this.spare = m.data;
    // a reply to a picture taken before the camera was switched off
    if (!this.running || this.status.tracking !== 'pose') { m.bitmap.close(); return; }
    const now = performance.now(), { world, image } = this, d = m.data, n = d.length / world.length;
    if (m.found) for (let k = 0, o = 0; k < world.length; k++, o += n) {
      const a = world[k], b = image[k];
      a.x = d[o]; a.y = d[o + 1]; a.z = d[o + 2]; b.x = d[o + 3]; b.y = d[o + 4]; b.z = d[o + 5]; a.visibility = b.visibility = d[o + 6];
    }
    const { width, height } = m.bitmap, aspect = width / height, event = this.tracker.update(m.found ? world : null, image, aspect, m.t / 1000);
    this.count(now, m.t);
    if (now - this.lightAt > 400) { this.lightAt = now; this.look(m.bitmap); measureLight(this.grey, this.light); }
    if (this.calibrating) this.holdStill(m.found, aspect, now);
    const state = this.tracker.state;
    this.tell('onPose', state);
    if (event) this.play(event, now);
    this.tell('onFrame', { image: m.bitmap, width, height, landmarks: m.found ? image : null, scale: this.tracker.room.scale, motion: null, state });
    m.bitmap.close();
    this.rate(now, m.found ? state.distance : 0);
    void this.feed();
  };

  /** A small grey copy of a picture, mirrored, so that left and right are the player's own. */
  private look(from: CanvasImageSource): void {
    if (!this.small) {
      const c = document.createElement('canvas');
      c.width = SMALL_W; c.height = SMALL_H;
      this.small = c.getContext('2d', { willReadFrequently: true, alpha: false });
    }
    const g = this.small;
    if (!g) return;
    g.drawImage(from, 0, 0, SMALL_W, SMALL_H);
    toGrey(g.getImageData(0, 0, SMALL_W, SMALL_H).data, SMALL_W, SMALL_H, this.grey, true);
  }

  private readMotion(): void {
    const v = this.video!, now = performance.now(), t = this.shot, mt = this.motion, st = this.tracker.state;
    this.lastShot = t;
    this.look(v);
    measureLight(this.grey, this.light);
    const e = mt.push(this.grey, t / 1000);
    this.count(now, t);
    if (this.calibrating) this.watchRoom(now);
    // Without landmarks only the head is known, and that only against a picture of the empty room.
    st.t = t / 1000; st.ok = false; st.confidence = 0; st.guess = e && e.type !== 'swing' ? e.stroke.kind : null;
    st.phase = mt.swing?.commit ? 'through' : mt.swing ? 'downswing' : 'stance';
    if (mt.head.ok) {
      // the frame is about two and a half metres wide where the player stands
      const k = 0.25;
      st.head[1] += (-(mt.head.x - this.headHome.x) * 2.6 - st.head[1]) * k; st.head[2] += (-(mt.head.y - this.headHome.y) * 2 - st.head[2]) * k;
    }
    this.tell('onPose', st);
    if (e) this.play({ type: e.type, source: 'motion', stroke: e.stroke, confidence: 0.6, contactAt: e.contactAt, batSpeed: 5 + 16 * e.power }, now);
    this.tell('onFrame', { image: v, width: v.videoWidth || 640, height: v.videoHeight || 480, landmarks: null, scale: 0.4, motion: { x: mt.cx, y: mt.cy, energy: mt.energy }, state: st });
    this.rate(now, 0);
  }

  private play(e: StrokeEvent, now: number): void {
    // nobody is batting while they take guard, and the wait for the model is no reason to miss a ball
    if (e.type !== 'commit' || this.calibrating) return;
    const at = now / 1000, ball = this.ballAt === null ? null : this.ballAt / 1000 - at;
    this.tell('onStroke', assistStroke(e.stroke, this.assist), assistLead(e.contactAt - at, ball !== null && ball > -0.35 ? ball : null, this.assist), e);
  }

  private count(now: number, shot: number): void { this.frames++; this.latency += (now - shot - this.latency) * (this.latency ? 0.1 : 1); }

  private rate(now: number, distance: number): void {
    const dt = now - this.qualityAt;
    if (dt < 500) return;
    // the first reading after a pause covers no known time
    if (dt < 2000) this.fps = (this.frames * 1000) / dt;
    this.qualityAt = now; this.frames = 0;
    estimateQuality({ distance, luma: this.light.luma, contrast: this.light.contrast, fps: this.fps, target: this.options.fps, latency: this.latency }, this.quality);
    this.tell('onQuality', this.quality);
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Settings, at any time

  setHand(hand: Hand): void {
    this.options.hand = hand; this.motion.hand = hand;
    if (hand !== this.tracker.hand) { this.tracker.setHand(hand); if (this.calibrating) this.beginCalibration(); }
  }
  /** arcade: aim and timing are drawn to the nearest gap and the ball. authentic: as played. raw: `batPose` drives the blade. */
  setAssist(mode: Assist): void { this.assist = mode; }
  /** 0..1: how small a movement counts as a full swing. */
  setSensitivity(v: number): void {
    const s = Math.min(1, Math.max(0, v));
    this.tracker.sensitivity = s;
    this.motion.scale = 1.5 - s;
  }
  get sensitivity(): number { return this.tracker.sensitivity; }

  /**
   * Tells the session when the ball will reach the batter (performance.now() milliseconds), or null when none is on its
   * way. Optional: it lets a stroke be named in time to be played, and arcade assistance bring the bat to the ball.
   */
  expectBall(at: number | null): void { this.ballAt = at; this.tracker.ballAt = this.motion.ballAt = at === null ? null : at / 1000; }

  /**
   * Seconds from the player's movement to the moment its stroke can be named: the camera, the model, and the tenth of a
   * second after the ball that it takes to be sure. A game that eases its clock by this much as the ball reaches the bat
   * lets a well-timed swing look well timed.
   */
  get delay(): number { return this.latency / 1000 + 0.1; }

  /** The bat as it should be drawn now: the newest frame carried forward to `now`. For raw mode, once per rendered frame. */
  batPose(out: Pose, now = performance.now()): Pose { return this.tracker.batAt(now / 1000, out); }

  // -------------------------------------------------------------------------------------------------------------------
  // Taking guard

  /** Learns the ready stance: the player stands in the outline and holds still for three seconds. Resolves to false if it is broken off. */
  calibrate(): Promise<boolean> {
    if (!this.running) return Promise.resolve(false);
    this.finishCalibration(false);
    return new Promise<boolean>((finish) => {
      this.calibrating = { from: 0, last: 0, learnt: 0, hands: 0, finish };
      this.beginCalibration();
    });
  }
  cancelCalibration(): void { this.finishCalibration(false); }

  private beginCalibration(): void {
    const c = this.calibrating;
    if (!c) return;
    c.from = c.last = performance.now(); c.learnt = 0; c.hands = 0;
    if (this.status.tracking === 'motion' && this.status.progress === null) { this.motion.clearBackground(); this.show('clear', 0, 'Step out of the picture for a moment.'); }
    else this.show('waiting', 0, 'Stand in the outline, side-on, with your hands on the bat.');
  }

  private show(stage: CalibrationStep['stage'], progress: number, message: string, suggestedHand = this.calibration.suggestedHand): void {
    Object.assign(this.calibration, { stage, progress, message, suggestedHand });
    this.tell('onCalibration', this.calibration);
  }

  private finishCalibration(ok: boolean): void {
    const c = this.calibrating;
    this.calibrating = null;
    if (!c) return;
    this.show(ok ? 'done' : 'idle', ok ? 1 : 0, ok ? 'Ready. Play!' : '', null);
    c.finish(ok);
  }

  private holdStill(found: boolean, aspect: number, now: number): void {
    const c = this.calibrating!, step = this.calibration, dt = Math.min(0.2, (now - c.last) / 1000), tr = this.tracker;
    c.last = now;
    if (!found || tr.state.confidence < 0.5) { this.show('waiting', Math.max(0, step.progress - dt), 'Stand in the outline so that all of you can be seen.'); return; }
    if (tr.reading.apart > 0.32) { this.show('waiting', Math.max(0, step.progress - dt), 'Bring your hands together, as if holding a bat.'); return; }
    const guess = guessHand(this.world), away = tr.state.distance;
    c.hands += ((guess === null ? 0 : guess === tr.hand ? 1 : -1) - c.hands) * 0.08;
    const suggest = c.hands < -0.6 ? (tr.hand === 'left' ? 'right' : 'left') : null;
    if (away > 0 && (away < 1.35 || away > 4.4)) { this.show('waiting', Math.max(0, step.progress - dt), away < 2 ? 'Step back a little.' : 'Come a little closer.', suggest); return; }
    if (tr.restlessness > 0.5) { this.show('holding', Math.max(0, step.progress - dt * 1.2), 'Hold still…', suggest); return; }
    const p = Math.min(1, step.progress + dt / HOLD);
    // the first second is for settling down
    if (p > 0.35) { tr.calibrate(this.world, this.image, aspect, c.learnt === 0); c.learnt++; }
    this.show('holding', p, 'Hold your ready stance.', suggest);
    if (p >= 1) this.finishCalibration(true);
  }

  private watchRoom(now: number): void {
    const c = this.calibrating!, step = this.calibration, m = this.motion, dt = Math.min(0.2, (now - c.last) / 1000);
    c.last = now;
    if (this.status.progress !== null) return;
    if (step.stage === 'clear') {
      // the plate is taken once the room has been quiet for a second, or in the end regardless
      c.learnt = m.energy < 0.006 && now - c.from > 1500 ? c.learnt + dt : 0;
      if (c.learnt > 0.3) m.captureBackground(this.grey, m.hasBackground ? 0.2 : 1);
      if (c.learnt > 1.1 || (now - c.from > 9000 && (m.captureBackground(this.grey), true))) { c.learnt = 0; this.show('waiting', 0, 'Now step in and take guard.'); }
      return;
    }
    if (!m.body.ok || m.body.height < 0.3) { this.show('waiting', Math.max(0, step.progress - dt), 'Now step in and take guard.'); return; }
    const p = m.speed > 0.3 && m.energy > 0.006 ? Math.max(0, step.progress - dt * 1.2) : Math.min(1, step.progress + dt / HOLD);
    this.show('holding', p, 'Hold your ready stance.');
    if (p < 1) return;
    m.captureStance();
    this.headHome.x = m.head.x; this.headHome.y = m.head.y;
    this.finishCalibration(true);
  }
}
