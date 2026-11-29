import { test } from "node:test";
import assert from "node:assert/strict";
import { completeNick } from "./nickCompletion.js";

test("completes a nick at the start of a line with a space", () => {
  const result = completeNick("An", 2, 2, ["Anna", "Anne"]);
  assert.equal(result.value, "Anna ");
  assert.equal(result.caret, 5);
});

test("completes a nick after existing text with a space", () => {
  const result = completeNick("Hi, al", 6, 6, ["Alice"]);
  assert.equal(result.value, "Hi, Alice ");
  assert.equal(result.caret, 10);
});

test("repeated Tab cycles matching nicks in list order", () => {
  const first = completeNick("an", 2, 2, ["Anna", "Anne"]);
  const second = completeNick(first.value, first.caret, first.caret, ["Anna", "Anne"], first.state);
  const third = completeNick(second.value, second.caret, second.caret, ["Anna", "Anne"], second.state);

  assert.equal(first.value, "Anna ");
  assert.equal(second.value, "Anne ");
  assert.equal(third.value, "Anna ");
});

test("does not complete an empty prefix or an unmatched prefix", () => {
  assert.equal(completeNick("", 0, 0, ["Anna"]), null);
  assert.equal(completeNick("zo", 2, 2, ["Anna"]), null);
});

test("matching ignores case, deduplicates candidates and preserves display spelling", () => {
  const first = completeNick("aL", 2, 2, [null, "Alice", "ALICE", "Alfred", "Bob"]);
  const second = completeNick(first.value, first.caret, first.caret, [], first.state);
  assert.equal(first.value, "Alice ");
  assert.equal(second.value, "Alfred ");
});

test("completes a partial word without disturbing surrounding text", () => {
  const result = completeNick("hello Alxxx, welcome", 8, 8, ["Alice"]);
  assert.equal(result.value, "hello Alice, welcome");
  assert.equal(result.caret, 11);
});

test("replaces selected word suffix and keeps later words intact", () => {
  const result = completeNick("Hi Alxxx friend", 5, 8, ["Alice"]);
  assert.equal(result.value, "Hi Alice friend");
  assert.equal(result.caret, 8);
});

test("completion uses the prefix on the current line", () => {
  const result = completeNick("first line\nBo", 13, 13, ["Bob"]);
  assert.equal(result.value, "first line\nBob ");
  assert.equal(result.caret, 15);
});

test("a changed buffer context starts a fresh completion", () => {
  const first = completeNick("Al", 2, 2, ["Alice", "Alfred"], null, "one");
  const result = completeNick(first.value, first.caret, first.caret, ["Alfred"], first.state, "two");
  assert.equal(result, null);
});

test("invalid input and out-of-range selections do not throw", () => {
  assert.equal(completeNick(null, 0, 0, ["Alice"]), null);
  assert.equal(completeNick("Al", 2, 2, null), null);
  assert.equal(completeNick("Al", -2, -1, ["Alice"]), null);
  assert.equal(completeNick("Al", 50, 50, ["Alice"]).value, "Alice ");
});
