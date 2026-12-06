/**
 * Provider-agnostic types shared by every ChatFlow package and app.
 * Nothing in here may reference a provider's DOM structure.
 */

export type PlatformId = "chatgpt" | "claude" | "gemini" | "notebooklm";

export type MessageRole = "user" | "assistant";

/** Exactly one mode is active at a time (spec §6.4). */
export type ReadingMode = "lock" | "follow" | "manual";

/** Where a navigated-to message lands in the viewport (spec §6.5). */
export type PositionPreference = "top" | "center" | "comfortable";

export type StreamingState = "streaming" | "idle" | "unknown";

/** How confident an adapter is that a message key will survive re-renders. */
export type KeyConfidence = "provider-id" | "derived" | "positional";

export type AdapterStatus = "ready" | "degraded" | "unsupported";

/**
 * A location the user was reading. Contains no conversation text other than an
 * optional short, non-reversible fingerprint used to re-find a block locally.
 */
export interface ReadingAnchor {
  platform: PlatformId;
  conversationKey: string;
  messageKey: string;
  /** Index of the readable block inside the message element, if one was found. */
  blockIndex?: number;
  /** Short hash of the block's text. Never the text itself. */
  textFingerprint?: string;
  /** Distance in CSS px from the scroll viewport's top edge to the anchor element's top edge. */
  viewportOffset: number;
  scrollContainerKey?: string;
  capturedAt: number;
}

/** A message the adapter found in the page. Holds a short label, never the full body. */
export interface DetectedMessage {
  key: string;
  keyConfidence: KeyConfidence;
  role: MessageRole;
  /** 0-based chronological position within the conversation. */
  ordinal: number;
  /** Truncated single-line label for navigation (user questions only by default). */
  label?: string;
  providerMessageId?: string;
}

export type ConversationDetectionResult =
  | {
      status: "ready" | "degraded";
      conversationKey: string;
      title?: string;
      /** Human-readable reasons for a degraded status, safe to show in diagnostics. */
      issues: string[];
    }
  | {
      status: "unsupported";
      reason: "not-a-conversation" | "layout-changed" | "no-messages" | "unknown";
      issues: string[];
    };

export interface Bookmark {
  id: string;
  platform: PlatformId;
  conversationKey: string;
  messageKey: string;
  title?: string;
  note?: string;
  createdAt: number;
  anchor?: Pick<ReadingAnchor, "blockIndex" | "textFingerprint" | "viewportOffset">;
}

export interface UserSettings {
  readingMode: ReadingMode;
  positionPreference: PositionPreference;
  /** Pixels the anchor may drift before Reading Lock corrects it. */
  anchorThresholdPx: number;
  /** ms of no user scroll input before Reading Lock resumes correcting. */
  userScrollIdleMs: number;
  showInPageNavigator: boolean;
  theme: "system" | "light" | "dark";
}

export const DEFAULT_SETTINGS: UserSettings = {
  readingMode: "manual",
  positionPreference: "comfortable",
  anchorThresholdPx: 4,
  userScrollIdleMs: 600,
  showInPageNavigator: true,
  theme: "system",
};
