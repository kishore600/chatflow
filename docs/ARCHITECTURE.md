# ChatFlow Architecture

Source: [SPEC.md](../SPEC.md) §5, §8, §10, §11, §12. Contracts live in code: `packages/shared-types`, `packages/adapter-contracts`, `packages/core/src/types.ts`. See also [PRD.md](PRD.md), [IMPLEMENTATION.md](IMPLEMENTATION.md), [PRIVACY.md](PRIVACY.md), [TESTING.md](TESTING.md).

## 1. Components and responsibilities

| Component | Responsibility | Status |
|---|---|---|
| Content script | Runs in the AI page. Owns all page-level scroll operations and the in-page navigator. Picks the adapter by URL via `adapters/registry.ts` | Built |
| Platform adapters | The only code that knows a provider's DOM: ChatGPT (0.2.0), Claude, Gemini, NotebookLM (0.1.0). Selectors unverified on live sites | Built, fixture-tested |
| Core scroll engine | Provider-agnostic anchor capture/resolve, correction, Reading Lock / Follow Latest / Manual | Built |
| In-page navigator | Shadow DOM UI listing questions, search, jump | Built |
| Service worker | Tab tracking (`tab-tracker.ts`), keyboard commands (`commands.ts`), desktop link (`desktop-link.ts`) with reconnect and a one-minute alarm. Holds no critical state; the link config lives in storage | Built |
| Popup / options / onboarding | Mode, status, pairing, bookmarks, history, export/delete | Built |
| Extension storage (`src/storage`) | Settings, bookmarks, history, pending jump in `chrome.storage.local`; desktop link metadata (`{deviceId, desktopName, pairedAt}`) in `chrome.storage.local` and the device key as a non-extractable CryptoKey in IndexedDB (db `chatflow-link`) | Built |
| Desktop companion (Electron 45) | Main process: loopback WebSocket service, SQLite (`node:sqlite`), tray/menu bar, global shortcuts, windows, updater, error log. Preload bridge (`src/shared/bridge.ts`). React renderer: main window, onboarding, floating panel | Built |
| `shared-types`, `adapter-contracts`, `core`, `messaging` | Types and defaults; `PlatformAdapter`; scroll engine; protocol v1 and pairing helpers | Built |

Key rule: the content script owns immediate page actions. Nothing time-sensitive depends on the service worker or the desktop connection (SPEC §8.3).

## 2. Diagram

```mermaid
flowchart TB
  subgraph Page["AI website tab (ChatGPT, Claude, Gemini, NotebookLM)"]
    DOM[Provider DOM]
  end

  subgraph Ext["Chrome extension (MV3)"]
    CS[Content script]
    AD[Platform adapter]
    ENG[Core scroll engine]
    NAV[In-page navigator<br/>Shadow DOM]
    SW[Service worker<br/>tab tracker, commands, desktop link]
    POP[Popup / options / onboarding]
    ST[(chrome.storage.local)]
  end

  subgraph Desk["Desktop companion (Electron)"]
    SVC[Local service<br/>WebSocket on 127.0.0.1:47615-47617]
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
  POP <--> ST
  SW <--> ST
  SW <-->|"WebSocket, protocol v1"| SVC
  SVC <-->|IPC via preload bridge| FP
  SVC <-->|IPC via preload bridge| MW
  SVC <--> DB
```

The extension works alone; the desktop link is optional. The desktop never reads the page: it sends commands and receives status through the extension.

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

One authoritative store per entity. The desktop keeps no copy of extension data on disk.

| Entity | Authoritative | Notes |
|---|---|---|
| Adapter status / active tab | Extension (live, in the content script and service worker) | Desktop shows the latest STATUS event |
| Conversation history | Extension (`chrome.storage.local`, last 500) | Metadata only; not sent to desktop |
| Reading anchor | Extension content script (live) | Only its message key is reported to desktop |
| Bookmarks | Extension | Desktop stores nothing. BOOKMARKS_CHANGED carries a count only; the desktop Bookmarks view fetches the list (LIST_BOOKMARKS) when opened and holds it in memory. Desktop edits go through commands (create, update, delete) |
| Extension settings | Extension | |
| Desktop settings, shortcuts, window bounds, paired devices | Desktop SQLite | Per-device HMAC keys, encrypted with the OS keychain (Electron safeStorage); plain fallback if unavailable, flagged as `keyProtection` in diagnostics |
| Device key | Both sides derive it at pairing; extension keeps a non-extractable CryptoKey in IndexedDB | Desktop holds the same key encrypted (safeStorage). Never sent over the socket. Pairings from before the HMAC redesign must be re-paired |

## 6. Messaging protocol (built, `packages/messaging`)

Protocol v1, WebSocket on `127.0.0.1`; the desktop is the server and the extension's service worker the client. Frames are JSON, at most 64 KB, strictly validated with zod.

- Authentication is mutual HMAC-SHA256 challenge-response; no secret crosses the socket (see the header of `protocol.ts`, helpers in `pairing.ts`). The desktop proves it first, so a fake local server learns nothing.
  - Pairing: PAIR_INIT{clientNonce}, PAIR_CHALLENGE{serverNonce, serverProof}, the extension verifies the proof, PAIR_CONFIRM{clientProof}, then PAIR_ACCEPTED{deviceId} or PAIR_REJECTED. The code is 12 characters (XXXX-XXXX-XXXX, about 60 bits), valid 5 minutes, 5 attempts. Both sides derive a 32-byte device key from the code and the nonces. With no pairing window open the desktop sends a decoy proof (and spends similar work), and PAIR_CONFIRM is rejected as "rejected".
  - Reconnect: HELLO{deviceId, clientNonce}, AUTH_CHALLENGE{serverNonce, serverProof}, AUTH{clientProof}, then WELCOME (12 h session) or AUTH_FAILED. Each side proves the key; an unknown device gets a decoy challenge. After a failure the server closes, so each retry is a new connection.
  - PING/PONG every 20 s; idle close at 75 s; 40 messages/s. Sockets still in the handshake are capped at 8 (a new one evicts the oldest); authenticated sockets at 4 (a new one replaces the oldest).
  - The HTTP upgrade checks the Host header and that the Origin is `chrome-extension://<allowed id>`. The extension id is pinned through a manifest `key` (`ommmehbihjnmmpinlplaelmjcnlhpiod`); the allowed list is `ALLOWED_EXTENSION_IDS` in `packages/messaging/src/identity.ts`.
- Desktop commands (request/RESULT with timeout 5 s): GET_STATUS, SET_READING_MODE, TOGGLE_READING_LOCK, JUMP_TO_LATEST, TOGGLE_NAVIGATOR, PREVIOUS_QUESTION, NEXT_QUESTION, JUMP_TO_MESSAGE, GET_CONVERSATION_INDEX, BOOKMARK_CURRENT, LIST_BOOKMARKS, JUMP_TO_BOOKMARK, UPDATE_BOOKMARK, DELETE_BOOKMARK, FOCUS_COMPOSER (focus only; never types or submits).
- Extension events: STATUS (conversation title only if the user enables `shareTitlesWithDesktop`, default off), CONVERSATION_UPDATED (counts only), READING_ANCHOR_UPDATED, BOOKMARKS_CHANGED (count only).
- Data crossing the socket is listed in [PRIVACY.md](PRIVACY.md).
- Service worker suspension: reconnect with backoff, plus a one-minute `chrome.alarms` tick; heartbeats keep the worker alive while connected. The content script keeps working offline.
- Native Messaging was not built.

## 7. Security model (SPEC §12, §8.3)

- No API keys, no cookie/token access, no login/CAPTCHA bypass, no auto-submit, no screenshots or keylogging.
- Minimal Chrome permissions: `storage`, `alarms`, and content-script matches for the five supported hosts (no `host_permissions`); explained in onboarding.
- Local-first storage; no backend.
- Loopback service (implemented): binds `127.0.0.1` only; Host and Origin checked at upgrade (only the pinned extension id); mutual HMAC-SHA256 auth with a one-time 12-character pairing code (5 min, 5 attempts) and per-device keys (OS-keychain encrypted on the desktop, non-extractable CryptoKey in the extension); 12 h sessions; socket caps (8 pending, 4 authenticated); schema-validated messages with no file paths, shell commands or code; rate limit; idle close; revoke by unpairing.
- Electron: context isolation on, Node integration off in renderers (checked by the desktop e2e), IPC validated in `src/main/electron/ipc.ts`, provider pages never embedded.
- Packaged-build hardening: "Delete all data" needs a native confirmation; `openExternal` is allowlisted to the four AI sites over https; packaged builds ignore `CHATFLOW_RENDERER_URL` and `CHATFLOW_EXTRA_EXTENSION_IDS` (`CHATFLOW_E2E_CONFIRM` is dev-only); Electron fuses in `electron-builder.yml`: RunAsNode off, NODE_OPTIONS off, `--inspect` off, asar integrity on, load only from asar (cookie encryption on).
- Residual risk: this is not a PAKE. A malicious local process could send PAIR_INIT while a pairing window is open and collect server proofs for offline guessing of the code. That is bounded by 5 attempts per code, about 60 bits and the 5-minute window. A process that is not racing an open window learns nothing.
- Diagnostics and crash logs exclude conversation bodies by default.
- In-page UI lives in a Shadow DOM root so the host page cannot style or easily read it. It still must treat page DOM as untrusted input.

See [PRIVACY.md](PRIVACY.md) for the user-facing policy.
