// Electron hardening (SPEC §12): no new windows, no navigation, no webviews, no permissions,
// no remote content. Applied to every WebContents the app ever creates.
import { app, session, shell, type WebPreferences } from "electron";
import { isAllowedExternalUrl, isTrustedRendererUrl, type RendererLocation } from "../renderer-urls";

export function secureWebPreferences(preload: string): WebPreferences {
  return {
    preload,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    navigateOnDragDrop: false,
    safeDialogs: true,
    spellcheck: false,
    devTools: !app.isPackaged,
  };
}

/** Only https links to the supported AI sites leave the app, and only to the user's default browser. */
function openExternalIfSafe(url: string): void {
  if (isAllowedExternalUrl(url)) void shell.openExternal(url);
}

/** Requests the renderer may make: its own files, the dev server, and inline data. */
export function isAllowedRequest(url: string, loc: RendererLocation): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === "devtools:" || parsed.protocol === "data:" || parsed.protocol === "blob:") return true;
  if (parsed.protocol === "file:") return parsed.href.startsWith(`${new URL(`${loc.rendererRootUrl}/`).href}`);
  if (loc.devOrigin) {
    const dev = new URL(loc.devOrigin);
    // Vite's HMR socket uses ws:// on the same host:port.
    if (parsed.host === dev.host && ["http:", "https:", "ws:", "wss:"].includes(parsed.protocol)) return true;
  }
  return false;
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

export function installSecurity(loc: RendererLocation): void {
  app.on("web-contents-created", (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      openExternalIfSafe(url);
      return { action: "deny" };
    });
    contents.on("will-navigate", (event, url) => {
      event.preventDefault();
      if (!isTrustedRendererUrl(url, loc)) openExternalIfSafe(url);
    });
    contents.on("will-redirect", (event, url) => {
      if (!isTrustedRendererUrl(url, loc)) event.preventDefault();
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });

  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !isAllowedRequest(details.url, loc) }));
  if (!loc.devOrigin) {
    // Dev (Vite) needs inline HMR scripts, so CSP headers only apply to built pages served over http(s).
    ses.webRequest.onHeadersReceived((details, callback) => {
      callback({ responseHeaders: { ...details.responseHeaders, "Content-Security-Policy": [CSP] } });
    });
  }
}
