import { askText } from "./textPrompt.js";

// The master password of the server list (ferric.db). `invoke` is the Tauri invoke function.

// Asks for the master password until it is right or the question is cancelled.
// True when the list can be read: unlocked now, or no master password set.
export async function unlockServers(invoke) {
  const status = await invoke("server_store_status");
  if (!status.locked) return true;
  let question = "Master password for the server list:";
  for (;;) {
    const master = await askText(question, { secret: true });
    if (master === null) return false;
    try {
      await invoke("unlock_server_store", { master });
      return true;
    } catch {
      question = "Wrong master password. Try again:";
    }
  }
}

// Sets, changes or removes the master password. Returns a notice, or null when cancelled.
export async function changeMasterPassword(invoke) {
  const { has_master: hasMaster } = await invoke("server_store_status");
  let current = null;
  if (hasMaster) {
    current = await askText("Current master password:", { secret: true });
    if (current === null) return null;
  }
  const next = await askText(
    hasMaster
      ? "New master password (leave empty to remove it; passwords are then stored unencrypted):"
      : "New master password (server passwords are then stored encrypted):",
    { secret: true },
  );
  if (next === null || (!hasMaster && !next)) return null;
  if (next) {
    const again = await askText("Repeat the new master password:", { secret: true });
    if (again === null) return null;
    if (again !== next) throw new Error("The passwords do not match; nothing changed.");
  }
  await invoke("set_server_master_password", { current, new: next || null });
  return next
    ? "Master password set: server passwords are stored encrypted."
    : "Master password removed: server passwords are stored unencrypted.";
}
