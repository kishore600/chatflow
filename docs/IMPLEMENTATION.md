# ChatFlow Implementation Plan

Source: [SPEC.md](../SPEC.md) §9, §16, §20. Related: [PRD.md](PRD.md), [ARCHITECTURE.md](ARCHITECTURE.md), [UI-UX.md](UI-UX.md), [TESTING.md](TESTING.md), [PRIVACY.md](PRIVACY.md), [PLATFORM-COMPATIBILITY.md](PLATFORM-COMPATIBILITY.md).

**Current status (2026-12-06): Phases 0-5 built; Phase 6 not started. Version 0.1.0, unsigned.** Nothing has been verified on the live sites; Windows build not run on Windows.

## 1. Phase plan (SPEC §16)

| Phase | Scope | Exit condition | Status |
|---|---|---|---|
| 0 Feasibility and spec | Permissions and URLs, inspect ChatGPT structure, prototype anchor restoration, validate loopback comms, write docs | Prototype preserves an anchor on a real ChatGPT conversation without any AI API | Docs and contracts done. Loopback comms validated by the real desktop e2e. **Real-page validation not done** (synthetic fixtures only) |
| 1 ChatGPT extension MVP | MV3 extension, ChatGPT adapter, Reading Lock, manual override, Follow Latest, navigator, popup | Core use case reliable on long ChatGPT conversations | Built and fixture/e2e tested. **Live ChatGPT not verified** |
| 2 Desktop companion MVP | Electron main/renderer, floating panel, tray/menu bar, authenticated local service, pairing, active-tab status, global shortcuts, preferences | Desktop controls the ChatGPT tab via the extension | Built. Real Electron + real Chromium extension e2e passes (12 tests) |
| 3 Multi-platform adapters | Claude, Gemini, NotebookLM, one at a time with fixtures | Each has its own passing compatibility suite | Built: fixture suites and per-platform e2e pass. **Live sites not verified** |
| 4 Productivity | Bookmarks, notes, history, export/delete, onboarding | Users can organize and revisit locations | Built (bookmarks with notes, history, export/delete, onboarding in both apps). Desktop bookmark search included; no cross-conversation text search |
| 5 Release hardening | Packaging, signing/notarization, updates, crash handling, a11y, multi-monitor, uninstall cleanup | Installers pass release checklist | Partly done: unsigned mac/Windows installers, crash/log handling, bounds handling, uninstall cleanup, updater plumbing. **Signing, notarization, update feed, Windows run-test, manual a11y/multi-monitor passes remain** ([RELEASE.md](RELEASE.md)) |
| 6 Native integrations (optional) | Claude Desktop, ChatGPT Desktop, UIA, macOS Accessibility | Each separately tested | Not started; not supported |

At the end of every phase (SPEC §20): summarize what works, list changed files, run tests and report, document limitations, name the next task.

## 2. Decisions made

| # | Decision | Reason |
|---|---|---|
| 1 | **pnpm workspace** (`apps/*`, `packages/*`) | Matches SPEC §8.1; strict dependency graph; `workspace:*` links for internal packages |
| 2 | **TypeScript pinned to `~5.9`** | The TS 7 native compiler is released, but typescript-eslint does not support it yet. Revisit when it does |
| 3 | **Internal packages consumed as TS source** (`exports` point to `src/index.ts`); no per-package build step | Removes build ordering and stale-dist problems. Bundler (esbuild) and Vitest both read TS directly. `tsc --noEmit` at the root does the type checking |
| 4 | **Extension bundled with esbuild directly, not Vite** | MV3 content scripts must be classic (non-module) scripts, so one IIFE bundle per entry is simplest. A custom `build.mjs` does exactly that. The extension popup, options and onboarding pages are plain DOM (esbuild too); Vite is used only for the desktop React renderer |
| 5 | **Prototype in-page navigator is plain DOM in a Shadow DOM root; no React in the content script yet** | Style isolation from the host page, small bundle, no framework in the page context. Revisit as UI grows |
| 6 | **Vitest + jsdom with stubbed layout** for unit tests; real-layout tests via Playwright (`tests/scroll-e2e`, `tests/extension-e2e`) | jsdom has no layout, so tests stub `getBoundingClientRect`, `scrollTop`, etc. to exercise engine logic deterministically. Real scroll behaviour needs a real browser; see [TESTING.md](TESTING.md) |
| 7 | **Desktop = Electron 45**, main process bundled with esbuild, renderer with Vite + React; `node:sqlite` for storage; loopback WebSocket (`ws`) as the only transport | Native Messaging not built, per SPEC "do not build both" |
| 8 | **Bookmarks and history are owned by the extension**; the desktop stores no bookmarks (it fetches them on demand with LIST_BOOKMARKS) and keeps only its own settings/device list | Resolves the authority question; standalone extension keeps working |
| 9 | **Mutual HMAC challenge-response; per-device keys. Desktop encrypts keys with the OS keychain (safeStorage); extension keeps a non-extractable CryptoKey in IndexedDB** | Closes the pairing-storage open item |

Root scripts: `build` (extension bundle), `test` (vitest run), `typecheck` (`tsc -p tsconfig.json --noEmit`), `lint` (eslint), `format` (prettier). `tsconfig.base.json` is strict with `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `isolatedModules`, Bundler resolution.

## 3. Repository layout (as it is)

```text
chatflow/
├── apps/
│   ├── extension/    MV3: src/{adapters,content,background,storage,popup,options,onboarding}, manifest/, build.mjs
│   └── desktop/      Electron: src/{main,shared,renderer}, electron-builder.yml, resources/
├── packages/         shared-types, adapter-contracts, core, messaging
├── tests/            adapter-fixtures, scroll-e2e, extension-e2e, desktop-e2e
├── scripts/          zip-extension.mjs
├── release/          extension zip (desktop installers are in apps/desktop/release)
└── docs/
```

Differences from the SPEC §9 layout: `core` is one package (no `scroll-engine/`, `anchors/` split); there are no separate `storage`, `settings` or `ui` packages (storage lives in each app); unit tests sit next to the code, not in `tests/unit`.

## 4. Next tasks

1. Verify every adapter on its live site with the manual checklist; fix selectors; record dates and versions in [PLATFORM-COMPATIBILITY.md](PLATFORM-COMPATIBILITY.md). This is the main gate to calling anything "supported".
2. Run the Windows installer on real Windows 10/11 (x64 and arm64 if possible).
3. Obtain certificates; sign and notarize ([RELEASE.md](RELEASE.md) sections 2-3).
4. Configure a publish feed and test auto-update.
5. Chrome Web Store submission and final public privacy policy.
6. Manual accessibility, multi-monitor and idle-resource measurements.
7. Phase 6 only after the above, one native app at a time.

## 5. Open questions

- Whether `Option+Shift+letter` collides with macOS special characters on real keyboards (verify manually).
- Retention for question labels held in the desktop's memory (privacy item).
- SPEC §3 Use case D (cross-platform) is now technically possible but unverified on live sites.
- Proposed contract changes from the prototype (`getBottomInset`, `messageOrdinal`, `follow-resumed`) were implemented; confirm nothing is left in SPEC to reconcile.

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
- 2026-12-06: Phases 2-5 built. Summary:
  - Phase 2: Electron desktop app (main window, floating panel, tray/menu bar, global shortcuts, launch at login). Loopback WebSocket service on 127.0.0.1:47615-47617, protocol v1 in `packages/messaging`, pairing with a 12-character one-time code (5 min, 5 attempts), mutual HMAC-SHA256 device keys, origin check, rate limit, idle/session timeouts. Extension side: `desktop-link.ts`, `tab-tracker.ts`, `commands.ts`.
  - Phase 3: Claude, Gemini and NotebookLM adapters (0.1.0; ChatGPT 0.2.0) with fixtures and a per-platform e2e (`platforms.spec.ts`). Selectors are unverified on live sites.
  - Phase 4: bookmarks (notes, reopen, desktop list on demand, Alt+Shift+B), history, export/delete, onboarding in both apps, options page.
  - Phase 5: electron-builder config (unsigned), mac dmg/zip arm64+x64, Windows NSIS x64+arm64 (built on macOS, not run on Windows), extension zip script, crash dumps, rotating log, diagnostics, updater plumbing ("not configured" without feed), bounds re-clamping, clean Windows uninstall.
  - Tests at this point: 504 unit (21 files), 10 scroll e2e, 13 extension e2e, 12 desktop e2e, 2 packaged smoke. macOS packaged app smoke-tested.
  - Open: live-site verification, Windows run, signing/notarization, update feed, Web Store. See [RELEASE.md](RELEASE.md).
