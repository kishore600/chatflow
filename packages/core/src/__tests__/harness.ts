/**
 * Test harness: jsdom has no layout, so this models a vertical stack of messages and
 * blocks with explicit heights and stubs getBoundingClientRect / scrollTop / clientHeight /
 * scrollHeight / scrollTo from it. Scroll events are queued like a real browser (async) and
 * dispatched by `frame()` before rAF callbacks run.
 */
import { vi } from "vitest";
import type { PlatformAdapter } from "@chatflow/adapter-contracts";
import type { DetectedMessage } from "@chatflow/shared-types";

export const MESSAGE_PADDING = 10;
export const MESSAGE_GAP = 20;

export interface LayoutOptions {
  kind?: "nested" | "document";
  viewportHeight?: number;
  /** Client-space top of the nested container. */
  containerTop?: number;
  topInset?: number;
}

export interface BlockSpec {
  h: number;
  text?: string;
}

interface Box {
  top: number;
  height: number;
}

let blockSeq = 0;

export class FakeLayout {
  readonly kind: "nested" | "document";
  readonly container: HTMLElement;
  /** Parent of the message elements. */
  readonly root: HTMLElement;
  viewportHeight: number;
  containerTop: number;
  topInset: number;
  bottomInset = 0;
  scrollWrites = 0;

  private scrollTopValue = 0;
  private pendingScroll = false;
  private readonly restore: Array<() => void> = [];

  constructor(options: LayoutOptions = {}) {
    this.kind = options.kind ?? "nested";
    this.viewportHeight = options.viewportHeight ?? 500;
    this.containerTop = this.kind === "nested" ? (options.containerTop ?? 40) : 0;
    this.topInset = options.topInset ?? 0;
    document.body.innerHTML = "";

    if (this.kind === "nested") {
      this.container = document.createElement("div");
      this.container.id = "scroller";
      document.body.appendChild(this.container);
      this.root = this.container;
    } else {
      this.container = document.documentElement;
      this.root = document.body;
      this.define(document, "scrollingElement", { get: () => this.container });
      this.define(window, "innerHeight", { get: () => this.viewportHeight });
    }

    const rectOf = (el: Element) => this.rectOf(el);
    this.define(this.container, "scrollTop", {
      get: () => this.scrollTopValue,
      set: (v: number) => this.writeScrollTop(v),
    });
    this.define(this.container, "clientHeight", { get: () => this.viewportHeight });
    this.define(this.container, "scrollHeight", { get: () => Math.max(this.contentHeight(), this.viewportHeight) });
    this.define(this.container, "scrollTo", {
      value: (opts: ScrollToOptions) => {
        if (opts.top !== undefined) this.writeScrollTop(opts.top);
      },
    });

    const spy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return rectOf(this);
    });
    this.restore.push(() => spy.mockRestore());
  }

  // -------------------------------------------------------------- building

  addMessage(key: string, blocks: BlockSpec[], opts: { role?: "user" | "assistant"; before?: string } = {}): HTMLElement {
    const msg = document.createElement("div");
    msg.dataset.msg = key;
    msg.dataset.role = opts.role ?? "assistant";
    for (const b of blocks) msg.appendChild(this.makeBlock(b));
    const before = opts.before ? this.message(opts.before) : null;
    this.root.insertBefore(msg, before);
    return msg;
  }

  addSpacer(h: number): HTMLElement {
    const el = document.createElement("div");
    el.dataset.h = String(h);
    this.root.appendChild(el);
    return el;
  }

  makeBlock(b: BlockSpec): HTMLElement {
    const p = document.createElement("p");
    p.dataset.block = "";
    p.dataset.h = String(b.h);
    p.textContent = b.text ?? `block ${++blockSeq} text`;
    return p;
  }

  insertBlock(messageKey: string, index: number, b: BlockSpec): HTMLElement {
    const msg = this.message(messageKey);
    const el = this.makeBlock(b);
    msg.insertBefore(el, this.blocks(messageKey)[index] ?? null);
    return el;
  }

  message(key: string): HTMLElement {
    const el = this.root.querySelector<HTMLElement>(`[data-msg="${key}"]`);
    if (!el) throw new Error(`no message ${key}`);
    return el;
  }

  blocks(messageKey: string): HTMLElement[] {
    return Array.from(this.message(messageKey).querySelectorAll<HTMLElement>("[data-block]"));
  }

  setHeight(el: HTMLElement, h: number): void {
    el.dataset.h = String(h);
  }

  // -------------------------------------------------------------- layout

  /** Content-space boxes for every modelled element. */
  private layout(): Map<Element, Box> {
    const boxes = new Map<Element, Box>();
    let y = 0;
    let first = true;
    for (const child of Array.from(this.root.children)) {
      const el = child as HTMLElement;
      if (el.dataset.msg !== undefined) {
        if (!first) y += MESSAGE_GAP;
        const top = y;
        let by = top + MESSAGE_PADDING;
        for (const b of Array.from(el.querySelectorAll<HTMLElement>("[data-h]"))) {
          const h = Number(b.dataset.h);
          boxes.set(b, { top: by, height: h });
          by += h;
        }
        const height = by + MESSAGE_PADDING - top;
        boxes.set(el, { top, height });
        y = top + height;
      } else if (el.dataset.h !== undefined) {
        const h = Number(el.dataset.h);
        boxes.set(el, { top: y, height: h });
        y += h;
      }
      first = false;
    }
    boxes.set(this.root, { top: 0, height: y });
    return boxes;
  }

  contentHeight(): number {
    return this.layout().get(this.root)?.height ?? 0;
  }

  maxScrollTop(): number {
    return Math.max(0, this.contentHeight() - this.viewportHeight);
  }

  private rectOf(el: Element): DOMRect {
    if (this.kind === "nested" && el === this.container) {
      return rect(this.containerTop, this.viewportHeight);
    }
    if (this.kind === "document" && el === this.container) {
      return rect(-this.scrollTopValue, Math.max(this.contentHeight(), this.viewportHeight));
    }
    const box = this.layout().get(el);
    if (!box || !el.isConnected) return rect(0, 0);
    return rect(this.containerTop + box.top - this.scrollTopValue, box.height);
  }

  /** Client-space top of an element relative to the scroll viewport's visible top. */
  offsetOf(el: Element): number {
    return el.getBoundingClientRect().top - this.containerTop;
  }

  // -------------------------------------------------------------- scrolling

  get scrollTop(): number {
    return this.scrollTopValue;
  }

  private writeScrollTop(v: number): void {
    const clamped = Math.min(this.maxScrollTop(), Math.max(0, v));
    this.scrollWrites++;
    if (clamped !== this.scrollTopValue) {
      this.scrollTopValue = clamped;
      this.pendingScroll = true;
    }
  }

  /** Simulates a scroll the engine did not make, without any input event (e.g. provider script). */
  externalScrollTo(top: number): void {
    this.writeScrollTop(top);
  }

  /** Simulates a user wheel scroll: input event, then the scroll lands. */
  userWheelScrollTo(top: number): void {
    const deltaY = top - this.scrollTopValue;
    const target = this.kind === "nested" ? (this.root.firstElementChild ?? this.container) : document.body;
    target.dispatchEvent(new WheelEvent("wheel", { deltaY: deltaY || 1, bubbles: true }));
    this.writeScrollTop(top);
  }

  flushScrollEvent(): void {
    if (!this.pendingScroll) return;
    this.pendingScroll = false;
    const target: EventTarget = this.kind === "nested" ? this.container : document;
    target.dispatchEvent(new Event("scroll", { bubbles: this.kind === "document" }));
  }

  // -------------------------------------------------------------- misc

  private define(obj: object, prop: string, desc: PropertyDescriptor): void {
    const own = Object.getOwnPropertyDescriptor(obj, prop);
    Object.defineProperty(obj, prop, { configurable: true, ...desc });
    this.restore.push(() => {
      if (own) Object.defineProperty(obj, prop, own);
      else delete (obj as Record<string, unknown>)[prop];
    });
  }

  dispose(): void {
    for (const r of this.restore.reverse()) r();
    document.body.innerHTML = "";
  }
}

function rect(top: number, height: number): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    left: 0,
    width: 600,
    height,
    bottom: top + height,
    right: 600,
    toJSON() {
      return this;
    },
  } as DOMRect;
}

// ------------------------------------------------------------------ adapter

export interface FakeAdapter extends PlatformAdapter {
  calls: { getMessageElement: number; getMessages: number };
}

export function createFakeAdapter(layout: FakeLayout): FakeAdapter {
  const calls = { getMessageElement: 0, getMessages: 0 };
  return {
    id: "chatgpt",
    version: "test",
    calls,
    matches: () => true,
    detectConversation: () => ({ status: "ready", conversationKey: "conv-1", issues: [] }),
    getMessages(): DetectedMessage[] {
      calls.getMessages++;
      return Array.from(layout.root.querySelectorAll<HTMLElement>("[data-msg]")).map((el, ordinal) => ({
        key: el.dataset.msg as string,
        keyConfidence: "provider-id",
        role: (el.dataset.role as "user" | "assistant") ?? "assistant",
        ordinal,
      }));
    },
    getScrollContainer: () => layout.container,
    getMessageElement(key: string) {
      calls.getMessageElement++;
      return layout.root.querySelector<HTMLElement>(`[data-msg="${key}"]`);
    },
    getReadingBlocks: (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>("[data-block]")),
    getTopInset: () => layout.topInset,
    getBottomInset: () => layout.bottomInset,
    getComposer: () => null,
    getStreamingState: () => "unknown",
    observeChanges: () => () => {},
    health: () => ({ adapterId: "chatgpt", adapterVersion: "test", status: "ready", issues: [] }),
  };
}

// ------------------------------------------------------- ResizeObserver / rAF

export class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  readonly targets = new Set<Element>();
  disconnected = false;
  constructor(private readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }
  observe(el: Element): void {
    this.targets.add(el);
  }
  unobserve(el: Element): void {
    this.targets.delete(el);
  }
  disconnect(): void {
    this.targets.clear();
    this.disconnected = true;
  }
  static triggerAll(): void {
    for (const ro of FakeResizeObserver.instances) {
      if (!ro.disconnected && ro.targets.size > 0) ro.callback([], ro as unknown as ResizeObserver);
    }
  }
  static activeCount(): number {
    return FakeResizeObserver.instances.filter((r) => !r.disconnected && r.targets.size > 0).length;
  }
}

export class FrameQueue {
  private seq = 0;
  private callbacks = new Map<number, FrameRequestCallback>();
  readonly request = (cb: FrameRequestCallback): number => {
    const id = ++this.seq;
    this.callbacks.set(id, cb);
    return id;
  };
  readonly cancel = (id: number): void => {
    this.callbacks.delete(id);
  };
  get pending(): number {
    return this.callbacks.size;
  }
  run(): void {
    const cbs = Array.from(this.callbacks.values());
    this.callbacks.clear();
    for (const cb of cbs) cb(0);
  }
}

export interface Harness {
  layout: FakeLayout;
  adapter: FakeAdapter;
  frames: FrameQueue;
  /** One browser frame: deliver queued scroll event, then run rAF callbacks. */
  frame(): void;
  /** Several frames, letting scroll echoes settle. */
  settle(n?: number): void;
  dispose(): void;
}

export function createHarness(options: LayoutOptions = {}): Harness {
  FakeResizeObserver.instances = [];
  const frames = new FrameQueue();
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.stubGlobal("requestAnimationFrame", frames.request);
  vi.stubGlobal("cancelAnimationFrame", frames.cancel);
  const layout = new FakeLayout(options);
  const adapter = createFakeAdapter(layout);
  const frame = () => {
    layout.flushScrollEvent();
    frames.run();
  };
  return {
    layout,
    adapter,
    frames,
    frame,
    settle(n = 4) {
      for (let i = 0; i < n; i++) frame();
    },
    dispose() {
      layout.dispose();
      vi.unstubAllGlobals();
    },
  };
}

/** A conversation of `count` messages, each `blocksPer` blocks of `blockH` px. */
export function buildConversation(layout: FakeLayout, count: number, blocksPer = 4, blockH = 50): void {
  for (let m = 0; m < count; m++) {
    const blocks: BlockSpec[] = [];
    for (let b = 0; b < blocksPer; b++) blocks.push({ h: blockH, text: `message ${m} paragraph ${b} lorem ipsum` });
    layout.addMessage(`m${m}`, blocks, { role: m % 2 === 0 ? "user" : "assistant" });
  }
}
