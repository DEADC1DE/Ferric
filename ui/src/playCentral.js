import { escapeHtml } from "./utils/ircColors.js";
import { t } from "./i18n/index.js";
import { buildPlayArgs, baseName } from "./playArgs.js";

// Play Central: the queue of /play requests, with Pause, Up, Down, Add and Stop, and the Add Play
// dialog behind its Add button. /play without parameters and /playctrl open it.
//
// The window talks to the app through `env`, which main.js hands in:
//   env.invoke(name, args)       the app's commands (play_queue, play_control)
//   env.runPlay(args)            runs `/play <args>` in the active window
//   env.targets()                the channels and queries of the active network

const BACKDROP_ID = "play-central-backdrop";
const ADD_ID = "play-add-backdrop";
const RECENT_KEY = "ferric.play.recent";
const RECENT_MAX = 12;
const DELAY_STEP_MS = 250;
const REFRESH_MS = 500;

let env = null;
let view = { paused: false, items: [] };
let selectedId = null;
let timer = null;
let renderedSignature = "";

export function isPlayCentralOpen() {
  return Boolean(document.getElementById(BACKDROP_ID));
}

export function closePlayCentral() {
  closeAddPlay();
  clearInterval(timer);
  timer = null;
  document.getElementById(BACKDROP_ID)?.remove();
}

export function openPlayCentral(environment) {
  env = environment;
  if (isPlayCentralOpen()) return;
  selectedId = null;
  renderedSignature = "";
  const backdrop = document.createElement("div");
  backdrop.id = BACKDROP_ID;
  backdrop.className = "modal-overlay";
  backdrop.innerHTML = `
    <div class="modal-card pc-dialog" role="dialog" aria-label="${escapeHtml(t("play.title"))}">
      <div class="pc-header"><span class="pc-title">${escapeHtml(t("play.title"))}</span></div>
      <div class="pc-body">
        <div class="pc-main">
          <div class="pc-label">${escapeHtml(t("play.queue"))}</div>
          <div class="pc-list" role="listbox" aria-label="${escapeHtml(t("play.queue"))}"></div>
        </div>
        <div class="pc-buttons">
          <button type="button" class="btn" data-act="pause"></button>
          <div class="pc-pair">
            <button type="button" class="btn" data-act="longer" title="${escapeHtml(t("play.longer"))}">+</button>
            <button type="button" class="btn" data-act="shorter" title="${escapeHtml(t("play.shorter"))}">−</button>
          </div>
          <button type="button" class="btn" data-act="up">${escapeHtml(t("play.up"))}</button>
          <button type="button" class="btn" data-act="down">${escapeHtml(t("play.down"))}</button>
          <button type="button" class="btn" data-act="add">${escapeHtml(t("play.add"))}</button>
          <button type="button" class="btn" data-act="stop">${escapeHtml(t("play.stop"))}</button>
          <button type="button" class="btn btn-primary" data-act="close">${escapeHtml(t("play.close"))}</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(backdrop);

  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) closePlayCentral();
  });
  backdrop.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !document.getElementById(ADD_ID)) {
      e.stopPropagation();
      closePlayCentral();
    }
  });
  backdrop.querySelector(".pc-list").addEventListener("click", (e) => {
    const row = e.target.closest("[data-id]");
    selectedId = row ? Number(row.dataset.id) : null;
    renderedSignature = "";
    draw();
  });
  backdrop.querySelector(".pc-buttons").addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act) void onAction(act);
  });
  void refresh();
  timer = setInterval(() => void refresh(), REFRESH_MS);
}

async function refresh() {
  if (!isPlayCentralOpen()) return;
  try {
    const next = await env.invoke("play_queue");
    if (next && Array.isArray(next.items)) view = next;
  } catch {
    view = { paused: false, items: [] };
  }
  if (!view.items.some((i) => i.id === selectedId)) selectedId = null;
  draw();
}

async function control(action, extra = {}) {
  try {
    await env.invoke("play_control", { action, ...extra });
  } catch (err) {
    console.error("play_control error:", err);
  }
  await refresh();
}

async function onAction(act) {
  const sel = selectedId;
  if (act === "close") closePlayCentral();
  else if (act === "add") openAddPlay();
  else if (act === "pause") await control(view.paused ? "resume" : "pause");
  else if (sel === null) return;
  else if (act === "stop") await control("stop", { id: sel });
  else if (act === "up" || act === "down") await control(act, { id: sel });
  else if (act === "longer") await control("delay", { id: sel, value: DELAY_STEP_MS });
  else if (act === "shorter") await control("delay", { id: sel, value: -DELAY_STEP_MS });
}

function kindLabel(kind) {
  if (kind.startsWith("alias ")) return `${t("play.mode.alias")} ${kind.slice(6)}`;
  return t(`play.mode.${kind}`);
}

// Redraws the list and the buttons, unless nothing they show has changed.
function draw() {
  const root = document.getElementById(BACKDROP_ID);
  if (!root) return;
  const signature = JSON.stringify([view, selectedId]);
  if (signature === renderedSignature) return;
  renderedSignature = signature;
  const list = root.querySelector(".pc-list");
  if (!view.items.length) {
    list.innerHTML = `<div class="pc-empty">${escapeHtml(t("play.empty"))}</div>`;
  } else {
    const head = `<div class="pc-row pc-head">
      <span>${escapeHtml(t("play.col.to"))}</span><span>${escapeHtml(t("play.col.file"))}</span>
      <span>${escapeHtml(t("play.col.lines"))}</span><span>${escapeHtml(t("play.col.delay"))}</span>
      <span>${escapeHtml(t("play.col.status"))}</span></div>`;
    const rows = view.items
      .map((i) => {
        const to = i.target || t("play.statusWindow");
        const what = `${baseName(i.file)}${i.topic ? ` [${i.topic}]` : ""}`;
        return `<div class="pc-row${i.id === selectedId ? " selected" : ""}" role="option" data-id="${i.id}" aria-selected="${i.id === selectedId}">
          <span title="${escapeHtml(to)}">${escapeHtml(to)}</span>
          <span title="${escapeHtml(i.file)} · ${escapeHtml(kindLabel(i.kind))}">${escapeHtml(what)}</span>
          <span>${i.pos}/${i.lines}</span><span>${i.delay_ms} ms</span>
          <span>${escapeHtml(t(`play.status.${i.status}`))}</span></div>`;
      })
      .join("");
    list.innerHTML = head + rows;
  }
  const has = view.items.length > 0;
  const hasSel = selectedId !== null;
  const idx = view.items.findIndex((i) => i.id === selectedId);
  const set = (act, disabled) => {
    const b = root.querySelector(`[data-act="${act}"]`);
    if (b) b.disabled = disabled;
  };
  const pause = root.querySelector('[data-act="pause"]');
  pause.textContent = t(view.paused ? "play.resume" : "play.pause");
  pause.disabled = !has;
  set("stop", !hasSel);
  set("longer", !hasSel);
  set("shorter", !hasSel);
  set("up", !hasSel || idx <= 0);
  set("down", !hasSel || idx < 0 || idx >= view.items.length - 1);
}

// ---------------------------------------------------------------------------------------------
// Add Play

function loadRecent() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(list) ? list.filter((r) => r && typeof r.label === "string" && r.options) : [];
  } catch {
    return [];
  }
}

function saveRecent(list) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch {
    // Storage can be empty or refused; the quick list is a convenience only.
  }
}

export function closeAddPlay() {
  document.getElementById(ADD_ID)?.remove();
}

const MODES = ["msg", "notice", "commands", "status", "alias"];
const LINES = ["all", "random", "line", "from", "topic"];

function option(value, label, selected) {
  return `<option value="${escapeHtml(value)}"${selected ? " selected" : ""}>${escapeHtml(label)}</option>`;
}

function openAddPlay() {
  if (document.getElementById(ADD_ID)) return;
  const backdrop = document.createElement("div");
  backdrop.id = ADD_ID;
  backdrop.className = "modal-overlay pc-add-backdrop";
  const targets = env.targets?.() ?? [];
  backdrop.innerHTML = `
    <form class="modal-card pc-add" autocomplete="off">
      <div class="pc-header"><span class="pc-title">${escapeHtml(t("play.add.title"))}</span></div>
      <div class="pc-add-body">
        <label class="pc-field">${escapeHtml(t("play.quick"))}
          <span class="pc-inline"><select class="form-input" name="quick"></select>
          <button type="button" class="btn" data-delete>${escapeHtml(t("play.delete"))}</button></span>
        </label>
        <label class="pc-field">${escapeHtml(t("play.file"))}
          <input class="form-input" name="file" type="text" spellcheck="false" />
        </label>
        <div class="pc-field">${escapeHtml(t("play.method"))}
          <span class="pc-inline">
            <select class="form-input" name="source">
              ${option("file", t("play.src.file"), true)}${option("clipboard", t("play.src.clipboard"))}
            </select>
            <select class="form-input" name="mode">${MODES.map((m) => option(m, t(`play.mode.${m}`), m === "msg")).join("")}</select>
          </span>
          <input class="form-input" name="alias" type="text" spellcheck="false" placeholder="${escapeHtml(t("play.alias"))}" hidden />
        </div>
        <div class="pc-field">${escapeHtml(t("play.lines"))}
          <span class="pc-inline">
            <select class="form-input" name="lines">${LINES.map((l) => option(l, t(`play.lines.${l}`), l === "all")).join("")}</select>
            <input class="form-input" name="lineValue" type="text" spellcheck="false" hidden />
          </span>
        </div>
        <div class="pc-row2">
          <label class="pc-field">${escapeHtml(t("play.to"))}
            <input class="form-input" name="target" type="text" list="play-targets" spellcheck="false" placeholder="${escapeHtml(t("play.activeWindow"))}" />
            <datalist id="play-targets">${targets.map((x) => `<option value="${escapeHtml(x)}"></option>`).join("")}</datalist>
          </label>
          <label class="pc-field pc-delay">${escapeHtml(t("play.delay"))}
            <input class="form-input" name="delay" type="number" min="0" step="100" value="1000" />
          </label>
        </div>
        <fieldset class="pc-options"><legend>${escapeHtml(t("play.options"))}</legend>
          <label><input type="checkbox" name="priority" /> ${escapeHtml(t("play.priority"))}</label>
          <label><input type="checkbox" name="echo" /> ${escapeHtml(t("play.echo"))}</label>
        </fieldset>
        <div class="pc-error" role="alert" hidden></div>
      </div>
      <div class="pc-add-buttons">
        <button type="submit" class="btn btn-primary">${escapeHtml(t("play.play"))}</button>
        <button type="button" class="btn" data-cancel>${escapeHtml(t("common.cancel"))}</button>
      </div>
    </form>`;
  document.body.appendChild(backdrop);
  const form = backdrop.querySelector("form");
  const field = (name) => form.elements[name];
  const error = backdrop.querySelector(".pc-error");

  const collect = () => ({
    source: field("source").value,
    mode: field("mode").value,
    alias: field("alias").value,
    target: field("target").value,
    file: field("file").value,
    delay: field("delay").value,
    lines: field("lines").value,
    lineValue: field("lineValue").value,
    priority: field("priority").checked,
    echo: field("echo").checked,
  });
  const fill = (o) => {
    for (const k of ["source", "mode", "alias", "target", "file", "delay", "lines", "lineValue"]) {
      if (o[k] !== undefined) field(k).value = o[k];
    }
    field("priority").checked = Boolean(o.priority);
    field("echo").checked = Boolean(o.echo);
    syncVisibility();
  };
  const syncVisibility = () => {
    field("alias").hidden = field("mode").value !== "alias";
    const lines = field("lines").value;
    field("lineValue").hidden = lines === "all" || lines === "random";
    field("lineValue").placeholder = lines === "topic" ? t("play.topicName") : t("play.lineNumber");
    const clip = field("source").value === "clipboard";
    field("file").disabled = clip;
  };
  const drawRecent = () => {
    const recent = loadRecent();
    field("quick").innerHTML = option("", "") + recent.map((r, i) => option(String(i), r.label)).join("");
  };
  drawRecent();
  syncVisibility();
  for (const name of ["source", "mode", "lines"]) field(name).addEventListener("change", syncVisibility);

  field("quick").addEventListener("change", () => {
    const entry = loadRecent()[Number(field("quick").value)];
    if (entry) fill(entry.options);
  });
  backdrop.querySelector("[data-delete]").addEventListener("click", () => {
    const at = Number(field("quick").value);
    const recent = loadRecent();
    if (field("quick").value === "" || !recent[at]) return;
    recent.splice(at, 1);
    saveRecent(recent);
    drawRecent();
  });
  backdrop.querySelector("[data-cancel]").addEventListener("click", closeAddPlay);
  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) closeAddPlay();
  });
  backdrop.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      closeAddPlay();
    }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const options = collect();
    const built = buildPlayArgs(options);
    if (built.error) {
      error.textContent = t(built.error);
      error.hidden = false;
      return;
    }
    error.hidden = true;
    const label = `/play ${built.args.join(" ")}`;
    const recent = loadRecent().filter((r) => r.label !== label);
    recent.unshift({ label, options });
    saveRecent(recent);
    closeAddPlay();
    try {
      await env.runPlay(built.args);
    } catch (err) {
      console.error("play error:", err);
    }
    await refresh();
  });
  field("file").focus();
}
