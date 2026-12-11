# Silent Control System

Silent Control uses facial movements to operate a 3 × 4 grid. Use one channel from an OpenBCI Cyton, or try the same controls with the simulator.

## Run the dashboard

Use Node.js 20 or later. From the project folder, run the following commands in order.

```sh
npm run build
npm test
npm start
```

Open the dashboard at [127.0.0.1:5213](http://127.0.0.1:5213/).

## Personal CNN and application demo

Use [Training](http://127.0.0.1:5213/model.html) to collect data and [Message board](http://127.0.0.1:5213/demo.html) to run the application. Both pages use the same local Cyton connection. The original dashboard remains available at `/`.

The training page copies the earlier 30 training examples into a separate dataset and archives the earlier 30 practice trials. It leaves the original calibration unchanged. For each of the six classes, collect 20 training trials, five new validation trials and ten new final-test trials. With five earlier examples per class, this requires 90 new training trials, 30 validation trials and 60 final-test trials. The Chinese training page also offers **将旧练习加入训练集** to copy the 30 archived practice trials into training. It keeps the original archive and skips duplicates. On December 10 this brought the current dataset to 150 training trials (25 per class); new validation and final-test trials stay separate. Collection is balanced across classes with random order within each round. Pause whenever needed; completed trials save in this browser. Download a backup with **Save dataset & model**.

Click **Collect training**, then **Start trial** for each prompt. Relax during preparation, perform the prompted movement, and relax at the release cue. After training collection, collect validation trials and click **Train & lock CNN**. The final test becomes available once the model is locked. A trained model can be used immediately in practice mode. Independent-test status requires at least 90% overall, at least 8/10 in every class, and no commands during the rest trials. Practice mode is explicitly marked as not independently tested. Rejected and missed gestures count as errors. Rest trials measure false commands over their recorded duration, not all-day reliability.

The CNN uses 48 resampled time steps of the two stored frame features: log amplitude and waveform variation. Gesture duration is a separate input. Its layers are Conv1D(8, kernel 5), average pooling, Conv1D(16, kernel 3), flatten, duration concatenation, Dense(12), dropout(0.2), and a five-class output. There are 5,185 trainable parameters. Rest and release detection run before classification. The CNN detector estimates the current resting amplitude from the first eight frames, then updates it during rest. It normalizes amplitude to that baseline and waits 650 ms of rest before releasing a gesture, so a short pause between the left and right portions stays inside one movement. New capture windows retain two seconds after the release cue. Training examples ending with at least 200 ms of recorded rest can supply an action segment even if the recording ends before the detector releases it. Validation and final testing use the streaming detector without appending or inventing samples. A short mode gesture, a low output score or two similar output scores results in rejection. Output scores are not calibrated probabilities.

Normalization and the rest threshold use training data only. Adam trains for up to 120 epochs, with validation loss selecting the saved epoch and early stopping. Validation trials also select the output-score and margin thresholds. Final-test trials never enter training or threshold selection. **Add training round** archives the previous model and evaluation, adds five training trials per class, and requires fresh validation and test trials. Trials with missing samples are repeated. Training examples without one complete movement are retained in the dataset and listed as excluded from fitting.

New trials save the filtered waveform received from the bridge, frame features and relative timestamps. Earlier trials contain features only. The browser stores the dataset and model together; export a file backup before changing computers or clearing browser data. TensorFlow.js 4.22.0 is bundled locally, so training does not upload data or require a CDN. Its package integrity and license are in `src/vendor/`.

The message board loads the current trained model and has no training controls. It displays whether the model meets the independent-test target or is being tried in practice mode. Choose a phrase with the two movement gestures. Pucker left for 0.3–1 second to move right. Smile for 1.8–3 seconds, then relax to open confirmation; repeat to display the phrase. A brief mouth opening cancels. Messages stay on the screen. **Record run** saves received waveform frames and recognized gestures for up to five minutes; **Finish & save** downloads the run. These event logs do not have ground-truth labels and are not accuracy measurements.

The expanded project has 39 automated tests, including model save/restore, training/test separation, dropped samples, rejection scoring and message confirmation. Synthetic training checks exercise the implementation; real performance remains to be measured with fresh user trials. The original P3 ZIP and PDF describe the earlier version.

Implementation references: [TensorFlow.js models and layers](https://www.tensorflow.org/js/guide/models_and_layers), [saving models](https://www.tensorflow.org/js/guide/save_load), and [avoiding data leakage](https://scikit-learn.org/stable/common_pitfalls.html#data-leakage).

## Try the simulator

1. Select **Simulation** and click **Calibrate simulator**.
2. Click **Short mode hold**. Control stays off. Click **Mode Toggle** to turn it on.
3. Move around the grid. Click **Confirm** to open a dialog. Click **Confirm** again to mark or unmark the cell, or **Cancel** to close the dialog.
4. Set **Test signal** to **Pause samples** to check that control turns off. It stays off when samples resume.

## Connect a Cyton

Use an 8-channel Cyton, its USB receiver, and battery power. For channel 1, connect the two measurement leads to the upper and lower N1P pins. Connect the reference lead to the lower BIAS pin. If a spare lead stays plugged into the other BIAS pin, insulate and secure its free end. Keep electrode placement fixed during calibration and use. [Cyton setup](https://docs.openbci.com/GettingStarted/Boards/CytonGS/) · [EMG wiring](https://docs.openbci.com/GettingStarted/Biosensing-Setups/EMGSetup/)

On macOS with Python 3.12, set up the acquisition bridge once.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
```

Plug in the receiver, switch the board to **PC**, and find its port with `ls /dev/cu.*`. Close any OpenBCI GUI session that uses the port. In the command below, replace the example port with yours.

```sh
.venv/bin/python openbci_bridge.py --board cyton --port /dev/cu.usbserial-EXAMPLE --channel 1
```

The bridge turns off the unused channels and reads channel 1 at a nominal 250 Hz. Add `--check` to check the connection and exit. Restart the bridge if the board has been switched off and back on.

## Calibrate and run a live demo

Select **OpenBCI** and watch the waveform while resting and moving. Click **Start live calibration**. Follow the on-screen cues for five examples and five practice trials per gesture and for neutral. Once each class reaches 4/5, use the mode gesture to turn control on. The **Activate** and **Stop** buttons are also available.

Use **Pause calibration** to take a break. Check **Save progress in this browser** to resume after reloading. The saved trials contain only recognition features and relative times. To change a movement, edit its cue and select **Continue calibration** or **Check or retry calibration**. The dashboard keeps the other completed trials. It also saves a backup before the first replacement.

Start at A1 and relax between gestures.

1. Pucker left, then right. Keep the movement going for at least two seconds, then relax. The dashboard shows **Active**.
2. Pucker left to go to A2, then pucker forward to go to B2.
3. Smile to open the dialog. Open your mouth briefly to cancel.
4. Smile to reopen the dialog. Relax and smile again to mark B2.
5. Repeat the left-to-right pucker. Check that B2 is still marked and control shows **Inactive**.

## How it works

The Python bridge filters the signal and sends the browser 25 samples at a time. The recognizer compares the shape of each gesture with the calibration examples, then waits for the user to relax before sending another command. The controller checks the mode and the signal before changing the grid. Control turns off if samples stop.

The original project included 23 automated tests for calibration, gesture timing, the grid, signal loss, saved trials, and the connection between the bridge and browser. The PDF shows the result of the live run.

The previous model was continued from the saved weights with a 300-epoch limit, learning rate 0.001 and 35-epoch early-stopping patience. It stopped after 105 additional epochs and selected epoch 70 of that run. Validation improved from 27/30 to 28/30. The original and continued models are retained in the dataset history. These are validation scores after model selection, not independent-test results.

The message board now uses the earlier 28/30 CNN with separate timing rules: a 0.3–1 second pucker/smile-family movement moves right; a 1.8–3 second movement chooses or confirms. Durations between the two ranges, below 0.3 seconds or above 3 seconds are rejected for this family. The CNN must rank Horizontal or Confirm first, their combined score must reach 0.7, and it must exceed every other class by at least 0.2. This lets duration resolve confusion within the pair; it also means a short smile can move right and a sustained left pucker can confirm. Other predicted gesture families keep their existing decisions. Commands still wait for relaxation, and displaying a message still requires two confirmations.

These timing rules apply only to the application demo. The 180 stored trials, training labels, CNN weights and earlier scores remain separate from the new control policy. The demo shows elapsed movement time and saves the policy, scores and original decision in run recordings. The displayed 28/30 is the earlier CNN validation result, not accuracy for the changed timing rules. The stricter amplitude-augmented candidate remains in a backup; it was withdrawn after the user reported missed left puckers. Live performance of the new timing policy has not yet been measured.
