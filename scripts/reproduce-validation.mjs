import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { restoreDataset, evaluatePipeline } from '../src/personal-model.js';
import { loadCNN } from '../src/cnn.js';
const tf = createRequire(import.meta.url)('../src/vendor/tf.cjs');
await tf.setBackend('cpu');
await tf.ready();
const data = restoreDataset(await fs.readFile(process.argv[2] || new URL('../examples/personal-demo.json', import.meta.url), 'utf8'));
const pipeline = loadCNN(tf, data.locked);
try {
  const result = evaluatePipeline(pipeline, data.trials.filter(t => t.split === 'validation'));
  console.log(JSON.stringify({evaluation: 'Earlier CNN validation; before demo timing rules',
    total: result.total, correct: result.correct, accuracy: result.accuracy,
    byClass: result.byClass, falseTriggers: result.falseTriggers, restSeconds: result.restSeconds,
    independentTestTrials: data.trials.filter(t => t.split === 'test').length,
    misses: result.details.filter(t => !t.correct).map(t => ({expected: t.expected, predicted: t.predicted, reason: t.reason}))}, null, 2));
  if (result.correct !== data.locked.validation.correct || result.total !== data.locked.validation.total) process.exitCode = 1;
} finally { pipeline.dispose(); }
