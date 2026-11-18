import test from "node:test";
import assert from "node:assert/strict";
import { CameraControls } from "../shared/camera-controls.mjs";

function setup({ caps, settings, ignore = false, reject = false } = {}) {
  const calls = [],
    states = [];
  let constraints = { width: { ideal: 1920 }, advanced: [{ zoom: 2 }] };
  const current = {
    focusMode: "continuous",
    focusDistance: 0.18,
    torch: false,
    ...settings,
  };
  const track = {
    getCapabilities: () =>
      caps || {
        focusMode: ["manual", "continuous"],
        focusDistance: { min: 0.05, max: 10, step: 0.01 },
        torch: true,
      },
    getSettings: () => ({ ...current }),
    getConstraints: () => structuredClone(constraints),
    applyConstraints: async (value) => {
      calls.push(value);
      if (reject) throw new Error("camera rejected constraints");
      constraints = value;
      if (!ignore)
        for (const entry of value.advanced || []) Object.assign(current, entry);
    },
  };
  const controls = new CameraControls(track, (value) => states.push(value));
  return { controls, calls, states, current, track };
}

test("focus locks to the reported distance and survives lamp changes", async () => {
  const { controls, calls, current } = setup();
  await controls.initialize();
  assert.equal(calls.length, 0, "do not refocus an already continuous stream");
  // Queue both operations as rapid taps can happen before React repaints.
  await Promise.all([controls.lock(), controls.toggleTorch()]);
  assert.equal(controls.snapshot().locked, true);
  assert.equal(current.focusDistance, 0.18);
  assert.equal(current.torch, true);
  assert.deepEqual(calls.at(-1).width, { ideal: 1920 });
  assert.equal(current.zoom, 2);
  assert.equal(current.focusMode, "manual");
  await controls.unlock();
  assert.equal(current.torch, true);
  assert.equal(current.focusMode, "continuous");
  assert.equal(controls.snapshot().locked, false);
});
test("unsupported or unreadable focus never guesses a lens distance", async () => {
  for (const options of [
    { caps: {} },
    { settings: { focusDistance: undefined } },
    { settings: { focusDistance: -1 } },
  ]) {
    const { controls, calls } = setup(options);
    await controls.initialize();
    await controls.lock();
    assert.equal(controls.snapshot().canLock, false);
    assert.equal(controls.snapshot().locked, false);
    assert.equal(calls.length, 0);
    assert.match(controls.snapshot().error, /未开放/);
  }
});
test("silently ignored or rejected requests never display a false lock", async () => {
  for (const options of [{ ignore: true }, { reject: true }]) {
    const { controls } = setup(options);
    await controls.lock();
    assert.equal(controls.snapshot().locked, false);
    assert.match(controls.snapshot().error, /未能锁定/);
    await controls.toggleTorch();
    assert.equal(controls.snapshot().torch, false);
  }
});
test("a changed lens distance fails verification and returns to automatic focus", async () => {
  const { controls, track, current } = setup();
  const apply = track.applyConstraints;
  track.applyConstraints = async (values) => {
    await apply(values);
    if (current.focusMode === "manual") current.focusDistance = 1.5;
  };
  await controls.lock();
  assert.equal(controls.snapshot().locked, false);
  assert.equal(current.focusMode, "continuous");
  assert.match(controls.snapshot().error, /未能锁定/);
});
test("closing the camera prevents queued controls and late UI updates", async () => {
  const { controls, calls, states } = setup();
  const lock = controls.lock();
  controls.close();
  await lock;
  assert.equal(calls.length, 0);
  assert.equal(states.length, 0);
});
