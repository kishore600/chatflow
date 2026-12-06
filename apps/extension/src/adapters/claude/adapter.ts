import type { AdapterHealth, PlatformAdapter } from "@chatflow/adapter-contracts";
import type {
  ConversationDetectionResult,
  DetectedMessage,
  KeyConfidence,
  MessageRole,
  StreamingState,
} from "@chatflow/shared-types";
import { makeLabel } from "../common/label";
import * as S from "./selectors";

export const ADAPTER_VERSION = "0.2.0";

const COALESCE_MS = 100;
/** Older layout: no provider message ids, so this applies to every conversation. */
const DERIVED_KEYS_ISSUE = "no provider message ids; using derived/positional keys";
/** Transcript layout: keys are the message's position in the conversation. */
const ROW_KEYS_ISSUE = "message keys are transcript positions";

interface Entry {
  message: DetectedMessage;
  element: HTMLElement;
}

/** What a rendered row showed, kept (in memory only) for when the page swaps it for a placeholder. */
interface Seen {
  role: MessageRole;
  id?: string;
  label?: string;
}

/** An empty slot the virtualized transcript keeps for a message it has not rendered. */
function isPlaceholder(el: Element): boolean {
  return (
    el.childElementCount === 0 &&
    Array.from(el.attributes).every((a) => a.name === "style" || a.name === "class")
  );
}

/** FNV-1a, 6 hex chars. Non-reversible fingerprint, not for security. */
function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0").slice(0, 6);
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}


export function createClaudeAdapter(
  doc: Document = document,
  win: Window = window,
): PlatformAdapter {
  let cachedScroll: HTMLElement | null = null;
  const seen = new Map<number, Seen>();
  let seenFor: string | null = null;

  const SELECT_ALL = `${S.USER_MESSAGE}, ${S.ASSISTANT_MESSAGE}`;
  const SELECT_ANY = `${S.ROW}, ${SELECT_ALL}`;

  const threadRoot = (): ParentNode => {
    for (const sel of S.THREAD_ROOTS) {
      const el = doc.querySelector(sel);
      if (el) return el;
    }
    // More than one <main> on the page: take the one holding messages.
    const mains = Array.from(doc.querySelectorAll<HTMLElement>(S.MAIN_ROOTS));
    return mains.find((m) => m.querySelector(SELECT_ANY)) ?? mains[0] ?? doc.body ?? doc;
  };

  const hasMainRoot = (): boolean =>
    S.THREAD_ROOTS.some((s) => doc.querySelector(s)) || doc.querySelector(S.MAIN_ROOTS) !== null;

  function rowRole(row: Element): MessageRole | null {
    const r = row.querySelector(S.ROW_ARTICLE)?.getAttribute(S.ROW_ROLE_ATTR);
    if (r === S.ROW_ROLE_USER) return "user";
    if (r === S.ROW_ROLE_ASSISTANT) return "assistant";
    if (row.querySelector(S.USER_MESSAGE)) return "user";
    if (row.querySelector(S.ASSISTANT_MESSAGE)) return "assistant";
    return null;
  }

  /** 0 when questions sit at even positions, 1 at odd ones, null when unknown or mixed. */
  function alternation(): 0 | 1 | null {
    let parity: 0 | 1 | null = null;
    for (const [index, info] of seen) {
      const p = ((info.role === "user" ? index : index + 1) % 2) as 0 | 1;
      if (parity === null) parity = p;
      else if (parity !== p) return null;
    }
    return parity;
  }

  /**
   * Transcript layout: one entry per message slot, rendered or not. Rendered rows are read and
   * remembered; a placeholder takes what its row showed before, else its role from the
   * question/answer alternation, and is marked unloaded. Null when the page has no rows.
   */
  function scanRows(): Entry[] | null {
    const box = threadRoot().querySelector<HTMLElement>(S.ROW)?.parentElement;
    if (!box) return null;
    const path = pathname();
    if (seenFor !== path) {
      seen.clear();
      seenFor = path;
    }
    const children = Array.from(box.children) as HTMLElement[];
    const rowIndex = (el: Element) => Number(el.getAttribute(S.ROW_INDEX_ATTR));
    // Slot i is the i-th child. If rendered rows disagree, placeholders can't be placed: skip them.
    const aligned = children.every((c, i) => !c.matches(S.ROW) || rowIndex(c) === i);

    const slots: { index: number; el: HTMLElement; rendered: boolean }[] = [];
    children.forEach((c, i) => {
      if (c.matches(S.ROW)) {
        const index = rowIndex(c);
        if (!Number.isInteger(index) || index < 0) return;
        slots.push({ index, el: c, rendered: true });
        const role = rowRole(c);
        if (!role) return;
        const info: Seen = { role };
        const id = c.querySelector(S.ROW_ARTICLE)?.getAttribute(S.ROW_ID_ATTR);
        if (id) info.id = id.slice(0, 100);
        if (role === "user") {
          const label = makeLabel(c.querySelector(S.USER_MESSAGE)?.textContent ?? "");
          if (label) info.label = label;
        }
        seen.set(index, info);
      } else if (aligned && isPlaceholder(c)) {
        slots.push({ index: i, el: c, rendered: false });
      }
    });

    const parity = alternation();
    const entries: Entry[] = [];
    const keys = new Set<string>();
    for (const { index, el, rendered } of slots) {
      let info = seen.get(index);
      if (rendered && !rowRole(el)) continue;
      if (!info) {
        if (parity === null) continue;
        info = { role: index % 2 === parity ? "user" : "assistant" };
      }
      const key = `msg-${index}`;
      if (keys.has(key)) continue;
      keys.add(key);
      const message: DetectedMessage = {
        key,
        keyConfidence: "positional",
        role: info.role,
        ordinal: index,
      };
      if (info.id) message.providerMessageId = info.id;
      if (info.label) message.label = info.label;
      if (!rendered) message.unloaded = true;
      entries.push({ message, element: el });
    }
    return entries;
  }

  /** Scan the thread once; returns deduped entries in document order. */
  function scan(): { entries: Entry[]; duplicates: number; rows: boolean } {
    const rows = scanRows();
    if (rows) return { entries: rows, duplicates: 0, rows: true };
    const entries: Entry[] = [];
    const seen = new Set<string>();
    let duplicates = 0;
    let ordinal = 0;
    const nodes = threadRoot().querySelectorAll<HTMLElement>(SELECT_ALL);
    for (const el of Array.from(nodes)) {
      const isUser = el.matches(S.USER_MESSAGE);
      if (isUser) {
        // A user message nested in another user message (re-render wrapper) is not separate.
        if (el.parentElement?.closest(S.USER_MESSAGE)) continue;
      } else {
        // Keep only the outermost assistant candidate; ignore anything inside a user message.
        if (el.parentElement?.closest(S.ASSISTANT_MESSAGE)) continue;
        if (el.closest(S.USER_MESSAGE)) continue;
        // A wrapper that contains a user message is a layout container, not a message.
        if (el.querySelector(S.USER_MESSAGE)) continue;
      }
      const role: MessageRole = isUser ? "user" : "assistant";
      let key: string;
      let confidence: KeyConfidence;
      if (role === "user") {
        key = `user-${ordinal}-${shortHash(collapse(el.textContent ?? "").slice(0, 200))}`;
        confidence = "derived";
      } else {
        key = `assistant-${ordinal}`;
        confidence = "positional";
      }
      if (seen.has(key)) {
        duplicates++;
        continue;
      }
      seen.add(key);
      const message: DetectedMessage = { key, keyConfidence: confidence, role, ordinal };
      if (role === "user") {
        const label = makeLabel(el.textContent ?? "");
        if (label) message.label = label;
      }
      entries.push({ message, element: el });
      ordinal++;
    }
    return { entries, duplicates, rows: false };
  }

  const firstMessageElement = (): HTMLElement | null => {
    const root = threadRoot();
    return (
      root.querySelector<HTMLElement>(S.ROW) ??
      root.querySelector<HTMLElement>(S.TURN) ??
      root.querySelector<HTMLElement>(S.USER_MESSAGE) ??
      root.querySelector<HTMLElement>(S.ASSISTANT_MESSAGE)
    );
  };

  const overflowStyleOk = (el: HTMLElement): boolean => {
    const oy = win.getComputedStyle(el).overflowY;
    return oy === "auto" || oy === "scroll" || oy === "overlay";
  };

  const isScrollable = (el: HTMLElement): boolean =>
    overflowStyleOk(el) && el.scrollHeight > el.clientHeight;

  /** Nearest scrollable ancestor of the first message, or null if only the document scrolls. */
  function findScrollableAncestor(): HTMLElement | null {
    const first = firstMessageElement();
    if (!first) return null;
    if (
      cachedScroll &&
      cachedScroll.isConnected &&
      cachedScroll.contains(first) &&
      overflowStyleOk(cachedScroll)
    ) {
      return cachedScroll;
    }
    cachedScroll = null;
    // The conversation column's own scroller, even before the conversation overflows it.
    for (const sel of S.SCROLLERS) {
      const known = doc.querySelector<HTMLElement>(sel);
      if (known && known.contains(first) && overflowStyleOk(known)) {
        cachedScroll = known;
        return known;
      }
    }
    let el: HTMLElement | null = first.parentElement;
    while (el && el !== doc.body && el !== doc.documentElement) {
      if (isScrollable(el)) {
        cachedScroll = el;
        return el;
      }
      el = el.parentElement;
    }
    return null;
  }

  const documentScroller = (): HTMLElement | null =>
    (doc.scrollingElement as HTMLElement | null) ?? doc.documentElement ?? null;

  function pathname(): string {
    try {
      return new URL(win.location.href).pathname;
    } catch {
      return "/";
    }
  }

  function conversationId(): string | undefined {
    return S.CONVERSATION_PATH.exec(pathname())?.[1];
  }

  function findTitle(): string | undefined {
    for (const sel of S.TITLES) {
      const t = collapse(doc.querySelector(sel)?.textContent ?? "");
      if (t) return t.slice(0, S.TITLE_MAX);
    }
    const dt = collapse((doc.title ?? "").replace(S.TITLE_SUFFIX, ""));
    return dt && dt.toLowerCase() !== S.PRODUCT_TITLE ? dt.slice(0, S.TITLE_MAX) : undefined;
  }

  function detectConversation(): ConversationDetectionResult {
    const id = conversationId();
    const { entries, duplicates, rows } = scan();
    const issues: string[] = [];

    if (entries.length === 0) {
      if (!hasMainRoot()) {
        return {
          status: "unsupported",
          reason: id ? "layout-changed" : "not-a-conversation",
          issues: ["thread container not found"],
        };
      }
      if (!id) {
        return {
          status: "unsupported",
          reason: "not-a-conversation",
          issues: [
            S.NON_CONVERSATION_PATH.test(pathname())
              ? "page is not a conversation"
              : "no conversation in URL and no messages",
          ],
        };
      }
      if (doc.querySelector(S.TURN)) {
        return {
          status: "unsupported",
          reason: "layout-changed",
          issues: ["turns found but no message role markers"],
        };
      }
      return { status: "unsupported", reason: "no-messages", issues: ["no messages found"] };
    }

    issues.push(rows ? ROW_KEYS_ISSUE : DERIVED_KEYS_ISSUE);
    if (duplicates > 0) issues.push("duplicate message keys ignored");
    if (!id) issues.push("conversation id not in URL yet; using temporary key");
    const result: ConversationDetectionResult = {
      // Derived keys are the normal state on claude.ai, so they alone do not degrade.
      status: id ? "ready" : "degraded",
      conversationKey: id ?? "pending-new-chat",
      issues,
    };
    const title = findTitle();
    if (title) result.title = title;
    return result;
  }

  function getReadingBlocks(messageElement: HTMLElement): HTMLElement[] {
    const all = Array.from(messageElement.querySelectorAll<HTMLElement>(S.READING_BLOCKS));
    return all.filter((b) => {
      const outer = b.parentElement?.closest(S.READING_BLOCKS);
      if (outer && messageElement.contains(outer)) return false;
      const widget = b.closest(S.IGNORED_WIDGETS);
      return !(widget && messageElement.contains(widget));
    });
  }

  const isOverlay = (el: Element): boolean => {
    const pos = win.getComputedStyle(el).position;
    return pos === "sticky" || pos === "fixed" || pos === "absolute";
  };

  function getTopInset(): number {
    const container = findScrollableAncestor();
    const box = container ? container.getBoundingClientRect() : null;
    const top = box ? box.top : 0;
    for (const sel of S.HEADERS) {
      for (const h of Array.from(doc.querySelectorAll<HTMLElement>(sel))) {
        // A header inside the scroller covers content only when it floats. One outside it covers
        // content when drawn over the scroller's top edge (claude.ai 2026-12: a relative header
        // layered over the conversation column, which pads its top to match).
        const inside = !container || container.contains(h);
        if (inside && !isOverlay(h)) continue;
        const r = h.getBoundingClientRect();
        if (r.height <= 0) continue;
        if (!inside && box && box.width > 0 && (r.right <= box.left || r.left >= box.right)) continue;
        if (r.top <= top + 1 && r.bottom > top) return Math.round(r.bottom - top);
      }
    }
    return 0;
  }

  function getComposer(): HTMLElement | null {
    for (const sel of S.COMPOSERS) {
      const el = doc.querySelector<HTMLElement>(sel);
      if (el) return el;
    }
    return null;
  }

  function findComposerContainer(): HTMLElement | null {
    let base: HTMLElement | null = null;
    for (const sel of S.COMPOSER_CONTAINERS) {
      try {
        base = doc.querySelector<HTMLElement>(sel);
      } catch {
        /* selector unsupported (e.g. :has) - try next */
      }
      if (base) break;
    }
    if (!base) {
      const c = getComposer();
      base = c ? (c.closest<HTMLElement>("fieldset, form") ?? c) : null;
    }
    if (!base) return null;
    // Climb to the outermost floating wrapper (sticky bottom container), stopping at the thread.
    const stop = threadRoot() as Node;
    const scroller = findScrollableAncestor();
    let best = base;
    for (let el = base.parentElement; el && el !== doc.body && el !== stop; el = el.parentElement) {
      if (el === scroller) break;
      if (isOverlay(el)) best = el;
    }
    return best;
  }

  /** Height of the composer block overlapping the bottom of the scroll viewport; 0 if none. */
  function getBottomInset(): number {
    const box = findComposerContainer();
    if (!box) return 0;
    const scroller = findScrollableAncestor();
    // A static composer inside the scroller scrolls with content: not an overlay.
    if (scroller && scroller.contains(box)) {
      let positioned = false;
      for (let el: HTMLElement | null = box; el && el !== scroller; el = el.parentElement) {
        if (isOverlay(el)) positioned = true;
      }
      if (!positioned) return 0;
    }
    const r = box.getBoundingClientRect();
    if (r.height <= 0) return 0;
    const view = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: win.innerHeight };
    if (r.bottom <= view.top || r.top >= view.bottom) return 0;
    return Math.max(0, Math.round(view.bottom - Math.max(r.top, view.top)));
  }

  function getStreamingState(): StreamingState {
    if (
      doc.querySelector(S.STREAMING_ATTR_TRUE) ||
      doc.querySelector(S.ROW_STREAMING_TRUE) ||
      doc.querySelector(S.STOP_BUTTON)
    ) {
      return "streaming";
    }
    if (doc.querySelector(S.SEND_BUTTON) || doc.querySelector(S.STREAMING_ATTR_FALSE)) {
      return "idle";
    }
    return "unknown";
  }

  function observeChanges(callback: () => void): () => void {
    let disposed = false;
    let timer: ReturnType<typeof win.setTimeout> | undefined;
    let root: Node = threadRoot() as Node;
    const opts: MutationObserverInit = {
      childList: true,
      subtree: true,
      characterData: true,
      // The end of streaming can be only an attribute flip.
      attributes: true,
      attributeFilter: ["data-is-streaming", "data-perf-row-streaming", S.ROW_INDEX_ATTR],
    };

    const observer = new (win as Window & typeof globalThis).MutationObserver(() => {
      if (disposed) return;
      // Re-scope if the thread container appeared or was replaced (SPA navigation).
      const next = threadRoot() as Node;
      if (next !== root) {
        observer.disconnect();
        root = next;
        observer.observe(root, opts);
      }
      // Coalesce: one callback per burst, fired COALESCE_MS after its first mutation.
      if (timer === undefined) {
        timer = win.setTimeout(() => {
          timer = undefined;
          if (!disposed) callback();
        }, COALESCE_MS);
      }
    });
    observer.observe(root, opts);

    return () => {
      disposed = true;
      observer.disconnect();
      if (timer !== undefined) win.clearTimeout(timer);
      timer = undefined;
    };
  }

  function health(): AdapterHealth {
    const det = detectConversation();
    const issues = [...det.issues];
    let status = det.status;
    if (status !== "unsupported") {
      if (!getComposer()) {
        issues.push("composer not found");
        status = "degraded";
      }
      if (!findScrollableAncestor()) {
        issues.push("scrollable ancestor not found; using document scroller");
        status = "degraded";
      }
    }
    return { adapterId: "claude", adapterVersion: ADAPTER_VERSION, status, issues };
  }

  return {
    id: "claude",
    version: ADAPTER_VERSION,
    matches(url: URL): boolean {
      return S.HOSTS.includes(url.hostname);
    },
    detectConversation,
    getMessages: () => scan().entries.map((e) => e.message),
    getScrollContainer: () => findScrollableAncestor() ?? documentScroller(),
    getMessageElement: (key) => scan().entries.find((e) => e.message.key === key)?.element ?? null,
    getReadingBlocks,
    getTopInset,
    getBottomInset,
    getComposer,
    getStreamingState,
    observeChanges,
    health,
  };
}
