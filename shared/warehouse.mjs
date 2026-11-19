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
const LOCATION_MODES = new Set(["slot", "row", "col", "shelf", "container"]);
/** 按行、按列是同一档中间精度（只记录一个维度）。 */
const ROW_OR_COL = new Set(["row", "col"]);
/** 项目库位精度；历史项目没有 locationMode、或值不可识别时按最细的 slot 处理。 */
export const locationModeOf = (project) => {
  const mode = project?.locationMode;
  return LOCATION_MODES.has(mode) ? mode : "slot";
};
/**
 * 精度顺序：slot(2) > row/col(1.5) > shelf(1) > container(0)。
 * 未知值按最细的 slot 处理（历史项目缺省即 slot）。
 */
export function locationPrecision(mode) {
  if (mode === "shelf") return 1;
  if (mode === "container") return 0;
  if (ROW_OR_COL.has(mode)) return 1.5;
  return 2;
}
const parseLocationMode = (value, fallback) => {
  // 空值表示「未提供」：新建默认 slot，修改时保留现有精度。
  if (value === undefined || value === null || value === "") return fallback;
  if (!LOCATION_MODES.has(value))
    fail(
      "库位精度只能是 slot（按格位）、row（按行）、col（按列）、shelf（按层/区）或 container（按冰箱）",
    );
  return value;
};
export const capacity = (c) =>
  (c?.shelves || []).reduce((sum, s) => sum + s.rows * s.cols * s.stacks, 0);
const shelfCapacity = (shelf) => shelf.rows * shelf.cols * shelf.stacks;
/** row 模式每行容量 = 列 × 叠；col 模式每列容量 = 行 × 叠。 */
const axisCapacity = (shelf, mode) =>
  mode === "row" ? shelf.cols * shelf.stacks : shelf.rows * shelf.stacks;
const axisLimit = (shelf, mode) => (mode === "row" ? shelf.rows : shelf.cols);
const axisName = (mode) => (mode === "row" ? "行" : "列");
export const positionKey = (p) => `${p.shelfId}:${p.row}:${p.col}:${p.stack}`;
const shelfName = (container, shelfId) => {
  const index = (container?.shelves || []).findIndex((s) => s.id === shelfId);
  if (index < 0) return String(shelfId ?? "");
  return container.shelves[index].name || `第 ${index + 1} 层`;
};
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
/**
 * 安放位置标签。
 * 按 row/col 模式展示时可传第三参 mode；不传则按 placement 实际字段推断：
 * 完整 row/col/stack → 格位标签，只有 row/col → 行/列标签，只有 shelfId → 层标签。
 */
export function placementLabel(container, p, mode) {
  if (!container || !p) return "未安放";
  // 指定精度时按该精度展示，兼容「降级后旧字段仍在」的 placement。
  if (mode === "container") return container.name;
  const layer = p.shelfId
    ? `${container.name} / ${shelfName(container, p.shelfId)}`
    : container.name;
  if (mode === "shelf") return layer;
  if (mode === "row")
    return Number.isInteger(p.row)
      ? `${layer} / 第 ${p.row + 1} 行`
      : placementLabel(container, p);
  if (mode === "col")
    return Number.isInteger(p.col)
      ? `${layer} / 第 ${p.col + 1} 列`
      : placementLabel(container, p);
  // 未指定精度（或历史/未知值）：按 placement 实际字段推断。
  if (
    p.shelfId &&
    Number.isInteger(p.row) &&
    Number.isInteger(p.col) &&
    Number.isInteger(p.stack)
  )
    return `${layer} / 行 ${p.row + 1} · 列 ${p.col + 1} · 叠 ${p.stack + 1}`;
  if (p.shelfId && Number.isInteger(p.row))
    return `${layer} / 第 ${p.row + 1} 行`;
  if (p.shelfId && Number.isInteger(p.col))
    return `${layer} / 第 ${p.col + 1} 列`;
  return layer;
}
export function packingPlan(
  container,
  boxes,
  selectedIds,
  order = "row",
  startKey = "",
  mode = "slot",
) {
  if (!container) return [];
  const precision = locationPrecision(mode);
  const moving = new Set(selectedIds);
  const placed = boxes.filter(
    (b) => b.placement?.containerId === container.id && !moving.has(b.id),
  );
  const boxVersion = (boxId) =>
    boxes.find((b) => b.id === boxId)?.placementVersion || 0;
  if (ROW_OR_COL.has(mode)) {
    // 按行/按列：起点为 shelfId 或 `shelfId:row` / `shelfId:col`，
    // 填满一行（列×叠）/ 一列（行×叠）后进入下一行/列，再进入下一层。
    const axis = mode;
    const article = axisName(mode);
    const shelves = container.shelves;
    const used = new Map();
    for (const b of placed) {
      const p = b.placement;
      if (!p || !Number.isInteger(p[axis])) continue;
      if (!shelves.some((s) => s.id === p.shelfId)) continue;
      const key = `${p.shelfId}:${p[axis]}`;
      used.set(key, (used.get(key) || 0) + 1);
    }
    const freeIn = (shelf, index) =>
      Math.max(
        0,
        axisCapacity(shelf, mode) - (used.get(`${shelf.id}:${index}`) || 0),
      );
    let startShelf = 0,
      startAxis = 0;
    if (startKey) {
      // startKey 既可能是 shelfId（可能含冒号），也可能是 `shelfId:row/col`：
      // 先按整串当 shelfId 查找，找不到再按最后一个冒号拆出行/列序号。
      const raw = String(startKey);
      let rawAxis;
      let found = shelves.findIndex((s) => s.id === raw);
      if (found < 0) {
        const colon = raw.lastIndexOf(":");
        if (colon < 0) fail("起始层不存在，请重新选择");
        rawAxis = raw.slice(colon + 1);
        found = shelves.findIndex((s) => s.id === raw.slice(0, colon));
        if (found < 0) fail("起始层不存在，请重新选择");
      }
      startShelf = found;
      if (rawAxis !== undefined && rawAxis !== "") {
        const parsed = /^\d+$/.test(rawAxis) ? Number(rawAxis) : NaN;
        if (
          !Number.isInteger(parsed) ||
          parsed >= axisLimit(shelves[startShelf], mode)
        )
          fail(`起始${article}不存在，请重新选择`);
        startAxis = parsed;
      }
    }
    let remaining = 0;
    for (let si = startShelf; si < shelves.length; si++) {
      const shelf = shelves[si];
      for (
        let index = si === startShelf ? startAxis : 0;
        index < axisLimit(shelf, mode);
        index++
      )
        remaining += freeIn(shelf, index);
    }
    if (remaining < selectedIds.length)
      fail(
        `从起始${article}起仅剩 ${remaining} 个空位，无法安放 ${selectedIds.length} 盒`,
        "CAPACITY",
      );
    const plan = [];
    let si = startShelf,
      index = startAxis;
    for (const boxId of selectedIds) {
      for (;;) {
        if (si >= shelves.length)
          fail(`容量不足，无法安放 ${selectedIds.length} 盒`, "CAPACITY");
        const shelf = shelves[si];
        if (index >= axisLimit(shelf, mode)) {
          si++;
          index = 0;
          continue;
        }
        if (freeIn(shelf, index) <= 0) {
          index++;
          continue;
        }
        const key = `${shelf.id}:${index}`;
        used.set(key, (used.get(key) || 0) + 1);
        plan.push({
          boxId,
          shelfId: shelf.id,
          [axis]: index,
          expectedBoxVersion: boxVersion(boxId),
        });
        break;
      }
    }
    return plan;
  }
  if (precision === 0) {
    // 按冰箱：只校验容器总容量。
    const total = capacity(container),
      used = placed.length,
      remaining = Math.max(0, total - used);
    if (remaining < selectedIds.length)
      fail(
        `容器「${container.name}」共 ${total} 个盒位，已放 ${used} 盒，仅剩 ${remaining} 个，无法安放 ${selectedIds.length} 盒`,
        "CAPACITY",
      );
    return selectedIds.map((boxId) => ({
      boxId,
      expectedBoxVersion: boxVersion(boxId),
    }));
  }
  if (precision === 1) {
    // 按层/区：从起始层（空则第一层）开始按顺序填充，每层容量 = 行 × 列 × 叠。
    const shelves = container.shelves;
    const used = new Map(shelves.map((s) => [s.id, 0]));
    for (const b of placed)
      if (used.has(b.placement?.shelfId))
        used.set(b.placement.shelfId, used.get(b.placement.shelfId) + 1);
    let start = 0;
    if (startKey) {
      start = shelves.findIndex((s) => s.id === startKey);
      if (start < 0) fail("起始层不存在，请重新选择");
    }
    const remaining = Math.max(
      0,
      shelves
        .slice(start)
        .reduce((sum, s) => sum + shelfCapacity(s) - used.get(s.id), 0),
    );
    if (remaining < selectedIds.length)
      fail(
        `从起始层起仅剩 ${remaining} 个空位，无法安放 ${selectedIds.length} 盒`,
        "CAPACITY",
      );
    const plan = [];
    let index = start;
    for (const boxId of selectedIds) {
      while (
        index < shelves.length &&
        used.get(shelves[index].id) >= shelfCapacity(shelves[index])
      )
        index++;
      if (index >= shelves.length)
        fail(`容量不足，无法安放 ${selectedIds.length} 盒`, "CAPACITY");
      const shelf = shelves[index];
      used.set(shelf.id, used.get(shelf.id) + 1);
      plan.push({
        boxId,
        shelfId: shelf.id,
        expectedBoxVersion: boxVersion(boxId),
      });
    }
    return plan;
  }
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
function updateLocation(box, container, mode = "slot") {
  const p = box.placement;
  if (mode === "container") {
    box.location = { freezer: container.name, rack: "", shelf: "" };
  } else if (mode === "shelf") {
    box.location = {
      freezer: container.name,
      rack: shelfName(container, p?.shelfId),
      shelf: "",
    };
  } else if (ROW_OR_COL.has(mode)) {
    // 行/列模式只记录一个维度；切换/降级后若只有另一维字段，按实际字段展示。
    const own = mode === "row" ? p?.row : p?.col;
    const shelfText = Number.isInteger(own)
      ? `第 ${own + 1} ${axisName(mode)}`
      : Number.isInteger(p?.row)
        ? `第 ${p.row + 1} 行`
        : Number.isInteger(p?.col)
          ? `第 ${p.col + 1} 列`
          : "";
    box.location = {
      freezer: container.name,
      rack: shelfName(container, p?.shelfId),
      shelf: shelfText,
    };
  } else {
    box.location = {
      freezer: container.name,
      rack: shelfName(container, p?.shelfId),
      shelf: `行${p.row + 1} / 列${p.col + 1} / 叠${p.stack + 1}`,
    };
  }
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
  const containerOf = (id) => state.containers.find((c) => c.id === id);
  const projectMode = (projectId) => locationModeOf(project(projectId));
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
        locationMode: parseLocationMode(d.locationMode, "slot"),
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
      const currentMode = locationModeOf(p);
      const nextMode = parseLocationMode(d.locationMode, currentMode);
      // 提高精度（container→shelf→row/col→slot）前必须没有仍在安放的盒子。
      if (locationPrecision(nextMode) > locationPrecision(currentMode)) {
        const placed = state.boxes.some(
          (b) =>
            b.placement &&
            (b.projectId === p.id ||
              containerOf(b.placement.containerId)?.projectId === p.id),
        );
        if (placed) fail("请先移出已安放的盒子，再提高库位精度", "CONFLICT");
      }
      Object.assign(p, {
        name,
        description:
          typeof d.description === "string" ? d.description.slice(0, 300) : "",
        locationMode: nextMode,
        managerIds: managerIds(d.managerIds || []),
        version: p.version + 1,
      });
      // 降低精度时保留已有安放数据，只按新精度刷新展示用 location。
      if (nextMode !== currentMode)
        for (const b of state.boxes.filter(
          (b) =>
            b.placement &&
            containerOf(b.placement.containerId)?.projectId === p.id,
        ))
          updateLocation(b, containerOf(b.placement.containerId), nextMode);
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
      const mode = projectMode(c.projectId);
      const revised = { ...c, name, shelves };
      const placed = state.boxes.filter(
        (b) => b.placement?.containerId === c.id,
      );
      if (mode === "container") {
        const total = capacity(revised);
        if (placed.length > total)
          fail(
            `调整后容器容量 ${total} 盒小于已放 ${placed.length} 盒，请先移出这些盒子`,
            "CONFLICT",
          );
      } else if (mode === "shelf") {
        const counts = new Map();
        for (const b of placed)
          counts.set(
            b.placement?.shelfId,
            (counts.get(b.placement?.shelfId) || 0) + 1,
          );
        for (const [shelfId, count] of counts) {
          const shelf = revised.shelves.find((s) => s.id === shelfId);
          if (!shelf)
            fail("调整会移除已有样本盒所在的层，请先移出这些盒子", "CONFLICT");
          const limit = shelfCapacity(shelf);
          if (count > limit)
            fail(
              `调整后层「${shelf.name}」容量 ${limit} 盒小于已放 ${count} 盒，请先移出这些盒子`,
              "CONFLICT",
            );
        }
      } else if (ROW_OR_COL.has(mode)) {
        // 按行：行号仍在 rows 内，且每行盒数 ≤ 列×叠；按列同理。
        const article = axisName(mode);
        const counts = new Map();
        for (const b of placed) {
          const shelf = revised.shelves.find(
            (s) => s.id === b.placement?.shelfId,
          );
          if (!shelf)
            fail("调整会移除已有样本盒所在的层，请先移出这些盒子", "CONFLICT");
          const index = b.placement?.[mode];
          if (
            !Number.isInteger(index) ||
            index < 0 ||
            index >= axisLimit(shelf, mode)
          )
            fail(
              `调整会移除已有样本盒所在的${article}，请先移出这些盒子`,
              "CONFLICT",
            );
          counts.set(
            `${shelf.id}:${index}`,
            (counts.get(`${shelf.id}:${index}`) || 0) + 1,
          );
        }
        for (const [key, count] of counts) {
          const colon = key.lastIndexOf(":");
          const shelf = revised.shelves.find(
            (s) => s.id === key.slice(0, colon),
          );
          const index = Number(key.slice(colon + 1));
          const limit = axisCapacity(shelf, mode);
          if (count > limit)
            fail(
              `调整后层「${shelf.name}」第 ${index + 1} ${article}容量 ${limit} 盒小于已放 ${count} 盒，请先移出这些盒子`,
              "CONFLICT",
            );
        }
      } else if (placed.some((b) => !fits(revised, b.placement)))
        fail("调整会移除已有样本盒的位置，请先移出这些盒子", "CONFLICT");
      Object.assign(c, revised, { version: c.version + 1 });
      for (const b of placed) updateLocation(b, c, mode);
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
        mode = projectMode(c.projectId),
        batch = boxes(d.placements),
        moving = new Set(batch.map(([b]) => b.id));
      const existing = state.boxes.filter(
        (b) => b.placement?.containerId === c.id && !moving.has(b.id),
      );
      const occupied = new Set();
      const shelfUsed = new Map();
      const axisUsed = new Map();
      let containerUsed = 0;
      if (mode === "slot") {
        for (const b of existing) occupied.add(positionKey(b.placement));
      } else if (mode === "shelf") {
        for (const s of c.shelves) shelfUsed.set(s.id, 0);
        for (const b of existing) {
          const shelfId = b.placement?.shelfId;
          if (shelfUsed.has(shelfId))
            shelfUsed.set(shelfId, shelfUsed.get(shelfId) + 1);
        }
      } else if (ROW_OR_COL.has(mode)) {
        // 行/列：按「层 + 行/列」统计已放盒数，每行容量列×叠、每列容量行×叠。
        for (const b of existing) {
          const p = b.placement;
          if (!p || !Number.isInteger(p[mode])) continue;
          if (!c.shelves.some((s) => s.id === p.shelfId)) continue;
          const key = `${p.shelfId}:${p[mode]}`;
          axisUsed.set(key, (axisUsed.get(key) || 0) + 1);
        }
      } else containerUsed = existing.length;
      const totalCapacity = capacity(c);
      const sources = new Set();
      for (const [b, p] of batch) {
        if (b.projectId !== c.projectId)
          fail("只能安放属于同一项目的样本盒", "PROJECT");
        if ((b.placementVersion || 0) !== p.expectedBoxVersion)
          fail("样本盒位置已更新，请重新预览", "CONFLICT");
        if (mode === "slot") {
          if (!fits(c, p)) fail("目标位置超出容器容量", "CAPACITY");
          const key = positionKey(p);
          if (occupied.has(key))
            fail("目标位置已被占用，请重新预览", "CONFLICT");
          occupied.add(key);
        } else if (mode === "shelf") {
          if (typeof p.shelfId !== "string" || !p.shelfId)
            fail("请选择样本盒要放入的层/区");
          const shelf = c.shelves.find((s) => s.id === p.shelfId);
          if (!shelf) fail("目标层不存在，请重新选择", "NOT_FOUND");
          const limit = shelfCapacity(shelf),
            used = shelfUsed.get(shelf.id) || 0;
          if (used >= limit)
            fail(
              `层「${shelf.name}」已放满（容量 ${limit} 盒），请选择其他层或先移出盒子`,
              "CAPACITY",
            );
          shelfUsed.set(shelf.id, used + 1);
        } else if (ROW_OR_COL.has(mode)) {
          const article = axisName(mode);
          if (typeof p.shelfId !== "string" || !p.shelfId)
            fail("请选择样本盒要放入的层/区");
          const shelf = c.shelves.find((s) => s.id === p.shelfId);
          if (!shelf) fail("目标层不存在，请重新选择", "NOT_FOUND");
          const index = p[mode];
          if (!Number.isInteger(index) || index < 0)
            fail(`请选择样本盒要放入的${article}`);
          if (index >= axisLimit(shelf, mode))
            fail(`目标${article}超出容器容量`, "CAPACITY");
          const limit = axisCapacity(shelf, mode);
          const key = `${shelf.id}:${index}`;
          const used = axisUsed.get(key) || 0;
          if (used >= limit)
            fail(
              `层「${shelf.name}」第 ${index + 1} ${article}已放满（容量 ${limit} 盒），请选择其他${article}或先移出盒子`,
              "CAPACITY",
            );
          axisUsed.set(key, used + 1);
        } else {
          containerUsed++;
          if (containerUsed > totalCapacity)
            fail(
              `容器「${c.name}」容量不足（上限 ${totalCapacity} 盒），请先移出部分盒子或更换容器`,
              "CAPACITY",
            );
        }
        if (b.placement) sources.add(b.placement.containerId);
      }
      const reason = text(d.reason, "安放说明", 200);
      for (const [b, p] of batch) {
        const to =
          mode === "slot"
            ? {
                containerId: c.id,
                shelfId: p.shelfId,
                row: p.row,
                col: p.col,
                stack: p.stack,
              }
            : mode === "shelf"
              ? { containerId: c.id, shelfId: p.shelfId }
              : mode === "row"
                ? { containerId: c.id, shelfId: p.shelfId, row: p.row }
                : mode === "col"
                  ? { containerId: c.id, shelfId: p.shelfId, col: p.col }
                  : { containerId: c.id };
        b.placementHistory ||= [];
        b.placementHistory.push({
          from: b.placement || null,
          to,
          operator: op.operator,
          at: now,
          reason,
        });
        b.placement = { ...to };
        b.placementVersion = (b.placementVersion || 0) + 1;
        updateLocation(b, c, mode);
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
