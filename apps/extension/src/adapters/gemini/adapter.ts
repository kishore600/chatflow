import type { AdapterHealth, PlatformAdapter } from "@chatflow/adapter-contracts";
import type {
  ConversationDetectionResult,
  DetectedMessage,
  KeyConfidence,
  MessageRole,
  StreamingState,
} from "@chatflow/shared-types";
import {
  bottomInset,
  collapse,
  createScrollFinder,
  firstMatch,
  makeLabel,
  observeScoped,
  outermostBlocks,
  shortHash,
  linesWithout,
  topInset,
} from "../common/dom";
import * as S from "./selectors";

export const ADAPTER_VERSION = "0.2.0";

const NO_ID_ISSUE = "no conversation-container ids; using positional keys";

interface Entry {
  message: DetectedMessage;
  element: HTMLElement;
}

export function createGeminiAdapter(doc: Document = document, win: Window = window): PlatformAdapter {
  const scroller = createScrollFinder(doc, win);

  /** The first candidate holding messages, else the first candidate on the page. */
  const threadRootOrNull = (): HTMLElement | null => {
    for (const sel of S.THREAD_ROOTS) {
      for (const el of Array.from(doc.querySelectorAll<HTMLElement>(sel))) {
        if (el.querySelector(`${S.CONTAINER}, ${S.ANY_MESSAGE}`)) return el;
      }
    }
    return firstMatch(doc, S.THREAD_ROOTS);
  };
  const threadRoot = (): ParentNode => threadRootOrNull() ?? doc.body ?? doc;

  /** Scan the thread once; returns deduped entries in document order. */
  function scan(): { entries: Entry[]; missingIds: boolean; duplicates: number } {
    const entries: Entry[] = [];
    const seen = new Set<string>();
    // A turn just sent has no id until the reply starts: id-less turns at the end are normal, so
    // only an id-less turn before one with an id (or no ids at all) means the layout changed.
    let idless = false;
    let withId = false;
    let gap = false;
    let duplicates = 0;
    let ordinal = 0;
    for (const el of Array.from(threadRoot().querySelectorAll<HTMLElement>(S.ANY_MESSAGE))) {
      // Outermost only: a fallback class inside <user-query> is the same message.
      const outer = el.parentElement?.closest(S.ANY_MESSAGE);
      if (outer) continue;
      const role: MessageRole = el.matches(S.USER_MESSAGE) ? "user" : "assistant";
      const containerId = el.closest(S.CONTAINER)?.id.trim() || undefined;

      let key: string;
      let confidence: KeyConfidence;
      if (containerId) {
        withId = true;
        if (idless) gap = true;
        key = `${containerId}:${role === "user" ? "user" : "model"}`;
        confidence = "derived";
      } else {
        idless = true;
        if (role === "user") {
          key = `user-${ordinal}-${shortHash(collapse(el.textContent ?? ""))}`;
          confidence = "derived";
        } else {
          key = `model-${ordinal}`;
          confidence = "positional";
        }
      }
      if (seen.has(key)) {
        duplicates++;
        continue;
      }
      seen.add(key);

      const message: DetectedMessage = { key, keyConfidence: confidence, role, ordinal };
      if (role === "user") {
        const textEl = firstMatch(el, S.USER_TEXT) ?? el;
        // Gemini renders each line of the message as its own <p>: keep the breaks for the label.
        const label = makeLabel(linesWithout(textEl, S.HIDDEN_TEXT));
        if (label) message.label = label;
      }
      entries.push({ message, element: el });
      ordinal++;
    }
    return { entries, missingIds: gap || (idless && !withId), duplicates };
  }

  const firstContent = (): HTMLElement | null =>
    threadRoot().querySelector<HTMLElement>(S.CONTAINER) ?? threadRoot().querySelector<HTMLElement>(S.ANY_MESSAGE);

  function conversationId(): string | undefined {
    let pathname = "/";
    try {
      pathname = new URL(win.location.href).pathname;
    } catch {
      /* keep "/" */
    }
    return S.CONVERSATION_PATH.exec(pathname)?.[1];
  }

  function sideNavTitle(): string | undefined {
    const el = firstMatch(doc, S.TITLE_SELECTORS);
    const t = collapse(el?.textContent ?? "");
    if (t) return t;
    const dt = collapse((doc.title ?? "").replace(S.TITLE_SUFFIX, ""));
    return dt && !S.PRODUCT_TITLE.test(dt) ? dt.slice(0, 120) : undefined;
  }

  function detectConversation(): ConversationDetectionResult {
    const id = conversationId();
    const { entries, missingIds, duplicates } = scan();
    const issues: string[] = [];

    if (entries.length === 0) {
      if (!id) {
        return { status: "unsupported", reason: "not-a-conversation", issues: ["no conversation in URL and no messages"] };
      }
      if (!threadRootOrNull()) {
        return { status: "unsupported", reason: "layout-changed", issues: ["chat history container not found"] };
      }
      if (doc.querySelector(S.CONTAINER)) {
        return { status: "unsupported", reason: "layout-changed", issues: ["conversation containers found but no user-query/model-response"] };
      }
      return { status: "unsupported", reason: "no-messages", issues: ["no messages found"] };
    }

    if (missingIds) issues.push(NO_ID_ISSUE);
    if (duplicates > 0) issues.push("duplicate container ids ignored");
    if (!id) issues.push("conversation id not in URL yet; using temporary key");
    const result: ConversationDetectionResult = {
      status: missingIds || !id ? "degraded" : "ready",
      conversationKey: id ?? "pending-new-chat",
      issues,
    };
    const title = sideNavTitle();
    if (title) result.title = title;
    return result;
  }

  function getReadingBlocks(messageElement: HTMLElement): HTMLElement[] {
    const container = firstMatch(messageElement, S.ANSWER_BODY) ?? messageElement;
    return outermostBlocks(container, S.BLOCK_SKIP);
  }

  /** The chat's own scroller when it holds the conversation, else the nearest overflowing ancestor. */
  const scrollEl = (): HTMLElement | null => {
    const first = firstContent();
    if (!first) return null;
    for (const sel of S.SCROLLERS) {
      for (const el of Array.from(doc.querySelectorAll<HTMLElement>(sel))) {
        const oy = win.getComputedStyle(el).overflowY;
        if (el.contains(first) && (oy === "auto" || oy === "scroll" || oy === "overlay")) return el;
      }
    }
    return scroller.find(first);
  };

  function getStreamingState(): StreamingState {
    if (doc.querySelector(S.STOP_BUTTON)) return "streaming";
    const last = scan()
      .entries.filter((e) => e.message.role === "assistant")
      .pop()?.element;
    if (last && (last.matches(S.PENDING_IN_RESPONSE) || last.querySelector(S.PENDING_IN_RESPONSE))) return "streaming";
    if (S.SEND_BUTTON.some((s) => doc.querySelector(s))) return "idle";
    return "unknown";
  }

  const getComposer = (): HTMLElement | null => firstMatch(doc, S.COMPOSERS);

  function health(): AdapterHealth {
    const det = detectConversation();
    const issues = [...det.issues];
    let status = det.status;
    if (status !== "unsupported") {
      if (!getComposer()) {
        issues.push("composer not found");
        status = "degraded";
      }
      if (!scrollEl()) {
        issues.push("scrollable ancestor not found; using document scroller");
        status = "degraded";
      }
    }
    return { adapterId: "gemini", adapterVersion: ADAPTER_VERSION, status, issues };
  }

  return {
    id: "gemini",
    version: ADAPTER_VERSION,
    matches: (url: URL): boolean => S.HOSTS.includes(url.hostname),
    detectConversation,
    getMessages: () => scan().entries.map((e) => e.message),
    getScrollContainer: () => scrollEl() ?? scroller.documentScroller(),
    getMessageElement: (key) => scan().entries.find((e) => e.message.key === key)?.element ?? null,
    getReadingBlocks,
    getTopInset: () => topInset(doc, win, doc, scrollEl(), S.HEADERS),
    getBottomInset: () =>
      bottomInset(doc, win, doc, scrollEl(), S.BOTTOM_UI, getComposer(), firstContent()),
    getComposer,
    getStreamingState,
    // A new turn gets its conversation-container id only once the reply starts; keys change then.
    observeChanges: (cb) =>
      observeScoped(win, () => threadRoot() as Node, cb, undefined, undefined, ["id"]),
    health,
  };
}
