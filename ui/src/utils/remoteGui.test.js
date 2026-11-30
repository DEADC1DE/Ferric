import test from "node:test";
import assert from "node:assert/strict";
import { applyRemoteGuiPreference, effectiveRssMode, resolveRemoteGuiFlag } from "./remoteGui.js";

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

test("effectiveRssMode forces fixed set when remote GUI optimization is enabled", () => {
  assert.equal(effectiveRssMode("scroll", false), "scroll");
  assert.equal(effectiveRssMode("fixed", false), "fixed");
  assert.equal(effectiveRssMode("scroll", true), "fixed");
  assert.equal(effectiveRssMode("fixed", true), "fixed");
});
