import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "../shared/model.mjs";
import {
  initialize,
  acceptServerState,
  backup,
  pauseWorkspace,
} from "../src/store.js";

test("a delayed sync cannot roll back a newer warehouse response", async () => {
  const oldWindow = globalThis.window,
    oldFetch = globalThis.fetch;
  globalThis.window = { addEventListener() {} };
  let releaseHealth;
  const health = new Promise((resolve) => {
    releaseHealth = resolve;
  });
  globalThis.fetch = async (path) => {
    if (path === "/api/health") await health;
    return {
      ok: true,
      json: async () =>
        path === "/api/health" ? { ok: true } : { state: emptyState() },
    };
  };
  try {
    await initialize();
    const latest = {
      ...emptyState(),
      revision: 9,
      projects: [{ id: "project", name: "新仓库" }],
    };
    await acceptServerState(latest);
    const stopped = pauseWorkspace();
    releaseHealth();
    await stopped;
    assert.deepEqual(JSON.parse(backup()).base, latest);
    await acceptServerState({ ...emptyState(), revision: 8 });
    assert.deepEqual(JSON.parse(backup()).base, latest);
    await acceptServerState({ ...latest, revision: 10 });
    assert.equal(JSON.parse(backup()).base.revision, 10);
  } finally {
    releaseHealth();
    await pauseWorkspace();
    globalThis.window = oldWindow;
    globalThis.fetch = oldFetch;
  }
});
