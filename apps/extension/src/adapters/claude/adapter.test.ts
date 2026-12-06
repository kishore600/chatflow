import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import normal from "../../../../../tests/adapter-fixtures/claude/normal-conversation.html?raw";
import streaming from "../../../../../tests/adapter-fixtures/claude/streaming.html?raw";
import home from "../../../../../tests/adapter-fixtures/claude/no-conversation.html?raw";
import changed from "../../../../../tests/adapter-fixtures/claude/changed-layout.html?raw";
import { createClaudeAdapter } from "./index";

const load = (html: string, path = "/chat/abc-123", title = "") => {
  document.body.innerHTML = html;
  document.title = title;
  window.history.pushState({}, "", path);
};

/** jsdom has no layout: stub what scroll/inset detection reads. */
const stubScroller = (el: HTMLElement, scrollHeight = 2000, clientHeight = 500) => {
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: scrollHeight });
  Object.defineProperty(el, "clientHeight", { configurable: true, value: clientHeight });
  el.style.overflowY = "auto";
};

const rect = (top: number, bottom: number) =>
  ({ top, bottom, height: bottom - top, left: 0, right: 0, width: 0, x: 0, y: top, toJSON() {} }) as DOMRect;

beforeEach(() => {
  document.body.innerHTML = "";
});
afterEach(() => {
  vi.useRealTimers();
});

describe("matches", () => {
  const a = createClaudeAdapter();
  it("accepts claude.ai", () => {
    expect(a.matches(new URL("https://claude.ai/chat/x"))).toBe(true);
    expect(a.id).toBe("claude");
    expect(a.version).toBe("0.1.0");
  });
  it("rejects other hosts", () => {
    expect(a.matches(new URL("https://chatgpt.com/c/x"))).toBe(false);
    expect(a.matches(new URL("https://claude.ai.evil.example/"))).toBe(false);
  });
});

describe("detectConversation", () => {
  it("ready with /chat/ id, title from header, note about derived keys", () => {
    load(normal, "/chat/abc-123");
    const r = createClaudeAdapter().detectConversation();
    expect(r).toMatchObject({ status: "ready", conversationKey: "abc-123", title: "Reversing lists" });
    expect(r.issues).toContain("no provider message ids; using derived/positional keys");
  });
  it("title falls back to document.title, stripped; omitted when only product name", () => {
    load(normal, "/chat/abc-123", "Doc title - Claude");
    document.querySelector("[data-testid=chat-title-button]")!.remove();
    expect(createClaudeAdapter().detectConversation()).toMatchObject({ title: "Doc title" });
    document.title = "Claude";
    expect(createClaudeAdapter().detectConversation()).not.toHaveProperty("title");
  });
  it("truncates long titles to 120 chars", () => {
    load(normal);
    document.querySelector("[data-testid=chat-title-button]")!.textContent = "t".repeat(300);
    const r = createClaudeAdapter().detectConversation();
    expect(r.status !== "unsupported" && r.title?.length).toBe(120);
  });
  it("/new without messages is not-a-conversation", () => {
    load(home, "/new");
    expect(createClaudeAdapter().detectConversation()).toMatchObject({
      status: "unsupported",
      reason: "not-a-conversation",
    });
  });
  it("project page is not-a-conversation", () => {
    load(home, "/project/p-1");
    expect(createClaudeAdapter().detectConversation()).toMatchObject({
      status: "unsupported",
      reason: "not-a-conversation",
    });
  });
  it("new chat with messages before URL update is degraded pending-new-chat", () => {
    load(normal, "/new");
    const r = createClaudeAdapter().detectConversation();
    expect(r.status).toBe("degraded");
    if (r.status !== "unsupported") expect(r.conversationKey).toBe("pending-new-chat");
  });
  it("turns without role markers means layout-changed", () => {
    load(changed);
    expect(createClaudeAdapter().detectConversation()).toMatchObject({
      status: "unsupported",
      reason: "layout-changed",
    });
  });
  it("/chat/ page with empty main is no-messages", () => {
    load("<main></main>");
    expect(createClaudeAdapter().detectConversation()).toMatchObject({ reason: "no-messages" });
  });
  it("no main at all on a /chat/ URL is layout-changed", () => {
    load("<div></div>");
    expect(createClaudeAdapter().detectConversation()).toMatchObject({ reason: "layout-changed" });
  });
});

describe("getMessages", () => {
  it("returns order, roles, derived keys and labels", () => {
    load(normal);
    const msgs = createClaudeAdapter().getMessages();
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(msgs.map((m) => m.ordinal)).toEqual([0, 1, 2, 3]);
    expect(msgs[0]).toMatchObject({ keyConfidence: "derived", label: "How do I reverse a list in Python?" });
    expect(msgs[0]?.key).toMatch(/^user-0-[0-9a-f]{6}$/);
    expect(msgs[1]).toMatchObject({ keyConfidence: "positional", key: "assistant-1" });
    expect(msgs[1]?.label).toBeUndefined();
    expect(msgs[0]?.providerMessageId).toBeUndefined();
    const long = msgs[2]?.label ?? "";
    expect(long.length).toBeLessThanOrEqual(81);
    expect(long.endsWith("…")).toBe(true);
    expect(long).not.toMatch(/\s{2}|\n/);
  });
  it("no duplicate keys, wrapper and inner class count once", () => {
    load(normal);
    const keys = createClaudeAdapter().getMessages().map((m) => m.key);
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(4);
  });
  it("finds class-only assistant messages without a streaming wrapper", () => {
    load(normal);
    const wrap = document.querySelectorAll("[data-is-streaming]")[1]!;
    wrap.replaceWith(...Array.from(wrap.childNodes));
    const msgs = createClaudeAdapter().getMessages();
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
  });
  it("keys are stable across re-render of identical content, change when a user message changes", () => {
    load(normal);
    const before = createClaudeAdapter().getMessages();
    const thread = document.querySelector("#thread")!;
    const html = thread.innerHTML;
    thread.innerHTML = html; // re-create every node
    expect(createClaudeAdapter().getMessages()).toEqual(before);
    document.querySelectorAll("[data-testid=user-message]")[1]!.textContent = "different";
    const after = createClaudeAdapter().getMessages();
    expect(after[2]?.key).not.toBe(before[2]?.key);
    expect(after[0]?.key).toBe(before[0]?.key);
  });
  it("streaming growth of the last message keeps its key", () => {
    load(streaming);
    const a = createClaudeAdapter();
    const k = a.getMessages()[1]!.key;
    document.querySelector(".font-claude-response p")!.textContent += " time there was more text";
    expect(a.getMessages()[1]!.key).toBe(k);
    expect(a.getMessages()).toHaveLength(2);
  });
});

describe("getMessageElement", () => {
  it("finds by key, null when unknown", () => {
    load(normal);
    const a = createClaudeAdapter();
    const el = a.getMessageElement("assistant-1");
    expect(el?.hasAttribute("data-is-streaming")).toBe(true);
    const k = a.getMessages()[2]!.key;
    expect(a.getMessageElement(k)?.textContent).toContain("Now explain");
    expect(a.getMessageElement("nope")).toBeNull();
  });
});

describe("getReadingBlocks", () => {
  it("returns outermost text blocks only, skipping artifact widgets", () => {
    load(normal);
    const a = createClaudeAdapter();
    const blocks = a.getReadingBlocks(a.getMessageElement("assistant-1")!);
    expect(blocks.map((b) => b.tagName)).toEqual(["H2", "P", "LI", "LI", "BLOCKQUOTE", "PRE", "TABLE"]);
    for (const b of blocks) for (const o of blocks) if (b !== o) expect(o.contains(b)).toBe(false);
    expect(blocks.some((b) => b.textContent?.includes("Artifact"))).toBe(false);
  });
  it("returns [] when there is nothing readable", () => {
    load(normal);
    expect(createClaudeAdapter().getReadingBlocks(document.createElement("div"))).toEqual([]);
  });
});

describe("composer and streaming", () => {
  it("finds the composer, never submits", () => {
    load(normal);
    const c = createClaudeAdapter().getComposer();
    expect(c?.classList.contains("ProseMirror")).toBe(true);
  });
  it("falls back to role=textbox then null", () => {
    load('<main><div contenteditable="true" role="textbox" id="x"></div></main>');
    expect(createClaudeAdapter().getComposer()?.id).toBe("x");
    load("<main></main>");
    expect(createClaudeAdapter().getComposer()).toBeNull();
  });
  it("idle / streaming / unknown", () => {
    load(normal);
    const a = createClaudeAdapter();
    expect(a.getStreamingState()).toBe("idle");
    document.querySelectorAll("[data-is-streaming]")[1]!.setAttribute("data-is-streaming", "true");
    expect(a.getStreamingState()).toBe("streaming");
    document.querySelectorAll("[data-is-streaming]")[1]!.setAttribute("data-is-streaming", "false");
    document.querySelector("button[aria-label*=Send]")!.setAttribute("aria-label", "Stop response");
    expect(a.getStreamingState()).toBe("streaming");
    document.querySelector("button[aria-label*=Stop]")!.remove();
    expect(a.getStreamingState()).toBe("idle"); // data-is-streaming=false
    document.querySelectorAll("[data-is-streaming]").forEach((e) => e.removeAttribute("data-is-streaming"));
    expect(a.getStreamingState()).toBe("unknown");
  });
  it("streaming fixture reports streaming", () => {
    load(streaming);
    expect(createClaudeAdapter().getStreamingState()).toBe("streaming");
  });
});

describe("scroll container and insets", () => {
  it("finds the nearest scrollable ancestor", () => {
    load(normal);
    const scroller = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(scroller);
    const a = createClaudeAdapter();
    expect(a.getScrollContainer()).toBe(scroller);
    expect(a.getScrollContainer()).toBe(scroller);
  });
  it("falls back to document.scrollingElement", () => {
    load(normal);
    expect(createClaudeAdapter().getScrollContainer()).toBe(
      document.scrollingElement ?? document.documentElement,
    );
  });
  it("revalidates when the cached container is detached", () => {
    load(normal);
    const a = createClaudeAdapter();
    const s1 = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(s1);
    expect(a.getScrollContainer()).toBe(s1);
    const s2 = s1.cloneNode(true) as HTMLElement;
    s1.replaceWith(s2);
    stubScroller(s2);
    expect(a.getScrollContainer()).toBe(s2);
  });
  it("skips non-overflowing ancestors", () => {
    load(normal);
    const outer = document.querySelector<HTMLElement>("main")!;
    stubScroller(outer);
    document.querySelector<HTMLElement>("#scroller")!.style.overflowY = "auto";
    expect(createClaudeAdapter().getScrollContainer()).toBe(outer);
  });
  it("top inset from sticky header, 0 otherwise", () => {
    load(normal);
    const a = createClaudeAdapter();
    const scroller = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(scroller);
    const header = document.querySelector<HTMLElement>("#hdr")!;
    expect(a.getTopInset()).toBe(0);
    header.style.position = "sticky";
    scroller.getBoundingClientRect = () => rect(0, 500);
    header.getBoundingClientRect = () => rect(0, 56);
    expect(a.getTopInset()).toBe(56);
    header.getBoundingClientRect = () => rect(-200, -150);
    expect(a.getTopInset()).toBe(0);
  });
  it("bottom inset from the floating (sticky) composer wrapper", () => {
    load(normal);
    const scroller = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(scroller);
    scroller.getBoundingClientRect = () => rect(0, 500);
    const wrap = document.querySelector<HTMLElement>("#composer-wrap")!;
    const a = createClaudeAdapter();
    wrap.getBoundingClientRect = () => rect(500, 600);
    expect(a.getBottomInset()).toBe(0); // below the viewport
    wrap.style.position = "sticky";
    wrap.getBoundingClientRect = () => rect(410, 510);
    expect(a.getBottomInset()).toBe(90); // wrapper rect, not the inner fieldset
  });
  it("bottom inset uses viewport when only the document scrolls; 0 without composer", () => {
    load(normal);
    const wrap = document.querySelector<HTMLElement>("#composer-wrap")!;
    wrap.style.position = "fixed";
    wrap.getBoundingClientRect = () => rect(window.innerHeight - 70, window.innerHeight);
    expect(createClaudeAdapter().getBottomInset()).toBe(70);
    wrap.remove();
    expect(createClaudeAdapter().getBottomInset()).toBe(0);
  });
  it("static composer inside the scroller is not an inset", () => {
    load(normal);
    const scroller = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(scroller);
    scroller.getBoundingClientRect = () => rect(0, 500);
    const wrap = document.querySelector<HTMLElement>("#composer-wrap")!;
    wrap.classList.remove("sticky");
    scroller.appendChild(wrap);
    wrap.getBoundingClientRect = () => rect(420, 500);
    expect(createClaudeAdapter().getBottomInset()).toBe(0);
  });
});

describe("health", () => {
  it("ready for a full page, issue notes derived keys", () => {
    load(normal);
    stubScroller(document.querySelector<HTMLElement>("#scroller")!);
    expect(createClaudeAdapter().health()).toEqual({
      adapterId: "claude",
      adapterVersion: "0.1.0",
      status: "ready",
      issues: ["no provider message ids; using derived/positional keys"],
    });
  });
  it("degraded when scroller/composer missing, no conversation text in issues", () => {
    load(normal);
    document.querySelector("#composer-wrap")!.remove();
    const h = createClaudeAdapter().health();
    expect(h.status).toBe("degraded");
    expect(h.issues).toContain("composer not found");
    expect(h.issues.join(" ")).not.toMatch(/reverse|explain|Python/i);
  });
  it("unsupported on /new and on changed layout", () => {
    load(home, "/new");
    expect(createClaudeAdapter().health().status).toBe("unsupported");
    load(changed);
    expect(createClaudeAdapter().health().status).toBe("unsupported");
  });
});

describe("observeChanges", () => {
  const flush = async () => {
    await Promise.resolve();
    await Promise.resolve();
  };
  it("coalesces a burst into one callback, then fires again for a later burst", async () => {
    vi.useFakeTimers();
    load(normal);
    const cb = vi.fn();
    const dispose = createClaudeAdapter().observeChanges(cb);
    const thread = document.querySelector("#thread")!;
    for (let i = 0; i < 5; i++) thread.appendChild(document.createElement("div"));
    await flush();
    thread.firstElementChild!.textContent = "changed";
    await flush();
    expect(cb).not.toHaveBeenCalled();
    vi.advanceTimersByTime(150);
    expect(cb).toHaveBeenCalledTimes(1);
    thread.appendChild(document.createElement("div"));
    await flush();
    vi.advanceTimersByTime(150);
    expect(cb).toHaveBeenCalledTimes(2);
    dispose();
  });
  it("is scoped to main, ignoring mutations outside", async () => {
    vi.useFakeTimers();
    load(normal);
    const cb = vi.fn();
    const dispose = createClaudeAdapter().observeChanges(cb);
    document.body.appendChild(document.createElement("div"));
    await flush();
    vi.advanceTimersByTime(300);
    expect(cb).not.toHaveBeenCalled();
    dispose();
  });
  it("re-scopes when main is replaced", async () => {
    vi.useFakeTimers();
    load(normal);
    const cb = vi.fn();
    const dispose = createClaudeAdapter().observeChanges(cb);
    const oldMain = document.querySelector("main")!;
    const newMain = document.createElement("main");
    oldMain.replaceWith(newMain); // observed root itself isn't mutated; body is not observed
    newMain.appendChild(document.createElement("div"));
    await flush();
    // mutation inside the new (unobserved) main is missed until the next observed mutation,
    // so poke the old root's subtree, which triggers the re-scope check:
    oldMain.appendChild(document.createElement("div"));
    await flush();
    vi.advanceTimersByTime(150);
    newMain.appendChild(document.createElement("div"));
    await flush();
    vi.advanceTimersByTime(150);
    expect(cb.mock.calls.length).toBeGreaterThanOrEqual(2);
    dispose();
  });
  it("disposer disconnects and cancels pending callback", async () => {
    vi.useFakeTimers();
    load(normal);
    const cb = vi.fn();
    const dispose = createClaudeAdapter().observeChanges(cb);
    document.querySelector("#thread")!.appendChild(document.createElement("div"));
    await flush();
    dispose();
    vi.advanceTimersByTime(300);
    document.querySelector("#thread")!.appendChild(document.createElement("div"));
    await flush();
    vi.advanceTimersByTime(300);
    expect(cb).not.toHaveBeenCalled();
  });
});
