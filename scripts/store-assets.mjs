// Renders the Chrome Web Store images into docs/store/assets/:
//   screenshot-1-navigator.png    1280×800, light, question navigator after a jump
//   screenshot-2-reading-lock.png 1280×800, dark, Reading Lock on
//   promo-small-440x280.png       small promo tile
// Uses the built extension (pnpm build:extension) on a demo conversation with invented text, served
// at a chatgpt.com URL through request routing so the content script runs. Nothing is fetched.
/* global chrome, setTimeout */
import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const extensionPath = join(root, "apps/extension/dist");
const outDir = join(root, "docs/store/assets");
if (!existsSync(join(extensionPath, "manifest.json"))) throw new Error("Build the extension first: pnpm build:extension");
mkdirSync(outDir, { recursive: true });

const URL = "https://chatgpt.com/c/0c0c0c0c-5a5a-4b4b-8c8c-3d3d3d3d3d3d";
const turns = [
  ["How do I plan a small vegetable garden?", "Start with one raised bed about 1 by 2 metres in a spot with six or more hours of sun. Group plants by how much water they need, and keep a path wide enough to kneel on."],
  ["Which vegetables are easiest for beginners?", "Lettuce, radishes, bush beans and courgettes are forgiving and grow quickly. Herbs such as basil and chives are easy too; plant mint in a pot so it does not spread."],
  ["What soil mix should I use for a raised bed?", "A common mix is 60% topsoil, 30% compost and 10% coarse material such as perlite or fine bark. Top up with a few centimetres of compost every spring."],
  ["How often should I water in summer?", "Water deeply two or three times a week rather than a little every day, so roots grow down. Early morning is best. Push a finger into the soil: if it is dry at the second knuckle, water."],
  ["Can I grow tomatoes on a balcony?", "Yes. Choose a compact or cherry variety, use a pot of at least 20 litres, and give it the sunniest corner. Add a stake or cage when you plant, not later."],
  ["What is companion planting?", "Growing plants together that help each other: basil near tomatoes, marigolds to draw pests away, beans to add nitrogen for leafy greens. The evidence is mixed, but it rarely hurts."],
  ["How do I keep slugs away without chemicals?", "Water in the morning so the surface is dry by night, remove hiding places, and go out with a torch after rain. Copper tape around raised beds and beer traps both help."],
  ["When should I start seeds indoors?", "Count back from your last frost date: about six to eight weeks for tomatoes and peppers, four weeks for courgettes. Give seedlings strong light so they do not stretch."],
  ["How do I harden off seedlings?", "Over seven to ten days, put them outside for a little longer each day, starting in shade and out of the wind. Bring them in at night until the last few days."],
  ["What can I plant in autumn for winter harvests?", "Garlic, broad beans, winter salad leaves, kale and spring onions. A simple cloche or fleece cover adds a few weeks to the season."],
];
const para = (t) => `<p>${t}</p><p>Keep notes on what you planted and when. A simple notebook makes next year much easier, and you will learn which spots in your garden stay warm.</p><p>If you are unsure, start small: one bed you look after well gives more than three you cannot keep up with.</p>`;
const id = (i, k) => `${k}${String(i).padStart(7, "0")}-1111-4222-8333-444444444444`;
const html = `<!doctype html><html><head><meta charset="utf-8"><title>Planning a vegetable garden</title><style>
  :root{color-scheme:light dark;--bg:#fff;--fg:#1d1d1f;--muted:#6e6e73;--bubble:#f2f2f5;--line:#e5e5ea}
  @media (prefers-color-scheme:dark){:root{--bg:#1c1c1e;--fg:#f2f2f7;--muted:#98989f;--bubble:#2c2c2e;--line:#38383a}}
  body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  header{position:fixed;top:0;left:0;right:0;height:52px;display:flex;align-items:center;padding:0 24px;border-bottom:1px solid var(--line);background:var(--bg);z-index:2;font-weight:600}
  .thread-scroll-container{position:fixed;top:0;bottom:84px;left:0;right:0;overflow-y:auto;padding-top:52px}
  .col{max-width:680px;margin:0 auto;padding:0 340px 40px 40px}
  [data-virtualized-turn]{padding:20px 0}
  [data-accepted-prompt-id]{display:flex;justify-content:flex-end;margin-bottom:14px}
  [data-user-message-bubble]{background:var(--bubble);padding:10px 16px;border-radius:18px;max-width:80%}
  form{position:fixed;bottom:16px;left:40px;right:356px;max-width:680px;margin:0 auto;height:52px;border:1px solid var(--line);border-radius:26px;background:var(--bg);display:flex;align-items:center;padding:0 20px;color:var(--muted)}
</style></head><body>
<header>Planning a vegetable garden</header>
<main><div class="thread-scroll-container" role="region"><div class="col" data-rail-chat-transcript="true">
${turns
  .map(
    ([q, a], i) => `<div data-virtualized-turn=""><div data-talvt-turn-state="complete">
  <div data-accepted-prompt-id="${id(i, "1")}"><div data-user-message-bubble="">${q}</div></div>
  <div data-final-response="" data-chatgpt-assistant-response=""><div data-response-body="${id(i, "2")}"><div data-dil-response="">${para(a)}</div></div></div>
</div></div>`,
  )
  .join("\n")}
</div></div>
<form data-chatgpt-composer=""><div class="ProseMirror" contenteditable="true" style="flex:1;outline:none">Ask anything</div><button type="button" data-composer-voice-start="" hidden></button></form>
</main></body></html>`;

const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`, "--use-mock-keychain"],
});
try {
  await context.route(URL, (route) => route.fulfill({ status: 200, contentType: "text/html", body: html }));
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  for (let i = 0; i < 50 && !context.pages().some((p) => p.url().includes("onboarding.html")); i++) await new Promise((r) => setTimeout(r, 100));
  for (const p of context.pages()) if (p.url().includes("onboarding.html")) await p.close();

  const send = (cmd) =>
    worker.evaluate(async (c) => {
      for (const t of await chrome.tabs.query({ active: true })) {
        try {
          const r = await chrome.tabs.sendMessage(t.id, c);
          if (r) return r;
        } catch {
          /* no content script in this tab */
        }
      }
      return null;
    }, cmd);
  const keyOf = async (n) => (await send({ type: "GET_CONVERSATION_INDEX" }))?.payload?.questions?.[n]?.key;

  const shoot = async (scheme, file, setup) => {
    const tab = await context.newPage();
    await tab.emulateMedia({ colorScheme: scheme });
    await tab.goto(URL);
    await tab.bringToFront();
    for (let i = 0; i < 60; i++) {
      const s = await send({ type: "GET_STATUS" });
      if (s?.payload?.questionCount === turns.length) break;
      await tab.waitForTimeout(100);
    }
    await setup(tab);
    await tab.screenshot({ path: join(outDir, file) });
    console.log(`→ docs/store/assets/${file}`);
    await tab.close();
  };

  await shoot("light", "screenshot-1-navigator.png", async (tab) => {
    await send({ type: "JUMP_TO_MESSAGE", messageKey: await keyOf(5) });
    await tab.waitForTimeout(300); // keep the jump highlight
  });
  await shoot("dark", "screenshot-2-reading-lock.png", async (tab) => {
    await send({ type: "JUMP_TO_MESSAGE", messageKey: await keyOf(2) });
    await send({ type: "SET_READING_MODE", mode: "lock" });
    await tab.waitForTimeout(1500); // highlight gone
  });

  const icon = readFileSync(join(extensionPath, "icons/icon-128.png")).toString("base64");
  const promo = await context.newPage();
  await promo.setViewportSize({ width: 440, height: 280 });
  await promo.setContent(`<!doctype html><html><body style="margin:0;width:440px;height:280px;display:flex;align-items:center;gap:22px;padding:0 34px;box-sizing:border-box;background:linear-gradient(135deg,#1f3b8f,#5b8cff);color:#fff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
  <img src="data:image/png;base64,${icon}" width="96" height="96" style="border-radius:22px;box-shadow:0 8px 24px rgba(0,0,0,.25)">
  <div><div style="font-size:38px;font-weight:700;letter-spacing:-.5px">ChatFlow</div>
  <div style="font-size:17px;line-height:1.35;margin-top:6px;opacity:.95">Keep your place in long AI conversations</div></div>
</body></html>`);
  await promo.screenshot({ path: join(outDir, "promo-small-440x280.png") });
  console.log("→ docs/store/assets/promo-small-440x280.png");
} finally {
  await context.close();
}
