// Pure helpers for the "Optimize GUI for remote connections (RDP)" display option.

export function resolveRemoteGuiFlag(options) {
  return Boolean(options && options.optimizeRemoteGui);
}

export function applyRemoteGuiPreference(root, enabled) {
  if (!root || !root.dataset) return false;
  const active = Boolean(enabled);
  if (active) root.dataset.remoteGui = "on";
  else delete root.dataset.remoteGui;
  return active;
}

export function effectiveRssMode(requestedMode, optimizeRemoteGui) {
  if (optimizeRemoteGui) return "fixed";
  return requestedMode === "scroll" ? "scroll" : "fixed";
}
