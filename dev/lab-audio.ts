// Every sound on a button, and a check that renders them offline through the whole engine and measures what comes out.
// Open /dev/lab-audio.html to listen; add ?check=1 to run the check straight away (its results land on window.audioLab).
import { centroidOf, filter, peakOf, rmsOf } from '../src/core/audio-dsp.ts';
import type { Signal } from '../src/core/audio-dsp.ts';
import { AudioEngine } from '../src/core/audio.ts';
import type { Ambience, Bus, Place } from '../src/core/audio.ts';

const ASSETS = '/audio/', RATE = 48000;
/** The broadcast camera behind the bowler's arm, and somebody standing just behind the stumps. */
const VIEWS = { broadcast: { at: [88, 13, 3], to: [-0.99, -0.13, -0.03] }, stumps: { at: [-5, 1.8, 0.6], to: [1, 0, 0] } } as const;
type View = keyof typeof VIEWS;
const CREASE: Place = [0.6, 0.6, 0.2], STEP: Place = [-4, 0, 1];

type Act = (e: AudioEngine) => void;
/** Seconds each sound of a group is given in the check, where it is heard from, and the sounds. */
interface Group { gap: number; view: View; acts: Record<string, Act> }
const GROUPS: Record<string, Group> = {
  Bat: { gap: 1.8, view: 'broadcast', acts: {
    'middled six': (e) => e.bat(1, 38, CREASE), 'good drive': (e) => e.bat(0.62, 24, CREASE), 'soft block': (e) => e.bat(0.85, 5, CREASE), toe: (e) => e.bat(0.08, 12, CREASE, 'toe'), splice: (e) => e.bat(0.08, 12, CREASE, 'splice'),
    edge: (e) => e.edge(CREASE), 'thick edge': (e) => e.edge(CREASE, 0.7), pad: (e) => e.pad(32, CREASE),
  } },
  Ball: { gap: 2.4, view: 'broadcast', acts: {
    'bounce, pitch': (e) => e.bounce(8, [5, 0, 0]), 'bounce, turf': (e) => e.bounce(5, [40, 0, 12]), stumps: (e) => e.stumps(34), 'stump clack': (e) => e.clack('stump', 0.8), 'bail clack': (e) => e.clack('bail', 0.8), 'keeper take': (e) => e.keeperTake(33), fence: (e) => e.fence(18, [-50, 0.5, 20]), siren: (e) => e.siren(),
  } },
  'Close by': { gap: 1.2, view: 'stumps', acts: {
    'throw in': (e) => e.throwIn([-3, 1.6, 4]), whiz: (e) => e.ballWhiz([-4, 1.7, 1], 38), grass: (e) => e.shoes('grass', STEP), gravel: (e) => e.shoes('gravel', STEP), stone: (e) => e.shoes('stone', STEP), wood: (e) => e.shoes('wood', STEP), pitch: (e) => e.shoes('pitch', STEP), spikes: (e) => e.spikes(STEP),
  } },
  Menu: { gap: 1.2, view: 'broadcast', acts: { move: (e) => e.ui('move'), select: (e) => e.ui('select'), back: (e) => e.ui('back'), confirm: (e) => e.ui('confirm') } },
  Crowd: { gap: 10, view: 'broadcast', acts: {
    'polite applause': (e) => e.applause(0.25), applause: (e) => e.applause(0.6), 'big applause': (e) => e.applause(1), 'cheer, four': (e) => e.cheer(0.6), 'cheer, six': (e) => e.cheer(1), gasp: (e) => e.gasp(), appeal: (e) => e.appeal(), milestone: (e) => e.milestone(),
  } },
};

// Listening

const engine = new AudioEngine({ assets: ASSETS });
const air: Ambience = { timeOfDay: 'golden', nearLake: 0.4, village: 0.3, crowd: 0.8, rain: 0 };
const board = document.getElementById('board')!, report = document.getElementById('report')!;

function add<K extends keyof HTMLElementTagNameMap>(tag: K, text: string, to: HTMLElement): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.textContent = text;
  to.append(el);
  return el;
}
function button(name: string, press: () => void): void { add('button', name, board).addEventListener('click', () => { engine.unlock(); press(); }); }
function slider(name: string, value: number, change: (v: number) => void): void {
  const input = add('input', '', add('label', `${name} `, board));
  Object.assign(input, { type: 'range', min: '0', max: '1', step: '0.01', value: String(value) });
  input.addEventListener('input', () => { engine.unlock(); change(input.valueAsNumber); });
}
const look = (e: AudioEngine, view: View): void => e.setListener(VIEWS[view].at, VIEWS[view].to);

for (const [title, group] of Object.entries(GROUPS)) {
  add('h2', title, board);
  for (const [name, act] of Object.entries(group.acts)) button(name, () => { look(engine, 'stumps'); act(engine); });
}
add('h2', 'Surroundings', board);
for (const view of ['broadcast', 'stumps'] as const) button(`listen from ${view}`, () => look(engine, view));
for (const timeOfDay of ['morning', 'midday', 'golden', 'dusk', 'overcast'] as const) button(timeOfDay, () => engine.setAmbience({ timeOfDay }));
add('br', '', board);
for (const key of ['nearLake', 'village', 'crowd', 'rain'] as const) slider(key, air[key], (v) => engine.setAmbience({ [key]: v }));
slider('excitement', 0.15, (v) => engine.setExcitement(v));
add('h2', 'Volume', board);
for (const bus of ['master', 'sfx', 'crowd', 'ambience', 'ui'] as const) slider(bus, engine.volume(bus), (v) => engine.setVolume(bus, v));
engine.setAmbience(air);
add('br', '', board);
button('Run the check', () => { void check(); });

// Checking

interface Take { left: Signal; right: Signal }
interface Result { name: string; peak: number; loud: number; average: number; long: number; bright: number; ok: boolean }
interface Scene { seconds: number; acts: readonly (readonly [at: number, act: Act])[]; air?: Partial<Ambience>; levels?: Partial<Record<Bus, number>> }

const dB = (v: number): number => 20 * Math.log10(Math.max(v, 1e-9));

/** Plays a scene through the engine into memory, echo and limiter included: what comes out is what a player hears. */
async function render(scene: Scene): Promise<Take> {
  const ctx = new OfflineAudioContext(2, Math.ceil(scene.seconds * RATE), RATE), e = new AudioEngine({ assets: ASSETS, context: ctx });
  for (const [bus, v] of Object.entries(scene.levels ?? {})) e.setVolume(bus as Bus, v);
  e.setAmbience({ crowd: 0, ...scene.air });
  e.unlock();
  await e.ready;
  look(e, 'broadcast');
  // the graph can only be stopped between blocks of 128 samples, and only once at each
  const moments = new Map<number, Act[]>();
  const at = (t: number, act: Act): void => { const block = Math.floor((t * RATE) / 128); moments.set(block, [...(moments.get(block) ?? []), act]); };
  for (const [t, act] of scene.acts) at(t, act);
  for (let t = 0; t < scene.seconds; t += 0.5) at(t, () => e.extendAmbience(1.5));
  for (const [block, acts] of moments) {
    if (block === 0) for (const act of acts) act(e);
    else void ctx.suspend((block * 128) / RATE).then(() => { for (const act of acts) act(e); void ctx.resume(); });
  }
  const out = await ctx.startRendering();
  e.dispose();
  return { left: out.getChannelData(0), right: out.getChannelData(1) };
}

/** How loud it is at its loudest, weighted as the ear weights quiet sounds (the A curve) over an eighth of a second, about as fast as it adds them up. */
function loudest({ left, right }: Take): number {
  const step = 0.125 * RATE, power = new Float64Array(Math.ceil((left.length / step) * 4) + 4);
  for (const side of [left, right]) {
    const x = filter(filter(side.slice(), RATE, 'high', 282, 0.333), RATE, 'low', 12194, 0.5);
    for (let i = 0; i < x.length; i++) { const b = Math.floor((i * 4) / step); for (let k = 0; k < 4; k++) power[b + k] += (1.58 * x[i] * x[i]) / step; }
  }
  return power.reduce((m, p) => Math.max(m, p), 0);
}

function measure(name: string, take: Take, brief: boolean): Result {
  const { left, right } = take, peak = Math.max(peakOf(left), peakOf(right)), mono = left.map((v, i) => (v + right[i]) / 2);
  let last = 0;
  for (let i = 0; i < mono.length; i++) if (Math.abs(mono[i]) > peak * 0.01) last = i;
  const [bottom, top] = BOUNDS[name] ?? [-70, -20], loud = 10 * Math.log10(loudest(take) + 1e-12);
  return { name, peak: dB(peak), loud, average: dB(rmsOf(mono)), long: last / RATE, bright: centroidOf(brief ? mono.slice(0, RATE * 0.12) : mono, RATE), ok: mono.every(Number.isFinite) && loud >= bottom && loud <= top };
}

/** What each may measure, softest and loudest. The bat comes first, then what people do about it, then everything else. */
const BOUNDS: Record<string, readonly [bottom: number, top: number]> = {
  'middled six': [-25, -18], 'good drive': [-27, -20], 'soft block': [-35, -27], toe: [-37, -29], splice: [-38, -30], edge: [-39, -31], 'thick edge': [-36, -28], pad: [-32, -25], 'bounce, pitch': [-38, -30], 'bounce, turf': [-44, -35],
  stumps: [-24, -17], 'stump clack': [-33, -25], 'bail clack': [-40, -32], 'keeper take': [-33, -26], fence: [-38, -29], siren: [-32, -24], 'throw in': [-42, -33], whiz: [-41, -32], spikes: [-46, -37],
  grass: [-50, -41], gravel: [-50, -41], stone: [-50, -41], wood: [-50, -41], pitch: [-50, -41], move: [-46, -38], select: [-40, -32], back: [-40, -32], confirm: [-38, -30],
  'polite applause': [-41, -33], applause: [-38, -30], 'big applause': [-33, -26], 'cheer, four': [-34, -26], 'cheer, six': [-30, -24], gasp: [-34, -26], appeal: [-34, -26], milestone: [-31, -25],
  'sleepy crowd': [-46, -36], 'tense crowd': [-38, -30], 'small crowd': [-54, -43], morning: [-46, -35], dusk: [-45, -35], 'lake shore': [-42, -33], rain: [-40, -32], village: [-42, -32], storm: [-20, -8],
};

async function check(): Promise<void> {
  report.textContent = 'Rendering...';
  const results: Result[] = [], failures: string[] = [], kept: Record<string, Take> = {};
  /** Renders a row of things one after another and cuts the result up again. `settle` seconds at the start of each are not looked at. */
  const row = async (items: readonly (readonly [name: string, gap: number, act: Act])[], settle: number, brief: boolean, scene: Omit<Scene, 'seconds' | 'acts'>): Promise<void> => {
    let t = 0.1;
    const acts = items.map(([, gap, act]) => { const at = t; t += gap; return [at, act] as const; });
    const all = await render({ ...scene, seconds: t, acts });
    items.forEach(([name, gap], i) => {
      const from = Math.floor(((acts[i][0] + settle) * RATE) / 128) * 128, to = Math.round((acts[i][0] + gap - 0.02) * RATE);
      kept[name] = { left: all.left.slice(from, to), right: all.right.slice(from, to) };
      results.push(measure(name, kept[name], brief));
    });
  };
  const acts = (g: Group) => Object.entries(g.acts).map(([name, act]) => [name, g.gap, (e: AudioEngine) => { look(e, g.view); act(e); }] as const);
  const { Crowd, ...rest } = GROUPS;
  await row(Object.values(rest).flatMap(acts), 0, true, { levels: { ambience: 0, crowd: 0 } });
  await row(acts(Crowd), 0, false, { air: { crowd: 1 }, levels: { ambience: 0 } });
  await row([
    ['sleepy crowd', 14, (e) => { e.setAmbience({ crowd: 1 }); e.setExcitement(0.1); }], ['tense crowd', 14, (e) => e.setExcitement(0.9)], ['small crowd', 14, (e) => { e.setAmbience({ crowd: 0.2 }); e.setExcitement(0.1); }],
  ], 4, false, { levels: { ambience: 0 } });
  await row([
    ['morning', 16, (e) => e.setAmbience({ timeOfDay: 'morning' })], ['dusk', 20, (e) => e.setAmbience({ timeOfDay: 'dusk' })], ['lake shore', 12, (e) => e.setAmbience({ timeOfDay: 'midday', nearLake: 1 })],
    ['rain', 12, (e) => e.setAmbience({ timeOfDay: 'overcast', nearLake: 0, rain: 1 })], ['village', 60, (e) => e.setAmbience({ timeOfDay: 'midday', rain: 0, village: 1 })],
  ], 4, false, {});
  // everything at once, over and over, with every volume at the top: nothing may clip and nothing may run away
  const storm = await render({ seconds: 6, air: { crowd: 1, rain: 1, nearLake: 1 }, levels: { master: 1, sfx: 1, crowd: 1, ambience: 1, ui: 1 }, acts: Array.from({ length: 45 }, (_, i) => [0.1 + i * 0.11, (e: AudioEngine) => { look(e, 'stumps'); e.bat(1, 40, CREASE); e.stumps(40); e.cheer(1); e.milestone(); }] as const) });
  kept.storm = storm;
  results.push(measure('storm', storm, false));

  const by = Object.fromEntries(results.map((r) => [r.name, r])), six = by['middled six'];
  const expect = (what: string, holds: boolean): void => { if (!holds) failures.push(`not so: ${what}`); };
  expect('an edge is much brighter than the middle', by.edge.bright > six.bright * 2);
  expect('the toe is duller than the middle', by.toe.bright < six.bright * 0.75);
  expect('a pad is duller than the middle', by.pad.bright < six.bright * 0.75);
  expect('the better it is hit, the louder', six.loud > by['good drive'].loud && by['good drive'].loud > by.toe.loud);
  for (const n of [...Object.keys(Crowd.acts), 'tense crowd']) expect(`${n} is softer than a middled six`, by[n].loud < six.loud - 2 && by[n].peak < six.peak - 2);
  expect('a tense crowd is louder than a sleepy one', by['tense crowd'].average > by['sleepy crowd'].average + 4);
  expect('nothing ever clips', by.storm.peak < -0.2);
  expect('a small crowd is softer than a big one', by['small crowd'].average < by['sleepy crowd'].average - 4);
  for (const r of results) if (!r.ok) failures.push(`${r.name} is out of bounds at ${r.loud.toFixed(1)} dB`);
  show(results, failures, kept);
  Object.assign(window, { audioLab: { results, failures, kept, rate: RATE } });
}

function show(results: readonly Result[], failures: readonly string[], kept: Record<string, Take>): void {
  report.textContent = '';
  add('p', failures.length ? failures.join('; ') : 'All within bounds.', report).className = failures.length ? 'bad' : 'good';
  const table = add('table', '', report), head = add('tr', '', table);
  for (const h of ['sound', 'peak dBFS', 'loudest dB', 'average dBFS', 'lasts s', 'brightness Hz', '']) add('th', h, head);
  for (const r of results) {
    const row = add('tr', '', table), x = kept[r.name].left, step = x.length / 300, top = Math.max(1e-6, peakOf(x));
    row.className = r.ok ? '' : 'bad';
    for (const v of [r.name, r.peak.toFixed(1), r.loud.toFixed(1), r.average.toFixed(1), r.long.toFixed(2), r.bright.toFixed(0)]) add('td', v, row);
    const canvas = add('canvas', '', add('td', '', row)), g = canvas.getContext('2d')!;
    canvas.width = 300;
    canvas.height = 26;
    g.fillStyle = '#7fc1d6';
    for (let c = 0; c < 300; c++) {
      let low = 0, high = 0;
      for (let i = Math.floor(c * step); i < (c + 1) * step && i < x.length; i++) { low = Math.min(low, x[i]); high = Math.max(high, x[i]); }
      g.fillRect(c, 13 - (high / top) * 12, 1, Math.max(1, ((high - low) / top) * 12));
    }
  }
}

if (new URLSearchParams(location.search).has('check')) void check();
