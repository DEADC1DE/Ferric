import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_AUTO_AWAY_MINUTES,
  DEFAULT_AUTO_AWAY_MESSAGE,
  parseAutoAwayMinutes,
  cleanAwayMessage,
  isIdleForAutoAway,
} from "./autoAway.js";

test("parseAutoAwayMinutes clamps valid integers and falls back to default", () => {
  assert.equal(parseAutoAwayMinutes(""), DEFAULT_AUTO_AWAY_MINUTES);
  assert.equal(parseAutoAwayMinutes("abc"), DEFAULT_AUTO_AWAY_MINUTES);
  assert.equal(parseAutoAwayMinutes("0"), 1);
  assert.equal(parseAutoAwayMinutes("-5"), 1);
  assert.equal(parseAutoAwayMinutes("10"), 10);
  assert.equal(parseAutoAwayMinutes("9999"), 1440);
});

test("cleanAwayMessage strips line breaks and NUL, caps length, and falls back", () => {
  assert.equal(cleanAwayMessage(""), DEFAULT_AUTO_AWAY_MESSAGE);
  assert.equal(cleanAwayMessage("   \r\n  "), DEFAULT_AUTO_AWAY_MESSAGE);
  assert.equal(cleanAwayMessage("BRB\r\nlunch\0now"), "BRB  lunch now");
  assert.equal(cleanAwayMessage("x".repeat(500)).length, 400);
});

test("isIdleForAutoAway checks elapsed time against clamped minutes", () => {
  const start = 1_000_000;
  assert.equal(isIdleForAutoAway(start + 5 * 60_000 - 1, start, "5"), false);
  assert.equal(isIdleForAutoAway(start + 5 * 60_000, start, "5"), true);
  assert.equal(isIdleForAutoAway(start + 60_000, start, "0"), true);
});
