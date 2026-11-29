import { test, expect } from "@playwright/test";

async function openDialog(page, overrides = {}) {
  await page.goto("/");
  await page.waitForSelector("#modal-container", { state: "attached" });
  await page.evaluate(async (settings) => {
    const component = await import("/src/channelCentral.js");
    window.channelCentralTest = { component, sent: [], topics: [], requested: 0 };
    const data = {
      network: "test-network",
      channel: "#test",
      topic: "Initial topic",
      setBy: "operator",
      history: [],
      flags: "nt",
      key: "",
      limit: "",
      bans: [],
      excepts: [],
      invites: [],
      canOp: true,
      ...settings,
      send: (line) => window.channelCentralTest.sent.push(line),
      onSetTopic: (topic) => window.channelCentralTest.topics.push(topic),
      requestLists: () => window.channelCentralTest.requested++,
    };
    window.channelCentralTest.data = data;
    component.openChannelCentral(data);
  }, overrides);
}

test("opening shows the channel topic and requests its lists", async ({ page }) => {
  await openDialog(page, { channel: "#garden", topic: "Welcome" });
  await expect(page.getByRole("dialog")).toContainText("Channel Central: #garden");
  await expect(page.locator(".cc-current")).toHaveText("Welcome");
  await expect(page.locator("#cc-topic-input")).toHaveValue("Welcome");
  expect(await page.evaluate(() => window.channelCentralTest.requested)).toBe(1);
});

test("setting a trimmed topic invokes the callback and closes the dialog", async ({ page }) => {
  await openDialog(page);
  await page.locator("#cc-topic-input").fill("  A new topic  ");
  await page.locator("#cc-topic-set").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => window.channelCentralTest.topics)).toEqual(["A new topic"]);
});

test("topic drafts survive server refresh and unrelated channel updates are ignored", async ({ page }) => {
  await openDialog(page);
  await page.locator("#cc-topic-input").fill("Draft in progress");
  await page.evaluate(() => {
    const t = window.channelCentralTest;
    t.component.refreshChannelCentral({ ...t.data, channel: "#other", topic: "Wrong channel" });
  });
  await expect(page.locator(".cc-current")).toHaveText("Initial topic");
  await page.evaluate(() => {
    const t = window.channelCentralTest;
    t.component.refreshChannelCentral({ ...t.data, topic: "Server update" });
  });
  await expect(page.locator(".cc-current")).toHaveText("Server update");
  await expect(page.locator("#cc-topic-input")).toHaveValue("Draft in progress");
});

test("applying channel mode changes emits one combined command", async ({ page }) => {
  await openDialog(page, { flags: "nt", key: "oldkey", limit: "20" });
  await page.getByRole("button", { name: "Channel modes" }).click();
  await page.locator('[data-flag="n"]').uncheck();
  await page.locator('[data-flag="m"]').check();
  await page.locator("#cc-mode-key").fill("newkey");
  await page.locator("#cc-mode-limit").fill("50");
  await page.locator("#cc-modes-apply").click();
  expect(await page.evaluate(() => window.channelCentralTest.sent)).toEqual([
    "MODE #test -nkl+mkl oldkey newkey 50",
  ]);
});

test("list tabs add and remove entries using their matching mode", async ({ page }) => {
  await openDialog(page, { bans: [{ mask: "*!*@bad.example", by: "op", at: 0 }] });
  await page.getByRole("button", { name: "Bans" }).click();
  await expect(page.locator(".cc-mask")).toHaveText("*!*@bad.example");
  await page.locator("[data-remove-entry]").click();
  await page.locator("#cc-list-input").fill("  *!*@new.example  ");
  await page.locator("#cc-list-add").click();
  await expect(page.locator("#cc-list-input")).toHaveValue("");
  await page.getByRole("button", { name: "Invites" }).click();
  await page.locator("#cc-list-input").fill("friend!*@*");
  await page.locator("#cc-list-add").click();
  expect(await page.evaluate(() => window.channelCentralTest.sent)).toEqual([
    "MODE #test -b *!*@bad.example",
    "MODE #test +b *!*@new.example",
    "MODE #test +I friend!*@*",
  ]);
});

test("Escape closes the dialog and reopening resets unsent drafts", async ({ page }) => {
  await openDialog(page);
  await page.locator("#cc-topic-input").fill("Unsent");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.evaluate(() => {
    const t = window.channelCentralTest;
    t.component.openChannelCentral(t.data);
  });
  await expect(page.locator("#cc-topic-input")).toHaveValue("Initial topic");
});
