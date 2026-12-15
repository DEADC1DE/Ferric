import { unlockServers } from "./serverStore.js";
import { t, tp, has, applyI18n, setLanguage, getLanguage, getLanguageChoice, getAvailableLanguages, onLanguageChange, translateBackend, formatDateTime, formatTime, validateLocale, registerLocale, unregisterLocale, languageTemplate } from "./i18n/index.js";
import { askText } from "./textPrompt.js";
import { countIrcCodes, renderSpansToHtml, parseIrcToHtml, sliceRawIrcText, sliceSpansToRawIrc, escapeHtml, IRC_COLORS } from "./utils/ircColors.js";
import { listedBuffers, networkTitle, setBoundedCache, updateSidebarInPlace, updateSwitchbarInPlace } from "./utils/logReconcile.js";
import { buildOffsets, rowAt, windowRange } from "./utils/logWindow.js";
import { applyRemoteGuiPreference, createVisibilitySyncGate, effectiveRssMode, resolveRemoteGuiFlag, resolveUiStylePreference } from "./utils/remoteGui.js";
import { fetchScriptMenuNodes, renderScriptMenuNodes, bindScriptMenuItems, runScriptMenuNode } from "./scriptMenus.js";
import { fishMenuItems, outgoingMark } from "./fishMenu.js";
import { icons } from "./icons.js";
import { openChannelCentral, closeChannelCentral, refreshChannelCentral, redrawChannelCentral, channelCentralTarget } from "./channelCentral.js";
import { initScriptDialog, isScriptDialogOpen, getOpenScriptDialogTarget, refreshOpenScriptDialog, closeOpenScriptDialog } from "./scriptDialog.js";
import { openServerManager, closeServerManager, isServerManagerOpen, renderServerManager } from "./serverManager.js";
import { initZncControl, openZncControl, closeZncControl, isZncControlOpen, renderZncControl, refreshZncControl } from "./zncControlModal.js";
import { initUnrealAdmin, openUnrealAdmin } from "./unrealAdminModal.js";
import { openEmojiPicker } from "./emojiPicker.js";
import { openPlayCentral } from "./playCentral.js";
import { wantsClipboard } from "./playArgs.js";
import { parseServerArgs, buildServerTarget, applyServerOverrides } from "./serverCommand.js";
import { completeNick } from "./nickCompletion.js";
import {
  initColorSchemes,
  openColorsModal as openColorsDialog,
  closeColorsModal,
  isColorsModalOpen,
  renderColorsModal,
  getActiveSchemeName,
  setOnColorsChanged,
  followThemeScheme
} from "./colorsModal.js";
import {
  initAddressBook,
  openAddressBookModal as openAddressBookDialog,
  closeAddressBookModal,
  isAddressBookModalOpen,
  renderAddressBookModal,
  setAddressBookCallbacks,
  getAddressBookColors,
  getAddressBookHighlight,
  matchNickColor,
  checkAddressBookHighlight,
  isUserIgnored,
  setWhoisInfo
} from "./addressBookModal.js";

import { mountModern, rankLabel, rankGroup, chooseFavoriteIcon } from "./modern.js";
import { isChannelName, isFavorite, nameHue, toggleFavorite } from "./favorites.js";
import { avatarHtml, avatarVersion, avatarEvent, editAvatar, syncAvatars } from "./avatars.js";
import {
  renderMessagePreviewsHtml,
  previewCacheSig,
  requestLinkPreview,
  trustPreviewHost,
  openProfileMetadataDialog,
  openGlobalSearchDialog,
  openBouncerNetworksDialog,
} from "./ircv3Extras.js";

// Check if running inside Tauri
const isTauri = window.__TAURI_INTERNALS__ !== undefined;
let invoke = async () => { };
// A channel joined from a favourite is shown once the join arrives. Ignored after 30 s.
let pendingJoin = null;
let listen = async () => { };
// The Scripts Editor is created when it is first opened: it brings its own editor library,
// which the rest of the interface does not need.
let editorLoading = null;
const createScriptEditor = (module) => module.createScriptEditor({
  isTauri,
  onStatus: (text) => {
    const net = state.networks[state.active_network];
    if (net) pushStatusNotice(net.id, text, net.active_buffer);
    else window.alert(text);
  },
});
const scriptEditor = {
  open: () => (editorLoading ||= import("./scriptEditor.js").then(createScriptEditor)).then((editor) => editor.open()),
};
// The browser demo starts the editor right away, so its test hook exists from the beginning.
if (!isTauri) editorLoading = import("./scriptEditor.js").then(createScriptEditor);
const THEME_STORAGE_KEY = "ferric-theme";
const UI_STYLE_STORAGE_KEY = "ferric-ui-style";
const nickCollator = new Intl.Collator();

function readThemePreference() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch { }
  return "dark";
}

function readUiStylePreference() {
  try {
    return resolveUiStylePreference(localStorage.getItem(UI_STYLE_STORAGE_KEY));
  } catch { }
  return resolveUiStylePreference(null);
}

const SWITCHBAR_STORAGE_KEY = "ferric-switchbar";

function readSwitchbarPreference() {
  try {
    return localStorage.getItem(SWITCHBAR_STORAGE_KEY) === "on";
  } catch { }
  return false;
}

// View menu flags. A flag that is on by default is stored as "off" when cleared.
const VIEW_FLAG_KEYS = {
  showMenubar: "ferric-menubar",
  showToolbar: "ferric-toolbar",
  showTreebar: "ferric-treebar",
  showServerList: "ferric-server-list",
  compact: "ferric-compact",
  doNotDisturb: "ferric-do-not-disturb",
  nickColors: "ferric-nick-colors",
  showNicklistAvatars: "ferric-nicklist-avatars",
  showChatAvatars: "ferric-chat-avatars",
  logColumns: "ferric-log-columns",
  showServerBadges: "ferric-server-badges",
  showChannelBadges: "ferric-channel-badges",
};

function readViewFlag(name, defaultOn) {
  try {
    const saved = localStorage.getItem(VIEW_FLAG_KEYS[name]);
    if (saved === "on") return true;
    if (saved === "off") return false;
  } catch { }
  return defaultOn;
}

function saveViewFlag(name) {
  try {
    localStorage.setItem(VIEW_FLAG_KEYS[name], state[name] ? "on" : "off");
  } catch { }
}

const FOLLOW_SYSTEM_THEME_STORAGE_KEY = "ferric-follow-system-theme";

function readFollowSystemThemePreference() {
  try {
    return localStorage.getItem(FOLLOW_SYSTEM_THEME_STORAGE_KEY) === "on";
  } catch { }
  return false;
}

// Mouse page: command run on a double-click, one setting per target (Options > Mouse).
// "used: false" targets have no Ferric counterpart yet; their value is stored but never run.
const MOUSE_DBLCLICK_PREFIX = "ferric-mouse-dblclick-";
const MOUSE_DBLCLICK_TARGETS = [
  { id: "status", labelKey: "mouse.status", used: true, fallback: "/lusers" },
  { id: "query", labelKey: "mouse.query", used: true, fallback: "/whois $$1" },
  { id: "channel", labelKey: "mouse.channel", used: true, fallback: "/channel" },
  { id: "message", labelKey: "mouse.message", used: false },
  { id: "nicklist", labelKey: "mouse.nicklist", used: true, fallback: "/query $$1" },
  { id: "notify", labelKey: "mouse.notify", used: false },
];

function readMouseDblclick(id) {
  try {
    const value = localStorage.getItem(MOUSE_DBLCLICK_PREFIX + id);
    if (value !== null) return value.slice(0, 200);
  } catch { }
  if (id === "message" || id === "notify") return readMouseDblclick("query");
  return MOUSE_DBLCLICK_TARGETS.find((target) => target.id === id)?.fallback || "";
}

function saveMouseDblclick(id, value) {
  try {
    localStorage.setItem(MOUSE_DBLCLICK_PREFIX + id, value.slice(0, 200));
  } catch { }
}

const DROP_RULES_PREFIX = "ferric-drop-rules-";
const DROP_RULE_DEFAULTS = { normal: "*.wav:/sound $1 $2-\n*.*:/dcc send $1 $2-", shift: "*.*:/dcc send $1 $2-" };
let selectedDropRules = "normal";

function readDropRules(mode) {
  try {
    return localStorage.getItem(DROP_RULES_PREFIX + mode) ?? DROP_RULE_DEFAULTS[mode];
  } catch { return DROP_RULE_DEFAULTS[mode]; }
}

// Nick ignore list (Ferric design choice): lowercase nicks in localStorage, at most 200.
// The host of a nick, as the last message showed it. Outside a channel the user list is empty, so
// queries and parted or quit senders keep their host for the hostmask ignores.
const senderHostCache = new Map();
const SENDER_HOST_MAX = 2000;

function rememberSenderHost(nick, host) {
  if (senderHostCache.size >= SENDER_HOST_MAX) senderHostCache.clear();
  senderHostCache.set(String(nick).toLowerCase(), host);
}

function senderHostFor(sender) {
  return senderUser(sender)?.host || senderHostCache.get(String(sender || "").toLowerCase()) || "";
}

const IGNORE_LIST_KEY = "ferric-ignore-list";
const IGNORE_LIST_MAX = 200;

function readIgnoreList() {
  try {
    const parsed = JSON.parse(localStorage.getItem(IGNORE_LIST_KEY) || "[]");
    if (Array.isArray(parsed)) return parsed.filter((n) => typeof n === "string").slice(0, IGNORE_LIST_MAX);
  } catch { }
  return [];
}

function saveIgnoreList(list) {
  try {
    localStorage.setItem(IGNORE_LIST_KEY, JSON.stringify(list));
  } catch { }
}

function isIgnoredNick(nick) {
  return typeof nick === "string" && nick.length > 0 && readIgnoreList().includes(nick.toLowerCase());
}

function addIgnoredNick(nick) {
  if (!validIrcToken(nick)) return false;
  const list = readIgnoreList();
  const key = nick.toLowerCase();
  if (list.includes(key)) return true;
  if (list.length >= IGNORE_LIST_MAX) return false;
  list.push(key);
  saveIgnoreList(list);
  return true;
}

function removeIgnoredNick(nick) {
  if (typeof nick !== "string") return;
  const key = nick.toLowerCase();
  const list = readIgnoreList();
  if (list.includes(key)) saveIgnoreList(list.filter((n) => n !== key));
}

// View > Font...: one font per area, stored as one JSON object under ferric-fonts
// ({ area: { family, size, style } }). Each area is shown through a CSS custom property;
// an area without its own font falls back to --font-default, then to the stylesheet value.
const FONTS_STORAGE_KEY = "ferric-fonts";
const FONT_FAMILIES = [
  ["Microsoft Sans Serif", "sans-serif"], ["Tahoma", "sans-serif"], ["Segoe UI", "sans-serif"], ["Arial", "sans-serif"],
  ["Verdana", "sans-serif"], ["Calibri", "sans-serif"], ["Consolas", "monospace"],
  ["Lucida Console", "monospace"], ["Courier New", "monospace"], ["Cascadia Mono", "monospace"],
];
const FONT_SIZE_MIN = 6;
const FONT_SIZE_MAX = 20;
const FONT_STYLES = { Standard: "normal 400", Bold: "normal 700", Italic: "italic 400", "Bold Italic": "italic 700" };
const FONT_AREAS = [
  { id: "default", labelKey: "fontArea.default", prop: "--font-default" },
  { id: "chat", labelKey: "fontArea.chat", prop: "--font-chat" },
  { id: "nicklist", labelKey: "fontArea.nicklist", prop: "--font-nicklist" },
  { id: "input", labelKey: "fontArea.input", prop: "--font-input" },
  { id: "tree", labelKey: "fontArea.tree", prop: "--font-tree" },
  { id: "switchbar", labelKey: "fontArea.switchbar", prop: "--font-switchbar" },
];
// Shown in the dialog while nothing is set; the stylesheet default is Segoe UI 12px.
const FONT_BUILTIN = { family: "Segoe UI", size: 12, style: "Standard" };

// Returns a clean { family, size, style } or null when any part is not on the fixed lists.
function sanitizeFont(value) {
  if (!value || typeof value !== "object") return null;
  const entry = FONT_FAMILIES.find(([name]) => name === value.family);
  const size = value.size;
  if (!entry || !Number.isInteger(size) || size < FONT_SIZE_MIN || size > FONT_SIZE_MAX) return null;
  if (typeof value.style !== "string" || !Object.hasOwn(FONT_STYLES, value.style)) return null;
  return { family: entry[0], size, style: value.style };
}

function readFonts() {
  const fonts = {};
  try {
    const parsed = JSON.parse(localStorage.getItem(FONTS_STORAGE_KEY) || "null");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const area of FONT_AREAS) {
        const font = Object.hasOwn(parsed, area.id) ? sanitizeFont(parsed[area.id]) : null;
        if (font) fonts[area.id] = font;
      }
    }
  } catch { }
  return fonts;
}

function saveFonts(fonts) {
  try {
    localStorage.setItem(FONTS_STORAGE_KEY, JSON.stringify(fonts));
  } catch { }
}

// Value for the CSS font shorthand. Family and generic come from the fixed list above.
function fontCss(font) {
  const generic = FONT_FAMILIES.find(([name]) => name === font.family)?.[1] ?? "sans-serif";
  // The size is in points, as the font dialog and the client show it: 10 pt is 13.33 px.
  const px = (font.size * 4) / 3;
  return `${FONT_STYLES[font.style]} ${px.toFixed(2)}px "${font.family}", ${generic}`;
}

function applyFonts(fonts) {
  const root = document.documentElement.style;
  for (const area of FONT_AREAS) {
    if (fonts[area.id]) root.setProperty(area.prop, fontCss(fonts[area.id]));
    else root.removeProperty(area.prop);
  }
}

let fontSettings = readFonts();
applyFonts(fontSettings);

// Select Font dialog. Works on a draft: Cancel drops it, OK saves and applies it.
let fontDialog = null;

function closeFontDialog() {
  if (!fontDialog) return;
  fontDialog.host.remove();
  fontDialog = null;
}

function openFontDialog() {
  if (fontDialog) return;
  const host = document.createElement("div");
  host.id = "font-modal-container";
  const option = (value, label = value) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`;
  const sizes = Array.from({ length: FONT_SIZE_MAX - FONT_SIZE_MIN + 1 }, (_, i) => String(FONT_SIZE_MIN + i));
  host.innerHTML = `
    <div class="modal-overlay" id="font-modal-backdrop">
      <div class="modal-card font-dialog" role="dialog" aria-modal="true" aria-labelledby="font-title">
        <h2 class="modal-title" id="font-title">${t("font.title")}</h2>
        <div class="font-dialog-body">
          <label class="font-wide"><span>${t("font.area")}</span><select id="font-area" class="form-input">${FONT_AREAS.map((a) => option(a.id, t(a.labelKey))).join("")}</select></label>
          <label><span>${t("font.font")}</span><select id="font-family" class="form-input">${FONT_FAMILIES.map(([name]) => option(name)).join("")}</select></label>
          <label><span>${t("font.size")}</span><select id="font-size" class="form-input">${sizes.map((s) => option(s)).join("")}</select></label>
          <label class="font-wide"><span>${t("font.style")}</span><select id="font-style" class="form-input">${Object.keys(FONT_STYLES).map((s) => option(s, t(`fontStyle.${s}`))).join("")}</select></label>
          <div class="font-preview" id="font-preview">AaBbYyZz 0123456789</div>
          <label class="options-toggle font-wide"><input id="font-set-default" type="checkbox" checked /> ${t("font.setDefault")}</label>
          <label class="options-toggle font-wide"><input id="font-use-default" type="checkbox" /> ${t("font.useDefault")}</label>
        </div>
        <div class="options-dialog-actions">
          <button id="font-ok" class="btn btn-primary" type="button">${t("common.ok")}</button>
          <button id="font-cancel" class="btn" type="button">${t("common.cancel")}</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(host);

  const draft = {};
  for (const [id, font] of Object.entries(fontSettings)) draft[id] = { ...font };
  fontDialog = { host, draft, area: "default" };

  const $ = (id) => host.querySelector(`#${id}`);
  const controls = [$("font-family"), $("font-size"), $("font-style")];
  const readControls = () => sanitizeFont({ family: $("font-family").value, size: Number($("font-size").value), style: $("font-style").value });

  // Shows the area's own font, or the font it inherits, and what the preview looks like.
  const sync = () => {
    const area = fontDialog.area;
    const own = draft[area];
    const font = own || draft.default || FONT_BUILTIN;
    $("font-family").value = font.family;
    $("font-size").value = String(font.size);
    $("font-style").value = font.style;
    const isDefault = area === "default";
    $("font-use-default").checked = !isDefault && !own;
    $("font-use-default").disabled = isDefault;
    $("font-set-default").disabled = !isDefault;
    for (const el of controls) el.disabled = !isDefault && !own;
    $("font-preview").style.font = fontCss(font);
  };

  $("font-area").addEventListener("change", (event) => {
    fontDialog.area = FONT_AREAS.some((a) => a.id === event.target.value) ? event.target.value : "default";
    sync();
  });
  for (const el of controls) {
    el.addEventListener("change", () => {
      const font = readControls();
      if (font) draft[fontDialog.area] = font;
      // Default with "Set as default" checked is applied to every area: drop their own fonts.
      if (fontDialog.area === "default" && $("font-set-default").checked) {
        for (const area of FONT_AREAS) if (area.id !== "default") delete draft[area.id];
      }
      sync();
    });
  }
  $("font-use-default").addEventListener("change", (event) => {
    if (event.target.checked) {
      delete draft[fontDialog.area];
    } else {
      const font = readControls();
      if (font) draft[fontDialog.area] = font;
    }
    sync();
  });
  $("font-ok").addEventListener("click", () => {
    const next = {};
    for (const area of FONT_AREAS) {
      const font = sanitizeFont(draft[area.id]);
      if (font) next[area.id] = font;
    }
    const pinLog = isLogAtBottom();
    fontSettings = next;
    saveFonts(fontSettings);
    applyFonts(fontSettings);
    closeFontDialog();
    clearRowCaches();
    render({ pinLog });
  });
  $("font-cancel").addEventListener("click", closeFontDialog);

  sync();
  $("font-area").focus();
}

const systemDarkQuery = window.matchMedia?.("(prefers-color-scheme: dark)") ?? null;
let followSystemTheme = readFollowSystemThemePreference();

function systemThemeName() {
  return systemDarkQuery?.matches ? "dark" : "light";
}

let activeTheme = followSystemTheme ? systemThemeName() : readThemePreference();
document.documentElement.dataset.theme = activeTheme;

let activeUiStyle = readUiStylePreference();
document.documentElement.dataset.style = activeUiStyle;

function applyTheme(theme, persist = true) {
  activeTheme = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = activeTheme;
  if (persist) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, activeTheme);
    } catch { }
  }
  followThemeScheme();
  syncViewMenu();
}

function applyUiStyle(style, persist = true) {
  const pinLog = isLogAtBottom();
  activeUiStyle = (style === "classic" || style === "fluent" || style === "modern-fluent") ? style : "modern-fluent";
  document.documentElement.dataset.style = activeUiStyle;
  if (persist) {
    try {
      localStorage.setItem(UI_STYLE_STORAGE_KEY, activeUiStyle);
    } catch { }
  }
  applyWorkspaceWidths();
  followThemeScheme();
  rendered.nickSrc = null;
  clearRowCaches();
  rendered.sidebarStructure = null;
  render({ pinLog });
}

function syncDarkModeCheckbox() {
  const box = document.getElementById("options-dark-mode");
  if (!box) return;
  box.checked = activeTheme === "dark";
  box.disabled = followSystemTheme;
}

function onSystemThemeChange() {
  if (!followSystemTheme) return;
  applyTheme(systemThemeName(), false);
  syncDarkModeCheckbox();
}

if (systemDarkQuery) {
  if (typeof systemDarkQuery.addEventListener === "function") {
    systemDarkQuery.addEventListener("change", onSystemThemeChange);
  } else if (typeof systemDarkQuery.addListener === "function") {
    systemDarkQuery.addListener(onSystemThemeChange);
  }
}

// Application State
const state = {
  // Result of the last language import, export or removal, shown in Options > Display.
  languageNotice: "",
  networks: {},
  // PREFIX pairs per network id from the backend: [[mode, symbol], ...].
  networkPrefix: {},
  active_network: null,
  commandHistory: [],
  historyIndex: -1,
  showConnectModal: false,
  showFishModal: false,
  showOptionsModal: false,
  showNotesModal: false,
  optionsPage: "connect-options",
  optionsOpen: { connect: true, irc: true, sounds: true, mouse: true, dcc: true },
  fishKeysList: [],
  // "", "CBC" or "ECB": the key manager shows keys of that mode only.
  fishModeFilter: "",
  fishSearchQuery: "",
  fishStatusTarget: null,
  fishStatusRequest: 0,
  quickTarget: "",
  quickKey: "",
  quickNetwork: "",
  quickFishMode: "ecb",
  showNicklist: true,
  showSwitchbar: readSwitchbarPreference(),
  showMenubar: readViewFlag("showMenubar", true),
  showToolbar: readViewFlag("showToolbar", true),
  showTreebar: readViewFlag("showTreebar", true),
  // Modern hides the server strip until it is switched on; the other styles keep showing it.
  showServerList: readViewFlag("showServerList", activeUiStyle !== "modern-fluent"),
  compact: readViewFlag("compact", false),
  // Window state is not persisted: the window always starts normal.
  fullscreen: false,
  onTop: false,
  // Stops the attention flashing for queries.
  doNotDisturb: readViewFlag("doNotDisturb", false),
  nickColors: readViewFlag("nickColors", true),
  showNicklistAvatars: readViewFlag("showNicklistAvatars", true),
  showChatAvatars: readViewFlag("showChatAvatars", false),
  logColumns: readViewFlag("logColumns", false),
  showServerBadges: readViewFlag("showServerBadges", true),
  showChannelBadges: readViewFlag("showChannelBadges", true),
  collapsedNets: {},
  // Query buffers that got a message while not active, keyed by "network/buffer" (lowercased).
  attention: new Set(),
};

// Last rendered output per region. The DOM is only touched when a freshly
// computed value differs from the one stored here.
const rendered = {
  sidebar: null,
  sidebarStructure: null,
  switchbar: null,
  switchbarStructure: null,
  nicklist: null,
  nickSrc: null,
  nickNet: null,
  topic: null,
  fishBadge: null,
  log: null, // { key, count, first, last }
};

// Backend counters the user has already seen, keyed by "net/buffer".
const readBaseline = {};
// Locally created buffers the backend does not know about yet.
const pendingBuffers = new Set();
let lastBackendRevision = null;
// WHOIS answers are read once each: per network, the id of the newest status message already looked at.
const whoisScannedByNet = new Map();
// Local notices get negative ids, so they are never taken for backend messages.
let localNoticeId = 0;
function nextLocalId() {
  localNoticeId -= 1;
  return localNoticeId;
}
// The first sync asks for every message; later syncs get only what is new (see applyMessageMode).
let needsFullSnapshot = true;
// Newest messages kept for a buffer nobody has open; each sync sends this many at most.
const UI_TAIL_KEEP = 200;
// Buffers whose whole scrollback the UI holds, oldest first, with the scrollback setting it was loaded
// with. Switching back to one of them draws every line at once: no get_buffer_history round trip, and
// the scrollbar has its final size on the first frame. A buffer that falls out keeps only the tail.
const FULL_HISTORY_MAX = 8;
const fullHistory = new Map();
function hasFullHistory(mark) {
  return (fullHistory.get(mark)?.limit ?? 0) >= scrollbackLines();
}
function noteFullHistory(networkId, key) {
  const mark = `${networkId}/${key}`;
  fullHistory.delete(mark);
  fullHistory.set(mark, { networkId, key, limit: scrollbackLines() });
  while (fullHistory.size > FULL_HISTORY_MAX) {
    const [oldest, entry] = fullHistory.entries().next().value;
    fullHistory.delete(oldest);
    const net = state.networks[entry.networkId];
    const buf = net?.buffers[entry.key];
    const shown = state.active_network === entry.networkId && net.active_buffer === entry.key;
    if (buf && !shown && buf.messages?.length > UI_TAIL_KEEP) buf.messages = buf.messages.slice(-UI_TAIL_KEEP);
  }
}
// Scrollback of the open buffer (Options > Display > General), within the backend's own cap.
function scrollbackLines() {
  const n = parseInt(appOptions.scrollbackLines, 10);
  return Math.min(2000, Math.max(200, Number.isFinite(n) ? n : 2000));
}

function setText(el, value) {
  if (el && el.textContent !== value) el.textContent = value;
}

function invalidateLog() {
  rendered.log = null;
}

function clearRowCaches() {
  rowHtmlCache.clear();
  logWin.heightBySig.clear();
  rendered.log = null;
}

function parseFishKey(value) {
  const match = /^(cbc|ecb):(.*)$/is.exec(value || "");
  return match
    ? { mode: match[1].toLowerCase(), key: match[2] }
    : { mode: "ecb", key: value || "" };
}

function formatFishKey(key, mode) {
  const rawKey = parseFishKey(key).key;
  return mode === "cbc" ? `cbc:${rawKey}` : rawKey;
}

// Bare keys stay ECB, the mode every FiSH client reads. CBC needs an explicit "cbc:".
function formatFishCommandKey(key) {
  if (/^cbc:/i.test(key)) return `cbc:${key.slice(4)}`;
  if (/^ecb:/i.test(key)) return key.slice(4);
  return key;
}

// Initial DOM Shell Mount (runs once)
let updateModern;
function mountAppShell() {
  const app = document.getElementById("app");
  if (!app) return;

  app.innerHTML = `
    <div class="m-top">
    <header class="app-menu-bar" role="menubar" aria-label="Application menu" data-i18n-aria-label="menu.aria">
      <details class="menu-dropdown">
        <summary role="menuitem" data-i18n="menu.file">File</summary>
        <div class="menu-popover" role="menu">
          <button type="button" role="menuitem" data-menu-action="connect" data-i18n="menu.connect">Connect to server…</button>
          <button type="button" role="menuitem" data-menu-action="connect-all" data-i18n="menu.connectAll">Connect all</button>
          <div class="menu-separator" role="separator"></div>
          <button type="button" role="menuitem" data-menu-action="check-update" data-i18n="menu.checkUpdate">Check for updates…</button>
        </div>
      </details>
      <details class="menu-dropdown">
        <summary role="menuitem" data-i18n="menu.view">View</summary>
        <div class="menu-popover" role="menu">
          <button type="button" role="menuitem" data-menu-action="toggle-nicklist" data-i18n="menu.toggleNicklist">Show or hide nick list</button>
          <div class="menu-separator" role="separator"></div>
          <button type="button" role="menuitemcheckbox" class="has-key" aria-checked="true" data-menu-action="toggle-menubar"><span data-i18n="menu.menubar">Menubar</span><kbd class="menu-key">Alt+M</kbd></button>
          <button type="button" role="menuitemcheckbox" aria-checked="true" data-menu-action="toggle-toolbar" data-i18n="menu.toolbar">Toolbar</button>
          <button type="button" role="menuitemcheckbox" aria-checked="false" data-menu-action="toggle-switchbar" data-i18n="menu.switchbar">Switchbar</button>
          <button type="button" role="menuitemcheckbox" aria-checked="true" data-menu-action="toggle-treebar" data-i18n="menu.treebar">Treebar</button>
          <button type="button" role="menuitemcheckbox" aria-checked="true" data-menu-action="toggle-serverlist" data-i18n="menu.serverList">Server list</button>
          <div class="menu-separator" role="separator"></div>
          <button type="button" role="menuitemradio" aria-checked="true" data-menu-action="set-normal" data-i18n="menu.normal">Normal</button>
          <button type="button" role="menuitemradio" aria-checked="false" data-menu-action="set-compact" data-i18n="menu.compact">Compact</button>
          <div class="menu-separator" role="separator"></div>
          <button type="button" role="menuitem" data-menu-action="open-font" data-i18n="menu.font">Font…</button>
          <button type="button" role="menuitem" class="has-key" data-menu-action="open-colors"><span data-i18n="menu.colors">Colors…</span><kbd class="menu-key">Alt+K</kbd></button>
          <button type="button" role="menuitem" class="has-key" data-menu-action="open-abook"><span data-i18n="menu.abook">Address Book…</span><kbd class="menu-key">Alt+B</kbd></button>
          <button type="button" role="menuitem" data-menu-action="open-themes" data-i18n="menu.themes">Themes…</button>
          <div class="menu-separator" role="separator"></div>
          <button type="button" role="menuitemcheckbox" aria-checked="false" data-menu-action="toggle-fullscreen" data-i18n="menu.fullscreen">Full Screen</button>
          <button type="button" role="menuitemcheckbox" aria-checked="false" data-menu-action="toggle-ontop" data-i18n="menu.onTop">On Top</button>
        </div>
      </details>
      <details class="menu-dropdown">
        <summary role="menuitem" data-i18n="menu.tools">Tools</summary>
        <div class="menu-popover" role="menu">
          <button type="button" role="menuitemcheckbox" aria-checked="false" data-menu-action="toggle-dnd" data-i18n="menu.dnd">Do Not Disturb</button>
          <div class="menu-separator" role="separator"></div>
          <button type="button" role="menuitem" class="has-key" data-menu-action="open-options"><span data-i18n="menu.options">Options…</span><kbd class="menu-key">Alt+O</kbd></button>
          <div class="menu-separator" role="separator"></div>
          <button type="button" role="menuitem" class="has-key" data-menu-action="open-script-editor"><span data-i18n="menu.scriptEditor">Scripts Editor…</span><kbd class="menu-key">Alt+R</kbd></button>
          <button type="button" role="menuitem" data-menu-action="avatar" data-i18n="avatar.menu">My avatar…</button>
          <button type="button" role="menuitem" data-menu-action="open-ircv3-profile" data-i18n="meta.menu">IRCv3 Profile…</button>
          <button type="button" role="menuitem" class="has-key" data-menu-action="open-global-search"><span data-i18n="menu.searchAll">Search all history…</span><kbd class="menu-key">Ctrl+Shift+F</kbd></button>
          <button type="button" role="menuitem" data-menu-action="open-server-manager" data-i18n="menu.serverManager">Server manager…</button>
          <button type="button" role="menuitem" data-menu-action="open-bouncer" data-i18n="menu.bouncer">soju Bouncer Networks…</button>
          <button type="button" role="menuitem" data-menu-action="open-znc-control" data-i18n="menu.zncControl">ZNC Control Center…</button>
          <button type="button" role="menuitem" data-menu-action="open-unreal-admin" data-i18n="menu.unrealAdmin">UnrealIRCd Admin…</button>
          <div class="menu-separator" role="separator"></div>
          <button type="button" role="menuitem" class="has-key" data-menu-action="open-colors"><span data-i18n="menu.colors">Colors…</span><kbd class="menu-key">Alt+K</kbd></button>
          <div class="menu-separator" role="separator"></div>
          <button type="button" role="menuitem" class="has-key" data-menu-action="open-abook"><span data-i18n="menu.abook">Address Book…</span><kbd class="menu-key">Alt+B</kbd></button>
          <div class="menu-separator" role="separator"></div>
          <button type="button" role="menuitem" data-menu-action="open-fish" data-i18n="menu.fish">FiSH key manager…</button>
        </div>
      </details>
      <button type="button" class="menu-fish" id="btn-menu-fish" data-i18n="menu.fishTop">FiSH</button>
    </header>

    <div class="app-toolbar main-toolbar" role="toolbar" aria-label="IRC actions" data-i18n-aria-label="tb.aria">
      <div class="toolbar-group">
        <button id="btn-open-connect" class="toolbar-button toolbar-icon" type="button" title="Connect to server" aria-label="Connect" data-i18n-title="tb.connect" data-i18n-aria-label="tb.connectAria">${icons.connect}</button>
        <button id="btn-load-connectd" class="toolbar-button toolbar-icon" type="button" title="Connect all" aria-label="Connect all" data-i18n-title="tb.connectAll" data-i18n-aria-label="tb.connectAll">${icons.connectAll}</button>
        <span class="toolbar-divider" aria-hidden="true"></span>
        <button id="btn-join" class="toolbar-button toolbar-icon" type="button" title="Join channel" aria-label="Join channel" data-i18n-title="tb.join" data-i18n-aria-label="tb.join">${icons.join}</button>
        <button id="btn-list" class="toolbar-button toolbar-icon" type="button" title="Channel list" aria-label="Channel list" data-i18n-title="tb.list" data-i18n-aria-label="tb.list">${icons.channelList}</button>
        <span class="toolbar-divider" aria-hidden="true"></span>
        <button id="btn-open-options" class="toolbar-button toolbar-icon" type="button" title="Options" aria-label="Options" data-i18n-title="tb.options" data-i18n-aria-label="tb.options">${icons.options}</button>
        <button id="btn-open-script-editor" class="toolbar-button toolbar-icon" type="button" title="Scripts Editor" aria-label="Scripts Editor" data-i18n-title="tb.scripts" data-i18n-aria-label="tb.scripts">${icons.scripts}</button>
        <button id="btn-open-font" class="toolbar-button toolbar-icon" type="button" title="Font" aria-label="Font" data-i18n-title="tb.font" data-i18n-aria-label="tb.font">${icons.font}</button>
        <button id="btn-open-colors" class="toolbar-button toolbar-icon" type="button" title="Colors (Alt+K)" aria-label="Colors" data-i18n-title="tb.colors" data-i18n-aria-label="tb.colorsAria">${icons.colors}</button>
        <button id="btn-open-abook" class="toolbar-button toolbar-icon" type="button" title="Address Book (Alt+B)" aria-label="Address Book" data-i18n-title="tb.abook" data-i18n-aria-label="tb.abookAria">${icons.addressBook}</button>
        <button id="btn-open-fish" class="toolbar-button toolbar-icon" type="button" title="FiSH Blowfish Key Manager" aria-label="FiSH keys" data-i18n-title="tb.fish" data-i18n-aria-label="tb.fishAria">${icons.fishKeys}</button>
      </div>
      <div class="toolbar-rss" id="toolbar-rss" style="${appOptions.rssEnabled ? '' : 'display:none;'}">
        <button type="button" class="rss-badge" id="btn-rss-badge" title="RSS News Feed (Click to configure in Options)" data-i18n-title="tb.rss">
          <span class="rss-dot"></span>
          <span>RSS</span>
        </button>
        <div class="rss-viewport" id="rss-viewport">
          <div class="rss-ticker-track" id="rss-ticker-track">
            <span class="rss-empty-hint" data-i18n="tb.rssLoading">Loading RSS feeds...</span>
          </div>
        </div>
      </div>
      <span class="toolbar-divider" aria-hidden="true"></span>
      <span class="toolbar-product"><span>Ferric</span></span>
    </div>

    </div>
    <div class="workspace">
      <aside class="sidebar" id="sidebar" aria-label="Servers and channels" data-i18n-aria-label="ws.sidebarAria">
        <div class="sidebar-heading">
          <span data-i18n="ws.servers">Servers</span>
          <span id="brand-stats">0/0</span>
        </div>
        <div id="nav-section" class="nav-section"></div>
      </aside>

      <div class="workspace-resizer resizer-left" id="sidebar-resizer" role="separator" aria-orientation="vertical" aria-label="Resize channel list" tabindex="0" title="Drag to resize (double-click to reset)" data-i18n-aria-label="ws.resizeChannels" data-i18n-title="ws.resizeHint"></div>

      <main class="chat-container">
        <header class="topic-bar">
          <div class="topic-heading">
            <strong id="topic-title" class="active-title" data-i18n="ws.noBuffer">No buffer</strong>
            <span class="topic-sep" aria-hidden="true">—</span>
            <span id="topic-text" class="topic-text" data-i18n="ws.connectHint">Connect to a server to start chatting.</span>
          </div>
          <div class="topic-actions">
            <button id="btn-topic-fish" class="fish-status-badge badge-off" style="display:none;" title="FiSH encryption status" data-i18n-title="fish.statusTitle">
              <span class="fish-icon">FiSH</span> <span class="fish-label">Off</span>
            </button>
          </div>
        </header>

        <form id="log-find" class="log-find" hidden>
          <input id="log-find-input" class="log-find-input" type="search" autocomplete="off" spellcheck="false" placeholder="Find" data-i18n-placeholder="find.placeholder" aria-label="Find" data-i18n-aria-label="find.placeholder" />
          <span id="log-find-count" class="log-find-count"></span>
          <button type="button" class="log-find-btn" data-find="prev" title="Previous" data-i18n-title="find.prev" aria-label="Previous" data-i18n-aria-label="find.prev">↑</button>
          <button type="button" class="log-find-btn" data-find="next" title="Next" data-i18n-title="find.next" aria-label="Next" data-i18n-aria-label="find.next">↓</button>
          <button type="button" class="log-find-btn log-find-toggle" data-find="case" aria-pressed="false" title="Match case" data-i18n-title="find.case" aria-label="Match case" data-i18n-aria-label="find.case">Aa</button>
          <button type="button" class="log-find-btn log-find-toggle" data-find="word" aria-pressed="false" title="Whole word" data-i18n-title="find.word" aria-label="Whole word" data-i18n-aria-label="find.word">ab</button>
          <button type="button" class="log-find-btn log-find-toggle" data-find="re" aria-pressed="false" title="Regular expression" data-i18n-title="find.re" aria-label="Regular expression" data-i18n-aria-label="find.re">.*</button>
          <button type="button" class="log-find-btn log-find-close" data-find="close" title="Close" data-i18n-title="find.close" aria-label="Close" data-i18n-aria-label="find.close">×</button>
        </form>

        <div id="history-load-bar" class="history-load-bar" hidden>
          <button type="button" id="btn-load-older-history" class="btn history-load-btn" data-i18n="ws.loadOlderHistory">Load older messages</button>
        </div>

        <div id="messages-log" class="messages-log" aria-live="polite">
          <div class="empty-state" data-i18n="ws.noServer">No server connected</div>
        </div>

        <footer class="input-area">
          <div id="typing-indicator" class="typing-indicator" aria-live="polite"></div>
          <div id="reply-banner" class="reply-banner hidden">
            <span id="reply-banner-text" class="reply-banner-text"></span>
            <button type="button" id="reply-banner-cancel" class="reply-banner-cancel" title="Cancel reply" data-i18n-title="ws.cancelReply" aria-label="Cancel reply" data-i18n-aria-label="ws.cancelReply">×</button>
          </div>
          <div class="input-row">
            <textarea
              id="chat-input"
              class="chat-input"
              rows="1"
              placeholder="Type /server <host> or use Connect to start chatting" data-i18n-placeholder="ws.inputIdle"
              autocomplete="off"
              spellcheck="false"
            ></textarea>
            <button
              type="button"
              id="emoji-picker-btn"
              class="emoji-picker-btn"
              title="Insert emoji" data-i18n-title="ws.emojiBtn"
              aria-label="Insert emoji" data-i18n-aria-label="ws.emojiBtn"
            >😀</button>
          </div>
        </footer>
      </main>

      <div class="workspace-resizer resizer-right" id="nicklist-resizer" role="separator" aria-orientation="vertical" aria-label="Resize nick list" tabindex="0" title="Drag to resize (double-click to reset)" data-i18n-aria-label="ws.resizeNicks" data-i18n-title="ws.resizeHint"></div>

      <aside class="nicklist" id="nicklist" aria-label="Nick list" data-i18n-aria-label="ws.nickList">
        <div class="nicklist-header">
          <span class="network-header-label" data-i18n="ws.nickList">Users</span>
          <span id="nicklist-count">0</span>
        </div>
        <div id="nicklist-users" class="nicklist-users"></div>
        <div id="monitor-section" class="monitor-section hidden">
          <div class="nicklist-header">
            <span class="network-header-label" data-i18n="ws.monitorOnline">Online</span>
            <span id="monitor-count">0</span>
          </div>
          <div id="monitor-users" class="monitor-users"></div>
        </div>
      </aside>
    </div>

    <nav id="switchbar" class="switchbar" aria-label="Open chat windows" data-i18n-aria-label="ws.switchbarAria"></nav>

    <footer class="app-status" aria-live="polite">
      <span id="status-connection" class="status-connection" data-i18n="status.disconnected">Disconnected</span>
      <span id="status-network" data-i18n="status.noNetwork">No network</span>
      <span id="status-server" data-i18n="status.noServerShort">No server</span>
      <span id="status-buffer" class="status-buffer" data-i18n="ws.noBuffer">No buffer</span>
    </footer>

    <div id="modal-container"></div>
    <div id="context-menu" class="context-menu" style="display:none;"></div>
  `;

  updateModern = mountModern({
    state, networks: sortedNetworks, activate: activateBuffer, find: openLogFind,
    profile: showAvatar, connect: openConnectDialog, refresh: renderSoon,
    canFetchIcon: canFetchDirectly,
    fetchIcon: (url) => invoke("fetch_avatar", { url }),
    notify: pushStatusNotice,
    query: (network, nick) => void openQuery(network, nick),
    join: (network) => void runReferencePopupAction({ action: "join" }, { network }),
    openFavorite, searchHistory: openGlobalSearch, isTauri,
    clock: () => formatClock(Date.now()),
  });
  applyI18n(app);
  applyTheme(activeTheme, false);
  initColorSchemes();
  void loadLanguageFiles();
  initAddressBook();
  setAddressBookCallbacks(
    (cmd) => {
      const net = state.networks[state.active_network];
      if (net && isTauri) {
        if (cmd.startsWith("/")) {
          handleUserInput(cmd);
        } else {
          void invoke("send_raw", { network: state.active_network, raw: cmd });
        }
      }
    },
    () => {
      clearRowCaches();
      render();
    }
  );
  setOnColorsChanged(() => {
    clearRowCaches();
    render();
  });
  initZncControl({
    getSnapshot: () => state,
    sendRaw: async (network, raw) => {
      if (isTauri && network && raw) {
        await invoke("send_raw", { network, raw });
      }
    },
    onClose: () => focusChatInput(),
  });
  initUnrealAdmin({
    callRpc: async (args) => {
      if (!isTauri) throw new Error(t("ua.desktopOnly"));
      return await invoke("unreal_jsonrpc", args);
    },
    onClose: () => focusChatInput(),
  });
  applyWorkspaceWidths();
  attachStaticHandlers();
  initWorkspaceResizers();
  initContextMenu();
  rssManager.init();
  // Double-clicking the topic bar opens Channel Central for the active channel.
  document.querySelector(".topic-heading")?.addEventListener("dblclick", openChannelCentralForActive);
  // The empty part of the chat (the log itself, not a message row) does the same.
  // A click in the chat puts the cursor in the message box, unless the click ends a text selection.
  const messagesLog = document.getElementById("messages-log");
  let copiedOnMouseUp = false;
  messagesLog?.addEventListener("mousedown", (e) => {
    if (e.button === 0 && e.detail <= 1) copiedOnMouseUp = false;
  });
  messagesLog?.addEventListener("mouseup", (e) => {
    if (e.button !== 0) return;
    const text = extractChatSelectionText(messagesLog, e.ctrlKey || e.metaKey);
    if (text) {
      copiedOnMouseUp = true;
      void navigator.clipboard?.writeText(text).catch(() => {});
      window.getSelection()?.removeAllRanges();
    }
  });
  messagesLog?.addEventListener("click", (e) => {
    const previewLoadBtn = e.target.closest("[data-preview-url]");
    if (previewLoadBtn) {
      const trustHost = previewLoadBtn.dataset.trustHost;
      const url = previewLoadBtn.dataset.previewUrl;
      if (trustHost) trustPreviewHost(trustHost);
      if (url && canFetchDirectly()) {
        requestLinkPreview(url, {
          invoke,
          onUpdate: () => {
            rowHtmlCache.clear();
            const net = state.networks[state.active_network];
            const buf = net?.buffers?.[net.active_buffer];
            if (buf) buf._edited = true;
            renderSoon();
          },
        });
        rowHtmlCache.clear();
        const net = state.networks[state.active_network];
        const buf = net?.buffers?.[net.active_buffer];
        if (buf) buf._edited = true;
        renderSoon();
      }
      return;
    }
    const previewCard = e.target.closest("[data-preview-open]");
    if (previewCard?.dataset.previewOpen) {
      openExternalUrl(previewCard.dataset.previewOpen);
      return;
    }
    const pill = e.target.closest(".msg-reaction-pill");
    if (pill) {
      const msgid = pill.dataset.msgid;
      const emoji = pill.dataset.emoji;
      const remove = pill.classList.contains("is-mine");
      const net = state.networks[state.active_network];
      const buf = net?.buffers?.[net.active_buffer];
      if (net && buf && msgid && emoji) void sendReaction(net, buf, msgid, emoji, remove);
      return;
    }
    const quote = e.target.closest(".msg-reply-quote");
    if (quote?.dataset.replyTo) {
      const targetRow = messagesLog.querySelector(`.msg-row[data-msgid="${CSS.escape(quote.dataset.replyTo)}"]`);
      if (targetRow) targetRow.scrollIntoView({ block: "center" });
      return;
    }
    const input = document.getElementById("chat-input");
    if (!input || input.disabled || window.getSelection()?.toString()) return;
    input.focus({ preventScroll: true });
  });
  document.getElementById("btn-load-older-history")?.addEventListener("click", async () => {
    const net = state.networks[state.active_network];
    const buf = net?.buffers?.[net.active_buffer];
    if (!isTauri || !net || !buf) return;
    await invoke("load_older_chathistory", { network: net.id, buffer: buf.name, limit: 50 }).catch(() => {});
  });
  document.getElementById("reply-banner-cancel")?.addEventListener("click", () => {
    clearPendingReply();
    focusChatInput();
  });
  document.getElementById("emoji-picker-btn")?.addEventListener("click", (e) => {
    const btn = e.currentTarget;
    const input = document.getElementById("chat-input");
    if (!input || input.disabled) return;
    openEmojiPicker({
      anchor: btn,
      placeholder: t("ws.emojiSearch"),
      onSelect: (emoji) => {
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? input.value.length;
        input.setRangeText(emoji, start, end, "end");
        resizeChatInput(input);
        notifyTyping(true);
        input.focus({ preventScroll: true });
      },
    });
  });
  messagesLog?.addEventListener("dblclick", (e) => {
    const justCopied = copiedOnMouseUp;
    copiedOnMouseUp = false;
    if (justCopied || window.getSelection()?.toString()) return;
    if (e.target.closest("a, button, input, select, textarea, .msg-time, .msg-sender, .msg-tag, .msg-tag-who, .msg-content")) return;
    openChannelCentralForActive();
  });
  window.addEventListener("focus", () => {
    const active = document.activeElement;
    if (!active || active === document.body || active === document.documentElement) {
      focusChatInput();
    }
  });
}

function focusChatInput() {
  const input = document.getElementById("chat-input");
  if (!input || input.disabled) return;
  if (document.querySelector(".modal-overlay, .cc-backdrop, .options-submodal-overlay, .script-dlg-backdrop")) return;
  const menu = document.getElementById("context-menu");
  if (menu && menu.style.display !== "none") return;
  const active = document.activeElement;
  if (active && active !== document.body && active !== document.documentElement && active !== input) {
    if (active.matches("input, textarea, select, [contenteditable]")) return;
  }
  input.focus({ preventScroll: true });
}

// What Channel Central shows for one channel, read from the current state. Null when the channel
// buffer no longer exists.
function channelCentralViewFor(networkId, channelName) {
  const net = state.networks[networkId];
  const buf = net ? net.buffers[String(channelName).toLowerCase()] : null;
  if (!net || !buf || !buf.is_channel) return null;
  const ownNick = (net.current_nick || net.nick || "").toLowerCase();
  const send = (line) => {
    if (isTauri) void invoke("send_raw", { network: networkId, raw: line });
  };
  return {
    network: networkId,
    channel: buf.name,
    topic: buf.topic || "",
    setBy: buf.topic_set_by || "",
    history: buf.topic_history || [],
    flags: buf.channel_flags || "",
    key: buf.channel_key || null,
    limit: buf.channel_limit || null,
    bans: buf.bans || [],
    excepts: buf.excepts || [],
    invites: buf.invites || [],
    canOp: /[@&~]/.test(buf.users?.[ownNick]?.prefix || ""),
    send,
    onSetTopic: (text) => send(`TOPIC ${buf.name} :${text}`),
    openColorPicker: (input) => openChatColorPopup(input),
    // 324 gives the flags, key and limit; MODE with b, e and I gives the three lists (367/348/346).
    requestLists: () => {
      send(`MODE ${buf.name}`);
      send(`MODE ${buf.name} b`);
      send(`MODE ${buf.name} e`);
      send(`MODE ${buf.name} I`);
    },
  };
}

// Opens Channel Central for one channel: checks script alias "channel" first.
async function openChannelCentralFor(networkId, channelName) {
  const net = state.networks[networkId];
  const buf = net ? net.buffers[String(channelName).toLowerCase()] : null;
  if (!net || !buf || !buf.is_channel) return;
  if (isTauri) {
    try {
      const res = await invoke("run_script_alias", {
        name: "channel",
        args: [buf.name],
        network: networkId,
        buffer: buf.name,
      });
      if (res) {
        await syncFromBackend();
        return;
      }
    } catch (err) {
      console.error("run_script_alias error:", err);
    }
  }
  const next = channelCentralViewFor(networkId, buf.name);
  if (next) openChannelCentral(next);
}

// Opens Channel Central for the active channel buffer; does nothing on status or query buffers.
function openChannelCentralForActive() {
  const net = state.networks[state.active_network];
  const buf = net ? net.buffers[net.active_buffer] : null;
  if (!net || !buf || !buf.is_channel) return;
  void openChannelCentralFor(state.active_network, buf.name);
}

// Keeps an open Channel Central current while the server answers.
function refreshOpenChannelCentral() {
  const target = channelCentralTarget();
  if (!target) return;
  const next = channelCentralViewFor(target.network, target.channel);
  if (next) refreshChannelCentral(next);
}

const SIDEBAR_WIDTH_KEY = "ferric-sidebar-width";
const NICKLIST_WIDTH_KEY = "ferric-nicklist-width";
const DEFAULT_SIDEBAR_WIDTH = 176;
const DEFAULT_NICKLIST_WIDTH = 148;
const MODERN_SIDEBAR_WIDTH = 218;
const MODERN_NICKLIST_WIDTH = 200;
const MIN_SIDEBAR_WIDTH = 100;
const MIN_NICKLIST_WIDTH = 80;

function defaultSidebarWidth() {
  return activeUiStyle === "modern-fluent" ? MODERN_SIDEBAR_WIDTH : DEFAULT_SIDEBAR_WIDTH;
}

function defaultNicklistWidth() {
  return activeUiStyle === "modern-fluent" ? MODERN_NICKLIST_WIDTH : DEFAULT_NICKLIST_WIDTH;
}

function widthKey(key) {
  return activeUiStyle === "modern-fluent" ? key + "-modern" : key;
}

function readSavedWidth(key, fallback) {
  try {
    const val = parseInt(localStorage.getItem(widthKey(key)), 10);
    if (!isNaN(val) && val >= 50 && val <= 1200) return val;
  } catch { }
  return fallback;
}

function applyWorkspaceWidths() {
  const sbWidth = readSavedWidth(SIDEBAR_WIDTH_KEY, defaultSidebarWidth());
  const nlWidth = readSavedWidth(NICKLIST_WIDTH_KEY, defaultNicklistWidth());
  document.documentElement.style.setProperty("--sidebar-width", `${sbWidth}px`);
  document.documentElement.style.setProperty("--nicklist-width", `${nlWidth}px`);
}

function initWorkspaceResizers() {
  const sidebarResizer = document.getElementById("sidebar-resizer");
  const nicklistResizer = document.getElementById("nicklist-resizer");
  const sidebarEl = document.getElementById("sidebar");
  const nicklistEl = document.getElementById("nicklist");

  function setupResizer(resizer, targetEl, side, storageKey, defaultWidthFn, minWidth) {
    if (!resizer || !targetEl) return;

    let isDragging = false;
    let startX = 0;
    let startWidth = 0;

    const onPointerDown = (e) => {
      if (e.button !== 0) return;
      isDragging = true;
      startX = e.clientX;
      startWidth = targetEl.getBoundingClientRect().width;
      resizer.classList.add("is-active");
      try { resizer.setPointerCapture(e.pointerId); } catch { }
      document.body.classList.add("is-resizing");
      e.preventDefault();
    };

    const onPointerMove = (e) => {
      if (!isDragging) return;
      const delta = e.clientX - startX;
      const maxW = Math.floor(window.innerWidth * (side === "left" ? 0.55 : 0.45));
      const newWidth = Math.max(minWidth, Math.min(maxW, Math.round(side === "left" ? startWidth + delta : startWidth - delta)));
      const cssVar = side === "left" ? "--sidebar-width" : "--nicklist-width";
      document.documentElement.style.setProperty(cssVar, `${newWidth}px`);
    };

    const onPointerUp = (e) => {
      if (!isDragging) return;
      isDragging = false;
      resizer.classList.remove("is-active");
      try { resizer.releasePointerCapture(e.pointerId); } catch { }
      document.body.classList.remove("is-resizing");

      const currentWidth = Math.round(targetEl.getBoundingClientRect().width);
      try {
        localStorage.setItem(widthKey(storageKey), String(currentWidth));
      } catch { }
    };

    resizer.addEventListener("pointerdown", onPointerDown);
    resizer.addEventListener("pointermove", onPointerMove);
    resizer.addEventListener("pointerup", onPointerUp);
    resizer.addEventListener("pointercancel", onPointerUp);

    resizer.addEventListener("dblclick", () => {
      const defaultWidth = typeof defaultWidthFn === "function" ? defaultWidthFn() : defaultWidthFn;
      const cssVar = side === "left" ? "--sidebar-width" : "--nicklist-width";
      document.documentElement.style.setProperty(cssVar, `${defaultWidth}px`);
      try { localStorage.removeItem(widthKey(storageKey)); } catch { }
    });

    resizer.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const step = (e.shiftKey ? 20 : 6) * (e.key === "ArrowRight" ? 1 : -1) * (side === "left" ? 1 : -1);
        const currentWidth = Math.round(targetEl.getBoundingClientRect().width);
        const maxW = Math.floor(window.innerWidth * (side === "left" ? 0.55 : 0.45));
        const newWidth = Math.max(minWidth, Math.min(maxW, currentWidth + step));
        const cssVar = side === "left" ? "--sidebar-width" : "--nicklist-width";
        document.documentElement.style.setProperty(cssVar, `${newWidth}px`);
        try { localStorage.setItem(widthKey(storageKey), String(newWidth)); } catch { }
        e.preventDefault();
      }
    });
  }

  setupResizer(sidebarResizer, sidebarEl, "left", SIDEBAR_WIDTH_KEY, defaultSidebarWidth, MIN_SIDEBAR_WIDTH);
  setupResizer(nicklistResizer, nicklistEl, "right", NICKLIST_WIDTH_KEY, defaultNicklistWidth, MIN_NICKLIST_WIDTH);
}

// Input line history kept for the Up and Down keys.
const MAX_COMMAND_HISTORY = 200;
function rememberInput(text) {
  state.commandHistory.push(text);
  if (state.commandHistory.length > MAX_COMMAND_HISTORY) state.commandHistory.shift();
  state.historyIndex = state.commandHistory.length;
}

// The attach functions below bind to elements and to document/window that live for the whole
// session, so each runs its bindings once even if it is called again.
let delegatedHandlersAttached = false;
let staticHandlersAttached = false;
let contextMenuInitialized = false;

let avatarFrame = 0;
const changedAvatars = new Set();
const nickRows = new Map();
function refreshAvatars(network, nick) {
  if (activeUiStyle !== "modern-fluent" || network !== state.active_network) return;
  const net = state.networks[network];
  if (!net) return;
  const lower = nick?.toLowerCase();
  const own = (net.current_nick || net.nick || "").toLowerCase();
  if (lower && lower !== own && !state.showChatAvatars &&
      (!state.showNicklistAvatars || !net.buffers[net.active_buffer]?.users?.[lower])) return;
  // A reset or a long hidden burst needs only one refresh on return.
  if (!lower || changedAvatars.size >= 128) {
    changedAvatars.clear();
    changedAvatars.add(null);
  } else if (!changedAvatars.has(null)) changedAvatars.add(lower);
  if (!document.hidden && !avatarFrame) avatarFrame = requestAnimationFrame(flushAvatars);
}

function flushAvatars() {
  avatarFrame = 0;
  if (document.hidden) return;
  const net = state.networks[state.active_network];
  if (net && activeUiStyle === "modern-fluent") {
    const changed = nick => changedAvatars.has(null) || changedAvatars.has(nick?.toLowerCase());
    if (state.showNicklistAvatars) {
      const targets = changedAvatars.has(null) ? nickRows.keys() : changedAvatars;
      for (const nick of targets) {
        const el = nickRows.get(nick);
        if (!el) continue;
        const img = el.querySelector(".f-avatar");
        if (img) img.outerHTML = avatarHtml(net, el.dataset.nick);
        // Cached markup no longer describes the DOM. Keep the user-table fast path.
        rendered.nicklist = "";
      }
    }
    if (state.showChatAvatars && !state.compact) {
      const messages = net.buffers[net.active_buffer]?.messages;
      for (const row of logWin.rows) {
        const sender = messages?.[row.idx]?.sender;
        if (!sender || !changed(sender)) continue;
        const img = row.el.querySelector(".f-avatar");
        if (img) img.outerHTML = avatarHtml(net, sender);
      }
    }
    if (changed(net.current_nick || net.nick)) renderSoon();
  }
  changedAvatars.clear();
}

function openGlobalSearch(query = "") {
  if (!isTauri) return;
  openGlobalSearchDialog({
    query,
    activeNetwork: state.active_network,
    invoke,
    onJump: (netId, bufName, ts) => {
      if (state.networks[netId]?.buffers?.[bufName.toLowerCase()]) {
        activateBuffer(netId, bufName);
        if (ts > 0) {
          setTimeout(() => {
            const msgs = state.networks[netId]?.buffers?.[bufName.toLowerCase()]?.messages || [];
            const idx = msgs.findIndex((m) => m.timestamp === ts || Math.abs((m.timestamp || 0) - ts) < 1000);
            if (idx >= 0) {
              const log = document.getElementById("messages-log");
              if (log) syncLogWindow(log, msgs, logBufferKey(state.networks[netId].buffers[bufName.toLowerCase()]), { anchorIdx: idx });
            }
          }, 80);
        }
      }
    },
  });
}

function showAvatar(nick) {
  const net = state.networks[state.active_network];
  if (!net || activeUiStyle !== "modern-fluent") return;
  editAvatar(net, nick || net.current_nick || net.nick, invoke, () => {
    const current = state.networks[net.id];
    if (current && isTauri) syncAvatars(current, invoke);
    refreshAvatars(net.id, nick || net.current_nick || net.nick);
  }, canFetchDirectly());
}

function attachDelegatedHandlers() {
  if (delegatedHandlersAttached) return;
  delegatedHandlersAttached = true;
  const nav = document.getElementById("nav-section");
  const bar = document.getElementById("switchbar");
  const nicks = document.getElementById("nicklist-users");

  if (nav) {
    // The wheel is not intercepted: the browser's own scrolling is immediate, and the custom
    // smooth scroll that used to sit here lagged behind every notch.

    // Activate on pointer down so a re-render between down and up cannot swallow the click.
    nav.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || e.ctrlKey) return;
      if (e.target.closest(".btn-close-buf, .tree-box, .m-join")) return;
      const item = e.target.closest(".channel-item");
      if (item) {
        e.preventDefault(); // keep focus in the input line
        activateBuffer(item.dataset.net, item.dataset.buf);
        return;
      }
      // The collapse marker (.tree-box) returns early above, so only the network name activates status.
      const header = e.target.closest(".network-header");
      if (header && state.networks[header.dataset.net]) {
        e.preventDefault();
        activateBuffer(header.dataset.net, "status");
      }
    });

    nav.addEventListener("click", (e) => {
      const closeButton = e.target.closest(".btn-close-buf");
      if (closeButton) {
        closeBuffer(closeButton.dataset.net, closeButton.dataset.buf);
        return;
      }
      const box = e.target.closest(".tree-box");
      if (box) {
        const netId = box.dataset.toggleNet;
        if (!state.networks[netId]) return;
        state.collapsedNets[netId] = !state.collapsedNets[netId];
        snapshotScroll();
        updateSidebar();
        flushRestores();
      }
    });

    nav.addEventListener("dblclick", (e) => {
      if (e.target.closest(".btn-close-buf, .tree-box, .m-join")) return;
      const item = e.target.closest(".channel-item");
      const buf = item && state.networks[item.dataset.net]?.buffers?.[(item.dataset.buf || "").toLowerCase()];
      if (!buf) return;
      const isStatus = buf.name.toLowerCase() === "status";
      runMouseDblclick(isStatus ? "status" : buf.is_channel ? "channel" : "query", {
        network: item.dataset.net,
        nick: isStatus || buf.is_channel ? "" : buf.name,
        chan: buf.is_channel ? buf.name : "",
      });
    });

    nav.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const item = e.target.closest(".channel-item");
      if (!item || e.target !== item) return;
      e.preventDefault();
      activateBuffer(item.dataset.net, item.dataset.buf);
    });
  }

  if (bar) {
    bar.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || e.ctrlKey) return;
      const tab = e.target.closest(".switchbar-tab");
      if (!tab) return;
      e.preventDefault();
      activateBuffer(tab.dataset.net, tab.dataset.buf);
    });
    // Keyboard activation of a focused tab arrives as a click without pointer (detail 0).
    bar.addEventListener("click", (e) => {
      if (e.detail !== 0) return;
      const tab = e.target.closest(".switchbar-tab");
      if (tab) activateBuffer(tab.dataset.net, tab.dataset.buf);
    });
  }

  if (nicks) {
    nicks.addEventListener("click", (e) => {
      if (e.target.closest(".f-avatar")) showAvatar(e.target.closest(".nick-item")?.dataset.nick);
    });
    nicks.addEventListener("mousedown", (e) => {
      if (e.button === 0 || e.button === 2) e.preventDefault();
    });
    nicks.addEventListener("dblclick", (e) => {
      const el = e.target.closest(".nick-item");
      if (!el || !el.dataset.nick) return;
      const net = state.networks[state.active_network];
      const active = net?.buffers?.[net.active_buffer];
      runMouseDblclick("nicklist", {
        network: state.active_network,
        nick: el.dataset.nick,
        chan: active?.is_channel ? active.name : "",
      });
    });
    nicks.addEventListener("click", (e) => {
      selectNickFromClick(e);
      const input = document.getElementById("chat-input");
      if (input && !input.disabled) input.focus({ preventScroll: true });
    });
  }

  const monitorUsers = document.getElementById("monitor-users");
  if (monitorUsers) {
    monitorUsers.addEventListener("dblclick", (e) => {
      const el = e.target.closest(".monitor-nick");
      if (!el?.dataset.nick) return;
      const netId = el.dataset.net || state.active_network;
      if (netId) void openQuery(netId, el.dataset.nick);
    });
  }
}

function openConnectDialog() {
  dismissSlotDialogs();
  state.showConnectModal = true;
  clearFishDialog();
  state.showOptionsModal = false;
  state.showNotesModal = false;
  renderModal();
}

function attachStaticHandlers() {
  if (staticHandlersAttached) return;
  staticHandlersAttached = true;
  attachDelegatedHandlers();

  document.addEventListener("click", (event) => {
    const currentMenu = event.target.closest(".menu-dropdown");
    document.querySelectorAll(".menu-dropdown[open]").forEach((menu) => {
      if (menu !== currentMenu) menu.open = false;
    });
  });

  // Once a menu is open, hovering another top-level menu switches to it immediately.
  document.querySelectorAll(".app-menu-bar .menu-dropdown").forEach((menu) => {
    menu.addEventListener("pointerenter", () => {
      const openMenu = document.querySelector(".app-menu-bar .menu-dropdown[open]");
      if (openMenu && openMenu !== menu) {
        openMenu.open = false;
        menu.open = true;
      }
    });
  });

  document.addEventListener("keydown", (event) => {
    // Page keys scroll the chat while the cursor stays in the input line.
    if ((event.key === "PageUp" || event.key === "PageDown") && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
      const field = event.target.closest?.("input, textarea, select, [contenteditable]");
      const log = document.getElementById("messages-log");
      if (!log || (field && !field.classList.contains("chat-input")) || document.querySelector(".modal-overlay, dialog[open]")) return;
      event.preventDefault();
      log.scrollBy({ top: (event.key === "PageUp" ? -0.9 : 0.9) * log.clientHeight, behavior: "instant" });
      return;
    }
    if (event.key === "Escape") {
      if (closeLogFind()) return;
      document.querySelectorAll(".menu-dropdown[open]").forEach((menu) => { menu.open = false; });
      if (state.showOptionsModal) closeOptionsModal();
      if (state.showNotesModal) closeNotesModal();
      if (isColorsModalOpen()) closeColorsModal();
      if (isAddressBookModalOpen()) closeAddressBookModal();
      if (isServerManagerOpen()) closeServerManager();
      if (isZncControlOpen()) closeZncControl();
      closeFontDialog();
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === "KeyO") {
      event.preventDefault();
      openOptionsModal();
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === "KeyK") {
      event.preventDefault();
      openColorsModal();
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === "KeyB") {
      event.preventDefault();
      openAddressBookModal();
    }
    // Alt+M also brings the menubar back: with it hidden the View menu is out of reach.
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === "KeyM") {
      event.preventDefault();
      if (activeUiStyle === "modern-fluent") document.getElementById("m-logo")?.click();
      else toggleViewFlag("showMenubar");
    }
    // Alt+R opens the script editor.
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === "KeyR") {
      event.preventDefault();
      scriptEditor.open();
    }
    const findKey = (event.ctrlKey || event.metaKey) && !event.altKey && event.code === "KeyF";
    const inScriptEditor = event.target instanceof Element && event.target.closest("#script-editor-root");
    if (findKey && !inScriptEditor && !event.defaultPrevented) {
      event.preventDefault();
      if (event.shiftKey) {
        openGlobalSearch();
      } else {
        openLogFind();
      }
    } else if (!inScriptEditor && !event.altKey && !event.ctrlKey && !event.metaKey && event.key === "F3" && isLogFindOpen()) {
      event.preventDefault();
      stepLogFind(event.shiftKey ? -1 : 1);
    }
  });
  bindLogFind();

  document.getElementById("btn-menu-fish")?.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    document.querySelectorAll(".menu-dropdown[open]").forEach((el) => { el.open = false; });
    const menu = document.getElementById("context-menu");
    if (!menu) return;
    const net = state.networks[state.active_network];
    const buf = net ? net.buffers[net.active_buffer] : null;
    const fishKind = !buf || buf.name.toLowerCase() === "status" ? "menu" : buf.is_channel ? "channel" : "query";
    const rect = event.currentTarget.getBoundingClientRect();
    showReferencePopup(menu, "fishbar", {
      network: net?.id || "",
      channel: buf?.is_channel ? buf.name : "",
      nick: fishKind === "query" ? buf.name : "",
      nicks: [],
      fishTarget: fishKind === "menu" ? "" : buf.name,
      fishKind,
    }, rect.left, rect.bottom + 1);
  });

  document.querySelectorAll("[data-menu-action]").forEach((item) => {
    item.addEventListener("click", () => {
      const menu = item.closest("details");
      if (menu) menu.open = false;

      switch (item.dataset.menuAction) {
        case "connect":
          document.getElementById("btn-open-connect")?.click();
          break;
        case "connect-all":
          document.getElementById("btn-load-connectd")?.click();
          break;
        case "check-update":
          void checkForUpdate(true);
          break;
        case "open-fish":
          document.getElementById("btn-open-fish")?.click();
          break;
        case "open-options":
          openOptionsModal();
          break;
        case "open-script-editor":
          scriptEditor.open();
          break;
        case "avatar":
          showAvatar();
          break;
        case "open-server-manager":
          openServerManagerDialog();
          break;
        case "open-znc-control":
          dismissSlotDialogs();
          closeSideDialogs();
          openZncControl();
          break;
        case "open-unreal-admin":
          dismissSlotDialogs();
          closeSideDialogs();
          openUnrealAdmin();
          break;
        case "open-ircv3-profile": {
          const net = state.networks[state.active_network];
          if (net) {
            openProfileMetadataDialog({
              net,
              invoke,
              refresh: () => { rowHtmlCache.clear(); renderSoon(); },
              openAvatar: (n) => showAvatar(n),
            });
          }
          break;
        }
        case "open-global-search":
          openGlobalSearch();
          break;
        case "open-bouncer": {
          const net = state.networks[state.active_network];
          if (net) {
            openBouncerNetworksDialog({
              net,
              invoke,
              getNet: () => state.networks[net.id],
            });
          }
          break;
        }
        case "toggle-nicklist":
          state.showNicklist = !state.showNicklist;
          render();
          break;
        case "toggle-switchbar":
          state.showSwitchbar = !state.showSwitchbar;
          try {
            localStorage.setItem(SWITCHBAR_STORAGE_KEY, state.showSwitchbar ? "on" : "off");
          } catch { }
          render();
          break;
        case "toggle-menubar":
          toggleViewFlag("showMenubar");
          break;
        case "toggle-toolbar":
          toggleViewFlag("showToolbar");
          break;
        case "toggle-treebar":
          toggleViewFlag("showTreebar");
          break;
        case "toggle-serverlist":
          toggleViewFlag("showServerList");
          break;
        case "toggle-dnd":
          toggleViewFlag("doNotDisturb");
          if (state.doNotDisturb) {
            state.attention.clear();
            render();
          }
          break;
        case "set-normal":
        case "set-compact": {
          const wantCompact = item.dataset.menuAction === "set-compact";
          if (state.compact !== wantCompact && !(wantCompact && state.fullscreen)) {
            state.compact = wantCompact;
            clearRowCaches();
            saveViewFlag("compact");
            render();
          }
          break;
        }
        case "open-font":
          openFontDialog();
          break;
        case "open-colors":
          openColorsModal();
          break;
        case "open-abook":
          openAddressBookModal();
          break;
        case "open-themes":
          openOptionsModal("themes");
          break;
        case "toggle-fullscreen":
          if (!state.compact) void setWindowFlag("set_fullscreen", "fullscreen");
          break;
        case "toggle-ontop":
          void setWindowFlag("set_always_on_top", "onTop");
          break;
      }
    });
  });

  // Connect All button
  const btnLoadConnectd = document.getElementById("btn-load-connectd");
  if (btnLoadConnectd) {
    btnLoadConnectd.addEventListener("click", async () => {
      if (isTauri) {
        btnLoadConnectd.disabled = true;
        btnLoadConnectd.title = btnLoadConnectd.ariaLabel = t("tb.connecting");
        try {
          await loadConnectdWithProxy();
          await syncFromBackend();
        } catch (e) {
          console.error("load_connectd error:", e);
          pushStatusNotice(state.active_network, translateBackend(e));
        } finally {
          btnLoadConnectd.disabled = false;
          btnLoadConnectd.title = btnLoadConnectd.ariaLabel = t("tb.connectAll");
        }
      }
    });
  }

  // Plug button: disconnects the active network when it is connected (QUIT, as the menu does), and
  // otherwise connects it again with the settings of its last connect. The connect dialog opens only
  // when there are no settings to connect with.
  const btnOpenConnect = document.getElementById("btn-open-connect");
  if (btnOpenConnect) {
    btnOpenConnect.addEventListener("click", async () => {
      const net = state.networks[state.active_network];
      if (isTauri && net) {
        try {
          if (net.connected) {
            await invoke("send_raw", { network: net.id, raw: quitLine() });
            await syncFromBackend();
            return;
          }
          // A locked server list hides the FiSH keys: it is unlocked before any connect.
          if (!(await unlockServers(invoke))) {
            notifyNoNetwork(t("master.lockedNoConnect"));
            return;
          }
          if (await invoke("connect_remembered", { network: net.id })) {
            pushStatusNotice(net.id, t("connect.started", { target: net.server || net.id }));
            await syncFromBackend();
            return;
          }
        } catch (e) {
          notifyNoNetwork(t("server.err.connect", { error: translateBackend(e) }));
          await syncFromBackend();
          return;
        }
      }
      openConnectDialog();
    });
  }

  // Open FiSH modal button
  const btnOpenFish = document.getElementById("btn-open-fish");
  if (btnOpenFish) {
    btnOpenFish.addEventListener("click", () => {
      openFishModal();
    });
  }

  // Toolbar buttons that share the code of a menu item.
  document.getElementById("btn-open-options")?.addEventListener("click", () => openOptionsModal());
  document.getElementById("btn-open-script-editor")?.addEventListener("click", () => scriptEditor.open());
  document.getElementById("btn-open-font")?.addEventListener("click", () => openFontDialog());
  document.getElementById("btn-open-colors")?.addEventListener("click", () => openColorsModal());
  document.getElementById("btn-open-abook")?.addEventListener("click", () => openAddressBookModal());
  // Join and Channel list run the popup-menu items "Join Channel…" and "List Channels".
  const toolbarPopup = (kind, match) => {
    const item = REFERENCE_POPUPS[kind].find(match);
    if (item && state.networks[state.active_network]) {
      void runReferencePopupAction(item, { network: state.active_network, channel: "", nick: "", nicks: [], fishTarget: "" });
    }
  };
  document.getElementById("btn-join")?.addEventListener("click", () => toolbarPopup("menubar", (i) => i.action === "join"));
  document.getElementById("btn-list")?.addEventListener("click", () => toolbarPopup("status", (i) => i.command === "LIST"));

  // Topic bar FiSH status badge click
  const btnTopicFish = document.getElementById("btn-topic-fish");
  if (btnTopicFish) {
    btnTopicFish.addEventListener("click", () => {
      const net = state.networks[state.active_network];
      const activeBuf = net ? net.buffers[net.active_buffer] : null;
      openFishModal(activeBuf ? activeBuf.name : null);
    });
  }

  // RSS badge and ticker item click handlers
  document.getElementById("btn-rss-badge")?.addEventListener("click", () => {
    state.optionsPage = "display-rss";
    openOptionsModal();
  });

  document.addEventListener("click", (e) => {
    const item = e.target.closest(".rss-ticker-item");
    if (item) {
      e.preventDefault();
      const url = item.dataset.url;
      if (url && (url.startsWith("http://") || url.startsWith("https://"))) {
        openExternalUrl(url);
      }
    }
  });

  // Persistent Input Field Handlers
  const input = document.getElementById("chat-input");
  if (input) {
    let nickCompletionState = null;
    // Enter sends every line of the input, one command after another; Shift+Enter adds a line.
    input.addEventListener("input", () => {
      nickCompletionState = null;
      resizeChatInput(input);
      const val = input.value;
      notifyTyping(Boolean(val.trim()) && !val.startsWith("/"));
    });
    // IRC control codes on Ctrl+key. Ctrl+K opens the color index instead. Ctrl+R is left out: it reloads the page.
    const CHAT_FORMAT_CODES = { KeyB: String.fromCharCode(2), KeyU: String.fromCharCode(31), KeyI: String.fromCharCode(29), KeyE: String.fromCharCode(30), KeyO: String.fromCharCode(15) };

    input.addEventListener("keydown", async (e) => {
      if (e.key !== "Tab") nickCompletionState = null;
      if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const net = state.networks[state.active_network];
        const activeBuf = net?.buffers?.[net.active_buffer];
        const nicks = Object.values(activeBuf?.users || {}).sort(compareUsers).map((user) => user.nick);
        const context = `${state.active_network || ""}/${net?.active_buffer || ""}`;
        const result = completeNick(input.value, input.selectionStart, input.selectionEnd, nicks, nickCompletionState, context);
        nickCompletionState = result?.state || null;
        if (result) {
          e.preventDefault();
          input.value = result.value;
          input.setSelectionRange(result.caret, result.caret);
          resizeChatInput(input);
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === "KeyK") {
        e.preventDefault();
        openChatColorPopup(input);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && CHAT_FORMAT_CODES[e.code]) {
        e.preventDefault();
        input.setRangeText(CHAT_FORMAT_CODES[e.code], input.selectionStart, input.selectionEnd, "end");
        resizeChatInput(input);
        return;
      }
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        const lines = input.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        if (lines.length === 0) return;
        const net = state.networks[state.active_network];
        const key = net?.active_buffer;
        const buf = net?.buffers?.[key];
        const reply = pendingReply && pendingReply.network === net?.id && pendingReply.bufferKey === key
          && hasCap(net, "message-tags") ? pendingReply : null;
        if (input.readOnly) return;
        if (isTauri && buf && buf.name.toLowerCase() !== "status" && (reply || lines.length > 1)
          && lines.every(line => !line.startsWith("/"))) {
          const original = input.value;
          const multiline = hasCap(net, "multiline") ? "multiline"
            : hasCap(net, "draft/multiline") ? "draft/multiline" : null;
          // Keep the draft until the backend accepts the complete submission.
          input.readOnly = true;
          notifyTyping(false);
          try {
            await invoke("send_chat_lines", {
              network: net.id, target: buf.name, lines, replyTo: reply?.msgid ?? null, multiline,
            });
          } catch {
            pushStatusNotice(net.id, t("cmd.msgNotSent"), key);
            return;
          } finally {
            input.readOnly = false;
          }
          if (input.value === original) input.value = "";
          resizeChatInput(input);
          rememberInput(original);
          if (reply && pendingReply === reply) clearPendingReply();
          await syncFromBackend();
          return;
        }
        input.value = "";
        resizeChatInput(input);
        notifyTyping(false);
        for (const line of lines) {
          rememberInput(line);
          await handleUserInput(line);
        }
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        // The arrow's own caret move would run after the new text is set; the caret goes to the end.
        e.preventDefault();
        if (e.key === "ArrowUp") {
          if (state.historyIndex > 0) {
            state.historyIndex--;
            input.value = state.commandHistory[state.historyIndex] || "";
          }
        } else if (state.historyIndex < state.commandHistory.length - 1) {
          state.historyIndex++;
          input.value = state.commandHistory[state.historyIndex] || "";
        } else {
          state.historyIndex = state.commandHistory.length;
          input.value = "";
        }
        input.setSelectionRange(input.value.length, input.value.length);
      }
    });
  }
}

function toggleViewFlag(name) {
  state[name] = !state[name];
  saveViewFlag(name);
  render();
}

// Asks the backend to change the window, and records the new state only when it worked.
async function setWindowFlag(command, name) {
  if (!isTauri) return;
  try {
    await invoke(command, { enabled: !state[name] });
    state[name] = !state[name];
  } catch (e) {
    console.warn(`${command} failed:`, e);
  }
  render();
}

let viewMenuSig = null;

function syncViewMenu() {
  const sig = [
    state.showMenubar, state.showToolbar, state.showTreebar, state.showSwitchbar, state.compact,
    state.showServerList, activeUiStyle, state.logColumns,
    state.fullscreen, state.onTop, state.doNotDisturb, isTauri,
    Boolean(state.networks[state.active_network]),
  ].join("|");
  if (sig === viewMenuSig) return;
  viewMenuSig = sig;
  document.querySelector('[data-menu-action="toggle-switchbar"]')?.setAttribute("aria-checked", String(state.showSwitchbar));
  const app = document.getElementById("app");
  if (app) {
    app.classList.toggle("hide-menubar", !state.showMenubar);
    app.classList.toggle("hide-toolbar", !state.showToolbar);
    app.classList.toggle("hide-treebar", !state.showTreebar);
    app.classList.toggle("hide-rail", !state.showServerList);
    app.classList.toggle("compact", state.compact);
    app.classList.toggle("no-log-columns", !state.logColumns);
  }
  const checks = {
    "toggle-menubar": state.showMenubar,
    "toggle-toolbar": state.showToolbar,
    "toggle-treebar": state.showTreebar,
    "toggle-serverlist": state.showServerList,
    "set-normal": !state.compact,
    "set-compact": state.compact,
    "toggle-fullscreen": state.fullscreen,
    "toggle-ontop": state.onTop,
    "toggle-dnd": state.doNotDisturb,
  };
  for (const [action, checked] of Object.entries(checks)) {
    document.querySelector(`[data-menu-action="${action}"]`)?.setAttribute("aria-checked", String(checked));
  }
  // Full Screen and Compact disable each other. The window items need the Tauri backend.
  const disabled = {
    // The server list is the icon strip of the Modern style.
    "toggle-serverlist": activeUiStyle !== "modern-fluent",
    // Modern keeps the menus behind its logo.
    "toggle-menubar": activeUiStyle === "modern-fluent",
    "toggle-fullscreen": state.compact || !isTauri,
    "set-compact": state.fullscreen,
    "avatar": !state.networks[state.active_network],
    "toggle-ontop": !isTauri,
  };
  for (const [action, value] of Object.entries(disabled)) {
    const el = document.querySelector(`[data-menu-action="${action}"]`);
    if (el) el.disabled = value;
  }
  // Join and Channel list send to the active network, so they need the backend and a network.
  const noNetwork = !isTauri || !state.networks[state.active_network];
  for (const id of ["btn-join", "btn-list"]) {
    const el = document.getElementById(id);
    if (el) el.disabled = noNetwork;
  }
}

// Backend Synchronization
let syncRunning = null;
let syncAgain = false;
const SYNC_MIN_GAP_MS = 150;
let syncTimer = null;

// Query windows to open or flag after a sync, one entry per window. A burst of messages from one
// person leaves one entry, and the sync loop runs the entries: no callback is queued per event.
const pendingQueryFollowUps = new Map();

// Short beep for a query message (Options > Events > Play sound for query messages). No audio file.
let queryAudioCtx = null;
function playQuerySound() {
  try {
    queryAudioCtx = queryAudioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (queryAudioCtx.state === "suspended") queryAudioCtx.resume().catch(() => {});
    const osc = queryAudioCtx.createOscillator();
    const gain = queryAudioCtx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(queryAudioCtx.destination);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
    osc.start();
    osc.stop(queryAudioCtx.currentTime + 0.12);
  } catch { /* no audio output available */ }
}

// Taskbar flash for a message (Options > IRC > Flash on message: Channel, Query).
// Only while the Ferric window is not focused; the taskbar button keeps flashing until it is.
async function flashTaskbar() {
  if (!isTauri || document.hasFocus()) return;
  try {
    const { getCurrentWindow, UserAttentionType } = await import("@tauri-apps/api/window");
    await getCurrentWindow().requestUserAttention(UserAttentionType.Informational);
  } catch (e) {
    console.warn("requestUserAttention failed:", e);
  }
}

function signalQueryAttention() {
  if (state.doNotDisturb) return false;
  if (appOptions.eventsSound) playQuerySound();
  if (appOptions.flashQuery) void flashTaskbar();
  return true;
}

function queueQueryFollowUp(job, hidden) {
  const id = `${job.network}/${job.key}`;
  const queued = pendingQueryFollowUps.get(id);
  let notified = Boolean(queued?.notified);
  // Sound and taskbar flash have to happen while the window is hidden. The sync that
  // opens the query runs only after it is visible again, and by then the window has focus,
  // so flashTaskbar would no-op.
  if (hidden && !notified) notified = signalQueryAttention();
  pendingQueryFollowUps.set(id, {
    network: job.network,
    key: job.key,
    sender: job.sender,
    opened: Boolean(job.opened || queued?.opened),
    notified,
  });
}

function runQueryFollowUps() {
  if (pendingQueryFollowUps.size === 0) return;
  const jobs = [...pendingQueryFollowUps.values()];
  pendingQueryFollowUps.clear();
  let dirty = false;
  let notifyQuery = false;
  for (const job of jobs) {
    const syncedNet = state.networks[job.network];
    if (!syncedNet?.buffers[job.key]) continue;
    if (job.opened) {
      // Options > IRC "WHOIS on query": the new query's nick is looked up once, when it opens.
      // The answer goes to status (or the active window, see showActiveWhois).
      if (appOptions.queryWhoisOnOpen && isTauri && validIrcToken(job.sender)) {
        void invoke("send_raw", { network: job.network, raw: `WHOIS ${job.sender}` }).catch((err) => console.warn("WHOIS on query failed:", err));
      }
      // Options > IRC "switch to new query window": off, the new query only blinks like a reply.
      if (appOptions.queryFocusOnOpen !== false) {
        // activateBuffer focuses the chat input; text already typed there is kept.
        activateBuffer(job.network, job.sender);
        if (!job.notified) notifyQuery = true;
        continue;
      }
    }
    const viewing = state.active_network === job.network && syncedNet.active_buffer === job.key;
    if (viewing || state.doNotDisturb) continue;
    state.attention.add(`${job.network}/${job.key}`);
    if (!job.notified) notifyQuery = true;
    dirty = true;
  }
  if (notifyQuery) signalQueryAttention();
  // One redraw for the whole burst, not one per window.
  if (dirty) render();
}

const frontendPerf = {
  syncCount: 0,
  syncTimestamps: [],
  lastIpcMs: 0,
  lastJsMs: 0,
  lastSnapshotIpcMs: 0,
  lastSnapshotJsMs: 0,
  lastRenderTotalMs: 0,
  lastSidebarMs: 0,
  lastMessagesMs: 0,
  lastNicklistMs: 0,
  // Channel switch: click until the log is drawn to the top, history included.
  switchCount: 0,
  lastSwitchMs: 0,
  lastSwitchSyncMs: 0,
  maxSwitchMs: 0,
  lastSwitchLongTasks: 0,
  lastSwitchLongTaskMaxMs: 0,
  pendingSwitch: null,
  // Tasks that blocked the UI for more than 50 ms.
  longTaskCount: 0,
  maxLongTaskMs: 0,
  worstLongTasks: [],
  // Slowest frames over 50 ms with the scripts that ran in them (Long Animation Frames; empty when the WebView lacks it).
  worstFrames: [],
  // The log box changed size (ResizeObserver) and the window was rebuilt: how often, and the slowest one.
  logResizes: 0,
  slowestLogResize: null,
  slowestSwitch: null,
  // Slowest single render, with the activity marker that was newest when it started.
  slowestRender: null,
};

let longTaskObserver = null;

// Activity markers: what the UI started last. A long task is attributed to the newest marker before it began.
const activityLog = [];
function noteActivity(name) {
  activityLog.push({ name, at: performance.now() });
  if (activityLog.length > 40) activityLog.shift();
}
function causeAt(time) {
  for (let i = activityLog.length - 1; i >= 0; i--) {
    if (activityLog[i].at <= time) return activityLog[i].name;
  }
  return "unknown";
}
function noteWorstLongTask(task) {
  const list = frontendPerf.worstLongTasks;
  list.push(task);
  list.sort((a, b) => b.dur - a.dur);
  if (list.length > 3) list.length = 3;
}
// Time since the switch began, per phase. The marks of the slowest switch show where the time went.
function markSwitch(s, name) {
  s.marks.push([name, performance.now() - s.startedAt]);
}
function markSwitchFor(bufKey, name) {
  const s = frontendPerf.pendingSwitch;
  if (s && s.key === String(bufKey).toLowerCase()) markSwitch(s, name);
}

// The observer delivers entries late, so the switch pending at delivery is not always the one the task ran in.
// A task counts for a switch only when it started after the click; a task still running at the click is kept as preClickMs.
function handleLongTasks(entries) {
  for (const entry of entries) {
    frontendPerf.longTaskCount++;
    frontendPerf.maxLongTaskMs = Math.max(frontendPerf.maxLongTaskMs, entry.duration);
    const cause = causeAt(entry.startTime);
    const s = frontendPerf.pendingSwitch;
    const inSwitch = Boolean(s) && entry.startTime >= s.startedAt;
    if (s && entry.startTime < s.startedAt) {
      s.preClickMs += Math.max(0, entry.startTime + entry.duration - s.startedAt);
    }
    if (inSwitch) {
      s.longTaskCount++;
      s.longTaskMaxMs = Math.max(s.longTaskMaxMs, entry.duration);
      s.longTaskList.push({ dur: entry.duration, cause, at: entry.startTime - s.startedAt });
    }
    noteWorstLongTask({ dur: entry.duration, cause, during: inSwitch ? s.label : "" });
  }
}

function observeLongTasks() {
  if (typeof PerformanceObserver === "undefined") return;
  try {
    longTaskObserver = new PerformanceObserver((list) => handleLongTasks(list.getEntries()));
    longTaskObserver.observe({ type: "longtask" });
  } catch {
    // Not supported by this WebView: the switch timings still work, the long-task counts stay at 0.
    longTaskObserver = null;
  }
}
observeLongTasks();

// Window state over time, and a fixed bit of work timed against its value at start: a long frame while the
// window was in the background, or while the probe runs slower than at start, points at the system, not the page.
const windowStateLog = [];
function windowStateNow() {
  return document.visibilityState === "hidden" ? "hidden" : document.hasFocus() ? "focus" : "background";
}
function recordWindowState() {
  windowStateLog.push({ at: performance.now(), state: windowStateNow() });
  if (windowStateLog.length > 30) windowStateLog.shift();
}
function windowStateAt(time) {
  let state = windowStateLog.length ? windowStateLog[0].state : "unknown";
  for (const e of windowStateLog) {
    if (e.at <= time) state = e.state;
  }
  return state;
}
let cpuProbeSink = 0;
let cpuProbeBase = 0;
let cpuProbeWarm = false;
function cpuProbeMs() {
  const t0 = performance.now();
  let x = 0;
  for (let i = 0; i < 1000000; i++) x += Math.sqrt(i);
  cpuProbeSink = x;
  return performance.now() - t0;
}
function cpuProbeRatio() {
  // The first runs are slow while the engine compiles the loop: the base is taken a few seconds after start,
  // and a probe before that has no ratio. The timer is coarse: a run it reads as 0 says nothing.
  const ms = cpuProbeMs();
  if (ms <= 0) return null;
  if (!cpuProbeBase || ms < cpuProbeBase) cpuProbeBase = ms;
  return cpuProbeWarm ? ms / cpuProbeBase : null;
}
if (typeof window !== "undefined" && typeof document !== "undefined") {
  recordWindowState();
  window.addEventListener("focus", recordWindowState);
  window.addEventListener("blur", recordWindowState);
  document.addEventListener("visibilitychange", recordWindowState);
  setTimeout(() => {
    for (let i = 0; i < 5; i++) cpuProbeRatio();
    cpuProbeWarm = true;
  }, 5000);
}

// What a long task contains: which script ran how long, and how much of the frame went to layout.
// Long Animation Frames name the function or event that started each script.
function noteLongFrame(entry) {
  if (entry.duration < 50) return;
  const scripts = [...(entry.scripts || [])]
    .sort((a, b) => b.duration - a.duration)
    .slice(0, 3)
    .map((sc) => {
      const where = sc.sourceFunctionName || (sc.sourceURL ? sc.sourceURL.split("/").pop() : "");
      const forced = sc.forcedStyleAndLayoutDuration > 1 ? `, forced layout ${sc.forcedStyleAndLayoutDuration.toFixed(0)}ms` : "";
      return `${sc.invoker || sc.invokerType || "script"}${where ? ` [${where}]` : ""} ${sc.duration.toFixed(0)}ms${forced}`;
    });
  const end = entry.startTime + entry.duration;
  const renderMs = entry.renderStart ? end - entry.renderStart : 0;
  const layoutMs = entry.styleAndLayoutStart ? end - entry.styleAndLayoutStart : 0;
  const list = frontendPerf.worstFrames;
  list.push({
    dur: entry.duration,
    cause: causeAt(entry.startTime),
    text: `${entry.duration.toFixed(0)}ms after ${causeAt(entry.startTime)} (render ${renderMs.toFixed(0)}ms, of it style/layout ${layoutMs.toFixed(0)}ms; window ${windowStateAt(entry.startTime)}, cpu probe x${(cpuProbeRatio() ?? NaN).toFixed(1).replace("NaN", "?")}): ${scripts.length ? scripts.join("; ") : "no script"}`,
  });
  list.sort((a, b) => b.dur - a.dur);
  if (list.length > 3) list.length = 3;
}

function observeLongFrames() {
  if (typeof PerformanceObserver === "undefined") return;
  try {
    new PerformanceObserver((list) => list.getEntries().forEach(noteLongFrame)).observe({ type: "long-animation-frame", buffered: true });
  } catch {
    // Not supported by this WebView: /PERF line 11 stays empty.
  }
}
observeLongFrames();

// A switch is done when its history has arrived and the log is drawn to the top.
function markSwitchHistoryDone(pending) {
  if (frontendPerf.pendingSwitch !== pending) return;
  pending.historyDone = true;
  tryFinishSwitch();
}

function tryFinishSwitch() {
  const s = frontendPerf.pendingSwitch;
  if (!s || !s.historyDone) return;
  // Long tasks still queued in the observer belong to this switch.
  if (longTaskObserver) handleLongTasks(longTaskObserver.takeRecords());
  frontendPerf.pendingSwitch = null;
  const total = performance.now() - s.startedAt;
  frontendPerf.switchCount++;
  frontendPerf.lastSwitchMs = total;
  frontendPerf.lastSwitchSyncMs = s.syncMs;
  frontendPerf.lastSwitchLongTasks = s.longTaskCount;
  frontendPerf.lastSwitchLongTaskMaxMs = s.longTaskMaxMs;
  frontendPerf.maxSwitchMs = Math.max(frontendPerf.maxSwitchMs, total);
  markSwitch(s, "top");
  if (!frontendPerf.slowestSwitch || total > frontendPerf.slowestSwitch.totalMs) {
    frontendPerf.slowestSwitch = { label: s.label, totalMs: total, marks: s.marks, longTasks: s.longTaskList.slice(0, 3), preClickMs: s.preClickMs };
  }
}

function recordSyncTick() {
  const now = performance.now();
  frontendPerf.syncCount++;
  frontendPerf.syncTimestamps.push(now);
  const cutoff = now - 60000;
  while (frontendPerf.syncTimestamps.length > 0 && frontendPerf.syncTimestamps[0] < cutoff) {
    frontendPerf.syncTimestamps.shift();
  }
}

function getFrontendSyncsPerMin() {
  const now = performance.now();
  const cutoff = now - 60000;
  while (frontendPerf.syncTimestamps.length > 0 && frontendPerf.syncTimestamps[0] < cutoff) {
    frontendPerf.syncTimestamps.shift();
  }
  return frontendPerf.syncTimestamps.length;
}

function syncFromBackend() {
  if (!isTauri) return Promise.resolve();
  if (syncRunning) {
    syncAgain = true;
    return syncRunning;
  }
  noteActivity("sync");
  syncRunning = (async () => {
    try {
      do {
        syncAgain = false;
        await syncOnce();
        runQueryFollowUps();
        refreshOpenChannelCentral();
        const scriptDlgTarget = getOpenScriptDialogTarget();
        if (scriptDlgTarget) {
          const targetNet = state.networks[scriptDlgTarget.network];
          const targetBuf = targetNet?.buffers?.[scriptDlgTarget.channel.toLowerCase()];
          if (targetBuf) {
            const sig = `${targetBuf.topic || ""}|${targetBuf.topic_set_by || ""}|${targetBuf.channel_flags || ""}|${targetBuf.channel_key || ""}|${targetBuf.channel_limit || ""}|${targetBuf.lists_hash || 0}`;
            refreshOpenScriptDialog(sig);
          }
        }
        // Events that arrived meanwhile get one follow-up sync, at most every SYNC_MIN_GAP_MS.
        if (syncAgain) await new Promise((resolve) => setTimeout(resolve, SYNC_MIN_GAP_MS));
      } while (syncAgain);
    } finally {
      syncRunning = null;
    }
  })();
  return syncRunning;
}


// The server notices in `messages` newer than `scanned`, oldest first. Walks back from the newest
// line and stops at the first one already read, so a long log costs little per sync.
function newWhoisNotices(messages, scanned) {
  const out = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.local || msg.id <= 0) continue;
    if (msg.id <= scanned) break;
    if (msg.sender === "*" && msg.text) out.push(msg);
  }
  return out.reverse();
}

// WHOIS lines as the backend writes them (client.rs whois_line). One pattern per shape, so a
// status line such as "Alice is on channel: #x" is not read as an address.
function inspectForWhois(text) {
  if (!text || typeof text !== "string") return;
  const t = text.trim();
  let m = t.match(/^(\S+) \[([^\]]+)\]\s*(.*)$/);
  if (m) return setWhoisInfo({ nick: m[1], address: m[2], name: m[3], channels: "", idle: "", away: "", server: "", status: "", ctcp: "" });
  m = t.match(/^(\S+) is away:\s*(.*)$/);
  if (m) return setWhoisInfo({ nick: m[1], away: m[2] });
  m = t.match(/^(\S+) is an IRC operator$/);
  if (m) return setWhoisInfo({ nick: m[1], status: "IRC operator" });
  m = t.match(/^(\S+) is logged in as\s*(.*)$/);
  if (m) return setWhoisInfo({ nick: m[1], status: `logged in as ${m[2]}` });
  m = t.match(/^(\S+) idle:\s*(.*)$/);
  if (m) return setWhoisInfo({ nick: m[1], idle: m[2] });
  m = t.match(/^(\S+) is on channel:\s*(.*)$/);
  if (m) return setWhoisInfo({ nick: m[1], channels: m[2] });
  m = t.match(/^(\S+) using server\s*(.*)$/);
  if (m) return setWhoisInfo({ nick: m[1], server: m[2] });
}

// Puts a buffer's messages together from what the UI held before and what the backend sent now.
function applyMessageMode(prevBuf, buf) {
  const mode = buf.messages_mode;
  delete buf.messages_mode;
  buf._lastFishId = prevBuf?._lastFishId ?? null;
  if (prevBuf?._edited) buf._edited = true;

  if (buf.message_updates?.length && prevBuf?.messages && (mode === "same" || mode === "append")) {
    const edits = new Map(buf.message_updates.map(m => [m.id, m]));
    for (let i = 0; i < prevBuf.messages.length; i++) {
      const updated = edits.get(prevBuf.messages[i].id);
      if (updated) prevBuf.messages[i] = updated;
    }
    buf._edited = true;
    delete buf.message_updates;
  }
  if (mode === "same") {
    buf.messages = prevBuf?.messages || [];
    buf._historyPending = prevBuf?._historyPending;
    return;
  }
  const fresh = buf.messages || [];
  for (const m of fresh) {
    if (m.text && m.text.includes("*** FiSH: ")) {
      buf._lastFishId = m.id;
    }
  }
  if (mode === "append") {
    const list = prevBuf?.messages || [];
    // History and get_state have independent cursors. Only the first delta
    // after a history fetch can replay rows already returned by that fetch.
    if (prevBuf?._historyPending && fresh.length) {
      const seen = new Set(list.map(m => m.id));
      for (const m of fresh) if (!seen.has(m.id)) list.push(m);
    } else if (fresh.length) {
      list.push(...fresh);
    } else {
      buf._historyPending = prevBuf?._historyPending;
    }
    buf.messages = list;
  } else {
    const locals = (prevBuf?.messages || []).filter((m) => m.local);
    buf.messages = locals.length
      ? [...fresh, ...locals].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))
      : fresh;
  }
}

// Fetches a buffer's full scrollback when it is opened, then redraws. Messages that arrived while
// the history was on its way stay at the end.
// The Options "Lines to reload" as a count for the backend. 0 turns the reload off.
function reloadLinesOption() {
  const n = Number.parseInt(appOptions.reloadLines, 10);
  if (!Number.isFinite(n)) return 100;
  return Math.max(0, Math.min(n, 2000));
}

async function loadBufferHistory(networkId, key) {
  if (!isTauri) return;
  const limit = scrollbackLines();
  try {
    markSwitchFor(`${networkId}/${key}`, "req");
    // The backend reads the log of a window once, before it returns the history, when the Options ask.
    const history = await invoke("get_buffer_history", {
      network: networkId,
      buffer: key,
      limit,
      reloadChannel: !!appOptions.reloadLogChannel,
      reloadQuery: !!appOptions.reloadLogQuery,
      reloadLines: reloadLinesOption(),
    });
    markSwitchFor(`${networkId}/${key}`, "hist-in");
    noteActivity("history");
    const net = state.networks[networkId];
    const buf = net?.buffers[key];
    if (!buf || net.active_buffer !== key || state.active_network !== networkId) return;

    const lastId = history.length ? history[history.length - 1].id : 0;
    // Reloaded log lines are prepended with newer IDs than the live tail.
    const historyIds = new Set(history.map(m => m.id));
    const later = (buf.messages || []).filter((m) => m.local || (m.id > lastId && !historyIds.has(m.id)));
    buf._historyPending = true;

    const before = buf.messages || [];
    buf.messages = [...history, ...later]
      .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))
      .slice(-limit);
    markSwitchFor(`${networkId}/${key}`, "merged");
    noteFullHistory(networkId, key);
    // Nothing new: the list on screen is already right, so it is not drawn again.
    if (buf.messages.length === before.length) {
      if (buf.messages.every((m, i) => m.id === before[i].id)) return;
      // The first and last IDs alone cannot detect an interior reorder.
      rendered.log = null;
    }
    // The log keeps the rows at the view and its place in the scrollback (see syncLogWindow).
    render();
  } catch (err) {
    console.warn("get_buffer_history failed:", err);
  }
}

// Loads the history of whichever buffer is open right now (used once, after the first sync).
function loadActiveHistory() {
  const net = state.networks[state.active_network];
  if (net?.active_buffer) void loadBufferHistory(state.active_network, net.active_buffer);
}

// /clear: empties the window here and in the backend. Opening a window loads its scrollback from
// the backend, so without the backend clear the lines would come back.
async function clearBufferLines(networkId, key) {
  const buf = state.networks[networkId]?.buffers[key];
  if (!buf) return;
  buf.messages = [];
  // The counts of a cleared window go too; the baseline keeps them at 0 until the backend has reset its own.
  buf.unread_count = 0;
  buf.highlight_count = 0;
  readBaseline[`${networkId}/${key}`] = { u: buf._rawUnread || 0, h: buf._rawHighlight || 0 };
  invalidateLog();
  render();
  if (!isTauri) return;
  try {
    await invoke("clear_buffer_history", { network: networkId, buffer: key });
  } catch (err) {
    console.warn("clear_buffer_history failed:", err);
  }
}

// Puts a buffer's lists together from what the UI held before. "same" keeps them: the backend
// leaves them out of a sync when they did not change.
function applyListsMode(prevBuf, buf) {
  const same = buf.lists_mode === "same";
  delete buf.lists_mode;
  if (!same) {
    if (!buf.users) buf.users = {};
    if (!buf.topic_history) buf.topic_history = [];
    if (!buf.bans) buf.bans = [];
    if (!buf.excepts) buf.excepts = [];
    if (!buf.invites) buf.invites = [];
    return;
  }
  // A new window with no lists yet starts empty; its lists come when it is shown.
  buf.users = prevBuf?.users || {};
  buf.topic_history = prevBuf?.topic_history || [];
  buf.bans = prevBuf?.bans || [];
  buf.excepts = prevBuf?.excepts || [];
  buf.invites = prevBuf?.invites || [];
}

async function syncOnce() {
  recordSyncTick();
  let t1 = performance.now();
  try {
    // The revision the UI last applied: the backend answers null when it has not moved.
    const t0 = performance.now();
    const backendState = await invoke("get_state", { full: needsFullSnapshot, seenRevision: lastBackendRevision });
    t1 = performance.now();
    const ipcMs = t1 - t0;
    frontendPerf.lastIpcMs = ipcMs;

    const fullRequested = needsFullSnapshot;
    needsFullSnapshot = false;
    if (!backendState || !backendState.networks || typeof backendState.networks !== "object") {
      frontendPerf.lastJsMs = performance.now() - t1;
      return;
    }

    // The backend moves `revision` only when what it would send has changed. The revision of the last
    // applied sync means nothing new for the UI: leave local state and the DOM alone.
    if (!fullRequested && backendState.revision === lastBackendRevision) {
      frontendPerf.lastJsMs = performance.now() - t1;
      return;
    }
    lastBackendRevision = backendState.revision;
    frontendPerf.lastSnapshotIpcMs = ipcMs;

    const prevNetworks = state.networks;
    const networks = backendState.networks;
    const networkIds = Object.keys(networks);
    // The window the backend holds as shown, read before the UI's own choice below changes the objects.
    const backendActiveNetwork = backendState.active_network;
    const backendShown = Object.fromEntries(Object.entries(networks).map(([id, n]) => [id, n.active_buffer]));

    // Messages arrive as a delta: "same" keeps the UI's list, "append" adds the new messages to it.
    for (const net of Object.values(networks)) {
      const openKey = prevNetworks[net.id]?.active_buffer;
      for (const [key, buf] of Object.entries(net.buffers || {})) {
        const mark = `${net.id}/${key}`;
        // A replaced list, or an append the backend may have cut to its tail, leaves a gap:
        // the next open loads the history again.
        const mode = buf.messages_mode;
        if (mode !== "same" && (mode !== "append" || (buf.messages?.length ?? 0) >= UI_TAIL_KEEP)) fullHistory.delete(mark);
        applyMessageMode(prevNetworks[net.id]?.buffers?.[key], buf);
        applyListsMode(prevNetworks[net.id]?.buffers?.[key], buf);
        // The open buffer and the recently opened ones keep their scrollback; the others keep a short tail.
        const open = state.active_network === net.id && openKey === key;
        const keep = open || fullHistory.has(mark) ? scrollbackLines() : UI_TAIL_KEEP;
        if (buf.messages.length > keep) {
          buf.messages.splice(0, buf.messages.length - keep);
        }
      }
    }

    const enabledIds = networkIds.filter((id) => networks[id]?.enabled !== false);
    if (enabledIds.length === 0) {
      state.active_network = null;
    } else if (!networks[state.active_network] || networks[state.active_network].enabled === false) {
      const fallbackOrder = [...enabledIds].sort((a, b) => {
        const oa = networks[a].order ?? Number.MAX_SAFE_INTEGER;
        const ob = networks[b].order ?? Number.MAX_SAFE_INTEGER;
        return oa - ob || String(a).localeCompare(String(b));
      });
      state.active_network = networks[backendState.active_network]?.enabled !== false
        ? backendState.active_network
        : fallbackOrder[0];
    }

    for (const net of Object.values(networks)) {
      if (!net.buffers || typeof net.buffers !== "object") net.buffers = {};
      const prev = prevNetworks[net.id];

      // Locally created queries the backend has not acknowledged yet stay visible.
      if (prev) {
        for (const key of Object.keys(prev.buffers || {})) {
          if (!net.buffers[key] && pendingBuffers.has(`${net.id}/${key}`)) {
            net.buffers[key] = prev.buffers[key];
          }
        }
      }

      // The locally selected buffer wins over the backend's idea of it.
      if (prev && prev.active_buffer && net.buffers[prev.active_buffer]) {
        net.active_buffer = prev.active_buffer;
      } else if (!net.active_buffer || !net.buffers[net.active_buffer]) {
        net.active_buffer = Object.keys(net.buffers)[0] || "status";
      }
      // A channel joined from a favourite is shown, as the backend does for a join from the status window.
      if (pendingJoin && pendingJoin.net === net.id && net.buffers[pendingJoin.key] && Date.now() - pendingJoin.at < 30000) {
        net.active_buffer = pendingJoin.key;
        pendingJoin = null;
      }

      for (const [key, buf] of Object.entries(net.buffers)) {
        const mark = `${net.id}/${key}`;
        const rawUnread = buf._rawUnread !== undefined ? buf._rawUnread : (buf.unread_count || 0);
        const rawHighlight = buf._rawHighlight !== undefined ? buf._rawHighlight : (buf.highlight_count || 0);
        buf._rawUnread = rawUnread;
        buf._rawHighlight = rawHighlight;

        // Subtract what the user has already read; a smaller backend value means it was reset there.
        const base = readBaseline[mark];
        if (base) {
          if (rawUnread < base.u || rawHighlight < base.h) {
            delete readBaseline[mark];
          } else {
            buf.unread_count = rawUnread - base.u;
            buf.highlight_count = rawHighlight - base.h;
          }
        }

        // The buffer being viewed is always read.
        if (state.active_network === net.id && net.active_buffer === key) {
          readBaseline[mark] = { u: rawUnread, h: rawHighlight };
          buf.unread_count = 0;
          buf.highlight_count = 0;
        }
      }
    }

    // Forget per-buffer bookkeeping for buffers and networks that no longer exist.
    const liveMarks = new Set();
    for (const net of Object.values(networks)) {
      for (const key of Object.keys(net.buffers)) liveMarks.add(`${net.id}/${key}`);
    }
    for (const mark of Object.keys(readBaseline)) {
      if (!liveMarks.has(mark)) delete readBaseline[mark];
    }
    for (const mark of [...state.attention]) {
      if (!liveMarks.has(mark)) state.attention.delete(mark);
    }
    for (const netId of Object.keys(state.collapsedNets)) {
      if (!networks[netId]) delete state.collapsedNets[netId];
    }
    // WHOIS scan positions of networks that were closed.
    for (const netId of [...whoisScannedByNet.keys()]) {
      if (!networks[netId]) whoisScannedByNet.delete(netId);
    }

    state.networks = networks;
    for (const net of Object.values(networks)) syncAvatars(net, invoke);
    state.networkPrefix = backendState.network_prefix && typeof backendState.network_prefix === "object" ? backendState.network_prefix : {};

    // WHOIS answers arrive as server notices (sender "*"), in the status window or, with "show whois
    // in active window", in the active one. Each message is read once.
    const scanNet = state.active_network;
    const scanState = state.networks[scanNet];
    if (scanState) {
      const scanned = whoisScannedByNet.get(scanNet) || 0;
      const lists = [scanState.buffers?.status?.messages];
      if (scanState.active_buffer !== "status") lists.push(scanState.buffers?.[scanState.active_buffer]?.messages);
      const fresh = [];
      for (const list of lists) {
        if (list) fresh.push(...newWhoisNotices(list, scanned));
      }
      fresh.sort((a, b) => a.id - b.id);
      let newest = scanned;
      for (const msg of fresh) {
        newest = msg.id;
        inspectForWhois(msg.text);
      }
      if (newest > scanned) whoisScannedByNet.set(scanNet, newest);
    }
    if (networkIds.length === 0) {
      state.active_network = null;
      const jsMs = performance.now() - t1;
      frontendPerf.lastJsMs = jsMs;
      frontendPerf.lastSnapshotJsMs = jsMs;
      render();
      return;
    }

    if (!state.networks[state.active_network]) {
      state.active_network = state.networks[backendState.active_network]
        ? backendState.active_network
        : networkIds[0];
    }

    // Selecting a different network by fallback: that buffer is now being viewed.
    const curNet = state.networks[state.active_network];
    const curBuf = curNet && curNet.buffers[curNet.active_buffer];
    if (curBuf) {
      readBaseline[`${curNet.id}/${curNet.active_buffer}`] = { u: curBuf._rawUnread || 0, h: curBuf._rawHighlight || 0 };
      curBuf.unread_count = 0;
      curBuf.highlight_count = 0;
    }

    // The backend sends a window's lists only while it holds that window as shown. When the UI shows
    // another one (a network it fell back to, or a window it kept over the backend's own choice), tell it.
    const shownNet = state.active_network;
    const shownBuf = state.networks[shownNet]?.active_buffer;
    if (shownNet && shownBuf && (backendActiveNetwork !== shownNet || backendShown[shownNet] !== shownBuf)) {
      reportShownBuffer();
    }

    const jsMs = performance.now() - t1;
    frontendPerf.lastJsMs = jsMs;
    frontendPerf.lastSnapshotJsMs = jsMs;
    render();
  } catch (e) {
    console.error("Failed to sync backend state:", e);
    // The state may be half applied and the backend has recorded what it sent: take everything next time.
    needsFullSnapshot = true;
  }
}

const logFind = { index: 0, case: false, word: false, re: false, matches: [] };

function isLogFindOpen() {
  const bar = document.getElementById("log-find");
  return Boolean(bar && !bar.hidden);
}

function clearLogFindHighlights() {
  CSS.highlights?.delete("log-find");
  CSS.highlights?.delete("log-find-current");
  for (const row of logWin.rows) {
    row.el.classList.remove("is-find-match", "is-find-current");
  }
}

function closeLogFind() {
  const bar = document.getElementById("log-find");
  if (!bar || bar.hidden) return false;
  bar.hidden = true;
  clearLogFindHighlights();
  return true;
}

function openLogFind() {
  const bar = document.getElementById("log-find");
  const input = document.getElementById("log-find-input");
  if (!bar || !input) return;
  bar.hidden = false;
  const sel = window.getSelection();
  const picked = sel && !sel.isCollapsed ? sel.toString().replace(/\s+/g, " ").trim() : "";
  if (picked && picked.length < 200) input.value = picked;
  input.focus();
  input.select();
  refreshLogFind(true);
}

// Hits of the query in one text: [start, end] pairs, whole words only when the option asks.
function logFindHits(raw, query, pattern) {
  const hits = [];
  if (pattern) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(raw))) {
      const at = match.index;
      hits.push([at, at + match[0].length]);
      if (match[0].length === 0) pattern.lastIndex = at + 1;
    }
  } else {
    const needle = logFind.case ? query : query.toLocaleLowerCase();
    const hay = logFind.case ? raw : raw.toLocaleLowerCase();
    let from = 0;
    while (from <= hay.length - needle.length) {
      const at = hay.indexOf(needle, from);
      if (at < 0) break;
      hits.push([at, at + needle.length]);
      from = at + Math.max(needle.length, 1);
    }
  }
  if (!logFind.word) return hits;
  return hits.filter(([at, end]) => {
    const left = at === 0 || !/[\p{L}\p{N}_]/u.test(raw[at - 1]);
    const right = end === raw.length || !/[\p{L}\p{N}_]/u.test(raw[end]);
    return left && right;
  });
}

// What a row shows for a message, without IRC colour and style codes, for the find.
function logFindText(msg) {
  const body = msg.event ? eventText(msg) : `${msg.sender} ${msg.text || ""}`;
  return body.replace(/\x03(\d{1,2}(,\d{1,2})?)?|[\x02\x0f\x11\x16\x1d\x1e\x1f]/g, "");
}

// Every hit in the buffer, not only in the rows in the DOM: { idx, at, end } per hit, in message order.
function logFindMatches(query, pattern, msgs) {
  const out = [];
  const hidden = hiddenMessages(msgs);
  msgs.forEach((msg, idx) => {
    if (hidden[idx]) return;
    for (const [at, end] of logFindHits(logFindText(msg), query, pattern)) out.push({ idx, at, end });
  });
  return out;
}

// Ranges of the hits across the row's full rendered text, mapped back to DOM text nodes.
function logFindRanges(el, query, pattern) {
  const segments = [];
  let fullText = "";
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const val = node.nodeValue || "";
    if (!val) continue;
    const start = fullText.length;
    fullText += val;
    segments.push({ node, start, end: fullText.length });
  }
  if (!segments.length) return [];
  const ranges = [];
  for (const [at, end] of logFindHits(fullText, query, pattern)) {
    if (end <= at) continue;
    let sSeg = null;
    let eSeg = null;
    for (const seg of segments) {
      if (!sSeg && at < seg.end) sSeg = seg;
      if (end <= seg.end) {
        eSeg = seg;
        break;
      }
    }
    if (!sSeg || !eSeg) continue;
    const range = document.createRange();
    range.setStart(sSeg.node, at - sSeg.start);
    range.setEnd(eSeg.node, end - eSeg.start);
    ranges.push(range);
  }
  return ranges;
}

// Brings the row of a message into view when it is not, with the window moved to it.
function revealLogIndex(log, idx) {
  const offsets = logWin.offsets;
  const buf = logActiveBuffer();
  if (!offsets || !buf || idx + 1 >= offsets.length) return;
  const top = offsets[idx];
  const bottom = offsets[idx + 1];
  const inView = top >= log.scrollTop && bottom <= log.scrollTop + log.clientHeight;
  const inDom = idx >= logWin.lo && idx < logWin.hi;
  if (inView && inDom) return;
  log.scrollTop = Math.max(0, top - log.clientHeight / 3);
  syncLogWindow(log, buf.messages, logWin.key, { anchorIdx: idx });
}

function refreshLogFind(resetIndex, reveal = true) {
  const log = document.getElementById("messages-log");
  const input = document.getElementById("log-find-input");
  const count = document.getElementById("log-find-count");
  if (!log || !input) return;
  const query = input.value;
  let pattern = null;
  if (logFind.re && query) {
    try {
      pattern = new RegExp(query, logFind.case ? "gu" : "giu");
    } catch {
      pattern = false;
    }
  }
  input.classList.toggle("is-bad", pattern === false);
  const buf = logActiveBuffer();
  const matches = query && pattern !== false && buf ? logFindMatches(query, pattern, buf.messages) : [];
  logFind.matches = matches;
  if (resetIndex || logFind.index >= matches.length) logFind.index = 0;
  if (count) count.textContent = query ? `${matches.length ? logFind.index + 1 : 0}/${matches.length}` : "";
  const cur = matches[logFind.index];
  if (reveal && cur) revealLogIndex(log, cur.idx);

  // Highlights are drawn for the rows in the DOM; the current one is the same occurrence in its row.
  const curSig = cur && logWin.sigs[cur.idx] !== undefined ? logWin.sigs[cur.idx] : null;
  const occurrence = cur ? matches.slice(0, logFind.index).filter((m) => m.idx === cur.idx).length : 0;
  const matchSigs = new Set(matches.map((m) => logWin.sigs[m.idx]).filter((s) => s !== undefined));
  const all = [];
  let current = null;
  for (const row of logWin.rows) {
    const isMatch = matchSigs.has(row.sig);
    const isCurrent = curSig !== null && row.sig === curSig;
    row.el.classList.toggle("is-find-match", isMatch && !isCurrent);
    row.el.classList.toggle("is-find-current", isCurrent);
    const ranges = query && pattern !== false && isMatch ? logFindRanges(row.el, query, pattern) : [];
    all.push(...ranges);
    if (isCurrent) current = ranges[occurrence] || ranges[0] || null;
  }
  if (!CSS.highlights || typeof Highlight === "undefined") return;
  CSS.highlights.set("log-find", new Highlight(...all.filter((r) => r !== current)));
  CSS.highlights.set("log-find-current", new Highlight(...(current ? [current] : [])));
}

function stepLogFind(delta) {
  const total = logFind.matches.length;
  if (!total) return;
  logFind.index = (logFind.index + delta + total) % total;
  refreshLogFind(false, true);
}

function bindLogFind() {
  const bar = document.getElementById("log-find");
  const input = document.getElementById("log-find-input");
  if (!bar || bar.dataset.bound) return;
  bar.dataset.bound = "1";
  bar.addEventListener("submit", (event) => {
    event.preventDefault();
    stepLogFind(event.shiftKey ? -1 : 1);
  });
  input?.addEventListener("input", () => refreshLogFind(true));
  bar.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-find]");
    if (!btn) return;
    if (btn.dataset.find === "close") closeLogFind();
    else if (btn.dataset.find === "next") stepLogFind(1);
    else if (btn.dataset.find === "prev") stepLogFind(-1);
    else if (btn.dataset.find === "case" || btn.dataset.find === "word" || btn.dataset.find === "re") {
      const key = btn.dataset.find;
      logFind[key] = !logFind[key];
      btn.setAttribute("aria-pressed", String(logFind[key]));
      refreshLogFind(true);
    }
  });
}

// Incremental UI Rendering (does not replace whole DOM)
// Scroll offsets and focus are read before the first DOM write of a render and put back after
// the last one, so a render forces layout once instead of after every region.
const scrollSnap = new Map();
let pendingRestores = [];

function snapshotScroll() {
  scrollSnap.clear();
  for (const id of ["nav-section", "switchbar", "nicklist-users"]) {
    const el = document.getElementById(id);
    if (el) scrollSnap.set(el, { top: el.scrollTop, left: el.scrollLeft });
  }
}

function flushRestores() {
  const list = pendingRestores;
  pendingRestores = [];
  for (const fn of list) fn();
}


// Runs a full render after the browser has painted the current frame.
let renderQueued = false;
function renderSoon() {
  if (renderQueued) return;
  renderQueued = true;
  const run = () => {
    if (!renderQueued) return;
    renderQueued = false;
    render();
  };
  requestAnimationFrame(() => setTimeout(run, 0));
  setTimeout(run, 120); // background window: animation frames do not fire
}

function isLogAtBottom(log = document.getElementById("messages-log")) {
  return !log || log.scrollHeight - log.scrollTop - log.clientHeight < 80;
}

function render({ pinLog = false } = {}) {
  const renderCaller = activityLog.length ? activityLog[activityLog.length - 1].name : "unknown";
  noteActivity("render");
  renderQueued = false;
  const renderStart = performance.now();
  const logEl = document.getElementById("messages-log");
  const logWasAtBottom = pinLog || isLogAtBottom(logEl);
  snapshotScroll();
  const net = state.networks[state.active_network];
  const activeBuf = net ? net.buffers[net.active_buffer] : null;
  const curBufKey = net && activeBuf ? `${net.id}/${net.active_buffer}` : "";
  const bufChanged = rendered.lastBufKey !== undefined && rendered.lastBufKey !== curBufKey;
  rendered.lastBufKey = curBufKey;
  const app = document.getElementById("app");
  if (app) app.classList.toggle("hide-nicklist", !state.showNicklist);
  if (app) app.classList.toggle("hide-switchbar", !state.showSwitchbar);
  if (app) app.classList.toggle("hide-server-badges", !state.showServerBadges);
  if (app) app.classList.toggle("hide-channel-badges", !state.showChannelBadges);
  syncViewMenu();

  // 1. Stats Counter
  const totalNetworks = Object.keys(state.networks).length;
  const connectedCount = Object.values(state.networks).filter(n => n.connected).length;
  setText(document.getElementById("brand-stats"), `${connectedCount}/${totalNetworks}`);

  const connectionStatus = document.getElementById("status-connection");
  if (connectionStatus) {
    setText(connectionStatus, net?.connected ? t("status.connected") : t("status.disconnected"));
    connectionStatus.classList.toggle("is-connected", Boolean(net?.connected));
  }
  setText(document.getElementById("status-network"), net ? net.id : t("status.noNetwork"));
  setText(document.getElementById("status-server"), net ? (net.server || t("status.serverUnknown")) : t("status.noServerShort"));
  setText(document.getElementById("status-buffer"), activeBuf ? activeBuf.name : t("ws.noBuffer"));

  // 2. Sidebar Navigation
  const tSide0 = performance.now();
  updateSidebar();
  updateSwitchbar();
  const tSide1 = performance.now();

  // 3. Topic Bar
  setText(document.getElementById("topic-title"), activeBuf ? activeBuf.name : (net ? net.id : t("ws.noBuffer")));
  const topicText = document.getElementById("topic-text");
  if (topicText) {
    const rawTopic = activeBuf && activeBuf.topic ? activeBuf.topic : (net ? t("ws.serverTopic", { server: net.server || net.id }) : t("ws.connectHint"));
    if (rendered.topic !== rawTopic) {
      rendered.topic = rawTopic;
      topicText.innerHTML = parseIrcToHtml(rawTopic);
    }
  }

  // Update FiSH status badge. A new FiSH status line in this window (a key set by DH1080, or a key
  // removed) makes the badge check the key again, even when the window itself did not change.
  const fishLineId = activeBuf?._lastFishId ?? null;
  const newFishLine = !bufChanged && fishLineId !== null && fishLineId !== state.lastFishLineId;
  state.lastFishLineId = fishLineId;
  checkActiveBufferFish(newFishLine);

  // 4. Message Log (preserves scroll position when reading scrollback)
  const tMsg0 = performance.now();
  const scrollLog = updateMessages(activeBuf, logWasAtBottom);
  const tMsg1 = performance.now();

  // 5. Input Field Placeholder (input element stays untouched!)
  const input = document.getElementById("chat-input");
  if (input) {
    const placeholder = activeBuf
      ? t(activeUiStyle === "modern-fluent" ? "modern.message" : "ws.inputBuffer", { name: activeBuf.name })
      : t("ws.inputIdle");
    if (input.placeholder !== placeholder) input.placeholder = placeholder;
    if (input.disabled) input.disabled = false;
  }
  updateTypingIndicator(activeBuf, net ? (net.current_nick || net.nick || "") : "");
  if (pendingReply && (pendingReply.network !== state.active_network || pendingReply.bufferKey !== net?.active_buffer)) {
    clearPendingReply();
  }

  // 6. Nicklist
  const tNick0 = performance.now();
  updateNicklist(activeBuf);
  updateMonitorList(net);
  const tNick1 = performance.now();

  // All writes are done: restore scroll offsets and focus, then stick the log to the bottom.
  flushRestores();
  if (scrollLog && logEl) {
    // Layout is fresh after reading scrollHeight, so measuring the newest rows costs no extra pass.
    logEl.scrollTop = logEl.scrollHeight;
    syncRowEstimate(logEl);
    keepLogPinned(logEl);
  }

  // A redraw keeps the view where it is: the current match is not revealed again.
  if (isLogFindOpen()) refreshLogFind(false, false);
  if (isZncControlOpen()) refreshZncControl();
  if (bufChanged) focusChatInput();

  const renderEnd = performance.now();
  frontendPerf.lastRenderTotalMs = renderEnd - renderStart;
  frontendPerf.lastSidebarMs = tSide1 - tSide0;
  frontendPerf.lastMessagesMs = tMsg1 - tMsg0;
  frontendPerf.lastNicklistMs = tNick1 - tNick0;
  const renderMs = renderEnd - renderStart;
  if (!frontendPerf.slowestRender || renderMs > frontendPerf.slowestRender.ms) {
    // The parts of the slowest render, so a long one can be told apart: the log, the lists, or the rest.
    const sel = window.getSelection();
    frontendPerf.slowestRender = {
      ms: renderMs,
      caller: renderCaller,
      sidebarMs: tSide1 - tSide0,
      msgsMs: tMsg1 - tMsg0,
      prepMs: logPhaseMs.prep,
      rowsMs: logPhaseMs.rows,
      measureMs: logPhaseMs.measure,
      tailMs: logPhaseMs.tail,
      freshRows: logPhaseMs.fresh,
      exoticRows: logPhaseMs.exotic,
      nicklistMs: tNick1 - tNick0,
      rows: logEl ? logEl.querySelectorAll(":scope > [data-msg-id]").length : 0,
      messages: activeBuf?.messages?.length ?? 0,
      selection: Boolean(sel && !sel.isCollapsed),
    };
  }
}

// Replace the children of a container only when the markup changed, keeping
// scroll offsets and the keyboard focus of a focused item across the swap.
function focusKey(el) {
  return `${el.className.split(" ")[0]}|${el.dataset.net || ""}|${el.dataset.buf || ""}|${el.dataset.toggleNet || ""}`;
}

function swapHtml(container, cacheKey, html, itemSelector) {
  if (rendered[cacheKey] === html) return false;
  rendered[cacheKey] = html;

  const snap = scrollSnap.get(container) || { top: container.scrollTop, left: container.scrollLeft };
  const focused = container.contains(document.activeElement) && document.activeElement !== container
    ? document.activeElement
    : null;
  const wanted = focused ? focusKey(focused) : null;

  container.innerHTML = html;

  // Restored at the end of render() (flushRestores), after every region has been written.
  pendingRestores.push(() => {
    if (snap.top) container.scrollTop = snap.top;
    if (snap.left) container.scrollLeft = snap.left;
    if (wanted && itemSelector) {
      for (const el of container.querySelectorAll(itemSelector)) {
        if (focusKey(el) === wanted) {
          el.focus({ preventScroll: true });
          break;
        }
      }
    }
  });
  return true;
}

// Networks in the server order, which is also the startup order. Networks the list does not name go last.
function sortedNetworks() {
  // A server switched off in the server manager is not listed at all.
  return Object.values(state.networks).filter((net) => net.enabled !== false).sort((a, b) => {
    const oa = a.order ?? Number.MAX_SAFE_INTEGER;
    const ob = b.order ?? Number.MAX_SAFE_INTEGER;
    return oa - ob || String(a.id).localeCompare(String(b.id));
  });
}

// The plug's title and label name the action its click takes for the active network.
function updateConnectButton() {
  const btn = document.getElementById("btn-open-connect");
  if (!btn) return;
  const action = state.networks[state.active_network]?.connected ? "disconnect" : "connect";
  if (btn.dataset.action === action) return;
  btn.dataset.action = action;
  btn.dataset.i18nTitle = `tb.${action}`;
  btn.dataset.i18nAriaLabel = `tb.${action}Aria`;
  btn.title = t(`tb.${action}`);
  btn.setAttribute("aria-label", t(`tb.${action}Aria`));
}

function updateSidebar() {
  updateConnectButton();
  const navSection = document.getElementById("nav-section");
  if (!navSection) return;

  const networks = sortedNetworks();
  const active = state.networks[state.active_network];
  updateModern?.(networks, active, active?.buffers?.[active.active_buffer]);
  const structureKey = `${activeUiStyle}|` + networks.map((net) => {
    const isCollapsed = Boolean(state.collapsedNets[net.id]);
    const bufs = listedBuffers(net).map((buf) => `${buf.name}:${buf.is_channel ? 1 : 0}`).join(",");
    return `${net.id}:${isCollapsed ? 1 : 0}:${bufs}`;
  }).join(";");

  // In-place update: if networks, buffers and collapse states are unchanged, mutate DOM nodes in-place.
  // This preserves element identity so mouse hover highlights (:hover) never flicker during message activity.
  if (rendered.sidebarStructure === structureKey && navSection.firstElementChild) {
    let headerMap = rendered.sidebarHeaderMap;
    let itemMap = rendered.sidebarItemMap;
    if (!headerMap || !itemMap) {
      headerMap = new Map();
      for (const el of navSection.querySelectorAll(".network-header")) {
        headerMap.set(el.dataset.net, el);
      }
      itemMap = new Map();
      for (const el of navSection.querySelectorAll(".channel-item")) {
        itemMap.set(`${el.dataset.net}/${(el.dataset.buf || "").toLowerCase()}`, el);
      }
      rendered.sidebarHeaderMap = headerMap;
      rendered.sidebarItemMap = itemMap;
    }

    updateSidebarInPlace(networks, state, headerMap, itemMap, getLanguage(), t);
    return;
  }

  rendered.sidebarStructure = structureKey;
  rendered.sidebarHeaderMap = null;
  rendered.sidebarItemMap = null;
  const html = networks.map((net) => {
    const isCurNet = state.active_network === net.id;
    const isCollapsed = Boolean(state.collapsedNets[net.id]);
    // The network's status window is the network entry itself (as in the classic client), so it gets no row of its own.
    const entries = listedBuffers(net).filter((buf) => buf.name.toLowerCase() !== "status");
    if (activeUiStyle === "modern-fluent") entries.sort((a,b) => Number(b.is_channel) - Number(a.is_channel));
    const rows = entries.map((buf) => {
      const isActive = isCurNet && net.active_buffer === buf.name.toLowerCase();
      const isQuery = !buf.is_channel && buf.name.toLowerCase() !== "status";
      const iconClass = buf.is_channel ? "icon-chan" : (isQuery ? "icon-query" : "icon-status");
      const displayName = buf.is_channel ? buf.name.replace(activeUiStyle === "modern-fluent" ? /^#/ : /^#+/, "") : buf.name;
      const activity = buf.highlight_count > 0 ? "act-highlight" : (buf.unread_count > 0 ? "act-unread" : "act-idle");
      const attention = state.attention.has(`${net.id}/${buf.name.toLowerCase()}`);

      return `
          <div class="channel-item ${activity} ${isActive ? "active" : ""} ${attention ? "is-attention" : ""}" tabindex="0" data-net="${escapeHtml(net.id)}" data-buf="${escapeHtml(buf.name)}">
            <span class="chan-label"><span class="chan-icon ${iconClass}" aria-hidden="true"></span><span class="chan-name">${escapeHtml(displayName)}</span></span>
            <div class="channel-right">
              ${buf.unread_count > 0 ? `
                <span class="badge ${buf.highlight_count > 0 ? "highlight" : ""}">${buf.unread_count}</span>
              ` : ""}
              ${isQuery ? `
                <span class="btn-close-buf" data-net="${escapeHtml(net.id)}" data-buf="${escapeHtml(buf.name)}" title="${escapeHtml(t("side.closeQuery"))}">×</span>
              ` : ""}
            </div>
          </div>
        `;
    }).join("");

    return `
      <div class="tree-net ${isCollapsed ? "is-collapsed" : ""}">
        <div class="network-header ${isCurNet ? "is-current" : ""} ${isCurNet && net.active_buffer === "status" ? "is-status-active" : ""}" data-net="${escapeHtml(net.id)}">
          <button type="button" class="tree-box" data-toggle-net="${escapeHtml(net.id)}" aria-expanded="${isCollapsed ? "false" : "true"}" aria-label="${isCollapsed ? "Expand" : "Collapse"} ${escapeHtml(net.id)}"></button>
          <span class="network-name">${escapeHtml(networkTitle(net))}</span>
          <span class="net-state ${net.connected ? "is-on" : "is-off"}" title="${escapeHtml(net.connected ? t("net.stateOn") : t("net.stateOff"))}"></span>
          ${activeUiStyle === "modern-fluent" ? `<button type="button" class="m-join" data-net="${escapeHtml(net.id)}" title="${escapeHtml(t("tb.join"))}" aria-label="${escapeHtml(t("tb.join"))}"></button>` : ""}
        </div>
        <div class="tree-children"${isCollapsed ? " hidden" : ""}>${rows}</div>
      </div>
    `;
  }).join("");

  swapHtml(navSection, "sidebar", html, ".channel-item, .tree-box");
}

function updateSwitchbar() {
  const switchbar = document.getElementById("switchbar");
  if (!switchbar || !state.showSwitchbar) return;

  const buffers = sortedNetworks().flatMap((net) =>
    listedBuffers(net).map((buf) => ({ net, buf }))
  );
  buffers.sort((a, b) => {
    if (a.net.id !== b.net.id) return nickCollator.compare(a.net.id, b.net.id);
    if (a.buf.name.toLowerCase() === "status") return -1;
    if (b.buf.name.toLowerCase() === "status") return 1;
    return nickCollator.compare(a.buf.name, b.buf.name);
  });

  // A status tab carries the network's title, so a new server name or nick rebuilds the tabs.
  const structureKey = buffers.map(({ net, buf }) => `${net.id}:${buf.name}:${buf.name.toLowerCase() === "status" ? networkTitle(net) : ""}`).join(";");

  // In-place update: if switchbar tabs have not changed structure, mutate DOM nodes in-place.
  if (rendered.switchbarStructure === structureKey && switchbar.firstElementChild && !switchbar.querySelector(".switchbar-empty")) {
    let tabMap = rendered.switchbarTabMap;
    if (!tabMap) {
      tabMap = new Map();
      for (const el of switchbar.querySelectorAll(".switchbar-tab")) {
        tabMap.set(`${el.dataset.net}/${(el.dataset.buf || "").toLowerCase()}`, el);
      }
      rendered.switchbarTabMap = tabMap;
    }

    updateSwitchbarInPlace(buffers, state, tabMap);
    return;
  }

  rendered.switchbarStructure = structureKey;
  rendered.switchbarTabMap = null;
  const html = buffers.length === 0
    ? `<span class="switchbar-empty">${escapeHtml(t("side.noWindows"))}</span>`
    : buffers.map(({ net, buf }) => {
      const isActive = state.active_network === net.id && net.active_buffer === buf.name.toLowerCase();
      const label = buf.name.toLowerCase() === "status" ? networkTitle(net) : buf.name;
      const attention = state.attention.has(`${net.id}/${buf.name.toLowerCase()}`);
      return `
        <button class="switchbar-tab ${isActive ? "active" : ""} ${attention ? "is-attention" : ""}" type="button"
          data-net="${escapeHtml(net.id)}" data-buf="${escapeHtml(buf.name)}"
          title="${escapeHtml(net.id)} — ${escapeHtml(buf.name)}" ${isActive ? 'aria-current="page"' : ""}>
          <span class="switchbar-state ${net.connected ? "connected" : "disconnected"}" aria-hidden="true"></span>
          <span class="switchbar-label">${escapeHtml(label)}</span>
          ${buf.unread_count > 0 ? `<span class="switchbar-unread">${buf.unread_count}</span>` : ""}
        </button>
      `;
    }).join("");

  swapHtml(switchbar, "switchbar", html, ".switchbar-tab");
}

// The backend sends a window's lists only while it holds that window as shown, so it must hold the one
// the UI shows. Sets it there, then syncs at once so that window's lists arrive without a click.
function reportShownBuffer() {
  const networkId = state.active_network;
  const buffer = state.networks[networkId]?.active_buffer;
  if (!isTauri || !networkId || !buffer) return;
  // Kein .then(() => syncFromBackend()) mehr: Listen sind bereits aktuell im State.
  invoke("set_active_buffer", { network: networkId, buffer })
    .catch((e) => console.warn("set_active_buffer failed:", e));
}

function activateBuffer(networkId, bufferName) {
  const net = state.networks[networkId];
  if (!net || !bufferName) return;

  const key = bufferName.toLowerCase();
  const buffer = net.buffers[key];
  if (!buffer) return;
  const switchT0 = performance.now();
  noteActivity("switch");

  const leftNet = state.networks[state.active_network];
  const leftBuf = leftNet ? leftNet.buffers[leftNet.active_buffer] : null;
  const sameBuffer = leftNet === net && leftBuf === buffer;
  if (!sameBuffer && typingSendState.active) notifyTyping(false);
  const leftKept = leftNet && fullHistory.has(`${leftNet.id}/${leftNet.active_buffer}`);
  if (leftBuf && !sameBuffer && !leftKept && leftBuf.messages?.length > UI_TAIL_KEEP) {
    leftBuf.messages = leftBuf.messages.slice(-UI_TAIL_KEEP);
  }

  state.active_network = networkId;
  net.active_buffer = key;
  state.attention.delete(`${networkId}/${key}`);
  if ((buffer._rawUnread || buffer.unread_count) && buffer.last_read_ts > 0) {
    entryReadMarker.set(`${networkId}/${key}`, buffer.last_read_ts);
  } else {
    entryReadMarker.delete(`${networkId}/${key}`);
  }
  readBaseline[`${networkId}/${key}`] = {
    u: buffer._rawUnread !== undefined ? buffer._rawUnread : 0,
    h: buffer._rawHighlight !== undefined ? buffer._rawHighlight : 0,
  };
  buffer.unread_count = 0;
  buffer.highlight_count = 0;

  let pending = null;
  if (!sameBuffer) {
    reportShownBuffer();
    pending = { startedAt: switchT0, syncMs: 0, historyDone: false, longTaskCount: 0, preClickMs: 0, longTaskMaxMs: 0, label: `${networkId}/${buffer.name}`, key: `${networkId}/${key}`.toLowerCase(), marks: [], longTaskList: [] };
    frontendPerf.pendingSwitch = pending;
    if (hasFullHistory(`${networkId}/${key}`)) {
      // Every line is here already: drawn in one pass below, no history to wait for.
      noteFullHistory(networkId, key);
      markSwitch(pending, "cached");
      pending.historyDone = true;
    } else {
      loadBufferHistory(networkId, key).finally(() => markSwitchHistoryDone(pending));
    }
  }

  // Render synchronously: the rows near the view are drawn in this pass.
  if (!sameBuffer || !rendered.log || typeof rendered.log !== "object" || rendered.log.key !== `${networkId}/${buffer.name}`) {
    render();
  } else {
    updateSidebar();
    updateSwitchbar();
  }
  if (pending) {
    pending.syncMs = performance.now() - switchT0;
    markSwitch(pending, "sync");
  }
  tryFinishSwitch();
  focusChatInput();
}

// The log holds only the rows near the view (logWindow.js). The rows above and below are two spacer
// elements whose heights add up the measured or estimated heights of every message, so the scrollbar
// covers the whole scrollback. Heights are kept per message text: a row measured once keeps its height.
const LOG_MIN_OVERSCAN_PX = 300;
let logPinJob = 0;
const logWin = {
  key: null,        // "network/buffer" the rows belong to
  sigs: [],         // rowSig of every message, in order
  offsets: null,    // tops of every message, from logWindow.buildOffsets
  lo: 0,
  hi: 0,            // messages [lo, hi) are in the window
  rows: [],         // { el, sig } of the rows in the DOM, in order; hidden messages have no row
  top: null,
  bottom: null,     // the two spacers
  layoutKey: "",    // width, font and clock format the heights were measured at
  heightBySig: new Map(),
  trimPending: false, // rows were kept for a selection; trim them when the selection ends
  observedLog: null,
};

function logBufferKey(buf) {
  return `${state.active_network}/${buf.name}`;
}

function logActiveBuffer() {
  const net = state.networks[state.active_network];
  const buf = net ? net.buffers[net.active_buffer] : null;
  return buf && buf.messages ? buf : null;
}

function selectionInLog(log) {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) return false;
  return log.contains(sel.anchorNode) || log.contains(sel.focusNode);
}

// Renders the messages [from, to) as rows. Hidden messages (ignored senders) give no row.
function renderLogRows(msgs, sigs, from, to) {
  if (to <= from) return [];
  const pieces = renderMessageRowList(msgs.slice(from, to));
  const idx = [];
  let html = "";
  pieces.forEach((piece, k) => {
    if (piece) {
      html += piece;
      idx.push(from + k);
    }
  });
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  return [...tpl.content.children].map((el, k) => ({ el, sig: sigs[idx[k]], fresh: true }));
}

// Time of the last syncLogWindow, in parts (telemetry, /PERF line 9): prep = reads and window math
// before the new rows, rows = building and inserting them, measure = reading their heights (forced layout),
// tail = spacer and scroll writes after that. fresh = rows built in this sync.
const logPhaseMs = { prep: 0, rows: 0, measure: 0, tail: 0, fresh: 0, exotic: 0 };

// Brings the rows in the DOM to the window the view needs and the spacers to the rest. `stick` puts the
// view at the newest message; otherwise the message at the top of the view stays where it was, even
// when older messages go in above it or the scrollback drops some. `full` redraws every row.
function syncLogWindow(log, msgs, bufKey, { stick = false, full = false, anchorIdx = null } = {}) {
  const tPrep0 = performance.now();
  const n = msgs.length;
  const switched = logWin.key !== bufKey;

  // The anchor is a row that is in the DOM, so the rows on screen do not move when the window changes.
  // Where the view starts above or below the rows in the DOM, the first or last of them is the anchor.
  // When jumping to a specific row (anchorIdx), anchor on that row instead of the previous viewport.
  const oldOffsets = logWin.offsets;
  const oldTop = log.scrollTop;
  let anchorSig = null;
  let anchorRel = 0;
  if (!stick && !switched && oldOffsets && (anchorIdx !== null || logWin.rows.length > 0)) {
    let a = anchorIdx !== null ? anchorIdx : rowAt(oldOffsets, oldTop);
    if (anchorIdx === null) {
      a = Math.min(Math.max(a, logWin.rows[0].idx), logWin.rows[logWin.rows.length - 1].idx);
    } else {
      a = Math.min(Math.max(a, 0), logWin.sigs.length - 1);
    }
    anchorSig = logWin.sigs[a] ?? null;
    anchorRel = oldTop - oldOffsets[a];
  }

  const layoutKey = `${log.clientWidth}|${activeUiStyle}|${state.compact}|${logClockKey()}|${state.nickColors ? 1 : 0}`;
  if (layoutKey !== logWin.layoutKey) {
    // Heights measured at another width, font or clock format do not hold.
    logWin.layoutKey = layoutKey;
    logWin.heightBySig.clear();
    full = true;
  }
  if (!logWin.top || logWin.top.parentNode !== log) {
    logWin.top = document.createElement("div");
    logWin.top.className = "log-spacer";
    logWin.bottom = document.createElement("div");
    logWin.bottom.className = "log-spacer";
    log.replaceChildren(logWin.top, logWin.bottom);
    logWin.rows = [];
    full = true;
  }

  const sigs = msgs.map(rowSig);
  const sigIndex = new Map();
  sigs.forEach((sig, i) => sigIndex.set(sig, i));
  const hidden = hiddenMessages(msgs);
  const est = log._rowEstimate > 0 ? log._rowEstimate : 18;
  const heights = sigs.map((sig, i) => (hidden[i] ? 0 : (logWin.heightBySig.get(sig) ?? est)));
  let offsets = buildOffsets(heights);

  const viewport = log.clientHeight;
  const overscan = Math.max(LOG_MIN_OVERSCAN_PX, viewport);
  const newIdx = anchorSig !== null ? (sigIndex.get(anchorSig) ?? -1) : -1;
  // windowRange expects the top of the viewport, including when pinned.
  const startPos = Math.min(Math.max(0, stick ? offsets[n] - viewport : newIdx >= 0 ? offsets[newIdx] + anchorRel : oldTop), offsets[n]);
  let { lo, hi } = windowRange(offsets, startPos, viewport, overscan);

  // Rows that are still in the DOM and still in the list.
  const present = logWin.rows.map((row) => ({ row, idx: full || switched ? undefined : sigIndex.get(row.sig) }));
  let minKept = Infinity;
  let maxKept = -1;
  let keptCount = 0;
  for (const p of present) {
    if (p.idx === undefined) continue;
    // History sorted by server time can reorder rows or insert lines between
    // them. Prepending/appending is safe only around a contiguous ordered run.
    if (keptCount && (p.idx <= maxKept || (p.idx > maxKept + 1 && offsets[p.idx] > offsets[maxKept + 1]))) {
      for (const item of present) item.idx = undefined;
      keptCount = 0;
      maxKept = -1;
      break;
    }
    minKept = Math.min(minKept, p.idx);
    maxKept = Math.max(maxKept, p.idx);
    keptCount++;
  }
  const hasSelection = !full && !switched && selectionInLog(log);
  if (hasSelection && maxKept >= 0) {
    // A selection keeps its rows: the window only grows until the selection ends.
    const wantLo = lo;
    const wantHi = hi;
    lo = Math.min(lo, minKept);
    hi = Math.max(hi, maxKept + 1);
    logWin.trimPending = lo !== wantLo || hi !== wantHi;
  } else {
    logWin.trimPending = false;
    // Keep the top boundary stable while scrolled up and new lines arrive at the bottom,
    // matching onLogScroll's half-overscan hysteresis so unmeasured rows above do not churn.
    if (!stick && !full && !switched && anchorIdx === null && maxKept >= 0 && keptCount === maxKept - minKept + 1) {
      const half = overscan / 2;
      if (offsets[minKept] <= Math.max(0, startPos - half) && offsets[minKept] >= Math.max(0, startPos - overscan * 1.5)) {
        lo = minKept;
      }
    }
  }

  let anchorEl = null;
  let anchorViewportTop = 0;
  if (!stick && !full && !switched && anchorIdx === null && logWin.rows.length > 0) {
    const logTop = log.getBoundingClientRect().top;
    for (const p of present) {
      if (p.idx === undefined || p.idx < lo || p.idx >= hi) continue;
      const r = p.row.el.getBoundingClientRect();
      if (r.height > 0 && r.bottom > logTop) {
        anchorEl = p.row.el;
        anchorViewportTop = r.top;
        break;
      }
    }
  }

  const keep = [];
  for (const p of present) {
    if (p.idx === undefined || p.idx < lo || p.idx >= hi) {
      p.row.el.remove();
    } else {
      keep.push({ ...p.row, idx: p.idx });
    }
  }

  // New rows: the part of the window before the kept rows, and the part after them.
  logPhaseMs.prep = performance.now() - tPrep0;
  const tRows0 = performance.now();
  let rows;
  if (keep.length === 0) {
    const fresh = renderLogRows(msgs, sigs, lo, hi);
    const frag = document.createDocumentFragment();
    for (const row of fresh) frag.append(row.el);
    log.insertBefore(frag, logWin.bottom);
    rows = fresh;
  } else {
    const firstKept = keep[0].idx;
    const lastKept = keep[keep.length - 1].idx;
    const before = renderLogRows(msgs, sigs, lo, firstKept);
    const after = renderLogRows(msgs, sigs, lastKept + 1, hi);
    if (before.length) {
      const frag = document.createDocumentFragment();
      for (const row of before) frag.append(row.el);
      log.insertBefore(frag, keep[0].el);
    }
    if (after.length) {
      const frag = document.createDocumentFragment();
      for (const row of after) frag.append(row.el);
      log.insertBefore(frag, keep[keep.length - 1].el.nextSibling);
    }
    rows = [...before, ...keep, ...after];
  }
  logPhaseMs.rows = performance.now() - tRows0;

  // Heights of the new rows are read now, once, and the offsets follow them.
  const tMeasure0 = performance.now();
  let changed = false;
  for (const row of rows) {
    if (!row.fresh) continue;
    const h = row.el.getBoundingClientRect().height;
    setBoundedCache(logWin.heightBySig, 4000, row.sig, h);
    const i = sigIndex.get(row.sig);
    if (heights[i] !== h) {
      heights[i] = h;
      changed = true;
    }
  }
  if (changed) offsets = buildOffsets(heights);
  logPhaseMs.measure = performance.now() - tMeasure0;
  logPhaseMs.fresh = rows.filter((row) => row.fresh).length;
  // Fresh rows with glyphs beyond Latin (emoji, CJK, ...): the first use of such a set costs a font fallback lookup.
  logPhaseMs.exotic = rows.filter((row) => row.fresh && /[^\u0000-\u024F\u2000-\u206F]/.test(row.el.textContent)).length;
  const tTail0 = performance.now();

  const topPx = `${Math.round(offsets[lo])}px`;
  if (logWin.top.style.height !== topPx) logWin.top.style.height = topPx;
  const bottomPx = `${Math.round(Math.max(0, offsets[n] - offsets[hi]))}px`;
  if (logWin.bottom.style.height !== bottomPx) logWin.bottom.style.height = bottomPx;
  logWin.key = bufKey;
  logWin.sigs = sigs;
  logWin.offsets = offsets;
  logWin.lo = lo;
  logWin.hi = hi;
  logWin.rows = rows.map((row) => ({ el: row.el, sig: row.sig, idx: sigIndex.get(row.sig) }));

  if (stick) {
    log.scrollTop = log.scrollHeight;
  } else if (anchorIdx !== null && newIdx >= 0) {
    log.scrollTop = Math.max(0, offsets[newIdx] - log.clientHeight / 3);
  } else if (anchorEl && anchorEl.isConnected) {
    const delta = anchorEl.getBoundingClientRect().top - anchorViewportTop;
    if (Math.abs(delta) >= 0.5) log.scrollTop = Math.max(0, log.scrollTop + delta);
  } else {
    const nextTop = newIdx >= 0 ? offsets[newIdx] + anchorRel : Math.min(oldTop, offsets[n]);
    if (Math.abs(nextTop - log.scrollTop) >= 0.5) log.scrollTop = nextTop;
  }
  logPhaseMs.tail = performance.now() - tTail0;
}

// Scrolling into the edge of the window brings the next rows in, and drops the far ones.
function onLogScroll() {
  // Synchronous: the rows for the new view are in place before the frame is painted, so no blank rows show.
  const log = document.getElementById("messages-log");
  const buf = logActiveBuffer();
  if (!log || !buf || !logWin.offsets || logBufferKey(buf) !== logWin.key) return;
  const n = logWin.offsets.length - 1;
  const top = log.scrollTop;
  const viewport = log.clientHeight;
  const half = Math.max(LOG_MIN_OVERSCAN_PX, viewport) / 2;
  const needAbove = logWin.lo > 0 && top - half < logWin.offsets[logWin.lo];
  const needBelow = logWin.hi < n && top + viewport + half > logWin.offsets[logWin.hi];
  if (needAbove || needBelow) {
    syncLogWindow(log, buf.messages, logWin.key);
    if (isLogFindOpen()) refreshLogFind(false, false);
  if (isZncControlOpen()) refreshZncControl();
  }
}

function observeLogOnce(log) {
  if (logWin.observedLog === log) return;
  logWin.observedLog = log;
  log.addEventListener("scroll", onLogScroll, { passive: true });
  let lastW = 0;
  let lastH = 0;
  new ResizeObserver((entries) => {
    const box = entries[entries.length - 1].contentRect;
    const dw = Math.round(box.width - lastW);
    const dh = Math.round(box.height - lastH);
    lastW = box.width;
    lastH = box.height;
    const buf = logActiveBuffer();
    if (!buf || logBufferKey(buf) !== logWin.key) return;
    const t0 = performance.now();
    syncLogWindow(log, buf.messages, logWin.key);
    const ms = performance.now() - t0;
    frontendPerf.logResizes++;
    const worst = frontendPerf.slowestLogResize;
    if (!worst || ms > worst.ms) {
      frontendPerf.slowestLogResize = { ms, dw, dh, ...logPhaseMs, during: frontendPerf.pendingSwitch ? frontendPerf.pendingSwitch.label : "" };
    }
  }).observe(log);
  document.addEventListener("selectionchange", () => {
    if (!logWin.trimPending || selectionInLog(log)) return;
    const buf = logActiveBuffer();
    if (buf && logBufferKey(buf) === logWin.key) syncLogWindow(log, buf.messages, logWin.key);
  });
}

// Rows the view has not reached yet count with an estimated height, and fonts can settle a frame later.
// The log is pinned to the bottom again for a few frames, until the user scrolls up.
function keepLogPinned(log, frames = 4) {
  const job = ++logPinJob;
  let pinnedTop = log.scrollTop;
  const step = (left) => requestAnimationFrame(() => {
    if (job !== logPinJob || !log.isConnected || log.scrollTop < pinnedTop - 1) return;
    if (log.scrollHeight - log.clientHeight - log.scrollTop > 1) log.scrollTop = log.scrollHeight;
    pinnedTop = log.scrollTop;
    if (left > 1) step(left - 1);
  });
  step(frames);
}

// The estimate is the height of a one-line row in the current font: the smallest of the newest rows.
function syncRowEstimate(log) {
  const font = fontSettings.chat || fontSettings.default;
  if (log._rowEstimate > 0 && log._rowEstimateFont === font && log._rowEstimateLayout === logWin.layoutKey) return;
  let h = 0;
  const rows = logWin.rows;
  for (let i = rows.length - 1, seen = 0; i >= 0 && seen < 12; i--, seen++) {
    const rh = rows[i].el.getBoundingClientRect().height;
    if (rh > 0 && (h === 0 || rh < h)) h = rh;
  }
  if (h > 0) {
    log._rowEstimateFont = font;
    log._rowEstimateLayout = logWin.layoutKey;
    if (log._rowEstimate !== h) {
      log._rowEstimate = h;
    }
  }
}

// Appending or scrolling reuses most message objects. The signature fields are immutable.
const rowSignatures = new WeakMap();
function rowSig(msg) {
  let sig = rowSignatures.get(msg);
  const pSig = previewCacheSig(msg);
  if (sig === undefined) {
    sig = `${msg.id}|${msg.timestamp}|${msg.sender}|${msg.text}|${msg.msgid || ""}|${msg.redacted ? 1 : 0}|${msg.redact_reason || ""}|${msg.is_oper ? 1 : 0}|${msg.reactions ? JSON.stringify(msg.reactions) : ""}`;
    rowSignatures.set(msg, sig);
  }
  return pSig ? `${sig}|${pSig}` : sig;
}

function selectedRangeTextIn(container, selRange) {
  const r = document.createRange();
  r.selectNodeContents(container);
  if (selRange.compareBoundaryPoints(Range.START_TO_START, r) > 0) {
    r.setStart(selRange.startContainer, selRange.startOffset);
  }
  if (selRange.compareBoundaryPoints(Range.END_TO_END, r) < 0) {
    r.setEnd(selRange.endContainer, selRange.endOffset);
  }
  return r.toString();
}

function selectedOffsetsIn(container, selRange) {
  let start = null;
  let end = 0;
  let offset = 0;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const len = node.nodeValue.length;
    if (selRange.intersectsNode(node)) {
      const nodeStart = node === selRange.startContainer ? selRange.startOffset : 0;
      const nodeEnd = node === selRange.endContainer ? selRange.endOffset : len;
      if (start === null) start = offset + nodeStart;
      end = offset + nodeEnd;
    }
    offset += len;
  }
  return start === null ? null : { start, end };
}

function extractChatSelectionText(logEl, includeFormatting) {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return "";
  if (!logEl.contains(sel.anchorNode) && !logEl.contains(sel.focusNode)) return "";
  if (!includeFormatting) return sel.toString();

  const range = sel.getRangeAt(0);
  const net = state.networks[state.active_network];
  const activeBuf = net ? net.buffers[net.active_buffer] : null;
  const msgById = new Map();
  if (activeBuf?.messages) {
    for (const m of activeBuf.messages) {
      if (m.id !== undefined && m.id !== null) msgById.set(String(m.id), m);
    }
  }

  const lines = [];
  for (const row of logEl.querySelectorAll(".msg-row")) {
    if (!range.intersectsNode(row)) continue;
    const contentEl = row.querySelector(".msg-content");
    if (!contentEl) {
      const plain = selectedRangeTextIn(row, range);
      if (plain) lines.push(plain);
      continue;
    }

    // Plain prefix (timestamp, sender) before .msg-content
    const prefixRange = document.createRange();
    prefixRange.setStart(row, 0);
    prefixRange.setEndBefore(contentEl);
    if (range.compareBoundaryPoints(Range.START_TO_START, prefixRange) > 0) {
      prefixRange.setStart(range.startContainer, range.startOffset);
    }
    const prefixText = prefixRange.compareBoundaryPoints(Range.START_TO_END, prefixRange) < 0
      ? prefixRange.toString()
      : "";

    let contentText = "";
    const offsets = selectedOffsetsIn(contentEl, range);
    if (offsets && offsets.end > offsets.start) {
      const msg = msgById.get(row.dataset.msgId || "");
      if (msg && msg.spans && msg.spans.length > 0) {
        contentText = sliceSpansToRawIrc(msg.spans, offsets.start, offsets.end);
      } else if (msg && typeof msg.text === "string" && !row.classList.contains("kind-join") && !row.classList.contains("kind-quit")) {
        contentText = sliceRawIrcText(msg.text, offsets.start, offsets.end);
      } else {
        contentText = selectedRangeTextIn(contentEl, range);
      }
    }
    lines.push(prefixText + contentText);
  }
  return lines.length > 0 ? lines.join("\n") : sel.toString();
}

function logClockKey() {
  if (typeof appOptions === "undefined") return "";
  return `${appOptions.timestampEvents === false ? 0 : 1}|${appOptions.timestampFormat || ""}`;
}

// Returns true when the caller should scroll the log to the bottom (after all other writes).
const entryReadMarker = new Map();

function updateHistoryLoadBar(net, activeBuf) {
  const bar = document.getElementById("history-load-bar");
  if (!bar) return;
  const show = Boolean(
    isTauri && net && net.connected && activeBuf
    && activeBuf.name.toLowerCase() !== "status"
    && !activeBuf.history_exhausted
    && (hasCap(net, "chathistory") || hasCap(net, "draft/chathistory"))
  );
  bar.hidden = !show;
}

function updateMessages(activeBuf, wasAtBottom = true) {
  updateHistoryLoadBar(state.networks[state.active_network], activeBuf);
  const log = document.getElementById("messages-log");
  if (!log) return false;
  // Parts of this update only: a call that does not sync leaves them at zero.
  logPhaseMs.prep = 0;
  logPhaseMs.rows = 0;
  logPhaseMs.measure = 0;
  logPhaseMs.tail = 0;
  logPhaseMs.fresh = 0;
  logPhaseMs.exotic = 0;

  if (!activeBuf || !activeBuf.messages) {
    const hasNetworks = state.networks && Object.keys(state.networks).length > 0;
    const emptyMsg = hasNetworks ? t("ws.noBufferSelected") : t("ws.noServer");
    const emptyKey = `empty:${emptyMsg}`;
    if (rendered.log !== emptyKey) {
      log.innerHTML = `<div class="empty-state">${emptyMsg}</div>`;
      rendered.log = emptyKey;
      logWin.key = null;
      logWin.rows = [];
      logWin.top = null;
      logWin.bottom = null;
    }
    return false;
  }

  observeLogOnce(log);
  const bufKey = logBufferKey(activeBuf);
  const msgs = activeBuf.messages;
  const count = msgs.length;
  const first = count > 0 ? rowSig(msgs[0]) : "";
  const last = count > 0 ? rowSig(msgs[count - 1]) : "";
  const prev = rendered.log && typeof rendered.log === "object" ? rendered.log : null;
  const clockKey = logClockKey();

  // Keine Abhängigkeiten mehr von activeBuf.users (kein Komplett-Redraw bei JOIN/PART/QUIT)
  const edited = activeBuf._edited;
  activeBuf._edited = false;
  if (!edited && prev && prev.key === bufKey && prev.count === count && prev.first === first && prev.last === last && prev.clockKey === clockKey) {
    return false;
  }

  // A new buffer, or a log that was invalidated (ignore list, clear), is drawn in full. Otherwise the
  // rows that are still right stay in the DOM.
  const full = !prev || prev.clockKey !== clockKey;
  rendered.log = { key: bufKey, count, first, last, clockKey };
  const stick = logWin.key !== bufKey || wasAtBottom;
  syncLogWindow(log, msgs, bufKey, { stick, full });
  return stick;
}

// Message timestamps are Unix milliseconds. Tokens: HH hh nn ss, and ms for milliseconds (3 digits).
function formatClock(timestamp, fromLog = false) {
  if (typeof appOptions !== "undefined" && appOptions.timestampEvents === false) return "";
  const d = new Date(timestamp);
  const pad = (n) => String(n).padStart(2, "0");
  const base = (typeof appOptions !== "undefined" && appOptions.timestampFormat) ? appOptions.timestampFormat : "[HH:nn:ss:ms]";
  // A line read back from the log has whole seconds only: its ms token is dropped, not shown as 000.
  const fmt = fromLog ? base.replace(/\W?ms/, "") : base;
  // A bare color reset (Ctrl+K without a number) directly before a token would read the token's digits
  // as a color number and drop them. A reset-all code after the reset keeps the digits as text.
  const reset = String.fromCharCode(3);
  return fmt
    .replace(new RegExp(reset + "(?!\\d)", "g"), reset + String.fromCharCode(15))
    .replace(/HH/g, pad(d.getHours()))
    .replace(/hh/g, pad((d.getHours() % 12) || 12))
    .replace(/nn/g, pad(d.getMinutes()))
    .replace(/ss/g, pad(d.getSeconds()))
    .replace(/ms/g, String(d.getMilliseconds()).padStart(3, "0"));
}

// System lines the backend tags with an event (join, part, quit, ...) are classified by that
// tag. Lines without one (scripts, older data) are recognised from the English wording of
// system lines (sender "*"). Everything else keeps its own kind.
function classifyMessage(msg) {
  const text = msg.text || "";
  if (msg.event) {
    const kind = msg.event.kind;
    if (kind === "query") return "chat";
    return ["join", "quit", "part", "topic", "error"].includes(kind) ? kind : "info";
  }
  if (msg.sender === "*") {
    if (/\b(has joined|joins|joined)\b/i.test(text)) return "join";
    if (/\b(has quit|quits|quit)\b/i.test(text)) return "quit";
    if (/\bhas left\b/i.test(text)) return "part";
    if (/\btopic\b/i.test(text)) return "topic";
    if (/\b(cannot|not (on|registered)|too many|no such|error)\b/i.test(text)) return "error";
    return "info";
  }
  if (msg.is_notice) return "notice";
  if (msg.is_action) return "action";
  return "chat";
}

// Rows are only hidden at render time; the messages stay in state.
// Which messages give no row: those from an ignored sender, unless they are a join, part, quit or event line.
function hiddenMessages(list) {
  const ignored = new Set(readIgnoreList());
  // Many rows share a sender: the ignore check runs once per sender, not once per message.
  const senderHidden = new Map();
  return list.map((msg) => {
    const sender = String(msg.sender);
    let hidden = senderHidden.get(sender);
    if (hidden === undefined) {
      hidden = Boolean((ignored.size && ignored.has(sender.toLowerCase())) || isUserIgnored(msg.sender, state.active_network || "", senderHostFor(msg.sender)));
      senderHidden.set(sender, hidden);
    }
    if (!hidden) return false;
    const kind = classifyMessage(msg);
    return kind === "chat" || kind === "action" || kind === "notice";
  });
}

// One entry per message: the row markup, or "" for a hidden message.
function renderMessageRowList(list) {
  const hidden = hiddenMessages(list);
  const net = state.networks[state.active_network];
  const ownLower = (net?.current_nick || net?.nick || "").toLowerCase();
  const markTs = entryReadMarker.get(`${state.active_network}/${net?.active_buffer}`) || 0;
  let markedUnread = false;
  // Nick color and mode prefix run once per sender in this render, not once per row.
  const senderMetaMap = new Map();
  return list.map((msg, i) => {
    if (hidden[i]) return "";
    let firstUnread = false;
    if (!markedUnread && markTs > 0 && !msg.from_log && msg.timestamp > markTs && msg.sender !== "*" && (msg.sender || "").toLowerCase() !== ownLower) {
      markedUnread = true;
      firstUnread = true;
    }
    const sender = String(msg.sender);
    let meta = senderMetaMap.get(sender);
    if (meta === undefined) {
      meta = { hidden: false, nickColor: senderColor(msg.sender), modePrefix: senderUser(msg.sender)?.prefix || "" };
      senderMetaMap.set(sender, meta);
    }
    const row = renderMessageRow(msg, meta);
    return firstUnread ? `<div class="msg-unread-divider"><span>${escapeHtml(t("ws.unreadDivider"))}</span></div>${row}` : row;
  });
}

// Row markup is a pure function of the message, the sender's colour and mode prefix. Switching
// back to a buffer, or re-rendering after an ignore change, reuses it instead of re-parsing
// every IRC colour code. Bounded: oldest evicted first when full. Two full scrollbacks fit, so
// switching back and forth between two busy channels parses nothing again.
const rowHtmlCache = new Map();
const ROW_CACHE_MAX = 4000;

// The text of a system line in the active language. A line without an event, or with an event
// this version does not know, keeps the text the backend wrote.
function eventText(msg) {
  const event = msg.event;
  if (!event) return msg.text || "";
  const args = event.args || {};
  const name = String(event.kind).replace(/_(\w)/g, (_, c) => c.toUpperCase());
  let key = `msg.${name}`;
  if ((event.kind === "join" || event.kind === "part" || event.kind === "quit") && args.address) key += "Address";
  if (event.kind === "topic" ? args.by : args.reason) key += event.kind === "topic" ? "By" : "Reason";
  if (!has(key)) return msg.text || "";
  // The reason inside a connect or error line comes from the backend in English.
  const shown = event.kind === "error" ? { ...args, message: translateBackend(args.message) } : args;
  return t(key, shown);
}

function hasCap(net, cap) {
  return Boolean(net && Array.isArray(net.caps) && net.caps.includes(cap));
}

let pendingReply = null;
function setPendingReply(reply) {
  pendingReply = reply;
  const banner = document.getElementById("reply-banner");
  const textEl = document.getElementById("reply-banner-text");
  if (banner && textEl) {
    textEl.textContent = `${t("ws.replyingTo", { nick: reply.sender })} ${reply.preview}`;
    banner.classList.remove("hidden");
  }
}
function clearPendingReply() {
  pendingReply = null;
  const banner = document.getElementById("reply-banner");
  if (banner) banner.classList.add("hidden");
}

const typingSendState = { targetKey: "", lastSentAt: 0, active: false, idleTimer: null };
function resetTyping() {
  clearTimeout(typingSendState.idleTimer);
  typingSendState.idleTimer = null;
  typingSendState.active = false;
  typingSendState.targetKey = "";
}

function notifyTyping(isTyping) {
  if (!appOptions.sendTypingNotifications) return resetTyping();
  const net = state.networks[state.active_network];
  const buf = net?.buffers?.[net.active_buffer];
  if (!net || !buf || buf.name.toLowerCase() === "status" || !hasCap(net, "message-tags")) return;
  const key = `${net.id}/${buf.name}`;
  const now = Date.now();
  if (!isTyping) {
    if (typingSendState.idleTimer) {
      clearTimeout(typingSendState.idleTimer);
      typingSendState.idleTimer = null;
    }
    if (typingSendState.active && typingSendState.targetKey === key) {
      typingSendState.active = false;
      if (isTauri) void invoke("send_raw", { network: net.id, raw: `@+typing=done TAGMSG ${buf.name}` });
    }
    return;
  }
  if (!typingSendState.active || typingSendState.targetKey !== key || now - typingSendState.lastSentAt >= 3000) {
    typingSendState.targetKey = key;
    typingSendState.lastSentAt = now;
    typingSendState.active = true;
    if (isTauri) void invoke("send_raw", { network: net.id, raw: `@+typing=active TAGMSG ${buf.name}` });
  }
  if (typingSendState.idleTimer) clearTimeout(typingSendState.idleTimer);
  typingSendState.idleTimer = setTimeout(() => notifyTyping(false), 5000);
}

function updateTypingIndicator(activeBuf, ownNick) {
  const el = document.getElementById("typing-indicator");
  if (!el) return;
  const typing = activeBuf?.typing;
  if (!typing) {
    setText(el, "");
    return;
  }
  let now = 0;
  let ownLower = "";
  const activeNicks = [];
  for (const [nick, exp] of Object.entries(typing)) {
    if (!now) {
      now = Date.now();
      ownLower = (ownNick || "").toLowerCase();
    }
    if (exp > now && nick.toLowerCase() !== ownLower) {
      activeNicks.push(nick);
    }
  }
  let next = "";
  if (activeNicks.length === 1) {
    next = t("ws.typingOne", { nick: activeNicks[0] });
  } else if (activeNicks.length === 2) {
    next = t("ws.typingTwo", { a: activeNicks[0], b: activeNicks[1] });
  } else if (activeNicks.length > 2) {
    next = t("ws.typingMany");
  }
  setText(el, next);
}

async function sendReaction(net, buf, msgid, emoji, remove = false) {
  if (!net || !buf || !msgid || !emoji || !hasCap(net, "message-tags")) return;
  if (!isTauri) return;
  try {
    const payload = remove
      ? { network: net.id, target: buf.name, msgid, emoji, remove: true }
      : { network: net.id, target: buf.name, msgid, emoji };
    await invoke("send_reaction", payload);
    await syncFromBackend();
  } catch {
    pushStatusNotice(net.id, t("cmd.msgNotSent"), buf.name.toLowerCase());
  }
}

function entityMeta(net, nick) {
  return net?.metadata?.[String(nick || "").toLowerCase()] || null;
}

function renderMessageRow(msg, meta) {
  const nickColor = meta ? meta.nickColor : senderColor(msg.sender);
  const modePrefix = meta ? meta.modePrefix : (senderUser(msg.sender)?.prefix || "");
  const fmtKey = typeof appOptions !== "undefined" ? `${appOptions.timestampEvents ? 1 : 0}:${appOptions.timestampFormat}:${appOptions.prefixShowModes ? 1 : 0}:${appOptions.prefixOwnMessages === false ? 0 : 1}:${appOptions.fishMarkOut ? 1 : 0}:${appOptions.fishMarkStyle || 2}` : "";
  const reactKey = msg.reactions ? JSON.stringify(msg.reactions) : "";
  const activeNet = state.networks[state.active_network];
  const mMeta = entityMeta(activeNet, msg.sender);
  const avatarKey = activeUiStyle === "modern-fluent" && !state.compact && state.showChatAvatars
    ? avatarVersion(activeNet, msg.sender) : 0;
  const cacheKey = `${avatarKey}|${getLanguage()}|${msg.id}|${msg.timestamp}|${msg.from_log ? 1 : 0}|${fmtKey}|${msg.sender}|${msg.is_notice ? 1 : 0}${msg.is_action ? 1 : 0}${msg.is_highlight ? 1 : 0}${msg.is_bot ? 1 : 0}${msg.is_oper ? 1 : 0}${msg.redacted ? 1 : 0}|${msg.redact_reason || ""}|${mMeta?.display_name || ""}|${mMeta?.color || ""}|${previewCacheSig(msg)}|${msg.msgid || ""}|${msg.reply_to || ""}|${reactKey}|${msg.spans ? msg.spans.length : 0}|${nickColor}|${modePrefix}|${state.nickColors ? 1 : 0}|${activeUiStyle === "modern-fluent" && !state.compact && state.showChatAvatars ? 1 : 0}|${activeNet?.nick || ""}|${activeNet?.active_buffer || ""}`;
  const hit = rowHtmlCache.get(cacheKey);
  if (hit !== undefined) return hit;
  const html = buildMessageRow(msg, nickColor, modePrefix);
  // Oldest entry out first (Map keeps insertion order); the rest of the cache stays warm.
  return setBoundedCache(rowHtmlCache, ROW_CACHE_MAX, cacheKey, html);
}

// Options > Messages "Strip codes from incoming messages". With "if more than N", only a line with
// more than N formatting codes is stripped.
function incomingStrip(raw) {
  const color = !!appOptions.stripColor;
  const other = !!appOptions.stripOther;
  if (!color && !other) return null;
  if (appOptions.stripIfMoreThan && countIrcCodes(raw) <= (Number.parseInt(appOptions.stripThreshold, 10) || 0)) return null;
  return { color, other };
}

function buildMessageRow(msg, nickColor, modePrefix) {
  const time = formatClock(msg.timestamp, msg.from_log);
  const kind = classifyMessage(msg);
  const isEvent = kind === "join" || kind === "quit";
  const netForOwn = state.networks[state.active_network];
  const ownNick = netForOwn ? (netForOwn.current_nick || netForOwn.nick) : "";
  const isOwn = ownNick.toLowerCase() === (msg.sender || "").toLowerCase();

  const shownText = msg.is_encrypted ? outgoingMark(eventText(msg), currentFishOpts(), isOwn) : eventText(msg);
  const strip = isOwn ? null : incomingStrip(msg.text);
  let contentHtml;
  if (isEvent && !(msg.spans && msg.spans.length > 0)) {
    contentHtml = parseIrcToHtml(shownText.replace(/^\s*\*+\s*/, ""), strip);
  } else {
    contentHtml = msg.spans && msg.spans.length > 0
      ? renderSpansToHtml(msg.spans, strip)
      : parseIrcToHtml(shownText, strip);
  }

  const net = netForOwn;
  const buf = net ? net.buffers[net.active_buffer] : null;
  const hlInfo = checkAddressBookHighlight(msg.text || "", msg.sender || "", buf?.name || "", ownNick);

  let extraClass = ` kind-${kind}`;
  if (msg.is_highlight || hlInfo.matched) extraClass += " highlight";
  if (msg.is_notice) extraClass += " msg-notice";
  if (msg.is_action) extraClass += " msg-action";
  if (msg.redacted) extraClass += " msg-redacted";
  if (msg.is_encrypted && isOwn && appOptions.fishMarkOut && Number(appOptions.fishMarkStyle) === 3) extraClass += " fish-mark-nick";

  const senderMeta = entityMeta(net, msg.sender);
  if (msg.redacted) {
    contentHtml = escapeHtml(msg.redact_reason ? t("msg.redactedReason", { reason: msg.redact_reason }) : t("msg.redacted"));
  }

  // Modern shows the log as a table. The gaps stand inside the cells there, so the columns line up
  // and copied text still has its spaces.
  const table = activeUiStyle === "modern-fluent";
  let hasNick = false;
  let lead = "";
  if (kind === "join") lead = `<span class="msg-tag" style="color: var(--col-join)">(${escapeHtml(t("msg.tagJoin"))})</span> `;
  else if (kind === "quit") lead = `<span class="msg-tag" style="color: var(--col-quit)">(${escapeHtml(t("msg.tagQuit"))})</span> `;
  else if (kind === "notice") lead = `<span class="msg-tag" style="color: var(--col-notice)">(${escapeHtml(t("msg.tagNotice"))})</span> ${escapeHtml(t("msg.from"))} <span class="msg-tag-who" style="color: var(--col-notice)">(${escapeHtml(msg.sender)})</span> `;
  else if (kind === "action") {
    hasNick = true;
    lead = `<span class="msg-sender" data-nick="${escapeHtml(msg.sender)}" style="color: var(--col-action)">* ${escapeHtml(senderMeta?.display_name || msg.sender)}${table ? " </span>" : "</span> "}`;
  }
  else if (kind === "chat") {
    const showModes = typeof appOptions === "undefined" || appOptions.prefixShowModes !== false;
    const prefix = showModes ? modePrefix : "";
    const finalNickColor = isOwn ? "var(--col-own)" : (state.nickColors ? nickColor : "var(--col-normal)");
    // Options > IRC "Prefix own messages": off, our own lines carry no nick in front.
    const hideOwnPrefix = isOwn && appOptions.prefixOwnMessages === false;
    const chatAvatar = activeUiStyle === "modern-fluent" && !state.compact && state.showChatAvatars
      ? avatarHtml(net, msg.sender)
      : "";
    if (!hideOwnPrefix) {
      const disp = senderMeta?.display_name;
      const showDisp = disp && disp.toLowerCase() !== String(msg.sender || "").toLowerCase();
      const name = escapeHtml(prefix) + (showDisp ? `${escapeHtml(disp)}<span class="msg-display-nick">(${escapeHtml(msg.sender)})</span>` : escapeHtml(msg.sender));
      hasNick = true;
      lead = `${chatAvatar}<span class="msg-sender" data-nick="${escapeHtml(msg.sender)}" style="color: ${escapeHtml(finalNickColor)}">${table ? `${name} </span>` : `(${name})</span> `}`;
    } else if (chatAvatar) {
      lead = chatAvatar;
    }
  }

  const botBadge = (msg.is_bot || senderMeta?.bot) ? `<span class="msg-bot-badge">${escapeHtml(t("msg.botBadge"))}</span> ` : "";
  const operBadge = msg.is_oper ? `<span class="msg-oper-badge">${escapeHtml(t("msg.operBadge"))}</span> ` : "";
  const timeSpan = time ? `<span class="msg-time">${parseIrcToHtml(time)}${table ? " </span>" : "</span> "}` : "";
  if (table) extraClass += `${time ? "" : " no-time"}${hasNick ? "" : " no-nick"}`;
  let replyQuote = "";
  if (msg.reply_to && !msg.redacted) {
    const orig = (buf?.messages || []).find((m) => m.msgid === msg.reply_to);
    if (orig) {
      const origBody = orig.redacted ? t("msg.redacted") : (orig.text || "").slice(0, 80);
      const quoteText = `↩ <strong>${escapeHtml(orig.sender)}</strong>: ${escapeHtml(origBody)}`;
      replyQuote = `<div class="msg-reply-quote" data-reply-to="${escapeHtml(msg.reply_to)}">${quoteText}</div>`;
    }
  }
  let reactionsHtml = "";
  if (!msg.redacted && msg.reactions && Object.keys(msg.reactions).length > 0) {
    const pills = Object.entries(msg.reactions).map(([emoji, nicks]) => {
      const mine = nicks.some((n) => n.toLowerCase() === ownNick.toLowerCase());
      return `<button type="button" class="msg-reaction-pill${mine ? " is-mine" : ""}" data-emoji="${escapeHtml(emoji)}" data-msgid="${escapeHtml(msg.msgid || "")}" title="${escapeHtml(nicks.join(", "))}">${escapeHtml(emoji)} <span>${nicks.length}</span></button>`;
    }).join("");
    reactionsHtml = `<div class="msg-reactions">${pills}</div>`;
  }
  const previewsHtml = renderMessagePreviewsHtml(msg, {
    canFetch: canFetchDirectly(),
    invoke,
    onUpdate: () => { rowHtmlCache.clear(); renderSoon(); },
  });
  const msgIdAttr = msg.msgid ? ` data-msgid="${escapeHtml(msg.msgid)}"` : "";
  // Part and topic lines take their saved colour from Options > Colors.
  const contentColour = kind === "part" ? "var(--col-part)" : kind === "topic" ? "var(--col-topic)" : "";
  const contentAttr = contentColour ? ` style="color: ${contentColour}"` : "";
  return `<div class="msg-row${extraClass}" data-msg-id="${escapeHtml(String(msg.id ?? ""))}"${msgIdAttr}>${replyQuote}${timeSpan}${table ? `${lead}${botBadge}${operBadge}` : `${botBadge}${operBadge}${lead}`}<span class="msg-content"${contentAttr}>${contentHtml}</span>${reactionsHtml}${previewsHtml}</div>`;
}

// Nick list selection: lowercased nicks of one buffer. `key` ties it to that buffer, so a
// buffer change clears it. The DOM only carries the is-selected class (applyNickSelection),
// so a click never rebuilds the rows and a double-click still lands on the same element.
const nickSelection = { key: "", anchor: "", nicks: new Set() };

function nickItemEls() {
  return Array.from(document.querySelectorAll("#nicklist-users .nick-item"));
}

function applyNickSelection() {
  for (const [nick, el] of nickRows) {
    el.classList.toggle("is-selected", nickSelection.nicks.has(nick));
  }
}

function selectOnlyNick(nick) {
  nickSelection.nicks = new Set([nick]);
  nickSelection.anchor = nick;
  applyNickSelection();
}

// Plain click: only this nick. Ctrl-click: toggle. Shift-click: range from the last clicked
// nick in list order. Empty space: clear.
function selectNickFromClick(e) {
  const el = e.target.closest(".nick-item");
  if (!el || !el.dataset.nick) {
    nickSelection.nicks = new Set();
    nickSelection.anchor = "";
    applyNickSelection();
    return;
  }
  const nick = el.dataset.nick.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    const next = new Set(nickSelection.nicks);
    if (!next.delete(nick)) next.add(nick);
    nickSelection.nicks = next;
    nickSelection.anchor = nick;
    applyNickSelection();
    return;
  }
  if (e.shiftKey && nickSelection.anchor) {
    const order = nickItemEls().map((item) => (item.dataset.nick || "").toLowerCase());
    const from = order.indexOf(nickSelection.anchor);
    const to = order.indexOf(nick);
    if (from >= 0 && to >= 0) {
      nickSelection.nicks = new Set(order.slice(Math.min(from, to), Math.max(from, to) + 1));
      nickSelection.anchor = nick;
      applyNickSelection();
      return;
    }
  }
  selectOnlyNick(nick);
}

function updateMonitorList(net) {
  const sec = document.getElementById("monitor-section");
  const listEl = document.getElementById("monitor-users");
  const countEl = document.getElementById("monitor-count");
  if (!sec || !listEl || !countEl) return;
  const online = Array.isArray(net?.monitor_online) ? net.monitor_online : [];
  if (!online.length) {
    sec.classList.add("hidden");
    return;
  }
  sec.classList.remove("hidden");
  setText(countEl, String(online.length));
  const html = online.map((nick) =>
    `<div class="nick-item monitor-nick" data-net="${escapeHtml(net?.id || "")}" data-nick="${escapeHtml(nick)}" title="${escapeHtml(t("side.nickDblClick", { nick }))}"><span class="monitor-dot">●</span> ${escapeHtml(nick)}</div>`
  ).join("");
  swapHtml(listEl, "monitor", html);
}

function updateNicklist(activeBuf) {
  const nickUsersEl = document.getElementById("nicklist-users");
  const nickCountEl = document.getElementById("nicklist-count");
  if (!nickUsersEl || !nickCountEl) return;

  const selectionKey = `${state.active_network || ""}/${(activeBuf?.name || "").toLowerCase()}`;
  if (nickSelection.key === selectionKey && activeBuf?.users &&
      rendered.nickSrc === activeBuf.users && rendered.nickNet === state.active_network && rendered.nicklist !== null) return;
  if (nickSelection.key !== selectionKey) {
    nickSelection.key = selectionKey;
    nickSelection.nicks = new Set();
    nickSelection.anchor = "";
  }

  const usersList = Object.values(activeBuf?.users || {});
  if (!usersList.length) {
    nickRows.clear();
    nickSelection.nicks = new Set();
    setText(nickCountEl, "0");
    rendered.nickSrc = null;
    swapHtml(nickUsersEl, "nicklist", `<div class="nicklist-empty">${t("ws.noUsers")}</div>`);
    return;
  }

  // The user table is replaced as a whole on every backend change, never edited in place.
  rendered.nickSrc = activeBuf.users;
  rendered.nickNet = state.active_network;

  usersList.sort(compareUsers);
  setText(nickCountEl, String(usersList.length));

  // Nicks that left the channel drop out of the selection.
  if (nickSelection.nicks.size) {
    const present = new Set(usersList.map((user) => user.nick.toLowerCase()));
    nickSelection.nicks = new Set([...nickSelection.nicks].filter((nick) => present.has(nick)));
  }

  const groups = new Map();
  if (activeUiStyle === "modern-fluent") {
    for (const user of usersList) {
      const group = rankGroup(user.prefix);
      groups.set(group, (groups.get(group) || 0) + 1);
    }
  }
  const activeNet = state.networks[state.active_network];
  const html = usersList.map((user, i) => {
    const color = nickColorFor(user);
    const group = rankGroup(user.prefix);
    const heading = groups.size && (!i || rankGroup(usersList[i-1].prefix) !== group)
      ? rankLabel(user.prefix, groups.get(group)) : "";
    const meta = entityMeta(activeNet, user.nick);
    const label = meta?.display_name && meta.display_name.toLowerCase() !== user.nick.toLowerCase()
      ? `${meta.display_name} (${user.nick})`
      : user.nick;
    const tipParts = [t("side.nickDblClick", { nick: user.nick })];
    if (user.account) tipParts.push(`Account: ${user.account}`);
    if (meta?.pronouns) tipParts.push(meta.pronouns);
    if (meta?.status) tipParts.push(meta.status);
    if (user.away) tipParts.push(user.away === "*" ? "Away" : `Away: ${user.away}`);
    const statusHint = activeUiStyle === "modern-fluent" && meta?.status
      ? `<span class="nick-status-hint">${escapeHtml(meta.status)}</span>` : "";
    return `${heading}
      <div class="nick-item${user.away ? " is-away" : ""}" style="color: ${escapeHtml(color)}" data-net="${escapeHtml(state.active_network || "")}" data-nick="${escapeHtml(user.nick)}" title="${escapeHtml(tipParts.join(" · "))}">
        ${activeUiStyle === "modern-fluent" && state.showNicklistAvatars ? avatarHtml(activeNet, user.nick) : ""}<span class="nick-prefix">${escapeHtml(user.prefix || "")}</span><span class="nick-name">${escapeHtml(label)}</span>${statusHint}
      </div>
    `;
  }).join("");

  if (swapHtml(nickUsersEl, "nicklist", html)) {
    nickRows.clear();
    for (const el of nickItemEls()) nickRows.set(el.dataset.nick.toLowerCase(), el);
  }
  applyNickSelection();
}

// Nick color rules after the Address Book "Colors" tab, first match wins. The
// colors are approximate values.
// The own nick follows its mode like any other nick. Users without a mode use the text
// color so they stay readable in both themes.
const NICK_COLOR_RULES = [
  { test: (user) => user.prefix === "~", color: "#ff00ff" },
  { test: (user) => user.prefix === "&", color: "#ff0000" },
  { test: (user) => user.prefix === "@", color: "#ff0000" },
  { test: (user) => user.prefix === "%", color: "#00b5b5" },
  { test: (user) => user.prefix === "+", color: "#00fc00" },
  { test: () => true, color: "var(--nicklist-text)" },
];

// Modern groups the nick list by rank, so the color is free to tell people apart.
function modernNickColor(nick) {
  return `oklch(var(--nick-l) var(--nick-c) ${nameHue(nick)})`;
}

function nickColorFor(user) {
  if (!state.nickColors) return "var(--nicklist-text)";
  const net = state.networks[state.active_network];
  const ownNick = net ? (net.current_nick || net.nick) : "";
  const abColor = matchNickColor(user, ownNick, activeUiStyle === "modern-fluent");
  if (abColor) return abColor;
  const metaColor = entityMeta(net, user.nick)?.color;
  if (metaColor) return metaColor;
  if (activeUiStyle === "modern-fluent") return modernNickColor(user.nick);
  return NICK_COLOR_RULES.find((rule) => rule.test(user))?.color || "var(--nicklist-text)";
}

// Chat names use the same rules as the nick list. Senders who are not in the active
// channel have no mode, so they get the text color.
function senderUser(sender) {
  const net = state.networks[state.active_network];
  const buf = net ? net.buffers[net.active_buffer] : null;
  return buf?.users?.[(sender || "").toLowerCase()] || null;
}

function senderColor(sender) {
  const user = senderUser(sender);
  if (!state.nickColors) return "var(--text)";
  const net = state.networks[state.active_network];
  const ownNick = net ? (net.current_nick || net.nick) : "";
  if (user) {
    const abColor = matchNickColor(user, ownNick, activeUiStyle === "modern-fluent");
    if (abColor) return abColor;
    if (user.prefix && activeUiStyle !== "modern-fluent") return NICK_COLOR_RULES.find((rule) => rule.test(user))?.color || "var(--nicklist-text)";
  } else {
    const abColor = matchNickColor({ nick: sender, prefix: "" }, ownNick, activeUiStyle === "modern-fluent");
    if (abColor) return abColor;
  }
  return entityMeta(net, sender)?.color || (activeUiStyle === "modern-fluent" ? modernNickColor(sender) : "var(--text)");
}

const USER_RANKS = { "~": 5, "&": 4, "@": 3, "%": 2, "+": 1 };

function compareUsers(a, b) {
  const rA = USER_RANKS[a.prefix] || 0;
  const rB = USER_RANKS[b.prefix] || 0;
  if (rA !== rB) return rB - rA;
  return nickCollator.compare(a.nick, b.nick);
}

// A favourite opens its window. A channel that is not open is joined, a person gets a query.
async function openFavorite(networkId, name) {
  const net = state.networks[networkId];
  if (!net) return;
  const buf = net.buffers[name.toLowerCase()];
  if (buf && !buf.left) {
    activateBuffer(networkId, buf.name);
  } else if (!isChannelName(name)) {
    await openQuery(networkId, name);
    activateBuffer(networkId, name);
  } else if (isTauri && net.connected && validIrcToken(name)) {
    pendingJoin = { net: networkId, key: name.toLowerCase(), at: Date.now() };
    try {
      await invoke("send_raw", { network: networkId, raw: `JOIN ${name}` });
    } catch (error) {
      pendingJoin = null;
      pushStatusNotice(networkId, String(error));
    }
  } else {
    activateBuffer(networkId, "status");
    pushStatusNotice(networkId, t("fav.notConnected", { name }));
  }
}

// The menu entry for a channel or nick, or null where a favourite makes no sense. A favourite
// can always be removed, even when its network has been closed or it is the own nick.
function favoriteItem(networkId, name) {
  if (activeUiStyle !== "modern-fluent" || !validIrcToken(name) || name.toLowerCase() === "status") return null;
  if (isFavorite(networkId, name)) return { labelKey: "fav.remove", action: "favorite", name };
  const net = state.networks[networkId];
  if (!net || name.toLowerCase() === String(net.current_nick || net.nick || "").toLowerCase()) return null;
  return { labelKey: "fav.add", action: "favorite", name };
}

function favoriteItemHtml(networkId, name) {
  const item = favoriteItem(networkId, name);
  return item
    ? `<div class="context-menu-item" data-action="favorite" data-net="${escapeHtml(networkId)}" data-target="${escapeHtml(name)}">${escapeHtml(t(item.labelKey))}</div>`
    : "";
}

// Query management
async function openQuery(network, target) {
  if (!network || !target) return;
  const net = state.networks[network];
  if (!net) return;

  const key = target.toLowerCase();
  const pendingMark = `${network}/${key}`;
  if (!net.buffers[key]) {
    pendingBuffers.add(pendingMark);
    net.buffers[key] = {
      name: target,
      is_channel: false,
      topic: t("side.privateTopic", { target }),
      users: {},
      messages: [],
      unread_count: 0,
      highlight_count: 0,
    };
  }
  net.active_buffer = key;
  state.attention.delete(pendingMark);
  render();

  if (isTauri) {
    try {
      await invoke("open_query", { network, target, autoKeyx: appOptions.queryAutoKeyx !== false });
    } catch (e) {
      console.error("open_query error:", e);
    }
    // After open_query: the backend window exists now. Its history includes the log lines the Options reload.
    if (!hasFullHistory(pendingMark)) void loadBufferHistory(network, key);
  }
  pendingBuffers.delete(pendingMark);

  const input = document.getElementById("chat-input");
  if (input) input.focus();
}

async function closeBuffer(network, bufferName) {
  if (!network || !bufferName) return;
  const net = state.networks[network];
  if (!net) return;

  const key = bufferName.toLowerCase();
  if (key === "status") return;

  delete net.buffers[key];
  state.attention.delete(`${network}/${key}`);
  if (net.active_buffer === key) {
    net.active_buffer = "status";
  }
  render();

  if (isTauri) {
    try {
      await invoke("close_buffer", { network, buffer: bufferName });
    } catch (e) {
      console.error("close_buffer error:", e);
    }
  }
}

// Close on a network: QUIT, drop the backend client and state, then remove it from the tree.
async function closeNetwork(netId) {
  if (!netId || !state.networks[netId]) return;
  if (!window.confirm(t("net.confirmClose", { id: netId }))) return;
  if (!(await dropNetwork(netId))) return;
  await syncFromBackend();
}

// Sends QUIT, drops the backend client and removes the network from the UI state.
// Returns false when the backend could not close it, so the window stays.
async function dropNetwork(netId) {
  if (isTauri) {
    try {
      await invoke("send_raw", { network: netId, raw: "QUIT :Closed" });
    } catch (e) {
      console.warn("QUIT not sent (already disconnected?):", e);
    }
    try {
      await invoke("close_network", { network: netId });
    } catch (e) {
      console.error("close_network error:", e);
      return false;
    }
  }

  delete state.networks[netId];
  delete state.collapsedNets[netId];
  const prefix = `${netId}/`;
  for (const key of Object.keys(readBaseline)) if (key.startsWith(prefix)) delete readBaseline[key];
  for (const key of [...pendingBuffers]) if (key.startsWith(prefix)) pendingBuffers.delete(key);
  for (const key of [...state.attention]) if (key.startsWith(prefix)) state.attention.delete(key);
  if (state.active_network === netId) {
    state.active_network = Object.keys(state.networks)[0] || null;
  }
  invalidateLog();
  render();
  return true;
}

// /server: syntax in serverCommand.js. The current server is disconnected first (QUIT), then the
// new one is connected. A host that is not in the server list is added to it. /server without
// arguments reconnects to the last server used.
let lastServerTarget = null;

async function runServerCommand(args) {
  if (!isTauri) return;
  const parsed = parseServerArgs(args, appOptions.defaultPort);
  if (!parsed.ok) {
    notifyNoNetwork(parsed.errorKey ? t(`server.err.${parsed.errorKey}`, parsed.errorParams) : parsed.error);
    return;
  }

  const current = state.networks[state.active_network] || null;
  const defaultNick = current?.current_nick || current?.nick || Object.values(state.networks)[0]?.nick || "ferric";
  let target = null;

  if (parsed.action === "last") {
    if (!lastServerTarget) {
      notifyNoNetwork(t("server.err.noLast"));
      return;
    }
    target = applyServerOverrides(lastServerTarget, parsed);
  } else if (parsed.action === "list") {
    let rows = [];
    try {
      rows = (await invoke("get_server_list")).rows;
    } catch (e) {
      notifyNoNetwork(t("server.err.listRead", { error: translateBackend(e) }));
      return;
    }
    const row = rows[parsed.index - 1];
    if (!row) {
      notifyNoNetwork(t("server.err.noEntry", { index: parsed.index }));
      return;
    }
    target = applyServerOverrides({
      host: row.host, port: row.port, tls: row.use_tls, password: row.password || null,
      nick: row.nick, altnick: row.altnick, username: row.username, realname: row.realname,
    }, parsed);
  } else {
    target = buildServerTarget(parsed, defaultNick);
  }

  const proxy = proxyConnectArgs();
  if (proxy.error) {
    notifyNoNetwork(proxy.error);
    return;
  }

  // The current server goes first. Its window is replaced by the new one.
  if (current && !(await dropNetwork(current.id))) return;
  // A network with the same name is the same server; it is replaced too.
  if (state.networks[target.host] && !(await dropNetwork(target.host))) return;

  // A locked server list hides the FiSH keys: it is unlocked before any connect.
  if (!(await unlockServers(invoke))) {
    notifyNoNetwork(t("master.lockedNoConnect"));
    return;
  }
  try {
    await invoke("connect_network", {
      ...proxy.args,
      config: {
        network: target.host,
        host: target.host,
        port: target.port,
        use_tls: target.tls,
        nick: target.nick,
        altnick: target.altnick,
        username: target.username,
        realname: target.realname,
        password: target.password,
        tls_fingerprint: null,
      },
    });
    await syncFromBackend();
    pushStatusNotice(target.host, t("connect.linkUp"));
  } catch (e) {
    notifyNoNetwork(t("server.err.connect", { error: translateBackend(e) }));
    await syncFromBackend();
    return;
  }

  lastServerTarget = target;
  if (parsed.action === "connect") {
    // The host is not in the list yet: add it, so /server N and the server manager know it.
    try {
      const view = await invoke("get_server_list");
      if (!view.rows.some((row) => row.host === target.host && row.port === target.port)) {
        await invoke("save_server_list", {
          rows: [...view.rows, {
            host: target.host, port: target.port, use_tls: target.tls, password: target.password,
            nick: target.nick, altnick: target.altnick, username: target.username, realname: target.realname,
          }],
          expectedMtime: view.mtime,
        });
      }
    } catch (e) {
      console.warn("server list not updated:", e);
    }
  }
  await syncFromBackend();
}

// A /server message goes to the active window when there is one. Without a network there is no
// window to write to, so the message is shown as an alert.
function notifyNoNetwork(text) {
  const net = state.networks[state.active_network];
  if (net) pushStatusNotice(net.id, text, net.active_buffer);
  else window.alert(text);
}

// User Command & Chat Handler
// The chat input grows with its lines, up to about six.
function resizeChatInput(el) {
  el.style.height = "auto";
  el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
}

// Ctrl+K in the chat input opens the color index. A click inserts the
// color code at the caret: the control character and the two-digit color number.
const CHAT_COLOR_ROWS = [
  [0, 1, 2, 3, 4, 5, 6, 7],
  [8, 9, 10, 11, 12, 13, 14, 15],
  [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27],
  [28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39],
  [40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51],
  [52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63],
  [64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75],
  [76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87],
  [88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98],
];

function closeChatColorPopup() {
  document.getElementById("chat-color-popup")?.remove();
  document.removeEventListener("pointerdown", chatColorPopupOutside, true);
  document.removeEventListener("keydown", chatColorPopupEscape, true);
}

function chatColorPopupOutside(e) {
  if (!(e.target instanceof Element && e.target.closest("#chat-color-popup"))) closeChatColorPopup();
}

function chatColorPopupEscape(e) {
  if (e.key === "Escape") closeChatColorPopup();
}

function chatColorTextFor(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum > 140 ? "#000000" : "#ffffff";
}

function openChatColorPopup(input) {
  closeChatColorPopup();
  // Ctrl+K inserts the color character at once. A color picked in the
  // index goes in right after it; closing the index without a pick leaves the bare character, so the
  // color number can be typed by hand.
  const at = input.selectionStart;
  input.setRangeText(String.fromCharCode(3), at, input.selectionEnd, "end");
  input.dispatchEvent(new Event("input", { bubbles: true }));
  const pop = document.createElement("div");
  pop.id = "chat-color-popup";
  pop.className = "chat-color-popup";
  for (const row of CHAT_COLOR_ROWS) {
    const rowEl = document.createElement("div");
    rowEl.className = "chat-color-row";
    for (const index of row) {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "chat-color-cell";
      cell.textContent = String(index);
      cell.title = t("colors.cell", { index });
      cell.style.background = IRC_COLORS[index];
      cell.style.color = chatColorTextFor(IRC_COLORS[index]);
      cell.addEventListener("click", () => {
        input.setRangeText(String(index).padStart(2, "0"), at + 1, at + 1, "end");
        closeChatColorPopup();
        input.focus();
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.focus();
      });
      rowEl.appendChild(cell);
    }
    pop.appendChild(rowEl);
  }
  document.body.appendChild(pop);
  const r = input.getBoundingClientRect();
  pop.style.left = Math.max(4, r.left) + "px";
  pop.style.bottom = Math.max(4, window.innerHeight - r.top + 6) + "px";
  document.addEventListener("pointerdown", chatColorPopupOutside, true);
  document.addEventListener("keydown", chatColorPopupEscape, true);
}

// `networkId` runs the line on that network instead of the active one (perform on connect).
async function handleUserInput(text, networkId = state.active_network) {
  // /server works without a network too: it is how the first connection is made.
  if (/^\s*\/server(\s|$)/i.test(text)) {
    await runServerCommand(text.trim().split(/\s+/).slice(1));
    return;
  }
  const net = state.networks[networkId];
  if (!net) {
    if (text.trim()) notifyNoNetwork(t("server.err.notConnected"));
    return;
  }

  if (text.startsWith("/")) {
    const m = /^\s*(\S+)(?:\s+([\s\S]*))?$/.exec(text.slice(1));
    if (!m) return;
    const cmdName = m[1];
    const cmd = cmdName.toUpperCase();
    const argTail = m[2] || "";
    const parts = [cmdName, ...(argTail ? argTail.split(/\s+/) : [])];
    const args = parts.slice(1);

    switch (cmd) {
      case "PERF": {
        const domCount = document.querySelectorAll("*").length;
        const msgElCount = document.querySelectorAll("#messages-log > [data-msg-id]").length;
        const mem = performance.memory;
        const heapMb = mem ? (mem.usedJSHeapSize / (1024 * 1024)).toFixed(1) : "n/a";
        let backendPerf = null;
        if (isTauri) {
          try {
            backendPerf = await invoke("get_backend_perf");
          } catch (e) {
            backendPerf = null;
          }
        }
        pushStatusNotice(net.id, "=== Ferric Performance Telemetry ===", net.active_buffer);
        if (backendPerf) {
          const gsSnapAvg = backendPerf.get_state_snapshot_avg_ms.toFixed(2);
          const gsAvg = backendPerf.get_state_avg_ms.toFixed(2);
          const gsLast = backendPerf.get_state_last_ms.toFixed(2);
          const gsMax = backendPerf.get_state_max_ms.toFixed(2);
          const gsLock = backendPerf.get_state_last_lock_wait_ms.toFixed(2);
          const gsKb = (backendPerf.get_state_last_payload_bytes / 1024).toFixed(1);
          const gsWarn = (backendPerf.get_state_last_ms > 5.0 || backendPerf.get_state_last_payload_bytes > 200 * 1024) ? " [WARN: high latency/payload]" : "";
          pushStatusNotice(net.id, `1. [Backend get_state] calls: ${backendPerf.get_state_calls} (snaps: ${backendPerf.get_state_snapshot_calls}), snap_avg: ${gsSnapAvg}ms (all_avg: ${gsAvg}ms), last: ${gsLast}ms, max: ${gsMax}ms, lock_wait: ${gsLock}ms, last_payload: ${gsKb} KB${gsWarn}`, net.active_buffer);

          const pyAvg = backendPerf.python_rpc_avg_ms.toFixed(2);
          const pyLast = backendPerf.python_rpc_last_ms.toFixed(2);
          const pyMax = backendPerf.python_rpc_max_ms.toFixed(2);
          const pyWarn = backendPerf.python_rpc_last_ms > 20.0 ? " [WARN: slow python RPC]" : "";
          pushStatusNotice(net.id, `5. [Backend Python RPC] calls: ${backendPerf.python_rpc_calls}, last: ${pyLast}ms, avg: ${pyAvg}ms, max: ${pyMax}ms${pyWarn}`, net.active_buffer);
        }
        const syncsPerMin = getFrontendSyncsPerMin();
        const syncsPerSec = (syncsPerMin / 60).toFixed(1);
        const snapIpc = frontendPerf.lastSnapshotIpcMs ? `${frontendPerf.lastSnapshotIpcMs.toFixed(2)}ms` : "n/a";
        const snapJs = frontendPerf.lastSnapshotJsMs ? `${frontendPerf.lastSnapshotJsMs.toFixed(2)}ms` : "n/a";
        const syncWarn = ((frontendPerf.lastSnapshotJsMs && frontendPerf.lastSnapshotIpcMs && frontendPerf.lastSnapshotJsMs + frontendPerf.lastSnapshotIpcMs > 16.0) || syncsPerMin > 180) ? " [WARN: frame drop / >3 syncs/sec]" : "";
        pushStatusNotice(net.id, `2. [Frontend Sync] syncs: ${frontendPerf.syncCount} (${syncsPerMin}/min, ~${syncsPerSec}/s), snapshot IPC: ${snapIpc}, JS: ${snapJs} (idle tick: ${frontendPerf.lastIpcMs.toFixed(2)}ms / ${frontendPerf.lastJsMs.toFixed(2)}ms)${syncWarn}`, net.active_buffer);

        const renderWarn = frontendPerf.lastRenderTotalMs > 16.0 ? " [WARN: render >16ms]" : "";
        pushStatusNotice(net.id, `3. [Frontend Render] total: ${frontendPerf.lastRenderTotalMs.toFixed(2)}ms (sidebar: ${frontendPerf.lastSidebarMs.toFixed(2)}ms, msgs: ${frontendPerf.lastMessagesMs.toFixed(2)}ms, nicks: ${frontendPerf.lastNicklistMs.toFixed(2)}ms)${renderWarn}`, net.active_buffer);

        const domWarn = domCount > 1500 ? " [WARN: DOM nodes > 1500]" : "";
        pushStatusNotice(net.id, `4. [Frontend DOM & Heap] DOM nodes: ${domCount}, log rows: ${msgElCount}, JS heap: ${heapMb} MB${domWarn}`, net.active_buffer);

        const fp = frontendPerf;
        const swMs = (v) => (fp.switchCount ? `${v.toFixed(1)}ms` : "n/a");
        const swWarn = fp.lastSwitchMs > 100 ? " [WARN: switch >100ms]" : "";
        pushStatusNotice(net.id, `6. [Channel Switch] last: ${swMs(fp.lastSwitchMs)} (click to first draw: ${swMs(fp.lastSwitchSyncMs)}), max: ${swMs(fp.maxSwitchMs)}, switches: ${fp.switchCount}, long tasks in last switch: ${fp.lastSwitchLongTasks} (max ${fp.lastSwitchLongTaskMaxMs.toFixed(1)}ms); long tasks total: ${fp.longTaskCount} (max ${fp.maxLongTaskMs.toFixed(1)}ms)${swWarn}`, net.active_buffer);
        const worst = fp.slowestSwitch;
        const slowest = worst
          ? `7. [Slowest switch] ${worst.label}: ${worst.totalMs.toFixed(1)}ms (${worst.marks.map(([n, ms]) => `${n} ${ms.toFixed(1)}ms`).join(", ")})${worst.preClickMs ?`; earlier task still running at click: ${worst.preClickMs.toFixed(0)}ms` : ""}${worst.longTasks.length ? `; long tasks: ${worst.longTasks.map((x) => `${x.dur.toFixed(0)}ms at +${x.at.toFixed(0)}ms after ${x.cause}`).join(", ")}` : ""}`
          : "7. [Slowest switch] none yet";
        pushStatusNotice(net.id, slowest, net.active_buffer);
        const tasks = fp.worstLongTasks.map((t) => `${t.dur.toFixed(0)}ms after ${t.cause}${t.during ? ` (during switch ${t.during})` : ""}`);
        pushStatusNotice(net.id, `8. [Longest tasks] ${tasks.length ? tasks.join("; ") : "none"}`, net.active_buffer);
        const slowRender = fp.slowestRender;
        const slowRenderText = slowRender
          ? `${slowRender.ms.toFixed(1)}ms after ${slowRender.caller} (sidebar ${slowRender.sidebarMs.toFixed(1)}ms, msgs ${slowRender.msgsMs.toFixed(1)}ms (prep ${slowRender.prepMs.toFixed(1)}ms, rows ${slowRender.rowsMs.toFixed(1)}ms, measure ${slowRender.measureMs.toFixed(1)}ms, tail ${slowRender.tailMs.toFixed(1)}ms, ${slowRender.freshRows} new rows, ${slowRender.exoticRows} with non-Latin glyphs), nicklist ${slowRender.nicklistMs.toFixed(1)}ms, other ${(slowRender.ms - slowRender.sidebarMs - slowRender.msgsMs - slowRender.nicklistMs).toFixed(1)}ms; rows ${slowRender.rows} of ${slowRender.messages} messages; selection ${slowRender.selection ? "yes" : "no"})`
          : "none yet";
        pushStatusNotice(net.id, `9. [Slowest render] ${slowRenderText}`, net.active_buffer);
        if (backendPerf && backendPerf.history_calls !== undefined) {
          // get_buffer_history, slowest call by phase: read = log file, lock = waiting for the state lock, build = the reply.
          // get_state lock = the slowest wait of get_state for that lock.
          pushStatusNotice(net.id, `10. [Backend history] calls: ${backendPerf.history_calls}, last: ${backendPerf.history_last_ms.toFixed(1)}ms, slowest: ${backendPerf.history_max_ms.toFixed(1)}ms (read ${backendPerf.history_max_read_ms.toFixed(1)}ms, lock ${backendPerf.history_max_lock_ms.toFixed(1)}ms, build ${backendPerf.history_max_build_ms.toFixed(1)}ms); get_state slowest lock wait: ${backendPerf.get_state_max_lock_wait_ms.toFixed(1)}ms`, net.active_buffer);
        }
        const frames = fp.worstFrames.map((fr) => fr.text);
        pushStatusNotice(net.id, `11. [Long frames] ${frames.length ? frames.join(" | ") : "none yet"}`, net.active_buffer);
        const lr = fp.slowestLogResize;
        // Width and height change of the log box (px) behind the slowest resize rebuild; the phases are those of syncLogWindow.
        pushStatusNotice(net.id, `12. [Log resize] ${fp.logResizes} rebuilds, slowest ${lr ? `${lr.ms.toFixed(1)}ms (width ${lr.dw >= 0 ? "+" : ""}${lr.dw}px, height ${lr.dh >= 0 ? "+" : ""}${lr.dh}px; prep ${lr.prep.toFixed(1)}, rows ${lr.rows.toFixed(1)}, measure ${lr.measure.toFixed(1)}, tail ${lr.tail.toFixed(1)}, ${lr.fresh} new rows${lr.during ? `; during switch ${lr.during}` : ""})` : "none yet"}`, net.active_buffer);
        render();
        break;
      }
      case "COLOR":
      case "COLORS": {
        openColorsModal();
        break;
      }
      case "ABOOK":
      case "ADDRESS": {
        openAddressBookModal("users");
        break;
      }
      case "PLAYCTRL": {
        openPlayCentralWindow();
        break;
      }
      case "PLAY": {
        // /play with no parameters opens the play dialog; otherwise it queues a file.
        const playArgs = args.filter(Boolean);
        if (!playArgs.length) openPlayCentralWindow();
        else await runPlayCommand(playArgs);
        break;
      }
      case "CTCP": {
        // /ctcp <nick> <command> [text]: a CTCP request. The address book buttons send this form.
        const ctcpTarget = args[0] || "";
        const ctcpCommand = (args[1] || "").toUpperCase();
        if (!validIrcToken(ctcpTarget) || !ctcpCommand) break;
        const ctcpText = args.slice(2).join(" ").replace(/\x01/g, "");
        if (isTauri) {
          await invoke("send_raw", {
            network: net.id,
            raw: `PRIVMSG ${ctcpTarget} :\x01${ctcpCommand}${ctcpText ? ` ${ctcpText}` : ""}\x01`,
          });
        }
        break;
      }
      case "WHOIS": {
        const whoisArgs = args.map((a) => a.trim()).filter(Boolean);
        if (whoisArgs.length > 0 && validIrcToken(whoisArgs[0])) {
          if (isTauri && net) {
            await invoke("send_raw", { network: net.id, raw: `WHOIS ${whoisArgs.join(" ")}` });
          }
          break;
        }
        openAddressBookModal("whois");
        break;
      }
      case "NOTIFY": {
        openAddressBookModal("notify");
        break;
      }
      case "IGNORE": {
        openAddressBookModal("control");
        break;
      }
      case "HIGHLIGHT": {
        openAddressBookModal("highlight");
        break;
      }
      case "CNICK": {
        const setting = args.filter(Boolean).join(" ").toLowerCase();
        if (setting === "on" || setting === "off") {
          state.nickColors = setting === "on";
          saveViewFlag("nickColors");
          rendered.nickSrc = null;
          invalidateLog();
          render();
        } else {
          openAddressBookModal("colors");
        }
        break;
      }
      case "SCRIPTLOAD": {
        if (!isTauri) break;
        const name = args.join(" ").trim();
        if (!name) {
          pushStatusNotice(net.id, t("cmd.usageScriptload"), net.active_buffer);
          break;
        }
        try {
          const notices = await invoke("load_script_aliases", { name });
          pushStatusNotice(net.id, notices.length ? t("cmd.scriptProblem") : t("cmd.scriptLoaded"), net.active_buffer);
          for (const notice of notices) pushStatusNotice(net.id, notice, net.active_buffer);
        } catch (e) {
          pushStatusNotice(net.id, t("cmd.scriptFailed", { error: translateBackend(e) }), net.active_buffer);
        }
        break;
      }
      case "SCRIPTUNLOAD": {
        if (!isTauri) break;
        const name = args.join(" ").trim();
        if (!name) {
          pushStatusNotice(net.id, t("cmd.usageScriptunload"), net.active_buffer);
          break;
        }
        const unloaded = await invoke("unload_script_aliases", { name });
        pushStatusNotice(net.id, unloaded ? t("cmd.scriptUnloaded") : t("cmd.scriptNotLoaded"), net.active_buffer);
        break;
      }
      case "CHANNEL":
      case "CC": {
        const chan = args[0] && /^[#&+!]/.test(args[0]) ? args[0] : null;
        if (chan) {
          await openChannelCentralFor(net.id, chan);
        } else {
          await openChannelCentralForActive();
        }
        break;
      }
      case "JOIN":
      case "J": {
        // A name with a channel prefix (#, &, +, !) is kept as it is; a bare name gets #. The key is the second word.
        const chan = args[0] ? (/^[#&+!]/.test(args[0]) ? args[0] : "#" + args[0]) : null;
        if (chan && isTauri) {
          const key = args[1] ? ` ${args[1]}` : "";
          await invoke("send_raw", { network: net.id, raw: `JOIN ${chan}${key}` });
          await syncFromBackend();
        }
        break;
      }
      case "QUERY":
      case "Q": {
        const targetNick = args[0];
        if (targetNick) {
          await openQuery(net.id, targetNick);
          if (args.length > 1) {
            const initialMsg = args.slice(1).join(" ");
            await invoke("send_message", { network: net.id, target: targetNick, text: initialMsg });
            await syncFromBackend();
          }
        }
        break;
      }
      case "CLOSE": {
        const target = args[0] || net.active_buffer;
        await closeBuffer(net.id, target);
        break;
      }
      case "PART":
      case "P": {
        // /part [#chan] [reason]: a first word with a channel prefix is the channel, otherwise the active window.
        const named = args[0] && /^[#&+!]/.test(args[0]);
        const chan = named ? args[0] : net.active_buffer;
        const reason = (named ? args.slice(1) : args).join(" ");
        if (chan && isTauri) {
          await invoke("send_raw", { network: net.id, raw: reason ? `PART ${chan} :${reason}` : `PART ${chan}` });
          // Options > IRC "Keep channels open on part": the window stays, with its log.
          if (!appOptions.channelKeepOpenOnPart) await closeBuffer(net.id, chan);
          await syncFromBackend();
        }
        break;
      }
      case "CONNECTD":
      case "LOAD": {
        if (isTauri) {
          try {
            await loadConnectdWithProxy();
            await syncFromBackend();
          } catch (e) {
            pushStatusNotice(net.id, translateBackend(e));
          }
        }
        break;
      }
      case "MONITOR": {
        const sub = args.join(" ").trim();
        if (!sub) {
          pushStatusNotice(net.id, "Usage: /monitor +nick1,nick2 | -nick | list | clear | status", net.active_buffer);
        } else if (isTauri) {
          const upper = sub.toUpperCase();
          const raw = upper === "LIST" ? "MONITOR L"
            : upper === "CLEAR" ? "MONITOR C"
            : upper === "STATUS" ? "MONITOR S"
            : sub.startsWith("+") || sub.startsWith("-") ? `MONITOR ${sub[0]} ${sub.slice(1).trim()}`
            : `MONITOR ${sub}`;
          await invoke("send_raw", { network: net.id, raw });
        }
        break;
      }
      case "RAW": {
        const rawLine = args.join(" ");
        if (isTauri) await invoke("send_raw", { network: net.id, raw: rawLine });
        break;
      }
      case "CLEAR": {
        if (net) await clearBufferLines(net.id, net.active_buffer);
        break;
      }
      case "FISH":
      case "KEY":
      case "KEYS":
      case "BLOWFISH": {
        if (args.length === 0) {
          openFishModal();
          break;
        }
        let target = net.active_buffer;
        let key = args[0];
        if (args.length >= 2) {
          target = args[0];
          key = args[1];
        }
        if (target && key && isTauri) {
          await invoke("save_fish_key_entry", { network: net.id, target, key: formatFishCommandKey(key) });
          invalidateFishModes();
          await checkActiveBufferFish(true);
          const buf = net.buffers[net.active_buffer];
          if (buf) {
            buf.messages.push({
              id: nextLocalId(), local: true,
              sender: "*",
              text: `FiSH key set & saved to blow.ini for ${target}`,
              spans: [],
              is_notice: true,
              is_action: false,
              is_encrypted: false,
              is_highlight: false,
              timestamp: Date.now(),
            });
            render();
          }
        }
        break;
      }
      case "DELKEY": {
        const target = args[0] || net.active_buffer;
        if (target && isTauri) {
          await invoke("delete_fish_key_entry", { section: fishSection(net.id, target) });
          invalidateFishModes();
          await checkActiveBufferFish(true);
          const buf = net.buffers[net.active_buffer];
          if (buf) {
            buf.messages.push({
              id: nextLocalId(), local: true,
              sender: "*",
              text: `FiSH key deleted from blow.ini for ${target}`,
              spans: [],
              is_notice: true,
              is_action: false,
              is_encrypted: false,
              is_highlight: false,
              timestamp: Date.now(),
            });
            render();
          }
        }
        break;
      }
      case "KEYX":
      case "DH1080": {
        let nick = args[0] ? args[0].trim() : "";
        if (!nick) {
          const activeBuf = net.buffers[net.active_buffer];
          if (activeBuf && !activeBuf.is_channel && activeBuf.name.toLowerCase() !== "status") {
            nick = activeBuf.name;
          }
        }
        if (nick && isTauri && validIrcToken(nick)) {
          try {
            await invoke("start_dh1080", { network: net.id, nick, cbc: true });
          } catch (e) {
            pushStatusNotice(net.id, t("cmd.keyxFailedWhy", { nick, error: translateBackend(e) }), nick.toLowerCase());
          }
        } else {
          pushStatusNotice(net.id, t("cmd.usageKeyx"), net.active_buffer);
        }
        break;
      }
      case "SAY": {
        // /say <text>: plain text to the active channel or query, as if typed without the slash.
        const sayText = args.join(" ").replace(/[\r\n\x00]/g, " ");
        const sayBuf = net.buffers[net.active_buffer];
        if (!sayBuf || sayBuf.name.toLowerCase() === "status") {
          pushStatusNotice(net.id, t("cmd.notInWindow"));
        } else if (sayText && isTauri) {
          try {
            await invoke("send_message", { network: net.id, target: sayBuf.name, text: sayText });
            await syncFromBackend();
          } catch {
            pushStatusNotice(net.id, t("cmd.msgNotSent"));
          }
        }
        break;
      }
      case "DESCRIBE": {
        // /describe <target> <text>: an action sent to a channel or nick, without changing the active window.
        const describeTarget = args[0] || "";
        const describeText = args.slice(1).join(" ").replace(/[\x01\r\n\x00]/g, " ");
        if (!validIrcToken(describeTarget) || !describeText) {
          pushStatusNotice(net.id, t("cmd.usageDescribe"));
        } else if (isTauri) {
          try {
            await invoke("send_message", { network: net.id, target: describeTarget, text: `\x01ACTION ${describeText}\x01` });
            await syncFromBackend();
          } catch {
            pushStatusNotice(net.id, t("cmd.actionNotSent"));
          }
        }
        break;
      }
      case "ME": {
        // /me <text>: an action in the active channel or query. Encrypted only when Encrypt ACTION is on.
        const actionText = args.join(" ").replace(/\x01/g, "");
        const actionBuf = net.buffers[net.active_buffer];
        if (!actionBuf || actionBuf.name.toLowerCase() === "status") {
          pushStatusNotice(net.id, t("cmd.notInWindow"));
        } else if (actionText && isTauri) {
          try {
            await invoke("send_message", { network: net.id, target: actionBuf.name, text: `\x01ACTION ${actionText}\x01` });
            await syncFromBackend();
          } catch {
            pushStatusNotice(net.id, t("cmd.actionNotSent"));
          }
        }
        break;
      }
      case "MSG": {
        // /msg <nick> <text>: a private message. The query window opens as for any sent message.
        const msgTarget = args[0] || "";
        const msgText = args.slice(1).join(" ");
        if (!validIrcToken(msgTarget) || !msgText) {
          pushStatusNotice(net.id, t("cmd.useMsg"));
        } else if (isTauri) {
          try {
            await invoke("send_message", { network: net.id, target: msgTarget, text: msgText });
            await syncFromBackend();
          } catch {
            pushStatusNotice(net.id, t("cmd.msgNotSent"));
          }
        }
        break;
      }
      case "CAPS": {
        const caps = Array.isArray(net.caps) ? net.caps : [];
        pushStatusNotice(net.id, caps.length ? `CAP: ${caps.join(" ")}` : "CAP: (none)", net.active_buffer);
        break;
      }
      case "SETNAME": {
        const realname = args.join(" ").replace(/[\r\n\0]/g, "").trim();
        if (!realname) {
          pushStatusNotice(net.id, "Usage: /setname <realname>", net.active_buffer);
        } else if (isTauri) {
          await invoke("send_raw", { network: net.id, raw: `SETNAME :${realname}` });
        }
        break;
      }
      case "HISTORY": {
        const buf = net.buffers[net.active_buffer];
        if (!buf || buf.name.toLowerCase() === "status") {
          pushStatusNotice(net.id, t("cmd.notInWindow"));
        } else if (isTauri) {
          const parsed = Number.parseInt(args[0] || "50", 10);
          const count = Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 500) : 50;
          const raw = (hasCap(net, "chathistory") || hasCap(net, "draft/chathistory"))
            ? `CHATHISTORY LATEST ${buf.name} * ${count}`
            : `HISTORY ${buf.name} ${count}`;
          await invoke("send_raw", { network: net.id, raw });
        }
        break;
      }
      case "REDACT": {
        const buf = net.buffers[net.active_buffer];
        const msgid = args[0] || "";
        const reason = args.slice(1).join(" ").trim() || null;
        if (!buf || !msgid) {
          pushStatusNotice(net.id, "Usage: /redact <msgid> [reason]", net.active_buffer);
        } else if (isTauri) {
          await invoke("redact_message", { network: net.id, target: buf.name, msgid, reason });
        }
        break;
      }
      case "RENAME": {
        const buf = net.buffers[net.active_buffer];
        const newName = args[0] || "";
        const reason = args.slice(1).join(" ").replace(/[\r\n\0]/g, "").trim();
        if (!buf || !buf.is_channel || !validIrcToken(newName)) {
          pushStatusNotice(net.id, "Usage: /rename <new-channel> [reason]", net.active_buffer);
        } else if (isTauri) {
          const line = reason ? `RENAME ${buf.name} ${newName} :${reason}` : `RENAME ${buf.name} ${newName}`;
          await invoke("send_raw", { network: net.id, raw: line });
        }
        break;
      }
      case "SETDISPLAY": case "SETSTATUS": case "SETPRONOUNS": case "SETCOLOR": {
        const keyMap = { SETDISPLAY: "display-name", SETSTATUS: "status", SETPRONOUNS: "pronouns", SETCOLOR: "color" };
        const metaKey = keyMap[cmd];
        const val = args.join(" ").replace(/[\r\n\0]/g, "").trim();
        if (isTauri) {
          await invoke("send_raw", { network: net.id, raw: val ? `METADATA * SET ${metaKey} :${val}` : `METADATA * SET ${metaKey}` });
        }
        break;
      }
      case "REGISTER": {
        const acct = args[0] || "*";
        const email = args[1] || "*";
        const pass = args.slice(2).join(" ");
        if (!pass || !validIrcToken(acct) || !validIrcToken(email)) {
          pushStatusNotice(net.id, "Usage: /register <account|*> <email|*> <password>", net.active_buffer);
        } else if (isTauri) {
          await invoke("send_raw", { network: net.id, raw: `REGISTER ${acct} ${email} :${pass}` });
        }
        break;
      }
      case "VERIFY": {
        const acct = args[0] || "*";
        const code = args[1] || "";
        if (!code || !validIrcToken(acct) || !validIrcToken(code)) {
          pushStatusNotice(net.id, "Usage: /verify <account|*> <code>", net.active_buffer);
        } else if (isTauri) {
          await invoke("send_raw", { network: net.id, raw: `VERIFY ${acct} ${code}` });
        }
        break;
      }
      case "SEARCH":
        openGlobalSearch();
        break;
      case "BOUNCER": {
        if (!args.length) {
          openBouncerNetworksDialog({ net, invoke, getNet: () => state.networks[net.id] });
        } else if (isTauri) {
          await invoke("send_raw", { network: net.id, raw: `BOUNCER ${args.join(" ")}` });
        }
        break;
      }
      case "NOTICE": {
        // /notice <target> <text>: a NOTICE line. It is not encrypted; the local line is shown in the target's window.
        const noticeTarget = args[0] || "";
        const noticeText = args.slice(1).join(" ").replace(/[\r\n\0]/g, "");
        if (!validIrcToken(noticeTarget) || !noticeText) {
          pushStatusNotice(net.id, t("cmd.useNotice"));
        } else if (isTauri) {
          await invoke("send_raw", { network: net.id, raw: `NOTICE ${noticeTarget} :${noticeText}` });
          echoSentNotice(net.id, noticeTarget, noticeText);
        }
        break;
      }
      case "QUIT": {
        // /quit [reason]: without a reason the Options quit text is sent.
        if (isTauri) await invoke("send_raw", { network: net.id, raw: quitLine(argTail) });
        break;
      }
      default:
        if (isTauri) {
          const result = await invoke("run_script_alias", { name: parts[0], args: args.filter(Boolean), network: net.id, buffer: net.active_buffer });
          if (result) {
            await syncFromBackend();
          } else if (IRC_PASSTHROUGH_COMMANDS.has(cmd)) {
            await invoke("send_raw", { network: net.id, raw: text.slice(1) });
          } else {
            // Not sent: a typo would otherwise reach the server. /raw sends any line on purpose.
            pushStatusNotice(net.id, t("cmd.unknown", { name: parts[0] }), net.active_buffer);
          }
        }
        break;
    }
  } else {
    // Normal Message (Channel or Query)
    const buf = net.buffers[net.active_buffer];
    if (buf && buf.name.toLowerCase() === "status") {
      // Plain text in the Status buffer is never sent to the server.
      pushStatusNotice(net.id, t("cmd.notInWindow"));
    } else if (buf && isTauri) {
      try {
        await invoke("send_message", { network: net.id, target: buf.name, text });
        await syncFromBackend();
      } catch {
        buf.messages.push({
          id: nextLocalId(), local: true,
          sender: "*",
          text: t("cmd.msgNotSent"),
          spans: [],
          is_notice: true,
          is_action: false,
          is_encrypted: false,
          is_highlight: false,
          timestamp: Date.now(),
        });
        invalidateLog();
        render();
      }
    } else if (buf && activeUiStyle === "modern-fluent") {
      // The offline demo has no backend to echo messages.
      buf.messages.push({ id: nextLocalId(), local: true, sender: net.nick, text, spans: [], timestamp: Date.now() });
      invalidateLog();
      render();
    }
  }
}

// Active Buffer FiSH Status Check
// Writes the badge only when its visible state changes, so frequent renders
// never rebuild it. The key lookup runs once per buffer (or when forced).
function setFishBadge(btn, on, title, mode = null) {
  const label = on ? mode.toUpperCase() : t("fish.off");
  const sig = `${on ? 1 : 0}|${label}|${title}`;
  if (rendered.fishBadge === sig) return;
  rendered.fishBadge = sig;
  btn.className = `fish-status-badge ${on ? "badge-on" : "badge-off"}`;
  btn.innerHTML = `<span class="fish-icon">FiSH</span> <span class="fish-label">${label}</span>`;
  btn.title = title;
}

const fishModeCache = new Map();
function invalidateFishModes() {
  fishModeCache.clear();
  state.fishStatusTarget = null;
  state.fishStatusRequest++;
}

async function checkActiveBufferFish(force = false) {
  const btn = document.getElementById("btn-topic-fish");
  if (!btn) return;
  const net = state.networks[state.active_network];
  const buf = net?.buffers[net.active_buffer];
  if (!buf || buf.name.toLowerCase() === "status") {
    if (btn.style.display !== "none") btn.style.display = "none";
    state.fishStatusTarget = null;
    state.fishStatusRequest++;
    return;
  }
  if (btn.style.display !== "inline-flex") btn.style.display = "inline-flex";
  const target = JSON.stringify([net.id, buf.name.toLowerCase()]);
  const cached = fishModeCache.get(target);
  if (!force && state.fishStatusTarget === target && (!cached || cached.expires > Date.now())) return;
  state.fishStatusTarget = target;
  const request = ++state.fishStatusRequest;
  let mode = cached?.mode;
  if (isTauri && (force || !cached || cached.expires <= Date.now() || cached.line !== buf._lastFishId)) {
    fishModeCache.delete(target);
    setFishBadge(btn, false, t("fish.checking", { name: buf.name }));
    try {
      mode = await invoke("get_buffer_fish_mode", { network: net.id, target: buf.name });
    } catch {
      if (request === state.fishStatusRequest) state.fishStatusTarget = null;
      return;
    }
    if (request !== state.fishStatusRequest) return;
    setBoundedCache(fishModeCache, 256, target, { mode, line: buf._lastFishId, expires: Date.now() + 30000 });
  }
  if (mode) setFishBadge(btn, true, t("fish.active", { mode: mode.toUpperCase(), name: buf.name }), mode);
  else setFishBadge(btn, false, t("fish.noKey", { name: buf.name }));
}

function generateRandomKey(length = 16) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const arr = new Uint8Array(length);
  window.crypto.getRandomValues(arr);
  return Array.from(arr).map(x => chars[x % chars.length]).join("");
}

function initContextMenu() {
  const menu = document.getElementById("context-menu");
  if (!menu || contextMenuInitialized) return;
  contextMenuInitialized = true;

  window.addEventListener("contextmenu", (e) => {
    // The script editor keeps the native menu (cut, copy, paste) in its text.
    if (e.target.closest && e.target.closest("[data-se-root], input, textarea, [contenteditable=true]")) {
      hideContextMenu();
      return;
    }
    e.preventDefault();
    handleContextMenu(e);
  });

  window.addEventListener("click", (e) => {
    if (!e.target.closest("#context-menu")) {
      hideContextMenu();
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      hideContextMenu();
    }
  });
}

function hideContextMenu() {
  const menu = document.getElementById("context-menu");
  if (menu) menu.style.display = "none";
  hideReferenceFlyout();
}

const REFERENCE_POPUPS = {
  status: [
    { headingKey: "pop.server" }, { labelKey: "pop.lusers", action: "raw", command: "LUSERS" },
    { labelKey: "pop.motd", action: "raw", command: "MOTD" }, { labelKey: "pop.time", action: "raw", command: "TIME" },
    { headingKey: "pop.names" }, { label: "#ferric", action: "raw", command: "NAMES #ferric" },
    { label: "#irchelp", action: "raw", command: "NAMES #irchelp" }, { labelKey: "pop.namesDots", action: "names" },
    { headingKey: "pop.join" }, { label: "#ferric", action: "raw", command: "JOIN #ferric" },
    { label: "#irchelp", action: "raw", command: "JOIN #irchelp" }, { labelKey: "pop.joinDots", action: "join" },
    { headingKey: "pop.query" }, { labelKey: "pop.queryDots", action: "query" },
    { headingKey: "pop.other" }, { labelKey: "pop.queryDots", action: "query" }, { labelKey: "pop.whoisDots", action: "whois" }, { labelKey: "pop.changeNickDots", action: "nick" },
    { headingKey: "pop.away" }, { labelKey: "pop.setAwayDots", action: "away-prompt" }, { labelKey: "pop.setBack", action: "raw", command: "AWAY" },
    { labelKey: "pop.listChannels", action: "raw", command: "LIST" }, { labelKey: "pop.fishKeyManagerDots", action: "fish" }, { fishMenu: "menu" }, { separator: true },
    { labelKey: "pop.editNotes", action: "notes" }, { labelKey: "pop.quitIRC", action: "quit", danger: true },
  ],
  channel: [{ labelKey: "pop.channelModes", action: "channel-modes" }, { separator: true }, { fishMenu: "channel" }],
  // Right-click on a network entry in the tree. No separate Disconnect: the app has no such action.
  network: [{ labelKey: "pop.close", action: "close-network", danger: true }],
  menubar: [
    { headingKey: "pop.commands" }, { labelKey: "pop.joinChannelDots", action: "join" }, { labelKey: "pop.partChannelDots", action: "part" },
    { labelKey: "pop.queryUserDots", action: "query" }, { labelKey: "pop.sendNoticeDots", action: "notice" }, { labelKey: "pop.whoisUserDots", action: "whois" },
    { headingKey: "pop.ctcp" }, { labelKey: "pop.pingDots", action: "ctcp", command: "PING" }, { labelKey: "pop.timeDots", action: "ctcp", command: "TIME" },
    { labelKey: "pop.versionDots", action: "ctcp", command: "VERSION" }, { headingKey: "pop.setAway" },
    { labelKey: "pop.onDots", action: "away-prompt" }, { labelKey: "pop.off", action: "raw", command: "AWAY" },
    { labelKey: "pop.inviteUserDots", action: "invite" }, { labelKey: "pop.banUserDots", disabled: true }, { labelKey: "pop.kickUserDots", action: "kick-prompt" },
    { labelKey: "pop.ignoreUserDots", disabled: true }, { labelKey: "pop.unignoreUserDots", disabled: true },
    { labelKey: "pop.changeNickDots", action: "nick" }, { labelKey: "pop.quitIRC", action: "raw", command: "QUIT", danger: true },
  ],
  query: [
    { labelKey: "pop.info", action: "whois" }, { labelKey: "pop.whois", action: "whois" }, { labelKey: "pop.query", action: "query" },
    { separator: true }, { fishMenu: "query" }, { labelKey: "pop.ignore", action: "ignore" }, { separator: true }, { headingKey: "pop.ctcp" },
    { labelKey: "pop.ping", action: "ctcp", command: "PING" }, { labelKey: "pop.time", action: "ctcp", command: "TIME" },
    { labelKey: "pop.version", action: "ctcp", command: "VERSION" },
  ],
  nicklist: [
    // Grouped like the client's nick menu: each group with a submenu opens to the right.
    { labelKey: "pop.infos", children: [
      { labelKey: "pop.info", action: "whois" }, { labelKey: "pop.whois", action: "whois" }, { labelKey: "pop.query", action: "query" },
    ] },
    // Status applies to every selected nick. OWNER and PROTECT need the letter in the network's PREFIX.
    { labelKey: "pop.status", children: [
      { label: "OWNER", action: "status-mode", sign: "+", mode: "q", needsPrefix: true },
      { label: "deOWNER", action: "status-mode", sign: "-", mode: "q", needsPrefix: true },
      { label: "PROTECT", action: "status-mode", sign: "+", mode: "a", needsPrefix: true },
      { label: "dePROTECT", action: "status-mode", sign: "-", mode: "a", needsPrefix: true },
      { label: "OP", action: "status-mode", sign: "+", mode: "o" }, { label: "deOP", action: "status-mode", sign: "-", mode: "o" },
      { label: "halfOP", action: "status-mode", sign: "+", mode: "h" }, { label: "dehalfOP", action: "status-mode", sign: "-", mode: "h" },
      { label: "VOICE", action: "status-mode", sign: "+", mode: "v" }, { label: "deVOICE", action: "status-mode", sign: "-", mode: "v" },
    ] },
    { labelKey: "pop.kicksAndBans", children: [
      { labelKey: "pop.kick", action: "kick" }, { labelKey: "pop.kickWhyDots", action: "kick-reason" }, { labelKey: "pop.ban", action: "ban" },
      { labelKey: "pop.banKick", action: "ban-kick" }, { labelKey: "pop.banKickWhyDots", action: "ban-kick-reason" },
    ] },
    { labelKey: "pop.ignore", children: [{ labelKey: "pop.ignore", action: "ignore" }, { labelKey: "pop.unignore", action: "unignore" }] },
    { labelKey: "pop.inviteToMyChannel", action: "invite-here" },
    { separator: true },
    { labelKey: "pop.ctcp", children: [
      { labelKey: "pop.ping", action: "ctcp", command: "PING" }, { labelKey: "pop.time", action: "ctcp", command: "TIME" },
      { labelKey: "pop.version", action: "ctcp", command: "VERSION" },
    ] },
    { fishMenu: "nick" },
    { labelKey: "pop.fun", children: [{ labelKey: "pop.slapExcl", action: "slap" }] },
  ],
};

const FALLBACK_PREFIX_MODES = ["o", "v", "h", "q", "a"];
const STATUS_MODES_PER_LINE = 3;

// Mode letters of the network's PREFIX, from the backend. The fallback is used only when the
// backend sent no pairs for this network.
function prefixModesFor(networkId) {
  const pairs = state.networkPrefix?.[networkId];
  const modes = Array.isArray(pairs)
    ? pairs.map((pair) => (Array.isArray(pair) ? pair[0] : "")).filter((mode) => typeof mode === "string" && /^[A-Za-z]$/.test(mode))
    : [];
  return modes.length ? modes : FALLBACK_PREFIX_MODES;
}

// Standard IRC verbs sent to the server as typed when Ferric has no command of its own and no
// script alias matches. Any other unknown /word is shown as an error, not sent.
const IRC_PASSTHROUGH_COMMANDS = new Set([
  "MODE", "KICK", "TOPIC", "NICK", "AWAY", "INVITE", "QUIT", "LIST", "NAMES", "WHO", "WHOWAS",
  "OPER", "KILL", "PING", "PONG", "SETNAME", "STATS", "TIME", "VERSION", "ADMIN", "INFO", "LINKS",
  "MOTD", "LUSERS", "USERHOST", "ISON", "SILENCE", "SERVICE", "SQUIT", "WALLOPS", "CAP",
  "AUTHENTICATE", "MARKREAD", "CHATHISTORY", "METADATA", "REDACT", "RENAME", "REGISTER", "VERIFY", "BOUNCER",
]);

// The QUIT line with the Options > Messages quit text, or the given reason.
function quitLine(reason = "") {
  const clean = (text) => String(text ?? "").replace(/[\r\n\0]/g, " ").trim();
  // The old default named a script file Ferric never read: it was always sent as "Leaving".
  const saved = clean(appOptions.quitMessage);
  const text = clean(reason) || (saved && saved !== "$read(quitmsg.txt)" ? saved : "Leaving");
  return `QUIT :${text.slice(0, 400)}`;
}

// Options > Connect: after a server registered us, set +i and run the perform lines, in order.
async function runOnConnect(networkId) {
  await syncFromBackend();
  const net = state.networks[networkId];
  if (!net) return;
  if (appOptions.useInvisibleMode && validIrcToken(net.nick)) {
    await invoke("send_raw", { network: networkId, raw: `MODE ${net.nick} +i` });
  }
  if (appOptions.performEnabled === false) return;
  const lines = String(appOptions.performCommands || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    try {
      await handleUserInput(line.startsWith("/") ? line : `/${line}`, networkId);
    } catch (err) {
      pushStatusNotice(networkId, `Perform: ${line}: ${translateBackend(err)}`);
    }
  }
}

function validIrcToken(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\s,:\x00-\x1f\x7f]/.test(value);
}

// Verbs a Mouse-page command may use. Anything else is refused with a status line.
const MOUSE_DBLCLICK_VERBS = new Set(["query", "whois", "join", "part", "channel"]);

// Runs the stored command for a double-click target. $nick, $chan and $network are expanded
// per token after the command is split, so a value can never add tokens; each argument must
// then pass validIrcToken. The existing Ferric nick-list action is retained for unset settings.
async function runMouseDblclick(target, ctx) {
  const spec = MOUSE_DBLCLICK_TARGETS.find((t) => t.id === target);
  if (!spec || !spec.used || !ctx.network) return;
  let template = readMouseDblclick(target);
  try {
    if (target === "nicklist" && localStorage.getItem(MOUSE_DBLCLICK_PREFIX + target) === null) template = "query $nick";
  } catch { }
  if (template.includes("$$")) return;
  const tokens = template.trim().split(/\s+/).filter(Boolean);
  const verb = (tokens[0] || "").replace(/^\//, "").toLowerCase();
  if (!verb) return;
  if (!MOUSE_DBLCLICK_VERBS.has(verb)) {
    const net = state.networks[ctx.network];
    const status = net?.buffers?.status;
    if (status) {
      status.messages.push({
        id: nextLocalId(), local: true,
        sender: "*",
        text: t("msg.cmdUnsupported", { verb: verb.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 40) }),
        spans: [],
        is_notice: true,
        is_action: false,
        is_encrypted: false,
        is_highlight: false,
        timestamp: Date.now(),
      });
      invalidateLog();
      render();
    }
    return;
  }
  const args = tokens.slice(1).map((token) =>
    token.replace(/\$(nick|chan|network)(?![A-Za-z0-9_])/gi, (_, name) => ctx[name.toLowerCase()] || ""));
  if (verb === "channel") {
    const chan = args[0] || ctx.chan;
    if (chan) {
      await openChannelCentralFor(ctx.network, chan);
    } else {
      await openChannelCentralForActive();
    }
    return;
  }
  if (args.length !== 1 || !validIrcToken(args[0])) return;
  if (verb === "query") {
    await openQuery(ctx.network, args[0]);
    return;
  }
  if (!isTauri) return;
  const line = { whois: "WHOIS", join: "JOIN", part: "PART" }[verb] + " " + args[0];
  try {
    await invoke("send_raw", { network: ctx.network, raw: line });
  } catch (e) {
    console.error("send_raw error:", e);
  }
}

function validBanMask(mask) {
  return typeof mask === "string" && mask.length > 0 && mask.length <= 200 && !mask.startsWith(":") && !/[\s,\x00-\x1f\x7f]/.test(mask);
}

// Returns "*!*@host" for a nick in the context channel, or "" (with a chat notice) when the host is unknown.
function banMaskFor(context, nick) {
  const net = state.networks[context.network];
  const buf = net?.buffers?.[(context.channel || "").toLowerCase()];
  const host = buf?.users?.[(nick || "").toLowerCase()]?.host;
  const mask = host ? `*!*@${host}` : "";
  if (validBanMask(mask)) return mask;
  if (buf) {
    buf.messages.push({
      id: nextLocalId(), local: true,
      sender: "*",
      text: t("msg.hostUnknown"),
      spans: [],
      is_notice: true,
      is_action: false,
      is_encrypted: false,
      is_highlight: false,
      timestamp: Date.now(),
    });
    invalidateLog();
    render();
  }
  return "";
}

// A notice we sent shows locally as `-> -target- text`, in the target's window or the status window
//. A CTCP reply shows nothing.
function echoSentNotice(networkId, target, text) {
  if (text.startsWith("\u0001")) return;
  pushStatusNotice(networkId, `-> -${target}- ${text}`, target.replace(/^@/, "").toLowerCase());
}

// Asks GitHub for a newer release. A quiet check says nothing when this build is current.
async function checkForUpdate(interactive) {
  if (!isTauri) {
    if (interactive) window.alert(t("upd.failed"));
    return;
  }
  try {
    const offer = await invoke("check_update");
    if (!offer) {
      if (interactive) window.alert(t("upd.none"));
      return;
    }
    if (window.confirm(t("upd.available", { version: offer.version }))) {
      await invoke("open_external_url", { url: offer.url });
    }
  } catch (err) {
    if (interactive) window.alert(t("upd.failed"));
    else console.warn("update check:", err);
  }
}

// One notice line in the named buffer (lowercased key), or the status buffer when that one is not open.
function pushStatusNotice(networkId, text, bufferName = "status") {
  const buffers = state.networks[networkId]?.buffers;
  const status = buffers?.[bufferName] || buffers?.status;
  if (!status) return;
  status.messages.push({
    id: nextLocalId(), local: true,
    sender: "*",
    text,
    spans: [],
    is_notice: true,
    is_action: false,
    is_encrypted: false,
    is_highlight: false,
    timestamp: Date.now(),
  });
  invalidateLog();
  render();
}

async function runReferencePopupAction(item, context) {
  const ask = (message) => window.prompt(message) || "";
  const getNick = () => context.nick || ask(t("prompt.nick")).trim();
  const getChannel = () => context.channel || ask(t("prompt.channel")).trim();
  const raw = async (line) => {
    if (isTauri && context.network && line.length <= 510 && !/[\r\n\x00]/.test(line)) {
      await invoke("send_raw", { network: context.network, raw: line });
    }
  };
  switch (item.action) {
    case "raw": await raw(item.command); break;
    case "quit": await raw(quitLine()); break;
    case "names": { const value = ask(t("prompt.names")).trim(); if (validIrcToken(value)) await raw(`NAMES ${value}`); break; }
    case "join": { const value = ask(t("prompt.join")).trim(); if (validIrcToken(value)) await raw(`JOIN ${value}`); break; }
    case "part": { const channel = getChannel(); if (validIrcToken(channel)) await raw(`PART ${channel}`); break; }
    case "query": { const nick = getNick(); if (validIrcToken(nick) && context.network) await openQuery(context.network, nick); break; }
    case "favorite": toggleFavorite(context.network, item.name); renderSoon(); break;
    case "channel-modes": { const channel = getChannel(); if (validIrcToken(channel)) await raw(`MODE ${channel}`); break; }
    case "whois": { const nick = getNick(); if (validIrcToken(nick)) await raw(`WHOIS ${nick}`); break; }
    case "reply-msg": {
      if (context.msgid && context.network) {
        const net = state.networks[context.network];
        if (net) {
          setPendingReply({
            network: context.network,
            bufferKey: net.active_buffer,
            msgid: context.msgid,
            sender: context.msgSender || context.nick || "*",
            preview: (context.msgPreview || "").slice(0, 80),
          });
          focusChatInput();
        }
      }
      break;
    }
    case "react-msg": {
      if (context.msgid && context.network) {
        const net = state.networks[context.network];
        const buf = net?.buffers?.[net.active_buffer];
        const anchor = document.querySelector(`.msg-row[data-msgid="${CSS.escape(context.msgid)}"]`) || document.getElementById("emoji-picker-btn");
        if (net && buf && anchor) {
          openEmojiPicker({
            anchor,
            placeholder: t("ws.emojiSearch"),
            onSelect: (emoji) => void sendReaction(net, buf, context.msgid, emoji),
          });
        }
      }
      break;
    }
    case "redact-msg": {
      if (context.msgid && context.network && isTauri) {
        const net = state.networks[context.network];
        const buf = net?.buffers?.[net.active_buffer];
        if (net && buf) {
          await invoke("redact_message", { network: net.id, target: buf.name, msgid: context.msgid, reason: null }).catch(() => {});
        }
      }
      break;
    }
    case "nick": { const value = ask(t("prompt.newNick")).trim(); if (validIrcToken(value)) await raw(`NICK ${value}`); break; }
    case "away-prompt": { const value = ask(t("prompt.away")).replace(/[\r\n\x00]/g, " ").trim(); if (value.length <= 400) await raw(`AWAY :${value}`); break; }
    case "notice": { const to = ask(t("prompt.nick")).trim(); const text = ask(t("prompt.notice")).replace(/[\r\n\x00]/g, " ").trim(); const line = `NOTICE ${to} :${text}`; if (validIrcToken(to) && text) { await raw(line); if (isTauri && context.network && line.length <= 510 && !/[\r\n\x00]/.test(line)) echoSentNotice(context.network, to, text); } break; }
    case "ctcp": { const nick = getNick(); if (validIrcToken(nick)) await raw(`PRIVMSG ${nick} :\x01${item.command}\x01`); break; }
    case "invite-here": { const nick = getNick(); const channel = getChannel(); if (validIrcToken(nick) && validIrcToken(channel)) await raw(`INVITE ${nick} ${channel}`); break; }
    case "invite": { const to = ask(t("prompt.nick")).trim(); const channel = getChannel(); if (validIrcToken(to) && validIrcToken(channel)) await raw(`INVITE ${to} ${channel}`); break; }
    case "kick": { const nick = getNick(); const channel = getChannel(); if (validIrcToken(nick) && validIrcToken(channel)) await raw(`KICK ${channel} ${nick}`); break; }
    case "kick-prompt": { const to = ask(t("prompt.nick")).trim(); const channel = getChannel(); if (validIrcToken(to) && validIrcToken(channel)) await raw(`KICK ${channel} ${to}`); break; }
    case "kick-reason": { const nick = getNick(); const channel = getChannel(); const reason = ask("Reason:").replace(/[\r\n\x00]/g, " ").trim(); if (validIrcToken(nick) && validIrcToken(channel)) await raw(`KICK ${channel} ${nick}${reason ? ` :${reason}` : ""}`); break; }
    case "ban": case "ban-kick": case "ban-kick-reason": {
      const nick = context.nick; const channel = context.channel;
      if (!validIrcToken(nick) || !validIrcToken(channel)) break;
      const mask = banMaskFor(context, nick);
      if (!mask) break;
      let reason = "Banned";
      if (item.action === "ban-kick-reason") {
        const answer = window.prompt("Reason:");
        if (answer === null) break;
        reason = answer.replace(/[\r\n\x00]/g, "").trim().slice(0, 200);
      }
      await raw(`MODE ${channel} +b ${mask}`);
      if (item.action !== "ban") await raw(`KICK ${channel} ${nick}${reason ? ` :${reason}` : ""}`);
      break;
    }
    case "status-mode": {
      if (!/^[+-]$/.test(item.sign || "") || !/^[A-Za-z]$/.test(item.mode || "")) break;
      const channel = context.channel;
      const wanted = context.nicks?.length ? context.nicks : [context.nick];
      const nicks = [];
      const skipped = [];
      for (const nick of wanted) {
        if (!validIrcToken(nick)) skipped.push(nick);
        else if (!nicks.some((seen) => seen.toLowerCase() === nick.toLowerCase())) nicks.push(nick);
      }
      if (!validIrcToken(channel)) {
        pushStatusNotice(context.network, t("cmd.modeNoChannel"));
        break;
      }
      if (skipped.length) {
        const shown = skipped.slice(0, 5).map((nick) => String(nick ?? "").replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 30)).join(", ");
        pushStatusNotice(context.network, t("cmd.modeSkippedNicks", { count: skipped.length, nicks: shown }));
      }
      for (let i = 0; i < nicks.length; i += STATUS_MODES_PER_LINE) {
        const batch = nicks.slice(i, i + STATUS_MODES_PER_LINE);
        await raw(`MODE ${channel} ${item.sign}${item.mode.repeat(batch.length)} ${batch.join(" ")}`);
      }
      break;
    }
    case "fish": { await openFishModal(context.fishTarget || null); break; }
    case "fish-flag": {
      if (item.key) saveAppOptions({ [item.key]: item.value });
      break;
    }
    case "fish-cbc-flag": {
      const target = fishTargetName(context);
      if (context.network && target) {
        const key = `${context.network}/${target.toLowerCase()}`;
        const next = { ...(appOptions.fishDh1080Cbc || {}) };
        if (item.value === false) next[key] = false;
        else delete next[key];
        saveAppOptions({ fishDh1080Cbc: next });
      }
      break;
    }
    case "fish-style": saveAppOptions({ fishMarkStyle: item.value, fishMarkOut: true }); break;
    case "fish-show": await showFishKey(context); break;
    case "fish-set": await setFishKey(context); break;
    case "fish-remove": await removeFishKey(context); break;
    case "fish-same": await copyChannelFishKey(context); break;
    case "fish-prefix": await askFishPrefix(); break;
    case "fish-ip-now": await refreshLocalIp(true); break;
    case "fish-ip-copy": await copyLocalIp(context); break;
    case "fish-ip-show": await showLocalIp(context); break;
    case "fish-open": await openFishModal(null); break;
    case "fish-about": if (context.network) pushStatusNotice(context.network, t("fish.about")); break;
    case "dh1080": { const nick = context.fishTarget; if (isTauri && context.network && validIrcToken(nick)) { try { await invoke("start_dh1080", { network: context.network, nick, cbc: isDh1080CbcEnabled(context.network, nick) }); } catch { pushStatusNotice(context.network, t("cmd.keyxFailed", { nick }), nick.toLowerCase()); } } break; }
    case "close-network": await closeNetwork(context.network); break;
    case "notes": await openNotesModal(); break;
    case "ignore": addIgnoredNick(context.fishTarget); invalidateLog(); render(); break;
    case "unignore": removeIgnoredNick(context.fishTarget); invalidateLog(); render(); break;
    case "slap": { const nick = getNick(); const channel = getChannel(); if (isTauri && context.network && validIrcToken(nick) && validIrcToken(channel)) { await invoke("send_message", { network: context.network, target: channel, text: `\x01ACTION slaps ${nick} around a bit with a large trout\x01` }); await syncFromBackend(); } break; }
  }
}

// The open submenus, outermost first. Each is a separate element, so the popup can scroll without
// clipping them. Submenus open on hover and nest to any depth.
const flyoutStack = [];

function closeFlyoutsFrom(depth) {
  while (flyoutStack.length > depth) flyoutStack.pop().el.remove();
}

function hideReferenceFlyout() {
  closeFlyoutsFrom(0);
}

// Drops the entries that need a PREFIX letter the network does not have, also inside submenus.
function filterPopupItems(list, modes) {
  return list
    .map((item) => (item.children ? { ...item, children: filterPopupItems(item.children, modes) } : item))
    .filter((item) => !item.needsPrefix || modes.includes(item.mode));
}

function isDh1080CbcEnabled(network, target) {
  if (!network || !target) return true;
  const map = appOptions.fishDh1080Cbc;
  return !map || map[`${network}/${String(target).toLowerCase()}`] !== false;
}

function currentFishOpts(context = null) {
  const target = context ? fishTargetName(context) : "";
  return {
    plainPrefix: typeof appOptions.fishPlainPrefix === "string" ? appOptions.fishPlainPrefix : "+p ",
    autoKeyx: appOptions.queryAutoKeyx !== false,
    ipAfterConnect: !!appOptions.fishSetIpOnConnect,
    encryptOutgoing: appOptions.fishEncryptOutgoing !== false,
    decryptIncoming: appOptions.fishDecryptIncoming !== false,
    markIn: Number(appOptions.fishMarkIn) || 0,
    markOut: !!appOptions.fishMarkOut,
    markStyle: Number(appOptions.fishMarkStyle) || 2,
    nickTrack: !!appOptions.fishNickTrack,
    encryptNotice: !!appOptions.fishEncryptNotice,
    encryptAction: !!appOptions.fishEncryptAction,
    encryptTopic: !!appOptions.fishEncryptTopic,
    dh1080Cbc: context ? isDh1080CbcEnabled(context.network, target) : true,
  };
}

function fishMenuTarget(context, kind) {
  if (kind === "nick") return { kind, name: context.nick || "", channel: context.channel || "" };
  if (kind === "query") return { kind, name: context.fishTarget || context.nick || "", channel: "" };
  if (kind === "channel") return { kind, name: context.fishTarget || context.channel || "", channel: context.channel || "" };
  return { kind: "menu", name: context.fishTarget || "", channel: context.channel || "" };
}

function fishTargetName(context) {
  return context.fishTarget || context.nick || context.channel || "";
}

async function showFishKey(context) {
  const target = fishTargetName(context);
  if (!isTauri || !context.network || !target) return;
  let key = "";
  try {
    key = await invoke("get_buffer_fish_key", { network: context.network, target }) || "";
  } catch {
    return;
  }
  if (!key) {
    pushStatusNotice(context.network, t("fish.keyMissing", { name: target }), target.toLowerCase());
    return;
  }
  await askText(t("fish.showKeyFor", { name: target }), { value: key });
}

async function setFishKey(context) {
  const target = fishTargetName(context);
  if (!isTauri || !context.network || !target || target.length > 200 || /[\s\x00-\x1f\x7f]/.test(target)) return;
  if (!target) return;
  const entered = await askText(t("fish.setKeyFor", { name: target }));
  if (entered === null) return;
  const key = formatFishCommandKey(entered);
  if (!key.trim()) return;
  try {
    await invoke("save_fish_key_entry", { network: context.network, target, key });
    invalidateFishModes();
    pushStatusNotice(context.network, t("fish.keySet", { name: target }), target.toLowerCase());
  } catch (error) {
    pushStatusNotice(context.network, t("fishm.importFailed", { error: String(error) }), target.toLowerCase());
  }
}

async function removeFishKey(context) {
  const target = fishTargetName(context);
  if (!isTauri || !context.network || !target) return;
  try {
    await invoke("delete_fish_key_entry", { section: fishSection(context.network, target) });
    invalidateFishModes();
    pushStatusNotice(context.network, t("fish.keyRemoved", { name: target }), target.toLowerCase());
  } catch (error) {
    pushStatusNotice(context.network, t("fishm.importFailed", { error: String(error) }), target.toLowerCase());
  }
}

async function copyChannelFishKey(context) {
  const channel = context.channel || "";
  const nick = context.nick || "";
  if (!isTauri || !context.network || !channel || !validIrcToken(nick)) return;
  let key = "";
  try {
    key = await invoke("get_buffer_fish_key", { network: context.network, target: channel }) || "";
  } catch {
    return;
  }
  if (!key) {
    pushStatusNotice(context.network, t("fish.keyMissing", { name: channel }), channel.toLowerCase());
    return;
  }
  try {
    await invoke("save_fish_key_entry", { network: context.network, target: nick, key });
    invalidateFishModes();
    pushStatusNotice(context.network, t("fish.sameDone", { channel, name: nick }), nick.toLowerCase());
  } catch (error) {
    pushStatusNotice(context.network, t("fishm.importFailed", { error: String(error) }), nick.toLowerCase());
  }
}

async function askFishPrefix() {
  const entered = await askText(t("fish.prefixAsk"), { value: appOptions.fishPlainPrefix ?? "+p " });
  if (entered === null) return;
  saveAppOptions({ fishPlainPrefix: String(entered).replace(/[\r\n\0]/g, "").slice(0, 32) });
}

function ipv4In(text) {
  const match = String(text).match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/);
  if (!match) return "";
  const parts = match[1].split(".").map((part) => Number(part));
  if (parts.some((part) => part > 254) || parts[0] < 1) return "";
  return match[1];
}

let localIpLookupAt = 0;

async function refreshLocalIp(announce) {
  const host = String(appOptions.localLookupWebsite || "icanhazip.com").trim().replace(/^https?:\/\//, "").split("/")[0];
  if (!/^[A-Za-z0-9.-]+$/.test(host)) return "";
  try {
    let body = "";
    if (isTauri && invoke) {
      const proxy = proxyConnectArgs();
      if (proxy.error) throw new Error(proxy.error);
      body = await invoke("lookup_local_ip", { host, ...proxy.args });
    } else {
      const response = await fetch(`https://${host}`, { cache: "no-store" });
      body = await response.text();
    }
    const ip = ipv4In(body);
    if (!ip) throw new Error("no address");
    saveAppOptions({ localIpAddress: ip });
    return ip;
  } catch {
    if (announce) {
      const net = state.networks[state.active_network];
      if (net) pushStatusNotice(net.id, t("fish.ipFailed"));
    }
    return "";
  }
}

async function copyLocalIp(context) {
  const ip = appOptions.localIpAddress || "";
  if (!ip) {
    if (context.network) pushStatusNotice(context.network, t("fish.ipNone"));
    return;
  }
  try {
    await navigator.clipboard.writeText(ip);
  } catch {
    await askText(t("fish.ipIs", { ip }), { value: ip });
  }
}

async function showLocalIp(context) {
  const ip = appOptions.localIpAddress || "";
  if (!ip) {
    if (context.network) pushStatusNotice(context.network, t("fish.ipNone"));
    return;
  }
  await askText(t("fish.ipIs", { ip }), { value: ip });
}

function showReferencePopup(menu, kind, context, x, y) {
  const modes = kind === "nicklist" ? prefixModesFor(context.network) : [];
  const source = kind === "fishbar"
    ? fishMenuItems(t, currentFishOpts(context), fishMenuTarget(context, context.fishKind || "menu"))
    : REFERENCE_POPUPS[kind];
  if (!source) return false;
  // Hide OWNER/PROTECT when the network's PREFIX has no such letter.
  let items = filterPopupItems(source, modes);
  const favorite = ["nicklist", "query", "channel"].includes(kind)
    ? favoriteItem(context.network, kind === "channel" ? context.channel : context.nick) : null;
  if (favorite) items = [favorite, { separator: true }, ...items];
  if (context.msgid && hasCap(state.networks[context.network], "message-tags")) {
    const net = state.networks[context.network];
    const ownLower = String(net?.nick || "").toLowerCase();
    const isOwn = ownLower && String(context.msgSender || "").toLowerCase() === ownLower;
    const myUser = net?.buffers?.[net.active_buffer]?.users?.[ownLower];
    const canRedact = hasCap(net, "draft/message-redaction") && (isOwn || ["~", "&", "@"].includes(myUser?.prefix || ""));
    const msgActions = [
      { labelKey: "ctx.reply", action: "reply-msg" },
      { labelKey: "ctx.react", action: "react-msg" },
    ];
    if (canRedact) msgActions.push({ labelKey: "ctx.redact", action: "redact-msg", danger: true });
    items = [
      ...msgActions,
      { separator: true },
      ...items,
    ];
  }
  // Leaves are numbered as they are drawn, so a click finds its item whichever menu it is in.
  const leaves = [];
  const flyouts = new Map();
  const entryHtml = (item) => {
    if (item.fishMenu) {
      item = { labelKey: "pop.fish", children: fishMenuItems(t, currentFishOpts(context), fishMenuTarget(context, item.fishMenu)) };
    }
    if (item.separator) return '<div class="context-menu-separator"></div>';
    if (item.heading || item.headingKey) return `<div class="context-menu-heading">${escapeHtml(item.headingKey ? t(item.headingKey) : item.heading)}</div>`;
    if (item.children) {
      const id = flyouts.size;
      flyouts.set(id, item.children.map(entryHtml).join(""));
      return `<div class="context-menu-item has-submenu" data-submenu="${id}">${escapeHtml(item.labelKey ? t(item.labelKey) : item.label)}</div>`;
    }
    leaves.push(item);
    return `<div class="context-menu-item${item.disabled ? " is-disabled" : ""}${item.danger ? " danger" : ""}" data-popup-index="${leaves.length - 1}"${item.disabled ? ' aria-disabled="true"' : ""}>${escapeHtml(item.labelKey ? t(item.labelKey) : item.label)}</div>`;
  };
  const header = kind === "fishbar"
    ? (context.fishTarget || t("menu.fishTop"))
    : (context.nick || context.channel || (kind === "network" ? context.network : "") || kind);
  menu.innerHTML = `<div class="context-menu-header">${escapeHtml(header)}</div>${items.map(entryHtml).join("")}`;
  menu.style.display = "block";
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(10, Math.min(x, window.innerWidth - rect.width - 10))}px`;
  menu.style.top = `${Math.max(10, Math.min(y, window.innerHeight - rect.height - 10))}px`;
  bindReferencePopup(menu, leaves, flyouts, context);
  void appendScriptMenuNodes(menu, kind, context, x, y);
  return true;
}

// Makes the entries of a popup run and opens its submenus on hover. `env` describes the entries of
// this kind of popup: the contents of each submenu by id, the attribute that marks a submenu entry,
// and how to bind the entries inside a root element.
function attachPopupEntries(root, depth, env) {
  env.bindLeaves(root);
  root.querySelectorAll(env.selector).forEach((anchor) => {
    anchor.addEventListener("mouseenter", () => openFlyout(anchor, env.idOf(anchor), depth, env));
  });
}

// Opens the flyout of a submenu entry beside it, at `depth`. Flyouts that were open at that depth
// or deeper close first.
function openFlyout(anchor, id, depth, env) {
  if (flyoutStack[depth]?.anchor === anchor) return;
  closeFlyoutsFrom(depth);
  const flyout = document.createElement("div");
  flyout.className = "context-menu reference-flyout";
  flyout.innerHTML = env.flyouts.get(id) || "";
  document.body.appendChild(flyout);
  flyoutStack.push({ el: flyout, anchor });
  attachPopupEntries(flyout, depth + 1, env);
  const r = anchor.getBoundingClientRect();
  const fr = flyout.getBoundingClientRect();
  // Beside the popup: to the right when it fits, otherwise to the left.
  const fitsRight = r.right + fr.width + 4 <= window.innerWidth - 10;
  const left = fitsRight ? r.right - 2 : r.left - fr.width + 2;
  flyout.style.left = `${Math.max(10, left)}px`;
  flyout.style.top = `${Math.max(10, Math.min(r.top - 3, window.innerHeight - fr.height - 10))}px`;
  // Leaving an entry or its flyout closes the flyouts, unless the pointer is in one of them.
  const maybeClose = () => setTimeout(() => {
    const menu = document.getElementById("context-menu");
    const hovered = [menu, ...flyoutStack.map((f) => f.el)].some((el) => el?.matches(":hover"));
    if (!hovered) closeFlyoutsFrom(0);
  }, 150);
  anchor.addEventListener("mouseleave", maybeClose);
  flyout.addEventListener("mouseleave", maybeClose);
}

// Clicks of a reference popup's entries run them. Its submenus use the same flyouts.
function bindReferencePopup(root, leaves, flyouts, context) {
  const bindLeaves = (el) => el.querySelectorAll("[data-popup-index]").forEach((leaf) => {
    leaf.addEventListener("click", async () => {
      const item = leaves[Number(leaf.dataset.popupIndex)];
      hideContextMenu();
      if (!item.disabled) await runReferencePopupAction(item, context);
    });
  });
  attachPopupEntries(root, 0, { flyouts, selector: "[data-submenu]", idOf: (a) => Number(a.dataset.submenu), bindLeaves });
}

let popupSerial = 0;

/**
 * Adds the entries of the loaded scripts below the reference entries of a popup, once the backend
 * has listed them. Nothing is added when the popup closed or was reopened in the meantime.
 */
async function appendScriptMenuNodes(menu, kind, context, x, y) {
  if (!isTauri) return;
  const serial = ++popupSerial;
  menu.dataset.popupSerial = String(serial);
  const nicks = context.nicks || [];
  const nodes = await fetchScriptMenuNodes(invoke, kind, {
    network: context.network,
    nick: context.nick || "",
    nicks,
    channel: context.channel || "",
    onError: (error) => pushStatusNotice(context.network, t("cmd.scriptMenu", { error: translateBackend(error) })),
  });
  if (!nodes.length || menu.style.display !== "block" || menu.dataset.popupSerial !== String(serial)) return;
  const { html, commands, flyouts } = renderScriptMenuNodes(nodes);
  menu.insertAdjacentHTML("beforeend", `<div class="context-menu-separator"></div>${html}`);
  const scriptOptions = {
    onClose: hideContextMenu,
    run: async (node) => {
      const buffer = state.networks[context.network]?.active_buffer || "status";
      try {
        await runScriptMenuNode(invoke, node, {
          network: context.network,
          buffer,
          nick: context.nick || "",
          nicks,
          channel: context.channel || "",
        });
      } catch (error) {
        pushStatusNotice(context.network, t("cmd.scriptError", { error }), buffer);
      }
      syncFromBackend();
    },
  };
  // Submenus open a flyout beside them on hover, as in the reference popups.
  attachPopupEntries(menu, 0, {
    flyouts,
    selector: "[data-script-submenu]",
    idOf: (a) => Number(a.dataset.scriptSubmenu),
    bindLeaves: (el) => bindScriptMenuItems(el, commands, scriptOptions),
  });
  // The popup is taller now: keep it on screen.
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(10, Math.min(x, window.innerWidth - rect.width - 10))}px`;
  menu.style.top = `${Math.max(10, Math.min(y, window.innerHeight - rect.height - 10))}px`;
}

function handleContextMenu(e) {
  const menu = document.getElementById("context-menu");
  if (!menu) return;

  const net = state.networks[state.active_network];
  const activeBuf = net ? net.buffers[net.active_buffer] : null;

  const netHeader = e.target.closest(".network-header");
  if (netHeader && state.networks[netHeader.dataset.net]) {
    showReferencePopup(menu, "network", { network: netHeader.dataset.net }, e.clientX, e.clientY);
    return;
  }

  // The reference popup is for the window itself. A click on a nick in the chat, or a click that
  // ends a text selection, uses the menu below, which has the nick actions and Copy Selected Text.
  const hasSelection = Boolean(window.getSelection()?.toString());
  // With a text selection, only a click on a nick list entry or the menu bar still gets its popup.
  if (!e.target.closest(".channel-item, [data-fav]") && !e.target.closest(".msg-sender") && (!hasSelection || e.target.closest(".nick-item, .app-menu-bar"))) {
    const nickItem = e.target.closest(".nick-item");
    const senderItem = e.target.closest(".msg-sender");
    const nick = nickItem ? nickItem.dataset.nick : senderItem ? senderItem.dataset.nick : "";
    const targetNetwork = nickItem?.dataset.net || state.active_network;
    const targetNet = state.networks[targetNetwork];
    const targetBuf = targetNet ? targetNet.buffers[targetNet.active_buffer] : null;
    const kind = e.target.closest(".app-menu-bar") ? "menubar" : nickItem ? "nicklist" : !targetBuf || targetBuf.name.toLowerCase() === "status" ? "status" : targetBuf.is_channel ? "channel" : "query";
    // Right-click on an unselected nick selects only it; on a selected nick the selection stays.
    if (nickItem && nickItem.dataset.nick && !nickSelection.nicks.has(nickItem.dataset.nick.toLowerCase())) {
      selectOnlyNick(nickItem.dataset.nick.toLowerCase());
    }
    const nicks = kind === "nicklist"
      ? nickItemEls().filter((el) => el.classList.contains("is-selected")).map((el) => el.dataset.nick)
      : [];
    const msgRow = e.target.closest(".msg-row[data-msgid]");
    const targetNetForRow = state.networks[targetNetwork];
    const targetBufForRow = targetNetForRow ? targetNetForRow.buffers[targetNetForRow.active_buffer] : null;
    const rowMsg = msgRow?.dataset.msgid
      ? (targetBufForRow?.messages || []).find((m) => m.msgid === msgRow.dataset.msgid)
      : null;
    if (showReferencePopup(menu, kind, {
      network: targetNetwork,
      channel: targetBuf?.is_channel ? targetBuf.name : "",
      // In a query window the partner is the nick, also on a click on the empty chat.
      nick: nick || (kind === "query" ? targetBuf?.name || "" : ""),
      nicks,
      fishTarget: kind === "nicklist" ? nick : kind === "status" || kind === "menubar" ? "" : targetBuf?.name || "",
      msgid: msgRow?.dataset.msgid || "",
      msgSender: rowMsg?.sender || "",
      msgPreview: rowMsg?.text || "",
    }, e.clientX, e.clientY)) return;
  }

  let itemsHtml = "";

  // 1. Channel or Query item in sidebar
  const chanItem = e.target.closest(".channel-item, [data-fav]");
  if (chanItem) {
    const netId = chanItem.dataset.net;
    const bufName = chanItem.dataset.buf;
    const isChan = bufName.startsWith("#");
    // A favourite can stand for a window that is not open.
    const openBuf = state.networks[netId]?.buffers?.[bufName.toLowerCase()];
    const isOpen = Boolean(openBuf && !openBuf.left);

    itemsHtml = `
      <div class="context-menu-header">${escapeHtml(bufName)}</div>
      ${favoriteItemHtml(netId, bufName)}
      ${isChannelName(bufName) && isFavorite(netId, bufName) && activeUiStyle === "modern-fluent" ? `
      <div class="context-menu-item" data-action="favorite-icon" data-net="${escapeHtml(netId)}" data-target="${escapeHtml(bufName)}">${escapeHtml(t("fav.icon"))}</div>` : ""}
      <div class="context-menu-item" data-action="fish" data-net="${escapeHtml(netId)}" data-target="${escapeHtml(bufName)}">
        <span>FiSH</span> <span>${t("ctx.fishKey")}</span>
      </div>
      <div class="context-menu-item" data-action="copy" data-text="${escapeHtml(bufName)}">
        ${t("ctx.copyName")}
      </div>
      ${isOpen ? `<div class="context-menu-item" data-action="clear" data-net="${escapeHtml(netId)}" data-buf="${escapeHtml(bufName)}">
        ${t("ctx.clearBuffer")}
      </div>
      <div class="context-menu-separator"></div>
      <div class="context-menu-item danger" data-action="close" data-net="${escapeHtml(netId)}" data-buf="${escapeHtml(bufName)}">
        ${isChan ? t("ctx.partChannel") : t("ctx.closeQuery")}
      </div>` : ""}
    `;
  } else {
    // 2. Nick in nicklist or sender in chat message
    const nickItem = e.target.closest(".nick-item");
    const senderItem = e.target.closest(".msg-sender");
    const targetNick = nickItem ? nickItem.dataset.nick : (senderItem ? senderItem.dataset.nick : null);

    if (targetNick && targetNick !== "*" && targetNick !== "None") {
      const isChannel = activeBuf && activeBuf.is_channel;
      itemsHtml = `
        <div class="context-menu-header">${escapeHtml(targetNick)}</div>
        ${favoriteItemHtml(state.active_network, targetNick)}
        <div class="context-menu-item" data-action="query" data-nick="${escapeHtml(targetNick)}">
          ${t("ctx.queryPrivate")}
        </div>
        <div class="context-menu-item" data-action="fish" data-target="${escapeHtml(targetNick)}">
          <span>FiSH</span> <span>${escapeHtml(t("ctx.fishKeyFor", { nick: targetNick }))}</span>
        </div>
        <div class="context-menu-item" data-action="whois" data-nick="${escapeHtml(targetNick)}">
          ${escapeHtml(t("ctx.whoisNick", { nick: targetNick }))}
        </div>
        <div class="context-menu-item" data-action="copy" data-text="${escapeHtml(targetNick)}">
          ${t("ctx.copyNick")}
        </div>
        ${isChannel ? `
          <div class="context-menu-separator"></div>
          <div class="context-menu-item" data-action="op" data-nick="${escapeHtml(targetNick)}">
            ${t("ctx.giveOp")}
          </div>
          <div class="context-menu-item" data-action="voice" data-nick="${escapeHtml(targetNick)}">
            ${t("ctx.giveVoice")}
          </div>
          <div class="context-menu-item" data-action="kick" data-nick="${escapeHtml(targetNick)}">
            ${t("ctx.kickFromChannel")}
          </div>
          <div class="context-menu-item" data-action="slap" data-nick="${escapeHtml(targetNick)}">
            ${t("ctx.slap")}
          </div>
        ` : ''}
      `;
    } else {
      // 3. General chat log or window background
      const selectedText = window.getSelection() ? window.getSelection().toString() : "";
      const bufName = activeBuf ? activeBuf.name : null;

      itemsHtml = `
        <div class="context-menu-header">${escapeHtml(bufName || 'Ferric')}</div>
        ${selectedText ? `
          <div class="context-menu-item" data-action="copy" data-text="${escapeHtml(selectedText)}">
            ${t("ctx.copySelected")}
          </div>
          <div class="context-menu-separator"></div>
        ` : ''}
        ${bufName && bufName.toLowerCase() !== 'status' ? `
          <div class="context-menu-item" data-action="fish" data-target="${escapeHtml(bufName)}">
            <span>FiSH</span> <span>${escapeHtml(t("ctx.fishKeyBuf", { name: bufName }))}</span>
          </div>
        ` : `
          <div class="context-menu-item" data-action="fish" data-target="">
            <span>FiSH</span> <span>${t("ctx.fishManager")}</span>
          </div>
        `}
        <div class="context-menu-item" data-action="clear-active">
          ${t("ctx.clearWindow")}
        </div>
        <div class="context-menu-separator"></div>
        <div class="context-menu-item" data-action="connect-all">
          <span>${t("ctx.connect")}</span> <span>${t("ctx.connectAll")}</span>
        </div>
      `;
    }
  }

  menu.innerHTML = itemsHtml;
  menu.style.display = "block";

  // Position within viewport boundaries
  const rect = menu.getBoundingClientRect();
  let x = e.clientX;
  let y = e.clientY;

  if (x + rect.width > window.innerWidth) {
    x = window.innerWidth - rect.width - 10;
  }
  if (y + rect.height > window.innerHeight) {
    y = window.innerHeight - rect.height - 10;
  }

  menu.style.left = `${Math.max(10, x)}px`;
  menu.style.top = `${Math.max(10, y)}px`;

  // Attach click handlers to context menu items
  menu.querySelectorAll(".context-menu-item").forEach(item => {
    item.addEventListener("click", async () => {
      const action = item.dataset.action;
      hideContextMenu();

      switch (action) {
        case "fish": {
          const tgt = item.dataset.target;
          openFishModal(tgt || null);
          break;
        }
        case "favorite": {
          toggleFavorite(item.dataset.net, item.dataset.target);
          renderSoon();
          break;
        }
        case "favorite-icon": {
          chooseFavoriteIcon(item.dataset.net, item.dataset.target, renderSoon);
          break;
        }
        case "query": {
          const nick = item.dataset.nick;
          if (nick && net) {
            openQuery(net.id, nick);
          }
          break;
        }
        case "whois": {
          const nick = item.dataset.nick;
          if (nick && isTauri && net && /^[^\s,:\x00-\x1f\x7f]+$/.test(nick)) {
            await invoke("send_raw", { network: net.id, raw: `WHOIS ${nick}` });
          }
          break;
        }
        case "copy": {
          const text = item.dataset.text;
          if (text) {
            await navigator.clipboard.writeText(text);
          }
          break;
        }
        case "close": {
          const netId = item.dataset.net;
          const buf = item.dataset.buf;
          if (netId && buf) {
            if (buf.startsWith("#") && isTauri) {
              await invoke("send_raw", { network: netId, raw: `PART ${buf}` });
            }
            closeBuffer(netId, buf);
          }
          break;
        }
        case "clear": {
          await clearBufferLines(item.dataset.net, item.dataset.buf.toLowerCase());
          break;
        }
        case "clear-active": {
          if (net && activeBuf) await clearBufferLines(net.id, net.active_buffer);
          break;
        }
        case "op": {
          const nick = item.dataset.nick;
          if (nick && activeBuf && isTauri && net && /^[^\s,:\x00-\x1f\x7f]+$/.test(nick) && /^[^\s,\x00-\x1f\x7f]+$/.test(activeBuf.name)) {
            await invoke("send_raw", { network: net.id, raw: `MODE ${activeBuf.name} +o ${nick}` });
          }
          break;
        }
        case "voice": {
          const nick = item.dataset.nick;
          if (nick && activeBuf && isTauri && net && /^[^\s,:\x00-\x1f\x7f]+$/.test(nick) && /^[^\s,\x00-\x1f\x7f]+$/.test(activeBuf.name)) {
            await invoke("send_raw", { network: net.id, raw: `MODE ${activeBuf.name} +v ${nick}` });
          }
          break;
        }
        case "kick": {
          const nick = item.dataset.nick;
          if (nick && activeBuf && isTauri && net && /^[^\s,:\x00-\x1f\x7f]+$/.test(nick) && /^[^\s,\x00-\x1f\x7f]+$/.test(activeBuf.name)) {
            await invoke("send_raw", { network: net.id, raw: `KICK ${activeBuf.name} ${nick} :Requested` });
          }
          break;
        }
        case "slap": {
          const nick = item.dataset.nick;
          if (nick && activeBuf && isTauri && net) {
            await invoke("send_message", {
              network: net.id,
              target: activeBuf.name,
              text: `\x01ACTION slaps ${nick} around a bit with a large trout\x01`
            });
            await syncFromBackend();
          }
          break;
        }
        case "connect-all": {
          if (isTauri) {
            try {
              await loadConnectdWithProxy();
              await syncFromBackend();
            } catch (e) {
              pushStatusNotice(state.active_network, translateBackend(e));
            }
          }
          break;
        }
      }
    });
  });
}

async function openFishModal(initialTarget = null) {
  dismissSlotDialogs();
  state.showFishModal = true;
  state.showConnectModal = false;
  state.showOptionsModal = false;
  state.showNotesModal = false;

  const net = state.networks[state.active_network];
  const activeBuf = net ? net.buffers[net.active_buffer] : null;

  state.quickNetwork = "";
  if (initialTarget) {
    state.quickTarget = initialTarget;
  } else if (activeBuf && activeBuf.name.toLowerCase() !== "status") {
    state.quickTarget = activeBuf.name;
  } else {
    state.quickTarget = "";
  }

  if (isTauri) {
    try {
      if (await unlockServers(invoke)) {
        const keys = await invoke("get_fish_keys", {});
        if (!state.showFishModal) return;
        state.fishKeysList = keys;
      }
    } catch (e) {
      console.error("Failed to load fish keys:", e);
    }
  }

  if (state.quickTarget) {
    const targetLower = state.quickTarget.toLowerCase();
    // Prefer the entry stored under the active network, so a channel kept under two networks shows its own mode.
    const networkSectionLower = `${state.active_network}:${targetLower}`.toLowerCase();
    const serverSection = net?.server_network && (net.server_network + ":" + targetLower).toLowerCase();
    const existing = state.fishKeysList.find(e =>
      e.section.toLowerCase() === networkSectionLower
    ) || state.fishKeysList.find(e =>
      e.section.toLowerCase() === serverSection
    ) || state.fishKeysList.find(e =>
      e.section.toLowerCase() === targetLower
    );
    const loadedKey = existing?.key || "";
    const parsedKey = parseFishKey(loadedKey);
    // Keep a typed "cbc:" in the field so the mode dropdown follows the key, not the other way around.
    state.quickKey = loadedKey;
    state.quickFishMode = loadedKey ? parsedKey.mode : "ecb";
  } else {
    state.quickKey = "";
    state.quickFishMode = "ecb";
  }

  renderModal();
}

async function refreshFishDialog() {
  invalidateFishModes();
  await checkActiveBufferFish(true);
  if (!state.showFishModal) return;
  const keys = await invoke("get_fish_keys", {});
  if (state.showFishModal) state.fishKeysList = keys;
}

function clearFishDialog() {
  state.showFishModal = false;
  state.fishKeysList = [];
  state.quickKey = "";
}

function closeFishModal() {
  clearFishDialog();
  renderModal();
}

// Tools > Server manager: takes the modal slot like the other dialogs.
function openServerManagerDialog() {
  closeSideDialogs();
  dismissSlotDialogs();
  openServerManager();
}

// Colors and the address book take the same modal slot, and renderModal draws one of them first. A
// dialog opened from elsewhere closes them, so their open flag cannot hide the new dialog.
function dismissSlotDialogs() {
  if (isServerManagerOpen()) closeServerManager();
  if (isZncControlOpen()) closeZncControl();
  if (isColorsModalOpen()) closeColorsModal();
  if (isAddressBookModalOpen()) closeAddressBookModal();
  if (isScriptDialogOpen()) closeOpenScriptDialog(true);
  closeChannelCentral();
}

// Opening Colors or the address book closes the other dialogs too: no open flag is left behind to hide
// the next dialog, and the other slot dialog is closed with its own cancel rules.
function closeSideDialogs() {
  if (isServerManagerOpen()) closeServerManager();
  if (isZncControlOpen()) closeZncControl();
  closeChannelCentral();
  state.showConnectModal = false;
  clearFishDialog();
  state.showOptionsModal = false;
  state.showNotesModal = false;
}

function openColorsModal() {
  closeSideDialogs();
  if (isAddressBookModalOpen()) closeAddressBookModal();
  if (isScriptDialogOpen()) closeOpenScriptDialog(true);
  openColorsDialog();
}

// Runs `/play <args>` in the active window. For -b the clipboard text is handed to the app first.
async function runPlayCommand(args) {
  const net = state.networks[state.active_network];
  if (!net || !isTauri) return;
  if (wantsClipboard(args)) {
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      text = "";
    }
    if (!text) {
      pushStatusNotice(net.id, t("play.noClipboard"), net.active_buffer);
      return;
    }
    await invoke("play_set_clipboard", { text });
  }
  const result = await invoke("run_script_alias", { name: "play", args, network: net.id, buffer: net.active_buffer });
  if (result) await syncFromBackend();
}

// Play Central: /play without parameters and /playctrl.
function openPlayCentralWindow() {
  openPlayCentral({
    invoke: (name, payload) => (isTauri ? invoke(name, payload) : Promise.resolve(undefined)),
    runPlay: (args) => runPlayCommand(args),
    targets: () => {
      const net = state.networks[state.active_network];
      return net ? Object.values(net.buffers).map((b) => b.name).filter((n) => n.toLowerCase() !== "status") : [];
    },
  });
}

function openAddressBookModal(tab, nick) {
  closeSideDialogs();
  if (isColorsModalOpen()) closeColorsModal();
  if (isScriptDialogOpen()) closeOpenScriptDialog(true);
  openAddressBookDialog(tab, nick);
}

function renderModal() {
  if (isServerManagerOpen()) {
    renderServerManager();
  } else if (isZncControlOpen()) {
    renderZncControl();
  } else if (isAddressBookModalOpen()) {
    renderAddressBookModal();
  } else if (isColorsModalOpen()) {
    renderColorsModal();
  } else if (state.showFishModal) {
    renderFishModal();
  } else if (state.showConnectModal) {
    renderConnectModal();
  } else if (state.showOptionsModal) {
    renderOptionsModal();
  } else if (state.showNotesModal) {
    renderNotesModal();
  } else {
    const container = document.getElementById("modal-container");
    if (container) container.innerHTML = "";
  }
}

// Logging, identd and proxy settings. All off by default; each lives in one JSON object in
// localStorage. The proxy password is never stored: it stays in a variable until the app closes.
const LOGGING_KEY = "ferric-logging";
const IDENTD_KEY = "ferric-identd";
const PROXY_KEY = "ferric-proxy";
const OPTIONS_STORAGE_KEY = "ferric-options";
const IDENTD_DEFAULT_PORT = "113";

const DEFAULT_APP_OPTIONS = {
  // Connect > Options
  connectOnStartup: true,
  reconnectOnDisconnect: true,
  showConnectOnStartup: false,
  moveToTopOnConnect: false,
  checkConnectionTimeout: true,
  preserveNicknames: false,
  useInvisibleMode: false,
  connectDebug: true,
  defaultPort: "6667",
  performEnabled: true,
  performCommands: "",
  retryCount: "10",
  retryDelay: "30",
  sslRejectInvalid: false,
  sslAllowSelfSigned: true,
  pythonEnabled: true,
  pythonPath: "",

  // Connect > Identd
  identdEnabled: false,
  identdUserId: "IDENT1",
  identdSystem: "UNIX",
  identdPort: "113",
  identdShowRequests: true,
  identdOnlyWhenConnecting: true,
  identdUseEmailId: false,

  // Connect > Proxy
  proxyConnection: "None",
  proxyProtocol: "Socks4",
  proxyHostname: "",
  proxyUserId: "",
  proxyPassword: "",
  proxyPort: "1080",
  proxyExceptionMasks: "",

  // Connect > Local
  localOnConnectGetHost: true,
  localOnConnectGetIp: true,
  localLookupMethod: "server",
  localLookupWebsite: "icanhazip.com",
  localHostName: "",
  localIpAddress: "",

  // IRC
  prefixOwnMessages: true,
  prefixShowModes: true,
  queryWhoisOnOpen: false,
  queryAutoKeyx: true,
  queryFocusOnOpen: true,
  fishPlainPrefix: "+p ",
  fishEncryptOutgoing: true,
  fishDecryptIncoming: true,
  fishEncryptNotice: false,
  fishEncryptAction: false,
  fishEncryptTopic: false,
  fishMarkIn: 0,
  fishMarkOut: false,
  fishMarkStyle: 2,
  fishNickTrack: false,
  fishSetIpOnConnect: false,
  channelAutoJoinOnInvite: false,
  channelRejoinWhenKicked: false,
  channelRejoinOnConnect: false,
  channelKeepOpenOnKickQuit: true,
  channelKeepOpenOnPart: false,
  showActiveAway: false,
  showActiveNotice: false,
  showActiveCtcp: false,
  showActiveQuery: false,
  showActiveInvite: false,
  showActiveWhois: false,

  // IRC > Options
  showShortJoinsParts: true,
  showUserAddresses: true,
  showNicknamesOnJoin: false,
  flashChannel: false,
  flashQuery: false,
  flashChat: false,
  skipMotdOnConnect: false,
  hidePingPong: true,
  cancelAwayOnActivity: false,
  sendTypingNotifications: true,
  hideAwayReminders: false,
  eventsSound: false,
  eventsFlash: false,

  // IRC > Messages
  timestampEvents: true,
  timestampFormat: "[HH:nn:ss:ms]",
  scrollbackLines: 2000,
  stripColor: false,
  stripOther: false,
  stripIfMoreThan: false,
  stripThreshold: "50",
  ctcpFingerReply: "*rrrrrrrrr*",
  quitMessage: "Leaving",
  splitLongMessages: true,
  utf8EncodeDecode: true,

  // IRC > Catcher
  catchUrls: true,
  catchEmails: false,
  chatLinkSupport: true,
  chatLinkConfirmRequests: true,
  unmarkedPlaceTop: true,
  unmarkedDeleteOnExit: true,
  onSendDescription: false,
  warnOpenUrl: false,

  // IRC > Logging
  logEnabled: false,
  logChannel: true,
  logQuery: true,
  logStatus: true,
  reloadLogChannel: false,
  reloadLogQuery: true,
  reloadLines: "100",
  logLockFiles: true,
  logStripCodes: true,
  logLineColors: false,
  logTrim: true,
  logTrimSize: "10000",
  logTimestamp: true,
  logTimestampFormat: "[dd.mm.yy|HH:nn:ss]",
  logDateFilenames: true,
  logDatePeriod: "By Month",
  logDateExceptStatus: true,
  logIncludeNetwork: true,
  logMakeFolder: true,
  logFolder: "logs\\",

  // IRC > Flood
  floodEnable: false,
  floodShowStatusActive: false,
  floodTriggerBytes: "300",
  floodBufferSize: "30",
  floodLinesPerUser: "10",
  floodIgnoreSeconds: "0",
  floodLimitCtcp: false,
  floodLimitWhois: false,
  floodLimitQuery: false,
  floodQueueOp: false,
  floodQueueOwn: false,

  // Display > General
  minimizeToTray: false,
  optimizeRemoteGui: false,

  // Display > RSS Feeds
  rssEnabled: true,
  rssUrls: "https://wid.cert-bund.de/content/public/securityAdvisory/rss\nhttps://www.heise.de/security/Alerts/feed.xml",
  rssCount: "3",
  rssMode: "fixed",
  rssInterval: "15",
};

function readJsonSetting(key) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "null");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch { }
  return {};
}

function writeJsonSetting(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { }
}

// The proxy password is kept for the session only, so it never goes to storage.
function withoutSecrets(opts) {
  const { proxyPassword: _secret, ...rest } = opts;
  return rest;
}

const textSetting = (value, max, fallback = "") => (typeof value === "string" ? value.slice(0, max) : fallback);

// The Options > IRC switches whose defaults changed to today's behaviour in version 3. A value saved
// before version 3 is reset to the default once (see readAppOptions).
const IRC_SWITCHES_RESET_IN_V3 = [
  "queryWhoisOnOpen",
  "channelAutoJoinOnInvite",
  "channelKeepOpenOnKickQuit",
  "showActiveNotice",
  "showActiveCtcp",
  "showActiveInvite",
];

// Options > IRC switches taken off the Options page: nothing in Ferric reads them. A saved file that
// still holds them loads without them, and the next save does not write them back.
const IRC_SWITCHES_REMOVED = ["queryMinimize", "querySingleWindow", "queryNotifyNicks", "queryCopyMessages"];

function readAppOptions() {
  const saved = readJsonSetting(OPTIONS_STORAGE_KEY);
  const opts = { ...DEFAULT_APP_OPTIONS, ...saved };
  // Before version 2 "Connect on startup" was saved but never applied, so an old saved value was no
  // choice: the default applies once. From then on the saved value counts.
  if ((saved?.optionsVersion ?? 1) < 2) opts.connectOnStartup = DEFAULT_APP_OPTIONS.connectOnStartup;
  // Before version 3 these Options > IRC switches were saved but read nowhere, so a stored value was
  // no choice: the new defaults apply once. From then on the saved value counts.
  if ((saved?.optionsVersion ?? 1) < 3) {
    for (const key of IRC_SWITCHES_RESET_IN_V3) opts[key] = DEFAULT_APP_OPTIONS[key];
  }
  for (const key of IRC_SWITCHES_REMOVED) delete opts[key];
  opts.optionsVersion = 3;
  // The old default without milliseconds moves to the new one.
  if (opts.timestampFormat === "[HH:nn:ss]") opts.timestampFormat = DEFAULT_APP_OPTIONS.timestampFormat;
  if (!opts.rssUrls || opts.rssUrls.includes("tagesschau.de") || opts.rssUrls.includes("nytimes.com")) {
    opts.rssUrls = DEFAULT_APP_OPTIONS.rssUrls;
  }
  // A password saved by an older build is removed from storage and not loaded.
  if (saved && typeof saved === "object" && "proxyPassword" in saved) {
    writeJsonSetting(OPTIONS_STORAGE_KEY, withoutSecrets(opts));
  }
  opts.proxyPassword = "";
  return opts;
}

let appOptions = readAppOptions();
let pendingOptions = { ...appOptions };
let optionsSubdialog = null;

const loggingSettings = {
  enabled: appOptions.logEnabled,
  channel: appOptions.logChannel,
  query: appOptions.logQuery,
  status: appOptions.logStatus,
};

const identdSettings = {
  enabled: appOptions.identdEnabled,
  port: textSetting(appOptions.identdPort, 5, IDENTD_DEFAULT_PORT),
  username: textSetting(appOptions.identdUserId, 32),
};

// The backend kind for the Protocol option. Socks4 means SOCKS4a, which sends host names to the proxy.
function proxyKindOf(protocol) {
  if (protocol === "Proxy") return "http";
  if (protocol === "Socks4") return "socks4";
  return "socks5";
}

const proxySettings = {
  enabled: appOptions.proxyConnection !== "None",
  kind: proxyKindOf(appOptions.proxyProtocol),
  host: textSetting(appOptions.proxyHostname, 255),
  port: textSetting(appOptions.proxyPort, 5),
  username: textSetting(appOptions.proxyUserId, 255),
};

// Pictures and previews are fetched without the IRC proxy, so with a proxy set up they stay off.
const canFetchDirectly = () => isTauri && !proxySettings.enabled;

let proxyPassword = appOptions.proxyPassword || "";
let identdError = "";

function syncSettingsFromAppOptions() {
  identdSettings.enabled = !!appOptions.identdEnabled;
  identdSettings.port = appOptions.identdPort || IDENTD_DEFAULT_PORT;
  identdSettings.username = appOptions.identdUserId || "";

  proxySettings.enabled = appOptions.proxyConnection !== "None";
  proxySettings.kind = proxyKindOf(appOptions.proxyProtocol);
  proxySettings.host = appOptions.proxyHostname || "";
  proxySettings.port = appOptions.proxyPort || "1080";
  proxySettings.username = appOptions.proxyUserId || "";
  proxyPassword = appOptions.proxyPassword || "";

  loggingSettings.enabled = !!appOptions.logEnabled;
  loggingSettings.channel = !!appOptions.logChannel;
  loggingSettings.query = !!appOptions.logQuery;
  loggingSettings.status = !!appOptions.logStatus;
}
syncSettingsFromAppOptions();
applyRemoteGuiPreference(document.documentElement, resolveRemoteGuiFlag(appOptions));

function saveAppOptions(opts) {
  appOptions = { ...appOptions, ...opts };
  if (!appOptions.sendTypingNotifications) resetTyping();
  writeJsonSetting(OPTIONS_STORAGE_KEY, withoutSecrets(appOptions));
  syncSettingsFromAppOptions();
  applyRemoteGuiPreference(document.documentElement, resolveRemoteGuiFlag(appOptions));
  writeJsonSetting(IDENTD_KEY, identdSettings);
  writeJsonSetting(PROXY_KEY, proxySettings);
  writeJsonSetting(LOGGING_KEY, loggingSettings);
  void applyIdentd();
  void applyLogging();
  void applyConnectDebug();
  void applySelfSignedSetting();
  void applyConnectPrefs();
  void applyPythonSettings();
  void applyQueryAutoKeyxSetting();
  void applyQueryFocusOnOpenSetting();
  void applyIrcPrefs();
  void applyFishPrefs();
  void applyMinimizeToTraySetting();
  clearRowCaches();
  render();
  if (typeof rssManager !== "undefined") {
    rssManager.render();
    rssManager.startSchedule();
    rssManager.fetchAll();
  }
}

// The Options setting "Allow self-signed certificates" reaches the backend, which applies it to every
// connect. Until this runs the backend uses its own default (on), which matches the Options default.
async function applySelfSignedSetting() {
  if (!isTauri) return;
  try {
    // "Reject invalid certificates" refuses self-signed ones, whatever the self-signed option says.
    await invoke("set_allow_self_signed", { value: appOptions.sslAllowSelfSigned !== false && !appOptions.sslRejectInvalid });
  } catch (err) {
    console.warn("set_allow_self_signed failed:", err);
  }
}

// Options > Connect > Retry and Options > IRC "Skip MOTD": the backend applies them to every
// (re)connect from now on. The backend keeps the range (1-999 tries, 1-3600 seconds).
async function applyConnectPrefs() {
  if (!isTauri) return;
  const whole = (value, fallback) => {
    const n = Number.parseInt(value, 10);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  try {
    await invoke("set_reconnect_prefs", {
      enabled: appOptions.reconnectOnDisconnect !== false,
      attempts: whole(appOptions.retryCount, 10),
      delaySecs: whole(appOptions.retryDelay, 30),
    });
    await invoke("set_skip_motd", { value: !!appOptions.skipMotdOnConnect });
  } catch (err) {
    console.warn("connect prefs failed:", err);
  }
}

async function applyFishPrefs() {
  if (!isTauri) return;
  try {
    await invoke("set_fish_prefs", {
      prefs: {
        processOutgoing: appOptions.fishEncryptOutgoing !== false,
        processIncoming: appOptions.fishDecryptIncoming !== false,
        encryptNotice: !!appOptions.fishEncryptNotice,
        encryptAction: !!appOptions.fishEncryptAction,
        encryptTopic: !!appOptions.fishEncryptTopic,
        plainPrefix: String(appOptions.fishPlainPrefix ?? "+p ").slice(0, 32),
        markIncoming: Number(appOptions.fishMarkIn) || 0,
        nickTrack: !!appOptions.fishNickTrack,
      },
    });
  } catch (err) {
    console.warn("set_fish_prefs failed:", err);
  }
}

// Options > IRC switches the backend acts on: invite join, rejoins, keep-open, show in active.
async function applyIrcPrefs() {
  if (!isTauri) return;
  try {
    await invoke("set_irc_prefs", {
      prefs: {
        autoJoinOnInvite: appOptions.channelAutoJoinOnInvite !== false,
        rejoinWhenKicked: !!appOptions.channelRejoinWhenKicked,
        rejoinOnConnect: !!appOptions.channelRejoinOnConnect,
        keepOpenOnKickQuit: !!appOptions.channelKeepOpenOnKickQuit,
        showActiveAway: !!appOptions.showActiveAway,
        showActiveCtcp: !!appOptions.showActiveCtcp,
        showActiveInvite: !!appOptions.showActiveInvite,
        showActiveNotice: !!appOptions.showActiveNotice,
        showActiveQuery: !!appOptions.showActiveQuery,
        showActiveWhois: !!appOptions.showActiveWhois,
      },
    });
  } catch (err) {
    console.warn("set_irc_prefs failed:", err);
  }
}

async function applyQueryAutoKeyxSetting() {
  if (!isTauri) return;
  try {
    await invoke("set_query_auto_keyx", { value: appOptions.queryAutoKeyx !== false });
  } catch (err) {
    console.warn("set_query_auto_keyx failed:", err);
  }
}

async function applyQueryFocusOnOpenSetting() {
  if (!isTauri) return;
  try {
    await invoke("set_query_focus_on_open", { value: appOptions.queryFocusOnOpen !== false });
  } catch (err) {
    console.warn("set_query_focus_on_open failed:", err);
  }
}

async function applyMinimizeToTraySetting() {
  if (!isTauri) return;
  try {
    await invoke("set_minimize_to_tray", {
      value: !!appOptions.minimizeToTray,
      showLabel: t("tray.show"),
      quitLabel: t("tray.quit"),
    });
  } catch (err) {
    console.warn("set_minimize_to_tray failed:", err);
  }
}

async function applyLogging() {
  if (!isTauri) return;
  try {
    await invoke("set_logging", { enabled: loggingSettings.enabled, channel: loggingSettings.channel, query: loggingSettings.query, status: loggingSettings.status });
  } catch (err) {
    console.warn("set_logging failed:", err);
  }
}

async function applyConnectDebug() {
  if (!isTauri) return;
  try {
    await invoke("set_connect_debug", { enabled: appOptions.connectDebug !== false });
  } catch (err) {
    console.warn("set_connect_debug failed:", err);
  }
}

async function applyPythonSettings() {
  if (!isTauri) return;
  try {
    const enabled = appOptions.pythonEnabled !== false;
    const path = (appOptions.pythonPath || "").trim();
    await invoke("set_python_settings", {
      enabled,
      path: path.length > 0 ? path : null,
    });
  } catch (err) {
    console.warn("set_python_settings failed:", err);
  }
}

function portInRange(text) {
  return /^\d{1,5}$/.test(text) && Number(text) >= 1 && Number(text) <= 65535;
}

// Same rules as set_identd in main.rs: port 1-65535, username up to 32 of letters, digits, - _ .
function identdProblem(settings) {
  if (!portInRange(settings.port)) return t("identd.errPort");
  if (settings.username.length > 32 || !/^[A-Za-z0-9._-]*$/.test(settings.username)) {
    return t("identd.errUser");
  }
  return "";
}

function showIdentdError() {
  const el = document.getElementById("options-identd-error");
  if (!el) return;
  el.textContent = identdError;
  el.hidden = !identdError;
}

async function applyIdentd() {
  identdError = identdSettings.enabled ? identdProblem(identdSettings) : "";
  if (!identdError && isTauri) {
    const on = identdSettings.enabled;
    try {
      await invoke("set_identd", { enabled: on, port: on ? Number(identdSettings.port) : Number(IDENTD_DEFAULT_PORT), username: on ? identdSettings.username : "" });
    } catch (err) {
      identdError = translateBackend(err);
    }
  }
  showIdentdError();
}

// Proxy arguments for connect_network. An enabled proxy with a missing host or port is refused
// here: the backend would treat an empty host as "no proxy" and connect directly.
function proxyConnectArgs() {
  const p = proxySettings;
  if (!p.enabled) return { args: { proxyKind: "", proxyHost: "", proxyPort: null, proxyUsername: "", proxyPassword: "" } };
  const host = p.host.trim();
  if (!host || !portInRange(p.port.trim())) {
    return { error: t("server.err.proxy") };
  }
  return { args: { proxyKind: p.kind, proxyHost: host, proxyPort: Number(p.port.trim()), proxyUsername: p.username, proxyPassword } };
}

// Exact blow.ini section for a key: "<network id>:<target>". A target that already has a
// network part is used as typed.
function fishSection(networkId, target) {
  return !networkId || target.includes(":") ? target : `${networkId}:${target}`;
}

// Language files in the app's `languages` folder are checked and offered next to the built-in ones.
async function loadLanguageFiles() {
  if (!isTauri) return;
  try {
    for (const text of await invoke("list_language_files")) {
      const { locale } = validateLocale(text);
      if (locale) registerLocale(locale);
    }
  } catch (err) {
    console.warn("language files:", err);
  }
}

// Options > Display > Language > Import: reads a file, checks it, then copies it into `languages`.
async function importLanguageFile() {
  const path = await askText(t("opt.languageImportAsk"));
  if (!path) return;
  try {
    const text = await invoke("read_language_file", { path });
    const { locale, problems, dropped } = validateLocale(text);
    if (!locale) {
      state.languageNotice = t("opt.languageRefused", { problems: problems.slice(0, 3).join(" ") + (problems.length > 3 ? " …" : "") });
    } else {
      await invoke("save_language_file", { code: locale.code, text });
      registerLocale(locale);
      setLanguage(locale.code);
      const percent = Math.floor((getAvailableLanguages().find((l) => l.code === locale.code)?.complete || 0) * 100);
      state.languageNotice = t("opt.languageImported", { name: locale.name, percent, dropped });
    }
  } catch (err) {
    state.languageNotice = translateBackend(err);
  }
  renderOptionsModal();
}

// load_connectd with the proxy settings. An enabled but incomplete proxy refuses to connect
// (throws) instead of connecting directly.
async function loadConnectdWithProxy() {
  const proxy = proxyConnectArgs();
  if (proxy.error) throw new Error(proxy.error);
  if (!(await unlockServers(invoke))) throw new Error(t("master.lockedNotConnected"));
  const report = await invoke("load_connectd", proxy.args);
  // The sync brings in networks that were just added, so their status windows exist for the report.
  await syncFromBackend();
  reportConnectStarts(report);
  return report;
}

// Says what connect-all did with each network: started, already running, or disabled. Each network's
// line goes to its own status window; a summary goes to the window that is open.
function reportConnectStarts(report) {
  if (!Array.isArray(report)) return;
  const counts = { started: 0, connected: 0, connecting: 0, disabled: 0 };
  for (const entry of report) {
    counts[entry.outcome] = (counts[entry.outcome] || 0) + 1;
    const text = entry.outcome === "started" ? t("connect.started", { target: `${entry.host}:${entry.port}` })
      : entry.outcome === "connected" ? t("connect.busyConnected", { network: entry.network })
      : entry.outcome === "connecting" ? t("connect.busyConnecting", { network: entry.network })
      : t("connect.disabled", { network: entry.network });
    pushStatusNotice(entry.network, text);
  }
  const net = state.networks[state.active_network];
  if (report.length && net) pushStatusNotice(net.id, t("connect.summary", counts), net.active_buffer);
}

// Notes (Edit Notes in the status popup): text lives in notes.txt next to the app, read and
// written by the backend.
let notesModal = { text: "", loading: false, loadFailed: false, saving: false, error: "" };

async function openNotesModal() {
  dismissSlotDialogs();
  state.showNotesModal = true;
  state.showConnectModal = false;
  clearFishDialog();
  state.showOptionsModal = false;
  const modal = { text: "", loading: isTauri, loadFailed: !isTauri, saving: false, error: isTauri ? "" : t("notes.desktopOnly") };
  notesModal = modal;
  renderModal();
  if (!isTauri) return;
  try {
    modal.text = String(await invoke("read_notes", {}));
  } catch (err) {
    modal.loadFailed = true;
    modal.error = translateBackend(err);
  }
  modal.loading = false;
  if (state.showNotesModal && notesModal === modal) renderModal();
}

function closeNotesModal() {
  state.showNotesModal = false;
  renderModal();
}

function renderNotesModal() {
  const container = document.getElementById("modal-container");
  if (!container) return;
  const modal = notesModal;
  container.innerHTML = `
    <div class="modal-overlay" id="notes-modal-backdrop">
      <div class="modal-card options-dialog notes-dialog" role="dialog" aria-modal="true" aria-labelledby="notes-title">
        <h2 class="modal-title" id="notes-title">${t("notes.title")}</h2>
        <div class="notes-body">
          <div id="notes-error" class="form-error" role="alert" ${modal.error ? "" : "hidden"}>${escapeHtml(modal.error)}</div>
          <textarea id="notes-text" class="form-input notes-text" spellcheck="false" aria-label="${escapeHtml(t("notes.title"))}" ${modal.loading || modal.loadFailed ? "disabled" : ""}></textarea>
        </div>
        <div class="options-dialog-actions">
          <button id="notes-cancel" class="btn" type="button">${t("common.cancel")}</button>
          <button id="notes-save" class="btn btn-primary" type="button" ${modal.loading || modal.loadFailed || modal.saving ? "disabled" : ""}>${t("notes.save")}</button>
        </div>
      </div>
    </div>
  `;
  const textarea = document.getElementById("notes-text");
  textarea.value = modal.text;
  textarea.addEventListener("input", () => { modal.text = textarea.value; });
  document.getElementById("notes-cancel").addEventListener("click", closeNotesModal);
  document.getElementById("notes-save").addEventListener("click", async () => {
    modal.text = textarea.value;
    modal.saving = true;
    modal.error = "";
    renderNotesModal();
    try {
      await invoke("write_notes", { text: modal.text });
      if (notesModal === modal && state.showNotesModal) closeNotesModal();
    } catch (err) {
      modal.error = translateBackend(err);
    }
    modal.saving = false;
    if (notesModal === modal && state.showNotesModal) renderNotesModal();
  });
  (textarea.disabled ? document.getElementById("notes-cancel") : textarea).focus();
}

function openExternalUrl(url) {
  if (!url) return;
  if (isTauri && invoke) {
    invoke("open_external_url", { url }).catch(() => {
      window.open(url, "_blank");
    });
  } else {
    window.open(url, "_blank");
  }
}

// Each set of headlines stays on screen this long, then the next set follows.
const RSS_SET_SECONDS = 30;
const RSS_SCROLL_PX_PER_SEC = 30; // 1 px every 2 frames at 60 Hz: calm and even

// Short source label for a feed: its first word, e.g. "BSI" or "heise" from the feed title.
const shortSource = (title) => title.match(/[\p{L}\p{N}]+/u)?.[0] || title;

const rssManager = {
  items: [],
  timer: null,
  rotateTimer: null,
  cursor: 0,
  isFetching: false,
  statusText: "",

  updateStatus(msg) {
    this.statusText = msg;
    const el = document.getElementById("rss-options-status");
    if (el) el.textContent = msg;
  },

  updateTickerVisibility() {
    const el = document.getElementById("toolbar-rss");
    if (!el) return;
    el.style.display = appOptions.rssEnabled ? "flex" : "none";
  },

  async fetchAll(force = false) {
    if (!appOptions.rssEnabled && !force) {
      this.updateTickerVisibility();
      return;
    }
    if (this.isFetching) return;
    this.isFetching = true;
    this.updateStatus(t("rss.loading"));

    const urls = (appOptions.rssUrls || "")
      .split("\n")
      .map((u) => u.trim())
      .filter((u) => u.startsWith("http://") || u.startsWith("https://"));

    if (urls.length === 0) {
      this.items = [];
      this.isFetching = false;
      this.render();
      this.updateStatus(t("rss.noUrls"));
      return;
    }

    const fetchedItems = [];
    const parser = new DOMParser();

    for (const url of urls) {
      try {
        let xmlText = "";
        if (isTauri && invoke) {
          // Feeds go through the same proxy as the connections, or are refused when it cannot be used.
          const proxy = proxyConnectArgs();
          if (proxy.error) throw new Error(proxy.error);
          xmlText = await invoke("fetch_rss_feed", { url, ...proxy.args });
        } else {
          const resp = await fetch(url);
          xmlText = await resp.text();
        }

        const doc = parser.parseFromString(xmlText, "text/xml");
        if (doc.querySelector("parsererror")) {
          console.warn("RSS parse error for:", url);
          continue;
        }

        let feedTitle =
          doc.querySelector("channel > title")?.textContent?.trim() ||
          doc.querySelector("feed > title")?.textContent?.trim() ||
          "";
        if (!feedTitle) {
          try {
            feedTitle = new URL(url).hostname;
          } catch {
            feedTitle = "News";
          }
        }

        const rssItems = Array.from(doc.querySelectorAll("item"));
        if (rssItems.length > 0) {
          for (const item of rssItems.slice(0, 15)) {
            const rawTitle = item.querySelector("title")?.textContent || "";
            const cleanTitle = rawTitle.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
            const link = item.querySelector("link")?.textContent?.trim() || "";
            if (cleanTitle) {
              fetchedItems.push({ title: cleanTitle, link, source: shortSource(feedTitle) });
            }
          }
        } else {
          const atomEntries = Array.from(doc.querySelectorAll("entry"));
          for (const entry of atomEntries.slice(0, 15)) {
            const rawTitle = entry.querySelector("title")?.textContent || "";
            const cleanTitle = rawTitle.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
            const linkEl = entry.querySelector("link[href]") || entry.querySelector("link");
            const link = linkEl?.getAttribute("href") || linkEl?.textContent?.trim() || "";
            if (cleanTitle) {
              fetchedItems.push({ title: cleanTitle, link, source: shortSource(feedTitle) });
            }
          }
        }
      } catch (err) {
        console.warn("Could not load RSS feed:", url, err);
      }
    }

    this.items = fetchedItems;
    this.isFetching = false;
    this.updateStatus(this.items.length > 0 ? t("rss.headlines", { count: this.items.length }) : t("rss.noHeadlines"));
    this.render();
  },

  render() {
    this.updateTickerVisibility();
    const track = document.getElementById("rss-ticker-track");
    if (!track) return;
    clearTimeout(this.rotateTimer);

    if (!appOptions.rssEnabled) {
      track.innerHTML = `<span class="rss-empty-hint">${escapeHtml(t("rss.disabled"))}</span>`;
      return;
    }

    if (!this.items || this.items.length === 0) {
      track.innerHTML = `<span class="rss-empty-hint">${escapeHtml(this.isFetching ? t("rss.loadingShort") : t("rss.noneLoaded"))}</span>`;
      return;
    }

    this.cursor = 0;
    if (effectiveRssMode(appOptions.rssMode, resolveRemoteGuiFlag(appOptions)) === "scroll") this.showScroll();
    else this.showPage();
  },

  itemHtml(item) {
    return `
        <a class="rss-ticker-item" href="${escapeHtml(item.link || "#")}" data-url="${escapeHtml(item.link || "")}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(item.title)}">
          <span class="rss-source">[${escapeHtml(item.source)}]</span>
          <span class="rss-title">${escapeHtml(item.title)}</span>
          <span class="rss-separator">★</span>
        </a>
      `;
  },

  // Scrolling mode: all headlines run past in a loop. The list is written twice, so moving it by half its
  // width repeats it without a jump. Hovering pauses it. It moves at RSS_SCROLL_PX_PER_SEC in whole-pixel
  // steps (steps() in app.css), so the text never sits on a sub-pixel offset and does not smear.
  showScroll() {
    const track = document.getElementById("rss-ticker-track");
    if (!track) return;
    const run = this.items.map((item) => this.itemHtml(item)).join("");
    track.classList.add("is-scrolling");
    track.innerHTML = `<span class="rss-scroll-run">${run}</span><span class="rss-scroll-run" aria-hidden="true">${run}</span>`;
    const width = Math.round(track.firstElementChild.getBoundingClientRect().width) || 600;
    track.style.setProperty("--rss-shift", `-${width}px`);
    track.style.setProperty("--rss-steps", width);
    track.style.setProperty("--rss-duration", `${width / RSS_SCROLL_PX_PER_SEC}s`);
  },

  // Fixed mode: a set of headlines, then the next set after RSS_SET_SECONDS.
  showPage() {
    const track = document.getElementById("rss-ticker-track");
    if (!track) return;
    track.classList.remove("is-scrolling");
    const perSet = Math.min(Math.max(1, parseInt(appOptions.rssCount, 10) || 3), 10);
    const count = Math.min(perSet, this.items.length);
    let html = "";
    for (let i = 0; i < count; i++) {
      html += this.itemHtml(this.items[(this.cursor + i) % this.items.length]);
    }
    track.innerHTML = html;
    this.cursor = (this.cursor + count) % this.items.length;
    this.rotateTimer = setTimeout(() => this.showPage(), RSS_SET_SECONDS * 1000);
  },

  startSchedule() {
    if (this.timer) clearInterval(this.timer);
    const mins = Math.max(1, parseInt(appOptions.rssInterval || "15", 10) || 15);
    this.timer = setInterval(() => {
      this.fetchAll();
    }, mins * 60 * 1000);
  },

  init() {
    this.render();
    this.startSchedule();
    // In the app the first fetch waits for initTauri(): invoke is a stub until then.
    if (!isTauri) void this.fetchAll();
  }
};

// Category tree. Display, Mouse, Logging, Identd and Proxy have
// controls; the other pages say they are not available yet instead of showing switches that do nothing.
const OPTIONS_TREE = [
  {
    id: "connect", label: "Connect", children: [
      { id: "connect-options", label: "Options" }, { id: "connect-identd", label: "Identd" },
      { id: "connect-proxy", label: "Proxy" }, { id: "connect-local", label: "Local" },
    ]
  },
  {
    id: "irc", label: "IRC", page: true, children: [
      { id: "irc-options", label: "Options" }, { id: "irc-messages", label: "Messages" },
      { id: "irc-catcher", label: "Catcher" }, { id: "irc-logging", label: "Logging" },
      { id: "irc-flood", label: "Flood" },
    ]
  },
  {
    id: "sounds", label: "Sounds", children: [
      { id: "sounds-requests", label: "Requests" }, { id: "sounds-speech", label: "Speech" },
    ]
  },
  { id: "mouse", label: "Mouse", page: true, children: [{ id: "mouse-drop", label: "Drop" }] },
  {
    id: "dcc", label: "DCC", children: [
      { id: "dcc-options", label: "Options" }, { id: "dcc-folders", label: "Folders" },
      { id: "dcc-ignore", label: "Ignore" }, { id: "dcc-fserve", label: "Fserve" },
      { id: "dcc-server", label: "Server" },
    ]
  },
  {
    id: "display", label: "Display", page: true, children: [
      { id: "display-options", label: "General" },
      { id: "display-colors", label: "Colors" },
      { id: "display-rss", label: "RSS Feeds" },
    ]
  },
  { id: "themes", label: "Themes" },
];

// Category names come from the language files; the English label above is only a fallback.
function nodeLabel(node) {
  return t(`optTree.${node.id}`);
}

function optionsPageLabel(id) {
  for (const node of OPTIONS_TREE) {
    if (node.id === id) return nodeLabel(node);
    const child = (node.children || []).find((c) => c.id === id);
    if (child) return `${nodeLabel(node)} > ${nodeLabel(child)}`;
  }
  return "";
}

function renderOptionsTree() {
  return OPTIONS_TREE.map((node) => {
    if (!node.children) {
      const selected = state.optionsPage === node.id ? " is-selected" : "";
      return `<button type="button" class="${selected.trim()}" data-page="${node.id}"><span class="tree-marker"></span>${escapeHtml(nodeLabel(node))}</button>`;
    }
    const open = state.optionsOpen[node.id] !== false;
    const children = open
      ? node.children.map((child) => {
        const selected = state.optionsPage === child.id ? " is-selected" : "";
        return `<button type="button" class="tree-child${selected}" data-page="${child.id}">${escapeHtml(nodeLabel(child))}</button>`;
      }).join("")
      : "";
    // A parent that is also a page: the label selects it, only the marker folds the children.
    if (node.page) {
      const selected = state.optionsPage === node.id ? ' class="is-selected"' : "";
      return `<button type="button"${selected} data-page="${node.id}"><span class="tree-marker" data-toggle="${node.id}">${open ? "⊟" : "⊞"}</span>${escapeHtml(nodeLabel(node))}</button>${children}`;
    }
    return `<button type="button" data-toggle="${node.id}"><span class="tree-marker">${open ? "⊟" : "⊞"}</span>${escapeHtml(nodeLabel(node))}</button>${children}`;
  }).join("");
}

function renderOptionsPage() {
  const p = pendingOptions;
  if (state.optionsPage === "connect-options") {
    return `
      <h3>${escapeHtml(optionsPageLabel("connect-options"))}</h3>
      <div class="options-group-plain">
        <label class="options-toggle"><input type="checkbox" data-opt="connectOnStartup" ${p.connectOnStartup ? "checked" : ""} /> ${t("opt.connectOnStartup")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="reconnectOnDisconnect" ${p.reconnectOnDisconnect ? "checked" : ""} /> ${t("opt.reconnectOnDisconnect")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="showConnectOnStartup" ${p.showConnectOnStartup ? "checked" : ""} /> ${t("opt.showConnectOnStartup")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="moveToTopOnConnect" ${p.moveToTopOnConnect ? "checked" : ""} /> ${t("opt.moveToTopOnConnect")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="checkConnectionTimeout" ${p.checkConnectionTimeout ? "checked" : ""} /> ${t("opt.checkConnectionTimeOut")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="preserveNicknames" ${p.preserveNicknames ? "checked" : ""} /> ${t("opt.preserveNicknames")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="useInvisibleMode" ${p.useInvisibleMode ? "checked" : ""} /> ${t("opt.useInvisibleMode")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="connectDebug" ${p.connectDebug !== false ? "checked" : ""} /> ${t("opt.writeConnectDebugLogLogsConnectDebugLog")}</label>
      </div>
      <div class="options-button-grid-2x2">
        <button type="button" class="btn btn-secondary" data-subdialog="Perform">${t("opt.performDots")}</button>
        <button type="button" class="btn btn-secondary" data-subdialog="Retry">${t("opt.retryDots")}</button>
        <button type="button" class="btn btn-secondary" data-subdialog="SSL">${t("opt.sslDots")}</button>
        <button type="button" class="btn btn-secondary" data-subdialog="Ports">${t("opt.portsDots")}</button>
      </div>
      <div class="options-field-block">
        <label for="opt-defaultPort">${t("opt.defaultPortColon")}</label>
        <input id="opt-defaultPort" class="form-input form-input-sm" type="text" maxlength="5" data-opt="defaultPort" value="${escapeHtml(p.defaultPort)}" />
      </div>
      <div class="options-field-block" style="margin-top: 10px; border-top: 1px solid var(--line); padding-top: 8px;">
        <label class="options-toggle"><input type="checkbox" data-opt="pythonEnabled" ${p.pythonEnabled !== false ? "checked" : ""} /> ${t("opt.enablePythonScriptsPy")}</label>
        <div style="margin-top: 4px;">
          <label for="opt-pythonPath" style="display:block; margin-bottom: 2px; font-size: 11px;">${t("opt.pythonPathEmptyAutoDetectColon")}</label>
          <input id="opt-pythonPath" class="form-input" style="width: 100%; box-sizing: border-box; margin-top: 2px;" type="text" placeholder="${escapeHtml(t("opt.autoPATHOrPythonPythonExe"))}" data-opt="pythonPath" value="${escapeHtml(p.pythonPath || "")}" />
        </div>
      </div>`;
  }
  if (state.optionsPage === "connect-identd") {
    return `
      <h3>${escapeHtml(optionsPageLabel("connect-identd"))}</h3>
      <div class="options-group-plain">
        <label class="options-toggle"><input type="checkbox" data-opt="identdEnabled" ${p.identdEnabled ? "checked" : ""} /> ${t("opt.enableIdentdServer")}</label>
      </div>
      <div class="options-form-grid">
        <label for="opt-identdUserId">${t("opt.userIDColon")}</label>
        <input id="opt-identdUserId" class="form-input" type="text" maxlength="32" data-opt="identdUserId" value="${escapeHtml(p.identdUserId)}" />
        <label for="opt-identdSystem">${t("opt.systemColon")}</label>
        <input id="opt-identdSystem" class="form-input" type="text" maxlength="32" data-opt="identdSystem" value="${escapeHtml(p.identdSystem)}" />
        <label for="opt-identdPort">${t("opt.portColon")}</label>
        <input id="opt-identdPort" class="form-input form-input-sm" type="text" maxlength="5" data-opt="identdPort" value="${escapeHtml(p.identdPort)}" />
      </div>
      <div class="options-group-plain" style="margin-top: 14px;">
        <label class="options-toggle"><input type="checkbox" data-opt="identdShowRequests" ${p.identdShowRequests ? "checked" : ""} /> ${t("opt.showIdentdRequests")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="identdOnlyWhenConnecting" ${p.identdOnlyWhenConnecting ? "checked" : ""} /> ${t("opt.enableOnlyWhenConnecting")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="identdUseEmailId" ${p.identdUseEmailId ? "checked" : ""} /> ${t("opt.useIDFromEmailAddress")}</label>
      </div>
      <p id="options-identd-error" class="form-error" role="alert" ${identdError ? "" : "hidden"}>${escapeHtml(identdError)}</p>`;
  }
  if (state.optionsPage === "connect-proxy") {
    return `
      <h3>${escapeHtml(optionsPageLabel("connect-proxy"))}</h3>
      <div class="options-form-grid">
        <label for="opt-proxyConnection">${t("opt.connectionColon")}</label>
        <select id="opt-proxyConnection" class="form-input" data-opt="proxyConnection">
          <option value="None" ${p.proxyConnection === "None" ? "selected" : ""}>${t("opt.none")}</option>
          <option value="Server" ${p.proxyConnection === "Server" ? "selected" : ""}>${t("opt.server")}</option>
          <option value="DCC" ${p.proxyConnection === "DCC" ? "selected" : ""}>${t("opt.dcc")}</option>
          <option value="Both" ${p.proxyConnection === "Both" ? "selected" : ""}>${t("opt.both")}</option>
        </select>
        <label for="opt-proxyProtocol">${t("opt.protocolColon")}</label>
        <select id="opt-proxyProtocol" class="form-input" data-opt="proxyProtocol">
          <option value="Socks4" ${p.proxyProtocol === "Socks4" ? "selected" : ""}>${t("opt.socks4")}</option>
          <option value="Socks5" ${p.proxyProtocol === "Socks5" ? "selected" : ""}>${t("opt.socks5")}</option>
          <option value="Proxy" ${p.proxyProtocol === "Proxy" ? "selected" : ""}>${t("opt.proxy")}</option>
        </select>
        <label for="opt-proxyHostname">${t("opt.hostnameColon")}</label>
        <input id="opt-proxyHostname" class="form-input" type="text" maxlength="255" data-opt="proxyHostname" value="${escapeHtml(p.proxyHostname)}" />
        <label for="opt-proxyUserId">${t("opt.userIDColon")}</label>
        <input id="opt-proxyUserId" class="form-input" type="text" maxlength="255" data-opt="proxyUserId" value="${escapeHtml(p.proxyUserId)}" />
        <label for="opt-proxyPassword">${t("opt.passwordColon")}</label>
        <div class="password-input-wrap">
          <input id="opt-proxyPassword" class="form-input" type="password" maxlength="255" data-opt="proxyPassword" value="${escapeHtml(p.proxyPassword)}" />
          <button type="button" class="btn-toggle-pw" id="btn-toggle-proxy-pw" title="${escapeHtml(t("opt.showHidePassword"))}">👁</button>
        </div>
        <label for="opt-proxyPort">${t("opt.portColon")}</label>
        <input id="opt-proxyPort" class="form-input form-input-sm" type="text" maxlength="5" data-opt="proxyPort" value="${escapeHtml(p.proxyPort)}" />
      </div>
      <div style="margin-top: 10px;">
        <label for="opt-proxyExceptionMasks" style="display:block; margin-bottom: 4px; font-size:12px;">${t("opt.exceptionMasksColon")}</label>
        <textarea id="opt-proxyExceptionMasks" class="form-input" rows="5" style="width:100%; box-sizing:border-box; resize:vertical;" data-opt="proxyExceptionMasks">${escapeHtml(p.proxyExceptionMasks)}</textarea>
      </div>`;
  }
  if (state.optionsPage === "connect-local") {
    return `
      <h3>${escapeHtml(optionsPageLabel("connect-local"))}</h3>
      <fieldset class="options-section">
        <legend>${t("opt.onConnectColon")}</legend>
        <label class="options-toggle"><input type="checkbox" data-opt="localOnConnectGetHost" ${p.localOnConnectGetHost ? "checked" : ""} /> ${t("opt.getHostName")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="localOnConnectGetIp" ${p.localOnConnectGetIp ? "checked" : ""} /> ${t("opt.getIPAddress")}</label>
      </fieldset>
      <fieldset class="options-section">
        <legend>${t("opt.lookupMethodColon")}</legend>
        <label class="options-toggle"><input type="radio" name="opt-localLookupMethod" value="normal" ${p.localLookupMethod === "normal" ? "checked" : ""} data-opt="localLookupMethod" /> ${t("opt.normal")}</label>
        <label class="options-toggle"><input type="radio" name="opt-localLookupMethod" value="server" ${p.localLookupMethod === "server" ? "checked" : ""} data-opt="localLookupMethod" /> ${t("opt.server")}</label>
        <label class="options-toggle"><input type="radio" name="opt-localLookupMethod" value="website" ${p.localLookupMethod === "website" ? "checked" : ""} data-opt="localLookupMethod" /> ${t("opt.websiteColon")}</label>
        <input id="opt-localLookupWebsite" class="form-input" type="text" data-opt="localLookupWebsite" value="${escapeHtml(p.localLookupWebsite)}" style="margin-left: 22px; width: calc(100% - 22px); box-sizing: border-box;" />
      </fieldset>
      <div class="options-field-block" style="margin-top: 10px;">
        <label for="opt-localHostName">${t("opt.hostNameColon")}</label>
        <input id="opt-localHostName" class="form-input" type="text" data-opt="localHostName" value="${escapeHtml(p.localHostName)}" />
      </div>
      <div class="options-field-block" style="margin-top: 8px;">
        <label for="opt-localIpAddress">${t("opt.ipAddressColon")}</label>
        <input id="opt-localIpAddress" class="form-input" type="text" data-opt="localIpAddress" value="${escapeHtml(p.localIpAddress)}" />
      </div>`;
  }
  if (state.optionsPage === "irc") {
    return `
      <h3>${escapeHtml(optionsPageLabel("irc"))}</h3>
      <div class="options-scroll-box" style="height: 230px;">
        <div class="options-scroll-section">
          <div class="options-scroll-title">${t("opt.prefixColon")}</div>
          <label class="options-toggle"><input type="checkbox" data-opt="prefixOwnMessages" ${p.prefixOwnMessages ? "checked" : ""} /> ${t("opt.ownMessages")}</label>
          <label class="options-toggle"><input type="checkbox" data-opt="prefixShowModes" ${p.prefixShowModes ? "checked" : ""} /> ${t("opt.showModes")}</label>
        </div>
        <div class="options-scroll-section">
          <div class="options-scroll-title">${t("opt.queryColon")}</div>
          <label class="options-toggle"><input type="checkbox" data-opt="queryWhoisOnOpen" ${p.queryWhoisOnOpen ? "checked" : ""} /> ${t("opt.whoisOnOpen")}</label>
          <label class="options-toggle"><input type="checkbox" data-opt="queryAutoKeyx" ${p.queryAutoKeyx !== false ? "checked" : ""} /> ${t("opt.dh1080KeyExchangeOnOpen")}</label>
          <label class="options-toggle"><input type="checkbox" data-opt="queryFocusOnOpen" ${p.queryFocusOnOpen !== false ? "checked" : ""} /> ${t("opt.focusQueryOnOpen")}</label>
        </div>
        <div class="options-scroll-section">
          <div class="options-scroll-title">${t("opt.channelColon")}</div>
          <label class="options-toggle"><input type="checkbox" data-opt="channelAutoJoinOnInvite" ${p.channelAutoJoinOnInvite ? "checked" : ""} /> ${t("opt.autoJoinOnInvite")}</label>
          <label class="options-toggle"><input type="checkbox" data-opt="channelRejoinWhenKicked" ${p.channelRejoinWhenKicked ? "checked" : ""} /> ${t("opt.rejoinWhenKicked")}</label>
          <label class="options-toggle"><input type="checkbox" data-opt="channelRejoinOnConnect" ${p.channelRejoinOnConnect ? "checked" : ""} /> ${t("opt.rejoinOnConnect")}</label>
          <label class="options-toggle"><input type="checkbox" data-opt="channelKeepOpenOnKickQuit" ${p.channelKeepOpenOnKickQuit ? "checked" : ""} /> ${t("opt.keepOpenOnKickQuit")}</label>
          <label class="options-toggle"><input type="checkbox" data-opt="channelKeepOpenOnPart" ${p.channelKeepOpenOnPart ? "checked" : ""} /> ${t("opt.keepOpenOnPart")}</label>
        </div>
      </div>
      <fieldset class="options-section" style="margin-top: 10px;">
        <legend>${t("opt.showInActiveColon")}</legend>
        <div class="options-grid-2">
          <div>
            <label class="options-toggle"><input type="checkbox" data-opt="showActiveAway" ${p.showActiveAway ? "checked" : ""} /> ${t("opt.away")}</label>
            <label class="options-toggle"><input type="checkbox" data-opt="showActiveCtcp" ${p.showActiveCtcp ? "checked" : ""} /> ${t("opt.ctcp")}</label>
            <label class="options-toggle"><input type="checkbox" data-opt="showActiveInvite" ${p.showActiveInvite ? "checked" : ""} /> ${t("opt.invite")}</label>
          </div>
          <div>
            <label class="options-toggle"><input type="checkbox" data-opt="showActiveNotice" ${p.showActiveNotice ? "checked" : ""} /> ${t("opt.notice")}</label>
            <label class="options-toggle"><input type="checkbox" data-opt="showActiveQuery" ${p.showActiveQuery ? "checked" : ""} /> ${t("opt.query")}</label>
            <label class="options-toggle"><input type="checkbox" data-opt="showActiveWhois" ${p.showActiveWhois ? "checked" : ""} /> ${t("opt.whois")}</label>
          </div>
        </div>
      </fieldset>`;
  }
  if (state.optionsPage === "irc-options") {
    return `
      <h3>${escapeHtml(optionsPageLabel("irc-options"))}</h3>
      <fieldset class="options-section">
        <legend>${t("opt.showColon")}</legend>
        <label class="options-toggle"><input type="checkbox" data-opt="showShortJoinsParts" ${p.showShortJoinsParts ? "checked" : ""} /> ${t("opt.shortJoinsAndParts")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="showUserAddresses" ${p.showUserAddresses ? "checked" : ""} /> ${t("opt.userAddresses")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="showNicknamesOnJoin" ${p.showNicknamesOnJoin ? "checked" : ""} /> ${t("opt.nicknamesOnJoin")}</label>
      </fieldset>
      <fieldset class="options-section">
        <legend>${t("opt.flashOnMessageColon")}</legend>
        <div class="options-grid-2">
          <div>
            <label class="options-toggle"><input type="checkbox" data-opt="flashChannel" ${p.flashChannel ? "checked" : ""} /> ${t("opt.channel")}</label>
            <label class="options-toggle"><input type="checkbox" data-opt="flashChat" ${p.flashChat ? "checked" : ""} /> ${t("opt.chat")}</label>
          </div>
          <div>
            <label class="options-toggle"><input type="checkbox" data-opt="flashQuery" ${p.flashQuery ? "checked" : ""} /> ${t("opt.query")}</label>
          </div>
        </div>
      </fieldset>
      <fieldset class="options-section">
        <legend>${t("opt.otherColon")}</legend>
        <label class="options-toggle"><input type="checkbox" data-opt="skipMotdOnConnect" ${p.skipMotdOnConnect ? "checked" : ""} /> ${t("opt.skipMOTDOnConnect")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="hidePingPong" ${p.hidePingPong ? "checked" : ""} /> ${t("opt.hidePingPongEvent")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="cancelAwayOnActivity" ${p.cancelAwayOnActivity ? "checked" : ""} /> ${t("opt.cancelAwayOnActivity")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="sendTypingNotifications" ${p.sendTypingNotifications ? "checked" : ""} /> ${t("opt.sendTypingNotifications")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="hideAwayReminders" ${p.hideAwayReminders ? "checked" : ""} /> ${t("opt.hideAwayReminders")}</label>
      </fieldset>
      <div style="margin-top: 10px;">
        <button type="button" class="btn btn-secondary" data-subdialog="Events">${t("opt.eventsDots")}</button>
      </div>`;
  }
  if (state.optionsPage === "irc-messages") {
    return `
      <h3>${escapeHtml(optionsPageLabel("irc-messages"))}</h3>
      <div class="options-group-plain">
        <div class="options-inline-field">
          <label class="options-toggle"><input type="checkbox" data-opt="timestampEvents" ${p.timestampEvents ? "checked" : ""} /> ${t("opt.timestampEventsColon")}</label>
        </div>
        <input class="form-input" style="width: 100%; box-sizing: border-box; font-family: monospace;" type="text" data-opt="timestampFormat" value="${escapeHtml(p.timestampFormat)}" />
        <div style="font-size: 11px; color: var(--dim); margin-top: 3px;">${t("opt.tokensHHHhNnSsAndMsForMilliseconds3DigitsEGHHNnS")}</div>
        <div class="options-inline-field" style="margin-top: 8px;">
          <label for="opt-scrollbackLines">${t("opt.scrollbackLinesOpenBuffer200To2000Colon")}</label>
          <input id="opt-scrollbackLines" class="form-input form-input-sm" type="number" min="200" max="2000" step="100" data-opt="scrollbackLines" value="${escapeHtml(String(p.scrollbackLines))}" style="width: 110px;" />
        </div>
      </div>
      <div class="options-group-plain" style="margin-top: 12px;">
        <div style="font-size: 12px; margin-bottom: 4px;">${t("opt.stripCodesFromIncomingMessagesColon")}</div>
        <label class="options-toggle"><input type="checkbox" data-opt="stripColor" ${p.stripColor ? "checked" : ""} /> ${t("opt.color")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="stripOther" ${p.stripOther ? "checked" : ""} /> ${t("opt.other")}</label>
        <div class="options-inline-field">
          <label class="options-toggle"><input type="checkbox" data-opt="stripIfMoreThan" ${p.stripIfMoreThan ? "checked" : ""} /> ${t("opt.ifMoreThanColon")}</label>
          <input class="form-input form-input-sm" style="width: 60px; margin-left: 8px;" type="text" maxlength="4" data-opt="stripThreshold" value="${escapeHtml(p.stripThreshold)}" />
        </div>
      </div>
      <div class="options-field-block" style="margin-top: 12px;">
        <label for="opt-ctcpFingerReply">${t("opt.ctcpFingerReplyColon")}</label>
        <input id="opt-ctcpFingerReply" class="form-input" type="text" data-opt="ctcpFingerReply" value="${escapeHtml(p.ctcpFingerReply)}" />
      </div>
      <div class="options-field-block" style="margin-top: 8px;">
        <label for="opt-quitMessage">${t("opt.quitMessageColon")}</label>
        <input id="opt-quitMessage" class="form-input" type="text" data-opt="quitMessage" value="${escapeHtml(p.quitMessage)}" />
      </div>
      <div class="options-group-plain" style="margin-top: 14px;">
        <label class="options-toggle"><input type="checkbox" data-opt="splitLongMessages" ${p.splitLongMessages ? "checked" : ""} /> ${t("opt.splitLongChannelQueryMessages")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="utf8EncodeDecode" ${p.utf8EncodeDecode ? "checked" : ""} /> ${t("opt.utf8EncodeDecodeMessages")}</label>
      </div>`;
  }
  if (state.optionsPage === "irc-catcher") {
    return `
      <h3>${escapeHtml(optionsPageLabel("irc-catcher"))}</h3>
      <fieldset class="options-section">
        <legend>${t("opt.enableCatchingForColon")}</legend>
        <div class="options-grid-2">
          <label class="options-toggle"><input type="checkbox" data-opt="catchUrls" ${p.catchUrls ? "checked" : ""} /> ${t("opt.urls")}</label>
          <label class="options-toggle"><input type="checkbox" data-opt="catchEmails" ${p.catchEmails ? "checked" : ""} /> ${t("opt.emails")}</label>
        </div>
      </fieldset>
      <fieldset class="options-section">
        <legend>${t("opt.chatLinksColon")}</legend>
        <label class="options-toggle"><input type="checkbox" data-opt="chatLinkSupport" ${p.chatLinkSupport ? "checked" : ""} /> ${t("opt.enableChatLinkSupport")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="chatLinkConfirmRequests" ${p.chatLinkConfirmRequests ? "checked" : ""} /> ${t("opt.confirmRequests")}</label>
      </fieldset>
      <fieldset class="options-section">
        <legend>${t("opt.unmarkedItemsColon")}</legend>
        <label class="options-toggle"><input type="checkbox" data-opt="unmarkedPlaceTop" ${p.unmarkedPlaceTop ? "checked" : ""} /> ${t("opt.placeAtTopOfList")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="unmarkedDeleteOnExit" ${p.unmarkedDeleteOnExit ? "checked" : ""} /> ${t("opt.deleteOnExit")}</label>
      </fieldset>
      <fieldset class="options-section">
        <legend>${t("opt.onSendColon")}</legend>
        <label class="options-toggle"><input type="checkbox" data-opt="onSendDescription" ${p.onSendDescription ? "checked" : ""} /> ${t("opt.sendDescription")}</label>
      </fieldset>
      <div style="margin-top: 10px;">
        <label class="options-toggle"><input type="checkbox" data-opt="warnOpenUrl" ${p.warnOpenUrl ? "checked" : ""} /> ${t("opt.showWarningWhenOpeningAURL")}</label>
      </div>`;
  }
  if (state.optionsPage === "irc-logging") {
    return `
      <h3>${escapeHtml(optionsPageLabel("irc-logging"))}</h3>
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
        <span style="font-size: 12px;">${t("opt.automaticLogReloadColon")}</span>
        <button type="button" class="btn btn-secondary" data-subdialog="LoggingOptions">${t("opt.optionsDots")}</button>
      </div>
      <div class="options-group-plain">
        <label class="options-toggle"><input type="checkbox" data-opt="logEnabled" ${p.logEnabled ? "checked" : ""} /> ${t("opt.enableChatLogging")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="logChannel" ${p.logChannel ? "checked" : ""} /> ${t("opt.logChannels")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="logQuery" ${p.logQuery ? "checked" : ""} /> ${t("opt.logQueries")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="logStatus" ${p.logStatus ? "checked" : ""} /> ${t("opt.logStatus")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="logLockFiles" ${p.logLockFiles ? "checked" : ""} /> ${t("opt.lockLogFiles")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="logStripCodes" ${p.logStripCodes ? "checked" : ""} /> ${t("opt.stripCodes")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="logLineColors" ${p.logLineColors ? "checked" : ""} /> ${t("opt.lineColors")}</label>
      </div>
      <div class="options-group-plain" style="margin-top: 6px;">
        <div class="options-inline-field">
          <label class="options-toggle"><input type="checkbox" data-opt="logTrim" ${p.logTrim ? "checked" : ""} /> ${t("opt.trimLogFilesToColon")}</label>
          <input class="form-input form-input-sm" style="width: 100px; margin: 0 6px;" type="text" data-opt="logTrimSize" value="${escapeHtml(p.logTrimSize)}" />
          <span style="font-size: 12px;">${t("opt.kb")}</span>
        </div>
        <div class="options-inline-field">
          <label class="options-toggle"><input type="checkbox" data-opt="logTimestamp" ${p.logTimestamp ? "checked" : ""} /> ${t("opt.timestampLogsColon")}</label>
          <input class="form-input" style="width: 170px; margin-left: 6px; font-family: monospace;" type="text" data-opt="logTimestampFormat" value="${escapeHtml(p.logTimestampFormat)}" />
        </div>
        <div class="options-inline-field">
          <label class="options-toggle"><input type="checkbox" data-opt="logDateFilenames" ${p.logDateFilenames ? "checked" : ""} /> ${t("opt.dateFilenamesColon")}</label>
          <select class="form-input" style="width: 170px; margin-left: 6px;" data-opt="logDatePeriod">
            <option value="None" ${p.logDatePeriod === "None" ? "selected" : ""}>${t("opt.none")}</option>
            <option value="By Day" ${p.logDatePeriod === "By Day" ? "selected" : ""}>${t("opt.byDay")}</option>
            <option value="By Week" ${p.logDatePeriod === "By Week" ? "selected" : ""}>${t("opt.byWeek")}</option>
            <option value="By Month" ${p.logDatePeriod === "By Month" ? "selected" : ""}>${t("opt.byMonth")}</option>
            <option value="By Year" ${p.logDatePeriod === "By Year" ? "selected" : ""}>${t("opt.byYear")}</option>
          </select>
        </div>
        <div class="options-sub-item">
          <label class="options-toggle"><input type="checkbox" data-opt="logDateExceptStatus" ${p.logDateExceptStatus ? "checked" : ""} /> ${t("opt.exceptStatusWindows")}</label>
        </div>
        <div>
          <label class="options-toggle"><input type="checkbox" data-opt="logIncludeNetwork" ${p.logIncludeNetwork ? "checked" : ""} /> ${t("opt.includeNetwork")}</label>
          <div class="options-sub-item">
            <label class="options-toggle"><input type="checkbox" data-opt="logMakeFolder" ${p.logMakeFolder ? "checked" : ""} /> ${t("opt.makeFolder")}</label>
          </div>
        </div>
      </div>
      <div class="options-field-block" style="margin-top: 10px;">
        <label for="opt-logFolder">${t("opt.logsFolderColon")}</label>
        <input id="opt-logFolder" class="form-input" type="text" data-opt="logFolder" value="${escapeHtml(p.logFolder)}" />
      </div>`;
  }
  if (state.optionsPage === "irc-flood") {
    return `
      <h3>${escapeHtml(optionsPageLabel("irc-flood"))}</h3>
      <div class="options-group-plain">
        <label class="options-toggle"><input type="checkbox" data-opt="floodEnable" ${p.floodEnable ? "checked" : ""} /> ${t("opt.enableFloodProtection")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="floodShowStatusActive" ${p.floodShowStatusActive ? "checked" : ""} /> ${t("opt.showStatusInActiveWindow")}</label>
      </div>
      <div class="options-form-grid" style="grid-template-columns: 140px 80px 1fr; align-items: center; margin-top: 10px;">
        <label>${t("opt.triggerCheckAfterColon")}</label>
        <input class="form-input form-input-sm" type="text" data-opt="floodTriggerBytes" value="${escapeHtml(p.floodTriggerBytes)}" />
        <span>${t("opt.bytes")}</span>
        <label>${t("opt.bufferSizeColon")}</label>
        <input class="form-input form-input-sm" type="text" data-opt="floodBufferSize" value="${escapeHtml(p.floodBufferSize)}" />
        <span>${t("opt.lines")}</span>
        <label>${t("opt.linesPerUserColon")}</label>
        <input class="form-input form-input-sm" type="text" data-opt="floodLinesPerUser" value="${escapeHtml(p.floodLinesPerUser)}" />
        <span>${t("opt.lines")}</span>
        <label>${t("opt.ignoreUserForColon")}</label>
        <input class="form-input form-input-sm" type="text" data-opt="floodIgnoreSeconds" value="${escapeHtml(p.floodIgnoreSeconds)}" />
        <span>${t("opt.seconds")}</span>
      </div>
      <div class="options-group-plain" style="margin-top: 12px;">
        <label class="options-toggle"><input type="checkbox" data-opt="floodLimitCtcp" ${p.floodLimitCtcp ? "checked" : ""} /> ${t("opt.limitCTCPReplies")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="floodLimitWhois" ${p.floodLimitWhois ? "checked" : ""} /> ${t("opt.limitWhoisRequests")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="floodLimitQuery" ${p.floodLimitQuery ? "checked" : ""} /> ${t("opt.limitQueryWindows")}</label>
      </div>
      <div class="options-group-plain" style="margin-top: 10px;">
        <label class="options-toggle"><input type="checkbox" data-opt="floodQueueOp" ${p.floodQueueOp ? "checked" : ""} /> ${t("opt.queueOpCommands")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="floodQueueOwn" ${p.floodQueueOwn ? "checked" : ""} /> ${t("opt.queueOwnMessages")}</label>
      </div>`;
  }
  if (state.optionsPage === "themes") {
    const presets = [
      { id: "modern-fluent-dark", style: "modern-fluent", theme: "dark", bg: "linear-gradient(135deg, #1a1b1e 55%, #fb923c 55%)" },
      { id: "modern-fluent-light", style: "modern-fluent", theme: "light", bg: "linear-gradient(135deg, #fbfbfb 55%, #c2410c 55%)" },
      { id: "fluent-dark", style: "fluent", theme: "dark", bg: "linear-gradient(135deg, #1c1f24 55%, #0078d4 55%)" },
      { id: "fluent-light", style: "fluent", theme: "light", bg: "linear-gradient(135deg, #f3f5f8 55%, #0067c0 55%)" },
      { id: "classic-dark", style: "classic", theme: "dark", bg: "linear-gradient(135deg, #000000 55%, #1f78d1 55%)" },
      { id: "classic-light", style: "classic", theme: "light", bg: "linear-gradient(135deg, #ffffff 55%, #35689d 55%)" },
    ];
    return `
      <h3>${t("opt.themes")}</h3>
      <fieldset class="options-section">
        <legend>${t("opt.themeSwitcher")}</legend>
        <div class="theme-switcher-grid">
          ${presets.map((preset) => {
            const active = activeUiStyle === preset.style && activeTheme === preset.theme;
            return `
              <button type="button" class="theme-card${active ? " is-active" : ""}" data-theme-style="${preset.style}" data-theme-mode="${preset.theme}">
                <span class="theme-swatch" style="background: ${preset.bg};"></span>
                <span>
                  <div class="theme-card-title">${t(`theme.${preset.id}.title`)}</div>
                  <div class="theme-card-sub">${t(`theme.${preset.id}.sub`)}</div>
                </span>
              </button>`;
          }).join("")}
        </div>
        <label class="options-toggle"><input id="options-themes-follow-system" type="checkbox" ${followSystemTheme ? "checked" : ""} /> ${t("opt.followSystemDarkMode")}</label>
      </fieldset>`;
  }
  if (state.optionsPage === "display" || state.optionsPage === "display-options") {
    return `
      <h3>${escapeHtml(optionsPageLabel("display-options"))}</h3>
      <fieldset class="options-section">
        <legend>${t("opt.language")}</legend>
        <div class="options-form-grid">
          <label for="options-language">${t("opt.languageColon")}</label>
          <select id="options-language" class="form-input">
            <option value="auto" ${getLanguageChoice() === "auto" ? "selected" : ""}>${t("opt.languageAuto")}</option>
            ${getAvailableLanguages().map((lang) => `<option value="${lang.code}" ${getLanguageChoice() === lang.code ? "selected" : ""}>${escapeHtml(lang.builtIn ? lang.name : t("opt.languagePercent", { name: lang.name, percent: Math.floor(lang.complete * 100) }))}</option>`).join("")}
          </select>
        </div>
        <div class="options-field-note">${t("opt.languageHint")}</div>
        <div class="options-language-buttons">
          <button type="button" class="btn" id="options-language-import" ${isTauri ? "" : "disabled"}>${t("opt.languageImport")}</button>
          <button type="button" class="btn" id="options-language-template" ${isTauri ? "" : "disabled"}>${t("opt.languageTemplate")}</button>
          ${getAvailableLanguages().some((l) => !l.builtIn && l.code === getLanguage()) ? `<button type="button" class="btn" id="options-language-remove">${t("opt.languageRemove")}</button>` : ""}
        </div>
        ${state.languageNotice ? `<div class="options-field-note">${escapeHtml(state.languageNotice)}</div>` : ""}
      </fieldset>
      <fieldset class="options-section">
        <label class="options-toggle"><input id="options-follow-system" type="checkbox" ${followSystemTheme ? "checked" : ""} /> ${t("opt.followWindowsDarkMode")}</label>
        <label class="options-toggle"><input id="options-dark-mode" type="checkbox" ${activeTheme === "dark" ? "checked" : ""} ${followSystemTheme ? "disabled" : ""} /> ${t("opt.darkMode")}</label>
        <label class="options-toggle"><input id="options-show-nicklist" type="checkbox" ${state.showNicklist ? "checked" : ""} /> ${t("opt.showNickList")}</label>
        <label class="options-toggle"><input id="options-show-nicklist-avatars" type="checkbox" ${state.showNicklistAvatars ? "checked" : ""} /> ${t("opt.showNicklistAvatars")}</label>
        <label class="options-toggle"><input id="options-show-chat-avatars" type="checkbox" ${state.showChatAvatars ? "checked" : ""} /> ${t("opt.showChatAvatars")}</label>
        <label class="options-toggle"><input id="options-log-columns" type="checkbox" ${state.logColumns ? "checked" : ""} /> ${t("opt.logColumns")}</label>
        <label class="options-toggle"><input id="options-show-switchbar" type="checkbox" ${state.showSwitchbar ? "checked" : ""} /> ${t("opt.showSwitchbar")}</label>
        <label class="options-toggle"><input id="options-show-server-badges" type="checkbox" ${state.showServerBadges ? "checked" : ""} /> ${t("opt.showServerBadges")}</label>
        <label class="options-toggle"><input id="options-show-channel-badges" type="checkbox" ${state.showChannelBadges ? "checked" : ""} /> ${t("opt.showChannelBadges")}</label>
        <label class="options-toggle"><input type="checkbox" data-opt="minimizeToTray" ${p.minimizeToTray ? "checked" : ""} /> ${t("opt.minimizeToTray")}</label>
      </fieldset>
      <fieldset class="options-section">
        <label class="options-toggle"><input type="checkbox" data-opt="optimizeRemoteGui" ${p.optimizeRemoteGui ? "checked" : ""} /> ${t("opt.optimizeRemoteGui")}</label>
        <div class="options-section-note">${t("opt.optimizeRemoteGuiHint")}</div>
      </fieldset>`;
  }
  if (state.optionsPage === "display-colors") {
    return `
      <h3>${escapeHtml(optionsPageLabel("display-colors"))}</h3>
      <fieldset class="options-section">
        <legend>${t("opt.colorSchemes")}</legend>
        <p style="font-size:12px; margin-bottom:12px;">${t("opt.configureColorsForChatMessagesEventsNicknameList")}</p>
        <div style="display:flex; align-items:center; gap:10px; margin-bottom:14px;">
          <button type="button" class="btn btn-primary" id="btn-open-colors-modal">${t("opt.openColorsDialogAltKDots")}</button>
        </div>
        <div style="font-size:11px; color:var(--dim);">${t("opt.activeSchemeColon")} <strong id="lbl-active-scheme">${escapeHtml(getActiveSchemeName())}</strong></div>
      </fieldset>`;
  }
  if (state.optionsPage === "display-rss") {
    return `
      <h3>${escapeHtml(optionsPageLabel("display-rss"))}</h3>
      <fieldset class="options-section">
        <legend>${t("opt.toolbarNewsTicker")}</legend>
        <label class="options-toggle">
          <input type="checkbox" data-opt="rssEnabled" ${p.rssEnabled ? "checked" : ""} />
          Enable RSS news ticker in toolbar
        </label>
        <div style="margin: 10px 0 4px; font-size: 11px; color: var(--dim);">
          Feed URLs (RSS 2.0 or Atom, one URL per line):
        </div>
        <textarea data-opt="rssUrls" class="form-input" rows="5" spellcheck="false" style="width: 100%; box-sizing: border-box; font-family: var(--font-mono); font-size: 11px; resize: vertical;">${escapeHtml(p.rssUrls || "")}</textarea>
        <div class="options-form-grid" style="grid-template-columns: 120px 1fr; margin-top: 10px;">
          <label for="opt-rssCount">${t("opt.headlinesPerSetColon")}</label>
          <select id="opt-rssCount" data-opt="rssCount" class="form-input form-input-sm" style="width: 140px;">
            ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `<option value="${n}" ${String(p.rssCount || "3") === String(n) ? "selected" : ""}>${n}</option>`).join("")}
          </select>

          <label for="opt-rssMode">${t("opt.tickerColon")}</label>
          <select id="opt-rssMode" data-opt="rssMode" class="form-input form-input-sm" style="width: 140px;">
            <option value="fixed" ${p.rssMode !== "scroll" ? "selected" : ""}>${t("opt.fixedSet")}</option>
            <option value="scroll" ${p.rssMode === "scroll" ? "selected" : ""}>${t("opt.scrolling")}</option>
          </select>

          <label for="opt-rssInterval">${t("opt.refreshIntervalColon")}</label>
          <select id="opt-rssInterval" data-opt="rssInterval" class="form-input form-input-sm" style="width: 140px;">
            <option value="5" ${p.rssInterval === "5" ? "selected" : ""}>${t("opt.5Minutes")}</option>
            <option value="15" ${p.rssInterval === "15" || !p.rssInterval ? "selected" : ""}>${t("opt.15Minutes")}</option>
            <option value="30" ${p.rssInterval === "30" ? "selected" : ""}>${t("opt.30Minutes")}</option>
            <option value="60" ${p.rssInterval === "60" ? "selected" : ""}>${t("opt.60Minutes")}</option>
          </select>
        </div>
        <div style="margin-top: 14px; display: flex; align-items: center; gap: 8px;">
          <button type="button" class="btn btn-secondary" id="btn-rss-fetch-now">${t("opt.refreshFeedsNow")}</button>
          <span id="rss-options-status" style="font-size: 11px; color: var(--dim);">${escapeHtml(rssManager.statusText || "")}</span>
        </div>
      </fieldset>`;
  }
  if (state.optionsPage === "mouse") {
    const row = (spec) => `
        <label class="options-field">
          <span>${escapeHtml(t(spec.labelKey))}:</span>
          <input class="form-input" type="text" maxlength="200" spellcheck="false" data-mouse-target="${spec.id}" value="${escapeHtml(readMouseDblclick(spec.id))}" />
          ${spec.used ? "" : `<span class="options-field-note">${t("opt.notUsedByFerricYet")}</span>`}
        </label>`;
    const byId = (id) => MOUSE_DBLCLICK_TARGETS.find((target) => target.id === id);
    return `
      <h3>${t("opt.mouse")}</h3>
      <fieldset class="options-section">
        <legend>${t("opt.commandToPerformWhenDoubleClickingInAWindowColon")}</legend>
        ${["status", "query", "channel", "message"].map((id) => row(byId(id))).join("")}
      </fieldset>
      <fieldset class="options-section">
        <legend>${t("opt.commandToPerformWhenDoubleClickingOnANicknameColon")}</legend>
        ${["nicklist", "notify"].map((id) => row(byId(id))).join("")}
      </fieldset>
      <p class="options-page-empty">Ferric supports query, whois, join and part with one argument: $nick, $chan or $network. Script identifiers such as $$1 are not supported here yet.</p>`;
  }
  if (state.optionsPage === "mouse-drop") {
    return `
      <h3>${escapeHtml(optionsPageLabel("mouse-drop"))}</h3>
      <fieldset class="options-section">
        <legend>${t("opt.dropCommandRules")}</legend>
        <label class="options-toggle"><input type="radio" name="drop-mode" value="normal" ${selectedDropRules === "normal" ? "checked" : ""} /> ${t("opt.noModifier")}</label>
        <label class="options-toggle"><input type="radio" name="drop-mode" value="shift" ${selectedDropRules === "shift" ? "checked" : ""} /> ${t("opt.shift")}</label>
        <textarea id="options-drop-rules" class="form-input" rows="6" spellcheck="false" aria-label="${escapeHtml(t("opt.dropCommandRules"))}">${escapeHtml(readDropRules(selectedDropRules))}</textarea>
      </fieldset>
      <p class="options-page-empty">${t("opt.rulesAreSavedButFileDropCommandsAreNotSupportedY")}</p>`;
  }
  return `<h3>${escapeHtml(optionsPageLabel(state.optionsPage))}</h3><p class="options-page-empty">${t("opt.notAvailableInFerricYet")}</p>`;
}

function openOptionsModal(initialPage = null) {
  if (isServerManagerOpen()) closeServerManager();
  pendingOptions = { ...appOptions };
  optionsSubdialog = null;
  if (initialPage) {
    state.optionsPage = initialPage;
  } else if (!state.optionsPage) {
    state.optionsPage = "connect-options";
  }
  dismissSlotDialogs();
  state.showOptionsModal = true;
  state.showNotesModal = false;
  state.showConnectModal = false;
  clearFishDialog();
  renderModal();
}

function closeOptionsModal() {
  state.showOptionsModal = false;
  optionsSubdialog = null;
  renderModal();
}

function renderOptionsSubmodal() {
  if (!optionsSubdialog) return "";
  const p = pendingOptions;
  if (optionsSubdialog === "Perform") {
    return `
      <div class="options-submodal-overlay" id="options-submodal-backdrop">
        <div class="options-submodal-card" role="dialog" aria-modal="true" aria-labelledby="submodal-title">
          <div class="options-submodal-header" id="submodal-title">${t("opt.performOnConnect")}</div>
          <div class="options-submodal-body">
            <div style="margin-bottom:8px;">
              <label class="options-toggle"><input type="checkbox" id="sub-performEnabled" ${p.performEnabled !== false ? "checked" : ""} /> ${t("opt.enablePerformOnConnect")}</label>
            </div>
            <div style="margin-bottom:4px; font-size:11px; color:var(--dim);">${t("opt.commandsToExecuteWhenConnectedColon")}</div>
            <textarea id="sub-performCommands" class="form-input" rows="6" style="width:100%; box-sizing:border-box;">${escapeHtml(p.performCommands || "")}</textarea>
          </div>
          <div class="options-submodal-actions">
            <button type="button" class="btn btn-primary" id="submodal-ok">${t("common.ok")}</button>
            <button type="button" class="btn btn-secondary" id="submodal-cancel">${t("common.cancel")}</button>
          </div>
        </div>
      </div>`;
  }
  if (optionsSubdialog === "Retry") {
    return `
      <div class="options-submodal-overlay" id="options-submodal-backdrop">
        <div class="options-submodal-card" role="dialog" aria-modal="true" aria-labelledby="submodal-title">
          <div class="options-submodal-header" id="submodal-title">${t("opt.connectionRetry")}</div>
          <div class="options-submodal-body">
            <div class="options-form-grid" style="grid-template-columns: 100px 1fr;">
              <label for="sub-retryCount">${t("opt.retryCountColon")}</label>
              <input id="sub-retryCount" class="form-input form-input-sm" type="text" value="${escapeHtml(p.retryCount || "10")}" />
              <label for="sub-retryDelay">${t("opt.delaySecondsColon")}</label>
              <input id="sub-retryDelay" class="form-input form-input-sm" type="text" value="${escapeHtml(p.retryDelay || "30")}" />
            </div>
          </div>
          <div class="options-submodal-actions">
            <button type="button" class="btn btn-primary" id="submodal-ok">${t("common.ok")}</button>
            <button type="button" class="btn btn-secondary" id="submodal-cancel">${t("common.cancel")}</button>
          </div>
        </div>
      </div>`;
  }
  if (optionsSubdialog === "SSL") {
    return `
      <div class="options-submodal-overlay" id="options-submodal-backdrop">
        <div class="options-submodal-card" role="dialog" aria-modal="true" aria-labelledby="submodal-title">
          <div class="options-submodal-header" id="submodal-title">${t("opt.sslConfiguration")}</div>
          <div class="options-submodal-body">
            <div class="options-group-plain">
              <label class="options-toggle"><input type="checkbox" id="sub-sslRejectInvalid" ${p.sslRejectInvalid ? "checked" : ""} /> ${t("opt.rejectInvalidCertificates")}</label>
              <label class="options-toggle"><input type="checkbox" id="sub-sslAllowSelfSigned" ${p.sslAllowSelfSigned !== false ? "checked" : ""} /> ${t("opt.allowSelfSignedCertificates")}</label><div style="font-size:12px; opacity:0.7; margin-top:4px;">${t("opt.onTheCertificateIsStillCheckedValidityPeriodHost")}</div>
            </div>
          </div>
          <div class="options-submodal-actions">
            <button type="button" class="btn btn-primary" id="submodal-ok">${t("common.ok")}</button>
            <button type="button" class="btn btn-secondary" id="submodal-cancel">${t("common.cancel")}</button>
          </div>
        </div>
      </div>`;
  }
  if (optionsSubdialog === "Ports") {
    return `
      <div class="options-submodal-overlay" id="options-submodal-backdrop">
        <div class="options-submodal-card" role="dialog" aria-modal="true" aria-labelledby="submodal-title">
          <div class="options-submodal-header" id="submodal-title">${t("opt.portConfiguration")}</div>
          <div class="options-submodal-body">
            <div style="font-size:12px; margin-bottom:4px;">${t("opt.defaultPortColon")}</div>
            <input id="sub-defaultPort" class="form-input" type="text" value="${escapeHtml(p.defaultPort || "6667")}" />
            <div style="font-size:11px; color:var(--dim); margin-top:6px;">${t("opt.standardPorts6667PlainText6697SSL")}</div>
          </div>
          <div class="options-submodal-actions">
            <button type="button" class="btn btn-primary" id="submodal-ok">${t("common.ok")}</button>
            <button type="button" class="btn btn-secondary" id="submodal-cancel">${t("common.cancel")}</button>
          </div>
        </div>
      </div>`;
  }
  if (optionsSubdialog === "Events") {
    return `
      <div class="options-submodal-overlay" id="options-submodal-backdrop">
        <div class="options-submodal-card" role="dialog" aria-modal="true" aria-labelledby="submodal-title">
          <div class="options-submodal-header" id="submodal-title">${t("opt.ircEvents")}</div>
          <div class="options-submodal-body">
            <div class="options-group-plain">
              <label class="options-toggle"><input type="checkbox" id="sub-eventsSound" ${p.eventsSound ? "checked" : ""} /> ${t("opt.playSoundForQueryMessages")}</label>
              <label class="options-toggle"><input type="checkbox" id="sub-eventsFlash" ${p.eventsFlash ? "checked" : ""} /> ${t("opt.flashIconOnActivity")}</label>
            </div>
          </div>
          <div class="options-submodal-actions">
            <button type="button" class="btn btn-primary" id="submodal-ok">${t("common.ok")}</button>
            <button type="button" class="btn btn-secondary" id="submodal-cancel">${t("common.cancel")}</button>
          </div>
        </div>
      </div>`;
  }
  if (optionsSubdialog === "LoggingOptions") {
    return `
      <div class="options-submodal-overlay" id="options-submodal-backdrop">
        <div class="options-submodal-card" role="dialog" aria-modal="true" aria-labelledby="submodal-title">
          <div class="options-submodal-header" id="submodal-title">${t("opt.automaticLogReloadOptions")}</div>
          <div class="options-submodal-body">
            <div style="font-weight:600; margin-bottom:6px;">${t("opt.logColon")}</div>
            <div class="options-group-plain">
              <label class="options-toggle"><input type="checkbox" id="sub-logChannel" ${p.logChannel !== false ? "checked" : ""} /> ${t("opt.channel")}</label>
              <label class="options-toggle"><input type="checkbox" id="sub-logQuery" ${p.logQuery !== false ? "checked" : ""} /> ${t("opt.chatPrivateMessages")}</label>
              <label class="options-toggle"><input type="checkbox" id="sub-logStatus" ${p.logStatus !== false ? "checked" : ""} /> ${t("opt.status")}</label>
            </div>
            <div style="font-weight:600; margin: 10px 0 6px;">${t("opt.reloadColon")}</div>
            <div class="options-group-plain">
              <label class="options-toggle"><input type="checkbox" id="sub-reloadLogChannel" ${p.reloadLogChannel ? "checked" : ""} /> ${t("opt.channel")}</label>
              <label class="options-toggle"><input type="checkbox" id="sub-reloadLogQuery" ${p.reloadLogQuery !== false ? "checked" : ""} /> ${t("opt.chatPrivateMessages")}</label>
            </div>
            <div class="options-inline-field" style="margin-top:6px;">
              <span>${t("opt.linesToReloadColon")}</span>
              <input id="sub-reloadLines" class="form-input form-input-sm" type="text" value="${escapeHtml(p.reloadLines || "100")}" />
            </div>
          </div>
          <div class="options-submodal-actions">
            <button type="button" class="btn btn-primary" id="submodal-ok">${t("common.ok")}</button>
            <button type="button" class="btn btn-secondary" id="submodal-cancel">${t("common.cancel")}</button>
          </div>
        </div>
      </div>`;
  }
  return "";
}

function renderOptionsModal() {
  const container = document.getElementById("modal-container");
  if (!container) return;

  // Every click redraws the dialog; tree and page stay where they were scrolled to.
  const treeTop = container.querySelector(".options-tree")?.scrollTop || 0;
  const oldPage = container.querySelector(".options-page");
  const pageTop = oldPage?.dataset.shown === state.optionsPage ? oldPage.scrollTop : 0;

  container.innerHTML = `
    <div class="modal-overlay" id="options-modal-backdrop">
      <div class="modal-card options-dialog" role="dialog" aria-modal="true" aria-labelledby="options-title">
        <div class="modal-title" id="options-title">${t("opt.options")}</div>
        <div class="options-body">
          <aside class="options-sidebar">
            <div class="options-tree-heading">${t("opt.categoryColon")}</div>
            <nav class="options-tree" aria-label="${escapeHtml(t("opt.optionCategories"))}">${renderOptionsTree()}</nav>
          </aside>
          <div class="options-page" data-shown="${state.optionsPage}">${renderOptionsPage()}</div>
        </div>
        <div class="options-dialog-actions">
          <button id="options-ok" class="btn btn-primary" type="button">${t("common.ok")}</button>
          <button id="options-cancel" class="btn btn-secondary" type="button">${t("common.cancel")}</button>
          <button id="options-help" class="btn btn-secondary" type="button">${t("opt.help")}</button>
        </div>
      </div>
      ${renderOptionsSubmodal()}
    </div>
  `;
  container.querySelector(".options-tree").scrollTop = treeTop;
  container.querySelector(".options-page").scrollTop = pageTop;

  // Bind subdialog buttons
  container.querySelectorAll("[data-subdialog]").forEach((btn) => {
    btn.addEventListener("click", () => {
      optionsSubdialog = btn.dataset.subdialog;
      renderOptionsModal();
    });
  });

  // Bind submodal actions
  document.getElementById("submodal-cancel")?.addEventListener("click", () => {
    optionsSubdialog = null;
    renderOptionsModal();
  });
  document.getElementById("submodal-ok")?.addEventListener("click", () => {
    if (optionsSubdialog === "Perform") {
      pendingOptions.performEnabled = document.getElementById("sub-performEnabled")?.checked ?? true;
      pendingOptions.performCommands = document.getElementById("sub-performCommands")?.value ?? "";
    } else if (optionsSubdialog === "Retry") {
      pendingOptions.retryCount = document.getElementById("sub-retryCount")?.value ?? "10";
      pendingOptions.retryDelay = document.getElementById("sub-retryDelay")?.value ?? "30";
    } else if (optionsSubdialog === "SSL") {
      pendingOptions.sslRejectInvalid = document.getElementById("sub-sslRejectInvalid")?.checked ?? false;
      pendingOptions.sslAllowSelfSigned = document.getElementById("sub-sslAllowSelfSigned")?.checked ?? true;
    } else if (optionsSubdialog === "Ports") {
      pendingOptions.defaultPort = document.getElementById("sub-defaultPort")?.value ?? "6667";
    } else if (optionsSubdialog === "Events") {
      pendingOptions.eventsSound = document.getElementById("sub-eventsSound")?.checked ?? false;
      pendingOptions.eventsFlash = document.getElementById("sub-eventsFlash")?.checked ?? false;
    } else if (optionsSubdialog === "LoggingOptions") {
      pendingOptions.logChannel = document.getElementById("sub-logChannel")?.checked ?? true;
      pendingOptions.logQuery = document.getElementById("sub-logQuery")?.checked ?? true;
      pendingOptions.logStatus = document.getElementById("sub-logStatus")?.checked ?? true;
      pendingOptions.reloadLogChannel = document.getElementById("sub-reloadLogChannel")?.checked ?? false;
      pendingOptions.reloadLogQuery = document.getElementById("sub-reloadLogQuery")?.checked ?? true;
      pendingOptions.reloadLines = document.getElementById("sub-reloadLines")?.value ?? "100";
    }
    optionsSubdialog = null;
    renderOptionsModal();
  });

  // Bind OK, Cancel, Help
  document.getElementById("options-ok")?.addEventListener("click", () => {
    saveAppOptions(pendingOptions);
    closeOptionsModal();
  });
  document.getElementById("options-cancel")?.addEventListener("click", () => {
    pendingOptions = { ...appOptions };
    closeOptionsModal();
  });
  document.getElementById("options-help")?.addEventListener("click", () => {
    // Show brief help note in the dialog or status
    const pageName = optionsPageLabel(state.optionsPage);
    window.alert(t("opt.helpText", { page: pageName }));
  });

  // Bind all data-opt inputs to pendingOptions
  container.querySelectorAll("[data-opt]").forEach((el) => {
    const key = el.dataset.opt;
    const update = () => {
      if (el.type === "checkbox") {
        pendingOptions[key] = el.checked;
      } else if (el.type === "radio") {
        if (el.checked) pendingOptions[key] = el.value;
      } else {
        pendingOptions[key] = el.value;
      }
    };
    el.addEventListener("input", update);
    el.addEventListener("change", update);
    // The timestamp format takes color codes too, so Ctrl+K opens the color index here as well.
    if (key === "timestampFormat") {
      el.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === "KeyK") {
          e.preventDefault();
          openChatColorPopup(el);
        }
      });
    }
  });

  // Password visibility toggle
  const pwToggle = container.querySelector("#btn-toggle-proxy-pw");
  const pwInput = container.querySelector("#opt-proxyPassword");
  if (pwToggle && pwInput) {
    pwToggle.addEventListener("click", () => {
      pwInput.type = pwInput.type === "password" ? "text" : "password";
    });
  }

  // Themes & Display page hooks
  container.querySelectorAll("[data-theme-style]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const style = btn.dataset.themeStyle;
      const mode = btn.dataset.themeMode;
      if (followSystemTheme) {
        followSystemTheme = false;
        try { localStorage.setItem(FOLLOW_SYSTEM_THEME_STORAGE_KEY, "off"); } catch { }
      }
      applyUiStyle(style);
      applyTheme(mode);
      renderOptionsModal();
    });
  });
  // The language applies at once: setLanguage redraws the whole interface, this dialog included.
  document.getElementById("options-language")?.addEventListener("change", (event) => {
    state.languageNotice = "";
    setLanguage(event.target.value);
  });
  document.getElementById("options-language-import")?.addEventListener("click", () => void importLanguageFile());
  document.getElementById("options-language-template")?.addEventListener("click", async () => {
    try {
      const path = await invoke("export_language_template", { text: languageTemplate() });
      state.languageNotice = t("opt.languageTemplateSaved", { path });
    } catch (err) {
      state.languageNotice = translateBackend(err);
    }
    renderOptionsModal();
  });
  document.getElementById("options-language-remove")?.addEventListener("click", async () => {
    const code = getLanguage();
    if (!window.confirm(t("opt.languageRemoveConfirm", { name: getAvailableLanguages().find((l) => l.code === code)?.name || code }))) return;
    try {
      await invoke("remove_language_file", { code });
      unregisterLocale(code);
      state.languageNotice = t("opt.languageRemoved");
    } catch (err) {
      state.languageNotice = translateBackend(err);
    }
    renderOptionsModal();
  });
  document.getElementById("options-themes-follow-system")?.addEventListener("change", (event) => {
    followSystemTheme = event.target.checked;
    try { localStorage.setItem(FOLLOW_SYSTEM_THEME_STORAGE_KEY, followSystemTheme ? "on" : "off"); } catch { }
    applyTheme(followSystemTheme ? systemThemeName() : readThemePreference(), false);
    renderOptionsModal();
  });
  container.querySelector("#btn-open-colors-modal")?.addEventListener("click", () => {
    closeOptionsModal();
    openColorsModal();
  });
  document.getElementById("options-dark-mode")?.addEventListener("change", (event) => {
    applyTheme(event.target.checked ? "dark" : "light");
  });
  document.getElementById("options-follow-system")?.addEventListener("change", (event) => {
    followSystemTheme = event.target.checked;
    try {
      localStorage.setItem(FOLLOW_SYSTEM_THEME_STORAGE_KEY, followSystemTheme ? "on" : "off");
    } catch { }
    applyTheme(followSystemTheme ? systemThemeName() : readThemePreference(), false);
    syncDarkModeCheckbox();
  });
  document.getElementById("options-show-nicklist")?.addEventListener("change", (event) => {
    state.showNicklist = event.target.checked;
    render();
  });
  document.getElementById("options-show-nicklist-avatars")?.addEventListener("change", (event) => {
    state.showNicklistAvatars = event.target.checked;
    rendered.nickSrc = null;
    saveViewFlag("showNicklistAvatars");
    render();
  });
  document.getElementById("options-log-columns")?.addEventListener("change", (event) => {
    state.logColumns = event.target.checked;
    clearRowCaches();
    saveViewFlag("logColumns");
    render();
  });
  document.getElementById("options-show-chat-avatars")?.addEventListener("change", (event) => {
    state.showChatAvatars = event.target.checked;
    clearRowCaches();
    saveViewFlag("showChatAvatars");
    render();
  });
  document.getElementById("options-show-switchbar")?.addEventListener("change", (event) => {
    state.showSwitchbar = event.target.checked;
    try {
      localStorage.setItem(SWITCHBAR_STORAGE_KEY, state.showSwitchbar ? "on" : "off");
    } catch { }
    render();
  });
  document.getElementById("options-show-server-badges")?.addEventListener("change", (event) => {
    state.showServerBadges = event.target.checked;
    saveViewFlag("showServerBadges");
    render();
  });
  document.getElementById("options-show-channel-badges")?.addEventListener("change", (event) => {
    state.showChannelBadges = event.target.checked;
    saveViewFlag("showChannelBadges");
    render();
  });

  // Mouse double-click targets
  document.querySelectorAll("[data-mouse-target]").forEach((el) => {
    el.addEventListener("input", () => saveMouseDblclick(el.dataset.mouseTarget, el.value));
  });

  // Drop rules
  const dropRules = document.getElementById("options-drop-rules");
  if (dropRules) {
    dropRules.addEventListener("input", () => {
      try { localStorage.setItem(DROP_RULES_PREFIX + selectedDropRules, dropRules.value); } catch { }
    });
    document.querySelectorAll('input[name="drop-mode"]').forEach((el) => {
      el.addEventListener("change", () => {
        selectedDropRules = el.value;
        dropRules.value = readDropRules(selectedDropRules);
      });
    });
  }

  // RSS manual refresh button
  const btnRssNow = container.querySelector("#btn-rss-fetch-now");
  if (btnRssNow) {
    btnRssNow.addEventListener("click", async () => {
      container.querySelectorAll("[data-opt]").forEach((el) => {
        const key = el.dataset.opt;
        if (el.type === "checkbox") pendingOptions[key] = el.checked;
        else if (el.type === "radio") { if (el.checked) pendingOptions[key] = el.value; }
        else pendingOptions[key] = el.value;
      });
      appOptions.rssUrls = pendingOptions.rssUrls;
      appOptions.rssEnabled = pendingOptions.rssEnabled;
      appOptions.rssCount = pendingOptions.rssCount;
      appOptions.rssMode = pendingOptions.rssMode;
      appOptions.rssInterval = pendingOptions.rssInterval;
      writeJsonSetting(OPTIONS_STORAGE_KEY, withoutSecrets(appOptions));
      await rssManager.fetchAll(true);
    });
  }

  // Tree category click & toggle handlers
  document.querySelectorAll(".options-tree [data-page]").forEach((el) => {
    el.addEventListener("click", () => {
      state.optionsPage = el.dataset.page;
      renderOptionsModal();
    });
  });
  document.querySelectorAll(".options-tree [data-toggle]").forEach((el) => {
    el.addEventListener("click", (event) => {
      event.stopPropagation();
      const id = el.dataset.toggle;
      state.optionsOpen[id] = state.optionsOpen[id] === false;
      renderOptionsModal();
    });
  });
}

// "CBC" for a key with the cbc: prefix, else "ECB".
function fishKeyMode(key) {
  return /^cbc:/i.test(key || "") ? "CBC" : "ECB";
}

// The keys the search text and the mode filter let through.
function filteredFishKeys() {
  const q = (state.fishSearchQuery || "").toLowerCase().trim();
  return state.fishKeysList.filter((item) =>
    (!q || item.target.toLowerCase().includes(q) || item.section.toLowerCase().includes(q))
    && (!state.fishModeFilter || fishKeyMode(item.key) === state.fishModeFilter));
}

function fishRowsHtml(filtered) {
  if (filtered.length === 0) {
    return `<tr><td colspan="5" style="text-align:center; padding:20px; color:var(--text-dim);">${t("fishm.noMatch")}</td></tr>`;
  }
  return filtered.map((item) => `
    <tr data-target="${escapeHtml(item.target)}" data-section="${escapeHtml(item.section)}">
      <td>
        <span style="color:var(--accent); font-weight:700;">${escapeHtml(item.section)}</span>
      </td>
      <td><span class="fish-mode-badge">${fishKeyMode(item.key)}</span></td>
      <td>
        <span class="key-code" data-key="${escapeHtml(item.key)}" title="${escapeHtml(t("fishm.reveal"))}">••••••••••••</span>
      </td>
      <td style="color:var(--text-muted); font-size:11px;">${escapeHtml(item.date || "-")}</td>
      <td style="text-align:right; white-space:nowrap;">
        <button class="btn-icon-sm btn-edit-entry" data-target="${escapeHtml(item.target)}" data-key="${escapeHtml(item.key)}" title="${escapeHtml(t("fishm.editInForm"))}">${t("fishm.edit")}</button>
        <button class="btn-icon-sm btn-copy-entry" data-key="${escapeHtml(item.key)}" title="${escapeHtml(t("fishm.copyKey"))}">${t("fishm.copy")}</button>
        <button class="btn-icon-sm btn-icon-danger btn-del-entry" data-target="${escapeHtml(item.section)}" title="${escapeHtml(t("fishm.deleteKey"))}">${t("fishm.delete")}</button>
      </td>
    </tr>`).join("");
}

// The system open dialog. Outside the app there is no dialog plugin, so the path is typed.
async function pickIniFile(title, defaultPath) {
  if (!isTauri) return askText(title, { value: defaultPath || "" });
  const picked = await invoke("plugin:dialog|open", {
    options: {
      title,
      defaultPath: defaultPath || null,
      multiple: false,
      directory: false,
      filters: [{ name: "INI", extensions: ["ini"] }],
    },
  });
  return typeof picked === "string" && picked ? picked : null;
}

// Import blow.ini…: counts the file's keys first, then stores them in ferric.db and offers to delete
// the file, which holds the keys in plain text.
async function importBlowIni() {
  try {
    const own = await invoke("import_blow_ini", { path: null, apply: false, overwrite: false, remove: false }).catch(() => null);
    const path = await pickIniFile(t("fishm.importAsk"), own?.path || "");
    if (!path) return;
    const report = await invoke("import_blow_ini", { path, apply: false, overwrite: false, remove: false });
    if (report.total === 0) {
      window.alert(t("fishm.importEmpty", { path: report.path }));
      return;
    }
    const summary = t("fishm.importSummary", report)
      + (report.unreadable ? `
${t("fishm.importUnreadable", { count: report.unreadable })}` : "");
    if (!window.confirm(`${summary}\n\n${t("fishm.importQuestion")}`)) return;
    const overwrite = report.different > 0
      && window.confirm(t("fishm.importOverwrite", { count: report.different }));
    let done = await invoke("import_blow_ini", { path, apply: true, overwrite, remove: false });
    const allStored = (overwrite || done.different === 0) && !done.unreadable;
    if (allStored && window.confirm(t("fishm.importDelete", { path: done.path }))) {
      done = await invoke("import_blow_ini", { path, apply: true, overwrite, remove: true });
    }
    await refreshFishDialog();
    if (!state.showFishModal) return;
    renderFishModal();
    const statusEl = document.getElementById("fish-quick-status");
    if (statusEl) statusEl.textContent = t(done.removed ? "fishm.importedDeleted" : "fishm.imported", { count: done.added });
  } catch (e) {
    window.alert(t("fishm.importFailed", { error: translateBackend(e) }));
  }
}

function renderFishModal() {
  if (!state.showFishModal) return;
  const container = document.getElementById("modal-container");
  if (!container) return;

  const filtered = filteredFishKeys();
  const totalCount = state.fishKeysList.length;
  const cbcCount = state.fishKeysList.filter((item) => fishKeyMode(item.key) === "CBC").length;

  container.innerHTML = `
    <div class="modal-overlay" id="fish-modal-backdrop">
      <div class="fish-modal-card">
        <div class="fish-modal-header">
          <div style="display:flex; align-items:center; gap:10px;">
            <span class="fish-modal-mark">FiSH</span>
            <div>
              <div class="fish-modal-title">${t("fishm.title")}</div>
              <div class="fish-modal-path">
                ${t("fishm.path")}
              </div>
            </div>
          </div>
          <button id="btn-fish-close" class="btn-icon-sm" style="font-size:16px; width:28px; height:28px; display:flex; align-items:center; justify-content:center;">✕</button>
        </div>

        <div class="fish-modal-body">
          <!-- Quick Set Section -->
          <div class="fish-section">
            <div class="fish-section-title">
              <span>${t("fishm.quickTitle")}</span>
              <span id="fish-quick-status" style="font-size:11px; font-weight:600; text-transform:none; color:${state.quickKey ? 'var(--accent)' : 'var(--text-muted)'};">
                ${state.quickTarget ? (state.quickKey ? t("fishm.keyConfigured", { mode: state.quickFishMode.toUpperCase() }) : t("fishm.noKey")) : ''}
              </span>
            </div>

            <div class="fish-quick-form">
              <div>
                <label class="form-label">${t("fishm.target")}</label>
                <input id="quick-target-input" class="form-input" style="font-family:var(--font-mono);" placeholder="${escapeHtml(t("fishm.targetPh"))}" value="${escapeHtml(state.quickTarget)}" />
              </div>

              <div>
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                  <label class="form-label" style="margin-bottom:0;">${t("fishm.blowfishKey")}</label>
                  <div style="display:flex; gap:6px;">
                    <button id="btn-toggle-key-vis" class="btn-icon-sm" title="${escapeHtml(t("fishm.showHideKey"))}">${t("fishm.show")}</button>
                    <button id="btn-gen-key" class="btn-icon-sm" title="${escapeHtml(t("fishm.genKey"))}">${t("fishm.random")}</button>
                  </div>
                </div>
                <input id="quick-key-input" type="password" class="form-input" style="font-family:var(--font-mono);" placeholder="${escapeHtml(t("fishm.keyPh"))}" value="${escapeHtml(state.quickKey)}" />
                <label class="form-label" for="quick-fish-mode" style="margin-top:10px;">${t("fishm.mode")}</label>
                <select id="quick-fish-mode" class="form-input">
                  <option value="cbc" ${state.quickFishMode === "cbc" ? "selected" : ""}>${t("fishm.cbc")}</option>
                  <option value="ecb" ${state.quickFishMode === "ecb" ? "selected" : ""}>${t("fishm.ecb")}</option>
                </select>
              </div>

              <div style="display:flex; gap:6px;">
                <button id="btn-save-quick-key" class="btn btn-primary" style="white-space:nowrap; padding:8px 14px;">${t("fishm.saveKey")}</button>
                ${state.quickKey ? `<button id="btn-del-quick-key" class="btn btn-danger" style="white-space:nowrap; padding:8px 10px;" title="${escapeHtml(t("fishm.deleteKey"))}">${t("fishm.delete")}</button>` : ''}
              </div>
            </div>
          </div>

          <!-- All Keys Browser -->
          <div class="fish-section" style="flex:1; display:flex; flex-direction:column; min-height:0;">
            <div class="fish-section-title">
              <span>${t("fishm.allKeysModes", { count: totalCount, cbc: cbcCount, ecb: totalCount - cbcCount })}</span>
              <span style="font-size:11px; color:var(--text-muted); text-transform:none; display:flex; align-items:center; gap:8px;">
                ${t("fishm.showing", { shown: filtered.length, total: totalCount })}
                <button id="btn-fish-import" class="btn-icon-sm" type="button" title="${escapeHtml(t("fishm.importTitle"))}">${t("fishm.importButton")}</button>
              </span>
            </div>

            <div style="margin-bottom: 10px; display:flex; gap:8px;">
              <input id="fish-search-input" class="form-input" placeholder="${escapeHtml(t("fishm.searchPh"))}" value="${escapeHtml(state.fishSearchQuery)}" style="font-family:var(--font-mono); font-size:12px; flex:1;" />
              <select id="fish-mode-filter" class="form-input" style="width:auto;" title="${escapeHtml(t("fishm.modeTitle"))}">
                <option value="" ${!state.fishModeFilter ? "selected" : ""}>${t("fishm.modeAll")}</option>
                <option value="CBC" ${state.fishModeFilter === "CBC" ? "selected" : ""}>${t("fishm.modeCbc")}</option>
                <option value="ECB" ${state.fishModeFilter === "ECB" ? "selected" : ""}>${t("fishm.modeEcb")}</option>
              </select>
            </div>

            <div class="fish-table-container">
              <table class="fish-table">
                <thead>
                  <tr>
                    <th style="width:34%;">${t("fishm.colTarget")}</th>
                    <th style="width:8%;">${t("fishm.colMode")}</th>
                    <th style="width:32%;">${t("fishm.colKey")}</th>
                    <th style="width:14%;">${t("fishm.colDate")}</th>
                    <th style="width:12%; text-align:right;">${t("fishm.colActions")}</th>
                  </tr>
                </thead>
                <tbody>
                  ${fishRowsHtml(filtered)}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  attachFishModalHandlers();
}

function attachFishModalHandlers() {
  const container = document.getElementById("modal-container");
  if (!container) return;

  // Close handlers
  const btnClose = document.getElementById("btn-fish-close");
  if (btnClose) btnClose.addEventListener("click", closeFishModal);

  // Quick inputs
  const targetInput = document.getElementById("quick-target-input");
  const keyInput = document.getElementById("quick-key-input");
  const modeInput = document.getElementById("quick-fish-mode");

  if (targetInput) {
    targetInput.addEventListener("input", (e) => {
      state.quickTarget = e.target.value.trim();
      state.quickNetwork = "";
    });
  }

  // A key typed as "cbc:…" or "ecb:…" picks the mode. A bare key is ECB, which is the default every FiSH client reads.
  function showQuickFishMode(mode) {
    state.quickFishMode = mode === "cbc" ? "cbc" : "ecb";
    if (modeInput) modeInput.value = state.quickFishMode;
    const statusEl = document.getElementById("fish-quick-status");
    if (statusEl && state.quickTarget && state.quickKey) {
      statusEl.textContent = t("fishm.keyConfigured", { mode: state.quickFishMode.toUpperCase() });
    }
  }

  if (keyInput) {
    keyInput.addEventListener("input", (e) => {
      state.quickKey = e.target.value.trim();
      showQuickFishMode(parseFishKey(state.quickKey).mode);
    });
  }

  if (modeInput) {
    modeInput.addEventListener("change", (e) => {
      showQuickFishMode(e.target.value);
    });
  }

  // Toggle key visibility
  const btnToggleVis = document.getElementById("btn-toggle-key-vis");
  if (btnToggleVis && keyInput) {
    btnToggleVis.addEventListener("click", () => {
      if (keyInput.type === "password") {
        keyInput.type = "text";
        btnToggleVis.textContent = t("fishm.hide");
      } else {
        keyInput.type = "password";
        btnToggleVis.textContent = t("fishm.show");
      }
    });
  }

  // Generate random key
  const btnGenKey = document.getElementById("btn-gen-key");
  if (btnGenKey && keyInput) {
    btnGenKey.addEventListener("click", () => {
      const generated = generateRandomKey(16);
      keyInput.value = generated;
      keyInput.type = "text";
      state.quickKey = generated;
      if (btnToggleVis) btnToggleVis.textContent = t("fishm.hide");
    });
  }

  // Save quick key
  const btnSave = document.getElementById("btn-save-quick-key");
  if (btnSave && targetInput && keyInput) {
    btnSave.addEventListener("click", async () => {
      const target = targetInput.value.trim();
      const key = keyInput.value.trim();
      if (!target || !key) return;
      // The prefix in the field wins over the dropdown, so "cbc:key" is never stored as ECB.
      if (/^(cbc|ecb):/i.test(key)) state.quickFishMode = parseFishKey(key).mode;
      const storedKey = formatFishKey(key, state.quickFishMode);

      btnSave.textContent = t("fishm.saving");
      if (isTauri) {
        try {
          await invoke("save_fish_key_entry", { network: state.quickNetwork || state.active_network, target, key: storedKey });
          state.quickNetwork = "";
          await refreshFishDialog();
          if (!state.showFishModal) return;
        } catch (e) {
          console.error("Save fish key error:", e);
        }
      }
      state.quickTarget = target;
      state.quickKey = key;
      renderFishModal();
    });
  }

  // Delete quick key
  const btnDel = document.getElementById("btn-del-quick-key");
  if (btnDel && targetInput) {
    btnDel.addEventListener("click", async () => {
      const target = targetInput.value.trim();
      if (!target) return;

      if (isTauri) {
        try {
          await invoke("delete_fish_key_entry", { section: fishSection(state.quickNetwork || state.active_network, target) });
          await refreshFishDialog();
          if (!state.showFishModal) return;
        } catch (e) {
          console.error("Delete fish key error:", e);
        }
      }
      state.quickKey = "";
      renderFishModal();
    });
  }

  document.getElementById("btn-fish-import")?.addEventListener("click", importBlowIni);
  document.getElementById("fish-mode-filter")?.addEventListener("change", (e) => {
    state.fishModeFilter = e.target.value;
    renderFishModal();
  });

  // Search filter
  const searchInput = document.getElementById("fish-search-input");
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      state.fishSearchQuery = e.target.value;
      // Re-filter table body without re-rendering whole modal to preserve input focus
      const filtered = filteredFishKeys();

      const tbody = container.querySelector(".fish-table tbody");
      if (tbody) {
        tbody.innerHTML = fishRowsHtml(filtered);
        attachTableEntryHandlers();
      }
    });
  }

  attachTableEntryHandlers();
}

function attachTableEntryHandlers() {
  const container = document.getElementById("modal-container");
  if (!container) return;

  // Edit button in table
  container.querySelectorAll(".btn-edit-entry").forEach(btn => {
    btn.addEventListener("click", () => {
      const tgt = btn.dataset.target;
      const k = btn.dataset.key;
      const parsedKey = parseFishKey(k);
      const section = btn.closest("tr")?.dataset.section || "";
      const sepIdx = section.indexOf(":");
      state.quickNetwork = sepIdx >= 0 ? section.slice(0, sepIdx) : "";
      state.quickTarget = tgt;
      state.quickKey = k;
      state.quickFishMode = parsedKey.mode;
      const targetInput = document.getElementById("quick-target-input");
      const keyInput = document.getElementById("quick-key-input");
      const modeInput = document.getElementById("quick-fish-mode");
      if (targetInput) targetInput.value = tgt;
      if (keyInput) {
        keyInput.value = k;
        keyInput.type = "text";
        const btnToggleVis = document.getElementById("btn-toggle-key-vis");
        if (btnToggleVis) btnToggleVis.textContent = t("fishm.hide");
        keyInput.focus();
      }
      if (modeInput) modeInput.value = parsedKey.mode;
      const statusEl = document.getElementById("fish-quick-status");
      if (statusEl) {
        statusEl.textContent = t("fishm.keyLoaded", { mode: parsedKey.mode.toUpperCase() });
        statusEl.style.color = "var(--accent)";
      }
    });
  });

  // Copy button
  container.querySelectorAll(".btn-copy-entry").forEach(btn => {
    btn.addEventListener("click", async () => {
      const k = btn.dataset.key;
      try {
        await navigator.clipboard.writeText(k);
        const prev = btn.textContent;
        btn.textContent = "✓";
        setTimeout(() => { btn.textContent = prev; }, 1200);
      } catch (err) {
        console.error("Copy failed:", err);
      }
    });
  });

  // Key code click to reveal / copy
  container.querySelectorAll(".key-code").forEach(span => {
    span.addEventListener("click", async () => {
      const k = span.dataset.key;
      if (span.textContent === "••••••••••••") {
        span.textContent = k;
      } else {
        try {
          await navigator.clipboard.writeText(k);
          const orig = span.textContent;
          span.textContent = t("fishm.copied");
          setTimeout(() => { span.textContent = orig; }, 1000);
        } catch (e) {
          span.textContent = "••••••••••••";
        }
      }
    });
  });

  // Delete button in table
  container.querySelectorAll(".btn-del-entry").forEach(btn => {
    btn.addEventListener("click", async () => {
      const section = btn.dataset.target;
      if (!section) return;

      if (isTauri) {
        try {
          await invoke("delete_fish_key_entry", { section });
          await refreshFishDialog();
          if (!state.showFishModal) return;
        } catch (e) {
          console.error("Delete fish key error:", e);
        }
      }
      renderFishModal();
    });
  });
}

function renderConnectModal() {
  const container = document.getElementById("modal-container");
  if (!container) return;

  container.innerHTML = `
    <div class="modal-overlay">
      <div class="modal-card">
        <h2 class="modal-title">${t("conn.title")}</h2>
        <div id="modal-connect-error" class="form-error" role="alert" hidden></div>
        <div class="form-group">
          <label class="form-label">${t("conn.network")}</label>
          <input id="modal-network" class="form-input" value="net-one" />
        </div>
        <div class="form-group">
          <label class="form-label">${t("conn.host")}</label>
          <input id="modal-host" class="form-input" value="irc.example.invalid" />
        </div>
        <div class="form-group">
          <label class="form-label">${t("conn.port")}</label>
          <input id="modal-port" type="number" class="form-input" value="59000" />
        </div>
        <div class="form-group">
          <label class="form-label">${t("conn.nick")}</label>
          <input id="modal-nick" class="form-input" value="Ferric" />
        </div>
        <div class="form-group">
          <label class="form-label">${t("conn.password")}</label>
          <input id="modal-pass" type="password" class="form-input" value="" />
        </div>
        <div class="form-group" style="display:flex; align-items:center; gap:8px;">
          <input id="modal-tls" type="checkbox" checked />
          <label for="modal-tls" class="form-label" style="margin:0;">${t("conn.tls")}</label>
        </div>
        <div class="form-group">
          <label class="form-label" for="modal-tls-fp">${t("conn.fpLabel")}</label>
          <div style="display:flex; gap:8px;">
            <input id="modal-tls-fp" type="text" class="form-input" placeholder="${escapeHtml(t("conn.fpPh"))}" autocomplete="off" spellcheck="false" />
            <button id="modal-tls-fetch" type="button" class="btn btn-secondary">${t("conn.fetch")}</button>
          </div>
          <div style="font-size:12px; opacity:0.7; margin-top:4px;">${t("conn.fpHint")}</div>
        </div>
        <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:20px;">
          <button id="modal-cancel" class="btn btn-secondary">${t("common.cancel")}</button>
          <button id="modal-connect" class="btn btn-primary">${t("conn.connect")}</button>
        </div>
      </div>
    </div>
  `;

  document.getElementById("modal-cancel").addEventListener("click", () => {
    state.showConnectModal = false;
    renderModal();
  });

  document.getElementById("modal-tls-fetch").addEventListener("click", async () => {
    const error = document.getElementById("modal-connect-error");
    if (!isTauri) {
      error.textContent = t("conn.fpDesktopOnly");
      error.hidden = false;
      return;
    }
    const host = document.getElementById("modal-host").value.trim();
    const port = parseInt(document.getElementById("modal-port").value, 10);
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
      error.textContent = t("conn.needHostPort");
      error.hidden = false;
      return;
    }
    error.hidden = true;
    try {
      // Through the proxy the connection uses; an incomplete proxy setting is refused, not bypassed.
      const proxy = proxyConnectArgs();
      if (proxy.error) throw new Error(proxy.error);
      const fingerprint = await invoke("tls_fingerprint", { host, port, ...proxy.args });
      document.getElementById("modal-tls-fp").value = fingerprint;
    } catch (err) {
      error.textContent = t("conn.certFailed", { error: translateBackend(err) });
      error.hidden = false;
    }
  });

  document.getElementById("modal-connect").addEventListener("click", async () => {
    const netName = document.getElementById("modal-network").value.trim();
    const host = document.getElementById("modal-host").value.trim();
    const port = parseInt(document.getElementById("modal-port").value, 10);
    const nick = document.getElementById("modal-nick").value.trim();
    const pass = document.getElementById("modal-pass").value.trim();
    const useTls = document.getElementById("modal-tls").checked;
    const tlsFingerprint = document.getElementById("modal-tls-fp").value.trim();
    const error = document.getElementById("modal-connect-error");
    const connectButton = document.getElementById("modal-connect");

    if (!netName || !host || !nick || !Number.isInteger(port) || port < 1 || port > 65535) {
      error.textContent = t("conn.needFields");
      error.hidden = false;
      return;
    }

    if (!isTauri) {
      error.textContent = t("conn.desktopOnly");
      error.hidden = false;
      return;
    }

    const proxy = proxyConnectArgs();
    if (proxy.error) {
      error.textContent = proxy.error;
      error.hidden = false;
      return;
    }

    // A locked server list hides the FiSH keys: it is unlocked before any connect.
    if (!(await unlockServers(invoke))) {
      error.textContent = t("master.lockedNoConnect");
      error.hidden = false;
      return;
    }
    error.hidden = true;
    connectButton.disabled = true;
    connectButton.textContent = t("conn.connecting");
    try {
      await invoke("connect_network", {
        ...proxy.args,
        config: {
          network: netName,
          host,
          port,
          use_tls: useTls,
          nick,
          username: nick,
          realname: nick,
          password: pass.length > 0 ? pass : null,
          tls_fingerprint: tlsFingerprint.length > 0 ? tlsFingerprint : null,
        },
      });
      state.showConnectModal = false;
      renderModal();
      await syncFromBackend();
    } catch (err) {
      error.textContent = t("conn.failed", { error: translateBackend(err) });
      error.hidden = false;
    } finally {
      if (connectButton.isConnected) {
        connectButton.disabled = false;
        connectButton.textContent = t("conn.connect");
      }
    }
  });
}

// App Initialization
mountAppShell();

// A language change redraws everything that carries text: the static shell, every cached
// region, the message rows, and the dialog that is open.
onLanguageChange(() => {
  applyI18n(document);
  for (const key of Object.keys(rendered)) rendered[key] = null;
  clearRowCaches();
  render();
  renderModal();
  redrawChannelCentral();
  // The tray menu belongs to the backend, so it gets its new labels from here.
  void applyMinimizeToTraySetting();
});

async function initTauri() {
  if (isTauri) {
    try {
      const tauriCore = await import("@tauri-apps/api/core");
      const tauriEvent = await import("@tauri-apps/api/event");
      invoke = tauriCore.invoke;
      listen = tauriEvent.listen;
      initScriptDialog({
        onBeforeOpen: () => {
          closeSideDialogs();
          if (isColorsModalOpen()) closeColorsModal();
          if (isAddressBookModalOpen()) closeAddressBookModal();
          closeChannelCentral();
        },
      });
      void rssManager.fetchAll();

      // Saved logging and identd settings reach the backend before any network connects.
      await applyLogging();
      await applyConnectDebug();
      await applyIdentd();
      await applySelfSignedSetting();
      await applyConnectPrefs();
      await applyPythonSettings();
      await applyQueryAutoKeyxSetting();
      await applyQueryFocusOnOpenSetting();
      await applyIrcPrefs();
      await applyFishPrefs();
      await applyMinimizeToTraySetting();

      // Periodically sync backend state (1500ms) without replacing input or disrupting scroll.
      // When the window is hidden/minimized (e.g. in system tray), both timer and irc-event syncs
      // pause to avoid JSON/V8 heap churn and catch up immediately when the window becomes visible.
      const visibilitySyncGate = createVisibilitySyncGate(() => {
        void syncFromBackend();
      });
      if (!syncTimer) {
        syncTimer = setInterval(() => {
          visibilitySyncGate.onTimerTick(Boolean(syncRunning), document.hidden);
        }, 1500);
        document.addEventListener("visibilitychange", () => {
          noteActivity(document.hidden ? "hidden" : "visible");
          visibilitySyncGate.onVisibilityChange(document.hidden);
          if (!document.hidden && changedAvatars.size && !avatarFrame) flushAvatars();
        });
      }
      try {
        await listen("irc-event", (event) => {
          noteActivity("irc");
          const ircEvent = event.payload;
          const payload = ircEvent?.payload;
          if (ircEvent && avatarEvent(ircEvent)) {
            refreshAvatars(payload.network, payload.nick || payload.old_nick);
            if (payload.new_nick) refreshAvatars(payload.network, payload.new_nick);
          }
          if (ircEvent?.type === "Avatar") return;
          if (ircEvent?.type === "Connected" || ircEvent?.type === "Disconnected") invalidateFishModes();
          const net = payload && state.networks[payload.network];
          if (ircEvent?.type === "Message" && typeof payload?.sender === "string" && payload.sender_host) {
            rememberSenderHost(payload.sender, payload.sender_host);
          }
          const queryKey = typeof payload?.sender === "string" ? payload.sender.toLowerCase() : "";
          const isQueryMessage = Boolean(ircEvent?.type === "Message"
            && net
            && !payload.is_notice
            && !isIgnoredNick(payload.sender)
            && !isUserIgnored(payload.sender, payload.network, payload.sender_host || "")
            && typeof payload.target === "string"
            && payload.target.toLowerCase() === net.nick.toLowerCase()
            && queryKey);
          // A brand-new query opens at once; a reply in an existing query only flags it. That work
          // runs after the sync that follows, once per window (see runQueryFollowUps).
          const openNewQuery = isQueryMessage && !net.buffers[queryKey];
          const replyToOpenQuery = isQueryMessage && Boolean(net.buffers[queryKey]);
          // Options > IRC > Flash on message: Channel. Our own lines and notices do not flash.
          if (appOptions.flashChannel && ircEvent?.type === "Message" && net && !payload.is_notice
            && typeof payload.target === "string" && /^[#&!+]/.test(payload.target)
            && payload.sender?.toLowerCase() !== net.nick.toLowerCase()
            && !isUserIgnored(payload.sender, payload.network, payload.sender_host || "")) {
            void flashTaskbar();
          }
          if (ircEvent?.type === "Connected" && payload?.network) {
            void runOnConnect(payload.network).catch((err) => console.warn("perform failed:", err));
          }
          if (ircEvent?.type === "Connected" && appOptions.fishSetIpOnConnect && Date.now() - localIpLookupAt > 30000) {
            localIpLookupAt = Date.now();
            void refreshLocalIp(false);
          }
          if (openNewQuery || replyToOpenQuery) {
            queueQueryFollowUp({
              network: payload.network,
              key: queryKey,
              sender: payload.sender,
              opened: openNewQuery,
            }, document.hidden);
          }
          visibilitySyncGate.onIrcEvent(document.hidden);
        });
      } catch (err) {
        console.warn("IRC event listener setup failed:", err);
      }

      // The server list is connected on startup only when "Connect on startup" is set (off by default).
      try {
        if (appOptions.connectOnStartup) await loadConnectdWithProxy();
        await syncFromBackend();
        loadActiveHistory();
        void checkForUpdate(false);
      } catch (err) {
        console.warn("Auto load_connectd error:", err);
        pushStatusNotice(state.active_network, translateBackend(err));
      }
    } catch (e) {
      console.warn("Tauri API init failed:", e);
    }
  } else {
    // Demo fallback state when outside Tauri
    state.networks = {
      "net-one": {
        id: "net-one",
        server: "irc.example.invalid:+59000",
        nick: "Ferric",
        connected: true,
        active_buffer: "#demo",
        buffers: {
          "status": {
            name: "status",
            is_channel: false,
            topic: "Server messages",
            users: {},
            messages: [
              {
                id: 1,
                sender: "*",
                text: "*** Connected to irc.example.invalid:+59000 using TLS",
                spans: [],
                is_notice: true,
                is_action: false,
                is_encrypted: false,
                is_highlight: false,
                timestamp: Date.now(),
              },
            ],
            unread_count: 0,
            highlight_count: 0,
          },
          "#demo": {
            name: "#Demo",
            is_channel: true,
            topic: "Welcome — please stay on topic.",
            users: {
              "ferric": { nick: "Ferric", prefix: "@" },
              "nightowl": { nick: "NightOwl", prefix: "+" },
              "kaffeekeks": { nick: "KaffeeKeks", prefix: null },
              "opsbot": { nick: "OpsBot", prefix: "@" },
              "zeta": { nick: "Zeta", prefix: null },
              "morgen": { nick: "Morgenstern", prefix: "+" },
            },
            messages: [
              {
                id: 20,
                sender: "*",
                text: "*** NightOwl (nightowl@example.invalid) has joined #Demo",
                spans: [],
                is_notice: false,
                is_action: false,
                is_encrypted: false,
                is_highlight: false,
                timestamp: Date.now() - 95 * 1000,
              },
              {
                id: 21,
                sender: "*",
                text: "*** Zebra (zebra@example.invalid) has quit (Ping timeout: 240 seconds)",
                spans: [],
                is_notice: false,
                is_action: false,
                is_encrypted: false,
                is_highlight: false,
                timestamp: Date.now() - 70 * 1000,
              },
              {
                id: 22,
                sender: "ServBot",
                text: "Channel registration is active for #Demo.",
                spans: [],
                is_notice: true,
                is_action: false,
                is_encrypted: false,
                is_highlight: false,
                timestamp: Date.now() - 55 * 1000,
              },
              {
                id: 2,
                sender: "NightOwl",
                text: "Hey! Anyone else in the channel?",
                spans: [],
                is_notice: false,
                is_action: false,
                is_encrypted: true,
                is_highlight: false,
                timestamp: Date.now() - 30 * 1000,
              },
              {
                id: 3,
                sender: "KaffeeKeks",
                text: "Just connected. Chat is active.",
                spans: [],
                is_notice: false,
                is_action: false,
                is_encrypted: true,
                is_highlight: false,
                timestamp: Date.now() - 10 * 1000,
              },
              {
                id: 4,
                sender: "NightOwl",
                text: "Ferric: could you send the key again?",
                spans: [],
                is_notice: false,
                is_action: false,
                is_encrypted: true,
                is_highlight: true,
                timestamp: Date.now() - 5 * 1000,
              },
            ],
            unread_count: 0,
            highlight_count: 0,
          },
          "#dev": {
            name: "#dev",
            is_channel: true,
            topic: "Build notes",
            users: {},
            messages: [],
            unread_count: 3,
            highlight_count: 0,
          },
          "#lounge": {
            name: "#lounge",
            is_channel: true,
            topic: "",
            users: {},
            messages: [],
            unread_count: 0,
            highlight_count: 0,
          },
          "nightowl": {
            name: "NightOwl",
            is_channel: false,
            topic: "Private conversation with NightOwl",
            users: {},
            messages: [],
            unread_count: 1,
            highlight_count: 1,
          },
        },
      },
      "testnet": {
        id: "testnet",
        server: "irc.example.invalid:6697",
        nick: "Ferric",
        connected: false,
        active_buffer: "status",
        buffers: {
          "status": {
            name: "status",
            is_channel: false,
            topic: "Server messages",
            users: {},
            messages: [],
            unread_count: 0,
            highlight_count: 0,
          },
          "#sandbox": {
            name: "#sandbox",
            is_channel: true,
            topic: "",
            users: {},
            messages: [],
            unread_count: 0,
            highlight_count: 0,
          },
        },
      },
    };
    // A fuller conversation for the demo channel: fake nicks, color codes, an action and a highlight.
    const demoAt = (secondsAgo) => Date.now() - secondsAgo * 1000;
    const demoLine = (id, secondsAgo, sender, text, extra = {}) => ({
      id, sender, text, spans: [], is_notice: false, is_action: false,
      is_encrypted: false, is_highlight: false, timestamp: demoAt(secondsAgo), ...extra,
    });
    const demoChannel = state.networks["net-one"].buffers["#demo"];
    demoChannel.topic = "Ferric demo channel · fake data only · be nice";
    demoChannel.users = {
      ferric: { nick: "Ferric", prefix: "@" },
      opsbot: { nick: "OpsBot", prefix: "~" },
      morgen: { nick: "Morgenstern", prefix: "&" },
      nightowl: { nick: "NightOwl", prefix: "%" },
      zeta: { nick: "Zeta", prefix: "+" },
      quasar: { nick: "Quasar", prefix: "+" },
      kaffeekeks: { nick: "KaffeeKeks", prefix: null },
      pixel: { nick: "Pixel", prefix: null },
      tinsel: { nick: "Tinsel", prefix: null },
    };
    demoChannel.messages = [
      demoLine(10, 1500, "*", "*** Topic set by OpsBot: Ferric demo channel · fake data only · be nice", { is_notice: true }),
      demoLine(11, 1420, "OpsBot", "Welcome to #Demo. Logs are off, FiSH is on.", { is_notice: true }),
      demoLine(12, 1300, "Pixel", "who is up for a quick test of the new \u000306purple\u0003 theme?"),
      demoLine(13, 1210, "Morgenstern", "me! \u0002bold\u0002, \u001funderline\u001f and \u000308yellow\u0003 all render fine here"),
      demoLine(14, 1100, "Tinsel", "the switchbar can be toggled in the View menu"),
      demoLine(15, 980, "Zeta", "and the topic bar opens the channel dialog on double-click"),
      demoLine(16, 900, "*", "*** Pixel sets mode: +o Morgenstern"),
      demoLine(17, 800, "Quasar", "does the Server manager keep my comments in the file?"),
      demoLine(18, 740, "Ferric", "yes, only the server lines change, everything else stays as it is"),
      demoLine(19, 650, "KaffeeKeks", "great. the key manager handles DH1080 for queries too"),
      demoLine(20, 560, "*", "*** NightOwl (nightowl@example.invalid) has joined #Demo"),
      demoLine(21, 540, "*", "*** Quasar (quasar@example.invalid) has joined #Demo"),
      demoLine(22, 520, "OpsBot", "Backup finished: 3 jobs, 0 errors", { is_notice: true }),
      demoLine(23, 470, "NightOwl", "Morning! The new build is \u000309green\u0003 on Windows and Linux."),
      demoLine(24, 430, "KaffeeKeks", "nice. do the \u0002FiSH\u0002 keys survive the update?", { is_encrypted: true }),
      demoLine(25, 400, "Ferric", "yep, ECB and CBC both work. keys stay in \u001fblow.ini\u001f", { is_encrypted: true }),
      demoLine(26, 330, "Morgenstern", "waves at everyone", { is_action: true }),
      demoLine(27, 280, "Zeta", "anyone tried the \u000312blue\u0003 / \u000304red\u0003 / \u000307orange\u0003 nick colors yet?"),
      demoLine(28, 230, "Quasar", "dark theme looks great. the scripts editor has line numbers too"),
      demoLine(29, 170, "*", "*** Tinsel (tinsel@example.invalid) has joined #Demo"),
      demoLine(30, 120, "*", "*** Zebra (zebra@example.invalid) has quit (Ping timeout: 240 seconds)"),
      demoLine(31, 70, "Pixel", "server manager is neat, I switched two networks off with one click"),
      demoLine(32, 20, "NightOwl", "Ferric: could you send the key again?", { is_encrypted: true, is_highlight: true }),
    ];
    state.active_network = "net-one";
    render();
  }
}

initTauri();
