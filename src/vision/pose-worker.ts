// The pose model on its own thread. Frames come in as transferred bitmaps, landmarks go back as one flat array, and the
// bitmap goes back with them so that the preview can draw the skeleton on the very picture it was found in. Nothing is
// kept: when the reply has left, this thread holds no image.
//
// The runtime is loaded from files beside the game rather than bundled, because it is large, optional, and only wanted
// by players who switch the camera on.

export type Delegate = 'cpu' | 'gpu';

/** Where the runtime and the model are. All addresses are absolute: a worker resolves nothing against the page. */
export interface PoseFiles {
  source: 'local' | 'cdn';
  bundle: string; loader: string; wasm: string; model: string;
  /** SHA-256 as lower-case hex, given for each file that comes from another server: it is not used unless it matches. */
  hashes: { bundle?: string; loader?: string; wasm?: string; model?: string };
}

export type ToWorker =
  | { type: 'init'; files: PoseFiles; delegate: Delegate | 'auto' }
  | { type: 'frame'; bitmap: ImageBitmap; /** ms */ t: number; /** an earlier reply's array, to be used again */ spare?: Float32Array };
export type FromWorker =
  | { type: 'progress'; /** 0..1 */ done: number }
  | { type: 'ready'; delegate: Delegate }
  | { type: 'error'; message: string }
  | { type: 'pose'; t: number; ms: number; found: boolean; data: Float32Array; bitmap: ImageBitmap };

/** Numbers per landmark in a reply: world x y z, image x y z, visibility. */
export const STRIDE = 7;
const COUNT = 33;

interface Point { x: number; y: number; z: number; visibility: number }
interface Landmarker { detectForVideo(image: ImageBitmap, t: number): { landmarks: Point[][]; worldLandmarks: Point[][]; close?(): void }; close(): void }
interface VisionModule {
  PoseLandmarker: { createFromOptions(files: { wasmLoaderPath: string; wasmBinaryPath: string }, options: object): Promise<Landmarker> };
}
interface Scope {
  ModuleFactory?: unknown;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
}
const scope = self as unknown as Scope;

let landmarker: Landmarker | null = null;
let stamp = 0;

/** Reads a file with progress, and refuses it when it is not the one that was asked for. */
async function read(url: string, sha: string | undefined, onBytes: (n: number, total: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`${url} answered ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0, parts: Uint8Array[] = [], reader = res.body.getReader();
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); size += value.length;
    onBytes(size, total);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  if (sha) {
    const got = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', out)), (b) => b.toString(16).padStart(2, '0')).join('');
    if (got !== sha) throw new Error(`${url} is not the expected file`);
  }
  return out;
}

async function init(files: PoseFiles, delegate: Delegate | 'auto'): Promise<void> {
  const tell = (done: number): void => scope.postMessage({ type: 'progress', done });
  const h = files.hashes, blobs: string[] = [];
  // A file from elsewhere is checked first and then run from memory, so what runs is what was checked.
  const checked = async (url: string, sha: string | undefined, type: string, onBytes: (n: number, total: number) => void = () => undefined): Promise<string> => {
    if (!sha) return url;
    const u = URL.createObjectURL(new Blob([await read(url, sha, onBytes)], { type }));
    blobs.push(u);
    return u;
  };
  try {
    tell(0.02);
    const bundle = await checked(files.bundle, h.bundle, 'text/javascript');
    const loader = await checked(files.loader, h.loader, 'text/javascript');
    const vision = (await import(/* @vite-ignore */ bundle)) as VisionModule;
    const glue = (await import(/* @vite-ignore */ loader)) as { default: unknown };
    tell(0.1);
    // eleven megabytes, minutes on a slow line: every piece that arrives is a sign of life
    const wasm = await checked(files.wasm, h.wasm, 'application/wasm', (n) => tell(0.1 + 0.2 * Math.min(1, n / 11.2e6)));
    tell(0.3);
    const model = await read(files.model, h.model, (n, total) => tell(0.3 + 0.4 * Math.min(1, n / (total || 9e6))));
    tell(0.75);
    const make = async (d: Delegate): Promise<Landmarker> => {
      // The runtime looks for its loader in this global and clears it after each use. Its own way of fetching the loader
      // is importScripts, which module workers do not have.
      scope.ModuleFactory = glue.default;
      return vision.PoseLandmarker.createFromOptions({ wasmLoaderPath: '', wasmBinaryPath: wasm }, {
        baseOptions: { modelAssetBuffer: model.slice(), delegate: d === 'gpu' ? 'GPU' : 'CPU' }, runningMode: 'VIDEO', numPoses: 1,
        minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
      });
    };
    // The processor comes first: the graphics card has a stadium to draw, and the small model needs little.
    const order: Delegate[] = delegate === 'gpu' ? ['gpu', 'cpu'] : delegate === 'cpu' ? ['cpu'] : ['cpu', 'gpu'];
    let used: Delegate | null = null, failure: unknown = null;
    for (const d of order) {
      try {
        landmarker = await make(d);
        // The first picture is slow, so it is a blank one, and a graphics card that cannot do the job says so here.
        const blank = await createImageBitmap(new ImageData(64, 64));
        landmarker.detectForVideo(blank, ++stamp);
        blank.close();
        used = d;
        break;
      } catch (e) { failure = e; landmarker?.close(); landmarker = null; }
    }
    if (!used) throw failure;
    tell(1);
    scope.postMessage({ type: 'ready', delegate: used });
  } finally { for (const u of blobs) URL.revokeObjectURL(u); }
}

function look(bitmap: ImageBitmap, t: number, spare?: Float32Array): void {
  const from = performance.now(), data = spare && spare.length === COUNT * STRIDE ? spare : new Float32Array(COUNT * STRIDE);
  let found = false;
  try {
    // the model insists on time that only moves forward, in whole milliseconds
    stamp = Math.max(stamp + 1, Math.round(t));
    const r = landmarker!.detectForVideo(bitmap, stamp), w = r.worldLandmarks[0], i = r.landmarks[0];
    if (w && i && w.length >= COUNT) {
      found = true;
      for (let k = 0, o = 0; k < COUNT; k++, o += STRIDE) {
        const a = w[k], b = i[k];
        data[o] = a.x; data[o + 1] = a.y; data[o + 2] = a.z; data[o + 3] = b.x; data[o + 4] = b.y; data[o + 5] = b.z; data[o + 6] = b.visibility;
      }
    }
    r.close?.();
  } catch (e) {
    bitmap.close();
    scope.postMessage({ type: 'error', message: String((e as Error)?.message ?? e) });
    return;
  }
  scope.postMessage({ type: 'pose', t, ms: performance.now() - from, found, data, bitmap }, [data.buffer, bitmap]);
}

scope.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'init') init(m.files, m.delegate).catch((err: unknown) => scope.postMessage({ type: 'error', message: String((err as Error)?.message ?? err) }));
  else if (landmarker) look(m.bitmap, m.t, m.spare);
  else m.bitmap.close();
};
