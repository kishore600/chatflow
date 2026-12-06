/**
 * In-memory ChatFlowBridge for design review (`pnpm vite` in a normal browser) and tests.
 * Installed by the entry points only when window.chatflow is undefined.
 */
import type { ActiveTabStatus, ConversationIndex, DesktopCommand } from "@chatflow/messaging";
import type { Bookmark } from "@chatflow/shared-types";
import {
  DEFAULT_DESKTOP_SETTINGS,
  DEFAULT_SHORTCUTS,
  type ChatFlowBridge,
  type CommandOutcome,
  type DesktopState,
  type Diagnostics,
  type MainSection,
  type ShortcutAction,
  type ShortcutBinding,
} from "../shared/bridge";

export interface MockOptions {
  /** Start with a paired, connected extension and an active ChatGPT tab. Default true. */
  connected?: boolean;
  onboardingComplete?: boolean;
  /** Simulate the extension accepting a pairing code a few seconds after startPairing. Default false. */
  autoPairAfterMs?: number | null;
  questions?: number;
  bookmarks?: boolean;
  /** Accelerators the fake OS refuses, to exercise conflict UI. */
  conflictingAccelerators?: string[];
}

export interface MockHandle {
  bridge: ChatFlowBridge;
  /** Current state snapshot. */
  state: () => DesktopState;
  /** Replace parts of the state and push to subscribers. */
  patch: (patch: Partial<DesktopState>) => void;
  patchTab: (patch: Partial<ActiveTabStatus>) => void;
  /** Commands received through sendCommand, in order. */
  commands: DesktopCommand[];
  /** Names of other bridge calls, with args. */
  calls: Array<{ name: string; args: unknown[] }>;
  /** Simulate the extension entering the pairing code. */
  completePairing: () => void;
  /** Simulate the extension entering a wrong code. */
  failPairing: () => void;
  /** The extension's bookmarks (the desktop state never holds them). */
  bookmarks: () => Bookmark[];
  disconnect: () => void;
  connect: () => void;
}

const QUESTION_LABELS = [
  "How do I center a div?",
  "What is the difference between flexbox and grid?",
  "Explain event delegation in JavaScript",
  "Write a debounce function in TypeScript",
  "Why does my useEffect run twice in development?",
  "Summarize the CAP theorem in plain language",
  "What are good names for a local-first note app?",
  "Compare SQLite and Postgres for a desktop app",
  "How do I sign an Electron app on macOS?",
  "Give me a checklist for accessible forms",
];

function makeIndex(count: number, activeKey: string | null): ConversationIndex {
  const questions = Array.from({ length: count }, (_, i) => ({
    key: `q-${i}`,
    ordinal: i,
    label: QUESTION_LABELS[i % QUESTION_LABELS.length]! + (i >= QUESTION_LABELS.length ? ` (${Math.floor(i / QUESTION_LABELS.length) + 1})` : ""),
  }));
  return { platform: "chatgpt", conversationKey: "c-demo-1", title: "Frontend questions", questions, activeKey: activeKey ?? questions[count - 1]?.key ?? null };
}

export function createMockBridge(opts: MockOptions = {}): MockHandle {
  const connected = opts.connected ?? true;
  const questionCount = opts.questions ?? 6;
  const now = Date.now();
  const listeners = new Set<(s: DesktopState) => void>();
  const commands: DesktopCommand[] = [];
  const calls: MockHandle["calls"] = [];
  let activeKey: string | null = null;
  let pairingTimer: ReturnType<typeof setTimeout> | null = null;
  let nextId = 1;

  const bindings = (overrides: Partial<Record<ShortcutAction, string>> = {}): ShortcutBinding[] =>
    (Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[]).map((action) => {
      const accelerator = overrides[action] ?? DEFAULT_SHORTCUTS[action];
      const conflict = opts.conflictingAccelerators?.includes(accelerator) ?? false;
      return conflict
        ? { action, accelerator, registered: false, error: "Another application is using this shortcut." }
        : { action, accelerator, registered: true };
    });

  const tab: ActiveTabStatus = {
    platform: "chatgpt",
    adapterStatus: "ready",
    adapterVersion: "1.0.0",
    attached: true,
    mode: "lock",
    followPaused: false,
    questionCount,
    conversationKey: "c-demo-1",
    conversationTitle: "Frontend questions",
    navigatorVisible: false,
    issues: [],
  };

  const sampleBookmarks: Bookmark[] =
    opts.bookmarks === false
      ? []
      : [
          { id: "b1", kind: "question", platform: "chatgpt", conversationKey: "c-demo-1", messageKey: "q-1", title: "Flexbox vs grid", label: QUESTION_LABELS[1], note: "Revisit before the layout refactor", createdAt: now - 3_600_000 },
          { id: "b2", kind: "anchor", platform: "chatgpt", conversationKey: "c-demo-1", messageKey: "q-4", label: "useEffect twice", createdAt: now - 7_200_000 },
          { id: "b3", kind: "answer", platform: "claude", conversationKey: "c-other-9", messageKey: "m-3", title: "SQLite pragma tips", createdAt: now - 86_400_000 },
        ];

  // Stands in for the extension's own bookmark storage.
  let extensionBookmarks: Bookmark[] = connected ? sampleBookmarks : [];

  let state: DesktopState = {
    appVersion: "0.1.0-mock",
    platform: "darwin",
    server: { state: "listening", port: 47615 },
    pairing: null,
    pairingNotice: null,
    devices: connected ? [{ id: "d1", name: "Chrome on this Mac", extensionId: "abcdefghijklmnopabcdefghijklmnop", pairedAt: now - 86_400_000, lastSeenAt: now, connected: true }] : [],
    connected,
    activeTab: connected ? tab : null,
    bookmarkCount: connected ? extensionBookmarks.length : null,
    bookmarksRevision: 0,
    shortcuts: bindings(),
    settings: { ...DEFAULT_DESKTOP_SETTINGS, onboardingComplete: opts.onboardingComplete ?? true },
  };

  const emit = () => {
    for (const l of [...listeners]) l(state);
  };
  const set = (next: DesktopState) => {
    state = next;
    emit();
  };
  const patch = (p: Partial<DesktopState>) => set({ ...state, ...p });
  const patchTab = (p: Partial<ActiveTabStatus>) => {
    if (state.activeTab) patch({ activeTab: { ...state.activeTab, ...p } });
  };
  const log = (name: string, ...args: unknown[]) => calls.push({ name, args });
  /** What BOOKMARKS_CHANGED does in main: a count and a nudge, never the list. */
  const setExtensionBookmarks = (next: Bookmark[]) => {
    extensionBookmarks = next;
    patch({ bookmarkCount: next.length, bookmarksRevision: state.bookmarksRevision + 1 });
  };

  const fail = (code: "no-supported-tab" | "not-connected" | "not-found", message: string): CommandOutcome<never> => ({ ok: false, error: { code, message } });

  const guard = (): CommandOutcome<never> | null => {
    if (!state.connected) return fail("not-connected", "Not connected");
    if (!state.activeTab || state.activeTab.platform === null) return fail("no-supported-tab", "No supported tab");
    return null;
  };

  const sendCommand = async (command: DesktopCommand): Promise<CommandOutcome> => {
    commands.push(command);
    const blocked = guard();
    if (blocked) return blocked;
    const t = state.activeTab!;
    switch (command.type) {
      case "SET_READING_MODE":
        patchTab({ mode: command.mode, followPaused: false });
        return { ok: true, payload: state.activeTab };
      case "TOGGLE_READING_LOCK":
        patchTab({ mode: t.mode === "lock" ? "manual" : "lock" });
        return { ok: true, payload: state.activeTab };
      case "JUMP_TO_LATEST":
        activeKey = null;
        patchTab({ followPaused: false });
        return { ok: true, payload: state.activeTab };
      case "TOGGLE_NAVIGATOR":
        patchTab({ navigatorVisible: !t.navigatorVisible });
        return { ok: true, payload: state.activeTab };
      case "JUMP_TO_MESSAGE":
        activeKey = command.messageKey;
        return { ok: true, payload: t };
      case "PREVIOUS_QUESTION":
      case "NEXT_QUESTION": {
        const i = Number((activeKey ?? `q-${t.questionCount - 1}`).slice(2));
        const j = Math.min(t.questionCount - 1, Math.max(0, i + (command.type === "NEXT_QUESTION" ? 1 : -1)));
        activeKey = `q-${j}`;
        return { ok: true, payload: t };
      }
      case "BOOKMARK_CURRENT": {
        const b: Bookmark = { id: `b-new-${nextId++}`, kind: "question", platform: "chatgpt", conversationKey: t.conversationKey ?? "c-demo-1", messageKey: activeKey ?? "q-0", label: "New bookmark", createdAt: Date.now() };
        setExtensionBookmarks([b, ...extensionBookmarks]);
        return { ok: true, payload: b };
      }
      case "UPDATE_BOOKMARK": {
        const existing = extensionBookmarks.find((b) => b.id === command.bookmarkId);
        if (!existing) return fail("not-found", "Bookmark not found");
        const updated = { ...existing, ...(command.title !== undefined && { title: command.title }), ...(command.note !== undefined && { note: command.note }), updatedAt: Date.now() };
        setExtensionBookmarks(extensionBookmarks.map((b) => (b.id === updated.id ? updated : b)));
        return { ok: true, payload: updated };
      }
      case "DELETE_BOOKMARK": {
        const had = extensionBookmarks.some((b) => b.id === command.bookmarkId);
        setExtensionBookmarks(extensionBookmarks.filter((b) => b.id !== command.bookmarkId));
        return { ok: true, payload: { deleted: had } };
      }
      case "FOCUS_COMPOSER":
        return { ok: true, payload: { focused: true } };
      case "LIST_BOOKMARKS":
        return { ok: true, payload: [...extensionBookmarks] };
      case "GET_CONVERSATION_INDEX":
        return { ok: true, payload: makeIndex(t.questionCount, activeKey) };
      default:
        return { ok: true, payload: t };
    }
  };

  const completePairing = () => {
    if (pairingTimer) clearTimeout(pairingTimer);
    pairingTimer = null;
    if (!extensionBookmarks.length) extensionBookmarks = sampleBookmarks;
    patch({
      pairing: null,
      pairingNotice: { kind: "paired", clientName: "Chrome on this Mac", at: Date.now() },
      connected: true,
      devices: [...state.devices, { id: `d${nextId++}`, name: "Chrome on this Mac", extensionId: "abcdefghijklmnopabcdefghijklmnop", pairedAt: Date.now(), lastSeenAt: Date.now(), connected: true }],
      activeTab: state.activeTab ?? tab,
      bookmarkCount: extensionBookmarks.length,
      bookmarksRevision: state.bookmarksRevision + 1,
    });
  };

  const failPairing = () => patch({ pairingNotice: { kind: "code-mismatch", at: Date.now() } });

  const bridge: ChatFlowBridge = {
    getState: async () => state,
    onState(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    sendCommand,
    async getConversationIndex() {
      log("getConversationIndex");
      const blocked = guard();
      if (blocked) return blocked;
      return { ok: true, payload: makeIndex(state.activeTab!.questionCount, activeKey) };
    },
    async listBookmarks() {
      log("listBookmarks");
      if (!state.connected) return fail("not-connected", "Not connected");
      return { ok: true, payload: [...extensionBookmarks] };
    },
    async setReadingMode(mode) {
      log("setReadingMode", mode);
      const r = await sendCommand({ type: "SET_READING_MODE", mode });
      return r as CommandOutcome<ActiveTabStatus>;
    },
    async startPairing() {
      log("startPairing");
      const pairing = { code: Array.from({ length: 12 }, () => "0123456789ABCDEFGHJKMNPQRSTVWXYZ"[Math.floor(Math.random() * 32)]).join(""), expiresAt: Date.now() + 5 * 60_000 };
      patch({ pairing, pairingNotice: null });
      if (opts.autoPairAfterMs != null) pairingTimer = setTimeout(completePairing, opts.autoPairAfterMs);
      return pairing;
    },
    async cancelPairing() {
      log("cancelPairing");
      if (pairingTimer) clearTimeout(pairingTimer);
      pairingTimer = null;
      patch({ pairing: null });
    },
    async unpairDevice(id) {
      log("unpairDevice", id);
      const devices = state.devices.filter((d) => d.id !== id);
      const stillConnected = devices.some((d) => d.connected);
      patch({ devices, connected: stillConnected, ...(!stillConnected && { activeTab: null, bookmarkCount: null }) });
    },
    async updateSettings(p) {
      log("updateSettings", p);
      set({ ...state, settings: { ...state.settings, ...p } });
      return state.settings;
    },
    async setShortcut(action, accelerator) {
      log("setShortcut", action, accelerator);
      const conflict = opts.conflictingAccelerators?.includes(accelerator) ?? false;
      const binding: ShortcutBinding = conflict
        ? { action, accelerator, registered: false, error: "Another application is using this shortcut." }
        : { action, accelerator, registered: true };
      patch({ shortcuts: state.shortcuts.map((b) => (b.action === action ? binding : b)) });
      return binding;
    },
    async resetShortcuts() {
      log("resetShortcuts");
      patch({ shortcuts: bindings() });
      return state.shortcuts;
    },
    async exportData() {
      log("exportData");
      return { saved: true, path: "~/Documents/chatflow-export.json" };
    },
    async deleteAllData() {
      log("deleteAllData");
      set({ ...state, devices: [], connected: false, activeTab: null, bookmarkCount: null, pairing: null, pairingNotice: null, settings: { ...DEFAULT_DESKTOP_SETTINGS } });
      return { deleted: true };
    },
    async getDiagnostics(): Promise<Diagnostics> {
      log("getDiagnostics");
      return {
        appVersion: state.appVersion,
        electronVersion: "45.0.0-mock",
        chromeVersion: "140.0.0.0",
        os: "macOS (mock)",
        serverState: state.server,
        pairedDeviceCount: state.devices.length,
        connected: state.connected,
        activeTab: state.activeTab
          ? { platform: state.activeTab.platform, adapterStatus: state.activeTab.adapterStatus, adapterVersion: state.activeTab.adapterVersion, attached: state.activeTab.attached, mode: state.activeTab.mode, issues: state.activeTab.issues }
          : null,
        shortcuts: state.shortcuts,
        dataDirectory: "~/Library/Application Support/ChatFlow",
        keyProtection: "os-keychain",
        recentErrors: [],
      };
    },
    panel: {
      async toggle() {
        log("panel.toggle");
        set({ ...state, settings: { ...state.settings, panelVisible: !state.settings.panelVisible } });
      },
      async hide() {
        log("panel.hide");
        set({ ...state, settings: { ...state.settings, panelVisible: false } });
      },
      async setCollapsed(collapsed) {
        log("panel.setCollapsed", collapsed);
        set({ ...state, settings: { ...state.settings, panelCollapsed: collapsed } });
      },
    },
    async openMainWindow(section?: MainSection) {
      log("openMainWindow", section);
      if (section && typeof window !== "undefined") window.location.hash = section;
    },
  };

  return {
    bridge,
    state: () => state,
    patch,
    patchTab,
    commands,
    calls,
    completePairing,
    failPairing,
    bookmarks: () => extensionBookmarks,
    connect: () => patch({ connected: true, activeTab: state.activeTab ?? tab }),
    disconnect: () => patch({ connected: false }),
  };
}

/** Installs a mock on window when the real preload bridge is absent. Auto-pairs after 6 s for demos. */
export function installMockBridge(opts: MockOptions = { connected: false, onboardingComplete: false, autoPairAfterMs: 6000 }): MockHandle {
  const handle = createMockBridge(opts);
  window.chatflow = handle.bridge;
  (window as unknown as { __chatflowMock?: MockHandle }).__chatflowMock = handle;
  return handle;
}
