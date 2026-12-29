import { expect, test } from "./app.js";

const grid = (page) => page.locator(".m-fav-grid [data-fav]");

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".msg-row").first()).toBeVisible();
});

test("a right-click makes a channel and a nick a favourite, and takes them out again", async ({ page }) => {
  await expect(page.locator(".m-fav-hint")).toBeVisible();
  await page.locator('.channel-item[data-buf="#dev"]').click({ button: "right" });
  await page.locator('#context-menu [data-action="favorite"]').click();
  await page.locator('.nick-item[data-nick="Pixel"]').click({ button: "right" });
  await page.locator("#context-menu").getByText("Add to favorites", { exact: true }).click();
  await expect(grid(page)).toHaveText(["dev", /Pixel/]);
  await page.reload();
  await expect(grid(page)).toHaveCount(2);

  await grid(page).nth(0).click();
  await expect(page.locator("#topic-title")).toHaveText("#dev");
  // There is no window for this nick yet: the favourite opens one.
  await grid(page).nth(1).click();
  await expect(page.locator("#topic-title")).toHaveText("Pixel");

  await grid(page).nth(0).click({ button: "right" });
  await page.locator('#context-menu [data-action="favorite-icon"]').click();
  await page.locator('.m-picker [data-icon="bolt"]').click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("ferric.favorites"))[0].icon)).toBe("bolt");

  for (let left = 1; left >= 0; left--) {
    await grid(page).first().click({ button: "right" });
    await page.locator('#context-menu [data-action="favorite"]').click();
    await expect(grid(page)).toHaveCount(left);
  }
});

test("the own nick and the other styles offer no favourite", async ({ page }) => {
  await page.locator('.nick-item[data-nick="Ferric"]').click({ button: "right" });
  await expect(page.locator("#context-menu")).toBeVisible();
  await expect(page.locator("#context-menu").getByText("Add to favorites")).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem("ferric-ui-style", "fluent"));
  await page.reload();
  await page.locator('.channel-item[data-buf="#dev"]').click({ button: "right" });
  await expect(page.locator("#context-menu")).toBeVisible();
  await expect(page.locator('#context-menu [data-action="favorite"]')).toHaveCount(0);
  await expect(page.locator(".m-favorites")).toBeHidden();
});

test("the log is a table whose columns line up, and copied text keeps its spaces", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("ferric-log-columns", "on"));
  await page.reload();
  const edges = await page.evaluate(() => {
    const left = (el) => Math.round(el.getBoundingClientRect().left);
    const rows = [...document.querySelectorAll(".msg-row")];
    return {
      head: [...document.querySelectorAll(".m-columns span")].map(left),
      nicks: [...new Set(rows.flatMap((row) => [...row.querySelectorAll(".msg-sender")].map(left)))],
      // Joins and notices have a tag in front of their text, so only rows with a nick are compared.
      texts: [...new Set(rows.filter((row) => row.querySelector(".msg-sender")).map((row) => {
        const range = document.createRange();
        range.selectNodeContents(row.querySelector(".msg-content"));
        return Math.round(range.getClientRects()[0].left);
      }))],
    };
  });
  expect(edges.nicks).toEqual([edges.head[1]]);
  expect(edges.texts).toEqual([edges.head[2]]);

  const row = page.locator(".msg-row", { hasText: "do the FiSH keys survive" });
  const copied = await row.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return getSelection().toString();
  });
  expect(copied).toMatch(/^\S+ KaffeeKeks nice\. do the FiSH keys survive the update\?$/);
});

test("the title bar finds a window, and back and forward walk through the windows", async ({ page }) => {
  const title = page.locator("#topic-title");
  const start = await title.textContent();
  const back = page.locator('[data-i18n-title="modern.back"]');
  await expect(back).toBeDisabled();
  await page.keyboard.press("Control+p");
  await page.keyboard.type("loun");
  await expect(page.locator(".m-hits button")).toHaveText([/#lounge/]);
  await page.keyboard.press("Enter");
  await expect(title).toHaveText("#lounge");
  await back.click();
  await expect(title).toHaveText(start);
  await page.locator('[data-i18n-title="modern.forward"]').click();
  await expect(title).toHaveText("#lounge");
});

test("hovering a menu in the logo panel opens it, and the panel stays clear of the ticker", async ({ page }) => {
  await page.locator(".rss-viewport").evaluate(el => {
    el.innerHTML = '<div class="rss-ticker-track"><span class="rss-ticker-item"><span class="rss-title">Ticker headline</span></span></div>';
  });
  await page.keyboard.press("Alt+m");
  const panel = page.locator("#m-panel");
  const [panelBox, tickerBox] = await Promise.all([
    panel.boundingBox(),
    page.locator("#toolbar-rss").boundingBox(),
  ]);
  expect(panelBox.y).toBeGreaterThanOrEqual(tickerBox.y + tickerBox.height - 1);
  const file = page.locator('summary[data-i18n="menu.file"]');
  const onMenu = await file.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + 8, r.top + r.height / 2));
  });
  expect(onMenu).toBe(true);
  await page.locator('summary[data-i18n="menu.view"]').hover();
  await expect(page.locator('details.menu-dropdown:has(summary[data-i18n="menu.view"])')).toHaveAttribute("open", "");
  const gap = await page.locator('summary[data-i18n="menu.view"]').evaluate((el) => {
    const pop = el.parentElement.querySelector(".menu-popover").getBoundingClientRect();
    return pop.left - el.getBoundingClientRect().right;
  });
  expect(gap).toBeLessThanOrEqual(0);
  await page.locator('summary[data-i18n="menu.tools"]').hover();
  await expect(page.locator('details.menu-dropdown:has(summary[data-i18n="menu.tools"])')).toHaveAttribute("open", "");
  await expect(page.locator('details.menu-dropdown:has(summary[data-i18n="menu.view"])')).not.toHaveAttribute("open", "");
  await page.locator("#btn-menu-fish").hover();
  const fish = page.locator("#context-menu");
  await expect(fish).toBeVisible();
  const [btn, popup] = await Promise.all([
    page.locator("#btn-menu-fish").boundingBox(),
    fish.boundingBox(),
  ]);
  expect(popup.x).toBeGreaterThan(btn.x + btn.width - 2);
  expect(Math.abs(popup.y - btn.y)).toBeLessThan(20);
});

test("the menus open behind the logo and close after a choice", async ({ page }) => {
  const panel = page.locator("#m-panel");
  await expect(panel).toBeHidden();
  await page.keyboard.press("Alt+m");
  await expect(panel).toBeVisible();
  await page.locator('summary[data-i18n="menu.view"]').click();
  await page.locator('[data-menu-action="toggle-nicklist"]').click();
  await expect(panel).toBeHidden();
  await expect(page.locator("#nicklist")).toBeHidden();
  await page.locator("#m-logo").click();
  await page.locator("#messages-log").click();
  await expect(panel).toBeHidden();
});

test("changing the style moves the plug and the news line and back", async ({ page }) => {
  const choose = async (style) => {
    await page.keyboard.press("Alt+o");
    await page.locator('.os-nav [data-page="themes"]').click();
    await page.locator(`[data-theme-style="${style}"][data-theme-mode="dark"]`).click();
    await page.locator("#options-ok").click();
  };
  await expect(page.locator(".m-top-left #btn-open-connect")).toBeVisible();
  await choose("fluent");
  await expect(page.locator(".toolbar-group > #btn-open-connect:first-child")).toBeVisible();
  await expect(page.locator(".main-toolbar > #toolbar-rss")).toHaveCount(1);
  await expect(page.locator('summary[data-i18n="menu.view"]')).toBeVisible();
  await choose("modern-fluent");
  await expect(page.locator(".m-top-left #btn-open-connect")).toBeVisible();
  await expect(page.locator(".m-center > #toolbar-rss")).toHaveCount(1);
});

test("a click on the channel picture chooses another one", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("ferric-compact", "off")); // normal view
  await page.reload();
  await page.locator(".m-art-box").click();
  await page.getByRole("button", { name: "No artwork" }).click();
  await expect(page.locator(".m-art-box")).toBeHidden();
});

test("the news ticker runs across the title bar, the server info and the search sit under it", async ({ page }) => {
  await page.locator(".rss-viewport").evaluate(el => {
    el.innerHTML = '<div class="rss-ticker-track"><span class="rss-ticker-item"><span class="rss-source">BSI</span><span class="rss-title">Test headline</span></span></div>';
  });
  const news = page.locator("#toolbar-rss");
  await expect(news).toBeVisible();
  await expect(page.locator(".topic-bar .topic-heading")).toHaveCount(1);
  await expect(page.locator(".topic-bar #m-search")).toHaveCount(1);
  await expect(page.locator(".m-top .topic-heading")).toHaveCount(0);
  const [title, ticker, heading, search, actions] = await Promise.all([
    page.locator(".m-top").boundingBox(),
    news.boundingBox(),
    page.locator(".topic-bar .topic-heading").boundingBox(),
    page.locator("#m-search").boundingBox(),
    page.locator(".topic-actions").boundingBox(),
  ]);
  expect(ticker.y).toBeGreaterThanOrEqual(title.y);
  expect(ticker.y + ticker.height).toBeLessThanOrEqual(title.y + title.height);
  // The ticker starts where the server info starts and ends where the topic actions start.
  expect(Math.abs(ticker.x - heading.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(ticker.x + ticker.width - actions.x)).toBeLessThanOrEqual(2);
  expect(heading.y).toBeGreaterThanOrEqual(title.y + title.height);
  expect(heading.x + heading.width).toBeLessThanOrEqual(search.x);
  expect(search.x + search.width).toBeLessThanOrEqual(actions.x);
  await expect(page.locator(".app-status #toolbar-rss")).toHaveCount(0);
});

test("log columns default to off, can be switched in Options, and the choice is kept", async ({ page }) => {
  await expect(page.locator("#app")).toHaveClass(/no-log-columns/);
  await expect(page.locator(".m-columns")).toBeHidden();
  await page.getByRole("button", { name: "Options", exact: true }).click();
  await page.locator('.os-nav [data-page="display"]').click();
  await page.locator("#options-log-columns").check();
  await page.locator("#options-ok").click();
  await expect(page.locator(".m-columns")).toBeVisible();
  await expect(page.locator("#app")).not.toHaveClass(/no-log-columns/);
  await page.reload();
  await expect(page.locator(".m-columns")).toBeVisible();
  await expect(page.locator("#app")).not.toHaveClass(/no-log-columns/);
});

test("the address book rank colors apply in Modern, and a nick without a mode uses the no-mode color", async ({ page }) => {
  await expect(page.locator('.nick-item[data-nick="Ferric"]')).toHaveCSS("color", "rgb(255, 0, 0)");
  await expect(page.locator('.nick-item[data-nick="NightOwl"]')).toHaveCSS("color", "rgb(0, 181, 181)");
  await expect(page.locator('.nick-item[data-nick="Quasar"]')).toHaveCSS("color", "rgb(0, 252, 0)");
  await expect(page.locator('.nick-item[data-nick="Tinsel"]')).toHaveCSS("color", "rgb(255, 255, 255)");
});

test("the search hits show over the chat, in the row under the title bar", async ({ page }) => {
  // A chat log with its own stacking layer, as in the installed app, must not cover the hits.
  await page.locator(".chat-container > *:not(.topic-bar)").evaluateAll((els) => els.forEach((el) => { el.style.position = "relative"; el.style.zIndex = "1"; }));
  await page.locator("#m-search input").fill("pixel");
  const hit = page.locator(".m-hits button").first();
  await expect(hit).toBeVisible();
  const onTop = await hit.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  expect(onTop).toBe(true);
});

test("a favourite scrolls the channel list to its channel", async ({ page }) => {
  await page.goto("/");
  await page.setViewportSize({ width: 1000, height: 330 });
  const list = page.locator("#nav-section");
  await page.locator('.channel-item[data-buf="#sandbox"]').click({ button: "right" });
  await page.locator('.context-menu-item[data-action="favorite"]').click();
  await list.evaluate((el) => { el.scrollTop = 0; });
  const inList = () => page.evaluate(() => {
    const box = document.getElementById("nav-section").getBoundingClientRect();
    const row = document.querySelector('#nav-section .channel-item[data-buf="#sandbox"]').getBoundingClientRect();
    return row.top >= box.top - 1 && row.bottom <= box.bottom + 1;
  });
  expect(await inList()).toBe(false);
  const favourite = page.locator('[data-fav][data-buf="#sandbox"]');
  const before = await favourite.boundingBox();
  await favourite.click();
  await expect(page.locator(".channel-item.active")).toHaveAttribute("data-buf", "#sandbox");
  await expect.poll(inList).toBe(true);
  // Only the list moves, the favourites stay where they are.
  expect((await favourite.boundingBox()).y).toBe(before.y);
  // A second click brings the row back after it was scrolled away again.
  await list.evaluate((el) => { el.scrollTop = 0; });
  await favourite.click();
  await expect.poll(inList).toBe(true);
});
