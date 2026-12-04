import { test } from "node:test";
import assert from "node:assert/strict";
import { Text } from "@codemirror/state";
import { diagnostic } from "./scriptEditor.js";

// "alias a {" is 0 to 9, "\techo" 10 to 15, "}" is 16.
const text = Text.of(["alias a {", "\techo", "}"]);

test("a problem of a whole line covers that line", () => {
  assert.deepEqual(diagnostic({ line: 1, col: 0, end_line: 1, end_col: 0, severity: "error", message: "unclosed" }, text), {
    from: 0, to: 9, severity: "error", message: "unclosed",
  });
});

test("a problem with a column covers its columns, also over a line break", () => {
  assert.deepEqual(diagnostic({ line: 2, col: 2, end_line: 2, end_col: 6, severity: "error", message: "bad" }, text), {
    from: 11, to: 15, severity: "error", message: "bad",
  });
  assert.deepEqual(diagnostic({ line: 2, col: 4, end_line: 3, end_col: 2, severity: "error", message: "bad" }, text), {
    from: 13, to: 17, severity: "error", message: "bad",
  });
});

test("a column past the end of its line and a line past the end of the text are harmless", () => {
  assert.deepEqual(diagnostic({ line: 2, col: 3, end_line: 2, end_col: 90, severity: "error", message: "bad" }, text), {
    from: 12, to: 15, severity: "error", message: "bad",
  });
  assert.equal(diagnostic({ line: 9, col: 0, severity: "warning", message: "gone" }, text), null);
});
