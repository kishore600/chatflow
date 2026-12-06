import type { AdapterStatus, PlatformId, ReadingMode } from "@chatflow/shared-types";

/** Extension-internal messages (popup/service worker → content script). */
export type ContentCommand =
  | { type: "GET_STATUS" }
  | { type: "SET_READING_MODE"; mode: ReadingMode }
  | { type: "TOGGLE_READING_LOCK" }
  | { type: "JUMP_TO_LATEST" }
  | { type: "TOGGLE_NAVIGATOR" }
  | { type: "PREVIOUS_QUESTION" }
  | { type: "NEXT_QUESTION" };

export interface ContentStatus {
  platform: PlatformId;
  adapterVersion: string;
  adapterStatus: AdapterStatus;
  mode: ReadingMode;
  /** True when a conversation is detected and the engine is attached. */
  attached: boolean;
  questionCount: number;
  navigatorVisible: boolean;
  /** Diagnostics-safe strings only; never conversation text. */
  issues: string[];
}

const COMMAND_TYPES = new Set<ContentCommand["type"]>([
  "GET_STATUS",
  "SET_READING_MODE",
  "TOGGLE_READING_LOCK",
  "JUMP_TO_LATEST",
  "TOGGLE_NAVIGATOR",
  "PREVIOUS_QUESTION",
  "NEXT_QUESTION",
]);

const MODES = new Set<ReadingMode>(["lock", "follow", "manual"]);

/** Strict runtime validation: anything unexpected is rejected. */
export function parseContentCommand(value: unknown): ContentCommand | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.type !== "string" || !COMMAND_TYPES.has(v.type as ContentCommand["type"])) return null;
  if (v.type === "SET_READING_MODE") {
    return MODES.has(v.mode as ReadingMode) ? { type: "SET_READING_MODE", mode: v.mode as ReadingMode } : null;
  }
  return { type: v.type } as ContentCommand;
}

/** chrome.commands names → content commands. */
export const KEYBOARD_COMMANDS: Record<string, ContentCommand> = {
  "toggle-reading-lock": { type: "TOGGLE_READING_LOCK" },
  "toggle-navigator": { type: "TOGGLE_NAVIGATOR" },
  "jump-to-latest": { type: "JUMP_TO_LATEST" },
};
