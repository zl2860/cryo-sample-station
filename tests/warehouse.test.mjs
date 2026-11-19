import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { applyOperation, emptyState, csvText } from "../shared/model.mjs";
import {
  capacity,
  containerSlots,
  locationModeOf,
  locationPrecision,
  packingPlan,
  placementLabel,
  positionKey,
} from "../shared/warehouse.mjs";
import { createPlatform } from "../server/platform.mjs";
const op = (type, data, extra = {}) => ({
  id: randomUUID(),
  type,
  data,
  deviceId: "device",
  operator: "管理员",
  actorId: "admin",
  manageWarehouse: true,
  warehouseAdmin: true,
  ...extra,
});
const shelves = [
  { id: "l1", name: "底层", rows: 2, cols: 2, stacks: 2 },
  { id: "l2", name: "顶层", rows: 1, cols: 3, stacks: 1 },
];
function initial() {
  let state = emptyState();
  const run = (type, data) => (state = applyOperation(state, op(type, data)));
  run("CREATE_PROJECT", {
    id: "p",
    name: "P",
    managerIds: ["project-manager"],
  });
  run("CREATE_PROJECT", { id: "other", name: "Other" });
  for (let i = 1; i <= 4; i++)
    run("CREATE_BOX", { id: `b${i}`, name: `B${i}`, rows: 1, cols: 2 });
  run("ASSIGN_BOXES_PROJECT", {
    projectId: "p",
    boxes: state.boxes.map((b) => ({ boxId: b.id, expectedVersion: 0 })),
  });
  run("CREATE_CONTAINER", { id: "c", projectId: "p", name: "冰箱一", shelves });
  return state;
}
const pack = (state, ids, extra = {}) => {
  const c = state.containers.find((c) => c.id === "c");
  return op("PACK_BOXES", {
    containerId: c.id,
    expectedVersion: c.version,
    placements: packingPlan(c, state.boxes, ids),
    reason: "核对安放",
    ...extra,
  });
};
test("mixed shelf dimensions and both packing orders produce exact, unique box coordinates", () => {
  const state = initial(),
    c = state.containers[0];
  assert.equal(capacity(c), 11);
  const slots = containerSlots(c);
  assert.equal(new Set(slots.map(positionKey)).size, 11);
  assert.deepEqual(slots[4], { shelfId: "l1", row: 0, col: 0, stack: 1 });
  assert.deepEqual(containerSlots(c, "stack")[1], {
    shelfId: "l1",
    row: 0,
    col: 0,
    stack: 1,
  });
  assert.equal(slots[8].shelfId, "l2");
  const moved = applyOperation(state, pack(state, ["b3", "b1"]));
  assert.equal(moved.boxes[2].placement.col, 0);
  assert.equal(moved.boxes[0].placement.col, 1);
  assert.equal(moved.boxes[0].location.freezer, "冰箱一");
  assert.equal(moved.boxes[0].location.shelf, "行1 / 列2 / 叠1");
  const next = packingPlan(moved.containers[0], moved.boxes, ["b2"]);
  assert.equal(next[0].row, 1);
  assert.throws(
    () =>
      packingPlan(
        c,
        state.boxes,
        ["b1", "b2"],
        "row",
        positionKey(slots.at(-1)),
      ),
    /仅剩 1/,
  );
});
test("bulk packing rejects collisions, cross-project boxes, stale versions and over-capacity atomically", () => {
  const state = initial();
  const proposed = pack(state, ["b1", "b2"]);
  proposed.data.placements[1] = {
    ...proposed.data.placements[1],
    ...proposed.data.placements[0],
    boxId: "b2",
  };
  assert.throws(() => applyOperation(state, proposed), /已被占用/);
  assert.ok(state.boxes.every((b) => !b.placement));
  const committed = applyOperation(state, pack(state, ["b1"]));
  assert.throws(() => applyOperation(committed, pack(state, ["b2"])), /已更新/);
  const overflow = pack(state, ["b1"]);
  overflow.data.placements[0].stack = 7;
  assert.throws(() => applyOperation(state, overflow), /超出/);
  const other = applyOperation(
    state,
    op("ASSIGN_BOXES_PROJECT", {
      projectId: "other",
      boxes: [{ boxId: "b1", expectedVersion: 1 }],
    }),
  );
  assert.throws(() => applyOperation(other, pack(other, ["b1"])), /同一项目/);
  const bad = pack(committed, ["b2"]);
  bad.data.placements[0] = {
    ...committed.boxes[0].placement,
    boxId: "b2",
    expectedBoxVersion: 0,
  };
  assert.throws(() => applyOperation(committed, bad), /已被占用/);
});
test("occupied shelves cannot shrink/disappear; rename updates location; move and removal keep history", () => {
  let state = initial();
  state = applyOperation(
    state,
    pack(state, ["b1"], {
      placements: [
        {
          boxId: "b1",
          shelfId: "l1",
          row: 1,
          col: 1,
          stack: 1,
          expectedBoxVersion: 0,
        },
      ],
    }),
  );
  const edit = op("UPDATE_CONTAINER", {
    containerId: "c",
    expectedVersion: 1,
    name: "F-new",
    shelves: [{ ...shelves[0], rows: 1 }, shelves[1]],
  });
  assert.throws(() => applyOperation(state, edit), /先移出/);
  assert.throws(
    () =>
      applyOperation(
        state,
        op("ARCHIVE_CONTAINER", { containerId: "c", expectedVersion: 1 }),
      ),
    /移出全部/,
  );
  assert.throws(
    () =>
      applyOperation(
        state,
        op("ASSIGN_BOXES_PROJECT", {
          projectId: "other",
          boxes: [{ boxId: "b1", expectedVersion: 1 }],
        }),
      ),
    /先移出容器/,
  );
  assert.throws(
    () =>
      applyOperation(
        state,
        op(
          "SET_LOCATION",
          { boxId: "b1", expectedVersion: 1, freezer: "Fake" },
          { manageInventory: true },
        ),
      ),
    /项目仓库/,
  );
  state = applyOperation(
    state,
    op("UPDATE_CONTAINER", {
      containerId: "c",
      expectedVersion: 1,
      name: "F-new",
      shelves,
    }),
  );
  assert.equal(state.boxes[0].location.freezer, "F-new");
  state = applyOperation(
    state,
    op("CREATE_CONTAINER", {
      id: "c2",
      projectId: "p",
      name: "冰箱二",
      shelves,
    }),
  );
  const move = op("PACK_BOXES", {
    containerId: "c2",
    expectedVersion: 0,
    reason: "转移",
    placements: [
      {
        boxId: "b1",
        shelfId: "l2",
        row: 0,
        col: 0,
        stack: 0,
        expectedBoxVersion: 1,
      },
    ],
  });
  state = applyOperation(state, move);
  assert.equal(state.containers[0].version, 3);
  assert.equal(state.containers[1].version, 1);
  assert.equal(state.boxes[0].placementHistory.length, 2);
  state = applyOperation(
    state,
    op("UNPACK_BOXES", {
      containerId: "c2",
      expectedVersion: 1,
      boxes: [{ boxId: "b1", expectedBoxVersion: 2 }],
      reason: "移出核对",
    }),
  );
  assert.equal(state.boxes[0].placement, null);
  assert.equal(state.boxes[0].placementHistory.length, 3);
  assert.equal(state.boxes[0].projectId, "p");
  state = applyOperation(
    state,
    op("ARCHIVE_CONTAINER", { containerId: "c2", expectedVersion: 2 }),
  );
  assert.ok(state.containers[1].archivedAt);
});
test("dimensions are bounded and legacy snapshots gain projects without modifying existing samples", () => {
  const old = {
    boxes: [
      {
        id: "old",
        name: "old",
        location: { freezer: "F", rack: "R", shelf: "1" },
      },
    ],
    samples: [{ id: "s", boxId: "old", code: "0001" }],
    revision: 2,
  };
  const state = applyOperation(
    old,
    op("CREATE_PROJECT", { id: "p", name: "项目" }),
  );
  assert.deepEqual(state.samples, old.samples);
  assert.deepEqual(state.boxes, old.boxes);
  for (const malformed of [
    [],
    [{ ...shelves[0], rows: 0 }],
    [{ ...shelves[0], stacks: 11 }],
    Array.from({ length: 20 }, (_, i) => ({
      ...shelves[0],
      id: String(i),
      rows: 16,
      cols: 16,
      stacks: 10,
    })),
  ])
    assert.throws(() =>
      applyOperation(
        state,
        op("CREATE_CONTAINER", {
          id: "bad",
          projectId: "p",
          name: "bad",
          shelves: malformed,
        }),
      ),
    );
  const next = initial();
  const added = applyOperation(
    next,
    op("ADD_SAMPLE", {
      boxId: "b1",
      id: "tube",
      slot: 0,
      code: "0001",
      source: "manual",
    }),
  );
  assert.match(csvText(added), /"项目","容器位置"/);
  assert.match(csvText(added), /"P","未安放"/);
});
test("project-manager permissions are scoped and cannot be forged; warehouse operations replay and survive restart", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "cryokeep-warehouse-"));
  let platform = createPlatform(directory);
  try {
    const owner = platform.register({
        name: "Owner",
        email: "owner@test.example",
        password: "long-test-password",
      }),
      manager = platform.register({
        name: "Manager",
        email: "manager@test.example",
        password: "long-test-password",
      }),
      reader = platform.register({
        name: "Reader",
        email: "reader@test.example",
        password: "long-test-password",
      });
    const team = platform.createTeam(owner, { name: "Team" });
    for (const [user, role] of [
      [manager, "recorder"],
      [reader, "viewer"],
    ])
      platform.join(user, {
        invitation: platform.invite(owner, team.id, { email: user.email, role })
          .invitation,
      });
    const run = (user, type, data, extra = {}) =>
      platform.operations(user, team.id, op(type, data, extra));
    run(owner, "CREATE_PROJECT", {
      id: "p",
      name: "P",
      managerIds: [manager.id],
    });
    run(owner, "CREATE_PROJECT", { id: "other", name: "Other" });
    assert.throws(
      () =>
        run(owner, "UPDATE_PROJECT", {
          projectId: "p",
          expectedVersion: 0,
          name: "P",
          managerIds: [reader.id],
        }),
      /非只读成员/,
    );
    assert.throws(
      () =>
        run(
          manager,
          "CREATE_PROJECT",
          { id: "bad", name: "Bad" },
          { warehouseAdmin: true },
        ),
      /仅团队/,
    );
    run(manager, "CREATE_CONTAINER", {
      id: "c",
      name: "C",
      projectId: "p",
      shelves,
    });
    assert.throws(
      () =>
        run(
          manager,
          "CREATE_CONTAINER",
          { id: "bad", name: "Bad", projectId: "other", shelves },
          { warehouseAdmin: true },
        ),
      /仅该项目/,
    );
    assert.throws(
      () =>
        run(reader, "CREATE_CONTAINER", {
          id: "bad",
          name: "Bad",
          projectId: "p",
          shelves,
        }),
      /只读/,
    );
    run(manager, "CREATE_BOX", {
      id: "b",
      name: "B",
      rows: 1,
      cols: 1,
      projectId: "p",
    });
    const packed = op("PACK_BOXES", {
      containerId: "c",
      expectedVersion: 0,
      placements: [
        {
          boxId: "b",
          shelfId: "l1",
          row: 0,
          col: 0,
          stack: 0,
          expectedBoxVersion: 0,
        },
      ],
      reason: "放入",
    });
    assert.equal(platform.operations(manager, team.id, packed).replayed, false);
    assert.equal(platform.operations(manager, team.id, packed).replayed, true);
    const otherTeam = platform.createTeam(manager, { name: "Another Team" });
    assert.throws(
      () => platform.operations(manager, otherTeam.id, packed),
      /不存在/,
    );
    platform.close();
    platform = createPlatform(directory);
    const saved = platform.teamDB(team.id).read();
    assert.equal(saved.boxes[0].placement.containerId, "c");
    assert.equal(saved.boxes[0].placementHistory.length, 1);
    assert.equal(
      platform
        .audit(owner, team.id)
        .operations.filter((op) => op.type === "PACK_BOXES").length,
      1,
    );
    platform.updateMember(owner, team.id, {
      userId: manager.id,
      role: "viewer",
    });
    assert.throws(
      () =>
        run(manager, "UNPACK_BOXES", {
          containerId: "c",
          expectedVersion: 1,
          boxes: [{ boxId: "b", expectedBoxVersion: 1 }],
          reason: "test",
        }),
      /只读/,
    );
  } finally {
    platform.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

// ---- 库位精度（locationMode）：slot / shelf / container ----
function modeFixture(mode, boxCount = 4) {
  let state = emptyState();
  const run = (type, data) => (state = applyOperation(state, op(type, data)));
  run("CREATE_PROJECT", { id: "p", name: "P", locationMode: mode });
  run("CREATE_PROJECT", { id: "other", name: "Other" });
  for (let i = 1; i <= boxCount; i++)
    run("CREATE_BOX", { id: `b${i}`, name: `B${i}`, rows: 1, cols: 2 });
  run("ASSIGN_BOXES_PROJECT", {
    projectId: "p",
    boxes: state.boxes.map((b) => ({ boxId: b.id, expectedVersion: 0 })),
  });
  run("CREATE_CONTAINER", { id: "c", projectId: "p", name: "冰箱一", shelves });
  return state;
}
const boxIds = (count, from = 1) =>
  Array.from({ length: count }, (_, i) => `b${from + i}`);
const projectOf = (state, id = "p") => state.projects.find((p) => p.id === id);
const containerOf = (state, id = "c") =>
  state.containers.find((c) => c.id === id);
const boxOf = (state, id) => state.boxes.find((b) => b.id === id);
function packOp(state, selected, options = {}) {
  const { containerId = "c", order = "row", startKey = "", mode } = options;
  const c = containerOf(state, containerId);
  const containerMode = mode ?? locationModeOf(projectOf(state, c.projectId));
  return op("PACK_BOXES", {
    containerId: c.id,
    expectedVersion: c.version,
    placements: packingPlan(
      c,
      state.boxes,
      selected,
      order,
      startKey,
      containerMode,
    ),
    reason: "核对安放",
  });
}
test("three location modes are created and updated; legacy projects default to slot and omitted updates preserve the mode", () => {
  let state = emptyState();
  const run = (data) =>
    (state = applyOperation(state, op("CREATE_PROJECT", data)));
  run({ id: "legacy", name: "历史项目" });
  run({ id: "s1", name: "格位项目", locationMode: "slot" });
  run({ id: "s2", name: "层项目", locationMode: "shelf" });
  run({ id: "s3", name: "容器项目", locationMode: "container" });
  assert.equal(projectOf(state, "legacy").locationMode, "slot");
  assert.equal(projectOf(state, "s1").locationMode, "slot");
  assert.equal(projectOf(state, "s2").locationMode, "shelf");
  assert.equal(projectOf(state, "s3").locationMode, "container");
  assert.equal(locationPrecision("slot"), 2);
  assert.equal(locationPrecision("shelf"), 1);
  assert.equal(locationPrecision("container"), 0);
  assert.equal(locationPrecision("fridge"), 2);
  assert.equal(locationPrecision(undefined), 2);
  assert.equal(locationModeOf(undefined), "slot");
  assert.equal(locationModeOf({}), "slot");
  assert.throws(
    () =>
      applyOperation(
        state,
        op("CREATE_PROJECT", {
          id: "bad",
          name: "坏项目",
          locationMode: "fridge",
        }),
      ),
    (e) => e.code === "INVALID" && /库位精度只能是/.test(e.message),
  );
  // 现有界面保存项目时不传 locationMode：必须保留原精度，不能悄悄退回 slot。
  state = applyOperation(
    state,
    op("UPDATE_PROJECT", {
      projectId: "s2",
      expectedVersion: 0,
      name: "层项目改名",
      managerIds: [],
    }),
  );
  assert.equal(projectOf(state, "s2").locationMode, "shelf");
  assert.equal(projectOf(state, "s2").version, 1);
  assert.throws(
    () =>
      applyOperation(
        state,
        op("UPDATE_PROJECT", {
          projectId: "s2",
          expectedVersion: 1,
          name: "层项目改名",
          managerIds: [],
          locationMode: "格子",
        }),
      ),
    /库位精度只能是/,
  );
  // 没有安放盒子时，三种精度之间可以自由修改。
  state = applyOperation(
    state,
    op("UPDATE_PROJECT", {
      projectId: "s2",
      expectedVersion: 1,
      name: "层项目改名",
      managerIds: [],
      locationMode: "slot",
    }),
  );
  assert.equal(projectOf(state, "s2").locationMode, "slot");
  state = applyOperation(
    state,
    op("UPDATE_PROJECT", {
      projectId: "s3",
      expectedVersion: 0,
      name: "容器项目",
      managerIds: [],
      locationMode: "shelf",
    }),
  );
  assert.equal(projectOf(state, "s3").locationMode, "shelf");
});
test("legacy projects without locationMode keep the slot behaviour and labels", () => {
  let state = initial();
  delete projectOf(state, "p").locationMode;
  assert.equal(locationModeOf(projectOf(state, "p")), "slot");
  const plan = packingPlan(
    containerOf(state),
    state.boxes,
    ["b1", "b2"],
    "row",
    "",
    locationModeOf(projectOf(state, "p")),
  );
  assert.deepEqual(plan[0], {
    boxId: "b1",
    shelfId: "l1",
    row: 0,
    col: 0,
    stack: 0,
    expectedBoxVersion: 0,
  });
  state = applyOperation(state, packOp(state, ["b1"]));
  assert.deepEqual(boxOf(state, "b1").placement, {
    containerId: "c",
    shelfId: "l1",
    row: 0,
    col: 0,
    stack: 0,
  });
  assert.equal(
    placementLabel(containerOf(state), boxOf(state, "b1").placement),
    "冰箱一 / 底层 / 行 1 · 列 1 · 叠 1",
  );
  // 历史项目保存设置（不传精度）→ 仍是 slot，且不会把已有安放误判为精度升级。
  state = applyOperation(
    state,
    op("UPDATE_PROJECT", {
      projectId: "p",
      expectedVersion: 0,
      name: "P",
      managerIds: ["project-manager"],
    }),
  );
  assert.equal(locationModeOf(projectOf(state, "p")), "slot");
  state = applyOperation(
    state,
    op("UPDATE_PROJECT", {
      projectId: "p",
      expectedVersion: 1,
      name: "P",
      managerIds: ["project-manager"],
      locationMode: "slot",
    }),
  );
  assert.equal(projectOf(state, "p").locationMode, "slot");
  assert.equal(boxOf(state, "b1").placement.row, 0);
});
test("raising location precision is rejected while boxes are placed; lowering keeps placements and history", () => {
  // 提高精度 container→shelf→slot：已有安放盒子时拒绝并给出可操作提示。
  let low = modeFixture("container");
  low = applyOperation(low, packOp(low, ["b1"]));
  for (const mode of ["shelf", "slot"])
    assert.throws(
      () =>
        applyOperation(
          low,
          op("UPDATE_PROJECT", {
            projectId: "p",
            expectedVersion: 0,
            name: "P",
            managerIds: [],
            locationMode: mode,
          }),
        ),
      (e) =>
        e.code === "CONFLICT" &&
        /请先移出已安放的盒子，再提高库位精度/.test(e.message),
    );
  assert.equal(projectOf(low, "p").locationMode, "container");
  assert.equal(boxOf(low, "b1").placementHistory.length, 1);
  // 降低精度 slot→shelf→container：允许，安放数据与历史保留，展示 location 切换。
  let state = modeFixture("slot");
  state = applyOperation(state, packOp(state, ["b1", "b2"]));
  const placementBefore = structuredClone(boxOf(state, "b1").placement);
  state = applyOperation(
    state,
    op("UPDATE_PROJECT", {
      projectId: "p",
      expectedVersion: 0,
      name: "P",
      managerIds: [],
      locationMode: "shelf",
    }),
  );
  assert.equal(projectOf(state, "p").locationMode, "shelf");
  assert.deepEqual(boxOf(state, "b1").placement, placementBefore);
  assert.equal(boxOf(state, "b1").placementHistory.length, 1);
  assert.deepEqual(boxOf(state, "b1").location, {
    freezer: "冰箱一",
    rack: "底层",
    shelf: "",
  });
  // 继续降级到按冰箱：坐标字段保留，展示只到容器。
  state = applyOperation(
    state,
    op("UPDATE_PROJECT", {
      projectId: "p",
      expectedVersion: 1,
      name: "P",
      managerIds: [],
      locationMode: "container",
    }),
  );
  assert.equal(boxOf(state, "b1").placement.row, 0);
  assert.deepEqual(boxOf(state, "b1").location, {
    freezer: "冰箱一",
    rack: "",
    shelf: "",
  });
  for (const mode of ["shelf", "slot"])
    assert.throws(
      () =>
        applyOperation(
          state,
          op("UPDATE_PROJECT", {
            projectId: "p",
            expectedVersion: 2,
            name: "P",
            managerIds: [],
            locationMode: mode,
          }),
        ),
      /提高库位精度/,
    );
  // 没有安放盒子时可逐级提高精度。
  let empty = modeFixture("container");
  for (const [index, mode] of ["shelf", "slot"].entries()) {
    empty = applyOperation(
      empty,
      op("UPDATE_PROJECT", {
        projectId: "p",
        expectedVersion: index,
        name: "P",
        managerIds: [],
        locationMode: mode,
      }),
    );
    assert.equal(projectOf(empty, "p").locationMode, mode);
  }
});
test("shelf mode fills layers by capacity and labels placement as container / layer", () => {
  let state = modeFixture("shelf", 10);
  const c = containerOf(state);
  const ten = boxIds(10);
  const plan = packingPlan(c, state.boxes, ten, "row", "", "shelf");
  assert.equal(plan.length, 10);
  assert.deepEqual(Object.keys(plan[0]).sort(), [
    "boxId",
    "expectedBoxVersion",
    "shelfId",
  ]);
  assert.deepEqual(
    plan.slice(0, 8).map((p) => p.shelfId),
    Array(8).fill("l1"),
  );
  assert.deepEqual(
    plan.slice(8).map((p) => p.shelfId),
    ["l2", "l2"],
  );
  assert.deepEqual(
    packingPlan(c, state.boxes, ["b9", "b10"], "row", "l2", "shelf").map(
      (p) => p.shelfId,
    ),
    ["l2", "l2"],
  );
  assert.throws(
    () => packingPlan(c, state.boxes, boxIds(4), "row", "l2", "shelf"),
    (e) => e.code === "CAPACITY" && /仅剩 3 个空位/.test(e.message),
  );
  assert.throws(
    () => packingPlan(c, state.boxes, ["b1"], "row", "no-such-shelf", "shelf"),
    /起始层不存在/,
  );
  state = applyOperation(state, packOp(state, boxIds(4)));
  assert.deepEqual(boxOf(state, "b1").placement, {
    containerId: "c",
    shelfId: "l1",
  });
  assert.deepEqual(boxOf(state, "b1").location, {
    freezer: "冰箱一",
    rack: "底层",
    shelf: "",
  });
  assert.equal(
    placementLabel(containerOf(state), boxOf(state, "b1").placement),
    "冰箱一 / 底层",
  );
  // 底层 8/8 后即使容器还有总容量也拒绝再放入底层。
  state = applyOperation(state, packOp(state, boxIds(4, 5)));
  assert.equal(
    state.boxes.filter((b) => b.placement?.shelfId === "l1").length,
    8,
  );
  const overflowShelf = op("PACK_BOXES", {
    containerId: "c",
    expectedVersion: containerOf(state).version,
    placements: [{ boxId: "b9", shelfId: "l1", expectedBoxVersion: 0 }],
    reason: "核对安放",
  });
  assert.throws(
    () => applyOperation(state, overflowShelf),
    (e) => e.code === "CAPACITY" && /已放满/.test(e.message),
  );
  state = applyOperation(
    state,
    packOp(state, ["b9", "b10"], { startKey: "l2" }),
  );
  assert.deepEqual(
    state.boxes.filter((b) => b.placement?.shelfId === "l2").map((b) => b.id),
    ["b9", "b10"],
  );
});
test("container mode records only the container and enforces total capacity", () => {
  let state = modeFixture("container", 12);
  const c = containerOf(state);
  const plan = packingPlan(
    c,
    state.boxes,
    ["b1", "b2", "b3"],
    "row",
    "",
    "container",
  );
  assert.deepEqual(plan, [
    { boxId: "b1", expectedBoxVersion: 0 },
    { boxId: "b2", expectedBoxVersion: 0 },
    { boxId: "b3", expectedBoxVersion: 0 },
  ]);
  state = applyOperation(state, packOp(state, ["b1", "b2", "b3"]));
  assert.deepEqual(boxOf(state, "b1").placement, { containerId: "c" });
  assert.deepEqual(boxOf(state, "b1").location, {
    freezer: "冰箱一",
    rack: "",
    shelf: "",
  });
  assert.equal(
    placementLabel(containerOf(state), boxOf(state, "b1").placement),
    "冰箱一",
  );
  assert.deepEqual(
    packingPlan(
      containerOf(state),
      state.boxes,
      boxIds(8, 4),
      "row",
      "",
      "container",
    ).map((p) => p.boxId),
    boxIds(8, 4),
  );
  state = applyOperation(state, packOp(state, boxIds(8, 4)));
  assert.equal(state.boxes.filter((b) => b.placement).length, 11);
  assert.throws(
    () =>
      packingPlan(
        containerOf(state),
        state.boxes,
        ["b12"],
        "row",
        "",
        "container",
      ),
    (e) => e.code === "CAPACITY" && /仅剩 0 个/.test(e.message),
  );
  const versionBefore = containerOf(state).version;
  const over = op("PACK_BOXES", {
    containerId: "c",
    expectedVersion: versionBefore,
    placements: [{ boxId: "b12", expectedBoxVersion: 0 }],
    reason: "核对安放",
  });
  assert.throws(
    () => applyOperation(state, over),
    (e) => e.code === "CAPACITY" && /容量不足/.test(e.message),
  );
  assert.equal(containerOf(state).version, versionBefore);
  assert.equal(boxOf(state, "b12").placement, undefined);
  // 已经在本容器里的盒子重新安放不重复占容量。
  state = applyOperation(state, packOp(state, ["b1"]));
  assert.equal(boxOf(state, "b1").placementVersion, 2);
  assert.equal(containerOf(state).version, versionBefore + 1);
});
test("PACK_BOXES validates layer, project and versions per mode and rejects the whole batch", () => {
  let state = modeFixture("shelf");
  const missingShelf = op("PACK_BOXES", {
    containerId: "c",
    expectedVersion: 0,
    placements: [{ boxId: "b1", expectedBoxVersion: 0 }],
    reason: "核对安放",
  });
  assert.throws(
    () => applyOperation(state, missingShelf),
    /请选择样本盒要放入的层/,
  );
  const unknownShelf = op("PACK_BOXES", {
    containerId: "c",
    expectedVersion: 0,
    placements: [{ boxId: "b1", shelfId: "nope", expectedBoxVersion: 0 }],
    reason: "核对安放",
  });
  assert.throws(() => applyOperation(state, unknownShelf), /目标层不存在/);
  const mixed = op("PACK_BOXES", {
    containerId: "c",
    expectedVersion: 0,
    placements: [
      { boxId: "b1", shelfId: "l1", expectedBoxVersion: 0 },
      { boxId: "b2", shelfId: "nope", expectedBoxVersion: 0 },
    ],
    reason: "核对安放",
  });
  assert.throws(() => applyOperation(state, mixed), /目标层不存在/);
  assert.ok(state.boxes.every((b) => !b.placement));
  assert.equal(containerOf(state).version, 0);
  state = applyOperation(state, packOp(state, ["b1"]));
  const stale = packOp(state, ["b1"]);
  stale.data.placements[0].expectedBoxVersion = 0;
  assert.throws(
    () => applyOperation(state, stale),
    (e) => e.code === "CONFLICT" && /已更新/.test(e.message),
  );
  state = applyOperation(
    state,
    op("ASSIGN_BOXES_PROJECT", {
      projectId: "other",
      boxes: [{ boxId: "b2", expectedVersion: 1 }],
    }),
  );
  assert.throws(() => applyOperation(state, packOp(state, ["b2"])), /同一项目/);
  assert.equal(boxOf(state, "b2").placement, undefined);
});
test("UPDATE_CONTAINER checks existing boxes by location mode and refreshes labels", () => {
  // slot：沿用 fits 校验，错误文案保持“先移出”。
  let slotState = initial();
  slotState = applyOperation(
    slotState,
    op("PACK_BOXES", {
      containerId: "c",
      expectedVersion: 0,
      placements: [
        {
          boxId: "b1",
          shelfId: "l1",
          row: 1,
          col: 1,
          stack: 1,
          expectedBoxVersion: 0,
        },
      ],
      reason: "核对安放",
    }),
  );
  assert.throws(
    () =>
      applyOperation(
        slotState,
        op("UPDATE_CONTAINER", {
          containerId: "c",
          expectedVersion: 1,
          name: "冰箱一",
          shelves: [{ ...shelves[0], rows: 1 }, shelves[1]],
        }),
      ),
    /先移出/,
  );
  // shelf：层容量与层存在性。
  let state = modeFixture("shelf", 8);
  state = applyOperation(state, packOp(state, boxIds(8)));
  assert.throws(
    () =>
      applyOperation(
        state,
        op("UPDATE_CONTAINER", {
          containerId: "c",
          expectedVersion: 1,
          name: "冰箱一",
          shelves: [{ ...shelves[0], rows: 1 }, shelves[1]],
        }),
      ),
    (e) => e.code === "CONFLICT" && /请先移出这些盒子/.test(e.message),
  );
  assert.throws(
    () =>
      applyOperation(
        state,
        op("UPDATE_CONTAINER", {
          containerId: "c",
          expectedVersion: 1,
          name: "冰箱一",
          shelves: [shelves[1]],
        }),
      ),
    /所在的层.*请先移出/,
  );
  state = applyOperation(
    state,
    op("UPDATE_CONTAINER", {
      containerId: "c",
      expectedVersion: 1,
      name: "新冰箱",
      shelves: [{ ...shelves[0], name: "上半区" }, shelves[1]],
    }),
  );
  assert.equal(containerOf(state).version, 2);
  assert.equal(boxOf(state, "b1").location.freezer, "新冰箱");
  assert.equal(boxOf(state, "b1").location.rack, "上半区");
  assert.equal(boxOf(state, "b1").location.shelf, "");
  // container：已放总数不超过新总容量。
  let coarse = modeFixture("container", 6);
  coarse = applyOperation(
    coarse,
    packOp(coarse, ["b1", "b2", "b3", "b4", "b5"]),
  );
  assert.throws(
    () =>
      applyOperation(
        coarse,
        op("UPDATE_CONTAINER", {
          containerId: "c",
          expectedVersion: 1,
          name: "冰箱一",
          shelves: [{ id: "l1", name: "层", rows: 1, cols: 2, stacks: 2 }],
        }),
      ),
    (e) => e.code === "CONFLICT" && /容量 4 盒小于已放 5 盒/.test(e.message),
  );
  coarse = applyOperation(
    coarse,
    op("UPDATE_CONTAINER", {
      containerId: "c",
      expectedVersion: 1,
      name: "大冰箱",
      shelves,
    }),
  );
  assert.equal(boxOf(coarse, "b1").location.freezer, "大冰箱");
  assert.equal(boxOf(coarse, "b1").location.rack, "");
  assert.equal(
    placementLabel(containerOf(coarse), boxOf(coarse, "b1").placement),
    "大冰箱",
  );
});
test("placementHistory keeps from/to shape across coarse modes", () => {
  let state = modeFixture("shelf", 2);
  state = applyOperation(state, packOp(state, ["b1"]));
  const first = boxOf(state, "b1").placementHistory[0];
  assert.equal(first.from, null);
  assert.deepEqual(first.to, { containerId: "c", shelfId: "l1" });
  assert.equal(typeof first.at, "string");
  state = applyOperation(
    state,
    op("CREATE_CONTAINER", {
      id: "c2",
      projectId: "p",
      name: "冰箱二",
      shelves,
    }),
  );
  state = applyOperation(
    state,
    packOp(state, ["b1"], { containerId: "c2", startKey: "l2" }),
  );
  const second = boxOf(state, "b1").placementHistory[1];
  assert.deepEqual(second.from, { containerId: "c", shelfId: "l1" });
  assert.deepEqual(second.to, { containerId: "c2", shelfId: "l2" });
  state = applyOperation(
    state,
    op("UNPACK_BOXES", {
      containerId: "c2",
      expectedVersion: 1,
      boxes: [{ boxId: "b1", expectedBoxVersion: 2 }],
      reason: "移出核对",
    }),
  );
  assert.equal(boxOf(state, "b1").placementHistory[2].to, null);
  assert.deepEqual(boxOf(state, "b1").location, {
    freezer: "",
    rack: "",
    shelf: "",
  });
  let coarse = modeFixture("container", 2);
  coarse = applyOperation(coarse, packOp(coarse, ["b1"]));
  assert.deepEqual(boxOf(coarse, "b1").placementHistory[0].to, {
    containerId: "c",
  });
});

// ---- 库位精度扩展：按行（row）/ 按列（col） ----
test("row and col location modes are created, ordered between shelf and slot, and legacy/unknown values fall back to slot", () => {
  let state = emptyState();
  const run = (data) =>
    (state = applyOperation(state, op("CREATE_PROJECT", data)));
  run({ id: "rowP", name: "行项目", locationMode: "row" });
  run({ id: "colP", name: "列项目", locationMode: "col" });
  run({ id: "legacy", name: "历史项目" });
  assert.equal(projectOf(state, "rowP").locationMode, "row");
  assert.equal(projectOf(state, "colP").locationMode, "col");
  assert.equal(locationModeOf(projectOf(state, "legacy")), "slot");
  assert.equal(locationModeOf({ locationMode: "row" }), "row");
  // 历史数据里不可识别的值按 slot 处理，而不是掉进按冰箱分支。
  assert.equal(locationModeOf({ locationMode: "fridge" }), "slot");
  assert.equal(locationModeOf({ locationMode: "" }), "slot");
  // 精度顺序：slot > row = col > shelf > container。
  assert.equal(locationPrecision("row"), locationPrecision("col"));
  assert.ok(locationPrecision("slot") > locationPrecision("row"));
  assert.ok(locationPrecision("row") > locationPrecision("shelf"));
  assert.ok(locationPrecision("shelf") > locationPrecision("container"));
  assert.equal(locationPrecision(undefined), 2);
  assert.throws(
    () => run({ id: "bad", name: "坏项目", locationMode: "rows" }),
    (e) =>
      e.code === "INVALID" &&
      /库位精度只能是/.test(e.message) &&
      /row（按行）/.test(e.message) &&
      /col（按列）/.test(e.message),
  );
  // 更新：row→col 同精度可改；不传精度时保留原值。
  state = applyOperation(
    state,
    op("UPDATE_PROJECT", {
      projectId: "rowP",
      expectedVersion: 0,
      name: "行项目",
      managerIds: [],
      locationMode: "col",
    }),
  );
  assert.equal(projectOf(state, "rowP").locationMode, "col");
  state = applyOperation(
    state,
    op("UPDATE_PROJECT", {
      projectId: "rowP",
      expectedVersion: 1,
      name: "行项目",
      managerIds: [],
    }),
  );
  assert.equal(projectOf(state, "rowP").locationMode, "col");
});
test("row mode fills each row by cols×stacks capacity, supports shelfId/shelfId:row starts, and labels the row", () => {
  let state = modeFixture("row", 12);
  const c = containerOf(state);
  const plan = packingPlan(c, state.boxes, boxIds(10), "row", "", "row");
  assert.equal(plan.length, 10);
  assert.deepEqual(Object.keys(plan[0]).sort(), [
    "boxId",
    "expectedBoxVersion",
    "row",
    "shelfId",
  ]);
  // 底层每行 2×2=4 盒：8 盒填满两层，顶层每行 3×1=3 盒。
  assert.deepEqual(
    plan.map((p) => `${p.shelfId}:${p.row}`),
    [
      "l1:0",
      "l1:0",
      "l1:0",
      "l1:0",
      "l1:1",
      "l1:1",
      "l1:1",
      "l1:1",
      "l2:0",
      "l2:0",
    ],
  );
  // startKey 支持 shelfId 与 `shelfId:row`。
  assert.deepEqual(
    packingPlan(c, state.boxes, ["b9", "b10"], "row", "l1:1", "row").map(
      (p) => `${p.shelfId}:${p.row}`,
    ),
    ["l1:1", "l1:1"],
  );
  assert.deepEqual(
    packingPlan(c, state.boxes, ["b9", "b10", "b11"], "row", "l2", "row").map(
      (p) => `${p.shelfId}:${p.row}`,
    ),
    ["l2:0", "l2:0", "l2:0"],
  );
  assert.throws(
    () => packingPlan(c, state.boxes, boxIds(4, 9), "row", "l2", "row"),
    (e) => e.code === "CAPACITY" && /仅剩 3 个空位/.test(e.message),
  );
  assert.throws(
    () => packingPlan(c, state.boxes, ["b1"], "row", "l1:2", "row"),
    /起始行不存在/,
  );
  assert.throws(
    () => packingPlan(c, state.boxes, ["b1"], "row", "l1:x", "row"),
    /起始行不存在/,
  );
  assert.throws(
    () => packingPlan(c, state.boxes, ["b1"], "row", "nope", "row"),
    /起始层不存在/,
  );
  // 实际安放：只写 shelfId+row，location/label 按行展示。
  state = applyOperation(state, packOp(state, ["b1", "b2", "b3", "b4"]));
  const b1 = boxOf(state, "b1");
  assert.deepEqual(b1.placement, { containerId: "c", shelfId: "l1", row: 0 });
  assert.deepEqual(b1.placementHistory[0].to, {
    containerId: "c",
    shelfId: "l1",
    row: 0,
  });
  assert.deepEqual(b1.location, {
    freezer: "冰箱一",
    rack: "底层",
    shelf: "第 1 行",
  });
  assert.equal(
    placementLabel(containerOf(state), b1.placement),
    "冰箱一 / 底层 / 第 1 行",
  );
  assert.equal(
    placementLabel(containerOf(state), b1.placement, "row"),
    "冰箱一 / 底层 / 第 1 行",
  );
  // 下一盒自动进入第 2 行；已放满的行拒绝第 5 盒。
  assert.equal(
    packingPlan(containerOf(state), state.boxes, ["b5"], "row", "", "row")[0]
      .row,
    1,
  );
  const overflow = op("PACK_BOXES", {
    containerId: "c",
    expectedVersion: containerOf(state).version,
    placements: [{ boxId: "b5", shelfId: "l1", row: 0, expectedBoxVersion: 0 }],
    reason: "核对安放",
  });
  assert.throws(
    () => applyOperation(state, overflow),
    (e) => e.code === "CAPACITY" && /已放满（容量 4 盒）/.test(e.message),
  );
});
test("col mode fills each column by rows×stacks capacity, supports shelfId/shelfId:col starts, and labels the column", () => {
  let state = modeFixture("col", 12);
  const c = containerOf(state);
  const plan = packingPlan(c, state.boxes, boxIds(10), "col", "", "col");
  assert.deepEqual(Object.keys(plan[0]).sort(), [
    "boxId",
    "col",
    "expectedBoxVersion",
    "shelfId",
  ]);
  // 底层每列 2×2=4 盒，顶层每列 1×1=1 盒。
  assert.deepEqual(
    plan.map((p) => `${p.shelfId}:${p.col}`),
    [
      "l1:0",
      "l1:0",
      "l1:0",
      "l1:0",
      "l1:1",
      "l1:1",
      "l1:1",
      "l1:1",
      "l2:0",
      "l2:1",
    ],
  );
  assert.deepEqual(
    packingPlan(c, state.boxes, ["b9", "b10"], "col", "l2:1", "col").map(
      (p) => `${p.shelfId}:${p.col}`,
    ),
    ["l2:1", "l2:2"],
  );
  assert.throws(
    () => packingPlan(c, state.boxes, boxIds(3, 9), "col", "l2:1", "col"),
    (e) => e.code === "CAPACITY" && /仅剩 2 个空位/.test(e.message),
  );
  assert.throws(
    () => packingPlan(c, state.boxes, ["b1"], "col", "l2:3", "col"),
    /起始列不存在/,
  );
  state = applyOperation(state, packOp(state, ["b1", "b2", "b3", "b4"]));
  const b1 = boxOf(state, "b1");
  assert.deepEqual(b1.placement, { containerId: "c", shelfId: "l1", col: 0 });
  assert.deepEqual(b1.placementHistory[0].to, {
    containerId: "c",
    shelfId: "l1",
    col: 0,
  });
  assert.deepEqual(b1.location, {
    freezer: "冰箱一",
    rack: "底层",
    shelf: "第 1 列",
  });
  assert.equal(
    placementLabel(containerOf(state), b1.placement),
    "冰箱一 / 底层 / 第 1 列",
  );
  assert.equal(
    placementLabel(containerOf(state), b1.placement, "col"),
    "冰箱一 / 底层 / 第 1 列",
  );
  assert.equal(
    packingPlan(containerOf(state), state.boxes, ["b5"], "col", "", "col")[0]
      .col,
    1,
  );
  const overflow = op("PACK_BOXES", {
    containerId: "c",
    expectedVersion: containerOf(state).version,
    placements: [{ boxId: "b5", shelfId: "l1", col: 0, expectedBoxVersion: 0 }],
    reason: "核对安放",
  });
  assert.throws(
    () => applyOperation(state, overflow),
    (e) => e.code === "CAPACITY" && /已放满（容量 4 盒）/.test(e.message),
  );
});
test("PACK_BOXES validates row/col fields, ranges, per-row/column capacity, project and versions atomically", () => {
  let state = modeFixture("row", 12);
  const packRaw = (placements) =>
    op("PACK_BOXES", {
      containerId: "c",
      expectedVersion: containerOf(state).version,
      placements,
      reason: "核对安放",
    });
  assert.throws(
    () =>
      applyOperation(
        state,
        packRaw([{ boxId: "b1", shelfId: "l1", expectedBoxVersion: 0 }]),
      ),
    (e) => e.code === "INVALID" && /请选择样本盒要放入的行/.test(e.message),
  );
  assert.throws(
    () =>
      applyOperation(
        state,
        packRaw([
          { boxId: "b1", shelfId: "l1", row: 2, expectedBoxVersion: 0 },
        ]),
      ),
    (e) => e.code === "CAPACITY" && /目标行超出容器容量/.test(e.message),
  );
  assert.throws(
    () =>
      applyOperation(
        state,
        packRaw([
          { boxId: "b1", shelfId: "nope", row: 0, expectedBoxVersion: 0 },
        ]),
      ),
    /目标层不存在/,
  );
  // 批量原子：第二条不合法时整批不写。
  assert.throws(
    () =>
      applyOperation(
        state,
        packRaw([
          { boxId: "b1", shelfId: "l1", row: 0, expectedBoxVersion: 0 },
          { boxId: "b2", shelfId: "l1", row: 9, expectedBoxVersion: 0 },
        ]),
      ),
    /目标行超出容器容量/,
  );
  assert.ok(state.boxes.every((b) => !b.placement));
  assert.equal(containerOf(state).version, 0);
  // 底层每行 2×2=4 盒；第 5 盒进同一行报容量，且不会写入任何 placement。
  state = applyOperation(
    state,
    packRaw(
      boxIds(4).map((boxId) => ({
        boxId,
        shelfId: "l1",
        row: 0,
        expectedBoxVersion: 0,
      })),
    ),
  );
  assert.equal(
    state.boxes.filter(
      (b) => b.placement?.shelfId === "l1" && b.placement?.row === 0,
    ).length,
    4,
  );
  assert.throws(
    () =>
      applyOperation(
        state,
        packRaw([
          { boxId: "b5", shelfId: "l1", row: 0, expectedBoxVersion: 0 },
        ]),
      ),
    (e) => e.code === "CAPACITY" && /已放满（容量 4 盒）/.test(e.message),
  );
  assert.equal(boxOf(state, "b5").placement, undefined);
  // 版本冲突与跨项目。
  assert.throws(
    () =>
      applyOperation(
        state,
        packRaw([
          { boxId: "b1", shelfId: "l1", row: 1, expectedBoxVersion: 0 },
        ]),
      ),
    (e) => e.code === "CONFLICT" && /已更新/.test(e.message),
  );
  state = applyOperation(
    state,
    op("ASSIGN_BOXES_PROJECT", {
      projectId: "other",
      boxes: [{ boxId: "b12", expectedVersion: 1 }],
    }),
  );
  assert.throws(
    () =>
      applyOperation(
        state,
        packRaw([
          { boxId: "b12", shelfId: "l1", row: 1, expectedBoxVersion: 0 },
        ]),
      ),
    /同一项目/,
  );
  // col 模式同样校验字段、列范围与每列容量。
  let colState = modeFixture("col", 12);
  const colPackRaw = (placements) =>
    op("PACK_BOXES", {
      containerId: "c",
      expectedVersion: containerOf(colState).version,
      placements,
      reason: "核对安放",
    });
  assert.throws(
    () =>
      applyOperation(
        colState,
        colPackRaw([{ boxId: "b1", shelfId: "l1", expectedBoxVersion: 0 }]),
      ),
    /请选择样本盒要放入的列/,
  );
  assert.throws(
    () =>
      applyOperation(
        colState,
        colPackRaw([
          { boxId: "b1", shelfId: "l1", col: 2, expectedBoxVersion: 0 },
        ]),
      ),
    /目标列超出容器容量/,
  );
  colState = applyOperation(
    colState,
    colPackRaw(
      boxIds(4).map((boxId) => ({
        boxId,
        shelfId: "l1",
        col: 0,
        expectedBoxVersion: 0,
      })),
    ),
  );
  assert.throws(
    () =>
      applyOperation(
        colState,
        colPackRaw([
          { boxId: "b5", shelfId: "l1", col: 0, expectedBoxVersion: 0 },
        ]),
      ),
    /已放满（容量 4 盒）/,
  );
  colState = applyOperation(
    colState,
    colPackRaw([
      { boxId: "b11", shelfId: "l2", col: 0, expectedBoxVersion: 0 },
    ]),
  );
  assert.throws(
    () =>
      applyOperation(
        colState,
        colPackRaw([
          { boxId: "b12", shelfId: "l2", col: 0, expectedBoxVersion: 0 },
        ]),
      ),
    /已放满（容量 1 盒）/,
  );
});
test("UPDATE_CONTAINER validates existing row/col placements and refreshes labels", () => {
  let state = modeFixture("row", 8);
  const packRow = (placements) =>
    op("PACK_BOXES", {
      containerId: "c",
      expectedVersion: containerOf(state).version,
      placements,
      reason: "核对安放",
    });
  state = applyOperation(
    state,
    packRow([
      { boxId: "b1", shelfId: "l1", row: 0, expectedBoxVersion: 0 },
      { boxId: "b2", shelfId: "l1", row: 0, expectedBoxVersion: 0 },
      { boxId: "b3", shelfId: "l1", row: 1, expectedBoxVersion: 0 },
      { boxId: "b4", shelfId: "l2", row: 0, expectedBoxVersion: 0 },
    ]),
  );
  // 行号必须小于新 rows。
  assert.throws(
    () =>
      applyOperation(
        state,
        op("UPDATE_CONTAINER", {
          containerId: "c",
          expectedVersion: 1,
          name: "冰箱一",
          shelves: [{ ...shelves[0], rows: 1 }, shelves[1]],
        }),
      ),
    (e) => e.code === "CONFLICT" && /所在的行.*先移出/.test(e.message),
  );
  // 每行盒数不能超过新 cols×stacks。
  assert.throws(
    () =>
      applyOperation(
        state,
        op("UPDATE_CONTAINER", {
          containerId: "c",
          expectedVersion: 1,
          name: "冰箱一",
          shelves: [{ ...shelves[0], cols: 1, stacks: 1 }, shelves[1]],
        }),
      ),
    (e) =>
      e.code === "CONFLICT" && /第 1 行容量 1 盒小于已放 2 盒/.test(e.message),
  );
  assert.throws(
    () =>
      applyOperation(
        state,
        op("UPDATE_CONTAINER", {
          containerId: "c",
          expectedVersion: 1,
          name: "冰箱一",
          shelves: [shelves[1]],
        }),
      ),
    /所在的层.*先移出/,
  );
  state = applyOperation(
    state,
    op("UPDATE_CONTAINER", {
      containerId: "c",
      expectedVersion: 1,
      name: "冰箱一",
      shelves: [{ ...shelves[0], name: "上半区" }, shelves[1]],
    }),
  );
  assert.equal(containerOf(state).version, 2);
  assert.equal(boxOf(state, "b1").location.rack, "上半区");
  assert.equal(boxOf(state, "b1").location.shelf, "第 1 行");
  assert.equal(
    placementLabel(containerOf(state), boxOf(state, "b1").placement, "row"),
    "冰箱一 / 上半区 / 第 1 行",
  );
  // col：列号越界、每列容量、改名刷新位置。
  let colState = modeFixture("col", 8);
  const packCol = (placements) =>
    op("PACK_BOXES", {
      containerId: "c",
      expectedVersion: containerOf(colState).version,
      placements,
      reason: "核对安放",
    });
  colState = applyOperation(
    colState,
    packCol([
      { boxId: "b1", shelfId: "l1", col: 0, expectedBoxVersion: 0 },
      { boxId: "b2", shelfId: "l1", col: 0, expectedBoxVersion: 0 },
      { boxId: "b3", shelfId: "l1", col: 1, expectedBoxVersion: 0 },
    ]),
  );
  assert.throws(
    () =>
      applyOperation(
        colState,
        op("UPDATE_CONTAINER", {
          containerId: "c",
          expectedVersion: 1,
          name: "冰箱一",
          shelves: [{ ...shelves[0], cols: 1 }, shelves[1]],
        }),
      ),
    (e) => e.code === "CONFLICT" && /所在的列.*先移出/.test(e.message),
  );
  assert.throws(
    () =>
      applyOperation(
        colState,
        op("UPDATE_CONTAINER", {
          containerId: "c",
          expectedVersion: 1,
          name: "冰箱一",
          shelves: [{ ...shelves[0], rows: 1, stacks: 1 }, shelves[1]],
        }),
      ),
    (e) =>
      e.code === "CONFLICT" && /第 1 列容量 1 盒小于已放 2 盒/.test(e.message),
  );
  colState = applyOperation(
    colState,
    op("UPDATE_CONTAINER", {
      containerId: "c",
      expectedVersion: 1,
      name: "冰箱一",
      shelves: [{ ...shelves[0], name: "左半区" }, shelves[1]],
    }),
  );
  assert.equal(boxOf(colState, "b1").location.rack, "左半区");
  assert.equal(boxOf(colState, "b1").location.shelf, "第 1 列");
});
test("raising precision to row/col is rejected while boxes are placed; equal-or-lower changes keep placements", () => {
  // container → shelf / row / col / slot 均属提高精度。
  let low = modeFixture("container");
  low = applyOperation(low, packOp(low, ["b1"]));
  for (const mode of ["shelf", "row", "col", "slot"])
    assert.throws(
      () =>
        applyOperation(
          low,
          op("UPDATE_PROJECT", {
            projectId: "p",
            expectedVersion: 0,
            name: "P",
            managerIds: [],
            locationMode: mode,
          }),
        ),
      (e) =>
        e.code === "CONFLICT" &&
        /请先移出已安放的盒子，再提高库位精度/.test(e.message),
    );
  assert.equal(projectOf(low, "p").locationMode, "container");
  // shelf → row / col / slot 也是提高精度。
  let shelfState = modeFixture("shelf");
  shelfState = applyOperation(shelfState, packOp(shelfState, ["b1"]));
  for (const mode of ["row", "col", "slot"])
    assert.throws(
      () =>
        applyOperation(
          shelfState,
          op("UPDATE_PROJECT", {
            projectId: "p",
            expectedVersion: 0,
            name: "P",
            managerIds: [],
            locationMode: mode,
          }),
        ),
      /提高库位精度/,
    );
  // row → slot 提高；row → col 同精度允许，旧字段保留、location 按实际行展示。
  let rowState = modeFixture("row");
  rowState = applyOperation(rowState, packOp(rowState, ["b1"]));
  assert.throws(
    () =>
      applyOperation(
        rowState,
        op("UPDATE_PROJECT", {
          projectId: "p",
          expectedVersion: 0,
          name: "P",
          managerIds: [],
          locationMode: "slot",
        }),
      ),
    /提高库位精度/,
  );
  rowState = applyOperation(
    rowState,
    op("UPDATE_PROJECT", {
      projectId: "p",
      expectedVersion: 0,
      name: "P",
      managerIds: [],
      locationMode: "col",
    }),
  );
  assert.equal(projectOf(rowState, "p").locationMode, "col");
  assert.deepEqual(boxOf(rowState, "b1").placement, {
    containerId: "c",
    shelfId: "l1",
    row: 0,
  });
  assert.equal(boxOf(rowState, "b1").location.shelf, "第 1 行");
  // 继续降级到 shelf：允许，旧行字段保留，展示按新精度。
  rowState = applyOperation(
    rowState,
    op("UPDATE_PROJECT", {
      projectId: "p",
      expectedVersion: 1,
      name: "P",
      managerIds: [],
      locationMode: "shelf",
    }),
  );
  assert.equal(locationModeOf(projectOf(rowState, "p")), "shelf");
  assert.deepEqual(boxOf(rowState, "b1").placement, {
    containerId: "c",
    shelfId: "l1",
    row: 0,
  });
  assert.deepEqual(boxOf(rowState, "b1").location, {
    freezer: "冰箱一",
    rack: "底层",
    shelf: "",
  });
  assert.throws(
    () =>
      applyOperation(
        rowState,
        op("UPDATE_PROJECT", {
          projectId: "p",
          expectedVersion: 2,
          name: "P",
          managerIds: [],
          locationMode: "row",
        }),
      ),
    /提高库位精度/,
  );
  // slot → row 属于降级：保留 row/col/stack，location 切到行，标签可按模式展示。
  let slotState = modeFixture("slot");
  slotState = applyOperation(slotState, packOp(slotState, ["b1", "b2"]));
  const placementBefore = structuredClone(boxOf(slotState, "b1").placement);
  slotState = applyOperation(
    slotState,
    op("UPDATE_PROJECT", {
      projectId: "p",
      expectedVersion: 0,
      name: "P",
      managerIds: [],
      locationMode: "row",
    }),
  );
  assert.equal(locationModeOf(projectOf(slotState, "p")), "row");
  assert.deepEqual(boxOf(slotState, "b1").placement, placementBefore);
  assert.deepEqual(boxOf(slotState, "b1").location, {
    freezer: "冰箱一",
    rack: "底层",
    shelf: "第 1 行",
  });
  assert.equal(
    placementLabel(
      containerOf(slotState),
      boxOf(slotState, "b1").placement,
      "row",
    ),
    "冰箱一 / 底层 / 第 1 行",
  );
  // 不传 mode 时按 placement 实际字段：旧格位字段仍显示格位标签。
  assert.equal(
    placementLabel(containerOf(slotState), boxOf(slotState, "b1").placement),
    "冰箱一 / 底层 / 行 1 · 列 1 · 叠 1",
  );
  // 无安放盒子时 container → row → col → slot 可逐级提高。
  let empty = modeFixture("container");
  for (const [index, mode] of ["row", "col", "slot"].entries()) {
    empty = applyOperation(
      empty,
      op("UPDATE_PROJECT", {
        projectId: "p",
        expectedVersion: index,
        name: "P",
        managerIds: [],
        locationMode: mode,
      }),
    );
    assert.equal(locationModeOf(projectOf(empty, "p")), mode);
  }
});
