import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import normal from "../../../../../tests/adapter-fixtures/notebooklm/normal-conversation.html?raw";
import home from "../../../../../tests/adapter-fixtures/notebooklm/no-conversation.html?raw";
import changed from "../../../../../tests/adapter-fixtures/notebooklm/changed-layout.html?raw";
import empty from "../../../../../tests/adapter-fixtures/notebooklm/empty-notebook.html?raw";
import { createNotebookLmAdapter } from "./index";

const ID = "9f8e7d6c-1234-4abc-9def-0123456789ab";
const load = (html: string, path = `/notebook/${ID}`) => {
  document.body.innerHTML = html;
  window.history.pushState({}, "", path);
};

const stubScroller = (el: HTMLElement, scrollHeight = 2000, clientHeight = 500) => {
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: scrollHeight });
  Object.defineProperty(el, "clientHeight", { configurable: true, value: clientHeight });
  el.style.overflowY = "auto";
};

const rect = (top: number, bottom: number) =>
  ({ top, bottom, height: bottom - top, left: 0, right: 0, width: 0, x: 0, y: top, toJSON() {} }) as DOMRect;

const makeIdle = () => document.querySelector(".thinking-message")!.remove();

beforeEach(() => {
  document.body.innerHTML = "";
});
afterEach(() => {
  vi.useRealTimers();
});

describe("matches", () => {
  const a = createNotebookLmAdapter();
  it("accepts notebooklm host only", () => {
    expect(a.matches(new URL(`https://notebooklm.google.com/notebook/${ID}`))).toBe(true);
    expect(a.matches(new URL("https://notebooklm.google.com/"))).toBe(true);
    expect(a.matches(new URL("https://gemini.google.com/app"))).toBe(false);
    expect(a.matches(new URL("https://notebooklm.google.com.evil.example/"))).toBe(false);
  });
  it("exposes id and version", () => {
    expect(a.id).toBe("notebooklm");
    expect(a.version).toBe("0.1.0");
  });
});

describe("detectConversation", () => {
  it("degraded (positional keys) with notebook key and title", () => {
    load(normal);
    expect(createNotebookLmAdapter().detectConversation()).toEqual({
      status: "degraded",
      conversationKey: `notebook:${ID}`,
      title: "Research notebook",
      issues: ["no stable message ids; using positional keys"],
    });
  });
  it("supports /u/<n>/notebook/<id>", () => {
    load(normal, `/u/1/notebook/${ID}`);
    expect(createNotebookLmAdapter().detectConversation()).toMatchObject({ conversationKey: `notebook:${ID}` });
  });
  it("home is not-a-conversation", () => {
    load(home, "/");
    expect(createNotebookLmAdapter().detectConversation()).toMatchObject({
      status: "unsupported",
      reason: "not-a-conversation",
    });
  });
  it("notebook URL without a chat panel is layout-changed", () => {
    load(home);
    expect(createNotebookLmAdapter().detectConversation()).toMatchObject({ reason: "layout-changed" });
  });
  it("messages without role markers is layout-changed", () => {
    load(changed);
    expect(createNotebookLmAdapter().detectConversation()).toMatchObject({
      status: "unsupported",
      reason: "layout-changed",
    });
  });
  it("empty chat is no-messages", () => {
    load(empty);
    expect(createNotebookLmAdapter().detectConversation()).toMatchObject({ reason: "no-messages" });
  });
  it("omits title when not found", () => {
    load(normal);
    document.querySelector(".notebook-title")!.remove();
    expect(createNotebookLmAdapter().detectConversation()).not.toHaveProperty("title");
  });
  it("reads title from an input", () => {
    load(normal);
    document.querySelector(".notebook-title")!.outerHTML = '<editable-project-title><input value=" My  NB "></editable-project-title>';
    expect(createNotebookLmAdapter().detectConversation()).toMatchObject({ title: "My NB" });
  });
});

describe("getMessages", () => {
  it("returns order, roles, positional keys and labels from the chat panel only", () => {
    load(normal);
    const msgs = createNotebookLmAdapter().getMessages();
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(msgs.map((m) => m.ordinal)).toEqual([0, 1, 2, 3]);
    expect(msgs[0]).toMatchObject({ keyConfidence: "derived", label: "What are the key findings?" });
    expect(msgs[1]).toMatchObject({ key: "assistant-1", keyConfidence: "positional" });
    expect(msgs[1]?.label).toBeUndefined();
    const long = msgs[2]?.label ?? "";
    expect(long.length).toBeLessThanOrEqual(81);
    expect(long.endsWith("…")).toBe(true);
    expect(long).not.toMatch(/\s{2}|\n/);
    expect(JSON.stringify(msgs)).not.toMatch(/DECOY|PANE-TEXT/);
  });
  it("labels exclude citation buttons", () => {
    load(normal);
    document.querySelector(".from-user-container .message-text-content")!.insertAdjacentHTML(
      "beforeend",
      '<button class="citation-marker">7</button>',
    );
    expect(createNotebookLmAdapter().getMessages()[0]?.label).toBe("What are the key findings?");
  });
  it("unique keys and stable across calls and identical re-render", () => {
    load(normal);
    const a = createNotebookLmAdapter();
    const msgs = a.getMessages();
    expect(new Set(msgs.map((m) => m.key)).size).toBe(4);
    expect(a.getMessages()).toEqual(msgs);
    const c = document.querySelector("#scroller")!;
    const html = c.innerHTML;
    c.innerHTML = html;
    expect(a.getMessages()).toEqual(msgs);
  });
  it("collapses a stale+fresh copy of the streaming answer", () => {
    load(normal);
    const pairs = document.querySelectorAll(".chat-message-pair");
    const dup = pairs[1]!.querySelector(".to-user-container")!.closest("chat-message")!.cloneNode(true);
    pairs[1]!.appendChild(dup);
    const a = createNotebookLmAdapter();
    expect(a.getMessages()).toHaveLength(4);
    expect(a.detectConversation().issues).toContain("duplicate message elements ignored");
  });
  it("keeps legitimately repeated questions separated by an answer", () => {
    load(normal);
    const c = document.querySelector("#scroller")!;
    c.appendChild(c.children[0]!.cloneNode(true));
    const msgs = createNotebookLmAdapter().getMessages();
    expect(msgs).toHaveLength(6);
    expect(new Set(msgs.map((m) => m.key)).size).toBe(6);
  });
  it("handles flat chat-message siblings without a pair wrapper", () => {
    load(`<chat-panel><chat-message><div class="from-user-container">Q one</div></chat-message>
      <chat-message><div class="to-user-container">A one</div></chat-message><textarea></textarea></chat-panel>`);
    expect(createNotebookLmAdapter().getMessages().map((m) => m.role)).toEqual(["user", "assistant"]);
  });
  it("classifies a bare chat-message wrapped by a marker", () => {
    load(`<chat-panel><div class="from-user-container"><chat-message>Q wrapped</chat-message></div></chat-panel>`);
    const msgs = createNotebookLmAdapter().getMessages();
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ role: "user", label: "Q wrapped" });
  });
});

describe("getMessageElement", () => {
  it("finds by key, null when unknown", () => {
    load(normal);
    const a = createNotebookLmAdapter();
    expect(a.getMessageElement("assistant-1")?.classList.contains("to-user-container")).toBe(true);
    expect(a.getMessageElement(a.getMessages()[0]!.key)?.classList.contains("from-user-container")).toBe(true);
    expect(a.getMessageElement("nope")).toBeNull();
  });
});

describe("getReadingBlocks", () => {
  it("returns outermost blocks, excluding citation/controls", () => {
    load(normal);
    const a = createNotebookLmAdapter();
    const blocks = a.getReadingBlocks(a.getMessageElement("assistant-1")!);
    expect(blocks.map((b) => b.tagName)).toEqual(["H2", "P", "LI", "LI", "BLOCKQUOTE", "PRE", "TABLE"]);
    for (const b of blocks) for (const o of blocks) if (b !== o) expect(o.contains(b)).toBe(false);
    expect(blocks.some((b) => b.textContent?.includes("Save to note"))).toBe(false);
  });
  it("returns [] when nothing readable", () => {
    load(normal);
    expect(createNotebookLmAdapter().getReadingBlocks(document.createElement("div"))).toEqual([]);
  });
});

describe("composer and streaming", () => {
  it("finds the chat query box, not other textareas", () => {
    load(normal);
    expect(createNotebookLmAdapter().getComposer()?.classList.contains("query-box-input")).toBe(true);
    document.querySelector(".query-box-input")!.remove();
    // textarea fallback is still scoped to the chat panel; studio-notes must not be returned
    expect(createNotebookLmAdapter().getComposer()).toBeNull();
  });
  it("null without a chat panel", () => {
    load(home);
    expect(createNotebookLmAdapter().getComposer()).toBeNull();
  });
  it("loading indicator in last answer => streaming; idle with submit; unknown otherwise", () => {
    load(normal);
    const a = createNotebookLmAdapter();
    expect(a.getStreamingState()).toBe("streaming");
    makeIdle();
    expect(a.getStreamingState()).toBe("idle");
    document.querySelector('button[aria-label="Submit"]')!.remove();
    expect(a.getStreamingState()).toBe("unknown");
  });
  it("stop button => streaming; indicator on an earlier answer is ignored", () => {
    load(normal);
    makeIdle();
    document.querySelector(".to-user-container")!.insertAdjacentHTML("beforeend", '<div class="thinking-message"></div>');
    expect(createNotebookLmAdapter().getStreamingState()).toBe("idle");
    document.querySelector("#query-box")!.insertAdjacentHTML("beforeend", '<button aria-label="Stop generating"></button>');
    expect(createNotebookLmAdapter().getStreamingState()).toBe("streaming");
  });
  it("unknown without a chat panel", () => {
    load(home);
    expect(createNotebookLmAdapter().getStreamingState()).toBe("unknown");
  });
});

describe("scroll container and insets", () => {
  it("finds the chat panel scroller and caches it", () => {
    load(normal);
    const s = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(s);
    const a = createNotebookLmAdapter();
    expect(a.getScrollContainer()).toBe(s);
    expect(a.getScrollContainer()).toBe(s);
  });
  it("never escapes the chat panel into a scrollable page/pane ancestor", () => {
    load(normal);
    const panes = document.querySelector<HTMLElement>(".panes")!;
    stubScroller(panes);
    const a = createNotebookLmAdapter();
    expect(a.getScrollContainer()).toBe(document.scrollingElement ?? document.documentElement);
    expect(a.health().issues).toContain("chat scroll area not found; using document scroller");
  });
  it("empty chat uses the chat scroll area if it has overflow style", () => {
    load(empty);
    const s = document.querySelector<HTMLElement>("#scroller")!;
    s.style.overflowY = "auto";
    expect(createNotebookLmAdapter().getScrollContainer()).toBe(s);
  });
  it("top inset from sticky chat header, 0 otherwise", () => {
    load(normal);
    const s = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(s);
    const hdr = document.querySelector<HTMLElement>("#chat-header")!;
    const a = createNotebookLmAdapter();
    expect(a.getTopInset()).toBe(0);
    hdr.style.position = "sticky";
    s.getBoundingClientRect = () => rect(100, 600);
    hdr.getBoundingClientRect = () => rect(100, 148);
    expect(a.getTopInset()).toBe(48);
    hdr.getBoundingClientRect = () => rect(-50, 0);
    expect(a.getTopInset()).toBe(0);
  });
  it("bottom inset: 0 in-flow, overlap when floating", () => {
    load(normal);
    const s = document.querySelector<HTMLElement>("#scroller")!;
    stubScroller(s);
    s.getBoundingClientRect = () => rect(0, 500);
    const q = document.querySelector<HTMLElement>("#query-box")!;
    q.getBoundingClientRect = () => rect(500, 580);
    const a = createNotebookLmAdapter();
    expect(a.getBottomInset()).toBe(0);
    q.style.position = "absolute";
    q.getBoundingClientRect = () => rect(430, 500);
    expect(a.getBottomInset()).toBe(70);
  });
  it("insets are 0 without a chat panel", () => {
    load(home);
    const a = createNotebookLmAdapter();
    expect([a.getTopInset(), a.getBottomInset()]).toEqual([0, 0]);
  });
});

describe("health", () => {
  it("degraded but complete for a full page (positional keys only)", () => {
    load(normal);
    stubScroller(document.querySelector<HTMLElement>("#scroller")!);
    expect(createNotebookLmAdapter().health()).toEqual({
      adapterId: "notebooklm",
      adapterVersion: "0.1.0",
      status: "degraded",
      issues: ["no stable message ids; using positional keys"],
    });
  });
  it("lists composer/scroller issues without conversation text", () => {
    load(normal);
    document.querySelector(".query-box-input")!.remove();
    const h = createNotebookLmAdapter().health();
    expect(h.issues).toEqual(expect.arrayContaining(["composer not found", "chat scroll area not found; using document scroller"]));
    expect(h.issues.join(" ")).not.toMatch(/findings|methodology|revenue/i);
  });
  it("unsupported on home and changed layout", () => {
    load(home, "/");
    expect(createNotebookLmAdapter().health().status).toBe("unsupported");
    load(changed);
    expect(createNotebookLmAdapter().health().status).toBe("unsupported");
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
    const dispose = createNotebookLmAdapter().observeChanges(cb);
    const c = document.querySelector("#scroller")!;
    for (let i = 0; i < 5; i++) c.appendChild(document.createElement("div"));
    await flush();
    c.querySelector("p")!.textContent = "changed";
    await flush();
    expect(cb).not.toHaveBeenCalled();
    vi.advanceTimersByTime(150);
    expect(cb).toHaveBeenCalledTimes(1);
    c.appendChild(document.createElement("div"));
    await flush();
    vi.advanceTimersByTime(150);
    expect(cb).toHaveBeenCalledTimes(2);
    dispose();
  });
  it("ignores mutations in the sources and studio panes", async () => {
    vi.useFakeTimers();
    load(normal);
    const cb = vi.fn();
    const dispose = createNotebookLmAdapter().observeChanges(cb);
    document.querySelector("#sources")!.appendChild(document.createElement("div"));
    document.querySelector("#studio")!.appendChild(document.createElement("div"));
    await flush();
    vi.advanceTimersByTime(300);
    expect(cb).not.toHaveBeenCalled();
    dispose();
  });
  it("re-scopes when the chat panel is replaced", async () => {
    vi.useFakeTimers();
    load(normal);
    const cb = vi.fn();
    const dispose = createNotebookLmAdapter().observeChanges(cb);
    const old = document.querySelector("chat-panel")!;
    const fresh = old.cloneNode(true) as HTMLElement;
    old.replaceWith(fresh);
    vi.advanceTimersByTime(1100);
    expect(cb).toHaveBeenCalledTimes(1);
    fresh.querySelector("#scroller")!.appendChild(document.createElement("div"));
    await flush();
    vi.advanceTimersByTime(150);
    expect(cb).toHaveBeenCalledTimes(2);
    dispose();
  });
  it("disposer disconnects and cancels pending callback", async () => {
    vi.useFakeTimers();
    load(normal);
    const cb = vi.fn();
    const dispose = createNotebookLmAdapter().observeChanges(cb);
    document.querySelector("#scroller")!.appendChild(document.createElement("div"));
    await flush();
    dispose();
    vi.advanceTimersByTime(300);
    document.querySelector("#scroller")!.appendChild(document.createElement("div"));
    await flush();
    vi.advanceTimersByTime(2000);
    expect(cb).not.toHaveBeenCalled();
  });
});
