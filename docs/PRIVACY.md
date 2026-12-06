# ChatFlow Privacy

Status: draft. Source of truth: `SPEC.md` (sections 2, 8.3, 11, 12, 17). This document distills those sections; it does not replace them.

## Privacy statement (plain language, draft)

ChatFlow helps you move around long AI chat conversations in your browser. It does this by remembering where things are on the page, not what was said.

- **Your conversations stay on your computer.** ChatFlow does not send your chat text to us or to any other service.
- **You do not give ChatFlow any AI account details.** ChatFlow never asks for your password, API key, or session cookies, and it never reads them.
- **ChatFlow only runs on the AI websites it supports.** In the prototype that means `chatgpt.com` and `chat.openai.com`. It does nothing on other sites.
- **ChatFlow stores a small amount of navigation data locally.** This includes bookmarks you create, your settings, and simple identifiers that let it find questions and answers again. You can export or delete all of it at any time.
- **ChatFlow does not record your screen, your keystrokes, or your activity in the background.**
- **You do not need to pay for or set up any AI API key** for ChatFlow's core features to work.
- **If we add optional features that need to send data later, they will be off by default and will tell you exactly what is sent.**

## What is stored locally

Metadata only, enough for navigation and bookmarks:

| Item | Example | Notes |
|---|---|---|
| Message keys and ordinals | key `m_1842`, position 7 | Adapter-generated or provider message IDs, when the page exposes them |
| Conversation keys | platform + local key | Optional title only if the page provides one |
| Navigation labels | "How do I invert a map?" (first words) | Short, held in memory for the navigator. Not persisted unless required by a feature |
| Reading anchors | message key, block index, viewport offset, short text hash | The hash is truncated and used only to find a nearby block. The raw text is not kept |
| Bookmarks | bookmark ID, platform, conversation key, message key, optional note | You create these explicitly |
| Settings | reading mode, panel position, shortcuts, theme, privacy preferences | |
| Pairing data | pairing secret, short-lived session token (storage form is an open item) | Used only for the desktop companion link (see future rules below) |

Full conversation bodies are not stored by default. If local text search is ever added, it will be opt-in and the stored content will be described before it is enabled.

## What is never collected

- Credentials, passwords, authentication tokens, or session cookies.
- Full conversation bodies, by default.
- Screenshots or screen recordings, in the background or otherwise.
- Keystrokes, or any hidden keylogging.
- Page content from anything other than the supported AI site.
- Browsing history outside supported sites.
- Usage analytics. None are collected in the prototype.

## Engineering rules

1. **No network transmission of conversation content.** Nothing in the extension or the desktop companion may send message text, labels, or anchors off the machine.
2. **No provider API keys.** Core features must work with no AI API key present. Do not add code paths that call provider APIs.
3. **No credential access.** Never read cookies, `localStorage` auth values, or provider tokens. Do not export them.
4. **Minimal Chrome host permissions.** Host permissions are limited to `https://chatgpt.com/*` and `https://chat.openai.com/*` for the prototype. Adding a platform means adding its host, with a documented reason and a checklist entry (see `PLATFORM-COMPATIBILITY.md`).
5. **Hash, do not store, text.** Text fingerprints are short, truncated hashes used only for local lookup. Never persist raw message text for anchors. Treat a short hash as low-sensitivity, not as proof of anonymity, and keep it local.
6. **No automatic submission.** ChatFlow must never press send or submit a prompt.
7. **Local deletion and export.** Every local record must be covered by "delete all" and "export" features.
8. **Diagnostics exclude conversation text.** Logs, crash reports, and support bundles must not contain message bodies, labels, anchors' hashes, or page HTML. Log message keys only, and only when needed for debugging.
9. **Authoritative store per record.** Each record type has one owner (extension storage or desktop SQLite). Do not keep silent copies of conversation metadata in both places.
10. **Scoped observers.** Content scripts observe only the conversation container they need, never the full page, so they do not read unrelated content.

## Desktop companion link (SPEC section 8.3)

The desktop companion talks to the extension over a local WebSocket. Required rules:

- Bind only to `127.0.0.1`. Never listen on a LAN or public interface.
- Generate the pairing secret with a cryptographically secure random source. Require an explicit pairing step.
- Check the extension's identity where the transport exposes it. Reject unknown clients.
- After pairing, use a short-lived session token. Rotate or revoke pairing credentials on demand.
- Validate every message against a strict schema. Never accept file paths, shell commands, or code-execution requests.
- Rate-limit requests and close idle connections.
- Show a visible disconnect control in the companion.
- Send conversation text to the desktop only for a user-requested feature.
- Do not depend on a permanent service-worker connection; the content script owns immediate page actions.

Chrome Native Messaging may be evaluated later as an alternative. If chosen, its host registration, uninstall cleanup, and framing must be documented first.

## Future opt-in rules (sync and analytics)

These are not built. Any future feature must follow these rules before it ships:

- **Off by default.** The user turns it on explicitly, with a plain-language explanation of what leaves the machine.
- **No conversation contents in analytics.** Events carry feature usage counts only, never text, titles, or message keys.
- **Cloud sync is encrypted in transit and at rest**, and is user-controlled, with a working delete path.
- **Disclosure first.** Update this document, the in-app onboarding text, and the public privacy policy before release.
- **Revocable.** Turning the feature off stops transmission and offers deletion of what was sent.

## Open items

- Final privacy policy wording for the public release (SPEC section 17).
- Confirm the exact retention period for navigation labels in memory.
- Decide whether pairing secrets are stored in OS keychain or in encrypted local storage.
