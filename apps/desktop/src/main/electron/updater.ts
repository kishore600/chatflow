// Updates via electron-updater (manual download). Without a publish/feed configuration
// (dev runs, unconfigured builds) "Check for updates" explains that instead of erroring.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { app, dialog, type BrowserWindow } from "electron";

type AutoUpdater = (typeof import("electron-updater"))["autoUpdater"];

export function updatesConfigured(): boolean {
  if (process.env.CHATFLOW_DISABLE_UPDATES === "1") return false;
  if (!app.isPackaged) return false;
  return existsSync(join(process.resourcesPath, "app-update.yml"));
}

export class Updater {
  private updater: AutoUpdater | null = null;
  private busy = false;

  constructor(
    private readonly log: (source: string, err: unknown) => void,
    private readonly parent: () => BrowserWindow | null,
  ) {}

  private async message(options: Electron.MessageBoxOptions): Promise<number> {
    const win = this.parent();
    const r = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
    return r.response;
  }

  private async load(): Promise<AutoUpdater> {
    if (this.updater) return this.updater;
    const mod = await import("electron-updater");
    const updater = mod.autoUpdater ?? (mod as unknown as { default: { autoUpdater: AutoUpdater } }).default.autoUpdater;
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = true;
    updater.on("error", (err) => this.log("updater", err));
    this.updater = updater;
    return updater;
  }

  async check(): Promise<void> {
    if (!updatesConfigured()) {
      await this.message({
        type: "info",
        message: "Updates are not configured",
        detail: "This build of ChatFlow has no update feed. Install new versions manually.",
      });
      return;
    }
    if (this.busy) return;
    this.busy = true;
    try {
      const updater = await this.load();
      const result = await updater.checkForUpdates();
      const latest = result?.updateInfo.version;
      if (!result || !latest || !result.isUpdateAvailable) {
        await this.message({ type: "info", message: "ChatFlow is up to date", detail: `Version ${app.getVersion()}` });
        return;
      }
      const download = await this.message({
        type: "info",
        message: `ChatFlow ${latest} is available`,
        detail: `You have ${app.getVersion()}. Download it now?`,
        buttons: ["Download", "Later"],
        defaultId: 0,
        cancelId: 1,
      });
      if (download !== 0) return;
      await updater.downloadUpdate();
      const restart = await this.message({
        type: "info",
        message: "Update downloaded",
        detail: "Restart ChatFlow to install it.",
        buttons: ["Restart Now", "Later"],
        defaultId: 0,
        cancelId: 1,
      });
      if (restart === 0) setImmediate(() => updater.quitAndInstall());
    } catch (err) {
      this.log("updater", err);
      await this.message({
        type: "warning",
        message: "Couldn't check for updates",
        detail: err instanceof Error ? err.message.slice(0, 300) : "Unknown error",
      });
    } finally {
      this.busy = false;
    }
  }
}
