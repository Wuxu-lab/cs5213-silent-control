# Evaluation and acceptance evidence

CS 5213 P4, December 10, 2026. Team: Xu Wu, Yiming Liu, Kepeng Zhou.

## Working product

A fresh clone from GitHub built successfully using the README commands. All 39 tests passed. The clone started without `dist/`, a Python environment, or personal calibration data. The server returned HTTP 200 for the original dashboard, training page, demo page, and local TensorFlow bundle; an unknown route returned 404. A BrainFlow synthetic-board check received 252 packets in one second. This verifies the bridge software path without claiming a new physical-board measurement.

The current presentation contains a 55.33-second screen recording. Inspected frames show the following states:

| Video time | Observed state |
| --- | --- |
| 0:00 | Cyton connected; Inactive; Yes selected |
| 0:05 | Active; Mode Toggle feedback shown |
| 0:10 | No selected, one column right of Yes |
| 0:20 | I feel comfortable selected in the next row |
| 0:24 | Cancel feedback is visible; this frame alone does not establish dismissal of a pending dialog |
| 0:38 | I need a break selected; confirmation dialog open |
| 0:42 | I need a break displayed; dialog closed |
| 0:54 | Inactive with Mode Toggle feedback; final message retained |

These observations support the recorded activation, navigation, confirmation, and deactivation sequence. Current cancellation behavior is covered by the automated message-board test. The retained P3 report also documents cancellation in the older grid version. The video is a demonstration, not a set of labeled accuracy trials.

## Saved model result

Replaying the earlier CNN on the saved validation set reproduced 28 correct trials out of 30 (93.3%). Action trials alone were 23/25. Confirm and Cancel each had one missed or rejected trial. Rest produced zero accepted commands over 19.748 seconds of recorded validation rest.

| Class | Correct / total |
| --- | --- |
| Rest | 5/5 |
| Horizontal movement | 5/5 |
| Vertical movement | 5/5 |
| Confirm | 4/5 |
| Cancel | 4/5 |
| Mode toggle | 5/5 |

The dataset has 150 training records and 30 validation records. Fifty incomplete action records remain saved and are excluded from fitting. Twenty-five training rest records establish the baseline; 75 action episodes train the five-output CNN. Validation selected the model and thresholds. There are zero independent final-test records. The final application's duration rules were introduced later, so 93.3% is not their measured accuracy.

Reproduction: `node scripts/reproduce-validation.mjs /path/to/personal-demo.json` using the locally retained backup. Evidence: `evidence/validation-replay.json` and the locally retained `examples/personal-demo.json` (excluded from GitHub).

## P1 requirements

“Implemented” describes observed code or behavior. “Partial” identifies a scope change or a missing part of the original acceptance protocol.

| ID | Current result | Evidence / boundary |
| --- | --- | --- |
| FR-01: five gestures plus neutral | Implemented; earlier validation 28/30 | Saved model replay; final timing policy needs its own labeled result |
| FR-02: deterministic commands and wraparound | Implemented with revised mapping | Grid and timed-policy tests; pucker/smile family now separated by duration |
| FR-03: neutral feedback without message content | Changed scope | Active state and gesture feedback exist; message board intentionally displays phrases |
| FR-04: start inactive, deliberate mode change | Partial acceptance evidence | Mode and inactive-suppression tests pass; video shows mode changes; five-minute real-user inactive rest trial not recorded |
| FR-05: calibration plus 4/5 practice gate | Changed scope in CNN demo | Original dashboard enforces per-class practice; current demo permits practice with a trained model before independent testing |
| FR-06: one command per episode, neutral release | Implemented | Hold and streaming tests pass; CNN release gate is 650 ms |
| FR-07: stop on signal loss, stay stopped after return | Implemented logic; exact deadline not measured | One-second threshold plus 100 ms polling; regression tests cover logical timeout and no auto-reactivation |
| FR-08: silent hands-free operations after setup | Implemented commands; demonstrated in part | Video shows main path; cancellation covered by current automated test; no audio output in code |
| CON-01: exactly one EMG channel | Implemented | Channel-1 bridge and one-channel relay test; camera excluded from recognition |
| CON-02: local processing and consent-based retention | Partial | Loopback transport and local model; Record run is explicit; training waveforms auto-save without separate session-consent dialog |

## Nonfunctional evaluation

| Target | Finding |
| --- | --- |
| NFR-01: 95% of correct gestures within 500 ms after release | Not met by current design: the configured release delay is 650 ms before inference/rendering. No measured end-to-end percentile is claimed. |
| NFR-02: at least 90% held-out accuracy, at least 80% recall per gesture | Earlier validation meets these numerical thresholds, but model selection used that set. No independent acceptance pass is claimed. |
| NFR-03: at most one unintended command in five active rest minutes | Synthetic five-minute rest test passes. Recorded validation rest is only 19.748 s. The real-user five-minute criterion is not established. |

## External user trial

One student outside the three-person team followed the same operating steps, according to the project owner's report. The participant is recorded anonymously as Student A. Student A completed movement, cancellation, and confirmation, according to the project owner. No timing measurements, repeated-trial counts, or separate qualitative comments were recorded. This informal task-completion check is not counted as a labeled accuracy experiment.

## Automated checks

39 tests passed: 22 controller/calibration checks, 16 model/application checks, and one server relay check. The test suite includes original-dashboard behavior as well as the CNN and message-board additions. Synthetic training checks exercise the implementation. They do not estimate a person's gesture accuracy.

Fresh-clone evidence: `evidence/fresh-clone.json`, `evidence/fresh-clone-build.txt`, `evidence/fresh-clone-tests.txt`, and `evidence/fresh-clone-start.txt`. Earlier local-copy evidence: `evidence/tests.txt`, `evidence/build.txt`, `evidence/clean-start.json`, and `evidence/synthetic-bridge.txt`. The implementation review is in `code-review.md`.
