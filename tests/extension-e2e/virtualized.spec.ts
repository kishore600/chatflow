import { test, expect, chromium, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Signed-in chatgpt.com unmounts turns far from the viewport (seen 2026-12-06). The navigator must
// keep every question it has seen, and jumping to one that is no longer on the page must bring it
// back. The page below imitates that app-shell layout with a tiny virtualizer (main world script).
const here = dirname(fileURLToPath(import.meta.url));
const extensionPath = resolve(here, "../../apps/extension/dist");
const URL = "https://chatgpt.com/c/7e7e7e7e-0000-4000-8000-000000000000";
const TURNS = 12;
const TURN_H = 420;

const html = `<!doctype html><html><head><title>Long chat</title><style>
  body{margin:0;font:16px/1.5 sans-serif}
  header{position:fixed;top:0;left:0;right:0;height:52px;background:#fff;z-index:2}
  .thread-scroll-container{position:fixed;top:0;bottom:60px;left:0;right:0;overflow-y:auto;padding-top:52px}
  [data-virtualized-turn]{height:${TURN_H}px;box-sizing:border-box;border-bottom:1px solid #ddd}
  form{position:fixed;bottom:0;left:0;right:0;height:60px}
</style></head><body>
<header>Long chat</header>
<main>
  <div class="thread-scroll-container" role="region">
    <div data-rail-chat-transcript="true"><div id="top"></div><div id="turns"></div><div id="bottom"></div></div>
  </div>
  <form data-chatgpt-composer=""><div class="ProseMirror" contenteditable="true"></div><button type="button" data-composer-voice-start=""></button></form>
</main>
<script>
  const N = ${TURNS}, H = ${TURN_H};
  const id = (i, k) => k + String(i).padStart(7, "0") + "-0000-4000-8000-000000000000";
  const turn = (i) => '<div data-virtualized-turn=""><div data-talvt-turn-state="complete">' +
    '<div data-accepted-prompt-id="' + id(i, "1") + '"><div data-user-message-bubble="">Question ' + (i + 1) + '</div></div>' +
    '<div data-chatgpt-assistant-response=""><div data-response-body="' + id(i, "2") + '"><div data-dil-response="">' +
    '<p>Answer ' + (i + 1) + ', first paragraph.</p><p>Second paragraph.</p><p>Third paragraph.</p></div></div></div></div></div>';
  const sc = document.querySelector(".thread-scroll-container");
  let range = "";
  function render() {
    const first = Math.max(0, Math.floor(sc.scrollTop / H) - 1);
    const last = Math.min(N - 1, Math.ceil((sc.scrollTop + sc.clientHeight) / H) + 1);
    if (range === first + ":" + last) return;
    range = first + ":" + last;
    document.getElementById("top").style.height = first * H + "px";
    document.getElementById("bottom").style.height = (N - 1 - last) * H + "px";
    let s = ""; for (let i = first; i <= last; i++) s += turn(i);
    document.getElementById("turns").innerHTML = s;
  }
  sc.addEventListener("scroll", () => requestAnimationFrame(render), { passive: true });
  render();
  sc.scrollTop = sc.scrollHeight; // chats open at the bottom
  render();
</script></body></html>`;

let context: BrowserContext;
let worker: Worker;
let tab: Page;

async function send<T>(cmd: object): Promise<{ ok: boolean; payload?: T } | null> {
  return worker.evaluate(async (c) => {
    for (const t of await chrome.tabs.query({ active: true })) {
      try {
        const r = await chrome.tabs.sendMessage(t.id!, c);
        if (r) return r;
      } catch {
        /* no content script */
      }
    }
    return null;
  }, cmd);
}
const labels = async () =>
  ((await send<{ questions: { label?: string }[] }>({ type: "GET_CONVERSATION_INDEX" }))?.payload?.questions ?? []).map((q) => q.label);
const mountedQuestions = () => tab.evaluate(() => document.querySelectorAll("[data-accepted-prompt-id]").length);
const scrollTop = () => tab.evaluate(() => document.querySelector(".thread-scroll-container")!.scrollTop);

test.beforeAll(async () => {
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    viewport: { width: 1000, height: 800 },
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  await context.route(URL, (route) => route.fulfill({ status: 200, contentType: "text/html", body: html }));
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await expect.poll(() => context.pages().some((p) => p.url().includes("onboarding.html"))).toBe(true);
  for (const p of context.pages()) if (p.url().includes("onboarding.html")) await p.close();
  tab = await context.newPage();
  await tab.goto(URL);
  await tab.bringToFront();
});

test.afterAll(async () => {
  await context?.close();
});

test("remembers questions the page unmounted, and jumps back to them", async () => {
  // Opens at the bottom: only the last few turns exist on the page.
  await expect.poll(async () => (await labels()).length).toBeGreaterThan(0);
  expect(await mountedQuestions()).toBeLessThan(TURNS);
  expect((await labels()).at(-1)).toBe(`Question ${TURNS}`);

  // Read upwards to the top; the list grows as earlier questions appear.
  for (let i = 0; i < 20; i++) {
    await tab.mouse.move(500, 400);
    await tab.mouse.wheel(0, -900);
    await tab.waitForTimeout(150);
  }
  await expect.poll(scrollTop).toBe(0);
  await expect.poll(labels).toEqual(Array.from({ length: TURNS }, (_, i) => `Question ${i + 1}`));
  // At the top the last questions are gone from the page but stay in the list.
  expect(await tab.evaluate(() => document.body.textContent!.includes(`Question 12`))).toBe(false);

  // Reading Lock on, then jump to the last question (not on the page): it is revealed and shown.
  await send({ type: "SET_READING_MODE", mode: "lock" });
  const index = await send<{ questions: { key: string }[] }>({ type: "GET_CONVERSATION_INDEX" });
  const last = index!.payload!.questions.at(-1)!.key;
  const res = await send<{ mode: string }>({ type: "JUMP_TO_MESSAGE", messageKey: last });
  expect(res?.ok).toBe(true);
  expect(res?.payload?.mode).toBe("lock");
  const box = await tab.evaluate((k) => {
    const el = document.querySelector(`[data-accepted-prompt-id="${k}"]`);
    const r = el?.getBoundingClientRect();
    return r ? { top: r.top, bottom: r.bottom } : null;
  }, last);
  expect(box).not.toBeNull();
  expect(box!.top).toBeGreaterThanOrEqual(0);
  expect(box!.bottom).toBeLessThanOrEqual(800);
  expect((await labels()).length).toBe(TURNS);

  // And back to the first one, also unmounted by now.
  const first = index!.payload!.questions[0]!.key;
  expect((await send({ type: "JUMP_TO_MESSAGE", messageKey: first }))?.ok).toBe(true);
  expect(await tab.evaluate((k) => !!document.querySelector(`[data-accepted-prompt-id="${k}"]`), first)).toBe(true);
});
