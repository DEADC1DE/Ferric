import { t } from "./i18n/index.js";
import { listedBuffers, networkTitle } from "./utils/logReconcile.js";
import { avatarHtml, avatarVersion } from "./avatars.js";
import { paintSkyline } from "./skyline.js";
import { pickAndCropImage } from "./imageCropModal.js";
import { askText } from "./textPrompt.js";
import "./modern.css";

const paths = {
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  mail: "M3 5h18v14H3z M3 6l9 7 9-7",
  all: "M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z",
  photo: "M3 4h18v16H3z M3 16l5-5 4 4 3-3 6 6M15 8h.1",
  users: "M15 20v-1a6 5 0 0 0-12 0v1M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 4q6 3 0 7M18 14q4 1 4 6",
  send: "M12 20V4m-7 7 7-7 7 7",
  plus: "M12 5v14M5 12h14",
  lines: "M3 5h18M3 10h14M3 15h18M3 20h11",
  smile: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M8 10h.2M16 10h.2M8 14q4 5 8 0",
  "btn-open-connect": "M8 3v5m8-5v5M5 8h14v2a7 7 0 0 1-14 0zM12 17v4",
  "btn-load-connectd": "M3 4h18v6H3z M3 14h18v6H3z M7 7h1M7 17h1",
  "btn-join": "M10 3L6 21M18 3l-4 18M4 9h17M3 15h17",
  "btn-list": "M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11",
  "btn-open-options":
    "M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  "btn-open-script-editor": "M7 7l-5 5 5 5M17 7l5 5-5 5M14 4l-4 16",
  "btn-open-font": "M3 20L10 4l7 16M6 14h8m3-5h5m-2.5 0v11",
  "btn-open-colors": "M12 3a9 9 0 0 0 0 18c5 0-1-6 4-6 8 0 6-12-4-12ZM7 11h.2M10 7h.2M15 7h.2M18 11h.2",
  "btn-open-abook": "M5 3h15v18H5z M3 7h3m-3 5h3m-3 5h3M15 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0M9 17a4 4 0 0 1 8 0",
  "btn-open-fish": "M12 9a5 5 0 1 1-2-2l3-3h8v4h-3v3h-4l-3 3M7 12h.2",
};
const icon = (name) =>
  '<svg class="modern-only m-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="' +
  paths[name] +
  '"/></svg>';
const byId = (id) => document.getElementById(id);
const modern = () => document.documentElement.dataset.style === "modern-fluent";
const action = (id) => document.querySelector('[data-menu-action="' + id + '"]')?.click();
const button = (name, key, fn) => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "modern-only m-button";
  b.dataset.i18nTitle = key;
  b.title = t(key);
  b.innerHTML = icon(name);
  b.onclick = fn;
  return b;
};

const ranks = { "~": "owner", "&": "admin", "@": "op", "%": "half", "+": "voice" };
export function rankGroup(prefix) {
  return ranks[prefix] || "members";
}
export function rankLabel(prefix, count) {
  return '<div class="m-rank">' + t("modern." + rankGroup(prefix)) + " <span>" + count + "</span></div>";
}

function picker(title) {
  const dialog = document.createElement("dialog");
  dialog.className = "m-picker";
  dialog.innerHTML = '<header><strong></strong><button type="button">×</button></header><section></section>';
  dialog.querySelector("strong").textContent = title;
  dialog.querySelector("button").title = t("find.close");
  dialog.querySelector("button").onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close();
  };
  document.body.append(dialog);
  return dialog;
}

function jumpList(networks, activate, unread) {
  const dialog = picker(t(unread ? "modern.unread" : "modern.jump"));
  const list = dialog.querySelector("section");
  const input = document.createElement("input");
  input.type = "search";
  input.placeholder = t("modern.filter");
  input.setAttribute("aria-label", input.placeholder);
  list.before(input);
  const fill = () => {
    list.replaceChildren();
    for (const net of networks) {
      for (const buf of listedBuffers(net)) {
        const name = networkTitle(net);
        if (unread && !buf.unread_count && !buf.highlight_count) continue;
        if (!(name + " " + buf.name).toLowerCase().includes(input.value.toLowerCase())) continue;
        const row = document.createElement("button");
        row.textContent = buf.name;
        const detail = document.createElement("small");
        detail.textContent = name + (buf.unread_count ? " · " + buf.unread_count : "");
        row.append(detail);
        row.onclick = () => {
          dialog.close();
          activate(net.id, buf.name);
        };
        list.append(row);
      }
    }
    if (!list.children.length) list.textContent = t("modern.empty");
  };
  input.oninput = fill;
  input.onkeydown = (e) => {
    if (e.key === "Enter") list.querySelector("button")?.click();
    if (e.key === "ArrowDown") list.querySelector("button")?.focus();
  };
  fill();
  dialog.showModal();
  input.focus();
}

const looks = ["auto", "sunset", "ice", "rose", "sea", "dusk", "off"];
function chooseScene(key, refresh) {
  const dialog = picker(t("modern.picture"));
  const list = dialog.querySelector("section");
  const active = localStorage.getItem(key) || "auto";
  for (const name of looks) {
    const row = document.createElement("button");
    row.textContent = t("modern." + name);
    row.setAttribute("aria-pressed", String(name === active));
    row.onclick = () => {
      localStorage.setItem(key, name);
      dialog.close();
      refresh();
    };
    list.append(row);
  }
  dialog.showModal();
}

let serverIconsVersion = 0;
function createStoredMap(storageKey) {
  let cached = null;
  return {
    load() {
      if (cached) return cached;
      try {
        cached = JSON.parse(localStorage.getItem(storageKey) || "{}") || {};
      } catch {
        cached = {};
      }
      return cached;
    },
    save(map) {
      cached = map;
      serverIconsVersion++;
      try {
        localStorage.setItem(storageKey, JSON.stringify(map));
      } catch { /* ignore */ }
    },
  };
}
const serverIconsStore = createStoredMap("ferric.serverIcons");
const serverAbbrsStore = createStoredMap("ferric.serverAbbrs");
const defaultServerAbbr = (title) => title.replace(/^irc\./i, "").slice(0, 2).toUpperCase();
const formatServerAbbr = (value) => String(value || "").trim().slice(0, 3);

// Mounted once. Existing commands own the actual IRC actions and shortcuts.
export function mountModern({ state, networks, activate, find, profile, connect, refresh }) {
  const sidebar = byId("sidebar"),
    topic = document.querySelector(".topic-bar");
  const rail = document.createElement("nav");
  rail.id = "m-rail";
  rail.className = "modern-only";
  rail.setAttribute("aria-label", t("ws.servers"));
  sidebar.before(rail);
  const activateRailTarget = (target) => {
    const btn = target.closest("#m-rail > button");
    if (!btn) return false;
    if (btn.dataset.rail === "all") {
      if (sidebar.classList.contains("m-single")) {
        all = true;
      } else {
        all = false;
        const list = networks();
        if (list.length && !list.some((n) => n.id === state.active_network)) {
          activate(list[0].id, list[0].active_buffer || "status");
        }
      }
      refresh();
      return true;
    }
    if (btn.dataset.rail === "connect") {
      connect();
      return true;
    }
    const id = btn.dataset.net;
    if (id) {
      all = false;
      const current = state.networks[id];
      if (current) activate(id, current.active_buffer || "status");
      refresh();
      return true;
    }
    return false;
  };
  rail.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.ctrlKey) return;
    if (activateRailTarget(e.target)) e.preventDefault();
  });
  rail.addEventListener("click", (e) => {
    if (e.detail !== 0) return;
    activateRailTarget(e.target);
  });
  rail.addEventListener("contextmenu", (e) => {
    const btn = e.target.closest("#m-rail > button.m-network[data-net]");
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    const netId = btn.dataset.net;
    const menu = byId("context-menu");
    if (!menu) return;
    const iconsMap = serverIconsStore.load();
    const abbrsMap = serverAbbrsStore.load();
    const hasIcon = Boolean(iconsMap[netId]);
    const hasAbbr = Boolean(abbrsMap[netId]);
    const currentAbbr = abbrsMap[netId] || defaultServerAbbr(btn.title || netId);
    menu.innerHTML = `
      <div class="context-menu-header">${btn.title ? btn.title.replace(/[<>&"]/g, "") : netId}</div>
      <div class="context-menu-item" data-rail-ctx="set">${t("modern.setServerIcon")}</div>
      ${hasIcon ? `<div class="context-menu-item danger" data-rail-ctx="remove">${t("modern.removeServerIcon")}</div>` : `<div class="context-menu-item" data-rail-ctx="abbr">${t("modern.setServerAbbr")}</div>`}
      ${!hasIcon && hasAbbr ? `<div class="context-menu-item danger" data-rail-ctx="abbr-reset">${t("modern.removeServerAbbr")}</div>` : ""}
    `;
    menu.style.display = "block";
    const rect = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(10, Math.min(e.clientX, window.innerWidth - rect.width - 10))}px`;
    menu.style.top = `${Math.max(10, Math.min(e.clientY, window.innerHeight - rect.height - 10))}px`;
    menu.querySelector('[data-rail-ctx="set"]')?.addEventListener("click", () => {
      menu.style.display = "none";
      pickAndCropImage((dataUrl) => {
        const next = { ...serverIconsStore.load(), [netId]: dataUrl };
        serverIconsStore.save(next);
        railStructKey = "";
        refresh();
      });
    });
    menu.querySelector('[data-rail-ctx="remove"]')?.addEventListener("click", () => {
      menu.style.display = "none";
      const next = { ...serverIconsStore.load() };
      delete next[netId];
      serverIconsStore.save(next);
      railStructKey = "";
      refresh();
    });
    menu.querySelector('[data-rail-ctx="abbr"]')?.addEventListener("click", async () => {
      menu.style.display = "none";
      const entered = await askText(t("modern.abbrPrompt"), { value: currentAbbr });
      if (entered === null) return;
      const clean = formatServerAbbr(entered);
      const next = { ...serverAbbrsStore.load() };
      if (clean) next[netId] = clean;
      else delete next[netId];
      serverAbbrsStore.save(next);
      railStructKey = "";
      refresh();
    });
    menu.querySelector('[data-rail-ctx="abbr-reset"]')?.addEventListener("click", () => {
      menu.style.display = "none";
      const next = { ...serverAbbrsStore.load() };
      delete next[netId];
      serverAbbrsStore.save(next);
      railStructKey = "";
      refresh();
    });
  });
  const nav = document.createElement("div");
  nav.className = "modern-only m-nav";
  const jump = button("search", "modern.jump", () => jumpList(networks(), activate, false));
  const unread = button("mail", "modern.unread", () => jumpList(networks(), activate, true));
  jump.insertAdjacentHTML("beforeend", '<span data-i18n="modern.jump"></span>');
  unread.insertAdjacentHTML("beforeend", '<span data-i18n="modern.unread"></span><b></b>');
  nav.append(jump, unread);
  sidebar.prepend(nav);
  const me = button("users", "avatar.menu", () => profile());
  me.id = "m-me";
  sidebar.append(me);
  const send = button("send", "modern.send", () => {
    const input = byId("chat-input");
    input.focus();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  send.id = "m-send";
  byId("emoji-picker-btn").insertAdjacentHTML("beforeend", icon("smile"));
  document.querySelector(".input-row").append(send);
  document.querySelectorAll(".main-toolbar .toolbar-icon").forEach((b) => {
    if (paths[b.id]) b.insertAdjacentHTML("beforeend", icon(b.id));
  });
  const canvas = document.createElement("canvas");
  canvas.className = "modern-only m-art";
  canvas.setAttribute("aria-hidden", "true");
  topic.prepend(canvas);
  let sceneKey = "",
    lastSceneNet,
    lastSceneBuf,
    look = "",
    paintKey = "",
    lastToolbarSig = "",
    all = false,
    railStructKey = "",
    railStateKey = "",
    railOverview = null,
    railNetBtns = [],
    railTotalUnread = "",
    railAnyDm = false,
    accountKey = "";
  const photo = button("photo", "modern.picture", () =>
    chooseScene(sceneKey, () => {
      sceneKey = "";
      refresh();
    }),
  );
  const density = button("lines", "menu.compact", () => action(state.compact ? "set-normal" : "set-compact"));
  const people = button("users", "menu.toggleNicklist", () => action("toggle-nicklist"));
  document
    .querySelector(".topic-actions")
    .append(photo, density, button("search", "find.placeholder", find), people);
  const draw = (force = false) => {
    if (!modern() || !topic.classList.contains("m-sky")) return;
    const prefix = `${sceneKey}|${look}|`;
    if (!force && paintKey.startsWith(prefix)) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    const id = `${prefix}${w}|${h}`;
    if (id === paintKey) return;
    paintKey = id;
    paintSkyline(canvas, sceneKey, looks.indexOf(look));
  };
  new ResizeObserver(() => draw(true)).observe(topic);
  return (nets, net, buf) => {
    if (!modern()) return;
    const netId = net?.id;
    const bufLower = buf?.name?.toLowerCase();
    if (!sceneKey || lastSceneNet !== netId || lastSceneBuf !== bufLower) {
      lastSceneNet = netId;
      lastSceneBuf = bufLower;
      const key = "ferric-skyline-" + JSON.stringify([netId, bufLower]);
      if (sceneKey !== key) {
        sceneKey = key;
        look = localStorage.getItem(key) || "auto";
      }
    }
    const densityTitle = t(state.compact ? "menu.normal" : "menu.compact");
    const toolbarSig = `${buf ? 1 : 0}|${state.compact ? 1 : 0}|${state.fullscreen ? 1 : 0}|${state.showNicklist ? 1 : 0}|${look}|${densityTitle}`;
    if (toolbarSig !== lastToolbarSig) {
      lastToolbarSig = toolbarSig;
      photo.disabled = !buf || state.compact;
      density.disabled = state.fullscreen;
      density.setAttribute("aria-pressed", String(state.compact));
      density.title = densityTitle;
      people.setAttribute("aria-pressed", String(state.showNicklist));
      topic.classList.toggle("m-sky", !!buf && !state.compact && look !== "off");
    }
    draw();
    let total = 0;
    let anyDm = false;
    const counts = new Array(nets.length);
    const dmCounts = new Array(nets.length);
    let structKey = `${serverIconsVersion}|${t("modern.all")}`;
    let stateKey = `${all ? 1 : 0}|${net?.id || ""}`;
    for (let i = 0; i < nets.length; i++) {
      const n = nets[i];
      let c = 0;
      let dm = 0;
      if (n.buffers) {
        for (const b of Object.values(n.buffers)) {
          if (b.left) continue;
          const u = b.unread_count || 0;
          if (u > 0) {
            c += u;
            if (!b.is_channel && b.name.toLowerCase() !== "status") dm += u;
          }
        }
      }
      counts[i] = c;
      dmCounts[i] = dm;
      total += c;
      if (dm > 0) anyDm = true;
      structKey += `\n${n.id}\0${networkTitle(n)}`;
      stateKey += `\n${c}|${dm}`;
    }
    if (railStructKey !== structKey) {
      railStructKey = structKey;
      railStateKey = "";
      const iconsMap = serverIconsStore.load();
      const abbrsMap = serverAbbrsStore.load();
      railOverview = button("all", "modern.all", null);
      railOverview.dataset.rail = "all";
      railNetBtns = nets.map((n, i) => {
        const id = n.id;
        const b = button("all", "ws.servers", null);
        b.classList.add("m-network");
        b.dataset.net = id;
        delete b.dataset.i18nTitle;
        b.title = networkTitle(n);
        if (iconsMap[id]) {
          const img = document.createElement("img");
          img.className = "m-network-icon";
          img.src = iconsMap[id];
          img.alt = b.title;
          b.replaceChildren(img);
        } else {
          b.textContent = abbrsMap[id] || defaultServerAbbr(b.title);
        }
        b.style.setProperty("--hue", String((i * 121 + 298) % 360));
        return { id, btn: b, badge: null, lastSig: "" };
      });
      const addBtn = button("plus", "tb.connect", null);
      addBtn.dataset.rail = "connect";
      rail.replaceChildren(railOverview, ...railNetBtns.map((entry) => entry.btn), addBtn);
    }
    const isSingle = !all && nets.some((n) => n.id === net?.id);
    if (railStateKey !== stateKey) {
      railStateKey = stateKey;
      const totalStr = total ? String(total) : "";
      if (railTotalUnread !== totalStr) {
        railTotalUnread = totalStr;
        unread.querySelector("b").textContent = totalStr;
      }
      if (railAnyDm !== anyDm) {
        railAnyDm = anyDm;
        unread.classList.toggle("m-has-dm", anyDm);
      }
      railOverview?.setAttribute("aria-pressed", String(!isSingle && nets.length > 0));
      for (let i = 0; i < railNetBtns.length; i++) {
        const entry = railNetBtns[i];
        const hasDm = dmCounts[i] > 0;
        const hasUnread = counts[i] > 0;
        const pressed = net?.id === entry.id && !all;
        const badgeCount = hasDm ? dmCounts[i] : counts[i];
        const sig = `${pressed ? 1 : 0}|${hasUnread ? 1 : 0}|${hasDm ? 1 : 0}|${badgeCount}`;
        if (entry.lastSig === sig) continue;
        entry.lastSig = sig;
        entry.btn.setAttribute("aria-pressed", String(pressed));
        entry.btn.classList.toggle("m-has-unread", hasUnread);
        entry.btn.classList.toggle("m-has-dm", hasDm);
        if (badgeCount > 0) {
          if (!entry.badge) {
            entry.badge = document.createElement("b");
            entry.btn.append(entry.badge);
          }
          entry.badge.textContent = String(badgeCount);
        } else if (entry.badge) {
          entry.badge.remove();
          entry.badge = null;
        }
      }
    }
    sidebar.classList.toggle("m-single", isSingle);
    const nick = net?.current_nick || net?.nick;
    const version = avatarVersion(net, nick);
    const statusLabel = t(net?.connected ? "status.connected" : "status.disconnected");
    const account = `${nick || ""}\0${version}\0${net?.connected ? 1 : 0}\0${statusLabel}`;
    if (account !== accountKey) {
      accountKey = account;
      me.hidden = !nick;
      me.innerHTML = avatarHtml(net, nick) + "<span><strong></strong><small></small></span>";
      me.querySelector("strong").textContent = nick || "";
      me.querySelector("small").textContent = statusLabel;
      me.classList.toggle("m-online", !!net?.connected);
    }
  };
}
