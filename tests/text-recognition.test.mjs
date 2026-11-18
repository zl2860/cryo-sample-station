import test from "node:test";
import assert from "node:assert/strict";
import { TextRecognition } from "../shared/text-recognition.mjs";

const frame = async () => new Blob(["test image"]);
const result = (text) => async () => ({ lines: text ? [{ text }] : [] });
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

test("stationary text prompts once across confirmation/slot changes, preserves zeros, and rearms after removal", async () => {
  const scanner = new TextRecognition();
  scanner.setContext("box-a:A1");
  const first = await scanner.read(frame, result(" 00127-A "));
  assert.equal(first.status, "recognized");
  assert.equal(first.lines[0].text, "00127-A");
  scanner.setContext(null); // confirmation dialog
  scanner.setContext("box-a:A2");
  assert.equal((await scanner.read(frame, result("00127-A"))).status, "held");
  await scanner.read(frame, result(""));
  assert.equal((await scanner.read(frame, result("00127-A"))).status, "held");
  await scanner.read(frame, result(""));
  await scanner.read(frame, result(""));
  assert.equal(
    (await scanner.read(frame, result("00127-A"))).status,
    "recognized",
  );
  assert.equal(
    (await scanner.read(frame, result("00128-A"))).status,
    "recognized",
  );
  assert.equal(
    (await scanner.read(frame, result("00128-A"), { force: true })).status,
    "recognized",
  );
});

test("changing a slot, box, or scan mode cancels and discards a late OCR response", async () => {
  for (const nextContext of ["box-a:A2", "box-b:A1", null]) {
    const scanner = new TextRecognition();
    scanner.setContext("box-a:A1");
    const pending = deferred(),
      started = deferred();
    let signal;
    const reading = scanner.read(frame, async (_blob, requestSignal) => {
      signal = requestSignal;
      started.resolve();
      return pending.promise;
    });
    await started.promise;
    scanner.setContext(nextContext);
    assert.equal(signal.aborted, true);
    pending.resolve({ lines: [{ text: "STALE-001" }] });
    assert.equal((await reading).status, "stale");
    assert.equal(scanner.lastCode, "");
  }
});

test("one request at a time, retry after errors, and no request for a cancelled photo", async () => {
  const scanner = new TextRecognition();
  scanner.setContext("box-a:A1");
  const photo = deferred();
  let requests = 0;
  const recognize = async () => {
    requests++;
    return { lines: [{ text: "001" }] };
  };
  const reading = scanner.read(() => photo.promise, recognize);
  assert.equal((await scanner.read(frame, recognize)).status, "skipped");
  scanner.setContext(null);
  photo.resolve(new Blob(["old image"]));
  assert.equal((await reading).status, "stale");
  assert.equal(requests, 0);
  scanner.setContext("box-a:A1");
  await assert.rejects(
    scanner.read(frame, async () => {
      throw new Error("offline");
    }),
    /offline/,
  );
  assert.equal((await scanner.read(frame, recognize)).status, "recognized");
  assert.equal(requests, 1);
});
