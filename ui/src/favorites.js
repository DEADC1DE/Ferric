import { t } from "./i18n/index.js";
import { escapeHtml } from "./utils/ircColors.js";

const STORAGE_KEY = "ferric.favorites";
// Symbols a channel favourite can have, drawn on a 16 px grid.
export const FAVORITE_ICONS = {
  hash: "M6.5 3 5 13M11 3 9.5 13M3 6h10.5M2.5 10H13",
  cup: "M3 5h8v5a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zM11 6.5h1.5a1.5 1.5 0 0 1 0 3.5H11M5.5 2v1.2M8.5 2v1.2",
  code: "M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5",
  note: "M6 12V3.5L13 2v8.5M6 12a1.8 1.8 0 1 1-3.6 0A1.8 1.8 0 0 1 6 12ZM13 10.5a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0Z",
  picture: "M2.5 3h11v10h-11zM2.5 11 6 7.5l3 3L10.5 9l3 3M10.5 6h.01",
  shield: "M8 2 13 4v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4z",
  bolt: "M9 2 3.5 9H8l-1 5 5.5-7H8z",
  book: "M3.5 2.5h9v11h-9zM6.5 2.5v11",
};

export const isChannelName = (name) => /^[#&+!]/.test(name);

const HUES = [20, 55, 95, 150, 180, 215, 255, 290, 325, 350];
/** A steady color for a nick or channel, the same in every window. */
export function nameHue(name) {
  let sum = 7;
  for (const c of String(name || "").toLowerCase()) sum = (sum * 31 + c.charCodeAt(0)) % 997;
  return HUES[sum % HUES.length];
}

let cached = null;
export function loadFavorites() {
  if (cached) return cached;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    cached = Array.isArray(saved) ? saved.filter((f) => typeof f?.net === "string" && typeof f?.name === "string") : [];
  } catch {
    cached = [];
  }
  return cached;
}

function save(list) {
  cached = list;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch { /* kept for this session only */ }
}

const same = (f, net, name) => f.net === net && f.name.toLowerCase() === name.toLowerCase();
export const isFavorite = (net, name) => loadFavorites().some((f) => same(f, net, name));

export function toggleFavorite(net, name) {
  const list = loadFavorites();
  save(isFavorite(net, name) ? list.filter((f) => !same(f, net, name)) : [...list, { net, name }]);
}

export function setFavoriteIcon(net, name, icon) {
  save(loadFavorites().map((f) => (same(f, net, name) ? { ...f, icon } : f)));
}

export const favoriteIcon = (name) =>
  `<svg class="m-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="${FAVORITE_ICONS[name] || FAVORITE_ICONS.hash}"/></svg>`;

/** The grid in the sidebar. `title` gives a network's shown name. */
export function favoritesHtml(networks, current, title) {
  const list = loadFavorites();
  if (!list.length) return `<p class="m-fav-hint">${escapeHtml(t("fav.hint"))}</p>`;
  return list.map(({ net: id, name, icon }) => {
    const net = networks[id];
    const key = name.toLowerCase();
    const channel = isChannelName(name);
    const unread = net?.buffers?.[key]?.unread_count > 0;
    // Only the server's own watch list says for sure that somebody is there.
    const online = !channel && (net?.monitor_online || []).some((nick) => nick.toLowerCase() === key);
    const classes = [current === `${id}/${key}` && "is-current", unread && "is-unread", online && "is-online", !net?.connected && "is-off"];
    const face = channel ? favoriteIcon(icon) : `<em>${escapeHtml([...name].slice(0, 2).join(""))}</em>`;
    return `<button type="button" class="${classes.filter(Boolean).join(" ")}" style="--hue:${nameHue(name)}" data-fav data-net="${escapeHtml(id)}" data-buf="${escapeHtml(name)}" title="${escapeHtml(`${name} · ${net ? title(net) : id}`)}">${face}<span>${escapeHtml(name.replace(/^#/, ""))}</span></button>`;
  }).join("");
}
