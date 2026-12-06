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

// Ask in place on a page shaped like signed-in gemini.google.com (2026-12-06). Two things the real
// site does that ChatGPT doesn't: its chat box (Quill) trims the end of pasted text, and a turn
// just sent has no id until the reply starts, then gets one (so its key changes). The draft must
// leave the caret on its own line, and the follow-up must still nest under the question it came from.
const here = dirname(fileURLToPath(import.meta.url));
const extensionPath = resolve(here, "../../apps/extension/dist");
const URL = "https://gemini.google.com/app/5a5a5a5a5a5a5a5a";
const TURNS = 3;
const PARAS = 6;

const html = `<!doctype html><html><head><title>Ask test - Google Gemini</title><style>
  body{margin:0;font:16px/1.5 sans-serif;height:100vh;overflow:hidden}
  infinite-scroller{display:block;position:fixed;top:0;bottom:110px;left:0;right:0;overflow-y:scroll}
  .conversation-container{max-width:720px;margin:0 auto;padding:12px 0;border-bottom:1px solid #ddd}
  .query-text{background:#f2f2f2;padding:8px}
  .query-text p{margin:0}
  .cdk-visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
  .markdown p{margin:0 0 14px}
  input-container{position:fixed;bottom:0;left:0;right:0;height:110px;display:flex;gap:8px;padding:8px;box-sizing:border-box;background:#fff}
  input-area-v2{flex:1;display:flex;gap:8px;align-items:flex-start}
  rich-textarea{flex:1;display:block;height:90px}
  .ql-editor{height:100%;box-sizing:border-box;border:1px solid #999;padding:6px;overflow:auto}
  .ql-editor p{margin:0}
</style></head><body>
<chat-window>
  <infinite-scroller data-test-id="chat-history-container" class="chat-history" id="turns"></infinite-scroller>
  <input-container><input-area-v2>
    <rich-textarea><div class="ql-editor textarea" contenteditable="true" role="textbox"><p><br></p></div></rich-textarea>
    <span id="btns"><button type="button" aria-label="Send message" id="send">Send</button></span>
  </input-area-v2></input-container>
</chat-window>
<script>
  const turns = document.getElementById("turns");
  const ed = document.querySelector(".ql-editor");
  window.__sent = [];
  const cid = (i) => "c" + String(i).padStart(15, "0");
  function addTurn(id, lines, paras) {
    const c = document.createElement("div");
    c.className = "conversation-container";
    if (id) c.id = id;
    c.innerHTML = '<user-query><user-query-content><div class="query-text"><span class="cdk-visually-hidden">You said</span></div></user-query-content></user-query>' +
      '<model-response><message-content><div class="markdown"></div></message-content></model-response>';
    // Like Gemini: one <p> per line of the message.
    const q = c.querySelector(".query-text");
    for (const line of lines) {
      const p = document.createElement("p");
      p.className = "query-text-line";
      if (line) p.textContent = line; else p.append(document.createElement("br"));
      q.append(p);
    }
    const body = c.querySelector(".markdown");
    for (const p of paras) body.insertAdjacentHTML("beforeend", "<p>" + p + "</p>");
    turns.append(c);
    return c;
  }
  const para = (i, j) => "Answer " + i + ", paragraph " + j + ". " + "Some reasoning about the topic that goes on for a while. ".repeat(4);
  for (let i = 1; i <= ${TURNS}; i++) addTurn(cid(i), ["Question " + i], Array.from({ length: ${PARAS} }, (_, j) => para(i, j + 1)));
  turns.scrollTop = turns.scrollHeight;

  // Quill as Gemini sets it up: handles paste itself and drops trailing line breaks and spaces.
  ed.addEventListener("paste", (e) => {
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain").replace(/[ \\t\\r\\n]+$/, "");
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

  // The user's Send. The new turn has no id until the reply starts; Stop shows while it streams.
  document.getElementById("send").addEventListener("click", () => {
    const lines = Array.from(ed.children).map((p) => p.textContent);
    if (!lines.join("").trim()) return;
    window.__sent.push(lines);
    ed.replaceChildren(Object.assign(document.createElement("p"), { innerHTML: "<br>" }));
    const n = turns.children.length + 1;
    const t = addTurn(null, lines, []);
    const body = t.querySelector(".markdown");
    const btns = document.getElementById("btns");
    btns.innerHTML = '<button type="button" aria-label="Stop response">Stop</button>';
    turns.scrollTop = turns.scrollHeight;
    setTimeout(() => { t.id = cid(n); }, 500);
    let k = 0;
    const timer = setInterval(() => {
      k++;
      body.insertAdjacentHTML("beforeend", "<p>" + para(n, k) + "</p>");
      turns.scrollTop = turns.scrollHeight;
      if (k === 6) {
        clearInterval(timer);
        btns.innerHTML = '<button type="button" aria-label="Send message" id="send2">Send</button>';
      }
    }, 200);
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

const paragraph = (turn: number, n: number) =>
  `.conversation-container:nth-child(${turn}) .markdown p:nth-of-type(${n})`;
const composerLines = () =>
  tab.evaluate(() => Array.from(document.querySelector(".ql-editor")!.children).map((p) => p.textContent));
const sent = () => tab.evaluate(() => (window as unknown as { __sent: string[][] }).__sent);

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

test("the question goes on its own line and the follow-up nests, though the turn changes key", async () => {
  const target = paragraph(2, 3);
  await tab.evaluate((s) => {
    const sc = document.querySelector("infinite-scroller")!;
    sc.scrollTop += document.querySelector(s)!.getBoundingClientRect().top - 240;
  }, target);
  await tab.waitForTimeout(300);
  await tab.locator(target).click({ clickCount: 3 });
  await expect.poll(async () => (await shown(".toolbar")).length).toBe(1);
  await clickInShadow(".toolbar button.primary");

  // The quote, a blank line, and the caret on a line of its own: typing doesn't join the quote.
  await expect
    .poll(composerLines)
    .toEqual([expect.stringMatching(/^> Answer 2, paragraph 3\./), "", ""]);
  await tab.keyboard.type("Why is that?");
  const lines = await composerLines();
  expect(lines).toHaveLength(3);
  expect(lines[1]).toBe("");
  expect(lines[2]).toBe("Why is that?");
  expect(await sent()).toHaveLength(0);

  await tab.click("#send");
  // Nested under Q2 · ¶3 once answered, after the turn got its real id.
  await expect
    .poll(async () => (await shown(".pill"))[0]?.text ?? "", { timeout: 6000 })
    .toContain("Follow-up answered");
  expect(await tab.evaluate(() => document.querySelector(".conversation-container:last-child")!.id)).not.toBe("");
  await expect
    .poll(async () => (await shown("li.follow", "chatflow-navigator")).map((f) => f.text))
    .toEqual([expect.stringContaining("from Q2 · ¶3")]);
  expect((await labels()).at(-1)).toMatch(/^Why is that\? “Answer 2, paragraph 3\./);

  // Read ↓ finds the follow-up under its new key, and it points back to where it came from.
  await clickInShadow(".pill button.act", "Read");
  await expect.poll(async () => (await shown(".marker.followup"))[0]?.text).toBe("↖ from Q2 · ¶3");
  expect(await sent()).toHaveLength(1);
});
