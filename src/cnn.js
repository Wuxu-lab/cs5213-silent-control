import { GESTURES, MODE_HOLD_MS, UNKNOWN } from './signal.js';
import { episodesOf, prepareExamples, evaluatePipeline, trainingFingerprint, splitComplete } from './personal-model.js';

export const CNN_LABELS = GESTURES.map(g => g.key);
export const STEPS = 48;
const avg = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
const safeLog = n => Math.log(Math.max(n, 1e-8));

export function resample(rows) {
  return Array.from({ length: STEPS }, (_, i) => {
    const at = i * (rows.length - 1) / (STEPS - 1), a = Math.floor(at), b = Math.ceil(at);
    return [0, 1].map(j => {
      const transform = r => j === 0 ? safeLog(r[0]) : r[1];
      return transform(rows[a]) * (1 - (at - a)) + transform(rows[b]) * (at - a);
    });
  });
}

export function createCNN(tf) {
  const sequence = tf.input({ shape: [STEPS, 2], name: 'sequence' });
  const duration = tf.input({ shape: [1], name: 'duration' });
  const regularizer = tf.regularizers.l2({ l2: .001 });
  let x = tf.layers.conv1d({ filters: 8, kernelSize: 5, padding: 'same', activation: 'relu',
    kernelInitializer: tf.initializers.glorotUniform({ seed: 5213 }), kernelRegularizer: regularizer }).apply(sequence);
  x = tf.layers.averagePooling1d({ poolSize: 2, strides: 2 }).apply(x);
  x = tf.layers.conv1d({ filters: 16, kernelSize: 3, padding: 'same', activation: 'relu',
    kernelInitializer: tf.initializers.glorotUniform({ seed: 5214 }), kernelRegularizer: regularizer }).apply(x);
  x = tf.layers.flatten().apply(x);
  x = tf.layers.concatenate().apply([x, duration]);
  x = tf.layers.dense({ units: 12, activation: 'relu', kernelRegularizer: regularizer,
    kernelInitializer: tf.initializers.glorotUniform({ seed: 5215 }) }).apply(x);
  x = tf.layers.dropout({ rate: .20, seed: 5216 }).apply(x);
  const output = tf.layers.dense({ units: 5, activation: 'softmax',
    kernelInitializer: tf.initializers.glorotUniform({ seed: 5217 }) }).apply(x);
  return tf.model({ inputs: [sequence, duration], outputs: output });
}

export function prepareTraining(data) {
  if (!splitComplete(data, 'train') || !splitComplete(data, 'validation')) {
    throw new Error('Finish training and validation collection first.');
  }
  const baseline = prepareExamples(data.trials);
  const makeRows = split => data.trials.filter(t => t.split === split && CNN_LABELS.includes(t.label)).flatMap(t => {
    const episodes = episodesOf(t, baseline.neutralLimit, { ...baseline, trainingExtraction: split === 'train' });
    if (episodes.length !== 1 || (t.label === 'mode' && episodes[0].duration < MODE_HOLD_MS)) return [];
    return [{ id: t.id, label: t.label, duration: safeLog(episodes[0].duration / 1000), sequence: resample(episodes[0].rows) }];
  });
  const train = makeRows('train'), validation = makeRows('validation');
  if (CNN_LABELS.some(label => validation.filter(t => t.label === label).length === 0)) {
    throw new Error('A validation class has no complete gestures. Check trial details and start a revision.');
  }
  const channels = [0, 1].map(j => train.flatMap(t => t.sequence.map(r => r[j])));
  const means = channels.map(avg);
  const scales = channels.map((xs, j) => Math.max(j ? .1 : .25, Math.sqrt(avg(xs.map(x => (x - means[j]) ** 2)))));
  const durationMean = avg(train.map(t => t.duration));
  const durationScale = Math.max(.2, Math.sqrt(avg(train.map(t => (t.duration - durationMean) ** 2))));
  return { train, validation, profile: { kind: 'cnn-v1', live: true, neutralLimit: baseline.neutralLimit, adaptiveBaseline: true, releaseMs: baseline.releaseMs,
    means, scales, durationMean, durationScale, excluded: baseline.excluded,
    trainingIds: baseline.trainingIds, scoreThreshold: .7, margin: .2 } };
}

function tensors(tf, rows, profile) {
  return [tf.tensor3d(rows.map(t => t.sequence.map(r => r.map((n, j) => (n - profile.means[j]) / profile.scales[j])))),
    tf.tensor2d(rows.map(t => [(t.duration - profile.durationMean) / profile.durationScale])),
    tf.tensor2d(rows.map(t => CNN_LABELS.map(label => Number(label === t.label))))];
}

export function pairDecisionGuard(first, second, profile) {
  const guard = profile.pairGuard;
  if (!guard || !['horizontal', 'confirm'].includes(first.label)
    || !['horizontal', 'confirm'].includes(second.label)) return false;
  return first.score < guard.minScore || first.score - second.score < guard.minMargin;
}

export class CNNPipeline {
  constructor(tf, model, profile) { this.tf = tf; this.model = model; this.profile = profile; this.lastDecision = null; }
  classifyEpisode(rows, duration) {
    if (duration < 250) {
      this.lastDecision = { label: UNKNOWN, reason: 'Movement too brief', duration };
      return UNKNOWN;
    }
    const scores = this.tf.tidy(() => {
      const [sequence, time, labels] = tensors(this.tf, [{ sequence: resample(rows), duration: safeLog(duration / 1000), label: '' }], this.profile);
      return Array.from(this.model.predict([sequence, time]).dataSync());
    });
    const ranked = CNN_LABELS.map((label, i) => ({ label, score: scores[i] })).sort((a, b) => b.score - a.score);
    const [first, second] = ranked;
    let reason = 'Recognized';
    if (first.label === 'mode' && duration < MODE_HOLD_MS) reason = 'Mode hold below two seconds';
    else if (first.score < this.profile.scoreThreshold) reason = 'Low model score';
    else if (first.score - second.score < this.profile.margin) reason = 'Two gestures look similar';
    else if (pairDecisionGuard(first, second, this.profile)) reason = 'Pucker and smile are too similar';
    this.lastDecision = { label: reason === 'Recognized' ? first.label : UNKNOWN, closest: first.label,
      alternative: second.label, score: first.score, separation: first.score - second.score, reason, duration,
      scores: Object.fromEntries(ranked.map(item => [item.label, item.score])) };
    return this.lastDecision.label;
  }
  dispose() { this.model.dispose(); }
}

export async function trainCNN(tf, data, onProgress = () => {}, options = {}) {
  if (data.locked || data.trials.some(t => t.split === 'test')) throw new Error('Start a new revision before retraining a tested model.');
  const { train, validation, profile } = prepareTraining(data);
  const model = createCNN(tf);
  if (options.initialWeights) {
    const initial = options.initialWeights.map(w => tf.tensor(w.values, w.shape));
    try { model.setWeights(initial); } finally { initial.forEach(t => t.dispose()); }
  }
  const optimizer = tf.train.adam(options.learningRate ?? .003);
  model.compile({ optimizer, loss: 'categoricalCrossentropy', metrics: ['accuracy'] });
  const fittingRows = options.amplitudeAugmentation
    ? train.flatMap(t => [.8, 1, 1.2].map(scale => ({ ...t,
      sequence: t.sequence.map(([amplitude, variation]) => [amplitude + Math.log(scale), variation]) })))
    : train;
  const [x, duration, y] = tensors(tf, fittingRows, profile);
  const [vx, vd, vy] = tensors(tf, validation, profile);
  let bestLoss = Infinity, bestWeights = null, stale = 0, bestEpoch = 0;
  try {
    await model.fit([x, duration], y, { epochs: options.epochs ?? 120, batchSize: 16, shuffle: true,
      validationData: [[vx, vd], vy], yieldEvery: 'epoch', callbacks: {
        onEpochEnd: async (epoch, logs) => {
          if (!Number.isFinite(logs.val_loss)) throw new Error('Training produced an invalid loss.');
          if (logs.val_loss < bestLoss - .0001) {
            bestLoss = logs.val_loss; stale = 0; bestEpoch = epoch + 1;
            bestWeights?.forEach(w => w.dispose());
            bestWeights = model.getWeights().map(w => w.clone());
          } else stale++;
          onProgress({ epoch: epoch + 1, loss: logs.loss, validationLoss: logs.val_loss });
          if (stale >= (options.patience ?? 15) && epoch >= 29) model.stopTraining = true;
        },
      } });
    model.setWeights(bestWeights);
    const pipeline = new CNNPipeline(tf, model, profile);
    const heldValidation = data.trials.filter(t => t.split === 'validation');
    let best = null;
    for (const scoreThreshold of [.55, .7, .85]) for (const margin of [.1, .2, .3]) {
      Object.assign(profile, { scoreThreshold, margin });
      const result = evaluatePipeline(pipeline, heldValidation);
      const wrong = result.details.filter(t => !t.correct && !['neutral', UNKNOWN].includes(t.predicted)).length;
      const cost = result.total - result.correct + wrong;
      if (!best || cost < best.cost || (cost === best.cost && result.correct > best.result.correct)
        || (cost === best.cost && result.correct === best.result.correct && scoreThreshold > best.scoreThreshold)) {
        best = { scoreThreshold, margin, cost, result };
      }
    }
    Object.assign(profile, { scoreThreshold: best.scoreThreshold, margin: best.margin });
    const locked = { kind: 'cnn-v1', fingerprint: trainingFingerprint(data.trials), profile: structuredClone(profile),
      weights: model.getWeights().map(w => ({ shape: w.shape, values: Array.from(w.dataSync()) })),
      validation: best.result, bestEpoch,
      trainingSettings: { maxEpochs: options.epochs ?? 120, learningRate: options.learningRate ?? .003,
        patience: options.patience ?? 15, continuedFromPreviousWeights: Boolean(options.initialWeights), amplitudeAugmentation: Boolean(options.amplitudeAugmentation) }, parameters: model.countParams(), lockedAt: new Date().toISOString() };
    return { pipeline, locked };
  } catch (error) { model.dispose(); throw error; }
  finally { [x, duration, y, vx, vd, vy].forEach(t => t.dispose()); bestWeights?.forEach(w => w.dispose()); optimizer.dispose(); }
}

export function loadCNN(tf, locked) {
  if (locked.kind !== 'cnn-v1') throw new Error('Unsupported model.');
  const model = createCNN(tf);
  const tensors = [];
  try {
    for (const w of locked.weights) {
      if (w.values.some(n => !Number.isFinite(n))) throw new Error('Invalid model weights.');
      tensors.push(tf.tensor(w.values, w.shape));
    }
    model.setWeights(tensors);
    return new CNNPipeline(tf, model, structuredClone(locked.profile));
  } catch (error) { model.dispose(); throw error; }
  finally { tensors.forEach(t => t.dispose()); }
}
