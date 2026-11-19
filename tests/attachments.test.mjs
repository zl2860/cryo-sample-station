import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

// A real 1×1 JPEG; only the byte round-trip and headers matter to the API.
const JPEG_BYTES = Buffer.from(
  "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APn+v//Z",
  "base64",
);
const JPEG_DATA_URL = "data:image/jpeg;base64," + JPEG_BYTES.toString("base64");

async function startServer(env) {
  const server = spawn(process.execPath, ["server/index.mjs"], {
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const base = await new Promise((resolve, reject) => {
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
  const stop = () =>
    new Promise((resolve) => {
      server.once("exit", resolve);
      server.kill("SIGTERM");
    });
  return { base, stop };
}

test("SaaS attachments: upload, auth boundary, traversal guard, operation references", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cryokeep-attachments-"));
  let handle;
  try {
    handle = await startServer({
      DATA_DIR: dir,
      SAAS_MODE: "1",
      PUBLIC_ORIGIN: "",
    });
    const call = (route, { body, cookie, team, method, headers = {} } = {}) =>
      fetch(handle.base + route, {
        method: method || (body ? "POST" : "GET"),
        headers: {
          "Content-Type": "application/json",
          "X-CryoKeep-Client": "web",
          ...(cookie ? { Cookie: cookie } : {}),
          ...(team ? { "X-Team-Id": team } : {}),
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    const signup = async (name, email) => {
      const res = await call("/api/auth/register", {
        body: { name, email, password: "test-password-12345" },
      });
      assert.equal(res.status, 200);
      return res.headers.get("set-cookie").split(";")[0];
    };
    const cookieA = await signup("Alice", "alice-attach@test.example"),
      cookieB = await signup("Bob", "bob-attach@test.example");
    const teamA = (
      await (
        await call("/api/teams", {
          cookie: cookieA,
          body: { name: "Attachment A" },
        })
      ).json()
    ).team.id;
    const teamB = (
      await (
        await call("/api/teams", {
          cookie: cookieB,
          body: { name: "Attachment B" },
        })
      ).json()
    ).team.id;
    // The server rejects an unauthenticated upload before touching the disk.
    assert.equal(
      (
        await call("/api/attachments", {
          body: { dataUrl: JPEG_DATA_URL },
          team: teamA,
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await call("/api/attachments", {
          body: { dataUrl: JPEG_DATA_URL },
          team: teamA,
          headers: { "X-CryoKeep-Client": "" },
        })
      ).status,
      403,
    );
    // Cross-team upload: Bob cannot post into Alice's team.
    assert.equal(
      (
        await call("/api/attachments", {
          body: { dataUrl: JPEG_DATA_URL },
          cookie: cookieB,
          team: teamA,
        })
      ).status,
      403,
    );
    // Invalid payload types.
    for (const dataUrl of [
      "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
      "data:text/plain;base64,aGVsbG8=",
      "not-a-data-url",
      "",
    ])
      assert.equal(
        (
          await call("/api/attachments", {
            body: { dataUrl },
            cookie: cookieA,
            team: teamA,
          })
        ).status,
        400,
        dataUrl,
      );
    // Decoded file over 2 MB is rejected with 413.
    const oversized =
      "data:image/jpeg;base64," +
      Buffer.alloc(2 * 1024 * 1024 + 1, 0xff).toString("base64");
    assert.equal(
      (
        await call("/api/attachments", {
          body: { dataUrl: oversized },
          cookie: cookieA,
          team: teamA,
        })
      ).status,
      413,
    );
    const uploaded = await call("/api/attachments", {
      body: { dataUrl: JPEG_DATA_URL },
      cookie: cookieA,
      team: teamA,
    });
    assert.equal(uploaded.status, 201);
    const image = (await uploaded.json()).image;
    assert.match(image.id, /^[0-9a-f-]{36}$/);
    assert.equal(image.ext, "jpg");
    assert.equal(image.url, `/api/attachments/${teamA}/${image.id}.jpg`);
    assert.deepEqual(
      await readFile(join(dir, "attachments", teamA, `${image.id}.jpg`)),
      JPEG_BYTES,
    );
    // GET works with the session cookie alone (browser <img> cannot set headers).
    const fetched = await call(image.url, { cookie: cookieA });
    assert.equal(fetched.status, 200);
    assert.equal(fetched.headers.get("content-type"), "image/jpeg");
    assert.equal(
      fetched.headers.get("cache-control"),
      "private, max-age=31536000, immutable",
    );
    assert.deepEqual(Buffer.from(await fetched.arrayBuffer()), JPEG_BYTES);
    assert.equal((await call(image.url)).status, 401);
    assert.equal((await call(image.url, { cookie: cookieB })).status, 403);
    assert.equal(
      (
        await call(`/api/attachments/${teamA}/${randomUUID()}.jpg`, {
          cookie: cookieA,
        })
      ).status,
      404,
    );
    // Path traversal attempts never resolve to a file: a bogus file segment
    // is a 404, a bogus team segment is rejected by team access (403).
    for (const [attack, status] of [
      [`/api/attachments/${teamA}/..%2F..%2Fplatform.sqlite`, 404],
      [`/api/attachments/${teamA}/..%2F${teamA}%2F${image.id}.jpg`, 404],
      [`/api/attachments/${teamA}/%2e%2e%2f${image.id}.jpg`, 404],
      [`/api/attachments/..%2F${teamA}/${image.id}.jpg`, 403],
    ])
      assert.equal(
        (await call(attack, { cookie: cookieA })).status,
        status,
        attack,
      );
    // A sample may only reference an attachment that exists in its own team.
    assert.equal(
      (
        await call("/api/operations", {
          cookie: cookieA,
          team: teamA,
          body: {
            id: randomUUID(),
            deviceId: "phone-a",
            operator: "Forged",
            type: "CREATE_BOX",
            data: { id: "box-image", name: "IMG-1", rows: 1, cols: 2 },
          },
        })
      ).status,
      200,
    );
    const add = (data) => ({
      id: randomUUID(),
      deviceId: "phone-a",
      operator: "Alice",
      type: "ADD_SAMPLE",
      data,
    });
    const forged = await call("/api/operations", {
      cookie: cookieA,
      team: teamA,
      body: add({
        id: randomUUID(),
        boxId: "box-image",
        slot: 0,
        code: null,
        source: "photo",
        image: { id: randomUUID(), ext: "jpg", width: 10, height: 10 },
      }),
    });
    assert.equal(forged.status, 409);
    assert.match((await forged.json()).error, /标签图片不存在/);
    // An attachment that exists, but belongs to another team, is not enough.
    const imageB = (
      await (
        await call("/api/attachments", {
          body: { dataUrl: JPEG_DATA_URL },
          cookie: cookieB,
          team: teamB,
        })
      ).json()
    ).image;
    const crossTeamImage = await call("/api/operations", {
      cookie: cookieA,
      team: teamA,
      body: add({
        id: randomUUID(),
        boxId: "box-image",
        slot: 1,
        code: null,
        source: "photo",
        image: { id: imageB.id, ext: imageB.ext },
      }),
    });
    assert.equal(crossTeamImage.status, 409);
    assert.match((await crossTeamImage.json()).error, /标签图片不存在/);
    const photoOp = add({
      id: randomUUID(),
      boxId: "box-image",
      slot: 0,
      code: null,
      source: "photo",
      image: { id: image.id, ext: image.ext, width: 1280, height: 960 },
    });
    const accepted = await call("/api/operations", {
      cookie: cookieA,
      team: teamA,
      body: photoOp,
    });
    assert.equal(accepted.status, 200);
    // Replay stays idempotent even though the server adds the canonical url.
    const replay = await call("/api/operations", {
      cookie: cookieA,
      team: teamA,
      body: photoOp,
    });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).replayed, true);
    let state = (
      await (await call("/api/state", { cookie: cookieA, team: teamA })).json()
    ).state;
    assert.equal(state.samples[0].source, "photo");
    assert.equal(state.samples[0].code, null);
    assert.deepEqual(state.samples[0].image, {
      id: image.id,
      ext: "jpg",
      width: 1280,
      height: 960,
      url: image.url,
    });
    // Editing the code keeps the image (and its canonical url).
    const sample = state.samples[0];
    const edited = await call("/api/operations", {
      cookie: cookieA,
      team: teamA,
      body: {
        id: randomUUID(),
        deviceId: "phone-a",
        operator: "Alice",
        type: "EDIT_SAMPLE",
        data: {
          boxId: "box-image",
          sampleId: sample.id,
          expectedUpdatedAt: sample.updatedAt,
          code: "P-0001",
        },
      },
    });
    assert.equal(edited.status, 200);
    state = (
      await (await call("/api/state", { cookie: cookieA, team: teamA })).json()
    ).state;
    assert.equal(state.samples[0].source, "manual");
    assert.equal(state.samples[0].code, "P-0001");
    assert.deepEqual(state.samples[0].image, {
      id: image.id,
      ext: "jpg",
      width: 1280,
      height: 960,
      url: image.url,
    });
    // A viewer keeps read access to team images but cannot upload new ones.
    const invite = (
      await (
        await call("/api/invitations", {
          cookie: cookieA,
          team: teamA,
          body: { email: "bob-attach@test.example", role: "viewer" },
        })
      ).json()
    ).invitation;
    assert.equal(
      (
        await call("/api/invitations/accept", {
          cookie: cookieB,
          body: { invitation: invite },
        })
      ).status,
      200,
    );
    assert.equal((await call(image.url, { cookie: cookieB })).status, 200);
    assert.equal(
      (
        await call("/api/attachments", {
          body: { dataUrl: JPEG_DATA_URL },
          cookie: cookieB,
          team: teamA,
        })
      ).status,
      403,
    );
    await handle.stop();
    handle = null;
    handle = await startServer({
      DATA_DIR: dir,
      SAAS_MODE: "1",
      PUBLIC_ORIGIN: "",
    });
    assert.equal(
      (await call(image.url, { cookie: cookieA })).status,
      200,
      "attachments survive a restart",
    );
  } finally {
    if (handle) await handle.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("legacy attachments: team key upload, GET, operation reference and traversal guard", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cryokeep-legacy-attachments-"));
  const token = "test-only-team-key-123456789";
  let handle;
  try {
    handle = await startServer({
      DATA_DIR: dir,
      SAAS_MODE: "0",
      TEAM_TOKEN: token,
    });
    const call = (route, { body, auth = true, method } = {}) =>
      fetch(handle.base + route, {
        method: method || (body ? "POST" : "GET"),
        headers: {
          "Content-Type": "application/json",
          ...(auth ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    assert.equal(
      (
        await call("/api/attachments", {
          body: { dataUrl: JPEG_DATA_URL },
          auth: false,
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await call("/api/attachments", {
          body: { dataUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" },
        })
      ).status,
      400,
    );
    const upload = await call("/api/attachments", {
      body: { dataUrl: JPEG_DATA_URL },
    });
    assert.equal(upload.status, 201);
    const image = (await upload.json()).image;
    assert.equal(image.url, `/api/attachments/local/${image.id}.${image.ext}`);
    // Legacy attachments use the shared local team directory.
    assert.deepEqual(
      await readFile(
        join(dir, "attachments", "local", `${image.id}.${image.ext}`),
      ),
      JPEG_BYTES,
    );
    const fetched = await call(image.url);
    assert.equal(fetched.status, 200);
    assert.deepEqual(Buffer.from(await fetched.arrayBuffer()), JPEG_BYTES);
    assert.equal((await call(image.url, { auth: false })).status, 401);
    assert.equal(
      (await call(`/api/attachments/local/${randomUUID()}.jpg`)).status,
      404,
    );
    for (const attack of [
      "/api/attachments/local/..%2F..%2Fsamples.sqlite",
      `/api/attachments/local/..%2F${image.id}.jpg`,
      "/api/attachments/local/%2e%2e%2fsamples.sqlite",
    ])
      assert.equal((await call(attack)).status, 404, attack);
    const post = (op) =>
      call("/api/operations", {
        body: {
          id: randomUUID(),
          deviceId: "device-a",
          operator: "测试员",
          ...op,
        },
      });
    assert.equal(
      (
        await post({
          type: "CREATE_BOX",
          data: { id: "box-image", name: "IMG-1", rows: 1, cols: 2 },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await post({
          type: "ADD_SAMPLE",
          data: {
            id: randomUUID(),
            boxId: "box-image",
            slot: 0,
            code: null,
            source: "photo",
            image: { id: image.id, ext: image.ext, width: 100, height: 50 },
          },
        })
      ).status,
      200,
    );
    const state = (await (await call("/api/state")).json()).state;
    assert.equal(state.samples[0].source, "photo");
    assert.equal(state.samples[0].code, null);
    assert.equal(state.samples[0].image.id, image.id);
    assert.equal(state.samples[0].image.url, image.url);
    const forged = await post({
      type: "ADD_SAMPLE",
      data: {
        id: randomUUID(),
        boxId: "box-image",
        slot: 1,
        code: null,
        source: "photo",
        image: { id: randomUUID(), ext: "jpg" },
      },
    });
    assert.equal(forged.status, 409);
    assert.match((await forged.json()).error, /标签图片不存在/);
  } finally {
    if (handle) await handle.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
