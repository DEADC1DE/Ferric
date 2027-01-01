import { test, expect } from "./app.js";

async function openTauriUi(page, { locked = false, platform = "windows", history = 0, wrapped = false, second = false, logged = 0 } = {}) {
  await page.addInitScript(({ locked, platform, history, wrapped, second, logged }) => {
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
    const store = {
      history: [],
      master: "pw",
      locked,
      fish: [{ section: "net:#old", target: "#old", key: "k1", date: "01.01.2026" }],
      servers: [
        { host: "znc.example.net", port: 59000, use_tls: true, password: "secret", nick: "Tester", altnick: "Tester_", username: "user/net1", realname: "Real User" },
      ],
      order: [
        { host: "znc.example.net", port: 59000, ident: "user/net1", name: "ZNC-Net1", enabled: true },
      ],
      mtime: 1,
    };
    store.history = Array.from({ length: history }, (_, i) => ({
      id: 1000 + i,
      sender: "Alice",
      text: wrapped ? "long words ".repeat(35) + i : `history line ${i}`,
      spans: [],
      is_notice: false,
      is_action: false,
      is_encrypted: false,
      is_highlight: false,
      timestamp: 1700000000000 + i * 1000,
      from_log: i < logged,
    }));
    // The app shows the newest 200 lines at first; older ones come with get_buffer_history.
    state.networks.local.buffers["#room"].messages = store.history.slice(-200);
    if (second) {
      state.networks.local.buffers["#other"] = { name: "#other", is_channel: true, topic: "Other", users: {}, messages: [], unread_count: 0, highlight_count: 0, topic_set_by: null, topic_history: [], channel_flags: "", channel_key: null, channel_limit: null, bans: [], excepts: [], invites: [] };
    }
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
        if (cmd === "check_update") {
          if (store.updateError) throw new Error(store.updateError);
          return store.updateOffer ?? null;
        }
        if (cmd === "get_buffer_history") return structuredClone(args.buffer === "#other" ? [] : store.history);
        if (cmd === "get_backend_perf") {
          return {
            get_state_calls: 5, get_state_snapshot_calls: 3, get_state_snapshot_avg_ms: 0.4, get_state_avg_ms: 0.3, get_state_last_ms: 0.1,
            get_state_max_ms: 2.5, get_state_last_lock_wait_ms: 0, get_state_last_payload_bytes: 2048, get_state_max_lock_wait_ms: 1.5,
            history_calls: 2, history_last_ms: 3.2, history_max_ms: 7.5, history_max_read_ms: 4.1, history_max_lock_ms: 0.6, history_max_build_ms: 2.2,
            python_rpc_calls: 0, python_rpc_avg_ms: 0, python_rpc_last_ms: 0, python_rpc_max_ms: 0,
          };
        }
        if (cmd === "server_store_status") return { has_master: true, locked: store.locked, login_unlock: platform, remembered: store.remembered };
        if (cmd === "forget_login_unlock") {
          store.remembered = false;
          return null;
        }
        if (cmd === "get_server_list") return { file: "ferric.db", rows: structuredClone(store.servers), mtime: store.mtime };
        if (cmd === "save_server_list") {
          if (args.expectedMtime !== undefined && args.expectedMtime !== null && args.expectedMtime !== store.mtime) {
            throw new Error("The server list changed since it was read; reload it before saving.");
          }
          store.servers = structuredClone(args.rows);
          store.mtime += 1;
          return { file: "ferric.db", rows: structuredClone(store.servers), mtime: store.mtime };
        }
        if (cmd === "get_server_order") return structuredClone(store.order);
        if (cmd === "save_server_order") {
          store.order = structuredClone(args.entries);
          store.mtime += 1;
          return store.mtime;
        }
        if (cmd === "unreal_jsonrpc") {
          return args.method === "user.list" ? { list: [{ name: "Mallory", hostname: "host.example", ip: "203.0.113.9", user: { vhost: "cloak.example" } }] } : {};
        }
        if (cmd === "list_language_files") return [];
        if (cmd === "read_language_file") {
          return JSON.stringify({ code: "fr", name: "Français", messages: { "opt.language": "Langue", "msg.join": "{nick} a rejoint {channel}" } });
        }
        if (cmd === "save_language_file") return "languages/fr.json";
        if (cmd === "unlock_server_store") {
          if (args.master !== store.master) throw new Error("Wrong master password.");
          if (args.remember && store.unavailable) throw "REMEMBER_FAILED";
          store.remembered = args.remember;
          store.locked = false;
          return null;
        }
        if (cmd === "load_connectd") {
          if (store.locked) throw new Error("LOCKED");
          return store.connectReport || [];
        }
        if (cmd === "connect_remembered") return !store.noSettings;
        if (cmd === "get_fish_keys") return structuredClone(store.fish);
        if (cmd === "plugin:dialog|open") return args.options?.defaultPath || null;
        if (cmd === "import_blow_ini") {
          const report = { path: args.path || "C:\Ferric\blow.ini", total: 2, added: 1, same: 1, different: 0, cbc: 1, ecb: 1, removed: false };
          if (args.apply && !store.fish.some((e) => e.section === "net:#new")) {
            store.fish.push({ section: "net:#new", target: "#new", key: "cbc:k2", date: "29.11.2026" });
          }
          report.removed = Boolean(args.apply && args.remove);
          return report;
        }
        if (cmd === "plugin:event|listen") {
          listeners.set(args.event, callbacks[args.handler]);
          return 1;
        }
        if (cmd === "plugin:event|unlisten") {
          listeners.delete(args.event);
          return null;
        }
        if (cmd === "get_buffer_fish_mode") return "cbc";
        if (cmd === "send_chat_lines" && store.failChat) throw new Error("queue full");
        if (cmd === "send_raw" && store.failRaw) throw `Network '${args.network}' not found`;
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
  }, { locked, platform, history, wrapped, second, logged });
  await page.goto("/");
  if (locked) return;
  await expect(page.locator("#chat-input")).toBeVisible();
  await expect(page.locator("#topic-title")).toHaveText("#room");
}

test("a line read back from the log shows its time in whole seconds", async ({ page }) => {
  await openTauriUi(page, { history: 2, logged: 1 });
  // Log lines carry no milliseconds, so their clock has none; a live line keeps its milliseconds.
  await expect(page.locator('.msg-row[data-msg-id="1000"] .msg-time')).toHaveText(/^\[\d{2}:\d{2}:\d{2}\] ?$/);
  await expect(page.locator('.msg-row[data-msg-id="1001"] .msg-time')).toHaveText(/^\[\d{2}:\d{2}:\d{2}:\d{3}\] ?$/);
});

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

test("defers IRC event sync while document is hidden and catches up on visibility restore", async ({ page }) => {
  await openTauriUi(page);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    const { state, listeners } = window.__testTauri;
    state.networks.local.buffers["#room"].messages.push({
      id: state.next_msg_id++,
      sender: "Bob",
      text: "deferred while hidden",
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
      id: 2,
      payload: {
        type: "Message",
        payload: {
          network: "local",
          target: "#room",
          sender: "Bob",
          text: "deferred while hidden",
          is_notice: false,
        },
      },
    });
  });
  await expect(page.locator("#messages-log")).not.toContainText("deferred while hidden");

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.locator("#messages-log")).toContainText("deferred while hidden");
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

test("Windows unlock requires opt-in and can be disabled in Server Manager", async ({ page }) => {
  await openTauriUi(page, { locked: true });
  const remember = page.getByRole("checkbox", { name: "Unlock automatically with my Windows account" });
  await expect(remember).not.toBeChecked();
  await remember.check();
  await page.locator(".text-prompt-input").fill("pw");
  await page.locator(".text-prompt-input").press("Enter");
  await expect.poll(() => page.evaluate(() => window.__testTauri.store.remembered)).toBe(true);
  await page.locator("#m-logo").click();
  await page.locator("summary", { hasText: "Tools" }).click();
  await page.locator('[data-menu-action="open-server-manager"]').click();
  await page.getByRole("button", { name: "Disable automatic unlock" }).click();
  await expect(page.getByText("Ferric will ask for the master password on next launch.")).toBeVisible();
  expect(await page.evaluate(() => window.__testTauri.store.remembered)).toBe(false);
});

test("Linux keyring failure allows manual unlock without saving", async ({ page }) => {
  await openTauriUi(page, { locked: true, platform: "linux" });
  const remember = page.getByRole("checkbox", { name: "Unlock automatically with my Linux keyring" });
  await expect(remember).not.toBeChecked();
  await page.evaluate(() => { window.__testTauri.store.unavailable = true; });
  await remember.check();
  const input = page.locator(".text-prompt-input");
  await input.fill("pw");
  await input.press("Enter");
  await expect(page.locator(".text-prompt-question")).toContainText("Could not save the key");
  await expect(remember).not.toBeChecked();
  await input.fill("pw");
  await input.press("Enter");
  await expect.poll(() => page.evaluate(() => window.__testTauri.store.remembered)).toBe(false);
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.some((c) => c.cmd === "load_connectd"))).toBe(true);
});

test("typing cbc: in the key field selects CBC and a bare key selects ECB", async ({ page }) => {
  await openTauriUi(page);
  await page.evaluate(() => {
    window.__testTauri.store.fish.push({ section: "local:#room", target: "#room", key: "cbc:roomkey", date: "02.12.2026" });
  });
  await page.locator("#m-logo").click();
  await page.locator("#btn-open-fish").click();
  const key = page.locator("#quick-key-input");
  const mode = page.locator("#quick-fish-mode");
  await expect(key).toHaveValue("cbc:roomkey");
  await expect(mode).toHaveValue("cbc");
  await page.locator('.btn-edit-entry[data-key="cbc:roomkey"]').click();
  await expect(key).toHaveValue("cbc:roomkey");
  await expect(mode).toHaveValue("cbc");

  await key.fill("secret");
  await expect(mode).toHaveValue("ecb");
  await mode.selectOption("cbc");
  await key.fill("plain");
  await expect(mode).toHaveValue("ecb");
  await key.fill("cbc:Secret");
  await expect(mode).toHaveValue("cbc");
  await key.fill("ECB:Secret");
  await expect(mode).toHaveValue("ecb");
  await mode.selectOption("cbc");
  await page.locator("#btn-save-quick-key").click();
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "save_fish_key_entry").length)).toBe(1);
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  const stripped = await page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "save_fish_key_entry").pop());
  expect(stripped.args.key).toBe("Secret");

  await key.fill("plain");
  await mode.selectOption("cbc");
  await page.locator("#btn-save-quick-key").click();
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "save_fish_key_entry").length)).toBe(2);
  const picked = await page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "save_fish_key_entry").pop());
  expect(picked.args.key).toBe("cbc:plain");
});

test("the key manager shows the mode of each key and imports a blow.ini", async ({ page }) => {
  await openTauriUi(page);
  page.on("dialog", (dialog) => dialog.accept());
  await page.locator("#m-logo").click();
  await page.locator("#btn-open-fish").click();
  await expect(page.locator(".fish-table tbody tr")).toHaveCount(1);
  await expect(page.locator(".fish-mode-badge")).toHaveText(["ECB"]);

  await page.locator("#btn-fish-import").click();
  await expect(page.locator(".fish-mode-badge")).toHaveText(["ECB", "CBC"]);
  const opened = await page.evaluate(() => window.__testTauri.calls.find((c) => c.cmd === "plugin:dialog|open"));
  expect(opened.args.options.directory).toBe(false);
  expect(opened.args.options.filters[0].extensions).toEqual(["ini"]);
  const imports = await page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "import_blow_ini").map((c) => c.args));
  expect(imports.at(-1)).toMatchObject({ apply: true, remove: true });

  await page.locator("#fish-mode-filter").selectOption("CBC");
  await expect(page.locator(".fish-table tbody tr")).toHaveCount(1);
});

test("a language file is imported from Options and offered with its share of translations", async ({ page }) => {
  await openTauriUi(page);
  await page.keyboard.press("Alt+KeyO");
  await page.locator('[data-page="display-options"]').click();
  await page.locator("#options-language-import").click();
  await page.locator(".text-prompt-input").fill("C:\lang\fr.json");
  await page.locator(".text-prompt-input").press("Enter");
  await expect(page.locator("#options-language option:checked")).toHaveText(/Français \(\d+%\)/);
  await expect(page.locator(".os-card-title").first()).toHaveText("Langue");
  const saved = await page.evaluate(() => window.__testTauri.calls.find((c) => c.cmd === "save_language_file"));
  expect(saved.args.code).toBe("fr");
});

test("the Options choose which windows reload their log lines when opened", async ({ page }) => {
  await openTauriUi(page, { second: true });
  await page.keyboard.press("Alt+KeyO");
  await page.locator('[data-page="irc-logging"]').click();
  await page.locator('[data-subdialog="LoggingOptions"]').click();
  await expect(page.locator("#sub-reloadLogChannel")).not.toBeChecked();
  await expect(page.locator("#sub-reloadLogQuery")).toBeChecked();
  await page.locator("#sub-reloadLogChannel").check();
  await page.locator("#submodal-ok").click();
  await page.locator("#options-ok").click();

  await page.locator("#nav-section .channel-item", { hasText: "other" }).first().click();
  await expect(page.locator("#topic-title")).toHaveText("#other");
  const args = await page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "get_buffer_history").map((c) => c.args).pop());
  expect(args).toMatchObject({ network: "local", buffer: "#other", reloadChannel: true, reloadQuery: true, reloadLines: 100 });
});

test("the scrollbar covers the whole history and every line can be scrolled to", async ({ page }) => {
  await openTauriUi(page, { history: 1500 });
  // Only the rows near the view are in the DOM; the rest of the scrollback is spacer height.
  const rowsInDom = await page.evaluate(() => document.querySelectorAll("#messages-log > [data-msg-id]").length);
  expect(rowsInDom).toBeGreaterThan(0);
  expect(rowsInDom).toBeLessThan(400);
  const view = (top) => page.evaluate(async (top) => {
    const log = document.getElementById("messages-log");
    if (top !== undefined) log.scrollTop = top;
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const r = log.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + 20, r.top + 4);
    return {
      height: log.scrollHeight,
      gap: log.scrollHeight - log.clientHeight - log.scrollTop,
      topText: el?.closest(".msg-row")?.textContent ?? null,
    };
  }, top);

  const bottom = await view();
  expect(bottom.height).toBeGreaterThan(1500 * 8);
  expect(bottom.gap).toBeLessThan(3);

  const middle = await view(3000);
  expect(middle.topText).toContain("history line");

  const top = await view(0);
  expect(top.topText).toContain("history line 0");
  expect(Math.abs(top.height - bottom.height) / bottom.height).toBeLessThan(0.02);
});

test("switching away and back lands on the newest line", async ({ page }) => {
  await openTauriUi(page, { history: 1500, second: true });
  await page.addStyleTag({ content: ".messages-log { font-size: 15px; }" });
  const gap = () => page.evaluate(() => {
    const log = document.getElementById("messages-log");
    return log.scrollHeight - log.clientHeight - log.scrollTop;
  });
  await page.evaluate(() => { document.getElementById("messages-log").scrollTop = 4000; });
  await page.locator("#nav-section .channel-item", { hasText: "other" }).first().click();
  await expect(page.locator("#topic-title")).toHaveText("#other");
  // #room's whole scrollback is still here: the switch back draws the rows at the view, without
  // asking the backend for the history again.
  const back = await page.evaluate(() => {
    const historyCalls = () => window.__testTauri.calls.filter((c) => c.cmd === "get_buffer_history").length;
    const before = historyCalls();
    const item = [...document.querySelectorAll("#nav-section .channel-item")].find((el) => el.textContent.includes("room"));
    item.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    return { rows: document.querySelectorAll("#messages-log > [data-msg-id]").length, fetched: historyCalls() - before };
  });
  expect(back.fetched).toBe(0);
  expect(back.rows).toBeGreaterThan(0);
  expect(back.rows).toBeLessThan(400);
  await expect(page.locator("#topic-title")).toHaveText("#room");
  await expect.poll(gap, { timeout: 3000 }).toBeLessThan(3);
});

test("clearing a window from the sidebar menu zeroes its unread and highlight counts", async ({ page }) => {
  await openTauriUi(page, { second: true });
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    const otherBuf = state.networks.local.buffers["#other"];
    otherBuf.unread_count = 4;
    otherBuf.highlight_count = 1;
    state.revision++;
    listeners.get("irc-event")({ event: "irc-event", id: 3, payload: { type: "Message", payload: { network: "local", target: "#other", sender: "Alice", text: "ping", is_notice: false } } });
  });
  const item = page.locator('#nav-section .channel-item[data-buf="#other"]');
  await expect(item.locator(".badge")).toHaveText("4");
  await item.click({ button: "right" });
  await page.locator('[data-action="clear"]').click();
  await expect(item.locator(".badge")).toHaveCount(0);
});

test("sidebar and switchbar update unread badges in-place while preserving DOM node identity", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ferric-switchbar", "on");
  });
  await openTauriUi(page, { second: true });

  // Capture initial DOM node references and trigger a background unread message on #other
  await page.evaluate(() => {
    window.__otherSidebarNode = document.querySelector('#nav-section .channel-item[data-buf="#other"]');
    window.__otherSwitchbarNode = document.querySelector('#switchbar .switchbar-tab[data-buf="#other"]');
    const { state, listeners } = window.__testTauri;
    const otherBuf = state.networks.local.buffers["#other"];
    otherBuf.unread_count = 4;
    otherBuf.highlight_count = 1;
    otherBuf.messages.push({
      id: state.next_msg_id++,
      sender: "Alice",
      text: "ping in #other",
      spans: [],
      is_notice: false,
      is_action: false,
      is_encrypted: false,
      is_highlight: true,
      timestamp: Date.now(),
    });
    state.revision++;
    listeners.get("irc-event")({
      event: "irc-event",
      id: 3,
      payload: {
        type: "Message",
        payload: {
          network: "local",
          target: "#other",
          sender: "Alice",
          text: "ping in #other",
          is_notice: false,
        },
      },
    });
  });

  await expect(page.locator('#nav-section .channel-item[data-buf="#other"] .badge.highlight')).toHaveText("4");
  await expect(page.locator('#switchbar .switchbar-tab[data-buf="#other"] .switchbar-unread')).toHaveText("4");

  const checkInPlace = await page.evaluate(() => {
    const sidebarNode = document.querySelector('#nav-section .channel-item[data-buf="#other"]');
    const switchbarNode = document.querySelector('#switchbar .switchbar-tab[data-buf="#other"]');
    return {
      sameSidebarNode: sidebarNode === window.__otherSidebarNode,
      sameSwitchbarNode: switchbarNode === window.__otherSwitchbarNode,
      sidebarSig: sidebarNode?._sig,
      switchbarSig: switchbarNode?._sig,
    };
  });
  expect(checkInPlace.sameSidebarNode).toBe(true);
  expect(checkInPlace.sameSwitchbarNode).toBe(true);
  expect(checkInPlace.sidebarSig).toBe("0|0|4|1");
  expect(checkInPlace.switchbarSig).toBe("0|0|1|4");
});

test("Options can hide unread counters on server icons and channel list independently", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ferric-server-list", "on"));
  await openTauriUi(page, { second: true });
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.buffers["#other"].unread_count = 7;
    state.revision += 1;
    listeners.get("irc-event")?.({ payload: { type: "StateChanged" } });
  });

  const serverBadge = page.locator("#m-rail button.m-network b");
  const channelBadge = page.locator('#nav-section .channel-item[data-buf="#other"] .badge');
  await expect(serverBadge).toHaveText("7");
  await expect(channelBadge).toHaveText("7");

  await page.getByRole("button", { name: "Options", exact: true }).click();
  await page.locator('.os-nav [data-page="display"]').click();
  await page.locator("#options-show-server-badges").uncheck();
  await expect(serverBadge).toBeHidden();
  await expect(channelBadge).toBeVisible();

  await page.locator("#options-show-server-badges").check();
  await page.locator("#options-show-channel-badges").uncheck();
  await page.locator("#options-ok").click();
  await expect(serverBadge).toBeVisible();
  await expect(channelBadge).toBeHidden();
});

test("a channel the server refused to rejoin leaves the lists and comes back on our own join", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ferric-switchbar", "on");
  });
  await openTauriUi(page, { second: true });
  const sidebarItem = '#nav-section .channel-item[data-buf="#other"]';
  const switchbarTab = '#switchbar .switchbar-tab[data-buf="#other"]';
  await expect(page.locator(sidebarItem)).toHaveCount(1);
  await expect(page.locator(switchbarTab)).toHaveCount(1);

  // 473: the backend marks the buffer left and writes one line into its log.
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    const buf = state.networks.local.buffers["#other"];
    buf.left = true;
    buf.messages.push({
      id: state.next_msg_id++,
      sender: "*",
      text: "Not in #other any more (invite only, +i).",
      spans: [],
      is_notice: true,
      is_action: false,
      is_encrypted: false,
      is_highlight: false,
      timestamp: Date.now(),
    });
    state.revision++;
    listeners.get("irc-event")({
      event: "irc-event",
      id: 4,
      payload: { type: "JoinRefused", payload: { network: "local", channel: "#other" } },
    });
  });

  await expect(page.locator(sidebarItem)).toHaveCount(0);
  await expect(page.locator(switchbarTab)).toHaveCount(0);
  const log = await page.evaluate(() => window.__testTauri.state.networks.local.buffers["#other"].messages.map((m) => m.text));
  expect(log).toContain("Not in #other any more (invite only, +i).");

  // Our own join brings the channel back into both lists.
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.buffers["#other"].left = false;
    state.revision++;
    listeners.get("irc-event")({
      event: "irc-event",
      id: 5,
      payload: { type: "Join", payload: { network: "local", channel: "#other", nick: state.networks.local.nick, host: null, address: null } },
    });
  });
  await expect(page.locator(sidebarItem)).toHaveCount(1);
  await expect(page.locator(switchbarTab)).toHaveCount(1);
});


test("the network header shows the server's network name and our nick", async ({ page }) => {
  await openTauriUi(page);
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.server_network = "EFNet";
    state.networks.local.nick = "DEADCODE";
    state.revision++;
    listeners.get("irc-event")({ event: "irc-event", id: 11, payload: { type: "Message", payload: { network: "local", target: "#room", sender: "Alice", text: "hi", is_notice: false } } });
  });
  await expect(page.locator("#nav-section .network-name")).toHaveText("EFNet DEADCODE");
});

test("the toolbar plug disconnects a connected network with QUIT and opens no dialog", async ({ page }) => {
  await openTauriUi(page);
  const plug = page.locator("#btn-open-connect");
  await expect(plug).toHaveAttribute("data-action", "disconnect");
  await plug.click();
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.some((c) => c.cmd === "send_raw" && c.args.raw === "QUIT :Leaving"))).toBe(true);
  await expect(page.locator("#modal-network")).toHaveCount(0);
});

test("the toolbar plug connects a disconnected network again with its last settings", async ({ page }) => {
  await openTauriUi(page);
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.connected = false;
    state.revision++;
    listeners.get("irc-event")({ event: "irc-event", id: 9, payload: { type: "Disconnected", payload: { network: "local", reason: "test" } } });
  });
  const plug = page.locator("#btn-open-connect");
  await expect(plug).toHaveAttribute("data-action", "connect");
  await plug.click();
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.some((c) => c.cmd === "connect_remembered" && c.args.network === "local"))).toBe(true);
  await expect(page.locator("#modal-network")).toHaveCount(0);
});

test("the toolbar plug asks for a server when the network has no settings to connect with", async ({ page }) => {
  await openTauriUi(page);
  await page.evaluate(() => {
    const { state, listeners, store } = window.__testTauri;
    store.noSettings = true;
    state.networks.local.connected = false;
    state.revision++;
    listeners.get("irc-event")({ event: "irc-event", id: 10, payload: { type: "Disconnected", payload: { network: "local", reason: "test" } } });
  });
  await expect(page.locator("#btn-open-connect")).toHaveAttribute("data-action", "connect");
  await page.locator("#btn-open-connect").click();
  await expect(page.locator("#modal-network")).toHaveCount(1);
});

test("/PERF reports the timing of the last channel switch", async ({ page }) => {
  await openTauriUi(page, { second: true });
  // A 120 ms frame for the long-frame list. It runs in a drawn frame and is waited for: a busy
  // script outside one is not always reported, which left the list empty on a CI runner.
  await page.evaluate(() => new Promise((done) => {
    new PerformanceObserver((list, observer) => {
      if (!list.getEntries().some((entry) => entry.duration >= 100)) return;
      observer.disconnect();
      setTimeout(done);
    }).observe({ type: "long-animation-frame" });
    requestAnimationFrame(() => {
      const end = performance.now() + 120;
      while (performance.now() < end);
      document.body.append(" ");
    });
  }));
  await page.locator('.channel-item[data-buf="#other"]').click();
  await expect(page.locator("#topic-title")).toHaveText("#other");
  const input = page.locator("#chat-input");
  await input.fill("/PERF");
  await input.press("Enter");
  await expect(page.locator("#messages-log")).toContainText("6. [Channel Switch] last:");
  await expect(page.locator("#messages-log")).toContainText("switches: 1");
  await expect(page.locator("#messages-log")).toContainText("7. [Slowest switch]");
  await expect(page.locator("#messages-log")).toContainText("8. [Longest tasks]");
  await expect(page.locator("#messages-log")).toContainText("9. [Slowest render]");
  await expect(page.locator("#messages-log")).toContainText("(sidebar ");
  await expect(page.locator("#messages-log")).toContainText("(prep ");
  await expect(page.locator("#messages-log")).toContainText("with non-Latin glyphs)");
  await expect(page.locator("#messages-log")).toContainText("10. [Backend history] calls: 2");
  await expect(page.locator("#messages-log")).toContainText("slowest: 7.5ms (read 4.1ms, lock 0.6ms, build 2.2ms)");
  await expect(page.locator("#messages-log")).toContainText("11. [Long frames]");
  await expect(page.locator("#messages-log")).toContainText("12. [Log resize]");
});

test("/PERF lists long frames only after the start phase", async ({ page }) => {
  await openTauriUi(page);
  const busyFrame = (ms) => page.evaluate((ms) => new Promise((done) => {
    new PerformanceObserver((list, observer) => {
      if (!list.getEntries().some((entry) => entry.duration >= ms)) return;
      observer.disconnect();
      setTimeout(done);
    }).observe({ type: "long-animation-frame" });
    requestAnimationFrame(() => {
      const end = performance.now() + ms;
      while (performance.now() < end);
      document.body.append(" ");
    });
  }), ms);
  const line11 = async () => {
    await page.locator("#chat-input").fill("/PERF");
    await page.locator("#chat-input").press("Enter");
    const line = page.locator("#messages-log > [data-msg-id]", { hasText: "11. [Long frames]" }).last();
    await expect(line).toBeVisible();
    return line.textContent();
  };
  // Longer than any frame below: in one list it would hide them for good.
  await busyFrame(400);
  expect(await line11()).toMatch(/\[Long frames\] none yet; longest during start: [4-9]\d\dms/);
  await page.waitForFunction(() => performance.now() > 7000);
  await busyFrame(150);
  const text = await line11();
  expect(text).toMatch(/\[Long frames\] [12]\d\dms after /);
  expect(text).toMatch(/cpu probe x\d/);
});

test("/PERF says when the web view cannot measure long tasks and frames", async ({ page }) => {
  // WebKit lists neither type.
  await page.addInitScript(() => {
    Object.defineProperty(PerformanceObserver, "supportedEntryTypes", { get: () => ["mark", "measure", "paint"] });
  });
  await openTauriUi(page);
  await page.locator("#chat-input").fill("/PERF");
  await page.locator("#chat-input").press("Enter");
  const log = page.locator("#messages-log");
  await expect(log).toContainText("switches: 0, long tasks: not measurable in this web view");
  await expect(log).toContainText("8. [Longest tasks] not measurable in this web view");
  await expect(log).toContainText("11. [Long frames] not measurable in this web view");
});

for (const history of ["loaded", "cached"]) {
  test(`/PERF counts the task of the click for the switch, history ${history}`, async ({ page }) => {
    await openTauriUi(page, { second: true });
    await page.evaluate((slow) => {
      const internals = window.__TAURI_INTERNALS__;
      const invoke = internals.invoke;
      internals.invoke = async (cmd, args) => {
        if (slow && cmd === "get_buffer_history") await new Promise((r) => setTimeout(r, 300));
        return invoke.call(internals, cmd, args);
      };
      // Runs after the switch, in the same task.
      document.addEventListener("mousedown", () => {
        const end = performance.now() + 120;
        while (performance.now() < end);
      });
    }, history === "loaded");
    await page.locator('.channel-item[data-buf="#other"]').click();
    await expect(page.locator("#topic-title")).toHaveText("#other");
    await page.waitForTimeout(500);
    const input = page.locator("#chat-input");
    await input.fill("/PERF");
    await input.press("Enter");
    const log = page.locator("#messages-log");
    await expect(log).toContainText(/long tasks in last switch: 1 \(max 1\d\d\.\dms\)/);
    await expect(log).toContainText(/7\. \[Slowest switch\].*; long tasks: 1\d\dms at \+0ms after switch/);
    await expect(log).not.toContainText("earlier task");
  });
}

test("a notice line adds one row and keeps the others", async ({ page }) => {
  await openTauriUi(page, { history: 300 });
  const rows = page.locator("#messages-log > [data-msg-id]");
  await expect(rows.last()).toContainText("history line 299");
  const mark = () => rows.evaluateAll((els) => els.forEach((el) => { el.kept = true; }));
  const fresh = () => rows.evaluateAll((els) => els.filter((el) => !el.kept).map((el) => el.textContent));
  const input = page.locator("#chat-input");
  await mark();
  await input.fill("/caps");
  await input.press("Enter");
  await expect(rows.last()).toContainText("CAP: (none)");
  expect(await fresh()).toHaveLength(1);
  // A notice for another window leaves the open log alone.
  await mark();
  await input.fill("/describe");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await page.waitForTimeout(100);
  expect(await fresh()).toHaveLength(0);
  // A message that could not be sent.
  await page.evaluate(() => { window.__testTauri.store.failChat = true; delete window.__testTauri.state.networks.local.buffers["#room"]; });
  await input.fill("lost");
  await input.press("Enter");
  await expect(rows.last()).toContainText("not sent");
  expect(await fresh()).toHaveLength(1);
});

for (const style of ["modern-fluent", "classic", "fluent"]) {
  test(`${style} reserves a prefix column only for ranked nicks`, async ({ page }) => {
    await page.addInitScript(s => localStorage.setItem("ferric-ui-style", s), style);
    await openTauriUi(page);
    const alice = page.locator('.nick-item[data-nick="Alice"]');
    const tester = page.locator('.nick-item[data-nick="Tester"]');
    const aliceRow = await alice.boundingBox();
    const aliceName = await alice.locator(".nick-name").boundingBox();
    const testerName = await tester.locator(".nick-name").boundingBox();
    // Modern has an avatar before the text. Other styles keep the original left edge.
    let start = aliceRow.x;
    if (style === "modern-fluent") {
      const avatar = await alice.locator(".f-avatar").boundingBox();
      expect(avatar.x - start).toBeLessThan(8);
      start = avatar.x + avatar.width;
    }
    expect(aliceName.x - start).toBeGreaterThanOrEqual(0);
    expect(aliceName.x - start).toBeLessThan(8);
    // A prefixed nick starts after its prefix column.
    expect(testerName.x).toBeGreaterThan(aliceName.x + 5);
  });
}

for (const style of ["modern-fluent", "nachtglas", "classic", "fluent"]) {
  for (const compact of ["on", "off"]) {
    test(`${style} compact ${compact} lays out only the nicks in view, at the same height`, async ({ page }) => {
      await page.addInitScript(([s, c]) => {
        localStorage.setItem("ferric-ui-style", s);
        localStorage.setItem("ferric-compact", c);
      }, [style, compact]);
      await openTauriUi(page);
      // A large font makes the row higher than the smallest height a style allows.
      await page.addStyleTag({ content: ":root, #app { --font-nicklist: 24px serif !important; }" });
      await page.evaluate(() => {
        const { state, listeners } = window.__testTauri;
        const users = {};
        for (let i = 0; i < 300; i++) {
          const nick = `Nick${String(i).padStart(3, "0")}`;
          users[nick.toLowerCase()] = { nick, prefix: i < 5 ? "@" : null, host: "h.example" };
        }
        state.networks.local.buffers["#room"].users = users;
        state.revision++;
        listeners.get("irc-event")({ event: "irc-event", id: 9, payload: { type: "Raw", payload: { network: "local" } } });
      });
      const list = page.locator("#nicklist-users");
      await expect(list.locator(".nick-item")).toHaveCount(300);
      const shown = (nick) => list.locator(`.nick-item[data-nick="${nick}"] .nick-name`)
        .evaluate((el) => el.checkVisibility({ contentVisibilityAuto: true }));
      const height = () => list.evaluate((el) => el.scrollHeight);
      await expect.poll(() => shown("Nick000")).toBe(true);
      expect(await shown("Nick299")).toBe(false);
      const before = await height();
      await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await expect.poll(() => shown("Nick299")).toBe(true);
      expect(await height()).toBe(before);
      await list.locator('.nick-item[data-nick="Nick299"]').click();
      await expect(list.locator('.nick-item[data-nick="Nick299"]')).toHaveClass(/is-selected/);
      await page.addStyleTag({ content: ".nick-item { content-visibility: visible !important; }" });
      expect(await height()).toBe(before);
    });
  }
}

test("log find reaches a line far above the rows in the DOM and brings it into view", async ({ page }) => {
  await openTauriUi(page, { history: 1500 });
  await page.keyboard.press("Control+KeyF");
  await page.locator("#log-find-input").fill("history line 1234");
  await expect(page.locator("#log-find-count")).toHaveText("1/1");
  await expect(page.locator("#messages-log")).toContainText("history line 1234");
  const rows = await page.evaluate(() => document.querySelectorAll("#messages-log > [data-msg-id]").length);
  expect(rows).toBeLessThan(400);
});

test("a selection keeps its rows while the view scrolls, and the rows go when it is cleared", async ({ page }) => {
  await openTauriUi(page, { history: 1500 });
  await page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.getElementById("messages-log"));
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  await page.evaluate(() => { document.getElementById("messages-log").scrollTop = 0; });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.locator("#messages-log")).toContainText("history line 1499");
  await page.evaluate(() => window.getSelection().removeAllRanges());
  await expect.poll(() => page.evaluate(() => document.querySelectorAll("#messages-log > [data-msg-id]").length)).toBeLessThan(400);
});

test("connect all reports the networks it started, the ones already running and the disabled ones", async ({ page }) => {
  await openTauriUi(page);
  await page.evaluate(() => {
    window.__testTauri.store.connectReport = [
      { network: "local", host: "127.0.0.1", port: 6667, outcome: "connecting" },
      { network: "other", host: "other.example", port: 6697, outcome: "disabled" },
    ];
  });
  await page.locator("#m-logo").click();
  await page.locator("#btn-load-connectd").click();
  await expect(page.locator("#messages-log")).toContainText(/Connect all: 0 started, 0 already connected, 1 already connecting, 1 disabled\.|Alle verbinden: 0 gestartet, 0 schon verbunden, 1 verbinden gerade, 1 deaktiviert\./);
});

// Saved options as the current version writes them. `version: null` saves without an optionsVersion,
// as a build from before the version existed did.
async function setSavedOptions(page, saved, { version = 3 } = {}) {
  const opts = version === null ? { ...saved } : { optionsVersion: version, ...saved };
  await page.addInitScript((value) => localStorage.setItem("ferric-options", JSON.stringify(value)), opts);
}

test("Options > IRC switches are sent to the backend, with the saved values", async ({ page }) => {
  await setSavedOptions(page, { channelRejoinOnConnect: true, showActiveWhois: true });
  await openTauriUi(page);
  const calls = await page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "set_irc_prefs"));
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.at(-1).args.prefs).toEqual({
    autoJoinOnInvite: false,
    rejoinWhenKicked: false,
    rejoinOnConnect: true,
    keepOpenOnKickQuit: true,
    showActiveAway: false,
    showActiveCtcp: false,
    showActiveInvite: false,
    showActiveNotice: false,
    showActiveQuery: false,
    showActiveWhois: true,
  });
});

test("an options file saved before version 3 takes the new IRC defaults once, and a later choice counts", async ({ page }) => {
  // No optionsVersion: saved by an older build, where these switches did nothing.
  await setSavedOptions(page, { queryWhoisOnOpen: true, channelKeepOpenOnKickQuit: false, showActiveNotice: true }, { version: null });
  await openTauriUi(page);
  const prefs = await page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "set_irc_prefs").at(-1).args.prefs);
  expect(prefs).toMatchObject({ keepOpenOnKickQuit: true, showActiveNotice: false, autoJoinOnInvite: false });
  const raws = await page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw").map((c) => c.args.raw));
  expect(raws.some((raw) => raw.startsWith("WHOIS"))).toBe(false);
});

const fetchedFeeds = (page) => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "fetch_rss_feed").map((c) => c.args.url));

test("the old default feeds are replaced once, and a list of the user survives a restart", async ({ page }) => {
  // Written once, so the reloads below start with what the app saved.
  await page.addInitScript(() => {
    if (!localStorage.getItem("ferric-options")) {
      localStorage.setItem("ferric-options", JSON.stringify({ rssUrls: "https://www.tagesschau.de/xml/rss2/" }));
    }
  });
  await openTauriUi(page);
  await expect.poll(() => fetchedFeeds(page)).toEqual([
    "https://wid.cert-bund.de/content/public/securityAdvisory/rss",
    "https://www.heise.de/security/Alerts/feed.xml",
  ]);

  const own = ["https://www.tagesschau.de/index~rss2.xml", "https://feeds.example.net/rss"];
  const saveFeeds = async (text) => {
    await page.locator("#btn-open-options").evaluate((button) => button.click());
    await page.locator('.os-nav [data-page="display-rss"]').click();
    await page.locator('[data-opt="rssUrls"]').fill(text);
    await page.locator("#options-ok").click();
  };
  await saveFeeds(own.join("\n"));
  await page.reload();
  await expect.poll(() => fetchedFeeds(page)).toEqual(own);

  await saveFeeds("");
  await page.reload();
  await expect(page.locator("#toolbar-rss")).toContainText("No headlines");
  expect(await fetchedFeeds(page)).toEqual([]);
});

test("a choice saved at version 3 is kept, not reset", async ({ page }) => {
  await setSavedOptions(page, { channelKeepOpenOnKickQuit: false, showActiveCtcp: true });
  await openTauriUi(page);
  const prefs = await page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "set_irc_prefs").at(-1).args.prefs);
  expect(prefs).toMatchObject({ keepOpenOnKickQuit: false, showActiveCtcp: true });
});

test("both ignore lists reach the backend before the connect and after a change", async ({ page }) => {
  await setSavedOptions(page, { connectOnStartup: true });
  await page.addInitScript(() => {
    localStorage.setItem("ferric-ignore-list", JSON.stringify(["mal[lory]"]));
    localStorage.setItem("ferric-abook-control", JSON.stringify({
      enabled: true, type: "Ignore",
      entries: [
        { mask: "*!*@spam.example.net", network: "*", type: "Ignore" },
        { mask: "Trudy", network: "local" },
        { mask: "Carol", network: "*", type: "Op" },
      ],
    }));
  });
  await openTauriUi(page);
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.some((c) => c.cmd === "load_connectd"))).toBe(true);
  const calls = await page.evaluate(() => window.__testTauri.calls);
  const sent = calls.filter((c) => c.cmd === "set_ignore_rules");
  const saved = [
    { mask: "mal[lory]", network: null },
    { mask: "*!*@spam.example.net", network: null },
    { mask: "Trudy", network: "local" },
  ];
  expect(sent.map((c) => c.args)).toEqual([{ rules: saved }]);
  expect(calls.findIndex((c) => c.cmd === "set_ignore_rules")).toBeLessThan(calls.findIndex((c) => c.cmd === "load_connectd"));

  const lastRules = () => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "set_ignore_rules").at(-1).args.rules);
  page.on("dialog", (dialog) => void dialog.accept("Oscar"));
  await page.locator("#chat-input").fill("/ignore");
  await page.locator("#chat-input").press("Enter");
  await page.locator("#btn-ab-control-add").click();
  await expect.poll(lastRules).toEqual([...saved, { mask: "Oscar", network: null }]);
  await page.locator("#btn-abook-ok").click();

  await page.locator('.nick-item[data-nick="Alice"]').click({ button: "right" });
  await page.locator("#context-menu").getByText("Ignore", { exact: true }).hover();
  await page.locator(".reference-flyout").getByText("Ignore", { exact: true }).click();
  await expect.poll(lastRules).toEqual([saved[0], { mask: "alice", network: null }, ...saved.slice(1), { mask: "Oscar", network: null }]);
});

test("WHOIS on query looks up a nick when its query opens, when the option is on", async ({ page }) => {
  await setSavedOptions(page, { queryWhoisOnOpen: true });
  await openTauriUi(page);
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.buffers.carol = { name: "Carol", is_channel: false, topic: "Private conversation with Carol", users: {}, messages: [], unread_count: 0, highlight_count: 0 };
    state.revision++;
    listeners.get("irc-event")({
      event: "irc-event",
      id: 2,
      payload: { type: "Message", payload: { network: "local", target: "Tester", sender: "Carol", text: "hi there", is_notice: false, is_action: false, timestamp: Date.now() } },
    });
  });
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw").map((c) => c.args.raw))).toContain("WHOIS Carol");
});

test("WHOIS on query stays silent when the option is off", async ({ page }) => {
  await setSavedOptions(page, { queryWhoisOnOpen: false });
  await openTauriUi(page);
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.buffers.carol = { name: "Carol", is_channel: false, topic: "Private conversation with Carol", users: {}, messages: [], unread_count: 0, highlight_count: 0 };
    state.revision++;
    listeners.get("irc-event")({
      event: "irc-event",
      id: 3,
      payload: { type: "Message", payload: { network: "local", target: "Tester", sender: "Carol", text: "hi there", is_notice: false, is_action: false, timestamp: Date.now() } },
    });
  });
  // A negative check: give the sync that opens the query time to run (the positive test above shows
  // the same event does send WHOIS when the option is on).
  await page.waitForTimeout(500);
  const raws = await page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw").map((c) => c.args.raw));
  expect(raws.some((raw) => raw.startsWith("WHOIS"))).toBe(false);
});

test("Prefix own messages: our own line carries the nick in front, unless the option is off", async ({ page }) => {
  await openTauriUi(page);
  const input = page.locator("#chat-input");
  await input.fill("with prefix");
  await input.press("Enter");
  await expect(page.locator("#messages-log")).toContainText("with prefix");
  await expect(page.locator(".msg-row", { hasText: "with prefix" }).locator(".msg-sender")).toHaveText("@Tester");
});

test("Prefix own messages off: our own line shows no nick in front", async ({ page }) => {
  await setSavedOptions(page, { prefixOwnMessages: false });
  await openTauriUi(page);
  const input = page.locator("#chat-input");
  await input.fill("no prefix");
  await input.press("Enter");
  const row = page.locator(".msg-row", { hasText: "no prefix" });
  await expect(row).toContainText("no prefix");
  await expect(row.locator(".msg-sender")).toHaveCount(0);
});

test("/part closes the channel window, unless Keep channels open on part is set", async ({ page }) => {
  await openTauriUi(page);
  await page.locator("#chat-input").fill("/part");
  await page.locator("#chat-input").press("Enter");
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "close_buffer").map((c) => c.args.buffer))).toEqual(["#room"]);
});

test("/part keeps the channel window when Keep channels open on part is set", async ({ page }) => {
  await setSavedOptions(page, { channelKeepOpenOnPart: true });
  await openTauriUi(page);
  await page.locator("#chat-input").fill("/part");
  await page.locator("#chat-input").press("Enter");
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw").map((c) => c.args.raw))).toContain("PART #room");
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "close_buffer"))).toEqual([]);
  await expect(page.locator("#topic-title")).toHaveText("#room");
});

test("show whois in active window: the address book still reads the WHOIS answer from there", async ({ page }) => {
  await setSavedOptions(page, { showActiveWhois: true });
  await openTauriUi(page);
  await page.locator("#m-logo").click();
  await page.getByRole("button", { name: "Address Book" }).click();
  await page.locator('.abook-tab-btn[data-tab="whois"]').click();
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.buffers["#room"].messages.push({
      id: state.next_msg_id++,
      sender: "*",
      text: "Carol [carol@example.host] Carol C",
      spans: [],
      is_notice: true,
      is_action: false,
      is_encrypted: false,
      is_highlight: false,
      timestamp: Date.now(),
    });
    state.revision++;
    listeners.get("irc-event")({
      event: "irc-event",
      id: 4,
      payload: { type: "Message", payload: { network: "local", target: "#room", sender: "*", text: "Carol [carol@example.host] Carol C", is_notice: true } },
    });
  });
  await expect(page.locator(".abook-info-val").filter({ hasText: "carol@example.host" })).toBeVisible();
});

test("Options > IRC no longer shows the four switches nothing reads", async ({ page }) => {
  await openTauriUi(page);
  await page.keyboard.press("Alt+KeyO");
  await page.locator('[data-page="irc"]').click();
  for (const key of ["queryMinimize", "querySingleWindow", "queryNotifyNicks", "queryCopyMessages"]) {
    await expect(page.locator(`[data-opt="${key}"]`)).toHaveCount(0);
  }
  // The switches that do something are still there.
  await expect(page.locator('[data-opt="queryWhoisOnOpen"]')).toHaveCount(1);
  await expect(page.locator('[data-opt="channelKeepOpenOnKickQuit"]')).toHaveCount(1);
});

test("a saved options file that still holds the four removed switches loads, and saving drops them", async ({ page }) => {
  await setSavedOptions(page, { queryMinimize: false, querySingleWindow: true, queryNotifyNicks: false, queryCopyMessages: false, prefixShowModes: false });
  await openTauriUi(page);
  await expect(page.locator("#topic-title")).toHaveText("#room");
  // The rest of the saved file still counts.
  await page.keyboard.press("Alt+KeyO");
  await page.locator('[data-page="irc"]').click();
  await expect(page.locator('[data-opt="prefixShowModes"]')).not.toBeChecked();
  await page.locator("#options-ok").click();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("ferric-options")));
  for (const key of ["queryMinimize", "querySingleWindow", "queryNotifyNicks", "queryCopyMessages"]) {
    expect(stored).not.toHaveProperty(key);
  }
  expect(stored.prefixShowModes).toBe(false);
});

test("Server Manager copy button opens a prefilled New server form and saves a duplicate", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 760 });
  await openTauriUi(page);
  await page.locator("#m-logo").click();
  await page.locator("summary", { hasText: "Tools" }).click();
  await page.locator('[data-menu-action="open-server-manager"]').click();
  await expect(page.locator("#server-modal-backdrop")).toBeVisible();
  const noHorizScroll = await page.locator(".server-table-wrap").evaluate((el) => el.scrollWidth <= el.clientWidth);
  expect(noHorizScroll).toBe(true);
  await page.locator('.server-actions [data-action="copy"]').first().click();

  await expect(page.locator("#srv-host")).toHaveValue("znc.example.net");
  await expect(page.locator("#srv-port")).toHaveValue("59000");
  await expect(page.locator("#srv-tls")).toBeChecked();
  await expect(page.locator("#srv-password")).toHaveValue("secret");
  await expect(page.locator("#srv-ident")).toHaveValue("user/net1");
  await expect(page.locator("#srv-network")).toHaveValue("ZNC-Net1");

  await page.locator("#srv-ident").fill("user/net2");
  await page.locator("#srv-network").fill("ZNC-Net2");
  await page.locator('#server-form button[type="submit"]').click();

  await expect(page.locator(".server-table tbody tr")).toHaveCount(2);
  await expect(page.locator(".server-table tbody")).toContainText("ZNC-Net1");
  await expect(page.locator(".server-table tbody")).toContainText("ZNC-Net2");
});

test("Server Manager keeps distinct network names when copying or editing ZNC servers sharing host, port, and ident", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 760 });
  await openTauriUi(page);
  await page.locator("#m-logo").click();
  await page.locator("summary", { hasText: "Tools" }).click();
  await page.locator('[data-menu-action="open-server-manager"]').click();
  await expect(page.locator("#server-modal-backdrop")).toBeVisible();

  await page.locator('.server-actions [data-action="copy"]').first().click();
  await page.locator("#srv-password").fill("secret2");
  await page.locator("#srv-network").fill("sitenamen-ircd");
  await page.locator('#server-form button[type="submit"]').click();

  const rows = page.locator(".server-table tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator(".server-network")).toHaveText("ZNC-Net1");
  await expect(rows.nth(1).locator(".server-network")).toHaveText("sitenamen-ircd");

  await rows.nth(1).locator('[data-action="edit"]').click();
  await expect(page.locator("#srv-network")).toHaveValue("sitenamen-ircd");
  await page.locator("#srv-network").fill("renamed-ircd");
  await page.locator('#server-form button[type="submit"]').click();

  await expect(rows.nth(0).locator(".server-network")).toHaveText("ZNC-Net1");
  await expect(rows.nth(1).locator(".server-network")).toHaveText("renamed-ircd");

  // Consecutive move, toggle, and edit without manually reloading must not trigger a stale revision error.
  await rows.nth(1).locator('[data-move="-1"]').click();
  await expect(rows.nth(0).locator(".server-network")).toHaveText("renamed-ircd");
  await rows.nth(0).locator('[data-start]').uncheck();
  await rows.nth(0).locator('[data-action="edit"]').click();
  await page.locator("#srv-network").fill("after-move");
  await page.locator('#server-form button[type="submit"]').click();
  await expect(page.locator('.server-error')).toHaveCount(0);
  await expect(rows.nth(0).locator(".server-network")).toHaveText("after-move");
});

test("Disabling the active server switches to an enabled one instead of getting stuck in All networks", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ferric-server-list", "on"));
  await openTauriUi(page);
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.backup = {
      id: "backup",
      server: "irc.backup.example:6697",
      nick: "Tester",
      connected: true,
      enabled: true,
      order: 1,
      active_buffer: "#backup",
      buffers: {
        "#backup": { name: "#backup", is_channel: true, topic: "Backup", users: {}, messages: [], unread_count: 0, highlight_count: 0 },
      },
    };
    state.revision += 1;
    listeners.get("irc-event")?.({ payload: { type: "StateChanged" } });
  });
  await expect(page.locator("#sidebar")).toHaveClass(/m-single/);

  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.enabled = false;
    state.revision += 1;
    listeners.get("irc-event")?.({ payload: { type: "StateChanged" } });
  });
  await expect(page.locator("#sidebar")).toHaveClass(/m-single/);
  await expect(page.locator('.network-header.is-current')).toHaveAttribute("data-net", "backup");

  await page.locator('#m-rail [data-rail="all"]').click();
  await expect(page.locator("#sidebar")).not.toHaveClass(/m-single/);
  await expect(page.locator('#m-rail [data-rail="all"]')).toHaveAttribute("aria-pressed", "true");

  await page.locator('#m-rail [data-rail="all"]').click();
  await expect(page.locator("#sidebar")).toHaveClass(/m-single/);
  await expect(page.locator('#m-rail [data-rail="all"]')).toHaveAttribute("aria-pressed", "false");
});

test("scrolled-up chat keeps visible rows locked without subpixel shift on incoming messages", async ({ page }) => {
  await openTauriUi(page, { history: 150 });
  await page.addStyleTag({ content: ".messages-log { font-size: 13px; }" });
  const before = await page.evaluate(async () => {
    const log = document.getElementById("messages-log");
    log.scrollTop = Math.max(0, log.scrollTop - 160);
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const logTop = log.getBoundingClientRect().top;
    const first = [...log.querySelectorAll(".msg-row")].find((r) => r.getBoundingClientRect().bottom > logTop);
    return { id: first?.dataset.msgId, top: first?.getBoundingClientRect().top ?? 0, scrollTop: log.scrollTop };
  });

  for (let i = 1; i <= 3; i++) {
    await page.evaluate((k) => {
      const s = window.__testTauri.state;
      s.revision++;
      s.networks.local.buffers["#room"].messages.push({
        id: 2000 + k,
        sender: "Alice",
        text: `incoming line ${k}`,
        spans: [],
        is_notice: false,
        is_action: false,
        is_encrypted: false,
        is_highlight: false,
        timestamp: 1700001000000 + k * 1000,
        from_log: false,
      });
      const cb = window.__testTauri.listeners.get("irc-event");
      if (cb) cb({ payload: { type: "StateChanged" } });
    }, i);
    await page.waitForTimeout(80);
  }

  const after = await page.evaluate((id) => {
    const log = document.getElementById("messages-log");
    const row = log.querySelector(`.msg-row[data-msg-id="${id}"]`);
    return { top: row?.getBoundingClientRect().top ?? -1, scrollTop: log.scrollTop };
  }, before.id);

  expect(after.scrollTop).toBe(before.scrollTop);
  expect(Math.abs(after.top - before.top)).toBeLessThan(0.01);
});

test("Address Book color rules and highlight picker include clickable 16 IRC color swatches", async ({ page }) => {
  await openTauriUi(page);
  await page.locator("#m-logo").click();
  await page.locator("#btn-open-abook").click();
  await expect(page.locator("#abook-modal-backdrop")).toBeVisible();
  await page.locator('.abook-tab-btn[data-tab="colors"]').click();
  await page.locator("#btn-ab-colors-add").click();
  await expect(page.locator("#sub-rule-color")).toBeVisible();
  await page.locator('.abook-swatch[data-swatch-target="sub-rule-color"][aria-label="04"]').click();
  await expect(page.locator("#sub-rule-color")).toHaveValue("#ff0000");
  await expect(page.locator("#sub-rule-color-preview")).toHaveCSS("color", "rgb(255, 0, 0)");
});

test("/whois with a nick sends WHOIS without opening Address Book, and JOIN shows address", async ({ page }) => {
  await openTauriUi(page);
  const input = page.locator("#chat-input");
  await input.fill("/whois Carol");
  await input.press("Enter");
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw").map((c) => c.args.raw))).toContain("WHOIS Carol");
  await expect(page.locator("#abook-modal-backdrop")).toHaveCount(0);

  await page.evaluate(() => {
    const s = window.__testTauri.state;
    s.revision++;
    s.networks.local.buffers["#room"].messages.push({
      id: 3001,
      sender: "*",
      text: "CP (cp@vhost.example) has joined #room",
      spans: [],
      event: { kind: "join", args: { nick: "CP", channel: "#room", address: "cp@vhost.example" } },
      is_notice: true,
      is_action: false,
      is_encrypted: false,
      is_highlight: false,
      timestamp: 1700002000000,
      from_log: false,
    });
    s.networks.local.buffers["#room"].messages.push({
      id: 3002,
      sender: "*",
      text: "CP (cp@vhost.example) has left #room (bye)",
      spans: [],
      event: { kind: "part", args: { nick: "CP", channel: "#room", address: "cp@vhost.example", reason: "bye" } },
      is_notice: true,
      is_action: false,
      is_encrypted: false,
      is_highlight: false,
      timestamp: 1700002001000,
      from_log: false,
    });
    s.networks.local.buffers["#room"].messages.push({
      id: 3003,
      sender: "*",
      text: "CP (cp@vhost.example) has quit (Client exited)",
      spans: [],
      event: { kind: "quit", args: { nick: "CP", address: "cp@vhost.example", reason: "Client exited" } },
      is_notice: true,
      is_action: false,
      is_encrypted: false,
      is_highlight: false,
      timestamp: 1700002002000,
      from_log: false,
    });
    const cb = window.__testTauri.listeners.get("irc-event");
    s.revision += 1;
    if (cb) cb({ payload: { type: "StateChanged" } });
  });
  await expect(page.locator("#messages-log")).toContainText("CP (cp@vhost.example) has joined #room");
  await expect(page.locator("#messages-log")).toContainText("CP (cp@vhost.example) has left #room (bye)");
  await expect(page.locator("#messages-log")).toContainText("CP (cp@vhost.example) has quit (Client exited)");
});

test("Tools > ZNC Control Center sends *status and *controlpanel commands over IRC", async ({ page }) => {
  await openTauriUi(page);
  await page.locator("#m-logo").click();
  await page.locator("summary", { hasText: "Tools" }).click();
  await page.locator('[data-menu-action="open-znc-control"]').click();
  await expect(page.locator("#znc-modal-backdrop")).toBeVisible();

  await page.locator('[data-znc-chan-cmd="Attach"]').click();
  await page.locator('[data-znc-tab="modules"]').click();
  await page.locator('[data-znc-mod="status"][data-znc-cmd="ListMods"]').click();
  await page.locator('[data-znc-tab="controlpanel"]').click();
  await page.locator('[data-znc-mod="controlpanel"][data-znc-cmd="ListUsers"]').click();

  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw").map((c) => c.args.raw))).toEqual(
    expect.arrayContaining([
      "PRIVMSG *status :ListMods",
      "PRIVMSG *status :Attach #room",
      "PRIVMSG *controlpanel :ListUsers",
    ])
  );
});

test("IRCv3 features: emoji picker, typing indicator, bot badge, reply, reactions, and /history", async ({ page }) => {
  await openTauriUi(page);

  await page.evaluate(() => {
    const s = window.__testTauri.state;
    const net = s.networks.local;
    net.caps = ["message-tags", "chathistory", "echo-message"];
    const buf = net.buffers["#room"];
    buf.typing = { Alice: Date.now() + 5000 };
    buf.messages.push(
      {
        id: 4001,
        sender: "BotUser",
        text: "First line",
        spans: [],
        is_notice: false,
        is_action: false,
        is_encrypted: false,
        is_highlight: false,
        timestamp: 1700003000000,
        from_log: false,
        msgid: "m-0",
        is_bot: true,
      },
      {
        id: 4002,
        sender: "Alice",
        text: "Second line",
        spans: [],
        is_notice: false,
        is_action: false,
        is_encrypted: false,
        is_highlight: false,
        timestamp: 1700003001000,
        from_log: false,
        msgid: "m-1",
        reply_to: "m-0",
        reactions: { "👍": ["Alice"] },
      }
    );
    const cb = window.__testTauri.listeners.get("irc-event");
    s.revision += 1;
    if (cb) cb({ payload: { type: "StateChanged" } });
  });

  await expect(page.locator("#typing-indicator")).toContainText("Alice is typing");
  await expect(page.locator('.msg-row[data-msgid="m-0"] .msg-bot-badge')).toHaveText("BOT");
  await expect(page.locator('.msg-row[data-msgid="m-1"] .msg-reply-quote')).toContainText("BotUser");
  await expect(page.locator('.msg-row[data-msgid="m-1"] .msg-reaction-pill')).toContainText("👍 1");

  // Click reaction pill -> sends @+react=👍;+draft/reply=m-1 TAGMSG #room
  await page.locator('.msg-row[data-msgid="m-1"] .msg-reaction-pill').click();

  expect(await page.evaluate(() => window.__testTauri.calls.find(c => c.cmd === "send_reaction")?.args))
    .toEqual({ network: "local", target: "#room", msgid: "m-1", emoji: "👍" });

  // Emoji picker inserts into #chat-input and triggers +typing=active
  await page.locator("#emoji-picker-btn").click();
  await expect(page.locator(".emoji-popover")).toBeVisible();
  await page.locator(".emoji-search").fill("fire");
  await page.locator('.emoji-item[title="fire"]').click();
  await expect(page.locator("#chat-input")).toHaveValue("🔥");

  // Replies use the same Rust encryption path as multiline chat.
  await page.locator('.msg-row[data-msgid="m-1"] .msg-content').click({ button: "right" });
  await page.locator("#context-menu .context-menu-item", { hasText: "Reply" }).click();
  await expect(page.locator("#reply-banner")).toBeVisible();
  await page.locator("#chat-input").fill("reply text");
  await page.locator("#chat-input").press("Enter");

  const replyCalls = await page.evaluate(() => window.__testTauri.calls.filter(c => c.cmd === "send_chat_lines"));
  expect(replyCalls.map(c => c.args)).toEqual([
    { network: "local", target: "#room", lines: ["reply text"], replyTo: "m-1", multiline: null },
  ]);
  expect(await page.evaluate(() => window.__testTauri.calls.some(c => c.args.raw?.includes("reply text")))).toBe(false);

  // /history 25 -> CHATHISTORY LATEST #room * 25
  await page.locator("#chat-input").fill("/history 25");
  await page.locator("#chat-input").press("Enter");

  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw").map((c) => c.args.raw))).toEqual(
    expect.arrayContaining([
      "@+typing=active TAGMSG #room",

      "CHATHISTORY LATEST #room * 25",
    ])
  );
});

test("UnrealIRCd 6 extras: Monitor list, /setname, multiline batch, and Tools > UnrealIRCd Admin", async ({ page }) => {
  await openTauriUi(page);

  await page.evaluate(() => {
    const s = window.__testTauri.state;
    s.networks.local.caps = ["message-tags", "multiline", "extended-monitor", "standard-replies"];
    s.networks.local.monitor_online = ["Friend1"];
    s.revision += 1;
    const cb = window.__testTauri.listeners.get("irc-event");
    if (cb) cb({ payload: { type: "StateChanged" } });
  });

  await expect(page.locator("#monitor-section")).toBeVisible();
  await expect(page.locator("#monitor-users")).toContainText("Friend1");

  await page.locator("#chat-input").fill("/monitor +Bob");
  await page.locator("#chat-input").press("Enter");
  await page.locator("#chat-input").fill("/setname Cool Name");
  await page.locator("#chat-input").press("Enter");

  // Multiline via Shift+Enter
  await page.locator("#chat-input").fill("line one");
  await page.locator("#chat-input").press("Shift+Enter");
  await page.locator("#chat-input").type("line two");
  await page.locator("#chat-input").press("Enter");

  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw").map((c) => c.args.raw))).toEqual(
    expect.arrayContaining([
      "MONITOR + Bob",
      "SETNAME :Cool Name",
    ])
  );
  const calls = await page.evaluate(() => window.__testTauri.calls);
  expect(calls.filter(c => c.cmd === "send_chat_lines").map(c => c.args)).toEqual([
    { network: "local", target: "#room", lines: ["line one", "line two"], replyTo: null, multiline: "multiline" },
  ]);
  expect(calls.some(c => c.args.raw?.includes("PRIVMSG"))).toBe(false);

  // Open Tools > UnrealIRCd Admin
  await page.locator("#m-logo").click();
  await page.locator("summary", { hasText: "Tools" }).click();
  await page.locator('[data-menu-action="open-unreal-admin"]').click();
  await expect(page.locator("#unreal-modal-backdrop")).toBeVisible();
});

test("Modern avatars work locally without metadata and keep ranks", async ({ page }) => {
  await openTauriUi(page);
  const own = page.locator('.nick-item[data-nick="Tester"]');
  await expect(own.locator(".nick-prefix")).toHaveText("@");
  // The address book colors the rank (@ red by default). A nick without a mode uses that rule (white).
  await expect(own).toHaveCSS("color", "rgb(255, 0, 0)");
  await expect(page.locator('.nick-item[data-nick="Alice"]')).toHaveCSS("color", "rgb(255, 255, 255)");
  await page.locator("#m-logo").click();
  await page.locator("summary", { hasText: "Tools" }).click();
  await page.locator('[data-menu-action="avatar"]').click();
  const dialog = page.locator(".avatar-dialog");
  await expect(dialog.locator("p")).toContainText("Local only");
  await expect(dialog.locator("label")).toBeHidden();
  const icons = dialog.locator(".av-grid img");
  await expect(icons).toHaveCount(100);
  expect(await icons.evaluateAll(async imgs => {
    await Promise.all(imgs.map(img => img.decode()));
    return new Set(imgs.filter(i => i.naturalWidth === 12 && i.src.length <= 350).map(i => i.src)).size;
  })).toBe(100);
  const chosen = await icons.nth(34).getAttribute("src");
  await icons.nth(34).click();
  await dialog.locator('[type="submit"]').click();
  await expect(own.locator("img")).toHaveAttribute("src", chosen);
  await page.reload();
  await expect(own.locator("img")).toHaveAttribute("src", chosen);
  const alice = page.locator('.nick-item[data-nick="Alice"] img');
  await alice.click();
  await icons.nth(34).click();
  await dialog.locator('[type="submit"]').click();
  await expect(alice).toHaveAttribute("src", chosen);
  expect(await page.evaluate(() => window.__testTauri.calls.some(c => c.args.raw?.includes("METADATA")))).toBe(false);
  for (const style of ["classic", "fluent"]) {
    await page.evaluate(s => localStorage.setItem("ferric-ui-style", s), style);
    await page.reload();
    await expect(own.locator(".nick-prefix")).toHaveText("@");
    await expect(page.locator(".f-avatar")).toHaveCount(0);
  }
});

test("IRCv3 avatar sharing is opt-in and external images never load automatically", async ({ page }) => {
  await openTauriUi(page);
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.caps = ["batch", "draft/metadata-2"];
    state.revision++;
    listeners.get("irc-event")({payload:{type:"Capabilities",payload:{network:"local", caps:state.networks.local.caps}}});
  });
  const own = page.locator('.nick-item[data-nick="Tester"] img');
  const dialog = page.locator(".avatar-dialog");
  await expect(async () => {
    await own.click();
    if (!(await dialog.locator("label").isVisible())) await page.keyboard.press("Escape");
    await expect(dialog.locator("label")).toBeVisible({timeout:300});
  }).toPass({timeout:6000});
  const icon = dialog.locator(".av-grid img").nth(11);
  const url = await icon.getAttribute("src");
  await icon.click();
  await expect(dialog.locator('[type="checkbox"]')).not.toBeChecked();
  await dialog.locator('[type="checkbox"]').check();
  await dialog.locator('[type="submit"]').click();
  const sent = () => page.evaluate(() => window.__testTauri.calls.filter(c=>c.args.raw?.startsWith("METADATA")).map(c=>c.args.raw));
  await expect.poll(sent).toEqual(["METADATA * SET avatar :" + url]);
  const incoming = value => page.evaluate(v => window.__testTauri.listeners.get("irc-event")({payload:{
    type:"Avatar",payload:{network:"local",nick:"Alice",value:v}
  }}), value);
  const alice = page.locator('.nick-item[data-nick="Alice"] img');
  await incoming(url);
  await expect(alice).toHaveAttribute("src",url);
  await incoming("https://example.invalid/avatar.png");
  await expect(alice).not.toHaveAttribute("src",url);
  await expect(alice).toHaveAttribute("src",/^data:image\/svg\+xml/);
  expect(await page.evaluate(() => window.__testTauri.calls.some(c => c.cmd === "fetch_avatar"))).toBe(false);
  await own.click();
  await dialog.locator("[data-auto]").click();
  await dialog.locator('[type="submit"]').click();
  await expect.poll(sent).toEqual(["METADATA * SET avatar :" + url, "METADATA * SET avatar"]);
});

test("Discord monograms, local crop upload, and nicklist/chat avatar toggles work", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ferric-compact", "off")); // normal view
  await openTauriUi(page);
  const testerAvatar = page.locator('.nick-item[data-nick="Tester"] img.f-avatar');
  await expect(testerAvatar).toHaveAttribute("src", /^data:image\/svg\+xml.*TE/);

  await testerAvatar.click();
  const dialog = page.locator(".avatar-dialog");
  const fileChooserPromise = page.waitForEvent("filechooser");
  await dialog.locator("[data-upload]").click();
  const fileChooser = await fileChooserPromise;
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    "base64",
  );
  await fileChooser.setFiles({ name: "avatar.png", mimeType: "image/png", buffer: png });
  await expect(page.locator("#image-crop-backdrop")).toBeVisible();
  await page.locator("#crop-apply").click();
  await expect(dialog.locator(".av-head img")).toHaveAttribute("src", /^data:image\/webp/);
  await dialog.locator('[type="submit"]').click();
  await expect(testerAvatar).toHaveAttribute("src", /^data:image\/webp/);
  expect(await page.evaluate(() => window.__testTauri.calls.some(c => c.args.raw?.includes("METADATA")))).toBe(false);

  await expect(page.locator("#messages-log .msg-row .f-avatar")).toHaveCount(0);
  await page.getByRole("button", { name: "Options", exact: true }).click();
  await page.locator('.os-nav [data-page="display"]').click();
  await page.locator("#options-show-nicklist-avatars").uncheck();
  await page.locator("#options-show-chat-avatars").check();
  await page.locator("#options-ok").click();

  await expect(page.locator("#nicklist .f-avatar")).toHaveCount(0);
  await page.locator("#chat-input").fill("hello avatars");
  await page.locator("#chat-input").press("Enter");
  await expect(page.locator("#messages-log .msg-row .f-avatar").first()).toHaveAttribute("src", /^data:image\/webp/);
});

test("avatar bursts wait for visibility and preserve chat and nick selection", async ({page}) => {
  await page.addInitScript(() => localStorage.setItem("ferric-compact", "off")); // normal view
  await page.addInitScript(() => localStorage.setItem("ferric-chat-avatars", "on"));
  await openTauriUi(page, {history: 2000});
  const alice = page.locator('.nick-item[data-nick="Alice"]');
  await alice.locator(".nick-name").click();
  const last = page.locator("#messages-log .msg-row").last();
  await expect(last.locator(".f-avatar")).toBeVisible();
  const initial = await alice.locator("img").getAttribute("src");
  await page.locator("#m-me").click();
  const url = await page.locator(".av-grid img").nth(11).getAttribute("src");
  await page.keyboard.press("Escape");
  await page.evaluate(async value => {
    const {listeners, state} = window.__testTauri;
    state.networks.local.caps = ["draft/metadata"];
    window.previousNodes = [document.querySelector('.nick-item[data-nick="Alice"]'),
      [...document.querySelectorAll("#messages-log .msg-row")].at(-1)];
    Object.defineProperty(document, "hidden", {value:true, configurable:true});
    for (let i=0; i<21; ++i) listeners.get("irc-event")({payload:{
      type:"Avatar", payload:{network:"local", nick:"Alice", value:i%2 ? "" : value}
    }});
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, url);
  await expect(alice.locator("img")).toHaveAttribute("src", initial);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(alice.locator("img")).toHaveAttribute("src", url);
  await expect(last.locator("img.f-avatar")).toHaveAttribute("src", url);
  await expect(alice).toHaveClass(/is-selected/);
  expect(await page.evaluate(() => window.previousNodes.every(el => el.isConnected))).toBe(true);
});

for (const style of ["classic", "fluent", "modern-fluent"]) {
  for (const theme of ["dark", "light"]) {
    test.describe(`chat scrolling ${style} ${theme}`, () => {
      test.beforeEach(async ({ page }) => {
        await page.addInitScript(({ style, theme }) => {
          localStorage.setItem("ferric-ui-style", style);
          localStorage.setItem("ferric-theme", theme);
        }, { style, theme });
      });

      test("reduced motion applies spacer heights in the same frame on channel switches", async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.setViewportSize({ width: 1920, height: 1129 });
        await page.addInitScript(() => localStorage.setItem("ferric-fonts", JSON.stringify({
          default: { family: "Segoe UI", size: 10, style: "Italic" },
        })));
        await openTauriUi(page, { history: 220, second: true });
        const log = page.locator("#messages-log");
        await expect.poll(() => log.evaluate(el => el.scrollHeight)).toBeGreaterThan(4000);
        await page.locator('#nav-section [data-buf="#other"]').first().click();
        await expect(log.locator(".msg-row")).toHaveCount(0);
        const result = await page.evaluate(async () => {
          const el = document.getElementById("messages-log");
          document.querySelector('#nav-section [data-buf="#room"]').dispatchEvent(
            new MouseEvent("mousedown", { bubbles: true, button: 0 })
          );
          const spacer = el.firstElementChild;
          const wanted = parseFloat(spacer.style.height);
          const actual = spacer.offsetHeight;
          let maxGap = 0;
          const start = performance.now();
          do {
            await new Promise(resolve => requestAnimationFrame(resolve));
            maxGap = Math.max(maxGap, Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop));
          } while (performance.now() - start < 1000);
          return { wanted, actual, maxGap };
        });
        expect(result.wanted).toBeGreaterThan(0);
        expect(result.actual).toBe(result.wanted);
        expect(result.maxGap).toBeLessThan(2);
      });

      test("log stays pinned when changing density and chat font", async ({ page }) => {
        await openTauriUi(page, { history: 350 });
        const log = page.locator("#messages-log");
        await expect.poll(() => log.evaluate(el => el.scrollHeight)).toBeGreaterThan(6000);
        const gap = () => log.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
        for (const action of ["set-compact", "set-normal"]) {
          await page.locator(`[data-menu-action="${action}"]`).evaluate(el => el.click());
          await expect.poll(gap).toBeLessThan(2);
        }
        await page.locator('[data-menu-action="open-font"]').evaluate(el => el.click());
        await page.locator("#font-area").selectOption("chat");
        await page.locator("#font-use-default").uncheck();
        await page.locator("#font-size").selectOption("18");
        await page.locator("#font-ok").click();
        await expect(log).toHaveCSS("font-size", "24px");
        await expect.poll(gap).toBeLessThan(2);
      });

      for (const wrapped of [false, true]) {
        test("log stays pinned across repeated switches with " + (wrapped ? "wrapped" : "short") + " lines", async ({ page }) => {
          await page.setViewportSize({ width: 1000, height: 700 });
          await openTauriUi(page, { history: 2000, second: true, wrapped });
          const log = page.locator("#messages-log");
          await expect.poll(() => log.evaluate(el => el.scrollHeight)).toBeGreaterThan(30000);
          if (wrapped) await expect(log).toContainText("long words 1999");
          for (let i = 0; i < 4; i++) {
            await page.locator('#nav-section [data-buf="#other"]').first().click();
            await page.locator('#nav-section [data-buf="#room"]').first().click();
            const drift = await log.evaluate(async el => {
              let max = 0;
              for (let frame = 0; frame < 8; frame++) {
                await new Promise(resolve => requestAnimationFrame(resolve));
                max = Math.max(max, Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop));
              }
              return max;
            });
            expect(drift).toBeLessThan(2);
            await expect(log.locator(".msg-row").last()).toHaveAttribute("data-msg-id", "2999");
          }
        });
      }

      test("log keeps its position when history and live updates overlap", async ({page}) => {
        await page.setViewportSize({width:1918, height:1160});
        await openTauriUi(page, {history:350, second:true});
        const log = page.locator("#messages-log");
        await expect.poll(() => log.evaluate(el => el.scrollHeight)).toBeGreaterThan(6000);
        const height = await log.evaluate(el => el.scrollHeight);
        await page.evaluate(() => {
          const {state, store, listeners} = window.__testTauri;
          const room = state.networks.local.buffers["#room"];
          room.messages_mode = "append";
          const last = store.history.at(-1);
          room.messages = [...store.history.slice(-100), {...last, id: last.id+1, timestamp:last.timestamp+1000, text:"fresh line"}];
          state.revision++;
          listeners.get("irc-event")({payload:{type:"StateChanged"}});
        });
        await expect(log).toContainText("fresh line");
        await page.locator('#nav-section [data-buf="#other"]').first().click();
        await page.locator('#nav-section [data-buf="#room"]').first().click();
        await expect(log).toContainText("fresh line");
        const result = await log.evaluate(async el => {
          const bottom = el.scrollHeight - el.clientHeight;
          const gap = bottom - el.scrollTop;
          el.scrollTop -= 690;
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          return {gap, moved: bottom - el.scrollTop, growth: el.scrollHeight, row: el.querySelector(".msg-row").offsetHeight};
        });
        expect(result.gap).toBeLessThan(2);
        expect(Math.abs(result.moved - 690)).toBeLessThanOrEqual(1);
        expect(Math.abs(result.growth - height - result.row)).toBeLessThanOrEqual(1);
      });

      test("log reconciles server timestamps that reorder the visible tail", async ({page}) => {
        await openTauriUi(page, {history:350, second:true});
        await page.locator('#nav-section [data-buf="#other"]').first().click();
        await page.evaluate(() => {
          const {state, store, listeners} = window.__testTauri;
          const tail = store.history.slice(-200);
          state.networks.local.buffers["#room"].messages = [...tail.slice(0,-24), ...tail.slice(-12), ...tail.slice(-24,-12)];
          state.networks.local.buffers["#room"].unread_count = 1;
          state.revision++;
          listeners.get("irc-event")({payload:{type:"StateChanged"}});
        });
        const room = page.locator('#nav-section [data-buf="#room"]').first();
        await expect(room.locator(".badge")).toHaveText("1");
        await room.click();
        const log = page.locator("#messages-log");
        await expect.poll(() => log.evaluate(el => el.scrollHeight)).toBeGreaterThan(6000);
        const ids = await log.locator(".msg-row").evaluateAll(rows => rows.map(r => Number(r.dataset.msgId)));
        expect(ids.slice(-24)).toEqual(Array.from({length:24}, (_,i) => 1326+i));
        expect(new Set(ids).size).toBe(ids.length);
      });

      test("log keeps the same chat pixels across the first scrollbar and channel switches", async ({ page }) => {
        await page.setViewportSize({ width: 1918, height: 1160 });
        await openTauriUi(page, { history: 1, second: true });
        await expect(page.locator("html")).toHaveAttribute("data-style", style);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        const log = page.locator("#messages-log");
        await expect(log.locator(".msg-row")).toHaveCount(1);
        const { fits, width } = await log.evaluate(el => {
          const css = getComputedStyle(el);
          const space = el.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
          return { fits: Math.floor(space / el.querySelector(".msg-row").getBoundingClientRect().height), width: el.clientWidth };
        });
        for (const count of [fits, fits + 1, fits * 3]) {
          await page.evaluate(n => {
            const { state, store, listeners } = window.__testTauri;
            const room = state.networks.local.buffers["#room"];
            room.messages_mode = "append";
            room.messages = [];
            for (let i = store.history.length; i < n; i++) {
              const line = { ...store.history[0], id: 1000 + i, timestamp: 1700000000000 + i * 1000, text: "line " + i + " end" };
              store.history.push(line);
              room.messages.push(line);
            }
            state.revision++;
            listeners.get("irc-event")({ payload: { type: "StateChanged" } });
          }, count);
          await expect(log).toContainText("line " + (count - 1) + " end");
          const geometry = await log.evaluate(el => [el.clientWidth, el.scrollHeight > el.clientHeight, el.scrollHeight - el.clientHeight - el.scrollTop]);
          expect(geometry).toEqual([width, count > fits, 0]);
          const before = await log.screenshot();
          await page.locator('#nav-section [data-buf="#other"]').first().click();
          await expect(log.locator(".msg-row")).toHaveCount(0);
          await page.locator('#nav-section [data-buf="#room"]').first().click();
          await expect(log).toContainText("line " + (count - 1) + " end");
          expect((await log.screenshot()).equals(before)).toBe(true);
        }
      });
    });
  }
}

test("typing opt-out suppresses active and done tags for text and emoji", async ({ page }) => {
  await setSavedOptions(page, { sendTypingNotifications: false });
  await openTauriUi(page);
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.caps = ["message-tags"];
    state.networks.local.buffers["#room"].typing = { Alice: Date.now() + 5000 };
    state.revision++;
    listeners.get("irc-event")({ payload: { type: "StateChanged" } });
  });
  await expect(page.locator("#typing-indicator")).toContainText("Alice");
  await page.locator("#chat-input").fill("draft");
  await page.locator("#emoji-picker-btn").click();
  await page.locator(".emoji-search").fill("fire");
  await page.locator('.emoji-item[title="fire"]').click();
  await page.locator("#chat-input").fill("");
  expect(await page.evaluate(() => window.__testTauri.calls.some(c => c.args.raw?.includes("+typing=")))).toBe(false);
});

test("rejected multiline submission keeps the complete draft for retry", async ({ page }) => {
  await openTauriUi(page);
  await page.evaluate(() => { window.__testTauri.store.failChat = true; });
  const input = page.locator("#chat-input");
  await input.fill("line A\nline B");
  await input.press("Enter");
  await expect(page.locator("#messages-log")).toContainText("Message not sent");
  await expect(input).toHaveValue("line A\nline B");
  await expect(input).toBeEditable();
  await page.evaluate(() => { window.__testTauri.store.failChat = false; });
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await input.press("ArrowUp");
  await expect(input).toHaveValue("line A\nline B");
});

test("a command without a connection shows the error and the lines after it still run", async ({ page }) => {
  await openTauriUi(page);
  await page.evaluate(() => { window.__testTauri.store.failRaw = true; });
  const input = page.locator("#chat-input");
  await input.fill("/join #one\n/whois Alice\nstill sent");
  await input.press("Enter");
  const log = page.locator("#messages-log");
  await expect(log).toContainText("still sent");
  await expect(log.getByText("Network 'local' is not connected")).toHaveCount(2);
  await expect(input).toHaveValue("");
  await input.press("ArrowUp");
  await input.press("ArrowUp");
  await input.press("ArrowUp");
  await expect(input).toHaveValue("/join #one");
});

test("the toolbar shows the error of a command without a connection", async ({ page }) => {
  await openTauriUi(page);
  await page.evaluate(() => { window.__testTauri.store.failRaw = true; });
  await page.locator("#btn-list").evaluate((button) => button.click());
  await expect(page.locator("#messages-log").getByText("Network 'local' is not connected")).toHaveCount(1);
});

test("reaction edits update an interior row without appending or losing history", async ({ page }) => {
  await openTauriUi(page, { history: 400 });
  const log = page.locator("#messages-log");
  await expect.poll(() => log.evaluate(el => el.scrollHeight)).toBeGreaterThan(7000);
  await page.evaluate(() => {
    const { state, store, listeners } = window.__testTauri;
    const buf = state.networks.local.buffers["#room"];
    buf.messages_mode = "same";
    buf.messages = [];
    buf.message_updates = [{ ...store.history.at(-4), msgid: "mid", reactions: { "👍": ["Alice"] } }];
    state.revision++;
    listeners.get("irc-event")({ payload: { type: "StateChanged" } });
  });
  await expect(log.locator('[data-msgid="mid"].msg-row .msg-reaction-pill')).toHaveText("👍 1");
  await expect(log.locator('[data-msg-id="1396"]')).toHaveCount(1);
  await expect(log).toContainText("history line 399");
  expect(await log.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(2);
});

test("channel switches reuse the FiSH mode without fetching key material", async ({ page }) => {
  await openTauriUi(page, { second: true });
  for (const name of ["other", "room", "other", "room"]) {
    await page.locator("#nav-section .channel-item", { hasText: name }).first().click();
    await expect(page.locator("#btn-topic-fish")).toContainText("CBC");
  }
  const commands = await page.evaluate(() => window.__testTauri.calls.map(c => c.cmd));
  expect(commands.filter(c => c === "get_buffer_fish_mode")).toHaveLength(2);
  expect(commands).not.toContain("get_buffer_fish_key");
});

test("running DH1080 key exchange from the query context menu returns focus to the chat input", async ({ page }) => {
  await openTauriUi(page);
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.buffers.alice = { name: "Alice", is_channel: false, topic: "Private", users: {}, messages: [], unread_count: 0, highlight_count: 0 };
    state.revision++;
    listeners.get("irc-event")({ event: "irc-event", id: 20, payload: { type: "Topic", payload: { network: "local", channel: "#room", topic: "Loopback room" } } });
  });
  await page.locator('.channel-item[data-buf="Alice"]').click();
  await expect(page.locator("#topic-title")).toHaveText("Alice");
  await page.locator("#messages-log").click({ button: "right" });
  await page.locator("#context-menu .context-menu-item", { hasText: "FiSH" }).hover();
  await page.locator(".reference-flyout .context-menu-item", { hasText: "DH1080 keyXchange" }).click();
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.some((c) => c.cmd === "start_dh1080" && c.args.nick === "Alice"))).toBe(true);
  await expect(page.locator("#chat-input")).toBeFocused();
});

test("/keyx follows the CBC switch of the nick", async ({ page }) => {
  await setSavedOptions(page, { fishDh1080Cbc: { "local/alice": false } });
  await openTauriUi(page);
  const input = page.locator("#chat-input");
  for (const nick of ["Alice", "Bob"]) {
    await input.fill(`/keyx ${nick}`);
    await input.press("Enter");
  }
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "start_dh1080").map((c) => [c.args.nick, c.args.cbc])))
    .toEqual([["Alice", false], ["Bob", true]]);
});

test("with 'switch to new query window' on, multiple new queries while unfocused stay unread and blink", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ferric-ui-style", "modern-fluent"));
  await setSavedOptions(page, { queryFocusOnOpen: true });
  await openTauriUi(page);
  const before = await page.locator("#topic-title").textContent();
  await page.evaluate(() => {
    document.hasFocus = () => false;
    const { state, listeners } = window.__testTauri;
    const emit = listeners.get("irc-event");
    state.networks.local.buffers.alice = { name: "Alice", is_channel: false, topic: "Private", users: {}, messages: [], unread_count: 1, highlight_count: 0 };
    state.networks.local.buffers.bob = { name: "Bob", is_channel: false, topic: "Private", users: {}, messages: [], unread_count: 1, highlight_count: 0 };
    state.revision++;
    emit({ event: "irc-event", id: 10, payload: { type: "Message", payload: { network: "local", target: "Tester", sender: "Alice", text: "hi", is_notice: false } } });
    emit({ event: "irc-event", id: 11, payload: { type: "Message", payload: { network: "local", target: "Tester", sender: "Bob", text: "yo", is_notice: false } } });
  });
  await expect(page.locator("#topic-title")).toHaveText(before);
  await expect(page.locator(".m-nav .m-query")).toHaveCount(2);
  await expect(page.locator('.channel-item[data-buf="Alice"]')).toHaveClass(/is-attention/);
  await expect(page.locator('.channel-item[data-buf="Bob"]')).toHaveClass(/is-attention/);
  await expect(page.locator('.channel-item[data-buf="Alice"] .badge')).toHaveText("1");
  await expect(page.locator('.channel-item[data-buf="Bob"] .badge')).toHaveText("1");
});

test("with 'switch to new query window' off, a new query blinks instead of opening", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ferric-ui-style", "modern-fluent"));
  await setSavedOptions(page, { queryFocusOnOpen: false });
  await openTauriUi(page);
  await expect(page.locator("#topic-title")).not.toHaveText("Carol");
  const before = await page.locator("#topic-title").textContent();
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    // The backend has opened the query; the UI learns it with the next sync.
    state.networks.local.buffers.carol = { name: "Carol", is_channel: false, topic: "Private", users: {}, messages: [], unread_count: 1, highlight_count: 0 };
    state.revision++;
    listeners.get("irc-event")({ event: "irc-event", id: 5, payload: { type: "Message", payload: { network: "local", target: "Tester", sender: "Carol", text: "hi", is_notice: false } } });
  });
  const row = page.locator(".m-nav .m-query");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Carol");
  await expect(page.locator('.channel-item[data-buf="Carol"]')).toHaveClass(/is-attention/);
  await expect(page.locator("#topic-title")).toHaveText(before);
});

test("a blinking query is listed at the top even without a count", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ferric-ui-style", "modern-fluent"));
  await openTauriUi(page);
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.buffers.bob = { name: "Bob", is_channel: false, topic: "Private", users: {}, messages: [], unread_count: 0, highlight_count: 0 };
    state.revision++;
    listeners.get("irc-event")({ event: "irc-event", id: 4, payload: { type: "Topic", payload: { network: "local", channel: "#room", topic: "Loopback room" } } });
  });
  await expect(page.locator('.channel-item[data-buf="Bob"]')).toHaveCount(1);
  await page.evaluate(() => {
    const { listeners } = window.__testTauri;
    listeners.get("irc-event")({ event: "irc-event", id: 5, payload: { type: "Message", payload: { network: "local", target: "Tester", sender: "Bob", text: "hi", is_notice: false } } });
  });
  const row = page.locator(".m-nav .m-query");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Bob");
  await expect(row.locator("b")).toBeHidden();
  await row.click();
  await expect(page.locator("#topic-title")).toHaveText("Bob");
  await expect(row).toHaveCount(0);
});

test("Options > Connect: retry and MOTD settings reach the backend, perform and +i run on connect, /quit sends the quit text", async ({ page }) => {
  await setSavedOptions(page, {
    reconnectOnDisconnect: false, retryCount: "3", retryDelay: "5", skipMotdOnConnect: true,
    useInvisibleMode: true, performCommands: "/join #perf\n\nnick Other", quitMessage: "bye all",
  });
  await openTauriUi(page);
  const raws = () => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw").map((c) => `${c.args.network} ${c.args.raw}`));
  const call = (cmd) => page.evaluate((cmd) => window.__testTauri.calls.find((c) => c.cmd === cmd)?.args, cmd);
  await expect.poll(() => call("set_reconnect_prefs")).toEqual({ enabled: false, attempts: 3, delaySecs: 5 });
  expect(await call("set_skip_motd")).toEqual({ value: true });
  await page.evaluate(() => {
    window.__testTauri.listeners.get("irc-event")({ event: "irc-event", id: 7, payload: { type: "Connected", payload: { network: "local", server: "127.0.0.1" } } });
  });
  await expect.poll(raws).toEqual(["local MODE Tester +i", "local JOIN #perf", "local nick Other"]);
  const input = page.locator("#chat-input");
  await input.fill("/quit");
  await input.press("Enter");
  await expect.poll(raws).toContain("local QUIT :bye all");
  await input.fill("/quit see you later");
  await input.press("Enter");
  await expect.poll(raws).toContain("local QUIT :see you later");
});

test("Options > Messages: colours are stripped from incoming lines only above the code limit", async ({ page }) => {
  await setSavedOptions(page, { stripColor: true, stripIfMoreThan: true, stripThreshold: "2" });
  await openTauriUi(page);
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    const line = (id, text) => ({ id, sender: "Alice", text, spans: [], is_notice: false, is_action: false, is_encrypted: false, is_highlight: false, timestamp: 1700000000000 + id });
    state.networks.local.buffers["#room"].messages.push(line(1, "\x0304few\x03"), line(2, "\x0304m\x0305a\x0306n\x0307y"));
    state.revision++;
    listeners.get("irc-event")({ event: "irc-event", id: 8, payload: { type: "Topic", payload: { network: "local", channel: "#room", topic: "Loopback room" } } });
  });
  await expect(page.locator('[data-msg-id="2"] .msg-content')).toHaveText("many");
  await expect(page.locator('[data-msg-id="1"] .msg-content span[style*="color"]')).toHaveCount(1);
  await expect(page.locator('[data-msg-id="2"] .msg-content span[style*="color"]')).toHaveCount(0);
});

test("UnrealIRCd admin asks before Kill and G-line, and bans the real address", async ({ page }) => {
  await openTauriUi(page);
  await page.locator("#m-logo").click();
  await page.locator("summary", { hasText: "Tools" }).click();
  await page.locator('[data-menu-action="open-unreal-admin"]').click();
  await page.locator("#ua-refresh").click();
  const prompts = [];
  let answer = false;
  page.on("dialog", (d) => { prompts.push(d.message()); void (answer ? d.accept() : d.dismiss()); });
  const rpcMethods = () => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "unreal_jsonrpc").map((c) => [c.args.method, c.args.params?.name || c.args.params?.nick || ""]));
  await page.locator("[data-ua-kill=\"Mallory\"]").click();
  await page.locator("[data-ua-gline]").click();
  await expect.poll(() => prompts.length).toBe(2);
  expect(prompts[1]).toContain("*@203.0.113.9");
  expect((await rpcMethods()).map(([m]) => m)).toEqual(["user.list"]);
  answer = true;
  await page.locator("[data-ua-gline]").click();
  await expect.poll(rpcMethods).toContainEqual(["server_ban.add", "*@203.0.113.9"]);
});

test("a favourite channel that is not open is joined and shown when the join arrives", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ferric.favorites", JSON.stringify([{ net: "local", name: "#fresh" }])));
  await openTauriUi(page);
  await page.locator("[data-fav]", { hasText: "fresh" }).click();
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.find((c) => c.cmd === "send_raw")?.args))
    .toEqual({ network: "local", raw: "JOIN #fresh" });
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.buffers["#fresh"] = { name: "#fresh", is_channel: true, topic: "", users: {}, messages: [], unread_count: 0, highlight_count: 0 };
    state.revision += 1;
    listeners.get("irc-event")?.({ payload: { type: "StateChanged" } });
  });
  await expect(page.locator("#topic-title")).toHaveText("#fresh");
});

test("a favourite whose network is closed can still be removed", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ferric.favorites", JSON.stringify([{ net: "gone", name: "#old" }])));
  await openTauriUi(page);
  const fav = page.locator("[data-fav]", { hasText: "old" });
  await expect(fav).toHaveCount(1);
  await fav.click({ button: "right" });
  await page.locator('#context-menu [data-action="favorite"]').click();
  await expect(page.locator("[data-fav]")).toHaveCount(0);
});

test("the title bar search finds a nick in another channel of a connected network", async ({ page }) => {
  await openTauriUi(page);
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.buffers["#other"] = {
      name: "#other", is_channel: true, topic: "", users: { carol: { nick: "Carol", prefix: null } },
      messages: [], unread_count: 0, highlight_count: 0,
    };
    state.revision++;
    listeners.get("irc-event")({
      event: "irc-event",
      id: 9,
      payload: { type: "Join", payload: { network: "local", channel: "#other", nick: state.networks.local.nick, host: null, address: null } },
    });
  });
  await page.locator("#m-search input").fill("carol");
  await expect(page.locator(".m-hits button").first()).toContainText("Carol");
  await page.locator(".m-hits button").first().click();
  await expect(page.locator("#topic-title")).toHaveText("Carol");
});

test("Check for updates reports the answer in the chat window", async ({ page }) => {
  await openTauriUi(page);
  const check = page.locator('[data-menu-action="check-update"]');
  await check.dispatchEvent("click");
  await expect(page.locator(".messages-log")).toContainText("This is the newest release.");
  await page.evaluate(() => { window.__testTauri.store.updateError = "offline"; });
  await check.dispatchEvent("click");
  await expect(page.locator(".messages-log")).toContainText("The update check failed.");
});

test("Nachtglas: the window buttons are the Modern ones, and away nicks say so", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ferric-ui-style", "nachtglas"));
  await openTauriUi(page);
  const buttons = page.locator(".m-window .m-button");
  await expect(buttons).toHaveCount(3);
  await expect(buttons.nth(2)).toHaveAttribute("title", "Close");
  for (const i of [0, 1, 2]) await expect(buttons.nth(i).locator(".m-icon")).toBeVisible();
  await buttons.nth(2).hover();
  await expect(buttons.nth(2)).toHaveCSS("background-color", "rgb(196, 43, 28)");

  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    state.networks.local.buffers["#room"].users.alice.away = "Lunch";
    state.revision++;
    listeners.get("irc-event")({
      event: "irc-event",
      id: 9,
      payload: { type: "Join", payload: { network: "local", channel: "#room", nick: "Alice", host: null, address: null } },
    });
  });
  await expect(page.locator('.nick-item[data-nick="Alice"] .nick-away')).toHaveText("away");
});

for (const style of ["classic", "modern-fluent", "nachtglas"]) {
  test(`${style}: the version shows in the header and a newer release is marked there`, async ({ page }) => {
    await page.addInitScript((style) => localStorage.setItem("ferric-ui-style", style), style);
    await openTauriUi(page);
    await expect(page.locator(".app-version")).toContainText(/v\d+\.\d+\.\d+/);
    await expect(page.locator(".app-version")).toBeVisible();
    const badge = page.locator(".app-update");
    await expect(badge).toBeHidden();
    await page.evaluate(() => { window.__testTauri.store.updateOffer = { version: "9.9.9", url: "https://github.com/DEADC1DE/Ferric/releases/tag/v9.9.9" }; });
    await page.locator('[data-menu-action="check-update"]').dispatchEvent("click");
    await expect(badge).toHaveText("Update available");
    await expect(badge).toHaveAttribute("title", /9\.9\.9/);
    // Apart from the news ticker: in the Modern styles it stands with the icons on the left.
    if (style !== "classic") await expect(page.locator(".m-top-left > .app-version > #app-update")).toBeVisible();
    await badge.click();
    await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "open_external_url").map((c) => c.args.url)))
      .toEqual(["https://github.com/DEADC1DE/Ferric/releases/tag/v9.9.9"]);
  });
}

test("auto-away sets AWAY after idle minutes and sending a message clears it", async ({ page }) => {
  await page.clock.install();
  await setSavedOptions(page, { autoAwayEnabled: true, autoAwayMinutes: "2", autoAwayMessage: "Coffee" });
  await openTauriUi(page);
  await page.clock.runFor(2 * 60_000 + 20_000);
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw").map((c) => c.args.raw)))
    .toContain("AWAY :Coffee");
  const input = page.locator("#chat-input");
  await input.fill("I am back");
  await input.press("Enter");
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw").map((c) => c.args.raw)))
    .toContain("AWAY");
});

test("cancelAwayOnActivity defaults to on (migrated from v3) and clears server-reported away on click with cooldown", async ({ page }) => {
  await setSavedOptions(page, { optionsVersion: 3, cancelAwayOnActivity: false });
  await openTauriUi(page);
  await page.evaluate(() => {
    const { state, listeners } = window.__testTauri;
    const net = state.networks.local;
    const own = (net.current_nick || net.nick).toLowerCase();
    for (const buf of Object.values(net.buffers)) {
      if (buf.users?.[own]) buf.users[own].away = "Coffee";
    }
    state.revision++;
    listeners.get("irc-event")({
      event: "irc-event",
      id: 1,
      payload: { type: "Join", payload: { network: "local", channel: "#room", nick: net.nick, host: null, address: null } },
    });
  });
  await expect(page.locator(".nick-item.is-away")).toHaveCount(1);
  await page.locator("#chat-input").dispatchEvent("pointerdown");
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw" && c.args.raw === "AWAY").length))
    .toBe(1);
  // Rapid subsequent click within cooldown must not spam AWAY again.
  await page.locator("#chat-input").dispatchEvent("pointerdown");
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw" && c.args.raw === "AWAY").length))
    .toBe(1);
});

test("/away frames multi-word reasons with a colon and confirms in the active window", async ({ page }) => {
  await openTauriUi(page);
  const input = page.locator("#chat-input");
  await input.fill("/away back soon");
  await input.press("Enter");
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw").map((c) => c.args.raw)))
    .toContain("AWAY :back soon");
  await expect(page.locator("#messages-log")).toContainText("*** You are now away: back soon");
  await input.fill("/away");
  await input.press("Enter");
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw").map((c) => c.args.raw)))
    .toContain("AWAY");
  await expect(page.locator("#messages-log")).toContainText("*** You are no longer away");
});

test("switching away and back preserves arrival order despite local-vs-server clock skew", async ({ page }) => {
  await openTauriUi(page, { history: 5, second: true });
  await page.evaluate(() => {
    const { store, state, listeners } = window.__testTauri;
    const base = Date.now() - 10_000;
    const cmd = { id: 9001, sender: "Tester", text: "!ping", spans: [], is_notice: false, is_action: false, is_encrypted: false, is_highlight: false, timestamp: base + 602 };
    const reply = { id: 9002, sender: "Bot", text: "pong", spans: [], is_notice: false, is_action: false, is_encrypted: false, is_highlight: false, timestamp: base };
    store.history.push(cmd, reply);
    state.networks.local.buffers["#room"].messages.push(cmd, reply);
    state.revision++;
    listeners.get("irc-event")({ event: "irc-event", id: 30, payload: { type: "Topic", payload: { network: "local", channel: "#room", topic: "Loopback room" } } });
  });
  await page.locator('#nav-section [data-buf="#other"]').first().click();
  await expect(page.locator("#topic-title")).toHaveText("#other");
  await page.locator('#nav-section [data-buf="#room"]').first().click();
  await expect(page.locator("#topic-title")).toHaveText("#room");
  await expect.poll(() => page.locator("#messages-log .msg-row").evaluateAll((rows) => rows.slice(-2).map((r) => Number(r.dataset.msgId))))
    .toEqual([9001, 9002]);
});

test("an outage shows one bar, offers a reconnect and goes away when the network is back", async ({ page }) => {
  await openTauriUi(page);
  const bar = page.locator("#outage-bar");
  await expect(page.locator(".net-state.is-on")).toHaveCount(1);
  await expect(bar).toBeHidden();
  const send = (event, payload) => page.evaluate(([name, data]) => {
    const { listeners, state } = window.__testTauri;
    if (name === "network-outage") state.networks.local.connected = false;
    if (data.type === "Connected") state.networks.local.connected = true;
    state.revision += 1;
    listeners.get(name)({ event: name, payload: data });
  }, [event, payload]);

  await send("network-outage", { network: "local", gave_up: false });
  await expect(bar).toBeVisible();
  await expect(bar).toContainText("keeps trying");
  await expect(page.locator(".net-state.is-lost")).toHaveCount(1);

  // Closed by hand, it comes back once the tries have ended.
  await page.locator("#outage-close").click();
  await expect(bar).toBeHidden();
  await send("network-outage", { network: "local", gave_up: true });
  await expect(bar).toContainText("has stopped trying");
  await page.locator("#outage-connect").click();
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "connect_remembered").map((c) => c.args.network)))
    .toEqual(["local"]);

  // Many networks behind one bouncer: a count, not a list.
  for (const network of ["b", "c", "d"]) await send("network-outage", { network, gave_up: false });
  await expect(bar).toContainText("4 networks are offline");
  for (const network of ["b", "c", "d", "local"]) await send("irc-event", { type: "Connected", payload: { network, server: "x", nick: "Tester" } });
  await expect(bar).toBeHidden();
  await expect(page.locator(".net-state.is-lost")).toHaveCount(0);
});

test("the topic editor inserts an emoji at the cursor and sends it", async ({ page }) => {
  await openTauriUi(page);
  await page.locator("#topic-title").dblclick();
  const input = page.locator("#cc-topic-input");
  await input.fill("News today");
  await input.evaluate((el) => el.setSelectionRange(5, 5));
  await page.locator("#cc-fmt-emoji").click();
  await expect(page.locator(".emoji-popover")).toBeVisible();

  // Escape closes the picker only.
  await page.keyboard.press("Escape");
  await expect(page.locator(".emoji-popover")).toHaveCount(0);
  await expect(input).toBeVisible();

  await page.locator("#cc-fmt-emoji").click();
  await page.locator(".emoji-search").fill("rocket");
  await page.locator(".emoji-item").first().click();
  await expect(input).toHaveValue("News 🚀today");
  await expect(page.locator("#cc-topic-preview")).toHaveText("News 🚀today");
  await page.locator("#cc-topic-set").click();
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "send_raw").map((c) => c.args.raw)))
    .toContain("TOPIC #room :News 🚀today");
});
