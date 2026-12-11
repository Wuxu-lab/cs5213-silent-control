# Developer documentation

## Structure

| File | Responsibility |
| --- | --- |
| `openbci_bridge.py` | BrainFlow acquisition, one-channel selection, high-pass filtering, UDP frames |
| `server.mjs` | Loopback HTTP server, static-file allowlist, UDP-to-SSE relay |
| `src/signal.js` | Gesture labels, features, earlier recognizer and simulator |
| `src/control.js` | Active state, signal timeout, grid state, confirmation, cancellation |
| `src/capture.js` | Original calibration and checkpoint handling |
| `src/adaptive-gate.js` | Rest baseline, movement boundaries, release detection |
| `src/personal-model.js` | Dataset validation, splits, collection, revisions and scoring |
| `src/cnn.js` | CNN architecture, fitting, saved weights and inference |
| `src/demo-control.js` | Phrase board and duration-based command mapping |
| `src/model-app.js` | Chinese training UI and local dataset persistence |
| `src/demo-app.js` | English application UI, state persistence and run recording |
| `test/` | Controller, model and server regression tests |

The path is Cyton → Python bridge → local UDP → Node server → browser event stream → features and episode detector → CNN → duration policy → controller → message board. A camera view in the demonstration records the performer; it is not a recognition input.

## Build and run

Use the README commands. `build.mjs` syntax-checks top-level JavaScript and copies `src/` to `dist/`. The server serves only named assets. No frontend bundler or npm dependency installation is needed. Python dependencies are pinned in `requirements.txt`; TensorFlow.js 4.22.0 is included with its license in `src/vendor/`.

Default HTTP and UDP ports are 5213 and 5214. For an isolated copy:

```sh
SILENT_CONTROL_PORT=5313 SILENT_CONTROL_SIGNAL_PORT=5314 npm start
.venv/bin/python openbci_bridge.py --board cyton --port /dev/cu.usbserial-EXAMPLE --channel 1 --signal-port 5314
```

Use `http://127.0.0.1:5313` for that copy. The server checks the Host header against its loopback address and current port. Browser storage is tied to the origin, so a different port requires importing a model again.

## Acquisition protocol

The bridge reads the selected EXG channel at the board's sampling rate and applies an approximately 18 Hz high-pass filter. For Cyton at nominal 250 Hz, it sends 25 samples per frame, roughly ten frames per second, to `127.0.0.1:5214`:

```json
{"samples": [0.1, -0.2, 0.3]}
```

This shortened example shows the envelope; normal Cyton frames contain 25 finite numbers. The server validates frames with `isFrame`, rejects UDP datagrams above 2048 bytes, and relays the sample array as an SSE `data` event at `/signal`. Browser receipt times come from `performance.now()`. There is no hardware sample timestamp in this protocol, so the run recorder cannot establish a precise sensor-to-screen latency measurement by itself.

After a long acquisition gap, the bridge clears buffered samples and resets its filter. The controller stops on invalid input or a one-second sample timeout. The browser polls the timeout every 100 ms, which can add scheduling delay beyond the threshold.

## Data and model

The dataset has `version`, `targets`, `trials`, `locked`, `archives`, and development history. Each trial includes an ID, label, split, features, relative times, and origin. New live trials also contain filtered waveform frames. Splits are `train`, `validation`, and `test`. The six labels are `neutral`, `horizontal`, `vertical`, `confirm`, `cancel`, and `mode`.

The model uses 48 resampled steps with two frame features plus movement duration. Layers are Conv1D(8), average pooling, Conv1D(16), flattening, duration concatenation, Dense(12), dropout(0.2), and five output classes. Rest is handled by the episode detector. There are 5,185 trainable parameters.

`prepareTraining` derives normalization and rest thresholds from training data. Validation selects the saved epoch and output thresholds. Final-test data are excluded from fitting and selection. `restoreDataset` validates records and checks that the locked model fingerprint matches training and validation. A fingerprint is an internal consistency check, not a cryptographic authenticity guarantee.

The current saved dataset has 150 training records, including 25 rest records; 50 incomplete action records remain stored but are excluded from fitting. The five-output CNN uses the remaining 75 action episodes. Thirty validation records support the reported 28/30 result. There are no independent final-test records.

## Storage keys

| Key | Content |
| --- | --- |
| `silent-control-calibration-v1` | Earlier dashboard calibration |
| `silent-control-personal-model-v2` | Current dataset and locked CNN |
| `silent-control-message-board-v1` | Selection, current message, recent messages |
| `silent-control-demo-recording-v1` | Explicit recording checkpoint |

The training page checks for concurrent dataset changes before saving. Import and revision actions download a backup first. Do not rename storage keys without a migration path. Preserve the dataset and model together.

## Change the application

For different phrases, edit `PHRASES` in `src/demo-control.js`. The current grid assumes twelve entries arranged in three rows and four columns. If the dimensions change, update `GridModel`, rendering, and movement tests together.

For another application, keep the accepted command labels and replace the application action behind `GridModel`/`MessageGrid`. Examples could include menu navigation or presentation control. Those integrations are outside the delivered message-board implementation.

Change `DEMO_TIMING` only when changing the demo's duration policy. Keep old model validation results separate from policy evaluation. The pucker/smile family currently requires a top-ranked family member, combined score of at least 0.7, and a 0.2 margin over other classes. Short and long windows then map the family to movement or confirmation.

To modify recognition, update `src/cnn.js` or `src/adaptive-gate.js`, preserve train/validation/test separation, and exercise save/load and streaming tests. A changed architecture needs a compatible saved-model format. Rebuild after source changes.

## Verify a change

Run `npm test` and `npm run build`. Use `node scripts/reproduce-validation.mjs /path/to/personal-demo.json` when a change could affect the saved model. Tests cover timing boundaries, no repeated actions while holding, two-stage confirmation, cancellation, signal loss, data preservation, and exclusion of final-test data from training. Real-user accuracy and timing need labeled recordings; synthetic tests only check the implemented rules.

See `code-review.md` for the release review and `evaluation.md` for P1 acceptance status. Hardware configuration should follow the OpenBCI documents linked in the README.
