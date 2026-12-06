import type { ConversationRecord } from "@chatflow/shared-types";
import { KEYS, serial } from "./keys";

export const MAX_HISTORY = 500;

type HistoryMap = Record<string, ConversationRecord>;
const recordKey = (r: Pick<ConversationRecord, "platform" | "conversationKey">) => `${r.platform}:${r.conversationKey}`;

async function load(): Promise<HistoryMap> {
  const raw = (await chrome.storage.local.get(KEYS.history))[KEYS.history];
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as HistoryMap) : {};
}

/** Insert or update; keeps firstSeenAt, caps the store by dropping the least recently seen. */
export function upsertConversation(
  rec: Omit<ConversationRecord, "firstSeenAt" | "lastSeenAt"> & { now?: number },
): Promise<ConversationRecord> {
  return serial(async () => {
    const map = await load();
    const { now = Date.now(), ...fields } = rec;
    const key = recordKey(fields);
    const merged: ConversationRecord = { ...fields, firstSeenAt: map[key]?.firstSeenAt ?? now, lastSeenAt: now };
    map[key] = merged;
    const keys = Object.keys(map);
    if (keys.length > MAX_HISTORY) {
      keys.sort((a, b) => map[a]!.lastSeenAt - map[b]!.lastSeenAt);
      for (const k of keys.slice(0, keys.length - MAX_HISTORY)) delete map[k];
    }
    await chrome.storage.local.set({ [KEYS.history]: map });
    return merged;
  });
}

export async function listHistory(): Promise<ConversationRecord[]> {
  return Object.values(await load()).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
}

export function clearHistory(): Promise<void> {
  return serial(() => chrome.storage.local.remove(KEYS.history));
}
