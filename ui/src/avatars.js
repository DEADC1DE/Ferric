import { t } from "./i18n/index.js";
import { pickAndCropImage } from "./imageCropModal.js";
import "./avatars.css";
import { setBoundedCache } from "./utils/logReconcile.js";

// The same compact image URL works offline and on METADATA networks. Only
// exact matches from this catalog are rendered as inline GIFs from the wire.
const palettes = [
  ["ffb29c","ae4256"], ["86deca","18786f"], ["beb2ff","6057b2"], ["ffd684","c47126"],
  ["8ecbff","3464ae"], ["ffadd5","ae4588"], ["bcdf85","588532"], ["d6def3","637098"],
  ["fba777","a54327"], ["84e4f2","256a94"],
];
const ears = [
  ["20000002","22000022","21122112"], ["22222222","21111112","22222222"],
  ["02200220","02200220","02222220"], ["00022000","00222200","22222222"],
  ["22000022","22200222","22222222"], ["00002000","00222000","02222220"],
  ["00000000","02222220","22111122"], ["02000020","00200200","02222220"],
  ["00222200","02211220","22111122"], ["20022002","22222222","21111112"],
];
function sprite(id) {
  const shape = Math.floor(id / 10);
  const bytes = [..."GIF89a"].map(c => c.charCodeAt(0));
  bytes.push(12,0,12,0,0x81,0,0);
  for (const hex of [...palettes[id % 10], "222038", "fff7dd"]) {
    bytes.push(...hex.match(/../g).map(s => parseInt(s, 16)));
  }
  bytes.push(44,0,0,0,0,12,0,12,0,0,2);
  const rows = ["00000000", ...ears[shape], "22222222","21111112",
    shape % 3 === 1 ? "23322332" : "23111132",
    shape % 3 === 1 ? "22222222" : "23211232",
    "21111112", shape % 2 ? "22133122" : "22111122","02222220","22111122"];
  const pixels = rows.map(r => "00" + r + "00").join("");
  // Clearing every two pixels keeps all LZW codes three bits wide.
  const data = [];
  let bits = 0, count = 0;
  function emit(code) {
    bits |= code << count;
    count += 3;
    if (count >= 8) { data.push(bits & 255); bits >>= 8; count -= 8; }
  }
  for (let i = 0; i < pixels.length; i += 2) {
    emit(4); emit(Number(pixels[i])); emit(Number(pixels[i+1]));
  }
  emit(5);
  if (count) data.push(bits);
  bytes.push(data.length, ...data, 0, 59);
  return "data:image/gif;base64," + btoa(String.fromCharCode(...bytes));
}
export const presets = Array.from({length: 100}, (_, i) => sprite(i));
const monoColors = [
  "#5865f2", "#23a55a", "#d97706", "#da373c", "#0891b2",
  "#9333ea", "#db2777", "#4f46e5", "#0d9488", "#ea580c",
];
const monoCache = new Map();
function monogramInitials(nick) {
  const clean = String(nick || "").replace(/^[^a-zA-Z0-9]+/, "");
  return (clean || String(nick || "?")).slice(0, 2).toUpperCase();
}
export function fallback(nick) {
  const key = String(nick || "").toLowerCase();
  const cached = monoCache.get(key);
  if (cached) return cached;
  let hash = 5381;
  for (const ch of key) hash = (Math.imul(hash, 33) ^ ch.codePointAt(0)) >>> 0;
  const bg = monoColors[hash % monoColors.length];
  const label = monogramInitials(nick).replace(/[<>&"']/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="20" fill="${bg}"/><text x="20" y="21" text-anchor="middle" dominant-baseline="central" fill="#fff" font-family="system-ui,Segoe UI,sans-serif" font-size="17" font-weight="700">${label}</text></svg>`;
  const uri = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  setBoundedCache(monoCache, 8192, key, uri);
  return uri;
}
export function httpsAvatar(value) {
  if (typeof value !== "string" || !/^https:\/\//i.test(value) || /[\s\x00-\x1f\\]/.test(value)) return "";
  try {
    const url = new URL(value.replaceAll("{size}", "96"));
    if (url.username || url.password || url.port || !url.hostname.includes(".") || url.href.length > 350) return "";
    return url.href;
  } catch { return ""; }
}

const cache = new Map(), remote = new Map(), sent = new Map();
const own = net => (net.current_nick || net.nick || "").toLowerCase();
const profile = (net, nick) => "ferric-avatar-v1:" + JSON.stringify([net.id, net.server, nick === own(net) ? null : nick]);
function read(key) {
  if (!cache.has(key)) {
    let value;
    try { value = JSON.parse(localStorage.getItem(key)); } catch {}
    setBoundedCache(cache, 8192, key, value || {});
  }
  return cache.get(key);
}
function available(net) {
  const caps = net.caps || [];
  return net.connected && (caps.includes("draft/metadata") || (caps.includes("draft/metadata-2") && caps.includes("batch")));
}
export function syncAvatars(net, invoke) {
  if (!available(net)) {
    sent.delete(net.id);
    remote.delete(net.id);
    return;
  }
  const pref = read(profile(net, own(net)));
  const value = pref.share && (presets.includes(pref.value) ? pref.value : httpsAvatar(pref.value));
  if (!value && !sent.has(net.id)) return;
  if (sent.get(net.id) === value) return;
  if (value) sent.set(net.id, value);
  else sent.delete(net.id);
  void invoke("send_raw", { network: net.id, raw: "METADATA * SET avatar" + (value ? " :" + value : "") })
    .catch(() => sent.delete(net.id));
}
export function avatarEvent({type, payload: p}) {
  if (!p?.network) return false;
  const id = p.network;
  if (type === "Disconnected" || type === "Connected" || (type === "Capabilities" && !available({...p, connected:true}))) {
    sent.delete(id);
    return remote.delete(id);
  }
  if (type !== "Avatar" && !remote.has(id)) return false;
  const map = remote.get(id) || new Map();
  if (type === "Avatar") {
    const nick = p.nick.toLowerCase();
    const value = presets.includes(p.value) ? p.value : httpsAvatar(p.value);
    if (!value) return map.delete(nick);
    if (map.get(nick)?.value === value || map.size >= 4096 && !map.has(nick)) return false;
    map.set(nick, {value});
    remote.set(id, map);
    return true;
  }
  if (type === "Quit") return map.delete(p.nick.toLowerCase());
  if (type === "NickChange") {
    const from = p.old_nick.toLowerCase(), to = p.new_nick.toLowerCase();
    if (from === to) return false;
    const prev = map.get(from);
    const changed = map.delete(to);
    if (!prev) return changed;
    map.delete(from);
    map.set(to, prev);
    return true;
  }
  return false;
}
const DATA_IMG_RE = /^data:image\/(png|webp|gif);base64,[A-Za-z0-9+/]+=*$/;
function picture(pref, nick) {
  if (presets.includes(pref?.value)) return { src: pref.value, kind: "pixel" };
  if (DATA_IMG_RE.test(pref?.png)) return { src: pref.png, kind: "photo" };
  if (DATA_IMG_RE.test(pref?.value)) return { src: pref.value, kind: "photo" };
  return { src: fallback(nick), kind: "mono" };
}
function preference(net, lower) {
  const local = read(profile(net, lower));
  return local.value ? local : remote.get(net.id)?.get(lower);
}

// Preferences are replaced, never mutated. A small token keeps image data out of cache keys.
const versions = new WeakMap();
let nextVersion = 0;
export function avatarVersion(net, nick) {
  if (!net || !nick) return 0;
  const pref = preference(net, nick.toLowerCase());
  if (!pref) return 0;
  if (!versions.has(pref)) versions.set(pref, ++nextVersion);
  return versions.get(pref);
}

export function avatarHtml(net, nick) {
  if (!net || !nick) return "";
  const pref = preference(net, nick.toLowerCase());
  const pic = picture(pref, nick);
  return '<img class="f-avatar ' + pic.kind + '" alt="" draggable="false" src="' + pic.src + '">';
}

export function editAvatar(net, nick, invoke, refresh, canFetch) {
  if (!net || !nick || document.querySelector(".avatar-dialog")) return;
  const lower = nick.toLowerCase(), me = lower === own(net), key = profile(net, lower);
  const previous = read(key), peer = remote.get(net.id)?.get(lower);
  let selected = {...previous};
  const dialog = document.createElement("dialog");
  dialog.className = "avatar-dialog";
  dialog.innerHTML = `<form>
    <div class="av-head"><img alt=""><div><strong></strong><p></p></div><button class="btn" type="button" data-upload></button></div>
    <div class="av-grid"></div>
    <div class="av-url"><input type="url" placeholder="https://…" maxlength="350"><button class="btn" type="button" data-load></button></div>
    <small></small>
    <label><input type="checkbox"> <span></span></label>
    <div role="alert"></div>
    <div class="av-footer"><button type="button" class="btn" data-auto></button><button type="button" class="btn" data-cancel></button><button class="btn btn-primary" type="submit"></button></div>
  </form>`;
  const el = s => dialog.querySelector(s);
  el("strong").textContent = nick + " · " + (net.label || net.id);
  dialog.setAttribute("aria-label", t("avatar.menu"));
  el("p").textContent = t(!me ? "avatar.override" : available(net) ? "avatar.support" : "avatar.local");
  const input = el("[type=url]"), share = el("[type=checkbox]"), error = el("[role=alert]");
  input.setAttribute("aria-label", t("avatar.url"));
  el("small").textContent = t(canFetch ? "avatar.warning" : "avatar.blocked");
  el("[data-upload]").textContent = t("avatar.upload");
  el("[data-auto]").textContent = t("avatar.auto");
  el("[data-cancel]").textContent = t("common.cancel");
  el("[type=submit]").textContent = t("avatar.save");
  el("[data-load]").textContent = t("avatar.load");
  el("label").hidden = !me || (!available(net) && !previous.share);
  el("span").textContent = t("avatar.share");
  share.checked = me && !!previous.share;
  function update() {
    const visible = selected.value ? selected : peer;
    const pic = picture(visible, nick);
    el("img").src = pic.src;
    el("img").className = pic.kind;
    input.value = httpsAvatar(visible?.value);
    share.disabled = !selected.value || !available(net) && !previous.share;
    if (!selected.value) share.checked = false;
    for (const [i,b] of [...el(".av-grid").children].entries()) b.setAttribute("aria-pressed", String(selected.value === presets[i]));
    error.textContent = "";
    el("[data-load]").disabled = !input.value || !canFetch;
  }
  presets.forEach((value,i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-label", "Avatar " + (i+1));
    b.innerHTML = '<img alt="" src="' + value + '">';
    b.onclick = () => { selected = {value}; update(); };
    el(".av-grid").append(b);
  });
  el("[data-upload]").onclick = () => pickAndCropImage((dataUrl) => {
    selected = { value: dataUrl };
    update();
  }, { parent: dialog, onError: (msg) => { error.textContent = msg; } });
  input.oninput = () => { el("[data-load]").disabled = !canFetch || !input.value; };
  el("[data-load]").onclick = async () => {
    const value = httpsAvatar(input.value);
    if (!value) { error.textContent = t("avatar.invalid"); return; }
    el("[data-load]").disabled = true;
    try {
      const png = await invoke("fetch_avatar", {url:value});
      if (!png || httpsAvatar(input.value) !== value || !dialog.open) return;
      selected = {value,png};
      update();
    } catch { error.textContent = t("avatar.invalid"); }
    finally { el("[data-load]").disabled = !input.value || !canFetch; }
  };
  el("[data-auto]").onclick = () => { selected = {}; update(); };
  el("[data-cancel]").onclick = () => dialog.close();
  el("form").onsubmit = e => {
    e.preventDefault();
    if (input.value !== httpsAvatar((selected.value ? selected : peer)?.value)) {
      error.textContent = t("avatar.preview"); return;
    }
    selected.share = me && share.checked && !!selected.value;
    try {
      if (selected.value) localStorage.setItem(key, JSON.stringify(selected));
      else localStorage.removeItem(key);
    } catch { error.textContent = t("avatar.storage"); return; }
    setBoundedCache(cache, 8192, key, selected);
    dialog.close();
    refresh();
  };
  dialog.onclose = () => dialog.remove();
  update();
  document.body.append(dialog);
  dialog.showModal();
}
