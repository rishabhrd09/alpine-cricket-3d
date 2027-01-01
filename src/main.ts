// Opens the ground: reads what was saved, builds the world behind a loading page, and starts the clock.
//
// The address may carry a few settings, for sharing a view and for the pictures the tests take:
//   ?q=low|medium|high|ultra   graphics tier       ?tod=morning|midday|golden|dusk|overcast
//   ?go=roam                   straight to the walk    ?qa   leaves `window.alpine` for scripts
//   ?go=masterclass&batter=gokhale&stroke=drive&view=side|front|behind|hands&speed=1|0.5|0.25&at=0   one stroke; `at` stops it, seconds from contact
//   ?without=lake,village      a quicker start for work on something else
import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import './gameplay/ui.css';
import { AudioEngine } from './core/audio.ts';
import { nextFrame } from './core/dom.ts';
import { Engine, autoQuality } from './core/engine.ts';
import { Input } from './core/input.ts';
import { Loop } from './core/loop.ts';
import { loadProfile } from './core/profile.ts';
import { QUALITY, isQuality } from './core/quality.ts';
import { loadFigures } from './characters/figure.ts';
import { Game } from './gameplay/game.ts';
import { Loading } from './gameplay/menus.ts';
import type { TimeOfDay } from './physics/conditions.ts';
import { TIMES } from './world/atmosphere.ts';
import { World } from './world/world.ts';

async function open(): Promise<void> {
  const q = new URLSearchParams(location.search), canvas = document.getElementById('view') as HTMLCanvasElement, ui = document.getElementById('ui') as HTMLElement;
  const page = new Loading(); ui.append(page.root);
  const problem = (title: string, detail: string): void => { if (!page.root.isConnected) { ui.replaceChildren(page.root); page.root.classList.remove('gone'); } page.fail(title, detail); };
  try {
    if (!document.createElement('canvas').getContext('webgl2')) { problem('No WebGL 2 here', 'This browser or its graphics driver cannot draw the ground. A current Chrome, Edge, Firefox or Safari with hardware acceleration switched on can.'); return; }
    const profile = await loadProfile(), wanted = q.get('q') ?? profile.settings.quality, tier = isQuality(wanted) ? wanted : autoQuality(), quality = { ...QUALITY[tier] };
    const engine = new Engine(canvas, quality), asked = q.get('tod') ?? profile.setup.tod ?? 'golden', tod = (TIMES as readonly string[]).includes(asked) ? (asked as TimeOfDay) : 'golden';
    engine.adaptive = !q.has('qa');
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); problem('The graphics card stepped away', 'It was reset by the system. Starting again brings the game back.'); });
    addEventListener('resize', () => engine.resize());
    const world = new World(engine, tier === 'low' || q.has('draft')), audio = new AudioEngine({ quality: tier });
    await world.build(tod, (k, text) => page.set(k, text), new Set((q.get('without') ?? '').split(',')));
    const figures = await loadFigures(quality, engine.renderer);
    page.set(0.84, 'Padding up'); await nextFrame();
    const input = new Input(canvas), game = new Game({ engine, world, figures, audio, input, profile, ui, crowd: world.crowd }), loop = new Loop((dt) => game.frame(dt));
    loop.onError = (e) => { console.error(e); problem('Bad light stopped play', `Something went wrong: ${(e as Error)?.message ?? String(e)}`); };
    // everybody dressed and every program compiled before the curtain goes up, so that nothing stutters later
    for (let left = 1, all = 0; left > 0;) { left = game.view.dress(game.m, 2); all ||= left + 2; page.set(0.84 + 0.12 * (1 - left / all), 'Padding up'); await nextFrame(); }
    page.set(0.97, 'Taking guard'); await nextFrame();
    game.frame(1 / 60); await nextFrame(); game.frame(1 / 60);
    if (q.has('qa')) Object.assign(window, { alpine: { game, loop, engine, world, audio, ready: true } });
    await game.recall();
    const say = (k: string): string | undefined => q.get(k) ?? undefined;
    if (q.get('go') === 'roam') void game.enterRoam(); else if (q.get('go') === 'masterclass') void game.openMasterclass({ batter: say('batter'), stroke: say('stroke'), view: say('view'), speed: q.has('speed') ? Number(q.get('speed')) : undefined, at: q.has('at') ? Number(q.get('at')) : undefined }); else game.menus.open('home', { inMatch: false });
    if (!q.has('still')) loop.start();
    page.done();
    // with a menu up the keys belong to its first button
    if (game.menus.screen) game.menus.take(); else canvas.focus({ preventScroll: true });
  } catch (e) {
    console.error(e);
    problem('The ground could not be opened', (e as Error)?.message ?? String(e));
  }
}
void open();
