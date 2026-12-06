// Extension-internal message shapes. Commands to a content script are exactly the desktop's
// DesktopCommand (one shape for popup, keyboard shortcuts and desktop); the content script's
// answer is a ContentResponse. Everything else uses a `kind` discriminator and is validated
// strictly before use.
import type { ActiveTabStatus, CommandErrorCode, DesktopCommand } from "@chatflow/messaging";

export type { ActiveTabStatus, DesktopCommand };

export type ContentResponse =
  | { ok: true; payload: unknown }
  | { ok: false; error: { code: CommandErrorCode; message: string } };

export const fail = (code: CommandErrorCode, message: string): ContentResponse => ({
  ok: false,
  error: { code, message },
});

const MODES = new Set(["lock", "follow", "manual"]);
const NO_ARGS = new Set([
  "GET_STATUS",
  "TOGGLE_READING_LOCK",
  "JUMP_TO_LATEST",
  "TOGGLE_NAVIGATOR",
  "PREVIOUS_QUESTION",
  "NEXT_QUESTION",
  "GET_CONVERSATION_INDEX",
  "BOOKMARK_CURRENT",
  "LIST_BOOKMARKS",
  "FOCUS_COMPOSER",
]);
const isStr = (v: unknown, max: number, min = 0): v is string => typeof v === "string" && v.length >= min && v.length <= max;
const onlyKeys = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).every((k) => allowed.includes(k));

/**
 * Strict validation of a command arriving at a content script. Hand-written mirror of
 * DesktopCommandSchema (packages/messaging) so the content script and UI bundles don't
 * ship zod; command-validation.test.ts keeps the two in agreement.
 */
export function parseContentCommand(value: unknown): DesktopCommand | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const type = v.type;
  if (typeof type !== "string") return null;
  if (NO_ARGS.has(type)) return onlyKeys(v, ["type"]) ? ({ type } as DesktopCommand) : null;
  switch (type) {
    case "SET_READING_MODE":
      return onlyKeys(v, ["type", "mode"]) && typeof v.mode === "string" && MODES.has(v.mode)
        ? { type, mode: v.mode as "lock" | "follow" | "manual" }
        : null;
    case "JUMP_TO_MESSAGE":
      return onlyKeys(v, ["type", "messageKey"]) && isStr(v.messageKey, 200) ? { type, messageKey: v.messageKey } : null;
    case "JUMP_TO_BOOKMARK":
    case "DELETE_BOOKMARK":
      return onlyKeys(v, ["type", "bookmarkId"]) && isStr(v.bookmarkId, 64, 1) ? { type, bookmarkId: v.bookmarkId } : null;
    case "UPDATE_BOOKMARK": {
      if (!onlyKeys(v, ["type", "bookmarkId", "note", "title"]) || !isStr(v.bookmarkId, 64, 1)) return null;
      if (v.note !== undefined && !isStr(v.note, 2000)) return null;
      if (v.title !== undefined && !isStr(v.title, 200)) return null;
      return { type, bookmarkId: v.bookmarkId, ...(v.note !== undefined && { note: v.note as string }), ...(v.title !== undefined && { title: v.title as string }) };
    }
    default:
      return null;
  }
}

/** Shape of ContentResponse as received over the wire. */
export function parseContentResponse(value: unknown): ContentResponse | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.ok === true) return { ok: true, payload: v.payload };
  if (v.ok === false && typeof v.error === "object" && v.error !== null) {
    const e = v.error as Record<string, unknown>;
    if (typeof e.code === "string" && typeof e.message === "string") {
      return { ok: false, error: { code: e.code as CommandErrorCode, message: e.message.slice(0, 300) } };
    }
  }
  return null;
}

/** STATUS for "no supported tab is active". */
export const NO_TAB_STATUS: ActiveTabStatus = {
  platform: null,
  adapterStatus: "unsupported",
  attached: false,
  mode: "manual",
  followPaused: false,
  questionCount: 0,
  conversationKey: null,
  conversationTitle: null,
  navigatorVisible: false,
  issues: [],
};

/**
 * Conversation titles reach the desktop only when the user turned that on in the options page
 * (settings.shareTitlesWithDesktop). Applies to STATUS events and to every command result that
 * is an ActiveTabStatus; GET_CONVERSATION_INDEX is user-requested and may carry the title.
 */
export function withTitlePolicy(status: ActiveTabStatus, shareTitles: boolean): ActiveTabStatus {
  return shareTitles || status.conversationTitle === null ? status : { ...status, conversationTitle: null };
}

// ---- desktop link ---------------------------------------------------------------

export interface LinkStatus {
  state: "unpaired" | "connecting" | "connected" | "error";
  desktopName?: string;
  error?: string;
}

export type PairResult = { ok: true; desktopName: string } | { ok: false; reason: string };

// ---- UI → service worker (types only; validation lives in worker-messages.ts) ----

export type ContentReason = "load" | "focus" | "visible" | "change";

/** Broadcast from the service worker to extension pages. */
export function parseLinkBroadcast(raw: unknown): LinkStatus | null {
  if (typeof raw !== "object" || raw === null) return null;
  const v = raw as { kind?: unknown; link?: unknown };
  if (v.kind !== "link-state" || typeof v.link !== "object" || v.link === null) return null;
  const l = v.link as Record<string, unknown>;
  if (!["unpaired", "connecting", "connected", "error"].includes(l.state as string)) return null;
  return {
    state: l.state as LinkStatus["state"],
    desktopName: typeof l.desktopName === "string" ? l.desktopName : undefined,
    error: typeof l.error === "string" ? l.error : undefined,
  };
}

/** chrome.commands names → commands. At most four commands may carry suggested keys. */
export const KEYBOARD_COMMANDS: Record<string, DesktopCommand> = {
  "toggle-reading-lock": { type: "TOGGLE_READING_LOCK" },
  "toggle-navigator": { type: "TOGGLE_NAVIGATOR" },
  "jump-to-latest": { type: "JUMP_TO_LATEST" },
  "bookmark-current": { type: "BOOKMARK_CURRENT" },
};

export function isFromExtensionPage(sender: chrome.runtime.MessageSender): boolean {
  return typeof sender.url === "string" && sender.url.startsWith(chrome.runtime.getURL(""));
}

const PLATFORMS = new Set(["chatgpt", "claude", "gemini", "notebooklm"]);

/** Light structural guard for UI code (the service worker validates with the full schema). */
export function asActiveTabStatus(value: unknown): ActiveTabStatus | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  const platformOk = v.platform === null || (typeof v.platform === "string" && PLATFORMS.has(v.platform));
  if (!platformOk || typeof v.attached !== "boolean" || typeof v.questionCount !== "number" || !MODES.has(v.mode as string)) return null;
  if (!Array.isArray(v.issues)) return null;
  return value as ActiveTabStatus;
}
