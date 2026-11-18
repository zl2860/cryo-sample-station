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
  packingPlan,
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
