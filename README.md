# Silent Control

A facial EMG interface built for CS 5213 by Xu Wu, Yiming Liu, and Kepeng Zhou.

One OpenBCI Cyton channel supplies muscle signals. A personal CNN and movement-duration rules turn them into navigation, confirmation, cancellation, and mode commands. The application is a 3 × 4 message board. The same commands could be mapped to other computer operations; this release controls the message board only.

## Start the application

Install Node.js 20 or later. The hardware bridge also needs Python 3.12 and BrainFlow. The JavaScript application has no packages to install: TensorFlow.js is included in `src/vendor/`.

Clone the repository, then enter its folder:

```sh
git clone https://github.com/Wuxu-lab/cs5213-silent-control.git
cd cs5213-silent-control
```

The repository is private; use a GitHub account with access. From the repository folder:

```sh
npm run build
npm test
npm start
```

Keep the server terminal open. Use these exact addresses so the pages share the same browser storage:

| Page | Address | Purpose |
| --- | --- | --- |
| Application demo | http://127.0.0.1:5213/demo.html | Select and display a phrase |
| Training | http://127.0.0.1:5213/model.html | Collect examples, train, import or export a model |
| Original dashboard | http://127.0.0.1:5213/ | Try the simulator or earlier calibration workflow |

The training page is Chinese; the application demo and original dashboard are English. The user guide translates the training buttons.

## Try it without the board

Open the original dashboard, select **Simulation**, and click **Calibrate simulator**. Use **Mode Toggle**, the movement buttons, **Confirm**, and **Cancel**. Confirm once to open a pending selection and again to commit it. **Pause samples** tests signal loss. This simulator exercises the original grid; it does not measure real gesture recognition or operate the CNN message board.

## Connect the Cyton

Use the Cyton, its USB receiver, and battery supply. Keep the established electrode placement consistent with calibration. Follow the [OpenBCI Cyton setup](https://docs.openbci.com/GettingStarted/Boards/CytonGS/) and [EMG connections](https://docs.openbci.com/GettingStarted/Biosensing-Setups/EMGSetup/) for hardware preparation. Close OpenBCI GUI before using the bridge.

In a second terminal, from the repository folder:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
ls /dev/cu.*
.venv/bin/python openbci_bridge.py --board cyton --port /dev/cu.usbserial-EXAMPLE --channel 1
```

Replace the example port with the receiver's port. Plug in the receiver before switching the board to **PC**. The bridge reads channel 1 and disables unused channels. Leave both terminals running. On Windows, use the receiver's `COM` port and `.venv\Scripts\python.exe`.

## Restore the saved personal model

On the training page, click **导入备份** (Import backup) and choose your saved personal dataset. The app backs up an existing dataset before replacing it. Open the demo page in the same browser and at the same host and port. Relax until the signal is connected, then click **Activate** or use the mode gesture.

The project's saved model belongs to its personal setup. Another user should collect their own examples using the [user guide](docs/user-guide.md). A saved model lets the original user resume without repeating collection; a new computer still needs the import step.

| Movement | Application action |
| --- | --- |
| Brief left pucker, 0.3–1 s | Move one column right; wrap at the edge |
| Pucker forward | Move one row down; wrap at the bottom |
| Smile, 1.8–3 s, then relax | Open confirmation; repeat separately to display the phrase |
| Brief mouth opening | Cancel the pending selection |
| Left then right pucker, at least 2 s, then relax | Toggle active/inactive |

Relax for about one second between actions. The timing rule resolves the pucker/smile family by duration, so a brief smile can also move right and a long left pucker can confirm.

## Documentation and evidence

- [User guide](docs/user-guide.md): setup and a complete first run.
- [User's manual](docs/users-manual.md): controls, messages, saved data, and troubleshooting.
- [Developer documentation](docs/developer-guide.md): architecture, data formats, and extension points.
- [Evaluation and P1 requirements](docs/evaluation.md): results and acceptance status.
- [Implementation review](docs/code-review.md): findings and their disposition.
- [P4 report](docs/P4-report.pdf): final report with demonstration screenshots.
- [Evidence](docs/evidence/): build output, 39 passing tests, clean-start checks, and model replay.

To reproduce the earlier CNN validation result:

```sh
node scripts/reproduce-validation.mjs /path/to/personal-demo.json
```

With the project owner's retained backup, it reproduces **28/30** on the saved validation set. Raw calibration data are kept outside GitHub. Validation selected the model and thresholds. This score predates the demo's duration rules and is not an independent test of the final controls. The saved dataset contains 150 training trials, 30 validation trials, and no final-test trials.

## Local data

Training and model data save in the browser. Export a backup before clearing browser storage or changing machines. **Record run** explicitly starts a waveform-and-command recording, and **Finish & save** downloads it. The server and bridge use loopback connections. See the manual for exactly which records persist.

The earlier P3 report is retained under `docs/history/`. The current report describes the CNN message-board version.
