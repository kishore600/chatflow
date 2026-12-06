/**
 * Every Claude-specific selector and URL pattern lives here (spec §10).
 *
 * UNVERIFIED: none of these have been checked against the live site (no login
 * available). They reflect claude.ai's DOM as commonly observed in 2025-2026.
 * Prefer semantic attributes (data-testid, data-is-streaming, aria-label) over
 * generated class names. claude.ai exposes no stable per-message ids, so keys
 * are derived (see adapter.ts). Bump ADAPTER_VERSION in adapter.ts whenever
 * anything here changes.
 */

/** Hostnames the adapter claims. */
export const HOSTS: readonly string[] = ["claude.ai", "www.claude.ai"];

/** Conversation path: /chat/<uuid>. Group 1 is the conversation id. */
export const CONVERSATION_PATH = /^\/chat\/([A-Za-z0-9_-]+)\/?$/;

/**
 * Paths that are known NOT to be conversations (new chat, projects, recents...).
 * Only used to pick the right "not-a-conversation" reasoning; detection is by markers.
 */
export const NON_CONVERSATION_PATH = /^\/(?:new|project|projects|recents|chats|artifacts|settings)(?:\/|$)/;

/**
 * User message body (UNVERIFIED, fairly stable data-testid).
 * Fallback chain: first form is the primary, second is a looser attribute match.
 */
export const USER_MESSAGE = '[data-testid="user-message"]';

/**
 * Assistant message candidates (UNVERIFIED). `[data-is-streaming]` wraps the
 * response and flips to "true" while streaming; the font-* classes are the
 * response typography wrappers (class-name based, so least certain). The adapter
 * keeps only the OUTERMOST candidate so wrapper + inner class never double count.
 */
export const ASSISTANT_MESSAGE =
  "[data-is-streaming], .font-claude-response, .font-claude-message";

/**
 * Turn wrapper (UNVERIFIED): used only to detect "turns exist but no role
 * markers" => layout-changed. Not used for message extraction.
 */
export const TURN = "[data-test-render-count]";

/**
 * Thread container used to scope queries and the MutationObserver.
 * Fallback chain: first match wins; document.body as last resort (in adapter).
 */
export const THREAD_ROOTS: readonly string[] = ["main", '[role="main"]'];

/** Conversation title candidates (UNVERIFIED), in priority order. */
export const TITLES: readonly string[] = [
  '[data-testid="chat-title-button"]',
  "header h1",
  'header button[data-testid*="title"]',
];
/** document.title fallback: strip this suffix, and ignore the bare product name. */
export const TITLE_SUFFIX = /\s*[-|–—]\s*Claude\s*$/i;
export const PRODUCT_TITLE = "claude";
export const TITLE_MAX = 120;

/**
 * Readable blocks. Nested matches (p inside li, etc.) are filtered out by the
 * adapter; only outermost blocks are returned.
 */
export const READING_BLOCKS = "p, li, pre, h1, h2, h3, h4, h5, h6, blockquote, table";

/**
 * Non-text widgets to skip inside a message (UNVERIFIED): artifact cards,
 * tool/thinking blocks, buttons and svg icons. Blocks inside these are ignored.
 */
export const IGNORED_WIDGETS =
  '[data-testid*="artifact"], [class*="artifact"], [data-testid*="tool"], button, [role="button"], svg';

/** Streaming signals. */
export const STREAMING_ATTR_TRUE = '[data-is-streaming="true"]';
export const STOP_BUTTON = 'button[aria-label*="Stop"]';
/** Idle signals: send button, or any response explicitly marked not streaming. */
export const SEND_BUTTON = 'button[aria-label*="Send"]';
export const STREAMING_ATTR_FALSE = '[data-is-streaming="false"]';

/** Composer, in priority order. Element only; never submitted. */
export const COMPOSERS: readonly string[] = [
  'div.ProseMirror[contenteditable="true"]',
  '[contenteditable="true"][role="textbox"]',
  'fieldset [contenteditable="true"]',
  "textarea",
];

/**
 * Composer container (UNVERIFIED) used for getBottomInset(). The adapter also
 * climbs to the outermost sticky/fixed/absolute ancestor (Claude wraps the
 * composer in a sticky bottom container). :has() is try/catch-wrapped.
 */
export const COMPOSER_CONTAINERS: readonly string[] = [
  "fieldset:has(div.ProseMirror)",
  '[data-testid="chat-input-grid-container"]',
  "fieldset",
];

/** Candidate sticky/fixed page headers, in priority order. */
export const HEADERS: readonly string[] = ['[data-testid="page-header"]', "main header", "header"];
