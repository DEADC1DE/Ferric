import test from "node:test";
import assert from "node:assert/strict";
import {
  clearMatchingSelection,
  copyText,
  isLinuxPlatform,
  snapshotSelection,
} from "./clipboard.js";

test("isLinuxPlatform detects Linux from platform hints and userAgent", () => {
  assert.equal(isLinuxPlatform({ platform: "Linux x86_64" }), true);
  assert.equal(isLinuxPlatform({ userAgentData: { platform: "Linux" } }), true);
  assert.equal(isLinuxPlatform({ userAgent: "Mozilla/5.0 (X11; Linux x86_64)" }), true);
  assert.equal(isLinuxPlatform({ platform: "Win32", userAgent: "Windows NT 10.0" }), false);
  assert.equal(isLinuxPlatform({}), false);
});

test("copyText returns false for empty text", async () => {
  let called = false;
  const ok = await copyText("", {
    isTauri: true,
    navigatorObj: { platform: "Linux x86_64" },
    invoke: async () => {
      called = true;
      return true;
    },
    documentObj: null,
  });
  assert.equal(ok, false);
  assert.equal(called, false);
});

test("copyText prefers native write_clipboard on Linux Tauri", async () => {
  const calls = [];
  let webCalled = false;
  const ok = await copyText("hello", {
    isTauri: true,
    navigatorObj: {
      platform: "Linux x86_64",
      clipboard: {
        writeText: async () => {
          webCalled = true;
        },
      },
    },
    invoke: async (cmd, args) => {
      calls.push([cmd, args]);
      return true;
    },
    documentObj: null,
  });
  assert.equal(ok, true);
  assert.deepEqual(calls, [["write_clipboard", { text: "hello" }]]);
  assert.equal(webCalled, false);
});

test("copyText falls back to navigator.clipboard when native returns null or throws", async () => {
  const written = [];
  const navigatorObj = {
    platform: "Linux x86_64",
    clipboard: {
      writeText: async (text) => {
        written.push(text);
      },
    },
  };
  assert.equal(
    await copyText("first", {
      isTauri: true,
      navigatorObj,
      invoke: async () => null,
      documentObj: null,
    }),
    true,
  );
  assert.equal(
    await copyText("second", {
      isTauri: true,
      navigatorObj,
      invoke: async () => {
        throw new Error("boom");
      },
      documentObj: null,
    }),
    true,
  );
  assert.deepEqual(written, ["first", "second"]);
});

test("copyText skips native invoke on Windows and falls back to execCommand when clipboard API rejects", async () => {
  let invokeCalled = false;
  let execCopied = null;
  let removed = false;
  const textarea = {
    value: "",
    style: {},
    setAttribute() {},
    select() {},
    setSelectionRange() {},
    remove() {
      removed = true;
    },
  };
  const documentObj = {
    activeElement: null,
    body: { appendChild() {} },
    createElement: () => textarea,
    execCommand: (cmd) => {
      execCopied = cmd;
      return true;
    },
  };
  const ok = await copyText("fallback text", {
    isTauri: true,
    navigatorObj: {
      platform: "Win32",
      clipboard: {
        writeText: async () => {
          throw new Error("denied");
        },
      },
    },
    invoke: async () => {
      invokeCalled = true;
      return true;
    },
    documentObj,
  });
  assert.equal(ok, true);
  assert.equal(invokeCalled, false);
  assert.equal(execCopied, "copy");
  assert.equal(textarea.value, "fallback text");
  assert.equal(removed, true);
});

test("selection snapshot clears only matching selection", () => {
  let removed = 0;
  const nodeA = {};
  const nodeB = {};
  const sel = {
    isCollapsed: false,
    rangeCount: 1,
    anchorNode: nodeA,
    anchorOffset: 1,
    focusNode: nodeA,
    focusOffset: 5,
    removeAllRanges() {
      removed += 1;
    },
  };
  const snap = snapshotSelection(sel);
  assert.ok(snap);

  sel.anchorNode = nodeB;
  assert.equal(clearMatchingSelection(snap, sel), false);
  assert.equal(removed, 0);

  sel.anchorNode = nodeA;
  assert.equal(clearMatchingSelection(snap, sel), true);
  assert.equal(removed, 1);
});
