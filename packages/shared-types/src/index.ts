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
  /** Chronological index of the anchored message, so a persisted anchor can fall back to a neighbour. */
  messageOrdinal?: number;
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
  /**
   * The provider keeps a placeholder for this message but has not rendered it (virtualized
   * transcript, e.g. claude.ai). Its element exists and has a position; its content and label
   * appear once it is scrolled into view.
   */
  unloaded?: boolean;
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

export type BookmarkKind = "question" | "answer" | "anchor";

/**
 * Bookmarks are owned by the extension (chrome.storage.local). The desktop does not store them:
 * it asks for the list when the user opens its bookmarks view and keeps it in memory only.
 * `label` is a short excerpt the user chose to save.
 */
export interface Bookmark {
  id: string;
  kind: BookmarkKind;
  platform: PlatformId;
  conversationKey: string;
  messageKey: string;
  /** Page URL path for reopening the conversation (no query string or fragment). */
  conversationPath?: string;
  /** Title of the conversation when the bookmark was made (for grouping). */
  conversationTitle?: string;
  /** User-given name for the bookmark. Empty until the user sets one. */
  title?: string;
  label?: string;
  note?: string;
  createdAt: number;
  updatedAt?: number;
  anchor?: Pick<ReadingAnchor, "blockIndex" | "textFingerprint" | "viewportOffset" | "messageOrdinal">;
}

/** Reading history entry, owned by the extension. Metadata only. */
export interface ConversationRecord {
  platform: PlatformId;
  conversationKey: string;
  conversationPath?: string;
  title?: string;
  messageCount: number;
  questionCount: number;
  adapterStatus: AdapterStatus;
  firstSeenAt: number;
  lastSeenAt: number;
}

export const PLATFORM_NAMES: Record<PlatformId, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  notebooklm: "NotebookLM",
};

export interface UserSettings {
  readingMode: ReadingMode;
  positionPreference: PositionPreference;
  /** Pixels the anchor may drift before Reading Lock corrects it. */
  anchorThresholdPx: number;
  /** ms of no user scroll input before Reading Lock resumes correcting. */
  userScrollIdleMs: number;
  showInPageNavigator: boolean;
  theme: "system" | "light" | "dark";
  /** Record conversation titles/metadata in local reading history. */
  keepReadingHistory: boolean;
  /** True once the user has finished (or skipped) onboarding. */
  onboardingComplete: boolean;
  /** Send the active conversation's title to the paired desktop app (off by default). */
  shareTitlesWithDesktop: boolean;
  /** Ask in place: show ChatFlow's Ask toolbar when text is selected in an answer. */
  askToolbar: boolean;
  /** Ask in place: show which question the answer being read belongs to, once it is off screen. */
  showContextStrip: boolean;
  /** Ask in place: hold the reading position while a follow-up is asked and answered, with a way back. */
  holdPlaceWhenAsking: boolean;
}

export const DEFAULT_SETTINGS: UserSettings = {
  readingMode: "manual",
  positionPreference: "comfortable",
  anchorThresholdPx: 4,
  userScrollIdleMs: 600,
  showInPageNavigator: true,
  theme: "system",
  keepReadingHistory: true,
  onboardingComplete: false,
  shareTitlesWithDesktop: false,
  askToolbar: true,
  showContextStrip: true,
  holdPlaceWhenAsking: true,
};
