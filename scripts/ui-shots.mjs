#!/usr/bin/env node
/**
 * Screenshot the main screens of the web console and the entry app.
 *
 * Usage:
 *   node scripts/ui-shots.mjs [--out DIR] [--base URL] [--only name,name]
 *
 * Pages: landing, auth, picker, overview, inventory, warehouse, members,
 *        subscription, audit, record, mobile-landing, mobile-overview,
 *        mobile-record, mobile-boxes, mobile-stats, mobile-settings
 *
 * Requires a running server with known credentials:
 *   QA_EMAIL / QA_PASSWORD (defaults match .data/qa seeded demo)
 *
 * Uses the playwright-core copy of the local DSH install plus the chromium
 * build in ~/Library/Caches/ms-playwright, so no project dependency is added.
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
if (!EXECUTABLE) {
  console.error("no chromium build found under ~/Library/Caches/ms-playwright");
  process.exit(1);
}

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
};
const BASE = option("base", process.env.BASE_URL || "http://127.0.0.1:8790");
const OUT = path.resolve(option("out", process.env.OUT_DIR || "artifacts/ui"));
const EMAIL = process.env.QA_EMAIL || "warehouse@cryokeep.example";
const PASSWORD = process.env.QA_PASSWORD || "CryoKeep-QA-2026";
const only = option("only", "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const wanted = (name) => !only.length || only.includes(name);
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: EXECUTABLE,
  headless: true,
  args: ["--force-color-profile=srgb", "--hide-scrollbars"],
});

async function shot(page, name) {
  await page.waitForTimeout(400);
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file });
  console.log("shot", name, "->", file);
}

const NAV = {
  overview: /概览|工作台/,
  inventory: /样本库存/,
  warehouse: /项目仓库/,
  members: /团队成员/,
  subscription: /订阅|套餐/,
  audit: /操作记录/,
};

async function login(page) {
  const email = page.locator('input[type="email"], input[name="email"]').first();
  await email.waitFor({ timeout: 15000 });
  await email.fill(EMAIL);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page
    .getByRole("button", { name: /^(登录|登 录)/ })
    .last()
    .click();
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(700);
  if (await page.locator(".p-team").count()) {
    await page.locator(".p-team").first().click();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(900);
  }
}

async function goTo(page, name) {
  if (!wanted(name)) return false;
  const nav = page.locator(".p-sidebar nav button");
  const total = await nav.count();
  for (let index = 0; index < total; index++) {
    const text = (await nav.nth(index).innerText()).trim();
    if (NAV[name].test(text)) {
      await nav.nth(index).click();
      await page.waitForTimeout(900);
      await shot(page, `desktop-${name}`);
      return true;
    }
  }
  // mobile: navigation may be behind a menu button
  const menu = page.getByRole("button", { name: /菜单|导航/ });
  if (await menu.count()) {
    await menu.first().click();
    await page.waitForTimeout(400);
    return goTo(page, name);
  }
  console.warn("nav not found:", name);
  return false;
}

async function enterRecord(page) {
  const entry = page
    .getByRole("button", { name: /开始录入|扫码录入|进入录入/ })
    .last();
  if (!(await entry.count())) {
    console.warn("record entry not found");
    return;
  }
  await entry.click();
  await page.waitForTimeout(1400);
}

async function desktop() {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: "zh-CN",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error("pageerror:", error.message));
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  if (wanted("landing")) await shot(page, "desktop-landing");
  if (wanted("auth")) {
    await page
      .getByRole("button", { name: /注册|没有账户/ })
      .first()
      .click()
      .catch(() => {});
    await page.waitForTimeout(300);
    await shot(page, "desktop-register");
    await page
      .getByRole("button", { name: /已有账户|登录/ })
      .first()
      .click()
      .catch(() => {});
    await page.waitForTimeout(300);
  }
  if (!(await page.locator('input[type="email"], input[name="email"]').count())) {
    console.error("login form missing; aborting authenticated shots");
    await context.close();
    return;
  }
  await login(page);
  if (await page.getByRole("heading", { name: /选择团队/ }).count()) {
    if (wanted("picker")) await shot(page, "desktop-team-picker");
    await page.locator(".p-team").first().click();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(900);
  }
  await page.waitForSelector(".p-sidebar, .p-workspace", { timeout: 15000 }).catch(() => {});
  if (wanted("overview")) await shot(page, "desktop-overview");
  for (const name of ["inventory", "warehouse", "members", "subscription", "audit"]) {
    await goTo(page, name);
  }
  if (wanted("record")) {
    await goTo(page, "overview");
    await enterRecord(page);
    await shot(page, "desktop-record");
    const newBox = page.getByRole("button", { name: /新建样本盒|新建第一盒/ }).first();
    if (await newBox.count()) {
      await newBox.click().catch(() => {});
      await page.waitForTimeout(600);
      await shot(page, "desktop-record-new-box");
    }
  }
  await context.close();
}

async function mobile() {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: "zh-CN",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error("pageerror:", error.message));
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  if (wanted("mobile-landing")) await shot(page, "mobile-landing");
  await login(page);
  if (wanted("mobile-overview")) await shot(page, "mobile-overview");
  if (wanted("mobile-record") || wanted("mobile-boxes") || wanted("mobile-stats") || wanted("mobile-settings")) {
    await enterRecord(page);
    if (wanted("mobile-record")) await shot(page, "mobile-record");
    const tabs = [
      [/样本盒|盒子|已录/, "mobile-boxes"],
      [/统计/, "mobile-stats"],
      [/设置/, "mobile-settings"],
    ];
    for (const [pattern, name] of tabs) {
      if (!wanted(name)) continue;
      const button = page.getByRole("button", { name: pattern }).last();
      if (await button.count()) {
        await button.click().catch(() => {});
        await page.waitForTimeout(800);
        await shot(page, name);
      }
    }
  }
  await context.close();
}

try {
  await desktop();
  await mobile();
} finally {
  await browser.close();
}
console.log("done:", OUT);
