# ChatFlow

Stay in the conversation. Never lose your place.

ChatFlow keeps your reading position in long AI conversations. A Chrome extension adds Reading Lock, Follow Latest, a question navigator and Ask in place (ask about a passage without losing your place) to ChatGPT, Claude, Gemini and NotebookLM. An optional desktop companion (macOS/Windows) adds a floating panel, tray/menu bar control, global shortcuts and a bookmarks view. No API keys, no accounts, and ChatFlow never sends messages for you.

- **Reading Lock:** the page stays where you are reading while an answer streams in.
- **Question navigator:** every question in the chat, in a list you can jump through.
- **Ask in place:** select a passage, ask about it, read the answer, then go back to the exact paragraph you were reading.
- **Bookmarks and history:** saved on your computer only.

## Install

ChatFlow isn't in the Chrome Web Store yet. Download the ready-made extension (quickest), or build it from this repo. Either way you load it into Chrome yourself; it needs Chrome 116 or newer.

### Option 1: download (about two minutes)

1. Go to [Releases](https://github.com/kishore600/chatflow/releases) and download **ChatFlow-extension-0.2.0.zip** from the newest release.
2. Unzip it to a folder you'll keep, such as Documents. Chrome loads the extension from that folder, so don't delete it.
3. Open `chrome://extensions` in Chrome and turn on **Developer mode** (top-right switch).
4. Click **Load unpacked** and choose the unzipped folder (the one that contains `manifest.json`).
5. Click the puzzle-piece icon in the toolbar and pin **ChatFlow**. A welcome page opens.

### Option 2: build it yourself (about five minutes)

You need:

- **Git**: [git-scm.com/downloads](https://git-scm.com/downloads)
- **Node.js** 22 or newer: [nodejs.org](https://nodejs.org)
- **pnpm**: after installing Node.js, run `npm install -g pnpm`

Then:

```bash
git clone https://github.com/kishore600/chatflow.git
cd chatflow
pnpm install
pnpm build:extension
```

The extension is now in `chatflow/apps/extension/dist`. Add it to Chrome as in steps 3 to 5 of Option 1, choosing that `dist` folder. Keep the `chatflow` folder: Chrome loads the extension from it.

### Try it

1. Open a conversation on [chatgpt.com](https://chatgpt.com), [claude.ai](https://claude.ai), [gemini.google.com](https://gemini.google.com) or [notebooklm.google.com](https://notebooklm.google.com). Tabs that were already open need a refresh first.
2. Click the ChatFlow icon: the popup shows whether the page is recognised and lets you turn on Reading Lock.
3. Select text in an answer to see **Ask about this**, or press Alt+Shift+N (Option+Shift+N on a Mac) for the question list.

### Update to a newer version

- **Downloaded:** download the new zip from [Releases](https://github.com/kishore600/chatflow/releases) and unzip it over the same folder, replacing the old files.
- **Built yourself:** in the `chatflow` folder, run:

  ```bash
  git pull
  pnpm install
  pnpm build:extension
  ```

Then click the reload icon on ChatFlow's card in `chrome://extensions`, and refresh your chat tabs. Your bookmarks and settings are kept.

### Desktop app (optional)

The extension works on its own. The desktop app adds a floating panel, a menu bar/tray icon, global shortcuts and a bookmarks window. It isn't in the release yet, so build it from source (Option 2's requirements and `pnpm install` first).

Run it from source (the first start downloads Electron, so it takes a minute):

```bash
pnpm build:desktop
pnpm start:desktop
```

Or build an installer into `apps/desktop/release/`:

```bash
pnpm package:mac
```

```bash
pnpm package:win
```

The builds aren't signed, so macOS (Gatekeeper) or Windows (SmartScreen) warns the first time you open one. [docs/INSTALL.md](docs/INSTALL.md) shows how to get past the warning.

To connect the two: in the desktop app click **Pair extension** to get a 12-character code, then in Chrome click the ChatFlow icon, **Connect desktop**, and enter the code. The code works for 5 minutes. The app and the extension talk only over `127.0.0.1` on your computer.

### Uninstall

Remove ChatFlow at `chrome://extensions`; its bookmarks, history and settings are deleted with it. To remove the desktop app, see [docs/INSTALL.md](docs/INSTALL.md#uninstall).

### If something doesn't work

| You see | Do this |
|---|---|
| "Refresh to start ChatFlow" in the popup | Click **Refresh this page**. Tabs that were open when ChatFlow was installed or reloaded need a refresh. |
| "Not on a supported site" | ChatFlow only runs on the four sites above, in Chrome. Claude's and ChatGPT's own desktop apps aren't supported. |
| "Conversation layout not recognised" | The site changed its page. [Open an issue](https://github.com/kishore600/chatflow/issues) with the site name. |
| `pnpm install` fails | Check `node -v` shows 22 or newer and `pnpm -v` works. |

More in [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

## Shortcuts

On a Mac, Alt is the Option key.

| Shortcut | Action |
|---|---|
| Alt+Shift+L | Turn Reading Lock on or off |
| Alt+Shift+N | Show or hide the question list |
| Alt+Shift+J | Jump to the latest answer |
| Alt+Shift+B | Bookmark where you are |
| Alt+Shift+Up / Down | Previous / next question (in the page, not while typing) |
| Alt+Shift+A | Ask about the paragraph you are reading |
| Alt+Shift+Backspace | Back to your place after a follow-up |
| Alt+Shift+Space | Show or hide the floating panel (desktop app, works anywhere) |

Change Chrome's shortcuts at `chrome://extensions/shortcuts`, and the desktop app's in its Settings.

## Status

Extension 0.2.0, desktop 0.1.0, pre-release.

- ChatGPT, Claude and Gemini were checked on the live sites on 2026-12-06 (question list, jumping, Gemini's chat box). NotebookLM is tested only on stand-in pages. Sites change their pages often, so expect breakage now and then; see [docs/PLATFORM-COMPATIBILITY.md](docs/PLATFORM-COMPATIBILITY.md).
- Tests: 572 unit, 10 scroll e2e, 26 extension e2e, 12 desktop e2e, 2 packaged smoke. See [docs/TESTING.md](docs/TESTING.md).
- Desktop builds aren't Developer ID signed (macOS) or code signed (Windows). The Windows installer has been built but not yet run on Windows.
- Auto-update isn't set up.

## Development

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
| `package:testers` | Build the tester kit (extension + install guide) to `release/` |
| `package:mac` / `package:win` | Build and run electron-builder into `apps/desktop/release/` (unsigned unless signing env vars are set) |
| `test` | Vitest unit and adapter-fixture tests |
| `test:e2e` | Scroll engine in real Chromium |
| `test:extension` | Builds, then extension e2e (all four site fixtures, Ask in place) |
| `test:desktop-e2e` | Builds, then real Electron + real Chromium extension paired over the WebSocket |
| (packaged smoke) | `npx playwright test -c tests/desktop-e2e packaged.spec.ts`: spawns the packaged binary and talks to its socket |
| `test:all` | typecheck + lint + all of the above |
| `typecheck`, `lint`, `format` | tsc, eslint, prettier |

Playwright suites need its browsers once: `npx playwright install chromium`. Test details: [docs/TESTING.md](docs/TESTING.md). Release process: [docs/RELEASE.md](docs/RELEASE.md).

## Repo layout

```
apps/extension/              MV3 extension
  src/adapters/              chatgpt, claude, gemini, notebooklm (+ registry.ts)
  src/content/               content script, Shadow-DOM navigator, Ask in place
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
scripts/                     extension zip, tester kit, store assets
docs/                        see below
SPEC.md                      original specification
```

`release/` (zips) and `apps/desktop/release/` (installers) are created by the package scripts and aren't in git.

## Docs

[INSTALL](docs/INSTALL.md) · [TROUBLESHOOTING](docs/TROUBLESHOOTING.md) · [RELEASE](docs/RELEASE.md) · [CHANGELOG](docs/CHANGELOG.md) · [PRIVACY](docs/PRIVACY.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [TESTING](docs/TESTING.md) · [PLATFORM-COMPATIBILITY](docs/PLATFORM-COMPATIBILITY.md) · [IMPLEMENTATION](docs/IMPLEMENTATION.md) · [PRD](docs/PRD.md) · [UI-UX](docs/UI-UX.md)

## License

[MIT](LICENSE) © 2026 Kishore
