import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReadingAnchor } from "@chatflow/shared-types";
import { installChromeFake } from "../../test/chrome-fake";
import {
  MAX_CONVERSATIONS,
  MAX_LINKS_PER_CONVERSATION,
  listAllFollowUps,
  loadFollowUps,
  saveFollowUps,
} from "../../storage/follow-ups";
import { makeLabel } from "../../adapters/common/label";
import { QUOTE_MAX, formatQuoteDraft, insertDraft, trimQuote } from "./draft";
import {
  DRAFT_EXPIRY_MS,
  FollowUpTracker,
  REKEY_MS,
  type FollowUpLink,
  type Passage,
} from "./follow-ups";
import { displayLabel } from "./controller";

const anchor = (messageKey: string, blockIndex = 0): ReadingAnchor => ({
  platform: "chatgpt",
  conversationKey: "c1",
  messageKey,
  blockIndex,
  viewportOffset: 87,
  capturedAt: 0,
});
const passage = (answerKey = "a1", blockIndex = 1): Passage => ({
  answerKey,
  blockIndex,
  fingerprint: "abc123",
  sourceQuestionKey: "q1",
});

describe("quote drafts", () => {
  it("quotes each line, adds a blank line and the starter", () => {
    expect(formatQuoteDraft("First line\nsecond   line", "Explain this more simply: ")).toBe(
      "> First line\n> second line\n\nExplain this more simply: ",
    );
    expect(formatQuoteDraft("  just this  ")).toBe("> just this\n\n");
  });

  it("collapses spaces (incl. non-breaking), keeps single blank lines, cuts long quotes at a word", () => {
    expect(trimQuote("a   b\n\n\n\nc")).toBe("a b\n\nc");
    const long = "word ".repeat(200);
    const t = trimQuote(long);
    expect(t.length).toBeLessThanOrEqual(QUOTE_MAX);
    expect(t.endsWith("word…")).toBe(true);
  });

  it("writes into a textarea through the native setter and never submits", async () => {
    const form = document.createElement("form");
    let submitted = false;
    form.addEventListener("submit", (e) => {
      submitted = true;
      e.preventDefault();
    });
    const ta = document.createElement("textarea");
    form.append(ta);
    document.body.append(form);
    let inputs = 0;
    ta.addEventListener("input", () => inputs++);
    ta.value = "my own words";
    expect(await insertDraft(ta, "> quoted text here\n\n")).toBe(true);
    expect(ta.value).toBe("my own words\n\n> quoted text here\n\n");
    expect(inputs).toBe(1);
    expect(document.activeElement).toBe(ta);
    expect(submitted).toBe(false);
    form.remove();
  });

  describe("rich editors", () => {
    // jsdom has neither DataTransfer nor ClipboardEvent; the browser e2e covers the real ones.
    beforeEach(() => {
      class FakeDataTransfer {
        private data = new Map<string, string>();
        setData(type: string, value: string) {
          this.data.set(type, value);
        }
        getData(type: string) {
          return this.data.get(type) ?? "";
        }
      }
      class FakeClipboardEvent extends Event {
        clipboardData: FakeDataTransfer | null;
        constructor(type: string, init: EventInit & { clipboardData?: FakeDataTransfer } = {}) {
          super(type, init);
          this.clipboardData = init.clipboardData ?? null;
        }
      }
      vi.stubGlobal("DataTransfer", FakeDataTransfer);
      vi.stubGlobal("ClipboardEvent", FakeClipboardEvent);
    });
    afterEach(() => vi.unstubAllGlobals());

    it("pastes into a rich editor and reports success only when the text landed", async () => {
      const ed = document.createElement("div");
      ed.contentEditable = "true";
      document.body.append(ed);
      // A ProseMirror-like editor: handles paste itself.
      ed.addEventListener("paste", (e) => {
        e.preventDefault();
        ed.textContent += (e as ClipboardEvent).clipboardData?.getData("text/plain") ?? "";
      });
      expect(await insertDraft(ed, "> the quoted passage\n\n")).toBe(true);
      expect(ed.textContent).toContain("> the quoted passage");

      const dead = document.createElement("div");
      dead.contentEditable = "true";
      document.body.append(dead);
      dead.addEventListener("paste", (e) => e.preventDefault()); // swallows paste, no insertText in jsdom
      expect(await insertDraft(dead, "> nothing lands\n\n")).toBe(false);

      // An editor that takes the paste its own way (here: rewrites it) is never written to twice.
      const own = document.createElement("div");
      own.contentEditable = "true";
      document.body.append(own);
      let execs = 0;
      const exec = document.execCommand;
      document.execCommand = () => {
        execs++;
        return true;
      };
      own.addEventListener("paste", (e) => {
        e.preventDefault();
        own.textContent = "[quote block]";
      });
      expect(await insertDraft(own, "> a passage\n\n")).toBe(false);
      expect(execs).toBe(0);
      expect(own.textContent).toBe("[quote block]");
      document.execCommand = exec;
      own.remove();
      ed.remove();
      dead.remove();
    });

    it("keeps the caret on its own line when the editor trims pasted text (Gemini)", async () => {
      const ed = document.createElement("div");
      ed.setAttribute("contenteditable", "true"); // jsdom has no contentEditable property
      document.body.append(ed);
      const caretAtEnd = () => {
        const r = document.createRange();
        r.selectNodeContents(ed);
        r.collapse(false);
        document.getSelection()!.removeAllRanges();
        document.getSelection()!.addRange(r);
      };
      // Gemini's paste handler drops trailing line breaks and spaces, not a non-breaking space.
      ed.addEventListener("paste", (e) => {
        e.preventDefault();
        const t = (e as ClipboardEvent).clipboardData?.getData("text/plain") ?? "";
        ed.textContent = (ed.textContent ?? "") + t.replace(/[ \t\r\n]+$/, "");
        caretAtEnd();
      });
      const cmds: string[] = [];
      const exec = document.execCommand;
      // Backspace at the caret, in whichever editor holds it.
      document.execCommand = (cmd: string) => {
        cmds.push(cmd);
        const n = document.getSelection()?.anchorNode;
        const host = (n instanceof Element ? n : n?.parentElement)?.closest("[contenteditable]");
        if (cmd === "delete" && host) host.textContent = (host.textContent ?? "").slice(0, -1);
        return true;
      };
      try {
        expect(await insertDraft(ed, "> the quoted passage\n\n")).toBe(true);
        expect(ed.textContent).toBe("> the quoted passage\n\n");
        expect(cmds).toEqual(["delete"]);

        // A starter's trailing space survives too.
        ed.textContent = "";
        expect(await insertDraft(ed, "> a passage\n\nExplain this: ")).toBe(true);
        expect(ed.textContent).toBe("> a passage\n\nExplain this: ");

        // An editor that keeps the pasted end as is (ProseMirror) ends up the same.
        const plain = document.createElement("div");
        plain.setAttribute("contenteditable", "true");
        document.body.append(plain);
        let moveCaretAway = false;
        plain.addEventListener("paste", (e) => {
          e.preventDefault();
          plain.textContent = (e as ClipboardEvent).clipboardData?.getData("text/plain") ?? "";
          if (moveCaretAway) document.getSelection()!.removeAllRanges();
        });
        expect(await insertDraft(plain, "> kept\n\n")).toBe(true);
        expect(plain.textContent).toBe("> kept\n\n");

        // The caret left the editor: no delete anywhere, the harmless space stays.
        cmds.length = 0;
        plain.textContent = "";
        moveCaretAway = true;
        expect(await insertDraft(plain, "> kept\n\n")).toBe(true);
        expect(cmds).toEqual([]);
        expect(plain.textContent).toBe("> kept\n\n\u00a0");
        plain.remove();
      } finally {
        document.execCommand = exec;
        ed.remove();
      }
    });
  });
});

describe("FollowUpTracker", () => {
  let now = 1000;
  const tracker = () => new FollowUpTracker(() => now);
  beforeEach(() => {
    now = 1000;
  });

  it("links the first new question after the pin to the passage", () => {
    const t = tracker();
    t.pin(anchor("a1"), passage(), "manual", ["q1"], true);
    expect(t.top()?.state).toBe("drafting");
    const created = t.onQuestions(["q1", "q2"]);
    expect(created).toEqual([
      {
        followUpKey: "q2",
        sourceQuestionKey: "q1",
        answerKey: "a1",
        blockIndex: 1,
        fingerprint: "abc123",
        createdAt: 1000,
      },
    ]);
    expect(t.top()).toMatchObject({ state: "answering", followUpKey: "q2" });
    expect(t.onQuestions(["q1", "q2"])).toEqual([]);
    expect(t.linkFor("q2")?.answerKey).toBe("a1");
  });

  it("moves a fresh link when the provider re-keys the new turn (Gemini gives it its id later)", () => {
    const t = tracker();
    const known = ["c1:user", "c2:user"];
    t.pin(anchor("c2:model"), { ...passage("c2:model"), sourceQuestionKey: "c2:user" }, "manual", known, true);
    // The new turn shows up before the reply has an id: a temporary key.
    expect(t.onQuestions([...known, "user-2-ab12cd"])[0]?.followUpKey).toBe("user-2-ab12cd");
    // Between renders the turn can be missing for a moment: nothing to move to yet.
    expect(t.rekey(known)).toBe(false);
    // Then it gets its real id.
    expect(t.rekey([...known, "c3:user"])).toBe(true);
    expect(t.getLinks().map((l) => l.followUpKey)).toEqual(["c3:user"]);
    expect(t.linkFor("c3:user")).toMatchObject({ answerKey: "c2:model", sourceQuestionKey: "c2:user" });
    expect(t.top()?.followUpKey).toBe("c3:user");
    expect(t.onQuestions([...known, "c3:user"])).toEqual([]);
    expect(t.rekey([...known, "c3:user"])).toBe(false);
  });

  it("re-keys only into the follow-up's own place, and only for a while", () => {
    const t = tracker();
    t.reset([{ followUpKey: "q9", sourceQuestionKey: null, answerKey: "a0", createdAt: 1 }]);
    t.pin(anchor("a2"), passage("a2"), "manual", ["q1", "q2"], true);
    t.onQuestions(["q1", "q2", "tmp"]);
    // Older questions mounting above, or a question already linked elsewhere, never take it.
    expect(t.rekey(["q0", "q1", "q2"])).toBe(false);
    expect(t.rekey(["q1", "q2", "q9"])).toBe(false);
    expect(t.rekey(["q1", "q2", "q1"])).toBe(false);
    now += REKEY_MS + 1;
    expect(t.rekey(["q1", "q2", "q3"])).toBe(false);
    expect(t.linkFor("tmp")).not.toBeNull();
  });

  it("ignores older questions mounted later by a virtualized page", () => {
    const t = tracker();
    t.pin(anchor("a5"), passage("a5"), "manual", ["q5", "q6"], true);
    // Scrolling up mounts q3, q4 before the known ones: not follow-ups.
    expect(t.onQuestions(["q3", "q4", "q5", "q6"])).toEqual([]);
    // Known ones unmounted entirely: can't tell yet.
    expect(t.onQuestions(["q1", "q2"])).toEqual([]);
    expect(t.onQuestions(["q3", "q4", "q5", "q6", "q7"])[0]?.followUpKey).toBe("q7");
  });

  it("goes drafting → answering → answered with sending and streaming", () => {
    const t = tracker();
    t.pin(anchor("a1"), passage(), "lock", ["q1"], true);
    expect(t.markSent()).toBe(true);
    expect(t.top()?.state).toBe("answering");
    expect(t.onStreaming("idle")).toBe(false); // not answered before anything streamed
    t.onStreaming("streaming");
    expect(t.onStreaming("idle")).toBe(true);
    expect(t.top()?.state).toBe("answered");
    expect(t.markReading()).toBe(true);
    expect(t.onStreaming("streaming")).toBe(false); // reading: no longer tracked
  });

  it("waits for an answer already streaming at pin time to end before tracking", () => {
    const t = tracker();
    t.pin(anchor("a1"), passage(), "manual", ["q1"], true, true);
    expect(t.onStreaming("streaming")).toBe(false);
    expect(t.top()?.state).toBe("drafting");
    t.onStreaming("idle");
    t.onStreaming("streaming");
    expect(t.top()?.state).toBe("answering");
  });

  it("asking again before sending replaces the draft pin and keeps the mode to restore", () => {
    const t = tracker();
    t.pin(anchor("a1"), passage(), "follow", ["q1"], false);
    t.pin(anchor("a1", 3), passage("a1", 3), "lock", ["q1"], true);
    expect(t.depth()).toBe(1);
    expect(t.top()).toMatchObject({
      previousMode: "follow",
      explicit: true,
      passage: { blockIndex: 3 },
    });
  });

  it("stacks pins after sending so Back unwinds one level at a time", () => {
    const t = tracker();
    t.pin(anchor("a1"), passage(), "manual", ["q1"], true);
    t.onQuestions(["q1", "q2"]);
    t.markReading();
    t.pin(anchor("a2"), passage("a2"), "lock", ["q1", "q2"], true);
    expect(t.depth()).toBe(2);
    expect(t.pop()?.anchor.messageKey).toBe("a2");
    expect(t.top()?.anchor.messageKey).toBe("a1");
  });

  it("follows the reader's own scrolling until they go to read", () => {
    const t = tracker();
    t.pin(anchor("a1"), passage(), "manual", ["q1"], true);
    t.updateAnchor(anchor("a1", 4));
    expect(t.top()?.anchor.blockIndex).toBe(4);
    t.markReading();
    t.updateAnchor(anchor("q2", 0));
    expect(t.top()?.anchor.blockIndex).toBe(4);
  });

  it("drops unsent drafts after the expiry, newest first", () => {
    const t = tracker();
    t.pin(anchor("a1"), passage(), "follow", ["q1"], true);
    now += DRAFT_EXPIRY_MS - 1;
    expect(t.expire()).toEqual([]);
    now += 2;
    const removed = t.expire();
    expect(removed.map((p) => p.previousMode)).toEqual(["follow"]);
    expect(t.top()).toBeNull();
  });

  it("groups links by passage and keeps in-tab links over stored ones", () => {
    const t = tracker();
    t.pin(anchor("a1"), passage(), "manual", ["q1"], true);
    t.onQuestions(["q1", "q2"]);
    const stored: FollowUpLink[] = [
      { followUpKey: "q2", sourceQuestionKey: "x", answerKey: "old", createdAt: 1 },
      { followUpKey: "q9", sourceQuestionKey: "q1", answerKey: "a1", blockIndex: 1, createdAt: 1 },
    ];
    t.setLinks(stored);
    expect(t.linkFor("q2")?.answerKey).toBe("a1");
    const groups = t.passages();
    expect(groups).toHaveLength(1);
    expect(groups[0]!.links.map((l) => l.followUpKey)).toEqual(["q9", "q2"]);
  });
});

describe("follow-up storage", () => {
  beforeEach(() => void installChromeFake());
  const link = (k: string, extra: Partial<FollowUpLink> = {}): FollowUpLink => ({
    followUpKey: k,
    sourceQuestionKey: "q1",
    answerKey: "a1",
    blockIndex: 2,
    fingerprint: "f00d",
    createdAt: 5,
    ...extra,
  });

  it("saves and loads per conversation, keys only", async () => {
    await saveFollowUps("chatgpt", "c1", [link("q2"), link("q3")], 10);
    await saveFollowUps("claude", "c1", [link("x")], 11);
    expect((await loadFollowUps("chatgpt", "c1")).map((l) => l.followUpKey)).toEqual(["q2", "q3"]);
    expect(await loadFollowUps("chatgpt", "other")).toEqual([]);
    const all = await listAllFollowUps();
    expect(Object.keys(all).sort()).toEqual(["chatgpt|c1", "claude|c1"]);
    expect(JSON.stringify(all)).not.toMatch(/label|text/);
  });

  it("drops malformed links and caps sizes", async () => {
    const bad = [
      { followUpKey: "" },
      { answerKey: "a" },
      { ...link("ok"), blockIndex: -1, fingerprint: "x".repeat(99) },
    ];
    await saveFollowUps("chatgpt", "c1", bad as FollowUpLink[]);
    const [only] = await loadFollowUps("chatgpt", "c1");
    expect(only).toMatchObject({ followUpKey: "ok" });
    expect(only!.blockIndex).toBeUndefined();
    expect(only!.fingerprint).toHaveLength(32);

    const many = Array.from({ length: MAX_LINKS_PER_CONVERSATION + 5 }, (_, i) => link(`q${i}`));
    await saveFollowUps("chatgpt", "c1", many);
    const kept = await loadFollowUps("chatgpt", "c1");
    expect(kept).toHaveLength(MAX_LINKS_PER_CONVERSATION);
    expect(kept[0]!.followUpKey).toBe("q5");
  });

  it("forgets the least recently updated conversations past the cap, and an empty list removes the entry", async () => {
    for (let i = 0; i <= MAX_CONVERSATIONS; i++)
      await saveFollowUps("chatgpt", `c${i}`, [link("q")], i);
    const all = await listAllFollowUps();
    expect(Object.keys(all)).toHaveLength(MAX_CONVERSATIONS);
    expect(all["chatgpt|c0"]).toBeUndefined();
    await saveFollowUps("chatgpt", "c1", []);
    expect(await loadFollowUps("chatgpt", "c1")).toEqual([]);
  });
});

describe("question labels with a quote", () => {
  it("puts the asker's own words first, then the quote", () => {
    expect(makeLabel("> The cache is invalidated on write.\n\nWhy on write?")).toBe(
      "Why on write? “The cache is invalidated on write.”",
    );
    expect(makeLabel("> only a quote")).toBe("“only a quote”");
    expect(makeLabel("plain question\nsecond line")).toBe("plain question second line");
    expect(makeLabel("   ")).toBeUndefined();
    expect(makeLabel(`> ${"long ".repeat(40)}\n\nOk?`)!.length).toBeLessThanOrEqual(81);
  });

  it("strips a leading quote marker for display", () => {
    expect(displayLabel("> quoted then words")).toBe("quoted then words");
    expect(displayLabel("normal")).toBe("normal");
  });
});
