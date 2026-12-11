import assert from "node:assert/strict";
import test from "node:test";
import { LiveCapture, calibrationCheckpoint, restoreCalibration } from "../src/capture.js";
import { ControlController, GridModel } from "../src/control.js";
import { CLASSES, GESTURES, SyntheticAcquisition, signalFeatures, syntheticFrame } from "../src/signal.js";

const sampleCalibration = () => new SyntheticAcquisition({}).calibrationData();

function fixture({ calibrated = true } = {}) {
  const control = new ControlController();
  let now = 0;
  let seed = 40000;
  function frames(label, number = 1, step = 100) {
    for (let index = 0; index < number; index++) {
      now += step;
      control.receive(syntheticFrame(label, seed++), now);
    }
  }
  frames("neutral");
  if (calibrated) {
    const { examples, practice } = sampleCalibration();
    assert.equal(control.calibrate(examples, practice).passed, true);
    frames("neutral", 4);
  }
  function episode(label, duration = 5) {
    frames(label, duration);
    frames("neutral", 4);
  }
  return { control, frames, episode, now: () => now };
}

test("starts inactive and requires calibration and a live signal", () => {
  const { control, episode } = fixture({ calibrated: false });
  assert.equal(control.active, false);
  assert.equal(control.activate(), false);
  episode("mode", 24);
  assert.equal(control.active, false);
  const { examples, practice } = sampleCalibration();
  assert.equal(control.calibrate(examples, practice).passed, true);
  control.disconnect();
  assert.equal(control.activate(), false);
});

test("practice requires four correct trials per class", () => {
  const { control } = fixture({ calibrated: false });
  const { examples, practice } = sampleCalibration();
  assert.equal(control.calibrate(examples.slice(1), practice), null);
  const unrelated = practice.filter(({ label }) => label === "confirm");
  const badMode = practice.filter(({ label }) => label === "mode").slice(0, 2);
  badMode.forEach((trial, index) => Object.assign(trial, {
    frames: unrelated[index].frames, times: unrelated[index].times,
  }));
  const result = control.calibrate(examples, practice);
  assert.deepEqual(result.results.get("mode"), { total: 5, correct: 3 });
  assert.equal(result.passed, false);
  assert.equal(control.activate(), false);
});

test("inactive control ignores grid gestures", () => {
  const { control, episode } = fixture();
  for (const label of ["horizontal", "vertical", "confirm", "cancel"]) {
    for (let attempt = 0; attempt < 10; attempt++) episode(label);
  }
  assert.equal(control.grid.selected, 0);
  assert.equal(control.grid.pending, null);
  assert.deepEqual(control.feedback, []);
});

test("mode toggle needs a two-second hold and release", () => {
  const { control, frames, episode } = fixture();
  episode("mode", 19);
  assert.equal(control.active, false);
  frames("mode", 20);
  assert.equal(control.active, false);
  frames("neutral", 4);
  assert.equal(control.active, true);
  assert.equal(control.feedback[0].commandId, "C5");
  episode("mode", 22);
  assert.equal(control.active, false);
});

test("signal interruption breaks a mode hold", () => {
  const { control, frames } = fixture();
  frames("mode", 10);
  frames("mode", 1, 500);
  frames("mode", 15);
  frames("neutral", 4);
  assert.equal(control.active, false);
});

test("both grid axes wrap", () => {
  const { control, episode } = fixture();
  episode("mode", 24);
  for (let move = 0; move < 4; move++) episode("horizontal");
  assert.equal(control.grid.selected, 0);
  episode("horizontal");
  for (let move = 0; move < 2; move++) episode("vertical");
  assert.equal(control.grid.selected, 9);
  episode("vertical");
  assert.equal(control.grid.selected, 1);
});

test("a held gesture moves the grid once", () => {
  const { control, frames } = fixture();
  control.activate();
  frames("neutral", 4);
  frames("horizontal", 30);
  assert.equal(control.grid.selected, 0);
  frames("neutral", 2);
  assert.equal(control.grid.selected, 1);
  frames("horizontal", 5);
  frames("neutral", 4);
  assert.equal(control.grid.selected, 1);
  frames("horizontal", 5);
  frames("neutral", 1);
  assert.equal(control.grid.selected, 2);
});

test("unknown gestures leave the grid alone", () => {
  const { control, frames, episode } = fixture();
  control.activate();
  frames("neutral", 4);
  episode("unknown", 7);
  assert.equal(control.grid.selected, 0);
  assert.deepEqual(control.feedback, []);
  episode("vertical");
  assert.equal(control.grid.selected, 4);
});

test("confirm and cancel a mark", () => {
  const { control, episode } = fixture();
  episode("mode", 25);
  episode("cancel");
  assert.equal(control.action, "Nothing to cancel");
  episode("confirm");
  assert.equal(control.grid.pending, 0);
  episode("vertical");
  assert.equal(control.grid.selected, 0);
  episode("cancel");
  assert.equal(control.grid.pending, null);
  assert.equal(control.grid.marked.size, 0);
  episode("confirm");
  episode("confirm");
  assert.equal(control.grid.pending, null);
  assert.deepEqual([...control.grid.marked], [0]);
  episode("confirm");
  episode("confirm");
  assert.equal(control.grid.marked.size, 0);
});

test("confirmation requires a selection", () => {
  const grid = new GridModel();
  grid.row = null;
  assert.equal(grid.confirm(), "No selection");
  assert.equal(grid.pending, null);
});

test("new feedback leaves earlier feedback visible", () => {
  const { control, frames, now } = fixture();
  control.activate();
  frames("neutral", 4);
  frames("horizontal");
  frames("neutral", 1);
  const first = now();
  frames("neutral", 2);
  frames("neutral");
  frames("vertical");
  frames("neutral");
  assert.deepEqual(control.feedback.map(({ gestureId, commandId }) => [gestureId, commandId]),
    [["G1", "C1"], ["G2", "C2"]]);
  control.tick(first + 999);
  assert.equal(control.feedback.length, 2);
  control.tick(first + 1000);
  assert.deepEqual(control.feedback.map(({ commandId }) => commandId), ["C2"]);
});

test("stop and signal loss turn control off", () => {
  const { control, frames, episode, now } = fixture();
  assert.equal(control.activate(), true);
  frames("neutral", 4);
  episode("confirm");
  assert.equal(control.grid.pending, 0);
  control.stop();
  assert.equal(control.grid.pending, null);
  assert.equal(control.active, false);
  assert.equal(control.activate(), true);
  control.disconnect();
  assert.equal(control.monitor.status, "lost");
  assert.equal(control.active, false);
  frames("neutral", 4);
  assert.equal(control.monitor.status, "valid");
  assert.equal(control.active, false);
  assert.equal(control.activate(), true);
  control.tick(now() + 999);
  assert.equal(control.active, true);
  control.tick(now() + 1000);
  assert.equal(control.monitor.status, "lost");
  assert.equal(control.active, false);
  frames("neutral", 4, 300);
  assert.equal(control.active, false);
});

test("live calibration schedules examples and practice for every class", () => {
  const capture = new LiveCapture();
  const neutral = syntheticFrame("neutral", 1);
  let at = 0;
  capture.begin(at);
  assert.equal(capture.stage(at + 500), "prepare");
  assert.equal(capture.stage(at + 1200), "perform");
  assert.equal(capture.stage(at + 2800), "release");
  capture.receive(neutral, at);
  assert.equal(capture.receive(neutral, at + 4000), "retry");
  assert.equal(capture.count, 0);
  while (!capture.complete) {
    capture.begin(at);
    const end = at + capture.cueEnd + 950;
    while (at <= end) {
      capture.receive(neutral, at);
      at += 100;
    }
  }
  for (const label of CLASSES) {
    assert.equal(capture.examples.filter(trial => trial.label === label).length, 5);
    assert.equal(capture.practice.filter(trial => trial.label === label).length, 5);
  }
});

test("five minutes at rest produce zero commands in either mode", () => {
  const { control, frames } = fixture();
  frames("neutral", 3000);
  assert.equal(control.active, false);
  assert.equal(control.grid.selected, 0);
  assert.deepEqual(control.feedback, []);
  assert.equal(control.activate(), true);
  frames("neutral", 3000);
  assert.equal(control.active, true);
  assert.equal(control.grid.selected, 0);
  assert.deepEqual(control.feedback, []);
});

test("pausing keeps finished trials", () => {
  const capture = new LiveCapture();
  const baseline = syntheticFrame("neutral", 1);
  capture.begin(0);
  for (let at = 0; at <= 3400; at += 100) capture.receive(baseline, at);
  assert.equal(capture.examples.length, 1);
  const first = capture.examples[0];

  capture.begin(3500);
  capture.receive(baseline, 3600);
  capture.pause();

  assert.equal(capture.trial, null);
  assert.deepEqual(capture.examples, [first]);
  assert.equal(capture.label, "neutral");
  assert.equal(capture.receive(baseline, 3700), undefined);
});

test("retrying two gestures keeps the other trials", () => {
  const capture = new LiveCapture();
  const { examples, practice } = sampleCalibration();
  capture.examples.push(...examples);
  capture.practice.push(...practice);
  assert.equal(capture.complete, true);

  const replace = new Set(["horizontal", "vertical"]);
  capture.recollect(replace);
  assert.equal(capture.complete, false);
  assert.equal(capture.label, "horizontal");
  assert.deepEqual(capture.examples, examples.filter(trial => !replace.has(trial.label)));
  assert.deepEqual(capture.practice, practice.filter(trial => !replace.has(trial.label)));

  let at = 0;
  while (!capture.complete) {
    const label = capture.label;
    assert.equal(replace.has(label), true);
    const target = capture.collectingExamples ? capture.examples : capture.practice;
    capture.begin(at);
    const end = at + capture.cueEnd + 900;
    while (at <= end) {
      capture.receive(syntheticFrame(label, at), at);
      at += 100;
    }
    assert.equal(target.at(-1).label, label);
  }
  assert.equal(capture.examples.length, 30);
  assert.equal(capture.practice.length, 30);
  for (const trial of practice.filter(trial => !replace.has(trial.label))) {
    assert.ok(capture.practice.includes(trial));
  }
});

test("checkpoints keep completed trial features", () => {
  const capture = new LiveCapture();
  const motions = new Map(GESTURES.map(({ key, motion }) => [key, motion]));
  capture.begin(0);
  for (let at = 0; at <= 3400; at += 100) capture.receive(syntheticFrame("neutral", at), at);
  capture.begin(3500);
  capture.receive(syntheticFrame("neutral", 2), 3600);

  const saved = calibrationCheckpoint(capture, motions);
  assert.doesNotMatch(saved, /"frames"|"trial"/);
  const restored = restoreCalibration(saved);
  assert.equal(restored.capture.count, 1);
  assert.equal(restored.capture.trial, null);
  assert.deepEqual(restored.capture.examples, capture.examples);
  assert.deepEqual(restored.motions, motions);
  assert.equal(restoreCalibration(saved.replace('"version":1', '"version":2')), null);
});

test("saved features give the same scores as raw trials", () => {
  const capture = new LiveCapture();
  const motions = new Map(GESTURES.map(({ key, motion }) => [key, motion]));
  const { examples, practice } = sampleCalibration();
  const extract = ({ label, frames, times }) => ({ label, features: frames.map(signalFeatures), times });
  capture.examples = examples.map(extract);
  capture.practice = practice.map(extract);
  const saved = restoreCalibration(calibrationCheckpoint(capture, motions)).capture;
  assert.equal(saved.complete, true);
  const control = new ControlController();
  assert.deepEqual(control.calibrate(saved.examples, saved.practice), control.calibrate(examples, practice));
});

test("live recognition bridges brief signal dips", () => {
  const makeTrials = seed => CLASSES.flatMap((label, group) =>
    Array.from({ length: 5 }, (_, attempt) => {
      const duration = label === "mode" ? 26 : 12;
      const parts = [...Array(7).fill("neutral"), ...Array(duration).fill(label), ...Array(6).fill("neutral")];
      if (label === "vertical") parts[12] = "neutral";
      if (label === "confirm") parts[5] = "confirm";
      const frames = parts.map((part, index) => syntheticFrame(part, seed + group * 300 + attempt * 41 + index));
      return { label, frames, times: frames.map((_, index) => index * 100) };
    }),
  );
  const result = new ControlController().calibrate(makeTrials(9000), makeTrials(17000), { live: true });
  assert.equal(result.passed, true);
  assert.equal(result.results.get("vertical").correct, 5);
  assert.equal(result.results.get("confirm").correct, 5);
});

test("short-open Cancel changes only its own capture window", () => {
  const makeTrials = seed => CLASSES.flatMap((label, group) =>
    Array.from({ length: 5 }, (_, attempt) => {
      const duration = label === "mode" ? 26 : label === "cancel" ? 6 : 12;
      const parts = [...Array(7).fill("neutral"), ...Array(duration).fill(label), ...Array(6).fill("neutral")];
      const frames = parts.map((part, index) => syntheticFrame(part, seed + group * 450 + attempt * 41 + index));
      return { label, frames, times: frames.map((_, index) => index * 100) };
    }),
  );
  const control = new ControlController();
  const result = control.calibrate(makeTrials(65700), makeTrials(86500), { live: true, shortCancel: true });
  assert.equal(result.passed, true);
  assert.equal(result.results.get("cancel").correct, 5);
  const capture = new LiveCapture(true);
  capture.examples = makeTrials(65700).filter(({ label }) => label !== "cancel");
  assert.equal(capture.label, "cancel");
  assert.equal(capture.cueEnd, 1900);
  const motions = new Map(GESTURES.map(({ key, motion }) => [key, motion]));
  const exampleOnly = new LiveCapture(true);
  assert.equal(restoreCalibration(calibrationCheckpoint(exampleOnly, motions)).capture.shortCancel, true);
});

test("Cancel accepts a short open just over one second", () => {
  const makeTrials = (seed, practice) => CLASSES.flatMap((label, group) =>
    Array.from({ length: 5 }, (_, attempt) => {
      const duration = label === "mode" ? 26 : label === "cancel" ? (practice ? 11 : 10 + (attempt % 3)) : 15;
      const parts = [...Array(7).fill("neutral"), ...Array(duration).fill(label), ...Array(6).fill("neutral")];
      const frames = parts.map((part, index) => syntheticFrame(part, seed + group * 500 + attempt * 43 + index));
      return { label, frames, times: frames.map((_, index) => index * 100) };
    }),
  );
  const control = new ControlController();
  const result = control.calibrate(makeTrials(24000, false), makeTrials(29000, true), {
    live: true,
    shortCancel: true,
  });
  assert.equal(result.passed, true);
  assert.equal(result.results.get("cancel").correct, 5);
  assert.equal(result.results.get("confirm").correct, 5);
  assert.ok(control.pipeline.profile.shortCancel.maxMs > 1100);
  assert.ok(control.pipeline.profile.shortCancel.maxMs < 1500);
});

test("the English interface loads saved Chinese gesture labels", () => {
  const capture = new LiveCapture(true);
  const motions = new Map([
    ["horizontal", "向左撇嘴"],
    ["vertical", "撅嘴"],
    ["confirm", "微笑"],
    ["cancel", "张嘴"],
    ["mode", "左右各撇一次嘴，先左后右"],
  ]);
  capture.begin(0);
  for (let at = 0; at <= 3400; at += 100) capture.receive(syntheticFrame("neutral", at), at);
  const saved = restoreCalibration(calibrationCheckpoint(capture, motions));
  assert.equal(saved.capture.shortCancel, true);
  assert.deepEqual(saved.capture.examples, capture.examples);
  assert.deepEqual(saved.motions, new Map(GESTURES.map(({ key, motion }) => [key, motion])));
});
