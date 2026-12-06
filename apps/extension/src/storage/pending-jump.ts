import { KEYS } from "./keys";

/** A bookmark jump waiting for a conversation page to load and attach. */
export interface PendingJump {
  bookmarkId: string;
  platform: string;
  conversationKey: string;
  expiresAt: number;
}

export const PENDING_JUMP_TTL_MS = 30_000;

export async function setPendingJump(p: PendingJump): Promise<void> {
  await chrome.storage.local.set({ [KEYS.pendingJump]: p });
}

export async function getPendingJump(now = Date.now()): Promise<PendingJump | null> {
  const v = (await chrome.storage.local.get(KEYS.pendingJump))[KEYS.pendingJump] as Partial<PendingJump> | undefined;
  if (!v || typeof v.bookmarkId !== "string" || typeof v.platform !== "string" || typeof v.conversationKey !== "string") return null;
  if (typeof v.expiresAt !== "number" || v.expiresAt < now) return null;
  return v as PendingJump;
}

export async function clearPendingJump(): Promise<void> {
  await chrome.storage.local.remove(KEYS.pendingJump);
}
