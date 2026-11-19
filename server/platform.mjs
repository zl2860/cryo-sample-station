import { DatabaseSync } from "node:sqlite";
import {
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { WAREHOUSE_OPERATIONS } from "../shared/warehouse.mjs";
import { PLAN_LIST, isPlan } from "../shared/plans.mjs";
import { createDatabase } from "./database.mjs";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => {
  throw new HttpError(status, message);
};
const hash = (value) => createHash("sha256").update(value).digest("hex");
const token = () => randomBytes(32).toString("base64url");
const clean = (value, label, max = 80) => {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    fail(400, `${label}不能为空且最多 ${max} 字符`);
  return value.trim();
};
const emailOf = (value) => {
  const email = clean(value, "邮箱", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, "请输入有效邮箱");
  return email;
};
const passwordOf = (value) => {
  if (typeof value !== "string" || value.length < 12 || value.length > 128)
    fail(400, "密码须为 12–128 位");
  return value;
};
const OPERATOR_ACTOR = "platform-operator";
const OPERATOR_MIN_TOKEN = 16;
const OPERATOR_SESSION_TTL = 30 * 86400000;
const integerOf = (value) => {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") return Number(value);
  return Number.NaN;
};
export function createPlatform(directory, options = {}) {
  const db = new DatabaseSync(path.join(directory, "platform.sqlite"));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS teams(id TEXT PRIMARY KEY,name TEXT NOT NULL,status TEXT NOT NULL,expires INTEGER NOT NULL,seats INTEGER NOT NULL,plan TEXT NOT NULL DEFAULT 'trial',created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS members(team_id TEXT REFERENCES teams(id),user_id TEXT REFERENCES users(id),role TEXT NOT NULL,PRIMARY KEY(team_id,user_id));
    CREATE TABLE IF NOT EXISTS invites(token TEXT PRIMARY KEY,team_id TEXT REFERENCES teams(id),email TEXT NOT NULL,role TEXT NOT NULL,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,team_id TEXT NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,detail TEXT NOT NULL,at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS attempts(key TEXT PRIMARY KEY,count INTEGER NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS operator_sessions(token TEXT PRIMARY KEY,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS platform_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,team_id TEXT NOT NULL,team_name TEXT NOT NULL,action TEXT NOT NULL,detail TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL);`);
  // Older databases predate the plan column; migrate them in place, exactly once.
  if (
    !db
      .prepare("PRAGMA table_info(teams)")
      .all()
      .some((column) => column.name === "plan")
  )
    db.exec("ALTER TABLE teams ADD COLUMN plan TEXT NOT NULL DEFAULT 'trial'");
  const operatorToken =
    typeof options?.operatorToken === "string" ? options.operatorToken : "";
  const operatorEnabled = operatorToken.length >= OPERATOR_MIN_TOKEN;
  // Optional hook from the HTTP layer: validate image-label attachments before
  // an operation is persisted, and return the normalized image (with canonical
  // url) to store on the sample.
  const validateImage =
    typeof options?.validateImage === "function" ? options.validateImage : null;
  const requireOperator = () => {
    if (!operatorEnabled) fail(503, "运营后台未启用");
  };
  const tenants = new Map();
  const audit = (team, actor, action, detail) =>
    db
      .prepare(
        "INSERT INTO audit(team_id,actor,action,detail,at) VALUES(?,?,?,?,?)",
      )
      .run(team, actor, action, detail, new Date().toISOString());
  const transaction = (fn) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  const teamDB = (id) => {
    if (!tenants.has(id))
      tenants.set(
        id,
        createDatabase(path.join(directory, `team-${id}.sqlite`)),
      );
    return tenants.get(id);
  };
  const teamFile = (id) => path.join(directory, `team-${id}.sqlite`);
  // Aggregate reads must never fail because a team database is missing or unreadable.
  const readSnapshot = (id) => {
    if (!existsSync(teamFile(id))) return null;
    try {
      return teamDB(id).read();
    } catch {
      return null;
    }
  };
  const activityDbs = new Map();
  const lastActivityOf = (id) => {
    if (!existsSync(teamFile(id))) return null;
    try {
      let connection = activityDbs.get(id);
      if (!connection) {
        connection = new DatabaseSync(teamFile(id));
        activityDbs.set(id, connection);
      }
      return (
        connection
          .prepare("SELECT MAX(received_at) AS at FROM operations")
          .get()?.at ?? null
      );
    } catch {
      return null;
    }
  };
  const closeActivity = (id) => {
    const connection = activityDbs.get(id);
    if (!connection) return;
    activityDbs.delete(id);
    try {
      connection.close();
    } catch {}
  };
  const membersOf = (id) =>
    db
      .prepare(
        "SELECT u.id,u.email,u.name,m.role FROM members m JOIN users u ON u.id=m.user_id WHERE team_id=? ORDER BY u.name",
      )
      .all(id);
  const auditOf = (id) => ({
    account: db
      .prepare(
        "SELECT a.*,u.name AS actor_name FROM audit a LEFT JOIN users u ON a.actor=u.id WHERE team_id=? ORDER BY a.id DESC LIMIT 100",
      )
      .all(id),
    operations: teamDB(id).history(),
  });
  const teamSummary = (team) => {
    const now = Date.now();
    const members = db
      .prepare("SELECT COUNT(*) AS n FROM members WHERE team_id=?")
      .get(team.id).n;
    const invites = db
      .prepare(
        "SELECT COUNT(*) AS n FROM invites WHERE team_id=? AND used=0 AND expires>?",
      )
      .get(team.id, now).n;
    const state = readSnapshot(team.id) || {};
    return {
      id: team.id,
      name: team.name,
      plan: team.plan || "trial",
      status: team.status,
      expires: team.expires,
      seats: team.seats,
      createdAt: team.created_at,
      members,
      invites,
      samples: state.samples?.length || 0,
      boxes: state.boxes?.length || 0,
      projects: state.projects?.length || 0,
      containers: (state.containers || []).filter(
        (container) => !container.archivedAt,
      ).length,
      lastActivity: lastActivityOf(team.id),
    };
  };
  const platformTeams = () =>
    db
      .prepare("SELECT * FROM teams ORDER BY created_at DESC, rowid DESC")
      .all()
      .map(teamSummary);
  const platformOverview = () => {
    const now = Date.now();
    const result = {
      teams: 0,
      active: 0,
      trial: 0,
      suspended: 0,
      expiringSoon: 0,
      members: db.prepare("SELECT COUNT(*) AS n FROM members").get().n,
      samples: 0,
      boxes: 0,
      projects: 0,
      containers: 0,
    };
    for (const team of db.prepare("SELECT * FROM teams").all()) {
      result.teams++;
      if (team.status === "active") result.active++;
      else if (team.status === "trial") result.trial++;
      else if (team.status === "suspended") result.suspended++;
      if (
        ["trial", "active"].includes(team.status) &&
        team.expires > now &&
        team.expires <= now + 7 * 86400000
      )
        result.expiringSoon++;
      const state = readSnapshot(team.id) || {};
      result.samples += state.samples?.length || 0;
      result.boxes += state.boxes?.length || 0;
      result.projects += state.projects?.length || 0;
      result.containers += (state.containers || []).filter(
        (container) => !container.archivedAt,
      ).length;
    }
    return result;
  };
  const platformAudit = () =>
    db
      .prepare("SELECT * FROM platform_audit ORDER BY id DESC LIMIT 100")
      .all()
      .map((row) => ({
        id: row.id,
        teamId: row.team_id,
        teamName: row.team_name,
        action: row.action,
        detail: row.detail,
        actor: row.actor,
        at: row.at,
      }));
  const platformLog = (teamId, teamName, action, detail) =>
    db
      .prepare(
        "INSERT INTO platform_audit(team_id,team_name,action,detail,actor,at) VALUES(?,?,?,?,?,?)",
      )
      .run(
        teamId,
        teamName,
        action,
        detail,
        OPERATOR_ACTOR,
        new Date().toISOString(),
      );
  const operatorLogin = (input) => {
    requireOperator();
    // Hash both sides first so the comparison never leaks the token length.
    const provided = createHash("sha256")
      .update(typeof input === "string" ? input : "")
      .digest();
    const expected = createHash("sha256").update(operatorToken).digest();
    if (!timingSafeEqual(provided, expected)) fail(401, "运营令牌错误");
    db.prepare("DELETE FROM operator_sessions WHERE expires<?").run(Date.now());
    const secret = token();
    db.prepare("INSERT INTO operator_sessions VALUES(?,?)").run(
      hash(secret),
      Date.now() + OPERATOR_SESSION_TTL,
    );
    return secret;
  };
  const operatorAuth = (secret) => {
    requireOperator();
    const row = db
      .prepare(
        "SELECT token FROM operator_sessions WHERE token=? AND expires>?",
      )
      .get(hash(secret || ""), Date.now());
    if (!row) fail(401, "请登录运营后台");
    return { actor: OPERATOR_ACTOR };
  };
  const operatorLogout = (secret) => {
    db.prepare("DELETE FROM operator_sessions WHERE token=?").run(
      hash(secret || ""),
    );
  };
  const exportTeam = (user, id) => {
    const team = access(user, id);
    manage(team);
    return {
      exportedAt: new Date().toISOString(),
      team,
      members: membersOf(id),
      state: teamDB(id).read(),
      audit: auditOf(id),
    };
  };
  const platformSetSubscription = (id, input = {}) => {
    const data = input && typeof input === "object" ? input : {};
    const team = db.prepare("SELECT * FROM teams WHERE id=?").get(id);
    if (!team) fail(404, "团队不存在");
    const days = integerOf(data.days),
      seats = integerOf(data.seats),
      status = data.status,
      plan = data.plan;
    if (!["active", "trial", "suspended"].includes(status))
      fail(400, "订阅状态无效");
    if (!Number.isInteger(days) || days < 1 || days > 3660)
      fail(400, "订阅天数须为 1–3660 的整数");
    if (!Number.isInteger(seats) || seats < 1 || seats > 10000)
      fail(400, "成员名额须为 1–10000 的整数");
    if (typeof plan !== "string" || !isPlan(plan)) fail(400, "套餐无效");
    const used = db
      .prepare("SELECT COUNT(*) AS n FROM members WHERE team_id=?")
      .get(id).n;
    const reserved = db
      .prepare(
        "SELECT COUNT(*) AS n FROM invites WHERE team_id=? AND used=0 AND expires>?",
      )
      .get(id, Date.now()).n;
    if (seats < used + reserved)
      fail(400, "名额不得小于当前成员数与有效邀请数之和");
    const expires = Date.now() + days * 86400000;
    const detail = `${status}, ${days} 天, ${seats} 名额, ${plan}`;
    transaction(() => {
      db.prepare(
        "UPDATE teams SET status=?,expires=?,seats=?,plan=? WHERE id=?",
      ).run(status, expires, seats, plan, id);
      audit(id, OPERATOR_ACTOR, "SUBSCRIPTION", detail);
      platformLog(id, team.name, "SUBSCRIPTION", detail);
    });
    return teamSummary(db.prepare("SELECT * FROM teams WHERE id=?").get(id));
  };
  const platformDeleteTeam = (id, input = {}) => {
    const team = db.prepare("SELECT * FROM teams WHERE id=?").get(id);
    if (!team) fail(404, "团队不存在");
    const confirmName =
      typeof input?.confirmName === "string" ? input.confirmName : "";
    if (confirmName !== team.name)
      fail(400, "团队名称不匹配，请输入完整团队名称以确认删除");
    // Release every open handle first, otherwise the database files stay locked.
    const tenant = tenants.get(id);
    if (tenant) {
      tenants.delete(id);
      try {
        tenant.close();
      } catch {}
    }
    closeActivity(id);
    try {
      for (const suffix of ["", "-wal", "-shm"])
        rmSync(`${teamFile(id)}${suffix}`, { force: true });
    } catch {
      // Rows are untouched; the operator can retry the deletion.
      fail(500, "团队数据文件删除失败，请重试");
    }
    transaction(() => {
      db.prepare("DELETE FROM members WHERE team_id=?").run(id);
      db.prepare("DELETE FROM invites WHERE team_id=?").run(id);
      db.prepare("DELETE FROM audit WHERE team_id=?").run(id);
      db.prepare("DELETE FROM teams WHERE id=?").run(id);
      platformLog(id, team.name, "DELETE_TEAM", "团队及全部数据已删除");
    });
    return { ok: true };
  };
  const teamsFor = (id) =>
    db
      .prepare(
        "SELECT t.*,m.role FROM teams t JOIN members m ON t.id=m.team_id WHERE m.user_id=? ORDER BY t.created_at",
      )
      .all(id);
  const access = (user, id) => {
    const team = teamsFor(user.id).find((t) => t.id === id);
    if (!team) fail(403, "你没有访问这个团队的权限");
    return team;
  };
  const writable = (team) => {
    if (
      !["trial", "active"].includes(team.status) ||
      team.expires <= Date.now()
    )
      fail(403, "订阅已到期，当前仅可查看和导出，请联系平台续期");
  };
  const manage = (team) => {
    if (!["owner", "admin"].includes(team.role))
      fail(403, "仅团队负责人或管理员可执行此操作");
  };
  return {
    db,
    teamDB,
    access,
    writable,
    operatorEnabled,
    plans() {
      return PLAN_LIST.map((plan) => ({
        ...plan,
        features: [...plan.features],
      }));
    },
    operatorLogin,
    operatorAuth,
    operatorLogout,
    platformOverview,
    platformTeams,
    platformAudit,
    platformSetSubscription,
    platformDeleteTeam,
    exportTeam,
    close() {
      for (const id of [...activityDbs.keys()]) closeActivity(id);
      for (const tenant of tenants.values()) tenant.close();
      db.close();
    },
    throttle(key) {
      const now = Date.now();
      db.prepare("DELETE FROM attempts WHERE expires<?").run(now);
      const current = db.prepare("SELECT * FROM attempts WHERE key=?").get(key);
      if (current?.count >= 20) fail(429, "尝试次数过多，请 15 分钟后重试");
      db.prepare(
        "INSERT INTO attempts VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1",
      ).run(key, now + 900000);
    },
    register(input) {
      const email = emailOf(input.email),
        name = clean(input.name, "姓名", 40),
        password = passwordOf(input.password);
      if (db.prepare("SELECT id FROM users WHERE email=?").get(email))
        fail(409, "此邮箱已注册，请登录");
      const salt = randomBytes(16).toString("hex");
      const user = { id: randomUUID(), email, name };
      db.prepare("INSERT INTO users VALUES(?,?,?,?)").run(
        user.id,
        email,
        name,
        `${salt}:${scryptSync(password, salt, 64).toString("hex")}`,
      );
      return user;
    },
    login(input) {
      const email = emailOf(input.email),
        password = passwordOf(input.password);
      const row = db.prepare("SELECT * FROM users WHERE email=?").get(email);
      const [salt, expected] = (
        row?.password || `${"0".repeat(32)}:${"0".repeat(128)}`
      ).split(":");
      const actual = scryptSync(password, salt, 64);
      if (!timingSafeEqual(actual, Buffer.from(expected, "hex")) || !row)
        fail(401, "邮箱或密码错误");
      return { id: row.id, email: row.email, name: row.name };
    },
    session(user) {
      db.prepare("DELETE FROM sessions WHERE expires<?").run(Date.now());
      const secret = token();
      db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
        hash(secret),
        user.id,
        Date.now() + 7 * 86400000,
      );
      return secret;
    },
    authenticate(secret) {
      const user = db
        .prepare(
          "SELECT u.id,u.email,u.name FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?",
        )
        .get(hash(secret || ""), Date.now());
      if (!user) fail(401, "请登录，或重新登录已过期的账户");
      return user;
    },
    logout(secret) {
      db.prepare("DELETE FROM sessions WHERE token=?").run(hash(secret || ""));
    },
    me(user) {
      return { user, teams: teamsFor(user.id) };
    },
    createTeam(user, input) {
      if (teamsFor(user.id).filter((t) => t.role === "owner").length >= 5)
        fail(403, "每个账户最多创建 5 个团队，请联系平台扩容");
      const id = randomUUID(),
        name = clean(input.name, "团队名称");
      transaction(() => {
        db.prepare(
          "INSERT INTO teams(id,name,status,expires,seats,plan,created_at) VALUES(?,?,?,?,?,?,?)",
        ).run(
          id,
          name,
          "trial",
          Date.now() + 14 * 86400000,
          5,
          "trial",
          new Date().toISOString(),
        );
        db.prepare("INSERT INTO members VALUES(?,?,?)").run(
          id,
          user.id,
          "owner",
        );
        audit(id, user.id, "CREATE_TEAM", name);
      });
      return access(user, id);
    },
    members(user, id) {
      access(user, id);
      return membersOf(id);
    },
    invite(user, id, input) {
      const team = access(user, id);
      manage(team);
      writable(team);
      const email = emailOf(input.email),
        role = input.role;
      if (!["admin", "manager", "recorder", "viewer"].includes(role))
        fail(400, "成员角色无效");
      if (team.role !== "owner" && role === "admin")
        fail(403, "只有负责人可以邀请管理员");
      const secret = token();
      transaction(() => {
        const used = db
          .prepare("SELECT COUNT(*) AS n FROM members WHERE team_id=?")
          .get(id).n;
        const reserved = db
          .prepare(
            "SELECT COUNT(*) AS n FROM invites WHERE team_id=? AND used=0 AND expires>? AND email<>?",
          )
          .get(id, Date.now(), email).n;
        if (used + reserved >= team.seats)
          fail(403, "成员名额已满（含待接受邀请），请联系平台扩容");
        if (
          db
            .prepare(
              "SELECT 1 FROM members m JOIN users u ON u.id=m.user_id WHERE m.team_id=? AND u.email=?",
            )
            .get(id, email)
        )
          fail(409, "该邮箱已经是团队成员");
        db.prepare("UPDATE invites SET used=1 WHERE team_id=? AND email=?").run(
          id,
          email,
        );
        db.prepare("INSERT INTO invites VALUES(?,?,?,?,?,0)").run(
          hash(secret),
          id,
          email,
          role,
          Date.now() + 3 * 86400000,
        );
        audit(id, user.id, "INVITE", `${email} / ${role}`);
      });
      return { invitation: secret, email, expiresInDays: 3 };
    },
    join(user, input) {
      return transaction(() => {
        const invitation = db
          .prepare(
            "SELECT * FROM invites WHERE token=? AND used=0 AND expires>?",
          )
          .get(hash(clean(input.invitation, "邀请码", 200)), Date.now());
        if (!invitation || invitation.email !== user.email)
          fail(403, "邀请码无效、已使用、已过期或不属于当前邮箱");
        const team = db
          .prepare("SELECT * FROM teams WHERE id=?")
          .get(invitation.team_id);
        writable(team);
        if (
          db
            .prepare("SELECT COUNT(*) AS n FROM members WHERE team_id=?")
            .get(team.id).n >= team.seats
        )
          fail(403, "成员名额已满");
        db.prepare("INSERT OR IGNORE INTO members VALUES(?,?,?)").run(
          team.id,
          user.id,
          invitation.role,
        );
        db.prepare("UPDATE invites SET used=1 WHERE token=?").run(
          invitation.token,
        );
        audit(team.id, user.id, "JOIN", user.email);
        return access(user, team.id);
      });
    },
    updateMember(user, id, input) {
      const team = access(user, id);
      manage(team);
      writable(team);
      const member = db
        .prepare("SELECT * FROM members WHERE team_id=? AND user_id=?")
        .get(id, input.userId);
      if (!member) fail(404, "成员不存在");
      if (
        member.role === "owner" ||
        member.user_id === user.id ||
        (team.role !== "owner" &&
          (member.role === "admin" || input.role === "admin"))
      )
        fail(403, "不能修改负责人、自身或更高权限的成员");
      if (
        !["admin", "manager", "recorder", "viewer", "remove"].includes(
          input.role,
        )
      )
        fail(400, "角色无效");
      transaction(() => {
        if (input.role === "remove")
          db.prepare("DELETE FROM members WHERE team_id=? AND user_id=?").run(
            id,
            input.userId,
          );
        else
          db.prepare(
            "UPDATE members SET role=? WHERE team_id=? AND user_id=?",
          ).run(input.role, id, input.userId);
        audit(id, user.id, "MEMBER_ROLE", `${input.userId} / ${input.role}`);
      });
      return { ok: true };
    },
    operations(user, id, raw) {
      const team = access(user, id);
      writable(team);
      if (team.role === "viewer") fail(403, "只读成员不能修改样本");
      const inventory = ["SET_INVENTORY", "SET_LOCATION"].includes(raw.type);
      const warehouse = WAREHOUSE_OPERATIONS.has(raw.type);
      const warehouseAdmin = ["owner", "admin", "manager"].includes(team.role);
      if (["CREATE_PROJECT", "UPDATE_PROJECT"].includes(raw.type)) {
        if (!warehouseAdmin)
          fail(403, "仅团队管理员或库存管理员可管理项目管理员");
        const ids = raw.data?.managerIds || [];
        const eligible = db
          .prepare(
            "SELECT user_id FROM members WHERE team_id=? AND role<>'viewer'",
          )
          .all(id)
          .map((m) => m.user_id);
        if (
          !Array.isArray(ids) ||
          ids.some((memberId) => !eligible.includes(memberId))
        )
          fail(400, "项目管理员必须是当前团队的非只读成员");
      }
      if (inventory && !warehouseAdmin) {
        const state = teamDB(id).read();
        const boxId =
          raw.type === "SET_LOCATION"
            ? raw.data?.boxId
            : state.samples.find((s) => s.id === raw.data?.sampleId)?.boxId;
        const box = state.boxes.find((b) => b.id === boxId);
        if (
          !(state.projects || []).some(
            (p) => p.id === box?.projectId && p.managerIds.includes(user.id),
          )
        )
          fail(403, "仅库存管理员或该项目管理员可操作库存");
      }
      // Never trust client-supplied identity or privilege flags.
      const op = {
        id: raw.id,
        deviceId: raw.deviceId,
        operator: user.name,
        actorId: user.id,
        at: raw.at,
        type: raw.type,
        data: raw.data,
        manageInventory: inventory,
        ...(warehouse ? { manageWarehouse: true, warehouseAdmin } : {}),
      };
      if (validateImage && ["ADD_SAMPLE", "EDIT_SAMPLE"].includes(raw.type)) {
        const image = validateImage(id, raw.type, raw.data);
        if (image) op.data = { ...raw.data, image };
      }
      return teamDB(id).apply(op);
    },
    audit(user, id) {
      const team = access(user, id);
      manage(team);
      return auditOf(id);
    },
  };
}
