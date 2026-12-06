// MV3 service worker. Stateless by design: it may be suspended at any time, so it
// only forwards keyboard commands to the active tab's content script, which owns
// all page-level state and scroll operations.
import { KEYBOARD_COMMANDS } from "../shared/messages";

chrome.commands.onCommand.addListener(async (command) => {
  const message = KEYBOARD_COMMANDS[command];
  if (!message) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return;
  try {
    await chrome.tabs.sendMessage(tab.id, message);
  } catch {
    // No ChatFlow content script in this tab (unsupported site). Nothing to do.
  }
});
