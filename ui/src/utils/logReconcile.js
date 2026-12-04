/**
 * Inserts or refreshes `key -> value` in a bounded Map cache, evicting the oldest entry when full.
 */
export function setBoundedCache(cache, max, key, value) {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= max) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, value);
  return value;
}

/**
 * The name a network shows in the sidebar and switchbar, as the classic client does: the network name
 * the server sends (005 NETWORK) followed by our nick there. Until the server has sent one, the name
 * from the server list, then the id.
 */
export function networkTitle(net) {
  if (net.server_network) return net.nick ? `${net.server_network} ${net.nick}` : net.server_network;
  return net.label || net.id;
}

/**
 * The buffers of a network that the sidebar and switchbar list. A channel the server refused to rejoin
 * (`left`) is not listed: we are not in it any more. Its buffer and log stay open.
 */
export function listedBuffers(net) {
  return Object.values(net.buffers || {}).filter((buf) => !buf.left);
}

/**
 * Mutates sidebar network headers and channel items in-place using per-node `_sig` dirty checks.
 */
export function updateSidebarInPlace(networks, state, headerMap, itemMap, lang, t, doc = document) {
  let updatedCount = 0;
  for (const net of networks) {
    const isCurNet = state.active_network === net.id;
    const isStatusActive = isCurNet && net.active_buffer === "status";
    const head = headerMap.get(net.id);
    if (head) {
      const shownName = networkTitle(net);
      const headSig = `${isCurNet ? 1 : 0}|${isStatusActive ? 1 : 0}|${net.connected ? 1 : 0}|${lang}|${shownName}`;
      if (head._sig !== headSig) {
        head._sig = headSig;
        updatedCount++;
        head.classList.toggle("is-current", isCurNet);
        head.classList.toggle("is-status-active", isStatusActive);
        const nameEl = head.querySelector(".network-name");
        if (nameEl && nameEl.textContent !== shownName) nameEl.textContent = shownName;
        const netState = head.querySelector(".net-state");
        if (netState) {
          netState.classList.toggle("is-on", net.connected);
          netState.classList.toggle("is-off", !net.connected);
          netState.title = net.connected ? t("net.stateOn") : t("net.stateOff");
        }
      }
    }

    for (const buf of listedBuffers(net)) {
      const bufLower = buf.name.toLowerCase();
      const item = itemMap.get(`${net.id}/${bufLower}`);
      if (!item) continue;

      const isActive = isCurNet && net.active_buffer === bufLower;
      const unread = buf.unread_count || 0;
      const highlight = buf.highlight_count || 0;
      const attention = state.attention.has(`${net.id}/${bufLower}`);
      const itemSig = `${isActive ? 1 : 0}|${attention ? 1 : 0}|${unread}|${highlight}`;
      if (item._sig === itemSig) continue;
      item._sig = itemSig;
      updatedCount++;

      const activity = highlight > 0 ? "act-highlight" : (unread > 0 ? "act-unread" : "act-idle");

      item.classList.toggle("active", isActive);
      item.classList.toggle("is-attention", attention);
      if (!item.classList.contains(activity)) {
        item.classList.remove("act-idle", "act-unread", "act-highlight");
        item.classList.add(activity);
      }

      const right = item.querySelector(".channel-right");
      if (right) {
        let badge = right.querySelector(".badge");
        if (unread > 0) {
          const isHl = highlight > 0;
          if (!badge) {
            badge = doc.createElement("span");
            right.prepend(badge);
          }
          const badgeCls = `badge ${isHl ? "highlight" : ""}`;
          if (badge.className !== badgeCls) badge.className = badgeCls;
          const unreadStr = String(unread);
          if (badge.textContent !== unreadStr) badge.textContent = unreadStr;
        } else if (badge) {
          badge.remove();
        }
      }
    }
  }
  return updatedCount;
}

/**
 * Mutates switchbar tabs in-place using per-node `_sig` dirty checks.
 */
export function updateSwitchbarInPlace(buffers, state, tabMap, doc = document) {
  let updatedCount = 0;
  for (const { net, buf } of buffers) {
    const bufLower = buf.name.toLowerCase();
    const tab = tabMap.get(`${net.id}/${bufLower}`);
    if (!tab) continue;

    const isActive = state.active_network === net.id && net.active_buffer === bufLower;
    const attention = state.attention.has(`${net.id}/${bufLower}`);
    const unread = buf.unread_count || 0;
    const tabSig = `${isActive ? 1 : 0}|${attention ? 1 : 0}|${net.connected ? 1 : 0}|${unread}`;
    if (tab._sig === tabSig) continue;
    tab._sig = tabSig;
    updatedCount++;

    tab.classList.toggle("active", isActive);
    tab.classList.toggle("is-attention", attention);
    if (isActive) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");

    const stateDot = tab.querySelector(".switchbar-state");
    if (stateDot) {
      stateDot.classList.toggle("connected", net.connected);
      stateDot.classList.toggle("disconnected", !net.connected);
    }

    let unreadEl = tab.querySelector(".switchbar-unread");
    if (unread > 0) {
      if (!unreadEl) {
        unreadEl = doc.createElement("span");
        unreadEl.className = "switchbar-unread";
        tab.appendChild(unreadEl);
      }
      const unreadStr = String(unread);
      if (unreadEl.textContent !== unreadStr) unreadEl.textContent = unreadStr;
    } else if (unreadEl) {
      unreadEl.remove();
    }
  }
  return updatedCount;
}

