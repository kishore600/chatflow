import {
  test,
  expect,
  chromium,
  _electron as electron,
  type BrowserContext,
  type ElectronApplication,
  type Page,
  type Worker,
} from "@playwright/test";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// End-to-end: desktop app ⇄ extension ⇄ (synthetic) ChatGPT page.
// The page is served at a chatgpt.com URL through request interception; nothing reaches the real site.
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const desktopDir = join(root, "apps/desktop");
const extensionPath = join(root, "apps/extension/dist");
const CONVERSATION_URL = "https://chatgpt.com/c/e2e-desktop";
const electronBinary = createRequire(join(desktopDir, "package.json"))("electron") as unknown as string;

function syntheticConversation(turns: number): string {
  const parts: string[] = [];
  for (let i = 0; i < turns; i++) {
    parts.push(`<article data-testid="conversation-turn-${2 * i + 1}">
      <div data-message-author-role="user" data-message-id="u-${i}"><div class="whitespace-pre-wrap">Question number ${i + 1} about scrolling</div></div></article>`);
    const paras = Array.from({ length: 8 }, (_, p) => `<p id="a${i}p${p}">Answer ${i + 1} paragraph ${p + 1}. ${"Lorem ipsum dolor sit amet. ".repeat(6)}</p>`).join("");
    parts.push(`<article data-testid="conversation-turn-${2 * i + 2}">
      <div data-message-author-role="assistant" data-message-id="a-${i}"><div class="markdown prose">${paras}</div></div></article>`);
  }
  return `<!doctype html><html><head><title>Scrolling chat - ChatGPT</title><style>
    body{margin:0;font:16px/1.5 sans-serif} main{height:100vh;display:flex;flex-direction:column}
    #scroller{flex:1;overflow-y:auto;overflow-anchor:none} #thread{max-width:720px;margin:0 auto;padding:16px}
    </style></head><body><main><div id="scroller"><div id="thread">${parts.join("")}</div></div>
    <form><div id="prompt-textarea" contenteditable="true"></div><button data-testid="send-button" type="button">Send</button></form>
    </main></body></html>`;
}

let app: ElectronApplication;
let mainWin: Page;
let panelWin: Page;
let browser: BrowserContext;
let worker: Worker;
let chat: Page;
let userData: string;
let submitted = false;

async function desktopState(): Promise<Record<string, unknown>> {
  return mainWin.evaluate(() => window.chatflow.getState() as unknown as Record<string, unknown>);
}

/** Ask the content script directly (as the popup does) for its status. */
async function pageStatus(): Promise<Record<string, unknown>> {
  return worker.evaluate(async () => {
    for (const tab of await chrome.tabs.query({ active: true })) {
      try {
        const res = (await chrome.tabs.sendMessage(tab.id!, { type: "GET_STATUS" })) as { ok: boolean; payload: unknown };
        if (res?.ok) return res.payload as Record<string, unknown>;
      } catch {
        /* not our tab */
      }
    }
    return {};
  });
}

async function windowByFile(file: string): Promise<Page> {
  for (let i = 0; i < 100; i++) {
    const w = app.windows().find((p) => p.url().includes(file));
    if (w) return w;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`window ${file} not found`);
}

const anchorTop = () => chat.evaluate(() => document.getElementById("a5p3")!.getBoundingClientRect().top);

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), "chatflow-e2e-"));
  app = await electron.launch({
    executablePath: electronBinary,
    // Chromium's mock keychain: test runs never read or create entries in the real macOS keychain.
    args: ["--use-mock-keychain", desktopDir],
    env: { ...process.env, CHATFLOW_USER_DATA_DIR: userData },
  });
  mainWin = await windowByFile("index.html");
  panelWin = await windowByFile("panel.html");
  await mainWin.waitForLoadState("domcontentloaded");

  browser = await chromium.launchPersistentContext("", {
    channel: "chromium",
    viewport: { width: 1100, height: 800 },
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  await browser.route("https://chatgpt.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: syntheticConversation(12) }),
  );
  worker = browser.serviceWorkers()[0] ?? (await browser.waitForEvent("serviceworker"));
  // A fresh install opens the onboarding tab; close it so the chat tab is the active one.
  await expect.poll(() => browser.pages().some((p) => p.url().includes("onboarding.html"))).toBe(true);
  for (const p of browser.pages()) if (p.url().includes("onboarding.html")) await p.close();
  chat = await browser.newPage();
  await chat.exposeFunction("__onSubmit", () => (submitted = true));
  await chat.goto(CONVERSATION_URL);
  await chat.evaluate(() =>
    document.querySelector("form")!.addEventListener("submit", () => (window as unknown as { __onSubmit: () => void }).__onSubmit()),
  );
});

test.afterAll(async () => {
  await browser?.close();
  await app?.close();
  rmSync(userData, { recursive: true, force: true });
});

test("desktop starts: local service listening, onboarding shown, panel window present", async () => {
  await expect.poll(async () => ((await desktopState()).server as { state: string }).state).toBe("listening");
  const state = await desktopState();
  // The first free port of three: a ChatFlow app already running on this computer holds the first.
  expect([47615, 47616, 47617]).toContain((state.server as { port: number }).port);
  expect(state.connected).toBe(false);
  await expect(mainWin.getByText("Welcome to ChatFlow")).toBeVisible();
  expect(await panelWin.title()).toBeTruthy();
});

test("onboarding pairs the extension through the real UI", async () => {
  // Welcome → No API keys → Install extension → Pair
  for (let i = 0; i < 3; i++) await mainWin.getByRole("button", { name: "Next" }).click();
  await mainWin.getByRole("button", { name: "Pair extension" }).click();
  const code = (await mainWin.locator(".pair-code").textContent())!.trim();
  expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);

  // Enter the code in the extension popup (opened as a tab).
  const extensionId = new URL(worker.url()).host;
  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.getByRole("button", { name: "Connect desktop" }).click();
  await popup.getByLabel("Pairing code from the desktop app").fill(code.toLowerCase());
  await popup.getByLabel("Pairing code from the desktop app").press("Enter");
  await expect(popup.locator("#desktop-status")).toHaveText(/Connected to/, { timeout: 10_000 });
  await popup.close();

  await expect.poll(async () => (await desktopState()).connected, { timeout: 10_000 }).toBe(true);
  const state = await desktopState();
  expect((state.devices as unknown[]).length).toBe(1);
  expect(state.pairing).toBeNull();
  // No key material reaches the renderer.
  expect(JSON.stringify(state)).not.toMatch(/token|key_blob|deviceKey/i);
  expect(state.pairingNotice).toMatchObject({ kind: "paired" });

  // The extension keeps only non-secret link info in chrome.storage; the device key is a
  // non-extractable CryptoKey in the service worker's IndexedDB.
  const link = await worker.evaluate(async () => (await chrome.storage.local.get("desktopLink")).desktopLink);
  expect(Object.keys(link as object).sort()).toEqual(["desktopName", "deviceId", "pairedAt"]);
  const key = await worker.evaluate(
    () =>
      new Promise<{ extractable: boolean; type: string; exportFails: boolean }>((resolve, reject) => {
        const req = indexedDB.open("chatflow-link");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const get = req.result.transaction("keys").objectStore("keys").get("deviceKey");
          get.onsuccess = async () => {
            const k = get.result as CryptoKey;
            const exportFails = await crypto.subtle.exportKey("raw", k).then(() => false, () => true);
            resolve({ extractable: k.extractable, type: k.algorithm.name, exportFails });
          };
        };
      }),
  );
  expect(key).toEqual({ extractable: false, type: "HMAC", exportFails: true });
});

test("desktop sees the active ChatGPT tab", async () => {
  await chat.bringToFront();
  await chat.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect
    .poll(async () => {
      const tab = (await desktopState()).activeTab as { platform: string; questionCount: number } | null;
      return tab && `${tab.platform}:${tab.questionCount}`;
    }, { timeout: 10_000 })
    .toBe("chatgpt:12");
  // Conversation titles are not sent to the desktop unless the user turns that on.
  expect(((await desktopState()).activeTab as { conversationTitle: string | null }).conversationTitle).toBeNull();
});

test("finishing onboarding shows the main window", async () => {
  for (let i = 0; i < 8; i++) {
    const finish = mainWin.getByRole("button", { name: "Finish" });
    if (await finish.isVisible()) break;
    await mainWin.getByRole("button", { name: /^(Next|Skip for now)$/ }).click();
  }
  await mainWin.getByRole("button", { name: "Finish" }).click();
  await expect.poll(async () => ((await desktopState()).settings as { onboardingComplete: boolean }).onboardingComplete).toBe(true);
  await expect(mainWin.getByRole("navigation")).toBeVisible();
});

test("Reading Lock set from the floating panel holds the reader's place", async () => {
  await chat.evaluate(() => {
    const s = document.getElementById("scroller")!;
    const t = document.getElementById("a5p3")!;
    s.scrollTop += t.getBoundingClientRect().top - s.getBoundingClientRect().top - 60;
  });
  await panelWin.getByRole("radio", { name: /Reading Lock/ }).click();
  await expect.poll(async () => (await pageStatus()).mode).toBe("lock");
  await expect.poll(async () => ((await desktopState()).activeTab as { mode: string }).mode).toBe("lock");

  const before = await anchorTop();
  await chat.evaluate(() => {
    const d = document.createElement("div");
    d.style.height = "900px";
    document.getElementById("a1p0")!.before(d);
  });
  await chat.waitForTimeout(300);
  expect(Math.abs((await anchorTop()) - before)).toBeLessThanOrEqual(6);
});

test("desktop navigator lists questions and jumps to one", async () => {
  await panelWin.getByRole("radio", { name: /Manual/ }).click();
  await mainWin.evaluate(() => (location.hash = "#navigator"));
  const list = mainWin.getByRole("listbox", { name: /Questions in this conversation/ });
  await expect(list.getByRole("option")).toHaveCount(12, { timeout: 10_000 });
  await list.getByRole("option", { name: /Question number 3 about scrolling/ }).click();
  await expect
    .poll(() =>
      chat.evaluate(() => {
        const s = document.getElementById("scroller")!.getBoundingClientRect().top;
        return Math.round(document.querySelector('[data-message-id="u-2"]')!.getBoundingClientRect().top - s);
      }),
    )
    .toBeGreaterThanOrEqual(0);
  const offset = await chat.evaluate(() => {
    const s = document.getElementById("scroller")!.getBoundingClientRect().top;
    return document.querySelector('[data-message-id="u-2"]')!.getBoundingClientRect().top - s;
  });
  expect(offset).toBeLessThan(250);
});

test("bookmark created from the desktop is stored by the extension and fetched on demand", async () => {
  await mainWin.evaluate(() => (location.hash = "#active-tab"));
  await mainWin.getByRole("button", { name: "Bookmark current" }).click();
  // The desktop only learns the count; it never stores bookmark text.
  await expect.poll(async () => (await desktopState()).bookmarkCount, { timeout: 10_000 }).toBe(1);
  expect(JSON.stringify(await desktopState())).not.toContain("Question number 3");
  const stored = await worker.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    return Object.entries(all).find(([k]) => k.toLowerCase().includes("bookmark"))?.[1] as unknown[] | undefined;
  });
  expect(stored?.length).toBe(1);
  const res = (await mainWin.evaluate(() => window.chatflow.listBookmarks())) as {
    ok: boolean;
    payload: { messageKey: string; label: string; conversationTitle: string }[];
  };
  expect(res.ok).toBe(true);
  const [bookmark] = res.payload;
  expect(bookmark!.messageKey).toBe("u-2");
  expect(bookmark!.conversationTitle).toBe("Scrolling chat - ChatGPT");
  await mainWin.evaluate(() => (location.hash = "#bookmarks"));
  await expect(mainWin.getByText("Question number 3 about scrolling")).toBeVisible();
  await expect(mainWin.getByText(/Scrolling chat - ChatGPT/).first()).toBeVisible();
});

test("jump to latest from the panel, and no command ever submits the composer", async () => {
  await panelWin.getByRole("button", { name: "Jump to latest" }).click();
  await expect
    .poll(() =>
      chat.evaluate(() => {
        const s = document.getElementById("scroller")!.getBoundingClientRect();
        const last = document.querySelector('[data-message-id="a-11"]')!.getBoundingClientRect();
        return last.bottom <= s.bottom + 1 && s.bottom - last.bottom < 120;
      }),
    )
    .toBe(true);
  const res = await mainWin.evaluate(() => window.chatflow.sendCommand({ type: "FOCUS_COMPOSER" }));
  expect(res.ok).toBe(true);
  expect(submitted).toBe(false);
});

test("global shortcuts are registered with the OS", async () => {
  const registered = await app.evaluate(({ globalShortcut }) =>
    ["Alt+Shift+L", "Alt+Shift+N", "Alt+Shift+J"].map((a) => globalShortcut.isRegistered(a)),
  );
  expect(registered).toEqual([true, true, true]);
  const shortcuts = (await desktopState()).shortcuts as { registered: boolean }[];
  expect(shortcuts.filter((s) => s.registered).length).toBeGreaterThanOrEqual(3);
});

test("security: renderer has no Node access; local service rejects non-extension origins", async () => {
  const leaks = await mainWin.evaluate(() => ({
    require: typeof (window as unknown as { require?: unknown }).require,
    process: typeof (window as unknown as { process?: unknown }).process,
  }));
  expect(leaks).toEqual({ require: "undefined", process: "undefined" });

  // A normal web page (here, the chat page itself) cannot open the desktop socket.
  const outcome = await chat.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const ws = new WebSocket("ws://127.0.0.1:47615");
        ws.onopen = () => resolve("open");
        ws.onerror = () => resolve("rejected");
        setTimeout(() => resolve("timeout"), 3000);
      }),
  );
  expect(outcome).toBe("rejected");
});

test("the link survives longer than the idle timeout (heartbeats) and keeps working", async () => {
  test.setTimeout(150_000);
  const before = (await desktopState()).devices as { id: string }[];
  expect(before.length).toBe(1);
  // Wait past LIMITS.idleTimeoutMs (75 s), checking every 5 s so a drop (and a later reconnect)
  // can't go unnoticed and the failure says when it happened. Reading the desktop's state goes
  // over IPC, not the link, so it doesn't keep the link alive by itself.
  const start = Date.now();
  const downAt: number[] = [];
  while (Date.now() - start < 80_000) {
    await chat.waitForTimeout(5_000);
    if (!(await desktopState()).connected) downAt.push(Math.round((Date.now() - start) / 1000));
  }
  expect(downAt, "seconds into the wait when the link was down").toEqual([]);
  const after = await desktopState();
  expect((after.devices as unknown[]).length).toBe(1);
  expect(after.connected).toBe(true);
  const res = await mainWin.evaluate(() => window.chatflow.sendCommand({ type: "GET_STATUS" }));
  expect(res.ok).toBe(true);
});

test("unpairing from the desktop revokes the extension's key", async () => {
  // Revocation travels over the link: start connected, even if an earlier test left it down
  // (the extension reconnects on its once-a-minute alarm).
  test.setTimeout(120_000);
  await expect.poll(async () => (await desktopState()).connected, { timeout: 75_000 }).toBe(true);
  const devices = (await desktopState()).devices as { id: string }[];
  await mainWin.evaluate((id) => window.chatflow.unpairDevice(id), devices[0]!.id);
  await expect.poll(async () => (await desktopState()).connected).toBe(false);
  await expect
    .poll(() => worker.evaluate(async () => Object.keys(await chrome.storage.local.get("desktopLink")).length), { timeout: 10_000 })
    .toBe(0);
  const keyLeft = await worker.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const req = indexedDB.open("chatflow-link");
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("keys")) return resolve(false);
          const get = db.transaction("keys").objectStore("keys").get("deviceKey");
          get.onsuccess = () => resolve(get.result !== undefined);
        };
        req.onerror = () => resolve(false);
      }),
  );
  expect(keyLeft).toBe(false);
});
