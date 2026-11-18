import { DatabaseSync } from "node:sqlite";
import {
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import path from "node:path";
import { WAREHOUSE_OPERATIONS } from "../shared/warehouse.mjs";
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
export function createPlatform(directory) {
  const db = new DatabaseSync(path.join(directory, "platform.sqlite"));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS teams(id TEXT PRIMARY KEY,name TEXT NOT NULL,status TEXT NOT NULL,expires INTEGER NOT NULL,seats INTEGER NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS members(team_id TEXT REFERENCES teams(id),user_id TEXT REFERENCES users(id),role TEXT NOT NULL,PRIMARY KEY(team_id,user_id));
    CREATE TABLE IF NOT EXISTS invites(token TEXT PRIMARY KEY,team_id TEXT REFERENCES teams(id),email TEXT NOT NULL,role TEXT NOT NULL,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,team_id TEXT NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,detail TEXT NOT NULL,at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS attempts(key TEXT PRIMARY KEY,count INTEGER NOT NULL,expires INTEGER NOT NULL);`);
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
    close() {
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
        db.prepare("INSERT INTO teams VALUES(?,?,?,?,?,?)").run(
          id,
          name,
          "trial",
          Date.now() + 14 * 86400000,
          5,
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
      return db
        .prepare(
          "SELECT u.id,u.email,u.name,m.role FROM members m JOIN users u ON u.id=m.user_id WHERE team_id=? ORDER BY u.name",
        )
        .all(id);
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
      return teamDB(id).apply(op);
    },
    audit(user, id) {
      const team = access(user, id);
      manage(team);
      return {
        account: db
          .prepare(
            "SELECT a.*,u.name AS actor_name FROM audit a LEFT JOIN users u ON a.actor=u.id WHERE team_id=? ORDER BY a.id DESC LIMIT 100",
          )
          .all(id),
        operations: teamDB(id).history(),
      };
    },
  };
}
