# ChatFlow Testing

Status: measured 2026-12-06. Source of truth: `SPEC.md` (sections 15, 18).

## Suites and current counts

| Layer | Tool | Command | Count |
|---|---|---|---|
| Unit + adapter fixtures | Vitest + jsdom | `pnpm test` | **572 tests in 24 files** (core incl. `restoreAnchor`, messaging handshake/pairing, desktop main + renderer, extension incl. Ask in place drafts/follow-up tracking/storage, adapter registry and the four adapters) |
| Scroll engine, real layout | Playwright (Chromium) | `pnpm test:e2e` | **10** (nested and document scrollers) |
| Extension e2e | Playwright + built extension | `pnpm test:extension` (or `npx playwright test -c tests/extension-e2e` after `pnpm build`) | **26**: `extension.spec.ts` (attach, Reading Lock, Manual, jump to latest, never submits, command validation, options/onboarding), `platforms.spec.ts` (all four sites, two Claude and two Gemini layouts), `reload.spec.ts`, `virtualized.spec.ts` (unmounted turns), `claude-virtualized.spec.ts` (claude.ai placeholders: every question listed, jump to unrendered ones), `popup.spec.ts` (refresh prompt on a supported tab with no ChatFlow running) and `ask-in-place.spec.ts` (select → toolbar → quote drafted, never sent; place held while the page auto-scrolls during streaming; Read and Alt+Shift+Backspace; nested follow-up; Alt+Shift+A; focus/typing holds and lets go), `ask-in-place-gemini.spec.ts` (Gemini-like chat box that trims pastes: the question goes on its own line; a new turn that gets its id late still nests as a follow-up). `ASK_SHOTS=<dir>` saves a screenshot per step |
| Desktop e2e | Playwright + Electron + Chromium extension | `pnpm test:desktop-e2e` (or `npx playwright test -c tests/desktop-e2e` after `pnpm build`) | **12** in `desktop.spec.ts` |
| Packaged smoke | Playwright runner + spawned binary | `npx playwright test -c tests/desktop-e2e packaged.spec.ts` | **2** in `packaged.spec.ts` (skipped if there is no packaged build for the OS/arch) |
| Static | tsc, eslint | `pnpm typecheck`, `pnpm lint` | clean |
| Everything | | `pnpm test:all` | |
| Manual | Real Chrome, real accounts, both OSes | checklists below | not yet done |

`desktop.spec.ts` runs the real Electron app and a real Chromium with the real extension, paired through the UI over the real WebSocket: onboarding, pairing, tab detection, Reading Lock from the panel, navigator jump, bookmarks fetched on demand, jump to latest, never-submits, global shortcut registration, renderer has no Node access, web origins rejected, link survives the idle timeout (about 1.3 min), unpair. `packaged.spec.ts` smoke-tests the packaged app from `apps/desktop/release`. Because the Electron fuses disable `--inspect` and RunAsNode, Playwright's Electron attach does not work on it: the test spawns the binary and speaks the protocol to its loopback socket with the pinned extension origin.

Notes:
- Desktop e2e needs `pnpm build` first (the script does it) and free ports 47615-47617. If they are busy, stop the other ChatFlow instance; do not change the ports.
- Env vars the desktop app reads (`apps/desktop/src/main/env.ts`, `main.ts`): `CHATFLOW_USER_DATA_DIR` (data folder), `CHATFLOW_PORTS` (comma list; `0` = any free port), `CHATFLOW_RENDERER_URL` (loopback dev server), `CHATFLOW_EXTRA_EXTENSION_IDS` (extra allowed extension ids), `CHATFLOW_E2E_CONFIRM=1` (skips the native delete confirmation), `CHATFLOW_DISABLE_UPDATES=1`. Packaged builds ignore `CHATFLOW_RENDERER_URL` and `CHATFLOW_EXTRA_EXTENSION_IDS`, and `CHATFLOW_E2E_CONFIRM` is dev-only.
- All sites are tested only against synthetic fixtures served at the real hostnames via request interception. No test touches a real provider.
- The Playwright suites have only been run on macOS.

Rules:

- jsdom has no layout engine. Never assert on pixel offsets in Vitest. Stub `getBoundingClientRect` and `scrollTop` and test the logic only.
- Fixtures are synthetic. Do not commit copies of real conversations, cookies, or account data.
- Vitest runs tests under `packages/**` and `apps/**` (`vitest.config.ts`); the fixture HTML lives in `tests/adapter-fixtures/<platform>/`.

## Adapter fixture tests

Each adapter ships with a fixture set in `tests/adapter-fixtures/<platform>/`:

- Current fixtures: `normal-conversation`, `no-conversation`, `changed-layout` for every platform, plus `no-message-ids` (ChatGPT), `streaming` (Claude), `no-container-ids` (Gemini), `empty-notebook` (NotebookLM). Streaming without duplicates, regenerated and virtualized-list fixtures are still to add.
- A fixture test checks detection, ordinals, duplicate suppression during rerenders, and that the adapter reports low confidence when selectors are missing.

Fixtures are updated when a provider changes its DOM. The update is a deliberate PR with the reason in the description.

## Real-layout coverage and gaps

Covered by `tests/scroll-e2e`: anchor held during streaming, user scroll wins then re-anchors, Follow Latest and pause, composer bottom inset, comfortable jump below a sticky header. Still to add or check manually:

- Window resize and browser zoom (100%, 150%) keep the anchor.
- Real nested scrollers (code blocks, tables) on live sites.
- Navigator jump highlight on live sites.

Playwright must never sign in to any real provider.

## Manual checklist: each real site (SPEC 15.1)

Run on Chrome, Windows and macOS, once per site (ChatGPT, Claude, Gemini, NotebookLM) with a real account. None of these have been run yet. Do not record account data or conversation text in test notes; note message positions instead.

| Scenario | How to test | Expected | Status |
|---|---|---|---|
| Short answer | Ask a one-paragraph question, open the navigator | Question and answer detected once each | [ ] |
| Very long answer | Ask for a 2,000-word explanation, enable Reading Lock midway | Reading block stays near the same offset | [ ] |
| Streaming response | Enable Reading Lock, then send a prompt and watch it stream | Position held; no duplicate navigator entries | [ ] |
| New user message | Send a follow-up while locked | Lock holds; new message appears at the end | [ ] |
| Regenerated response | Click regenerate on an answer | Old and new answers not both listed as one message | [ ] |
| Edited response (if offered) | Edit a prior question, if the UI supports it | Edited message keeps its ordinal | [ ] |
| Expanded/collapsed content | Expand a code block or collapse a long section | Anchor still resolves | [ ] |
| Image or media loading | Use a prompt that returns an image | Layout shift after load is absorbed | [ ] |
| Window resize | Resize the window while locked | Anchor holds within tolerance | [ ] |
| Browser zoom | Zoom to 150% and back | Anchor holds; no oscillation | [ ] |
| Nested scroll containers | Scroll inside a code block or table | Page-level lock does not fight inner scroll | [ ] |
| Sticky headers | Scroll with the site header pinned | Jump offsets account for the header | [ ] |
| Manual scroll during streaming | Scroll up while the answer streams | Correction pauses; user keeps control | [ ] |
| Anchor element removed | Regenerate the answer under the lock | Lock reports "anchor lost" and offers a safe fallback | [ ] |
| Conversation navigation | Switch between two ChatGPT conversations | Each conversation keeps its own state | [ ] |
| Tab switching | Switch to another tab and back | Lock and navigator state restored | [ ] |
| Browser reload | Reload the ChatGPT tab | Adapter reattaches; status accurate | [ ] |
| Extension service-worker restart | Force-stop the worker at `chrome://serviceworker-internals` | Content script keeps working; desktop link reconnects | [ ] |

## Acceptance criteria (SPEC 15.2)

A build is acceptable for release only when every item below passes.

**Reading Lock**
- [ ] Same identifiable block stays at approximately the same viewport offset during supported layout changes.
- [ ] User can scroll manually without the engine fighting them.
- [ ] Unlocking stops automatic restoration.
- [ ] If the anchor is lost, the UI says so and offers a safe fallback.

**Navigator**
- [ ] Detected questions appear in chronological order.
- [ ] Selecting a question navigates to the correct message.
- [ ] The active item updates as the user reads.
- [ ] No duplicate entries during streaming rerenders.

**Desktop companion**
- [ ] Runs on supported Windows and macOS versions.
- [ ] Connects to the extension.
- [ ] Shows connection and adapter status accurately.
- [ ] Floating panel can be moved, hidden, and restored.
- [ ] Shortcuts work, or clearly report a conflict.

**Privacy**
- [ ] No provider API key is required.
- [ ] No credentials or session cookies are read.
- [ ] No conversation body is sent to an external service by default.
- [ ] Local data can be deleted.

## Quality targets (SPEC 15.3)

- Scroll correction is stable, with no visible oscillation.
- Navigation responds promptly on ordinary conversations.
- DOM observers are scoped and cleaned up on teardown.
- The extension does not continuously scan the full page.
- Desktop idle resource use is measured and recorded before release.
- No support claim without a passing adapter test suite (see `PLATFORM-COMPATIBILITY.md`).

## Commands

Run from the repository root:

```sh
pnpm test        # vitest run: unit and adapter fixture tests
pnpm typecheck   # tsc -p tsconfig.json --noEmit
pnpm lint        # eslint .
pnpm build       # extension + desktop
pnpm test:all    # all of the above plus every Playwright suite
```

Before releasing, run `pnpm test:all`. Before a PR, at least the first three. A change is not ready if any of them fails.

## Risk-driven test priorities (SPEC 18)

- Provider DOM changes: adapter fixtures and the health check must fail loudly, not silently.
- Streaming layout shifts: Playwright real-layout tests plus the manual streaming scenarios.
- Scroll engine fighting the user: manual-scroll scenario must pass before any lock feature is marked done.
- Desktop link failures: visible status, retry, and pairing reset are tested manually on both OSes.
