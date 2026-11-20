import test from "node:test";
import assert from "node:assert/strict";
import { VoiceInput, spokenCode } from "../shared/voice-input.mjs";
import { fitGrid } from "../shared/grid-layout.mjs";

function setup({ deferredAbort = false, silentStart = false, staleReplay = "" } = {}) {
  const engines = [],
    states = [];
  const timers = new Map();
  let timerId = 0;
  const session = new VoiceInput({
    schedule: (callback) => {
      const id = ++timerId;
      timers.set(id, callback);
      return id;
    },
    cancel: (id) => timers.delete(id),
    createRecognition: () => {
      const engine = {
        start() {
          this.onstart?.();
          if (staleReplay && engines.length > 1) {
            this.onresult?.({
              results: [
                Object.assign([{ transcript: staleReplay }], { isFinal: true }),
              ],
            });
          }
          if (!silentStart) this.onaudiostart?.();
        },
        abort() {
          this.aborted = true;
          if (!deferredAbort) this.onend?.();
        },
      };
      engines.push(engine);
      return engine;
    },
    onChange: (state) => states.push(state),
  });
  const results = (engine, ...values) =>
    engine.onresult?.({
      results: values.map(([text, final]) =>
        Object.assign([{ transcript: text }], { isFinal: final }),
      ),
    });
  const flush = () => {
    const pending = [...timers.values()];
    timers.clear();
    pending.forEach((callback) => callback());
  };
  return { session, engines, states, results, timers, flush };
}

test("spoken digit sequences preserve leading zeroes and letters, without guessing homophones", () => {
  assert.equal(spokenCode("A B 零 〇 幺 两 三").code, "AB00123");
  assert.equal(spokenCode("ａｂ zero zero one 横杠 九").code, "AB001-9");
  assert.equal(spokenCode("O I B eight").code, "OIB8");
  assert.equal(spokenCode("bee").code, "BEE");
  assert.ok(spokenCode("一百二十").warning);
  assert.equal(spokenCode("").warning, "");
});
test("interim text displays immediately, final draft is protected until explicit confirmation", () => {
  const { session, engines, results } = setup();
  session.start();
  results(engines[0], ["零零", false]);
  assert.equal(session.state.code, "00");
  results(engines[0], ["零零一 A", true]);
  assert.equal(session.state.code, "001A");
  results(engines[0], ["零零一 A", true], ["别人说话", true]);
  assert.equal(session.state.code, "001A");
  assert.equal(session.freeze(), "001A");
  assert.equal(engines.length, 1);
  session.advance();
  assert.equal(
    engines.length,
    1,
    "reuse active recognition between finalized tubes",
  );
  results(
    engines[0],
    ["零零一 A", true],
    ["别人说话", true],
    ["B 零二", false],
  );
  assert.equal(session.state.code, "B02");
});
test("confirming an interim result isolates delayed revisions from the next tube", () => {
  const { session, engines, results } = setup();
  session.start();
  const oldResult = engines[0].onresult;
  results(engines[0], ["001", false]);
  session.freeze();
  session.advance();
  oldResult({
    results: [Object.assign([{ transcript: "999" }], { isFinal: true })],
  });
  assert.equal(session.state.code, "");
  results(engines[1], ["002", true]);
  assert.equal(session.state.code, "002");
});
test("retry, edit, pause and destroy reject stale callbacks", () => {
  const { session, engines, results, states } = setup();
  session.start();
  const oldResult = engines[0].onresult;
  results(engines[0], ["111", true]);
  session.start();
  oldResult({
    results: [Object.assign([{ transcript: "999" }], { isFinal: true })],
  });
  assert.equal(session.state.code, "");
  session.edit("Ab-001");
  assert.equal(session.state.code, "Ab-001");
  assert.equal(session.state.warning, "");
  session.pause();
  assert.equal(session.state.code, "Ab-001");
  const count = states.length;
  session.destroy();
  oldResult({ results: [] });
  assert.equal(states.length, count);
});
test("denied permission and recognition ending do not cause automatic restart loops", () => {
  const { session, engines, results } = setup();
  session.start();
  engines[0].onerror({ error: "not-allowed" });
  assert.equal(session.state.phase, "error");
  assert.match(session.state.error, /权限/);
  assert.equal(engines.length, 1);
  session.start();
  results(engines[1], ["001", false]);
  engines[1].onend();
  assert.equal(session.state.code, "001");
  assert.equal(session.state.phase, "ready");
  assert.equal(engines.length, 2);
});
test("rerecording a final draft starts a fresh session and never replays the old result", () => {
  const { session, engines, results } = setup();
  session.start();
  results(engines[0], ["001A", true]);
  assert.equal(session.state.micActive, true);
  const late = engines[0].onresult;
  session.retry();
  assert.equal(engines.length, 2, "retry must not depend on a possibly dead engine");
  assert.equal(session.state.code, "");
  // A late callback from the old session cannot contaminate the new draft.
  late?.({
    results: [Object.assign([{ transcript: "999" }], { isFinal: true })],
  });
  assert.equal(session.state.code, "");
  // The first utterance captured by the fresh session is the re-recorded one.
  results(engines[1], ["002A", true]);
  assert.equal(session.state.code, "002A");
});
test("a reused engine that stops producing results falls back to a fresh session", async () => {
  const { session, engines, results, flush } = setup();
  session.start();
  results(engines[0], ["001A", true]);
  assert.equal(session.freeze(), "001A");
  session.advance();
  assert.equal(engines.length, 1, "active engine is reused after confirmation");
  assert.equal(session.state.code, "");
  flush();
  await Promise.resolve();
  assert.equal(engines.length, 2, "silent reused engine must be replaced");
  results(engines[1], ["002A", true]);
  assert.equal(session.state.code, "002A");
});
test("a reused engine that restarts result indices is still accepted", () => {
  const { session, engines, results } = setup();
  session.start();
  results(engines[0], ["001A", true]);
  assert.equal(session.freeze(), "001A");
  session.advance();
  // Some engines restart the result list instead of appending; index 0 now
  // belongs to the new utterance even though the old cursor is 1.
  results(engines[0], ["002A", false]);
  assert.equal(session.state.code, "002A");
});
test("unfinished background speech at confirmation cannot swallow or contaminate the next tube", () => {
  const { session, engines, results } = setup();
  session.start();
  results(engines[0], ["001", true]);
  const late = engines[0].onresult;
  results(engines[0], ["001", true], ["999", false]);
  assert.equal(session.freeze(), "001");
  session.advance();
  assert.equal(engines.length, 2);
  late({
    results: [Object.assign([{ transcript: "999" }], { isFinal: true })],
  });
  assert.equal(session.state.code, "");
  results(engines[1], ["002", true]);
  assert.equal(session.state.code, "002");
});
test("a tap restarts recognition synchronously so iOS keeps the gesture", () => {
  const { session, engines } = setup({ deferredAbort: true });
  session.start();
  assert.equal(engines.length, 1);
  session.retry();
  assert.equal(engines.length, 2, "new engine starts without waiting for onend");
});
test("next() clears the tube without opening the microphone", () => {
  const { session, engines, results } = setup();
  session.start();
  results(engines[0], ["001", true]);
  assert.equal(session.freeze(), "001");
  session.next();
  assert.equal(session.state.code, "");
  assert.equal(session.state.phase, "paused");
  assert.equal(engines.length, 1);
});
test("a stale final replay from the previous session is ignored", () => {
  const { session, engines } = setup({ staleReplay: "001" });
  session.start();
  session.engine.onresult?.({
    results: [Object.assign([{ transcript: "001" }], { isFinal: true })],
  });
  assert.equal(session.state.code, "001");
  session.retry();
  assert.equal(session.state.code, "", "stale replay must not fill the new tube");
  session.engine.onresult?.({
    results: [Object.assign([{ transcript: "002" }], { isFinal: true })],
  });
  assert.equal(session.state.code, "002");
});
test("a session that never starts audio asks the operator to tap continue", () => {
  const { session, flush } = setup({ silentStart: true });
  session.start();
  flush();
  assert.equal(session.state.phase, "paused");
  assert.equal(session.state.micActive, false);
  assert.match(session.state.error, /继续收音/);
});
test("the startup watchdog is cleared once audio capture starts", () => {
  const { session, flush } = setup();
  session.start();
  flush();
  assert.notEqual(session.state.phase, "paused");
  assert.equal(session.state.error, "");
});
test("silent endings recover immediately with a bounded retry budget", () => {
  const { session, engines, results, flush, timers } = setup();
  session.start();
  engines[0].onend();
  assert.equal(session.state.phase, "starting");
  assert.equal(session.state.micActive, false);
  flush();
  assert.equal(engines.length, 2);
  engines[1].onerror({ error: "no-speech" });
  flush();
  assert.equal(engines.length, 3);
  engines[2].onend();
  flush();
  assert.equal(engines.length, 3);
  assert.equal(timers.size, 0);
  assert.equal(session.state.phase, "paused");
  session.start();
  results(engines[3], ["001", true]);
  engines[3].onend();
  flush();
  assert.equal(session.state.code, "001", "an unconfirmed draft is never lost");
  assert.equal(engines.length, 4);
  session.freeze();
  session.advance();
  assert.equal(engines.length, 5);
});
test("pause/destroy cancel recovery; network and permission failures never auto-retry", () => {
  for (const action of ["pause", "destroy", "edit", "reset"]) {
    const { session, engines, flush, timers } = setup();
    session.start();
    engines[0].onend();
    session[action]("MANUAL-001");
    flush();
    assert.equal(timers.size, 0);
    assert.equal(engines.length, 1);
    assert.equal(session.state.micActive, false);
  }
  for (const error of [
    "not-allowed",
    "service-not-allowed",
    "network",
    "audio-capture",
  ]) {
    const { session, engines, flush } = setup();
    session.start();
    engines[0].onerror({ error });
    flush();
    assert.equal(engines.length, 1);
    assert.equal(session.state.micActive, false);
  }
});
test("browser timer functions are not rebound to the recognition session", () => {
  let engine, callback;
  const session = new VoiceInput({
    createRecognition: () => (engine = { start() {}, abort() {} }),
    onChange() {},
    schedule: function (fn) {
      assert.equal(this, undefined);
      callback = fn;
      return 1;
    },
    cancel: function () {
      assert.equal(this, undefined);
    },
  });
  session.start();
  engine.onend();
  assert.equal(typeof callback, "function");
  session.pause();
});
test("20 confirmed tubes keep listening, including audio ending before the final end event", async () => {
  const { session, engines, results } = setup({ deferredAbort: true });
  session.start();
  let history = [];
  for (let i = 0; i < 20; i++) {
    const engine = engines.at(-1);
    const code = `A${String(i).padStart(4, "0")}`;
    history.push([code, true]);
    results(engine, ...history);
    assert.equal(session.freeze(), code);
    if (i === 9) {
      engine.onaudioend();
      session.advance();
      assert.equal(session.state.phase, "starting");
      assert.equal(
        engines.length,
        1,
        "wait for the old engine to release capture",
      );
      engine.onend();
      await Promise.resolve();
      history = [];
    } else session.advance();
    assert.equal(session.state.micActive, true);
    assert.equal(session.state.code, "");
  }
  assert.equal(engines.length, 2);
});
test("early confirmation waits for asynchronous abort, rejects late transcripts, then accepts the next tube", async () => {
  const { session, engines, results } = setup({ deferredAbort: true });
  session.start();
  const oldResult = engines[0].onresult;
  results(engines[0], ["001A", false]);
  assert.equal(session.freeze(), "001A");
  session.advance();
  assert.equal(engines.length, 1);
  engines[0].onend();
  await Promise.resolve();
  assert.equal(engines.length, 2);
  oldResult({
    results: [Object.assign([{ transcript: "OLD999" }], { isFinal: true })],
  });
  assert.equal(session.state.code, "");
  results(engines[1], ["002A", false]);
  assert.equal(session.state.code, "002A");
});
test("a final result delivered after audio capture ends must not revive a dead microphone", async () => {
  const { session, engines, results } = setup({ deferredAbort: true });
  session.start();
  engines[0].onaudioend();
  results(engines[0], ["001A", true]);
  assert.equal(session.state.micActive, false);
  session.freeze();
  session.advance();
  assert.equal(engines.length, 1);
  engines[0].onend();
  await Promise.resolve();
  results(engines[1], ["002A", true]);
  assert.equal(session.state.code, "002A");
});
test("a missing abort end event has a bounded fallback; leaving the mode cancels restart", async () => {
  const first = setup({ deferredAbort: true });
  first.session.start();
  first.results(first.engines[0], ["001", false]);
  first.session.freeze();
  first.session.advance();
  first.flush();
  await Promise.resolve();
  assert.equal(first.engines.length, 2);
  const second = setup({ deferredAbort: true });
  second.session.start();
  second.session.retry();
  assert.equal(second.engines.length, 2, "tap starts a fresh engine at once");
  second.session.destroy();
  second.flush();
  await Promise.resolve();
  assert.equal(second.engines.length, 2, "destroy cancels any further restart");
});
test("rack geometry fits every supported dimension on narrow phones without changing aspect ratio", () => {
  for (const width of [250, 292, 342, 560]) {
    for (let rows = 1; rows <= 16; rows++) {
      for (let cols = 1; cols <= 16; cols++) {
        const g = fitGrid({ width, rows, cols, height: 300, maxCell: 32 });
        assert.ok(g.width <= width + 0.001, `${rows}×${cols} width`);
        assert.ok(g.height <= 300.001, `${rows}×${cols} height`);
        assert.ok(g.cell > 10, `${rows}×${cols} cells remain visible`);
      }
    }
  }
});
