import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
if (process.platform !== "darwin") {
  console.error("当前内置文字识别需要 macOS 服务端。条码与手动录入仍可使用。");
  process.exit(1);
}
mkdirSync(".data/swift-cache", { recursive: true });
const result = spawnSync(
  "swiftc",
  [
    "-O",
    "-module-cache-path",
    ".data/swift-cache",
    "server/vision-ocr.swift",
    "-o",
    ".data/vision-ocr",
  ],
  { stdio: "inherit" },
);
if (result.status !== 0) process.exit(result.status ?? 1);
console.log("本机文字识别已就绪。照片仅在识别时使用，不落盘，不发送第三方。");
