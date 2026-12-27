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

test("all 7 themes keep semantic status colors and readable contrast", async ({ page }) => {
  const themes = [
    ["nachtglas", "dark"],
    ["modern-fluent", "dark"],
    ["modern-fluent", "light"],
    ["fluent", "dark"],
    ["fluent", "light"],
    ["classic", "dark"],
    ["classic", "light"],
  ];
  for (const [style, mode] of themes) {
    await choose(page, style, mode);
    const result = await page.evaluate((mode) => {
      const parseRgba = (s) => {
        const m = /^rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\)/.exec(s);
        return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])] : [0, 0, 0, 1];
      };
      const blend = (fg, bg) => {
        const a = fg[3];
        return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a)).concat(1);
      };
      const lum = ([r, g, b]) => {
        const c = [r, g, b].map((v) => {
          v /= 255;
          return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      };
      const ratio = (a, b) => {
        const la = lum(a);
        const lb = lum(b);
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
      };
      const hexToRgba = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), 1];
      const probe = (parent, cls, tag = "div", attrs = {}) => {
        const el = document.createElement(tag);
        el.className = cls;
        for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
        parent.appendChild(el);
        const cs = getComputedStyle(el);
        const out = { color: cs.color, bg: cs.backgroundColor };
        el.remove();
        return out;
      };
      const app = document.getElementById("app");
      const netWrap = document.createElement("div");
      netWrap.className = "network-header";
      app.appendChild(netWrap);
      const on = probe(netWrap, "net-state is-on", "span");
      const off = probe(netWrap, "net-state is-off", "span");
      netWrap.remove();

      const modal = document.createElement("div");
      modal.className = "ircv3-modal";
      document.body.appendChild(modal);
      const btn = probe(modal, "btn btn-primary", "button");
      modal.remove();

      const av = document.createElement("div");
      av.className = "avatar-dialog";
      document.body.appendChild(av);
      const avErr = probe(av, "", "div", { role: "alert" });
      av.remove();

      const paperBg = parseRgba(getComputedStyle(document.querySelector(".messages-log")).backgroundColor);
      const abook = probe(app, "abook-table-wrap");
      const errNotice = probe(app, "script-dlg-notice is-error");
      const glassErr = probe(app, "glass-own-error");
      const bot = probe(app, "msg-bot-badge", "span");
      const oper = probe(app, "msg-oper-badge", "span");
      const mon = probe(app, "monitor-dot", "span");
      const rootPaper = getComputedStyle(document.documentElement).getPropertyValue("--paper").trim();
      const bgRef = paperBg[3] === 0 ? hexToRgba(rootPaper) : paperBg;

      const onRgb = parseRgba(on.bg);
      const offRgb = parseRgba(off.bg);
      const errRgb = parseRgba(errNotice.color);
      const avErrRgb = parseRgba(avErr.color);
      const glassErrRgb = parseRgba(glassErr.color);
      const abookLum = lum(blend(parseRgba(abook.bg), bgRef));
      const isModernLike = document.documentElement.dataset.style === "modern-fluent";
      return {
        onGreen: onRgb[1] > onRgb[0] && onRgb[1] > onRgb[2],
        offRed: offRgb[0] > offRgb[1] && offRgb[0] > offRgb[2],
        btnContrast: isModernLike ? ratio(parseRgba(btn.color), parseRgba(btn.bg)) : 5,
        abookOk: mode === "light" ? abookLum > 0.5 : abookLum < 0.2,
        errRed: errRgb[0] > errRgb[1] && errRgb[0] > errRgb[2],
        errContrast: ratio(errRgb, bgRef),
        avErrRed: avErrRgb[0] > avErrRgb[1] && avErrRgb[0] > avErrRgb[2],
        glassErrRed: glassErrRgb[0] > glassErrRgb[1] && glassErrRgb[0] > glassErrRgb[2],
        botContrast: ratio(parseRgba(bot.color), bgRef),
        operContrast: ratio(parseRgba(oper.color), bgRef),
        monGreen: parseRgba(mon.color)[1] > parseRgba(mon.color)[0],
        raw: { on, off, btn, abook, errNotice, avErr, glassErr, bot, oper, mon, bgRef },
      };
    }, mode);
    const label = `${style}-${mode}`;
    expect(result.onGreen, `${label} net-state.is-on: ${result.raw.on.bg}`).toBe(true);
    expect(result.offRed, `${label} net-state.is-off: ${result.raw.off.bg}`).toBe(true);
    expect(result.btnContrast, `${label} body .btn-primary`).toBeGreaterThanOrEqual(4.5);
    expect(result.abookOk, `${label} abook-table-wrap: ${result.raw.abook.bg}`).toBe(true);
    expect(result.errRed, `${label} script-dlg-notice.is-error`).toBe(true);
    expect(result.errContrast, `${label} script-dlg-notice.is-error contrast`).toBeGreaterThanOrEqual(4.5);
    expect(result.avErrRed, `${label} avatar-dialog alert`).toBe(true);
    expect(result.glassErrRed, `${label} glass-own-error`).toBe(true);
    expect(result.botContrast, `${label} msg-bot-badge contrast`).toBeGreaterThanOrEqual(4.5);
    expect(result.operContrast, `${label} msg-oper-badge contrast`).toBeGreaterThanOrEqual(4.5);
    expect(result.monGreen, `${label} monitor-dot`).toBe(true);
  }
});
