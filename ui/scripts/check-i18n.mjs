// Checks the interface code for translation mistakes:
// - t("key") / tp("key", n) with a key that English does not define
// - "${...}" inside an ordinary string, which is never interpolated (use a template literal)
// Run with `npm run check:i18n`.
import { parseAst } from "rollup/parseAst";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const en = JSON.parse(fs.readFileSync(path.join(dir, "i18n/locales/en.json"), "utf8")).messages;
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".js") && !f.endsWith(".test.js"));
let problems = 0;

function report(file, text) {
  console.log(`${file}: ${text}`);
  problems++;
}

function walk(node, file) {
  if (!node || typeof node.type !== "string") return;
  if (node.type === "Literal" && typeof node.value === "string" && /\$\{\s*(t|tp|escapeHtml)\(/.test(node.value)) {
    report(file, `\${...} inside a plain string: ${node.value.slice(0, 80)}`);
  }
  if (node.type === "CallExpression" && node.callee.type === "Identifier" && ["t", "tp"].includes(node.callee.name)) {
    const arg = node.arguments[0];
    if (arg?.type === "Literal" && typeof arg.value === "string") {
      const found = node.callee.name === "t" ? arg.value in en : ["one", "other"].some((s) => `${arg.value}.${s}` in en);
      if (!found) report(file, `unknown message key ${arg.value}`);
    }
  }
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach((child) => walk(child, file));
    else if (value && typeof value === "object") walk(value, file);
  }
}

for (const file of files) walk(parseAst(fs.readFileSync(path.join(dir, file), "utf8")), file);
console.log(problems ? `${problems} problem(s)` : "i18n check: clean");
process.exit(problems ? 1 : 0);
