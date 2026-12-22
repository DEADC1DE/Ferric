// The saved settings have to be in place before the interface reads them.
import { invoke } from "@tauri-apps/api/core";
import { syncUiState } from "./uiState.js";

if (window.__TAURI_INTERNALS__ !== undefined) {
  try {
    await syncUiState(invoke, localStorage);
  } catch (error) {
    console.warn("Settings were not read from ferric.db:", error);
  }
}
await import("./main.js");
