import { t } from "./i18n/index.js";
import { escapeHtml } from "./utils/ircColors.js";

const TRUSTED_HOSTS_KEY = "ferric.trustedPreviewHosts.v1";
const PREVIEW_MAX_CACHE = 400;
const previewCache = new Map();
const pendingPreviewUrls = new Set();

function loadTrustedHosts() {
  try {
    const raw = JSON.parse(localStorage.getItem(TRUSTED_HOSTS_KEY) || "[]");
    return new Set(Array.isArray(raw) ? raw.map((h) => String(h).toLowerCase()).filter(Boolean) : []);
  } catch {
    return new Set();
  }
}

let trustedHosts = loadTrustedHosts();

export function isPreviewHostTrusted(host) {
  return Boolean(host && trustedHosts.has(host.toLowerCase()));
}

export function trustPreviewHost(host) {
  const clean = String(host || "").trim().toLowerCase();
  if (!clean) return;
  trustedHosts.add(clean);
  try {
    localStorage.setItem(TRUSTED_HOSTS_KEY, JSON.stringify([...trustedHosts]));
  } catch {}
}

export function untrustPreviewHost(host) {
  const clean = String(host || "").trim().toLowerCase();
  if (!clean) return;
  trustedHosts.delete(clean);
  try {
    localStorage.setItem(TRUSTED_HOSTS_KEY, JSON.stringify([...trustedHosts]));
  } catch {}
}

export function extractHttpsUrls(text) {
  if (!text || typeof text !== "string" || !text.includes("https://")) return [];
  const clean = text.replace(/\x03(?:\d{1,2}(?:,\d{1,2})?)?|[\x02\x0f\x11\x16\x1d\x1e\x1f]/g, "");
  const matches = clean.match(/https:\/\/[^\s<>"{}|\\^`[\]\x00-\x1f]+/gi) || [];
  const seen = new Set();
  const out = [];
  for (const raw of matches) {
    const trimmed = raw.replace(/[.,;:!?)]+$/, "");
    if (trimmed.length > 1024 || seen.has(trimmed)) continue;
    try {
      const u = new URL(trimmed);
      if (u.protocol !== "https:" || !u.hostname.includes(".")) continue;
      seen.add(trimmed);
      out.push({ url: u.href, host: u.hostname.toLowerCase() });
      if (out.length >= 2) break;
    } catch {}
  }
  return out;
}

export function requestLinkPreview(url, { invoke, onUpdate }) {
  if (!url || pendingPreviewUrls.has(url)) return;
  const cached = previewCache.get(url);
  if (cached && cached.status === "ready") return;
  pendingPreviewUrls.add(url);
  previewCache.set(url, { status: "loading" });
  if (previewCache.size > PREVIEW_MAX_CACHE) {
    const first = previewCache.keys().next().value;
    if (first) previewCache.delete(first);
  }
  invoke("fetch_link_preview", { url })
    .then((data) => {
      previewCache.set(url, { status: "ready", data });
    })
    .catch(() => {
      previewCache.set(url, { status: "error" });
    })
    .finally(() => {
      pendingPreviewUrls.delete(url);
      onUpdate();
    });
}

export function renderMessagePreviewsHtml(msg, { canFetch, invoke, onUpdate }) {
  if (!canFetch || msg.redacted || msg.is_notice || msg.sender === "*") return "";
  const urls = extractHttpsUrls(msg.text);
  if (!urls.length) return "";
  const cards = [];
  for (const { url, host } of urls) {
    const entry = previewCache.get(url);
    const trusted = isPreviewHostTrusted(host);
    if (entry?.status === "ready" && entry.data) {
      const p = entry.data;
      const thumb = p.thumbnail_data
        ? `<img class="msg-preview-thumb" src="${p.thumbnail_data}" alt="" loading="lazy"/>`
        : "";
      const meta = (p.title || p.description || p.site_name)
        ? `<div class="msg-preview-meta">
            ${p.site_name ? `<div class="msg-preview-site">${escapeHtml(p.site_name)}</div>` : ""}
            ${p.title ? `<div class="msg-preview-title">${escapeHtml(p.title)}</div>` : ""}
            ${p.description ? `<div class="msg-preview-desc">${escapeHtml(p.description)}</div>` : ""}
          </div>`
        : "";
      const badge = p.kind === "video" ? `<span class="msg-preview-badge">VIDEO · ${escapeHtml(host)}</span>` : "";
      cards.push(`<div class="msg-preview-card kind-${escapeHtml(p.kind)}" data-preview-open="${escapeHtml(url)}">${thumb}${meta}${badge}</div>`);
    } else if (entry?.status === "loading") {
      cards.push(`<div class="msg-preview-prompt">${escapeHtml(t("preview.loading", { host }))}</div>`);
    } else if (entry?.status === "error") {
      if (!trusted) {
        cards.push(`<div class="msg-preview-prompt">${escapeHtml(t("preview.failed", { host }))}</div>`);
      }
    } else if (trusted) {
      queueMicrotask(() => requestLinkPreview(url, { invoke, onUpdate }));
      cards.push(`<div class="msg-preview-prompt">${escapeHtml(t("preview.loading", { host }))}</div>`);
    } else {
      cards.push(
        `<div class="msg-preview-prompt">` +
          `<button type="button" class="msg-preview-btn" data-preview-url="${escapeHtml(url)}" data-preview-host="${escapeHtml(host)}">${escapeHtml(t("preview.load", { host }))}</button>` +
          `<button type="button" class="msg-preview-btn is-trust" data-trust-host="${escapeHtml(host)}" data-preview-url="${escapeHtml(url)}">${escapeHtml(t("preview.trustHost", { host }))}</button>` +
        `</div>`
      );
    }
  }
  return cards.length ? `<div class="msg-previews">${cards.join("")}</div>` : "";
}

export function previewCacheSig(msg) {
  const urls = extractHttpsUrls(msg.text);
  if (!urls.length) return "";
  return urls.map(({ url, host }) => {
    const st = previewCache.get(url)?.status || (isPreviewHostTrusted(host) ? "trusted" : "ask");
    return `${url}:${st}`;
  }).join(",");
}

export function openProfileMetadataDialog({ net, invoke, refresh, openAvatar }) {
  if (!net || document.querySelector(".ircv3-modal")) return;
  const meta = net.metadata?.[String(net.nick || "").toLowerCase()] || {};
  const caps = Array.isArray(net.caps) ? net.caps : [];
  const hasMeta = net.connected && (caps.includes("draft/metadata") || (caps.includes("draft/metadata-2") && caps.includes("batch")));
  const dialog = document.createElement("dialog");
  dialog.className = "ircv3-modal";
  dialog.innerHTML = `<form class="ircv3-form">
    <h3 class="ircv3-title">${escapeHtml(t("meta.title"))}</h3>
    <p class="ircv3-sub">${escapeHtml(hasMeta ? t("avatar.support") : t("meta.unavailable"))}</p>
    <label class="ircv3-field"><span>${escapeHtml(t("meta.displayName"))}</span><input name="display-name" maxlength="128" value="${escapeHtml(meta.display_name || "")}"/></label>
    <label class="ircv3-field"><span>${escapeHtml(t("meta.color"))}</span><div class="ircv3-color-row"><input name="color" type="text" placeholder="#5865f2" maxlength="7" value="${escapeHtml(meta.color || "")}"/><input name="colorPicker" type="color" value="${/^#[0-9a-fA-F]{6}$/.test(meta.color || "") ? escapeHtml(meta.color) : "#5865f2"}"/></div></label>
    <label class="ircv3-field"><span>${escapeHtml(t("meta.status"))}</span><input name="status" maxlength="200" value="${escapeHtml(meta.status || "")}"/></label>
    <label class="ircv3-field"><span>${escapeHtml(t("meta.pronouns"))}</span><input name="pronouns" maxlength="80" value="${escapeHtml(meta.pronouns || "")}"/></label>
    <label class="ircv3-field"><span>${escapeHtml(t("meta.homepage"))}</span><input name="homepage" type="url" maxlength="350" placeholder="https://…" value="${escapeHtml(meta.homepage || "")}"/></label>
    <div class="ircv3-actions">
      <button type="button" class="btn" data-open-avatar>${escapeHtml(t("avatar.menu"))}</button>
      <span class="ircv3-spacer"></span>
      <button type="button" class="btn" data-close>${escapeHtml(t("common.cancel"))}</button>
      <button type="submit" class="btn btn-primary" ${hasMeta ? "" : "disabled"}>${escapeHtml(t("meta.save"))}</button>
    </div>
  </form>`;
  const form = dialog.querySelector("form");
  const colorText = form.elements.color;
  const colorPicker = form.elements.colorPicker;
  colorPicker.addEventListener("input", () => { colorText.value = colorPicker.value; });
  colorText.addEventListener("input", () => {
    if (/^#[0-9a-fA-F]{6}$/.test(colorText.value)) colorPicker.value = colorText.value;
  });
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  dialog.querySelector("[data-open-avatar]").onclick = () => {
    dialog.close();
    openAvatar(net.nick);
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!hasMeta) return;
    const keys = ["display-name", "color", "status", "pronouns", "homepage"];
    for (const k of keys) {
      const val = String(form.elements[k].value || "").replace(/[\r\n\0]/g, "").trim();
      const prevVal = k === "display-name" ? (meta.display_name || "") : (meta[k] || "");
      if (val !== prevVal) {
        const line = val ? `METADATA * SET ${k} :${val}` : `METADATA * SET ${k}`;
        await invoke("send_raw", { network: net.id, raw: line }).catch(() => {});
      }
    }
    dialog.close();
    refresh();
  };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

export function openGlobalSearchDialog({ query = "", activeNetwork, invoke, onJump }) {
  if (document.querySelector(".ircv3-modal")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "ircv3-modal ircv3-search-modal";
  dialog.innerHTML = `<div class="ircv3-form">
    <div class="ircv3-head-row">
      <h3 class="ircv3-title">${escapeHtml(t("search.title"))}</h3>
      <button type="button" class="btn" data-close>×</button>
    </div>
    <form class="ircv3-search-controls">
      <input name="query" class="form-input" type="search" placeholder="${escapeHtml(t("search.placeholder"))}" autofocus/>
      <input name="buffer" class="form-input" type="text" placeholder="${escapeHtml(t("search.channel"))}"/>
      <input name="sender" class="form-input" type="text" placeholder="${escapeHtml(t("search.sender"))}"/>
      <label class="ircv3-check"><input name="links" type="checkbox"/> ${escapeHtml(t("search.links"))}</label>
      <label class="ircv3-check"><input name="mentions" type="checkbox"/> ${escapeHtml(t("search.mentions"))}</label>
      <label class="ircv3-check"><input name="allNets" type="checkbox" checked/> ${escapeHtml(t("search.allNetworks"))}</label>
      <button type="submit" class="btn btn-primary">${escapeHtml(t("search.btn"))}</button>
    </form>
    <div class="ircv3-search-results"><div class="ircv3-sub">${escapeHtml(t("search.hint"))}</div></div>
  </div>`;
  const form = dialog.querySelector("form");
  const resultsEl = dialog.querySelector(".ircv3-search-results");
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const query = form.elements.query.value.trim();
    const buffer = form.elements.buffer.value.trim() || null;
    const sender = form.elements.sender.value.trim() || null;
    const linksOnly = form.elements.links.checked;
    const mentionsOnly = form.elements.mentions.checked;
    const network = form.elements.allNets.checked ? null : (activeNetwork || null);
    resultsEl.innerHTML = `<div class="ircv3-sub">${escapeHtml(t("rss.loading"))}</div>`;
    try {
      const hits = await invoke("search_all_history", {
        query, network, buffer, sender, linksOnly, mentionsOnly, limit: 120,
      });
      if (!hits.length) {
        resultsEl.innerHTML = `<div class="ircv3-sub">${escapeHtml(t("search.empty"))}</div>`;
        return;
      }
      resultsEl.innerHTML = hits.map((h) => {
        const ts = h.timestamp ? new Date(h.timestamp).toLocaleString() : "";
        const who = h.sender ? `<strong>${escapeHtml(h.sender)}</strong> ` : "";
        return `<button type="button" class="ircv3-hit" data-net="${escapeHtml(h.network)}" data-buf="${escapeHtml(h.buffer)}" data-ts="${h.timestamp || 0}">
          <div class="ircv3-hit-meta"><span>${escapeHtml(h.network)} · ${escapeHtml(h.buffer)}</span><span>${escapeHtml(ts)}</span></div>
          <div class="ircv3-hit-body">${who}${escapeHtml(h.text)}</div>
        </button>`;
      }).join("");
      resultsEl.querySelectorAll(".ircv3-hit").forEach((btn) => {
        btn.onclick = () => {
          dialog.close();
          onJump(btn.dataset.net, btn.dataset.buf, Number(btn.dataset.ts) || 0);
        };
      });
    } catch (err) {
      resultsEl.innerHTML = `<div class="ircv3-sub">${escapeHtml(String(err))}</div>`;
    }
  };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  form.elements.query.focus();
  if (query) {
    form.elements.query.value = query;
    form.requestSubmit();
  }
}

export function openBouncerNetworksDialog({ net, invoke, getNet }) {
  if (!net || document.querySelector(".ircv3-modal")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "ircv3-modal ircv3-search-modal";
  dialog.innerHTML = `<div class="ircv3-form">
    <div class="ircv3-head-row">
      <h3 class="ircv3-title">${escapeHtml(t("bouncer.title"))} (${escapeHtml(net.label || net.id)})</h3>
      <button type="button" class="btn" data-close>×</button>
    </div>
    <div class="ircv3-bouncer-list"></div>
    <form class="ircv3-bouncer-add">
      <input name="name" class="form-input" placeholder="Network name" required/>
      <input name="host" class="form-input" placeholder="irc.example.org" required/>
      <input name="port" class="form-input" type="number" value="6697" style="width:90px;"/>
      <label class="ircv3-check"><input name="tls" type="checkbox" checked/> TLS</label>
      <button type="submit" class="btn btn-primary">${escapeHtml(t("bouncer.add"))}</button>
      <button type="button" class="btn" data-refresh>${escapeHtml(t("bouncer.refresh"))}</button>
    </form>
  </div>`;
  const listEl = dialog.querySelector(".ircv3-bouncer-list");
  function draw() {
    const cur = getNet() || net;
    const entries = Object.entries(cur.bouncer_networks || {});
    if (!entries.length) {
      listEl.innerHTML = `<div class="ircv3-sub">${escapeHtml(t("bouncer.empty"))}</div>`;
      return;
    }
    listEl.innerHTML = `<table class="ua-table"><thead><tr><th>ID</th><th>${escapeHtml(t("bouncer.name"))}</th><th>Host</th><th>${escapeHtml(t("bouncer.state"))}</th><th></th></tr></thead><tbody>` +
      entries.map(([id, attrs]) => `<tr>
        <td>${escapeHtml(id)}</td>
        <td>${escapeHtml(attrs.name || id)}</td>
        <td>${escapeHtml(attrs.host || "")}${attrs.port ? `:${escapeHtml(attrs.port)}` : ""}</td>
        <td>${escapeHtml(attrs.state || "")}${attrs.error ? ` (${escapeHtml(attrs.error)})` : ""}</td>
        <td class="ua-actions">
          <button type="button" class="btn" data-bouncer-del="${escapeHtml(id)}">${escapeHtml(t("ua.remove"))}</button>
        </td>
      </tr>`).join("") +
      `</tbody></table>`;
    listEl.querySelectorAll("[data-bouncer-del]").forEach((btn) => {
      btn.onclick = async () => {
        await invoke("send_raw", { network: net.id, raw: `BOUNCER DELNETWORK ${btn.dataset.bouncerDel}` }).catch(() => {});
        setTimeout(() => { if (dialog.open) draw(); }, 400);
      };
    });
  }
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  dialog.querySelector("[data-refresh]").onclick = async () => {
    await invoke("send_raw", { network: net.id, raw: "BOUNCER LISTNETWORKS" }).catch(() => {});
    setTimeout(() => { if (dialog.open) draw(); }, 400);
  };
  dialog.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const clean = (v) => String(v || "").replace(/[\s;\r\n\0]/g, "");
    const name = clean(f.elements.name.value);
    const host = clean(f.elements.host.value);
    const port = clean(f.elements.port.value) || "6697";
    const tls = f.elements.tls.checked ? "1" : "0";
    if (!name || !host) return;
    await invoke("send_raw", { network: net.id, raw: `BOUNCER ADDNETWORK name=${name};host=${host};port=${port};tls=${tls}` }).catch(() => {});
    f.reset();
    f.elements.port.value = "6697";
    f.elements.tls.checked = true;
    setTimeout(() => { if (dialog.open) draw(); }, 500);
  };
  dialog.onclose = () => dialog.remove();
  draw();
  document.body.append(dialog);
  dialog.showModal();
}
