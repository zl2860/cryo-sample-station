import React, { useCallback, useEffect, useRef, useState } from "react";
import { Snowflake, RefreshCw, LogOut, X } from "lucide-react";
import "./platform.css";

/* 平台运营后台：浅色、信息密集、面向平台运营人员。
   接口契约见 docs/PLATFORM-API.md，视觉令牌与文案规则见 DESIGN.md §2.1 / §3。 */

const DAY = 86400000;
const PLAN_LABELS = {
  trial: "试用版",
  standard: "标准版",
  pro: "专业版",
  custom: "定制版",
};
const PLAN_ORDER = ["trial", "standard", "pro", "custom"];
const STATUS_LABELS = {
  trial: "试用中",
  active: "已开通",
  suspended: "已暂停",
};
const STATUS_TONES = {
  trial: "warning",
  active: "success",
  suspended: "neutral",
};
const STATUS_OPTIONS = [
  ["trial", "试用中"],
  ["active", "已开通"],
  ["suspended", "已暂停"],
];
const ACTION_LABELS = {
  SUBSCRIPTION: "调整订阅",
  DELETE_TEAM: "删除团队",
};

const pad2 = (n) => String(n).padStart(2, "0");
const formatDate = (value) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};
const formatDateTime = (value) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return `${formatDate(value)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const formatShortDateTime = (value) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const formatNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString("zh-CN") : "—";
};
const planName = (id) => PLAN_LABELS[id] || id || "—";
const statusName = (status) => STATUS_LABELS[status] || status || "—";
const statusTag = (status) =>
  `pf-tag pf-tag-${STATUS_TONES[status] || "neutral"}`;

/* 到期：yyyy-mm-dd（剩 N 天）；7 天内标黄，已过期标红。 */
function expiryInfo(expires, now) {
  const ts = Number(expires);
  if (!Number.isFinite(ts)) return { text: "—", tone: "" };
  const days = Math.ceil((ts - now) / DAY);
  const dateText = formatDate(ts);
  if (days < 0) {
    return { text: `${dateText}（已过期 ${-days} 天）`, tone: "danger" };
  }
  if (days === 0) {
    return { text: `${dateText}（今天到期）`, tone: "warning" };
  }
  return {
    text: `${dateText}（剩 ${days} 天）`,
    tone: days <= 7 ? "warning" : "",
  };
}

/* 运营详情里的枚举值翻成中文，例如 "active, 365 天, 20 名额, standard"。 */
function formatAuditDetail(detail) {
  if (!detail) return "—";
  return String(detail)
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => STATUS_LABELS[part] || PLAN_LABELS[part] || part)
    .join(" · ");
}

async function apiRequest(route, { method = "GET", body } = {}) {
  const res = await fetch(route, {
    method,
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      "X-CryoKeep-Client": "web",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const error = new Error(
      (data && data.error) || `请求失败（HTTP ${res.status}）`,
    );
    error.status = res.status;
    throw error;
  }
  return data || {};
}

function loginErrorMessage(error) {
  if (error.status === 401) return "令牌错误。请核对运营令牌后重试。";
  if (error.status === 503)
    return "运营后台未启用。请在服务端配置运营令牌后重试。";
  if (error.status === 429) return "登录尝试过于频繁，请稍后重试。";
  if (error.status === undefined)
    return "无法连接服务。请确认服务已启动后重试。";
  return error.message || "登录失败，请稍后重试。";
}

/* ---------- 登录卡片 ---------- */
function LoginView({ error, busy, onLogin }) {
  const [token, setToken] = useState("");
  return (
    <div className="platform pf-auth">
      <main className="pf-auth-panel">
        <div className="pf-auth-card">
          <div className="pf-auth-brand">
            <Snowflake size={18} aria-hidden="true" />
            <span>冻存助手</span>
          </div>
          <h1>运营后台</h1>
          <p className="pf-auth-lead">平台运营人员登录</p>
          <form onSubmit={(e) => onLogin(e, token)}>
            <label className="pf-field">
              <span>运营令牌</span>
              <input
                type="password"
                name="token"
                autoComplete="current-password"
                placeholder="输入运营令牌"
                value={token}
                autoFocus
                disabled={busy}
                onChange={(e) => setToken(e.target.value)}
              />
            </label>
            {error && (
              <p className="pf-error" role="alert">
                {error}
              </p>
            )}
            <button
              type="submit"
              className="pf-primary pf-block"
              disabled={busy}
            >
              {busy ? "登录中…" : "登录"}
            </button>
          </form>
          <p className="pf-auth-note">仅限平台运营使用</p>
        </div>
      </main>
    </div>
  );
}

/* ---------- 开通 / 续期弹层 ---------- */
function SubscriptionModal({ team, plans, onClose, onSubmit }) {
  const planOptions = plans.length
    ? plans
    : PLAN_ORDER.map((id) => ({ id, name: PLAN_LABELS[id] }));
  const planOf = (id) => planOptions.find((plan) => plan.id === id);
  const requiredSeats = Math.max(
    1,
    Number(team.members || 0) + Number(team.invites || 0),
  );
  const daysLeft = Math.ceil((Number(team.expires) - Date.now()) / DAY);
  const defaults = planOf(team.plan) || planOptions[0] || {};
  const [form, setForm] = useState({
    plan: planOf(team.plan) ? team.plan : planOptions[0]?.id || "trial",
    // 开通 / 续期语义：无论当前是试用中、已暂停还是已开通，保存后都应处于已开通状态。
    status: "active",
    days: String(daysLeft > 0 ? daysLeft : defaults.days || 30),
    seats: String(Math.max(Number(team.seats) || 0, requiredSeats)),
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef(null);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    dialogRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const days = Number(form.days);
  const seats = Number(form.seats);
  const daysValid = Number.isInteger(days) && days >= 1 && days <= 3660;
  const seatsValid =
    Number.isInteger(seats) && seats >= requiredSeats && seats <= 10000;
  const canSubmit = daysValid && seatsValid && !busy;

  function changePlan(id) {
    const next = planOf(id);
    setForm((current) => ({
      ...current,
      plan: id,
      ...(next?.days ? { days: String(next.days) } : {}),
      ...(next?.seats
        ? { seats: String(Math.max(requiredSeats, next.seats)) }
        : {}),
    }));
  }

  async function submit(e) {
    e.preventDefault();
    if (!canSubmit) return;
    setError("");
    setBusy(true);
    try {
      await onSubmit({
        status: form.status,
        days,
        seats,
        plan: form.plan,
      });
    } catch (submitError) {
      if (submitError.status !== 401) {
        setError(submitError.message || "保存失败，请稍后重试。");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="pf-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <form
        className="pf-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pf-subscription-title"
        tabIndex={-1}
        ref={dialogRef}
        onSubmit={submit}
      >
        <div className="pf-dialog-head">
          <div>
            <h2 id="pf-subscription-title">开通 / 续期</h2>
            <p className="pf-dialog-sub">
              {team.name} · 当前{statusName(team.status)} ·{" "}
              {expiryInfo(team.expires, Date.now()).text}
            </p>
          </div>
          <button
            type="button"
            className="pf-icon-btn"
            aria-label="关闭"
            onClick={onClose}
            disabled={busy}
          >
            <X size={16} />
          </button>
        </div>

        <label className="pf-field">
          <span>套餐</span>
          <select
            value={form.plan}
            disabled={busy}
            onChange={(e) => changePlan(e.target.value)}
          >
            {planOptions.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.name || planName(plan.id)}
              </option>
            ))}
          </select>
        </label>

        <label className="pf-field">
          <span>状态</span>
          <select
            value={form.status}
            disabled={busy}
            onChange={(e) =>
              setForm((current) => ({ ...current, status: e.target.value }))
            }
          >
            {STATUS_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <div className="pf-form-row">
          <label className="pf-field">
            <span>天数</span>
            <input
              type="number"
              inputMode="numeric"
              min="1"
              max="3660"
              step="1"
              value={form.days}
              disabled={busy}
              onChange={(e) =>
                setForm((current) => ({ ...current, days: e.target.value }))
              }
            />
          </label>
          <label className="pf-field">
            <span>名额</span>
            <input
              type="number"
              inputMode="numeric"
              min={requiredSeats}
              max="10000"
              step="1"
              value={form.seats}
              disabled={busy}
              onChange={(e) =>
                setForm((current) => ({ ...current, seats: e.target.value }))
              }
            />
          </label>
        </div>

        <p className="pf-hint">
          当前成员 {formatNumber(team.members || 0)} + 有效邀请{" "}
          {formatNumber(team.invites || 0)} = 至少 {formatNumber(requiredSeats)}{" "}
          个名额。开通 / 续期从保存时刻起计算到期时间。
          {daysValid && (
            <> 保存后到期时间 {formatDate(Date.now() + days * DAY)}。</>
          )}
        </p>
        {!daysValid && (
          <p className="pf-error" role="alert">
            天数需为 1–3660 的整数。
          </p>
        )}
        {!seatsValid && (
          <p className="pf-error" role="alert">
            名额不能小于 {formatNumber(requiredSeats)}（成员{" "}
            {formatNumber(team.members || 0)} + 邀请{" "}
            {formatNumber(team.invites || 0)}），最多 10000。
          </p>
        )}
        {error && (
          <p className="pf-error" role="alert">
            {error}
          </p>
        )}

        <div className="pf-dialog-foot">
          <button
            type="button"
            className="pf-secondary"
            onClick={onClose}
            disabled={busy}
          >
            取消
          </button>
          <button type="submit" className="pf-primary" disabled={!canSubmit}>
            {busy ? "保存中…" : "保存"}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ---------- 删除团队弹层 ---------- */
function DeleteModal({ team, onClose, onSubmit }) {
  const [confirmName, setConfirmName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef(null);
  const matched = confirmName === team.name;

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    dialogRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function submit(e) {
    e.preventDefault();
    if (!matched || busy) return;
    setError("");
    setBusy(true);
    try {
      await onSubmit(confirmName);
    } catch (submitError) {
      if (submitError.status !== 401) {
        setError(submitError.message || "删除失败，请稍后重试。");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="pf-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <form
        className="pf-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pf-delete-title"
        tabIndex={-1}
        ref={dialogRef}
        onSubmit={submit}
      >
        <div className="pf-dialog-head">
          <div>
            <h2 id="pf-delete-title">删除团队</h2>
            <p className="pf-dialog-sub">{team.name}</p>
          </div>
          <button
            type="button"
            className="pf-icon-btn"
            aria-label="关闭"
            onClick={onClose}
            disabled={busy}
          >
            <X size={16} />
          </button>
        </div>

        <div className="pf-hint pf-hint-danger">
          <strong>此操作不可恢复。</strong>
          <ul className="pf-danger-list">
            <li>删除团队数据库文件，成员将无法再登录该团队。</li>
            <li>成员、邀请、样本、样本盒、项目与容器记录一并删除。</li>
            <li>运营记录会保留，作为删除留痕。</li>
          </ul>
        </div>

        <label className="pf-field">
          <span>
            输入团队名「{team.name}」确认
          </span>
          <input
            type="text"
            name="confirmName"
            autoComplete="off"
            placeholder={team.name}
            value={confirmName}
            autoFocus
            disabled={busy}
            onChange={(e) => setConfirmName(e.target.value)}
          />
        </label>
        {error && (
          <p className="pf-error" role="alert">
            {error}
          </p>
        )}

        <div className="pf-dialog-foot">
          <button
            type="button"
            className="pf-secondary"
            onClick={onClose}
            disabled={busy}
          >
            取消
          </button>
          <button
            type="submit"
            className="pf-danger"
            disabled={!matched || busy}
          >
            {busy ? "删除中…" : "删除团队"}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ---------- 暂停团队弹层 ---------- */
function PauseModal({ team, onClose, onSubmit }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef(null);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    dialogRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await onSubmit();
    } catch (submitError) {
      if (submitError.status !== 401) {
        setError(submitError.message || "暂停失败，请稍后重试。");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="pf-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <form
        className="pf-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pf-pause-title"
        tabIndex={-1}
        ref={dialogRef}
        onSubmit={submit}
      >
        <div className="pf-dialog-head">
          <div>
            <h2 id="pf-pause-title">暂停团队</h2>
            <p className="pf-dialog-sub">{team.name}</p>
          </div>
          <button
            type="button"
            className="pf-icon-btn"
            aria-label="关闭"
            onClick={onClose}
            disabled={busy}
          >
            <X size={16} />
          </button>
        </div>

        <p className="pf-hint">
          暂停后团队立即变为只读，数据保留，可随时重新开通。
        </p>
        {error && (
          <p className="pf-error" role="alert">
            {error}
          </p>
        )}

        <div className="pf-dialog-foot">
          <button
            type="button"
            className="pf-secondary"
            onClick={onClose}
            disabled={busy}
          >
            取消
          </button>
          <button type="submit" className="pf-primary" disabled={busy}>
            {busy ? "暂停中…" : "暂停"}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ---------- 运营后台主页 ---------- */
export default function Platform() {
  const [phase, setPhase] = useState("checking"); // checking | login | console
  const [loginError, setLoginError] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [plans, setPlans] = useState([]);
  const [overview, setOverview] = useState(null);
  const [teams, setTeams] = useState([]);
  const [actions, setActions] = useState([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState("");
  const [notice, setNotice] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [modal, setModal] = useState(null);
  const [busyTeamId, setBusyTeamId] = useState(null);

  /* 401：自动回登录态；其他错误交给调用方展示。 */
  const run = useCallback(
    async (route, options = {}, { auth = true } = {}) => {
      try {
        return await apiRequest(route, options);
      } catch (error) {
        if (auth && error.status === 401) {
          setPhase("login");
          setLoginError("登录已过期，请重新输入运营令牌。");
          setModal(null);
        }
        throw error;
      }
    },
    [],
  );

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await run("/api/platform/session", {}, { auth: false });
        if (alive) setPhase("console");
      } catch (error) {
        if (!alive) return;
        setPhase("login");
        if (error.status !== 401) setLoginError(loginErrorMessage(error));
      }
    })();
    return () => {
      alive = false;
    };
  }, [run]);

  const loadData = useCallback(async () => {
    setDataLoading(true);
    setDataError("");
    try {
      const [overviewData, teamsData, auditData, plansData] =
        await Promise.all([
          run("/api/platform/overview"),
          run("/api/platform/teams"),
          run("/api/platform/audit"),
          run("/api/platform/plans"),
        ]);
      setOverview(overviewData);
      setTeams(Array.isArray(teamsData.teams) ? teamsData.teams : []);
      setActions(Array.isArray(auditData.actions) ? auditData.actions : []);
      setPlans(Array.isArray(plansData.plans) ? plansData.plans : []);
    } catch (error) {
      if (error.status === 401) return;
      setDataError(error.message || "加载运营数据失败，请稍后重试。");
    } finally {
      setDataLoading(false);
    }
  }, [run]);

  useEffect(() => {
    if (phase !== "console") return;
    loadData();
  }, [phase, loadData]);

  useEffect(() => {
    if (!notice || notice.tone !== "success") return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  async function handleLogin(e, token) {
    e.preventDefault();
    const value = token.trim();
    if (!value) {
      setLoginError("请输入运营令牌。");
      return;
    }
    setLoginBusy(true);
    setLoginError("");
    try {
      const result = await apiRequest("/api/platform/login", {
        method: "POST",
        body: { token: value },
      });
      if (Array.isArray(result.plans)) setPlans(result.plans);
      setNotice(null);
      setPhase("console");
    } catch (error) {
      setLoginError(loginErrorMessage(error));
    } finally {
      setLoginBusy(false);
    }
  }

  async function logout() {
    try {
      await apiRequest("/api/platform/logout", { method: "POST" });
    } catch {
      /* 退出失败也回到登录态，Cookie 由服务端清理 */
    }
    setPhase("login");
    setLoginError("");
    setNotice(null);
    setModal(null);
    setTeams([]);
    setActions([]);
    setOverview(null);
    setBusyTeamId(null);
  }

  async function submitSubscription(team, payload) {
    setBusyTeamId(team.id);
    try {
      const result = await run(
        `/api/platform/teams/${encodeURIComponent(team.id)}/subscription`,
        { method: "POST", body: payload },
      );
      const updated = result.team || team;
      const expires =
        updated.expires ?? Date.now() + payload.days * DAY;
      setModal(null);
      setNotice({
        tone: "success",
        text: `已更新「${team.name}」的订阅：${statusName(payload.status)}，${formatDate(expires)} 到期。`,
      });
      await loadData();
    } catch (error) {
      if (error.status === 401) return;
      throw error;
    } finally {
      setBusyTeamId(null);
    }
  }

  async function submitPause(team) {
    const days = Math.max(
      1,
      Math.ceil((Number(team.expires) - Date.now()) / DAY),
    );
    setBusyTeamId(team.id);
    try {
      await run(
        `/api/platform/teams/${encodeURIComponent(team.id)}/subscription`,
        {
          method: "POST",
          body: {
            status: "suspended",
            days,
            seats: Number(team.seats) || 1,
            plan: team.plan,
          },
        },
      );
      setModal(null);
      setNotice({
        tone: "success",
        text: `已暂停「${team.name}」。团队立即变为只读，数据保留。`,
      });
      await loadData();
    } catch (error) {
      if (error.status === 401) return;
      throw error;
    } finally {
      setBusyTeamId(null);
    }
  }

  async function submitDelete(team, confirmName) {
    setBusyTeamId(team.id);
    try {
      await run(
        `/api/platform/teams/${encodeURIComponent(team.id)}/delete`,
        { method: "POST", body: { confirmName } },
      );
      setModal(null);
      setNotice({
        tone: "success",
        text: `已删除团队「${team.name}」及其数据。`,
      });
      await loadData();
    } catch (error) {
      if (error.status === 401) return;
      throw error;
    } finally {
      setBusyTeamId(null);
    }
  }

  if (phase === "checking") {
    return <div className="platform pf-boot">正在连接运营后台…</div>;
  }
  if (phase === "login") {
    return (
      <LoginView
        error={loginError}
        busy={loginBusy}
        onLogin={handleLogin}
      />
    );
  }

  const metrics = [
    ["团队数", overview?.teams],
    ["活跃团队", overview?.active],
    ["试用中", overview?.trial],
    ["7 天内到期", overview?.expiringSoon],
    ["成员总数", overview?.members],
    ["样本总数", overview?.samples],
  ];
  const anyBusy = busyTeamId !== null;
  const initialLoading = dataLoading && !overview;
  const modalTeam = modal?.team;

  return (
    <div className="platform">
      <header className="pf-topbar">
        <div className="pf-topbar-left">
          <Snowflake size={16} aria-hidden="true" />
          <span className="pf-brand-name">冻存助手</span>
          <span className="pf-brand-sep" aria-hidden="true">
            ·
          </span>
          <span className="pf-brand-sub">运营后台</span>
        </div>
        <div className="pf-topbar-right">
          <span className="pf-clock" title="当前时间">
            {formatDateTime(now)}
          </span>
          <button
            className="pf-secondary"
            onClick={loadData}
            disabled={dataLoading}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {dataLoading ? "刷新中…" : "刷新"}
          </button>
          <button className="pf-secondary" onClick={logout}>
            <LogOut size={14} aria-hidden="true" />
            退出登录
          </button>
        </div>
      </header>

      <main className="pf-main">
        <h1 className="pf-sr-only">平台运营后台</h1>

        {notice && (
          <p
            className={`pf-notice pf-notice-${notice.tone}`}
            role={notice.tone === "error" ? "alert" : "status"}
          >
            {notice.text}
          </p>
        )}
        {dataError && (
          <p className="pf-notice pf-notice-error" role="alert">
            <span>{dataError}</span>
            <button
              className="pf-link"
              onClick={loadData}
              disabled={dataLoading}
            >
              重试
            </button>
          </p>
        )}

        <section className="pf-metrics" aria-label="运营概览">
          {metrics.map(([label, value]) => (
            <div className="pf-metric" key={label}>
              <span>{label}</span>
              <strong>{value === undefined ? "—" : formatNumber(value)}</strong>
            </div>
          ))}
        </section>

        <section className="pf-card pf-flush">
          <div className="pf-section-head">
            <h2>团队</h2>
            <span className="pf-section-meta">
              {initialLoading ? "正在加载…" : `共 ${formatNumber(teams.length)} 个团队`}
            </span>
          </div>
          {initialLoading ? (
            <p className="pf-placeholder">正在加载团队数据…</p>
          ) : dataError && !overview ? (
            <p className="pf-placeholder">团队数据暂不可用，请点击上方「重试」。</p>
          ) : teams.length === 0 ? (
            <div className="pf-empty">
              <strong>暂无团队</strong>
              <p>团队注册后会显示在这里。可先刷新，确认数据是否已同步。</p>
              <button
                className="pf-secondary"
                onClick={loadData}
                disabled={dataLoading}
              >
                刷新
              </button>
            </div>
          ) : (
            <div className="pf-table-wrap">
              <table className="pf-table">
                <thead>
                  <tr>
                    <th>团队</th>
                    <th className="pf-col-plan">套餐</th>
                    <th className="pf-col-status">状态</th>
                    <th className="pf-col-expires">到期</th>
                    <th className="pf-col-seats pf-num">名额</th>
                    <th className="pf-col-members pf-num">成员</th>
                    <th className="pf-col-samples pf-num">样本</th>
                    <th className="pf-col-recent">最近活跃</th>
                    <th className="pf-col-actions">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {teams.map((team) => {
                    const expiry = expiryInfo(team.expires, Date.now());
                    const busy = busyTeamId === team.id;
                    const rowBusy = anyBusy && !busy;
                    return (
                      <tr key={team.id}>
                        <td className="pf-team-cell">
                          <div className="pf-team-name" title={team.name}>
                            {team.name}
                          </div>
                          <div className="pf-team-mobile">
                            <span className={statusTag(team.status)}>
                              {statusName(team.status)}
                            </span>
                            <span
                              className={`pf-expiry ${expiry.tone ? `pf-expiry-${expiry.tone}` : ""}`}
                            >
                              {expiry.text}
                            </span>
                          </div>
                        </td>
                        <td className="pf-col-plan">
                          <span className="pf-tag pf-tag-neutral">
                            {planName(team.plan)}
                          </span>
                        </td>
                        <td className="pf-col-status">
                          <span className={statusTag(team.status)}>
                            {statusName(team.status)}
                          </span>
                        </td>
                        <td className="pf-col-expires">
                          <span
                            className={`pf-expiry ${expiry.tone ? `pf-expiry-${expiry.tone}` : ""}`}
                          >
                            {expiry.text}
                          </span>
                        </td>
                        <td className="pf-col-seats pf-num">
                          {formatNumber(team.seats)} 个
                        </td>
                        <td className="pf-col-members pf-num">
                          {formatNumber(team.members)} 人
                        </td>
                        <td className="pf-col-samples pf-num">
                          {formatNumber(team.samples)} 管
                        </td>
                        <td className="pf-col-recent">
                          {team.lastActivity
                            ? formatDateTime(team.lastActivity)
                            : "—"}
                        </td>
                        <td className="pf-col-actions">
                          <div className="pf-row-actions">
                            <button
                              className="pf-link"
                              title="开通 / 续期"
                              disabled={rowBusy || busy}
                              onClick={() =>
                                setModal({ type: "subscription", team })
                              }
                            >
                              {team.status === "active" ? "续期" : "开通"}
                            </button>
                            <button
                              className="pf-link"
                              disabled={rowBusy || busy}
                              onClick={() =>
                                setModal({ type: "pause", team })
                              }
                            >
                              {busy ? "处理中…" : "暂停"}
                            </button>
                            <button
                              className="pf-link pf-link-danger"
                              disabled={rowBusy || busy}
                              onClick={() =>
                                setModal({ type: "delete", team })
                              }
                            >
                              删除团队
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="pf-card pf-flush">
          <div className="pf-section-head">
            <h2>运营记录</h2>
            <span className="pf-section-meta">最近 100 条</span>
          </div>
          {initialLoading ? (
            <p className="pf-placeholder">正在加载运营记录…</p>
          ) : dataError && !overview ? (
            <p className="pf-placeholder">运营记录暂不可用，请点击上方「重试」。</p>
          ) : actions.length === 0 ? (
            <div className="pf-empty">
              <strong>暂无运营记录</strong>
              <p>完成一次开通、续期、暂停或删除操作后，会在这里留下记录。</p>
            </div>
          ) : (
            <div className="pf-table-wrap">
              <table className="pf-table pf-audit-table">
                <thead>
                  <tr>
                    <th className="pf-col-time">时间</th>
                    <th>团队</th>
                    <th className="pf-col-action">动作</th>
                    <th className="pf-col-detail">详情</th>
                  </tr>
                </thead>
                <tbody>
                  {actions.map((action) => {
                    const detailText = formatAuditDetail(action.detail);
                    return (
                      <tr key={action.id}>
                        <td className="pf-col-time pf-muted pf-nowrap">
                          {formatDateTime(action.at)}
                        </td>
                        <td
                          className="pf-audit-team pf-cell-ellipsis"
                          title={action.teamName}
                        >
                          <span className="pf-audit-team-name">
                            {action.teamName || "—"}
                          </span>
                          <span
                            className="pf-audit-detail-mobile pf-muted"
                            title={detailText}
                          >
                            {detailText}
                          </span>
                        </td>
                        <td className="pf-col-action pf-audit-action">
                          <span>
                            {ACTION_LABELS[action.action] ||
                              action.action ||
                              "—"}
                          </span>
                          <span className="pf-audit-time-mobile pf-muted">
                            {formatShortDateTime(action.at)}
                          </span>
                        </td>
                        <td
                          className="pf-col-detail pf-muted pf-cell-ellipsis"
                          title={detailText}
                        >
                          {detailText}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      {modal?.type === "subscription" && modalTeam && (
        <SubscriptionModal
          team={modalTeam}
          plans={plans}
          onClose={() => setModal(null)}
          onSubmit={(payload) => submitSubscription(modalTeam, payload)}
        />
      )}
      {modal?.type === "delete" && modalTeam && (
        <DeleteModal
          team={modalTeam}
          onClose={() => setModal(null)}
          onSubmit={(confirmName) => submitDelete(modalTeam, confirmName)}
        />
      )}
      {modal?.type === "pause" && modalTeam && (
        <PauseModal
          team={modalTeam}
          onClose={() => setModal(null)}
          onSubmit={() => submitPause(modalTeam)}
        />
      )}
    </div>
  );
}
