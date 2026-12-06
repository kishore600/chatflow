# ChatFlow

Stay in the conversation. Never lose your place.

ChatFlow is a Chrome extension (and, later, a Windows/macOS desktop companion) that keeps your reading position in long AI conversations, with a question navigator and Follow Latest mode. It works on the AI sites you already use in Chrome, needs no API keys, and never submits messages.

**Status:** Phase 1 prototype. Only ChatGPT Web is in scope, and its selectors have only been tested against synthetic pages so far. See [docs/IMPLEMENTATION.md](docs/IMPLEMENTATION.md).

## Quick start

Requires Node 22+ and pnpm.

```bash
pnpm install
pnpm build            # → apps/extension/dist
```

Load it in Chrome: open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick `apps/extension/dist`. Then open a ChatGPT conversation.

| Shortcut | Action |
|---|---|
| Alt/Option+Shift+L | Toggle Reading Lock |
| Alt/Option+Shift+N | Show/hide navigator |
| Alt/Option+Shift+J | Jump to latest |
| Alt/Option+Shift+↑ / ↓ | Previous / next question (in page, not while typing) |

## Development

```bash
pnpm test             # unit tests (Vitest + jsdom)
pnpm test:e2e         # scroll engine in real Chromium (Playwright)
pnpm test:extension   # builds, then loads the extension against a synthetic ChatGPT-shaped page
pnpm typecheck
pnpm lint
```

## Layout

```
apps/extension/            MV3 extension: content script, popup, service worker
  src/adapters/chatgpt/    ChatGPT adapter (all selectors in selectors.ts)
packages/shared-types/     Provider-agnostic types
packages/adapter-contracts/ PlatformAdapter interface
packages/core/             Scroll engine + reading anchors
tests/                     Adapter fixtures, Playwright suites
docs/                      PRD, architecture, UI/UX, implementation, testing, privacy, compatibility
SPEC.md                    Original product specification
```
