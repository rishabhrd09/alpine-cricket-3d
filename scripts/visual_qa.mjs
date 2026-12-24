// Plays the built game in a real browser, takes the pictures people look at, and fails on anything wrong.
//
//   npm run build:web && npm run visual:qa
//   node scripts/visual_qa.mjs [--quality=medium] [--size=1600x900] [--only=hero,helmet] [--url=http://localhost:5173] [--pages=1] [--half=2] [--scale=1]
//
// It serves dist-web/ itself and writes artifacts/*.png and artifacts/report.json. It fails when the page logs an error
// or a warning, when a shader does not compile, when a step of play does not happen, or when a picture comes out blank.
// Needs Playwright with Chromium: `npm install --no-save playwright && npx playwright install chromium`.
import { mkdir, writeFile } from 'node:fs/promises';
import { totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { browser as launch, serve } from './site.mjs';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const root = resolve(import.meta.dirname, '..'), site = join(root, 'dist-web'), out = join(root, arg.dir ?? 'artifacts');
const [W, H] = (arg.size ?? '1600x900').split('x').map(Number), quality = arg.quality ?? 'medium', only = arg.only?.split(',');
/** what a machine without a graphics card, and the pose model, say in passing; none of it is about the game */
const HARMLESS = [/GPU stall due to ReadPixels/, /OpenGL error checking is disabled/, /XNNPACK delegate/, /Feedback manager requires/, /inference_feedback_manager/, /gl_context/, /Automatic fallback to software WebGL/, /AudioContext was not allowed/];

// ---- what is played and photographed -------------------------------------------------------------------------------------

const settings = (more) => ({ format: 't20', teams: ['kea', 'falcons'], first: 0, pitch: 'true', tod: 'midday', seed: 8, ...more });
/** Runs in the page: starts a match and brings it to a phase, without painting. */
const start = (pg, part, more, until) => pg.evaluate(async ([part, s, until]) => {
  const g = alpine.game; g.drawing = false; g.card.close(); g.menus.close(); await g.start({ part, settings: s });
  for (let i = 0; i < 4000 && g.m.phase !== until; i++) alpine.loop.advance(1 / 30, 1 / 30);
  return g.m.phase;
}, [part, settings(more), until]);
const wait = (pg, s) => pg.evaluate((s) => { alpine.game.drawing = false; alpine.loop.advance(s, 1 / 60); }, s);
const must = (ok, what) => { if (!ok) throw new Error(what); };

/** Faces balls until `wanted` comes off the bat, with real key presses, and stops `after` seconds later. */
async function bat(pg, { aim, wanted, after, balls = 24 }) {
  for (let n = 0; n < balls; n++) {
    const facing = await pg.evaluate((aim) => {
      const g = alpine.game, m = g.m; g.drawing = false;
      for (let i = 0; i < 4000 && m.phase !== 'flight'; i++) alpine.loop.advance(1 / 30, 1 / 30);
      for (let i = 0; i < 900 && m.phase === 'flight' && m.path.timeAtX(1.5) - m.now > 0.21; i++) { g.controls.aim = aim; g.controls.source = 'keys'; alpine.loop.advance(1 / 120, 1 / 120); }
      return m.phase === 'flight';
    }, aim);
    must(facing, 'no ball was bowled');
    await pg.keyboard.press('KeyJ');
    const shot = await pg.evaluate(() => { const g = alpine.game, m = g.m; for (let i = 0; i < 200 && m.phase === 'flight'; i++) alpine.loop.advance(1 / 120, 1 / 120); return m.last?.shot?.name ?? ''; });
    if (wanted.test(shot)) { await wait(pg, after); return shot; }
    await pg.evaluate(() => { const m = alpine.game.m; for (let i = 0; i < 4000 && (m.phase === 'play' || m.phase === 'flight'); i++) alpine.loop.advance(1 / 30, 1 / 30); });
  }
  throw new Error(`no ${wanted} in ${balls} balls`);
}

/** Leaves everything alone until a leg-before decision can be sent upstairs. */
async function review(pg) {
  // the first of these takes half a minute of play; the others are there for when the balance of the game has moved
  for (const seed of [17, 16, 9, 11, 12]) {
    await start(pg, 'both', { seed, tod: 'golden' }, 'flight');
    const kind = await pg.evaluate(() => { const g = alpine.game; g.drawing = false; for (let i = 0; i < 9000 && g.mode === 'match' && !(g.m.offer && g.m.appeal?.kind === 'lbw'); i++) alpine.loop.advance(1 / 30, 1 / 30); if (g.m.offer) g.m.requestReview(); return g.m.review?.kind; });
    if (kind === 'lbw') return;
  }
  throw new Error('nobody was hit on the pads');
}

const SCENES = [
  { page: 0, id: 'menu', about: 'Main menu over the ground', run: async (pg) => { await pg.evaluate(() => { alpine.game.drone.only = 0; }); await wait(pg, 6); } },
  { page: 0, id: 'hero', about: 'Hero aerial: ground, lake, cottages and peaks', bare: true, run: async (pg) => { await pg.evaluate(() => { alpine.game.menus.close(); alpine.game.drone.only = 0; }); await wait(pg, 3); } },
  { page: 0, id: 'lake', about: 'Free roam: the jetty and the lake', run: async (pg) => { await walk(pg, [-31, 104, -15, 112]); } },
  { page: 0, id: 'village', about: 'Free roam: the village', run: async (pg) => { await walk(pg, [60, 92, 110, 70]); } },
  { page: 0, id: 'dusk', about: 'Floodlit dusk, from behind the batter', run: async (pg) => { must((await start(pg, 'bat', { tod: 'dusk', seed: 7 }, 'flight')) === 'flight', 'no ball at dusk'); await wait(pg, 0.12); } },
  { page: 0, id: 'rain', about: 'Drizzle under the floodlights, broadcast camera', run: async (pg) => { await start(pg, 'watch', { tod: 'dusk', sky: 'drizzle', seed: 22 }, 'flight'); await pg.keyboard.press('Digit1'); await wait(pg, 0.3); } },
  { page: 0, id: 'snow', about: 'Light snow, from behind the batter', run: async (pg) => { await start(pg, 'bat', { tod: 'midday', sky: 'snow', seed: 21 }, 'flight'); await wait(pg, 0.15); } },
  { page: 0, id: 'review', about: 'Decision review with ball tracking', run: async (pg) => { await review(pg); await wait(pg, 7.9); must((await pg.evaluate(() => alpine.game.m.review?.stage)) === 'track', 'ball tracking is not on screen'); } },
  { page: 0, id: 'wheel', about: 'Wagon wheel and charts', run: async (pg) => {
    await start(pg, 'watch', { tod: 'golden', seed: 12 }, 'setup');
    await pg.evaluate(async () => { const g = alpine.game; await g.simulate(60); alpine.loop.advance(0.5, 1 / 30); g.openCard('card'); });
    must(await pg.evaluate(() => [...document.querySelectorAll('.scorecard table')].filter((t) => t.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && t.rows.length > 1).length === 2), 'batting and bowling are not both on the card');
    await pg.evaluate(() => { alpine.game.openCard('wheel'); });
  } },
  { page: 1, id: 'film', about: 'The film: the batter waits', run: async (pg) => { await pg.evaluate(async () => { const g = alpine.game; g.drawing = false; await g.playFilm(); g.film.start(g.film.shots.findIndex((s) => s.id === 'eyes')); alpine.loop.advance(1.2, 1 / 30); }); }, after: async (pg) => { await pg.keyboard.press('Escape'); await pg.waitForFunction(() => alpine.game.menus.screen === 'home', null, { timeout: 60000, polling: 200 }); } },
  { page: 1, id: 'cover-drive', about: 'Broadcast camera: cover drive', run: async (pg) => { await start(pg, 'bat', { format: 't5', seed: 7 }, 'setup'); await pg.keyboard.press('Digit1'); return bat(pg, { aim: 40, wanted: /cover drive/i, after: 0.16 }); } },
  { page: 1, id: 'replay', about: 'Replay of a boundary', run: async (pg) => { const on = await pg.evaluate(() => { const g = alpine.game; g.drawing = false; for (let i = 0; i < 6000 && !g.director.onAir.replay; i++) alpine.loop.advance(1 / 30, 1 / 30); alpine.loop.advance(1.5, 1 / 60); return g.director.onAir.replay; }); must(on, 'no replay came'); } },
  { page: 1, id: 'helmet', about: 'Through the grille, with the webcam panel calibrating', run: async (pg) => {
    await start(pg, 'bat', { format: 't5', seed: 9 }, 'runup'); await pg.keyboard.press('Digit3'); await pg.keyboard.press('KeyC');
    // the badge and the readings, not the button: a camera that is really sending pictures
    const running = () => pg.waitForFunction(() => /Turn camera off/.test(document.getElementById('ui').textContent) && /\d+ ms/.test(document.querySelector('.acv-pills')?.textContent ?? ''), null, { timeout: 60000, polling: 250 });
    await running(); await wait(pg, 0.3);
    if (!(await pg.evaluate(() => /Turn camera off/.test(document.getElementById('ui').textContent)))) { await pg.keyboard.press('KeyC'); await running(); }
  }, after: async (pg) => {
    must(await pg.evaluate(() => /Turn camera off/.test(document.getElementById('ui').textContent)), 'the camera was lost while the picture was taken');
    await pg.keyboard.press('KeyC'); await pg.waitForFunction(() => /Turn camera on/.test(document.getElementById('ui').textContent), null, { polling: 100 });
  } },
  { page: 1, id: 'bowling', about: 'Bowling: target, seam, effort and field', run: async (pg) => { await start(pg, 'bowl', { format: 't5', first: 1, seed: 8 }, 'setup'); await pg.evaluate(() => { const g = alpine.game; if (g.hud.picking) g.hud.pickBest(); }); await wait(pg, 5); await pg.keyboard.press('Digit2'); await wait(pg, 0.2); } },
  { page: 1, id: 'field', about: 'Field editor', run: async (pg) => { await pg.keyboard.press('KeyF'); await wait(pg, 0.1); must(await pg.evaluate(() => alpine.game.editor.shown), 'the field editor did not open'); }, after: async (pg) => { await pg.keyboard.press('Escape'); } },
  { page: 1, id: 'challenge', about: 'The Test challenge: two nations and the moments to play', run: async (pg) => { await pg.evaluate(async () => { const g = alpine.game; g.card.close(); g.menus.landing = null; g.menus.open('challenge'); }); must(await pg.evaluate(() => document.querySelectorAll('.moments button').length >= 12), 'too few challenges'); }, after: async (pg) => { await pg.evaluate(() => alpine.game.menus.close()); } },
  { page: 1, id: 'cordon', about: 'Whites and a red ball: bowling to slips and a gully', run: async (pg) => { await challenge(pg, 'bumrah-hour', 'setup'); await wait(pg, 7); must(await pg.evaluate(() => alpine.game.m.match.format.ball === 'red'), 'the ball is not red'); } },
  { page: 1, id: 'whites', about: 'A Test batter in whites as the red ball comes', run: async (pg) => { await challenge(pg, 'kohli-pant', 'flight'); await pg.keyboard.press('Digit1'); await wait(pg, 0.3); } },
];
/** One of the moments of the Test challenge, India against Australia. */
async function challenge(pg, id, until) {
  must((await pg.evaluate(async ([id, until]) => {
    const g = alpine.game; g.drawing = false; g.card.close(); g.menus.close(); g.menus.challenge.choose(id); const plan = g.menus.challenge.plan(); await g.start({ ...plan, settings: { ...plan.settings, seed: 5 } });
    if (g.hud.picking) g.hud.pickBest();
    for (let i = 0; i < 4000 && g.m.phase !== until; i++) alpine.loop.advance(1 / 30, 1 / 30);
    return g.m.settings.scenario === id && g.m.phase === until;
  }, [id, until])), `the challenge ${id} did not get to ${until}`);
}
/** Puts the walker down looking at a point, and walks a step with the key a player would press. */
async function walk(pg, at) {
  await pg.evaluate(async (at) => { const g = alpine.game; g.drawing = false; g.menus.close(); await g.enterRoam(); g.roam.enter(...at); alpine.loop.advance(0.6, 1 / 30); }, at);
  const before = await pg.evaluate(() => [alpine.engine.camera.position.x, alpine.engine.camera.position.z]);
  await pg.keyboard.down('KeyW'); await wait(pg, 1); await pg.keyboard.up('KeyW'); await wait(pg, 0.3);
  const now = await pg.evaluate(() => [alpine.engine.camera.position.x, alpine.engine.camera.position.z]);
  must(Math.hypot(now[0] - before[0], now[1] - before[1]) > 0.4, 'W did not walk');
}

// ---- the round -------------------------------------------------------------------------------------------------------------

await mkdir(out, { recursive: true });
const server = arg.url ? null : await serve(site), base = arg.url ?? `http://127.0.0.1:${server.address().port}`;
const report = { quality, size: [W, H], scenes: [], problems: [] }, began = Date.now();

/** Takes the pictures of one page. If the machine stops the browser half way, as it does when memory runs out, another one carries on. */
async function round(page) {
  let scenes = SCENES.filter((s) => s.page === page && (!only || only.includes(s.id)));
  for (let opened = 1; scenes.length; opened++) {
    const browser = await launch(), next = await pictures(browser, page, scenes, opened < 3).catch((e) => { if (browser.isConnected() || opened >= 3) throw e; return 0; });
    await browser.close().catch(() => {});
    if (next === null) return;
    console.log(`  the browser was stopped at "${scenes[next].id}", probably for want of memory: opening another`);
    // the scene before is taken once more, because some carry on from it
    scenes = scenes.slice(Math.max(0, next - 1));
  }
}

/** The number of the scene at which the browser was lost, or null when all is done. */
async function pictures(browser, page, scenes, again) {
  const lost = () => again && !browser.isConnected();
  const pg = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: Number(arg.scale ?? 1) });
  pg.setDefaultTimeout(180000);
  let at = 'loading';
  const wrong = (text) => { if (!lost() && !HARMLESS.some((h) => h.test(text))) { report.problems.push({ scene: at, text: text.slice(0, 1200) }); console.log(`  ! ${at}: ${text.slice(0, 300)}`); } };
  pg.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') wrong(`[${m.type()}] ${m.text()}`); });
  pg.on('pageerror', (e) => wrong(`[exception] ${e.stack ?? e}`));
  pg.on('response', (r) => { if (r.status() >= 400) wrong(`[${r.status()}] ${r.url()}`); });
  const t0 = Date.now();
  await pg.goto(`${base}/index.html?q=${quality}&tod=${page ? 'midday' : 'golden'}&qa&still`, { waitUntil: 'load' });
  await pg.waitForFunction('window.alpine?.ready === true || document.querySelector(".loading.failed")', null, { timeout: 300000, polling: 250 });
  const failed = await pg.evaluate(() => document.querySelector('.loading.failed')?.innerText ?? null);
  if (failed) { wrong(failed); return null; }
  await pg.evaluate(() => { document.querySelector('.loading')?.remove(); alpine.game.fixedSeed = true; });
  console.log(`page ${page + 1} open after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (const [n, s] of scenes.entries()) {
    at = s.id; const t = Date.now(); let note = '';
    try {
      note = (await s.run(pg)) ?? '';
      await pg.evaluate((bare) => { document.getElementById('ui').style.visibility = bare ? 'hidden' : ''; alpine.game.drawing = true; alpine.loop.advance(2 / 60); }, Boolean(s.bare));
      await new Promise((r) => setTimeout(r, 450));
      await pg.waitForFunction(() => Number(getComputedStyle(document.querySelector('.fade')).opacity) < 0.01, null, { polling: 100 });
      const png = await pg.screenshot({ path: join(out, `${s.id}.png`), timeout: 180000 });
      const look = await pg.evaluate(async (b64) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob()), c = new OffscreenCanvas(160, 90), g = c.getContext('2d'); g.drawImage(bmp, 0, 0, 160, 90);
        const d = g.getImageData(0, 0, 160, 90).data; let sum = 0, sq = 0; for (let i = 0; i < d.length; i += 4) { const y = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; sum += y; sq += y * y; }
        const n = d.length / 4, mean = sum / n; return { mean: Math.round(mean), spread: Math.round(Math.sqrt(sq / n - mean * mean)), ...alpine.engine.stats() };
      }, png.toString('base64'));
      if (look.mean < 14 || look.mean > 242 || look.spread < 9) wrong(`the picture looks empty: brightness ${look.mean}, spread ${look.spread}`);
      report.scenes = report.scenes.filter((x) => x.id !== s.id);
      report.scenes.push({ id: s.id, about: s.about, note, ...look });
      console.log(`  ${s.id.padEnd(12)} ${((Date.now() - t) / 1000).toFixed(1).padStart(5)} s  ${String(look.calls).padStart(4)} draws ${(look.triangles / 1e6).toFixed(2)}M triangles  ${s.about}${note ? ` (${note})` : ''}`);
    } catch (e) { if (lost()) return n; wrong(`${s.about}: ${e.message}`); }
    try { await s.after?.(pg); } catch (e) { if (lost()) return n; wrong(`leaving ${s.id}: ${e.message}`); }
  }
  return null;
}

// two pages side by side want about 10 GB; --half=1 and --half=2 share the round between two machines
const side = Number(arg.pages ?? (totalmem() > 12e9 ? 2 : 1));
if (arg.half) await round(Number(arg.half) - 1); else if (side > 1) await Promise.all([round(0), round(1)]); else { await round(0); await round(1); }
server?.close();
report.scenes.sort((a, b) => SCENES.findIndex((s) => s.id === a.id) - SCENES.findIndex((s) => s.id === b.id));
await writeFile(join(out, 'report.json'), JSON.stringify(report, null, 2));
console.log(`\n${report.scenes.length} pictures in ${out}, ${report.problems.length} problem${report.problems.length === 1 ? '' : 's'}, ${((Date.now() - began) / 1000).toFixed(0)} s`);
if (report.problems.length) process.exitCode = 1;
