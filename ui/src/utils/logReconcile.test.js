import test from "node:test";
import assert from "node:assert/strict";
import {
  listedBuffers,
  networkTitle,
  reconcileHistoryLog,
  setBoundedCache,
  trimTopRows,
  updateSidebarInPlace,
  updateSwitchbarInPlace,
} from "./logReconcile.js";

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

test("trimTopRows reads all heights before removing rows when scrolled up and skips reads at bottom", () => {
  const ops = [];
  const makeRow = (id, h) => ({
    id,
    get offsetHeight() {
      ops.push(`read:${id}`);
      return h;
    },
    remove() {
      ops.push(`remove:${id}`);
    },
  });

  const rows = [makeRow(1, 20), makeRow(2, 30), makeRow(3, 25), makeRow(4, 25)];
  const log = {
    scrollTop: 120,
    querySelectorAll: () => rows,
  };

  // When scrolledUp is true, all reads happen before any remove (no layout thrashing)
  const removed = trimTopRows(log, 2, true);
  assert.equal(removed, 2);
  assert.deepEqual(ops, ["read:1", "read:2", "remove:1", "remove:2"]);
  assert.equal(log.scrollTop, 70);

  // When scrolledUp is false, offsetHeight is never read and scrollTop is unchanged
  ops.length = 0;
  const rows2 = [makeRow(1, 20), makeRow(2, 30), makeRow(3, 25)];
  const log2 = {
    scrollTop: 500,
    querySelectorAll: () => rows2,
  };
  assert.equal(trimTopRows(log2, 2, false), 1);
  assert.deepEqual(ops, ["remove:1"]);
  assert.equal(log2.scrollTop, 500);

  // When excess <= 0, nothing happens
  ops.length = 0;
  assert.equal(trimTopRows(log2, 5, true), 0);
  assert.deepEqual(ops, []);
});

test("setBoundedCache evicts oldest entry when full and refreshes existing keys", () => {
  const cache = new Map();
  setBoundedCache(cache, 3, "a", 1);
  setBoundedCache(cache, 3, "b", 2);
  setBoundedCache(cache, 3, "c", 3);
  assert.deepEqual([...cache.keys()], ["a", "b", "c"]);

  // Refreshing "a" moves it to most-recent so "b" is evicted next
  setBoundedCache(cache, 3, "a", 10);
  setBoundedCache(cache, 3, "d", 4);
  assert.deepEqual([...cache.keys()], ["c", "a", "d"]);
  assert.equal(cache.get("a"), 10);
});

function createMockClassList(initial = []) {
  const set = new Set(initial);
  return {
    toggle(cls, force) {
      if (force === undefined) {
        if (set.has(cls)) set.delete(cls);
        else set.add(cls);
      } else if (force) {
        set.add(cls);
      } else {
        set.delete(cls);
      }
    },
    contains(cls) {
      return set.has(cls);
    },
    add(...classes) {
      for (const c of classes) set.add(c);
    },
    remove(...classes) {
      for (const c of classes) set.delete(c);
    },
    toArray() {
      return [...set];
    },
  };
}

test("updateSidebarInPlace mutates only dirty nodes and caches signatures", () => {
  const netStateEl = { classList: createMockClassList(["is-on"]), title: "Connected" };
  const nameEl = { textContent: "old name" };
  const headEl = {
    classList: createMockClassList(["is-current"]),
    querySelector: (sel) => {
      if (sel === ".net-state") return netStateEl;
      if (sel === ".network-name") return nameEl;
      return null;
    },
  };

  let badgeEl = null;
  const rightEl = {
    querySelector: (sel) => (sel === ".badge" ? badgeEl : null),
    prepend(el) {
      badgeEl = el;
      el.remove = () => {
        badgeEl = null;
      };
    },
  };
  const itemEl = {
    classList: createMockClassList(["act-idle", "active"]),
    querySelector: (sel) => (sel === ".channel-right" ? rightEl : null),
  };

  const headerMap = new Map([["libera", headEl]]);
  const itemMap = new Map([["libera/#rust", itemEl]]);
  const mockDoc = {
    createElement: () => ({ className: "", textContent: "" }),
  };
  const t = (k) => k;

  const networks = [
    {
      id: "libera",
      connected: true,
      active_buffer: "#rust",
      buffers: {
        "#rust": { name: "#rust", is_channel: true, unread_count: 0, highlight_count: 0 },
      },
    },
  ];
  const state = {
    active_network: "libera",
    attention: new Set(),
  };

  // First pass initializes _sig on both header and item
  assert.equal(updateSidebarInPlace(networks, state, headerMap, itemMap, "en", t, mockDoc), 2);
  assert.equal(headEl._sig, "1|0|1|en|libera");
  assert.equal(nameEl.textContent, "libera");
  assert.equal(itemEl._sig, "1|0|0|0");

  // Second pass with identical state skips both in O(1) via _sig cache
  assert.equal(updateSidebarInPlace(networks, state, headerMap, itemMap, "en", t, mockDoc), 0);

  // Unread highlight arrives on background buffer
  networks[0].active_buffer = "status";
  networks[0].buffers["#rust"].unread_count = 3;
  networks[0].buffers["#rust"].highlight_count = 1;
  state.attention.add("libera/#rust");

  assert.equal(updateSidebarInPlace(networks, state, headerMap, itemMap, "en", t, mockDoc), 2);
  assert.equal(headEl.classList.contains("is-status-active"), true);
  assert.equal(itemEl.classList.contains("active"), false);
  assert.equal(itemEl.classList.contains("is-attention"), true);
  assert.equal(itemEl.classList.contains("act-highlight"), true);
  assert.ok(badgeEl);
  assert.equal(badgeEl.className, "badge highlight");
  assert.equal(badgeEl.textContent, "3");

  // Clearing unread removes badge in-place
  networks[0].buffers["#rust"].unread_count = 0;
  networks[0].buffers["#rust"].highlight_count = 0;
  state.attention.clear();
  assert.equal(updateSidebarInPlace(networks, state, headerMap, itemMap, "en", t, mockDoc), 1);
  assert.equal(badgeEl, null);
  assert.equal(itemEl.classList.contains("act-idle"), true);

  networks[0].label = "Libera Chat";
  assert.equal(updateSidebarInPlace(networks, state, headerMap, itemMap, "en", t, mockDoc), 1);
  assert.equal(nameEl.textContent, "Libera Chat");
  assert.equal(headEl._sig, "1|1|1|en|Libera Chat");
});

test("networkTitle shows the server's network name and our nick, else the list name, else the id", () => {
  assert.equal(networkTitle({ id: "dead-efnet", label: "My EFNet", server_network: "EFNet", nick: "DEADCODE" }), "EFNet DEADCODE");
  assert.equal(networkTitle({ id: "dead-efnet", label: "", server_network: "EFNet", nick: "" }), "EFNet");
  assert.equal(networkTitle({ id: "dead-efnet", label: "My EFNet", server_network: "", nick: "DEADCODE" }), "My EFNet");
  assert.equal(networkTitle({ id: "dead-efnet", label: "", server_network: "", nick: "DEADCODE" }), "dead-efnet");
});

test("listedBuffers leaves out channels the server refused to rejoin", () => {
  const net = {
    buffers: {
      status: { name: "status", is_channel: false },
      "#open": { name: "#open", is_channel: true, left: false },
      "#invite": { name: "#invite", is_channel: true, left: true },
    },
  };
  assert.deepEqual(listedBuffers(net).map((buf) => buf.name), ["status", "#open"]);
  assert.deepEqual(listedBuffers({ buffers: {} }), []);
  assert.deepEqual(listedBuffers({}), []);
});

test("updateSidebarInPlace does not touch a channel that is no longer listed", () => {
  const headEl = { _sig: undefined, classList: createMockClassList([]), querySelector: () => null };
  const itemEl = { _sig: undefined, classList: createMockClassList([]), querySelector: () => null };
  const headerMap = new Map([["libera", headEl]]);
  const itemMap = new Map([["libera/#invite", itemEl]]);
  const networks = [
    {
      id: "libera",
      connected: true,
      active_buffer: "status",
      buffers: { "#invite": { name: "#invite", is_channel: true, left: true, unread_count: 5, highlight_count: 0 } },
    },
  ];
  const state = { active_network: "libera", attention: new Set() };
  const mockDoc = { createElement: () => ({ className: "", textContent: "", classList: createMockClassList([]) }) };
  updateSidebarInPlace(networks, state, headerMap, itemMap, "en", () => "", mockDoc);
  assert.equal(itemEl._sig, undefined);
});

test("updateSwitchbarInPlace updates tabs in-place and skips unchanged signatures", () => {
  const stateDot = { classList: createMockClassList(["connected"]) };
  let unreadEl = null;
  const attrs = new Map([["aria-current", "page"]]);
  const tabEl = {
    classList: createMockClassList(["active"]),
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
    querySelector: (sel) => {
      if (sel === ".switchbar-state") return stateDot;
      if (sel === ".switchbar-unread") return unreadEl;
      return null;
    },
    appendChild(el) {
      unreadEl = el;
      el.remove = () => {
        unreadEl = null;
      };
    },
  };

  const tabMap = new Map([["libera/#rust", tabEl]]);
  const mockDoc = {
    createElement: () => ({ className: "", textContent: "" }),
  };

  const net = { id: "libera", connected: true, active_buffer: "#rust" };
  const buf = { name: "#rust", unread_count: 0 };
  const buffers = [{ net, buf }];
  const state = { active_network: "libera", attention: new Set() };

  // First call records _sig
  assert.equal(updateSwitchbarInPlace(buffers, state, tabMap, mockDoc), 1);
  assert.equal(tabEl._sig, "1|0|1|0");

  // Second call with no changes does 0 DOM updates
  assert.equal(updateSwitchbarInPlace(buffers, state, tabMap, mockDoc), 0);

  // Switch away + unread message + disconnect
  net.active_buffer = "status";
  net.connected = false;
  buf.unread_count = 5;
  state.attention.add("libera/#rust");

  assert.equal(updateSwitchbarInPlace(buffers, state, tabMap, mockDoc), 1);
  assert.equal(tabEl.classList.contains("active"), false);
  assert.equal(tabEl.classList.contains("is-attention"), true);
  assert.equal(attrs.has("aria-current"), false);
  assert.equal(stateDot.classList.contains("disconnected"), true);
  assert.ok(unreadEl);
  assert.equal(unreadEl.textContent, "5");

  // Clear unread
  buf.unread_count = 0;
  assert.equal(updateSwitchbarInPlace(buffers, state, tabMap, mockDoc), 1);
  assert.equal(unreadEl, null);
});

