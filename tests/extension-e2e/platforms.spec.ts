import { test, expect, chromium, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The built extension picks the right adapter on each supported site and detects the conversation.
// Pages are the synthetic adapter fixtures served at the real hostnames through request
// interception; nothing reaches the real sites. (Real-site selectors still need manual checks.)
const here = dirname(fileURLToPath(import.meta.url));
const extensionPath = resolve(here, "../../apps/extension/dist");
const fixture = (name: string) => readFileSync(resolve(here, "../adapter-fixtures", name), "utf8");

const PLATFORMS = [
  { id: "chatgpt", url: "https://chatgpt.com/c/11111111-aaaa-bbbb-cccc-000000000001", file: "chatgpt/normal-conversation.html" },
  { id: "claude", url: "https://claude.ai/chat/22222222-aaaa-bbbb-cccc-000000000002", file: "claude/normal-conversation.html" },
  { id: "gemini", url: "https://gemini.google.com/app/3f2a9c1d7e8b4a60", file: "gemini/normal-conversation.html" },
  { id: "notebooklm", url: "https://notebooklm.google.com/notebook/4a4a4a4a-bbbb-cccc-dddd-eeeeeeeeeeee", file: "notebooklm/normal-conversation.html" },
] as const;

function page(body: string): string {
  return `<!doctype html><html><head><title>Fixture</title><style>
    body{margin:0;font:16px/1.5 sans-serif} #scroller,.chat-panel-content{height:420px;overflow-y:auto}
  </style></head><body>${body}</body></html>`;
}

let context: BrowserContext;
let worker: Worker;
let tab: Page;

async function send(cmd: object): Promise<{ ok: boolean; payload?: unknown; error?: { code: string } } | null> {
  return worker.evaluate(async (c) => {
    for (const t of await chrome.tabs.query({ active: true })) {
      try {
        const res = await chrome.tabs.sendMessage(t.id!, c);
        if (res) return res;
      } catch {
        /* no content script in this tab */
      }
    }
    return null;
  }, cmd);
}

test.beforeAll(async () => {
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    viewport: { width: 1100, height: 800 },
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  for (const p of PLATFORMS) {
    const host = new URL(p.url).origin;
    await context.route(`${host}/**`, (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: page(fixture(p.file)) }),
    );
  }
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await expect.poll(() => context.pages().some((p) => p.url().includes("onboarding.html"))).toBe(true);
  for (const p of context.pages()) if (p.url().includes("onboarding.html")) await p.close();
  tab = await context.newPage();
});

test.afterAll(async () => {
  await context?.close();
});

for (const p of PLATFORMS) {
  test(`${p.id}: the right adapter attaches and lists the questions`, async () => {
    await tab.goto(p.url);
    await tab.bringToFront();
    await expect
      .poll(async () => {
        const res = await send({ type: "GET_STATUS" });
        const s = res?.payload as { platform?: string; attached?: boolean; questionCount?: number } | undefined;
        return s ? `${s.platform}:${s.attached}:${(s.questionCount ?? 0) > 0}` : null;
      }, { timeout: 10_000 })
      .toBe(`${p.id}:true:true`);

    const index = (await send({ type: "GET_CONVERSATION_INDEX" }))?.payload as {
      platform: string;
      questions: { key: string; label: string }[];
    };
    expect(index.platform).toBe(p.id);
    expect(index.questions.length).toBeGreaterThan(0);
    for (const q of index.questions) expect(q.label.length).toBeLessThanOrEqual(160);
    // NotebookLM: text from the sources/studio panes must never be treated as chat.
    expect(JSON.stringify(index)).not.toContain("DECOY");

    // Navigation and modes work through the same adapter.
    const jump = await send({ type: "JUMP_TO_MESSAGE", messageKey: index.questions[0]!.key });
    expect(jump?.ok).toBe(true);
    const lock = await send({ type: "SET_READING_MODE", mode: "lock" });
    expect((lock?.payload as { mode: string }).mode).toBe("lock");
    await send({ type: "SET_READING_MODE", mode: "manual" });
  });
}
