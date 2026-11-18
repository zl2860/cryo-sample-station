import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import path from "node:path";
import { isPlan } from "../shared/plans.mjs";
const filename = path.join(process.env.DATA_DIR || ".data", "platform.sqlite");
if (!existsSync(filename))
  throw new Error("找不到团队数据库；先启动团队服务并创建团队。");
const db = new DatabaseSync(filename);
try {
  const [id, status, daysInput, seatsInput, planInput] = process.argv.slice(2);
  // Keep older operator databases usable: add the plan column before reading it.
  const columns = db.prepare("PRAGMA table_info(teams)").all();
  if (columns.length && !columns.some((column) => column.name === "plan"))
    db.exec("ALTER TABLE teams ADD COLUMN plan TEXT NOT NULL DEFAULT 'trial'");
  if (!id) {
    console.table(
      db
        .prepare("SELECT id,name,status,plan,expires,seats FROM teams")
        .all()
        .map((t) => ({ ...t, expires: new Date(t.expires).toISOString() })),
    );
  } else {
    const days = Number(daysInput),
      seats = Number(seatsInput),
      plan = planInput;
    if (
      !["active", "trial", "suspended"].includes(status) ||
      !Number.isInteger(days) ||
      days < 1 ||
      days > 3660 ||
      !Number.isInteger(seats) ||
      seats < 1 ||
      seats > 10000 ||
      (plan !== undefined && !isPlan(plan))
    )
      throw new Error(
        "用法：npm run subscription -- 团队ID active|trial|suspended 天数 成员名额 [trial|standard|pro|custom]",
      );
    db.exec("BEGIN IMMEDIATE");
    try {
      const team = db.prepare("SELECT id,plan FROM teams WHERE id=?").get(id);
      if (!team) throw new Error("团队不存在");
      const effectivePlan = plan || team.plan || "trial";
      if (!isPlan(effectivePlan)) throw new Error("套餐无效");
      const count = db
        .prepare("SELECT COUNT(*) AS n FROM members WHERE team_id=?")
        .get(id).n;
      const reserved = db
        .prepare(
          "SELECT COUNT(*) AS n FROM invites WHERE team_id=? AND used=0 AND expires>?",
        )
        .get(id, Date.now()).n;
      if (seats < count + reserved)
        throw new Error("名额不得小于当前成员数与有效邀请数之和");
      db.prepare(
        "UPDATE teams SET status=?,expires=?,seats=?,plan=? WHERE id=?",
      ).run(status, Date.now() + days * 86400000, seats, effectivePlan, id);
      db.prepare(
        "INSERT INTO audit(team_id,actor,action,detail,at) VALUES(?,?,?,?,?)",
      ).run(
        id,
        "platform-operator",
        "SUBSCRIPTION",
        `${status}, ${days} 天, ${seats} 名额, ${effectivePlan}`,
        new Date().toISOString(),
      );
      db.exec("COMMIT");
      console.log("订阅已更新；客户端将在刷新后生效。");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
} finally {
  db.close();
}
