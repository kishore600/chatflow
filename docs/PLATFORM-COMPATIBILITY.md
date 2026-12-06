# ChatFlow Platform Compatibility

Status: draft. Source of truth: `SPEC.md` (sections 4, 10, 14, 18). This file records what is supported, what is not, and how a platform earns a support claim.

## Support matrix

| Platform | Priority | Status | Notes |
|---|---|---|---|
| ChatGPT Web (`chatgpt.com`, `chat.openai.com`) | P0 | In development — unverified on live site | First adapter and acceptance-test platform. Fixture tests exist only in plan; no live-site pass recorded |
| Claude Web | P1 | Not started | Add after the ChatGPT adapter is stable |
| Gemini Web | P1 | Not started | Add after the ChatGPT adapter is stable |
| NotebookLM Web | P1 | Not started | Add after the ChatGPT adapter is stable |
| Perplexity Web | Later | Not started | Separate adapter and validation |
| Other Chromium browsers (Edge, Brave, etc.) | Later | Not started | Verify extension APIs and install path first |
| Native desktop AI apps (Claude Desktop, ChatGPT Desktop, Claude Code terminal) | — | Not supported | See reasons below |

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
Host permission added (manifest host_permissions only, no wider): [ ]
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
