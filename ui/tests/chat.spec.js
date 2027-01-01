import { test, expect } from "./app.js";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#chat-input")).toBeVisible();
});

test("completes a channel nickname and keeps keyboard focus", async ({ page }) => {
  const input = page.locator("#chat-input");
  await input.fill("pi");
  await input.press("Tab");
  await expect(input).toHaveValue("Pixel ");
  await expect(input).toBeFocused();
  await input.pressSequentially("hello");
  await expect(input).toHaveValue("Pixel hello");
});

test("starts a new completion after editing", async ({ page }) => {
  const input = page.locator("#chat-input");
  await input.fill("z");
  await input.press("Tab");
  await expect(input).toHaveValue("Zeta ");
  await input.fill("ni");
  await input.press("Tab");
  await expect(input).toHaveValue("NightOwl ");
});

test("switching channels updates the topic and nickname list", async ({ page }) => {
  await expect(page.locator("#topic-title")).toHaveText("#Demo");
  await expect(page.locator("#nicklist-users")).toContainText("Pixel");
  await page.locator('.channel-item[data-buf="#lounge"]').click();
  await expect(page.locator("#topic-title")).toHaveText("#lounge");
  await expect(page.locator("#nicklist-users")).not.toContainText("Pixel");
  await page.locator('.channel-item[data-buf="#Demo"]').click();
  await expect(page.locator("#nicklist-users")).toContainText("Pixel");
});

test("font dialog cancels edits and can reopen", async ({ page }) => {
  await page.locator("#m-logo").click();
  await page.getByRole("button", { name: "Font", exact: true }).click();
  const dialog = page.locator("#font-modal-backdrop");
  await expect(dialog).toBeVisible();
  await page.locator("#font-cancel").click();
  await expect(dialog).toHaveCount(0);
  await page.locator("#m-logo").click();
  await page.getByRole("button", { name: "Font", exact: true }).click();
  await expect(dialog).toBeVisible();
});

test("font dialog lists only installed fonts and the default reaches every area", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("ferric-fonts", JSON.stringify({ default: { family: "Hack", size: 10, style: "Standard" } })));
  await page.reload();
  const areas = ["#messages-log", ".channel-item", ".network-name", "#chat-input"];
  for (const area of areas) await expect(page.locator(area).first()).toHaveCSS("font-size", "13.33px");
  await page.locator('[data-menu-action="open-font"]').evaluate((el) => el.click());
  // Hack is not part of the test browser: it stays in the list only because it is in use.
  await expect(page.locator("#font-family option:checked")).toHaveText("Hack (not installed)");
  // The built-in font is always listed too, and the test browser may not have it either.
  const missing = await page.locator("#font-family option", { hasText: "not installed" }).evaluateAll((options) => options.map((option) => option.value));
  expect(missing.filter((name) => name !== "Hack" && name !== "Segoe UI")).toEqual([]);
});

test("Shift+Enter inserts a newline without sending", async ({ page }) => {
  const input = page.locator("#chat-input");
  await input.fill("first");
  await input.press("Shift+Enter");
  await input.pressSequentially("second");
  await expect(input).toHaveValue("first\nsecond");
});

test("options dialog can be opened, cancelled and reopened", async ({ page }) => {
  await page.getByRole("button", { name: "Options", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Options" });
  await expect(dialog).toBeVisible();
  await page.locator("#options-cancel").click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Options", exact: true }).click();
  await expect(dialog).toBeVisible();
});

test("the settings dialog uses its own groups, shortcuts and saves switches with OK", async ({ page }) => {
  await page.keyboard.press("Alt+o");
  const dialog = page.getByRole("dialog", { name: "Options" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".os-nav-heading")).toHaveText(["General", "Chat", "Connection"]);
  await expect(dialog.locator(".os-page-title")).toHaveText("Interface");

  await dialog.locator('.os-card [data-goto-page="themes"]').click();
  await expect(dialog.locator(".os-page-title")).toHaveText("Themes");
  await expect(dialog.locator(".os-theme-card")).toHaveCount(7);

  await dialog.locator('.os-nav [data-page="irc-options"]').click();
  const typing = dialog.locator('[data-opt="sendTypingNotifications"]');
  await expect(typing).toBeChecked();
  await typing.uncheck();
  await dialog.locator("#options-ok").click();
  await expect(dialog).toHaveCount(0);

  await page.reload();
  await expect(page.locator("#chat-input")).toBeVisible();
  await page.keyboard.press("Alt+o");
  await dialog.locator('.os-nav [data-page="irc-options"]').click();
  await expect(dialog.locator('[data-opt="sendTypingNotifications"]')).not.toBeChecked();

  // Cancel discards pending switch changes.
  await expect(dialog.locator('[data-opt="hidePingPong"]')).toBeChecked();
  await dialog.locator('[data-opt="hidePingPong"]').uncheck();
  await dialog.locator("#options-cancel").click();
  await page.keyboard.press("Alt+o");
  await dialog.locator('.os-nav [data-page="irc-options"]').click();
  await expect(dialog.locator('[data-opt="hidePingPong"]')).toBeChecked();
});

test("the nickname format applies to chat messages and persists", async ({ page }) => {
  const sender = page.locator('#messages-log .msg-sender[data-nick="KaffeeKeks"]').first();
  const ranked = page.locator('#messages-log .msg-sender[data-nick="Ferric"]').first();
  await expect(sender).toHaveText("KaffeeKeks");
  await expect(ranked).toHaveText("@Ferric");

  await page.keyboard.press("Alt+o");
  const dialog = page.getByRole("dialog", { name: "Options" });
  await dialog.locator('.os-nav [data-page="irc"]').click();
  const select = dialog.locator("#opt-nickFormat");
  await expect(select).toHaveValue("auto");
  await select.selectOption("bracket");
  await expect(dialog.locator(".os-preview-nick")).toHaveText("@[Pixel]");
  await dialog.locator("#options-ok").click();
  await expect(sender).toHaveText("[KaffeeKeks]");
  await expect(ranked).toHaveText("@[Ferric]");

  await page.keyboard.press("Alt+o");
  await dialog.locator('.os-nav [data-page="irc"]').click();
  await dialog.locator("#opt-nickFormat").selectOption("custom");
  const pattern = dialog.locator("#opt-nickFormatCustom");
  await expect(pattern).toBeVisible();
  await pattern.fill("<{nick}>");
  await expect(dialog.locator(".os-preview-nick")).toHaveText("@<Pixel>");
  await dialog.locator("#options-ok").click();
  await expect(sender).toHaveText("<KaffeeKeks>");
  await expect(ranked).toHaveText("@<Ferric>");

  await page.reload();
  await expect(page.locator("#chat-input")).toBeVisible();
  await expect(page.locator('#messages-log .msg-sender[data-nick="KaffeeKeks"]').first()).toHaveText("<KaffeeKeks>");
  await expect(page.locator('#messages-log .msg-sender[data-nick="Ferric"]').first()).toHaveText("@<Ferric>");
});

test("a custom nick pattern takes Ctrl+K color and Ctrl+B bold and styles the chat nick", async ({ page }) => {
  await page.keyboard.press("Alt+o");
  const dialog = page.getByRole("dialog", { name: "Options" });
  await dialog.locator('.os-nav [data-page="irc"]').click();
  await dialog.locator("#opt-nickFormat").selectOption("custom");
  const pattern = dialog.locator("#opt-nickFormatCustom");
  await pattern.fill("{nick}");
  await pattern.press("Home");
  await pattern.press("Control+k");
  await expect(page.locator("#chat-color-popup")).toBeVisible();
  await page.locator("#chat-color-popup .chat-color-cell").filter({ hasText: /^4$/ }).click();
  await expect(pattern).toHaveValue("\u000304{nick}");
  await pattern.press("Home");
  await pattern.press("Control+b");
  await expect(pattern).toHaveValue("\u0002\u000304{nick}");
  await expect(dialog.locator(".os-preview-nick")).toContainText("Pixel");
  await dialog.locator("#options-ok").click();

  const sender = page.locator('#messages-log .msg-sender[data-nick="KaffeeKeks"]').first();
  const styled = sender.locator("span").first();
  await expect(sender).toHaveText("KaffeeKeks");
  await expect(styled).toHaveCSS("color", "rgb(255, 0, 0)");
  await expect(styled).toHaveCSS("font-weight", "700");

  await page.reload();
  const reloaded = page.locator('#messages-log .msg-sender[data-nick="KaffeeKeks"]').first().locator("span").first();
  await expect(reloaded).toHaveCSS("color", "rgb(255, 0, 0)");
});

test("the own chat nick follows the address-book nick colors", async ({ page }) => {
  const own = page.locator('#messages-log .msg-sender[data-nick="Ferric"]').first();
  await expect(own).toHaveCSS("color", "rgb(255, 0, 0)");

  // An edited $me rule colors the own nick in chat, as it does in the nick list.
  await page.evaluate(() => {
    localStorage.setItem("ferric-abook-colors", JSON.stringify({ enabled: true, rules: [
      { id: "me", label: "$me", pattern: "$me", mode: "", color: "#ff00ff", isDefault: true },
      { id: "q", label: "Any nickname (~!)", pattern: "*", mode: "~!", color: "#ff00ff", isDefault: true },
      { id: "a", label: "Any nickname (&*)", pattern: "*", mode: "&*", color: "#ff0000", isDefault: true },
      { id: "o", label: "Any nickname (@)", pattern: "*", mode: "@", color: "#ff0000", isDefault: true },
      { id: "h", label: "Any nickname (%)", pattern: "*", mode: "%", color: "#00b5b5", isDefault: true },
      { id: "v", label: "Any nickname (+)", pattern: "*", mode: "+", color: "#00fc00", isDefault: true },
      { id: "none", label: "Any nickname (No mode)", pattern: "*", mode: "none", color: "#ffffff", isDefault: true },
    ] }));
  });
  await page.reload();
  await expect(page.locator('#messages-log .msg-sender[data-nick="Ferric"]').first()).toHaveCSS("color", "rgb(255, 0, 255)");
});

test("the address book switches follow the German UI language", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("ferric-lang", "de"));
  await page.reload();
  await page.keyboard.press("Alt+b");
  const dialog = page.locator(".abook-dialog");
  await expect(dialog).toBeVisible();
  await dialog.locator('.abook-tab-btn[data-tab="colors"]').click();
  const colorsToggle = dialog.locator("#ab-colors-enable").locator("..");
  await expect(colorsToggle).toContainText("Nickname-Farben aktivieren");
  await expect(colorsToggle).not.toContainText("Enable nickname colors");
  await dialog.locator('.abook-tab-btn[data-tab="notify"]').click();
  await expect(dialog.locator("#ab-notify-enable").locator("..")).toContainText("Notify aktivieren");
  await dialog.locator('.abook-tab-btn[data-tab="control"]').click();
  await expect(dialog.locator("#ab-control-enable").locator("..")).toContainText("Aktivieren");
  await expect(dialog.locator("#ab-control-random").locator("..")).toContainText("Zufällige Verzögerung für Op/Voice");
  await dialog.locator('.abook-tab-btn[data-tab="highlight"]').click();
  await expect(dialog.locator("#ab-highlight-enable").locator("..")).toContainText("Hervorhebung aktivieren");
});

test("color dialog can be cancelled", async ({ page }) => {
  await page.locator("#m-logo").click();
  await page.getByRole("button", { name: "Colors", exact: true }).click();
  await expect(page.locator("#colors-modal-backdrop")).toBeVisible();
  await page.locator("#btn-colors-cancel").click();
  await expect(page.locator("#colors-modal-backdrop")).toHaveCount(0);
});

test("the light theme shows chat text in a dark color until a scheme is picked", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("ferric-theme", "light"));
  await page.reload();
  const text = page.locator(".msg-row.kind-chat .msg-content").first();
  await expect(text).toHaveCSS("color", "rgb(29, 29, 31)");
});

test("history recall puts the caret at the end of the line", async ({ page }) => {
  const input = page.locator("#chat-input");
  for (const line of ["first line", "second"]) {
    await input.fill(line);
    await input.press("Enter");
  }
  await input.press("ArrowUp");
  await expect(input).toHaveValue("second");
  await input.press("ArrowUp");
  await expect(input).toHaveValue("first line");
  expect(await input.evaluate((el) => [el.selectionStart, el.selectionEnd])).toEqual([10, 10]);
  await input.press("ArrowDown");
  expect(await input.evaluate((el) => [el.value, el.selectionStart])).toEqual(["second", 6]);
});

test("defaults to modern-fluent style and preserves saved classic fluent style", async ({ page }) => {
  expect(await page.evaluate(() => document.documentElement.dataset.style)).toBe("modern-fluent");
  await page.evaluate(() => localStorage.setItem("ferric-ui-style", "fluent"));
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.dataset.style)).toBe("fluent");
});

test("regex find jumps to off-screen matches and marks the current row", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 420 });
  const input = page.locator("#chat-input");
  for (let i = 0; i < 40; i += 1) {
    await input.fill(`filler line ${i}`);
    await input.press("Enter");
  }
  await page.keyboard.press("Control+f");
  const findInput = page.locator("#log-find-input");
  await expect(findInput).toBeVisible();
  await page.locator('[data-find="re"]').click();
  await findInput.fill(".*blue.*red");
  await expect(page.locator("#log-find-count")).toHaveText("1/1");
  const currentRow = page.locator(".msg-row.is-find-current");
  await expect(currentRow).toBeVisible();
  await expect(currentRow).toContainText("blue");
  const inView = await currentRow.evaluate((el) => {
    const log = document.getElementById("messages-log");
    const r = el.getBoundingClientRect();
    const l = log.getBoundingClientRect();
    return r.top >= l.top && r.bottom <= l.bottom;
  });
  expect(inView).toBe(true);
});

test("double-clicking empty chat space opens Channel Central while double-clicking a word does not, and switching channels keeps chat input focused", async ({ page }) => {
  await page.locator('.channel-item[data-buf="#lounge"]').click();
  await expect(page.locator("#chat-input")).toBeFocused();
  await page.locator('.channel-item[data-buf="#Demo"]').click();
  await expect(page.locator("#chat-input")).toBeFocused();

  await page.locator("#messages-log .msg-content").first().dblclick();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const rowBox = await page.locator("#messages-log .msg-row").first().boundingBox();
  await page.mouse.dblclick(rowBox.x + rowBox.width - 12, rowBox.y + rowBox.height / 2);
  await expect(page.getByRole("dialog")).toContainText("#Demo");
  await page.getByRole("button", { name: "Close" }).click();

  await page.locator('.channel-item[data-buf="#lounge"]').click();
  const logBox = await page.locator("#messages-log").boundingBox();
  await page.mouse.dblclick(logBox.x + 24, logBox.y + 24);
  await expect(page.getByRole("dialog")).toContainText("#lounge");
});


// The strip with one icon per network is off until it is switched on in the View menu.
async function showServerList(page) {
  await page.evaluate(() => localStorage.setItem("ferric-server-list", "on"));
  await page.reload();
}

test("Modern workspace switches networks, channels, artwork and density", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("ferric-compact", "off")); // normal view
  await page.reload();
  await showServerList(page);
  const title = page.locator("#topic-title");
  const rail = page.locator("#m-rail .m-network");
  await expect(rail).toHaveCount(2);
  await rail.nth(1).click();
  await expect(page.locator('.network-header.is-current')).toHaveAttribute("data-net", "testnet");
  await rail.nth(0).click();
  await page.locator('.channel-item[data-buf="#Demo"]').click();
  await expect(title).toHaveText("#Demo");
  await page.locator(".topic-actions [data-i18n-title='modern.picture']").click();
  await page.getByRole("button", { name: "No artwork" }).click();
  await expect(page.locator(".m-art")).toBeHidden();
  await page.locator('.channel-item[data-buf="#dev"]').click();
  await expect(page.locator(".m-art")).toBeVisible();
  const compact = page.locator(".topic-actions [data-i18n-title='menu.compact']");
  await compact.click();
  await expect(page.locator(".m-art")).toBeHidden();
  await compact.click();
  await expect(page.locator(".m-art")).toBeVisible();
  await page.reload();
  await expect(page.locator(".m-art")).toBeHidden();
});

test("Modern network plus opens a connection dialog and the composer sends", async ({ page }) => {
  await showServerList(page);
  await page.locator("#chat-input").fill("modern test message");
  await page.locator("#m-send").click();
  await expect(page.locator("#messages-log")).toContainText("modern test message");
  await page.locator("#m-rail button").last().click();
  await expect(page.locator("#modal-container input").first()).toBeVisible();
});

test("Custom server icon can be set and removed via rail context menu", async ({ page }) => {
  await showServerList(page);
  const firstServer = page.locator("#m-rail button.m-network").first();
  await firstServer.click({ button: "right" });
  const fileChooserPromise = page.waitForEvent("filechooser");
  await page.locator('#context-menu [data-rail-ctx="set"]').click();
  const fileChooser = await fileChooserPromise;
  // 1x1 valid transparent PNG
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    "base64",
  );
  await fileChooser.setFiles({ name: "icon.png", mimeType: "image/png", buffer: png });
  await expect(page.locator("#image-crop-backdrop")).toBeVisible();
  await page.locator("#crop-rotate").click();
  await page.locator("#crop-apply").click();

  await expect(firstServer.locator("img.m-network-icon")).toBeVisible();
  await expect(firstServer.locator("svg")).toHaveCount(0);

  await firstServer.click({ button: "right" });
  await expect(page.locator('#context-menu [data-rail-ctx="abbr"]')).toHaveCount(0);
  await page.locator('#context-menu [data-rail-ctx="remove"]').click();
  await expect(firstServer.locator("img.m-network-icon")).toHaveCount(0);
});

test("Server abbreviation can be set and reset via rail context menu when no icon is set", async ({ page }) => {
  await showServerList(page);
  const firstServer = page.locator("#m-rail button.m-network").first();
  await expect(firstServer).toContainText("NE");
  await firstServer.click({ button: "right" });
  await page.locator('#context-menu [data-rail-ctx="abbr"]').click();
  const input = page.locator(".text-prompt-input");
  await expect(input).toBeVisible();
  await expect(input).toHaveValue("NE");
  await input.fill("CZ");
  await page.locator('.text-prompt button[type="submit"]').click();
  await expect(firstServer).toContainText("CZ");

  await firstServer.click({ button: "right" });
  await page.locator('#context-menu [data-rail-ctx="abbr-reset"]').click();
  await expect(firstServer).toContainText("NE");
});

test("Saving a color scheme in Modern applies chat, listbox, and editbox colors", async ({ page }) => {
  await page.locator("#m-logo").click();
  await page.getByRole("button", { name: "Colors", exact: true }).click();
  await expect(page.locator("#colors-scheme-select option[value='Modern Dark']")).toHaveCount(1);
  await page.locator("#colors-scheme-select").selectOption("4400");
  await page.locator("#btn-colors-ok").click();
  await expect(page.locator("#messages-log")).toHaveCSS("background-color", "rgb(0, 0, 0)");
  await expect(page.locator("#nicklist")).toHaveCSS("background-color", "rgb(0, 0, 0)");
  await expect(page.locator(".input-row")).toHaveCSS("background-color", "rgb(0, 0, 0)");
});

test("changing only the chat background in Modern leaves sidebar, nicklist and input on the theme style", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ferric-ui-style", "modern-fluent");
    localStorage.setItem("ferric-theme", "dark");
    localStorage.removeItem("ferric-color-schemes");
    localStorage.removeItem("ferric-active-color-scheme");
  });
  await page.goto("/");
  const targets = [
    ["#messages-log", "backgroundColor"],
    [".sidebar", "backgroundColor"],
    [".sidebar", "color"],
    ["#nicklist", "backgroundColor"],
    ["#nicklist", "color"],
    [".input-row", "backgroundColor"],
    [".network-header .network-name", "color"],
  ];
  const read = (selector, prop) => page.locator(selector).first().evaluate((el, p) => getComputedStyle(el)[p], prop);
  const before = {};
  for (const [selector, prop] of targets) before[selector + prop] = await read(selector, prop);

  await page.locator("#m-logo").click();
  await page.getByRole("button", { name: "Colors", exact: true }).click();
  await page.locator('.ce-nav-item[data-token="background"]').click();
  await page.locator("#colors-hex").fill("000000");
  await page.locator("#colors-hex").press("Enter");
  await page.locator("#btn-colors-ok").click();

  await expect(page.locator("#messages-log")).toHaveCSS("background-color", "rgb(0, 0, 0)");
  for (const [selector, prop] of targets.slice(1)) {
    expect(await read(selector, prop)).toBe(before[selector + prop]);
  }
});

test("the color editor applies changes live and Cancel restores the previous colors", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ferric-ui-style", "modern-fluent");
    localStorage.setItem("ferric-theme", "dark");
    localStorage.removeItem("ferric-color-schemes");
    localStorage.removeItem("ferric-active-color-scheme");
  });
  await page.goto("/");
  const original = await page.locator("#messages-log").evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.keyboard.press("Alt+KeyK");
  await expect(page.locator("#colors-modal-backdrop")).toBeVisible();
  await expect(page.locator(".ce-preview")).toBeVisible();
  await page.locator("#colors-hex").fill("000000");
  await expect(page.locator("#messages-log")).toHaveCSS("background-color", "rgb(0, 0, 0)");
  await page.locator("#btn-colors-cancel").click();
  await expect(page.locator("#messages-log")).toHaveCSS("background-color", original);
});

test("the color editor sets the app accent color", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ferric-ui-style", "modern-fluent");
    localStorage.setItem("ferric-theme", "dark");
    localStorage.removeItem("ferric-color-schemes");
    localStorage.removeItem("ferric-active-color-scheme");
  });
  await page.goto("/");
  await page.keyboard.press("Alt+KeyK");
  await page.locator('.ce-nav-item[data-token="accent"]').click();
  await page.locator("#colors-hex").fill("ff0000");
  await page.locator("#colors-hex").press("Enter");
  await page.locator("#btn-colors-ok").click();
  const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
  expect(accent).toBe("#ff0000");
});

for (const style of ["classic", "fluent", "modern-fluent"]) {
  test(`a saved color scheme paints the surfaces in the ${style} style`, async ({ page }) => {
    await page.addInitScript((style) => {
      const colors = { background: "#010101", listbox_bg: "#030303", listbox: "#040404",
        treebar_bg: "#050505", treebar: "#060606", editbox_bg: "#070707", editbox: "#080808" };
      localStorage.setItem("ferric-ui-style", style);
      localStorage.setItem("ferric-theme", "dark");
      localStorage.setItem("ferric-color-schemes", JSON.stringify({ Probe: { name: "Probe", colors } }));
      localStorage.setItem("ferric-active-color-scheme", "Probe");
    }, style);
    await page.goto("/");
    await expect(page.locator(".messages-log")).toHaveCSS("background-color", "rgb(1, 1, 1)");
    await expect(page.locator(".nicklist")).toHaveCSS("background-color", "rgb(3, 3, 3)");
    await expect(page.locator(".nicklist")).toHaveCSS("color", "rgb(4, 4, 4)");
    await expect(page.locator(".sidebar")).toHaveCSS("background-color", "rgb(5, 5, 5)");
    await expect(page.locator(".sidebar")).toHaveCSS("color", "rgb(6, 6, 6)");
    await expect(page.locator(".chat-input")).toHaveCSS("color", "rgb(8, 8, 8)");
  });
}

test("a click or a drag beside a window does not close it", async ({ page }) => {
  for (const [keys, backdrop, close] of [["Alt+KeyK", "#colors-modal-backdrop", "#btn-colors-close"], ["Alt+KeyO", "#options-modal-backdrop", null]]) {
    await page.keyboard.press(keys);
    const window = page.locator(backdrop);
    await expect(window).toBeVisible();
    await window.click({ position: { x: 5, y: 5 } });
    const card = await window.locator(".modal-card").first().boundingBox();
    await page.mouse.move(card.x + card.width / 2, card.y + 12);
    await page.mouse.down();
    await page.mouse.move(5, 5);
    await page.mouse.up();
    await expect(window).toBeVisible();
    if (close) await page.locator(close).click();
    else await page.keyboard.press("Escape");
    await expect(window).toHaveCount(0);
  }
});

test("Page Up and Page Down scroll the chat from the input line", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 320 });
  const input = page.locator("#chat-input");
  for (let i = 0; i < 30; i++) {
    await input.fill(`line ${i}`);
    await input.press("Enter");
  }
  const log = page.locator("#messages-log");
  const top = () => log.evaluate((el) => el.scrollTop);
  await expect.poll(top).toBeGreaterThan(200);
  const bottom = await top();
  await input.press("PageUp");
  await expect.poll(top).toBeLessThan(bottom - 20);
  const up = await top();
  await input.press("PageDown");
  await expect.poll(top).toBeGreaterThan(up + 20);
  await expect(input).toBeFocused();
});

for (const style of ["classic", "fluent", "modern-fluent"]) {
  test(`Default brings back the colors of the ${style} style`, async ({ page }) => {
    await page.evaluate((style) => localStorage.setItem("ferric-ui-style", style), style);
    await page.reload();
    const log = page.locator("#messages-log");
    const background = () => log.evaluate((el) => getComputedStyle(el).backgroundColor);
    const original = await background();
    await page.keyboard.press("Alt+KeyK");
    await page.locator("#colors-scheme-select").selectOption("Classic");
    await page.locator("#btn-colors-ok").click();
    await expect(log).toHaveCSS("background-color", "rgb(255, 255, 255)");

    await page.keyboard.press("Alt+KeyK");
    await page.locator("#btn-colors-default").click();
    await expect(page.locator("#colors-scheme-select")).toHaveValue("");
    await page.locator("#btn-colors-ok").click();
    await expect(log).toHaveCSS("background-color", original);
    await page.reload();
    await expect(log).toHaveCSS("background-color", original);
  });
}

test("the server list is off at first and can be shown and hidden", async ({ page }) => {
  const rail = page.locator("#m-rail");
  const toggle = page.locator('[data-menu-action="toggle-serverlist"]');
  const headers = page.locator(".sidebar .network-header:visible");
  const switchList = async () => {
    await page.locator("#m-logo").click();
    await page.locator('summary[data-i18n="menu.view"]').click();
    await toggle.click();
  };
  await expect(rail).toBeHidden();
  await expect(headers).toHaveCount(2);
  await switchList();
  await expect(rail).toBeVisible();
  await page.locator("#m-rail > button.m-network").first().click();
  await expect(headers).toHaveCount(1);
  await switchList();
  await expect(rail).toBeHidden();
  await expect(headers).toHaveCount(2);
  await page.reload();
  await expect(rail).toBeHidden();
});

test("compact keeps channel rows close together", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("ferric-compact", "on"));
  await page.reload();
  const tops = await page.locator(".channel-item").evaluateAll((rows) => rows.slice(0, 2).map((row) => row.getBoundingClientRect().top));
  expect(tops[1] - tops[0]).toBeLessThanOrEqual(17);
});

for (const motion of ["no-preference", "reduce"]) {
  test(`a query keeps blinking until it is opened (motion: ${motion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    const query = page.locator(".channel-item", { hasText: "NightOwl" });
    await query.evaluate((el) => el.classList.add("is-attention"));
    const runs = await query.evaluate((el) => el.getAnimations().map((a) => a.effect.getTiming().iterations));
    expect(runs).toEqual([Infinity]);
  });
}

test("a query with unread messages is listed above the channel list until opened", async ({ page }) => {
  const row = page.locator(".m-nav .m-query");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("NightOwl");
  await expect(row).toContainText("net-one");
  expect(await row.evaluate((el) => el.getAnimations().map((a) => a.effect.getTiming().iterations))).toContain(Infinity);
  await expect(page.locator(".m-nav button")).toHaveCount(1);
  await row.click();
  await expect(page.locator("#topic-title")).toHaveText("NightOwl");
  await expect(row).toHaveCount(0);
  await expect(page.locator(".m-nav")).toBeHidden();
});

test("choosing a category near the bottom keeps the settings nav scrolled", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 380 });
  await page.keyboard.press("Alt+o");
  const tree = page.locator(".os-nav");
  await tree.locator('[data-page="advanced"]').scrollIntoViewIfNeeded();
  const top = await tree.evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(0);
  for (const id of ["connect-local", "advanced"]) {
    await tree.locator(`[data-page="${id}"]`).click();
    await expect(tree.locator(`[data-page="${id}"]`)).toHaveClass(/is-selected/);
    expect(await tree.evaluate((el) => el.scrollTop)).toBe(top);
  }
});

test("double-clicking a nick opens a query even after canceling Options or with legacy $$1 stored", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("ferric-mouse-dblclick-nicklist", "/query $$1"));
  await page.keyboard.press("Alt+o");
  await page.locator("#options-cancel").click();
  await expect(page.locator("#options-modal-backdrop")).toHaveCount(0);
  await page.locator('#nicklist-users .nick-item[data-nick="Pixel"] .nick-name').dblclick();
  await expect(page.locator("#topic-title")).toHaveText("Pixel");
});

test("Up/Down input history is scoped per channel and query", async ({ page }) => {
  const input = page.locator("#chat-input");
  await input.fill("hello demo");
  await input.press("Enter");
  await page.locator('#nicklist-users .nick-item[data-nick="Pixel"] .nick-name').dblclick();
  await expect(page.locator("#topic-title")).toHaveText("Pixel");
  await input.press("ArrowUp");
  await expect(input).toHaveValue("");
  await input.fill("hi pixel");
  await input.press("Enter");
  await input.press("ArrowUp");
  await expect(input).toHaveValue("hi pixel");
  await input.press("ArrowUp");
  await expect(input).toHaveValue("hi pixel");
  await page.locator('.channel-item[data-buf="#Demo"]').click();
  await expect(page.locator("#topic-title")).toHaveText("#Demo");
  await input.fill("");
  await input.press("ArrowUp");
  await expect(input).toHaveValue("hello demo");
  await input.press("ArrowDown");
  await expect(input).toHaveValue("");
});

test("Arrow keys navigate multiline drafts and never wipe pasted text", async ({ page }) => {
  const input = page.locator("#chat-input");
  await input.fill("previous line");
  await input.press("Enter");

  const draft = "line one\nline two\nline three";
  await input.fill(draft);
  await input.press("ArrowUp");
  await input.press("ArrowUp");
  await input.press("ArrowUp");
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  await expect(input).toHaveValue(draft);

  // Single-line fresh drafts also survive ArrowDown.
  await input.fill("single draft");
  await input.press("ArrowDown");
  await expect(input).toHaveValue("single draft");

  // Shift+ArrowUp leaves a single-line draft untouched.
  await input.fill("single draft");
  await input.press("Shift+ArrowUp");
  await expect(input).toHaveValue("single draft");

  // Selection + ArrowUp leaves the text untouched.
  await input.evaluate((el) => el.setSelectionRange(0, 6));
  await input.press("ArrowUp");
  await expect(input).toHaveValue("single draft");

  // Recalling history resizes a wrapped tall textarea back down to one line.
  await input.fill("word ".repeat(60).trim());
  const tallHeight = await input.evaluate((el) => el.getBoundingClientRect().height);
  await input.press("ArrowUp");
  await expect(input).toHaveValue("previous line");
  const shortHeight = await input.evaluate((el) => el.getBoundingClientRect().height);
  expect(shortHeight).toBeLessThan(tallHeight);
});

test("Options search filters pages across settings, highlights matches, and Escape clears it", async ({ page }) => {
  await page.keyboard.press("Alt+o");
  const search = page.locator("#options-search");
  await expect(search).toBeVisible();
  await search.fill("auto-away");
  await expect(page.locator(".os-nav [data-page]")).toHaveCount(1);
  await expect(page.locator('.os-nav [data-page="irc-options"]')).toBeVisible();
  await search.press("Enter");
  await expect(page.locator(".os-page-title")).toHaveText("Behavior");
  await expect(page.locator(".os-card.is-search-match, .os-toggle.is-search-match")).toBeVisible();
  const afterNav = page.locator("#options-search");
  await afterNav.focus();
  await afterNav.press("Escape");
  await expect(afterNav).toHaveValue("");
  await expect(page.locator("#options-modal-backdrop")).toBeVisible();
  await expect(page.locator(".os-nav [data-page]").count()).resolves.toBeGreaterThan(10);
});
