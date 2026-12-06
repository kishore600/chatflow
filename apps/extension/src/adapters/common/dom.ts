/**
 * DOM helpers shared by the Gemini and NotebookLM adapters. Provider-agnostic:
 * no selectors for a specific site live here, callers pass them in.
 * (The ChatGPT/Claude adapters keep their own copies; all four share ./label.)
 */

export { LABEL_MAX } from "./label";
export const COALESCE_MS = 100;
/** How often observeScoped re-checks that its root is still the current one. */
export const RESCOPE_MS = 1000;

/** Outermost readable blocks: paragraphs, list items, code, headings, quotes, tables. */
export const READING_BLOCKS = "p, li, pre, h1, h2, h3, h4, h5, h6, blockquote, table";

/** FNV-1a, 6 hex chars. Non-reversible fingerprint, not for security. */
export function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0").slice(0, 6);
}

export function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** One-line question label (see ./label). */
export { makeLabel } from "./label";

/** Text of `el` with every descendant matching `exclude` removed (visually hidden prefixes, citation buttons). */
export function textWithout(el: Element, exclude: string): string {
  if (!el.querySelector(exclude)) return el.textContent ?? "";
  const clone = el.cloneNode(true) as Element;
  for (const x of Array.from(clone.querySelectorAll(exclude))) x.remove();
  return clone.textContent ?? "";
}

const LINE_BLOCKS = new Set(["P", "DIV", "LI", "PRE", "BLOCKQUOTE", "H1", "H2", "H3", "H4", "H5", "H6"]);

/**
 * Like textWithout, but each block element (one per line in many chat boxes' rendering of the
 * user's message) and each <br> starts a new line, so "> quote" stays apart from the words after it.
 */
export function linesWithout(el: Element, exclude: string): string {
  let out = "";
  const walk = (n: Node): void => {
    if (n.nodeType === 3) {
      out += n.nodeValue ?? "";
      return;
    }
    if (n.nodeType !== 1) return;
    const e = n as Element;
    if (e.matches(exclude)) return;
    if (e.tagName === "BR") {
      out += "\n";
      return;
    }
    const block = LINE_BLOCKS.has(e.tagName);
    if (block && out !== "" && !out.endsWith("\n")) out += "\n";
    for (const c of Array.from(e.childNodes)) walk(c);
    if (block && out !== "" && !out.endsWith("\n")) out += "\n";
  };
  for (const c of Array.from(el.childNodes)) walk(c);
  return out;
}

/** First element matching any selector in order (fallback chain). */
export function firstMatch<T extends Element = HTMLElement>(
  scope: ParentNode,
  selectors: readonly string[],
): T | null {
  for (const sel of selectors) {
    const el = scope.querySelector<T>(sel);
    if (el) return el;
  }
  return null;
}

/** Reading blocks inside `container`, dropping blocks nested in another block or inside `skip`. */
export function outermostBlocks(container: HTMLElement, skip?: string): HTMLElement[] {
  const all = Array.from(container.querySelectorAll<HTMLElement>(READING_BLOCKS));
  return all.filter((b) => {
    const outer = b.parentElement?.closest(READING_BLOCKS);
    if (outer && container.contains(outer)) return false;
    if (skip && b.closest(skip)) return false;
    return true;
  });
}

/** Viewport edges (top/bottom, px) of the scroll area. Document scroller => the window. */
export function viewportEdges(
  doc: Document,
  win: Window,
  scrollEl: HTMLElement | null,
): { top: number; bottom: number } {
  if (!scrollEl || scrollEl === doc.documentElement || scrollEl === doc.body || scrollEl === doc.scrollingElement) {
    return { top: 0, bottom: win.innerHeight };
  }
  const r = scrollEl.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom };
}

const OVERLAY_POSITIONS = new Set(["sticky", "fixed", "absolute"]);

/** Height of a sticky/fixed header overlapping the top of the scroll viewport. */
export function topInset(
  doc: Document,
  win: Window,
  scope: ParentNode,
  scrollEl: HTMLElement | null,
  selectors: readonly string[],
): number {
  const top = viewportEdges(doc, win, scrollEl).top;
  for (const sel of selectors) {
    for (const h of Array.from(scope.querySelectorAll<HTMLElement>(sel))) {
      if (!OVERLAY_POSITIONS.has(win.getComputedStyle(h).position)) continue;
      const r = h.getBoundingClientRect();
      if (r.height <= 0) continue;
      if (r.top <= top + 1 && r.bottom > top) return Math.round(r.bottom - top);
    }
  }
  return 0;
}

/**
 * Height of positioned UI (floating composer) overlapping the bottom of the scroll viewport.
 * Candidates: `selectors` inside `scope`, plus the composer's ancestors. Elements that contain
 * the scroller or the conversation content are never counted. Static (in-flow) elements below
 * the scroller are not overlapping and yield 0.
 */
export function bottomInset(
  doc: Document,
  win: Window,
  scope: ParentNode,
  scrollEl: HTMLElement | null,
  selectors: readonly string[],
  composer: HTMLElement | null,
  content: Element | null,
): number {
  const { top, bottom } = viewportEdges(doc, win, scrollEl);
  const candidates = new Set<HTMLElement>();
  for (const sel of selectors) for (const el of Array.from(scope.querySelectorAll<HTMLElement>(sel))) candidates.add(el);
  for (let el = composer; el && el !== doc.body && el !== doc.documentElement; el = el.parentElement) {
    candidates.add(el);
  }
  let best = 0;
  for (const el of candidates) {
    if (scrollEl && el.contains(scrollEl)) continue;
    if (content && el.contains(content)) continue;
    if (!OVERLAY_POSITIONS.has(win.getComputedStyle(el).position)) continue;
    const r = el.getBoundingClientRect();
    if (r.height <= 0) continue;
    if (r.top < bottom - 0.5 && r.bottom >= bottom - 1) {
      best = Math.max(best, Math.round(bottom - Math.max(r.top, top)));
    }
  }
  return best;
}

export interface ScrollFinder {
  /** Nearest scrollable ancestor of `first` (bounded by `boundary`), or null. */
  find(first: Element | null): HTMLElement | null;
  documentScroller(): HTMLElement | null;
}

export function createScrollFinder(
  doc: Document,
  win: Window,
  boundary?: () => Element | null,
): ScrollFinder {
  let cached: HTMLElement | null = null;
  const overflowOk = (el: HTMLElement): boolean => {
    const oy = win.getComputedStyle(el).overflowY;
    return oy === "auto" || oy === "scroll" || oy === "overlay";
  };
  const scrollable = (el: HTMLElement): boolean => overflowOk(el) && el.scrollHeight > el.clientHeight;
  return {
    find(first) {
      if (!first) return null;
      if (cached && cached.isConnected && cached.contains(first) && overflowOk(cached)) return cached;
      cached = null;
      const stop = boundary?.() ?? null;
      let el: HTMLElement | null = first.parentElement;
      while (el && el !== doc.body && el !== doc.documentElement) {
        if (scrollable(el)) {
          cached = el;
          return el;
        }
        if (el === stop) break;
        el = el.parentElement;
      }
      return null;
    },
    documentScroller: () => (doc.scrollingElement as HTMLElement | null) ?? doc.documentElement ?? null,
  };
}

/**
 * One MutationObserver on `getRoot()`, callbacks coalesced to one per burst (COALESCE_MS after the
 * first mutation). A slow poll re-scopes the observer when the root is replaced (SPA re-render
 * detaches the old node, which would otherwise go silent). Disposer disconnects and cancels timers.
 */
export function observeScoped(
  win: Window,
  getRoot: () => Node,
  callback: () => void,
  coalesceMs: number = COALESCE_MS,
  rescopeMs: number = RESCOPE_MS,
  /** Attribute changes that also count (e.g. a turn getting its real id). */
  attributeFilter?: string[],
): () => void {
  let disposed = false;
  let timer: ReturnType<typeof win.setTimeout> | undefined;
  let root: Node = getRoot();
  const opts: MutationObserverInit = { childList: true, subtree: true, characterData: true };
  if (attributeFilter?.length) Object.assign(opts, { attributes: true, attributeFilter });

  const schedule = (): void => {
    if (timer !== undefined) return;
    timer = win.setTimeout(() => {
      timer = undefined;
      if (!disposed) callback();
    }, coalesceMs);
  };
  const rescope = (): boolean => {
    const next = getRoot();
    if (next === root && root.isConnected) return false;
    observer.disconnect();
    root = next;
    observer.observe(root, opts);
    return true;
  };

  const observer = new (win as Window & typeof globalThis).MutationObserver(() => {
    if (disposed) return;
    rescope();
    schedule();
  });
  observer.observe(root, opts);
  const poll = win.setInterval(() => {
    if (!disposed && rescope()) schedule();
  }, rescopeMs);

  return () => {
    disposed = true;
    observer.disconnect();
    win.clearInterval(poll);
    if (timer !== undefined) win.clearTimeout(timer);
    timer = undefined;
  };
}
