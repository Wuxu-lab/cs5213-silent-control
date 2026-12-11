import { CalibrationManager, CLASSES, GESTURES, LIVE_MIN_EPISODE_MS, MODE_HOLD_MS, NEUTRAL, SignalPipeline, UNKNOWN, isFrame, signalFeatures, trialFeatures } from "./signal.js";

export const NEUTRAL_MS = 300;
export { MODE_HOLD_MS };
export const SIGNAL_TIMEOUT_MS = 1000;
export const FEEDBACK_MS = 1000;
const CONTINUITY_MS = 275;
const LIVE_RELEASE_CONFIRM_MS = 140;

export class SignalMonitor {
  constructor() {
    this.lastFrame = null;
    this.status = "waiting";
  }

  update(at) {
    this.lastFrame = at;
    this.status = "valid";
  }

  expired(at) {
    return this.status === "valid" && at - this.lastFrame >= SIGNAL_TIMEOUT_MS;
  }

  lose() {
    this.status = "lost";
    this.lastFrame = null;
  }
}

export class EpisodeGate {
  constructor(onRelease) {
    this.onRelease = onRelease;
    this.reset();
  }

  reset() {
    this.neutralSince = null;
    this.armed = false;
    this.episode = null;
    this.lastAt = null;
  }

  observe(features, at, pipeline) {
    if (this.lastAt !== null && at - this.lastAt > CONTINUITY_MS) this.reset();
    this.lastAt = at;
    if (features[0] <= pipeline.profile.neutralLimit) {
      const episode = this.episode;
      this.neutralSince ??= at;
      this.armed = this.episode === null && at - this.neutralSince >= NEUTRAL_MS;
      if (!episode || (pipeline.profile.live && at - this.neutralSince < LIVE_RELEASE_CONFIRM_MS)) return null;
      this.episode = null;
      const duration = this.neutralSince - episode.startedAt;
      const label = pipeline.classifyEpisode(episode.frames, duration);
      const tooShort = label === "mode" && duration < MODE_HOLD_MS;
      this.onRelease?.({ label, duration, tooShort });
      return tooShort ? null : label;
    }

    const ready = this.armed || (this.neutralSince !== null && at - this.neutralSince >= NEUTRAL_MS);
    this.neutralSince = null;
    if (ready) {
      this.episode = { frames: [], startedAt: at };
      this.armed = false;
    }
    if (this.episode) {
      if (at - this.episode.startedAt > 4500) this.episode = null;
      else this.episode.frames.push(features);
    }
    return null;
  }
}

export class GridModel {
  constructor(rows = 3, columns = 4) {
    this.rows = rows;
    this.columns = columns;
    this.row = 0;
    this.column = 0;
    this.pending = null;
    this.marked = new Set();
  }

  get selected() {
    return this.row === null || this.column === null ? null : this.row * this.columns + this.column;
  }

  move(axis) {
    if (this.pending !== null || this.selected === null) return;
    if (axis === "horizontal") this.column = (this.column + 1) % this.columns;
    if (axis === "vertical") this.row = (this.row + 1) % this.rows;
  }

  confirm() {
    if (this.pending !== null) {
      const cell = this.pending;
      this.pending = null;
      if (this.marked.delete(cell)) return "Mark removed";
      this.marked.add(cell);
      return "Cell marked";
    }
    if (this.selected === null) return "No selection";
    this.pending = this.selected;
    return "Confirmation opened";
  }

  cancel() {
    if (this.pending === null) return "Nothing to cancel";
    this.pending = null;
    return "Pending action canceled";
  }
}

export class ControlController {
  constructor() {
    this.grid = new GridModel();
    this.monitor = new SignalMonitor();
    this.gate = new EpisodeGate();
    this.calibration = new CalibrationManager();
    this.pipeline = new SignalPipeline(null);
    this.active = false;
    this.feedback = [];
    this.action = "";
  }

  get ready() {
    return this.monitor.status === "valid" && this.pipeline.profile !== null;
  }

  beginCalibration() {
    this.stop();
    this.pipeline = new SignalPipeline(null);
    this.feedback = [];
  }

  calibrate(examples, practice, options = {}) {
    this.beginCalibration();
    const profile = this.calibration.fit(examples, options);
    const { live = false } = options;
    if (!profile) return null;
    const candidate = new SignalPipeline(profile);
    const results = new Map(CLASSES.map(label => [label, { correct: 0, total: 0 }]));
    const diagnostics = new Map(CLASSES.map(label => [label, []]));
    for (const trial of practice) {
      const { label, times } = trial;
      const features = trialFeatures(trial);
      if (!results.has(label) || !features || !Array.isArray(times)
        || times.length !== features.length || !times.every(Number.isFinite)) return null;
      const episodes = [];
      const gate = new EpisodeGate(episode => episodes.push(episode));
      const observed = [];
      features.forEach((row, index) => {
        const event = gate.observe(row, times[index], candidate);
        if (event && (!live || event !== UNKNOWN)) observed.push(event);
      });
      const result = results.get(label);
      result.total += 1;
      const activity = features.filter(([amplitude]) => amplitude > profile.neutralLimit).length;
      const correct = label === NEUTRAL
        ? (live ? episodes.every(({ duration }) => duration < LIVE_MIN_EPISODE_MS) : activity === 0)
        : observed.length === 1 && observed[0] === label;
      result.correct += Number(correct);
      diagnostics.get(label).push({ activity, correct, episodes });
    }
    const passed = [...results.values()].every(({ correct, total }) => total === 5 && correct >= 4);
    if (passed) this.pipeline = candidate;
    return { passed, results, diagnostics };
  }

  activate() {
    if (!this.ready) return false;
    this.active = true;
    this.action = "";
    this.gate.reset();
    return true;
  }

  stop() {
    this.active = false;
    this.grid.pending = null;
    this.action = "";
    this.gate.reset();
  }

  receive(samples, at) {
    this.tick(at);
    if (!isFrame(samples)) {
      this.disconnect();
      return;
    }
    this.monitor.update(at);
    if (!this.ready) return;
    const accepted = this.gate.observe(signalFeatures(samples), at, this.pipeline);
    if (accepted) this.handleGesture(accepted, at);
  }

  handleGesture(label, at) {
    if (!this.ready || (!this.active && label !== "mode")) return;
    const gesture = GESTURES.find(gesture => gesture.key === label);
    if (!gesture) return;
    this.action = "";
    switch (label) {
      case "mode":
        if (this.active) this.stop();
        else this.activate();
        this.gate.observe([0, 0], at, this.pipeline);
        break;
      case "horizontal":
      case "vertical":
        this.grid.move(label);
        break;
      case "confirm":
        this.action = this.grid.confirm();
        break;
      case "cancel":
        this.action = this.grid.cancel();
        break;
    }
    this.feedback.push({
      gestureId: gesture.gestureId,
      commandId: gesture.commandId,
      expiresAt: at + FEEDBACK_MS,
    });
  }

  disconnect() {
    this.monitor.lose();
    this.stop();
  }

  tick(at) {
    if (this.monitor.expired(at)) this.disconnect();
    this.feedback = this.feedback.filter(pair => pair.expiresAt > at);
  }
}
