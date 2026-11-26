import { useEffect, useState } from "react";

/**
 * 手机端平台层：识别 Android / iPhone / 桌面，判断是否以独立 App 方式运行，
 * 并把「安装到主屏幕」与状态栏主题色封装成 React 可用的最小接口。
 *
 * 设计约束（docs/ANDROID-TEST.md / docs/IOS-SWIFTUI-ADAPTATION.md）：
 * - 不改业务逻辑，只做能力探测与展示；
 * - Android 与 iPhone 走同一套界面，差异只在文案、安装方式和少数媒体能力；
 * - 所有探测都要能在桌面浏览器里安全降级，不能抛错。
 */

const UA = () => (typeof navigator === "undefined" ? "" : navigator.userAgent || "");

/** 纯函数：便于测试的 UA / 平台判断。 */
export function detectPlatform({
  userAgent = UA(),
  platform = typeof navigator === "undefined" ? "" : navigator.platform || "",
  maxTouchPoints = typeof navigator === "undefined" ? 0 : navigator.maxTouchPoints || 0,
} = {}) {
  const ua = String(userAgent);
  const ipad =
    /iPad/.test(ua) || (platform === "MacIntel" && maxTouchPoints > 1);
  const ios = ipad || /iPhone|iPod/.test(ua);
  const android = /Android/i.test(ua);
  const mobile = ios || android || /Mobile/.test(ua);
  const chromeAndroid = android && /Chrome\//.test(ua) && !/Edg\//.test(ua);
  const samsung = android && /SamsungBrowser\//.test(ua);
  return { ios, ipad, android, mobile, chromeAndroid, samsung };
}

export const platform = detectPlatform();

export function isIOS() {
  return platform.ios;
}
export function isAndroid() {
  return platform.android;
}
export function isMobile() {
  return platform.mobile;
}

/** 当前是否已作为安装后的 App（PWA / 主屏幕快捷方式）运行。 */
export function displayMode() {
  if (typeof window === "undefined") return "browser";
  const modes = ["standalone", "fullscreen", "minimal-ui"];
  for (const mode of modes) {
    try {
      if (window.matchMedia?.(`(display-mode: ${mode})`)?.matches) return mode;
    } catch {}
  }
  if (platform.ios && typeof navigator !== "undefined" && navigator.standalone)
    return "standalone";
  return "browser";
}

export function isStandalone() {
  return displayMode() !== "browser";
}

/** 手机安装说明：返回标题与分步文案，Android / iPhone / 桌面各一套。 */
export function installGuide(installed = isStandalone()) {
  if (installed)
    return {
      title: "已安装为手机应用",
      steps: ["从桌面图标打开即为全屏 App，可离线打开并继续录入。"],
      hint: "重新打开时直接进入录入页；数据仍保存在本机。",
    };
  if (platform.ios)
    return {
      title: "安装到 iPhone 主屏幕",
      steps: [
        "用 Safari 打开本页并登录团队。",
        "点底部「分享」按钮，选「添加到主屏幕」。",
        "之后从桌面「冻存助手」图标打开，即全屏运行。",
      ],
      hint: "iPhone 的相机、麦克风与主屏幕安装只支持 Safari + HTTPS 地址。",
    };
  if (platform.android)
    return {
      title: "安装到安卓主屏幕",
      steps: [
        "用 Chrome 打开本页并登录团队。",
        "点右上角「⋮」菜单，选「安装应用」或「添加到主屏幕」。",
        "桌面出现「冻存助手」图标后，点开即全屏运行。",
      ],
      hint: "若菜单没有安装项，请确认地址是 HTTPS 且使用 Chrome 打开；装好后可离线打开。",
    };
  return {
    title: "手机安装",
    steps: [
      "在手机浏览器打开团队 HTTPS 地址。",
      "通过浏览器菜单「安装应用」或「添加到主屏幕」。",
    ],
    hint: "实时摄像头、麦克风与安装都需要 HTTPS 地址。",
  };
}

// ---------------------------------------------------------------------------
// 安装提示（Android Chrome 支持 beforeinstallprompt；iPhone 只能用说明）
// ---------------------------------------------------------------------------
let deferredPrompt = null;
let appInstalled = false;
const installListeners = new Set();

function emitInstall() {
  for (const listener of installListeners) {
    try {
      listener(installSnapshot());
    } catch {}
  }
}

function installSnapshot() {
  return {
    canPrompt: !!deferredPrompt,
    installed: appInstalled || isStandalone(),
  };
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    // 交给页面里的「安装到主屏幕」按钮触发，避免 Chrome 自动弹小横幅。
    event.preventDefault();
    deferredPrompt = event;
    emitInstall();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    appInstalled = true;
    emitInstall();
  });
}

/** 主动弹出系统安装提示；不可用时返回 "unavailable"。 */
export async function promptInstall() {
  const event = deferredPrompt;
  if (!event) return { outcome: "unavailable" };
  deferredPrompt = null;
  emitInstall();
  try {
    event.prompt();
    const choice = await event.userChoice;
    return { outcome: choice?.outcome || "unknown" };
  } catch {
    return { outcome: "error" };
  }
}

/** React Hook：订阅安装能力，供设置页「手机安装」使用。 */
export function useInstallPrompt() {
  const [state, setState] = useState(installSnapshot);
  useEffect(() => {
    installListeners.add(setState);
    setState(installSnapshot());
    const media = window.matchMedia?.("(display-mode: standalone)");
    const onChange = () => setState(installSnapshot());
    media?.addEventListener?.("change", onChange);
    window.addEventListener("appinstalled", onChange);
    return () => {
      installListeners.delete(setState);
      media?.removeEventListener?.("change", onChange);
      window.removeEventListener("appinstalled", onChange);
    };
  }, []);
  return {
    ...state,
    install: promptInstall,
  };
}

// ---------------------------------------------------------------------------
// 状态栏 / 浏览器工具栏主题色（Android Chrome 用 theme-color 着色）
// ---------------------------------------------------------------------------
function themeMeta() {
  if (typeof document === "undefined") return null;
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    document.head.appendChild(meta);
  }
  return meta;
}

export function setThemeColor(color) {
  const meta = themeMeta();
  if (meta && color) meta.setAttribute("content", color);
}

/**
 * React Hook：进入某个界面时用它的底色渲染状态栏，离开时恢复默认深色。
 * 录入 App 是深色，云平台是浅色（含嵌在云平台里的录入专注模式）。
 */
export function useThemeColor(color) {
  useEffect(() => {
    if (!color) return;
    setThemeColor(color);
    return () => setThemeColor("#0b0f14");
  }, [color]);
}
