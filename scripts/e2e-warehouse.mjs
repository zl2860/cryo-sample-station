#!/usr/bin/env node
/**
 * End-to-end check of the project-warehouse chain against a running server:
 *   new sample boxes -> container DIY (per-layer rows/cols/stacks) -> 3D preview
 *   -> ordered packing preview -> confirm -> 3D shows placed boxes -> move out.
 *
 * Usage: node scripts/e2e-warehouse.mjs [--base URL] [--out DIR]
 * Requires the QA server (npm run qa) and its demo account.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const req = createRequire("/opt/homebrew/lib/node_modules/openclaw/node_modules/");
const { chromium } = req("playwright-core");
const home = process.env.HOME;
const EXECUTABLE = [
  `${home}/Library/Caches/ms-playwright/chromium-1217/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
  `${home}/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell`,
].find((file) => fs.existsSync(file));

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
};
const BASE = option("base", "http://127.0.0.1:8790");
const OUT = path.resolve(option("out", "/tmp/e2e-warehouse"));
const EMAIL = process.env.QA_EMAIL || "warehouse@cryokeep.example";
const PASSWORD = process.env.QA_PASSWORD || "CryoKeep-QA-2026";
fs.mkdirSync(OUT, { recursive: true });

const errors = [];
const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
};

const browser = await chromium.launch({
  executablePath: EXECUTABLE,
  headless: true,
  args: ["--force-color-profile=srgb", "--hide-scrollbars", "--use-gl=angle", "--use-angle=swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
page.on("pageerror", (error) => errors.push(error.message));

const shot = async (name) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.log("shot", name);
};
const click = async (name, exact = false) => {
  const button = page.getByRole("button", { name, exact });
  await button.first().click();
  await page.waitForTimeout(700);
};

await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
await page.locator('input[type="email"], input[name="email"]').first().fill(EMAIL);
await page.locator('input[type="password"]').first().fill(PASSWORD);
await page.getByRole("button", { name: /^登录/ }).last().click();
await page.waitForLoadState("networkidle");
await page.waitForTimeout(800);
if (await page.locator(".p-team").count()) {
  await page.locator(".p-team").first().click();
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(900);
}
check("登录并进入团队", (await page.locator(".p-sidebar, .p-workspace").count()) > 0);

// 1. create three boxes inside the demo project through the entry app
await click(/开始录入/);
await page.waitForTimeout(1200);
// first-run navigation tour may cover the app; dismiss it for automation
if (await page.locator(".tour-backdrop").count()) {
  await page.locator(".tour-skip").click();
  await page.waitForTimeout(500);
}
const projectName = "长期样本队列 · 演示";
for (const [index, suffix] of ["A", "B", "C"].entries()) {
  if (index > 0) {
    await click(/换盒/);
    await page.waitForTimeout(900);
  }
  await click(/新建样本盒/);
  await page.waitForTimeout(400);
  const dialog = page.locator(".modal, [role='dialog'], .sheet").first();
  const nameInput = dialog.locator("input").first();
  await nameInput.fill(`E2E-${suffix}`);
  const project = dialog.locator('select[aria-label="新盒所属项目"]');
  await project.selectOption({ label: projectName });
  await click(/建立并开始录入/);
  await page.waitForTimeout(1200);
  // 返回录入页后重新打开“新建样本盒”，直到三盒建完
}
await shot("1-boxes-created");

// back to console
await click(/返回团队管理/);
await page.waitForTimeout(800);
await page.locator(".p-sidebar nav button", { hasText: "项目仓库" }).first().click();
await page.waitForTimeout(1200);
check("进入项目仓库", (await page.locator(".w-projectbar").count()) > 0);

// 2. DIY a container with three different layer layouts
await click(/添加容器/);
await page.waitForTimeout(1200);
const designer = page.locator(".w-sheet").first();
await designer.locator("input").first().fill("E2E-测试冰箱");
const dims = [
  [2, 3, 1],
  [3, 2, 2],
  [1, 4, 1],
];
for (let layer = 0; layer < dims.length; layer++) {
  for (const [index, key] of ["行", "列", "高"].entries()) {
    const input = designer.locator(`input[aria-label="第 ${layer + 1} 层${key}"]`);
    await input.fill(String(dims[layer][index]));
  }
}
await shot("2-container-designer");
const capacityText = await designer.innerText();
check(
  "容器容量按层计算正确",
  capacityText.includes("22"),
  `期望 2*3*1+3*2*2+1*4*1=22，页面显示：${capacityText}`,
);
await click(/^创建容器$/);
await page.waitForTimeout(1500);
check("容器创建成功", (await page.getByText("E2E-测试冰箱").count()) > 0);

// 3. open the new container, select the three boxes, preview and confirm
await page.getByText("E2E-测试冰箱", { exact: true }).first().click();
await page.waitForTimeout(1500);
await shot("3-container-view");
const packPanel = page.locator(".w-pack");
await packPanel.getByRole("button", { name: /全选当前列表/ }).click();
await page.waitForTimeout(500);
const selected = await packPanel.locator(".w-order-heading h3").innerText();
check("批量选择样本盒", /3/.test(selected), selected);
await packPanel.getByRole("button", { name: /生成安放预览/ }).click();
await page.waitForTimeout(1200);
await shot("4-packing-preview");
const planCount = await page.locator(".w-plan li").count();
check("生成逐盒安放清单", planCount >= 3, `清单 ${planCount} 行`);
const reason = page.locator(".w-plan input");
if (await reason.count()) await reason.fill("E2E 打包验证");
await page.getByRole("button", { name: /确认安放 \d+ 盒/ }).click();
await page.waitForTimeout(2000);
await shot("5-packed-3d");
const placedTitle = await page.locator(".w-boxes h2").innerText().catch(() => "");
check("安放后容器内样本盒计数", /3/.test(placedTitle), placedTitle);

// 4. 3D canvas exists and rendered a non-empty scene
const canvasBox = await page.locator(".w-view .w-canvas canvas").first().boundingBox().catch(() => null);
check("3D 画布已渲染", !!canvasBox && canvasBox.width > 200, JSON.stringify(canvasBox));
const controls = await page.locator(".w-3d-buttons button").allInnerTexts();
check(
  "3D 交互控件符合精简规范",
  ["放大", "缩小", "复位", "自动旋转"].every((label) =>
    controls.some((text) => text.includes(label)),
  ) &&
    !controls.some((text) => /左转|右转|正面|俯视/.test(text)),
  controls.join("/"),
);
const opacity = await page.locator('input[aria-label="线框透明度"]').count();
check("透明线框滑杆存在", opacity > 0);

// 5. move one box out and verify the count and history entry
await page.locator(".w-boxes tbody tr").first().click().catch(() => {});
await page.locator(".w-boxes button", { hasText: /定位并移出|移出/ }).first().click().catch(() => {});
await page.waitForTimeout(800);
const unpackReason = page.locator('input[aria-label="移出说明"], textarea[aria-label="移出说明"]');
if (await unpackReason.count()) {
  await unpackReason.fill("E2E 移出验证");
  await click(/^移出样本盒$/);
  await page.waitForTimeout(1800);
}
const placedAfter = await page.locator(".w-boxes h2").innerText().catch(() => "");
check("移出后容器内样本盒减少", !/·\s*3\b/.test(placedAfter), placedAfter);
await shot("6-after-unpack");

// 6. mobile viewport sanity check
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(800);
const overflow = await page.evaluate(
  () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
);
check("390×844 无横向溢出", overflow <= 0, `overflow=${overflow}`);
await shot("7-mobile-warehouse");

check("无页面 JS 报错", errors.length === 0, errors.join(" | "));

await browser.close();
const failed = checks.filter((item) => !item.ok);
fs.writeFileSync(path.join(OUT, "result.json"), JSON.stringify({ checks, errors }, null, 2));
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed, screenshots: ${OUT}`);
process.exit(failed.length ? 1 : 0);
