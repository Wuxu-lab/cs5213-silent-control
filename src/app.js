import { LiveCapture, calibrationCheckpoint, restoreCalibration } from "./capture.js";
import { ControlController, SIGNAL_TIMEOUT_MS } from "./control.js";
import { FRAME_MS, GESTURES, isFrame, NEUTRAL } from "./signal.js";
import { SyntheticAcquisition } from "./signal.js";

const byId = id => document.getElementById(id);
const control = new ControlController();
const source = byId("source");
const wave = byId("wave");
const pen = wave.getContext("2d");
const names = new Map([[NEUTRAL, "Neutral"], ...GESTURES.map(gesture => [gesture.key, gesture.label])]);
const checkpointKey = "silent-control-calibration-v1";
const backupKey = "silent-control-calibration-backup-v1";
const keepCalibration = byId("keep-calibration");
const calibrationIntro = "For each gesture and for rest, collect five examples and do five practice trials.";
const prompts = new Map();
const rows = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const cells = [];
const buttons = [];
const canvasHistory = [];
let stream;
let timeout;
let capture;
let liveCapture = new LiveCapture();
let capturedMotions = new Map();
let liveOutcome;
let storedCheckpoint = null;
let backupUrl;
let checkpointNotice = "Save your trials to resume after reloading.";

try {
  storedCheckpoint = localStorage.getItem(checkpointKey);
  const saved = restoreCalibration(storedCheckpoint);
  if (saved) {
    liveCapture = saved.capture;
    capturedMotions = saved.motions;
    keepCalibration.checked = true;
    checkpointNotice = liveCapture.count
      ? `Restored ${liveCapture.count} trials.`
      : "Saving is on.";
    showBackup(localStorage.getItem(backupKey));
  }
} catch {
  checkpointNotice = "Could not load saved trials.";
}
let notice = "";
let displayedFeedback = "";
let displayScale = 1;

function replaceText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function cellLabel(index) {
  return rows[Math.floor(index / control.grid.columns)] + (index % control.grid.columns + 1);
}

for (let index = 0; index < control.grid.rows * control.grid.columns; index++) {
  const cell = document.createElement("div");
  const label = document.createElement("span");
  const mark = document.createElement("span");
  cell.className = "cell";
  mark.className = "mark";
  mark.setAttribute("aria-hidden", "true");
  label.textContent = cellLabel(index);
  cell.append(label, mark);
  cells.push({ cell, mark });
  byId("grid").append(cell);
}

function setStatus(id, status, text) {
  const pill = byId(id);
  pill.dataset.status = status;
  replaceText(pill.lastElementChild, text);
}

function paint() {
  const { width, height } = wave;
  pen.clearRect(0, 0, width, height);
  pen.strokeStyle = "#29504c";
  pen.lineWidth = 1;
  pen.beginPath();
  for (let x = 0; x < width; x += width / 12) {
    pen.moveTo(x, 0);
    pen.lineTo(x, height);
  }
  for (let y = height / 6; y < height; y += height / 6) {
    pen.moveTo(0, y);
    pen.lineTo(width, y);
  }
  pen.stroke();

  const maximum = Math.max(source.value === "live" ? 4 : 0.08, ...canvasHistory.map(Math.abs));
  displayScale = Math.max(maximum, displayScale * 0.96);
  pen.strokeStyle = "#88f2bf";
  pen.lineWidth = 2;
  pen.beginPath();
  canvasHistory.forEach((value, index) => {
    const x = width * (index + 160 - canvasHistory.length) / 159;
    const y = height * (0.5 - 0.43 * value / displayScale);
    if (index === 0) pen.moveTo(x, y);
    else pen.lineTo(x, y);
  });
  pen.stroke();
}

function drawGrid() {
  const { grid } = control;
  cells.forEach(({ cell, mark }, index) => {
    const selected = grid.selected === index;
    cell.classList.toggle("is-selected", selected);
    cell.setAttribute("aria-label", cellLabel(index) + (selected ? ", selected" : "")
      + (grid.marked.has(index) ? ", marked" : ""));
    replaceText(mark, grid.marked.has(index) ? "✓" : "");
  });
  replaceText(byId("selected-cell"), grid.selected === null ? "No selection" : "Selected " + cellLabel(grid.selected));
  replaceText(byId("marked-count"), `${grid.marked.size} marked`);
  const dialog = byId("confirmation");
  dialog.hidden = grid.pending === null;
  if (!dialog.hidden) {
    const cell = cellLabel(grid.pending);
    replaceText(byId("confirm-title"), grid.marked.has(grid.pending)
      ? `Unmark ${cell}?`
      : `Mark ${cell}?`);
  }
  replaceText(byId("action"), control.action === "Confirmation opened" ? "" : control.action);

  const pairs = control.feedback.map(({ gestureId, commandId }) => gestureId + " / " + commandId);
  if (displayedFeedback !== pairs.join(",")) {
    displayedFeedback = pairs.join(",");
    const tags = (pairs.length ? pairs : ["Waiting for a command"]).map(text => {
      const span = document.createElement("span");
      span.className = pairs.length ? "pair" : "empty";
      span.textContent = text;
      return span;
    });
    byId("feedback").replaceChildren(...tags);
  }
}

function showBackup(raw) {
  if (backupUrl) URL.revokeObjectURL(backupUrl);
  backupUrl = raw ? URL.createObjectURL(new Blob([raw], { type: "application/json" })) : undefined;
  const link = byId("download-calibration-backup");
  if (backupUrl) link.href = backupUrl;
  else link.removeAttribute("href");
  byId("calibration-backup").hidden = !backupUrl;
}

function preserveBeforeRecollection() {
  if (!keepCalibration.checked || !liveCapture.count) return true;
  try {
    if (localStorage.getItem(checkpointKey) !== storedCheckpoint) {
      checkpointNotice = "Another tab saved changes. Your trials are still open here.";
      return false;
    }
    let backup = localStorage.getItem(backupKey);
    if (!backup) {
      backup = calibrationCheckpoint(liveCapture, capturedMotions);
      localStorage.setItem(backupKey, backup);
    }
    showBackup(backup);
    return true;
  } catch {
    checkpointNotice = "Backup failed. Your completed trials are still open here.";
    return false;
  }
}

function saveCheckpoint() {
  try {
    if (localStorage.getItem(checkpointKey) !== storedCheckpoint) {
      checkpointNotice = "Another tab saved changes. Your trials are still open here.";
      return;
    }
    if (keepCalibration.checked) {
      const motions = capturedMotions.size ? capturedMotions : new Map(
        GESTURES.map(({ key, motion }) => [key, prompts.get(key).value.trim() || motion]),
      );
      const next = calibrationCheckpoint(liveCapture, motions);
      localStorage.setItem(checkpointKey, next);
      storedCheckpoint = next;
      checkpointNotice = `Saved ${liveCapture.count} trials in this browser.`;
    } else {
      localStorage.removeItem(checkpointKey);
      localStorage.removeItem(backupKey);
      storedCheckpoint = null;
      showBackup(null);
      checkpointNotice = "Saving is off. Your trials are still open here.";
    }
  } catch {
    checkpointNotice = "Saving failed. Keep this tab open to continue.";
  }
}

function drawSetup(now) {
  const live = source.value === "live";
  const valid = control.monitor.status === "valid";
  const ready = control.ready;
  const badge = byId("calibration-badge");
  badge.dataset.ready = String(Boolean(control.pipeline.profile));
  replaceText(badge, control.pipeline.profile ? "Calibrated" : "Uncalibrated");
  replaceText(byId("channel-note"), live ? "OpenBCI · Single channel" : "Simulated channel");
  replaceText(byId("setup-message"), !valid
    ? live ? "Connect the Cyton to resume the signal." : "Resume the test signal to continue."
    : notice || (ready ? "Use Mode Toggle or click Activate." : "Calibrate before using gestures."));
  const calibrate = byId("calibrate");
  replaceText(calibrate, !live ? "Calibrate simulator"
    : !liveCapture.count ? "Start live calibration"
      : liveCapture.complete ? "Check or retry calibration" : "Continue calibration");
  calibrate.disabled = !valid || Boolean(capture);
  byId("activate").disabled = !ready || control.active;
  byId("stop").disabled = !control.active;
  byId("simulation").hidden = live;
  byId("live").hidden = !live;

  if (!live) {
    byId("short-cancel-row").hidden = true;
    const playing = simulated.replay;
    const readyForReplay = ready && !playing && control.gate.armed;
    for (const button of buttons) button.disabled = !readyForReplay;
    replaceText(byId("replay-status"), playing ? "Playing…"
      : ready && !control.gate.armed ? "Waiting for rest"
        : ready ? "Ready for playback" : "Calibrate the simulator first");
    return;
  }

  replaceText(byId("checkpoint-status"), checkpointNotice);
  const failedCancel = (liveOutcome?.results.get("cancel")?.correct ?? 5) < 4;
  byId("short-cancel-row").hidden = Boolean(capture) || !liveCapture.complete || !failedCancel;
  byId("short-cancel").disabled = !valid;
  byId("motion-prompts").hidden = Boolean(capture);
  byId("trial-panel").hidden = !capture;
  const reset = byId("reset-trials");
  byId("reset-trials-row").hidden = Boolean(capture) || !liveCapture.count;
  reset.disabled = !valid;
  if (!capture) {
    const { examples, practice } = liveCapture;
    replaceText(byId("live-progress"), liveCapture.count
      ? `${examples.length}/30 examples and ${practice.length}/30 practice trials complete.`
      : calibrationIntro);
    return;
  }
  const phase = capture.collectingExamples ? "Examples" : "Practice";
  const number = (capture.collectingExamples ? capture.examples.length : capture.practice.length) + 1;
  replaceText(byId("live-progress"), `${phase} · Trial ${number} of 30`);
  replaceText(byId("trial-label"), names.get(capture.label));
  const motion = capture.label === NEUTRAL ? "Keep your face relaxed" : capturedMotions.get(capture.label);
  const stage = capture.stage(now);
  replaceText(byId("trial-cue"), {
    ready: capture.shortCancel && capture.label === "cancel" ? "Open your mouth briefly, then close it at the cue." : motion,
    prepare: "Relax and get ready…",
    perform: capture.label === "mode" ? motion + ". Keep going for at least two seconds. Relax at the cue."
      : motion + (capture.label === NEUTRAL ? "" : " until the release cue."),
    release: "Release and relax",
  }[stage]);
  byId("begin-trial").disabled = Boolean(capture.trial) || !valid;
}

function render(now = performance.now()) {
  setStatus("mode-state", control.active ? "active" : "inactive", control.active ? "Active" : "Inactive");
  const signal = control.monitor.status;
  setStatus("signal-state", signal, { valid: "Signal connected", lost: "Signal lost", waiting: "Waiting for signal" }[signal]);
  drawGrid();
  drawSetup(now);
}

function disconnect() {
  clearTimeout(timeout);
  control.disconnect();
  if (capture) {
    capture.pause();
    capture = null;
    notice = "Signal lost. Reconnect to pick up where you left off.";
  }
  canvasHistory.length = 0;
  paint();
  render();
}

function setPractice(outcome) {
  capture = null;
  if (source.value === "live") liveOutcome = outcome;
  notice = outcome?.passed ? "Practice passed."
    : outcome ? "Aim for four correct trials in each class. Retry the classes that fell short."
      : "Some examples had no clear gesture. Check the signal and try again.";
  const results = byId("practice-results");
  const diagnostics = byId("practice-diagnostics");
  diagnostics.hidden = source.value !== "live" || !outcome;
  if (!diagnostics.hidden) {
    const list = [...outcome.diagnostics].map(([label, trials]) => {
      const item = document.createElement("li");
      const outcomes = trials.map(({ activity, correct, episodes }) => {
        if (correct) return "Correct";
        if (!activity) return "No gesture detected";
        if (!episodes.length) return "Movement detected, gesture incomplete";
        return episodes.map(({ label, duration, tooShort }) => {
          const name = names.get(label) ?? "Unrecognized";
          return `${name} ${(duration / 1000).toFixed(1)} s${tooShort ? " (too short)" : ""}`;
        }).join(" + ");
      });
      item.textContent = `${names.get(label)} — ${outcomes.join(" | ")}`;
      return item;
    });
    byId("diagnostic-list").replaceChildren(...list);
  }
  results.hidden = !outcome;
  results.replaceChildren(...Array.from(outcome?.results ?? [], ([label, { correct, total }]) => {
    const span = document.createElement("span");
    span.textContent = names.get(label) + " " + correct + "/" + total;
    if (correct < 4) span.className = "failed";
    return span;
  }));
  render();
}

function receive(samples, now) {
  if (!isFrame(samples)) {
    disconnect();
    return;
  }
  if (control.monitor.expired(now)) disconnect();
  clearTimeout(timeout);
  timeout = setTimeout(function checkSignal() {
    const remaining = SIGNAL_TIMEOUT_MS - (performance.now() - now);
    if (remaining > 0) timeout = setTimeout(checkSignal, Math.ceil(remaining));
    else disconnect();
  }, SIGNAL_TIMEOUT_MS);

  control.receive(samples, now);
  canvasHistory.push(...samples);
  if (canvasHistory.length > 160) canvasHistory.splice(0, canvasHistory.length - 160);
  const progress = capture?.receive(samples, now);
  if (progress === "accepted" && keepCalibration.checked) saveCheckpoint();
  if (progress === "retry") notice = "Samples dropped. Repeat this trial.";
  if (capture?.complete) setPractice(control.calibrate(capture.examples, capture.practice, { live: true, shortCancel: capture.shortCancel }));
  paint();
  render(now);
}

const simulated = new SyntheticAcquisition({
  onFrame: receive,
  onTick: now => {
    control.tick(now);
    render(now);
  },
  onDisconnect: disconnect,
});

function play(label, duration) {
  if (!control.ready || !control.gate.armed) return;
  simulated.play(label, Math.round(duration / FRAME_MS));
  render();
}

for (const [label, text, duration] of [
  ...GESTURES.map(({ key, label }) => [key, label, key === "mode" ? 2400 : 500]),
  ["mode", "Short mode hold", 900],
  ["horizontal", "Held horizontal", 2400],
  ["unknown", "Unknown gesture", 500],
]) {
  const button = document.createElement("button");
  button.textContent = text;
  button.addEventListener("click", () => play(label, duration));
  buttons.push(button);
  byId("gesture-buttons").append(button);
}

for (const { key, label, motion } of GESTURES) {
  const row = document.createElement("label");
  const input = document.createElement("input");
  input.value = capturedMotions.get(key) ?? motion;
  input.maxLength = 90;
  row.append(label, input);
  prompts.set(key, input);
  byId("motion-prompts").append(row);
}

function changeSource() {
  simulated.stop();
  stream?.close();
  stream = undefined;
  disconnect();
  control.beginCalibration();
  control.monitor.status = "waiting";
  displayScale = 1;
  notice = "";
  byId("practice-results").hidden = true;
  byId("practice-diagnostics").hidden = true;
  if (source.value === "simulation") {
    byId("signal-test").value = "connected";
    simulated.setStatus("connected");
    simulated.start();
  } else {
    const activeStream = new EventSource("/signal");
    stream = activeStream;
    stream.onmessage = event => {
      if (activeStream === stream) receive(JSON.parse(event.data), performance.now());
    };
    stream.onerror = () => {
      if (activeStream === stream && control.monitor.status === "valid") disconnect();
    };
  }
  render();
}

source.addEventListener("change", changeSource);
keepCalibration.addEventListener("change", () => {
  saveCheckpoint();
  render();
});
byId("signal-test").addEventListener("change", event => {
  simulated.setStatus(event.target.value);
  render();
});
function startLiveCalibration(resetAll = false, guideCancel = false) {
  const motions = new Map([...prompts].map(([key, input]) => [key, input.value.trim()]));
  if ([...motions.values()].some(motion => !motion)) {
    notice = "Enter a movement for each command.";
    render();
    return;
  }

  const changed = [...motions.keys()].filter(key =>
    capturedMotions.has(key) && capturedMotions.get(key) !== motions.get(key),
  );
  const failed = liveCapture.complete && !liveOutcome?.passed
    ? [...(liveOutcome?.results ?? [])].filter(([, score]) => score.correct < 4).map(([key]) => key)
    : [];
  const recollect = guideCancel ? Array.from(new Set([...changed, "cancel"]))
    : changed.length ? changed : failed;
  const shortCancel = liveCapture.shortCancel || guideCancel;
  if ((resetAll || recollect.length) && !preserveBeforeRecollection()) {
    render();
    return;
  }
  if (resetAll) {
    liveCapture = new LiveCapture(shortCancel);
    liveOutcome = undefined;
  } else if (recollect.length) {
    liveCapture.recollect(recollect);
  }
  liveCapture.shortCancel = shortCancel;
  capturedMotions = motions;
  if (keepCalibration.checked) saveCheckpoint();

  if (liveCapture.complete) {
    setPractice(control.calibrate(liveCapture.examples, liveCapture.practice, { live: true, shortCancel: liveCapture.shortCancel }));
    return;
  }
  control.beginCalibration();
  byId("practice-results").hidden = true;
  byId("practice-diagnostics").hidden = true;
  capture = liveCapture;
  const labels = resetAll ? "" : recollect.map(key => names.get(key)).join(", ");
  notice = recollect.length ? `Retaking ${labels}.`
    : "Follow the cue for each trial.";
  render();
}

byId("calibrate").addEventListener("click", () => {
  if (source.value === "live") {
    startLiveCalibration();
  } else {
    const { examples, practice } = simulated.calibrationData();
    setPractice(control.calibrate(examples, practice));
  }
});
byId("short-cancel").addEventListener("click", () => startLiveCalibration(false, true));
byId("reset-trials").addEventListener("click", () => {
  if (window.confirm("Clear the current trials and start over?")) startLiveCalibration(true);
});
byId("export-trials").addEventListener("click", () => {
  const blob = new Blob([calibrationCheckpoint(liveCapture, capturedMotions)], { type: "application/json" });
  const address = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = address;
  link.download = "OpenBCI-current-calibration.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(address), 30000);
});
byId("activate").addEventListener("click", () => {
  control.activate();
  render();
});
byId("stop").addEventListener("click", () => {
  control.stop();
  simulated.replay = null;
  render();
});
byId("begin-trial").addEventListener("click", () => {
  capture?.begin(performance.now());
  render();
});
byId("pause-trials").addEventListener("click", () => {
  capture?.pause();
  capture = null;
  notice = "Paused. Your completed trials are here when you return.";
  render();
});
window.addEventListener("pagehide", () => {
  if (backupUrl) URL.revokeObjectURL(backupUrl);
  stream?.close();
  simulated.stop();
  clearTimeout(timeout);
});

setInterval(() => {
  if (source.value === "live") {
    control.tick(performance.now());
    render();
  }
}, FRAME_MS);
if (keepCalibration.checked) {
  source.value = "live";
  changeSource();
} else {
  simulated.start();
}
