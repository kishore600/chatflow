import { beforeEach, describe, expect, it, vi } from "vitest";
import { ClientMessageSchema, parseCommandResult } from "@chatflow/messaging";
import { createCommandRouter } from "./commands";
import { openBookmark } from "./open-bookmark";
import { addBookmark } from "../storage/bookmarks";
import { getPendingJump } from "../storage/pending-jump";
import { NO_TAB_STATUS, fail, type ContentResponse, type DesktopCommand } from "../shared/messages";
import { installChromeFake } from "../test/chrome-fake";

const status = (over = {}) => ({ ...NO_TAB_STATUS, platform: "chatgpt" as const, adapterStatus: "ready" as const, attached: true, conversationKey: "c1", questionCount: 2, ...over });

function setup(target: number | null, reply: (tab: number, cmd: DesktopCommand) => ContentResponse, shareTitles = false) {
  const sendToTab = vi.fn(async (tab: number, cmd: DesktopCommand) => reply(tab, cmd));
  const openBookmark = vi.fn(async () => undefined);
  const route = createCommandRouter({ resolveTarget: async () => target, sendToTab, openBookmark, shareTitles: async () => shareTitles });
  return { route, sendToTab, openBookmark };
}

const bm = { kind: "question", platform: "chatgpt", conversationKey: "c1", messageKey: "m1", conversationPath: "/c/c1", label: "Q" } as const;

describe("command routing", () => {
  beforeEach(() => void installChromeFake());

  it("returns no-supported-tab for page commands, but a null-platform STATUS for GET_STATUS", async () => {
    const { route, sendToTab } = setup(null, () => fail("internal", "x"));
    expect(await route({ type: "JUMP_TO_LATEST" })).toEqual({ ok: false, error: { code: "no-supported-tab", message: expect.any(String) } });
    expect(await route({ type: "FOCUS_COMPOSER" })).toMatchObject({ ok: false, error: { code: "no-supported-tab" } });
    expect(await route({ type: "GET_STATUS" })).toEqual({ ok: true, payload: NO_TAB_STATUS });
    expect(sendToTab).not.toHaveBeenCalled();
  });

  it("forwards to the resolved tab and validates the payload shape", async () => {
    const { route, sendToTab } = setup(7, () => ({ ok: true, payload: status() }));
    const res = await route({ type: "TOGGLE_READING_LOCK" });
    expect(res).toEqual({ ok: true, payload: status() });
    expect(sendToTab).toHaveBeenCalledWith(7, { type: "TOGGLE_READING_LOCK" });
    expect(parseCommandResult("TOGGLE_READING_LOCK", (res as { payload: unknown }).payload).ok).toBe(true);
  });

  it("withholds conversationTitle from status results unless the user opted in", async () => {
    const titled = status({ conversationTitle: "Secret plans" });
    const off = setup(7, () => ({ ok: true, payload: titled }), false);
    for (const type of ["GET_STATUS", "TOGGLE_READING_LOCK", "JUMP_TO_LATEST"] as const) {
      expect(await off.route({ type })).toEqual({ ok: true, payload: { ...titled, conversationTitle: null } });
    }
    const on = setup(7, () => ({ ok: true, payload: titled }), true);
    expect(await on.route({ type: "GET_STATUS" })).toEqual({ ok: true, payload: titled });
  });

  it("GET_CONVERSATION_INDEX (asked for from the desktop navigator) keeps the title", async () => {
    const index = { platform: "claude", conversationKey: "c1", title: "Secret plans", questions: [], activeKey: null };
    const { route } = setup(7, () => ({ ok: true, payload: index }), false);
    expect(await route({ type: "GET_CONVERSATION_INDEX" })).toEqual({ ok: true, payload: index });
  });

  it("turns an invalid page payload into an internal error", async () => {
    const { route } = setup(7, () => ({ ok: true, payload: { junk: true } }));
    expect(await route({ type: "GET_STATUS" })).toMatchObject({ ok: false, error: { code: "internal" } });
  });

  it("passes page errors through (not-attached, not-found, unsupported)", async () => {
    for (const code of ["not-attached", "not-found", "unsupported"] as const) {
      const { route } = setup(7, () => fail(code, "m"));
      expect(await route({ type: "JUMP_TO_MESSAGE", messageKey: "k" })).toMatchObject({ ok: false, error: { code } });
    }
  });

  it("every RESULT the router produces is a valid protocol frame", async () => {
    const { route } = setup(7, (_t, cmd) => (cmd.type === "FOCUS_COMPOSER" ? { ok: true, payload: { focused: false } } : fail("not-found", "x")));
    for (const cmd of [{ type: "FOCUS_COMPOSER" }, { type: "JUMP_TO_MESSAGE", messageKey: "k" }, { type: "LIST_BOOKMARKS" }] as DesktopCommand[]) {
      const out = await route(cmd);
      const frame = out.ok
        ? { v: 1, type: "RESULT", id: "i", replyTo: "r", ok: true, payload: out.payload }
        : { v: 1, type: "RESULT", id: "i", replyTo: "r", ok: false, error: out.error };
      expect(ClientMessageSchema.safeParse(frame).success).toBe(true);
    }
  });
});

describe("bookmark commands handled by the worker", () => {
  beforeEach(() => void installChromeFake());

  it("LIST / UPDATE / DELETE use storage and need no tab", async () => {
    const { route, sendToTab } = setup(null, () => fail("internal", "x"));
    const b = (await addBookmark({ ...bm }))!;
    const list = await route({ type: "LIST_BOOKMARKS" });
    expect(list).toMatchObject({ ok: true });
    expect(parseCommandResult("LIST_BOOKMARKS", (list as { payload: unknown }).payload)).toMatchObject({ ok: true, value: [expect.anything()] });
    const upd = await route({ type: "UPDATE_BOOKMARK", bookmarkId: b.id, note: "n" });
    expect(parseCommandResult("UPDATE_BOOKMARK", (upd as { payload: unknown }).payload)).toMatchObject({ ok: true, value: { note: "n" } });
    expect(await route({ type: "UPDATE_BOOKMARK", bookmarkId: "zzz", note: "n" })).toMatchObject({ ok: false, error: { code: "not-found" } });
    expect(await route({ type: "DELETE_BOOKMARK", bookmarkId: b.id })).toEqual({ ok: true, payload: { deleted: true } });
    expect(await route({ type: "DELETE_BOOKMARK", bookmarkId: b.id })).toEqual({ ok: true, payload: { deleted: false } });
    expect(sendToTab).not.toHaveBeenCalled();
  });

  it("JUMP_TO_BOOKMARK on the same conversation forwards to the page", async () => {
    const b = (await addBookmark({ ...bm }))!;
    const { route, sendToTab, openBookmark } = setup(3, () => ({ ok: true, payload: status() }));
    const res = await route({ type: "JUMP_TO_BOOKMARK", bookmarkId: b.id });
    expect(res.ok).toBe(true);
    expect(sendToTab).toHaveBeenLastCalledWith(3, { type: "JUMP_TO_BOOKMARK", bookmarkId: b.id });
    expect(openBookmark).not.toHaveBeenCalled();
  });

  it("JUMP_TO_BOOKMARK for another conversation or platform navigates instead", async () => {
    const b = (await addBookmark({ ...bm }))!;
    const other = setup(3, () => ({ ok: true, payload: status({ conversationKey: "other" }) }));
    expect((await other.route({ type: "JUMP_TO_BOOKMARK", bookmarkId: b.id })).ok).toBe(true);
    expect(other.openBookmark).toHaveBeenCalledWith(expect.objectContaining({ id: b.id }));
    const none = setup(null, () => fail("internal", "x"));
    await none.route({ type: "JUMP_TO_BOOKMARK", bookmarkId: b.id });
    expect(none.openBookmark).toHaveBeenCalled();
    expect(await none.route({ type: "JUMP_TO_BOOKMARK", bookmarkId: "missing" })).toMatchObject({ ok: false, error: { code: "not-found" } });
  });
});

describe("openBookmark", () => {
  it("navigates the tab to origin + path and queues a pending jump", async () => {
    const fake = installChromeFake();
    const b = (await addBookmark({ ...bm, platform: "claude", conversationPath: "/chat/abc" }))!;
    await openBookmark(b, 9, 1000);
    expect(fake.tabsUpdate).toHaveBeenCalledWith(9, { url: "https://claude.ai/chat/abc", active: true });
    expect(await getPendingJump(1001)).toMatchObject({ bookmarkId: b.id, platform: "claude", conversationKey: "c1" });
  });

  it("opens a new tab when there is no supported tab, and ignores bookmarks without a path", async () => {
    const fake = installChromeFake();
    const b = (await addBookmark({ ...bm }))!;
    await openBookmark(b, null);
    expect(fake.tabsCreate).toHaveBeenCalledWith({ url: "https://chatgpt.com/c/c1" });
    fake.tabsCreate.mockClear();
    await openBookmark({ ...b, conversationPath: undefined }, null);
    await openBookmark({ ...b, conversationPath: "//evil.example" }, null);
    expect(fake.tabsCreate).toHaveBeenCalledTimes(1);
  });
});
