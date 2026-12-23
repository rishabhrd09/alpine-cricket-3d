# Architecture

How Alpine Cricket 3D is put together, why, and what it asks of a computer.

## The stack, and the reasons for it

| Part | Choice | Why |
|---|---|---|
| Language | TypeScript, strict | One code base for browser and desktop; the match can be tested in Node |
| Drawing | three.js on WebGL 2 | Runs everywhere today. Only `core/engine.ts` knows which backend draws (`RendererBackend`), so a WebGPU one can take its place |
| Build | Vite | Plain files with relative addresses; the same `dist-web/` goes to a web server and into the desktop app |
| Desktop | Tauri v2 | Uses the system's own web view: WKWebView on macOS, WebView2 on Windows. The app adds a few megabytes to the game instead of a whole browser |
| Body tracking | MediaPipe Pose Landmarker in a web worker | 33 body points from a camera picture, on the player's own machine |

**Electron** is a fallback that is not set up here. It would only matter for Windows machines without WebView2, and Windows 10 (21H2 and later) and 11 have it. To make such a package, point an Electron window at `dist-web/index.html`; nothing in the game depends on Tauri. `core/profile.ts` and `core/dom.ts` ask for Tauri's commands and fall back to the browser's when they are missing.

## The shape of the code

```
index.html, src/main.ts      loading page, builds the world, starts the clock
src/core/                    engine, shadows, shared shading, film look, quality levels, input, audio, saved profile, loop
src/physics/                 ball, air, swing, ground contact, bat, pitch, wicket, rules       (no screen, no browser)
src/gameplay/                the match and its people, AI, umpiring                            (no screen, no browser)
                             plus view, stage, cameras, director, HUD, menus, controls
src/characters/              skeleton, motion, faces, bodies, kit, bats, balls, stumps
src/world/                   stadium, turf, crowd, valley, lake, village, sky, times of day, free roam
src/vision/                  camera session, pose worker, stroke reader, calibration panel
src/tests/                   node:test suites for everything that has no screen
src-tauri/                   desktop shell: window, permissions, saved files, installers
dev/                         a lab page that shows single parts of the game
scripts/                     fetch_mediapipe, visual_qa, soak, icons
```

Dependencies point one way: `physics` knows nothing of `gameplay`, the match knows nothing of the screen, and the screen reads the match.

```
 keyboard, mouse, gamepad ─┐
                           ├─► controls ─► MatchController ─► events ─► HUD, sounds, crowd, cameras
 webcam ─► pose worker ─► stroke reader ┘        │
                                                 ├─► physics (960 Hz)
                                                 └─► people (positions, poses) ─► stage ─► Engine
```

### One frame

1. `Loop` hands `Game.frame(dt)` a sane time step.
2. `Controls` turns input into calls on the match: aim, swing, run, target, beat, review.
3. `MatchController.step(dt)` moves the match on. The ball takes as many 1/960 s steps as fit. People run at the frame rate.
4. Events that happened (`release`, `bat`, `bounce`, `wicket`, `scored`, …) go to sound, HUD, crowd and director.
5. `Stage` poses skeletons and places the ball, bats and bails. It also records the last seconds for replays.
6. `Director` chooses the camera; `Engine` draws.

`MatchController` runs in Node as it is. `scripts/soak.ts` plays whole matches in seconds and prints run rates, dismissals and strokes, which is how the balance of the game is kept honest.

## Physics

**Frame.** Metres. Origin on the turf at the striker's middle stump, x towards the bowler, y across, z up. A right-hander's off side is −y. The scene is the same frame with y up: scene (X, Y, Z) = pitch (x, z, −y). Ends change every over by turning the whole match around the pitch, so the striker is always at the origin.

**Ball.** Fixed 960 Hz steps without allocation. A 160 km/h ball moves 4.6 cm in a step. Every contact, with bat, pads, body, stumps or ground, is an exact time-of-impact test along the swept path, so nothing can pass through anything at any speed.

| Effect | Where |
|---|---|
| Drag, Magnus lift, wind | `aero.ts`, `wind.ts` |
| Conventional and reverse swing, from seam angle, speed, age and which side is polished | `cricket-swing.ts`, `aero.ts` |
| Bounce, seam movement, turn, skid, rolling | `ground-contact.ts` |
| Wear, cracks, footmarks, dew and grass on the strip | `pitch-surface.ts`, `conditions.ts` |
| The ball ageing: roughness, shine, softness, colour | `ball-condition.ts` |
| Blade as a moving, turning body with a sweet spot, edges and a springy face | `bat-impact.ts` |
| Stumps and bails as rigid bodies | `wicket.ts` |
| Deliveries, release error, stamina, no-balls | `cricket-bowling.ts` |
| Laws and scoring for every format | `cricket-rules.ts` |

**Umpiring** (`gameplay/umpiring.ts`). Leg-before is decided from the simulated path: pitching, impact, and the path carried on past the pad. The umpire on the field sees that with human error, and a review shows the truth with an umpire's-call margin.

**Help for the player.** The three levels are numbers in `HELP` (`match-controller.ts`): how strongly the bat is drawn to the ball, how fast time runs while the ball is in the air, and how much late movement gets through. *Raw* has no pull at all.

## Players

One skeleton drives everybody. `batting-anim.ts`, `bowling-anim.ts` and `fielding-anim.ts` write joint angles and use two-bone inverse kinematics for hands on the bat and feet on the ground. Bodies and faces are made from CC0 MakeHuman shapes by a script, packed into `characters/assets/figures.bin`, and dressed in code. Three levels of detail per person, plus shadows.

## World

Everything outside the figures and nine recorded sounds is made by code when the game starts: height field, turf, trees, houses, water, sky and scoreboard type. `site-plan.ts` holds the positions everything agrees on. Each part is a `WorldModule`:

```ts
interface WorldModule {
  group: THREE.Group;
  update?(dt: number, time: number, camera: THREE.PerspectiveCamera): void;
  blockers?: Blocker[]; floors?: Floor[]; places?: PointOfInterest[];   // for walking about
  dispose(): void;
}
```

`atmosphere.ts` holds the five times of day. A set of light, sky, haze and film values goes with a set of playing conditions (`physics/conditions.ts`), so the look and the behaviour of the ball change together.

## Webcam batting

```
camera ─► VisionSession ─► pose-worker.ts (MediaPipe, off the main thread) ─► 33 points
                      └──► motion fallback (80×60 difference picture) when the model cannot load
points ─► CricketVision: calibration, smoothing, bat estimate, stroke reader ─► { stroke, foot, loft, power, at }
```

- The stroke reader is told when the ball will arrive, and looks for the moment the hands are fastest near it.
- The delay from camera to game is measured. The game eases time a little as the ball arrives, so that a stroke played on time in the room is on time on the screen.
- **Privacy.** A camera picture lives in memory for as long as the tracker needs it. No code path stores, records or sends one. The desktop app's content policy allows no address but its own and the two that serve the tracker program and model. Those two are used only when the files were not fetched before the build, and only after the player turns a camera on. `new VisionSession({ online: false })` shuts them off.

## Quality levels

`core/quality.ts` is the only place with budgets. A first guess comes from the graphics card's name; the player can change it. If frames run late, `Engine` lowers the render scale in small steps.

| | Low | Medium | High | Ultra |
|---|---|---|---|---|
| Render scale, at most | 1.0 | 1.25 | 1.5 | 2.0 |
| Shadow cascades | 1 × 1024² | 2 × 1024² | 3 × 2048² | 4 × 2048² |
| Ambient occlusion | off | off | half resolution | full resolution |
| Edges, bloom | – | SMAA | SMAA, bloom | SMAA, bloom, depth of field |
| Spectators | 80 | 160 | 260 | 380 |
| Plants | 25% | 50% | 80%, treeline | 100%, treeline |
| Water | plain | waves | waves, foam | waves, foam, mirror |
| Body tracker | lite, 30 a second | lite, 30 | lite, 60 | full, 60 |

## Hardware

These are planning figures, worked out from the budgets above. They have not been measured on each of these machines.

### Windows

| | Minimum: 1080p, 30–45 fps, Medium | Recommended: 1080p, 60 fps, High with webcam | Ultra: 1440p–4K, 60 fps and up |
|---|---|---|---|
| System | Windows 10 64-bit (21H2) with WebView2 | Windows 11, or 10 22H2 | Windows 11 |
| Processor | Core i5-8250U, Ryzen 5 2500U | Core i5-12400, Ryzen 5 5600 | Core i7-13700H, Ryzen 7 7840U |
| Graphics | Iris Xe, UHD 730, Vega 8, GTX 1050 | GTX 1660, RTX 3050, RX 6500 XT | RTX 3060 Ti, RTX 4060, RX 6700 XT and up |
| Memory | 8 GB | 16 GB | 16–32 GB |
| Browser | Chrome, Edge or Firefox 115 | Chrome or Edge 125 | Chrome or Edge 128 |

On a laptop with two graphics chips, set the game or the browser to *High performance* under Settings, System, Display, Graphics.

### Mac

| | Minimum: 30–45 fps, Medium | Recommended: 60 fps, High with webcam | Ultra |
|---|---|---|---|
| System | macOS 13 | macOS 14 or newer | macOS 14 or newer |
| Machine | M1 (8 GB), or Intel MacBook Pro 2019 with Radeon Pro 5300M | M1 Pro, M2, M3, M4 (16 GB) | M2 Pro, M3 Pro, M3 Max, M4 Pro, M4 Max |
| Browser | Safari 17, Chrome 115 | Safari 18, Chrome 125 | the desktop app, or Chrome 128 |

Retina screens have four pixels for every point. The render scale is capped per level so that a fanless MacBook Air stays cool.

### Webcam batting

| | Works | Better |
|---|---|---|
| Camera | built-in, 720p, 30 a second | 60 a second, or an iPhone through Continuity Camera |
| Distance | 1.6 m, hips in view | 2.0–2.8 m, head to knees in view |
| Light | even room light | light on you, not behind you |
| Bat | bare hands together | a light bat or a rolled newspaper, with 1.5 m clear on every side |

## Tests and checks

| Check | What it covers |
|---|---|
| `npm test` | Ball flight and bounce, swing and reverse swing, wear, fast balls against thin bats, bowling accuracy and no-balls, laws and scoring, every format, leg-before and reviews, whole matches, skeleton and motion, stroke reading, audio |
| `npm run typecheck` | TypeScript, strict |
| `cargo test`, `cargo clippy` in `src-tauri/` | Saved files: names, sizes, damage |
| `npm run visual:qa` | The built game in Chromium: plays, presses keys, photographs, and fails on any console error, warning, missing file or empty picture |
| `scripts/soak.ts` | The balance of runs and wickets over many matches |

`.github/workflows/ci.yml` runs all but the last on every push. `release-desktop.yml` builds the installers when a version tag is pushed.

## Saved data

Settings, career and the last match set-up are one small JSON document (`core/profile.ts`). The browser keeps it in `localStorage`; the desktop app writes it to the user's application data folder through three commands in `src-tauri/src/profiles.rs`. It holds no name, no address and nothing from the camera.
