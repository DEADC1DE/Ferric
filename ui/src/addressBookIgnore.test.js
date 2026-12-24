import test from "node:test";
import assert from "node:assert/strict";

const saved = new Map([["ferric-abook-control", JSON.stringify({
  enabled: true,
  entries: [
    { mask: "*!*@Clk-1A2B3C4D.dip.Example.NET", network: "*", type: "Ignore" },
    { mask: "Mallory", network: "other" },
    { mask: "Carol", network: "", type: "Op" },
  ],
})]]);
globalThis.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: () => {} };

const { getIgnoreRules, initAddressBook, isUserIgnored } = await import("./addressBookModal.js");
initAddressBook();

test("an ignore by host matches whatever the case of the host", () => {
  assert.equal(isUserIgnored("Bob", "net", "Clk-1A2B3C4D.dip.Example.NET"), true);
  assert.equal(isUserIgnored("Bob", "net", "clk-1a2b3c4d.dip.example.net"), true);
  assert.equal(isUserIgnored("Bob", "net", "other.example.net"), false);
});

test("the backend gets the Ignore entries only, with null for every network", () => {
  assert.deepEqual(getIgnoreRules(), [
    { mask: "*!*@Clk-1A2B3C4D.dip.Example.NET", network: null },
    { mask: "Mallory", network: "other" },
  ]);
});
