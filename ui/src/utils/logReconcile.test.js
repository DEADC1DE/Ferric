import test from "node:test";
import assert from "node:assert/strict";
import { reconcileHistoryLog } from "./logReconcile.js";

const makeMsg = (id) => ({ id, timestamp: 1000 + id, sender: "alice", text: `line ${id}` });
const sig = (m) => `${m.id}|${m.timestamp}|${m.sender}|${m.text}`;

test("reconcileHistoryLog keeps rendered tail intact when full scrollback prepends older history", () => {
  const full = Array.from({ length: 1500 }, (_, i) => makeMsg(i + 1));
  // Initial switch rendered the last 150 of a 200-line tail (ids 1351..1500)
  const prevLog = {
    key: "net/#room",
    count: 200,
    first: sig(full[1300]),
    last: sig(full[1499]),
    drawnFrom: 50,
    drawnFirst: sig(full[1350]),
  };

  const plan = reconcileHistoryLog(prevLog, "net/#room", full, sig);
  assert.equal(plan.action, "keep");
  assert.equal(plan.needFill, true);
  assert.deepEqual(plan.nextLog, {
    key: "net/#room",
    count: 1500,
    first: sig(full[0]),
    last: sig(full[1499]),
    drawnFrom: 1350,
    drawnFirst: sig(full[1350]),
  });
});

test("reconcileHistoryLog requests incremental append when new messages arrived during IPC", () => {
  const full = Array.from({ length: 1503 }, (_, i) => makeMsg(i + 1));
  const prevLog = {
    key: "net/#room",
    count: 200,
    first: sig(full[1300]),
    last: sig(full[1499]),
    drawnFrom: 50,
    drawnFirst: sig(full[1350]),
  };

  const plan = reconcileHistoryLog(prevLog, "net/#room", full, sig);
  assert.equal(plan.action, "append");
  assert.equal(plan.needFill, true);
  assert.equal(plan.nextLog.count, 1500);
  assert.equal(plan.nextLog.last, sig(full[1499]));
  assert.equal(plan.nextLog.drawnFrom, 1350);
});

test("reconcileHistoryLog clears needFill when rendered window already reaches start of history", () => {
  const full = Array.from({ length: 120 }, (_, i) => makeMsg(i + 1));
  const prevLog = {
    key: "net/#room",
    count: 120,
    first: sig(full[0]),
    last: sig(full[119]),
    drawnFrom: 0,
    drawnFirst: sig(full[0]),
  };

  const plan = reconcileHistoryLog(prevLog, "net/#room", full, sig);
  assert.equal(plan.action, "keep");
  assert.equal(plan.needFill, false);
  assert.equal(plan.nextLog.drawnFrom, 0);
});

test("reconcileHistoryLog falls back to rebuild when buffer changed or rendered tail no longer matches", () => {
  const full = Array.from({ length: 50 }, (_, i) => makeMsg(i + 1));
  assert.equal(reconcileHistoryLog(null, "net/#room", full, sig).action, "rebuild");
  assert.equal(reconcileHistoryLog("empty:none", "net/#room", full, sig).action, "rebuild");
  assert.equal(
    reconcileHistoryLog(
      { key: "net/#other", count: 50, first: sig(full[0]), last: sig(full[49]), drawnFrom: 0, drawnFirst: sig(full[0]) },
      "net/#room",
      full,
      sig,
    ).action,
    "rebuild",
  );
  assert.equal(
    reconcileHistoryLog(
      { key: "net/#room", count: 50, first: sig(full[0]), last: "9999|0|x|missing", drawnFrom: 0, drawnFirst: sig(full[0]) },
      "net/#room",
      full,
      sig,
    ).action,
    "rebuild",
  );
});
