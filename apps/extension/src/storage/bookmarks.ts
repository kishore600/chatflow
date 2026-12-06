import type { Bookmark } from "@chatflow/shared-types";

import { KEYS, newId, serial } from "./keys";

export const MAX_BOOKMARKS = 5000;

export type NewBookmark = Omit<Bookmark, "id" | "createdAt" | "updatedAt">;

export async function listBookmarks(): Promise<Bookmark[]> {
  const raw = (await chrome.storage.local.get(KEYS.bookmarks))[KEYS.bookmarks];
  return Array.isArray(raw) ? (raw as Bookmark[]) : [];
}

export async function getBookmark(id: string): Promise<Bookmark | null> {
  return (await listBookmarks()).find((b) => b.id === id) ?? null;
}

const write = (list: Bookmark[]) => chrome.storage.local.set({ [KEYS.bookmarks]: list });

function sameTarget(a: NewBookmark | Bookmark, b: NewBookmark | Bookmark): boolean {
  if (a.platform !== b.platform || a.conversationKey !== b.conversationKey || a.messageKey !== b.messageKey) return false;
  if (a.kind !== b.kind) return false;
  if (a.kind !== "anchor") return true;
  return a.anchor?.blockIndex === b.anchor?.blockIndex && a.anchor?.textFingerprint === b.anchor?.textFingerprint;
}

/** Idempotent: returns the existing bookmark for the same target. null when the store is full. */
export function addBookmark(input: NewBookmark): Promise<Bookmark | null> {
  return serial(async () => {
    const list = await listBookmarks();
    const existing = list.find((b) => sameTarget(b, input));
    if (existing) return existing;
    if (list.length >= MAX_BOOKMARKS) return null;
    const bookmark: Bookmark = { ...input, id: newId(), createdAt: Date.now() };
    await write([...list, bookmark]);
    return bookmark;
  });
}

export function updateBookmark(id: string, patch: { note?: string; title?: string }): Promise<Bookmark | null> {
  return serial(async () => {
    const list = await listBookmarks();
    const i = list.findIndex((b) => b.id === id);
    if (i < 0) return null;
    const next: Bookmark = { ...list[i]!, updatedAt: Date.now() };
    if (patch.note !== undefined) next.note = patch.note.slice(0, 2000) || undefined;
    if (patch.title !== undefined) next.title = patch.title.slice(0, 200) || undefined;
    list[i] = next;
    await write(list);
    return next;
  });
}

export function deleteBookmark(id: string): Promise<boolean> {
  return serial(async () => {
    const list = await listBookmarks();
    const next = list.filter((b) => b.id !== id);
    if (next.length === list.length) return false;
    await write(next);
    return true;
  });
}

export function onBookmarksChanged(cb: (list: Bookmark[]) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== "local" || !changes[KEYS.bookmarks]) return;
    const v = changes[KEYS.bookmarks]!.newValue;
    cb(Array.isArray(v) ? (v as Bookmark[]) : []);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
