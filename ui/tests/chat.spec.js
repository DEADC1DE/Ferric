import { test, expect } from "@playwright/test";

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
  await page.getByRole("button", { name: "Font", exact: true }).click();
  const dialog = page.locator("#font-modal-backdrop");
  await expect(dialog).toBeVisible();
  await page.locator("#font-cancel").click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Font", exact: true }).click();
  await expect(dialog).toBeVisible();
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

test("color dialog can be cancelled", async ({ page }) => {
  await page.getByRole("button", { name: "Colors", exact: true }).click();
  await expect(page.locator("#colors-modal-backdrop")).toBeVisible();
  await page.locator("#btn-colors-cancel").click();
  await expect(page.locator("#colors-modal-backdrop")).toHaveCount(0);
});

test("the light theme shows chat text in a dark color until a scheme is picked", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("ferric-theme", "light"));
  await page.reload();
  const text = page.locator(".msg-row.kind-chat .msg-content").first();
  await expect(text).toHaveCSS("color", "rgb(0, 0, 0)");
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

