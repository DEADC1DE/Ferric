import { test, expect } from "./app.js";

// `fail` maps a command to the error string the backend answers with.
async function openApp(page, { storage = {}, fail = {} } = {}) {
  await page.addInitScript(({ storage, fail }) => {
    for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, JSON.stringify(value));
    const room = {
      name: "#room", is_channel: true, topic: "", users: {}, messages: [], unread_count: 0, highlight_count: 0,
      topic_set_by: null, topic_history: [], channel_flags: "", channel_key: null, channel_limit: null, bans: [], excepts: [], invites: [],
    };
    const status = { ...room, name: "status", is_channel: false };
    const state = {
      networks: { local: { id: "local", server: "127.0.0.1:6667", nick: "Tester", connected: true, active_buffer: "#room", label: null, order: 0, enabled: true, buffers: { status, "#room": room } } },
      active_network: "local", network_prefix: {}, next_msg_id: 1, revision: 1,
    };
    window.__calls = [];
    window.__fail = fail;
    window.open = (...args) => { window.__calls.push({ cmd: "window.open", args }); return null; };
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      unregisterCallback() {},
      async invoke(cmd, args = {}) {
        window.__calls.push({ cmd, args });
        if (window.__fail[cmd]) throw window.__fail[cmd];
        if (cmd === "get_state") return structuredClone(state);
        if (cmd === "server_store_status") return { has_master: false, locked: false };
        if (["load_connectd", "list_language_files", "get_buffer_history", "get_fish_keys"].includes(cmd)) return [];
        return null;
      },
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  }, { storage, fail });
  await page.goto("/");
  await expect(page.locator("#topic-title")).toHaveText("#room");
}

const opened = (page) => page.evaluate(() => window.__calls.filter((c) => c.cmd === "open_external_url" || c.cmd === "window.open").map((c) => c.args.url ?? c.args));

async function openContact(page, contact, options) {
  await openApp(page, { ...options, storage: { "ferric-abook-users": [{ nick: "Alice", name: "", email: "", website: "", address: "", notes: "", picture: "", ...contact }] } });
  await page.keyboard.press("Alt+KeyB");
  await expect(page.locator("#ab-nick")).toHaveValue("Alice");
}

test("the address book opens e-mail and website through the backend", async ({ page }) => {
  await openContact(page, { email: " alice@example.net ", website: " example.net/about " });
  await page.locator("#btn-ab-email").click();
  await page.locator("#btn-ab-visit").click();
  await expect.poll(() => opened(page)).toEqual(["mailto:alice@example.net", "https://example.net/about"]);
  await page.locator("#ab-website").fill("HTTP://Example.net:8080/a b");
  await page.locator("#btn-ab-visit").click();
  await expect.poll(async () => (await opened(page)).at(-1)).toBe("http://example.net:8080/a%20b");
  await expect(page.locator("#ab-open-error")).toHaveCount(0);
});

test("the address book explains an unusable e-mail or website and opens nothing", async ({ page }) => {
  await openContact(page, { email: "x", website: "x" });
  const error = page.locator(".abook-dialog [role=alert]");
  for (const email of ["", "alice", "a@example.net,b@example.net", "a@example.net?bcc=b@example.net", "a b@example.net", "a%40b@example.net", "\"a\"@example.net"]) {
    await page.locator("#ab-email").fill(email);
    await page.locator("#btn-ab-email").click();
    await expect(error, email).toHaveText("Enter one email address, like name@example.net.");
  }
  for (const website of ["", "exa mple", "javascript:alert(1)", "ftp://example.net", "file:///etc/passwd"]) {
    await page.locator("#ab-website").fill(website);
    await page.locator("#btn-ab-visit").click();
    await expect(error, website).toHaveText("Enter a website address, like example.net or https://example.net.");
  }
  expect(await opened(page)).toEqual([]);
  // A usable address takes the message away again.
  await page.locator("#ab-website").fill("example.net");
  await page.locator("#btn-ab-visit").click();
  await expect(error).toHaveCount(0);
});

test("the address book shows why an address could not be opened", async ({ page }) => {
  await openContact(page, { website: "example.net" }, { fail: { open_external_url: "No such file or directory (os error 2)" } });
  await page.locator("#btn-ab-visit").click();
  await expect(page.locator(".abook-dialog [role=alert]")).toHaveText("Could not open https://example.net/: No such file or directory (os error 2)");
  expect(await opened(page)).toEqual(["https://example.net/"]);
});

async function setTrayOption(page, on) {
  await page.keyboard.press("Alt+KeyO");
  await page.locator('[data-page="display"]').click();
  await page.locator('[data-opt="minimizeToTray"]').setChecked(on, { force: true });
  await page.locator("#options-ok").click();
}
const trayValues = (page) => page.evaluate(() => window.__calls.filter((c) => c.cmd === "set_minimize_to_tray").map((c) => c.args.value));

for (const [code, text] of [
  ["TRAY_NO_LIBRARY", "the library libayatana-appindicator3 is not installed"],
  ["TRAY_NO_HOST", "this desktop shows no tray icons"],
  ["TRAY_WAYLAND", "under Wayland"],
]) {
  test(`switching on the tray option explains ${code} once and keeps the option`, async ({ page }) => {
    await openApp(page);
    await expect.poll(() => trayValues(page)).toEqual([false]);
    await page.evaluate((code) => { window.__fail.set_minimize_to_tray = code; }, code);
    await setTrayOption(page, true);
    const notice = page.locator("#messages-log .msg-row", { hasText: text });
    await expect(notice).toHaveCount(1);
    // Saving other options later does not repeat it.
    await setTrayOption(page, true);
    await expect.poll(() => trayValues(page)).toEqual([false, true, true]);
    await expect(notice).toHaveCount(1);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("ferric-options")).minimizeToTray)).toBe(true);
  });
}

test("a tray that fails at program start is only a console warning", async ({ page }) => {
  const warnings = [];
  page.on("console", (message) => { if (message.type() === "warning") warnings.push(message.text()); });
  await openApp(page, { storage: { "ferric-options": { optionsVersion: 3, minimizeToTray: true } }, fail: { set_minimize_to_tray: "TRAY_WAYLAND" } });
  await expect.poll(() => warnings.some((text) => text.includes("TRAY_WAYLAND"))).toBe(true);
  await expect(page.locator("#messages-log")).not.toContainText("Wayland");
});
