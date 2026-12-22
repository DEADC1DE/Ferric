import { t } from "./i18n/index.js";

const STORAGE_KEY = "ferric.unrealRpc";

let rpcCall = null;
let onCloseCb = null;
let modalEl = null;
let activeTab = "users";
let busy = false;
let errorText = "";
let outputText = "";
let usersData = [];
let channelsData = [];
let bansData = [];
let rawMethod = "stats.get";
let rawParams = '{"object_detail_level": 2}';

function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return { url: "https://127.0.0.1:8600/api", username: "", insecureTls: true };
}

function savePrefs(prefs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      url: prefs.url || "",
      username: prefs.username || "",
      insecureTls: Boolean(prefs.insecureTls),
    }));
  } catch { /* ignore */ }
}

let connPrefs = loadPrefs();
let rpcPassword = "";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function initUnrealAdmin({ callRpc, onClose } = {}) {
  rpcCall = callRpc || null;
  onCloseCb = onClose || null;
}

export function isUnrealAdminOpen() {
  return Boolean(modalEl);
}

export function closeUnrealAdmin() {
  if (modalEl) {
    modalEl.remove();
    modalEl = null;
    if (onCloseCb) onCloseCb();
  }
}

export function openUnrealAdmin() {
  if (modalEl) {
    renderUnrealAdmin();
    return;
  }
  modalEl = document.createElement("div");
  modalEl.id = "unreal-modal-backdrop";
  modalEl.className = "modal-overlay";
  modalEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeUnrealAdmin();
    }
  });
  document.body.appendChild(modalEl);
  renderUnrealAdmin();
}

async function runRpc(method, params = {}) {
  if (!rpcCall) throw new Error(t("ua.desktopOnly"));
  savePrefs(connPrefs);
  return await rpcCall({
    url: connPrefs.url,
    username: connPrefs.username,
    password: rpcPassword,
    method,
    params,
    insecureTls: Boolean(connPrefs.insecureTls),
  });
}

async function refreshTab() {
  if (busy) return;
  busy = true;
  errorText = "";
  renderUnrealAdmin();
  try {
    if (activeTab === "users") {
      const res = await runRpc("user.list", { object_detail_level: 2 });
      usersData = Array.isArray(res?.list) ? res.list : [];
    } else if (activeTab === "channels") {
      const res = await runRpc("channel.list", { object_detail_level: 2 });
      channelsData = Array.isArray(res?.list) ? res.list : [];
    } else if (activeTab === "bans") {
      const res = await runRpc("server_ban.list", {});
      bansData = Array.isArray(res?.list) ? res.list : [];
    } else if (activeTab === "rpc") {
      const parsed = rawParams.trim() ? JSON.parse(rawParams) : {};
      const res = await runRpc(rawMethod.trim(), parsed);
      outputText = JSON.stringify(res, null, 2);
    }
  } catch (err) {
    errorText = String(err?.message || err);
  } finally {
    busy = false;
    renderUnrealAdmin();
  }
}

function renderUsersTable() {
  if (!usersData.length) return `<div class="ua-empty">${esc(t("ua.noData"))}</div>`;
  const rows = usersData.map((u) => {
    const nick = u.name || "";
    const host = u.user?.vhost || u.hostname || u.ip || "";
    const cc = u.geoip?.country_code || "";
    const rep = u.user?.reputation ?? "";
    const groups = Array.isArray(u.user?.security_groups) ? u.user.security_groups.join(", ") : "";
    return `<tr>
      <td><strong>${esc(nick)}</strong></td>
      <td>${esc(host)}</td>
      <td>${esc(cc)}</td>
      <td>${esc(rep)}</td>
      <td>${esc(groups)}</td>
      <td class="ua-actions">
        <button type="button" class="btn btn-sm" data-ua-kill="${esc(nick)}">${esc(t("ua.kill"))}</button>
        <button type="button" class="btn btn-sm" data-ua-gline="${esc(u.ip || u.hostname || "")}">${esc(t("ua.gline"))}</button>
      </td>
    </tr>`;
  }).join("");
  return `<table class="ua-table">
    <thead><tr><th>${esc(t("ua.colNick"))}</th><th>${esc(t("ua.colHost"))}</th><th>GeoIP</th><th>Rep</th><th>${esc(t("ua.colGroups"))}</th><th></th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

function renderChannelsTable() {
  if (!channelsData.length) return `<div class="ua-empty">${esc(t("ua.noData"))}</div>`;
  const rows = channelsData.map((c) => `<tr>
    <td><strong>${esc(c.name || "")}</strong></td>
    <td>${esc(c.num_users ?? "")}</td>
    <td>${esc(c.modes || "")}</td>
    <td>${esc(c.topic || "")}</td>
  </tr>`).join("");
  return `<table class="ua-table">
    <thead><tr><th>${esc(t("ua.colChannel"))}</th><th>${esc(t("ua.colUsers"))}</th><th>${esc(t("ua.colModes"))}</th><th>${esc(t("ua.colTopic"))}</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

function renderBansTable() {
  const rows = bansData.map((b) => `<tr>
    <td>${esc(b.type || "")}</td>
    <td><code>${esc(b.name || "")}</code></td>
    <td>${esc(b.reason || "")}</td>
    <td>${esc(b.set_by || "")}</td>
    <td class="ua-actions">
      <button type="button" class="btn btn-sm" data-ua-delban="${esc(b.name || "")}" data-ua-bantype="${esc(b.type || "gline")}">${esc(t("ua.remove"))}</button>
    </td>
  </tr>`).join("");
  return `
    <div class="ua-ban-add">
      <select id="ua-ban-type" class="form-input"><option value="gline">gline</option><option value="gzline">gzline</option><option value="shun">shun</option></select>
      <input id="ua-ban-mask" type="text" class="form-input" placeholder="*@1.2.3.4">
      <input id="ua-ban-reason" type="text" class="form-input" placeholder="${esc(t("ua.banReason"))}" value="Banned">
      <button type="button" id="ua-ban-submit" class="btn">${esc(t("ua.addBan"))}</button>
    </div>
    ${bansData.length ? `<table class="ua-table">
      <thead><tr><th>${esc(t("ua.colType"))}</th><th>${esc(t("ua.colMask"))}</th><th>${esc(t("ua.colReason"))}</th><th>${esc(t("ua.colSetBy"))}</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table>` : `<div class="ua-empty">${esc(t("ua.noData"))}</div>`}`;
}

function renderRpcTab() {
  return `
    <div class="ua-rpc-form">
      <input id="ua-rpc-method" type="text" class="form-input" value="${esc(rawMethod)}" placeholder="user.list">
      <input id="ua-rpc-params" type="text" class="form-input" value="${esc(rawParams)}" placeholder='{"object_detail_level": 2}'>
      <button type="button" id="ua-rpc-run" class="btn">${esc(t("ua.run"))}</button>
    </div>
    <pre class="ua-json-out">${esc(outputText)}</pre>
  `;
}

export function renderUnrealAdmin() {
  if (!modalEl) return;
  let body = "";
  if (activeTab === "users") body = renderUsersTable();
  else if (activeTab === "channels") body = renderChannelsTable();
  else if (activeTab === "bans") body = renderBansTable();
  else body = renderRpcTab();

  modalEl.innerHTML = `
    <div class="modal-card ua-modal" role="dialog" aria-modal="true" aria-label="${esc(t("ua.title"))}">
      <div class="modal-header">
        <h3>${esc(t("ua.title"))}</h3>
        <button type="button" id="ua-close" class="btn btn-sm">${esc(t("sm.close"))}</button>
      </div>
      <div class="ua-conn-bar">
        <input id="ua-url" type="text" class="form-input" value="${esc(connPrefs.url)}" placeholder="https://127.0.0.1:8600/api">
        <input id="ua-user" type="text" class="form-input" value="${esc(connPrefs.username)}" placeholder="${esc(t("ua.rpcUser"))}">
        <input id="ua-pass" type="password" class="form-input" value="${esc(rpcPassword)}" placeholder="${esc(t("ua.rpcPass"))}">
        <label class="ua-tls-opt"><input id="ua-insecure" type="checkbox" ${connPrefs.insecureTls ? "checked" : ""}> ${esc(t("ua.allowSelfSigned"))}</label>
        <button type="button" id="ua-refresh" class="btn" ${busy ? "disabled" : ""}>${esc(busy ? t("tb.connecting") : t("ua.connectRefresh"))}</button>
      </div>
      <div class="ua-tabs">
        ${["users", "channels", "bans", "rpc"].map((tab) =>
          `<button type="button" class="ua-tab${activeTab === tab ? " is-active" : ""}" data-ua-tab="${tab}">${esc(t(`ua.tab.${tab}`))}</button>`
        ).join("")}
      </div>
      ${errorText ? `<div class="ua-error">${esc(errorText)}</div>` : ""}
      <div class="ua-body">${body}</div>
    </div>
  `;

  modalEl.querySelector("#ua-close")?.addEventListener("click", closeUnrealAdmin);
  modalEl.querySelector("#ua-url")?.addEventListener("input", (e) => { connPrefs.url = e.target.value; });
  modalEl.querySelector("#ua-user")?.addEventListener("input", (e) => { connPrefs.username = e.target.value; });
  modalEl.querySelector("#ua-pass")?.addEventListener("input", (e) => { rpcPassword = e.target.value; });
  modalEl.querySelector("#ua-insecure")?.addEventListener("change", (e) => { connPrefs.insecureTls = e.target.checked; });
  modalEl.querySelector("#ua-refresh")?.addEventListener("click", () => void refreshTab());

  modalEl.querySelectorAll("[data-ua-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeTab = btn.dataset.uaTab;
      if (activeTab !== "rpc") void refreshTab();
      else renderUnrealAdmin();
    });
  });

  modalEl.querySelector("#ua-rpc-method")?.addEventListener("input", (e) => { rawMethod = e.target.value; });
  modalEl.querySelector("#ua-rpc-params")?.addEventListener("input", (e) => { rawParams = e.target.value; });
  modalEl.querySelector("#ua-rpc-run")?.addEventListener("click", () => void refreshTab());

  modalEl.querySelectorAll("[data-ua-kill]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!await window.confirm(t("ua.confirmKill", { nick: btn.dataset.uaKill }))) return;
      try {
        await runRpc("user.kill", { nick: btn.dataset.uaKill, reason: "Killed via UnrealIRCd Admin" });
        await refreshTab();
      } catch (err) {
        errorText = String(err?.message || err);
        renderUnrealAdmin();
      }
    });
  });

  modalEl.querySelectorAll("[data-ua-gline]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const target = btn.dataset.uaGline;
      if (!target) return;
      const mask = target.includes("@") ? target : `*@${target}`;
      if (!await window.confirm(t("ua.confirmGline", { mask }))) return;
      try {
        await runRpc("server_ban.add", { name: mask, type: "gline", reason: "Banned via UnrealIRCd Admin", duration_string: "1d" });
        await refreshTab();
      } catch (err) {
        errorText = String(err?.message || err);
        renderUnrealAdmin();
      }
    });
  });

  modalEl.querySelector("#ua-ban-submit")?.addEventListener("click", async () => {
    const type = modalEl.querySelector("#ua-ban-type")?.value || "gline";
    const name = modalEl.querySelector("#ua-ban-mask")?.value?.trim() || "";
    const reason = modalEl.querySelector("#ua-ban-reason")?.value?.trim() || "Banned";
    if (!name) return;
    try {
      await runRpc("server_ban.add", { name, type, reason, duration_string: "1d" });
      await refreshTab();
    } catch (err) {
      errorText = String(err?.message || err);
      renderUnrealAdmin();
    }
  });

  modalEl.querySelectorAll("[data-ua-delban]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await runRpc("server_ban.del", { name: btn.dataset.uaDelban, type: btn.dataset.uaBantype || "gline" });
        await refreshTab();
      } catch (err) {
        errorText = String(err?.message || err);
        renderUnrealAdmin();
      }
    });
  });
}
