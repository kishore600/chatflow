/**
 * Every Gemini-specific selector and URL pattern lives here (spec §10).
 *
 * Checked against the live site (signed in, Workspace account) on 2026-12-06: the conversation,
 * message elements, container ids, answer body and composer below match. Entries flagged
 * LEAST CERTAIN were not seen live. Prefer custom element tag names and aria/data attributes over
 * generated classes. Bump ADAPTER_VERSION in adapter.ts whenever anything here changes.
 */

export const HOSTS: readonly string[] = ["gemini.google.com"];

/**
 * /app/<hex id>, /u/<n>/app/<id>, /gem/<gem>/<id>, /u/<n>/gem/<gem>/<id>.
 * Group 1 = conversation id. Hex-only so /app/download etc. are not mistaken for chats.
 * LEAST CERTAIN: id alphabet. If it changes, messages with no matching id degrade to "pending-new-chat".
 */
export const CONVERSATION_PATH = /^\/(?:u\/\d+\/)?(?:app|gem\/[^/]+)\/([0-9a-fA-F]{8,})\/?$/;

/** One exchange: a user-query plus its model-response. The id attribute (if any) keys messages. */
export const CONTAINER = "conversation-container, .conversation-container";

/** Message elements. Second form in each list is a LEAST CERTAIN class fallback. */
export const USER_MESSAGE = "user-query, .user-query-container";
export const MODEL_MESSAGE = "model-response, .response-container";
export const ANY_MESSAGE = `${USER_MESSAGE}, ${MODEL_MESSAGE}`;

/** Where the user's text lives inside user-query, in priority order. */
export const USER_TEXT: readonly string[] = [".query-text", "user-query-content"];

/** Visually hidden accessibility prefixes ("You said") that must not leak into labels. */
export const HIDDEN_TEXT = ".cdk-visually-hidden, .visually-hidden";

/** Rendered answer body inside model-response. */
export const ANSWER_BODY: readonly string[] = ["message-content", ".markdown"];

/**
 * Chat history root used to scope queries and the MutationObserver, in priority order. The side
 * nav's conversation list is also an <infinite-scroller> and comes first in the page (2026-12), so
 * the adapter takes the first candidate that holds messages, else the first one found.
 */
export const THREAD_ROOTS: readonly string[] = [
  '[data-test-id="chat-history-container"]',
  "#chat-history",
  "infinite-scroller",
  ".chat-history",
  "chat-window",
  "main",
  '[role="main"]',
];

/**
 * The conversation's own scroller (overflow-y: scroll), used even before the chat overflows it.
 * Live 2026-12: <infinite-scroller data-test-id="chat-history-container" class="chat-history">.
 */
export const SCROLLERS: readonly string[] = [
  'infinite-scroller[data-test-id="chat-history-container"]',
  "infinite-scroller.chat-history",
];

/** document.title fallback for the title: strip this suffix, ignore the bare product name. */
export const TITLE_SUFFIX = /\s*[-|–—]\s*(?:Google\s+)?Gemini\s*$/i;
export const PRODUCT_TITLE = /^(?:google\s+)?gemini$/i;

/** Streaming: stop button anywhere, or a busy marker inside the LAST model response. */
export const STOP_BUTTON = 'button[aria-label*="Stop"], button.stop, .send-button.stop';
/** LEAST CERTAIN: pending/loading markers inside the last model-response. */
export const PENDING_IN_RESPONSE = '[aria-busy="true"], .pending-response, .response-container.pending, mat-progress-bar';
/** Idle: send button, or the dictation (mic) button shown while the box is empty (live 2026-12). */
export const SEND_BUTTON: readonly string[] = [
  'button[aria-label*="Send"]',
  ".send-button:not(.stop)",
  "speech-dictation-mic-button",
  'button[aria-label*="Microphone"]',
];

/** Composer, in priority order. Element only; never submitted. */
export const COMPOSERS: readonly string[] = [
  'rich-textarea .ql-editor[contenteditable="true"]',
  '[contenteditable="true"][role="textbox"]',
  'rich-textarea [contenteditable="true"]',
  "textarea",
];

/** Selected conversation in the side nav (LEAST CERTAIN; title omitted when absent). */
export const TITLE_SELECTORS: readonly string[] = [
  ".conversation.selected .conversation-title",
  '[aria-current="page"] .conversation-title',
  "conversations-list .selected .conversation-title",
];

/** Candidate sticky/fixed top bars (LEAST CERTAIN). */
export const HEADERS: readonly string[] = ["top-bar-actions", ".top-bar-actions", "header", '[role="banner"]'];

/** Candidate floating composer containers (LEAST CERTAIN). Only counted when positioned and overlapping. */
export const BOTTOM_UI: readonly string[] = ["input-area-v2", "input-area", ".input-area-container", "input-container"];

/** Blocks inside these are not readable content (action buttons, source chips). */
export const BLOCK_SKIP = "button, [role='button']";
