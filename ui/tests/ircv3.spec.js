import { test, expect } from "@playwright/test";

async function openIrcv3MockUi(page) {
  await page.addInitScript(() => {
    const callbacks = {};
    const listeners = new Map();
    const state = {
      networks: {
        local: {
          id: "local",
          server: "irc.test:6697",
          server_icon: "https://icons.test/net.png",
          nick: "Tester",
          connected: true,
          active_buffer: "#room",
          label: "TestNet",
          order: 0,
          enabled: true,
          caps: [
            "message-tags", "draft/chathistory", "draft/message-redaction",
            "draft/read-marker", "draft/metadata-2", "batch", "soju.im/bouncer-networks",
          ],
          metadata: {
            alice: { display_name: "Alice Display", color: "#3b82f6", status: "Coding", pronouns: "she/her" },
          },
          bouncer_networks: {
            "42": { name: "OFTC", host: "irc.oftc.net", port: "6697", state: "connected" },
          },
          buffers: {
            status: { name: "status", is_channel: false, topic: "Status", users: {}, messages: [], unread_count: 0, highlight_count: 0 },
            "#room": {
              name: "#room",
              is_channel: true,
              topic: "IRCv3 Room",
              history_exhausted: false,
              last_read_ts: 1700000001000,
              users: {
                tester: { nick: "Tester", prefix: "@" },
                alice: { nick: "Alice", prefix: "", away: "Lunch" },
              },
              messages: [
                {
                  id: 1,
                  sender: "Alice",
                  text: "First read message\nsecond line\nthird line",
                  timestamp: 1700000001000,
                  msgid: "msg-1",
                  is_oper: true,
                  reactions: { "👍": ["Tester"] },
                },
                {
                  id: 2,
                  sender: "Tester",
                  text: "Check https://example.org/pic.png",
                  timestamp: 1700000002000,
                  msgid: "msg-2",
                  reply_to: "missing-parent-msgid",
                },
                {
                  id: 3,
                  sender: "Alice",
                  text: "Old deleted",
                  timestamp: 1700000003000,
                  msgid: "msg-3",
                  redacted: true,
                  redact_reason: "typo",
                },
              ],
              unread_count: 0,
              highlight_count: 0,
              topic_set_by: null,
              topic_history: [],
              channel_flags: "nt",
              bans: [],
              excepts: [],
              invites: [],
            },
            "#other": {
              name: "#other",
              is_channel: true,
              topic: "Other",
              users: {},
              messages: [{ id: 10, sender: "Bob", text: "Target hit", timestamp: 1700000005000 }],
              unread_count: 0,
              highlight_count: 0,
            },
          },
        },
      },
      active_network: "local",
      network_prefix: {},
      next_msg_id: 20,
      revision: 1,
    };

    window.__testTauri = { calls: [], state, emit: (ev, payload) => listeners.get(ev)?.({ payload }) };
    window.__TAURI_INTERNALS__ = {
      callbacks,
      transformCallback(cb) {
        const id = Object.keys(callbacks).length + 1;
        callbacks[id] = cb;
        return id;
      },
      unregisterCallback(id) { delete callbacks[id]; },
      async invoke(cmd, args = {}) {
        window.__testTauri.calls.push({ cmd, args });
        if (cmd === "get_state") return structuredClone(state);
        if (cmd === "get_buffer_history") return structuredClone(state.networks.local.buffers[args.buffer?.toLowerCase()]?.messages || []);
        if (cmd === "set_active_buffer") {
          state.networks.local.active_buffer = String(args.buffer || "#room").toLowerCase();
          return null;
        }
        if (cmd === "send_reaction" || cmd === "redact_message" || cmd === "load_older_chathistory" || cmd === "send_raw") return true;
        if (cmd === "fetch_avatar") return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
        if (cmd === "fetch_link_preview") {
          return {
            url: args.url,
            kind: "image",
            title: "Example Image",
            description: null,
            site_name: "example.org",
            thumbnail_data: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
          };
        }
        if (cmd === "search_all_history") {
          return [{
            network: "local",
            buffer: "#other",
            sender: "Bob",
            text: "Target hit",
            timestamp: 1700000005000,
            from_disk: false,
          }];
        }
        if (cmd === "get_server_list") return { file: "ferric.db", rows: [], mtime: 1 };
        if (cmd === "get_server_order") return [];
        if (cmd === "server_store_status") return { has_master: false, locked: false, login_unlock: "none", remembered: false };
        return null;
      },
      listen(event, cb) {
        listeners.set(event, cb);
        return Promise.resolve(() => listeners.delete(event));
      },
      convertFileSrc(p) { return p; },
    };
  });
  await page.goto("/");
}

test("IRCv3 metadata, redaction, reaction unreact, opt-in preview, global search, and bouncer modal", async ({ page }) => {
  await openIrcv3MockUi(page);

  // Display name, oper badge, and redacted message render cleanly; unresolved reply_to hides raw msgid
  await expect(page.locator(".msg-row", { hasText: "Alice Display" }).first()).toBeVisible();
  await expect(page.locator("#messages-log")).not.toContainText("missing-parent-msgid");
  await expect(page.locator(".msg-oper-badge")).toBeVisible();
  await expect(page.locator(".msg-row.msg-redacted")).toContainText(/deleted|gelöscht/i);
  await expect(page.locator(".nick-item.is-away")).toContainText("Alice Display (Alice)");

  // Reaction pill click sends remove: true (+unreact)
  await page.locator(".msg-reaction-pill.is-mine").click();
  await expect.poll(async () => page.evaluate(() => window.__testTauri.calls.some((c) => c.cmd === "send_reaction" && c.args.remove === true))).toBeTruthy();

  // Context menu Delete message -> redact_message
  await page.locator('.msg-row[data-msgid="msg-2"]').click({ button: "right" });
  await page.locator('[data-popup-index]').filter({ hasText: /Delete message|Nachricht löschen/i }).click();
  await expect.poll(async () => page.evaluate(() => window.__testTauri.calls.some((c) => c.cmd === "redact_message" && c.args.msgid === "msg-2"))).toBeTruthy();

  // Opt-in link preview must NOT fetch before user clicks
  let fetchedBeforeClick = await page.evaluate(() => window.__testTauri.calls.some((c) => c.cmd === "fetch_link_preview"));
  expect(fetchedBeforeClick).toBeFalsy();
  await page.locator('button[data-preview-url="https://example.org/pic.png"]').first().click();
  await expect(page.locator(".msg-preview-card")).toBeVisible();

  // Load older history bar triggers load_older_chathistory
  await page.locator("#btn-load-older-history").click();
  await expect.poll(async () => page.evaluate(() => window.__testTauri.calls.some((c) => c.cmd === "load_older_chathistory"))).toBeTruthy();

  // Global Search (Ctrl+Shift+F) finds & jumps to #other
  await page.keyboard.press("Control+Shift+F");
  const modal = page.locator(".ircv3-search-modal");
  await expect(modal).toBeVisible();
  await modal.locator('input[name="query"]').fill("Target");
  await modal.locator('button[type="submit"]').click();
  await expect(modal.locator(".ircv3-hit")).toBeVisible();
  await modal.locator(".ircv3-hit").click();
  await expect(page.locator("#topic-title")).toHaveText("#other");

  // soju Bouncer Networks modal opens via Tools menu
  await page.locator('[data-menu-action="open-bouncer"]').evaluate((el) => el.click());
  await expect(page.locator(".ircv3-bouncer-list")).toContainText("OFTC");
});

test("a network icon is loaded only on request and then kept", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ferric-server-list", "on"));
  await openIrcv3MockUi(page);
  const fetched = () => page.evaluate(() => window.__testTauri.calls.filter((c) => c.cmd === "fetch_avatar").map((c) => c.args.url));
  const network = page.locator("#m-rail .m-network").first();
  await expect(network).toBeVisible();
  await expect(page.locator(".msg-row").first()).toBeVisible();
  expect(await fetched()).toEqual([]);

  await network.click({ button: "right" });
  const load = page.locator('#context-menu [data-rail-ctx="load"]');
  await expect(load).toContainText("icons.test");
  await load.click();
  await expect(network.locator("img.m-network-icon")).toBeVisible();
  expect(await fetched()).toEqual(["https://icons.test/net.png"]);

  await page.reload();
  await expect(network.locator("img.m-network-icon")).toBeVisible();
  expect(await fetched()).toEqual([]);
});

test("a multiline message keeps its line breaks and /register its whole password", async ({ page }) => {
  await openIrcv3MockUi(page);
  const lines = await page.locator(".msg-row", { hasText: "First read message" }).locator(".msg-content").evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
  });
  expect(lines).toBe(3);

  await page.locator("#chat-input").fill("/register alice a@example.org my long password");
  await page.locator("#chat-input").press("Enter");
  await expect.poll(() => page.evaluate(() => window.__testTauri.calls.find((c) => c.cmd === "send_raw")?.args.raw))
    .toBe("REGISTER alice a@example.org :my long password");
});

test("with an IRC proxy nothing is fetched around it", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ferric-server-list", "on"));
  await page.addInitScript(() => {
    localStorage.setItem("ferric-options", JSON.stringify({ proxyConnection: "Both", proxyHostname: "127.0.0.1", proxyPort: "9050" }));
    localStorage.setItem("ferric.trustedPreviewHosts.v1", JSON.stringify(["example.org"]));
  });
  await openIrcv3MockUi(page);
  await expect(page.locator(".msg-row", { hasText: "pic.png" })).toBeVisible();
  await expect(page.locator(".msg-previews")).toHaveCount(0);
  await page.locator("#m-rail .m-network").first().click({ button: "right" });
  await expect(page.locator('#context-menu [data-rail-ctx="set"]')).toBeVisible();
  await expect(page.locator('#context-menu [data-rail-ctx="load"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__testTauri.calls.map((c) => c.cmd).filter((cmd) => cmd === "fetch_avatar" || cmd === "fetch_link_preview"))).toEqual([]);
});

test("typing indicator keeps the bottom message unclipped", async ({ page }) => {
  await openIrcv3MockUi(page);
  await page.evaluate(() => {
    const { state, emit } = window.__testTauri;
    const buf = state.networks.local.buffers["#room"];
    for (let i = 0; i < 60; i++) {
      buf.messages.push({
        id: 200 + i, timestamp: 1700001000000 + i * 1000, sender: "bob",
        text: `line ${i}`, is_notice: false, is_action: false, is_highlight: false,
      });
    }
    state.revision++;
    emit("irc-event", { type: "StateChanged" });
  });
  await expect(page.locator(".msg-row", { hasText: "line 59" })).toBeVisible();
  await page.evaluate(() => {
    const { state, emit } = window.__testTauri;
    state.networks.local.buffers["#room"].typing = { bob: Date.now() + 10000 };
    state.revision++;
    emit("irc-event", { type: "StateChanged" });
  });
  await expect(page.locator("#typing-indicator")).toContainText("bob");
  const clipped = await page.evaluate(() => {
    const log = document.getElementById("messages-log");
    const last = [...log.querySelectorAll(".msg-row")].at(-1);
    return last.getBoundingClientRect().bottom - log.getBoundingClientRect().bottom;
  });
  expect(clipped).toBeLessThanOrEqual(1);
});

for (const style of ["classic", "fluent", "modern-fluent", "nachtglas"]) {
  test(`${style}: the IRCv3 dialogs are solid, centered and can be moved by their title`, async ({ page }) => {
    await page.addInitScript((style) => localStorage.setItem("ferric-ui-style", style), style);
    await openIrcv3MockUi(page);
    await page.locator('[data-menu-action="open-bouncer"]').evaluate((el) => el.click());
    const dialog = page.locator("dialog.ircv3-modal");
    await expect(dialog).toBeVisible();
    const paint = await dialog.evaluate((el) => {
      const s = getComputedStyle(el);
      return { color: s.backgroundColor, image: s.backgroundImage };
    });
    // Either an opaque color or the glass pictures, never see-through.
    expect(paint.image !== "none" || /^rgb\(/.test(paint.color)).toBe(true);

    const view = page.viewportSize();
    const before = await dialog.boundingBox();
    expect(Math.abs(before.x + before.width / 2 - view.width / 2)).toBeLessThanOrEqual(2);
    expect(Math.abs(before.y + before.height / 2 - view.height / 2)).toBeLessThanOrEqual(2);

    const title = await dialog.locator(".ircv3-title").boundingBox();
    await page.mouse.move(title.x + 20, title.y + title.height / 2);
    await page.mouse.down();
    await page.mouse.move(title.x + 120, title.y + title.height / 2 + 60, { steps: 4 });
    await page.mouse.up();
    const after = await dialog.boundingBox();
    expect(Math.round(after.x - before.x)).toBe(100);
    expect(Math.round(after.y - before.y)).toBe(60);
  });
}
