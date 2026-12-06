# Release guide

Covers SPEC §17 (distribution) and Phase 5 (release hardening). Current state: extension 0.2.0 and desktop 0.1.0 builds exist, **unsigned**, with no update feed and no live-site verification.

## 1. Checklist

1. **Bump versions** (keep them equal):
   - `apps/extension/manifest/manifest.json` (`version`; the zip name comes from this)
   - `apps/extension/package.json`
   - `apps/desktop/package.json` (drives installer names and the in-app version)
   - Adapter `ADAPTER_VERSION` constants only when that adapter changed (`apps/extension/src/adapters/*/adapter.ts`).
2. Update `docs/CHANGELOG.md`, `docs/PLATFORM-COMPATIBILITY.md` and any "0.1.0" file names in `docs/INSTALL.md` and `README.md`.
3. Make sure ports 47615-47617 are free, then run `pnpm install && pnpm test:all` (typecheck, lint, unit, scroll e2e, extension e2e, desktop e2e). All green.
4. Package:
   ```bash
   pnpm package:extension   # release/ChatFlow-extension-<v>.zip
   pnpm package:mac         # apps/desktop/release: dmg + zip, arm64 and x64
   pnpm package:win         # apps/desktop/release: nsis setup, x64 and arm64
   ```
   `package:mac` should run on macOS. `package:win` can cross-build from macOS, but the result must be run on real Windows before release.
5. Run the packaged smoke test: `npx playwright test -c tests/desktop-e2e packaged.spec.ts` (skipped if no packaged build for your OS). It spawns the packaged binary and talks to its socket; Playwright cannot attach because the Electron fuses are flipped.
6. Do the manual test matrix (section 5) on the actual installers.
7. Review [PRIVACY.md](PRIVACY.md) against the manifest permissions and the data that crosses the loopback socket.
   Also confirm the packaged build's hardening: Electron fuses in `apps/desktop/electron-builder.yml` (no RunAsNode, NODE_OPTIONS, --inspect; asar integrity; only load from asar), and that packaged builds ignore `CHATFLOW_RENDERER_URL` and `CHATFLOW_EXTRA_EXTENSION_IDS`.
8. Tag the release, attach artifacts, publish release notes (the CHANGELOG entry).
9. **Extension id.** The extension id is pinned through the manifest `key` (`ommmehbihjnmmpinlplaelmjcnlhpiod`) and the desktop accepts only that origin (`ALLOWED_EXTENSION_IDS` in `packages/messaging/src/identity.ts`). A Chrome Web Store listing gets a **different** id: add it to `ALLOWED_EXTENSION_IDS` and rebuild the desktop app before release, or the store build can never pair. The private key is kept outside the repo at `~/dev/chatflow-signing/extension-key.pem`; it is needed only to build a `.crx` with the same id. Never commit it.
10. Submit the extension to the Chrome Web Store (section 4).

## 2. Code signing

Not Developer-ID signed by default. macOS builds are **ad-hoc signed** (`mac.identity: "-"`): flipping the Electron fuses edits the binary, and Apple Silicon kills a binary whose signature no longer matches, so an unsigned build with fuses won't launch. electron-builder reads standard environment variables for real signing; nothing is committed.

- `CSC_LINK` (path or base64 of the .p12/.pfx certificate) and `CSC_KEY_PASSWORD`.
- Windows: also remove `signAndEditExecutable: false` from `electron-builder.yml`, or sign with your certificate service of choice. An EV certificate avoids SmartScreen reputation delays.
- macOS needs a "Developer ID Application" certificate.

### macOS notarization (to do when certificates exist)

In `apps/desktop/electron-builder.yml`, under `mac:`:

- set `identity` to the Developer ID name (currently `null`),
- set `hardenedRuntime: true`,
- add `entitlements` and `entitlementsInherit` plists (`com.apple.security.cs.allow-jit` is typically required for Electron; add only what is needed and test),
- set `gatekeeperAssess: true` and `notarize: true` (electron-builder 26 reads Apple credentials from env).

Environment: `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`. Verify with `spctl -a -vv ChatFlow.app` and `xcrun stapler validate` on the final dmg. None of this has been done or tested.

## 3. Enabling auto-update (to do)

`publish: null` in `electron-builder.yml` means no `app-update.yml` is shipped, so the app reports "Updates are not configured". To enable:

1. Set `publish` to either a GitHub provider (`provider: github`, `owner`, `repo`) or a generic feed (`provider: generic`, `url: https://updates.example.com/chatflow/`).
2. Sign the builds (macOS auto-update requires signed apps; Windows should be signed too).
3. Upload `latest.yml` / `latest-mac.yml` and the installers/blockmaps to the feed (electron-builder `--publish` or manual).
4. Install an older packaged build and verify Help/tray > **Check for Updates** downloads, then restarts into the new version. Not tested yet.

`CHATFLOW_DISABLE_UPDATES=1` forces updates off (used in tests). Updates download only after the user agrees.

## 4. Chrome Web Store submission

The ready-to-paste kit (listing text, permission justifications, data disclosures, privacy policy page, screenshots, promo tile) is in [store/STORE-LISTING.md](store/STORE-LISTING.md).

- Upload `release/ChatFlow-extension-<v>-store.zip` (built by `pnpm package:extension:store`). The store refuses a manifest `key`, so this zip drops it; the plain zip keeps it for Load unpacked.
- Regenerate the images with `pnpm build:extension && node scripts/store-assets.mjs`.
- Single purpose: keep the reading position and provide a question navigator on supported AI chat sites.
- Permissions justification:
  - `storage`: save settings, bookmarks and reading history locally; save the desktop link metadata (the device key itself is a non-extractable key in IndexedDB).
  - `alarms`: one-minute alarm that reopens the desktop link if the MV3 service worker was suspended.
  - Host matches `chatgpt.com`, `chat.openai.com`, `claude.ai`, `gemini.google.com`, `notebooklm.google.com`: the content script runs the adapter and in-page navigator only on these sites.
- No remote code. No analytics. No data sold or shared. The only network activity is a WebSocket to `127.0.0.1` ports 47615-47617 when the user pairs a desktop app.
- Privacy practices: declare "website content" handled locally (question labels, bookmark excerpts); not transmitted off the device. Link a public privacy policy based on [PRIVACY.md](PRIVACY.md) (still to be written in final form).
- Store listing: screenshots, supported-platform matrix (state honestly which sites are verified), support/feedback channel.
- Do not claim support for a site until its live-site checks pass (see [PLATFORM-COMPATIBILITY.md](PLATFORM-COMPATIBILITY.md)).

## 5. Manual test matrix

Use installers, not dev builds. Record results without conversation text.

| Area | Checks |
|---|---|
| macOS (arm64 and x64 if available) | Open dmg, Gatekeeper path works, menu bar icon, onboarding, pair, floating panel, global shortcuts, launch at login, quit, uninstall cleanup |
| Windows 10/11 (x64; arm64 if available) | Installer + SmartScreen path, tray icon, onboarding, pair, panel, shortcuts, launch at login, uninstall removes app data and the login item |
| Multi-monitor | Panel position restored per monitor layout; unplug the monitor holding the panel and confirm it returns on-screen; mixed DPI; panel never covers the composer by default |
| Extension | Fresh Load unpacked from the zip; popup, options, onboarding; shortcuts; export and delete |
| Link | Pair, restart desktop, restart Chrome, sleep/wake, unpair; link stays up past 75 s idle |
| Ask in place, each live site | Select text → toolbar; Ask about this puts `> quote` in the chat box and never sends; place held through Send and streaming; Read ↓; Back to your place (chip and Alt+Shift+Backspace) returns to the paragraph; follow-up nested in the list; Alt+Shift+A; site's own quote button holds the place; toolbar off in options |
| Each live site (ChatGPT, Claude, Gemini, NotebookLM) | Conversation detected; questions listed once each; Reading Lock holds while a long answer streams; Follow Latest; manual scroll wins; jump to question; jump to latest; bookmark and reopen; SPA navigation between conversations; reload; adapter status accurate; never submits |
| Unsigned/updates | Warning text matches INSTALL.md; "Check for updates" behaves per configuration |

Acceptance criteria: [TESTING.md](TESTING.md) and SPEC §15.2/§19.
