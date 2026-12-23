export const DEFAULT_AUTO_AWAY_MINUTES = 15;
export const DEFAULT_AUTO_AWAY_MESSAGE = "Away";

export function parseAutoAwayMinutes(value) {
  const num = Number.parseInt(String(value ?? "").trim(), 10);
  if (!Number.isFinite(num)) return DEFAULT_AUTO_AWAY_MINUTES;
  return Math.max(1, Math.min(1440, num));
}

export function cleanAwayMessage(value) {
  const clean = String(value ?? "").replace(/[\r\n\0]/g, " ").trim().slice(0, 400);
  return clean || DEFAULT_AUTO_AWAY_MESSAGE;
}

export function isIdleForAutoAway(now, lastActivityAt, minutes) {
  return now - lastActivityAt >= parseAutoAwayMinutes(minutes) * 60_000;
}
