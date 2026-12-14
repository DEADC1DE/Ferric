import test from "node:test";
import assert from "node:assert/strict";
import { countIrcCodes, parseIrcToHtml, renderSpansToHtml, sliceRawIrcText, sliceSpansToRawIrc } from "./ircColors.js";

test("sliceRawIrcText preserves active color and bold across partial selection", () => {
  const raw = "hi \x02\x0304,01hello world\x0F bye";
  // Visible: "hi hello world bye" -> slice "world" (9..14)
  assert.equal(sliceRawIrcText(raw, 9, 14), "\x02\x0304,01world\x0F");
});

test("sliceRawIrcText keeps inline formatting transitions", () => {
  const raw = "\x0303green \x1Ditalic\x0F plain";
  assert.equal(sliceRawIrcText(raw, 0, 18), "\x0303green \x1Ditalic\x0F plain");
});

test("sliceSpansToRawIrc reconstructs control codes from spans", () => {
  const spans = [
    { text: "plain " },
    { text: "red", fg: 4, bold: true },
    { text: " end" },
  ];
  assert.equal(sliceSpansToRawIrc(spans, 0, 13), "plain \x02\x0304red\x0F end");
  assert.equal(sliceSpansToRawIrc(spans, 6, 9), "\x02\x0304red\x0F");
});

test("plain text and styled span rendering escape HTML-sensitive characters", () => {
  assert.equal(parseIrcToHtml('<tag a="x">&\x27'), '&lt;tag a=&quot;x&quot;&gt;&amp;&#039;');
  assert.equal(renderSpansToHtml([{ text: '<x>&', bold: true }]),
    '<span style="font-weight: 700">&lt;x&gt;&amp;</span>');
});

test("color codes set foreground and background until reset", () => {
  assert.equal(
    parseIrcToHtml("\x0304,01red\x0F plain"),
    '<span style="color: #ff0000; background-color: #000000">red</span> plain',
  );
});

test("style toggles and reset do not leak into following text", () => {
  assert.equal(
    parseIrcToHtml("\x02bold\x02 normal \x1Ditalic\x0F plain"),
    '<span style="font-weight: 700">bold</span> normal <span style="font-style: italic">italic</span> plain',
  );
});

test("reverse uses exchanged palette colors", () => {
  assert.equal(
    parseIrcToHtml("\x0304,01\x16reverse"),
    '<span style="color: #000000; background-color: #ff0000">reverse</span>',
  );
});

test("underline and strike combine on a rendered span", () => {
  assert.equal(
    parseIrcToHtml("\x1F\x1Eboth"),
    '<span style="text-decoration: underline line-through">both</span>',
  );
});

test("a comma without a background digit remains visible", () => {
  assert.equal(parseIrcToHtml("\x0304,hello"), '<span style="color: #ff0000">,hello</span>');
});

test("selection after reset does not inherit earlier styles", () => {
  assert.equal(sliceRawIrcText("\x02bold\x0F plain", 5, 10), "plain");
});

test("empty and out-of-range selections produce empty text", () => {
  assert.equal(sliceRawIrcText("abc", 1, 1), "");
  assert.equal(sliceRawIrcText("abc", 4, 8), "");
  assert.equal(sliceSpansToRawIrc([{ text: "abc" }], 4, 8), "");
  assert.equal(sliceSpansToRawIrc([], 0, 1), "");
});

test("adjacent spans with the same formatting do not repeat controls", () => {
  const spans = [{ text: "red", fg: 4 }, { text: " text", fg: 4 }];
  assert.equal(sliceSpansToRawIrc(spans, 0, 8), "\x0304red text\x0F");
});

test("formatting reconstruction resets changed styles between spans", () => {
  const spans = [{ text: "one", bold: true }, { text: "two", italic: true }];
  assert.equal(sliceSpansToRawIrc(spans, 0, 6), "\x02one\x0F\x1Dtwo\x0F");
});

test("strip drops colours or the other codes, raw text and spans alike", () => {
  const raw = "\x0304,01red\x03 \x02bold\x02";
  assert.ok(!parseIrcToHtml(raw, { color: true }).includes("color:"));
  assert.ok(parseIrcToHtml(raw, { color: true }).includes("font-weight"));
  assert.ok(!parseIrcToHtml(raw, { other: true }).includes("font-weight"));
  assert.ok(parseIrcToHtml(raw, { other: true }).includes("color:"));
  const spans = [{ text: "x", fg: 4, bg: 1, bold: true, reverse: true }];
  assert.equal(renderSpansToHtml(spans, { color: true, other: true }), "<span>x</span>");
  assert.equal(countIrcCodes(raw), 4);
});
