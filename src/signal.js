export const FRAME_MS = 100;
export const MODE_HOLD_MS = 2000;
export const LIVE_MIN_EPISODE_MS = 250;
export const NEUTRAL = "neutral";
export const UNKNOWN = "unknown";

export const GESTURES = [
  { key: "horizontal", label: "Horizontal Move", motion: "Pucker left", gestureId: "G1", commandId: "C1" },
  { key: "vertical", label: "Vertical Move", motion: "Pucker forward", gestureId: "G2", commandId: "C2" },
  { key: "confirm", label: "Confirm", motion: "Smile", gestureId: "G3", commandId: "C3" },
  { key: "cancel", label: "Cancel", motion: "Open your mouth", gestureId: "G4", commandId: "C4" },
  { key: "mode", label: "Mode Toggle", motion: "Pucker left, then right", gestureId: "G5", commandId: "C5" },
];
export const CLASSES = [NEUTRAL, ...GESTURES.map(({ key }) => key)];

const signatures = {
  neutral: [0.025, 2],
  horizontal: [0.28, 1],
  vertical: [0.31, 5],
  confirm: [0.63, 2],
  cancel: [0.67, 6],
  mode: [0.98, 3],
  unknown: [1.6, 8],
};

export function syntheticFrame(label, seed) {
  const [amplitude, cycles] = signatures[label];
  let state = Math.imul(seed, 2654435761) >>> 0;
  const noise = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32 - 0.5;
  };
  const phase = noise() * 2 * Math.PI;
  const scale = 1 + noise() * 0.12;
  return Array.from({ length: 20 }, (_, index) =>
    amplitude * scale * Math.sin(2 * Math.PI * cycles * index / 20 + phase)
      + noise() * 0.02,
  );
}

export function isFrame(samples) {
  return Array.isArray(samples) && samples.length >= 8 && samples.length <= 50
    && samples.every(value => Number.isFinite(value) && Math.abs(value) < 1e8);
}

export function signalFeatures(samples) {
  const mean = samples.reduce((sum, sample) => sum + sample, 0) / samples.length;
  const amplitude = samples.reduce((sum, sample) => sum + Math.abs(sample - mean), 0) / samples.length;
  const variation = samples.reduce((sum, sample, index) =>
    sum + (index ? Math.abs(sample - samples[index - 1]) : 0), 0) / (samples.length - 1);
  return [amplitude, variation / Math.max(amplitude, 1e-9)];
}

export function trialFeatures(trial) {
  if (Array.isArray(trial?.features) && trial.features.length
    && trial.features.every(row => Array.isArray(row) && row.length === 2
      && row.every(value => Number.isFinite(value) && value >= 0))) return trial.features;
  if (Array.isArray(trial?.frames) && trial.frames.length
    && trial.frames.every(isFrame)) return trial.frames.map(signalFeatures);
  return null;
}

function percentile(values, fraction) {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * fraction)];
}

function center(rows) {
  return [0, 1].map(index => percentile(rows.map(row => row[index]), 0.5));
}

function longestActiveRun(rows, neutralLimit, bridgeBriefGaps, times) {
  let longest = { rows: [], start: 0, end: 0 };
  let run = { rows: [], start: 0, end: 0 };
  let quiet = 0;
  rows.forEach((row, index) => {
    if (row[0] <= neutralLimit) {
      quiet += 1;
      if (!bridgeBriefGaps || quiet > 2) run = { rows: [], start: 0, end: 0 };
      return;
    }
    quiet = 0;
    if (run.rows.length === 0) run.start = index;
    run.rows.push(row);
    run.end = index;
    if (run.rows.length > longest.rows.length) longest = run;
  });
  const { start, end } = longest;
  const span = times ? times[end] - times[start] : (end - start) * FRAME_MS;
  return { rows: longest.rows, duration: span + FRAME_MS };
}

function liveSignature(rows) {
  const amplitudes = rows.map(([amplitude]) => Math.log(amplitude));
  const midpoint = percentile(amplitudes, 0.5);
  const edge = Math.max(1, Math.floor(rows.length * 0.4));
  return [
    midpoint,
    percentile(amplitudes, 0.75) - percentile(amplitudes, 0.25),
    percentile(rows.filter((_, index) => amplitudes[index] >= midpoint).map(row => row[1]), 0.5),
    percentile(amplitudes.slice(-edge), 0.5) - percentile(amplitudes.slice(0, edge), 0.5),
  ];
}

function featureCenters(groups) {
  return groups.map(([label, signatures]) => [
    label,
    signatures[0].map((_, index) => percentile(signatures.map(row => row[index]), 0.5)),
  ]);
}

function shortCancelTemplate(groups) {
  const episodes = new Map(groups);
  const cancel = episodes.get("cancel");
  const usual = [...episodes]
    .filter(([label]) => label !== "cancel" && label !== "mode")
    .flatMap(([, trials]) => trials.map(({ duration }) => duration));
  const shortEnd = percentile(cancel.map(({ duration }) => duration), 0.8);
  const usualStart = percentile(usual, 0.1);
  const amplitudes = cancel.map(({ rows }) => liveSignature(rows)[0]);
  const tolerance = Math.log(1.45);
  return {
    maxMs: Math.min(MODE_HOLD_MS - FRAME_MS, (shortEnd + usualStart) / 2, shortEnd + 2 * FRAME_MS),
    minLogAmplitude: Math.min(...amplitudes) - tolerance,
    maxLogAmplitude: Math.max(...amplitudes) + tolerance,
  };
}

export class SignalPipeline {
  constructor(profile) {
    this.profile = profile;
  }

  classifyEpisode(rows, duration) {
    const { centers, scales, live, shortCancel } = this.profile;
    if (live && duration < LIVE_MIN_EPISODE_MS) return UNKNOWN;
    const signature = live ? liveSignature(rows) : center(rows);
    if (shortCancel && duration < shortCancel.maxMs) {
      const level = signature[0];
      return level >= shortCancel.minLogAmplitude && level <= shortCancel.maxLogAmplitude
        ? "cancel" : UNKNOWN;
    }
    const candidates = centers.filter(([key]) =>
      (!live || duration >= MODE_HOLD_MS || key !== "mode") && (!shortCancel || key !== "cancel"),
    );
    const distances = candidates.map(([label, template]) => ({
      label,
      distance: Math.hypot(...signature.map((value, index) =>
        (value - template[index]) / scales[index],
      )),
    })).sort((first, second) => first.distance - second.distance);
    const [best, runnerUp] = distances;
    const ceiling = live ? 3 : 0.29;
    const margin = live ? 0.18 : 0.06;
    return best.distance <= ceiling && (!runnerUp || runnerUp.distance - best.distance >= margin)
      ? best.label : UNKNOWN;
  }
}

export class CalibrationManager {
  fit(examples, { live = false, shortCancel = false } = {}) {
    const training = new Map(CLASSES.map(label => [label, []]));
    const resting = [];
    for (const trial of examples) {
      const features = trialFeatures(trial);
      if (!training.has(trial.label) || !features) return null;
      const times = Array.isArray(trial.times) && trial.times.length === features.length
        && trial.times.every(Number.isFinite) ? trial.times : null;
      training.get(trial.label).push({ features, times });
      if (trial.label === NEUTRAL) resting.push(...features);
      else if (live && Array.isArray(trial.times)) {
        resting.push(...features.filter((_, index) => trial.times[index] < 650));
      }
    }
    if ([...training.values()].some(trials => trials.length < 5)) return null;

    const baseline = resting.map(([amplitude]) => amplitude);
    const neutralLimit = Math.max(1e-7, live
      ? 1.15 * percentile(baseline, 0.90)
      : 1.65 * percentile(baseline, 0.95));
    const groups = GESTURES.map(({ key }) => [
      key,
      training.get(key).map(({ features, times }) => longestActiveRun(features, neutralLimit, live, times)),
    ]);
    if (groups.some(([, episodes]) => episodes.some(({ rows }) => rows.length < (live ? 3 : 1)))) return null;
    const signatures = groups.map(([key, episodes]) =>
      [key, episodes.map(({ rows }) => live ? liveSignature(rows) : center(rows))],
    );
    const centers = featureCenters(signatures);
    if (!live) {
      const scales = [Math.max(...centers.map(([, row]) => row[0])), 2];
      return { centers, scales, neutralLimit, live };
    }
    const templates = new Map(centers);
    const floors = [0.20, 0.14, 0.11, 0.24];
    const scales = floors.map((floor, index) => {
      const differences = signatures.flatMap(([key, trials]) =>
        trials.map(row => (row[index] - templates.get(key)[index]) ** 2),
      );
      return Math.max(floor, Math.sqrt(differences.reduce((sum, value) => sum + value, 0) / differences.length));
    });
    return { centers, scales, neutralLimit, live, shortCancel: shortCancel ? shortCancelTemplate(groups) : null };
  }
}

export class SyntheticAcquisition {
  constructor({ onFrame, onDisconnect, onTick, now = () => performance.now() }) {
    this.callbacks = { onFrame, onDisconnect, onTick };
    this.now = now;
    this.status = "connected";
    this.replay = null;
    this.seed = 10000;
    this.timer = null;
  }

  start() {
    if (this.timer !== null) return;
    this.timer = setInterval(() => this.tick(), FRAME_MS);
    this.tick();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.replay = null;
  }

  tick() {
    const now = this.now();
    this.callbacks.onTick(now);
    if (this.status !== "connected") return;
    const label = this.replay?.label ?? NEUTRAL;
    if (this.replay && --this.replay.frames === 0) this.replay = null;
    this.callbacks.onFrame(syntheticFrame(label, this.seed++), now);
  }

  play(label, frames) {
    if (this.status !== "connected" || this.replay) return false;
    this.replay = { label, frames };
    return true;
  }

  setStatus(status) {
    this.replay = null;
    this.status = status;
    if (status === "disconnected") this.callbacks.onDisconnect();
  }

  calibrationData() {
    const makeExamples = seed => CLASSES.flatMap((label, group) =>
      Array.from({ length: 5 }, (_, trial) => {
        const frames = [...Array(6).fill(NEUTRAL), ...Array(label === "mode" ? 26 : 6).fill(label),
          ...Array(5).fill(NEUTRAL)].map((part, index) =>
          syntheticFrame(part, seed + group * 500 + trial * 41 + index),
        );
        return { label, frames, times: frames.map((_, index) => index * FRAME_MS) };
      }),
    );
    return { examples: makeExamples(2000), practice: makeExamples(6000) };
  }
}
