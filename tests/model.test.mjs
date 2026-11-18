import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  emptyState,
  applyOperation,
  slotLabel,
  nextSlot,
  csvText,
} from "../shared/model.mjs";
import { createDatabase } from "../server/database.mjs";
const op = (type, data, deviceId = "device-001") => ({
  id: randomUUID(),
  deviceId,
  operator: "测试员",
  type,
  data,
  at: new Date().toISOString(),
});
const makeBox = (rows = 9, cols = 9) =>
  applyOperation(
    emptyState(),
    op("CREATE_BOX", { id: "test-box", name: "BOX-001", rows, cols }),
  );
const add = (state, code, source = "barcode", extra = {}) =>
  applyOperation(
    state,
    op("ADD_SAMPLE", {
      id: randomUUID(),
      boxId: "test-box",
      slot: nextSlot(state, state.boxes[0]),
      code,
      source,
      ...extra,
    }),
  );
test("9×9 row-major fills exactly A1 through I9 and final sample seals box", () => {
  let s = makeBox();
  for (let i = 0; i < 81; i++) {
    assert.equal(nextSlot(s, s.boxes[0]), i);
    s = add(s, String(i).padStart(5, "0"));
  }
  assert.equal(s.samples.length, 81);
  assert.equal(slotLabel(s.samples[0].slot, 9), "A1");
  assert.equal(slotLabel(s.samples[9].slot, 9), "B1");
  assert.equal(slotLabel(s.samples[80].slot, 9), "I9");
  assert.ok(s.boxes[0].completedAt);
  assert.equal(nextSlot(s, s.boxes[0]), null);
  assert.throws(
    () => add(s, "overflow"),
    (e) => e.code === "FULL",
  );
});
test("custom 2×3 grid and empty label occupy physical positions", () => {
  let s = makeBox(2, 3);
  s = add(s, null, "blank");
  s = add(s, "00123");
  assert.equal(s.samples[0].code, null);
  assert.equal(s.samples[1].slot, 1);
  assert.equal(s.samples[1].code, "00123");
  assert.equal(slotLabel(3, 3), "B1");
});
test("voice confirmation preserves codes, duplicate protection, row-major placement and CSV source", () => {
  let s = makeBox(1, 2);
  s = add(s, "00Ab-012", "voice");
  assert.equal(s.samples[0].code, "00Ab-012");
  assert.equal(s.samples[0].source, "voice");
  assert.equal(nextSlot(s, s.boxes[0]), 1);
  assert.throws(
    () => add(s, "00ab-012", "voice"),
    (e) => e.code === "DUPLICATE",
  );
  s = add(s, "00Ab-013", "voice");
  assert.ok(s.boxes[0].completedAt);
  assert.match(csvText(s), /语音确认/);
});
test("undo full box reopens only last slot", () => {
  let s = makeBox(1, 2);
  s = add(s, "1");
  s = add(s, "2");
  const last = s.samples.at(-1);
  s = applyOperation(
    s,
    op("UNDO_LAST", { boxId: "test-box", sampleId: last.id }),
  );
  assert.equal(s.boxes[0].completedAt, null);
  assert.equal(nextSlot(s, s.boxes[0]), 1);
  assert.equal(s.samples[0].code, "1");
});
test("duplicate across boxes is rejected; explicit aliquot annotation is retained", () => {
  let s = makeBox();
  s = add(s, "Ab-001");
  assert.throws(
    () => add(s, "ab-001"),
    (e) => e.code === "DUPLICATE",
  );
  s = add(s, "Ab-001", "barcode", { duplicateNote: "第二支分装管" });
  assert.equal(s.samples[1].duplicateOf, s.samples[0].id);
});
test("blank labels are distinct samples and repeat safely", () => {
  let s = makeBox();
  s = add(s, null, "blank");
  s = add(s, null, "blank");
  assert.equal(s.samples.length, 2);
  assert.notEqual(s.samples[0].id, s.samples[1].id);
});
test("sample correction retains position and prior value", () => {
  let s = add(makeBox(), "001");
  const sample = s.samples[0];
  s = applyOperation(
    s,
    op("EDIT_SAMPLE", {
      boxId: "test-box",
      sampleId: sample.id,
      expectedUpdatedAt: sample.updatedAt,
      code: "002",
    }),
  );
  assert.equal(s.samples[0].slot, 0);
  assert.equal(s.samples[0].history[0].code, "001");
  assert.equal(s.samples[0].code, "002");
});
test("cannot overwrite another device box or a moved slot", () => {
  let s = makeBox();
  const data = {
    id: randomUUID(),
    boxId: "test-box",
    slot: 0,
    code: "x",
    source: "manual",
  };
  assert.throws(
    () => applyOperation(s, op("ADD_SAMPLE", data, "another-device")),
    (e) => e.code === "OWNER",
  );
  s = add(s, "a");
  assert.throws(
    () => applyOperation(s, op("ADD_SAMPLE", data)),
    (e) => e.code === "SLOT",
  );
});
test("dimensions, empty codes and blank source consistency are validated", () => {
  for (const dims of [
    [0, 9],
    [17, 9],
    [9, 1.5],
  ])
    assert.throws(() => makeBox(...dims));
  assert.throws(() => add(makeBox(), ""));
  assert.throws(() => add(makeBox(), null, "barcode"));
  assert.throws(() => add(makeBox(), "a", "blank"));
});
test("multiple independent operators retain distinct boxes", () => {
  let s = makeBox();
  s = applyOperation(
    s,
    op(
      "CREATE_BOX",
      { id: "second-box", name: "BOX-002", rows: 9, cols: 9 },
      "device-002",
    ),
  );
  s = add(s, "first");
  s = applyOperation(
    s,
    op(
      "ADD_SAMPLE",
      {
        id: randomUUID(),
        boxId: "second-box",
        slot: 0,
        code: "second",
        source: "manual",
      },
      "device-002",
    ),
  );
  assert.deepEqual(
    s.samples.map((s) => s.slot),
    [0, 0],
  );
  assert.equal(s.samples.length, 2);
});
test("CSV preserves unicode, leading zeros, escaping and neutralizes formulas", () => {
  let s = add(makeBox(), "=1+1");
  s = add(s, "00123");
  s = add(s, '中文,"测试"');
  s = add(s, null, "blank");
  const csv = csvText(s);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes('"\'=1+1"'));
  assert.ok(csv.includes('"00123"'));
  assert.ok(csv.includes('"中文,""测试"""'));
  assert.ok(csv.includes("空标签待核对"));
});
test("SQLite operations are durable, idempotent and transactional", () => {
  const dir = mkdtempSync(join(tmpdir(), "cryokeep-test-"));
  const file = join(dir, "test.sqlite");
  let db = createDatabase(file);
  try {
    const create = op("CREATE_BOX", {
      id: "test-box",
      name: "BOX-001",
      rows: 1,
      cols: 2,
    });
    db.apply(create);
    assert.equal(db.apply(create).replayed, true);
    const record = op("ADD_SAMPLE", {
      id: randomUUID(),
      boxId: "test-box",
      slot: 0,
      code: "001",
      source: "barcode",
    });
    db.apply(record);
    db.apply(record);
    assert.equal(db.read().samples.length, 1);
    const wrong = {
      ...record,
      id: randomUUID(),
      data: { ...record.data, id: randomUUID(), slot: 1 },
    };
    assert.throws(
      () => db.apply(wrong),
      (e) => e.code === "DUPLICATE",
    );
    assert.equal(db.read().samples.length, 1);
    assert.equal(db.read().revision, 2);
    db.close();
    db = createDatabase(file);
    assert.equal(db.read().samples[0].code, "001");
    assert.throws(
      () => db.apply({ ...record, data: { ...record.data, code: "changed" } }),
      (e) => e.code === "CONFLICT",
    );
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scan gate requires agreement, suppresses stationary tubes and rearms after absence", async () => {
  const { ScanGate } = await import("../shared/scan-gate.mjs");
  const g = new ScanGate();
  assert.equal(g.observe("A", 0), null);
  assert.equal(g.observe("B", 80), null);
  assert.equal(g.observe("B", 160).code, "B");
  for (let t = 240; t < 5000; t += 80) assert.equal(g.observe("B", t), null);
  g.observe("", 5900);
  assert.equal(g.observe("B", 6000), null);
  assert.equal(g.observe("B", 6080).code, "B");
  assert.equal(g.observe("C", 6160), null);
  assert.equal(g.observe("C", 6240).code, "C");
});
