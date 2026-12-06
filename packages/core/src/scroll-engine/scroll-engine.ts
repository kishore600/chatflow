import type { PositionPreference, ReadingAnchor, ReadingMode } from "@chatflow/shared-types";
import type { PlatformAdapter } from "@chatflow/adapter-contracts";
import type { ScrollEngineApi, ScrollEngineEvent, ScrollEngineOptions } from "../types";
import {
  DEFAULT_READING_LINE_OFFSET,
  captureAnchor,
  resolveAnchor,
  type AnchorContext,
  type CapturedAnchor,
} from "../anchors";
import {
  getMaxScrollTop,
  getScrollEventTarget,
  getViewportRect,
  isDocumentScroller,
  type ViewportRect,
} from "../dom/viewport";

/** "comfortable" = top inset + this fraction of the viewport height (spec §6.5). */
export const COMFORTABLE_VIEWPORT_FRACTION = 0.15;
export const COMFORTABLE_MIN_PX = 16;
export const COMFORTABLE_MAX_PX = 160;

/**
 * Where the reader's eyes are, in px below the top inset. It matches the "comfortable"
 * navigation position, so a message the user just jumped to is the one at the reading line
 * (used for anchors, bookmarks and the navigator's active item).
 */
export function readingLineOffset(viewportHeight: number, topInset = 0, bottomInset = 0): number {
  return comfortableExtraPx(viewportHeight, topInset, bottomInset) + DEFAULT_READING_LINE_OFFSET;
}

/**
 * Px below the top inset where "comfortable" places a message: 15% of the viewport,
 * clamped, and never past the middle of the space left between the insets. Shared by
 * navigation and the reading line so the two can't diverge.
 */
export function comfortableExtraPx(viewportHeight: number, topInset = 0, bottomInset = 0): number {
  const available = Math.max(0, viewportHeight - Math.max(0, topInset) - Math.max(0, bottomInset));
  const extra = Math.min(COMFORTABLE_MAX_PX, Math.max(COMFORTABLE_MIN_PX, viewportHeight * COMFORTABLE_VIEWPORT_FRACTION));
  return Math.min(extra, available / 2);
}
/** A scroll event within this many px of the scrollTop we set is our own. */
const PROGRAMMATIC_TOLERANCE_PX = 1;
/** Content wrappers observed for size changes (bounded; never a full-document scan). */
const MAX_OBSERVED_CONTENT_CHILDREN = 8;

const SCROLL_KEYS = new Set(["PageUp", "PageDown", "ArrowUp", "ArrowDown", "Home", "End", " ", "Spacebar"]);

interface AnchorState {
  anchor: ReadingAnchor;
  element: HTMLElement | null;
  messageElement: HTMLElement | null;
  messageOrdinal: number | undefined;
  /** Last known message-top offset; used when the block is gone but the message survives. */
  messageOffset: number;
}

type FrameHandle = { kind: "raf"; id: number } | { kind: "timeout"; id: ReturnType<typeof setTimeout> };

function isEditable(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== "function") return false;
  const el = target as HTMLElement;
  if (el.isContentEditable) return true;
  return el.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']") !== null;
}

/**
 * Smart scroll engine (spec §7.1). Implements Reading Lock, Follow Latest and Manual
 * modes on top of a PlatformAdapter. See README-level notes in the report:
 *
 * - Feedback-loop guard: every scrollTop the engine writes is recorded as
 *   `expectedScrollTop` (read back after the write so clamping/rounding is included);
 *   the matching `scroll` event is swallowed and never counted as user activity. Writes
 *   that would not move the container are skipped, so a clamped correction cannot loop.
 * - User-scroll detection is input-driven (wheel, touchmove, scroll keys, scrollbar /
 *   middle-button pointerdown). While active, corrections are suspended and further
 *   scroll events extend the activity window (covers momentum scrolling). After
 *   `userScrollIdleMs` of quiet the anchor is re-captured where the user stopped.
 * - Scroll events with no user input and no matching expectation (e.g. the provider's
 *   own auto-scroll) are treated as layout drift and corrected in lock mode.
 */
export class ScrollEngine implements ScrollEngineApi {
  private readonly adapter: PlatformAdapter;
  private readonly conversationKey: string;
  private readonly thresholdPx: number;
  private readonly userScrollIdleMs: number;
  private readonly onEvent: ((event: ScrollEngineEvent) => void) | undefined;
  private readonly now: () => number;

  private mode: ReadingMode = "manual";
  private state: AnchorState | null = null;
  private anchorLostReported = false;

  private container: HTMLElement | null = null;
  private listeners: AbortController | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private readonly observed = new Set<Element>();

  private frame: FrameHandle | null = null;
  private expectedScrollTop: number | null = null;
  private lastScrollTop = 0;

  private userActive = false;
  private lastUserInputAt = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private pointerHeld = false;

  private followPaused = false;
  /**
   * Message the user last navigated to. Until they scroll by hand, anchors are captured
   * inside it even if a short message sits entirely above/below the reading line
   * ("top"/"center" placement).
   */
  private navigatedKey: string | null = null;
  private destroyed = false;

  constructor(options: ScrollEngineOptions) {
    this.adapter = options.adapter;
    this.conversationKey = options.conversationKey;
    this.thresholdPx = Math.max(0, options.thresholdPx);
    this.userScrollIdleMs = Math.max(0, options.userScrollIdleMs);
    this.onEvent = options.onEvent;
    this.now =
      options.now ??
      (typeof performance !== "undefined" ? () => performance.now() : () => Date.now());
    this.bindContainer(this.adapter.getScrollContainer());
  }

  // ---------------------------------------------------------------- public API

  getMode(): ReadingMode {
    return this.mode;
  }

  setMode(mode: ReadingMode): void {
    if (this.destroyed) return;
    const changed = mode !== this.mode;
    // Pause state belongs to a follow session: entering follow starts unpaused.
    if (changed) this.followPaused = false;
    this.mode = mode;
    this.cancelFrame();
    if (changed) this.emit({ type: "mode-changed", mode });
    if (mode === "lock") {
      this.captureAnchor();
    } else if (mode === "follow") {
      this.resumeFollow(); // re-selecting follow while paused resumes it
      this.followLatest(false);
    }
    this.refreshObservedElements();
  }

  getAnchor(): ReadingAnchor | null {
    return this.state?.anchor ?? null;
  }

  captureAnchor(): ReadingAnchor | null {
    const ctx = this.anchorContext();
    if (!ctx) return null;
    const captured = captureAnchor(ctx);
    if (!captured) return null;
    this.adoptCapture(captured);
    this.emit({ type: "anchor-captured", anchor: captured.anchor });
    return captured.anchor;
  }

  scrollToMessage(messageKey: string, position: PositionPreference): boolean {
    const container = this.ensureContainer();
    if (!container) return false;
    const el = this.adapter.getMessageElement(messageKey);
    if (!el) return false;

    const viewport = getViewportRect(container);
    const rect = el.getBoundingClientRect();
    const desired = this.desiredOffset(position, viewport, rect.height);
    this.setScrollTop(container.scrollTop + (rect.top - viewport.top - desired));
    this.navigatedKey = messageKey;
    this.afterNavigation(messageKey);
    return true;
  }

  jumpToLatest(): boolean {
    const container = this.ensureContainer();
    if (!container) return false;
    this.navigatedKey = null;
    this.resumeFollow();
    this.followLatest(true);
    this.afterNavigation(null);
    return true;
  }

  restoreAnchor(anchor: ReadingAnchor, mode: ReadingMode = this.mode): boolean {
    if (this.destroyed) return false;
    const container = this.ensureContainer();
    const ctx = this.anchorContext();
    if (!container || !ctx) return false;
    const resolved = resolveAnchor(anchor, { ...ctx, preferMessageKey: undefined });
    if (!resolved || resolved.messageKey !== anchor.messageKey) return false;
    if (mode !== this.mode) {
      // Switch without the mode's own move: setMode("follow") would jump to the latest first.
      this.followPaused = false;
      this.mode = mode;
      this.cancelFrame();
      this.emit({ type: "mode-changed", mode });
    }
    const viewport = getViewportRect(container);
    // Block re-rendered beyond recognition: put the message start at the reading line instead.
    const desired =
      resolved.kind === "message" && anchor.blockIndex !== undefined
        ? Math.max(0, this.adapter.getTopInset()) + this.readingLineOffsetFor(viewport)
        : anchor.viewportOffset;
    this.setScrollTop(container.scrollTop + (resolved.element.getBoundingClientRect().top - viewport.top - desired));
    this.navigatedKey = null;
    if (this.mode === "lock") {
      const after = getViewportRect(container);
      this.anchorLostReported = false;
      this.state = {
        anchor: { ...anchor, blockIndex: resolved.blockIndex ?? anchor.blockIndex, viewportOffset: desired },
        element: resolved.element,
        messageElement: resolved.messageElement,
        messageOrdinal: anchor.messageOrdinal,
        messageOffset: resolved.messageElement.getBoundingClientRect().top - after.top,
      };
    } else if (this.mode === "follow") {
      this.pauseFollow("navigation");
    }
    this.refreshObservedElements();
    return true;
  }

  notifyContentChanged(): void {
    if (this.destroyed) return;
    const current = this.adapter.getScrollContainer();
    if (current !== this.container) this.bindContainer(current);
    this.refreshObservedElements();
    this.scheduleFrame();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.unbindContainer();
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.state = null;
  }

  // ----------------------------------------------------- extra (non-contract) API

  isUserScrolling(): boolean {
    return this.userActive;
  }

  isFollowPaused(): boolean {
    return this.mode === "follow" && this.followPaused;
  }

  getScrollContainer(): HTMLElement | null {
    return this.container;
  }

  // ------------------------------------------------------------- container wiring

  private ensureContainer(): HTMLElement | null {
    if (this.destroyed) return null;
    if (!this.container || !this.container.isConnected) {
      const current = this.adapter.getScrollContainer();
      if (current !== this.container) this.bindContainer(current);
    }
    return this.container;
  }

  private bindContainer(container: HTMLElement | null): void {
    this.unbindContainer();
    this.container = container;
    if (!container) return;
    this.lastScrollTop = container.scrollTop;

    const controller = new AbortController();
    this.listeners = controller;
    const { signal } = controller;
    const win = container.ownerDocument.defaultView;
    const passiveCapture: AddEventListenerOptions = { passive: true, capture: true, signal };

    getScrollEventTarget(container).addEventListener("scroll", () => this.onScroll(), { passive: true, signal });
    if (win) {
      win.addEventListener("wheel", (e) => this.onWheel(e as WheelEvent), passiveCapture);
      win.addEventListener("touchmove", (e) => this.onTouchMove(e), passiveCapture);
      win.addEventListener("keydown", (e) => this.onKeyDown(e as KeyboardEvent), passiveCapture);
      win.addEventListener("pointerdown", (e) => this.onPointerDown(e as PointerEvent), passiveCapture);
      win.addEventListener("pointerup", () => this.onPointerUp(), passiveCapture);
      win.addEventListener("pointercancel", () => this.onPointerUp(), passiveCapture);
      win.addEventListener("resize", () => this.scheduleFrame(), { passive: true, signal });
    }

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.onResize());
    }
    this.refreshObservedElements();
  }

  private unbindContainer(): void {
    this.listeners?.abort();
    this.listeners = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.observed.clear();
    this.cancelFrame();
    this.expectedScrollTop = null;
    this.pointerHeld = false;
    this.container = null;
  }

  /** Observe only: the container box, its top-level content wrappers, the anchor and the latest message. */
  private refreshObservedElements(): void {
    const ro = this.resizeObserver;
    const container = this.container;
    if (!ro || !container) return;

    const wanted = new Set<Element>();
    const doc = container.ownerDocument;
    const contentRoot = isDocumentScroller(container) ? doc.body : container;
    if (contentRoot) {
      if (!isDocumentScroller(container)) wanted.add(container);
      else wanted.add(contentRoot);
      const children = contentRoot.children;
      for (let i = 0; i < children.length && i < MAX_OBSERVED_CONTENT_CHILDREN; i++) {
        wanted.add(children[i] as Element);
      }
    }
    if (this.mode === "lock" && this.state) {
      if (this.state.messageElement?.isConnected) wanted.add(this.state.messageElement);
      if (this.state.element?.isConnected) wanted.add(this.state.element);
    }
    if (this.mode === "follow") {
      const latest = this.latestMessageElement();
      if (latest) wanted.add(latest);
    }

    for (const el of this.observed) {
      if (!wanted.has(el)) {
        ro.unobserve(el);
        this.observed.delete(el);
      }
    }
    for (const el of wanted) {
      if (!this.observed.has(el)) {
        ro.observe(el);
        this.observed.add(el);
      }
    }
  }

  // ------------------------------------------------------------ input detection

  private inContainer(target: EventTarget | null): boolean {
    const container = this.container;
    if (!container) return false;
    if (isDocumentScroller(container)) return true;
    return target instanceof Node && container.contains(target);
  }

  private onWheel(e: WheelEvent): void {
    if (e.deltaY === 0 && e.deltaX === 0) return;
    if (this.inContainer(e.target)) this.markUserInput();
  }

  private onTouchMove(e: Event): void {
    if (this.inContainer(e.target)) this.markUserInput();
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (!SCROLL_KEYS.has(e.key) || isEditable(e.target)) return;
    const target = e.target;
    const doc = this.container?.ownerDocument;
    const fromPage = target === doc || target === doc?.body || target === doc?.documentElement;
    if (fromPage || this.inContainer(target)) this.markUserInput();
  }

  private onPointerDown(e: PointerEvent): void {
    const container = this.container;
    if (!container) return;
    let scrollIntent = false;
    if (e.button === 1 && this.inContainer(e.target)) {
      scrollIntent = true; // middle-button autoscroll
    } else if (isDocumentScroller(container)) {
      const docEl = container.ownerDocument.documentElement;
      scrollIntent = e.target === docEl || (docEl.clientWidth > 0 && e.clientX >= docEl.clientWidth);
    } else if (e.target === container) {
      // Pointer on the container itself (not its content) is the scrollbar or its gutter.
      scrollIntent = true;
    }
    if (!scrollIntent) return;
    this.pointerHeld = true;
    this.markUserInput();
  }

  private onPointerUp(): void {
    if (!this.pointerHeld) return;
    this.pointerHeld = false;
    this.markUserInput();
  }

  private markUserInput(): void {
    if (this.destroyed) return;
    this.lastUserInputAt = this.now();
    this.navigatedKey = null;
    if (!this.userActive) {
      this.userActive = true;
      this.cancelFrame();
      this.emit({ type: "user-scroll-started" });
    }
    this.armIdleTimer(this.userScrollIdleMs);
  }

  private armIdleTimer(delay: number): void {
    if (this.idleTimer !== null) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.checkIdle();
    }, delay);
  }

  private checkIdle(): void {
    if (this.destroyed || !this.userActive) return;
    if (this.pointerHeld) return; // pointerup re-arms the timer
    const elapsed = this.now() - this.lastUserInputAt;
    if (elapsed < this.userScrollIdleMs) {
      this.armIdleTimer(this.userScrollIdleMs - elapsed);
      return;
    }
    this.endUserScroll();
  }

  private endUserScroll(): void {
    this.userActive = false;
    if (this.container) this.lastScrollTop = this.container.scrollTop;
    this.emit({ type: "user-scroll-ended" });
    if (this.mode === "lock") {
      // The user's manual scroll wins: the new position becomes the anchor.
      this.captureAnchor();
      this.refreshObservedElements();
    } else if (this.mode === "follow") {
      if (this.followPaused && this.isLatestBottomVisible()) this.resumeFollow();
      if (!this.followPaused) this.scheduleFrame();
    }
  }

  private onScroll(): void {
    const container = this.container;
    if (!container || this.destroyed) return;
    const top = container.scrollTop;
    const expected = this.expectedScrollTop;
    this.expectedScrollTop = null;

    if (expected !== null && Math.abs(top - expected) <= PROGRAMMATIC_TOLERANCE_PX) {
      // Our own write echoing back: not user activity, nothing to correct.
      this.lastScrollTop = top;
      return;
    }

    if (this.userActive || this.pointerHeld) {
      // Scroll continuing from user input (incl. momentum) keeps the user in control.
      this.lastUserInputAt = this.now();
      if (top < this.lastScrollTop - PROGRAMMATIC_TOLERANCE_PX) this.pauseFollow("user-scroll");
      this.lastScrollTop = top;
      return;
    }

    // Unexplained scroll (provider auto-scroll, browser clamp): treat as layout drift.
    this.lastScrollTop = top;
    this.scheduleFrame();
  }

  // ------------------------------------------------------------------- frames

  /**
   * ResizeObserver callbacks run after layout but before paint, and after this frame's
   * rAF callbacks. Deferring to rAF here would paint one frame of drift, so correct now
   * (any already-scheduled frame is folded into this run).
   */
  private onResize(): void {
    if (this.destroyed || this.mode === "manual") return;
    this.cancelFrame();
    this.runFrame();
  }

  private scheduleFrame(): void {
    if (this.destroyed || this.frame !== null || this.mode === "manual" || !this.container) return;
    const run = () => {
      this.frame = null;
      this.runFrame();
    };
    if (typeof requestAnimationFrame === "function") {
      this.frame = { kind: "raf", id: requestAnimationFrame(run) };
    } else {
      this.frame = { kind: "timeout", id: setTimeout(run, 16) };
    }
  }

  private cancelFrame(): void {
    const f = this.frame;
    if (!f) return;
    if (f.kind === "raf") cancelAnimationFrame(f.id);
    else clearTimeout(f.id);
    this.frame = null;
  }

  private runFrame(): void {
    if (this.destroyed || !this.container || this.userActive || this.pointerHeld) return;
    if (this.mode === "lock") this.correctLock();
    else if (this.mode === "follow" && !this.followPaused) this.followLatest(false);
  }

  // -------------------------------------------------------------- reading lock

  private correctLock(): void {
    const state = this.state;
    const container = this.container;
    if (!state || !container) return;

    const cached = state.element;
    const cachedMessage = state.messageElement;
    if (cached?.isConnected && cachedMessage?.isConnected && (cached === cachedMessage || cachedMessage.contains(cached))) {
      this.applyCorrection(state, cached, state.anchor.viewportOffset);
      return;
    }

    const ctx = this.anchorContext();
    if (!ctx) return;
    const resolved = resolveAnchor(state.anchor, ctx, { messageOrdinal: state.messageOrdinal });
    if (!resolved) {
      if (!this.anchorLostReported) {
        this.anchorLostReported = true;
        this.emit({ type: "anchor-lost", messageKey: state.anchor.messageKey });
      }
      return;
    }
    this.anchorLostReported = false;

    if (resolved.exact) {
      state.element = resolved.element;
      state.messageElement = resolved.messageElement;
      if (resolved.blockIndex !== undefined && resolved.blockIndex !== state.anchor.blockIndex) {
        state.anchor = { ...state.anchor, blockIndex: resolved.blockIndex };
      }
      this.applyCorrection(state, resolved.element, state.anchor.viewportOffset);
      this.refreshObservedElements();
      return;
    }

    const viewport = getViewportRect(container);
    const lineOffset = Math.max(0, this.adapter.getTopInset()) + this.readingLineOffsetFor(viewport);
    if (resolved.kind === "message") {
      // Block re-rendered beyond recognition: hold the message where it was, then re-anchor.
      this.correctElementTo(resolved.element, state.messageOffset, viewport);
    } else {
      // Message gone: show the surviving neighbour at the reading line.
      const rect = resolved.element.getBoundingClientRect();
      const desired = resolved.relation === "before" ? lineOffset - rect.height : lineOffset;
      this.correctElementTo(resolved.element, desired, viewport);
      this.emit({ type: "anchor-fallback", fromMessageKey: state.anchor.messageKey, toMessageKey: resolved.messageKey });
    }
    this.captureAnchor();
    this.refreshObservedElements();
  }

  private applyCorrection(state: AnchorState, element: HTMLElement, desiredOffset: number): void {
    const container = this.container as HTMLElement;
    const viewport = getViewportRect(container);
    const applied = this.correctElementTo(element, desiredOffset, viewport);
    if (applied !== 0) {
      this.emit({ type: "anchor-restored", messageKey: state.anchor.messageKey, correctionPx: applied });
    }
    if (state.messageElement) {
      state.messageOffset = state.messageElement.getBoundingClientRect().top - viewport.top;
    }
  }

  /** Scrolls so `element` sits at `desiredOffset` if drift exceeds the threshold. Returns px applied. */
  private correctElementTo(element: HTMLElement, desiredOffset: number, viewport: ViewportRect): number {
    const container = this.container as HTMLElement;
    const drift = element.getBoundingClientRect().top - viewport.top - desiredOffset;
    if (Math.abs(drift) <= this.thresholdPx) return 0;
    return this.setScrollTop(container.scrollTop + drift);
  }

  // ------------------------------------------------------------- follow latest

  private latestMessageElement(): HTMLElement | null {
    const messages = this.adapter.getMessages();
    for (let i = messages.length - 1; i >= 0; i--) {
      const el = this.adapter.getMessageElement((messages[i] as { key: string }).key);
      if (el) return el;
    }
    return null;
  }

  private isLatestBottomVisible(): boolean {
    const container = this.container;
    if (!container) return false;
    const viewport = getViewportRect(container);
    const latest = this.latestMessageElement();
    if (!latest) return container.scrollTop >= getMaxScrollTop(container, viewport) - this.thresholdPx;
    const r = latest.getBoundingClientRect();
    return r.top + r.height <= this.followBottom(viewport) + this.thresholdPx;
  }

  /**
   * Bring the latest message's bottom edge to the viewport bottom, above the adapter's
   * bottom inset (composer overlay). In automatic follow
   * (`allowUp` false) it only ever scrolls down, so it never yanks the reader upward.
   */
  private followLatest(allowUp: boolean): void {
    const container = this.container;
    if (!container) return;
    const viewport = getViewportRect(container);
    const latest = this.latestMessageElement();
    if (!latest) {
      if (allowUp) this.setScrollTop(getMaxScrollTop(container, viewport));
      return;
    }
    const r = latest.getBoundingClientRect();
    const delta = r.top + r.height - this.followBottom(viewport);
    if (delta > 0.5 || (allowUp && Math.abs(delta) > 0.5)) {
      this.setScrollTop(container.scrollTop + delta);
    }
  }

  // ----------------------------------------------------------------- helpers

  private afterNavigation(messageKey: string | null): void {
    if (this.mode === "lock") {
      this.captureAnchor();
      this.refreshObservedElements();
    } else if (this.mode === "follow" && messageKey !== null) {
      const messages = this.adapter.getMessages();
      const latestKey = messages[messages.length - 1]?.key;
      if (messageKey === latestKey) this.resumeFollow();
      else this.pauseFollow("navigation");
    }
  }

  /** Client-space y that the latest content's bottom must stay above. */
  private followBottom(viewport: ViewportRect): number {
    return viewport.bottom - Math.max(0, this.adapter.getBottomInset());
  }

  private pauseFollow(reason: "user-scroll" | "navigation"): void {
    if (this.mode !== "follow" || this.followPaused) return;
    this.followPaused = true;
    this.emit({ type: "follow-paused", reason });
  }

  private resumeFollow(): void {
    if (this.mode !== "follow" || !this.followPaused) return;
    this.followPaused = false;
    this.emit({ type: "follow-resumed" });
  }

  private readingLineOffsetFor(viewport: ViewportRect): number {
    return readingLineOffset(viewport.height, this.adapter.getTopInset(), this.adapter.getBottomInset());
  }

  private desiredOffset(position: PositionPreference, viewport: ViewportRect, elementHeight: number): number {
    const inset = Math.max(0, this.adapter.getTopInset());
    const available = Math.max(0, viewport.height - inset - Math.max(0, this.adapter.getBottomInset()));
    switch (position) {
      case "top":
        return inset;
      case "center":
        // Taller-than-viewport messages fall back to "top" so their start stays visible.
        return elementHeight >= available ? inset : inset + (available - elementHeight) / 2;
      case "comfortable":
        return inset + comfortableExtraPx(viewport.height, inset, this.adapter.getBottomInset());
    }
  }

  /**
   * The only place the engine writes scroll position. Instant (never smooth) so the
   * next measurement is deterministic; records the resulting scrollTop so the echoing
   * scroll event is recognised as programmatic. Returns px actually moved.
   */
  private setScrollTop(target: number): number {
    const container = this.container;
    if (!container) return 0;
    const max = getMaxScrollTop(container);
    const clamped = Math.min(max, Math.max(0, target));
    const before = container.scrollTop;
    if (Math.abs(clamped - before) < 0.5) return 0;

    this.expectedScrollTop = clamped;
    if (typeof container.scrollTo === "function") {
      container.scrollTo({ top: clamped, behavior: "instant" });
    } else {
      container.scrollTop = clamped;
    }
    const after = container.scrollTop;
    if (Math.abs(after - before) < 0.5) {
      this.expectedScrollTop = null; // no movement → no scroll event will come
      return 0;
    }
    this.expectedScrollTop = after;
    this.lastScrollTop = after;
    return after - before;
  }

  private anchorContext(): AnchorContext | null {
    const container = this.ensureContainer();
    if (!container) return null;
    return {
      adapter: this.adapter,
      container,
      conversationKey: this.conversationKey,
      now: Date.now,
      readingLineOffset: this.readingLineOffsetFor(getViewportRect(container)),
      preferMessageKey: this.navigatedKey ?? undefined,
    };
  }

  private adoptCapture(captured: CapturedAnchor): void {
    this.anchorLostReported = false;
    this.state = {
      anchor: captured.anchor,
      element: captured.element,
      messageElement: captured.messageElement,
      messageOrdinal: captured.messageOrdinal,
      messageOffset: captured.messageOffset,
    };
  }

  private emit(event: ScrollEngineEvent): void {
    if (this.destroyed || !this.onEvent) return;
    try {
      this.onEvent(event);
    } catch {
      // A faulty listener must never break scroll handling.
    }
  }
}

export function createScrollEngine(options: ScrollEngineOptions): ScrollEngine {
  return new ScrollEngine(options);
}
