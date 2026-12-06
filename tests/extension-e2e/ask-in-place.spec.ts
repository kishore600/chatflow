import {
  test,
  expect,
  chromium,
  type BrowserContext,
  type CDPSession,
  type Page,
  type Worker,
} from "@playwright/test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Ask in place, end to end, on a page shaped like signed-in chatgpt.com (app shell). Like the real
// site, sending a message scrolls to the bottom and keeps scrolling while the answer streams: the
// reader's place must survive that, and Read / Back must move between the passage and its follow-up.
// ChatFlow's UI lives in closed shadow roots; the test finds it through the DevTools protocol
// (DOM.getDocument with pierce) and clicks it with the real mouse.
const here = dirname(fileURLToPath(import.meta.url));
const extensionPath = resolve(here, "../../apps/extension/dist");
const URL = "https://chatgpt.com/c/a5a5a5a5-0000-4000-8000-000000000000";
const TURNS = 4;
const PARAS = 8;

const html = `<!doctype html><html><head><title>Ask in place</title><style>
  body{margin:0;font:16px/1.5 sans-serif}
  header{position:fixed;top:0;left:0;right:0;height:52px;background:#fff;z-index:2}
  .thread-scroll-container{position:fixed;top:0;bottom:90px;left:0;right:0;overflow-y:auto;padding-top:52px}
  [data-turn]{max-width:720px;margin:0 auto;padding:12px 0;border-bottom:1px solid #ddd}
  [data-user-message-bubble]{white-space:pre-wrap;background:#f2f2f2;padding:8px;border-radius:8px}
  p{margin:0 0 14px}
  form{position:fixed;bottom:0;left:0;right:0;height:90px;display:flex;gap:8px;padding:8px;box-sizing:border-box;background:#fff}
  .ProseMirror{flex:1;border:1px solid #999;padding:6px;overflow:auto}
  .ProseMirror p{margin:0}
</style></head><body>
<header>Ask in place</header>
<main>
  <div class="thread-scroll-container" role="region"><div data-rail-chat-transcript="true" id="turns"></div></div>
  <form data-chatgpt-composer=""><div class="ProseMirror" contenteditable="true"><p><br></p></div><button type="button" id="send">Send</button></form>
</main>
<script>
  const id = (i, k) => k + String(i).padStart(7, "0") + "-0000-4000-8000-000000000000";
  const turns = document.getElementById("turns");
  const sc = document.querySelector(".thread-scroll-container");
  const ed = document.querySelector(".ProseMirror");
  window.__sent = [];
  function addTurn(i, question, paras, state) {
    const t = document.createElement("div");
    t.dataset.turn = String(i);
    t.innerHTML = '<div data-talvt-turn-state="' + state + '">' +
      '<div data-accepted-prompt-id="' + id(i, "1") + '"><div data-user-message-bubble=""></div></div>' +
      '<div data-chatgpt-assistant-response=""><div data-response-body="' + id(i, "2") + '"><div data-dil-response=""></div></div></div></div>';
    t.querySelector("[data-user-message-bubble]").textContent = question;
    const body = t.querySelector("[data-dil-response]");
    for (const p of paras) body.insertAdjacentHTML("beforeend", "<p>" + p + "</p>");
    turns.append(t);
    return t;
  }
  const para = (i, j) => "Answer " + i + ", paragraph " + j + ". " + "Some reasoning about the topic that goes on for a while. ".repeat(4);
  for (let i = 1; i <= ${TURNS}; i++) addTurn(i, "Question " + i, Array.from({ length: ${PARAS} }, (_, j) => para(i, j + 1)), "complete");
  sc.scrollTop = sc.scrollHeight;

  // ProseMirror-like: handles paste itself, one paragraph per line.
  ed.addEventListener("paste", (e) => {
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    if (ed.textContent === "") ed.replaceChildren();
    for (const line of text.split("\\n")) {
      const p = document.createElement("p");
      if (line) p.textContent = line; else p.append(document.createElement("br"));
      ed.append(p);
    }
    const r = document.createRange();
    r.selectNodeContents(ed.lastElementChild);
    r.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });

  // The user's Send: empties the box, adds the turn, then auto-scrolls while the answer streams.
  document.getElementById("send").addEventListener("click", () => {
    const text = ed.innerText.replace(/\\n\\n/g, "\\n").trim();
    if (!text) return;
    window.__sent.push(text);
    ed.replaceChildren(Object.assign(document.createElement("p"), { innerHTML: "<br>" }));
    const n = turns.children.length + 1;
    const t = addTurn(n, text, [], "streaming");
    const body = t.querySelector("[data-dil-response]");
    sc.scrollTop = sc.scrollHeight;
    let k = 0;
    const timer = setInterval(() => {
      k++;
      body.insertAdjacentHTML("beforeend", "<p>" + para(n, k) + "</p>");
      sc.scrollTop = sc.scrollHeight;
      if (k === 6) {
        clearInterval(timer);
        t.firstElementChild.setAttribute("data-talvt-turn-state", "complete");
      }
    }, 150);
  });
</script></body></html>`;

let context: BrowserContext;
let worker: Worker;
let tab: Page;
let cdp: CDPSession;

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
const mode = async () => (await send<{ mode: string }>({ type: "GET_STATUS" }))?.payload?.mode;
const labels = async () =>
  (
    (await send<{ questions: { label?: string }[] }>({ type: "GET_CONVERSATION_INDEX" }))?.payload
      ?.questions ?? []
  ).map((q) => q.label);

interface Found {
  x: number;
  y: number;
  text: string;
  shown: boolean;
}

/** Elements matching `selector` inside the closed shadow root of `hostTag`. */
async function inShadow(hostTag: string, selector: string): Promise<Found[]> {
  const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
  type N = { nodeName: string; nodeId: number; children?: N[]; shadowRoots?: N[] };
  const find = (n: N): N | null => {
    if (n.nodeName === hostTag.toUpperCase()) return n;
    for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) {
      const f = find(c);
      if (f) return f;
    }
    return null;
  };
  const host = find(root as N);
  const shadow = host?.shadowRoots?.[0];
  if (!shadow) return [];
  const { nodeIds } = await cdp.send("DOM.querySelectorAll", { nodeId: shadow.nodeId, selector });
  const out: Found[] = [];
  for (const nodeId of nodeIds) {
    const { object } = await cdp.send("DOM.resolveNode", { nodeId });
    const { result } = await cdp.send("Runtime.callFunctionOn", {
      objectId: object.objectId!,
      returnByValue: true,
      functionDeclaration: `function () {
        const r = this.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, text: this.textContent, shown: r.width > 0 && !this.closest("[hidden]") };
      }`,
    });
    out.push(result.value as Found);
  }
  return out;
}
const shown = async (selector: string, host = "chatflow-ask") =>
  (await inShadow(host, selector)).filter((f) => f.shown);
async function clickInShadow(selector: string, text?: string) {
  const all = await shown(selector);
  const target = text ? all.find((f) => f.text.includes(text)) : all[0];
  expect(target, `${selector} ${text ?? ""}`).toBeTruthy();
  await tab.mouse.click(target!.x, target!.y);
}

/** ASK_SHOTS=<dir> saves screenshots of each step (for docs and visual checks). */
const shot = async (name: string) => {
  if (process.env.ASK_SHOTS)
    await tab.screenshot({ path: resolve(process.env.ASK_SHOTS, `${name}.png`) });
};

const paragraph = (turn: number, n: number) =>
  `[data-turn="${turn}"] [data-dil-response] p:nth-of-type(${n})`;
/**
 * Where an element is in the next painted frame. The page's own scroll and Reading Lock's
 * correction happen in the same frame (scroll event, then animation-frame callbacks, then paint),
 * so a read between the two would see a position the reader never sees.
 */
const topOf = (sel: string) =>
  tab.evaluate(
    (s) =>
      new Promise<number>((done) =>
        requestAnimationFrame(() =>
          setTimeout(() => done(document.querySelector(s)!.getBoundingClientRect().top), 0),
        ),
      ),
    sel,
  );
const sentCount = () =>
  tab.evaluate(() => (window as unknown as { __sent: string[] }).__sent.length);
const composerText = () =>
  tab.evaluate(() => (document.querySelector(".ProseMirror") as HTMLElement).innerText);

test.beforeAll(async () => {
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    viewport: { width: 1200, height: 800 },
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  await context.route(URL, (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: html }),
  );
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await expect
    .poll(() => context.pages().some((p) => p.url().includes("onboarding.html")))
    .toBe(true);
  for (const p of context.pages()) if (p.url().includes("onboarding.html")) await p.close();
  tab = await context.newPage();
  await tab.goto(URL);
  await tab.bringToFront();
  cdp = await context.newCDPSession(tab);
  await expect.poll(async () => (await labels()).length).toBe(TURNS);
});

test.afterAll(async () => {
  await context?.close();
});

test("select, ask, hold through the answer, read it, and come back", async () => {
  // Read the middle of answer 2, with question 2 scrolled off the top.
  const target = paragraph(2, 4);
  await tab.evaluate((s) => {
    const sc = document.querySelector(".thread-scroll-container")!;
    sc.scrollTop += document.querySelector(s)!.getBoundingClientRect().top - 260;
  }, target);
  await tab.waitForTimeout(300);

  // The context strip names the question and paragraph being read.
  await expect
    .poll(async () => (await shown(".strip"))[0]?.text ?? "")
    .toMatch(/Reading answer to Q2 “Question 2”.*paragraph \d of 8/);

  // Select the paragraph: the toolbar appears below it.
  await tab.locator(target).click({ clickCount: 3 });
  await expect.poll(async () => (await shown(".toolbar")).length).toBe(1);
  expect((await shown(".toolbar"))[0]!.text).toContain("Ask about this");
  await shot("1-select");
  await clickInShadow(".toolbar button.primary");

  // The quote is drafted in the chat box, focused, and nothing was sent.
  await expect.poll(composerText).toContain("> Answer 2, paragraph 4.");
  expect(await tab.evaluate(() => document.activeElement?.closest(".ProseMirror") !== null)).toBe(
    true,
  );
  expect(await sentCount()).toBe(0);
  expect(await mode()).toBe("lock");
  await expect
    .poll(async () => (await shown(".pill"))[0]?.text ?? "")
    .toContain("Holding your place while you ask");

  // The user finishes the question and sends it themselves.
  await tab.keyboard.type("Why is that?");
  await shot("2-drafting");
  const placeBefore = await topOf(target);
  await tab.click("#send");
  await expect.poll(async () => (await labels()).length).toBe(TURNS + 1);

  // While the answer streams (and the page keeps scrolling to the bottom), the paragraph stays put.
  await expect
    .poll(async () => (await shown(".pill"))[0]?.text ?? "")
    .toContain("Answering your follow-up");
  await shot("3-answering");
  for (let i = 0; i < 6; i++) {
    await tab.waitForTimeout(150);
    expect(Math.abs((await topOf(target)) - placeBefore)).toBeLessThanOrEqual(6);
  }
  await expect
    .poll(async () => (await shown(".pill"))[0]?.text ?? "", { timeout: 5000 })
    .toContain("Follow-up answered");
  expect(Math.abs((await topOf(target)) - placeBefore)).toBeLessThanOrEqual(6);
  await shot("4-answered");

  // The follow-up is labelled by the user's words, nested under question 2 at paragraph 4.
  expect((await labels()).at(-1)).toMatch(/^Why is that\? “Answer 2, paragraph 4\./);
  const nested = await shown("li.follow", "chatflow-navigator");
  expect(nested).toHaveLength(1);
  expect(nested[0]!.text).toContain("from Q2 · ¶4");
  // The paragraph carries a marker: one follow-up asked about it.
  expect((await shown(".marker.passage")).map((m) => m.text)).toEqual(["1"]);

  // Read ↓ goes to the follow-up; Back to your place appears.
  await clickInShadow(".pill button.act", "Read");
  await expect
    .poll(() =>
      tab.evaluate(() => {
        const r = document
          .querySelector('[data-turn="5"] [data-user-message-bubble]')!
          .getBoundingClientRect();
        return r.top >= 0 && r.bottom <= 710;
      }),
    )
    .toBe(true);
  await expect.poll(async () => (await shown(".back")).length).toBe(1);
  // The follow-up's own marker points back to where it came from.
  expect((await shown(".marker.followup"))[0]?.text).toBe("↖ from Q2 · ¶4");
  await shot("5-reading");

  // Alt+Shift+Backspace returns to the paragraph, where it was, and stops holding.
  await tab.mouse.click(600, 20); // the page header: out of the chat box
  await tab.keyboard.press("Alt+Shift+Backspace");
  await expect
    .poll(async () => Math.abs((await topOf(target)) - placeBefore))
    .toBeLessThanOrEqual(6);
  await expect.poll(async () => (await shown(".back")).length).toBe(0);
  expect(await mode()).toBe("manual");
  await tab.waitForTimeout(200);
  await shot("6-back");
  // Exactly one message was sent, by the user.
  expect(await sentCount()).toBe(1);
});

test("Alt+Shift+A quotes the paragraph being read; stop holding lets go", async () => {
  const target = paragraph(3, 5);
  await tab.evaluate((s) => {
    const sc = document.querySelector(".thread-scroll-container")!;
    sc.scrollTop += document.querySelector(s)!.getBoundingClientRect().top - 140;
  }, target);
  await tab.waitForTimeout(300);
  const sent = await sentCount();
  await tab.mouse.click(600, 20);
  await tab.keyboard.press("Alt+Shift+A");
  await expect.poll(composerText).toMatch(/> Answer 3, paragraph \d\./);
  expect(await mode()).toBe("lock");
  await expect
    .poll(async () => (await shown(".pill"))[0]?.text ?? "")
    .toContain("Holding your place");

  // Changed their mind: × lets go, back to the mode from before. The draft stays for them to clear.
  await clickInShadow(".pill button.x");
  await expect.poll(async () => (await shown(".pill")).length).toBe(0);
  expect(await mode()).toBe("manual");
  expect(await sentCount()).toBe(sent);
  await tab.waitForTimeout(150); // a person clears the box, not within the same moment
  await tab.evaluate(() =>
    document.querySelector(".ProseMirror")!.replaceChildren(document.createElement("p")),
  );
  await tab.mouse.click(600, 20);
});

test("focusing the chat box while scrolled up holds the place; leaving it empty lets go", async () => {
  const scrollTo = (sel: string) =>
    tab.evaluate((s) => {
      const sc = document.querySelector(".thread-scroll-container")!;
      sc.scrollTop += document.querySelector(s)!.getBoundingClientRect().top - 200;
    }, sel);
  await tab.mouse.click(600, 20); // start outside the chat box
  await scrollTo(paragraph(1, 3));
  await tab.waitForTimeout(300);
  await tab.click(".ProseMirror");
  await expect
    .poll(async () => (await shown(".pill"))[0]?.text ?? "")
    .toContain("Holding your place");
  expect(await mode()).toBe("lock");
  await tab.mouse.click(600, 20);
  await expect.poll(async () => (await shown(".pill")).length).toBe(0);
  expect(await mode()).toBe("manual");

  // Cursor already in the box (no focus event): scrolling up and typing holds the place too.
  await tab.evaluate(() => {
    const sc = document.querySelector(".thread-scroll-container")!;
    sc.scrollTop = sc.scrollHeight;
  });
  await tab.click(".ProseMirror");
  await tab.waitForTimeout(300);
  expect((await shown(".pill")).length).toBe(0); // at the bottom: nothing to hold
  await scrollTo(paragraph(2, 2));
  await tab.waitForTimeout(300);
  await tab.keyboard.type("Hmm");
  await expect
    .poll(async () => (await shown(".pill"))[0]?.text ?? "")
    .toContain("Holding your place");

  // Deleting the draft is not sending: still holding, and leaving the empty box lets go.
  await tab.keyboard.press("ControlOrMeta+a");
  await tab.keyboard.press("Backspace");
  await tab.waitForTimeout(600);
  expect((await shown(".pill"))[0]?.text ?? "").toContain("Holding your place while you ask");
  await tab.mouse.click(600, 20);
  await expect.poll(async () => (await shown(".pill")).length).toBe(0);
  expect(await mode()).toBe("manual");
});
