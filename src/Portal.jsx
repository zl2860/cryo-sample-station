import React, { useEffect, useState, lazy, Suspense } from "react";
import {
  Snowflake,
  LayoutDashboard,
  Archive,
  Users,
  CreditCard,
  ScanLine,
  LogOut,
  ArrowRight,
  Search,
  Download,
  RefreshCw,
  ShieldCheck,
  History,
  Plus,
  Building2,
  Cuboid,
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
const transitions = {
  registered: ["stored", "destroyed"],
  stored: ["checked_out", "consumed", "destroyed"],
  checked_out: ["stored", "consumed", "destroyed"],
  consumed: [],
  destroyed: [],
};
const date = (value) => new Date(value).toLocaleString("zh-CN");
async function api(route, data, method = "POST", teamId) {
  const res = await fetch(route, {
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
  const body = await res.json();
  if (!res.ok)
    throw Object.assign(new Error(body.error || "请求失败"), {
      status: res.status,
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
function Empty({ title, children }) {
  return (
    <div className="p-empty">
      <Archive size={32} />
      <h3>{title}</h3>
      <p>{children}</p>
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
  if (error)
    return (
      <div className="portal p-auth">
        <h1>暂时无法连接服务</h1>
        <p role="alert">{error}</p>
        <button onClick={() => location.reload()}>重新连接</button>
      </div>
    );
  if (!boot) return <div className="portal p-loading">正在连接 CryoKeep…</div>;
  if (boot.legacy) return <App />;
  if (boot.guest) return <Auth onSuccess={setBoot} />;
  const selected = boot.teams.find(
    (t) => t.id === sessionStorage.getItem("cryokeep-team"),
  );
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
      <div className="p-auth-story">
        <div className="p-brand">
          <Snowflake /> CryoKeep <span>团队版</span>
        </div>
        <div>
          <p className="p-eyebrow">让每一管样本，都有迹可循</p>
          <h1>
            分布式录入。
            <br />
            统一管理样本。
          </h1>
          <p>
            从现场扫码到样本入库，为团队建立一个清晰、可追溯的样本工作空间。
          </p>
          <div className="p-auth-points">
            <span>
              <ShieldCheck /> 团队数据独立
            </span>
            <span>
              <Users /> 多人协作录入
            </span>
            <span>
              <History /> 库存流转留痕
            </span>
          </div>
        </div>
        <small>CRYOKEEP · SAMPLE WORKSPACE</small>
      </div>
      <div className="p-auth-form">
        <p className="p-eyebrow">欢迎使用冻存助手</p>
        <h2>{register ? "创建你的账户" : "登录工作空间"}</h2>
        <p className="p-muted">
          {register
            ? "创建团队可获得 14 天试用，包含 5 个成员名额。"
            : "登录后继续管理团队的样本与库存。"}
        </p>
        <form onSubmit={submit}>
          {register && (
            <Field label="你的姓名">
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
          <button className="p-primary" disabled={busy}>
            {busy ? "正在处理…" : register ? "创建账户" : "登录"}
            <ArrowRight size={17} />
          </button>
        </form>
        <button
          className="p-text"
          onClick={() => {
            setRegister(!register);
            setError("");
          }}
        >
          {register ? "已有账户？返回登录" : "还没有账户？注册"}
        </button>
        <p className="p-muted p-small">
          测试版暂不支持邮箱验证、自助找回密码或在线付款。
        </p>
      </div>
    </div>
  );
}
function TeamPicker({ account }) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const choose = (id) => {
    sessionStorage.setItem("cryokeep-team", id);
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
  return (
    <div className="portal p-picker">
      <div className="p-brand">
        <Snowflake /> CryoKeep
      </div>
      <div className="p-picker-heading">
        <div>
          <p className="p-eyebrow">你好，{account.user.name}</p>
          <h1>选择团队工作空间</h1>
          <p className="p-muted">每个团队独立管理成员、样本和订阅。</p>
        </div>
        <button
          onClick={async () => {
            await api("/api/auth/logout", {});
            sessionStorage.removeItem("cryokeep-team");
            location.reload();
          }}
        >
          退出账户
        </button>
      </div>
      {error && (
        <p className="p-error" role="alert">
          {error}
        </p>
      )}
      <div className="p-team-list">
        {account.teams.map((t) => (
          <button
            className="p-card p-team"
            key={t.id}
            onClick={() => choose(t.id)}
          >
            <Building2 />
            <span>
              <strong>{t.name}</strong>
              <small>{roles[t.role]}</small>
            </span>
            <ArrowRight />
          </button>
        ))}
      </div>
      <div className="p-two">
        <form className="p-card" onSubmit={(e) => submit(e, false)}>
          <h2>创建团队</h2>
          <p className="p-muted">14 天试用 · 5 个成员名额</p>
          <Field label="团队名称">
            <input
              name="name"
              required
              maxLength={80}
              placeholder="例如：分子生物学实验室"
            />
          </Field>
          <button className="p-primary" disabled={busy}>
            <Plus size={16} /> 创建工作空间
          </button>
        </form>
        <form className="p-card" onSubmit={(e) => submit(e, true)}>
          <h2>加入已有团队</h2>
          <p className="p-muted">
            使用管理员为 {account.user.email} 生成的邀请码。
          </p>
          <Field label="邀请码">
            <input name="invitation" required autoComplete="off" />
          </Field>
          <button className="p-secondary" disabled={busy}>
            加入团队 <ArrowRight size={16} />
          </button>
        </form>
      </div>
    </div>
  );
}
function Workspace({ user, initialTeam }) {
  const [team, setTeam] = useState(initialTeam),
    [tab, setTab] = useState("overview"),
    [members, setMembers] = useState([]),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [audit, setAudit] = useState(null);
  const view = useStore();
  const editable =
    ["trial", "active"].includes(team.status) && team.expires > Date.now();
  const manage = ["owner", "admin"].includes(team.role),
    inventory = manage || team.role === "manager";
  async function refreshTeam() {
    const result = await api("/api/team", undefined, "GET", team.id);
    setTeam(result.team);
    setMembers(result.members);
    configureWorkspace({ user, team: result.team });
  }
  useEffect(() => {
    activeUserId = user.id;
    configureWorkspace({ user, team: initialTeam });
    initialize();
    refreshTeam().catch((e) => setError(e.message));
    const timer = setInterval(
      () => refreshTeam().catch((e) => setError(e.message)),
      15000,
    );
    return () => clearInterval(timer);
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
      sessionStorage.removeItem("cryokeep-team");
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
    });
  }
  const nav = [
    ["overview", LayoutDashboard, "工作台"],
    ["inventory", Archive, "样本库存"],
    ["warehouse", Cuboid, "项目仓库 · 3D"],
    ["members", Users, "团队成员"],
    ["subscription", CreditCard, "订阅与用量"],
    ...(manage ? [["audit", History, "操作记录"]] : []),
    ...(team.role !== "viewer" && editable
      ? [["record", ScanLine, "扫码录入"]]
      : []),
  ];
  const changeTab = (t) => {
    setTab(t);
    setError("");
    setNotice("");
    if (t === "audit")
      action(async () =>
        setAudit(await api("/api/audit", undefined, "GET", team.id)),
      );
  };
  const stored = view.state.samples.filter(
    (s) => s.inventoryStatus === "stored",
  ).length;
  if (tab === "record")
    return (
      <div className="team-record-app">
        <div className="portal p-app-switch">
          <button onClick={() => changeTab("overview")}>← 返回团队管理</button>
          <span>
            {team.name} · {user.name}
          </span>
        </div>
        <App />
      </div>
    );
  return (
    <div
      className={`portal p-workspace ${tab === "record" ? "p-recording" : ""}`}
    >
      <aside className="p-sidebar">
        <a className="p-brand" href="/" aria-label="CryoKeep 首页">
          <Snowflake /> CryoKeep
        </a>
        <div className="p-current-team">
          <div className="p-team-icon">
            <Building2 size={20} />
          </div>
          <div>
            <strong>{team.name}</strong>
            <small>
              {roles[team.role]} ·{" "}
              {team.status === "trial" ? "试用团队" : "团队空间"}
            </small>
          </div>
        </div>
        <nav aria-label="团队管理">
          {nav.map(([key, Icon, label]) => (
            <button
              key={key}
              className={tab === key ? "active" : ""}
              onClick={() => changeTab(key)}
            >
              <Icon size={19} />
              {label}
              {key === "record" && <ArrowRight size={15} />}
            </button>
          ))}
        </nav>
        <div className="p-sidebar-bottom">
          <div className="p-avatar">{user.name.slice(0, 1)}</div>
          <div>
            <strong>{user.name}</strong>
            <small>{user.email}</small>
          </div>
          <button
            aria-label="退出账户"
            title="退出账户"
            onClick={() => leave(true)}
          >
            <LogOut size={18} />
          </button>
        </div>
        <button className="p-switch" onClick={() => leave(false)}>
          切换 / 创建团队
        </button>
      </aside>
      <div className="p-content">
        <header className="p-topbar">
          <span>
            团队空间{" "}
            <span className="p-muted">
              / {nav.find((n) => n[0] === tab)?.[2]}
            </span>
          </span>
          <div>
            <span
              className={`p-dot ${view.status === "online" ? "online" : ""}`}
            />
            {view.status === "online"
              ? "已连接"
              : view.outbox.length
                ? `${view.outbox.length} 条待同步`
                : "连接待确认"}
            <button
              aria-label="刷新数据"
              onClick={() =>
                action(async () => {
                  await sync();
                  await refreshTeam();
                })
              }
            >
              <RefreshCw size={16} />
            </button>
          </div>
        </header>
        {!editable && (
          <p className="p-banner">
            订阅已到期或暂停：仍可查看及导出已有数据，续期后恢复录入和管理。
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
              <button onClick={() => location.reload()}>重新验证账户</button>
            )}
          </p>
        )}
        {notice && (
          <p className="p-success" role="status">
            {notice}
          </p>
        )}
        {tab === "record" ? (
          <>
            <div className="p-recorder-note">
              当前团队：{team.name} · 录入后自动同步到团队库存
            </div>
            <App />
          </>
        ) : (
          <main className="p-main">
            <div className="p-page-heading">
              <div>
                <p className="p-eyebrow">CRYOKEEP WORKSPACE</p>
                <h1>{nav.find((n) => n[0] === tab)?.[2]}</h1>
                <p className="p-muted">
                  {
                    {
                      overview: "从采集到入库，掌握团队每一管样本的去向。",
                      inventory: "查询样本位置，管理入库、领用与归还。",
                      warehouse: "归集项目样本盒，自定义容器，并按顺序安放。",
                      members: "邀请协作者，并为每位成员分配合适的权限。",
                      subscription: "查看团队的服务状态和成员用量。",
                      audit: "查看最近 100 条样本操作与 100 条团队管理记录。",
                    }[tab]
                  }
                </p>
              </div>
              {["overview", "inventory"].includes(tab) && (
                <button
                  className="p-secondary"
                  disabled={!view.ready}
                  onClick={() => saveCSV(view.state)}
                >
                  <Download size={16} /> 导出样本
                </button>
              )}
            </div>
            {!view.ready ? (
              <p>正在加载团队数据…</p>
            ) : (
              <>
                {tab === "overview" && (
                  <>
                    <div className="p-metrics">
                      {[
                        [
                          "样本总数",
                          view.state.samples.length,
                          "已提交及本机待同步记录",
                        ],
                        ["在库样本", stored, "已验收入库"],
                        ["样本盒", view.state.boxes.length, "团队全部样本盒"],
                        [
                          "团队成员",
                          members.length,
                          `可用名额 ${team.seats} 人`,
                        ],
                      ].map(([label, n, desc]) => (
                        <div className="p-card p-metric" key={label}>
                          <span>{label}</span>
                          <strong>{n.toLocaleString()}</strong>
                          <small>{desc}</small>
                        </div>
                      ))}
                    </div>
                    <div className="p-two p-overview-grid">
                      <section className="p-card">
                        <div className="p-section-heading">
                          <h2>库存状态</h2>
                          <button onClick={() => changeTab("inventory")}>
                            查看库存 <ArrowRight size={16} />
                          </button>
                        </div>
                        {Object.entries(statuses).map(([key, label]) => {
                          const n = view.state.samples.filter(
                            (s) => (s.inventoryStatus || "registered") === key,
                          ).length;
                          return (
                            <div className="p-status-row" key={key}>
                              <span>{label}</span>
                              <div>
                                <i
                                  style={{
                                    width: `${view.state.samples.length ? (n / view.state.samples.length) * 100 : 0}%`,
                                  }}
                                />
                              </div>
                              <strong>{n}</strong>
                            </div>
                          );
                        })}
                      </section>
                      <section className="p-card p-next">
                        <span className="p-icon-large">
                          <ScanLine size={28} />
                        </span>
                        <h2>
                          {view.state.boxes.length
                            ? "继续团队的采集工作"
                            : "从第一盒样本开始"}
                        </h2>
                        <p>
                          在手机或电脑上创建样本盒，扫描编号。录入记录进入待入库列表，验收后再确认入库。
                        </p>
                        {editable && team.role !== "viewer" && (
                          <button
                            className="p-primary"
                            onClick={() => changeTab("record")}
                          >
                            开始录入 <ArrowRight size={17} />
                          </button>
                        )}
                      </section>
                    </div>
                    <section className="p-card">
                      <div className="p-section-heading">
                        <h2>最近录入</h2>
                        <span className="p-muted">最近 6 管</span>
                      </div>
                      {view.state.samples.length ? (
                        <SampleTable
                          state={view.state}
                          samples={view.state.samples.slice(-6).reverse()}
                        />
                      ) : (
                        <Empty title="团队还没有样本">
                          创建一个样本盒，开始第一次录入。
                        </Empty>
                      )}
                    </section>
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
                  />
                )}
                {tab === "warehouse" && (
                  <Suspense fallback={<p>正在载入三维仓库…</p>}>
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
                  <section className="p-card p-subscription">
                    <span className="p-tag">
                      {team.status === "trial"
                        ? "团队试用"
                        : team.status === "active"
                          ? "团队订阅"
                          : "服务暂停"}
                    </span>
                    <h2>{editable ? "团队服务已启用" : "当前为只读模式"}</h2>
                    <p className="p-muted">到期时间：{date(team.expires)}</p>
                    <div className="p-plan-line">
                      <span>成员用量</span>
                      <strong>
                        {members.length} / {team.seats} 人
                      </strong>
                    </div>
                    <div className="p-plan-line">
                      <span>样本记录</span>
                      <strong>{view.state.samples.length} 管</strong>
                    </div>
                    <div className="p-plan-line">
                      <span>已录样本盒</span>
                      <strong>{view.state.boxes.length} 盒</strong>
                    </div>
                    <p>
                      当前采用人工开通和续期。请向平台运营方提供下方团队编号，确认套餐和付款后由运营方开通。
                    </p>
                    <Field label="团队编号">
                      <input
                        readOnly
                        value={team.id}
                        onFocus={(e) => e.target.select()}
                      />
                    </Field>
                    <p className="p-muted p-small">
                      在线收款暂未接入；页面不会执行扣款或自动续费。试用期间请使用测试数据。
                    </p>
                  </section>
                )}
                {tab === "audit" && (
                  <section className="p-card">
                    {!audit ? (
                      <p>正在加载操作记录…</p>
                    ) : (
                      <>
                        <h2>样本与库存操作</h2>
                        {audit.operations.length ? (
                          <div className="p-table-wrap">
                            <table>
                              <thead>
                                <tr>
                                  <th>服务器接收时间</th>
                                  <th>操作人</th>
                                  <th>操作</th>
                                  <th>样本 / 盒子</th>
                                </tr>
                              </thead>
                              <tbody>
                                {audit.operations.map((op) => (
                                  <tr key={op.id}>
                                    <td>{date(op.receivedAt)}</td>
                                    <td>{op.operator}</td>
                                    <td>
                                      {{
                                        CREATE_BOX: "创建盒子",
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
                                      }[op.type] || op.type}
                                    </td>
                                    <td>
                                      {op.data.sampleId ||
                                        op.data.boxId ||
                                        op.data.name ||
                                        op.data.id}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <p className="p-muted">暂无样本操作记录。</p>
                        )}
                        <h2>团队管理</h2>
                        {audit.account.map((row) => (
                          <div className="p-audit-row" key={row.id}>
                            <time>{date(row.at)}</time>
                            <strong>{row.actor_name || "平台运营"}</strong>
                            <span>
                              {{
                                CREATE_TEAM: "创建团队",
                                INVITE: "邀请成员",
                                JOIN: "加入团队",
                                MEMBER_ROLE: "变更成员权限",
                                SUBSCRIPTION: "更新订阅",
                              }[row.action] || row.action}{" "}
                              · {row.detail}
                            </span>
                          </div>
                        ))}
                      </>
                    )}
                  </section>
                )}
              </>
            )}
          </main>
        )}
      </div>
    </div>
  );
}
function SampleTable({ state, samples, onSelect }) {
  return (
    <div className="p-table-wrap">
      <table>
        <thead>
          <tr>
            <th>样本编号</th>
            <th>样本盒 / 格位</th>
            <th>所属项目</th>
            <th>存储位置</th>
            <th>库存状态</th>
            <th>录入人</th>
            {onSelect && <th>操作</th>}
          </tr>
        </thead>
        <tbody>
          {samples.map((s) => {
            const b = state.boxes.find((b) => b.id === s.boxId);
            return (
              <tr key={s.id}>
                <td>
                  <strong>{s.code || "空标签待核对"}</strong>
                </td>
                <td>
                  {b?.name}{" "}
                  <span className="p-muted">
                    / {b && slotLabel(s.slot, b.cols)}
                  </span>
                </td>
                <td>
                  {(state.projects || []).find((p) => p.id === b?.projectId)
                    ?.name || "未分配"}
                </td>
                <td>
                  {[b?.location.freezer, b?.location.rack, b?.location.shelf]
                    .filter(Boolean)
                    .join(" / ") || "未登记位置"}
                </td>
                <td>
                  <span
                    className={`p-tag ${s.inventoryStatus === "stored" ? "p-tag-green" : ""}`}
                  >
                    {statuses[s.inventoryStatus || "registered"]}
                  </span>
                </td>
                <td>{s.operator}</td>
                {onSelect && (
                  <td>
                    <button className="p-text" onClick={() => onSelect(s.id)}>
                      查看 / 管理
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
}) {
  const [search, setSearch] = useState(""),
    [filter, setFilter] = useState("all"),
    [projectFilter, setProjectFilter] = useState("all"),
    [selected, setSelected] = useState(null),
    [page, setPage] = useState(0);
  const query = search.normalize("NFKC").trim().toUpperCase();
  const matches = state.samples.filter(
    (s) =>
      (projectFilter === "all" ||
        (state.boxes.find((b) => b.id === s.boxId)?.projectId ||
          "unassigned") === projectFilter) &&
      (filter === "all" || (s.inventoryStatus || "registered") === filter) &&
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
  return (
    <>
      <div className="p-toolbar">
        <label className="p-search">
          <Search size={18} />
          <input
            aria-label="搜索样本或盒子"
            placeholder="搜索样本编号或盒子名称"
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
        <span className="p-muted">共 {matches.length} 管</span>
      </div>
      <section className="p-card p-inventory-table">
        {matches.length ? (
          <>
            <SampleTable
              state={state}
              samples={matches.slice(page * 30, (page + 1) * 30)}
              onSelect={setSelected}
            />
            <div className="p-pagination">
              <button disabled={!page} onClick={() => setPage(page - 1)}>
                上一页
              </button>
              <span>
                {page + 1} / {Math.ceil(matches.length / 30)}
              </span>
              <button
                disabled={(page + 1) * 30 >= matches.length}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </button>
            </div>
          </>
        ) : (
          <Empty title="没有符合条件的样本">
            尝试其他编号，或通过扫码录入添加样本。
          </Empty>
        )}
      </section>
      {sample && (
        <section className="p-card p-detail" key={sample.id}>
          <div className="p-section-heading">
            <div>
              <p className="p-eyebrow">样本详情</p>
              <h2>{sample.code || "空标签待核对"}</h2>
              <p className="p-muted">
                {box?.name} / {box && slotLabel(sample.slot, box.cols)} ·{" "}
                {statuses[sample.inventoryStatus || "registered"]}
              </p>
            </div>
            <button onClick={() => setSelected(null)}>关闭详情</button>
          </div>
          <div className="p-two">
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
              <p className="p-muted p-small">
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
              <h3>流转历史</h3>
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
        </section>
      )}
    </>
  );
}
function Members({ members, user, team, manage, busy, action, refresh }) {
  const [invitation, setInvitation] = useState("");
  return (
    <>
      <section className="p-card">
        <div className="p-section-heading">
          <h2>团队成员</h2>
          <span className="p-tag">
            {members.length} / {team.seats} 人
          </span>
        </div>
        <div className="p-table-wrap">
          <table>
            <thead>
              <tr>
                <th>成员</th>
                <th>邮箱</th>
                <th>角色</th>
                {manage && <th>管理权限</th>}
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id}>
                  <td>
                    <strong>{m.name}</strong>
                    {m.id === user.id && "（你）"}
                  </td>
                  <td>{m.email}</td>
                  <td>{roles[m.role]}</td>
                  {manage && (
                    <td>
                      {m.role !== "owner" &&
                        m.id !== user.id &&
                        (team.role === "owner" || m.role !== "admin") && (
                          <select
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
      </section>
      {manage && (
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
          <h2>邀请新成员</h2>
          <p className="p-muted">
            邀请码有效期 3
            天，仅限指定邮箱。请自行发送给该成员；系统不会自动发送邮件。
          </p>
          <div className="p-two">
            <Field label="成员邮箱">
              <input name="email" type="email" required />
            </Field>
            <Field label="分配角色">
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
          <button className="p-primary" disabled={busy}>
            <Plus size={16} />
            生成邀请码
          </button>
          {invitation && (
            <Field label="新邀请码（请复制后交给受邀成员）">
              <input
                readOnly
                value={invitation}
                onFocus={(e) => e.target.select()}
              />
            </Field>
          )}
        </form>
      )}
      <p className="p-muted p-small">
        录入员维护自己设备创建的盒子；库存管理员可管理整队库存；管理员还可管理成员；只读成员可查看和导出。
      </p>
    </>
  );
}
