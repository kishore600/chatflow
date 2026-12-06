// Export and diagnostics payload builders (no Electron imports).
import type { DesktopSettings, DesktopState, Diagnostics, KeyProtection } from "../shared/bridge";
import type { StoredDevice } from "./storage";

/** Desktop data only. Bookmarks live in the Chrome extension and are exported from there. */
export interface ExportFile {
  format: "chatflow-desktop-export";
  formatVersion: 2;
  exportedAt: string;
  appVersion: string;
  settings: DesktopSettings;
  /** Metadata only; device keys never leave the desktop's key store. */
  devices: StoredDevice[];
}

export function buildExport(input: {
  appVersion: string;
  settings: DesktopSettings;
  devices: StoredDevice[];
  now?: number;
}): ExportFile {
  return {
    format: "chatflow-desktop-export",
    formatVersion: 2,
    exportedAt: new Date(input.now ?? Date.now()).toISOString(),
    appVersion: input.appVersion,
    settings: input.settings,
    devices: input.devices.map((d) => ({
      id: d.id,
      name: d.name,
      extensionId: d.extensionId,
      pairedAt: d.pairedAt,
      lastSeenAt: d.lastSeenAt,
      revoked: d.revoked,
    })),
  };
}

/** Safe to paste into a bug report: no titles, keys, labels, notes or bookmarks. */
export function buildDiagnostics(
  state: DesktopState,
  env: {
    electronVersion: string;
    chromeVersion: string;
    os: string;
    dataDirectory: string;
    keyProtection: KeyProtection;
    recentErrors: string[];
  },
): Diagnostics {
  const t = state.activeTab;
  return {
    appVersion: state.appVersion,
    electronVersion: env.electronVersion,
    chromeVersion: env.chromeVersion,
    os: env.os,
    serverState: { ...state.server },
    pairedDeviceCount: state.devices.length,
    connected: state.connected,
    activeTab: t
      ? {
          platform: t.platform,
          adapterStatus: t.adapterStatus,
          ...(t.adapterVersion !== undefined ? { adapterVersion: t.adapterVersion } : {}),
          attached: t.attached,
          mode: t.mode,
          issues: [...t.issues],
        }
      : null,
    shortcuts: state.shortcuts.map((s) => ({ ...s })),
    dataDirectory: env.dataDirectory,
    keyProtection: env.keyProtection,
    recentErrors: [...env.recentErrors],
  };
}
