import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
const source = path.resolve(process.env.DATA_DIR || ".data");
const destination = path.resolve(process.argv[2] || "");
if (!process.argv[2] || source === destination)
  throw new Error("用法：npm run backup -- /独立备份目录/本次备份");
mkdirSync(destination, { recursive: true, mode: 0o700 });
const files = readdirSync(source).filter((f) => f.endsWith(".sqlite"));
if (!files.length) throw new Error("数据目录没有数据库");
for (const file of files) {
  const db = new DatabaseSync(path.join(source, file));
  try {
    db.prepare("VACUUM INTO ?").run(path.join(destination, file));
  } finally {
    db.close();
  }
}
writeFileSync(
  path.join(destination, "manifest.json"),
  JSON.stringify(
    {
      createdAt: new Date().toISOString(),
      files,
      note: "每个数据库为一致快照；全团队同一时刻备份请先停止写入。",
    },
    null,
    2,
  ),
  { mode: 0o600 },
);
console.log(
  `已备份 ${files.length} 个数据库至 ${destination}。请将备份另存至受控的异机存储。`,
);
