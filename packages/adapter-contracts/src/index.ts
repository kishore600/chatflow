import type {
  AdapterStatus,
  ConversationDetectionResult,
  DetectedMessage,
  PlatformId,
  StreamingState,
} from "@chatflow/shared-types";

/**
 * Every provider adapter implements this. All provider-specific selectors live
 * behind it; the shared core never queries provider markup directly (spec §10).
 */
export interface PlatformAdapter {
  readonly id: PlatformId;
  /** Bump whenever selectors or parsing change, so diagnostics can report it. */
  readonly version: string;

  matches(url: URL): boolean;

  detectConversation(): ConversationDetectionResult;

  /** Messages in chronological order. Must not include duplicates during streaming. */
  getMessages(): DetectedMessage[];

  /** The element whose scrollTop moves the conversation. May be document.scrollingElement. */
  getScrollContainer(): HTMLElement | null;

  getMessageElement(messageKey: string): HTMLElement | null;

  /**
   * Readable blocks (paragraphs, list items, code blocks, headings…) inside a message,
   * in document order. Used for fine-grained anchoring. Empty array if none.
   */
  getReadingBlocks(messageElement: HTMLElement): HTMLElement[];

  /** Height in px of sticky headers overlapping the top of the scroll viewport. */
  getTopInset(): number;

  /**
   * Height in px of UI overlapping the bottom of the scroll viewport (typically a floating
   * composer). Follow Latest keeps new text above it. 0 when nothing overlaps.
   */
  getBottomInset(): number;

  /** The provider's own message input. Only focused, never submitted. */
  getComposer(): HTMLElement | null;

  getStreamingState(): StreamingState;

  /**
   * Calls `callback` (debounced/coalesced by the adapter) when conversation content
   * changes. Returns a disposer that disconnects every observer it created.
   */
  observeChanges(callback: () => void): () => void;

  health(): AdapterHealth;
}

export interface AdapterHealth {
  adapterId: PlatformId;
  adapterVersion: string;
  status: AdapterStatus;
  /** Diagnostics-safe strings. Must never contain conversation text. */
  issues: string[];
}
