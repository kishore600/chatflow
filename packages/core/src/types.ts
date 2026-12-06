import type { PositionPreference, ReadingAnchor, ReadingMode } from "@chatflow/shared-types";
import type { PlatformAdapter } from "@chatflow/adapter-contracts";

export interface ScrollEngineOptions {
  adapter: PlatformAdapter;
  conversationKey: string;
  /** Pixels of drift tolerated before a Reading Lock correction. */
  thresholdPx: number;
  /** ms after the last user scroll input before corrections resume. */
  userScrollIdleMs: number;
  onEvent?: (event: ScrollEngineEvent) => void;
  /** Injectable clock for tests. Defaults to performance.now. */
  now?: () => number;
}

export type ScrollEngineEvent =
  | { type: "mode-changed"; mode: ReadingMode }
  | { type: "anchor-captured"; anchor: ReadingAnchor }
  | { type: "anchor-restored"; messageKey: string; correctionPx: number }
  | { type: "anchor-fallback"; fromMessageKey: string; toMessageKey: string }
  | { type: "anchor-lost"; messageKey: string }
  | { type: "follow-paused"; reason: "user-scroll" | "navigation" }
  | { type: "follow-resumed" }
  | { type: "user-scroll-started" }
  | { type: "user-scroll-ended" };

/** Public surface of the scroll engine; implemented in ./scroll-engine. */
export interface ScrollEngineApi {
  getMode(): ReadingMode;
  /** True in follow mode after the user scrolled away or navigated; the UI shows "Jump to latest". */
  isFollowPaused(): boolean;
  /** lock captures a fresh anchor at the current viewport; follow sticks to the latest message. */
  setMode(mode: ReadingMode): void;
  getAnchor(): ReadingAnchor | null;
  /** Capture an anchor for the block currently at the reading line, without changing mode. */
  captureAnchor(): ReadingAnchor | null;
  /** Scroll so the message sits at the preferred position. Never submits anything. */
  scrollToMessage(messageKey: string, position: PositionPreference): boolean;
  jumpToLatest(): boolean;
  /**
   * Scroll so a previously captured anchor sits where it was ("Back to your place"), then be in
   * `mode` (default: the current one). Returns false, changing nothing, when its message is not on
   * the page. In lock the restored anchor becomes the lock anchor; in follow, following is paused
   * (no jump to the latest first).
   */
  restoreAnchor(anchor: ReadingAnchor, mode?: ReadingMode): boolean;
  /** Re-evaluate after the adapter reports a content change. Safe to call often. */
  notifyContentChanged(): void;
  destroy(): void;
}
