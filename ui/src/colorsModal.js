import { escapeHtml } from "./utils/ircColors.js";
import { t } from "./i18n/index.js";

const STORAGE_SCHEMES_KEY = "ferric-color-schemes";
const STORAGE_ACTIVE_SCHEME_KEY = "ferric-active-color-scheme";

export const DEFAULT_SCHEME_4400 = {
  name: "4400",
  colors: {
    action: "#00fc00",
    ctcp: "#00ffff",
    highlight: "#00ffff",
    info: "#c8c8c8",
    info2: "#b0b0b0",
    invite: "#d0d0d0",
    join: "#40ff40",
    kick: "#ff4d4d",
    mode: "#33e5e5",
    nickname: "#33e5e5",
    normal: "#ffffff",
    notice: "#e0e0e0",
    notify: "#d0d0d0",
    other: "#ffffff",
    own: "#ffffff",
    part: "#b8b8b8",
    quit: "#ff4d4d",
    topic: "#d0d0d0",
    wallops: "#c8c8c8",
    whois: "#c8c8c8",
    listbox: "#ffffff",
    listbox_bg: "#000000",
    gray: "#b0b0b0",
    title: "#c8c8c8",
    treebar: "#ffffff",
    treebar_bg: "#000000",
    mdi: "#000000",
    mdi_bg: "#dcdcdc",
    editbox: "#ffffff",
    editbox_bg: "#000000",
    inactive: "#ffffff",
    inactive_bg: "#000000",
    background: "#000000",
  }
};

export const DEFAULT_SCHEME_CLASSIC = {
  name: "Classic",
  colors: {
    action: "#7f0000",
    ctcp: "#00007f",
    highlight: "#ff0000",
    info: "#00007f",
    info2: "#00007f",
    invite: "#00007f",
    join: "#009300",
    kick: "#ff0000",
    mode: "#7f0000",
    nickname: "#00007f",
    normal: "#000000",
    notice: "#7f0000",
    notify: "#7f0000",
    other: "#00007f",
    own: "#000000",
    part: "#7f0000",
    quit: "#00007f",
    topic: "#00007f",
    wallops: "#7f0000",
    whois: "#00007f",
    listbox: "#000000",
    listbox_bg: "#ffffff",
    gray: "#7f7f7f",
    title: "#00007f",
    treebar: "#000000",
    treebar_bg: "#ffffff",
    mdi: "#000000",
    mdi_bg: "#808080",
    editbox: "#000000",
    editbox_bg: "#ffffff",
    inactive: "#7f7f7f",
    inactive_bg: "#ffffff",
    background: "#ffffff",
  }
};

export const DEFAULT_SCHEME_DARK = {
  name: "Dark",
  colors: {
    ...DEFAULT_SCHEME_4400.colors,
    action: "#40ff40",
    join: "#40ff40",
    quit: "#ff4d4d",
    kick: "#ff4d4d",
    highlight: "#78c4ff",
  }
};

export const DEFAULT_SCHEME_MODERN_DARK = {
  name: "Modern Dark",
  colors: {
    ...DEFAULT_SCHEME_4400.colors,
    action: "#ff93a4",
    ctcp: "#70dbd3",
    highlight: "#fb923c",
    info: "#a0a4ac",
    info2: "#8b9099",
    invite: "#ccafff",
    join: "#6ccb5f",
    kick: "#f07a8c",
    mode: "#70dbd3",
    nickname: "#a0a4ac",
    normal: "#d3d6db",
    notice: "#ccafff",
    notify: "#a0a4ac",
    other: "#d3d6db",
    own: "#d3d6db",
    part: "#8b9099",
    quit: "#f07a8c",
    topic: "#a0a4ac",
    wallops: "#a0a4ac",
    whois: "#70dbd3",
    listbox: "#d3d6db",
    listbox_bg: "#17181b",
    gray: "#8b9099",
    title: "#d3d6db",
    treebar: "#a0a4ac",
    treebar_bg: "#17181b",
    mdi: "#d3d6db",
    mdi_bg: "#17181b",
    editbox: "#d3d6db",
    editbox_bg: "#232428",
    inactive: "#8b9099",
    inactive_bg: "#17181b",
    background: "#1a1b1e",
  }
};

export const DEFAULT_SCHEME_MODERN_LIGHT = {
  name: "Modern Light",
  colors: {
    ...DEFAULT_SCHEME_CLASSIC.colors,
    action: "#a52752",
    ctcp: "#006d71",
    highlight: "#c2410c",
    info: "#5b5d63",
    info2: "#686a71",
    invite: "#7853b3",
    join: "#107c10",
    kick: "#a52752",
    mode: "#006d71",
    nickname: "#5b5d63",
    normal: "#1d1d1f",
    notice: "#7853b3",
    notify: "#5b5d63",
    other: "#1d1d1f",
    own: "#1d1d1f",
    part: "#686a71",
    quit: "#a52752",
    topic: "#5b5d63",
    wallops: "#5b5d63",
    whois: "#006d71",
    listbox: "#1d1d1f",
    listbox_bg: "#eeeef0",
    gray: "#686a71",
    title: "#1d1d1f",
    treebar: "#5b5d63",
    treebar_bg: "#eeeef0",
    mdi: "#1d1d1f",
    mdi_bg: "#eeeef0",
    editbox: "#1d1d1f",
    editbox_bg: "#efeff1",
    inactive: "#686a71",
    inactive_bg: "#eeeef0",
    background: "#fbfbfb",
  }
};

const STANDARD_16_COLORS = [
  "#ffffff", "#000000", "#00007f", "#009300", "#ff0000", "#7f0000", "#9c009c", "#fc7f00",
  "#ffff00", "#00fc00", "#009393", "#00ffff", "#0000fc", "#ff00ff", "#7f7f7f", "#d2d2d2"
];

function generateMatrixSwatches() {
  const hues = [0, 30, 60, 90, 120, 160, 190, 220, 240, 270, 300, 330];
  const lightnessLevels = [15, 26, 38, 50, 64, 78, 90];
  const swatches = [];

  for (const l of lightnessLevels) {
    for (const h of hues) {
      swatches.push(hslToHex(h, 95, l));
    }
  }

  // Row 8: 12 Grayscale shades
  const grayLevels = [0, 9, 18, 27, 36, 45, 55, 64, 73, 82, 91, 100];
  for (const g of grayLevels) {
    const val = Math.round((g * 255) / 100).toString(16).padStart(2, "0");
    swatches.push(`#${val}${val}${val}`);
  }

  return swatches;
}

function hslToHex(h, s, l) {
  l /= 100;
  const a = (s * Math.min(l, 1 - l)) / 100;
  const f = (n) => {
    const k = (n + h / 30) % 12;
    const color = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

const MATRIX_96_COLORS = generateMatrixSwatches();

let colorSchemes = {};
// The schemes as they were when the dialog opened. Cancel, Escape and closing put them back.
let snapshotSchemes = null;
let snapshotActiveScheme = null;
// "" means no saved choice: the colors are the default of the current theme and style.
let activeSchemeName = "";
let selectedTarget = "action";
let draftColors = {};
let snapshotColors = {};
let snapshotColorsScheme = "";
let isOpen = false;
let onColorsChangedCallback = null;

export function setOnColorsChanged(cb) {
  onColorsChangedCallback = cb;
}

export function initColorSchemes() {
  try {
    const saved = localStorage.getItem(STORAGE_SCHEMES_KEY);
    if (saved) {
      colorSchemes = JSON.parse(saved);
    }
  } catch { }

  if (!colorSchemes || Object.keys(colorSchemes).length === 0) {
    colorSchemes = {
      "4400": { ...DEFAULT_SCHEME_4400 },
      "Classic": { ...DEFAULT_SCHEME_CLASSIC },
      "Dark": { ...DEFAULT_SCHEME_DARK },
      "Modern Dark": { ...DEFAULT_SCHEME_MODERN_DARK },
      "Modern Light": { ...DEFAULT_SCHEME_MODERN_LIGHT },
    };
  } else {
    if (!colorSchemes["Modern Dark"]) colorSchemes["Modern Dark"] = { ...DEFAULT_SCHEME_MODERN_DARK };
    if (!colorSchemes["Modern Light"]) colorSchemes["Modern Light"] = { ...DEFAULT_SCHEME_MODERN_LIGHT };
  }

  try {
    const storedActive = localStorage.getItem(STORAGE_ACTIVE_SCHEME_KEY);
    const savedActive = storedActive;
    if (savedActive && colorSchemes[savedActive]) {
      activeSchemeName = savedActive;
    }
  } catch { }


  applyActiveColorScheme();
}

/** The built-in colors of a theme and style, untouched by edits to the saved schemes. */
function themeScheme() {
  const { theme, style } = document.documentElement.dataset;
  if (style === "modern-fluent") return theme === "light" ? DEFAULT_SCHEME_MODERN_LIGHT : DEFAULT_SCHEME_MODERN_DARK;
  return theme === "light" ? DEFAULT_SCHEME_CLASSIC : DEFAULT_SCHEME_4400;
}

/** Call after the theme or style changed: without a saved scheme the colors follow them. */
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

// Surfaces whose look switches from the theme default to scheme colors only when
// one of their own colors differs from the theme default. Editing another color
// (for example just the chat background) must leave these panels alone.
const PANEL_COLOR_KEYS = {
  sidebar: ["treebar", "treebar_bg"],
  nicklist: ["listbox", "listbox_bg"],
  input: ["editbox", "editbox_bg"],
};

export function applyActiveColorScheme() {
  const scheme = getActiveColorScheme();
  if (!scheme || !scheme.colors) return;
  const root = document.documentElement;
  // Modern supplies its own chat surface until a scheme is explicitly saved.
  root.toggleAttribute("data-auto-scheme", !activeSchemeName);
  const base = themeScheme().colors;
  for (const [panel, keys] of Object.entries(PANEL_COLOR_KEYS)) {
    const untouched = keys.every((key) => (scheme.colors[key] ?? base[key]) === base[key]);
    root.toggleAttribute(`data-auto-${panel}`, untouched);
  }
  for (const [key, val] of Object.entries(scheme.colors)) {
    root.style.setProperty(`--col-${key.replace(/_/g, "-")}`, val);
  }
  if (onColorsChangedCallback) onColorsChangedCallback();
}

export function isColorsModalOpen() {
  return isOpen;
}

export function openColorsModal() {
  isOpen = true;
  snapshotSchemes = JSON.parse(JSON.stringify(colorSchemes));
  snapshotActiveScheme = activeSchemeName;
  selectedTarget = "action";
  const current = getActiveColorScheme();
  draftColors = { ...current.colors };
  snapshotColors = { ...current.colors };
  snapshotColorsScheme = activeSchemeName;
  renderColorsModal();
}

// Closing without OK drops the scheme changes made in this dialog (Add, Delete, scheme choice).
export function closeColorsModal({ keepChanges = false } = {}) {
  if (!keepChanges && snapshotSchemes) {
    colorSchemes = snapshotSchemes;
    activeSchemeName = snapshotActiveScheme;
  }
  snapshotSchemes = null;
  isOpen = false;
  const container = document.getElementById("modal-container");
  if (container) container.innerHTML = "";
}

export function renderColorsModal() {
  const container = document.getElementById("modal-container");
  if (!container || !isOpen) return;

  const themeOption = `<option value="" ${activeSchemeName ? "" : "selected"}>${escapeHtml(t("colors.themeDefault"))}</option>`;
  const schemeOptions = themeOption + Object.keys(colorSchemes).map((name) => {
    const sel = name === activeSchemeName ? "selected" : "";
    return `<option value="${escapeHtml(name)}" ${sel}>${escapeHtml(name)}</option>`;
  }).join("");

  const c = draftColors;
  const targetClass = (id) => `color-target-item${selectedTarget === id ? " is-selected" : ""}`;
  // Clicking the empty area of a preview box selects its background, like the client.
  const boxClass = (base, bgKey) => `color-preview-box ${base}${selectedTarget === bgKey ? " is-selected" : ""}`;

  container.innerHTML = `
    <div class="modal-overlay" id="colors-modal-backdrop">
      <div class="modal-card colors-dialog" role="dialog" aria-modal="true" aria-labelledby="colors-title">
        <div class="colors-header">
          <div class="colors-title" id="colors-title">${t("colors.colors")}</div>
          <button type="button" class="btn-icon-sm" id="btn-colors-close" aria-label="${escapeHtml(t("colors.close"))}">✕</button>
        </div>

        <div class="colors-top-bar">
          <div class="colors-scheme-row">
            <label for="colors-scheme-select" style="font-size:12px; font-weight:600;">${t("colors.schemeColon")}</label>
            <select id="colors-scheme-select" class="form-input form-input-sm" style="flex:1 1 auto; height:24px;">
              ${schemeOptions}
            </select>
          </div>
          <div class="colors-scheme-buttons">
            <button type="button" class="btn btn-secondary" id="btn-color-scheme-add">${t("colors.addDots")}</button>
            <button type="button" class="btn btn-secondary" id="btn-color-scheme-delete" ${!activeSchemeName || Object.keys(colorSchemes).length <= 1 ? "disabled" : ""}>${t("colors.delete")}</button>
          </div>
        </div>

        <div class="color-preview-container">
          <!-- Chat Window Box -->
          <div class="${boxClass("color-box-chat", "background")}" id="preview-box-chat" data-bg-target="background" style="background:${c.background || '#000000'};">
            <div class="color-preview-col">
              <div class="${targetClass("action")}" data-target="action" style="color:${c.action};">${t("colors.action")}</div>
              <div class="${targetClass("ctcp")}" data-target="ctcp" style="color:${c.ctcp};">${t("colors.ctcp")}</div>
              <div class="${targetClass("highlight")}" data-target="highlight" style="color:${c.highlight};">${t("colors.highlight")}</div>
              <div class="${targetClass("info")}" data-target="info" style="color:${c.info};">${t("colors.info")}</div>
              <div class="${targetClass("info2")}" data-target="info2" style="color:${c.info2};">${t("colors.info2")}</div>
              <div class="${targetClass("invite")}" data-target="invite" style="color:${c.invite};">${t("colors.invite")}</div>
              <div class="${targetClass("join")}" data-target="join" style="color:${c.join};">${t("colors.join")}</div>
              <div class="${targetClass("kick")}" data-target="kick" style="color:${c.kick};">${t("colors.kick")}</div>
              <div class="${targetClass("mode")}" data-target="mode" style="color:${c.mode};">${t("colors.mode")}</div>
              <div class="${targetClass("nickname")}" data-target="nickname" style="color:${c.nickname};">${t("colors.nickname")}</div>
              <div class="${targetClass("normal")}" data-target="normal" style="color:${c.normal};">${t("colors.normal")}</div>
              <div class="${targetClass("notice")}" data-target="notice" style="color:${c.notice};">${t("colors.notice")}</div>
              <div class="${targetClass("notify")}" data-target="notify" style="color:${c.notify};">${t("colors.notify")}</div>
            </div>
            <div class="color-preview-col">
              <div class="${targetClass("other")}" data-target="other" style="color:${c.other};">${t("colors.other")}</div>
              <div class="${targetClass("own")}" data-target="own" style="color:${c.own};">${t("colors.own")}</div>
              <div class="${targetClass("part")}" data-target="part" style="color:${c.part};">${t("colors.part")}</div>
              <div class="${targetClass("quit")}" data-target="quit" style="color:${c.quit};">${t("colors.quit")}</div>
              <div class="${targetClass("topic")}" data-target="topic" style="color:${c.topic};">${t("colors.topic")}</div>
              <div class="${targetClass("wallops")}" data-target="wallops" style="color:${c.wallops};">${t("colors.wallops")}</div>
              <div class="${targetClass("whois")}" data-target="whois" style="color:${c.whois};">${t("colors.whois")}</div>
            </div>
          </div>

          <!-- Right side boxes -->
          <div class="color-preview-right">
            <div class="${boxClass("color-box-listbox", "listbox_bg")}" data-bg-target="listbox_bg" style="background:${c.listbox_bg || '#000000'};">
              <div class="${targetClass("listbox")}" data-target="listbox" style="color:${c.listbox};">${t("colors.listbox")}</div>
              <div class="${targetClass("gray")}" data-target="gray" style="color:${c.gray};">${t("colors.gray")}</div>
              <div class="${targetClass("title")}" data-target="title" style="color:${c.title};">${t("colors.title")}</div>
            </div>
            <div class="${boxClass("color-box-treebar", "treebar_bg")}" data-bg-target="treebar_bg" style="background:${c.treebar_bg || '#000000'};">
              <div class="${targetClass("treebar")}" data-target="treebar" style="color:${c.treebar};">${t("colors.treebar")}</div>
            </div>
            <div class="${boxClass("color-box-mdi", "mdi_bg")}" data-bg-target="mdi_bg" style="background:${c.mdi_bg || '#dcdcdc'};">
              <div class="${targetClass("mdi")}" data-target="mdi" style="color:${c.mdi};">${t("colors.mdi")}</div>
            </div>
          </div>
        </div>

        <!-- Bottom row boxes -->
        <div class="color-preview-bottom">
          <div class="${boxClass("color-box-editbox", "editbox_bg")}" data-bg-target="editbox_bg" style="background:${c.editbox_bg || '#000000'};">
            <div class="${targetClass("editbox")}" data-target="editbox" style="color:${c.editbox};">${t("colors.editbox")}</div>
          </div>
          <div class="${boxClass("color-box-inactive", "inactive_bg")}" data-bg-target="inactive_bg" style="background:${c.inactive_bg || '#000000'};">
            <div class="${targetClass("inactive")}" data-target="inactive" style="color:${c.inactive};">${t("colors.inactive")}</div>
          </div>
        </div>

        <!-- Palette & Actions Section -->
        <div class="colors-palette-section">
          <div class="colors-palette-left">
            <!-- 16 Standard Colors (2x8) -->
            <div class="colors-standard-grid">
              ${STANDARD_16_COLORS.map((col, idx) => `
                <div class="color-swatch" data-color="${col}" style="background-color:${col};" title="${escapeHtml(t("colors.stdColor", { idx, col }))}"></div>
              `).join("")}
            </div>

            <!-- 96 Matrix Colors (8x12) -->
            <div class="colors-matrix-grid">
              ${MATRIX_96_COLORS.map((col) => `
                <div class="color-swatch" data-color="${col}" style="background-color:${col};" title="${col}"></div>
              `).join("")}
            </div>
          </div>

          <div class="colors-actions-right">
            <button type="button" class="btn btn-secondary" id="btn-colors-default">${t("colors.default")}</button>
            <button type="button" class="btn btn-secondary" id="btn-colors-undo">${t("colors.undo")}</button>
            <div style="flex:1 1 auto;"></div>
            <button type="button" class="btn btn-primary" id="btn-colors-ok">${t("common.ok")}</button>
            <button type="button" class="btn btn-secondary" id="btn-colors-cancel">${t("common.cancel")}</button>
            <button type="button" class="btn btn-secondary" id="btn-colors-help">${t("colors.help")}</button>
          </div>
        </div>
      </div>
    </div>
  `;

  attachModalEvents(container);
}

function attachModalEvents(container) {
  // Close / Backdrop
  const backdrop = container.querySelector("#colors-modal-backdrop");
  container.querySelector("#btn-colors-close")?.addEventListener("click", closeColorsModal);
  container.querySelector("#btn-colors-cancel")?.addEventListener("click", closeColorsModal);

  // Target item selection
  container.querySelectorAll(".color-target-item").forEach((el) => {
    el.addEventListener("click", () => {
      selectedTarget = el.dataset.target;
      renderColorsModal();
    });
  });

  // Empty box area selects the box background.
  container.querySelectorAll("[data-bg-target]").forEach((box) => {
    box.addEventListener("click", (e) => {
      if (e.target.closest(".color-target-item")) return;
      selectedTarget = box.dataset.bgTarget;
      renderColorsModal();
    });
  });

  // Swatch click
  container.querySelectorAll(".color-swatch").forEach((el) => {
    el.addEventListener("click", () => {
      const color = el.dataset.color;
      if (selectedTarget && color) {
        // Changing a theme default saves the result as the scheme it came from.
        if (!activeSchemeName) activeSchemeName = themeScheme().name;
        draftColors[selectedTarget] = color;
        // If clicking MDI or Listbox or Editbox, also set appropriate matching text/bg if desired
        renderColorsModal();
      }
    });
  });

  // Scheme selector
  const schemeSelect = container.querySelector("#colors-scheme-select");
  schemeSelect?.addEventListener("change", (e) => {
    const name = e.target.value;
    if (!name || colorSchemes[name]) {
      activeSchemeName = name;
      draftColors = { ...getActiveColorScheme().colors };
      // Undo returns to the colors the scheme had when it was chosen, not those of the previous one.
      snapshotColors = { ...draftColors };
      snapshotColorsScheme = name;
      renderColorsModal();
    }
  });

  // Add Scheme
  container.querySelector("#btn-color-scheme-add")?.addEventListener("click", () => {
    const name = window.prompt(t("colors.newName"), t("colors.defaultName", { n: Object.keys(colorSchemes).length + 1 }));
    if (name && name.trim()) {
      const cleanName = name.trim();
      colorSchemes[cleanName] = {
        name: cleanName,
        colors: { ...draftColors },
      };
      activeSchemeName = cleanName;
      renderColorsModal();
    }
  });

  // Delete Scheme
  container.querySelector("#btn-color-scheme-delete")?.addEventListener("click", () => {
    if (Object.keys(colorSchemes).length <= 1) return;
    if (window.confirm(t("colors.confirmDelete", { name: activeSchemeName }))) {
      delete colorSchemes[activeSchemeName];
      activeSchemeName = "";
      draftColors = { ...themeScheme().colors };
      snapshotColors = { ...draftColors };
      snapshotColorsScheme = "";
      renderColorsModal();
    }
  });

  // Default button
  container.querySelector("#btn-colors-default")?.addEventListener("click", () => {
    activeSchemeName = "";
    draftColors = { ...themeScheme().colors };
    renderColorsModal();
  });

  // Undo button
  container.querySelector("#btn-colors-undo")?.addEventListener("click", () => {
    activeSchemeName = snapshotColorsScheme;
    draftColors = { ...snapshotColors };
    renderColorsModal();
  });

  // OK button
  container.querySelector("#btn-colors-ok")?.addEventListener("click", () => {
    if (activeSchemeName) {
      colorSchemes[activeSchemeName] = { name: activeSchemeName, colors: { ...draftColors } };
    }
    try {
      localStorage.setItem(STORAGE_SCHEMES_KEY, JSON.stringify(colorSchemes));
      if (activeSchemeName) localStorage.setItem(STORAGE_ACTIVE_SCHEME_KEY, activeSchemeName);
      else localStorage.removeItem(STORAGE_ACTIVE_SCHEME_KEY);
    } catch { }

    applyActiveColorScheme();
    closeColorsModal({ keepChanges: true });
  });

  // Help button
  container.querySelector("#btn-colors-help")?.addEventListener("click", () => {
    window.alert(t("colors.helpText"));
  });
}
