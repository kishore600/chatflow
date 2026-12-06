import type { Bookmark, PlatformId } from "@chatflow/shared-types";

/** "abcd2345wxyz" / "ABCD-2345-WXYZ" -> "ABCD-2345-WXYZ". Codes of other lengths are only uppercased. */
export function formatPairingCode(code: string): string {
  const clean = code.replace(/[^a-z0-9]/gi, "").toUpperCase();
  return clean.length === 12 ? `${clean.slice(0, 4)}-${clean.slice(4, 8)}-${clean.slice(8)}` : clean;
}

/** Milliseconds -> "4:59". Never negative. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatRelativeTime(then: number | null, now: number): string {
  if (then === null) return "never";
  const diff = Math.max(0, now - then);
  const sec = Math.floor(diff / 1000);
  if (sec < 45) return "just now";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} h ago`;
  const day = Math.round(hr / 24);
  return `${day} d ago`;
}

export function filterByText<T>(items: readonly T[], query: string, pick: (item: T) => Array<string | undefined>): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...items];
  return items.filter((item) => pick(item).some((s) => s?.toLowerCase().includes(q)));
}

export interface BookmarkGroup {
  id: string;
  platform: PlatformId;
  conversationKey: string;
  bookmarks: Bookmark[];
}

/** Groups by platform + conversation; groups ordered by most recent bookmark, items newest first. */
export function groupBookmarks(bookmarks: readonly Bookmark[]): BookmarkGroup[] {
  const map = new Map<string, BookmarkGroup>();
  for (const b of bookmarks) {
    const id = `${b.platform}:${b.conversationKey}`;
    let g = map.get(id);
    if (!g) {
      g = { id, platform: b.platform, conversationKey: b.conversationKey, bookmarks: [] };
      map.set(id, g);
    }
    g.bookmarks.push(b);
  }
  const groups = [...map.values()];
  for (const g of groups) g.bookmarks.sort((a, b) => b.createdAt - a.createdAt);
  groups.sort((a, b) => (b.bookmarks[0]?.createdAt ?? 0) - (a.bookmarks[0]?.createdAt ?? 0));
  return groups;
}

export function bookmarkTitle(b: Bookmark): string {
  return b.title || b.label || "Untitled bookmark";
}
