import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScrollEngineEvent } from "../types";
import { ScrollEngine, comfortableExtraPx, createScrollEngine, readingLineOffset } from "../scroll-engine";
import { FakeResizeObserver, buildConversation, createHarness, type Harness, type LayoutOptions } from "./harness";

// Layout: message i top = 240*i, height 220; block j top = 240*i + 10 + 50*j. Content height 2380.
// Reading line (500px viewport) = topInset + 75 (15%) + 12 = topInset + 87.
const IDLE_MS = 600;

function setup(layoutOptions: LayoutOptions = {}, thresholdPx = 4) {
  const h = createHarness({ viewportHeight: 500, containerTop: 40, ...layoutOptions });
  buildConversation(h.layout, 10);
  const events: ScrollEngineEvent[] = [];
  const engine = createScrollEngine({
    adapter: h.adapter,
    conversationKey: "conv-1",
    thresholdPx,
    userScrollIdleMs: IDLE_MS,
    onEvent: (e) => events.push(e),
    now: () => Date.now(),
  });
  const types = () => events.map((e) => e.type);
  const anchorEl = () => engine.getAnchor() && h.layout.blocks(engine.getAnchor()!.messageKey)[engine.getAnchor()!.blockIndex!]!;
  return { h, engine, events, types, anchorEl };
}

describe("ScrollEngine", () => {
  let ctx: ReturnType<typeof setup>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  });
  afterEach(() => {
    ctx?.engine.destroy();
    ctx?.h.dispose();
    vi.useRealTimers();
  });

  describe("Reading Lock", () => {
    function lockAt(scrollTop: number, opts: LayoutOptions = {}, thresholdPx = 4) {
      ctx = setup(opts, thresholdPx);
      ctx.h.layout.container.scrollTop = scrollTop;
      ctx.h.settle();
      ctx.engine.setMode("lock");
      ctx.events.length = 0;
      return ctx;
    }

    it("captures an anchor when lock is enabled", () => {
      ctx = setup();
      ctx.h.layout.container.scrollTop = 550;
      ctx.engine.setMode("lock");
      expect(ctx.types()).toEqual(["mode-changed", "anchor-captured"]);
      // line = content y 637 → m2 block 2 (590..640)
      expect(ctx.engine.getAnchor()).toMatchObject({ messageKey: "m2", blockIndex: 2, viewportOffset: 40, messageOrdinal: 2 });
    });

    it("corrects drift when content is inserted above the anchor (one rAF, coalesced)", () => {
      const { h, engine, events, anchorEl } = lockAt(550);
      const before = h.layout.offsetOf(anchorEl()!);
      h.layout.insertBlock("m0", 0, { h: 100 });
      h.layout.insertBlock("m1", 0, { h: 30 });
      engine.notifyContentChanged();
      engine.notifyContentChanged();
      engine.notifyContentChanged();
      expect(h.frames.pending).toBe(1);
      h.settle();
      expect(h.layout.offsetOf(anchorEl()!)).toBe(before);
      expect(h.layout.scrollTop).toBe(680);
      expect(events).toEqual([{ type: "anchor-restored", messageKey: "m2", correctionPx: 130 }]);
    });

    it("corrects drift reported by ResizeObserver (e.g. image loading above)", () => {
      const { h, anchorEl } = lockAt(550);
      const before = h.layout.offsetOf(anchorEl()!);
      h.layout.setHeight(h.layout.blocks("m1")[2]!, 250);
      FakeResizeObserver.triggerAll();
      h.settle();
      expect(h.layout.offsetOf(anchorEl()!)).toBe(before);
    });

    it("does not scroll when content is inserted below the anchor", () => {
      const { h, engine, events } = lockAt(550);
      const writes = h.layout.scrollWrites;
      h.layout.insertBlock("m5", 0, { h: 300 });
      h.layout.addMessage("m10", [{ h: 400 }]);
      engine.notifyContentChanged();
      h.settle();
      expect(h.layout.scrollTop).toBe(550);
      expect(h.layout.scrollWrites).toBe(writes);
      expect(events).toEqual([]);
    });

    it("respects thresholdPx", () => {
      const { h, engine, events } = lockAt(550, {}, 4);
      const block = h.layout.blocks("m0")[0]!;
      h.layout.setHeight(block, 53); // 3px drift
      engine.notifyContentChanged();
      h.settle();
      expect(h.layout.scrollTop).toBe(550);
      h.layout.setHeight(block, 55); // 5px drift
      engine.notifyContentChanged();
      h.settle();
      expect(h.layout.scrollTop).toBe(555);
      expect(events).toEqual([{ type: "anchor-restored", messageKey: "m2", correctionPx: 5 }]);
    });

    it("re-finds a re-rendered message's block and keeps it in place", () => {
      const { h, engine, anchorEl } = lockAt(550);
      const before = h.layout.offsetOf(anchorEl()!);
      const old = h.layout.message("m2");
      const clone = old.cloneNode(true) as HTMLElement;
      clone.insertBefore(h.layout.makeBlock({ h: 80, text: "new intro" }), clone.firstChild);
      old.replaceWith(clone);
      engine.notifyContentChanged();
      h.settle();
      const now = h.layout.blocks("m2")[3]!;
      expect(now.textContent).toBe("message 2 paragraph 2 lorem ipsum");
      expect(h.layout.offsetOf(now)).toBe(before);
      expect(engine.getAnchor()?.blockIndex).toBe(3);
    });

    it("never corrects while the user scrolls, then re-captures after idle (user wins)", () => {
      const { h, engine, types, anchorEl } = lockAt(550);
      h.layout.userWheelScrollTo(900);
      h.frame();
      h.layout.insertBlock("m0", 0, { h: 100 });
      engine.notifyContentChanged();
      FakeResizeObserver.triggerAll();
      h.settle();
      expect(h.layout.scrollTop).toBe(900);
      expect(types()).toEqual(["user-scroll-started"]);

      vi.advanceTimersByTime(IDLE_MS - 1);
      expect(types()).toEqual(["user-scroll-started"]);
      vi.advanceTimersByTime(1);
      expect(types()).toEqual(["user-scroll-started", "user-scroll-ended", "anchor-captured"]);
      // reading line = 900 + 87 → content y 987 (m3 starts at 720+100 = 820 → block 3 at 980..1030)
      expect(engine.getAnchor()).toMatchObject({ messageKey: "m3", blockIndex: 3, viewportOffset: 80 });

      // Lock now holds the new position.
      const before = h.layout.offsetOf(anchorEl()!);
      h.layout.insertBlock("m1", 0, { h: 40 });
      engine.notifyContentChanged();
      h.settle();
      expect(h.layout.offsetOf(anchorEl()!)).toBe(before);
      expect(h.layout.scrollTop).toBe(940);
    });

    it("extends the user-scroll window while scroll events keep arriving (momentum)", () => {
      const { h, types } = lockAt(550);
      h.layout.userWheelScrollTo(700);
      h.frame();
      for (let i = 1; i <= 5; i++) {
        vi.advanceTimersByTime(300);
        h.layout.externalScrollTo(700 + i * 20); // inertial scroll, no input event
        h.frame();
      }
      expect(types()).toEqual(["user-scroll-started"]);
      expect(h.layout.scrollTop).toBe(800);
      vi.advanceTimersByTime(IDLE_MS);
      expect(types()).toEqual(["user-scroll-started", "user-scroll-ended", "anchor-captured"]);
    });

    it("does not mistake its own corrections for user scrolling (feedback-loop guard)", () => {
      const { h, engine, types } = lockAt(550);
      for (let i = 0; i < 20; i++) {
        h.layout.addMessage(`s${i}`, [{ h: 37 }], { before: "m0" });
        engine.notifyContentChanged();
        h.frame();
      }
      h.settle();
      expect(types().every((t) => t === "anchor-restored")).toBe(true);
      expect(types()).toHaveLength(20);
      expect(engine.isUserScrolling()).toBe(false);
      // Each echo was swallowed: no extra frames were scheduled by our own scroll events.
      expect(h.frames.pending).toBe(0);
    });

    it("pulls back an unexplained (provider-initiated) scroll", () => {
      const { h, types } = lockAt(550);
      h.layout.externalScrollTo(h.layout.maxScrollTop());
      h.settle();
      expect(h.layout.scrollTop).toBe(550);
      expect(types()).toEqual(["anchor-restored"]);
    });

    it("treats scroll keys and scrollbar pointerdown as user input, but not typing in the composer", () => {
      const { h, types } = lockAt(550);
      const input = document.createElement("textarea");
      document.body.appendChild(input);
      input.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
      expect(types()).toEqual([]);
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true }));
      expect(types()).toEqual(["user-scroll-started"]);
      vi.advanceTimersByTime(IDLE_MS);
      h.layout.container.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      vi.advanceTimersByTime(IDLE_MS * 3); // held: stays active
      expect(ctx.engine.isUserScrolling()).toBe(true);
      window.dispatchEvent(new PointerEvent("pointerup"));
      vi.advanceTimersByTime(IDLE_MS);
      expect(ctx.engine.isUserScrolling()).toBe(false);
    });

    it("falls back to the nearest surviving message when the anchor message is removed", () => {
      const { h, engine, events } = lockAt(550);
      h.layout.message("m2").remove();
      engine.notifyContentChanged();
      h.settle();
      expect(events[0]).toEqual({ type: "anchor-fallback", fromMessageKey: "m2", toMessageKey: "m3" });
      expect(events[1]).toMatchObject({ type: "anchor-captured", anchor: { messageKey: "m3" } });
      // The surviving message is placed at the reading line.
      expect(h.layout.offsetOf(h.layout.message("m3"))).toBe(87);
    });

    it("falls back to the previous message when the last message is removed", () => {
      const { h, engine, events } = lockAt(1800); // line = content y 1887 → m7 (1680..1900)
      expect(engine.getAnchor()?.messageKey).toBe("m7");
      h.layout.message("m7").remove();
      h.layout.message("m8").remove();
      h.layout.message("m9").remove();
      engine.notifyContentChanged();
      h.settle();
      expect(events[0]).toEqual({ type: "anchor-fallback", fromMessageKey: "m7", toMessageKey: "m6" });
    });

    it("emits anchor-lost once when nothing can be resolved", () => {
      const { h, engine, types } = lockAt(550);
      h.layout.root.innerHTML = "";
      engine.notifyContentChanged();
      h.settle();
      engine.notifyContentChanged();
      h.settle();
      expect(types()).toEqual(["anchor-lost"]);
    });

    it("works with the document scroller", () => {
      const { h, engine, anchorEl } = lockAt(550, { kind: "document" });
      expect(engine.getAnchor()).toMatchObject({ messageKey: "m2", blockIndex: 2, viewportOffset: 40 });
      const before = h.layout.offsetOf(anchorEl()!);
      h.layout.insertBlock("m1", 1, { h: 64 });
      engine.notifyContentChanged();
      h.settle();
      expect(h.layout.offsetOf(anchorEl()!)).toBe(before);
      // user wheel on the page body counts as user scroll
      h.layout.userWheelScrollTo(300);
      h.frame();
      expect(engine.isUserScrolling()).toBe(true);
    });
  });

  describe("Follow Latest", () => {
    function follow() {
      ctx = setup();
      ctx.engine.setMode("follow");
      ctx.events.length = 0;
      return ctx;
    }
    const latestBottomOffset = (h: Harness) => {
      const r = h.layout.message("m9").getBoundingClientRect();
      return r.top + r.height - 40;
    };

    it("jumps to the latest message and keeps its bottom in view as it grows", () => {
      const { h, engine } = follow();
      expect(h.layout.scrollTop).toBe(1880);
      const last = h.layout.blocks("m9")[3]!;
      for (let i = 1; i <= 5; i++) {
        h.layout.setHeight(last, 50 + i * 40);
        engine.notifyContentChanged();
        h.frame();
        expect(latestBottomOffset(h)).toBe(500);
      }
      expect(h.layout.scrollTop).toBe(2080);
    });

    it("pauses on user scroll-up and resumes with jumpToLatest", () => {
      const { h, engine, types } = follow();
      h.layout.userWheelScrollTo(1500);
      h.frame();
      expect(types()).toEqual(["user-scroll-started", "follow-paused"]);
      vi.advanceTimersByTime(IDLE_MS);
      h.layout.setHeight(h.layout.blocks("m9")[3]!, 300);
      engine.notifyContentChanged();
      h.settle();
      expect(h.layout.scrollTop).toBe(1500);
      expect(engine.isFollowPaused()).toBe(true);

      expect(engine.jumpToLatest()).toBe(true);
      expect(engine.isFollowPaused()).toBe(false);
      expect(latestBottomOffset(h)).toBe(500);
      h.layout.setHeight(h.layout.blocks("m9")[3]!, 400);
      engine.notifyContentChanged();
      h.settle();
      expect(latestBottomOffset(h)).toBe(500);
    });

    it("resumes following when the user scrolls back to the bottom", () => {
      const { h, engine } = follow();
      h.layout.userWheelScrollTo(1000);
      h.frame();
      vi.advanceTimersByTime(IDLE_MS);
      expect(engine.isFollowPaused()).toBe(true);
      h.layout.userWheelScrollTo(h.layout.maxScrollTop());
      h.frame();
      vi.advanceTimersByTime(IDLE_MS);
      expect(engine.isFollowPaused()).toBe(false);
    });

    it("a user scroll downward does not pause following", () => {
      const { h, engine, types } = follow();
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true }));
      h.layout.setHeight(h.layout.blocks("m9")[3]!, 450); // grows 400px while the user is active
      engine.notifyContentChanged();
      h.frame();
      expect(h.layout.scrollTop).toBe(1880); // no follow while user is active
      h.layout.userWheelScrollTo(2000);
      h.frame();
      expect(types()).toEqual(["user-scroll-started"]);
      vi.advanceTimersByTime(IDLE_MS);
      h.frame();
      expect(engine.isFollowPaused()).toBe(false);
      expect(latestBottomOffset(h)).toBe(500);
    });
  });

  describe("Follow Latest: bottom inset and pause/resume events", () => {
    function followWithInset(bottomInset: number) {
      ctx = setup();
      ctx.h.layout.bottomInset = bottomInset;
      ctx.h.layout.addSpacer(120); // provider padding below the thread, like a real composer gap
      ctx.engine.setMode("follow");
      ctx.events.length = 0;
      return ctx;
    }
    const bottomOf = (h: Harness, key: string) => {
      const r = h.layout.message(key).getBoundingClientRect();
      return r.top + r.height - 40;
    };

    it("keeps the latest content's bottom above the composer overlay while streaming", () => {
      const { h, engine } = followWithInset(80);
      expect(bottomOf(h, "m9")).toBe(420);
      const last = h.layout.blocks("m9")[3]!;
      for (let i = 1; i <= 4; i++) {
        h.layout.setHeight(last, 50 + i * 30);
        engine.notifyContentChanged();
        h.frame();
        expect(bottomOf(h, "m9")).toBe(420);
      }
    });

    it("jumpToLatest respects the bottom inset and emits follow-resumed", () => {
      const { h, engine, events } = followWithInset(80);
      h.layout.userWheelScrollTo(300);
      h.frame();
      vi.advanceTimersByTime(IDLE_MS);
      expect(events).toContainEqual({ type: "follow-paused", reason: "user-scroll" });
      expect(engine.isFollowPaused()).toBe(true);
      events.length = 0;
      expect(engine.jumpToLatest()).toBe(true);
      expect(bottomOf(h, "m9")).toBe(420);
      expect(events).toEqual([{ type: "follow-resumed" }]);
      expect(engine.isFollowPaused()).toBe(false);
    });

    it("scrollToMessage pauses with reason navigation; navigating to the latest resumes", () => {
      const { engine, events } = followWithInset(0);
      engine.scrollToMessage("m3", "top");
      engine.scrollToMessage("m4", "top"); // already paused: no duplicate event
      expect(events).toEqual([{ type: "follow-paused", reason: "navigation" }]);
      expect(engine.isFollowPaused()).toBe(true);
      engine.scrollToMessage("m9", "top");
      expect(events[1]).toEqual({ type: "follow-resumed" });
      expect(engine.isFollowPaused()).toBe(false);
    });

    it("emits follow-resumed when the user scrolls back to the bottom", () => {
      const { h, engine, types } = followWithInset(80);
      h.layout.userWheelScrollTo(1000);
      h.frame();
      vi.advanceTimersByTime(IDLE_MS);
      h.layout.userWheelScrollTo(h.layout.maxScrollTop());
      h.frame();
      vi.advanceTimersByTime(IDLE_MS);
      expect(types()).toEqual([
        "user-scroll-started",
        "follow-paused",
        "user-scroll-ended",
        "user-scroll-started",
        "user-scroll-ended",
        "follow-resumed",
      ]);
      expect(engine.isFollowPaused()).toBe(false);
    });

    it("setMode('follow') resumes a paused follow; entering follow from another mode does not emit resumed", () => {
      const { engine, types } = followWithInset(0);
      engine.scrollToMessage("m2", "top");
      engine.setMode("follow");
      expect(types()).toEqual(["follow-paused", "follow-resumed"]);
      ctx.events.length = 0;
      engine.setMode("lock");
      expect(engine.isFollowPaused()).toBe(false);
      engine.setMode("follow");
      expect(types()).not.toContain("follow-resumed");
    });

    it("center position accounts for the bottom inset", () => {
      ctx = setup({ topInset: 60 });
      ctx.h.layout.bottomInset = 80;
      ctx.engine.scrollToMessage("m5", "center");
      expect(ctx.h.layout.offsetOf(ctx.h.layout.message("m5"))).toBe(60 + (500 - 60 - 80 - 220) / 2);
    });
  });

  describe("Manual", () => {
    it("never repositions automatically", () => {
      ctx = setup();
      ctx.h.layout.container.scrollTop = 550;
      ctx.h.settle();
      ctx.engine.setMode("manual");
      ctx.h.layout.insertBlock("m0", 0, { h: 100 });
      ctx.engine.notifyContentChanged();
      FakeResizeObserver.triggerAll();
      ctx.h.settle();
      expect(ctx.h.layout.scrollTop).toBe(550);
      expect(ctx.h.frames.pending).toBe(0);
    });

    it("switching lock → manual stops restoration", () => {
      ctx = setup();
      ctx.h.layout.container.scrollTop = 550;
      ctx.engine.setMode("lock");
      ctx.engine.setMode("manual");
      ctx.h.layout.insertBlock("m0", 0, { h: 100 });
      ctx.engine.notifyContentChanged();
      ctx.h.settle();
      expect(ctx.h.layout.scrollTop).toBe(550);
    });
  });

  describe("scrollToMessage", () => {
    beforeEach(() => {
      ctx = setup({ topInset: 60 });
    });

    it("positions at top, center and comfortable offsets below the sticky header", () => {
      const { h, engine } = ctx;
      const m5 = () => h.layout.offsetOf(h.layout.message("m5"));
      expect(engine.scrollToMessage("m5", "top")).toBe(true);
      expect(m5()).toBe(60);
      expect(engine.scrollToMessage("m5", "center")).toBe(true);
      expect(m5()).toBe(60 + (440 - 220) / 2);
      expect(engine.scrollToMessage("m5", "comfortable")).toBe(true);
      expect(m5()).toBe(60 + 75); // 15% of 500
    });

    it("clamps at the end of the conversation and reports unknown messages", () => {
      const { h, engine } = ctx;
      expect(engine.scrollToMessage("m9", "top")).toBe(true);
      expect(h.layout.scrollTop).toBe(h.layout.maxScrollTop());
      expect(engine.scrollToMessage("nope", "top")).toBe(false);
    });

    it("re-anchors Reading Lock at the destination and is not treated as user scroll", () => {
      const { h, engine, types } = ctx;
      engine.setMode("lock");
      ctx.events.length = 0;
      engine.scrollToMessage("m4", "top");
      h.settle();
      expect(types()).toEqual(["anchor-captured"]);
      expect(engine.getAnchor()?.messageKey).toBe("m4");
    });

    it.each(["top", "center", "comfortable"] as const)(
      "captureAnchor right after scrollToMessage(%s) lands in the target message, even a short one",
      (position) => {
        const { h, engine } = ctx;
        // Short one-line question (40px tall) followed by a long answer.
        h.layout.addMessage("q", [{ h: 20, text: "short question?" }], { role: "user", before: "m6" });
        for (const key of ["m3", "q", "m7"]) {
          expect(engine.scrollToMessage(key, position)).toBe(true);
          expect(engine.captureAnchor()?.messageKey).toBe(key);
        }
      },
    );

    it("comfortable placement puts the target under the reading line without needing a preference", () => {
      const { h, engine } = ctx;
      engine.scrollToMessage("m5", "comfortable");
      const line = 60 + readingLineOffset(500, 60, 0);
      const r = h.layout.message("m5").getBoundingClientRect();
      expect(line).toBeGreaterThan(r.top - 40);
      expect(line).toBeLessThan(r.top - 40 + r.height);
    });

    it("drops the navigation preference once the user scrolls by hand", () => {
      const { h, engine } = ctx;
      h.layout.addMessage("q", [{ h: 20, text: "short question?" }], { role: "user", before: "m6" });
      engine.scrollToMessage("q", "top");
      h.layout.userWheelScrollTo(h.layout.scrollTop + 1);
      h.frame();
      expect(engine.captureAnchor()?.messageKey).toBe("m6");
    });

    it("pauses Follow Latest when navigating to an older message", () => {
      const { engine, types } = ctx;
      engine.setMode("follow");
      ctx.events.length = 0;
      engine.scrollToMessage("m2", "comfortable");
      expect(types()).toEqual(["follow-paused"]);
      expect(engine.isFollowPaused()).toBe(true);
    });
  });

  describe("readingLineOffset", () => {
    it("matches the comfortable placement, including the half-of-available cap for large insets", () => {
      expect(readingLineOffset(500)).toBe(75 + 12);
      expect(readingLineOffset(2000)).toBe(160 + 12); // max clamp
      expect(readingLineOffset(60)).toBe(16 + 12); // min clamp
      expect(comfortableExtraPx(500, 400, 0)).toBe(50); // available 100 → capped at 50
      expect(readingLineOffset(500, 400, 0)).toBe(62);
    });
  });

  describe("restoreAnchor (Back to your place)", () => {
    /** Lock at 550 (m2 block 2 at the reading line), then leave that place in manual mode. */
    function placeThenLeave() {
      ctx = setup();
      ctx.h.layout.container.scrollTop = 550;
      ctx.h.settle();
      ctx.engine.setMode("lock");
      const place = ctx.engine.getAnchor()!;
      ctx.engine.setMode("manual");
      ctx.h.layout.container.scrollTop = 1500;
      ctx.h.settle();
      ctx.events.length = 0;
      return { ...ctx, place };
    }

    it("scrolls back to the captured place and, in lock, holds it there", () => {
      const { h, engine, place, types, anchorEl } = placeThenLeave();
      expect(engine.restoreAnchor(place, "lock")).toBe(true);
      expect(h.layout.scrollTop).toBe(550);
      expect(engine.getMode()).toBe("lock");
      expect(engine.getAnchor()).toMatchObject({ messageKey: "m2", blockIndex: 2, viewportOffset: 40 });
      expect(types()).toEqual(["mode-changed"]);
      h.settle();
      // Content arriving above is corrected for, like any lock anchor.
      const before = h.layout.offsetOf(anchorEl()!);
      h.layout.insertBlock("m0", 0, { h: 100 });
      engine.notifyContentChanged();
      h.settle();
      expect(h.layout.offsetOf(anchorEl()!)).toBe(before);
      expect(h.layout.scrollTop).toBe(650);
    });

    it("returns to follow paused, without jumping to the latest first", () => {
      const { h, engine, place, types } = placeThenLeave();
      const writes = h.layout.scrollWrites;
      expect(engine.restoreAnchor(place, "follow")).toBe(true);
      expect(h.layout.scrollTop).toBe(550);
      expect(h.layout.scrollWrites - writes).toBe(1);
      expect(engine.getMode()).toBe("follow");
      expect(engine.isFollowPaused()).toBe(true);
      expect(types()).toEqual(["mode-changed", "follow-paused"]);
    });

    it("keeps the current mode when none is given", () => {
      const { h, engine, place } = placeThenLeave();
      expect(engine.restoreAnchor(place)).toBe(true);
      expect(h.layout.scrollTop).toBe(550);
      expect(engine.getMode()).toBe("manual");
    });

    it("changes nothing when the message is not on the page", () => {
      const { h, engine, place, events } = placeThenLeave();
      expect(engine.restoreAnchor({ ...place, messageKey: "gone" }, "lock")).toBe(false);
      expect(h.layout.scrollTop).toBe(1500);
      expect(engine.getMode()).toBe("manual");
      expect(events).toEqual([]);
    });

    it("lands the message at the reading line when the block can't be re-found", () => {
      const { h, engine, place } = placeThenLeave();
      for (const b of h.layout.blocks("m2")) b.textContent = "rewritten";
      expect(engine.restoreAnchor({ ...place, blockIndex: 9 })).toBe(true);
      // m2 top (480) at the reading line (87 below the viewport top).
      expect(h.layout.scrollTop).toBe(480 - 87);
    });
  });

  describe("lifecycle", () => {
    it("destroy() removes every listener, observer and pending frame", () => {
      const addSpy = vi.spyOn(window, "addEventListener");
      ctx = setup();
      const { h, engine, events } = ctx;
      engine.setMode("lock");
      h.layout.insertBlock("m0", 0, { h: 100 });
      engine.notifyContentChanged();
      expect(h.frames.pending).toBe(1);
      expect(FakeResizeObserver.activeCount()).toBe(1);

      engine.destroy();
      expect(h.frames.pending).toBe(0);
      expect(FakeResizeObserver.activeCount()).toBe(0);
      for (const call of addSpy.mock.calls) {
        const opts = call[2] as AddEventListenerOptions | undefined;
        expect(opts?.signal?.aborted).toBe(true);
      }
      addSpy.mockRestore();

      events.length = 0;
      h.layout.userWheelScrollTo(100);
      h.layout.insertBlock("m0", 0, { h: 100 });
      engine.notifyContentChanged();
      FakeResizeObserver.triggerAll();
      h.settle();
      vi.runAllTimers();
      expect(events).toEqual([]);
      expect(h.layout.scrollTop).toBe(100);
    });

    it("rebinds when the adapter reports a new scroll container", () => {
      ctx = setup();
      const engine = ctx.engine as ScrollEngine;
      const original = engine.getScrollContainer();
      const next = document.createElement("div");
      ctx.h.adapter.getScrollContainer = () => next;
      engine.notifyContentChanged();
      expect(engine.getScrollContainer()).toBe(next);
      expect(original).not.toBe(next);
      expect(FakeResizeObserver.instances[0]!.disconnected).toBe(true);
    });
  });
});
