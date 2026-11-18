import React, { useEffect, useRef, useState } from "react";
import {
  ScanLine,
  LayoutGrid,
  ChartNoAxesCombined,
  Settings2,
  Plus,
  ArrowUpRight,
  ArrowRight,
  ChevronRight,
  Download,
  Check,
  CheckCheck,
  X,
  Box,
  Snowflake,
  Wifi,
  WifiOff,
  CircleHelp,
  Search,
  Users,
  Tag,
  Undo2,
  PencilLine,
  Barcode,
  CircleAlert,
  CloudUpload,
  RefreshCw,
  LockKeyhole,
  Smartphone,
  Volume2,
  PackageCheck,
  MapPin,
  Copy,
  LoaderCircle,
  Mic,
} from "lucide-react";
import Scanner, { signalSuccess } from "./Scanner";
import BoxLibrary from "./BoxLibrary";
import BoxGrid from "./BoxGrid";
import VoiceRecorder from "./VoiceRecorder";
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
} from "./store";
import {
  boxSamples,
  nextSlot,
  slotLabel,
  csvText,
  codeKey,
} from "../shared/model.mjs";
const NAV = [
  ["scan", ScanLine, "快速录入"],
  ["boxes", LayoutGrid, "已录盒子"],
  ["stats", ChartNoAxesCombined, "数据统计"],
  ["settings", Settings2, "工作设置"],
];
const SOURCE = {
  barcode: "条码",
  handwriting: "手写",
  manual: "手动",
  blank: "空标签",
  voice: "语音",
};
const formatTime = (t) =>
  new Date(t).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
const dateLabel = new Date().toLocaleDateString("zh-CN", {
  month: "long",
  day: "numeric",
  weekday: "long",
  timeZone: "Asia/Shanghai",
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
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handler);
      document.body.style.overflow = overflow;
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
        {children}
      </section>
    </div>
  );
}
function InputModes({ mode, onChange }) {
  return (
    <div className="mode-switch input-modes">
      {[
        ["barcode", Barcode, "条码 / 二维码"],
        ["handwriting", PencilLine, "手写 / 文字"],
        ["voice", Mic, "语音录入"],
      ].map(([id, Icon, label]) => (
        <button
          key={id}
          className={mode === id ? "selected" : ""}
          aria-pressed={mode === id}
          onClick={() => onChange(id)}
        >
          <Icon size={18} />
          {label}
        </button>
      ))}
    </div>
  );
}
function Pill({ children, tone = "green" }) {
  return <span className={`pill ${tone}`}>{children}</span>;
}
export default function App() {
  const view = useStore(),
    { state, prefs, outbox } = view;
  const [tab, setTab] = useState("scan"),
    [mode, setMode] = useState("barcode"),
    [modal, setModal] = useState(null),
    [toast, setToast] = useState(null),
    [manual, setManual] = useState(""),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("all"),
    [busy, setBusy] = useState(false);
  const lock = useRef(false),
    toastTimer = useRef(),
    manualInput = useRef();
  const notify = (text, type = "success") => {
    clearTimeout(toastTimer.current);
    setToast({ text, type });
    toastTimer.current = setTimeout(() => setToast(null), 4500);
  };
  useEffect(() => {
    initialize();
  }, []);
  const active = state.boxes.find((b) => b.id === view.activeId),
    samples = active ? boxSamples(state, active.id) : [],
    next = active ? nextSlot(state, active) : 0,
    owned = active?.ownerDeviceId === prefs.deviceId;
  const filled = state.boxes.filter((b) => b.completedAt).length,
    blanks = state.samples.filter((s) => s.code === null).length;
  const online = view.status === "online",
    hasConflict = view.status === "conflict",
    canRecognizeText = view.status !== "auth" && !!view.ocr;
  const pendingIds = new Set(
    outbox
      .filter((o) => ["ADD_SAMPLE", "EDIT_SAMPLE"].includes(o.type))
      .map((o) => o.data.id || o.data.sampleId),
  );
  const exportCSV = (box) => {
    const data = box
      ? { ...state, boxes: [box], samples: boxSamples(state, box.id) }
      : state;
    download(
      `CryoKeep-${box?.name || "全部样本"}-${new Date().toISOString().slice(0, 10)}.csv`,
      csvText(data),
      "text/csv;charset=utf-8",
    );
    notify("已导出样本记录（包含本机待同步记录）");
  };
  const openNew = () => setModal({ type: "new" });
  async function record(code, source, duplicateNote = "", timing = {}, target) {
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
      notify("请新建自己的盒子，或使用原设备继续录入", "error");
      return false;
    }
    if (next === null) {
      setModal({ type: "full", box: active });
      return false;
    }
    lock.current = true;
    setBusy(true);
    try {
      const started = performance.now();
      await dispatch("ADD_SAMPLE", {
        id: crypto.randomUUID(),
        boxId: active.id,
        slot: next,
        code,
        source,
        duplicateNote,
      });
      addTiming({
        source,
        ...timing,
        saveMs: Math.round(performance.now() - started),
      });
      // AudioContext creation/closing can interrupt iOS speech capture.
      signalSuccess(prefs.sound && source !== "voice");
      setManual("");
      if (next === active.rows * active.cols - 1)
        setModal({ type: "full", box: active });
      else setModal(null);
      return true;
    } catch (e) {
      if (e.code === "DUPLICATE")
        setModal({
          type: "duplicate",
          code,
          source,
          target,
          details: e.details,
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
  return (
    <div className={`app-shell ${tab === "scan" ? "scan-workspace" : ""}`}>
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
            <LayoutGrid size={25} />
          </div>
          <div>
            <strong>冻存助手</strong>
            <span>CRYOKEEP</span>
          </div>
        </a>
        <div className="workspace-label">样本管理工作台</div>
        <nav>
          {NAV.map(([id, Icon, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={tab === id ? "nav-active" : ""}
            >
              <Icon size={20} />
              <span>{label}</span>
              {id === "scan" && <span className="nav-dot" />}
              {id === "boxes" && (
                <span className="nav-count">{state.boxes.length}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-note">
          <Snowflake size={22} />
          <strong>专注眼前的这一管。</strong>
          <p>
            编号、格位、记录，
            <br />
            剩下的交给冻存助手。
          </p>
          <span>MADE FOR THE LAB</span>
        </div>
        <button
          className="sidebar-help"
          onClick={() => setModal({ type: "help" })}
        >
          <CircleHelp size={18} />
          录入操作指南
          <ArrowUpRight size={15} />
        </button>
        <button className="profile" onClick={() => setTab("settings")}>
          <div className="avatar">{prefs.operator?.slice(0, 1) || "我"}</div>
          <div>
            <strong>{prefs.operator || "设置操作人"}</strong>
            <small>独立录入 · 团队协作</small>
          </div>
          <Settings2 size={16} />
        </button>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            <span>工作台</span>
            <ChevronRight size={14} />
            <strong>{NAV.find((n) => n[0] === tab)[2]}</strong>
          </div>
          <div className="topbar-right">
            <span className="date-label">{dateLabel}</span>
            <button
              className={`sync-indicator ${online ? "" : "warning"}`}
              onClick={() =>
                hasConflict
                  ? setModal({ type: "conflict" })
                  : view.status === "auth"
                    ? setTab("settings")
                    : sync()
              }
            >
              {online ? (
                <span className="status-dot" />
              ) : view.status === "syncing" ? (
                <RefreshCw size={14} className="spin" />
              ) : (
                <WifiOff size={14} />
              )}
              <span>
                {hasConflict
                  ? "同步需核对"
                  : view.status === "auth"
                    ? "连接团队"
                    : outbox.length
                      ? `${outbox.length} 条待同步`
                      : online
                        ? "已同步"
                        : "本机保存"}
              </span>
            </button>
            <span className="top-avatar">
              {prefs.operator?.slice(0, 1) || "我"}
            </span>
          </div>
        </header>
        <main>
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                {tab === "scan"
                  ? "SCAN. PLACE. KEEP."
                  : tab === "boxes"
                    ? "EVERY SAMPLE, IN PLACE."
                    : tab === "stats"
                      ? "YOUR WORK, AT A GLANCE."
                      : "READY FOR THE COLD ROOM."}
              </div>
              <h1>
                {tab === "scan"
                  ? "快速录入"
                  : tab === "boxes"
                    ? "已录盒子"
                    : tab === "stats"
                      ? "数据统计"
                      : "工作设置"}
                <span className="heading-dot">.</span>
              </h1>
              <p>
                {tab === "scan"
                  ? "扫码识别，依次入盒。让样本整理更有序。"
                  : tab === "boxes"
                    ? "点开盒图查看管号，输入部分号码快速定位。"
                    : tab === "stats"
                      ? "查看整理进度、录入方式与团队工作量。"
                      : "设置你的工作身份与录入偏好。"}
              </p>
            </div>
            <div className="heading-actions">
              {tab !== "settings" && (
                <button
                  className="secondary"
                  aria-label="导出数据"
                  onClick={() => exportCSV()}
                >
                  <Download size={16} />
                  <span>导出数据</span>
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
          {hasConflict && (
            <div className="banner danger">
              <CircleAlert size={18} />
              <span>记录保存在本机，但同步需要核对：{view.error}</span>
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
          {tab === "scan" && (
            <>
              <div className="stat-strip">
                <Stat
                  icon={Tag}
                  label="已录入样本"
                  value={state.samples.length}
                  unit="管"
                  note="全部样本记录"
                />
                <Stat
                  icon={PackageCheck}
                  label="已完成盒子"
                  value={filled}
                  unit="盒"
                  note={`共 ${state.boxes.length} 个样本盒`}
                />
                <Stat
                  icon={CircleAlert}
                  label="空标签待核对"
                  value={blanks}
                  unit="管"
                  note={blanks ? "可在格位中补录编号" : "保持每一管信息完整"}
                  amber
                />
                <Stat
                  icon={CloudUpload}
                  label="同步状态"
                  value={outbox.length}
                  unit="条待同步"
                  note={online ? "记录已保存至共享服务" : "本机记录持续保存"}
                />
              </div>
              {mode === "voice" ? (
                <div className="voice-workspace">
                  <InputModes mode={mode} onChange={setMode} />
                  <VoiceRecorder
                    key={active?.id || "new"}
                    box={active}
                    samples={samples}
                    next={next}
                    owned={owned}
                    blocked={!!modal || hasConflict}
                    busy={busy}
                    onRecord={(code, target) =>
                      record(code, "voice", "", {}, target)
                    }
                    onNew={openNew}
                    onBoxes={() => setTab("boxes")}
                    initialLanguage={prefs.voiceLang || "zh-CN"}
                    onLanguageChange={(voiceLang) => setPrefs({ voiceLang })}
                    onCell={openCell}
                  />
                </div>
              ) : (
                <div className="scan-layout compact-scan-layout">
                  <section className="panel scanner-panel">
                    <div className="panel-heading">
                      <div className="section-title">
                        <span className="step-badge">01</span>
                        <h2>识别样本</h2>
                      </div>
                      <div className="scanner-heading-actions">
                        <Pill tone="neutral">
                          <span className="tiny-dot" />
                          {mode === "handwriting"
                            ? "识别后确认"
                            : prefs.auto
                              ? "连续录入"
                              : "确认录入"}
                        </Pill>
                      </div>
                    </div>
                    <InputModes mode={mode} onChange={setMode} />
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
                      actions={
                        <div className="scan-actions">
                          <button
                            className="blank-button"
                            disabled={
                              !active ||
                              !owned ||
                              next === null ||
                              busy ||
                              hasConflict
                            }
                            onClick={() => record(null, "blank")}
                          >
                            <Tag size={19} />
                            <span>空标签</span>
                          </button>
                          <button
                            className="undo-button"
                            disabled={
                              !samples.length || !owned || busy || hasConflict
                            }
                            onClick={() =>
                              setModal({
                                type: "undo",
                                sample: samples.at(-1),
                                box: active,
                              })
                            }
                          >
                            <Undo2 size={18} />
                            撤销上一管
                          </button>
                        </div>
                      }
                      manualAction={
                        <button
                          className="mobile-manual"
                          disabled={
                            !active ||
                            !owned ||
                            next === null ||
                            busy ||
                            hasConflict
                          }
                          onClick={() =>
                            setModal({
                              type: "confirm",
                              code: "",
                              source: "manual",
                            })
                          }
                        >
                          <PencilLine size={16} />
                          手动输入
                        </button>
                      }
                    />
                    {mode === "handwriting" && (
                      <p className="ocr-note">
                        <CircleAlert size={14} />
                        {canRecognizeText
                          ? "文字对准后自动识别，核对编号后确认入格。"
                          : "文字识别尚未连接，可先手动输入。"}
                      </p>
                    )}
                    <form
                      className="manual-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (manual.trim()) record(manual.trim(), "manual");
                      }}
                    >
                      <label htmlFor="manual-code">
                        也可以手动输入编号 <span>保留前导零及原始字符</span>
                      </label>
                      <div className="input-action">
                        <input
                          ref={manualInput}
                          id="manual-code"
                          value={manual}
                          onChange={(e) => setManual(e.target.value)}
                          placeholder="输入样本编号，回车录入"
                          autoComplete="off"
                          autoCapitalize="off"
                          maxLength={120}
                          disabled={
                            !active ||
                            !owned ||
                            next === null ||
                            busy ||
                            hasConflict
                          }
                        />
                        <button
                          type="submit"
                          className="primary"
                          disabled={
                            !manual.trim() ||
                            busy ||
                            hasConflict ||
                            !owned ||
                            next === null
                          }
                        >
                          <ArrowRight size={20} />
                          <span className="sr-only">录入编号</span>
                        </button>
                      </div>
                    </form>
                    <div className="hint">
                      <CheckCheck size={15} />
                      <span>
                        每管即时保存{prefs.sound ? " · 成功提示音" : ""} ·
                        自动切换下一格
                      </span>
                    </div>
                  </section>
                  <section className="panel placement-panel">
                    <div className="panel-heading">
                      <div className="section-title">
                        <span className="step-badge">02</span>
                        <h2>盒内位置</h2>
                      </div>
                      <button
                        className="text-button"
                        onClick={() => setTab("boxes")}
                      >
                        切换盒子
                        <ChevronRight size={15} />
                      </button>
                    </div>
                    {active ? (
                      <>
                        <div className="box-summary">
                          <div className="box-icon">
                            <Box size={21} />
                          </div>
                          <div>
                            <h3>{active.name}</h3>
                            <p>
                              {active.rows} × {active.cols} 格 ·{" "}
                              {active.operator}
                            </p>
                          </div>
                          <Pill tone={active.completedAt ? "green" : "neutral"}>
                            {active.completedAt ? "已装满" : "录入中"}
                          </Pill>
                          <button
                            className="rack-switch text-button"
                            onClick={() => setTab("boxes")}
                            aria-label="切换盒子"
                          >
                            换盒
                            <ChevronRight size={14} />
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="box-summary">
                          <div className="box-icon">
                            <Box size={21} />
                          </div>
                          <div>
                            <h3>准备好第一盒</h3>
                            <p>默认 9 × 9 格，可自定义尺寸</p>
                          </div>
                        </div>
                        <button className="primary start-box" onClick={openNew}>
                          <Plus size={16} />
                          开始第一盒
                        </button>
                      </>
                    )}
                    <div className="grid-topline">
                      <span>
                        <span className="orientation-mark" />
                        盒盖标记朝上 · 左上角为 A1
                      </span>
                      <span>
                        {active ? `${active.rows} × ${active.cols}` : "9 × 9"}
                      </span>
                    </div>
                    <div className="rack-layout">
                      <BoxGrid
                        box={active}
                        fit={{ height: 300, cell: 32 }}
                        samples={samples}
                        next={active ? next : 0}
                        current={samples.at(-1)?.slot}
                        onCell={active ? openCell : undefined}
                      />
                      <aside
                        className="rack-readout"
                        aria-live="polite"
                        aria-atomic="true"
                      >
                        <div className="coordinate-current">
                          <span>当前</span>
                          <strong>
                            {samples.length
                              ? slotLabel(samples.at(-1).slot, active.cols)
                              : "—"}
                          </strong>
                          <small>
                            {samples.length
                              ? `第 ${samples.length} 管`
                              : "待录入"}
                          </small>
                        </div>
                        <div className="coordinate-next">
                          <span>{next === null ? "状态" : "待录"}</span>
                          <b>
                            {next === null
                              ? "已满"
                              : slotLabel(next, active?.cols || 9)}
                          </b>
                        </div>
                        <div className="rack-capacity">
                          <b>
                            {samples.length}
                            <span>
                              {" "}
                              / {active ? active.rows * active.cols : 81}
                            </span>
                          </b>
                          <small>已保存</small>
                        </div>
                      </aside>
                    </div>
                    {samples.length > 0 && (
                      <div
                        className={`rack-last-sample${samples.at(-1).code == null ? " is-blank" : ""}`}
                      >
                        <span>已录编号</span>
                        <Check size={14} />
                        <b>{samples.at(-1).code ?? "空标签 · 待补录"}</b>
                      </div>
                    )}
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
                        <i className="legend-next" />
                        待录
                      </span>
                    </div>
                    {active && (
                      <button
                        className="rack-view-button"
                        onClick={() =>
                          setModal({
                            type: "viewbox",
                            box: active,
                            focusSlot: samples.at(-1)?.slot,
                          })
                        }
                      >
                        <LayoutGrid size={14} />
                        放大盒图
                      </button>
                    )}
                    <div className="box-progress">
                      <div>
                        <span>装盒进度</span>
                        <b>
                          {samples.length}
                          <span>
                            {" "}
                            / {active ? active.rows * active.cols : 81} 管
                          </span>
                        </b>
                      </div>
                      <progress
                        max={active ? active.rows * active.cols : 81}
                        value={samples.length}
                      />
                    </div>
                    {active?.completedAt && (
                      <button className="primary full-width" onClick={openNew}>
                        新建下一盒
                        <ArrowRight size={16} />
                      </button>
                    )}
                  </section>
                </div>
              )}
              <section className="panel recent-panel">
                <div className="panel-heading">
                  <div className="section-title">
                    <h2>最近录入</h2>
                    <span className="count-badge">{samples.length}</span>
                  </div>
                  <span className="subtle">
                    {active
                      ? `${active.name} · 最近 6 管`
                      : "录入后自动显示记录"}
                  </span>
                </div>
                <SampleTable
                  samples={samples.slice(-6).reverse()}
                  state={state}
                  pendingIds={pendingIds}
                  onSelect={(s) =>
                    setModal({ type: "sample", sample: s, box: active })
                  }
                />
              </section>
            </>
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
            />
          )}
          {tab === "stats" && (
            <>
              <div className="stat-strip">
                <Stat
                  icon={Tag}
                  label="累计录入"
                  value={state.samples.length}
                  unit="管"
                  note="含空标签样本"
                />
                <Stat
                  icon={Box}
                  label="样本盒总数"
                  value={state.boxes.length}
                  unit="盒"
                  note={`${filled} 盒已完成`}
                />
                <Stat
                  icon={CircleAlert}
                  label="待核对样本"
                  value={blanks}
                  unit="管"
                  note="空标签待补录"
                  amber
                />
                <Stat
                  icon={Users}
                  label="参与操作人"
                  value={new Set(state.boxes.map((b) => b.operator)).size}
                  unit="人"
                  note="按操作人姓名统计"
                />
              </div>
              <div className="stats-layout">
                <section className="panel chart-panel">
                  <div className="panel-heading">
                    <h2>录入方式</h2>
                    <Pill tone="neutral">累计</Pill>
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
                    手写编号需确认后入库；空标签计入占用格位。
                  </p>
                </section>
                <section className="panel chart-panel">
                  <div className="panel-heading">
                    <h2>团队进度</h2>
                    <Users size={19} />
                  </div>
                  {[...new Set(state.boxes.map((b) => b.operator))].map(
                    (name) => (
                      <div className="team-row" key={name}>
                        <div className="avatar">{name.slice(0, 1)}</div>
                        <div>
                          <strong>{name}</strong>
                          <small>
                            {
                              state.boxes.filter(
                                (b) => b.operator === name && b.completedAt,
                              ).length
                            }{" "}
                            盒已完成
                          </small>
                        </div>
                        <b>
                          {
                            state.samples.filter((s) => s.operator === name)
                              .length
                          }
                          <small> 管</small>
                        </b>
                      </div>
                    ),
                  )}
                  {!state.boxes.length && (
                    <Empty text="开始录入后，这里会显示团队进度" />
                  )}
                  <p className="footnote">
                    连接同一个共享服务，即可看到各设备的记录。
                  </p>
                </section>
              </div>
              <section className="panel recent-panel">
                <div className="panel-heading">
                  <h2>待补录的空标签</h2>
                  <Pill tone="amber">{blanks} 管</Pill>
                </div>
                <SampleTable
                  samples={state.samples.filter((s) => s.code === null)}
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
            </>
          )}
          {tab === "settings" && (
            <Settings
              prefs={prefs}
              view={view}
              notify={notify}
              onHelp={() => setModal({ type: "help" })}
              onLocation={() =>
                active
                  ? setModal({ type: "location", box: active })
                  : notify("请先选择一个样本盒", "error")
              }
              active={active}
              owned={owned}
            />
          )}
          <footer>
            <span>
              <span className="footer-mark">✳</span> CRYOKEEP{" "}
              <span className="footer-divider">/</span> 每一管，都有迹可循
            </span>
            <span>本机优先保存 · 逐管有据可查</span>
          </footer>
        </main>
      </div>
      <nav className="mobile-nav">
        {NAV.map(([id, Icon, label]) => (
          <button
            key={id}
            className={tab === id ? "active" : ""}
            onClick={() => setTab(id)}
          >
            <Icon size={22} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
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
            notify("新盒已建立，从 A1 开始录入");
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
            record(modal.code, modal.source, note, {}, modal.target)
          }
        />
      )}
      {modal?.type === "full" && (
        <Modal
          title="这一盒，整理完成！"
          subtitle={`${modal.box.name} · ${modal.box.rows * modal.box.cols} 管已保存到本机`}
          onClose={() => setModal(null)}
        >
          <div className="completed-illustration">
            <PackageCheck size={56} />
          </div>
          <p className="modal-copy">
            请核对最后一管的位置，盖好盒盖并贴上盒子编号。
            {outbox.length
              ? "还有记录等待同步，请保持本机记录。"
              : "记录已同步至共享服务。"}
          </p>
          <div className="modal-actions">
            <button className="secondary" onClick={() => exportCSV(modal.box)}>
              <Download size={16} />
              导出本盒
            </button>
            <button className="primary" onClick={openNew}>
              开始下一盒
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
            <strong>{modal.sample.code ?? "空标签"}</strong>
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
          title="冷库录入，四步完成"
          subtitle="首次进场前，建议用一个空盒试录几管"
          onClose={() => setModal(null)}
        >
          <div className="help-steps">
            {[
              [
                "01",
                "认准盒子方向",
                "盒盖标记朝上，以左上角为 A1。每个人在自己的手机上新建一盒。",
              ],
              [
                "02",
                "识别编号",
                "条码模式自动录入；文字请切到「手写 / 文字」，对准后自动识别，核对并确认入格。空标签点击快捷按钮。",
              ],
              [
                "03",
                "按提示放管",
                "听到成功提示音后，放入网格中最亮的当前格。右侧显示当前坐标，虚线加号是待录格；空标签以琥珀色和问号标记。",
              ],
              [
                "04",
                "满盒后换盒",
                "最后一管保存后会提示完成，贴好盒号，再新建下一盒。",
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
              断网仍可扫码、手动和空标签录入。恢复连接后自动同步。文字识别需要连接
              Mac 服务；请勿清除浏览器数据。
            </p>
          </div>
          <button className="primary full-width" onClick={() => setModal(null)}>
            开始整理
            <ArrowRight size={16} />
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
    <div className="empty-state">
      <ScanLine size={28} />
      <p>{text || "还没有录入记录，开始扫描第一管吧"}</p>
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
            <th>盒子 / 格位</th>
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
                    {s.code ?? "空标签 · 待补录"}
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
      subtitle="先填写实物盒的名称，再从 A1 开始逐行放管"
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
          盒子名称（必填）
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
            ? "这个盒名已存在，请为新盒填写不同的名称。"
            : "每一盒都需单独命名，请与盒子上的标签保持一致。"}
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
        <label className="field">盒子规格</label>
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
            点格子查看管号<span>{box.completedAt ? "已完成" : "录入中"}</span>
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
            <strong>
              {selected ? (selected.code ?? "空标签 · 待补录") : "尚未放管"}
            </strong>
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
              <strong>{sample.code ?? "空标签 · 待补录"}</strong>
              <ChevronRight size={15} />
            </button>
          ))}
        </div>
      ) : (
        <p className="box-detail-empty">这个盒子还没有录入样本。</p>
      )}
      <div className="box-detail-actions">
        <button className="secondary" onClick={onClose}>
          返回盒子列表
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
        <span>{sample.code === null ? "空标签 · 待核对" : "样本编号"}</span>
        <strong>{sample.code ?? "暂无编号"}</strong>
      </div>
      <dl className="details-list">
        <div>
          <dt>录入方式</dt>
          <dd>{SOURCE[sample.source]}</dd>
        </div>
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
        <label className="field">
          更正编号
          <input
            maxLength={120}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="留空表示空标签"
          />
        </label>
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
function Settings({ prefs, view, notify, onHelp, active, owned, onLocation }) {
  const timings = useTimings();
  const [name, setName] = useState(prefs.operator || ""),
    [token, setToken] = useState(prefs.token || "");
  return (
    <div className="settings-layout">
      <section className="panel settings-panel">
        <div className="panel-heading">
          <h2>我的工作身份</h2>
          <Users size={19} />
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await setPrefs({ operator: name.trim() });
            notify("操作人已保存");
          }}
        >
          <label className="field">
            操作人姓名 / 工号
            <input
              required
              maxLength={40}
              value={name}
              disabled={!!workspaceContext()}
              onChange={(e) => setName(e.target.value)}
              placeholder="录入记录会保留此姓名"
            />
          </label>
          {!workspaceContext() && <button className="primary">保存身份</button>}
        </form>
        <div className="settings-divider" />
        <h3>录入偏好</h3>
        <Toggle
          title="条码自动入格"
          description="识别到有效条码后立即保存；手写仍需核对"
          checked={prefs.auto}
          onChange={(v) => setPrefs({ auto: v })}
        />
        <Toggle
          title="成功提示音"
          description="扫码保存后播放短音；语音录入使用画面提示，避免打断收音"
          checked={prefs.sound}
          onChange={(v) => setPrefs({ sound: v })}
        />
        <div className="settings-divider" />
        <CodeRules prefs={prefs} notify={notify} />
        <div className="settings-divider" />
        <button className="setting-link" onClick={onHelp}>
          <CircleHelp size={19} />
          查看录入操作指南
          <ChevronRight size={16} />
        </button>
      </section>
      <section className="panel settings-panel">
        <div className="panel-heading">
          <h2>团队连接与数据</h2>
          <Wifi size={19} />
        </div>
        <p className="modal-copy">
          团队成员打开同一个服务地址，各自新建样本盒。记录每 4
          秒刷新，断网期间在本机保存。
        </p>
        {!workspaceContext() && (
          <form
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
            <button className="primary">
              <RefreshCw size={16} />
              保存并连接
            </button>
          </form>
        )}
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
          <span>文字识别</span>
          <b>{view.ocr ? "Mac 本地识别已启用" : "未连接"}</b>
          <span>设备编号</span>
          <b>{prefs.deviceId.slice(0, 8)}</b>
        </div>
        <button
          className="secondary full-width"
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
        <p className="footnote">
          本机数据保存在当前浏览器中。请勿清除浏览器数据；离场前确认待同步为
          0，并导出备份。
        </p>
      </section>
      <section className="panel settings-panel">
        <div className="panel-heading">
          <h2>冰箱位置</h2>
          <Snowflake size={20} />
        </div>
        <p className="modal-copy">
          先登记盒子所在的冰箱、架和层，导出表格时一并带出。现有冰箱管理系统的自动对接尚未连接。
        </p>
        <button
          className="secondary"
          disabled={!active || !owned}
          onClick={onLocation}
        >
          <MapPin size={16} />
          {active ? `登记 ${active.name} 的位置` : "请先选择样本盒"}
        </button>
      </section>
      <section className="panel settings-panel">
        <div className="panel-heading">
          <h2>本次速度记录</h2>
          <ScanLine size={20} />
        </div>
        <p className="modal-copy">
          用于真实手机试录。仅记录本次打开后的最近 200 管，不包含样本编号。
        </p>
        <div className="connection-details">
          <span>已记录操作</span>
          <b>{timings.length} 次</b>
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
        <p className="footnote">
          解码值是成功帧的处理耗时；不包含对焦、进入画面前后的等待及人工确认。整体速度仍需实物连续试录验证。
        </p>
      </section>
      <section className="panel settings-panel">
        <div className="panel-heading">
          <h2>手机安装</h2>
          <Smartphone size={20} />
        </div>
        <p className="modal-copy">
          在手机浏览器中打开团队的 HTTPS
          地址，通过浏览器菜单“添加到主屏幕”，即可像 App 一样打开。
        </p>
        <p className="footnote">
          手机实时摄像头需要受信任的 HTTPS。当前电脑的 localhost
          地址只能在本机预览。
        </p>
      </section>
    </div>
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
            notify("盒子位置已保存");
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
              ? "更换盒子编号（请同步更换实物标签）"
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
