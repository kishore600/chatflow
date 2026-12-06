import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { PanelApp } from "./PanelApp";
import { createMockBridge, type MockHandle } from "./mock-bridge";
import { applyTheme } from "./hooks";
import { act, byLabel, byText, click, createElement, flush, keydown, mount, type Mounted, type, } from "./test-utils";

let m: Mounted | null = null;
afterEach(async () => {
  await m?.unmount();
  m = null;
  window.location.hash = "";
  vi.useRealTimers();
});

const renderApp = async (h: MockHandle) => (m = await mount(createElement(App, { bridge: h.bridge })));
const renderPanel = async (h: MockHandle) => (m = await mount(createElement(PanelApp, { bridge: h.bridge })));
const text = () => m!.container.textContent ?? "";
const q = <T extends Element = HTMLElement>(sel: string) => m!.container.querySelector<T>(sel);

describe("onboarding", () => {
  it("walks through every step, allows skipping pairing, and completes", async () => {
    const h = createMockBridge({ connected: false, onboardingComplete: false });
    await renderApp(h);
    expect(text()).toContain("Welcome to ChatFlow");
    expect(text()).toContain("Step 1 of 9");
    expect(byText(m!.container, "button", "Back")!.hasAttribute("disabled")).toBe(true);

    const next = () => click(byText(m!.container, "button", /^(Next|Skip for now|Finish)$/));
    await next();
    expect(text()).toContain("No API keys needed");
    expect(text()).toMatch(/never ask for either/);
    await next();
    expect(text()).toContain("Install the Chrome extension");
    expect(text()).toContain("chrome://extensions");
    await next();
    expect(text()).toContain("Pair with this app");
    expect(byText(m!.container, "button", "Skip for now")).not.toBeNull();
    expect(byText(m!.container, "button", "Pair extension")).not.toBeNull();
    await next(); // skip
    expect(text()).toContain("Open a supported AI site");
    await next();
    expect(text()).toContain("Confirm what ChatFlow sees");
    expect(text()).toContain("isn't connected yet");
    await click(byText(m!.container, "button", "Back"));
    expect(text()).toContain("Open a supported AI site");
    await next();
    await next();
    expect(text()).toContain("Reading Lock");
    await next();
    expect(text()).toContain("Jump between questions");
    await next();
    expect(text()).toContain("Your data and permissions");
    expect(text()).toContain("Step 9 of 9");
    expect(h.state().settings.onboardingComplete).toBe(false);
    await next(); // Finish
    expect(h.state().settings.onboardingComplete).toBe(true);
    expect(text()).toContain("Overview");
    expect(q("input[type=password]")).toBeNull();
  });

  it("shows the live detected platform", async () => {
    const h = createMockBridge({ connected: true, onboardingComplete: false });
    await renderApp(h);
    for (let i = 0; i < 5; i++) await click(byText(m!.container, "button", /^(Next|Skip for now)$/));
    expect(text()).toContain("ChatGPT detected");
    await act(async () => h.patchTab({ platform: "claude" }));
    expect(text()).toContain("Claude detected");
  });
});

describe("pairing", () => {
  it("shows the code as XXXX-XXXX-XXXX, counts down, and reports success", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const h = createMockBridge({ connected: false });
    await renderApp(h);
    expect(text()).toContain("Pair the Chrome extension");
    await click(byText(m!.container, "button", "Pair extension"));
    const code = q(".pair-code")!.textContent!;
    expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(text()).toContain("Expires in 5:00");
    expect(text()).toContain("Connect desktop");
    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    expect(text()).toContain("Expires in 3:59");
    await act(async () => {
      vi.advanceTimersByTime(5 * 60_000);
    });
    expect(text()).toContain("This code has expired");
    expect(byText(m!.container, "button", "New code")).not.toBeNull();
    await click(byText(m!.container, "button", "New code"));
    expect(text()).toContain("Expires in");
    await act(async () => h.failPairing());
    expect(text()).toContain("Code didn't match");
    await act(async () => h.completePairing());
    expect(text()).toContain("Extension paired");
    expect(text()).toContain("Paired with Chrome on this Mac");
    expect(text()).toContain("Paired devices");
    expect(text()).toContain("Chrome on this Mac");
  });

  it("cancels a pairing code", async () => {
    const h = createMockBridge({ connected: false });
    await renderApp(h);
    await click(byText(m!.container, "button", "Pair extension"));
    await click(byText(m!.container, "button", "Cancel"));
    expect(h.calls.map((c) => c.name)).toContain("cancelPairing");
    expect(q(".pair-code")).toBeNull();
  });

  it("unpairs only after confirmation", async () => {
    const h = createMockBridge();
    await renderApp(h);
    await click(byLabel(m!.container, "Unpair Chrome on this Mac"));
    expect(h.calls.some((c) => c.name === "unpairDevice")).toBe(false);
    const group = byLabel(m!.container, "Unpair Chrome on this Mac")!;
    await click(byText(group, "button", "Unpair"));
    expect(h.calls.some((c) => c.name === "unpairDevice")).toBe(true);
    expect(h.state().devices).toHaveLength(0);
  });
});

describe("main window navigation", () => {
  it("opens the section named in the URL hash", async () => {
    window.location.hash = "#bookmarks";
    const h = createMockBridge();
    await renderApp(h);
    expect(q("h2")!.textContent).toBe("Bookmarks");
    await act(async () => {
      window.location.hash = "#settings";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(q("h2")!.textContent).toBe("Settings");
    expect(q('[aria-current="page"]')!.textContent).toContain("Settings");
  });

  it("shows not-connected states in tab sections", async () => {
    window.location.hash = "#active-tab";
    const h = createMockBridge({ connected: false });
    await renderApp(h);
    expect(text()).toContain("Not connected");
    window.location.hash = "#navigator";
    await act(async () => window.dispatchEvent(new HashChangeEvent("hashchange")));
    expect(text()).toContain("Not connected");
    await act(async () => h.connect());
    await act(async () => h.patchTab({ platform: null }));
    expect(text()).toContain("No supported tab");
  });
});

describe("active tab", () => {
  it("switches reading mode via SET_READING_MODE with exactly one active", async () => {
    window.location.hash = "#active-tab";
    const h = createMockBridge();
    await renderApp(h);
    const radios = () => [...m!.container.querySelectorAll('[role="radio"]')];
    expect(radios().filter((r) => r.getAttribute("aria-checked") === "true")).toHaveLength(1);
    await click(byText(m!.container, '[role="radio"]', "Follow Latest"));
    expect(h.commands).toContainEqual({ type: "SET_READING_MODE", mode: "follow" });
    const on = radios().filter((r) => r.getAttribute("aria-checked") === "true");
    expect(on).toHaveLength(1);
    expect(on[0]!.textContent).toBe("Follow Latest");
    await click(byText(m!.container, '[role="radio"]', "Manual"));
    expect(h.commands.at(-1)).toEqual({ type: "SET_READING_MODE", mode: "manual" });
  });

  it("highlights Jump to latest when follow is paused and sends commands", async () => {
    window.location.hash = "#active-tab";
    const h = createMockBridge();
    await renderApp(h);
    const jump = () => byText(m!.container, "button", "Jump to latest")!;
    expect(jump().className).not.toContain("btn-primary");
    await act(async () => h.patchTab({ mode: "follow", followPaused: true }));
    expect(jump().className).toContain("btn-primary");
    await click(jump());
    expect(h.commands.at(-1)).toEqual({ type: "JUMP_TO_LATEST" });
    await click(byText(m!.container, "button", "Next question"));
    await click(byText(m!.container, "button", "Focus the site's message box"));
    expect(h.commands.map((c) => c.type)).toEqual(["JUMP_TO_LATEST", "NEXT_QUESTION", "FOCUS_COMPOSER"]);
    expect(text()).toContain("never types or sends messages");
  });

  it("shows an inline error when a command fails", async () => {
    window.location.hash = "#active-tab";
    const h = createMockBridge();
    await renderApp(h);
    const original = h.bridge.sendCommand;
    h.bridge.sendCommand = async () => ({ ok: false, error: { code: "no-supported-tab", message: "x" } });
    await click(byText(m!.container, "button", "Next question"));
    expect(q('[role="alert"]')!.textContent).toContain("No supported tab is active in Chrome");
    h.bridge.sendCommand = original;
    await click(byText(m!.container, "button", "Next question"));
    expect(q('[role="alert"]')).toBeNull();
  });
});

describe("navigator", () => {
  it("lists questions, filters by search, and jumps on click", async () => {
    window.location.hash = "#navigator";
    const h = createMockBridge({ questions: 6 });
    await renderApp(h);
    const options = () => [...m!.container.querySelectorAll('[role="option"]')];
    expect(options()).toHaveLength(6);
    expect(options().filter((o) => o.getAttribute("aria-selected") === "true")).toHaveLength(1);
    expect(options()[5]!.getAttribute("aria-current")).toBe("true");

    await type(q<HTMLInputElement>('input[type="search"]')!, "debounce");
    expect(options()).toHaveLength(1);
    expect(options()[0]!.textContent).toContain("debounce");
    await type(q<HTMLInputElement>('input[type="search"]')!, "zzzz");
    expect(text()).toContain("No questions match");
    await type(q<HTMLInputElement>('input[type="search"]')!, "");

    await click(options()[2]!);
    expect(h.commands.at(-1)).toEqual({ type: "JUMP_TO_MESSAGE", messageKey: "q-2" });
    expect(options()[2]!.getAttribute("aria-current")).toBe("true");
  });

  it("supports keyboard selection in the listbox", async () => {
    window.location.hash = "#navigator";
    const h = createMockBridge({ questions: 4 });
    await renderApp(h);
    const list = q('[role="listbox"]')!;
    await keydown(list, { key: "ArrowDown" });
    await keydown(list, { key: "ArrowDown" });
    await keydown(list, { key: "Enter" });
    expect(h.commands.at(-1)).toEqual({ type: "JUMP_TO_MESSAGE", messageKey: "q-2" });
  });

  it("refreshes when the question count changes", async () => {
    window.location.hash = "#navigator";
    const h = createMockBridge({ questions: 3 });
    await renderApp(h);
    expect(m!.container.querySelectorAll('[role="option"]')).toHaveLength(3);
    await act(async () => h.patchTab({ questionCount: 5 }));
    await flush();
    expect(m!.container.querySelectorAll('[role="option"]')).toHaveLength(5);
  });
});

describe("bookmarks", () => {
  beforeEach(() => {
    window.location.hash = "#bookmarks";
  });

  it("groups by platform and conversation and searches", async () => {
    const h = createMockBridge();
    await renderApp(h);
    expect(m!.container.querySelectorAll("section h3.group-h")).toHaveLength(2);
    expect(text()).toContain("Flexbox vs grid");
    await type(q<HTMLInputElement>('input[type="search"]')!, "pragma");
    expect(m!.container.querySelectorAll("section h3.group-h")).toHaveLength(1);
    expect(text()).toContain("SQLite pragma tips");
    expect(text()).not.toContain("Flexbox vs grid");
  });

  it("deletes only after the confirm step", async () => {
    const h = createMockBridge();
    await renderApp(h);
    await click(byLabel(m!.container, "Delete Flexbox vs grid"));
    expect(h.commands.some((c) => c.type === "DELETE_BOOKMARK")).toBe(false);
    expect(text()).toContain("Delete this bookmark?");
    await click(byText(byLabel(m!.container, "Delete Flexbox vs grid")!, "button", "Cancel"));
    expect(h.commands.some((c) => c.type === "DELETE_BOOKMARK")).toBe(false);
    expect(text()).toContain("Flexbox vs grid");

    await click(byLabel(m!.container, "Delete Flexbox vs grid"));
    await click(byText(byLabel(m!.container, "Delete Flexbox vs grid")!, "button", "Delete"));
    expect(h.commands).toContainEqual({ type: "DELETE_BOOKMARK", bookmarkId: "b1" });
    expect(text()).not.toContain("Flexbox vs grid");
  });

  it("edits title and note with UPDATE_BOOKMARK and jumps", async () => {
    const h = createMockBridge();
    await renderApp(h);
    await click(byLabel(m!.container, "Edit Flexbox vs grid"));
    await type(q<HTMLInputElement>('input[type="text"]')!, "Layout notes");
    await type(q<HTMLTextAreaElement>("textarea")!, "new note");
    await click(byText(m!.container, "button", "Save"));
    expect(h.commands).toContainEqual({ type: "UPDATE_BOOKMARK", bookmarkId: "b1", title: "Layout notes", note: "new note" });
    expect(text()).toContain("Layout notes");
    await click(byLabel(m!.container, "Jump to Layout notes"));
    expect(h.commands.at(-1)).toEqual({ type: "JUMP_TO_BOOKMARK", bookmarkId: "b1" });
  });

  it("asks the extension for the list when opened and keeps nothing in desktop state", async () => {
    const h = createMockBridge();
    await renderApp(h);
    expect(h.calls.filter((c) => c.name === "listBookmarks")).toHaveLength(1);
    expect(h.state()).not.toHaveProperty("bookmarks");
    expect(JSON.stringify(h.state())).not.toContain("Flexbox vs grid");
    expect(text()).toContain("Flexbox vs grid");
  });

  it("re-fetches after the extension reports a change, and on Refresh", async () => {
    const h = createMockBridge();
    await renderApp(h);
    const before = h.calls.filter((c) => c.name === "listBookmarks").length;
    await act(async () => {
      h.bookmarks().push({ id: "b9", kind: "question", platform: "gemini", conversationKey: "g1", messageKey: "m9", title: "From elsewhere", createdAt: Date.now() });
      h.patch({ bookmarkCount: h.bookmarks().length, bookmarksRevision: h.state().bookmarksRevision + 1 });
    });
    await flush();
    expect(h.calls.filter((c) => c.name === "listBookmarks").length).toBe(before + 1);
    expect(text()).toContain("From elsewhere");
    await click(byText(m!.container, "button", "Refresh"));
    expect(h.calls.filter((c) => c.name === "listBookmarks").length).toBe(before + 2);
  });

  it("drops the list and explains when the extension is not connected", async () => {
    const h = createMockBridge();
    await renderApp(h);
    await act(async () => h.disconnect());
    expect(text()).toContain("Connect it to see, jump to, edit, or delete");
    expect(text()).not.toContain("Flexbox vs grid");
    expect(byText(m!.container, "button", "Refresh")!.hasAttribute("disabled")).toBe(true);
  });
});

describe("settings", () => {
  beforeEach(() => {
    window.location.hash = "#settings";
  });

  it("toggles settings and applies the theme to <html>", async () => {
    const h = createMockBridge();
    await renderApp(h);
    await click(byText(m!.container, '[role="radio"]', "Dark"));
    expect(h.state().settings.theme).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    await click(byText(m!.container, '[role="radio"]', "System"));
    expect(document.documentElement.dataset.theme).toBe("system");
    const sw = byLabel(m!.container, "x") ?? m!.container.querySelector<HTMLButtonElement>('[role="switch"]')!;
    await click(sw);
    expect(h.state().settings.panelVisible).toBe(false);
    applyTheme("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("records a shortcut from a key combo and calls setShortcut", async () => {
    const h = createMockBridge();
    await renderApp(h);
    await click(byLabel(m!.container, "Record new shortcut for Toggle Reading Lock"));
    const btn = byLabel(m!.container, /Press the new shortcut for Toggle Reading Lock/)!;
    await keydown(btn, { key: "Alt", altKey: true });
    expect(text()).toContain("Now press a key");
    await keydown(btn, { key: "a", code: "KeyA" });
    expect(text()).toContain("Include Ctrl, Alt or Command");
    await keydown(btn, { key: "å", code: "KeyK", altKey: true, shiftKey: true });
    expect(h.calls).toContainEqual({ name: "setShortcut", args: ["toggle-reading-lock", "Alt+Shift+K"] });
    expect(h.state().shortcuts.find((s) => s.action === "toggle-reading-lock")!.accelerator).toBe("Alt+Shift+K");
    expect(text()).toContain("Option + Shift + K");
  });

  it("cancels recording on Escape and shows conflicts", async () => {
    const h = createMockBridge({ conflictingAccelerators: ["Alt+Shift+K"] });
    await renderApp(h);
    await click(byLabel(m!.container, "Record new shortcut for Jump to latest"));
    await keydown(byLabel(m!.container, /Press the new shortcut for Jump to latest/)!, { key: "Escape", code: "Escape" });
    expect(h.calls.some((c) => c.name === "setShortcut")).toBe(false);
    await click(byLabel(m!.container, "Record new shortcut for Jump to latest"));
    await keydown(byLabel(m!.container, /Press the new shortcut for Jump to latest/)!, { key: "K", code: "KeyK", altKey: true, shiftKey: true });
    expect(text()).toContain("Another application is using this shortcut.");
    await click(byText(m!.container, "button", "Reset to defaults"));
    expect(h.calls.some((c) => c.name === "resetShortcuts")).toBe(true);
    expect(text()).not.toContain("Another application is using this shortcut.");
  });

  it("requires two steps to delete all data", async () => {
    const h = createMockBridge();
    await renderApp(h);
    await click(byText(m!.container, "button", "Delete all data…"));
    expect(h.calls.some((c) => c.name === "deleteAllData")).toBe(false);
    expect(text()).toContain("unpairs the Chrome extension");
    await click(byText(m!.container, "button", "Yes, delete everything"));
    expect(h.calls.some((c) => c.name === "deleteAllData")).toBe(true);
  });
});

describe("help and diagnostics", () => {
  it("renders diagnostics and copies them", async () => {
    window.location.hash = "#help";
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const h = createMockBridge();
    await renderApp(h);
    expect(text()).toContain("45.0.0-mock");
    expect(text()).toContain("chrome://extensions");
    expect(text()).toContain("never asks for AI API keys");
    await click(byText(m!.container, "button", "Copy diagnostics"));
    expect(writeText).toHaveBeenCalledOnce();
    expect(JSON.parse(writeText.mock.calls[0]![0] as string).appVersion).toBe("0.1.0-mock");
    expect(text()).toContain("Diagnostics copied");
  });

  it("lists all four sites as supported and says live selectors need manual checks", async () => {
    window.location.hash = "#help";
    await renderApp(createMockBridge());
    const rows = [...m!.container.querySelectorAll("table tbody tr")].map((r) => r.textContent ?? "");
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r).toContain("Supported");
    expect(text()).not.toContain("Planned");
    expect(text()).not.toContain("first release target");
    expect(text()).toContain("need manual checking");
    expect(text()).toContain("Encrypted with the system keychain");
  });
});

describe("floating panel", () => {
  it("renders the expanded panel with controls", async () => {
    const h = createMockBridge();
    await renderPanel(h);
    expect(q(".panel")).not.toBeNull();
    expect(q(".pill")).toBeNull();
    expect(text()).toContain("ChatGPT");
    expect(text()).toContain("Frontend questions");
    expect(q(".panel-head")).not.toBeNull();
    expect(q("[autofocus]")).toBeNull();
    await click(byText(m!.container, '[role="radio"]', "Follow Latest"));
    expect(h.commands.at(-1)).toEqual({ type: "SET_READING_MODE", mode: "follow" });
    await click(byLabel(m!.container, "Previous question"));
    await click(byLabel(m!.container, "Toggle in-page navigator"));
    await click(byLabel(m!.container, "Bookmark current"));
    expect(h.commands.map((c) => c.type)).toEqual(["SET_READING_MODE", "PREVIOUS_QUESTION", "TOGGLE_NAVIGATOR", "BOOKMARK_CURRENT"]);
    await click(byLabel(m!.container, "Open main window"));
    await click(byLabel(m!.container, "Hide panel"));
    await click(byLabel(m!.container, "Collapse panel"));
    expect(h.calls.map((c) => c.name)).toEqual(expect.arrayContaining(["openMainWindow", "panel.hide", "panel.setCollapsed"]));
    expect(h.state().settings.panelCollapsed).toBe(true);
  });

  it("renders the collapsed pill and expands on click", async () => {
    const h = createMockBridge();
    await act(async () => {
      await h.bridge.panel.setCollapsed(true);
    });
    await renderPanel(h);
    expect(q(".pill")).not.toBeNull();
    expect(q(".panel")).toBeNull();
    expect(q('[role="radiogroup"]')).toBeNull();
    expect(text()).toContain("ChatGPT");
    expect(text()).toContain("Reading Lock");
    await click(q(".pill-btn"));
    expect(h.calls).toContainEqual({ name: "panel.setCollapsed", args: [false] });
    expect(q(".panel")).not.toBeNull();
  });

  it("shows a hint and a Pair button when not connected", async () => {
    const h = createMockBridge({ connected: false });
    await renderPanel(h);
    expect(text()).toContain("Not connected");
    expect(text()).toContain("Pair the Chrome extension");
    await click(byText(m!.container, "button", "Pair"));
    expect(h.calls).toContainEqual({ name: "openMainWindow", args: ["overview"] });
  });

  it("shows a hint when no supported tab is active", async () => {
    const h = createMockBridge();
    await act(async () => h.patchTab({ platform: null }));
    await renderPanel(h);
    expect(text()).toContain("No supported tab");
    expect(byText(m!.container, "button", "Pair")).toBeNull();
  });
});
