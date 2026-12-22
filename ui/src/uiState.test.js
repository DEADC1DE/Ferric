import test from "node:test";
import assert from "node:assert/strict";
import { syncUiState } from "./uiState.js";

function fakeStorage(entries) {
  class Store {
    map = new Map(Object.entries(entries));
    get length() { return this.map.size; }
    key(i) { return [...this.map.keys()][i]; }
    getItem(k) { return this.map.get(k) ?? null; }
    setItem(k, v) { this.map.set(k, String(v)); }
    removeItem(k) { this.map.delete(k); }
  }
  return new Store();
}
function fakeDb(rows, fail = {}) {
  const invoke = async (cmd, args) => {
    if (fail[cmd]) throw new Error("disk");
    if (cmd === "load_ui_state") return { ...rows };
    Object.assign(rows, args.set);
    for (const key of args.remove) delete rows[key];
    return null;
  };
  return { rows, invoke };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("an empty database takes over what is there, but nothing foreign", async () => {
  const storage = fakeStorage({ "ferric-theme": "dark", "ferric.favorites": "[]", other: "x" });
  const db = fakeDb({});
  await syncUiState(db.invoke, storage);
  assert.deepEqual(db.rows, { "ferric-theme": "dark", "ferric.favorites": "[]" });
});

test("a filled database wins, and later changes follow into it", async () => {
  const storage = fakeStorage({ "ferric-theme": "light", "ferric-stale": "1", other: "x" });
  const db = fakeDb({ "ferric-theme": "dark" });
  await syncUiState(db.invoke, storage);
  assert.equal(storage.getItem("ferric-theme"), "dark");
  assert.equal(storage.getItem("ferric-stale"), null);
  assert.equal(storage.getItem("other"), "x");
  storage.setItem("ferric-compact", true);
  storage.setItem("other", "y");
  storage.removeItem("ferric-theme");
  await settle();
  assert.deepEqual(db.rows, { "ferric-compact": "true" });
});

test("nothing is mirrored when the database cannot be read or filled", async () => {
  for (const fail of [{ load_ui_state: true }, { save_ui_state: true }]) {
    const storage = fakeStorage({ "ferric-theme": "dark" });
    const db = fakeDb({}, fail);
    await assert.rejects(syncUiState(db.invoke, storage));
    storage.setItem("ferric-compact", "true");
    await settle();
    assert.deepEqual(db.rows, {});
    assert.equal(storage.getItem("ferric-theme"), "dark");
  }
});
