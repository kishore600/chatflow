# Changelog

## Extension 0.2.0 (unreleased, 2026-12-06): Ask in place

Ask about any passage without losing your place. Design and research: the Ask in place proposal (https://claude.ai/artifact/EvkumA3psdUNaZBfn4YkKA, private to its owner).

- **Point:** select text in an answer and a toolbar appears under it: Ask about this, Simpler, Example, ☆ (bookmark the passage). Alt+Shift+A asks about the paragraph at your reading position; so does the context strip's button.
- **Ask:** ChatFlow quotes the passage (`> …`, up to 300 characters) in the site's own chat box and focuses it. It never presses Send. If the box can't be filled, the quote is copied to the clipboard and you're told.
- **Hold:** asking turns on Reading Lock at your place, so the page's jump to the bottom on Send and the streaming answer don't move you. A pill shows "Holding your place", then "Answering your follow-up", then "Follow-up answered" with **Read ↓**. Focusing or typing in the chat box while scrolled up holds too (the site's own quote button, or typing directly); leaving it empty lets go. × stops holding.
- **Return:** Read goes to the follow-up; **Back to your place** (chip or Alt+Shift+Backspace) returns to the exact paragraph, flashes it, and restores the mode you were in (Follow resumes paused, without jumping to the bottom). Pins stack, so a follow-up of a follow-up unwinds one level at a time.
- **Links:** follow-ups are nested in the question list ("↳ 5 · from Q2 · ¶4"); the paragraph shows a count badge and the follow-up shows "↖ from Q2 · ¶4", both clickable. Links are saved locally (keys and short hashes only, no text; 100 per conversation, 200 conversations) and included in export and delete-all.
- **Context strip:** while the question is scrolled off the top, a slim bar shows "Reading answer to Q3 'label' · paragraph 2 of 6".
- **Labels:** a question that starts with a `> quote` is labelled by your own words first, then the quote.
- **Options:** new "Ask in place" section with three switches (toolbar, hold my place, context strip); the shortcut list shows Alt+Shift+A and Alt+Shift+Backspace.
- **Core:** `ScrollEngine.restoreAnchor(anchor, mode?)`.
- **Tests:** unit tests for drafts, follow-up tracking, storage, labels and `restoreAnchor`; `tests/extension-e2e/ask-in-place.spec.ts` on a page that auto-scrolls on send.
- **Claude (adapter 0.2.0):** works with claude.ai's current page, checked live on 2026-12-06 (signed in). It now finds the conversation when the page has more than one `<main>`, lists every question of a virtualized transcript (questions the page hasn't rendered show "(not loaded yet)" until seen once), jumps to an unrendered question by scrolling its placeholder into view, measures the header laid over the conversation, skips the thinking status and message actions when reading, and notices when streaming ends by an attribute change. New fixture `claude/transcript-conversation.html` and e2e `claude-virtualized.spec.ts`.
- **Gemini (adapter 0.2.0):** works with gemini.google.com's current page, checked live on 2026-12-06 (signed in). It used to pick the side nav's conversation list (also an `<infinite-scroller>`, first in the page) and report "Conversation layout not recognised". It now takes the chat history that holds messages, uses the chat's own scroller before the chat overflows, treats the dictation (mic) button as idle, and falls back to the tab title for the conversation title. New fixture `gemini/chat-window-2026-12.html`.
- **Ask in place on Gemini:** two fixes, found on the live site (2026-12-06).
  - Gemini's chat box trims the end of pasted text, so the blank line after the quote was dropped and your words ran onto the quote line ("> …managwhat is this"). The draft now ends with a non-breaking space that survives the trim and is deleted right after, leaving the caret on its own line. Checked live in signed-out Gemini (nothing sent).
  - A turn you just sent has no id until Gemini starts replying, then gets one, so its key changes. The follow-up was linked to the first key and stopped nesting ("↳ from Qn" missing, Read ↓ lost). Links made in the last 5 minutes now move to the new key when the follow-up's place (right after the question before it) holds a new question. The Gemini adapter also re-reads on `id` changes, no longer shows "limited support" for that moment, and keeps line breaks in question labels (Gemini renders one `<p>` per line).
  - Follow-ups asked before this fix stay unlinked. New e2e `ask-in-place-gemini.spec.ts` (fails without the re-key).
- **Popup:** on a supported site where ChatFlow isn't running yet (the tab was open when ChatFlow was installed, updated or reloaded), the popup says "Refresh to start ChatFlow" and offers a **Refresh this page** button, instead of "Not on a supported site".
- **Checked live:** on signed-out chatgpt.com (2026-12-06) the chat box is a `<textarea>`; the draft lands and ChatGPT shows its Send button; nothing was sent. On signed-out Gemini (2026-12-06) the Quill chat box keeps a trailing non-breaking space through its paste trim, and deleting it leaves the caret on the empty line after the quote; nothing was sent. The signed-in rich editors (ProseMirror on ChatGPT and Claude) and Gemini's re-keying of a new turn are tested only on stand-in pages.

## 0.1.0 (unreleased, 2026-12-06)

First end-to-end build. Unsigned installers; no selector verified on live sites.

### Phase 0/1: ChatGPT extension and scroll engine
- Monorepo (pnpm workspaces) with `shared-types`, `adapter-contracts`, `core`.
- Scroll engine: Reading Lock (anchor capture/restore with threshold correction, user-scroll priority, feedback-loop guard), Follow Latest, Manual; navigation to a message at a comfortable reading position.
- ChatGPT adapter (all selectors in one file), in-page Shadow-DOM navigator, popup, SPA navigation handling, shortcuts Alt+Shift+L/N/J and Alt+Shift+Up/Down.

### Phase 2: Desktop companion
- Electron 45 app: main window, floating always-on-top panel, tray/menu bar, global shortcuts, launch at login, light/dark theme.
- Local WebSocket service on `127.0.0.1` ports 47615-47617, protocol v1, schema-validated frames, origin check, rate limit, idle and session timeouts.
- Pairing with a 12-character one-time code (XXXX-XXXX-XXXX, 5 minutes, 5 attempts); mutual HMAC-SHA256 authentication (see Security below); unpair/revoke.
- Active-tab status, remote mode control, jump to latest, previous/next question, navigator from the desktop.
- SQLite storage (`node:sqlite`); extension service worker link with reconnect and tab tracking.

### Phase 3: More platforms
- Adapters for Claude (0.1.0), Gemini (0.1.0), NotebookLM (0.1.0); ChatGPT adapter now 0.2.0. Registry selects by URL. Fixture tests for all four.
- Manifest host matches for the five site origins; Playwright run for each platform fixture.

### Phase 4: Productivity
- Bookmarks (question, answer or anchor; title, note), reopen at the saved position, Alt+Shift+B. The desktop lists them on demand and does not store them.
- Reading history (last 500 conversations, metadata only).
- Export to JSON and delete-all in extension and desktop. Onboarding pages in both.

### Phase 5: Release hardening
- electron-builder config: macOS dmg + zip (arm64, x64), Windows NSIS (x64, arm64), extension zip script.
- Windows uninstaller removes app data and the login item.
- Crash dumps (local only), rotating error log, diagnostics copy without conversation text.
- electron-updater wired in; reports "not configured" without a publish feed.
- Panel/main window bounds persisted per monitor layout and re-clamped on display changes.
- Hardened Electron renderers (no Node, context isolation, validated IPC).
- Docs: install, troubleshooting, release, testing.

### Security
- **Mutual HMAC-SHA256 challenge-response replaces bearer device tokens.** No secret crosses the socket. The desktop proves the pairing code first, so a fake local server learns nothing. Reconnects run HELLO, AUTH_CHALLENGE, AUTH, WELCOME with each side proving the device key.
- Pairing code is 12 characters (about 60 bits), valid 5 minutes, 5 attempts. With no pairing window open the desktop answers with a decoy challenge and a single "rejected" reason.
- Device keys: desktop encrypts them with the OS keychain (Electron safeStorage), falling back to plain storage and flagging `keyProtection` in diagnostics; extension keeps a non-extractable CryptoKey in IndexedDB (`chatflow-link`). `chrome.storage.local` holds only deviceId, desktopName and pairedAt. **Existing pairings must be re-paired.**
- Extension id pinned by a manifest `key` (`ommmehbihjnmmpinlplaelmjcnlhpiod`); the desktop accepts only that origin.
- Socket caps: 8 pending (unauthenticated) sockets, evicting the oldest; 4 authenticated sockets, replacing the oldest.
- Desktop no longer stores or mirrors bookmarks. BOOKMARKS_CHANGED carries a count; the Bookmarks view fetches the list (LIST_BOOKMARKS) when opened and keeps it in memory. Desktop export no longer contains bookmarks.
- Conversation titles reach the desktop only if the user enables "Show conversation titles in the desktop app" (`shareTitlesWithDesktop`, default off).
- Packaged builds: "Delete all data" needs a native confirmation; `openExternal` allowlisted to the four AI sites over https; `CHATFLOW_RENDERER_URL` and `CHATFLOW_EXTRA_EXTENSION_IDS` ignored (`CHATFLOW_E2E_CONFIRM` is dev-only); Electron fuses (no RunAsNode, no NODE_OPTIONS, no --inspect, asar integrity, only load from asar).
- The packaged smoke test spawns the binary and talks to its socket instead of attaching with Playwright.
- Known limitation: not a PAKE. See PRIVACY.md for the residual risk.

### Not included
- Native desktop AI apps (Phase 6), non-Chrome browsers, signed/notarized builds, auto-update feed, live-site verification, Windows run-testing.
