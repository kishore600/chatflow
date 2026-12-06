import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtensionEvent } from "@chatflow/messaging";
import { createTabTracker } from "./tab-tracker";
import { NO_TAB_STATUS, fail, type ContentResponse } from "../shared/messages";
import { installChromeFake, type ChromeFake } from "../test/chrome-fake";

const st = (over = {}) => ({ ...NO_TAB_STATUS, platform: "claude" as const, adapterStatus: "ready" as const, attached: true, conversationKey: "c", conversationTitle: "T", questionCount: 1, ...over });

let fake: ChromeFake;
let events: ExtensionEvent[];
let tabs: Record<number, ContentResponse>;

function make(shareTitles = false) {
  const sendToTab = vi.fn(async (id: number) => tabs[id] ?? fail("not-attached", "none"));
  const tracker = createTabTracker({ sendToTab, emit: (e) => events.push(e), shareTitles: () => shareTitles });
  return { tracker, sendToTab };
}
const statusEvents = () => events.filter((e) => e.type === "STATUS").map((e) => (e as { status: { platform: string | null } }).status.platform);

beforeEach(() => {
  fake = installChromeFake();
  events = [];
  tabs = { 1: { ok: true, payload: st() }, 2: fail("not-attached", "none") };
});

describe("conversation title policy", () => {
  const titles = () => events.filter((e) => e.type === "STATUS").map((e) => (e as { status: { conversationTitle: string | null } }).status.conversationTitle);

  it("withholds the title from STATUS events unless the user opted in", () => {
    const { tracker } = make(false);
    tracker.noteReport(1, true, "load", st(), null);
    expect(titles()).toEqual([null]);
    expect(JSON.stringify(events)).not.toContain('"T"');
  });

  it("includes the title when shareTitlesWithDesktop is on", () => {
    const { tracker } = make(true);
    tracker.noteReport(1, true, "load", st(), null);
    expect(titles()).toEqual(["T"]);
  });

  it("withholds the title from the connect-time refresh too", async () => {
    const { tracker } = make(false);
    fake.tabsQuery.mockResolvedValue([{ id: 1 }]);
    await tracker.refreshAndEmit();
    expect(titles()).toEqual([null]);
  });
});

describe("tab tracker", () => {
  it("a focused supported tab's report becomes the active status; background reports are ignored", () => {
    const { tracker } = make();
    tracker.noteReport(1, true, "load", st(), null);
    expect(tracker.getActiveTabId()).toBe(1);
    tracker.noteReport(5, false, "load", st({ conversationKey: "other" }), null);
    tracker.noteReport(5, false, "change", st({ questionCount: 9 }), null);
    expect(tracker.getActiveTabId()).toBe(1);
    expect(events.map((e) => e.type)).toEqual(["STATUS", "CONVERSATION_UPDATED"]);
  });

  it("emits STATUS only when it changes, CONVERSATION_UPDATED on count change, READING_ANCHOR_UPDATED on key change", () => {
    const { tracker } = make();
    tracker.noteReport(1, true, "load", st(), "q1");
    tracker.noteReport(1, true, "change", st(), "q1");
    expect(events.map((e) => e.type)).toEqual(["STATUS", "CONVERSATION_UPDATED"]);
    tracker.noteReport(1, true, "change", st({ questionCount: 2 }), "q1");
    tracker.noteReport(1, true, "change", st({ questionCount: 2 }), "q2");
    expect(events.map((e) => e.type)).toEqual(["STATUS", "CONVERSATION_UPDATED", "STATUS", "CONVERSATION_UPDATED", "READING_ANCHOR_UPDATED"]);
    expect(events.at(-1)).toEqual({ type: "READING_ANCHOR_UPDATED", messageKey: "q2" });
    expect(events.at(-2)).toMatchObject({ type: "CONVERSATION_UPDATED", platform: "claude", conversationKey: "c", questionCount: 2 });
  });

  it("switching to an unsupported tab emits STATUS with platform null; switching back restores", async () => {
    const { tracker } = make();
    await tracker.activate(1);
    await tracker.activate(2);
    expect(tracker.getActiveTabId()).toBeNull();
    await tracker.activate(1);
    expect(statusEvents()).toEqual(["claude", null, "claude"]);
  });

  it("removing the active tab clears it", async () => {
    const { tracker } = make();
    await tracker.activate(1);
    tracker.tabRemoved(1);
    expect(tracker.getActiveTabId()).toBeNull();
    expect(statusEvents().at(-1)).toBeNull();
  });

  it("window focus probes that window's active tab and ignores WINDOW_ID_NONE", async () => {
    const { tracker, sendToTab } = make();
    fake.tabsQuery.mockResolvedValue([{ id: 2 }]);
    await tracker.windowFocused(-1);
    expect(sendToTab).not.toHaveBeenCalled();
    await tracker.windowFocused(4);
    expect(fake.tabsQuery).toHaveBeenCalledWith({ active: true, windowId: 4 });
    expect(statusEvents()).toEqual([null]);
  });

  it("resolveTarget returns the focused window's active tab only if it is a ChatFlow tab", async () => {
    const { tracker } = make();
    fake.tabsQuery.mockResolvedValue([{ id: 1 }]);
    expect(await tracker.resolveTarget()).toBe(1);
    fake.tabsQuery.mockResolvedValue([{ id: 2 }]);
    expect(await tracker.resolveTarget()).toBeNull();
    fake.tabsQuery.mockResolvedValue([]);
    expect(await tracker.resolveTarget()).toBeNull();
  });

  it("a finished load in the active tab re-probes (it may have navigated away)", async () => {
    const { tracker } = make();
    await tracker.activate(1);
    tabs[1] = fail("not-attached", "gone");
    tracker.tabLoaded(1);
    await vi.waitFor(() => expect(tracker.getActiveTabId()).toBeNull());
  });

  it("refreshAndEmit always sends a STATUS, even if unchanged (used after connecting)", async () => {
    const { tracker } = make();
    fake.tabsQuery.mockResolvedValue([{ id: 1 }]);
    await tracker.refreshAndEmit();
    await tracker.refreshAndEmit();
    expect(statusEvents()).toEqual(["claude", "claude"]);
    fake.tabsQuery.mockResolvedValue([]);
    expect(await tracker.refreshAndEmit()).toEqual(NO_TAB_STATUS);
  });
});
