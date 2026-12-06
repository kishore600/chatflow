# ChatFlow PRD

Source of truth: [SPEC.md](../SPEC.md). This doc distills it into a working requirements checklist. Related: [ARCHITECTURE.md](ARCHITECTURE.md), [UI-UX.md](UI-UX.md), [IMPLEMENTATION.md](IMPLEMENTATION.md), [PRIVACY.md](PRIVACY.md), [TESTING.md](TESTING.md), [PLATFORM-COMPATIBILITY.md](PLATFORM-COMPATIBILITY.md).

## 1. Problem

Long AI conversations in the browser (ChatGPT, Claude, Gemini, NotebookLM) are hard to read and navigate. When a user is reading an older answer and a new one streams in, the layout shifts and they lose their place. Finding an earlier question means manual scrolling. (SPEC §1)

Core promise: read an older answer, ask a follow-up, get a new answer, and return to the exact place without manual scrolling.

Tagline: *Stay in the conversation. Never lose your place.*

## 2. Users (SPEC §3)

- Developers using AI for coding and debugging.
- Researchers reading long technical explanations.
- Students learning with AI tools.
- Professionals who keep long conversations open all day.
- People who switch between multiple AI websites.

All use their existing Chrome tabs and existing logins.

## 3. Use cases (SPEC §3)

| ID | Name | Summary | Phase |
|---|---|---|---|
| A | Keep reading while a new answer arrives | Enable Reading Lock, ask a follow-up, layout shifts during streaming, anchor is preserved | P0 |
| B | Jump to an earlier question | Open navigator, pick a question, page scrolls to it, message is briefly highlighted | P0 |
| C | Floating desktop companion | Floating panel on Windows/macOS with Reading Lock, navigator and Jump to Latest via shortcuts | P1 |
| D | Switch between AI websites | Companion follows the active supported tab; controls apply to that tab only | P1 (needs >1 adapter, P2) |

## 4. Goals and non-goals

### Goals (SPEC §2.1)
1. Preserve reading position as content changes.
2. Jump to any detected user question or assistant answer.
3. Compact floating companion available from anywhere.
4. Keep existing Chrome tabs and logins.
5. Windows and macOS.
6. No AI provider or embedding API keys for core features.
7. Preferences and bookmarks local by default.
8. Graceful fallbacks when a site changes structure.
9. Secure, transparent browser integration.
10. Extension and desktop app each useful without the other.

### Non-goals for first release (SPEC §2.2)
- Sending prompts via provider private APIs; auto-submitting messages.
- Controlling arbitrary apps; native desktop AI apps (Claude Desktop, ChatGPT Desktop, Claude Code terminal).
- External-model summarization.
- Cloud sync, teams, billing.
- All Chromium browsers (Chrome only initially; Edge/Brave later, not claimed until tested).
- Background screenshots, keystroke capture, screen recording.

## 5. Reading modes (SPEC §6.4)

Exactly one is active at a time. Default is `manual` (`DEFAULT_SETTINGS`).

| Mode | Behavior |
|---|---|
| Reading Lock | Preserve current anchor while layout changes; never forces to latest; manual scroll takes priority; user can unlock anytime |
| Follow Latest | Follow newest assistant response while streaming; stops when user scrolls away; visible "Jump to latest" control |
| Manual | No automatic repositioning; navigation and bookmarks still available |

Position preference after navigation (SPEC §6.5): top, center, or comfortable offset (default; accounts for sticky headers).

## 6. Functional requirements

Priority key: **P0** = Phase 0/1 ChatGPT extension prototype/MVP; **P1** = desktop companion (SPEC Phase 2); **P2** = other adapters, bookmarks, productivity, release hardening, native (SPEC Phases 3-6).

### P0: ChatGPT extension prototype / MVP
- [ ] MV3 extension limited to ChatGPT host permissions only (SPEC §12.5).
- [ ] ChatGPT adapter: detect conversation, messages (user/assistant roles), scroll container, message boundaries, streaming state (SPEC §7.2, §10).
- [ ] Adapter reports `ready` / `degraded` / `unsupported` with diagnostics-safe issues; "not detected" state when parsing fails.
- [ ] Scroll engine: identify scroll container (not just `window.scrollY`), capture anchor (message + block + viewport offset), restore under Reading Lock (SPEC §7.1).
- [ ] Manual-scroll priority with idle timeout before corrections resume.
- [ ] Feedback-loop protection between observers and corrections.
- [ ] Fallback when anchor is missing: nearest surviving message, and tell the user (event `anchor-fallback` / `anchor-lost`).
- [ ] Follow Latest mode with pause on user scroll and a Jump to latest control.
- [ ] Manual mode.
- [ ] Question timeline: user questions in chronological order, no duplicates during streaming, selection survives rerender (SPEC §7.2).
- [ ] Navigation: jump to question/answer, previous/next question, jump to latest, brief destination highlight; never submits (SPEC §7.3).
- [ ] In-page navigator (can be disabled) with search over detected questions (SPEC §6.3).
- [ ] Minimal popup/settings: reading mode, position preference, navigator visibility, adapter status.
- [ ] Keyboard shortcuts for lock, navigator, jump latest, prev/next question (SPEC §13).
- [ ] Settings persisted locally (`UserSettings`).
- [ ] No full conversation bodies stored; anchors use only a short fingerprint (SPEC §11.2).

### P1: Desktop companion (Electron)
- [ ] Floating always-on-top panel: movable, resizable, collapsible, no focus stealing, remembers per-display position, recovers from monitor changes (SPEC §6.2).
- [ ] Main window sections: Overview, Active Browser Tab, Navigator, Bookmarks, Settings, Help and Diagnostics (SPEC §6.1).
- [ ] System tray (Windows) / menu bar (macOS).
- [ ] Global shortcuts with conflict reporting.
- [ ] Authenticated loopback WebSocket service, explicit pairing, revocable credentials (SPEC §8.3).
- [ ] Active-tab and adapter status display.
- [ ] Desktop controls the ChatGPT tab through the extension.
- [ ] Local preferences; launch at login; start minimized.
- [ ] Onboarding flow (SPEC §14).
- [ ] Optional: focus the provider's existing composer, never submit (SPEC §7.4).

### P2: Everything else
- [ ] Claude, Gemini, NotebookLM adapters, one at a time, each with fixtures and a passing suite (SPEC Phase 3).
- [ ] Bookmarks for question, response, or anchor; notes; search of local navigation metadata; reading history (SPEC §7.5, Phase 4).
- [ ] Local data export and deletion.
- [ ] Windows/macOS packaging, signing, notarization, updates, crash handling, multi-monitor tests (Phase 5).
- [ ] Perplexity and other Chromium browsers (later, verify first).
- [ ] Native app integrations via UIA / macOS Accessibility, each as a separate adapter (Phase 6).

## 7. Acceptance criteria (SPEC §15.2)

**Reading Lock**
- Same identifiable reading block stays at about the same viewport offset across supported layout changes.
- User can scroll manually without the engine fighting them.
- Unlocking stops restoration.
- Lost anchor is reported with a safe fallback.

**Navigator**
- Questions appear in chronological order; selecting one scrolls to the correct message.
- Active item updates as the user reads.
- No duplicates during streaming rerenders.

**Desktop companion (P1)**
- Runs on supported Windows and macOS; connects to the extension; accurate connection and adapter status.
- Floating panel can be moved, hidden, restored; shortcuts work or report conflicts.

**Privacy**
- No provider API keys; no credentials or cookies read; no conversation body sent externally by default; local data deletable.

No platform is "supported" without a passing adapter suite (SPEC §15.3). See [TESTING.md](TESTING.md).

## 8. Product boundary (SPEC §1)

ChatFlow is a navigation and productivity layer. It is not an AI model or chatbot, not a replacement for any provider site, needs no provider keys, does not bypass authentication or paywalls, and does not guarantee control of native desktop AI apps. Unsupported apps get a clear unsupported status. Do not add a backend or billing before they are needed.

## 9. Definition of done, first release (SPEC §19)

Windows and macOS builds install and launch; extension pairs with desktop; ChatGPT supported and tested; Reading Lock and manual-scroll priority work; previous-question navigation; floating companion and shortcuts work; bookmarks and settings persist; no API keys; privacy explanations; native limits stated; install, troubleshooting and release docs exist.
