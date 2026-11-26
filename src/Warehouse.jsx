import React, { useEffect, useId, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Box,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Cuboid,
  FolderOpen,
  Layers,
  MapPin,
  Maximize2,
  Minus,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import Container3D from "./Container3D";
import { useBackDismiss } from "./back-guard";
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
function parseSlotStart(start, shelves) {
  if (!start) return null;
  const parts = start.split(":");
  if (parts.length !== 4) return null;
  const [shelfId, rowText, colText, stackText] = parts;
  const row = Number(rowText),
    col = Number(colText),
    stack = Number(stackText);
  const shelfIndex = shelves.findIndex((item) => item.id === shelfId);
  if (shelfIndex < 0 || ![row, col, stack].every(Number.isInteger)) return null;
  return { shelfId, shelfIndex, row, col, stack };
}
const shelf = () => ({
  id: crypto.randomUUID(),
  name: "",
  rows: 3,
  cols: 4,
  stacks: 2,
});
// 搜索忽略大小写与全角/半角差异（与录入编号的 NFKC 规范化一致）
const normalizeSearch = (value) =>
  String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .trim();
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
  // Android 返回键先关闭最上层 Sheet；保存中等锁定状态拒绝这次返回，
  // 守卫条目会补回，避免把正在提交的操作关掉。
  useBackDismiss(true, () => {
    if (lockedRef.current) return false;
    closeRef.current?.();
  });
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
  // 确认框是最上层浮层：Android 返回键等同取消，不影响下层 Sheet。
  useBackDismiss(true, () => cancelRef.current?.());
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
    [order, setOrder] = useState("stack"),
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
    [unpackSelection, setUnpackSelection] = useState([]),
    [unpackOpen, setUnpackOpen] = useState(false),
    [unpackReason, setUnpackReason] = useState(""),
    [unpackError, setUnpackError] = useState(""),
    [locateQuery, setLocateQuery] = useState(""),
    [locateOpen, setLocateOpen] = useState(false),
    [locateMessage, setLocateMessage] = useState(""),
    [locateTone, setLocateTone] = useState("info"),
    [confirmAction, setConfirmAction] = useState(null);
  const locateInput = useRef(),
    locateList = useRef(),
    viewRef = useRef(),
    locateScrollFrame = useRef();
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
  // 成组安放：选好 N 盒 + 起始位置后，直接按 order 计算连续一组目标格
  let groupPlan = null;
  let groupPlanError = "";
  if (container && queue.length) {
    if (locationMode === "slot" && !start) {
      groupPlanError = "点击座位图或 3D 选择起始位置，即可预览整组格位";
    } else {
      try {
        groupPlan = packingPlan(
          container,
          state.boxes,
          queue,
          order,
          locationMode === "container" ? "" : start,
          locationMode,
        );
        if (!groupPlan.length) groupPlan = null;
      } catch (error) {
        groupPlan = null;
        groupPlanError = error.message;
      }
    }
  }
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
  const placedIdSet = new Set(placed.map((b) => b.id));
  const placedSampleCount = state.samples.filter((s) =>
    placedIdSet.has(s.boxId),
  ).length;
  const hud = container
    ? {
        used: placed.length,
        total: capacity(container),
        samples: placedSampleCount,
        layers: container.shelves.length,
      }
    : null;
  const containerById = new Map(containers.map((c) => [c.id, c]));
  const boxById = new Map(projectBoxes.map((b) => [b.id, b]));
  const positionText = (box) => {
    const placement = box?.placement;
    if (!placement) return "未安放";
    const owner = containerById.get(placement.containerId);
    return owner ? placementLabel(owner, placement) : "位置未知";
  };
  const locateQueryNorm = normalizeSearch(locateQuery);
  let locateResults = [];
  if (locateQueryNorm && project) {
    const boxHits = projectBoxes
      .filter((box) => normalizeSearch(box.name).includes(locateQueryNorm))
      .slice(0, 12)
      .map((box) => ({
        key: `box-${box.id}`,
        kind: "box",
        box,
        title: box.name,
        meta: `盒 · ${positionText(box)}`,
      }));
    const boxHitIds = new Set(boxHits.map((item) => item.box.id));
    const sampleHits = state.samples
      .filter((sample) => {
        if (!sample.code) return false;
        const box = boxById.get(sample.boxId);
        if (!box || boxHitIds.has(box.id)) return false;
        return normalizeSearch(sample.code).includes(locateQueryNorm);
      })
      .slice(0, 12)
      .map((sample) => {
        const box = boxById.get(sample.boxId);
        return {
          key: `sample-${sample.id}`,
          kind: "sample",
          box,
          sample,
          title: sample.code,
          meta: `盒 ${box.name} · ${positionText(box)}`,
        };
      });
    locateResults = [...boxHits, ...sampleHits];
  }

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
    setUnpackSelection([]);
    setUnpackOpen(false);
    setUnpackReason("");
    setUnpackError("");
    setLocateOpen(false);
    setLocateMessage("");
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
  // 搜索定位：跨容器时切换容器，并按精度高亮格位/层/行/列，同时展示位置详情。
  const locateBox = (box) => {
    if (!box) return;
    setLocateOpen(false);
    if (!box.placement) {
      setLocateTone("warn");
      setLocateMessage(`「${box.name}」未安放，可在顺序安放中处理。`);
      return;
    }
    const owner = containers.find(
      (c) => c.id === box.placement.containerId,
    );
    if (!owner || owner.archivedAt) {
      setLocateTone("warn");
      setLocateMessage("该盒所在容器已停用，无法在 3D 中定位。");
      return;
    }
    if (owner.projectId !== project?.id) {
      setLocateTone("warn");
      setLocateMessage("该盒不在当前项目，请先切换项目。");
      return;
    }
    setQueue([]);
    setPreview(null);
    setSelected(null);
    setDetailBoxId("");
    setLocalError("");
    setPackStep(1);
    setBoxesOpen(false);
    if (owner.id !== container?.id) setContainerId(owner.id);
    const placement = box.placement;
    if (locationMode === "slot") {
      setSelected(positionKey(placement));
      setLayer(placement.shelfId);
      setStart(positionKey(placement));
    } else if (locationMode === "shelf") {
      setStart(placement.shelfId);
    } else if (isLineMode(locationMode)) {
      const index =
        locationMode === "row" ? placement.row : placement.col;
      if (Number.isInteger(index))
        setStart(startKeyOf(placement.shelfId, index));
    }
    setDetailBoxId(box.id);
    setLocateTone("info");
    setLocateMessage(`已定位 ${box.name}：${positionText(box)}`);
    setLocateQuery("");
    cancelAnimationFrame(locateScrollFrame.current);
    locateScrollFrame.current = requestAnimationFrame(() =>
      viewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };
  const locateFirstResult = () => {
    const first = locateList.current?.querySelector("button");
    first?.focus();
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
  const confirmGroup = async () => {
    if (!groupPlan || !groupPlan.length) return false;
    const ok = await operate("PACK_BOXES", {
      containerId: container.id,
      expectedVersion: container.version,
      placements: groupPlan,
      reason,
    });
    if (ok) {
      setQueue([]);
      setPreview(null);
      setSelected(null);
      setDetailBoxId("");
      closePack();
      return true;
    }
    return false;
  };
  const toggleUnpackBox = (boxId) =>
    setUnpackSelection((current) =>
      current.includes(boxId)
        ? current.filter((id) => id !== boxId)
        : [...current, boxId],
    );
  const toggleAllUnpack = (checked) =>
    setUnpackSelection(checked ? placed.map((box) => box.id) : []);
  const openBatchUnpack = () => {
    setUnpackReason("");
    setUnpackError("");
    setUnpackOpen(true);
  };
  const submitBatchUnpack = async () => {
    if (!container || !unpackSelection.length || !unpackReason.trim()) return;
    setUnpackError("");
    const boxesPayload = unpackSelection.map((boxId) => ({
      boxId,
      expectedBoxVersion:
        placed.find((box) => box.id === boxId)?.placementVersion || 0,
    }));
    const ok = await operate("UNPACK_BOXES", {
      containerId: container.id,
      expectedVersion: container.version,
      boxes: boxesPayload,
      reason: unpackReason.trim(),
    });
    if (ok) {
      setUnpackSelection([]);
      setUnpackOpen(false);
      setUnpackReason("");
      setSelected(null);
      setDetailBoxId("");
      setPreview(null);
    } else {
      setUnpackError("批量移出失败，请查看提示后重试；已选样本盒已保留。");
    }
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
    preview: groupPlan || plannedPlacements,
    groupPlan,
    groupPlanError,
    order,
    onOrderChange: (value) => {
      setOrder(value);
      setPreview(null);
    },
    start,
    boxes: placed,
    hud,
    displayLayer: layer,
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
              setLocateQuery("");
              setLocateOpen(false);
              setLocateMessage("");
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

          <section className="w-locate" aria-label="搜索定位样品">
            <div className="w-locate-search">
              <Search size={16} aria-hidden="true" />
              <input
                ref={locateInput}
                type="search"
                value={locateQuery}
                placeholder="搜索样品 ID 或盒号"
                aria-label="搜索样品 ID 或盒号"
                aria-describedby="w-locate-hint"
                autoComplete="off"
                onChange={(event) => {
                  const value = event.target.value;
                  setLocateQuery(value);
                  setLocateOpen(!!normalizeSearch(value));
                  setLocateMessage("");
                }}
                onFocus={() => {
                  if (normalizeSearch(locateQuery)) setLocateOpen(true);
                }}
                onKeyDown={(event) => {
                  if (
                    event.key === "ArrowDown" &&
                    locateResults.length
                  ) {
                    event.preventDefault();
                    locateFirstResult();
                  } else if (
                    event.key === "Enter" &&
                    locateResults.length
                  ) {
                    event.preventDefault();
                    locateBox(locateResults[0].box);
                  } else if (event.key === "Escape") {
                    setLocateOpen(false);
                    setLocateMessage("");
                  }
                }}
              />
              {locateQuery ? (
                <button
                  type="button"
                  className="w-icon-btn"
                  aria-label="清空搜索"
                  onClick={() => {
                    setLocateQuery("");
                    setLocateOpen(false);
                    setLocateMessage("");
                    locateInput.current?.focus();
                  }}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              ) : null}
            </div>
            <span className="w-locate-hint" id="w-locate-hint">
              搜索当前项目内的样品编号或盒名，选中后自动定位到 3D 位置
            </span>
            {locateOpen && locateQueryNorm && (
              <div className="w-locate-drop">
                {locateResults.length ? (
                  <>
                    <p className="w-locate-count" role="status">
                      找到 {locateResults.length} 条结果
                    </p>
                    <ul className="w-locate-list" ref={locateList}>
                      {locateResults.map((result) => (
                        <li key={result.key}>
                          <button
                            type="button"
                            className="w-locate-item"
                            onClick={() => locateBox(result.box)}
                            onKeyDown={(event) => {
                              if (
                                event.key === "ArrowDown" ||
                                event.key === "ArrowUp"
                              ) {
                                event.preventDefault();
                                const buttons = [
                                  ...(locateList.current?.querySelectorAll(
                                    "button",
                                  ) || []),
                                ];
                                const index = buttons.indexOf(
                                  document.activeElement,
                                );
                                const next =
                                  buttons[
                                    index +
                                      (event.key === "ArrowDown" ? 1 : -1)
                                  ];
                                next?.focus();
                              } else if (event.key === "Escape") {
                                event.preventDefault();
                                setLocateOpen(false);
                                locateInput.current?.focus();
                              }
                            }}
                          >
                            <MapPin
                              size={15}
                              aria-hidden="true"
                              className="w-locate-icon"
                            />
                            <span className="w-locate-body">
                              <strong>{result.title}</strong>
                              <small>{result.meta}</small>
                            </span>
                            <span className="w-locate-kind">
                              {result.kind === "sample" ? "样品" : "样本盒"}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="w-locate-empty" role="status">
                    没有匹配的样品编号或盒号。可输入部分编号（如 DEMO 或 1-1）或完整盒名。
                  </p>
                )}
              </div>
            )}
            {locateMessage && (
              <p
                className={`w-locate-msg ${locateTone === "warn" ? "is-warn" : ""}`}
                role="status"
              >
                {locateMessage}
              </p>
            )}
          </section>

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
            <section
              className="w-view"
              aria-label="容器三维视图"
              ref={viewRef}
            >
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
                    hud={hud}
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
                          {groupPlan?.length ? (
                            <div className="w-pack-foot-actions">
                              <button
                                type="button"
                                className="p-secondary"
                                disabled={busy}
                                onClick={makePreview}
                              >
                                预览清单
                              </button>
                              <button
                                type="button"
                                className="p-primary"
                                disabled={busy}
                                onClick={async () => {
                                  setLocalError("");
                                  const ok = await confirmGroup();
                                  if (!ok)
                                    setLocalError(
                                      "安放失败，请查看提示后重试。",
                                    );
                                }}
                              >
                                <Check size={16} aria-hidden="true" />
                                确认安放 {groupPlan.length} 盒
                              </button>
                            </div>
                          ) : !preview || stale ? (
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
                title={selectedBox.name}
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
                    selectedIds={unpackSelection}
                    onToggle={toggleUnpackBox}
                    onToggleAll={toggleAllUnpack}
                    onBatchUnpack={openBatchUnpack}
                    busy={busy}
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
                    selectedIds={unpackSelection}
                    onToggle={toggleUnpackBox}
                    onToggleAll={toggleAllUnpack}
                    onBatchUnpack={openBatchUnpack}
                    busy={busy}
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

      {unpackOpen && container && (
        <Sheet
          title="批量移出样本盒"
          subtitle={`从「${container.name}」移出 ${unpackSelection.length} 盒`}
          size="bottom"
          onClose={() => {
            setUnpackOpen(false);
            setUnpackError("");
          }}
          footer={
            <div className="w-sheet-actions">
              <button
                type="button"
                className="p-secondary"
                onClick={() => {
                  setUnpackOpen(false);
                  setUnpackError("");
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="p-primary"
                disabled={
                  busy || !unpackSelection.length || !unpackReason.trim()
                }
                onClick={submitBatchUnpack}
              >
                确认移出 {unpackSelection.length} 盒
              </button>
            </div>
          }
        >
          <div className="w-unpack-list">
            {placed
              .filter((box) => unpackSelection.includes(box.id))
              .map((box) => (
                <span key={box.id} className="w-unpack-chip">
                  {box.name}
                </span>
              ))}
          </div>
          <Field label="移出原因">
            <input
              required
              maxLength={200}
              placeholder="填写移出原因或新去向（N 盒共用一次原因）"
              value={unpackReason}
              onChange={(event) => setUnpackReason(event.target.value)}
            />
          </Field>
          {unpackError && (
            <p className="w-error" role="alert">
              {unpackError}
            </p>
          )}
        </Sheet>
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
          groupPlan={groupPlan}
          groupPlanError={groupPlanError}
          onPreview={goPreview}
          onConfirm={confirmPack}
          onConfirmGroup={confirmGroup}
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
  groupPlan = null,
  groupPlanError = "",
  onPreview,
  onConfirm,
  onConfirmGroup,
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
                {groupPlan?.length ? (
                  <>
                    <button
                      type="button"
                      className="p-link"
                      onClick={onPreview}
                    >
                      预览清单
                    </button>
                    <button
                      type="button"
                      className="p-primary"
                      disabled={busy}
                      onClick={async () => {
                        setLocalErrorState("");
                        const ok = await onConfirmGroup();
                        if (!ok)
                          setLocalErrorState(
                            "安放失败，请查看提示后重试。",
                          );
                      }}
                    >
                      <Check size={16} aria-hidden="true" />
                      确认安放 {groupPlan.length} 盒
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="p-primary"
                    disabled={busy}
                    onClick={onPreview}
                  >
                    下一步：预览
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                )}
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

/* ==================== 全屏 3D 选位（顺序安放第 2 步） ==================== */
function FullscreenPositionPicker({
  container,
  mode,
  boxes,
  preview,
  hud,
  start,
  activeShelfId,
  onSlotChange,
  onShelfChange,
  onLineChange,
  onClose,
}) {
  const panel = useRef();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // 全屏 3D 选位是独立浮层：Android 返回键先退出全屏，再交给下层 Sheet。
  useBackDismiss(true, () => closeRef.current?.());
  const shelves = container.shelves;
  const isSlot = mode === "slot";
  const isRow = mode === "row";
  const isCol = mode === "col";
  const slotSel = isSlot ? parseSlotStart(start, shelves) : null;
  const lineSel = isRow || isCol ? parseLineStart(start) : null;
  const fallbackShelfId = activeShelfId || shelves[0]?.id || "";
  const [draft, setDraft] = useState(() => {
    if (isSlot)
      return slotSel
        ? { shelfId: slotSel.shelfId, row: slotSel.row, col: slotSel.col, stack: slotSel.stack }
        : { shelfId: fallbackShelfId, row: null, col: null, stack: 0 };
    if (isRow)
      return lineSel && Number.isInteger(lineSel.index)
        ? { shelfId: lineSel.shelfId, row: lineSel.index }
        : { shelfId: fallbackShelfId, row: null };
    if (isCol)
      return lineSel && Number.isInteger(lineSel.index)
        ? { shelfId: lineSel.shelfId, col: lineSel.index }
        : { shelfId: fallbackShelfId, col: null };
    return { shelfId: fallbackShelfId };
  });
  const [displayLayer, setDisplayLayer] = useState("all");
  const draftShelf =
    shelves.find((shelf) => shelf.id === draft.shelfId) || shelves[0];
  const maxStack = Math.max(0, (draftShelf?.stacks || 1) - 1);
  const stack = Math.min(Math.max(0, draft.stack ?? 0), maxStack);
  const valid = isSlot
    ? draft.row !== null && draft.col !== null
    : isRow
      ? draft.row !== null
      : isCol
        ? draft.col !== null
        : !!draft.shelfId;
  const layerIdx = Math.max(0, shelves.indexOf(draftShelf));
  const selectedKey =
    isSlot && draft.row !== null && draft.col !== null
      ? positionKey({
          shelfId: draft.shelfId,
          row: draft.row,
          col: draft.col,
          stack,
        })
      : undefined;
  useEffect(() => {
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = setTimeout(() => panel.current?.focus(), 0);
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current?.();
        return;
      }
      if (event.key !== "Tab" || !panel.current) return;
      const nodes = [
        ...panel.current.querySelectorAll(
          'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]',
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
      document.body.style.overflow = overflow;
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  const summary = (() => {
    if (isSlot) {
      return draft.row !== null && draft.col !== null
        ? `第 ${layerIdx + 1} 层 · 第 ${stack + 1} 叠 · 行 ${
            draft.row + 1
          } 列 ${draft.col + 1}`
        : "点击 3D 中的格位选择位置";
    }
    if (isRow) {
      return draft.row !== null
        ? `第 ${layerIdx + 1} 层 · 第 ${draft.row + 1} 行`
        : "点击行条带选择行";
    }
    if (isCol) {
      return draft.col !== null
        ? `第 ${layerIdx + 1} 层 · 第 ${draft.col + 1} 列`
        : "点击列条带选择列";
    }
    return `第 ${layerIdx + 1} 层`;
  })();
  const apply = () => {
    if (!valid) return;
    if (isSlot) {
      onSlotChange(
        positionKey({
          shelfId: draft.shelfId,
          row: draft.row,
          col: draft.col,
          stack,
        }),
      );
    } else if (isRow) {
      onLineChange(startKeyOf(draft.shelfId, draft.row));
    } else if (isCol) {
      onLineChange(startKeyOf(draft.shelfId, draft.col));
    } else {
      onShelfChange(draft.shelfId);
    }
    onClose();
  };
  return (
    <div
      className="w-full3d"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={panel}
        className="w-full3d-panel"
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={`${container.name} 全屏选择位置`}
      >
        <header className="w-full3d-head">
          <div className="w-full3d-titles">
            <h2>{container.name} · 选择位置</h2>
            <p aria-live="polite">{summary}</p>
          </div>
          <button
            type="button"
            className="w-full3d-close"
            aria-label="关闭全屏 3D 选择"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </header>
        <div className="w-full3d-body">
          <Container3D
            container={container}
            boxes={boxes}
            preview={preview}
            selected={selectedKey}
            onSelect={
              isSlot
                ? (placement) =>
                    setDraft((current) => ({
                      ...current,
                      shelfId: placement.shelfId,
                      row: placement.row,
                      col: placement.col,
                    }))
                : undefined
            }
            layer={displayLayer}
            onLayerChange={isSlot ? setDisplayLayer : undefined}
            precision={mode}
            selectedShelf={draft.shelfId}
            onSelectShelf={
              mode === "shelf"
                ? (shelfId) => setDraft({ shelfId })
                : undefined
            }
            selectedRow={isRow ? draft.row ?? null : null}
            selectedCol={isCol ? draft.col ?? null : null}
            onSelectRow={
              isRow
                ? (shelfId, row) => setDraft({ shelfId, row })
                : undefined
            }
            onSelectCol={
              isCol
                ? (shelfId, col) => setDraft({ shelfId, col })
                : undefined
            }
            hud={hud}
          />
        </div>
        <footer className="w-full3d-foot">
          <div className="w-full3d-controls">
            {isSlot && (
              <div
                className="w-stack-step"
                role="group"
                aria-label="选择叠"
              >
                <span className="w-stack-step-label">叠</span>
                <button
                  type="button"
                  aria-label="上一叠"
                  disabled={stack <= 0}
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      stack: Math.max(0, stack - 1),
                    }))
                  }
                >
                  <Minus size={16} aria-hidden="true" />
                </button>
                <span className="w-stack-step-value">
                  第 {stack + 1} 叠 / 共 {draftShelf?.stacks || 1} 叠
                </span>
                <button
                  type="button"
                  aria-label="下一叠"
                  disabled={stack >= maxStack}
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      stack: Math.min(maxStack, stack + 1),
                    }))
                  }
                >
                  <Plus size={16} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
          <div className="w-full3d-actions">
            <button
              type="button"
              className="w-full3d-cancel"
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="button"
              className="w-full3d-apply"
              disabled={!valid}
              onClick={apply}
            >
              使用这个位置
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}

/* ==================== 子面板：选起始位置 ==================== */
/* ==================== 2D 选位器：飞机选座 + 滚轮拨盘 ==================== */
/* 半圆弧刻度拨盘：苹果相册水平/倾斜刻度盘样式（细弧 + 每值一刻度 + 拇指沿弧滑动） */
function ArcDial({
  label,
  unit,
  count,
  value,
  format,
  onChange,
  disabled = false,
}) {
  const body = useRef();
  const dragging = useRef(false);
  const current = Math.min(count - 1, Math.max(0, value));
  const CX = 76,
    CY = 82,
    R = 54;
  const angleOf = (index) =>
    count <= 1 ? 0 : -90 + (index / (count - 1)) * 180;
  const pointOf = (index, radius) => {
    const angle = (angleOf(index) * Math.PI) / 180;
    return {
      x: CX + Math.sin(angle) * radius,
      y: CY - Math.cos(angle) * radius,
    };
  };
  const ticks = Array.from({ length: count }, (_, index) => ({
    index,
    from: pointOf(index, R - 7),
    to: pointOf(index, R + 1),
  }));
  const numberTicks =
    count <= 9
      ? ticks
      : ticks.filter(
          ({ index }) =>
            index === 0 ||
            index === count - 1 ||
            index === Math.floor((count - 1) / 2),
        );
  const updateFromPointer = (event) => {
    if (disabled || count <= 1) return;
    const svg = body.current?.querySelector("svg");
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 152;
    const y = ((event.clientY - rect.top) / rect.height) * 112;
    let angle = (Math.atan2(x - CX, CY - y) * 180) / Math.PI;
    angle = Math.max(-90, Math.min(90, angle));
    const next = Math.round(((angle + 90) / 180) * (count - 1));
    if (next !== current) onChange(next);
  };
  return (
    <div className={`w-arc-dial${disabled ? " is-disabled" : ""}`}>
      <div className="w-arc-dial-head">
        <span>{label}</span>
        <small>
          共 {count} {unit}
        </small>
      </div>
      <div
        ref={body}
        className="w-arc-dial-body"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={`${label}拨盘`}
        aria-valuemin={1}
        aria-valuemax={count}
        aria-valuenow={current + 1}
        aria-valuetext={format(current)}
        aria-disabled={disabled || undefined}
        onPointerDown={(event) => {
          if (disabled) return;
          dragging.current = true;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          updateFromPointer(event);
        }}
        onPointerMove={(event) => {
          if (dragging.current) updateFromPointer(event);
        }}
        onPointerUp={() => {
          dragging.current = false;
        }}
        onPointerCancel={() => {
          dragging.current = false;
        }}
        onLostPointerCapture={() => {
          dragging.current = false;
        }}
        onKeyDown={(event) => {
          if (disabled) return;
          if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
            event.preventDefault();
            onChange(Math.max(0, current - 1));
          } else if (
            event.key === "ArrowRight" ||
            event.key === "ArrowDown"
          ) {
            event.preventDefault();
            onChange(Math.min(count - 1, current + 1));
          } else if (event.key === "Home") {
            event.preventDefault();
            onChange(0);
          } else if (event.key === "End") {
            event.preventDefault();
            onChange(count - 1);
          }
        }}
      >
        <svg viewBox="0 0 152 112" aria-hidden="true" focusable="false">
          <path
            className="w-arc-track"
            d={`M ${CX - R} ${CY} A ${R} ${R} 0 0 1 ${CX + R} ${CY}`}
          />
          {ticks.map(({ index, from, to }) => (
            <line
              key={index}
              className={`w-arc-tick${index === current ? " is-active" : ""}`}
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
            />
          ))}
          {numberTicks.map(({ index }) => {
            const point = pointOf(index, R + 13);
            return (
              <text
                key={index}
                className={`w-arc-num${index === current ? " is-active" : ""}`}
                x={point.x}
                y={point.y}
              >
                {index + 1}
              </text>
            );
          })}
          <g
            className="w-arc-thumb"
            style={{
              transform: `rotate(${angleOf(current)}deg)`,
              transformOrigin: `${CX}px ${CY}px`,
              transformBox: "view-box",
            }}
          >
            <circle cx={CX} cy={CY - R} r={6} />
          </g>
          <text className="w-arc-readout" x={CX} y={CY - 10}>
            {format(current)}
          </text>
          <text className="w-arc-readout-sub" x={CX} y={CY + 16}>
            {current + 1} / {count}
          </text>
        </svg>
      </div>
    </div>
  );
}

/**
 * 2D 选位器：当前层 rows × cols 俯视图（飞机选座）+ 侧边层/叠滚轮拨盘。
 * 与 3D 的选中状态双向同步；slot 记录行+列+叠，row/col 整行/整列选择。
 */
function SeatPicker({
  mode,
  container,
  boxes,
  preview,
  start,
  hud = null,
  groupPlan = null,
  groupPlanError = "",
  order = "stack",
  onOrderChange,
  displayLayer,
  onSlotChange,
  onShelfChange,
  onLineChange,
}) {
  const shelves = container.shelves;
  const isSlot = mode === "slot";
  const isRow = mode === "row";
  const isCol = mode === "col";
  const slotSel = isSlot ? parseSlotStart(start, shelves) : null;
  const lineSel = isRow || isCol ? parseLineStart(start) : null;
  const selectedShelfIndex = isSlot
    ? slotSel?.shelfIndex ?? -1
    : isRow || isCol
      ? Math.max(
          -1,
          shelves.findIndex((item) => item.id === lineSel?.shelfId),
        )
      : start
        ? shelves.findIndex((item) => item.id === start)
        : -1;
  const [layerIndex, setLayerIndex] = useState(
    Math.max(0, selectedShelfIndex),
  );
  const [stackIndex, setStackIndex] = useState(slotSel?.stack ?? 0);
  const [fullOpen, setFullOpen] = useState(false);
  // 3D / 其它入口改变选中位置时，拨盘与座位图跟随
  useEffect(() => {
    if (selectedShelfIndex >= 0) setLayerIndex(selectedShelfIndex);
  }, [selectedShelfIndex, start]);
  useEffect(() => {
    if (isSlot && slotSel) setStackIndex(slotSel.stack);
  }, [isSlot, slotSel?.stack]);
  useEffect(() => {
    if (!isSlot || !displayLayer || displayLayer === "all") return;
    const index = shelves.findIndex((item) => item.id === displayLayer);
    if (index >= 0) setLayerIndex(index);
  }, [displayLayer, isSlot, container.id]);
  const layer = shelves[Math.min(layerIndex, shelves.length - 1)];
  if (!layer) return <p className="w-muted">容器还没有层。</p>;
  const layerIdx = Math.max(0, shelves.indexOf(layer));
  const rows = layer.rows;
  const cols = layer.cols;
  const safeStack = Math.min(Math.max(0, stackIndex), layer.stacks - 1);
  const isCurrentShelf = (placement) =>
    placement && placement.shelfId === layer.id;
  const occupied = new Map();
  const planned = new Map();
  for (const box of boxes) {
    if (!isCurrentShelf(box.placement)) continue;
    if (isSlot) {
      if (box.placement.stack === safeStack)
        occupied.set(`${box.placement.row}:${box.placement.col}`, box);
    } else if (isRow) {
      const key = `r${box.placement.row}`;
      occupied.set(key, (occupied.get(key) || 0) + 1);
    } else if (isCol) {
      const key = `c${box.placement.col}`;
      occupied.set(key, (occupied.get(key) || 0) + 1);
    }
  }
  const planPlacements =
    groupPlan && groupPlan.length ? groupPlan : preview || [];
  for (const placement of planPlacements) {
    if (!isCurrentShelf(placement)) continue;
    if (isSlot) {
      if (
        Number.isInteger(placement.row) &&
        Number.isInteger(placement.col)
      ) {
        const key = `${placement.row}:${placement.col}`;
        planned.set(key, (planned.get(key) || 0) + 1);
      }
    } else if (isRow) {
      const key = `r${placement.row}`;
      planned.set(key, (planned.get(key) || 0) + 1);
    } else if (isCol) {
      const key = `c${placement.col}`;
      planned.set(key, (planned.get(key) || 0) + 1);
    }
  }
  const sameShelf = (placement) => placement && placement.shelfId === layer.id;
  const selectedRow = isSlot
    ? sameShelf(slotSel)
      ? slotSel.row
      : -1
    : isRow && sameShelf(lineSel)
      ? lineSel.index
      : -1;
  const selectedCol = isSlot
    ? sameShelf(slotSel)
      ? slotSel.col
      : -1
    : isCol && sameShelf(lineSel)
      ? lineSel.index
      : -1;
  const selectedCellKey =
    isSlot && slotSel && sameShelf(slotSel)
      ? `${slotSel.row}:${slotSel.col}`
      : "";
  const lineCapacity = isRow
    ? cols * layer.stacks
    : isCol
      ? rows * layer.stacks
      : 0;
  const layerLabel = `第 ${layerIdx + 1} 层${
    layer.name && layer.name !== `第 ${layerIdx + 1} 层`
      ? ` · ${layer.name}`
      : ""
  }`;
  const cellStatus = (row, col) => {
    if (isSlot) {
      const key = `${row}:${col}`;
      if (key === selectedCellKey) return "selected";
      if (planned.has(key)) return "planned";
      if (occupied.has(key)) return "occupied";
      return "";
    }
    if (isRow) {
      if (selectedRow === row) return "selected";
      if (planned.has(`r${row}`)) return "planned";
      if (occupied.has(`r${row}`)) return "occupied";
      return "";
    }
    if (selectedCol === col) return "selected";
    if (planned.has(`c${col}`)) return "planned";
    if (occupied.has(`c${col}`)) return "occupied";
    return "";
  };
  const cellLabel = (row, col) => {
    const base = `${layerLabel} 第${row + 1}行 第${col + 1}列`;
    if (isSlot) {
      const key = `${row}:${col}`;
      const planCount = planned.get(key) || 0;
      const state = occupied.has(key)
        ? `已占用 ${occupied.get(key).name}`
        : planCount
          ? `待确认预览${planCount > 1 ? ` ${planCount} 盒` : ""}`
          : "可用";
      return `${base} 第${safeStack + 1}叠 ${state}${
        key === selectedCellKey ? " 已选中起点" : ""
      }`;
    }
    if (isRow) {
      const used = occupied.get(`r${row}`) || 0;
      return `${layerLabel} 第${row + 1}行 已放 ${used}/${lineCapacity} 盒${
        selectedRow === row ? " 已选中起点" : ""
      }`;
    }
    const used = occupied.get(`c${col}`) || 0;
    return `${layerLabel} 第${col + 1}列 已放 ${used}/${lineCapacity} 盒${
      selectedCol === col ? " 已选中起点" : ""
    }`;
  };
  const changeLayer = (index) => {
    const nextShelf = shelves[index];
    if (!nextShelf) return;
    setLayerIndex(index);
    const nextStack = Math.min(stackIndex, nextShelf.stacks - 1);
    setStackIndex(nextStack);
    if (mode === "shelf") {
      onShelfChange(nextShelf.id);
      return;
    }
    if (isSlot) {
      if (slotSel)
        onSlotChange(
          positionKey({
            shelfId: nextShelf.id,
            row: Math.min(slotSel.row, nextShelf.rows - 1),
            col: Math.min(slotSel.col, nextShelf.cols - 1),
            stack: nextStack,
          }),
        );
      return;
    }
    if (lineSel && Number.isInteger(lineSel.index)) {
      const limit = isRow ? nextShelf.rows : nextShelf.cols;
      onLineChange(startKeyOf(nextShelf.id, Math.min(lineSel.index, limit - 1)));
    }
  };
  const changeStack = (index) => {
    setStackIndex(index);
    if (isSlot && slotSel)
      onSlotChange(
        positionKey({
          shelfId: layer.id,
          row: slotSel.row,
          col: slotSel.col,
          stack: index,
        }),
      );
  };
  const pickCell = (row, col) => {
    if (isSlot)
      onSlotChange(
        positionKey({ shelfId: layer.id, row, col, stack: safeStack }),
      );
    else if (isRow) onLineChange(startKeyOf(layer.id, row));
    else if (isCol) onLineChange(startKeyOf(layer.id, col));
  };
  const selection = isSlot
    ? selectedRow >= 0 && selectedCol >= 0
      ? {
          shelfId: layer.id,
          row: selectedRow,
          col: selectedCol,
          stack: safeStack,
        }
      : null
    : isRow
      ? selectedRow >= 0
        ? { shelfId: layer.id, row: selectedRow }
        : null
      : isCol
        ? selectedCol >= 0
          ? { shelfId: layer.id, col: selectedCol }
          : null
        : { shelfId: layer.id };
  const shelfUsed = shelfStatsUsed(layer, boxes, container);
  let summary = "";
  if (isSlot) {
    if (selectedRow < 0 || selectedCol < 0) {
      summary = "未选择起点 · 默认从第一个空位开始";
    } else {
      const state = occupied.has(selectedCellKey)
        ? `已占用（${occupied.get(selectedCellKey).name}）`
        : planned.has(selectedCellKey)
          ? "待确认预览"
          : "可用";
      summary = `第 ${layerIdx + 1} 层 · 第 ${safeStack + 1} 叠 · 行 ${
        selectedRow + 1
      } 列 ${selectedCol + 1} · ${state}`;
    }
  } else if (isRow) {
    summary =
      selectedRow >= 0
        ? `第 ${layerIdx + 1} 层 · 第 ${selectedRow + 1} 行 · 该行已放 ${
            occupied.get(`r${selectedRow}`) || 0
          }/${lineCapacity} 盒`
        : "未选择起始行 · 默认从第一行开始";
  } else if (isCol) {
    summary =
      selectedCol >= 0
        ? `第 ${layerIdx + 1} 层 · 第 ${selectedCol + 1} 列 · 该列已放 ${
            occupied.get(`c${selectedCol}`) || 0
          }/${lineCapacity} 盒`
        : "未选择起始列 · 默认从第一列开始";
  } else {
    summary = `第 ${layerIdx + 1} 层 · 已放 ${shelfUsed}/${
      layer.rows * layer.cols * layer.stacks
    } 盒位`;
  }
  const groupSummary = (() => {
    if (!groupPlan || !groupPlan.length) return "";
    const strip = (value) => value.replace(`${container.name} / `, "");
    const first = strip(placementLabel(container, groupPlan[0]));
    const last = strip(
      placementLabel(container, groupPlan[groupPlan.length - 1]),
    );
    return groupPlan.length === 1
      ? `${groupPlan.length} 盒：${first}`
      : `${groupPlan.length} 盒：${first} → ${last}`;
  })();
  const seatGrid = (
    <div
      className="w-seat-grid"
      style={{ gridTemplateColumns: `24px repeat(${cols}, var(--w-seat-cell))` }}
      role="group"
      aria-label={`${layerLabel}座位图，${rows} 行 ${cols} 列`}
    >
      <span className="w-seat-num" aria-hidden="true" />
      {Array.from({ length: cols }, (_, col) => (
        <span key={`col-${col}`} className="w-seat-num" aria-hidden="true">
          {col + 1}
        </span>
      ))}
      {Array.from({ length: rows }, (_, row) => (
        <React.Fragment key={`row-${row}`}>
          <span className="w-seat-num" aria-hidden="true">
            {row + 1}
          </span>
          {Array.from({ length: cols }, (_, col) => {
            const status = cellStatus(row, col);
            return (
              <button
                type="button"
                key={`${row}-${col}`}
                className={`w-seat-cell${status ? ` ${status}` : ""}`}
                aria-label={cellLabel(row, col)}
                aria-pressed={status === "selected"}
                onClick={() => pickCell(row, col)}
              >
                {isSlot && (planned.get(`${row}:${col}`) || 0) > 1 && (
                  <span className="w-plan-count" aria-hidden="true">
                    {planned.get(`${row}:${col}`)}
                  </span>
                )}
              </button>
            );
          })}
        </React.Fragment>
      ))}
    </div>
  );
  return (
    <div className="w-position w-placement">
      <div className="w-inline-3d">
        {!fullOpen && (
          <Container3D
            container={container}
            boxes={boxes}
            preview={planPlacements}
            selected={
              isSlot && selectedRow >= 0 && selectedCol >= 0
                ? positionKey({
                    shelfId: layer.id,
                    row: selectedRow,
                    col: selectedCol,
                    stack: safeStack,
                  })
                : undefined
            }
            onSelect={
              isSlot
                ? (placement) => onSlotChange(positionKey(placement))
                : undefined
            }
            precision={mode}
            selectedShelf={selection?.shelfId || layer.id}
            onSelectShelf={mode === "shelf" ? onShelfChange : undefined}
            selectedRow={isRow && selectedRow >= 0 ? selectedRow : null}
            selectedCol={isCol && selectedCol >= 0 ? selectedCol : null}
            onSelectRow={
              isRow
                ? (shelfId, row) => onLineChange(startKeyOf(shelfId, row))
                : undefined
            }
            onSelectCol={
              isCol
                ? (shelfId, col) => onLineChange(startKeyOf(shelfId, col))
                : undefined
            }
            hud={hud}
            compact
          />
        )}
        <button
          type="button"
          className="w-full3d-open"
          onClick={() => setFullOpen(true)}
          aria-label="全屏选择位置"
        >
          <Maximize2 size={15} aria-hidden="true" />
          全屏选择位置
        </button>
      </div>
      <div className={`w-dials${isSlot ? "" : " is-single"}`}>
        <ArcDial
          label="层"
          unit="层"
          count={shelves.length}
          value={layerIdx}
          format={(index) => `第 ${index + 1} 层`}
          onChange={changeLayer}
        />
        {isSlot && (
          <ArcDial
            label="叠"
            unit="叠"
            count={layer.stacks}
            value={safeStack}
            format={(index) => `第 ${index + 1} 叠`}
            onChange={changeStack}
            disabled={layer.stacks <= 1}
          />
        )}
      </div>
      {mode !== "shelf" && (
        <>
          <div className="w-seat-scroll">
            <div className="w-seat-wrap">{seatGrid}</div>
          </div>
          {cols > 6 && (
            <p className="w-seat-scroll-hint">左右滑动查看全部列</p>
          )}
        </>
      )}
      {isSlot && (
        <div className="w-group-mode" role="group" aria-label="成组方式">
          <button
            type="button"
            className={order === "stack" ? "selected" : ""}
            aria-pressed={order === "stack"}
            onClick={() => onOrderChange("stack")}
          >
            竖叠成列
          </button>
          <button
            type="button"
            className={order === "row" ? "selected" : ""}
            aria-pressed={order === "row"}
            onClick={() => onOrderChange("row")}
          >
            逐行铺满
          </button>
        </div>
      )}
      {groupSummary && (
        <p className="w-group-summary" role="status">
          {groupSummary}
        </p>
      )}
      {groupPlanError && !groupPlan?.length && (
        <p
          className={
            /^点击/.test(groupPlanError)
              ? "w-muted w-small"
              : "w-error"
          }
          role={/^点击/.test(groupPlanError) ? undefined : "alert"}
        >
          {groupPlanError}
        </p>
      )}
      <p className="w-placement-summary" role="status">
        {summary}
      </p>
      {fullOpen && (
        <FullscreenPositionPicker
          container={container}
          mode={mode}
          boxes={boxes}
          preview={planPlacements}
          hud={hud}
          start={start}
          activeShelfId={layer.id}
          onSlotChange={onSlotChange}
          onShelfChange={onShelfChange}
          onLineChange={onLineChange}
          onClose={() => setFullOpen(false)}
        />
      )}
    </div>
  );
}

// shelf 模式下某层已放盒数（按当前容器所有盒统计）
function shelfStatsUsed(layer, boxes, container) {
  return boxes.filter(
    (box) =>
      box.placement?.containerId === container.id &&
      box.placement?.shelfId === layer.id,
  ).length;
}

/* ==================== 子面板：选起始位置 ==================== */
function PositionPicker({
  mode,
  container,
  shelfStats,
  preview,
  order = "stack",
  onOrderChange,
  start,
  boxes = [],
  hud = null,
  groupPlan = null,
  groupPlanError = "",
  displayLayer,
  onSlotChange,
  onShelfChange,
  onLineChange,
}) {
  if (mode === "container") {
    const usedInContainer = boxes.filter(
      (box) => box.placement?.containerId === container.id,
    ).length;
    return (
      <div className="w-position w-placement">
        <Container3D
          container={container}
          boxes={boxes}
          preview={preview || []}
          precision="container"
          hud={hud}
          compact
        />
        <p className="w-placement-summary" role="status">
          容器容量 {capacity(container)} 盒 · 当前已放 {usedInContainer}{" "}
          盒，按整体容量校验。
        </p>
      </div>
    );
  }
  if (mode === "slot") {
    return (
      <div className="w-position">
        <SeatPicker
          mode={mode}
          container={container}
          boxes={boxes}
          preview={preview}
          start={start}
          hud={hud}
          groupPlan={groupPlan}
          groupPlanError={groupPlanError}
          order={order}
          onOrderChange={onOrderChange}
          displayLayer={displayLayer}
          onSlotChange={onSlotChange}
          onShelfChange={onShelfChange}
          onLineChange={onLineChange}
        />

      </div>
    );
  }
  if (mode === "shelf") {
    return (
      <div className="w-position">
        <SeatPicker
          mode={mode}
          container={container}
          boxes={boxes}
          preview={preview}
          start={start}
          hud={hud}
          groupPlan={groupPlan}
          groupPlanError={groupPlanError}
          order={order}
          onOrderChange={onOrderChange}
          displayLayer={displayLayer}
          onSlotChange={onSlotChange}
          onShelfChange={onShelfChange}
          onLineChange={onLineChange}
        />
      </div>
    );
  }
  return (
    <div className="w-position">
      <SeatPicker
        mode={mode}
        container={container}
        boxes={boxes}
        preview={preview}
        start={start}
        hud={hud}
        groupPlan={groupPlan}
        groupPlanError={groupPlanError}
        order={order}
        onOrderChange={onOrderChange}
        displayLayer={displayLayer}
        onSlotChange={onSlotChange}
        onShelfChange={onShelfChange}
        onLineChange={onLineChange}
      />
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
function BoxTable({
  placed,
  state,
  container,
  locationMode,
  onInspect,
  selectedIds = [],
  onToggle,
  onToggleAll,
  onBatchUnpack,
  busy = false,
}) {
  if (!placed.length) {
    return (
      <p className="w-muted">
        还没有样本盒安放到此容器。可在「顺序安放」中选择样本盒。
      </p>
    );
  }
  const selected = new Set(selectedIds);
  const allSelected = placed.every((box) => selected.has(box.id));
  return (
    <div className="w-boxes-table">
      <div className="w-boxes-toolbar">
        <label className="w-check">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={(event) => onToggleAll?.(event.target.checked)}
            aria-label="全选样本盒"
          />
          全选
        </label>
        <span className="w-muted w-small">已选 {selected.size} 盒</span>
        <button
          type="button"
          className="p-secondary w-batch-unpack"
          disabled={busy || !selected.size}
          onClick={() => onBatchUnpack?.()}
        >
          批量移出 {selected.size} 盒
        </button>
      </div>
      <div className="p-table-wrap">
        <table>
          <thead>
            <tr>
              <th className="w-check-cell">
                <span className="w-visually-hidden">选择</span>
              </th>
              <th>样本盒</th>
              <th>录入人</th>
              <th>样本数</th>
              <th>安放位置</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {placed.map((b) => (
              <tr key={b.id} className={selected.has(b.id) ? "is-checked" : ""}>
                <td data-label="选择" className="w-check-cell">
                  <label className="w-check-cell-label">
                    <input
                      type="checkbox"
                      checked={selected.has(b.id)}
                      onChange={() => onToggle?.(b.id)}
                      aria-label={`选择样本盒 ${b.name}`}
                    />
                  </label>
                </td>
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
