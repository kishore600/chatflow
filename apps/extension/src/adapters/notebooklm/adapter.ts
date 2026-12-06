import type { AdapterHealth, PlatformAdapter } from "@chatflow/adapter-contracts";
import type {
  ConversationDetectionResult,
  DetectedMessage,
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
  textWithout,
  topInset,
} from "../common/dom";
import * as S from "./selectors";

export const ADAPTER_VERSION = "0.1.0";

const POSITIONAL_ISSUE = "no stable message ids; using positional keys";

interface Entry {
  message: DetectedMessage;
  element: HTMLElement;
}

export function createNotebookLmAdapter(doc: Document = document, win: Window = window): PlatformAdapter {
  const chatRoot = (): HTMLElement | null => firstMatch(doc, S.CHAT_ROOTS);
  const scroller = createScrollFinder(doc, win, chatRoot);

  const bodyText = (el: Element): HTMLElement => firstMatch(el, S.TEXT_BODY) ?? (el as HTMLElement);

  /** Outermost role-marker elements of a unit, or the unit itself when a wrapper classifies it. */
  function messageElements(unit: HTMLElement): Array<{ el: HTMLElement; role: MessageRole }> {
    const found: HTMLElement[] = [];
    if (unit.matches(S.ANY_MARKER)) found.push(unit);
    else found.push(...Array.from(unit.querySelectorAll<HTMLElement>(S.ANY_MARKER)));
    const markers = found.filter((m) => {
      const outer = m.parentElement?.closest(S.ANY_MARKER);
      return !(outer && (outer === unit || unit.contains(outer)));
    });
    if (markers.length > 0) {
      return markers.map((el) => ({ el, role: el.matches(S.USER_MARKER) ? "user" : "assistant" }));
    }
    const wrapper = unit.closest(S.ANY_MARKER);
    if (wrapper) return [{ el: unit, role: wrapper.matches(S.USER_MARKER) ? "user" : "assistant" }];
    return [];
  }

  /** Scan the chat panel once; deduped entries in document order. Never looks outside it. */
  function scan(): { entries: Entry[]; duplicates: number; unclassified: number; units: number } {
    const root = chatRoot();
    const entries: Entry[] = [];
    let duplicates = 0;
    let unclassified = 0;
    let units = 0;
    if (!root) return { entries, duplicates, unclassified, units };
    const seenEls = new Set<Element>();
    let prev: { role: MessageRole; text: string } | undefined;
    let ordinal = 0;
    for (const unit of Array.from(root.querySelectorAll<HTMLElement>(S.MESSAGE_UNITS))) {
      if (unit.parentElement?.closest(S.MESSAGE_UNITS)) continue; // outermost units only
      units++;
      const msgs = messageElements(unit);
      if (msgs.length === 0) unclassified++;
      for (const { el, role } of msgs) {
        if (seenEls.has(el)) {
          duplicates++;
          continue;
        }
        seenEls.add(el);
        const text = collapse(textWithout(bodyText(el), S.EXCLUDED_TEXT));
        // A stale + fresh copy of the same bubble during a streaming re-render: same role and
        // identical text back-to-back. Legit repeats are separated by the other role.
        if (prev && prev.role === role && text && prev.text === text) {
          duplicates++;
          continue;
        }
        prev = { role, text };
        const message: DetectedMessage =
          role === "user"
            ? { key: `user-${ordinal}-${shortHash(text)}`, keyConfidence: "derived", role, ordinal }
            : { key: `assistant-${ordinal}`, keyConfidence: "positional", role, ordinal };
        if (role === "user") {
          const label = makeLabel(text);
          if (label) message.label = label;
        }
        entries.push({ message, element: el });
        ordinal++;
      }
    }
    return { entries, duplicates, unclassified, units };
  }

  function notebookId(): string | undefined {
    let pathname = "/";
    try {
      pathname = new URL(win.location.href).pathname;
    } catch {
      /* keep "/" */
    }
    return S.NOTEBOOK_PATH.exec(pathname)?.[1];
  }

  function notebookTitle(): string | undefined {
    const el = firstMatch(doc, S.TITLE_SELECTORS);
    if (!el) return undefined;
    const raw = el.tagName === "INPUT" ? (el as HTMLInputElement).value : (el.textContent ?? "");
    return collapse(raw) || undefined;
  }

  function detectConversation(): ConversationDetectionResult {
    const id = notebookId();
    if (!id) {
      return { status: "unsupported", reason: "not-a-conversation", issues: ["not a notebook URL"] };
    }
    if (!chatRoot()) {
      return { status: "unsupported", reason: "layout-changed", issues: ["chat panel not found"] };
    }
    const { entries, duplicates, unclassified, units } = scan();
    if (entries.length === 0) {
      if (units > 0 && unclassified > 0) {
        return { status: "unsupported", reason: "layout-changed", issues: ["chat messages found but no role markers"] };
      }
      return { status: "unsupported", reason: "no-messages", issues: ["no messages found"] };
    }
    const issues = [POSITIONAL_ISSUE];
    if (duplicates > 0) issues.push("duplicate message elements ignored");
    if (unclassified > 0) issues.push("some chat messages had no role marker and were skipped");
    const result: ConversationDetectionResult = {
      status: "degraded", // keys are positional: report honestly
      conversationKey: `notebook:${id}`,
      issues,
    };
    const title = notebookTitle();
    if (title) result.title = title;
    return result;
  }

  function getReadingBlocks(messageElement: HTMLElement): HTMLElement[] {
    return outermostBlocks(bodyText(messageElement), S.BLOCK_SKIP);
  }

  const firstMessage = (): HTMLElement | null => scan().entries[0]?.element ?? null;
  const scrollEl = (): HTMLElement | null => {
    const first = firstMessage();
    if (first) return scroller.find(first);
    const root = chatRoot();
    const empty = root ? firstMatch(root, S.CHAT_SCROLLERS) : null;
    return empty && win.getComputedStyle(empty).overflowY !== "visible" ? empty : null;
  };

  function getStreamingState(): StreamingState {
    const root = chatRoot();
    if (!root) return "unknown";
    if (root.querySelector(S.STOP_BUTTON)) return "streaming";
    const last = scan()
      .entries.filter((e) => e.message.role === "assistant")
      .pop()?.element;
    if (last && (last.matches(S.LOADING_IN_MESSAGE) || last.querySelector(S.LOADING_IN_MESSAGE))) return "streaming";
    if (S.SUBMIT_BUTTON.some((s) => root.querySelector(s))) return "idle";
    return "unknown";
  }

  const getComposer = (): HTMLElement | null => {
    const root = chatRoot();
    return root ? firstMatch(root, S.COMPOSERS) : null;
  };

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
        issues.push("chat scroll area not found; using document scroller");
        status = "degraded";
      }
    }
    return { adapterId: "notebooklm", adapterVersion: ADAPTER_VERSION, status, issues };
  }

  const inRoot = (): ParentNode | null => chatRoot();

  return {
    id: "notebooklm",
    version: ADAPTER_VERSION,
    matches: (url: URL): boolean => S.HOSTS.includes(url.hostname),
    detectConversation,
    getMessages: () => scan().entries.map((e) => e.message),
    getScrollContainer: () => scrollEl() ?? scroller.documentScroller(),
    getMessageElement: (key) => scan().entries.find((e) => e.message.key === key)?.element ?? null,
    getReadingBlocks,
    getTopInset: () => {
      const root = inRoot();
      return root ? topInset(doc, win, root, scrollEl(), S.HEADERS) : 0;
    },
    getBottomInset: () => {
      const root = inRoot();
      return root ? bottomInset(doc, win, root, scrollEl(), S.BOTTOM_UI, getComposer(), firstMessage()) : 0;
    },
    getComposer,
    getStreamingState,
    observeChanges: (cb) => observeScoped(win, () => chatRoot() ?? doc.body ?? doc, cb),
    health,
  };
}
