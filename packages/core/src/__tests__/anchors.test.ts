import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { captureAnchor, fingerprintText, matchesFingerprint, resolveAnchor, type AnchorContext } from "../anchors";
import { buildConversation, createHarness, type Harness } from "./harness";

// Layout: message i top = 240*i; block j top = 240*i + 10 + 50*j (see harness).
describe("anchors", () => {
  let h: Harness;
  let ctx: AnchorContext;

  beforeEach(() => {
    h = createHarness({ viewportHeight: 500, containerTop: 40 });
    buildConversation(h.layout, 10);
    ctx = { adapter: h.adapter, container: h.layout.container, conversationKey: "conv-1", now: () => 1234 };
  });
  afterEach(() => h.dispose());

  it("captures the block at the reading line with a viewport-relative offset", () => {
    h.layout.container.scrollTop = 500; // reading line = content y 512 → m2 block 0 (490..540)
    const captured = captureAnchor(ctx);
    expect(captured).not.toBeNull();
    const { anchor, element } = captured!;
    expect(anchor).toMatchObject({
      platform: "chatgpt",
      conversationKey: "conv-1",
      messageKey: "m2",
      blockIndex: 0,
      viewportOffset: -10,
      messageOrdinal: 2,
      capturedAt: 1234,
    });
    expect(element).toBe(h.layout.blocks("m2")[0]);
    expect(captured!.messageOrdinal).toBe(2);
  });

  it("accounts for the adapter's sticky-header inset", () => {
    h.layout.topInset = 60;
    h.layout.container.scrollTop = 500; // line = 500 + 60 + 12 = 572 → m2 block 1 (540..590)
    const { anchor } = captureAnchor(ctx)!;
    expect(anchor.blockIndex).toBe(1);
    expect(anchor.viewportOffset).toBe(40);
  });

  it("stores a short non-reversible fingerprint, never the text", () => {
    h.layout.container.scrollTop = 500;
    const { anchor } = captureAnchor(ctx)!;
    expect(anchor.textFingerprint).toMatch(/^[0-9a-f]{8}:\d+$/);
    const json = JSON.stringify(anchor);
    expect(json).not.toContain("lorem");
    expect(json).not.toContain("paragraph");
  });

  it("round-trips: resolve returns the same element exactly", () => {
    h.layout.container.scrollTop = 777;
    const captured = captureAnchor(ctx)!;
    const resolved = resolveAnchor(captured.anchor, ctx);
    expect(resolved).toMatchObject({ kind: "block", exact: true, messageKey: captured.anchor.messageKey });
    expect(resolved!.element).toBe(captured.element);
  });

  it("re-finds a block by fingerprint when its index shifted inside a re-rendered message", () => {
    h.layout.container.scrollTop = 500 + 50; // m2 block 1
    const { anchor, element } = captureAnchor(ctx)!;
    expect(anchor.blockIndex).toBe(1);
    h.layout.insertBlock("m2", 0, { h: 30, text: "a brand new first paragraph" });
    const resolved = resolveAnchor(anchor, ctx)!;
    expect(resolved).toMatchObject({ kind: "fingerprint", exact: true, blockIndex: 2 });
    expect(resolved.element).toBe(element);
  });

  it("falls back to the message element when the block cannot be re-identified", () => {
    h.layout.container.scrollTop = 500;
    const { anchor } = captureAnchor(ctx)!;
    for (const b of h.layout.blocks("m2")) b.textContent = "completely different content";
    const resolved = resolveAnchor(anchor, ctx)!;
    expect(resolved).toMatchObject({ kind: "message", exact: false, messageKey: "m2" });
    expect(resolved.element).toBe(h.layout.message("m2"));
  });

  it("matches a block that kept streaming after capture (prefix fingerprint)", () => {
    const fp = fingerprintText("Hello   World")!;
    const el = document.createElement("p");
    el.textContent = "hello world, and then a lot more streamed text";
    expect(matchesFingerprint(el, fp)).toBe(true);
    el.textContent = "hello there";
    expect(matchesFingerprint(el, fp)).toBe(false);
  });

  it("falls back to the nearest surviving message by ordinal when the message is removed", () => {
    h.layout.container.scrollTop = 500;
    const captured = captureAnchor(ctx)!;
    h.layout.message("m2").remove();
    const resolved = resolveAnchor(captured.anchor, ctx, { messageOrdinal: captured.messageOrdinal })!;
    expect(resolved).toMatchObject({ kind: "fallback", exact: false, messageKey: "m3", relation: "after" });
  });

  it("uses the persisted messageOrdinal for fallback when no in-memory hint exists (reload/bookmark)", () => {
    h.layout.container.scrollTop = 1000; // m4
    const persisted = JSON.parse(JSON.stringify(captureAnchor(ctx)!.anchor));
    expect(persisted.messageOrdinal).toBe(4);
    h.layout.message("m4").remove();
    h.layout.container.scrollTop = 0; // reading line now far away: proves ordinal, not position, is used
    expect(resolveAnchor(persisted, ctx)).toMatchObject({ kind: "fallback", messageKey: "m5", relation: "after" });
    // An explicit hint overrides the persisted ordinal.
    expect(resolveAnchor(persisted, ctx, { messageOrdinal: 1 })).toMatchObject({ messageKey: "m1", relation: "after" });
  });

  it("returns null when no message survives", () => {
    h.layout.container.scrollTop = 500;
    const { anchor } = captureAnchor(ctx)!;
    h.layout.root.innerHTML = "";
    expect(resolveAnchor(anchor, ctx, { messageOrdinal: 2 })).toBeNull();
  });

  it("finds the reading-line message with O(log n) element lookups, not a full scan", () => {
    h.layout.root.innerHTML = "";
    buildConversation(h.layout, 400, 2, 40);
    h.layout.container.scrollTop = 30_000;
    h.adapter.calls.getMessageElement = 0;
    expect(captureAnchor(ctx)).not.toBeNull();
    expect(h.adapter.calls.getMessageElement).toBeLessThan(25);
  });
});
