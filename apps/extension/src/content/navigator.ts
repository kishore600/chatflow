declare const __CHATFLOW_BUILD__: string | undefined;
// In-page navigator: plain DOM inside a closed Shadow DOM root so host-page CSS
// can't leak in and ours can't leak out. Holds question labels in memory only.
import type { DetectedMessage, ReadingMode } from "@chatflow/shared-types";

export interface NavigatorCallbacks {
  onSelect(messageKey: string): void;
  onToggleBookmark(messageKey: string): void;
  onModeChange(mode: ReadingMode): void;
  onJumpToLatest(): void;
}

/** Where a follow-up question came from (Ask in place): question number and paragraph. */
export interface FollowUpInfo {
  source: number | null;
  paragraph: number | null;
}

export interface NavigatorState {
  mode: ReadingMode;
  questions: DetectedMessage[];
  activeKey: string | null;
  /** Short diagnostics-safe status line, or null when everything is fine. */
  notice: string | null;
  platformName: string;
  /** Message keys bookmarked in this conversation. */
  bookmarkedKeys: ReadonlySet<string>;
  /** Follow mode is on but the user scrolled away or navigated. */
  followPaused: boolean;
  theme: "system" | "light" | "dark";
  /** Follow-up question key → the passage it was asked about. Nested under its source. */
  followUps: ReadonlyMap<string, FollowUpInfo>;
}

const CSS = `
:host { all: initial; }
.root { --bg:#ffffff; --fg:#1d1d1f; --muted:#6e6e73; --line:#e5e5ea; --accent:#2f6fed; --accent-soft:#2f6fed1a; --warn:#b25000;
  position: fixed; top: 72px; right: 16px; z-index: 2147483000; font: 13px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif; color: var(--fg); }
@media (prefers-color-scheme: dark) {
  .root { --bg:#1c1c1e; --fg:#f5f5f7; --muted:#a1a1a6; --line:#38383a; --accent:#5b8cff; --accent-soft:#5b8cff26; --warn:#ffb15c; }
}
.panel { width: 280px; max-height: min(60vh, 520px); display: flex; flex-direction: column; background: var(--bg);
  border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 8px 28px rgba(0,0,0,.18); overflow: hidden; }
.head { display:flex; align-items:center; gap:6px; padding:8px 10px; border-bottom:1px solid var(--line); }
.title { font-weight:600; flex:1; }
button { font: inherit; color: inherit; background: transparent; border: 1px solid var(--line); border-radius: 7px; padding: 4px 8px; cursor: pointer; }
button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.icon { border: 0; padding: 2px 6px; color: var(--muted); }
.modes { display:grid; grid-template-columns:repeat(3,1fr); gap:0; margin:8px 10px 0; border:1px solid var(--line); border-radius:8px; overflow:hidden; }
.modes button { border:0; border-radius:0; padding:5px 2px; font-size:12px; }
.modes button + button { border-left:1px solid var(--line); }
.modes button[aria-pressed="true"] { background: var(--accent); color: #fff; }
.tools { display:flex; gap:6px; padding:8px 10px; }
.tools input { flex:1; min-width:0; font: inherit; color: inherit; background: transparent; border:1px solid var(--line); border-radius:7px; padding:4px 8px; }
.notice { margin: 0 10px 6px; color: var(--warn); font-size: 12px; }
ol { list-style:none; margin:0; padding:0 6px 8px; overflow:auto; }
li .jump { display:flex; gap:8px; text-align:left; border:0; border-radius:7px; padding:6px; }
li .jump:hover { background: var(--accent-soft); }
li .jump[aria-current="true"] { background: var(--accent-soft); box-shadow: inset 3px 0 0 var(--accent); }
.n { color: var(--muted); font-variant-numeric: tabular-nums; min-width: 1.6em; }
.label { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.label.unloaded { opacity:.6; font-style:italic; }
.empty { color: var(--muted); padding: 10px 12px; }
.root[data-theme="light"] { --bg:#ffffff; --fg:#1d1d1f; --muted:#6e6e73; --line:#e5e5ea; --accent:#2f6fed; --accent-soft:#2f6fed1a; --warn:#b25000; }
.root[data-theme="dark"] { --bg:#1c1c1e; --fg:#f5f5f7; --muted:#a1a1a6; --line:#38383a; --accent:#5b8cff; --accent-soft:#5b8cff26; --warn:#ffb15c; }
.sub { color: var(--muted); font-weight: 400; }
li { display:flex; align-items:stretch; }
li .jump { flex:1; min-width:0; }
li .bm { border:0; padding:2px 6px; color: var(--muted); font-size:15px; line-height:1; }
li .bm[aria-pressed="true"] { color: var(--accent); }
li.follow .jump { padding-left: 14px; }
.text { display:flex; flex-direction:column; min-width:0; }
.from { color: var(--muted); font-size: 11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.pill { position: fixed; left: 50%; bottom: 96px; transform: translateX(-50%); background: var(--accent); color:#fff; border:0;
  border-radius:999px; padding:8px 14px; font-weight:600; box-shadow:0 4px 14px rgba(0,0,0,.3); }
.launcher { border-radius: 999px; padding: 6px 10px; background: var(--bg); box-shadow: 0 4px 14px rgba(0,0,0,.18); font-weight: 600; }
[hidden] { display:none !important; }
`;

const MODE_LABEL: Record<ReadingMode, string> = { lock: "Lock", follow: "Follow", manual: "Manual" };

export class InPageNavigator {
  private host: HTMLElement;
  private panel: HTMLElement;
  private launcher: HTMLButtonElement;
  private list: HTMLOListElement;
  private search: HTMLInputElement;
  private noticeEl: HTMLElement;
  private rootEl: HTMLElement;
  private titleEl: HTMLElement;
  private pill: HTMLButtonElement;
  private modeButtons = new Map<ReadingMode, HTMLButtonElement>();
  private state: NavigatorState = {
    mode: "manual",
    questions: [],
    activeKey: null,
    notice: null,
    platformName: "",
    bookmarkedKeys: new Set(),
    followPaused: false,
    theme: "system",
    followUps: new Map(),
  };
  private visible = false;
  private collapsed = false;

  constructor(private readonly cb: NavigatorCallbacks) {
    this.host = document.createElement("chatflow-navigator");
    // Which build is running (inspectable on the page); "dev" outside the bundler.
    this.host.dataset.build = typeof __CHATFLOW_BUILD__ === "string" ? __CHATFLOW_BUILD__ : "dev";
    const shadow = this.host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = CSS;
    const root = el("div", "root");
    this.rootEl = root;
    shadow.append(style, root);

    this.launcher = el("button", "launcher") as HTMLButtonElement;
    this.launcher.textContent = "ChatFlow";
    this.launcher.title = "Open ChatFlow navigator (Alt+Shift+N)";
    this.launcher.addEventListener("click", () => this.setCollapsed(false));

    this.panel = el("section", "panel");
    this.panel.setAttribute("aria-label", "ChatFlow question navigator");

    const head = el("div", "head");
    const title = el("span", "title");
    this.titleEl = title;
    title.textContent = "Questions";
    const collapse = iconButton("–", "Collapse", () => this.setCollapsed(true));
    const close = iconButton("×", "Hide navigator (Alt+Shift+N)", () => this.setVisible(false));
    head.append(title, collapse, close);

    const modes = el("div", "modes");
    modes.setAttribute("role", "group");
    modes.setAttribute("aria-label", "Reading mode");
    for (const mode of ["lock", "follow", "manual"] as const) {
      const b = document.createElement("button");
      b.textContent = MODE_LABEL[mode];
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", () => this.cb.onModeChange(mode));
      this.modeButtons.set(mode, b);
      modes.append(b);
    }

    const tools = el("div", "tools");
    this.search = document.createElement("input");
    this.search.type = "search";
    this.search.placeholder = "Search questions";
    this.search.setAttribute("aria-label", "Search questions");
    this.search.addEventListener("input", () => this.renderList());
    // Keep the host page's global shortcuts from firing while typing here.
    this.search.addEventListener("keydown", (e) => e.stopPropagation());
    const latest = document.createElement("button");
    latest.textContent = "Latest ↓";
    latest.title = "Jump to latest (Alt+Shift+J)";
    latest.addEventListener("click", () => this.cb.onJumpToLatest());
    tools.append(this.search, latest);

    this.noticeEl = el("p", "notice");
    this.list = document.createElement("ol");

    this.panel.append(head, modes, tools, this.noticeEl, this.list);
    this.pill = el("button", "pill") as HTMLButtonElement;
    this.pill.textContent = "Jump to latest ↓";
    this.pill.title = "Jump to latest (Alt+Shift+J)";
    this.pill.hidden = true;
    this.pill.addEventListener("click", () => this.cb.onJumpToLatest());
    root.append(this.launcher, this.panel, this.pill);
    this.applyVisibility();
  }

  mount() {
    if (!this.host.isConnected) document.documentElement.append(this.host);
  }

  destroy() {
    this.host.remove();
  }

  isVisible() {
    return this.visible;
  }

  /** Where the panel (or its collapsed launcher) is on screen; null when hidden. */
  getPanelRect(): DOMRect | null {
    if (!this.visible || !this.host.isConnected) return null;
    const r = (this.collapsed ? this.launcher : this.panel).getBoundingClientRect();
    return r.width > 0 ? r : null;
  }

  setVisible(v: boolean) {
    this.visible = v;
    if (v) this.collapsed = false;
    this.applyVisibility();
  }

  private setCollapsed(c: boolean) {
    this.collapsed = c;
    this.applyVisibility();
  }

  private applyVisibility() {
    this.host.hidden = !this.visible;
    this.panel.hidden = this.collapsed;
    this.launcher.hidden = !this.collapsed;
  }

  update(next: Partial<NavigatorState>) {
    const prev = this.state;
    this.state = { ...prev, ...next };
    for (const [mode, b] of this.modeButtons) b.setAttribute("aria-pressed", String(mode === this.state.mode));
    this.noticeEl.textContent = this.state.notice ?? "";
    this.noticeEl.hidden = !this.state.notice;
    this.pill.hidden = !this.state.followPaused;
    if (next.platformName !== undefined) {
      this.titleEl.replaceChildren(
        this.state.platformName,
        Object.assign(document.createElement("span"), { className: "sub", textContent: " · Questions" }),
      );
    }
    if (next.theme !== undefined) {
      if (this.state.theme === "system") this.rootEl.removeAttribute("data-theme");
      else this.rootEl.dataset.theme = this.state.theme;
    }
    if (
      (next.questions && !sameKeys(prev.questions, next.questions)) ||
      (next.bookmarkedKeys && !sameSet(prev.bookmarkedKeys, next.bookmarkedKeys)) ||
      (next.followUps && !sameFollowUps(prev.followUps, next.followUps))
    ) {
      this.renderList();
    } else if (next.activeKey !== undefined && next.activeKey !== prev.activeKey) this.renderActive();
  }

  private renderList() {
    const q = this.search.value.trim().toLowerCase();
    const items = this.state.questions
      .map((m, i) => ({ m, n: i + 1, text: shownLabel(m.label) }))
      .filter(({ text }) => !q || text.toLowerCase().includes(q));
    this.list.replaceChildren();
    if (items.length === 0) {
      const empty = el("li", "empty");
      empty.textContent = this.state.questions.length === 0 ? "No questions detected yet." : "No matches.";
      this.list.append(empty);
      return;
    }
    for (const { m, n, text } of items) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.className = "jump";
      b.dataset.key = m.key;
      const num = el("span", "n");
      num.textContent = String(n);
      const label = el("span", "label");
      label.textContent = text || (m.unloaded ? "(not loaded yet)" : "(untitled question)");
      if (!text && m.unloaded) label.classList.add("unloaded");
      b.title = text;
      const follow = this.state.followUps.get(m.key);
      if (follow) {
        // A follow-up asked with Ask in place: show it nested under the passage it came from.
        li.className = "follow";
        num.textContent = "↳";
        const from = el("span", "from");
        const where = [follow.source ? `Q${follow.source}` : "", follow.paragraph ? `¶${follow.paragraph}` : ""].filter(Boolean);
        from.textContent = `${n} · from ${where.length ? where.join(" · ") : "an earlier answer"}`;
        const col = el("span", "text");
        col.append(label, from);
        b.append(num, col);
        b.setAttribute("aria-label", `Question ${n}, follow-up${follow.source ? ` to question ${follow.source}` : ""}: ${text}`);
      } else {
        b.append(num, label);
      }
      b.addEventListener("click", () => this.cb.onSelect(m.key));
      const marked = this.state.bookmarkedKeys.has(m.key);
      const bm = el("button", "bm") as HTMLButtonElement;
      bm.textContent = marked ? "★" : "☆";
      bm.setAttribute("aria-pressed", String(marked));
      bm.setAttribute("aria-label", `${marked ? "Remove bookmark from" : "Bookmark"} question ${n}`);
      bm.title = marked ? "Remove bookmark" : "Bookmark this question";
      bm.addEventListener("click", () => this.cb.onToggleBookmark(m.key));
      li.append(b, bm);
      this.list.append(li);
    }
    this.renderActive();
  }

  private renderActive() {
    for (const b of this.list.querySelectorAll<HTMLButtonElement>("button.jump")) {
      const active = b.dataset.key === this.state.activeKey;
      b.setAttribute("aria-current", String(active));
      if (active && this.visible && !this.collapsed) b.scrollIntoView({ block: "nearest" });
    }
  }
}

function el(tag: string, className: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  return e;
}

function iconButton(text: string, label: string, onClick: () => void) {
  const b = el("button", "icon") as HTMLButtonElement;
  b.textContent = text;
  b.title = label;
  b.setAttribute("aria-label", label);
  b.addEventListener("click", onClick);
  return b;
}

function sameKeys(a: DetectedMessage[], b: DetectedMessage[]) {
  return (
    a.length === b.length &&
    a.every((m, i) => m.key === b[i]?.key && m.label === b[i]?.label && m.unloaded === b[i]?.unloaded)
  );
}

/** A label without a leading "> " quote marker (older labels, or a site that kept it). */
function shownLabel(label: string | undefined): string {
  return (label ?? "").replace(/^>\s*/, "").trim();
}

function sameFollowUps(a: ReadonlyMap<string, FollowUpInfo>, b: ReadonlyMap<string, FollowUpInfo>) {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) {
    const w = b.get(k);
    if (!w || w.source !== v.source || w.paragraph !== v.paragraph) return false;
  }
  return true;
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  return a.size === b.size && [...a].every((k) => b.has(k));
}
