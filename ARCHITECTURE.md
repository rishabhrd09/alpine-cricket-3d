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
src/core/                    engine, shadows, shared shading, the film chain (film*.ts), quality levels, input,
                             audio and its score, saved profile, loop
src/physics/                 ball, air, wind, swing, ground, bat, boundary, pitch, wicket, rules  (no screen, no browser)
src/gameplay/                the match and its people, AI, umpiring                              (no screen, no browser)
                             plus view, stage, cameras, director, the opening film, the Masterclass, HUD, menus, controls
src/characters/              skeleton, motion, faces, bodies, kit, bats, balls, stumps
src/world/                   stadium, turf, grass blades, crowd, valley, lake, village, sky, weather, birds, air, free roam
src/vision/                  camera session, pose worker, stroke reader, calibration panel
src/tests/                   node:test suites for everything that has no screen
src-tauri/                   desktop shell: window, permissions, saved files, installers
dev/                         a lab page that shows single parts of the game
scripts/                     fetch_mediapipe, visual_qa, film (exports the opening film as a video), soak, icons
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
2. `Controls` turns input into calls on the match: aim, swing, run, target, beat, review. The nine stroke keys go through `callStroke` (`stroke-keys.ts`), which knows the pairs and what the ball allows. An early key is `lookFor`: he shapes up. Letting go, or running out of time, is `playNow`; a second key while the bat is still going up is `turnInto`.
3. `MatchController.step(dt)` moves the match on. The ball takes as many 1/960 s steps as fit. People run at the frame rate.
4. Events that happened (`release`, `bat`, `bounce`, `wicket`, `scored`, …) go to sound, HUD, crowd and director.
5. `Stage` copies everybody's pose and mood, the ball, bats and bails into one flat block of numbers. The last seconds of these are kept, and a replay is the same block read back.
6. `Director` chooses the camera; `Engine` draws.

`MatchController` runs in Node as it is. `scripts/soak.ts` plays whole matches in seconds and prints run rates, dismissals and strokes, which is how the balance of the game is kept honest.

## Physics

**Frame.** Metres. Origin on the turf at the striker's middle stump, x towards the bowler, y across, z up. A right-hander's off side is −y. The scene is the same frame with y up: scene (X, Y, Z) = pitch (x, z, −y). Ends change every over by turning the whole match around the pitch, so the striker is always at the origin.

**Ball.** Fixed 960 Hz steps. A 160 km/h ball moves 4.6 cm in a step. Every contact, with bat, pads, body, stumps or ground, is an exact time-of-impact test along the swept path, so nothing can pass through anything at any speed.

| Effect | Where |
|---|---|
| Drag, lift from spin, thinner air at 310 m, gusts that come up the valley | `aero.ts`, `wind.ts` |
| Conventional and reverse swing, from seam angle, speed, age and which side is polished | `cricket-swing.ts`, `aero.ts` |
| Bounce: the ball digs in, slides or grips, and the seam may or may not meet the turf; skid, roll and bobble | `ground-contact.ts` |
| Foam cushions on the rope, and pickets that give | `boundary.ts` |
| Wear, cracks, footmarks, dew and grass on the strip | `pitch-surface.ts`, `conditions.ts` |
| The ball ageing: roughness, shine, softness, colour | `ball-condition.ts` |
| Blade as a moving, turning body that bends: sweet spot, edges, sting in the hands | `bat-impact.ts` |
| Stumps and bails as rigid bodies | `wicket.ts` |
| Deliveries, release error, stamina, no-balls | `cricket-bowling.ts` |
| Rain and snow: what they do to the ball, the pitch and play | `weather-play.ts` |
| Laws and scoring for every format | `cricket-rules.ts` |

**Against the real thing.** `physics-reference.test.ts` holds a table of measured or observed values and the range the game must stay in. Each row says whether the figure is published, derived, recalled or observed.

| Quantity | Game | Real cricket |
|---|---|---|
| Speed lost before pitching, 140 km/h | 10.4% | 10–14% |
| Average swing | 0.66° | 0.63–1.15° |
| Average seam movement | 0.51° | 0.53–0.71° (a little low) |
| Off-break, turns a second | 30.8 | 29.5 ± 1.4 |
| Peak force on the bat, 45 m/s | 15.5 kN | 13.3–27 kN |
| Carry, 40 m/s at 38° | 95.5 m | 85–100 m |
| Dry outfield, roll from 20 m/s | 54 m | 48–70 m |

Swing strength, turf friction and grass resistance are fitted to such results, not measured themselves.

**Balance**, from whole matches played by the computer on both sides with `scripts/soak.ts`: T20 8.9 runs an over and a wicket every 17 balls, one-day 6.1 and 33, Test 2.9 and 27. About half of the runs come on the off side, two in five on the leg side and the rest straight.

**Umpiring** (`gameplay/umpiring.ts`). Leg-before is decided from the simulated path: pitching, impact, and the path carried on past the pad. The umpire on the field sees that with human error, and a review shows the truth with an umpire's-call margin.

**Help for the player.** The three levels are numbers in `HELP` (`match-controller.ts`): how strongly the bat is drawn to the ball, how fast time runs while the ball is in the air, and how much late movement gets through. *Raw* has no pull at all.

## Players

One skeleton of 30 bones drives everybody. Walking, running, throwing and picking up come from recordings of people; the cricket is written in code around them:

- `batting-anim.ts`, `bowling-anim.ts` and `fielding-anim.ts` say what an action wants: where the hands, the feet and the trunk should go and when.
- `batting-style.ts` holds what a batter's way of standing, moving and finishing can be made of, and `signature-batting.ts` the named ways: stance, trigger, back-lift, the strokes he trusts, how he leaves. `ai-batter.ts` reads the same table when it chooses a stroke.
- `bowling-style.ts` says how bowlers differ: the rhythm of the run, the gather, how far he turns away, the slot of the arm, what is left of him afterwards. `planRunUp` lays the footfalls to fit. A `signature` in a bowler's profile picks one action by name. `planAction` is told which ball it is, and `again` changes his action a little for each one, always in the same way for the same ball.
- `recorded.ts` plays the recordings in `recorded-data.ts`: gaits from a stroll to a sprint, mixed by speed and looked up by where in the step a person is, and single movements by time. A faster runner flies longer instead of stretching his legs, so his feet pass over the ground at the speed he moves. They are taken from the CMU motion capture database and packed as a few cosines per joint.
- `motion-body.ts` puts them on a moving body and remembers what it was doing. Weight, lean, sway and stride are springs and footfalls with a memory, so a runner brakes with short steps and a turn begins at the hips. A foot that is down stays where it is.
- `skeleton.ts` solves the arms and legs and puts limits on how fast hips, hands and shoulders can go.
- On the bat, each hand goes on from its forearm: as an arm comes round the handle the hand rolls about it (`rollHands` in `batting-anim.ts`), so no wrist folds further than a wrist can. The path of the blade does not depend on it.
- `figure-dress.ts` puts the clothes on, `figure-anatomy.ts` the muscles, tendons and knuckles under the skin of the arms, and `figure-material.ts` draws veins, creases, hair and the folds a shirt falls into. All three work on the one mesh a person is made of, so none of it costs another draw.
- `people.ts` moves a person over the ground and blends from one action to the next.

`continuity.test.ts` plays four overs and fails if anybody's hips, knees or feet jump between two pictures, changes of ends included. `recorded.test.ts` checks that a foot on the ground goes back as fast as the body goes forward, at every speed.

Twenty-two invented people have faces of their own, sixteen of them players, and two can be mixed into a third. Their heads are made by a script from the ICT Face Model (MIT), skin and hands from CC0 MakeHuman pictures and shapes, packed into `characters/assets/` with hair, folds and stubble made for the game ([what each file holds](src/characters/assets/README.md)). `figure-life.ts` keeps them alive: they blink, breathe harder after a run, follow the ball with their eyes, and show strain, joy or disappointment, in replays too. Cloth moves with the wind and the wearer. There are three levels of detail per person.

Ten expressions are packed with each face (`MOODS` in `figure-people.ts`). `figure-life.ts` mixes them into what a man feels, with a rise and a fall of their own, a little unevenness from left to right, speech, and a squint against the sun; `stage.ts` decides who feels what and whose turn it is to talk. The lines that come with them are four planes of relief in `relief.webp` (at rest, brow raised, smiling, frowning), blended in the shader as the muscles draw together. `figure-mouth.ts` makes the teeth, gums and the dark behind them.

## Telling the match

`narrator.ts` listens to the events of the match, as the sounds and the cameras do, and gathers the facts of each ball. `commentary.ts` turns them into a sentence, and does not use one again while it is still in the ear. `awards.ts` reads the finished cards for the best stand, the best figures and the player of the match. `core/voice.ts` reads lines aloud with voices installed on the computer, never with one that needs the network.

## Test cricket and the Test challenge

- `nations.ts` has five Test elevens and one of all-time greats in the terms of `teams.ts`. A player's `signature` ('khurana', 'kapadia') is the key to every table of styles: how he bats, how he runs in, what he bowls. A side with a signature nobody knows still plays, by the book.
- `tactics.ts` is two small tables read by `ai-bowler.ts`: what a named bowler likes to bowl and where, and what is bowled to a named batter. They nudge the ordinary plan and add no rules.
- `fields.ts` marks its fields with the ball they are for. `chooseField` weighs the age of the ball, the pitch, the score, how long the batter has been in and how bold the captain is; close catchers under the bat wear helmets (`Person.lid`).
- `situation.ts` turns the state of a match into a tempo for both sides. In whites it knows about time as well as runs, and when a declaration is due.
- `scenarios.ts` is the challenge: each scenario is data (innings gone by, the one in progress, ball, pitch, light, goal, stars). `history.ts` writes scorecards for what is supposed to have happened, with every column adding up, so the engine carries on as if it had been there. `Challenge` puts a new `Match` into that state in the controller's constructor and is asked for a verdict after every ball; a verdict ends the match. The player is always side 0.
- `challenge-menu.ts` draws the two pages. Stars are kept per scenario in the profile (`challenge`).

A last-day scenario sets `format.matchOvers`, so the draw comes from the laws and not from the challenge. The runs of a scenario stay out of the career book, since part of them were made before the player came in; whole matches go in.

## The Masterclass

`masterclass.ts` has the match engine bowl one arranged ball (`MatchController.arrange`, a `SetPiece`: batter, bowler, delivery and stroke) off screen, keeps it on a `Recorder` tape and shows the tape round and round. `BALLS` says which ball asks for which stroke; if the bat does not meet it cleanly, another is tried. The match is thrown away afterwards, so nothing reaches the career or a saved match. `masterclass-notes.ts` holds the strokes and the line about each, `masterclass-desk.ts` the buttons, and `game.ts` the mode. A script opens a stroke with `alpine.game.openMasterclass({ batter, stroke, view, speed, at })`; `at` stops it so many seconds from contact.

## World

Everything outside the figures and nine recorded sounds is made by code when the game starts: height field, turf, trees, houses, water, sky and scoreboard type. `site-plan.ts` holds the positions everything agrees on.

- **Grass** is a mown surface with stripes, wear and footmarks. Near the camera real blades stand on it (`grass-blades.ts`), lean with the wind and lie down under feet and ball (`grass-map.ts`). Dust, clippings, dew trails and spray come from `ground-fx.ts`.
- **The crowd** sits on rugs, chairs and benches where the stadium has room for them. Movements are baked into a texture when the game starts; people near the camera are drawn in full, those far away as simple shapes, all of them instanced. They applaud, cheer, gasp and turn their heads after the ball.
- **Weather** (`weather.ts`) adds drizzle or snow to any time of day: drops, wet ground that reflects, whitened slopes, mist on the hills.

Each part is a `WorldModule`:

```ts
interface WorldModule {
  group: THREE.Group;
  update?(dt: number, time: number, camera: THREE.PerspectiveCamera): void;
  blockers?: Blocker[]; floors?: Floor[]; places?: PointOfInterest[];   // for walking about
  dispose(): void;
}
```

`atmosphere.ts` holds the five times of day. A set of light, sky, haze and film values goes with a set of playing conditions (`physics/conditions.ts`), so the look and the behaviour of the ball change together.

## The picture

*Low* draws the scene straight to the screen. Every other level goes through `core/film.ts`, a chain that imitates a film camera. A stage that a shot does not ask for is skipped.

```
scene in linear light ─► occlusion ─► wet reflections ─► frames averaged along their motion (High, Ultra)
  ─► rain, snow, birds ─► focus ─► shutter blur ─► glow, light shafts, mist ─► print: tone, colour, grain ─► sharpen
```

`post.setShot({ focus, aperture, shutter, cinema })` sets the lens. In play everything stays sharp; replays, close-ups, the menu and the film use a real focus distance and f-number. The ball is never smeared by the shutter, because it goes further between two frames than it is wide: its streak at full speed is drawn on its own, and grass it has just uncovered starts afresh in the averaging, so no pale discs follow it. The pixel beside a fast bat goes with the bat, or a sharp outline would stand round its blur.

**The film** (`gameplay/film.ts`) is a list of shots over one ball bowled by the match engine. Each shot has a camera path, a lens, a speed of time, a time of day and a part of the score. `audio-score.ts` plays that score with a small synthesised piano and strings. `scripts/film.mjs` steps the same film picture by picture and writes a video with sound.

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
| Film chain | – | SMAA, focus, blur, glow, mist, reflections | the same, with frames averaged over time | the same, with more samples |
| Spectators, about | 120 | 220 | 320 | 440 |
| Blades of grass near the camera | – | up to 0.2 M triangles | up to 0.8 M | up to 2.8 M |
| Plants | 25% | 50% | 80% | 100% |
| Water | plain | waves | waves, foam | waves, foam, mirror |
| Body tracker | lite, 30 a second | lite, 30 | lite, 60 | full, 60 |

## Hardware

These are planning figures, worked out from the budgets above. They have not been measured on each of these machines.

One picture of a match at *High* is about 300 draw calls and 3.3 million triangles, shadows included; at *Medium*, about 240 and 2.4 million.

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
| `npm test` | Ball flight and bounce against reference values, swing and reverse swing, wear, wind, weather, fast balls against thin bats, bowling accuracy and no-balls, laws and scoring, every format, leg-before and reviews, whole matches, skeleton and motion, nobody jumping between pictures, stroke reading, audio and score, the Test elevens and their fields, every scenario from its opening card to its verdict |
| `npm run typecheck` | TypeScript, strict |
| `cargo test`, `cargo clippy` in `src-tauri/` | Saved files: names, sizes, damage |
| `npm run visual:qa` | The built game in Chromium: plays, presses keys, photographs, and fails on any console error, warning, missing file or empty picture |
| `scripts/soak.ts` | The balance of runs and wickets over many matches |

`.github/workflows/ci.yml` runs all but the last on every push. `release-desktop.yml` builds the installers when a version tag is pushed.

## Saved data

Settings, career, challenge stars and the last match set-up are one small JSON document (`core/profile.ts`). An unfinished match is a second one (`gameplay/saved.ts`), written between two balls: score, ball, pitch, field, tired legs and the last pages of the commentary. `MatchController.state()` gives it out and `resume()` carries on from it; `saved.test.ts` puts matches, Tests and challenges away in the middle and finishes them. The browser keeps it in `localStorage`; the desktop app writes it to the user's application data folder through three commands in `src-tauri/src/profiles.rs`. It holds no name, no address and nothing from the camera.
