import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const uiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(uiRoot, "src");

function collectJsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(fullPath));
    } else if (entry.isFile() && /\.(m?js)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

const files = [
  ...collectJsFiles(srcDir),
  path.join(uiRoot, "vite.config.js"),
];

let failed = 0;
for (const file of files) {
  const res = spawnSync(process.execPath, ["--check", file], {
    encoding: "utf8",
  });
  if (res.status !== 0) {
    failed++;
    console.error(`Syntax error in ${path.relative(uiRoot, file)}:\n${res.stderr}`);
  }
}

if (failed > 0) {
  process.exit(1);
}
console.log(`Lint check passed (${files.length} files).`);
