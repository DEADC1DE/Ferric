import test from "node:test";
import assert from "node:assert/strict";
import { FISH_MENU_DEFAULTS, fishMenuItems, outgoingMark, FISH_MARK } from "./fishMenu.js";

const t = (key, vars) => (vars ? `${key}:${JSON.stringify(vars)}` : key);

function labels(items) {
  const out = [];
  for (const item of items) {
    if (item.label) out.push(item.label);
    if (item.children) out.push(...labels(item.children));
  }
  return out;
}

test("a channel menu lists the FiSH 10 commands and the misc switches", () => {
  const text = labels(fishMenuItems(t, FISH_MENU_DEFAULTS, { kind: "channel", name: "#room", channel: "#room" }));
  for (const key of ["fish.showKey", "fish.setKey", "fish.setKeyUtf8", "fish.removeKey", "fish.plainPrefix", "fish.autoKeyx", "fish.localIp", "fish.ipNow", "fish.out", "fish.notice", "fish.action", "fish.openIni", "fish.about", "fish.topic"]) {
    assert.ok(text.some((label) => label.startsWith(key)), key);
  }
  assert.equal(text.some((label) => label.startsWith("pop.dh1080KeyXchange")), false);
  assert.match(text.find((label) => label.startsWith("fish.notice")), /fish\.stateOff/);
  assert.match(text.find((label) => label.startsWith("fish.out")), /fish\.stateOn/);
});

test("a menu without a target has no key commands", () => {
  const text = labels(fishMenuItems(t, FISH_MENU_DEFAULTS, { kind: "menu", name: "", channel: "" }));
  assert.equal(text.some((label) => label.startsWith("fish.showKey")), false);
  assert.ok(text.some((label) => label.startsWith("fish.localIp")));
});

test("a nick menu puts DH1080 first and can copy the channel key", () => {
  const text = labels(fishMenuItems(t, FISH_MENU_DEFAULTS, { kind: "nick", name: "alice", channel: "#room" }));
  assert.ok(text[0].startsWith("pop.dh1080KeyXchange"));
  assert.ok(text.some((label) => label.includes("#room")));
  assert.equal(text.some((label) => label.startsWith("fish.cbcKeyx")), false);
});

test("a query menu includes per-query CBC key exchange toggle", () => {
  const onText = labels(fishMenuItems(t, { ...FISH_MENU_DEFAULTS, dh1080Cbc: true }, { kind: "query", name: "alice" }));
  assert.ok(onText[0].startsWith("pop.dh1080KeyXchange"));
  assert.match(onText.find((label) => label.startsWith("fish.cbcKeyx")), /fish\.stateOn/);

  const offText = labels(fishMenuItems(t, { ...FISH_MENU_DEFAULTS, dh1080Cbc: false }, { kind: "query", name: "alice" }));
  assert.match(offText.find((label) => label.startsWith("fish.cbcKeyx")), /fish\.stateOff/);
});

test("outgoing mark follows the style and stays off the text for style 3", () => {
  assert.equal(outgoingMark("hi", { markOut: false, markStyle: 2 }, true), "hi");
  assert.equal(outgoingMark("hi", { markOut: true, markStyle: 2 }, false), "hi");
  assert.equal(outgoingMark("hi", { markOut: true, markStyle: 2 }, true), `${FISH_MARK} hi`);
  assert.equal(outgoingMark("hi", { markOut: true, markStyle: 1 }, true), `hi ${FISH_MARK}`);
  assert.equal(outgoingMark("hi", { markOut: true, markStyle: 3 }, true), "hi");
});
