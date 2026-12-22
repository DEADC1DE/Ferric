import { test as base, expect } from "@playwright/test";

// boot.js starts the app after the page's load event, so every new page waits until it is there.
export const test = base.extend({
  page: async ({ page }, use) => {
    for (const name of ["goto", "reload"]) {
      const open = page[name].bind(page);
      page[name] = async (...args) => {
        const response = await open(...args);
        await page.waitForSelector("#app > *", { state: "attached" });
        return response;
      };
    }
    await use(page);
  },
});
export { expect };
