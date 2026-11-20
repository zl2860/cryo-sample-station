import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Mic,
  MicOff,
  RotateCcw,
  PencilLine,
  Check,
  Plus,
  Pause,
  LoaderCircle,
} from "lucide-react";
import BoxGrid from "./BoxGrid";
import { slotLabel } from "../shared/model.mjs";
import { VoiceInput } from "../shared/voice-input.mjs";

export default function VoiceRecorder({
  box,
  samples,
  next,
  owned,
  blocked,
  busy,
  onRecord,
  onNew,
  onCell,
  onBoxes,
  initialLanguage = "zh-CN",
  onLanguageChange,
}) {
  const [draft, setDraft] = useState({
    phase: "idle",
    code: "",
    raw: "",
    warning: "",
    error: "",
    final: false,
    micActive: false,
  });
  const [editing, setEditing] = useState(false);
  const [awaitTap, setAwaitTap] = useState(false);
  const [lang, setLang] = useState(initialLanguage);
  const [connector, setConnector] = useState(null);
  const session = useRef(null),
    stage = useRef(null),
    bubble = useRef(null),
    input = useRef(null);
  const mounted = useRef(false),
    saving = useRef(false),
    started = useRef(false),
    previousSlot = useRef(next),
    resumeNext = useRef(false);
  const Recognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;
  const available = !!Recognition && window.isSecureContext;
  // iOS Safari only reliably starts listening from a user tap; after each tube
  // we stop and ask for one tap instead of silently auto-starting a dead mic.
  const ios =
    typeof navigator !== "undefined" &&
    (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
  const full = next === null;
  const current = full ? samples.at(-1)?.slot : next;
  const coordinate =
    box && current != null ? slotLabel(current, box.cols) : "A1";
  const disabled = !box || !owned || full || blocked;
  const last = samples.at(-1);
  const gridFit = useMemo(
    () => ({
      height: box?.rows > 10 || box?.cols > 10 ? 320 : 280,
      cell: 34,
    }),
    [box?.rows, box?.cols],
  );
  const canConfirm =
    !disabled &&
    !busy &&
    !!draft.code.trim() &&
    !draft.warning &&
    draft.code.trim().length <= 120;

  useEffect(() => {
    mounted.current = true;
    session.current = new VoiceInput({
      createRecognition: () => new Recognition(),
      onChange: setDraft,
    });
    const pause = () => {
      if (document.hidden) session.current.pause();
    };
    document.addEventListener("visibilitychange", pause);
    return () => {
      mounted.current = false;
      session.current.destroy();
      document.removeEventListener("visibilitychange", pause);
    };
  }, []);

  useLayoutEffect(() => {
    if (previousSlot.current !== next) {
      previousSlot.current = next;
      setEditing(false);
      resumeNext.current = started.current && !full;
      if (full || !started.current) session.current?.reset();
    }
    if (disabled) session.current?.pause();
    else if (resumeNext.current) {
      resumeNext.current = false;
      if (ios) {
        session.current?.next();
        setAwaitTap(true);
      } else session.current?.advance();
    }
  }, [next, disabled, full]);

  useEffect(() => {
    if (!draft.micActive) return;
    let alive = true,
      lock;
    navigator.wakeLock
      ?.request("screen")
      .then((value) => {
        if (alive) lock = value;
        else value.release();
      })
      .catch(() => {});
    return () => {
      alive = false;
      lock?.release();
    };
  }, [draft.micActive]);

  useLayoutEffect(() => {
    if (!stage.current || !bubble.current) return;
    const measure = () => {
      const cell = stage.current.querySelector('[aria-current="step"]');
      if (!cell) {
        setConnector(null);
        return;
      }
      const root = stage.current.getBoundingClientRect();
      const rect = cell.getBoundingClientRect();
      const target = bubble.current.getBoundingClientRect();
      const x = rect.x + rect.width / 2 - root.x,
        y = rect.bottom - root.y + 1;
      const outer = x < root.width / 2 ? 3 : root.width - 3;
      const end = x < root.width / 2 ? 26 : root.width - 26;
      const bottom = target.top - root.y;
      setConnector({
        path: `M ${x} ${y} H ${outer} V ${bottom - 10} H ${end} V ${bottom}`,
        x,
        y,
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(stage.current);
    measure();
    return () => observer.disconnect();
  }, [current, box?.rows, box?.cols]);

  const start = () => {
    if (disabled || busy || !available) return;
    started.current = true;
    setAwaitTap(false);
    setEditing(false);
    session.current.lang = lang;
    session.current.retry();
  };
  const edit = () => {
    if (disabled || busy) return;
    session.current.pause();
    session.current.edit(draft.code);
    setEditing(true);
    requestAnimationFrame(() => input.current?.focus());
  };
  const confirm = async () => {
    if (!canConfirm || saving.current) return;
    saving.current = true;
    const code = session.current.freeze().trim();
    setEditing(false);
    try {
      const saved = await onRecord(code, { boxId: box.id, slot: next });
      if (mounted.current && !saved) session.current.pause();
    } finally {
      saving.current = false;
    }
  };
  const listening = draft.phase === "listening" || draft.phase === "starting";
  const microphoneOn = draft.micActive || draft.phase === "starting";
  const status = full
    ? "本盒已录满"
    : busy
      ? "正在保存"
      : editing
        ? "编辑中 · 待确认"
        : draft.code
          ? draft.final
            ? "已识别 · 待确认"
            : "识别中 · 可确认"
          : draft.phase === "starting"
            ? "收音准备中"
            : draft.micActive
              ? "正在听 · 未录入"
              : "未录入";

  return (
    <section className="voice-recorder panel" aria-label="语音录入工作台">
      <div className="voice-heading">
        <div>
          <h2>语音录入</h2>
          <span className="voice-heading-note">
            {box ? `${box.rows} × ${box.cols} 格 · 编号确认后入格` : "编号确认后入格"}
          </span>
        </div>
      </div>
      <div className="voice-map-stage" ref={stage}>
        <BoxGrid
          box={box}
          samples={samples}
          next={next}
          current={current}
          onCell={box ? onCell : undefined}
          fit={gridFit}
        />
        <div
          ref={bubble}
          className={`voice-bubble ${draft.code ? "has-code" : ""}`}
        >
          <div className="voice-bubble-heading">
            <strong>{coordinate}</strong>
            <span>第 {(current ?? 0) + 1} 格</span>
            <b className={listening ? "is-listening" : ""}>{status}</b>
          </div>
          {full ? (
            <div className="voice-code">{last?.code ?? "空标签"}</div>
          ) : editing ? (
            <input
              ref={input}
              className="voice-code-input"
              aria-label="语音编号"
              value={draft.code}
              maxLength={120}
              onChange={(e) => session.current.edit(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  confirm();
                }
              }}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
            />
          ) : (
            <div
              className={`voice-code ${!draft.code ? "is-empty" : ""}`}
              aria-live="polite"
              aria-atomic="true"
            >
              {draft.code ||
                (draft.phase === "starting"
                  ? "正在连接麦克风…"
                  : draft.micActive
                    ? "请读出这一管的编号"
                    : "等待语音输入")}
            </div>
          )}
          {!full && draft.raw && (
            <div className="voice-transcript">听到：{draft.raw}</div>
          )}
          {!full && !draft.code && (
            <div className="voice-reading-hint">
              逐位读数字，字母按字母名读 · 如 A B 零零幺二
            </div>
          )}
          {draft.warning && (
            <p className="voice-warning" role="alert">
              {draft.warning}
            </p>
          )}
        </div>
      </div>
      <div className="voice-actions">
        <button
          className="secondary"
          onClick={start}
          disabled={disabled || busy || !available}
        >
          <RotateCcw size={20} />
          重录
        </button>
        <button
          className="secondary"
          onClick={edit}
          disabled={disabled || busy}
        >
          <PencilLine size={20} />
          编辑
        </button>
        <button className="primary" onClick={confirm} disabled={!canConfirm}>
          {busy ? (
            <LoaderCircle size={20} className="spin" />
          ) : (
            <Check size={22} />
          )}
          确认
        </button>
      </div>
      {awaitTap && !draft.micActive && !draft.code && (
        <p className="voice-next-hint" role="status">
          已保存上一管 · 点「继续收音」开始录下一管
        </p>
      )}
      {!box ? (
        <button className="primary voice-start" onClick={onNew}>
          <Plus size={20} />
          命名并开始新盒
        </button>
      ) : full ? (
        <button className="primary voice-start" onClick={onNew}>
          <Plus size={20} />
          开始下一盒
        </button>
      ) : !owned ? (
        <p className="voice-warning">请使用自己创建的样本盒录入。</p>
      ) : (
        <div className="voice-controls">
          <button
            className={microphoneOn ? "secondary" : "primary"}
            onClick={microphoneOn ? () => session.current.pause() : start}
            disabled={disabled || busy || !available}
          >
            {microphoneOn ? <Pause size={18} /> : <Mic size={18} />}
            {microphoneOn
              ? "暂停收音"
              : draft.code
                ? "重新收音"
                : started.current
                  ? "继续收音"
                  : "开启语音"}
          </button>
          <label>
            <span className="sr-only">语音识别语言</span>
            <select
              aria-label="语音识别语言"
              value={lang}
              disabled={busy}
              onChange={(e) => {
                setLang(e.target.value);
                session.current.lang = e.target.value;
                onLanguageChange?.(e.target.value);
                session.current.pause();
              }}
            >
              <option value="zh-CN">中文 / 数字</option>
              <option value="en-US">English / 字母</option>
            </select>
          </label>
        </div>
      )}
      {draft.error && (
        <p className="voice-warning" role="alert">
          {draft.error}
        </p>
      )}
      {!available && (
        <p className="voice-warning">
          <MicOff size={16} />
          当前浏览器不支持语音识别，请用 iPhone Safari 打开 HTTPS
          地址；也可点编辑输入。
        </p>
      )}
      <div className={`voice-speed-note ${draft.micActive ? "is-live" : ""}`}>
        {draft.micActive ? "正在连续收音" : "尚未开始收音"}
        <span>编号显示正确后点「确认」入格</span>
      </div>
      {last && !full && (
        <p className="voice-last">
          <Check size={14} />
          已保存 {slotLabel(last.slot, box.cols)}
          <b>{last.code ?? "空标签"}</b>
        </p>
      )}
    </section>
  );
}
