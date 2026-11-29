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
