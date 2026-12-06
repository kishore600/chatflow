// Which URLs are "our renderer" (IPC sender checks, navigation). No Electron imports.

export interface RendererLocation {
  /** file:// URL of dist/renderer (no trailing slash). */
  rendererRootUrl: string;
  /** Origin of CHATFLOW_RENDERER_URL in development, else null. */
  devOrigin: string | null;
}

export type RendererPage = "index.html" | "panel.html";

export function rendererPageUrl(loc: RendererLocation, page: RendererPage, hash?: string): string {
  const base = loc.devOrigin ? `${loc.devOrigin}/${page}` : `${loc.rendererRootUrl}/${page}`;
  return hash ? `${base}#${encodeURIComponent(hash)}` : base;
}

export function isTrustedRendererUrl(url: string | undefined, loc: RendererLocation): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const pageName = parsed.pathname.split("/").pop();
  if (pageName !== "index.html" && pageName !== "panel.html") return false;
  if (loc.devOrigin && parsed.origin === loc.devOrigin) return true;
  if (parsed.protocol !== "file:") return false;
  // URL parsing resolves "..", so a prefix check on the normalized href is sound.
  const root = new URL(`${loc.rendererRootUrl}/`);
  return parsed.href.startsWith(root.href) && !parsed.pathname.slice(root.pathname.length).includes("/");
}

/** The only sites a link in the app may open in the user's browser. */
export const EXTERNAL_HOSTS: readonly string[] = [
  "chatgpt.com",
  "chat.openai.com",
  "claude.ai",
  "gemini.google.com",
  "notebooklm.google.com",
];

/** https only, exact host from EXTERNAL_HOSTS, default port, no credentials. */
export function isAllowedExternalUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    parsed.port === "" &&
    parsed.username === "" &&
    parsed.password === "" &&
    EXTERNAL_HOSTS.includes(parsed.hostname)
  );
}
