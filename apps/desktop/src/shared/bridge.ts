/**
 * Contract between the Electron main process and the renderers (main window + floating panel).
 * The preload script exposes exactly `window.chatflow: ChatFlowBridge` via contextBridge.
 * Renderers have no Node access (contextIsolation on, nodeIntegration off, sandbox on).
 * Main validates every IPC payload; renderers are not trusted to send well-formed data.
 */
import type { ActiveTabStatus, CommandErrorCode, ConversationIndex, DesktopCommand } from "@chatflow/messaging";
import type { Bookmark, ReadingMode } from "@chatflow/shared-types";

export type ShortcutAction =
  | "toggle-reading-lock"
  | "toggle-navigator"
  | "jump-to-latest"
  | "previous-question"
  | "next-question"
  | "bookmark-current"
  | "toggle-panel";

/** Electron accelerator strings (https://www.electronjs.org/docs/latest/api/accelerator). */
export const DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  "toggle-reading-lock": "Alt+Shift+L",
  "toggle-navigator": "Alt+Shift+N",
  "jump-to-latest": "Alt+Shift+J",
  "previous-question": "Alt+Shift+Up",
  "next-question": "Alt+Shift+Down",
  "bookmark-current": "Alt+Shift+B",
  "toggle-panel": "Alt+Shift+Space",
};

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  "toggle-reading-lock": "Toggle Reading Lock",
  "toggle-navigator": "Show/hide in-page navigator",
  "jump-to-latest": "Jump to latest",
  "previous-question": "Previous question",
  "next-question": "Next question",
  "bookmark-current": "Bookmark current message",
  "toggle-panel": "Show/hide floating panel",
};

export interface ShortcutBinding {
  action: ShortcutAction;
  accelerator: string;
  /** False when the OS or another app owns the accelerator. */
  registered: boolean;
  error?: string;
}

export type Theme = "system" | "light" | "dark";

export interface DesktopSettings {
  panelVisible: boolean;
  panelAlwaysOnTop: boolean;
  panelCollapsed: boolean;
  launchAtLogin: boolean;
  startMinimized: boolean;
  theme: Theme;
  shortcuts: Record<ShortcutAction, string>;
  onboardingComplete: boolean;
}

export const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  panelVisible: true,
  panelAlwaysOnTop: true,
  panelCollapsed: false,
  launchAtLogin: false,
  startMinimized: false,
  theme: "system",
  shortcuts: DEFAULT_SHORTCUTS,
  onboardingComplete: false,
};

export interface PairedDevice {
  id: string;
  name: string;
  extensionId: string;
  pairedAt: number;
  lastSeenAt: number | null;
  connected: boolean;
}

/** How paired devices' keys are stored on this computer. */
export type KeyProtection = "os-keychain" | "plain";

/** Result of the latest pairing attempt, for the Pairing view. Cleared when a new code is shown. */
export type PairingNotice =
  | { kind: "code-mismatch"; at: number }
  | { kind: "too-many-attempts"; at: number }
  | { kind: "paired"; clientName: string; at: number };

export interface DesktopState {
  appVersion: string;
  platform: "darwin" | "win32" | "linux";
  server: { state: "listening" | "error" | "stopped"; port: number | null; error?: string };
  /** Present while a pairing code is being shown. */
  pairing: { code: string; expiresAt: number } | null;
  pairingNotice: PairingNotice | null;
  devices: PairedDevice[];
  /** True when at least one paired extension is connected and authenticated. */
  connected: boolean;
  activeTab: ActiveTabStatus | null;
  /**
   * Bookmarks live only in the extension. The desktop keeps no copy: the Bookmarks view asks with
   * LIST_BOOKMARKS (bridge.listBookmarks) and holds the list in memory while it is open.
   * Last count the extension reported, or null when unknown.
   */
  bookmarkCount: number | null;
  /** Bumped whenever the extension reports a bookmark change; an open Bookmarks view re-fetches. */
  bookmarksRevision: number;
  shortcuts: ShortcutBinding[];
  settings: DesktopSettings;
}

export type CommandOutcome<T = unknown> =
  | { ok: true; payload: T }
  | { ok: false; error: { code: CommandErrorCode | "not-connected"; message: string } };

export type MainSection = "overview" | "active-tab" | "navigator" | "bookmarks" | "settings" | "help";

/** No conversation text. Safe to copy into a bug report. */
export interface Diagnostics {
  appVersion: string;
  electronVersion: string;
  chromeVersion: string;
  os: string;
  serverState: DesktopState["server"];
  pairedDeviceCount: number;
  connected: boolean;
  activeTab: Pick<ActiveTabStatus, "platform" | "adapterStatus" | "adapterVersion" | "attached" | "mode" | "issues"> | null;
  shortcuts: ShortcutBinding[];
  dataDirectory: string;
  /** "plain" when the OS keychain was unavailable and device keys are stored unencrypted. */
  keyProtection: KeyProtection;
  recentErrors: string[];
}

export interface ChatFlowBridge {
  getState(): Promise<DesktopState>;
  /** Pushed by main whenever any part of DesktopState changes. Returns an unsubscribe fn. */
  onState(callback: (state: DesktopState) => void): () => void;

  /** Forwarded to the paired extension's active supported tab. */
  sendCommand(command: DesktopCommand): Promise<CommandOutcome>;
  /** Shorthand used by the desktop navigator. */
  getConversationIndex(): Promise<CommandOutcome<ConversationIndex | null>>;
  /** Asks the extension for its bookmarks (LIST_BOOKMARKS). Nothing is stored on the desktop. */
  listBookmarks(): Promise<CommandOutcome<Bookmark[]>>;
  setReadingMode(mode: ReadingMode): Promise<CommandOutcome<ActiveTabStatus>>;

  startPairing(): Promise<{ code: string; expiresAt: number }>;
  cancelPairing(): Promise<void>;
  unpairDevice(deviceId: string): Promise<void>;

  updateSettings(patch: Partial<Omit<DesktopSettings, "shortcuts">>): Promise<DesktopSettings>;
  /** Validates and re-registers; result says whether the OS accepted it. */
  setShortcut(action: ShortcutAction, accelerator: string): Promise<ShortcutBinding>;
  resetShortcuts(): Promise<ShortcutBinding[]>;

  /** Opens a save dialog in main; writes JSON of desktop settings and paired devices (no keys). */
  exportData(): Promise<{ saved: boolean; path?: string }>;
  /** Asks for native confirmation in main, then deletes desktop data and unpairs all devices. */
  deleteAllData(): Promise<{ deleted: boolean }>;

  getDiagnostics(): Promise<Diagnostics>;

  panel: {
    toggle(): Promise<void>;
    hide(): Promise<void>;
    setCollapsed(collapsed: boolean): Promise<void>;
  };
  openMainWindow(section?: MainSection): Promise<void>;
}

/** IPC channel names. invoke = renderer → main request/response; push = main → renderer. */
export const IPC = {
  getState: "chatflow:get-state",
  state: "chatflow:state",
  sendCommand: "chatflow:send-command",
  startPairing: "chatflow:start-pairing",
  cancelPairing: "chatflow:cancel-pairing",
  unpairDevice: "chatflow:unpair-device",
  updateSettings: "chatflow:update-settings",
  setShortcut: "chatflow:set-shortcut",
  resetShortcuts: "chatflow:reset-shortcuts",
  exportData: "chatflow:export-data",
  deleteAllData: "chatflow:delete-all-data",
  getDiagnostics: "chatflow:get-diagnostics",
  panelToggle: "chatflow:panel-toggle",
  panelHide: "chatflow:panel-hide",
  panelSetCollapsed: "chatflow:panel-set-collapsed",
  openMainWindow: "chatflow:open-main-window",
} as const;

declare global {
  interface Window {
    chatflow: ChatFlowBridge;
  }
}
