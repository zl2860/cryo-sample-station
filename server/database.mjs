import { DatabaseSync } from "node:sqlite";
import { emptyState, applyOperation, DomainError } from "../shared/model.mjs";
export function createDatabase(filename) {
  const db = new DatabaseSync(filename);
  db.exec(
    "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK (id=1), body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY, body TEXT NOT NULL, received_at TEXT NOT NULL);",
  );
  db.prepare("INSERT OR IGNORE INTO snapshot (id,body) VALUES (1,?)").run(
    JSON.stringify(emptyState()),
  );
  const read = () =>
    JSON.parse(db.prepare("SELECT body FROM snapshot WHERE id=1").get().body);
  return {
    read,
    history: () =>
      db
        .prepare(
          "SELECT body,received_at FROM operations ORDER BY rowid DESC LIMIT 100",
        )
        .all()
        .map((row) => ({
          ...JSON.parse(row.body),
          receivedAt: row.received_at,
        })),
    close: () => db.close(),
    apply(op) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const existing = db
          .prepare("SELECT body FROM operations WHERE id=?")
          .get(op?.id ?? "");
        if (existing) {
          if (existing.body !== JSON.stringify(op))
            throw new DomainError("操作标识冲突", "CONFLICT");
          db.exec("COMMIT");
          return { state: read(), replayed: true };
        }
        const state = applyOperation(read(), op);
        db.prepare("UPDATE snapshot SET body=? WHERE id=1").run(
          JSON.stringify(state),
        );
        db.prepare("INSERT INTO operations VALUES (?,?,?)").run(
          op.id,
          JSON.stringify(op),
          new Date().toISOString(),
        );
        db.exec("COMMIT");
        return { state, replayed: false };
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
