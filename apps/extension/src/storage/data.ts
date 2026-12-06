import type { Bookmark, ConversationRecord, UserSettings } from "@chatflow/shared-types";
import { listBookmarks } from "./bookmarks";
import { listHistory } from "./history";
import { listAllFollowUps, type FollowUpStore } from "./follow-ups";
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
  /** Follow-up links (Ask in place): message keys and block positions, no text. */
  followUps: FollowUpStore;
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
    followUps: await listAllFollowUps(),
  };
}

/** Deletes settings, bookmarks, history, follow-up links and the desktop link (including its key in IndexedDB) (the worker then disconnects). */
export async function deleteAll(): Promise<void> {
  await chrome.storage.local.remove(Object.values(KEYS));
  await chromeLinkStore.clear();
}
