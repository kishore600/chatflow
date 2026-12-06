import type { DetectedMessage, ReadingAnchor } from "@chatflow/shared-types";
import type { PlatformAdapter } from "@chatflow/adapter-contracts";
import { getViewportRect, type ViewportRect } from "../dom/viewport";
import { fingerprintElement, matchesFingerprint } from "./fingerprint";

/** Px below (viewport top + sticky header inset) where the "reading line" sits. */
export const DEFAULT_READING_LINE_OFFSET = 12;

export interface AnchorContext {
  adapter: PlatformAdapter;
  container: HTMLElement;
  conversationKey: string;
  /** Defaults to Date.now (anchors carry wall-clock capturedAt). */
  now?: () => number;
  readingLineOffset?: number;
  /**
   * If this message is visible (below the top inset), capture inside it, clamping the
   * reading line into its box. Used right after navigation to a short message.
   */
  preferMessageKey?: string;
  scrollContainerKey?: string;
}

export interface CapturedAnchor {
  anchor: ReadingAnchor;
  /** The block (or the message itself when it has no blocks). */
  element: HTMLElement;
  messageElement: HTMLElement;
  /** Chronological ordinal of the message at capture time, used for fallback. */
  messageOrdinal: number;
  /** Message top relative to the viewport top at capture time. */
  messageOffset: number;
}

export type ResolveKind =
  /** Block at blockIndex, validated by fingerprint (or no fingerprint to check). */
  | "block"
  /** blockIndex was stale; block re-found by fingerprint search inside the message. */
  | "fingerprint"
  /** Block could not be re-found (or anchor had none); using the message element. */
  | "message"
  /** Message is gone; nearest surviving message by ordinal. */
  | "fallback";

export interface ResolvedAnchor {
  kind: ResolveKind;
  /** True when the resolved element is the same identifiable block the anchor was captured on. */
  exact: boolean;
  element: HTMLElement;
  messageElement: HTMLElement;
  messageKey: string;
  blockIndex?: number;
  /** For "fallback": whether the surviving message comes after or before the lost one. */
  relation?: "after" | "before";
}

export interface ResolveHints {
  /** Overrides anchor.messageOrdinal (e.g. a fresher in-memory value). */
  messageOrdinal?: number;
}

interface Span {
  top: number;
  bottom: number;
}

function span(el: Element): Span {
  const r = el.getBoundingClientRect();
  return { top: r.top, bottom: r.top + r.height };
}

function distanceToLine(s: Span, line: number): number {
  if (line < s.top) return s.top - line;
  if (line > s.bottom) return line - s.bottom;
  return 0;
}

/**
 * Binary search over items whose elements are laid out in document order (monotonic
 * tops). Only O(log n) elements are resolved and measured. Items whose element cannot
 * be resolved are skipped by probing outward.
 */
function findIndexAtLine(
  count: number,
  elementAt: (index: number) => Element | null,
  line: number,
): { index: number; element: Element } | null {
  const cache = new Map<number, Span | null>();
  const spanAt = (i: number): Span | null => {
    if (!cache.has(i)) {
      const el = elementAt(i);
      cache.set(i, el ? span(el) : null);
    }
    return cache.get(i) ?? null;
  };
  // Nearest index in [lo, hi] with a resolvable element, searching outward from mid.
  const probe = (mid: number, lo: number, hi: number): number => {
    for (let d = 0; mid - d >= lo || mid + d <= hi; d++) {
      if (mid - d >= lo && spanAt(mid - d)) return mid - d;
      if (mid + d <= hi && spanAt(mid + d)) return mid + d;
    }
    return -1;
  };

  // Find the last index whose top <= line.
  let lo = 0;
  let hi = count - 1;
  let last = -1;
  while (lo <= hi) {
    const mid = probe((lo + hi) >> 1, lo, hi);
    if (mid < 0) break;
    const s = spanAt(mid) as Span;
    if (s.top <= line) {
      last = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  const candidates: number[] = [];
  if (last >= 0) candidates.push(last);
  // The following resolvable item (line may be in a gap or above everything).
  for (let i = last + 1; i < count; i++) {
    if (spanAt(i)) {
      candidates.push(i);
      break;
    }
  }
  if (candidates.length === 0) {
    // All elements below were unresolvable; fall back to any resolvable item.
    const any = probe(0, 0, count - 1);
    if (any < 0) return null;
    candidates.push(any);
  }
  let best = candidates[0] as number;
  for (const c of candidates) {
    if (distanceToLine(spanAt(c) as Span, line) < distanceToLine(spanAt(best) as Span, line)) best = c;
  }
  const element = elementAt(best);
  return element ? { index: best, element } : null;
}

export function getReadingLine(ctx: AnchorContext, viewport: ViewportRect = getViewportRect(ctx.container)): number {
  return viewport.top + Math.max(0, ctx.adapter.getTopInset()) + (ctx.readingLineOffset ?? DEFAULT_READING_LINE_OFFSET);
}

/** Message whose box is at (or nearest to) the reading line. */
export function findMessageAtReadingLine(
  ctx: AnchorContext,
  messages: DetectedMessage[] = ctx.adapter.getMessages(),
  viewport: ViewportRect = getViewportRect(ctx.container),
): { message: DetectedMessage; element: HTMLElement } | null {
  if (messages.length === 0) return null;
  const line = getReadingLine(ctx, viewport);
  const found = findIndexAtLine(
    messages.length,
    (i) => ctx.adapter.getMessageElement((messages[i] as DetectedMessage).key),
    line,
  );
  if (!found) return null;
  return { message: messages[found.index] as DetectedMessage, element: found.element as HTMLElement };
}

function preferredVisibleMessage(
  ctx: AnchorContext,
  messages: DetectedMessage[],
  viewport: ViewportRect,
): { message: DetectedMessage; element: HTMLElement } | null {
  const key = ctx.preferMessageKey;
  if (!key) return null;
  const message = messages.find((m) => m.key === key);
  const element = message ? ctx.adapter.getMessageElement(key) : null;
  if (!message || !element) return null;
  const r = element.getBoundingClientRect();
  const visibleTop = viewport.top + Math.max(0, ctx.adapter.getTopInset());
  const visible = r.top + r.height > visibleTop && r.top < viewport.bottom;
  return visible ? { message, element } : null;
}

/**
 * Capture the block at the reading line (viewport top + adapter top inset + small offset).
 * Returns null if no message can be found. Stores no text — only a short fingerprint.
 */
export function captureAnchor(ctx: AnchorContext): CapturedAnchor | null {
  const viewport = getViewportRect(ctx.container);
  const messages = ctx.adapter.getMessages();
  let line = getReadingLine(ctx, viewport);
  let hit = preferredVisibleMessage(ctx, messages, viewport);
  if (hit) {
    const r = hit.element.getBoundingClientRect();
    line = Math.min(Math.max(line, r.top), r.top + Math.max(0, r.height - 1));
  } else {
    hit = findMessageAtReadingLine(ctx, messages, viewport);
  }
  if (!hit) return null;

  const blocks = ctx.adapter.getReadingBlocks(hit.element);
  let element: HTMLElement = hit.element;
  let blockIndex: number | undefined;
  if (blocks.length > 0) {
    const found = findIndexAtLine(blocks.length, (i) => blocks[i] ?? null, line);
    if (found) {
      element = found.element as HTMLElement;
      blockIndex = found.index;
    }
  }

  const anchor: ReadingAnchor = {
    platform: ctx.adapter.id,
    conversationKey: ctx.conversationKey,
    messageKey: hit.message.key,
    viewportOffset: element.getBoundingClientRect().top - viewport.top,
    messageOrdinal: hit.message.ordinal,
    capturedAt: (ctx.now ?? Date.now)(),
  };
  if (blockIndex !== undefined) {
    anchor.blockIndex = blockIndex;
    const fp = fingerprintElement(element);
    if (fp) anchor.textFingerprint = fp;
  }
  if (ctx.scrollContainerKey) anchor.scrollContainerKey = ctx.scrollContainerKey;

  return {
    anchor,
    element,
    messageElement: hit.element,
    messageOrdinal: hit.message.ordinal,
    messageOffset: hit.element.getBoundingClientRect().top - viewport.top,
  };
}

/**
 * Re-find an anchor's element:
 * messageKey → blockIndex (validated by fingerprint) → fingerprint search in message →
 * message itself → nearest surviving message by ordinal. Null only if no message survives.
 */
export function resolveAnchor(anchor: ReadingAnchor, ctx: AnchorContext, hints: ResolveHints = {}): ResolvedAnchor | null {
  const { adapter } = ctx;
  const messageElement = adapter.getMessageElement(anchor.messageKey);

  if (messageElement) {
    const base = { messageElement, messageKey: anchor.messageKey };
    if (anchor.blockIndex === undefined) {
      return { ...base, kind: "message", exact: true, element: messageElement };
    }
    const blocks = adapter.getReadingBlocks(messageElement);
    const fp = anchor.textFingerprint;
    const atIndex = blocks[anchor.blockIndex];
    if (atIndex && (!fp || matchesFingerprint(atIndex, fp))) {
      return { ...base, kind: "block", exact: true, element: atIndex, blockIndex: anchor.blockIndex };
    }
    if (fp) {
      // Search outward from the old index so the nearest duplicate wins.
      const start = Math.min(anchor.blockIndex, blocks.length - 1);
      for (let d = 1; d <= blocks.length; d++) {
        for (const i of [start - d + 1, start + d]) {
          const b = blocks[i];
          if (b && i !== anchor.blockIndex && matchesFingerprint(b, fp)) {
            return { ...base, kind: "fingerprint", exact: true, element: b, blockIndex: i };
          }
        }
      }
    }
    return { ...base, kind: "message", exact: false, element: messageElement };
  }

  const messages = adapter.getMessages();
  if (messages.length === 0) return null;

  // In-memory hint first; otherwise the ordinal persisted on the anchor (bookmarks, reload).
  const ordinal = hints.messageOrdinal ?? anchor.messageOrdinal;
  if (ordinal === undefined) {
    const hit = findMessageAtReadingLine(ctx, messages);
    if (!hit) return null;
    return {
      kind: "fallback",
      exact: false,
      element: hit.element,
      messageElement: hit.element,
      messageKey: hit.message.key,
      relation: "after",
    };
  }

  // Nearest by ordinal; on ties prefer the message that now occupies/follows the lost slot.
  const ranked = messages
    .filter((m) => m.key !== anchor.messageKey)
    .sort((a, b) => {
      const da = Math.abs(a.ordinal - ordinal);
      const db = Math.abs(b.ordinal - ordinal);
      if (da !== db) return da - db;
      return b.ordinal - a.ordinal;
    });
  for (const m of ranked) {
    const el = adapter.getMessageElement(m.key);
    if (el) {
      return {
        kind: "fallback",
        exact: false,
        element: el,
        messageElement: el,
        messageKey: m.key,
        relation: m.ordinal >= ordinal ? "after" : "before",
      };
    }
  }
  return null;
}
