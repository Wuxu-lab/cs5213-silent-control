# User guide

## Set up once

Follow the installation and Cyton connection steps in the repository README. Keep the server and acquisition bridge running. Use `http://127.0.0.1:5213` consistently in the same browser. The signal status should show **Cyton connected** and the waveform should change with movement.

The established setup uses one differential EMG channel. The OpenBCI EMG guide specifies the upper and lower N1P pins plus the lower BIAS reference pin. Preserve the setup used for your calibration; adding a cable does not add a recognition channel. Hardware preparation may be assisted. See the manufacturer's linked guides in the README.

## Resume an existing model

1. Open `/model.html` and click **导入备份** (Import backup).
2. Select your exported dataset, or the retained `examples/personal-demo.json` on the original project computer. That personal backup is excluded from GitHub. Importing saves a backup of the current dataset first.
3. Open `/demo.html`. A loaded model and live signal are required for activation.
4. Relax for a moment so the resting level settles. Use **Activate** for assisted setup, or perform the mode gesture.

The application currently labels this control policy **Timing trial**. The earlier validation result describes the base CNN; the final timing policy has separate behavior.

## Make a complete selection

| Step | What to do | What should happen |
| --- | --- | --- |
| Activate | Pucker left then right for at least 2 s, then relax, or click Activate | The status changes to Active |
| Move right | Briefly pucker left for 0.3–1 s, then relax | The highlight advances one column |
| Move down | Pucker forward, then relax | The highlight advances one row |
| Choose | Smile for 1.8–3 s, then relax | A confirmation dialog names the selected phrase |
| Cancel | Briefly open your mouth, then relax | The dialog closes; the displayed message stays unchanged |
| Commit | Choose again, relax, then give a second 1.8–3 s smile | The selected phrase appears in the message area |
| Stop | Repeat the mode gesture or click Stop | Control becomes Inactive; the message stays visible |

Allow about one second of relaxation between actions. While a confirmation dialog is open, finish or cancel it before moving. A single continuous smile cannot both open the dialog and commit the message. Movement wraps within its row or column, so every tile remains reachable.

## Collect and train for a new user

The training page provides visual cues in Chinese. These are the controls used in order:

| Button | Meaning |
| --- | --- |
| 采集训练数据 | Collect training data |
| 开始本次采集 | Start this trial |
| 暂停采集 | Pause collection |
| 采集验证数据 | Collect validation data |
| 训练并固定 CNN | Train and lock the CNN |
| 采集最终测试数据 | Collect final-test data |
| 下载数据与模型备份 | Download dataset and model |
| 导入备份 | Import a backup |
| 增加一轮训练数据 | Add a training round |
| 将旧练习加入训练集 | Add archived legacy practice to training |

1. Collect training examples for rest and five gestures. The progress table shows the current target; fresh datasets normally require 20 per class. Imported datasets may use a different target.
2. For each prompt, start the trial, rest during preparation, perform the movement, and relax at the release cue. Repeat a trial if the signal drops. Completed trials are saved.
3. Collect five validation trials per class, then train and lock the CNN. The model and validation result are saved together.
4. Open the demo to try the trained model. For an independent evaluation, collect ten final-test trials per class after locking. The current project backup has not completed this final test.
5. Download a backup. To improve a model later, use Add a training round. This archives the old model and results and starts a revision; new validation and final-test data are needed.

Use the same comfortable movements and sensor placement throughout a dataset. The recorded training cues and the demo's short/long timing rules serve different stages; do not label replay of old trials as a new live evaluation.

## Save a demonstration

On the demo page, click **Record run**, perform the sequence, then click **Finish & save**. Recording stops automatically at five minutes. The JSON file contains waveform frames, recognized gestures, timing rules, and message state. It is separate from the screen recording used in the presentation. Predictions in a run file do not provide ground-truth accuracy labels.

## End the session

Click **Stop**, finish any recording, and export a dataset backup if it changed. Close the browser pages and stop both terminal processes with Ctrl+C. Turn off the board. The browser keeps saved calibration and messages until its site data is cleared.
