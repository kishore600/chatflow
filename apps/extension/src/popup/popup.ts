import { PLATFORM_NAMES, type ReadingMode } from "@chatflow/shared-types";
import type { ActiveTabStatus, ContentResponse, DesktopCommand } from "../shared/messages";
import { asActiveTabStatus, parseContentResponse } from "../shared/messages";
import { loadSettings, saveSettings } from "../shared/settings";
import { applyTheme, createPairForm, describeLink, watchLink } from "../ui/common";
import { isSupportedPageUrl } from "../adapters/origins";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function activeTabId(): Promise<number | undefined> {
  return (await activeTab())?.id;
}

async function send(cmd: DesktopCommand): Promise<ContentResponse | null> {
  const id = await activeTabId();
  if (id === undefined) return null;
  try {
    return parseContentResponse(await chrome.tabs.sendMessage(id, cmd));
  } catch {
    return null;
  }
}

function statusOf(res: ContentResponse | null): ActiveTabStatus | null {
  if (!res?.ok) return null;
  return asActiveTabStatus(res.payload);
}

let lastStatus: ActiveTabStatus | null = null;

function render(status: ActiveTabStatus | null) {
  lastStatus = status;
  const statusEl = $("#status");
  const controls = $("#controls");
  const unsupported = $("#unsupported");

  $("#stale").hidden = true;
  if (!status?.platform) {
    statusEl.textContent = "Not on a supported site";
    statusEl.className = "status";
    controls.hidden = true;
    unsupported.hidden = false;
    return;
  }

  const name = PLATFORM_NAMES[status.platform];
  const ok = status.attached && status.adapterStatus !== "unsupported";
  statusEl.textContent = ok
    ? `${name} · ${status.questionCount} question${status.questionCount === 1 ? "" : "s"}`
    : `${name} · no conversation detected`;
  statusEl.className = status.adapterStatus === "ready" ? "status" : "status warn";
  statusEl.title = status.issues.join("\n");
  controls.hidden = false;
  unsupported.hidden = ok;

  for (const b of document.querySelectorAll<HTMLButtonElement>(".modes button")) {
    b.setAttribute("aria-pressed", String(b.dataset.mode === status.mode));
    b.disabled = !ok;
  }
  for (const id of ["#latest", "#bookmark"]) $<HTMLButtonElement>(id).disabled = !ok;
  $<HTMLButtonElement>("#composer").disabled = status.adapterStatus === "unsupported";
}

async function run(cmd: DesktopCommand, doneText?: string) {
  const res = await send(cmd);
  const status = statusOf(res);
  if (status) render(status);
  $("#action-result").textContent = res && !res.ok ? res.error.message : (doneText ?? "");
}

async function main() {
  const settings = await loadSettings();
  applyTheme(settings.theme);
  const showNav = $<HTMLInputElement>("#show-nav");
  showNav.checked = settings.showInPageNavigator;
  showNav.addEventListener("change", () => void saveSettings({ showInPageNavigator: showNav.checked }));

  for (const b of document.querySelectorAll<HTMLButtonElement>(".modes button")) {
    b.addEventListener("click", () => void run({ type: "SET_READING_MODE", mode: b.dataset.mode as ReadingMode }));
  }
  $("#latest").addEventListener("click", () => void run({ type: "JUMP_TO_LATEST" }));
  $("#navigator").addEventListener("click", () => void run({ type: "TOGGLE_NAVIGATOR" }));
  $("#bookmark").addEventListener("click", async () => {
    const res = await send({ type: "BOOKMARK_CURRENT" });
    $("#action-result").textContent = res?.ok ? "Bookmark saved." : (res?.error.message ?? "Could not bookmark.");
  });
  $("#composer").addEventListener("click", async () => {
    const res = await send({ type: "FOCUS_COMPOSER" });
    $("#action-result").textContent = res?.ok ? "Message box focused." : (res?.error.message ?? "Could not find the message box.");
    if (res?.ok) window.close();
  });
  $("#open-options").addEventListener("click", (e) => {
    e.preventDefault();
    void chrome.runtime.openOptionsPage();
  });

  // Desktop row
  const pairHost = $("#pair-host");
  const connect = $<HTMLButtonElement>("#connect-desktop");
  let paired = false;
  watchLink((s) => {
    $("#desktop-status").textContent = describeLink(s);
    paired = s.state !== "unpaired";
    connect.hidden = paired;
    if (paired) pairHost.hidden = true;
  });
  connect.addEventListener("click", () => {
    if (!pairHost.firstChild) pairHost.append(createPairForm());
    pairHost.hidden = !pairHost.hidden;
    pairHost.querySelector("input")?.focus();
  });

  const status = statusOf(await send({ type: "GET_STATUS" }));
  render(status);
  // A supported site whose tab has no ChatFlow running: it was open when ChatFlow was installed,
  // updated or reloaded, and Chrome only starts content scripts when a page loads.
  const tab = await activeTab();
  if (!status && tab?.id !== undefined && isSupportedPageUrl(tab.url)) {
    $("#status").textContent = "Refresh to start ChatFlow";
    $("#unsupported").hidden = true;
    $("#stale").hidden = false;
    $("#refresh-tab").addEventListener("click", () => {
      void chrome.tabs.reload(tab.id!);
      window.close();
    });
  }
  void lastStatus;
}

void main();
