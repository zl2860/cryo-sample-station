#!/usr/bin/env node
/**
 * Start a temporary public HTTPS tunnel for phone testing.
 *
 *   npm run phone            # tunnel to the local demo on :8788
 *   PORT=8790 npm run phone  # tunnel to another local port
 *
 * Why: iPhone Safari only allows camera / microphone / PWA install on a
 * trusted HTTPS origin. This creates a random trycloudflare.com URL that
 * forwards to the local server. The URL changes every run and the tunnel has
 * no uptime guarantee; production must use a real domain (deploy/README.md).
 *
 * Requires `.data/tools/cloudflared` (or CLOUDFLARED_BIN) and a running server.
 */
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.PORT || 8788);
const target = `http://127.0.0.1:${port}`;
const dataDir = path.join(root, ".data");
const urlFile = path.join(dataDir, "phone-test-url.txt");
const qrFile = path.join(dataDir, "phone-test-qr.png");

const health = () =>
  new Promise((resolve) => {
    const req = http.get(`${target}/api/health`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.setTimeout(2000, () => req.destroy());
    req.on("error", () => resolve(false));
  });

const candidates = [
  process.env.CLOUDFLARED_BIN,
  path.join(dataDir, "tools", "cloudflared"),
  "cloudflared",
].filter(Boolean);
const binary = candidates.find(
  (file) => file === "cloudflared" || existsSync(file),
);
if (!binary) {
  console.error(
    "未找到 cloudflared。请把二进制放到 .data/tools/cloudflared，或设置 CLOUDFLARED_BIN。",
  );
  process.exit(1);
}
if (!(await health())) {
  console.error(`本地服务 ${target} 不可用。先启动演示服务（npm run qa 或双击打开项目仓库.command）。`);
  process.exit(1);
}

mkdirSync(dataDir, { recursive: true });
const tunnel = spawn(binary, ["tunnel", "--url", target, "--no-autoupdate"], {
  stdio: ["ignore", "pipe", "pipe"],
});

let announced = false;
let buffer = "";
const onData = (chunk) => {
  buffer += chunk.toString();
  const match = buffer.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
  if (match && !announced) {
    announced = true;
    const url = match[0];
    writeFileSync(urlFile, `${url}\n`);
    console.log(`\n手机访问地址（HTTPS，临时）：${url}\n`);
    console.log("iPhone Safari 打开后：分享 → 添加到主屏幕，即可像 App 一样全屏使用。");
    console.log("演示账号：demo@cryokeep.example / CryoKeep-Demo-2026\n");
    makeQr(url);
  }
};

function makeQr(url) {
  const candidates = [
    process.env.PYTHON,
    "/Users/zongchaoliu/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3",
    "python3",
  ].filter(Boolean);
  const script = `
import sys
try:
    import qrcode
except Exception:
    sys.exit(1)
img = qrcode.make(sys.argv[1])
img.save(sys.argv[2])
`;
  for (const python of candidates) {
    const result = spawnSync(python, ["-c", script, url, qrFile], {
      stdio: "ignore",
    });
    if (result.status === 0 && existsSync(qrFile)) {
      console.log(`二维码已保存：${qrFile}`);
      return;
    }
  }
  console.log("（未找到 qrcode 模块，跳过二维码；直接输入上面的地址即可。）");
}

tunnel.stdout.on("data", onData);
tunnel.stderr.on("data", onData);
tunnel.on("exit", (code) => {
  if (!announced)
    console.error(
      "隧道启动失败。检查网络或改用正式 HTTPS 域名（deploy/README.md）。",
    );
  process.exit(code ?? 0);
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    tunnel.kill(signal);
    setTimeout(() => process.exit(0), 500);
  });
