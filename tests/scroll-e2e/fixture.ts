/**
 * Synthetic streaming chat page with real layout for the scroll engine. The core package
 * is bundled with esbuild and injected; a tiny in-page PlatformAdapter stands in for a
 * provider adapter. `overflow-anchor: none` disables Chrome's native scroll anchoring so
 * the engine (not the browser) is what holds the position.
 */
import { build } from "esbuild";
import type { Page } from "@playwright/test";

const entry = decodeURIComponent(new URL("../../packages/core/src/index.ts", import.meta.url).pathname);
let bundle: Promise<string> | null = null;

export function coreBundle(): Promise<string> {
  bundle ??= build({
    entryPoints: [entry],
    bundle: true,
    format: "iife",
    globalName: "ChatFlowCore",
    write: false,
    target: "es2022",
  }).then((r) => r.outputFiles[0]!.text);
  return bundle;
}

export type ScrollerKind = "nested" | "document";

function html(kind: ScrollerKind): string {
  const nested = kind === "nested";
  return `<!doctype html><html><head><style>
    * { box-sizing: border-box; }
    html, body { margin: 0; font: 16px/1.5 sans-serif; overflow-anchor: none; }
    #scroller { ${nested ? "position: absolute; inset: 0; overflow-y: auto;" : ""} overflow-anchor: none; }
    #header { position: sticky; top: 0; height: 48px; background: #eee; z-index: 1; }
    .msg { padding: 10px 16px; margin-bottom: 20px; }
    .msg p { margin: 0 0 12px; }
    #composer { position: fixed; left: 0; right: 0; bottom: 0; height: 90px; background: rgba(200,200,255,.9); display: none; }
    body.with-composer #composer { display: block; }
    body.with-composer #thread { padding-bottom: 120px; }
  </style></head><body>
    <div id="scroller"><div id="header">ChatFlow e2e</div><div id="thread"></div></div><div id="composer"></div>
  </body></html>`;
}

/** Page-side setup: adapter, conversation, helpers. Runs inside the browser. */
function pageSetup(kind: ScrollerKind): void {
  const w = window as unknown as Record<string, unknown>;
  const thread = document.getElementById("thread")!;
  const container = kind === "nested" ? document.getElementById("scroller")! : (document.scrollingElement as HTMLElement);
  let seq = 0;
  const para = (words: number) => {
    const p = document.createElement("p");
    p.textContent = `para ${++seq} ` + "lorem ipsum dolor sit amet ".repeat(words);
    return p;
  };
  for (let m = 0; m < 30; m++) {
    const div = document.createElement("div");
    div.className = "msg";
    div.dataset.msg = `m${m}`;
    div.dataset.role = m % 2 ? "assistant" : "user";
    for (let i = 0; i < 4; i++) div.appendChild(para(8 + ((m * 7 + i * 3) % 20)));
    thread.appendChild(div);
  }
  const adapter = {
    id: "chatgpt",
    version: "e2e",
    matches: () => true,
    detectConversation: () => ({ status: "ready", conversationKey: "c", issues: [] }),
    getMessages: () =>
      Array.from(thread.querySelectorAll<HTMLElement>("[data-msg]")).map((el, ordinal) => ({
        key: el.dataset.msg!,
        keyConfidence: "provider-id",
        role: el.dataset.role,
        ordinal,
      })),
    getScrollContainer: () => container,
    getMessageElement: (k: string) => thread.querySelector<HTMLElement>(`[data-msg="${k}"]`),
    getReadingBlocks: (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>("p")),
    getTopInset: () => 48,
    getBottomInset: () => (w.bottomInset as number | undefined) ?? 0,
    getComposer: () => null,
    getStreamingState: () => "streaming",
    observeChanges: () => () => {},
    health: () => ({ adapterId: "chatgpt", adapterVersion: "e2e", status: "ready", issues: [] }),
  };
  const events: Array<{ type: string }> = [];
  const core = w.ChatFlowCore as { createScrollEngine: (o: unknown) => { getAnchor(): unknown } };
  const engine = core.createScrollEngine({
    adapter,
    conversationKey: "c",
    thresholdPx: 4,
    userScrollIdleMs: 400,
    onEvent: (e: { type: string }) => events.push(e),
  });
  const viewportTop = () => (kind === "nested" ? container.getBoundingClientRect().top : 0);
  const viewportBottom = () => (kind === "nested" ? container.getBoundingClientRect().bottom : innerHeight);
  const msg = (k: string) => adapter.getMessageElement(k)!;
  Object.assign(w, {
    engine,
    events,
    container,
    /** Offset of the element the anchor pointed at when pinned (identity, not index). */
    anchorOffset() {
      const a = engine.getAnchor() as { messageKey: string; blockIndex: number } | null;
      if (!a) return null;
      const pinned = w.pinned as { key: string; el: HTMLElement } | undefined;
      if (!pinned || pinned.key !== JSON.stringify(a)) {
        w.pinned = { key: JSON.stringify(a), el: adapter.getReadingBlocks(msg(a.messageKey))[a.blockIndex]! };
      }
      return (w.pinned as { el: HTMLElement }).el.getBoundingClientRect().top - viewportTop();
    },
    /** Simulates a provider composer overlaying the bottom 90px of the viewport. */
    enableComposer() {
      document.body.classList.add("with-composer");
      w.bottomInset = 90;
    },
    latestBottomGap() {
      const all = adapter.getMessages();
      return viewportBottom() - msg(all[all.length - 1]!.key).getBoundingClientRect().bottom;
    },
    insertAbove(messageKey: string, words: number) {
      msg(messageKey).insertBefore(para(words), msg(messageKey).firstChild);
    },
    streamInto(messageKey: string, words: number) {
      msg(messageKey).appendChild(para(words));
    },
    /** Records a value from a ResizeObserver created after the engine's: sees post-correction, pre-paint state. */
    watchFrames(fn: () => number) {
      const samples: number[] = [];
      const ro = new ResizeObserver(() => samples.push(fn()));
      ro.observe(thread);
      w.frameSamples = samples;
      w.stopWatching = () => ro.disconnect();
    },
    nextFrames: (n: number) =>
      new Promise<void>((resolve) => {
        const step = (left: number) => (left <= 0 ? resolve() : requestAnimationFrame(() => step(left - 1)));
        step(n);
      }),
  });
}

export async function openChat(page: Page, kind: ScrollerKind): Promise<void> {
  await page.setContent(html(kind));
  await page.addScriptTag({ content: await coreBundle() });
  await page.evaluate(pageSetup, kind);
}
