import { PLATFORM_NAMES, type Bookmark, type ConversationRecord, type PlatformId, type UserSettings } from "@chatflow/shared-types";
import { listAdapterInfo } from "../adapters/registry";
import { loadSettings, onSettingsChanged, saveSettings } from "../shared/settings";
import { asActiveTabStatus, parseContentResponse, type ActiveTabStatus } from "../shared/messages";
import { deleteBookmark, listBookmarks, onBookmarksChanged, updateBookmark } from "../storage/bookmarks";
import { deleteAll, exportAll } from "../storage/data";
import { clearHistory, listHistory } from "../storage/history";
import { KEYS } from "../storage/keys";
import { applyTheme, createPairForm, describeLink, h, sendRuntime, watchLink } from "../ui/common";

const app = document.getElementById("app")!;

function section(id: string, title: string, ...body: (Node | null)[]): HTMLElement {
  return h("section", { id, "aria-labelledby": `${id}-h` }, h("h2", { id: `${id}-h` }, title), ...body);
}

/** Two-step confirm button: first click arms it, second click runs `action`. */
function confirmButton(label: string, confirmLabel: string, action: () => void | Promise<void>, className = "danger"): HTMLElement {
  const wrap = h("span", { className: "row" });
  const arm = h("button", { type: "button", className }, label);
  const yes = h("button", { type: "button", className }, confirmLabel);
  const no = h("button", { type: "button" }, "Cancel");
  const set = (armed: boolean) => {
    arm.hidden = armed;
    yes.hidden = no.hidden = !armed;
  };
  arm.addEventListener("click", () => {
    set(true);
    yes.focus();
  });
  no.addEventListener("click", () => {
    set(false);
    arm.focus();
  });
  yes.addEventListener("click", async () => {
    set(false);
    await action();
  });
  set(false);
  wrap.append(arm, yes, no);
  return wrap;
}

const fmtDate = (t: number) => new Date(t).toLocaleString();

// ---- Reading ------------------------------------------------------------------

function readingSection(s: UserSettings): HTMLElement {
  const select = <K extends keyof UserSettings>(key: K, id: string, label: string, options: [string, string][]) => {
    const el = h("select", { id }, ...options.map(([v, t]) => h("option", { value: v, selected: s[key] === v }, t)));
    el.addEventListener("change", () => void saveSettings({ [key]: el.value } as Partial<UserSettings>));
    return h("div", { className: "field" }, h("label", { htmlFor: id }, label), el);
  };
  const range = (key: "anchorThresholdPx" | "userScrollIdleMs", id: string, label: string, min: number, max: number, step: number, unit: string, hint: string) => {
    const out = h("output", { htmlFor: id }, `${s[key]} ${unit}`);
    const el = h("input", { id, type: "range", min, max, step, value: String(s[key]) });
    el.addEventListener("input", () => (out.textContent = `${el.value} ${unit}`));
    el.addEventListener("change", () => void saveSettings({ [key]: Number(el.value) }));
    return h("div", { className: "field" }, h("label", { htmlFor: id }, label), h("div", { className: "row" }, el, out), h("span", { className: "hint" }, hint));
  };
  const navToggle = h("input", { id: "show-nav", type: "checkbox", checked: s.showInPageNavigator });
  navToggle.addEventListener("change", () => void saveSettings({ showInPageNavigator: navToggle.checked }));

  return section(
    "reading",
    "Reading",
    select("readingMode", "mode", "Default reading mode", [
      ["manual", "Manual"],
      ["follow", "Follow Latest"],
      ["lock", "Reading Lock"],
    ]),
    range("anchorThresholdPx", "threshold", "Anchor sensitivity", 2, 24, 1, "px", "How far your reading position may drift before Reading Lock corrects it. Lower is stricter."),
    range("userScrollIdleMs", "idle", "Resume after scrolling stops", 100, 3000, 100, "ms", "How long to wait after you stop scrolling before Reading Lock resumes."),
    select("positionPreference", "position", "Where jumped-to messages land", [
      ["top", "Top"],
      ["center", "Center"],
      ["comfortable", "Comfortable (just below the top)"],
    ]),
    h("div", { className: "field inline" }, navToggle, h("label", { htmlFor: "show-nav" }, "Show the in-page navigator")),
    select("theme", "theme", "Theme", [
      ["system", "Match system"],
      ["light", "Light"],
      ["dark", "Dark"],
    ]),
  );
}

// ---- Keyboard shortcuts ---------------------------------------------------------

async function shortcutsSection(): Promise<HTMLElement> {
  const list = h("ul", { className: "list" });
  const commands = await chrome.commands.getAll();
  for (const c of commands) {
    if (c.name === "_execute_action") continue;
    list.append(
      h(
        "li",
        { className: "row", style: "justify-content: space-between" },
        h("span", null, c.description ?? c.name ?? ""),
        c.shortcut ? h("kbd", null, c.shortcut) : h("span", { className: "badge warn" }, "Not set"),
      ),
    );
  }
  list.append(
    h("li", { className: "row", style: "justify-content: space-between" }, h("span", null, "Previous / next question (on the page)"), h("span", null, h("kbd", null, "Alt+Shift+↑"), " ", h("kbd", null, "Alt+Shift+↓"))),
  );
  const open = h("button", { type: "button" }, "Change shortcuts in Chrome");
  open.addEventListener("click", () => void chrome.tabs.create({ url: "chrome://extensions/shortcuts" }));
  return section("shortcuts", "Keyboard shortcuts", list, h("div", { className: "row", style: "margin-top: 12px" }, open), h("p", { className: "hint" }, "Chrome lets you rebind or clear these. A shortcut shows as Not set if another extension already uses it."));
}

// ---- Desktop companion ----------------------------------------------------------

function desktopSection(s: UserSettings): HTMLElement {
  const status = h("p", { role: "status", "aria-live": "polite" });
  const pairHost = h("div", null, h("p", { className: "hint" }, "In the ChatFlow desktop app choose Pair to see a 12-character code (XXXX-XXXX-XXXX), then enter it here."), createPairForm());
  const unpairHost = h("div", null, confirmButton("Forget this desktop", "Yes, forget it", async () => void (await sendRuntime({ kind: "link-unpair" }))));
  watchLink((link) => {
    status.textContent = describeLink(link);
    pairHost.hidden = link.state !== "unpaired";
    unpairHost.hidden = link.state === "unpaired";
  });
  const titles = h("input", { id: "share-titles", type: "checkbox", checked: s.shareTitlesWithDesktop });
  titles.addEventListener("change", () => void saveSettings({ shareTitlesWithDesktop: titles.checked }));
  return section(
    "desktop",
    "Desktop companion",
    h("p", { className: "hint" }, "Optional. Pairing connects this browser to the ChatFlow desktop app on this computer (127.0.0.1 only)."),
    status,
    pairHost,
    unpairHost,
    h("h3", null, "Privacy"),
    h("div", { className: "field inline" }, titles, h("label", { htmlFor: "share-titles" }, "Show conversation titles in the desktop app")),
    h("p", { className: "hint" }, "Off by default. When off, the desktop app never receives conversation titles (except in the question navigator you open there)."),
  );
}

// ---- Bookmarks ------------------------------------------------------------------

function bookmarkItem(b: Bookmark): HTMLElement {
  const title = h("input", { type: "text", value: b.title ?? "", maxLength: 200, "aria-label": "Bookmark title" });
  const note = h("textarea", { maxLength: 2000, "aria-label": "Bookmark note", placeholder: "Add a note" }, b.note ?? "");
  const saved = h("span", { className: "meta", role: "status" });
  const save = h("button", { type: "button" }, "Save");
  save.addEventListener("click", async () => {
    await updateBookmark(b.id, { title: title.value, note: note.value });
    saved.textContent = "Saved";
  });
  const open = h("button", { type: "button", className: "primary" }, "Open");
  open.addEventListener("click", () => void sendRuntime({ kind: "open-bookmark", bookmarkId: b.id }));
  return h(
    "li",
    null,
    h("div", { className: "row", style: "justify-content: space-between" }, h("strong", null, b.title || b.label || "(no excerpt)"), h("span", { className: "badge" }, `${PLATFORM_NAMES[b.platform]} · ${b.kind}`)),
    h("div", { className: "meta" }, [b.conversationTitle, `Saved ${fmtDate(b.createdAt)}`].filter(Boolean).join(" · ")),
    h("div", { className: "field" }, title),
    h("div", { className: "field" }, note),
    h("div", { className: "row" }, open, save, confirmButton("Delete", "Confirm delete", () => void deleteBookmark(b.id)), saved),
  );
}

function bookmarksSection(): { el: HTMLElement; render(): Promise<void> } {
  const list = h("ul", { className: "list" });
  const el = section("bookmarks", "Bookmarks", list);
  return {
    el,
    async render() {
      const items = (await listBookmarks()).sort((a, b) => b.createdAt - a.createdAt);
      list.replaceChildren(...(items.length ? items.map(bookmarkItem) : [h("li", { className: "hint" }, "No bookmarks yet. Press Alt+Shift+B on a conversation, or use the star in the navigator.")]));
    },
  };
}

// ---- Reading history ------------------------------------------------------------

function historySection(s: UserSettings): { el: HTMLElement; render(): Promise<void> } {
  const list = h("ul", { className: "list" });
  const toggle = h("input", { id: "keep-history", type: "checkbox", checked: s.keepReadingHistory });
  toggle.addEventListener("change", () => void saveSettings({ keepReadingHistory: toggle.checked }));
  const el = section(
    "history",
    "Reading history",
    h("p", { className: "hint" }, "Titles and counts of conversations you read, so ChatFlow can list them. No message text is stored."),
    h("div", { className: "field inline" }, toggle, h("label", { htmlFor: "keep-history" }, "Keep reading history")),
    list,
    h("div", { className: "row", style: "margin-top: 12px" }, confirmButton("Clear history", "Confirm clear", () => void clearHistory())),
  );
  const item = (r: ConversationRecord) =>
    h("li", null, h("strong", null, r.title || r.conversationPath || r.conversationKey), h("div", { className: "meta" }, `${PLATFORM_NAMES[r.platform]} · ${r.questionCount} questions · last read ${fmtDate(r.lastSeenAt)}`));
  return {
    el,
    async render() {
      const items = await listHistory();
      list.replaceChildren(...(items.length ? items.slice(0, 100).map(item) : [h("li", { className: "hint" }, "Nothing here yet.")]));
    },
  };
}

// ---- Data -----------------------------------------------------------------------

function dataSection(): HTMLElement {
  const result = h("p", { className: "hint", role: "status", "aria-live": "polite" });
  const exp = h("button", { type: "button" }, "Export JSON");
  exp.addEventListener("click", async () => {
    const data = await exportAll();
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = h("a", { href: url, download: `chatflow-data-${data.exportedAt.slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    result.textContent = `Exported ${data.bookmarks.length} bookmarks and ${data.history.length} history entries.`;
  });
  return section(
    "data",
    "Data",
    h("p", { className: "hint" }, "Export includes your settings, bookmarks and reading history. Deleting everything also forgets the paired desktop app and cannot be undone."),
    h("div", { className: "row" }, exp, confirmButton("Delete all local data", "Yes, delete everything", async () => {
      await deleteAll();
      result.textContent = "All ChatFlow data on this device was deleted.";
    })),
    result,
  );
}

// ---- Supported platforms --------------------------------------------------------

async function liveStatuses(): Promise<Map<PlatformId, ActiveTabStatus>> {
  const found = new Map<PlatformId, ActiveTabStatus>();
  const tabs = (await chrome.tabs.query({})).slice(0, 200);
  await Promise.all(
    tabs.map(async (t) => {
      if (t.id === undefined) return;
      try {
        const res = parseContentResponse(await chrome.tabs.sendMessage(t.id, { type: "GET_STATUS" }));
        const st = res?.ok ? asActiveTabStatus(res.payload) : null;
        if (st?.platform && !found.has(st.platform)) found.set(st.platform, st);
      } catch {
        /* tab without ChatFlow */
      }
    }),
  );
  return found;
}

function platformsSection(): { el: HTMLElement; render(): Promise<void> } {
  const list = h("ul", { className: "list" });
  const refresh = h("button", { type: "button" }, "Refresh");
  const el = section("platforms", "Supported platforms", list, h("div", { className: "row", style: "margin-top: 12px" }, refresh));
  const render = async () => {
    const live = await liveStatuses();
    list.replaceChildren(
      ...listAdapterInfo().map((a) => {
        const st = live.get(a.id);
        const badge = st
          ? h("span", { className: `badge ${st.adapterStatus === "ready" ? "ok" : "warn"}` }, `${st.adapterStatus}${st.attached ? ` · ${st.questionCount} questions` : " · no conversation"}`)
          : h("span", { className: "badge" }, "Not open");
        return h("li", { className: "row", style: "justify-content: space-between" }, h("span", null, h("strong", null, PLATFORM_NAMES[a.id]), h("span", { className: "meta" }, ` · adapter ${a.id} v${a.version}`)), badge);
      }),
    );
  };
  refresh.addEventListener("click", () => void render());
  return { el, render };
}

// ---- Privacy --------------------------------------------------------------------

function privacySection(): HTMLElement {
  return section(
    "privacy",
    "Privacy",
    h(
      "ul",
      null,
      h("li", null, "ChatFlow only runs on chatgpt.com, claude.ai, gemini.google.com and notebooklm.google.com. It requests no other site access."),
      h("li", null, "It reads the page locally to find your questions and keep your place. Conversation text is never sent anywhere."),
      h("li", null, "Bookmarks save a short excerpt you chose to keep, on this device only."),
      h("li", null, "No API keys, passwords or cookies are used. ChatFlow never types into or submits the message box."),
      h("li", null, "If you pair the desktop app, only status (without conversation titles unless you allow them above), question labels you ask to see, and bookmarks the desktop asks for go to it, over 127.0.0.1."),
    ),
  );
}

// ---- boot -----------------------------------------------------------------------

async function main() {
  const settings = await loadSettings();
  applyTheme(settings.theme);
  const bookmarks = bookmarksSection();
  const history = historySection(settings);
  const platforms = platformsSection();

  app.append(
    readingSection(settings),
    await shortcutsSection(),
    desktopSection(settings),
    bookmarks.el,
    history.el,
    dataSection(),
    platforms.el,
    privacySection(),
  );
  await Promise.all([bookmarks.render(), history.render(), platforms.render()]);

  onSettingsChanged((s) => applyTheme(s.theme));
  onBookmarksChanged(() => void bookmarks.render());
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[KEYS.history]) void history.render();
  });
}

void main();
