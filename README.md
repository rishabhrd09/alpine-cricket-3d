# Alpine Cricket 3D

A cricket ground beside a glacial lake in New Zealand, with a full match to play on it. Bat with the keyboard, the mouse, a gamepad, or **a real bat in front of your webcam**. Bowl eleven kinds of pace and eight of spin. Play a Test in whites with India, Australia, England, South Africa or New Zealand, set your own field, send decisions upstairs, or leave the match and walk through the village to the jetty.

It runs in the browser (WebGL 2) and as a native app on macOS and Windows (Tauri v2). Both are built from the same code.

![Morning on the lake: the jetty, the village and the peaks behind](docs/lake.webp)

| | |
|---|---|
| ![The batter waits, bat raised, with the peaks behind the ground](docs/guard.webp) | ![A batter's eyes through the helmet grille](docs/eyes.webp) |
| ![The bank rises for a four](docs/crowd.webp) | ![Rain on the promenade at dusk](docs/rain.webp) |
| ![A drive in golden light](docs/drive.webp) | ![The ground under lights](docs/night.webp) |

All of this is drawn live by the game at the High setting. Nothing is a photograph or a ready-made 3D scene.

## Play in the browser

Needs [Node.js](https://nodejs.org) 20.19 or newer.

```bash
npm ci
```

```bash
npm run dev
```

Open <http://localhost:5173>. The first start takes a few seconds while the valley is grown.

To make the version for a web server:

```bash
npm run fetch:mediapipe
```

```bash
npm run build:web
```

The result is in `dist-web/`: plain files that work from any folder on any static host. `npm run preview` serves it on <http://localhost:4173>. `fetch:mediapipe` puts the body tracker for webcam batting next to the game (about 17 MB, not kept in git). Without it the game fetches the tracker the first time a camera is turned on; see [Webcam batting](#webcam-batting).

## Play as a desktop app

### Download

Every version tag (`v1.0.0`) makes [`release-desktop.yml`](.github/workflows/release-desktop.yml) build installers and attach them to a draft GitHub release:

| System | File |
|---|---|
| macOS 13 or newer, Apple silicon and Intel | `.dmg` |
| Windows 10 or 11, 64-bit | `.exe` (setup) or `.msi` |

The installers are not signed unless signing secrets are added to the repository (the workflow file lists them). Until then macOS asks you to right-click the app and choose **Open** the first time, and Windows shows SmartScreen: choose **More info**, then **Run anyway**.

### Build it yourself

You need Node.js, [Rust](https://rustup.rs) (stable), and:

- **macOS:** the Xcode command line tools

  ```bash
  xcode-select --install
  ```

- **Windows:** the *Desktop development with C++* workload of the [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/). WebView2 is already part of Windows 10 and 11.

Then, on either system:

```bash
npm ci
```

```bash
npm run fetch:mediapipe
```

```bash
npm run desktop:build
```

The app and its installers land in `src-tauri/target/release/bundle/`. For work on the game itself, `npm run desktop:dev` opens the app with live reload.

A Windows installer has to be built on Windows and a macOS one on a Mac; the release workflow does both.

## Controls

Press **P** or **Esc**, or the button at the top of the screen, to stop at any moment, even with the ball in the air: the page beside the menu shows what your hands can do right now, for batting, bowling, the webcam and a gamepad. The ball goes on after a count of three. **H** shows or hides the keys on screen. Menus work with the mouse, the arrow keys, and a gamepad.

### Batting

Nine keys under the right hand are nine strokes, laid out the way the field lies: leg side on the left, off side on the right.

| | | |
|---|---|---|
| **U** pull | **I** push for one | **O** cover drive |
| **J** drive along the ground | **K** loft | **L** defend, soft hands |
| **N** sweep | **M** flick | **,** cut |

Two together make another stroke. **K** with anything takes it over the top, **L** with anything takes the pace off it:

| Keys | Stroke | Keys | Stroke |
|---|---|---|---|
| **U K** | Pull for six | **U L** | Short-arm jab |
| **O K** | Inside-out over cover | **O L** | Push into the covers |
| **J K** | Everything, back over his head | **M L** | Leg glance |
| **M K** | Picked up over mid-wicket | **N L** | Paddle, very fine |
| **N K** | Slog sweep | **, L** | Late cut, or a steer to third |
| **, K** | Upper cut, over the slips | **U J** | Flat-batted down the ground |
| **I K** | Chip over the infield | **O ,** | Square drive |
| **N ,** | Reverse sweep | **N O** | Switch hit |
| **N M** | Scoop over the keeper | **M ,** | Reverse ramp |

Press a key as the ball reaches you to play at once. Or press it early and hold: he shapes up for the stroke, and plays it when you let go. A second key within a quarter of a second, or while the bat is still going up, changes the stroke. A stroke the ball does not allow becomes the one a batter's hands would play instead, and the screen says why.

| Key | |
|---|---|
| **A D** or the mouse | Aim the stroke |
| Left, right, middle click | Along the ground, over the top, defend |
| **W S** | Hold for front foot or back foot; without them the length of the ball decides |
| **Shift** | Down the pitch |
| **Q** | Leave, or duck |

Every stroke but the ones played on one knee can be played off either foot. **W** brings the front-foot pull, cut, late cut, upper cut, short-arm jab and flat-batted hit down the ground, **S** the back-foot punch and the back-foot versions of the flick, the glance and the defence.

Swing as the ball reaches you: the ring around the landing spot closes at the right moment, and the bar after the ball shows how early or late you were, in milliseconds.

**The ball comes at its real speed.** At 145 km/h it is half a second from the bowler's hand to your bat, at 90 km/h eight tenths, and it loses about a quarter of its pace on the way, as in the middle. If that is too quick to begin with, *Ball speed* in the match setup and in *Settings* has two slower choices: *Easier* and *Slow*. With the webcam the last moments are always a little slower, because the camera sees you with a delay.

The camera stands a little to the off side of the batter and above his helmet, so that he never hides the ball or the place where it pitches. While you play, the ball is drawn larger than life and leaves a short tail that shows its swing; *Settings* has it at its true size, easy to see, or large. Replays always show its true size.

### Running

| Key | |
|---|---|
| **W** or **Space** | Run |
| **S** | Wait, or go back |
| **E** | Dive |

The camera goes with the ball, so a strip at the top of the screen shows where both batters are, how many seconds they have in hand, and what they would shout: a run, a quick one, safe, tight, or danger. It stays away in *Raw 1:1*.

### Bowling

| Key | |
|---|---|
| **W A S D** or the mouse | Move the target |
| **1** to **9**, **0**, **-** | Choose the delivery |
| **Q E** | Tilt the seam |
| **Z X** or the wheel | Effort |
| **Tab** | Over or round the wicket |
| **Space** or click | Run in, then gather, then release |
| **F** | Set the field |

Three presses make a ball: the first starts the run-up, the second is the gather, the third the release. Late on the release is a no-ball.

### Any time

| Key | |
|---|---|
| **C** | Webcam batting on or off |
| **1** to **9** | Broadcast, batter, helmet, bowler, stump, spider camera, slow-motion studio, with the ball, side on (with **Shift** while bowling) |
| **R** | Ask for a review |
| **B** | Scorecard and charts |
| **V** | Walk about; **M** goes back to the match |
| **Enter** | Skip what is on the screen |
| **F11**, or **Ctrl+Cmd+F** on a Mac | Fullscreen |
| **P** or **Esc** | Pause, and carry on |

**Cameras.** Change them whenever you like: before the ball, while it is in the air, or while it runs to the rope. What you choose before the ball is kept, for batting and for bowling separately; what you choose once it has been hit is for that ball only. The *Camera* button on the screen opens the same list. As it comes, the picture goes with the ball from the bat to the fielder or the boundary; *Camera goes with the ball* in *Settings* turns that off.

On foot: **W A S D** to walk, **Shift** to jog, the mouse to look, **E** to read, **T** to change the time of day, **Y** the weather.

**Touch.** On a phone or tablet the buttons are on the screen. Slide a finger over the picture to aim or to move the target, and press **Hit**, **Loft**, **Defend**, **Pull**, **Cover**, **Cut**, **Sweep**, **Run in**. **Front foot** and **Back foot**, under the left thumb, choose the foot for the next stroke: one press lights the button until the ball has been played, another press leaves it to him. On foot there is a stick on the left, and a finger on the picture looks around.

**Gamepad** (Xbox names): left stick aims, **up** and **down** on the D-pad choose front foot or back foot for this ball, **A B X Y** are ground, loft, defend and run; a flick of the right stick is the stroke in that direction, with the right trigger over the top and with the left one softly; bumpers leave or advance and change the delivery, **Back** asks for a review, **Start** pauses, and pressing the right stick in changes the camera. **Left** on the D-pad is the last ball in slow motion: **X** changes the angle, the left stick winds the tape, **A** stops it and **B** goes back.

## The film

**Watch the film** in the main menu plays "A day at the ground", fifty-odd seconds of it: one ball from the match engine, bowled and driven for four, looked at through a dozen film lenses in slow motion, with the lake at dawn before it and rain on the promenade after. It is drawn live, so the ball is a different one every time and the picture is as sharp as your screen. Any key ends it.

To save it as a video, picture by picture and with its score, build the web version first (needs [ffmpeg](https://ffmpeg.org) and Playwright, [see below](#working-on-it)). `--size=3840x2160 --quality=ultra` makes it 4K:

```bash
node scripts/film.mjs --size=1920x1080 --quality=high --out=artifacts/alpine-cricket.mp4
```

## Test cricket

*Set up a match* has a switch at the top: a white ball and team colours, or **a red ball and whites**. In whites the sides are India, Australia, England, South Africa, New Zealand and the All-Time Greats. Every player in them is a character of the game’s own, with his own face, build, stance, strokes or bowling action; his name and his way of playing may be a nod to a famous cricketer. All six play in colours too, in every white-ball format. There is the full Test match (two innings each over 450 overs, a new ball after eighty, declarations, the follow-on), a day of 50 overs a side, and twenty overs a side for one sitting. A captain in whites is offered Test fields: four slips and a gully, seven-two, the umbrella, the short-ball trap, in-out, short leg and silly point for the spinners, and so on.

**Test challenge** in the main menu is a mode of its own, with the same six elevens. Pick your side and an opponent, read how each player plays under *See both elevens*, and choose one of two dozen moments: Bhumra with a new ball and ten overs before the close, Kohri and Panth with 115 to get, a fifth-day chase, the last wicket, a crumbling pitch and 85 to defend, or a whole match. India and Australia have four moments of their own from either side. The goal stays at the top of the screen, and every moment has three stars to win; the best result is kept.

The computer captains and bowlers follow the players as well: Starke bowls full and swinging at the pads, Cummings and Hazelwood hit the top of off, Ashvin goes round the wicket to left-handers with a carrom ball in hand. All the situations are invented.

*Fictional players. Some names and ways of playing are a nod to famous cricketers; none of them, and no cricket board, is connected with this game or endorses it.*

## Masterclass

**Masterclass** in the main menu shows how each batter plays each stroke. Pick a batter and one of the strokes he is known for: the right ball is bowled, and you see it at full speed and then slowly, again and again, for as long as you like to look.

| Key | |
|---|---|
| **← →** | Another batter |
| **↑ ↓** | Another stroke |
| **1** to **4** | Side on, in front, behind, close on the hands |
| **S** | Full speed, half, quarter |
| **Space** or click | Stop and go on |
| **,** **.** | Wind back and on, a little at a time |
| **H** | Hide the desk |
| **Esc** | Back to the menu |

Everything is on the desk at the foot of the picture as well, for the mouse and for fingers. `?go=masterclass&batter=gokhale&stroke=drive&view=side&speed=0.25` in the address opens one stroke directly. Nothing here counts towards your career.

## A match from first ball to last

- **Every ball is told in words** over the score bar, and the whole story is on the *Ball by ball* page of the scorecard (**B**). *Settings* can have it read aloud by a voice of your own computer, or turn it off.
- **Everybody plays in a way of his own.** Batters differ in stance, trigger movement, back-lift, footwork and the strokes they trust: 26 kinds, from the leave to the scoop. Bowlers differ in run-up, gather, arm and follow-through.
- **The card says who stood out:** the best stand, the best figures and, at the end, the player of the match.
- **Nothing is lost.** The match is written down on your own computer after every ball. Close the game in the middle of an over, and *Continue* waits at the top of the menu next time, with the same score, ball, pitch, field and tired bowlers.

## Webcam batting

Stand up and play the shots yourself. A plastic or tape-ball bat is ideal; a rolled-up magazine works.

1. Put the laptop or camera at about waist to chest height, two to three metres away. Turn a lamp towards you rather than behind you.
2. Clear the space around you. A full swing needs about two metres on every side.
3. Press **C** (or choose *Webcam batting* in the menu) and allow the camera.
4. Stand inside the green outline, side on, as if the screen were the bowler. The line under the picture tells you what to change.
5. Hold your ready stance for three seconds. The panel then shrinks into the corner, and you are at the crease.
6. Step and swing. Your front or back foot, the height of the swing and its direction choose the stroke, and the speed of the bat sets the power.
7. Raise both hands above your head to pause, and again to carry on. Walk out of the picture and the match waits for you.

| What you do | What he plays |
|---|---|
| Step forward, swing straight | Drive, towards wherever you swing |
| The same, hands finishing high | Over the top; towards cover, inside-out |
| Step back, swing straight | Back-foot punch; with a high finish, flat-batted down the ground |
| Swing flat across the chest | Pull; high for six, stepping in for a front-foot pull, short for a jab |
| Swing flat to the off side | Cut; gently for a late cut, high for an upper cut |
| Roll the wrists to leg | Flick; gently for a glance, high for a pick-up |
| On one knee, swing across | Sweep; high for a slog sweep, gently for a paddle |
| On one knee, flat to the off side | Reverse sweep; high for a switch hit |
| On one knee, lift it gently straight up | Scoop over the keeper |

| Setting | What it does |
|---|---|
| Right- or left-handed | Which way round you stand |
| Swing sensitivity | How big a movement counts as a stroke |
| Arcade Assist | Timing and aim are drawn towards the ball and the gaps |
| Authentic Pro | A little help with timing, none with placement |
| Pure Raw 1:1 | The bat on the screen is the bat in your hands |

Four readings show how well the camera sees you: distance, light, frames per second, and delay. **C** goes back to the keys between any two balls, and everything in the game can be played without a camera.

**100% on-device, zero cloud video.** Pictures from the camera are read in memory, turned into 33 body points, and dropped. They are never sent, recorded or stored. If `npm run fetch:mediapipe` was not run before building, the tracker program and its model (never your video) are downloaded from `cdn.jsdelivr.net` and `storage.googleapis.com` the first time you turn a camera on. Browsers only allow a camera on `https://` or `localhost`.

## What is in it

- **Formats:** Nets, Super Over, T5, T10, T20, One-Day, Target Chase, Tests of one or two innings in whites, the [Test challenge](#test-cricket), and a free walk through the valley. Play one role, both sides (alone or two of you at one keyboard: the keys bowl until the ball is let go, and then they bat), or just watch.
- **Physics:** the ball is stepped 960 times a second with drag, Magnus lift, conventional and reverse swing, seam, wear and dew. The bat is swept through space, so a 160 km/h ball cannot pass through it.
- **Decisions:** run-outs, stumpings, no-balls and leg-before with a review system: an edge detector, ball tracking with umpire's call, and a limited number of reviews.
- **Pictures:** nine cameras, changed at any moment of a ball, television close-ups between balls, replays, wagon wheel, pitch map, beehive, run-rate charts and a full scorecard.
- **Light and weather:** morning dew, midday, golden hour, floodlit dusk and overcast, each changing how the ball swings, seams and bounces. Drizzle wets the paving and the grass, and snow whitens the slopes and the trees.
- **People:** the players have faces of their own, look where the ball is, and show how the game is going: they shout for a wicket, talk between balls, puff out their cheeks after a near miss. The crowd chats, sips tea, claps, and gets to its feet for a six.

## What it needs

Graphics are chosen to suit the machine and can be changed in *Settings*. How each level is built is described in [ARCHITECTURE.md](ARCHITECTURE.md#quality-levels).

| Level | Meant for | Sharpest render scale on a monitor |
|---|---|---|
| Low | Integrated graphics, older laptops | 1.0 |
| Medium | Apple M1, Intel Iris Xe, GTX 1050 | 1.25 |
| High | Apple M1 Pro and M2, RTX 2060, RX 6600 | 1.5 |
| Ultra | Apple M3 Max, RTX 4070 and up, for 4K screens | 2.0 |

These pairings are estimates from the work each level gives the graphics card, not measurements on each machine. If frames come late the game draws a little fewer pixels, and all of them again as soon as there is time. It also remembers how the machine did: left on *Auto*, the next start goes one level up or down if that suits it better. Phones start at Low or Medium, drawn finely enough for their small, sharp screens; the game has not been tried on every phone. 8 GB of memory is enough for Medium; have 16 GB for High and Ultra.

Browsers: a current Chrome, Edge, Firefox, or Safari 17 and newer. For webcam batting any 720p camera with 30 frames a second will do.

## Working on it

| Command | |
|---|---|
| `npm run dev` | The game with live reload; `dev/lab.html` shows single parts of it |
| `npm test` | All unit tests |
| `npm run typecheck` | TypeScript in strict mode |
| `npm run build:web` | `dist-web/` |
| `npm run visual:qa` | Plays the built game in Chromium and photographs it into `artifacts/` |
| `node scripts/film.mjs` | Saves the film as a video; the options are at the top of the file |
| `node --import tsx scripts/soak.ts format=t20 matches=4` | Plays whole matches without a screen and prints the statistics |
| `npm run desktop:dev`, `npm run desktop:build` | The desktop app |

`visual:qa` and `film.mjs` need Playwright, which is not a dependency of the game:

```bash
npm install --no-save playwright && npx playwright install chromium
```

[ARCHITECTURE.md](ARCHITECTURE.md) explains how the pieces fit together.

## Credits

The shapes of the faces and the way they move are made from the [ICT Face Model](https://github.com/USC-ICT/ICT-FaceKit) of the USC Institute for Creative Technologies ([MIT License](public/licenses/ICT-FaceKit.txt)). Bodies, skins, teeth and lashes are made from [MakeHuman](http://www.makehumancommunity.org) base and community assets, released under CC0. Walking, running, throwing and other movement comes from recordings of the Carnegie Mellon University Graphics Lab [Motion Capture Database](http://mocap.cs.cmu.edu), created with funding from NSF EIA-0196217. Body tracking is Google's [MediaPipe](https://ai.google.dev/edge/mediapipe) (Apache 2.0). Fonts are Barlow and Barlow Condensed (SIL Open Font License). Rendering uses three.js, postprocessing, N8AO and three-mesh-bvh. Every sponsor, every face, every player and the four local sides are invented. No real cricketer, team or board has anything to do with this game.
