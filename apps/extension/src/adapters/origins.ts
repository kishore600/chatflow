import type { PlatformId } from "@chatflow/shared-types";

/** Where each platform lives; used to reopen a bookmarked conversation. Mirrors manifest matches. */
export const PLATFORM_ORIGINS: Record<PlatformId, string> = {
  chatgpt: "https://chatgpt.com",
  claude: "https://claude.ai",
  gemini: "https://gemini.google.com",
  notebooklm: "https://notebooklm.google.com",
};
