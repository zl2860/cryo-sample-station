import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

test("two devices sync, replay once, reject conflicts, require authentication, and recover after restart", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cryokeep-api-"));
  let server, base;
  const token = "test-only-team-key-123456789";
  async function start() {
    server = spawn(process.execPath, ["server/index.mjs"], {
      env: {
        ...process.env,
        PORT: "0",
        SAAS_MODE: "0",
        HOST: "127.0.0.1",
        DATA_DIR: dir,
        TEAM_TOKEN: token,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    base = await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("server startup timeout")),
        5000,
      );
      server.stdout.on("data", (buf) => {
        const match = buf.toString().match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) {
          clearTimeout(timer);
          resolve(match[0]);
        }
      });
      server.stderr.on("data", (buf) => {
        if (buf.toString().includes("Error:")) {
          clearTimeout(timer);
          reject(new Error(buf.toString()));
        }
      });
    });
  }
  async function stop() {
    await new Promise((resolve) => {
      server.once("exit", resolve);
      server.kill("SIGTERM");
    });
  }
  const request = async (route, options = {}) =>
    fetch(base + route, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...options.headers,
      },
    });
  const post = (op) =>
    request("/api/operations", { method: "POST", body: JSON.stringify(op) });
  const make = (deviceId, type, data) => ({
    id: randomUUID(),
    at: new Date().toISOString(),
    deviceId,
    operator: deviceId,
    type,
    data,
  });
  try {
    await start();
    assert.equal((await fetch(base + "/api/state")).status, 401);
    const a = make("device-a", "CREATE_BOX", {
      id: "box-a",
      name: "A",
      rows: 1,
      cols: 2,
    });
    const b = make("device-b", "CREATE_BOX", {
      id: "box-b",
      name: "B",
      rows: 1,
      cols: 2,
    });
    const creates = await Promise.all([post(a), post(b)]);
    assert.deepEqual(
      creates.map((r) => r.status),
      [200, 200],
    );
    const sample = make("device-a", "ADD_SAMPLE", {
      id: "sample-a",
      boxId: "box-a",
      slot: 0,
      code: "0001",
      source: "barcode",
    });
    assert.equal((await post(sample)).status, 200);
    assert.equal((await (await post(sample)).json()).replayed, true);
    const duplicate = make("device-b", "ADD_SAMPLE", {
      id: "sample-b",
      boxId: "box-b",
      slot: 0,
      code: "0001",
      source: "voice",
    });
    assert.equal((await post(duplicate)).status, 409);
    duplicate.data.code = "0002";
    assert.equal((await post(duplicate)).status, 200);
    const state = (await (await request("/api/state")).json()).state;
    assert.equal(state.samples.length, 2);
    assert.equal(
      state.samples.find((s) => s.id === "sample-b").source,
      "voice",
    );
    assert.equal(state.boxes.length, 2);
    assert.equal(
      (await (await request("/api/state?revision=" + state.revision)).json())
        .unchanged,
      true,
    );
    assert.equal(
      (
        await request("/api/operations", {
          method: "POST",
          body: JSON.stringify(a),
          headers: { Origin: "https://untrusted.example" },
        })
      ).status,
      403,
    );
    await stop();
    await start();
    const saved = (await (await request("/api/state")).json()).state;
    assert.equal(saved.samples.length, 2);
    assert.equal(saved.samples[0].code, "0001");
  } finally {
    if (server?.exitCode === null) await stop();
    await rm(dir, { recursive: true, force: true });
  }
});
