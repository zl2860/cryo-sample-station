import test from "node:test";
import assert from "node:assert/strict";
import { searchBoxes } from "../shared/box-search.mjs";

const state = {
  boxes: [
    { id: "a", name: "血清-A", completedAt: null },
    { id: "b", name: "血清-B", completedAt: "2026-11-17" },
    { id: "c", name: "备用盒", completedAt: null },
  ],
  samples: [
    { id: "1", boxId: "a", slot: 1, code: "00127-Ab" },
    { id: "2", boxId: "a", slot: 0, code: null },
    { id: "3", boxId: "b", slot: 0, code: "X127-ab" },
  ],
};
test("partial tube numbers find every matching box and retain exact coordinates and codes", () => {
  const found = searchBoxes(state, " １２７-aB ");
  assert.deepEqual(
    found.boxes.map(({ box }) => box.id),
    ["a", "b"],
  );
  assert.deepEqual(
    found.matches.map(({ sample }) => [sample.code, sample.slot]),
    [
      ["00127-Ab", 1],
      ["X127-ab", 0],
    ],
  );
  assert.deepEqual(
    found.boxes[0].samples.map((sample) => sample.slot),
    [0, 1],
  );
  assert.equal(state.samples[0].slot, 1);
});
test("status filter applies consistently to boxes and tube matches, including no results", () => {
  const found = searchBoxes(state, "127", "complete");
  assert.equal(found.boxes.length, 1);
  assert.equal(found.matches.length, 1);
  assert.equal(found.matches[0].box.id, "b");
  assert.equal(searchBoxes(state, "unknown").boxes.length, 0);
});
test("box names and whitespace queries include empty and partially filled boxes", () => {
  assert.equal(searchBoxes(state, "备用").boxes[0].box.id, "c");
  assert.equal(searchBoxes(state, "备用").matches.length, 0);
  assert.equal(searchBoxes(state, "  ").boxes.length, 3);
  assert.equal(searchBoxes(state, "  ").matches.length, 0);
});
