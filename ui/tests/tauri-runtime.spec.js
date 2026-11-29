import { test, expect } from "@playwright/test";

async function openTauriUi(page, { locked = false } = {}) {
  await page.addInitScript((locked) => {
    const callbacks = {};
    const listeners = new Map();
    const state = {
      networks: {
        local: {
          id: "local",
          server: "127.0.0.1:6667",
          nick: "Tester",
          connected: true,
          active_buffer: "#room",
          label: null,
          order: 0,
          enabled: true,
          buffers: {
            status: {
              name: "status",
              is_channel: false,
              topic: "Network status",
              users: {},
              messages: [],
              unread_count: 0,
              highlight_count: 0,
            },
            "#room": {
              name: "#room",
              is_channel: true,
              topic: "Loopback room",
              users: {
                tester: { nick: "Tester", prefix: "@" },
                alice: { nick: "Alice", prefix: null },
              },
              messages: [],
              unread_count: 0,
              highlight_count: 0,
              topic_set_by: null,
              topic_history: [],
              channel_flags: "nt",
              channel_key: null,
              channel_limit: null,
              bans: [],
              excepts: [],
              invites: [],
            },
          },
        },
      },
      active_network: "local",
      network_prefix: {},
      next_msg_id: 1,
      revision: 1,
    };
    const store = { master: "pw", locked };
    window.__testTauri = { calls: [], state, listeners, store };
    window.__TAURI_INTERNALS__ = {
      callbacks,
      transformCallback(callback) {
        const id = Object.keys(callbacks).length + 1;
        callbacks[id] = callback;
        return id;
      },
      unregisterCallback(id) {
        delete callbacks[id];
      },
      async invoke(cmd, args = {}) {
        window.__testTauri.calls.push({ cmd, args });
        if (cmd === "get_state") return structuredClone(state);
        if (cmd === "get_buffer_history") return [];
        if (cmd === "server_store_status") return { has_master: true, locked: store.locked };
        if (cmd === "unlock_server_store") {
          if (args.master !== store.master) throw new Error("Wrong master password.");
          store.locked = false;
          return null;
        }
        if (cmd === "load_connectd") {
          if (store.locked) throw new Error("LOCKED");
          return [];
        }
        if (cmd === "plugin:event|listen") {
          listeners.set(args.event, callbacks[args.handler]);
          return 1;
        }
        if (cmd === "plugin:event|unlisten") {
          listeners.delete(args.event);
          return null;
        }
        if (cmd === "send_message") {
          const net = state.networks[args.network];
          const buffer = net?.buffers[args.target.toLowerCase()];
          if (!buffer) throw new Error("buffer not found");
          buffer.messages.push({
            id: state.next_msg_id++,
            sender: net.nick,
            text: args.text,
            spans: [],
            is_notice: false,
            is_action: false,
            is_encrypted: false,
            is_highlight: false,
            timestamp: Date.now(),
          });
          state.revision++;
        }
        return null;
      },
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener(event) {
        listeners.delete(event);
      },
    };
  }, locked);
  await page.goto("/");
  if (locked) return;
  await expect(page.locator("#chat-input")).toBeVisible();
  await expect(page.locator("#topic-title")).toHaveText("#room");
}

test("Tauri chat input sends the expected IPC command and renders its echoed message", async ({ page }) => {
  await openTauriUi(page);
  const input = page.locator("#chat-input");
  await input.fill("hello through IPC");
  await input.press("Enter");

  await expect(page.locator("#messages-log")).toContainText("hello through IPC");
  expect(await page.evaluate(() => window.__testTauri.calls.filter((call) => call.cmd === "send_message"))).toEqual([
    { cmd: "send_message", args: { network: "local", target: "#room", text: "hello through IPC" } },
  ]);
});

test("an IRC event refreshes the active chat from the backend state", async ({ page }) => {
  await openTauriUi(page);
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.buffers["#room"].messages.push({
      id: state.next_msg_id++,
      sender: "Alice",
      text: "incoming IRC event",
      spans: [],
      is_notice: false,
      is_action: false,
      is_encrypted: false,
      is_highlight: false,
      timestamp: Date.now(),
    });
    state.revision++;
    listeners.get("irc-event")({
      event: "irc-event",
      id: 1,
      payload: {
        type: "Message",
        payload: {
          network: "local",
          target: "#room",
          sender: "Alice",
          text: "incoming IRC event",
          is_notice: false,
        },
      },
    });
  });
  await expect(page.locator("#messages-log")).toContainText("incoming IRC event");
});

test("a locked server list asks for the master password before connecting on start", async ({ page }) => {
  await openTauriUi(page, { locked: true });
  const input = page.locator(".text-prompt-input");
  await expect(input).toHaveAttribute("type", "password");
  await input.fill("wrong");
  await input.press("Enter");
  await expect(page.locator(".text-prompt-question")).toHaveText("Wrong master password. Try again:");
  await page.locator(".text-prompt-input").fill("pw");
  await page.locator(".text-prompt-input").press("Enter");
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.some((c) => c.cmd === "load_connectd"))).toBe(true);
  await expect(page.locator("#topic-title")).toHaveText("#room");
});
