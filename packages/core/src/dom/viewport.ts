/**
 * Scroll-container geometry. Everything is measured with getBoundingClientRect
 * relative to the container's *visible* rect so that the same math works for the
 * document scroller and for nested overflow containers (spec §7.1 items 1, 9).
 */

export interface ViewportRect {
  /** Client-space y of the visible top edge of the scroll viewport. */
  top: number;
  /** Visible height of the scroll viewport (excludes horizontal scrollbar where measurable). */
  height: number;
  bottom: number;
}

export function isDocumentScroller(el: Element): boolean {
  const doc = el.ownerDocument;
  return el === doc.scrollingElement || el === doc.documentElement || el === doc.body;
}

export function getViewportRect(container: HTMLElement): ViewportRect {
  if (isDocumentScroller(container)) {
    const view = container.ownerDocument.defaultView;
    const height = view?.innerHeight ?? container.clientHeight;
    return { top: 0, height, bottom: height };
  }
  const rect = container.getBoundingClientRect();
  // clientTop skips the top border; clientHeight excludes borders and the horizontal scrollbar.
  const top = rect.top + (container.clientTop || 0);
  const height = container.clientHeight || rect.height;
  return { top, height, bottom: top + height };
}

export function getMaxScrollTop(container: HTMLElement, viewport = getViewportRect(container)): number {
  return Math.max(0, container.scrollHeight - viewport.height);
}

/** The element whose `scroll` events reflect this container's scrolling. */
export function getScrollEventTarget(container: HTMLElement): EventTarget {
  if (isDocumentScroller(container)) return container.ownerDocument.defaultView ?? container.ownerDocument;
  return container;
}

/** Distance from the viewport's visible top edge to the element's top edge. */
export function offsetInViewport(el: Element, viewport: ViewportRect): number {
  return el.getBoundingClientRect().top - viewport.top;
}
