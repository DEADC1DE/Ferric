import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BACKEND_ERRORS } from "./backendErrors.js";
import { t, tp, has, setLanguage, getLanguage, getLanguageChoice, matchLanguage, translateBackend, getAvailableLanguages, validateLocale, registerLocale, languageTemplate } from "./index.js";

// Every file in locales/ is checked, so a new built-in language is covered without editing this test.
const localesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "locales");
const LOCALES = {};
for (const file of fs.readdirSync(localesDir).filter((f) => f.endsWith(".json"))) {
  LOCALES[file.replace(/\.json$/, "")] = JSON.parse(fs.readFileSync(path.join(localesDir, file), "utf8"));
}
const en = LOCALES.en;
const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test("every file in locales/ is registered and named after its code", () => {
  const registered = getAvailableLanguages().filter((l) => l.builtIn).map((l) => l.code).sort();
  assert.deepEqual(Object.keys(LOCALES).sort(), registered, "add the new file to LOCALES in index.js");
  for (const [name, locale] of Object.entries(LOCALES)) assert.equal(locale.code, name);
});

test("every language has the keys of English and no others", () => {
  const base = Object.keys(en.messages);
  for (const [code, locale] of Object.entries(LOCALES)) {
    if (code === "en") continue;
    const keys = new Set(Object.keys(locale.messages));
    assert.deepEqual(base.filter((k) => !keys.has(k)), [], `${code}: keys missing`);
    assert.deepEqual([...keys].filter((k) => !(k in en.messages)), [], `${code}: keys not in English`);
  }
});

test("translations keep the placeholders of the English text", () => {
  for (const [code, locale] of Object.entries(LOCALES)) {
    for (const [key, text] of Object.entries(locale.messages)) {
      assert.deepEqual(placeholders(text), placeholders(en.messages[key]), `${code}: ${key}`);
    }
  }
});

test("no message is empty", () => {
  for (const [code, locale] of Object.entries(LOCALES)) {
    for (const [key, text] of Object.entries(locale.messages)) {
      assert.ok(typeof text === "string" && text.length > 0, `${code}: ${key}`);
    }
  }
});

test("t() fills placeholders, falls back to English and then to the key", () => {
  setLanguage("en", false);
  assert.equal(t("msg.join", { nick: "Ann", channel: "#x" }), "Ann has joined #x");
  assert.equal(t("no.such.key"), "no.such.key");
  assert.equal(t("msg.join", { nick: "Ann" }), "Ann has joined {channel}");
  setLanguage("de", false);
  assert.equal(t("msg.join", { nick: "Ann", channel: "#x" }), "Ann hat #x betreten");
  assert.equal(getLanguage(), "de");
  setLanguage("en", false);
});

test("tp() picks the plural form", () => {
  setLanguage("en", false);
  assert.equal(tp("sm.count", 1), "1 server");
  assert.equal(tp("sm.count", 3), "3 servers");
  setLanguage("en", false);
});

test("language matching follows the system list, then the base language", () => {
  assert.equal(matchLanguage(["de-AT", "en"]), "de");
  assert.equal(matchLanguage(["fr", "de-CH"]), "de");
  assert.equal(matchLanguage(["fr"]), "en");
  assert.equal(matchLanguage([]), "en");
});

test("backend errors are translated by their English wording", () => {
  setLanguage("de", false);
  assert.equal(translateBackend("Network 'libera' not found"), "Netzwerk 'libera' ist nicht verbunden");
  assert.equal(translateBackend(new Error("Identd port must be 1-65535")), "Der Identd-Port muss zwischen 1 und 65535 liegen");
  assert.equal(
    translateBackend("Cannot open a.mrc: the file or folder does not exist."),
    "a.mrc kann nicht geöffnet werden: Die Datei oder der Ordner existiert nicht.",
  );
  assert.equal(translateBackend("Feed is larger than 512 KiB"), "Der Feed ist größer als 512 KiB");
  // Unknown messages stay as they are.
  assert.equal(translateBackend("os error 13: permission denied"), "os error 13: permission denied");
  setLanguage("en", false);
  assert.equal(translateBackend("Network 'libera' not found"), "Network 'libera' is not connected");
});

test("coded backend errors use the message key and fall back to the English text", () => {
  setLanguage("en", false);
  const coded = (c, p, m) => `i18n${JSON.stringify({ c, p, m })}`;
  assert.equal(translateBackend(coded("netNotFound", { id: "x" }, "Network 'x' not found")), "Network 'x' is not connected");
  assert.equal(translateBackend(coded("future", { a: "1" }, "Something {a}")), "Something 1");
  assert.equal(translateBackend("i18n{broken"), "i18n{broken");
});

test("every backend pattern has a message that uses its parameters", () => {
  for (const [pattern, name, params] of BACKEND_ERRORS) {
    const key = `err.${name}`;
    assert.ok(has(key), `missing ${key}`);
    for (const param of params) assert.ok(en.messages[key].includes(`{${param}}`), `${key}: {${param}} unused`);
    assert.equal(new RegExp(pattern.source).test(""), false, `${key} matches the empty string`);
  }
});

test("a language file is checked before it is used", () => {
  const file = (messages, extra = {}) => JSON.stringify({ code: "fr", name: "Français", messages, ...extra });
  const ok = validateLocale(file({ "msg.join": "{nick} a rejoint {channel}", "no.such.key": "x" }));
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.dropped, 1);
  assert.deepEqual(ok.locale.messages, { "msg.join": "{nick} a rejoint {channel}" });

  const refused = (text) => validateLocale(text).locale === null;
  assert.ok(refused("{"), "not JSON");
  assert.ok(refused(file({}, { code: "de" })), "built-in code");
  assert.ok(refused(file({}, { code: "../x" })), "bad code");
  assert.ok(refused(file({}, { name: "<b>x</b>" })), "markup in the name");
  assert.ok(refused(file({ "msg.join": "<img src=x onerror=alert(1)> {nick} {channel}" })), "markup English does not have");
  assert.ok(refused(file({ "msg.join": "{nick} a rejoint" })), "placeholder missing");
  assert.ok(refused("x".repeat(1_000_001)), "too large");
  const usage = Object.entries(en.messages).find(([, v]) => v.includes("<"));
  assert.ok(!refused(file({ [usage[0]]: usage[1] })), "< allowed where English has it");
});

test("a registered language is offered with its share of translated messages", () => {
  const { locale } = validateLocale(JSON.stringify({ code: "fr", name: "Français", messages: { "msg.join": "{nick} a rejoint {channel}" } }));
  registerLocale(locale);
  const fr = getAvailableLanguages().find((l) => l.code === "fr");
  assert.ok(fr && !fr.builtIn && fr.complete > 0 && fr.complete < 0.01);
  setLanguage("fr", false);
  assert.equal(t("msg.join", { nick: "Ann", channel: "#x" }), "Ann a rejoint #x");
  assert.equal(t("sm.title"), en.messages["sm.title"], "missing keys fall back to English");
  setLanguage("en", false);
  assert.equal(JSON.parse(languageTemplate()).messages["msg.join"], en.messages["msg.join"]);
});

test("without a stored choice the interface is English", () => {
  try { localStorage.removeItem("ferric-lang"); } catch { }
  assert.equal(getLanguageChoice(), "en");
});
