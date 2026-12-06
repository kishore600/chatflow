import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import normal from "../../../../../tests/adapter-fixtures/gemini/normal-conversation.html?raw";
import noIds from "../../../../../tests/adapter-fixtures/gemini/no-container-ids.html?raw";
import home from "../../../../../tests/adapter-fixtures/gemini/no-conversation.html?raw";
import changed from "../../../../../tests/adapter-fixtures/gemini/changed-layout.html?raw";
import live from "../../../../../tests/adapter-fixtures/gemini/chat-window-2026-12.html?raw";
import { createGeminiAdapter } from "./index";

const ID = "1a2b3c4d5e6f7a8b";
const load = (html: string, path = `/app/${ID}`) => {
  document.body.innerHTML = html;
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

/** Make the fixture idle (no stop button, no busy marker). */
const makeIdle = () => {
  document.querySelector(".send-button")!.setAttribute("class", "send-button");
  document.querySelector(".send-button")!.setAttribute("aria-label", "Send message");
  document.querySelector("[aria-busy]")!.removeAttribute("aria-busy");
};

beforeEach(() => {
  document.body.innerHTML = "";
});
afterEach(() => {
  vi.useRealTimers();
});

describe("matches", () => {
  const a = createGeminiAdapter();
  it("accepts gemini host", () => {
    expect(a.matches(new URL(`https://gemini.google.com/app/${ID}`))).toBe(true);
    expect(a.matches(new URL("https://gemini.google.com/u/1/app"))).toBe(true);
  });
  it("rejects other hosts", () => {
    expect(a.matches(new URL("https://notebooklm.google.com/"))).toBe(false);
    expect(a.matches(new URL("https://gemini.google.com.evil.example/app"))).toBe(false);
  });
  it("exposes id and version", () => {
    expect(a.id).toBe("gemini");
    expect(a.version).toBe("0.2.0");
  });
});

describe("detectConversation", () => {
  it("ready with container ids, URL id and side-nav title", () => {
    load(normal);
    expect(createGeminiAdapter().detectConversation()).toMatchObject({
      status: "ready",
      conversationKey: ID,
      title: "Reversing lists",
      issues: [],
    });
  });
  it("handles /u/<n>/app and /gem/<gem>/<id>", () => {
    load(normal, `/u/2/app/${ID}`);
    expect(createGeminiAdapter().detectConversation()).toMatchObject({ conversationKey: ID });
    load(normal, `/gem/storybook/${ID}`);
    expect(createGeminiAdapter().detectConversation()).toMatchObject({ conversationKey: ID });
  });
  it("omits title when side nav has none", () => {
    load(noIds);
    const r = createGeminiAdapter().detectConversation();
    expect(r).not.toHaveProperty("title");
  });
  it("degraded without container ids", () => {
    load(noIds);
    const r = createGeminiAdapter().detectConversation();
    expect(r.status).toBe("degraded");
    expect(r.issues).toContain("no conversation-container ids; using positional keys");
  });
  it("/app with messages is degraded pending-new-chat", () => {
    load(normal, "/app");
    const r = createGeminiAdapter().detectConversation();
    expect(r.status).toBe("degraded");
    if (r.status !== "unsupported") expect(r.conversationKey).toBe("pending-new-chat");
  });
  it("new chat page is not-a-conversation", () => {
    load(home, "/app");
    expect(createGeminiAdapter().detectConversation()).toMatchObject({
      status: "unsupported",
      reason: "not-a-conversation",
    });
  });
  it("containers without role markers is layout-changed", () => {
    load(changed);
    expect(createGeminiAdapter().detectConversation()).toMatchObject({
      status: "unsupported",
      reason: "layout-changed",
    });
  });
  it("conversation URL with empty chat window is no-messages", () => {
    load("<chat-window></chat-window>");
    expect(createGeminiAdapter().detectConversation()).toMatchObject({ reason: "no-messages" });
  });
  it("no chat container at all on a conversation URL is layout-changed", () => {
    load("<div></div>");
    expect(createGeminiAdapter().detectConversation()).toMatchObject({ reason: "layout-changed" });
  });
});

describe("getMessages", () => {
  it("returns order, roles, derived keys and labels", () => {
    load(normal);
    const msgs = createGeminiAdapter().getMessages();
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(msgs.map((m) => m.ordinal)).toEqual([0, 1, 2, 3]);
    expect(msgs[0]).toMatchObject({
      key: "c_0001:user",
      keyConfidence: "derived",
      label: "How do I reverse a list in Python?", // hidden "You said" prefix excluded
    });
    expect(msgs[1]).toMatchObject({ key: "c_0001:model", keyConfidence: "derived" });
    expect(msgs[1]?.label).toBeUndefined();
    expect(msgs[0]?.providerMessageId).toBeUndefined();
    const long = msgs[2]?.label ?? "";
    expect(long.length).toBeLessThanOrEqual(81);
    expect(long.endsWith("…")).toBe(true);
    expect(long).not.toMatch(/\s{2}|\n/);
  });
  it("positional/derived keys without container ids, unique and stable", () => {
    load(noIds);
    const msgs = createGeminiAdapter().getMessages();
    expect(msgs[0]).toMatchObject({ keyConfidence: "derived", role: "user", label: "First question" });
    expect(msgs[1]).toMatchObject({ keyConfidence: "positional", key: "model-1" });
    expect(new Set(msgs.map((m) => m.key)).size).toBe(4);
    expect(createGeminiAdapter().getMessages()).toEqual(msgs);
  });
  it("stable across an identical re-render", () => {
    load(normal);
    const a = createGeminiAdapter();
    const before = a.getMessages();
    const h = document.querySelector("#history")!;
    const html = h.innerHTML;
    h.innerHTML = html;
    expect(a.getMessages()).toEqual(before);
  });
  it("never returns duplicate keys (streaming re-render)", () => {
    load(normal);
    const dup = document.querySelector("#c_0002")!.cloneNode(true);
    document.querySelector("#history")!.appendChild(dup);
    const a = createGeminiAdapter();
    const keys = a.getMessages().map((m) => m.key);
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(4);
    expect(a.detectConversation().issues).toContain("duplicate container ids ignored");
  });
  it("counts a fallback class nested in user-query once", () => {
    load(normal);
    document.querySelector("user-query")!.insertAdjacentHTML("beforeend", '<div class="user-query-container">x</div>');
    expect(createGeminiAdapter().getMessages()).toHaveLength(4);
  });
});

describe("getMessageElement", () => {
  it("finds by key, null when unknown", () => {
    load(normal);
    const a = createGeminiAdapter();
    expect(a.getMessageElement("c_0001:model")?.tagName).toBe("MODEL-RESPONSE");
    expect(a.getMessageElement("c_0002:user")?.tagName).toBe("USER-QUERY");
    expect(a.getMessageElement("nope")).toBeNull();
  });
  it("finds derived-key elements", () => {
    load(noIds);
    const a = createGeminiAdapter();
    expect(a.getMessageElement(a.getMessages()[2]!.key)?.textContent).toContain("Second question");
  });
});

describe("getReadingBlocks", () => {
  it("returns outermost blocks only, excluding action buttons", () => {
    load(normal);
    const a = createGeminiAdapter();
    const blocks = a.getReadingBlocks(a.getMessageElement("c_0001:model")!);
    expect(blocks.map((b) => b.tagName)).toEqual(["H2", "P", "LI", "LI", "BLOCKQUOTE", "PRE", "TABLE"]);
    for (const b of blocks) for (const o of blocks) if (b !== o) expect(o.contains(b)).toBe(false);
  });
  it("works on a user query and returns [] when nothing readable", () => {
    load(normal);
    const a = createGeminiAdapter();
    expect(a.getReadingBlocks(a.getMessageElement("c_0001:user")!)).toHaveLength(1);
    expect(a.getReadingBlocks(document.createElement("div"))).toEqual([]);
  });
});

describe("composer and streaming", () => {
  it("finds the Quill composer", () => {
    load(normal);
    expect(createGeminiAdapter().getComposer()?.classList.contains("ql-editor")).toBe(true);
  });
  it("falls back to textarea, null when absent", () => {
    load(noIds);
    expect(createGeminiAdapter().getComposer()?.tagName).toBe("TEXTAREA");
    load("<chat-window></chat-window>");
    expect(createGeminiAdapter().getComposer()).toBeNull();
  });
  it("stop button => streaming", () => {
    load(normal);
    expect(createGeminiAdapter().getStreamingState()).toBe("streaming");
  });
  it("busy last response alone => streaming; idle with send button; unknown with nothing", () => {
    load(normal);
    const a = createGeminiAdapter();
    document.querySelector(".send-button")!.remove();
    expect(a.getStreamingState()).toBe("streaming"); // aria-busy on last response
    document.querySelector("[aria-busy]")!.removeAttribute("aria-busy");
    expect(a.getStreamingState()).toBe("unknown");
    document.querySelector("input-area-v2")!.insertAdjacentHTML("beforeend", '<button aria-label="Send message"></button>');
    expect(a.getStreamingState()).toBe("idle");
  });
  it("busy marker on an earlier response is ignored", () => {
    load(normal);
    makeIdle();
    document.querySelector("#c_0001 message-content")!.setAttribute("aria-busy", "true");
    expect(createGeminiAdapter().getStreamingState()).toBe("idle");
  });
});

describe("scroll container and insets", () => {
  it("finds infinite-scroller and caches it", () => {
    load(normal);
    const s = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(s);
    const a = createGeminiAdapter();
    expect(a.getScrollContainer()).toBe(s);
    expect(a.getScrollContainer()).toBe(s);
  });
  it("falls back to document.scrollingElement", () => {
    load(normal);
    expect(createGeminiAdapter().getScrollContainer()).toBe(document.scrollingElement ?? document.documentElement);
  });
  it("revalidates when the cached container is replaced", () => {
    load(normal);
    const a = createGeminiAdapter();
    const s1 = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(s1);
    expect(a.getScrollContainer()).toBe(s1);
    const s2 = s1.cloneNode(true) as HTMLElement;
    s1.replaceWith(s2);
    stubScroller(s2);
    expect(a.getScrollContainer()).toBe(s2);
  });
  it("top inset from fixed top bar, 0 otherwise", () => {
    load(normal);
    const s = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(s);
    const bar = document.querySelector<HTMLElement>("#topbar")!;
    const a = createGeminiAdapter();
    expect(a.getTopInset()).toBe(0);
    bar.style.position = "fixed";
    s.getBoundingClientRect = () => rect(0, 500);
    bar.getBoundingClientRect = () => rect(0, 64);
    expect(a.getTopInset()).toBe(64);
    bar.getBoundingClientRect = () => rect(-200, -150);
    expect(a.getTopInset()).toBe(0);
  });
  it("bottom inset: 0 when composer is in-flow below the scroller", () => {
    load(normal);
    const s = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(s);
    s.getBoundingClientRect = () => rect(0, 500);
    document.querySelector<HTMLElement>("#input-area")!.getBoundingClientRect = () => rect(500, 580);
    expect(createGeminiAdapter().getBottomInset()).toBe(0);
  });
  it("bottom inset: floating composer overlapping the scroller", () => {
    load(normal);
    const s = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(s);
    s.getBoundingClientRect = () => rect(0, 500);
    const input = document.querySelector<HTMLElement>("#input-area")!;
    input.style.position = "absolute";
    input.getBoundingClientRect = () => rect(420, 500);
    expect(createGeminiAdapter().getBottomInset()).toBe(80);
  });
  it("bottom inset ignores a positioned ancestor that contains the conversation", () => {
    load(normal);
    const s = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(s);
    s.getBoundingClientRect = () => rect(0, 500);
    const win = document.querySelector<HTMLElement>("chat-window")!;
    win.style.position = "absolute";
    win.getBoundingClientRect = () => rect(0, 500);
    expect(createGeminiAdapter().getBottomInset()).toBe(0);
  });
});

describe("health", () => {
  it("ready for a full page", () => {
    load(normal);
    stubScroller(document.querySelector<HTMLElement>("#scroller")!);
    expect(createGeminiAdapter().health()).toEqual({
      adapterId: "gemini",
      adapterVersion: "0.2.0",
      status: "ready",
      issues: [],
    });
  });
  it("degraded when ids, composer and scroller are missing, with no conversation text", () => {
    load(noIds);
    document.querySelector("textarea")!.remove();
    const h = createGeminiAdapter().health();
    expect(h.status).toBe("degraded");
    expect(h.issues).toEqual(
      expect.arrayContaining([
        "no conversation-container ids; using positional keys",
        "composer not found",
        "scrollable ancestor not found; using document scroller",
      ]),
    );
    expect(h.issues.join(" ")).not.toMatch(/question|answer/i);
  });
  it("unsupported on home and on changed layout", () => {
    load(home, "/app");
    expect(createGeminiAdapter().health().status).toBe("unsupported");
    load(changed);
    expect(createGeminiAdapter().health().status).toBe("unsupported");
  });
});

describe("observeChanges", () => {
  const flush = async () => {
    await Promise.resolve();
    await Promise.resolve();
  };
  it("fires once per burst and again for a later burst", async () => {
    vi.useFakeTimers();
    load(normal);
    const cb = vi.fn();
    const dispose = createGeminiAdapter().observeChanges(cb);
    const h = document.querySelector("#history")!;
    for (let i = 0; i < 5; i++) h.appendChild(document.createElement("div"));
    await flush();
    h.firstElementChild!.querySelector("p")!.textContent = "changed";
    await flush();
    expect(cb).not.toHaveBeenCalled();
    vi.advanceTimersByTime(150);
    expect(cb).toHaveBeenCalledTimes(1);
    h.appendChild(document.createElement("div"));
    await flush();
    vi.advanceTimersByTime(150);
    expect(cb).toHaveBeenCalledTimes(2);
    dispose();
  });
  it("is scoped to the chat history, ignoring mutations outside", async () => {
    vi.useFakeTimers();
    load(normal);
    const cb = vi.fn();
    const dispose = createGeminiAdapter().observeChanges(cb);
    document.querySelector("nav")!.appendChild(document.createElement("div"));
    await flush();
    vi.advanceTimersByTime(300);
    expect(cb).not.toHaveBeenCalled();
    dispose();
  });
  it("re-scopes when the root is replaced", async () => {
    vi.useFakeTimers();
    load(normal);
    const cb = vi.fn();
    const dispose = createGeminiAdapter().observeChanges(cb);
    const old = document.querySelector("infinite-scroller")!;
    const fresh = old.cloneNode(true) as HTMLElement;
    old.replaceWith(fresh);
    vi.advanceTimersByTime(1100); // poll notices replacement
    expect(cb).toHaveBeenCalledTimes(1);
    fresh.querySelector("#history")!.appendChild(document.createElement("div"));
    await flush();
    vi.advanceTimersByTime(150);
    expect(cb).toHaveBeenCalledTimes(2);
    dispose();
  });
  it("disposer disconnects and cancels pending callback", async () => {
    vi.useFakeTimers();
    load(normal);
    const cb = vi.fn();
    const dispose = createGeminiAdapter().observeChanges(cb);
    document.querySelector("#history")!.appendChild(document.createElement("div"));
    await flush();
    dispose();
    vi.advanceTimersByTime(300);
    document.querySelector("#history")!.appendChild(document.createElement("div"));
    await flush();
    vi.advanceTimersByTime(2000);
    expect(cb).not.toHaveBeenCalled();
  });
});

describe("2026-12 page (structure recorded from the live site)", () => {
  const CHAT = "/app/cc7047985294bb55";

  it("finds the chat, not the side nav's list, which is also an <infinite-scroller>", () => {
    load(live, CHAT);
    document.title = "System Test - Google Gemini";
    const a = createGeminiAdapter();
    expect(a.detectConversation()).toMatchObject({
      status: "ready",
      conversationKey: "cc7047985294bb55",
      title: "System Test",
      issues: [],
    });
    const msgs = a.getMessages();
    expect(msgs.map((m) => [m.key, m.role, m.label])).toEqual([
      ["c87bf8bc7829f0a9:user", "user", "Is this thing on?"],
      ["c87bf8bc7829f0a9:model", "assistant", undefined],
    ]);
  });

  it("keeps a quoted line apart from the question after it (one <p> per line)", () => {
    load(live, CHAT);
    document.querySelector(".query-text")!.insertAdjacentHTML(
      "beforeend",
      '<p class="query-text-line"><span>&gt; Loud and clear.</span></p><p class="query-text-line"><br></p>' +
        '<p class="query-text-line"><span>Why so loud?</span></p>',
    );
    document.querySelector(".query-text-line")!.remove();
    const label = createGeminiAdapter().getMessages()[0]?.label;
    expect(label).toBe("Why so loud? “Loud and clear.”");
  });

  it("a just-sent turn without an id yet doesn't make the page 'limited support'", () => {
    load(live, CHAT);
    const turn = document.querySelector(".conversation-container")!;
    const pending = turn.cloneNode(true) as Element;
    pending.removeAttribute("id");
    turn.after(pending);
    const a = createGeminiAdapter();
    expect(a.detectConversation()).toMatchObject({ status: "ready", issues: [] });
    expect(a.getMessages().map((m) => m.key)).toEqual([
      "c87bf8bc7829f0a9:user",
      "c87bf8bc7829f0a9:model",
      expect.stringMatching(/^user-2-[0-9a-f]{6}$/),
      "model-3",
    ]);
    // An id-less turn before one with an id is a real layout change.
    turn.before(pending.cloneNode(true));
    expect(a.detectConversation().status).toBe("degraded");
  });

  it("re-reads when a new turn gets its id (keys change then)", async () => {
    load(live, CHAT);
    const a = createGeminiAdapter();
    let calls = 0;
    const stop = a.observeChanges(() => calls++);
    document.querySelector(".conversation-container")!.id = "d00000000000000a";
    await new Promise((r) => setTimeout(r, 250));
    stop();
    expect(calls).toBe(1);
    expect(a.getMessages()[0]?.key).toBe("d00000000000000a:user");
  });

  it("uses the chat's own scroller even before the chat overflows it", () => {
    load(live, CHAT);
    const a = createGeminiAdapter();
    expect(a.getScrollContainer()).toBe(document.querySelector("#scroller"));
    expect(a.health()).toMatchObject({ status: "ready", issues: [] });
  });

  it("reads the answer's paragraphs, not the action buttons", () => {
    load(live, CHAT);
    const a = createGeminiAdapter();
    const blocks = a.getReadingBlocks(a.getMessageElement("c87bf8bc7829f0a9:model")!);
    expect(blocks.map((b) => b.textContent)).toEqual(["Loud and clear.", "What should we try next?"]);
  });

  it("idle while the dictation button shows; the composer is the Quill editor", () => {
    load(live, CHAT);
    const a = createGeminiAdapter();
    expect(a.getStreamingState()).toBe("idle");
    expect(a.getComposer()?.classList.contains("ql-editor")).toBe(true);
  });

  it("the title ignores a bare product name", () => {
    load(live, CHAT);
    document.title = "Google Gemini";
    expect(createGeminiAdapter().detectConversation()).not.toHaveProperty("title");
  });
});
