import { restoreCalibration } from './capture.js';
import { ControlController } from './control.js';
import { CLASSES, isFrame } from './signal.js';
import { createDataset, restoreDataset, includeLegacyPractice, countsFor, splitComplete, ModelCapture, beginRevision, evaluatePipeline } from './personal-model.js';
import { trainCNN, loadCNN } from './cnn.js';
import { meetsDemoTarget } from './demo-control.js';

const $ = id => document.getElementById(id);
const key = 'silent-control-personal-model-v2';
const names = { neutral: '静息', horizontal: '横向移动', vertical: '纵向移动', confirm: '确认', cancel: '取消', mode: '切换模式', unknown: '未识别', multiple: '多次触发' };
const phases = { train: '训练数据', validation: '验证数据', test: '最终测试' };
const motions = { 'Pucker left': '向左撇嘴', 'Pucker right': '向右撇嘴', 'Pucker forward': '撅嘴', 'Smile': '微笑', 'Open your mouth': '张嘴', 'Pucker left, then right': '先向左、再向右撇嘴', 'Purse your lips': '抿嘴', 'Open your mouth and hold': '张嘴并保持', 'Open and close your mouth once': '张嘴后合上一次', 'Gently tense your jaw and hold': '轻轻收紧下巴并保持' };
const messages = {
  'Correct': '正确', 'Recognized': '已识别', 'Unrecognized': '未识别',
  'No complete gesture detected': '没有检测到完整动作', 'No complete movement': '没有完整动作',
  'Multiple movements': '检测到多个动作', 'Mode hold below two seconds': '切换模式动作不足两秒',
  'Movement too brief': '动作过短', 'Low model score': '模型得分过低', 'Two gestures look similar': '与另一种动作过于相似', 'Pucker and smile are too similar': '左撇嘴与微笑难以区分，请放松后重做',
  'Signal interrupted. This trial was not counted.': '信号中断，本次未计入，请重新采集。',
  'Collect at least five rest examples.': '请先采集至少五次静息示例。',
  'Unknown collection phase.': '无法识别当前采集阶段。',
  'Lock the model before testing.': '请先训练并固定模型，再开始最终测试。',
  'The model is locked. Start a revision to collect more training data.': '模型已固定，请增加一轮训练数据后再补采。',
  'Finish training collection first.': '请先完成训练数据采集。',
  'Unrecognized model dataset.': '无法识别这个数据备份。',
  'Invalid or duplicate trial in dataset.': '备份包含无效或重复记录。',
  'The saved model does not match its training and validation data.': '保存的模型与训练、验证数据不匹配。',
  'Invalid collection targets.': '采集目标数量无效。',
  'Finish training and validation collection first.': '请先完成训练数据和验证数据采集。',
  'A validation class has no complete gestures. Check trial details and start a revision.': '某类验证动作没有完整记录，请检查动作并增加一轮采集。',
  'Start a new revision before retraining a tested model.': '请先增加一轮训练数据，再重新训练已测试过的模型。',
  'Training produced an invalid loss.': '训练数值异常，请保存备份后重试。',
  'Unsupported model.': '不支持这个模型版本。', 'Invalid model weights.': '模型参数无效。',
};
function chinese(value) {
  if (messages[value]) return messages[value];
  const match = /^Fewer than five usable (\w+) examples\. Check contact and repeat training\.$/.exec(value);
  if (match) return `“${names[match[1]] ?? match[1]}”可用的示例不足五次，请检查电极接触并补采。`;
  if (value.includes('; ')) return value.split('; ').map(chinese).join('；');
  return /[\u4e00-\u9fff]/.test(value) ? value : '操作未完成，请保存备份后重试。';
}
const controller = new ControlController();
let stored = localStorage.getItem(key), data, collector, pipeline, phase = null, busy = false, finalResult = null;
let saveError = false;
const wave = [], pen = $('model-wave').getContext('2d');
const show = (id, value) => { if ($(id).textContent !== value) $(id).textContent = value; };

function persist() {
  try {
    if (localStorage.getItem(key) !== stored) throw new Error('另一个标签页更新了数据，请先下载当前页面的备份，再刷新。');
    const next = JSON.stringify(data);
    localStorage.setItem(key, next); stored = next; saveError = false;
    show('save-status', `已在浏览器保存 ${data.trials.length} 次记录。点击“下载数据与模型备份”可保存到文件。`);
  } catch (error) {
    saveError = true; phase = null; collector?.pause();
    show('save-status', `保存失败，请保持页面打开并下载备份。${chinese(error.message)}`);
  }
  $('save-status').dataset.error = String(saveError);
  return !saveError;
}

function download(value, filename) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function table(headers, rows) {
  const element = document.createElement('table'), head = document.createElement('tr');
  headers.forEach(value => { const th = document.createElement('th'); th.textContent = value; head.append(th); });
  element.append(head);
  rows.forEach(row => { const tr = document.createElement('tr'); row.forEach(value => {
    const td = document.createElement('td'); td.textContent = value; tr.append(td);
  }); element.append(tr); });
  return element;
}

function updateResults() {
  const counts = ['train', 'validation', 'test'].map(split => countsFor(data, split));
  $('counts').replaceChildren(...table(['类别', '训练数据', '验证数据', '最终测试'], CLASSES.map(label => [names[label],
    ...counts.map((c, i) => `${c[label]}/${data.targets[['train', 'validation', 'test'][i]]}`)])).childNodes);
  const included = data.trials.filter(t => t.legacyPracticeIndex !== undefined).length;
  show('dataset-note', `训练集中已有 ${data.trials.filter(t => t.origin === 'legacy').length} 次旧记录，其中 ${included} 次来自旧练习。旧练习原始副本共 ${data.legacyPractice?.length ?? 0} 次，仍完整保留。`);
  finalResult = pipeline ? evaluatePipeline(pipeline, data.trials.filter(t => t.split === 'test')) : null;
  const validation = data.locked?.validation;
  if (data.locked && !phase && !busy) show('training-status', '模型已训练并保存，可以直接打开演示页试用。');
  show('model-status', data.locked
    ? `已固定第 ${data.locked.bestEpoch} 轮的模型，验证结果 ${validation.correct}/${validation.total}。${data.locked.profile.excluded.length} 次训练记录未满足完整动作要求，已保留但未用于拟合。模型得分不等于准确概率。${data.locked.profile.pairGuard ? ' 已启用左撇嘴／微笑严格判断，模糊动作会被拒绝。' : ''}`
    : '尚未训练 CNN。原来的校准仍保留在旧版页面。');
  if (!finalResult?.total && !validation) {
    show('result-summary', '尚未开始最终测试。'); $('metrics').replaceChildren(); $('confusion').replaceChildren(); $('trial-results').replaceChildren(); return;
  }
  const isFinal = Boolean(finalResult?.total);
  const r = isFinal ? finalResult : validation;
  show('result-summary', `${isFinal ? (splitComplete(data, 'test') ? '最终测试' : '测试进行中') : '验证结果（用于选择模型）'}：${r.correct}/${r.total}（${(r.accuracy * 100).toFixed(1)}%）。静息 ${r.restSeconds.toFixed(0)} 秒内误触发 ${r.falseTriggers} 次。${isFinal ? (passed() ? '已达到演示目标。' : '尚未达到演示目标。') : '可以直接试用；尚未完成独立测试。'}`);
  $('metrics').replaceChildren(table(['类别', '正确次数', '识别率'], CLASSES.map(label => {
    const n = r.byClass[label]; return [names[label], `${n.correct}/${n.total}`, n.total ? `${(n.correct / n.total * 100).toFixed(0)}%` : '—'];
  })));
  const columns = [...CLASSES, 'unknown', 'multiple'];
  $('confusion').replaceChildren(table(['要求动作／识别结果', ...columns.map(x => names[x])], CLASSES.map(label => [names[label], ...columns.map(c => r.confusion[label][c])])));
  $('trial-results').replaceChildren(...r.details.map(t => {
    const li = document.createElement('li'); li.textContent = `${names[t.expected]} → ${names[t.predicted]}。${chinese(t.reason)}`; return li;
  }));
}

function passed() { return meetsDemoTarget(data, finalResult); }
function disableControl() { controller.beginCalibration(); }

function dropSignal() {
  controller.disconnect();
  if (collector.trial) { collector.pause(); show('training-status', '信号中断。重新连接后，请重做本次采集。'); }
  render();
}

function render(at = performance.now()) {
  const valid = controller.monitor.status === 'valid';
  show('connection', valid ? 'Cyton 已连接' : '等待连接 Cyton');
  for (const split of ['train', 'validation', 'test']) {
    $(`collect-${split}`).disabled = !valid || busy || saveError || Boolean(phase) || splitComplete(data, split)
      || (split === 'test' ? !data.locked : Boolean(data.locked))
      || (split === 'validation' && !splitComplete(data, 'train'));
  }
  $('train').disabled = busy || Boolean(phase) || saveError || Boolean(data.locked)
    || !splitComplete(data, 'train') || !splitComplete(data, 'validation');
  $('revision').disabled = busy || Boolean(phase) || saveError || (!data.locked && !splitComplete(data, 'validation'));
  $('import').disabled = busy || Boolean(phase) || controller.active;
  $('import-button').disabled = $('import').disabled;
  const legacyRemaining = (data.legacyPractice ?? []).some((_, i) => !data.trials.some(t => t.id === `legacy-practice-${i}`));
  $('include-legacy').disabled = busy || Boolean(phase) || saveError || Boolean(data.locked) || !legacyRemaining;
  show('include-legacy', legacyRemaining ? '将旧练习加入训练集' : '旧练习已加入训练集');
  $('capture-panel').hidden = !phase;
  $('start-trial').disabled = !valid || Boolean(collector.trial) || !collector.next || saveError;
  if (phase && collector.next) {
    const target = collector.next.label, stage = collector.stage(at);
    show('trial-title', `${phases[phase]} · ${names[target]} · 第 ${countsFor(data, phase)[target] + 1}/${data.targets[phase]} 次`);
    const motion = target === 'neutral' ? '保持面部放松' : (motions[data.motions[target]] ?? data.motions[target]);
    show('cue', stage === 'ready' ? `${motion}。准备好后点击“开始本次采集”。` : stage === 'prepare' ? '放松，准备开始……'
      : stage === 'release' ? '结束动作，放松' : `${motion}${target === 'mode' ? '，持续到出现放松提示。' : target === 'neutral' ? '。' : '，保持到出现放松提示。'}`);
  }
  show('demo-availability', passed() ? '模型已通过最终测试，可以打开演示页使用。' : data.locked ? '当前模型已经可以直接试用，无需继续采集。独立测试尚未通过。' : '训练完成后即可打开演示页试用。');
}

function paint(samples) {
  wave.push(...samples); if (wave.length > 750) wave.splice(0, wave.length - 750);
  const w = 720, h = 180, scale = Math.max(4, ...wave.map(Math.abs));
  pen.fillStyle = '#0d302d'; pen.fillRect(0, 0, w, h); pen.strokeStyle = '#88f2bf'; pen.beginPath();
  wave.forEach((x, i) => { const px = i / 749 * w, py = h / 2 - x / scale * h * .43; if (i) pen.lineTo(px, py); else pen.moveTo(px, py); }); pen.stroke();
}

function receive(samples) {
  if (!isFrame(samples)) { dropSignal(); return; }
  const now = performance.now();
  if (controller.monitor.expired(now)) dropSignal();
  controller.receive(samples, now); paint(samples);
  const outcome = phase ? collector.receive(samples, now) : null;
  if (outcome?.retry) show('training-status', chinese(outcome.reason));
  if (outcome?.trial) {
    const current = phase;
    if (persist()) {
      if (!collector.choose(current)) { phase = null; show('training-status', `${phases[current]}采集完成。`); }
      else show('training-status', '本次已保存。请放松后再开始下一次。');
    }
    updateResults();
  }
  render(now);
}

async function init() {
  try {
    const legacy = restoreCalibration(localStorage.getItem('silent-control-calibration-v1'));
    data = stored ? restoreDataset(stored) : createDataset(legacy);
    collector = new ModelCapture(data);
    await globalThis.tf.ready();
    if (data.locked) pipeline = loadCNN(globalThis.tf, data.locked);
  } catch (error) {
    show('save-status', `无法打开保存的数据：${chinese(error.message)} 原有记录未被修改。`);
    document.querySelectorAll('button,input').forEach(e => e.disabled = true); return;
  }
  persist(); updateResults(); render();
  const stream = new EventSource('/signal');
  stream.onmessage = event => { try { receive(JSON.parse(event.data)); } catch (error) { dropSignal(); show('training-status', chinese(error.message)); } };
  stream.onerror = dropSignal;
  const timer = setInterval(() => { if (controller.monitor.expired(performance.now())) dropSignal(); controller.tick(performance.now()); render(); }, 100);
  window.addEventListener('pagehide', () => { collector.pause(); stream.close(); clearInterval(timer); });

  for (const split of ['train', 'validation', 'test']) $(`collect-${split}`).addEventListener('click', () => {
    try { disableControl(); if (collector.choose(split)) phase = split; } catch (error) { show('training-status', chinese(error.message)); } render();
  });
  $('start-trial').onclick = () => { collector.begin(performance.now()); render(); };
  $('pause').onclick = () => { collector.pause(); phase = null; show('training-status', '已暂停，完成的记录已保存。'); render(); };
  $('include-legacy').onclick = () => {
    try {
      download(data, 'Silent-Control-before-adding-legacy-practice.json');
      const count = includeLegacyPractice(data);
      if (persist()) show('training-status', `已将 ${count} 次旧练习加入训练集，验证和最终测试数据保持独立。`);
      updateResults(); render();
    } catch (error) { show('training-status', chinese(error.message)); }
  };
  $('export').onclick = () => download(data, `Silent-Control-CNN-${new Date().toISOString().slice(0, 10)}.json`);
  $('import-button').onclick = () => $('import').click();
  $('import').onchange = async event => {
    try {
      const file = event.target.files[0]; if (!file) return;
      if (file.size > 30 * 1024 * 1024) throw new Error('备份文件超过 30 MB。');
      const restored = restoreDataset(await file.text());
      const model = restored.locked ? loadCNN(globalThis.tf, restored.locked) : null;
      if (!window.confirm('要导入这个备份吗？导入前会先下载当前数据的副本。')) { model?.dispose(); return; }
      download(data, 'Silent-Control-before-restore.json'); disableControl(); pipeline?.dispose();
      data = restored; collector = new ModelCapture(data); pipeline = model;
      persist(); updateResults(); render();
    } catch (error) { show('training-status', chinese(error.message)); }
    event.target.value = '';
  };
  $('revision').onclick = () => {
    if (!window.confirm('要保存当前模型及验证、测试结果，并为每类增加五次训练采集吗？之后需要重新采集验证数据和最终测试数据。')) return;
    download(data, 'Silent-Control-before-new-round.json'); disableControl(); pipeline?.dispose(); pipeline = null;
    beginRevision(data); collector = new ModelCapture(data); persist(); updateResults(); render();
  };
  $('train').onclick = async () => {
    busy = true; disableControl(); render();
    try {
      const trained = await trainCNN(globalThis.tf, data, progress => show('training-status',
        `正在训练：第 ${progress.epoch}/120 轮 · 验证损失 ${progress.validationLoss.toFixed(3)}`));
      pipeline?.dispose(); pipeline = trained.pipeline; data.locked = trained.locked;
      persist(); updateResults(); show('training-status', 'CNN 已固定，可以直接试用。最终测试可在之后进行。');
    } catch (error) { show('training-status', chinese(error.message)); }
    finally { busy = false; render(); }
  };
}
init();
