// The settings and the address book live in localStorage and are copied into ferric.db, so the
// database carries them along. Saved rows in the database win over what the browser holds.
const ours = (key) => /^ferric[-.]/.test(key);

export async function syncUiState(invoke, storage) {
  const saved = await invoke("load_ui_state");
  if (!saved || typeof saved !== "object") return;
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(ours);
  if (Object.keys(saved).length) {
    for (const key of keys) if (!Object.hasOwn(saved, key)) storage.removeItem(key);
    for (const [key, value] of Object.entries(saved)) storage.setItem(key, value);
  } else if (keys.length) {
    // First start with this database: take over what is there, all at once.
    await invoke("save_ui_state", { set: Object.fromEntries(keys.map((key) => [key, storage.getItem(key)])), remove: [] });
  }
  mirror(invoke, storage);
}

/** Sends every later change to the database, one call at a time so they arrive in order. */
function mirror(invoke, storage) {
  const pending = new Map();
  let busy = false;
  const flush = async () => {
    if (busy) return;
    busy = true;
    while (pending.size) {
      const batch = [...pending];
      pending.clear();
      try {
        await invoke("save_ui_state", {
          set: Object.fromEntries(batch.filter(([, value]) => value !== null)),
          remove: batch.filter(([, value]) => value === null).map(([key]) => key),
        });
      } catch (error) {
        console.warn("Settings were not saved to ferric.db:", error);
        // Kept for the next change; a newer value for the same key wins.
        for (const [key, value] of batch) if (!pending.has(key)) pending.set(key, value);
        break;
      }
    }
    busy = false;
  };
  const queue = (key, value) => {
    if (!ours(key)) return;
    pending.set(key, value);
    queueMicrotask(flush);
  };
  // Assigning storage.setItem would store an entry of that name, so the prototype is wrapped.
  const proto = Object.getPrototypeOf(storage);
  const { setItem, removeItem } = proto;
  proto.setItem = function (key, value) {
    setItem.call(this, key, value);
    if (this === storage) queue(String(key), String(value));
  };
  proto.removeItem = function (key) {
    removeItem.call(this, key);
    if (this === storage) queue(String(key), null);
  };
}
