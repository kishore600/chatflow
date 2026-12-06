import type { Bookmark, ConversationRecord, UserSettings } from "@chatflow/shared-types";
import { listBookmarks } from "./bookmarks";
import { listHistory } from "./history";
import { chromeLinkStore } from "./desktop-link";
import { KEYS } from "./keys";
import { loadSettings } from "../shared/settings";

export interface ExportedData {
  app: "chatflow-extension";
  version: 1;
  exportedAt: string;
  settings: UserSettings;
  bookmarks: Bookmark[];
  history: ConversationRecord[];
}

/** Everything ChatFlow stores locally except the desktop pairing credential. */
export async function exportAll(now = new Date()): Promise<ExportedData> {
  return {
    app: "chatflow-extension",
    version: 1,
    exportedAt: now.toISOString(),
    settings: await loadSettings(),
    bookmarks: await listBookmarks(),
    history: await listHistory(),
  };
}

/** Deletes settings, bookmarks, history and the desktop link (including its key in IndexedDB) (the worker then disconnects). */
export async function deleteAll(): Promise<void> {
  await chrome.storage.local.remove(Object.values(KEYS));
  await chromeLinkStore.clear();
}
