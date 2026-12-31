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

export function applySoftwareRenderPreference(root, enabled) {
  if (!root || !root.dataset) return false;
  const active = Boolean(enabled);
  if (active) root.dataset.softwareRender = "on";
  else delete root.dataset.softwareRender;
  return active;
}

export function effectiveRssMode(requestedMode, optimizeRemoteGui, softwareRender = false) {
  if (optimizeRemoteGui || softwareRender) return "fixed";
  return requestedMode === "scroll" ? "scroll" : "fixed";
}

export function resolveUiStylePreference(saved) {
  if (saved === "nachtglas" || saved === "modern-fluent" || saved === "fluent" || saved === "classic") {
    return saved;
  }
  return "modern-fluent";
}

export function createVisibilitySyncGate(onSync) {
  let deferredWhileHidden = false;
  return {
    isDeferred() {
      return deferredWhileHidden;
    },
    onTimerTick(syncRunning, hidden) {
      if (!syncRunning && !hidden) {
        onSync();
        return true;
      }
      return false;
    },
    onIrcEvent(hidden) {
      if (hidden) {
        deferredWhileHidden = true;
        return false;
      }
      onSync();
      return true;
    },
    onVisibilityChange(hidden) {
      if (!hidden && deferredWhileHidden) {
        deferredWhileHidden = false;
        onSync();
        return true;
      }
      return false;
    },
  };
}

