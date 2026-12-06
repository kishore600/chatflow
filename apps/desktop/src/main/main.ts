// ChatFlow desktop — Electron main entry. Bootstrap only; see electron/controller.ts.
//
// Environment variables (tests / development):
//   CHATFLOW_USER_DATA_DIR  use this directory instead of the OS userData path
//   CHATFLOW_PORTS          comma list overriding DEFAULT_PORTS (0 = any free port)
//   CHATFLOW_DISABLE_UPDATES=1  treat updates as unconfigured
// Unpackaged builds only (ignored when app.isPackaged):
//   CHATFLOW_RENDERER_URL   load renderer pages from a loopback dev server (Vite)
//   CHATFLOW_EXTRA_EXTENSION_IDS  comma list of extra extension ids allowed to connect
//   CHATFLOW_E2E_CONFIRM=1  skip the native "Delete all data?" confirmation (desktop e2e)
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app, crashReporter, dialog, safeStorage } from "electron";
import { devOverrides, parsePorts } from "./env";
import { ErrorLog } from "./error-log";
import type { RendererLocation } from "./renderer-urls";
import { PLAIN_KEY_PROTECTOR, Storage, type KeyProtector } from "./storage";
import { Controller } from "./electron/controller";
import { registerIpc } from "./electron/ipc";
import { installSecurity } from "./electron/security";
import { findResourcesDir } from "./electron/tray";

// ---- paths (before anything touches userData) -------------------------------------------
const userDataOverride = process.env.CHATFLOW_USER_DATA_DIR;
if (userDataOverride) {
  const dir = resolve(userDataOverride);
  mkdirSync(dir, { recursive: true });
  app.setPath("userData", dir);
  app.setPath("sessionData", dir);
}
app.setPath("crashDumps", join(app.getPath("userData"), "crashes"));

// ---- crash handling ----------------------------------------------------------------------
crashReporter.start({ uploadToServer: false, compress: true });
const errorLog = new ErrorLog(join(app.getPath("userData"), "logs"));
process.on("uncaughtException", (err) => errorLog.record("uncaughtException", err));
process.on("unhandledRejection", (reason) => errorLog.record("unhandledRejection", reason));
app.on("child-process-gone", (_e, details) =>
  errorLog.record("child-process-gone", new Error(`${details.type} ${details.reason} (exit ${details.exitCode})`)),
);

const here = fileURLToPath(new URL(".", import.meta.url)); // …/dist/main/
const overrides = devOverrides(process.env, app.isPackaged);
const loc: RendererLocation = {
  rendererRootUrl: pathToFileURL(join(here, "..", "renderer")).href.replace(/\/$/, ""),
  devOrigin: overrides.rendererOrigin,
};
const preloadPath = join(here, "..", "preload", "preload.cjs");

let controller: Controller | null = null;
let storage: Storage | null = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  if (process.platform === "win32") app.setAppUserModelId("com.chatflow.desktop");

  app.on("second-instance", () => controller?.openMainWindow());
  app.on("activate", () => controller?.openMainWindow());
  // Keep running in the tray / menu bar when every window is closed.
  app.on("window-all-closed", () => undefined);
  app.on("before-quit", () => controller?.windows.setQuitting());
  app.on("will-quit", () => {
    void controller?.shutdown();
    storage?.close();
  });

  void app.whenReady().then(start);
}

/**
 * Device keys are encrypted with the OS keychain (safeStorage) when available; else stored plain.
 * The keychain is touched only when a device key is actually written or read (pairing, a
 * reconnect), never at startup: on macOS the first access can show a keychain prompt, which
 * blocks the main process, and startup must not wait on it.
 */
function deviceKeyProtector(): KeyProtector {
  // macOS Keychain and Windows DPAPI are always present; on Linux it depends on the secret store,
  // and asking doesn't prompt.
  if (process.platform === "linux") {
    try {
      if (!safeStorage.isEncryptionAvailable()) return PLAIN_KEY_PROTECTOR;
    } catch {
      return PLAIN_KEY_PROTECTOR;
    }
  }
  return {
    kind: "os-keychain",
    encrypt: (plain) => new Uint8Array(safeStorage.encryptString(plain)),
    decrypt: (blob) => safeStorage.decryptString(Buffer.from(blob)),
  };
}

async function start(): Promise<void> {
  // Before any window exists.
  installSecurity(loc);
  try {
    storage = new Storage(join(app.getPath("userData"), "chatflow.db"), { keyProtector: deviceKeyProtector() });
  } catch (err) {
    errorLog.record("storage", err);
    dialog.showErrorBox(
      "ChatFlow can't open its data",
      `${err instanceof Error ? err.message : "Unknown error"}\n\nData folder: ${app.getPath("userData")}`,
    );
    app.exit(1);
    return;
  }
  const db = storage;
  errorLog.setSink((summary) => db.addError(summary));
  errorLog.info(`Starting ChatFlow ${app.getVersion()} (Electron ${process.versions.electron})`);
  if (db.keyProtection === "plain") errorLog.info("OS keychain unavailable: device keys are stored unencrypted");

  const launchedAtLogin =
    (process.platform === "darwin" && app.getLoginItemSettings().wasOpenedAtLogin) ||
    process.argv.includes("--launched-at-login");

  controller = new Controller({
    storage: db,
    errorLog,
    loc,
    preloadPath,
    resourcesDir: findResourcesDir(),
    ports: parsePorts(process.env.CHATFLOW_PORTS),
    launchedAtLogin,
    extraExtensionIds: overrides.extraExtensionIds,
    ...(overrides.skipDeleteConfirm ? { confirmDeleteAll: () => Promise.resolve(true) } : {}),
  });
  registerIpc(controller, loc);
  try {
    await controller.start();
  } catch (err) {
    errorLog.record("startup", err);
    throw err;
  }
}
