import { CLASSES, GESTURES, signalFeatures, trialFeatures, MODE_HOLD_MS, UNKNOWN, NEUTRAL } from './signal.js';
import { createEpisodeGate, median } from './adaptive-gate.js';

export const TARGETS = { train: 20, validation: 5, test: 10 };
const LABELS = GESTURES.map(g => g.key);
const quantile = (xs, q) => xs.toSorted((a, b) => a - b)[Math.floor((xs.length - 1) * q)];

export function episodesOf(trial, neutralLimit, options = {}) {
  const episodes = [];
  const pipeline = { profile: { live: true, neutralLimit, ...options }, classifyEpisode(rows, duration) {
    if (duration >= 250) episodes.push({ rows, duration });
    return UNKNOWN;
  } };
  const gate = createEpisodeGate(pipeline.profile);
  trialFeatures(trial).forEach((row, i) => gate.observe(row, trial.times[i], pipeline));
  if (options.trainingExtraction && gate.episode && gate.neutralSince !== null
    && gate.lastAt - gate.neutralSince >= 200) {
    pipeline.classifyEpisode(gate.episode.frames, gate.neutralSince - gate.episode.startedAt);
  }
  return episodes;
}


export function prepareExamples(trials) {
  const training = trials.filter(t => t.split === 'train');
  const recentRest = training.filter(t => t.label === NEUTRAL && t.origin !== 'legacy');
  const rests = recentRest.length >= 5 ? recentRest : training.filter(t => t.label === NEUTRAL);
  if (rests.length < 5) throw new Error('Collect at least five rest examples.');
  const baseline = rests.flatMap(t => {
    const features = trialFeatures(t);
    const initial = Math.max(1e-7, median(features.slice(0, 8).map(r => r[0])));
    return features.map(r => r[0] / initial);
  });
  const center = median(baseline);
  const deviation = median(baseline.map(n => Math.abs(n - center)));
  const neutralLimit = Math.max(1.18, center + 4 * 1.4826 * deviation);
  const gateOptions = { adaptiveBaseline: true, releaseMs: 650 };
  const samples = [], excluded = [];
  for (const trial of training.filter(t => t.label !== NEUTRAL)) {
    const episodes = episodesOf(trial, neutralLimit, { ...gateOptions, trainingExtraction: true });
    if (episodes.length !== 1 || (trial.label === 'mode' && episodes[0].duration < MODE_HOLD_MS)) {
      excluded.push({ id: trial.id, label: trial.label, reason: episodes.length === 0
        ? 'No complete movement' : episodes.length > 1 ? 'Multiple movements' : 'Mode hold below two seconds' });
      continue;
    }
    samples.push({ id: trial.id, label: trial.label });
  }
  for (const label of LABELS) {
    if (samples.filter(s => s.label === label).length < 5) {
      throw new Error(`Fewer than five usable ${label} examples. Check contact and repeat training.`);
    }
  }
  return { neutralLimit, ...gateOptions, samples, excluded, trainingIds: training.map(t => t.id) };
}

export function evaluatePipeline(pipeline, trials) {
  const confusion = Object.fromEntries(CLASSES.map(label => [label,
    Object.fromEntries([...CLASSES, UNKNOWN, 'multiple'].map(key => [key, 0]))]));
  const details = trials.map(trial => {
    const events = [];
    const gate = createEpisodeGate(pipeline.profile, event => events.push({ ...event, decision: { ...pipeline.lastDecision } }));
    trialFeatures(trial).forEach((row, i) => gate.observe(row, trial.times[i], pipeline));
    const accepted = events.filter(e => e.label !== UNKNOWN && !e.tooShort);
    const predicted = accepted.length > 1 ? 'multiple' : accepted[0]?.label ??
      (events.length ? UNKNOWN : NEUTRAL);
    const correct = trial.label === NEUTRAL ? accepted.length === 0 : predicted === trial.label;
    const matrixLabel = trial.label === NEUTRAL && correct ? NEUTRAL : predicted;
    confusion[trial.label][matrixLabel]++;
    return { id: trial.id, expected: trial.label, predicted: matrixLabel, correct, events,
      reason: correct ? 'Correct' : events.length === 0 ? 'No complete gesture detected'
        : events.map(e => e.decision.reason || 'Unrecognized').join('; ') };
  });
  const byClass = Object.fromEntries(CLASSES.map(label => {
    const rows = details.filter(t => t.expected === label);
    return [label, { total: rows.length, correct: rows.filter(t => t.correct).length }];
  }));
  const correct = details.filter(t => t.correct).length;
  const falseTriggers = details.filter(t => t.expected === NEUTRAL)
    .reduce((sum, t) => sum + t.events.filter(e => e.label !== UNKNOWN && !e.tooShort).length, 0);
  const restSeconds = trials.filter(t => t.label === NEUTRAL)
    .reduce((sum, t) => sum + (t.times.at(-1) - t.times[0]) / 1000, 0);
  return { total: details.length, correct, accuracy: details.length ? correct / details.length : null,
    byClass, confusion, details, falseTriggers, restSeconds,
    falseTriggersPerMinute: restSeconds ? falseTriggers / restSeconds * 60 : null };
}

export function countsFor(data, split) {
  return Object.fromEntries(CLASSES.map(label => [label,
    data.trials.filter(t => t.split === split && t.label === label).length]));
}

export function splitComplete(data, split) {
  return Object.values(countsFor(data, split)).every(n => n >= (data.targets ?? TARGETS)[split]);
}

export function createDataset(legacy) {
  const session = crypto.randomUUID();
  const trials = (legacy?.capture.examples ?? []).map((trial, i) => ({
    ...structuredClone(trial), id: `legacy-${i}`, split: 'train', session: 'legacy', origin: 'legacy',
  }));
  return { version: 2, targets: { ...TARGETS }, session, createdAt: new Date().toISOString(), trials,
    legacyPractice: structuredClone(legacy?.capture.practice ?? []),
    motions: Object.fromEntries(legacy?.motions ?? GESTURES.map(g => [g.key, g.motion])),
    shortCancel: legacy?.capture.shortCancel ?? true, locked: null, archives: [] };
}

export function includeLegacyPractice(data) {
  if (data.locked || data.trials.some(t => t.split === 'test')) {
    throw new Error('请先增加一轮训练数据，再加入旧练习记录。');
  }
  const ids = new Set(data.trials.map(t => t.id));
  const additions = (data.legacyPractice ?? []).flatMap((trial, index) => {
    const id = `legacy-practice-${index}`;
    if (ids.has(id)) return [];
    const features = trialFeatures(trial);
    if (!CLASSES.includes(trial.label) || !features || features.length > 120
      || !Array.isArray(trial.times) || trial.times.length !== features.length
      || trial.times.some((time, i) => !Number.isFinite(time) || time < 0 || (i > 0 && time <= trial.times[i - 1]))) {
      throw new Error('旧练习记录格式不完整，尚未加入训练集。');
    }
    return [{ id, label: trial.label, features: structuredClone(features), times: [...trial.times],
      split: 'train', session: 'legacy', origin: 'legacy', legacyPracticeIndex: index }];
  });
  data.trials.push(...additions);
  data.targets.train = Math.max(data.targets.train, ...Object.values(countsFor(data, 'train')));
  return additions.length;
}

export function beginRevision(data) {
  data.archives.push({ session: data.session, locked: data.locked, trials: structuredClone(data.trials) });
  data.trials = data.trials.filter(t => t.split === 'train');
  data.locked = null;
  data.targets.train += 5;
  data.session = crypto.randomUUID();
}

export class ModelCapture {
  constructor(data) { this.data = data; this.trial = null; this.next = null; }
  choose(split) {
    if (!Object.hasOwn(TARGETS, split)) throw new Error('Unknown collection phase.');
    if (split === 'test' && !this.data.locked) throw new Error('Lock the model before testing.');
    if (split !== 'test' && this.data.locked) throw new Error('The model is locked. Start a revision to collect more training data.');
    if (split === 'validation' && !splitComplete(this.data, 'train')) throw new Error('Finish training collection first.');
    const counts = countsFor(this.data, split);
    const remaining = CLASSES.filter(label => counts[label] < (this.data.targets ?? TARGETS)[split]);
    const min = Math.min(...remaining.map(label => counts[label]));
    const labels = remaining.filter(label => counts[label] === min);
    this.next = labels.length ? { split, label: labels[Math.floor(Math.random() * labels.length)] } : null;
    return this.next;
  }
  begin(at) {
    if (!this.next || this.trial) return;
    this.trial = { ...this.next, start: at, features: [], times: [], frames: [] };
  }
  get cueEnd() {
    const label = this.trial?.label ?? this.next?.label;
    return 1200 + (label === 'mode' ? 3400 : label === 'cancel' && this.data.shortCancel ? 900 : 1550);
  }
  stage(at) {
    if (!this.trial) return 'ready';
    if (at - this.trial.start < 1200) return 'prepare';
    return at - this.trial.start < this.cueEnd ? 'perform' : 'release';
  }
  pause() { this.trial = null; }
  receive(samples, at) {
    if (!this.trial) return null;
    const trial = this.trial;
    trial.features.push(signalFeatures(samples));
    trial.frames.push(samples.map(n => Math.round(n * 1000) / 1000));
    trial.times.push(Math.round(at - trial.start));
    if (at - trial.start < this.cueEnd + 2000) return null;
    this.trial = null;
    if (trial.times[0] > 250 || trial.times.some((t, i) => i > 0 && t - trial.times[i - 1] > 275)) {
      return { retry: true, reason: 'Signal interrupted. This trial was not counted.' };
    }
    const { start, ...record } = trial;
    Object.assign(record, { id: crypto.randomUUID(), session: this.data.session,
      origin: 'live', capturedAt: new Date().toISOString() });
    this.data.trials.push(record);
    this.next = null;
    return { trial: record };
  }
}

export function restoreDataset(raw) {
  const data = JSON.parse(raw);
  if (data?.version !== 2 || typeof data.session !== 'string' || !data.motions
    || !Array.isArray(data.trials) || data.trials.length > 5000 || !Array.isArray(data.archives)) {
    throw new Error('Unrecognized model dataset.');
  }
  const ids = new Set();
  for (const t of data.trials) {
    if (!t || typeof t.id !== 'string' || ids.has(t.id) || !CLASSES.includes(t.label)
      || !Object.hasOwn(TARGETS, t.split) || !trialFeatures(t) || t.features.length > 120
      || !Array.isArray(t.times) || t.times.length !== t.features.length
      || t.times.some((time, i) => !Number.isFinite(time) || time < 0 || (i > 0 && time <= t.times[i - 1]))) {
      throw new Error('Invalid or duplicate trial in dataset.');
    }
    ids.add(t.id);
  }
  if (data.locked && data.locked.fingerprint !== trainingFingerprint(data.trials)) {
    throw new Error('The saved model does not match its training and validation data.');
  }
  if (!data.targets || Object.keys(TARGETS).some(k => !Number.isInteger(data.targets[k]) || data.targets[k] < TARGETS[k] || data.targets[k] > 500)) throw new Error('Invalid collection targets.');
  return data;
}

export function trainingFingerprint(trials) {
  const text = JSON.stringify(trials.filter(t => t.split !== 'test'));
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}
