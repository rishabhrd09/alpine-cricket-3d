// Writes the in-game film to a video file, frame by frame, with its own sound. No screen is recorded: every picture is
// drawn in full, however long it takes, so this works without a graphics card and at any size.
//
//   npm run build:web && node scripts/film.mjs
//   node scripts/film.mjs [--size=1920x1080] [--quality=high] [--fps=24] [--pages=3] [--shots=0,3,7|none] [--out=artifacts/alpine-cricket.mp4] [--keep] [--url=http://localhost:5173]
//
// Shots are shared out between browser pages. Pictures already in artifacts/film/ are not drawn again with --keep.
// Needs ffmpeg, and Playwright with Chromium: `npm install --no-save playwright && npx playwright install chromium`.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { browser, serve } from './site.mjs';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v ?? 'yes']; }));
const root = resolve(import.meta.dirname, '..'), out = resolve(root, arg.out ?? 'artifacts/alpine-cricket.mp4'), frames = join(root, 'artifacts/film'), fps = Number(arg.fps ?? 24);
const [W, H] = (arg.size ?? '1920x1080').split('x').map(Number), pages = Number(arg.pages ?? 3);

if (!arg.keep) await rm(frames, { recursive: true, force: true });
await mkdir(frames, { recursive: true });
const server = arg.url ? null : await serve(join(root, 'dist-web')), url = arg.url ?? `http://127.0.0.1:${server.address().port}`;
const chromes = [], wrong = [];

async function open() {
  // one browser each: pages of one browser wait for each other to draw
  const chrome = await browser(); chromes.push(chrome);
  const pg = await chrome.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  pg.setDefaultTimeout(600000);
  pg.on('pageerror', (e) => wrong.push(String(e.stack ?? e)));
  await pg.goto(`${url}/index.html?qa&still&tod=morning&q=${arg.quality ?? 'high'}`);
  await pg.waitForFunction('window.alpine?.ready === true || document.querySelector(".loading.failed")', null, { polling: 300 });
  const n = await pg.evaluate(async () => { document.querySelector('.loading')?.remove(); const g = alpine.game; g.fixedSeed = true; g.drawing = false; await g.playFilm(); return g.film.shots.map((s) => s.s); });
  return { pg, lengths: n };
}

/** Runs the whole film without drawing, notes every call to the sound engine, and plays those into memory. */
const sound = (pg, fps) => pg.evaluate(async (fps) => {
  const g = alpine.game, f = g.film, real = g.sound.audio, calls = []; let t = 0;
  g.sound.audio = new Proxy(real, { get: (o, k) => (typeof o[k] === 'function' ? (...a) => { calls.push([t, k, a.map((x) => (x?.isVector3 ? x.toArray() : structuredClone(x)))]); } : o[k]) });
  g.drawing = false; f.start(0);
  const last = f.shots.length - 1;
  while (f.i < last || f.t + 1.5 / fps < f.shots[last].s) { alpine.loop.advance(1 / fps, 1 / fps); t += 1 / fps; }
  g.sound.audio = real;
  const rate = 48000, ctx = new OfflineAudioContext(2, Math.ceil(t * rate), rate), e = new real.constructor({ context: ctx, quality: 'high' }), at = new Map();
  e.unlock(); await e.ready;
  const when = (s, run) => { const b = Math.floor((s * rate) / 128); at.set(b, [...(at.get(b) ?? []), run]); };
  for (const [s, k, a] of calls) when(s, () => e[k](...a));
  for (let s = 0; s < t; s += 0.5) when(s, () => e.extendAmbience(1.5));
  for (const [b, runs] of at) { const go = () => runs.forEach((r) => r()); if (b === 0) go(); else if ((b * 128) / rate < t) void ctx.suspend((b * 128) / rate).then(() => { go(); void ctx.resume(); }); }
  const done = await ctx.startRendering(), n = done.length, wav = new DataView(new ArrayBuffer(44 + n * 4)), text = (o, s) => [...s].forEach((c, i) => wav.setUint8(o + i, c.charCodeAt(0)));
  text(0, 'RIFF'); wav.setUint32(4, 36 + n * 4, true); text(8, 'WAVEfmt '); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 2, true); wav.setUint32(24, rate, true); wav.setUint32(28, rate * 4, true); wav.setUint16(32, 4, true); wav.setUint16(34, 16, true); text(36, 'data'); wav.setUint32(40, n * 4, true);
  const l = done.getChannelData(0), r = done.getChannelData(1), fade = rate * 1.2;
  for (let i = 0; i < n; i++) { const k = Math.min(1, i / fade, (n - i) / fade) * 32767; wav.setInt16(44 + i * 4, Math.max(-1, Math.min(1, l[i])) * k, true); wav.setInt16(46 + i * 4, Math.max(-1, Math.min(1, r[i])) * k, true); }
  const b = new Uint8Array(wav.buffer); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
  return btoa(s);
}, fps);

const name = (i, n) => join(frames, `${String(i).padStart(2, '0')}-${String(n).padStart(4, '0')}.jpg`);
const first = await open(), count = first.lengths.map((s) => Math.round(s * fps)), wanted = arg.shots && arg.shots !== 'none' ? arg.shots.split(',').map(Number) : count.map((_, i) => i);
if (!arg.silent && !(arg.keep && existsSync(join(frames, 'sound.wav')))) { await writeFile(join(frames, 'sound.wav'), Buffer.from(await sound(first.pg, fps), 'base64')); console.log('sound written'); if (arg.shots === 'none') { await Promise.all(chromes.map((c) => c.close())); server?.close(); process.exit(0); } }

const queue = [...wanted].sort((a, b) => count[b] - count[a]), total = queue.reduce((n, i) => n + count[i], 0), began = Date.now(); let drawn = 0;
await Promise.all(Array.from({ length: Math.min(pages, queue.length) }, async (_, k) => {
  const pg = k ? (await open()).pg : first.pg;
  for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
    const have = Array.from({ length: count[i] }, (_, n) => !!arg.keep && existsSync(name(i, n)));
    if (have.every(Boolean)) { drawn += count[i]; continue; }
    // the first step only sets the shot up
    await pg.evaluate((i) => { const g = alpine.game; g.drawing = false; g.film.start(i); }, i);
    for (let n = 0; n < count[i]; n++) {
      // focus and exposure ease from picture to picture, so two seconds of them are drawn again before a missing one
      const draw = have.slice(n, n + 2 * fps + 1).includes(false);
      await pg.evaluate(([dt, draw]) => { alpine.game.drawing = draw; if (alpine.game.film.t + dt < alpine.game.film.shot.s - 1e-6) alpine.loop.advance(dt, dt); }, [1 / fps, draw]);
      if (!have[n]) await pg.screenshot({ path: name(i, n), type: 'jpeg', quality: 96 });
      if (++drawn % 24 === 0) console.log(`${drawn} of ${total} pictures, ${((Date.now() - began) / 1000 / drawn).toFixed(2)} s each`);
    }
  }
}));
await Promise.all(chromes.map((c) => c.close())); server?.close();
if (wrong.length) { console.error(wrong.join('\n')); process.exit(1); }

const list = wanted.sort((a, b) => a - b).flatMap((i) => Array.from({ length: count[i] }, (_, n) => `file '${name(i, n)}'\nduration ${1 / fps}`)).join('\n');
await writeFile(join(frames, 'list.txt'), list);
const all = wanted.length === count.length && !arg.silent;
const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(frames, 'list.txt'), ...(all ? ['-i', join(frames, 'sound.wav')] : []), '-r', String(fps), '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', ...(all ? ['-af', 'volume=9dB,alimiter=limit=0.84:attack=2:release=80:level=false', '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', '-shortest'] : []), out], { stdio: 'inherit' });
if (r.status) process.exit(r.status ?? 1);
console.log(`${out}: ${total} pictures, ${(total / fps).toFixed(1)} s`);
