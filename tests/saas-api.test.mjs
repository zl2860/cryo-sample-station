import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
test("SaaS HTTP: authentication, CSRF, tenant boundary, canonical actor, logout and restart", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cryokeep-saas-api-"));
  let server, base;
  const start = async () => {
    server = spawn(process.execPath, ["server/index.mjs"], {
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: "0",
        DATA_DIR: dir,
        SAAS_MODE: "1",
        PUBLIC_ORIGIN: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), 5000);
      server.stdout.on("data", (b) => {
        const m = b.toString().match(/http:\/\/127\.0\.0\.1:\d+/);
        if (m) {
          clearTimeout(timer);
          resolve(m[0]);
        }
      });
      server.stderr.on("data", (b) => {
        if (b.toString().includes("Error:")) {
          clearTimeout(timer);
          reject(new Error(b.toString()));
        }
      });
    });
  };
  const stop = async () =>
    new Promise((resolve) => {
      server.once("exit", resolve);
      server.kill("SIGTERM");
    });
  const call = (
    route,
    { body, cookie, team, headers = {}, method = body ? "POST" : "GET" } = {},
  ) =>
    fetch(base + route, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-CryoKeep-Client": "web",
        ...(cookie ? { Cookie: cookie } : {}),
        ...(team ? { "X-Team-Id": team } : {}),
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  try {
    await start();
    assert.equal((await (await call("/api/health")).json()).mode, "saas");
    assert.equal((await call("/api/me")).status, 401);
    const signup = await call("/api/auth/register", {
      body: {
        name: "Alice",
        email: "a@test.example",
        password: "test-password-12345",
      },
    });
    assert.equal(signup.status, 200);
    assert.match(signup.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
    const cookie = signup.headers.get("set-cookie").split(";")[0];
    assert.equal(
      (
        await call("/api/me", {
          cookie,
          headers: { "X-User-Id": "other-user" },
        })
      ).status,
      401,
    );
    const team = (
      await (
        await call("/api/teams", { cookie, body: { name: "Team A" } })
      ).json()
    ).team.id;
    const b = await call("/api/auth/register", {
      body: {
        name: "Bob",
        email: "b@test.example",
        password: "test-password-12345",
      },
    });
    const cookieB = b.headers.get("set-cookie").split(";")[0];
    assert.equal(
      (await call("/api/state", { cookie: cookieB, team })).status,
      403,
    );
    assert.equal(
      (await call("/api/state", { cookie, team: "../../samples" })).status,
      403,
    );
    assert.equal(
      (
        await call("/api/teams", {
          cookie,
          body: { name: "Blocked" },
          headers: { Origin: "https://evil.example" },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await call("/api/teams", {
          cookie,
          body: { name: "Blocked" },
          headers: { "X-CryoKeep-Client": "" },
        })
      ).status,
      403,
    );
    const op = {
      id: randomUUID(),
      deviceId: "phone-a",
      operator: "Forged",
      actorId: "someone-else",
      type: "CREATE_BOX",
      data: { id: "box-1", name: "B1", rows: 1, cols: 2 },
    };
    assert.equal(
      (await call("/api/operations", { cookie, team, body: op })).status,
      200,
    );
    const state = (await (await call("/api/state", { cookie, team })).json())
      .state;
    assert.equal(state.boxes[0].operator, "Alice");
    const replay = await call("/api/operations", { cookie, team, body: op });
    assert.equal((await replay.json()).replayed, true);
    await stop();
    await start();
    assert.equal(
      (await (await call("/api/state", { cookie, team })).json()).state.boxes
        .length,
      1,
    );
    assert.equal(
      (await call("/api/auth/logout", { cookie, body: {} })).status,
      200,
    );
    assert.equal((await call("/api/state", { cookie, team })).status, 401);
  } finally {
    if (server?.exitCode === null) await stop();
    await rm(dir, { recursive: true, force: true });
  }
});
