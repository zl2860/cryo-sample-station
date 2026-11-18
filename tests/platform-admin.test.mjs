import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { createPlatform } from "../server/platform.mjs";
import { PLAN_LIST } from "../shared/plans.mjs";

const password = "test-password-123456";
const operatorToken = "CryoKeep-Operator-2026-test";
const operation = (type, data) => ({
  id: randomUUID(),
  deviceId: "phone-a",
  at: new Date().toISOString(),
  type,
  data,
});
const user = (p, name) =>
  p.register({ name, email: `${name}@admin.example`, password });
function fixture(t, options = { operatorToken }) {
  const dir = mkdtempSync(path.join(tmpdir(), "cryokeep-platform-admin-"));
  const p = createPlatform(dir, options);
  t.after(() => {
    try {
      p.close();
    } catch {}
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, p };
}
const shelf = [{ id: "shelf-1", name: "层 1", rows: 2, cols: 2, stacks: 1 }];
function seedInventory(p, owner, teamId) {
  p.operations(
    owner,
    teamId,
    operation("CREATE_PROJECT", {
      id: "project-1",
      name: "项目一",
      managerIds: [],
    }),
  );
  for (const id of ["container-1", "container-2"])
    p.operations(
      owner,
      teamId,
      operation("CREATE_CONTAINER", {
        id,
        name: `冰箱 ${id}`,
        projectId: "project-1",
        shelves: shelf,
      }),
    );
  p.operations(
    owner,
    teamId,
    operation("ARCHIVE_CONTAINER", {
      containerId: "container-2",
      expectedVersion: 0,
    }),
  );
  p.operations(
    owner,
    teamId,
    operation("CREATE_BOX", {
      id: "box-1",
      name: "盒 1",
      rows: 1,
      cols: 2,
      projectId: "project-1",
    }),
  );
  p.operations(
    owner,
    teamId,
    operation("ADD_SAMPLE", {
      id: "sample-1",
      boxId: "box-1",
      slot: 0,
      code: "0001",
      source: "manual",
    }),
  );
}

test("platform migration adds the plan column once and operator endpoints stay disabled without a token", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "cryokeep-platform-migrate-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const legacy = new DatabaseSync(path.join(dir, "platform.sqlite"));
  legacy.exec(
    "CREATE TABLE teams(id TEXT PRIMARY KEY,name TEXT NOT NULL,status TEXT NOT NULL,expires INTEGER NOT NULL,seats INTEGER NOT NULL,created_at TEXT NOT NULL)",
  );
  legacy
    .prepare("INSERT INTO teams VALUES(?,?,?,?,?,?)")
    .run(
      "legacy-team",
      "Legacy Lab",
      "active",
      Date.now() + 86400000,
      5,
      new Date().toISOString(),
    );
  legacy.close();
  const p = createPlatform(dir);
  try {
    assert.equal(p.operatorEnabled, false);
    assert.equal(
      p.db.prepare("SELECT plan FROM teams WHERE id='legacy-team'").get().plan,
      "trial",
    );
    for (const method of [
      () => p.operatorLogin(operatorToken),
      () => p.operatorAuth("whatever"),
    ])
      assert.throws(
        method,
        (error) => error.status === 503 && /运营后台未启用/.test(error.message),
      );
    // Aggregation tolerates teams whose SQLite file was never created.
    assert.equal(p.platformTeams().length, 1);
    assert.equal(p.platformTeams()[0].plan, "trial");
    assert.equal(p.platformTeams()[0].lastActivity, null);
    assert.equal(p.platformOverview().teams, 1);
  } finally {
    p.close();
  }
  const reopened = createPlatform(dir, { operatorToken });
  try {
    assert.equal(reopened.operatorEnabled, true);
    assert.equal(
      reopened.db.prepare("SELECT plan FROM teams WHERE id='legacy-team'").get()
        .plan,
      "trial",
    );
    assert.equal(
      reopened.db
        .prepare("PRAGMA table_info(teams)")
        .all()
        .filter((column) => column.name === "plan").length,
      1,
    );
  } finally {
    reopened.close();
  }
});

test("operator login compares tokens safely, stores 30-day sessions and logs out", (t) => {
  const { p } = fixture(t);
  for (const bad of [
    "",
    "short",
    `${operatorToken}t`,
    `${operatorToken} `,
    123,
    null,
  ])
    assert.throws(() => p.operatorLogin(bad), /运营令牌错误/);
  const secret = p.operatorLogin(operatorToken);
  assert.equal(typeof secret, "string");
  assert.ok(secret.length >= 32);
  assert.equal(p.operatorAuth(secret).actor, "platform-operator");
  const rows = p.db
    .prepare("SELECT token,expires FROM operator_sessions")
    .all();
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].token, secret);
  const ttl = rows[0].expires - Date.now();
  assert.ok(ttl > 29.9 * 86400000 && ttl <= 30 * 86400000);
  assert.deepEqual(
    p.plans().map((plan) => plan.id),
    PLAN_LIST.map((plan) => plan.id),
  );
  p.operatorLogout(secret);
  assert.throws(() => p.operatorAuth(secret), /请登录运营后台/);
  const other = p.operatorLogin(operatorToken);
  p.db.prepare("UPDATE operator_sessions SET expires=0").run();
  assert.throws(() => p.operatorAuth(other), /请登录运营后台/);
});

test("platform teams and overview aggregate snapshots, tolerate missing team databases and ignore archived containers", (t) => {
  const { dir, p } = fixture(t);
  const owner = user(p, "alice"),
    other = user(p, "bob");
  const team = p.createTeam(owner, { name: "Alpha Lab" });
  const empty = p.createTeam(other, { name: "Empty Lab" });
  seedInventory(p, owner, team.id);
  const emptyFile = path.join(dir, `team-${empty.id}.sqlite`);
  assert.equal(existsSync(emptyFile), false);

  const teams = p.platformTeams();
  assert.equal(teams.length, 2);
  // Newest team first.
  assert.equal(teams[0].id, empty.id);
  const alpha = teams.find((entry) => entry.id === team.id);
  const blank = teams.find((entry) => entry.id === empty.id);
  assert.equal(alpha.name, "Alpha Lab");
  assert.equal(alpha.plan, "trial");
  assert.equal(alpha.status, "trial");
  assert.equal(alpha.seats, 5);
  assert.equal(alpha.createdAt, team.created_at);
  assert.equal(alpha.members, 1);
  assert.equal(alpha.invites, 0);
  assert.equal(alpha.samples, 1);
  assert.equal(alpha.boxes, 1);
  assert.equal(alpha.projects, 1);
  assert.equal(alpha.containers, 1);
  assert.equal(alpha.lastActivity, p.teamDB(team.id).history()[0].receivedAt);
  assert.equal(blank.samples, 0);
  assert.equal(blank.boxes, 0);
  assert.equal(blank.projects, 0);
  assert.equal(blank.containers, 0);
  assert.equal(blank.lastActivity, null);
  // Reading aggregates must not create databases for empty teams.
  assert.equal(existsSync(emptyFile), false);
  p.invite(owner, team.id, { email: "pending@admin.example", role: "viewer" });
  assert.equal(
    p.platformTeams().find((entry) => entry.id === team.id).invites,
    1,
  );

  p.db
    .prepare("UPDATE teams SET status='active', expires=? WHERE id=?")
    .run(Date.now() - 1000, team.id);
  p.db
    .prepare("UPDATE teams SET expires=? WHERE id=?")
    .run(Date.now() + 3 * 86400000, empty.id);
  assert.deepEqual(p.platformOverview(), {
    teams: 2,
    active: 1,
    trial: 1,
    suspended: 0,
    expiringSoon: 1,
    members: 2,
    samples: 1,
    boxes: 1,
    projects: 1,
    containers: 1,
  });
  // Suspended and not-expiring-soon teams are counted separately.
  p.db
    .prepare("UPDATE teams SET status='suspended', expires=? WHERE id=?")
    .run(Date.now() + 2 * 86400000, team.id);
  const overview = p.platformOverview();
  assert.equal(overview.suspended, 1);
  assert.equal(overview.active, 0);
  assert.equal(overview.expiringSoon, 1);
});

test("subscription validation enforces status, ranges, plan and seat headroom, then audits both sides", (t) => {
  const { p } = fixture(t);
  const owner = user(p, "alice");
  const team = p.createTeam(owner, { name: "Alpha" });
  p.invite(owner, team.id, {
    email: "pending@admin.example",
    role: "recorder",
  });
  const invalid = [
    [
      { status: "canceled", days: 30, seats: 20, plan: "standard" },
      /订阅状态无效/,
    ],
    [{ status: "active", days: 0, seats: 20, plan: "standard" }, /订阅天数/],
    [{ status: "active", days: 1.5, seats: 20, plan: "standard" }, /订阅天数/],
    [{ status: "active", days: 3661, seats: 20, plan: "standard" }, /订阅天数/],
    [{ status: "active", days: 30, seats: 0, plan: "standard" }, /成员名额/],
    [
      { status: "active", days: 30, seats: 1, plan: "standard" },
      /名额不得小于/,
    ],
    [{ status: "active", days: 30, seats: 20, plan: "enterprise" }, /套餐无效/],
    [{ status: "active", days: 30, seats: 20 }, /套餐无效/],
  ];
  for (const [payload, message] of invalid)
    assert.throws(() => p.platformSetSubscription(team.id, payload), message);
  assert.throws(
    () =>
      p.platformSetSubscription("missing-team", {
        status: "active",
        days: 30,
        seats: 20,
        plan: "standard",
      }),
    /团队不存在/,
  );
  const before = Date.now();
  const updated = p.platformSetSubscription(team.id, {
    status: "active",
    days: 365,
    seats: 20,
    plan: "standard",
  });
  assert.equal(updated.status, "active");
  assert.equal(updated.plan, "standard");
  assert.equal(updated.seats, 20);
  assert.equal(updated.members, 1);
  assert.equal(updated.invites, 1);
  assert.ok(updated.expires > before + 365 * 86400000 - 1000);
  assert.ok(updated.expires <= Date.now() + 365 * 86400000);
  const actions = p.platformAudit();
  assert.equal(actions.length, 1);
  assert.equal(actions[0].action, "SUBSCRIPTION");
  assert.equal(actions[0].teamId, team.id);
  assert.equal(actions[0].teamName, "Alpha");
  assert.equal(actions[0].detail, "active, 365 天, 20 名额, standard");
  assert.equal(actions[0].actor, "platform-operator");
  assert.ok(!Number.isNaN(Date.parse(actions[0].at)));
  assert.equal(p.audit(owner, team.id).account[0].action, "SUBSCRIPTION");
  // Plan now surfaces on every team object handed to team clients.
  assert.equal(p.access(owner, team.id).plan, "standard");
  assert.equal(
    p.me(owner).teams.find((entry) => entry.id === team.id).plan,
    "standard",
  );
});

test("team deletion needs the exact name, removes database files and rows, keeps platform audit and can be retried", (t) => {
  const { dir, p } = fixture(t);
  const owner = user(p, "alice");
  const team = p.createTeam(owner, { name: "Alpha Lab" });
  p.operations(
    owner,
    team.id,
    operation("CREATE_BOX", { id: "box-1", name: "盒 1", rows: 1, cols: 1 }),
  );
  const file = path.join(dir, `team-${team.id}.sqlite`);
  assert.equal(existsSync(file), true);
  assert.throws(
    () => p.platformDeleteTeam(team.id, { confirmName: "Alpha" }),
    /名称不匹配/,
  );
  assert.throws(() => p.platformDeleteTeam(team.id, {}), /名称不匹配/);
  assert.throws(
    () => p.platformDeleteTeam(team.id, { confirmName: 42 }),
    /名称不匹配/,
  );
  assert.equal(existsSync(file), true);
  assert.equal(p.platformTeams().length, 1);
  assert.deepEqual(
    p.platformDeleteTeam(team.id, { confirmName: "Alpha Lab" }),
    {
      ok: true,
    },
  );
  for (const suffix of ["", "-wal", "-shm"])
    assert.equal(existsSync(file + suffix), false);
  assert.equal(
    p.db.prepare("SELECT COUNT(*) AS n FROM teams WHERE id=?").get(team.id).n,
    0,
  );
  for (const table of ["members", "invites", "audit"])
    assert.equal(
      p.db
        .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE team_id=?`)
        .get(team.id).n,
      0,
    );
  assert.throws(() => p.access(owner, team.id), /没有访问/);
  assert.deepEqual(p.platformTeams(), []);
  const actions = p.platformAudit();
  assert.equal(actions[0].action, "DELETE_TEAM");
  assert.equal(actions[0].teamId, team.id);
  assert.equal(actions[0].teamName, "Alpha Lab");
  assert.throws(
    () => p.platformDeleteTeam(team.id, { confirmName: "Alpha Lab" }),
    /团队不存在/,
  );

  // A file that cannot be removed leaves every row intact so the operator can retry.
  const retryTeam = p.createTeam(owner, { name: "Retry Lab" });
  const retryFile = path.join(dir, `team-${retryTeam.id}.sqlite`);
  p.teamDB(retryTeam.id).read();
  rmSync(retryFile, { force: true });
  mkdirSync(retryFile);
  assert.throws(
    () => p.platformDeleteTeam(retryTeam.id, { confirmName: "Retry Lab" }),
    /删除失败/,
  );
  assert.equal(
    p.platformTeams().some((entry) => entry.id === retryTeam.id),
    true,
  );
  rmSync(retryFile, { recursive: true, force: true });
  assert.deepEqual(
    p.platformDeleteTeam(retryTeam.id, { confirmName: "Retry Lab" }),
    { ok: true },
  );
  assert.equal(p.platformTeams().length, 0);
});

test("team export bundles the snapshot, members and audit for owners and admins only", (t) => {
  const { p } = fixture(t);
  const owner = user(p, "alice"),
    member = user(p, "bob"),
    outsider = user(p, "carol");
  const team = p.createTeam(owner, { name: "Alpha" });
  p.join(member, {
    invitation: p.invite(owner, team.id, {
      email: member.email,
      role: "recorder",
    }).invitation,
  });
  p.operations(
    owner,
    team.id,
    operation("CREATE_BOX", { id: "box-1", name: "盒 1", rows: 1, cols: 2 }),
  );
  p.operations(
    owner,
    team.id,
    operation("ADD_SAMPLE", {
      id: "sample-1",
      boxId: "box-1",
      slot: 0,
      code: "0001",
      source: "manual",
    }),
  );
  const bundle = p.exportTeam(owner, team.id);
  assert.ok(!Number.isNaN(Date.parse(bundle.exportedAt)));
  assert.equal(bundle.team.id, team.id);
  assert.equal(bundle.team.plan, "trial");
  assert.equal(bundle.team.role, "owner");
  assert.equal(bundle.members.length, 2);
  assert.equal(bundle.state.samples.length, 1);
  assert.equal(bundle.state.boxes.length, 1);
  assert.ok(Array.isArray(bundle.audit.account));
  assert.ok(Array.isArray(bundle.audit.operations));
  assert.throws(() => p.exportTeam(member, team.id), /仅团队负责人或管理员/);
  assert.throws(() => p.exportTeam(outsider, team.id), /没有访问/);
  p.updateMember(owner, team.id, { userId: member.id, role: "admin" });
  assert.equal(p.exportTeam(member, team.id).members.length, 2);
  // Expired subscriptions may still export their data.
  p.db.prepare("UPDATE teams SET expires=0 WHERE id=?").run(team.id);
  assert.equal(p.exportTeam(owner, team.id).state.samples.length, 1);
});

test("subscription CLI accepts an optional plan, keeps the current plan by default and lists plans", (t) => {
  const { dir, p } = fixture(t);
  const owner = user(p, "alice");
  const team = p.createTeam(owner, { name: "CLI Lab" });
  const run = (...args) =>
    spawnSync(process.execPath, ["scripts/subscription.mjs", ...args], {
      env: { ...process.env, DATA_DIR: dir },
      encoding: "utf8",
    });
  const updated = run(team.id, "active", "365", "20", "pro");
  assert.equal(updated.status, 0, updated.stderr);
  const active = p.access(owner, team.id);
  assert.equal(active.plan, "pro");
  assert.equal(active.status, "active");
  assert.equal(active.seats, 20);
  assert.equal(
    p.audit(owner, team.id).account[0].detail,
    "active, 365 天, 20 名额, pro",
  );
  const renewed = run(team.id, "active", "30", "20");
  assert.equal(renewed.status, 0, renewed.stderr);
  assert.equal(p.access(owner, team.id).plan, "pro");
  const listed = run();
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stdout, /CLI Lab/);
  assert.match(listed.stdout, /plan/);
  assert.match(listed.stdout, /pro/);
});

async function startServer(directory, env = {}) {
  const server = spawn(process.execPath, ["server/index.mjs"], {
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "0",
      DATA_DIR: directory,
      SAAS_MODE: "1",
      PUBLIC_ORIGIN: "",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("server startup timeout")),
      5000,
    );
    server.stdout.on("data", (chunk) => {
      const match = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
    server.stderr.on("data", (chunk) => {
      if (chunk.toString().includes("Error:")) {
        clearTimeout(timer);
        reject(new Error(chunk.toString()));
      }
    });
  });
  return { server, base };
}
const stopServer = (server) =>
  new Promise((resolve) => {
    if (!server || server.exitCode !== null) return resolve();
    server.once("exit", resolve);
    server.kill("SIGTERM");
  });
const httpCall = (base) => {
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
  const json = async (route, options) => {
    const response = await call(route, options);
    return {
      status: response.status,
      headers: response.headers,
      body: await response.json(),
    };
  };
  return { call, json };
};

test("HTTP operator console: cookie, aggregation, subscription, audit, delete and team export scoping", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "cryokeep-platform-http-"));
  let server;
  t.after(async () => {
    await stopServer(server);
    rmSync(dir, { recursive: true, force: true });
  });
  const started = await startServer(dir, { OPERATOR_TOKEN: operatorToken });
  server = started.server;
  const { call, json } = httpCall(started.base);

  assert.equal((await call("/api/platform/session")).status, 401);
  assert.equal((await call("/api/platform/overview")).status, 401);
  // Operator writes also require the CSRF client header.
  assert.equal(
    (
      await call("/api/platform/login", {
        body: { token: operatorToken },
        headers: { "X-CryoKeep-Client": "" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call("/api/platform/login", {
        body: { token: "wrong-token-123456" },
      })
    ).status,
    401,
  );
  const login = await call("/api/platform/login", {
    body: { token: operatorToken },
  });
  assert.equal(login.status, 200);
  const loginBody = await login.json();
  assert.deepEqual(
    loginBody.plans.map((plan) => plan.id),
    PLAN_LIST.map((plan) => plan.id),
  );
  const setCookie = login.headers.get("set-cookie");
  assert.match(setCookie, /cryokeep_operator=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Path=\//);
  assert.match(setCookie, /Max-Age=2592000/);
  assert.doesNotMatch(setCookie, /; Secure/);
  const operatorCookie = setCookie.split(";")[0];
  assert.equal(
    (await call("/api/platform/session", { cookie: operatorCookie })).status,
    200,
  );

  const signup = await call("/api/auth/register", {
    body: {
      name: "Alice",
      email: "a@http.example",
      password: "test-password-12345",
    },
  });
  assert.equal(signup.status, 200);
  const teamCookie = signup.headers.get("set-cookie").split(";")[0];
  const created = await call("/api/teams", {
    cookie: teamCookie,
    body: { name: "HTTP Team" },
  });
  const team = (await created.json()).team;
  assert.equal(team.plan, "trial");

  const overview = await json("/api/platform/overview", {
    cookie: operatorCookie,
  });
  assert.equal(overview.status, 200);
  assert.equal(overview.body.teams, 1);
  assert.equal(overview.body.trial, 1);
  assert.equal(overview.body.members, 1);
  const listed = await json("/api/platform/teams", { cookie: operatorCookie });
  assert.equal(listed.body.teams.length, 1);
  assert.equal(listed.body.teams[0].id, team.id);
  assert.equal(listed.body.teams[0].plan, "trial");
  assert.equal(listed.body.teams[0].lastActivity, null);
  // The team session cannot read the operator console.
  assert.equal(
    (await call("/api/platform/overview", { cookie: teamCookie })).status,
    401,
  );

  const subscribed = await json(`/api/platform/teams/${team.id}/subscription`, {
    cookie: operatorCookie,
    body: { status: "active", days: 365, seats: 20, plan: "standard" },
  });
  assert.equal(subscribed.status, 200);
  assert.equal(subscribed.body.team.plan, "standard");
  assert.equal(subscribed.body.team.status, "active");
  assert.equal(subscribed.body.team.seats, 20);
  const audited = await json("/api/platform/audit", { cookie: operatorCookie });
  assert.equal(audited.body.actions[0].action, "SUBSCRIPTION");
  assert.equal(audited.body.actions[0].teamName, "HTTP Team");
  const plans = await json("/api/platform/plans", { cookie: operatorCookie });
  assert.equal(plans.body.plans.length, PLAN_LIST.length);

  const me = await json("/api/me", { cookie: teamCookie });
  assert.equal(me.body.teams[0].plan, "standard");
  const teamInfo = await json("/api/team", {
    cookie: teamCookie,
    team: team.id,
  });
  assert.equal(teamInfo.body.team.plan, "standard");

  const exported = await call("/api/export", {
    cookie: teamCookie,
    team: team.id,
  });
  assert.equal(exported.status, 200);
  assert.equal(
    exported.headers.get("content-type"),
    "application/json; charset=utf-8",
  );
  assert.equal(
    exported.headers.get("content-disposition"),
    `attachment; filename="cryokeep-team-${team.id}.json"`,
  );
  const bundle = await exported.json();
  assert.equal(bundle.team.plan, "standard");
  assert.equal(bundle.members.length, 1);
  assert.ok(bundle.state);
  assert.ok(bundle.audit);
  const intruder = await call("/api/auth/register", {
    body: {
      name: "Bob",
      email: "b@http.example",
      password: "test-password-12345",
    },
  });
  const intruderCookie = intruder.headers.get("set-cookie").split(";")[0];
  assert.equal(
    (
      await call("/api/export", {
        cookie: intruderCookie,
        team: team.id,
      })
    ).status,
    403,
  );

  assert.equal(
    (
      await call(`/api/platform/teams/${team.id}/delete`, {
        cookie: operatorCookie,
        body: { confirmName: "HTTP Team" },
        headers: { "X-CryoKeep-Client": "" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call(`/api/platform/teams/${team.id}/delete`, {
        cookie: operatorCookie,
        body: { confirmName: "Wrong" },
      })
    ).status,
    400,
  );
  const deleted = await json(`/api/platform/teams/${team.id}/delete`, {
    cookie: operatorCookie,
    body: { confirmName: "HTTP Team" },
  });
  assert.equal(deleted.status, 200);
  assert.deepEqual(deleted.body, { ok: true });
  assert.deepEqual(
    (await json("/api/platform/teams", { cookie: operatorCookie })).body.teams,
    [],
  );
  assert.equal(
    (await call("/api/platform/nope", { cookie: operatorCookie })).status,
    404,
  );

  const logout = await call("/api/platform/logout", {
    cookie: operatorCookie,
    body: {},
  });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal(
    (await call("/api/platform/session", { cookie: operatorCookie })).status,
    401,
  );
  // Failed operator logins are throttled per IP via platform.throttle.
  const attempts = [];
  for (let attempt = 0; attempt < 19; attempt++)
    attempts.push(
      (
        await call("/api/platform/login", {
          body: { token: "wrong-token-123456" },
        })
      ).status,
    );
  assert.equal(attempts.filter((status) => status === 401).length, 18);
  assert.equal(attempts.at(-1), 429);
});

test("HTTP operator endpoints answer 503 when OPERATOR_TOKEN is not configured", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "cryokeep-platform-http-off-"));
  let server;
  t.after(async () => {
    await stopServer(server);
    rmSync(dir, { recursive: true, force: true });
  });
  const started = await startServer(dir);
  server = started.server;
  const { call } = httpCall(started.base);
  const login = await call("/api/platform/login", {
    body: { token: "some-operator-token-1234" },
  });
  assert.equal(login.status, 503);
  assert.match((await login.json()).error, /运营后台未启用/);
  for (const route of [
    "/api/platform/session",
    "/api/platform/overview",
    "/api/platform/teams",
    "/api/platform/audit",
    "/api/platform/plans",
  ])
    assert.equal((await call(route)).status, 503, route);
  assert.equal(
    (
      await call("/api/platform/teams/unknown/subscription", {
        body: { status: "active", days: 30, seats: 5, plan: "standard" },
      })
    ).status,
    503,
  );
  assert.equal(
    (
      await call("/api/platform/teams/unknown/delete", {
        body: { confirmName: "Unknown" },
      })
    ).status,
    503,
  );
});
