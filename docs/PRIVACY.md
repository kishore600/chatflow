# ChatFlow Privacy

Status: reflects the 0.2.0 build (2026-12-06, adds Ask in place); final public policy wording still to do. Source of truth: `SPEC.md` (sections 2, 8.3, 11, 12, 17). This document distills those sections; it does not replace them.

## Privacy statement (plain language, draft)

ChatFlow helps you move around long AI chat conversations in your browser. It does this by remembering where things are on the page, not what was said.

- **Your conversations stay on your computer.** ChatFlow does not send your chat text to us or to any other service.
- **You do not give ChatFlow any AI account details.** ChatFlow never asks for your password, API key, or session cookies, and it never reads them.
- **ChatFlow only runs on the AI websites it supports:** `chatgpt.com`, `chat.openai.com`, `claude.ai`, `gemini.google.com` and `notebooklm.google.com`. It does nothing on other sites. Extension permissions are just `storage` and `alarms`.
- **ChatFlow never sends a message for you.** Ask in place only puts a quote of the passage you chose into the site's chat box, at your request; you finish it and press Send yourself.
- **ChatFlow stores a small amount of navigation data locally.** This includes bookmarks you create, your settings, and simple identifiers that let it find questions and answers again. You can export or delete all of it at any time.
- **ChatFlow does not record your screen, your keystrokes, or your activity in the background.**
- **You do not need to pay for or set up any AI API key** for ChatFlow's core features to work.
- **If we add optional features that need to send data later, they will be off by default and will tell you exactly what is sent.**

## What is stored locally

Metadata only, enough for navigation and bookmarks:

| Item | Example | Notes |
|---|---|---|
| Message keys and ordinals | key `m_1842`, position 7 | Adapter-generated or provider message IDs, when the page exposes them |
| Conversation keys | platform + local key | Optional title only if the page provides one |
| Navigation labels | "How do I invert a map?" (first words) | Short, held in memory for the navigator. Not persisted, except as a bookmark excerpt you create |
| Reading anchors | message key, block index, viewport offset, short text hash | The hash is truncated and used only to find a nearby block. The raw text is not kept |
| Bookmarks | ID, platform, conversation key and path, message key, title, a short excerpt (about 120 characters), your note, anchor offsets | You create these explicitly. Stored by the extension only. The desktop fetches the list when you open its Bookmarks view and keeps it in memory, not on disk |
| Follow-up links (Ask in place) | follow-up question key, source question key, answer key, block index, short text hash, created time | No text. Up to 100 links per conversation, 200 conversations (least recently updated dropped). Covered by export and delete all |
| Reading history | platform, conversation key and path, title if the page has one, message and question counts, adapter status, first/last seen | Metadata only; last 500 conversations |
| Settings | reading mode, panel position, shortcuts, theme, privacy preferences | |
| Pairing data | Extension: non-extractable device key in IndexedDB; `chrome.storage.local` holds only deviceId, desktopName, pairedAt. Desktop: device list with the device key encrypted by the OS keychain (plain fallback, flagged `keyProtection`), extension id, timestamps | Used only for the desktop link. The key never crosses the socket. The 12-character pairing code is one-time, valid 5 minutes, and not stored |
| Desktop data | SQLite file `chatflow.db`, window positions, `logs/main.log`, `crashes/` | In the app data folder (macOS `~/Library/Application Support/ChatFlow`, Windows `%APPDATA%\ChatFlow`). Crash dumps are never uploaded |

Full conversation bodies are not stored by default. If local text search is ever added, it will be opt-in and the stored content will be described before it is enabled.

## What is never collected

- Credentials, passwords, authentication tokens, or session cookies.
- Full conversation bodies, by default.
- Screenshots or screen recordings, in the background or otherwise.
- Keystrokes, or any hidden keylogging.
- Page content from anything other than the supported AI site.
- Browsing history outside supported sites.
- Usage analytics. None are collected.

## Engineering rules

1. **No network transmission of conversation content off the machine.** Nothing in the extension or the desktop companion may send message text, labels, or anchors anywhere except over the loopback link below.
2. **No provider API keys.** Core features must work with no AI API key present. Do not add code paths that call provider APIs.
3. **No credential access.** Never read cookies, `localStorage` auth values, or provider tokens. Do not export them.
4. **Minimal Chrome host permissions.** The manifest has no `host_permissions`; the content script matches only the five supported hosts above. Adding a platform means adding its match, with a documented reason and a checklist entry (see `PLATFORM-COMPATIBILITY.md`).
5. **Hash, do not store, text.** Text fingerprints are short, truncated hashes used only for local lookup. Never persist raw message text for anchors. Treat a short hash as low-sensitivity, not as proof of anonymity, and keep it local.
6. **No automatic submission.** ChatFlow must never press send or submit a prompt. Ask in place may place a quoted draft in the composer when the user asks (toolbar, Alt+Shift+A); it never presses Enter, clicks Send or submits a form. If the draft can't be placed, the quote goes to the clipboard and the user is told. The selected text is held in memory only until it is used.
7. **Local deletion and export.** Every local record must be covered by "delete all" and "export" features.
8. **Diagnostics exclude conversation text.** Logs, crash reports, and support bundles must not contain message bodies, labels, anchors' hashes, or page HTML. Log message keys only, and only when needed for debugging.
9. **Authoritative store per record.** Each record type has one owner (extension storage or desktop SQLite). Do not keep silent copies of conversation metadata in both places.
10. **Scoped observers.** Content scripts observe only the conversation container they need, never the full page, so they do not read unrelated content.

## Desktop companion link (built)

The extension's service worker connects to the desktop app over a WebSocket on `127.0.0.1`, ports 47615-47617 (first free). Nothing leaves the machine.

**What crosses the socket (protocol v1, schema-validated, 64 KB max per frame):**

| Direction | Data |
|---|---|
| Extension to desktop, always (while paired) | Active-tab **status**: platform, adapter status and version, attached, reading mode, follow-paused, question count, conversation key, **conversation title** (only if you enable "Show conversation titles in the desktop app" in the extension options; off by default), navigator visible, adapter issue strings. Question-count updates. The current reading-anchor message key |
| Extension to desktop, bookmarks | BOOKMARKS_CHANGED carries a **count** only. The full list (keys, conversation path and title, your title/note, the **short excerpt**) is sent only when you open the desktop Bookmarks view (LIST_BOOKMARKS); the desktop keeps it in memory and does not write it to disk |
| Extension to desktop, only when the desktop navigator asks | Conversation index: question **labels** (truncated first words, up to 160 characters each), keys, ordinals, title |
| Desktop to extension | Commands (set mode, jump, next/previous, bookmark, focus composer, ...). No file paths, shell commands or code |

Never sent: full message bodies, answers, cookies, credentials, page HTML.

**Controls in place:**

- Binds `127.0.0.1` only; plain HTTP is refused; the WebSocket Origin must be `chrome-extension://<id>`, so web pages cannot connect.
- Explicit pairing with a 12-character one-time code (about 60 bits, 5 minutes, invalidated after 5 attempts, rate-limited, new connection per retry).
- Mutual HMAC-SHA256 challenge-response. No secret crosses the socket, and the desktop proves the code first, so a fake local server learns nothing. With no pairing window open the desktop answers with a decoy challenge and a single "rejected" reason.
- Both sides derive a 32-byte device key. The desktop stores it encrypted with the OS keychain (Electron safeStorage); if that is unavailable it falls back to plain storage and diagnostics report `keyProtection`. The extension keeps it as a non-extractable CryptoKey in IndexedDB (`chatflow-link`); `chrome.storage.local` holds only deviceId, desktopName and pairedAt.
- Only the pinned extension id (`ommmehbihjnmmpinlplaelmjcnlhpiod`) is accepted. Sessions expire after 12 hours; sockets idle out after 75 s without heartbeat; max 4 authenticated and 8 pending sockets (the oldest is evicted or replaced).
- Unpair in the desktop revokes the key and the extension deletes its copy; "Delete all data" (native confirmation required) unpairs everything. Desktop data export contains no bookmarks.
- Pairings made before this design must be re-paired.
- Diagnostics and logs hold our own error text, not conversation text.

The desktop navigator and Bookmarks view hold titles, labels and excerpts in the desktop's memory only, while open. The desktop no longer stores bookmarks. The comment in `packages/shared-types` saying a bookmark label "never leaves the device" is inaccurate: it never leaves the machine, but it can be sent to the paired desktop app when you open the Bookmarks view.

**Residual risk (not a PAKE).** A malicious local process could connect and run PAIR_INIT while a pairing window is open and collect server proofs, then guess the code offline. That is bounded by 5 attempts per code, about 60 bits of code and the 5-minute window. Outside an open pairing window the desktop answers with decoys and reveals nothing. Any process running as you can also read your files and Chrome profile; ChatFlow does not defend against that.

Native Messaging was not built; if it is ever added, document host registration, framing and uninstall cleanup first.

## Future opt-in rules (sync and analytics)

These are not built. Any future feature must follow these rules before it ships:

- **Off by default.** The user turns it on explicitly, with a plain-language explanation of what leaves the machine.
- **No conversation contents in analytics.** Events carry feature usage counts only, never text, titles, or message keys.
- **Cloud sync is encrypted in transit and at rest**, and is user-controlled, with a working delete path.
- **Disclosure first.** Update this document, the in-app onboarding text, and the public privacy policy before release.
- **Revocable.** Turning the feature off stops transmission and offers deletion of what was sent.

## Open items

- Final privacy policy wording for the public release (SPEC section 17).
- Confirm the exact retention period for navigation labels in memory.
- If the OS keychain is unavailable the desktop stores device keys unencrypted (flagged as `keyProtection` in diagnostics).
