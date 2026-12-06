# ChatFlow

Stay in the conversation. Never lose your place.

ChatFlow keeps your reading position in long AI conversations. A Chrome extension adds Reading Lock, Follow Latest, a question navigator and Ask in place (ask about a passage without losing your place) to ChatGPT, Claude, Gemini and NotebookLM. An optional desktop companion (Windows/macOS) adds a floating panel, tray/menu bar control, global shortcuts and a bookmarks view. No API keys, no accounts, and ChatFlow never submits messages.

## Status: extension 0.2.0, desktop 0.1.0 (pre-release)

- Built and tested: extension for four sites, desktop companion, pairing (mutual HMAC-SHA256, 12-character code, no secret sent over the socket), bookmarks, history, export/delete, packaging.
- Tests: 547 unit (24 files), 10 scroll e2e, 20 extension e2e, 12 desktop e2e, 2 packaged smoke. See [docs/TESTING.md](docs/TESTING.md).
- **Not verified against the live sites.** Selectors for ChatGPT, Claude, Gemini and NotebookLM are tested only against synthetic fixtures. Expect some breakage until the manual live-site checks in [docs/RELEASE.md](docs/RELEASE.md) are done.
- **Builds are not Developer-ID signed** (mac builds are ad-hoc signed so the hardened Electron binary runs). macOS shows a Gatekeeper warning; Windows shows SmartScreen. See [docs/INSTALL.md](docs/INSTALL.md).
- The Windows installer was built on macOS and has not been run on Windows.
- Auto-update needs a publish feed and is not configured; "Check for updates" says so.
- Native desktop AI apps (Claude Desktop, ChatGPT Desktop, terminals) are not supported. Chrome only.

Details: [docs/IMPLEMENTATION.md](docs/IMPLEMENTATION.md), [docs/PLATFORM-COMPATIBILITY.md](docs/PLATFORM-COMPATIBILITY.md).

## Quick start (users)

Full steps in [docs/INSTALL.md](docs/INSTALL.md).

1. **Desktop app (optional).** Open the installer from `apps/desktop/release/` (`ChatFlow-0.1.0-mac-arm64.dmg`, `-mac-x64.dmg`, or `ChatFlow-0.1.0-win-setup-x64.exe` / `-arm64.exe`). Approve the unsigned-app warning. (Re-pair if you paired with an earlier build; old pairings are not carried over.)
2. **Extension.** Unzip `release/ChatFlow-extension-0.2.0.zip` (or use `apps/extension/dist`), open `chrome://extensions`, enable Developer mode, **Load unpacked**.
3. **Pair.** In the desktop app click **Pair**, then enter the 12-character code in the extension popup (**Connect desktop**). The code is valid for 5 minutes.
4. Open a conversation on a supported site. Use the popup, the in-page navigator or the shortcuts below.

The extension works on its own without the desktop app.

| Shortcut | Action |
|---|---|
| Alt/Option+Shift+L | Toggle Reading Lock |
| Alt/Option+Shift+N | Show/hide navigator |
| Alt/Option+Shift+J | Jump to latest |
| Alt/Option+Shift+B | Bookmark current position |
| Alt/Option+Shift+Up / Down | Previous / next question (in page, not while typing) |
| Alt/Option+Shift+Space | Show/hide floating panel (desktop, global) |

Chrome shortcuts can be remapped at `chrome://extensions/shortcuts`; desktop shortcuts in the app's Settings.

## Development

Requires Node 22+ and pnpm.

```bash
pnpm install
pnpm build            # extension -> apps/extension/dist, desktop -> apps/desktop/dist
pnpm start:desktop    # run the Electron app from source
pnpm test:all         # typecheck, lint, unit, and all Playwright suites
```

| Script | What it does |
|---|---|
| `build`, `build:extension`, `build:desktop` | Bundle the apps |
| `start:desktop` | Launch the desktop app (`electron .`) |
| `package:extension` | Build and zip to `release/ChatFlow-extension-<v>.zip` |
| `package:mac` / `package:win` | Build and run electron-builder into `apps/desktop/release/` (unsigned unless signing env vars are set) |
| `test` | Vitest unit and adapter-fixture tests |
| `test:e2e` | Scroll engine in real Chromium |
| `test:extension` | Builds, then extension e2e (all four site fixtures) |
| `test:desktop-e2e` | Builds, then real Electron + real Chromium extension paired over the WebSocket |
| (packaged smoke) | `npx playwright test -c tests/desktop-e2e packaged.spec.ts`: spawns the packaged binary and talks to its socket |
| `test:all` | typecheck + lint + all of the above |
| `typecheck`, `lint`, `format` | tsc, eslint, prettier |

Test details and counts: [docs/TESTING.md](docs/TESTING.md). Release process: [docs/RELEASE.md](docs/RELEASE.md).

## Repo layout

```
apps/extension/              MV3 extension
  src/adapters/              chatgpt, claude, gemini, notebooklm (+ registry.ts)
  src/content/               content script, Shadow-DOM navigator
  src/background/            service worker, desktop link, tab tracker, commands
  src/storage/               bookmarks, history, export/delete
  src/popup, options, onboarding/
apps/desktop/                Electron app
  src/main/                  local WebSocket service, storage (SQLite), tray, shortcuts, windows, updater, logs
  src/shared/bridge.ts       preload bridge types
  src/renderer/              React UI: main window, onboarding, floating panel
  electron-builder.yml       packaging config
packages/shared-types/       provider-agnostic types
packages/adapter-contracts/  PlatformAdapter interface
packages/core/               scroll engine (Reading Lock / Follow Latest / Manual)
packages/messaging/          protocol v1 and pairing helpers
tests/                       adapter-fixtures, scroll-e2e, extension-e2e, desktop-e2e
scripts/zip-extension.mjs    extension packaging
release/                     extension zip
docs/                        see below
SPEC.md                      original specification
```

## Docs

[INSTALL](docs/INSTALL.md) · [TROUBLESHOOTING](docs/TROUBLESHOOTING.md) · [RELEASE](docs/RELEASE.md) · [CHANGELOG](docs/CHANGELOG.md) · [PRIVACY](docs/PRIVACY.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [TESTING](docs/TESTING.md) · [PLATFORM-COMPATIBILITY](docs/PLATFORM-COMPATIBILITY.md) · [IMPLEMENTATION](docs/IMPLEMENTATION.md) · [PRD](docs/PRD.md) · [UI-UX](docs/UI-UX.md)

## License

[MIT](LICENSE) © 2026 Kishore
