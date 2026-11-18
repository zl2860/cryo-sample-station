import "fake-indexeddb/auto";
import { openDB, deleteDB } from "idb";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  upgradeLocalSession,
  readLocalSession,
  appendLocalOperation,
  checkpointLocalSession,
  replaceLocalOperation,
} from "../shared/local-session.mjs";
import { emptyState, applyOperation } from "../shared/model.mjs";

const initial = () => ({
  base: emptyState(),
  outbox: [],
  activeId: "box-test",
  prefs: {
    operator: "测试",
    deviceId: "device-test",
    token: "keep-this-token",
  },
});
const operation = (id, type, data) => ({
  id,
  type,
  data,
  deviceId: "device-test",
  operator: "测试",
});
const create = operation("zz-create-box", "CREATE_BOX", {
  id: "box-test",
  name: "迁移测试",
  rows: 2,
  cols: 3,
});
const sample = (id, slot) =>
  operation(id, "ADD_SAMPLE", {
    id: `tube-${id}`,
    boxId: "box-test",
    slot,
    code: `00${slot}`,
    source: "voice",
  });
const project = (disk) => disk.outbox.reduce(applyOperation, disk.base);

test("v1 migration retains unsynced operation order, identifiers, preferences and samples across reopen", async () => {
  const name = crypto.randomUUID();
  let db = await openDB(name, 1, {
    upgrade(db) {
      db.createObjectStore("app");
    },
  });
  const disk = {
    ...initial(),
    outbox: [
      create,
      sample("aa-first-sample", 0),
      sample("bb-second-sample", 1),
    ],
  };
  await db.put("app", disk, "session");
  db.close();
  db = await openDB(name, 2, { upgrade: upgradeLocalSession });
  const restored = await readLocalSession(db, initial());
  assert.deepEqual(restored, disk);
  assert.deepEqual(
    project(restored).samples.map((s) => s.code),
    ["000", "001"],
  );
  assert.deepEqual((await db.get("app", "session")).outbox, []);
  db.close();
  db = await openDB(name, 2);
  assert.deepEqual(await readLocalSession(db, initial()), disk);
  db.close();
  await deleteDB(name);
});

test("confirm writes only one journal record, independently of existing inventory size", async () => {
  const name = crypto.randomUUID();
  const db = await openDB(name, 2, { upgrade: upgradeLocalSession });
  const disk = initial();
  disk.base.samples = Array.from({ length: 10000 }, (_, i) => ({
    id: `old-${i}`,
    code: `OLD-${i}`,
  }));
  await readLocalSession(db, disk);
  const scopes = [];
  const tracked = {
    transaction(stores, mode) {
      scopes.push(stores);
      return db.transaction(stores, mode);
    },
  };
  const op = sample("journal-one", 0);
  await appendLocalOperation(tracked, op);
  assert.deepEqual(scopes, ["outbox"], "saving does not rewrite the catalog");
  assert.deepEqual(await db.getAll("outbox"), [op]);
  assert.deepEqual((await db.get("app", "session")).base, disk.base);
  db.close();
  await deleteDB(name);
});

test("checkpoint and acknowledgement are atomic, preserving concurrently appended tubes", async () => {
  const name = crypto.randomUUID();
  const db = await openDB(name, 2, { upgrade: upgradeLocalSession });
  const disk = await readLocalSession(db, initial());
  await appendLocalOperation(db, create);
  const first = sample("sample-first", 0),
    second = sample("sample-second", 1);
  await appendLocalOperation(db, first);
  const syncedBase = applyOperation(applyOperation(disk.base, create), first);
  await Promise.all([
    checkpointLocalSession(db, { ...disk, base: syncedBase }, [
      create.id,
      first.id,
    ]),
    appendLocalOperation(db, second),
  ]);
  const restored = await readLocalSession(db, initial());
  assert.deepEqual(restored.outbox, [second]);
  assert.deepEqual(
    project(restored).samples.map((s) => s.slot),
    [0, 1],
  );
  // An uncloneable snapshot must leave both the old base and queue intact.
  await assert.rejects(
    checkpointLocalSession(db, { ...disk, base: { bad: () => {} } }, [
      second.id,
    ]),
  );
  assert.deepEqual(await readLocalSession(db, initial()), restored);
  db.close();
  await deleteDB(name);
});

test("failed append does not enter the queue; conflict edits retain sequence order", async () => {
  const name = crypto.randomUUID();
  const db = await openDB(name, 2, { upgrade: upgradeLocalSession });
  await readLocalSession(db, initial());
  await appendLocalOperation(db, create);
  const first = sample("sample-first", 0);
  await appendLocalOperation(db, first);
  await assert.rejects(appendLocalOperation(db, first));
  assert.equal(await db.count("outbox"), 2);
  const amended = { ...first, data: { ...first.data, duplicateNote: "分装" } };
  await replaceLocalOperation(db, amended);
  assert.deepEqual(await db.getAll("outbox"), [create, amended]);
  db.close();
  await deleteDB(name);
});
