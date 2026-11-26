import test from "node:test";
import assert from "node:assert/strict";
import { createBackGuard } from "../src/back-guard.js";

const GUARD_KEY = "__cryoBackGuard";

/**
 * 假 history：模拟浏览器「压条目 → 返回键先出栈再派发 popstate」的行为。
 * 程序自己调用 history.back() 时只排队，由 flushBack() 派发对应的 popstate，
 * 这样能验证「UI 主动关闭时不留残余条目、也不重复关闭」。
 */
function fakeHistory(baseState = null) {
  const states = [baseState];
  const queued = [];
  let guard = null;
  const history = {
    pushes: 0,
    replaces: 0,
    backs: 0,
    get state() {
      return states[states.length - 1];
    },
    get length() {
      return states.length;
    },
    pushState(state) {
      states.push(state);
      history.pushes += 1;
    },
    replaceState(state) {
      states[states.length - 1] = state;
      history.replaces += 1;
    },
    back() {
      history.backs += 1;
      queued.push(true);
    },
  };
  return {
    history,
    states,
    attach(next) {
      guard = next;
      return this;
    },
    /** 用户按硬件/手势返回。 */
    pressBack() {
      if (states.length < 2) return "system";
      states.pop();
      return guard.handlePop({ state: states[states.length - 1] });
    },
    /** 程序 history.back() 之后浏览器派发的 popstate。 */
    flushBack() {
      if (!queued.length) return "none";
      queued.shift();
      if (states.length < 2) return "system";
      states.pop();
      return guard.handlePop({ state: states[states.length - 1] });
    },
    pendingBacks: () => queued.length,
    guardStates: () => states.filter((state) => state?.[GUARD_KEY] !== undefined),
  };
}

function setup(baseState = null) {
  const fake = fakeHistory(baseState);
  const guard = createBackGuard({ history: fake.history });
  fake.attach(guard);
  return { guard, fake };
}

/** 用可控调度器模拟浏览器：history.back() 被推迟到下一个宏任务。 */
function setupDeferred(baseState = null) {
  const fake = fakeHistory(baseState);
  const tasks = [];
  const guard = createBackGuard({
    history: fake.history,
    schedule: (callback) => tasks.push(callback),
  });
  fake.attach(guard);
  return {
    guard,
    fake,
    runTasks() {
      const pending = tasks.splice(0);
      for (const callback of pending) callback();
    },
  };
}

test("打开浮层会压入一个守卫条目，重复打开同一界面不会重复压入", () => {
  const { guard, fake } = setup();
  guard.open("modal-a", () => {});
  assert.equal(guard.size(), 1);
  assert.equal(fake.history.length, 2);
  assert.equal(fake.history.pushes, 1);
  assert.equal(fake.states[1][GUARD_KEY], "modal-a");

  guard.open("modal-a", () => {});
  assert.equal(guard.size(), 1);
  assert.equal(fake.history.pushes, 1);

  guard.open("modal-b", () => {});
  assert.equal(guard.size(), 2);
  assert.equal(fake.history.pushes, 2);
});

test("按返回键关闭最上层浮层，不离开应用、只调用一次关闭回调", () => {
  const { guard, fake } = setup();
  const calls = [];
  guard.open("drawer", () => calls.push("drawer"));

  assert.equal(fake.pressBack(), "dismissed");
  assert.deepEqual(calls, ["drawer"]);
  assert.equal(guard.size(), 0);
  assert.equal(fake.history.length, 1, "返回键消费的就是守卫条目，不残留");

  // 再按返回时已经没有浮层，交给系统（假 history 返回 system 表示退出 App）。
  assert.equal(fake.pressBack(), "system");
  assert.deepEqual(calls, ["drawer"]);
});

test("UI 主动关闭时回收 history 条目，程序触发的 popstate 不再关闭一次", () => {
  const { guard, fake } = setup();
  const calls = [];
  guard.open("sheet", () => calls.push("sheet"));

  guard.close("sheet");
  assert.equal(guard.size(), 0);
  assert.equal(fake.history.backs, 1, "UI 关闭需要回退自己压入的条目");
  assert.equal(fake.flushBack(), "removed");
  assert.deepEqual(calls, [], "程序回退不能误触关闭回调");
  assert.equal(fake.history.length, 1, "history 回到根页面，不留残余条目");
  assert.equal(fake.pendingBacks(), 0);
});

test("嵌套浮层按栈关闭：一次返回只关最上面一层", () => {
  const { guard, fake } = setup();
  const calls = [];
  guard.open("warehouse", () => calls.push("warehouse"));
  guard.open("confirm", () => calls.push("confirm"));

  assert.equal(guard.size(), 2);
  assert.equal(fake.pressBack(), "dismissed");
  assert.deepEqual(calls, ["confirm"]);
  assert.equal(guard.size(), 1);

  assert.equal(fake.pressBack(), "dismissed");
  assert.deepEqual(calls, ["confirm", "warehouse"]);
  assert.equal(guard.size(), 0);
  assert.equal(fake.history.length, 1);
  assert.equal(fake.pressBack(), "system");
});

test("父层先被 UI 关闭时，条目等子层关闭后再回收", () => {
  const { guard, fake } = setup();
  const calls = [];
  guard.open("parent", () => calls.push("parent"));
  guard.open("child", () => calls.push("child"));

  guard.close("parent"); // 父层条目在子层下面，先留着
  assert.equal(guard.size(), 1);
  assert.equal(fake.history.backs, 0, "不能为父层直接回退，否则会弹掉子层");

  guard.close("child");
  assert.equal(fake.history.backs, 1);
  assert.equal(fake.flushBack(), "removed");
  assert.equal(fake.flushBack(), "removed");
  assert.deepEqual(calls, [], "UI 关闭不应触发任何关闭回调");
  assert.equal(fake.history.length, 1, "两层条目都回收干净");
  assert.equal(guard.size(), 0);
});

test("导航教程拦截返回键：不关闭教程、不退出应用，反复返回仍然拦截", () => {
  const { guard, fake } = setup();
  const calls = [];
  guard.open("tour", () => calls.push("tour"), { block: true });

  assert.equal(fake.pressBack(), "blocked");
  assert.equal(fake.pressBack(), "blocked");
  assert.deepEqual(calls, []);
  assert.equal(guard.size(), 1);
  assert.equal(fake.history.length, 2, "拦截后守卫条目被补回");

  guard.close("tour");
  assert.equal(fake.flushBack(), "removed");
  assert.equal(fake.history.length, 1, "教程由 UI 关闭后条目回收");
  assert.equal(guard.size(), 0);
});

test("拦截层之上再打开可关闭弹层：先关弹层，教程继续拦截", () => {
  const { guard, fake } = setup();
  const calls = [];
  guard.open("tour", () => calls.push("tour"), { block: true });
  guard.open("dialog", () => calls.push("dialog"));

  assert.equal(fake.pressBack(), "dismissed");
  assert.deepEqual(calls, ["dialog"]);
  assert.equal(fake.pressBack(), "blocked");
  assert.equal(guard.size(), 1, "教程仍打开");
  assert.deepEqual(calls, ["dialog"]);
});

test("关闭回调返回 false 时保留浮层，守卫条目补回后可再次返回", () => {
  const { guard, fake } = setup();
  let veto = true;
  const calls = [];
  guard.open("saving", () => {
    calls.push("saving");
    return veto ? false : undefined;
  });

  assert.equal(fake.pressBack(), "kept");
  assert.equal(guard.size(), 1);
  assert.equal(fake.history.length, 2);
  assert.deepEqual(calls, ["saving"]);

  veto = false;
  assert.equal(fake.pressBack(), "dismissed");
  assert.equal(guard.size(), 0);
  assert.equal(fake.history.length, 1);
});

test("打开新浮层的同一瞬间关闭旧浮层：不误关新浮层，history 最终干净", () => {
  const { guard, fake } = setup();
  const calls = [];
  guard.open("sample", () => calls.push("sample"));
  guard.close("sample"); // 回退已排队
  guard.open("guide", () => calls.push("guide")); // 新浮层条目压在上面

  // 排队中的回退实际弹掉的是新浮层的条目，守卫需要把它补回来。
  assert.equal(fake.flushBack(), "restored");
  assert.deepEqual(calls, [], "不能因为竞态误关新浮层");
  assert.equal(guard.size(), 1);
  assert.equal(fake.history.length, 3, "新浮层条目被补回");

  guard.close("guide");
  assert.equal(fake.flushBack(), "removed", "先回收 guide 自己");
  assert.equal(fake.flushBack(), "removed", "再回收 sample 的残留条目");
  assert.equal(fake.history.length, 1);
  assert.equal(guard.size(), 0);
  assert.deepEqual(calls, []);
});

test("同一浮层快速关闭又打开：不重复压入、不残留条目", () => {
  const { guard, fake } = setup();
  const calls = [];
  guard.open("panel", () => calls.push("panel"));
  guard.close("panel"); // 回退已排队
  guard.open("panel", () => calls.push("panel")); // 同一浮层立刻重开

  assert.equal(fake.flushBack(), "removed");
  assert.equal(fake.history.length, 2, "只保留一条守卫条目");
  assert.equal(guard.size(), 1);
  assert.deepEqual(calls, [], "程序回退不能误触关闭");

  guard.close("panel");
  assert.equal(fake.flushBack(), "removed");
  assert.equal(fake.history.length, 1);
  assert.equal(guard.size(), 0);
  assert.equal(fake.pressBack(), "system");
});

test("根页面没有浮层时返回键交还系统；空 handlePop 不报错", () => {
  const { guard } = setup();
  assert.equal(guard.handlePop(), "ignored", "没有守卫时什么都不做");
  assert.equal(guard.size(), 0);

  const calls = [];
  guard.open("x", () => calls.push("x"));
  // 用户返回（无 event 参数也要能关掉最上层浮层）。
  assert.equal(guard.handlePop(), "dismissed");
  assert.deepEqual(calls, ["x"]);
  assert.equal(guard.handlePop(), "ignored");
});

test("没有可用的 history 时也能安全降级（Node / 测试环境）", () => {
  const guard = createBackGuard();
  assert.doesNotThrow(() => {
    guard.open("a", () => {});
    guard.open("b", () => {});
    guard.close("a");
    guard.close("b");
    guard.handlePop();
  });
  assert.equal(guard.size(), 0);
});

test("延迟回退期间打开新浮层：新浮层认领旧条目，不产生多余 back/条目", () => {
  const { guard, fake, runTasks } = setupDeferred();
  const calls = [];
  guard.open("panel", () => calls.push("panel"));
  guard.close("panel"); // 回退排期，尚未执行
  assert.equal(fake.history.backs, 0);
  guard.open("guide", () => calls.push("guide")); // 立刻打开新浮层

  assert.equal(fake.history.backs, 0, "认领后不需要回退");
  assert.equal(fake.history.replaces, 1, "旧条目直接改成新浮层的守卫标记");
  assert.equal(fake.history.length, 2, "不多压条目");
  assert.equal(fake.states[1][GUARD_KEY], "guide");
  assert.equal(guard.size(), 1);
  runTasks();
  assert.equal(fake.history.backs, 0, "被认领的回退任务不能再执行");

  guard.close("guide");
  runTasks();
  assert.equal(fake.history.backs, 1);
  assert.equal(fake.flushBack(), "removed");
  assert.equal(fake.history.length, 1);
  assert.equal(guard.size(), 0);
  assert.deepEqual(calls, []);
});

test("父层残留条目之后打开的新浮层可认领，嵌套回收后 history 干净", () => {
  const { guard, fake, runTasks } = setupDeferred();
  const calls = [];
  guard.open("parent", () => calls.push("parent"));
  guard.open("child", () => calls.push("child"));
  guard.close("parent"); // 父层条目先留着
  guard.close("child"); // 子层回退排期
  guard.open("next", () => calls.push("next")); // 认领子层条目
  assert.equal(fake.history.backs, 0);
  assert.equal(fake.history.length, 3);
  assert.equal(fake.states[2][GUARD_KEY], "next");
  assert.equal(guard.size(), 1);
  runTasks();
  assert.equal(fake.history.backs, 0);

  guard.close("next");
  runTasks();
  assert.equal(fake.flushBack(), "removed", "先回收 next 自己");
  runTasks();
  assert.equal(fake.flushBack(), "removed", "再回收 parent 残留条目");
  assert.equal(fake.history.length, 1);
  assert.equal(guard.size(), 0);
  assert.deepEqual(calls, []);
});

test("关闭不存在的守卫是空操作，不影响其它浮层", () => {
  const { guard, fake } = setup();
  guard.open("a", () => {});
  guard.close("missing");
  assert.equal(guard.size(), 1);
  assert.equal(fake.history.backs, 0);
  guard.close("a");
  assert.equal(fake.flushBack(), "removed");
  assert.equal(fake.history.length, 1);
});
