import { test, expect, chromium, type BrowserContext, type Worker } from "@playwright/test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// After ChatFlow is installed, updated or reloaded, tabs that were already open have no ChatFlow
// running until they are refreshed (Chrome starts content scripts on page load). The popup used to
// say "Not on a supported site" there (seen on claude.ai, 2026-12-06); it must offer a refresh.
// The popup is opened as a page, with the active tab stubbed: a supported site that doesn't answer.
const here = dirname(fileURLToPath(import.meta.url));
const extensionPath = resolve(here, "../../apps/extension/dist");

let context: BrowserContext;
let worker: Worker;

test.beforeAll(async () => {
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
});

test.afterAll(async () => {
  await context?.close();
});

async function openPopup(activeUrl: string) {
  const popup = await context.newPage();
  await popup.addInitScript((url) => {
    const w = window as unknown as { reloaded: number[] };
    w.reloaded = [];
    const tab = { id: 987654, url, active: true } as chrome.tabs.Tab;
    chrome.tabs.query = (async () => [tab]) as unknown as typeof chrome.tabs.query;
    window.close = () => undefined; // keep the page open to read what happened
    chrome.tabs.reload = (async (id: number) => {
      w.reloaded.push(id);
    }) as unknown as typeof chrome.tabs.reload;
  }, activeUrl);
  await popup.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`);
  return popup;
}

test("a supported site with no ChatFlow running offers a refresh", async () => {
  const popup = await openPopup("https://claude.ai/chat/b9d0?artifact=fc9b");
  await expect(popup.locator("#status")).toHaveText("Refresh to start ChatFlow");
  await expect(popup.locator("#stale")).toBeVisible();
  await expect(popup.locator("#unsupported")).toBeHidden();
  await popup.locator("#refresh-tab").click();
  expect(await popup.evaluate(() => (window as unknown as { reloaded: number[] }).reloaded)).toEqual([987654]);
  await popup.close();
});

test("any other site still says it is not supported", async () => {
  const popup = await openPopup("https://www.example.com/");
  await expect(popup.locator("#status")).toHaveText("Not on a supported site");
  await expect(popup.locator("#unsupported")).toBeVisible();
  await expect(popup.locator("#stale")).toBeHidden();
  await popup.close();
});
