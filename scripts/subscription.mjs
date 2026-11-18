import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import path from "node:path";
const filename = path.join(process.env.DATA_DIR || ".data", "platform.sqlite");
if (!existsSync(filename))
  throw new Error("找不到团队数据库；先启动团队服务并创建团队。");
const db = new DatabaseSync(filename);
try {
  const [id, status, daysInput, seatsInput] = process.argv.slice(2);
  if (!id) {
    console.table(
      db
        .prepare("SELECT id,name,status,expires,seats FROM teams")
        .all()
        .map((t) => ({ ...t, expires: new Date(t.expires).toISOString() })),
    );
  } else {
    const days = Number(daysInput),
      seats = Number(seatsInput);
    if (
      !["active", "trial", "suspended"].includes(status) ||
      !Number.isInteger(days) ||
      days < 1 ||
      days > 3660 ||
      !Number.isInteger(seats) ||
      seats < 1 ||
      seats > 10000
    )
      throw new Error(
        "用法：npm run subscription -- 团队ID active|trial|suspended 天数 成员名额",
      );
    db.exec("BEGIN IMMEDIATE");
    try {
      if (!db.prepare("SELECT id FROM teams WHERE id=?").get(id))
        throw new Error("团队不存在");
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
      db.prepare("UPDATE teams SET status=?,expires=?,seats=? WHERE id=?").run(
        status,
        Date.now() + days * 86400000,
        seats,
        id,
      );
      db.prepare(
        "INSERT INTO audit(team_id,actor,action,detail,at) VALUES(?,?,?,?,?)",
      ).run(
        id,
        "platform-operator",
        "SUBSCRIPTION",
        `${status}, ${days} 天, ${seats} 个名额`,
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
