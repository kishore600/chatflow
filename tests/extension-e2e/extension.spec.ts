import { test, expect, chromium, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// Smoke test for the built extension against a synthetic ChatGPT-shaped page served at a
// chatgpt.com URL via request interception. Nothing is sent to the real site.
const here = dirname(fileURLToPath(import.meta.url));
const extensionPath = resolve(here, "../../apps/extension/dist");
const URL = "https://chatgpt.com/c/e2e-conversation";

function syntheticConversation(turns: number): string {
  const parts: string[] = [];
  for (let i = 0; i < turns; i++) {
    parts.push(`<article data-testid="conversation-turn-${2 * i + 1}">
      <div data-message-author-role="user" data-message-id="u-${i}"><div class="whitespace-pre-wrap">Question number ${i + 1} about scrolling</div></div></article>`);
    const paras = Array.from({ length: 8 }, (_, p) => `<p id="a${i}p${p}">Answer ${i + 1} paragraph ${p + 1}. ${"Lorem ipsum dolor sit amet. ".repeat(6)}</p>`).join("");
    parts.push(`<article data-testid="conversation-turn-${2 * i + 2}">
      <div data-message-author-role="assistant" data-message-id="a-${i}"><div class="markdown prose">${paras}</div></div></article>`);
  }
  return `<!doctype html><html><head><style>
    body{margin:0;font:16px/1.5 sans-serif} main{height:100vh;display:flex;flex-direction:column}
    #scroller{flex:1;overflow-y:auto;overflow-anchor:none} /* disable Chrome native scroll anchoring so ChatFlow is what is tested */ #thread{max-width:720px;margin:0 auto;padding:16px}
    </style></head><body><main><div id="scroller"><div id="thread">${parts.join("")}</div></div>
    <form><div id="prompt-textarea" contenteditable="true"></div><button data-testid="send-button" type="button">Send</button></form>
    </main></body></html>`;
}

let context: BrowserContext;
let worker: Worker;
let page: Page;

test.beforeAll(async () => {
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    viewport: { width: 1100, height: 800 },
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  await context.route("https://chatgpt.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: syntheticConversation(12) }),
  );
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  page = await context.newPage();
  await page.goto(URL);
  await page.bringToFront();
});

test.afterAll(async () => {
  await context?.close();
});

/** Send a command to the content script the same way the popup does. */
async function send(cmd: object) {
  return worker.evaluate(async (c) => {
    // The extension has no "tabs" permission, so it can't filter by URL; try each active tab.
    for (const tab of await chrome.tabs.query({ active: true })) {
      try {
        const res = await chrome.tabs.sendMessage(tab.id!, c);
        if (res) return res;
      } catch {
        /* no content script in this tab */
      }
    }
    return null;
  }, cmd);
}

test("content script attaches and detects the conversation", async () => {
  await expect.poll(async () => (await send({ type: "GET_STATUS" })) as Record<string, unknown>).toMatchObject({
    platform: "chatgpt",
    attached: true,
    adapterStatus: "ready",
    questionCount: 12,
    mode: "manual",
  });
  await expect(page.locator("chatflow-navigator")).toHaveCount(1);
});

test("Reading Lock keeps the reading block in place when content is inserted above it", async () => {
  // Scroll so answer 6 paragraph 4 sits near the top of the scroller.
  await page.evaluate(() => {
    const s = document.getElementById("scroller")!;
    const target = document.getElementById("a5p3")!;
    s.scrollTop += target.getBoundingClientRect().top - s.getBoundingClientRect().top - 60;
  });
  const before = await page.evaluate(() => document.getElementById("a5p3")!.getBoundingClientRect().top);

  const status = (await send({ type: "SET_READING_MODE", mode: "lock" })) as { mode: string };
  expect(status.mode).toBe("lock");

  // Simulate a re-render growing earlier content (e.g. an image loading in answer 2).
  await page.evaluate(() => {
    const p = document.createElement("div");
    p.style.height = "900px";
    document.getElementById("a1p0")!.before(p);
  });
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => document.getElementById("a5p3")!.getBoundingClientRect().top);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(6);
});

test("Manual mode does not correct; jump to latest reaches the bottom", async () => {
  await send({ type: "SET_READING_MODE", mode: "manual" });
  const before = await page.evaluate(() => document.getElementById("a5p3")!.getBoundingClientRect().top);
  await page.evaluate(() => {
    const p = document.createElement("div");
    p.style.height = "500px";
    document.getElementById("a1p0")!.before(p);
  });
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => document.getElementById("a5p3")!.getBoundingClientRect().top);
  expect(after - before).toBeGreaterThan(400);

  await send({ type: "JUMP_TO_LATEST" });
  // The engine brings the latest message's bottom into view (not the container's padding end).
  const { msgBottom, viewBottom } = await page.evaluate(() => {
    const s = document.getElementById("scroller")!;
    const latest = document.querySelector('[data-message-id="a-11"]')!;
    return { msgBottom: latest.getBoundingClientRect().bottom, viewBottom: s.getBoundingClientRect().bottom };
  });
  expect(msgBottom).toBeLessThanOrEqual(viewBottom + 1);
  expect(viewBottom - msgBottom).toBeLessThan(80);
});

test("composer is never submitted by ChatFlow commands", async () => {
  let submitted = false;
  await page.exposeFunction("__onSubmit", () => (submitted = true));
  await page.evaluate(() => document.querySelector("form")!.addEventListener("submit", () => (window as unknown as { __onSubmit: () => void }).__onSubmit()));
  for (const type of ["TOGGLE_READING_LOCK", "TOGGLE_NAVIGATOR", "JUMP_TO_LATEST", "TOGGLE_NAVIGATOR"]) await send({ type });
  expect(submitted).toBe(false);
});
