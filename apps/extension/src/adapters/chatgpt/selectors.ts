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
export const CONVERSATION_PATH = /^\/(?:g\/[^/]+\/)?u?c\/([A-Za-z0-9_-]+)\/?$/;
/**
 * Two page layouts exist (verified against chatgpt.com on 2026-12-06):
 *  - "classic": article[data-testid=conversation-turn-N] > [data-message-author-role][data-message-id],
 *    scrolled inside an inner container.
 *  - "octane" (the newer web app, seen signed-out at /uc/<id>): ol[data-conversation-transcript] >
 *    li[data-message-role][id], with the whole document scrolling. "/uc/" is its conversation path.
 *  - "app shell" (signed-in chatgpt.com, verified 2026-12-06): div[data-virtualized-turn] holds
 *    one exchange: the question [data-accepted-prompt-id=<id>] and the shown answer
 *    [data-chatgpt-assistant-response] (with [data-response-body=<id>] inside). An inner
 *    .thread-scroll-container scrolls. The app keeps the PREVIOUS chat mounted in a hidden <main>,
 *    so every lookup prefers the rendered (visible) match.
 * The adapter accepts all three; selectors below list every form.
 */
/** Conversation id carried in the DOM (octane layout); used when the URL has none. */
export const CONVERSATION_ID_ATTR = "data-conversation-id";

/**
 * One conversation turn. A turn may hold one or several message elements.
 * Fallback: when absent we operate on MESSAGE directly.
 */
export const TURN = 'article[data-testid^="conversation-turn-"], li[data-message-role], [data-virtualized-turn]';
/** An octane-layout message; the document (not an inner container) scrolls in this layout. */
export const OCTANE_MESSAGE = "li[data-message-role]";

/**
 * The element carrying the role and id. data-message-author-role is "user" |
 * "assistant" (also "system"/"tool" which we ignore).
 */
export const MESSAGE =
  "[data-message-author-role], li[data-message-role], [data-accepted-prompt-id], [data-chatgpt-assistant-response]";
/** App-shell layout: a user question (attribute value is its id) and the answer shown for it. */
export const APP_USER_ID_ATTR = "data-accepted-prompt-id";
export const APP_ASSISTANT_ATTR = "data-chatgpt-assistant-response";
/** Inside an app-shell answer: the element whose attribute value is the answer's message id. */
export const APP_RESPONSE_BODY_ATTR = "data-response-body";
/** Role attributes, classic first. */
export const ROLE_ATTRS: readonly string[] = ["data-message-author-role", "data-message-role"];
/** Stable provider message id (uuid). Basis of keyConfidence "provider-id". */
export const MESSAGE_ID_ATTR = "data-message-id";
/** Octane messages carry their uuid as the element id. */
export const OCTANE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * The user's own words inside a user message (octane). The message element also holds an
 * attribution heading and action buttons, which must not leak into navigator labels.
 */
export const USER_TEXT = "[data-user-message-copy], [data-user-message-bubble]";
/** App shell: per-turn state; "complete" once the answer is finished. Streaming value unverified. */
export const TURN_STATE_ATTR = "data-talvt-turn-state";
/** App shell: the voice button shows only while the composer is idle and empty. */
export const APP_IDLE = "[data-composer-voice-start]";

/**
 * Thread container used to scope queries and the MutationObserver.
 * Fallback chain: first match wins; document.body as last resort (in adapter).
 */
export const THREAD_ROOTS: readonly string[] = ["main", '[role="main"]'];

/** Rendered markdown inside assistant messages. Second form is a class-substring fallback. */
export const MARKDOWN = "[data-dil-response], [data-assistant-markdown-root], .markdown, [class*='markdown']";

/**
 * Readable blocks. Nested matches (p inside li, p inside blockquote, li inside
 * li) are filtered out by the adapter; only outermost blocks are returned.
 */
export const READING_BLOCKS = "p, li, pre, h1, h2, h3, h4, h5, h6, blockquote, table";

/** Streaming signals. */
export const STOP_BUTTON = '[data-testid="stop-button"], button[aria-label="Stop streaming"]';
/** Octane: the message being written carries this attribute. */
export const STREAMING_MESSAGE = "[data-message-streaming]";
/**
 * Octane: one submit button whose aria-label flips to its data-stop-label while an answer is
 * written (compared in the adapter, so it works in every UI language).
 */
export const COMPOSER_SUBMIT = "button[data-composer-submit]";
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
  '[data-chatgpt-composer] [contenteditable="true"]',
  "textarea[data-mobile-composer-prompt]",
  'div.ProseMirror[contenteditable="true"]',
  "textarea",
];

/** Candidate sticky/fixed page headers, in priority order. */
export const HEADERS: readonly string[] = ["#page-header", "[data-ds-top-chrome]", "main header", "header"];

/**
 * Composer container (UNVERIFIED), in priority order. Used for getBottomInset():
 * the floating composer block that overlaps the bottom of the scroll viewport.
 * :has() is wrapped in try/catch by the adapter; plain `form` is the fallback.
 */
export const COMPOSER_CONTAINERS: readonly string[] = [
  "form:has(#prompt-textarea)",
  "footer[data-ds-composer]",
  "[data-chatgpt-composer]",
  "#thread-bottom-container",
  "form:has(div.ProseMirror[contenteditable])",
  "main form",
];
