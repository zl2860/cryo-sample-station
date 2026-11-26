import React, { useEffect, useRef, useState, lazy, Suspense } from "react";
import {
  Snowflake,
  LayoutDashboard,
  Archive,
  Users,
  CreditCard,
  ScanLine,
  LogOut,
  ArrowRight,
  ArrowLeft,
  Search,
  Download,
  RefreshCw,
  History,
  Plus,
  Building2,
  Cuboid,
  Menu,
  Copy,
  Check,
  X,
  ChevronRight,
  HelpCircle,
  LogIn,
  LayoutGrid,
  WifiOff,
  Tag,
  Image as ImageIcon,
} from "lucide-react";
import App from "./App";
import {
  configureWorkspace,
  initialize,
  useStore,
  sync,
  request,
  pauseWorkspace,
  resumeWorkspace,
  acceptServerState,
} from "./store";
import { csvText, slotLabel } from "../shared/model.mjs";
import { planOf } from "../shared/plans.mjs";
import { useBackDismiss } from "./back-guard";
import { useThemeColor } from "./device";
import "./portal.css";
const Warehouse = lazy(() => import("./Warehouse"));
let activeUserId = null;
const roles = {
  owner: "负责人",
  admin: "管理员",
  manager: "库存管理员",
  recorder: "录入员",
  viewer: "只读成员",
};
const statuses = {
  registered: "待入库",
  stored: "在库",
  checked_out: "已领用",
  consumed: "已耗尽",
  destroyed: "已销毁",
};
const statusTone = {
  registered: "warning",
  stored: "success",
  checked_out: "info",
  consumed: "neutral",
  destroyed: "danger",
};
const transitions = {
  registered: ["stored", "destroyed"],
  stored: ["checked_out", "consumed", "destroyed"],
  checked_out: ["stored", "consumed", "destroyed"],
  consumed: [],
  destroyed: [],
};
const operationLabels = {
  CREATE_BOX: "创建样本盒",
  ADD_SAMPLE: "录入样本",
  EDIT_SAMPLE: "修订编号",
  UNDO_LAST: "撤销录入",
  SET_LOCATION: "登记位置",
  SET_INVENTORY: "库存流转",
  CREATE_PROJECT: "创建项目",
  UPDATE_PROJECT: "修改项目",
  ASSIGN_BOXES_PROJECT: "归集样本盒",
  CREATE_CONTAINER: "创建容器",
  UPDATE_CONTAINER: "修改容器",
  ARCHIVE_CONTAINER: "停用容器",
  PACK_BOXES: "安放样本盒",
  UNPACK_BOXES: "移出样本盒",
};
const accountActionLabels = {
  CREATE_TEAM: "创建团队",
  INVITE: "邀请成员",
  JOIN: "加入团队",
  MEMBER_ROLE: "变更成员权限",
  SUBSCRIPTION: "更新订阅",
};
const roleHints =
  "权限说明：录入员维护自己设备创建的样本盒；库存管理员可管理整队库存；管理员可管理成员；只读成员只能查看与导出。";
/* 手机端「使用指南」7 步，见 task-26 / docs/IOS-SWIFTUI-ADAPTATION.md §0。 */
const guideSteps = [
  {
    icon: LogIn,
    title: "登录与选择团队",
    desc: "用团队账户登录，选择要进入的团队；没有团队时可创建团队或用邀请码加入。",
  },
  {
    icon: ScanLine,
    title: "新建样本盒并录入",
    desc: "点顶部「开始录入」，新建样本盒后用条码、文字或语音录入编号，也可上传标签图片。",
  },
  {
    icon: LayoutGrid,
    title: "盒图、空标签与撤销",
    desc: "盒图查看已录格位，点格位可查看或修改该管；底部操作条可切到空标签或撤销上一管。",
  },
  {
    icon: Cuboid,
    title: "录完去仓库安放",
    desc: "在「项目仓库」新建容器，按「选样本盒 → 选起始位置 → 预览确认」三步完成顺序安放。",
  },
  {
    icon: Archive,
    title: "云端查看与导出",
    desc: "「样本库存」可查编号、盒位、状态与库位，并导出 CSV；「订阅与用量」可导出团队数据 JSON。",
  },
  {
    icon: WifiOff,
    title: "同步与断网补传",
    desc: "导航栏显示同步状态；断网时录入先保存在本机，联网后自动补传，待同步条数会显示在顶部。",
  },
  {
    icon: Tag,
    title: "图片标签与库位精度",
    desc: "标签图片随样本一起保存；项目可设按格位、行、列、层区或冰箱记录库位，决定安放精度。",
  },
];

const TEAM_KEY = "cryokeep-team";
const pad2 = (n) => String(n).padStart(2, "0");
const date = (value) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const readStoredTeam = () => {
  try {
    return localStorage.getItem(TEAM_KEY) || sessionStorage.getItem(TEAM_KEY);
  } catch {
    try {
      return sessionStorage.getItem(TEAM_KEY);
    } catch {
      return null;
    }
  }
};
const storeTeam = (id) => {
  try {
    localStorage.setItem(TEAM_KEY, id);
  } catch {
    /* 存储不可用时仅本次会话有效 */
  }
  try {
    sessionStorage.removeItem(TEAM_KEY);
  } catch {
    /* ignore */
  }
};
const clearStoredTeam = () => {
  try {
    localStorage.removeItem(TEAM_KEY);
  } catch {
    /* ignore */
  }
  try {
    sessionStorage.removeItem(TEAM_KEY);
  } catch {
    /* ignore */
  }
};
const onboardingStorageKey = (teamId) => `cryokeep-onboarding:${teamId}`;
const isOnboardingDismissed = (teamId) => {
  try {
    return localStorage.getItem(onboardingStorageKey(teamId)) === "dismissed";
  } catch {
    return false;
  }
};
const dismissOnboardingFor = (teamId) => {
  try {
    localStorage.setItem(onboardingStorageKey(teamId), "dismissed");
  } catch {
    /* 存储不可用时仅本次会话隐藏 */
  }
};
const tagClass = (status) =>
  `p-tag p-tag-${statusTone[status] || "neutral"}`;
const describeOperation = (op, state) => {
  const data = op.data || {};
  const nameOf = (list, id) => (list || []).find((x) => x.id === id)?.name;
  if (data.sampleId) {
    const sample = (state.samples || []).find((s) => s.id === data.sampleId);
    return sample ? sample.code || "空标签待核对" : data.sampleId;
  }
  if (data.boxId) return nameOf(state.boxes, data.boxId) || data.boxId;
  if (data.name) return data.name;
  if (data.projectId)
    return nameOf(state.projects, data.projectId) || data.projectId;
  if (data.containerId)
    return nameOf(state.containers, data.containerId) || data.containerId;
  if (Array.isArray(data.boxIds)) return `${data.boxIds.length} 盒`;
  return data.id || "—";
};
async function api(route, data, method = "POST", teamId) {
  let res;
  try {
    res = await fetch(route, {
      method,
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-CryoKeep-Client": "web",
        ...(activeUserId ? { "X-User-Id": activeUserId } : {}),
        ...(teamId ? { "X-Team-Id": teamId } : {}),
      },
      ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    });
  } catch (e) {
    throw Object.assign(new Error("网络连接失败，请检查网络后重试"), {
      status: 0,
      code: "NETWORK",
      cause: e,
    });
  }
  let body;
  try {
    body = await res.json();
  } catch {
    throw Object.assign(new Error("服务连接异常，请检查网络后重试"), {
      status: res.ok ? 502 : res.status,
    });
  }
  if (!res.ok)
    throw Object.assign(new Error(body.error || "请求失败"), {
      status: res.status,
      code: body.code,
      details: body.details,
    });
  return body;
}
function Field({ label, children }) {
  return (
    <label className="p-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
function Empty({ title, children, action }) {
  return (
    <div className="p-empty">
      <Archive size={20} />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action && <div className="p-empty-action">{action}</div>}
    </div>
  );
}
function saveCSV(state) {
  const url = URL.createObjectURL(
    new Blob([csvText(state)], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "团队样本库存.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** 手机端「使用指南」底部 Sheet：内部滚动、底部 sticky、Escape/遮罩关闭、焦点管理。 */
function GuideSheet({ onClose, onReplay }) {
  const panel = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    const bodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = setTimeout(() => panel.current?.focus(), 0);
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !panel.current) return;
      const nodes = [
        ...panel.current.querySelectorAll(
          'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((node) => node.offsetParent !== null);
      if (!nodes.length) return;
      const first = nodes[0],
        last = nodes.at(-1);
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          document.activeElement === panel.current)
      ) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = bodyOverflow;
      // 触发元素（抽屉里的「使用指南」）在抽屉关闭后不可见，回退到顶栏菜单按钮。
      const target =
        previous instanceof HTMLElement &&
        previous.isConnected &&
        previous.offsetParent !== null
          ? previous
          : document.querySelector(".p-menu");
      if (target instanceof HTMLElement) target.focus();
    };
  }, [onClose]);
  return (
    <>
      <button
        type="button"
        className="p-guide-backdrop"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onClose}
      />
      <section
        className="p-guide-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="p-guide-title"
        tabIndex={-1}
        ref={panel}
      >
        <span className="p-guide-grabber" aria-hidden="true" />
        <header className="p-guide-head">
          <div className="p-guide-titles">
            <h2 id="p-guide-title">使用指南</h2>
            <p>从登录到安放，7 步了解录入流程</p>
          </div>
          <button
            type="button"
            className="p-guide-close"
            aria-label="关闭使用指南"
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <div className="p-guide-body">
          <ol className="p-guide-steps">
            {guideSteps.map((step, index) => {
              const Icon = step.icon;
              return (
                <li className="p-guide-step" key={step.title}>
                  <span className="p-guide-icon" aria-hidden="true">
                    <Icon size={18} />
                  </span>
                  <div className="p-guide-copy">
                    <h3>
                      <span className="p-guide-index" aria-hidden="true">
                        {index + 1}
                      </span>
                      {step.title}
                    </h3>
                    <p>{step.desc}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
        <footer className="p-guide-foot">
          <button type="button" className="p-secondary" onClick={onClose}>
            知道了
          </button>
          <button type="button" className="p-primary" onClick={onReplay}>
            重新播放录入教程
          </button>
        </footer>
      </section>
    </>
  );
}
export default function Portal() {
  const [boot, setBoot] = useState(null),
    [error, setError] = useState("");
  useEffect(() => {
    (async () => {
      try {
        const health = await api("/api/health", undefined, "GET");
        if (health.mode !== "saas") return setBoot({ legacy: true });
        try {
          setBoot(await api("/api/me", undefined, "GET"));
        } catch (e) {
          if (e.status === 401) setBoot({ guest: true });
          else throw e;
        }
      } catch (e) {
        setError(e.message);
      }
    })();
  }, []);
  // 云平台是浅色界面，用浅色渲染 Android Chrome/PWA 的状态栏；
  // 嵌在云平台里的独立录入 App（boot.legacy）由 App.jsx 自己设为深色。
  useThemeColor(boot?.legacy ? null : "#f2f2f7");
  if (error)
    return (
      <div className="portal p-fatal">
        <h1>暂时无法连接服务</h1>
        <p className="p-error" role="alert">
          {error}
        </p>
        <button className="p-primary" onClick={() => location.reload()}>
          重新连接
        </button>
      </div>
    );
  if (!boot) return <div className="portal p-loading">正在连接…</div>;
  if (boot.legacy) return <App />;
  if (boot.guest) return <Auth onSuccess={setBoot} />;
  const selected = boot.teams.find((t) => t.id === readStoredTeam());
  if (!selected) return <TeamPicker account={boot} />;
  return <Workspace user={boot.user} initialTeam={selected} />;
}
function Auth({ onSuccess }) {
  const [register, setRegister] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onSuccess(
        await api(
          `/api/auth/${register ? "register" : "login"}`,
          Object.fromEntries(new FormData(e.currentTarget)),
        ),
      );
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="portal p-auth">
      <aside className="p-auth-brand">
        <div className="p-brand">
          <Snowflake size={22} />
          <strong>冻存助手</strong>
          <span className="p-brand-en">CryoKeep</span>
        </div>
        <div className="p-auth-intro">
          <h1>冻存样本管理平台</h1>
          <ul className="p-facts">
            <li>
              <ScanLine size={18} />
              <span>
                <strong>扫码录入</strong>
                <small>手机扫码或语音录入样本编号</small>
              </span>
            </li>
            <li>
              <History size={18} />
              <span>
                <strong>库存追溯</strong>
                <small>每管样本可查位置与流转记录</small>
              </span>
            </li>
            <li>
              <Cuboid size={18} />
              <span>
                <strong>项目仓库</strong>
                <small>按项目归集样本盒并规划容器</small>
              </span>
            </li>
          </ul>
        </div>
        <p className="p-service">
          <span className="p-dot online" aria-hidden="true" />
          服务运行正常
        </p>
      </aside>
      <main className="p-auth-panel">
        <div className="p-auth-card">
          <h2>{register ? "注册" : "登录"}</h2>
          <p className="p-auth-lead">
            {register
              ? "创建团队后获得 14 天试用，含 5 个成员名额。"
              : "使用团队账户登录，进入团队空间。"}
          </p>
          <form onSubmit={submit}>
            {register && (
              <Field label="姓名">
                <input name="name" required maxLength={40} autoComplete="name" />
              </Field>
            )}
            <Field label="邮箱">
              <input name="email" type="email" required autoComplete="email" />
            </Field>
            <Field label="密码">
              <input
                name="password"
                type="password"
                minLength={12}
                maxLength={128}
                required
                autoComplete={register ? "new-password" : "current-password"}
                placeholder="至少 12 位"
              />
            </Field>
            {error && (
              <p className="p-error" role="alert">
                {error}
              </p>
            )}
            <button className="p-primary p-block" disabled={busy}>
              {busy ? "正在处理…" : register ? "创建账户" : "登录"}
            </button>
          </form>
          <button
            className="p-link p-auth-switch"
            onClick={() => {
              setRegister(!register);
              setError("");
            }}
          >
            {register ? "已有账户？返回登录" : "还没有账户？注册"}
          </button>
          <p className="p-note">
            测试版暂不支持邮箱验证、自助找回密码或在线付款。
          </p>
        </div>
      </main>
    </div>
  );
}
function TeamPicker({ account }) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const choose = (id) => {
    storeTeam(id);
    location.reload();
  };
  async function submit(e, join) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api(
        join ? "/api/invitations/accept" : "/api/teams",
        Object.fromEntries(new FormData(e.currentTarget)),
      );
      choose(result.team.id);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    try {
      await api("/api/auth/logout", {});
    } catch {
      /* 服务异常时也允许离开当前会话 */
    }
    clearStoredTeam();
    location.reload();
  }
  return (
    <div className="portal p-picker">
      <header className="p-picker-top">
        <div className="p-brand">
          <Snowflake size={20} />
          <strong>冻存助手</strong>
          <span className="p-brand-en">CryoKeep</span>
        </div>
        <div className="p-picker-account">
          <span className="p-picker-who">
            {account.user.name}
            <span className="p-muted"> · {account.user.email}</span>
          </span>
          <button className="p-link" onClick={logout}>
            退出账户
          </button>
        </div>
      </header>
      <main className="p-picker-main">
        <h1>选择团队</h1>
        <p className="p-page-desc">当前账户 {account.user.email}</p>
        {error && (
          <p className="p-error" role="alert">
            {error}
          </p>
        )}
        <div className="p-team-table">
          <div className="p-team-head" aria-hidden="true">
            <span>团队</span>
            <span>角色</span>
            <span />
          </div>
          {account.teams.length ? (
            account.teams.map((t) => (
              <button className="p-team" key={t.id} onClick={() => choose(t.id)}>
                <span className="p-team-name">
                  <Building2 size={16} />
                  <strong>{t.name}</strong>
                </span>
                <span className="p-team-role">{roles[t.role]}</span>
                <span className="p-team-enter">
                  进入
                  <ArrowRight size={14} />
                </span>
              </button>
            ))
          ) : (
            <p className="p-team-empty">还没有加入团队。可在下方创建团队，或使用邀请码加入。</p>
          )}
        </div>
        <div className="p-divider" />
        <div className="p-two p-picker-actions">
          <form className="p-card" onSubmit={(e) => submit(e, false)}>
            <h2>创建团队</h2>
            <p className="p-page-desc">14 天试用，含 5 个成员名额。</p>
            <Field label="团队名称">
              <input
                name="name"
                required
                maxLength={80}
                placeholder="例如：分子生物学实验室"
              />
            </Field>
            <button className="p-secondary p-block" disabled={busy}>
              创建团队
            </button>
          </form>
          <form className="p-card" onSubmit={(e) => submit(e, true)}>
            <h2>使用邀请码加入</h2>
            <p className="p-page-desc">
              邀请码由团队管理员生成，有效期 3 天。
            </p>
            <Field label="邀请码">
              <input name="invitation" required autoComplete="off" />
            </Field>
            <button className="p-secondary p-block" disabled={busy}>
              加入团队
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
function Workspace({ user, initialTeam }) {
  const [team, setTeam] = useState(initialTeam),
    [tab, setTab] = useState("overview"),
    [returnTab, setReturnTab] = useState("overview"),
    [navOpen, setNavOpen] = useState(false),
    [members, setMembers] = useState([]),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [audit, setAudit] = useState(null),
    [auditTab, setAuditTab] = useState("operations"),
    [invFilter, setInvFilter] = useState("all"),
    [copied, setCopied] = useState(false),
    [onboardingHidden, setOnboardingHidden] = useState(() =>
      isOnboardingDismissed(initialTeam.id),
    ),
    [exporting, setExporting] = useState(false),
    [exportError, setExportError] = useState(""),
    [guideOpen, setGuideOpen] = useState(false),
    [toast, setToast] = useState(null);
  const view = useStore();
  const autoRecorded = useRef(false);
  const toastTimer = useRef(null);
  const editable =
    ["trial", "active"].includes(team.status) && team.expires > Date.now();
  const manage = ["owner", "admin"].includes(team.role),
    inventory = manage || team.role === "manager";
  const canRecord = editable && team.role !== "viewer";
  // Android 返回键：先关最上层移动端浮层（侧边菜单抽屉、使用指南 Sheet），
  // 页面本身没有浮层时交还系统。
  useBackDismiss(navOpen, () => setNavOpen(false));
  useBackDismiss(guideOpen, () => setGuideOpen(false));
  async function refreshTeam() {
    const result = await api("/api/team", undefined, "GET", team.id);
    setTeam(result.team);
    setMembers(result.members);
    configureWorkspace({ user, team: result.team });
  }
  async function loadAudit() {
    try {
      setAudit(await api("/api/audit", undefined, "GET", team.id));
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(() => {
    activeUserId = user.id;
    configureWorkspace({ user, team: initialTeam });
    initialize();
    refreshTeam().catch((e) => setError(e.message));
    if (manage) loadAudit();
    const timer = setInterval(
      () => refreshTeam().catch((e) => setError(e.message)),
      15000,
    );
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (autoRecorded.current) return;
    autoRecorded.current = true;
    if (typeof window === "undefined" || !canRecord) return;
    if (window.matchMedia("(max-width: 760px)").matches) setTab("record");
  }, []);
  async function action(fn) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
      return true;
    } catch (e) {
      setError(e.message);
      showToast(e.message, "error");
    } finally {
      setBusy(false);
    }
  }
  async function leave(logout) {
    await action(async () => {
      if (view.outbox.length)
        throw new Error("还有待同步操作，请联网完成同步后再切换或退出。");
      await pauseWorkspace();
      try {
        if (logout) await api("/api/auth/logout", {});
      } catch (e) {
        resumeWorkspace();
        throw e;
      }
      clearStoredTeam();
      location.reload();
    });
  }
  async function operate(type, data) {
    return await action(async () => {
      if (view.outbox.length) throw new Error("请先完成当前设备的待同步录入。");
      const result = await request("/api/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: crypto.randomUUID(),
          deviceId: view.prefs.deviceId,
          type,
          data,
          at: new Date().toISOString(),
        }),
      });
      await acceptServerState(result.state);
      setNotice("变更已保存，操作记录已留存。");
      showToast("变更已保存，操作记录已留存。", "success");
    });
  }
  async function downloadTeamJson() {
    setExporting(true);
    setExportError("");
    try {
      const res = await fetch("/api/export", {
        method: "GET",
        credentials: "same-origin",
        headers: {
          "X-CryoKeep-Client": "web",
          ...(activeUserId ? { "X-User-Id": activeUserId } : {}),
          "X-Team-Id": team.id,
        },
      });
      if (!res.ok) {
        let message = "导出失败，请稍后重试。";
        try {
          const body = await res.json();
          if (body?.error) message = body.error;
        } catch {
          /* 非 JSON 错误响应 */
        }
        throw new Error(message);
      }
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") || "";
      const match = /filename="?([^";]+)"?/i.exec(disposition);
      const filename = match?.[1] || `cryokeep-team-${team.id}.json`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setExportError(e.message || "导出失败，请稍后重试。");
    } finally {
      setExporting(false);
    }
  }
  const nav = [
    ["overview", LayoutDashboard, "概览"],
    ["inventory", Archive, "样本库存"],
    ["warehouse", Cuboid, "项目仓库"],
    ["members", Users, "团队成员"],
    ...(manage ? [["audit", History, "操作记录"]] : []),
    ["subscription", CreditCard, "订阅与用量"],
  ];
  const currentLabel = nav.find((n) => n[0] === tab)?.[2] || "概览";
  function changeTab(t) {
    setTab(t);
    setError("");
    setNotice("");
    setNavOpen(false);
    if ((t === "audit" || t === "overview") && manage) loadAudit();
  }
  function startRecording() {
    setReturnTab(tab === "record" ? "overview" : tab);
    setError("");
    setNotice("");
    setTab("record");
    setNavOpen(false);
  }
  /* 重新播放录入教程：清除当前用户+设备的「已看过」标记，
     再切到录入 tab 让 App 重新挂载并自动弹出 5 步导航教程。 */
  function replayEntryTour() {
    const deviceId = view.prefs?.deviceId || "device";
    try {
      localStorage.removeItem(`cryokeep-tour-v1:${user.id}:${deviceId}`);
    } catch {}
    setGuideOpen(false);
    startRecording();
  }
  function backFromRecording() {
    setTab(returnTab);
    setError("");
    setNotice("");
  }
  function showToast(text, type = "error") {
    if (!text) return;
    setToast({ text, type });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4500);
  }
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  const stored = view.state.samples.filter(
    (s) => s.inventoryStatus === "stored",
  ).length;
  const pending = view.state.samples.filter(
    (s) => (s.inventoryStatus || "registered") === "registered",
  ).length;
  const blanks = view.state.samples.filter((s) => !s.code).length;
  const unassignedBoxes = view.state.boxes.filter((b) => !b.projectId).length;
  const connection =
    view.status === "online"
      ? { text: "已连接", online: true }
      : view.outbox.length
        ? { text: `${view.outbox.length} 条待同步`, online: false }
        : { text: "连接待确认", online: false };
  const plan = planOf(team.plan);
  const projectCount = (view.state.projects || []).length;
  const containerCount = (view.state.containers || []).length;
  const onboardingSteps = [
    {
      key: "members",
      label: "邀请团队成员",
      desc: "添加录入员或管理员，分配操作权限。",
      done: members.length > 1,
      cta: manage ? "邀请成员" : "查看成员",
      go: () => changeTab("members"),
    },
    {
      key: "project",
      label: "创建第一个项目",
      desc: "项目用于归集样本盒与容器。",
      done: projectCount > 0,
      cta: "创建项目",
      go: () => changeTab("warehouse"),
    },
    {
      key: "box",
      label: "录入第一个样本盒",
      desc: "创建样本盒后扫码或手动录入。",
      done: view.state.boxes.length > 0,
      cta: canRecord ? "开始录入" : "查看样本",
      go: canRecord ? startRecording : () => changeTab("inventory"),
    },
    {
      key: "container",
      label: "为项目添加容器",
      desc: "容器用于安排样本盒的库位。",
      done: containerCount > 0,
      cta: "添加容器",
      go: () => changeTab("warehouse"),
    },
  ];
  const onboardingDone = onboardingSteps.filter((step) => step.done).length;
  const showOnboarding =
    !onboardingHidden &&
    onboardingDone < onboardingSteps.length &&
    (view.state.boxes.length < 2 || members.length < 2);
  const daysLeft = Math.ceil((team.expires - Date.now()) / 86400000);
  const remainingDays = Math.max(0, daysLeft);
  const subscriptionMessage = editable
    ? `${team.status === "trial" ? "试用期" : "订阅有效期"}至 ${date(team.expires)}（剩余 ${remainingDays} 天）`
    : "服务已暂停，数据仍可查看和导出";
  const subscriptionLabel =
    team.status === "trial"
      ? "试用中"
      : team.status === "active"
        ? "已开通"
        : "已暂停";
  const subscriptionTone =
    team.status === "trial"
      ? "warning"
      : team.status === "active"
        ? "success"
        : "danger";
  const subscriptionTodo = !editable
    ? {
        key: "expiry",
        label: "服务已暂停",
        count: "",
        action: "查看",
        go: () => changeTab("subscription"),
      }
    : {
        key: "expiry",
        label: team.status === "trial" ? "试用期剩余" : "订阅剩余",
        count: `${remainingDays} 天`,
        action: "查看",
        go: () => changeTab("subscription"),
      };
  const todos = [
    pending > 0 && {
      key: "pending",
      label: "待入库",
      count: `${pending} 管`,
      action: "去处理",
      go: () => {
        setInvFilter("registered");
        changeTab("inventory");
      },
    },
    blanks > 0 && {
      key: "blank",
      label: "空标签",
      count: `${blanks} 管`,
      action: "去处理",
      go: () => {
        setInvFilter("blank");
        changeTab("inventory");
      },
    },
    unassignedBoxes > 0 && {
      key: "project",
      label: "未归入项目",
      count: `${unassignedBoxes} 盒`,
      action: "去处理",
      go: () => changeTab("warehouse"),
    },
    subscriptionTodo,
    view.outbox.length > 0 && {
      key: "sync",
      label: "待同步录入",
      count: `${view.outbox.length} 条`,
      action: "去处理",
      go: () =>
        action(async () => {
          await sync();
          await refreshTeam();
        }),
    },
  ].filter(Boolean);
  const pageDesc = {
    overview: `共 ${view.state.samples.length} 管，待入库 ${pending} 管`,
    inventory: "搜索编号或盒名，按状态与项目筛选",
    warehouse: "按项目归集样本盒，规划容器与安放位置",
    members: `共 ${members.length} 人，可用名额 ${Math.max(0, team.seats - members.length)} 人`,
    audit: "样本操作与管理记录，按时间倒序",
    subscription: "服务状态、到期时间与用量",
  }[tab];
  if (tab === "record")
    return (
      <div className="p-focus-wrap">
        <header className="p-focus-bar">
          <button className="p-focus-back" onClick={backFromRecording}>
            <ArrowLeft size={16} />
            返回团队管理
          </button>
          <span className="p-focus-context">
            {team.name} · {user.name}
          </span>
          <span className="p-focus-sync">
            <span
              className={`p-dot ${connection.online ? "online" : ""}`}
              aria-hidden="true"
            />
            <span className="p-sync-text">{connection.text}</span>
          </span>
        </header>
        <div className="p-focus-body">
          <App embedded onWarehouse={() => changeTab("warehouse")} />
        </div>
      </div>
    );
  return (
    <div className={`portal p-workspace ${navOpen ? "p-nav-open" : ""}`}>
      <button
        className="p-nav-backdrop"
        tabIndex={-1}
        aria-hidden="true"
        onClick={() => setNavOpen(false)}
      />
      <aside className="p-sidebar">
        <a className="p-brand" href="/" aria-label="冻存助手首页">
          <Snowflake size={20} />
          <strong>冻存助手</strong>
          <span className="p-brand-en">CryoKeep</span>
        </a>
        <div className="p-current-team">
          <span className="p-team-icon">
            <Building2 size={16} />
          </span>
          <span className="p-current-team-text">
            <strong>{team.name}</strong>
            <small>
              {roles[team.role]} ·{" "}
              {team.status === "trial" ? "试用团队" : "团队空间"}
            </small>
          </span>
        </div>
        <nav aria-label="团队管理">
          {nav.map(([key, Icon, label]) => (
            <button
              key={key}
              className={tab === key ? "active" : ""}
              onClick={() => changeTab(key)}
            >
              <Icon size={18} />
              <span>{label}</span>
              <ChevronRight
                size={16}
                className="p-nav-chevron"
                aria-hidden="true"
              />
            </button>
          ))}
        </nav>
        <button
          type="button"
          className="p-help-entry"
          onClick={() => {
            setNavOpen(false);
            setGuideOpen(true);
          }}
        >
          <HelpCircle size={18} aria-hidden="true" />
          <span>使用指南</span>
          <ChevronRight
            size={16}
            className="p-nav-chevron"
            aria-hidden="true"
          />
        </button>
        <div className="p-sidebar-bottom">
          <span className="p-avatar" aria-hidden="true">
            {user.name.slice(0, 1)}
          </span>
          <span className="p-sidebar-user">
            <strong>{user.name}</strong>
            <small>{user.email}</small>
          </span>
          <button
            className="p-icon-btn"
            aria-label="退出账户"
            title="退出账户"
            onClick={() => leave(true)}
          >
            <LogOut size={16} />
          </button>
        </div>
        <button className="p-switch" onClick={() => leave(false)}>
          切换 / 创建团队
        </button>
      </aside>
      <div className="p-content">
        <header className="p-topbar">
          <div className="p-topbar-left">
            <button
              className="p-menu"
              aria-label="菜单"
              title="菜单"
              onClick={() => setNavOpen(true)}
            >
              <Menu size={18} />
            </button>
            <span className="p-crumb">
              <span className="p-crumb-prefix">团队空间 / </span>
              {currentLabel}
            </span>
          </div>
          <div className="p-topbar-right">
            <span className="p-sync" title={connection.text}>
              <span
                className={`p-dot ${connection.online ? "online" : ""}`}
                aria-hidden="true"
              />
              <span className="p-sync-text">{connection.text}</span>
            </span>
            <button
              className="p-icon-btn"
              aria-label="刷新数据"
              title="刷新数据"
              onClick={() =>
                action(async () => {
                  await sync();
                  await refreshTeam();
                })
              }
            >
              <RefreshCw size={16} />
            </button>
            {canRecord && (
              <button
                className={`${tab === "warehouse" ? "p-secondary" : "p-primary"} p-topbar-primary`}
                aria-label="开始录入"
                onClick={startRecording}
              >
                <ScanLine size={16} />
                <span className="p-topbar-label">开始录入</span>
              </button>
            )}
          </div>
        </header>
        <main className="p-main">
          {!editable && (
            <p className="p-banner">
              订阅已到期或暂停：当前只能查看与导出数据，续期后恢复录入与管理。
            </p>
          )}
          {error && (
            <p className="p-error" role="alert">
              {error}
            </p>
          )}
          {view.error && (
            <p className="p-error" role="alert">
              {view.error}
              {view.status === "auth" && (
                <button className="p-link" onClick={() => location.reload()}>
                  重新验证账户
                </button>
              )}
            </p>
          )}
          {notice && (
            <p className="p-success" role="status">
              {notice}
            </p>
          )}
          <div className="p-page-head">
            <div>
              <h1>{currentLabel}</h1>
              {pageDesc && <p className="p-page-desc">{pageDesc}</p>}
            </div>
            {["overview", "inventory"].includes(tab) && (
              <button
                className="p-secondary"
                disabled={!view.ready}
                onClick={() => saveCSV(view.state)}
              >
                <Download size={16} />
                导出 CSV
              </button>
            )}
          </div>
          {!view.ready ? (
            <p className="p-muted">正在加载团队数据…</p>
          ) : (
            <>
              {tab === "overview" && (
                <>
                  <div className="p-metrics">
                    {[
                      ["样本总数", view.state.samples.length],
                      ["待入库", pending],
                      ["在库", stored],
                      ["样本盒", view.state.boxes.length],
                    ].map(([label, n]) => (
                      <div className="p-card p-metric" key={label}>
                        <span>{label}</span>
                        <strong>{n.toLocaleString("zh-CN")}</strong>
                      </div>
                    ))}
                  </div>
                  {showOnboarding && (
                    <section
                      className="p-card p-onboarding"
                      aria-labelledby="p-onboarding-title"
                    >
                      <div className="p-section-heading">
                        <h2 id="p-onboarding-title">开始使用</h2>
                        <div className="p-onboarding-actions">
                          <span className="p-muted p-small">
                            已完成 {onboardingDone} / {onboardingSteps.length}
                          </span>
                          <button
                            className="p-link"
                            onClick={() => {
                              dismissOnboardingFor(team.id);
                              setOnboardingHidden(true);
                            }}
                          >
                            不再显示
                          </button>
                        </div>
                      </div>
                      <ol className="p-steps">
                        {onboardingSteps.map((step, index) => (
                          <li
                            key={step.key}
                            className={`p-step ${step.done ? "is-done" : ""}`}
                          >
                            <span className="p-step-mark" aria-hidden="true">
                              {step.done ? <Check size={13} /> : index + 1}
                            </span>
                            <strong>{step.label}</strong>
                            <small>{step.desc}</small>
                            {step.done ? (
                              <span className="p-tag p-tag-success p-step-tag">
                                已完成
                              </span>
                            ) : (
                              <button
                                className="p-link p-step-link"
                                onClick={step.go}
                              >
                                {step.cta}
                              </button>
                            )}
                          </li>
                        ))}
                      </ol>
                    </section>
                  )}
                  <div className="p-overview-grid">
                    <section className="p-card">
                      <div className="p-section-heading">
                        <h2>待处理</h2>
                      </div>
                      {todos.length ? (
                        <div className="p-todos">
                          {todos.map((todo) => (
                            <div className="p-todo" key={todo.key}>
                              <span className="p-todo-label">{todo.label}</span>
                              {todo.count && (
                                <span className="p-todo-count">{todo.count}</span>
                              )}
                              <button className="p-link" onClick={todo.go}>
                                {todo.action || "去处理"}
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="p-todo-empty">
                          <strong>暂无待处理事项</strong>
                          <p className="p-muted p-small">
                            样本库存、项目归集与订阅状态均正常。
                          </p>
                        </div>
                      )}
                    </section>
                    <section className="p-card">
                      <div className="p-section-heading">
                        <h2>{manage ? "最近操作" : "最近录入"}</h2>
                        <button
                          className="p-link"
                          onClick={() =>
                            changeTab(manage ? "audit" : "inventory")
                          }
                        >
                          查看全部
                        </button>
                      </div>
                      {manage ? (
                        !audit ? (
                          <p className="p-muted">正在加载操作记录…</p>
                        ) : audit.operations.length ? (
                          <div className="p-table-wrap">
                            <table className="p-table-fluid">
                              <thead>
                                <tr>
                                  <th>时间</th>
                                  <th>操作人</th>
                                  <th>操作</th>
                                  <th className="p-col-sm">对象</th>
                                </tr>
                              </thead>
                              <tbody>
                                {audit.operations.slice(0, 8).map((op) => (
                                  <tr key={op.id}>
                                    <td className="p-nowrap p-muted">
                                      {date(op.receivedAt)}
                                    </td>
                                    <td>{op.operator}</td>
                                    <td>
                                      {operationLabels[op.type] || op.type}
                                    </td>
                                    <td className="p-cell-ellipsis p-col-sm">
                                      {describeOperation(op, view.state)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <Empty
                            title="暂无操作记录"
                            action={
                              canRecord ? (
                                <button
                                  className="p-secondary"
                                  onClick={startRecording}
                                >
                                  开始录入
                                </button>
                              ) : null
                            }
                          >
                            完成一次录入或库存变更后，记录会显示在这里。
                          </Empty>
                        )
                      ) : view.state.samples.length ? (
                        <SampleTable
                          state={view.state}
                          samples={view.state.samples.slice(-8).reverse()}
                        />
                      ) : (
                        <Empty title="团队还没有样本">
                          创建样本盒并完成录入后，样本会显示在这里。
                        </Empty>
                      )}
                    </section>
                  </div>
                </>
              )}
              {tab === "inventory" && (
                <Inventory
                  state={view.state}
                  allowed={inventory && editable}
                  editable={editable && team.role !== "viewer"}
                  userId={user.id}
                  busy={busy}
                  operate={operate}
                  initialFilter={invFilter}
                  onStartRecord={canRecord ? startRecording : undefined}
                  teamId={team.id}
                />
              )}
              {tab === "warehouse" && (
                <Suspense fallback={<p className="p-muted">正在载入三维仓库…</p>}>
                  <Warehouse
                    state={view.state}
                    user={user}
                    team={team}
                    members={members}
                    editable={editable}
                    busy={busy}
                    operate={operate}
                  />
                </Suspense>
              )}
              {tab === "members" && (
                <Members
                  members={members}
                  user={user}
                  team={team}
                  manage={manage && editable}
                  busy={busy}
                  action={action}
                  refresh={refreshTeam}
                />
              )}
              {tab === "subscription" && (
                <div className="p-subscription">
                  <div className={`p-status-banner p-status-${subscriptionTone}`}>
                    <span className={`p-tag p-tag-${subscriptionTone}`}>
                      {subscriptionLabel}
                    </span>
                    <span>{subscriptionMessage}</span>
                  </div>
                  <section className="p-card">
                    <div className="p-plan-row">
                      <div>
                        <h2>当前套餐</h2>
                        <p className="p-page-desc">
                          {plan.features.join(" · ")}
                        </p>
                      </div>
                      <span className="p-tag p-tag-info">{plan.name}</span>
                    </div>
                    <dl className="p-dl">
                      <div>
                        <dt>到期时间</dt>
                        <dd>{date(team.expires)}</dd>
                      </div>
                      <div>
                        <dt>成员用量</dt>
                        <dd>
                          {members.length} / {team.seats} 人
                        </dd>
                      </div>
                      <div>
                        <dt>样本记录</dt>
                        <dd>{view.state.samples.length} 管</dd>
                      </div>
                      <div>
                        <dt>样本盒</dt>
                        <dd>{view.state.boxes.length} 盒</dd>
                      </div>
                    </dl>
                    <div className="p-team-id">
                      <Field label="团队编号">
                        <input
                          readOnly
                          value={team.id}
                          onFocus={(e) => e.target.select()}
                        />
                      </Field>
                      <button
                        className="p-secondary"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(team.id);
                            setCopied(true);
                            setTimeout(() => setCopied(false), 1500);
                          } catch {
                            setError("复制失败，请选中团队编号后手动复制。");
                          }
                        }}
                      >
                        <Copy size={16} />
                        {copied ? "已复制" : "复制"}
                      </button>
                    </div>
                  </section>
                  <p className="p-note p-subscription-note">
                    当前由平台运营人工开通与续期：向运营方提供团队编号，确认套餐后由运营方开通。在线收款暂未接入，页面不会自动扣款或续费。
                  </p>
                  <section className="p-card p-export-card">
                    <div className="p-section-heading">
                      <h2>数据与导出</h2>
                    </div>
                    <p className="p-page-desc">
                      导出样本明细或完整团队数据，用于归档与迁移。
                    </p>
                    <div className="p-export-actions">
                      <button
                        className="p-secondary"
                        onClick={() => saveCSV(view.state)}
                      >
                        <Download size={16} />
                        导出样本 CSV
                      </button>
                      {manage && (
                        <button
                          className="p-secondary"
                          disabled={exporting}
                          onClick={downloadTeamJson}
                        >
                          <Download size={16} />
                          {exporting ? "正在导出…" : "下载团队数据 JSON"}
                        </button>
                      )}
                    </div>
                    {exportError && (
                      <p className="p-error" role="alert">
                        {exportError}
                      </p>
                    )}
                  </section>
                </div>
              )}
              {tab === "audit" && (
                <section className="p-card p-audit">
                  <div className="p-tabs" role="tablist" aria-label="操作记录类型">
                    <button
                      role="tab"
                      aria-selected={auditTab === "operations"}
                      className={auditTab === "operations" ? "active" : ""}
                      onClick={() => setAuditTab("operations")}
                    >
                      样本操作
                    </button>
                    <button
                      role="tab"
                      aria-selected={auditTab === "account"}
                      className={auditTab === "account" ? "active" : ""}
                      onClick={() => setAuditTab("account")}
                    >
                      管理记录
                    </button>
                  </div>
                  {!audit ? (
                    <p className="p-muted">正在加载操作记录…</p>
                  ) : auditTab === "operations" ? (
                    audit.operations.length ? (
                      <div className="p-table-wrap">
                        <table className="p-table-fluid">
                          <thead>
                            <tr>
                              <th>时间</th>
                              <th>操作人</th>
                              <th>操作</th>
                              <th className="p-col-sm">对象</th>
                            </tr>
                          </thead>
                          <tbody>
                            {audit.operations.map((op) => (
                              <tr key={op.id}>
                                <td className="p-nowrap p-muted">
                                  {date(op.receivedAt)}
                                </td>
                                <td>{op.operator}</td>
                                <td>{operationLabels[op.type] || op.type}</td>
                                <td className="p-cell-ellipsis p-col-sm">
                                  {describeOperation(op, view.state)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <Empty
                        title="暂无样本操作记录"
                        action={
                          canRecord ? (
                            <button className="p-secondary" onClick={startRecording}>
                              开始录入
                            </button>
                          ) : null
                        }
                      >
                        完成一次录入或库存变更后，记录会显示在这里。
                      </Empty>
                    )
                  ) : audit.account.length ? (
                    <div className="p-table-wrap">
                      <table className="p-table-fluid">
                        <thead>
                          <tr>
                            <th>时间</th>
                            <th>操作</th>
                            <th>操作人</th>
                            <th className="p-col-sm">详情</th>
                          </tr>
                        </thead>
                        <tbody>
                          {audit.account.map((row) => (
                            <tr key={row.id}>
                              <td className="p-nowrap p-muted">
                                {date(row.at)}
                              </td>
                              <td>
                                {accountActionLabels[row.action] || row.action}
                              </td>
                              <td>{row.actor_name || "平台运营"}</td>
                              <td className="p-cell-ellipsis p-col-sm">{row.detail}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <Empty
                      title="暂无管理记录"
                      action={
                        <button
                          className="p-secondary"
                          onClick={() => changeTab("members")}
                        >
                          查看成员
                        </button>
                      }
                    >
                      邀请成员、变更权限或更新订阅后，记录会显示在这里。
                    </Empty>
                  )}
                </section>
              )}
            </>
          )}
        </main>
      </div>
      {guideOpen && (
        <GuideSheet
          onClose={() => setGuideOpen(false)}
          onReplay={replayEntryTour}
        />
      )}
      {toast && (
        <div
          className={`p-toast ${toast.type === "error" ? "is-error" : "is-success"}`}
          role={toast.type === "error" ? "alert" : "status"}
          aria-live={toast.type === "error" ? "assertive" : "polite"}
        >
          <span className="p-toast-text">{toast.text}</span>
          <button
            type="button"
            className="p-toast-close"
            aria-label="关闭提示"
            onClick={() => {
              clearTimeout(toastTimer.current);
              setToast(null);
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
function labelImageUrl(sample, teamId) {
  const image = sample?.image;
  if (!image) return "";
  if (image.url) return image.url;
  if (image.id && image.ext && teamId)
    return `/api/attachments/${teamId}/${image.id}.${image.ext}`;
  return "";
}
function LabelImage({ url, alt }) {
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <p className="p-label-image-error" role="status">
        图片加载失败
      </p>
    );
  return (
    <figure className="p-label-image">
      <figcaption>标签图片</figcaption>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        title="在新标签页查看原图"
        aria-label="在新标签页查看标签原图"
      >
        <img
          src={url}
          alt={alt}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      </a>
    </figure>
  );
}
function SampleTable({ state, samples, onSelect, selectedId }) {
  return (
    <div className="p-table-wrap">
      <table className="p-table-fluid p-table-rows">
        <thead>
          <tr>
            <th>样本编号</th>
            <th>样本盒 / 格位</th>
            <th className="p-col-sm">项目</th>
            <th className="p-col-sm">库位</th>
            <th>状态</th>
            <th className="p-col-sm">录入人</th>
            {onSelect && <th>操作</th>}
          </tr>
        </thead>
        <tbody>
          {samples.map((s) => {
            const b = state.boxes.find((x) => x.id === s.boxId);
            return (
              <tr
                key={s.id}
                className={selectedId === s.id ? "p-row-selected" : undefined}
                onClick={
                  onSelect
                    ? (e) => {
                        if (window.matchMedia?.("(max-width: 760px)").matches) {
                          // 行点击等价于点「查看」：先把焦点交给行内按钮，
                          // 关闭 sheet 时焦点可回到触发元素。
                          e.currentTarget.querySelector("button")?.focus();
                          onSelect(s.id);
                        }
                      }
                    : undefined
                }
              >
                <td>
                  <span className="p-sample-code">
                    <strong>{s.code || "空标签待核对"}</strong>
                    {s.image && (
                      <span
                        className="p-image-flag"
                        role="img"
                        aria-label="含标签图片"
                        title="含标签图片"
                      >
                        <ImageIcon size={14} aria-hidden="true" />
                      </span>
                    )}
                  </span>
                </td>
                <td>
                  {b?.name}
                  <span className="p-muted">
                    {" "}
                    / {b && slotLabel(s.slot, b.cols)}
                  </span>
                </td>
                <td className="p-col-sm">
                  {(state.projects || []).find((p) => p.id === b?.projectId)
                    ?.name || "未分配"}
                </td>
                <td className="p-col-sm">
                  {[b?.location.freezer, b?.location.rack, b?.location.shelf]
                    .filter(Boolean)
                    .join(" / ") || "未登记位置"}
                </td>
                <td>
                  <span className={tagClass(s.inventoryStatus || "registered")}>
                    {statuses[s.inventoryStatus || "registered"]}
                  </span>
                </td>
                <td className="p-col-sm">{s.operator}</td>
                {onSelect && (
                  <td className="p-row-action">
                    <button
                      className="p-link"
                      onClick={() => onSelect(s.id)}
                    >
                      <span className="p-row-action-text">查看</span>
                      <ChevronRight
                        size={16}
                        className="p-row-chevron"
                        aria-hidden="true"
                      />
                    </button>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
function Inventory({
  state,
  allowed: globalAllowed,
  editable,
  userId,
  busy,
  operate,
  initialFilter,
  onStartRecord,
  teamId,
}) {
  const [search, setSearch] = useState(""),
    [filter, setFilter] = useState(initialFilter || "all"),
    [projectFilter, setProjectFilter] = useState("all"),
    [selected, setSelected] = useState(null),
    [page, setPage] = useState(0);
  const query = search.normalize("NFKC").trim().toUpperCase();
  const matches = state.samples.filter(
    (s) =>
      (projectFilter === "all" ||
        (state.boxes.find((b) => b.id === s.boxId)?.projectId ||
          "unassigned") === projectFilter) &&
      (filter === "all" ||
        (filter === "blank"
          ? !s.code
          : (s.inventoryStatus || "registered") === filter)) &&
      `${s.code || ""} ${state.boxes.find((b) => b.id === s.boxId)?.name || ""}`
        .normalize("NFKC")
        .toUpperCase()
        .includes(query),
  );
  const sample = state.samples.find((s) => s.id === selected),
    box = sample && state.boxes.find((b) => b.id === sample.boxId);
  const allowed =
    globalAllowed ||
    (editable &&
      (state.projects || []).some(
        (p) => p.id === box?.projectId && p.managerIds.includes(userId),
      ));
  const drawerRef = useRef(null);
  const triggerRef = useRef(null);
  const filtering = !!query || filter !== "all" || projectFilter !== "all";
  function closeDetail() {
    setSelected(null);
  }
  function openDetail(id) {
    triggerRef.current = document.activeElement;
    setSelected(id);
  }
  // 样本详情抽屉：Android 返回键先关抽屉，关闭函数与焦点恢复沿用现有逻辑。
  useBackDismiss(!!selected, closeDetail);
  useEffect(() => {
    if (!selected) return;
    const node = drawerRef.current;
    node?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setSelected(null);
        return;
      }
      if (e.key !== "Tab" || !node) return;
      const items = [
        ...node.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ];
      if (!items.length) return;
      const first = items[0],
        last = items[items.length - 1];
      if (
        e.shiftKey &&
        (document.activeElement === first || document.activeElement === node)
      ) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [selected]);
  useEffect(() => {
    if (selected) return;
    const target = triggerRef.current;
    triggerRef.current = null;
    if (target && typeof target.focus === "function") target.focus();
  }, [selected]);
  const reset = () => {
    setSearch("");
    setFilter("all");
    setProjectFilter("all");
    setPage(0);
  };
  return (
    <>
      <div className="p-toolbar">
        <label className="p-search">
          <Search size={16} />
          <input
            aria-label="搜索样本或盒子"
            placeholder="搜索样本编号或盒名"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
        </label>
        <select
          aria-label="库存状态筛选"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setPage(0);
          }}
        >
          <option value="all">全部状态</option>
          {Object.entries(statuses).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
          <option value="blank">空标签</option>
        </select>
        <select
          aria-label="筛选项目"
          value={projectFilter}
          onChange={(e) => {
            setProjectFilter(e.target.value);
            setPage(0);
          }}
        >
          <option value="all">全部项目</option>
          <option value="unassigned">未分配项目</option>
          {(state.projects || []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <span className="p-result-count">共 {matches.length} 管</span>
        {filtering && (
          <button className="p-link" onClick={reset}>
            清除筛选
          </button>
        )}
      </div>
      {sample && (
        <>
          <div
            className="p-drawer-backdrop"
            aria-hidden="true"
            onClick={closeDetail}
          />
          <section
            className="p-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="p-sample-detail-title"
            ref={drawerRef}
            tabIndex={-1}
          >
            <span className="p-drawer-grabber" aria-hidden="true" />
            <header className="p-drawer-head">
              <div>
                <h2 id="p-sample-detail-title">
                  {sample.code || "空标签待核对"}
                  <span
                    className={tagClass(
                      sample.inventoryStatus || "registered",
                    )}
                  >
                    {statuses[sample.inventoryStatus || "registered"]}
                  </span>
                </h2>
                <p className="p-page-desc">
                  {box?.name} / {box && slotLabel(sample.slot, box.cols)}
                </p>
              </div>
              <button className="p-secondary" onClick={closeDetail}>
                关闭
              </button>
            </header>
            <div className="p-drawer-body">
              {labelImageUrl(sample, teamId) && (
            <LabelImage
              url={labelImageUrl(sample, teamId)}
              alt={
                sample.code
                  ? `样本 ${sample.code} 的标签图片`
                  : "样本标签图片"
              }
            />
          )}
          <div className="p-two p-detail-grid">
            <form
              key={`${box.id}-${box.locationVersion || 0}`}
              onSubmit={(e) => {
                e.preventDefault();
                operate("SET_LOCATION", {
                  boxId: box.id,
                  expectedVersion: box.locationVersion || 0,
                  ...Object.fromEntries(new FormData(e.currentTarget)),
                });
              }}
            >
              <h3>整盒存储位置</h3>
              <p className="p-note">
                {box.placement
                  ? "此盒已纳入容器管理，请在项目仓库中调整位置。"
                  : "变更将更新本盒全部样本的位置。"}
              </p>
              {[
                ["freezer", "冰箱"],
                ["rack", "架"],
                ["shelf", "层"],
              ].map(([key, label]) => (
                <Field key={key} label={label}>
                  <input
                    name={key}
                    defaultValue={box.location[key]}
                    required={key === "freezer"}
                    maxLength={60}
                    disabled={!allowed || !!box.placement}
                  />
                </Field>
              ))}
              {allowed && !box.placement && (
                <button className="p-secondary" disabled={busy}>
                  保存整盒位置
                </button>
              )}
            </form>
            <form
              key={`${sample.id}-${sample.inventoryVersion || 0}`}
              onSubmit={(e) => {
                e.preventDefault();
                operate("SET_INVENTORY", {
                  sampleId: sample.id,
                  expectedVersion: sample.inventoryVersion || 0,
                  ...Object.fromEntries(new FormData(e.currentTarget)),
                });
              }}
            >
              <h3>库存流转</h3>
              {allowed &&
              transitions[sample.inventoryStatus || "registered"].length > 0 ? (
                <>
                  <Field label="操作后状态">
                    <select name="status">
                      {transitions[sample.inventoryStatus || "registered"].map(
                        (s) => (
                          <option key={s} value={s}>
                            {statuses[s]}
                          </option>
                        ),
                      )}
                    </select>
                  </Field>
                  <Field label="操作说明 / 领用人">
                    <textarea
                      name="reason"
                      required
                      maxLength={200}
                      placeholder="例如：已核对实物入库；张三领用用于实验"
                    />
                  </Field>
                  <button className="p-primary" disabled={busy}>
                    确认变更
                  </button>
                </>
              ) : (
                <p className="p-muted">
                  {allowed ? "样本已结束流转。" : "当前权限仅可查看库存。"}
                </p>
              )}
              <h3 className="p-history-title">流转历史</h3>
              {sample.inventoryHistory?.length ? (
                sample.inventoryHistory
                  .slice()
                  .reverse()
                  .map((h, i) => (
                    <div className="p-history" key={i}>
                      <strong>
                        {statuses[h.from]} → {statuses[h.to]}
                      </strong>
                      <p>{h.reason}</p>
                      <small>
                        {h.operator} · {date(h.at)}
                      </small>
                    </div>
                  ))
              ) : (
                <p className="p-muted">尚无流转记录。</p>
              )}
            </form>
              </div>
            </div>
          </section>
        </>
      )}
      <section className="p-card p-flush">
        {matches.length ? (
          <>
            <SampleTable
              state={state}
              samples={matches.slice(page * 30, (page + 1) * 30)}
              onSelect={openDetail}
              selectedId={selected}
            />
            <div className="p-pagination">
              <span>
                第 {page + 1} / {Math.ceil(matches.length / 30) || 1} 页
              </span>
              <button
                className="p-secondary"
                disabled={!page}
                onClick={() => setPage(page - 1)}
              >
                上一页
              </button>
              <button
                className="p-secondary"
                disabled={(page + 1) * 30 >= matches.length}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </button>
            </div>
          </>
        ) : (
          <Empty
            title="没有匹配的样本"
            action={
              filtering ? (
                <button className="p-secondary" onClick={reset}>
                  清除筛选
                </button>
              ) : editable && onStartRecord ? (
                <button className="p-primary" onClick={onStartRecord}>
                  开始录入
                </button>
              ) : null
            }
          >
            {filtering
              ? "调整搜索或筛选条件后重试。"
              : "当前团队还没有样本，创建样本盒后开始录入。"}
          </Empty>
        )}
      </section>

    </>
  );
}
function Members({ members, user, team, manage, busy, action, refresh }) {
  const [invitation, setInvitation] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <>
      <section className="p-card">
        <div className="p-section-heading">
          <h2>成员</h2>
          {manage && (
            <button
              className="p-primary"
              onClick={() => setInviteOpen(!inviteOpen)}
            >
              <Plus size={16} />
              邀请成员
            </button>
          )}
        </div>
        <div className="p-table-wrap">
          <table className="p-table-fluid">
            <thead>
              <tr>
                <th>成员</th>
                <th className="p-col-sm">邮箱</th>
                <th>角色</th>
                {manage && <th>操作</th>}
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id}>
                  <td>
                    <strong>{m.name}</strong>
                    {m.id === user.id && (
                      <span className="p-muted">（你）</span>
                    )}
                  </td>
                  <td className="p-col-sm">{m.email}</td>
                  <td>{roles[m.role]}</td>
                  {manage && (
                    <td>
                      {m.role !== "owner" &&
                        m.id !== user.id &&
                        (team.role === "owner" || m.role !== "admin") && (
                          <select
                            className="p-select-inline"
                            aria-label={`设置 ${m.name} 的角色`}
                            value={m.role}
                            disabled={busy}
                            onChange={(e) => {
                              const role = e.target.value;
                              action(async () => {
                                await api(
                                  "/api/members",
                                  { userId: m.id, role },
                                  "PATCH",
                                  team.id,
                                );
                                await refresh();
                              });
                            }}
                          >
                            {Object.entries(roles)
                              .filter(
                                ([key]) =>
                                  key !== "owner" &&
                                  (team.role === "owner" || key !== "admin"),
                              )
                              .map(([key, label]) => (
                                <option key={key} value={key}>
                                  {label}
                                </option>
                              ))}
                            <option value="remove">移出团队</option>
                          </select>
                        )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="p-note">{roleHints}</p>
      </section>
      {manage && inviteOpen && (
        <form
          className="p-card p-invite"
          onSubmit={(e) => {
            e.preventDefault();
            const payload = Object.fromEntries(new FormData(e.currentTarget));
            action(async () => {
              const result = await api(
                "/api/invitations",
                payload,
                "POST",
                team.id,
              );
              setInvitation(result.invitation);
            });
          }}
        >
          <div className="p-section-heading">
            <h2>邀请成员</h2>
          </div>
          <div className="p-two">
            <Field label="成员邮箱">
              <input name="email" type="email" required />
            </Field>
            <Field label="角色">
              <select name="role" defaultValue="recorder">
                {Object.entries(roles)
                  .filter(
                    ([key]) =>
                      key !== "owner" &&
                      (team.role === "owner" || key !== "admin"),
                  )
                  .map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
              </select>
            </Field>
          </div>
          <p className="p-note">
            邀请码有效期 3 天，仅限指定邮箱；请自行发送给该成员。
          </p>
          <button className="p-primary" disabled={busy}>
            <Plus size={16} />
            生成邀请码
          </button>
          {invitation && (
            <div className="p-team-id">
              <Field label="邀请码">
                <input
                  readOnly
                  value={invitation}
                  onFocus={(e) => e.target.select()}
                />
              </Field>
              <button
                className="p-secondary"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(invitation);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  } catch {
                    /* 允许手动选中复制 */
                  }
                }}
              >
                <Copy size={16} />
                {copied ? "已复制" : "复制"}
              </button>
            </div>
          )}
        </form>
      )}
    </>
  );
}
