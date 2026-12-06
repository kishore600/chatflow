// Tracks which tab the desktop should talk to: the active tab of the last focused window,
// if it runs a ChatFlow content script. The service worker may be suspended, so the answer
// is always re-verifiable: resolveTarget() consults Chrome, the cached id is only a hint.
import { ActiveTabStatusSchema, type ExtensionEvent } from "@chatflow/messaging";
import { NO_TAB_STATUS, parseContentResponse, withTitlePolicy, type ActiveTabStatus, type ContentReason, type ContentResponse, type DesktopCommand } from "../shared/messages";

export interface TrackerDeps {
  sendToTab(tabId: number, cmd: DesktopCommand): Promise<ContentResponse>;
  emit(event: ExtensionEvent): void;
  /** Synchronous (cached) so events stay ordered; false until the setting is known. */
  shareTitles(): boolean;
}

export interface TabTracker {
  getActiveTabId(): number | null;
  /** A content script reported its state. `tabActive` is sender.tab.active. */
  noteReport(tabId: number, tabActive: boolean, reason: ContentReason, status: ActiveTabStatus, readingKey: string | null): void;
  /** The given tab became the active one (tab switch / window focus). */
  activate(tabId: number): Promise<void>;
  tabRemoved(tabId: number): void;
  tabLoaded(tabId: number): void;
  windowFocused(windowId: number): Promise<void>;
  /** Tab id commands should go to, or null if the active tab isn't a ChatFlow tab. */
  resolveTarget(): Promise<number | null>;
  /** Re-probe and emit STATUS unconditionally (used right after the desktop connects). */
  refreshAndEmit(): Promise<ActiveTabStatus>;
}

export function createTabTracker(deps: TrackerDeps): TabTracker {
  let activeTabId: number | null = null;
  let lastEmitted = "";
  const perTab = new Map<number, { status: ActiveTabStatus; readingKey: string | null }>();

  function emitStatus(raw: ActiveTabStatus, force = false) {
    const status = withTitlePolicy(raw, deps.shareTitles());
    const json = JSON.stringify(status);
    if (!force && json === lastEmitted) return;
    lastEmitted = json;
    deps.emit({ type: "STATUS", status });
  }

  async function probe(tabId: number): Promise<ActiveTabStatus | null> {
    try {
      const res = parseContentResponse(await deps.sendToTab(tabId, { type: "GET_STATUS" }));
      if (!res?.ok) return null;
      const parsed = ActiveTabStatusSchema.safeParse(res.payload);
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async function activate(tabId: number, force = false) {
    const status = await probe(tabId);
    if (status) {
      activeTabId = tabId;
      perTab.set(tabId, { status, readingKey: perTab.get(tabId)?.readingKey ?? null });
      emitStatus(status, force);
    } else {
      activeTabId = null;
      emitStatus(NO_TAB_STATUS, force);
    }
  }

  async function activeTabOfFocusedWindow(): Promise<number | null> {
    try {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return tab?.id ?? null;
    } catch {
      return null;
    }
  }

  return {
    getActiveTabId: () => activeTabId,

    noteReport(tabId, tabActive, reason, status, readingKey) {
      const prev = perTab.get(tabId);
      perTab.set(tabId, { status, readingKey });
      if (reason !== "change" && tabActive) activeTabId = tabId;
      if (tabId !== activeTabId) return;
      emitStatus(status);
      if (status.platform && status.conversationKey !== null) {
        const changed = prev?.status.conversationKey !== status.conversationKey || prev.status.questionCount !== status.questionCount;
        if (changed && status.attached) {
          deps.emit({
            type: "CONVERSATION_UPDATED",
            platform: status.platform,
            conversationKey: status.conversationKey,
            questionCount: status.questionCount,
          });
        }
      }
      if (prev && prev.readingKey !== readingKey) deps.emit({ type: "READING_ANCHOR_UPDATED", messageKey: readingKey });
    },

    activate: (tabId) => activate(tabId),

    tabRemoved(tabId) {
      perTab.delete(tabId);
      if (tabId === activeTabId) {
        activeTabId = null;
        emitStatus(NO_TAB_STATUS);
      }
    },

    tabLoaded(tabId) {
      // The active tab finished loading: it may have navigated to an unsupported site.
      if (tabId === activeTabId) void activate(tabId);
    },

    async windowFocused(windowId) {
      if (windowId === chrome.windows.WINDOW_ID_NONE) return; // Chrome lost focus; keep the last state.
      try {
        const [tab] = await chrome.tabs.query({ active: true, windowId });
        if (tab?.id !== undefined) await activate(tab.id);
      } catch {
        /* window closed */
      }
    },

    async resolveTarget() {
      const id = await activeTabOfFocusedWindow();
      if (id === null) return null;
      if (id === activeTabId) return id;
      const status = await probe(id);
      if (!status) return null;
      activeTabId = id;
      perTab.set(id, { status, readingKey: null });
      return id;
    },

    async refreshAndEmit() {
      const id = await activeTabOfFocusedWindow();
      if (id === null) {
        activeTabId = null;
        emitStatus(NO_TAB_STATUS, true);
        return NO_TAB_STATUS;
      }
      await activate(id, true);
      return activeTabId === null ? NO_TAB_STATUS : (perTab.get(activeTabId)?.status ?? NO_TAB_STATUS);
    },
  };
}
