// Content script for supported AI pages. Owns all page-level state: the adapter, the scroll
// engine, and the in-page navigator. The service worker may be suspended at any time;
// nothing here depends on it staying alive.
import { createScrollEngine, readingLineOffset, type ScrollEngineApi, type ScrollEngineEvent } from "@chatflow/core";
import { PLATFORM_NAMES, type Bookmark, type DetectedMessage, type ReadingMode, type UserSettings } from "@chatflow/shared-types";
import type { PlatformAdapter } from "@chatflow/adapter-contracts";
import type { ConversationIndex } from "@chatflow/messaging";
import { selectAdapter } from "../adapters/registry";
import {
  fail,
  parseContentCommand,
  type ActiveTabStatus,
  type ContentReason,
  type ContentResponse,
  type DesktopCommand,
} from "../shared/messages";
import { loadSettings, onSettingsChanged } from "../shared/settings";
import { addBookmark, deleteBookmark, getBookmark, listBookmarks, onBookmarksChanged } from "../storage/bookmarks";
import { upsertConversation } from "../storage/history";
import { excerpt } from "../storage/keys";
import { clearPendingJump, getPendingJump, type PendingJump } from "../storage/pending-jump";
import { InPageNavigator } from "./navigator";

/** Retry schedule (ms) for detecting a conversation after load or SPA navigation. */
const ATTACH_RETRIES = [0, 300, 1000, 2500, 5000];
const HIGHLIGHT_MS = 1200;
/** At most 4 reports per second to the service worker. */
const REPORT_MIN_INTERVAL_MS = 250;
const HISTORY_MIN_INTERVAL_MS = 3000;
const PENDING_JUMP_GIVE_UP_MS = 6000;
const NOTICE_MS = 3500;
const CHANGED_DESTINATION = "This bookmark's destination may have changed";

type JumpOutcome = "exact" | "fallback" | "missing";

class ChatFlowContent {
  private settings!: UserSettings;
  private engine: ScrollEngineApi | null = null;
  private conversationKey: string | null = null;
  private title: string | null = null;
  private stopObserving: (() => void) | null = null;
  private stopScrollTracking: (() => void) | null = null;
  private questions: DetectedMessage[] = [];
  private mode: ReadingMode = "manual";
  private followPaused = false;
  /** Question the user just navigated to; it stays "current" until they scroll by hand. */
  private navigatedKey: string | null = null;
  private notice: string | null = null;
  private noticeTimer = 0;
  private retryTimers: number[] = [];
  private lastHref = location.href;
  private bookmarks: Bookmark[] = [];
  private pending: { jump: PendingJump; since: number } | null = null;
  private readingKey: string | null = null;

  private reportTimer = 0;
  private lastReportAt = 0;
  private lastReportJson = "";
  private reportReason: ContentReason = "change";
  private historyTimer = 0;
  private lastHistoryAt = 0;
  private lastHistoryJson = "";

  private nav = new InPageNavigator({
    onSelect: (key) => this.jumpTo(key),
    onToggleBookmark: (key) => void this.toggleQuestionBookmark(key),
    onModeChange: (mode) => this.setMode(mode),
    onJumpToLatest: () => this.jumpToLatest(),
  });

  constructor(private readonly adapter: PlatformAdapter) {}

  async start() {
    this.settings = await loadSettings();
    this.nav.mount();
    this.nav.update({ platformName: PLATFORM_NAMES[this.adapter.id], theme: this.settings.theme });
    this.nav.setVisible(this.settings.showInPageNavigator);
    onSettingsChanged((s) => this.onSettings(s));
    onBookmarksChanged((list) => {
      this.bookmarks = list;
      this.syncBookmarkMarks();
    });
    this.bookmarks = await listBookmarks();

    chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
      if (sender.id !== chrome.runtime.id) return false;
      const cmd = parseContentCommand(raw);
      if (!cmd) return false;
      void this.handle(cmd).then(sendResponse, () => sendResponse(fail("internal", "Command failed")));
      return true;
    });
    document.addEventListener("keydown", this.onKeyDown, true);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") this.scheduleReport("visible");
    });
    window.addEventListener("focus", () => this.scheduleReport("focus"));
    this.watchNavigation();
    this.scheduleAttach();
    this.scheduleReport("load");
  }

  // ---- lifecycle -----------------------------------------------------------

  private onSettings(s: UserSettings) {
    const prev = this.settings;
    this.settings = s;
    if (s.showInPageNavigator !== prev.showInPageNavigator) this.nav.setVisible(s.showInPageNavigator);
    if (s.theme !== prev.theme) this.nav.update({ theme: s.theme });
    if (this.engine && (s.anchorThresholdPx !== prev.anchorThresholdPx || s.userScrollIdleMs !== prev.userScrollIdleMs)) {
      // The engine reads these at creation: rebuild it, keeping the current mode.
      const mode = this.mode;
      this.detach();
      this.tryAttach(mode);
    }
    if (!s.keepReadingHistory) window.clearTimeout(this.historyTimer);
  }

  /** SPA navigation: providers change conversations without a page load. */
  private watchNavigation() {
    const onMaybeNavigated = () => {
      if (location.href === this.lastHref) return;
      this.lastHref = location.href;
      this.scheduleAttach();
    };
    const nav = (window as unknown as { navigation?: EventTarget }).navigation;
    if (nav) nav.addEventListener("navigatesuccess", onMaybeNavigated);
    window.addEventListener("popstate", onMaybeNavigated);
    // Cheap safety net for history.pushState, which fires no event in an isolated world
    // when the Navigation API is unavailable. Compares one string; no DOM work.
    if (!nav) window.setInterval(onMaybeNavigated, 1500);
  }

  private scheduleAttach() {
    this.retryTimers.forEach((t) => clearTimeout(t));
    this.retryTimers = ATTACH_RETRIES.map((ms) => window.setTimeout(() => this.tryAttach(), ms));
  }

  private tryAttach(forceMode?: ReadingMode) {
    const detection = this.adapter.detectConversation();
    if (detection.status === "unsupported") {
      if (this.conversationKey !== null) this.detach();
      this.notice =
        detection.reason === "not-a-conversation" ? null : "Conversation layout not recognised. Navigation is unavailable.";
      this.questions = [];
      this.title = null;
      this.nav.update({ questions: [], activeKey: null, notice: this.notice, mode: this.mode, bookmarkedKeys: new Set() });
      this.scheduleReport("change");
      return;
    }

    this.notice = detection.status === "degraded" ? "Limited support on this page; some positions may be approximate." : null;
    this.title = detection.title ?? null;
    if (detection.conversationKey === this.conversationKey && this.engine) {
      this.refresh();
      return;
    }

    this.detach();
    this.retryTimers.forEach((t) => clearTimeout(t));
    this.conversationKey = detection.conversationKey;
    this.engine = createScrollEngine({
      adapter: this.adapter,
      conversationKey: detection.conversationKey,
      thresholdPx: this.settings.anchorThresholdPx,
      userScrollIdleMs: this.settings.userScrollIdleMs,
      onEvent: (e) => this.onEngineEvent(e),
    });
    this.mode = forceMode ?? this.settings.readingMode;
    this.engine.setMode(this.mode);
    this.mode = this.engine.getMode();
    this.followPaused = this.engine.isFollowPaused();
    this.stopObserving = this.adapter.observeChanges(() => {
      this.engine?.notifyContentChanged();
      this.refresh();
    });
    this.trackScroll();
    this.refresh();
    void this.loadPendingJump();
  }

  private detach() {
    this.stopObserving?.();
    this.stopObserving = null;
    this.stopScrollTracking?.();
    this.stopScrollTracking = null;
    this.engine?.destroy();
    this.engine = null;
    this.conversationKey = null;
    this.followPaused = false;
    this.nav.update({ followPaused: false });
    this.scheduleReport("change");
  }

  // ---- state ---------------------------------------------------------------

  private refresh() {
    this.questions = this.adapter.getMessages().filter((m) => m.role === "user");
    this.followPaused = this.engine?.isFollowPaused() ?? false;
    this.readingKey = this.currentQuestionKey();
    this.nav.update({
      questions: this.questions,
      mode: this.mode,
      notice: this.notice,
      activeKey: this.readingKey,
      followPaused: this.followPaused,
      bookmarkedKeys: this.bookmarkedKeys(),
    });
    this.scheduleReport("change");
    this.scheduleHistory();
    void this.tryPendingJump();
  }

  private onEngineEvent(e: ScrollEngineEvent) {
    switch (e.type) {
      case "user-scroll-started":
        this.navigatedKey = null;
        break;
      case "mode-changed":
        this.mode = e.mode;
        this.followPaused = this.engine?.isFollowPaused() ?? false;
        this.nav.update({ mode: e.mode, followPaused: this.followPaused });
        this.scheduleReport("change");
        break;
      case "follow-paused":
      case "follow-resumed":
        this.followPaused = e.type === "follow-paused";
        this.nav.update({ followPaused: this.followPaused });
        this.scheduleReport("change");
        break;
      case "anchor-lost":
        this.setNotice("Lost your reading position. Scroll to where you were and lock again.");
        break;
      case "anchor-fallback":
        this.setNotice("Your anchored text changed; holding the nearest message instead.");
        break;
      case "anchor-captured":
        if (this.notice?.startsWith("Lost") || this.notice?.startsWith("Your anchored")) this.setNotice(null);
        break;
    }
  }

  private setNotice(text: string | null) {
    window.clearTimeout(this.noticeTimer);
    this.notice = text;
    this.nav.update({ notice: text });
  }

  /** A short-lived message ("Bookmark saved"). */
  private flashNotice(text: string) {
    this.setNotice(text);
    this.noticeTimer = window.setTimeout(() => {
      if (this.notice === text) this.setNotice(null);
    }, NOTICE_MS);
  }

  /** Last user question whose top is at or above the reading line. Binary search: messages are ordered. */
  private currentQuestionKey(): string | null {
    const container = this.adapter.getScrollContainer();
    if (!container || this.questions.length === 0) return null;
    const isDoc = container === document.scrollingElement;
    const rect = isDoc ? { top: 0, height: window.innerHeight } : container.getBoundingClientRect();
    // Same reading line the engine uses, so the active question matches what was just navigated to.
    // A short question jumped to with "top"/"center" may sit off the reading line; it is still current.
    if (this.navigatedKey && this.questions.some((q) => q.key === this.navigatedKey)) {
      const r = this.adapter.getMessageElement(this.navigatedKey)?.getBoundingClientRect();
      if (r && r.bottom > rect.top && r.top < rect.top + rect.height) return this.navigatedKey;
    }
    const line =
      rect.top +
      this.adapter.getTopInset() +
      readingLineOffset(rect.height, this.adapter.getTopInset(), this.adapter.getBottomInset());
    let lo = 0;
    let hi = this.questions.length - 1;
    let found: string | null = this.questions[0]?.key ?? null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const q = this.questions[mid]!;
      const el = this.adapter.getMessageElement(q.key);
      if (!el) return found;
      if (el.getBoundingClientRect().top <= line) {
        found = q.key;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return found;
  }

  private trackScroll() {
    const container = this.adapter.getScrollContainer();
    if (!container) return;
    const target: EventTarget = container === document.scrollingElement ? window : container;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const key = this.currentQuestionKey();
        this.nav.update({ activeKey: key });
        if (key !== this.readingKey) {
          this.readingKey = key;
          this.scheduleReport("change");
        }
      });
    };
    target.addEventListener("scroll", onScroll, { passive: true });
    this.stopScrollTracking = () => {
      target.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }

  // ---- reporting to the service worker ----------------------------------------

  private scheduleReport(reason: ContentReason) {
    if (reason !== "change") this.reportReason = reason;
    if (this.reportTimer) return;
    const wait = Math.max(0, REPORT_MIN_INTERVAL_MS - (performance.now() - this.lastReportAt));
    this.reportTimer = window.setTimeout(() => {
      this.reportTimer = 0;
      const reason = this.reportReason;
      this.reportReason = "change";
      const status = this.status();
      const json = JSON.stringify([status, this.readingKey]);
      if (reason === "change" && json === this.lastReportJson) return;
      this.lastReportJson = json;
      this.lastReportAt = performance.now();
      chrome.runtime.sendMessage({ kind: "content-report", reason, status, readingKey: this.readingKey }).catch(() => undefined);
    }, wait);
  }

  private scheduleHistory() {
    if (!this.settings.keepReadingHistory || !this.conversationKey || this.historyTimer) return;
    const wait = Math.max(0, HISTORY_MIN_INTERVAL_MS - (Date.now() - this.lastHistoryAt));
    this.historyTimer = window.setTimeout(() => {
      this.historyTimer = 0;
      const key = this.conversationKey;
      if (!key || !this.settings.keepReadingHistory) return;
      const record = {
        platform: this.adapter.id,
        conversationKey: key,
        conversationPath: location.pathname.slice(0, 500),
        title: this.title?.slice(0, 200) || undefined,
        messageCount: this.adapter.getMessages().length,
        questionCount: this.questions.length,
        adapterStatus: this.adapter.health().status,
      };
      const json = JSON.stringify(record);
      if (json === this.lastHistoryJson) return;
      this.lastHistoryJson = json;
      this.lastHistoryAt = Date.now();
      void upsertConversation(record).catch(() => undefined);
    }, wait);
  }

  // ---- actions -------------------------------------------------------------

  private setMode(mode: ReadingMode) {
    if (!this.engine) return;
    this.engine.setMode(mode);
    this.mode = this.engine.getMode();
    this.followPaused = this.engine.isFollowPaused();
    this.nav.update({ mode: this.mode, followPaused: this.followPaused });
    this.scheduleReport("change");
  }

  private jumpToLatest(): boolean {
    this.navigatedKey = null;
    const done = this.engine?.jumpToLatest() ?? false;
    this.followPaused = this.engine?.isFollowPaused() ?? false;
    this.nav.update({ followPaused: this.followPaused });
    this.scheduleReport("change");
    return done;
  }

  private jumpTo(key: string): boolean {
    if (!this.engine) return false;
    // Navigating is a deliberate move: drop out of Follow so we don't get pulled back down.
    if (this.mode === "follow") this.setMode("manual");
    if (!this.engine.scrollToMessage(key, this.settings.positionPreference)) return false;
    this.navigatedKey = key;
    highlight(this.adapter.getMessageElement(key));
    // If locked, the new destination becomes the reading anchor.
    if (this.mode === "lock") this.engine.setMode("lock");
    return true;
  }

  private step(delta: 1 | -1) {
    if (this.questions.length === 0) return;
    const current = this.currentQuestionKey();
    const idx = current ? this.questions.findIndex((q) => q.key === current) : -1;
    const next = this.questions[Math.max(0, Math.min(this.questions.length - 1, idx + delta))];
    if (next) this.jumpTo(next.key);
  }

  // ---- bookmarks -----------------------------------------------------------

  private bookmarksHere(): Bookmark[] {
    return this.conversationKey === null
      ? []
      : this.bookmarks.filter((b) => b.platform === this.adapter.id && b.conversationKey === this.conversationKey);
  }

  private bookmarkedKeys(): Set<string> {
    return new Set(this.bookmarksHere().filter((b) => b.kind === "question").map((b) => b.messageKey));
  }

  private syncBookmarkMarks() {
    this.nav.update({ bookmarkedKeys: this.bookmarkedKeys() });
  }

  private baseBookmark(messageKey: string) {
    return {
      platform: this.adapter.id,
      conversationKey: this.conversationKey!,
      messageKey,
      conversationPath: location.pathname.slice(0, 500),
      conversationTitle: this.title?.slice(0, 200) || undefined,
    };
  }

  private messageExcerpt(key: string): string {
    const el = this.adapter.getMessageElement(key);
    return excerpt(el?.textContent ?? this.questions.find((q) => q.key === key)?.label);
  }

  private async toggleQuestionBookmark(key: string) {
    if (this.conversationKey === null) return;
    const existing = this.bookmarksHere().find((b) => b.kind === "question" && b.messageKey === key);
    if (existing) {
      await deleteBookmark(existing.id);
      this.flashNotice("Bookmark removed");
      return;
    }
    const message = this.questions.find((q) => q.key === key);
    const saved = await addBookmark({
      ...this.baseBookmark(key),
      kind: "question",
      label: this.messageExcerpt(key),
      anchor: { viewportOffset: 0, messageOrdinal: message?.ordinal },
    });
    this.flashNotice(saved ? "Bookmark saved" : "Bookmark limit reached");
  }

  /** Bookmark the reading position: the message (and block) at the reading line. */
  private async bookmarkCurrent(): Promise<Bookmark | null> {
    if (!this.engine || this.conversationKey === null) return null;
    const anchor = this.engine.captureAnchor();
    const key = anchor?.messageKey ?? this.currentQuestionKey();
    if (!key) return null;
    const message = this.adapter.getMessages().find((m) => m.key === key);
    const bookmark = await addBookmark({
      ...this.baseBookmark(key),
      kind: anchor ? "anchor" : message?.role === "assistant" ? "answer" : "question",
      label: this.messageExcerpt(key),
      anchor: {
        blockIndex: anchor?.blockIndex,
        textFingerprint: anchor?.textFingerprint,
        viewportOffset: anchor?.viewportOffset ?? 0,
        messageOrdinal: anchor?.messageOrdinal ?? message?.ordinal,
      },
    });
    this.flashNotice(bookmark ? "Bookmark saved" : "Bookmark limit reached");
    return bookmark;
  }

  /** Jump to a bookmark in the current conversation, falling back by message ordinal. */
  private performBookmarkJump(b: Bookmark): JumpOutcome {
    if (this.adapter.getMessageElement(b.messageKey) && this.jumpTo(b.messageKey)) return "exact";
    this.flashNotice(CHANGED_DESTINATION);
    const ordinal = b.anchor?.messageOrdinal;
    if (ordinal !== undefined) {
      const messages = this.adapter.getMessages();
      const near = messages.find((m) => m.ordinal === ordinal) ?? messages[ordinal];
      if (near && this.jumpTo(near.key)) return "fallback";
    }
    return "missing";
  }

  private async loadPendingJump() {
    const jump = await getPendingJump();
    if (!jump || jump.platform !== this.adapter.id || jump.conversationKey !== this.conversationKey) return;
    this.pending = { jump, since: Date.now() };
    void this.tryPendingJump();
    window.setTimeout(() => void this.tryPendingJump(), PENDING_JUMP_GIVE_UP_MS + 100);
  }

  /** Runs after attach and on content changes until the destination renders or we give up. */
  private async tryPendingJump() {
    const p = this.pending;
    if (!p || !this.engine) return;
    if (p.jump.conversationKey !== this.conversationKey) return;
    const bookmark = await getBookmark(p.jump.bookmarkId);
    if (!bookmark) {
      this.pending = null;
      await clearPendingJump();
      return;
    }
    const present = this.adapter.getMessageElement(bookmark.messageKey) !== null;
    const gaveUp = Date.now() - p.since > PENDING_JUMP_GIVE_UP_MS;
    if (!present && !gaveUp) return;
    this.pending = null;
    await clearPendingJump();
    this.performBookmarkJump(bookmark);
  }

  // ---- command handling ----------------------------------------------------

  private async handle(cmd: DesktopCommand): Promise<ContentResponse> {
    const ok = (payload: unknown): ContentResponse => ({ ok: true, payload });
    const needEngine = !this.engine ? fail("not-attached", "No conversation is attached on this page") : null;

    switch (cmd.type) {
      case "GET_STATUS":
        return ok(this.status());
      case "TOGGLE_NAVIGATOR":
        this.nav.setVisible(!this.nav.isVisible());
        this.scheduleReport("change");
        return ok(this.status());
      case "SET_READING_MODE":
        if (needEngine) return needEngine;
        this.setMode(cmd.mode);
        return ok(this.status());
      case "TOGGLE_READING_LOCK":
        if (needEngine) return needEngine;
        this.setMode(this.mode === "lock" ? "manual" : "lock");
        return ok(this.status());
      case "JUMP_TO_LATEST":
        if (needEngine) return needEngine;
        this.jumpToLatest();
        return ok(this.status());
      case "PREVIOUS_QUESTION":
      case "NEXT_QUESTION":
        if (needEngine) return needEngine;
        this.step(cmd.type === "NEXT_QUESTION" ? 1 : -1);
        return ok(this.status());
      case "JUMP_TO_MESSAGE":
        if (needEngine) return needEngine;
        return this.jumpTo(cmd.messageKey) ? ok(this.status()) : fail("not-found", "Message not found");
      case "GET_CONVERSATION_INDEX":
        return ok(this.conversationIndex());
      case "BOOKMARK_CURRENT": {
        if (needEngine) return needEngine;
        const b = await this.bookmarkCurrent();
        return b ? ok(b) : fail("not-found", "Nothing to bookmark at the reading position");
      }
      case "JUMP_TO_BOOKMARK": {
        if (needEngine) return needEngine;
        const b = await getBookmark(cmd.bookmarkId);
        if (!b) return fail("not-found", "Bookmark not found");
        if (b.platform !== this.adapter.id || b.conversationKey !== this.conversationKey) {
          return fail("not-found", "Bookmark belongs to another conversation");
        }
        return this.performBookmarkJump(b) === "missing" ? fail("not-found", CHANGED_DESTINATION) : ok(this.status());
      }
      case "FOCUS_COMPOSER": {
        // Focus only. ChatFlow never types into or submits the provider's composer.
        const composer = this.adapter.getComposer();
        if (!composer) return fail("unsupported", "The message box could not be identified safely");
        composer.focus();
        const active = composer.ownerDocument.activeElement;
        return ok({ focused: active === composer || composer.contains(active) });
      }
      case "LIST_BOOKMARKS":
      case "UPDATE_BOOKMARK":
      case "DELETE_BOOKMARK":
        return fail("unsupported", "Handled by the extension service worker");
    }
  }

  private conversationIndex(): ConversationIndex | null {
    if (!this.engine || this.conversationKey === null) return null;
    return {
      platform: this.adapter.id,
      conversationKey: this.conversationKey.slice(0, 200),
      title: this.title ? this.title.slice(0, 200) : null,
      questions: this.questions.slice(0, 5000).map((q) => ({
        key: q.key.slice(0, 200),
        ordinal: q.ordinal,
        label: (q.label ?? "").slice(0, 160),
      })),
      activeKey: this.currentQuestionKey(),
    };
  }

  private status(): ActiveTabStatus {
    const health = this.adapter.health();
    return {
      platform: this.adapter.id,
      adapterStatus: health.status,
      adapterVersion: this.adapter.version.slice(0, 32),
      attached: this.engine !== null,
      mode: this.mode,
      followPaused: this.followPaused,
      questionCount: this.questions.length,
      conversationKey: this.conversationKey?.slice(0, 200) ?? null,
      conversationTitle: this.title?.slice(0, 200) ?? null,
      navigatorVisible: this.nav.isVisible(),
      issues: health.issues.slice(0, 20).map((i) => i.slice(0, 200)),
    };
  }

  /** Alt/Option+Shift+Up/Down for previous/next question. Ignored while typing anywhere. */
  private onKeyDown = (e: KeyboardEvent) => {
    if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    if (isEditable(e.target)) return;
    if (!this.engine) return;
    e.preventDefault();
    e.stopPropagation();
    this.step(e.key === "ArrowUp" ? -1 : 1);
  };
}

function isEditable(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
}

/** Brief outline on the destination; restores the element's original inline styles. */
function highlight(el: HTMLElement | null) {
  if (!el) return;
  const prev = { outline: el.style.outline, outlineOffset: el.style.outlineOffset, borderRadius: el.style.borderRadius };
  el.style.outline = "2px solid #5b8cff";
  el.style.outlineOffset = "4px";
  el.style.borderRadius ||= "8px";
  window.setTimeout(() => Object.assign(el.style, prev), HIGHLIGHT_MS);
}

const adapter = selectAdapter(location.href);
if (adapter) void new ChatFlowContent(adapter).start();
