import test from "node:test";
import assert from "node:assert/strict";
import {
  applyRemoteGuiPreference,
  applySoftwareRenderPreference,
  createVisibilitySyncGate,
  effectiveRssMode,
  resolveRemoteGuiFlag,
  resolveUiStylePreference,
} from "./remoteGui.js";

test("resolveRemoteGuiFlag defaults to false and coerces truthy values", () => {
  assert.equal(resolveRemoteGuiFlag(undefined), false);
  assert.equal(resolveRemoteGuiFlag({}), false);
  assert.equal(resolveRemoteGuiFlag({ optimizeRemoteGui: false }), false);
  assert.equal(resolveRemoteGuiFlag({ optimizeRemoteGui: true }), true);
});

test("applyRemoteGuiPreference toggles data-remote-gui attribute cleanly", () => {
  const root = { dataset: {} };
  assert.equal(applyRemoteGuiPreference(root, true), true);
  assert.equal(root.dataset.remoteGui, "on");

  assert.equal(applyRemoteGuiPreference(root, false), false);
  assert.equal("remoteGui" in root.dataset, false);

  assert.equal(applyRemoteGuiPreference(null, true), false);
});

test("applySoftwareRenderPreference toggles data-software-render attribute cleanly", () => {
  const root = { dataset: {} };
  assert.equal(applySoftwareRenderPreference(root, true), true);
  assert.equal(root.dataset.softwareRender, "on");

  assert.equal(applySoftwareRenderPreference(root, false), false);
  assert.equal("softwareRender" in root.dataset, false);

  assert.equal(applySoftwareRenderPreference(null, true), false);
});

test("effectiveRssMode forces fixed set when remote GUI optimization or software rendering is enabled", () => {
  assert.equal(effectiveRssMode("scroll", false), "scroll");
  assert.equal(effectiveRssMode("fixed", false), "fixed");
  assert.equal(effectiveRssMode("scroll", true), "fixed");
  assert.equal(effectiveRssMode("fixed", true), "fixed");
  assert.equal(effectiveRssMode("scroll", false, true), "fixed");
  assert.equal(effectiveRssMode("fixed", false, true), "fixed");
});

test("resolveUiStylePreference defaults to modern-fluent and preserves saved fluent or classic styles", () => {
  assert.equal(resolveUiStylePreference(null), "modern-fluent");
  assert.equal(resolveUiStylePreference(undefined), "modern-fluent");
  assert.equal(resolveUiStylePreference(""), "modern-fluent");
  assert.equal(resolveUiStylePreference("unknown"), "modern-fluent");
  assert.equal(resolveUiStylePreference("modern-fluent"), "modern-fluent");
  assert.equal(resolveUiStylePreference("nachtglas"), "nachtglas");
  assert.equal(resolveUiStylePreference("fluent"), "fluent");
  assert.equal(resolveUiStylePreference("classic"), "classic");
});

test("createVisibilitySyncGate defers IRC syncs while hidden and catches up on visibility restore", () => {
  let syncCalls = 0;
  const gate = createVisibilitySyncGate(() => {
    syncCalls++;
  });

  // Visible timer tick and IRC event run immediately
  assert.equal(gate.onTimerTick(false, false), true);
  assert.equal(syncCalls, 1);
  assert.equal(gate.onIrcEvent(false), true);
  assert.equal(syncCalls, 2);

  // While hidden, timer ticks are skipped and IRC events mark a deferred sync
  assert.equal(gate.onTimerTick(false, true), false);
  assert.equal(syncCalls, 2);
  assert.equal(gate.onIrcEvent(true), false);
  assert.equal(gate.isDeferred(), true);
  assert.equal(syncCalls, 2);

  // Still hidden on visibilitychange -> no sync yet
  assert.equal(gate.onVisibilityChange(true), false);
  assert.equal(gate.isDeferred(), true);
  assert.equal(syncCalls, 2);

  // Becoming visible flushes the deferred sync once
  assert.equal(gate.onVisibilityChange(false), true);
  assert.equal(gate.isDeferred(), false);
  assert.equal(syncCalls, 3);

  // Subsequent visible event without new hidden events does not duplicate
  assert.equal(gate.onVisibilityChange(false), false);
  assert.equal(syncCalls, 3);
});

