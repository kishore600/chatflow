// Content script for supported AI pages. Owns all page-level state: the adapter,
// the scroll engine, and the in-page navigator. The service worker may be
// suspended at any time; nothing here depends on it staying alive.
import { createScrollEngine, type ScrollEngineApi, type ScrollEngineEvent } from "@chatflow/core";
import type { DetectedMessage, ReadingMode, UserSettings } from "@chatflow/shared-types";
import type { PlatformAdapter } from "@chatflow/adapter-contracts";
import { createChatGptAdapter } from "../adapters/chatgpt";
import { parseContentCommand, type ContentCommand, type ContentStatus } from "../shared/messages";
import { loadSettings, onSettingsChanged } from "../shared/settings";
import { InPageNavigator } from "./navigator";

/** Retry schedule (ms) for detecting a conversation after load or SPA navigation. */
const ATTACH_RETRIES = [0, 300, 1000, 2500, 5000];
const HIGHLIGHT_MS = 1200;

class ChatFlowContent {
  private adapter: PlatformAdapter = createChatGptAdapter(document, window);
  private settings!: UserSettings;
  private engine: ScrollEngineApi | null = null;
  private conversationKey: string | null = null;
  private stopObserving: (() => void) | null = null;
  private stopScrollTracking: (() => void) | null = null;
  private questions: DetectedMessage[] = [];
  private mode: ReadingMode = "manual";
  private notice: string | null = null;
  private retryTimers: number[] = [];
  private lastHref = location.href;
  private nav = new InPageNavigator({
    onSelect: (key) => this.jumpTo(key),
    onModeChange: (mode) => this.setMode(mode),
    onJumpToLatest: () => this.engine?.jumpToLatest(),
  });

  async start() {
    this.settings = await loadSettings();
    this.nav.mount();
    this.nav.setVisible(this.settings.showInPageNavigator);
    onSettingsChanged((s) => {
      const navChanged = s.showInPageNavigator !== this.settings.showInPageNavigator;
      this.settings = s;
      if (navChanged) this.nav.setVisible(s.showInPageNavigator);
    });
    chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
      if (sender.id !== chrome.runtime.id) return false;
      const cmd = parseContentCommand(raw);
      if (!cmd) return false;
      sendResponse(this.handle(cmd));
      return false;
    });
    document.addEventListener("keydown", this.onKeyDown, true);
    this.watchNavigation();
    this.scheduleAttach();
  }

  // ---- lifecycle -----------------------------------------------------------

  /** SPA navigation: ChatGPT changes conversations without a page load. */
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

  private tryAttach() {
    const detection = this.adapter.detectConversation();
    if (detection.status === "unsupported") {
      if (this.conversationKey !== null) this.detach();
      this.notice =
        detection.reason === "not-a-conversation" ? null : "Conversation layout not recognised. Navigation is unavailable.";
      this.questions = [];
      this.nav.update({ questions: [], activeKey: null, notice: this.notice, mode: this.mode });
      return;
    }

    this.notice = detection.status === "degraded" ? "Limited support on this page; some positions may be approximate." : null;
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
    this.mode = this.settings.readingMode === "follow" ? "follow" : "manual";
    this.engine.setMode(this.mode);
    this.stopObserving = this.adapter.observeChanges(() => {
      this.engine?.notifyContentChanged();
      this.refresh();
    });
    this.trackScroll();
    this.refresh();
  }

  private detach() {
    this.stopObserving?.();
    this.stopObserving = null;
    this.stopScrollTracking?.();
    this.stopScrollTracking = null;
    this.engine?.destroy();
    this.engine = null;
    this.conversationKey = null;
  }

  // ---- state ---------------------------------------------------------------

  private refresh() {
    this.questions = this.adapter.getMessages().filter((m) => m.role === "user");
    this.nav.update({ questions: this.questions, mode: this.mode, notice: this.notice, activeKey: this.currentQuestionKey() });
  }

  private onEngineEvent(e: ScrollEngineEvent) {
    switch (e.type) {
      case "mode-changed":
        this.mode = e.mode;
        this.nav.update({ mode: e.mode });
        break;
      case "anchor-lost":
        this.notice = "Lost your reading position. Scroll to where you were and lock again.";
        this.nav.update({ notice: this.notice });
        break;
      case "anchor-fallback":
        this.notice = "Your anchored text changed; holding the nearest message instead.";
        this.nav.update({ notice: this.notice });
        break;
      case "anchor-captured":
        if (this.notice?.startsWith("Lost") || this.notice?.startsWith("Your anchored")) {
          this.notice = null;
          this.nav.update({ notice: null });
        }
        break;
    }
  }

  /** Last user question whose top is at or above the reading line. Binary search: messages are ordered. */
  private currentQuestionKey(): string | null {
    const container = this.adapter.getScrollContainer();
    if (!container || this.questions.length === 0) return null;
    const isDoc = container === document.scrollingElement;
    const viewTop = isDoc ? 0 : container.getBoundingClientRect().top;
    const line = viewTop + this.adapter.getTopInset() + 48;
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
        this.nav.update({ activeKey: this.currentQuestionKey() });
      });
    };
    target.addEventListener("scroll", onScroll, { passive: true });
    this.stopScrollTracking = () => {
      target.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }

  // ---- actions -------------------------------------------------------------

  private setMode(mode: ReadingMode) {
    if (!this.engine) return;
    this.engine.setMode(mode);
    this.mode = this.engine.getMode();
    this.nav.update({ mode: this.mode });
  }

  private jumpTo(key: string) {
    if (!this.engine) return;
    // Navigating is a deliberate move: drop out of Follow so we don't get pulled back down.
    if (this.mode === "follow") this.setMode("manual");
    if (this.engine.scrollToMessage(key, this.settings.positionPreference)) {
      highlight(this.adapter.getMessageElement(key));
      // If locked, the new destination becomes the reading anchor.
      if (this.mode === "lock") this.engine.setMode("lock");
    }
  }

  private step(delta: 1 | -1) {
    if (this.questions.length === 0) return;
    const current = this.currentQuestionKey();
    const idx = current ? this.questions.findIndex((q) => q.key === current) : -1;
    const next = this.questions[Math.max(0, Math.min(this.questions.length - 1, idx + delta))];
    if (next) this.jumpTo(next.key);
  }

  private handle(cmd: ContentCommand): ContentStatus {
    switch (cmd.type) {
      case "SET_READING_MODE":
        this.setMode(cmd.mode);
        break;
      case "TOGGLE_READING_LOCK":
        this.setMode(this.mode === "lock" ? "manual" : "lock");
        break;
      case "JUMP_TO_LATEST":
        this.engine?.jumpToLatest();
        break;
      case "TOGGLE_NAVIGATOR":
        this.nav.setVisible(!this.nav.isVisible());
        break;
      case "PREVIOUS_QUESTION":
        this.step(-1);
        break;
      case "NEXT_QUESTION":
        this.step(1);
        break;
      case "GET_STATUS":
        break;
    }
    return this.status();
  }

  private status(): ContentStatus {
    const health = this.adapter.health();
    return {
      platform: this.adapter.id,
      adapterVersion: this.adapter.version,
      adapterStatus: health.status,
      mode: this.mode,
      attached: this.engine !== null,
      questionCount: this.questions.length,
      navigatorVisible: this.nav.isVisible(),
      issues: health.issues,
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

void new ChatFlowContent().start();
