# ChatFlow Implementation Plan

Source: [SPEC.md](../SPEC.md) §9, §16, §20. Related: [PRD.md](PRD.md), [ARCHITECTURE.md](ARCHITECTURE.md), [UI-UX.md](UI-UX.md), [TESTING.md](TESTING.md), [PRIVACY.md](PRIVACY.md), [PLATFORM-COMPATIBILITY.md](PLATFORM-COMPATIBILITY.md).

**Current status: Phase 0/1 in progress.** Monorepo and type contracts exist; the ChatGPT adapter, scroll engine and extension shell are being built.

## 1. Phase plan (SPEC §16)

| Phase | Scope | Exit condition | Status |
|---|---|---|---|
| 0 Feasibility and spec | Permissions and URLs, inspect ChatGPT structure, prototype anchor restoration, validate loopback comms, write docs | Prototype preserves an anchor on a real ChatGPT conversation without any AI API | In progress (docs, contracts done; real-page validation and loopback check pending) |
| 1 ChatGPT extension MVP | MV3 extension, ChatGPT adapter, message detection, Reading Lock, manual override, Follow Latest, timeline, jump-to-question, minimal popup | Core use case reliable on long ChatGPT conversations | In progress |
| 2 Desktop companion MVP | Electron main/renderer, floating panel, tray/menu bar, authenticated local service, pairing, active-tab status, global shortcuts, preferences | Desktop controls the ChatGPT tab via the extension | Not started |
| 3 Multi-platform adapters | Claude, Gemini, NotebookLM, one at a time with fixtures | Each has its own passing compatibility suite | Not started |
| 4 Productivity | Bookmarks, notes, metadata search, history, export/delete, onboarding | Users can organize and revisit locations | Not started |
| 5 Release hardening | Packaging, signing/notarization, updates, crash handling, a11y, multi-monitor, uninstall cleanup | Installers pass release checklist | Not started |
| 6 Native integrations (optional) | Claude Desktop, ChatGPT Desktop, UIA, macOS Accessibility | Each separately tested; do not delay browser product | Not started |

At the end of every phase (SPEC §20): summarize what works, list changed files, run tests and report, document limitations, name the next task.

## 2. Decisions made

| # | Decision | Reason |
|---|---|---|
| 1 | **pnpm workspace** (`apps/*`, `packages/*`) | Matches SPEC §8.1; strict dependency graph; `workspace:*` links for internal packages |
| 2 | **TypeScript pinned to `~5.9`** | The TS 7 native compiler is released, but typescript-eslint does not support it yet. Revisit when it does |
| 3 | **Internal packages consumed as TS source** (`exports` point to `src/index.ts`); no per-package build step | Removes build ordering and stale-dist problems. Bundler (esbuild) and Vitest both read TS directly. `tsc --noEmit` at the root does the type checking |
| 4 | **Extension bundled with esbuild directly, not Vite** | MV3 content scripts must be classic (non-module) scripts, so one IIFE bundle per entry is simplest. A custom `build.mjs` does exactly that. Vite remains the plan for React UIs (popup/options, desktop renderer) when they exist |
| 5 | **Prototype in-page navigator is plain DOM in a Shadow DOM root; no React in the content script yet** | Style isolation from the host page, small bundle, no framework in the page context. Revisit as UI grows |
| 6 | **Vitest + jsdom with stubbed layout** for unit tests; real-layout tests via Playwright (`tests/scroll-e2e`, `tests/extension-e2e`) | jsdom has no layout, so tests stub `getBoundingClientRect`, `scrollTop`, etc. to exercise engine logic deterministically. Real scroll behaviour needs a real browser; see [TESTING.md](TESTING.md) |
| 7 | **Desktop (Electron) not started**; `apps/desktop` reserved for Phase 2 | SPEC §20: browser product first, do not build both transports prematurely |

Root scripts: `build` (extension bundle), `test` (vitest run), `typecheck` (`tsc -p tsconfig.json --noEmit`), `lint` (eslint), `format` (prettier). `tsconfig.base.json` is strict with `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `isolatedModules`, Bundler resolution.

## 3. Repository layout (as it is)

```text
chatflow/
├── SPEC.md                      source of truth
├── package.json                 root scripts and dev tooling
├── pnpm-workspace.yaml          apps/*, packages/*
├── tsconfig.base.json           strict shared config
├── tsconfig.json                root typecheck
├── eslint.config.js
├── vitest.config.ts
├── apps/
│   └── extension/               @chatflow/extension (MV3), build.mjs via esbuild
│       ├── manifest/
│       └── src/                 content, background, popup, adapters (growing)
├── packages/
│   ├── shared-types/            provider-agnostic types, DEFAULT_SETTINGS
│   ├── adapter-contracts/       PlatformAdapter, AdapterHealth
│   └── core/                    scroll engine API/types (src/types.ts) and implementation
├── tests/
│   └── adapter-fixtures/        synthetic DOM fixtures per adapter
└── docs/                        PRD, ARCHITECTURE, UI-UX, IMPLEMENTATION (+ PRIVACY, TESTING, PLATFORM-COMPATIBILITY)
```

Differences from SPEC §9 suggested layout: `core` is currently one package (no `scroll-engine/`, `anchors/` etc. sub-packages yet); `messaging`, `storage`, `settings`, `ui`, `apps/desktop`, `tests/unit`, `tests/extension-e2e`, `tests/desktop-e2e` are not created. Split packages out when a second consumer appears, not before.

## 4. Next tasks

Phase 0/1:
1. Implement the ChatGPT adapter against the `PlatformAdapter` contract (detect conversation, messages, roles, scroll container, reading blocks, top inset, composer, streaming state, `observeChanges`, `health`).
2. Build synthetic ChatGPT fixtures in `tests/adapter-fixtures` plus adapter tests (including streaming without duplicates).
3. Inspect a real ChatGPT conversation (manually, user-visible UI only) to confirm selectors, scroll container and keys; record findings and adapter version.
4. Implement the scroll engine per [ARCHITECTURE.md](ARCHITECTURE.md) §4: capture, resolve, threshold correction, user-scroll priority, feedback-loop guard, fallback, Follow mode; unit tests with stubbed layout.
5. Wire content script: adapter selection by URL, engine lifecycle, observer cleanup on navigation (ChatGPT is an SPA).
6. Shadow DOM navigator: question list, search, jump, highlight, mode indicator, reduced-motion handling.
7. MV3 manifest with ChatGPT-only host permissions; minimal service worker; popup (mode, position, navigator toggle, adapter status); settings persistence.
8. Keyboard shortcuts (SPEC §13) in the extension.
9. Manual run on long real conversations to meet the Phase 0 exit condition; document known limitations.
10. Validate loopback WebSocket feasibility from an MV3 service worker (spike only, no product code) to close Phase 0.

Then: optional Playwright real-layout tests; ESLint/Prettier clean-up; begin Phase 2 planning (pairing UX, authoritative-store decision for settings/bookmarks).

## 5. Open questions

- Authority for Bookmarks and UserSettings when both apps are present (SPEC §11.2 says to define it; proposal in ARCHITECTURE §5).
- Whether Phase 0 "validate loopback communication" requires a throwaway server now or can be a documented spike.
- Option+Shift+letter shortcuts may collide with macOS special characters; verify.
- SPEC §3 Use case D requires at least two adapters, so it cannot be demonstrated before Phase 3.

## 6. Status log

Lead updates this section. Newest entry last.

- 2026-12-06: Monorepo scaffolded; contracts in `shared-types`, `adapter-contracts`, `core/src/types.ts`; four project docs written. ChatGPT adapter, engine and extension shell in progress.
- 2026-12-06: Phase 1 prototype working end to end against synthetic pages.
  - `packages/core`: scroll engine + anchors (Reading Lock with threshold correction, user-scroll priority with re-anchor after idle, feedback-loop guard, Follow Latest, navigation). 37 unit tests + 8 real-Chromium Playwright tests.
  - `apps/extension/src/adapters/chatgpt`: ChatGPT adapter, all selectors isolated in `selectors.ts`. 33 fixture tests. **No selector has been verified on the live site yet.**
  - Extension shell: content script (adapter + engine + Shadow-DOM navigator, SPA navigation handling, Alt+Shift+Up/Down), popup, stateless service worker forwarding `chrome.commands`. Messages validated with `parseContentCommand`.
  - `tests/extension-e2e`: loads the built extension in Chromium against a synthetic page served at a chatgpt.com URL (request interception): attaches, Reading Lock holds position, Manual doesn't, Jump to latest, never submits. 4/4.
  - Finding: Chrome's native CSS scroll anchoring (`overflow-anchor`) already absorbs some above-viewport insertions; the extension e2e fixture disables it so the engine is what's tested. Check how the live ChatGPT scroller sets `overflow-anchor` during Phase 0 validation.
  - Proposed contract changes (not yet made): `PlatformAdapter.getBottomInset()` for the composer overlay in follow mode; `messageOrdinal` on `ReadingAnchor`; a `"navigation"` reason on `follow-paused`; a `follow-resumed` event + `isFollowPaused()` on `ScrollEngineApi`.
  - Next: validate selectors and Reading Lock on a real ChatGPT conversation (Phase 0 exit condition), then Phase 2 desktop companion.
