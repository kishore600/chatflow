import type { AdapterHealth, PlatformAdapter } from "@chatflow/adapter-contracts";
import type {
  ConversationDetectionResult,
  DetectedMessage,
  KeyConfidence,
  MessageRole,
  StreamingState,
} from "@chatflow/shared-types";
import * as S from "./selectors";

export const ADAPTER_VERSION = "0.2.0";

const LABEL_MAX = 80;
const COALESCE_MS = 100;
const NO_ID_ISSUE = "no data-message-id; using positional keys";

interface Entry {
  message: DetectedMessage;
  element: HTMLElement;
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

function makeLabel(text: string): string | undefined {
  const t = collapse(text);
  if (!t) return undefined;
  return t.length > LABEL_MAX ? `${t.slice(0, LABEL_MAX).trimEnd()}…` : t;
}

export function createChatGptAdapter(
  doc: Document = document,
  win: Window = window,
): PlatformAdapter {
  let cachedScroll: HTMLElement | null = null;

  const threadRoot = (): ParentNode => {
    for (const sel of S.THREAD_ROOTS) {
      const el = doc.querySelector(sel);
      if (el) return el;
    }
    return doc.body ?? doc;
  };

  const hasMainRoot = (): boolean => S.THREAD_ROOTS.some((s) => doc.querySelector(s));

  /** Scan the thread once; returns deduped entries in document order. */
  function scan(): { entries: Entry[]; missingIds: boolean; duplicates: number } {
    const entries: Entry[] = [];
    const seen = new Set<string>();
    const seenEls = new Set<Element>();
    let missingIds = false;
    let duplicates = 0;
    let ordinal = 0;
    const nodes = threadRoot().querySelectorAll<HTMLElement>(S.MESSAGE);
    for (const el of Array.from(nodes)) {
      const roleAttr = el.getAttribute(S.ROLE_ATTR);
      if (roleAttr !== "user" && roleAttr !== "assistant") continue;
      if (seenEls.has(el)) continue;
      seenEls.add(el);
      const role: MessageRole = roleAttr;
      const providerId = el.getAttribute(S.MESSAGE_ID_ATTR)?.trim() || undefined;

      let key: string;
      let confidence: KeyConfidence;
      if (providerId) {
        key = providerId;
        confidence = "provider-id";
      } else {
        missingIds = true;
        if (role === "user") {
          key = `user-${ordinal}-${shortHash(collapse(el.textContent ?? ""))}`;
          confidence = "derived";
        } else {
          key = `assistant-${ordinal}`;
          confidence = "positional";
        }
      }
      if (seen.has(key)) {
        duplicates++;
        continue;
      }
      seen.add(key);

      const message: DetectedMessage = { key, keyConfidence: confidence, role, ordinal };
      if (providerId) message.providerMessageId = providerId;
      if (role === "user") {
        const label = makeLabel(el.textContent ?? "");
        if (label) message.label = label;
      }
      entries.push({ message, element: el });
      ordinal++;
    }
    return { entries, missingIds, duplicates };
  }

  const firstMessageElement = (): HTMLElement | null => {
    const turn = threadRoot().querySelector<HTMLElement>(S.TURN);
    return turn ?? threadRoot().querySelector<HTMLElement>(S.MESSAGE);
  };

  const isScrollable = (el: HTMLElement): boolean => {
    const oy = win.getComputedStyle(el).overflowY;
    return (oy === "auto" || oy === "scroll" || oy === "overlay") && el.scrollHeight > el.clientHeight;
  };

  const overflowStyleOk = (el: HTMLElement): boolean => {
    const oy = win.getComputedStyle(el).overflowY;
    return oy === "auto" || oy === "scroll" || oy === "overlay";
  };

  /** Nearest scrollable ancestor of the first turn, or null if only the document scrolls. */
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

  function pathInfo(): { id?: string } {
    let pathname = "/";
    try {
      pathname = new URL(win.location.href).pathname;
    } catch {
      /* keep "/" */
    }
    const m = S.CONVERSATION_PATH.exec(pathname);
    return m?.[1] ? { id: m[1] } : {};
  }

  function pageTitle(): string | undefined {
    const t = collapse(doc.title ?? "");
    return t && t.toLowerCase() !== "chatgpt" ? t : undefined;
  }

  function detectConversation(): ConversationDetectionResult {
    const { id } = pathInfo();
    const { entries, missingIds, duplicates } = scan();
    const issues: string[] = [];

    if (entries.length === 0) {
      if (!hasMainRoot()) {
        return { status: "unsupported", reason: id ? "layout-changed" : "not-a-conversation", issues: ["thread container not found"] };
      }
      if (!id) {
        return { status: "unsupported", reason: "not-a-conversation", issues: ["no conversation in URL and no messages"] };
      }
      if (doc.querySelector(S.TURN)) {
        return { status: "unsupported", reason: "layout-changed", issues: ["turns found but no message role markers"] };
      }
      return { status: "unsupported", reason: "no-messages", issues: ["no messages found"] };
    }

    if (missingIds) issues.push(NO_ID_ISSUE);
    if (duplicates > 0) issues.push("duplicate message ids ignored");
    if (!id) issues.push("conversation id not in URL yet; using temporary key");
    const result: ConversationDetectionResult = {
      status: missingIds || !id ? "degraded" : "ready",
      conversationKey: id ?? "pending-new-chat",
      issues,
    };
    const title = pageTitle();
    if (title) result.title = title;
    return result;
  }

  function getReadingBlocks(messageElement: HTMLElement): HTMLElement[] {
    const container = messageElement.querySelector<HTMLElement>(S.MARKDOWN) ?? messageElement;
    const all = Array.from(container.querySelectorAll<HTMLElement>(S.READING_BLOCKS));
    return all.filter((b) => {
      const outer = b.parentElement?.closest(S.READING_BLOCKS);
      return !(outer && container.contains(outer));
    });
  }

  function getTopInset(): number {
    const container = findScrollableAncestor();
    const top = container ? container.getBoundingClientRect().top : 0;
    for (const sel of S.HEADERS) {
      for (const h of Array.from(doc.querySelectorAll<HTMLElement>(sel))) {
        const pos = win.getComputedStyle(h).position;
        if (pos !== "sticky" && pos !== "fixed" && pos !== "absolute") continue;
        const r = h.getBoundingClientRect();
        if (r.height <= 0) continue;
        if (r.top <= top + 1 && r.bottom > top) return Math.round(r.bottom - top);
      }
    }
    return 0;
  }

  function findComposerContainer(): HTMLElement | null {
    for (const sel of S.COMPOSER_CONTAINERS) {
      try {
        const el = doc.querySelector<HTMLElement>(sel);
        if (el) return el;
      } catch {
        /* selector unsupported (e.g. :has) - try next */
      }
    }
    const c = getComposer();
    return c ? (c.closest<HTMLElement>("form") ?? c) : null;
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
        const pos = win.getComputedStyle(el).position;
        if (pos === "sticky" || pos === "fixed" || pos === "absolute") positioned = true;
      }
      if (!positioned) return 0;
    }
    const r = box.getBoundingClientRect();
    if (r.height <= 0) return 0;
    const view = scroller
      ? scroller.getBoundingClientRect()
      : { top: 0, bottom: win.innerHeight };
    if (r.bottom <= view.top || r.top >= view.bottom) return 0;
    return Math.max(0, Math.round(view.bottom - Math.max(r.top, view.top)));
  }

  function getStreamingState(): StreamingState {
    if (doc.querySelector(S.STOP_BUTTON) || doc.querySelector(S.STREAMING_CLASS)) return "streaming";
    if (doc.querySelector(S.SEND_BUTTON) || doc.querySelector(S.IDLE_FALLBACK)) return "idle";
    return "unknown";
  }

  function getComposer(): HTMLElement | null {
    for (const sel of S.COMPOSERS) {
      const el = doc.querySelector<HTMLElement>(sel);
      if (el) return el;
    }
    return null;
  }

  function observeChanges(callback: () => void): () => void {
    let disposed = false;
    let timer: ReturnType<typeof win.setTimeout> | undefined;
    let root: Node = threadRoot() as Node;
    const opts: MutationObserverInit = { childList: true, subtree: true, characterData: true };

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
    return { adapterId: "chatgpt", adapterVersion: ADAPTER_VERSION, status, issues };
  }

  return {
    id: "chatgpt",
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
