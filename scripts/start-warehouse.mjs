import http from "node:http";
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const address = "http://127.0.0.1:8788/";
const dataDir = path.join(root, ".data", "warehouse-preview");
const logPath = path.join(dataDir, "launcher.log");

function health() {
  return new Promise((resolve) => {
    // Direct loopback connection; do not use browser or system proxy settings.
    const req = http.get(`${address}api/health`, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (part) => {
        body += part;
      });
      res.on("end", () => {
        try {
          const result = JSON.parse(body);
          resolve(
            res.statusCode === 200 && result.ok && result.mode === "saas",
          );
        } catch {
          resolve(false);
        }
      });
      res.on("error", () => resolve(false));
    });
    req.setTimeout(1500, () => req.destroy());
    req.on("error", () => resolve(false));
  });
}

async function main() {
  if (!(await health())) {
    if (!existsSync(path.join(root, "dist", "index.html")))
      throw new Error("网页文件尚未生成，请先在项目中执行 npm run build。");
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const log = openSync(logPath, "a", 0o600);
    const env = {
      ...process.env,
      SAAS_MODE: "1",
      DATA_DIR: dataDir,
      HOST: "127.0.0.1",
      PORT: "8788",
    };
    // This launcher always serves the local demo over HTTP.
    for (const key of ["PUBLIC_ORIGIN", "TLS_CERT", "TLS_KEY", "TEAM_TOKEN"])
      delete env[key];
    // Demo-only operator token for the local console; override with env for
    // anything reachable beyond this Mac.
    env.OPERATOR_TOKEN =
      process.env.OPERATOR_TOKEN || "CryoKeep-Operator-2026";
    const child = spawn(
      process.execPath,
      [path.join(root, "server", "index.mjs")],
      {
        cwd: root,
        env,
        detached: true,
        stdio: ["ignore", log, log],
      },
    );
    closeSync(log);
    let failed = false;
    child.on("error", () => {
      failed = true;
    });
    child.on("exit", () => {
      failed = true;
    });
    child.unref();
    let ready = false;
    for (let i = 0; i < 30; i++) {
      if (await health()) {
        ready = true;
        break;
      }
      if (failed) break;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    if (!ready) throw new Error(`网站未能启动，请查看日志：${logPath}`);
  }
  console.log(`仓库服务已就绪：${address}`);
  if (!process.argv.includes("--no-open")) {
    await new Promise((resolve, reject) => {
      const browser = spawn("/usr/bin/open", [address], { stdio: "ignore" });
      browser.on("error", reject);
      browser.on("exit", (code) =>
        code === 0
          ? resolve()
          : reject(new Error("无法打开默认浏览器，请复制上方地址。")),
      );
    });
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
