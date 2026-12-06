// Picks the platform adapter for the current page. This is the only place that knows
// which adapters exist; the content script is otherwise provider-agnostic.
import type { PlatformAdapter } from "@chatflow/adapter-contracts";
import { createChatGptAdapter } from "./chatgpt";
import { createClaudeAdapter } from "./claude";
import { createGeminiAdapter } from "./gemini";
import { createNotebookLmAdapter } from "./notebooklm";

export { PLATFORM_ORIGINS } from "./origins";

export type AdapterFactory = (doc?: Document, win?: Window) => PlatformAdapter;

export const ADAPTER_FACTORIES: readonly AdapterFactory[] = [
  createChatGptAdapter,
  createClaudeAdapter,
  createGeminiAdapter,
  createNotebookLmAdapter,
];

/** First adapter whose matches() accepts the URL, or null on an unsupported page. */
export function selectAdapter(
  href: string,
  doc: Document = document,
  win: Window = window,
  factories: readonly AdapterFactory[] = ADAPTER_FACTORIES,
): PlatformAdapter | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  for (const make of factories) {
    const adapter = make(doc, win);
    if (adapter.matches(url)) return adapter;
  }
  return null;
}

/** id + version of every adapter, for the options page. */
export function listAdapterInfo(doc: Document = document, win: Window = window): { id: PlatformAdapter["id"]; version: string }[] {
  return ADAPTER_FACTORIES.map((make) => {
    const a = make(doc, win);
    return { id: a.id, version: a.version };
  });
}
