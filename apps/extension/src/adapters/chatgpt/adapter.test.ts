import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import normal from "../../../../../tests/adapter-fixtures/chatgpt/normal-conversation.html?raw";
import noIds from "../../../../../tests/adapter-fixtures/chatgpt/no-message-ids.html?raw";
import home from "../../../../../tests/adapter-fixtures/chatgpt/no-conversation.html?raw";
import changed from "../../../../../tests/adapter-fixtures/chatgpt/changed-layout.html?raw";
import octane from "../../../../../tests/adapter-fixtures/chatgpt/octane-conversation.html?raw";
import appShell from "../../../../../tests/adapter-fixtures/chatgpt/app-shell-conversation.html?raw";
import { createChatGptAdapter } from "./index";

const load = (html: string, path = "/c/abc-123", title = "") => {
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
  const a = createChatGptAdapter();
  it("accepts chatgpt hosts incl. legacy", () => {
    expect(a.matches(new URL("https://chatgpt.com/c/x"))).toBe(true);
    expect(a.matches(new URL("https://chat.openai.com/c/x"))).toBe(true);
  });
  it("rejects other hosts", () => {
    expect(a.matches(new URL("https://claude.ai/chat/x"))).toBe(false);
    expect(a.matches(new URL("https://chatgpt.com.evil.example/"))).toBe(false);
  });
});

describe("detectConversation", () => {
  it("ready with /c/ id and provider ids", () => {
    load(normal, "/c/abc-123", "My chat");
    const r = createChatGptAdapter().detectConversation();
    expect(r).toMatchObject({ status: "ready", conversationKey: "abc-123", title: "My chat", issues: [] });
  });
  it("extracts id from GPT URLs", () => {
    load(normal, "/g/g-abc-helper/c/zzz-9");
    expect(createChatGptAdapter().detectConversation()).toMatchObject({ conversationKey: "zzz-9" });
  });
  it("degraded when ids are missing", () => {
    load(noIds);
    const r = createChatGptAdapter().detectConversation();
    expect(r.status).toBe("degraded");
    expect(r.issues).toContain("no data-message-id; using positional keys");
  });
  it("home page without messages is not-a-conversation", () => {
    load(home, "/");
    expect(createChatGptAdapter().detectConversation()).toMatchObject({
      status: "unsupported",
      reason: "not-a-conversation",
    });
  });
  it("new chat with messages before URL update is degraded", () => {
    load(normal, "/");
    const r = createChatGptAdapter().detectConversation();
    expect(r.status).toBe("degraded");
    if (r.status !== "unsupported") expect(r.conversationKey).toBe("pending-new-chat");
  });
  it("turns without role markers means layout-changed", () => {
    load(changed);
    expect(createChatGptAdapter().detectConversation()).toMatchObject({
      status: "unsupported",
      reason: "layout-changed",
    });
  });
  it("/c/ page with empty main is no-messages", () => {
    load("<main></main>");
    expect(createChatGptAdapter().detectConversation()).toMatchObject({ reason: "no-messages" });
  });
  it("no main at all on a /c/ URL is layout-changed", () => {
    load("<div></div>");
    expect(createChatGptAdapter().detectConversation()).toMatchObject({ reason: "layout-changed" });
  });
});

describe("getMessages", () => {
  it("returns order, roles, ids and labels", () => {
    load(normal);
    const msgs = createChatGptAdapter().getMessages();
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(msgs.map((m) => m.ordinal)).toEqual([0, 1, 2, 3]);
    expect(msgs[0]).toMatchObject({
      key: "11111111-0000-0000-0000-000000000001",
      keyConfidence: "provider-id",
      providerMessageId: "11111111-0000-0000-0000-000000000001",
      label: "How do I reverse a list in Python?",
    });
    expect(msgs[1]?.label).toBeUndefined();
    const long = msgs[2]?.label ?? "";
    expect(long.length).toBeLessThanOrEqual(81);
    expect(long.endsWith("…")).toBe(true);
    expect(long).not.toMatch(/\s{2}|\n/);
  });
  it("derives keys without data-message-id", () => {
    load(noIds);
    const msgs = createChatGptAdapter().getMessages();
    expect(msgs[0]).toMatchObject({ keyConfidence: "derived", role: "user", label: "First question" });
    expect(msgs[1]).toMatchObject({ keyConfidence: "positional", key: "assistant-1" });
    expect(new Set(msgs.map((m) => m.key)).size).toBe(3);
    // stable across calls
    expect(createChatGptAdapter().getMessages()).toEqual(msgs);
  });
  it("never returns duplicate keys (streaming re-render)", () => {
    load(normal);
    const dup = document
      .querySelector('[data-message-id$="0004"]')!
      .closest("article")!
      .cloneNode(true);
    document.querySelector("#thread")!.appendChild(dup);
    const a = createChatGptAdapter();
    const keys = a.getMessages().map((m) => m.key);
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(4);
    expect(a.detectConversation().issues).toContain("duplicate message ids ignored");
  });
  it("ignores non user/assistant roles", () => {
    load(normal);
    document.querySelector("#thread")!.insertAdjacentHTML(
      "beforeend",
      '<div data-message-author-role="tool" data-message-id="t1">x</div>',
    );
    expect(createChatGptAdapter().getMessages()).toHaveLength(4);
  });
});

describe("getMessageElement", () => {
  it("finds by key, null when unknown", () => {
    load(normal);
    const a = createChatGptAdapter();
    const el = a.getMessageElement("11111111-0000-0000-0000-000000000002");
    expect(el?.getAttribute("data-message-author-role")).toBe("assistant");
    expect(a.getMessageElement("nope")).toBeNull();
  });
  it("finds derived-key elements", () => {
    load(noIds);
    const a = createChatGptAdapter();
    const k = a.getMessages()[2]!.key;
    expect(a.getMessageElement(k)?.textContent).toContain("Second question");
  });
});

describe("getReadingBlocks", () => {
  it("returns outermost blocks only, in document order", () => {
    load(normal);
    const a = createChatGptAdapter();
    const el = a.getMessageElement("11111111-0000-0000-0000-000000000002")!;
    const blocks = a.getReadingBlocks(el);
    expect(blocks.map((b) => b.tagName)).toEqual(["H2", "P", "LI", "LI", "BLOCKQUOTE", "PRE", "TABLE"]);
    for (const b of blocks) for (const o of blocks) if (b !== o) expect(o.contains(b)).toBe(false);
  });
  it("returns [] when there is nothing readable", () => {
    load(normal);
    const a = createChatGptAdapter();
    expect(a.getReadingBlocks(document.createElement("div"))).toEqual([]);
  });
});

describe("composer and streaming", () => {
  it("finds the composer", () => {
    load(normal);
    expect(createChatGptAdapter().getComposer()?.id).toBe("prompt-textarea");
  });
  it("falls back to textarea", () => {
    load(noIds);
    expect(createChatGptAdapter().getComposer()?.tagName).toBe("TEXTAREA");
  });
  it("null with no composer", () => {
    load("<main></main>");
    expect(createChatGptAdapter().getComposer()).toBeNull();
  });
  it("idle / streaming / unknown", () => {
    load(normal);
    const a = createChatGptAdapter();
    expect(a.getStreamingState()).toBe("idle");
    const send = document.querySelector('[data-testid="send-button"]')!;
    send.setAttribute("data-testid", "stop-button");
    expect(a.getStreamingState()).toBe("streaming");
    send.remove();
    expect(a.getStreamingState()).toBe("unknown");
    document.querySelector(".markdown")!.classList.add("result-streaming");
    expect(a.getStreamingState()).toBe("streaming");
  });
});

describe("scroll container and top inset", () => {
  it("finds the nearest scrollable ancestor and caches it", () => {
    load(normal);
    const scroller = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(scroller);
    const a = createChatGptAdapter();
    expect(a.getScrollContainer()).toBe(scroller);
    expect(a.getScrollContainer()).toBe(scroller);
  });
  it("falls back to document.scrollingElement", () => {
    load(normal);
    const a = createChatGptAdapter();
    expect(a.getScrollContainer()).toBe(document.scrollingElement ?? document.documentElement);
  });
  it("revalidates when the cached container is detached", () => {
    load(normal);
    const a = createChatGptAdapter();
    const s1 = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(s1);
    expect(a.getScrollContainer()).toBe(s1);
    // re-render: new scroller replaces old one
    const s2 = s1.cloneNode(true) as HTMLElement;
    s1.replaceWith(s2);
    stubScroller(s2);
    expect(a.getScrollContainer()).toBe(s2);
  });
  it("skips non-overflowing ancestors", () => {
    load(normal);
    const outer = document.querySelector<HTMLElement>("main")!;
    stubScroller(outer);
    const inner = document.querySelector<HTMLElement>("#scroller")!;
    inner.style.overflowY = "auto"; // overflow style but nothing to scroll
    expect(createChatGptAdapter().getScrollContainer()).toBe(outer);
  });
  it("top inset from sticky header, 0 otherwise", () => {
    load(normal);
    const a = createChatGptAdapter();
    const scroller = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(scroller);
    const header = document.querySelector<HTMLElement>("#page-header")!;
    expect(a.getTopInset()).toBe(0); // static position
    header.style.position = "sticky";
    scroller.getBoundingClientRect = () => rect(0, 500);
    header.getBoundingClientRect = () => rect(0, 56);
    expect(a.getTopInset()).toBe(56);
    header.getBoundingClientRect = () => rect(-200, -150); // scrolled away
    expect(a.getTopInset()).toBe(0);
  });
});

describe("bottom inset", () => {
  it("0 when composer sits below the scroller (normal flow)", () => {
    load(normal);
    const scroller = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(scroller);
    scroller.getBoundingClientRect = () => rect(0, 500);
    document.querySelector("form")!.getBoundingClientRect = () => rect(500, 580);
    expect(createChatGptAdapter().getBottomInset()).toBe(0);
  });
  it("overlap with a floating composer", () => {
    load(normal);
    const scroller = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(scroller);
    scroller.getBoundingClientRect = () => rect(0, 500);
    const form = document.querySelector<HTMLElement>("form")!;
    form.style.position = "absolute";
    form.getBoundingClientRect = () => rect(420, 520);
    expect(createChatGptAdapter().getBottomInset()).toBe(80);
  });
  it("uses the viewport when only the document scrolls", () => {
    load(normal);
    const form = document.querySelector<HTMLElement>("form")!;
    form.style.position = "fixed";
    form.getBoundingClientRect = () => rect(window.innerHeight - 90, window.innerHeight);
    expect(createChatGptAdapter().getBottomInset()).toBe(90);
  });
  it("0 for a static composer inside the scroller, and with no composer", () => {
    load(normal);
    const scroller = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(scroller);
    scroller.getBoundingClientRect = () => rect(0, 500);
    const form = document.querySelector<HTMLElement>("form")!;
    scroller.appendChild(form);
    form.getBoundingClientRect = () => rect(420, 500);
    expect(createChatGptAdapter().getBottomInset()).toBe(0);
    form.remove();
    expect(createChatGptAdapter().getBottomInset()).toBe(0);
  });
});

describe("health", () => {
  it("ready for a full page", () => {
    load(normal);
    stubScroller(document.querySelector<HTMLElement>("#scroller")!);
    expect(createChatGptAdapter().health()).toEqual({
      adapterId: "chatgpt",
      adapterVersion: createChatGptAdapter().version,
      status: "ready",
      issues: [],
    });
  });
  it("degraded with diagnostics-safe issues, no text", () => {
    load(noIds);
    const h = createChatGptAdapter().health();
    expect(h.status).toBe("degraded");
    expect(h.issues).toContain("no data-message-id; using positional keys");
    expect(h.issues.join(" ")).not.toMatch(/question|answer/i);
  });
  it("unsupported on home", () => {
    load(home, "/");
    expect(createChatGptAdapter().health().status).toBe("unsupported");
  });
});

describe("observeChanges", () => {
  const flush = async () => {
    await Promise.resolve(); // MutationObserver microtask
    await Promise.resolve();
  };
  it("fires once per burst and again for a later burst", async () => {
    vi.useFakeTimers();
    load(normal);
    const cb = vi.fn();
    const dispose = createChatGptAdapter().observeChanges(cb);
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
    const dispose = createChatGptAdapter().observeChanges(cb);
    document.body.appendChild(document.createElement("div"));
    await flush();
    vi.advanceTimersByTime(300);
    expect(cb).not.toHaveBeenCalled();
    dispose();
  });
  it("disposer disconnects and cancels pending callback", async () => {
    vi.useFakeTimers();
    load(normal);
    const cb = vi.fn();
    const dispose = createChatGptAdapter().observeChanges(cb);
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

// The newer ChatGPT web app (structure recorded from chatgpt.com on 2026-12-06).
describe("octane layout", () => {
  const CONV = "6b1564ec-da88-83ea-8ad6-4d415d4c688e";
  it("is ready at /uc/<id> with uuid element ids", () => {
    load(octane, `/uc/${CONV}`, "Sky colors");
    const a = createChatGptAdapter();
    expect(a.detectConversation()).toMatchObject({ status: "ready", conversationKey: CONV, issues: [] });
    const msgs = a.getMessages();
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(msgs.every((m) => m.keyConfidence === "provider-id")).toBe(true);
    expect(msgs[0]!.key).toBe("2e09f785-fc42-487b-ac49-3adbdfdc7da6");
  });
  it("also works at /c/<id>, and takes the id from the page when the URL has none", () => {
    load(octane, "/c/abc-123");
    expect(createChatGptAdapter().detectConversation()).toMatchObject({ status: "ready", conversationKey: "abc-123" });
    load(octane, "/");
    expect(createChatGptAdapter().detectConversation()).toMatchObject({ status: "ready", conversationKey: CONV });
  });
  it("labels user messages with their own words only (no 'You said:' or button text)", () => {
    load(octane, `/uc/${CONV}`);
    const labels = createChatGptAdapter().getMessages().filter((m) => m.role === "user").map((m) => m.label);
    expect(labels).toEqual(["Name three primary colors, as a bulleted list.", "Write three short paragraphs about why the sky is blue."]);
  });
  it("reads blocks from the assistant markdown", () => {
    load(octane, `/uc/${CONV}`);
    const a = createChatGptAdapter();
    const el = a.getMessageElement("ec08eb66-49cd-40f4-bb7b-85e0fe2cda21")!;
    const blocks = a.getReadingBlocks(el);
    expect(blocks).toHaveLength(3);
    expect(blocks.every((b) => b.tagName === "P")).toBe(true);
    expect(blocks[0]!.closest("[data-message-actions]")).toBeNull();
  });
  it("streaming: from the streaming message marker or the submit button's stop label", () => {
    load(octane, `/uc/${CONV}`);
    const a = createChatGptAdapter();
    expect(a.getStreamingState()).toBe("idle");
    const btn = document.querySelector<HTMLElement>("[data-composer-submit]")!;
    btn.setAttribute("aria-label", "Stop generating");
    expect(a.getStreamingState()).toBe("streaming");
    btn.setAttribute("aria-label", "Send message");
    document.querySelectorAll("li[data-message-role]")[3]!.setAttribute("data-message-streaming", "");
    expect(a.getStreamingState()).toBe("streaming");
  });
  it("uses the document scroller, the fixed composer and the fixed header without degrading", () => {
    load(octane, `/uc/${CONV}`);
    const a = createChatGptAdapter();
    expect(a.getComposer()?.id).toBe("mobile-composer-prompt");
    expect(a.getScrollContainer()).toBe(document.scrollingElement ?? document.documentElement);
    const footer = document.querySelector<HTMLElement>("footer[data-ds-composer]")!;
    footer.getBoundingClientRect = () => rect(window.innerHeight - 88, window.innerHeight);
    expect(a.getBottomInset()).toBe(88);
    const top = document.querySelector<HTMLElement>("[data-ds-top-chrome]")!;
    top.getBoundingClientRect = () => rect(0, 60);
    expect(a.getTopInset()).toBe(60);
    expect(a.health()).toMatchObject({ status: "ready", issues: [] });
  });
});

// The signed-in ChatGPT web app (structure recorded from chatgpt.com on 2026-12-06).
describe("app-shell layout", () => {
  const CONV = "6b12fd8e-7cdc-83ec-af83-1c6b03c31454";
  const realRects = Element.prototype.getClientRects;
  /** jsdom has no layout: treat everything outside a [hidden] subtree as rendered. */
  const withLayout = () => {
    Element.prototype.getClientRects = function (this: Element) {
      return (this.closest("[hidden]") ? [] : [rect(0, 10)]) as unknown as DOMRectList;
    };
  };
  afterEach(() => {
    Element.prototype.getClientRects = realRects;
  });

  it("reads the visible chat, not the hidden copy of the previous one", () => {
    withLayout();
    load(appShell, `/c/${CONV}`, "Garden plans");
    const a = createChatGptAdapter();
    expect(a.detectConversation()).toMatchObject({ status: "ready", conversationKey: CONV, issues: [] });
    const msgs = a.getMessages();
    expect(msgs.map((m) => `${m.role}:${m.key}`)).toEqual([
      "user:44af46fa-8158-4177-8da6-689040413fa8",
      "assistant:c8376821-2d88-408b-a517-b724cef71f0e",
      "user:5b5b5b5b-1111-4222-8333-444444444444",
      "assistant:6c6c6c6c-1111-4222-8333-555555555555",
    ]);
    expect(JSON.stringify(msgs)).not.toContain("HIDDEN-CHAT");
    expect(msgs.every((m) => m.keyConfidence === "provider-id")).toBe(true);
  });
  it("labels questions with the bubble text only, and skips in-between steps", () => {
    withLayout();
    load(appShell, `/c/${CONV}`);
    const a = createChatGptAdapter();
    const msgs = a.getMessages();
    expect(msgs.filter((m) => m.role === "user").map((m) => m.label)).toEqual([
      "How do I plan a small vegetable garden?",
      "Which vegetables are easiest for beginners?",
    ]);
    // The intermediate response body is not a message.
    expect(msgs.some((m) => m.key.startsWith("0d0d0d0d"))).toBe(false);
  });
  it("reads blocks from the answer, and uses the inner scroller, composer and header", () => {
    withLayout();
    load(appShell, `/c/${CONV}`);
    const a = createChatGptAdapter();
    const blocks = a.getReadingBlocks(a.getMessageElement("c8376821-2d88-408b-a517-b724cef71f0e")!);
    expect(blocks.map((b) => b.tagName)).toEqual(["H2", "LI", "LI", "P"]);
    const visibleScroller = document.querySelectorAll<HTMLElement>(".thread-scroll-container")[1]!;
    stubScroller(visibleScroller);
    expect(a.getScrollContainer()).toBe(visibleScroller);
    const composer = a.getComposer()!;
    expect(composer.closest("[hidden]")).toBeNull();
    expect(composer.getAttribute("contenteditable")).toBe("true");
    expect(a.health()).toMatchObject({ status: "ready", issues: [] });
  });
  it("streaming follows the newest turn's state in the visible chat", () => {
    withLayout();
    load(appShell, `/c/${CONV}`);
    const a = createChatGptAdapter();
    expect(a.getStreamingState()).toBe("idle");
    const states = document.querySelectorAll("main")[1]!.querySelectorAll("[data-talvt-turn-state]");
    states[states.length - 1]!.setAttribute("data-talvt-turn-state", "streaming");
    expect(a.getStreamingState()).toBe("streaming");
  });
  it("switches to the newly visible chat even when the watched one never mutates", async () => {
    vi.useFakeTimers();
    withLayout();
    load(appShell, `/c/${CONV}`);
    const a = createChatGptAdapter();
    const cb = vi.fn();
    const stop = a.observeChanges(cb);
    // The app swaps which copy is visible by toggling the wrappers' hidden attribute.
    const wrappers = document.querySelectorAll<HTMLElement>("#root > div");
    wrappers[0]!.hidden = false;
    wrappers[1]!.hidden = true;
    vi.advanceTimersByTime(1200);
    expect(cb).toHaveBeenCalled();
    expect(a.getMessages()[0]!.key).toBe("99999999-0000-4000-8000-000000000001");
    stop();
  });
});
