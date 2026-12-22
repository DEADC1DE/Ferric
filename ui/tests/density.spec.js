import { expect, test } from "@playwright/test";

// Distance from one chat line to the next, minus the text's own line height: the gap the eye sees.
const rows = (page) => page.evaluate(() => {
  const list = [...document.querySelectorAll(".msg-row")];
  const gaps = [];
  const pitches = [];
  for (let i = 1; i < list.length; i++) {
    const above = list[i - 1].getBoundingClientRect();
    const here = list[i].getBoundingClientRect();
    if (list[i - 1].nextElementSibling !== list[i]) continue;
    const line = parseFloat(getComputedStyle(list[i - 1]).lineHeight) || above.height;
    if (above.height > line * 1.8) continue; // wrapped lines
    pitches.push(Math.round(here.top - above.top));
    gaps.push(here.top - above.top - line);
  }
  return { pitch: Math.min(...pitches), gap: Math.max(...gaps) };
});

for (const style of ["classic", "fluent", "modern-fluent", "nachtglas"]) {
  test(`${style}: compact is the default, and the normal view keeps the chat just as close`, async ({ page }) => {
    await page.addInitScript((style) => localStorage.setItem("ferric-ui-style", style), style);
    await page.goto("/");
    await expect(page.locator(".msg-row").first()).toBeVisible();
    await expect(page.locator("#app")).toHaveClass(/\bcompact\b/);
    const compact = await rows(page);
    await page.evaluate(() => localStorage.setItem("ferric-compact", "off"));
    await page.reload();
    await expect(page.locator(".msg-row").first()).toBeVisible();
    await expect(page.locator("#app")).not.toHaveClass(/\bcompact\b/);
    const normal = await rows(page);
    expect(normal.pitch).toBe(compact.pitch);
    expect(normal.gap).toBeLessThanOrEqual(3);
  });
}
