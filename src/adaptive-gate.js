import { EpisodeGate } from './control.js';
import { MODE_HOLD_MS } from './signal.js';

export function median(values) {
  return values.toSorted((a, b) => a - b)[Math.floor((values.length - 1) / 2)];
}

export class AdaptiveEpisodeGate {
  constructor(onRelease) { this.onRelease = onRelease; this.reset(); }
  reset() {
    this.warmup = []; this.rest = []; this.baseline = null; this.episode = null;
    this.neutralSince = null; this.lastAt = null; this.armed = false;
  }
  observe(features, at, pipeline) {
    if (this.lastAt !== null && at - this.lastAt > 275) this.reset();
    this.lastAt = at;
    if (this.baseline === null) {
      this.warmup.push(features[0]);
      if (this.warmup.length >= 8) {
        this.baseline = Math.max(1e-7, median(this.warmup)); this.rest = [...this.warmup]; this.neutralSince = at;
      }
      return null;
    }
    const normalized = [features[0] / this.baseline, features[1]];
    if (normalized[0] <= pipeline.profile.neutralLimit) {
      this.neutralSince ??= at;
      if (this.episode) {
        const episode = this.episode;
        if (at - this.neutralSince < pipeline.profile.releaseMs) { episode.quiet.push(normalized); return null; }
        this.episode = null;
        const duration = this.neutralSince - episode.startedAt;
        const label = pipeline.classifyEpisode(episode.frames, duration);
        const tooShort = label === 'mode' && duration < MODE_HOLD_MS;
        this.armed = true;
        this.onRelease?.({ label, duration, tooShort });
        return tooShort ? null : label;
      }
      this.rest.push(features[0]); if (this.rest.length > 30) this.rest.shift();
      this.baseline = Math.max(1e-7, median(this.rest));
      this.armed = at - this.neutralSince >= 300;
      return null;
    }
    this.neutralSince = null;
    if (this.armed && !this.episode) {
      this.episode = { frames: [], quiet: [], startedAt: at }; this.armed = false;
    }
    if (this.episode) {
      if (at - this.episode.startedAt > 4500) { this.episode = null; this.armed = false; }
      else { this.episode.frames.push(...this.episode.quiet, normalized); this.episode.quiet = []; }
    }
    return null;
  }
}

export function createEpisodeGate(profile, onRelease) {
  return profile.adaptiveBaseline ? new AdaptiveEpisodeGate(onRelease) : new EpisodeGate(onRelease);
}
