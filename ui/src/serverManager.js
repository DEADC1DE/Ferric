import { unlockServers, changeMasterPassword } from "./serverStore.js";
import { escapeHtml } from "./utils/ircColors.js";
import "./serverManager.css";
import { t, tp, translateBackend } from "./i18n/index.js";

// Server manager (Tools menu): edits the server list in ferric.db. A connectd.mrc next to it is
// imported by the backend once and then removed.

const isTauri = window.__TAURI_INTERNALS__ !== undefined;

const view = {
  open: false,
  file: "ferric.db",
  rows: [],
  // Startup order, network names and start flags.
  order: [],
  // Whether a master password encrypts the server passwords.
  encrypted: false,
  remembered: false,
  // True while the master password was not given.
  locked: false,
  mtime: null,
  // While the entry form is shown: index of the edited row (null = new) and the values typed.
  form: null,
  error: "",
  notice: "",
  busy: false,
};

async function call(cmd, args = {}) {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke(cmd, args);
}

export function isServerManagerOpen() {
  return view.open;
}

export async function openServerManager() {
  view.open = true;
  view.form = null;
  view.error = "";
  view.notice = "";
  renderServerManager();
  await reload();
}

export function closeServerManager() {
  view.open = false;
  view.form = null;
  const container = document.getElementById("modal-container");
  if (container) container.innerHTML = "";
}

function applyList(result) {
  view.file = result.file;
  view.rows = result.rows;
  view.mtime = result.mtime;
}

async function reload() {
  view.form = null;
  if (!isTauri) {
    view.error = t("sm.desktopOnly");
  } else {
    try {
      view.locked = !(await unlockServers(call));
      if (view.locked) {
        view.error = t("sm.locked");
        return renderServerManager();
      }
      applyList(await call("get_server_list"));
      view.order = await call("get_server_order");
      const status = await call("server_store_status");
      view.encrypted = status.has_master;
      view.remembered = status.remembered;
      view.error = "";
    } catch (e) {
      view.error = translateBackend(e);
    }
  }
  renderServerManager();
}

// Writes the whole list. The backend refuses it when the list changed since the last read.
async function saveRows(rows, notice) {
  view.busy = true;
  renderServerManager();
  try {
    applyList(await call("save_server_list", { rows, expectedMtime: view.mtime }));
    view.form = null;
    view.error = "";
    view.notice = notice;
  } catch (e) {
    view.error = translateBackend(e);
    view.notice = "";
  } finally {
    view.busy = false;
    renderServerManager();
  }
}

function blankRow() {
  return { host: "", port: 6667, use_tls: false, password: null, nick: "", altnick: "", username: "", realname: "" };
}

// Matches a row to its saved order entry: host, port and ident, as the backend matches them.
function rowKey(row) {
  return `${row.host.toLowerCase()}:${row.port}:${(row.username || "").toLowerCase()}`;
}

function metaKey(entry) {
  return `${entry.host.toLowerCase()}:${entry.port}:${(entry.ident || "").toLowerCase()}`;
}

function nameOf(row) {
  const key = rowKey(row);
  return view.order.find((entry) => metaKey(entry) === key)?.name ?? "";
}

// The network name the backend uses when none is set: the first host label and the ident.
function defaultNetworkName(row) {
  return `${row.host.split(".")[0]}-${row.username || row.nick}`;
}

// Rows in startup order: the saved places first, then rows the order does not know, in file order.
function orderedRows() {
  const rank = new Map(view.order.map((entry, i) => [metaKey(entry), i]));
  const place = (item) => rank.get(rowKey(item.row)) ?? Number.MAX_SAFE_INTEGER;
  return view.rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => place(a) - place(b) || a.index - b.index);
}

// Whether Ferric connects this server at startup. A server the order does not know yet is on.
function enabledOf(row) {
  const key = rowKey(row);
  const entry = view.order.find((item) => metaKey(item) === key);
  return entry ? entry.enabled !== false : true;
}

// Saves the full order with its names and start flags. `rows` is the complete list in the wanted order.
async function saveOrder(rows, names = new Map(), starts = new Map()) {
  const entries = rows.map((row) => ({
    host: row.host,
    port: row.port,
    ident: row.username || "",
    name: names.has(rowKey(row)) ? names.get(rowKey(row)) : nameOf(row),
    enabled: starts.has(rowKey(row)) ? starts.get(rowKey(row)) : enabledOf(row),
  }));
  await call("save_server_order", { entries });
  view.order = entries;
}

// Switches a server on or off for the next start. Other rows keep their settings.
async function toggleStart(position) {
  const rows = orderedRows().map((item) => item.row);
  const row = rows[position];
  if (!row) return;
  view.busy = true;
  renderServerManager();
  try {
    await saveOrder(rows, new Map(), new Map([[rowKey(row), !enabledOf(row)]]));
    view.error = "";
    view.notice = t("sm.startSaved");
  } catch (e) {
    view.error = translateBackend(e);
  } finally {
    view.busy = false;
    renderServerManager();
  }
}

async function moveRow(position, direction) {
  const rows = orderedRows().map((item) => item.row);
  const target = position + direction;
  if (target < 0 || target >= rows.length) return;
  [rows[position], rows[target]] = [rows[target], rows[position]];
  view.busy = true;
  renderServerManager();
  try {
    await saveOrder(rows);
    view.error = "";
    view.notice = t("sm.orderSaved");
  } catch (e) {
    view.error = translateBackend(e);
  } finally {
    view.busy = false;
    renderServerManager();
  }
}

function readFormRow() {
  const val = (id) => document.getElementById(id)?.value ?? "";
  const host = val("srv-host").trim();
  const port = Number(val("srv-port"));
  const nick = val("srv-nick").trim();
  if (!host) return { error: t("sm.errHost") };
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: t("sm.errPort") };
  if (!nick) return { error: t("sm.errNick") };
  const password = val("srv-password");
  return {
    row: {
      host,
      port,
      use_tls: document.getElementById("srv-tls")?.checked === true,
      password: password === "" ? null : password,
      nick,
      altnick: val("srv-altnick").trim() || `${nick}_`,
      username: val("srv-ident").trim() || nick,
      realname: val("srv-realname").trim() || nick,
    },
  };
}

// What the form shows right now, unchecked: kept when a value is refused, so typing is not lost.
function formDraft() {
  const val = (id) => document.getElementById(id)?.value ?? "";
  const password = val("srv-password");
  return {
    host: val("srv-host"),
    port: val("srv-port"),
    use_tls: document.getElementById("srv-tls")?.checked === true,
    password: password === "" ? null : password,
    nick: val("srv-nick"),
    altnick: val("srv-altnick"),
    username: val("srv-ident"),
    realname: val("srv-realname"),
  };
}

async function submitForm() {
  const form = view.form;
  if (!form) return;
  const network = (document.getElementById("srv-network")?.value ?? "").trim();
  const { row, error } = readFormRow();
  if (error) {
    form.row = formDraft();
    form.network = network;
    view.error = error;
    renderServerManager();
    return;
  }
  // The typed values stay in the form if the save is refused.
  const oldRow = form.index !== null ? view.rows[form.index] : null;
  const oldKey = oldRow ? rowKey(oldRow) : null;
  const oldEnabled = oldRow ? enabledOf(oldRow) : true;
  const oldPosition = oldRow ? orderedRows().findIndex((item) => item.index === form.index) : -1;
  form.row = row;
  form.network = network;
  const rows = view.rows.slice();
  if (form.index === null) rows.push(row);
  else rows[form.index] = row;
  await saveRows(rows, `Saved ${row.host}:${row.port}.`);
  if (view.error) return;
  try {
    // Preserve startup order and enabled flag when host/port/ident changed on an edited row.
    const ordered = orderedRows().map((item) => item.row);
    if (oldKey && oldKey !== rowKey(row) && oldPosition >= 0) {
      const curPos = ordered.indexOf(view.rows[form.index]);
      if (curPos >= 0 && curPos !== oldPosition) {
        const [moved] = ordered.splice(curPos, 1);
        ordered.splice(oldPosition, 0, moved);
      }
    }
    await saveOrder(ordered, new Map([[rowKey(row), network]]), new Map([[rowKey(row), oldEnabled]]));
    renderServerManager();
  } catch (e) {
    view.error = translateBackend(e);
    renderServerManager();
  }
}

async function onAction(action, index) {
  if (action === "reload") return reload();
  if (action === "forget") {
    if (!window.confirm(t("sm.forgetConfirm"))) return;
    try {
      await call("forget_server_master");
      await reload();
      view.notice = t("sm.forgotDone");
      renderServerManager();
    } catch (e) {
      view.error = String(e?.message || e);
      renderServerManager();
    }
    return;
  }
  if (action === "forget-unlock") {
    try {
      await call("forget_login_unlock");
      view.remembered = false;
      view.notice = t("master.forgotUnlock");
      view.error = "";
    } catch (e) {
      view.error = translateBackend(e);
    }
    return renderServerManager();
  }
  if (action === "master") {
    try {
      const notice = await changeMasterPassword(call);
      if (notice) {
        await reload();
        view.notice = notice;
        renderServerManager();
      }
    } catch (e) {
      view.error = String(e?.message || e);
      renderServerManager();
    }
    return;
  }
  if (action === "add") {
    view.form = { index: null, row: blankRow(), network: "" };
    view.error = "";
    view.notice = "";
    return renderServerManager();
  }
  const i = Number(index);
  const row = view.rows[i];
  if (!row) return;
  if (action === "edit" || action === "copy") {
    view.form = { index: action === "copy" ? null : i, row: { ...row }, network: nameOf(row) };
    view.error = "";
    view.notice = "";
    renderServerManager();
    document.getElementById("server-form")?.scrollIntoView({ block: "nearest" });
    return;
  }
  if (action === "delete") {
    if (!window.confirm(t("sm.confirmDelete", { server: `${row.host}:${row.port}`, file: view.file }))) return;
    view.form = null;
    return saveRows(view.rows.filter((_, k) => k !== i), t("sm.deleted"));
  }
}

function renderForm(form) {
  const r = form.row;
  const disabled = view.busy ? "disabled" : "";
  return `
    <form class="server-form" id="server-form" autocomplete="off">
      <div class="server-form-title">${form.index === null ? t("sm.newServer") : t("sm.editServer")}</div>
      <div class="server-form-grid">
        <label>${t("sm.host")}
          <input id="srv-host" class="form-input" value="${escapeHtml(r.host)}" placeholder="irc.example.org" />
        </label>
        <div class="server-port-tls">
          <label class="server-port-field">${t("sm.port")}
            <input id="srv-port" class="form-input" type="number" min="1" max="65535" value="${escapeHtml(String(r.port))}" />
          </label>
          <label class="server-check">
            <input id="srv-tls" type="checkbox" ${r.use_tls ? "checked" : ""} /> ${t("sm.tls")}
          </label>
        </div>
        <label>${t("sm.nick")}
          <input id="srv-nick" class="form-input" value="${escapeHtml(r.nick)}" />
        </label>
        <label>${t("sm.altNick")}
          <input id="srv-altnick" class="form-input" value="${escapeHtml(r.altnick)}" placeholder="${escapeHtml(t("sm.altNickPh"))}" />
        </label>
        <label>${t("sm.ident")}
          <input id="srv-ident" class="form-input" value="${escapeHtml(r.username)}" placeholder="${escapeHtml(t("sm.identPh"))}" />
        </label>
        <label>${t("sm.realName")}
          <input id="srv-realname" class="form-input" value="${escapeHtml(r.realname)}" />
        </label>
        <label>${t("sm.networkOpt")}
          <input id="srv-network" class="form-input" value="${escapeHtml(form.network || "")}" placeholder="${escapeHtml(r.host ? defaultNetworkName(r) : "")}" />
        </label>
        <label>${t("sm.password")}
          <span class="server-password">
            <input id="srv-password" class="form-input" type="password" value="${escapeHtml(r.password ?? "")}" />
            <button type="button" class="btn-icon-sm" id="btn-srv-show">${t("sm.show")}</button>
          </span>
        </label>
      </div>
      <div class="server-form-buttons">
        <button type="button" class="btn" id="btn-srv-cancel" ${disabled}>${t("common.cancel")}</button>
        <button type="submit" class="btn btn-primary" ${disabled}>${t("sm.save")}</button>
      </div>
    </form>`;
}

export function renderServerManager() {
  const container = document.getElementById("modal-container");
  if (!container || !view.open) return;
  const disabled = view.busy ? "disabled" : "";
  const count = view.rows.length;
  const ordered = orderedRows();
  const rowsHtml = count === 0
    ? `<tr><td colspan="7" class="server-empty">No servers in ${escapeHtml(view.file)} yet.</td></tr>`
    : ordered.map(({ row, index }, position) => {
        const name = nameOf(row);
        const netLabel = name || defaultNetworkName(row);
        const networkCell = name
          ? escapeHtml(name)
          : `<span class="server-default-name">${escapeHtml(netLabel)}</span>`;
        const hostText = `${row.host}:${row.use_tls ? "+" : ""}${row.port}`;
        return `
        <tr>
          <td class="server-order">
            <button class="btn-icon-sm" data-move="-1" data-position="${position}" title="${escapeHtml(t("sm.up"))}" aria-label="${escapeHtml(t("sm.up"))}" ${disabled || position === 0 ? "disabled" : ""}>↑</button>
            <button class="btn-icon-sm" data-move="1" data-position="${position}" title="${escapeHtml(t("sm.down"))}" aria-label="${escapeHtml(t("sm.down"))}" ${disabled || position === count - 1 ? "disabled" : ""}>↓</button>
          </td>
          <td class="server-start">
            <input type="checkbox" data-start="${position}" title="${escapeHtml(t("sm.connectOnStart"))}" ${enabledOf(row) ? "checked" : ""} ${disabled} />
          </td>
          <td class="server-host server-cell-cut" title="${escapeHtml(hostText)}">${escapeHtml(hostText)}${row.use_tls ? '<span class="server-tls-pill">TLS</span>' : ""}</td>
          <td class="server-network server-cell-cut" title="${escapeHtml(netLabel)}">${networkCell}</td>
          <td class="server-cell-cut" title="${escapeHtml(row.nick)}">${escapeHtml(row.nick)}</td>
          <td class="server-cell-cut" title="${escapeHtml(row.username)}">${escapeHtml(row.username)}</td>
          <td class="server-actions">
            <button class="btn-icon-sm" data-action="edit" data-index="${index}" ${disabled}>${t("sm.edit")}</button>
            <button class="btn-icon-sm" data-action="copy" data-index="${index}" ${disabled}>${t("sm.copy")}</button>
            <button class="btn-icon-sm btn-icon-danger" data-action="delete" data-index="${index}" ${disabled}>${t("sm.delete")}</button>
          </td>
        </tr>`;
      }).join("");

  container.innerHTML = `
    <div class="modal-overlay" id="server-modal-backdrop">
      <div class="server-modal-card">
        <div class="server-modal-header">
          <div>
            <div class="server-modal-title">${t("sm.title")}</div>
            <div class="server-modal-path">${escapeHtml(t(view.encrypted ? "sm.pathEncrypted" : "sm.pathPlain", { file: view.file }))}</div>
          </div>
          <button id="btn-server-close" class="btn-icon-sm" title="${escapeHtml(t("sm.close"))}">✕</button>
        </div>
        <div class="server-modal-body">
          <div class="server-toolbar">
            <span>${tp("sm.count", count)}</span>
            <span class="server-toolbar-buttons">
              ${view.locked
                ? `<button class="btn" data-action="forget" ${disabled}>${t("sm.forgotMaster")}</button>`
                : `<button class="btn" data-action="master" ${disabled}>${t("sm.masterButton")}</button>`}
              ${!view.locked && view.remembered
                ? `<button class="btn" data-action="forget-unlock" ${disabled}>${t("master.forgetUnlock")}</button>`
                : ""}
              <button class="btn" data-action="reload" ${disabled}>${t("sm.reload")}</button>
              <button class="btn btn-primary" data-action="add" ${disabled || (view.form ? "disabled" : "")}>${t("sm.add")}</button>
            </span>
          </div>
          ${view.error ? `<div class="server-message server-error" role="alert">${escapeHtml(view.error)}</div>` : ""}
          ${!view.error && view.notice ? `<div class="server-message">${escapeHtml(view.notice)}</div>` : ""}
          <div class="server-table-wrap">
            <table class="server-table">
              <thead>
                <tr><th class="col-order">${t("sm.colOrder")}</th><th class="col-start">${t("sm.colStart")}</th><th class="col-server">${t("sm.colServer")}</th><th class="col-network">${t("sm.colNetwork")}</th><th class="col-nick">${t("sm.colNick")}</th><th class="col-ident">${t("sm.colIdent")}</th><th class="col-actions"></th></tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
          ${view.form ? renderForm(view.form) : ""}
        </div>
      </div>
    </div>`;
  attachServerManagerHandlers(container);
}

function attachServerManagerHandlers(container) {
  document.getElementById("btn-server-close")?.addEventListener("click", closeServerManager);
  document.getElementById("server-modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "server-modal-backdrop") closeServerManager();
  });
  container.querySelectorAll("[data-action]").forEach((button) => {
    button.addEventListener("click", () => onAction(button.dataset.action, button.dataset.index));
  });
  container.querySelectorAll("[data-start]").forEach((input) => {
    input.addEventListener("change", () => toggleStart(Number(input.dataset.start)));
  });
  container.querySelectorAll("[data-move]").forEach((button) => {
    button.addEventListener("click", () => moveRow(Number(button.dataset.position), Number(button.dataset.move)));
  });
  document.getElementById("btn-srv-cancel")?.addEventListener("click", () => {
    view.form = null;
    view.error = "";
    renderServerManager();
  });
  document.getElementById("btn-srv-show")?.addEventListener("click", (e) => {
    const input = document.getElementById("srv-password");
    const shown = input.type === "text";
    input.type = shown ? "password" : "text";
    e.currentTarget.textContent = shown ? t("sm.show") : t("sm.hide");
  });
  document.getElementById("server-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    submitForm();
  });
}
