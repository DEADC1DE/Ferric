import { escapeHtml } from "./utils/ircColors.js";
import { t } from "./i18n/index.js";

const zncState = {
  isOpen: false,
  activeTab: "status",
  networkId: "",
  prefix: "*",
  channel: "",
  serverTarget: "",
  moduleName: "",
  moduleScope: "network",
  cpUser: "",
  cpPass: "",
  cpVar: "AutoClearChanBuffer",
  cpVal: "",
  cpNet: "",
  cpServer: "",
  rawModule: "status",
  rawCommand: "",
  localLog: [],
  lastRenderedReplySig: "",
};

let getSnapshotFn = () => ({ networks: {}, active_network: null });
let sendRawFn = async () => {};
let onCloseFn = () => {};

export function initZncControl({ getSnapshot, sendRaw, onClose }) {
  getSnapshotFn = getSnapshot;
  sendRawFn = sendRaw;
  onCloseFn = onClose;
}

export function isZncControlOpen() {
  return zncState.isOpen;
}

export function closeZncControl() {
  if (!zncState.isOpen) return;
  zncState.isOpen = false;
  const container = document.getElementById("modal-container");
  if (container && container.querySelector("#znc-modal-backdrop")) {
    container.innerHTML = "";
  }
  onCloseFn();
}

export function openZncControl() {
  const snap = getSnapshotFn();
  const netIds = Object.keys(snap.networks || {});
  if (!zncState.networkId || !snap.networks?.[zncState.networkId]) {
    zncState.networkId = snap.active_network && snap.networks?.[snap.active_network]
      ? snap.active_network
      : (netIds[0] || "");
  }
  const activeBuf = snap.networks?.[zncState.networkId]?.active_buffer || "";
  if (activeBuf.startsWith("#")) zncState.channel = activeBuf;
  zncState.isOpen = true;
  renderZncControl();
}

export function refreshZncControl() {
  if (!zncState.isOpen) return;
  const out = document.getElementById("znc-output");
  if (!out) return;
  const lines = collectZncLines();
  const sig = lines.map((l) => l.key).join("\n");
  if (sig === zncState.lastRenderedReplySig) return;
  zncState.lastRenderedReplySig = sig;
  out.innerHTML = lines.length
    ? lines.map((l) => `<div class="znc-log-line${l.isLocal ? " is-sent" : ""}">${escapeHtml(l.text)}</div>`).join("")
    : `<div class="znc-log-empty">${escapeHtml(t("znc.outputEmpty"))}</div>`;
  out.scrollTop = out.scrollHeight;
}

function collectZncLines() {
  const snap = getSnapshotFn();
  const net = snap.networks?.[zncState.networkId];
  const prefix = zncState.prefix || "*";
  const items = [];
  if (net?.buffers) {
    for (const [bufKey, buf] of Object.entries(net.buffers)) {
      const name = buf?.name || bufKey;
      const msgs = buf?.messages || [];
      const isZncQuery = name.startsWith(prefix);
      for (const m of msgs) {
        if (!m?.text) continue;
        const sender = String(m.sender || "");
        if (isZncQuery || sender.startsWith(prefix)) {
          const who = sender === "*" ? name : sender;
          items.push({ ts: m.timestamp || 0, id: m.id || 0, key: `b:${m.id}:${m.timestamp}`, text: `<${who}> ${m.text}`, isLocal: false });
        }
      }
    }
  }
  for (const entry of zncState.localLog) {
    items.push(entry);
  }
  items.sort((a, b) => (a.ts - b.ts) || (a.id - b.id));
  return items.slice(-120);
}

// `shown` is the command as the output panel shows it, for one that carries a password.
async function sendZnc(moduleName, command, shown = command) {
  const cleanMod = String(moduleName || "status").trim().replace(/^\*+/, "") || "status";
  const cleanCmd = String(command || "").trim();
  const prefix = (zncState.prefix || "*").trim() || "*";
  if (!zncState.networkId || !cleanCmd) return;
  const target = `${prefix}${cleanMod}`;
  zncState.localLog.push({
    ts: Date.now(),
    id: 900000000 + zncState.localLog.length,
    key: `l:${zncState.localLog.length}:${String(shown).trim()}`,
    text: `-> ${target}: ${String(shown).trim()}`,
    isLocal: true,
  });
  if (zncState.localLog.length > 60) zncState.localLog.shift();
  refreshZncControl();
  await sendRawFn(zncState.networkId, `PRIVMSG ${target} :${cleanCmd}`);
}

function btn(mod, cmd, label, cls = "btn btn-secondary") {
  return `<button type="button" class="${cls}" data-znc-mod="${escapeHtml(mod)}" data-znc-cmd="${escapeHtml(cmd)}">${escapeHtml(label)}</button>`;
}

function renderTabBody(hasNet) {
  const dis = hasNet ? "" : " disabled";
  if (zncState.activeTab === "status") {
    return `
      <div class="znc-section">
        <div class="znc-section-title">${escapeHtml(t("znc.secInfo"))}</div>
        <div class="znc-btn-grid">
          ${btn("status", "Version", "Version")}
          ${btn("status", "Uptime", "Uptime")}
          ${btn("status", "Traffic", "Traffic")}
          ${btn("status", "ListClients", "ListClients")}
          ${btn("status", "ListNetworks", "ListNetworks")}
          ${btn("status", "ListServers", "ListServers")}
          ${btn("status", "ListChans", "ListChans")}
          ${btn("status", "Topics", "Topics")}
          ${btn("status", "SaveConfig", "SaveConfig", "btn btn-primary")}
          ${btn("status", "Rehash", "Rehash")}
        </div>
      </div>
      <div class="znc-section">
        <div class="znc-section-title">${escapeHtml(t("znc.secConnection"))}</div>
        <div class="znc-inline-row">
          ${btn("status", "Connect", "Connect")}
          ${btn("status", "Disconnect", "Disconnect")}
          <input type="text" id="znc-server-arg" class="form-input form-input-sm" value="${escapeHtml(zncState.serverTarget)}" placeholder="${escapeHtml(t("znc.serverPlaceholder"))}" style="flex:1;" />
          <button type="button" class="btn btn-secondary" id="znc-btn-jump"${dis}>Jump</button>
        </div>
      </div>
      <div class="znc-section">
        <div class="znc-section-title">${escapeHtml(t("znc.secChannels"))}</div>
        <div class="znc-inline-row" style="margin-bottom:6px;">
          <input type="text" id="znc-chan" class="form-input form-input-sm" value="${escapeHtml(zncState.channel)}" placeholder="#channel" style="flex:1;" />
        </div>
        <div class="znc-btn-grid">
          <button type="button" class="btn btn-secondary" data-znc-chan-cmd="Attach"${dis}>Attach</button>
          <button type="button" class="btn btn-secondary" data-znc-chan-cmd="Detach"${dis}>Detach</button>
          <button type="button" class="btn btn-secondary" data-znc-chan-cmd="EnableChan"${dis}>EnableChan</button>
          <button type="button" class="btn btn-secondary" data-znc-chan-cmd="DisableChan"${dis}>DisableChan</button>
          <button type="button" class="btn btn-secondary" data-znc-chan-cmd="PlayBuffer"${dis}>PlayBuffer</button>
          <button type="button" class="btn btn-secondary" data-znc-chan-cmd="ClearBuffer"${dis}>ClearBuffer</button>
          ${btn("status", "ClearAllChannelBuffers", "ClearAllChannelBuffers")}
        </div>
      </div>
    `;
  }
  if (zncState.activeTab === "modules") {
    return `
      <div class="znc-section">
        <div class="znc-section-title">${escapeHtml(t("znc.secModList"))}</div>
        <div class="znc-btn-grid">
          ${btn("status", "ListMods", "ListMods")}
          ${btn("status", "ListAvailMods", "ListAvailMods")}
        </div>
      </div>
      <div class="znc-section">
        <div class="znc-section-title">${escapeHtml(t("znc.secModManage"))}</div>
        <div class="znc-inline-row">
          <input type="text" id="znc-mod-name" class="form-input form-input-sm" value="${escapeHtml(zncState.moduleName)}" placeholder="controlpanel, sasl, keepnick..." style="flex:1;" />
          <select id="znc-mod-scope" class="form-input form-input-sm" style="width:110px;">
            ${["network", "user", "global"].map((s) => `<option value="${s}" ${zncState.moduleScope === s ? "selected" : ""}>--type=${s}</option>`).join("")}
          </select>
          <button type="button" class="btn btn-primary" data-znc-mod-op="LoadMod"${dis}>LoadMod</button>
          <button type="button" class="btn btn-secondary" data-znc-mod-op="UnloadMod"${dis}>UnloadMod</button>
          <button type="button" class="btn btn-secondary" data-znc-mod-op="ReloadMod"${dis}>ReloadMod</button>
        </div>
      </div>
    `;
  }
  if (zncState.activeTab === "controlpanel") {
    const vars = ["AutoClearChanBuffer", "AutoClearQueryBuffer", "BufferSize", "MultiClients", "Nick", "AltNick", "Ident", "RealName", "BindHost", "JoinDelay"];
    return `
      <div class="znc-section">
        <div class="znc-btn-grid">
          ${btn("status", "LoadMod controlpanel", "Load controlpanel")}
          ${btn("controlpanel", "ListUsers", "ListUsers")}
          ${btn("controlpanel", "Help", "Help")}
        </div>
      </div>
      <div class="znc-section">
        <div class="znc-section-title">${escapeHtml(t("znc.secUsers"))}</div>
        <div class="znc-inline-row">
          <input type="text" id="znc-cp-user" class="form-input form-input-sm" value="${escapeHtml(zncState.cpUser)}" placeholder="${escapeHtml(t("znc.userPlaceholder"))}" style="flex:1;" />
          <input type="password" id="znc-cp-pass" class="form-input form-input-sm" value="${escapeHtml(zncState.cpPass)}" placeholder="${escapeHtml(t("znc.passPlaceholder"))}" style="flex:1;" />
          <button type="button" class="btn btn-primary" id="znc-cp-adduser"${dis}>AddUser</button>
          <button type="button" class="btn btn-secondary" id="znc-cp-deluser"${dis}>DelUser</button>
        </div>
      </div>
      <div class="znc-section">
        <div class="znc-section-title">${escapeHtml(t("znc.secVars"))}</div>
        <div class="znc-inline-row" style="margin-bottom:6px;">
          <input type="text" id="znc-cp-var" list="znc-cp-vars" class="form-input form-input-sm" value="${escapeHtml(zncState.cpVar)}" style="flex:1;" />
          <datalist id="znc-cp-vars">${vars.map((v) => `<option value="${v}">`).join("")}</datalist>
          <input type="text" id="znc-cp-val" class="form-input form-input-sm" value="${escapeHtml(zncState.cpVal)}" placeholder="value (true / false / 500...)" style="flex:1;" />
          <button type="button" class="btn btn-secondary" id="znc-cp-get"${dis}>Get</button>
          <button type="button" class="btn btn-primary" id="znc-cp-set"${dis}>Set</button>
        </div>
        <div class="znc-inline-row">
          <input type="text" id="znc-cp-net" class="form-input form-input-sm" value="${escapeHtml(zncState.cpNet)}" placeholder="network" style="flex:1;" />
          <input type="text" id="znc-cp-srv" class="form-input form-input-sm" value="${escapeHtml(zncState.cpServer)}" placeholder="irc.host +6697 [pass]" style="flex:1;" />
          <button type="button" class="btn btn-secondary" id="znc-cp-addnet"${dis}>AddNetwork</button>
          <button type="button" class="btn btn-secondary" id="znc-cp-addsrv"${dis}>AddServer</button>
        </div>
      </div>
    `;
  }
  return `
    <div class="znc-section">
      <div class="znc-section-title">${escapeHtml(t("znc.secRaw"))}</div>
      <form id="znc-raw-form" class="znc-inline-row">
        <input type="text" id="znc-raw-mod" class="form-input form-input-sm" value="${escapeHtml(zncState.rawModule)}" placeholder="status" style="width:130px;" />
        <input type="text" id="znc-raw-cmd" class="form-input form-input-sm" value="${escapeHtml(zncState.rawCommand)}" placeholder="Help / SetBindHost ... " style="flex:1;" />
        <button type="submit" class="btn btn-primary"${dis}>${escapeHtml(t("znc.send"))}</button>
      </form>
    </div>
  `;
}

export function renderZncControl() {
  const container = document.getElementById("modal-container");
  if (!container || !zncState.isOpen) return;
  const snap = getSnapshotFn();
  const nets = Object.values(snap.networks || {});
  const hasNet = Boolean(zncState.networkId && snap.networks?.[zncState.networkId]);
  const netOptions = nets.length
    ? nets.map((n) => {
      const label = n.label || n.id;
      const stateTxt = n.connected ? "" : ` (${t("status.disconnected")})`;
      return `<option value="${escapeHtml(n.id)}" ${n.id === zncState.networkId ? "selected" : ""}>${escapeHtml(label + stateTxt)}</option>`;
    }).join("")
    : `<option value="">${escapeHtml(t("znc.noNetwork"))}</option>`;

  const tabs = [
    ["status", t("znc.tabStatus")],
    ["modules", t("znc.tabModules")],
    ["controlpanel", "ControlPanel"],
    ["raw", t("znc.tabRaw")],
  ];

  container.innerHTML = `
    <div class="modal-overlay" id="znc-modal-backdrop">
      <div class="modal-card znc-modal-card" role="dialog" aria-modal="true" aria-labelledby="znc-title">
        <div class="abook-header">
          <div class="abook-title" id="znc-title">${escapeHtml(t("znc.title"))}</div>
          <button type="button" class="btn-icon-sm" id="znc-close" aria-label="${escapeHtml(t("sm.close"))}">✕</button>
        </div>
        <div class="znc-top-bar">
          <label class="znc-top-field">
            <span>${escapeHtml(t("znc.network"))}</span>
            <select id="znc-net-select" class="form-input form-input-sm">${netOptions}</select>
          </label>
          <label class="znc-top-field" style="width:90px;">
            <span>${escapeHtml(t("znc.prefix"))}</span>
            <input type="text" id="znc-prefix" class="form-input form-input-sm" value="${escapeHtml(zncState.prefix)}" maxlength="4" />
          </label>
        </div>
        <div class="abook-tabs">
          ${tabs.map(([id, label]) => `<button type="button" class="abook-tab-btn${zncState.activeTab === id ? " is-active" : ""}" data-znc-tab="${id}">${escapeHtml(label)}</button>`).join("")}
        </div>
        <div class="znc-body">
          ${renderTabBody(hasNet)}
          <div class="znc-output-wrap">
            <div class="znc-output-head">
              <span>${escapeHtml(t("znc.output"))}</span>
              <button type="button" class="btn btn-secondary btn-sm" id="znc-clear-log">${escapeHtml(t("znc.clear"))}</button>
            </div>
            <div class="znc-output" id="znc-output"></div>
          </div>
        </div>
      </div>
    </div>
  `;

  zncState.lastRenderedReplySig = "";
  refreshZncControl();
  attachEvents(container, hasNet);
}

function syncInputs(container) {
  const val = (id, cur) => container.querySelector(`#${id}`)?.value ?? cur;
  zncState.prefix = val("znc-prefix", zncState.prefix) || "*";
  zncState.channel = val("znc-chan", zncState.channel);
  zncState.serverTarget = val("znc-server-arg", zncState.serverTarget);
  zncState.moduleName = val("znc-mod-name", zncState.moduleName);
  zncState.moduleScope = val("znc-mod-scope", zncState.moduleScope);
  zncState.cpUser = val("znc-cp-user", zncState.cpUser);
  zncState.cpPass = val("znc-cp-pass", zncState.cpPass);
  zncState.cpVar = val("znc-cp-var", zncState.cpVar);
  zncState.cpVal = val("znc-cp-val", zncState.cpVal);
  zncState.cpNet = val("znc-cp-net", zncState.cpNet);
  zncState.cpServer = val("znc-cp-srv", zncState.cpServer);
  zncState.rawModule = val("znc-raw-mod", zncState.rawModule);
  zncState.rawCommand = val("znc-raw-cmd", zncState.rawCommand);
}

function attachEvents(container, hasNet) {
  container.querySelector("#znc-close")?.addEventListener("click", closeZncControl);
  container.querySelector("#znc-net-select")?.addEventListener("change", (e) => {
    syncInputs(container);
    zncState.networkId = e.target.value;
    renderZncControl();
  });
  container.querySelector("#znc-prefix")?.addEventListener("change", (e) => {
    zncState.prefix = e.target.value.trim() || "*";
    zncState.lastRenderedReplySig = "";
    refreshZncControl();
  });
  container.querySelectorAll("[data-znc-tab]").forEach((el) => {
    el.addEventListener("click", () => {
      syncInputs(container);
      zncState.activeTab = el.dataset.zncTab;
      renderZncControl();
    });
  });
  container.querySelector("#znc-clear-log")?.addEventListener("click", () => {
    zncState.localLog = [];
    zncState.lastRenderedReplySig = "";
    refreshZncControl();
  });

  if (!hasNet) return;

  container.querySelectorAll("[data-znc-mod][data-znc-cmd]").forEach((el) => {
    el.addEventListener("click", () => {
      syncInputs(container);
      void sendZnc(el.dataset.zncMod, el.dataset.zncCmd);
    });
  });
  container.querySelector("#znc-btn-jump")?.addEventListener("click", () => {
    syncInputs(container);
    const arg = zncState.serverTarget.trim();
    void sendZnc("status", arg ? `Jump ${arg}` : "Jump");
  });
  container.querySelectorAll("[data-znc-chan-cmd]").forEach((el) => {
    el.addEventListener("click", () => {
      syncInputs(container);
      const ch = zncState.channel.trim();
      if (!ch) return;
      void sendZnc("status", `${el.dataset.zncChanCmd} ${ch}`);
    });
  });
  container.querySelectorAll("[data-znc-mod-op]").forEach((el) => {
    el.addEventListener("click", () => {
      syncInputs(container);
      const mod = zncState.moduleName.trim();
      if (!mod) return;
      void sendZnc("status", `${el.dataset.zncModOp} --type=${zncState.moduleScope} ${mod}`);
    });
  });
  container.querySelector("#znc-cp-adduser")?.addEventListener("click", () => {
    syncInputs(container);
    if (zncState.cpUser.trim() && zncState.cpPass) {
      const user = zncState.cpUser.trim();
      void sendZnc("controlpanel", `AddUser ${user} ${zncState.cpPass}`, `AddUser ${user} ${t("znc.hidden")}`);
      zncState.cpPass = "";
      const passInput = container.querySelector("#znc-cp-pass");
      if (passInput) passInput.value = "";
    }
  });
  container.querySelector("#znc-cp-deluser")?.addEventListener("click", () => {
    syncInputs(container);
    if (zncState.cpUser.trim()) void sendZnc("controlpanel", `DelUser ${zncState.cpUser.trim()}`);
  });
  container.querySelector("#znc-cp-get")?.addEventListener("click", () => {
    syncInputs(container);
    const v = zncState.cpVar.trim();
    if (!v) return;
    const u = zncState.cpUser.trim();
    void sendZnc("controlpanel", u ? `Get ${v} ${u}` : `Get ${v}`);
  });
  container.querySelector("#znc-cp-set")?.addEventListener("click", () => {
    syncInputs(container);
    const v = zncState.cpVar.trim();
    const u = zncState.cpUser.trim();
    const val = zncState.cpVal.trim();
    if (v && u && val) void sendZnc("controlpanel", `Set ${v} ${u} ${val}`);
  });
  container.querySelector("#znc-cp-addnet")?.addEventListener("click", () => {
    syncInputs(container);
    const u = zncState.cpUser.trim();
    const n = zncState.cpNet.trim();
    if (u && n) void sendZnc("controlpanel", `AddNetwork ${u} ${n}`);
  });
  container.querySelector("#znc-cp-addsrv")?.addEventListener("click", () => {
    syncInputs(container);
    const u = zncState.cpUser.trim();
    const n = zncState.cpNet.trim();
    const s = zncState.cpServer.trim();
    if (u && n && s) void sendZnc("controlpanel", `AddServer ${u} ${n} ${s}`);
  });
  container.querySelector("#znc-raw-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    syncInputs(container);
    if (zncState.rawCommand.trim()) {
      void sendZnc(zncState.rawModule || "status", zncState.rawCommand);
    }
  });
}
