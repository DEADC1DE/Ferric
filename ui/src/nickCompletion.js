function completionResult(base, index) {
  const value = `${base.before}${base.matches[index]}${base.separator}${base.after}`;
  const caret = base.start + base.matches[index].length + base.separator.length;
  const state = { ...base, index, value, caret };
  return { value, caret, state };
}

export function completeNick(value, selectionStart, selectionEnd, nicks, previous = null, context = "") {
  if (typeof value !== "string" || !Array.isArray(nicks)) return null;

  const start = Math.max(0, Math.min(value.length, selectionStart));
  const end = Math.max(start, Math.min(value.length, selectionEnd));
  if (previous?.context === context && previous.value === value && previous.caret === start && start === end) {
    return completionResult(previous, (previous.index + 1) % previous.matches.length);
  }

  const beforeCursor = value.slice(0, start);
  const tokenStart = Math.max(beforeCursor.lastIndexOf(" "), beforeCursor.lastIndexOf("\t"), beforeCursor.lastIndexOf("\n"), beforeCursor.lastIndexOf("\r"), beforeCursor.lastIndexOf(","), beforeCursor.lastIndexOf(":")) + 1;
  const prefix = value.slice(tokenStart, start);
  if (!prefix) return null;

  const afterSelection = value.slice(end);
  const boundary = /[\s,:]/.exec(afterSelection);
  const tokenEnd = end + (boundary ? boundary.index : afterSelection.length);
  const seen = new Set();
  const matches = nicks.filter((nick) => {
    if (typeof nick !== "string" || !nick.toLowerCase().startsWith(prefix.toLowerCase())) return false;
    const key = nick.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!matches.length) return null;

  const afterToken = value.slice(tokenEnd);
  const separator = afterToken ? "" : " ";
  return completionResult({
    context,
    start: tokenStart,
    before: value.slice(0, tokenStart),
    after: afterToken,
    matches,
    separator,
  }, 0);
}
