// Follow-up links (Ask in place), kept in chrome.storage.local so the question list can nest
// follow-ups and the page can mark passages after a reload. Message keys, block indexes and short
// hashes only: no question or answer text.
import type { PlatformId } from "@chatflow/shared-types";
import type { FollowUpLink } from "../content/ask/follow-ups";
import { KEYS, serial } from "./keys";

export const MAX_CONVERSATIONS = 200;
export const MAX_LINKS_PER_CONVERSATION = 100;

interface Entry {
  updatedAt: number;
  links: FollowUpLink[];
}
export type FollowUpStore = Record<string, Entry>;

const id = (platform: PlatformId, conversationKey: string) =>
  `${platform}|${conversationKey.slice(0, 200)}`;

function clean(l: unknown): FollowUpLink | null {
  if (!l || typeof l !== "object") return null;
  const o = l as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v.slice(0, 200) : null);
  const followUpKey = str(o.followUpKey);
  const answerKey = str(o.answerKey);
  if (!followUpKey || !answerKey) return null;
  const link: FollowUpLink = {
    followUpKey,
    answerKey,
    sourceQuestionKey: str(o.sourceQuestionKey),
    createdAt: typeof o.createdAt === "number" && Number.isFinite(o.createdAt) ? o.createdAt : 0,
  };
  if (
    typeof o.blockIndex === "number" &&
    Number.isInteger(o.blockIndex) &&
    o.blockIndex >= 0 &&
    o.blockIndex < 10_000
  ) {
    link.blockIndex = o.blockIndex;
  }
  const fp = str(o.fingerprint);
  if (fp) link.fingerprint = fp.slice(0, 32);
  return link;
}

async function read(): Promise<FollowUpStore> {
  const raw = (await chrome.storage.local.get(KEYS.followUps))[KEYS.followUps];
  return raw && typeof raw === "object" ? (raw as FollowUpStore) : {};
}

export async function listAllFollowUps(): Promise<FollowUpStore> {
  return read();
}

export async function loadFollowUps(
  platform: PlatformId,
  conversationKey: string,
): Promise<FollowUpLink[]> {
  try {
    const entry = (await read())[id(platform, conversationKey)];
    return Array.isArray(entry?.links)
      ? entry.links.map(clean).filter((l): l is FollowUpLink => l !== null)
      : [];
  } catch {
    return [];
  }
}

export function saveFollowUps(
  platform: PlatformId,
  conversationKey: string,
  links: readonly FollowUpLink[],
  now = Date.now(),
): Promise<void> {
  return serial(async () => {
    const store = await read();
    const cleaned = links
      .map(clean)
      .filter((l): l is FollowUpLink => l !== null)
      .slice(-MAX_LINKS_PER_CONVERSATION);
    const key = id(platform, conversationKey);
    if (cleaned.length === 0) delete store[key];
    else store[key] = { updatedAt: now, links: cleaned };
    const keys = Object.keys(store);
    if (keys.length > MAX_CONVERSATIONS) {
      keys
        .sort((a, b) => (store[a]?.updatedAt ?? 0) - (store[b]?.updatedAt ?? 0))
        .slice(0, keys.length - MAX_CONVERSATIONS)
        .forEach((k) => delete store[k]);
    }
    await chrome.storage.local.set({ [KEYS.followUps]: store });
  });
}
