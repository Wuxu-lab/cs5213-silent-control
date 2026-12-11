import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CLASSES, GESTURES, syntheticFrame, signalFeatures } from '../src/signal.js';
import { createDataset, restoreDataset, ModelCapture, splitComplete, beginRevision, evaluatePipeline, trainingFingerprint } from '../src/personal-model.js';
import { createCNN, trainCNN, loadCNN, prepareTraining } from '../src/cnn.js';
const tf = createRequire(import.meta.url)('../src/vendor/tf.cjs');

function trial(label, split, attempt = 0) {
  const length = label === 'mode' ? 28 : label === 'cancel' ? 8 : 15;
  const parts = [...Array(12).fill('neutral'), ...Array(length).fill(label), ...Array(12).fill('neutral')];
  const seed = (split === 'train' ? 3000 : split === 'validation' ? 14000 : 27000) + attempt * 47 + CLASSES.indexOf(label) * 1000;
  const frames = parts.map((part, i) => syntheticFrame(part, seed + i));
  return { id: `${split}-${label}-${attempt}`, label, split, origin: 'live', session: 'test-session', features: frames.map(signalFeatures), times: frames.map((_, i) => i * 100) };
}
function dataset() {
  const data = createDataset();
  data.trials = ['train', 'validation'].flatMap(split => CLASSES.flatMap(label =>
    Array.from({ length: data.targets[split] }, (_, i) => trial(label, split, i))));
  return data;
}

test('CNN keeps all earlier examples and archives practice without changing the legacy object', () => {
  const legacy = { capture: { examples: [trial('neutral', 'train')], practice: [trial('cancel', 'test')], shortCancel: true }, motions: new Map(GESTURES.map(g => [g.key, g.motion])) };
  const before = structuredClone(legacy);
  const data = createDataset(legacy);
  assert.deepEqual(legacy, before);
  assert.equal(data.trials[0].origin, 'legacy');
  assert.equal(data.trials[0].split, 'train');
  assert.equal(data.legacyPractice.length, 1);
  assert.deepEqual(restoreDataset(JSON.stringify(data)), data);
});

test('collection saves waveform, balances classes, and rejects dropped sample trials', () => {
  const data = createDataset(), capture = new ModelCapture(data);
  capture.choose('train'); capture.begin(0);
  capture.receive(syntheticFrame('neutral', 0), 0);
  const broken = capture.receive(syntheticFrame('neutral', 1), 7000);
  assert.equal(broken.retry, true); assert.equal(data.trials.length, 0);
  capture.begin(7000);
  let outcome;
  for (let at = 7000; at <= 14000 && !outcome; at += 100) outcome = capture.receive(syntheticFrame('neutral', at), at);
  assert.equal(data.trials.length, 1);
  assert.ok(data.trials[0].frames.length > 10);
  assert.notEqual(capture.choose('train').label, data.trials[0].label);
  assert.throws(() => capture.choose('test'), /Lock/);
  assert.throws(() => capture.choose('validation'), /Finish training/);
});

test('training preparation ignores final test and fits normalization only on training', () => {
  const data = dataset();
  const before = prepareTraining(data);
  data.trials.push(trial('horizontal', 'test'));
  data.trials.at(-1).features = data.trials.at(-1).features.map(r => [r[0] * 10000, r[1] * 10000]);
  assert.deepEqual(prepareTraining(data), before);
  const fingerprint = trainingFingerprint(data.trials);
  data.trials.at(-1).label = 'cancel';
  assert.equal(trainingFingerprint(data.trials), fingerprint);
  data.trials.find(t => t.split === 'validation').features[0][0] *= 10;
  const after = prepareTraining(data);
  assert.deepEqual(after.profile, before.profile);
  assert.notEqual(trainingFingerprint(data.trials), fingerprint);
});

test('a revision archives scores and tests while preserving training and adding a new round', () => {
  const data = dataset(); data.trials.push(trial('cancel', 'test'));
  data.locked = { kind: 'cnn-v1' };
  const before = structuredClone(data.trials);
  beginRevision(data);
  assert.deepEqual(data.archives[0].trials, before);
  assert.equal(data.locked, null);
  assert.ok(data.trials.every(t => t.split === 'train'));
  assert.equal(data.targets.train, 25);
  assert.equal(splitComplete(data, 'train'), false);
});

test('CNN topology is small and saved weights give identical predictions', async () => {
  await tf.setBackend('cpu'); await tf.ready();
  const data = dataset(), before = structuredClone(data.trials);
  const shape = createCNN(tf);
  assert.equal(shape.countParams(), 5185); shape.dispose();
  const { pipeline, locked } = await trainCNN(tf, data, () => {}, { epochs: 3 });
  assert.deepEqual(data.trials, before);
  data.locked = locked;
  const restoredData = restoreDataset(JSON.stringify(data));
  const restored = loadCNN(tf, restoredData.locked);
  const holdout = CLASSES.map(label => trial(label, 'test'));
  assert.deepEqual(evaluatePipeline(pipeline, holdout), evaluatePipeline(restored, holdout));
  const beforeMemory = tf.memory().numTensors;
  for (let i = 0; i < 10; i++) evaluatePipeline(restored, holdout);
  assert.equal(tf.memory().numTensors, beforeMemory);
  await assert.rejects(trainCNN(tf, data), /revision/);
  data.trials[0].features[0][0] += 1;
  assert.throws(() => restoreDataset(JSON.stringify(data)), /does not match/);
  pipeline.dispose(); restored.dispose();
});

test('rejections count as missed gestures and rest false commands are counted', () => {
  const rejecting = { profile: { live: true, neutralLimit: .05 }, lastDecision: { reason: 'Low model score' }, classifyEpisode: () => 'unknown' };
  const result = evaluatePipeline(rejecting, [trial('horizontal', 'test'), trial('neutral', 'test')]);
  assert.equal(result.correct, 1); assert.equal(result.confusion.horizontal.unknown, 1);
  const falseRest = trial('horizontal', 'test'); falseRest.label = 'neutral';
  const wrong = { ...rejecting, classifyEpisode: () => 'confirm' };
  const rest = evaluatePipeline(wrong, [falseRest]);
  assert.equal(rest.falseTriggers, 1); assert.equal(rest.correct, 0);
});

test('message board needs confirmation, preserves the previous message on cancel, and repeats phrases', async () => {
  const { MessageGrid } = await import('../src/demo-control.js');
  const grid = new MessageGrid();
  grid.confirm(); assert.equal(grid.message, ''); assert.equal(grid.pending, 0);
  grid.cancel(); assert.equal(grid.message, ''); assert.equal(grid.commits, 0);
  grid.confirm(); grid.confirm(); assert.equal(grid.message, 'Yes'); assert.equal(grid.commits, 1);
  grid.move('horizontal'); grid.confirm(); grid.cancel(); assert.equal(grid.message, 'Yes');
  grid.confirm(); grid.confirm(); assert.equal(grid.message, 'No'); assert.equal(grid.commits, 2);
  grid.confirm(); grid.confirm(); assert.equal(grid.message, 'No'); assert.equal(grid.commits, 3);
});

test('independently tested status requires complete results, high accuracy and zero rest commands', async () => {
  const { meetsDemoTarget } = await import('../src/demo-control.js');
  const data = dataset(); data.locked = {};
  const result = { accuracy: 1, falseTriggers: 0, byClass: Object.fromEntries(CLASSES.map(label => [label, { correct: 10, total: 10 }])) };
  assert.equal(meetsDemoTarget(data, result), false);
  data.trials.push(...CLASSES.flatMap(label => Array.from({ length: 10 }, (_, i) => trial(label, 'test', i))));
  assert.equal(meetsDemoTarget(data, result), true);
  result.falseTriggers = 1; assert.equal(meetsDemoTarget(data, result), false);
  result.falseTriggers = 0; result.accuracy = .89; assert.equal(meetsDemoTarget(data, result), false);
});

test('adding earlier practice preserves originals, does not duplicate trials, and leaves held-out data alone', async () => {
  const { includeLegacyPractice } = await import('../src/personal-model.js');
  const data = dataset();
  data.legacyPractice = CLASSES.flatMap(label => Array.from({ length: 5 }, (_, i) => trial(label, 'test', i)));
  const originals = structuredClone(data.legacyPractice);
  const validation = structuredClone(data.trials.filter(t => t.split === 'validation'));
  assert.equal(includeLegacyPractice(data), 30);
  assert.equal(data.targets.train, 25);
  assert.deepEqual(data.legacyPractice, originals);
  assert.deepEqual(data.trials.filter(t => t.split === 'validation'), validation);
  assert.equal(data.trials.filter(t => t.split === 'test').length, 0);
  assert.equal(includeLegacyPractice(data), 0);
  assert.equal(data.trials.filter(t => t.legacyPracticeIndex !== undefined).length, 30);
  assert.deepEqual(restoreDataset(JSON.stringify(data)), data);
  data.locked = {};
  assert.throws(() => includeLegacyPractice(data), /增加一轮/);
});

test('adaptive detection handles baseline changes and keeps a two-part gesture together', async () => {
  const { createEpisodeGate } = await import('../src/adaptive-gate.js');
  const outcomes = [];
  for (const baseline of [5, 8]) {
    const profile = { live: true, adaptiveBaseline: true, neutralLimit: 1.4, releaseMs: 650 };
    const pipeline = { profile, classifyEpisode: (rows, duration) => duration >= 2000 ? 'mode' : 'vertical' };
    const gate = createEpisodeGate(profile);
    const parts = [...Array(12).fill(1), ...Array(7).fill(2), ...Array(5).fill(1), ...Array(19).fill(2), ...Array(12).fill(1)];
    const detected = parts.flatMap((scale, i) => { const event = gate.observe([baseline * scale, 1], i * 100, pipeline); return event ? [event] : []; });
    outcomes.push(detected);
  }
  assert.deepEqual(outcomes, [['mode'], ['mode']]);
});

test('training can use a resting tail cut short by capture but validation never fabricates missing samples', async () => {
  const { episodesOf } = await import('../src/personal-model.js');
  const profile = { live: true, adaptiveBaseline: true, neutralLimit: 1.4, releaseMs: 650 };
  const t = { id: 'short-tail', label: 'horizontal', features: [...Array(12).fill([5, 1]), ...Array(15).fill([15, 1]), ...Array(6).fill([5, 1])] };
  t.times = t.features.map((_, i) => i * 100);
  assert.equal(episodesOf(t, 1.4, { ...profile, trainingExtraction: true }).length, 1);
  assert.equal(episodesOf(t, 1.4, profile).length, 0);
  const pipeline = { profile, lastDecision: null, classifyEpisode: () => 'horizontal' };
  assert.equal(evaluatePipeline(pipeline, [t]).correct, 0);
});

test('a trained model can be tried without claiming an independent test pass', async () => {
  const { demoAccess } = await import('../src/demo-control.js');
  const data = dataset();
  assert.equal(demoAccess(data, null), 'unavailable');
  data.locked = { kind: 'cnn-v1' };
  assert.equal(demoAccess(data, null), 'practice');
  assert.equal(data.trials.filter(t => t.split === 'test').length, 0);
});

test('the pucker/smile guard rejects close decisions without changing other pairs', async () => {
  const { pairDecisionGuard } = await import('../src/cnn.js');
  const profile = { pairGuard: { minScore: .8, minMargin: .5 } };
  assert.equal(pairDecisionGuard({ label: 'horizontal', score: .65 }, { label: 'confirm', score: .34 }, profile), true);
  assert.equal(pairDecisionGuard({ label: 'confirm', score: .70 }, { label: 'horizontal', score: .29 }, profile), true);
  assert.equal(pairDecisionGuard({ label: 'confirm', score: .95 }, { label: 'horizontal', score: .04 }, profile), false);
  assert.equal(pairDecisionGuard({ label: 'cancel', score: .65 }, { label: 'confirm', score: .34 }, profile), false);
  assert.equal(pairDecisionGuard({ label: 'horizontal', score: .65 }, { label: 'confirm', score: .34 }, {}), false);
});

test('demo timing resolves pucker/smile confusion with separate short and long windows', async () => {
  const { timedDemoDecision } = await import('../src/demo-control.js');
  const decision = { label: 'unknown', closest: 'confirm', scores: { confirm: .51, horizontal: .46, cancel: .01, vertical: .01, mode: .01 } };
  const original = structuredClone(decision);
  for (const duration of [300, 600, 1000]) assert.equal(timedDemoDecision({ ...decision, duration }).label, 'horizontal');
  for (const duration of [1800, 2300, 3000]) assert.equal(timedDemoDecision({ ...decision, duration }).label, 'confirm');
  for (const duration of [200, 299, 1001, 1500, 1799, 3001]) assert.equal(timedDemoDecision({ ...decision, duration }).label, 'unknown');
  assert.deepEqual(decision, original);
});

test('demo timing preserves other gestures and rejects uncertain gesture families', async () => {
  const { timedDemoDecision } = await import('../src/demo-control.js');
  for (const label of ['vertical', 'cancel', 'mode']) {
    const decision = { label, closest: label, duration: 2300 };
    assert.deepEqual(timedDemoDecision(decision), decision);
  }
  assert.equal(timedDemoDecision({ label: 'unknown', reason: 'Movement too brief', duration: 100 }).label, 'unknown');
  assert.equal(timedDemoDecision({ label: 'confirm', closest: 'confirm', duration: 2300,
    scores: { confirm: .40, horizontal: .15, cancel: .35, mode: .1 } }).label, 'unknown');
});

test('timed streaming waits for release, moves once and requires two long gestures to display a message', async () => {
  const { TimedDemoPipeline, MessageGrid } = await import('../src/demo-control.js');
  const { createEpisodeGate } = await import('../src/adaptive-gate.js');
  const base = { profile: { adaptiveBaseline: true, neutralLimit: 1.4, releaseMs: 650 },
    classifyEpisode(rows, duration) { this.lastDecision = { label: 'unknown', closest: 'horizontal', duration,
      scores: { horizontal: .51, confirm: .46, mode: .01, vertical: .01, cancel: .01 } }; } };
  const pipeline = new TimedDemoPipeline(base), gate = createEpisodeGate(pipeline.profile), grid = new MessageGrid();
  const events = []; let now = 0;
  const feed = (n, amp) => { for (let i = 0; i < n; i++) {
    const event = gate.observe([amp, 1], now, pipeline); now += 100;
    if (event) { events.push(event); if (event === 'horizontal') grid.move(event); if (event === 'confirm') grid.confirm(); }
  } };
  feed(12, 5); feed(6, 15); assert.deepEqual(events, []); feed(12, 5);
  assert.deepEqual(events, ['horizontal']); assert.equal(grid.selected, 1);
  feed(22, 15); assert.equal(grid.pending, null); feed(12, 5);
  assert.equal(grid.pending, 1); assert.equal(grid.message, '');
  feed(22, 15); feed(12, 5); assert.equal(grid.message, 'No'); assert.equal(grid.commits, 1);
  feed(12, 5); assert.equal(grid.commits, 1);
});
