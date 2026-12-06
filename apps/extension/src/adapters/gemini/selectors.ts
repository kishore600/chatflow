/**
 * Every Gemini-specific selector and URL pattern lives here (spec §10).
 *
 * UNVERIFIED: none of these have been checked against the live site (no login
 * available). They reflect Gemini web's Angular DOM as commonly observed in
 * 2025-2026. Prefer custom element tag names and aria/data attributes over
 * generated classes. Entries flagged LEAST CERTAIN are guesses.
 * Bump ADAPTER_VERSION in adapter.ts whenever anything here changes.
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

/** Chat history root used to scope queries and the MutationObserver (narrowest first). */
export const THREAD_ROOTS: readonly string[] = [
  "infinite-scroller",
  ".chat-history",
  "chat-window",
  "main",
  '[role="main"]',
];

/** Streaming: stop button anywhere, or a busy marker inside the LAST model response. */
export const STOP_BUTTON = 'button[aria-label*="Stop"], button.stop, .send-button.stop';
/** LEAST CERTAIN: pending/loading markers inside the last model-response. */
export const PENDING_IN_RESPONSE = '[aria-busy="true"], .pending-response, .response-container.pending, mat-progress-bar';
/** Idle: send (or mic when empty) button. */
export const SEND_BUTTON: readonly string[] = [
  'button[aria-label*="Send"]',
  ".send-button:not(.stop)",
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
