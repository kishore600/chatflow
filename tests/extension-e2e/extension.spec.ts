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
  // First install opens the onboarding tab; close it so the chat page is the active tab.
  const onboarding =
    context.pages().find((p) => p.url().includes("onboarding.html")) ??
    (await context.waitForEvent("page", { timeout: 5_000 }).catch(() => null));
  await onboarding?.waitForLoadState().catch(() => undefined);
  await onboarding?.close();
  page = await context.newPage();
  await page.goto(URL);
  await page.bringToFront();
});

test.afterAll(async () => {
  await context?.close();
});

type Response = { ok: true; payload: unknown } | { ok: false; error: { code: string; message: string } };

/** Send a DesktopCommand to the content script the same way the popup and desktop do. */
async function sendRaw(cmd: object): Promise<Response | null> {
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

/** The payload of a successful response (null on failure). */
async function send(cmd: object) {
  const res = await sendRaw(cmd);
  return res?.ok ? res.payload : null;
}

const storedBookmarks = () =>
  worker.evaluate(async () => ((await chrome.storage.local.get("bookmarks")).bookmarks ?? []) as { id: string; kind: string; messageKey: string; label?: string; platform: string; conversationPath?: string; anchor?: { messageOrdinal?: number } }[]);

test("content script attaches and detects the conversation", async () => {
  await expect.poll(async () => (await send({ type: "GET_STATUS" })) as Record<string, unknown>).toMatchObject({
    platform: "chatgpt",
    attached: true,
    adapterStatus: "ready",
    questionCount: 12,
    mode: "manual",
    followPaused: false,
    conversationKey: expect.any(String),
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

test("BOOKMARK_CURRENT stores a bookmark and JUMP_TO_BOOKMARK returns to it after scrolling away", async () => {
  await send({ type: "SET_READING_MODE", mode: "manual" });
  // Read answer 4 (index 3).
  const topOf = (id: string) => page.evaluate((i) => document.getElementById(i)!.getBoundingClientRect().top, id);
  await page.evaluate(() => {
    const s = document.getElementById("scroller")!;
    const target = document.getElementById("a3p2")!;
    s.scrollTop += target.getBoundingClientRect().top - s.getBoundingClientRect().top - 120;
  });
  await page.waitForTimeout(200);
  const before = await topOf("a3p2");

  const created = (await sendRaw({ type: "BOOKMARK_CURRENT" })) as { ok: true; payload: { id: string; messageKey: string; kind: string; conversationPath: string; label: string } };
  expect(created.ok).toBe(true);
  expect(created.payload).toMatchObject({ platform: "chatgpt", conversationPath: "/c/e2e-conversation" });
  expect(created.payload.label.length).toBeLessThanOrEqual(120);
  const stored = await storedBookmarks();
  expect(stored.map((b) => b.id)).toContain(created.payload.id);
  expect(stored.find((b) => b.id === created.payload.id)?.anchor?.messageOrdinal).toBeGreaterThanOrEqual(0);

  // Scroll far away, then jump back.
  await page.evaluate(() => (document.getElementById("scroller")!.scrollTop = 0));
  await page.waitForTimeout(200);
  expect(Math.abs((await topOf("a3p2")) - before)).toBeGreaterThan(300);

  const jumped = await sendRaw({ type: "JUMP_TO_BOOKMARK", bookmarkId: created.payload.id });
  expect(jumped?.ok).toBe(true);
  await page.waitForTimeout(400);
  // The bookmarked message (the one at the reading line) is now back near the top of the viewport.
  const { msgTop, viewTop } = await page.evaluate((key) => {
    const msg = document.querySelector(`[data-message-id="${key}"]`)!;
    return { msgTop: msg.getBoundingClientRect().top, viewTop: document.getElementById("scroller")!.getBoundingClientRect().top };
  }, created.payload.messageKey);
  expect(msgTop - viewTop).toBeLessThan(250);
  expect(msgTop - viewTop).toBeGreaterThan(-50);
});

test("JUMP_TO_BOOKMARK with an unknown message falls back by ordinal and reports not-found without one", async () => {
  const b = await worker.evaluate(async () => {
    const mk = (messageKey: string, anchor?: object) => ({
      id: `fake-${messageKey}`,
      kind: "question",
      platform: "chatgpt",
      conversationKey: "",
      messageKey,
      createdAt: Date.now(),
      ...(anchor ? { anchor } : {}),
    });
    const status = await (async () => {
      for (const tab of await chrome.tabs.query({ active: true })) {
        try {
          const r = await chrome.tabs.sendMessage(tab.id!, { type: "GET_STATUS" });
          if (r?.ok) return r.payload as { conversationKey: string };
        } catch {
          /* ignore */
        }
      }
      return null;
    })();
    const key = status!.conversationKey;
    const list = [
      { ...mk("gone-1", { viewportOffset: 0, messageOrdinal: 4 }), conversationKey: key },
      { ...mk("gone-2"), conversationKey: key },
    ];
    await chrome.storage.local.set({ bookmarks: list });
    return list.map((x) => x.id);
  });
  await page.evaluate(() => (document.getElementById("scroller")!.scrollTop = 0));
  const withOrdinal = await sendRaw({ type: "JUMP_TO_BOOKMARK", bookmarkId: b[0]! });
  expect(withOrdinal?.ok).toBe(true);
  const without = await sendRaw({ type: "JUMP_TO_BOOKMARK", bookmarkId: b[1]! });
  expect(without).toMatchObject({ ok: false, error: { code: "not-found" } });
});

test("FOCUS_COMPOSER focuses the composer without typing or submitting", async () => {
  let submitted = false;
  await page.exposeFunction("__onSubmit2", () => (submitted = true));
  await page.evaluate(() => document.querySelector("form")!.addEventListener("submit", () => (window as unknown as { __onSubmit2: () => void }).__onSubmit2()));
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  expect(await send({ type: "FOCUS_COMPOSER" })).toEqual({ focused: true });
  const state = await page.evaluate(() => ({
    activeId: document.activeElement?.id,
    text: document.getElementById("prompt-textarea")!.textContent,
  }));
  expect(state).toEqual({ activeId: "prompt-textarea", text: "" });
  expect(submitted).toBe(false);
});

test("invalid or dangerous commands are rejected by the content script", async () => {
  expect(await sendRaw({ type: "TYPE_TEXT", text: "hello" })).toBeNull();
  expect(await sendRaw({ type: "FOCUS_COMPOSER", text: "hello" })).toBeNull();
  expect(await sendRaw({ type: "SET_READING_MODE", mode: "bogus" })).toBeNull();
});

test("onboarding and options pages load and options lists the platforms", async () => {
  const id = new globalThis.URL(worker.url()).host;
  const options = await context.newPage();
  await options.goto(`chrome-extension://${id}/options.html`);
  await expect(options.getByRole("heading", { name: "Supported platforms" })).toBeVisible();
  await expect(options.locator("#platforms li")).toHaveCount(4);
  await expect(options.getByRole("heading", { name: "Keyboard shortcuts" })).toBeVisible();
  await options.close();

  const onboarding = await context.newPage();
  await onboarding.goto(`chrome-extension://${id}/onboarding.html`);
  await expect(onboarding.getByRole("heading", { name: "Welcome to ChatFlow" })).toBeVisible();
  await onboarding.getByRole("button", { name: "Finish" }).click();
  await expect.poll(() => worker.evaluate(async () => ((await chrome.storage.local.get("settings")).settings as { onboardingComplete?: boolean } | undefined)?.onboardingComplete)).toBe(true);
  await onboarding.close();
  await page.bringToFront();
});
