import test from "node:test";
import assert from "node:assert/strict";
import { buildPlayArgs, wantsClipboard, baseName } from "./playArgs.js";

const base = { source: "file", mode: "msg", target: "", file: "poem.txt", delay: 1000, lines: "all" };

test("a plain play is the file and the delay, to the active window", () => {
  assert.deepEqual(buildPlayArgs(base), { args: ["poem.txt", "1000"] });
});

test("the options become the switches of /play", () => {
  const r = buildPlayArgs({ ...base, target: "#room", priority: true, echo: true, mode: "notice", lines: "from", lineValue: "9", delay: 250 });
  assert.deepEqual(r, { args: ["-p", "-e", "-n", "-f9", "#room", "poem.txt", "250"] });
  assert.deepEqual(buildPlayArgs({ ...base, mode: "commands", lines: "random" }).args, ["-c", "-r", "poem.txt", "1000"]);
  assert.deepEqual(buildPlayArgs({ ...base, mode: "status" }).args, ["-s", "poem.txt", "1000"]);
  assert.deepEqual(buildPlayArgs({ ...base, lines: "line", lineValue: "25" }).args, ["-l25", "poem.txt", "1000"]);
  assert.deepEqual(buildPlayArgs({ ...base, lines: "topic", lineValue: "help1" }).args, ["-thelp1", "poem.txt", "1000"]);
});

test("the alias comes after the switches and before the target", () => {
  const r = buildPlayArgs({ ...base, mode: "alias", alias: "shout", target: "#room" });
  assert.deepEqual(r.args, ["-a", "shout", "#room", "poem.txt", "1000"]);
});

test("a file name with spaces is quoted, and the clipboard needs no file", () => {
  assert.deepEqual(buildPlayArgs({ ...base, file: "C:\\my files\\a b.txt" }).args, ['"C:\\my files\\a b.txt"', "1000"]);
  assert.deepEqual(buildPlayArgs({ ...base, source: "clipboard", file: "", target: "bob" }).args, ["-b", "bob", "1000"]);
});

test("what is missing or wrong is named by a message key", () => {
  assert.equal(buildPlayArgs({ ...base, file: "  " }).error, "play.needFile");
  assert.equal(buildPlayArgs({ ...base, lines: "line", lineValue: "0" }).error, "play.needLine");
  assert.equal(buildPlayArgs({ ...base, lines: "from", lineValue: "x" }).error, "play.needLine");
  assert.equal(buildPlayArgs({ ...base, lines: "topic", lineValue: "" }).error, "play.needTopic");
  assert.equal(buildPlayArgs({ ...base, lines: "topic", lineValue: "a b" }).error, "play.topicSpaces");
  assert.equal(buildPlayArgs({ ...base, mode: "alias", alias: "" }).error, "play.needAlias");
  assert.equal(buildPlayArgs({ ...base, target: "a b" }).error, "play.needTarget");
  assert.equal(buildPlayArgs({ ...base, delay: -5 }).error, "play.needDelay");
  assert.equal(buildPlayArgs({ ...base, delay: "" }).args.at(-1), "1000");
  assert.equal(buildPlayArgs({ ...base, delay: 99_999_999 }).args.at(-1), "3600000");
});

test("a typed /play asks for the clipboard with -b among its switches", () => {
  assert.equal(wantsClipboard(["-b", "#room"]), true);
  assert.equal(wantsClipboard(["-pbn", "bob", "500"]), true);
  assert.equal(wantsClipboard(["-cpq5m1", "info.txt", "1000"]), false);
  assert.equal(wantsClipboard(["-tbook", "file.txt"]), false);
  assert.equal(wantsClipboard(["info.txt"]), false);
  assert.equal(wantsClipboard([]), false);
});

test("baseName keeps the last part of a path", () => {
  assert.equal(baseName("C:\\music\\poem.txt"), "poem.txt");
  assert.equal(baseName("/home/a/poem.txt"), "poem.txt");
  assert.equal(baseName("poem.txt"), "poem.txt");
  assert.equal(baseName("clipboard"), "clipboard");
});
