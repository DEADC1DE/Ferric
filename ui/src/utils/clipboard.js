/**
 * Returns true when running on Linux, where WebKitGTK may reject or silently
 * drop `navigator.clipboard.writeText()` on `mouseup` and custom URI schemes.
 */
export function isLinuxPlatform(navigatorObj = globalThis.navigator) {
  const hint = String(
    navigatorObj?.userAgentData?.platform ||
      navigatorObj?.platform ||
      navigatorObj?.userAgent ||
      "",
  );
  return /linux/i.test(hint);
}

/**
 * Fallback copy via a temporary off-screen textarea and `document.execCommand("copy")`.
 * Preserves the caller's selection if the copy fails.
 */
function execCommandCopy(text, documentObj = globalThis.document) {
  if (!documentObj?.body || typeof documentObj.execCommand !== "function") return false;
  const sel = documentObj.defaultView?.getSelection?.() ?? globalThis.window?.getSelection?.();
  const savedRanges = [];
  if (sel && sel.rangeCount > 0) {
    for (let i = 0; i < sel.rangeCount; i += 1) {
      savedRanges.push(sel.getRangeAt(i).cloneRange());
    }
  }
  const textarea = documentObj.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  const active = documentObj.activeElement;
  documentObj.body.appendChild(textarea);
  let copied = false;
  try {
    textarea.select();
    textarea.setSelectionRange?.(0, text.length);
    copied = documentObj.execCommand("copy") === true;
    return copied;
  } catch {
    return false;
  } finally {
    textarea.remove();
    if (!copied && sel && savedRanges.length > 0) {
      try {
        sel.removeAllRanges();
        for (const range of savedRanges) sel.addRange(range);
      } catch {
        // Ignore selection restore errors.
      }
    }
    if (active && typeof active.focus === "function") {
      try {
        active.focus({ preventScroll: true });
      } catch {
        // Ignore focus restore errors.
      }
    }
  }
}

/**
 * Copies plain text to the clipboard.
 *
 * On Linux under Tauri (WebKitGTK), `navigator.clipboard.writeText()` often fails
 * on `mouseup` or custom schemes, so we invoke the native GTK clipboard command
 * `write_clipboard` first. Only a strict `true` response counts as handled so test
 * mocks that return `null` fall through to the web clipboard API.
 */
export async function copyText(
  text,
  {
    isTauri = globalThis.window?.__TAURI_INTERNALS__ !== undefined,
    invoke = (cmd, args) => globalThis.window?.__TAURI_INTERNALS__?.invoke?.(cmd, args),
    navigatorObj = globalThis.navigator,
    documentObj = globalThis.document,
  } = {},
) {
  const value = String(text ?? "");
  if (!value) return false;

  if (isTauri && isLinuxPlatform(navigatorObj) && typeof invoke === "function") {
    try {
      if ((await invoke("write_clipboard", { text: value })) === true) {
        return true;
      }
    } catch {
      // Fall back to the browser clipboard APIs below.
    }
  }

  if (typeof navigatorObj?.clipboard?.writeText === "function") {
    try {
      await navigatorObj.clipboard.writeText(value);
      return true;
    } catch {
      // Fall back to execCommand below.
    }
  }

  return execCommandCopy(value, documentObj);
}

/**
 * Snapshots the current selection endpoints so we only clear the selection after
 * an async copy if the user has not changed it in the meantime.
 */
export function snapshotSelection(sel = globalThis.window?.getSelection?.()) {
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  return {
    anchorNode: sel.anchorNode,
    anchorOffset: sel.anchorOffset,
    focusNode: sel.focusNode,
    focusOffset: sel.focusOffset,
  };
}

/**
 * Clears the selection only when it still matches the given snapshot.
 */
export function clearMatchingSelection(snapshot, sel = globalThis.window?.getSelection?.()) {
  if (!snapshot || !sel) return false;
  if (
    sel.anchorNode === snapshot.anchorNode &&
    sel.anchorOffset === snapshot.anchorOffset &&
    sel.focusNode === snapshot.focusNode &&
    sel.focusOffset === snapshot.focusOffset
  ) {
    sel.removeAllRanges();
    return true;
  }
  return false;
}
