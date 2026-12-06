/**
 * Every NotebookLM-specific selector and URL pattern lives here (spec §10).
 *
 * UNVERIFIED: none of these have been checked against the live site (no login
 * available). NotebookLM is a three-pane Angular app (sources | chat | studio);
 * only the chat pane is ever queried, so every selector below except HOSTS,
 * CHAT_ROOTS and TITLE_SELECTORS is evaluated inside the chat panel root.
 * Entries flagged LEAST CERTAIN are guesses. Bump ADAPTER_VERSION in adapter.ts
 * whenever anything here changes.
 */

export const HOSTS: readonly string[] = ["notebooklm.google.com"];

/** /notebook/<id> (also /u/<n>/notebook/<id>). Group 1 = notebook id. The chat is per notebook. */
export const NOTEBOOK_PATH = /^\/(?:u\/\d+\/)?notebook\/([A-Za-z0-9_-]+)\/?$/;

/** Chat pane root, in priority order. Everything else (sources, studio) is ignored. */
export const CHAT_ROOTS: readonly string[] = ["chat-panel", "section.chat-panel", ".chat-panel"];

/** Scrollable chat area inside the root; used when there are no messages yet (LEAST CERTAIN). */
export const CHAT_SCROLLERS: readonly string[] = [".chat-panel-content", ".chat-scroll-container"];

/** One message (or one question/answer pair, split further by role markers). */
export const MESSAGE_UNITS = "chat-message, .chat-message-pair";

/**
 * Role markers. Substring-class forms are LEAST CERTAIN fallbacks. A unit may contain both
 * (a pair) or one; a unit with neither but wrapped by one is classified by its wrapper.
 */
export const USER_MARKER = ".from-user-container, [class*='from-user']";
export const ASSISTANT_MARKER = ".to-user-container, [class*='to-user']";
export const ANY_MARKER = `${USER_MARKER}, ${ASSISTANT_MARKER}`;

/** Text body inside a message, priority order. */
export const TEXT_BODY: readonly string[] = [".message-text-content", "mat-card-content"];

/** Excluded from labels and keys: citation buttons and visually hidden prefixes. */
export const EXCLUDED_TEXT = "button, [role='button'], .citation-marker, .cdk-visually-hidden, .visually-hidden";

/** Blocks inside these are citations/controls, not readable content. */
export const BLOCK_SKIP = "button, [role='button'], .citation-marker";

/** Streaming: stop button in chat panel, or a loading marker in the LAST assistant message (LEAST CERTAIN). */
export const STOP_BUTTON = 'button[aria-label*="Stop"]';
export const LOADING_IN_MESSAGE = ".thinking-message, .loading-indicator, .typing-indicator, mat-progress-bar, [aria-busy='true']";
/** Idle: submit button in the chat panel (LEAST CERTAIN). */
export const SUBMIT_BUTTON: readonly string[] = ['button[aria-label="Submit"]', "button.submit-button"];

/** Composer inside the chat panel, in priority order. Element only; never submitted. */
export const COMPOSERS: readonly string[] = [
  "textarea.query-box-input",
  'textarea[aria-label="Query box"]',
  "textarea",
];

/** Notebook title; lives in the page header outside the chat panel (LEAST CERTAIN). */
export const TITLE_SELECTORS: readonly string[] = [
  ".notebook-title",
  "editable-project-title input",
  "input.title-input",
  '[aria-label="Notebook title"]',
];

/** Sticky headers inside the chat panel (LEAST CERTAIN). */
export const HEADERS: readonly string[] = [".chat-panel-header", "chat-panel header", "header"];

/** Floating query box containers inside the chat panel (LEAST CERTAIN). Counted only when positioned and overlapping. */
export const BOTTOM_UI: readonly string[] = [".query-box", "query-box", ".chat-input-container", ".chat-panel-footer"];
