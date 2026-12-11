import { createEpisodeGate } from './adaptive-gate.js';
import { ControlController } from './control.js';
import { GESTURES, isFrame } from './signal.js';
import { restoreDataset } from './personal-model.js';
import { loadCNN } from './cnn.js';
import { MessageGrid, PHRASES, DEMO_TIMING, TimedDemoPipeline } from './demo-control.js';

const $ = id => document.getElementById(id);
const datasetKey = 'silent-control-personal-model-v2';
const stateKey = 'silent-control-message-board-v1';
const runKey = 'silent-control-demo-recording-v1';
const control = new ControlController();
control.grid = new MessageGrid();
const names = Object.fromEntries([...GESTURES.map(g => [g.key, g.label]), ['unknown', 'Not recognized']]);
const cells = [], wave = [], pen = $('demo-wave').getContext('2d');
let model = null, modelId = null, recent = [], recording = null, startedAt = 0, lastSave = 0;
let lastRelease = null, loading = false;
const text = (id, value) => { if ($(id).textContent !== value) $(id).textContent = value; };

function download(value, name) {
  const address = URL.createObjectURL(new Blob([JSON.stringify(value)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = address; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(address), 30000);
}
function saveState() {
  try { localStorage.setItem(stateKey, JSON.stringify({ selected: control.grid.selected, message: control.grid.message, recent })); }
  catch { text('last-gesture', 'Your message is displayed. Browser storage is full.'); }
}
function saveRecording() {
  if (!recording) return;
  try { localStorage.setItem(runKey, JSON.stringify(recording)); lastSave = performance.now(); }
  catch { text('record-note', 'Browser storage is full. Finish & save this run before closing the page.'); }
}
function finishRecording(reason = 'Finished by user') {
  if (!recording) return;
  recording.finishedAt = new Date().toISOString(); recording.durationMs = Math.round(performance.now() - startedAt); recording.reason = reason;
  saveRecording(); download(recording, `Silent-Control-demo-${recording.startedAt.replaceAll(':', '-')}.json`);
  recording = null; text('record-note', 'Run saved. The file contains waveform samples, gestures and displayed messages.'); render();
}
function render() {
  const valid = control.monitor.status === 'valid';
  text('demo-connection', valid ? 'Cyton connected' : 'Waiting for Cyton');
  text('demo-active', control.active ? 'Active' : 'Inactive');
  $('demo-active').style.background = control.active ? '#b5edcb' : '';
  text('selected-phrase', 'Selected: ' + PHRASES[control.grid.selected][0]);
  cells.forEach((cell, i) => {
    cell.classList.toggle('is-selected', control.grid.selected === i);
    cell.setAttribute('aria-selected', String(control.grid.selected === i));
  });
  const pending = control.grid.pending;
  text('control-notice', !valid ? 'Waiting for the Cyton signal. Control is paused.'
    : !model ? 'Load a trained model to use gesture control.'
      : !control.active ? 'Control is off. Click Activate or use the mode gesture to move.'
        : pending !== null ? 'Selection pending. Smile for 1.8–3 s, then relax to confirm. Open your mouth briefly to cancel.'
          : 'Control is active. Relax between gestures; moves wrap at the edges.');
  $('control-notice').dataset.active = String(control.active && pending === null);
  $('message-confirmation').hidden = pending === null;
  if (pending !== null) text('pending-title', `Display “${PHRASES[pending][0]}”?`);
  text('spoken-message', control.grid.message || 'What would you like to say?');
  $('demo-activate').disabled = !control.ready || control.active || loading;
  $('demo-stop').disabled = !control.active;
  $('record-run').disabled = !control.ready || Boolean(recording) || loading;
  $('save-run').disabled = !recording;
}
function history() {
  $('message-history').replaceChildren(...(recent.length ? recent : [{ message: 'No messages yet.' }]).map(r => {
    const li = document.createElement('li'); li.textContent = r.message; return li;
  }));
}
function disconnect() {
  if (control.monitor.status === 'valid' && recording) recording.events.push({ atMs: Math.round(performance.now() - startedAt), type: 'signal-lost' });
  control.disconnect(); render();
}
async function refreshModel() {
  if (loading) return;
  loading = true; control.beginCalibration(); model?.dispose(); model = null; modelId = null; render();
  try {
    await globalThis.tf.ready();
    const raw = localStorage.getItem(datasetKey);
    if (!raw) throw new Error('Open the training page to collect your gestures.');
    const data = restoreDataset(raw);
    if (!data.locked) throw new Error('Train your CNN first. You can try it before collecting a final test.');
    const candidate = new TimedDemoPipeline(loadCNN(globalThis.tf, data.locked));
    model = candidate; modelId = data.locked.fingerprint; control.pipeline = candidate; control.gate = createEpisodeGate(candidate.profile, event => { lastRelease = event; });
    text('demo-model-badge', 'Timing trial');
    text('demo-model-note', `CNN loaded. Earlier validation: ${data.locked.validation.correct}/${data.locked.validation.total}, before these timing rules. The new controls have not been evaluated. Relax, then activate control.`);
  } catch (error) { text('demo-model-badge', 'Training needed'); text('demo-model-note', error.message); }
  finally { loading = false; render(); }
}
function paint(samples) {
  wave.push(...samples); if (wave.length > 500) wave.splice(0, wave.length - 500);
  const scale = Math.max(4, ...wave.map(Math.abs));
  pen.fillStyle = '#0d302d'; pen.fillRect(0, 0, 600, 120); pen.strokeStyle = '#88f2bf'; pen.beginPath();
  wave.forEach((v, i) => { const x = i / 499 * 600, y = 60 - v / scale * 50; if (i) pen.lineTo(x, y); else pen.moveTo(x, y); }); pen.stroke();
}
function receive(samples) {
  if (!isFrame(samples)) { disconnect(); return; }
  const now = performance.now(); if (control.monitor.expired(now)) disconnect();
  if (recording) recording.frames.push({ atMs: Math.round(now - startedAt), samples: samples.map(n => Math.round(n * 1000) / 1000) });
  const commits = control.grid.commits;
  lastRelease = null; const activeBefore = control.active, selectedBefore = control.grid.selected;
  control.receive(samples, now); paint(samples);
  const episode = control.gate.episode;
  text('gesture-timer', episode
    ? `Movement: ${(Math.max(0, (control.gate.neutralSince ?? now) - episode.startedAt) / 1000).toFixed(1)} s · Relax after a brief pucker (0.3–1 s) or a sustained smile (1.8–3 s).`
    : 'Ready: brief pucker 0.3–1 s · sustained smile 1.8–3 s · relax 1 s between gestures.');
  if (lastRelease) {
    const d = model.lastDecision;
    const wrapped = lastRelease.label === 'horizontal' && selectedBefore % 4 === 3 && control.grid.selected === selectedBefore - 3
      ? 'Wrapped to the first column.'
      : lastRelease.label === 'vertical' && selectedBefore >= 8 && control.grid.selected === selectedBefore - 8
        ? 'Wrapped to the top row.' : null;
    const feedback = !activeBefore && lastRelease.label !== 'mode' ? 'Control is off. Click Activate first.'
      : control.grid.pending !== null && ['horizontal', 'vertical'].includes(lastRelease.label) ? 'Confirm or cancel the pending selection first.'
        : wrapped ?? (d.reason === 'Use a brief pucker or sustained smile' ? 'Pucker for 0.3–1 s to move, or smile for 1.8–3 s to choose. Relax, then retry.'
          : d.reason === 'Gesture family unclear' ? 'Gesture unclear. Relax, then repeat one gesture.'
          : d.reason === 'Pucker and smile are too similar' ? 'Pucker / smile unclear. Relax, then repeat one gesture.'
          : lastRelease.label === 'unknown' ? 'Relax and try again.' : 'Relax before the next gesture.');
    text('last-gesture', `${names[lastRelease.label]} · ${(lastRelease.duration / 1000).toFixed(1)} s · ${feedback}`);
    if (recording) recording.events.push({ type: 'gesture', atMs: Math.round(now - startedAt),
      ...lastRelease, reason: d.reason, score: d.score, scores: d.scores, baseLabel: d.baseLabel ?? d.label, policy: DEMO_TIMING.version, activeBefore, activeAfter: control.active,
      selectedBefore, selectedAfter: control.grid.selected, message: control.grid.message });
    saveState();
  }
  if (control.grid.commits !== commits) {
    recent.unshift({ message: control.grid.message, at: new Date().toISOString() }); recent = recent.slice(0, 8); history(); saveState();
  }
  render();
}

for (const [i, [phrase, category]] of PHRASES.entries()) {
  const cell = document.createElement('div'); cell.className = 'cell phrase-cell'; cell.setAttribute('role', 'gridcell');
  const group = document.createElement('small'), title = document.createElement('span'); group.textContent = category; title.textContent = phrase;
  cell.append(group, title); cells.push(cell); $('phrase-grid').append(cell);
}
try {
  const state = JSON.parse(localStorage.getItem(stateKey));
  if (state && Number.isInteger(state.selected) && state.selected >= 0 && state.selected < 12) {
    control.grid.row = Math.floor(state.selected / 4); control.grid.column = state.selected % 4;
    if (PHRASES.some(p => p[0] === state.message)) control.grid.message = state.message;
    recent = Array.isArray(state.recent) ? state.recent.filter(r => PHRASES.some(p => p[0] === r.message)).slice(0, 8) : [];
  }
  const previous = JSON.parse(localStorage.getItem(runKey));
  if (previous && !previous.finishedAt) {
    text('record-note', 'An earlier unfinished run is available. Save it before starting another.');
    const button = document.createElement('button'); button.textContent = 'Save earlier run';
    button.onclick = () => { download(previous, 'Silent-Control-recovered-run.json'); button.remove(); };
    $('record-note').after(button);
  }
} catch { text('last-gesture', 'Ready for a new session.'); }
history(); render(); refreshModel();
control.gate.onRelease = event => { lastRelease = event; };
$('demo-activate').onclick = () => { control.activate(); if (recording) recording.events.push({ type: 'button-activate', atMs: Math.round(performance.now() - startedAt) }); render(); };
$('demo-stop').onclick = () => { control.stop(); if (recording) recording.events.push({ type: 'button-stop', atMs: Math.round(performance.now() - startedAt) }); render(); };
$('record-run').onclick = () => {
  startedAt = performance.now(); recording = { version: 1, startedAt: new Date().toISOString(), modelId, source: 'OpenBCI channel 1',
    sampleRateNominal: 250, timingPolicy: DEMO_TIMING, frames: [], events: [], initialMessage: control.grid.message, initialSelection: control.grid.selected };
  saveRecording(); text('record-note', 'Recording waveform and gestures. Finish & save when done.'); render();
};
$('save-run').onclick = () => finishRecording();
const stream = new EventSource('/signal');
stream.onmessage = e => { try { receive(JSON.parse(e.data)); } catch { disconnect(); } };
stream.onerror = disconnect;
const timer = setInterval(() => {
  if (control.monitor.expired(performance.now())) disconnect();
  if (recording && performance.now() - startedAt >= 300000) finishRecording('Five-minute limit');
  else if (recording && performance.now() - lastSave >= 5000) saveRecording();
}, 100);
window.addEventListener('storage', event => {
  if (event.key === datasetKey) { if (recording) finishRecording('Training dataset changed'); refreshModel(); }
});
window.addEventListener('pagehide', () => { saveRecording(); stream.close(); clearInterval(timer); });
