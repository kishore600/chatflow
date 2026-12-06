/**
 * Every ChatGPT-specific selector and URL pattern lives here (spec §10).
 *
 * UNVERIFIED: none of these have been checked against the live site (no login
 * available). They reflect ChatGPT's DOM as commonly observed in 2025-2026.
 * Prefer semantic attributes (data-testid, data-message-*) over class names.
 * Bump ADAPTER_VERSION in adapter.ts whenever anything here changes.
 */

/** Hostnames the adapter claims. chat.openai.com is the legacy domain. */
export const HOSTS: readonly string[] = ["chatgpt.com", "www.chatgpt.com", "chat.openai.com"];

/**
 * Conversation path: /c/<id> or /g/<gpt>/c/<id> (also project-scoped /g/g-p-.../c/<id>).
 * Group 1 is the conversation id.
 */
export const CONVERSATION_PATH = /^\/(?:g\/[^/]+\/)?c\/([A-Za-z0-9_-]+)\/?$/;

/**
 * One conversation turn. A turn may hold one or several message elements.
 * Fallback: when absent we operate on MESSAGE directly.
 */
export const TURN = 'article[data-testid^="conversation-turn-"]';

/**
 * The element carrying the role and id. data-message-author-role is "user" |
 * "assistant" (also "system"/"tool" which we ignore).
 */
export const MESSAGE = "[data-message-author-role]";
export const ROLE_ATTR = "data-message-author-role";
/** Stable provider message id (uuid). Basis of keyConfidence "provider-id". */
export const MESSAGE_ID_ATTR = "data-message-id";

/**
 * Thread container used to scope queries and the MutationObserver.
 * Fallback chain: first match wins; document.body as last resort (in adapter).
 */
export const THREAD_ROOTS: readonly string[] = ["main", '[role="main"]'];

/** Rendered markdown inside assistant messages. Second form is a class-substring fallback. */
export const MARKDOWN = ".markdown, [class*='markdown']";

/**
 * Readable blocks. Nested matches (p inside li, p inside blockquote, li inside
 * li) are filtered out by the adapter; only outermost blocks are returned.
 */
export const READING_BLOCKS = "p, li, pre, h1, h2, h3, h4, h5, h6, blockquote, table";

/** Streaming signals. */
export const STOP_BUTTON = '[data-testid="stop-button"], button[aria-label="Stop streaming"]';
export const STREAMING_CLASS = ".result-streaming";
/** Idle signal: send button. */
export const SEND_BUTTON = '[data-testid="send-button"]';
/**
 * Extra idle signal (UNVERIFIED): when the composer is empty ChatGPT shows a
 * voice/speech button instead of the send button.
 */
export const IDLE_FALLBACK = '[data-testid="composer-speech-button"]';

/** Composer, in priority order. Element only; never submitted. */
export const COMPOSERS: readonly string[] = [
  "#prompt-textarea",
  'div.ProseMirror[contenteditable="true"]',
  "textarea",
];

/** Candidate sticky/fixed page headers, in priority order. */
export const HEADERS: readonly string[] = ["#page-header", "main header", "header"];

/**
 * Composer container (UNVERIFIED), in priority order. Used for getBottomInset():
 * the floating composer block that overlaps the bottom of the scroll viewport.
 * :has() is wrapped in try/catch by the adapter; plain `form` is the fallback.
 */
export const COMPOSER_CONTAINERS: readonly string[] = [
  "form:has(#prompt-textarea)",
  "#thread-bottom-container",
  "form:has(div.ProseMirror[contenteditable])",
  "main form",
];
