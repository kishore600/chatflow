# ChatFlow — End-to-End Product Requirements & Engineering Blueprint

**Product:** ChatFlow  
**Product type:** Cross-platform desktop companion + Chrome browser extension  
**Operating systems:** Windows 10/11 and macOS  
**Working tagline:** Stay in the conversation. Never lose your place.  
**Document status:** Product and engineering specification for implementation  
**Version:** 1.0

---

## 1. Executive summary

ChatFlow is a desktop companion application paired with a Chrome extension. It improves the experience of reading and navigating long conversations in AI websites that users already access in their normal browser tabs.

The user keeps using their existing Chrome browser and their existing logged-in accounts. ChatFlow does not replace ChatGPT, Claude, Gemini, or NotebookLM, and it does not need to send prompts to those providers.

The Chrome extension is responsible for interacting with supported AI webpages: identifying messages, preserving reading position, creating a question timeline, and navigating to earlier messages. The desktop companion provides a floating control panel, global shortcuts, preferences, bookmarks, and a consistent Windows/macOS application experience.

**Core promise:** A user can read an older answer, ask a follow-up, receive a new answer, and return to the exact place they were reading without manually scrolling through the conversation.

### Product boundary

ChatFlow is a productivity and navigation layer. It is not:
- An AI model or chatbot.
- A replacement for ChatGPT, Claude, Gemini, or NotebookLM.
- A service that needs provider API keys for its core features.
- A tool that bypasses provider authentication, paywalls, or security controls.
- A guaranteed controller for every native desktop AI application.

The first supported workflow is Chrome browser tabs. Native integrations with independently installed desktop AI apps are a separate, explicitly tested capability and must not be implied by browser support.

---

## 2. Goals and non-goals

### 2.1 Product goals

1. Preserve the user's reading position as conversation content changes.
2. Let users jump to any detected user question or assistant answer.
3. Provide a compact floating companion that can be opened from anywhere.
4. Keep the user's existing Chrome tabs and AI logins.
5. Work on Windows and macOS.
6. Require no OpenAI, Anthropic, Google, or embedding API keys for core functionality.
7. Store user preferences and bookmarks locally by default.
8. Provide reliable fallbacks when a website changes its page structure.
9. Make browser integration secure and transparent.
10. Keep the extension and desktop companion independently useful when the other is not running.

### 2.2 Non-goals for the first release

- Sending prompts to AI providers through their private APIs.
- Reading or controlling arbitrary applications without user permission.
- Automatically submitting messages.
- Summarizing conversations with an external AI model.
- Cloud synchronization, team workspaces, billing, and subscriptions.
- Full support for every Chromium browser.
- Guaranteed control of Claude Desktop, Claude Code terminal, or other native applications.
- Recording screenshots, keystrokes, or user screens in the background.

---

## 3. Target users and primary use cases

### Target users

- Developers who use AI assistants for coding and debugging.
- Researchers who read long technical explanations.
- Students using AI tools for learning.
- Professionals who keep long AI conversations open throughout the day.
- People who switch between multiple AI websites.

### Primary use cases

**Use case A — Keep reading while a new answer arrives**
1. User is halfway through a long answer.
2. User enables Reading Lock.
3. User asks a follow-up question.
4. The assistant streams a new response and the page layout changes.
5. ChatFlow preserves the original reading anchor.
6. User continues reading without losing their place.

**Use case B — Jump to an earlier question**
1. User opens the ChatFlow navigator.
2. ChatFlow displays detected user questions in chronological order.
3. User selects a question.
4. The browser scrolls to the corresponding message.
5. The selected message is highlighted briefly.

**Use case C — Use a floating desktop companion**
1. User opens ChatFlow on Windows or macOS.
2. User activates the floating panel.
3. The panel displays the active supported browser tab and conversation controls.
4. User uses a shortcut to lock reading position, open navigation, or jump to the latest answer.

**Use case D — Switch between AI websites**
1. User switches from a ChatGPT tab to a Claude tab.
2. The extension detects the active supported tab.
3. The companion updates its platform and conversation state.
4. Controls apply to the active supported tab only.

---

## 4. Supported platforms and compatibility policy

### 4.1 Initial browser support

| Platform | Initial support target | Notes |
|---|---|---|
| ChatGPT Web | P0 | First adapter and acceptance-test platform |
| Claude Web | P1 | Add after ChatGPT adapter is stable |
| Gemini Web | P1 | Add after ChatGPT adapter is stable |
| NotebookLM Web | P1 | Add after ChatGPT adapter is stable |
| Perplexity Web | Later | Separate adapter and validation |
| Other Chromium browsers | Later | Verify extension APIs and installation path |

The extension should initially target Google Chrome on Windows and macOS. Support for Edge, Brave, and other Chromium browsers can be evaluated later. Do not claim support until tested.

### 4.2 Native desktop AI applications

The initial product does not promise direct control of separately installed Claude Desktop, ChatGPT Desktop, or Claude Code terminal sessions.

A desktop companion may provide global shortcuts and a floating panel, but direct message detection and scroll control in another native application require OS accessibility integration and app-specific validation.

Treat native integrations as a future adapter project:
- Windows: UI Automation, subject to app accessibility exposure.
- macOS: Accessibility APIs, requiring explicit user permission.
- Terminal-based coding agents: terminal/session integrations are a distinct problem and are not equivalent to controlling a chat webpage.

If an app does not expose the required accessibility information, provide a clear unsupported status rather than pretending the feature works.

---

## 5. Product components

ChatFlow consists of two required applications and one shared codebase.

### 5.1 ChatFlow Desktop Companion

A native-feeling desktop application for Windows and macOS.

Responsibilities:
- Floating always-on-top companion panel.
- Global keyboard shortcuts.
- System tray on Windows and menu bar/status item on macOS.
- Preferences and onboarding.
- Bookmarks and locally stored metadata.
- Connection status for the Chrome extension.
- Active tab and supported-platform status.
- Optional launch-at-login setting.
- Local communication endpoint for the extension.
- Updates and diagnostics that exclude conversation content by default.

The desktop companion is not a replacement browser. It should not embed the AI websites in the initial Option B product.

### 5.2 ChatFlow Chrome Extension

A Manifest V3 extension.

Responsibilities:
- Detect supported AI website tabs.
- Identify conversation messages and their roles.
- Build a local question/answer timeline.
- Capture and restore reading anchors.
- Control the relevant scroll container.
- Display an optional in-page floating navigator.
- Respond to commands from the desktop companion.
- Persist extension state locally.
- Detect unsupported or changed page layouts and report a graceful status.

### 5.3 Shared core packages

Shared logic should be independent of any AI provider's DOM.

Core packages:
- `scroll-engine`
- `reading-anchors`
- `conversation-model`
- `navigation`
- `platform-adapter-interface`
- `settings`
- `storage`
- `messaging-protocol`
- `shared-types`

Provider-specific selectors and DOM handling must live inside separate adapters.

---

## 6. User experience and interaction model

### 6.1 Desktop companion main window

Main sections:
1. Overview
2. Active Browser Tab
3. Conversation Navigator
4. Bookmarks
5. Settings
6. Help and Diagnostics

The main window should be compact, clear, and keyboard accessible.

### 6.2 Floating companion panel

The floating panel should:
- Stay above normal windows when enabled.
- Be movable and resizable within sensible limits.
- Collapse to a small launcher.
- Show the active platform and connection state.
- Provide Reading Lock, Auto-follow, Navigator, and Jump to Latest controls.
- Never steal focus unexpectedly.
- Never obscure the browser's message composer by default.
- Remember its last position per display configuration.
- Recover safely if a monitor is disconnected or display resolution changes.

Windows and macOS window-management behaviour differs. Implement and test the platform-specific behaviour rather than assuming identical semantics.

### 6.3 In-page navigator

The extension can show a compact panel inside supported AI pages.

It should include:
- Conversation title when reliably available.
- Chronological list of user questions.
- Assistant response markers.
- Current reading location.
- Search within detected questions.
- Jump-to-message action.
- Bookmark action.
- Collapse and close controls.

The user must be able to disable the in-page panel.

### 6.4 Reading modes

Provide three clear modes:

**Reading Lock**
- Preserve the current anchor while the page layout changes.
- Do not force the user to the latest response.
- Manual scrolling temporarily takes priority.
- The user can unlock at any time.

**Follow Latest**
- Follow the newest assistant response while it streams.
- Stop following when the user manually scrolls away.
- Provide a visible “Jump to latest” control.

**Manual**
- ChatFlow does not automatically reposition the page.
- Navigation and bookmarks remain available.

Do not enable Reading Lock and Follow Latest simultaneously. The UI must make the active mode clear.

### 6.5 Position preference

Allow users to choose where a selected message is positioned after navigation:
- Top of viewport.
- Center of viewport.
- Comfortable reading offset.

The default should be a comfortable offset below the top edge, accounting for sticky headers.

---

## 7. Functional requirements

### 7.1 Smart scroll engine

This is the highest-priority component.

The engine must:
1. Identify the correct scroll container for the current conversation.
2. Identify the message containing the reading position.
3. Identify a stable paragraph or block inside that message when possible.
4. Record the element's offset relative to the visible scroll viewport.
5. Detect layout changes from streaming content, image loading, expansion, or new messages.
6. Restore the anchor only when Reading Lock is active.
7. Avoid overriding deliberate user scrolling.
8. Handle removed or replaced messages.
9. Handle nested scroll containers.
10. Handle window resizing and browser zoom as far as practical.
11. Avoid feedback loops between observers and scroll corrections.
12. Provide a safe fallback when the original anchor cannot be found.

Do not rely only on `window.scrollY`. AI websites may use nested scroll containers and dynamically rendered content.

#### Reading anchor model

A reading anchor should contain enough information to re-identify a location without storing the full conversation text.

Suggested conceptual type:

```ts
interface ReadingAnchor {
  platform: PlatformId;
  conversationKey: string;
  messageKey: string;
  blockIndex?: number;
  textFingerprint?: string;
  viewportOffset: number;
  scrollContainerKey?: string;
  capturedAt: number;
}
```

Use stable provider message IDs when available. If unavailable, use an adapter-generated key with a documented confidence level. A short text fingerprint may be used locally to find a nearby block, but avoid persisting sensitive text unnecessarily.

#### Scroll restoration algorithm

1. Capture the current anchor when the user enables Reading Lock.
2. Observe the active conversation's relevant scroll container.
3. Detect meaningful layout shifts.
4. Re-identify the anchor element.
5. Measure its current viewport offset.
6. Calculate the difference from the saved offset.
7. Apply a small correction only if the difference exceeds a threshold.
8. Do not correct while the user is actively scrolling.
9. Re-enable correction after a short period of user inactivity.
10. If the anchor is missing, use the nearest surviving message or ask the user to re-anchor.

Use `MutationObserver`, `ResizeObserver`, and `IntersectionObserver` selectively. Disconnect observers when a tab is unsupported, inactive for too long, or navigated away.

Avoid continuous polling and expensive full-page DOM scans.

### 7.2 Conversation detection and timeline

The adapter should identify:
- User messages.
- Assistant messages.
- Message boundaries.
- Conversation container.
- Scroll container.
- Streaming state when reliably detectable.
- Stable message identifiers when available.

The timeline should:
- Display user questions as primary navigation entries.
- Optionally show assistant answer headings or response markers.
- Update when messages are added or replaced.
- Avoid duplicate entries during streaming.
- Preserve the selected item when the DOM rerenders.
- Provide a clear “not detected” state when parsing fails.

Do not assume every provider uses the same HTML structure.

### 7.3 Navigation

Actions:
- Jump to a question.
- Jump to an answer.
- Jump to the current reading anchor.
- Jump to the latest response.
- Move to previous question.
- Move to next question.
- Search detected questions.
- Highlight the destination briefly.

Navigation should use the active provider adapter and scroll container. It must not trigger message submission.

### 7.4 Floating question composer

The initial product should not implement its own AI chat service.

A composer-related shortcut may:
- Focus the existing provider message input when reliably identified.
- Allow the user to type into the provider's existing composer.
- Never submit automatically.
- Show an unsupported status if the input cannot be safely identified.

The desktop floating panel must not imply that it can submit to any provider independently of the active browser page.

### 7.5 Bookmarks

Users can bookmark:
- A user question.
- An assistant response.
- A reading anchor.

Bookmark fields:
- Local ID.
- Platform.
- Conversation key.
- Message key.
- Optional title.
- Optional user note.
- Created timestamp.
- Optional anchor metadata.

Bookmarks should be local by default. If a message cannot be re-identified later, show that the bookmark's destination may have changed.

### 7.6 Settings

Settings include:
- Reading mode.
- Anchor preservation sensitivity.
- Navigation destination position.
- Floating panel visibility.
- In-page navigator visibility.
- Keyboard shortcuts.
- Theme.
- Launch at login.
- Start minimized.
- Local data export.
- Local data deletion.
- Extension connection status.
- Platform adapter status.

---

## 8. Technical architecture

### 8.1 Recommended technology choices

| Component | Recommendation |
|---|---|
| Desktop framework | Electron |
| Desktop UI | React + TypeScript |
| Extension | Chrome Manifest V3 |
| Extension UI | React + TypeScript |
| Build tooling | Vite |
| Shared packages | TypeScript monorepo |
| Package manager | pnpm |
| Local database | SQLite for desktop |
| Extension storage | IndexedDB / chrome.storage |
| Desktop-extension transport | Authenticated loopback WebSocket for initial version |
| Alternative transport | Chrome Native Messaging where justified |
| Unit testing | Vitest |
| Browser testing | Playwright |
| Desktop testing | Playwright Electron where supported, plus OS manual tests |
| Formatting/linting | Prettier + ESLint |

Use a monorepo with strict TypeScript settings and shared lint/build configuration.

### 8.2 High-level architecture

```text
                    WINDOWS / macOS
                           |
                 CHATFLOW DESKTOP APP
                           |
             +-------------+-------------+
             |                           |
       Floating Panel               Main Window
             |                           |
             +-------------+-------------+
                           |
                Desktop Local Service
                Authenticated WebSocket
                           |
                  CHROME EXTENSION
                           |
                 Extension Service Worker
                           |
                    Content Scripts
                           |
                 Platform Adapter Layer
                           |
       +-----------+----------+----------+-----------+
       |           |          |          |           |
    ChatGPT      Claude     Gemini   NotebookLM   Future
       |           |          |          |
       +-----------+----------+----------+
                           |
                  Shared Conversation Core
                           |
       +-------------------+-------------------+
       |                   |                   |
  Scroll Engine       Navigator           Bookmarks
       |                   |                   |
       +-------------------+-------------------+
                           |
                  Local Storage Layer
```

### 8.3 Desktop-to-extension communication

The desktop companion needs a reliable way to communicate with the Chrome extension.

For the first implementation, use a local WebSocket server bound only to loopback (`127.0.0.1`), not a public network interface.

Security requirements:
- Generate a cryptographically random pairing secret.
- Require an explicit pairing step.
- Validate the expected extension origin/identity where the browser transport exposes it.
- Use a short-lived session token after pairing.
- Reject requests from unknown clients.
- Validate every message against a strict schema.
- Never accept arbitrary file paths, shell commands, or code execution requests.
- Never expose the local service to the LAN.
- Rate-limit and close idle connections.
- Rotate/revoke pairing credentials.
- Provide a visible disconnect control.
- Do not send conversation text to the desktop unless required for a user-requested feature.

Because Chrome Manifest V3 service workers can be suspended, design reconnection and state restoration. The content script should remain responsible for immediate page-level scroll operations; do not depend on a permanent service-worker WebSocket connection.

Evaluate Chrome Native Messaging as a later or alternative transport. If Native Messaging is selected, document host registration, per-OS installer behaviour, message framing, and update/uninstall cleanup. Do not build both transports prematurely.

### 8.4 Message protocol

Use versioned, typed messages.

Example conceptual messages:

```ts
type DesktopCommand =
  | { version: 1; type: "GET_ACTIVE_TAB" }
  | { version: 1; type: "SET_READING_MODE"; mode: "lock" | "follow" | "manual" }
  | { version: 1; type: "JUMP_TO_MESSAGE"; messageKey: string }
  | { version: 1; type: "JUMP_TO_LATEST" }
  | { version: 1; type: "TOGGLE_NAVIGATOR" }
  | { version: 1; type: "GET_CONVERSATION_INDEX" };

type ExtensionEvent =
  | { version: 1; type: "CONNECTION_STATUS"; status: "connected" | "disconnected" }
  | { version: 1; type: "ACTIVE_TAB_CHANGED"; platform: string | null }
  | { version: 1; type: "CONVERSATION_UPDATED"; conversationKey: string }
  | { version: 1; type: "READING_ANCHOR_UPDATED"; messageKey: string | null }
  | { version: 1; type: "ADAPTER_STATUS"; status: "ready" | "unsupported" | "degraded" };
```

Add request IDs, response correlation, timeouts, schema validation, and protocol version negotiation.

Avoid sending full message bodies in status events.

---

## 9. Suggested repository structure

```text
chatflow/
├── apps/
│   ├── desktop/
│   │   ├── electron/
│   │   │   ├── main/
│   │   │   ├── preload/
│   │   │   └── services/
│   │   ├── renderer/
│   │   └── resources/
│   │
│   └── extension/
│       ├── manifest/
│       ├── background/
│       ├── content/
│       ├── popup/
│       ├── options/
│       └── adapters/
│           ├── chatgpt/
│           ├── claude/
│           ├── gemini/
│           └── notebooklm/
│
├── packages/
│   ├── core/
│   │   ├── scroll-engine/
│   │   ├── anchors/
│   │   ├── conversation-model/
│   │   ├── navigation/
│   │   └── events/
│   ├── adapter-contracts/
│   ├── messaging/
│   ├── storage/
│   ├── settings/
│   ├── ui/
│   └── shared-types/
│
├── tests/
│   ├── unit/
│   ├── adapter-fixtures/
│   ├── extension-e2e/
│   └── desktop-e2e/
│
├── docs/
│   ├── PRD.md
│   ├── ARCHITECTURE.md
│   ├── UI-UX.md
│   ├── IMPLEMENTATION.md
│   ├── TESTING.md
│   ├── PRIVACY.md
│   └── PLATFORM-COMPATIBILITY.md
│
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── README.md
```

---

## 10. Platform adapter contract

Each AI website adapter must implement a shared interface.

Conceptual interface:

```ts
interface PlatformAdapter {
  id: string;

  matches(url: URL): boolean;

  detectConversation(): ConversationDetectionResult;

  getMessages(): Promise<DetectedMessage[]>;

  getScrollContainer(): HTMLElement | null;

  getMessageElement(messageKey: string): HTMLElement | null;

  getReadingBlock(
    messageElement: HTMLElement,
    viewportPosition: number
  ): HTMLElement | null;

  getComposer(): HTMLElement | null;

  getStreamingState(): "streaming" | "idle" | "unknown";

  observeChanges(
    callback: () => void
  ): () => void;
}
```

The actual interface may be refined during implementation. Define typed results and explicit error states.

Each adapter must:
- Be independently testable.
- Use narrowly scoped selectors.
- Avoid depending on generated CSS class names when stable semantic attributes exist.
- Handle missing elements.
- Detect when its page structure has changed.
- Avoid scraping unrelated page content.
- Include fixtures based on permitted test pages or synthetic DOM structures.
- Expose an adapter version and health status.

Do not hardcode selectors in the shared engine.

---

## 11. Data model and storage

### 11.1 Local entities

**PlatformSession**
- platform ID
- tab identifier
- current URL (minimize or normalize where possible)
- adapter status
- last active timestamp

**ConversationMetadata**
- local conversation key
- platform
- optional title
- last seen timestamp
- message count
- adapter confidence/status

**MessageMetadata**
- local message key
- conversation key
- role
- ordinal
- optional provider message ID
- detected timestamp
- optional short navigation label

**ReadingAnchor**
- conversation key
- message key
- block reference
- viewport offset
- captured timestamp

**Bookmark**
- bookmark ID
- platform
- conversation key
- message key
- optional note
- created timestamp

**UserSettings**
- reading mode
- position preference
- shortcuts
- theme
- panel visibility
- privacy preferences

### 11.2 Data minimization

Do not store full conversation bodies by default.

Store only the metadata needed for navigation and bookmarks. If local text indexing is later introduced, make it opt-in and explain exactly what is stored.

Use SQLite for desktop-owned data and IndexedDB/chrome.storage for extension-owned data. Define which component is authoritative for each record to prevent inconsistent copies.

---

## 12. Security and privacy requirements

Security is a product feature, not a later enhancement.

1. No AI API keys required for core features.
2. No provider password or session-cookie extraction.
3. Never access or export authentication tokens.
4. Do not bypass login, CAPTCHA, rate limits, or provider restrictions.
5. Request only necessary Chrome host permissions.
6. Make supported-site access clear during onboarding.
7. No background screenshots or screen recording.
8. No hidden keylogging.
9. No automatic message submission.
10. Local-first storage.
11. Secure IPC and loopback service.
12. Electron context isolation enabled.
13. Node integration disabled for renderer/provider content.
14. Validate all IPC payloads.
15. Keep provider webpages isolated from privileged desktop APIs.
16. Provide a local data deletion and export feature.
17. Cloud sync, if introduced later, must be opt-in and encrypted in transit and at rest.
18. Crash logs and diagnostics must not contain conversation bodies or sensitive page content by default.

---

## 13. Keyboard shortcuts

Provide configurable defaults and detect conflicts.

Suggested defaults:
- `Alt/Option + Shift + L`: toggle Reading Lock.
- `Alt/Option + Shift + N`: open/close navigator.
- `Alt/Option + Shift + J`: jump to latest.
- `Alt/Option + Shift + Up`: previous question.
- `Alt/Option + Shift + Down`: next question.
- `Alt/Option + Shift + B`: bookmark current message.

Use platform-appropriate shortcut registration. Show a setup screen if a shortcut is unavailable or conflicts with another application.

Do not intercept shortcuts while the user is typing in an unrelated field unless the shortcut is explicitly designed and safely handled.

---

## 14. Installation and onboarding

### Windows

Provide:
- Signed installer when distribution is ready.
- Desktop shortcut option.
- Start menu entry.
- Optional launch at login.
- Clean uninstall.
- Removal of local service registrations and temporary files.
- Chrome extension installation instructions.

### macOS

Provide:
- Signed and notarized `.dmg` or `.pkg` when ready for public distribution.
- Applications folder installation.
- Optional launch at login.
- Menu bar integration.
- Permission explanation for any future Accessibility integration.
- Clean uninstall guidance.

### First-run onboarding

1. Welcome to ChatFlow.
2. Explain that core features do not require AI API keys.
3. Install or enable the Chrome extension.
4. Pair extension with desktop companion.
5. Open a supported AI website.
6. Confirm detected platform and adapter status.
7. Demonstrate Reading Lock.
8. Demonstrate question navigation.
9. Explain local data storage and permissions.

Never ask users for their AI account password or API key.

---

## 15. Testing and acceptance criteria

### 15.1 Core scroll tests

Test:
- Short answer.
- Very long answer.
- Streaming response.
- New user message.
- Regenerated response.
- Edited response where supported.
- Expanded/collapsed content.
- Image or media loading.
- Window resize.
- Browser zoom.
- Nested scroll containers.
- Sticky headers.
- Manual scroll during streaming.
- Anchor element removed.
- Conversation navigation.
- Tab switching.
- Browser reload.
- Extension service-worker restart.

### 15.2 Acceptance criteria

**Reading Lock**
- When enabled, the same identifiable reading block remains at approximately the same viewport offset during supported layout changes.
- The user can manually scroll without the engine fighting them.
- Unlocking stops automatic restoration.
- If the anchor is lost, the UI reports the issue and provides a safe fallback.

**Navigator**
- Detected questions appear in chronological order.
- Selecting a question navigates to the correct message.
- The active item updates as the user reads.
- Duplicate messages are not created during streaming rerenders.

**Desktop companion**
- Runs on supported Windows and macOS versions.
- Can connect to the extension.
- Shows connection and adapter status accurately.
- Floating panel can be moved, hidden, and restored.
- Shortcuts work or clearly report conflicts.

**Privacy**
- No provider API keys are required.
- No credentials or session cookies are read.
- No conversation body is transmitted to an external service by default.
- Local data can be deleted.

### 15.3 Quality targets

Initial engineering targets:
- Scroll correction should feel stable and avoid visible oscillation.
- Navigation should respond promptly on ordinary conversations.
- DOM observers should be scoped and cleaned up.
- Extension should not continuously scan the full page.
- Desktop idle resource use should be measured and optimized.
- No claim of support without a passing adapter test suite.

---

## 16. Implementation phases

### Phase 0 — Feasibility and specification

Deliver:
- Confirm Chrome extension permissions and platform URLs.
- Inspect ChatGPT page structure.
- Identify scroll container and message boundaries.
- Prototype reading-anchor restoration.
- Validate loopback communication.
- Create PRD, architecture, privacy, and test documents.

Exit condition: a technical prototype demonstrates that a reading anchor can be preserved on a real supported ChatGPT conversation without using an AI API.

### Phase 1 — ChatGPT extension MVP

Build:
- Manifest V3 extension.
- ChatGPT adapter.
- Message detection.
- Reading Lock.
- Manual override.
- Follow Latest mode.
- Question timeline.
- Jump-to-question.
- Minimal popup/settings.

Exit condition: the core use case works reliably on long ChatGPT conversations.

### Phase 2 — Desktop companion MVP

Build:
- Electron main and renderer processes.
- Floating companion panel.
- System tray/menu bar.
- Local authenticated communication service.
- Extension pairing.
- Active-tab status.
- Global shortcuts.
- Local preferences.

Exit condition: desktop companion can control the supported ChatGPT tab through the extension.

### Phase 3 — Multi-platform browser adapters

Add separately:
- Claude Web.
- Gemini Web.
- NotebookLM Web.

For each:
- Inspect its current structure.
- Implement its adapter.
- Add synthetic DOM fixtures.
- Test long conversations and streaming.
- Mark unsupported cases accurately.

Exit condition: each platform has its own passing compatibility suite.

### Phase 4 — Productivity features

Add:
- Bookmarks.
- Notes.
- Search of locally stored navigation metadata.
- Reading history.
- Export and delete local data.
- Customization.
- Improved onboarding.

Exit condition: users can organize and revisit important conversation locations.

### Phase 5 — Windows/macOS release hardening

Add:
- Windows packaging.
- macOS packaging.
- Code signing and notarization preparation.
- Update mechanism.
- Crash handling.
- Accessibility checks.
- Multi-monitor testing.
- Uninstall cleanup.
- Privacy documentation.

Exit condition: installable builds pass the platform release checklist.

### Phase 6 — Optional native app companion integrations

Investigate:
- Claude Desktop.
- ChatGPT Desktop.
- Other native AI applications.
- Windows UI Automation.
- macOS Accessibility APIs.

Treat each as a separate adapter with explicit permissions and support status.

Do not delay the browser-based product while pursuing difficult native integrations.

---

## 17. Release and distribution strategy

Initial distribution:
1. Private development build.
2. Internal Chrome extension installation.
3. Windows desktop test build.
4. macOS desktop test build.
5. Small private beta.
6. Chrome Web Store submission.
7. Public desktop release.

Prepare:
- Product website.
- Installation guide.
- Privacy policy.
- Troubleshooting guide.
- Supported-platform matrix.
- Versioned release notes.
- Feedback channel.

Do not collect unnecessary user analytics. If product analytics are later introduced, make them opt-in and exclude conversation contents.

---

## 18. Risks and mitigation

| Risk | Mitigation |
|---|---|
| Provider website changes DOM | Separate adapters, health checks, regression tests |
| Virtualized message list | Re-identify messages and use adapter-specific navigation |
| Streaming causes layout shifts | Anchor-based restoration and scoped observers |
| Scroll engine fights manual scrolling | Manual override and temporary pause |
| Extension worker suspends | Reconnection, content-script ownership of immediate actions |
| Desktop-extension connection fails | Visible status, retry, pairing reset |
| Local service security | Loopback-only binding, pairing secret, schema validation |
| macOS floating panel differences | Platform-specific implementation and testing |
| Native AI app inaccessible | Explicit unsupported state and fallback |
| Provider terms or UI restrictions | Review applicable terms and use normal user-visible interfaces |

---

## 19. Definition of done

The first complete ChatFlow release is ready when:

- Windows and macOS desktop companion builds install and launch.
- Chrome extension installs and pairs with the desktop companion.
- ChatGPT Web is supported and tested.
- Reading Lock preserves a reading anchor during supported page changes.
- Manual scrolling takes priority.
- Users can navigate previous questions.
- Floating companion works.
- Keyboard shortcuts work.
- Local bookmarks and settings persist.
- Core functionality requires no AI API keys.
- Privacy and permission explanations are available.
- Unsupported native integrations are clearly identified.
- The product has installation, troubleshooting, and release documentation.

---

## 20. Instructions to the coding agent

Build this as a real, maintainable product.

Work incrementally:
1. Inspect the repository and current environment.
2. Create the documentation.
3. Validate the technical feasibility of the ChatGPT adapter.
4. Implement the core scroll engine.
5. Build and test the Chrome extension.
6. Build the Electron desktop companion.
7. Connect them securely.
8. Add other platform adapters one by one.
9. Add productivity features.
10. Package and test Windows and macOS builds.

Do not:
- Build only a landing page.
- Replace the user's AI websites with a new chatbot.
- Require AI API keys for scrolling or navigation.
- Store provider credentials.
- use private provider APIs to control chats.
- claim native app support without tests.
- add a backend before it is needed.
- implement billing before product validation.
- silently send prompts.

At the end of every phase:
- Summarize what works.
- List changed files.
- Run tests and report results.
- Document known limitations.
- Identify the next implementation task.

**First task:** Create the monorepo, write the project documentation, then build a minimal ChatGPT browser extension prototype that can detect messages and preserve a selected reading anchor. Do not begin with the marketing website.
