# ChatFlow UI/UX

Source: [SPEC.md](../SPEC.md) §6, §13, §7.4. Related: [PRD.md](PRD.md), [ARCHITECTURE.md](ARCHITECTURE.md). Copy below is suggested, not final.

Principles: stay out of the way; never steal focus; never obscure the provider's composer; always make the active mode and adapter state obvious; never imply capabilities we do not have.

## 1. In-page navigator (Phase 1)

Compact panel injected into supported pages, rendered in a Shadow DOM root (style isolation). User can disable it (`showInPageNavigator`).

Contents (SPEC §6.3):
- Header: conversation title when reliably available, mode indicator, collapse and close buttons.
- Search field filtering detected questions.
- Chronological list of user questions (label is a truncated single line). Assistant response markers are optional secondary entries.
- Current reading location: the item nearest the reading line is marked active and kept in view.
- Click or Enter jumps to the message; destination is highlighted briefly.
- Footer: Jump to latest, mode switch (Lock / Follow / Manual).
- Bookmark action per item: P2.

Placement: docked to a screen edge away from the composer (default right edge, vertically centered or upper). Collapsed state is a small launcher chip. Position and collapsed state are remembered.

Behavior notes: list updates without losing the selected item or scroll position when the DOM rerenders; no duplicates while streaming; opening or interacting with the panel must not change the page's reading position.

## 2. Popup (Phase 1, minimal)

- Platform and adapter status (`ready` / `degraded` / `unsupported`) with adapter version.
- Reading mode segmented control (Lock / Follow / Manual).
- Position preference (Top / Center / Comfortable).
- Toggle: in-page navigator.
- Theme: System / Light / Dark.
- Link to options (P2: shortcuts, export/delete data, desktop connection status).
- Desktop connection row appears in Phase 2 ("Not connected" until paired).

## 3. Reading-mode indicator states

One indicator, always visible in the navigator header and popup (and the desktop panel later). Exactly one mode shown.

| State | Visual | Label | Detail |
|---|---|---|---|
| Manual | Neutral/grey dot | Manual | "ChatFlow won't move the page." |
| Lock, active | Filled accent, lock icon | Reading Lock | "Holding your place." |
| Lock, user scrolling | Accent outline, paused icon | Reading Lock (paused) | "Resumes when you stop scrolling." |
| Lock, anchor fallback | Amber | Reading Lock (moved) | "Original spot changed; holding nearest message." Action: Re-anchor |
| Lock, anchor lost | Amber/red | Reading Lock (no anchor) | "Couldn't find your place." Actions: Re-anchor here, Unlock |
| Follow, following | Filled accent, arrow-down icon | Following latest | |
| Follow, paused | Outline | Follow paused | "You scrolled away." Action: Jump to latest |

State is conveyed by icon and text, not colour alone. Maps to engine events: `mode-changed`, `user-scroll-started/ended`, `anchor-fallback`, `anchor-lost`, `follow-paused`.

## 4. Keyboard shortcuts (SPEC §13)

Configurable, with conflict detection. Defaults (Alt on Windows, Option on macOS):

| Action | Default |
|---|---|
| Toggle Reading Lock | Alt/Option+Shift+L |
| Open/close navigator | Alt/Option+Shift+N |
| Jump to latest | Alt/Option+Shift+J |
| Previous question | Alt/Option+Shift+Up |
| Next question | Alt/Option+Shift+Down |
| Bookmark current message | Alt/Option+Shift+B (P2) |

Rules: do not intercept while the user types in an unrelated field unless the shortcut is explicitly designed for it. In Phase 1 shortcuts are registered via the extension (content-script key handler and/or `chrome.commands`); global OS-level shortcuts arrive with the desktop app (Phase 2). Show a setup screen when a shortcut is unavailable or conflicts. Option+Shift+letter can produce special characters on macOS; verify during implementation (open question).

## 5. Desktop floating panel (Phase 2)

- Always-on-top when enabled; movable; resizable within limits; collapses to a small launcher.
- Shows active platform, connection state, adapter status, and the mode indicator.
- Controls: Reading Lock, Auto-follow (Follow Latest), Navigator, Jump to Latest.
- Never takes focus unexpectedly; never covers the browser composer by default.
- Remembers position per display configuration; recovers onto a visible display if a monitor disconnects or resolution changes.
- Windows and macOS window behaviour differs; test each separately.
- Does not imply it can send prompts. Composer shortcut only focuses the provider's input when reliably identified, never submits (SPEC §7.4). Ask in place may place a quoted draft in that input when the user asks; the user always presses Send (see the Ask in place proposal (https://claude.ai/artifact/EvkumA3psdUNaZBfn4YkKA, private to its owner)).

## 6. Desktop main window (Phase 2)

Sections (SPEC §6.1): Overview, Active Browser Tab, Conversation Navigator, Bookmarks, Settings, Help and Diagnostics. Compact, keyboard accessible. Onboarding (SPEC §14): welcome; no API keys needed; install/enable extension; pair; open a supported site; confirm detected platform; demo Reading Lock and navigation; explain local storage and permissions. Never ask for an AI password or API key.

Settings (SPEC §7.6): reading mode, sensitivity, position, panel visibility, in-page navigator, shortcuts, theme, launch at login, start minimized, export, delete, connection status, adapter status.

## 7. Empty, error and unsupported states

| Situation | Suggested copy | Action |
|---|---|---|
| Non-supported site (popup) | "ChatFlow doesn't support this site yet. Supported: ChatGPT." | Link to supported-platform list |
| Supported site, not a conversation (e.g. home page) | "Open a conversation to use ChatFlow." | None |
| Conversation with no messages yet | "No questions yet. They'll appear here as you chat." | None |
| Layout changed (`unsupported`/`layout-changed`) | "ChatFlow can't read this page right now. The site may have changed." | Retry; Copy diagnostics (no conversation text) |
| Degraded adapter | "Some features may be limited on this page." + issue list | Show details |
| Anchor lost | "Couldn't find your place. Pick a new spot to hold." | Re-anchor, Unlock |
| Bookmark destination missing (P2) | "This message may have moved or been removed." | Open nearest, Delete |
| Composer not identifiable | "Can't find the message box safely. Click it yourself." | None |
| Extension not connected to desktop (P1) | "Desktop app isn't connected. ChatFlow in the browser still works." | Pair, Retry |
| Pairing failed or revoked (P1) | "Pairing expired. Pair again to reconnect." | Pair again |
| Shortcut conflict (P1) | "That shortcut is in use by another app. Choose a different one." | Change |
| Native app (future) | "This app doesn't expose the information ChatFlow needs, so it isn't supported." | None |

Tone: plain, specific, no blame, no claims of success we cannot verify.

## 8. Accessibility

- Full keyboard operation: navigator reachable by shortcut; list is a single tab stop with arrow-key movement (listbox pattern), Enter to jump, Escape to collapse and return focus to where it was; Home/End supported.
- Focus management: opening the panel moves focus into it only on explicit user action; closing returns focus to the previous element (usually the composer). Panel never grabs focus on page load or when a response streams.
- Visible focus rings on all controls, not removed by host page CSS (Shadow DOM helps).
- Roles and names: icon-only buttons have accessible names; the mode indicator is a live region (`aria-live="polite"`) announcing mode changes; the active question uses `aria-current`.
- Contrast: text 4.5:1, UI components and focus indicators 3:1, in both light and dark themes. State never conveyed by colour alone.
- Reduced motion: respect `prefers-reduced-motion`. The destination highlight becomes a static outline/background tint that fades without movement, and any smooth scrolling is replaced by an instant jump.
- Targets at least 24x24 CSS px (prefer 32+) for pointer controls.
- Respect browser zoom and text resizing; panel must not clip at 200% zoom.
- Desktop: verify screen reader behaviour on VoiceOver (macOS) and Narrator/NVDA (Windows) during Phase 5 accessibility checks.
