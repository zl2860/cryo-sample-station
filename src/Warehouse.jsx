import React, { useState } from "react";
import {
  Plus,
  Cuboid,
  FolderOpen,
  ArrowUp,
  ArrowDown,
  X,
  SlidersHorizontal,
  Box,
  Check,
  Search,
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
// 历史项目缺省视为 slot（docs/WAREHOUSE-GRANULARITY.md §1）。
const MODE_ORDER = ["slot", "shelf", "container"];
const MODE_META = {
  slot: {
    label: "按格位",
    summary: "层 + 行 + 列 + 叠",
    description: "记录到层、行、列和叠放，每盒可精确定位。默认，最细。",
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
const Field = ({ label, children }) => (
  <label className="p-field">
    <span>{label}</span>
    {children}
  </label>
);
const shelf = () => ({
  id: crypto.randomUUID(),
  name: "",
  rows: 3,
  cols: 4,
  stacks: 2,
});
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
    [localError, setLocalError] = useState("");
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
    (globalManager || project?.managerIds.includes(user.id));
  const projectBoxes = state.boxes.filter((b) => b.projectId === project?.id);
  const placedProject = projectBoxes.filter((b) => b.placement).length;
  const placed = projectBoxes.filter(
    (b) => container && b.placement?.containerId === container.id,
  );
  const selectedBox = coarse
    ? placed.find((b) => b.id === detailBoxId)
    : placed.find((b) => positionKey(b.placement) === selected);
  const slots = container ? containerSlots(container, order) : [];
  const shelfStats = container
    ? container.shelves.map((s, i) => ({
        id: s.id,
        name: s.name || `第 ${i + 1} 层`,
        used: placed.filter((b) => b.placement?.shelfId === s.id).length,
        capacity: s.rows * s.cols * s.stacks,
      }))
    : [];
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
  const reset = () => {
    setQueue([]);
    setPreview(null);
    setSelected(null);
    setDetailBoxId("");
    setStart("");
    setLayer("all");
    setLocalError("");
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
  const previewLocation = (p) => {
    if (locationMode === "slot") return placementLabel(container, p);
    if (locationMode === "shelf") {
      const index = container.shelves.findIndex((s) => s.id === p.shelfId);
      if (index < 0) return `${container.name} / 未知层`;
      const s = container.shelves[index];
      const defaultName = `第 ${index + 1} 层`;
      return `第 ${index + 1} 层${s.name === defaultName ? "" : ` · ${s.name}`}`;
    }
    return container.name;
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
    } catch (e) {
      setLocalError(e.message);
      setPreview(null);
    }
  };
  const stale =
    preview &&
    (preview.containerId !== container?.id ||
      preview.version !== container?.version ||
      preview.placements.some(
        (p) =>
          (state.boxes.find((b) => b.id === p.boxId)?.placementVersion || 0) !==
          p.expectedBoxVersion,
      ));
  const totalCapacity = ownContainers.reduce((n, c) => n + capacity(c), 0);
  const openDesigner = () => setDesigner({ projectId: project.id });
  return (
    <div className="warehouse">
      <div className="w-projectbar">
        <div className="w-project-select">
          <FolderOpen size={18} aria-hidden="true" />
          <select
            aria-label="当前项目"
            value={project?.id || ""}
            onChange={(e) => {
              setProjectId(e.target.value);
              setContainerId("");
              setAssign([]);
              setAssignOpen(false);
              setDesigner(null);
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
                <Plus size={16} />
                新建项目
              </button>
              {project && (
                <button
                  type="button"
                  className="p-secondary"
                  onClick={() => setProjectEditor(project)}
                >
                  <SlidersHorizontal size={16} />
                  项目设置
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {projectEditor && (
        <ProjectEditor
          project={projectEditor}
          members={members}
          busy={busy}
          placedCount={projectEditor.id ? placedProject : 0}
          onClose={() => setProjectEditor(null)}
          onSave={async (data) => {
            const id = projectEditor.id || crypto.randomUUID();
            if (
              await operate(
                projectEditor.id ? "UPDATE_PROJECT" : "CREATE_PROJECT",
                {
                  ...data,
                  id,
                  projectId: id,
                  expectedVersion: projectEditor.version || 0,
                },
              )
            ) {
              setProjectEditor(null);
              setProjectId(id);
              reset();
            }
          }}
        />
      )}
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
              <h2>{project.name}</h2>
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

          {canManage && ownContainers.length > 0 && (
            <div className="w-actions">
              <button
                type="button"
                className={`p-secondary${assignOpen ? " selected" : ""}`}
                aria-expanded={assignOpen}
                onClick={() => setAssignOpen(!assignOpen)}
              >
                <FolderOpen size={16} />
                归集已有样本盒
                <span className="w-count">
                  {state.boxes.filter((b) => !b.projectId).length} 盒未分配
                </span>
              </button>
              <button
                type="button"
                className="p-primary"
                onClick={openDesigner}
              >
                <Plus size={16} />
                添加容器
              </button>
            </div>
          )}

          {assignOpen && canManage && (
            <section className="p-card w-assign">
              <div className="w-card-head">
                <h2>归集已有样本盒</h2>
                <button
                  type="button"
                  className="w-icon-btn"
                  aria-label="收起归集面板"
                  onClick={() => setAssignOpen(false)}
                >
                  <X size={18} />
                </button>
              </div>
              <p className="w-help">
                选择来源并勾选样本盒，归入当前项目；已在容器中的样本盒需先移出。
              </p>
              <Field label="样本盒来源">
                <select
                  aria-label="样本盒来源项目"
                  value={assignSource}
                  onChange={(e) => {
                    setAssignSource(e.target.value);
                    setAssign([]);
                  }}
                >
                  <option value="unassigned">未分配项目</option>
                  {projects
                    .filter(
                      (p) =>
                        p.id !== project.id &&
                        (globalManager || p.managerIds.includes(user.id)),
                    )
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </Field>
              <div className="w-checklist">
                {assignable.length ? (
                  assignable.map((b) => (
                    <label key={b.id}>
                      <input
                        type="checkbox"
                        checked={assign.includes(b.id)}
                        onChange={(e) =>
                          setAssign(
                            e.target.checked
                              ? [...assign, b.id]
                              : assign.filter((id) => id !== b.id),
                          )
                        }
                      />
                      <strong>{b.name}</strong>
                      <small>
                        {b.operator} ·{" "}
                        {state.samples.filter((s) => s.boxId === b.id).length}{" "}
                        管
                      </small>
                    </label>
                  ))
                ) : (
                  <p className="w-muted">没有可归集的样本盒。</p>
                )}
              </div>
              <div className="w-card-foot">
                <button
                  type="button"
                  className="p-secondary"
                  disabled={!assignable.length}
                  onClick={() => setAssign(assignable.map((b) => b.id))}
                >
                  全选
                </button>
                <span className="w-foot-meta">已选 {assign.length} 盒</span>
                <button
                  type="button"
                  className="p-primary"
                  disabled={busy || !assign.length}
                  onClick={async () => {
                    if (
                      await operate("ASSIGN_BOXES_PROJECT", {
                        projectId: project.id,
                        boxes: assign.map((id) => ({
                          boxId: id,
                          expectedVersion:
                            state.boxes.find((b) => b.id === id)
                              ?.projectVersion || 0,
                        })),
                      })
                    )
                      setAssign([]);
                  }}
                >
                  归入 {project.name}（{assign.length} 盒）
                </button>
              </div>
            </section>
          )}

          <section className="w-containers" aria-label="容器列表">
            <div className="w-section-head">
              <h2>容器</h2>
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
                        {c.shelves.length} 层 · 已用 {n} / {total}{" "}
                        {locationMode === "container" ? "盒" : "盒位"}
                      </span>
                      <span
                        className="w-progress"
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={total}
                        aria-valuenow={n}
                        aria-label={`已用 ${n} / ${total} ${locationMode === "container" ? "盒" : "盒位"}`}
                      >
                        <i
                          style={{
                            width: `${total ? (n / total) * 100 : 0}%`,
                          }}
                        />
                      </span>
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
                      <FolderOpen size={16} />
                      归集已有样本盒
                    </button>
                    <button
                      type="button"
                      className="p-primary"
                      onClick={openDesigner}
                    >
                      <Plus size={16} />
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

          {designer && (
            <ContainerDesigner
              key={designer.id || "new"}
              initial={designer}
              boxes={state.boxes}
              busy={busy}
              precision={locationMode}
              onClose={() => setDesigner(null)}
              onSave={async (data) => {
                const id = designer.id || crypto.randomUUID();
                if (
                  await operate(
                    designer.id ? "UPDATE_CONTAINER" : "CREATE_CONTAINER",
                    {
                      ...data,
                      id,
                      containerId: id,
                      projectId: project.id,
                      expectedVersion: designer.version || 0,
                    },
                  )
                ) {
                  setDesigner(null);
                  setContainerId(id);
                  reset();
                }
              }}
            />
          )}

          {container && (
            <section className="w-view" aria-label="容器三维视图">
              <div className="w-section-head w-view-head">
                <div>
                  <h2>{container.name}</h2>
                  <p className="w-section-meta">
                    已用 {placed.length} / {capacity(container)}{" "}
                    {locationMode === "container" ? "盒" : "盒位"}
                    {locationMode === "slot" && " · 第 1 层位于底部"}
                  </p>
                </div>
                <div className="w-section-actions">
                  {canManage && (
                    <button
                      type="button"
                      className="p-secondary"
                      onClick={() => setDesigner(structuredClone(container))}
                    >
                      <SlidersHorizontal size={16} />
                      修改布局
                    </button>
                  )}
                  {canManage && !placed.length && (
                    <button
                      type="button"
                      className="w-danger-text"
                      disabled={busy}
                      onClick={async () => {
                        if (
                          await operate("ARCHIVE_CONTAINER", {
                            containerId: container.id,
                            expectedVersion: container.version,
                          })
                        )
                          reset();
                      }}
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
                    preview={preview && !stale ? preview.placements : []}
                    selected={selected}
                    onSelect={locationMode === "slot" ? inspectSlot : undefined}
                    layer={layer}
                    onLayerChange={
                      locationMode === "slot" ? setLayer : undefined
                    }
                    precision={locationMode}
                    selectedShelf={locationMode === "shelf" ? start : ""}
                    onSelectShelf={
                      locationMode === "shelf" ? chooseShelf : undefined
                    }
                  />
                  {!coarse && selected && (
                    <p className="w-focus">
                      已选格位：
                      {placementLabel(
                        container,
                        slots.find((p) => positionKey(p) === selected),
                      )}{" "}
                      · {selectedBox?.name || "空位"}
                    </p>
                  )}
                  {locationMode === "slot" ? (
                    <ShelfMap
                      container={container}
                      boxes={placed}
                      preview={preview && !stale ? preview.placements : []}
                      layer={layer}
                      selected={selected}
                      onSelect={inspectSlot}
                    />
                  ) : locationMode === "shelf" ? (
                    <ShelfCapacity
                      stats={shelfStats}
                      selectedShelf={start}
                      preview={preview && !stale ? preview.placements : []}
                      onSelect={chooseShelf}
                    />
                  ) : null}
                </div>
                <section className="p-card w-pack">
                  <div className="w-card-head">
                    <h2>
                      <Box size={18} aria-hidden="true" />
                      顺序安放
                    </h2>
                  </div>
                  <p className="w-help">
                    {locationMode === "slot"
                      ? "点击 3D 或格位图选择起始格位；每个格位放 1 个样本盒。"
                      : locationMode === "shelf"
                        ? "选择起始层/区后按顺序填充；每层容量为行 × 列 × 叠，不记录具体行列。"
                        : `只记录样本盒所在的容器，不记录层与格位；当前容器容量为 ${capacity(container)} 盒。`}
                  </p>
                  {canManage ? (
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
                                    state.boxes
                                      .find((bx) => bx.id === a)
                                      .name.localeCompare(
                                        state.boxes.find((bx) => bx.id === b)
                                          .name,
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
                                <strong>
                                  {state.boxes.find((b) => b.id === id)?.name}
                                </strong>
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
                      {locationMode === "slot" && (
                        <>
                          <Field label="铺位顺序">
                            <select
                              value={order}
                              onChange={(e) => {
                                setOrder(e.target.value);
                                setPreview(null);
                              }}
                            >
                              <option value="row">先逐行铺满，再向上叠放</option>
                              <option value="stack">
                                先叠满当前行列，再放下一列
                              </option>
                            </select>
                          </Field>
                          <Field label="起始格位">
                            <select
                              value={start}
                              onChange={(e) => {
                                setStart(e.target.value);
                                setPreview(null);
                              }}
                            >
                              <option value="">从第一个空位开始</option>
                              {slots.map((p) => (
                                <option
                                  key={positionKey(p)}
                                  value={positionKey(p)}
                                >
                                  {placementLabel(container, p).replace(
                                    `${container.name} / `,
                                    "",
                                  )}
                                </option>
                              ))}
                            </select>
                          </Field>
                        </>
                      )}
                      {locationMode === "shelf" && (
                        <Field label="起始层/区">
                          <select
                            value={start}
                            onChange={(e) => chooseShelf(e.target.value)}
                          >
                            <option value="">从第一层开始</option>
                            {shelfStats.map((s, i) => {
                              const defaultName = `第 ${i + 1} 层`;
                              return (
                                <option key={s.id} value={s.id}>
                                  {`第 ${i + 1} 层${s.name === defaultName ? "" : ` · ${s.name}`} · 已放 ${s.used}/${s.capacity} 盒`}
                                </option>
                              );
                            })}
                          </select>
                        </Field>
                      )}
                      {locationMode === "container" && (
                        <p className="w-pack-total">
                          当前 已放 <strong>{placed.length}</strong> /{" "}
                          {capacity(container)} 盒
                        </p>
                      )}
                      <button
                        type="button"
                        className="p-secondary w-full"
                        disabled={busy || !queue.length}
                        onClick={makePreview}
                      >
                        生成安放预览
                      </button>
                      {localError && (
                        <p className="w-error" role="alert">
                          {localError}
                        </p>
                      )}
                      {preview && (
                        <div className="w-plan">
                          <h3>待确认清单</h3>
                          {stale ? (
                            <p role="alert" className="w-error">
                              容器或样本盒已更新，请重新生成预览。
                            </p>
                          ) : (
                            <ol>
                              {preview.placements.map((p) => (
                                <li key={p.boxId}>
                                  <strong>
                                    {
                                      state.boxes.find((b) => b.id === p.boxId)
                                        ?.name
                                    }
                                  </strong>
                                  <small>{previewLocation(p)}</small>
                                </li>
                              ))}
                            </ol>
                          )}
                          <Field label="安放说明">
                            <input
                              value={reason}
                              maxLength={200}
                              onChange={(e) => setReason(e.target.value)}
                            />
                          </Field>
                          <button
                            type="button"
                            className="p-primary w-full"
                            disabled={busy || stale || !reason.trim()}
                            onClick={async () => {
                              if (
                                await operate("PACK_BOXES", {
                                  containerId: preview.containerId,
                                  expectedVersion: preview.version,
                                  placements: preview.placements,
                                  reason,
                                })
                              ) {
                                setQueue([]);
                                setPreview(null);
                                setSelected(null);
                              }
                            }}
                          >
                            <Check size={16} />
                            {locationMode === "slot"
                              ? `确认安放 ${preview.placements.length} 盒`
                              : `确认安放 ${preview.placements.length} 盒到 ${container.name}`}
                          </button>
                        </div>
                      )}
                      <p className="w-help">
                        安放只更新位置；入库状态在样本库存中确认。
                      </p>
                    </>
                  ) : (
                    <p className="w-muted">
                      当前仅可浏览。安放需要团队管理员或本项目管理员权限。
                    </p>
                  )}
                </section>
              </div>
            </section>
          )}

          {selectedBox && container && (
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
          )}

          {container && (
            <section className="p-card w-boxes" aria-label="容器内样本盒">
              <div className="w-card-head">
                <h2>容器内样本盒 · {placed.length}</h2>
              </div>
              {placed.length ? (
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
                            {
                              state.samples.filter((s) => s.boxId === b.id)
                                .length
                            }
                          </td>
                          <td data-label="安放位置">
                            {placementLabel(container, b.placement)}
                          </td>
                          <td data-label="操作">
                            <button
                              type="button"
                              onClick={() =>
                                locationMode === "slot"
                                  ? inspectSlot(b.placement)
                                  : setDetailBoxId(b.id)
                              }
                            >
                              {locationMode === "slot" ? "定位并移出" : "移出"}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="w-muted">
                  还没有样本盒安放到此容器。可在「顺序安放」中选择样本盒。
                </p>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
function ProjectEditor({ project, members, busy, placedCount = 0, onClose, onSave }) {
  const currentMode = modeOf(project);
  const [name, setName] = useState(project.name || ""),
    [description, setDescription] = useState(project.description || ""),
    [managers, setManagers] = useState(project.managerIds || []),
    [locationMode, setLocationMode] = useState(currentMode);
  const blocked = (option) =>
    placedCount > 0 &&
    locationPrecision(option) > locationPrecision(currentMode);
  const hasBlocked = MODE_ORDER.some(blocked);
  return (
    <form
      className="p-card w-editor"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          name,
          description,
          locationMode,
          managerIds: managers.filter((id) =>
            members.some((m) => m.id === id && m.role !== "viewer"),
          ),
        });
      }}
    >
      <div className="w-card-head">
        <h2>{project.id ? "项目设置" : "新建项目"}</h2>
        <button
          type="button"
          className="w-icon-btn"
          aria-label="关闭项目设置"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      <div className="w-form">
        <Field label="项目名称">
          <input
            required
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="项目说明">
          <input
            maxLength={300}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
      </div>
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
                  <strong>{meta.label}</strong>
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
      <div className="w-card-foot w-card-foot-end">
        <button type="button" className="p-secondary" onClick={onClose}>
          取消
        </button>
        <button className="p-primary" disabled={busy}>
          {project.id ? "保存项目" : "创建项目"}
        </button>
      </div>
    </form>
  );
}
function ContainerDesigner({ initial, boxes, busy, precision = "slot", onClose, onSave }) {
  const [name, setName] = useState(initial.name || ""),
    [shelves, setShelves] = useState(
      initial.shelves || [shelf(), shelf(), shelf()],
    );
  const draft = {
    ...initial,
    id: initial.id || "draft",
    name: name || "新容器",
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
  const change = (index, key, value) =>
    setShelves(
      shelves.map((s, i) => (i === index ? { ...s, [key]: value } : s)),
    );
  return (
    <section className="p-card w-designer" aria-label="容器设计器">
      <div className="w-card-head">
        <h2>{initial.id ? "编辑容器布局" : "新建容器"}</h2>
        <button
          type="button"
          className="w-icon-btn"
          aria-label="关闭容器设计"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      <div className="w-design-layout">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) onSave({ name, shelves: draft.shelves });
          }}
        >
          <div className="w-form">
            <Field label="容器名称">
              <input
                required
                maxLength={80}
                placeholder="例如：冰箱 F-01"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label="层数（1–20）">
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
            </Field>
          </div>
          <div className="w-shelf-editor">
            {shelves.map((s, i) => (
              <div className="w-shelf-row" key={s.id}>
                <div className="w-shelf-title">
                  <b>{i + 1}F</b>
                  <input
                    aria-label={`第 ${i + 1} 层名称`}
                    placeholder={
                      precision === "slot" ? `第 ${i + 1} 层` : "如 上半区"
                    }
                    value={s.name}
                    maxLength={40}
                    onChange={(e) => change(i, "name", e.target.value)}
                  />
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
                        onChange={(e) => change(i, key, Number(e.target.value))}
                      />
                    </label>
                  ))}
                  <span className="w-dim-total">
                    {s.rows * s.cols * s.stacks || 0} 盒位
                  </span>
                </div>
              </div>
            ))}
          </div>
          {!valid && (
            <p className="w-error" role="alert">
              每层行列填 1–16、高度填 1–10；单个容器最多 5,000 个盒位。
            </p>
          )}
          <div className="w-card-foot">
            <strong className="w-total">
              共 {capacity(draft).toLocaleString()} 个盒位
            </strong>
            <div className="w-foot-actions">
              <button type="button" className="p-secondary" onClick={onClose}>
                取消
              </button>
              <button className="p-primary" disabled={busy || !valid}>
                {initial.id ? "保存布局" : "创建容器"}
              </button>
            </div>
          </div>
        </form>
        <div className="w-design-preview">
          {valid ? (
            <Container3D
              container={draft}
              boxes={boxes.filter((b) => b.placement?.containerId === draft.id)}
              precision={precision}
            />
          ) : (
            <div className="w-empty-preview">填写有效尺寸后显示预览</div>
          )}
        </div>
      </div>
    </section>
  );
}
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
        const layerLabel = `第 ${layerIndex + 1} 层${
          s.name === `第 ${layerIndex + 1} 层` ? "" : ` · ${s.name}`
        }`;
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
function ShelfCapacity({ stats, selectedShelf, preview, onSelect }) {
  const planned = new Map();
  (preview || []).forEach((p) => {
    if (p.shelfId) planned.set(p.shelfId, (planned.get(p.shelfId) || 0) + 1);
  });
  return (
    <section className="p-card w-shelf-stats" aria-label="各层容量">
      <div className="w-card-head">
        <h2>层容量</h2>
      </div>
      <p className="w-help">
        选择起始层后，样本盒按顺序填满该层及之后各层；每层容量 = 行 × 列 ×
        叠。
      </p>
      {stats.length ? (
        <div className="w-shelf-stat-list">
          {stats.map((s, i) => {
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
                  <span className="w-shelf-stat-name">
                    第 {i + 1} 层
                    {s.name === `第 ${i + 1} 层` ? "" : ` · ${s.name}`}
                  </span>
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
                  aria-label={`${s.name} 已放 ${s.used} / ${s.capacity} 盒`}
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
      ) : (
        <p className="w-muted">容器还没有层。</p>
      )}
    </section>
  );
}
function BoxPlacementDetail({
  box,
  container,
  allowed,
  busy,
  operate,
  onDone,
}) {
  const [reason, setReason] = useState("");
  return (
    <section className="p-card w-selected" aria-label="样本盒位置">
      <div className="w-card-head">
        <div>
          <h2>{box.name}</h2>
          <p className="w-section-meta">
            {placementLabel(container, box.placement)}
          </p>
        </div>
      </div>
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
