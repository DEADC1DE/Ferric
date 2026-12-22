import { t } from "./i18n/index.js";
import { escapeHtml } from "./utils/ircColors.js";
import { networkTitle } from "./utils/logReconcile.js";

const MAX_VISITED = 50;
const MAX_HITS = 8;

async function appWindow(call) {
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await call(getCurrentWindow());
  } catch (e) {
    console.warn("window call failed:", e);
  }
}

/**
 * The Modern title bar: Ferric menu, back and forward, search and the window buttons.
 * Returns `update(net, buf)` for every render and `setActive(modern)` for a style change.
 */
export function mountTitleBar({ state, networks, activate, query, searchHistory, button, action, isTauri }) {
  const top = document.querySelector(".m-top");
  const byId = (id) => document.getElementById(id);
  top.setAttribute("data-tauri-drag-region", "");

  // The menu bar and the toolbar fold into one panel below the logo.
  const panel = document.createElement("div");
  panel.id = "m-panel";
  panel.append(...top.children);
  const logo = button("logo", "menu.aria", () => openPanel(panel.hidden));
  logo.id = "m-logo";
  const openPanel = (open) => {
    panel.hidden = !open;
    logo.setAttribute("aria-expanded", String(open));
  };
  document.addEventListener("click", (e) => {
    if (panel.hidden || logo.contains(e.target)) return;
    if (!panel.contains(e.target) || e.target.closest("[data-menu-action], .toolbar-button")) openPanel(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") openPanel(false);
  });

  const visited = [];
  let at = -1;
  const findOpen = (from, step) => {
    for (let i = from + step; i >= 0 && i < visited.length; i += step) {
      const buf = state.networks[visited[i].net]?.buffers?.[visited[i].buf];
      if (buf && !buf.left) return i;
    }
    return -1;
  };
  const go = (step) => {
    const i = findOpen(at, step);
    if (i < 0) return;
    at = i;
    activate(visited[i].net, visited[i].buf);
  };
  const back = button("back", "modern.back", () => go(-1));
  const forward = button("forward", "modern.forward", () => go(1));

  const left = document.createElement("div");
  left.className = "modern-only m-top-left";
  left.setAttribute("data-tauri-drag-region", "");
  const sidebarToggle = button("panel", "menu.treebar", () => action("toggle-treebar"));
  left.append(logo, back, forward, sidebarToggle);

  const search = document.createElement("div");
  search.id = "m-search";
  search.className = "modern-only";
  search.innerHTML = `<input type="search" autocomplete="off" spellcheck="false" data-i18n-placeholder="modern.search" placeholder="${escapeHtml(t("modern.search"))}" data-i18n-aria-label="modern.search" aria-label="${escapeHtml(t("modern.search"))}"><div class="m-hits" hidden></div>`;
  const input = search.querySelector("input");
  const hitsEl = search.querySelector(".m-hits");
  let hits = [];
  let selected = 0;
  const closeSearch = () => {
    input.value = "";
    hits = [];
    hitsEl.hidden = true;
  };
  // Nachtglas heads each kind of hit and marks the typed part.
  const glass = () => Boolean(document.documentElement.dataset.glass);
  const markTyped = (label) => {
    const typed = input.value.trim().replace(/^#/, "");
    const pos = typed ? label.toLowerCase().indexOf(typed.toLowerCase()) : -1;
    if (pos < 0) return escapeHtml(label);
    return `${escapeHtml(label.slice(0, pos))}<mark>${escapeHtml(label.slice(pos, pos + typed.length))}</mark>${escapeHtml(label.slice(pos + typed.length))}`;
  };
  const drawHits = () => {
    hitsEl.hidden = !hits.length;
    hitsEl.innerHTML = hits.map((hit, i) =>
      `${glass() && hit.kind !== hits[i - 1]?.kind ? `<h2>${escapeHtml(t(hit.kind))}</h2>` : ""}<button type="button" data-hit="${i}" class="${i === selected ? "is-selected" : ""}"><span>${glass() && hit.hint ? markTyped(hit.label) : escapeHtml(hit.label)}</span><small>${escapeHtml(hit.hint)}</small></button>`).join("");
  };
  const findHits = () => {
    const raw = input.value.trim();
    const text = raw.toLowerCase();
    if (!text) return [];
    const found = [];
    const add = (label, hint, run, kind) => {
      const plain = label.toLowerCase().replace(/^#/, "");
      const pos = plain.indexOf(text.replace(/^#/, ""));
      if (pos >= 0) found.push({ label, hint, run, kind, rank: pos ? 1 : 0 });
    };
    for (const net of networks()) {
      for (const buf of Object.values(net.buffers || {})) {
        if (!buf.left && buf.name.toLowerCase() !== "status") add(buf.name, networkTitle(net), () => activate(net.id, buf.name), "modern.channels");
      }
    }
    // Nicks from every channel of every connected network, once per network.
    for (const net of networks()) {
      const own = (net.current_nick || net.nick || "").toLowerCase();
      const seen = new Set();
      for (const buf of Object.values(net.buffers || {})) {
        for (const user of Object.values(buf.users || {})) {
          const key = user.nick.toLowerCase();
          if (key === own || seen.has(key) || net.buffers[key]) continue;
          seen.add(key);
          add(user.nick, `${buf.name} · ${networkTitle(net)}`, () => query(net.id, user.nick), "modern.nicks");
        }
      }
    }
    found.sort((a, b) => a.rank - b.rank);
    found.length = Math.min(found.length, MAX_HITS);
    // One heading per kind: the best hit of all decides which kind comes first.
    if (glass() && found.length) {
      const first = found[0].kind;
      found.sort((a, b) => Number(b.kind === first) - Number(a.kind === first));
    }
    if (isTauri) found.push({ label: t("modern.searchHistory", { text: raw }), hint: "", kind: "modern.history", run: () => searchHistory(raw) });
    return found;
  };
  const runHit = (i) => {
    const hit = hits[i];
    closeSearch();
    input.blur();
    hit?.run();
  };
  input.addEventListener("input", () => {
    hits = findHits();
    selected = 0;
    drawHits();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (hits.length) selected = (selected + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length;
      drawHits();
    } else if (e.key === "Enter") {
      runHit(selected);
    } else if (e.key === "Escape") {
      closeSearch();
      byId("chat-input")?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });
  // Pressing the mouse keeps the focus in the field, so the list is still there for the click.
  hitsEl.addEventListener("mousedown", (e) => e.preventDefault());
  hitsEl.addEventListener("click", (e) => {
    const row = e.target.closest("[data-hit]");
    if (row) runHit(Number(row.dataset.hit));
  });
  input.addEventListener("blur", closeSearch);
  document.addEventListener("keydown", (e) => {
    if (!active || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.code !== "KeyP") return;
    if (document.querySelector(".modal-overlay, dialog[open]")) return;
    e.preventDefault();
    input.focus();
  });

  // The search sits in the middle of the bar.
  const center = document.createElement("div");
  center.className = "modern-only m-center";
  center.setAttribute("data-tauri-drag-region", "");
  center.append(search);
  // Nachtglas only: address book and options stand between the ticker and the window buttons.
  const tools = document.createElement("div");
  tools.className = "modern-only glass-only m-top-tools";
  tools.append(
    button("btn-open-abook", "tb.abook", () => action("open-abook")),
    button("btn-open-options", "tb.options", () => action("open-options")),
  );
  top.append(left, panel, center, tools);
  if (isTauri) {
    const controls = document.createElement("div");
    controls.className = "modern-only m-window";
    controls.append(
      button("minimize", "modern.minimize", () => appWindow((w) => w.minimize())),
      button("maximize", "modern.maximize", () => appWindow((w) => w.toggleMaximize())),
      button("close", "settings.close", () => appWindow((w) => w.close())),
    );
    top.append(controls);
  }

  const plug = byId("btn-open-connect");
  const rss = byId("toolbar-rss");
  const topicActions = document.querySelector(".topic-actions");
  const topicBar = document.querySelector(".topic-bar");
  const topicHeading = document.querySelector(".topic-heading");
  const group = plug.parentElement;
  const toolbar = rss.parentElement;
  // The version and the update mark sit by the Ferric name; Modern has no toolbar, so they join the title bar.
  const version = byId("app-version");
  const product = version.parentElement;
  // Modern: the update mark stands by the icons on the left, apart from the news ticker.
  const updateBadge = byId("app-update");
  const afterRss = rss.nextElementSibling;
  let active = null;
  let glassShown = false;
  const setActive = (modern) => {
    if (active === modern) return;
    const first = active === null;
    active = modern;
    glassShown = false;
    openPanel(!modern);
    // Modern: the news ticker runs across the title bar; the server info and the search sit in the row under it.
    if (modern) {
      sidebarToggle.before(plug);
      sidebarToggle.after(updateBadge);
      center.append(rss, version);
      topicBar.prepend(topicHeading);
      topicActions.before(search);
    } else {
      group.prepend(plug);
      center.append(search);
      topicBar.prepend(topicHeading);
      toolbar.insertBefore(rss, afterRss);
      product.append(version);
      version.prepend(updateBadge);
      rss.style.marginLeft = "";
      rss.style.marginRight = "";
    }
    syncNews();
    // The window starts with the system frame, so the other styles have nothing to change at first.
    if (isTauri && (modern || !first)) void appWindow((w) => w.setDecorations(!modern));
  };

  // Modern: the ticker spans the row under it exactly, from the server info to the topic actions.
  const syncNews = () => {
    if (!active || rss.parentElement !== center) return;
    const c = center.getBoundingClientRect();
    const left = topicHeading.getBoundingClientRect().left;
    const right = glass() ? c.right : topicActions.getBoundingClientRect().left;
    rss.style.marginLeft = `${Math.max(0, left - c.left)}px`;
    // The version stands after the ticker and takes its width and the gap from that side.
    const taken = version.offsetWidth + (parseFloat(getComputedStyle(center).columnGap) || 0);
    rss.style.marginRight = `${Math.max(0, c.right - right - taken)}px`;
  };
  new ResizeObserver(syncNews).observe(topicBar);
  window.addEventListener("resize", syncNews);
  new ResizeObserver(syncNews).observe(version);
  new ResizeObserver(syncNews).observe(updateBadge);

  const update = (net, buf) => {
    if (glassShown !== glass()) {
      glassShown = glass();
      // Glass puts the search at the far right end of its row.
      if (glassShown) topicActions.after(search);
      else topicActions.before(search);
      syncNews();
    }
    const here = net && buf ? { net: net.id, buf: buf.name.toLowerCase() } : null;
    if (here && (visited[at]?.net !== here.net || visited[at]?.buf !== here.buf)) {
      visited.splice(at + 1, visited.length, here);
      if (visited.length > MAX_VISITED) visited.shift();
      at = visited.length - 1;
    }
    back.disabled = findOpen(at, -1) < 0;
    forward.disabled = findOpen(at, 1) < 0;
    sidebarToggle.setAttribute("aria-pressed", String(state.showTreebar));
  };
  return { update, setActive };
}
