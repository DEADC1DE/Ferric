import { expect, test } from "./app.js";

const root = (page) => page.locator("html");

async function options(page, pageId) {
  await page.keyboard.press("Alt+o");
  await page.locator(`.os-nav [data-page="${pageId}"]`).click();
}
async function choose(page, style, mode = "dark") {
  await options(page, "themes");
  await page.locator(`[data-theme-style="${style}"][data-theme-mode="${mode}"]`).click();
  await page.locator("#options-ok").click();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".msg-row").first()).toBeVisible();
});

test("Nachtglas is always dark, keeps the light choice and remembers the background", async ({ page }) => {
  await choose(page, "modern-fluent", "light");
  await choose(page, "nachtglas");
  await expect(root(page)).toHaveAttribute("data-theme", "dark");
  await expect(root(page)).toHaveAttribute("data-style", "modern-fluent");
  await expect(root(page)).toHaveAttribute("data-glass", "berge");

  await options(page, "display");
  await expect(page.locator("#options-dark-mode")).toBeDisabled();
  await expect(page.locator("[data-glass-background]")).toHaveCount(10);
  await page.locator('[data-glass-background="meer"]').click();
  await expect(root(page)).toHaveAttribute("data-glass", "meer");
  await page.locator("#options-ok").click();
  await page.reload();
  await expect(root(page)).toHaveAttribute("data-glass", "meer");

  // Cancel puts the background back.
  await options(page, "display");
  await page.locator('[data-glass-background="wald"]').click();
  await page.locator("#options-cancel").click();
  await expect(root(page)).toHaveAttribute("data-glass", "meer");

  await page.evaluate(() => localStorage.setItem("ferric-ui-style", "modern-fluent"));
  await page.reload();
  await expect(root(page)).toHaveAttribute("data-theme", "light");
  await expect(root(page)).not.toHaveAttribute("data-glass", /./);
  await expect(page.locator(".glass-only:visible")).toHaveCount(0);
});

test("the blur slider changes the picture behind the panes and Cancel takes it back", async ({ page }) => {
  const pane = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--glass-blur"));
  await choose(page, "nachtglas");
  await expect.poll(pane).toMatch(/berge-glas/);

  await options(page, "display");
  const slider = page.locator("#options-glass-blur");
  await expect(slider).toHaveValue("50");
  await slider.fill("80");
  await expect.poll(pane).toMatch(/^url\("blob:/);
  await expect(page.locator(".glass-blur output")).toHaveText("80 %");
  const strong = await pane();
  await slider.fill("0");
  await expect.poll(async () => { const now = await pane(); return now !== strong && now.startsWith('url("blob:'); }).toBe(true);
  await page.locator("#options-cancel").click();
  await expect.poll(pane).toMatch(/berge-glas/);

  // A kept value is there again after a restart.
  await options(page, "display");
  await slider.fill("80");
  await page.locator("#options-ok").click();
  await page.reload();
  await expect.poll(pane).toMatch(/^url\("blob:/);
});

test("an own picture can be chosen, the panes can be darkened, and Cancel takes both back", async ({ page }) => {
  const style = (name) => page.evaluate((name) => document.documentElement.style.getPropertyValue(name), name);
  await choose(page, "nachtglas");
  await options(page, "display");
  await page.locator("#options-glass-dim").fill("0");
  await expect.poll(() => style("--glass-dim")).toBe("0.3");
  await page.locator("#options-glass-file").setInputFiles("src/assets/nachtglas/meer-scharf.jpg");
  await expect(root(page)).toHaveAttribute("data-glass", "eigenes");
  await expect.poll(() => style("--glass-sharp")).toMatch(/^url\("blob:/);
  await expect.poll(() => style("--glass-blur")).toMatch(/^url\("blob:/);
  // A second click on the picture in use asks for another one.
  const chooser = page.waitForEvent("filechooser");
  await page.locator('[data-glass-background="eigenes"]').click();
  await chooser;
  await page.locator("#options-cancel").click();
  await expect(root(page)).toHaveAttribute("data-glass", "berge");
  await expect.poll(() => style("--glass-dim")).toBe("1");

  // Kept, it is there again after a restart.
  await options(page, "display");
  await page.locator("#options-glass-file").setInputFiles("src/assets/nachtglas/meer-scharf.jpg");
  await expect(root(page)).toHaveAttribute("data-glass", "eigenes");
  await page.locator("#options-ok").click();
  await page.reload();
  await expect(root(page)).toHaveAttribute("data-glass", "eigenes");
  await expect.poll(() => style("--glass-sharp")).toMatch(/^url\("blob:/);

  await options(page, "display");
  await page.locator("#options-glass-file").setInputFiles({ name: "kein.jpg", mimeType: "image/jpeg", buffer: Buffer.from("kein Bild") });
  await expect(page.locator(".glass-own-error")).not.toBeEmpty();
  await expect(root(page)).toHaveAttribute("data-glass", "eigenes");
});

test("the search stays at the right end after leaving Nachtglas and coming back", async ({ page }) => {
  const searchAfterActions = () => page.evaluate(() =>
    document.getElementById("m-search").getBoundingClientRect().left
      >= document.querySelector(".topic-actions").getBoundingClientRect().right);
  await choose(page, "nachtglas");
  expect(await searchAfterActions()).toBe(true);
  await choose(page, "fluent");
  await choose(page, "nachtglas");
  expect(await searchAfterActions()).toBe(true);
  await choose(page, "modern-fluent");
  expect(await searchAfterActions()).toBe(false);
});

test("Nachtglas marks a window as read and heads the search hits", async ({ page }) => {
  const dev = page.locator('.channel-item[data-buf="#dev"]');
  const markRead = page.locator('#context-menu [data-action="mark-read"]');
  await dev.click({ button: "right" });
  await expect(markRead).toHaveCount(0);
  await page.keyboard.press("Escape");

  await choose(page, "nachtglas");
  await expect(dev.locator(".badge, .channel-badge, [class*='badge']").first()).toBeVisible();
  await dev.click({ button: "right" });
  await markRead.click();
  await expect(dev).not.toContainText(/\d/);
  await dev.click({ button: "right" });
  await expect(markRead).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.locator("#m-search input").fill("pix");
  await expect(page.locator(".m-hits h2")).toHaveText(["Nicks"]);
  await expect(page.locator(".m-hits mark")).toHaveText("Pix");
});
