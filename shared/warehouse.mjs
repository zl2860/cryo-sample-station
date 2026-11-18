import { DomainError, codeKey } from "./model.mjs";
export const WAREHOUSE_OPERATIONS = new Set([
  "CREATE_PROJECT",
  "UPDATE_PROJECT",
  "ASSIGN_BOXES_PROJECT",
  "CREATE_CONTAINER",
  "UPDATE_CONTAINER",
  "ARCHIVE_CONTAINER",
  "PACK_BOXES",
  "UNPACK_BOXES",
]);
const fail = (message, code = "INVALID") => {
  throw new DomainError(message, code);
};
const text = (v, label, max = 80) => {
  if (typeof v !== "string" || !v.trim() || v.length > max)
    fail(`${label}不能为空且最多 ${max} 字符`);
  return v.trim();
};
export const capacity = (c) =>
  (c?.shelves || []).reduce((sum, s) => sum + s.rows * s.cols * s.stacks, 0);
export const positionKey = (p) => `${p.shelfId}:${p.row}:${p.col}:${p.stack}`;
export function containerSlots(container, order = "row") {
  const result = [];
  for (const shelf of container.shelves) {
    if (order === "stack")
      for (let row = 0; row < shelf.rows; row++)
        for (let col = 0; col < shelf.cols; col++)
          for (let stack = 0; stack < shelf.stacks; stack++)
            result.push({ shelfId: shelf.id, row, col, stack });
    else
      for (let stack = 0; stack < shelf.stacks; stack++)
        for (let row = 0; row < shelf.rows; row++)
          for (let col = 0; col < shelf.cols; col++)
            result.push({ shelfId: shelf.id, row, col, stack });
  }
  return result;
}
export function placementLabel(container, p) {
  if (!container || !p) return "未安放";
  const i = container.shelves.findIndex((s) => s.id === p.shelfId);
  return `${container.name} / ${container.shelves[i]?.name || `第 ${i + 1} 层`} / 行 ${p.row + 1} · 列 ${p.col + 1} · 叠 ${p.stack + 1}`;
}
export function packingPlan(
  container,
  boxes,
  selectedIds,
  order = "row",
  startKey = "",
) {
  if (!container) return [];
  const moving = new Set(selectedIds);
  const occupied = new Set(
    boxes
      .filter(
        (b) => b.placement?.containerId === container.id && !moving.has(b.id),
      )
      .map((b) => positionKey(b.placement)),
  );
  const all = containerSlots(container, order);
  const start = startKey
    ? all.findIndex((p) => positionKey(p) === startKey)
    : 0;
  if (start < 0) fail("起始格位不存在");
  const free = all.slice(start).filter((p) => !occupied.has(positionKey(p)));
  if (free.length < selectedIds.length)
    fail(
      `从起始格位起仅剩 ${free.length} 个空位，无法安放 ${selectedIds.length} 盒`,
      "CAPACITY",
    );
  return selectedIds.map((boxId, i) => ({
    boxId,
    ...free[i],
    expectedBoxVersion:
      boxes.find((b) => b.id === boxId)?.placementVersion || 0,
  }));
}
const validateShelves = (input) => {
  if (!Array.isArray(input) || input.length < 1 || input.length > 20)
    fail("容器层数必须为 1–20 层");
  const ids = new Set();
  const shelves = input.map((s, i) => {
    const id = text(s.id, "层标识");
    if (ids.has(id)) fail("层标识不能重复");
    ids.add(id);
    for (const key of ["rows", "cols", "stacks"])
      if (
        !Number.isInteger(s[key]) ||
        s[key] < 1 ||
        s[key] > (key === "stacks" ? 10 : 16)
      )
        fail("每层行列为 1–16，高度为 1–10 盒");
    return {
      id,
      name: text(s.name || `第 ${i + 1} 层`, "层名称", 40),
      rows: s.rows,
      cols: s.cols,
      stacks: s.stacks,
    };
  });
  if (capacity({ shelves }) > 5000)
    fail("单容器最多 5,000 个盒位，请分设多个容器");
  return shelves;
};
const fits = (container, p) => {
  const s = container.shelves.find((s) => s.id === p.shelfId);
  return (
    s &&
    ["row", "col", "stack"].every(
      (key, i) =>
        Number.isInteger(p[key]) &&
        p[key] >= 0 &&
        p[key] < s[["rows", "cols", "stacks"][i]],
    )
  );
};
function updateLocation(box, container) {
  const p = box.placement,
    s = container.shelves.find((s) => s.id === p.shelfId);
  box.location = {
    freezer: container.name,
    rack: s.name,
    shelf: `行${p.row + 1} / 列${p.col + 1} / 叠${p.stack + 1}`,
  };
  box.locationVersion = (box.locationVersion || 0) + 1;
}
export function applyWarehouseOperation(state, op, now) {
  if (!WAREHOUSE_OPERATIONS.has(op.type)) return false;
  if (!op.manageWarehouse) fail("没有仓库管理权限", "FORBIDDEN");
  state.projects ||= [];
  state.containers ||= [];
  const d = op.data || {};
  const project = (id) => {
    const p = state.projects.find((p) => p.id === id);
    if (!p) fail("项目不存在", "NOT_FOUND");
    return p;
  };
  const authorize = (id) => {
    const p = project(id);
    if (!op.warehouseAdmin && !p.managerIds.includes(op.actorId))
      fail("仅该项目管理员可管理此项目", "FORBIDDEN");
    return p;
  };
  const global = () => {
    if (!op.warehouseAdmin)
      fail("仅团队管理员或库存管理员可创建项目和分配项目管理员", "FORBIDDEN");
  };
  const version = (obj, expected) => {
    if ((obj.version || 0) !== expected)
      fail("项目或容器已更新，请刷新后重新预览", "CONFLICT");
  };
  const managerIds = (ids) => {
    if (
      !Array.isArray(ids) ||
      ids.some((v) => typeof v !== "string") ||
      ids.length > 100
    )
      fail("项目管理员列表无效");
    return [...new Set(ids)];
  };
  const getContainer = () => {
    const c = state.containers.find(
      (c) => c.id === d.containerId && !c.archivedAt,
    );
    if (!c) fail("容器不存在或已停用", "NOT_FOUND");
    authorize(c.projectId);
    version(c, d.expectedVersion);
    return c;
  };
  const uniqueName = (items, name, except) => {
    if (
      items.some(
        (p) =>
          p.id !== except && codeKey(p.name) === codeKey(name) && !p.archivedAt,
      )
    )
      fail("名称已存在，请使用不同名称", "CONFLICT");
  };
  const boxes = (items) => {
    if (!Array.isArray(items) || !items.length || items.length > 5000)
      fail("请选择 1–5,000 个样本盒");
    const seen = new Set();
    return items.map((item) => {
      if (seen.has(item.boxId)) fail("样本盒重复");
      seen.add(item.boxId);
      const b = state.boxes.find((b) => b.id === item.boxId);
      if (!b) fail("样本盒不存在", "NOT_FOUND");
      return [b, item];
    });
  };
  switch (op.type) {
    case "CREATE_PROJECT": {
      global();
      const name = text(d.name, "项目名称"),
        id = text(d.id, "项目标识");
      if (state.projects.some((p) => p.id === id))
        fail("项目标识已存在", "CONFLICT");
      uniqueName(state.projects, name);
      state.projects.push({
        id,
        name,
        description:
          typeof d.description === "string" ? d.description.slice(0, 300) : "",
        managerIds: managerIds(d.managerIds || []),
        version: 0,
        createdAt: now,
      });
      break;
    }
    case "UPDATE_PROJECT": {
      global();
      const p = project(d.projectId);
      version(p, d.expectedVersion);
      const name = text(d.name, "项目名称");
      uniqueName(state.projects, name, p.id);
      Object.assign(p, {
        name,
        description:
          typeof d.description === "string" ? d.description.slice(0, 300) : "",
        managerIds: managerIds(d.managerIds || []),
        version: p.version + 1,
      });
      break;
    }
    case "ASSIGN_BOXES_PROJECT": {
      const p = authorize(d.projectId);
      for (const [b, item] of boxes(d.boxes)) {
        if (b.projectId && b.projectId !== p.id) authorize(b.projectId);
        if (
          !b.projectId &&
          !op.warehouseAdmin &&
          !p.managerIds.includes(op.actorId)
        )
          fail("无权分配样本盒", "FORBIDDEN");
        if (b.placement)
          fail("已安放的盒子请先移出容器，再更换项目", "CONFLICT");
        if ((b.projectVersion || 0) !== item.expectedVersion)
          fail("样本盒项目归属已变化，请刷新后重试", "CONFLICT");
        b.projectId = p.id;
        b.projectVersion = (b.projectVersion || 0) + 1;
      }
      break;
    }
    case "CREATE_CONTAINER": {
      const p = authorize(d.projectId),
        id = text(d.id, "容器标识"),
        name = text(d.name, "容器名称");
      if (state.containers.some((c) => c.id === id))
        fail("容器标识已存在", "CONFLICT");
      uniqueName(state.containers, name);
      state.containers.push({
        id,
        projectId: p.id,
        name,
        shelves: validateShelves(d.shelves),
        version: 0,
        createdAt: now,
        archivedAt: null,
      });
      break;
    }
    case "UPDATE_CONTAINER": {
      const c = getContainer(),
        name = text(d.name, "容器名称"),
        shelves = validateShelves(d.shelves);
      uniqueName(state.containers, name, c.id);
      const revised = { ...c, name, shelves };
      if (
        state.boxes.some(
          (b) =>
            b.placement?.containerId === c.id && !fits(revised, b.placement),
        )
      )
        fail("调整会移除已有样本盒的位置，请先移出这些盒子", "CONFLICT");
      Object.assign(c, revised, { version: c.version + 1 });
      for (const b of state.boxes.filter(
        (b) => b.placement?.containerId === c.id,
      ))
        updateLocation(b, c);
      break;
    }
    case "ARCHIVE_CONTAINER": {
      const c = getContainer();
      if (state.boxes.some((b) => b.placement?.containerId === c.id))
        fail("请先移出全部盒子，再停用容器", "CONFLICT");
      c.archivedAt = now;
      c.version++;
      break;
    }
    case "PACK_BOXES": {
      const c = getContainer(),
        batch = boxes(d.placements),
        moving = new Set(batch.map(([b]) => b.id));
      const occupied = new Set(
        state.boxes
          .filter((b) => b.placement?.containerId === c.id && !moving.has(b.id))
          .map((b) => positionKey(b.placement)),
      );
      const sources = new Set();
      for (const [b, p] of batch) {
        if (b.projectId !== c.projectId)
          fail("只能安放属于同一项目的样本盒", "PROJECT");
        if ((b.placementVersion || 0) !== p.expectedBoxVersion)
          fail("样本盒位置已更新，请重新预览", "CONFLICT");
        if (!fits(c, p)) fail("目标位置超出容器容量", "CAPACITY");
        const key = positionKey(p);
        if (occupied.has(key)) fail("目标位置已被占用，请重新预览", "CONFLICT");
        occupied.add(key);
        if (b.placement) sources.add(b.placement.containerId);
      }
      const reason = text(d.reason, "安放说明", 200);
      for (const [b, p] of batch) {
        b.placementHistory ||= [];
        b.placementHistory.push({
          from: b.placement || null,
          to: {
            containerId: c.id,
            shelfId: p.shelfId,
            row: p.row,
            col: p.col,
            stack: p.stack,
          },
          operator: op.operator,
          at: now,
          reason,
        });
        b.placement = {
          containerId: c.id,
          shelfId: p.shelfId,
          row: p.row,
          col: p.col,
          stack: p.stack,
        };
        b.placementVersion = (b.placementVersion || 0) + 1;
        updateLocation(b, c);
      }
      sources.add(c.id);
      for (const changed of state.containers.filter((item) =>
        sources.has(item.id),
      ))
        changed.version++;
      break;
    }
    case "UNPACK_BOXES": {
      const c = getContainer(),
        reason = text(d.reason, "移出说明", 200);
      for (const [b, p] of boxes(d.boxes)) {
        if (
          b.placement?.containerId !== c.id ||
          (b.placementVersion || 0) !== p.expectedBoxVersion
        )
          fail("样本盒位置已更新，请刷新后重试", "CONFLICT");
        b.placementHistory ||= [];
        b.placementHistory.push({
          from: b.placement,
          to: null,
          operator: op.operator,
          at: now,
          reason,
        });
        b.placement = null;
        b.placementVersion = (b.placementVersion || 0) + 1;
        b.location = { freezer: "", rack: "", shelf: "" };
        b.locationVersion = (b.locationVersion || 0) + 1;
      }
      c.version++;
      break;
    }
  }
  return true;
}
