import { applyWarehouseOperation, placementLabel } from "./warehouse.mjs";
export const emptyState = () => ({
  boxes: [],
  samples: [],
  projects: [],
  containers: [],
  revision: 0,
});
export const slotLabel = (index, cols) =>
  `${String.fromCharCode(65 + Math.floor(index / cols))}${(index % cols) + 1}`;
export const codeKey = (code) =>
  String(code ?? "")
    .normalize("NFKC")
    .trim()
    .toLocaleUpperCase("en-US");
export const boxSamples = (state, boxId) =>
  state.samples
    .filter((s) => s.boxId === boxId)
    .sort((a, b) => a.slot - b.slot);
export const nextSlot = (state, box) => {
  const occupied = new Set(boxSamples(state, box.id).map((s) => s.slot));
  for (let i = 0; i < box.rows * box.cols; i++) if (!occupied.has(i)) return i;
  return null;
};
export class DomainError extends Error {
  constructor(message, code = "INVALID", details = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}
const fail = (message, code, details) => {
  throw new DomainError(message, code, details);
};
const text = (value, name, max = 100) => {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    fail(`${name}不能为空，且不能超过 ${max} 字符`);
  return value.trim();
};
const IMAGE_EXTENSIONS = new Set(["jpg", "png", "webp"]);
// Image label: either a server-uploaded {id,ext} pair or a not-yet-synced
// local attachment {localId}; url/width/height are optional. Unknown fields
// are ignored so callers cannot smuggle extra sample state through image.
export const normalizeImage = (image) => {
  if (image === undefined || image === null) return null;
  if (typeof image !== "object" || Array.isArray(image))
    fail("标签图片信息无效");
  const result = {};
  if (image.localId !== undefined && image.localId !== null) {
    if (
      typeof image.localId !== "string" ||
      !image.localId.trim() ||
      image.localId.length > 120
    )
      fail("标签图片标识无效");
    result.localId = image.localId.trim();
  }
  if (image.id !== undefined && image.id !== null) {
    if (
      typeof image.id !== "string" ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(image.id.trim())
    )
      fail("标签图片标识无效");
    result.id = image.id.trim();
  }
  if (image.ext !== undefined && image.ext !== null) {
    const ext = typeof image.ext === "string" ? image.ext.toLowerCase() : "";
    if (!IMAGE_EXTENSIONS.has(ext)) fail("标签图片格式无效");
    result.ext = ext;
  }
  if (!result.localId && (!result.id || !result.ext))
    fail("标签图片信息不完整");
  for (const key of ["width", "height"]) {
    if (image[key] === undefined || image[key] === null) continue;
    if (
      typeof image[key] !== "number" ||
      !Number.isFinite(image[key]) ||
      image[key] <= 0 ||
      image[key] > 100000
    )
      fail("标签图片尺寸无效");
    result[key] = Math.round(image[key]);
  }
  if (typeof image.url === "string" && image.url.length <= 500) {
    if (
      !/^\/api\/attachments\/[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_.-]{1,120}$/.test(
        image.url,
      ) &&
      !/^https?:\/\/[^\s"'<>]{1,480}$/.test(image.url)
    )
      fail("标签图片地址无效");
    result.url = image.url;
  }
  return result;
};
export function applyOperation(input, op) {
  if (!op || typeof op.id !== "string" || !/^[a-zA-Z0-9-]{8,80}$/.test(op.id))
    fail("操作标识无效");
  text(op.deviceId, "设备标识");
  text(op.operator, "操作人", 40);
  const state = structuredClone(input),
    data = op.data ?? {};
  const now =
    op.at && !Number.isNaN(Date.parse(op.at))
      ? op.at
      : new Date().toISOString();
  let box = state.boxes.find((b) => b.id === data.boxId);
  const ownBox = () => {
    if (!box) fail("找不到该盒子", "NOT_FOUND");
    if (box.ownerUserId && box.ownerUserId !== op.actorId)
      fail("这盒由另一位成员负责", "OWNER");
    if (box.ownerDeviceId !== op.deviceId)
      fail("这盒由另一台设备负责，请在原设备继续录入", "OWNER");
  };
  const checkCode = (code, exceptId) => {
    if (code === null) return null;
    text(code, "样本编号", 120);
    const duplicate = state.samples.find(
      (s) =>
        s.id !== exceptId &&
        s.code !== null &&
        codeKey(s.code) === codeKey(code),
    );
    if (duplicate && !String(data.duplicateNote ?? "").trim())
      fail("该编号已存在，请核对是否重复扫描", "DUPLICATE", {
        sample: duplicate,
        box: state.boxes.find((b) => b.id === duplicate.boxId),
      });
    if (data.duplicateNote && String(data.duplicateNote).length > 200)
      fail("重复说明不能超过 200 字符");
    return duplicate?.id ?? null;
  };
  if (applyWarehouseOperation(state, op, now)) {
    state.revision++;
    return state;
  }
  switch (op.type) {
    case "CREATE_BOX": {
      const name = text(data.name, "盒子编号", 60);
      if (state.boxes.some((b) => b.id === data.id))
        fail("盒子标识已存在", "CONFLICT");
      text(data.id, "盒子标识");
      if (state.boxes.some((b) => codeKey(b.name) === codeKey(name)))
        fail("盒子编号已存在，请更换编号", "BOX_NAME");
      if (
        !Number.isInteger(data.rows) ||
        !Number.isInteger(data.cols) ||
        data.rows < 1 ||
        data.cols < 1 ||
        data.rows > 16 ||
        data.cols > 16
      )
        fail("行列数必须为 1–16 的整数");
      if (
        data.projectId &&
        !(state.projects || []).some((p) => p.id === data.projectId)
      )
        fail("项目不存在", "NOT_FOUND");
      state.boxes.push({
        id: data.id,
        name,
        projectId: data.projectId || null,
        projectVersion: 0,
        rows: data.rows,
        cols: data.cols,
        ownerDeviceId: op.deviceId,
        ...(op.actorId ? { ownerUserId: op.actorId } : {}),
        operator: op.operator,
        createdAt: now,
        completedAt: null,
        location: { freezer: "", rack: "", shelf: "" },
      });
      break;
    }
    case "ADD_SAMPLE": {
      ownBox();
      if (box.completedAt) fail("盒子已完成，请新建下一盒", "FULL");
      const slot = nextSlot(state, box);
      if (slot === null) fail("盒子已满", "FULL");
      if (data.slot !== slot)
        fail(
          `格位已改变，应放入 ${slotLabel(slot, box.cols)}。请先核对实物位置`,
          "SLOT",
          { expectedSlot: slot },
        );
      if (
        ![
          "barcode",
          "handwriting",
          "manual",
          "blank",
          "voice",
          "photo",
        ].includes(data.source)
      )
        fail("录入方式无效");
      const image = normalizeImage(data.image);
      if (data.source === "photo" && !image)
        fail("图片标签缺少图片，请重新上传", "IMAGE");
      if (data.code === null && !["blank", "photo"].includes(data.source))
        fail("空标签与编号类型不一致");
      if (data.code !== null && data.source === "blank")
        fail("空标签与编号类型不一致");
      text(data.id, "样本标识");
      if (state.samples.some((s) => s.id === data.id))
        fail("样本标识已存在", "CONFLICT");
      const duplicateOf = checkCode(data.code);
      state.samples.push({
        id: data.id,
        boxId: box.id,
        slot,
        code: data.code === null ? null : data.code.trim(),
        source: data.source,
        ...(image ? { image } : {}),
        operator: op.operator,
        deviceId: op.deviceId,
        createdAt: now,
        updatedAt: now,
        duplicateOf,
        duplicateNote: data.duplicateNote ?? "",
        history: [],
      });
      if (boxSamples(state, box.id).length === box.rows * box.cols)
        box.completedAt = now;
      break;
    }
    case "UNDO_LAST": {
      ownBox();
      const samples = boxSamples(state, box.id),
        last = samples.at(-1);
      if (last?.inventoryHistory?.length)
        fail("已有库存流转记录的样本不能撤销", "CONFLICT");
      if (!last || last.id !== data.sampleId)
        fail("最后一管已经变化，请刷新后核对", "CONFLICT");
      state.samples = state.samples.filter((s) => s.id !== last.id);
      box.completedAt = null;
      break;
    }
    case "EDIT_SAMPLE": {
      ownBox();
      const sample = state.samples.find(
        (s) => s.id === data.sampleId && s.boxId === box.id,
      );
      if (!sample) fail("样本不存在", "NOT_FOUND");
      if (sample.updatedAt !== data.expectedUpdatedAt)
        fail("样本已经被修改，请刷新后核对", "CONFLICT");
      const duplicateOf = checkCode(data.code, sample.id);
      const image = normalizeImage(data.image);
      sample.history.push({
        code: sample.code,
        source: sample.source,
        operator: op.operator,
        at: now,
      });
      sample.code = data.code === null ? null : data.code.trim();
      sample.source = data.code === null ? "blank" : "manual";
      // Image labels survive later code corrections/replacements.
      if (image) sample.image = image;
      sample.updatedAt = now;
      sample.duplicateOf = duplicateOf;
      sample.duplicateNote = data.duplicateNote ?? "";
      break;
    }
    case "SET_LOCATION": {
      if (box?.placement)
        fail("该盒已安放到容器，请在项目仓库中调整位置", "CONFLICT");
      if (op.manageInventory) {
        if (!box) fail("找不到该盒子", "NOT_FOUND");
        if ((box.locationVersion || 0) !== data.expectedVersion)
          fail("位置已被其他成员修改，请刷新后重试", "CONFLICT");
        box.locationVersion = (box.locationVersion || 0) + 1;
      } else ownBox();
      box.location = Object.fromEntries(
        ["freezer", "rack", "shelf"].map((k) => [
          k,
          String(data[k] ?? "")
            .trim()
            .slice(0, 60),
        ]),
      );
      break;
    }
    case "SET_INVENTORY": {
      if (!op.manageInventory) fail("没有库存管理权限", "FORBIDDEN");
      const sample = state.samples.find((s) => s.id === data.sampleId);
      if (!sample) fail("样本不存在", "NOT_FOUND");
      const previous = sample.inventoryStatus || "registered";
      const transitions = {
        registered: ["stored", "destroyed"],
        stored: ["checked_out", "consumed", "destroyed"],
        checked_out: ["stored", "consumed", "destroyed"],
        consumed: [],
        destroyed: [],
      };
      if ((sample.inventoryVersion || 0) !== data.expectedVersion)
        fail("库存已被其他成员修改，请刷新后重试", "CONFLICT");
      if (!transitions[previous]?.includes(data.status))
        fail("不允许此库存状态变更", "CONFLICT");
      const reason = text(data.reason, "操作说明", 200);
      const container = state.boxes.find((b) => b.id === sample.boxId);
      if (data.status === "stored" && !container?.location.freezer)
        fail("请先为样本盒登记冰箱位置");
      sample.inventoryHistory ||= [];
      sample.inventoryHistory.push({
        from: previous,
        to: data.status,
        reason,
        operator: op.operator,
        actorId: op.actorId,
        at: now,
      });
      sample.inventoryStatus = data.status;
      sample.inventoryVersion = (sample.inventoryVersion || 0) + 1;
      break;
    }
    default:
      fail("未知操作");
  }
  state.revision++;
  return state;
}
export function csvText(state, options = {}) {
  const teamId =
    typeof options === "string" ? options : (options?.teamId ?? null);
  const headers = [
    "样本编号",
    "标签状态",
    "盒子编号",
    "格位",
    "行",
    "列",
    "录入方式",
    "操作人",
    "录入时间",
    "冰箱",
    "架",
    "层",
    "样本ID",
    "重复说明",
    "库存状态",
    "项目",
    "容器位置",
    "标签图片",
  ];
  // Relative URL when the team is known, otherwise the url recorded on the
  // sample (server-uploaded images carry it); locally pending images stay empty.
  const imageUrl = (image) => {
    if (!image) return "";
    if (typeof image.url === "string" && image.url) return image.url;
    if (teamId && image.id && image.ext)
      return `/api/attachments/${teamId}/${image.id}.${image.ext}`;
    return "";
  };
  const protect = (v) => {
    const raw = String(v ?? "");
    const safe = /^[=+\-@\t\r\n]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  return (
    "\uFEFF" +
    [
      headers,
      ...state.samples.map((s) => {
        const b = state.boxes.find((b) => b.id === s.boxId);
        return [
          s.code ?? "",
          s.code === null ? "空标签待核对" : "已编号",
          b.name,
          slotLabel(s.slot, b.cols),
          Math.floor(s.slot / b.cols) + 1,
          (s.slot % b.cols) + 1,
          {
            barcode: "条码",
            handwriting: "手写确认",
            manual: "手动",
            voice: "语音确认",
            blank: "空标签",
            photo: "图片",
          }[s.source],
          s.operator,
          s.createdAt,
          b.location.freezer,
          b.location.rack,
          b.location.shelf,
          s.id,
          s.duplicateNote,
          {
            registered: "待入库",
            stored: "在库",
            checked_out: "已领用",
            consumed: "已耗尽",
            destroyed: "已销毁",
          }[s.inventoryStatus || "registered"],
          (state.projects || []).find((p) => p.id === b.projectId)?.name ||
            "未分配项目",
          placementLabel(
            (state.containers || []).find(
              (c) => c.id === b.placement?.containerId,
            ),
            b.placement,
          ),
          imageUrl(s.image),
        ];
      }),
    ]
      .map((row) => row.map(protect).join(","))
      .join("\r\n")
  );
}
