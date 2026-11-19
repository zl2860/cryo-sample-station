import { openDB } from "idb";
import { useSyncExternalStore } from "react";
import { emptyState, applyOperation } from "../shared/model.mjs";
import {
  upgradeLocalSession,
  readLocalSession,
  appendLocalOperation,
  checkpointLocalSession,
  replaceLocalOperation,
} from "../shared/local-session.mjs";
let db,
  disk,
  serial = Promise.resolve(),
  running = false,
  timer,
  releaseWriter;
let projectedBase, projectedOutbox, syncSoon;
let context = null,
  started = false,
  stopped = false;
export function resumeWorkspace() {
  stopped = false;
  clearInterval(timer);
  timer = setInterval(sync, 4000);
  sync();
}
export async function pauseWorkspace() {
  stopped = true;
  clearInterval(timer);
  clearTimeout(syncSoon);
  syncSoon = null;
  while (running) await new Promise((resolve) => setTimeout(resolve, 50));
  await serial;
}

export function configureWorkspace(value) {
  context = value;
}
export function workspaceContext() {
  return context;
}
const listeners = new Set();
let view = {
  ready: false,
  state: emptyState(),
  outbox: [],
  prefs: {},
  activeId: null,
  status: "connecting",
  error: null,
  ocr: null,
};
const emit = (preparedState) => {
  let state = preparedState || view.state;
  if (
    !preparedState &&
    (projectedBase !== disk.base || projectedOutbox !== disk.outbox)
  ) {
    state = disk.base;
    for (const op of disk.outbox) {
      try {
        state = applyOperation(state, op);
      } catch {
        break;
      }
    }
  }
  projectedBase = disk.base;
  projectedOutbox = disk.outbox;
  view = { ...view, ...disk, state, ready: true };
  listeners.forEach((fn) => fn());
};
const locked = (fn) => {
  const task = serial.then(fn);
  serial = task.catch(() => {});
  return task;
};
const save = async (next = disk, acknowledged = []) => {
  await checkpointLocalSession(db, next, acknowledged);
  disk = next;
  emit();
};
const scheduleSync = () => {
  if (syncSoon) return;
  syncSoon = setTimeout(() => {
    syncSoon = null;
    sync();
  }, 250);
};
export const useStore = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => view,
  );
export async function initialize() {
  if (started) return;
  started = true;
  try {
    if (navigator.locks)
      await new Promise((resolve, reject) => {
        navigator.locks
          .request("cryokeep-writer", { ifAvailable: true }, async (lock) => {
            if (!lock) {
              reject(
                new Error(
                  "另一标签页正在使用冻存助手。请关闭其他页面后重新打开，避免重复录入。",
                ),
              );
              return;
            }
            resolve();
            await new Promise((done) => {
              releaseWriter = done;
            });
          })
          .catch(reject);
      });
    window.addEventListener("pagehide", () => releaseWriter?.());
    window.addEventListener("pageshow", (e) => {
      if (e.persisted) location.reload();
    });
    db = await openDB(
      context
        ? `cryokeep-${context.user.id}-${context.team.id}`
        : "cryokeep-v1",
      2,
      {
        upgrade: upgradeLocalSession,
      },
    );
    disk = await readLocalSession(db, {
      base: emptyState(),
      outbox: [],
      activeId: null,
      prefs: {
        deviceId: crypto.randomUUID(),
        operator: "",
        sound: true,
        auto: true,
        token: "",
      },
    });
    if (context) disk.prefs.operator = context.user.name;
    await save();
    sync();
    clearInterval(timer);
    timer = setInterval(sync, 4000);
    window.addEventListener("online", sync);
  } catch (e) {
    view = {
      ...view,
      error: e.message.includes("另一标签页")
        ? e.message
        : "本机存储不可用，无法安全保存样本。请使用正常浏览模式并允许存储。",
      status: "storage-error",
    };
    listeners.forEach((fn) => fn());
  }
}
export async function acceptServerState(state) {
  return locked(async () => {
    if (!state || state.revision < disk.base.revision) return;
    await save({ ...disk, base: state });
  });
}
export async function setPrefs(patch) {
  return locked(async () => {
    await save({
      ...disk,
      prefs: {
        ...disk.prefs,
        ...patch,
        ...(context ? { operator: context.user.name } : {}),
      },
    });
    scheduleSync();
  });
}
export async function setActive(id) {
  return locked(async () => {
    await save({ ...disk, activeId: id });
  });
}
export async function dispatch(type, data) {
  return locked(async () => {
    if (
      context &&
      (context.team.role === "viewer" ||
        !["trial", "active"].includes(context.team.status) ||
        context.team.expires <= Date.now())
    )
      throw new Error("当前团队或成员仅可查看数据");
    if (view.error && view.status === "conflict")
      throw new Error("请先处理同步冲突，再继续录入");
    if (!disk.prefs.operator?.trim()) throw new Error("请先填写操作人姓名");
    if (
      context &&
      type === "SET_LOCATION" &&
      !["owner", "admin", "manager"].includes(context.team.role)
    )
      throw new Error("请由库存管理员在网站登记位置");
    if (context && type === "SET_LOCATION")
      data = {
        ...data,
        expectedVersion:
          view.state.boxes.find((b) => b.id === data.boxId)?.locationVersion ||
          0,
      };
    const op = {
      id: crypto.randomUUID(),
      deviceId: disk.prefs.deviceId,
      operator: context?.user.name || disk.prefs.operator,
      ...(context
        ? { actorId: context.user.id, manageInventory: type === "SET_LOCATION" }
        : {}),
      at: new Date().toISOString(),
      type,
      data,
    };
    const preparedState = applyOperation(view.state, op);
    try {
      await appendLocalOperation(db, op);
    } catch (e) {
      throw new Error("保存失败，请检查手机剩余空间，当前样本未录入");
    }
    disk = { ...disk, outbox: [...disk.outbox, op] };
    emit(preparedState);
    scheduleSync();
    return op;
  });
}
export async function request(path, options = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 20000);
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) controller.abort();
  try {
    const res = await fetch(path, {
      ...options,
      headers: {
        ...(context
          ? {
              "X-Team-Id": context.team.id,
              "X-User-Id": context.user.id,
              "X-CryoKeep-Client": "web",
            }
          : { Authorization: `Bearer ${disk?.prefs.token || ""}` }),
        ...options.headers,
      },
      signal: controller.signal,
    });
    const data = await res.json().catch(() => {
      throw Object.assign(new Error("服务连接异常，请检查网络后重试"), {
        status: res.ok ? 502 : res.status,
      });
    });
    if (!res.ok) {
      const err = new Error(data.error || "请求失败");
      Object.assign(err, {
        status: res.status,
        code: data.code,
        details: data.details,
      });
      throw err;
    }
    return data;
  } catch (e) {
    // 已带状态码/错误码的响应错误原样抛出，只包装网络层异常（断网、超时）。
    if (e && typeof e === "object" && e.status !== undefined) throw e;
    const aborted =
      timedOut || controller.signal.aborted || e?.name === "AbortError";
    throw Object.assign(
      new Error(
        aborted
          ? "请求超时，请检查网络后重试"
          : "网络连接失败，请检查网络后重试",
      ),
      {
        status: 0,
        code: aborted ? "TIMEOUT" : "NETWORK",
        cause: e,
      },
    );
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", abort);
  }
}
export async function sync() {
  if (!disk || running || view.status === "storage-error" || stopped) return;
  running = true;
  try {
    const health = await request("/api/health");
    view = { ...view, ocr: health.ocr };
    while (disk.outbox.length) {
      const op = disk.outbox[0];
      view = { ...view, status: "syncing", error: null };
      emit();
      const result = await request("/api/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(op),
      });
      await locked(async () => {
        await save(
          {
            ...disk,
            base:
              result.state.revision >= disk.base.revision
                ? result.state
                : disk.base,
            outbox: disk.outbox.filter((p) => p.id !== op.id),
          },
          [op.id],
        );
      });
    }
    const result = await request(`/api/state?revision=${disk.base.revision}`);
    await locked(async () => {
      view = { ...view, status: "online", error: null };
      if (result.state && result.state.revision >= disk.base.revision)
        await save({ ...disk, base: result.state });
      else emit();
    });
  } catch (e) {
    view = {
      ...view,
      status:
        e.status === 401 || e.status === 403
          ? "auth"
          : e.status === 409
            ? "conflict"
            : "offline",
      error: e.status ? e.message : null,
      ocr: e.status ? view.ocr : null,
      conflict: e.status === 409 ? { code: e.code, details: e.details } : null,
    };
    emit();
  } finally {
    running = false;
  }
}
export async function resolveConflict(patch) {
  return locked(async () => {
    if (!disk.outbox.length) return;
    const replacement = {
      ...disk.outbox[0],
      data: { ...disk.outbox[0].data, ...patch },
    };
    await replaceLocalOperation(db, replacement);
    disk = { ...disk, outbox: [replacement, ...disk.outbox.slice(1)] };
    view = { ...view, error: null, status: "connecting" };
    emit();
    scheduleSync();
  });
}
export function backup() {
  return JSON.stringify(
    {
      format: "cryokeep-backup-v1",
      exportedAt: new Date().toISOString(),
      ...disk,
      prefs: { ...disk.prefs, token: undefined },
    },
    null,
    2,
  );
}
