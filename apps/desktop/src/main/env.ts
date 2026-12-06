// Environment-variable parsing (no Electron imports).
import { DEFAULT_PORTS } from "@chatflow/messaging";

/**
 * CHATFLOW_PORTS="47615,47616" overrides DEFAULT_PORTS (tests). Invalid entries are ignored;
 * 0 means "any free port" and is only useful in tests.
 */
export function parsePorts(value: string | undefined): number[] {
  if (!value) return [...DEFAULT_PORTS];
  const ports = value
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^\d{1,5}$/.test(s))
    .map(Number)
    .filter((n) => n >= 0 && n <= 65_535);
  return ports.length > 0 ? ports : [...DEFAULT_PORTS];
}

/** CHATFLOW_RENDERER_URL must be a loopback http(s) dev server. Returns its origin or null. */
export function parseRendererUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** CHATFLOW_EXTRA_EXTENSION_IDS="id1,id2": extra extension ids allowed to connect (development only). */
export function parseExtensionIds(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[a-p]{32}$/.test(s));
}

export interface DevOverrides {
  /** Origin of a loopback Vite dev server for the renderer pages, or null. */
  rendererOrigin: string | null;
  /** Extension ids accepted in addition to the pinned ALLOWED_EXTENSION_IDS. */
  extraExtensionIds: string[];
  /** Skip the native "Delete all data?" dialog (desktop e2e only). */
  skipDeleteConfirm: boolean;
}

/**
 * Overrides that widen what the app trusts. Packaged builds ignore all of them, so a stray
 * environment variable can't point the app at another renderer or let another extension connect.
 * (CHATFLOW_USER_DATA_DIR, CHATFLOW_PORTS and CHATFLOW_DISABLE_UPDATES are honoured everywhere.)
 */
export function devOverrides(env: Record<string, string | undefined>, isPackaged: boolean): DevOverrides {
  if (isPackaged) return { rendererOrigin: null, extraExtensionIds: [], skipDeleteConfirm: false };
  return {
    rendererOrigin: parseRendererUrl(env.CHATFLOW_RENDERER_URL),
    extraExtensionIds: parseExtensionIds(env.CHATFLOW_EXTRA_EXTENSION_IDS),
    skipDeleteConfirm: env.CHATFLOW_E2E_CONFIRM === "1",
  };
}
