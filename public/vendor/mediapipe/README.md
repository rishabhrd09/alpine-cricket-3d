# Body tracking files

The webcam batting mode follows the player with Google's MediaPipe Pose Landmarker. Its runtime and models are large, so
they are not kept in git. Fetch them once after cloning, and before any build that should ship with body tracking:

    npm run fetch:mediapipe                # the small model, good for every computer
    npm run fetch:mediapipe -- --full      # the larger model: steadier, needs a fast computer
    npm run fetch:mediapipe -- --all       # both
    npm run fetch:mediapipe -- --check     # verifies what is here, downloads nothing

| File | Bytes | From |
| --- | ---: | --- |
| `vision_bundle.mjs` | 136,993 | `@mediapipe/tasks-vision` 0.10.35, npm registry |
| `wasm/vision_wasm_module_internal.js` | 322,082 | the same package |
| `wasm/vision_wasm_module_internal.wasm` | 11,153,641 | the same package |
| `pose_landmarker_lite.task` | 5,777,746 | `storage.googleapis.com/mediapipe-models` |
| `pose_landmarker_full.task` | 9,398,198 | the same, only with `--full` or `--all` |

Every file is checked against a SHA-256 written into `scripts/fetch_mediapipe.mjs`. `manifest.json` is written last, when
all of them have passed; the game takes this folder for installed only if the manifest is there and names its files. Only
the ES module build of the runtime is fetched, because the model runs in a module worker.

## If the files are missing

The game then asks two servers for them the first time the camera is switched on: `cdn.jsdelivr.net` for the runtime and
`storage.googleapis.com` for the model. It checks the same SHA-256 before it runs anything. If that fails too, the camera
still works with simple motion tracking, which names fewer strokes and follows a long prop better than bare hands; the
panel says so and offers another try.

## Privacy

The model runs on the player's computer. Camera pictures are looked at in memory, one at a time, and released; none is
stored or sent anywhere, whichever way the files above were obtained.

## Licence

MediaPipe and its pose models are published by Google under the Apache License 2.0.
