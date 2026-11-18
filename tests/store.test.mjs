import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDB } from "idb";
import { emptyState, applyOperation } from "../shared/model.mjs";
import {
  initialize,
  setPrefs,
  dispatch,
  backup,
  pauseWorkspace,
} from "../src/store.js";

test("slow background sync does not block durable local confirmation; acknowledgements drain without losing subsequent tubes", async () => {
  const oldWindow = globalThis.window,
    oldFetch = globalThis.fetch;
  globalThis.window = { addEventListener() {} };
  let releaseHealth;
  const health = new Promise((resolve) => {
    releaseHealth = resolve;
  });
  let server = emptyState(),
    requests = [];
  globalThis.fetch = async (path, options) => {
    requests.push(path);
    if (path === "/api/health") await health;
    if (path === "/api/operations")
      server = applyOperation(server, JSON.parse(options.body));
    return {
      ok: true,
      json: async () =>
        path === "/api/health"
          ? { ok: true, ocr: "apple-vision" }
          : { state: server },
    };
  };
  try {
    await initialize();
    await setPrefs({ operator: "测试" });
    // Health remains unresolved throughout all three local writes.
    await dispatch("CREATE_BOX", {
      id: "box-fast",
      name: "慢网测试",
      rows: 2,
      cols: 3,
    });
    for (let slot = 0; slot < 2; slot++)
      await dispatch("ADD_SAMPLE", {
        id: `tube-${slot}`,
        boxId: "box-fast",
        slot,
        code: `00${slot}`,
        source: "voice",
      });
    assert.deepEqual(requests, ["/api/health"]);
    const disk = JSON.parse(backup());
    assert.equal(disk.outbox.length, 3);
    const db = await openDB("cryokeep-v1", 2);
    assert.equal(
      await db.count("outbox"),
      3,
      "already committed before a network response",
    );
    assert.equal(
      disk.outbox.reduce(applyOperation, disk.base).samples.length,
      2,
    );
    const firstSyncDone = pauseWorkspace();
    releaseHealth();
    await firstSyncDone;
    assert.equal(server.samples.length, 2);
    assert.equal(JSON.parse(backup()).outbox.length, 0);
    assert.equal(await db.count("outbox"), 0);
    assert.equal((await db.get("app", "session")).base.samples.length, 2);
    // More entries remain durable while sync is paused/offline.
    await dispatch("ADD_SAMPLE", {
      id: "tube-2",
      boxId: "box-fast",
      slot: 2,
      code: "002",
      source: "voice",
    });
    assert.equal(await db.count("outbox"), 1);
    await assert.rejects(
      dispatch("ADD_SAMPLE", {
        id: "bad-tube",
        boxId: "box-fast",
        slot: 3,
        code: "002",
        source: "voice",
      }),
      /已存在/,
    );
    assert.equal(
      await db.count("outbox"),
      1,
      "duplicate does not occupy another slot",
    );
    db.close();
  } finally {
    releaseHealth();
    await pauseWorkspace();
    globalThis.window = oldWindow;
    globalThis.fetch = oldFetch;
  }
});
