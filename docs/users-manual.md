# User's manual

## Pages and use cases

| Use case | Page and controls | Outcome |
| --- | --- | --- |
| UC1 Activate | Demo: mode gesture or Activate | Enables commands when a model and signal are available |
| UC2 Deactivate | Demo: mode gesture or Stop | Blocks application commands and closes a pending action |
| UC3 Navigate | Demo: brief left pucker; forward pucker | Moves the highlight right or down with wraparound |
| UC4 Confirm | Demo: two separate sustained smiles | First opens confirmation; second displays the phrase |
| UC5 Cancel | Demo: brief mouth opening | Closes confirmation without replacing the prior message |
| UC6 Calibrate and test | Training page | Collects labeled examples, trains, validates, and stores a model |

The original dashboard at `/` retains the simulator and earlier five-example/five-practice calibration workflow. Its marked-cell interface differs from the message board. Instructions for those two versions should not be mixed.

## Read the screen

**Cyton connected** means valid frames are arriving. **Waiting for Cyton** means the stream is unavailable. A changing waveform alone does not establish good recognition; gesture feedback shows the accepted command or reason for rejection.

**Active** accepts navigation and selection. **Inactive** accepts a valid mode gesture while suppressing other commands. A new session starts inactive. Signal loss also stops control, and reconnection does not automatically reactivate it.

**Selection pending** means confirmation is open. Movement waits until that choice is confirmed or cancelled. The message area shows only a committed phrase. Recent messages retain the latest eight entries.

**Timing trial** means the model is loaded with the demo's duration policy. The earlier 28/30 validation result is displayed with its scope. The current page does not claim independently measured accuracy for this policy.

## Timing and recognition

- A pucker/smile-family movement lasting 0.3–1 s maps to a rightward step.
- A movement in that family lasting 1.8–3 s maps to confirmation.
- Holds between these ranges, shorter than 0.3 s, or longer than 3 s are rejected for that family.
- A short smile may move right; a long left pucker may confirm. Duration distinguishes these commands after recognition identifies the gesture family.
- Mode toggle requires a recognized left/right sequence held for at least two seconds and released.
- Allow roughly one second of rest between gestures. The detector waits for release before issuing an action.

The display is silent. It shows phrase content, so someone looking at the screen can read the selected message.

## Data and backups

| Item | Storage and retention |
| --- | --- |
| Dataset, labels, validation results, model weights | Browser local storage; exported with Download dataset and model |
| New training recordings | Filtered waveform frames, features, and relative times are saved in the dataset |
| Earlier imported examples | May contain features without waveform samples |
| Selected tile and recent messages | Browser local storage; restored on the next visit |
| Explicit Record run session | Local recording checkpoint about every five seconds; download on Finish & save |
| Ordinary live waveform | A short in-memory display buffer unless collection or recording is active |

The application sends signal frames between the Python bridge, local server, and browser on the same computer. TensorFlow.js is bundled locally. Exported files contain recorded signal data and should be treated as personal session files.

To transfer a model, export it, use Import backup on the new machine, and open the demo at the same local origin. `localhost` and `127.0.0.1` have separate browser storage. Browser profiles and private windows also have separate storage.

To remove data, first download anything you need, then clear site data for `127.0.0.1:5213` in the browser. There is no application-wide delete-all button. Removing browser data does not delete files already downloaded.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| Page cannot open | Start the server from the repository folder; check port 5213 |
| Missing dashboard files | Run the build step from the README, then restart |
| Port already in use | Close the earlier project server or bridge before starting another |
| Waiting for Cyton | Check the receiver port, board power and PC mode; close OpenBCI GUI; restart the bridge |
| Activate is disabled | Wait for valid samples and load a trained model on the training page |
| Training needed after changing browsers | Import the saved dataset in that browser and use the same origin |
| A gesture is rejected | Relax, check contact, and repeat within the displayed duration range |
| Left pucker moves inconsistently | Keep it within 0.3–1 s; avoid intermediate holds; relax fully |
| Grid stops while a dialog is open | Confirm or cancel the pending selection first |
| Signal returns but control stays off | Reactivate deliberately; this is the intended behavior |
| Save failed or storage full | Keep the page open, download the current backup, then free storage |
| Another tab updated the dataset | Download the current page's backup before refreshing; use one training tab |
| Collection was interrupted | Completed trials remain; repeat the interrupted trial |
| Model no longer matches its data | Import an intact backup or start a proper revision; do not edit saved labels by hand |
| An unfinished run is offered | Use Save earlier run before starting another recording |

## Existing scope

The implementation controls its own message board. Menu navigation, media playback, and presentation controls are possible future mappings, not installed operating-system commands. Electrode setup can require assistance. Reliable performance for a different user requires that user's own calibration.
