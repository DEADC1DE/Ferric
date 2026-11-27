// Ferric i18n: a small translation layer with no dependencies.
//
// - `t("key", { name: "x" })` looks the key up in the active language, then in English, then
//   falls back to the key itself. `{name}` placeholders are filled from the params.
// - `tp("key", count, params)` picks a plural form (`key.one`, `key.other`, ...) with
//   Intl.PluralRules and adds `{count}` to the params.
// - Static markup carries `data-i18n`, `data-i18n-title`, `data-i18n-placeholder` and
//   `data-i18n-aria-label` attributes; `applyI18n(root)` fills them in.
//
// To add a language, copy `locales/en.js`, translate the values, and register the file in
// LOCALES below. Missing keys fall back to English, so a partial translation is fine.

import en from "./locales/en.js";
import de from "./locales/de.js";
import { BACKEND_ERRORS } from "./backendErrors.js";

const LOCALES = { en, de };
const FALLBACK = "en";
const STORAGE_KEY = "ferric-lang";
const AUTO = "auto";

let activeCode = FALLBACK;
let activeMessages = LOCALES[FALLBACK].messages;
let pluralRules = new Intl.PluralRules(FALLBACK);
const listeners = new Set();

function readStoredChoice() {
  try {
    return localStorage.getItem(STORAGE_KEY) || AUTO;
  } catch {
    return AUTO;
  }
}

/** Picks the best supported language for a list of BCP 47 tags, or the fallback. */
export function matchLanguage(tags) {
  for (const tag of tags || []) {
    const lower = String(tag || "").toLowerCase();
    if (LOCALES[lower]) return lower;
    const base = lower.split("-")[0];
    if (LOCALES[base]) return base;
  }
  return FALLBACK;
}

function systemLanguages() {
  if (typeof navigator === "undefined") return [];
  return navigator.languages?.length ? navigator.languages : [navigator.language];
}

/** The stored choice: a language code or "auto" (follow the system language). */
export function getLanguageChoice() {
  const saved = readStoredChoice();
  return saved === AUTO || LOCALES[saved] ? saved : AUTO;
}

/** The language in use right now (never "auto"). */
export function getLanguage() {
  return activeCode;
}

/** `[{ code, name }]` for the language picker; names are written in their own language. */
export function getAvailableLanguages() {
  return Object.entries(LOCALES).map(([code, locale]) => ({ code, name: locale.name }));
}

function interpolate(text, params) {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name) => (name in params ? String(params[name]) : whole));
}

function translateKnown(text) {
  for (const [pattern, name, names] of BACKEND_ERRORS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const params = {};
    names.forEach((param, i) => {
      // An operating system detail like "the file or folder does not exist." has its own entry.
      params[param] = param === "detail" ? translateKnown(match[i + 1]) : match[i + 1];
    });
    return t(`err.${name}`, params);
  }
  return text;
}

/** True when `key` exists in the active language or in English. */
export function has(key) {
  return activeMessages[key] !== undefined || LOCALES[FALLBACK].messages[key] !== undefined;
}

export function t(key, params) {
  const text = activeMessages[key] ?? LOCALES[FALLBACK].messages[key];
  return interpolate(text === undefined ? key : text, params);
}

/** Plural-aware lookup: tries `key.<category>` for the active language, then `key.other`. */
export function tp(key, count, params) {
  const category = pluralRules.select(count);
  const merged = { count, ...params };
  for (const suffix of [category, "other"]) {
    const full = `${key}.${suffix}`;
    if (activeMessages[full] !== undefined || LOCALES[FALLBACK].messages[full] !== undefined) {
      return t(full, merged);
    }
  }
  return key;
}

export function formatDateTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  return date.toLocaleString(activeCode);
}

export function formatTime(value, options) {
  const date = value instanceof Date ? value : new Date(value);
  return date.toLocaleTimeString(activeCode, options);
}

/** Fills the `data-i18n*` attributes below `root`. */
export function applyI18n(root = document) {
  if (!root?.querySelectorAll) return;
  for (const el of root.querySelectorAll("[data-i18n]")) {
    el.textContent = t(el.getAttribute("data-i18n"));
  }
  for (const attr of ["title", "placeholder", "aria-label"]) {
    const marker = `data-i18n-${attr}`;
    for (const el of root.querySelectorAll(`[${marker}]`)) {
      el.setAttribute(attr, t(el.getAttribute(marker)));
    }
  }
}

function activate(code) {
  const locale = LOCALES[code] || LOCALES[FALLBACK];
  activeCode = LOCALES[code] ? code : FALLBACK;
  activeMessages = locale.messages;
  pluralRules = new Intl.PluralRules(activeCode);
  if (typeof document !== "undefined") {
    document.documentElement.lang = activeCode;
    document.documentElement.dir = locale.dir === "rtl" ? "rtl" : "ltr";
  }
}

/**
 * Switches the language. `choice` is a language code or "auto". The choice is stored unless
 * `persist` is false. Registered listeners run afterwards so the interface can redraw.
 */
export function setLanguage(choice, persist = true) {
  const wanted = choice === AUTO || LOCALES[choice] ? choice : AUTO;
  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEY, wanted);
    } catch { }
  }
  activate(wanted === AUTO ? matchLanguage(systemLanguages()) : wanted);
  for (const listener of listeners) {
    try {
      listener(activeCode);
    } catch (err) {
      console.error("i18n listener failed", err);
    }
  }
}

/** Calls `callback(code)` after every language change. Returns an unsubscribe function. */
export function onLanguageChange(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

/**
 * Shows a backend error in the active language. Backend errors arrive as plain strings:
 * - A coded error is `i18n` followed by a JSON object `{"c": "code", "p": {params}, "m": "English
 *   text"}`. It uses the message `err.<code>`, or the English text when that key is missing.
 * - Any other message is matched against the known English wordings in backendErrors.js.
 * A message nobody recognises is returned unchanged.
 */
export function translateBackend(message) {
  const text = typeof message === "string" ? message : message?.message ?? String(message ?? "");
  if (!text.startsWith("i18n{")) return translateKnown(text);
  try {
    const coded = JSON.parse(text.slice(4));
    const key = `err.${coded.c}`;
    const known = activeMessages[key] !== undefined || LOCALES[FALLBACK].messages[key] !== undefined;
    return known ? t(key, coded.p) : interpolate(coded.m || key, coded.p);
  } catch {
    return text;
  }
}

// Start with the stored choice so t() works before the interface is mounted.
setLanguage(readStoredChoice(), false);
