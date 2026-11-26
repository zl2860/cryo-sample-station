import React, { useEffect, useRef, useState } from "react";
import {
  ScanLine,
  LayoutGrid,
  ChartNoAxesCombined,
  Settings2,
  Plus,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  ChevronDown,
  Download,
  Check,
  CheckCheck,
  X,
  Box,
  Snowflake,
  Wifi,
  WifiOff,
  CircleHelp,
  Users,
  Tag,
  Undo2,
  PencilLine,
  Barcode,
  CircleAlert,
  CloudUpload,
  RefreshCw,
  LockKeyhole,
  PackageCheck,
  MapPin,
  LoaderCircle,
  Mic,
  Cuboid,
  Image as ImageIcon,
  ImagePlus,
} from "lucide-react";
import Scanner, { signalSuccess } from "./Scanner";
import BoxLibrary from "./BoxLibrary";
import BoxGrid from "./BoxGrid";
import Tour from "./Tour";
import { useBackDismiss, useBackBlock } from "./back-guard";
import {
  platform,
  useInstallPrompt,
  useThemeColor,
  installGuide,
} from "./device";
import { addTiming, useTimings, percentile, timingsCSV } from "./performance";
import {
  useStore,
  workspaceContext,
  initialize,
  dispatch,
  setPrefs,
  setActive,
  sync,
  backup,
  resolveConflict,
  saveAttachment,
  readAttachment,
  readSampleAttachment,
  deleteAttachment,
  attachmentUrl,
} from "./store";
import {
  boxSamples,
  nextSlot,
  slotLabel,
  csvText,
  codeKey,
} from "../shared/model.mjs";
const NAV = [
  ["scan", ScanLine, "录入"],
  ["boxes", LayoutGrid, "样本盒"],
  ["stats", ChartNoAxesCombined, "统计"],
  ["settings", Settings2, "设置"],
];
const MODES = [
  ["barcode", Barcode, "条码", "条码 / 二维码"],
  ["handwriting", PencilLine, "文字", "手写 / 文字"],
];
const SOURCE = {
  barcode: "条码",
  handwriting: "手写",
  manual: "手动",
  blank: "空标签",
  voice: "语音",
  photo: "图片",
};
// 图片标签没有编号时显示的占位文案；空标签（blank）语义不同，要区分开。
const sampleCodeTitle = (sample) =>
  sample.code ?? (sample.image ? "图片标签" : "空标签 · 待补录");
const formatTime = (t) =>
  new Date(t).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
function download(name, text, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function Modal({ title, subtitle, onClose, children, wide = false }) {
  const el = useRef();
  useEffect(() => {
    const previous = document.activeElement;
    el.current?.focus();
    const handler = (e) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab") {
        const nodes = [
          ...el.current.querySelectorAll(
            'button:not(:disabled),input:not(:disabled),select,textarea,[tabindex="0"]',
          ),
        ];
        if (!nodes.length) return;
        if (
          e.shiftKey &&
          (document.activeElement === nodes[0] ||
            document.activeElement === el.current)
        ) {
          e.preventDefault();
          nodes.at(-1).focus();
        } else if (!e.shiftKey && document.activeElement === nodes.at(-1)) {
          e.preventDefault();
          nodes[0].focus();
        }
      }
    };
    document.addEventListener("keydown", handler);
    const bodyOverflow = document.body.style.overflow;
    const rootOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handler);
      document.body.style.overflow = bodyOverflow;
      document.documentElement.style.overflow = rootOverflow;
      previous?.focus();
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className={`modal ${wide ? "modal-wide" : ""}`}
        ref={el}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-heading">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button
            className="icon-btn"
            aria-label="关闭对话框"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </section>
    </div>
  );
}
function InputModes({ mode, onChange }) {
  return (
    <div className="mode-switch input-modes" role="group" aria-label="识别模式">
      {MODES.map(([id, Icon, label, fullLabel]) => (
        <button
          key={id}
          className={mode === id ? "selected" : ""}
          aria-pressed={mode === id}
          aria-label={fullLabel}
          onClick={() => onChange(id)}
        >
          <Icon size={16} />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}
function Pill({ children, tone = "green" }) {
  return <span className={`pill ${tone}`}>{children}</span>;
}
export default function App({ embedded = false, onWarehouse }) {
  const view = useStore(),
    { state, prefs, outbox } = view;
  const [tab, setTab] = useState("scan"),
    [mode, setMode] = useState("barcode"),
    [modal, setModal] = useState(null),
    [toast, setToast] = useState(null),
    [manual, setManual] = useState(""),
    [manualOpen, setManualOpen] = useState(false),
    [mapOpen, setMapOpen] = useState(true),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("all"),
    [busy, setBusy] = useState(false),
    [scanFlash, setScanFlash] = useState(null);
  const lock = useRef(false),
    toastTimer = useRef(),
    manualInput = useRef();
  // ---- 导航教程：首次进入录入页自动展示，设置页 / 空状态可重看（docs §0） ----
  const [tourOpen, setTourOpen] = useState(false);
  // ---- Android 硬件/手势返回键：先关最上层浮层，再回到录入页（docs/ANDROID-TEST.md）----
  useBackDismiss(platform.mobile && tab !== "scan", () => setTab("scan"));
  useBackDismiss(!!modal, () => setModal(null));
  useBackDismiss(manualOpen, () => setManualOpen(false));
  // 导航教程按规范不能误触关闭，返回键同样拦截，不能退出 App。
  useBackBlock(tourOpen);
  // 独立 PWA（深色录入 App）用黑色状态栏；嵌在云平台里由云平台决定浅色。
  useThemeColor(embedded ? null : "#000000");
  const tourAutoShown = useRef(false);
  const tourKey = `cryokeep-tour-v1:${workspaceContext()?.user?.id || "local"}:${prefs.deviceId || "device"}`;
  const tourSeen = () => {
    try {
      return !!localStorage.getItem(tourKey);
    } catch {
      return true;
    }
  };
  const markTourSeen = () => {
    try {
      localStorage.setItem(
        tourKey,
        JSON.stringify({ seen: true, at: new Date().toISOString() }),
      );
    } catch {}
  };
  // 触感克制：只用于底部导航切换，设置里可关闭（docs §2.1 / haptics）。
  const haptic = (ms = 8) => {
    try {
      if (prefs.haptics !== false) navigator.vibrate?.(ms);
    } catch {}
  };
  const notify = (text, type = "success") => {
    clearTimeout(toastTimer.current);
    setToast({ text, type });
    toastTimer.current = setTimeout(() => setToast(null), 4500);
  };
  // 扫码成功后在取景框上短暂展示「已入格 + 编号」，让操作员明确这一管已录对。
  useEffect(() => {
    if (!scanFlash) return;
    const timer = setTimeout(() => setScanFlash(null), 900);
    return () => clearTimeout(timer);
  }, [scanFlash]);
  useEffect(() => {
    initialize();
  }, []);
  // 本机存储准备好后，第一次进入录入页自动打开教程；完成后写 localStorage 不再出现。
  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 940px)").matches;
    if (
      !view.ready ||
      !mobile ||
      tourAutoShown.current ||
      tab !== "scan" ||
      !prefs.deviceId
    )
      return;
    tourAutoShown.current = true;
    if (tourSeen()) return;
    setTourOpen(true);
  }, [view.ready, tab, prefs.deviceId]);
  const closeTour = () => {
    markTourSeen();
    setTourOpen(false);
  };
  // 独立 PWA / legacy 全屏时给根元素深色底；嵌入云平台时不加，避免污染浅色云平台。
  useEffect(() => {
    if (embedded) return;
    const root = document.documentElement;
    root.classList.add("app-standalone");
    return () => root.classList.remove("app-standalone");
  }, [embedded]);
  // 手动输入展开/键盘弹出（visualViewport 缩小）时，把输入框滚到底部导航上方。
  useEffect(() => {
    if (!manualOpen) return;
    const reveal = () => {
      manualInput.current?.scrollIntoView({ block: "nearest" });
    };
    reveal();
    const timer = setTimeout(reveal, 60);
    const onResize = () => setTimeout(reveal, 150);
    window.addEventListener("resize", onResize);
    window.visualViewport?.addEventListener("resize", onResize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", onResize);
      window.visualViewport?.removeEventListener("resize", onResize);
    };
  }, [manualOpen]);
  const active = state.boxes.find((b) => b.id === view.activeId),
    samples = active ? boxSamples(state, active.id) : [],
    next = active ? nextSlot(state, active) : 0,
    owned = active?.ownerDeviceId === prefs.deviceId,
    lastSample = samples.at(-1);
  const filled = state.boxes.filter((b) => b.completedAt).length,
    blanks = state.samples.filter((s) => s.code === null && !s.image).length,
    imageLabels = state.samples.filter((s) => s.image).length;
  const online = view.status === "online",
    hasConflict = view.status === "conflict",
    canRecognizeText = view.status !== "auth" && !!view.ocr;
  const pendingIds = new Set(
    outbox
      .filter((o) => ["ADD_SAMPLE", "EDIT_SAMPLE"].includes(o.type))
      .map((o) => o.data.id || o.data.sampleId),
  );
  const pendingImages = outbox.filter((o) => o?.data?.image?.localId).length;
  const exportCSV = (box) => {
    const data = box
      ? { ...state, boxes: [box], samples: boxSamples(state, box.id) }
      : state;
    download(
      `CryoKeep-${box?.name || "全部样本"}-${new Date().toISOString().slice(0, 10)}.csv`,
      csvText(
        data,
        workspaceContext()?.team
          ? { teamId: workspaceContext().team.id }
          : undefined,
      ),
      "text/csv;charset=utf-8",
    );
    notify("已导出样本记录（包含本机待同步记录）");
  };
  const openNew = () => setModal({ type: "new" });
  async function record(
    code,
    source,
    duplicateNote = "",
    timing = {},
    target,
    image,
  ) {
    if (lock.current) return false;
    if (target && (target.boxId !== active?.id || target.slot !== next)) {
      notify("格位已改变，请核对当前坐标后重新录入", "error");
      return false;
    }
    if (code !== null) {
      if (prefs.codeLength && code.length !== Number(prefs.codeLength)) {
        notify(
          `编号应为 ${prefs.codeLength} 位，当前读到 ${code.length} 位，请核对`,
          "error",
        );
        return false;
      }
      if (prefs.codePrefix && !code.startsWith(prefs.codePrefix)) {
        notify(`编号应以 ${prefs.codePrefix} 开头，请核对`, "error");
        return false;
      }
      if (prefs.digitsOnly && !/^[0-9]+$/.test(code)) {
        notify("当前只接受数字编号，请核对字符或调整编号检查设置", "error");
        return false;
      }
    }
    if (!active) {
      openNew();
      return false;
    }
    if (!owned) {
      notify("请新建自己的样本盒，或使用原设备继续录入", "error");
      return false;
    }
    if (next === null) {
      setModal({ type: "full", box: active });
      return false;
    }
    lock.current = true;
    setBusy(true);
    const sampleId = crypto.randomUUID();
    let localId = null;
    try {
      // 图片标签先把图片存进本机附件库，再和样本一起入格；这样断网也有图可看。
      if (image?.dataUrl) {
        const saved = await saveAttachment({
          dataUrl: image.dataUrl,
          width: image.width,
          height: image.height,
          bytes: image.bytes,
          sampleId,
        });
        localId = saved.localId;
      }
      const started = performance.now();
      await dispatch("ADD_SAMPLE", {
        id: sampleId,
        boxId: active.id,
        slot: next,
        code,
        source,
        duplicateNote,
        ...(localId
          ? {
              image: {
                localId,
                ...(image.width ? { width: image.width } : {}),
                ...(image.height ? { height: image.height } : {}),
              },
            }
          : {}),
      });
      addTiming({
        source,
        ...timing,
        saveMs: Math.round(performance.now() - started),
      });
      // AudioContext creation/closing can interrupt iOS speech capture.
      signalSuccess(prefs.sound && source !== "voice");
      setManual("");
      if (source === "barcode") {
        setScanFlash({
          id: sampleId,
          slot: slotLabel(next, active.cols),
          code,
        });
      }
      if (source === "photo")
        notify("图片标签已放入当前格，可在样本详情补录编号");
      if (next === active.rows * active.cols - 1)
        setModal({ type: "full", box: active });
      else setModal(null);
      return true;
    } catch (e) {
      // 入格失败不保留孤立图片；待确认的重复编号只在弹层里携带 dataUrl，确认时重新保存。
      if (localId) deleteAttachment(localId);
      if (e.code === "DUPLICATE")
        setModal({
          type: "duplicate",
          code,
          source,
          target,
          details: e.details,
          image,
        });
      else notify(e.message, "error");
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
      if (source === "manual")
        requestAnimationFrame(() => manualInput.current?.focus());
    }
  }
  const openLabelImage = (image) => {
    if (
      !image?.dataUrl ||
      !active ||
      !owned ||
      next === null ||
      busy ||
      hasConflict
    )
      return;
    setModal({
      type: "label-image",
      image,
      box: active,
      slot: next,
    });
  };
  const detect = (code, timing) => {
    if (busy || modal) return;
    if (prefs.auto) record(code, "barcode", "", timing);
    else setModal({ type: "confirm", code, source: "barcode", timing });
  };
  const openCell = (sample, index) => {
    if (sample) setModal({ type: "sample", sample, box: active });
    else
      notify(
        `${slotLabel(index, active.cols)} 尚未放管；下一管按顺序放入 ${slotLabel(next ?? 0, active.cols)}`,
      );
  };
  if (!view.ready)
    return (
      <div className="loading">
        <div className="brand-symbol">
          <LayoutGrid />
        </div>
        <h2>冻存助手</h2>
        <p>{view.error || "正在读取本机记录…"}</p>
        {view.error && (
          <button className="primary" onClick={() => location.reload()}>
            重新打开
          </button>
        )}
      </div>
    );
  const todayCount = state.samples.filter(
    (s) => new Date(s.createdAt).toDateString() === new Date().toDateString(),
  ).length;
  const syncLabel = hasConflict
    ? "同步需核对"
    : view.status === "auth"
      ? "连接团队"
      : outbox.length
        ? `${outbox.length} 条待同步`
        : online
          ? "已同步"
          : "本机保存";
  const syncIcon = online ? (
    <span className="status-dot" />
  ) : view.status === "syncing" ? (
    <RefreshCw size={14} className="spin" />
  ) : (
    <WifiOff size={14} />
  );
  const openSync = () =>
    hasConflict
      ? setModal({ type: "conflict" })
      : view.status === "auth"
        ? setTab("settings")
        : sync();
  const boxTotal = active ? active.rows * active.cols : 81;
  const boxBar = active ? (
    <div className="box-bar">
      <button
        className="box-bar-name"
        onClick={() => setTab("boxes")}
        title="切换样本盒"
      >
        <Box size={16} />
        <strong>{active.name}</strong>
        <span className="box-bar-swap">换盒</span>
        <ChevronRight size={14} />
      </button>
      <span className="box-bar-progress">
        <b>{samples.length}</b>
        <span> / {boxTotal} 管</span>
      </span>
      <span className="box-bar-slot">
        {next === null ? "已录满" : `下一格 ${slotLabel(next, active.cols)}`}
      </span>
      <button
        className={`box-bar-sync ${online ? "" : "warning"}`}
        onClick={openSync}
        aria-label={`同步状态：${syncLabel}`}
        title={syncLabel}
      >
        {syncIcon}
        <span>{syncLabel}</span>
      </button>
    </div>
  ) : null;
  const pageTitles = { boxes: "样本盒", stats: "统计", settings: "设置" };
  const heading = embedded ? null : (
    <div className={`page-heading ${tab === "scan" ? "scan-heading" : ""}`}>
      <div>
        <h1>{tab === "scan" ? "录入" : pageTitles[tab]}</h1>
        {tab === "boxes" && (
          <p>
            共 {state.boxes.length} 个样本盒，已录 {state.samples.length} 管
          </p>
        )}
        {tab === "stats" && (
          <p>
            共 {state.samples.length} 管，待补录空标签 {blanks} 管
          </p>
        )}
        {tab === "settings" && <p>操作人、编号规则与同步设置</p>}
      </div>
      <div className="heading-actions">
        {tab !== "settings" && (
          <button className="secondary" onClick={() => exportCSV()}>
            <Download size={16} />
            <span>导出 CSV</span>
          </button>
        )}
        {tab !== "settings" && (
          <button className="primary" onClick={openNew}>
            <Plus size={17} />
            新建样本盒
          </button>
        )}
      </div>
    </div>
  );
  return (
    <div className={`app-shell ${embedded ? "is-embedded" : ""}`}>
      {!embedded && (
        <aside className="sidebar">
          <a
            className="brand"
            href="#"
            onClick={(e) => {
              e.preventDefault();
              setTab("scan");
            }}
          >
            <div className="brand-symbol">
              <Snowflake size={22} />
            </div>
            <strong>冻存助手</strong>
          </a>
          <nav aria-label="主导航">
            {NAV.map(([id, Icon, label]) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={tab === id ? "nav-active" : ""}
                aria-current={tab === id ? "page" : undefined}
              >
                <Icon size={18} />
                <span>{label}</span>
                {id === "boxes" && (
                  <span className="nav-count">{state.boxes.length}</span>
                )}
              </button>
            ))}
          </nav>
          <button
            className="sidebar-account"
            onClick={() => setTab("settings")}
          >
            <span className="avatar">
              {prefs.operator?.slice(0, 1) || "我"}
            </span>
            <span className="sidebar-account-name">
              <strong>{prefs.operator || "设置操作人"}</strong>
              <small>{online ? "已连接团队" : "本机录入"}</small>
            </span>
            <Settings2 size={16} />
          </button>
        </aside>
      )}
      <div className="main-shell">
        {!embedded && (
          <header className="topbar">
            {active && tab === "scan" ? (
              <button
                className="topbar-box"
                onClick={() => setTab("boxes")}
                title="切换样本盒"
              >
                <Box size={16} />
                <strong>{active.name}</strong>
                <span className="topbar-progress">
                  {samples.length} / {boxTotal}
                </span>
                <ChevronDown size={15} />
              </button>
            ) : (
              <div className="topbar-brand">
                <Snowflake size={16} />
                <strong>冻存助手</strong>
              </div>
            )}
            <div className="topbar-actions">
              <span className="topbar-operator">
                {prefs.operator || "未设置操作人"}
              </span>
              <button
                className={`sync-indicator ${online ? "" : "warning"}`}
                onClick={openSync}
              >
                {syncIcon}
                <span>{syncLabel}</span>
              </button>
            </div>
          </header>
        )}
        <main>
          {heading}
          {hasConflict && (
            <div className="banner danger">
              <CircleAlert size={18} />
              <span>记录已保存在本机，但同步需要核对：{view.error}</span>
              <button onClick={() => setModal({ type: "conflict" })}>
                立即处理
                <ArrowRight size={16} />
              </button>
            </div>
          )}
          {view.status === "auth" && (
            <div className="banner">
              <LockKeyhole size={18} />
              <span>填写团队连接密钥后，即可同步各人的样本盒。</span>
              <button onClick={() => setTab("settings")}>去连接</button>
            </div>
          )}
          {!!pendingImages && view.error && view.status !== "auth" && (
            <div className="banner warning" role="status">
              <CloudUpload size={18} />
              <span>{view.error}</span>
              <button onClick={() => sync()}>重试上传</button>
            </div>
          )}
          {embedded && tab !== "scan" && (
            <button
              className="text-button embedded-back"
              onClick={() => setTab("scan")}
            >
              <ArrowLeft size={16} />
              返回录入
            </button>
          )}
          {embedded && (tab === "stats" || tab === "settings") && (
            <div className="ios-large-title">
              <h1>{pageTitles[tab]}</h1>
              {tab === "stats" ? (
                <p>
                  共 {state.samples.length} 管，待补录空标签 {blanks} 管
                </p>
              ) : (
                <p>操作人、编号规则与同步设置</p>
              )}
            </div>
          )}
          {tab === "scan" && (
            <div className={`scan-page ${active ? "" : "is-empty"}`}>
              {embedded && active && (
                <div className="scan-embedded-bar">{boxBar}</div>
              )}
              {!active ? (
                <section className="empty-state empty-scan">
                  <div className="empty-state-icon">
                    <Box size={24} />
                  </div>
                  <h2>还没有进行中的样本盒</h2>
                  <p>新建样本盒后开始扫码录入；已有样本盒可继续录入。</p>
                  <div className="empty-state-actions">
                    <button className="primary" onClick={openNew}>
                      <Plus size={18} />
                      新建样本盒
                    </button>
                    <button
                      className="secondary"
                      onClick={() => setTab("boxes")}
                    >
                      选择已有盒
                    </button>
                    <button
                      className="secondary"
                      onClick={() => setTourOpen(true)}
                    >
                      查看使用教程
                    </button>
                  </div>
                </section>
              ) : (
                <>
                  {!owned && (
                    <div className="banner warning">
                      <LockKeyhole size={18} />
                      <span>
                        本盒由 {active.operator}{" "}
                        的设备创建，当前只能查看。请新建自己的样本盒继续录入。
                      </span>
                      <button onClick={() => setTab("boxes")}>
                        选择其他盒
                      </button>
                    </div>
                  )}
                  {(next === null || active.completedAt) && (
                    <div className="banner">
                      <PackageCheck size={18} />
                      <span>
                        本盒已录满 {boxTotal}{" "}
                        管。核对实物后新建下一盒，或导出本盒记录。
                      </span>
                      <button onClick={openNew}>新建下一盒</button>
                    </div>
                  )}
                  <>
                      <div className="scan-body">
                        <div className="scan-camera-col">
                          <InputModes mode={mode} onChange={setMode} />
                          <section className="camera-panel">
                            <Scanner
                              mode={mode}
                              contextKey={`${active?.id || ""}:${next}`}
                              disabled={
                                !active ||
                                !owned ||
                                next === null ||
                                busy ||
                                !!modal ||
                                hasConflict
                              }
                              onDetected={detect}
                              onLabelImage={openLabelImage}
                              onRecognized={(lines) =>
                                setModal({
                                  type: "confirm",
                                  code: lines[0].text,
                                  source: "handwriting",
                                  lines,
                                })
                              }
                              ocr={canRecognizeText}
                              onError={(msg) => notify(msg, "error")}
                              auto={prefs.auto}
                              flash={scanFlash}
                            />
                          </section>
                          {mode === "handwriting" && (
                            <p className="ocr-note">
                              <CircleAlert size={14} />
                              {canRecognizeText
                                ? "将编号对准取景框，识别后核对再确认入格。"
                                : "文字识别尚未连接，可先手动输入编号。"}
                            </p>
                          )}
                        </div>
                        <div className="scan-map">
                          <button
                            className="map-toggle"
                            aria-expanded={mapOpen}
                            onClick={() => setMapOpen((open) => !open)}
                          >
                            <LayoutGrid size={16} />
                            <span>{mapOpen ? "收起盒图" : "展开盒图"}</span>
                            <span className="map-toggle-meta">
                              {active.rows} × {active.cols} ·{" "}
                              {lastSample
                                ? `当前 ${slotLabel(lastSample.slot, active.cols)}`
                                : `待录 ${slotLabel(next ?? 0, active.cols)}`}
                            </span>
                            <ChevronDown
                              size={16}
                              className={`map-toggle-chevron ${mapOpen ? "is-open" : ""}`}
                            />
                          </button>
                          {mapOpen ? (
                            <section className="box-map panel">
                              <div className="box-map-head">
                                <span>左上角为 A1，从左至右逐行填满</span>
                                <button
                                  className="text-button"
                                  onClick={() =>
                                    setModal({
                                      type: "viewbox",
                                      box: active,
                                      focusSlot: lastSample?.slot,
                                    })
                                  }
                                >
                                  <LayoutGrid size={14} />
                                  放大盒图
                                </button>
                              </div>
                              <BoxGrid
                                box={active}
                                fit={{ height: 320, cell: 32 }}
                                samples={samples}
                                next={next}
                                current={lastSample?.slot}
                                onCell={openCell}
                              />
                              <div className="grid-legend">
                                <span>
                                  <i className="legend-current" />
                                  当前
                                </span>
                                <span>
                                  <i className="legend-filled" />
                                  已录入
                                </span>
                                <span>
                                  <i className="legend-blank" />
                                  空标签
                                </span>
                                <span>
                                  <i className="legend-photo" />
                                  图片标签
                                </span>
                                <span>
                                  <i className="legend-next" />
                                  待录
                                </span>
                              </div>
                              <div className="box-progress">
                                <div>
                                  <span>装盒进度</span>
                                  <b>
                                    {samples.length}
                                    <span> / {boxTotal} 管</span>
                                  </b>
                                </div>
                                <progress
                                  max={boxTotal}
                                  value={samples.length}
                                />
                              </div>
                            </section>
                          ) : (
                            <div className="map-collapsed" aria-live="polite">
                              <span>
                                当前{" "}
                                <b>
                                  {lastSample
                                    ? slotLabel(lastSample.slot, active.cols)
                                    : "—"}
                                </b>
                              </span>
                              <span>
                                待录{" "}
                                <b>
                                  {next === null
                                    ? "已录满"
                                    : slotLabel(next, active.cols)}
                                </b>
                              </span>
                              <span>
                                已记录{" "}
                                <b>
                                  {samples.length} / {boxTotal} 管
                                </b>
                              </span>
                            </div>
                          )}
                        </div>
                        <div className="scan-side-col">
                          <div
                            className="scan-info"
                            aria-live="polite"
                            aria-atomic="true"
                          >
                            <div className="scan-info-count">
                              <span>已记录</span>
                              <b>
                                {samples.length}
                                <small> / {boxTotal} 管</small>
                              </b>
                            </div>
                            <div>
                              <span>当前</span>
                              <b>
                                {lastSample
                                  ? slotLabel(lastSample.slot, active.cols)
                                  : "—"}
                              </b>
                            </div>
                            <div>
                              <span>待录</span>
                              <b>
                                {next === null
                                  ? "已录满"
                                  : slotLabel(next, active.cols)}
                              </b>
                            </div>
                            <div className="scan-info-last">
                              <span>最近编号</span>
                              <b>
                                {lastSample ? sampleCodeTitle(lastSample) : "—"}
                              </b>
                            </div>
                          </div>
                          <div className="scan-action-row">
                            <button
                              className="secondary"
                              disabled={
                                !owned || next === null || busy || hasConflict
                              }
                              onClick={() => record(null, "blank")}
                            >
                              <Tag size={18} />
                              空标签
                            </button>
                            <button
                              className="secondary"
                              disabled={
                                !samples.length || !owned || busy || hasConflict
                              }
                              onClick={() =>
                                setModal({
                                  type: "undo",
                                  sample: lastSample,
                                  box: active,
                                })
                              }
                            >
                              <Undo2 size={18} />
                              撤销上一管
                            </button>
                            <button
                              className="text-button"
                              aria-expanded={manualOpen}
                              disabled={
                                !owned || next === null || busy || hasConflict
                              }
                              onClick={() => {
                                const nextOpen = !manualOpen;
                                setManualOpen(nextOpen);
                                if (nextOpen)
                                  requestAnimationFrame(() => {
                                    manualInput.current?.focus();
                                    manualInput.current?.scrollIntoView({
                                      block: "nearest",
                                    });
                                  });
                              }}
                            >
                              <PencilLine size={16} />
                              手动输入
                            </button>
                          </div>
                          {manualOpen && (
                            <form
                              className="manual-form"
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (manual.trim())
                                  record(manual.trim(), "manual");
                              }}
                            >
                              <label htmlFor="manual-code">
                                输入样本编号
                                <span>保留前导零与原始字符</span>
                              </label>
                              <div className="input-action">
                                <input
                                  ref={manualInput}
                                  id="manual-code"
                                  value={manual}
                                  onChange={(e) => setManual(e.target.value)}
                                  onFocus={(e) =>
                                    e.currentTarget.scrollIntoView({
                                      block: "nearest",
                                    })
                                  }
                                  placeholder="输入编号后按回车录入"
                                  autoComplete="off"
                                  autoCapitalize="off"
                                  maxLength={120}
                                  disabled={
                                    !owned ||
                                    next === null ||
                                    busy ||
                                    hasConflict
                                  }
                                />
                                <button
                                  type="submit"
                                  className="secondary manual-submit"
                                  aria-label="录入编号"
                                  disabled={
                                    !manual.trim() ||
                                    busy ||
                                    hasConflict ||
                                    !owned ||
                                    next === null
                                  }
                                >
                                  <ArrowRight size={18} />
                                  <span className="sr-only">录入编号</span>
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      </div>
                    </>
                </>
              )}
            </div>
          )}
          {tab === "boxes" && (
            <BoxLibrary
              state={state}
              search={search}
              onSearch={setSearch}
              filter={filter}
              onFilter={setFilter}
              onOpen={(box, focusSlot) =>
                setModal({ type: "viewbox", box, focusSlot })
              }
              onNew={openNew}
              heading={embedded}
            />
          )}
          {tab === "stats" && (
            <div className="stats-page">
              <section className="metrics">
                <Stat
                  icon={Tag}
                  label="累计录入"
                  value={state.samples.length}
                  unit="管"
                  note={`今日 ${todayCount} 管`}
                />
                <Stat
                  icon={Box}
                  label="样本盒"
                  value={state.boxes.length}
                  unit="盒"
                  note={`${filled} 盒已录满`}
                />
                <Stat
                  icon={CircleAlert}
                  label="待补录空标签"
                  value={blanks}
                  unit="管"
                  note={
                    blanks
                      ? "在样本盒中补录编号"
                      : imageLabels
                        ? `另有 ${imageLabels} 管图片标签`
                        : "无待补录"
                  }
                  amber={blanks > 0}
                />
                <Stat
                  icon={Users}
                  label="操作人"
                  value={new Set(state.boxes.map((b) => b.operator)).size}
                  unit="人"
                  note="按样本盒统计"
                />
              </section>
              <div className="stats-grid">
                <section className="panel">
                  <div className="panel-heading">
                    <h2>录入方式</h2>
                    <span className="subtle">共 {state.samples.length} 管</span>
                  </div>
                  {Object.entries(SOURCE).map(([key, label]) => {
                    const n = state.samples.filter(
                      (s) => s.source === key,
                    ).length;
                    return (
                      <div className="bar-item" key={key}>
                        <div>
                          <span>{label}</span>
                          <b>
                            {n}
                            <small> 管</small>
                          </b>
                        </div>
                        <div className="bar-track">
                          <i
                            style={{
                              width: `${state.samples.length ? (n / state.samples.length) * 100 : 0}%`,
                            }}
                            className={key === "blank" ? "amber" : ""}
                          />
                        </div>
                      </div>
                    );
                  })}
                  <p className="footnote">
                    手写编号需核对后入格；空标签计入已占用格位；图片标签不识别文字，可在样本详情补录编号。
                  </p>
                </section>
                <section className="panel">
                  <div className="panel-heading">
                    <h2>按操作人</h2>
                    <Users size={18} />
                  </div>
                  {(() => {
                    const counts = new Map();
                    state.samples.forEach((s) => {
                      counts.set(s.operator, (counts.get(s.operator) || 0) + 1);
                    });
                    const rows = [...counts.entries()].sort(
                      (a, b) => b[1] - a[1],
                    );
                    const max = rows[0]?.[1] || 0;
                    return rows.length ? (
                      rows.map(([name, count]) => (
                        <div className="operator-row" key={name}>
                          <span className="avatar">{name.slice(0, 1)}</span>
                          <div className="operator-row-main">
                            <div>
                              <strong>{name}</strong>
                              <b>{count} 管</b>
                            </div>
                            <div className="bar-track">
                              <i
                                style={{
                                  width: `${max ? (count / max) * 100 : 0}%`,
                                }}
                              />
                            </div>
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="footnote">
                        建立样本盒并录入后，这里会显示各操作人的录入量。
                      </p>
                    );
                  })()}
                </section>
              </div>
              {blanks > 0 && (
                <section className="panel">
                  <div className="panel-heading">
                    <h2>待补录空标签</h2>
                    <Pill tone="amber">{blanks} 管</Pill>
                  </div>
                  <SampleTable
                    samples={state.samples.filter(
                      (s) => s.code === null && !s.image,
                    )}
                    state={state}
                    pendingIds={pendingIds}
                    onSelect={(s) =>
                      setModal({
                        type: "sample",
                        sample: s,
                        box: state.boxes.find((b) => b.id === s.boxId),
                      })
                    }
                  />
                </section>
              )}
            </div>
          )}
          {tab === "settings" && (
            <Settings
              prefs={prefs}
              view={view}
              notify={notify}
              onHelp={() => setModal({ type: "help" })}
              onTour={() => setTourOpen(true)}
              onLocation={() =>
                active
                  ? setModal({ type: "location", box: active })
                  : notify("请先选择一个样本盒", "error")
              }
              active={active}
              owned={owned}
            />
          )}
        </main>
      </div>
      <nav
        className={`mobile-nav ${onWarehouse ? "has-warehouse" : ""}`}
        aria-label="主导航"
      >
        {NAV.map(([id, Icon, label]) => (
          <button
            key={id}
            className={tab === id ? "active" : ""}
            aria-current={tab === id ? "page" : undefined}
            onClick={() => {
              setTab(id);
              if (tab !== id) haptic(8);
            }}
          >
            <Icon size={22} />
            <span>{label}</span>
          </button>
        ))}
        {onWarehouse && (
          <button
            onClick={() => {
              haptic(8);
              onWarehouse();
            }}
          >
            <Cuboid size={22} />
            <span>仓库</span>
          </button>
        )}
      </nav>
      {tourOpen && (
        <Tour
          hasWarehouse={!!onWarehouse}
          onFinish={closeTour}
          onSkip={closeTour}
        />
      )}
      {toast && (
        <div className={`toast ${toast.type}`} role="status">
          {toast.type === "error" ? (
            <CircleAlert size={19} />
          ) : (
            <Check size={19} />
          )}
          <span>{toast.text}</span>
          <button aria-label="关闭提示" onClick={() => setToast(null)}>
            <X size={16} />
          </button>
        </div>
      )}
      {modal?.type === "new" && (
        <NewBox
          prefs={prefs}
          state={state}
          onClose={() => setModal(null)}
          onCreated={async (id) => {
            await setActive(id);
            setTab("scan");
            setModal(null);
            notify("新样本盒已建立，从 A1 开始录入");
          }}
          notify={notify}
        />
      )}
      {modal?.type === "confirm" && (
        <ConfirmScan
          modal={modal}
          busy={busy}
          onClose={() => setModal(null)}
          onSave={(code) => record(code, modal.source, "", modal.timing)}
        />
      )}
      {modal?.type === "duplicate" && (
        <Duplicate
          modal={modal}
          busy={busy}
          onClose={() => setModal(null)}
          onSave={(note) =>
            record(
              modal.code,
              modal.source,
              note,
              {},
              modal.target,
              modal.image,
            )
          }
        />
      )}
      {modal?.type === "label-image" && (
        <LabelImagePreview
          modal={modal}
          busy={busy}
          onClose={() => setModal(null)}
          onConfirm={(code) =>
            record(
              code || null,
              "photo",
              "",
              {},
              { boxId: modal.box.id, slot: modal.slot },
              modal.image,
            )
          }
        />
      )}
      {modal?.type === "full" && (
        <Modal
          title="本盒已录满"
          subtitle={`${modal.box.name} · ${modal.box.rows * modal.box.cols} 管已保存到本机`}
          onClose={() => setModal(null)}
        >
          <div className="completed-illustration">
            <PackageCheck size={40} />
          </div>
          <p className="modal-copy">
            请核对最后一管的格位，盖好盒盖并贴上盒号。
            {outbox.length
              ? "还有记录等待同步，请保留本机记录。"
              : "记录已同步到共享服务。"}
          </p>
          <div className="modal-actions">
            <button className="secondary" onClick={() => exportCSV(modal.box)}>
              <Download size={16} />
              导出本盒
            </button>
            {onWarehouse && (
              <button
                className="secondary"
                onClick={() => {
                  setModal(null);
                  onWarehouse();
                }}
              >
                <Cuboid size={16} />
                去仓库安放
              </button>
            )}
            <button className="primary" onClick={openNew}>
              新建下一盒
              <ArrowRight size={16} />
            </button>
          </div>
        </Modal>
      )}
      {modal?.type === "undo" && (
        <Modal
          title="撤销上一管"
          subtitle="请同时取回格子里的实物样本"
          onClose={() => setModal(null)}
        >
          <div className="review-sample">
            <span>
              {modal.box.name} · {slotLabel(modal.sample.slot, modal.box.cols)}
            </span>
            <strong>{sampleCodeTitle(modal.sample)}</strong>
          </div>
          <p className="modal-copy">
            撤销后，该格位将重新成为下一管的位置。其他样本的位置不会改变。
          </p>
          <div className="modal-actions">
            <button className="secondary" onClick={() => setModal(null)}>
              取消
            </button>
            <button
              className="primary"
              onClick={async () => {
                try {
                  await dispatch("UNDO_LAST", {
                    boxId: modal.box.id,
                    sampleId: modal.sample.id,
                  });
                  setModal(null);
                  notify("已撤销，请取回刚才放入的样本");
                } catch (e) {
                  notify(e.message, "error");
                }
              }}
            >
              已取回，确认撤销
            </button>
          </div>
        </Modal>
      )}
      {modal?.type === "sample" && (
        <SampleDetail
          sample={
            state.samples.find((s) => s.id === modal.sample.id) || modal.sample
          }
          box={modal.box}
          owned={modal.box.ownerDeviceId === prefs.deviceId}
          onClose={() =>
            setModal(
              modal.returnBox
                ? {
                    type: "viewbox",
                    box: modal.box,
                    focusSlot: modal.sample.slot,
                  }
                : null,
            )
          }
          notify={notify}
        />
      )}
      {modal?.type === "viewbox" && (
        <BoxDetail
          key={modal.box.id}
          box={state.boxes.find((box) => box.id === modal.box.id) || modal.box}
          samples={boxSamples(state, modal.box.id)}
          focusSlot={modal.focusSlot}
          search={search}
          owned={modal.box.ownerDeviceId === prefs.deviceId}
          onClose={() => setModal(null)}
          onExport={() => exportCSV(modal.box)}
          onSample={(sample) =>
            setModal({
              type: "sample",
              sample,
              box: modal.box,
              returnBox: true,
            })
          }
          onContinue={async () => {
            await setActive(modal.box.id);
            setModal(null);
            setTab("scan");
          }}
        />
      )}
      {modal?.type === "location" && (
        <Location
          box={modal.box}
          notify={notify}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === "conflict" && (
        <Conflict view={view} onClose={() => setModal(null)} notify={notify} />
      )}
      {modal?.type === "help" && (
        <Modal
          title="录入操作指南"
          subtitle="首次使用建议先用空盒试录几管"
          onClose={() => setModal(null)}
        >
          <div className="help-steps">
            {[
              [
                "01",
                "认准样本盒方向",
                "盒盖标记朝上，以左上角为 A1。每个人在自己手机上新建一盒。",
              ],
              [
                "02",
                "识别编号",
                "条码模式自动识别；标签本身就是图片时点「上传标签图片」，预览确认后直接入格；文字请切到「文字」模式点「拍摄识别」，核对后确认入格；空标签点快捷按钮。",
              ],
              [
                "03",
                "按提示放管",
                "提示音后，放入盒图中高亮的当前格。信息条显示当前坐标与下一格。",
              ],
              [
                "04",
                "满盒后换盒",
                "最后一管保存后提示录满，贴好盒号，再新建下一盒。",
              ],
            ].map(([n, title, text]) => (
              <div key={n}>
                <span className="step-badge">{n}</span>
                <div>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="info-note">
            <WifiOff size={18} />
            <p>
              断网仍可扫码、手动和空标签录入，恢复连接后自动同步。文字识别需要连接服务；请勿清除浏览器数据。
            </p>
          </div>
          <button className="primary full-width" onClick={() => setModal(null)}>
            关闭
          </button>
        </Modal>
      )}
    </div>
  );
}
function Stat({ icon: Icon, label, value, unit, note, amber }) {
  return (
    <div className="stat">
      <div className="stat-label">
        {label}
        <Icon size={17} />
      </div>
      <div className={`stat-number ${amber ? "amber-text" : ""}`}>
        {value}
        <span>{unit}</span>
      </div>
      <div className="stat-note">{note}</div>
    </div>
  );
}
function Empty({ text }) {
  return (
    <div className="empty-state empty-inline">
      <ScanLine size={24} />
      <p>{text || "还没有录入记录"}</p>
    </div>
  );
}
function SampleTable({ samples, state, pendingIds, onSelect }) {
  return !samples.length ? (
    <Empty />
  ) : (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>样本编号</th>
            <th>样本盒 / 格位</th>
            <th>录入方式</th>
            <th>时间</th>
            <th>保存状态</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {samples.map((s) => {
            const b = state.boxes.find((b) => b.id === s.boxId);
            return (
              <tr key={s.id} onClick={() => onSelect(s)}>
                <td>
                  <button
                    className={`sample-link ${s.code === null ? "amber-text" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect(s);
                    }}
                  >
                    {sampleCodeTitle(s)}
                  </button>
                </td>
                <td>
                  <span className="table-box">{b?.name}</span>
                  <b className="slot-chip">{slotLabel(s.slot, b?.cols || 9)}</b>
                </td>
                <td>
                  <span className="source-label">{SOURCE[s.source]}</span>
                </td>
                <td className="time-cell">{formatTime(s.createdAt)}</td>
                <td>
                  <span
                    className={`saved-label ${pendingIds.has(s.id) ? "pending" : ""}`}
                  >
                    {pendingIds.has(s.id) ? (
                      <CloudUpload size={14} />
                    ) : (
                      <CheckCheck size={14} />
                    )}
                    <span>{pendingIds.has(s.id) ? "本机已存" : "已同步"}</span>
                  </span>
                </td>
                <td>
                  <ChevronRight size={14} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
function NewBox({ prefs, state, onClose, onCreated, notify }) {
  const [name, setName] = useState(""),
    [rows, setRows] = useState(9),
    [cols, setCols] = useState(9),
    [projectId, setProjectId] = useState(prefs.projectId || ""),
    [operator, setOperator] = useState(prefs.operator || ""),
    [saving, setSaving] = useState(false);
  const duplicateName =
    !!name.trim() &&
    state.boxes.some((box) => codeKey(box.name) === codeKey(name));
  return (
    <Modal
      title="新建样本盒"
      subtitle="先填写样本盒名称，再从 A1 开始逐行放管"
      onClose={onClose}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (saving || !name.trim() || !operator.trim() || duplicateName)
            return;
          setSaving(true);
          try {
            await setPrefs({ operator: operator.trim(), projectId });
            const id = crypto.randomUUID();
            await dispatch("CREATE_BOX", {
              id,
              name: name.trim(),
              rows: Number(rows),
              cols: Number(cols),
              projectId: projectId || null,
            });
            await onCreated(id);
          } catch (err) {
            notify(err.message, "error");
          } finally {
            setSaving(false);
          }
        }}
      >
        <label className="field">
          样本盒名称（必填）
          <input
            required
            autoFocus
            autoComplete="off"
            placeholder="例如：血清-20261117-01"
            aria-invalid={duplicateName || undefined}
            aria-describedby="box-name-help"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <p
          id="box-name-help"
          className={`name-help ${duplicateName ? "name-error" : ""}`}
        >
          {duplicateName
            ? "该名称已被占用，请换一个与实物标签一致的名称。"
            : "名称需与样本盒上的标签保持一致。"}
        </p>
        <label className="field">
          操作人
          <input
            required
            maxLength={40}
            placeholder="填写姓名或工号"
            value={operator}
            disabled={!!workspaceContext()}
            onChange={(e) => setOperator(e.target.value)}
          />
        </label>
        <label className="field">
          所属项目
          <select
            aria-label="新盒所属项目"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            required={!!workspaceContext() && (state.projects || []).length > 0}
          >
            <option value="">
              {(state.projects || []).length
                ? "请选择项目"
                : "暂未建立项目，稍后在网站统一归集"}
            </option>
            {(state.projects || []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">样本盒规格</label>
        <div className="size-presets">
          {[
            [9, 9],
            [8, 12],
            [10, 10],
          ].map(([r, c]) => (
            <button
              type="button"
              className={
                Number(rows) === r && Number(cols) === c ? "selected" : ""
              }
              key={r}
              onClick={() => {
                setRows(r);
                setCols(c);
              }}
            >
              {r} × {c}
              <span>{r * c} 格</span>
            </button>
          ))}
        </div>
        <div className="field-row">
          <label className="field">
            行数（A–P）
            <input
              type="number"
              min="1"
              max="16"
              required
              value={rows}
              onChange={(e) => setRows(e.target.value)}
            />
          </label>
          <span className="multiply">×</span>
          <label className="field">
            列数（1–16）
            <input
              type="number"
              min="1"
              max="16"
              required
              value={cols}
              onChange={(e) => setCols(e.target.value)}
            />
          </label>
        </div>
        <p className="info-note compact">
          <LayoutGrid size={17} />共 {Number(rows) * Number(cols) || 0} 格 ·
          从左至右，逐行填满
        </p>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>
            取消
          </button>
          <button
            className="primary"
            disabled={
              saving || !name.trim() || !operator.trim() || duplicateName
            }
          >
            {saving ? (
              <LoaderCircle className="spin" size={16} />
            ) : (
              <Plus size={16} />
            )}
            建立并开始录入
          </button>
        </div>
      </form>
    </Modal>
  );
}
function BoxDetail({
  box,
  samples,
  focusSlot,
  search,
  owned,
  onClose,
  onExport,
  onSample,
  onContinue,
}) {
  const [selectedSlot, setSelectedSlot] = useState(
    focusSlot ?? samples[0]?.slot ?? 0,
  );
  const selected = samples.find((sample) => sample.slot === selectedSlot);
  const query = codeKey(search);
  const matches = new Set(
    samples
      .filter(
        (sample) =>
          query && sample.code !== null && codeKey(sample.code).includes(query),
      )
      .map((sample) => sample.slot),
  );
  return (
    <Modal
      wide
      title={box.name}
      subtitle={`${box.rows} × ${box.cols} · ${samples.length} / ${box.rows * box.cols} 管 · ${box.operator}`}
      onClose={onClose}
    >
      <div className="box-detail-layout">
        <div className="box-detail-map">
          <div className="box-detail-caption">
            <LayoutGrid size={16} />
            点格子查看管号<span>{box.completedAt ? "已录满" : "录入中"}</span>
          </div>
          <BoxGrid
            box={box}
            fit={{ height: 360, cell: 40 }}
            samples={samples}
            current={selectedSlot}
            matches={matches}
            onCell={(_sample, slot) => setSelectedSlot(slot)}
          />
        </div>
        <div className="box-selected-sample" aria-live="polite">
          <span className="selected-coordinate">
            {slotLabel(selectedSlot, box.cols)}
          </span>
          <div>
            <span>样本编号</span>
            <strong>{selected ? sampleCodeTitle(selected) : "尚未放管"}</strong>
          </div>
          {selected && (
            <button className="secondary" onClick={() => onSample(selected)}>
              {owned ? "查看 / 更正" : "查看详情"}
              <ChevronRight size={15} />
            </button>
          )}
        </div>
      </div>
      <div className="box-tube-heading">
        <h3>本盒管号</h3>
        <span>
          {samples.length} 管{matches.size ? ` · ${matches.size} 个匹配` : ""}
        </span>
      </div>
      {samples.length ? (
        <div className="box-tube-list" aria-label="本盒管号列表">
          {samples.map((sample) => (
            <button
              key={sample.id}
              className={`${sample.slot === selectedSlot ? "is-selected" : ""} ${matches.has(sample.slot) ? "is-match" : ""}`}
              aria-pressed={sample.slot === selectedSlot}
              onClick={() => setSelectedSlot(sample.slot)}
            >
              <span>{slotLabel(sample.slot, box.cols)}</span>
              <strong>{sampleCodeTitle(sample)}</strong>
              <ChevronRight size={15} />
            </button>
          ))}
        </div>
      ) : (
        <p className="box-detail-empty">这个样本盒还没有录入样本。</p>
      )}
      <div className="modal-actions box-detail-actions">
        <button className="secondary" onClick={onClose}>
          返回样本盒列表
        </button>
        <button className="secondary" onClick={onExport}>
          <Download size={15} />
          导出
        </button>
        {owned && !box.completedAt && (
          <button className="primary" onClick={onContinue}>
            <ScanLine size={17} />
            继续录入本盒
          </button>
        )}
      </div>
    </Modal>
  );
}
function LabelImagePreview({ modal, busy, onClose, onConfirm }) {
  const [code, setCode] = useState("");
  const { box, slot, image } = modal;
  return (
    <Modal
      title="作为本管标签"
      subtitle={`${box.name} · ${slotLabel(slot, box.cols)}`}
      onClose={onClose}
    >
      <figure className="label-image-preview">
        <img src={image.dataUrl} alt="待入格的标签图片预览" />
      </figure>
      <p className="modal-copy">
        确认后这张图片直接作为这一管的标签记录并立即入格，不做文字识别。
      </p>
      <label className="field">
        编号（可选）
        <input
          value={code}
          maxLength={120}
          onChange={(e) => setCode(e.target.value)}
          placeholder="标签上有编号可填写，留空只保存图片"
          autoComplete="off"
          autoCapitalize="off"
        />
      </label>
      <p className="footnote">之后也可以在样本详情里补录编号，图片会保留。</p>
      <div className="modal-actions">
        <button className="secondary" onClick={onClose}>
          取消
        </button>
        <button
          className="primary"
          disabled={busy}
          onClick={() => onConfirm(code.trim())}
        >
          <ImagePlus size={16} />
          作为本管标签
        </button>
      </div>
    </Modal>
  );
}

function LabelImage({ sample }) {
  const image = sample.image;
  const [src, setSrc] = useState("");
  const [localOnly, setLocalOnly] = useState(false);
  const [failed, setFailed] = useState("");
  const [zoomed, setZoomed] = useState(false);
  useEffect(() => {
    let alive = true;
    setFailed("");
    if (!image) {
      setSrc("");
      return () => {
        alive = false;
      };
    }
    const resolve = async () => {
      const remote = attachmentUrl(image, workspaceContext()?.team?.id);
      if (image.localId) {
        const record = await readAttachment(image.localId);
        if (!alive) return;
        if (record?.dataUrl) {
          setSrc(record.dataUrl);
          setLocalOnly(true);
          return;
        }
      }
      if (remote) {
        if (!alive) return;
        setSrc(remote);
        setLocalOnly(false);
        return;
      }
      const localCopy = await readSampleAttachment(sample.id);
      if (!alive) return;
      if (localCopy?.dataUrl) {
        setSrc(localCopy.dataUrl);
        setLocalOnly(true);
        return;
      }
      setFailed("标签图片地址缺失，请重新上传");
    };
    resolve().catch(() => {
      if (alive) setFailed("图片加载失败，请稍后重试");
    });
    return () => {
      alive = false;
    };
  }, [image?.localId, image?.id, image?.url, sample.id]);
  if (!image) return null;
  if (failed)
    return (
      <p className="label-image-error" role="status">
        <CircleAlert size={15} />
        {failed}
      </p>
    );
  return (
    <figure className={`sample-label-image ${zoomed ? "is-zoomed" : ""}`}>
      {src ? (
        <img
          src={src}
          alt="本管标签图片"
          loading="lazy"
          decoding="async"
          onClick={() => setZoomed((open) => !open)}
          onError={async () => {
            const localCopy = await readSampleAttachment(sample.id);
            if (localCopy?.dataUrl && localCopy.dataUrl !== src) {
              setSrc(localCopy.dataUrl);
              setLocalOnly(true);
            } else {
              setFailed("图片加载失败，请检查网络后重试");
            }
          }}
        />
      ) : (
        <p className="label-image-loading" role="status">
          正在读取标签图片…
        </p>
      )}
      <figcaption>
        <span>
          <ImageIcon size={14} />
          {localOnly ? "图片保存在本机，同步后云端可见" : "标签图片"}
        </span>
        <button
          type="button"
          className="text-button"
          onClick={() => setZoomed((open) => !open)}
        >
          {zoomed ? "收起图片" : "查看大图"}
        </button>
      </figcaption>
    </figure>
  );
}

function ConfirmScan({ modal, busy, onClose, onSave }) {
  const [code, setCode] = useState(modal.code);
  return (
    <Modal
      title={
        modal.source === "handwriting"
          ? "核对识别的编号"
          : modal.source === "manual"
            ? "手动输入编号"
            : "确认条码编号"
      }
      subtitle="核对 O / 0、I / 1、前导零及全部字符"
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) onSave(code.trim());
        }}
      >
        <label className="field">
          样本编号
          <input
            value={code}
            maxLength={120}
            onChange={(e) => setCode(e.target.value)}
            required
            autoComplete="off"
          />
        </label>
        {modal.lines && (
          <>
            <p className="microcopy">识别到的文本，点击可替换</p>
            <div className="ocr-candidates">
              {modal.lines
                .flatMap((l) => l.alternatives || [l.text])
                .filter((x, i, a) => a.indexOf(x) === i)
                .map((text) => (
                  <button
                    type="button"
                    key={text}
                    onClick={() => setCode(text)}
                  >
                    {text}
                  </button>
                ))}
            </div>
          </>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>
            取消 / 重拍
          </button>
          <button className="primary" disabled={busy || !code.trim()}>
            <Check size={16} />
            确认并录入
          </button>
        </div>
      </form>
    </Modal>
  );
}
function Duplicate({ modal, busy, onClose, onSave }) {
  const [note, setNote] = useState(""),
    s = modal.details.sample,
    b = modal.details.box;
  return (
    <Modal
      title="发现重复编号"
      subtitle="这一管尚未录入，请先核对实物"
      onClose={onClose}
    >
      <div className="review-sample">
        <span>
          {b.name} · {slotLabel(s.slot, b.cols)} 已有此编号
        </span>
        <strong>{modal.code}</strong>
      </div>
      <p className="modal-copy">
        如果是同一样本的另一支分装管，可以填写说明后保留重复编号。
      </p>
      <label className="field">
        重复说明
        <input
          placeholder="例如：同一样本的第 2 支分装管"
          maxLength={200}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="modal-actions">
        <button className="secondary" onClick={onClose}>
          取消本次录入
        </button>
        <button
          className="primary"
          disabled={!note.trim() || busy}
          onClick={() => onSave(note.trim())}
        >
          保留并录入
        </button>
      </div>
    </Modal>
  );
}
function SampleDetail({ sample, box, owned, onClose, notify }) {
  const [code, setCode] = useState(sample.code ?? ""),
    [editing, setEditing] = useState(false),
    [saving, setSaving] = useState(false);
  return (
    <Modal
      title={`${box.name} · ${slotLabel(sample.slot, box.cols)}`}
      subtitle="样本格位详情"
      onClose={onClose}
    >
      <div className="review-sample">
        <span>
          {sample.code === null
            ? sample.image
              ? "图片标签 · 未补编号"
              : "空标签 · 待核对"
            : "样本编号"}
        </span>
        <strong>
          {sample.code ?? (sample.image ? "图片标签" : "暂无编号")}
        </strong>
      </div>
      <LabelImage sample={sample} />
      <dl className="details-list">
        <div>
          <dt>录入方式</dt>
          <dd>{SOURCE[sample.source] || sample.source}</dd>
        </div>
        {sample.image && (
          <div>
            <dt>标签图片</dt>
            <dd>
              {sample.image.id
                ? "已上传"
                : sample.image.localId
                  ? "本机保存，待同步"
                  : "已保存"}
            </dd>
          </div>
        )}
        <div>
          <dt>操作人</dt>
          <dd>{sample.operator}</dd>
        </div>
        <div>
          <dt>录入时间</dt>
          <dd>
            {new Date(sample.createdAt).toLocaleString("zh-CN", {
              hour12: false,
            })}
          </dd>
        </div>
        <div>
          <dt>冰箱位置</dt>
          <dd>
            {Object.values(box.location).filter(Boolean).join(" / ") ||
              "尚未登记"}
          </dd>
        </div>
        {sample.duplicateNote && (
          <div>
            <dt>重复说明</dt>
            <dd>{sample.duplicateNote}</dd>
          </div>
        )}
      </dl>
      {editing && (
        <>
          <label className="field">
            更正编号
            <input
              maxLength={120}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="留空表示空标签"
            />
          </label>
          {sample.image && (
            <p className="footnote">
              补录编号后图片继续保留，录入方式会变为「手动」。
            </p>
          )}
        </>
      )}
      {sample.history.length > 0 && (
        <p className="footnote">
          已修订 {sample.history.length} 次，原始编号与修改记录保留在备份中。
        </p>
      )}
      <div className="modal-actions">
        <button className="secondary" onClick={onClose}>
          关闭
        </button>
        {owned &&
          (editing ? (
            <button
              className="primary"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await dispatch("EDIT_SAMPLE", {
                    boxId: box.id,
                    sampleId: sample.id,
                    expectedUpdatedAt: sample.updatedAt,
                    code: code.trim() || null,
                  });
                  notify("编号已更正，格位保持不变");
                  onClose();
                } catch (e) {
                  notify(e.message, "error");
                } finally {
                  setSaving(false);
                }
              }}
            >
              保存更正
            </button>
          ) : (
            <button className="primary" onClick={() => setEditing(true)}>
              <PencilLine size={16} />
              {sample.code === null ? "补录编号" : "更正编号"}
            </button>
          ))}
      </div>
      {!owned && (
        <p className="footnote">
          由 {box.operator} 的设备维护，当前为只读查看。
        </p>
      )}
    </Modal>
  );
}
function Settings({
  prefs,
  view,
  notify,
  onHelp,
  onTour,
  active,
  owned,
  onLocation,
}) {
  const timings = useTimings();
  const pendingImages = view.outbox.filter(
    (op) => op?.data?.image?.localId,
  ).length;
  const [name, setName] = useState(prefs.operator || ""),
    [token, setToken] = useState(prefs.token || "");
  return (
    <div className="settings-page">
      <section className="panel settings-panel">
        <div className="panel-heading">
          <h2>操作人</h2>
          <Users size={18} />
        </div>
        <div className="ios-group">
          <form
            className="settings-form"
            onSubmit={async (e) => {
              e.preventDefault();
              await setPrefs({ operator: name.trim() });
              notify("操作人已保存");
            }}
          >
            <label className="field">
              姓名或工号
              <input
                required
                maxLength={40}
                value={name}
                disabled={!!workspaceContext()}
                onChange={(e) => setName(e.target.value)}
                placeholder="录入记录会保留此姓名"
              />
            </label>
            <p className="footnote">录入记录与同步记录都会保留此姓名。</p>
            {!workspaceContext() && (
              <button className="primary">保存操作人</button>
            )}
          </form>
        </div>
      </section>
      <section className="panel settings-panel">
        <div className="panel-heading">
          <h2>编号规则</h2>
          <Tag size={18} />
        </div>
        <div className="ios-group">
          <CodeRules prefs={prefs} notify={notify} />
        </div>
      </section>
      <section className="panel settings-panel">
        <div className="panel-heading">
          <h2>语音与提示</h2>
          <Mic size={18} />
        </div>
        <div className="ios-group">
          <Toggle
            title="条码自动入格"
            description="识别到有效条码后立即保存；手写编号仍需核对。"
            checked={prefs.auto}
            onChange={(v) => setPrefs({ auto: v })}
          />
          <Toggle
            title="成功提示音"
            description="保存后播放短提示音；语音录入改用画面提示。"
            checked={prefs.sound}
            onChange={(v) => setPrefs({ sound: v })}
          />
          <Toggle
            title="触感反馈"
            description="切换底部导航时轻触反馈；不支持振动的设备无效果。"
            checked={prefs.haptics !== false}
            onChange={(v) => setPrefs({ haptics: v })}
          />
          <button className="setting-link" onClick={onTour}>
            <CircleHelp size={18} />
            重新查看导航教程
            <ChevronRight size={16} />
          </button>
          <button className="setting-link" onClick={onHelp}>
            <CircleHelp size={18} />
            录入操作指南
            <ChevronRight size={16} />
          </button>
        </div>
      </section>
      <section className="panel settings-panel">
        <div className="panel-heading">
          <h2>数据与同步</h2>
          <Wifi size={18} />
        </div>
        <div className="ios-group">
          <div className="connection-details">
            <span>共享服务</span>
            <b>
              {view.status === "online"
                ? "已连接"
                : view.status === "auth"
                  ? "需要登录或检查团队权限"
                  : view.status === "conflict"
                    ? "需要核对冲突"
                    : "待连接"}
            </b>
            <span>本机待同步</span>
            <b>{view.outbox.length} 条</b>
            <span>待上传图片</span>
            <b>{pendingImages ? `${pendingImages} 张` : "无"}</b>
            <span>文字识别</span>
            <b>{view.ocr ? "已启用" : "未连接"}</b>
            <span>设备编号</span>
            <b>{prefs.deviceId.slice(0, 8)}</b>
          </div>
          {!workspaceContext() && (
            <form
              className="settings-form"
              onSubmit={async (e) => {
                e.preventDefault();
                await setPrefs({ token });
                await sync();
                notify("连接设置已保存，请查看同步状态");
              }}
            >
              <label className="field">
                团队连接密钥
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  autoComplete="off"
                  placeholder="本机预览无需填写"
                />
              </label>
              <button className="secondary">
                <RefreshCw size={16} />
                保存并连接
              </button>
            </form>
          )}
          <div className="settings-actions">
            <button
              className="secondary"
              onClick={() => {
                download(
                  `CryoKeep-完整备份-${Date.now()}.json`,
                  backup(),
                  "application/json",
                );
                notify("完整备份已导出，含待同步操作与修订记录");
              }}
            >
              <Download size={16} />
              导出完整备份
            </button>
            <button
              className="secondary"
              disabled={!active || !owned}
              onClick={onLocation}
            >
              <MapPin size={16} />
              {active ? "登记本盒冰箱位置" : "未选择样本盒"}
            </button>
          </div>
          <p className="footnote">
            本机数据保存在当前浏览器中。离场前确认待同步为 0 条，并导出备份。
          </p>
        </div>
      </section>
      <section className="panel settings-panel">
        <div className="panel-heading">
          <h2>关于</h2>
          <CircleHelp size={18} />
        </div>
        <div className="ios-group">
          <div className="settings-row">
            <div>
              <strong>本次速度记录</strong>
              <p>仅记录本次打开后的最近 200 管，不包含样本编号。</p>
            </div>
            <b>{timings.length} 次</b>
          </div>
          <div className="connection-details">
            <span>解码 P50 / P95</span>
            <b>
              {percentile(timings, "decodeMs", 0.5) ?? "—"} /{" "}
              {percentile(timings, "decodeMs", 0.95) ?? "—"} ms
            </b>
            <span>本机保存 P50 / P95</span>
            <b>
              {percentile(timings, "saveMs", 0.5) ?? "—"} /{" "}
              {percentile(timings, "saveMs", 0.95) ?? "—"} ms
            </b>
          </div>
          <button
            className="secondary full-width"
            disabled={!timings.length}
            onClick={() =>
              download(
                "CryoKeep-速度记录.csv",
                timingsCSV(timings),
                "text/csv;charset=utf-8",
              )
            }
          >
            <Download size={16} />
            导出速度记录
          </button>
          <PhoneInstall notify={notify} />
          <p className="footnote">
            实时摄像头需要 HTTPS 地址，localhost
            只能在本机预览；文字识别需要连接团队服务。手机安装与速度记录仅用于本地核对。
          </p>
        </div>
      </section>
    </div>
  );
}
function PhoneInstall({ notify }) {
  const install = useInstallPrompt();
  const guide = installGuide(install.installed);
  const deviceLabel = platform.android
    ? "Android 手机"
    : platform.ios
      ? "iPhone"
      : "桌面浏览器";
  return (
    <>
      <div className="settings-row">
        <div>
          <strong>{guide.title}</strong>
          <p>
            {deviceLabel} ·{" "}
            {install.installed
              ? "从桌面图标打开即为全屏 App"
              : install.canPrompt
                ? "可一键安装到主屏幕"
                : "按下面步骤手动安装"}
          </p>
        </div>
        <b>{install.installed ? "已安装" : "未安装"}</b>
      </div>
      {!install.installed && (
        <p className="footnote">
          {guide.steps.map((step, index) => `${index + 1}. ${step}`).join(" ")}
        </p>
      )}
      {install.canPrompt && (
        <button
          className="secondary full-width"
          onClick={async () => {
            const { outcome } = await install.install();
            notify(
              outcome === "accepted"
                ? "已开始安装，完成后从桌面图标打开"
                : outcome === "dismissed"
                  ? "已取消安装，可稍后在这里重试"
                  : "当前浏览器没有弹出安装提示，请按上面的步骤手动安装",
              outcome === "accepted" ? "success" : "error",
            );
          }}
        >
          <Download size={16} />
          安装到主屏幕
        </button>
      )}
      {!install.installed && !install.canPrompt && (
        <p className="footnote">{guide.hint}</p>
      )}
    </>
  );
}
function Toggle({ title, description, checked, onChange }) {
  return (
    <div className="toggle-row">
      <div>
        <strong>{title}</strong>
        <p>{description}</p>
      </div>
      <button
        role="switch"
        aria-checked={checked}
        aria-label={title}
        className={`toggle ${checked ? "on" : ""}`}
        onClick={() => onChange(!checked)}
      >
        <span />
      </button>
    </div>
  );
}
function Location({ box, onClose, notify }) {
  const [data, setData] = useState(box.location);
  return (
    <Modal title="登记冰箱位置" subtitle={box.name} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await dispatch("SET_LOCATION", { boxId: box.id, ...data });
            notify("样本盒位置已保存");
            onClose();
          } catch (err) {
            notify(err.message, "error");
          }
        }}
      >
        {[
          ["freezer", "冰箱编号", "例如：F-02"],
          ["rack", "冻存架", "例如：R-03"],
          ["shelf", "层 / 抽屉", "例如：第 2 层"],
        ].map(([key, label, placeholder]) => (
          <label className="field" key={key}>
            {label}
            <input
              maxLength={60}
              value={data[key]}
              onChange={(e) => setData({ ...data, [key]: e.target.value })}
              placeholder={placeholder}
            />
          </label>
        ))}
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>
            取消
          </button>
          <button className="primary">保存位置</button>
        </div>
      </form>
    </Modal>
  );
}
function Conflict({ view, onClose, notify }) {
  const op = view.outbox[0],
    code = view.conflict?.code,
    [value, setValue] = useState(
      code === "BOX_NAME" ? op?.data.name : op?.data.code || "",
    ),
    [note, setNote] = useState("");
  return (
    <Modal
      title="核对同步冲突"
      subtitle="本机记录仍然保留，请先核对实物，再继续录入"
      onClose={onClose}
    >
      <div className="info-note">
        <CircleAlert size={20} />
        <p>{view.error}</p>
      </div>
      {["DUPLICATE", "BOX_NAME"].includes(code) ? (
        <>
          <label className="field">
            {code === "BOX_NAME"
              ? "更换样本盒编号（请同步更换实物标签）"
              : "更正样本编号"}
            <input value={value} onChange={(e) => setValue(e.target.value)} />
          </label>
          {code === "DUPLICATE" && (
            <label className="field">
              确为分装管时，填写重复说明
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="例如：同一样本的第 2 支分装管"
              />
            </label>
          )}
          <div className="modal-actions">
            <button className="secondary" onClick={onClose}>
              稍后处理
            </button>
            <button
              className="primary"
              disabled={!value.trim()}
              onClick={async () => {
                await resolveConflict(
                  code === "BOX_NAME"
                    ? { name: value.trim() }
                    : { code: value.trim(), duplicateNote: note.trim() },
                );
                onClose();
                notify("已提交更正，正在重新同步");
              }}
            >
              更正后重试
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="modal-copy">
            格位或归属已发生变化，继续录入可能导致实物位置不一致。请导出备份并在原设备核对；系统不会自动移动已记录的样本。
          </p>
          <button
            className="secondary full-width"
            onClick={() =>
              download(
                `CryoKeep-冲突备份-${Date.now()}.json`,
                backup(),
                "application/json",
              )
            }
          >
            <Download size={16} />
            导出本机完整备份
          </button>
        </>
      )}
    </Modal>
  );
}

function CodeRules({ prefs, notify }) {
  const [length, setLength] = useState(prefs.codeLength || ""),
    [prefix, setPrefix] = useState(prefs.codePrefix || "");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        await setPrefs({
          codeLength: length ? Number(length) : null,
          codePrefix: prefix,
        });
        notify("编号检查规则已保存");
      }}
    >
      <h3>编号检查（可选）</h3>
      <p className="footnote">
        编号有固定规则时，各手机统一设置，可拦截读错的字符或误扫其他标签。留空不限制。
      </p>
      <div className="field-row">
        <label className="field">
          固定位数
          <input
            type="number"
            min="1"
            max="120"
            value={length}
            onChange={(e) => setLength(e.target.value)}
            placeholder="不限"
          />
        </label>
        <label className="field">
          固定开头
          <input
            maxLength={60}
            value={prefix}
            onChange={(e) => setPrefix(e.target.value)}
            placeholder="例如 EP-"
          />
        </label>
      </div>
      <Toggle
        title="仅允许数字编号"
        description="开启后不接受字母、空格和标点"
        checked={!!prefs.digitsOnly}
        onChange={(v) => setPrefs({ digitsOnly: v })}
      />
      <button className="secondary">保存编号规则</button>
    </form>
  );
}
