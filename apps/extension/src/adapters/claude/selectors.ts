/**
 * Every Claude-specific selector and URL pattern lives here (spec §10).
 *
 * Two layouts are supported:
 * - The transcript layout, checked on the live site (signed in) on 2026-12-06. The conversation is
 *   a virtualized list: one slot element per message, in order. Only slots near the viewport are
 *   rendered (`[data-testid="transcript-row"]`, with `data-index`); the others are empty
 *   placeholder divs with an estimated height. The same element becomes the row when it renders.
 * - The older layout (`[data-test-render-count]` turns, font-claude-* wrappers), kept as a fallback.
 *   Not checked against the live site.
 *
 * Prefer semantic attributes (data-testid, data-is-streaming, aria-label) over generated class
 * names. Bump ADAPTER_VERSION in adapter.ts whenever anything here changes.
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

// ---- Transcript layout (live, 2026-12-06) ---------------------------------

/** A rendered message slot; its parent holds one child per message (rendered or placeholder). */
export const ROW = '[data-testid="transcript-row"]';
/** Position of a rendered row in the conversation (0-based). */
export const ROW_INDEX_ATTR = "data-index";
/** The message inside a row: data-perf-row is "human" or "assistant", data-of the message id. */
export const ROW_ARTICLE = "article[data-perf-row]";
export const ROW_ROLE_ATTR = "data-perf-row";
export const ROW_ROLE_USER = "human";
export const ROW_ROLE_ASSISTANT = "assistant";
export const ROW_ID_ATTR = "data-of";
/** A streaming row (attribute on the article). */
export const ROW_STREAMING_TRUE = '[data-perf-row-streaming="true"]';
/** The scrolling element of the conversation column. */
export const SCROLLERS: readonly string[] = ['[data-autoscroll-container="true"]'];

/**
 * User message body (fairly stable data-testid; present in both layouts).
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
  '[data-testid="assistant-message"], [data-is-streaming], .font-claude-response, .font-claude-message';

/**
 * Turn wrapper (UNVERIFIED): used only to detect "turns exist but no role
 * markers" => layout-changed. Not used for message extraction.
 */
export const TURN = "[data-test-render-count]";

/**
 * Thread container used to scope queries and the MutationObserver, in priority order.
 * The page has more than one <main> (2026-12: an empty app-frame main comes first), so after these
 * the adapter takes the MAIN_ROOTS element that holds messages; document.body as last resort.
 */
export const THREAD_ROOTS: readonly string[] = [
  '[data-testid="transcript-list"]',
  '[data-testid="chat-column"]',
  "main[data-holds-transcript]",
];
export const MAIN_ROOTS = 'main, [role="main"]';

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
  '[data-testid*="artifact"], [class*="artifact"], [data-testid*="tool"], [data-testid="TurnStatus"], [data-testid="message-actions"], [role="toolbar"], button, [role="button"], svg';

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
export const HEADERS: readonly string[] = [
  '[data-testid="chat-header"]',
  '[data-testid="page-header"]',
  "main header",
  "header",
];
