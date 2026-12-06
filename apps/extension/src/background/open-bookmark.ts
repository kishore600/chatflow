import type { Bookmark } from "@chatflow/shared-types";
import { PLATFORM_ORIGINS } from "../adapters/origins";
import { PENDING_JUMP_TTL_MS, setPendingJump } from "../storage/pending-jump";

/**
 * Open a bookmark's conversation in `tabId` (or a new tab) and queue the jump; the
 * content script of the destination page executes it once the conversation attaches.
 */
export async function openBookmark(bookmark: Bookmark, tabId: number | null, now = Date.now()): Promise<void> {
  const path = bookmark.conversationPath;
  if (!path || !path.startsWith("/")) return;
  const url = PLATFORM_ORIGINS[bookmark.platform] + path;
  await setPendingJump({
    bookmarkId: bookmark.id,
    platform: bookmark.platform,
    conversationKey: bookmark.conversationKey,
    expiresAt: now + PENDING_JUMP_TTL_MS,
  });
  if (tabId !== null) await chrome.tabs.update(tabId, { url, active: true });
  else await chrome.tabs.create({ url });
}
