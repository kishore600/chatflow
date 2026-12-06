// MV3 service worker. Holds no critical state: it may be suspended at any time. It
// (1) relays keyboard commands, (2) runs the desktop link (reconnects on every wake-up and
// on a one-minute alarm), and (3) tracks which tab desktop commands should go to.
// Page-level work always happens in content scripts.
import { DesktopLink, type WebSocketLike } from "./desktop-link";
import { createCommandRouter } from "./commands";
import { createTabTracker } from "./tab-tracker";
import { openBookmark } from "./open-bookmark";
import {
  KEYBOARD_COMMANDS,
  fail,
  isFromExtensionPage,
  parseContentResponse,
  type ContentResponse,
  type DesktopCommand,
  type LinkStatus,
} from "../shared/messages";
import { parseWorkerMessage, UI_ONLY_KINDS } from "../shared/worker-messages";
import { chromeLinkStore } from "../storage/desktop-link";
import { getBookmark, listBookmarks } from "../storage/bookmarks";
import { KEYS } from "../storage/keys";
import { loadSettings, onSettingsChanged } from "../shared/settings";

const ALARM = "chatflow-reconnect";
const SEND_TIMEOUT_MS = 4_000;

async function sendToTab(tabId: number, cmd: DesktopCommand): Promise<ContentResponse> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reply = await Promise.race([
      chrome.tabs.sendMessage(tabId, cmd),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), SEND_TIMEOUT_MS);
      }),
    ]);
    return parseContentResponse(reply) ?? fail("internal", "Unexpected reply from the page");
  } catch (e) {
    return (e as Error).message === "timeout" ? fail("timeout", "The page did not answer in time") : fail("not-attached", "ChatFlow isn't running in that tab");
  } finally {
    clearTimeout(timer);
  }
}

function broadcast(link: LinkStatus) {
  chrome.runtime.sendMessage({ kind: "link-state", link }).catch(() => undefined);
}

// Conversation titles go to the desktop only if the user opted in. Cached so STATUS events stay
// synchronous; false (withheld) until the stored setting has been read.
let shareTitles = false;
void loadSettings().then((s) => {
  shareTitles = s.shareTitlesWithDesktop;
});
onSettingsChanged((s) => {
  if (s.shareTitlesWithDesktop === shareTitles) return;
  shareTitles = s.shareTitlesWithDesktop;
  if (link.isConnected()) void tracker.refreshAndEmit(); // push the new policy to the desktop now
});

const tracker = createTabTracker({ sendToTab, emit: (e) => link.sendEvent(e), shareTitles: () => shareTitles });

const route = createCommandRouter({
  resolveTarget: () => tracker.resolveTarget(),
  sendToTab,
  openBookmark: async (b) => {
    const tabId = await tracker.resolveTarget();
    await openBookmark(b, tabId);
  },
  shareTitles: async () => (await loadSettings()).shareTitlesWithDesktop,
});

/** Only a count goes out; the desktop asks with LIST_BOOKMARKS when the user opens its bookmarks view. */
async function sendBookmarkCount() {
  link.sendEvent({ type: "BOOKMARKS_CHANGED", count: (await listBookmarks()).length });
}

const link: DesktopLink = new DesktopLink({
  createSocket: (url) => new WebSocket(url) as unknown as WebSocketLike,
  store: chromeLinkStore,
  extensionVersion: chrome.runtime.getManifest().version,
  handleCommand: route,
  onStatusChange: broadcast,
  onConnected: () => {
    void tracker.refreshAndEmit();
    void sendBookmarkCount();
  },
});

// ---- registrations (must be synchronous at top level) ----------------------------

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason !== "install") return;
  void chrome.tabs.create({ url: chrome.runtime.getURL("onboarding.html") });
});

void chrome.alarms.create(ALARM, { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) link.ensureConnected();
});

chrome.commands.onCommand.addListener(async (name) => {
  const cmd = KEYBOARD_COMMANDS[name];
  if (!cmd) return;
  const tabId = await tracker.resolveTarget();
  if (tabId === null) return;
  await sendToTab(tabId, cmd);
});

chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  const msg = parseWorkerMessage(raw);
  if (!msg) return false;

  if (msg.kind === "content-report") {
    // Only our own content scripts (which always have a tab) may report.
    if (sender.tab?.id === undefined || isFromExtensionPage(sender)) return false;
    tracker.noteReport(sender.tab.id, sender.tab.active === true, msg.reason, msg.status, msg.readingKey);
    return false;
  }

  if (!UI_ONLY_KINDS.has(msg.kind) || !isFromExtensionPage(sender)) return false;
  void (async () => {
    switch (msg.kind) {
      case "link-status":
        return link.getStatus();
      case "link-pair":
        return link.pair(msg.code);
      case "link-unpair":
        await link.unpair();
        return { ok: true };
      case "open-bookmark": {
        const bookmark = await getBookmark(msg.bookmarkId);
        if (!bookmark) return { ok: false, reason: "not-found" };
        await route({ type: "JUMP_TO_BOOKMARK", bookmarkId: bookmark.id });
        return { ok: true };
      }
      default:
        return null;
    }
  })().then(sendResponse, () => sendResponse(null));
  return true;
});

chrome.tabs.onActivated.addListener(({ tabId }) => void tracker.activate(tabId));
chrome.tabs.onRemoved.addListener((tabId) => tracker.tabRemoved(tabId));
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === "complete") tracker.tabLoaded(tabId);
});
chrome.windows.onFocusChanged.addListener((windowId) => void tracker.windowFocused(windowId));

let bookmarkTimer: ReturnType<typeof setTimeout> | undefined;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes[KEYS.bookmarks]) {
    clearTimeout(bookmarkTimer);
    bookmarkTimer = setTimeout(() => void sendBookmarkCount(), 150);
  }
  if (KEYS.desktopLink in changes) void link.syncFromStorage();
});

void link.init();
