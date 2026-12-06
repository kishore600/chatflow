// Main window + floating panel (SPEC §6.1–6.2).
import { BrowserWindow, screen, type Rectangle } from "electron";
import type { MainSection } from "../../shared/bridge";
import { rendererPageUrl, type RendererLocation, type RendererPage } from "../renderer-urls";
import type { Storage } from "../storage";
import {
  MAIN_WINDOW,
  PANEL,
  clampBoundsToWorkAreas,
  clampSize,
  collapsedBounds,
  defaultMainBounds,
  defaultPanelBounds,
  displayConfigKey,
  expandedFromCollapsed,
  type Rect,
  type Size,
} from "../window-bounds";
import { secureWebPreferences } from "./security";

export interface WindowManagerOptions {
  storage: Storage;
  loc: RendererLocation;
  preloadPath: string;
  platform: NodeJS.Platform;
  log(source: string, err: unknown): void;
}

const MAX_RELOADS_PER_MINUTE = 3;

export class WindowManager {
  main: BrowserWindow | null = null;
  panel: BrowserWindow | null = null;
  private quitting = false;
  private collapsed = false;
  private alwaysOnTop = true;
  /** Size the panel returns to when expanded. */
  private expandedSize: Size = { ...PANEL.default };
  private displayKey = "";
  private saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private displayTimer: ReturnType<typeof setTimeout> | null = null;
  private crashTimes = new WeakMap<BrowserWindow, number[]>();

  constructor(private readonly opts: WindowManagerOptions) {}

  setQuitting(): void {
    this.quitting = true;
  }

  windows(): BrowserWindow[] {
    return [this.main, this.panel].filter((w): w is BrowserWindow => !!w && !w.isDestroyed());
  }

  // ---- geometry helpers -------------------------------------------------------------

  private workAreas(): Rect[] {
    return screen.getAllDisplays().map((d) => d.workArea);
  }

  private currentDisplayKey(): string {
    return displayConfigKey(screen.getAllDisplays());
  }

  private scheduleSave(name: "main" | "panel", win: BrowserWindow): void {
    clearTimeout(this.saveTimers.get(name));
    this.saveTimers.set(
      name,
      setTimeout(() => {
        if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
        let bounds: Rect = win.getBounds();
        if (name === "panel") {
          if (this.collapsed) bounds = expandedFromCollapsed(bounds, this.expandedSize);
          else this.expandedSize = { width: bounds.width, height: bounds.height };
        }
        try {
          this.opts.storage.saveWindowBounds(this.displayKey, name, bounds);
        } catch (err) {
          this.opts.log("window-state", err);
        }
      }, 400),
    );
  }

  private attachCommon(win: BrowserWindow, name: "main" | "panel", page: RendererPage): void {
    win.on("moved", () => this.scheduleSave(name, win));
    win.on("resized", () => this.scheduleSave(name, win));
    win.webContents.on("render-process-gone", (_e, details) => {
      this.opts.log(`render-process-gone:${name}`, new Error(`Renderer ${details.reason} (exit ${details.exitCode})`));
      if (details.reason === "clean-exit" || win.isDestroyed()) return;
      const now = Date.now();
      const recent = (this.crashTimes.get(win) ?? []).filter((t) => now - t < 60_000);
      if (recent.length >= MAX_RELOADS_PER_MINUTE) {
        this.opts.log(`render-process-gone:${name}`, new Error("Too many renderer crashes; not reloading"));
        return;
      }
      recent.push(now);
      this.crashTimes.set(win, recent);
      void win.loadURL(rendererPageUrl(this.opts.loc, page)).catch((err: unknown) => this.opts.log("reload", err));
    });
    win.webContents.on("unresponsive", () => this.opts.log(`unresponsive:${name}`, new Error("Renderer unresponsive")));
  }

  // ---- main window -----------------------------------------------------------------

  createMain(show: boolean, section?: MainSection): BrowserWindow {
    this.displayKey ||= this.currentDisplayKey();
    const saved = this.opts.storage.getWindowBounds(this.displayKey, "main");
    const bounds = clampBoundsToWorkAreas(
      saved ?? defaultMainBounds(screen.getPrimaryDisplay().workArea),
      this.workAreas(),
      MAIN_WINDOW.min,
    );
    const win = new BrowserWindow({
      ...bounds,
      minWidth: MAIN_WINDOW.min.width,
      minHeight: MAIN_WINDOW.min.height,
      show: false,
      title: "ChatFlow",
      backgroundColor: "#00000000",
      autoHideMenuBar: true,
      webPreferences: secureWebPreferences(this.opts.preloadPath),
    });
    this.main = win;
    this.attachCommon(win, "main", "index.html");
    win.on("close", (event) => {
      // Closing hides; the app keeps running in the tray / menu bar.
      if (!this.quitting) {
        event.preventDefault();
        win.hide();
      }
    });
    win.on("closed", () => {
      if (this.main === win) this.main = null;
    });
    if (show) win.once("ready-to-show", () => win.show());
    void win.loadURL(rendererPageUrl(this.opts.loc, "index.html", section)).catch((err: unknown) => this.opts.log("load:main", err));
    return win;
  }

  showMain(section?: MainSection): void {
    const win = this.main && !this.main.isDestroyed() ? this.main : null;
    if (!win) {
      this.createMain(true, section);
      return;
    }
    if (section) {
      // Same document + new fragment → a same-document navigation; the renderer routes on hashchange.
      void win.loadURL(rendererPageUrl(this.opts.loc, "index.html", section)).catch((err: unknown) => this.opts.log("load:main", err));
    }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  // ---- floating panel ----------------------------------------------------------------

  createPanel(opts: { visible: boolean; alwaysOnTop: boolean; collapsed: boolean }): BrowserWindow {
    this.displayKey ||= this.currentDisplayKey();
    const saved = this.opts.storage.getWindowBounds(this.displayKey, "panel");
    let expanded = saved ?? defaultPanelBounds(screen.getPrimaryDisplay().workArea);
    expanded = { ...expanded, ...clampSize(expanded, PANEL.min, PANEL.max) };
    expanded = clampBoundsToWorkAreas(expanded, this.workAreas(), PANEL.min);
    this.expandedSize = { width: expanded.width, height: expanded.height };
    this.collapsed = opts.collapsed;
    const initial = opts.collapsed
      ? clampBoundsToWorkAreas(collapsedBounds(expanded), this.workAreas())
      : expanded;

    const win = new BrowserWindow({
      ...initial,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: true,
      resizable: !opts.collapsed,
      minWidth: opts.collapsed ? PANEL.collapsed.width : PANEL.min.width,
      minHeight: opts.collapsed ? PANEL.collapsed.height : PANEL.min.height,
      maxWidth: PANEL.max.width,
      maxHeight: PANEL.max.height,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      title: "ChatFlow Panel",
      acceptFirstMouse: true,
      webPreferences: secureWebPreferences(this.opts.preloadPath),
    });
    this.panel = win;
    this.attachCommon(win, "panel", "panel.html");
    this.setPanelAlwaysOnTop(opts.alwaysOnTop);
    win.on("close", (event) => {
      if (!this.quitting) {
        event.preventDefault();
        win.hide();
      }
    });
    win.on("closed", () => {
      if (this.panel === win) this.panel = null;
    });
    if (opts.visible) win.once("ready-to-show", () => win.showInactive());
    void win.loadURL(rendererPageUrl(this.opts.loc, "panel.html")).catch((err: unknown) => this.opts.log("load:panel", err));
    return win;
  }

  isPanelVisible(): boolean {
    return !!this.panel && !this.panel.isDestroyed() && this.panel.isVisible();
  }

  /** Never steals focus. */
  showPanel(): void {
    if (!this.panel || this.panel.isDestroyed()) return;
    this.reclamp();
    this.panel.showInactive();
    // showInactive can drop the level on some platforms; re-assert it.
    this.setPanelAlwaysOnTop(this.alwaysOnTop);
  }

  hidePanel(): void {
    if (this.panel && !this.panel.isDestroyed()) this.panel.hide();
  }

  setPanelAlwaysOnTop(flag: boolean): void {
    this.alwaysOnTop = flag;
    const win = this.panel;
    if (!win || win.isDestroyed()) return;
    win.setAlwaysOnTop(flag, "floating");
    if (this.opts.platform === "darwin") {
      // Follow the user across Spaces and over full-screen apps; keep the normal Dock behaviour.
      win.setVisibleOnAllWorkspaces(flag, { visibleOnFullScreen: flag, skipTransformProcessType: true });
    }
  }

  setPanelCollapsed(collapsed: boolean): void {
    const win = this.panel;
    if (!win || win.isDestroyed() || collapsed === this.collapsed) {
      this.collapsed = collapsed;
      return;
    }
    const current = win.getBounds();
    if (collapsed) {
      this.expandedSize = { width: current.width, height: current.height };
      win.setResizable(false);
      win.setMinimumSize(PANEL.collapsed.width, PANEL.collapsed.height);
      win.setBounds(clampBoundsToWorkAreas(collapsedBounds(current), this.workAreas()));
    } else {
      const target = clampBoundsToWorkAreas(expandedFromCollapsed(current, this.expandedSize), this.workAreas(), PANEL.min);
      win.setBounds(target);
      win.setMinimumSize(PANEL.min.width, PANEL.min.height);
      win.setResizable(true);
    }
    this.collapsed = collapsed;
  }

  // ---- display changes ---------------------------------------------------------------

  watchDisplays(): void {
    const onChange = () => {
      if (this.displayTimer) clearTimeout(this.displayTimer);
      this.displayTimer = setTimeout(() => this.onDisplaysChanged(), 250);
    };
    screen.on("display-added", onChange);
    screen.on("display-removed", onChange);
    screen.on("display-metrics-changed", onChange);
  }

  private onDisplaysChanged(): void {
    const key = this.currentDisplayKey();
    const changedConfig = key !== this.displayKey;
    this.displayKey = key;
    for (const [name, win] of [
      ["main", this.main],
      ["panel", this.panel],
    ] as const) {
      if (!win || win.isDestroyed()) continue;
      // A configuration seen before restores its remembered position.
      const saved = changedConfig ? this.opts.storage.getWindowBounds(key, name) : null;
      if (name === "panel") {
        let expanded = saved ?? (this.collapsed ? expandedFromCollapsed(win.getBounds(), this.expandedSize) : win.getBounds());
        expanded = clampBoundsToWorkAreas(expanded, this.workAreas(), PANEL.min);
        this.expandedSize = { width: expanded.width, height: expanded.height };
        win.setBounds(this.collapsed ? clampBoundsToWorkAreas(collapsedBounds(expanded), this.workAreas()) : expanded);
      } else if (!win.isFullScreen() && !win.isMaximized()) {
        win.setBounds(clampBoundsToWorkAreas(saved ?? win.getBounds(), this.workAreas(), MAIN_WINDOW.min));
      }
    }
  }

  /** Make sure the panel is on a visible work area (e.g. before showing it). */
  private reclamp(): void {
    const win = this.panel;
    if (!win || win.isDestroyed()) return;
    const b: Rectangle = win.getBounds();
    const fixed = clampBoundsToWorkAreas(b, this.workAreas());
    if (fixed.x !== b.x || fixed.y !== b.y || fixed.width !== b.width || fixed.height !== b.height) win.setBounds(fixed);
  }

  dispose(): void {
    for (const t of this.saveTimers.values()) clearTimeout(t);
    if (this.displayTimer) clearTimeout(this.displayTimer);
  }
}
