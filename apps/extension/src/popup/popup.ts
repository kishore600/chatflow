import type { ReadingMode } from "@chatflow/shared-types";
import type { ContentCommand, ContentStatus } from "../shared/messages";
import { loadSettings, saveSettings } from "../shared/settings";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

async function activeTabId(): Promise<number | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

async function send(cmd: ContentCommand): Promise<ContentStatus | null> {
  const id = await activeTabId();
  if (id === undefined) return null;
  try {
    return ((await chrome.tabs.sendMessage(id, cmd)) as ContentStatus | undefined) ?? null;
  } catch {
    return null;
  }
}

function render(status: ContentStatus | null) {
  const statusEl = $("#status");
  const controls = $("#controls");
  const unsupported = $("#unsupported");

  if (!status) {
    statusEl.textContent = "Not on a supported site";
    statusEl.className = "status";
    controls.hidden = true;
    unsupported.hidden = false;
    return;
  }

  const ok = status.attached && status.adapterStatus !== "unsupported";
  statusEl.textContent = ok
    ? `ChatGPT · ${status.questionCount} question${status.questionCount === 1 ? "" : "s"}`
    : "ChatGPT · no conversation detected";
  statusEl.className = status.adapterStatus === "ready" ? "status" : "status warn";
  statusEl.title = status.issues.join("\n");
  controls.hidden = false;
  unsupported.hidden = ok;

  for (const b of document.querySelectorAll<HTMLButtonElement>(".modes button")) {
    b.setAttribute("aria-pressed", String(b.dataset.mode === status.mode));
    b.disabled = !ok;
  }
  $<HTMLButtonElement>("#latest").disabled = !ok;
}

async function main() {
  const settings = await loadSettings();
  const showNav = $<HTMLInputElement>("#show-nav");
  showNav.checked = settings.showInPageNavigator;
  showNav.addEventListener("change", () => void saveSettings({ showInPageNavigator: showNav.checked }));

  for (const b of document.querySelectorAll<HTMLButtonElement>(".modes button")) {
    b.addEventListener("click", async () => {
      render(await send({ type: "SET_READING_MODE", mode: b.dataset.mode as ReadingMode }));
    });
  }
  $("#latest").addEventListener("click", async () => render(await send({ type: "JUMP_TO_LATEST" })));
  $("#navigator").addEventListener("click", async () => render(await send({ type: "TOGGLE_NAVIGATOR" })));

  render(await send({ type: "GET_STATUS" }));
}

void main();
