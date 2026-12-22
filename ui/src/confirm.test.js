import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

// In the app window.confirm answers with a promise. Without await every question counts as "yes".
test("every confirmation question is awaited", () => {
  const dir = new URL("./", import.meta.url);
  const unawaited = readdirSync(dir, { recursive: true })
    .filter((name) => name.endsWith(".js") && !name.endsWith(".test.js"))
    .flatMap((name) => readFileSync(new URL(name.replaceAll("\\", "/"), dir), "utf8").split("\n")
      .map((line, i) => [`${name}:${i + 1}`, line])
      .filter(([, line]) => /(?<!await )window\.confirm\(/.test(line))
      .map(([where]) => where));
  assert.deepEqual(unawaited, []);
});
