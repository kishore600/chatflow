// Ask in place: the on-page pieces, in their own closed Shadow DOM so the site's CSS can't touch
// them. Everything is position:fixed and placed by the controller from live measurements; this
// file only draws. Holds no conversation text beyond what is currently shown.
import type { PinState } from "./follow-ups";

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface StripView {
  /** "Q3" */
  number: string;
  label: string;
  /** "paragraph 2 of 6", or "" */
  where: string;
  holding: boolean;
  showAsk: boolean;
}

export interface MarkerView {
  id: string;
  kind: "passage" | "followup";
  x: number;
  y: number;
  text: string;
  title: string;
}

export interface OverlayCallbacks {
  onAsk(starter: string): void;
  onBookmarkSelection(): void;
  onStripAsk(): void;
  onRead(): void;
  onStopHolding(): void;
  onBack(): void;
  onDismissBack(): void;
  onMarker(id: string, kind: MarkerView["kind"]): void;
}

/** Shortcut hints as each platform writes them. */
const MAC = /Mac|iPhone|iPad/.test(navigator.userAgent);
const KEY_ASK = MAC ? "⌥⇧A" : "Alt+Shift+A";
const KEY_BACK = MAC ? "⌥⇧⌫" : "Alt+Shift+Backspace";

const STARTERS: [label: string, starter: string, title: string][] = [
  ["Ask about this", "", "Quote this in the chat box and ask about it (Alt+Shift+A)"],
  ["Simpler", "Explain this more simply: ", "Quote this and ask for a simpler explanation"],
  ["Example", "Give me an example of this: ", "Quote this and ask for an example"],
];

const CSS = `
:host { all: initial; }
.root { --bg:#ffffff; --fg:#1d1d1f; --muted:#6e6e73; --line:#e5e5ea; --accent:#2f6fed; --accent-soft:#e8efff; --pin:#d9412b;
  font: 13px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif; color: var(--fg); }
@media (prefers-color-scheme: dark) {
  .root { --bg:#1c1c1e; --fg:#f5f5f7; --muted:#a1a1a6; --line:#38383a; --accent:#5b8cff; --accent-soft:#1d2a4d; --pin:#ff7b5c; }
}
.root[data-theme="light"] { --bg:#ffffff; --fg:#1d1d1f; --muted:#6e6e73; --line:#e5e5ea; --accent:#2f6fed; --accent-soft:#e8efff; --pin:#d9412b; }
.root[data-theme="dark"] { --bg:#1c1c1e; --fg:#f5f5f7; --muted:#a1a1a6; --line:#38383a; --accent:#5b8cff; --accent-soft:#1d2a4d; --pin:#ff7b5c; }
button { font: inherit; color: inherit; cursor: pointer; }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
[hidden] { display: none !important; }
.toolbar { position: fixed; z-index: 2147483001; display: flex; gap: 2px; padding: 4px; background: var(--bg);
  border: 1.5px solid var(--accent); border-radius: 10px; box-shadow: 0 6px 20px rgba(0,0,0,.2); }
.toolbar button { border: 0; background: transparent; border-radius: 7px; padding: 5px 9px; font-weight: 600; white-space: nowrap; min-height: 30px; }
.toolbar button:hover { background: var(--accent-soft); }
.toolbar button.primary { background: var(--accent); color: #fff; }
.strip { position: fixed; z-index: 2147482999; display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 12px;
  background: var(--accent-soft); color: var(--fg); border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
  border-radius: 10px; box-shadow: 0 4px 14px rgba(0,0,0,.08); box-sizing: border-box; }
.strip .txt { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.strip b { color: var(--accent); }
.strip .where { color: var(--muted); }
.strip .hold { color: var(--pin); font-weight: 700; white-space: nowrap; }
.strip button { border: 1.5px solid var(--accent); color: var(--accent); background: var(--bg); border-radius: 999px; padding: 3px 10px; font-weight: 700; white-space: nowrap; }
.chip { position: fixed; z-index: 2147483000; display: flex; align-items: center; gap: 8px; transform: translateX(-50%);
  border-radius: 999px; padding: 6px 6px 6px 14px; font-weight: 600; box-shadow: 0 6px 20px rgba(0,0,0,.22); white-space: nowrap; }
.pill { background: var(--bg); border: 1.5px solid var(--accent); }
.pill .act { border: 0; border-radius: 999px; background: var(--accent); color: #fff; padding: 4px 12px; font-weight: 700; }
.back { background: var(--pin); color: #fff; border: 0; }
.back .act { border: 0; background: transparent; color: #fff; font-weight: 700; padding: 2px 4px; }
.x { border: 0; background: transparent; color: inherit; opacity: .7; padding: 2px 8px; font-size: 15px; line-height: 1; }
.kbd { opacity: .8; font-size: 12px; }
.dots::after { content: "…"; }
.marker { position: fixed; z-index: 2147482998; border: 0; border-radius: 999px; font-weight: 700; font-size: 11px; line-height: 1;
  padding: 4px 7px; background: var(--accent); color: #fff; box-shadow: 0 2px 6px rgba(0,0,0,.2); white-space: nowrap; }
.marker.passage { min-width: 20px; height: 20px; padding: 0 6px; transform: translate(-100%, 0); }
.marker.followup { transform: translate(-100%, -100%); }
.live { position: fixed; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
`;

export class AskOverlay {
  private host = document.createElement("chatflow-ask");
  private root: HTMLElement;
  private toolbar: HTMLElement;
  private strip: HTMLElement;
  private stripTxt: HTMLElement;
  private stripHold: HTMLElement;
  private stripAsk: HTMLButtonElement;
  private pill: HTMLElement;
  private pillText: HTMLElement;
  private pillRead: HTMLButtonElement;
  private back: HTMLElement;
  private markers: HTMLElement;
  private live: HTMLElement;
  private markerEls = new Map<string, HTMLButtonElement>();

  constructor(private readonly cb: OverlayCallbacks) {
    const shadow = this.host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = CSS;
    this.root = el("div", "root");
    shadow.append(style, this.root);

    this.toolbar = el("div", "toolbar");
    this.toolbar.setAttribute("role", "toolbar");
    this.toolbar.setAttribute("aria-label", "Ask about the selected text");
    for (const [label, starter, title] of STARTERS) {
      const b = button(label, title, () => this.cb.onAsk(starter));
      if (!starter) b.className = "primary";
      this.toolbar.append(b);
    }
    this.toolbar.append(
      button(
        "☆",
        "Bookmark this passage",
        () => this.cb.onBookmarkSelection(),
        "Bookmark this passage",
      ),
    );
    this.toolbar.addEventListener("keydown", (e) => this.onToolbarKey(e));
    // Keep the page selection: a mousedown on our buttons must not collapse it.
    this.toolbar.addEventListener("mousedown", (e) => e.preventDefault());

    this.strip = el("div", "strip");
    this.strip.setAttribute("role", "status");
    this.stripTxt = el("span", "txt");
    this.stripHold = el("span", "hold");
    this.stripHold.textContent = "● Holding your place";
    this.stripAsk = button(
      `Ask about this ${KEY_ASK}`,
      "Quote the paragraph you are reading in the chat box (Alt+Shift+A)",
      () => this.cb.onStripAsk(),
    );
    this.strip.append(this.stripTxt, this.stripHold, this.stripAsk);

    this.pill = el("div", "chip pill");
    this.pillText = el("span", "");
    this.pillRead = button("Read ↓", "Go to the follow-up answer", () => this.cb.onRead());
    this.pillRead.className = "act";
    const stop = button(
      "×",
      "Stop holding your place",
      () => this.cb.onStopHolding(),
      "Stop holding your place",
    );
    stop.className = "x";
    this.pill.append(this.pillText, this.pillRead, stop);

    this.back = el("div", "chip back");
    const backBtn = button(
      "↩ Back to your place",
      "Back to where you were reading (Alt+Shift+Backspace)",
      () => this.cb.onBack(),
    );
    backBtn.className = "act";
    const kbd = el("span", "kbd");
    kbd.textContent = KEY_BACK;
    const dismiss = button(
      "×",
      "Dismiss",
      () => this.cb.onDismissBack(),
      "Dismiss Back to your place",
    );
    dismiss.className = "x";
    this.back.append(backBtn, kbd, dismiss);

    this.markers = el("div", "markers");
    this.live = el("div", "live");
    this.live.setAttribute("aria-live", "polite");

    this.root.append(this.markers, this.strip, this.pill, this.back, this.toolbar, this.live);
    this.hideToolbar();
    this.setStrip(null, null);
    this.setPill(null, null);
    this.setBack(false, null);
  }

  mount() {
    if (!this.host.isConnected) document.documentElement.append(this.host);
  }

  destroy() {
    this.host.remove();
  }

  /** True when the event happened inside this overlay. */
  owns(e: Event): boolean {
    return e.composedPath().includes(this.host);
  }

  setTheme(theme: "system" | "light" | "dark") {
    if (theme === "system") this.root.removeAttribute("data-theme");
    else this.root.dataset.theme = theme;
  }

  // ---- selection toolbar ----

  showToolbar(sel: DOMRect, box: Box) {
    this.toolbar.hidden = false;
    const w = this.toolbar.offsetWidth || 300;
    const h = this.toolbar.offsetHeight || 40;
    const left = Math.max(box.left + 8, Math.min(sel.left, box.right - w - 8));
    // Below the selection; above it when there's no room (near the chat box).
    const below = sel.bottom + 8;
    const top = below + h <= box.bottom - 8 ? below : Math.max(box.top + 8, sel.top - h - 8);
    this.toolbar.style.left = `${Math.round(left)}px`;
    this.toolbar.style.top = `${Math.round(top)}px`;
  }

  hideToolbar() {
    this.toolbar.hidden = true;
  }

  toolbarVisible() {
    return !this.toolbar.hidden;
  }

  focusToolbar() {
    this.toolbar.querySelector<HTMLButtonElement>("button")?.focus();
  }

  private onToolbarKey(e: KeyboardEvent) {
    const buttons = [...this.toolbar.querySelectorAll<HTMLButtonElement>("button")];
    const i = buttons.indexOf(e.composedPath()[0] as HTMLButtonElement);
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      buttons[(i + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }
  }

  // ---- context strip ----

  setStrip(view: StripView | null, box: Box | null, avoidRight?: number) {
    if (!view || !box) {
      this.strip.hidden = true;
      return;
    }
    this.strip.hidden = false;
    this.stripTxt.replaceChildren(
      "Reading answer to ",
      Object.assign(document.createElement("b"), { textContent: view.number }),
      ` “${view.label}”`,
      Object.assign(document.createElement("span"), {
        className: "where",
        textContent: view.where ? ` · ${view.where}` : "",
      }),
    );
    this.stripTxt.title = view.label;
    this.stripHold.hidden = !view.holding;
    this.stripAsk.hidden = !view.showAsk;
    const right = Math.min(box.right - 12, avoidRight ?? Infinity);
    const width = Math.max(220, Math.min(680, right - box.left - 24));
    const left = Math.max(box.left + 12, box.left + (right - box.left - width) / 2);
    this.strip.style.left = `${Math.round(left)}px`;
    this.strip.style.width = `${Math.round(width)}px`;
    this.strip.style.top = `${Math.round(box.top + 8)}px`;
  }

  // ---- pill and Back ----

  setPill(state: PinState | null, box: Box | null) {
    if (!state || state === "reading" || !box) {
      this.pill.hidden = true;
      return;
    }
    const was = this.pill.dataset.state;
    this.pill.hidden = false;
    this.pill.dataset.state = state;
    this.pillText.className = state === "answering" ? "dots" : "";
    this.pillText.textContent =
      state === "drafting"
        ? "Holding your place while you ask"
        : state === "answering"
          ? "Answering your follow-up"
          : "Follow-up answered";
    this.pillRead.hidden = state === "drafting";
    place(this.pill, box);
    if (state === "answered" && was !== "answered")
      this.announce("Follow-up answered. Press Read to see it.");
  }

  setBack(visible: boolean, box: Box | null) {
    this.back.hidden = !visible || !box;
    if (visible && box) place(this.back, box);
  }

  announce(text: string) {
    this.live.textContent = "";
    window.setTimeout(() => (this.live.textContent = text), 50);
  }

  // ---- markers ----

  setMarkers(list: MarkerView[]) {
    const seen = new Set<string>();
    for (const m of list) {
      seen.add(m.id);
      let b = this.markerEls.get(m.id);
      if (!b) {
        b = button(m.text, m.title, () => this.cb.onMarker(m.id, m.kind), m.title);
        b.className = `marker ${m.kind}`;
        this.markerEls.set(m.id, b);
        this.markers.append(b);
      }
      b.textContent = m.text;
      b.title = m.title;
      b.setAttribute("aria-label", m.title);
      b.style.left = `${Math.round(m.x)}px`;
      b.style.top = `${Math.round(m.y)}px`;
    }
    for (const [id, b] of this.markerEls) {
      if (!seen.has(id)) {
        b.remove();
        this.markerEls.delete(id);
      }
    }
  }
}

function place(chip: HTMLElement, box: Box) {
  chip.style.left = `${Math.round((box.left + box.right) / 2)}px`;
  chip.style.top = `${Math.round(box.bottom - 52)}px`;
}

function el(tag: string, className: string): HTMLElement {
  const e = document.createElement(tag);
  if (className) e.className = className;
  return e;
}

function button(
  text: string,
  title: string,
  onClick: () => void,
  ariaLabel?: string,
): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = text;
  b.title = title;
  if (ariaLabel) b.setAttribute("aria-label", ariaLabel);
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}
