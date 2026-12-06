import type { CommandOutcome } from "../../shared/bridge";

const MESSAGES: Record<string, string> = {
  "no-supported-tab": "No supported tab is active in Chrome. Open ChatGPT, Claude, Gemini or NotebookLM and try again.",
  "not-connected": "ChatFlow isn't connected to the Chrome extension. Pair it from the Overview page.",
  "not-attached": "ChatFlow isn't attached to this page yet. Reload the tab or open a conversation.",
  "not-found": "That item could not be found on the page. It may have moved or been removed.",
  unsupported: "ChatFlow can't read this page right now. The site may have changed.",
  timeout: "The extension didn't respond in time. Try again.",
  internal: "Something went wrong in the extension. Try again.",
};

export function describeFailure(outcome: Extract<CommandOutcome, { ok: false }>): string {
  return MESSAGES[outcome.error.code] ?? (outcome.error.message || "Something went wrong.");
}

export function describeException(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "Something went wrong talking to the ChatFlow app.";
}
