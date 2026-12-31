import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "vite";

// The browser tests run the plain source. Only a minified build shows whether the work is still in it.
test("the probe still does its work in a minified build", async () => {
  const [{ output }] = await build({
    configFile: false,
    logLevel: "silent",
    build: { write: false, minify: "esbuild", lib: { entry: fileURLToPath(new URL("./cpuProbe.js", import.meta.url)), formats: ["es"] } },
  });
  const { cpuProbeMs } = await import(`data:text/javascript,${encodeURIComponent(output[0].code)}`);
  const sqrt = Math.sqrt;
  let calls = 0;
  Math.sqrt = (x) => { calls++; return sqrt(x); };
  let ms;
  try { ms = cpuProbeMs(); } finally { Math.sqrt = sqrt; }
  assert.ok(calls > 1000, `${calls} steps of work`);
  assert.ok(ms > 0);
});
