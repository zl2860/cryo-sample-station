import { useEffect, useId, useRef } from "react";

/**
 * Android 硬件/手势返回键守卫。
 *
 * 背景：PWA 里「返回」默认会离开页面甚至退出 App。手机端的弹层、底部 Sheet、
 * 相机预览、导航教程都需要先把返回键交给最上层界面处理；根页面没有浮层时
 * 仍把返回键交还给系统（退出 App）。
 *
 * 实现要点：
 * - 每个打开的守卫向 history 压入一个带标记的条目（URL 不变），按返回键时
 *   浏览器弹出该条目并派发 popstate，守卫据此关闭最上层浮层；
 * - UI 自己关闭浮层时，把压入的条目回退掉（history.back()），避免残留条目
 *   导致「要按两次返回」或来回跳；这次程序触发的 popstate 会被吞掉，不会
 *   误调用第二遍关闭逻辑；
 * - 程序回退延迟到下一个宏任务再做：同一事件里「关掉旧浮层、打开新浮层」时
 *   新浮层直接认领（replaceState）旧条目，既不残留 history，也避开 Chrome
 *   「回退目标按发起时索引计算」导致的错位；
 * - 多层浮层按打开顺序入栈，一次返回只关最上面一层；父层先关闭而子层还在
 *   时，条目留到子层关闭后再回收（见 pruneOrphans），保证 history 最终干净；
 * - 导航教程用「拦截」模式：返回键只重新压入守卫条目，不关闭教程、不退出；
 * - 模块级单例惰性创建，import 时不做任何副作用；纯逻辑 createBackGuard
 *   可以在 Node 里用假 history 单测。
 */

const GUARD_STATE_KEY = "__cryoBackGuard";

function guardEntryState(id) {
  return { [GUARD_STATE_KEY]: id };
}

function guardIdOf(state) {
  if (!state || typeof state !== "object") return undefined;
  const id = state[GUARD_STATE_KEY];
  return typeof id === "string" ? id : undefined;
}

/** 判断 popstate 事件里的 history.state 是否就是期待的那一条。 */
function sameState(actual, expected) {
  if (actual === expected) return true;
  const actualGuard = guardIdOf(actual);
  const expectedGuard = guardIdOf(expected);
  if (actualGuard !== undefined || expectedGuard !== undefined)
    return actualGuard === expectedGuard;
  try {
    return JSON.stringify(actual ?? null) === JSON.stringify(expected ?? null);
  } catch {
    return false;
  }
}

/** 默认同步执行；React 绑定里传入 setTimeout，把 history.back() 推迟一个宏任务。 */
const runNow = (callback) => callback();

/**
 * 返回键守卫的纯逻辑部分。所有 history 操作都走注入的 history 对象，
 * 因此可以在 Node 测试里用假对象完整模拟打开/关闭/返回/嵌套/拦截。
 *
 * @param {{
 *   history?: { pushState: Function, replaceState?: Function, back: Function, state?: any },
 *   schedule?: (callback: () => void) => void,
 * }} [options]
 */
export function createBackGuard({ history, schedule = runNow } = {}) {
  const hist =
    history || (typeof window !== "undefined" ? window.history : undefined);
  const later = typeof schedule === "function" ? schedule : runNow;

  /** 当前打开的守卫：[{ id, onDismiss, block }]，按打开顺序排列。 */
  const guards = [];
  /** 当前在 history 里、尚未回收的守卫条目 id，按压入顺序排列。 */
  const entries = [];
  /** 打开第一个守卫前的 history.state，回退到这里就是「根页面」。 */
  let baseState;
  let baseCaptured = false;
  /** 已经排期、还没执行的条目回退：{ id, target, done }。 */
  const pending = [];
  /** 正在等待程序触发的 popstate：{ id, target }。 */
  let removal = null;
  /** 已经调用 history.back()、还没收到 popstate 的次数。 */
  let inFlight = 0;
  let disposed = false;

  function findGuard(id) {
    for (const guard of guards) if (guard.id === id) return guard;
    return null;
  }
  function topEntry() {
    return entries.length ? entries[entries.length - 1] : undefined;
  }
  function captureBase() {
    if (baseCaptured) return;
    baseCaptured = true;
    baseState = hist ? hist.state : null;
  }
  /** 某个条目被弹出后，浏览器会停在它下面那一条；返回那一条的 state。 */
  function stateBelow(id) {
    const index = entries.indexOf(id);
    if (index <= 0) return baseState;
    return guardEntryState(entries[index - 1]);
  }
  function pushStateOnly(id) {
    if (!hist) return;
    try {
      hist.pushState(guardEntryState(id), "");
    } catch {}
  }
  function replaceStateOnly(id) {
    if (!hist) return;
    try {
      if (typeof hist.replaceState === "function")
        hist.replaceState(guardEntryState(id), "");
    } catch {}
  }

  /**
   * 排期回退一个 history 条目。延迟执行让「同一事件里关闭旧浮层 + 打开新浮层」
   * 有机会由新浮层认领这个条目（见 open），避免 Chrome 按旧索引回退造成的错位。
   */
  function scheduleRemoval(id, target) {
    if (!hist) {
      const index = entries.indexOf(id);
      if (index >= 0) entries.splice(index, 1);
      return;
    }
    const ticket = { id, target, done: false };
    pending.push(ticket);
    later(() => {
      if (disposed || ticket.done) return;
      ticket.done = true;
      const index = pending.indexOf(ticket);
      if (index >= 0) pending.splice(index, 1);
      if (removal) return; // 已有回退在途，条目留给后续 pruneOrphans 回收
      removal = { id: ticket.id, target: ticket.target };
      inFlight += 1;
      try {
        hist.back();
      } catch {
        inFlight = Math.max(0, inFlight - 1);
        removal = null;
      }
    });
  }

  /** 程序触发的一次回退结束后，把已经关闭的父层条目继续回收掉。 */
  function pruneOrphans() {
    if (disposed || !hist || removal) return;
    while (entries.length) {
      const id = topEntry();
      if (findGuard(id)) return;
      scheduleRemoval(id, stateBelow(id));
      return;
    }
  }

  /**
   * 打开守卫。同一 id 重复调用只更新回调，不会重复压条目。
   * 如果最上层条目属于刚关闭、等待回收的浮层，则由这个新浮层直接认领：
   * 既不残留条目，也不触发可能错位的 history.back()。
   * @param {string} id
   * @param {Function} [onDismiss] 返回 false 表示「这次返回不关闭」（例如保存中）
   * @param {{ block?: boolean }} [options] block=true 时拦截返回、不关闭
   */
  function open(id, onDismiss, options = {}) {
    if (disposed) return;
    captureBase();
    const existing = findGuard(id);
    if (existing) {
      existing.onDismiss = onDismiss || null;
      existing.block = !!options.block;
      return;
    }
    const top = topEntry();
    if (hist && top !== undefined && !findGuard(top) && !removal) {
      const index = pending.findIndex((ticket) => ticket.id === top);
      if (index >= 0) {
        const ticket = pending[index];
        ticket.done = true;
        pending.splice(index, 1);
        entries[entries.length - 1] = id;
        replaceStateOnly(id);
        guards.push({ id, onDismiss: onDismiss || null, block: !!options.block });
        return;
      }
    }
    guards.push({ id, onDismiss: onDismiss || null, block: !!options.block });
    if (!hist) return;
    entries.push(id);
    pushStateOnly(id);
  }

  /** UI 主动关闭守卫：把对应的 history 条目回退掉，且不重复触发关闭。 */
  function close(id) {
    if (disposed) return;
    const guardIndex = guards.findIndex((guard) => guard.id === id);
    const entryIndex = entries.indexOf(id);
    if (guardIndex < 0 && entryIndex < 0) return;
    if (guardIndex >= 0) guards.splice(guardIndex, 1);
    if (entryIndex < 0) return; // 条目已经被返回键弹出，无需再回退
    const isTop = entryIndex === entries.length - 1;
    if (isTop && !removal) {
      scheduleRemoval(id, stateBelow(id));
    }
    // 父层在子层还开着时被关闭：条目先留着，等子层弹掉之后由 pruneOrphans 回收。
  }

  /**
   * 处理一次 popstate（由 window 监听器或测试直接调用）。
   * @param {{ state?: any }} [event]
   * @returns {"dismissed"|"blocked"|"removed"|"restored"|"orphan"|"ignored"|"kept"|"closed"}
   */
  function handlePop(event) {
    if (disposed) return "closed";
    const state = event ? event.state : undefined;

    if (removal && inFlight > 0) {
      inFlight -= 1;
      if (sameState(state, removal.target)) {
        // 程序回退成功：弹出的是被关闭界面的条目。
        removal = null;
        entries.pop();
        pruneOrphans();
        return "removed";
      }
      // 竞态：回退途中又压入了新条目，本次回退弹掉的是后面新压入的条目。
      // 把它补回来，正在关闭的条目留给后续 pruneOrphans 回收。
      const top = topEntry();
      if (top !== undefined && top !== removal.id) {
        removal = null;
        pushStateOnly(top);
        pruneOrphans();
        return "restored";
      }
      // 状态仍对不上且没有新条目：按「已回收」处理，避免重复压入。
      removal = null;
      if (top !== undefined) entries.pop();
      pruneOrphans();
      return "removed";
    }

    if (inFlight > 0) {
      // 没有对应守卫的程序回退（理论上不会出现）：只消费计数。
      inFlight -= 1;
      if (entries.length) entries.pop();
      pruneOrphans();
      return "removed";
    }

    // 用户按下硬件/手势返回：浏览器已经把最上层守卫条目弹出。
    if (!entries.length) return "ignored";
    const id = entries.pop();
    const guard = findGuard(id);
    if (!guard) {
      // 该条目对应的界面早已被 UI 关闭，属于待回收的残留：静默消费。
      pruneOrphans();
      return "orphan";
    }
    if (guard.block) {
      // 导航教程：不关闭、不退出，把守卫条目补回去继续拦截。
      entries.push(id);
      pushStateOnly(id);
      return "blocked";
    }
    let keep = false;
    try {
      keep = guard.onDismiss ? guard.onDismiss() === false : false;
    } catch {
      keep = false;
    }
    if (keep) {
      // 界面拒绝这次返回（例如正在保存）：守卫条目补回去，下次返回再试。
      entries.push(id);
      pushStateOnly(id);
      return "kept";
    }
    const index = guards.indexOf(guard);
    if (index >= 0) guards.splice(index, 1);
    pruneOrphans();
    return "dismissed";
  }

  /** 当前打开的守卫层数（= 需要按几次返回才能回到根页面）。 */
  function size() {
    return guards.length;
  }

  /** 释放监听：单例场景下页面卸载时调用；之后所有操作变为空操作。 */
  function dispose() {
    disposed = true;
    for (const ticket of pending) ticket.done = true;
    pending.length = 0;
    guards.length = 0;
    entries.length = 0;
    removal = null;
    inFlight = 0;
  }

  return { open, close, handlePop, size, dispose };
}

// ---------------------------------------------------------------------------
// React 绑定：模块级单例，第一次真正需要时创建并挂 popstate 监听。
// ---------------------------------------------------------------------------
let singleton = null;

/** 把 UI 关闭引发的 history.back() 推迟一个宏任务，让相邻的打开操作可以认领条目。 */
function deferToTask(callback) {
  if (typeof setTimeout === "function") setTimeout(callback, 0);
  else callback();
}

function sharedGuard() {
  if (singleton) return singleton;
  singleton = createBackGuard({ schedule: deferToTask });
  if (typeof window !== "undefined") {
    window.addEventListener("popstate", (event) => {
      try {
        singleton?.handlePop(event);
      } catch {}
    });
  }
  return singleton;
}

/**
 * 打开时接管返回键：返回键先关闭这个浮层，不离开页面；浮层由 UI 关闭时
 * 自动释放 history 条目。
 *
 * @param {boolean} open 浮层是否打开
 * @param {() => (void|false)} onDismiss 返回 false 表示拒绝本次返回（如保存中）
 */
export function useBackDismiss(open, onDismiss) {
  const id = useId();
  const dismissRef = useRef(onDismiss);
  useEffect(() => {
    dismissRef.current = onDismiss;
  }, [onDismiss]);
  useEffect(() => {
    if (!open) return undefined;
    const guard = sharedGuard();
    guard.open(id, () =>
      typeof dismissRef.current === "function"
        ? dismissRef.current()
        : undefined,
    );
    return () => guard.close(id);
  }, [open, id]);
}

/**
 * 打开时拦截返回键：用于导航教程这类「不能误触关闭」的界面。
 * 返回键不会关闭教程，也不会退出应用；教程由 UI 正常关闭后恢复。
 *
 * @param {boolean} open
 */
export function useBackBlock(open) {
  const id = useId();
  useEffect(() => {
    if (!open) return undefined;
    const guard = sharedGuard();
    guard.open(id, null, { block: true });
    return () => guard.close(id);
  }, [open, id]);
}
