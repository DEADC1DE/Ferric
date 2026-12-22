import { escapeHtml } from "./utils/ircColors.js";
import { t } from "./i18n/index.js";

const STORAGE_SCHEMES_KEY = "ferric-color-schemes";
const STORAGE_ACTIVE_SCHEME_KEY = "ferric-active-color-scheme";

export const DEFAULT_SCHEME_4400 = {
  name: "4400",
  colors: {
    action: "#00fc00",
    background: "#000000",
    editbox: "#ffffff",
    editbox_bg: "#000000",
    highlight: "#00ffff",
    info: "#c8c8c8",
    join: "#40ff40",
    listbox: "#ffffff",
    listbox_bg: "#000000",
    normal: "#ffffff",
    notice: "#e0e0e0",
    own: "#ffffff",
    part: "#b8b8b8",
    quit: "#ff4d4d",
    topic: "#d0d0d0",
    treebar: "#ffffff",
    treebar_bg: "#000000",
    accent: "#78c4ff",
  }
};

export const DEFAULT_SCHEME_CLASSIC = {
  name: "Classic",
  colors: {
    action: "#7f0000",
    background: "#ffffff",
    editbox: "#000000",
    editbox_bg: "#ffffff",
    highlight: "#ff0000",
    info: "#00007f",
    join: "#009300",
    listbox: "#000000",
    listbox_bg: "#ffffff",
    normal: "#000000",
    notice: "#7f0000",
    own: "#000000",
    part: "#7f0000",
    quit: "#00007f",
    topic: "#00007f",
    treebar: "#000000",
    treebar_bg: "#ffffff",
    accent: "#35689d",
  }
};

export const DEFAULT_SCHEME_DARK = {
  name: "Dark",
  colors: {
    ...DEFAULT_SCHEME_4400.colors,
    action: "#40ff40",
    highlight: "#78c4ff",
    join: "#40ff40",
  }
};

export const DEFAULT_SCHEME_MODERN_DARK = {
  name: "Modern Dark",
  colors: {
    action: "#ff93a4",
    background: "#1a1b1e",
    editbox: "#d3d6db",
    editbox_bg: "#232428",
    highlight: "#fb923c",
    info: "#a0a4ac",
    join: "#6ccb5f",
    listbox: "#d3d6db",
    listbox_bg: "#17181b",
    normal: "#d3d6db",
    notice: "#ccafff",
    own: "#d3d6db",
    part: "#8b9099",
    quit: "#f07a8c",
    topic: "#a0a4ac",
    treebar: "#a0a4ac",
    treebar_bg: "#17181b",
    accent: "#fb923c",
  }
};

export const DEFAULT_SCHEME_MODERN_LIGHT = {
  name: "Modern Light",
  colors: {
    action: "#a52752",
    background: "#fbfbfb",
    editbox: "#1d1d1f",
    editbox_bg: "#efeff1",
    highlight: "#c2410c",
    info: "#5b5d63",
    join: "#107c10",
    listbox: "#1d1d1f",
    listbox_bg: "#eeeef0",
    normal: "#1d1d1f",
    notice: "#7853b3",
    own: "#1d1d1f",
    part: "#686a71",
    quit: "#a52752",
    topic: "#5b5d63",
    treebar: "#5b5d63",
    treebar_bg: "#eeeef0",
    accent: "#c2410c",
  }
};

// Nachtglas keeps its glass surfaces; only its text colors differ from Modern Dark.
const SCHEME_NACHTGLAS = {
  name: "Nachtglas",
  colors: {
    ...DEFAULT_SCHEME_MODERN_DARK.colors,
    editbox: "#f8f7f5",
    highlight: "#f0b09a",
    info: "#d2d4d7",
    listbox: "#dddcda",
    normal: "#f8f7f5",
    own: "#f2dfa2",
    part: "#d2d4d7",
    topic: "#d2d4d7",
    treebar: "#cfcecd",
  }
};

// Only colors the app really paints are shown in the editor.
const TOKEN_GROUPS = [
  { id: "chat", labelKey: "colors.groupChat", tokens: ["background", "normal", "own", "info", "highlight"] },
  { id: "events", labelKey: "colors.groupEvents", tokens: ["action", "notice", "join", "part", "quit", "topic"] },
  { id: "sidebar", labelKey: "colors.groupSidebar", tokens: ["treebar_bg", "treebar"] },
  { id: "nicklist", labelKey: "colors.groupNicklist", tokens: ["listbox_bg", "listbox"] },
  { id: "input", labelKey: "colors.groupInput", tokens: ["editbox_bg", "editbox"] },
  { id: "app", labelKey: "colors.groupApp", tokens: ["accent"] },
];
const TOKEN_KEYS = TOKEN_GROUPS.flatMap((group) => group.tokens);

// Surfaces whose look switches from the theme default to scheme colors only when
// one of their own colors differs from the theme default. Editing another color
// (for example just the chat background) must leave these panels alone.
const PANEL_COLOR_KEYS = {
  sidebar: ["treebar", "treebar_bg"],
  nicklist: ["listbox", "listbox_bg"],
  input: ["editbox", "editbox_bg"],
};

const THEME_ACCENTS = {
  nachtglas: { dark: "#f7bda9" },
  "modern-fluent": { dark: "#fb923c", light: "#c2410c" },
  fluent: { dark: "#5cc8ff", light: "#0067c0" },
  classic: { dark: "#78c4ff", light: "#35689d" },
};

const THEME_PALETTE_VARS = [
  "--accent", "--text", "--muted", "--dim", "--stamp", "--paper", "--sidebar", "--field",
  "--chrome", "--blue", "--green", "--red", "--warning", "--action", "--hl-bg", "--hl-bar",
  "--ev-join", "--ev-quit", "--tree-unread", "--tree-highlight", "--nick-op", "--nick-voice",
  "--nick-half", "--nick-self"
];

let colorSchemes = {};
// The schemes as they were when the dialog opened. Cancel, Escape and closing put them back.
let snapshotSchemes = null;
let snapshotActiveScheme = null;
// "" means no saved choice: the colors are the default of the current theme and style.
let activeSchemeName = "";
let autoCreatedScheme = null;
let selectedToken = "background";
let draftColors = {};
let snapshotColors = {};
let snapshotColorsScheme = "";
let themePalette = [];
let isOpen = false;
let onColorsChangedCallback = null;

export function setOnColorsChanged(cb) {
  onColorsChangedCallback = cb;
}

function normalizeHex(value) {
  if (typeof value !== "string") return null;
  let v = value.trim();
  if (/^[0-9a-f]{3}$/i.test(v) || /^[0-9a-f]{6}$/i.test(v)) v = "#" + v;
  if (/^#[0-9a-f]{3}$/i.test(v)) v = "#" + v.slice(1).split("").map((c) => c + c).join("");
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  return null;
}

function themeAccent() {
  const { style, theme, glass } = document.documentElement.dataset;
  const table = THEME_ACCENTS[glass ? "nachtglas" : style] || THEME_ACCENTS.classic;
  return theme === "light" ? table.light : table.dark;
}

/** The built-in colors of a theme and style, untouched by edits to the saved schemes. */
function themeScheme() {
  const { theme, style, glass } = document.documentElement.dataset;
  const base = glass ? SCHEME_NACHTGLAS : style === "modern-fluent"
    ? (theme === "light" ? DEFAULT_SCHEME_MODERN_LIGHT : DEFAULT_SCHEME_MODERN_DARK)
    : (theme === "light" ? DEFAULT_SCHEME_CLASSIC : DEFAULT_SCHEME_4400);
  return { name: base.name, colors: { ...base.colors, accent: themeAccent() } };
}

function withDefaults(colors) {
  const base = themeScheme().colors;
  const result = {};
  for (const key of TOKEN_KEYS) {
    result[key] = normalizeHex(colors && colors[key]) || base[key];
  }
  return result;
}

function defaultSchemes() {
  const copy = (scheme) => ({ name: scheme.name, colors: { ...scheme.colors } });
  return {
    "4400": copy(DEFAULT_SCHEME_4400),
    "Classic": copy(DEFAULT_SCHEME_CLASSIC),
    "Dark": copy(DEFAULT_SCHEME_DARK),
    "Modern Dark": copy(DEFAULT_SCHEME_MODERN_DARK),
    "Modern Light": copy(DEFAULT_SCHEME_MODERN_LIGHT),
  };
}

function cloneSchemes(source) {
  const out = {};
  for (const [name, scheme] of Object.entries(source || {})) {
    out[name] = { name: scheme.name || name, colors: { ...(scheme.colors || {}) } };
  }
  return out;
}

export function initColorSchemes() {
  try {
    const saved = localStorage.getItem(STORAGE_SCHEMES_KEY);
    if (saved) colorSchemes = JSON.parse(saved) || {};
  } catch { }

  if (!colorSchemes || Object.keys(colorSchemes).length === 0) {
    colorSchemes = defaultSchemes();
  } else {
    const defaults = defaultSchemes();
    for (const name of Object.keys(defaults)) {
      if (!colorSchemes[name]) colorSchemes[name] = defaults[name];
    }
  }

  try {
    const savedActive = localStorage.getItem(STORAGE_ACTIVE_SCHEME_KEY);
    if (savedActive && colorSchemes[savedActive]) {
      activeSchemeName = savedActive;
    }
  } catch { }

  applyActiveColorScheme();
}

export function followThemeScheme() {
  if (activeSchemeName || !Object.keys(colorSchemes).length) return;
  applyActiveColorScheme();
}

export function getActiveSchemeName() {
  return activeSchemeName || t("colors.themeDefault");
}

export function getActiveColorScheme() {
  return activeSchemeName ? colorSchemes[activeSchemeName] || DEFAULT_SCHEME_4400 : themeScheme();
}

function panelAuto(colors) {
  const base = themeScheme().colors;
  const result = {};
  for (const [panel, keys] of Object.entries(PANEL_COLOR_KEYS)) {
    result[panel] = keys.every((key) => (colors[key] || base[key]) === base[key]);
  }
  return result;
}

function applyColors(colors) {
  const root = document.documentElement;
  const auto = panelAuto(colors);
  for (const [panel, untouched] of Object.entries(auto)) {
    root.toggleAttribute(`data-auto-${panel}`, untouched);
  }
  for (const key of TOKEN_KEYS) {
    const value = colors[key];
    if (value) root.style.setProperty(`--col-${key.replace(/_/g, "-")}`, value);
  }
  if (colors.accent) root.style.setProperty("--accent", colors.accent);
  else root.style.removeProperty("--accent");
}

export function applyActiveColorScheme() {
  const scheme = getActiveColorScheme();
  if (!scheme || !scheme.colors) return;
  const base = themeScheme().colors;
  const raw = scheme.colors;
  const effective = {};
  for (const key of TOKEN_KEYS) effective[key] = normalizeHex(raw[key]) || base[key];
  document.documentElement.toggleAttribute("data-auto-scheme", !activeSchemeName);
  applyColors(effective);
  if (onColorsChangedCallback) onColorsChangedCallback();
}

function previewDraft() {
  document.documentElement.toggleAttribute("data-auto-scheme", !activeSchemeName);
  applyColors(withDefaults(draftColors));
}

export function isColorsModalOpen() {
  return isOpen;
}

function rgbToHex(value) {
  const hex = normalizeHex(value);
  if (hex) return hex;
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/.exec(String(value || "").trim());
  if (!m) return null;
  const alpha = m[4] === undefined ? 1 : parseFloat(m[4]);
  if (alpha === 0) return null;
  return "#" + [m[1], m[2], m[3]].map((n) => Math.round(Number(n)).toString(16).padStart(2, "0")).join("");
}

function readThemePalette() {
  const root = document.documentElement;
  const hadAccent = root.style.getPropertyValue("--accent");
  if (hadAccent) root.style.removeProperty("--accent");
  const probe = document.createElement("span");
  probe.style.cssText = "display:none;position:absolute;pointer-events:none;";
  document.body.appendChild(probe);
  const out = [];
  const seen = new Set();
  for (const name of THEME_PALETTE_VARS) {
    probe.style.color = `var(${name})`;
    const hex = rgbToHex(getComputedStyle(probe).color);
    if (hex && !seen.has(hex)) {
      seen.add(hex);
      out.push(hex);
    }
  }
  probe.remove();
  if (hadAccent) root.style.setProperty("--accent", hadAccent);
  return out;
}

export function openColorsModal() {
  isOpen = true;
  snapshotSchemes = cloneSchemes(colorSchemes);
  snapshotActiveScheme = activeSchemeName;
  autoCreatedScheme = null;
  if (!TOKEN_KEYS.includes(selectedToken)) selectedToken = "background";
  draftColors = withDefaults(getActiveColorScheme().colors);
  snapshotColors = { ...draftColors };
  snapshotColorsScheme = activeSchemeName;
  themePalette = readThemePalette();
  renderColorsModal();
}

export function closeColorsModal({ keepChanges = false } = {}) {
  if (!keepChanges && snapshotSchemes) {
    colorSchemes = snapshotSchemes;
    activeSchemeName = snapshotActiveScheme;
  }
  snapshotSchemes = null;
  autoCreatedScheme = null;
  isOpen = false;
  if (!keepChanges) applyActiveColorScheme();
  const container = document.getElementById("modal-container");
  if (container) container.innerHTML = "";
}

function nextSchemeName() {
  let n = Object.keys(colorSchemes).length + 1;
  let name = t("colors.defaultName", { n });
  while (colorSchemes[name]) {
    n++;
    name = t("colors.defaultName", { n });
  }
  return name;
}

function ensureSchemeForEdit() {
  if (activeSchemeName) return;
  const name = nextSchemeName();
  colorSchemes[name] = { name, colors: { ...draftColors } };
  activeSchemeName = name;
  autoCreatedScheme = name;
}

function setDraftColor(key, raw) {
  const color = normalizeHex(raw);
  if (!color) return false;
  ensureSchemeForEdit();
  draftColors[key] = color;
  previewDraft();
  return true;
}

function syncDetailFields(container) {
  const value = draftColors[selectedToken] || "";
  const picker = container.querySelector("#colors-picker");
  if (picker && normalizeHex(value)) picker.value = normalizeHex(value);
  const hex = container.querySelector("#colors-hex");
  if (hex && document.activeElement !== hex) hex.value = value.replace(/^#/, "");
  const detailSwatch = container.querySelector(".ce-detail-swatch");
  if (detailSwatch) detailSwatch.style.background = value;
  const baseColors = themeScheme().colors;
  const dirty = value !== (baseColors[selectedToken] || value);
  const title = container.querySelector(".ce-detail-title");
  if (title) {
    const badge = title.querySelector(".ce-badge");
    if (dirty && !badge) {
      const span = document.createElement("span");
      span.className = "ce-badge";
      span.textContent = t("colors.changed");
      title.appendChild(span);
    } else if (!dirty && badge) {
      badge.remove();
    }
  }
  const resetItem = container.querySelector("#btn-colors-reset-item");
  if (resetItem) resetItem.disabled = !dirty;
  container.querySelectorAll(".ce-nav-item").forEach((el) => {
    if (el.dataset.token !== selectedToken) return;
    const swatch = el.querySelector(".ce-nav-swatch");
    if (swatch) swatch.style.background = value;
    const dot = el.querySelector(".ce-nav-dot");
    if (dirty && !dot) {
      const mark = document.createElement("span");
      mark.className = "ce-nav-dot";
      mark.title = t("colors.changed");
      el.appendChild(mark);
    } else if (!dirty && dot) {
      dot.remove();
    }
  });
  container.querySelectorAll(".ce-swatch").forEach((el) => {
    el.classList.toggle("is-current", (el.dataset.color || "").toLowerCase() === value.toLowerCase());
  });
  const preview = container.querySelector(".ce-preview");
  if (preview) {
    const auto = panelAuto(withDefaults(draftColors));
    for (const [panel, untouched] of Object.entries(auto)) {
      preview.toggleAttribute(`data-auto-${panel}`, untouched);
    }
  }
  const select = container.querySelector("#colors-scheme-select");
  if (select && activeSchemeName && select.value !== activeSchemeName) {
    if (![...select.options].some((option) => option.value === activeSchemeName)) {
      const option = document.createElement("option");
      option.value = activeSchemeName;
      option.textContent = activeSchemeName;
      select.appendChild(option);
    }
    select.value = activeSchemeName;
  }
  const del = container.querySelector("#btn-color-scheme-delete");
  if (del) del.disabled = !activeSchemeName || Object.keys(colorSchemes).length <= 1;
}

export function renderColorsModal() {
  const container = document.getElementById("modal-container");
  if (!container || !isOpen) return;

  const baseColors = themeScheme().colors;
  const schemeOptions = [
    `<option value="" ${activeSchemeName ? "" : "selected"}>${escapeHtml(t("colors.themeDefault"))}</option>`,
    ...Object.keys(colorSchemes).map((name) => `<option value="${escapeHtml(name)}" ${name === activeSchemeName ? "selected" : ""}>${escapeHtml(name)}</option>`)
  ].join("");

  const navGroups = TOKEN_GROUPS.map((group) => {
    const items = group.tokens.map((key) => {
      const colorValue = draftColors[key] || baseColors[key] || "#000000";
      const changed = (draftColors[key] || baseColors[key]) !== baseColors[key];
      return `<button type="button" class="ce-nav-item${key === selectedToken ? " is-selected" : ""}" data-token="${key}">
        <span class="ce-nav-swatch" style="background:${escapeHtml(colorValue)}"></span>
        <span class="ce-nav-label">${escapeHtml(t(`colors.token.${key}`))}</span>
        ${changed ? `<span class="ce-nav-dot" title="${escapeHtml(t("colors.changed"))}"></span>` : ""}
      </button>`;
    }).join("");
    return `<div class="ce-nav-group"><div class="ce-nav-heading">${escapeHtml(t(group.labelKey))}</div>${items}</div>`;
  }).join("");

  const value = draftColors[selectedToken] || baseColors[selectedToken] || "#000000";
  const baseValue = baseColors[selectedToken] || value;
  const dirty = value !== baseValue;
  const pickerValue = normalizeHex(value) || "#000000";
  const swatches = themePalette.map((color) => `<button type="button" class="ce-swatch${color === value.toLowerCase() ? " is-current" : ""}" data-color="${color}" style="background:${color}" aria-label="${color}" title="${color}"></button>`).join("");
  const previewAuto = panelAuto(withDefaults(draftColors));
  const sample = (key) => escapeHtml(t(`colors.${key}`));

  const previewHtml = `<div class="ce-preview"${previewAuto.sidebar ? " data-auto-sidebar" : ""}${previewAuto.nicklist ? " data-auto-nicklist" : ""}${previewAuto.input ? " data-auto-input" : ""}>
    <div class="cep-sidebar" data-preview-token="treebar_bg">
      <div class="cep-net" data-preview-token="treebar">Libera</div>
      <div class="cep-chan is-active"><span class="cep-accent" data-preview-token="accent"></span><span data-preview-token="treebar">#ferric</span></div>
      <div class="cep-chan" data-preview-token="treebar">#irc</div>
      <div class="cep-chan" data-preview-token="treebar">#rust</div>
    </div>
    <div class="cep-chat" data-preview-token="background">
      <div class="cep-topic" data-preview-token="topic"><strong>Topic</strong><span>${sample("sample.topic")}</span></div>
      <div class="cep-log">
        <div class="cep-row"><span class="cep-time" data-preview-token="info">20:41</span> <span class="cep-info" data-preview-token="info">${sample("sample.connected")}</span></div>
        <div class="cep-row"><span class="cep-time" data-preview-token="info">20:41</span> <span class="cep-join" data-preview-token="join">${sample("sample.join")}</span></div>
        <div class="cep-row"><span class="cep-time" data-preview-token="info">20:42</span> <span class="cep-normal" data-preview-token="normal">${sample("sample.message")}</span></div>
        <div class="cep-row"><span class="cep-action" data-preview-token="action">${sample("sample.action")}</span></div>
        <div class="cep-row"><span class="cep-notice" data-preview-token="notice">${sample("sample.notice")}</span></div>
        <div class="cep-row cep-highlight" data-preview-token="highlight"><span class="cep-time" data-preview-token="info">20:43</span> <span data-preview-token="normal">${sample("sample.highlight")}</span></div>
        <div class="cep-row"><span class="cep-time" data-preview-token="info">20:43</span> <span class="cep-own" data-preview-token="own">&lt;Du&gt;</span> <span data-preview-token="normal">${sample("sample.own")}</span></div>
        <div class="cep-row"><span class="cep-time" data-preview-token="info">20:44</span> <span class="cep-part" data-preview-token="part">${sample("sample.part")}</span></div>
        <div class="cep-row"><span class="cep-time" data-preview-token="info">20:44</span> <span class="cep-quit" data-preview-token="quit">${sample("sample.quit")}</span></div>
        <div class="cep-row"><span class="cep-time" data-preview-token="info">20:45</span> <span class="cep-topic-change" data-preview-token="topic">${sample("sample.topicChange")}</span></div>
      </div>
      <div class="cep-input" data-preview-token="editbox_bg"><span data-preview-token="editbox">${sample("sample.input")}</span><span class="cep-send" data-preview-token="accent">${sample("sample.send")}</span></div>
    </div>
    <div class="cep-nicklist" data-preview-token="listbox_bg">
      <div class="cep-nicklist-head" data-preview-token="listbox">${sample("sample.users")}</div>
      <div class="cep-nick" data-preview-token="listbox">@Pixel</div>
      <div class="cep-nick" data-preview-token="listbox">NightOwl</div>
      <div class="cep-nick" data-preview-token="listbox">Du</div>
    </div>
  </div>`;

  container.innerHTML = `
    <div class="modal-overlay" id="colors-modal-backdrop">
      <div class="modal-card colors-dialog colors-modal-card ce-card" role="dialog" aria-modal="true" aria-labelledby="colors-title">
        <div class="ce-header">
          <div class="ce-heading">
            <div class="ce-title" id="colors-title">${escapeHtml(t("colors.colors"))}</div>
            <div class="ce-subtitle">${escapeHtml(t("colors.subtitle"))}</div>
          </div>
          <button type="button" class="btn-icon-sm" id="btn-colors-close" aria-label="${escapeHtml(t("colors.close"))}">✕</button>
        </div>
        <div class="ce-top">
          <label class="ce-scheme-label" for="colors-scheme-select">${escapeHtml(t("colors.schemeColon"))}</label>
          <select id="colors-scheme-select" class="form-input form-input-sm">${schemeOptions}</select>
          <div class="ce-scheme-actions">
            <button type="button" class="btn btn-secondary" id="btn-color-scheme-add">${escapeHtml(t("colors.addDots"))}</button>
            <button type="button" class="btn btn-secondary" id="btn-color-scheme-delete" ${!activeSchemeName || Object.keys(colorSchemes).length <= 1 ? "disabled" : ""}>${escapeHtml(t("colors.delete"))}</button>
          </div>
        </div>
        <div class="ce-body">
          <div class="ce-nav">${navGroups}</div>
          <div class="ce-detail">
            <div class="ce-detail-head">
              <span class="ce-detail-swatch" style="background:${escapeHtml(value)}"></span>
              <div>
                <div class="ce-detail-title"><span>${escapeHtml(t(`colors.token.${selectedToken}`))}</span>${dirty ? `<span class="ce-badge">${escapeHtml(t("colors.changed"))}</span>` : ""}</div>
                <p class="ce-detail-desc">${escapeHtml(t(`colors.token.${selectedToken}.desc`))}</p>
              </div>
            </div>
            <div class="ce-controls">
              <label class="ce-color-picker" title="${escapeHtml(t("colors.pickColor"))}"><input type="color" id="colors-picker" value="${pickerValue}" aria-label="${escapeHtml(t("colors.pickColor"))}"></label>
              <label class="ce-hex"><span>#</span><input id="colors-hex" type="text" value="${escapeHtml(value.replace(/^#/, ""))}" maxlength="6" spellcheck="false" autocomplete="off" aria-label="${escapeHtml(t("colors.hexColor"))}"></label>
              <button type="button" class="btn btn-secondary ce-reset" id="btn-colors-reset-item" ${dirty ? "" : "disabled"}>${escapeHtml(t("colors.resetToken"))}</button>
            </div>
            <div class="ce-section">
              <div class="ce-label">${escapeHtml(t("colors.fromTheme"))}</div>
              <div class="ce-swatches">${swatches}</div>
            </div>
            <div class="ce-section">
              <div class="ce-label">${escapeHtml(t("colors.preview"))}</div>
              ${previewHtml}
            </div>
          </div>
        </div>
        <div class="ce-footer">
          <button type="button" class="btn btn-secondary" id="btn-colors-default">${escapeHtml(t("colors.default"))}</button>
          <button type="button" class="btn btn-secondary" id="btn-colors-undo">${escapeHtml(t("colors.undo"))}</button>
          <div class="ce-spacer"></div>
          <button type="button" class="btn btn-primary" id="btn-colors-ok">${escapeHtml(t("common.ok"))}</button>
          <button type="button" class="btn btn-secondary" id="btn-colors-cancel">${escapeHtml(t("common.cancel"))}</button>
          <button type="button" class="btn btn-secondary" id="btn-colors-help">${escapeHtml(t("colors.help"))}</button>
        </div>
      </div>
    </div>
  `;

  attachModalEvents(container);
  container.querySelectorAll("[data-preview-token]").forEach((el) => {
    el.classList.toggle("is-selected-token", el.dataset.previewToken === selectedToken);
  });
}

function attachModalEvents(container) {
  container.querySelector("#btn-colors-close")?.addEventListener("click", () => closeColorsModal());
  container.querySelector("#btn-colors-cancel")?.addEventListener("click", () => closeColorsModal());

  container.querySelectorAll(".ce-nav-item").forEach((el) => {
    el.addEventListener("click", () => {
      selectedToken = el.dataset.token;
      renderColorsModal();
    });
  });

  const preview = container.querySelector(".ce-preview");
  preview?.addEventListener("click", (e) => {
    const target = e.target.closest("[data-preview-token]");
    if (!target) return;
    const token = target.dataset.previewToken;
    if (TOKEN_KEYS.includes(token)) {
      selectedToken = token;
      renderColorsModal();
    }
  });

  const picker = container.querySelector("#colors-picker");
  picker?.addEventListener("input", (e) => {
    if (setDraftColor(selectedToken, e.target.value)) syncDetailFields(container);
  });
  picker?.addEventListener("change", () => syncDetailFields(container));

  const hex = container.querySelector("#colors-hex");
  hex?.addEventListener("input", () => {
    const raw = hex.value.trim();
    const withHash = raw.startsWith("#") ? raw : "#" + raw;
    if (withHash.length === 4 || withHash.length === 7) setDraftColor(selectedToken, withHash);
  });
  const commitHex = () => {
    if (!setDraftColor(selectedToken, hex.value)) {
      hex.value = (draftColors[selectedToken] || "").replace(/^#/, "");
    }
    syncDetailFields(container);
  };
  hex?.addEventListener("change", commitHex);
  hex?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commitHex();
    }
  });

  container.querySelectorAll(".ce-swatch").forEach((el) => {
    el.addEventListener("click", () => {
      if (setDraftColor(selectedToken, el.dataset.color)) renderColorsModal();
    });
  });

  container.querySelector("#btn-colors-reset-item")?.addEventListener("click", () => {
    draftColors[selectedToken] = themeScheme().colors[selectedToken] || draftColors[selectedToken];
    previewDraft();
    renderColorsModal();
  });

  container.querySelector("#colors-scheme-select")?.addEventListener("change", (e) => {
    const name = e.target.value;
    if (name && !colorSchemes[name]) return;
    if (autoCreatedScheme && name !== autoCreatedScheme) {
      delete colorSchemes[autoCreatedScheme];
      autoCreatedScheme = null;
    }
    activeSchemeName = name;
    draftColors = withDefaults(name ? colorSchemes[name].colors : themeScheme().colors);
    snapshotColors = { ...draftColors };
    snapshotColorsScheme = name;
    previewDraft();
    renderColorsModal();
  });

  container.querySelector("#btn-color-scheme-add")?.addEventListener("click", async () => {
    const name = window.prompt(t("colors.newName"), nextSchemeName());
    if (!name || !name.trim()) return;
    const clean = name.trim();
    if (colorSchemes[clean] && !await window.confirm(t("colors.confirmReplace", { name: clean }))) return;
    if (autoCreatedScheme && autoCreatedScheme !== clean) {
      delete colorSchemes[autoCreatedScheme];
      autoCreatedScheme = null;
    }
    colorSchemes[clean] = { name: clean, colors: { ...draftColors } };
    activeSchemeName = clean;
    snapshotColors = { ...draftColors };
    snapshotColorsScheme = clean;
    previewDraft();
    renderColorsModal();
  });

  container.querySelector("#btn-color-scheme-delete")?.addEventListener("click", async () => {
    if (!activeSchemeName || Object.keys(colorSchemes).length <= 1) return;
    if (!await window.confirm(t("colors.confirmDelete", { name: activeSchemeName }))) return;
    if (autoCreatedScheme === activeSchemeName) autoCreatedScheme = null;
    delete colorSchemes[activeSchemeName];
    activeSchemeName = "";
    draftColors = withDefaults(themeScheme().colors);
    snapshotColors = { ...draftColors };
    snapshotColorsScheme = "";
    previewDraft();
    renderColorsModal();
  });

  container.querySelector("#btn-colors-default")?.addEventListener("click", () => {
    if (autoCreatedScheme) {
      delete colorSchemes[autoCreatedScheme];
      autoCreatedScheme = null;
    }
    activeSchemeName = "";
    draftColors = withDefaults(themeScheme().colors);
    previewDraft();
    renderColorsModal();
  });

  container.querySelector("#btn-colors-undo")?.addEventListener("click", () => {
    if (autoCreatedScheme && snapshotColorsScheme !== autoCreatedScheme) {
      delete colorSchemes[autoCreatedScheme];
      autoCreatedScheme = null;
    }
    activeSchemeName = snapshotColorsScheme;
    draftColors = { ...snapshotColors };
    previewDraft();
    renderColorsModal();
  });

  container.querySelector("#btn-colors-ok")?.addEventListener("click", () => {
    if (activeSchemeName) {
      colorSchemes[activeSchemeName] = { name: activeSchemeName, colors: { ...draftColors } };
    }
    if (autoCreatedScheme && activeSchemeName !== autoCreatedScheme) {
      delete colorSchemes[autoCreatedScheme];
    }
    autoCreatedScheme = null;
    try {
      localStorage.setItem(STORAGE_SCHEMES_KEY, JSON.stringify(colorSchemes));
      if (activeSchemeName) localStorage.setItem(STORAGE_ACTIVE_SCHEME_KEY, activeSchemeName);
      else localStorage.removeItem(STORAGE_ACTIVE_SCHEME_KEY);
    } catch { }
    applyActiveColorScheme();
    closeColorsModal({ keepChanges: true });
  });

  container.querySelector("#btn-colors-help")?.addEventListener("click", () => {
    window.alert(t("colors.helpText"));
  });
}
