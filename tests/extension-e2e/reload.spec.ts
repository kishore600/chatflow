import { test, expect, chromium, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Reloading or updating the extension leaves the old content script running in open tabs, where
// every chrome.* call throws "Extension context invalidated". It must stop quietly instead of
// spamming the page's console (seen on chatgpt.com, 2026-12-06).
const here = dirname(fileURLToPath(import.meta.url));
const extensionPath = resolve(here, "../../apps/extension/dist");
const URL = "https://chatgpt.com/c/6b12fd8e-7cdc-83ec-af83-1c6b03c31454";
const fixture = readFileSync(resolve(here, "../adapter-fixtures/chatgpt/app-shell-conversation.html"), "utf8");

let context: BrowserContext;
let worker: Worker;
let tab: Page;
const errors: string[] = [];

test.beforeAll(async () => {
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    viewport: { width: 1100, height: 800 },
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  await context.route(URL, (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><html><body>${fixture}</body></html>` }),
  );
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await expect.poll(() => context.pages().some((p) => p.url().includes("onboarding.html"))).toBe(true);
  for (const p of context.pages()) if (p.url().includes("onboarding.html")) await p.close();
  tab = await context.newPage();
  tab.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  tab.on("pageerror", (e) => errors.push(e.message));
});

test.afterAll(async () => {
  await context?.close();
});

test("an extension reload leaves open tabs quiet", async () => {
  await tab.goto(URL);
  await tab.bringToFront();
  // Attached and reporting before the reload.
  await expect
    .poll(async () =>
      worker.evaluate(async () => {
        // No "tabs" permission: ask every active tab; only ours has a content script.
        for (const t of await chrome.tabs.query({ active: true })) {
          try {
            const r = (await chrome.tabs.sendMessage(t.id!, { type: "GET_STATUS" })) as { payload?: { questionCount?: number } };
            if (r?.payload) return r.payload.questionCount ?? 0;
          } catch {
            /* no content script in this tab */
          }
        }
        return 0;
      }),
    )
    .toBe(2);

  // Reload the extension under the open tab (as chrome://extensions ↻ does).
  await worker.evaluate(() => chrome.runtime.reload()).catch(() => undefined);
  await tab.waitForTimeout(1500);

  // Everything that used to hit chrome.* from the orphaned script: focus/visibility reports,
  // scrolling, the keyboard shortcut, and a navigation (attach retries).
  await tab.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    document.querySelector<HTMLElement>(".thread-scroll-container")?.scrollBy(0, 300);
    history.pushState({}, "", location.pathname + "#moved");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await tab.keyboard.press("Alt+Shift+ArrowDown");
  await tab.waitForTimeout(6500); // past the last attach retry and report throttle

  expect(errors.filter((e) => /Extension context invalidated/i.test(e))).toEqual([]);
});
