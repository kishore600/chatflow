// Composition of storage, local service, state hub, windows, tray, shortcuts and updates.
// Every renderer-facing operation lives here; ipc.ts only validates and forwards.
import { writeFile } from "node:fs/promises";
import { release, type as osType } from "node:os";
import { app, dialog, globalShortcut, nativeTheme } from "electron";
import type { ActiveTabStatus, DesktopCommand, ExtensionEvent } from "@chatflow/messaging";
import type { Bookmark, ReadingMode } from "@chatflow/shared-types";
import {
  DEFAULT_SHORTCUTS,
  IPC,
  SHORTCUT_LABELS,
  type CommandOutcome,
  type DesktopSettings,
  type DesktopState,
  type Diagnostics,
  type MainSection,
  type PairedDevice,
  type ShortcutAction,
  type ShortcutBinding,
} from "../../shared/bridge";
import { buildDiagnostics, buildExport } from "../data-export";
import type { ErrorLog } from "../error-log";
import type { RendererLocation } from "../renderer-urls";
import { LocalService, type PairingResult } from "../service/local-service";
import { applySettingsPatch, defaultSettings, type SettingsPatch } from "../settings";
import { ShortcutManager, SHORTCUT_COMMANDS, findConflict, validateAccelerator, type Platform } from "../shortcuts";
import { StateHub } from "../state-hub";
import type { Storage } from "../storage";
import { TrayController, installAppMenu } from "./tray";
import { Updater } from "./updater";
import { WindowManager } from "./windows";

export interface ControllerOptions {
  storage: Storage;
  errorLog: ErrorLog;
  loc: RendererLocation;
  preloadPath: string;
  resourcesDir: string;
  ports: number[];
  launchedAtLogin: boolean;
  /** Extension ids accepted besides the pinned one (development builds only; see env.ts). */
  extraExtensionIds: string[];
  /**
   * Asks the user to confirm "Delete all data". Default: a native dialog with Cancel as the
   * default button. The desktop e2e injects one that always confirms (unpackaged builds only).
   */
  confirmDeleteAll?: (parent: Electron.BrowserWindow | null) => Promise<boolean>;
}

async function confirmDeleteAllWithDialog(parent: Electron.BrowserWindow | null): Promise<boolean> {
  const options: Electron.MessageBoxOptions = {
    type: "warning",
    title: "Delete all ChatFlow data",
    message: "Delete all ChatFlow data on this computer?",
    detail:
      "This removes your settings, window positions and error log, and unpairs every Chrome extension. " +
      "Bookmarks stay in the extension. This can't be undone.",
    buttons: ["Cancel", "Delete everything"],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
  const result = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
  return result.response === 1;
}

/** Commands whose RESULT payload is the new ActiveTabStatus. */
const STATUS_RESULTS = new Set<DesktopCommand["type"]>([
  "GET_STATUS",
  "SET_READING_MODE",
  "TOGGLE_READING_LOCK",
  "JUMP_TO_LATEST",
  "TOGGLE_NAVIGATOR",
  "PREVIOUS_QUESTION",
  "NEXT_QUESTION",
  "JUMP_TO_MESSAGE",
  "JUMP_TO_BOOKMARK",
]);
const BOOKMARK_MUTATIONS = new Set<DesktopCommand["type"]>(["BOOKMARK_CURRENT", "UPDATE_BOOKMARK", "DELETE_BOOKMARK"]);
const MAX_BOOKMARK_COUNT = 100_000;

export class Controller {
  readonly hub: StateHub;
  readonly windows: WindowManager;
  readonly service: LocalService;
  private readonly shortcuts: ShortcutManager;
  private readonly updater: Updater;
  private readonly tray: TrayController;
  private readonly platform: Platform;
  private settings: DesktopSettings;
  private wasConnected = false;

  constructor(private readonly opts: ControllerOptions) {
    const { storage } = opts;
    this.platform = (["darwin", "win32"].includes(process.platform) ? process.platform : "linux") as Platform;
    this.settings = storage.getSettings();
    const log = (source: string, err: unknown) => opts.errorLog.record(source, err);

    this.hub = new StateHub({
      appVersion: app.getVersion(),
      platform: this.platform,
      server: { state: "stopped", port: null },
      pairing: null,
      pairingNotice: null,
      devices: [],
      connected: false,
      activeTab: null,
      bookmarkCount: null,
      bookmarksRevision: 0,
      shortcuts: [],
      settings: this.settings,
    });

    this.service = new LocalService({
      store: storage,
      ports: opts.ports,
      desktopName: `ChatFlow on ${this.platform === "darwin" ? "Mac" : this.platform === "win32" ? "Windows" : "Linux"}`,
      desktopVersion: app.getVersion(),
      extraExtensionIds: opts.extraExtensionIds,
      hooks: {
        onPairingChanged: (pairing) => this.hub.update({ pairing }),
        onPairingResult: (result) => this.onPairingResult(result),
        onDevicesChanged: () => this.refreshDevices(),
        onConnectionChanged: () => this.onConnectionChanged(),
        onEvent: (_deviceId, event) => this.onExtensionEvent(event),
        onError: (message) => log("service", new Error(message)),
      },
    });

    this.windows = new WindowManager({
      storage,
      loc: opts.loc,
      preloadPath: opts.preloadPath,
      platform: process.platform,
      log,
    });

    this.shortcuts = new ShortcutManager(globalShortcut, this.platform, (action) => this.onShortcut(action));
    this.updater = new Updater(log, () => this.windows.main);
    this.tray = new TrayController(opts.resourcesDir, process.platform, {
      togglePanel: () => this.togglePanel(),
      openMain: (section) => this.openMainWindow(section),
      setReadingMode: (mode) => void this.setReadingMode(mode),
      jumpToLatest: () => void this.sendCommand({ type: "JUMP_TO_LATEST" }),
      pair: () => {
        this.startPairing();
        this.openMainWindow("overview");
      },
      checkForUpdates: () => void this.updater.check(),
      quit: () => app.quit(),
    });
  }

  async start(): Promise<void> {
    const s = this.settings;
    nativeTheme.themeSource = s.theme;
    // Only touch the OS login-item registration when it disagrees with the setting.
    if (this.platform !== "linux" && app.getLoginItemSettings().openAtLogin !== s.launchAtLogin) {
      this.applyLoginItem(s.launchAtLogin);
    }
    installAppMenu(process.platform, {
      openMain: (section) => this.openMainWindow(section),
      checkForUpdates: () => void this.updater.check(),
    });

    this.hub.subscribe((state) => {
      for (const win of this.windows.windows()) {
        if (!win.webContents.isDestroyed()) win.webContents.send(IPC.state, state);
      }
      this.tray.update(state, this.windows.isPanelVisible());
    });

    this.hub.update({ shortcuts: this.shortcuts.apply(s.shortcuts) });
    this.refreshDevices();

    try {
      const port = await this.service.start();
      this.hub.update({ server: { state: "listening", port } });
    } catch (err) {
      this.opts.errorLog.record("service", err);
      this.hub.update({
        server: { state: "error", port: null, error: "Couldn't open the local connection port. Is another copy of ChatFlow running?" },
      });
    }

    this.windows.watchDisplays();
    const panel = this.windows.createPanel({
      visible: s.panelVisible,
      alwaysOnTop: s.panelAlwaysOnTop,
      collapsed: s.panelCollapsed,
    });
    // Keep tray label + settings in sync if the OS hides/shows the panel.
    panel.on("show", () => this.tray.update(this.hub.get(), true));
    panel.on("hide", () => this.tray.update(this.hub.get(), false));

    const showMain = !s.onboardingComplete || !(this.opts.launchedAtLogin && s.startMinimized);
    this.windows.createMain(showMain);
    this.tray.create(this.hub.get(), s.panelVisible);
  }

  async shutdown(): Promise<void> {
    this.windows.setQuitting();
    this.shortcuts.unregisterAll();
    this.windows.dispose();
    this.tray.destroy();
    this.hub.dispose();
    await this.service.stop().catch(() => undefined);
  }

  getState(): DesktopState {
    return this.hub.get();
  }

  // ---- extension -------------------------------------------------------------------

  private refreshDevices(): void {
    const connectedIds = new Set(this.service.connectedDeviceIds());
    const devices: PairedDevice[] = this.opts.storage
      .listDevices()
      .filter((d) => !d.revoked)
      .map((d) => ({
        id: d.id,
        name: d.name,
        extensionId: d.extensionId,
        pairedAt: d.pairedAt,
        lastSeenAt: d.lastSeenAt,
        connected: connectedIds.has(d.id),
      }));
    const connected = connectedIds.size > 0;
    this.hub.update((st) => ({
      devices,
      connected,
      activeTab: connected ? st.activeTab : null,
      bookmarkCount: connected ? st.bookmarkCount : null,
    }));
  }

  private onConnectionChanged(): void {
    this.refreshDevices();
    const connected = this.service.connectedDeviceIds().length > 0;
    if (connected && !this.wasConnected) {
      // The extension also sends STATUS on connect; asking is cheap and covers older clients.
      void this.sendCommand({ type: "GET_STATUS" });
      // An open Bookmarks view re-fetches.
      this.bumpBookmarks();
    }
    this.wasConnected = connected;
  }

  private onPairingResult(result: PairingResult): void {
    const at = Date.now();
    this.hub.update({
      pairingNotice: result.ok
        ? { kind: "paired", clientName: result.clientName, at }
        : result.reason === "too-many-attempts"
          ? { kind: "too-many-attempts", at }
          : { kind: "code-mismatch", at },
    });
  }

  /** Nothing is stored: just tell an open Bookmarks view to ask again. */
  private bumpBookmarks(count?: number): void {
    this.hub.update((st) => ({
      bookmarksRevision: st.bookmarksRevision + 1,
      ...(count !== undefined ? { bookmarkCount: Math.min(count, MAX_BOOKMARK_COUNT) } : {}),
    }));
  }

  private onExtensionEvent(event: ExtensionEvent): void {
    switch (event.type) {
      case "STATUS":
        this.hub.update({ activeTab: event.status });
        break;
      case "BOOKMARKS_CHANGED":
        this.bumpBookmarks(event.count);
        break;
      case "CONVERSATION_UPDATED":
        // Push so the navigator re-fetches the index; keep the count current.
        this.hub.update((st) =>
          st.activeTab && st.activeTab.conversationKey === event.conversationKey && st.activeTab.platform === event.platform
            ? { activeTab: { ...st.activeTab, questionCount: Math.min(event.questionCount, 100_000) } }
            : {},
        );
        break;
      case "READING_ANCHOR_UPDATED":
        break;
    }
  }

  async sendCommand(command: DesktopCommand): Promise<CommandOutcome> {
    const outcome = await this.service.sendCommand(command);
    if (outcome.ok) {
      if (STATUS_RESULTS.has(command.type)) {
        this.hub.update({ activeTab: outcome.payload as ActiveTabStatus });
      } else if (command.type === "LIST_BOOKMARKS") {
        // The list goes back to the renderer that asked; only its size is kept.
        this.hub.update({ bookmarkCount: Math.min((outcome.payload as Bookmark[]).length, MAX_BOOKMARK_COUNT) });
      } else if (BOOKMARK_MUTATIONS.has(command.type)) {
        // The extension normally follows up with BOOKMARKS_CHANGED; nudge an open view anyway.
        this.bumpBookmarks();
      }
    }
    // The renderer reads command effects from state pushes.
    this.hub.update({});
    return outcome;
  }

  setReadingMode(mode: ReadingMode): Promise<CommandOutcome> {
    return this.sendCommand({ type: "SET_READING_MODE", mode });
  }

  startPairing(): { code: string; expiresAt: number } {
    this.hub.update({ pairingNotice: null });
    return this.service.startPairing();
  }

  cancelPairing(): void {
    this.service.cancelPairing();
  }

  unpairDevice(deviceId: string): void {
    this.service.unpair(deviceId);
  }

  // ---- settings ----------------------------------------------------------------------

  private saveSettings(next: DesktopSettings): void {
    this.settings = next;
    this.opts.storage.saveSettings(next);
    this.hub.update({ settings: next });
  }

  private applyLoginItem(enabled: boolean): void {
    if (this.platform === "linux") return;
    try {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        ...(this.platform === "win32" ? { args: ["--launched-at-login"] } : {}),
      });
    } catch (err) {
      this.opts.errorLog.record("login-item", err);
    }
  }

  updateSettings(patch: SettingsPatch): DesktopSettings {
    const prev = this.settings;
    const next = applySettingsPatch(prev, patch);
    this.saveSettings(next);
    if (next.theme !== prev.theme) nativeTheme.themeSource = next.theme;
    if (next.launchAtLogin !== prev.launchAtLogin) this.applyLoginItem(next.launchAtLogin);
    if (next.panelAlwaysOnTop !== prev.panelAlwaysOnTop) this.windows.setPanelAlwaysOnTop(next.panelAlwaysOnTop);
    if (next.panelCollapsed !== prev.panelCollapsed) this.windows.setPanelCollapsed(next.panelCollapsed);
    if (next.panelVisible !== prev.panelVisible) {
      if (next.panelVisible) this.windows.showPanel();
      else this.windows.hidePanel();
    }
    return next;
  }

  togglePanel(): void {
    this.updateSettings({ panelVisible: !this.windows.isPanelVisible() });
    // If the persisted flag and the real window disagreed, make the window match.
    if (this.settings.panelVisible) this.windows.showPanel();
    else this.windows.hidePanel();
  }

  hidePanel(): void {
    this.updateSettings({ panelVisible: false });
  }

  setPanelCollapsed(collapsed: boolean): void {
    this.updateSettings({ panelCollapsed: collapsed });
  }

  openMainWindow(section?: MainSection): void {
    this.windows.showMain(section);
  }

  // ---- shortcuts ---------------------------------------------------------------------

  private onShortcut(action: ShortcutAction): void {
    if (action === "toggle-panel") {
      this.togglePanel();
      return;
    }
    void this.sendCommand(SHORTCUT_COMMANDS[action]);
  }

  setShortcut(action: ShortcutAction, accelerator: string): ShortcutBinding {
    const trimmed = accelerator.trim();
    let canonical = "";
    if (trimmed !== "") {
      const check = validateAccelerator(trimmed, this.platform);
      if (!check.ok) {
        this.hub.update({});
        return { action, accelerator: trimmed, registered: false, error: check.error };
      }
      const conflict = findConflict(this.settings.shortcuts, action, check.accelerator, this.platform);
      if (conflict) {
        this.hub.update({});
        return {
          action,
          accelerator: check.accelerator,
          registered: false,
          error: `Already used by "${SHORTCUT_LABELS[conflict]}"`,
        };
      }
      canonical = check.accelerator;
    }
    this.saveSettings({ ...this.settings, shortcuts: { ...this.settings.shortcuts, [action]: canonical } });
    const bindings = this.shortcuts.apply(this.settings.shortcuts);
    this.hub.update({ shortcuts: bindings });
    return bindings.find((b) => b.action === action)!;
  }

  resetShortcuts(): ShortcutBinding[] {
    this.saveSettings({ ...this.settings, shortcuts: { ...DEFAULT_SHORTCUTS } });
    const bindings = this.shortcuts.apply(this.settings.shortcuts);
    this.hub.update({ shortcuts: bindings });
    return bindings;
  }

  // ---- data --------------------------------------------------------------------------

  async exportData(): Promise<{ saved: boolean; path?: string }> {
    const date = new Date().toISOString().slice(0, 10);
    const options: Electron.SaveDialogOptions = {
      title: "Export ChatFlow data",
      defaultPath: `chatflow-export-${date}.json`,
      filters: [{ name: "JSON", extensions: ["json"] }],
    };
    const parent = this.windows.main;
    const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return { saved: false };
    const data = buildExport({
      appVersion: app.getVersion(),
      settings: this.settings,
      devices: this.opts.storage.listDevices(),
    });
    await writeFile(result.filePath, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    return { saved: true, path: result.filePath };
  }

  async deleteAllData(): Promise<{ deleted: boolean }> {
    const confirm = this.opts.confirmDeleteAll ?? confirmDeleteAllWithDialog;
    const parent = this.windows.main && !this.windows.main.isDestroyed() ? this.windows.main : null;
    if (!(await confirm(parent))) return { deleted: false };
    this.service.unpairAll();
    this.service.cancelPairing();
    this.opts.storage.deleteAll();
    this.opts.errorLog.clear();
    const prev = this.settings;
    const next = defaultSettings();
    this.saveSettings(next);
    if (prev.launchAtLogin) this.applyLoginItem(false);
    nativeTheme.themeSource = next.theme;
    this.windows.setPanelAlwaysOnTop(next.panelAlwaysOnTop);
    this.windows.setPanelCollapsed(next.panelCollapsed);
    if (next.panelVisible) this.windows.showPanel();
    else this.windows.hidePanel();
    this.hub.update({
      pairing: null,
      pairingNotice: null,
      devices: [],
      connected: false,
      activeTab: null,
      bookmarkCount: null,
      bookmarksRevision: this.hub.get().bookmarksRevision + 1,
      shortcuts: this.shortcuts.apply(next.shortcuts),
      settings: next,
    });
    return { deleted: true };
  }

  getDiagnostics(): Diagnostics {
    let recentErrors: string[] = [];
    try {
      recentErrors = this.opts.storage.recentErrors(20);
    } catch {
      // DB unavailable.
    }
    return buildDiagnostics(this.hub.get(), {
      electronVersion: process.versions.electron ?? "",
      chromeVersion: process.versions.chrome ?? "",
      os: `${osType()} ${release()} (${process.arch})`,
      dataDirectory: app.getPath("userData"),
      keyProtection: this.opts.storage.keyProtection,
      recentErrors,
    });
  }

  checkForUpdates(): Promise<void> {
    return this.updater.check();
  }
}
