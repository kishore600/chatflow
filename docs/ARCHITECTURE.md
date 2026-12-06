# ChatFlow Architecture

Source: [SPEC.md](../SPEC.md) §5, §8, §10, §11, §12. Contracts live in code: `packages/shared-types`, `packages/adapter-contracts`, `packages/core/src/types.ts`. See also [PRD.md](PRD.md), [IMPLEMENTATION.md](IMPLEMENTATION.md), [PRIVACY.md](PRIVACY.md), [TESTING.md](TESTING.md).

## 1. Components and responsibilities

| Component | Responsibility | Status |
|---|---|---|
| Content script | Runs in the AI page. Owns all page-level scroll operations and the in-page navigator. Picks the adapter by URL | Phase 1 |
| Platform adapter | The only code that knows a provider's DOM: messages, roles, scroll container, reading blocks, composer, streaming state, health | Phase 1 (ChatGPT) |
| Core scroll engine | Provider-agnostic anchor capture/resolve, correction, mode handling | Phase 1 |
| In-page navigator | Shadow DOM UI listing questions, search, jump | Phase 1 |
| Service worker | Tab/adapter status routing, settings persistence, (later) relay to desktop. May be suspended at any time, so it holds no critical state | Phase 1 minimal |
| Popup / options | Mode, settings, adapter status | Phase 1 minimal |
| Desktop companion (Electron) | Floating panel, main window, tray, global shortcuts, SQLite, loopback service | Phase 2 |
| `shared-types` | Provider-agnostic types and `DEFAULT_SETTINGS` | Done |
| `adapter-contracts` | `PlatformAdapter`, `AdapterHealth` | Done |
| `core` | `ScrollEngineApi`, `ScrollEngineOptions`, `ScrollEngineEvent`; engine implementation | Types done |

Key rule: the content script owns immediate page actions. Nothing time-sensitive depends on the service worker or the desktop connection (SPEC §8.3).

## 2. Diagram

```mermaid
flowchart TB
  subgraph Page["AI website tab (ChatGPT in P0)"]
    DOM[Provider DOM]
  end

  subgraph Ext["Chrome extension (MV3)"]
    CS[Content script]
    AD[Platform adapter]
    ENG[Core scroll engine]
    NAV[In-page navigator<br/>Shadow DOM]
    SW[Service worker]
    POP[Popup / options]
    ST[(chrome.storage / IndexedDB)]
  end

  subgraph Desk["Desktop companion (Phase 2, Electron)"]
    SVC[Local service<br/>authenticated WS on 127.0.0.1]
    FP[Floating panel]
    MW[Main window]
    DB[(SQLite)]
  end

  DOM <--> AD
  CS --> AD
  CS --> ENG
  ENG -->|adapter contract only| AD
  CS --> NAV
  NAV -->|jump / mode| ENG
  CS <-->|runtime messages| SW
  POP <--> SW
  SW <--> ST
  SW <-. "WebSocket (Phase 2)" .-> SVC
  SVC <--> FP
  SVC <--> MW
  SVC <--> DB
```

Dashed line is Phase 2; the rest is the Phase 1 prototype.

## 3. Adapter contract and selector isolation

`PlatformAdapter` (`packages/adapter-contracts`) is the sole boundary between provider markup and shared code (SPEC §10). It exposes: `matches`, `detectConversation`, `getMessages`, `getScrollContainer`, `getMessageElement`, `getReadingBlocks`, `getTopInset`, `getComposer`, `getStreamingState`, `observeChanges`, `health`, plus `id` and `version`.

Why selectors are isolated:
- Providers change DOM without notice. A change should break one adapter and its fixtures, not the engine.
- Engine is testable against a fake adapter and synthetic DOM, with no live site.
- Each adapter reports `health()` (`ready`/`degraded`/`unsupported`, diagnostics-safe issues, version) so failure is visible instead of silent.
- Per-provider quirks (virtualized lists, nested scrollers, sticky headers via `getTopInset`) stay local.

Adapter rules: narrow selectors; prefer stable semantic attributes over generated class names; tolerate missing elements; never scrape unrelated content; `getMessages()` must be duplicate-free during streaming; diagnostics never contain conversation text. Message keys carry a `KeyConfidence` (`provider-id` > `derived` > `positional`).

Deviation from SPEC conceptual interface: `getMessages` is synchronous, `getReadingBlocks` replaces `getReadingBlock`, and `getTopInset`/`health` were added. SPEC §10 allows refinement.

## 4. Scroll engine design

Implements `ScrollEngineApi` (`packages/core/src/types.ts`). Source: SPEC §7.1.

**Anchor capture.** At the reading line (below the top inset), find the message and the reading block inside it via the adapter. Record `messageKey`, `blockIndex`, short `textFingerprint` (hash, never text), `viewportOffset` (px from scroll viewport top to element top), `scrollContainerKey`, `capturedAt`. Triggered by entering Lock mode or `captureAnchor()`.

**Anchor resolve.** `getMessageElement(messageKey)` then block by `blockIndex`, verified by fingerprint when present; if the fingerprint mismatches, search nearby blocks. If the message is gone, fall back to the nearest surviving message (`anchor-fallback`); if nothing resolves, emit `anchor-lost` and leave the page alone so the UI can offer re-anchor.

**Threshold correction.** On `notifyContentChanged()` (driven by adapter `observeChanges`, coalesced), measure current offset, compute `delta = current - saved`. Apply `scrollTop += delta` only if `|delta| > thresholdPx` (default 4). Emits `anchor-restored` with `correctionPx`.

**User-scroll priority.** Wheel, touch, key, and scrollbar input mark the user as scrolling (`user-scroll-started`). No corrections while active; after `userScrollIdleMs` (default 600) of quiet, `user-scroll-ended`. Under Lock, the anchor is re-captured from the new position after user scroll ends, so the user's choice becomes the new anchor.

**Feedback-loop guard.** Engine-initiated scrolls are tagged (flag plus expected scrollTop) so the resulting scroll event is not mistaken for user input and does not trigger another correction. Corrections run at most once per frame; observer callbacks only schedule work.

**Follow mode.** Sticks to the bottom of the latest message while streaming (`getStreamingState`). Any user scroll away emits `follow-paused` and drops to manual-like behavior until the user clicks Jump to latest or re-enters Follow. Lock and Follow are mutually exclusive (`setMode`).

**Observers.** Scoped to the conversation and scroll container, disposed on navigation, unsupported state, or `destroy()`. No polling, no full-page scans.

**Navigation.** `scrollToMessage(key, position)` honors `PositionPreference` and `getTopInset()`; never touches the composer submit path.

## 5. Data ownership (SPEC §11)

One authoritative store per entity; others hold caches only.

| Entity | Authoritative | Notes |
|---|---|---|
| PlatformSession | Extension (service worker, in memory/`chrome.storage.session`) | Tab-bound, ephemeral. Desktop mirrors |
| ConversationMetadata | Extension (`chrome.storage`/IndexedDB) | Key, title, count, confidence |
| MessageMetadata | Extension, rebuilt from adapter | No bodies; short label only for user questions |
| ReadingAnchor | Extension content script (live) | Persisted copy in extension storage. Never sent to desktop with text |
| Bookmark | Desktop SQLite once desktop is paired; extension storage when standalone | P2. Needs sync rule defined before building (open question) |
| UserSettings | Extension storage when standalone; desktop SQLite authoritative when paired, pushed to extension | Open question, see below |

Open: SPEC says "define which component is authoritative" but does not decide Bookmark/UserSettings when both apps run. The table is a proposal to confirm in Phase 2.

## 6. Messaging protocol (Phase 2)

Not built in Phase 1. Plan from SPEC §8.3-8.4:
- Versioned typed messages (`version: 1`) with `requestId`, response correlation, timeouts, strict schema validation, version negotiation.
- `DesktopCommand`: `GET_ACTIVE_TAB`, `SET_READING_MODE`, `JUMP_TO_MESSAGE`, `JUMP_TO_LATEST`, `TOGGLE_NAVIGATOR`, `GET_CONVERSATION_INDEX`.
- `ExtensionEvent`: `CONNECTION_STATUS`, `ACTIVE_TAB_CHANGED`, `CONVERSATION_UPDATED`, `READING_ANCHOR_UPDATED`, `ADAPTER_STATUS`.
- Status events never carry message bodies.
- Service worker suspension: reconnect with backoff, restore state from storage; content script keeps working offline.
- Transport: loopback WebSocket first. Native Messaging only as a later alternative, and not both prematurely.
- Planned package: `packages/messaging`.

## 7. Security model (SPEC §12, §8.3)

- No API keys, no cookie/token access, no login/CAPTCHA bypass, no auto-submit, no screenshots or keylogging.
- Minimal Chrome host permissions (ChatGPT hosts only in P0); permissions explained in onboarding.
- Local-first storage; no backend.
- Loopback service: bind `127.0.0.1` only; random pairing secret; explicit pairing step; short-lived session token; reject unknown clients; validate origin/identity where exposed; schema-validate every message; no file paths, shell commands or code execution payloads; rate-limit; close idle connections; rotate/revoke credentials; visible disconnect control.
- Electron: context isolation on, Node integration off in renderers, validate all IPC, keep provider pages away from privileged APIs (the desktop app does not embed provider sites).
- Diagnostics and crash logs exclude conversation bodies by default.
- In-page UI lives in a Shadow DOM root so the host page cannot style or easily read it. It still must treat page DOM as untrusted input.

See [PRIVACY.md](PRIVACY.md) for the user-facing policy.
