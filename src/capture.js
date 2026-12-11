import { CLASSES, GESTURES, signalFeatures, trialFeatures } from "./signal.js";

const BASELINE_MS = 1000;
const RELEASE_MS = 850;

const EXAMPLE_ORDER = CLASSES.flatMap(label => Array(5).fill(label));
const PRACTICE_ORDER = Array.from({ length: EXAMPLE_ORDER.length }, (_, index) =>
  CLASSES[(index * 5 + Math.floor(index / CLASSES.length)) % CLASSES.length],
);

const LEGACY_MOTIONS = new Map([
  ["向左撇嘴", "Pucker left"],
  ["向右撇嘴", "Pucker right"],
  ["撅嘴", "Pucker forward"],
  ["微笑", "Smile"],
  ["张嘴", "Open your mouth"],
  ["抿嘴", "Purse your lips"],
  ["左右各撇一次嘴，先左后右", "Pucker left, then right"],
  ["张嘴并保持", "Open your mouth and hold"],
  ["张嘴后合上一次", "Open and close your mouth once"],
  ["轻轻收紧下巴并保持", "Gently tense your jaw and hold"],
]);

function nextLabel(order, trials) {
  const remaining = new Map();
  for (const { label } of trials) remaining.set(label, (remaining.get(label) ?? 0) + 1);
  for (const label of order) {
    const count = remaining.get(label) ?? 0;
    if (count === 0) return label;
    remaining.set(label, count - 1);
  }
  return null;
}

export class LiveCapture {
  constructor(shortCancel = false) {
    this.shortCancel = shortCancel;
    this.examples = [];
    this.practice = [];
    this.trial = null;
  }

  get count() {
    return this.examples.length + this.practice.length;
  }

  get collectingExamples() {
    return this.examples.length < EXAMPLE_ORDER.length;
  }

  get complete() {
    return !this.collectingExamples && this.practice.length === PRACTICE_ORDER.length;
  }

  get label() {
    return this.collectingExamples
      ? nextLabel(EXAMPLE_ORDER, this.examples)
      : nextLabel(PRACTICE_ORDER, this.practice);
  }

  pause() {
    this.trial = null;
  }

  recollect(labels) {
    this.pause();
    const excluded = new Set(labels);
    this.examples = this.examples.filter(trial => !excluded.has(trial.label));
    this.practice = this.practice.filter(trial => !excluded.has(trial.label));
  }

  begin(at) {
    if (this.trial || this.complete) return;
    this.trial = { label: this.label, start: at, features: [], times: [] };
  }

  get cueEnd() {
    const label = this.trial?.label ?? this.label;
    const actionMs = label === "mode" ? 3400
      : this.shortCancel && label === "cancel" ? 900 : 1550;
    return BASELINE_MS + actionMs;
  }

  stage(at) {
    if (!this.trial) return "ready";
    const elapsed = at - this.trial.start;
    if (elapsed < BASELINE_MS) return "prepare";
    if (elapsed < this.cueEnd) return "perform";
    return "release";
  }

  receive(samples, at) {
    if (!this.trial) return;
    this.trial.features.push(signalFeatures(samples));
    this.trial.times.push(at - this.trial.start);
    if (at - this.trial.start < this.cueEnd + RELEASE_MS) return;
    const { label, features, times } = this.trial;
    this.trial = null;
    if (times.some((time, index) => index > 0 && time - times[index - 1] > 325)) return "retry";
    const target = this.collectingExamples ? this.examples : this.practice;
    target.push({ label, features, times });
    return "accepted";
  }
}

export function calibrationCheckpoint(capture, motions) {
  return JSON.stringify({
    version: 1,
    shortCancel: capture.shortCancel,
    motions: Object.fromEntries(motions),
    examples: capture.examples,
    practice: capture.practice,
  });
}

export function restoreCalibration(raw) {
  const saved = JSON.parse(raw);
  if (saved?.version !== 1 || !saved.motions) return null;
  const motions = new Map();
  for (const { key } of GESTURES) {
    const motion = saved.motions[key];
    if (typeof motion !== "string" || !motion.trim() || motion.length > 90) return null;
    motions.set(key, LEGACY_MOTIONS.get(motion) ?? motion);
  }

  const capture = new LiveCapture(saved.shortCancel === true);
  for (const phase of ["examples", "practice"]) {
    const trials = saved[phase];
    if (!Array.isArray(trials) || trials.length > EXAMPLE_ORDER.length) return null;
    const counts = new Map();
    for (const trial of trials) {
      if (!trial || !CLASSES.includes(trial.label) || !Array.isArray(trial.features)
        || trial.features.length > 120 || !trialFeatures(trial)
        || !Array.isArray(trial.times) || trial.times.length !== trial.features.length
        || !trial.times.every((time, index) =>
          Number.isFinite(time) && time >= 0 && (index === 0 || time >= trial.times[index - 1]))) return null;
      const count = (counts.get(trial.label) ?? 0) + 1;
      if (count > 5) return null;
      counts.set(trial.label, count);
      capture[phase].push({ label: trial.label, features: trial.features, times: trial.times });
    }
  }
  return { capture, motions };
}
