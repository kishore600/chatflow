// Tray (Windows) / menu-bar status item (macOS), plus the macOS application menu.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Menu, Tray, app, nativeImage, type MenuItemConstructorOptions } from "electron";
import type { ReadingMode } from "@chatflow/shared-types";
import type { DesktopState, MainSection } from "../../shared/bridge";

export interface TrayActions {
  togglePanel(): void;
  openMain(section?: MainSection): void;
  setReadingMode(mode: ReadingMode): void;
  jumpToLatest(): void;
  pair(): void;
  checkForUpdates(): void;
  quit(): void;
}

/** First directory that contains our icons (dev: apps/desktop/resources; packaged: inside the app or Resources). */
export function findResourcesDir(): string {
  const candidates = [
    join(app.getAppPath(), "resources"),
    join(process.resourcesPath ?? "", "resources"),
    process.resourcesPath ?? "",
  ];
  return candidates.find((dir) => dir && existsSync(join(dir, "trayTemplate.png"))) ?? candidates[0]!;
}

export class TrayController {
  private tray: Tray | null = null;
  private signature = "";

  constructor(
    private readonly resourcesDir: string,
    private readonly platform: NodeJS.Platform,
    private readonly actions: TrayActions,
  ) {}

  create(state: DesktopState, panelVisible: boolean): void {
    const file = this.platform === "darwin" ? "trayTemplate.png" : "tray.png";
    const image = nativeImage.createFromPath(join(this.resourcesDir, file));
    if (this.platform === "darwin") image.setTemplateImage(true);
    this.tray = new Tray(image);
    if (this.platform !== "darwin") {
      // Windows convention: left-click opens the app, right-click shows the menu.
      this.tray.on("click", () => this.actions.openMain());
    }
    this.update(state, panelVisible);
  }

  update(state: DesktopState, panelVisible: boolean): void {
    if (!this.tray || this.tray.isDestroyed()) return;
    const canControl = state.connected && !!state.activeTab?.platform;
    const mode = state.activeTab?.mode ?? null;
    const sig = JSON.stringify([panelVisible, canControl, mode, state.connected]);
    if (sig === this.signature) return;
    this.signature = sig;
    this.tray.setToolTip(`ChatFlow — ${state.connected ? "Connected" : "Extension not connected"}`);
    const radio = (label: string, value: ReadingMode): MenuItemConstructorOptions => ({
      label,
      type: "radio",
      checked: mode === value,
      enabled: canControl,
      click: () => this.actions.setReadingMode(value),
    });
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: panelVisible ? "Hide Panel" : "Show Panel", click: () => this.actions.togglePanel() },
        { label: "Open ChatFlow", click: () => this.actions.openMain() },
        { type: "separator" },
        {
          label: "Reading Mode",
          enabled: canControl,
          submenu: [radio("Reading Lock", "lock"), radio("Auto-follow", "follow"), radio("Manual", "manual")],
        },
        { label: "Jump to Latest", enabled: canControl, click: () => this.actions.jumpToLatest() },
        { type: "separator" },
        { label: "Pair Extension…", click: () => this.actions.pair() },
        { label: "Check for Updates…", click: () => this.actions.checkForUpdates() },
        { type: "separator" },
        { label: "Quit ChatFlow", click: () => this.actions.quit() },
      ]),
    );
  }

  destroy(): void {
    this.tray?.destroy();
    this.tray = null;
  }
}

export function installAppMenu(platform: NodeJS.Platform, actions: Pick<TrayActions, "openMain" | "checkForUpdates">): void {
  if (platform !== "darwin") {
    // Windows/Linux: no menu bar on our windows; editing shortcuts still work natively.
    Menu.setApplicationMenu(null);
    return;
  }
  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: "about" },
        { label: "Check for Updates…", click: () => actions.checkForUpdates() },
        { type: "separator" },
        { label: "Settings…", accelerator: "Command+,", click: () => actions.openMain("settings") },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    { role: "editMenu" },
    ...(app.isPackaged ? [] : [{ role: "viewMenu" } as MenuItemConstructorOptions]),
    { role: "windowMenu" },
    { role: "help", submenu: [{ label: "ChatFlow Help", click: () => actions.openMain("help") }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
