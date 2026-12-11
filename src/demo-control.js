import { GridModel } from './control.js';
import { splitComplete } from './personal-model.js';

export const PHRASES = [
  ['Yes', 'Answer'], ['No', 'Answer'], ['Water, please', 'Need'], ['I need help', 'Need'],
  ['Please wait', 'Conversation'], ['I feel comfortable', 'Comfort'], ['I feel uncomfortable', 'Comfort'], ['Please repeat', 'Conversation'],
  ['Thank you', 'Conversation'], ["I'm finished", 'Conversation'], ['Call someone', 'Need'], ['I need a break', 'Comfort'],
];

export class MessageGrid extends GridModel {
  constructor() { super(); this.message = ''; this.commits = 0; }
  confirm() {
    if (this.pending === null) return super.confirm();
    const cell = this.pending;
    this.pending = null;
    this.marked = new Set([cell]);
    this.message = PHRASES[cell][0];
    this.commits++;
    return 'Message selected';
  }
}

export function meetsDemoTarget(data, result) {
  return Boolean(data.locked && result && splitComplete(data, 'test') && result.accuracy >= .9
    && result.falseTriggers === 0 && Object.values(result.byClass).every(s => s.total >= 10 && s.correct / s.total >= .8));
}

export function demoAccess(data, result) {
  if (!data.locked) return 'unavailable';
  return meetsDemoTarget(data, result) ? 'tested' : 'practice';
}

export const DEMO_TIMING = Object.freeze({
  version: 'short-pucker-long-smile-v1',
  moveMinMs: 300, moveMaxMs: 1000, confirmMinMs: 1800, confirmMaxMs: 3000,
  pairMinScore: .7, pairMargin: .2,
});

export function timedDemoDecision(decision) {
  const pair = ['horizontal', 'confirm'];
  if (!pair.includes(decision.closest)) return { ...decision };
  const scores = decision.scores ?? {};
  const pairScore = (scores.horizontal ?? 0) + (scores.confirm ?? 0);
  const otherScore = Math.max(0, ...Object.entries(scores).filter(([label]) => !pair.includes(label)).map(([, score]) => score));
  const result = { ...decision, baseLabel: decision.label, label: 'unknown', policy: DEMO_TIMING.version };
  if (pairScore < DEMO_TIMING.pairMinScore || pairScore - otherScore < DEMO_TIMING.pairMargin) {
    return { ...result, reason: 'Gesture family unclear' };
  }
  const ms = decision.duration;
  if (ms >= DEMO_TIMING.moveMinMs && ms <= DEMO_TIMING.moveMaxMs) {
    return { ...result, label: 'horizontal', reason: 'Brief pucker/smile movement' };
  }
  if (ms >= DEMO_TIMING.confirmMinMs && ms <= DEMO_TIMING.confirmMaxMs) {
    return { ...result, label: 'confirm', reason: 'Sustained pucker/smile movement' };
  }
  return { ...result, reason: 'Use a brief pucker or sustained smile' };
}

export class TimedDemoPipeline {
  constructor(base) { this.base = base; this.profile = base.profile; this.lastDecision = null; }
  classifyEpisode(rows, duration) {
    this.base.classifyEpisode(rows, duration);
    this.lastDecision = timedDemoDecision(this.base.lastDecision);
    return this.lastDecision.label;
  }
  dispose() { this.base.dispose(); }
}
