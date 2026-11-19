import React, { useEffect, useId, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Cuboid,
  FolderOpen,
  Layers,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import Container3D from "./Container3D";
import {
  capacity,
  containerSlots,
  locationModeOf,
  locationPrecision,
  packingPlan,
  positionKey,
  placementLabel,
} from "../shared/warehouse.mjs";
import "./warehouse.css";

// 库位精度：项目级 setting，值域与展示由 shared/warehouse.mjs 提供；
// 历史项目缺省视为 slot（docs/WAREHOUSE-GRANULARITY.md §1、docs/WAREHOUSE-MOBILE-SHEETS.md §2）。
const MODE_ORDER = ["slot", "row", "col", "shelf", "container"];
const MODE_META = {
  slot: {
    label: "按格位",
    summary: "层 + 行 + 列 + 叠",
    description: "记录到层、行、列和叠放，每盒可精确定位。默认，最细。",
  },
  row: {
    label: "按行",
    summary: "只记录第几行",
    description:
      "只记录在第几行；每行容量 = 列 × 叠，行内不再区分具体列与叠放。",
  },
  col: {
    label: "按列",
    summary: "只记录第几列",
    description:
      "只记录在第几列；每列容量 = 行 × 叠，列内不再区分具体行与叠放。",
  },
  shelf: {
    label: "按层/区",
    summary: "只记录层/区",
    description:
      "只记录到层，层可命名为上半区、下半区或第 1 区；每层容量按行 × 列 × 叠计算。",
  },
  container: {
    label: "按冰箱",
    summary: "只记录容器",
    description: "只记录样本盒在哪台冰箱/容器，适合只要求知道大致位置。",
  },
};
const modeOf = (project) => {
  const mode = locationModeOf(project);
  return MODE_META[mode] ? mode : "slot";
};
const isLineMode = (mode) => mode === "row" || mode === "col";
const unitOf = (mode) => (mode === "container" ? "盒" : "盒位");
const shelfNameOf = (shelf, index) =>
  shelf.name && shelf.name !== `第 ${index + 1} 层`
    ? `第 ${index + 1} 层 · ${shelf.name}`
    : `第 ${index + 1} 层`;
const startKeyOf = (shelfId, index) => `${shelfId}:${index}`;
// row/col 的 startKey 形如 `shelfId:序号`；slot 的位置键含多个冒号，仅在行列模式下解析。
function parseLineStart(start) {
  if (!start) return null;
  const cut = start.lastIndexOf(":");
  if (cut <= 0) return null;
  const index = Number(start.slice(cut + 1));
  if (!Number.isInteger(index) || index < 0) return null;
  return { shelfId: start.slice(0, cut), index };
}
const shelf = () => ({
  id: crypto.randomUUID(),
  name: "",
  rows: 3,
  cols: 4,
  stacks: 2,
});
const perShelf = (s, i) => ({
  id: s.id,
  index: i,
  name: s.name || `第 ${i + 1} 层`,
  display: shelfNameOf(s, i),
  used: 0,
  capacity: s.rows * s.cols * s.stacks,
});
const Field = ({ label, children }) => (
  <label className="p-field">
    <span>{label}</span>
    {children}
  </label>
);

function useIsMobile() {
  const [mobile, setMobile] = useState(
    () =>
      typeof window !== "undefined" &&
      !!window.matchMedia?.("(max-width: 760px)").matches,
  );
  useEffect(() => {
    const mql = window.matchMedia("(max-width: 760px)");
    const onChange = (event) => setMobile(event.matches);
    setMobile(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return mobile;
}

/**
 * 弹层基础组件：遮罩/Escape 关闭、焦点陷阱、打开时锁定页面滚动、
 * 关闭后把焦点还给触发按钮；底部按钮固定、safe-area 适配。
 * 尺寸：full（全屏 sheet，90dvh）/ bottom（底部 sheet，70dvh）/ dialog（桌面居中弹窗）。
 */
function Sheet({
  title,
  subtitle,
  size = "full",
  locked = false,
  onClose,
  children,
  footer,
}) {
  const panel = useRef(null);
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const titleId = useId();
  useEffect(() => {
    const previous = document.activeElement;
    const bodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = setTimeout(() => panel.current?.focus(), 0);
    const onKey = (event) => {
      if (lockedRef.current) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current?.();
        return;
      }
      if (event.key !== "Tab" || !panel.current) return;
      const nodes = [
        ...panel.current.querySelectorAll(
          'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]',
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
      clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = bodyOverflow;
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  const backdropClass =
    size === "dialog" ? "w-sheet-backdrop dialog" : "w-sheet-backdrop";
  return (
    <div
      className={backdropClass}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !locked) onClose();
      }}
    >
      <section
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`w-sheet w-sheet-${size}`}
      >
        <span className="w-sheet-grabber" aria-hidden="true" />
        <header className="w-sheet-head">
          <div className="w-sheet-titles">
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button
            type="button"
            className="w-icon-btn"
            aria-label={`关闭${title}`}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        <div className="w-sheet-body">{children}</div>
        {footer && <footer className="w-sheet-foot">{footer}</footer>}
      </section>
    </div>
  );
}

/** 站内确认弹窗：破坏性操作与未保存修改的二次确认。 */
function ConfirmDialog({
  title,
  message,
  confirmLabel = "确认",
  tone = "primary",
  onConfirm,
  onCancel,
}) {
  const panel = useRef(null);
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  useEffect(() => {
    panel.current?.focus();
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancelRef.current?.();
        return;
      }
      if (event.key !== "Tab" || !panel.current) return;
      const nodes = [
        ...panel.current.querySelectorAll("button:not(:disabled)"),
      ].filter((node) => node.offsetParent !== null);
      if (!nodes.length) return;
      if (
        event.shiftKey &&
        (document.activeElement === nodes[0] ||
          document.activeElement === panel.current)
      ) {
        event.preventDefault();
        nodes.at(-1).focus();
      } else if (!event.shiftKey && document.activeElement === nodes.at(-1)) {
        event.preventDefault();
        nodes[0].focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);
  return (
    <div className="w-confirm-backdrop">
      <section
        ref={panel}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        className="w-confirm"
      >
        <h2>{title}</h2>
        <p>{message}</p>
        <div className="w-confirm-actions">
          <button type="button" className="p-secondary" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className={tone === "danger" ? "w-danger-btn" : "p-primary"}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}

export default function Warehouse({
  state,
  user,
  team,
  members,
  editable,
  busy,
  operate,
}) {
  const projects = state.projects || [],
    containers = state.containers || [];
  const isMobile = useIsMobile();
  const [projectId, setProjectId] = useState(""),
    [containerId, setContainerId] = useState(""),
    [projectEditor, setProjectEditor] = useState(null),
    [designer, setDesigner] = useState(null),
    [assign, setAssign] = useState([]),
    [assignOpen, setAssignOpen] = useState(false),
    [assignSource, setAssignSource] = useState("unassigned"),
    [queue, setQueue] = useState([]),
    [order, setOrder] = useState("row"),
    [start, setStart] = useState(""),
    [selected, setSelected] = useState(null),
    [layer, setLayer] = useState("all"),
    [preview, setPreview] = useState(null),
    [reason, setReason] = useState("按清单核对实物并安放"),
    [search, setSearch] = useState(""),
    [detailBoxId, setDetailBoxId] = useState(""),
    [localError, setLocalError] = useState(""),
    [packOpen, setPackOpen] = useState(false),
    [packStep, setPackStep] = useState(1),
    [boxesOpen, setBoxesOpen] = useState(false),
    [confirmAction, setConfirmAction] = useState(null);
  const project = projects.find((p) => p.id === projectId) || projects[0];
  const locationMode = modeOf(project);
  const coarse = locationMode !== "slot";
  const ownContainers = containers.filter(
    (c) => c.projectId === project?.id && !c.archivedAt,
  );
  const container =
    ownContainers.find((c) => c.id === containerId) || ownContainers[0];
  const globalManager = ["owner", "admin", "manager"].includes(team.role);
  const canManage =
    editable &&
    team.role !== "viewer" &&
    (globalManager || project?.managerIds?.includes(user.id));
  const projectBoxes = state.boxes.filter((b) => b.projectId === project?.id);
  const placedProject = projectBoxes.filter((b) => b.placement).length;
  const placed = projectBoxes.filter(
    (b) => container && b.placement?.containerId === container.id,
  );
  const selectedBox = coarse
    ? placed.find((b) => b.id === detailBoxId)
    : placed.find((b) => positionKey(b.placement) === selected);
  const slots =
    container && locationMode === "slot"
      ? containerSlots(container, order)
      : [];
  const shelfStats = container
    ? container.shelves.map((s, i) => {
        const stat = perShelf(s, i);
        stat.used = placed.filter(
          (b) => b.placement?.shelfId === s.id,
        ).length;
        return stat;
      })
    : [];
  const stale = preview
    ? preview.containerId !== container?.id ||
      preview.version !== container?.version ||
      preview.placements.some(
        (p) =>
          (state.boxes.find((b) => b.id === p.boxId)?.placementVersion || 0) !==
          p.expectedBoxVersion,
      )
    : false;
  const plannedPlacements = preview && !stale ? preview.placements : [];
  const lineStats =
    container && isLineMode(locationMode)
      ? container.shelves.flatMap((s, shelfIndex) => {
          const isRow = locationMode === "row";
          const count = isRow ? s.rows : s.cols;
          const lineCapacity = isRow
            ? s.cols * s.stacks
            : s.rows * s.stacks;
          const used = new Map(),
            added = new Map();
          for (const box of placed) {
            if (box.placement?.shelfId !== s.id) continue;
            const index = isRow ? box.placement.row : box.placement.col;
            if (Number.isInteger(index))
              used.set(index, (used.get(index) || 0) + 1);
          }
          for (const placement of plannedPlacements) {
            if (placement.shelfId !== s.id) continue;
            const index = isRow ? placement.row : placement.col;
            if (Number.isInteger(index))
              added.set(index, (added.get(index) || 0) + 1);
          }
          return Array.from({ length: count }, (_, index) => ({
            key: startKeyOf(s.id, index),
            shelfId: s.id,
            shelfIndex,
            shelfDisplay: shelfNameOf(s, shelfIndex),
            index,
            label: isRow ? `第 ${index + 1} 行` : `第 ${index + 1} 列`,
            used: used.get(index) || 0,
            added: added.get(index) || 0,
            capacity: lineCapacity,
          }));
        })
      : [];
  const lineStart = isLineMode(locationMode) ? parseLineStart(start) : null;
  const candidateBoxes = projectBoxes.filter(
    (b) =>
      !b.placement &&
      `${b.name} ${b.operator}`
        .normalize("NFKC")
        .toLowerCase()
        .includes(search.normalize("NFKC").toLowerCase()),
  );
  const assignable = state.boxes.filter(
    (b) =>
      !b.placement &&
      (assignSource === "unassigned"
        ? !b.projectId
        : b.projectId === assignSource),
  );
  const totalCapacity = ownContainers.reduce((n, c) => n + capacity(c), 0);
  const unassignedCount = state.boxes.filter((b) => !b.projectId).length;

  const reset = () => {
    setQueue([]);
    setPreview(null);
    setSelected(null);
    setDetailBoxId("");
    setStart("");
    setLayer("all");
    setLocalError("");
    setPackStep(1);
    setBoxesOpen(false);
    setAssign([]);
  };
  const inspectSlot = (p) => {
    setSelected(positionKey(p));
    setLayer(p.shelfId);
    setStart(positionKey(p));
    setPreview(null);
  };
  const chooseShelf = (shelfId) => {
    setStart(shelfId);
    setSelected(null);
    setPreview(null);
    setLocalError("");
  };
  const chooseLine = (shelfId, index) => {
    setStart(startKeyOf(shelfId, index));
    setSelected(null);
    setPreview(null);
    setLocalError("");
  };
  const previewLocation = (p) => {
    if (locationMode === "container") return container.name;
    if (locationMode === "shelf") {
      const index = container.shelves.findIndex((s) => s.id === p.shelfId);
      if (index < 0) return `${container.name} / 未知层`;
      return shelfNameOf(container.shelves[index], index);
    }
    return placementLabel(container, p).replace(`${container.name} / `, "");
  };
  const move = (i, d) => {
    const next = [...queue];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setQueue(next);
    setPreview(null);
  };
  const makePreview = () => {
    setLocalError("");
    try {
      if (!container) throw new Error("请先选择容器");
      if (!queue.length) throw new Error("请先选择需要安放的样本盒");
      const placements = packingPlan(
        container,
        state.boxes,
        queue,
        order,
        locationMode === "container" ? "" : start,
        locationMode,
      );
      if (!placements.length) throw new Error("请先选择需要安放的样本盒");
      setPreview({
        containerId: container.id,
        version: container.version,
        placements,
      });
      return true;
    } catch (error) {
      setLocalError(error.message);
      setPreview(null);
      return false;
    }
  };
  const openDesigner = () => setDesigner({ projectId: project.id });
  const openPack = () => {
    setPackOpen(true);
    setPackStep(1);
    setPreview(null);
    setLocalError("");
  };
  const closePack = () => {
    setPackOpen(false);
    setLocalError("");
  };
  const goPreview = () => {
    if (makePreview()) setPackStep(3);
  };
  const confirmPack = async () => {
    if (!preview || stale) return false;
    const ok = await operate("PACK_BOXES", {
      containerId: preview.containerId,
      expectedVersion: preview.version,
      placements: preview.placements,
      reason,
    });
    if (ok) {
      setQueue([]);
      setPreview(null);
      setSelected(null);
      closePack();
      return true;
    }
    return false;
  };
  const archiveContainer = () => {
    if (!container) return;
    setConfirmAction({
      title: "停用空容器",
      message: `停用「${container.name}」后不会出现在容器列表中，已有安放记录的容器需先移出样本盒。`,
      confirmLabel: "停用容器",
      tone: "danger",
      run: async () => {
        if (
          await operate("ARCHIVE_CONTAINER", {
            containerId: container.id,
            expectedVersion: container.version,
          })
        )
          reset();
      },
    });
  };

  const pickerProps = {
    boxes: state.boxes,
    candidateBoxes,
    queue,
    setQueue,
    setPreview,
    search,
    setSearch,
    move,
  };
  const positionProps = {
    mode: locationMode,
    container,
    slots,
    shelfStats,
    lineStats,
    preview: plannedPlacements,
    order,
    onOrderChange: (value) => {
      setOrder(value);
      setPreview(null);
    },
    start,
    onSlotChange: (value) => {
      setStart(value);
      setPreview(null);
      setSelected(value || null);
      const shelfId = value.split(":")[0];
      if (shelfId) setLayer(shelfId);
    },
    onShelfChange: chooseShelf,
    onLineChange: (value) => {
      if (!value) {
        setStart("");
        setPreview(null);
        return;
      }
      const parsed = parseLineStart(value);
      if (parsed) chooseLine(parsed.shelfId, parsed.index);
    },
    onInspectSlot: inspectSlot,
  };
  const previewProps = {
    container,
    mode: locationMode,
    preview,
    stale,
    reason,
    setReason,
    boxes: state.boxes,
    previewLocation,
    renderConfirm: !isMobile,
    busy,
    onConfirm: confirmPack,
    onPreview: makePreview,
    localError,
  };

  return (
    <div className={`warehouse${isMobile ? " is-mobile" : ""}`}>
      <div className="w-projectbar">
        <div className="w-project-select">
          <FolderOpen size={18} aria-hidden="true" />
          <select
            aria-label="当前项目"
            value={project?.id || ""}
            onChange={(e) => {
              setProjectId(e.target.value);
              setContainerId("");
              reset();
            }}
          >
            {!projects.length && <option value="">暂无项目</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="w-projectbar-actions">
          {globalManager && editable && (
            <>
              <button
                type="button"
                className="p-secondary"
                onClick={() => setProjectEditor({})}
              >
                <Plus size={16} aria-hidden="true" />
                新建项目
              </button>
              {project && (
                <button
                  type="button"
                  className="p-secondary"
                  onClick={() => setProjectEditor(project)}
                >
                  <SlidersHorizontal size={16} aria-hidden="true" />
                  项目设置
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {!project ? (
        <section className="p-card w-empty">
          <FolderOpen size={24} aria-hidden="true" />
          <h2>还没有项目</h2>
          <p>创建项目后，可把成员录入的样本盒归入项目并规划容器盒位。</p>
          {globalManager && editable && (
            <button
              type="button"
              className="p-primary"
              onClick={() => setProjectEditor({})}
            >
              创建项目
            </button>
          )}
        </section>
      ) : (
        <>
          <div className="w-summary">
            <div className="w-summary-main">
              <div className="w-summary-title">
                <h2>{project.name}</h2>
                <span className="w-mode-chip">
                  {MODE_META[locationMode].label}
                </span>
              </div>
              {project.description && (
                <p className="w-summary-desc">{project.description}</p>
              )}
              <p className="w-summary-meta">
                项目管理员：
                {project.managerIds
                  .map((id) => members.find((m) => m.id === id)?.name)
                  .filter(Boolean)
                  .join("、") || "由团队管理员管理"}
              </p>
              <p className="w-summary-meta">
                库位精度：{MODE_META[locationMode].label} ·{" "}
                {MODE_META[locationMode].summary}
              </p>
            </div>
            <div className="w-counts">
              <div>
                <span>样本盒</span>
                <strong>{projectBoxes.length}</strong>
              </div>
              <div>
                <span>容器</span>
                <strong>{ownContainers.length}</strong>
              </div>
              <div>
                <span>总盒位</span>
                <strong>{totalCapacity.toLocaleString()}</strong>
              </div>
            </div>
          </div>

          {canManage && !isMobile && (
            <div className="w-actions">
              <button
                type="button"
                className="p-secondary"
                onClick={() => setAssignOpen(true)}
              >
                <FolderOpen size={16} aria-hidden="true" />
                归集已有样本盒
                <span className="w-count">{unassignedCount} 盒未分配</span>
              </button>
              {ownContainers.length > 0 && (
                <button
                  type="button"
                  className="p-secondary"
                  onClick={openDesigner}
                >
                  <Plus size={16} aria-hidden="true" />
                  添加容器
                </button>
              )}
            </div>
          )}

          <section className="w-containers" aria-label="容器列表">
            <div className="w-section-head">
              <h2>容器</h2>
              {ownContainers.length > 0 && (
                <span className="w-section-meta">
                  {ownContainers.length} 个 · 已用{" "}
                  {ownContainers.reduce(
                    (n, c) =>
                      n +
                      state.boxes.filter(
                        (b) => b.placement?.containerId === c.id,
                      ).length,
                    0,
                  )}{" "}
                  / {totalCapacity.toLocaleString()} 盒位
                </span>
              )}
            </div>
            {ownContainers.length ? (
              <div className="w-container-cards">
                {ownContainers.map((c) => {
                  const n = state.boxes.filter(
                    (b) => b.placement?.containerId === c.id,
                  ).length;
                  const total = capacity(c);
                  return (
                    <button
                      type="button"
                      key={c.id}
                      className={`w-container-card${c.id === container?.id ? " selected" : ""}`}
                      aria-pressed={c.id === container?.id}
                      onClick={() => {
                        setContainerId(c.id);
                        reset();
                      }}
                    >
                      <span className="w-container-name">{c.name}</span>
                      <span className="w-container-meta">
                        {c.shelves.length} 层
                        {locationMode !== "slot" &&
                          ` · ${MODE_META[locationMode].label}`}
                        {" · "}已用 {n} / {total} {unitOf(locationMode)}
                      </span>
                      <span
                        className="w-progress"
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={total}
                        aria-valuenow={n}
                        aria-label={`已用 ${n} / ${total} ${unitOf(locationMode)}`}
                      >
                        <i
                          style={{
                            width: `${total ? (n / total) * 100 : 0}%`,
                          }}
                        />
                      </span>
                      <ChevronRight
                        size={16}
                        className="w-container-chevron"
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="p-card w-empty">
                <Cuboid size={24} aria-hidden="true" />
                <h2>还没有容器</h2>
                <p>
                  {locationMode === "slot"
                    ? "添加容器后，可按层、行、列和叠放高度规划盒位。"
                    : locationMode === "row"
                      ? "添加容器后，每行可放「列 × 叠」盒，按行顺序安放。"
                      : locationMode === "col"
                        ? "添加容器后，每列可放「行 × 叠」盒，按列顺序安放。"
                        : locationMode === "shelf"
                          ? "添加容器后，可设置层数与每层容量，按层安放样本盒。"
                          : "添加容器后，可把样本盒记录到该容器。"}
                </p>
                {canManage ? (
                  <div className="w-empty-actions">
                    <button
                      type="button"
                      className="p-secondary"
                      onClick={() => setAssignOpen(true)}
                    >
                      <FolderOpen size={16} aria-hidden="true" />
                      归集已有样本盒
                    </button>
                    <button
                      type="button"
                      className="p-primary"
                      onClick={openDesigner}
                    >
                      <Plus size={16} aria-hidden="true" />
                      添加容器
                    </button>
                  </div>
                ) : (
                  <p className="w-muted">
                    由项目管理员添加容器后，可在此查看 3D 布局。
                  </p>
                )}
              </div>
            )}
          </section>

          {container && (
            <section className="w-view" aria-label="容器三维视图">
              <div className="w-section-head w-view-head">
                <div>
                  <h2>{container.name}</h2>
                  <p className="w-section-meta">
                    已用 {placed.length} / {capacity(container)}{" "}
                    {unitOf(locationMode)}
                    {locationMode === "slot" && " · 第 1 层位于底部"}
                    {locationMode === "row" && " · 按行记录"}
                    {locationMode === "col" && " · 按列记录"}
                  </p>
                </div>
                <div className="w-section-actions">
                  {canManage && (
                    <button
                      type="button"
                      className="p-secondary"
                      onClick={() =>
                        setDesigner(structuredClone(container))
                      }
                    >
                      <SlidersHorizontal size={16} aria-hidden="true" />
                      修改布局
                    </button>
                  )}
                  {canManage && !placed.length && (
                    <button
                      type="button"
                      className="w-danger-text"
                      disabled={busy}
                      onClick={archiveContainer}
                    >
                      停用空容器
                    </button>
                  )}
                </div>
              </div>
              <div className="w-layout">
                <div className="w-view-main">
                  <Container3D
                    container={container}
                    boxes={placed}
                    preview={plannedPlacements}
                    selected={locationMode === "slot" ? selected : undefined}
                    onSelect={
                      locationMode === "slot" ? inspectSlot : undefined
                    }
                    layer={locationMode === "slot" ? layer : "all"}
                    onLayerChange={
                      locationMode === "slot" ? setLayer : undefined
                    }
                    precision={locationMode}
                    selectedShelf={
                      locationMode === "shelf"
                        ? start
                        : lineStart?.shelfId || ""
                    }
                    onSelectShelf={
                      locationMode === "shelf" ? chooseShelf : undefined
                    }
                    selectedRow={
                      locationMode === "row" ? lineStart?.index ?? null : null
                    }
                    selectedCol={
                      locationMode === "col" ? lineStart?.index ?? null : null
                    }
                    onSelectRow={
                      locationMode === "row"
                        ? (shelfId, row) => chooseLine(shelfId, row)
                        : undefined
                    }
                    onSelectCol={
                      locationMode === "col"
                        ? (shelfId, col) => chooseLine(shelfId, col)
                        : undefined
                    }
                  />
                  {locationMode === "slot" && selected && (
                    <p className="w-focus">
                      已选格位：
                      {placementLabel(
                        container,
                        slots.find((p) => positionKey(p) === selected),
                      )}{" "}
                      · {selectedBox?.name || "空位"}
                    </p>
                  )}
                  {!isMobile && locationMode === "slot" && (
                    <ShelfMap
                      container={container}
                      boxes={placed}
                      preview={plannedPlacements}
                      layer={layer}
                      selected={selected}
                      onSelect={inspectSlot}
                    />
                  )}
                </div>
                {!isMobile && (
                  <section className="p-card w-pack" aria-label="顺序安放">
                    <div className="w-card-head">
                      <h2>
                        <Box size={18} aria-hidden="true" />
                        顺序安放
                      </h2>
                      <span className="w-step-hint">按 1 → 2 → 3 完成</span>
                    </div>
                    {canManage ? (
                      <>
                        <div className="w-pack-step">
                          <h3 className="w-step-title">
                            <span>1</span>选择样本盒
                          </h3>
                          <BoxPicker {...pickerProps} />
                        </div>
                        <div className="w-pack-step">
                          <h3 className="w-step-title">
                            <span>2</span>选择起始位置
                          </h3>
                          <PositionPicker {...positionProps} />
                        </div>
                        <div className="w-pack-step">
                          <h3 className="w-step-title">
                            <span>3</span>预览并确认
                          </h3>
                          <PreviewList
                            {...previewProps}
                            renderConfirm={false}
                            localError=""
                          />
                        </div>
                        <p className="w-help">
                          安放只更新位置；入库状态在样本库存中确认。
                        </p>
                        <div className="w-pack-foot">
                          {localError && (
                            <p className="w-error w-pack-foot-error" role="alert">
                              {localError}
                            </p>
                          )}
                          {!preview || stale ? (
                            <button
                              type="button"
                              className="p-primary w-full"
                              disabled={busy}
                              onClick={makePreview}
                            >
                              {stale ? "重新生成预览" : "生成安放预览"}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="p-primary w-full"
                              disabled={busy || !reason.trim()}
                              onClick={confirmPack}
                            >
                              <Check size={16} aria-hidden="true" />
                              {locationMode === "slot"
                                ? `确认安放 ${preview.placements.length} 盒`
                                : `确认安放 ${preview.placements.length} 盒到 ${container.name}`}
                            </button>
                          )}
                        </div>
                      </>
                    ) : (
                      <p className="w-muted">
                        当前仅可浏览。安放需要团队管理员或本项目管理员权限。
                      </p>
                    )}
                  </section>
                )}
              </div>
            </section>
          )}

          {selectedBox &&
            container &&
            (isMobile ? (
              <Sheet
                title="样本盒位置"
                subtitle={placementLabel(container, selectedBox.placement)}
                size="bottom"
                onClose={() => {
                  setSelected(null);
                  setDetailBoxId("");
                }}
              >
                <BoxPlacementDetail
                  box={selectedBox}
                  container={container}
                  allowed={canManage}
                  busy={busy}
                  operate={operate}
                  showHeader={false}
                  onDone={() => {
                    setSelected(null);
                    setDetailBoxId("");
                    setPreview(null);
                  }}
                />
              </Sheet>
            ) : (
              <BoxPlacementDetail
                box={selectedBox}
                container={container}
                allowed={canManage}
                busy={busy}
                operate={operate}
                onDone={() => {
                  setSelected(null);
                  setDetailBoxId("");
                  setPreview(null);
                }}
              />
            ))}

          {container && (
            <section className="p-card w-boxes" aria-label="容器内样本盒">
              {isMobile ? (
                <details
                  className="w-boxes-details"
                  open={boxesOpen}
                  onToggle={(e) => setBoxesOpen(e.currentTarget.open)}
                >
                  <summary>
                    容器内样本盒 · {placed.length}
                    <span className="w-muted w-small">
                      {placed.length ? (boxesOpen ? "收起" : "点击展开") : "暂无"}
                    </span>
                  </summary>
                  <BoxTable
                    placed={placed}
                    state={state}
                    container={container}
                    locationMode={locationMode}
                    onInspect={(box) =>
                      locationMode === "slot"
                        ? inspectSlot(box.placement)
                        : setDetailBoxId(box.id)
                    }
                  />
                </details>
              ) : (
                <>
                  <div className="w-card-head">
                    <h2>容器内样本盒 · {placed.length}</h2>
                  </div>
                  <BoxTable
                    placed={placed}
                    state={state}
                    container={container}
                    locationMode={locationMode}
                    onInspect={(box) =>
                      locationMode === "slot"
                        ? inspectSlot(box.placement)
                        : setDetailBoxId(box.id)
                    }
                  />
                </>
              )}
            </section>
          )}
        </>
      )}

      {isMobile && canManage && project && (
        <div className="w-mobilebar" role="group" aria-label="仓库操作">
          <button
            type="button"
            className="w-mobilebar-btn"
            onClick={() => setAssignOpen(true)}
          >
            <FolderOpen size={18} aria-hidden="true" />
            <span>归集样本盒</span>
          </button>
          <button
            type="button"
            className="w-mobilebar-btn"
            onClick={openDesigner}
          >
            <Plus size={18} aria-hidden="true" />
            <span>添加容器</span>
          </button>
          <button
            type="button"
            className="w-mobilebar-btn primary"
            disabled={!container}
            onClick={openPack}
          >
            <Box size={18} aria-hidden="true" />
            <span>顺序安放</span>
          </button>
        </div>
      )}

      {projectEditor && (
        <ProjectSheet
          project={projectEditor}
          members={members}
          busy={busy}
          placedCount={projectEditor.id ? placedProject : 0}
          onClose={() => setProjectEditor(null)}
          onSave={async (data) => {
            const id = projectEditor.id || crypto.randomUUID();
            const ok = await operate(
              projectEditor.id ? "UPDATE_PROJECT" : "CREATE_PROJECT",
              {
                ...data,
                id,
                projectId: id,
                expectedVersion: projectEditor.version || 0,
              },
            );
            if (ok) {
              setProjectEditor(null);
              setProjectId(id);
              reset();
            }
            return ok;
          }}
        />
      )}

      {designer && (
        <DesignerSheet
          key={designer.id || "new"}
          initial={designer}
          boxes={state.boxes}
          busy={busy}
          precision={locationMode}
          isMobile={isMobile}
          onClose={() => setDesigner(null)}
          onSave={async (data) => {
            const id = designer.id || crypto.randomUUID();
            const ok = await operate(
              designer.id ? "UPDATE_CONTAINER" : "CREATE_CONTAINER",
              {
                ...data,
                id,
                containerId: id,
                projectId: project.id,
                expectedVersion: designer.version || 0,
              },
            );
            if (ok) {
              setDesigner(null);
              setContainerId(id);
              reset();
            }
            return ok;
          }}
        />
      )}

      {assignOpen && project && (
        <AssignSheet
          project={project}
          samples={state.samples}
          assignable={assignable}
          sources={projects.filter(
            (p) =>
              p.id !== project.id &&
              (globalManager || p.managerIds.includes(user.id)),
          )}
          source={assignSource}
          onSourceChange={(value) => {
            setAssignSource(value);
            setAssign([]);
          }}
          selected={assign}
          setSelected={setAssign}
          busy={busy}
          isMobile={isMobile}
          onClose={() => setAssignOpen(false)}
          onSave={async () => {
            const ok = await operate("ASSIGN_BOXES_PROJECT", {
              projectId: project.id,
              boxes: assign.map((id) => ({
                boxId: id,
                expectedVersion:
                  state.boxes.find((b) => b.id === id)?.projectVersion || 0,
              })),
            });
            if (ok) {
              setAssign([]);
              setAssignOpen(false);
            }
            return ok;
          }}
        />
      )}

      {packOpen && canManage && container && (
        <PackSheet
          container={container}
          mode={locationMode}
          queue={queue}
          packStep={packStep}
          setPackStep={setPackStep}
          localError={localError}
          busy={busy}
          preview={preview}
          stale={stale}
          pickerProps={pickerProps}
          positionProps={positionProps}
          previewProps={{ ...previewProps, renderConfirm: false }}
          onPreview={goPreview}
          onConfirm={confirmPack}
          onClose={closePack}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title={confirmAction.title}
          message={confirmAction.message}
          confirmLabel={confirmAction.confirmLabel}
          tone={confirmAction.tone}
          onCancel={() => setConfirmAction(null)}
          onConfirm={() => {
            const run = confirmAction.run;
            setConfirmAction(null);
            run?.();
          }}
        />
      )}
    </div>
  );
}

/* ==================== 弹层：项目编辑 ==================== */
function ProjectSheet({ project, members, busy, placedCount, onClose, onSave }) {
  const isMobile = useIsMobile();
  const currentMode = modeOf(project);
  const baseline = useRef(null);
  const [name, setName] = useState(project.name || ""),
    [description, setDescription] = useState(project.description || ""),
    [managers, setManagers] = useState(project.managerIds || []),
    [locationMode, setLocationMode] = useState(currentMode),
    [discardOpen, setDiscardOpen] = useState(false),
    [localError, setLocalError] = useState("");
  if (!baseline.current)
    baseline.current = JSON.stringify({
      name: project.name || "",
      description: project.description || "",
      managers: project.managerIds || [],
      locationMode: currentMode,
    });
  const snapshot = JSON.stringify({
    name,
    description,
    managers,
    locationMode,
  });
  const dirty = snapshot !== baseline.current;
  const attemptClose = () => {
    if (dirty) setDiscardOpen(true);
    else onClose();
  };
  const blocked = (option) =>
    placedCount > 0 &&
    locationPrecision(option) > locationPrecision(currentMode);
  const hasBlocked = MODE_ORDER.some(blocked);
  const formId = useId();
  const submit = async () => {
    setLocalError("");
    const ok = await onSave({
      name: name.trim(),
      description,
      locationMode,
      managerIds: managers.filter((id) =>
        members.some((m) => m.id === id && m.role !== "viewer"),
      ),
    });
    if (!ok) setLocalError("保存失败，请查看提示后重试。");
  };
  return (
    <>
      <Sheet
        title={project.id ? "项目设置" : "新建项目"}
        subtitle="库位精度决定安放时记录到哪一级"
        size={isMobile ? "full" : "dialog"}
        locked={discardOpen}
        onClose={attemptClose}
        footer={
          <div className="w-sheet-actions">
            <button
              type="button"
              className="p-secondary"
              onClick={attemptClose}
            >
              取消
            </button>
            <button
              type="submit"
              form={formId}
              className="p-primary"
              disabled={busy || !name.trim()}
            >
              {project.id ? "保存项目" : "创建项目"}
            </button>
          </div>
        }
      >
        <form
          id={formId}
          className="w-sheet-form"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field label="项目名称">
            <input
              required
              maxLength={80}
              value={name}
              placeholder="例如：PBMC 冻存 2026"
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="项目说明">
            <input
              maxLength={300}
              value={description}
              placeholder="选填，一句话说明用途"
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <div className="w-field-group">
            <span className="w-field-label" id="w-location-mode-label">
              库位精度
            </span>
            <p className="w-help">
              决定安放时记录到哪一级；只影响之后的安放，已安放的记录按新精度展示。
            </p>
            <div
              className="w-mode-options"
              role="radiogroup"
              aria-labelledby="w-location-mode-label"
            >
              {MODE_ORDER.map((key) => {
                const meta = MODE_META[key];
                const disabled = blocked(key);
                return (
                  <label
                    key={key}
                    className={`w-mode-option${locationMode === key ? " selected" : ""}${disabled ? " disabled" : ""}`}
                  >
                    <input
                      type="radio"
                      name="locationMode"
                      value={key}
                      checked={locationMode === key}
                      disabled={disabled}
                      onChange={() => setLocationMode(key)}
                    />
                    <span className="w-mode-body">
                      <strong>
                        {meta.label}
                        <span className="w-mode-summary">{meta.summary}</span>
                      </strong>
                      <small>{meta.description}</small>
                    </span>
                  </label>
                );
              })}
            </div>
            {hasBlocked && (
              <p className="w-mode-note" role="note">
                项目内已有 {placedCount} 盒安放中，请先移出已安放的盒子，再提高库位精度。
              </p>
            )}
          </div>
          <div className="w-field-group">
            <span className="w-field-label">项目管理员</span>
            <p className="w-help">
              项目管理员可归集样本盒、添加容器并安放样本盒，不影响其他项目权限。
            </p>
            <div className="w-checklist">
              {members
                .filter((m) => m.role !== "viewer")
                .map((m) => (
                  <label key={m.id}>
                    <input
                      type="checkbox"
                      checked={managers.includes(m.id)}
                      onChange={(e) =>
                        setManagers(
                          e.target.checked
                            ? [...managers, m.id]
                            : managers.filter((id) => id !== m.id),
                        )
                      }
                    />
                    <strong>{m.name}</strong>
                    <small>{m.email}</small>
                  </label>
                ))}
            </div>
          </div>
          {localError && (
            <p className="w-error" role="alert">
              {localError}
            </p>
          )}
        </form>
      </Sheet>
      {discardOpen && (
        <ConfirmDialog
          title="放弃未保存的修改？"
          message="关闭后本次填写的项目信息不会保存。"
          confirmLabel="放弃修改"
          tone="danger"
          onCancel={() => setDiscardOpen(false)}
          onConfirm={() => {
            setDiscardOpen(false);
            onClose();
          }}
        />
      )}
    </>
  );
}

/* ==================== 弹层：容器设计器 ==================== */
function DesignerSheet({
  initial,
  boxes,
  busy,
  precision,
  isMobile,
  onClose,
  onSave,
}) {
  const initialShelves =
    initial.shelves?.length
      ? structuredClone(initial.shelves)
      : [shelf(), shelf(), shelf()];
  const [name, setName] = useState(initial.name || ""),
    [shelves, setShelves] = useState(initialShelves),
    [discardOpen, setDiscardOpen] = useState(false),
    [removeOpen, setRemoveOpen] = useState(false),
    [localError, setLocalError] = useState("");
  const baseline = useRef(null);
  if (!baseline.current)
    baseline.current = JSON.stringify({
      name: initial.name || "",
      shelves: initialShelves.map((s) => ({
        name: s.name || "",
        rows: s.rows,
        cols: s.cols,
        stacks: s.stacks,
      })),
    });
  const dirty =
    JSON.stringify({
      name,
      shelves: shelves.map((s) => ({
        name: s.name || "",
        rows: s.rows,
        cols: s.cols,
        stacks: s.stacks,
      })),
    }) !== baseline.current;
  const draft = {
    ...initial,
    id: initial.id || "draft",
    name: name.trim() || "新容器",
    shelves: shelves.map((s, i) => ({
      ...s,
      name: s.name || `第 ${i + 1} 层`,
    })),
  };
  const valid =
    shelves.every((s) =>
      ["rows", "cols", "stacks"].every(
        (k) =>
          Number.isInteger(s[k]) &&
          s[k] >= 1 &&
          s[k] <= (k === "stacks" ? 10 : 16),
      ),
    ) && capacity(draft) <= 5000;
  const total = capacity(draft);
  const attemptClose = () => {
    if (dirty) setDiscardOpen(true);
    else onClose();
  };
  const change = (index, key, value) =>
    setShelves(
      shelves.map((s, i) => (i === index ? { ...s, [key]: value } : s)),
    );
  const copyPrev = (index) => {
    if (index < 1) return;
    setShelves(
      shelves.map((s, i) =>
        i === index
          ? {
              ...s,
              rows: shelves[index - 1].rows,
              cols: shelves[index - 1].cols,
              stacks: shelves[index - 1].stacks,
            }
          : s,
      ),
    );
  };
  const applyPrevToFollowing = (index) => {
    if (index < 1) return;
    const source = shelves[index - 1];
    setShelves(
      shelves.map((s, i) =>
        i >= index
          ? {
              ...s,
              rows: source.rows,
              cols: source.cols,
              stacks: source.stacks,
            }
          : s,
      ),
    );
  };
  const addShelf = () => {
    if (shelves.length >= 20) return;
    setShelves([...shelves, shelf()]);
  };
  const removeLast = () => {
    if (shelves.length <= 1) return;
    setShelves(shelves.slice(0, -1));
    setRemoveOpen(false);
  };
  const formId = useId();
  const submit = async () => {
    setLocalError("");
    const ok = await onSave({ name: draft.name, shelves: draft.shelves });
    if (!ok) setLocalError("保存失败，请查看提示后重试。");
  };
  return (
    <>
      <Sheet
        title={initial.id ? "编辑容器布局" : "新建容器"}
        subtitle={`库位精度：${MODE_META[precision]?.label || "按格位"} · 每层可单独设置行、列、叠高`}
        size={isMobile ? "full" : "dialog"}
        locked={discardOpen || removeOpen}
        onClose={attemptClose}
        footer={
          <div className="w-sheet-actions">
            <span className="w-sheet-total">
              共 {total.toLocaleString()} 个盒位
            </span>
            <button
              type="button"
              className="p-secondary"
              onClick={attemptClose}
            >
              取消
            </button>
            <button
              type="submit"
              form={formId}
              className="p-primary"
              disabled={busy || !valid}
            >
              {initial.id ? "保存布局" : "创建容器"}
            </button>
          </div>
        }
      >
        <form
          id={formId}
          className="w-sheet-form w-designer-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) submit();
          }}
        >
          <div className="w-designer-grid">
            <Field label="容器名称">
              <input
                required
                maxLength={80}
                placeholder="例如：冰箱 F-01"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <div className="w-layer-controls">
              <label className="w-layer-count">
                <span>层数（1–20）</span>
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={shelves.length}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isInteger(n) && n >= 1 && n <= 20)
                      setShelves(
                        Array.from(
                          { length: n },
                          (_, i) => shelves[i] || shelf(),
                        ),
                      );
                  }}
                />
              </label>
              <button
                type="button"
                className="p-secondary"
                onClick={() => setRemoveOpen(true)}
                disabled={shelves.length <= 1}
              >
                <Trash2 size={15} aria-hidden="true" />
                删除末层
              </button>
              <button
                type="button"
                className="p-secondary"
                onClick={addShelf}
                disabled={shelves.length >= 20}
              >
                <Plus size={15} aria-hidden="true" />
                添层
              </button>
            </div>
          </div>
          <div className="w-shelf-editor">
            {shelves.map((s, i) => {
              const layerCapacity = s.rows * s.cols * s.stacks || 0;
              return (
                <div className="w-shelf-row" key={s.id}>
                  <div className="w-shelf-title">
                    <b>{i + 1}F</b>
                    <input
                      aria-label={`第 ${i + 1} 层名称`}
                      placeholder={
                        precision === "slot"
                          ? `第 ${i + 1} 层`
                          : `如 上半区（第 ${i + 1} 层）`
                      }
                      value={s.name}
                      maxLength={40}
                      onChange={(e) => change(i, "name", e.target.value)}
                    />
                    <span className="w-shelf-capacity">
                      {layerCapacity.toLocaleString()} 盒位
                    </span>
                  </div>
                  <div className="w-dimensions">
                    {[
                      ["rows", "行"],
                      ["cols", "列"],
                      ["stacks", "高"],
                    ].map(([key, label]) => (
                      <label key={key} className="w-dim">
                        <span>{label}</span>
                        <input
                          aria-label={`第 ${i + 1} 层${label}`}
                          type="number"
                          min="1"
                          max={key === "stacks" ? 10 : 16}
                          required
                          value={s[key] || ""}
                          onChange={(e) =>
                            change(i, key, Number(e.target.value))
                          }
                        />
                      </label>
                    ))}
                    <span className="w-dim-total">
                      {s.rows} × {s.cols} × {s.stacks}
                    </span>
                  </div>
                  {i > 0 && (
                    <div className="w-shelf-actions">
                      <button
                        type="button"
                        className="p-secondary"
                        onClick={() => copyPrev(i)}
                      >
                        <Copy size={14} aria-hidden="true" />
                        复制上一层
                      </button>
                      {i < shelves.length - 1 && (
                        <button
                          type="button"
                          className="p-secondary"
                          onClick={() => applyPrevToFollowing(i)}
                        >
                          <Layers size={14} aria-hidden="true" />
                          全部沿用上一层
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {!valid && (
            <p className="w-error" role="alert">
              每层行列填 1–16、高度填 1–10；单个容器最多 5,000 个盒位。
            </p>
          )}
          {localError && (
            <p className="w-error" role="alert">
              {localError}
            </p>
          )}
        </form>
        {!isMobile && (
          <div className="w-design-preview">
            {valid ? (
              <Container3D
                container={draft}
                boxes={boxes.filter(
                  (b) => b.placement?.containerId === draft.id,
                )}
                precision={precision}
              />
            ) : (
              <div className="w-empty-preview">填写有效尺寸后显示预览</div>
            )}
          </div>
        )}
      </Sheet>
      {discardOpen && (
        <ConfirmDialog
          title="放弃未保存的修改？"
          message="关闭后本次容器参数不会保存。"
          confirmLabel="放弃修改"
          tone="danger"
          onCancel={() => setDiscardOpen(false)}
          onConfirm={() => {
            setDiscardOpen(false);
            onClose();
          }}
        />
      )}
      {removeOpen && (
        <ConfirmDialog
          title="删除最后一层？"
          message={`第 ${shelves.length} 层的行、列、叠高与层名将被移除，保存后才生效。`}
          confirmLabel="删除末层"
          tone="danger"
          onCancel={() => setRemoveOpen(false)}
          onConfirm={removeLast}
        />
      )}
    </>
  );
}

/* ==================== 弹层：归集已有样本盒 ==================== */
function AssignSheet({
  project,
  samples,
  sources,
  assignable,
  source,
  onSourceChange,
  selected,
  setSelected,
  busy,
  isMobile,
  onClose,
  onSave,
}) {
  const [discardOpen, setDiscardOpen] = useState(false),
    [localError, setLocalError] = useState("");
  const attemptClose = () => {
    if (selected.length) setDiscardOpen(true);
    else onClose();
  };
  const submit = async () => {
    setLocalError("");
    const ok = await onSave();
    if (!ok) setLocalError("归集失败，请查看提示后重试。");
  };
  return (
    <>
      <Sheet
        title="归集已有样本盒"
        subtitle={`归入项目「${project.name}」`}
        size="bottom"
        locked={discardOpen}
        onClose={attemptClose}
        footer={
          <div className="w-sheet-actions">
            <button
              type="button"
              className="p-secondary"
              onClick={attemptClose}
            >
              取消
            </button>
            <button
              type="button"
              className="p-primary"
              disabled={busy || !selected.length}
              onClick={submit}
            >
              归入 {selected.length} 盒
            </button>
          </div>
        }
      >
        <p className="w-help">
          选择来源并勾选样本盒，归入当前项目；已在容器中的样本盒需先移出。
        </p>
        <Field label="样本盒来源">
          <select
            aria-label="样本盒来源项目"
            value={source}
            onChange={(e) => onSourceChange(e.target.value)}
          >
            <option value="unassigned">未分配项目</option>
            {sources.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="w-assign-toolbar">
          <span className="w-muted">
            可归集 {assignable.length} 盒 · 已选 {selected.length} 盒
          </span>
          <div className="w-inline">
            <button
              type="button"
              disabled={!assignable.length}
              onClick={() => setSelected(assignable.map((b) => b.id))}
            >
              全选
            </button>
            <button
              type="button"
              disabled={!selected.length}
              onClick={() => setSelected([])}
            >
              清空
            </button>
          </div>
        </div>
        <div className="w-checklist w-assign-list">
          {assignable.length ? (
            assignable.map((b) => (
              <label key={b.id}>
                <input
                  type="checkbox"
                  checked={selected.includes(b.id)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked
                        ? [...selected, b.id]
                        : selected.filter((id) => id !== b.id),
                    )
                  }
                />
                <strong>{b.name}</strong>
                <small>
                  {b.operator} ·{" "}
                  {samples.filter((sample) => sample.boxId === b.id).length} 管
                </small>
              </label>
            ))
          ) : (
            <p className="w-muted">没有可归集的样本盒。</p>
          )}
        </div>
        {localError && (
          <p className="w-error" role="alert">
            {localError}
          </p>
        )}
      </Sheet>
      {discardOpen && (
        <ConfirmDialog
          title="放弃已勾选的样本盒？"
          message="关闭后本次勾选不会归集。"
          confirmLabel="放弃"
          tone="danger"
          onCancel={() => setDiscardOpen(false)}
          onConfirm={() => {
            setDiscardOpen(false);
            onClose();
          }}
        />
      )}
    </>
  );
}

/* ==================== 弹层：顺序安放三步向导 ==================== */
function PackSheet({
  container,
  mode,
  queue,
  packStep,
  setPackStep,
  localError,
  busy,
  preview,
  stale,
  pickerProps,
  positionProps,
  previewProps,
  onPreview,
  onConfirm,
  onClose,
}) {
  const [discardOpen, setDiscardOpen] = useState(false),
    [localErrorState, setLocalErrorState] = useState("");
  const dirty = !!(queue.length || preview);
  const attemptClose = () => {
    if (dirty) setDiscardOpen(true);
    else onClose();
  };
  const confirm = async () => {
    setLocalErrorState("");
    const ok = await onConfirm();
    if (!ok) setLocalErrorState("安放失败，请查看提示后重试。");
  };
  const stepTitle =
    packStep === 1
      ? "选择样本盒"
      : packStep === 2
        ? "选择起始位置"
        : "预览并确认";
  const subtitle =
    packStep === 1
      ? `第 1 步 / 共 3 步 · 已选 ${queue.length} 盒`
      : packStep === 2
        ? `第 2 步 / 共 3 步 · ${MODE_META[mode].label}`
        : `第 3 步 / 共 3 步 · 核对 ${preview?.placements.length || 0} 盒`;
  const error = localError || localErrorState;
  return (
    <>
      <Sheet
        title={`顺序安放 · ${stepTitle}`}
        subtitle={subtitle}
        size="full"
        locked={discardOpen}
        onClose={attemptClose}
        footer={
          <div className="w-sheet-actions">
            {packStep === 1 && (
              <>
                <button
                  type="button"
                  className="p-secondary"
                  onClick={attemptClose}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="p-primary"
                  disabled={!queue.length}
                  onClick={() => setPackStep(2)}
                >
                  下一步：选择位置
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </>
            )}
            {packStep === 2 && (
              <>
                <button
                  type="button"
                  className="p-secondary"
                  onClick={() => setPackStep(1)}
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                  上一步
                </button>
                <button
                  type="button"
                  className="p-primary"
                  disabled={busy}
                  onClick={onPreview}
                >
                  下一步：预览
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </>
            )}
            {packStep === 3 && (
              <>
                <button
                  type="button"
                  className="p-secondary"
                  onClick={() => setPackStep(2)}
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                  上一步
                </button>
                <button
                  type="button"
                  className="p-primary"
                  disabled={
                    busy ||
                    !preview ||
                    stale ||
                    !previewProps.reason.trim()
                  }
                  onClick={confirm}
                >
                  <Check size={16} aria-hidden="true" />
                  {mode === "slot"
                    ? `确认安放 ${preview?.placements.length || 0} 盒`
                    : `确认安放 ${preview?.placements.length || 0} 盒到 ${container.name}`}
                </button>
              </>
            )}
          </div>
        }
      >
        {packStep === 1 && (
          <>
            <p className="w-help">
              从本项目的待安放样本盒中勾选，可调整安放顺序。
            </p>
            <BoxPicker {...pickerProps} />
          </>
        )}
        {packStep === 2 && (
          <>
            <PositionPicker {...positionProps} />
            {error && (
              <p className="w-error" role="alert">
                {error}
              </p>
            )}
          </>
        )}
        {packStep === 3 && (
          <>
            <PreviewList
              {...previewProps}
              localError={error}
              renderConfirm={false}
            />
          </>
        )}
      </Sheet>
      {discardOpen && (
        <ConfirmDialog
          title="放弃本次安放？"
          message="关闭后已选的样本盒与位置不会保存。"
          confirmLabel="放弃"
          tone="danger"
          onCancel={() => setDiscardOpen(false)}
          onConfirm={() => {
            setDiscardOpen(false);
            onClose();
          }}
        />
      )}
    </>
  );
}

/* ==================== 子面板：选盒 ==================== */
function BoxPicker({
  boxes,
  candidateBoxes,
  queue,
  setQueue,
  setPreview,
  search,
  setSearch,
  move,
}) {
  return (
    <>
      <label className="w-search">
        <Search size={15} aria-hidden="true" />
        <input
          aria-label="搜索待安放样本盒"
          placeholder="搜索样本盒名或录入人"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <div className="w-checklist w-available">
        {candidateBoxes.length ? (
          candidateBoxes.map((b) => (
            <label key={b.id}>
              <input
                type="checkbox"
                checked={queue.includes(b.id)}
                onChange={(e) => {
                  setQueue(
                    e.target.checked
                      ? [...queue, b.id]
                      : queue.filter((id) => id !== b.id),
                  );
                  setPreview(null);
                }}
              />
              <strong>{b.name}</strong>
              <small>{b.operator}</small>
            </label>
          ))
        ) : (
          <p className="w-muted">
            暂无待安放样本盒。请先归集样本盒，或在录入时选择本项目。
          </p>
        )}
      </div>
      {candidateBoxes.length > 0 && (
        <div className="w-inline">
          <button
            type="button"
            onClick={() => {
              setQueue(candidateBoxes.map((b) => b.id));
              setPreview(null);
            }}
          >
            全选当前列表
          </button>
          <button
            type="button"
            onClick={() => {
              setQueue([]);
              setPreview(null);
            }}
          >
            清空选择
          </button>
        </div>
      )}
      {queue.length > 0 && (
        <>
          <div className="w-order-heading">
            <h3>已选 {queue.length} 盒</h3>
            <button
              type="button"
              onClick={() => {
                setQueue(
                  [...queue].sort((a, b) =>
                    boxes
                      .find((bx) => bx.id === a)
                      .name.localeCompare(
                        boxes.find((bx) => bx.id === b).name,
                        "zh-CN",
                        { numeric: true },
                      ),
                  ),
                );
                setPreview(null);
              }}
            >
              按名称排序
            </button>
          </div>
          <ol className="w-queue">
            {queue.map((id, i) => (
              <li key={id}>
                <span>{i + 1}</span>
                <strong>{boxes.find((b) => b.id === id)?.name}</strong>
                <button
                  type="button"
                  disabled={i === 0}
                  aria-label={`上移第 ${i + 1} 个样本盒`}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  type="button"
                  disabled={i === queue.length - 1}
                  aria-label={`下移第 ${i + 1} 个样本盒`}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={14} />
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
    </>
  );
}

/* ==================== 子面板：选起始位置 ==================== */
function PositionPicker({
  mode,
  container,
  slots,
  shelfStats,
  lineStats,
  preview,
  order,
  onOrderChange,
  start,
  onSlotChange,
  onShelfChange,
  onLineChange,
  onInspectSlot,
}) {
  const isRow = mode === "row",
    isCol = mode === "col";
  if (mode === "container") {
    return (
      <div className="w-position">
        <p className="w-pack-total">
          按冰箱精度只记录所在容器，不记录层与格位。
        </p>
        <p className="w-help">
          容器容量 {capacity(container)} 盒，安放时按整体容量校验。
        </p>
      </div>
    );
  }
  if (mode === "slot") {
    return (
      <div className="w-position">
        <Field label="铺位顺序">
          <select value={order} onChange={(e) => onOrderChange(e.target.value)}>
            <option value="row">先逐行铺满，再向上叠放</option>
            <option value="stack">先叠满当前行列，再放下一列</option>
          </select>
        </Field>
        <Field label="起始格位">
          <select value={start} onChange={(e) => onSlotChange(e.target.value)}>
            <option value="">从第一个空位开始</option>
            {slots.map((p) => (
              <option key={positionKey(p)} value={positionKey(p)}>
                {placementLabel(container, p).replace(
                  `${container.name} / `,
                  "",
                )}
              </option>
            ))}
          </select>
        </Field>
        <p className="w-help">
          点击页面 3D 或格位图也可选择起始格位；每个格位放 1 个样本盒。
        </p>
      </div>
    );
  }
  if (mode === "shelf") {
    return (
      <div className="w-position">
        <Field label="起始层/区">
          <select
            value={start}
            onChange={(e) => onShelfChange(e.target.value)}
          >
            <option value="">从第一层开始</option>
            {shelfStats.map((s) => (
              <option key={s.id} value={s.id}>
                {`${s.display} · 已放 ${s.used}/${s.capacity} 盒`}
              </option>
            ))}
          </select>
        </Field>
        <ShelfCapacityList
          stats={shelfStats}
          selectedShelf={start}
          preview={preview}
          onSelect={onShelfChange}
        />
        <p className="w-help">
          选择起始层后，样本盒按顺序填满该层及之后各层；每层容量 = 行 × 列 ×
          叠。
        </p>
      </div>
    );
  }
  // row / col：按层分组，列出每一行/列的已放与容量，点选即设置起点
  const groups = [];
  for (const stat of lineStats) {
    let group = groups.find((g) => g.shelfId === stat.shelfId);
    if (!group) {
      group = {
        shelfId: stat.shelfId,
        display: stat.shelfDisplay,
        capacity: stat.capacity,
        items: [],
      };
      groups.push(group);
    }
    group.items.push(stat);
  }
  return (
    <div className="w-position">
      <p className="w-help">
        {isRow
          ? "按行记录：只记录第几行，每行容量 = 列 × 叠；从选中行开始按顺序填满。"
          : "按列记录：只记录第几列，每列容量 = 行 × 叠；从选中列开始按顺序填满。"}
      </p>
      <button
        type="button"
        className={`w-line-reset${!start ? " selected" : ""}`}
        aria-pressed={!start}
        onClick={() => onLineChange("")}
      >
        {isRow ? "从第一行开始（自动）" : "从第一列开始（自动）"}
      </button>
      {groups.length ? (
        <div className="w-line-groups">
          {groups.map((group) => (
            <div className="w-line-group" key={group.shelfId}>
              <div className="w-line-head">
                <strong>{group.display}</strong>
                <span>
                  {isRow ? "每行" : "每列"} {group.capacity} 盒
                </span>
              </div>
              <div className="w-line-grid">
                {group.items.map((item) => {
                  const selected = start === item.key;
                  return (
                    <button
                      type="button"
                      key={item.key}
                      className={`w-line-btn${selected ? " selected" : ""}`}
                      aria-pressed={selected}
                      onClick={() => onLineChange(item.key)}
                    >
                      <strong>{item.label}</strong>
                      <small>
                        已放 {item.used}/{item.capacity}
                        {item.added ? ` · 预览 +${item.added}` : ""}
                      </small>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="w-muted">容器还没有层。</p>
      )}
      <p className="w-help">
        点击页面 3D 中的{isRow ? "行" : "列"}条带也可选择起点，选中状态与此列表同步。
      </p>
    </div>
  );
}

/* ==================== 子面板：预览并确认 ==================== */
function PreviewList({
  container,
  mode,
  preview,
  stale,
  reason,
  setReason,
  boxes,
  previewLocation,
  renderConfirm,
  busy,
  onConfirm,
  onPreview,
  localError,
}) {
  return (
    <div className="w-plan-wrap">
      {!preview ? (
        <>
          <p className="w-muted">
            在上一步选择起始位置后生成预览，核对清单再确认安放。
          </p>
          {renderConfirm && onPreview && (
            <button
              type="button"
              className="p-primary w-full"
              disabled={busy}
              onClick={onPreview}
            >
              生成安放预览
            </button>
          )}
        </>
      ) : stale ? (
        <>
          <p role="alert" className="w-error">
            容器或样本盒已更新，请重新生成预览。
          </p>
          {renderConfirm && onPreview && (
            <button
              type="button"
              className="p-primary w-full"
              disabled={busy}
              onClick={onPreview}
            >
              重新生成预览
            </button>
          )}
        </>
      ) : (
        <div className="w-plan">
          <h3>待确认清单</h3>
          <ol>
            {preview.placements.map((p) => (
              <li key={p.boxId}>
                <strong>{boxes.find((b) => b.id === p.boxId)?.name}</strong>
                <small>{previewLocation(p)}</small>
              </li>
            ))}
          </ol>
          <Field label="安放说明">
            <input
              value={reason}
              maxLength={200}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          {renderConfirm && (
            <button
              type="button"
              className="p-primary w-full"
              disabled={busy || stale || !reason.trim()}
              onClick={onConfirm}
            >
              <Check size={16} aria-hidden="true" />
              {mode === "slot"
                ? `确认安放 ${preview.placements.length} 盒`
                : `确认安放 ${preview.placements.length} 盒到 ${container.name}`}
            </button>
          )}
        </div>
      )}
      {localError && (
        <p className="w-error" role="alert">
          {localError}
        </p>
      )}
    </div>
  );
}

/* ==================== 子组件：层容量列表 ==================== */
function ShelfCapacityList({ stats, selectedShelf, preview, onSelect }) {
  const planned = new Map();
  (preview || []).forEach((p) => {
    if (p.shelfId) planned.set(p.shelfId, (planned.get(p.shelfId) || 0) + 1);
  });
  if (!stats.length) return <p className="w-muted">容器还没有层。</p>;
  return (
    <div className="w-shelf-stat-list" aria-label="各层容量">
      {stats.map((s) => {
        const added = planned.get(s.id) || 0;
        const selected = selectedShelf === s.id;
        return (
          <button
            type="button"
            key={s.id}
            className={`w-shelf-stat${selected ? " selected" : ""}`}
            aria-pressed={selected}
            onClick={() => onSelect(s.id)}
          >
            <span className="w-shelf-stat-head">
              <span className="w-shelf-stat-name">{s.display}</span>
              <span className="w-shelf-stat-count">
                已放 {s.used} / {s.capacity} 盒
                {added ? ` · 预览 +${added}` : ""}
              </span>
            </span>
            <span
              className="w-progress"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={s.capacity}
              aria-valuenow={s.used}
              aria-label={`${s.display} 已放 ${s.used} / ${s.capacity} 盒`}
            >
              <i
                style={{
                  width: `${s.capacity ? Math.min(100, (s.used / s.capacity) * 100) : 0}%`,
                }}
              />
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* ==================== 子组件：容器内样本盒表 ==================== */
function BoxTable({ placed, state, container, locationMode, onInspect }) {
  if (!placed.length) {
    return (
      <p className="w-muted">
        还没有样本盒安放到此容器。可在「顺序安放」中选择样本盒。
      </p>
    );
  }
  return (
    <div className="p-table-wrap">
      <table>
        <thead>
          <tr>
            <th>样本盒</th>
            <th>录入人</th>
            <th>样本数</th>
            <th>安放位置</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {placed.map((b) => (
            <tr key={b.id}>
              <td data-label="样本盒">{b.name}</td>
              <td data-label="录入人">{b.operator}</td>
              <td data-label="样本数">
                {state.samples.filter((s) => s.boxId === b.id).length}
              </td>
              <td data-label="安放位置">
                {placementLabel(container, b.placement)}
              </td>
              <td data-label="操作">
                <button type="button" onClick={() => onInspect(b)}>
                  {locationMode === "slot" ? "定位并移出" : "移出"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ==================== 子组件：逐层格位图 ==================== */
function ShelfMap({ container, boxes, preview, layer, selected, onSelect }) {
  const visible =
    layer === "all"
      ? container.shelves
      : container.shelves.filter((s) => s.id === layer);
  const [stack, setStack] = useState(0);
  return (
    <details className="p-card w-map" open>
      <summary>逐层格位图</summary>
      <p className="w-help">第 1 行靠近正面；格位上的数字为安放预览顺序。</p>
      <Field label="查看堆叠高度">
        <select
          value={stack}
          onChange={(e) => setStack(Number(e.target.value))}
        >
          {Array.from(
            { length: Math.max(...container.shelves.map((s) => s.stacks)) },
            (_, i) => (
              <option value={i} key={i}>
                第 {i + 1} 叠
              </option>
            ),
          )}
        </select>
      </Field>
      {visible.map((s) => {
        const layerIndex = container.shelves.indexOf(s);
        const layerLabel = shelfNameOf(s, layerIndex);
        if (stack >= s.stacks)
          return (
            <p className="w-muted" key={s.id}>
              {layerLabel} 没有第 {stack + 1} 叠。
            </p>
          );
        return (
          <div className="w-map-layer" key={s.id}>
            <h3>
              {layerLabel} · {s.rows} 行 × {s.cols} 列 × {s.stacks} 高
            </h3>
            <div className="w-map-scroll">
              <div
                className="w-grid"
                style={{
                  gridTemplateColumns: `repeat(${s.cols}, 40px)`,
                }}
              >
                {Array.from({ length: s.rows * s.cols }, (_, i) => {
                  const p = {
                      shelfId: s.id,
                      row: Math.floor(i / s.cols),
                      col: i % s.cols,
                      stack,
                    },
                    key = positionKey(p),
                    b = boxes.find((b) => positionKey(b.placement) === key),
                    planned = preview.findIndex(
                      (item) => positionKey(item) === key,
                    );
                  return (
                    <button
                      type="button"
                      key={key}
                      title={`${placementLabel(container, p)} · ${b?.name || "空位"}`}
                      aria-label={`${s.name} 行${p.row + 1} 列${p.col + 1} 叠${stack + 1} ${b?.name || "空位"}`}
                      className={`${b ? "occupied" : ""} ${planned >= 0 ? "planned" : ""} ${key === selected ? "chosen" : ""}`}
                      onClick={() => onSelect(p)}
                    >
                      {planned >= 0 ? (
                        planned + 1
                      ) : b ? (
                        <Box size={15} />
                      ) : (
                        <span>
                          {p.row + 1},{p.col + 1}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })}
    </details>
  );
}

/* ==================== 子组件：样本盒位置与移出 ==================== */
function BoxPlacementDetail({
  box,
  container,
  allowed,
  busy,
  operate,
  onDone,
  showHeader = true,
}) {
  const [reason, setReason] = useState("");
  return (
    <section
      className={`p-card w-selected${showHeader ? "" : " w-selected-plain"}`}
      aria-label="样本盒位置"
    >
      {showHeader && (
        <div className="w-card-head">
          <div>
            <h2>{box.name}</h2>
            <p className="w-section-meta">
              {placementLabel(container, box.placement)}
            </p>
          </div>
        </div>
      )}
      {allowed && (
        <form
          className="w-unpack"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              await operate("UNPACK_BOXES", {
                containerId: container.id,
                expectedVersion: container.version,
                boxes: [
                  {
                    boxId: box.id,
                    expectedBoxVersion: box.placementVersion || 0,
                  },
                ],
                reason,
              })
            )
              onDone();
          }}
        >
          <input
            aria-label="移出说明"
            required
            maxLength={200}
            placeholder="填写移出原因或新去向"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <button className="p-secondary" disabled={busy}>
            移出样本盒
          </button>
        </form>
      )}
      <p className="w-help">
        移出后回到本项目的待安放列表，可重新安放；位置变更历史保留。
      </p>
      <details className="w-history">
        <summary>位置变更历史（{box.placementHistory?.length || 0}）</summary>
        {box.placementHistory
          ?.slice()
          .reverse()
          .map((h, i) => (
            <p key={i} className="w-muted w-small">
              {new Date(h.at).toLocaleString("zh-CN")} · {h.operator} ·{" "}
              {h.reason}
            </p>
          ))}
      </details>
    </section>
  );
}
