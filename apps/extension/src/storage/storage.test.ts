import { beforeEach, describe, expect, it } from "vitest";
import { installChromeFake } from "../test/chrome-fake";
import { addBookmark, deleteBookmark, getBookmark, listBookmarks, onBookmarksChanged, updateBookmark } from "./bookmarks";
import { MAX_HISTORY, clearHistory, listHistory, upsertConversation } from "./history";
import { deleteAll, exportAll } from "./data";
import { excerpt } from "./keys";
import { saveSettings, loadSettings } from "../shared/settings";
import { clearPendingJump, getPendingJump, setPendingJump } from "./pending-jump";
import { createLinkStore, memoryKeyStore } from "./desktop-link";
import { saveFollowUps } from "./follow-ups";
import { importHmacKey } from "@chatflow/messaging";

const base = { platform: "chatgpt", conversationKey: "c1", messageKey: "m1", conversationPath: "/c/c1", kind: "question" } as const;

describe("bookmarks", () => {
  beforeEach(() => void installChromeFake());

  it("adds, lists, updates and deletes", async () => {
    const b = (await addBookmark({ ...base, label: "Hello" }))!;
    expect(b.id).toMatch(/^[\w-]{16}$/);
    expect(await listBookmarks()).toHaveLength(1);
    const u = await updateBookmark(b.id, { note: "remember", title: "T" });
    expect(u).toMatchObject({ note: "remember", title: "T" });
    expect(u!.updatedAt).toBeGreaterThan(0);
    expect(await getBookmark(b.id)).toMatchObject({ note: "remember" });
    expect(await deleteBookmark(b.id)).toBe(true);
    expect(await deleteBookmark(b.id)).toBe(false);
    expect(await updateBookmark("nope", { note: "x" })).toBeNull();
  });

  it("is idempotent per target; anchors on different blocks are distinct", async () => {
    const a = (await addBookmark({ ...base }))!;
    const again = (await addBookmark({ ...base }))!;
    expect(again.id).toBe(a.id);
    const x = (await addBookmark({ ...base, kind: "anchor", anchor: { blockIndex: 1, viewportOffset: 5 } }))!;
    const y = (await addBookmark({ ...base, kind: "anchor", anchor: { blockIndex: 2, viewportOffset: 5 } }))!;
    expect(x.id).not.toBe(y.id);
    expect(await listBookmarks()).toHaveLength(3);
  });

  it("notifies on change and survives concurrent adds", async () => {
    const seen: number[] = [];
    onBookmarksChanged((l) => seen.push(l.length));
    await Promise.all([1, 2, 3, 4].map((i) => addBookmark({ ...base, messageKey: `m${i}` })));
    expect(await listBookmarks()).toHaveLength(4);
    expect(seen.at(-1)).toBe(4);
  });

  it("truncates excerpts to 120 chars on one line", () => {
    const e = excerpt("a\n\n  b ".repeat(100));
    expect(e.length).toBeLessThanOrEqual(120);
    expect(e).not.toContain("\n");
    expect(e.endsWith("…")).toBe(true);
  });
});

describe("history", () => {
  beforeEach(() => void installChromeFake());
  const rec = (key: string, extra = {}) => ({
    platform: "claude" as const,
    conversationKey: key,
    messageCount: 4,
    questionCount: 2,
    adapterStatus: "ready" as const,
    ...extra,
  });

  it("upserts keeping firstSeenAt and updating lastSeenAt", async () => {
    await upsertConversation({ ...rec("a"), now: 1000 });
    const second = await upsertConversation({ ...rec("a", { questionCount: 3 }), now: 2000 });
    expect(second).toMatchObject({ firstSeenAt: 1000, lastSeenAt: 2000, questionCount: 3 });
    expect(await listHistory()).toHaveLength(1);
  });

  it("sorts by recency, caps size, clears", async () => {
    for (let i = 0; i < MAX_HISTORY + 5; i++) await upsertConversation({ ...rec(`k${i}`), now: i });
    const list = await listHistory();
    expect(list).toHaveLength(MAX_HISTORY);
    expect(list[0]!.conversationKey).toBe(`k${MAX_HISTORY + 4}`);
    await clearHistory();
    expect(await listHistory()).toEqual([]);
  });
});

describe("desktop link store", () => {
  const key = () => importHmacKey(new Uint8Array(32).fill(1), false);

  it("keeps only non-secret link info in chrome.storage.local and the CryptoKey in the key store", async () => {
    const fake = installChromeFake();
    const keys = memoryKeyStore();
    const store = createLinkStore(keys);
    const k = await key();
    await store.save({ deviceId: "d", desktopName: "PC", pairedAt: 5 }, k);
    expect(fake.store.desktopLink).toEqual({ deviceId: "d", desktopName: "PC", pairedAt: 5 });
    expect(keys.value).toBe(k);
    expect(k.extractable).toBe(false);
    expect(await store.load()).toEqual({ record: { deviceId: "d", desktopName: "PC", pairedAt: 5 }, key: k });
    await store.clear();
    expect(fake.store.desktopLink).toBeUndefined();
    expect(keys.value).toBeNull();
    expect(await store.load()).toBeNull();
  });

  it("deletes a legacy deviceToken record (the user re-pairs)", async () => {
    const fake = installChromeFake({ desktopLink: { deviceId: "d", deviceToken: "t".repeat(43), desktopName: "PC", port: 47615 } });
    const store = createLinkStore(memoryKeyStore(await key()));
    expect(await store.load()).toBeNull();
    expect(fake.store.desktopLink).toBeUndefined();
  });

  it("drops a record whose key is missing", async () => {
    const fake = installChromeFake({ desktopLink: { deviceId: "d", desktopName: "PC", pairedAt: 1 } });
    expect(await createLinkStore(memoryKeyStore()).load()).toBeNull();
    expect(fake.store.desktopLink).toBeUndefined();
  });
});

describe("export and delete all", () => {
  const chromeLinkStore = createLinkStore(memoryKeyStore());
  it("exports settings, bookmarks, history and follow-up links (not the device link) and deletes everything including the link", async () => {
    const fake = installChromeFake();
    await saveSettings({ keepReadingHistory: false });
    await addBookmark({ ...base });
    await upsertConversation({ platform: "gemini", conversationKey: "g", messageCount: 1, questionCount: 1, adapterStatus: "ready" });
    await chromeLinkStore.save({ deviceId: "d", desktopName: "PC", pairedAt: 1 }, await importHmacKey(new Uint8Array(32).fill(7), false));
    await setPendingJump({ bookmarkId: "b", platform: "chatgpt", conversationKey: "c1", expiresAt: Date.now() + 1000 });
    await saveFollowUps("chatgpt", "c1", [{ followUpKey: "q2", sourceQuestionKey: "q1", answerKey: "a1", createdAt: 1 }]);

    const data = await exportAll(new Date("2026-01-02T03:04:05Z"));
    expect(data).toMatchObject({ app: "chatflow-extension", version: 1, exportedAt: "2026-01-02T03:04:05.000Z" });
    expect(data.settings.keepReadingHistory).toBe(false);
    expect(data.bookmarks).toHaveLength(1);
    expect(data.history).toHaveLength(1);
    expect(data.followUps["chatgpt|c1"]?.links).toHaveLength(1);
    expect(JSON.stringify(data)).not.toContain("deviceId");

    await deleteAll();
    expect(Object.keys(fake.store)).toEqual([]);
    expect((await loadSettings()).keepReadingHistory).toBe(true);
    expect(await chromeLinkStore.load()).toBeNull();
  });
});

describe("pending jump and settings normalization", () => {
  beforeEach(() => void installChromeFake());

  it("expires pending jumps", async () => {
    await setPendingJump({ bookmarkId: "b", platform: "chatgpt", conversationKey: "c", expiresAt: 5000 });
    expect(await getPendingJump(4000)).toMatchObject({ bookmarkId: "b" });
    expect(await getPendingJump(6000)).toBeNull();
    await clearPendingJump();
    expect(await getPendingJump(0)).toBeNull();
  });

  it("clamps out-of-range stored settings", async () => {
    const fake = installChromeFake({ settings: { anchorThresholdPx: 999, theme: "neon", readingMode: "lock" } });
    expect(fake).toBeTruthy();
    expect(await loadSettings()).toMatchObject({ anchorThresholdPx: 24, theme: "system", readingMode: "lock" });
    installChromeFake({ settings: { askToolbar: false, showContextStrip: "yes" } });
    expect(await loadSettings()).toMatchObject({ askToolbar: false, showContextStrip: true, holdPlaceWhenAsking: true });
  });
});
