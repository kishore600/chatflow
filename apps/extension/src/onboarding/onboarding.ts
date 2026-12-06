import { PLATFORM_NAMES } from "@chatflow/shared-types";
import { PLATFORM_ORIGINS } from "../adapters/origins";
import { loadSettings, saveSettings } from "../shared/settings";
import { applyTheme, createPairForm, describeLink, h, watchLink } from "../ui/common";

async function main() {
  applyTheme((await loadSettings()).theme);
  const app = document.getElementById("app")!;

  const linkStatus = h("p", { className: "hint", role: "status", "aria-live": "polite" });
  watchLink((s) => (linkStatus.textContent = describeLink(s)));

  const sites = h(
    "ul",
    null,
    ...(Object.keys(PLATFORM_ORIGINS) as (keyof typeof PLATFORM_ORIGINS)[]).map((id) =>
      h("li", null, h("a", { href: PLATFORM_ORIGINS[id], target: "_blank", rel: "noopener" }, `Open ${PLATFORM_NAMES[id]}`)),
    ),
  );

  const done = h("button", { type: "button", className: "primary" }, "Finish");
  const doneMsg = h("p", { className: "hint", role: "status", "aria-live": "polite" });
  done.addEventListener("click", async () => {
    await saveSettings({ onboardingComplete: true });
    doneMsg.textContent = "All set. You can close this tab; settings live in the extension's Options page.";
  });
  const skip = h("button", { type: "button" }, "Skip for now");
  skip.addEventListener("click", () => done.click());

  app.append(
    h("h1", null, "Welcome to ChatFlow"),
    h("p", { className: "hint" }, "Keep your place in long AI conversations."),
    h(
      "ol",
      { className: "steps" },
      h("li", null, h("strong", null, "No API keys needed. "), "ChatFlow never asks for your AI account password, API key or cookies."),
      h("li", null, h("strong", null, "Extension installed ✓. "), "Pin ChatFlow from Chrome's puzzle-piece menu for quick access to the popup."),
      h("li", null, h("strong", null, "Optional: pair the desktop app. "), "Click Pair in the ChatFlow desktop app, then enter the code.", createPairForm(), linkStatus),
      h("li", null, h("strong", null, "Open a supported site. "), "ChatFlow works on these sites only and requests no other access.", sites),
      h("li", null, h("strong", null, "Reading Lock. "), "Open a conversation, press ", h("kbd", null, "Alt+Shift+L"), " (or choose Reading Lock in the popup). Your place stays put while answers stream in or the page reflows."),
      h("li", null, h("strong", null, "Navigation. "), h("kbd", null, "Alt+Shift+N"), " shows the question navigator; ", h("kbd", null, "Alt+Shift+↑/↓"), " move between questions; ", h("kbd", null, "Alt+Shift+J"), " jumps to the latest answer; ", h("kbd", null, "Alt+Shift+B"), " bookmarks where you are."),
      h("li", null, h("strong", null, "Ask in place. "), "Select text in an answer and choose Ask about this (or press ", h("kbd", null, "Alt+Shift+A"), "). ChatFlow quotes it in the chat box and holds your place while the answer arrives; Read takes you to it and ", h("kbd", null, "Alt+Shift+Backspace"), " brings you back."),
      h("li", null, h("strong", null, "Local data & permissions. "), "Settings, bookmarks and history stay in this browser. You can export or delete them any time in Options. ChatFlow never sends a message for you: you always press Send."),
    ),
    h("div", { className: "row" }, done, skip, h("a", { href: "options.html" }, "Open options")),
    doneMsg,
  );
}

void main();
