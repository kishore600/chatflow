import type { PlatformId } from "@chatflow/shared-types";

/** Where each platform lives; used to reopen a bookmarked conversation. Mirrors manifest matches. */
export const PLATFORM_ORIGINS: Record<PlatformId, string> = {
  chatgpt: "https://chatgpt.com",
  claude: "https://claude.ai",
  gemini: "https://gemini.google.com",
  notebooklm: "https://notebooklm.google.com",
};

/** Origins the content script runs on (the manifest's content_scripts matches). */
const CONTENT_SCRIPT_ORIGINS: readonly string[] = [
  ...Object.values(PLATFORM_ORIGINS),
  "https://chat.openai.com",
];

/** True for a page ChatFlow's content script is meant to run on. */
export function isSupportedPageUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return CONTENT_SCRIPT_ORIGINS.includes(new URL(url).origin);
  } catch {
    return false;
  }
}
