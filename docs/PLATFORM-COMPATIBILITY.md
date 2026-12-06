# ChatFlow Platform Compatibility

Status: draft. Source of truth: `SPEC.md` (sections 4, 10, 14, 18). This file records what is supported, what is not, and how a platform earns a support claim.

## Support matrix

Status key: **implemented, fixture-tested, live site unverified** means the adapter passes its synthetic fixture suite and the extension e2e, but no selector has been checked against the real site. That is not a support claim (see Support rule).

| Platform | Adapter version | Status | Live-site check | Notes |
|---|---|---|---|---|
| ChatGPT Web (`chatgpt.com`, `chat.openai.com`) | 0.4.0 | Implemented, fixture-tested, partly checked live | 2026-12-06, Chrome on macOS: conversation detected, questions listed once each, jump to question (signed out and signed in) | Three layouts (classic, signed-out `/uc/`, signed-in app shell). Signed-in chats unmount far turns; the list remembers questions once seen. Not yet checked live: Reading Lock while a signed-in answer streams, Follow Latest, bookmarks. Selectors in `adapters/chatgpt/selectors.ts` |
| Claude Web (`claude.ai`) | 0.2.0 | Implemented, fixture-tested, partly checked live | 2026-12-06, Chrome on macOS, signed in: conversation detected, every question listed (24-message chat), jump to a question the page had not rendered, top bar and chat box measured, reading blocks found | The page has two `<main>` elements and a virtualized transcript: one slot per message, only slots near the viewport rendered. Unrendered questions are listed as "(not loaded yet)" until seen once. The older layout is kept as a fallback. Not yet checked live: Reading Lock while an answer streams, Follow Latest, Ask in place's quote in the chat box. Selectors in `adapters/claude/selectors.ts` |
| Gemini Web (`gemini.google.com`) | 0.2.0 | Implemented, fixture-tested, partly checked live | 2026-12-06, Chrome on macOS, signed in (Workspace account), short chat: conversation detected, question and answer found with container-id keys, scroller, chat box area, idle state and title | The side nav's conversation list is also an `<infinite-scroller>` and comes first, so the adapter takes the candidate that holds messages. Not yet checked live: a long chat (older turns loading as you scroll up), Reading Lock while an answer streams, the Stop button's label. Selectors in `adapters/gemini/selectors.ts` |
| NotebookLM Web (`notebooklm.google.com`) | 0.1.0 | Implemented, fixture-tested, live site unverified | Not done | |
| Perplexity Web | n/a | Not started | | |
| Other Chromium browsers | n/a | Not tested | | Chrome 116+ is the target |
| Native desktop AI apps (Claude Desktop, ChatGPT Desktop, Claude Code terminal) | n/a | Not supported | | See below |

Versions come from `ADAPTER_VERSION` in each `apps/extension/src/adapters/<platform>/adapter.ts`.

### Ask in place (extension 0.2.0): placing the quote in the chat box

ChatFlow never sends. It writes a textarea through the native value setter plus an `input` event; for rich editors it dispatches a synthetic paste (ProseMirror on ChatGPT signed in and Claude, Quill on Gemini handle paste themselves), then falls back to `insertText` only if the box did not change. The pasted draft ends with a non-breaking space, deleted right after (only if it is still last and the caret is still in the box), so editors that trim pasted text still leave the caret on its own line. When neither lands, the quote goes to the clipboard and the user is told.

| Site | Chat box | Status |
|---|---|---|
| ChatGPT signed out | `<textarea>` | Checked live 2026-12-06 in a clean browser: the draft lands, ChatGPT shows its Send button, nothing sent, cleared afterwards |
| ChatGPT signed in | ProseMirror | Stand-in page only (`ask-in-place.spec.ts`); to check live |
| Claude | ProseMirror (tiptap), found live 2026-12-06 | Composer found live; placing the quote not checked live (no typing in a real account) |
| Gemini | Quill (trims trailing line breaks and spaces from a paste) | Checked live 2026-12-06 in signed-out Gemini: the quote, a blank line, the caret on its own line; nothing sent, cleared afterwards. A new turn's key change (no id until the reply starts) is covered on a stand-in page (`ask-in-place-gemini.spec.ts`), not seen live |
| NotebookLM | textarea | Not checked live |

### Desktop companion

| OS | Build | Status |
|---|---|---|
| macOS (arm64, x64) | dmg + zip, unsigned | Built; packaged app smoke-tested (arm64); dev build covered by the Electron e2e. Not notarized |
| Windows (x64, arm64) | NSIS installer, unsigned | Built on macOS; **not run on Windows**. Not code-signed |

Browser target for the first release: Google Chrome on Windows and macOS.

## Native desktop apps: not supported

The first release does not promise direct control of separately installed AI desktop apps or terminal sessions. The reasons (SPEC 4.2):

- **Accessibility exposure varies.** Direct message detection and scroll control need OS accessibility APIs: UI Automation on Windows, and Accessibility APIs on macOS, which require explicit user permission. An app that does not expose the needed information cannot be supported.
- **Per-app validation.** Each native app needs its own validation. Nothing generalizes from one to another.
- **Terminal sessions are a different problem.** Coding-agent terminals are not chat webpages and need separate session integration.

When an app does not expose the required information, ChatFlow shows an explicit unsupported state. It must not show controls that appear to work but do nothing.

The desktop companion may still offer global shortcuts and a floating panel that show the active supported browser tab.

## Support rule

**No claim of support without a passing adapter suite.**

A platform may be described as "supported" in release notes, the website, the store listing, or onboarding only when all of the following hold:

1. Its adapter passes the fixture suite (`tests/adapter-fixtures/<platform>/`) in `pnpm test`.
2. It passes the manual checklist from `TESTING.md` on the live site, on the stated OS and Chrome version.
3. The matrix above is updated with the date, the Chrome version, and the adapter version that were tested.
4. Known gaps (for example, edited responses not offered by the site) are listed in the matrix row.

"In development" and "unverified" are the honest labels until those conditions hold. Do not upgrade a status from a demo or a single manual run.

## Adapter checklist (new platform)

Copy this block into the PR for each new platform. Every item must be checked or marked N/A with a reason.

```
Platform: ______________________   Adapter version: ________
Host match added (manifest content_scripts matches; the manifest has no host_permissions): [ ]
Reason for host permission documented in PRIVACY.md: [ ]

Adapter contract (SPEC section 10)
[ ] Implements the PlatformAdapter interface in packages/adapter-contracts
[ ] Detects conversation container and user/assistant message nodes
[ ] Produces stable message keys (provider IDs preferred); documents confidence level
[ ] Assigns ordinals and keeps them stable across streaming rerenders
[ ] Reports health: detected / degraded / not found, never silent failure
[ ] Scopes DOM observers to the conversation container; disconnects on teardown
[ ] Does not read cookies, storage auth values, or tokens
[ ] Does not submit prompts or click send

Fixtures (tests/adapter-fixtures/<platform>/)
[ ] short-answer, long-answer, streaming, regenerated fixtures added
[ ] virtualized or lazy-loaded list fixture added, if the site uses one
[ ] fixture contains only synthetic text
[ ] expectations file for each fixture
[ ] fixture tests pass under pnpm test

Live site (manual, TESTING.md checklist)
[ ] All SPEC 15.1 scenarios run on the live site, results recorded
[ ] Reading Lock acceptance passed (SPEC 15.2)
[ ] Navigator acceptance passed (SPEC 15.2)
[ ] Tested on Windows and macOS, with Chrome version: ________

Repository
[ ] Matrix in this file updated with status, date, versions, and known gaps
[ ] pnpm test, pnpm typecheck, pnpm lint, pnpm build all pass
[ ] Privacy review: no conversation text in logs or diagnostics
```

## Adapter failure handling

- Health checks run on the adapter, and status is shown in the extension and companion.
- If the DOM changes and detection fails, the adapter reports "degraded" and the UI explains it. It does not guess.
- A regression caused by a provider DOM change is fixed by updating the adapter and its fixtures in the same PR.

## Review triggers

Revisit this matrix when:

- A provider changes its DOM or message rendering.
- Chrome changes extension APIs relevant to content scripts or host permissions.
- A P1 platform moves to active development.
- A native app adds an accessibility or automation interface.
