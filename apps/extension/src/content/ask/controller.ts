// Ask in place: ask about any passage without losing your place.
//
//   point   select text in an answer (toolbar), Alt+Shift+A or the strip button (reading paragraph)
//   ask     ChatFlow drafts "> quote" into the site's chat box and focuses it. The user sends.
//   hold    the reader's place is pinned and Reading Lock keeps it still while the answer arrives
//   return  "Read ↓" goes to the follow-up; "Back to your place" (Alt+Shift+Backspace) comes back
//   links   follow-ups are linked to their passage: page markers and a nested question list
//
// Focusing the chat box while scrolled up (the site's own quote button, or just typing) also holds
// the place, so the return path works however the question was started.
import {
  captureAnchor,
  fingerprintElement,
  getViewportRect,
  isDocumentScroller,
  matchesFingerprint,
  readingLineOffset,
  type CapturedAnchor,
  type ScrollEngineApi,
} from "@chatflow/core";
import type { PlatformAdapter } from "@chatflow/adapter-contracts";
import type {
  DetectedMessage,
  ReadingAnchor,
  ReadingMode,
  UserSettings,
} from "@chatflow/shared-types";
import { formatQuoteDraft, insertDraft } from "./draft";
import { FollowUpTracker, type FollowUpLink, type Passage, type Pin } from "./follow-ups";
import { AskOverlay, type Box, type MarkerView, type StripView } from "./overlay";

export interface AskHost {
  readonly adapter: PlatformAdapter;
  engine(): ScrollEngineApi | null;
  conversationKey(): string | null;
  settings(): UserSettings;
  mode(): ReadingMode;
  setMode(mode: ReadingMode): void;
  /** Remembered questions, in order (includes ones the provider unmounted). */
  questions(): readonly DetectedMessage[];
  currentQuestionKey(): string | null;
  /** Re-read the page (questions, memory). */
  refresh(): void;
  /** The message is on the page with its content (not unmounted, not a placeholder). */
  isLoaded(messageKey: string): boolean;
  /** Scroll toward an unmounted message until it renders. Pause Reading Lock first. */
  reveal(messageKey: string, direction: 1 | -1): Promise<boolean>;
  jumpToQuestion(key: string): Promise<boolean>;
  notice(text: string): void;
  bookmarkPassage(
    messageKey: string,
    anchor: { blockIndex?: number; textFingerprint?: string },
    label: string,
  ): Promise<void>;
  loadLinks(): Promise<FollowUpLink[]>;
  saveLinks(links: readonly FollowUpLink[]): void;
  linksChanged(): void;
  /** The in-page navigator panel, to keep the strip clear of it. */
  navigatorRect(): DOMRect | null;
}

/** A selection is used for "Ask" or held as the passage for this long. */
const SELECTION_FRESH_MS = 2 * 60_000;
/** A selection made this recently is the passage when the chat box is focused (the site's own quote button). */
const SELECTION_FOR_FOCUS_MS = 30_000;
const SEND_POLL_MS = 400;
/** The chat box emptying this soon after Enter or a click on its buttons is a send, not a deletion. */
const SEND_INTENT_MS = 1500;
const STRIP_MIN_INTERVAL_MS = 100;
const FLASH_MS = 1600;

interface Selected {
  passage: Passage;
  quote: string;
  at: number;
}

export class AskInPlace {
  private tracker = new FollowUpTracker();
  private overlay: AskOverlay;
  private frame = 0;
  private lastStripAt = 0;
  private stripTrailing = 0;
  private stripCache: StripView | null = null;
  private selected: Selected | null = null;
  private inserting = false;
  private sendTimer = 0;
  private composerHadText = false;
  private sendIntentAt = -Infinity;
  private attachedKey: string | null = null;
  private listeners: AbortController | null = null;

  constructor(private readonly host: AskHost) {
    this.overlay = new AskOverlay({
      onAsk: (starter) => void this.askAboutSelection(starter),
      onBookmarkSelection: () => void this.bookmarkSelection(),
      onStripAsk: () => void this.askAtReadingLine(),
      onRead: () => void this.read(),
      onStopHolding: () => this.stopHolding(),
      onBack: () => void this.back(),
      onDismissBack: () => this.dismissBack(),
      onMarker: (id, kind) => void this.openMarker(id, kind),
    });
  }

  start() {
    this.overlay.mount();
    this.overlay.setTheme(this.host.settings().theme);
    const ac = new AbortController();
    this.listeners = ac;
    const opts = { capture: true, signal: ac.signal, passive: true } as const;
    document.addEventListener("pointerdown", (e) => this.onPointerDown(e), opts);
    document.addEventListener("mouseup", (e) => this.onPointerUp(e), opts);
    document.addEventListener("keyup", (e) => this.onKeyUp(e), opts);
    document.addEventListener("selectionchange", () => this.onSelectionChange(), {
      signal: ac.signal,
    });
    document.addEventListener("focusin", (e) => this.maybeHoldFromComposer(e.target), opts);
    // The box may already have focus (no focusin) when the reader scrolls up and starts typing.
    document.addEventListener("input", (e) => this.maybeHoldFromComposer(e.target), opts);
    document.addEventListener("keydown", (e) => this.onComposerKey(e), opts);
    document.addEventListener("click", (e) => this.onComposerClick(e), opts);
    document.addEventListener("focusout", () => this.onFocusOut(), opts);
    // Scroll events don't bubble; a capturing listener still sees every scroller's.
    window.addEventListener("scroll", () => this.onScroll(), opts);
    window.addEventListener("resize", () => this.schedule(), { signal: ac.signal, passive: true });
  }

  destroy() {
    this.listeners?.abort();
    this.listeners = null;
    window.clearInterval(this.sendTimer);
    window.clearTimeout(this.stripTrailing);
    cancelAnimationFrame(this.frame);
    this.overlay.destroy();
  }

  onSettings(prev: UserSettings, next: UserSettings) {
    if (next.theme !== prev.theme) this.overlay.setTheme(next.theme);
    if (!next.askToolbar) this.overlay.hideToolbar();
    this.stripCache = null;
    this.schedule();
  }

  /** A conversation was attached (or re-attached after SPA navigation). */
  attach(conversationKey: string) {
    if (conversationKey === this.attachedKey) return;
    this.attachedKey = conversationKey;
    this.tracker.reset();
    this.selected = null;
    this.stripCache = null;
    window.clearInterval(this.sendTimer);
    void this.host.loadLinks().then((links) => {
      if (this.attachedKey !== conversationKey) return;
      this.tracker.setLinks(links);
      this.host.linksChanged();
      this.schedule();
    });
    this.schedule();
  }

  detach() {
    this.attachedKey = null;
    this.tracker.reset();
    this.selected = null;
    window.clearInterval(this.sendTimer);
    this.overlay.hideToolbar();
    this.render();
  }

  /** Called after every content refresh (questions re-read). */
  onContentChanged() {
    if (!this.host.engine()) return;
    const keys = this.host.questions().map((q) => q.key);
    const renamed = this.tracker.rekey(keys);
    const created = this.tracker.onQuestions(keys);
    if (renamed || created.length > 0) {
      this.host.saveLinks(this.tracker.getLinks());
      this.host.linksChanged();
    }
    this.tracker.onStreaming(this.host.adapter.getStreamingState());
    this.expire();
    this.stripCache = null;
    this.schedule();
  }

  /** Reading Lock adopts a new anchor after a manual scroll; let the pin follow, or notice the reader left. */
  onUserScrollEnded() {
    const top = this.tracker.top();
    if (!top || top.state === "reading") return;
    window.setTimeout(() => {
      const reading = this.host.currentQuestionKey();
      if (top.state !== "drafting" && reading && !top.known.has(reading)) {
        this.tracker.markReading(); // scrolled down to the follow-up themselves
      } else {
        const anchor = this.host.engine()?.getAnchor();
        if (anchor && this.host.mode() === "lock") this.tracker.updateAnchor(anchor);
      }
      this.schedule();
    }, 0);
  }

  /** Follow-up key → where it came from, for the navigator. */
  followUpInfo(): Map<string, { source: number | null; paragraph: number | null }> {
    const order = new Map(this.host.questions().map((q, i) => [q.key, i + 1]));
    const info = new Map<string, { source: number | null; paragraph: number | null }>();
    for (const l of this.tracker.getLinks()) {
      info.set(l.followUpKey, {
        source: l.sourceQuestionKey ? (order.get(l.sourceQuestionKey) ?? null) : null,
        paragraph: l.blockIndex !== undefined ? l.blockIndex + 1 : null,
      });
    }
    return info;
  }

  /** Page shortcuts. Returns true when handled. */
  handleKey(e: KeyboardEvent): boolean {
    if (e.key === "Escape" && this.overlay.toolbarVisible()) {
      this.overlay.hideToolbar();
      return true;
    }
    if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || isEditable(e.target)) return false;
    if (!this.host.engine()) return false;
    if (e.code === "KeyA") {
      void this.askAtReadingLine();
      return true;
    }
    if (e.code === "Backspace" && this.tracker.top()) {
      void this.back();
      return true;
    }
    return false;
  }

  // ---- pointing ------------------------------------------------------------

  private onPointerDown(e: Event) {
    if (!this.overlay.owns(e)) this.overlay.hideToolbar();
  }

  private onPointerUp(e: Event) {
    if (this.overlay.owns(e)) return;
    window.setTimeout(() => this.checkSelection(), 0);
  }

  private onKeyUp(e: KeyboardEvent) {
    if (e.shiftKey || e.key === "Shift") window.setTimeout(() => this.checkSelection(), 0);
  }

  private onSelectionChange() {
    const s = document.getSelection();
    if (!s || s.isCollapsed) this.overlay.hideToolbar();
  }

  private checkSelection() {
    const s = document.getSelection();
    if (!this.host.engine() || !s || s.isCollapsed || s.rangeCount === 0) return;
    const quote = s.toString();
    if (quote.trim().length < 2) return;
    const range = s.getRangeAt(0);
    const passage = this.passageAt(range.startContainer);
    if (!passage) {
      this.overlay.hideToolbar();
      return;
    }
    this.selected = { passage, quote, at: Date.now() };
    const box = this.box();
    if (!this.host.settings().askToolbar || !box) return;
    const r = range.getBoundingClientRect();
    this.overlay.showToolbar(r, box);
  }

  /** The assistant passage containing a node, or null outside answers. */
  private passageAt(node: Node): Passage | null {
    const target = node instanceof Element ? node : node.parentElement;
    if (!target) return null;
    const { adapter } = this.host;
    const messages = adapter.getMessages();
    for (const m of messages) {
      if (m.role !== "assistant") continue;
      const el = adapter.getMessageElement(m.key);
      if (!el?.contains(target)) continue;
      const blocks = adapter.getReadingBlocks(el);
      const index = blocks.findIndex((b) => b.contains(target));
      const block = blocks[index];
      return {
        answerKey: m.key,
        blockIndex: index >= 0 ? index : undefined,
        fingerprint: block ? fingerprintElement(block) : undefined,
        sourceQuestionKey: this.questionBefore(messages, m.key),
      };
    }
    return null;
  }

  private questionBefore(messages: readonly DetectedMessage[], key: string): string | null {
    const at = messages.findIndex((m) => m.key === key);
    for (let i = at - 1; i >= 0; i--) if (messages[i]!.role === "user") return messages[i]!.key;
    return this.host.currentQuestionKey();
  }

  private readingCapture(): CapturedAnchor | null {
    const { adapter } = this.host;
    const container = adapter.getScrollContainer();
    const key = this.host.conversationKey();
    if (!container || !key) return null;
    const v = getViewportRect(container);
    return captureAnchor({
      adapter,
      container,
      conversationKey: key,
      readingLineOffset: readingLineOffset(
        v.height,
        adapter.getTopInset(),
        adapter.getBottomInset(),
      ),
    });
  }

  private readingPassage(): { passage: Passage; quote: string } | null {
    const cap = this.readingCapture();
    if (!cap) return null;
    const messages = this.host.adapter.getMessages();
    return {
      passage: {
        answerKey: cap.anchor.messageKey,
        blockIndex: cap.anchor.blockIndex,
        fingerprint: cap.anchor.textFingerprint,
        sourceQuestionKey:
          messages.find((m) => m.key === cap.anchor.messageKey)?.role === "user"
            ? cap.anchor.messageKey
            : this.questionBefore(messages, cap.anchor.messageKey),
      },
      quote: cap.element.innerText || cap.element.textContent || "",
    };
  }

  // ---- asking ----------------------------------------------------------------

  private async askAboutSelection(starter: string) {
    const s = this.selected;
    this.overlay.hideToolbar();
    if (!s || Date.now() - s.at > SELECTION_FRESH_MS) return;
    this.selected = null;
    await this.ask(s.passage, s.quote, starter);
  }

  private async askAtReadingLine() {
    const here = this.readingPassage();
    if (!here || !here.quote.trim()) {
      this.host.notice("Nothing to quote at your reading position.");
      return;
    }
    await this.ask(here.passage, here.quote, "");
  }

  private async ask(passage: Passage, quote: string, starter: string) {
    if (!this.host.engine()) return;
    if (this.host.settings().holdPlaceWhenAsking) this.hold(passage, true);
    const draft = formatQuoteDraft(quote, starter);
    const composer = this.host.adapter.getComposer();
    this.inserting = true;
    let ok: boolean;
    try {
      ok = composer ? await insertDraft(composer, draft) : false;
    } catch {
      ok = false;
    } finally {
      this.inserting = false;
    }
    if (ok) {
      this.composerHadText = true;
    } else {
      try {
        await navigator.clipboard.writeText(draft);
        this.host.notice("Couldn't place the quote in the chat box. It's copied: paste it there.");
      } catch {
        this.host.notice(
          "Couldn't place the quote in the chat box. Copy the text and paste it there.",
        );
      }
    }
    this.schedule();
  }

  private async bookmarkSelection() {
    const s = this.selected;
    this.overlay.hideToolbar();
    if (!s) return;
    await this.host.bookmarkPassage(
      s.passage.answerKey,
      { blockIndex: s.passage.blockIndex, textFingerprint: s.passage.fingerprint },
      s.quote,
    );
  }

  // ---- holding -----------------------------------------------------------------

  /** Pin the reader's place and keep it still (Reading Lock) until they come back. */
  private hold(passage: Passage, explicit: boolean): Pin | null {
    const engine = this.host.engine();
    if (!engine) return null;
    const previous = this.host.mode();
    this.host.setMode("lock"); // captures a fresh anchor at the reading line
    const anchor = engine.getAnchor() ?? engine.captureAnchor();
    if (!anchor) {
      this.release(previous);
      return null;
    }
    const pin = this.tracker.pin(
      anchor,
      passage,
      previous,
      this.host.questions().map((q) => q.key),
      explicit,
      this.host.adapter.getStreamingState() === "streaming",
    );
    this.composerHadText = composerHasText(this.host.adapter.getComposer());
    this.watchSend();
    this.schedule();
    return pin;
  }

  /** Starting a question in the chat box while scrolled up holds the place (however it was started). */
  private maybeHoldFromComposer(target: EventTarget | null) {
    if (this.inserting || !this.host.settings().holdPlaceWhenAsking || !this.host.engine()) return;
    const composer = this.host.adapter.getComposer();
    if (!composer || !(target instanceof Node) || !composer.contains(target)) return;
    if (this.tracker.top()?.state === "drafting" || this.nearBottom()) return;
    const recent =
      this.selected && Date.now() - this.selected.at < SELECTION_FOR_FOCUS_MS
        ? this.selected.passage
        : null;
    const passage = recent ?? this.readingPassage()?.passage;
    if (!passage) return;
    this.selected = null;
    this.hold(passage, false);
  }

  private composerArea(): HTMLElement | null {
    const c = this.host.adapter.getComposer();
    return c
      ? (c.closest<HTMLElement>("form, fieldset") ??
          c.parentElement?.parentElement?.parentElement ??
          c)
      : null;
  }

  private onComposerKey(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    const composer = this.host.adapter.getComposer();
    if (composer && e.target instanceof Node && composer.contains(e.target))
      this.sendIntentAt = Date.now();
  }

  private onComposerClick(e: Event) {
    const area = this.composerArea();
    const button = e.target instanceof Element ? e.target.closest("button, [role=button]") : null;
    if (area && button && area.contains(button)) this.sendIntentAt = Date.now();
  }

  private justSent(): boolean {
    return Date.now() - this.sendIntentAt < SEND_INTENT_MS;
  }

  private onFocusOut() {
    window.setTimeout(() => {
      const top = this.tracker.top();
      if (top?.state !== "drafting" || top.explicit || this.justSent()) return;
      const composer = this.host.adapter.getComposer();
      const active = document.activeElement;
      if (composer && active && composer.contains(active)) return;
      if (!composerHasText(composer)) this.stopHolding(); // focused the box by accident: let go
    }, 200);
  }

  /** Notice the user sending: the chat box held text, they pressed Enter or Send, and it emptied. */
  private watchSend() {
    window.clearInterval(this.sendTimer);
    this.sendTimer = window.setInterval(() => {
      const top = this.tracker.top();
      if (top?.state !== "drafting") {
        window.clearInterval(this.sendTimer);
        return;
      }
      this.expire();
      const has = composerHasText(this.host.adapter.getComposer());
      if (has) this.composerHadText = true;
      else if (this.composerHadText) {
        this.composerHadText = false;
        // Emptied without Enter/Send: deleted, not sent. A new question or streaming still counts.
        if (this.justSent() && this.tracker.markSent()) this.schedule();
      }
    }, SEND_POLL_MS);
  }

  private expire() {
    const removed = this.tracker.expire();
    const oldest = removed[removed.length - 1];
    if (oldest) this.release(oldest.previousMode);
    if (removed.length) this.schedule();
  }

  private stopHolding() {
    const pin = this.tracker.pop();
    if (pin) this.release(pin.previousMode);
    this.schedule();
  }

  /** Stop holding: back to the mode from before, staying where the reader is now. */
  private release(mode: ReadingMode) {
    const engine = this.host.engine();
    if (mode === "follow" && engine && this.host.mode() !== "follow") {
      // setMode("follow") would jump to the latest message; resume Follow paused, here.
      const here = engine.captureAnchor();
      if (here && engine.restoreAnchor(here, "follow")) return;
    }
    if (this.host.mode() !== mode || mode === "lock") this.host.setMode(mode);
  }

  private dismissBack() {
    this.stopHolding();
  }

  // ---- reading and returning -------------------------------------------------------

  private async read() {
    const top = this.tracker.top();
    if (!top) return;
    this.tracker.markReading();
    this.schedule();
    if (top.followUpKey && (await this.host.jumpToQuestion(top.followUpKey))) return;
    // Not seen yet (virtualized pages render the bottom only near it): go to the end, then find it.
    this.host.engine()?.jumpToLatest();
    await new Promise((r) => window.setTimeout(r, 250));
    this.host.refresh();
    if (top.followUpKey) await this.host.jumpToQuestion(top.followUpKey);
  }

  private async back() {
    const top = this.tracker.top();
    const engine = this.host.engine();
    if (!top || !engine) return;
    const anchor = top.anchor;
    let present = this.host.isLoaded(anchor.messageKey);
    if (!present) {
      if (this.host.mode() !== "manual") this.host.setMode("manual"); // our scrolling is not drift
      present = await this.host.reveal(
        anchor.messageKey,
        this.directionTo(top.passage.sourceQuestionKey),
      );
    }
    const ok = present && engine.restoreAnchor(anchor, top.previousMode);
    this.tracker.pop();
    if (!ok) this.release(top.previousMode);
    if (!ok) this.host.notice("Couldn't find your place. It may have been edited or removed.");
    else flash(this.blockFor(anchor.messageKey, anchor.blockIndex, anchor.textFingerprint));
    this.schedule();
  }

  /** Scroll direction toward a question the page may have unmounted. */
  private directionTo(questionKey: string | null): 1 | -1 {
    const qs = this.host.questions();
    const target = questionKey ? qs.findIndex((q) => q.key === questionKey) : -1;
    const current = this.host.currentQuestionKey();
    const here = current ? qs.findIndex((q) => q.key === current) : -1;
    return target >= 0 && here >= 0 && target > here ? 1 : -1;
  }

  private async goToPassage(link: {
    answerKey: string;
    blockIndex?: number;
    fingerprint?: string;
    sourceQuestionKey: string | null;
  }) {
    const engine = this.host.engine();
    const key = this.host.conversationKey();
    if (!engine || !key) return;
    const mode = this.host.mode();
    if (!this.host.isLoaded(link.answerKey)) {
      if (this.host.mode() !== "manual") this.host.setMode("manual");
      await this.host.reveal(link.answerKey, this.directionTo(link.sourceQuestionKey));
    }
    const anchor: ReadingAnchor = {
      platform: this.host.adapter.id,
      conversationKey: key,
      messageKey: link.answerKey,
      blockIndex: link.blockIndex,
      textFingerprint: link.fingerprint,
      viewportOffset: Math.max(0, this.host.adapter.getTopInset()) + 96,
      capturedAt: Date.now(),
    };
    const ok = engine.restoreAnchor(anchor, mode);
    if (!ok && this.host.mode() !== mode) this.release(mode);
    if (ok) flash(this.blockFor(link.answerKey, link.blockIndex, link.fingerprint));
    else this.host.notice("That passage is no longer on the page.");
  }

  private async openMarker(id: string, kind: MarkerView["kind"]) {
    if (kind === "followup") {
      const link = this.tracker.linkFor(id.slice(2));
      if (link) await this.goToPassage(link);
      return;
    }
    const group = this.tracker.passages().find((g) => passageId(g.answerKey, g.blockIndex) === id);
    const latest = group?.links[group.links.length - 1];
    if (latest) await this.host.jumpToQuestion(latest.followUpKey);
  }

  // ---- drawing -----------------------------------------------------------------------

  private onScroll() {
    this.overlay.hideToolbar();
    this.schedule();
  }

  private schedule() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  private render() {
    const attached = this.host.engine() !== null && this.attachedKey !== null;
    const box = attached ? this.box() : null;
    const top = attached ? this.tracker.top() : null;
    this.overlay.setPill(top?.state ?? null, box);
    this.overlay.setBack(top?.state === "reading", box);
    if (!box) {
      this.overlay.setStrip(null, null);
      this.overlay.setMarkers([]);
      return;
    }
    const now = performance.now();
    if (!this.stripCache || now - this.lastStripAt > STRIP_MIN_INTERVAL_MS) {
      this.lastStripAt = now;
      this.stripCache = this.stripView(box, top);
    } else if (!this.stripTrailing) {
      // Throttled: make sure the strip catches up once scrolling stops.
      this.stripTrailing = window.setTimeout(() => {
        this.stripTrailing = 0;
        this.stripCache = null;
        this.schedule();
      }, STRIP_MIN_INTERVAL_MS);
    }
    const nav = this.host.navigatorRect();
    this.overlay.setStrip(
      this.stripCache,
      this.stripCache ? box : null,
      nav && nav.top < box.top + 60 ? nav.left - 12 : undefined,
    );
    this.overlay.setMarkers(this.markers(box));
  }

  private stripView(box: Box, top: Pin | null): StripView | null {
    if (!this.host.settings().showContextStrip) return null;
    const { adapter } = this.host;
    const key = this.host.currentQuestionKey();
    if (!key) return null;
    const qEl = adapter.getMessageElement(key);
    if (qEl && qEl.getBoundingClientRect().bottom > box.top + 4) return null; // the question is on screen
    const qs = this.host.questions();
    const n = qs.findIndex((q) => q.key === key);
    if (n < 0) return null;
    let where = "";
    const cap = this.readingCapture();
    if (cap && cap.anchor.blockIndex !== undefined) {
      const role = adapter.getMessages().find((m) => m.key === cap.anchor.messageKey)?.role;
      if (role === "assistant") {
        where = `paragraph ${cap.anchor.blockIndex + 1} of ${adapter.getReadingBlocks(cap.messageElement).length}`;
      }
    }
    return {
      number: `Q${n + 1}`,
      label: displayLabel(qs[n]!.label ?? ""),
      where,
      holding: !!top && top.state !== "reading",
      showAsk: !top || top.state === "reading",
    };
  }

  private markers(box: Box): MarkerView[] {
    const { adapter } = this.host;
    const out: MarkerView[] = [];
    const visible = (r: DOMRect) => r.bottom > box.top && r.top < box.bottom && r.height > 0;
    for (const g of this.tracker.passages()) {
      const block = this.blockFor(g.answerKey, g.blockIndex, g.fingerprint);
      if (!block) continue;
      const r = block.getBoundingClientRect();
      if (!visible(r)) continue;
      const n = g.links.length;
      out.push({
        id: passageId(g.answerKey, g.blockIndex),
        kind: "passage",
        x: Math.max(box.left + 26, r.left - 8),
        y: Math.max(box.top + 2, r.top + 1),
        text: String(n),
        title: `${n} follow-up${n === 1 ? "" : "s"} asked about this. Click to read ${n === 1 ? "it" : "the latest"}.`,
      });
    }
    const order = new Map(this.host.questions().map((q, i) => [q.key, i + 1]));
    const nav = this.host.navigatorRect();
    for (const l of this.tracker.getLinks()) {
      const q = adapter.getMessageElement(l.followUpKey);
      if (!q) continue;
      const r = q.getBoundingClientRect();
      if (!visible(r)) continue;
      const src = l.sourceQuestionKey ? order.get(l.sourceQuestionKey) : undefined;
      const where = [
        src ? `Q${src}` : "the answer",
        l.blockIndex !== undefined ? `¶${l.blockIndex + 1}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const y = Math.max(box.top + 26, r.top - 4);
      let x = Math.min(box.right - 8, r.right);
      // Right-aligned to the question, but never under the navigator panel.
      if (nav && y >= nav.top - 4 && y - 24 <= nav.bottom && x > nav.left - 8) x = nav.left - 8;
      out.push({
        id: `f:${l.followUpKey}`,
        kind: "followup",
        x,
        y,
        text: `↖ from ${where}`,
        title: "Go to the passage this follow-up is about",
      });
    }
    return out;
  }

  private blockFor(
    messageKey: string,
    blockIndex?: number,
    fingerprint?: string,
  ): HTMLElement | null {
    const el = this.host.adapter.getMessageElement(messageKey);
    if (!el) return null;
    if (blockIndex === undefined) return el;
    const blocks = this.host.adapter.getReadingBlocks(el);
    const at = blocks[blockIndex];
    if (at && (!fingerprint || matchesFingerprint(at, fingerprint))) return at;
    if (fingerprint) return blocks.find((b) => matchesFingerprint(b, fingerprint)) ?? null;
    return null;
  }

  private box(): Box | null {
    const { adapter } = this.host;
    const c = adapter.getScrollContainer();
    if (!c) return null;
    const v = getViewportRect(c);
    const doc = isDocumentScroller(c);
    const r = doc ? { left: 0, right: window.innerWidth } : c.getBoundingClientRect();
    return {
      left: r.left,
      right: r.right,
      top: v.top + Math.max(0, adapter.getTopInset()),
      bottom: v.bottom - Math.max(0, adapter.getBottomInset()),
    };
  }

  private nearBottom(): boolean {
    const c = this.host.adapter.getScrollContainer();
    if (!c) return true;
    const max = c.scrollHeight - c.clientHeight;
    return max - c.scrollTop < Math.max(120, c.clientHeight * 0.25);
  }
}

const passageId = (answerKey: string, blockIndex?: number) => `p:${answerKey}#${blockIndex ?? ""}`;

/** A question label without the "> quote" ChatFlow drafted in front of it. */
export function displayLabel(label: string): string {
  return label.replace(/^>\s*/, "").trim();
}

function composerHasText(el: HTMLElement | null): boolean {
  if (!el) return false;
  const text =
    el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement
      ? el.value
      : (el.innerText ?? el.textContent ?? "");
  return text.trim().length > 0;
}

function isEditable(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return (
    t.isContentEditable ||
    t instanceof HTMLInputElement ||
    t instanceof HTMLTextAreaElement ||
    t instanceof HTMLSelectElement
  );
}

/** Brief coral outline on the place the reader returned to. */
function flash(el: HTMLElement | null) {
  if (!el) return;
  const prev = {
    outline: el.style.outline,
    outlineOffset: el.style.outlineOffset,
    borderRadius: el.style.borderRadius,
  };
  el.style.outline = "2px solid #e8492a";
  el.style.outlineOffset = "4px";
  el.style.borderRadius ||= "6px";
  window.setTimeout(() => Object.assign(el.style, prev), FLASH_MS);
}
