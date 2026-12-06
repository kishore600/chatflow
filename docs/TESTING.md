# ChatFlow Testing

Status: draft. Source of truth: `SPEC.md` (sections 15, 18). The test tooling below is partly in place: Vitest, jsdom, ESLint, and TypeScript are configured at the root; Playwright and the adapter fixtures are planned.

## Test layers

| Layer | Tool | Scope | Status |
|---|---|---|---|
| Unit | Vitest + jsdom | Pure logic: anchor model, ordinal handling, navigator state, settings, storage schema. Layout is stubbed (no real geometry in jsdom) | In place (`vitest.config.ts`) |
| Adapter fixture | Vitest + jsdom | Each platform adapter run against synthetic HTML snapshots in `tests/adapter-fixtures/<platform>/` | Planned; directory exists, empty |
| Real layout | Playwright (Chromium) | Scroll restoration, anchor stability, and resize/zoom against real layout | Planned; no config yet |
| Manual | Chrome + real ChatGPT account | Scenarios from SPEC 15.1 that need a live, changing site | Checklist below |

Rules:

- jsdom has no layout engine. Never assert on pixel offsets in Vitest. Stub `getBoundingClientRect` and `scrollTop` and test the logic only.
- Fixtures are synthetic. Do not commit copies of real conversations, cookies, or account data. Fixtures contain invented text only.
- Vitest's `include` currently covers `packages/**`, `apps/**`, and `tests/unit/**`. Adapter fixture tests must either live under `tests/unit/` or the include glob must be extended to `tests/adapter-fixtures/**`. Decide once and document it.

## Adapter fixture tests

Each adapter ships with a fixture set in `tests/adapter-fixtures/<platform>/`:

- `short-answer.html`, `long-answer.html`, `streaming.html`, `regenerated.html`, `virtualized-list.html`, and similar snapshots.
- Each fixture has a sibling expectations file (for example, expected user-question count, ordinals, and labels).
- A fixture test checks detection, ordinals, duplicate suppression during rerenders, and that the adapter reports low confidence when selectors are missing.

Fixtures are updated when a provider changes its DOM. The update is a deliberate PR with the reason in the description.

## Planned Playwright real-layout tests

When added, Playwright tests should cover:

- Reading Lock keeps the same block at roughly the same viewport offset while a streamed answer grows.
- Manual scroll during streaming pauses correction without fighting the user.
- Window resize and browser zoom (100%, 150%) keep the anchor.
- Nested scroll containers and sticky headers.
- Navigator jump lands on the right message and highlights it.

Playwright runs against local fixture pages served from `localhost`. They must not sign in to any real provider.

## Manual checklist: real ChatGPT (SPEC 15.1)

Run on Chrome, Windows and macOS, with a real ChatGPT account. Do not record account data or conversation text in test notes; note message positions instead.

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
pnpm build       # builds all apps/* packages
```

Before opening a PR, run all four. A change is not ready if any of them fails.

## Risk-driven test priorities (SPEC 18)

- Provider DOM changes: adapter fixtures and the health check must fail loudly, not silently.
- Streaming layout shifts: Playwright real-layout tests plus the manual streaming scenarios.
- Scroll engine fighting the user: manual-scroll scenario must pass before any lock feature is marked done.
- Desktop link failures: visible status, retry, and pairing reset are tested manually on both OSes.
