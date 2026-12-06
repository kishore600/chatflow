/**
 * After the extension is reloaded or updated, this script keeps running in already-open tabs but
 * every chrome.* call throws "Extension context invalidated". Detect that and go quiet.
 */
export function extensionContextAlive(): boolean {
  try {
    return typeof chrome !== "undefined" && !!chrome.runtime?.id;
  } catch {
    return false;
  }
}
export const isContextInvalidated = (err: unknown): boolean =>
  /Extension context invalidated/i.test(err instanceof Error ? err.message : String(err ?? ""));
