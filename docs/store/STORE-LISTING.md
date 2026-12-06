# Chrome Web Store submission kit

Everything to paste into the Chrome Web Store Developer Dashboard for the ChatFlow extension 0.2.0. Fill the `[bracketed]` placeholders first.

| File | Use |
|---|---|
| `release/ChatFlow-extension-0.2.0-store.zip` | The package to upload (`pnpm package:extension:store`). Same code as the Load-unpacked zip, without the manifest `key` the store refuses |
| `docs/store/privacy-policy.html` | Privacy policy. Host it at a public URL and paste that URL in the Privacy tab |
| `docs/store/assets/screenshot-*.png` | Screenshots, 1280×800 (`node scripts/store-assets.mjs`) |
| `docs/store/assets/promo-small-440x280.png` | Small promo tile |
| `apps/extension/dist/icons/icon-128.png` | Store icon (128×128) |

## Steps

1. Register at <https://chrome.google.com/webstore/devconsole> (one-time US$5 fee, done by you).
2. **New item** → upload `release/ChatFlow-extension-0.2.0-store.zip`. The draft now has its permanent **item ID**. Send it to me (or follow "After the first upload" below) so the desktop app accepts the store build.
3. Fill the **Store listing**, **Privacy** and **Distribution** tabs from the sections below.
4. Host `privacy-policy.html` publicly (company website, GitHub Pages, Notion public page, ...) and paste the URL.
5. **Submit for review.** Review usually takes a few days; first submissions and broad host access can take longer.
6. Updates: bump `version` in `apps/extension/manifest/manifest.json` and `apps/extension/package.json`, run `pnpm package:extension:store`, upload the new zip on the item's **Package** tab, submit. Users update automatically.

## Store listing tab

**Name** (from the manifest): ChatFlow

**Summary** (from the manifest, max 132 characters):
Keep your place in long AI conversations: reading lock, follow latest, and a question navigator.

**Category:** Productivity → Tools (or Workflow & Planning)

**Language:** English

**Description:**

```
ChatFlow keeps your place in long AI chat conversations.

Long answers keep scrolling while you are still reading, and finding a question you asked twenty turns ago means scrolling through everything. ChatFlow fixes both.

• Question navigator: a small panel lists every question you asked in the conversation. Click one to jump straight to it, even in very long chats.
• Reading Lock: stay on the paragraph you are reading while the AI keeps writing below it.
• Follow latest: or let the page follow the newest text, and pause automatically when you scroll up.
• Ask in place: select a sentence in an answer and choose Ask about this (or press Alt+Shift+A). ChatFlow quotes it in the chat box for you to finish and send, holds your place while the answer arrives, and Back to your place (Alt+Shift+Backspace) returns you to it. Follow-ups are nested under the question they came from.
• Jump to latest: one click or Alt+Shift+J takes you back to the bottom.
• Bookmarks: save a spot in a conversation and come back to it later.
• Keyboard shortcuts: Alt+Shift+↑ / ↓ for previous and next question, Alt+Shift+L for Reading Lock, Alt+Shift+N to show or hide the panel.

Works on ChatGPT (chatgpt.com). Support for Claude, Gemini and NotebookLM is included as an early preview.

Private by design
• Your conversations never leave your computer. No servers, no accounts, no analytics.
• ChatFlow never asks for or reads passwords, cookies or API keys.
• It never sends anything. Ask in place only puts a quote in the chat box when you ask; you press Send.
• It runs only on the supported AI sites, and you can export or delete all of its data from the options page.

Optional desktop app: pair ChatFlow with its desktop companion for a floating question panel and global shortcuts. The link stays on your own computer (127.0.0.1).
```

Keep the "early preview" wording until each site passes the live checks in `docs/PLATFORM-COMPATIBILITY.md`. ChatGPT was checked on the live site on 2026-12-06 (question list and jumping, signed in and signed out); Reading Lock during a streaming answer on the signed-in layout is not yet verified there. Claude was checked on the live site on the same day (question list and jumping, signed in); streaming and Ask in place's quote are not yet verified there. Gemini was checked the same day on a short signed-in chat (conversation and messages found), and Ask in place's quote placement on signed-out Gemini (nothing sent).

**Support / homepage URL:** [support URL or contact email]

## Privacy tab

**Single purpose:**

```
ChatFlow helps people navigate long conversations on AI chat websites: it lists the questions in the open conversation so the user can jump to them, keeps the user's reading position steady while a long answer is being written, and lets the user ask about a passage without losing their place.
```

**Permission justifications:**

| Permission | Justification |
|---|---|
| `storage` | Saves the user's settings, the bookmarks they create, an optional list of recently read conversations (titles and counts, no message text), and links between a follow-up question and the paragraph it was about (identifiers only, no text) on the user's device. |
| `alarms` | A once-a-minute alarm that reconnects to the optional ChatFlow desktop app on 127.0.0.1 after Chrome suspends the service worker. Not used otherwise. |
| Host access (content script on chatgpt.com, chat.openai.com, claude.ai, gemini.google.com, notebooklm.google.com) | The question navigator and Reading Lock run inside the conversation page of these AI chat sites. ChatFlow needs to find the questions on the page and scroll to them. It does not run on any other site. |

**Remote code:** No, I am not using remote code. (All JavaScript is bundled in the package; there is no `eval`, no remote scripts.)

**Data usage:**

- Tick **Website content**. Explanation if asked: the first words of the user's questions are read on the page to label the question list, a short excerpt is saved when the user creates a bookmark, and a passage the user selects for Ask in place is quoted into the site's own chat box (or copied to the clipboard) at their request. Nothing leaves the device through ChatFlow; the user decides whether to send their message.
- Leave every other category unticked (no personally identifiable information, health, financial, authentication, personal communications, location, web history, user activity).
- Tick all three certifications:
  - I do not sell or transfer user data to third parties, outside of the approved use cases.
  - I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
  - I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** [public URL of docs/store/privacy-policy.html]

## Distribution tab

- **Payments:** Free.
- **Visibility:** pick one.
  - **Public:** anyone can find and install it.
  - **Unlisted:** only people with the link can install it. Good for a first release to testers.
  - **Private:** only users in your Google Workspace domain (or listed testers).
- **Regions:** all regions, unless you have a reason to limit them.

## After the first upload: the store's extension ID

The store gives the extension its own ID, different from the Load-unpacked ID `ommmehbihjnmmpinlplaelmjcnlhpiod`. The desktop app accepts connections only from IDs it knows, so until the store ID is added the store build works on its own but cannot pair with the desktop app.

1. Copy the item ID from the dashboard (32 letters a–p).
2. Add it to `ALLOWED_EXTENSION_IDS` in `packages/messaging/src/identity.ts`.
3. Rebuild and redistribute the desktop app (`pnpm package:mac`, `pnpm package:win`).
