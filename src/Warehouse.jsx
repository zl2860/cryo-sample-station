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
  packingPlan,
  positionKey,
  placementLabel,
} from "../shared/warehouse.mjs";
import "./warehouse.css";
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
    [assignSource, setAssignSource] = useState("unassigned"),
    [queue, setQueue] = useState([]),
    [order, setOrder] = useState("row"),
    [start, setStart] = useState(""),
    [selected, setSelected] = useState(null),
    [layer, setLayer] = useState("all"),
    [preview, setPreview] = useState(null),
    [reason, setReason] = useState("按清单核对实物并安放"),
    [search, setSearch] = useState(""),
    [localError, setLocalError] = useState("");
  const project = projects.find((p) => p.id === projectId) || projects[0];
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
  const placed = projectBoxes.filter(
    (b) => container && b.placement?.containerId === container.id,
  );
  const selectedBox = placed.find((b) => positionKey(b.placement) === selected);
  const slots = container ? containerSlots(container, order) : [];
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
        start,
      );
      if (!placements.length) throw new Error("请先选择需要安放的盒子");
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
  return (
    <div className="warehouse">
      <div className="w-projectbar">
        <div>
          <FolderOpen size={19} />
          <select
            aria-label="当前项目"
            value={project?.id || ""}
            onChange={(e) => {
              setProjectId(e.target.value);
              setContainerId("");
              setAssign([]);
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
        <div>
          {globalManager && editable && (
            <>
              <button
                className="p-secondary"
                onClick={() => setProjectEditor({})}
              >
                <Plus size={16} />
                新建项目
              </button>
              {project && (
                <button onClick={() => setProjectEditor(project)}>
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
        <div className="p-card p-empty">
          <FolderOpen size={36} />
          <h2>先为样本建立一个项目</h2>
          <p>把不同成员录入的样本盒归到同一项目，再规划容器并安放。</p>
          {globalManager && editable && (
            <button className="p-primary" onClick={() => setProjectEditor({})}>
              创建第一个项目
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="w-project-summary">
            <div>
              <h2>{project.name}</h2>
              <p className="p-muted">
                {project.description ||
                  "同一项目下，统一整理成员录入的样本盒。"}
              </p>
              <small>
                项目管理员：
                {project.managerIds
                  .map((id) => members.find((m) => m.id === id)?.name)
                  .filter(Boolean)
                  .join("、") || "由团队管理员管理"}
              </small>
            </div>
            <div className="w-counts">
              <span>
                <strong>{projectBoxes.length}</strong>盒样本
              </span>
              <span>
                <strong>{ownContainers.length}</strong>个容器
              </span>
              <span>
                <strong>{totalCapacity}</strong>总盒位
              </span>
            </div>
          </div>
          {canManage && (
            <details className="p-card w-assign">
              <summary>
                <FolderOpen size={17} />
                归集已有样本盒{" "}
                <span>
                  {state.boxes.filter((b) => !b.projectId).length} 盒未分配
                </span>
              </summary>
              <p className="p-muted">
                先选择来源，再把盒子批量归入当前项目。已在容器中的盒子需先移出。
              </p>
              <select
                aria-label="盒子来源项目"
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
                  <p className="p-muted">没有可归集的盒子。</p>
                )}
              </div>
              <div className="w-inline">
                <button onClick={() => setAssign(assignable.map((b) => b.id))}>
                  全选
                </button>
                <button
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
            </details>
          )}
          <div className="w-section-title">
            <h2>
              <Cuboid size={20} /> 项目容器
            </h2>
            {canManage && (
              <button
                className="p-primary"
                onClick={() => setDesigner({ projectId: project.id })}
              >
                <Plus size={16} />
                添加冰箱 / 容器
              </button>
            )}
          </div>
          <div className="w-container-cards">
            {ownContainers.map((c) => {
              const n = state.boxes.filter(
                (b) => b.placement?.containerId === c.id,
              ).length;
              return (
                <button
                  key={c.id}
                  className={`w-container-card ${c.id === container?.id ? "selected" : ""}`}
                  onClick={() => {
                    setContainerId(c.id);
                    reset();
                  }}
                >
                  <Cuboid size={24} />
                  <div>
                    <strong>{c.name}</strong>
                    <small>
                      {c.shelves.length} 层 · {n} / {capacity(c)} 盒
                    </small>
                    <i>
                      <b style={{ width: `${(n / capacity(c)) * 100}%` }} />
                    </i>
                  </div>
                </button>
              );
            })}
          </div>
          {designer && (
            <ContainerDesigner
              key={designer.id || "new"}
              initial={designer}
              boxes={state.boxes}
              busy={busy}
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
          {!container ? (
            <div className="p-card p-empty">
              <Cuboid size={40} />
              <h2>规划第一个容器</h2>
              <p>
                各层可以设置不同的行、列、堆叠高度。设计过程实时显示 3D 预览。
              </p>
              {canManage && (
                <button
                  className="p-secondary"
                  onClick={() => setDesigner({ projectId: project.id })}
                >
                  开始 DIY 容器
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="w-section-title">
                <div>
                  <h2>{container.name}</h2>
                  <p className="p-muted">
                    已用 {placed.length} / {capacity(container)} 盒位 · 第 1
                    层位于底部
                  </p>
                </div>
                <div className="w-inline">
                  <select
                    aria-label="显示容器层"
                    value={layer}
                    onChange={(e) => setLayer(e.target.value)}
                  >
                    <option value="all">显示全部层</option>
                    {container.shelves.map((s, i) => (
                      <option key={s.id} value={s.id}>
                        {i + 1}F · {s.name}
                      </option>
                    ))}
                  </select>
                  {canManage && (
                    <button
                      className="p-secondary"
                      onClick={() => setDesigner(structuredClone(container))}
                    >
                      <SlidersHorizontal size={16} />
                      修改布局
                    </button>
                  )}
                </div>
              </div>
              <div className="w-layout">
                <div>
                  <Container3D
                    container={container}
                    boxes={placed}
                    preview={preview && !stale ? preview.placements : []}
                    selected={selected}
                    onSelect={inspectSlot}
                    layer={layer}
                  />
                  {selected && (
                    <p className="w-focus">
                      已选格位：
                      {placementLabel(
                        container,
                        slots.find((p) => positionKey(p) === selected),
                      )}{" "}
                      · {selectedBox?.name || "空位"}
                    </p>
                  )}
                  <ShelfMap
                    container={container}
                    boxes={placed}
                    preview={preview && !stale ? preview.placements : []}
                    layer={layer}
                    selected={selected}
                    onSelect={inspectSlot}
                  />
                </div>
                <section className="p-card w-pack">
                  <h2>
                    <Box size={19} />
                    顺序安放
                  </h2>
                  <p className="p-muted p-small">
                    每个格位放 1 盒；高度表示同一行列可叠放几盒。可点击 3D
                    或格位图指定起点。
                  </p>
                  {canManage ? (
                    <>
                      <label className="w-search">
                        <Search size={15} />
                        <input
                          aria-label="搜索待安放盒子"
                          placeholder="搜索盒名或录入人"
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
                          <p className="p-muted">
                            暂无待安放盒子。请先归集已有盒子，或在录入时选择本项目。
                          </p>
                        )}
                      </div>
                      <div className="w-inline">
                        <button
                          onClick={() => {
                            setQueue(candidateBoxes.map((b) => b.id));
                            setPreview(null);
                          }}
                        >
                          选择当前列表
                        </button>
                        <button
                          onClick={() => {
                            setQueue([]);
                            setPreview(null);
                          }}
                        >
                          清空选择
                        </button>
                      </div>
                      {queue.length > 0 && (
                        <>
                          <div className="w-order-heading">
                            <h3>盒子顺序 · {queue.length} 盒</h3>
                            <button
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
                              按盒名排序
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
                                  disabled={i === 0}
                                  aria-label={`上移第 ${i + 1} 盒`}
                                  onClick={() => move(i, -1)}
                                >
                                  <ArrowUp size={14} />
                                </button>
                                <button
                                  disabled={i === queue.length - 1}
                                  aria-label={`下移第 ${i + 1} 盒`}
                                  onClick={() => move(i, 1)}
                                >
                                  <ArrowDown size={14} />
                                </button>
                              </li>
                            ))}
                          </ol>
                        </>
                      )}
                      <Field label="安放顺序">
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
                            <option key={positionKey(p)} value={positionKey(p)}>
                              {placementLabel(container, p).replace(
                                `${container.name} / `,
                                "",
                              )}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <button
                        className="p-secondary w-full"
                        disabled={busy || !queue.length}
                        onClick={makePreview}
                      >
                        生成安放预览
                      </button>
                      {localError && (
                        <p className="p-error" role="alert">
                          {localError}
                        </p>
                      )}
                      {preview && (
                        <div className="w-plan">
                          <h3>待确认清单</h3>
                          {stale ? (
                            <p role="alert" className="p-error">
                              容器或盒子已更新，请重新生成预览。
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
                                  <small>{placementLabel(container, p)}</small>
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
                            确认安放 {preview.placements.length} 盒
                          </button>
                        </div>
                      )}
                      <p className="p-muted p-small">
                        安放会保存整盒位置；样本验收入库状态仍在“样本库存”中确认。
                      </p>
                    </>
                  ) : (
                    <p className="p-muted">
                      当前可浏览布局。只有团队库存管理员或本项目管理员能安放盒子。
                    </p>
                  )}
                </section>
              </div>
              {selectedBox && (
                <BoxPlacementDetail
                  box={selectedBox}
                  container={container}
                  allowed={canManage}
                  busy={busy}
                  operate={operate}
                  onDone={() => {
                    setSelected(null);
                    setPreview(null);
                  }}
                />
              )}
              <section className="p-card">
                <div className="w-section-title">
                  <h2>容器内盒子 · {placed.length}</h2>
                  {canManage && !placed.length && (
                    <button
                      className="w-danger"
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
                {placed.length ? (
                  <div className="p-table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>盒名</th>
                          <th>录入人</th>
                          <th>样本数</th>
                          <th>安放位置</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {placed.map((b) => (
                          <tr key={b.id}>
                            <td>{b.name}</td>
                            <td>{b.operator}</td>
                            <td>
                              {
                                state.samples.filter((s) => s.boxId === b.id)
                                  .length
                              }
                            </td>
                            <td>{placementLabel(container, b.placement)}</td>
                            <td>
                              <button onClick={() => inspectSlot(b.placement)}>
                                定位 / 移出
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="p-muted">暂无安放记录。</p>
                )}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}
function ProjectEditor({ project, members, busy, onClose, onSave }) {
  const [name, setName] = useState(project.name || ""),
    [description, setDescription] = useState(project.description || ""),
    [managers, setManagers] = useState(project.managerIds || []);
  return (
    <form
      className="p-card w-editor"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          name,
          description,
          managerIds: managers.filter((id) =>
            members.some((m) => m.id === id && m.role !== "viewer"),
          ),
        });
      }}
    >
      <div className="w-section-title">
        <h2>{project.id ? "项目设置" : "新建项目"}</h2>
        <button type="button" aria-label="关闭项目设置" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      <div className="p-two">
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
      <h3>指定项目管理员</h3>
      <p className="p-muted p-small">
        项目管理员可归集盒子、DIY
        容器和管理此项目库存；不改变其在其他项目中的权限。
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
      <button className="p-primary" disabled={busy}>
        {project.id ? "保存项目" : "创建项目"}
      </button>
    </form>
  );
}
function ContainerDesigner({ initial, boxes, busy, onClose, onSave }) {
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
    <section className="p-card w-designer">
      <div className="w-section-title">
        <div>
          <p className="p-eyebrow">CONTAINER STUDIO</p>
          <h2>{initial.id ? "调整容器布局" : "DIY 你的冰箱 / 容器"}</h2>
        </div>
        <button aria-label="关闭容器设计" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      <div className="w-design-layout">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) onSave({ name, shelves: draft.shelves });
          }}
        >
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
                    Array.from({ length: n }, (_, i) => shelves[i] || shelf()),
                  );
              }}
            />
          </Field>
          <p className="p-muted p-small">
            从底部第 1 层向上排列。每层的行、列、高均按盒数设置，可各不相同。
          </p>
          <div className="w-shelf-editor">
            {shelves.map((s, i) => (
              <div className="w-shelf-row" key={s.id}>
                <div>
                  <b>{i + 1}F</b>
                  <input
                    aria-label={`第 ${i + 1} 层名称`}
                    placeholder={`第 ${i + 1} 层`}
                    value={s.name}
                    maxLength={40}
                    onChange={(e) => change(i, "name", e.target.value)}
                  />
                </div>
                <div className="w-dimensions">
                  {[
                    ["rows", "行"],
                    ["cols", "列"],
                    ["stacks", "高（盒）"],
                  ].map(([key, label]) => (
                    <Field key={key} label={label}>
                      <input
                        aria-label={`第 ${i + 1} 层${label}`}
                        type="number"
                        min="1"
                        max={key === "stacks" ? 10 : 16}
                        required
                        value={s[key] || ""}
                        onChange={(e) => change(i, key, Number(e.target.value))}
                      />
                    </Field>
                  ))}
                  <span>{s.rows * s.cols * s.stacks || 0} 盒位</span>
                </div>
              </div>
            ))}
          </div>
          <div className="w-design-footer">
            <strong>共 {capacity(draft).toLocaleString()} 个盒位</strong>
            <button className="p-primary" disabled={busy || !valid}>
              {initial.id ? "保存布局" : "创建容器"}
            </button>
          </div>
          {!valid && (
            <p className="p-error">
              请检查行列与高度；单容器最多 5,000 个盒位。
            </p>
          )}
          <p className="p-muted p-small">
            此视图用于盒位规划，不代表实物尺寸。已有盒子的格位不能直接删减，需先移出。
          </p>
        </form>
        <div>
          {valid ? (
            <Container3D
              container={draft}
              boxes={boxes.filter((b) => b.placement?.containerId === draft.id)}
            />
          ) : (
            <div className="p-empty">填写有效尺寸后显示 3D 预览</div>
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
      <summary>逐层格位图 · 精确选择</summary>
      <p className="p-muted p-small">
        第 1 行靠近正面。格位上的数字为安放预览顺序。
      </p>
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
        if (stack >= s.stacks)
          return (
            <p className="p-muted" key={s.id}>
              {s.name} 没有第 {stack + 1} 叠。
            </p>
          );
        return (
          <div className="w-map-layer" key={s.id}>
            <h3>
              {s.name} · {s.rows} 行 × {s.cols} 列 × {s.stacks} 高
            </h3>
            <div className="w-map-scroll">
              <div
                className="w-grid"
                style={{
                  gridTemplateColumns: `repeat(${s.cols},minmax(38px,1fr))`,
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
    <section className="p-card w-selected">
      <h2>{box.name}</h2>
      <p>{placementLabel(container, box.placement)}</p>
      {allowed && (
        <form
          className="w-inline"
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
            移出此盒
          </button>
        </form>
      )}
      <p className="p-muted p-small">
        移出后回到本项目待安放列表，可再选择其他容器安放。样本记录和历史保留。
      </p>
      <details>
        <summary>位置变更历史（{box.placementHistory?.length || 0}）</summary>
        {box.placementHistory
          ?.slice()
          .reverse()
          .map((h, i) => (
            <p key={i} className="p-muted p-small">
              {new Date(h.at).toLocaleString("zh-CN")} · {h.operator} ·{" "}
              {h.reason}
            </p>
          ))}
      </details>
    </section>
  );
}
