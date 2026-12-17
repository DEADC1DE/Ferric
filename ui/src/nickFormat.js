// Nickname format for chat senders. "auto" keeps the old look: plain in the Modern
// theme's table layout, in round brackets in classic and fluent styles.

export const NICK_FORMATS = ["auto", "plain", "paren", "bracket", "brace", "angle", "custom"];
export const DEFAULT_NICK_FORMAT = "auto";
export const DEFAULT_NICK_FORMAT_CUSTOM = "[{nick}]";
export const NICK_FORMAT_CUSTOM_MAX = 32;

export function formatNick(nick, format = DEFAULT_NICK_FORMAT, custom = "", plainAuto = false) {
  const value = String(nick ?? "");
  if (!value) return "";
  const mode = NICK_FORMATS.includes(format) ? format : DEFAULT_NICK_FORMAT;
  if (mode === "auto") return plainAuto ? value : `(${value})`;
  if (mode === "plain") return value;
  if (mode === "paren") return `(${value})`;
  if (mode === "bracket") return `[${value}]`;
  if (mode === "brace") return `{${value}}`;
  if (mode === "angle") return `<${value}>`;
  const pattern = String(custom ?? "").slice(0, NICK_FORMAT_CUSTOM_MAX);
  if (!pattern.includes("{nick}")) return value;
  return pattern.replaceAll("{nick}", value);
}
