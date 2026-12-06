# Troubleshooting

Start with the diagnostics (below). None of them contain conversation text.

## The extension does not detect my conversation

1. Open the ChatFlow popup. It shows adapter status: `ready`, `degraded` or `unsupported`, plus whether a conversation is attached. The options page lists every supported site with its status.
2. Make sure you are on a conversation page (not a home or settings page) at chatgpt.com, chat.openai.com, claude.ai, gemini.google.com or notebooklm.google.com. Reload the tab after installing or updating the extension.
3. `degraded` or `unsupported` with "layout-changed" or "no-messages" usually means the site's markup differs from what the adapter expects. **No selector has been verified against the live sites yet**, so this is the most likely failure. Note the adapter version (shown in desktop Help & Diagnostics) and report it.
4. Nothing works at all: check the extension is enabled and has site access at `chrome://extensions`.

## Pairing fails

- **Code expired.** Codes last 5 minutes. Generate a new one in the desktop app.
- **Too many attempts.** After 5 attempts the current code is invalidated. Generate a new one and type it carefully (12 characters, XXXX-XXXX-XXXX; O/0 and I/L/1 are interchangeable).
- **"Code didn't match" in the extension.** The extension checks the desktop's proof first. Either the code was mistyped, or no pairing window is open (click Pair in the desktop app first), or what answered on the port is not ChatFlow.
- **Desktop not running.** The extension can only pair while the desktop app is open. Check the menu bar / tray icon.
- **Ports busy.** The app listens on the first free port of 47615, 47616, 47617 on `127.0.0.1`. If all three are taken by other programs, the local service cannot start; Help & Diagnostics shows the service state. Close the conflicting program and restart ChatFlow.
- **Connection dropped later.** The link reconnects automatically (a one-minute alarm re-opens it if Chrome suspended the worker). Unpair and pair again if it stays disconnected.
- **Paired before the security redesign.** Old bearer-token pairings no longer work. Open the extension options, click **Forget this desktop**, and pair again.
- **The desktop forgot this device while the extension was offline** (for example after "Delete all data" or an unpair). The extension cannot verify the desktop, so it will not authenticate. This is a known limitation: open the extension options, click **Forget this desktop**, then pair again.
- **Extension id differs.** The desktop accepts only the pinned id `ommmehbihjnmmpinlplaelmjcnlhpiod`. A build loaded without the manifest `key`, or a Chrome Web Store build, has another id and is refused (see [RELEASE.md](RELEASE.md)).

## Shortcuts do nothing or conflict

- Desktop (global) shortcuts: Settings lists each shortcut and marks a conflict when another app owns it. Rebind it there or **Reset to defaults**.
- Browser shortcuts: open `chrome://extensions/shortcuts` to see and change ChatFlow's four commands (Alt+Shift+L/N/J/B). Chrome leaves a shortcut unset if another extension owns it.
- On macOS, Option+Shift+letter can produce special characters in some apps; rebind if so.
- Alt+Shift+Up/Down (previous/next question) only work in the page and not while typing in a text box.

## Reading Lock is not holding

- Check the mode: Lock must be on (popup or Alt+Shift+L). Manual mode never corrects.
- Scrolling yourself takes priority; the lock re-anchors after you stop for about 0.6 s.
- Adapter `degraded`? The anchor may be lost if the site re-rendered the message. The navigator reports it; scroll to your place and toggle Lock again.
- Follow Latest pauses when you scroll up; use Jump to latest to resume.

## The floating panel is off-screen after a monitor change

ChatFlow re-clamps the panel to the visible displays when monitors are added, removed or change resolution. If it is still missing: tray/menu bar > **Show Panel**, or press Alt+Shift+Space. If the panel is hidden, it stays hidden until toggled.

## Diagnostics and logs

- Desktop app: **Help & Diagnostics > Copy diagnostics**. Includes versions, OS, service state and port, paired-device count, `keyProtection` (whether device keys are keychain-encrypted), active-tab status and adapter issues, shortcut registration, data folder and recent error summaries. No conversation text.
- Logs: `<data folder>/logs/main.log` (rotated at 1 MB to `main.log.1`); crash dumps in `<data folder>/crashes` (never uploaded).
  - macOS: `~/Library/Application Support/ChatFlow`
  - Windows: `%APPDATA%\ChatFlow`
- Extension: `chrome://extensions` > ChatFlow > **service worker** for its console.

## macOS or Windows refuses to open the app

Builds are unsigned. See [INSTALL.md](INSTALL.md) for the Gatekeeper and SmartScreen steps.

## macOS asks for "ChatFlow Safe Storage" in the keychain

The desktop app encrypts device keys with the macOS keychain. The first time it pairs or reconnects, macOS may ask to allow ChatFlow to use the "ChatFlow Safe Storage" key. Choose **Always Allow**. You'll see this prompt again after installing a new build: 0.1.0 is only ad-hoc signed, so macOS treats each build as a different app. A Developer ID–signed release won't keep asking. The app never touches the keychain at startup, only when it needs a device key, so the prompt can't block launch.
