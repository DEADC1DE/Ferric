import { t } from "./i18n/index.js";
import { escapeHtml } from "./utils/ircColors.js";
import { networkTitle } from "./utils/logReconcile.js";
import { avatarHtml, avatarVersion } from "./avatars.js";
import { paintSkyline } from "./skyline.js";
import { pickAndCropImage } from "./imageCropModal.js";
import { askText } from "./textPrompt.js";
import { FAVORITE_ICONS, favoriteIcon, favoritesHtml, setFavoriteIcon } from "./favorites.js";
import { mountTitleBar } from "./titleBar.js";
import "./modern.css";

const paths = {
  logo: "M3 22 10 4h12l-2 5h-7l-1 4h6l-2 5H10l-1.500 4Z",
  back: "M20 12H5m6-6-6 6 6 6",
  forward: "M4 12h15m-6-6 6 6-6 6",
  panel: "M3 5h18v14H3zM9 5v14",
  chevron: "m9 5 7 7-7 7",
  pin: "M9 3h6M10 3v6l-3 4h10l-3-4V3M12 13v8",
  minimize: "M5 12h14",
  maximize: "M5 5h14v14H5z",
  close: "M5 5l14 14M19 5 5 19",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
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
const setText = (el, text) => {
  if (el.textContent !== text) el.textContent = text;
};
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

export function chooseFavoriteIcon(net, name, refresh) {
  const dialog = picker(t("fav.icon"));
  const list = dialog.querySelector("section");
  list.className = "m-icon-choice";
  for (const id of Object.keys(FAVORITE_ICONS)) {
    const choice = document.createElement("button");
    choice.type = "button";
    choice.dataset.icon = id;
    choice.setAttribute("aria-label", id);
    choice.innerHTML = favoriteIcon(id);
    choice.onclick = () => {
      setFavoriteIcon(net, name, id);
      dialog.close();
      refresh();
    };
    list.append(choice);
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
export function mountModern({ state, networks, activate, find, profile, connect, refresh, canFetchIcon, fetchIcon, notify,
  query, join, openFavorite, searchHistory, clock, isTauri }) {
  const titleBar = mountTitleBar({ state, networks, activate, query, searchHistory, button, action, isTauri });
  const saveServerIcon = (netId, dataUrl) => {
    serverIconsStore.save({ ...serverIconsStore.load(), [netId]: dataUrl });
    railStructKey = "";
    refresh();
  };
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
    // Loading it contacts a host the network chose, outside any proxy or bouncer, so only on request.
    const iconUrl = hasIcon || !canFetchIcon() ? "" : state.networks[netId]?.server_icon || "";
    const iconHost = /^https:\/\/([^/?#]+)/i.exec(iconUrl)?.[1] || "";
    const currentAbbr = abbrsMap[netId] || defaultServerAbbr(btn.title || netId);
    menu.innerHTML = `
      <div class="context-menu-header">${btn.title ? btn.title.replace(/[<>&"]/g, "") : netId}</div>
      <div class="context-menu-item" data-rail-ctx="set">${t("modern.setServerIcon")}</div>
      ${iconHost ? `<div class="context-menu-item" data-rail-ctx="load">${escapeHtml(t("modern.loadServerIcon", { host: iconHost }))}</div>` : ""}
      ${hasIcon ? `<div class="context-menu-item danger" data-rail-ctx="remove">${t("modern.removeServerIcon")}</div>` : `<div class="context-menu-item" data-rail-ctx="abbr">${t("modern.setServerAbbr")}</div>`}
      ${!hasIcon && hasAbbr ? `<div class="context-menu-item danger" data-rail-ctx="abbr-reset">${t("modern.removeServerAbbr")}</div>` : ""}
    `;
    menu.style.display = "block";
    const rect = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(10, Math.min(e.clientX, window.innerWidth - rect.width - 10))}px`;
    menu.style.top = `${Math.max(10, Math.min(e.clientY, window.innerHeight - rect.height - 10))}px`;
    menu.querySelector('[data-rail-ctx="set"]')?.addEventListener("click", () => {
      menu.style.display = "none";
      pickAndCropImage((dataUrl) => saveServerIcon(netId, dataUrl), {
        onError: (msg) => notify(netId, msg),
      });
    });
    menu.querySelector('[data-rail-ctx="load"]')?.addEventListener("click", async () => {
      menu.style.display = "none";
      try {
        saveServerIcon(netId, await fetchIcon(iconUrl));
      } catch {
        notify(netId, t("modern.loadServerIconFailed", { host: iconHost }));
      }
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
  // Queries with unread messages stand here, above the part of the sidebar that scrolls.
  const queryRows = new Map();
  const showQueries = (list) => {
    const rows = list.map(({ net, buf }) => {
      const key = `${net.id}\0${buf.name.toLowerCase()}`;
      let row = queryRows.get(key);
      if (!row) {
        row = document.createElement("button");
        row.type = "button";
        row.className = "m-button m-query";
        row.innerHTML = "<span></span><small></small><b></b>";
        row.onclick = () => activate(net.id, buf.name);
        queryRows.set(key, row);
      }
      [buf.name, networkTitle(net), buf.unread_count > 0 ? String(buf.unread_count) : ""].forEach((text, i) => {
        if (row.children[i].textContent !== text) row.children[i].textContent = text;
      });
      return row;
    });
    for (const [key, row] of queryRows) if (!rows.includes(row)) queryRows.delete(key);
    // Rows stay in place while nothing changes, so the blinking does not restart.
    if (rows.length !== nav.children.length || rows.some((row, i) => nav.children[i] !== row)) nav.replaceChildren(...rows);
  };
  const favorites = document.createElement("section");
  favorites.className = "modern-only m-favorites";
  favorites.innerHTML = `<h2>${icon("pin")}<span data-i18n="fav.title">${escapeHtml(t("fav.title"))}</span></h2><div class="m-fav-grid"></div>`;
  const favoriteGrid = favorites.querySelector(".m-fav-grid");
  favoriteGrid.addEventListener("click", (e) => {
    const fav = e.target.closest("[data-fav]");
    if (fav) openFavorite(fav.dataset.net, fav.dataset.buf);
  });
  sidebar.prepend(nav, favorites);
  byId("nav-section").addEventListener("click", (e) => {
    const plus = e.target.closest(".m-join");
    if (plus) join(plus.dataset.net);
  });
  const me = button("users", "avatar.menu", () => profile());
  me.id = "m-me";
  const foot = document.createElement("div");
  foot.className = "modern-only m-foot";
  foot.append(me, button("btn-open-options", "tb.options", () => action("open-options")));
  sidebar.append(foot);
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
  const art = document.createElement("div");
  art.className = "modern-only m-art-box";
  art.append(canvas);
  byId("nicklist").prepend(art);
  const crumb = button("forward", "ws.servers", () => {
    if (state.networks[state.active_network]) activate(state.active_network, "status");
  });
  crumb.classList.add("m-crumb");
  crumb.innerHTML = "<span></span>" + icon("chevron");
  document.querySelector(".topic-heading").prepend(crumb);
  const log = byId("messages-log");
  // Nachtglas only (.glass-only): the channel name and topic on the pane, the user count in the server info.
  const chatHead = document.createElement("div");
  chatHead.id = "m-chat-head";
  chatHead.className = "modern-only glass-only";
  chatHead.innerHTML = '<h1></h1><span id="m-chat-topic"></span>';
  const chatName = chatHead.firstChild;
  log.before(chatHead);
  const info = document.createElement("span");
  info.id = "m-info";
  info.className = "modern-only glass-only";
  byId("topic-title").after(info);
  const inputNick = document.createElement("span");
  inputNick.id = "m-input-nick";
  inputNick.className = "modern-only glass-only";
  byId("chat-input").before(inputNick);
  const columns = document.createElement("div");
  columns.className = "modern-only m-columns";
  columns.innerHTML = ["modern.colTime", "modern.colNick", "modern.colMessage"]
    .map((key) => `<span data-i18n="${key}">${escapeHtml(t(key))}</span>`).join("");
  log.before(columns);
  let favoritesKey = "",
    clockLength = -1;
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
    accountKey = "";
  const photo = button("photo", "modern.picture", () =>
    chooseScene(sceneKey, () => {
      sceneKey = "";
      refresh();
    }),
  );
  photo.classList.add("m-photo");
  // The picture opens the same choice. The button in the topic bar is the way there by keyboard.
  art.dataset.i18nTitle = "modern.picture";
  art.title = photo.title;
  art.onclick = () => photo.click();
  const density = button("lines", "menu.compact", () => action(state.compact ? "set-normal" : "set-compact"));
  const people = button("users", "menu.toggleNicklist", () => action("toggle-nicklist"));
  document
    .querySelector(".topic-actions")
    .append(photo, density, button("search", "find.placeholder", find), people);
  const draw = (force = false) => {
    if (!modern() || art.hidden) return;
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
  new ResizeObserver(() => draw(true)).observe(art);
  return (nets, net, buf) => {
    titleBar.setActive(modern());
    if (!modern()) return;
    if (document.documentElement.dataset.glass) {
      chatHead.hidden = !buf;
      setText(chatName, buf?.name || "");
      const count = buf?.is_channel ? Object.keys(buf.users || {}).length : 0;
      setText(info, count ? t("modern.userCount", { count }) : "");
      setText(inputNick, net?.current_nick || net?.nick || "");
    }
    titleBar.update(net, buf);
    const crumbText = net && buf && buf.name.toLowerCase() !== "status" ? networkTitle(net) : "";
    crumb.hidden = !crumbText;
    if (crumb.firstChild.textContent !== crumbText) crumb.firstChild.textContent = crumbText;
    columns.hidden = !buf;
    // The time column is as wide as the clock format the user chose. Color codes take no room.
    const shown = clock().replace(/\x03(\d{1,2}(,\d{1,2})?)?|[\x00-\x1f]/g, "").length;
    if (shown !== clockLength) {
      clockLength = shown;
      document.documentElement.style.setProperty("--m-time", shown ? `calc(${shown}ch + 10px)` : "0px");
      columns.firstChild.hidden = !shown;
    }
    const favoritesNow = favoritesHtml(state.networks, `${net?.id}/${net?.active_buffer}`, networkTitle);
    if (favoritesNow !== favoritesKey) {
      favoritesKey = favoritesNow;
      favoriteGrid.innerHTML = favoritesNow;
    }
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
      density.setAttribute("aria-pressed", String(state.compact));
      density.title = densityTitle;
      people.setAttribute("aria-pressed", String(state.showNicklist));
      art.hidden = !buf || state.compact || look === "off";
    }
    draw();
    const pending = [];
    const counts = new Array(nets.length);
    const dmCounts = new Array(nets.length);
    let structKey = `${serverIconsVersion}|${t("modern.all")}`;
    let stateKey = `${all ? 1 : 0}|${net?.id || ""}`;
    const iconsMap = serverIconsStore.load();
    for (let i = 0; i < nets.length; i++) {
      const n = nets[i];
      let c = 0;
      let dm = 0;
      if (n.buffers) {
        for (const key in n.buffers) {
          if (!Object.hasOwn(n.buffers, key)) continue;
          const b = n.buffers[key];
          if (!b || b.left) continue;
          const u = b.unread_count || 0;
          c += u;
          if (!b.is_channel && b.name.toLowerCase() !== "status") {
            dm += u;
            // A blinking query is listed too, even when the backend has not counted its lines.
            if (u > 0 || state.attention.has(`${n.id}/${b.name.toLowerCase()}`)) pending.push({ net: n, buf: b });
          }
        }
      }
      counts[i] = c;
      dmCounts[i] = dm;
      structKey += `\n${n.id}\0${networkTitle(n)}`;
      stateKey += `\n${c}|${dm}`;
    }
    showQueries(pending);
    if (railStructKey !== structKey) {
      railStructKey = structKey;
      railStateKey = "";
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
        const iconSrc = iconsMap[id];
        if (iconSrc) {
          const img = document.createElement("img");
          img.className = "m-network-icon";
          img.src = iconSrc;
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
