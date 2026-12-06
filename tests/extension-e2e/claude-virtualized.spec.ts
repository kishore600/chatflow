import { test, expect, chromium, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// claude.ai (signed in, 2026-12-06) keeps one slot element per message and renders only the slots
// near the viewport; the rest are empty placeholders with an estimated height, and the same element
// becomes the row when it renders. The navigator must list every question from the start, and
// jumping to one that isn't rendered must bring it in under the header. The page below imitates
// that with a tiny virtualizer (main world script). Placeholder heights are estimates, so rows
// change size when they render, as on the real site.
const here = dirname(fileURLToPath(import.meta.url));
const extensionPath = resolve(here, "../../apps/extension/dist");
const URL = "https://claude.ai/chat/44444444-0000-4000-8000-000000000004";
const QUESTIONS = 10;
const HEADER_H = 45;

const html = `<!doctype html><html><head><title>Long chat - Claude</title><style>
  body{margin:0;font:16px/1.5 sans-serif;height:100vh;overflow:hidden}
  main#main-content{position:relative;height:100vh}
  header{position:relative;z-index:6;height:${HEADER_H}px;background:#fff}
  [data-autoscroll-container]{position:absolute;inset:0;overflow-y:auto;padding-top:${HEADER_H}px;scroll-padding-top:${HEADER_H}px}
  .answer p{margin:0 0 16px}
  #composer{position:sticky;bottom:0;height:100px;background:#eee}
</style></head><body>
<main data-perf-region="main" role="presentation"></main>
<main id="main-content" data-testid="chat-column" data-holds-transcript="true">
  <header data-testid="chat-header" role="toolbar">Long chat</header>
  <div data-autoscroll-container="true">
    <div data-testid="transcript-list" role="feed"><div data-rocksteady-sizer="" id="sizer"></div></div>
    <div id="composer"><form style="position:sticky"><fieldset><div class="tiptap ProseMirror" contenteditable="true"></div>
      <button type="button" aria-label="Send message">Send</button></fieldset></form></div>
  </div>
</main>
<script>
  const N = ${QUESTIONS} * 2;
  const sc = document.querySelector("[data-autoscroll-container]");
  const sizer = document.getElementById("sizer");
  const slots = [];
  for (let i = 0; i < N; i++) { const d = document.createElement("div"); d.style.height = "150px"; sizer.appendChild(d); slots.push(d); }
  const row = (i) => i % 2 === 0
    ? '<article data-perf-row="human" data-of="u' + i + '"><div data-testid="user-message">Question ' + (i / 2 + 1) + '</div></article>'
    : '<article data-perf-row="assistant" data-of="a' + i + '"><div data-testid="assistant-message" data-is-streaming="false" class="answer">' +
      '<p>Answer ' + ((i + 1) / 2) + ', first paragraph.</p><p>Second paragraph.</p><p>Third paragraph.</p><p>Fourth paragraph.</p>' +
      '<p>Fifth paragraph.</p><p>Sixth paragraph.</p><p>Seventh paragraph.</p><p>Eighth paragraph.</p></div></article>';
  function render() {
    const top = sc.scrollTop, bottom = top + sc.clientHeight;
    slots.forEach((el, i) => {
      const near = el.offsetTop + el.offsetHeight > top - 200 && el.offsetTop < bottom + 200;
      const rendered = el.dataset.testid === "transcript-row";
      if (near && !rendered) {
        el.setAttribute("data-testid", "transcript-row");
        el.setAttribute("data-index", String(i));
        el.style.height = "";
        el.innerHTML = row(i);
      } else if (!near && rendered) {
        const h = el.offsetHeight;
        for (const a of Array.from(el.attributes)) el.removeAttribute(a.name);
        el.replaceChildren();
        el.style.height = h + "px";
      }
    });
  }
  sc.addEventListener("scroll", () => requestAnimationFrame(render), { passive: true });
  sc.scrollTop = sc.scrollHeight; // chats open at the bottom
  render();
  sc.scrollTop = sc.scrollHeight;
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
type Index = { questions: { key: string; label: string }[] };
const questions = async () => (await send<Index>({ type: "GET_CONVERSATION_INDEX" }))?.payload?.questions ?? [];
const renderedRows = () => tab.evaluate(() => document.querySelectorAll('[data-testid="transcript-row"]').length);
const rowBox = (index: number) =>
  tab.evaluate((i) => {
    const el = document.querySelector(`[data-testid="transcript-row"][data-index="${i}"]`);
    const r = el?.getBoundingClientRect();
    return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom) } : null;
  }, index);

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

test("lists every question from the start and jumps to ones the page hasn't rendered", async () => {
  // Opens at the bottom with only the last few messages rendered, yet every question is listed.
  await expect.poll(async () => (await questions()).length).toBe(QUESTIONS);
  expect(await renderedRows()).toBeLessThan(QUESTIONS * 2);
  const listed = await questions();
  expect(listed.at(-1)!.label).toBe(`Question ${QUESTIONS}`);
  expect(listed[0]!.label).toBe("(not loaded yet)");

  // Reading Lock on, then jump to the first question: it renders below the header (the first
  // message can't go higher than the top of the conversation).
  await send({ type: "SET_READING_MODE", mode: "lock" });
  const res = await send<{ mode: string }>({ type: "JUMP_TO_MESSAGE", messageKey: listed[0]!.key });
  expect(res?.ok).toBe(true);
  expect(res?.payload?.mode).toBe("lock");
  const box = await rowBox(0);
  expect(box).not.toBeNull();
  expect(box!.top).toBeGreaterThanOrEqual(HEADER_H - 1);
  expect(box!.top).toBeLessThan(HEADER_H + 120);
  await expect.poll(async () => (await questions())[0]!.label).toBe("Question 1");

  // A question in the middle, also not rendered from up here. The default "comfortable" position
  // puts it 15% of the viewport below the header.
  expect(await rowBox(10)).toBeNull();
  expect((await send({ type: "JUMP_TO_MESSAGE", messageKey: listed[5]!.key }))?.ok).toBe(true);
  const mid = await rowBox(10);
  expect(mid).not.toBeNull();
  const comfortable = HEADER_H + 0.15 * 800;
  expect(Math.abs(mid!.top - comfortable)).toBeLessThanOrEqual(4);

  // Questions seen once keep their words after the page unrenders them again.
  expect((await send({ type: "JUMP_TO_LATEST" }))?.ok).toBe(true);
  await expect.poll(() => rowBox(0)).toBeNull();
  await expect
    .poll(async () => (await questions()).map((q) => q.label).filter((l) => l === "Question 1" || l === "Question 6"))
    .toEqual(["Question 1", "Question 6"]);
  expect(await rowBox(10)).toBeNull();
});
