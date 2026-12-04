import test from "node:test";
import assert from "node:assert/strict";
import { buildOffsets, rowAt, windowRange } from "./logWindow.js";

test("buildOffsets gives the top of each row and the total, zero-height rows included", () => {
  assert.deepEqual([...buildOffsets([10, 0, 10])], [0, 10, 10, 20]);
  assert.deepEqual([...buildOffsets([])], [0]);
});

test("rowAt finds the row that covers a position and clamps to the list", () => {
  const offsets = buildOffsets([10, 0, 10]);
  assert.equal(rowAt(offsets, -5), 0);
  assert.equal(rowAt(offsets, 0), 0);
  assert.equal(rowAt(offsets, 9.9), 0);
  assert.equal(rowAt(offsets, 10), 2);
  assert.equal(rowAt(offsets, 500), 2);
  assert.equal(rowAt(buildOffsets([]), 100), 0);
});

test("windowRange covers the view plus the overscan on both sides", () => {
  const offsets = buildOffsets(Array(100).fill(10));
  assert.deepEqual(windowRange(offsets, 500, 200, 100), { lo: 40, hi: 81 });
  assert.deepEqual(windowRange(offsets, 0, 200, 100), { lo: 0, hi: 31 });
});

test("windowRange at the bottom ends at the last row", () => {
  const offsets = buildOffsets(Array(100).fill(10));
  assert.deepEqual(windowRange(offsets, 900, 100, 50), { lo: 85, hi: 100 });
  assert.deepEqual(windowRange(offsets, 5000, 100, 50), { lo: 95, hi: 100 });
});

test("windowRange of an empty list and of one row", () => {
  assert.deepEqual(windowRange(buildOffsets([]), 0, 300, 300), { lo: 0, hi: 0 });
  assert.deepEqual(windowRange(buildOffsets([18]), 0, 300, 300), { lo: 0, hi: 1 });
});
