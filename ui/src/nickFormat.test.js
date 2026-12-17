import test from "node:test";
import assert from "node:assert/strict";
import { formatNick, NICK_FORMAT_CUSTOM_MAX } from "./nickFormat.js";

test("the automatic nick format keeps the theme look", () => {
  assert.equal(formatNick("Pixel", "auto", "", false), "(Pixel)");
  assert.equal(formatNick("Pixel", "auto", "", true), "Pixel");
});

test("the preset nick formats wrap the name with their brackets", () => {
  assert.equal(formatNick("Pixel", "plain"), "Pixel");
  assert.equal(formatNick("Pixel", "paren"), "(Pixel)");
  assert.equal(formatNick("Pixel", "bracket"), "[Pixel]");
  assert.equal(formatNick("Pixel", "brace"), "{Pixel}");
  assert.equal(formatNick("Pixel", "angle"), "<Pixel>");
});

test("a custom nick format replaces every {nick} and falls back to plain without it", () => {
  assert.equal(formatNick("Pixel", "custom", "~ {nick} ~"), "~ Pixel ~");
  assert.equal(formatNick("Pixel", "custom", "{nick}: {nick}"), "Pixel: Pixel");
  assert.equal(formatNick("Pixel", "custom", "[[Pixel]]"), "Pixel");
  assert.equal(formatNick("Pixel", "custom", "x".repeat(80) + " {nick}"), "Pixel");
});

test("a custom nick format keeps IRC formatting codes around the name", () => {
  const pattern = "\x0304(\x03{nick}\x0304)\x03";
  assert.equal(formatNick("Pixel", "custom", pattern), "\x0304(\x03Pixel\x0304)\x03");
  assert.equal(formatNick("Pixel", "custom", "\x02{nick}\x02"), "\x02Pixel\x02");
});

test("unknown formats and empty names are handled safely", () => {
  assert.equal(formatNick("Pixel", "nope"), "(Pixel)");
  assert.equal(formatNick("", "bracket"), "");
  assert.equal(formatNick(undefined, "bracket"), "");
  assert.ok(NICK_FORMAT_CUSTOM_MAX > 0);
});
