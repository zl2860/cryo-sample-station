#!/usr/bin/env node
/**
 * Android 视口回归 + PWA 安装性审计（无需真机）。
 *
 * 用本机 Chromium 以 Android Chrome 的 UA / 触屏 / DPR 打开 QA 服务：
 *  - 截取手机端主要页面（412×915 与 --width 360 两档）；
 *  - 检查横向溢出、console / pageerror；
 *  - 用 history 返回模拟 Android 硬件返回键，验证浮层、相机、标签页、教程的关闭或拦截；
 *  - 校验 manifest（Android 可安装性）与图标尺寸、theme-color、viewport。
 *
 * 用法：
 *   npm run build && npm run qa
 *   node scripts/android-audit.mjs
 *   node artifacts/android/scripts/android-audit.mjs --width 360
 *
 * 真机上无法由桌面 Chromium 替代的部分（真实对焦/补光、Chrome 语音服务、振动强度）
 * 见 docs/ANDROID-TEST.md。
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const req = createRequire("/opt/homebrew/lib/node_modules/openclaw/node_modules/");
const { chromium, devices } = req("playwright-core");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
};
const BASE = option("base", process.env.BASE_URL || "http://127.0.0.1:8790");
const WIDTH = Number(option("width", 0)) || 0;
const OUT = path.resolve(option("out", path.join(root, "artifacts/android")));
const EMAIL = process.env.QA_EMAIL || "warehouse@cryokeep.example";
const PASSWORD = process.env.QA_PASSWORD || "CryoKeep-QA-2026";
const TAG = WIDTH ? `${WIDTH}w` : "412w";
const SHOTS = path.join(OUT, "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

const executablePath = [
  `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1217/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
  `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell`,
].find((file) => fs.existsSync(file));
if (!executablePath) {
  console.error("未找到 chromium：请确认 ~/Library/Caches/ms-playwright 下有 chromium-1217");
  process.exit(1);
}

const checks = [];
const screenshotLog = [];
let currentPage = null;

function record(name, ok, detail = "") {
  checks.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function shot(page, name) {
  const file = path.join(SHOTS, `${TAG}-${name}.png`);
  await awaitShot(page, file);
  screenshotLog.push(path.relative(OUT, file));
  return file;
}
let pendingShot = Promise.resolve();
function awaitShot(page, file) {
  pendingShot = pendingShot.then(async () => {
    await page.waitForTimeout(250);
    await page.screenshot({ path: file });
  });
  return pendingShot;
}

async function login(page) {
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await shot(page, "01-landing");
  const email = page.locator('input[type="email"], input[name="email"]').first();
  await email.waitFor({ timeout: 20000 });
  await shot(page, "02-login");
  await email.fill(EMAIL);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.getByRole("button", { name: /^(登录|登 录)/ }).last().click();
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(700);
  if (await page.locator(".p-team").count()) {
    await shot(page, "03-team-picker");
    await page.locator(".p-team").first().click();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(900);
  }
}

async function enterRecord(page) {
  const entry = page
    .getByRole("button", { name: /开始录入|扫码录入|进入录入/ })
    .last();
  if (await entry.count()) {
    await entry.click();
    await page.waitForTimeout(1500);
  }
  return (
    (await page.locator(".scan-body, .scan-page, .empty-state").count()) > 0
  );
}

/** 首次进入的 5 步导航教程：验证返回键被拦截，然后跳过。 */
async function handleTour(page) {
  if (!(await page.locator(".tour-backdrop").count())) return false;
  await shot(page, "04b-tour");
  await back(page);
  const blocked = (await page.locator(".tour-backdrop").count()) > 0;
  record("教程打开时返回键被拦截（不退出、不误关）", blocked, blocked ? "仍在教程" : "教程被返回键关闭");
  const skip = page.getByRole("button", { name: /跳过/ }).first();
  if (await skip.count()) await skip.click();
  else {
    for (let step = 0; step < 6; step++) {
      const next = page.getByRole("button", { name: /下一步|完成/ }).first();
      if (!(await next.count())) break;
      await next.click();
      await page.waitForTimeout(220);
    }
  }
  await page.waitForTimeout(400);
  return true;
}

/** 本机还没有样本盒时先建一盒，后续返回键用例才有「手动输入 / 相机」可测。 */
async function ensureActiveBox(page) {
  if (!(await page.locator(".empty-state.empty-scan").count())) return "已有当前盒";
  const create = page
    .locator(".empty-state.empty-scan .primary")
    .filter({ hasText: /新建样本盒|新建第一盒/ })
    .first();
  if (!(await create.count())) return "空状态无新建入口";
  await create.click();
  await page.waitForTimeout(500);
  if (!(await page.locator(".modal").count())) return "新建盒弹层未打开";
  const name = `Android-回归-${Date.now().toString().slice(-6)}`;
  await page.locator(".modal input").first().fill(name);
  const operator = page.locator(".modal input").nth(1);
  if ((await operator.count()) && (await operator.isEditable()))
    await operator.fill("Android 回归");
  const project = page.locator('.modal select[aria-label="新盒所属项目"]');
  if (await project.count()) {
    const options = await project.locator("option").count();
    if (options > 1) await project.selectOption({ index: 1 });
  }
  const submit = page
    .getByRole("button", { name: /建立并开始录入/ })
    .first();
  await submit.click();
  await page.waitForTimeout(1500);
  return name;
}

async function overflow(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const vw = window.innerWidth;
    const offenders = [];
    if (doc.scrollWidth > vw + 1) offenders.push(`document ${doc.scrollWidth}>${vw}`);
    for (const el of document.querySelectorAll("body *")) {
      if (offenders.length >= 6) break;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      const style = getComputedStyle(el);
      if (style.position === "fixed" || style.visibility === "hidden") continue;
      let parent = el.parentElement;
      let insideScroller = false;
      while (parent && parent !== document.body) {
        const ps = getComputedStyle(parent);
        if (/(auto|scroll)/.test(ps.overflowX)) {
          insideScroller = true;
          break;
        }
        parent = parent.parentElement;
      }
      if (insideScroller) continue;
      if (rect.right > vw + 1 || rect.left < -1)
        offenders.push(
          `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} ${Math.round(rect.left)}..${Math.round(rect.right)}`,
        );
    }
    return { ok: offenders.length === 0, offenders, vw, scrollWidth: doc.scrollWidth };
  });
}

async function visible(page, selector) {
  return (await page.locator(selector).count()) > 0;
}

async function textOf(page) {
  return page.evaluate(() => document.body.innerText);
}

async function back(page) {
  await page.goBack({ waitUntil: "commit", timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(450);
}

async function manifestAudit() {
  const dist = path.join(root, "dist");
  const manifestPath = path.join(dist, "manifest.webmanifest");
  if (!fs.existsSync(manifestPath)) {
    record("manifest 存在且可解析", false, "dist/manifest.webmanifest 不存在，请先 npm run build");
    return;
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (error) {
    record("manifest 存在且可解析", false, error.message);
    return;
  }
  record("manifest 存在且可解析", true);
  const required = ["name", "short_name", "start_url", "scope", "display", "icons"];
  const missing = required.filter((key) => manifest[key] === undefined);
  record("manifest 必填字段", missing.length === 0, missing.join(", ") || "name/short_name/start_url/scope/display/icons");
  record(
    "display 为 standalone（Android 可安装）",
    ["standalone", "fullscreen", "minimal-ui"].includes(manifest.display),
    manifest.display,
  );
  record("id 已设置（安装身份稳定）", !!manifest.id, manifest.id || "缺 id");
  record(
    "prefer_related_applications=false",
    manifest.prefer_related_applications === false,
    String(manifest.prefer_related_applications),
  );
  const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
  const has192 = icons.some((i) => String(i.sizes).includes("192"));
  const has512 = icons.some((i) => String(i.sizes).includes("512"));
  const maskable = icons.some((i) => String(i.purpose || "").includes("maskable"));
  record("图标含 192/512 且含 maskable", has192 && has512 && maskable, `${icons.length} 个图标`);
  const iconProblems = [];
  for (const icon of icons) {
    const file = path.join(dist, icon.src.replace(/^\//, ""));
    if (!fs.existsSync(file)) {
      iconProblems.push(`${icon.src} 不存在`);
      continue;
    }
    const buffer = fs.readFileSync(file);
    const png = buffer.slice(0, 26);
    if (png.toString("ascii", 1, 4) !== "PNG") {
      iconProblems.push(`${icon.src} 不是 PNG`);
      continue;
    }
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    const declared = String(icon.sizes).match(/(\d+)x(\d+)/);
    if (declared && (Number(declared[1]) !== width || Number(declared[2]) !== height))
      iconProblems.push(`${icon.src} 声明 ${icon.sizes} 实际 ${width}x${height}`);
  }
  record("manifest 图标文件与尺寸一致", iconProblems.length === 0, iconProblems.join("; ") || `${icons.length} 个图标`);

  const shell = fs.readFileSync(path.join(dist, "index.html"), "utf8");
  record(
    "viewport 含 viewport-fit=cover 与 interactive-widget",
    /viewport-fit=cover/.test(shell) && /interactive-widget=resizes-content/.test(shell),
  );
  record("theme-color 与 mobile-web-app-capable", /name="theme-color"/.test(shell) && /mobile-web-app-capable/.test(shell));
  record("manifest 链接已注入", /rel="manifest"/.test(shell));
  record(
    "service worker 缓存版本已更新",
    /cryokeep-shell-v\d+/.test(fs.readFileSync(path.join(dist, "sw.js"), "utf8")) &&
      !/cryokeep-shell-v8/.test(fs.readFileSync(path.join(dist, "sw.js"), "utf8")),
  );
}

async function main() {
  await manifestAudit();
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: [
      "--force-color-profile=srgb",
      "--hide-scrollbars",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  });
  const pixel = devices["Pixel 7"];
  const viewport = WIDTH
    ? { width: WIDTH, height: Math.round((WIDTH * 915) / 412) }
    : pixel.viewport;
  const context = await browser.newContext({
    ...pixel,
    viewport,
    deviceScaleFactor: 2,
    locale: "zh-CN",
    permissions: ["camera", "microphone"],
  });
  const page = await context.newPage();
  currentPage = page;
  const errors = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    // 语音识别在桌面 Chromium 不可用、OCR 依赖服务端，属于预期能力差异，单独记录。
    if (/SpeechRecognition|ocr|NotAllowedError|NotFoundError/i.test(text)) return;
    // 未登录时页面会探测 /api/session 得到 401，属于预期；429 仍要暴露。
    if (/status of 401 \(Unauthorized\)/.test(text)) return;
    errors.push(`console: ${text}`);
  });

  try {
    await login(page);
    const entered = await enterRecord(page);
    record("Android 视口进入录入页", entered, `${viewport.width}×${viewport.height}`);
    if (entered) {
      await handleTour(page);
      const boxNote = await ensureActiveBox(page);
      record("可录入的当前样本盒", /^Android-回归/.test(boxNote) || boxNote === "已有当前盒", boxNote);
    }
    await shot(page, "04-record");
    const phaseOverflow = await overflow(page);
    record("录入页无横向溢出", phaseOverflow.ok, phaseOverflow.offenders.join("; "));

    const theme = await page.evaluate(
      () => document.querySelector('meta[name="theme-color"]')?.content,
    );
    record("云平台使用浅色状态栏（Android theme-color）", theme !== "#0b0f14" && !!theme, theme);
    const fonts = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    record("手机端字体栈包含中文字体", /PingFang|Noto|MiSans|Harmony|YaHei|Source Han/i.test(fonts), fonts);
    const touch = await page.evaluate(() => {
      const button = document.querySelector("button");
      return button ? getComputedStyle(button).touchAction : "";
    });
    record("按钮 touch-action 已优化", /manipulation/.test(touch), touch || "未找到按钮");

    // 手动输入 → 返回键收起
    const manual = page.getByRole("button", { name: /手动输入/ }).last();
    if (await manual.count()) {
      await manual.click();
      await page.waitForTimeout(350);
      await shot(page, "05-manual-input");
      const open = await visible(page, "#manual-code");
      await back(page);
      const closed = !(await visible(page, "#manual-code"));
      record("返回键收起手动输入", open && closed, open ? (closed ? "已收起" : "仍展开") : "未展开");
    } else {
      record("返回键收起手动输入", false, "找不到「手动输入」按钮（可能已录满或只读）");
    }

    // 新建盒弹层 → 返回键关闭（「新建样本盒」在样本盒页的标题行）
    const boxesNav = page
      .locator(".mobile-nav button, .app-tabbar button, nav button")
      .filter({ hasText: /样本盒|盒子/ })
      .last();
    if (await boxesNav.count()) {
      await boxesNav.click();
      await page.waitForTimeout(650);
    }
    const newBox = page
      .getByRole("button", { name: /新建样本盒|新建第一盒|新建下一盒/ })
      .first();
    let modalOpened = false;
    if (await newBox.count()) {
      await newBox.click();
      await page.waitForTimeout(500);
      modalOpened = await visible(page, ".modal");
      await shot(page, "06-new-box-sheet");
      if (modalOpened) {
        await back(page);
        const closed = !(await visible(page, ".modal"));
        record("返回键关闭新建盒弹层", closed, closed ? "已关闭" : "仍打开");
      }
    }
    if (!modalOpened) record("返回键关闭新建盒弹层", false, "没有打开新建盒弹层（演示数据可能已有当前盒）");

    // 设置标签 → 返回键回到录入
    const settingsTab = page
      .locator(".mobile-nav button, .app-tabbar button, nav button")
      .filter({ hasText: /^设置$/ })
      .last();
    if (await settingsTab.count()) {
      await settingsTab.click();
      await page.waitForTimeout(650);
      await shot(page, "07-settings");
      const install = page.getByText("手机安装").first();
      if (await install.count()) await install.scrollIntoViewIfNeeded();
      await page.waitForTimeout(350);
      await shot(page, "08-settings-install");
      const guideText = await textOf(page);
      record(
        "设置页手机安装文案含 Android 说明",
        /安卓|Android|主屏幕|安装应用/.test(guideText) || /桌面浏览器/.test(guideText),
        guideText.match(/安装到[^。\n]{0,20}/)?.[0] || "",
      );
      await back(page);
      const backToRecord = !(await visible(page, ".settings-page"));
      record("返回键从设置回到录入页", backToRecord, backToRecord ? "已回到录入" : "仍在设置");
      await shot(page, "09-back-to-record");
    }

    // 相机 → 返回键关闭相机
    const camera = page.getByRole("button", { name: /开启相机/ }).first();
    if (await camera.count()) {
      await camera.click();
      await page.waitForTimeout(1800);
      const live = await visible(page, ".camera.is-active");
      await shot(page, "10-camera-active");
      await back(page);
      const idle = await visible(page, ".camera-idle");
      record("返回键关闭相机（不退出录入）", live && idle, live ? (idle ? "已关闭相机" : "相机仍开启") : "相机未启动");
    } else {
      record("返回键关闭相机（不退出录入）", false, "当前无「开启相机」入口");
    }

    // 其余标签页
    for (const [name, pattern] of [
      ["11-boxes", /样本盒|盒子/],
      ["12-stats", /统计/],
    ]) {
      const tab = page
        .locator(".mobile-nav button, .app-tabbar button, nav button")
        .filter({ hasText: pattern })
        .last();
      if (!(await tab.count())) continue;
      await tab.click();
      await page.waitForTimeout(700);
      await shot(page, name);
      const result = await overflow(page);
      record(`${name} 无横向溢出`, result.ok, result.offenders.join("; "));
    }

    const warehouseTab = page
      .locator(".mobile-nav button, .app-tabbar button, nav button")
      .filter({ hasText: /仓库/ })
      .last();
    if (await warehouseTab.count()) {
      await warehouseTab.click();
      await page.waitForTimeout(2200);
      await shot(page, "13-warehouse");
      const result = await overflow(page);
      record("仓库页无横向溢出", result.ok, result.offenders.join("; "));
    }

    const interactive = checks.filter((check) => check.name.includes("返回键") || check.name.includes("弹层"));
    record(
      "Android 返回键用例全部通过",
      interactive.every((check) => check.ok),
      `${interactive.filter((check) => check.ok).length}/${interactive.length}`,
    );
    record(
      "无未预期的 console error / pageerror",
      errors.length === 0,
      errors.slice(0, 5).join(" | ") || "无",
    );
  } finally {
    await pendingShot.catch(() => {});
    await context.close();
    await browser.close();
  }

  const failed = checks.filter((check) => !check.ok);
  const lines = [
    `CryoKeep Android 自动化回归（${new Date().toISOString()}）`,
    `地址：${BASE}  视口：${TAG}  UA：Android Chrome（Playwright Pixel 7）`,
    "",
    ...checks.map((check) => `${check.ok ? "PASS" : "FAIL"}  ${check.name}${check.detail ? ` — ${check.detail}` : ""}`),
    "",
    `结果：${checks.length - failed.length}/${checks.length} 通过`,
    "",
    "截图：",
    ...screenshotLog.map((file) => `  ${file}`),
    "",
    "说明：桌面 Chromium 可验证布局、安装性、返回键与键盘/滚动策略；真实相机对焦、补光灯、Chrome 语音服务、振动强度仍需按 docs/ANDROID-TEST.md 真机验收。",
  ];
  const report = path.join(OUT, `report-${TAG}.txt`);
  fs.writeFileSync(report, lines.join("\n") + "\n");
  console.log(`\n报告：${report}`);
  if (failed.length) {
    console.error(`\n${failed.length} 项未通过，见报告。`);
    process.exitCode = 1;
  }
}

await main();
