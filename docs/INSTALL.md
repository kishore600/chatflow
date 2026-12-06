# Installing ChatFlow

ChatFlow has two parts: a Chrome extension (required) and a desktop app (optional, adds floating panel, tray, global shortcuts, bookmarks view). Chrome 116+ on macOS or Windows.

Current builds are **unsigned**, so your OS will warn you. That is expected until signing certificates exist.

## 1. Desktop app (optional)

Installers are in `apps/desktop/release/` after `pnpm package:mac` / `pnpm package:win`.

### macOS

1. Open `ChatFlow-0.1.0-mac-arm64.dmg` (Apple Silicon) or `ChatFlow-0.1.0-mac-x64.dmg` (Intel). A `.zip` of the app is also provided.
2. Drag ChatFlow to Applications.
3. First launch: Gatekeeper blocks it. Either right-click the app and choose **Open**, then **Open** again, or go to **System Settings > Privacy & Security**, scroll to the ChatFlow message and click **Open Anyway**.
4. ChatFlow appears in the menu bar and opens onboarding.

### Windows

1. Run `ChatFlow-0.1.0-win-setup-x64.exe` (or `-arm64.exe` for ARM PCs).
2. SmartScreen shows "Windows protected your PC": click **More info**, then **Run anyway**.
3. Choose an install folder (per-user install, no admin needed) and finish. Desktop and Start Menu shortcuts are created.

The Windows installer has been built but not yet run on Windows. Report problems.

## 2. Chrome extension

Option A: from source (anyone with the GitHub repo). Clone https://github.com/kishore600/chatflow, run `pnpm install` and `pnpm build:extension`, and use `apps/extension/dist`. Step by step: the Install section of the [README](../README.md#install).
Option B: from a zip. Download `ChatFlow-extension-<version>.zip` from [Releases](https://github.com/kishore600/chatflow/releases) (or use one someone shared with you, made by `pnpm package:extension` or `pnpm package:testers`; zips aren't in git). Unzip it to a folder you will keep (Chrome reads it from there).

Then:

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder (the one containing `manifest.json`).
4. Pin ChatFlow from the puzzle-piece menu. The onboarding page opens on first install.
5. Open a conversation on chatgpt.com, claude.ai, gemini.google.com or notebooklm.google.com. The popup shows adapter status.

## 3. Pair the extension with the desktop app

1. Start the desktop app. Onboarding (or the Overview page, or tray > **Pair Extension...**) shows a 12-character code (XXXX-XXXX-XXXX), valid for 5 minutes.
2. In Chrome, click the ChatFlow icon, then **Connect desktop**, and type the code (case and dashes do not matter).
3. The desktop app shows the extension as paired and connected, and the active tab appears in the floating panel.

Unpair from the desktop app at any time; the extension's device key is revoked and deleted. Pairings made before the HMAC redesign must be re-paired. Pairing uses `127.0.0.1` ports 47615-47617 only. See [TROUBLESHOOTING.md](TROUBLESHOOTING.md) if pairing fails.

## Uninstall

### macOS

1. Quit ChatFlow from the menu bar icon.
2. Delete ChatFlow from Applications.
3. Optional, to remove data: delete `~/Library/Application Support/ChatFlow` (database, logs, crash dumps). If launch-at-login was on, also remove ChatFlow from System Settings > General > Login Items.

### Windows

Settings > **Apps > Installed apps** (Apps & features) > ChatFlow > Uninstall. The uninstaller removes the app, shortcuts, app data, logs and the launch-at-login entry.

### Extension

Remove it at `chrome://extensions`. Extension data (bookmarks, history, settings, the device key) is deleted with it. To keep the extension but erase data, use Options > Delete all local data.
