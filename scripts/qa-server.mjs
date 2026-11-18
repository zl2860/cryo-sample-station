#!/usr/bin/env node
/**
 * Local QA environment for UI work.
 *
 * Copies the warehouse demo database into .data/qa (once), resets the demo
 * password, then serves it on http://127.0.0.1:8790 from the production
 * build in dist/ (run `npm run build` first).
 *
 *   npm run qa              # seed if needed, then serve
 *   npm run qa -- --reset   # re-seed from .data/warehouse-preview
 *
 * Credentials: warehouse@cryokeep.example / CryoKeep-QA-2026
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { scryptSync, randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, ".data", "warehouse-preview");
const target = path.join(root, ".data", "qa");
const PASSWORD = "CryoKeep-QA-2026";
const OPERATOR_TOKEN =
  process.env.OPERATOR_TOKEN || "CryoKeep-Operator-2026";

function passwordHash() {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(PASSWORD, salt, 64).toString("hex")}`;
}

function seed() {
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const files = readdirSync(source).filter((name) => name.endsWith(".sqlite"));
  if (!files.length) {
    console.error(`未找到演示数据：${source}`);
    process.exit(1);
  }
  for (const name of files) {
    execFileSync("sqlite3", [
      path.join(source, name),
      `.backup ${path.join(target, name).replace(/'/g, "''")}`,
    ]);
  }
  execFileSync("sqlite3", [
    path.join(target, "platform.sqlite"),
    `update users set password='${passwordHash()}';`,
  ]);
  console.log(`已从演示数据初始化：${target}`);
}

if (
  process.argv.includes("--reset") ||
  !existsSync(path.join(target, "platform.sqlite"))
)
  seed();

const port = process.env.PORT || "8790";
const env = {
  ...process.env,
  SAAS_MODE: "1",
  DATA_DIR: target,
  OPERATOR_TOKEN,
  HOST: "127.0.0.1",
  PORT: port,
};
for (const key of ["PUBLIC_ORIGIN", "TLS_CERT", "TLS_KEY", "TEAM_TOKEN"])
  delete env[key];

console.log(`QA 账号：warehouse@cryokeep.example / ${PASSWORD}`);
console.log(`运营后台：http://127.0.0.1:${port}/platform 令牌 ${OPERATOR_TOKEN}`);
console.log(`QA 服务：http://127.0.0.1:${port}`);

const server = spawn(process.execPath, [path.join(root, "server", "index.mjs")], {
  cwd: root,
  env,
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => server.kill(signal));
server.on("exit", (code) => process.exit(code ?? 0));
