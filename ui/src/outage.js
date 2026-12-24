// The bar above the chat that says which networks are offline without the user having asked for it.
// The backend reports each one ("network-outage"); a Connected event or closing the network ends it.
import { t, tp } from "./i18n/index.js";

/** network id -> true once no further try follows by itself */
const lost = new Map();
let hidden = false;
let hooks = { label: (id) => id, reconnect: async () => {}, alert: () => {} };

const el = (id) => document.getElementById(id);

export const isNetworkLost = (id) => lost.has(id);

export function renderOutage() {
  const bar = el("outage-bar");
  if (!bar) return;
  // A rebuilt network list gets the mark from isNetworkLost, the rows already there from here.
  for (const head of document.querySelectorAll(".network-header[data-net]")) {
    head.querySelector(".net-state")?.classList.toggle("is-lost", lost.has(head.dataset.net));
  }
  bar.hidden = hidden || !lost.size;
  if (bar.hidden) return;
  const ids = [...lost.keys()];
  const names = ids.length > 3 ? tp("outage.networks", ids.length) : ids.map(hooks.label).join(", ");
  const gaveUp = ids.every((id) => lost.get(id));
  const text = `${t("outage.offline", { names })} ${t(gaveUp ? "outage.gaveUp" : "outage.retrying")}`;
  // Only a new text is written: role="alert" reads it out each time.
  if (el("outage-text").textContent !== text) el("outage-text").textContent = text;
}

export function networkLost(id, gaveUp) {
  const first = !lost.size;
  // A closed bar comes back for a further network and when the tries have ended.
  if (!lost.has(id) || (gaveUp && !lost.get(id))) hidden = false;
  lost.set(id, Boolean(gaveUp));
  renderOutage();
  // One alert for the outage, not one for each network behind the same bouncer.
  if (first) hooks.alert();
}

export function networkBack(id) {
  if (!lost.delete(id)) return;
  renderOutage();
}

export function initOutage(options) {
  hooks = { ...hooks, ...options };
  el("outage-close").addEventListener("click", () => {
    hidden = true;
    renderOutage();
  });
  el("outage-connect").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await hooks.reconnect([...lost.keys()]);
    } finally {
      button.disabled = false;
    }
  });
}
