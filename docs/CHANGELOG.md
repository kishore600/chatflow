# Changelog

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
