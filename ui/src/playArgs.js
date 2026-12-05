// The /play command line behind the Add Play dialog, and the check of what the dialog collected.
// No DOM and no translations here: errors are message keys, so the dialog can show them.

const DEFAULT_DELAY_MS = 1000;
const MAX_DELAY_MS = 3_600_000;

function number(value) {
  const n = Number(String(value ?? "").trim());
  return Number.isInteger(n) && n >= 1 ? n : null;
}

// options: { source: "file" | "clipboard", mode: "msg" | "notice" | "commands" | "status" | "alias",
//   alias, target, file, delay, lines: "all" | "random" | "line" | "from" | "topic", lineValue,
//   priority, echo }
// Returns { args } (the words after /play) or { error } (a message key).
export function buildPlayArgs(o) {
  const args = [];
  if (o.priority) args.push("-p");
  if (o.echo) args.push("-e");
  if (o.mode === "notice") args.push("-n");
  else if (o.mode === "commands") args.push("-c");
  else if (o.mode === "status") args.push("-s");
  else if (o.mode === "alias") args.push("-a");
  if (o.source === "clipboard") args.push("-b");

  if (o.lines === "random") args.push("-r");
  else if (o.lines === "line" || o.lines === "from") {
    const n = number(o.lineValue);
    if (n === null) return { error: "play.needLine" };
    args.push(`-${o.lines === "line" ? "l" : "f"}${n}`);
  } else if (o.lines === "topic") {
    const topic = String(o.lineValue ?? "").trim();
    if (!topic) return { error: "play.needTopic" };
    if (/\s/.test(topic)) return { error: "play.topicSpaces" };
    args.push(`-t${topic}`);
  }

  if (o.mode === "alias") {
    const alias = String(o.alias ?? "").trim();
    if (!alias) return { error: "play.needAlias" };
    if (/\s/.test(alias)) return { error: "play.needAlias" };
    args.push(alias);
  }

  const target = String(o.target ?? "").trim();
  if (/\s/.test(target)) return { error: "play.needTarget" };
  if (target) args.push(target);

  if (o.source !== "clipboard") {
    const file = String(o.file ?? "").trim();
    if (!file) return { error: "play.needFile" };
    if (file.includes('"')) return { error: "play.needFile" };
    args.push(/\s/.test(file) ? `"${file}"` : file);
  }

  const delay = o.delay === "" || o.delay == null ? DEFAULT_DELAY_MS : Number(o.delay);
  if (!Number.isInteger(delay) || delay < 0) return { error: "play.needDelay" };
  args.push(String(Math.min(delay, MAX_DELAY_MS)));
  return { args };
}

// True when the words of a typed /play ask for the clipboard (-b among the switches).
export function wantsClipboard(args) {
  for (const word of args) {
    if (!word.startsWith("-") || word.length < 2) break;
    // Switch letters up to the first digit, or to a topic, which takes the rest of the word.
    for (const ch of word.slice(1)) {
      if (ch === "t") break;
      if (ch === "b") return true;
    }
  }
  return false;
}

// The last part of a path, for the queue list.
export function baseName(path) {
  const s = String(path ?? "");
  return s.split(/[\\/]/).filter(Boolean).pop() || s;
}
